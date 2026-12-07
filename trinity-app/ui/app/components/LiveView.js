import { ref, reactive, computed, onMounted, onBeforeUnmount, nextTick, watch } from 'vue';
import { t } from '../core/i18n.js';
import { api } from '../core/api.js';
import { onVerlauf } from '../core/live.js';
import { load, store } from '../core/storage.js';
import { aiOf, aiLine, aiHtml } from '../core/ai-models.js';
import { useLayer } from '../core/layers.js';
import { Icon } from './Icon.js';

/**
 * Live (engine/lib/history.js): what the AI did in a session, agent by agent. Sessions on the
 * left; the open one as a canvas that grows from the bottom up (or top down, a switch), one
 * card per agent holding its steps, every kind its own shape — or as a list, one agent at a
 * time. A new line in .cache/verlauf arrives as a 'history' event and the session grows live.
 * Design: entwicklung/design/live-verlauf.html.
 *
 * With `session` it shows only that one (Live › Aktuell, several side by side); without, the
 * list of all sessions with a search (Live › Alle Abläufe).
 */

const PREFS = 'trinity-live-prefs';
const COLORS = 'trinity-live-colors';
const LIVE_MS = 3 * 60 * 1000;   // a session counts as running while its last line is younger than this
const SRC = { claude: 'Claude Code', copilot: 'Copilot', cursor: 'Cursor' };

// bot leaves room under the plate for the tool buttons
const SIZES = {
  detail:   { lane: 340, box: 272, hh: 72, left: 200, right: 60, h: { start: 130, Hook: 64, MCP: 58, Skill: 58, Konv: 68, liest: 46, schreibt: 46, shell: 46, Aufgabe: 62, end: 44 }, plate: 150, wf: 58, dir: 112, top: 70, bot: 64 },
  overview: { lane: 222, box: 178, hh: 40, left: 120, right: 40, h: { start: 76, Hook: 30, MCP: 28, Skill: 30, Konv: 28, liest: 26, schreibt: 26, shell: 26, Aufgabe: 34, end: 28 }, plate: 112, wf: 42, dir: 62, top: 34, bot: 56 },
};
const KINDS = ['agent', 'flow', 'skill', 'mcp', 'hook', 'conv', 'file'];

const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const clock = iso => { const d = new Date(iso); return isNaN(d) ? '' : d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }); };
const base = p => String(p || '').split('/').pop();

/** A step of the server's tree → the kind the canvas draws. */
function kindOf(s) {
  if (s.art === 'skill') return 'Skill';
  if (s.art === 'mcp') return 'MCP';
  if (s.art === 'hook') return 'Hook';
  if (['convention', 'rule', 'module'].includes(s.art)) return 'Konv';
  if (s.art === 'write') return 'schreibt';
  if (s.art === 'shell') return 'shell';
  if (s.art === 'task-move') return 'Aufgabe';
  return 'liest';
}
const KEYED = ['skill', 'rule', 'convention', 'module', 'agent'];

/** The session tree → agents (with lane) and one ordered list of events, like the design. */
function prepare(sess) {
  const agents = {}, order = [];
  const started = new Set((sess.agents || []).flatMap(a => (a.steps || []).filter(s => s.art === 'start' && s.agent).map(s => s.agent)));
  // an agent nobody started and without a step has nothing to draw: no lane, no card, no way back
  for (const [i, a] of (sess.agents || []).entries()) { if (i && !started.has(a.id) && !(a.steps || []).length) continue; agents[a.id] = { ...a }; order.push(a.id); }
  const dir = order[0];
  order.slice(1).sort((x, y) => String(agents[x].from).localeCompare(String(agents[y].from))).forEach((id, i) => { agents[id].lane = i + 1; });
  if (dir) agents[dir].lane = 0;
  const E = [];
  let seq = 0;
  for (const id of order) {
    for (const s of agents[id].steps || []) {
      if (s.art === 'start') E.push({ t: s.t, a: id, k: 'start', child: s.agent && agents[s.agent] ? s.agent : '', name: s.id, text: s.text || '', model: s.model || '', n: seq++ });
      else E.push({ t: s.t, a: id, k: kindOf(s), s, n: seq++ });
    }
    if (id !== dir && agents[id].done && agents[id].to) E.push({ t: agents[id].to, a: id, k: 'end', n: seq++ });
  }
  const rank = e => (e.k === 'start' ? 0 : e.k === 'end' ? 2 : 1);
  E.sort((x, y) => String(x.t).localeCompare(String(y.t)) || rank(x) - rank(y) || x.n - y.n);
  return { agents, order, dir, E };
}

export default {
  props: {
    session: { type: String, default: '' }, embedded: { type: Boolean, default: false },
    tree: { type: Object, default: undefined }, treeRunning: Boolean, treeSource: String,
  },
  setup(props) {
    const prefs = load(PREFS, {}) || {};
    const st = reactive({
      loading: true, error: '', on: true, sessions: [], id: '', sess: null, q: '',
      view: prefs.view === 'list' ? 'list' : 'canvas', flow: prefs.flow === 'down' ? 'down' : 'up', mode: prefs.mode === 'detail' ? 'detail' : 'overview',
      models: {}, focus: '', at: '', now: Infinity, scale: 1, legend: false, colors: load(COLORS, {}) || {}, tick: 0, w: 0, h: 0,
    });
    let timer = null, wrapEl = null, moved = false;
    const savePrefs = () => store(PREFS, { view: st.view, flow: st.flow, mode: st.mode });

    // Alle Abläufe follows: a session that starts while the page is open is shown, until the person picks one
    let picked = false, known = null;
    async function loadList() {
      try { const r = await api.verlauf(); st.on = r.on; st.sessions = r.sessions || []; st.error = '';
        const fresh = known ? st.sessions.find(s => !known.has(s.id)) : null;
        known = new Set(st.sessions.map(s => s.id));
        if (props.session) { if (st.id !== props.session) await open(props.session, true); }
        else if (!st.id && st.sessions[0]) await open(st.sessions[0].id, true);
        else if (!picked && fresh && fresh.id !== st.id) await open(fresh.id, true); }
      catch (e) { st.error = e.message; } finally { st.loading = false; }
    }
    async function open(id, first = false) {
      const same = id === st.id;
      st.id = id;
      if (!same) { st.focus = ''; st.at = ''; st.now = Infinity; clearInterval(timer); }
      let r = null;
      try { r = await api.verlaufOne(id); } catch { /* gone */ }
      // a slower answer for a session left meanwhile does not cover the one opened since
      if (st.id !== id) return;
      st.sess = r && r.ok ? r : null;
      if (!same || first) { await nextTick(); toStart(); }
    }
    const pick = id => { picked = true; open(id); };
    const fromTree = computed(() => props.tree !== undefined);
    onMounted(() => { if (!fromTree.value) loadList(); });
    watch(() => props.tree, async tree => {
      if (tree === undefined) return;
      const id = tree?.id || '';
      const changed = id !== st.id;
      if (changed) { st.focus = ''; st.at = ''; st.now = Infinity; clearInterval(timer); }
      st.id = id;
      st.sess = tree;
      st.sessions = tree ? [tree] : [];
      st.loading = false;
      if (changed && tree) { await nextTick(); toStart(); }
    }, { immediate: true });
    // the model in each agent's file (Brain › Agents), for agents the log names no model for
    onMounted(async () => { try { st.models = Object.fromEntries((await api.agents()).agents.map(a => [a.name, a.model])); } catch { /* the session's provider stands in */ } });
    watch(() => props.session, id => { if (id) open(id, true); });
    onVerlauf(async () => { if (!fromTree.value) { await loadList(); if (st.id) await open(st.id); } });
    const clockTimer = setInterval(() => { st.tick++; }, 30000);   // "läuft" turns into "fertig" without a new line
    onBeforeUnmount(() => { clearInterval(timer); clearInterval(clockTimer); });

    // ── the open session ──
    const P = computed(() => (st.sess ? prepare(st.sess) : null));
    const live = computed(() => { if (fromTree.value) return props.treeRunning; void st.tick; const last = st.sess && st.sessions.find(x => x.id === st.id); return !!last && !last.ended && Date.now() - Date.parse(last.to) < LIVE_MS; });
    const shownN = computed(() => (P.value ? Math.min(st.now, P.value.E.length) : 0));
    const seen = () => P.value.E.slice(0, shownN.value);
    const startedAt = id => P.value.E.findIndex(e => e.k === 'start' && e.child === id);
    const endedAt = id => P.value.E.findIndex(e => e.k === 'end' && e.a === id);
    function status(id) {
      const p = P.value;
      if (id === p.dir) return live.value && shownN.value >= p.E.length ? 'run' : shownN.value < p.E.length ? 'run' : 'done';
      const s = startedAt(id), d = endedAt(id);
      if (s >= shownN.value && s >= 0) return 'wait';
      if (d >= 0 && d < shownN.value) return 'done';
      return live.value || shownN.value < p.E.length ? 'run' : 'open';
    }
    const visible = id => { const p = P.value; if (id === p.dir) return true; const s = startedAt(id); return s < 0 ? shownN.value >= p.E.length || p.agents[id].steps.length > 0 : s < shownN.value; };
    const nameOf = id => (id === P.value.dir ? t(st.sess && st.sess.board ? 'lv.board' : 'lv.director') : P.value.agents[id].name);
    const kidsOf = id => P.value.order.filter(k => P.value.agents[k].parent === id && k !== P.value.dir);
    const subtree = id => [id, ...kidsOf(id).flatMap(subtree)];
    const stLabel = s => t('lv.st.' + s);

    // ── which provider runs an agent (core/ai-models.js): the start call's model, else its file's, else the session's ──
    const srcOf = () => props.treeSource || (st.sessions.find(x => x.id === st.id) || {}).src || '';
    const fileModel = name => { const m = (st.models || {})[name]; return m && m !== 'inherit' ? m : ''; };
    const modelOf = (name, own) => own || fileModel(name) || P.value.agents[P.value.dir].model || '';
    const aiAgent = id => aiOf(id === P.value.dir ? P.value.agents[id].model : modelOf(P.value.agents[id].name, P.value.agents[id].model), srcOf());
    const aiStart = e => (e.child ? aiAgent(e.child) : aiOf(modelOf(e.name, e.model), srcOf()));
    const aiTile = (a, size = 'live') => aiHtml(a, size);

    // ── Gewichtung (engine/lib/weights.js): what applies to an agent here, and whether it read it ──
    const weighted = id => ((st.sess && st.sess.pflicht) || {})[id] || [];
    const weightOfStep = (id, s) => (KEYED.includes(s.art) ? weighted(id).find(w => w.art === s.art && (w.id === s.id || String(s.id).startsWith(w.id + '/'))) : null) || null;
    const wtClass = w => (w.level === 'should' ? 'should' : w.missing === 'block' ? 'must-block' : 'must-tell');
    const wtTag = w => (w ? `<span class="lv-wt ${wtClass(w)}">${esc(t(w.level === 'must' ? 'lv.wt.lvl.must' : 'lv.wt.lvl.should'))}</span>` : '');
    const missing = id => weighted(id).filter(w => !w.read);
    const stepName = to => { const ti = st.sess && st.sess.taskInfo; const s = ti && ti.steps.find(x => x.folder === to || x.name.toLowerCase() === String(to).toLowerCase() || x.folder.split('-')[0] === String(to)); return s ? s.name : to; };

    function summary(id) {
      const own = seen().filter(e => e.a === id), out = [];
      const must = weighted(id).filter(w => w.level === 'must'), should = weighted(id).filter(w => w.level === 'should');
      const of = (list, key) => { const ok = list.filter(w => w.read).length, miss = list.filter(w => !w.read); return `<span class="${miss.length && key === 'must' ? 'badc' : ''}" title="${esc(miss.length ? t('lv.wt.missing', { list: miss.map(w => t('lv.k.' + w.art) + ' ' + w.id).join(', ') }) : t('lv.wt.allread'))}">${esc(t('lv.wt.' + key, { ok, n: list.length }))}</span>`; };
      if (must.length) out.push(of(must, 'must'));
      if (should.length) out.push(of(should, 'should'));
      const reads = own.filter(e => ['Skill', 'Konv', 'liest'].includes(e.k)).length; if (reads) out.push(`<span>${esc(t('lv.sum.read', { n: reads }))}</span>`);
      const mcp = own.filter(e => e.k === 'MCP').length; if (mcp) out.push(`<span>${esc(t('lv.sum.mcp', { n: mcp }))}</span>`);
      const hooks = own.filter(e => e.k === 'Hook'); if (hooks.length) out.push(`<span>${esc(t('lv.sum.hooks', { n: hooks.length }))}</span>`);
      const blocked = hooks.filter(e => e.s.result === 'block').length; if (blocked) out.push(`<span class="badc">${esc(t('lv.sum.blocked', { n: blocked }))}</span>`);
      return out.join('') || `<span>${esc(t('lv.sum.none'))}</span>`;
    }

    // ── canvas ──
    const Z = () => SIZES[st.mode];
    const laneX = l => Z().left + l * Z().lane;
    const lanes = () => Math.max(1, ...Object.values(P.value.agents).map(a => (a.lane || 0) + 1));
    const W_OF = () => Z().left + (lanes() - 1) * Z().lane + Z().box / 2 + Z().right;
    // a task whose type names an agent workflow gets one more line on the plate
    const plateH = () => Z().plate + (st.sess && st.sess.taskInfo && st.sess.taskInfo.workflow ? Z().wf : 0);
    function layout() {
      const z = Z(), ys = [], shown = seen();
      const total = shown.reduce((s, e) => s + z.h[e.k], 0);
      const H = z.top + total + z.dir + plateH() + z.bot;
      let y = H - z.bot - plateH() - z.dir;
      const dirY = y + z.dir / 2;
      shown.forEach((e, i) => { const h = z.h[e.k]; ys[i] = y - h / 2; y -= h; });
      return { H, ys, dirY };
    }
    // Übersicht shows the whole session at once: width and height both fit, however small that gets (Detail is for reading)
    function fit(H) { if (!st.w) return 1; return Math.max(0.05, Math.min(1, (st.w - 24) / W_OF(), (st.h - 24) / H)); }

    function nodeHtml(e, cls, x, y) {
      const s = e.s, pos = `style="left:${x}px;top:${y}px"`, wt = wtTag(weightOfStep(e.a, s));
      if (e.k === 'Skill') return `<div class="lv-nd lv-skill ${cls}" ${pos} title="${esc(t('lv.k.skill') + ' · ' + s.id + (s.datei ? ' · ' + s.datei : ''))}"><div class="lv-in"><small>${esc(t('lv.k.skill'))}${s.via === 'shell' ? ' · ' + esc(t('lv.via.shell')) : ''}</small><b>${esc(s.id)}</b>${wt}</div></div>`;
      if (e.k === 'Aufgabe') return `<div class="lv-nd lv-task ${cls}" ${pos} title="${esc(t('lv.moved.title', { id: s.id, to: stepName(s.to) }))}"><small>${esc(t('lv.k.task'))} · ${esc(s.id)}</small><b>${esc(t('lv.moved', { to: stepName(s.to) }))}</b></div>`;
      if (e.k === 'MCP') return `<div class="lv-nd lv-mcp ${cls}" ${pos} title="${esc('MCP · ' + s.id + ' › ' + s.tool)}"><div class="lv-in"><small>MCP · ${esc(s.id)}</small><b>${esc(s.tool || s.id)}</b></div></div>`;
      if (e.k === 'Hook') {
        const state = s.result === 'block' ? 'bad' : s.result === 'tell' ? 'warn' : 'ok';
        return `<div class="lv-nd lv-hook ${state} ${cls}" ${pos} title="${esc((s.name || s.id) + (s.text ? ' · ' + s.text : ''))}"><span class="lv-dia"></span><span class="lv-tx"><small>${esc(t('lv.k.hook'))}</small><b>${esc(s.name || s.id)}</b></span><span class="lv-res">${esc(t('lv.res.' + (s.result || 'ok')))}</span></div>`;
      }
      if (e.k === 'Konv') return `<div class="lv-nd lv-conv ${cls}" ${pos} title="${esc(s.datei || s.id)}"><small>${esc(t('lv.k.' + s.art))}${s.via === 'shell' ? ' · ' + esc(t('lv.via.shell')) : ''}</small><b>${esc(s.id)}</b>${wt}</div>`;
      const label = e.k === 'schreibt' ? t('lv.k.write') : e.k === 'shell' ? t('lv.k.shell') : ['agent', 'workflow', 'task', 'doc'].includes(s.art) ? t('lv.k.' + s.art) : t('lv.k.read');
      const text = e.k === 'shell' ? s.id : e.k === 'schreibt' ? base(s.id) : ['task'].includes(s.art) ? s.id : base(s.datei || s.id);
      return `<div class="lv-nd lv-file ${e.k === 'schreibt' ? 'w' : ''} ${cls}" ${pos} title="${esc(s.datei || s.id)}"><span class="lv-doc"></span><span class="lv-vb">${esc(label)}</span><b>${esc(text)}</b>${wt}</div>`;
    }

    const canvas = computed(() => {
      if (!P.value || st.view !== 'canvas') return null;
      void st.tick; void st.w; void st.h;
      const p = P.value, z = Z(), { H, ys, dirY } = layout(), W = W_OF(), half = z.box / 2;
      if (st.mode === 'overview') st.scale = fit(H);
      const vis = st.focus ? new Set(subtree(st.focus)) : null;
      const dim = a => (vis && !vis.has(a) ? 'dim' : '');
      const paths = [], boxes = [], nodes = [], times = [];
      const shown = seen(), N = shown.length;
      const y0Of = id => (id === p.dir ? dirY : ys[startedAt(id)]);
      // only an agent with a card gets a chip and a way back; one without start or steps has nothing to draw
      const drawn = id => visible(id) && (id === p.dir || startedAt(id) >= 0 || p.agents[id].steps.length > 0);
      const geo = {};   // id → { x, top, bottom } of its card, for the lines between the cards

      for (const id of p.order) {
        if (!drawn(id)) continue;
        const x = laneX(p.agents[id].lane || 0);
        let y0 = id === p.dir ? dirY : startedAt(id) >= 0 ? ys[startedAt(id)] : null;
        const own = shown.map((e, i) => ({ e, i })).filter(o => o.e.a === id && o.e.k !== 'end');
        if (y0 == null) y0 = own.length ? ys[own[0].i] + z.h[own[0].e.k] / 2 + z.hh / 2 : dirY;   // started before the recording
        let top = y0 - z.hh / 2 - 24;
        for (const o of own) top = Math.min(top, ys[o.i] - z.h[o.e.k] / 2 - 6);
        const d = endedAt(id), fin = d >= 0 && d < N;
        if (fin) top = Math.min(top, ys[d]);
        const bottom = y0 + z.hh / 2 + 6, s = status(id);
        geo[id] = { x, top, bottom };
        boxes.push(`<div class="lv-agbox ${id === p.dir ? 'dir' : ''} ${s} ${dim(id)}" data-focus="${esc(id)}" role="button" tabindex="0" style="left:${x - half}px;top:${top}px;width:${z.box}px;height:${bottom - top}px">${fin ? `<span class="lv-fin">${esc(t('lv.finished'))}</span>` : ''}<span class="lv-hdr"><span class="lv-ah"><span class="lv-mono ai">${aiTile(aiAgent(id))}</span><span class="lv-nm"><small>${esc(id === p.dir ? t('lv.directorKind') + (SRC[srcOf()] ? ' · ' + SRC[srcOf()] : '') + (p.agents[id].model ? ' · ' + aiAgent(id).model : '') : t('lv.agentKind') + ' · ' + aiLine(aiAgent(id)))}</small><b>${esc(nameOf(id))}</b></span><span class="lv-st ${s}">${esc(stLabel(s))}</span></span><span class="lv-as">${summary(id)}</span></span></div>`);
      }

      // the plate: what the session is about, every agent's chip right under its card
      const pTop = H - z.bot - plateH() + 6, pH = plateH() - 10, pLeft = laneX(0) - half, pW = W - pLeft - 16;
      const chips = p.order.filter(id => id !== p.dir && drawn(id)).map(id => {
        const s = status(id), lx = laneX(p.agents[id].lane) - pLeft;
        return `<div class="lv-pst ${s}" style="left:${lx}px;width:${z.box - 28}px"><small>${esc(t(st.sess && st.sess.board && /^k:[^:]+$/.test(id) ? 'lv.console' : 'lv.agentKind'))}</small><b>${esc(nameOf(id))}</b><span class="lv-st ${s}">${esc(stLabel(s))}</span></div>`;
      }).join('');
      // the task is the ground: its id and title, its type, the steps of its flow (the current one marked)
      const task = st.sess.task, ti = st.sess.taskInfo, src = SRC[(st.sessions.find(x => x.id === st.id) || {}).src] || '';
      const head = task ? t('lv.k.task') + (ti && ti.kindName ? ' · ' + ti.kindName : '') : st.sess.board ? t('lv.board') : t('lv.plate');
      const title = task ? task + (ti && ti.title ? ' ' + ti.title : '') : clock((st.sessions.find(x => x.id === st.id) || {}).from);
      const steps = ti && ti.steps.length ? `<span class="lv-psteps">${ti.steps.map(s => `<i class="${s.cur ? 'cur' : ''}">${esc(s.name)}</i>`).join('')}</span>` : `<span>${esc(ti && ti.stepName ? ti.stepName + ' · ' + src : src)}</span>`;
      // the type's workflow: its agents in order, each as far as this session got (done · runs · not yet)
      const wfState = name => { const id = p.order.find(a => a !== p.dir && p.agents[a].name === name && visible(a)); return id ? status(id) : 'todo'; };
      const wf = ti && ti.workflow ? `<span class="lv-pwf" title="${esc(ti.workflow.file)}"><small>${esc(t('lv.k.workflow'))}</small><b>${esc(ti.workflow.name)}</b>${ti.workflow.steps.map(g => g.map(a => { const s = wfState(a); return `<i class="${s}">${s === 'done' ? '✓ ' : s === 'run' ? '● ' : ''}${esc(a)}</i>`; }).join('')).join('<em>→</em>')}</span>` : '';
      nodes.push(`<div class="lv-plate" style="top:${pTop}px;height:${pH}px;left:${pLeft}px;width:${pW}px"><div class="lv-ptitle" style="left:${half}px;width:${z.box + 20}px" title="${esc(ti && ti.flowName ? ti.flowName : '')}"><small>${esc(head)}</small><b>${esc(title)}</b>${steps}${wf}</div>${chips}</div>`);
      paths.push(`<path d="M${laneX(0)} ${pTop} L${laneX(0)} ${dirY}" stroke="var(--k-flow)" stroke-width="2" fill="none" opacity=".55"/>`);
      for (const id of p.order) {
        if (id === p.dir || !visible(id) || startedAt(id) < 0 || startedAt(id) >= N) continue;
        const x = laneX(p.agents[id].lane), b = y0Of(id) + z.hh / 2 + 6;
        paths.push(`<path class="${dim(id)}" d="M${x} ${pTop} L${x} ${b}" stroke="var(--k-agent)" stroke-width="1.5" fill="none" opacity=".45" stroke-dasharray="2 5"/>`);
      }

      shown.forEach((e, i) => {
        const y = ys[i], x = laneX(p.agents[e.a].lane || 0), head = i === N - 1 ? 'head' : '';
        times.push(`<span class="lv-tl" style="top:${y}px">${esc(clock(e.t))}</span>`);
        if (e.k === 'start') {
          const c = e.child, cs = c ? status(c) : 'wait';
          nodes.push(`<div class="lv-nd lv-spawn ${dim(c || e.a)} ${head}" ${c ? `data-focus="${esc(c)}" role="button" tabindex="0"` : ''} title="${esc(e.text || e.name)}" style="left:${x}px;top:${y}px"><span class="lv-mono ai">${aiTile(aiStart(e))}</span><span class="lv-nm"><small>${esc(t('lv.starts'))}</small><b>${esc(c ? nameOf(c) : e.name)}</b></span><span class="lv-st ${cs}">${esc(stLabel(cs))}</span><span class="lv-ar" aria-hidden="true">→</span></div>`);
        } else if (e.k !== 'end') nodes.push(nodeHtml(e, `${dim(e.a)} ${head}`, x, y));
      });
      // the lines between the cards: from the card that started an agent (or handed over to it) to its card
      for (const c of p.order) {
        if (c === p.dir || !geo[c]) continue;
        const par = p.agents[c].parent && geo[p.agents[c].parent] ? p.agents[c].parent : p.dir, gp = geo[par], gc = geo[c];
        if (!gp) continue;
        const pl = p.agents[par].lane || 0, cl = p.agents[c].lane || 0;
        if (cl <= pl) continue;
        const x1 = gp.x + half, gx = gc.x - half - 14, x2 = gc.x - half;
        // the height to cross at: where the start was recorded, else just below the card; inside the parent's card and
        // free of every card in the columns between
        const si = shown.findIndex(e => e.k === 'start' && e.child === c);
        const want = si >= 0 ? ys[si] : gc.bottom - 18;
        const lo = gp.top + 14, hi = gp.bottom - 14;
        const between = p.order.filter(o => geo[o] && o !== par && o !== c && (p.agents[o].lane || 0) > pl && (p.agents[o].lane || 0) < cl).map(o => geo[o]);
        const free = y => between.every(g => y < g.top - 6 || y > g.bottom + 6);
        let y = Math.min(hi, Math.max(lo, want));
        if (!free(y)) {
          let found = null;
          for (let d = 8; d < 2000 && found === null; d += 8) for (const cand of [want + d, want - d]) if (found === null && cand >= lo && cand <= hi && free(cand)) found = cand;
          if (found !== null) y = found;
        }
        // into the card a little above its bottom (where it began)
        const y2 = Math.min(gc.bottom - 16, Math.max(gc.top + 16, y));
        const d = y2 === y ? `M${x1} ${y} L${x2} ${y}` : `M${x1} ${y} L${gx} ${y} L${gx} ${y2} L${x2} ${y2}`;
        paths.push(`<path class="${dim(c)}" d="${d}" stroke="var(--k-agent)" stroke-width="2" fill="none" opacity=".7"/>`,
          `<path class="${dim(c)}" d="M${x2 - 7} ${y2 - 5} L${x2} ${y2} L${x2 - 7} ${y2 + 5}" stroke="var(--k-agent)" stroke-width="2" fill="none" opacity=".7"/>`);
      }
      return { W, H, html: `<svg width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" aria-hidden="true">${paths.join('')}</svg>${times.join('')}${boxes.join('')}${nodes.join('')}`, ys, dirY };
    });
    const cvStyle = computed(() => {
      const c = canvas.value; if (!c) return {};
      return { width: c.W + 'px', height: c.H + 'px', transform: st.flow === 'down' ? `translateY(${c.H * st.scale}px) scale(${st.scale}, ${-st.scale})` : `scale(${st.scale})` };
    });
    const sizeStyle = computed(() => { const c = canvas.value; return c ? { width: c.W * st.scale + 'px', height: c.H * st.scale + 'px', margin: st.flow === 'up' ? 'auto auto 0' : '0 auto' } : {}; });

    function measure() { if (wrapEl) { st.w = wrapEl.clientWidth; st.h = wrapEl.clientHeight; } }
    // the canvas fills its box, which follows the window and the panels around it: measure whenever it changes size
    const ro = typeof ResizeObserver === 'function' ? new ResizeObserver(() => measure()) : null;
    function setWrap(el) { if (el && el !== wrapEl) { if (ro && wrapEl) ro.unobserve(wrapEl); wrapEl = el; measure(); if (ro) ro.observe(el); } }
    const onResize = () => measure();
    onMounted(() => window.addEventListener('resize', onResize));
    onBeforeUnmount(() => { window.removeEventListener('resize', onResize); if (ro) ro.disconnect(); });
    function toStart() { if (!wrapEl) return; wrapEl.scrollTop = st.flow === 'down' ? 0 : wrapEl.scrollHeight; }
    function toY(y) {
      if (!wrapEl || !canvas.value) return;
      const H = canvas.value.H;
      wrapEl.scrollTop = st.flow === 'down' ? Math.max(0, (H - y) * st.scale - wrapEl.clientHeight * 0.65) : Math.max(0, y * st.scale - wrapEl.clientHeight * 0.35);
    }
    function toNow() { const c = canvas.value; if (c) toY(shownN.value ? c.ys[shownN.value - 1] : c.dirY); }

    // ── controls ──
    function setView(v) { st.view = v; savePrefs(); nextTick(toStart); }
    function setFlow(f) { st.flow = f; savePrefs(); nextTick(toStart); }
    function toggleMode() { st.mode = st.mode === 'overview' ? 'detail' : 'overview'; st.scale = 1; savePrefs(); nextTick(toStart); }
    function zoom(f) { if (st.mode === 'overview') { st.mode = 'detail'; savePrefs(); } st.scale = Math.min(1.4, Math.max(0.45, +(st.scale * f).toFixed(2))); }
    function play() {
      clearInterval(timer); st.now = 0; st.focus = ''; st.at = '';
      nextTick(toStart);
      timer = setInterval(() => {
        st.now++;
        const e = P.value && P.value.E[st.now - 1];
        if (st.view === 'list' && e && !['start', 'end'].includes(e.k)) st.at = e.a;
        nextTick(() => { if (st.view === 'canvas') toNow(); });
        if (!P.value || st.now >= P.value.E.length) { clearInterval(timer); st.now = Infinity; }
      }, 700);
    }
    function onCanvasClick(ev) {
      if (moved) return;
      const f = ev.target.closest('[data-focus]');
      if (f) { st.focus = st.focus === f.dataset.focus ? '' : f.dataset.focus; return; }
      if (!ev.target.closest('.lv-nd')) st.focus = '';
    }
    function onCanvasKey(ev) { if ((ev.key === 'Enter' || ev.key === ' ') && ev.target.dataset && ev.target.dataset.focus) { ev.preventDefault(); st.focus = ev.target.dataset.focus; } }
    function detail(id) {
      st.mode = 'detail'; st.scale = 1; savePrefs();
      nextTick(() => { const c = canvas.value; if (!c || !wrapEl) return; toY(id === P.value.dir ? c.dirY : c.ys[startedAt(id)]); wrapEl.scrollLeft = Math.max(0, laneX(P.value.agents[id].lane || 0) - wrapEl.clientWidth / 2); });
    }
    function asList(id) { st.at = id; setView('list'); }
    // drag to pan
    let sx = 0, sy = 0, sl = 0, stp = 0, down = false;
    function onDown(e) { if (e.pointerType !== 'mouse' || !wrapEl) return; down = true; moved = false; sx = e.clientX; sy = e.clientY; sl = wrapEl.scrollLeft; stp = wrapEl.scrollTop; }
    function onMove(e) { if (!down) return; const dx = e.clientX - sx, dy = e.clientY - sy; if (Math.abs(dx) + Math.abs(dy) > 4) moved = true; wrapEl.scrollLeft = sl - dx; wrapEl.scrollTop = stp - dy; }
    function onUp() { down = false; setTimeout(() => { moved = false; }, 0); }
    onMounted(() => { window.addEventListener('pointermove', onMove); window.addEventListener('pointerup', onUp); });
    onBeforeUnmount(() => { window.removeEventListener('pointermove', onMove); window.removeEventListener('pointerup', onUp); });

    // ── legend and colours (only for this viewer) ──
    const rootCss = () => getComputedStyle(document.documentElement);
    // any CSS colour → the six-digit form a colour input needs (the canvas writes it that way)
    const toHex = v => { const c = document.createElement('canvas').getContext('2d'); c.fillStyle = 'gray'; c.fillStyle = v || 'gray'; return c.fillStyle; };
    function applyColors() {
      const s = document.documentElement.style;
      for (const k of KINDS) { if (k === 'file') continue; if (st.colors[k]) s.setProperty('--k-' + k, st.colors[k]); else s.removeProperty('--k-' + k); }
      store(COLORS, st.colors);
    }
    const colorOf = k => { void st.colors[k]; return toHex(rootCss().getPropertyValue('--k-' + k).trim()); };
    function setColor(k, v) { st.colors = { ...st.colors, [k]: v }; applyColors(); }
    function preset(name) {
      if (name === 'ruhig') { const n = toHex(rootCss().getPropertyValue('--text-3').trim()); st.colors = { flow: n, skill: n, mcp: n, hook: n, conv: n }; } else st.colors = {};
      applyColors();
    }
    onMounted(applyColors);

    // ── list ──
    const listAt = computed(() => (P.value ? st.at && P.value.agents[st.at] ? st.at : P.value.dir : ''));
    const listRows = computed(() => {
      if (!P.value || st.view !== 'list') return [];
      const rows = seen().filter(e => e.a === listAt.value && e.k !== 'end');
      return st.flow === 'up' ? rows.reverse() : rows;
    });
    const crumbs = computed(() => {
      if (!P.value) return [];
      const out = []; for (let x = st.view === 'list' ? listAt.value : (st.focus || P.value.dir); x; x = P.value.agents[x] && P.value.agents[x].parent) { out.unshift(x); if (x === P.value.dir) break; }
      return out;
    });
    function rowText(e) {
      const s = e.s;
      if (e.k === 'MCP') return { k: 'MCP', b: s.id + ' › ' + (s.tool || ''), small: '' };
      if (e.k === 'Hook') return { k: t('lv.k.hook'), b: s.name || s.id, small: s.text || '', r: t('lv.res.' + (s.result || 'ok')), cls: s.result === 'block' ? 'bad' : s.result === 'tell' ? 'warn' : 'ok' };
      if (e.k === 'Skill') return { k: t('lv.k.skill'), b: s.id, small: s.datei || (s.via === 'aufruf' ? t('lv.via.call') : '') };
      if (e.k === 'Konv') return { k: t('lv.k.' + s.art), b: s.id, small: (s.datei || '') + (s.via === 'shell' ? ' · ' + t('lv.via.shell') : '') };
      if (e.k === 'schreibt') return { k: t('lv.k.write'), b: base(s.id), small: s.id };
      if (e.k === 'shell') return { k: t('lv.k.shell'), b: s.id, small: '' };
      if (e.k === 'Aufgabe') return { k: t('lv.k.task'), b: t('lv.moved', { to: stepName(s.to) }), small: s.id };
      return { k: ['agent', 'workflow', 'task', 'doc'].includes(s.art) ? t('lv.k.' + s.art) : t('lv.k.read'), b: s.art === 'task' ? s.id : base(s.datei || s.id), small: s.datei || '' };
    }

    // ── sessions list ──
    const groups = computed(() => {
      void st.tick;
      const day = d => { const x = new Date(d); return new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime(); };
      const today = day(Date.now()), out = { today: [], yesterday: [], older: [] };
      const q = st.q.trim().toLowerCase();
      const hit = s => !q || [s.task, s.src, SRC[s.src], s.id, clock(s.from), new Date(s.from).toLocaleDateString()].join(' ').toLowerCase().includes(q);
      for (const s of st.sessions.filter(hit)) { const d = day(s.to || s.from); (d === today ? out.today : d === today - 86400000 ? out.yesterday : out.older).push(s); }
      return ['today', 'yesterday', 'older'].filter(k => out[k].length).map(k => ({ key: k, items: out[k] }));
    });
    const running = s => { void st.tick; return !s.ended && Date.now() - Date.parse(s.to) < LIVE_MS; };
    watch(() => st.view, () => nextTick(measure));
    // the agent panel and the legend are layers (core/layers.js): Esc closes them first, only then Esc leaves Live;
    // a click beside the legend closes it (the panel closes by a click on the empty canvas, onCanvasClick)
    const legendEl = ref(null), infoBtn = ref(null);
    useLayer(() => !!st.focus, () => { st.focus = ''; });
    useLayer(() => st.legend, () => { st.legend = false; }, { el: legendEl, keep: [infoBtn], outside: true });

    return { fromTree, legendEl, infoBtn, aiAgent, aiStart, aiTile, aiLine, missing, wtClass, weightOfStep, t, st, SRC, open, pick, P, canvas, cvStyle, sizeStyle, setWrap, toStart, toNow, setView, setFlow, toggleMode, zoom, play, onCanvasClick, onCanvasKey, onDown, detail, asList,
      KINDS, colorOf, setColor, preset, listAt, listRows, crumbs, rowText, groups, running, status, stLabel, nameOf, summary, clock, kidsOf, visible, esc };
  },
  template: `
  <section class="lv">
    <div v-if="!embedded" class="ag-head"><h3 class="h">{{ t('lv.title') }}</h3><p class="p">{{ t('lv.sub') }}</p></div>
    <p v-if="st.error" class="err">{{ st.error }}</p>
    <p v-else-if="st.loading && !st.sessions.length" class="tf-empty framed" role="status">{{ t('ds.loading') }}</p>
    <p v-else-if="!st.loading && !st.on" class="tf-empty framed">{{ t('lv.off') }}</p>
    <p v-else-if="!st.loading && !st.sessions.length" class="tf-empty framed">{{ t('lv.empty') }}</p>

    <div v-if="st.sessions.length" class="lv-body" :class="{ solo: !!session || fromTree }">
      <aside v-if="!session && !fromTree" class="lv-side" :aria-label="t('lv.sessions')">
        <label class="search ue-lvq"><Icon name="search" /><input :id="'lv-q-' + (session || 'all')" v-model="st.q" type="search" :placeholder="t('lv.search')" :aria-label="t('lv.search')" autocomplete="off"></label>
        <template v-for="g in groups" :key="g.key">
          <small>{{ t('lv.' + g.key) }}</small>
          <button v-for="s in g.items" :key="s.id" type="button" class="lv-sess" :class="{ on: s.id === st.id }" @click="pick(s.id)">
            <b><span class="lv-st" :class="running(s) ? 'run' : 'done'" :aria-label="t(running(s) ? 'lv.st.run' : 'lv.st.done')"></span>{{ s.task || t('lv.noTask') }}</b>
            <span>{{ (SRC[s.src] || s.src) + ' · ' + clock(s.from) + (s.agents ? ' · ' + t('lv.agents', { n: s.agents }) : '') }}</span>
          </button>
        </template>
      </aside>

      <div v-if="P" class="lv-main">
        <div class="lv-top">
          <nav class="lv-crumb" :aria-label="t('lv.level')">
            <span>{{ st.sess.board ? (st.sess.boardName ? t('lv.boardTeam', { name: st.sess.boardName }) : t('lv.board')) : (st.sess.task || t('lv.noTask')) }}</span>
            <template v-for="(c, i) in crumbs" :key="c"><span>›</span>
              <button v-if="i < crumbs.length - 1" type="button" @click="st.view === 'list' ? st.at = c : st.focus = (c === P.dir ? '' : c)">{{ nameOf(c) }}</button>
              <span v-else class="cur">{{ nameOf(c) }}</span>
            </template>
          </nav>
          <span v-if="st.sess.lauf" class="lv-saved" :title="st.sess.lauf">{{ t('lv.saved') }} <code>{{ st.sess.lauf.split('/').slice(-3).join('/') }}</code></span>
          <div class="lv-ctl">
            <div class="seg" role="radiogroup" :aria-label="t('lv.direction')"><button type="button" role="radio" :aria-checked="String(st.flow === 'up')" @click="setFlow('up')">{{ t('lv.flow.up') }}</button><button type="button" role="radio" :aria-checked="String(st.flow === 'down')" @click="setFlow('down')">{{ t('lv.flow.down') }}</button></div>
            <div class="seg" role="radiogroup" :aria-label="t('lv.viewLabel')"><button type="button" role="radio" :aria-checked="String(st.view === 'canvas')" @click="setView('canvas')">{{ t('lv.view.canvas') }}</button><button type="button" role="radio" :aria-checked="String(st.view === 'list')" @click="setView('list')">{{ t('lv.view.list') }}</button></div>
            <button type="button" class="btn sm" @click="play">{{ t('lv.play') }}</button>
          </div>
        </div>

        <div v-if="st.view === 'canvas'" class="lv-box">
          <div class="lv-wrap" :ref="setWrap" @pointerdown="onDown" @click="onCanvasClick" @keydown="onCanvasKey">
            <div class="lv-size" :style="sizeStyle"><div class="lv-cv" :class="{ compact: st.mode === 'overview', down: st.flow === 'down' }" :style="cvStyle" v-html="canvas ? canvas.html : ''"></div></div>
          </div>
          <div v-if="st.focus && P.agents[st.focus]" class="lv-panel">
            <div class="lv-row"><span class="lv-ai-n"><span v-html="aiTile(aiAgent(st.focus), 'chip')"></span><b>{{ nameOf(st.focus) }}</b></span><button type="button" class="icon-btn ue-x" :aria-label="t('lv.close')" :title="t('lv.close')" @click="st.focus = ''"><Icon name="close" /></button></div>
            <div class="lv-row"><span class="lv-st" :class="status(st.focus)">{{ stLabel(status(st.focus)) }}</span><small class="lv-ai-l">{{ aiLine(aiAgent(st.focus)) }}</small></div>
            <div class="lv-sum" v-html="summary(st.focus)"></div>
            <div v-if="missing(st.focus).length" class="lv-miss"><small>{{ t('lv.wt.fehlt') }}</small>
              <span v-for="w in missing(st.focus)" :key="w.key"><span>{{ t('lv.k.' + w.art) }} <b>{{ w.id }}</b></span><span class="lv-wt" :class="wtClass(w)">{{ t(w.level === 'must' ? 'lv.wt.lvl.must' : 'lv.wt.lvl.should') }}</span></span></div>
            <div v-if="kidsOf(st.focus).length" class="lv-kids">{{ t('lv.kids', { names: kidsOf(st.focus).map(nameOf).join(', ') }) }}</div>
            <div class="lv-acts"><button v-if="st.mode === 'overview'" type="button" class="btn sm" @click="detail(st.focus)">{{ t('lv.mode.detail') }}</button><button type="button" class="btn sm" @click="asList(st.focus)">{{ t('lv.asList') }}</button></div>
          </div>
          <div v-if="st.legend" ref="legendEl" class="lv-pop" role="dialog" :aria-label="t('lv.legend')">
            <div class="lv-row"><b>{{ t('lv.legend.title') }}</b><button type="button" class="icon-btn ue-x" :aria-label="t('lv.close')" :title="t('lv.close')" @click="st.legend = false"><Icon name="close" /></button></div>
            <div v-for="k in KINDS" :key="k" class="lv-lrow"><span class="lv-shp" :class="k"></span><span><b>{{ t('lv.legend.' + k) }}</b><small>{{ t('lv.legend.' + k + '.how') }}</small></span>
              <input v-if="k !== 'file'" :id="'lv-col-' + k" type="color" :value="colorOf(k)" :aria-label="t('lv.colorFor', { name: t('lv.legend.' + k) })" @input="setColor(k, $event.target.value)"><span v-else></span></div>
            <div class="lv-lstates"><span class="b">{{ t('lv.res.block') }}</span><span class="g">{{ t('lv.res.tell') }}</span><span class="o">{{ t('lv.res.ok') }}</span><span>{{ t('lv.legend.open') }}</span></div>
            <div class="lv-acts"><button type="button" class="btn sm" @click="preset('bunt')">{{ t('lv.legend.bunt') }}</button><button type="button" class="btn sm" @click="preset('ruhig')">{{ t('lv.legend.ruhig') }}</button></div>
            <p class="lv-note">{{ t('lv.legend.note') }}</p>
          </div>
          <div class="lv-tools">
            <button type="button" class="wide" @click="toggleMode">{{ st.mode === 'overview' ? t('lv.mode.detail') : t('lv.mode.overview') }}</button>
            <button type="button" class="wide" @click="toNow">{{ t('lv.now') }}</button>
            <button type="button" class="wide" @click="toStart">{{ t('lv.start') }}</button>
            <button ref="infoBtn" type="button" class="lv-info" :aria-expanded="String(st.legend)" :aria-label="t('lv.legend')" @click="st.legend = !st.legend">i</button>
            <button type="button" :aria-label="t('lv.zoomOut')" @click="zoom(1 / 1.15)">−</button>
            <button type="button" :aria-label="t('lv.zoomIn')" @click="zoom(1.15)">+</button>
          </div>
        </div>

        <div v-else class="lv-list">
          <div class="lv-lhead"><span v-html="aiTile(aiAgent(listAt), 'chip')"></span><h4>{{ nameOf(listAt) }}</h4><small class="lv-ai-l">{{ aiLine(aiAgent(listAt)) }}</small><span class="lv-st" :class="status(listAt)">{{ stLabel(status(listAt)) }}</span></div>
          <div class="lv-steps">
            <template v-for="e in listRows" :key="e.n">
              <div v-if="e.k === 'start'" class="lv-ev agent"><time>{{ clock(e.t) }}</time>
                <button type="button" class="lv-card" :class="e.child ? status(e.child) : 'wait'" :disabled="!e.child" @click="e.child && (st.at = e.child)">
                  <span class="lv-n"><span class="lv-k">{{ t('lv.starts') }}</span><span v-html="aiTile(aiStart(e), 'mark')"></span><b>{{ e.child ? nameOf(e.child) : e.name }}</b><span class="lv-st" :class="e.child ? status(e.child) : 'wait'">{{ stLabel(e.child ? status(e.child) : 'wait') }}</span></span>
                  <span v-if="e.child" class="lv-sum" v-html="summary(e.child)"></span>
                </button></div>
              <div v-else class="lv-ev" :class="rowText(e).cls"><time>{{ clock(e.t) }}</time><span class="lv-k">{{ rowText(e).k }}</span>
                <span class="lv-t"><b>{{ rowText(e).b }}<span v-if="e.s && weightOfStep(e.a, e.s)" class="lv-wt" :class="wtClass(weightOfStep(e.a, e.s))">{{ t(weightOfStep(e.a, e.s).level === 'must' ? 'lv.wt.lvl.must' : 'lv.wt.lvl.should') }}</span></b><small v-if="rowText(e).small">{{ rowText(e).small }}</small></span>
                <span v-if="rowText(e).r" class="lv-r">{{ rowText(e).r }}</span><span v-else></span></div>
            </template>
            <p v-if="!listRows.length" class="tf-empty">{{ t('lv.nothing', { name: nameOf(listAt) }) }}</p>
          </div>
        </div>
      </div>
    </div>
  </section>`,
};
