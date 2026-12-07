import { reactive, ref, computed, watch, onMounted, onUnmounted, nextTick } from 'vue';
import { t } from '../core/i18n.js';
import { api } from '../core/api.js';
import { onLive } from '../core/live.js';
import { app } from '../core/store.js';
import { Icon } from './Icon.js';
import RegistryReader from './RegistryReader.js';

/**
 * Übersicht › Graph: Brain and Memory as points and lines, in the look of Obsidian's graph view.
 * The data is lib/brain-graph.js (GET /api/overview/graph); nothing is stored, the layout is drawn new each time.
 *
 *   <GraphMap />        the card: the area and one line below it (a click on a point fills the line)
 *   <GraphMap full start="entry:llms" :depth="2" />   opens on that point, only what lies up to `depth` steps from it
 *   <GraphMap full />   „Öffnen ›“: Bereich, Tiefe, Suche, and the side panel like Obsidian's —
 *                       Ausgewählt (Kommt von / Nutzt, Öffnen), Filter, Gruppen, Darstellung, Kräfte
 *
 * A canvas with a small force layout of its own (no library): the points keep moving until they settle, can be dragged
 * and spring back; hovering a point lights up its neighbours and pales the rest; names show from a zoom level on.
 * The lists for the AI (REGISTRY.md) are points too: the entry file → each list → what it lists.
 * Only points and fine lines — no glow, no shadow. Colours come from the theme (--gk-<kind> on .gm).
 * Design: entwicklung/design/brain-listen-graph.html (4), before that graph-ansicht.html.
 */

// where „Öffnen“ jumps for each kind (the tab that shows that file); a list opens in the reader
const TAB = { area: 'areas', agent: 'agents', skill: 'skills', rule: 'rules', conv: 'conventions', hook: 'hooks', mcp: 'mcp', workflow: 'agents', module: 'modules', doc: 'docs', task: 'tasks', run: 'history', asset: 'assets' };
const LISTS = ['entry', 'list'];
// „Namen“ and the look (Darstellung, Kräfte, Filter): conveniences of this viewer, kept in this browser only
const NAMES = 'trinity.graph.names', LOOK = 'trinity.graph.look';
const DEF = { at: 1.5, size: 1, line: 1, arrows: false, center: 0.35, repel: 1, pull: 1, len: 70, lists: true, alone: true, off: {} };
const readNames = () => { try { return localStorage.getItem(NAMES) !== 'off'; } catch { return true; } };
const keepNames = on => { try { localStorage.setItem(NAMES, on ? 'on' : 'off'); } catch { /* not kept */ } };
const readLook = () => { try { return { ...DEF, ...JSON.parse(localStorage.getItem(LOOK) || '{}') }; } catch { return { ...DEF }; } };
const keepLook = v => { try { localStorage.setItem(LOOK, JSON.stringify(v)); } catch { /* not kept */ } };

export default {
  components: { Icon, RegistryReader },
  props: { full: { type: Boolean, default: false }, start: { type: String, default: '' }, depth: { type: Number, default: 0 }, only: { type: String, default: '' } },
  emits: ['open'],
  setup(props, { emit }) {
    const st = reactive({ loading: true, error: '', nodes: [], edges: [], sel: props.start || '', hover: '', depth: props.start ? props.depth : 0, gaps: true, q: '', names: readNames(), look: readLook(), open: '', tip: null });
    const rootEl = ref(null), boxEl = ref(null), cvEl = ref(null);
    let sim = { nodes: [], edges: [], byId: {} }, W = 600, H = 340, DPR = 1, view = { x: 0, y: 0, s: 1 }, alpha = 1, autoFit = true;
    let raf = 0, dirty = true, drag = null, pan = null, moved = false, col = {}, colAt = 0, ro = null, nb = {};
    const reduce = (() => { try { return matchMedia('(prefers-reduced-motion: reduce)').matches; } catch { return false; } })();

    async function load() {
      try {
        const r = await api.overviewGraph();
        st.nodes = r.nodes || []; st.edges = r.edges || [];
        st.error = '';
      } catch (e) { st.error = e.message; } finally { st.loading = false; }
      await nextTick(); setup0();
    }
    onMounted(() => {
      load();
      try { ro = new ResizeObserver(() => { size(); if (autoFit) fit(); dirty = true; }); if (boxEl.value) ro.observe(boxEl.value); } catch { /* fixed size */ }
      raf = requestAnimationFrame(loop);
    });
    onLive(() => load());
    onUnmounted(() => { cancelAnimationFrame(raf); if (ro) ro.disconnect(); });

    const kindName = k => t('gr.k.' + k);
    const byId = computed(() => Object.fromEntries(st.nodes.map(n => [n.id, n])));
    const gapsN = computed(() => st.nodes.filter(n => n.gap).length);
    const kinds = computed(() => [...new Set(st.nodes.map(n => n.kind))]);
    const counts = computed(() => kinds.value.map(k => ({ k, n: st.nodes.filter(n => n.kind === k).length })));

    // ── colours from the theme: read again every second (the look can change while the graph is open) ──
    // a token can be color-mix(…): the browser resolves it on a hidden probe, the canvas gets plain rgb()
    let probe = null;
    function colors() {
      const el = rootEl.value; if (!el) return;
      if (!probe) { probe = document.createElement('span'); probe.style.cssText = 'position:absolute;width:0;height:0;overflow:hidden;visibility:hidden'; el.appendChild(probe); }
      const cs = getComputedStyle(el);
      const v = n => { const raw = cs.getPropertyValue(n).trim(); if (!raw) return ''; probe.style.color = ''; probe.style.color = raw; return getComputedStyle(probe).color || raw; };
      for (const k of kinds.value) col[k] = v('--gk-' + k) || v('--text-3');
      Object.assign(col, { bg: v('--gm-canvas') || v('--surface'), line: v('--gm-edge') || v('--text-3'), text: v('--text'), text2: v('--text-2'), surface: v('--surface'), acc: v('--accent'), font: cs.getPropertyValue('--font-body').trim() || 'sans-serif' });
      colAt = Date.now(); dirty = true;
    }

    // ── the points ──
    function setup0() {
      if (!cvEl.value) return;
      size(); colors();
      const deg = {};
      st.edges.forEach(e => { deg[e.from] = (deg[e.from] || 0) + 1; deg[e.to] = (deg[e.to] || 0) + 1; });
      const old = sim.byId;
      sim.nodes = st.nodes.map((n, i) => {
        const was = old[n.id], a = i / Math.max(1, st.nodes.length) * Math.PI * 2;
        return { ...n, x: was ? was.x : Math.cos(a) * 40 + (Math.random() - 0.5) * 10, y: was ? was.y : Math.sin(a) * 40 + (Math.random() - 0.5) * 10, vx: 0, vy: 0, deg: deg[n.id] || 0, hidden: false };
      });
      // the hubs keep their names when zoomed out: the lists, and the ~10 % with the most lines (at least 3)
      const degs = sim.nodes.map(n => n.deg).sort((a, b) => b - a), hubMin = Math.max(3, degs[Math.floor(sim.nodes.length * 0.1)] || 0);
      for (const n of sim.nodes) n.hub = LISTS.includes(n.kind) || n.deg >= hubMin;
      sim.byId = Object.fromEntries(sim.nodes.map(n => [n.id, n]));
      sim.edges = st.edges.filter(e => sim.byId[e.from] && sim.byId[e.to]).map(e => ({ ...e, a: sim.byId[e.from], b: sim.byId[e.to] }));
      nb = {};
      for (const e of sim.edges) { (nb[e.from] = nb[e.from] || new Set()).add(e.to); (nb[e.to] = nb[e.to] || new Set()).add(e.from); }
      filter(); alpha = 1; autoFit = true;
      if (reduce) { for (let i = 0; i < 300; i++) tick(); alpha = 0; fit(); }
    }
    const rad = n => (2.6 + Math.sqrt(n.deg || 1) * 1.8) * st.look.size * (n.kind === 'entry' ? 1.5 : 1);
    const edgeOn = e => !e.a.hidden && !e.b.hidden;

    // ── the forces: push apart (capped close by), pull along the lines, a weak pull to the middle ──
    function tick() {
      const L = st.look, vis = sim.nodes.filter(n => !n.hidden);
      for (let i = 0; i < vis.length; i++) for (let j = i + 1; j < vis.length; j++) {
        const a = vis[i], b = vis[j]; let dx = b.x - a.x, dy = b.y - a.y; const d2 = dx * dx + dy * dy || 1; if (d2 > 90000) continue;
        const d = Math.sqrt(d2), f = 600 * L.repel / Math.max(d2, 100) * alpha;
        dx /= d; dy /= d; a.vx -= dx * f; a.vy -= dy * f; b.vx += dx * f; b.vy += dy * f;
      }
      for (const e of sim.edges) {
        if (!edgeOn(e)) continue;
        const dx = e.b.x - e.a.x, dy = e.b.y - e.a.y, d = Math.hypot(dx, dy) || 1, f = (d - L.len) * 0.03 * L.pull * alpha;
        e.a.vx += dx / d * f; e.a.vy += dy / d * f; e.b.vx -= dx / d * f; e.b.vy -= dy / d * f;
      }
      for (const n of vis) {
        n.vx -= n.x * 0.006 * L.center * Math.max(alpha, 0.15); n.vy -= n.y * 0.006 * L.center * Math.max(alpha, 0.15);
        if (n === drag) { n.vx = n.vy = 0; continue; }
        n.vx *= 0.82; n.vy *= 0.82; n.x += n.vx; n.y += n.vy;
      }
      alpha = Math.max(alpha * 0.988, drag ? 0.25 : 0);
    }

    function size() {
      const r = boxEl.value && boxEl.value.getBoundingClientRect(); if (!r || r.width < 50 || r.height < 50) return;
      W = r.width; H = r.height; DPR = window.devicePixelRatio || 1;
      cvEl.value.width = Math.round(W * DPR); cvEl.value.height = Math.round(H * DPR); dirty = true;
    }
    function fit() {
      const vis = sim.nodes.filter(n => !n.hidden); if (!vis.length) return;
      const pad = 36, xs = vis.map(n => n.x), ys = vis.map(n => n.y);
      const x0 = Math.min(...xs) - pad, x1 = Math.max(...xs) + pad, y0 = Math.min(...ys) - pad, y1 = Math.max(...ys) + pad + 14;
      const s = Math.min(2.2, W / Math.max(60, x1 - x0), H / Math.max(60, y1 - y0));
      view = { s, x: (W - (x0 + x1) * s) / 2, y: (H - (y0 + y1) * s) / 2 }; dirty = true;
    }

    // ── drawing ──
    const focusId = () => st.hover || st.sel;
    const matchQ = n => { const q = st.q.trim().toLowerCase(); return !!q && (n.name.toLowerCase().includes(q) || String(n.file || '').toLowerCase().includes(q)); };
    function draw() {
      const c = cvEl.value && cvEl.value.getContext('2d'); if (!c) return;
      const L = st.look, s = view.s, f = focusId(), near = f ? nb[f] || new Set() : null, anyQ = !!st.q.trim();
      c.setTransform(DPR, 0, 0, DPR, 0, 0);
      c.fillStyle = col.bg; c.fillRect(0, 0, W, H);
      c.setTransform(DPR * s, 0, 0, DPR * s, DPR * view.x, DPR * view.y);
      for (const e of sim.edges) {
        if (!edgeOn(e)) continue;
        const on = !!f && (e.from === f || e.to === f);
        c.globalAlpha = f ? (on ? 1 : 0.07) : anyQ ? 0.2 : 0.5;
        c.strokeStyle = on ? col.acc : col.line;
        c.lineWidth = (on ? 1.3 : 0.8) * L.line / s;
        c.setLineDash(e.rel === 'list' || e.rel === 'mention' ? [3 / s, 3 / s] : []);
        c.beginPath(); c.moveTo(e.a.x, e.a.y); c.lineTo(e.b.x, e.b.y); c.stroke();
        if (L.arrows) {
          const ang = Math.atan2(e.b.y - e.a.y, e.b.x - e.a.x), r = rad(e.b) + 2, hx = e.b.x - Math.cos(ang) * r, hy = e.b.y - Math.sin(ang) * r, z = 4.5 / s;
          c.setLineDash([]); c.beginPath(); c.moveTo(hx, hy); c.lineTo(hx - Math.cos(ang - 0.45) * z, hy - Math.sin(ang - 0.45) * z); c.lineTo(hx - Math.cos(ang + 0.45) * z, hy - Math.sin(ang + 0.45) * z); c.closePath();
          c.fillStyle = c.strokeStyle; c.fill();
        }
      }
      c.setLineDash([]);
      const at = st.names ? L.at : 99;
      for (const n of sim.nodes) {
        if (n.hidden) continue;
        const isF = n.id === f, isN = near && near.has(n.id), m = matchQ(n), sel = n.id === st.sel;
        const a = f ? (isF || isN ? 1 : 0.14) : anyQ ? (m ? 1 : 0.18) : 1;
        c.globalAlpha = a;
        c.beginPath(); c.arc(n.x, n.y, rad(n), 0, Math.PI * 2);
        if (n.gap) { c.fillStyle = col.bg; c.fill(); c.setLineDash([2.5 / s, 2.5 / s]); c.lineWidth = 1.2 / s; c.strokeStyle = col.text2; c.stroke(); c.setLineDash([]); }
        else { c.fillStyle = col[n.kind] || col.line; c.fill(); }
        if (sel || m) { c.lineWidth = 1.6 / s; c.strokeStyle = col.text; c.stroke(); }
        const hub = n.hub;
        if (isF || isN || m || sel || s >= at || (hub && s >= at * 0.55)) {
          const fade = isF || isN || m || sel ? 1 : Math.max(0, Math.min(1, (s - (hub ? at * 0.55 : at)) / 0.25 + 0.35));
          const name = n.name.length > 34 ? n.name.slice(0, 33) + '…' : n.name;
          c.globalAlpha = a * fade;
          c.font = (isF || sel ? '600 ' : '') + (11 / s) + 'px ' + col.font;
          c.textAlign = 'center'; c.textBaseline = 'top';
          c.lineWidth = 3 / s; c.strokeStyle = col.bg; c.strokeText(name, n.x, n.y + rad(n) + 3 / s);
          c.fillStyle = isF || sel ? col.text : col.text2; c.fillText(name, n.x, n.y + rad(n) + 3 / s);
        }
      }
      c.globalAlpha = 1;
    }
    function loop() {
      raf = requestAnimationFrame(loop);
      if (!cvEl.value) return;
      if (Date.now() - colAt > 1000) colors();
      if (alpha > 0.004) { tick(); if (autoFit) fit(); dirty = true; }
      if (dirty) { dirty = false; draw(); }
    }
    function relayout() { for (const n of sim.nodes) { n.x += (Math.random() - 0.5) * 120; n.y += (Math.random() - 0.5) * 120; } alpha = 1; autoFit = true; }
    function refit() { autoFit = true; fit(); }

    // ── pointer: drag a point, pan the area, wheel zooms, a click picks, a double click opens ──
    const toWorld = (cx, cy) => { const r = cvEl.value.getBoundingClientRect(); return [(cx - r.left - view.x) / view.s, (cy - r.top - view.y) / view.s]; };
    function hit(cx, cy) {
      const [x, y] = toWorld(cx, cy); let best = null, bd = Infinity;
      for (const n of sim.nodes) { if (n.hidden) continue; const d = Math.hypot(n.x - x, n.y - y); if (d < Math.max(rad(n) + 3 / view.s, 7 / view.s) && d < bd) { bd = d; best = n; } }
      return best;
    }
    function down(e) {
      moved = false; cvEl.value.setPointerCapture(e.pointerId);
      const n = hit(e.clientX, e.clientY);
      if (n) { drag = n; alpha = Math.max(alpha, 0.3); } else pan = [e.clientX - view.x, e.clientY - view.y];
    }
    function move(e) {
      if (drag) { const [x, y] = toWorld(e.clientX, e.clientY); if (Math.hypot(x - drag.x, y - drag.y) > 2) moved = true; drag.x = x; drag.y = y; alpha = Math.max(alpha, 0.3); autoFit = false; dirty = true; return; }
      if (pan) { moved = true; autoFit = false; view.x = e.clientX - pan[0]; view.y = e.clientY - pan[1]; dirty = true; return; }
      const n = hit(e.clientX, e.clientY), id = n ? n.id : '';
      if (id !== st.hover) { st.hover = id; dirty = true; }
      const r = boxEl.value.getBoundingClientRect();
      st.tip = n ? { name: n.name, file: n.file || '', x: Math.min(e.clientX - r.left + 14, W - 250), y: e.clientY - r.top + 14 } : null;
    }
    function up(e) { const n = drag; if (!moved) pick(n ? n.id : (hit(e.clientX, e.clientY) || {}).id || ''); drag = null; pan = null; }
    function leave() { if (st.hover) { st.hover = ''; dirty = true; } st.tip = null; }
    function dbl(e) { const n = hit(e.clientX, e.clientY); if (n) openTab(n); }
    function wheel(e) {
      autoFit = false;
      const r = cvEl.value.getBoundingClientRect(), mx = e.clientX - r.left, my = e.clientY - r.top;
      const s = Math.min(6, Math.max(0.2, view.s * Math.exp(-e.deltaY * 0.0015)));
      view.x = mx - (mx - view.x) * s / view.s; view.y = my - (my - view.y) * s / view.s; view.s = s; dirty = true;
    }

    // ── what is shown ──
    const near = (id, depth) => { const s = new Set([id]); for (let i = 0; i < depth; i++) { const was = new Set(s); for (const e of st.edges) { if (was.has(e.from)) s.add(e.to); if (was.has(e.to)) s.add(e.from); } } return s; };
    function filter() {
      const L = st.look, keep = st.depth && st.sel ? near(st.sel, st.depth) : null;
      // one area's registry (only = its list node): that list and what it lists, nothing of the other areas
      const own = props.only ? new Set([props.only, ...st.edges.filter(e => e.from === props.only && e.rel === 'list').map(e => e.to)]) : null;
      for (const n of sim.nodes) n.hidden = (!st.gaps && n.gap) || (keep && !keep.has(n.id)) || !!L.off[n.kind] || (!L.lists && LISTS.includes(n.kind)) || (own && !own.has(n.id));
      if (!L.alone) {
        const linked = new Set();
        for (const e of sim.edges) if (!e.a.hidden && !e.b.hidden) { linked.add(e.from); linked.add(e.to); }
        for (const n of sim.nodes) if (!n.hidden && !linked.has(n.id) && n.id !== st.sel) n.hidden = true;
      }
      alpha = Math.max(alpha, 0.5); autoFit = true; dirty = true;
    }
    function pick(id) { st.sel = id; if (st.depth) filter(); dirty = true; }
    function center(id) { st.depth = 1; pick(id); filter(); }
    watch(() => [st.depth, st.gaps], filter);
    watch(() => [st.look.lists, st.look.alone, JSON.stringify(st.look.off)], () => { keepLook(st.look); filter(); });
    watch(() => [st.look.at, st.look.size, st.look.line, st.look.arrows], () => { keepLook(st.look); dirty = true; });
    watch(() => [st.look.center, st.look.repel, st.look.pull, st.look.len], () => { keepLook(st.look); alpha = Math.max(alpha, 0.4); });
    watch(() => st.names, on => { keepNames(on); dirty = true; });
    watch(() => st.q, q => { dirty = true; const s = q.trim().toLowerCase(); if (!s) return; const m = st.nodes.find(n => n.name.toLowerCase().includes(s)); if (m && props.full) st.sel = m.id; });
    function setDepth(d) { st.depth = d; if (d && !st.sel && st.nodes.length) st.sel = st.nodes[0].id; dirty = true; }
    function toggleKind(k) { st.look.off = { ...st.look.off, [k]: !st.look.off[k] }; }
    function resetLook() { const off = st.look.off; st.look = { ...DEF, off }; }

    // ── the side panel and the line below the card ──
    const selNode = computed(() => byId.value[st.sel] || null);
    const groups = computed(() => {
      const id = st.sel; if (!id) return [];
      const out = {};
      const put = (label, other) => (out[label] = out[label] || []).push(byId.value[other]);
      for (const e of st.edges) {
        if (e.from === id) put(t('gr.rel.' + e.rel), e.to);
        if (e.to === id) put(t('gr.rel.' + e.rel + '.in'), e.from);
      }
      return Object.entries(out).map(([label, items]) => ({ label, items: items.filter(Boolean) }));
    });
    const usesN = computed(() => st.edges.filter(e => e.from === st.sel).length);
    const fromN = computed(() => st.edges.filter(e => e.to === st.sel).length);
    // the tab of the point, and the point itself where the tab can open one (onShow in Agents, Skills, Regelwerke, Konventionen, Hooks, MCP, Module, Aufgaben, Dokumentation); a list opens in the reader
    function openTab(n) {
      if (!n || n.gap) return;
      if (LISTS.includes(n.kind)) { st.open = n.file; return; }
      if (!TAB[n.kind]) return;
      const id = n.id.slice(n.kind.length + 1), tab = TAB[n.kind];
      app.showItem = ['run', 'asset'].includes(n.kind) ? null : { tab, id: n.kind === 'workflow' ? 'workflow:' + id : id };
      app.homeTab = tab;
    }
    function openFull() { emit('open', st.sel); }

    // a file as one sees it in the repository: a project file beside Trinity's folder has no „../“
    const shown = f => String(f || '').replace(/^(\.\.\/)+/, '');
    return { shown, st, t, rootEl, boxEl, cvEl, kindName, gapsN, counts, kinds, selNode, groups, usesN, fromN, byId, down, move, up, leave, dbl, wheel, relayout, refit, pick, center, setDepth, toggleKind, resetLook, openTab, openFull, props, LISTS };
  },
  template: `
  <div ref="rootEl" class="gm" :class="{ full }">
    <div v-if="full" class="gm-top">
      <span class="seg" role="group" :aria-label="t('gr.depth')">
        <button v-for="d in [0, 1, 2]" :key="d" type="button" :aria-pressed="String(st.depth === d)" @click="setDepth(d)">{{ t('gr.depth.' + d) }}</button>
      </span>
      <label class="search gm-q"><Icon name="search" /><input type="search" v-model="st.q" :placeholder="t('gr.search')" :aria-label="t('gr.search')"></label>
      <button class="link" type="button" @click="refit">{{ t('gr.fit') }}</button>
      <button class="link" type="button" @click="relayout">{{ t('gr.relayout') }}</button>
    </div>
    <p v-if="st.error" class="err gm-err" role="alert"><b>{{ st.error }}</b></p>
    <p v-if="st.loading && full" class="tf-empty framed" role="status">{{ t('ds.loading') }}</p>
    <div class="gm-body">
      <div ref="boxEl" class="gm-canvas">
        <canvas ref="cvEl" role="img" :aria-label="t('gr.aria') + ' · ' + t('gr.count', { n: st.nodes.length, e: st.edges.length })" @pointerdown="down" @pointermove="move" @pointerup="up" @pointerleave="leave" @dblclick="dbl" @wheel.prevent="wheel"></canvas>
        <div v-if="st.tip" class="gm-tip" :style="{ left: st.tip.x + 'px', top: st.tip.y + 'px' }">{{ st.tip.name }}<small v-if="st.tip.file">{{ shown(st.tip.file) }}</small></div>
        <p v-if="!st.loading && !st.error && !st.nodes.length" class="gm-empty hintline">{{ t('gr.empty') }}</p>
        <div v-if="!full" class="gm-legend" aria-hidden="true"><span v-for="k in kinds" :key="k"><i :class="'k-' + k"></i>{{ kindName(k) }}</span><span v-if="gapsN"><i class="gap"></i>{{ t('gr.gap') }}</span></div>
      </div>
      <aside v-if="full" class="gm-side">
        <div class="gm-sel">
          <template v-if="!selNode">
            <div class="gm-k">{{ t('gr.title') }}</div>
            <h4 class="gm-h">{{ t('gr.count', { n: st.nodes.length, e: st.edges.length }) }}</h4>
            <div v-if="gapsN" class="gm-grp"><b>{{ t('gr.gaps') }}</b><button v-for="n in st.nodes.filter(x => x.gap)" :key="n.id" type="button" class="gm-it gap" @click="pick(n.id)"><i class="gap"></i>{{ n.name }}<small>{{ kindName(n.kind) }}</small></button></div>
            <p class="hintline">{{ t('gr.hover') }}</p>
          </template>
          <template v-else>
            <div class="gm-k">{{ kindName(selNode.kind) }} · {{ t('home.nav.' + selNode.area) }}</div>
            <h4 class="gm-h">{{ selNode.name }}</h4>
            <div v-if="selNode.file" class="gm-path">{{ shown(selNode.file) }}</div>
            <div v-else class="gm-path bad">{{ t('gr.nofile') }}</div>
            <div v-for="g in groups" :key="g.label" class="gm-grp"><b>{{ g.label }}</b>
              <button v-for="n in g.items.slice(0, 14)" :key="n.id" type="button" class="gm-it" :class="{ gap: n.gap }" @click="pick(n.id)"><i :class="n.gap ? 'gap' : 'k-' + n.kind"></i><span class="gm-nm">{{ n.name }}</span><small>{{ kindName(n.kind) }}</small></button>
              <small v-if="g.items.length > 14" class="hintline">{{ t('gr.more', { n: g.items.length - 14 }) }}</small>
            </div>
            <p v-if="!groups.length" class="hintline">{{ t('gr.alone') }}</p>
            <div class="gm-acts">
              <button v-if="!selNode.gap" class="btn primary" type="button" @click="openTab(selNode)">{{ t('ov.open') }}</button>
              <button class="btn" type="button" @click="center(selNode.id)">{{ t('gr.center') }}</button>
            </div>
          </template>
        </div>
        <details class="gm-sec" open><summary>{{ t('gr.p.filter') }}</summary><div class="gm-in">
          <label class="gm-row"><span>{{ t('gr.gaps.show') }}</span><button class="sw" type="button" role="switch" :aria-checked="String(!!st.gaps)" :aria-label="t('gr.gaps.show')" @click="st.gaps = !st.gaps"></button></label>
          <label class="gm-row"><span>{{ t('gr.f.lists') }}</span><button class="sw" type="button" role="switch" :aria-checked="String(!!st.look.lists)" :aria-label="t('gr.f.lists')" @click="st.look.lists = !st.look.lists"></button></label>
          <label class="gm-row"><span>{{ t('gr.f.alone') }}</span><button class="sw" type="button" role="switch" :aria-checked="String(!!st.look.alone)" :aria-label="t('gr.f.alone')" @click="st.look.alone = !st.look.alone"></button></label>
          <label class="gm-row"><span>{{ t('gr.names') }}</span><button class="sw" type="button" role="switch" :aria-checked="String(!!st.names)" :aria-label="t('gr.names')" @click="st.names = !st.names"></button></label>
        </div></details>
        <details class="gm-sec" open><summary>{{ t('gr.p.groups') }}</summary><div class="gm-in">
          <button v-for="c in counts" :key="c.k" type="button" class="gm-kind" :class="{ off: st.look.off[c.k] }" :aria-pressed="String(!st.look.off[c.k])" @click="toggleKind(c.k)"><i :class="'k-' + c.k"></i>{{ kindName(c.k) }}<small>{{ c.n }}</small></button>
        </div></details>
        <details class="gm-sec"><summary>{{ t('gr.p.look') }}</summary><div class="gm-in">
          <label class="gm-row"><span>{{ t('gr.d.at') }}</span><input type="range" min="0.2" max="2" step="0.05" v-model.number="st.look.at"></label>
          <label class="gm-row"><span>{{ t('gr.d.size') }}</span><input type="range" min="0.5" max="2" step="0.05" v-model.number="st.look.size"></label>
          <label class="gm-row"><span>{{ t('gr.d.line') }}</span><input type="range" min="0.3" max="3" step="0.05" v-model.number="st.look.line"></label>
          <label class="gm-row"><span>{{ t('gr.d.arrows') }}</span><button class="sw" type="button" role="switch" :aria-checked="String(!!st.look.arrows)" :aria-label="t('gr.d.arrows')" @click="st.look.arrows = !st.look.arrows"></button></label>
        </div></details>
        <details class="gm-sec"><summary>{{ t('gr.p.forces') }}</summary><div class="gm-in">
          <label class="gm-row"><span>{{ t('gr.fo.center') }}</span><input type="range" min="0" max="1" step="0.01" v-model.number="st.look.center"></label>
          <label class="gm-row"><span>{{ t('gr.fo.repel') }}</span><input type="range" min="0" max="2.5" step="0.01" v-model.number="st.look.repel"></label>
          <label class="gm-row"><span>{{ t('gr.fo.pull') }}</span><input type="range" min="0" max="2" step="0.01" v-model.number="st.look.pull"></label>
          <label class="gm-row"><span>{{ t('gr.fo.len') }}</span><input type="range" min="20" max="180" step="1" v-model.number="st.look.len"></label>
          <button class="link" type="button" @click="resetLook">{{ t('gr.reset') }}</button>
        </div></details>
      </aside>
    </div>
    <div v-if="!full" class="gm-info">
      <template v-if="!selNode">
        <span>{{ t('gr.count', { n: st.nodes.length, e: st.edges.length }) }}<template v-if="gapsN"> · {{ t('gr.gaps.n', { n: gapsN }) }}</template></span>
        <span class="hintline">{{ t('gr.hint') }}</span>
        <span class="gm-check gm-more"><button class="sw" type="button" role="switch" :aria-checked="String(!!st.names)" :aria-label="t('gr.names')" @click="st.names = !st.names"></button> {{ t('gr.names') }}</span>
      </template>
      <template v-else>
        <i :class="selNode.gap ? 'gap' : 'k-' + selNode.kind"></i><b>{{ selNode.name }}</b><span>{{ kindName(selNode.kind) }}</span>
        <span class="hintline">{{ t('gr.line', { uses: usesN, from: fromN }) }}<template v-if="selNode.gap"> · {{ t('gr.nofile') }}</template></span>
        <a class="link gm-more" href="#" @click.prevent="openFull">{{ t('gr.openfull') }} ›</a>
      </template>
    </div>
    <RegistryReader v-if="st.open" :file="st.open" @close="st.open = ''" />
  </div>`,
};
