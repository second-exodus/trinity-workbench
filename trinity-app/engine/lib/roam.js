'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn, execFile } = require('node:child_process');
const { paths } = require('./paths.js');

/**
 * Trinity frei: her face in a small window of its own on the desktop, above everything, that she can move
 * (Trinity MCP: trinity_roam) — only when the person allows it (Einstellungen › Entwicklermodus › „Trinity darf
 * frei auf den Bildschirm“, tools.js → aiFree). The window is a browser in app mode (no address bar) with the
 * workbench's page #frei (ui/app/components/RoamView.js); a small PowerShell script (setup/roam/window.ps1) keeps
 * it on top and moves it. Windows for now; elsewhere it says so.
 * The browser runs with its own profile in ~/.trinity/frei, so it is its own window and process.
 * The same works for other small windows of the workbench (the Fokus timer, engine/lib/focus.js): every call
 * takes { title, dir, size } of that window instead of her own (win: { title, dir, size }).
 */
const home = () => process.env.TRINITY_HOME || path.join(os.homedir(), '.trinity');
const readJson = f => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return null; } };
function defaults(root) {
  const d = readJson(path.join(paths(root).setupDir, 'roam', 'defaults.json')) || {};
  return { browsers: (d.browsers || {})[process.platform] || [], title: d.title || 'Trinity frei', size: d.size || { w: 260, h: 320 }, margin: d.margin ?? 24, script: path.join(paths(root).setupDir, 'roam', d.script || 'window.ps1') };
}
const expandEnv = s => String(s).replace(/%([^%]+)%/g, (m, k) => process.env[k] || '');
function browser(root) { return defaults(root).browsers.map(expandEnv).find(f => f && fs.existsSync(f)) || null; }

const children = new Map();   // title → the launcher; Edge may hand over to another process and exit, so the window counts, not this
/** Which window: hers, or the one named by win. */
const which = (root, win = {}) => { const d = defaults(root); return { title: win.title || d.title, dir: win.dir || 'frei', size: win.size || d.size }; };

function ps(root, args) {
  return new Promise((resolve) => {
    execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', defaults(root).script, ...args], { windowsHide: true, timeout: 15000 }, (e, out) => {
      try { resolve(JSON.parse(String(out).trim().split(/\r?\n/).pop())); } catch { resolve(null); }
    });
  });
}
const wait = ms => new Promise(r => setTimeout(r, ms));

/** Where the screen is and where her window is (open = the window is there). */
async function info(root, win) {
  if (process.platform !== 'win32') return { ok: false, error: 'os' };
  const r = await ps(root, ['-Title', which(root, win).title, '-Info']);
  return r ? { ok: true, open: !!r.found, ...r } : { ok: false, error: 'script' };
}

/** Open her window (bottom right unless x/y are given) and keep it on top. */
async function open(root, { url, x, y, w, h } = {}, win) {
  if (process.platform !== 'win32') return { ok: false, error: 'os' };
  const d = { ...defaults(root), ...which(root, win) }, exe = browser(root);
  if (!exe) return { ok: false, error: 'browser' };
  const scr = await info(root, win);
  const W = Math.round(+w || d.size.w), H = Math.round(+h || d.size.h);
  const area = scr.ok ? scr.screen : { x: 0, y: 0, w: 1280, h: 720 };
  const X = Number.isFinite(+x) && x !== undefined && x !== null ? Math.round(+x) : area.x + area.w - W - d.margin;
  const Y = Number.isFinite(+y) && y !== undefined && y !== null ? Math.round(+y) : area.y + area.h - H - d.margin;
  if (scr.ok && scr.open) return move(root, { x: X, y: Y, w: W, h: H }, win);
  const profile = path.join(home(), d.dir);
  fs.mkdirSync(profile, { recursive: true });
  // its own profile may play sound without a click first: the Fokus window starts its music, Trinity speaks
  const child = spawn(exe, [`--app=${url}`, `--user-data-dir=${profile}`, `--window-size=${W},${H}`, `--window-position=${X},${Y}`, '--no-first-run', '--no-default-browser-check', '--autoplay-policy=no-user-gesture-required'], { detached: true, stdio: 'ignore' });
  children.set(d.title, child);
  child.on('error', () => { children.delete(d.title); });
  child.unref();
  // the window needs a moment until it has its title; the browser sets its own size once more after loading
  for (let i = 0; i < 20; i++) {
    await wait(400);
    const r = await ps(root, ['-Title', d.title, '-X', X, '-Y', Y, '-W', W, '-H', H]);
    if (r && r.found) { await wait(1500); await ps(root, ['-Title', d.title, '-X', X, '-Y', Y, '-W', W, '-H', H]); return { ok: true, x: X, y: Y, w: W, h: H, screen: area }; }
  }
  return { ok: true, x: X, y: Y, w: W, h: H, screen: area, note: 'slow' };
}

/** Move her window (any of x, y, w, h). */
async function move(root, { x, y, w, h } = {}, win) {
  if (process.platform !== 'win32') return { ok: false, error: 'os' };
  const num = v => (v === undefined || v === null || !Number.isFinite(+v) ? -1 : Math.round(+v));
  const r = await ps(root, ['-Title', which(root, win).title, '-X', num(x), '-Y', num(y), '-W', num(w), '-H', num(h)]);
  return r && r.found ? { ok: true, x: r.x, y: r.y, w: r.w, h: r.h } : { ok: false, error: 'closed' };
}

/** Close her window: the browser process that shows it, with what it started. */
async function close(root, win) {
  if (process.platform !== 'win32') return { ok: true, closed: false };
  const title = which(root, win).title, child = children.get(title);
  const r = await ps(root, ['-Title', title, '-Close']);
  if (child) { try { execFile('taskkill', ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true }, () => {}); } catch { /* gone */ } children.delete(title); }
  return { ok: true, closed: !!(r && r.closed) };
}
const running = (root, win) => children.has(which(root, win).title);

module.exports = { defaults, info, open, move, close, running };
