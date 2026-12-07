'use strict';

/**
 * platform-media — A1 in the workbench: the pictures and videos that explain an item this project shares.
 *
 *   list(root, src)                        [{ file, name, type, mime, size, caption, committed }] in their order
 *   file(root, kind, name, file)           the absolute path of one of them (for /api/platform/local-media)
 *   add(root, kind, name, files)           files [{ name, data (base64) }] → written into its media folder, one commit
 *   remove(root, kind, name, file)         one taken out, one commit
 *   arrange(root, kind, name, order)       order [{ name, caption }] → media/media.json, one commit
 *
 * Where they lie: media/ in the item's own folder; next to a single file or a shared file, media/<name>/
 * (platform-share mediaDir). Order and captions in media/media.json; without it by file name, the caption from the
 * name (01-review-im-pr.png → "Review im pr"), the same rule as the server's (trinity-internal lib/media.js).
 * Only what is committed can be shared, so every change is committed right away — in a temporary index, so nothing
 * else the person has staged goes along. Trinity never pushes.
 */

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const MIME = {
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp', '.svg': 'image/svg+xml',
  '.mp4': 'video/mp4', '.webm': 'video/webm',
};
// the puzzle's small picture lies here too, but it is no part of the gallery (lib/puzzle-icon.js)
const ICON = /^icon\.(webp|png|jpe?g|svg)$/i;
const MAX_MB = 40;      // one file through the workbench (the server takes up to its limits.mediaMb, 50 by default)
const MAX_FILES = 24;   // as the server's limits.mediaFiles

const share = () => require('./platform-share');
const readJson = f => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return null; } };
const tryGit = (root, args) => { try { return execFileSync('git', args, { cwd: root, stdio: ['ignore', 'pipe', 'pipe'] }).toString().trim(); } catch { return ''; } };

function captionOf(name) {
  const words = path.basename(name, path.extname(name)).replace(/^\d+[-_. ]*/, '').replace(/[-_]+/g, ' ').trim();
  return words ? words[0].toUpperCase() + words.slice(1) : '';
}
// a file name that is safe on every system and keeps its kind
function safeName(name) {
  const ext = path.extname(String(name)).toLowerCase();
  const base = path.basename(String(name), path.extname(String(name))).toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '')
    .replace(/ß/g, 'ss').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60);
  return MIME[ext] && base ? base + ext : '';
}

function list(root, src) {
  const dir = share().mediaDir(src);
  if (!fs.existsSync(dir)) return [];   // nothing shared from this source yet
  const said = (readJson(path.join(dir, 'media.json')) || []).filter(x => x && typeof x.file === 'string');
  const rank = n => { const i = said.findIndex(x => x.file === n); return i < 0 ? said.length : i; };
  const tracked = new Set(tryGit(root, ['ls-files', '-z', '--', path.relative(root, dir)]).split('\0').filter(Boolean).map(f => path.basename(f)));
  const dirty = new Set(tryGit(root, ['status', '--porcelain', '--', path.relative(root, dir)]).split(/\r?\n/).filter(Boolean).map(l => path.basename(l.slice(3).replace(/^"|"$/g, ''))));
  return fs.readdirSync(dir).filter(n => MIME[path.extname(n).toLowerCase()] && !ICON.test(n) && fs.statSync(path.join(dir, n)).isFile())
    .sort((a, b) => rank(a) - rank(b) || a.localeCompare(b))
    .map(n => {
      const mime = MIME[path.extname(n).toLowerCase()];
      const own = said.find(x => x.file === n);
      return {
        file: 'media/' + n, name: n, type: mime.startsWith('video/') ? 'video' : 'image', mime, size: fs.statSync(path.join(dir, n)).size,
        caption: own && typeof own.caption === 'string' ? own.caption : captionOf(n), committed: tracked.has(n) && !dirty.has(n),
      };
    });
}

function where(root, kind, name) {
  const src = share().find(root, { kind: String(kind), name: String(name) });
  return src ? { src, dir: share().mediaDir(src) } : null;
}

function file(root, kind, name, f) {
  const w = where(root, kind, name);
  const n = path.basename(String(f || ''));
  if (!w || !n || !MIME[path.extname(n).toLowerCase()]) return '';
  const abs = path.join(w.dir, n);
  return fs.existsSync(abs) ? abs : '';
}

// one commit with exactly these paths, built in a temporary index: the person's staged work stays theirs
function commit(root, paths, message) {
  if (!tryGit(root, ['rev-parse', '--show-toplevel'])) return { committed: false, reason: 'no-git' };
  const tmp = path.join(os.tmpdir(), `trinity-medien-${process.pid}-${Date.now()}.index`);
  const env = { ...process.env, GIT_INDEX_FILE: tmp };
  const g = (args, opts = {}) => execFileSync('git', args, { cwd: root, stdio: ['pipe', 'pipe', 'pipe'], ...opts }).toString().trim();
  const rel = paths.map(p => path.relative(root, p).split(path.sep).join('/'));
  try {
    const head = tryGit(root, ['rev-parse', '--verify', '-q', 'HEAD']);
    if (head) g(['read-tree', 'HEAD'], { env });
    g(['add', '-A', '--', ...rel], { env });
    require('./commit-checks').guard(root, env, head || null);
    const tree = g(['write-tree'], { env });
    if (head && tree === g(['rev-parse', 'HEAD^{tree}'])) return { committed: false };
    const c = g(['commit-tree', tree, ...(head ? ['-p', head] : []), '-F', '-'], { input: message });
    g(['update-ref', '-m', 'trinity: medien', 'HEAD', c, ...(head ? [head] : [])]);
    // the person's index learns these files, nothing else in it changes
    tryGit(root, ['reset', '-q', '--', ...rel]);
    return { committed: true, commit: c.slice(0, 12) };
  } catch (e) {
    return { committed: false, reason: String(e.stderr || e.message).trim().split('\n').pop() };
  } finally { fs.rmSync(tmp, { force: true }); }
}

const message = (root, key, vars) => 'trinity: ' + require('./i18n').commitMsg(root, key, vars);

function add(root, kind, name, files = []) {
  const w = where(root, kind, name);
  if (!w) return { ok: false, error: 'missing' };
  const have = list(root, w.src).length;
  if (have + files.length > MAX_FILES) return { ok: false, error: 'too-many', max: MAX_FILES };
  const written = [];
  for (const f of files) {
    const n = safeName(f && f.name);
    if (!n) return { ok: false, error: 'type', name: f && f.name };
    const buf = Buffer.from(String(f.data || ''), 'base64');
    if (!buf.length) return { ok: false, error: 'empty', name: f.name };
    if (buf.length > MAX_MB * 1024 * 1024) return { ok: false, error: 'too-large', name: f.name, max: MAX_MB };
    let target = n, i = 2;
    while (fs.existsSync(path.join(w.dir, target)) || written.some(x => path.basename(x) === target)) target = n.replace(/(\.[a-z0-9]+)$/, `-${i++}$1`);
    written.push(path.join(w.dir, target));
    fs.mkdirSync(w.dir, { recursive: true });
    fs.writeFileSync(path.join(w.dir, target), buf);
  }
  const c = commit(root, written, message(root, 'media.add', { name: w.src.title || w.src.name, n: written.length }));
  return { ok: true, added: written.map(f => path.basename(f)), ...c, media: list(root, w.src) };
}

function remove(root, kind, name, f) {
  const w = where(root, kind, name);
  const abs = w && file(root, kind, name, f);
  if (!abs) return { ok: false, error: 'missing' };
  fs.rmSync(abs);
  const touched = [abs];
  // media.json forgets it too
  const meta = path.join(w.dir, 'media.json');
  const said = readJson(meta);
  if (Array.isArray(said) && said.some(x => x && x.file === path.basename(abs))) {
    fs.writeFileSync(meta, JSON.stringify(said.filter(x => x && x.file !== path.basename(abs)), null, 2) + '\n');
    touched.push(meta);
  }
  const c = commit(root, touched, message(root, 'media.remove', { name: w.src.title || w.src.name, file: path.basename(abs) }));
  return { ok: true, ...c, media: list(root, w.src) };
}

function arrange(root, kind, name, order = []) {
  const w = where(root, kind, name);
  if (!w || !fs.existsSync(w.dir)) return { ok: false, error: 'missing' };
  const there = new Set(list(root, w.src).map(x => x.name));
  const out = [];
  for (const x of order) {
    const n = path.basename(String((x && x.name) || ''));
    if (!there.has(n) || out.some(o => o.file === n)) continue;
    const caption = String((x && x.caption) || '').trim().slice(0, 300);
    out.push({ file: n, ...(caption ? { caption } : {}) });
  }
  const meta = path.join(w.dir, 'media.json');
  fs.writeFileSync(meta, JSON.stringify(out, null, 2) + '\n');
  const c = commit(root, [meta], message(root, 'media.arrange', { name: w.src.title || w.src.name }));
  return { ok: true, ...c, media: list(root, w.src) };
}

module.exports = { list, file, add, remove, arrange, commit, captionOf, safeName, MIME, MAX_MB, MAX_FILES, ICON };
