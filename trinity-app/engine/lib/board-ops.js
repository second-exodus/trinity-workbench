'use strict';

/**
 * Trinity an der Tafel (design entwicklung/design/trinity-an-der-tafel.html): you ask at the drawing board, she sees a
 * picture of the sketch, answers in one line and draws in her colour. The model never writes shapes of the board
 * itself; it picks from a few commands in the pixels of the picture it saw, and this file
 *   prompt(t, …)        the system text (keys board.ask.*, the work language)
 *   parseReply(text)    { say, ops } from its answer: JSON cut from the first { to the last }, every command checked on
 *                       its own, what does not fit is dropped silently; neither a sentence nor a command → error
 *   opsToShapes(…)      the commands as shapes of the board: picture pixels → board (frame), a label's text box and the
 *                       start of its arrow on the box's edge are computed here, not by the model
 *   labelShapes(s)      a label { t: 'label', s, at, target } in board coordinates (trinity_board) → text + arrow
 * A label's text carries role 'label' and its target, its arrow role 'label-arrow', a free text role 'note': the
 * drawing board moves them off what is already drawn (DrawBoard.js placeTexts) and draws the arrow anew.
 *
 * frame = { x0, y0, scale, width, height, size }: where the picture lies on the board (board = x0 + px / scale), its
 * size in pixels, and the text size on the board (readable at the zoom the person looks at).
 */

const LIMIT = { ops: 12, points: 24, label: 40, text: 80, say: 400, steps: 8, stepOps: 8 };
const OPS = ['label', 'text', 'arrow', 'line', 'ellipse', 'rect'];
const FILLS = ['hachure', 'solid'];
const LH = 1.25;      // line height of a text on the board (ui/app/core/sketch.js)
const CHAR = 0.55;    // a character's width per font size, estimated (the board measures, the server cannot)

const isObj = v => v && typeof v === 'object' && !Array.isArray(v);
const num = v => (typeof v === 'number' && Number.isFinite(v) ? v : typeof v === 'string' && v.trim() && Number.isFinite(+v) ? +v : null);
const pt = v => (Array.isArray(v) && v.length >= 2 && num(v[0]) !== null && num(v[1]) !== null ? [num(v[0]), num(v[1])] : null);
const words = (v, n) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, n);
const r1 = v => Math.round(v * 10) / 10;

/** One command, checked: the command with only what it needs, or null. */
function op(o) {
  if (!isObj(o) || !OPS.includes(o.op)) return null;
  if (o.op === 'label') { const text = words(o.text, LIMIT.label), target = pt(o.target), at = pt(o.at); return text && target && at ? { op: 'label', text, target, at } : null; }
  if (o.op === 'text') { const text = words(o.text, LIMIT.text), at = pt(o.at); return text && at ? { op: 'text', text, at } : null; }
  if (o.op === 'arrow') { const from = pt(o.from), to = pt(o.to); return from && to ? { op: 'arrow', from, to } : null; }
  if (o.op === 'line') { const points = (Array.isArray(o.points) ? o.points : []).slice(0, LIMIT.points).map(pt).filter(Boolean); return points.length >= 2 ? { op: 'line', points } : null; }
  const size = pt(o.size), fill = FILLS.includes(o.fill) ? { fill: o.fill } : {};
  if (!size || size[0] <= 0 || size[1] <= 0) return null;
  // a rect or ellipse may carry a name in its middle (text), as the person's blocks do
  const name = words(o.text, LIMIT.label), named = name ? { text: name } : {};
  if (o.op === 'ellipse') { const center = pt(o.center); return center ? { op: 'ellipse', center, size, ...fill, ...named } : null; }
  const at = pt(o.at); return at ? { op: 'rect', at, size, ...fill, ...named } : null;
}

/** The model's answer → { ok, say, ops, dropped } or { ok: false, error: 'invalid_response' }. */
function parseReply(text) {
  const s = String(text ?? ''), a = s.indexOf('{'), b = s.lastIndexOf('}');
  let j = null;
  if (a >= 0 && b > a) { try { j = JSON.parse(s.slice(a, b + 1)); } catch { j = null; } }
  if (!isObj(j)) {
    // no JSON at all: a plain sentence is still an answer, only without drawing
    const plain = words(s.replace(/```[\s\S]*?```/g, ''), LIMIT.say);
    return plain && a < 0 ? { ok: true, say: plain, ops: [], dropped: 0 } : { ok: false, error: 'invalid_response' };
  }
  const list = Array.isArray(j.ops) ? j.ops : [];
  const ops = list.slice(0, LIMIT.ops).map(op).filter(Boolean);
  const say = String(j.say ?? '').trim().slice(0, LIMIT.say);
  if (!say && !ops.length) return { ok: false, error: 'invalid_response' };
  return { ok: true, say, ops, dropped: list.length - ops.length };
}

/** Picture pixels → board; a point far outside is pulled to half a picture beyond its edge. */
function toBoard([u, v], f) {
  u = Math.min(f.width * 1.5, Math.max(-f.width * 0.5, u));
  v = Math.min(f.height * 1.5, Math.max(-f.height * 0.5, v));
  return [r1(f.x0 + u / f.scale), r1(f.y0 + v / f.scale)];
}

/** Where the ray from a box's centre to `to` leaves the box (half width hw, half height hh); null when `to` is inside. */
function boxExit(c, hw, hh, to) {
  const dx = to[0] - c[0], dy = to[1] - c[1];
  if (Math.abs(dx) <= hw && Math.abs(dy) <= hh) return null;
  const k = Math.min(dx ? hw / Math.abs(dx) : Infinity, dy ? hh / Math.abs(dy) : Infinity);
  return [r1(c[0] + dx * k), r1(c[1] + dy * k)];
}

/** A text centred on `at` (board coordinates): the shape and its estimated box. */
function centredText(text, at, size, base) {
  const w = text.length * size * CHAR, h = size * LH;
  return { shape: { ...base, t: 'text', x: r1(at[0] - w / 2), y: r1(at[1] - h / 2), s: text, size }, hw: w / 2, hh: h / 2 };
}

/** A label in board coordinates → [text, arrow from the text's edge (plus a little room) to the target]. */
function labelShapes({ s, at, target, size = 20, c = 'text', w = 2, by } = {}) {
  const text = words(s, LIMIT.label), A = pt(at), T = pt(target);
  if (!text || !A || !T) return [];
  const base = { c, w, ...(by ? { by } : {}) };
  const tx = centredText(text, A, size, base), start = boxExit(A, tx.hw + size * 0.3, tx.hh + size * 0.2, T);
  const label = { ...tx.shape, role: 'label', target: [r1(T[0]), r1(T[1])] };
  return start ? [label, { ...base, t: 'arrow', role: 'label-arrow', p: [start[0], start[1], r1(T[0]), r1(T[1])] }] : [label];
}

/** The checked commands as shapes of the board, in her colour, each marked as hers (by: 'trinity'). */
function opsToShapes(ops, frame, { color = 'accent', w = 2 } = {}) {
  const f = { x0: num(frame && frame.x0) || 0, y0: num(frame && frame.y0) || 0, scale: num(frame && frame.scale) || 1, width: num(frame && frame.width) || 800, height: num(frame && frame.height) || 600 };
  const size = Math.min(72, Math.max(10, Math.round(num(frame && frame.size) || 20)));
  const base = { c: color, w, by: 'trinity' }, out = [];
  for (const o of ops || []) {
    if (o.op === 'label') out.push(...labelShapes({ s: o.text, at: toBoard(o.at, f), target: toBoard(o.target, f), size, ...base }));
    else if (o.op === 'text') out.push({ ...centredText(o.text, toBoard(o.at, f), size, base).shape, role: 'note' });
    else if (o.op === 'arrow') { const a = toBoard(o.from, f), b = toBoard(o.to, f); out.push({ ...base, t: 'arrow', p: [...a, ...b] }); }
    else if (o.op === 'line') {
      const P = o.points.map(p => toBoard(p, f));
      out.push(P.length === 2 ? { ...base, t: 'line', p: [...P[0], ...P[1]] } : { ...base, t: 'pen', pts: P });
    } else if (o.op === 'ellipse' || o.op === 'rect') {
      const tl = o.op === 'rect' ? o.at : [o.center[0] - o.size[0] / 2, o.center[1] - o.size[1] / 2];
      const a = toBoard(tl, f), b = toBoard([tl[0] + o.size[0], tl[1] + o.size[1]], f);
      out.push({ ...base, t: o.op, p: [...a, ...b], ...(o.fill ? { f: o.fill } : {}), ...(o.text ? { label: o.text } : {}) });
    }
  }
  return out;
}

/**
 * The system text: who she is at the board, the picture (size, origin top left), the six commands, the rules, JSON
 * only. `empty`: there is no picture (an empty board) — she draws into the middle of what the person sees.
 */
/**
 * Erklären (design entwicklung/design/tafel-erklaeren.html): the model writes its explanation as steps, one JSON object
 * per line ({ say, ops }), so the board can start with the first while the rest is still coming.
 *   takeObjects(buf)  the complete top-level JSON objects in what has come so far, and the rest (an unfinished one)
 *   parseStep(o)      one step checked: a sentence (required) and up to 8 commands
 */
function takeObjects(buf) {
  const objs = [];
  let depth = 0, start = -1, inStr = false, esc = false, cut = 0;
  for (let i = 0; i < buf.length; i++) {
    const ch = buf[i];
    if (inStr) { if (esc) esc = false; else if (ch === '\\') esc = true; else if (ch === '"') inStr = false; continue; }
    if (ch === '"') { if (depth > 0) inStr = true; continue; }
    if (ch === '{') { if (depth === 0) start = i; depth++; }
    else if (ch === '}' && depth > 0) {
      depth--;
      if (depth === 0) { try { objs.push(JSON.parse(buf.slice(start, i + 1))); } catch { /* not JSON: skipped */ } cut = i + 1; start = -1; }
    }
  }
  return { objs, rest: depth > 0 && start >= 0 ? buf.slice(start) : buf.slice(cut).replace(/^[^{]*/, '') };
}
/** The sentence of the step still being written, once its "say" is complete (so its voice can be fetched early). */
function earlySay(rest) {
  const m = /^\s*\{\s*"say"\s*:\s*"((?:[^"\\]|\\.)*)"/.exec(String(rest || ''));
  if (!m) return '';
  try { return JSON.parse('"' + m[1] + '"').replace(/\s+/g, ' ').trim().slice(0, LIMIT.say); } catch { return ''; }
}
function parseStep(o) {
  if (!isObj(o)) return null;
  const say = String(o.say ?? '').replace(/\s+/g, ' ').trim().slice(0, LIMIT.say);
  if (!say) return null;
  return { say, ops: (Array.isArray(o.ops) ? o.ops : []).slice(0, LIMIT.stepOps).map(op).filter(Boolean) };
}

/** The system text for Erklären: steps, one per line; free room on the right when something is drawn already. */
function explainPrompt(t, { width, height, empty = false, room = 0, blind = false } = {}) {
  return [
    t('board.explain.who'),
    where(t, { width, height, empty, blind, x: room > 0 ? room : width }),
    room > 0 && !blind ? t('board.explain.room', { x: Math.round(room) }) : '',
    t('board.ask.ops'),
    '  {"op":"label","text":"…","target":[x,y],"at":[x,y]}',
    '  {"op":"text","text":"…","at":[x,y]}',
    '  {"op":"arrow","from":[x,y],"to":[x,y]}',
    '  {"op":"line","points":[[x,y],[x,y],…]}',
    '  {"op":"ellipse","center":[x,y],"size":[w,h],"text":"…"}',
    '  {"op":"rect","at":[x,y],"size":[w,h],"text":"…"}',
    t('board.explain.steps', { steps: LIMIT.steps, ops: LIMIT.stepOps }),
    t('board.explain.json'),
    '{"say":"…","ops":[…]}',
    '{"say":"…","ops":[…]}',
  ].filter(Boolean).join('\n');
}

/**
 * Where she draws: into the picture, into the middle of an empty board, or — blind: the model takes no pictures, the
 * question went again without one — beside the drawing from x on, known only from its texts and connections.
 */
function where(t, { width, height, empty, blind, x }) {
  const w = Math.round(width), h = Math.round(height);
  if (empty) return t('board.ask.empty', { width: w, height: h });
  return blind ? t('board.ask.blind', { width: w, height: h, x: Math.round(x) }) : t('board.ask.picture', { width: w, height: h });
}
/** A provider's error that means "no pictures here" (a model without vision); then the question goes again without one. */
const NO_PICTURE = /image|vision|multi-?modal|picture|bild/i;
function refusesPicture(code, detail) {
  if (['key', 'model', 'auth', 'notfound', 'limit', 'aborted', 'net', 'via', 'empty'].includes(code)) return false;
  return NO_PICTURE.test(String(detail || ''));
}

function prompt(t, { width, height, empty = false, blind = false } = {}) {
  return [
    t('board.ask.who'),
    where(t, { width, height, empty, blind, x: width + 20 }),
    t('board.ask.ops'),
    '  {"op":"label","text":"…","target":[x,y],"at":[x,y]}',
    '  {"op":"text","text":"…","at":[x,y]}',
    '  {"op":"arrow","from":[x,y],"to":[x,y]}',
    '  {"op":"line","points":[[x,y],[x,y],…]}',
    '  {"op":"ellipse","center":[x,y],"size":[w,h],"fill":"hachure"}',
    '  {"op":"rect","at":[x,y],"size":[w,h],"fill":"hachure"}',
    t('board.ask.rules', { ops: LIMIT.ops }),
    t('board.ask.json'),
    '{"say":"…","ops":[…]}',
  ].join('\n');
}

module.exports = { LIMIT, OPS, parseReply, opsToShapes, labelShapes, boxExit, toBoard, prompt, explainPrompt, takeObjects, parseStep, earlySay, refusesPicture };
