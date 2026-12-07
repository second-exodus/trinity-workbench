'use strict';

/**
 * puzzle-icon — the small picture of a puzzle (design: entwicklung/design/puzzle-bilder.html, docs/puzzle-bilder.md).
 * It is part of the puzzle, not an asset: no asset rules, not in the library, and not in the gallery of "Bilder und Videos".
 *
 *   KINDS                               the puzzles that can have one
 *   list(root)                          { '<kind>:<id>': { v, ext, path } } every picture there is
 *   find(root, kind, id)                { abs, ext, path, v } or null
 *   put(root, kind, id, { ext, data })  validates, replaces, one commit
 *   remove(root, kind, id)              deletes, one commit
 *   check(buf, ext, limits)             '' or why the file does not fit (error code)
 *   settings(root) · folder(root, kind) what is set, for Einstellungen
 *   setFolder(root, kind, { dir, take, plan })   where the pictures of a kind lie
 *
 * Where a picture lies, first match:
 *   a folder set for the kind (config.json → pictures.<kind>.dir)   <dir>/<kind>/<name>.<ext>
 *   beside its puzzle, a puzzle with a folder of its own            <folder>/media/icon.<ext>
 *   beside its puzzle, a single file                                <folder>/media/<name>/icon.<ext>
 *   a puzzle Trinity may not write beside („Gelesen aus“, shipped)  <Neues in>/media/<name>/icon.<ext>
 * After „Liegen lassen“ a picture stays where it was: every place is looked at, the folder that is set first.
 *
 * Small on purpose: the browser draws it 256 × 256 as webp (ui/app/core/icons.js), here only the kind and the size are
 * checked, because the program has no image library and an AI has no browser. Numbers in config.json → pictures.
 * Every change is one commit in a temporary index (platform-media.commit). Trinity never pushes.
 */

const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { paths, readProjectConfig } = require('./paths');

const KINDS = ['rules', 'conventions', 'skills', 'agents', 'hooks', 'workflows', 'mcp', 'modules', 'docs', 'tasks'];
const EXTS = ['webp', 'png', 'jpg', 'jpeg', 'svg'];
const DEFAULTS = { px: 256, maxKb: 100, svgKb: 30 };
const MIME = { webp: 'image/webp', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', svg: 'image/svg+xml' };

const slash = s => s.split(path.sep).join('/');
const rel = (root, f) => slash(path.relative(root, f));
const media = () => require('./platform-media');
const slug = s => String(s || '').toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '').replace(/ß/g, 'ss').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 80);
const inside = (dir, f) => { const r = path.relative(dir, f); return !!r && !r.startsWith('..') && !path.isAbsolute(r); };
const tryGit = (root, args) => { try { return execFileSync('git', args, { cwd: root, stdio: ['ignore', 'pipe', 'pipe'] }).toString().trim(); } catch { return ''; } };

function config(root) {
  const got = (readProjectConfig(root) || {}).pictures;
  return got && typeof got === 'object' ? got : {};
}
function limits(root) {
  const c = config(root), out = {};
  for (const [k, d] of Object.entries(DEFAULTS)) { const n = Number(c[k]); out[k] = Number.isFinite(n) && n > 0 ? n : d; }
  return out;
}
function dirOf(root, kind) {
  const d = (config(root)[kind] || {}).dir;
  return typeof d === 'string' && d.trim() ? d.trim().replace(/\\/g, '/').replace(/\/+$/, '') : '';
}

function itemsOf(root, kind) {
  if (!KINDS.includes(kind)) return [];
  const got = require('./puzzles').get(root, kind);
  if (!got.puzzle) return [];
  try { return got.puzzle.list(root) || []; } catch { return []; }
}
const itemOf = (root, kind, id) => itemsOf(root, kind).find(x => String(x.id) === String(id)) || null;

// where Trinity creates new ones of this kind, absolute; '' when the kind has no such folder
function writeDir(root, kind) {
  const p = paths(root);
  const known = { rules: p.rulesDir, conventions: p.conventionsDir, skills: p.skillsDir, agents: p.agentsDir, hooks: p.hooksDir, modules: p.modulesDir, tasks: p.tasksDir };
  return known[kind] || path.join(kind === 'docs' || kind === 'tasks' ? p.memoryDir : p.brainDir, kind);
}

/** Every place a picture of this puzzle can lie, the one to write to first: [{ dir, base }]. */
function places(root, kind, item) {
  const name = slug(String(item.id).replace(/\//g, '-').replace(/\.(md|markdown|txt)$/i, ''));
  const out = [];
  const set = dirOf(root, kind);
  if (set) out.push({ dir: path.resolve(root, set, kind), base: name });
  const file = item.file ? path.resolve(root, String(item.file)) : '';
  const wd = writeDir(root, kind);
  const appDir = path.resolve(paths(root).appDir);
  if (file && inside(path.resolve(root), file) && !inside(appDir, file) && inside(wd, file)) {
    const dir = path.dirname(file);
    const ownFolder = /^[A-Z][A-Z-]*\.md$/.test(path.basename(file)) && path.basename(dir) === String(item.id).split('/').pop();
    out.push({ dir: ownFolder ? path.join(dir, 'media') : path.join(dir, 'media', name), base: 'icon' });
  }
  out.push({ dir: path.join(wd, 'media', name), base: 'icon' });
  return out;
}
const existing = pl => { for (const ext of EXTS) { const abs = path.join(pl.dir, `${pl.base}.${ext}`); if (fs.existsSync(abs)) return { abs, ext }; } return null; };

function locate(root, kind, item) {
  for (const pl of places(root, kind, item)) {
    const got = existing(pl);
    if (got) return { ...got, path: rel(root, got.abs), v: Math.round(fs.statSync(got.abs).mtimeMs) };
  }
  return null;
}

function list(root) {
  const out = {};
  for (const kind of KINDS) for (const item of itemsOf(root, kind)) {
    const got = locate(root, kind, item);
    if (got) out[`${kind}:${item.id}`] = { v: got.v, ext: got.ext, path: got.path };
  }
  return out;
}

function find(root, kind, id) {
  const item = itemOf(root, kind, id);
  return item ? locate(root, kind, item) : null;
}

/** Where this puzzle's picture is written to, shown beside the field: a path with the file name, no extension decided. */
function target(root, kind, id) {
  const item = itemOf(root, kind, id);
  if (!item) return '';
  const pl = places(root, kind, item)[0];
  return rel(root, path.join(pl.dir, pl.base));
}

// ── what may go in ──

const LOOKS = {
  webp: b => b.length > 12 && b.toString('latin1', 0, 4) === 'RIFF' && b.toString('latin1', 8, 12) === 'WEBP',
  png: b => b.length > 8 && b[0] === 0x89 && b.toString('latin1', 1, 4) === 'PNG',
  jpg: b => b.length > 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff,
};
LOOKS.jpeg = LOOKS.jpg;

/** Whether an SVG is only a drawing: nothing that runs and nothing that loads from elsewhere. */
function svgSafe(text) {
  if (!/^\s*(<\?xml[^>]*\?>\s*)?(<!--[\s\S]*?-->\s*)*<svg[\s>]/i.test(text) || !/<\/svg>\s*$/i.test(text)) return false;
  if (/<!DOCTYPE|<!ENTITY|<script|<foreignObject|<iframe|<object|<embed|<audio|<video|<image[\s/>]|<use[\s/>][^>]*href\s*=\s*["'](?!#)/i.test(text)) return false;
  if (/\son[a-z]+\s*=/i.test(text)) return false;
  if (/(?:href|src)\s*=\s*["']\s*(?!#)/i.test(text)) return false;
  if (/url\(\s*["']?\s*(?!#)/i.test(text) || /@import|javascript:/i.test(text)) return false;
  return true;
}

function check(buf, ext, lim = DEFAULTS) {
  const e = String(ext || '').toLowerCase().replace(/^\./, '');
  if (!EXTS.includes(e)) return 'type';
  if (!buf || !buf.length) return 'empty';
  if (e === 'svg') {
    if (buf.length > lim.svgKb * 1024) return 'svg-large';
    return svgSafe(buf.toString('utf8')) ? '' : 'svg-unsafe';
  }
  if (buf.length > lim.maxKb * 1024) return 'too-large';
  return LOOKS[e](buf) ? '' : 'not-image';
}

const message = (root, key, vars) => 'trinity: ' + require('./i18n').commitMsg(root, key, vars);

// commits exactly these paths; one that was never in git and is gone is left out (git add refuses it)
function commit(root, abs, msg) {
  const known = abs.filter(f => fs.existsSync(f) || tryGit(root, ['ls-files', '--', rel(root, f)]));
  return known.length ? media().commit(root, known, msg) : { committed: false };
}

function allHere(root, kind, item) {
  return places(root, kind, item).map(existing).filter(Boolean).map(x => x.abs);
}

function put(root, kind, id, file = {}) {
  const item = itemOf(root, kind, id);
  if (!item) return { ok: false, error: 'missing' };
  const ext = String(file.ext || '').toLowerCase().replace(/^\./, '');
  const buf = typeof file.svg === 'string' ? Buffer.from(file.svg, 'utf8') : Buffer.from(String(file.data || ''), 'base64');
  const kindOf = typeof file.svg === 'string' ? 'svg' : ext;
  const lim = limits(root);
  const bad = check(buf, kindOf, lim);
  if (bad) return { ok: false, error: bad, max: bad === 'svg-large' ? lim.svgKb : lim.maxKb };
  const before = allHere(root, kind, item);
  const pl = places(root, kind, item)[0];
  const abs = path.join(pl.dir, `${pl.base}.${kindOf}`);
  for (const f of before) if (f !== abs) fs.rmSync(f, { force: true });
  fs.mkdirSync(pl.dir, { recursive: true });
  fs.writeFileSync(abs, buf);
  const c = commit(root, [...new Set([...before, abs])], message(root, 'pic.set', { name: item.name || item.id }));
  const got = locate(root, kind, item);
  return { ok: true, ...c, icon: { v: got.v, ext: got.ext, path: got.path } };
}

function remove(root, kind, id) {
  const item = itemOf(root, kind, id);
  if (!item) return { ok: false, error: 'missing' };
  const here = allHere(root, kind, item);
  if (!here.length) return { ok: true, committed: false };
  for (const f of here) fs.rmSync(f, { force: true });
  return { ok: true, ...commit(root, here, message(root, 'pic.remove', { name: item.name || item.id })) };
}

// ── Einstellungen › <Puzzle> › Ordner › Bilder ──

function folder(root, kind) {
  const dir = dirOf(root, kind);
  const ignored = !!dir && !!tryGit(root, ['check-ignore', '--', dir.replace(/\/$/, '') + '/' + kind + '/x.webp']);
  return { kind, dir, ignored, example: dir ? `${dir}/${kind}/<name>.webp` : null, count: itemsOf(root, kind).filter(i => locate(root, kind, i)).length };
}

function settings(root) { return { ...limits(root), folders: Object.fromEntries(KINDS.map(k => [k, dirOf(root, k)])) }; }

/**
 * dir '' = beside the puzzle again. plan: only say what would happen. take: move the pictures, one commit; without it they
 * stay where they are and are still shown. A folder has to lie inside the project; one that git ignores is allowed
 * and reported, because such a picture cannot be shared.
 */
function setFolder(root, kind, { dir = '', take = false, plan = false } = {}) {
  if (!KINDS.includes(kind)) return { ok: false, error: 'missing' };
  const clean = String(dir || '').trim().replace(/\\/g, '/').replace(/\/+$/, '');
  const abs = clean ? path.resolve(root, clean) : '';
  if (clean && (path.isAbsolute(clean) || !inside(path.resolve(root), abs) || /(^|\/)\.git(\/|$)/.test(clean))) return { ok: false, error: 'outside' };
  if (clean === dirOf(root, kind)) return { ok: false, error: 'same' };
  const items = itemsOf(root, kind).map(item => ({ item, got: locate(root, kind, item) })).filter(x => x.got);
  const ignored = !!clean && !!tryGit(root, ['check-ignore', '--', `${clean}/${kind}/x.webp`]);
  if (plan) return { ok: true, count: items.length, ignored, example: clean ? `${clean}/${kind}/<name>.webp` : null };
  const file = paths(root).projectConfigFile;
  let cfg = {};
  try { cfg = JSON.parse(fs.readFileSync(file, 'utf8')); } catch { /* a new config */ }
  const pics = { ...(cfg.pictures || {}) };
  if (clean) pics[kind] = { ...(pics[kind] || {}), dir: clean }; else delete pics[kind];
  const next = { ...cfg };
  if (Object.keys(pics).length) next.pictures = pics; else delete next.pictures;
  fs.mkdirSync(path.join(file, '..'), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(next, null, 2) + '\n');
  const touched = [file];
  let moved = 0;
  if (take) for (const { item, got } of items) {
    const pl = places(root, kind, item)[0];
    const to = path.join(pl.dir, `${pl.base}.${got.ext}`);
    if (to === got.abs) continue;
    fs.mkdirSync(pl.dir, { recursive: true });
    fs.renameSync(got.abs, to);
    touched.push(got.abs, to);
    moved++;
  }
  return { ok: true, moved, kept: take ? 0 : items.length, ignored, ...commit(root, touched, message(root, 'pic.folder', { kind })), entry: folder(root, kind) };
}

/** For sharing: the picture of a source (platform-share), wherever it lies; a set folder or a fallback place counts too. */
// the share screen asks for every item in one go: the lists are read once per run, not once per item
let tick = null;
function itemsOnce(root, kind) {
  if (!tick) { tick = new Map(); setImmediate(() => { tick = null; }); }
  const key = root + '\0' + kind;
  if (!tick.has(key)) tick.set(key, itemsOf(root, kind));
  return tick.get(key);
}

function ofSource(root, src) {
  const item = itemsOnce(root, src.kind).find(i => String(i.id) === src.name || slug(String(i.id).replace(/\//g, '-').replace(/\.(md|markdown|txt)$/i, '')) === src.name);
  return item ? locate(root, src.kind, item) : null;
}

/**
 * After taking something over: a picture that came along beside its puzzle moves to the folder set here for its kind.
 * → the paths touched (for the commit of the take).
 */
function adopt(root) {
  const touched = [];
  for (const kind of KINDS) {
    if (!dirOf(root, kind)) continue;
    for (const item of itemsOf(root, kind)) {
      const [first, ...rest] = places(root, kind, item);
      if (existing(first)) continue;
      const got = rest.map(existing).find(Boolean);
      if (!got) continue;
      const to = path.join(first.dir, `${first.base}.${got.ext}`);
      fs.mkdirSync(first.dir, { recursive: true });
      fs.renameSync(got.abs, to);
      // an empty folder left behind would be a path git knows nothing about
      for (let d = path.dirname(got.abs); inside(path.resolve(root), d) && !fs.readdirSync(d).length; d = path.dirname(d)) fs.rmdirSync(d);
      touched.push(rel(root, got.abs), rel(root, to));
    }
  }
  return touched;
}

module.exports = { KINDS, EXTS, MIME, DEFAULTS, list, find, target, put, remove, check, svgSafe, limits, settings, folder, setFolder, ofSource, adopt, places };
