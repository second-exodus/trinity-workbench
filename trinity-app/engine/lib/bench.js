'use strict';

/**
 * bench — the Install-Bench (T-IB1K Teil 3): a workbench whose project is the folder of a trinity-internal server. Since
 * 2026-11-26 it is the Installer (design trinity-design/screens/anmeldung/installer.html, lib/installer.js): it starts on
 * the server, shows the flow „Server einrichten“ (ui/app/screens/Installer.js) and ends when it is done.
 *
 * trinity.config.json of the bench:
 *   "bench": { "mode": "server", "server": "..", "data": "../daten" }    paths relative to the bench folder
 *   "bench": { …, "url": "http://127.0.0.1:8340" }                       the server's address when the config file does not
 *                                                                         say it (Docker); env TRINITY_INSTALLER_SERVER too
 *
 *   mode(root)        'server' or '' (a project workbench)
 *   info(root)        the server as the bench sees it: folders, address, what the config file says (never a secret),
 *                     whether it is reachable and the bench signed in, this computer's name
 *   connect(root)     sign this bench in to its own server as admin: it asks through the data folder
 *                     (<data>/installer.anfrage → <data>/installer.schluessel, server lib/installer.js); a server before
 *                     that hands the setup code in <data>/einrichtungscode.txt instead
 *   signOut(root)     the Installer's key ends at the server (DELETE /me/sessions/current) and leaves this computer
 *   restart(root)     the server starts again (POST /admin/restart, contract 1.67) and the bench waits until it answers
 *   install(root)     the suite trinity-operations (setup/operations) into this bench: skills, agent role, rule set, MCP;
 *                     only what is missing, so own changes stay; config.json → bench.suite = { version, at }. The server
 *                     package does it when packing. No AI is set: the person picks hers under Einstellungen › Trinity ›
 *                     Verbindungen, the same as in every workbench (subscription, key or endpoint)
 *   readConfig / writeConfig   <data>/plattform.config.json — the part of the server setup that needs a restart
 *                     (address, port, base path, database, sign-in, backup); secrets are refused here
 */

const fs = require('node:fs');
const path = require('node:path');
const { paths } = require('./paths.js');

const SUITE_DIR = path.join(__dirname, '..', '..', 'setup', 'operations');
const readJson = (f, d = null) => { try { return JSON.parse(fs.readFileSync(f, 'utf8').replace(/^﻿/, '')); } catch { return d; } };
// what a config file may hold here; anything that looks like a secret is refused (it belongs in .env)
const SECRET = /pass(word)?|secret|token|key$/i;
const os = require('node:os');
const CONFIG_KEYS = ['name', 'port', 'host', 'basePath', 'publicUrl', 'trustProxy', 'db', 'auth', 'backup', 'files', 'tls'];

function benchCfg(root) {
  const c = readJson(path.join(root, 'trinity.config.json'), {}) || {};
  return c.bench && typeof c.bench === 'object' ? c.bench : null;
}

function mode(root) { const b = benchCfg(root); return b && b.mode === 'server' ? 'server' : ''; }

function dirs(root) {
  const b = benchCfg(root) || {};
  const server = path.resolve(root, typeof b.server === 'string' ? b.server : '..');
  const data = path.resolve(root, typeof b.data === 'string' ? b.data : path.join(path.relative(root, server), 'daten'));
  return { server, data, config: path.join(data, 'plattform.config.json'), code: path.join(data, 'einrichtungscode.txt'), ask: path.join(data, 'installer.anfrage'), key: path.join(data, 'installer.schluessel'), env: path.join(server, '.env') };
}

// a copy without anything that looks like a secret (only the names of what was left out)
function clean(o, hidden = [], at = '') {
  if (!o || typeof o !== 'object' || Array.isArray(o)) return o;
  const out = {};
  for (const [k, v] of Object.entries(o)) {
    const p = at ? at + '.' + k : k;
    if (SECRET.test(k) && typeof v === 'string') { if (v) hidden.push(p); continue; }
    out[k] = v && typeof v === 'object' && !Array.isArray(v) ? clean(v, hidden, p) : v;
  }
  return out;
}

function readConfig(root) {
  const d = dirs(root);
  const hidden = [];
  const raw = readJson(d.config, {}) || {};
  return { file: d.config, exists: fs.existsSync(d.config), config: clean(raw, hidden), hidden };
}

/** Change the server's config file; only the known keys, never a secret. Returns { ok, config, restart } or { ok:false, error }. */
function writeConfig(root, changes) {
  if (!changes || typeof changes !== 'object') return { ok: false, error: 'invalid' };
  const unknown = Object.keys(changes).filter(k => !CONFIG_KEYS.includes(k));
  if (unknown.length) return { ok: false, error: 'unknown', fields: unknown };
  const secrets = [];
  clean(changes, secrets);
  if (secrets.length) return { ok: false, error: 'secret', fields: secrets };
  const d = dirs(root);
  const now = readJson(d.config, {}) || {};
  const merge = (a, b) => { const o = { ...a }; for (const [k, v] of Object.entries(b)) o[k] = v && typeof v === 'object' && !Array.isArray(v) && a[k] && typeof a[k] === 'object' ? merge(a[k], v) : v; return o; };
  const next = merge(now, changes);
  fs.mkdirSync(d.data, { recursive: true });
  fs.writeFileSync(d.config, JSON.stringify(next, null, 2) + '\n');
  return { ok: true, config: readConfig(root).config, restart: true };
}

/** The address of the own server: what the bench config or the environment names (Docker), else the config file's port on this machine. */
function serverUrl(root) {
  const b = benchCfg(root) || {};
  return String(process.env.TRINITY_INSTALLER_SERVER || b.url || '').replace(/\/+$/, '') || localUrl(root);
}

/** The address of the own server: what the config file says, on this machine. */
function localUrl(root) {
  const c = readJson(dirs(root).config, {}) || {};
  const port = parseInt(c.port, 10) || 8340;
  const base = String(c.basePath || '').replace(/\/+$/, '');
  const tls = c.tls && c.tls.cert ? 'https' : 'http';
  return `${tls}://127.0.0.1:${port}${base && !base.startsWith('/') ? '/' + base : base}`;
}

function suiteVersion() { return (readJson(path.join(SUITE_DIR, 'SUITE.json'), {}) || {}).version || 0; }

async function info(root) {
  if (!mode(root)) return { mode: '' };
  const platform = require('./platform');
  const d = dirs(root);
  const conn = platform.connection(root);
  const pe = require('./sharing').loadPersonalSettings(root);
  const b = benchCfg(root) || {};
  let reachable = false;
  if (conn.url) { const r = await platform.callAs(root, 'GET', '/about'); reachable = r.status === 200; }
  return {
    mode: 'server', server: d.server, data: d.data, url: conn.url || '', localUrl: serverUrl(root), reachable,
    signedIn: !!pe.platformKey, host: os.hostname(), config: readConfig(root), suite: b.suite || null, suiteVersion: suiteVersion(),
  };
}

const sleep = ms => new Promise(r => setTimeout(r, ms));

/** The Installer's key through the data folder (server lib/installer.js): asks, waits up to `ms`, takes the file. */
async function askKey(d, ms = 10000) {
  try { fs.rmSync(d.key, { force: true }); } catch { /* none */ }
  fs.mkdirSync(d.data, { recursive: true });
  fs.writeFileSync(d.ask, 'Installer\n');
  for (let i = 0; i < ms / 200; i++) {
    let key = '';
    try { key = fs.readFileSync(d.key, 'utf8').trim(); } catch { /* not yet */ }
    if (key) { try { fs.rmSync(d.key, { force: true }); } catch { /* gone */ } return key; }
    await sleep(200);
  }
  try { fs.rmSync(d.ask, { force: true }); } catch { /* taken */ }
  return '';
}

/** Sign in to the own server as admin (the Installer). A key from before counts only while it is still an admin's. */
async function connect(root, name = 'Installer') {
  const platform = require('./platform');
  const sharing = require('./sharing');
  const d = dirs(root);
  const url = serverUrl(root);
  if (platform.connection(root).url !== url) {
    const r = await platform.connect(root, url);
    if (!r.ok) return { ok: false, error: r.error || 'unreachable', url };
  }
  if (sharing.loadPersonalSettings(root).platformKey) {
    const me = await platform.callAs(root, 'GET', '/me');
    if (me.status === 200 && me.body && me.body.role === 'admin') return { ok: true, already: true };
    sharing.storePersonalSettings(root, { platformKey: '', platformPerson: null });
  }
  const key = await askKey(d);
  if (key) {
    // who the key is, before it is kept: key and person in one go (this computer's sign-ins keep one entry, lib/sharing.js)
    let me = null;
    try { const r = await fetch(url + '/api/v1/me', { headers: { authorization: 'Bearer ' + key }, signal: AbortSignal.timeout(10000) }); me = r.status === 200 ? await r.json() : null; } catch { /* below */ }
    if (!me || me.role !== 'admin') return { ok: false, error: 'key' };
    sharing.storePersonalSettings(root, { platformKey: key, platformPerson: me });
    return { ok: true, key: true };
  }
  // a server from before the Installer's key: the setup code in the data folder (only while nobody is there)
  let code = '';
  try { code = fs.readFileSync(d.code, 'utf8').trim(); } catch { return { ok: false, error: 'no-key' }; }
  const r = await platform.join(root, code, name);
  return r && r.ok ? { ok: true, joined: true } : { ok: false, error: (r && r.error) || 'join' };
}

/** The Installer's key ends at the server and leaves this computer. */
async function signOut(root) {
  const platform = require('./platform');
  const sharing = require('./sharing');
  if (!sharing.loadPersonalSettings(root).platformKey) return { ok: true };
  const r = await platform.callAs(root, 'DELETE', '/me/sessions/current').catch(() => ({ status: 0 }));
  sharing.storePersonalSettings(root, { platformKey: '', platformPerson: null });
  return { ok: r.status === 204 || r.status === 200 };
}

/** The server starts again (contract 1.67) so the config file counts; waits until it answers (up to `wait` s). */
async function restart(root, { wait = 90 } = {}) {
  const platform = require('./platform');
  const r = await platform.callAs(root, 'POST', '/admin/restart', {});
  if (r.status !== 202) return { ok: false, error: r.status === 404 ? 'server-old' : r.status === 403 ? 'not-admin' : 'restart' };
  if (!(r.body && r.body.restarting)) return { ok: false, error: 'restart' };
  await sleep(1500);
  for (let i = 0; i < wait; i++) {
    const a = await platform.callAs(root, 'GET', '/about').catch(() => ({ status: 0 }));
    // still signed in? (a database in memory forgets the Installer: it asks again)
    if (a.status === 200) { const c = await connect(root).catch(() => ({ ok: false })); return c.ok ? { ok: true } : { ok: false, error: 'sign-in' }; }
    await sleep(1000);
  }
  return { ok: false, error: 'back' };
}

/** The suite into this bench: only what is missing. */
function install(root) {
  const p = paths(root);
  const suite = readJson(path.join(SUITE_DIR, 'SUITE.json'), { parts: [] });
  const mcpDir = require('./mcp').dir(root);
  const where = {
    skills: n => [path.join(SUITE_DIR, 'skills', n), path.join(p.skillsDir, n)],
    'agent-roles': n => [path.join(SUITE_DIR, 'agent-roles', n), path.join(p.templatesDir, 'agent-roles', n)],
    rules: n => [path.join(SUITE_DIR, 'rules', n), path.join(p.rulesDir, n)],
    mcp: n => [path.join(SUITE_DIR, 'mcp', n), path.join(mcpDir, n)],
  };
  const added = [], kept = [];
  for (const part of suite.parts) {
    const pair = where[part.kind] && where[part.kind](part.name);
    if (!pair) continue;
    const [from, to] = pair;
    if (fs.existsSync(to)) { kept.push(part.kind + ':' + part.name); continue; }
    fs.cpSync(from, to, { recursive: true });
    added.push(part.kind + ':' + part.name);
  }
  const cfgFile = path.join(root, 'trinity.config.json');
  const c = readJson(cfgFile, {}) || {};
  c.bench = { ...(c.bench || {}), suite: { version: suite.version, at: new Date().toISOString() } };
  fs.writeFileSync(cfgFile, JSON.stringify(c, null, 2) + '\n');
  return { added, kept, version: suite.version };
}

/** On start of a bench: the suite when it is missing or newer (the package brings it; signing in: lib/installer.js begin). */
function ensure(root) {
  if (!mode(root)) return null;
  const b = benchCfg(root) || {};
  return { installed: !(b.suite && b.suite.version === suiteVersion()) ? install(root) : null };
}

module.exports = { mode, dirs, info, connect, signOut, restart, install, ensure, readConfig, writeConfig, localUrl, serverUrl, CONFIG_KEYS };
