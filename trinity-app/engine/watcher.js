#!/usr/bin/env node
'use strict';

/**
 * watcher.js — starts a workbench when its project folder is opened, with whatever program (Explorer, VS Code,
 * Visual Studio, Cursor, …). One per machine; it starts with Windows (a shortcut in the Autostart folder, written by
 * lib/autostart.js) and lives in ~/.trinity/watchdog/, so it keeps working when the workbench that set it up is gone.
 *
 *   node watcher.js            # run (lib/autostart.js starts it hidden: conhost --headless)
 *
 * What it reads: ~/.trinity/start.json — one entry per folder the person switched on (Einstellungen › Start):
 *   { "entries": [{ "owner": "<project folder>", "path": "<folder>", "scope": "this" | "sub", "depth": 3, "exclude": [] }],
 *     "stopAfterMin": 10, "dropIn": true }
 * What it writes: ~/.trinity/watchdog.json (pid, since, ports it gave out, drop-ins it ran) and watchdog.log.
 *
 * "Open" means: an Explorer window shows the folder or one inside it (exact path, from Shell.Application), or a
 * window of any other program — browsers left out — has the folder's name as one part of its title ("x.js - a -
 * Visual Studio Code"). With scope "sub" a folder above a workbench counts too, as long as it lies inside the entry's
 * folder: opening C:\dev starts every workbench below it. Explorer paths and window titles come from one PowerShell
 * that runs as long as the Wächter and prints one JSON line every 2 seconds.
 *
 * On "opened": a workbench that runs gets a browser tab (unless a page of it is already open); one that does not is
 * started on its own port (ui.js opens the browser itself). A workbench the Wächter started stops when its folder has
 * been closed for stopAfterMin minutes (0 = never). With dropIn, a Trinity*.exe put into a watched folder ("sub") runs
 * once, so pasting the file is enough.
 *
 * No dependencies outside Node itself: this file is copied alone.
 */

const fs = require('node:fs');
const os = require('node:os');
const net = require('node:net');
const path = require('node:path');
const http = require('node:http');
const readline = require('node:readline');
const { spawn, spawnSync } = require('node:child_process');

const HOME = process.env.TRINITY_HOME || path.join(os.homedir(), '.trinity');
const CFG = path.join(HOME, 'start.json');
const STATE = path.join(HOME, 'watchdog.json');
const OLD_STATE = path.join(HOME, 'waechter.json');
const LOG = path.join(HOME, 'watchdog.log');
const WB = 'trinity-workbench';
const FIRST_PORT = 3040;
const SCAN_MS = 10 * 1000;
const BROWSERS = new Set(['chrome', 'msedge', 'firefox', 'brave', 'opera', 'vivaldi', 'iexplore', 'arc', 'browser']);
const SKIP_DIRS = new Set(['node_modules', WB, 'dist', 'build', 'out', 'bin', 'obj', 'target']);

const readJson = f => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return null; } };
// Windows and macOS ignore case in paths, Linux does not
const FOLD = process.platform === 'win32' || process.platform === 'darwin';
const norm = p => { const r = path.resolve(String(p || '')).replace(/[\\/]+$/, ''); return FOLD ? r.toLowerCase() : r; };
/** child is the folder itself or lies inside it (case-insensitive where the file system is). */
const isInside = (child, parent) => { const c = norm(child), p = norm(parent); return c === p || c.startsWith(p + path.sep); };

/** A window title names the folder: one of its parts, split at " - ", " — ", " | ", " • ", equals the name. */
function titleHit(title, name) {
  const n = String(name || '').trim().toLowerCase();
  if (!n) return false;
  return String(title || '').split(/\s+[-—–|•]\s+/).some(part => part.trim().toLowerCase().replace(/^[●*]\s*/, '') === n);
}

/**
 * The workbench of a project folder: <dir>/trinity-workbench; else <dir> itself (an older spread install); else a
 * child folder whose trinity.config.json says hostDir ".." (Trinity in a folder of another name).
 */
function workbenchOf(dir) {
  const cfgOf = d => readJson(path.join(d, 'trinity.config.json'));
  if (fs.existsSync(path.join(dir, WB, 'trinity.config.json'))) return path.join(dir, WB);
  const own = cfgOf(dir);
  if (own && fs.existsSync(path.join(dir, 'trinity.js')) && (own.hostDir || '.') === '.') return dir;
  let names = [];
  try { names = fs.readdirSync(dir, { withFileTypes: true }); } catch { return null; }
  for (const d of names) {
    if (!d.isDirectory() || d.name.startsWith('.') || SKIP_DIRS.has(d.name.toLowerCase())) continue;
    const sub = path.join(dir, d.name);
    if (!fs.existsSync(path.join(sub, 'trinity.js'))) continue;
    const c = cfgOf(sub);
    if (c && String(c.hostDir || '').replace(/[\/]+$/, '') === '..') return sub;
  }
  return null;
}

/** Every workbench at or below root, down to depth levels; hidden folders and build output are skipped. */
function findWorkbenches(root, depth = 3) {
  const out = [];
  const walk = (dir, level) => {
    const wb = workbenchOf(dir);
    if (wb) out.push({ project: dir, wb });
    if (level >= depth) return;
    let names = [];
    try { names = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const d of names) {
      if (!d.isDirectory() || d.name.startsWith('.') || d.name.startsWith('$') || SKIP_DIRS.has(d.name.toLowerCase())) continue;
      walk(path.join(dir, d.name), level + 1);
    }
  };
  if (root && fs.existsSync(root)) walk(path.resolve(root), 0);
  return out;
}

/** The workbenches one entry covers: "this" only its own folder, "sub" everything below, minus the exceptions. */
function covered(entry, find = findWorkbenches) {
  const ex = (entry.exclude || []).map(norm);
  const list = entry.scope === 'sub' ? find(entry.path, Math.max(1, Math.min(6, Number(entry.depth) || 3)))
    : (() => { const wb = workbenchOf(entry.path); return wb ? [{ project: path.resolve(entry.path), wb }] : []; })();
  return list.filter(w => !ex.includes(norm(w.project)));
}

/**
 * Which covered workbenches are open now. seen = { explorer: [paths], windows: [[process, title]] }.
 * A workbench is open when a folder at or inside its project is shown, or — scope "sub" — a folder between the
 * entry's folder and the project.
 */
function openNow(entry, list, seen) {
  const explorer = (seen.explorer || []).filter(Boolean);
  const titles = (seen.windows || []).filter(w => !BROWSERS.has(String(w[0] || '').toLowerCase())).map(w => String(w[1] || ''));
  const open = new Set();
  for (const w of list) {
    // the folders whose opening counts: the project, and with "sub" each folder above it up to the entry's folder
    const chain = [w.project];
    if (entry.scope === 'sub') {
      for (let d = path.dirname(w.project); isInside(d, entry.path); d = path.dirname(d)) { chain.push(d); if (norm(d) === norm(entry.path) || path.dirname(d) === d) break; }
    }
    const byExplorer = explorer.some(o => isInside(o, w.project) || (entry.scope === 'sub' && isInside(w.project, o) && isInside(o, entry.path)));
    const byTitle = titles.some(t => chain.some(d => titleHit(t, path.basename(d))));
    if (byExplorer || byTitle) open.add(norm(w.project));
  }
  return open;
}

// ── the running Wächter ──

function log(line) {
  try {
    if (fs.existsSync(LOG) && fs.statSync(LOG).size > 200 * 1024) fs.renameSync(LOG, LOG + '.1');
    fs.appendFileSync(LOG, `${new Date().toISOString()}  ${line}\n`);
  } catch { /* logging never stops the Wächter */ }
}

const alive = pid => { try { process.kill(pid, 0); return true; } catch (e) { return e.code === 'EPERM'; } };

function get(port, route, timeout = 800) {
  return new Promise((resolve) => {
    const req = http.get({ host: '127.0.0.1', port, path: route, timeout }, res => {
      let body = '';
      res.on('data', d => { body += d; });
      res.on('end', () => { try { resolve(JSON.parse(body)); } catch { resolve(null); } });
    });
    req.on('timeout', () => req.destroy());
    req.on('error', () => resolve(null));
  });
}

/** Is the workbench's server up? Its own note (.cache/workbench.json), checked against the process and the port. */
async function status(wb) {
  const note = readJson(path.join(wb, '.cache', 'workbench.json'));
  if (!note || !Number.isInteger(note.port) || !alive(note.pid)) return { running: false };
  const r = await get(note.port, '/api/clients');
  return r ? { running: true, port: note.port, clients: r.clients || 0 } : { running: false };
}

const portFree = port => new Promise(resolve => {
  const s = net.createServer().once('error', () => resolve(false)).once('listening', () => s.close(() => resolve(true)));
  s.listen(port, '127.0.0.1');
});

function openBrowser(url) {
  spawn('explorer.exe', [url], { detached: true, stdio: 'ignore', windowsHide: true }).unref();
}

/** The Node to run a workbench with: the one it brings along (Trinity.exe / zip), else the Wächter's own. */
function nodeFor(wb) {
  const own = path.join(wb, 'runtime', 'node.exe');
  return fs.existsSync(own) ? own : process.execPath;
}

// one PowerShell for the whole run: Explorer folders + window titles, one JSON line every 2 seconds; it ends with its parent
function probeScript(parent) {
  return `$ErrorActionPreference = 'SilentlyContinue'
$ProgressPreference = 'SilentlyContinue'
[Console]::OutputEncoding = [Text.Encoding]::UTF8
Add-Type -TypeDefinition @"
using System; using System.Text; using System.Collections.Generic; using System.Runtime.InteropServices;
public static class TrinityWin {
  public delegate bool EnumProc(IntPtr h, IntPtr p);
  [DllImport("user32.dll")] public static extern bool EnumWindows(EnumProc f, IntPtr p);
  [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern int GetWindowText(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll")] public static extern int GetWindowTextLength(IntPtr h);
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
  public static List<string> All() {
    var l = new List<string>();
    EnumProc f = delegate (IntPtr h, IntPtr p) {
      if (!IsWindowVisible(h)) return true;
      int n = GetWindowTextLength(h); if (n == 0) return true;
      var sb = new StringBuilder(n + 1); GetWindowText(h, sb, n + 1);
      uint pid; GetWindowThreadProcessId(h, out pid);
      l.Add(pid + "\\t" + sb.ToString()); return true;
    };
    EnumWindows(f, IntPtr.Zero); GC.KeepAlive(f); return l;
  }
}
"@
$sh = New-Object -ComObject Shell.Application
while ($true) {
  if (-not (Get-Process -Id ${parent})) { exit }
  $ex = @()
  foreach ($w in @($sh.Windows())) { try { if ($w.FullName -like '*explorer.exe') { $ex += [string]$w.Document.Folder.Self.Path } } catch {} }
  $names = @{}; foreach ($p in Get-Process) { $names[[int]$p.Id] = $p.ProcessName }
  $wins = @()
  foreach ($l in [TrinityWin]::All()) { $i = $l.IndexOf([char]9); $wins += ,@([string]$names[[int]$l.Substring(0, $i)], $l.Substring($i + 1)) }
  [Console]::Out.WriteLine((ConvertTo-Json -Compress -Depth 4 -InputObject @{ explorer = @($ex); windows = @($wins) }))
  [Console]::Out.Flush()
  Start-Sleep -Seconds 2
}`;
}

function main() {
  if (process.platform !== 'win32') { console.error('waechter: Windows only for now'); process.exit(2); }
  fs.mkdirSync(HOME, { recursive: true });
  const known = [readJson(STATE), readJson(OLD_STATE)].filter(Boolean);
  const active = known.find(s => s.pid && s.pid !== process.pid && alive(s.pid));
  if (active) { console.error(`Watchdog already running (pid ${active.pid})`); process.exit(0); }
  for (const [from, to] of [[OLD_STATE, STATE], [path.join(HOME, 'waechter.log'), LOG], [path.join(HOME, 'waechter.log.1'), LOG + '.1']]) {
    if (!fs.existsSync(from)) continue;
    try { fs.linkSync(from, to); fs.unlinkSync(from); }
    catch (e) { console.warn(`Trinity storage migration: ${from} → ${to} (${e.code || e.message})`); }
  }
  const prev = known[0] || {};

  const st = { pid: process.pid, since: new Date().toISOString(), node: process.execPath, script: __filename, ports: prev.ports || {}, handled: prev.handled || {} };
  const save = () => { try { fs.writeFileSync(STATE, JSON.stringify(st, null, 2) + '\n'); } catch { /* next tick */ } };
  save();
  log(`started (pid ${process.pid})`);

  let cfg = null, cfgTime = 0, groups = [], scannedAt = 0;
  const wasOpen = new Set(), lastSeen = {}, started = {}, starting = new Set();

  function loadCfg() {
    let m = 0;
    try { m = fs.statSync(CFG).mtimeMs; } catch { /* gone */ }
    if (m && m === cfgTime) return;
    cfgTime = m; cfg = readJson(CFG) || { entries: [] }; scannedAt = 0;
  }
  function rescan() {
    groups = (cfg.entries || []).map(e => ({ entry: e, list: covered(e) }));
    scannedAt = Date.now();
    if (cfg.dropIn !== false) dropIns();
  }

  // a Trinity*.exe pasted into a watched folder runs once (scope "sub" only: the person chose that folder)
  function dropIns() {
    for (const { entry } of groups) {
      if (entry.scope !== 'sub') continue;
      const walk = (dir, level) => {
        let names = [];
        try { names = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
        for (const d of names) {
          const p = path.join(dir, d.name);
          if (d.isFile() && /^trinity.*\.exe$/i.test(d.name) && !workbenchOf(dir)) {
            let s; try { s = fs.statSync(p); } catch { continue; }
            const key = `${norm(p)}|${s.size}|${Math.round(s.mtimeMs)}`;
            // still being copied? wait until it is a few seconds old
            if (st.handled[key] || Date.now() - s.mtimeMs < 4000) continue;
            st.handled[key] = new Date().toISOString(); save();
            log(`drop-in: ${p}`);
            // in a window of its own: the setup shows what it does and keeps running there
            spawn('cmd.exe', ['/c', `start "Trinity" /d "${dir}" "${p}"`], { detached: true, stdio: 'ignore', windowsHide: true, windowsVerbatimArguments: true }).unref();
          } else if (d.isDirectory() && level < (Number(entry.depth) || 3) && !d.name.startsWith('.') && !SKIP_DIRS.has(d.name.toLowerCase())) walk(p, level + 1);
        }
      };
      walk(path.resolve(entry.path), 0);
    }
  }

  async function startServer(w) {
    const key = norm(w.wb);
    if (starting.has(key)) return;
    starting.add(key);
    try {
      let port = st.ports[key];
      const taken = new Set(Object.entries(st.ports).filter(([k]) => k !== key).map(([, p]) => p));
      if (!port || !(await portFree(port))) {
        port = FIRST_PORT;
        while (taken.has(port) || !(await portFree(port))) port++;
      }
      st.ports[key] = port; save();
      fs.mkdirSync(path.join(w.wb, '.cache'), { recursive: true });
      const out = fs.openSync(path.join(w.wb, '.cache', 'ui.log'), 'a');
      // hidden and NOT detached: the server shares the Wächter's console nobody sees, so the git and node it starts open
      // no windows (a detached process has no console, and each of its children would get a window of its own). It
      // stops with the Wächter.
      const child = spawn(nodeFor(w.wb), [path.join(w.wb, 'trinity.js'), 'ui', '--port', String(port)], { cwd: w.wb, windowsHide: true, stdio: ['ignore', out, out] });
      child.on('exit', code => { if (started[key] === child.pid) { delete started[key]; log(`server ${w.project} ended (${code})`); } });
      started[key] = child.pid;
      log(`start ${w.project} on port ${port} (pid ${child.pid})`);
    } catch (e) { log(`start failed ${w.project}: ${e.message}`); }
    // give the server time to write its note before the next tick looks
    setTimeout(() => starting.delete(key), 8000);
  }

  function stopServer(w) {
    const key = norm(w.wb), pid = started[key];
    delete started[key];
    if (!pid) return;
    spawnSync('taskkill', ['/PID', String(pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true });
    log(`stop ${w.project} (closed for ${cfg.stopAfterMin} min)`);
  }

  async function tick(seen) {
    loadCfg();
    if (!(cfg.entries || []).length) { log('no folders switched on — exit'); finish(0); return; }
    if (Date.now() - scannedAt > SCAN_MS) rescan();
    const now = Date.now();
    for (const { entry, list } of groups) {
      const open = openNow(entry, list, seen);
      for (const w of list) {
        const key = norm(w.project), wbKey = norm(w.wb);
        if (open.has(key)) {
          lastSeen[key] = now;
          if (!wasOpen.has(key)) {
            wasOpen.add(key);
            const s = await status(w.wb);
            if (s.running) { if (!s.clients) openBrowser(`http://localhost:${s.port}/app/`); log(`opened ${w.project} (runs on ${s.port})`); }
            else if (!starting.has(wbKey)) await startServer(w);
          }
        } else if (wasOpen.has(key) && !open.has(key)) {
          wasOpen.delete(key);
        }
        const mins = Number(cfg.stopAfterMin);
        if (!open.has(key) && started[wbKey] && mins > 0 && now - (lastSeen[key] || now) > mins * 60 * 1000) stopServer(w);
      }
    }
  }

  const ps = probeScript(process.pid);
  const probe = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', Buffer.from(ps, 'utf16le').toString('base64')],
    { stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true });
  let busy = false;
  readline.createInterface({ input: probe.stdout }).on('line', line => {
    if (busy) return;
    let seen; try { seen = JSON.parse(line); } catch { return; }
    busy = true;
    tick(seen).catch(e => log(`tick: ${e.message}`)).finally(() => { busy = false; });
  });
  probe.on('exit', code => { log(`probe ended (${code})`); finish(1); });

  function finish(code) {
    try { probe.kill(); } catch { /* gone */ }
    const now = readJson(STATE) || {};
    if (now.pid === process.pid) { delete st.pid; try { fs.writeFileSync(STATE, JSON.stringify(st, null, 2) + '\n'); } catch { /* fine */ } }
    process.exit(code);
  }
  process.on('SIGTERM', () => finish(0));
  process.on('SIGINT', () => finish(0));
}

if (module === require.main) main();

module.exports = { status, probeScript, isInside, titleHit, workbenchOf, findWorkbenches, covered, openNow, BROWSERS };
