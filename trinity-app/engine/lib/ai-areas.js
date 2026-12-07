'use strict';

/**
 * ai-areas — own areas of an AI (T-JW39): a folder or a file someone wants compared besides Trinity's puzzle types.
 *
 * An AI's entry names them (lib/ai-systems.js, row „eigen: <name>“ with its place). AIs with an area of the same name
 * share its files; the originals lie in trinity-brain/ai/_areas/<name>/. Files are copied as they are. A file that is
 * only at an AI becomes an original when a person says so (adopt), never on its own.
 * Left out: binary and large files, links, and files that look like they hold secrets.
 *
 *   places(root)            → [{ ai, name, slug, file, level, single }]   single = the area is one file
 *   want(root) · found(root) · adopt(root, row)   as the translators of lib/ai-sync.js use them
 */
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { paths } = require('./paths.js');

const MAX_FILES = 300, MAX_BYTES = 256 * 1024;
const SKIP = /^(\.git|node_modules|\.DS_Store|\.cache)$/;
const SECRET = /^\.env|credential|secret|token|(^|[._-])auth\.json$|\.(pem|key|p12|pfx|keystore)$|^id_(rsa|ed25519|ecdsa)/i;

const slug = s => String(s || '').toLowerCase().replace(/ß/g, 'ss').normalize('NFKD').replace(/[̀-ͯ]/g, '').replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-+|-+$/g, '').slice(0, 40);
const dirOf = root => path.join(paths(root).brainDir, 'ai', '_areas');
const inside = (dir, f) => { const r = path.relative(dir, f); return !r || (!r.startsWith('..') && !path.isAbsolute(r)); };

function places(root) {
  const on = require('./skills-place').readSettings(root).systems, out = [];
  for (const e of require('./ai-systems').list(root)) {
    if (!on[e.id]) continue;
    for (const r of e.rows) {
      if (r.type !== 'eigen' || !r.where) continue;
      const file = r.where.startsWith('~/') ? path.join(os.homedir(), r.where.slice(2)) : path.resolve(root, r.where);
      if (inside(paths(root).brainDir, file)) continue;   // the originals are never compared with themselves
      let single = !!path.extname(path.basename(file));
      try { single = fs.statSync(file).isFile(); } catch { /* not there yet: by its name */ }
      out.push({ ai: e.id, name: r.name, slug: slug(r.name), file, level: r.level === 'rechner' ? 'global' : 'project', single });
    }
  }
  return out;
}

/** A text file that may be compared, or null. */
function textOf(file) {
  try {
    const s = fs.lstatSync(file);
    if (!s.isFile() || s.size > MAX_BYTES || SECRET.test(path.basename(file))) return null;
    const b = fs.readFileSync(file);
    return b.includes(0) ? null : b.toString('utf8');
  } catch { return null; }
}
/** rel path → text */
function filesIn(dir) {
  const out = {};
  const walk = (d, rel) => {
    let es = [];
    try { es = fs.readdirSync(d, { withFileTypes: true }); } catch { return; }
    for (const e of es.sort((a, b) => (a.name < b.name ? -1 : 1))) {
      if (Object.keys(out).length >= MAX_FILES) return;
      if (SKIP.test(e.name) || SECRET.test(e.name)) continue;
      const r = rel ? rel + '/' + e.name : e.name;
      if (e.isDirectory()) walk(path.join(d, e.name), r);
      else if (e.isFile()) { const t = textOf(path.join(d, e.name)); if (t !== null) out[r] = t; }
    }
  };
  walk(dir, '');
  return out;
}

function want(root) {
  const out = {}, seen = {};
  for (const p of places(root)) {
    const src = path.join(dirOf(root), p.slug);
    const have = seen[p.slug] || (seen[p.slug] = filesIn(src));
    for (const [rel, text] of Object.entries(have)) {
      out[p.single ? p.file : path.join(p.file, rel)] = { text, level: p.level, ai: p.ai, puzzle: rel, source: path.join(src, rel), area: p.name };
      if (p.single) break;
    }
  }
  return out;
}
/** Files at an AI that are not an original yet. */
function found(root, wanted = want(root)) {
  const out = [];
  for (const p of places(root)) {
    let have = {};
    if (!p.single) have = filesIn(p.file);
    else { const t = textOf(p.file); if (t !== null) have[path.basename(p.file)] = t; }
    for (const [rel, text] of Object.entries(have)) {
      const file = p.single ? p.file : path.join(p.file, rel);
      if (!wanted[file] && !out.some(o => o.file === file)) out.push({ ai: p.ai, area: p.name, slug: p.slug, level: p.level, puzzle: rel, file, text });
    }
  }
  return out;
}
/** A found file becomes the original. → { ok, touched } */
function adopt(root, x) {
  const dest = path.join(dirOf(root), x.slug, x.puzzle);
  if (!inside(dirOf(root), dest) || fs.existsSync(dest)) return { ok: false, error: 'exists' };
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  fs.writeFileSync(dest, x.text, 'utf8');
  return { ok: true, touched: [dest] };
}

module.exports = { slug, dirOf, places, want, found, adopt };
