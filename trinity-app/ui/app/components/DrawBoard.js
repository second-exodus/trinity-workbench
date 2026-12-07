import { ref, reactive, computed, watch, onMounted, onBeforeUnmount, nextTick } from 'vue';
import { t } from '../core/i18n.js';
import { api } from '../core/api.js';
import { tools, loadTools } from '../core/tools.js';
import { openSettings } from '../core/store.js';
import { stage } from '../core/stage.js';
import { addSketch } from '../core/chat.js';
import { ROUTES, portOf, nearestSide, len, SIDES } from '../core/wires.js';
import { LINKABLE, LH, newId, withIds, boxOf, dockBox, linkGeo, linkBox, paintLink, paintLabel, labelSize, connections } from '../core/sketch.js';
import { look, loadLook, fontOf, paintRough, writeText, haloText, ROUGH, FILLS, HAND, sketchy } from '../core/rough-paint.js';
import { I18n } from '../core/i18n.js';
import { voiceStore, loadVoice, canHear, hearing, hasVoice } from '../core/voice-cloud.js';
import { speak as browserSpeak, stopSpeaking, canSpeak } from '../core/voice.js';
import { useLayer } from '../core/layers.js';
import MicButton from './MicButton.js';
import ConfirmRow from './ConfirmRow.js';
import { Icon } from './Icon.js';

/**
 * The drawing board (C3, design entwicklung/design/trinity-chat-ausbau.html): a quick sketch for Trinity,
 * opened from the chat's + menu. Own canvas, no library.
 *   tools    hand (drags the shape under the pointer, on empty space the view), pen, line, arrow, connect, rectangle,
 *            ellipse, text, eraser (removes the shape under the pointer, a block with its connections)
 *   connect  every block (rectangle, ellipse, pen stroke, text) has a circle on each side, as in the workflow drawing
 *            (design entwicklung/design/zeichenbrett-verbinden.html): „Verbinden“ pulls a line from one block to
 *            another; line and arrow dock the same way when they start on a circle. A connection follows its blocks.
 *            A click on it (hand or Verbinden) opens its panel: relation, line, colour, arrow — the sketch's own
 *            relations (name, dashed), its name in the middle of the line.
 *   write in a double click (any tool) or a click with Text into a shape writes into its middle (`label`: rect, ellipse,
 *            pen stroke, line, arrow, connection); into a text it edits that text
 *   view     Strg+Mausrad and − / + bottom right zoom, the % resets; Mausrad, Leertaste or the middle button move the view;
 *            shapes stay in board coordinates, so the view never changes the saved sketch
 *   colours  the look's own (text, wire-1 … wire-5), stored as token names, so the sketch follows the theme;
 *            numbered, not named: what wire-2 looks like depends on the look
 *   keys     H P L A V R O T E for the tools, Strg+Z / Strg+Y, Strg+Plus / Strg+Minus / Strg+0, Entf removes the
 *            selected connection, Esc closes
 * „Speichern“ writes the PNG to the path in the field (the person's default: Einstellungen › Trinity › Zeichenbrett,
 * engine/lib/draw-file.js; „Speichern unter“ of the chat, tools.saveAs), with the shapes as .json next to it when set;
 * an existing file only after „Ersetzen“. „Kopieren“ puts the picture on the clipboard.
 * "An Trinity geben" emits done({ png, json }): the PNG cut to what was drawn, on the look's surface,
 * and the shapes as JSON (kind "trinity-sketch", core/sketch.js) with the relations and the connections in words,
 * so a sketch can be opened and changed again and Trinity reads who is connected to whom.
 * A sketch handed in as `sketch` (that JSON) is opened for editing.
 * Trinity (trinity_board): the board tells the server what is on it (/api/board/state, a moment after each change),
 * so she can read it; her shapes come in as a new sketch (core/stage.js draw) or onto the open board (stage.add).
 * Trinity an der Tafel (design entwicklung/design/trinity-an-der-tafel.html): the line under the board asks her about the
 * drawing; she gets a picture of it (snapshot) and the chat's connection (prop ai), answers in the line on the board and
 * draws in her colour (engine/lib/board-ops.js). Her shapes (by: 'trinity') come one after another, lines grow, text is
 * written; each is one undo step. The board's look: Strich „Skizze“ or „Sauber“ (core/rough-paint.js), rect and
 * ellipse may be filled (Füllung: aus, Schraffur, voll).
 */
const TOOLS = [
  { id: 'hand', key: 'h' },
  { id: 'pen', key: 'p' },
  { id: 'line', key: 'l' },
  { id: 'arrow', key: 'a' },
  { id: 'link', key: 'v' },
  { id: 'rect', key: 'r' },
  { id: 'ellipse', key: 'o' },
  { id: 'text', key: 't' },
  { id: 'eraser', key: 'e' },
];
const COLORS = ['text', 'wire-1', 'wire-2', 'wire-3', 'wire-4', 'wire-5'];
const WIDTHS = [2, 4];
const GRID = 24;
const ZOOM = [0.25, 4];
const DOCKS = ['link', 'line', 'arrow'];   // the tools that show a block's circles

export default {
  // ai: the chat's connection and model ({ conn, model }), for the question at the board
  props: { sketch: { type: Object, default: null }, ai: { type: Object, default: null } },
  components: { MicButton, ConfirmRow, Icon },
  emits: ['done', 'close'],
  setup(props, { emit }) {
    const canvas = ref(null), box = ref(null), textEl = ref(null);
    const st = reactive({ view: { s: 1, x: 0, y: 0 }, space: false, panning: false, tool: 'pen', color: 'text', width: 2, shapes: [], past: [], future: [], draft: null, text: null, busy: false,
      rels: [], sel: '', hover: '', relEdit: null, fill: '', anim: null });
    // the question at the board: what is asked, her line (say), busy while she looks and draws, the last turns
    // blind: the model took no picture, she answered from the texts and connections only (a note under the answer)
    // writing: an explanation is still coming in; asking back (Rückfrage, typed or spoken) stays open meanwhile
    const ask = reactive({ q: '', say: '', bad: false, busy: false, writing: false, shown: false, talk: [], blind: false });
    // k: the app's CSS zoom (Einstellungen › Größe). The canvas works in screen pixels, the text field in CSS pixels
    let ctx = null, w = 0, h = 0, k = 1, ro = null;

    const token = name => getComputedStyle(document.documentElement).getPropertyValue('--' + name).trim();
    const css = name => token(name) || 'currentColor';
    // Strich „Skizze“ writes in the handwriting (core/rough-paint.js)
    const font = size => fontOf(size, token);
    const measure = (s, size) => { if (!ctx) return String(s).length * size * 0.55; ctx.font = font(size); return ctx.measureText(s).width; };
    const byId = id => (id ? st.shapes.find(s => s.id === id) : null);
    const relOf = id => (id ? st.rels.find(r => r.id === id) || null : null);
    const geoOf = s => linkGeo(s, byId, measure);

    function size() {
      const r = box.value.getBoundingClientRect(), dpr = window.devicePixelRatio || 1;
      w = r.width; h = r.height; k = box.value.offsetWidth ? w / box.value.offsetWidth : 1;
      canvas.value.width = Math.round(w * dpr); canvas.value.height = Math.round(h * dpr);
      ctx = canvas.value.getContext('2d'); ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      draw();
    }

    // ── drawing ──
    function stroke(c, s) {
      const editing = st.text && (st.text.of === s.id || st.text.edit === s.id) && c === ctx;
      // k: how much of the shape is there (Trinity draws it in, st.anim); her text is written from left to right
      const k = prog.has(s.id) ? prog.get(s.id) : st.anim && st.anim.id === s.id ? st.anim.k : 1;
      if (s.t === 'link') { if (k > 0) paintLink(c, s, geoOf(s), { color: css(s.c), surface: css('surface'), font, rel: relOf(s.rel), hideLabel: editing, k }); return; }
      if (editing && s.t === 'text') return;
      if (k <= 0) return;
      const col = css(s.c);
      c.strokeStyle = c.fillStyle = col; c.lineWidth = s.w; c.lineCap = 'round'; c.lineJoin = 'round';
      c.beginPath();
      if (s.t === 'pen') { const n = Math.max(2, Math.ceil(s.pts.length * k)); s.pts.slice(0, n).forEach(([x, y], i) => (i ? c.lineTo(x, y) : c.moveTo(x, y))); c.stroke(); }
      else if (ROUGH.includes(s.t)) paintRough(c, s, col, k);
      else if (s.t === 'text') {
        c.font = font(s.size); c.textBaseline = 'middle';
        // a rim in the surface's colour keeps it readable on hatching and lines
        writeText(c, () => String(s.s).split('\n').forEach((ln, i) => haloText(c, ln, s.x, s.y + (i + .5) * s.size * LH, css('surface'))), boxOf(s, measure), k);
      }
      if (s.label && !editing && k >= 1) paintLabel(c, s, boxOf(s, measure), { color: col, surface: css('surface'), font });
    }
    // a block's circles; `hot` is the side a line would dock at
    function circles(c, s, hot) {
      const b = dockBox(s, measure), r = 5 / st.view.s;
      c.save(); c.lineWidth = 1.6 / st.view.s; c.strokeStyle = css('accent'); c.fillStyle = css('surface');
      for (const side of SIDES) { const [x, y] = portOf(b, side); c.beginPath(); c.arc(x, y, side === hot ? r * 1.5 : r, 0, Math.PI * 2); c.fill(); c.stroke(); }
      c.restore();
    }
    // the selected connection: its bend points (and where one can be added)
    function handles(c, l) {
      const g = geoOf(l); if (!g) return;
      const r = 5 / st.view.s;
      c.save(); c.lineWidth = 1.6 / st.view.s; c.strokeStyle = css(l.c); c.fillStyle = css('surface');
      c.setLineDash([3 / st.view.s, 3 / st.view.s]); c.stroke(new Path2D(g.d)); c.setLineDash([]);
      for (const [x, y] of g.mids) { c.beginPath(); c.arc(x, y, r, 0, Math.PI * 2); c.fill(); c.stroke(); }
      c.fillStyle = css(l.c);
      for (const [x, y] of (l.route === 'custom' ? l.pts || [] : [])) { c.beginPath(); c.arc(x, y, r * 1.2, 0, Math.PI * 2); c.fill(); }
      c.restore();
    }
    function draw() {
      if (!ctx) return;
      const dpr = window.devicePixelRatio || 1, v = st.view;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0); ctx.clearRect(0, 0, w, h);
      ctx.setTransform(dpr * v.s, 0, 0, dpr * v.s, dpr * v.x, dpr * v.y);
      // a quiet grid, only on screen, over what is visible
      ctx.fillStyle = css('line');
      const d = 1.5 / v.s, x0 = Math.ceil(-v.x / v.s / GRID) * GRID, y0 = Math.ceil(-v.y / v.s / GRID) * GRID, x1 = (w - v.x) / v.s, y1 = (h - v.y) / v.s;
      for (let x = x0; x < x1; x += GRID) for (let y = y0; y < y1; y += GRID) ctx.fillRect(x - d / 2, y - d / 2, d, d);
      for (const s of st.shapes) stroke(ctx, s);
      const dr = st.draft;
      if (dr && dr.t === 'linking') {
        const from = byId(dr.from.id);
        if (from && !dr.from.side) dr.from.side = nearestSide(dockBox(from, measure), [dr.x, dr.y]);
        if (dr.to) stroke(ctx, { t: 'link', a: dr.from, b: dr.to, route: dr.route, arrow: dr.arrow, c: dr.c, w: dr.w });
        else if (from) {
          const p = portOf(dockBox(from, measure), dr.from.side);
          ctx.save(); ctx.strokeStyle = css(dr.c); ctx.lineWidth = dr.w; ctx.lineCap = 'round'; ctx.setLineDash([5, 5]);
          ctx.beginPath(); ctx.moveTo(p[0], p[1]); ctx.lineTo(dr.x, dr.y); ctx.stroke(); ctx.restore();
        }
        if (from) circles(ctx, from, dr.from.side);
        if (dr.to) circles(ctx, byId(dr.to.id), dr.to.side);
      } else if (dr) stroke(ctx, dr);
      if (!dr && st.hover && DOCKS.includes(st.tool)) { const s = byId(st.hover); if (s) circles(ctx, s, ''); }
      const sel = byId(st.sel); if (sel) handles(ctx, sel);
    }

    // ── where a shape is (for the eraser, the hand and the export) ──
    function bounds(s) {
      if (s.t === 'link') return linkBox(geoOf(s)) || [0, 0, 0, 0];
      if (LINKABLE.includes(s.t)) return boxOf(s, measure);
      const [x1, y1, x2, y2] = s.p; return [Math.min(x1, x2), Math.min(y1, y2), Math.max(x1, x2), Math.max(y1, y2)];
    }
    const segDist = (px, py, [ax, ay], [bx, by]) => { const dx = bx - ax, dy = by - ay, l = dx * dx + dy * dy; const k = l ? Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / l)) : 0; return Math.hypot(px - ax - k * dx, py - ay - k * dy); };
    function hit(s, x, y) {
      const tol = 6 / st.view.s + (s.w || 2);
      if (s.t === 'link') { const g = geoOf(s); return !!g && g.pts.some((p, i) => i && segDist(x, y, g.pts[i - 1], p) < tol); }
      if (s.t === 'pen') return s.pts.some((p, i) => i && segDist(x, y, s.pts[i - 1], p) < tol);
      if (s.t === 'line' || s.t === 'arrow') return segDist(x, y, s.p.slice(0, 2), s.p.slice(2)) < tol;
      const [l, tp, r, b] = bounds(s);
      if (s.t === 'text') return x >= l - 4 && x <= r + 4 && y >= tp - 4 && y <= b + 4;
      if (s.t === 'rect') return x >= l - tol && x <= r + tol && y >= tp - tol && y <= b + tol && !(x > l + tol && x < r - tol && y > tp + tol && y < b - tol);
      const cx = (l + r) / 2, cy = (tp + b) / 2, rx = Math.max(1, (r - l) / 2), ry = Math.max(1, (b - tp) / 2);
      return Math.abs(Math.hypot((x - cx) / rx, (y - cy) / ry) - 1) * Math.min(rx, ry) < tol;
    }
    // a block is grabbed anywhere inside its box (with a little room), a line on its stroke
    const inBox = (s, x, y, m = 0) => { const [l, tp, r, b] = dockBox(s, measure); return x >= l - m && x <= r + m && y >= tp - m && y <= b + m; };
    const grabs = (s, x, y) => hit(s, x, y) || (['rect', 'ellipse'].includes(s.t) && inBox(s, x, y)) || (s.t === 'pen' && !!s.label && inBox(s, x, y));
    function blockAt(x, y, m = 0) { for (let i = st.shapes.length - 1; i >= 0; i--) { const s = st.shapes[i]; if (LINKABLE.includes(s.t) && inBox(s, x, y, m)) return s; } return null; }
    // the circle under the pointer, of the block it belongs to
    function portAt(x, y) {
      const r = 10 / st.view.s;
      for (let i = st.shapes.length - 1; i >= 0; i--) {
        const s = st.shapes[i]; if (!LINKABLE.includes(s.t)) continue;
        const b = dockBox(s, measure); for (const side of SIDES) if (len(portOf(b, side), [x, y]) <= r) return { id: s.id, side };
      }
      return null;
    }

    // ── pointer: screen → board coordinates through the view ──
    const screen = e => { const r = canvas.value.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; };
    const at = e => { const [sx, sy] = screen(e), v = st.view; return [Math.round((sx - v.x) / v.s * 10) / 10, Math.round((sy - v.y) / v.s * 10) / 10]; };
    const topHit = (x, y, test = hit) => { for (let i = st.shapes.length - 1; i >= 0; i--) if (test(st.shapes[i], x, y)) return i; return -1; };
    // a shape moved by dx, dy (a new object: the undo steps keep the old one); a connection follows its blocks by itself
    function shifted(s, dx, dy) {
      if (s.t === 'link') return s;
      if (s.pts) return { ...s, pts: s.pts.map(([x, y]) => [x + dx, y + dy]) };
      if (s.p) return { ...s, p: [s.p[0] + dx, s.p[1] + dy, s.p[2] + dx, s.p[3] + dy] };
      return { ...s, x: s.x + dx, y: s.y + dy };
    }
    // every change keeps the state before it: undo and redo go between those (erasing and clearing too)
    function keep() { st.past.push(st.shapes.slice()); st.future = []; }
    function commit(s) { keep(); st.shapes.push(s.id ? s : { ...s, id: newId() }); }
    // one shape replaced (a new object, so undo keeps the old one)
    function change(id, fn) { const i = st.shapes.findIndex(s => s.id === id); if (i < 0) return; keep(); st.shapes[i] = fn({ ...st.shapes[i] }); draw(); }

    // the bend point (or the point between two) of the selected connection under the pointer
    function bendAt(x, y) {
      const l = byId(st.sel); if (!l) return null;
      const g = geoOf(l), r = 9 / st.view.s; if (!g) return null;
      const pts = l.route === 'custom' ? l.pts || [] : [];
      for (let j = 0; j < pts.length; j++) if (len(pts[j], [x, y]) <= r) return { kind: 'bend', j };
      for (let j = 0; j < g.mids.length; j++) if (len(g.mids[j], [x, y]) <= r) return { kind: 'mid', j };
      return null;
    }
    // the sides of two blocks that face each other (for a line pulled from inside a block, not from a circle)
    function facing(A, B) {
      const a = dockBox(A, measure), b = dockBox(B, measure), dx = (b[0] + b[2] - a[0] - a[2]) / 2, dy = (b[1] + b[3] - a[1] - a[3]) / 2;
      return Math.abs(dx) >= Math.abs(dy) ? (dx >= 0 ? ['r', 'l'] : ['l', 'r']) : (dy >= 0 ? ['b', 't'] : ['t', 'b']);
    }
    function startLink(from, e, kind) {
      canvas.value.setPointerCapture(e.pointerId);
      const [x, y] = at(e);
      st.draft = { t: 'linking', from, free: !from.side, to: null, x, y, kind, route: kind === 'link' ? 'curve' : 'straight', arrow: kind !== 'line', c: st.color, w: st.width };
      st.sel = '';
      draw();
    }

    function down(e) {
      if (e.button !== 0 && e.button !== 1) return;
      // while she explains the tools rest (moving the view still works); in a pause you draw along
      if (L.on && L.playing && !L.ended && e.button === 0 && !st.space) return;
      if (st.text) { finishText(); return; }
      const [x, y] = at(e);
      // the middle button and the space bar always move the view
      if (e.button === 1 || st.space) { pan(e); return; }
      // the selected connection's points can be pulled with the hand and with Verbinden
      if (['hand', 'link'].includes(st.tool)) {
        const b = bendAt(x, y);
        if (b) {
          e.preventDefault(); canvas.value.setPointerCapture(e.pointerId);
          const l = byId(st.sel); keep();
          let j = b.j;
          // pulling the line in the middle bends it there: from now on it runs through own points
          if (b.kind === 'mid') {
            const pts = l.route === 'custom' ? [...(l.pts || [])] : [];
            j = l.route === 'custom' ? b.j : 0;
            pts.splice(j, 0, [x, y]);
            st.shapes[st.shapes.indexOf(l)] = { ...l, route: 'custom', pts };
          }
          st.draft = { t: 'bend', id: l.id, j };
          return;
        }
      }
      if (st.tool === 'hand') {
        const i = topHit(x, y, grabs);
        if (i >= 0 && st.shapes[i].t === 'link') { st.sel = st.shapes[i].id; draw(); return; }
        st.sel = '';
        e.preventDefault(); canvas.value.setPointerCapture(e.pointerId);
        if (i >= 0) { st.draft = { t: 'move', i, from: st.shapes[i], x0: x, y0: y, kept: false }; st.panning = true; draw(); return; }
        pan(e); return;
      }
      if (st.tool === 'link') {
        const i = topHit(x, y);
        if (i >= 0 && st.shapes[i].t === 'link') { st.sel = st.shapes[i].id; draw(); return; }
        const p = portAt(x, y), s = p ? byId(p.id) : blockAt(x, y, 6 / st.view.s);
        if (s) startLink(p || { id: s.id, side: '' }, e, 'link');
        else { st.sel = ''; draw(); }
        return;
      }
      st.sel = '';
      // line and arrow dock when they start on a circle
      if (st.tool === 'line' || st.tool === 'arrow') { const p = portAt(x, y); if (p) { startLink(p, e, st.tool); return; } }
      // (the canvas's mousedown is prevented: its default would take the focus straight back and the empty field would go)
      // the first line sits centred on the click, as it is drawn
      // with the text tool a click into a shape writes into its middle (into a text: edits it), elsewhere a new text starts
      if (st.tool === 'text') {
        const s = writable(x, y);
        if (s) { editIn(s); return; }
        st.text = { x, y: y - textSize() * LH / 2, s: '' }; nextTick(() => textEl.value && textEl.value.focus()); return;
      }
      canvas.value.setPointerCapture(e.pointerId);
      if (st.tool === 'eraser') { st.draft = { t: 'erase', kept: false }; erase(x, y); return; }
      const base = { c: st.color, w: st.width };
      const fill = st.fill && (st.tool === 'rect' || st.tool === 'ellipse') ? { f: st.fill } : {};
      st.draft = st.tool === 'pen' ? { t: 'pen', pts: [[x, y]], ...base } : { t: st.tool, p: [x, y, x, y], ...base, ...fill };
    }
    function pan(e) {
      e.preventDefault(); canvas.value.setPointerCapture(e.pointerId);
      const [sx, sy] = screen(e);
      st.draft = { t: 'pan', sx, sy, vx: st.view.x, vy: st.view.y };
      st.panning = true;
    }
    function move(e) {
      if (!st.draft) {
        // the circles show on the block under the pointer, for the tools that connect
        if (!DOCKS.includes(st.tool)) { if (st.hover) { st.hover = ''; draw(); } return; }
        const [x, y] = at(e), s = blockAt(x, y, 14 / st.view.s), id = s ? s.id : '';
        if (id !== st.hover) { st.hover = id; draw(); }
        return;
      }
      if (st.draft.t === 'pan') { const [sx, sy] = screen(e); st.view.x = st.draft.vx + sx - st.draft.sx; st.view.y = st.draft.vy + sy - st.draft.sy; draw(); return; }
      const [x, y] = at(e);
      if (st.draft.t === 'move') {
        const d = st.draft, dx = x - d.x0, dy = y - d.y0;
        if (!d.kept) { if (Math.hypot(dx, dy) * st.view.s < 2) return; keep(); d.kept = true; }   // one undo step per drag
        st.shapes[d.i] = shifted(d.from, dx, dy); draw(); return;
      }
      if (st.draft.t === 'bend') {
        const i = st.shapes.findIndex(s => s.id === st.draft.id); if (i < 0) return;
        const l = st.shapes[i], pts = [...(l.pts || [])]; pts[st.draft.j] = [x, y];
        st.shapes[i] = { ...l, pts }; draw(); return;
      }
      if (st.draft.t === 'linking') {
        const d = st.draft; d.x = x; d.y = y;
        const p = portAt(x, y), s = p ? byId(p.id) : blockAt(x, y, 6 / st.view.s);
        const A = byId(d.from.id);
        d.to = s && s.id !== d.from.id ? (p && p.id === s.id ? p : { id: s.id, side: facing(A, s)[1] }) : null;
        // pulled from inside a block: it leaves on the side facing the target (or the pointer)
        if (d.free) d.from = { id: d.from.id, side: d.to ? facing(A, byId(d.to.id))[0] : nearestSide(dockBox(A, measure), [x, y]) };
        draw(); return;
      }
      if (st.draft.t === 'erase') { erase(x, y); return; }
      if (st.draft.t === 'pen') st.draft.pts.push([x, y]);
      else { st.draft.p[2] = x; st.draft.p[3] = y; if (e.shiftKey) square(st.draft); }
      draw();
    }
    function up() {
      const d = st.draft; st.draft = null; st.panning = false;
      if (!d || d.t === 'erase' || d.t === 'pan' || d.t === 'move' || d.t === 'bend') { draw(); return; }
      if (d.t === 'linking') {
        if (d.to) {
          const id = newId();
          commit({ t: 'link', id, a: d.from, b: d.to, rel: '', route: d.route, arrow: d.arrow, c: d.c, w: d.w });
          if (d.kind === 'link') st.sel = id;
        } else if (d.kind !== 'link') {
          // a line or an arrow that ends on nothing stays a free stroke from the circle
          const from = byId(d.from.id), p = from && portOf(dockBox(from, measure), d.from.side);
          if (p && Math.hypot(d.x - p[0], d.y - p[1]) >= 3) commit({ t: d.kind, p: [p[0], p[1], d.x, d.y], c: d.c, w: d.w });
        }
        draw(); return;
      }
      const tiny = d.t === 'pen' ? d.pts.length < 2 : Math.hypot(d.p[2] - d.p[0], d.p[3] - d.p[1]) < 3;
      if (!tiny) commit(d);
      draw();
    }
    // Shift: lines snap to 45°, rectangles and ellipses become square and round
    function square(d) {
      const dx = d.p[2] - d.p[0], dy = d.p[3] - d.p[1];
      if (d.t === 'rect' || d.t === 'ellipse') { const m = Math.max(Math.abs(dx), Math.abs(dy)); d.p[2] = d.p[0] + Math.sign(dx || 1) * m; d.p[3] = d.p[1] + Math.sign(dy || 1) * m; }
      else { const a = Math.round(Math.atan2(dy, dx) / (Math.PI / 4)) * (Math.PI / 4), l = Math.hypot(dx, dy); d.p[2] = d.p[0] + Math.cos(a) * l; d.p[3] = d.p[1] + Math.sin(a) * l; }
    }
    // a block goes with its connections
    function removeAt(i) {
      const s = st.shapes[i];
      st.shapes.splice(i, 1);
      if (s.id && s.t !== 'link') st.shapes = st.shapes.filter(x => x.t !== 'link' || (x.a.id !== s.id && x.b.id !== s.id));
      if (st.sel && !byId(st.sel)) st.sel = '';
    }
    function erase(x, y) {
      const i = topHit(x, y);
      if (i < 0) return;
      if (st.draft && !st.draft.kept) { keep(); st.draft.kept = true; }   // one undo step per erasing stroke
      removeAt(i); draw();
    }
    const textSize = () => 16 + st.width * 2;
    // the shape whose middle takes a text: a text itself, a line, arrow or connection under the pointer, else the block around it
    function writable(x, y) {
      for (let i = st.shapes.length - 1; i >= 0; i--) { const s = st.shapes[i]; if (['text', 'line', 'arrow', 'link'].includes(s.t) && hit(s, x, y)) return s; }
      for (let i = st.shapes.length - 1; i >= 0; i--) { const s = st.shapes[i]; if (['rect', 'ellipse', 'pen'].includes(s.t) && inBox(s, x, y)) return s; }
      return null;
    }
    // the field over the shape's middle (a text is edited where it stands)
    function editIn(s) {
      st.draft = null; st.sel = '';
      if (s.t === 'text') st.text = { edit: s.id, x: s.x, y: s.y, size: s.size, c: s.c, s: s.s };
      else {
        const size = s.t === 'link' ? 12 : labelSize(s), lines = Math.max(1, String(s.label || '').split('\n').length);
        const g = s.t === 'link' ? geoOf(s) : null, b = g ? [g.at[0], g.at[1], g.at[0], g.at[1]] : boxOf(s, measure);
        const wd = Math.max(120, ['rect', 'ellipse', 'pen'].includes(s.t) ? b[2] - b[0] : 0), cx = (b[0] + b[2]) / 2, cy = (b[1] + b[3]) / 2;
        st.text = { of: s.id, x: cx - wd / 2, y: cy - lines * size * LH / 2, wd, size, c: s.c, s: s.label || '' };
      }
      draw();
      nextTick(() => { if (textEl.value) { textEl.value.focus(); textEl.value.select(); } });
    }
    // a double click writes into a shape's middle, whatever the tool
    function onDbl(e) {
      const [x, y] = at(e), s = writable(x, y);
      if (s) editIn(s);
    }
    function finishText() {
      const tx = st.text; st.text = null;
      if (tx && tx.of) { const s = byId(tx.of); if (s && (s.label || '') !== tx.s.trim()) change(tx.of, x => { const v = tx.s.trim(); if (v) x.label = v; else delete x.label; return x; }); draw(); return; }
      // an edited text that is emptied goes, with its connections
      if (tx && tx.edit) {
        const i = st.shapes.findIndex(s => s.id === tx.edit), v = tx.s.replace(/\s+$/, '');
        if (i >= 0 && !v.trim()) { keep(); removeAt(i); }
        else if (i >= 0 && v !== st.shapes[i].s) change(tx.edit, x => ({ ...x, s: v }));
        draw(); return;
      }
      if (tx && tx.s.trim()) commit({ t: 'text', x: tx.x, y: tx.y, s: tx.s.replace(/\s+$/, ''), size: textSize(), c: st.color, w: st.width });
      draw();
    }

    function undo() { if (st.past.length) { st.future.push(st.shapes); st.shapes = st.past.pop(); if (st.sel && !byId(st.sel)) st.sel = ''; draw(); } }
    function redo() { if (st.future.length) { st.past.push(st.shapes); st.shapes = st.future.pop(); if (st.sel && !byId(st.sel)) st.sel = ''; draw(); } }
    function clear() { if (!st.shapes.length) return; keep(); st.shapes = []; st.sel = ''; draw(); }

    // ── the selected connection: relation, line, colour, arrow (the workflow drawing's panel) ──
    const selLink = computed(() => { const s = byId(st.sel); return s && s.t === 'link' ? s : null; });
    // the panel sits in the upper corner away from the middle of the line, so it covers neither the line nor its ends
    const popStyle = computed(() => {
      const l = selLink.value, g = l && geoOf(l), v = st.view;
      if (!g || !box.value) return {};
      const ax = (g.at[0] * v.s + v.x) / k;
      // on the right during an explanation it goes below her controls (the pill top right)
      return ax < box.value.clientWidth / 2 ? { right: '10px', left: 'auto', ...(L.on ? { top: '52px', maxHeight: 'calc(100% - 62px)' } : {}) } : { left: '10px', right: 'auto' };
    });
    const setLink = fn => { if (selLink.value) change(selLink.value.id, fn); };
    const setRel = id => setLink(x => ({ ...x, rel: x.rel === id ? '' : id }));
    const setColor = c => setLink(x => ({ ...x, c }));
    const toggleArrow = () => setLink(x => ({ ...x, arrow: x.arrow === false }));
    function setRoute(r) {
      setLink(x => {
        const out = { ...x, route: r };
        // free starts with one point in the middle of the line as it is now
        if (r === 'custom' && !(x.pts || []).length) { const g = geoOf(x); out.pts = g && g.mids[0] ? [[...g.mids[0]]] : []; }
        if (r !== 'custom') delete out.pts;
        return out;
      });
    }
    const reverse = () => setLink(x => ({ ...x, a: x.b, b: x.a, ...(x.pts ? { pts: [...x.pts].reverse() } : {}) }));
    function removeSel() { const i = st.shapes.findIndex(s => s.id === st.sel); if (i >= 0) { keep(); removeAt(i); draw(); } st.sel = ''; }
    // the sketch's own relations
    function relNew() { st.relEdit = { id: '', name: '', dashed: false }; nextTick(() => { const el = document.getElementById('drw-rel-name'); if (el) el.focus(); }); }
    function relOpen(id) { const r = relOf(id); if (r) st.relEdit = { ...r }; }
    function relSave() {
      const r = st.relEdit, name = r.name.trim();
      if (!name) return;
      if (r.id) { const i = st.rels.findIndex(x => x.id === r.id); if (i >= 0) st.rels[i] = { id: r.id, name, dashed: !!r.dashed }; }
      else { const id = newId(); st.rels.push({ id, name, dashed: !!r.dashed }); if (selLink.value) setRel(id); }
      st.relEdit = null; draw();
    }
    function relRemove() {
      const id = st.relEdit && st.relEdit.id; st.relEdit = null;
      if (!id) return;
      st.rels = st.rels.filter(x => x.id !== id);
      if (st.shapes.some(s => s.t === 'link' && s.rel === id)) { keep(); st.shapes = st.shapes.map(s => (s.t === 'link' && s.rel === id ? { ...s, rel: '' } : s)); }
      draw();
    }

    // ── view: zoom around a point on screen (the pointer, or the middle of the board) ──
    function zoomTo(s, sx = w / 2, sy = h / 2) {
      const v = st.view, n = Math.min(ZOOM[1], Math.max(ZOOM[0], s));
      v.x = sx - (sx - v.x) * n / v.s; v.y = sy - (sy - v.y) * n / v.s; v.s = n;
      draw();
    }
    const zoomBy = f => zoomTo(st.view.s * f);
    function zoomReset() { st.view.s = 1; st.view.x = 0; st.view.y = 0; draw(); }
    function onWheel(e) {
      if (st.text) finishText();
      e.preventDefault();
      if (e.ctrlKey || e.metaKey) { const [sx, sy] = screen(e); zoomTo(st.view.s * Math.exp(-e.deltaY * (e.deltaMode ? 0.05 : 0.0015)), sx, sy); return; }
      const k = e.deltaMode ? 16 : 1;
      st.view.x -= e.deltaX * k; st.view.y -= e.deltaY * k; draw();
    }

    const typing = e => /^(INPUT|TEXTAREA|SELECT)$/.test((e.target || {}).tagName || '');
    function onKey(e) {
      if (st.text) { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); st.text = null; draw(); } return; }
      // her explanation: space pauses and goes on, the arrows go a step back or on
      if (L.on && !typing(e) && !e.ctrlKey && !e.metaKey && !e.altKey) {
        if (e.key === ' ') { e.preventDefault(); toggleLesson(); return; }
        if (e.key === 'ArrowLeft') { e.preventDefault(); lessonBack(); return; }
        if (e.key === 'ArrowRight') { e.preventDefault(); lessonNext(); return; }
      }
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); escape(); return; }
      if ((e.key === 'Delete' || e.key === 'Backspace') && st.sel && !typing(e)) { e.preventDefault(); removeSel(); return; }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') { if (typing(e)) return; e.preventDefault(); e.shiftKey ? redo() : undo(); return; }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'y') { if (typing(e)) return; e.preventDefault(); redo(); return; }
      if ((e.ctrlKey || e.metaKey) && (e.key === '+' || e.key === '=')) { e.preventDefault(); zoomBy(1.25); return; }
      if ((e.ctrlKey || e.metaKey) && e.key === '-') { e.preventDefault(); zoomBy(0.8); return; }
      if ((e.ctrlKey || e.metaKey) && e.key === '0') { e.preventDefault(); zoomReset(); return; }
      if (e.key === ' ' && !/^(INPUT|TEXTAREA|SELECT|BUTTON)$/.test((e.target || {}).tagName || '')) { e.preventDefault(); st.space = true; return; }
      if (e.ctrlKey || e.metaKey || e.altKey || typing(e)) return;
      const tool = TOOLS.find(x => x.key === e.key.toLowerCase());
      if (tool) { setTool(tool.id); e.preventDefault(); }
    }
    function onKeyUp(e) { if (e.key === ' ') st.space = false; }
    function onTextKey(e) {
      if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); finishText(); }
    }
    function setTool(id) { st.tool = id; st.hover = ''; draw(); }

    // ── export: the PNG cut to the drawing, on the look's surface; the shapes as JSON ──
    const kindName = x => t('draw.tool.' + x);
    function exportSketch() {
      if (st.text) finishText();
      if (!st.shapes.length) return null;
      const bb = st.shapes.map(bounds).reduce((a, b) => [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[2], b[2]), Math.max(a[3], b[3])]);
      const pad = 24, scale = 2;
      const x0 = Math.floor(bb[0] - pad), y0 = Math.floor(bb[1] - pad), cw = Math.ceil(bb[2] - bb[0] + pad * 2), ch = Math.ceil(bb[3] - bb[1] + pad * 2);
      const out = document.createElement('canvas'); out.width = cw * scale; out.height = ch * scale;
      const c = out.getContext('2d'); c.setTransform(scale, 0, 0, scale, -x0 * scale, -y0 * scale);
      c.fillStyle = css('surface'); c.fillRect(x0, y0, cw, ch);
      for (const s of st.shapes) stroke(c, s);
      const json = { kind: 'trinity-sketch', version: 1, width: cw, height: ch, shapes: st.shapes.map(s => ({ ...s, ...(s.pts ? { pts: s.pts.map(([x, y]) => [x - x0, y - y0]) } : {}), ...(s.p ? { p: [s.p[0] - x0, s.p[1] - y0, s.p[2] - x0, s.p[3] - y0] } : {}), ...(s.t === 'text' ? { x: s.x - x0, y: s.y - y0 } : {}) })) };
      if (st.rels.length) json.relations = st.rels.map(r => ({ ...r }));
      const conn = connections(st.shapes, st.rels, kindName);
      if (conn.length) json.connections = conn;
      return { png: out.toDataURL('image/png'), json };
    }
    function give() { const r = exportSketch(); if (r) { kept = JSON.stringify(st.shapes); emit('done', r); } }
    // closing (✕, Abbrechen, Esc, a click beside the board) asks first when something is drawn that was neither
    // saved nor given to Trinity: „Zeichnung verwerfen? Verwerfen · Weiter zeichnen“ (design standard D)
    let kept = '[]';
    const unsaved = () => st.shapes.length > 0 && JSON.stringify(st.shapes) !== kept;
    const leaving = ref(false);
    function requestClose() { if (unsaved()) leaving.value = true; else emit('close'); }
    function escape() {
      if (st.text) { st.text = null; draw(); return; }
      if (st.relEdit) { st.relEdit = null; return; }
      if (st.sel) { st.sel = ''; draw(); return; }
      requestClose();
    }
    // the board is a layer (core/layers.js): Esc reaches it before a page or the chat below
    useLayer(() => true, () => escape());

    // ── Trinity an der Tafel: a picture for her, her answer drawn in ──
    // the picture: the drawing on the surface, at most 1024 px on its long side; frame = where it lies on the board
    // (board = x0 + px / scale) and the text size she draws with (readable at the zoom the person looks at)
    // room (Erklären): the picture gets free space on the right of the drawing, frame.room = where it starts (px),
    // so she explains beside what is there unless the question is about it
    function snapshot(quiet = false, room = false) {
      if (st.text && !quiet) finishText();
      const size = Math.round(textSize() / st.view.s), shapes = st.shapes.filter(s => !(st.anim && st.anim.id === s.id));
      const texts = shapes.map(s => (s.t === 'text' ? s.s : s.label)).filter(Boolean).map(x => String(x).replace(/\s+/g, ' ').slice(0, 40)).slice(0, 20);
      const conns = connections(st.shapes, st.rels, kindName).map(c => c.text).slice(0, 20);
      if (!shapes.length) {
        // an empty board: no picture, the frame is what the person sees
        const v = st.view;
        return { image: '', frame: { x0: -v.x / v.s, y0: -v.y / v.s, scale: v.s, width: Math.round(w), height: Math.round(h), size }, texts, connections: conns };
      }
      const bb = shapes.map(bounds).reduce((a, b) => [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[2], b[2]), Math.max(a[3], b[3])]);
      const right = bb[2];
      if (room) { bb[2] += Math.max(600, bb[2] - bb[0]); bb[3] = Math.max(bb[3], bb[1] + 420); }
      const pad = 24, x0 = Math.floor(bb[0] - pad), y0 = Math.floor(bb[1] - pad), cw = Math.ceil(bb[2] - bb[0] + pad * 2), ch = Math.ceil(bb[3] - bb[1] + pad * 2);
      const scale = Math.min(2, 1024 / Math.max(cw, ch, 1));
      const free = room ? Math.round((right + pad - x0) * scale) : 0;
      const out = document.createElement('canvas'); out.width = Math.round(cw * scale); out.height = Math.round(ch * scale);
      const c = out.getContext('2d'); c.setTransform(scale, 0, 0, scale, -x0 * scale, -y0 * scale);
      c.fillStyle = css('surface'); c.fillRect(x0, y0, cw, ch);
      for (const s of shapes) stroke(c, s);
      return { image: out.toDataURL('image/png'), frame: { x0, y0, scale, width: out.width, height: out.height, size, ...(free ? { room: free } : {}) }, texts, connections: conns };
    }
    const still = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
    const sleep = ms => new Promise(r => setTimeout(r, ms));
    const pace = s => (s.t === 'text' ? 120 + String(s.s).length * 38 : s.t === 'ellipse' ? 650 : s.t === 'rect' ? 600 : s.t === 'pen' ? 520 : 380);
    // her shapes one after another: lines grow along their stroke, text is written; each one is its own undo step
    let drawRun = 0;
    async function drawIn(list) {
      const run = ++drawRun;
      for (const raw of list) {
        if (run !== drawRun) return;
        const s = { ...raw, id: raw.id || newId() };
        keep(); st.shapes = [...st.shapes, s];
        if (!still()) {
          const ms = pace(s), t0 = performance.now();
          st.anim = { id: s.id, k: 0 };
          await new Promise(done => { const step = now => { if (run !== drawRun) return done(); st.anim = { id: s.id, k: Math.min(1, (now - t0) / ms) }; draw(); st.anim.k < 1 ? requestAnimationFrame(step) : done(); }; requestAnimationFrame(step); });
          st.anim = null; draw();
          await sleep(110);
        } else draw();
      }
    }
    // Her texts never lie on what is drawn: a label or a note (role, engine/lib/board-ops.js) moves to the nearest free
    // spot around where she put it, in rings outwards; a label's arrow is drawn anew from the edge of its text (measured
    // here, the server only estimates) to its target. What is in the way: every block's box, every line, arrow,
    // connection and pen stroke as segments, her own other shapes, and the texts placed before.
    function placeTexts(list) {
      const PAD = 8, boxes = [], segs = [];
      const take = s => {
        if (s.t === 'line' || s.t === 'arrow') segs.push([s.p.slice(0, 2), s.p.slice(2)]);
        else if (s.t === 'link') { const g = geoOf(s); if (g) g.pts.forEach((p, i) => i && segs.push([g.pts[i - 1], p])); }
        else if (s.t === 'pen') s.pts.forEach((p, i) => i && segs.push([s.pts[i - 1], p]));
        else boxes.push(bounds(s));
      };
      st.shapes.forEach(take);
      const overlaps = (a, b) => a[0] < b[2] + PAD && a[2] > b[0] - PAD && a[1] < b[3] + PAD && a[3] > b[1] - PAD;
      // a rect or ellipse of hers that lies over what is drawn circles it: no fill, so nothing gets covered
      list = list.map(s => ((s.t === 'rect' || s.t === 'ellipse') && s.f && boxes.some(b => overlaps(bounds(s), b)) ? (({ f, ...x }) => x)(s) : s));
      list.filter(s => s.t !== 'text' && s.role !== 'label-arrow').forEach(take);
      const inside = (p, b) => p[0] >= b[0] && p[0] <= b[2] && p[1] >= b[1] && p[1] <= b[3];
      const cross = (a, b, c, d) => { const o = (p, q, r) => Math.sign((q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0])); return o(a, b, c) !== o(a, b, d) && o(c, d, a) !== o(c, d, b); };
      const cuts = ([a, b], B) => { const e = [B[0] - PAD, B[1] - PAD, B[2] + PAD, B[3] + PAD], C = [[e[0], e[1]], [e[2], e[1]], [e[2], e[3]], [e[0], e[3]]];
        return inside(a, e) || inside(b, e) || C.some((p, i) => cross(a, b, p, C[(i + 1) % 4])); };
      const free = B => !boxes.some(b => overlaps(B, b)) && !segs.some(sg => cuts(sg, B));
      const exit = (c, hw, hh, to) => { const dx = to[0] - c[0], dy = to[1] - c[1]; if (Math.abs(dx) <= hw && Math.abs(dy) <= hh) return null;
        const q = Math.min(dx ? hw / Math.abs(dx) : Infinity, dy ? hh / Math.abs(dy) : Infinity); return [c[0] + dx * q, c[1] + dy * q]; };
      const out = [...list];
      for (let i = 0; i < out.length; i++) {
        const t = out[i];
        if (t.t !== 'text' || !['label', 'note'].includes(t.role)) continue;
        const lines = String(t.s).split('\n'), w = Math.max(...lines.map(l => measure(l, t.size))), h = lines.length * t.size * LH;
        // where she meant it: the middle of the box the server estimated
        const c0 = [t.x + String(lines[0]).length * t.size * 0.55 / 2, t.y + h / 2], step = t.size * 0.9;
        let at = c0;
        search: for (let r = 0; r <= 16; r++) for (let j = 0; j < (r ? 16 : 1); j++) {
          const a = j * Math.PI / 8, c = [c0[0] + Math.cos(a) * r * step, c0[1] + Math.sin(a) * r * step * 0.7];
          if (free([c[0] - w / 2, c[1] - h / 2, c[0] + w / 2, c[1] + h / 2])) { at = c; break search; }
        }
        out[i] = { ...t, x: Math.round((at[0] - w / 2) * 10) / 10, y: Math.round((at[1] - h / 2) * 10) / 10 };
        boxes.push([at[0] - w / 2, at[1] - h / 2, at[0] + w / 2, at[1] + h / 2]);
        if (t.role !== 'label' || !Array.isArray(t.target)) continue;
        const start = exit(at, w / 2 + t.size * 0.3, h / 2 + t.size * 0.2, t.target), next = out[i + 1];
        const arrow = start && { ...(next && next.role === 'label-arrow' ? next : { t: 'arrow', c: t.c, w: t.w || 2, by: t.by, role: 'label-arrow' }), p: [...start.map(v => Math.round(v * 10) / 10), ...t.target] };
        if (next && next.role === 'label-arrow') { if (arrow) out[i + 1] = arrow; else out.splice(i + 1, 1); }
        else if (arrow) out.splice(i + 1, 0, arrow);
        if (arrow) segs.push([arrow.p.slice(0, 2), arrow.p.slice(2)]);
      }
      return out;
    }
    // what went wrong, as a sentence (the codes of ai-via.js and board-ops.js)
    const askErr = code => t('draw.ask.err.' + (['key', 'model', 'auth', 'notfound', 'cli', 'via'].includes(code) ? 'setup' : code === 'invalid_response' ? 'invalid' : code === 'noconn' ? 'noconn' : 'other'));
    // Fragen: one answer, a few strokes. During an explanation it is a Rückfrage: the explanation stops where it is,
    // her answer comes in the second colour (side), spoken when the question was, then the explanation goes on.
    // resume: the explanation was playing before the mic paused it, so it goes on after her answer
    async function askTrinity(spoken = false, resume = false) {
      const q = ask.q.trim();
      if (!q || ask.busy) return;
      if (!props.ai || !props.ai.conn) { ask.shown = true; ask.bad = true; ask.say = askErr('noconn'); return; }
      const side = L.on, wasPlaying = (L.on && L.playing && !L.ended) || (L.on && resume);
      if (side) pauseLesson();
      const voice = spoken && hasVoice();
      ask.busy = true; ask.bad = false; ask.say = ''; ask.blind = false;
      // in an explanation her answer is the caption (or only her voice); else the line on the board
      ask.shown = !side; if (side) L.side = { say: '', wait: true };
      try {
        const snap = snapshot();
        const history = side ? [...ask.talk, { q: L.question, a: L.steps.slice(0, L.i + 1).map(x => x.say).join(' ') }] : ask.talk;
        const r = await api.boardAsk({ conn: props.ai.conn, model: props.ai.model, question: q, ...snap, history: history.slice(-4), side }).catch(() => ({ ok: false, error: 'net' }));
        if (!r.ok) { if (side) L.side = { say: askErr(r.error), bad: true }; else { ask.bad = true; ask.say = askErr(r.error); } return; }
        const say = r.say || t('draw.ask.drawn');
        ask.blind = r.blind === true;
        if (side) L.side = { say: voice ? '' : say }; else ask.say = say;
        ask.talk = [...ask.talk, { q, a: r.say || '' }].slice(-8);
        ask.q = '';
        const spokenDone = voice && r.say ? speakOnce(r.say) : Promise.resolve();
        if (Array.isArray(r.shapes) && r.shapes.length) {
          await drawIn(placeTexts(r.shapes));
          bringIntoView();
          // the board as it is now goes into the chat as her card, like her other sketches
          if (!side) addSketch({ shapes: st.shapes, relations: st.rels }, { grows: true });
        }
        await spokenDone;
        if (side) { await sleep(voice ? 300 : 1800); L.side = null; if (wasPlaying) playLesson(); }
      } finally { ask.busy = false; if (side && L.side && L.side.wait) L.side = null; }
    }

    // ── Erklären (design entwicklung/design/tafel-erklaeren.html): she explains in steps and draws while she does ──
    // L.steps [{ say, shapes }] come in while she writes (a stream, /api/board/explain); each step is a sentence and its
    // shapes, drawn over the sentence by their length. The sentence is her voice (a connected one, only when the
    // question was spoken; never the browser's) or the caption. L.i: the step drawn now; L.at: how far (0…1).
    // before[i]: the board before step i (back takes the step away again). Each step is one undo step.
    const L = reactive({ on: false, question: '', steps: [], i: 0, at: 0, playing: false, waiting: true, loading: false, done: false, ended: false, voice: false, cc: true, side: null, saved: false });
    const prog = new Map();
    let lessonRun = 0, lessonCtl = null, before = [], clock = 0, last = 0, raf = 0, audio = null;
    const clips = new Map();   // step → Promise<url | ''> of its sentence as sound
    const words = s => String(s || '').split(/\s+/).filter(Boolean);
    const stepMs = step => words(step.say).length * 330 + 600;
    // how much of the sentence each shape gets: by how long it is to draw
    function weight(s) {
      if (s.t === 'text') return String(s.s).length * 9;
      if (s.t === 'pen') return s.pts.reduce((n, p, i) => n + (i ? len(s.pts[i - 1], p) : 0), 0);
      if (s.t === 'link') { const g = geoOf(s); return g ? g.pts.reduce((n, p, i) => n + (i ? len(g.pts[i - 1], p) : 0), 0) : 60; }
      if (s.p) { const dx = Math.abs(s.p[2] - s.p[0]), dy = Math.abs(s.p[3] - s.p[1]); return (s.t === 'line' || s.t === 'arrow' ? Math.hypot(dx, dy) : 2 * (dx + dy)) + (s.label ? String(s.label).length * 9 : 0); }
      return 60;
    }
    // text: the sentence before its step is complete (the stream sends it early); a step whose sentence differs fetches anew
    function clip(i, text) {
      const say = text || (L.steps[i] && L.steps[i].say);
      if (!L.voice || !say) return Promise.resolve('');
      // no connected voice: the browser's own (Einstellungen › Trinity › Sprache), spoken when the step starts
      if (!hasVoice()) return Promise.resolve(canSpeak() ? 'browser' : '');
      const had = clips.get(i);
      if (had && had.say === say) return had.url;
      if (had) had.url.then(u => u && URL.revokeObjectURL(u));
      const url = api.voiceSpeak({ text: say, lang: I18n.state.lang || 'en' }).then(r => (r && r.ok ? URL.createObjectURL(r.blob) : '')).catch(() => '');
      clips.set(i, { say, url });
      return url;
    }
    function stopAudio() { if (audio) { if (audio.cancel) audio.cancel(); else audio.pause(); audio.onended = null; audio = null; } }
    // the browser's voice as if it were a sound: how long it has spoken so far (its length is not known before it ends)
    function browserAudio(text) {
      const a = { ended_: false, duration: NaN, started: false, playing: false, acc: 0, t0: 0,
        get currentTime() { return (this.acc + (this.playing ? performance.now() - this.t0 : 0)) / 1000; },
        play() {
          if (this.ended_ || this.playing) return Promise.resolve();
          this.playing = true; this.t0 = performance.now();
          if (!this.started) { this.started = true; browserSpeak(text, { onEnd: () => { a.ended_ = true; a.playing = false; } }); } else speechSynthesis.resume();
          return Promise.resolve();
        },
        pause() { if (this.playing) { this.acc += performance.now() - this.t0; this.playing = false; } if (this.started && !this.ended_) speechSynthesis.pause(); },
        cancel() { this.playing = false; if (this.started && !this.ended_) stopSpeaking(); } };
      return a;
    }
    // sound on or off (the speaker in the controls); remembered in this browser
    const SOUND = 'trinity.board.sound';
    const soundOn = () => { try { if (localStorage.getItem(SOUND) === 'off') return false; } catch { /* no storage */ } return hasVoice() || canSpeak(); };
    function toggleSound() {
      L.voice = !L.voice;
      try { localStorage.setItem(SOUND, L.voice ? 'on' : 'off'); } catch { /* no storage */ }
      // off: the step goes on by the clock; on: from the next step
      if (!L.voice) { stopAudio(); L.loading = false; }
    }
    function enterStep(i) {
      const step = L.steps[i];
      stopAudio();
      if (before[i]) st.shapes = before[i]; else before[i] = st.shapes;
      for (const s of st.shapes) prog.delete(s.id);
      // her texts are placed when the step is drawn, so they keep clear of what the steps before drew
      if (!step.placed) { step.shapes = placeTexts(step.shapes.map(s => ({ ...s, id: s.id || newId() }))); step.placed = true; }
      keep(); st.shapes = [...st.shapes, ...step.shapes];
      for (const s of step.shapes) prog.set(s.id, 0);
      L.i = i; L.at = 0; L.waiting = false; L.ended = false; clock = 0;
      follow(step.shapes, i > 0 && L.steps[i - 1] ? L.steps[i - 1].shapes : null);
      if (L.voice) {
        L.loading = true;
        clip(i).then(url => {
          if (L.i !== i || !L.on) return;
          L.loading = false;
          // no sound for it: the caption takes over
          if (!url) { L.voice = false; L.cc = true; return; }
          if (url === 'browser') audio = browserAudio(step.say);
          else { audio = new Audio(url); audio.onended = () => { if (audio) audio.ended_ = true; }; }
          if (L.playing) audio.play().catch(() => { L.voice = false; L.cc = true; audio = null; });
        });
        clip(i + 1);
      }
      draw();
    }
    function finishStep() {
      const step = L.steps[L.i];
      if (step) for (const s of step.shapes) prog.delete(s.id);
      L.at = 1; draw();
    }
    function advance() {
      finishStep();
      if (L.steps[L.i + 1]) return enterStep(L.i + 1);
      if (L.done) return endLesson();
      // the next step is still being written: the board waits on it (L.i points at it, the caption shows dots)
      L.i++; L.waiting = true;
    }
    function tick(now) {
      raf = 0;
      if (!L.on) return;
      // real time, so a slow frame does not slow her down; a long gap (the tab was hidden) counts as a short one
      const dt = Math.min(250, now - (last || now)); last = now;
      const step = L.steps[L.i];
      if (L.playing && step && !L.waiting && !L.loading && !L.ended) {
        let p;
        clock += dt;
        // her voice sets the pace; a sound whose length is not known (yet) goes by the sentence's words
        // a voice that never says it has ended (the browser's can stop silently) ends after three times its sentence
        if (L.voice && audio) p = audio.ended_ || audio.currentTime * 1000 > stepMs(step) * 3 ? 1 : Number.isFinite(audio.duration) && audio.duration > 0 ? audio.currentTime / audio.duration : Math.min(0.95, audio.currentTime * 1000 / stepMs(step));
        else p = clock / stepMs(step);
        L.at = Math.min(1, p);
        const ws = step.shapes.map(weight), total = ws.reduce((a, b) => a + b, 0) || 1;
        let acc = 0;
        // reduced motion: a shape comes whole when its turn is there, never all of them at once
        step.shapes.forEach((s, j) => { const a = acc / total, b = (acc + ws[j]) / total; acc += ws[j]; const k = Math.max(0, Math.min(1, (L.at - a) / Math.max(0.0001, b - a))); prog.set(s.id, still() ? (k > 0 ? 1 : 0) : k); });
        draw();
        if (p >= 1) advance();
      }
      raf = requestAnimationFrame(tick);
    }
    const run = () => { if (!raf) { last = 0; raf = requestAnimationFrame(tick); } };
    function pauseLesson() { L.playing = false; if (audio) audio.pause(); }
    function playLesson() {
      if (L.ended) { st.shapes = before[0] || st.shapes; before = []; enterStep(0); }
      L.playing = true; if (audio && !audio.ended_) audio.play().catch(() => null);
      if (L.waiting && L.steps[L.i]) enterStep(L.i);
      run();
    }
    function toggleLesson() { if (L.playing && !L.ended) pauseLesson(); else playLesson(); }
    function lessonBack() {
      if (!L.steps.length) return;
      // waiting for a step still being written: back is the last one drawn, from its start
      if (!L.steps[L.i]) return enterStep(L.steps.length - 1);
      const into =(L.voice && audio ? audio.currentTime > 0.8 : clock > 800) || L.i === 0 || L.ended;
      enterStep(L.ended ? L.i : into ? L.i : L.i - 1);
    }
    function lessonNext() {
      if (!L.steps.length || L.ended) return;
      if (L.steps[L.i + 1]) { finishStep(); enterStep(L.i + 1); } else { advance(); }
    }
    function toggleCC() { L.cc = !L.cc; }
    function endLesson() {
      stopAudio(); finishStep();
      L.ended = true; L.playing = false; L.waiting = false;
      bringIntoView();
      // the board as it is now goes into the chat as her card, with the explanation (the card plays it again); once
      // per explanation, so playing it again does not replace another card
      if (L.saved) return;
      L.saved = true;
      const have = new Set(st.shapes.map(s => s.id));
      addSketch({ shapes: st.shapes, relations: st.rels, lesson: { question: L.question, steps: L.steps.map(x => ({ say: x.say, ids: x.shapes.map(s => s.id).filter(id => have.has(id)) })) } }, { grows: true });
    }
    // a saved explanation (a card in the chat): the board goes back to before her first step and she draws it again
    function restoreLesson(l) {
      const byId = new Map(st.shapes.map(s => [s.id, s]));
      const steps = (l.steps || []).filter(x => x && x.say).map(x => ({ say: String(x.say), shapes: (x.ids || []).map(id => byId.get(id)).filter(Boolean), placed: true }));
      if (!steps.length) return;
      const later = new Set(steps.flatMap(x => x.shapes.map(s => s.id)));
      before = [st.shapes.filter(s => !later.has(s.id))];
      st.shapes = before[0];
      Object.assign(L, { on: true, question: String(l.question || ''), steps, playing: true, waiting: false, done: true, ended: false, voice: soundOn(), cc: true, saved: true });
      enterStep(0); run();
    }
    function stopLesson() {
      lessonRun++;
      if (lessonCtl) lessonCtl.abort();
      stopAudio();
      for (const c of clips.values()) c.url.then(u => u && URL.revokeObjectURL(u));
      clips.clear(); prog.clear();
      Object.assign(L, { on: false, steps: [], i: 0, at: 0, playing: false, waiting: true, loading: false, done: false, ended: false, side: null, saved: false });
      draw();
    }
    // steps from elsewhere (trinity_board explain): already checked, in board coordinates; shown with captions
    function playSteps(steps) {
      stopLesson();
      const list = (Array.isArray(steps) ? steps : []).filter(x => x && x.say).map(x => ({ say: String(x.say), shapes: (x.shapes || []).map(s => ({ ...s, id: s.id || newId() })) }));
      if (!list.length) return;
      before = [];
      Object.assign(L, { on: true, question: '', steps: list, voice: soundOn(), cc: true, done: true });
      L.playing = true; enterStep(0); run();
    }
    // Erklären: her explanation for the question, step by step as she writes it
    async function explainTrinity(spoken = false) {
      const q = ask.q.trim();
      if (!q || ask.busy || ask.writing) return;
      if (!props.ai || !props.ai.conn) { ask.shown = true; ask.bad = true; ask.say = askErr('noconn'); return; }
      stopLesson();
      const myRun = lessonRun, voice = soundOn();
      before = [];
      Object.assign(L, { on: true, question: q, steps: [], playing: true, waiting: true, voice, cc: !(spoken && voice) });
      // the field is free again at once (the question stays above, in the explanation); it comes back if nothing came
      ask.writing = true; ask.shown = false; ask.bad = false; ask.q = ''; ask.blind = false;
      run();
      const snap = snapshot(false, true);
      lessonCtl = new AbortController();
      let failed = '';
      try {
        await api.boardExplain({ conn: props.ai.conn, model: props.ai.model, question: q, ...snap, history: ask.talk.slice(-4) }, e => {
          if (myRun !== lessonRun) return;
          if (e.type === 'step') {
            L.steps.push({ say: e.say, shapes: Array.isArray(e.shapes) ? e.shapes : [] });
            if (L.voice) clip(L.steps.length - 1);
            // paused (a Rückfrage): the step waits until the explanation goes on
            if (L.waiting && L.playing && L.steps[L.i]) enterStep(L.i);
            else if (L.waiting && L.playing && L.steps.length === 1) enterStep(0);
          } else if (e.type === 'blind') ask.blind = true;
          else if (e.type === 'say') { if (L.voice) clip(+e.i, String(e.say || '')); }
          else if (e.type === 'error') failed = e.error || 'other';
        }, lessonCtl.signal);
      } catch (err) { if (!err || err.name !== 'AbortError') failed = failed || 'net'; }
      if (myRun !== lessonRun) { ask.writing = false; return; }
      ask.writing = false;
      L.done = true;
      if (!L.steps.length) { stopLesson(); if (!ask.q) ask.q = q; ask.shown = true; ask.bad = true; ask.say = askErr(failed || 'invalid_response'); return; }
      ask.talk = [...ask.talk, { q, a: L.steps.map(x => x.say).join(' ') }].slice(-8);
      // she finished writing while the board waited for the next step: that was the last one
      if (L.waiting) { L.i = L.steps.length - 1; endLesson(); }
    }
    // the caption: the sentence of the step drawn now, the words said so far stronger; a Rückfrage's answer in its colour
    const caption = computed(() => {
      if (!L.on) return null;
      if (L.side) return L.side.wait ? { wait: true } : L.side.say ? { side: true, bad: !!L.side.bad, words: words(L.side.say).map(w => ({ w, k: 'said' })) } : null;
      if (!L.cc) return null;
      const step = L.steps[L.i];
      if (!step) return { wait: true };
      const ws = words(step.say), n = L.ended ? ws.length : Math.floor(L.at * ws.length);
      return { words: ws.map((w, j) => ({ w, k: j < n ? 'said' : j === n ? 'now' : '' })) };
    });
    // a sentence in her voice, once (a Rückfrage's answer)
    function speakOnce(text) {
      return api.voiceSpeak({ text, lang: I18n.state.lang || 'en' }).then(r => new Promise(done => {
        if (!r || !r.ok) return done();
        const url = URL.createObjectURL(r.blob), a = new Audio(url);
        a.onended = a.onerror = () => { URL.revokeObjectURL(url); done(); };
        a.play().catch(() => done());
      })).catch(() => null);
    }

    // ── the microphone in the field, as in the chat: speak, it becomes the question; she answers with her voice ──
    const mic = reactive({ on: false, ok: false });
    let micRec = null;
    function toggleMic() {
      if (mic.on) { if (micRec) micRec.stop(); return; }
      // speaking into her explanation stops it first
      const paused = L.on && L.playing && !L.ended;
      if (paused) pauseLesson();
      let finals = '';
      mic.on = true; ask.q = '';
      micRec = hearing({ once: true,
        onText: (interim, final) => { finals += final; ask.q = (finals + interim).trim(); },
        onEnd: reason => {
          micRec = null; mic.on = false; ask.q = finals.trim() || ask.q.trim();
          if (String(reason).startsWith('error')) { ask.shown = !L.on; ask.bad = true; ask.say = t('draw.mic.err'); if (L.on) L.side = { say: t('draw.mic.err'), bad: true }; if (paused) setTimeout(() => { if (L.side && L.side.bad) L.side = null; if (L.on && !L.playing) playLesson(); }, 1800); return; }
          // nothing heard: the explanation goes on where it was
          if (!ask.q) { if (paused && L.on && !L.playing) playLesson(); return; }
          if (L.on && !L.ended) askTrinity(true, paused); else explainTrinity(true);
        } });
    }
    // when something of hers lies outside what is seen, the view moves (and zooms out if needed) to show the drawing
    function bringIntoView() {
      if (!st.shapes.length || !w || !h) return;
      const bb = st.shapes.map(bounds).reduce((a, b) => [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[2], b[2]), Math.max(a[3], b[3])]);
      const v = st.view, l = (bb[0] * v.s + v.x), tp = (bb[1] * v.s + v.y), r = (bb[2] * v.s + v.x), b = (bb[3] * v.s + v.y), m = 24;
      const rs = reserve(), top = Math.max(m, rs.top), bottom = Math.max(90, rs.bottom);
      if (l >= m && tp >= top && r <= w - m && b <= h - bottom) return;
      const s = Math.max(ZOOM[0], Math.min(v.s, (w - m * 2) / Math.max(1, bb[2] - bb[0]), (h - top - bottom) / Math.max(1, bb[3] - bb[1])));
      v.s = s; v.x = (w - (bb[2] - bb[0]) * s) / 2 - bb[0] * s; v.y = top + (h - top - bottom - (bb[3] - bb[1]) * s) / 2 - bb[1] * s;
      draw();
    }
    // what the pill (top) and the caption (bottom) cover during an explanation, measured, so her step is never drawn
    // under them, also on a low board; the caption counts at least two lines, the next sentence may be longer
    function reserve() {
      const el = box.value;
      if (!el) return { top: 24, bottom: 24 };
      // her answer line (Fragen) lies at the bottom: what she drew stays above it
      if (!L.on) { const say = el.querySelector('.drw-say'); return { top: 24, bottom: say ? el.getBoundingClientRect().bottom - say.getBoundingClientRect().top + 12 : 24 }; }
      const r = el.getBoundingClientRect(), pill = el.querySelector('.drw-blind.lesson') || el.querySelector('.drw-pill'), cap = el.querySelector('.drw-cap');
      const top = pill ? pill.getBoundingClientRect().bottom - r.top + 12 : 64;
      if (!cap) return { top, bottom: L.cc ? 96 : 32 };
      const c = cap.getBoundingClientRect();
      return { top, bottom: r.bottom - c.top + 12 + Math.max(0, 46 - c.height) };
    }
    // the view follows her: a step's shapes come into view (moved there, smaller only when they do not fit)
    let glide = 0;
    // also: the step before, kept in view with it (her new arrows often point at it) unless that would shrink the view
    // to less than three quarters
    function follow(list, also) {
      if (!list || !list.length || !w || !h) return;
      const box = l => l.map(bounds).reduce((a, b) => [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[2], b[2]), Math.max(a[3], b[3])]);
      const v = st.view, m = 32, { top, bottom } = reserve();
      const fit = b => Math.max(ZOOM[0], Math.min(v.s, (w - m * 2) / Math.max(1, b[2] - b[0]), (h - top - bottom) / Math.max(1, b[3] - b[1])));
      let bb = box(list), s = fit(bb);
      if (also && also.length) { const both = box([...list, ...also]), sb = fit(both); if (sb >= s * 0.75) { bb = both; s = sb; } }
      let x = v.x, y = v.y;
      if (s !== v.s) { x = v.x - ((bb[0] + bb[2]) / 2) * (s - v.s); y = v.y - ((bb[1] + bb[3]) / 2) * (s - v.s); }
      const l = bb[0] * s + x, r = bb[2] * s + x, tp = bb[1] * s + y, b = bb[3] * s + y;
      if (l < m) x += m - l; else if (r > w - m) x -= r - (w - m);
      if (tp < top) y += top - tp; else if (b > h - bottom) y -= b - (h - bottom);
      if (Math.abs(x - v.x) < 1 && Math.abs(y - v.y) < 1 && s === v.s) return;
      const from = { x: v.x, y: v.y, s: v.s }, t0 = performance.now(), run = ++glide, ms = still() ? 0 : 450;
      const go = now => {
        if (run !== glide) return;
        const k = ms ? Math.min(1, (now - t0) / ms) : 1, e = k * (2 - k);
        v.x = from.x + (x - from.x) * e; v.y = from.y + (y - from.y) * e; v.s = from.s + (s - from.s) * e; draw();
        if (k < 1) requestAnimationFrame(go);
      };
      requestAnimationFrame(go);
    }
    function hideSay() { if (!ask.busy) ask.shown = false; }

    // ── save to a path, copy to the clipboard ──
    const out = reactive({ path: '', msg: '', bad: false, replace: false, prefs: null });
    const two = n => String(n).padStart(2, '0');
    function suggest(p) {
      const d = new Date(), date = d.getFullYear() + '-' + two(d.getMonth() + 1) + '-' + two(d.getDate()), time = two(d.getHours()) + two(d.getMinutes());
      const name = (p.settings.name || 'skizze-{date}-{time}').replace(/\{date\}/g, date).replace(/\{time\}/g, time).replace(/\{n\}/g, '1');
      return (p.where ? p.where.replace(/[\\/]+$/, '') + '/' : '') + name + '.png';
    }
    async function loadOut() { try { out.prefs = await api.draw(); out.path = suggest(out.prefs); } catch { out.path = 'skizze.png'; } }
    async function saveTo(overwrite = false) {
      const r = exportSketch();
      if (!r) return;
      const to = out.path.trim().replace(/(\.png)?$/i, '.png');
      if (!tools.key) await loadTools();
      const res = await api.toolPost('save-as', { path: to, data: r.png, overwrite }, tools.key).catch(() => ({ ok: false, error: 'net' }));
      out.replace = false;
      if (!res.ok) { out.bad = true; if (res.error === 'exists') { out.replace = true; out.msg = t('draw.save.exists'); } else out.msg = t('draw.save.err.' + (res.error || 'other')); return; }
      if (!out.prefs || out.prefs.settings.json !== false) await api.toolPost('save-as', { path: to.replace(/\.png$/i, '.json'), text: JSON.stringify(r.json, null, 2), overwrite: true }, tools.key).catch(() => null);
      kept = JSON.stringify(st.shapes);
      out.bad = false; out.msg = t('draw.save.done', { path: res.rel || res.path });
      if (out.prefs && out.prefs.settings.close) emit('close');
    }
    async function copyImage() {
      const r = exportSketch();
      if (!r) return;
      try {
        const blob = await (await fetch(r.png)).blob();
        await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
        out.bad = false; out.msg = t('draw.copy.done');
      } catch { out.bad = true; out.msg = t('draw.copy.err'); }
    }
    const toSettings = () => { emit('close'); openSettings('ai'); };

    // ── Trinity at the board: what is on it goes to the server; her additions come in ──
    let reportTimer = null;
    // with a picture and its frame, so trinity_board read gives her what the person sees (not while she draws)
    const report = () => {
      clearTimeout(reportTimer);
      reportTimer = setTimeout(() => {
        if (st.anim) return report();
        let snap = {}; try { snap = snapshot(true); } catch { snap = {}; }
        api.boardState({ open: true, shapes: st.shapes, relations: st.rels, connections: connections(st.shapes, st.rels, kindName), image: snap.image || '', frame: snap.frame || null }).catch(() => null);
      }, 600);
    };
    watch(() => [st.shapes, st.rels], report, { deep: true });
    watch(() => stage.add, async a => {
      if (!a || stage.add !== a) return;
      stage.add = null;
      for (const rl of a.relations || []) { const i = st.rels.findIndex(x => x.id === rl.id); if (i >= 0) st.rels[i] = rl; else st.rels.push(rl); }
      // blocks first, then what connects them, so a connection never waits for its block
      const known = new Set(st.shapes.map(s => s.id)), add = withIds([...st.shapes, ...a.shapes]).filter(s => !known.has(s.id));
      await drawIn(placeTexts([...add.filter(s => s.t !== 'link'), ...add.filter(s => s.t === 'link')]));
      bringIntoView();
      // the whole board, as it is now, is the card in her answer
      addSketch({ shapes: st.shapes, relations: st.rels }, { grows: true });
    });
    watch(() => look.stroke, () => draw());
    // Erklären from another AI on the open board
    watch(() => stage.explain, x => { if (x && stage.explain === x) { stage.explain = null; playSteps(x.steps); } });
    const micOk = computed(() => voiceStore.ready && canHear());

    onMounted(() => {
      // a sketch from Trinity's board is already in board coordinates; a saved one gets a margin
      const off = props.sketch && props.sketch.board ? 0 : GRID;
      if (props.sketch && Array.isArray(props.sketch.shapes)) st.shapes = withIds(props.sketch.shapes.map(s => ({ ...s, ...(s.pts ? { pts: s.pts.map(([x, y]) => [x + off, y + off]) } : {}), ...(s.p ? { p: s.p.map(v => v + off) } : {}), ...(s.t === 'text' ? { x: s.x + off, y: s.y + off } : {}) })));
      stage.boards++;
      loadLook().then(draw);
      if (!voiceStore.ready) loadVoice();
      // an explanation another AI sent while no board was open (trinity_board explain)
      if (props.sketch && Array.isArray(props.sketch.explain)) nextTick(() => playSteps(props.sketch.explain));
      // her sketch (trinity_board draw): drawn in shape by shape, like add
      else if (props.sketch && props.sketch.drawIn && st.shapes.length) { const list = st.shapes; st.shapes = []; nextTick(() => drawIn(list)); }
      else if (props.sketch && props.sketch.lesson) nextTick(() => restoreLesson(props.sketch.lesson));
      report();
      if (props.sketch && Array.isArray(props.sketch.relations)) st.rels = props.sketch.relations.filter(r => r && r.id && r.name).map(r => ({ id: String(r.id), name: String(r.name), dashed: !!r.dashed }));
      size();
      loadOut();
      ro = new ResizeObserver(size); ro.observe(box.value);
      box.value.addEventListener('wheel', onWheel, { passive: false });
      document.addEventListener('keydown', onKey, true);
      document.addEventListener('keyup', onKeyUp, true);
    });
    onBeforeUnmount(() => { stopLesson(); if (micRec) micRec.stop(); if (raf) cancelAnimationFrame(raf); stage.boards--; clearTimeout(reportTimer); api.boardState({ open: false }).catch(() => null); if (ro) ro.disconnect(); document.removeEventListener('keydown', onKey, true); document.removeEventListener('keyup', onKeyUp, true); });

    // the field sits where the text will be drawn, scaled with the view (and back out of the app's zoom);
    // a block's name sits centred over the block
    const textStyle = computed(() => {
      const v = st.view, x = st.text;
      if (!x) return {};
      const hand = sketchy() ? HAND : 1;
      const base = { left: (x.x * v.s + v.x) / k + 'px', top: (x.y * v.s + v.y) / k + 'px', color: `var(--${x.of || x.edit ? x.c : st.color})`, fontSize: (x.of || x.edit ? x.size : textSize()) * hand * v.s / k + 'px',
        ...(hand !== 1 ? { fontFamily: 'var(--font-hand)', fontWeight: 600 } : {}) };
      return x.of ? { ...base, width: x.wd * v.s / k + 'px', minWidth: 0, textAlign: 'center' } : base;
    });
    const zoomPct = computed(() => Math.round(st.view.s * 100) + ' %');
    const toolLabel = x => t('draw.tool.' + x.id) + ' (' + x.key.toUpperCase() + ')';
    // the look decides what the colours are, so they are numbered, not named
    const colorLabel = (c, i) => (c === 'text' ? t('draw.color.text') : t('draw.color.n', { n: i }));
    return { t, st, canvas, box, textEl, TOOLS, COLORS, WIDTHS, ROUTES, down, move, up, onDbl, undo, redo, clear, give, zoomBy, zoomReset, zoomPct, onTextKey, finishText, textStyle, toolLabel, colorLabel, out, saveTo, copyImage, toSettings,
      setTool, selLink, popStyle, ask, askTrinity, hideSay, FILLS, L, caption, explainTrinity, toggleLesson, lessonBack, lessonNext, toggleCC, toggleSound, mic, micOk, toggleMic, setRel, setColor, setRoute, toggleArrow, reverse, removeSel, relNew, relOpen, relSave, relRemove, leaving, requestClose };
  },
  template: `
  <div class="drw-scrim" @click.self="requestClose">
    <div class="drw ue-drw" role="dialog" aria-modal="true" aria-labelledby="drw-h">
      <div class="dlg-h ue-drwh"><b id="drw-h">{{ t('draw.title') }}</b><button class="icon-btn" type="button" :aria-label="t('ds.close')" :title="t('ds.close')" @click="requestClose"><Icon name="close" /></button></div>
      <div class="drw-bar">
        <span class="drw-tools" role="toolbar" :aria-label="t('draw.tools')">
          <button v-for="x in TOOLS" :key="x.id" class="aic-icon" :class="{ on: st.tool === x.id }" type="button" :aria-pressed="String(st.tool === x.id)" :title="toolLabel(x)" :aria-label="toolLabel(x)" @click="setTool(x.id)">
            <Icon :name="'draw-' + x.id" />
          </button>
        </span>
        <span class="drw-colors" role="radiogroup" :aria-label="t('draw.color')">
          <button v-for="(c, i) in COLORS" :key="c" class="drw-dot" type="button" role="radio" :aria-checked="String(st.color === c)" :aria-label="colorLabel(c, i)" :title="colorLabel(c, i)" :style="{ '--dot': 'var(--' + c + ')' }" @click="st.color = c"></button>
        </span>
        <span class="seg drw-fill" role="radiogroup" :aria-label="t('draw.fill')" :title="t('draw.fill')"><button v-for="f in FILLS" :key="f || 'none'" type="button" role="radio" :aria-checked="String(st.fill === f)" :aria-label="t('draw.fill.' + (f || 'none'))" :title="t('draw.fill.' + (f || 'none'))" @click="st.fill = f"><i :class="'drw-f-' + (f || 'none')"></i></button></span>
        <span class="seg drw-w"><button v-for="n in WIDTHS" :key="n" type="button" :aria-pressed="String(st.width === n)" :aria-label="t('draw.width.' + n)" :title="t('draw.width.' + n)" @click="st.width = n"><i :style="{ height: n + 'px' }"></i></button></span>
        <span class="drw-sp"></span>
        <button class="link" type="button" :disabled="!st.past.length" @click="undo">{{ t('draw.undo') }}</button>
        <button class="link" type="button" :disabled="!st.future.length" @click="redo">{{ t('draw.redo') }}</button>
        <button class="link" type="button" :disabled="!st.shapes.length" @click="clear">{{ t('draw.clear') }}</button>
      </div>
      <div ref="box" class="drw-board" :class="['tool-' + st.tool, { pan: st.space, panning: st.panning }]">
        <canvas ref="canvas" @pointerdown="down" @pointermove="move" @pointerup="up" @pointercancel="up" @dblclick="onDbl" @mousedown.prevent></canvas>
        <textarea v-if="st.text" ref="textEl" v-model="st.text.s" class="drw-text" :style="textStyle" rows="1" :aria-label="st.text.of ? t('draw.label') : t('draw.tool.text')" @keydown="onTextKey" @blur="finishText"></textarea>
        <p v-if="!st.shapes.length && !st.draft && !st.text" class="drw-empty">{{ t('draw.empty') }}</p>
        <div v-if="selLink" class="ag-pop drw-pop" :style="popStyle" @pointerdown.stop>
          <div class="ag-pop-row"><span>{{ t('ag.e.rel') }}</span>
            <div class="ag-chipset" role="radiogroup">
              <button v-for="r in st.rels" :key="r.id" type="button" role="radio" :class="{ dashed: r.dashed }" :aria-checked="String(selLink.rel === r.id)" :title="t('draw.rel.hint')" @click="setRel(r.id)" @dblclick="relOpen(r.id)">{{ r.name }}</button>
              <button type="button" class="add" :title="t('ag.rel.add')" :aria-label="t('ag.rel.add')" @click="relNew">+</button>
            </div>
            <form v-if="st.relEdit" class="drw-relform" @submit.prevent="relSave">
              <input id="drw-rel-name" v-model="st.relEdit.name" class="inp" :placeholder="t('ag.rel.name')" :aria-label="t('ag.rel.name')" autocomplete="off" maxlength="40">
              <label class="ag-check"><input id="drw-rel-dashed" type="checkbox" v-model="st.relEdit.dashed"><span>{{ t('ag.rel.dashed') }}</span></label>
              <span class="drw-relact">
                <button class="btn primary" type="submit" :disabled="!st.relEdit.name.trim()">{{ st.relEdit.id ? t('ag.save') : t('ag.rel.create') }}</button>
                <button v-if="st.relEdit.id" class="link" type="button" @click="relRemove">{{ t('ag.e.remove') }}</button>
                <button class="link" type="button" @click="st.relEdit = null">{{ t('tpl.cancel') }}</button>
              </span>
            </form>
          </div>
          <div class="ag-pop-row"><span>{{ t('ag.e.route') }}</span>
            <div class="seg">
              <button v-for="r in ROUTES" :key="r" type="button" role="radio" :aria-checked="String((selLink.route || 'curve') === r)" @click="setRoute(r)">{{ t('ag.e.' + r) }}</button>
            </div>
          </div>
          <div class="ag-pop-row"><span>{{ t('ag.e.color') }}</span>
            <div class="ag-sw">
              <button v-for="(c, i) in COLORS" :key="c" type="button" :style="{ background: 'var(--' + c + ')' }" :aria-pressed="String(selLink.c === c)" :aria-label="colorLabel(c, i)" :title="colorLabel(c, i)" @click="setColor(c)"></button>
            </div>
          </div>
          <label class="ag-check"><input id="drw-link-arrow" type="checkbox" :checked="selLink.arrow !== false" @change="toggleArrow"><span>{{ t('draw.tool.arrow') }}</span></label>
          <p class="note">{{ selLink.route === 'custom' ? t('ag.e.customHint') : t('draw.e.bendHint') }}</p>
          <div class="ag-pop-act">
            <button class="link" type="button" @click="reverse">{{ t('ag.e.reverse') }}</button>
            <button class="link" type="button" @click="removeSel">{{ t('ag.e.remove') }}</button>
            <span style="flex:1"></span>
            <button class="link" type="button" @click="st.sel = ''">{{ t('ag.e.close') }}</button>
          </div>
        </div>
        <div v-if="L.on" class="drw-pill" role="group" :aria-label="t('draw.lesson')">
          <span class="drw-sr" aria-live="polite">{{ L.steps.length ? t('draw.lesson.step', { n: L.i + 1, m: L.steps.length }) : t('draw.lesson.wait') }}</span>
          <span class="drw-steps" aria-hidden="true"><i v-for="(x, j) in L.steps" :key="j" :class="{ done: j < L.i || L.ended, cur: j === L.i && !L.ended }"></i><i v-if="!L.done" class="more"></i></span>
          <button class="drw-ib" type="button" :title="t('draw.lesson.back') + ' (←)'" :aria-label="t('draw.lesson.back')" :disabled="!L.steps.length" @click="lessonBack"><Icon name="chevron-left" /></button>
          <button class="drw-ib" type="button" :title="(L.ended ? t('draw.lesson.again') : L.playing ? t('draw.lesson.pause') : t('draw.lesson.play')) + ' (Leertaste)'" :aria-label="L.ended ? t('draw.lesson.again') : L.playing ? t('draw.lesson.pause') : t('draw.lesson.play')" @click="toggleLesson">
            <Icon :name="L.ended ? 'replay' : L.playing ? 'pause' : 'play'" />
          </button>
          <button class="drw-ib" type="button" :title="t('draw.lesson.next') + ' (→)'" :aria-label="t('draw.lesson.next')" :disabled="!L.steps.length || L.ended" @click="lessonNext"><Icon name="chevron-right" /></button>
          <button class="drw-ib drw-cc" type="button" :aria-pressed="String(L.voice)" :title="t('draw.lesson.sound')" :aria-label="t('draw.lesson.sound')" @click="toggleSound"><Icon :name="L.voice ? 'sound' : 'muted'" /></button>
          <button class="drw-ib drw-cc" type="button" :aria-pressed="String(L.cc)" :title="t('draw.lesson.cc')" :aria-label="t('draw.lesson.cc')" @click="toggleCC">CC</button>
        </div>
        <p v-if="L.on && ask.blind" class="drw-blind lesson">{{ t('draw.ask.blind') }}</p>
        <div v-if="caption" class="drw-cap" aria-live="polite">
          <p v-if="caption.wait"><span class="drw-dots" aria-hidden="true"><i></i><i></i><i></i></span>{{ t('draw.lesson.wait') }}</p>
          <p v-else :class="{ side: caption.side, 'mcp-miss': caption.bad }"><template v-for="(x, j) in caption.words" :key="j"><span :class="x.k">{{ x.w }}</span>{{ ' ' }}</template></p>
        </div>
        <div v-if="ask.shown && !L.on" class="drw-say" role="status" aria-live="polite">
          <span class="drw-say-dot" aria-hidden="true"></span>
          <p v-if="ask.busy && !ask.say"><span class="drw-dots" aria-hidden="true"><i></i><i></i><i></i></span>{{ t('draw.ask.looking') }}</p>
          <p v-else :class="{ 'mcp-miss': ask.bad }">{{ ask.say }}<small v-if="ask.blind && !ask.bad" class="drw-blind">{{ t('draw.ask.blind') }}</small></p>
          <button class="link" type="button" :disabled="ask.busy" @click="hideSay">{{ t('draw.ask.hide') }}</button>
        </div>
        <span class="drw-zoom" role="group" :aria-label="t('draw.zoom')">
          <button class="aic-icon" type="button" :disabled="st.view.s <= 0.25" :title="t('draw.zoom.out')" :aria-label="t('draw.zoom.out')" @click="zoomBy(0.8)">−</button>
          <button class="link" type="button" :title="t('draw.zoom.reset')" :aria-label="t('draw.zoom.reset')" @click="zoomReset">{{ zoomPct }}</button>
          <button class="aic-icon" type="button" :disabled="st.view.s >= 4" :title="t('draw.zoom.in')" :aria-label="t('draw.zoom.in')" @click="zoomBy(1.25)">+</button>
        </span>
      </div>
      <form v-if="ai" class="drw-ask" @submit.prevent="askTrinity(false)">
        <span class="drw-in">
          <input id="drw-ask-q" v-model="ask.q" class="inp" :placeholder="mic.on ? t('draw.mic.listen') : t('draw.ask.ph')" :aria-label="t('draw.ask.ph')" :disabled="ask.busy || mic.on" autocomplete="off" maxlength="2000" @keydown.stop>
          <MicButton v-if="micOk" class="ue-inmic" :on="mic.on" :label="mic.on ? t('draw.mic.stop') : t('draw.mic')" :disabled="ask.busy && !mic.on" data-trinity="draw.mic" @click="toggleMic" />
        </span>
        <button class="btn" type="submit" :disabled="ask.busy || mic.on || !ask.q.trim()" data-trinity="draw.ask">{{ t('draw.ask.send') }}</button>
        <button class="btn primary" type="button" :disabled="ask.busy || ask.writing || mic.on || !ask.q.trim()" data-trinity="draw.explain" @click="explainTrinity(false)">{{ t('draw.explain') }}</button>
      </form>
      <div class="drw-save">
        <label class="drw-path"><span>{{ t('draw.save.where') }}</span><input v-model="out.path" class="inp mono" spellcheck="false" :placeholder="t('draw.save.ph')" @keydown.enter.prevent="saveTo(false)"></label>
        <button class="btn" type="button" :disabled="!st.shapes.length || !out.path.trim()" data-trinity="draw.save" @click="saveTo(false)">{{ t('draw.save') }}</button>
        <button class="btn" type="button" :disabled="!st.shapes.length" data-trinity="draw.copy" @click="copyImage">{{ t('draw.copy') }}</button>
        <button class="link" type="button" @click="toSettings">{{ t('draw.save.defaults') }}</button>
        <!-- the message, and below it (never beside it) what you can do: Ersetzen -->
        <div v-if="out.msg" class="ue-drwmsg">
          <p v-if="out.bad" class="err" role="alert"><b>{{ out.msg }}</b> <span v-if="!out.replace">{{ t('ue.draw.err.do') }}</span></p>
          <p v-else class="hintline" role="status">{{ out.msg }}</p>
          <button v-if="out.replace" class="btn" type="button" @click="saveTo(true)">{{ t('draw.save.replace') }}</button>
        </div>
      </div>
      <div class="drw-foot">
        <ConfirmRow v-if="leaving" class="ue-drwask" :question="t('ue.draw.ask')" :yes="t('ue.draw.drop')" :no="t('ue.draw.stay')" @yes="$emit('close')" @no="leaving = false" />
        <template v-else>
          <small class="hintline">{{ t('draw.hint') }}</small>
          <span class="drw-sp"></span>
          <button class="btn" type="button" @click="requestClose">{{ t('draw.cancel') }}</button>
          <button class="btn primary" type="button" :disabled="!st.shapes.length" @click="give">{{ t('draw.give') }}</button>
        </template>
      </div>
    </div>
  </div>`,
};
