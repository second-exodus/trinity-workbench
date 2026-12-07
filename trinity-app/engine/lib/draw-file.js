'use strict';

const fs   = require('node:fs');
const os   = require('node:os');
const path = require('node:path');

const { paths } = require('./paths.js');

/**
 * The drawing board's defaults (Einstellungen › Trinity › Zeichenbrett, components/DrawBoard.js): where a drawing
 * is saved and under which name. A file of the person's own, never in a project:
 *
 *   ~/.trinity/draw.json      only what differs from the defaults (setup/draw/defaults.json)
 *
 *   folder  a folder in the project (relative), anywhere on this PC (absolute) or under ~; {memory} and {brain}
 *           stand for the project's folders
 *   name    the file name without .png; {date} (yyyy-mm-dd), {time} (hhmm), {n} (1); a name that is taken asks before
 *           it is replaced
 *   json    also save the shapes as <name>.json next to it, so the drawing can be drawn on again
 *   close   close the board after saving
 *   stroke  how the board draws: sketch (pen-like strokes, handwriting, ui/app/core/rough-paint.js) or clean
 *   color   Trinity's colour on the board (a look token: accent, text, wire-1 … wire-5), so her strokes stand out
 */
const home = () => process.env.TRINITY_HOME || path.join(os.homedir(), '.trinity');
const file = () => path.join(home(), 'draw.json');
const readJson = f => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return null; } };
const BAD = /[\0<>|"?*]/;

function defaults(root) {
  const d = readJson(path.join(paths(root).setupDir, 'draw', 'defaults.json')) || {};
  return { folder: String(d.folder || '{memory}/assets/zeichnungen'), name: String(d.name || 'skizze-{date}-{time}'), json: d.json !== false, close: d.close === true,
    stroke: d.stroke === 'clean' ? 'clean' : 'sketch', color: COLORS.includes(d.color) ? d.color : 'accent' };
}
const STROKES = ['sketch', 'clean'];
const COLORS = ['accent', 'text', 'wire-1', 'wire-2', 'wire-3', 'wire-4', 'wire-5'];
/** Only known keys with plausible values; what equals the default is left out. */
function clean(root, input) {
  const d = defaults(root), o = input && typeof input === 'object' ? input : {}, out = {};
  if (typeof o.folder === 'string') { const f = o.folder.trim().slice(0, 400); if (f && !BAD.test(f.replace(/^[a-z]:/i, '')) && f !== d.folder) out.folder = f; }
  if (typeof o.name === 'string') { const n = o.name.trim().replace(/\.png$/i, '').slice(0, 120); if (n && !/[\/\0<>|"?*:]/.test(n) && n !== d.name) out.name = n; }
  for (const k of ['json', 'close']) if (typeof o[k] === 'boolean' && o[k] !== d[k]) out[k] = o[k];
  if (STROKES.includes(o.stroke) && o.stroke !== d.stroke) out.stroke = o.stroke;
  if (COLORS.includes(o.color) && o.color !== d.color) out.color = o.color;
  return out;
}
/** The defaults with the person's own on top; folder also as it is meant in this project (where). */
function read(root) {
  const d = defaults(root), own = clean(root, readJson(file()) || {}), s = { ...d, ...own };
  return { settings: s, defaults: d, file: file(), where: where(root, s.folder) };
}
/** {memory}, {brain} → the project's folders (relative to the project, with /). */
function where(root, folder) {
  const p = paths(root), rel = f => path.relative(root, f).split(path.sep).join('/') || '.';
  return String(folder || '').replace(/\{memory\}/g, rel(p.memoryDir)).replace(/\{brain\}/g, rel(p.brainDir));
}
/** Change some fields: a valid value is taken (back to the default = it goes from the file), an invalid one is ignored. */
function save(root, input) {
  const d = defaults(root), inp = input && typeof input === 'object' ? input : {};
  const own = clean(root, readJson(file()) || {});
  const same = (k, v) => (k === 'name' ? String(v).trim().replace(/\.png$/i, '') : typeof v === 'string' ? v.trim() : v) === d[k];
  for (const k of ['folder', 'name', 'json', 'close', 'stroke', 'color']) {
    if (!(k in inp)) continue;
    const c = clean(root, { [k]: inp[k] });
    if (k in c) own[k] = c[k];
    else if (same(k, inp[k])) delete own[k];
  }
  fs.mkdirSync(home(), { recursive: true });
  fs.writeFileSync(file(), JSON.stringify(own, null, 2) + '\n', 'utf8');
  return { ok: true, ...read(root) };
}

module.exports = { defaults, clean, read, save, where, file, STROKES, COLORS };
