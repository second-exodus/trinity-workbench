'use strict';

/**
 * Projects on this computer, for „Projekt wechseln“ (the menu on the project's name in the head; design
 * entwicklung/design/projekt-wechsel.html, 2026-12-03). One workbench serves one project; switching starts the other
 * project's workbench in the background (if it does not run yet) and the page goes there.
 *
 *   <TRINITY_HOME>/repos.json        the person's list, never in git (lib/siblings.js reads `repos` too):
 *                                    { repos: { name: dir }, pinned: [name …] (in their order), recent: { name: iso } }
 *   <TRINITY_HOME>/workbenches/<port>.json   one per running workbench: { wb, port, pid, since } — written when it
 *                                    listens, removed when it ends; an entry whose process is gone does not count
 *
 * Only folders of the list are started, and only their own trinity.js (`ui --port N --no-open`), on 127.0.0.1.
 */

const fs = require('node:fs');
const os = require('node:os');
const net = require('node:net');
const http = require('node:http');
const path = require('node:path');
const { spawn } = require('node:child_process');
const siblings = require('./siblings.js');
const { paths } = require('./paths.js');

const home = () => process.env.TRINITY_HOME || path.join(os.homedir(), '.trinity');
const runDir = () => path.join(home(), 'workbenches');
const readJson = f => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return null; } };
const real = d => { try { return fs.realpathSync(d); } catch { return path.resolve(d); } };
const alive = pid => { try { process.kill(pid, 0); return true; } catch (e) { return e.code === 'EPERM'; } };
const NAME = /^[a-z0-9][a-z0-9._-]*$/;
const PORTS = [3040, 3099];

function readList() {
  const d = readJson(siblings.reposFile()) || {};
  return {
    data: d,
    repos: d.repos && typeof d.repos === 'object' ? { ...d.repos } : {},
    pinned: Array.isArray(d.pinned) ? d.pinned.filter(n => typeof n === 'string') : [],
    recent: d.recent && typeof d.recent === 'object' ? { ...d.recent } : {},
  };
}
function writeList(l) {
  fs.mkdirSync(home(), { recursive: true });
  const out = { ...l.data, repos: l.repos, pinned: l.pinned, recent: l.recent };
  fs.writeFileSync(siblings.reposFile(), JSON.stringify(out, null, 2) + '\n', 'utf8');
}

/** The workbenches running now: [{ wb, port, pid, since }] (stale entries are removed). */
function running() {
  let files = [];
  try { files = fs.readdirSync(runDir()).filter(f => /^\d+\.json$/.test(f)); } catch { return []; }
  const out = [];
  for (const f of files) {
    const e = readJson(path.join(runDir(), f));
    if (e && e.pid && alive(e.pid) && e.wb) out.push(e);
    else try { fs.unlinkSync(path.join(runDir(), f)); } catch { /* gone */ }
  }
  return out;
}
/** This workbench listens on port: it is written down, and taken away again when it ends. */
function register(root, port) {
  const file = path.join(runDir(), port + '.json');
  try {
    fs.mkdirSync(runDir(), { recursive: true });
    fs.writeFileSync(file, JSON.stringify({ wb: real(root), port, pid: process.pid, since: new Date().toISOString() }) + '\n', 'utf8');
  } catch { return; }
  const drop = () => { try { const e = readJson(file); if (e && e.pid === process.pid) fs.unlinkSync(file); } catch { /* gone */ } };
  process.once('exit', drop);
  for (const sig of ['SIGINT', 'SIGTERM']) process.once(sig, () => { drop(); process.exit(0); });
}

function titleOf(wb, name) {
  if (!wb) return name;
  try { const c = readJson(paths(wb).projectConfigFile); if (c && typeof c.projectName === 'string' && c.projectName.trim()) return c.projectName.trim(); } catch { /* none */ }
  return name;
}
const short = d => { const h = os.homedir(); return d.startsWith(h + path.sep) ? '~' + d.slice(h.length) : d; };

/** The list for the menu: [{ name, title, dir, where, wb, here, pinned, at, port }], pinned first (their order), then the most recent. */
function list(root) {
  const l = readList(), runs = running(), me = real(root);
  // the project open here is always in the list, also when it is not written down yet
  const here = paths(root).host;
  if (!Object.values(l.repos).some(d => real(d) === real(here)) && !Object.values(l.repos).some(d => siblings.workbenchOf(d) && real(siblings.workbenchOf(d)) === me)) {
    const n = path.basename(here).toLowerCase().replace(/[^a-z0-9._-]+/g, '-');
    if (NAME.test(n) && !l.repos[n]) l.repos[n] = here;
  }
  const out = Object.entries(l.repos).map(([name, dir]) => {
    const wb = siblings.workbenchOf(dir);
    const run = wb ? runs.find(r => real(r.wb) === real(wb)) : null;
    const isHere = !!wb && real(wb) === me;
    return { name, title: titleOf(wb, name), dir, where: short(dir), wb: !!wb, here: isHere, pinned: l.pinned.indexOf(name), at: l.recent[name] || '', port: isHere ? 0 : run ? run.port : 0, running: isHere || !!run };
  });
  out.sort((a, b) => {
    if ((a.pinned >= 0) !== (b.pinned >= 0)) return a.pinned >= 0 ? -1 : 1;
    if (a.pinned >= 0) return a.pinned - b.pinned;
    return (b.at || '').localeCompare(a.at || '') || a.title.localeCompare(b.title);
  });
  return out.map(p => ({ ...p, pinned: p.pinned >= 0 }));
}

/** Pin or unpin a project (a pinned one goes to the end of the pinned). */
function pin(name, on) {
  const l = readList();
  if (!l.repos[name]) return { ok: false, error: 'unknown' };
  l.pinned = l.pinned.filter(n => n !== name && l.repos[n]);
  if (on) l.pinned.push(name);
  writeList(l);
  return { ok: true };
}
/** The pinned in a new order (names not pinned are left out, pinned ones missing keep their place at the end). */
function order(names) {
  const l = readList();
  const want = (Array.isArray(names) ? names : []).filter(n => l.pinned.includes(n));
  l.pinned = [...new Set([...want, ...l.pinned])];
  writeList(l);
  return { ok: true };
}
/** Write a folder down as a project; its name is the folder's (or the one given). */
function add(dir, name) {
  const abs = path.resolve(String(dir || '').trim().replace(/^~(?=$|[\\/])/, os.homedir()));
  if (!dir || !fs.statSync(abs, { throwIfNoEntry: false })?.isDirectory()) return { ok: false, error: 'missing' };
  const l = readList();
  const known = Object.entries(l.repos).find(([, d]) => real(d) === real(abs));
  if (known) return { ok: true, name: known[0], known: true };
  let n = String(name || path.basename(abs)).toLowerCase().replace(/[^a-z0-9._-]+/g, '-').replace(/^[-._]+/, '');
  if (!NAME.test(n)) return { ok: false, error: 'name' };
  for (let i = 2; l.repos[n]; i++) n = n.replace(/-\d+$/, '') + '-' + i;
  l.repos[n] = abs;
  writeList(l);
  return { ok: true, name: n, wb: !!siblings.workbenchOf(abs) };
}
function touch(name) {
  const l = readList();
  if (!l.repos[name]) return;
  l.recent[name] = new Date().toISOString();
  try { writeList(l); } catch { /* not kept */ }
}

const portFree = port => new Promise(done => {
  const s = net.createServer();
  s.once('error', () => done(false));
  s.once('listening', () => s.close(() => done(true)));
  s.listen(port, '127.0.0.1');
});
const answers = port => new Promise(done => {
  const r = http.get({ host: '127.0.0.1', port, path: '/app/', timeout: 1500 }, res => { res.resume(); done(res.statusCode < 500); });
  r.on('error', () => done(false)); r.on('timeout', () => { r.destroy(); done(false); });
});

/** Start the project's workbench when it does not run yet; resolves { ok, port } once it answers. */
async function start(root, name) {
  const l = readList(), dir = l.repos[name];
  if (!dir) return { ok: false, error: 'unknown' };
  const wb = siblings.workbenchOf(dir);
  if (!wb) return { ok: false, error: 'no-trinity' };
  if (real(wb) === real(root)) return { ok: false, error: 'here' };
  const run = running().find(r => real(r.wb) === real(wb));
  touch(name);
  if (run) return { ok: true, port: run.port, started: false };
  const launcher = path.join(wb, 'trinity.js');
  if (!fs.existsSync(launcher)) return { ok: false, error: 'no-trinity' };
  const taken = new Set(running().map(r => r.port));
  let port = 0;
  for (let p = PORTS[0]; p <= PORTS[1] && !port; p++) if (!taken.has(p) && await portFree(p)) port = p;
  if (!port) return { ok: false, error: 'no-port' };
  const child = spawn(process.execPath, [launcher, 'ui', '--port', String(port), '--no-open'], { cwd: wb, detached: true, stdio: 'ignore', windowsHide: true });
  child.unref();
  for (let i = 0; i < 60; i++) {
    await new Promise(r => setTimeout(r, 500));
    if (await answers(port)) {
      // an older workbench does not write itself down: what was started here is written down for it, as its whole
      // process group (the launcher and its engine), so „Beenden“ ends both
      const file = path.join(runDir(), port + '.json');
      if (!fs.existsSync(file)) try { fs.mkdirSync(runDir(), { recursive: true }); fs.writeFileSync(file, JSON.stringify({ wb: real(wb), port, pid: child.pid, group: true, since: new Date().toISOString() }) + '\n', 'utf8'); } catch { /* not kept */ }
      return { ok: true, port, started: true };
    }
    if (child.exitCode !== null) return { ok: false, error: 'ended' };
  }
  return { ok: false, error: 'slow', port };
}
/** End another project's workbench (never the one asking). */
function stop(root, name) {
  const l = readList(), dir = l.repos[name];
  const wb = dir && siblings.workbenchOf(dir);
  if (!wb) return { ok: false, error: 'unknown' };
  if (real(wb) === real(root)) return { ok: false, error: 'here' };
  const run = running().find(r => real(r.wb) === real(wb));
  if (!run) return { ok: true, was: false };
  // a group started here (detached: its own group) ends as a whole; on Windows there are no groups
  if (run.group && process.platform !== 'win32') { try { process.kill(-run.pid, 'SIGTERM'); } catch { try { process.kill(run.pid, 'SIGTERM'); } catch { /* gone */ } } }
  else try { process.kill(run.pid, 'SIGTERM'); } catch { /* gone */ }
  try { fs.unlinkSync(path.join(runDir(), run.port + '.json')); } catch { /* gone */ }
  return { ok: true, was: true };
}

module.exports = { list, pin, order, add, touch, start, stop, register, running };
