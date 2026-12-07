'use strict';

/**
 * installer — the Install-Bench as the Installer on the server (T-IB1K, design
 * trinity-design/screens/anmeldung/installer.html, accepted 2026-11-26): one command on the server, a link on the
 * person's computer, one flow („Server einrichten“, ui/app/screens/Installer.js). A workbench in server mode
 * (lib/bench.js) is always the Installer: it listens on 127.0.0.1 only, and on a server other people may log in too.
 *
 *   begin(root, port)        sign in to the own server (bench.connect), then the lines for the terminal: the SSH tunnel
 *                            and the link with a key for one browser (30 minutes, used once)
 *   claim(key)               the link's key → a cookie for this browser (the key is used up); null when it does not fit
 *   allowed(req)             the request carries that cookie
 *   gate(req, res, url, ok, t)  every /api/… and every socket of the page needs the cookie; GET /api/installer says
 *                            whether this browser is in (else what to do); the MCP of this bench comes with the run key (ok)
 *   finish(root)             the end (F2): the AI the person chose signs out (each subscription through its CLI, where the
 *                            CLI can; the others are named), keys typed for this session
 *                            leave the bench's .env, the bench signs out at its server; the terminal names the Internal's
 *                            address, then the process ends. Strg+C and a stop of the service end the same way.
 */

const crypto = require('node:crypto');
const os = require('node:os');

const COOKIE = 'trinity_installer';
const LINK_MINUTES = 30;
let link = null;          // { key, until, used }
const sessions = new Set();
let ending = null;

const token = n => crypto.randomBytes(n).toString('base64url');
// the key in the link, easy to read: four groups of four (no 0/O, 1/I)
function linkKey() {
  const abc = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const b = crypto.randomBytes(16);
  return [0, 1, 2, 3].map(g => [0, 1, 2, 3].map(i => abc[b[g * 4 + i] % abc.length]).join('')).join('-');
}
const same = (a, b) => typeof a === 'string' && typeof b === 'string' && a.length === b.length && crypto.timingSafeEqual(Buffer.from(a), Buffer.from(b));

function cookieOf(req) {
  const m = String(req.headers.cookie || '').split(/;\s*/).find(c => c.startsWith(COOKIE + '='));
  return m ? m.slice(COOKIE.length + 1) : '';
}
function allowed(req) { const c = cookieOf(req); return !!c && [...sessions].some(s => same(s, c)); }

/** A new link (at start; again only with a new start). */
function newLink(minutes = LINK_MINUTES) { link = { key: linkKey(), until: Date.now() + minutes * 60 * 1000, used: false }; return link.key; }

/** The link's key → { cookie } once; null when it is wrong, used or old. */
function claim(key) {
  if (!link || link.used || Date.now() > link.until || !same(String(key || '').toUpperCase(), link.key)) return null;
  link.used = true;
  const s = token(32);
  sessions.add(s);
  return { cookie: `${COOKIE}=${s}; HttpOnly; SameSite=Strict; Path=/` };
}

/** true when the request was answered here (refused). */
function gate(req, res, url, runKeyOk = () => false, t = k => k) {
  if (!url.pathname.startsWith('/api/')) return false;   // the page's files are the program, no data
  if (url.pathname === '/api/installer') {
    // a browser without the cookie gets only what to do (the page has no texts of its own before that)
    const yes = allowed(req);
    res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
    res.end(JSON.stringify({ installer: true, in: yes, ...(yes ? {} : { h: t('inst.link.h'), p: t('inst.link.p', { minutes: LINK_MINUTES }) }) }));
    return true;
  }
  if (allowed(req) || runKeyOk(req)) return false;
  res.writeHead(401, { 'Content-Type': 'application/json' });
  res.end('{"ok":false,"error":"installer-key"}');
  return true;
}

// where the person reaches this machine by SSH: what the service names, the Internal's address, else this computer's name
function sshTarget(publicUrl) {
  const user = process.env.TRINITY_SSH_USER || process.env.SUDO_USER || process.env.USER || (() => { try { return os.userInfo().username; } catch { return 'root'; } })();
  let host = process.env.TRINITY_SSH_HOST || '';
  if (!host && publicUrl) { try { host = new URL(publicUrl).hostname; } catch { /* none */ } }
  return `${user}@${host || os.hostname()}`;
}

/** The Internal's address as people open it: the public one, else the one on this machine. */
async function internalUrl(root) {
  const platform = require('./platform');
  const r = await platform.callAs(root, 'GET', '/admin/setup').catch(() => null);
  const a = r && r.status === 200 && r.body && (r.body.steps || []).find(s => s.id === 'address');
  const pub = a && a.facts && a.facts.publicUrl;
  return pub || String(platform.connection(root).url || '').replace(/\/api\/v1\/?$/, '');
}

/** At start: sign in to the own server, then the lines for the terminal. Returns { ok, lines }. */
async function begin(root, port, { t = k => k, wait = 60 } = {}) {
  const bench = require('./bench');
  const platform = require('./platform');
  let c = null;
  for (let i = 0; i < wait; i++) {
    c = await bench.connect(root).catch(e => ({ ok: false, error: e.message }));
    if (c.ok || !['unreachable', 'not-platform'].includes(c.error)) break;
    await new Promise(r => setTimeout(r, 1000));
  }
  const lines = ['', '  ' + t('inst.term.title')];
  if (!c || !c.ok) {
    lines.push(c && c.error === 'unreachable' ? '  ✗ ' + t('inst.term.noServer', { url: c.url || bench.serverUrl(root) }) : '  ✗ ' + t('inst.term.noAdmin', { error: (c && c.error) || '?' }), '');
    return { ok: false, lines };
  }
  const about = await platform.callAs(root, 'GET', '/about').catch(() => null);
  const pub = await internalUrl(root);
  const key = newLink();
  lines.push(
    '  ✓ ' + t('inst.term.server', { contract: (about && about.body && about.body.contract) || '?' }),
    '  ✓ ' + t('inst.term.admin'),
    '',
    '  ' + t('inst.term.tunnel'),
    `    ssh -L ${port}:127.0.0.1:${port} ${sshTarget(/^https:/.test(pub) ? pub : '')}`,
    '',
    '  ' + t('inst.term.open', { minutes: LINK_MINUTES }),
    `    http://127.0.0.1:${port}/?k=${key}`,
    '',
    '  ' + t('inst.term.wait'),
    '');
  return { ok: true, lines, key };
}

/** The end (F2). Returns { ok, url, subscriptions }; ends the process unless exit is false (tests). */
function finish(root, { exit = true, t = k => k, say = s => process.stdout.write(s) } = {}) {
  if (ending) return ending;
  ending = (async () => {
    const ai = require('./ai');
    const envFile = require('./env-file');
    const bench = require('./bench');
    const url = await internalUrl(root).catch(() => '');
    const subs = await ai.logoutAll(root).catch(() => []);
    // a key typed in for this session goes with it
    for (const c of ai.all(root)) if (c.access === 'key' && c.key) { try { envFile.remove(root, c.key); } catch { /* not there */ } }
    await bench.signOut(root).catch(() => {});
    const out = subs.some(s => s.ok) ? t('inst.term.doneAi') : t('inst.term.done');
    // a subscription whose program cannot sign out from outside (Copilot: only /logout inside it): the person does it
    const self = subs.filter(s => !s.ok).map(s => s.name).join(', ');
    say(`\n  ✓ ${out}\n` + (self ? `  ! ${t('inst.term.logoutSelf', { names: self })}\n` : '') + (url ? `  ${t('inst.term.url', { url })}\n` : '') + '\n');
    if (exit) setTimeout(() => process.exit(0), 300).unref();
    return { ok: true, url, subscriptions: subs, self };
  })();
  return ending;
}

/** For tests: forget the link, the browsers and the end. */
function reset() { link = null; sessions.clear(); ending = null; }

module.exports = { begin, claim, allowed, gate, finish, internalUrl, newLink, sshTarget, reset, COOKIE, LINK_MINUTES };
