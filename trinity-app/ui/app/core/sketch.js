import { portOf, route } from './wires.js';

/**
 * What the drawing board (DrawBoard.js) and a sketch on the stage (StageModal.js) share about connections.
 * A sketch ("trinity-sketch") is a list of shapes; every shape but a connection can be connected:
 *   block      rect · ellipse · pen · text, with an `id`; every shape but a text may carry a `label` in its middle (a link's sits beside its relation)
 *   link       { t: 'link', id, a: { id, side }, b: { id, side }, rel, route, pts, arrow, c, w }
 *              a and b name the blocks and the side (t r b l) the line docks at; rel is a relation of the
 *              sketch ({ id, name, dashed } in `relations`), route curve · straight · step · custom (pts = bends)
 * The geometry of the line is the workflow drawing's (core/wires.js), drawn on a canvas through Path2D.
 */

export const LINKABLE = ['rect', 'ellipse', 'pen', 'text'];
export const LH = 1.25;   // text line height

export const newId = () => 's' + Date.now().toString(36).slice(-5) + Math.random().toString(36).slice(2, 6);

/** Every shape gets an id, every link drops when one of its blocks is gone (older sketches had neither). */
export function withIds(shapes) {
  const out = shapes.map(s => (!s.id ? { ...s, id: newId() } : s));
  const ids = new Set(out.filter(s => LINKABLE.includes(s.t)).map(s => s.id));
  return out.filter(s => s.t !== 'link' || (s.a && s.b && ids.has(s.a.id) && ids.has(s.b.id) && s.a.id !== s.b.id));
}

/** The box of a block: [left, top, right, bottom]. `measure(text, size)` gives a line's width. */
export function boxOf(s, measure) {
  if (s.t === 'pen') { const xs = s.pts.map(p => p[0]), ys = s.pts.map(p => p[1]); return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)]; }
  if (s.t === 'text') { const lines = String(s.s).split('\n'); return [s.x, s.y, s.x + Math.max(...lines.map(l => measure(l, s.size))), s.y + lines.length * s.size * LH]; }
  const [x1, y1, x2, y2] = s.p; return [Math.min(x1, x2), Math.min(y1, y2), Math.max(x1, x2), Math.max(y1, y2)];
}
// a text's circles sit a little off its letters
const PAD = { text: 6, pen: 4 };
export const dockBox = (s, measure) => { const b = boxOf(s, measure), p = PAD[s.t] || 0; return [b[0] - p, b[1] - p, b[2] + p, b[3] + p]; };

/** The line of a link: { d, ar, mids, at, pts } (core/wires.js), or null when a block is missing. */
export function linkGeo(l, byId, measure) {
  const A = byId(l.a && l.a.id), B = byId(l.b && l.b.id);
  if (!A || !B) return null;
  const ba = dockBox(A, measure), bb = dockBox(B, measure);
  return route(portOf(ba, l.a.side), l.a.side, portOf(bb, l.b.side), l.b.side, l.route || 'curve', l.pts || [], { arrow: l.arrow !== false });
}

/** The box around a link: its line and its bends. */
export function linkBox(g) {
  const P = g ? g.pts : [];
  if (!P.length) return null;
  const xs = P.map(p => p[0]), ys = P.map(p => p[1]);
  return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
}

/**
 * Draws a link on a canvas. o: { color, surface, font(size), rel: { name, dashed } | null, k } — k (0…1) draws
 * only the first part of the line (the stage draws stroke by stroke); the arrow and the name come at the end.
 */
export function paintLink(c, l, g, o) {
  if (!g) return null;
  c.save();
  c.strokeStyle = c.fillStyle = o.color; c.lineWidth = l.w || 2; c.lineCap = 'round'; c.lineJoin = 'round';
  if (o.rel && o.rel.dashed) c.setLineDash([6, 5]);
  const k = o.k == null ? 1 : o.k;
  let tip = null;
  if (k >= 1) c.stroke(new Path2D(g.d));
  else {
    // along its length, so a straight line grows too (not only one with many points)
    const seg = g.pts.map((p, i) => (i ? Math.hypot(p[0] - g.pts[i - 1][0], p[1] - g.pts[i - 1][1]) : 0));
    let left = seg.reduce((a, b) => a + b, 0) * k;
    c.beginPath(); c.moveTo(g.pts[0][0], g.pts[0][1]); tip = g.pts[0];
    for (let i = 1; i < g.pts.length && left > 0; i++) {
      const f = Math.min(1, left / (seg[i] || 1)), [ax, ay] = g.pts[i - 1], [bx, by] = g.pts[i];
      tip = [ax + (bx - ax) * f, ay + (by - ay) * f]; c.lineTo(tip[0], tip[1]); left -= seg[i];
    }
    c.stroke();
  }
  c.setLineDash([]);
  if (k >= 1) {
    if (g.ar) c.fill(new Path2D(g.ar));
    // the relation and the link's own text share the pill in the middle
    const name = [o.rel && o.rel.name, o.hideLabel ? '' : l.label].filter(Boolean).join(' · ');
    if (name) {
      c.font = o.font(12); const tw = c.measureText(name).width + 18, [x, y] = g.at;
      c.beginPath(); c.roundRect(x - tw / 2, y - 10, tw, 20, 10); c.fillStyle = o.surface; c.fill(); c.lineWidth = 1; c.stroke();
      c.fillStyle = o.color; c.textAlign = 'center'; c.textBaseline = 'middle'; c.fillText(name, x, y + 0.5);
    }
  }
  c.restore();
  return tip;
}

/** The text in a shape's middle (rect, ellipse, pen; a line or an arrow gets the surface behind it). */
export const labelSize = s => 14 + (s.w || 2);
export function paintLabel(c, s, box, o) {
  if (!s.label || s.t === 'text' || s.t === 'link') return;
  const size = labelSize(s), lines = String(s.label).split('\n'), cx = (box[0] + box[2]) / 2, cy = (box[1] + box[3]) / 2;
  c.save(); c.font = o.font(size); c.textAlign = 'center'; c.textBaseline = 'middle';
  if (s.t === 'line' || s.t === 'arrow') {
    const tw = Math.max(...lines.map(l => c.measureText(l).width)) + 10, th = lines.length * size * LH + 4;
    c.fillStyle = o.surface; c.fillRect(cx - tw / 2, cy - th / 2, tw, th);
  }
  c.fillStyle = o.color;
  // a rim in the surface's colour: the name stays readable on a hatched block
  c.strokeStyle = o.surface; c.lineWidth = 5; c.lineJoin = 'round';
  lines.forEach((ln, i) => { const y = cy + (i - (lines.length - 1) / 2) * size * LH; c.strokeText(ln, cx, y); c.fillText(ln, cx, y); });
  c.restore();
}

/** How a block is called in words: its label or text, else its kind and a number. */
export function nameOf(s, shapes, kindName) {
  const own = s.t === 'text' ? s.s : s.label;
  if (own && String(own).trim()) return String(own).replace(/\s+/g, ' ').trim();
  const same = shapes.filter(x => x.t === s.t);
  return kindName(s.t) + ' ' + (same.indexOf(s) + 1);
}

/** The connections in words, for Trinity: [{ from, rel, to, text }]. */
export function connections(shapes, relations, kindName) {
  const byId = id => shapes.find(s => s.id === id);
  return shapes.filter(s => s.t === 'link').map(l => {
    const A = byId(l.a.id), B = byId(l.b.id);
    if (!A || !B) return null;
    const from = nameOf(A, shapes, kindName), to = nameOf(B, shapes, kindName), r = (relations || []).find(x => x.id === l.rel);
    const rel = [r ? r.name : '', l.label ? String(l.label).replace(/\s+/g, ' ').trim() : ''].filter(Boolean).join(' · ');
    const end = l.arrow === false ? ' — ' : ' → ';
    return { from, rel, to, text: from + (rel ? ' — ' + rel + end : end) + to };
  }).filter(Boolean);
}

/**
 * A small picture of a sketch as SVG (the card in the chat): { viewBox, html }. Text widths are estimated, the colours
 * are the look's tokens, so the picture follows the theme like the board does,
 * in the board's stroke: o.rough(shape, colour) gives a shape's SVG in the pen-like stroke ('' = draw it plain here),
 * o.hand the size factor of the handwriting (0 = the body font) — the caller has them from core/rough-paint.js.
 */
export function sketchSvg(shapes, o = {}) {
  const est = (s, size) => String(s).length * size * 0.55;
  const esc = s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  const col = c => `var(--${/^[a-z0-9-]+$/.test(c || '') ? c : 'text'})`;
  const byId = id => shapes.find(s => s.id === id && s.t !== 'link');
  const boxes = [], parts = [], hand = o.hand || 0;
  const txt = size => (hand ? `font-size="${size * hand}" style="font-family:var(--font-hand);font-weight:600"` : `font-size="${size}"`);
  const rough = s => (o.rough ? o.rough(s, col(s.c)) || '' : '');
  for (const s of shapes) {
    const st = `stroke="${col(s.c)}" stroke-width="${s.w || 2}" fill="none" stroke-linecap="round" stroke-linejoin="round"`;
    if (s.t === 'link') {
      const g = linkGeo(s, byId, est); if (!g) continue;
      boxes.push(linkBox(g));
      parts.push(`<path d="${g.d}" ${st}/>` + (g.ar ? `<path d="${g.ar}" fill="${col(s.c)}"/>` : ''));
      continue;
    }
    const b = boxOf(s, est); boxes.push(b);
    const r = rough(s);
    if (r) parts.push(r);
    else if (s.t === 'rect') parts.push(`<rect x="${b[0]}" y="${b[1]}" width="${b[2] - b[0]}" height="${b[3] - b[1]}" ${st}/>`);
    else if (s.t === 'ellipse') parts.push(`<ellipse cx="${(b[0] + b[2]) / 2}" cy="${(b[1] + b[3]) / 2}" rx="${(b[2] - b[0]) / 2}" ry="${(b[3] - b[1]) / 2}" ${st}/>`);
    else if (s.t === 'pen') parts.push(`<polyline points="${s.pts.map(p => p.join(',')).join(' ')}" ${st}/>`);
    else if (s.t === 'line' || s.t === 'arrow') parts.push(`<line x1="${s.p[0]}" y1="${s.p[1]}" x2="${s.p[2]}" y2="${s.p[3]}" ${st}/>`);
    else if (s.t === 'text') String(s.s).split('\n').forEach((ln, i) => parts.push(`<text x="${s.x}" y="${s.y + (i + 0.5) * s.size * LH}" ${txt(s.size)} dominant-baseline="middle" fill="${col(s.c)}">${esc(ln)}</text>`));
    if (s.label && s.t !== 'text') parts.push(`<text x="${(b[0] + b[2]) / 2}" y="${(b[1] + b[3]) / 2}" ${txt(labelSize(s))} text-anchor="middle" dominant-baseline="middle" fill="${col(s.c)}">${esc(String(s.label).split('\n')[0])}</text>`);
  }
  if (!boxes.length) return { viewBox: '0 0 10 10', html: '' };
  const bb = boxes.filter(Boolean).reduce((a, b) => [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[2], b[2]), Math.max(a[3], b[3])]);
  const pad = 16;
  return { viewBox: `${bb[0] - pad} ${bb[1] - pad} ${bb[2] - bb[0] + pad * 2} ${bb[3] - bb[1] + pad * 2}`, html: parts.join('') };
}
