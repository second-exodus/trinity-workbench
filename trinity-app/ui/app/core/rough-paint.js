import { reactive } from 'vue';
import rough from '../vendor/rough.esm.js';
import { api } from './api.js';

/**
 * How the drawing board's shapes look (design entwicklung/design/trinity-an-der-tafel.html): Strich „Skizze“ draws
 * rect, ellipse, line and arrow with rough.js (vendor/rough.esm.js, MIT) — a little crooked, drawn twice, like a pen —
 * and writes text in the handwriting (--font-hand, Caveat); Strich „Sauber“ draws the same shapes straight, in the
 * look's body font. A rect or ellipse may be filled: `f` = 'hachure' (lines in the shape's colour, quiet) or 'solid'
 * (the colour, very light). The saved sketch is the same in both; only the picture differs.
 * Each shape keeps its own wobble (a seed from its id), so it does not shake when it moves or the board redraws.
 * Used by the board (DrawBoard.js), the stage (StageModal.js) and the card in the chat (sketch.js sketchSvg).
 * Einstellungen › Trinity › Zeichenbrett sets the stroke and Trinity's colour (engine/lib/draw-file.js).
 */
export const look = reactive({ stroke: 'sketch', color: 'accent', loaded: false });
let loading = null;
export function loadLook(force = false) {
  if (loading && !force) return loading;
  loading = api.draw().then(r => takeLook(r && r.settings)).catch(() => { look.loaded = true; });
  return loading;
}
export function takeLook(s) {
  if (s) { look.stroke = s.stroke === 'clean' ? 'clean' : 'sketch'; look.color = String(s.color || 'accent'); }
  look.loaded = true;
}
export const sketchy = () => look.stroke !== 'clean';

// the handwriting runs small next to the body font: the same size number reads alike in both
export const HAND = 1.3;
export const HATCH_ALPHA = 0.26, SOLID_ALPHA = 0.14;
export const FILLS = ['', 'hachure', 'solid'];

/** The font of a text of `size` on the board, in the current stroke. tok(name) reads a look token. */
export function fontOf(size, tok) {
  return sketchy() ? `600 ${size * HAND}px ${tok('font-hand') || 'cursive'}` : `${size}px ${tok('font-body') || 'system-ui, sans-serif'}`;
}

const gen = rough.generator();
// a shape being drawn has no id yet: its start point keeps the wobble still while the pointer moves
const seedOf = s => { const k = String(s.id || (s.p ? s.p[0] + ',' + s.p[1] : '')); let h = 7; for (let i = 0; i < k.length; i++) h = (h * 31 + k.charCodeAt(i)) | 0; return (Math.abs(h) % 2147483646) + 1; };
export const ROUGH = ['rect', 'ellipse', 'line', 'arrow'];

/** The arrow's head: two short strokes back from the tip. */
export function headOf(x1, y1, x2, y2, w = 2) {
  const a = Math.atan2(y2 - y1, x2 - x1), l = 8 + w * 2.5;
  return [[x2 - l * Math.cos(a - .45), y2 - l * Math.sin(a - .45)], [x2, y2], [x2 - l * Math.cos(a + .45), y2 - l * Math.sin(a + .45)]];
}

// the parts of a shape as SVG paths, kept per shape object and what they depend on (a shape being drawn changes in place):
// [{ d, kind: 'stroke' | 'hatch' | 'solid' }]; the colours are filled in when painting
const cache = new WeakMap();
export function partsOf(s) {
  if (!ROUGH.includes(s.t) || !s.p) return [];
  const key = look.stroke + '|' + s.p.join(',') + '|' + (s.f || '') + '|' + (s.w || 2) + '|' + (s.id || ''), had = cache.get(s);
  if (had && had.key === key) return had.parts;
  const w = s.w || 2, clean = !sketchy();
  const o = { seed: seedOf(s), stroke: 'S', strokeWidth: w, roughness: clean ? 0 : 0.9, bowing: clean ? 0 : 0.5, maxRandomnessOffset: clean ? 0 : 1.6,
    disableMultiStroke: clean, disableMultiStrokeFill: clean, preserveVertices: clean };
  if ((s.t === 'rect' || s.t === 'ellipse') && (s.f === 'hachure' || s.f === 'solid')) Object.assign(o, { fill: 'F', fillStyle: s.f, hachureGap: 7 + w * 2.5, fillWeight: Math.max(1, w * 0.5), hachureAngle: -41 });
  const [x1, y1, x2, y2] = s.p, ds = [];
  if (s.t === 'rect') ds.push(gen.rectangle(Math.min(x1, x2), Math.min(y1, y2), Math.abs(x2 - x1), Math.abs(y2 - y1), o));
  else if (s.t === 'ellipse') ds.push(gen.ellipse((x1 + x2) / 2, (y1 + y2) / 2, Math.abs(x2 - x1), Math.abs(y2 - y1), o));
  else {
    ds.push(gen.line(x1, y1, x2, y2, o));
    if (s.t === 'arrow') ds.push(gen.linearPath(headOf(x1, y1, x2, y2, w), o));
  }
  const parts = [];
  for (const d of ds) for (const p of gen.toPaths(d)) parts.push({ d: p.d, kind: p.stroke === 'S' ? 'stroke' : p.fill === 'F' ? 'solid' : 'hatch', w: p.strokeWidth });
  // the fill below, the outline over it
  parts.sort((a, b) => (a.kind === 'stroke') - (b.kind === 'stroke'));
  cache.set(s, { key, parts });
  return parts;
}

// path lengths, for drawing a part only up to where the pen is
const lens = new Map();
let meter = null;
function lenOf(d) {
  if (lens.has(d)) return lens.get(d);
  meter = meter || document.createElementNS('http://www.w3.org/2000/svg', 'path');
  meter.setAttribute('d', d);
  let n = 100; try { n = meter.getTotalLength(); } catch { /* keep the guess */ }
  if (lens.size > 4000) lens.clear();
  lens.set(d, n);
  return n;
}

/**
 * Paints a rect, ellipse, line or arrow on a canvas in `color`; `k` (0…1) is how much of it is drawn: the pen
 * runs along the outline, the fill comes with it. Returns where the pen is (the stage draws a dot there).
 */
export function paintRough(c, s, color, k = 1) {
  const parts = partsOf(s);
  if (!parts.length || k <= 0) return null;
  c.save();
  c.strokeStyle = c.fillStyle = color; c.lineCap = 'round'; c.lineJoin = 'round';
  const strokes = parts.filter(p => p.kind === 'stroke'), total = strokes.reduce((n, p) => n + (k < 1 ? lenOf(p.d) : 0), 0);
  for (const p of parts) {
    if (p.kind === 'solid') { c.globalAlpha = SOLID_ALPHA * k; c.fill(new Path2D(p.d)); continue; }
    if (p.kind === 'hatch') { c.globalAlpha = HATCH_ALPHA * k; c.lineWidth = p.w || 1; c.stroke(new Path2D(p.d)); }
  }
  c.globalAlpha = 1;
  let left = total * k;
  for (const p of strokes) {
    c.lineWidth = p.w || s.w || 2;
    if (k >= 1) { c.stroke(new Path2D(p.d)); continue; }
    if (left <= 0) break;
    const n = lenOf(p.d);
    c.setLineDash([Math.min(left, n), n + 1]); c.stroke(new Path2D(p.d)); left -= n;
  }
  c.restore();
  const [x1, y1, x2, y2] = s.p;
  if (s.t === 'line' || s.t === 'arrow') return [x1 + (x2 - x1) * k, y1 + (y2 - y1) * k];
  const cx = (x1 + x2) / 2, cy = (y1 + y2) / 2, a = -Math.PI / 2 + Math.PI * 2 * k;
  return [cx + Math.abs(x2 - x1) / 2 * Math.cos(a), cy + Math.abs(y2 - y1) / 2 * Math.sin(a)];
}

/** The same shape as SVG (the card in the chat), `color` a CSS colour. */
export function roughSvg(s, color) {
  return partsOf(s).map(p => p.kind === 'solid' ? `<path d="${p.d}" fill="${color}" fill-opacity="${SOLID_ALPHA}"/>`
    : `<path d="${p.d}" fill="none" stroke="${color}" stroke-width="${p.w || s.w || 2}" stroke-linecap="round" stroke-linejoin="round"${p.kind === 'hatch' ? ` stroke-opacity="${HATCH_ALPHA}"` : ''}/>`).join('');
}

/**
 * Writes a line of text with a rim in the surface's colour first, so it stays readable on hatching and lines.
 * The caller has set font, colour and alignment.
 */
export function haloText(c, text, x, y, surface) {
  c.save(); c.strokeStyle = surface; c.lineWidth = 5; c.lineJoin = 'round'; c.strokeText(text, x, y); c.restore();
  c.fillText(text, x, y);
}

/** A text written from left to right: only the part up to `k` shows (clip). The caller has set font and colour. */
export function writeText(c, draw, box, k) {
  if (k >= 1) return draw();
  if (k <= 0) return;
  c.save(); c.beginPath(); c.rect(box[0] - 4, box[1] - 8, (box[2] - box[0] + 8) * k, box[3] - box[1] + 16); c.clip();
  draw(); c.restore();
}
