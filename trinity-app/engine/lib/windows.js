'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');
const paths = require('./paths').paths;

/**
 * Fenster (design entwicklung/design/fenster-vollbild.html): anything of Trinity in a window of its own on the desktop —
 * a Werkzeug or a Konsolen-Board, a widget of the Übersicht, an own page, the Trinity chat, the whole workbench.
 * A window is only a frame: it shows what Trinity has already (shows: { kind, id }), so it hangs on to that without
 * changing it.
 *
 *   <brain>/windows/<id>.json     the team's windows, committed   (changeable: config.json → windows.dir)
 *   ~/.trinity/windows/<id>.json  my own
 *
 * A window: { id, name, shows: { kind, id }, size: { w, h }, place: last | fixed | full, pos: { x, y }, start, top, frame }.
 * The frame is a browser in app mode (no address bar; Edge or Chrome, setup/roam/defaults.json → browsers), started
 * with a profile of its own per window (~/.trinity/windows-profile/<id>): it is its own window and process, and the
 * browser remembers where it was (place last). top keeps it above everything through the same small script as
 * „Trinity frei“ (engine/lib/roam.js). Electron would be another frame later ("frame": "electron"); not built.
 * A window travels as its file: export gives it, import takes one (and its own page, when it brings one along).
 */

const KINDS = ['tool', 'board', 'widget', 'page', 'chat', 'workbench'];
const PLACES = ['last', 'fixed', 'full'];
const SCOPES = ['me', 'team'];
const FRAMES = ['app-window'];
const ID = /^[a-z0-9][a-z0-9-]{0,63}$/;

const home = () => process.env.TRINITY_HOME || path.join(os.homedir(), '.trinity');
const readJson = f => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return null; } };
const writeJson = (f, v) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, JSON.stringify(v, null, 2) + '\n', 'utf8'); };
const isObj = v => !!v && typeof v === 'object' && !Array.isArray(v);
const line = s => String(s ?? '').replace(/\s+/g, ' ').trim();
const slug = s => String(s || '').toLowerCase().replace(/ä/g, 'ae').replace(/ö/g, 'oe').replace(/ü/g, 'ue').replace(/ß/g, 'ss').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60) || 'fenster';
const num = (v, lo, hi, d) => { const n = Math.round(+v); return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : d; };
const okRel = f => typeof f === 'string' && f && !path.isAbsolute(f) && !f.split(/[\\/]/).includes('..');

function dirOf(root, scope) {
  if (scope === 'me') return path.join(home(), 'windows');
  const cfg = (readJson(paths(root).projectConfigFile) || {}).windows || {};
  return okRel(cfg.dir) ? path.join(root, cfg.dir) : path.join(paths(root).brainDir, 'windows');
}

/** Only known fields with plausible values. */
function clean(x) {
  if (!isObj(x)) return null;
  const name = line(x.name).slice(0, 80);
  const s = isObj(x.shows) ? x.shows : {};
  const kind = KINDS.includes(s.kind) ? s.kind : null;
  if (!name || !kind) return null;
  const sid = kind === 'chat' || kind === 'workbench' ? '' : String(s.id || '').trim();
  if (kind !== 'chat' && kind !== 'workbench' && !/^[A-Za-z0-9][\w.~-]{0,80}$/.test(sid)) return null;
  const out = { id: ID.test(String(x.id || '')) ? String(x.id) : slug(name), name, shows: sid ? { kind, id: sid } : { kind } };
  const sz = isObj(x.size) ? x.size : {};
  out.size = { w: num(sz.w, 200, 8000, 1100), h: num(sz.h, 150, 6000, 760) };
  out.place = PLACES.includes(x.place) ? x.place : 'last';
  if (isObj(x.pos)) out.pos = { x: num(x.pos.x, -20000, 20000, 0), y: num(x.pos.y, -20000, 20000, 0) };
  out.start = x.start === true;
  out.top = x.top === true;
  out.frame = FRAMES.includes(x.frame) ? x.frame : 'app-window';
  // an own page may travel along (import), as the block's files: { "<file>": "<text>" }
  if (isObj(x.brings) && kind === 'page') {
    const files = {};
    for (const [k, v] of Object.entries(x.brings)) if (/^[\w.-]{1,80}$/.test(k) && typeof v === 'string' && v.length < 400000) files[k] = v;
    if (Object.keys(files).length) out.brings = files;
  }
  return out;
}

function readDir(dir) {
  let names = [];
  try { names = fs.readdirSync(dir).filter(f => f.endsWith('.json')); } catch { return []; }
  return names.map(f => clean(readJson(path.join(dir, f)))).filter(Boolean);
}

/** All windows: the team's, then mine (mine wins on the same id), each with where it lives. */
function list(root) {
  const byId = new Map();
  for (const w of readDir(dirOf(root, 'team'))) byId.set(w.id, { ...w, scope: 'team' });
  for (const w of readDir(dirOf(root, 'me'))) byId.set(w.id, { ...w, scope: 'me' });
  return { ok: true, windows: [...byId.values()].map(({ brings, ...w }) => w), dirs: { team: path.relative(root, dirOf(root, 'team')).split(path.sep).join('/'), me: dirOf(root, 'me') } };
}
const find = (root, id) => list(root).windows.find(w => w.id === id) || null;

function save(root, w, { scope = 'me', was = '' } = {}) {
  if (!SCOPES.includes(scope)) return { ok: false, error: 'scope' };
  const c = clean(w);
  if (!c) return { ok: false, error: 'invalid' };
  delete c.brings;
  const dir = dirOf(root, scope);
  // a new window whose name matches another one that shows something else gets a free id (name-2 …)
  if (!was) { const base = c.id; for (let n = 2; n < 100; n++) { const o = readJson(path.join(dir, c.id + '.json')); if (!o || !o.shows || (o.shows.kind === c.shows.kind && (o.shows.id || '') === (c.shows.id || ''))) break; c.id = base + '-' + n; } }
  if (was && was !== c.id && ID.test(was)) { try { fs.unlinkSync(path.join(dir, was + '.json')); } catch { /* not there */ } }
  writeJson(path.join(dir, c.id + '.json'), c);
  return { ok: true, window: { ...c, scope }, file: scope === 'team' ? path.relative(root, path.join(dir, c.id + '.json')).split(path.sep).join('/') : path.join(dir, c.id + '.json') };
}

function remove(root, id, scope = 'me') {
  if (!ID.test(String(id)) || !SCOPES.includes(scope)) return { ok: false, error: 'invalid' };
  const f = path.join(dirOf(root, scope), id + '.json');
  if (!fs.existsSync(f)) return { ok: false, error: 'missing' };
  fs.unlinkSync(f);
  return { ok: true, id };
}

/** A window as its file (what is shared or exported); an own page goes along as its block files. */
function exportOf(root, id) {
  const w = find(root, id);
  if (!w) return { ok: false, error: 'missing' };
  const { scope, ...file } = w;
  if (w.shows.kind === 'page' && (blockOf(root, w.shows.id) || {}).scope !== 'app') {
    const dir = blockDir(root, w.shows.id), files = {};
    try { for (const f of fs.readdirSync(dir)) { const p = path.join(dir, f); if (fs.statSync(p).isFile() && fs.statSync(p).size < 400000) files[f] = fs.readFileSync(p, 'utf8'); } } catch { /* no page here */ }
    if (Object.keys(files).length) file.brings = files;
  }
  return { ok: true, file };
}

/**
 * Take a window file (pasted, from a file or from trinity-internal). What it shows must be in the project; an own page
 * it brings along is added when the person says so (addPage) — otherwise the answer names it as missing.
 */
function importFile(root, data, { scope = 'me', addPage = false } = {}) {
  let x = data;
  if (typeof x === 'string') { try { x = JSON.parse(x); } catch { return { ok: false, error: 'json' }; } }
  const c = clean(x);
  if (!c) return { ok: false, error: 'invalid' };
  const missing = whatIsMissing(root, c);
  if (missing && missing.kind === 'page' && c.brings) {
    if (!addPage) return { ok: false, error: 'page', page: c.shows.id, files: Object.keys(c.brings) };
    const dir = blockDir(root, c.shows.id, scope);
    for (const [f, text] of Object.entries(c.brings)) { fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(path.join(dir, f), text, 'utf8'); }
  } else if (missing) return { ok: false, error: 'shows', shows: c.shows };
  return save(root, c, { scope });
}

// an own page or widget is a block of the Übersicht (engine/lib/overview.js): the team's in
// <memory>/overview/blocks/<id>/, mine in .cache/overview-blocks/<id>/, or one Trinity brings
const blockOf = (root, id) => require('./overview').listBlocks(root).find(b => b.id === id) || null;
function blockDir(root, id, scope) {
  if (scope === 'me') return path.join(root, '.cache', 'overview-blocks', id);
  if (scope === 'team') return path.join(paths(root).memoryDir, 'overview', 'blocks', id);
  const b = blockOf(root, id);
  return b ? blockDir(root, id, b.scope === 'me' ? 'me' : 'team') : blockDir(root, id, 'team');
}

/** Is what the window shows here? null when it is (or cannot be checked), else { kind, id }. */
function whatIsMissing(root, w) {
  const { kind, id } = w.shows;
  if (kind === 'tool' || kind === 'board') {
    const t = require('./tools').read(root).tools.find(x => x.id === id);
    return t && (kind === 'tool' || t.kind === 'board') ? null : { kind, id };
  }
  if (kind === 'page' || kind === 'widget') { const b = blockOf(root, id); return b && (kind === 'widget' || b.has.page) ? null : { kind, id }; }
  return null;
}

// ── opening ──

const opened = new Map();   // id → the launcher (Edge may hand over to another process and exit)

/** The address a window opens: the workbench with #win=<id> (ui/app/components/WinView.js shows only that part). */
const urlOf = (port, w) => w.shows.kind === 'workbench' ? `http://localhost:${port}/app/` : `http://localhost:${port}/app/#win=${encodeURIComponent(w.id)}`;

async function open(root, id, { port } = {}) {
  const w = find(root, id);
  if (!w) return { ok: false, error: 'missing' };
  const missing = whatIsMissing(root, w);
  if (missing) return { ok: false, error: 'shows', shows: missing };
  const frei = require('./roam');
  const url = urlOf(port, w), size = w.size;
  // above everything: the small script of „Trinity frei“ finds the window by its title (the window's name) and keeps it there
  if (w.top) return frei.open(root, { url, w: size.w, h: size.h, ...(w.pos ? { x: w.pos.x, y: w.pos.y } : {}) }, { title: w.name, dir: path.join('windows-profile', w.id), size });
  const exe = browserOf(root);
  if (!exe) return { ok: false, error: 'browser' };
  const profile = path.join(home(), 'windows-profile', w.id), first = !fs.existsSync(profile);
  fs.mkdirSync(profile, { recursive: true });
  const args = [`--app=${url}`, `--user-data-dir=${profile}`, '--no-first-run', '--no-default-browser-check'];
  // where it was is the browser's own memory (its profile); the first time, and when fixed, Trinity says where
  if (w.place === 'full') args.push('--start-maximized');
  else if (first || w.place === 'fixed') {
    args.push(`--window-size=${size.w},${size.h}`);
    if (w.pos) args.push(`--window-position=${w.pos.x},${w.pos.y}`);
  }
  let child;
  try { child = spawn(exe, args, { detached: true, stdio: 'ignore' }); } catch { return { ok: false, error: 'browser' }; }
  child.on('error', () => opened.delete(w.id));
  child.unref();
  opened.set(w.id, child);
  return { ok: true, id: w.id, url };
}

function browserOf(root) {
  const d = require('./roam').defaults(root);
  const expand = s => String(s).replace(/%([^%]+)%/g, (m, k) => process.env[k] || '');
  return (d.browsers || []).map(expand).find(f => f && fs.existsSync(f)) || null;
}

/** The windows to open with Trinity (start: true). */
const atStart = root => list(root).windows.filter(w => w.start);

module.exports = { KINDS, PLACES, SCOPES, clean, list, find, save, remove, exportOf, importFile, open, atStart, urlOf, dirOf };
