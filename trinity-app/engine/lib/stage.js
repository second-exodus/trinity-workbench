'use strict';

/**
 * Trinity's stage (design entwicklung/design/buehne-fokus.html): a large window over the workbench that the AI
 * opens herself (Trinity MCP: trinity_stage) to draw, present a result, open a website or show a picture or video.
 * The MCP process asks the running workbench (POST /api/stage), which tells every open page over /api/live.
 *
 * One stage = { title, items[] }, each item one tab:
 *   sketch   { shapes, relations } in the drawing board's format (kind "trinity-sketch": pen pts, line/arrow/rect/ellipse p,
 *            text x y s size; colours as the look's token names) — drawn stroke by stroke. Blocks (rect, ellipse,
 *            pen, text) may carry an id, every shape but a text a label in its middle; a link { t: 'link', a: { id, side }, b: { id, side },
 *            rel, route, pts, arrow } connects two of them (ui/app/core/sketch.js), relations = [{ id, name, dashed }];
 *            a rect or ellipse may be filled (f: hachure | solid); by: 'trinity' marks her shapes; a label
 *            { t: 'label', s, at: [x, y], target: [x, y] } becomes a text centred on at and an arrow to target (board-ops.js)
 *   slides   { slides: [{ title, text }] }  text is markdown like the chat
 *   text     { text }                       one page of markdown
 *   web      { url }                        http(s); a page that forbids frames says so (tools.frameOf)
 *   image · video · audio  { src }          http(s) or a path in the project (served by /api/assets/file)
 * clean() keeps what is known and plausible and says what it dropped; nothing here is written to disk.
 */

const { labelShapes } = require('./board-ops');

const KINDS = ['sketch', 'slides', 'text', 'web', 'image', 'video', 'audio'];
const SHAPES = ['pen', 'line', 'arrow', 'rect', 'ellipse', 'text', 'link'];
const BLOCKS = ['pen', 'rect', 'ellipse', 'text'];
const SIDES = ['t', 'r', 'b', 'l'];
const ROUTES = ['curve', 'straight', 'step', 'custom'];
const COLORS = ['text', 'text-2', 'text-3', 'accent', 'wire-1', 'wire-2', 'wire-3', 'wire-4', 'wire-5'];
const FILLS = ['hachure', 'solid'];
const LIMIT = { items: 12, shapes: 600, points: 2000, slides: 40, text: 40000, title: 120 };

const isObj = v => v && typeof v === 'object' && !Array.isArray(v);
const num = v => (Number.isFinite(+v) ? Math.round(+v * 10) / 10 : null);
const str = (v, n) => String(v ?? '').slice(0, n);
const isWeb = u => /^https?:\/\/[^\s]+$/i.test(String(u || ''));
// a path inside the project, never ".." out of it, never absolute
const isRel = p => { const s = String(p || '').replace(/\\/g, '/'); return !!s && !/^([a-z][a-z0-9+.-]*:|\/)/i.test(s) && !s.split('/').includes('..'); };

const isId = v => typeof v === 'string' && /^[\w-]{1,40}$/.test(v);
const pointList = v => (Array.isArray(v) ? v : []).slice(0, LIMIT.points).map(p => (Array.isArray(p) ? [num(p[0]), num(p[1])] : null)).filter(p => p && p[0] !== null && p[1] !== null);

function shape(s) {
  if (!isObj(s) || !SHAPES.includes(s.t)) return null;
  const out = { t: s.t, c: COLORS.includes(s.c) ? s.c : 'text', w: [1, 2, 3, 4, 6].includes(+s.w) ? +s.w : 2 };
  // every shape keeps its id (a link only joins blocks, see sketch); a saved explanation names its shapes by it
  if (isId(s.id)) out.id = s.id;
  if (s.t !== 'text' && String(s.label ?? '').trim()) out.label = str(s.label, 200);
  if ((s.t === 'rect' || s.t === 'ellipse') && FILLS.includes(s.f)) out.f = s.f;
  if (s.by === 'trinity') out.by = 'trinity';
  if (['label', 'label-arrow', 'note'].includes(s.role)) out.role = s.role;
  if (s.t === 'text' && Array.isArray(s.target) && num(s.target[0]) !== null && num(s.target[1]) !== null) out.target = [num(s.target[0]), num(s.target[1])];
  if (s.t === 'link') {
    const end = e => (isObj(e) && isId(e.id) ? { id: e.id, side: SIDES.includes(e.side) ? e.side : '' } : null);
    const a = end(s.a), b = end(s.b);
    if (!a || !b || a.id === b.id) return null;
    const link = { ...out, a, b, route: ROUTES.includes(s.route) ? s.route : 'curve', arrow: s.arrow !== false };
    if (isId(s.rel)) link.rel = s.rel;
    if (link.route === 'custom') link.pts = pointList(s.pts).slice(0, 40);
    return link;
  }
  if (s.t === 'pen') {
    const pts = (Array.isArray(s.pts) ? s.pts : []).slice(0, LIMIT.points).map(p => (Array.isArray(p) ? [num(p[0]), num(p[1])] : null)).filter(p => p && p[0] !== null && p[1] !== null);
    return pts.length > 1 ? { ...out, pts } : null;
  }
  if (s.t === 'text') {
    const x = num(s.x), y = num(s.y), text = str(s.s, 400);
    return x !== null && y !== null && text.trim() ? { ...out, x, y, s: text, size: Math.min(72, Math.max(10, num(s.size) || 18)) } : null;
  }
  const p = (Array.isArray(s.p) ? s.p : []).slice(0, 4).map(num);
  return p.length === 4 && p.every(v => v !== null) ? { ...out, p } : null;
}

// the rough middle of a block, enough to pick the sides that face each other
function middle(b) {
  if (b.t === 'pen') { const xs = b.pts.map(p => p[0]), ys = b.pts.map(p => p[1]); return [(Math.min(...xs) + Math.max(...xs)) / 2, (Math.min(...ys) + Math.max(...ys)) / 2]; }
  if (b.t === 'text') return [b.x + String(b.s).length * b.size * 0.25, b.y + b.size / 2];
  return [(b.p[0] + b.p[2]) / 2, (b.p[1] + b.p[3]) / 2];
}
function sided(l, blocks) {
  if (l.a.side && l.b.side) return l;
  const [ax, ay] = middle(blocks.get(l.a.id)), [bx, by] = middle(blocks.get(l.b.id)), dx = bx - ax, dy = by - ay;
  const [sa, sb] = Math.abs(dx) >= Math.abs(dy) ? (dx >= 0 ? ['r', 'l'] : ['l', 'r']) : (dy >= 0 ? ['b', 't'] : ['t', 'b']);
  return { ...l, a: { ...l.a, side: l.a.side || sa }, b: { ...l.b, side: l.b.side || sb } };
}

// Room between blocks: the AI often puts boxes edge to edge or on top of each other. A new rect or ellipse closer
// than GAP to another block moves away along the shorter way (blocks already on the board stay put); a line or arrow
// that starts or ends at a moved block moves its end along.
const GAP = 48;
const box = s => [Math.min(s.p[0], s.p[2]), Math.min(s.p[1], s.p[3]), Math.max(s.p[0], s.p[2]), Math.max(s.p[1], s.p[3])];
const near = (pt, b, m = 12) => pt[0] >= b[0] - m && pt[0] <= b[2] + m && pt[1] >= b[1] - m && pt[1] <= b[3] + m;
function spaced(shapes, known = []) {
  const isBox = s => (s.t === 'rect' || s.t === 'ellipse') && Array.isArray(s.p);
  const fixed = (Array.isArray(known) ? known : []).filter(s => isObj(s) && isBox(s)).map(box);
  const mine = shapes.filter(isBox), was = new Map(mine.map(s => [s, box(s)]));
  for (let round = 0; round < 40; round++) {
    let moved = false;
    mine.forEach((s, i) => {
      for (const o of [...fixed, ...mine.slice(0, i).map(box)]) {
        const b = box(s);
        const dx = Math.min(b[2], o[2]) - Math.max(b[0], o[0]) + GAP, dy = Math.min(b[3], o[3]) - Math.max(b[1], o[1]) + GAP;
        if (dx <= 0 || dy <= 0) continue;   // far enough apart on one axis
        // away from the other block, along the axis that needs the smaller move
        const [mx, my] = dx <= dy ? [(b[0] + b[2] >= o[0] + o[2] ? 1 : -1) * dx, 0] : [0, (b[1] + b[3] >= o[1] + o[3] ? 1 : -1) * dy];
        s.p = [s.p[0] + mx, s.p[1] + my, s.p[2] + mx, s.p[3] + my].map(num);
        moved = true;
      }
    });
    if (!moved) break;
  }
  // each end of a line follows the one block it sat at (the nearest, where it was before)
  const dist = (pt, b) => Math.hypot(Math.max(b[0] - pt[0], 0, pt[0] - b[2]), Math.max(b[1] - pt[1], 0, pt[1] - b[3]));
  for (const l of shapes) {
    if ((l.t !== 'line' && l.t !== 'arrow') || !Array.isArray(l.p)) continue;
    for (const k of [0, 2]) {
      const pt = [l.p[k], l.p[k + 1]];
      let best = null, bd = Infinity;
      for (const [s, b0] of was) { const d = dist(pt, b0); if (near(pt, b0) && d < bd) { bd = d; best = [s, b0]; } }
      if (!best) continue;
      const b1 = box(best[0]), mx = b1[0] - best[1][0], my = b1[1] - best[1][1];
      l.p[k] = num(l.p[k] + mx); l.p[k + 1] = num(l.p[k + 1] + my);
    }
  }
  return shapes;
}

/**
 * A sketch's shapes and relations, made safe (the stage's and the drawing board's, trinity_board). `known`: blocks
 * already on the board, which new links may name and new blocks keep their distance to.
 */
function sketch(x, dropped = [], known = []) {
  // a label is a text and an arrow (board-ops.js): she names text, place and target, the arrow's start is computed
  const given = (Array.isArray(x.shapes) ? x.shapes : []).slice(0, LIMIT.shapes)
    .flatMap(s => (isObj(s) && s.t === 'label' ? labelShapes({ s: s.s, at: s.at, target: s.target, size: num(s.size) || 20, c: s.c, w: s.w, by: s.by }) : [s]));
  let shapes = spaced(given.map(shape).filter(Boolean), known);
  // a link needs both its blocks; a missing side is the one facing the other block
  const isBlock = b => isObj(b) && isId(b.id) && BLOCKS.includes(b.t);
  const blocks = new Map([...(Array.isArray(known) ? known : []).filter(isBlock), ...shapes.filter(isBlock)].map(b => [b.id, b]));
  shapes = shapes.filter(l => l.t !== 'link' || (blocks.has(l.a.id) && blocks.has(l.b.id))).map(l => (l.t === 'link' ? sided(l, blocks) : l));
  if (shapes.length < given.length) dropped.push('shape');
  const relations = (Array.isArray(x.relations) ? x.relations : []).slice(0, 30).filter(r => isObj(r) && isId(r.id) && String(r.name ?? '').trim()).map(r => ({ id: r.id, name: str(r.name, 40), dashed: !!r.dashed }));
  return { shapes, relations };
}

function item(x, dropped) {
  if (!isObj(x) || !KINDS.includes(x.kind)) { dropped.push('kind'); return null; }
  const out = { kind: x.kind, title: str(x.title, LIMIT.title) };
  if (x.kind === 'sketch') {
    const sk = sketch(x, dropped);
    return sk.shapes.length ? { ...out, shapes: sk.shapes, ...(sk.relations.length ? { relations: sk.relations } : {}) } : (dropped.push('sketch'), null);
  }
  if (x.kind === 'slides') {
    const slides = (Array.isArray(x.slides) ? x.slides : []).slice(0, LIMIT.slides).filter(isObj).map(s => ({ title: str(s.title, LIMIT.title), text: str(s.text, LIMIT.text) })).filter(s => s.title || s.text.trim());
    return slides.length ? { ...out, slides } : (dropped.push('slides'), null);
  }
  if (x.kind === 'text') { const text = str(x.text, LIMIT.text); return text.trim() ? { ...out, text } : (dropped.push('text'), null); }
  if (x.kind === 'web') return isWeb(x.url) ? { ...out, url: String(x.url) } : (dropped.push('url'), null);
  const src = String(x.src || '');
  if (isWeb(src)) return { ...out, src };
  if (isRel(src)) return { ...out, src: src.replace(/\\/g, '/'), local: true };
  dropped.push('src'); return null;
}

/** What the AI asked for, made safe: { ok, stage: { title, items, at }, dropped } or { ok: false, error }. */
function clean(input) {
  const o = isObj(input) ? input : {};
  const dropped = [];
  const items = (Array.isArray(o.items) ? o.items : []).slice(0, LIMIT.items).map(x => item(x, dropped)).filter(Boolean);
  if (!items.length) return { ok: false, error: 'empty', dropped };
  return { ok: true, stage: { title: str(o.title, LIMIT.title), items, at: Math.min(Math.max(0, parseInt(o.at, 10) || 0), items.length - 1) }, dropped: [...new Set(dropped)] };
}

module.exports = { KINDS, SHAPES, COLORS, LIMIT, GAP, clean, sketch, shape };
