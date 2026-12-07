'use strict';

const fs = require('node:fs');
const path = require('node:path');

/**
 * Bilder der Bereiche (Entwurf bereiche-v5, Teil 2; docs/bereiche.md „Bilder“): one picture per area, per topic and per
 * condition, like the project's picture in the internal. They lie in the area's own folder and travel with it when it
 * is shared; a subfolder keeps them out of the gallery „Bilder und Videos“ of sharing (lib/platform-media.js lists
 * media/ only):
 *
 *   <area>/media/pictures/area.<ext>                    the area (list card, band over the head)
 *   <area>/media/pictures/topic.<topic>.<ext>           a topic (its card, its page)
 *   <area>/media/pictures/condition.<topic>.<id>.<ext>  a condition (its page)
 *
 * Basis has no area.md, but its pictures lie in areas/basis/media/pictures/ all the same, like its board.
 * The browser makes pictures small before they come (core/icons.js shrinkWide); here only type and size are checked.
 *
 *   what            'area' | 'topic:<topic>' | 'condition:<topic>/<id>'
 *   list(root, id)  { area: p, topics: { <topic>: p }, conditions: { '<topic>/<id>': p } }, p = { v (the file's version, mtime), video }
 *   find(root, id, what)  { file, mime, size } | null
 *   set(root, id, what, { mime, data } | { remove: true })  → { ok, file } | { ok: false, error: 'missing' | 'what' | 'type' | 'big' }
 */

const MIME = { '.webp': 'image/webp', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.mp4': 'video/mp4', '.webm': 'video/webm' };
const MAX_IMAGE = 2 * 1024 * 1024;     // a picture, already made small by the browser
const MAX_VIDEO = 15 * 1024 * 1024;    // a short video goes as it is
const PART = /^[a-z0-9][a-z0-9-]{0,63}$/;

const A = () => require('./areas');
const dirOf = (root, id) => { const a = A().read(root, id); return a ? path.join(path.dirname(a.file), 'media', 'pictures') : null; };

/** 'area' | 'topic:<t>' | 'condition:<t>/<c>' → the file's name without its extension, or null. */
function baseOf(what) {
  const w = String(what || '');
  if (w === 'area') return 'area';
  let m = /^topic:([^/]+)$/.exec(w);
  if (m && PART.test(m[1])) return 'topic.' + m[1];
  m = /^condition:([^/]+)\/([^/]+)$/.exec(w);
  if (m && PART.test(m[1]) && PART.test(m[2])) return 'condition.' + m[1] + '.' + m[2];
  return null;
}

function names(dir) { try { return fs.readdirSync(dir).filter(n => MIME[path.extname(n).toLowerCase()]); } catch { return []; } }

function find(root, id, what) {
  const dir = dirOf(root, id), base = baseOf(what);
  if (!dir || !base) return null;
  const n = names(dir).find(x => x.slice(0, -path.extname(x).length) === base);
  if (!n) return null;
  const file = path.join(dir, n), st = fs.statSync(file);
  return { file, mime: MIME[path.extname(n).toLowerCase()], size: st.size, v: Math.round(st.mtimeMs) };
}

function list(root, id) {
  const dir = dirOf(root, id), out = { area: null, topics: {}, conditions: {} };
  if (!dir) return out;
  for (const n of names(dir)) {
    const base = n.slice(0, -path.extname(n).length);
    const v = { v: Math.round(fs.statSync(path.join(dir, n)).mtimeMs), video: MIME[path.extname(n).toLowerCase()].startsWith('video/') };
    const parts = base.split('.');
    if (base === 'area') out.area = v;
    else if (parts[0] === 'topic' && parts.length === 2) out.topics[parts[1]] = v;
    else if (parts[0] === 'condition' && parts.length === 3) out.conditions[parts[1] + '/' + parts[2]] = v;
  }
  return out;
}

function set(root, id, what, body = {}) {
  const dir = dirOf(root, id), base = baseOf(what);
  if (!dir) return { ok: false, error: 'missing' };
  if (!base) return { ok: false, error: 'what' };
  const old = find(root, id, what);
  if (body.remove) {
    if (old) fs.rmSync(old.file, { force: true });
    return { ok: true, file: old ? old.file : '' };
  }
  const ext = Object.keys(MIME).find(e => MIME[e] === body.mime);
  const buf = ext && typeof body.data === 'string' ? Buffer.from(body.data, 'base64') : null;
  if (!buf || !buf.length) return { ok: false, error: 'type' };
  if (buf.length > (body.mime.startsWith('video/') ? MAX_VIDEO : MAX_IMAGE)) return { ok: false, error: 'big' };
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
  if (old) fs.rmSync(old.file, { force: true });
  const file = path.join(dir, base + (ext === '.jpeg' ? '.jpg' : ext));
  fs.writeFileSync(file, buf);
  return { ok: true, file, ...(old && old.file !== file ? { removed: old.file } : {}) };
}

module.exports = { list, find, set, baseOf, MIME, MAX_IMAGE, MAX_VIDEO };
