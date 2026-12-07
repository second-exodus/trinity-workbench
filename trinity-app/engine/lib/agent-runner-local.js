'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const RS = require('./agent-runner-serve');

/**
 * Brain › Agents › Runner (task T-AL6J S7, design entwicklung/design/agent-runner-tab.html, user's yes 2026-11-21):
 * this machine as a Runner of the internal — signed in from the page instead of the command line — and the project's
 * default for where new background agents run.
 *
 *   status(root)                     joined?, name, group, mode, serving, what it offers, what it could offer
 *   join(root, { code, name, mcp, keys, mode })   the code from the admin; the chosen secrets' values go from their
 *                                    Tresor (Memory › Secrets; else the project's .env) into ~/.trinity/runner.env
 *                                    (only for its owner, 0600; only the names go to the internal); a secret in the
 *                                    team vault that the agent gives the runner's group needs no copy here (1.53);
 *                                    this project's repository is the clone's source
 *   update(root, { mcp, keys, mode }) · leave(root)
 *   mode   open    runs are taken while a workbench runs (its loop: startLoop, one per machine — runner.pid)
 *          always  also without a workbench: a visible, minimized window from the Windows Autostart folder runs
 *                  `node engine/runner.js serve` (never hidden: a hidden start was flagged by Defender, T-AS7D)
 *   defaultOf(root) · setDefault(root, runsOn)    config.json → agentRuns.defaultRunsOn (the whole team's default)
 */

const home = () => process.env.TRINITY_HOME || path.join(os.homedir(), '.trinity');
const SVC = require('./runner-service');
const readJson = f => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return null; } };
const words = v => (Array.isArray(v) ? v : String(v || '').split(',')).map(x => String(x).trim()).filter(Boolean);

// ── the project's default ──
function cfgFile(root) { return require('./paths').paths(root).projectConfigFile; }
function defaultOf(root) {
  const d = ((readJson(cfgFile(root)) || {}).agentRuns || {}).defaultRunsOn;
  return require('./agent-runs').clean({ runsOn: d || { where: 'here' } }).runsOn;
}
function setDefault(root, runsOn) {
  const clean = require('./agent-runs').clean({ runsOn }).runsOn;
  if (clean.where === 'runner' && !clean.group && !clean.runner) return { ok: false, error: 'runs-on' };
  if (clean.where === 'github') return { ok: false, error: 'github' };
  const f = cfgFile(root);
  const c = readJson(f) || {};
  c.agentRuns = { ...(c.agentRuns || {}), defaultRunsOn: clean };
  fs.mkdirSync(path.dirname(f), { recursive: true });
  fs.writeFileSync(f, JSON.stringify(c, null, 2) + '\n');
  return { ok: true, runsOn: clean };
}

// ── what this machine could offer ──
function offers(root) {
  let mcp = [], keys = [];
  try { mcp = require('./mcp').list(root).map(s => s.id).filter(id => id !== 'trinity'); } catch { /* none */ }
  // the project's secrets (Memory › Secrets) and what only this machine's .env has
  try { keys = require('./env-file').fields(root).fields.filter(f => f.set).map(f => f.name); } catch { /* none */ }
  try { keys = [...new Set([...require('./secrets').list(root).map(s => s.name), ...keys])].sort(); } catch { /* none */ }
  return { programs: ['claude', 'codex'].filter(p => require('./agent-run-start').programOf(p)), mcp, keys };
}

// ── the loop in this workbench ──
let loop = null;   // { stop, done }
function serving() {
  if (loop && !loop.stop.stopped) return 'here';
  const p = readJson(RS.pidFile());
  return p && p.pid && p.pid !== process.pid && RS.alive(p.pid) ? 'elsewhere' : '';
}
function startLoop(log = () => {}) {
  const conf = RS.readConf();
  if (!conf || conf.mode !== 'open' || serving()) return false;
  const stop = { stopped: false };
  const done = RS.serve({ stop, log }).catch(e => log('Runner: ' + (e && e.message))).finally(() => { if (loop && loop.stop === stop) loop = null; });
  loop = { stop, done };
  return true;
}
function stopLoop() { if (loop) loop.stop.stopped = true; }

// ── Autostart: a visible, minimized window (Windows); elsewhere the command — lib/runner-service.js, also for
// `runner service` and `runner setup` ──
function autostart(on) {
  if (process.platform !== 'win32') return { ok: false, error: 'platform' };
  return on ? SVC.install() : SVC.remove();
}
/** Start the Autostart's window now (visible, minimized) unless a runner serves already. */
function startWindow() {
  if (process.platform !== 'win32' || serving()) return;
  SVC.startWindow();
}

function status(root) {
  const conf = RS.readConf();
  const out = { joined: !!conf, offers: offers(root), autostart: process.platform === 'win32' && fs.existsSync(SVC.shortcut()), platform: process.platform,
    name: os.hostname().toLowerCase().replace(/[^a-z0-9-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 63) || 'rechner' };
  if (!conf) return out;
  return { ...out, name: conf.name, group: conf.group, url: conf.url, mode: conf.mode || 'open', serving: serving(),
    offered: { programs: RS.can(conf).programs, mcp: conf.mcp || [], keys: Object.keys(RS.keys()) } };
}

/** The chosen secrets' values from their Tresor into runner.env (only these names; the others stay as they were). */
async function keysFrom(root, names) {
  const vals = await require('./secrets').values(root, names).catch(() => require('./env-file').values(root, names));
  const have = RS.keys();
  const all = { ...Object.fromEntries(Object.entries(have).filter(([k]) => names.includes(k))), ...vals };
  fs.mkdirSync(home(), { recursive: true });
  fs.writeFileSync(RS.envFileOf(), Object.entries(all).map(([k, v]) => `${k}=${/[\s#"']/.test(v) ? JSON.stringify(v) : v}`).join('\n') + (Object.keys(all).length ? '\n' : ''), { mode: 0o600 });
  try { fs.chmodSync(RS.envFileOf(), 0o600); } catch { /* Windows: its ACL */ }
}

async function join(root, { code = '', name = '', mcp = [], keys = [], mode = 'open' } = {}) {
  const url = require('./platform').connection(root).url;
  if (!url) return { ok: false, error: 'not-connected' };
  if (RS.readConf()) return { ok: false, error: 'joined' };
  await keysFrom(root, words(keys));
  const r = await RS.join(url, code, { name: name || status(root).name, mcp: words(mcp).join(',') });
  if (!r.ok) return { ...r, error: r.error === 'name' ? 'runner-name' : r.error };
  const conf = RS.readConf();
  // this project's repository is the source of the clone (fast, no credentials); other projects come from their address
  try { const top = execFileSync('git', ['rev-parse', '--show-toplevel'], { cwd: root, encoding: 'utf8', windowsHide: true }).trim(); conf.repos = { ...(conf.repos || {}), [require('./agent-runner-remote').projectOf(root)]: top }; } catch { /* the address then */ }
  conf.mode = mode === 'always' ? 'always' : 'open';
  RS.writeConf(conf);
  return apply(root, conf.mode, r);
}

async function update(root, { mcp, keys, mode } = {}) {
  const conf = RS.readConf();
  if (!conf) return { ok: false, error: 'not-joined' };
  if (mcp !== undefined) conf.mcp = words(mcp);
  if (keys !== undefined) await keysFrom(root, words(keys));
  if (mode) conf.mode = mode === 'always' ? 'always' : 'open';
  RS.writeConf(conf);
  // what it can now goes to the internal at once
  await RS.call(conf, 'POST', '/runner/beat', { can: RS.can(conf) });
  return apply(root, conf.mode, { ok: true });
}

function apply(root, mode, r) {
  if (mode === 'always') {
    const was = loop;
    stopLoop();
    const a = autostart(true);
    if (!a.ok) return { ...r, ok: true, warning: a.error };
    // the window takes over once this workbench's loop has ended (between runs)
    if (was) was.done.then(startWindow); else startWindow();
  } else {
    autostart(false);
    startLoop();
  }
  return { ...r, ok: true };
}

async function leave(root) {
  const conf = RS.readConf();
  if (!conf) return { ok: false, error: 'not-joined' };
  stopLoop();
  autostart(false);
  await RS.call(conf, 'POST', '/runner/leave');
  RS.leave();
  // the keys' values were copied here for the runner: they go with it
  try { fs.unlinkSync(RS.envFileOf()); } catch { /* none */ }
  return { ok: true };
}

module.exports = { status, join, update, leave, startLoop, stopLoop, serving, defaultOf, setDefault, offers, autostart };
