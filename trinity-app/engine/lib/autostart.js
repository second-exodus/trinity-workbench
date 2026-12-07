'use strict';

/**
 * autostart.js — Einstellungen › Start: start this workbench when its folder is opened (engine/watcher.js).
 *
 * The setting belongs to the person on this machine, never to the project: ~/.trinity/start.json, one entry per
 * workbench that switched it on ("owner" = its project folder). Switching on copies watcher.js to
 * ~/.trinity/watchdog/, puts a shortcut into the Windows Autostart folder (conhost --headless: no window) and starts
 * it; when no entry is left, the Wächter stops and the shortcut goes — nothing stays behind.
 *
 *   read(root)          what the page shows: mode, folder, depth, found workbenches with their state, the Wächter
 *   set(root, input)    { mode: 'off' | 'this' | 'sub', path, depth, exclude, stopAfterMin, dropIn }
 *   waechter(on)        start or stop the Wächter now (the shortcut stays: it starts again at the next sign-in)
 *   markAsked(root)     the welcome page asked once (Willkommen › „Trinity starten, wenn du diesen Ordner öffnest?“)
 *
 * Windows only for now (supported: false elsewhere; the page says so).
 */

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn, spawnSync } = require('node:child_process');
const { paths } = require('./paths.js');
const w = require('../watcher');

const home = () => process.env.TRINITY_HOME || path.join(os.homedir(), '.trinity');
const cfgFile = () => path.join(home(), 'start.json');
const stateFile = () => path.join(home(), 'watchdog.json');
const oldStateFile = () => path.join(home(), 'waechter.json');
const scriptFile = () => path.join(home(), 'watchdog', 'watchdog.js');
const shortcut = (name = 'Trinity Watchdog.lnk') => path.join(process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming'), 'Microsoft', 'Windows', 'Start Menu', 'Programs', 'Startup', name);
const supported = () => process.platform === 'win32';
// switching on waits for v2 (editor and/or a visible Wächter; the hidden start here was flagged by Defender, T-AS7D):
// read works, set and waechter(true) answer 'soon'
const READY = false;

const readJson = f => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return null; } };
const writeJson = (f, v) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, JSON.stringify(v, null, 2) + '\n', 'utf8'); };
const same = (a, b) => path.resolve(a).toLowerCase() === path.resolve(b).toLowerCase();
const alive = pid => { try { process.kill(pid, 0); return true; } catch (e) { return e.code === 'EPERM'; } };

const readCfg = () => { const c = readJson(cfgFile()) || {}; return { entries: Array.isArray(c.entries) ? c.entries : [], stopAfterMin: c.stopAfterMin ?? 10, dropIn: c.dropIn !== false, asked: Array.isArray(c.asked) ? c.asked : [] }; };
const projectOf = root => paths(root).host;

const watchedState = () => {
  const entries = [stateFile(), oldStateFile()].map(file => ({ file, state: readJson(file) }));
  return entries.find(({ state }) => state?.pid && alive(state.pid)) || entries.find(({ state }) => state) || { file: stateFile(), state: {} };
};
function waechterState() {
  const { state: s } = watchedState();
  return { running: !!(s.pid && alive(s.pid)), pid: s.pid || null, since: s.pid && alive(s.pid) ? s.since : null, autostart: fs.existsSync(shortcut()) || fs.existsSync(shortcut('Trinity Waechter.lnk')) };
}

async function read(root) {
  const project = projectOf(root);
  const cfg = readCfg();
  const entry = cfg.entries.find(e => same(e.owner, project)) || null;
  const mode = entry ? entry.scope : 'off';
  const folder = entry ? entry.path : project;
  const depth = entry ? entry.depth || 3 : 3;
  const exclude = entry ? entry.exclude || [] : [];
  // what this setting would start: with "sub" everything below the folder (exceptions shown, marked)
  const list = mode === 'sub' ? w.findWorkbenches(folder, depth) : (() => { const wb = w.workbenchOf(project); return wb ? [{ project, wb }] : [{ project, wb: path.resolve(root) }]; })();
  const found = [];
  for (const x of list.slice(0, 40)) {
    const s = await w.status(x.wb);
    found.push({ project: x.project, self: same(x.project, project), running: s.running, port: s.port || null, excluded: exclude.some(e => same(e, x.project)) });
  }
  return { ok: true, supported: supported(), project, mode, path: folder, depth, stopAfterMin: cfg.stopAfterMin, dropIn: cfg.dropIn,
    asked: cfg.asked.some(a => same(a, project)), found, more: Math.max(0, list.length - 40), waechter: waechterState(), file: cfgFile() };
}

function set(root, input = {}) {
  if (!READY) return { ok: false, error: 'soon' };
  if (!supported()) return { ok: false, error: 'platform' };
  const project = projectOf(root);
  const cfg = readCfg();
  const mode = ['off', 'this', 'sub'].includes(input.mode) ? input.mode : null;
  const others = cfg.entries.filter(e => !same(e.owner, project));
  const was = cfg.entries.find(e => same(e.owner, project)) || null;
  let entry = was;
  if (mode === 'off') entry = null;
  else if (mode || was) {
    const scope = mode || was.scope;
    let folder = scope === 'this' ? project : String(input.path ?? (was && was.scope === 'sub' ? was.path : project)).trim();
    if (!folder || !path.isAbsolute(folder)) return { ok: false, error: 'path' };
    folder = path.resolve(folder);
    if (!fs.existsSync(folder) || !fs.statSync(folder).isDirectory()) return { ok: false, error: 'path' };
    const depth = Math.max(1, Math.min(6, parseInt(input.depth ?? (was && was.depth) ?? 3, 10) || 3));
    const exclude = (Array.isArray(input.exclude) ? input.exclude : (was && was.exclude) || []).map(String).filter(Boolean).map(p => path.resolve(p));
    entry = { owner: project, path: folder, scope, depth, exclude };
  }
  if (input.stopAfterMin !== undefined) {
    const m = parseInt(input.stopAfterMin, 10);
    if (!Number.isInteger(m) || m < 0 || m > 1440) return { ok: false, error: 'minutes' };
    cfg.stopAfterMin = m;
  }
  if (input.dropIn !== undefined) cfg.dropIn = input.dropIn === true;
  cfg.entries = entry ? [...others, entry] : others;
  if (!cfg.asked.some(a => same(a, project))) cfg.asked.push(project);
  writeJson(cfgFile(), cfg);
  if (cfg.entries.length) install(); else uninstall();
  return { ok: true };
}

/** Copy the Wächter out of this workbench, put it into Autostart, start it if it does not run. */
function install() {
  fs.mkdirSync(path.dirname(scriptFile()), { recursive: true });
  fs.copyFileSync(path.join(__dirname, '..', 'watcher.js'), scriptFile());
  const conhost = path.join(process.env.WINDIR || 'C:\\Windows', 'System32', 'conhost.exe');
  // the values go in through the environment: no quoting of paths inside the PowerShell text
  spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command',
    '$s = (New-Object -ComObject WScript.Shell).CreateShortcut($env:TR_LNK); $s.TargetPath = $env:TR_CONHOST; $s.Arguments = $env:TR_ARGS; $s.WorkingDirectory = $env:TR_DIR; $s.WindowStyle = 7; $s.Description = "Trinity Waechter"; $s.Save()'],
  { stdio: 'ignore', windowsHide: true, env: { ...process.env, TR_LNK: shortcut(), TR_CONHOST: conhost, TR_ARGS: `--headless "${process.execPath}" "${scriptFile()}"`, TR_DIR: home() } });
  if (!waechterState().running) startNow();
}

function startNow() {
  // like the Autostart shortcut: a console nobody sees, so nothing the Wächter starts opens a window
  const conhost = path.join(process.env.WINDIR || 'C:\\Windows', 'System32', 'conhost.exe');
  spawn(conhost, ['--headless', process.execPath, scriptFile()], { cwd: home(), detached: true, stdio: 'ignore', windowsHide: true }).unref();
}

function stopNow() {
  const { file, state: s } = watchedState();
  if (s.pid && alive(s.pid)) spawnSync('taskkill', ['/PID', String(s.pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true });
  if (s.pid) { delete s.pid; try { writeJson(file, s); } catch { /* fine */ } }
}

function uninstall() {
  stopNow();
  try { fs.rmSync(shortcut(), { force: true }); } catch { /* not there */ }
}

/** „Wächter beenden“ / „Starten“ on the page: now only; the Autostart shortcut decides the next sign-in. */
function waechter(on) {
  if (!supported()) return { ok: false, error: 'platform' };
  if (on) {
    if (!READY) return { ok: false, error: 'soon' };
    if (!readCfg().entries.length) return { ok: false, error: 'none' };
    if (!fs.existsSync(scriptFile())) install(); else if (!waechterState().running) startNow();
  } else stopNow();
  return { ok: true };
}

function markAsked(root) {
  const cfg = readCfg(), project = projectOf(root);
  if (!cfg.asked.some(a => same(a, project))) { cfg.asked.push(project); writeJson(cfgFile(), cfg); }
  return { ok: true };
}

module.exports = { read, set, waechter, markAsked, home, cfgFile, shortcut };
