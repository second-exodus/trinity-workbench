import { reactive, computed, ref, watch, nextTick, onMounted, onBeforeUnmount, toRaw } from 'vue';
import { t } from '../core/i18n.js';
import { api } from '../core/api.js';
import { onLive, onVerlauf } from '../core/live.js';
import { openPlace } from '../core/areas.js';
import { Icon } from './Icon.js';

/**
 * Das Brett eines Bereichs (Thema B, Schritt 3; engine/lib/areas.js board/saveBoard/arrange; design
 * entwicklung/design/bereiche.html): how the area's puzzles work together, as an overview. Cards are puzzles (frame
 * green = on, dashed grey = off), triggers and results; lines say löst aus, startet, ergibt, nutzt, folgt. Lines,
 * notes and pen strokes are drawing: they change no puzzle. A card's small window holds the puzzle's own switch.
 * Left the palette: building blocks (the hook events, a result), then every puzzle of the brain by kind.
 * Saved to board.json a moment after each change (committed by the route like every page).
 * Basis too has this board (areas/basis/board.json), empty until something is put on it. − 100 % + bottom right zooms
 * like the agents' graph (a click on the number shows everything); the page opens with everything in view.
 * Like the drawing board (DrawBoard.js): an eraser (drag over cards, lines, notes and strokes), „Vom Brett nehmen“ in the
 * bar for whatever is selected (Entf too), undo / redo (Strg+Z, Strg+Y, Strg+Umschalt+Z), the pen's colour and width
 * (a selected stroke takes them too), strokes move with Auswählen, „Zeichnung leeren“; keys H V N P E for the tools.
 * A stroke is its path (old boards) or { d, c, w }: c a look colour token (wire-1 … wire-5, '' the standard), w 2 or 4.
 * The same look as the other boards: the tools as the drawing board's symbols (draw-hand, draw-link, …), the bin for
 * the selection, the agent board's dot grid, its labels in the middle of a line and its small window on a line
 * (relation, Umdrehen, bin). A note moves when dragged anywhere; a click without moving writes into it.
 * Several at once: with the hand a frame on empty space (or Strg+A) selects every card, note and stroke it touches;
 * dragging one of them moves all, the bin or Entf takes all away (one undo step). Handwriting is many strokes.
 */
const W = 200, H = 54;
const KINDS = ['hooks', 'agents', 'workflows', 'skills', 'rules', 'conventions', 'mcp'];
const RELS = ['loest-aus', 'startet', 'ergibt', 'nutzt', 'folgt'];
const DASH = { 'loest-aus': '', startet: '', ergibt: '', nutzt: '5 4', folgt: '1.5 4' };
const PUZZLE = k => KINDS.includes(k);
const TOOLS = [['sel', 'h', 'draw-hand'], ['con', 'v', 'draw-link'], ['note', 'n', 'card'], ['pen', 'p', 'draw-pen'], ['erase', 'e', 'draw-eraser']];
const COLORS = ['', 'wire-1', 'wire-2', 'wire-3', 'wire-4', 'wire-5'];
const WIDTHS = [2, 4];
const inkD = s => (typeof s === 'string' ? s : s.d);
const inkStyle = s => (typeof s === 'string' ? null : { ...(s.c ? { stroke: 'var(--' + s.c + ')' } : {}), ...(s.w && s.w !== 2 ? { strokeWidth: s.w } : {}) });
const inkOf = (d, c, w) => (!c && w === 2 ? d : { d, c, w });
// a stroke moved: its numbers come in x y pairs after M / L
const shiftD = (d, dx, dy) => { let i = 0; return d.replace(/-?\d+(\.\d+)?/g, v => String(Math.round(+v + (i++ % 2 ? dy : dx)))); };

export default {
  props: { area: { type: Object, required: true }, all: { type: Array, default: () => [] }, events: { type: Array, default: () => [] }, compact: Boolean },
  components: { Icon },
  emits: ['switch', 'open-kind', 'changed'],
  setup(props, { emit }) {
    const st = reactive({ b: clone(props.area.board), tool: 'sel', rel: 'nutzt', sel: '', src: '', pop: '', q: '', pal: !props.compact, saving: false, err: '', ink: '', z: 1, color: '', width: 2, past: [], future: [], group: [], box: null });
    const liveOn = ref(false), liveData = ref({ on: true, sessions: [], puzzles: [] }), liveError = ref(false), now = ref(Date.now());
    try { liveOn.value = localStorage.getItem('trinity-area-live') === 'true'; } catch { /* browser preference only */ }
    let request = 0, clock = null, disposed = false;
    async function refreshLive() {
      if (!liveOn.value || document.hidden || disposed) return;
      const token = ++request;
      try {
        const data = await api.verlaufActive();
        if (token === request && !disposed) { liveData.value = data; liveError.value = false; now.value = Date.now(); }
      } catch { if (token === request && !disposed) { liveData.value = { on: true, sessions: [], puzzles: [] }; liveError.value = true; } }
    }
    function visible() {
      clearInterval(clock); clock = null;
      if (liveOn.value && !document.hidden) {
        now.value = Date.now(); refreshLive();
        clock = setInterval(() => { now.value = Date.now(); }, 1000); // local expiry only, no polling
      }
    }
    watch(liveOn, value => {
      try { localStorage.setItem('trinity-area-live', String(value)); } catch { /* browser preference only */ }
      request++; visible();
    });
    onMounted(() => { document.addEventListener('visibilitychange', visible); visible(); });
    onBeforeUnmount(() => { disposed = true; request++; clearInterval(clock); document.removeEventListener('visibilitychange', visible); });
    onLive(refreshLive); onVerlauf(refreshLive);
    const active = computed(() => liveOn.value && liveData.value.on ? liveData.value.puzzles.filter(p => p.until > now.value) : []);
    const livePuzzle = n => !!n && PUZZLE(n.kind) && n.exists !== false && active.value.some(p => p.ref === n.ref);
    const liveTrigger = (a, b, rel) => rel === 'loest-aus' && a.kind === 'trigger' && b.kind === 'hooks' && livePuzzle(b);
    const liveNode = n => !!n && (livePuzzle(n) || (n.kind === 'trigger' && st.b.edges.some(e => e.from === n.id && liveTrigger(n, st.b.nodes.find(b => b.id === e.to) || {}, e.rel))));
    const liveLine = (a, b, rel) => liveTrigger(a, b, rel) || livePuzzle(a) && livePuzzle(b) && active.value.some(p => p.ref === a.ref && active.value.some(q => q.ref === b.ref && p.session === q.session && (p.agent === q.agent || p.agent === q.parent || q.agent === p.parent)));
    const liveText = computed(() => {
      if (liveError.value) return t('ar.b.liveError');
      const sessions = liveData.value.sessions.filter(s => s.expires > now.value);
      if (!sessions.length) return t('ar.b.liveNone');
      const from = sessions.map(s => s.from).sort()[0];
      const n = new Set(st.b.nodes.filter(livePuzzle).map(n => n.ref)).size;
      return t(n === 1 ? 'ar.b.liveStatus.one' : 'ar.b.liveStatus.n', { time: new Date(from).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }), n });
    });
    const svg = ref(null), canvas = ref(null), popEl = ref(null);
    function clone(b) { return JSON.parse(JSON.stringify(b || { nodes: [], edges: [], notes: [], ink: [] })); }
    // the server's board comes in (after saving, after a restart): never over changes that are not saved yet
    let dirty = false;
    watch(() => props.area.board, b => { if (!drag && !timer && !dirty) st.b = clone(b); });

    // ── saving: a moment after the last change ──
    let timer = null;
    function changed() {
      dirty = true;
      clearTimeout(timer);
      timer = setTimeout(async () => {
        timer = null; st.saving = true; st.err = '';
        const plain = plainBoard();
        let ok = false;
        try { const r = await api.areaBoard(props.area.id, plain); ok = !!r.ok; } catch { /* server away (restarting) or the request failed */ }
        st.saving = false;
        if (ok) { tries = 0; if (!timer) dirty = false; return; }
        // not saved: the board keeps it and tries again by itself (a restarting server is back after a few seconds)
        st.err = t('ar.b.err');
        if (tries < 6 && !disposed) { tries++; clearTimeout(again); again = setTimeout(() => { if (!timer && !disposed) changed(); }, 2000 * tries); }
      }, 700);
    }
    let tries = 0, again = null;
    function saveNow() { tries = 0; clearTimeout(again); changed(); }
    onBeforeUnmount(() => clearTimeout(again));
    const plainBoard = () => ({ nodes: st.b.nodes.map(({ id, kind, ref, when, text, x, y }) => ({ id, kind, ref, when, text, x, y })), edges: st.b.edges, notes: st.b.notes, ink: st.b.ink });
    // leaving the page (reload, closing the tab) before the moment is over: the last change still goes (keepalive)
    function flush() {
      if (!timer) return;
      clearTimeout(timer); timer = null;
      try { fetch('/api/areas/board', { method: 'POST', keepalive: true, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id: props.area.id, board: plainBoard() }) }); } catch { /* best effort */ }
    }
    onMounted(() => addEventListener('pagehide', flush));
    onBeforeUnmount(() => { removeEventListener('pagehide', flush); if (timer) { clearTimeout(timer); timer = null; changed(); } });

    // ── undo / redo: the board before each change ──
    const snap = () => JSON.stringify(st.b);
    function keep() { st.past.push(snap()); if (st.past.length > 100) st.past.shift(); st.future = []; }
    function undo() { st.group = []; if (!st.past.length) return; st.future.push(snap()); st.b = JSON.parse(st.past.pop()); st.sel = ''; st.pop = ''; st.src = ''; changed(); }
    function redo() { st.group = []; if (!st.future.length) return; st.past.push(snap()); st.b = JSON.parse(st.future.pop()); st.sel = ''; st.pop = ''; st.src = ''; changed(); }

    const node = id => st.b.nodes.find(n => n.id === id) || null;
    const nameOf = n => (n.kind === 'result' ? (n.label === 'stop' || n.text === 'stop' ? t('ar.b.stop') : n.text || t('ar.b.result')) : n.label || n.text || n.ref || '');
    const kindLabel = n => (n.kind === 'trigger' ? t('ar.b.trigger') : n.kind === 'result' ? t('ar.b.resultK') : n.kind === 'workflows' ? t('ar.k.workflows') : t('home.nav.' + n.kind));
    const short = s => (s.length > 27 ? s.slice(0, 26) + '…' : s);
    const view = computed(() => {
      let w = 1100, h = 520;
      for (const n of st.b.nodes) { w = Math.max(w, n.x + W + 60); h = Math.max(h, n.y + H + 60); }
      for (const o of st.b.notes) { w = Math.max(w, o.x + 260); h = Math.max(h, o.y + 120); }
      return { w, h };
    });
    // ── zoom: the board's own size times z; the middle of what is seen stays in the middle ──
    const ZMIN = 0.3, ZMAX = 2.5;
    function zoomTo(z) {
      const c = canvas.value, old = st.z;
      z = Math.max(ZMIN, Math.min(ZMAX, Math.round(z * 100) / 100));
      if (!c || z === old) { st.z = z; return; }
      const cx = (c.scrollLeft + c.clientWidth / 2) / old, cy = (c.scrollTop + c.clientHeight / 2) / old;
      st.z = z; st.pop = '';
      nextTick(() => { c.scrollLeft = cx * z - c.clientWidth / 2; c.scrollTop = cy * z - c.clientHeight / 2; });
    }
    const zoomBy = f => zoomTo(st.z * f);
    function fitView() { const c = canvas.value; if (c) zoomTo(Math.min(1, (c.clientWidth - 2) / view.value.w, (c.clientHeight - 2) / view.value.h)); }
    onMounted(() => nextTick(fitView));
    watch(() => props.compact, () => nextTick(fitView));
    function pathOf(e) {
      const a = node(e.from), b = node(e.to);
      if (!a || !b) return null;
      let x1 = a.x + W, y1 = a.y + H / 2, x2 = b.x, y2 = b.y + H / 2, d;
      if (b.x < a.x + W - 10) { x1 = a.x + W / 2; y1 = a.y + H; x2 = b.x + W / 2; y2 = b.y; d = `M${x1},${y1} C${x1},${y1 + 30} ${x2},${y2 - 30} ${x2},${y2}`; }
      else { const mx = (x1 + x2) / 2; d = `M${x1},${y1} C${mx},${y1} ${mx},${y2} ${x2},${y2}`; }
      const key = e.from + '>' + e.to;
      return { key, d, mx: (x1 + x2) / 2, my: (y1 + y2) / 2 - 6, rel: e.rel, live: liveLine(a, b, e.rel), hot: st.sel === key || st.sel === e.from || st.sel === e.to,
        off: (PUZZLE(a.kind) && !a.on) || (PUZZLE(b.kind) && !b.on), dash: DASH[e.rel] };
    }
    const lines = computed(() => st.b.edges.map(pathOf).filter(Boolean));

    // ── the palette ──
    const onBoard = (kind, ref) => st.b.nodes.some(n => (ref ? n.ref === ref : false));
    const palette = computed(() => {
      const q = st.q.trim().toLowerCase(), hit = s => !q || s.toLowerCase().includes(q);
      const groups = [{ key: 'bau', title: t('ar.b.blocks'), items: [...props.events.map(e => ({ kind: 'trigger', when: e.id, name: e.label, on: st.b.nodes.some(n => n.kind === 'trigger' && n.when === e.id) })), { kind: 'result', name: t('ar.b.newResult'), on: false }].filter(x => hit(x.name)) }];
      for (const k of KINDS) groups.push({ key: k, title: k === 'workflows' ? t('ar.k.workflows') : t('home.nav.' + k), items: props.all.filter(p => p.kind === k && hit(p.name + ' ' + p.id)).map(p => ({ kind: k, ref: k + '/' + p.id, name: p.name, on: onBoard(k, k + '/' + p.id) })) });
      return groups.filter(g => g.items.length);
    });
    let seq = Date.now() % 100000;
    const newId = p => { let i; do { i = p + (seq++).toString(36); } while (node(i) || st.b.notes.some(o => o.id === i)); return i; };
    function add(item, x, y) {
      if (item.ref && onBoard(item.kind, item.ref)) { st.sel = st.b.nodes.find(n => n.ref === item.ref).id; return; }
      const p = item.ref ? props.all.find(a => item.ref === a.kind + '/' + a.id) : null;
      const n = { id: newId('n'), kind: item.kind, x: Math.round(x), y: Math.round(y), ...(item.ref ? { ref: item.ref, label: item.name, exists: true, on: p ? p.on : true, sw: !!(p && p.sw) } : {}),
        ...(item.kind === 'trigger' ? { when: item.when, label: item.name } : {}), ...(item.kind === 'result' ? { text: '' } : {}) };
      keep(); st.b.nodes.push(n); st.sel = n.id; if (item.kind === 'result') st.pop = n.id;
      changed();
    }
    // a puzzle picked from the list goes to the first free place, row by row from the top left — never onto another card
    function addFree(item) {
      const taken = [...st.b.nodes.map(n => [n.x, n.y, W, H]), ...st.b.notes.map(o => [o.x, o.y, 230, 92])];
      const clear = (x, y) => taken.every(([a, b, w, h]) => x + W + 16 <= a || a + w + 16 <= x || y + H + 16 <= b || b + h + 16 <= y);
      const cols = Math.max(1, Math.floor((view.value.w - 40) / (W + 24)));
      for (let i = 0; i < 400; i++) {
        const x = 40 + (i % cols) * (W + 24), y = 40 + Math.floor(i / cols) * (H + 30);
        if (clear(x, y)) return add(item, x, y);
      }
      add(item, 40, 40 + (Math.ceil(taken.length / cols) + 1) * (H + 30));
    }

    // ── several selected: what a frame touches ──
    const grouped = computed(() => new Set(st.group));
    function boxOfInk(s) {
      const c = (inkD(s).match(/-?\d+(\.\d+)?/g) || []).map(Number);
      let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
      for (let i = 0; i + 1 < c.length; i += 2) { x0 = Math.min(x0, c[i]); x1 = Math.max(x1, c[i]); y0 = Math.min(y0, c[i + 1]); y1 = Math.max(y1, c[i + 1]); }
      return [x0, y0, x1, y1];
    }
    function inFrame(b) {
      const all = [...st.b.nodes.map(n => [n.id, [n.x, n.y, n.x + W, n.y + H]]), ...st.b.notes.map(o => [o.id, [o.x, o.y, o.x + 230, o.y + 92]]), ...st.b.ink.map((s, i) => ['ink' + i, boxOfInk(s)])];
      return all.filter(([, r]) => r[0] <= b[2] && r[2] >= b[0] && r[1] <= b[3] && r[3] >= b[1]).map(([k]) => k);
    }
    function selectAll() { st.group = inFrame([-1e9, -1e9, 1e9, 1e9]); st.sel = ''; st.pop = ''; }
    // everything in the group as it is now, to move it from there
    function groupFrom() {
      return st.group.map(k => k.startsWith('ink') ? { k, d: inkD(st.b.ink[+k.slice(3)]) } : { k, o: node(k) || st.b.notes.find(x => x.id === k) }).filter(x => x.d || x.o).map(x => (x.o ? { ...x, x: x.o.x, y: x.o.y } : x));
    }

    // ── pointer: move, connect, note, pen ──
    function pt(ev) { const s = svg.value, p = s.createSVGPoint(); p.x = ev.clientX; p.y = ev.clientY; return p.matrixTransform(s.getScreenCTM().inverse()); }
    let drag = null;
    function down(ev) {
      const g = ev.target.closest('[data-n],[data-note],[data-e],[data-ink]');
      const p = pt(ev);
      // the keys (Entf, Strg+Z, the tools) belong to the board after a click on it
      if (!ev.target.closest('[data-nt]') && !(st.tool === 'note' && !g) && canvas.value) canvas.value.focus({ preventScroll: true });
      if (st.tool === 'pen') { drag = { pen: true, last: [Math.round(p.x), Math.round(p.y)] }; st.ink = `M ${Math.round(p.x)} ${Math.round(p.y)}`; return; }
      if (st.tool === 'erase') { drag = { erase: true, kept: false }; st.sel = ''; st.pop = ''; eraseAt(ev); ev.preventDefault(); return; }
      if (st.tool === 'note' && !g) { ev.preventDefault(); const o = { id: newId('m'), x: Math.round(p.x), y: Math.round(p.y), text: '' }; keep(); st.b.notes.push(o); st.sel = o.id; st.tool = 'sel'; changed(); nextTick(() => { const el = canvas.value.querySelector(`[data-nt="${o.id}"]`); if (el) el.focus(); }); return; }
      if (!g) {
        st.sel = ''; st.pop = ''; st.src = ''; st.group = [];
        if (st.tool === 'sel') { drag = { box: true, x: p.x, y: p.y }; st.box = { x: p.x, y: p.y, w: 0, h: 0 }; ev.preventDefault(); }
        return;
      }
      // a piece of the group: the whole group moves
      const gk = g.dataset.n || g.dataset.note || (g.dataset.ink !== undefined ? 'ink' + g.dataset.ink : '');
      if (st.tool === 'sel' && gk && grouped.value.has(gk) && !(ev.target.closest('[data-nt]') && document.activeElement === ev.target.closest('[data-nt]'))) {
        drag = { group: groupFrom(), x: p.x, y: p.y, moved: false }; ev.preventDefault(); return;
      }
      st.group = [];
      if (g.dataset.e) { st.sel = g.dataset.e; st.pop = g.dataset.e; return; }
      if (g.dataset.ink) {
        const i = +g.dataset.ink; st.sel = 'ink' + i; st.pop = '';
        if (st.tool === 'sel') { drag = { ink: i, d: inkD(st.b.ink[i]), x: p.x, y: p.y, moved: false }; ev.preventDefault(); }
        return;
      }
      if (st.tool === 'con' && g.dataset.n) {
        if (!st.src) { st.src = g.dataset.n; return; }
        if (st.src !== g.dataset.n && !st.b.edges.some(e => e.from === st.src && e.to === g.dataset.n)) { keep(); st.b.edges.push({ from: st.src, to: g.dataset.n, rel: st.rel }); st.sel = st.src + '>' + g.dataset.n; changed(); }
        st.src = ''; return;
      }
      const nt = ev.target.closest('[data-nt]');
      if (nt && document.activeElement === nt) { st.sel = g.dataset.note; st.pop = ''; return; }   // already writing: the caret moves
      const o = g.dataset.n ? node(g.dataset.n) : st.b.notes.find(x => x.id === g.dataset.note);
      if (!o) return;
      drag = { o, dx: p.x - o.x, dy: p.y - o.y, moved: false, n: !!g.dataset.n, text: g.dataset.note ? g.querySelector('[data-nt]') : null };
      st.sel = o.id;
      ev.preventDefault();
    }
    function move(ev) {
      if (!drag) return;
      const p = pt(ev);
      if (drag.pen) {   // a point only every 2 px: the same line, a fraction of the size
        const x = Math.round(p.x), y = Math.round(p.y);
        if (drag.last && Math.abs(x - drag.last[0]) + Math.abs(y - drag.last[1]) < 2) return;
        drag.last = [x, y]; st.ink += ` L ${x} ${y}`;
        if (st.ink.length > 19000) { up(); drag = { pen: true, last: [x, y] }; st.ink = `M ${x} ${y}`; }   // the server keeps a stroke up to 20000 characters: a long one goes on as a new stroke
        return;
      }
      if (drag.erase) { eraseAt(ev); return; }
      if (drag.box) { st.box = { x: Math.min(drag.x, p.x), y: Math.min(drag.y, p.y), w: Math.abs(p.x - drag.x), h: Math.abs(p.y - drag.y) }; return; }
      if (drag.group) {
        const dx = Math.round(p.x - drag.x), dy = Math.round(p.y - drag.y);
        if (!drag.moved && Math.abs(dx) + Math.abs(dy) <= 2) return;
        if (!drag.moved) { keep(); drag.moved = true; st.pop = ''; }
        for (const it of drag.group) {
          if (it.o) { it.o.x = Math.max(0, it.x + dx); it.o.y = Math.max(0, it.y + dy); continue; }
          const i = +it.k.slice(3), s = st.b.ink[i], d = shiftD(it.d, dx, dy);
          st.b.ink[i] = typeof s === 'string' ? d : { ...s, d };
        }
        return;
      }
      if (drag.ink !== undefined) {
        const dx = Math.round(p.x - drag.x), dy = Math.round(p.y - drag.y);
        if (!drag.moved && Math.abs(dx) + Math.abs(dy) <= 2) return;
        if (!drag.moved) { keep(); drag.moved = true; }
        const s = st.b.ink[drag.ink], d = shiftD(drag.d, dx, dy);
        st.b.ink[drag.ink] = typeof s === 'string' ? d : { ...s, d };
        return;
      }
      const x = Math.round(p.x - drag.dx), y = Math.round(p.y - drag.dy);
      if (!drag.moved && Math.abs(x - drag.o.x) + Math.abs(y - drag.o.y) > 2) { keep(); drag.moved = true; }
      drag.o.x = Math.max(0, x); drag.o.y = Math.max(0, y);
      if (drag.moved) st.pop = '';
    }
    function up(ev) {
      if (!drag) return;
      if (drag.box && ev && svg.value) move(ev);   // the frame up to where the button was let go
      if (drag.pen) { if (st.ink.includes(' L ')) { keep(); st.b.ink.push(inkOf(st.ink, st.color, st.width)); changed(); } st.ink = ''; }
      else if (drag.erase) { /* each erased piece saved already */ }
      else if (drag.box) {
        const b = st.box; st.box = null;
        const hit = b && b.w + b.h > 6 ? inFrame([b.x, b.y, b.x + b.w, b.y + b.h]) : [];
        if (hit.length === 1) st.sel = hit[0]; else st.group = hit;
      }
      else if (drag.moved) changed();
      else if (drag.ink !== undefined) { /* a click selects the stroke */ }
      else if (drag.text) {   // a click on a note without moving: write, the caret at the end
        const el = drag.text; el.focus();
        try { const r = document.createRange(); r.selectNodeContents(el); r.collapse(false); const sel = getSelection(); sel.removeAllRanges(); sel.addRange(r); } catch { /* caret only */ }
      }
      else if (drag.n) { st.pop = st.pop === drag.o.id ? '' : drag.o.id; nextTick(place); }
      drag = null;
    }
    function remove(sel) {
      if (!sel && !st.group.length) return;
      keep();
      if (sel) cut(sel);
      else {   // the group: strokes from the last, so the numbers of the others stay right
        const ink = st.group.filter(k => k.startsWith('ink')).map(k => +k.slice(3)).sort((a, b) => b - a);
        for (const k of st.group) if (!k.startsWith('ink')) cut(k);
        for (const i of ink) st.b.ink.splice(i, 1);
      }
      st.sel = ''; st.pop = ''; st.group = []; changed();
      if (canvas.value) canvas.value.focus({ preventScroll: true });   // the button is gone: Strg+Z still reaches the board
    }
    function cut(sel) {
      if (sel.includes('>')) st.b.edges = st.b.edges.filter(e => e.from + '>' + e.to !== sel);
      else if (sel.startsWith('ink')) st.b.ink.splice(+sel.slice(3), 1);
      else { st.b.nodes = st.b.nodes.filter(n => n.id !== sel); st.b.notes = st.b.notes.filter(n => n.id !== sel); st.b.edges = st.b.edges.filter(e => e.from !== sel && e.to !== sel); }
    }
    // the eraser: whatever is under the pointer goes (a card with its lines); one undo step per stroke
    function eraseAt(ev) {
      const el = document.elementFromPoint(ev.clientX, ev.clientY), g = el && svg.value && svg.value.contains(el) ? el.closest('[data-n],[data-note],[data-e],[data-ink]') : null;
      if (!g) return;
      if (!drag.kept) { keep(); drag.kept = true; }
      cut(g.dataset.n || g.dataset.note || g.dataset.e || 'ink' + g.dataset.ink);
      changed();
    }
    function clearInk() { if (!st.b.ink.length) return; keep(); st.b.ink = []; if (st.sel.startsWith('ink')) st.sel = ''; changed(); }
    // a colour or width: for the pen, and for the selected stroke
    const selInk = computed(() => (st.sel.startsWith('ink') ? st.b.ink[+st.sel.slice(3)] : undefined));
    function setColor(c) {
      st.color = c;
      const s = selInk.value; if (s === undefined) return;
      const w = typeof s === 'string' ? 2 : s.w || 2; keep(); st.b.ink[+st.sel.slice(3)] = inkOf(inkD(s), c, w); changed();
    }
    function setWidth(w) {
      st.width = w;
      const s = selInk.value; if (s === undefined) return;
      const c = typeof s === 'string' ? '' : s.c || ''; keep(); st.b.ink[+st.sel.slice(3)] = inkOf(inkD(s), c, w); changed();
    }
    const inkColor = computed(() => { const s = selInk.value; return s === undefined ? st.color : typeof s === 'string' ? '' : s.c || ''; });
    const inkWidth = computed(() => { const s = selInk.value; return s === undefined ? st.width : typeof s === 'string' ? 2 : s.w || 2; });
    function setTool(x) { st.tool = x; st.src = ''; st.pop = ''; if (x !== 'sel') { st.sel = ''; st.group = []; } }
    function key(ev) {
      if (ev.target.isContentEditable || /INPUT|TEXTAREA|SELECT/.test(ev.target.tagName)) return;
      if (!canvas.value || !canvas.value.closest('.abr').contains(document.activeElement) && document.activeElement !== document.body) return;
      if (ev.key === 'Escape') { st.pop = ''; st.src = ''; st.group = []; }
      if ((ev.key === 'Delete' || ev.key === 'Backspace') && (st.sel || st.group.length)) { ev.preventDefault(); remove(st.sel); return; }
      const k = ev.key.toLowerCase();
      if ((ev.ctrlKey || ev.metaKey) && k === 'a' && canvas.value.closest('.abr').contains(document.activeElement)) { ev.preventDefault(); setTool('sel'); selectAll(); return; }
      if ((ev.ctrlKey || ev.metaKey) && k === 'z') { ev.preventDefault(); ev.shiftKey ? redo() : undo(); return; }
      if ((ev.ctrlKey || ev.metaKey) && k === 'y') { ev.preventDefault(); redo(); return; }
      // the tool keys only while the board has the focus (not anywhere on the page)
      if (ev.ctrlKey || ev.metaKey || ev.altKey || !canvas.value.closest('.abr').contains(document.activeElement)) return;
      const tool = TOOLS.find(x => x[1] === k);
      if (tool) { ev.preventDefault(); setTool(tool[0]); }
    }
    onMounted(() => { addEventListener('keydown', key); addEventListener('pointermove', move); addEventListener('pointerup', up); });
    onBeforeUnmount(() => { removeEventListener('keydown', key); removeEventListener('pointermove', move); removeEventListener('pointerup', up); });
    // a note saves while it is written (leaving the page loses nothing); the whole writing is one undo step
    let noteBefore = null, noteWas = '';
    function noteFocus(o) { noteBefore = snap(); noteWas = o.text; }
    function noteInput(o, ev) { toRaw(o).text = ev.target.textContent.slice(0, 500); changed(); }   // raw: no new render while the caret is in it
    function noteText(o, ev) {
      const v = ev.target.textContent.slice(0, 500);
      if (v !== noteWas && noteBefore) { st.past.push(noteBefore); if (st.past.length > 100) st.past.shift(); st.future = []; }
      noteBefore = null; o.text = v; changed();
    }
    function drop(ev) {
      const v = (ev.dataTransfer.getData('text/plain') || '');
      let item; try { item = JSON.parse(v); } catch { return; }
      const p = pt(ev); add(item, p.x - W / 2, p.y - H / 2);
    }
    const dragItem = (ev, item) => ev.dataTransfer.setData('text/plain', JSON.stringify(item));

    // ── the small window of a card ──
    const pop = computed(() => node(st.pop));
    const popEdge = computed(() => (st.pop.includes('>') ? st.b.edges.find(e => e.from + '>' + e.to === st.pop) || null : null));
    const selEdge = computed(() => (st.sel.includes('>') ? st.b.edges.find(e => e.from + '>' + e.to === st.sel) || null : null));
    // a relation: for the next line, and for the selected one (as in the agent board)
    function setRel(r) {
      st.rel = r;
      const e = selEdge.value; if (!e || e.rel === r) return;
      keep(); e.rel = r; changed();
    }
    function reverse() {
      const e = selEdge.value; if (!e || st.b.edges.some(x => x.from === e.to && x.to === e.from)) return;
      keep(); [e.from, e.to] = [e.to, e.from]; st.sel = st.pop = e.from + '>' + e.to; changed();
    }
    const lblW = rel => Math.round(t('ar.rel.' + rel).length * 6.2 + 20);
    const linesOf = n => st.b.edges.filter(e => e.from === n.id || e.to === n.id).length;
    function place() {
      const el = popEl.value, l = popEdge.value && lines.value.find(x => x.key === st.pop);
      const n = pop.value || (l ? { x: l.mx - 40, y: l.my - H + 18 } : null);
      if (!el || !n || !svg.value) return;
      const m = svg.value.getScreenCTM(), r = canvas.value.getBoundingClientRect();
      // in the canvas's own coordinates (it scrolls): where the card (or the line's middle) is, plus how far the canvas is scrolled
      const c = canvas.value, sx = c.scrollLeft, sy = c.scrollTop;
      let x = n.x * m.a + m.e - r.left + sx, y = (n.y + H) * m.d + m.f - r.top + sy + 8;
      x = Math.max(sx + 8, Math.min(x, sx + r.width - el.offsetWidth - 8));
      if (y + el.offsetHeight > sy + r.height - 8) y = n.y * m.d + m.f - r.top + sy - el.offsetHeight - 8;
      el.style.left = x + 'px'; el.style.top = Math.max(sy + 8, y) + 'px';
    }
    watch(() => st.pop, () => nextTick(place));
    const flip = n => emit('switch', { kind: n.kind, id: String(n.ref).split('/').pop(), on: n.on });
    function resultText(n, v) { v = String(v).slice(0, 120); if (v === n.text) return; keep(); n.text = v; changed(); }
    async function arrange() {
      st.saving = true; st.err = '';
      const before = snap();
      try { const r = await api.areaArrange(props.area.id); if (r.ok && r.board) { st.past.push(before); st.future = []; st.b = clone(r.board); } else st.err = t('ar.b.err'); } catch { st.err = t('ar.b.err'); }
      st.saving = false; emit('changed');
    }
    const hint = computed(() => {
      if (st.tool === 'con') return st.src ? t('ar.b.h.con2', { rel: t('ar.rel.' + st.rel) }) : t('ar.b.h.con1');
      if (st.tool === 'note') return t('ar.b.h.note');
      if (st.tool === 'pen') return t('ar.b.h.pen');
      if (st.tool === 'erase') return t('ar.b.h.erase');
      if (st.group.length) return t('ar.b.h.group', { n: st.group.length });
      if (st.sel && st.sel.includes('>')) return t('ar.b.h.line');
      if (st.sel && st.sel.startsWith('ink')) return t('ar.b.h.ink');
      return st.b.nodes.length ? t('ar.b.h.sel') : t('ar.b.h.empty');
    });

    const colorLabel = (c, i) => (c ? t('draw.color.n', { n: i }) : t('draw.color.text'));
    return { saveNow, grouped, popEdge, selEdge, setRel, reverse, lblW, zoomBy, fitView, TOOLS, COLORS, WIDTHS, inkD, inkStyle, undo, redo, clearInk, setColor, setWidth, inkColor, inkWidth, selInk, setTool, colorLabel, t, st, liveOn, liveData, liveText, liveNode, openPlace, svg, canvas, popEl, W, H, RELS, view, lines, palette, nameOf, kindLabel, short, add, addFree, down, drop, dragItem, noteText, noteFocus, noteInput, remove, pop, linesOf, flip, resultText, arrange, hint, PUZZLE };
  },
  template: `
  <div class="abr" :class="{ 'abr-compact': compact }" tabindex="-1">
    <div class="drw-bar abr-bar">
      <button type="button" class="btn" :aria-pressed="String(st.pal)" @click="st.pal = !st.pal">{{ t('ar.b.puzzles') }}</button>
      <span class="drw-tools" role="toolbar" :aria-label="t('ar.b.tool')">
        <button v-for="x in TOOLS" :key="x[0]" class="aic-icon" :class="{ on: st.tool === x[0] }" type="button" :aria-pressed="String(st.tool === x[0])" :title="t('ar.b.t.' + x[0]) + ' (' + x[1].toUpperCase() + ')'" :aria-label="t('ar.b.t.' + x[0])" @click="setTool(x[0])"><Icon :name="x[2]" /></button>
      </span>
      <span class="drw-colors" role="radiogroup" :aria-label="t('draw.color')"><button v-for="(c, i) in COLORS" :key="c || 'std'" class="drw-dot" type="button" role="radio" :aria-checked="String(inkColor === c)" :aria-label="colorLabel(c, i)" :title="colorLabel(c, i)" :style="{ '--dot': 'var(--' + (c || 'text-2') + ')' }" @click="setColor(c)"></button></span>
      <span class="seg drw-w"><button v-for="n in WIDTHS" :key="n" type="button" :aria-pressed="String(inkWidth === n)" :aria-label="t('draw.width.' + n)" :title="t('draw.width.' + n)" @click="setWidth(n)"><i :style="{ height: n + 'px' }"></i></button></span>
      <button type="button" class="aic-icon" :disabled="!st.sel && !st.group.length" :title="t('ar.b.takeOff') + ' (Entf)'" :aria-label="t('ar.b.takeOff')" @click="remove(st.sel)"><Icon name="delete" /></button>
      <span class="abr-sp"></span>
      <button type="button" class="link" :disabled="!st.past.length" :title="t('draw.undo') + ' (Strg+Z)'" @click="undo">{{ t('draw.undo') }}</button>
      <button type="button" class="link" :disabled="!st.future.length" :title="t('draw.redo') + ' (Strg+Y)'" @click="redo">{{ t('draw.redo') }}</button>
      <button type="button" class="link" :disabled="!st.b.ink.length" :title="t('ar.b.clearInk')" @click="clearInk">{{ t('draw.clear') }}</button>
    </div>
    <div class="ag-tools abr-tools">
      <div class="seg ag-rels abr-rel" role="radiogroup" :aria-label="t('ar.b.rel')"><button v-for="r in RELS" :key="r" type="button" role="radio" :aria-checked="String((selEdge ? selEdge.rel : st.rel) === r)" @click="setRel(r)"><i class="abr-ri" :class="'r-' + r"></i>{{ t('ar.rel.' + r) }}</button></div>
      <span class="abr-sp"></span>
      <span class="abr-legend"><i class="on"></i>{{ t('ar.st.an') }} <i class="off"></i>{{ t('ar.st.aus') }}</span>
      <span v-if="st.saving" class="hintline">{{ t('ar.b.saving') }}</span><span v-else-if="st.err" class="err">{{ st.err }} <button type="button" class="link" @click="saveNow">{{ t('ui.retry') }}</button></span>
      <button type="button" class="btn" @click="arrange">{{ t('ar.b.arrange') }}</button>
      <button type="button" class="btn" :aria-pressed="String(liveOn)" @click="liveOn = !liveOn">{{ t('ar.b.live') }}</button>
    </div>
    <p v-if="liveOn" class="hintline abr-side" role="status"><template v-if="!liveData.on">{{ t('lv.off') }} <button type="button" class="link" @click="openPlace('live')">{{ t('ar.b.liveSettings') }}</button></template><template v-else>{{ liveText }}</template></p>
    <div class="abr-work" :class="{ shut: !st.pal }">
      <aside v-if="st.pal" class="abr-pal">
        <label class="search abr-ps"><input v-model="st.q" type="search" :placeholder="t('ar.pick.ph')" :aria-label="t('ar.pick.ph')"></label>
        <div class="abr-pl">
          <div v-for="g in palette" :key="g.key" class="abr-pg"><h5>{{ g.title }}<span>{{ g.items.length }}</span></h5>
            <button v-for="it in g.items" :key="(it.ref || it.when || it.kind) + it.name" type="button" class="abr-pi" :class="{ on: it.on }" draggable="true" :title="it.on ? t('ar.b.onBoard') : t('ar.b.toBoard')" @dragstart="dragItem($event, it)" @click="addFree(it)"><span>{{ it.name }}</span><i v-if="it.on">✓</i></button>
          </div>
          <div class="abr-pg"><h5>{{ t('ar.b.draw') }}</h5><button type="button" class="abr-pi" @click="setTool('note')"><span>{{ t('ar.b.t.note') }}</span></button><button type="button" class="abr-pi" @click="setTool('pen')"><span>{{ t('ar.b.t.pen') }}</span></button><button type="button" class="abr-pi" @click="setTool('erase')"><span>{{ t('ar.b.t.erase') }}</span></button></div>
        </div>
      </aside>
      <div class="abr-stage">
      <div ref="canvas" class="abr-canvas" tabindex="0" :aria-label="t('ar.board')" @dragover.prevent @drop.prevent="drop">
        <svg ref="svg" :viewBox="'0 0 ' + view.w + ' ' + view.h" preserveAspectRatio="xMinYMin meet" :style="{ width: view.w * st.z + 'px', height: view.h * st.z + 'px' }" class="abr-svg" :class="'tool-' + st.tool" @pointerdown="down">
          <defs>
            <marker id="abr-arr" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0,0 L10,5 L0,10 z" class="abr-ah"/></marker>
            <marker id="abr-arrh" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0,0 L10,5 L0,10 z" class="abr-ahh"/></marker>
          </defs>
          <defs><pattern id="abr-dots" width="24" height="24" patternUnits="userSpaceOnUse"><circle class="ag-dot" cx="1" cy="1" r="1"/></pattern></defs>
          <rect class="abr-bg" :width="view.w" :height="view.h" fill="url(#abr-dots)"/>
          <g v-for="(s, i) in st.b.ink" :key="'i' + i"><path class="abr-hand" :class="{ sel: st.sel === 'ink' + i || grouped.has('ink' + i) }" :style="st.sel === 'ink' + i || grouped.has('ink' + i) ? null : inkStyle(s)" :d="inkD(s)"/><path class="abr-ink-hit" :data-ink="i" :d="inkD(s)"/></g>
          <g v-for="l in lines" :key="l.key">
            <path class="abr-hit" :data-e="l.key" :d="l.d"/>
            <path class="abr-l" :class="{ hot: l.hot, off: l.off, 'is-live': l.live }" :d="l.d" :stroke-dasharray="l.dash" :marker-end="(l.hot || l.live) ? 'url(#abr-arrh)' : 'url(#abr-arr)'"/>
            <g class="ag-e-lbl abr-lbl" :class="{ hot: l.hot }" :data-e="l.key" :transform="'translate(' + l.mx + ',' + (l.my + 6) + ')'"><rect :x="-lblW(l.rel) / 2" y="-10" :width="lblW(l.rel)" height="20" rx="10"/><text y="4" text-anchor="middle">{{ t('ar.rel.' + l.rel) }}</text></g>
          </g>
          <g v-for="n in st.b.nodes" :key="n.id" class="abr-n" :class="[PUZZLE(n.kind) ? (n.exists === false ? 'is-gone' : n.on ? 'is-on' : 'is-off') : 'k-flow', { 'is-live': liveNode(n), sel: st.sel === n.id || grouped.has(n.id), src: st.src === n.id }]" :data-n="n.id" :transform="'translate(' + n.x + ',' + n.y + ')'" tabindex="0" role="button" :aria-label="nameOf(n)" @keydown.enter.prevent="st.sel = n.id; st.pop = n.id" @keydown.space.prevent="st.sel = n.id; st.pop = n.id">
            <title v-if="liveNode(n)">{{ t('ar.b.liveRunning') }}</title>
            <rect v-if="n.kind === 'workflows'" class="abr-stack" x="7" y="-7" :width="W" :height="H" rx="10"/>
            <rect :width="W" :height="H" :rx="PUZZLE(n.kind) ? 10 : 27"/>
            <text class="abr-nk" x="14" y="21">{{ kindLabel(n) }}{{ PUZZLE(n.kind) ? '  ·  ' + (n.exists === false ? t('ar.gone.short') : n.on ? t('ar.st.an') : t('ar.st.aus')) : '' }}<tspan v-if="liveNode(n) && PUZZLE(n.kind)" class="abr-live-label">{{ ' · ' + t('ar.b.liveRunning') }}</tspan></text>
            <text class="abr-nn" x="14" y="40">{{ short(nameOf(n)) }}</text>
            <circle v-if="PUZZLE(n.kind) && n.exists !== false && !liveNode(n)" class="abr-dot" :cx="W - 14" cy="16" r="4"/>
          </g>
          <g v-for="o in st.b.notes" :key="o.id" class="abr-note" :class="{ sel: st.sel === o.id || grouped.has(o.id) }" :data-note="o.id" :transform="'translate(' + o.x + ',' + o.y + ')'">
            <rect width="230" height="92" rx="10"/>
            <foreignObject x="10" y="8" width="210" height="80"><div xmlns="http://www.w3.org/1999/xhtml" class="abr-nt" contenteditable="true" :data-nt="o.id" @focus="noteFocus(o)" @input="noteInput(o, $event)" @blur="noteText(o, $event)">{{ o.text }}</div></foreignObject>
          </g>
          <rect v-if="st.box" class="abr-frame" :x="st.box.x" :y="st.box.y" :width="st.box.w" :height="st.box.h" rx="4"/>
          <path v-if="st.ink" class="abr-hand" :style="{ ...(st.color ? { stroke: 'var(--' + st.color + ')' } : {}), strokeWidth: st.width }" :d="st.ink"/>
        </svg>
        <div v-if="pop" ref="popEl" class="ag-pop abr-pop" role="dialog" :aria-label="nameOf(pop)">
          <div class="abr-poph"><span class="abr-popk">{{ kindLabel(pop) }}</span><button type="button" class="icon-btn abr-x" :aria-label="t('ar.b.close')" :title="t('ar.b.close')" @click="st.pop = ''"><Icon name="close" /></button></div>
          <template v-if="PUZZLE(pop.kind)">
            <div class="abr-popt"><b>{{ nameOf(pop) }}</b><span class="ep-ctl"><button v-if="pop.sw" class="sw" type="button" role="switch" :aria-checked="String(pop.on)" :aria-label="nameOf(pop)" @click="flip(pop)"></button></span></div>
            <p class="abr-pops" :class="pop.on ? 'on' : 'off'">{{ pop.exists === false ? t('ar.gone', { ref: pop.ref }) : pop.on ? t('ar.b.isOn') : t('ar.b.isOff') }}{{ pop.sw ? '' : ' · ' + t('ar.noSwitch') }}</p>
            <p class="hintline">{{ t('ar.b.lines', { n: linesOf(pop) }) }}</p>
            <div class="abr-popa"><button type="button" class="link" @click="$emit('open-kind', pop.kind)">{{ t('ar.openIn', { kind: kindLabel(pop) }) }} ›</button><button type="button" class="icon-btn abr-bin" :title="t('ar.b.takeOff')" :aria-label="t('ar.b.takeOff')" @click="remove(pop.id)"><Icon name="delete" /></button></div>
          </template>
          <template v-else>
            <div class="abr-popt"><b v-if="pop.kind === 'trigger'">{{ nameOf(pop) }}</b><input v-else class="inp" :value="pop.text === 'stop' ? t('ar.b.stop') : pop.text" maxlength="120" :placeholder="t('ar.b.resultPh')" :aria-label="t('ar.b.resultPh')" @change="resultText(pop, $event.target.value)"></div>
            <p class="hintline">{{ t('ar.b.lines', { n: linesOf(pop) }) }}</p>
            <div class="abr-popa"><span></span><button type="button" class="icon-btn abr-bin" :title="t('ar.b.takeOff')" :aria-label="t('ar.b.takeOff')" @click="remove(pop.id)"><Icon name="delete" /></button></div>
          </template>
        </div>
        <div v-else-if="popEdge" ref="popEl" class="ag-pop abr-pop" role="dialog" :aria-label="t('ar.b.rel')" @pointerdown.stop>
          <div class="ag-pop-row"><span>{{ t('ar.b.rel') }}</span>
            <div class="ag-chipset" role="radiogroup"><button v-for="r in RELS" :key="r" type="button" role="radio" :aria-checked="String(popEdge.rel === r)" @click="setRel(r)">{{ t('ar.rel.' + r) }}</button></div>
          </div>
          <div class="ag-pop-act">
            <button class="link" type="button" @click="reverse">{{ t('ag.e.reverse') }}</button>
            <span style="flex:1"></span>
            <button type="button" class="icon-btn abr-bin" :title="t('ar.b.takeOff')" :aria-label="t('ar.b.takeOff')" @click="remove(popEdge.from + '>' + popEdge.to)"><Icon name="delete" /></button>
            <button class="link" type="button" @click="st.pop = ''">{{ t('ag.e.close') }}</button>
          </div>
        </div>
      </div>
      <div class="ag-zoom abr-zoom" role="group" :aria-label="t('ag.zoom')">
        <button type="button" :disabled="st.z <= 0.3" :title="t('ag.zoom.out')" :aria-label="t('ag.zoom.out')" @click="zoomBy(1 / 1.2)">−</button>
        <button type="button" class="pct" :title="t('ag.zoom.fit')" @click="fitView">{{ Math.round(st.z * 100) }}%</button>
        <button type="button" :disabled="st.z >= 2.5" :title="t('ag.zoom.in')" :aria-label="t('ag.zoom.in')" @click="zoomBy(1.2)">+</button>
      </div>
      </div>
    </div>
    <p class="hintline abr-side">{{ hint }}</p>
  </div>`,
};
