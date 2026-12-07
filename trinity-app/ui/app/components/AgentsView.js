import { Icon } from './Icon.js';
import { reactive, computed, watch, onMounted, onBeforeUnmount, ref, nextTick } from 'vue';
import PlatformUpdateHint from './PlatformUpdateHint.js';   // G: „Update auf vN“ on the card
import { choiceOf, fromChoice } from '../core/weights.js';
import { t, tw } from '../core/i18n.js';
import { tools, loadWorkflowStarts, workflowRoleHistory, workflowSessionFiles, workflowStartAction, workflowSessionLabel, workflowError, delegateSessions, delegateFixed } from '../core/tools.js';
import DialogShell from './DialogShell.js';
import { api } from '../core/api.js';
import { onLive, onShow } from '../core/live.js';
import { mdToHtml } from '../core/tasks.js';
import { app, openSettings } from '../core/store.js';
import { usePageFrame } from '../core/frame.js';
import ModulePick from './ModulePick.js';
import DocPick from './DocPick.js';
import ConventionPick from './ConventionPick.js';
import HookPick from './HookPick.js';
import McpPick from './McpPick.js';
import WeightPick from './WeightPick.js';
import WeightBadge from './WeightBadge.js';
import UsageBadge from './UsageBadge.js';
import AgentFilesView from './AgentFilesView.js';
import AgentFormatsView from './AgentFormatsView.js';
import AgentRunnersView from './AgentRunnersView.js';
import AgentStoragesView from './AgentStoragesView.js';
import AgentRunsView from './AgentRunsView.js';
import { useAgentRuns, useAgentResults } from '../core/agent-runs.js';
import PageHead from './PageHead.js';
import RegistryHint from './RegistryHint.js';
import RegistryEntry from './RegistryEntry.js';
import SearchBar from './SearchBar.js';
import StateLine from './StateLine.js';
import ModeSeg from './ModeSeg.js';
import ChangePanel from './ChangePanel.js';
import ConfirmRow from './ConfirmRow.js';
import SegButton from './SegButton.js';
import DeleteAsk from './DeleteAsk.js';
import { useDelete, askFor, runDelete, usedLine, keepLine } from '../core/delete.js';
import { useUnsaved, leaveOk } from '../core/leave.js';
import AiMark from './AiMark.js';
import AgentCard, { cardValue } from './AgentCard.js';
import AgentPlaybook from './AgentPlaybook.js';
import AgentChat from './AgentChat.js';
import { aiOf, aiLine } from '../core/ai-models.js';
import { SIDES, NORM, ROUTES, len, route } from '../core/wires.js';
import PuzzleAgentMark from './PuzzleAgentMark.js';
import PuzzleIcon from './PuzzleIcon.js';
import PuzzleIconField from './PuzzleIconField.js';

/**
 * Brain › Agents: Agent-Teams | Agents | Runs | PFC (the files each AI reads first, AgentFilesView).
 * „Agent-Teams“ is the name the person sees; files, ids and actions keep „workflow“ (agents/workflows/, trinity_tool workflow).
 * An agent has its Delegierte (engine/lib/delegates.js): the agents it may hand work to, each with its session
 * (Neu · Letzte fortsetzen · Fest); in an agent team a role's session is „Vorgabe“ (what that agent says) unless changed.
 * A workflow opens in an editor: name, description and when to use it on top; below a
 * canvas where agent blocks are dropped and connected — "danach" (order, a pointer back
 * is a loop) or "leitet" (one agent watches and directs others). Every box has a circle on
 * each side; a line docks at the circles it was drawn between, and a click on it opens a
 * small panel (relation, color, curved/straight/angled/free with bend points). The canvas
 * zooms and pans. Besides "danach" and "leitet", own relations can be added above the
 * canvas; each line shows its relation in the middle. The text the AI follows is written by the server from the drawing
 * (engine/lib/workflows.js) and shown live; an own text can be written into it by hand.
 * Design standard: a workflow and an agent have „Lesen · Bearbeiten“ at the top right (Lesen = look
 * without dragging or typing); saving goes through the ChangePanel; Entfernen asks in the row; leaving
 * with unsaved changes asks first (core/leave.js).
 */

const W = 200, H = 60, GRID = 20, ZMIN = 0.25, ZMAX = 2.5;
const COLORS = ['wire-1', 'wire-2', 'wire-3', 'wire-4', 'wire-5', 'wire-6'];   // theme tokens (themes/*.json)
const slug = s => s.toLowerCase().replace(/ä/g, 'ae').replace(/ö/g, 'oe').replace(/ü/g, 'ue').replace(/ß/g, 'ss')
  .replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 60) || 'workflow';
const clone = x => JSON.parse(JSON.stringify(x));

export default {
  components: { AgentCard, AgentPlaybook, AgentChat, AgentRunnersView, AgentStoragesView, Icon, DialogShell, RegistryHint, RegistryEntry, PuzzleIconField, PuzzleIcon, PuzzleAgentMark, PlatformUpdateHint, AgentFilesView, AgentRunsView, AgentFormatsView, AiMark, WeightPick, WeightBadge, UsageBadge, ModulePick, DocPick, ConventionPick, HookPick, McpPick, PageHead, SearchBar, StateLine, ModeSeg, ChangePanel, SegButton, DeleteAsk, ConfirmRow },
  setup() {
    const st = reactive({ roleInfo: {}, loading: true, error: '', agents: [], workflows: [], wts: {}, tab: 'workflows',
      open: null, was: null, mode: 'next', sel: null, text: '', head: '', flow: '', textTab: 'text', relEdit: null, msg: '', dirty: false, temp: '',
      q: '', adding: false, newName: '', newDesc: '', addErr: '',
      wq: '', aq: '', dq: '', agent: null, agentMsg: '', agentBad: false, agentFrom: 'list', wfMode: 'read', agentMode: 'read', grp: {}, modelOther: false, chat: false, focus: '', talk: { log: [], session: '' }, first: '', firstText: '', pending: false, orig: null, asking: false, saving: false, agentBase: '', bad: false,
      opts: { skills: [], rules: [], modules: [], docs: [], conventions: [], hooks: [], tools: [], mcp: [], models: ['inherit'] }, skq: '', rq: '', rtag: '' });
    const svg = ref(null);
    const agentRuns = useAgentRuns();
    const agentResults = useAgentResults();
    // the bell opens a run while this page is already open: to Läufe (AgentRunsView opens the run itself)
    watch(() => app.agentRunOpen, v => { if (v) st.tab = 'runs'; });

    async function load() {
      try { const r = await api.agents(); st.agents = r.agents; st.workflows = r.workflows; st.wts = r.weights || {}; st.error = ''; }
      catch (e) { st.error = e.message; } finally { st.loading = false; }
    }
    onMounted(load);
    // opened from elsewhere (a module's "Genutzt von"): straight on that agent
    // a workflow on the canvas takes the whole width; lists and an agent stay in the reading column (core/frame.js)
    usePageFrame(() => (st.open ? 'full' : ''));
    onMounted(() => { if (app.agentRunOpen) st.tab = 'runs'; if (app.agentsTab) { st.tab = app.agentsTab; app.agentsTab = ''; } if (app.agentOpen) { const n = app.agentOpen; app.agentOpen = ''; st.tab = 'agents'; st.agentFrom = 'list'; openAgent(n); } });
    onMounted(async () => { try { st.roleInfo = await api.agentRoles(); } catch { st.roleInfo = {}; } });
    onMounted(async () => { try { st.opts = { skills: [], rules: [], modules: [], docs: [], conventions: [], hooks: [], tools: [], mcp: [], models: ['inherit'], ...(await api.agentOptions()) }; } catch { /* the lists stay empty */ } });
    onLive(() => { if (!st.open && !st.agent) load(); });
    // asked from elsewhere (Übersicht › Graph, trinity_show): a workflow by its id ("workflow:<id>"), else an agent by name
    onShow('agents', async id => {
      if (id === ':new-workflow') { st.tab = 'workflows'; create(); return; }
      if (id === ':new-agent') { st.tab = 'agents'; newAgent(); return; }
      if (!st.agents.length && !st.workflows.length) await load();
      // trinity_show sends a workflow's id as it is (puzzle workflows → this tab); an agent of that name wins
      const wid = id.startsWith('workflow:') ? id.slice(9) : (!st.agents.some(x => x.name === id) ? id : '');
      const w = wid && st.workflows.find(x => x.id === wid);
      if (w) { st.tab = 'workflows'; edit(w); return; }
      if (id.startsWith('workflow:')) return;
      st.tab = 'agents'; st.agentFrom = 'list'; openAgent(id);
    });   // never pull the floor away while someone draws

    const role = name => st.agents.find(a => a.name === name)?.description || '';
    // what Trinity brings says „mit Trinity“ like a skill; an own agent of its name is the project's copy of it
    const originLabel = a => (a.origin !== 'own' ? t('ag.origin.trinity') : a.overrides ? t('ag.origin.copy') : t('ag.origin.own'));
    // a role of an area lies in the app, outside the project: shown from trinity-app/ on, not as ../../… (the whole path on hover)
    const shortFile = f => { const s = String(f || ''); if (!s.startsWith('../')) return s; const i = s.indexOf('trinity-app/'); return i >= 0 ? s.slice(i) : s.split('/').slice(-3).join('/'); };
    const fileOf = () => `trinity-brain/agents/workflows/${slug(st.open?.name || '')}.md`;

    function edit(wf) {
      st.open = { notes: '', relations: [], ...clone(wf) }; st.was = wf.id; st.sel = null; st.msg = ''; st.dirty = false; st.text = ''; st.wfMode = 'read'; st.asking = false; st.bad = false;
      nextTick(fitView);
    }
    function create() {
      st.open = { id: '', name: tw('ag.newName'), description: '', when: '', notes: '', relations: [], nodes: [], edges: [] };
      st.was = null; st.sel = null; st.msg = ''; st.dirty = true; st.text = ''; st.wfMode = 'edit'; st.asking = false; st.bad = false;
      nextTick(fitView);
    }
    // back (BackLink asks itself) and Abbrechen (asks here) — unsaved changes are never dropped silently
    function close() { st.open = null; st.msg = ''; st.asking = false; load(); }
    async function cancelWf() { if (await leaveOk()) close(); }
    async function setWfMode(m) {
      if (m === 'read' && st.dirty) {
        if (!(await leaveOk())) return;
        if (st.was) { const w = st.workflows.find(x => x.id === st.was); if (w) { edit(w); return; } }
        close(); return;
      }
      st.sel = null; st.wfMode = m;
    }

    // the text for the AI, from the server, a moment after each change
    let timer = null;
    watch(() => st.open && JSON.stringify(st.open), v => {
      if (!v) return;
      clearTimeout(timer);
      timer = setTimeout(async () => { try { const r = await api.agentFlowPreview(st.open); st.text = r.text || ''; st.head = r.head || ''; st.flow = r.flow ?? r.text ?? ''; } catch { /* keep the last one */ } }, 150);
    }, { immediate: true });
    watch(() => st.open && JSON.stringify([st.open.name, st.open.description, st.open.when, st.open.notes, st.open.relations, st.open.nodes, st.open.edges, st.open.start]), (v, old) => { if (old) st.dirty = true; });

    async function save(commit = true) {
      const wf = { ...st.open, id: slug(st.open.name) };
      st.saving = true;
      let r;
      try { r = await api.agentFlowSave(wf, st.was, commit); } finally { st.saving = false; }
      if (!r.ok) { st.msg = t('ag.saveFail', { err: r.error }); st.bad = true; return; }
      st.open.id = wf.id; st.was = wf.id; st.dirty = false; st.bad = false;
      st.msg = (commit ? t('ag.saved', { file: fileOf() }) : t('ds.br.savedOnly')) + (commit && r.error === 'staged' ? ' ' + t('ag.notCommitted') : '');
      load();
      void loadWorkflowStarts();
    }
    // Entfernen asks in the row first (ConfirmRow); only „Entfernen“ there removes and commits
    async function remove() {
      st.asking = false;
      if (st.was) await api.agentFlowRemove(st.was);
      st.dirty = false; st.open = null; st.msg = t('ag.removed'); load();
    }

    // ── the drawing ──
    const nodeBy = id => st.open.nodes.find(n => n.id === id);
    const plan = computed(() => {
      if (!st.open) return { level: {}, inFlow: new Set(), leaders: new Set() };
      const nexts = st.open.edges.filter(e => e.type === 'next');
      const leaders = new Set(st.open.edges.filter(e => e.type === 'lead').map(e => e.from));
      const inFlow = new Set(st.open.nodes.filter(n => !leaders.has(n.id) || nexts.some(e => e.from === n.id || e.to === n.id)).map(n => n.id));
      const order = [...st.open.nodes].sort((a, b) => a.x - b.x || a.y - b.y).map(n => n.id).filter(id => inFlow.has(id));
      const level = {}, queue = order.filter(id => !nexts.some(e => e.to === id));
      if (!queue.length && order.length) queue.push(order[0]);
      queue.forEach(id => { level[id] = 0; });
      for (let i = 0; i < queue.length; i++) for (const e of nexts.filter(x => x.from === queue[i])) {
        if (level[e.to] === undefined) { level[e.to] = level[queue[i]] + 1; queue.push(e.to); }
      }
      return { level, inFlow, leaders };
    });
    const pureLead = n => plan.value.leaders.has(n.id) && !st.open.edges.some(e => e.type === 'next' && (e.from === n.id || e.to === n.id));
    // Gewichtung on the drawing: per box what applies to its agent (with the step's own exceptions),
    // the strongest level, how many, and the list as a tooltip
    const applied = n => {
      const list = (st.wts[n.agent] || []).map(x => ({ ...x }));
      for (const [k, w] of Object.entries(n.weights || {})) {
        const [art, ...rest] = k.split(':'), i = list.findIndex(x => x.key === k), x = { key: k, art, id: rest.join(':'), ...w };
        if (i >= 0) list[i] = x; else list.push(x);
      }
      return list.filter(x => x.level === 'must' || x.level === 'should');
    };
    const wtBadges = computed(() => {
      const out = {};
      for (const n of (st.open ? st.open.nodes : [])) {
        const list = applied(n);
        if (!list.length) continue;
        const must = list.filter(x => x.level === 'must'), top = must.length ? must : list;
        const label = t(must.length ? 'lv.wt.lvl.must' : 'lv.wt.lvl.should') + ' ' + top.length;
        out[n.id] = { cls: must.length ? (must.some(x => x.missing === 'block') ? 'must-block' : 'must-tell') : 'should', label, w: Math.round(label.length * 5.8 + 14),
          title: list.map(x => t('wt.art.' + x.art) + ' ' + x.id + ' – ' + t('wt.c.' + choiceOf(x))).join(String.fromCharCode(10)) };
      }
      return out;
    });
    // a selected box: its own exceptions, only for this agent in this workflow (node.weights)
    const selNode = computed(() => (st.open && st.sel && !st.sel.startsWith('e') ? st.open.nodes.find(n => n.id === st.sel) || null : null));
    // „Vorgabe“ first: what the agent of this team that delegates to the role says (one source: the agent)
    const startContexts = ['default', 'new', 'last', 'fixed', 'ask'];
    const startWindows = { console: 'tl.kind.shell', chat: 'pf.tab.chat' };
    const ownStart = ref({}), historyLoading = ref(false), historyError = ref('');
    const fixedEdits = ref({}), filePicker = ref(null), missingFolders = reactive({});
    watch([() => st.open, () => st.open?.id], async ([, id], _, onCleanup) => {
      ownStart.value = {};
      fixedEdits.value = {};
      historyError.value = '';
      historyLoading.value = !!id;
      if (id == null) return;
      void loadWorkflowStarts();
      if (!id) return;
      let active = true;
      onCleanup(() => { active = false; });
      try {
        const r = await workflowRoleHistory(id);
        if (active && r.ok) ownStart.value = r.roles;
        else if (active) historyError.value = r.error;
      } catch { if (active) historyError.value = 'net'; }
      finally { if (active) historyLoading.value = false; }
    });
    const startConfig = n => st.open.start?.roles?.[n.id] || {};
    const startToolOf = n => tools.workflowTools.find(x => x.id === startConfig(n).tool) || tools.workflowTools[0];
    const supportsContext = (ctx, tool) => ({
      default: true, last: !!(tool?.resume || tool?.cont), fixed: !!tool?.resume, ask: !!tool?.pick, new: true,
    })[ctx];
    function effectiveContext(ctx, tool) {
      if (supportsContext(ctx, tool)) return ctx;
      return supportsContext('last', tool) ? 'last' : 'new';
    }
    const startRole = computed(() => selNode.value ? startConfig(selNode.value) : {});
    const startTool = computed(() => selNode.value ? startToolOf(selNode.value) : null);
    const startContext = computed(() => effectiveContext(startRole.value.ctx || 'default', startTool.value));
    // the Vorgabe of a role: the agent in this team that delegates to its agent, and how ({ from, mode, fixed })
    const dlgCache = reactive({});
    function defaultOf(n) {
      if (!st.open || !n) return null;
      const from = st.open.nodes.filter(x => x.id !== n.id).map(x => st.agents.find(a => a.name === x.agent)).find(a => a && (a.delegates || []).includes(n.agent));
      if (!from) return null;
      const mode = (from.delegateSessions || {})[n.agent] || 'new';
      if (mode === 'fixed' && !(from.name in dlgCache)) {
        dlgCache[from.name] = {};
        delegateSessions(from.name).then(r => { if (r.ok) dlgCache[from.name] = Object.fromEntries(r.delegates.map(d => [d.name, d])); }).catch(() => {});
      }
      return { from: from.name, mode, fixed: mode === 'fixed' ? (dlgCache[from.name]?.[n.agent]?.fixed || '') : '' };
    }
    const roleDefault = computed(() => defaultOf(selNode.value));
    const fixedRole = computed(() => ownStart.value[selNode.value?.id] || {});
    const fixedEdit = computed(() => fixedEdits.value[selNode.value?.id]);
    const fixedValue = computed(() => fixedEdit.value?.value ?? (fixedRole.value.fixedFile || fixedRole.value.fixed || ''));
    const savedRole = computed(() => st.workflows.find(w => w.id === st.was)?.nodes.some(n => n.id === selNode.value?.id));
    const canBrowseFiles = computed(() => startTool.value?.files && !missingFolders[startTool.value.id]);
    watch([() => st.open, selNode, () => startTool.value?.id, startContext, () => st.wfMode], () => { filePicker.value = null; });

    function setStartBoard() {
      const s = st.open.start;
      st.open.start = { ...s, board: !s?.board };
    }
    function setStartRole(patch) {
      const start = (st.open.start ||= {});
      const roles = (start.roles ||= {});
      roles[selNode.value.id] = { ...startRole.value, ...patch };
    }
    function setStartTool(id) {
      const ctx = effectiveContext(startRole.value.ctx || 'default', tools.workflowTools.find(x => x.id === id));
      setStartRole({ tool: id, ctx, model: '' });
    }
    function editFixed(value) {
      const node = selNode.value.id;
      fixedEdits.value[node] = { value, error: '', saving: false };
    }
    async function setFixed(fixed) {
      if (!savedRole.value) return;
      const id = st.was, node = selNode.value.id, edits = fixedEdits.value;
      if (edits[node]?.saving || fixed === (fixedRole.value.fixedFile || fixedRole.value.fixed || '')) {
        if (!edits[node]?.saving) delete edits[node];
        return;
      }
      editFixed(fixed);
      const edit = edits[node];
      edit.saving = true;
      try {
        const r = await workflowStartAction('role', { id, node, fixed });
        if (!r.ok) { edit.error = r.error; return; }
        const role = r.workflows?.find(w => w.id === id)?.roles.find(role => role.node === node);
        const saved = role || (await workflowRoleHistory(id)).roles?.[node];
        if (!saved) { edit.error = 'net'; return; }
        if (fixedEdits.value !== edits) return;
        ownStart.value[node] = saved;
        delete edits[node];
      } catch { edit.error = 'net'; }
      finally { edit.saving = false; }
    }
    async function browseFiles() {
      const tool = startTool.value.id;
      filePicker.value = { loading: true };
      const picker = filePicker.value;
      try {
        const r = await workflowSessionFiles(tool);
        if (r.error === 'files') missingFolders[tool] = true;
        if (filePicker.value !== picker) return;
        if (r.error === 'files') filePicker.value = null;
        else Object.assign(picker, r);
      } catch { picker.error = 'net'; }
      finally { picker.loading = false; }
    }
    function chooseFile(file) {
      filePicker.value = null;
      void setFixed(file);
    }
    const fileSize = bytes => (bytes / 1024).toLocaleString(document.documentElement.lang || undefined, { maximumFractionDigits: 1 });
    function startSummary(n) {
      const config = startConfig(n), tool = startToolOf(n), dflt = (config.ctx || 'default') === 'default' ? defaultOf(n) : null;
      const asked = (config.ctx || 'default') === 'default' ? (dflt ? dflt.mode : 'last') : config.ctx;
      const ctx = tool ? effectiveContext(asked, tool) : asked;
      const fixed = dflt ? dflt.fixed : ownStart.value[n.id]?.fixed;
      const session = ctx === 'fixed' && fixed ? t('wfs.resumed', { id: fixed.slice(0, 4) }) : t('wfs.short.' + ctx);
      return [t(startWindows[config.win || 'console']), tool?.name || config.tool, config.model, session].filter(Boolean).join(' · ');
    }

    const stepKeys = computed(() => { const n = selNode.value; return n ? [...new Set([...(st.wts[n.agent] || []).map(x => x.key), ...Object.keys(n.weights || {})])] : []; });
    const baseOf = (agent, k) => { const x = (st.wts[agent] || []).find(w => w.key === k); return x && x.level !== 'may' ? x : null; };
    const stepWeight = k => { const w = (selNode.value.weights || {})[k]; return w ? choiceOf(w) : ''; };
    function setStepWeight(k, c) {
      const n = selNode.value, next = { ...(n.weights || {}) };
      if (!c) delete next[k]; else next[k] = fromChoice(c, { check: 'before-write', for: 'linked' });
      if (Object.keys(next).length) n.weights = next; else delete n.weights;
    }
    const roleShort = n => { const r = role(n.agent); return r.length > 30 ? r.slice(0, 29) + '…' : r; };

    // every box has a circle on each side; a line leaves and enters exactly at the circles it was drawn between
    const port = (n, s) => [n.x + W / 2 + NORM[s][0] * W / 2, n.y + H / 2 + NORM[s][1] * H / 2];
    function sidesOf(e, a, b) {
      if (e.fromSide && e.toSide) return [e.fromSide, e.toSide];
      // older lines without sides: the sides that face each other across the larger gap
      const dx = b.x - a.x, dy = b.y - a.y, gx = Math.abs(dx) - W, gy = Math.abs(dy) - H;
      const auto = gx + 40 >= gy ? (dx >= 0 ? ['r', 'l'] : ['l', 'r']) : (dy >= 0 ? ['b', 't'] : ['t', 'b']);
      return [e.fromSide || auto[0], e.toSide || auto[1]];
    }
    const f1 = v => Math.round(v * 10) / 10;
    const pf = p => `${f1(p[0])},${f1(p[1])}`;
    function geo(e) {
      const a = nodeBy(e.from), b = nodeBy(e.to);
      if (!a || !b) return { d: '', ar: '', mids: [], at: [0, 0] };
      const [s1, s2] = sidesOf(e, a, b);
      return route(port(a, s1), s1, port(b, s2), s2, e.route || 'curve', e.pts || []);
    }
    const geos = computed(() => (st.open ? st.open.edges.map(geo) : []));

    // ── view: zoom and pan; the canvas is as big as the drawing needs ──
    const view = reactive({ x: -40, y: -40, k: 1 });
    const size = reactive({ w: 800, h: 540 });
    const box = ref(null);
    const ro = typeof ResizeObserver === 'function' ? new ResizeObserver(() => { if (box.value) { size.w = box.value.clientWidth; size.h = box.value.clientHeight; } }) : null;
    watch(box, el => { ro?.disconnect(); if (el) { ro?.observe(el); size.w = el.clientWidth; size.h = el.clientHeight; } });
    const viewBox = computed(() => `${f1(view.x)} ${f1(view.y)} ${f1(size.w / view.k)} ${f1(size.h / view.k)}`);
    function zoomAt(k2, cx, cy) {
      k2 = Math.min(ZMAX, Math.max(ZMIN, k2));
      const r = box.value.getBoundingClientRect(), px = cx - r.left, py = cy - r.top;
      const wx = view.x + px / view.k, wy = view.y + py / view.k;
      view.k = k2; view.x = wx - px / k2; view.y = wy - py / k2;
    }
    function zoomBy(f) { const r = box.value.getBoundingClientRect(); zoomAt(view.k * f, r.left + r.width / 2, r.top + r.height / 2); }
    function fitView() {
      const ns = st.open?.nodes || [];
      if (!ns.length) { Object.assign(view, { x: -40, y: -40, k: 1 }); return; }
      const xs = [], ys = [];
      for (const n of ns) { xs.push(n.x, n.x + W); ys.push(n.y, n.y + H); }
      for (const e of st.open.edges) for (const p of e.pts || []) { xs.push(p[0]); ys.push(p[1]); }
      const x0 = Math.min(...xs) - 60, y0 = Math.min(...ys) - 60, bw = Math.max(...xs) + 60 - x0, bh = Math.max(...ys) + 60 - y0;
      const k = Math.min(1.2, Math.max(ZMIN, Math.min(size.w / bw, size.h / bh)));
      Object.assign(view, { k, x: x0 - (size.w / k - bw) / 2, y: y0 - (size.h / k - bh) / 2 });
    }
    function wheel(e) {
      // Ctrl/⌘ + wheel (and the touchpad pinch) zooms where the pointer is; the plain wheel scrolls the page
      if (!e.ctrlKey && !e.metaKey) return;
      e.preventDefault();
      zoomAt(view.k * Math.exp(-e.deltaY * 0.0015), e.clientX, e.clientY);
    }

    const toSvg = (cx, cy) => { const p = svg.value.createSVGPoint(); p.x = cx; p.y = cy; return p.matrixTransform(svg.value.getScreenCTM().inverse()); };
    const snap = (v, g = GRID) => Math.round(v / g) * g;
    let uid = 0;
    const newId = () => { let id; do { id = 'n' + Date.now().toString(36) + (++uid); } while (nodeBy(id)); return id; };

    // the circle the pointer is on or near — or, over a box, its nearest circle — so a line snaps at once
    function portAt(p, not) {
      const R = 30 / view.k;
      let best = null, bd = R;
      for (const n of st.open.nodes) {
        if (n.id === not) continue;
        for (const s of SIDES) { const d = len(port(n, s), [p.x, p.y]); if (d < bd) { bd = d; best = { id: n.id, side: s }; } }
      }
      if (best) return best;
      const n = st.open.nodes.find(m => m.id !== not && p.x >= m.x - 8 && p.x <= m.x + W + 8 && p.y >= m.y - 8 && p.y <= m.y + H + 8);
      if (!n) return null;
      const side = SIDES.reduce((a, s) => (len(port(n, s), [p.x, p.y]) < len(port(n, a), [p.x, p.y]) ? s : a), 't');
      return { id: n.id, side };
    }
    const hot = reactive({ id: '', side: '' });
    const isHot = (id, s) => hot.id === id && hot.side === s;

    // ── relations: "danach" and "leitet" always, own ones per workflow ──
    const rels = computed(() => [{ id: 'next', name: tw('ag.mode.next') }, { id: 'lead', name: tw('ag.mode.lead') }, ...(st.open?.relations || [])]);
    const relName = type => rels.value.find(r => r.id === type)?.name || type;
    const relClass = type => (type === 'next' ? '' : type === 'lead' ? 'lead' : 'rel' + (st.open.relations.find(r => r.id === type)?.dashed ? ' dashed' : ''));
    const lblW = type => Math.round(relName(type).length * 6.4 + 16);
    // a long agent name in a box ends in „…“ (the full name is in the box's title)
    let measure = null;
    function clip(name, room = W - 54 - 62) {
      const txt = String(name || '');
      if (!measure) { measure = document.createElement('canvas').getContext('2d'); measure.font = '600 13px ' + getComputedStyle(document.body).fontFamily; }
      if (measure.measureText(txt).width <= room) return txt;
      let lo = 0, hi = txt.length;
      while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (measure.measureText(txt.slice(0, mid) + '…').width <= room) lo = mid; else hi = mid - 1; }
      return txt.slice(0, lo) + '…';
    }
    function relNew() { st.relEdit = { id: '', name: '', dashed: false }; }
    function relOpen(id) { const r = st.open.relations.find(x => x.id === id); if (r) st.relEdit = { ...r }; }
    function relSave() {
      const r = st.relEdit, name = r.name.trim();
      if (!name) return;
      if (r.id) Object.assign(st.open.relations.find(x => x.id === r.id), { name, dashed: !!r.dashed });
      else {
        const base = 'r-' + slug(name).slice(0, 36);
        let id = base, i = 2;
        while (st.open.relations.some(x => x.id === id)) id = `${base}-${i++}`;
        st.open.relations.push({ id, name, dashed: !!r.dashed });
        setMode(id);
      }
      st.relEdit = null;
    }
    function relRemove() {
      const id = st.relEdit?.id;
      if (!id) return;
      // its lines go back to "danach" (unless that line is there already)
      st.open.edges = st.open.edges.filter(e => e.type !== id || !st.open.edges.some(x => x.type === 'next' && x.from === e.from && x.to === e.to));
      for (const e of st.open.edges) if (e.type === id) e.type = 'next';
      st.open.relations = st.open.relations.filter(x => x.id !== id);
      if (st.mode === id) st.mode = 'next';
      st.relEdit = null;
    }

    // ── the line chosen: its small panel ──
    const selEdge = computed(() => (st.open && st.sel?.startsWith('e') ? st.open.edges[+st.sel.slice(1)] || null : null));
    // its two ends, as grips: pulled onto another circle, the line docks there
    const relinking = ref(false);
    const ends = computed(() => {
      const e = selEdge.value, a = e && nodeBy(e.from), b = e && nodeBy(e.to);
      if (!a || !b) return null;
      const [s1, s2] = sidesOf(e, a, b);
      return { from: port(a, s1), to: port(b, s2) };
    });
    const pop = reactive({ x: 0, y: 0 });
    // the panel never covers the line or its two boxes (their ends must stay grabbable):
    // below them, else above, right, left — only if none fits, beside the point clicked
    const PW = 272, PH = 330, M = 12;
    const popStyle = computed(() => {
      const e = selEdge.value, a = e && nodeBy(e.from), b = e && nodeBy(e.to);
      const sx = x => (x - view.x) * view.k, sy = y => (y - view.y) * view.k;
      const clampX = x => Math.max(8, Math.min(size.w - PW - 8, x)), clampY = y => Math.max(8, Math.min(size.h - PH - 8, y));
      if (a && b) {
        const xs = [a.x, a.x + W, b.x, b.x + W, ...(e.pts || []).map(p => p[0])], ys = [a.y, a.y + H, b.y, b.y + H, ...(e.pts || []).map(p => p[1])];
        const x0 = sx(Math.min(...xs)), x1 = sx(Math.max(...xs)), y0 = sy(Math.min(...ys)), y1 = sy(Math.max(...ys)), cx = (x0 + x1) / 2 - PW / 2, cy = (y0 + y1) / 2 - PH / 2;
        if (y1 + M + PH <= size.h) return { left: clampX(cx) + 'px', top: y1 + M + 'px' };
        if (y0 - M - PH >= 0) return { left: clampX(cx) + 'px', top: y0 - M - PH + 'px' };
        if (x1 + M + PW <= size.w) return { left: x1 + M + 'px', top: clampY(cy) + 'px' };
        if (x0 - M - PW >= 0) return { left: x0 - M - PW + 'px', top: clampY(cy) + 'px' };
      }
      return { left: clampX(sx(pop.x) + 24) + 'px', top: clampY(sy(pop.y) - 60) + 'px' };
    });
    function setType(type) {
      const e = selEdge.value;
      if (!e || e.type === type || st.open.edges.some(x => x !== e && x.from === e.from && x.to === e.to && x.type === type)) return;
      e.type = type;
    }
    function setMode(m) { st.mode = m; if (selEdge.value) setType(m); }
    function setColor(c) { const e = selEdge.value; if (!e) return; if (c) e.color = c; else delete e.color; }
    function setRoute(r) {
      const e = selEdge.value;
      if (!e) return;
      if (r === 'custom' && !(e.pts || []).length) { const m = geo(e).mids[0]; e.pts = m ? [[snap(m[0], 10), snap(m[1], 10)]] : []; }
      if (r === 'curve') delete e.route; else e.route = r;
      if (r !== 'custom') delete e.pts;
    }
    function reverse() {
      const e = selEdge.value;
      if (!e || st.open.edges.some(x => x !== e && x.from === e.to && x.to === e.from && x.type === e.type)) return;
      [e.from, e.to] = [e.to, e.from];
      [e.fromSide, e.toSide] = [e.toSide, e.fromSide];
      if (!e.fromSide) delete e.fromSide;
      if (!e.toSide) delete e.toSide;
      if (e.pts) e.pts.reverse();
    }
    function dropBend(j) { const e = selEdge.value; if (e?.pts) e.pts.splice(j, 1); }

    let drag = null;
    const ghost = reactive({ on: false, x: 0, y: 0, ox: 0, oy: 0, name: '', role: '' });
    const grabbing = on => document.documentElement.classList.toggle('ag-grabbing', on);
    function down(e) {
      if (e.button > 0) return;
      const pal = e.target.closest('[data-pal]');
      if (pal) {
        // the box is held where it was grabbed, at the size it will have on the canvas
        const r = pal.getBoundingClientRect(), fx = (e.clientX - r.left) / r.width, fy = (e.clientY - r.top) / r.height;
        drag = { kind: 'pal', agent: pal.dataset.pal, sx: e.clientX, sy: e.clientY, fx, fy };
        Object.assign(ghost, { on: false, x: e.clientX, y: e.clientY, ox: fx * W * view.k, oy: fy * H * view.k, name: pal.dataset.pal, role: roleShort({ agent: pal.dataset.pal }) });
        e.preventDefault(); return;
      }
      if (!svg.value || !svg.value.contains(e.target)) return;
      if (st.wfMode === 'read') { drag = { kind: 'pan', sx: e.clientX, sy: e.clientY, vx: view.x, vy: view.y, moved: false }; grabbing(true); e.preventDefault(); return; }
      const p = toSvg(e.clientX, e.clientY);
      const h = e.target.closest('[data-handle]'), bend = e.target.closest('[data-bend]'), mid = e.target.closest('[data-mid]');
      const nd = e.target.closest('[data-node]'), ed = e.target.closest('[data-edge]'), grip = e.target.closest('[data-end]');
      if (grip && selEdge.value) { drag = { kind: 'relink', i: +st.sel.slice(1), end: grip.dataset.end }; relinking.value = true; grabbing(true); e.preventDefault(); return; }
      if (h) { drag = { kind: 'link', from: h.dataset.handle, side: h.dataset.side }; e.preventDefault(); return; }
      if (bend) { drag = { kind: 'bend', j: +bend.dataset.bend }; e.preventDefault(); return; }
      if (mid && selEdge.value) {
        // pulling the line in the middle bends it there: from now on it runs through own points
        const ed2 = selEdge.value, j = +mid.dataset.mid;
        if (ed2.route !== 'custom') { ed2.route = 'custom'; ed2.pts = []; }
        ed2.pts = ed2.pts || [];
        ed2.pts.splice(Math.min(j, ed2.pts.length), 0, [snap(p.x, 10), snap(p.y, 10)]);
        drag = { kind: 'bend', j: Math.min(j, ed2.pts.length - 1) }; e.preventDefault(); return;
      }
      if (nd) { const n = nodeBy(nd.dataset.node); st.sel = n.id; drag = { kind: 'move', n, dx: p.x - n.x, dy: p.y - n.y }; grabbing(true); e.preventDefault(); return; }
      if (ed) { st.sel = 'e' + ed.dataset.edge; pop.x = p.x; pop.y = p.y; return; }
      drag = { kind: 'pan', sx: e.clientX, sy: e.clientY, vx: view.x, vy: view.y, moved: false };
      grabbing(true); e.preventDefault();
    }
    function move(e) {
      if (!drag) return;
      if (drag.kind === 'pal') {
        if (!ghost.on && Math.abs(e.clientX - drag.sx) + Math.abs(e.clientY - drag.sy) > 4) { ghost.on = true; grabbing(true); }
        ghost.x = e.clientX; ghost.y = e.clientY; return;
      }
      if (drag.kind === 'pan') {
        if (Math.abs(e.clientX - drag.sx) + Math.abs(e.clientY - drag.sy) > 3) drag.moved = true;
        view.x = drag.vx - (e.clientX - drag.sx) / view.k; view.y = drag.vy - (e.clientY - drag.sy) / view.k; return;
      }
      const p = toSvg(e.clientX, e.clientY);
      if (drag.kind === 'move') { drag.n.x = snap(p.x - drag.dx); drag.n.y = snap(p.y - drag.dy); return; }
      if (drag.kind === 'bend') { const ed = selEdge.value; if (ed?.pts?.[drag.j]) ed.pts[drag.j] = [snap(p.x, 10), snap(p.y, 10)]; return; }
      if (drag.kind === 'link') {
        const a = nodeBy(drag.from), p1 = port(a, drag.side), n1 = NORM[drag.side], to = portAt(p, drag.from);
        Object.assign(hot, to || { id: '', side: '' });
        if (to) { const r = route(p1, drag.side, port(nodeBy(to.id), to.side), to.side); st.temp = r.d + ' ' + r.ar; }
        else { const k = Math.max(30, Math.min(140, len(p1, [p.x, p.y]) * 0.45)); st.temp = `M${pf(p1)} C${pf([p1[0] + n1[0] * k, p1[1] + n1[1] * k])} ${pf([p.x, p.y])} ${pf([p.x, p.y])}`; }
        return;
      }
      if (drag.kind === 'relink') {
        // one end stays where it is, the other follows the pointer and snaps to the next circle
        const ed = st.open.edges[drag.i], [s1, s2] = sidesOf(ed, nodeBy(ed.from), nodeBy(ed.to));
        const keepTo = drag.end === 'from', fixId = keepTo ? ed.to : ed.from, fixSide = keepTo ? s2 : s1, fp = port(nodeBy(fixId), fixSide), fn = NORM[fixSide];
        const at = portAt(p, fixId);
        Object.assign(hot, at || { id: '', side: '' });
        if (at) {
          const ap = port(nodeBy(at.id), at.side);
          const r = keepTo ? route(ap, at.side, fp, fixSide, ed.route || 'curve', ed.pts || []) : route(fp, fixSide, ap, at.side, ed.route || 'curve', ed.pts || []);
          st.temp = r.d + ' ' + r.ar;
        } else { const k = Math.max(30, Math.min(140, len(fp, [p.x, p.y]) * 0.45)); st.temp = `M${pf(fp)} C${pf([fp[0] + fn[0] * k, fp[1] + fn[1] * k])} ${pf([p.x, p.y])} ${pf([p.x, p.y])}`; }
      }
    }
    function up(e) {
      if (!drag) return;
      const d = drag; drag = null;
      grabbing(false);
      if (d.kind === 'pal') {
        const was = ghost.on; ghost.on = false;
        const r = svg.value?.getBoundingClientRect();
        let x, y;
        if (was && r && e.clientX >= r.left && e.clientX <= r.right && e.clientY >= r.top && e.clientY <= r.bottom) {
          const p = toSvg(e.clientX, e.clientY); x = snap(p.x - d.fx * W); y = snap(p.y - d.fy * H);
        } else if (!was) {
          // tapped: in the middle of what is visible, a little beside the boxes already there
          x = snap(view.x + size.w / view.k / 2 - W / 2); y = snap(view.y + size.h / view.k / 2 - H / 2);
          while (st.open.nodes.some(n => n.x === x && n.y === y)) { x += GRID * 2; y += GRID * 2; }
        } else return;
        const n = { id: newId(), agent: d.agent, x, y }; st.open.nodes.push(n); st.sel = n.id; return;
      }
      if (d.kind === 'pan') { if (!d.moved) st.sel = null; return; }
      if (d.kind === 'relink') {
        st.temp = ''; relinking.value = false;
        const at = hot.id ? { id: hot.id, side: hot.side } : null;
        Object.assign(hot, { id: '', side: '' });
        const ed = st.open.edges[d.i];
        if (!at || !ed) return;
        const from = d.end === 'from' ? at.id : ed.from, to = d.end === 'to' ? at.id : ed.to;
        // the same relation between the same two boxes once only
        if (st.open.edges.some(x => x !== ed && x.from === from && x.to === to && x.type === ed.type)) return;
        // the other end keeps the side it shows now, also if it was chosen automatically so far
        const [s1, s2] = sidesOf(ed, nodeBy(ed.from), nodeBy(ed.to));
        Object.assign(ed, d.end === 'from' ? { from, fromSide: at.side, toSide: s2 } : { to, toSide: at.side, fromSide: s1 });
        return;
      }
      if (d.kind === 'link') {
        st.temp = '';
        const to = hot.id ? { id: hot.id, side: hot.side } : null;
        Object.assign(hot, { id: '', side: '' });
        if (!to) return;
        const same = st.open.edges.find(x => x.from === d.from && x.to === to.id && x.type === st.mode);
        if (same) { same.fromSide = d.side; same.toSide = to.side; return; }   // drawn again: only where it docks changes
        st.open.edges.push({ from: d.from, to: to.id, type: st.mode, fromSide: d.side, toSide: to.side });
        st.sel = null;   // the panel opens on a click at the line, never in the way of the next one
      }
    }
    function removeSel() {
      if (!st.open || !st.sel) return;
      if (st.sel.startsWith('e')) st.open.edges.splice(+st.sel.slice(1), 1);
      else { const id = st.sel; st.open.nodes = st.open.nodes.filter(n => n.id !== id); st.open.edges = st.open.edges.filter(e => e.from !== id && e.to !== id); }
      st.sel = null;
    }
    function key(e) {
      if (!st.open || st.wfMode === 'read' || filePicker.value) return;
      if (/^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement?.tagName)) return;
      if (e.key === 'Escape' && st.sel) { st.sel = null; return; }
      if (!st.sel || (e.key !== 'Delete' && e.key !== 'Backspace')) return;
      e.preventDefault(); removeSel();
    }
    onMounted(() => { window.addEventListener('pointermove', move); window.addEventListener('pointerup', up); window.addEventListener('keydown', key); });
    onBeforeUnmount(() => { window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up); window.removeEventListener('keydown', key); ro?.disconnect(); grabbing(false); });

    const used = wf => [...new Set(wf.nodes.map(n => n.agent))];
    // the model an agent runs with (its file), for the provider logo; the providers of a workflow, each once
    const modelOf = name => ((st.agents.find(a => a.name === name) || {}).model || 'inherit');
    const aiText = name => aiLine(aiOf(modelOf(name)));
    // in a canvas node the logo already names the provider: only the model, or "wie die Hauptsitzung"
    const aiShort = name => { const a = aiOf(modelOf(name)); return a.inherit ? t('ag.model.inherit') : a.unknown ? aiLine(a) : a.model; };
    const wfModels = wf => { const seen = new Map(); for (const n of used(wf)) { const m = modelOf(n), a = aiOf(m); const k = a.provider || (a.inherit ? 'inherit' : 'unknown:' + m); if (!seen.has(k)) seen.set(k, m); } return [...seen.values()]; };
    const usedIn = name => st.workflows.filter(w => w.nodes.some(n => n.agent === name)).map(w => w.name);

    // the two lists: search on top
    const has = (q, ...parts) => parts.join(' ').toLowerCase().includes(q);
    const wfShown = computed(() => { const q = st.wq.trim().toLowerCase(); return q ? st.workflows.filter(w => has(q, w.name, w.description, w.when, used(w).join(' '))) : st.workflows; });
    const agShown = computed(() => { const q = st.aq.trim().toLowerCase(); return q ? st.agents.filter(a => has(q, a.name, a.description, a.when || '')) : st.agents; });

    // one agent: name, description, when — the rest is shown, edited in the editor
    async function openAgent(name) {
      st.msg = ''; st.agentMsg = '';
      try { const r = await api.agent(name); st.agent = { conventions: [], hooks: [], delegates: [], delegateSessions: {}, ...r, was: r.name }; st.agentMode = 'read'; st.agentBase = agentSnap(); resetChat(); st.orig = chatFields(st.agent); } catch (e) { st.msg = e.message; }
    }
    function newAgent(fromWorkflow = false) {
      st.msg = ''; st.agentMsg = '';
      st.agentFrom = fromWorkflow ? 'workflow' : 'list';
      const name = fromWorkflow ? st.newName : '', description = fromWorkflow ? st.newDesc : '';
      if (fromWorkflow) { st.adding = false; st.newName = ''; st.newDesc = ''; st.addErr = ''; }
      const d = (st.roleInfo.settings || {}).defaults || { model: 'inherit', tools: [] };
      st.agent = { was: null, name, description, when: '', origin: 'own', file: '', abs: '', skills: [], rules: [], modules: [], docs: [], conventions: [], hooks: [], tools: [...d.tools], model: d.model, body: '', uses: '', role: '', weights: {}, delegates: [], delegateSessions: {} };
      st.agentMode = fromWorkflow ? 'edit' : 'read'; st.agentBase = agentSnap(); resetChat(); st.orig = null;
    }
    /** Pick a role for a new agent: everything it has comes in and can be changed; "ohne" goes back to the defaults. */
    function pickRole(id) {
      const r = (st.roleInfo.roles || []).find(x => x.id === id);
      const d = (st.roleInfo.settings || {}).defaults || { model: 'inherit', tools: [] };
      Object.assign(st.agent, r
        ? { role: r.id, tools: [...r.tools], model: r.model, skills: [...r.skills], rules: [...r.rules], conventions: [...r.conventions], modules: [...r.modules], weights: JSON.parse(JSON.stringify(r.weights || {})), body: r.body, description: st.agent.description || r.description }
        : { role: '', tools: [...d.tools], model: d.model, skills: [], rules: [], conventions: [], modules: [], weights: {}, body: '' });
    }
    // T-AT7D Agent im Chat: the card first; the chat beside it on „Mit Trinity ändern“ or a line; every change is saved
    // at once (not committed), „Committen“ and „Alles zurücknehmen“ below the card
    const CHAT_FIELDS = ['name', 'description', 'when', 'model', 'tools', 'skills', 'rules', 'modules', 'docs', 'conventions', 'hooks', 'delegates', 'delegateSessions', 'body'];
    const chatFields = a => Object.fromEntries(CHAT_FIELDS.map(k => [k, clone(a[k] ?? (k === 'delegateSessions' ? {} : ['name', 'description', 'when', 'model', 'body'].includes(k) ? '' : []))]));
    function resetChat() { st.chat = false; st.focus = ''; st.talk = { log: [], session: '' }; st.first = ''; st.firstText = ''; st.pending = false; }
    function openChat(key = '') { st.focus = ''; st.chat = true; if (typeof key === 'string' && key) nextTick(() => { st.focus = key; }); }
    async function saveAgentNow(fields, commit = false) {
      const a = { ...st.agent, ...fields };
      const name = String(a.name || '').trim().toLowerCase().replace(/\s+/g, '-');
      if (!name) return { ok: false, message: t('ag.add.err.name') };
      const r = await api.agentSave({ commit, was: st.agent.was, name, description: a.description || '', when: a.when || '', skills: a.skills || [], rules: a.rules || [],
        modules: a.modules || [], docs: a.docs || [], conventions: a.conventions || [], hooks: a.hooks || [], tools: a.tools || [], model: String(a.model || '').trim() || 'inherit',
        body: a.body || '', weights: st.agent.weights || {}, role: st.agent.role || '', delegates: a.delegates || [], delegateSessions: a.delegateSessions || {} });
      if (!r.ok) return { ok: false, message: t('ag.add.err.' + (r.error === 'exists' ? 'exists' : 'name')) };
      st.agent = { conventions: [], hooks: [], delegates: [], delegateSessions: {}, ...r.agent, was: r.agent.name };
      st.agentBase = agentSnap(); st.pending = !commit; st.agentMsg = commit ? t('ag.a.saved') : ''; st.agentBad = false;
      load();
      return { ok: true };
    }
    const cardChange = patch => saveAgentNow(patch);
    async function commitAgent() { await saveAgentNow({}, true); }
    async function revertAll() {
      if (st.orig) { await saveAgentNow(st.orig); st.pending = false; st.talk = { log: [], session: '' }; return; }
      if (st.agent.was) { await api.agentRemove(st.agent.was); closeAgent(); }
    }
    function startFirst() { const q = st.firstText.trim(); if (!q) return; st.first = q; st.firstText = ''; st.chat = true; }
    async function saveAgentForm(commit = true) {
      const r = await api.agentSave({ commit, was: st.agent.was, name: st.agent.name.trim().toLowerCase().replace(/\s+/g, '-'), description: st.agent.description, when: st.agent.when,
        skills: st.agent.skills, rules: st.agent.rules, modules: st.agent.modules || [], docs: st.agent.docs || [], conventions: st.agent.conventions || [], hooks: st.agent.hooks || [], tools: st.agent.tools, model: st.agent.model.trim() || 'inherit', body: st.agent.body, weights: st.agent.weights || {}, role: st.agent.role || '',
        delegates: st.agent.delegates || [], delegateSessions: st.agent.delegateSessions || {} });
      if (!r.ok) { st.agentMsg = t('ag.add.err.' + (r.error === 'exists' ? 'exists' : 'name')); st.agentBad = true; return; }
      st.agentBad = false; st.agentBase = '';
      // opened from a workflow: back to the drawing, the new agent waits in the list on the left
      if (st.agentFrom === 'workflow' && st.open) { st.agent = null; st.msg = t('ag.add.done', { name: r.agent.name }); await load(); return; }
      st.agent = { conventions: [], hooks: [], delegates: [], delegateSessions: {}, ...r.agent, was: r.agent.name }; st.agentBase = agentSnap();
      st.agentMsg = !commit ? t('ds.br.savedOnly') : r.copied ? t('ag.a.copied') : t('ag.a.saved');
      load();
    }
    // capabilities: pick from what the project has
    const skillOpts = computed(() => { const q = st.skq.trim().toLowerCase(); return q ? st.opts.skills.filter(o => (o.id + ' ' + o.description).toLowerCase().includes(q)) : st.opts.skills; });
    // the rule set picker, as on a skill: chosen ones as chips, tags to filter, search
    const ruleTags = computed(() => [...new Set(st.opts.rules.flatMap(r => r.tags || []))].sort());
    const ruleName = id => (st.opts.rules.find(r => r.id === id) || { name: id }).name;
    const rulesShown = computed(() => { const q = st.rq.trim().toLowerCase(); return st.opts.rules.filter(r => (!st.rtag || (r.tags || []).includes(st.rtag)) && (!q || [r.name, r.description, r.applies.join(' '), (r.tags || []).join(' ')].join(' ').toLowerCase().includes(q))); });
    function toggle(key, id) { const l = st.agent[key]; st.agent[key] = l.includes(id) ? l.filter(x => x !== id) : [...l, id]; }
    // Gewichtung only for this agent: its links, each "wie am Inhalt" or its own weight (engine/lib/weights.js)
    const agentLinks = computed(() => (st.agent ? [...(st.agent.skills || []).map(x => 'skill:' + x), ...(st.agent.rules || []).map(x => 'rule:' + x),
      ...(st.agent.conventions || []).map(x => 'convention:' + x), ...(st.agent.modules || []).map(x => 'module:' + x)] : []));
    const agentWeight = k => { const w = (st.agent.weights || {})[k]; return w ? choiceOf(w) : ''; };
    function setAgentWeight(k, c) {
      const next = { ...(st.agent.weights || {}) };
      if (!c) delete next[k]; else next[k] = fromChoice(c, { check: 'before-write', for: 'linked' });
      st.agent.weights = next;
    }
    // the MCP picks live among the tools as mcp:<server>[/<tool>] (engine/lib/agents.js)
    const agentMcp = computed({
      get: () => (st.agent && st.agent.tools ? st.agent.tools.filter(x => x.startsWith('mcp:')).map(x => x.slice(4)) : []),
      set: v => { st.agent.tools = [...st.agent.tools.filter(x => !x.startsWith('mcp:')), ...v.map(x => 'mcp:' + x)]; },
    });
    // Trinity's part without its markers, for showing (kept out of the template: "<!--" would end it there)
    const usesShown = computed(() => String(st.agent?.uses || '').replace(/<!--[^>]*-->\n?/g, ''));
    let usesTimer = null;
    watch(() => st.agent && JSON.stringify([st.agent.skills, st.agent.rules, st.agent.modules, st.agent.docs, st.agent.conventions]), v => {
      if (!v) return;
      clearTimeout(usesTimer);
      usesTimer = setTimeout(async () => { try { st.agent.uses = (await api.agentUses(st.agent.skills, st.agent.rules || [], st.agent.modules || [], st.agent.docs || [], st.agent.conventions || [], (st.agent.tools || []).filter(x => x.startsWith('mcp:')).map(x => x.slice(4)))).text; } catch { /* keep */ } }, 120);
    });
    // ── Delegierte: whom this agent may hand work to, each with its session (engine/lib/delegates.js) ──
    const DLG_MODES = ['new', 'last', 'fixed'];
    const dlgMem = ref({}), dlgEdits = ref({}), dlgPicker = ref(null);
    watch(() => st.agent?.was, async name => {
      dlgMem.value = {}; dlgEdits.value = {}; dlgPicker.value = null;
      if (!name) return;
      void loadWorkflowStarts();
      try { const r = await delegateSessions(name); if (r.ok && st.agent?.was === name) dlgMem.value = Object.fromEntries(r.delegates.map(d => [d.name, d])); } catch { /* none remembered */ }
    });
    const dlgSelf = () => st.agent?.was || st.agent?.name.trim().toLowerCase() || '';
    // every other agent once; a delegate whose agent is gone stays as a row (ticked, „fehlt“) until taken out
    const dlgOthers = computed(() => (st.agent ? st.agents.filter(a => a.name !== dlgSelf()).length : 0));
    const dlgOpts = computed(() => {
      if (!st.agent) return [];
      const q = st.dq.trim().toLowerCase(), self = dlgSelf();
      const gone = (st.agent.delegates || []).filter(x => !st.agents.some(a => a.name === x)).map(name => ({ name, description: '', missing: true }));
      return [...st.agents.filter(a => a.name !== self && (!q || has(q, a.name, a.description))), ...gone];
    });
    const dlgOn = n => (st.agent.delegates || []).includes(n);
    function toggleDlg(n) {
      const l = st.agent.delegates || [];
      st.agent.delegates = l.includes(n) ? l.filter(x => x !== n) : [...l, n];
      if (!st.agent.delegates.includes(n) && (st.agent.delegateSessions || {})[n]) { const s = { ...st.agent.delegateSessions }; delete s[n]; st.agent.delegateSessions = s; }
    }
    const dlgMode = n => (st.agent.delegateSessions || {})[n] || 'new';
    function setDlgMode(n, m) { const s = { ...(st.agent.delegateSessions || {}) }; if (m === 'new') delete s[n]; else s[n] = m; st.agent.delegateSessions = s; }
    // a fixed session is chosen once the agent is saved with this delegate (it is kept on this machine, under the agent)
    const dlgSaved = n => !!st.agent?.was && (st.agents.find(a => a.name === st.agent.was)?.delegates || []).includes(n);
    // a fixed session shows short while the field is not being edited: the id's first 8 signs, of a path the file name
    const dlgFocus = ref('');
    const dlgShort = v => { const x = String(v || ''); if (/[\\/]/.test(x)) return x.split(/[\\/]/).pop(); return x.length > 12 ? x.slice(0, 8) + '…' : x; };
    const dlgValue = n => dlgEdits.value[n]?.value ?? (dlgMem.value[n]?.fixedFile || dlgMem.value[n]?.fixed || '');
    const dlgTool = computed(() => tools.workflowTools.find(x => x.files) || null);
    function editDlg(n, value) { dlgEdits.value[n] = { value, error: '', saving: false }; }
    async function setDlgFixed(n, value) {
      const was = dlgMem.value[n] || {};
      if (value === (was.fixedFile || was.fixed || '')) { delete dlgEdits.value[n]; return; }
      editDlg(n, value);
      const e = dlgEdits.value[n];
      e.saving = true;
      const r = await delegateFixed({ agent: st.agent.was, delegate: n, fixed: value, tool: dlgTool.value?.id || '' });
      e.saving = false;
      if (!r.ok) { e.error = r.error || 'net'; return; }
      dlgMem.value = Object.fromEntries((r.delegates || []).map(d => [d.name, d]));
      delete dlgEdits.value[n];
    }
    async function browseDlg(n) {
      const tool = dlgTool.value?.id;
      if (!tool) return;
      const picker = reactive({ for: n, loading: true });
      dlgPicker.value = picker;
      try { const r = await workflowSessionFiles(tool); if (dlgPicker.value === picker) Object.assign(picker, r.ok ? r : { error: r.error || 'files' }); }
      catch { picker.error = 'net'; } finally { picker.loading = false; }
    }
    function chooseDlgFile(file) { const n = dlgPicker.value.for; dlgPicker.value = null; void setDlgFixed(n, file); }
    // circles: an agent that, over its delegates, would hand work back to itself
    const dlgCircles = computed(() => {
      if (!st.agent) return [];
      const self = dlgSelf(), g = Object.fromEntries(st.agents.map(a => [a.name, a.delegates || []]));
      g[self] = st.agent.delegates || [];
      const out = [], walk = (at, p) => { for (const x of g[at] || []) { if (x === self) out.push([...p, self]); else if (!p.includes(x) && out.length < 3) walk(x, [...p, x]); } };
      walk(self, [self]);
      return out;
    });
    const dlgLabel = n => n + (dlgMode(n) === 'new' ? '' : ' · ' + t('dlg.short.' + dlgMode(n)));

    function closeAgent() { st.agent = null; st.agentMsg = ''; st.agentBase = ''; load(); }
    const del = useDelete();
    const askDelete = () => askFor(del, 'agent', st.agent.was);
    const delText = computed(() => (st.agent ? t('del.ask', { name: st.agent.was }) + keepLine(del.users) + usedLine(del.users) : ''));
    const doDelete = () => runDelete(del, () => api.agentRemove(st.agent.was), async () => { const name = st.agent.was; closeAgent(); st.delMsg = t('del.done', { name }); });
    function deselect() { openSettingsFrom(t('home.nav.brain') + ' › ' + t('home.nav.agents'), 'agents'); }
    // a step whose agent is gone: the name stays in the drawing, the page says so until someone replaces it
    const missing = computed(() => (st.open ? [...new Set((st.open.nodes || []).map(n => n.agent))].filter(a => a && !st.agents.some(x => x.name === a)) : []));
    async function cancelAgent() { if (await leaveOk()) closeAgent(); }
    // a line of the card (AgentCard) opens the agent's Einstellungen with that part unfolded, the others stay folded
    // (design entwicklung/design/agent-einstellungen.html: one page, „alles zu“ by default)
    const GROUPS = ['may', 'skills', 'rules', 'model', 'more'];
    async function editLine(key) {
      st.chat = false;
      await setAgentMode('settings', GROUPS.includes(key) ? key : '');
      await nextTick();
      const el = document.querySelector('[data-grp="' + key + '"]');
      if (!el) return;
      el.scrollIntoView({ block: 'start', behavior: 'smooth' });
      el.classList.remove('ac-flash'); void el.offsetWidth; el.classList.add('ac-flash');
    }
    const grpOpen = k => !!st.grp[k];
    const grpCls = k => (st.agentMode === 'settings' ? ['locks', 'foldable', { folded: !st.grp[k] }] : []);
    const grpHead = k => ({ tabindex: 0, role: 'button', 'aria-expanded': String(!!st.grp[k]), onClick: () => flipGrp(k), onKeydown: e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); flipGrp(k); } } });
    const flipGrp = k => { st.grp = { ...st.grp, [k]: !st.grp[k] }; };
    const grpValue = k => (st.agent ? cardValue(st.agent, k, ruleName) : '');
    // Modell in the Einstellungen: the known ones as a choice, „anderes …“ for any name the AI system knows
    const MODELS = ['inherit', 'sonnet', 'opus', 'haiku'];
    function pickModel(m) { st.modelOther = m === null; if (m !== null) st.agent.model = m; else if (MODELS.includes(st.agent.model || 'inherit')) st.agent.model = ''; }
    async function setAgentMode(m, open = '') {
      if (m === 'settings') st.grp = open ? { [open]: true } : {};
      if (m !== 'read') st.modelOther = !!st.agent && !MODELS.includes(st.agent.model || 'inherit');
      if (m === 'read' && agentDirty.value) {
        if (!(await leaveOk())) return;
        if (!st.agent.was) { closeAgent(); return; }
        await openAgent(st.agent.was); return;
      }
      st.agentMsg = ''; st.agentMode = m;
    }

    // the agent list beside the canvas: search, and a new agent right here
    const shown = computed(() => {
      const q = st.q.trim().toLowerCase();
      return q ? st.agents.filter(a => (a.name + ' ' + a.description).toLowerCase().includes(q)) : st.agents;
    });
    async function createAgent() {
      const name = st.newName.trim().toLowerCase().replace(/\s+/g, '-');
      const r = await api.agentCreate(name, st.newDesc);
      if (!r.ok) { st.addErr = t('ag.add.err.' + (r.error === 'exists' ? 'exists' : 'name')); return; }
      st.agents = [...st.agents.filter(a => a.name !== r.agent.name), r.agent].sort((a, b) => a.name.localeCompare(b.name));
      st.msg = t('ag.add.done', { name: r.agent.name });
      st.adding = false; st.newName = ''; st.newDesc = ''; st.addErr = ''; st.q = '';
    }
    const textHtml = computed(() => mdToHtml(st.text || ''));
    // unsaved: the agent's fields against what was loaded (Trinity's own part „uses“ does not count)
    function agentSnap() { const a = st.agent; return a ? JSON.stringify([a.name, a.description, a.when, a.skills, a.rules, a.modules, a.docs, a.conventions, a.hooks, a.tools, a.model, a.body, a.weights, a.role, a.delegates, a.delegateSessions]) : ''; }
    const agentDirty = computed(() => !!st.agent && st.agentBase !== '' && agentSnap() !== st.agentBase);
    useUnsaved(() => (!!st.open && st.dirty) || agentDirty.value);
    const agentFile = computed(() => (st.agent ? (st.agent.was && st.agent.origin === 'own' && st.agent.file ? st.agent.file : 'trinity-brain/agents/' + (st.agent.name.trim().toLowerCase().replace(/\s+/g, '-') || '…') + '.md') : ''));
    const agentFiles = computed(() => (st.agent ? [{ path: agentFile.value, kind: st.agent.was && st.agent.origin === 'own' ? 'mod' : 'add' }] : []));
    const wfFiles = computed(() => (st.open ? [{ path: fileOf(), kind: st.was ? 'mod' : 'add' }] : []));
    const listName = n => (st.opts[n] || []);
    const skillDesc = id => ((st.opts.skills.find(o => o.id === id) || {}).description || '');
    const modelLabel = m => (['inherit', 'sonnet', 'opus', 'haiku'].includes(m || 'inherit') ? t('ag.model.' + (m || 'inherit')) : m);
    // back from Einstellungen › Agents: open the agent it came from
    // opened from elsewhere (Einstellungen › Agents, a link): the agent, and with brainLine that part of its Einstellungen
    const fromSettings = async () => { const n = app.brainAgent, line = app.brainLine; if (!n) return; app.brainAgent = ''; app.brainLine = ''; st.tab = 'agents'; await openAgent(n); if (line) editLine(line); };
    onMounted(fromSettings);
    watch(() => app.brainAgent, fromSettings);
    return { agentResults, openChat, editLine, cardChange, commitAgent, revertAll, startFirst, saveAgentNow, DLG_MODES, dlgMem, dlgEdits, dlgPicker, dlgOpts, dlgOthers, dlgFocus, dlgShort, dlgOn, toggleDlg, dlgMode, setDlgMode, dlgSaved, dlgValue, dlgTool, editDlg, setDlgFixed, browseDlg, chooseDlgFile, dlgCircles, dlgLabel, roleDefault,
      agentRuns, tools, startContexts, startWindows, startRole, startTool, startContext, fixedRole, fixedValue, fixedEdit, savedRole, historyLoading, historyError, filePicker, canBrowseFiles, fileSize, browseFiles, chooseFile, editFixed,
      supportsContext, setStartBoard, setStartRole, setStartTool, setFixed, startSummary, workflowSessionLabel, workflowError, cancelWf, setWfMode, cancelAgent, setAgentMode, grpOpen, grpCls, grpHead, flipGrp, grpValue, GROUPS, MODELS, pickModel, agentDirty, agentFiles, agentFile, wfFiles, listName, skillDesc, openSettings, modelLabel, pickRole, agentLinks, agentWeight, setAgentWeight, agentMcp, t, st, svg, box, ghost, shown, createAgent, wfShown, agShown, openAgent, newAgent, saveAgentForm, closeAgent, usedIn, skillOpts, toggle, usesShown, ruleTags, ruleName, rulesShown,
      clip, del, askDelete, delText, doDelete, deselect, missing, wtBadges, selNode, stepKeys, baseOf, stepWeight, setStepWeight, W, H, GRID, SIDES, COLORS, ROUTES, edit, create, close, save, remove, removeSel, down, geos, port, isHot, plan, pureLead, roleShort, originLabel, shortFile, fileOf, used, modelOf, aiText, aiShort, wfModels,
      rels, relName, relClass, lblW, relNew, relOpen, relSave, relRemove, ends, relinking, view, size, viewBox, zoomBy, fitView, wheel, selEdge, popStyle, setMode, setColor, setRoute, reverse, dropBend, textHtml };
  },
  template: `
  <section class="ag" @pointerdown="down">
    <template v-if="!st.open && !st.agent">
      <PageHead :title="t('ag.title')" :text="t('ds.br.ag.sub')" hint="trinity-brain/agents/" />
      <p v-if="st.delMsg" class="note" role="status">{{ st.delMsg }}</p>
      <p v-if="st.error" class="err" role="alert"><b>{{ t('ds.br.err.load', { what: t('ag.title') }) }}</b> <span>{{ t('ds.br.err.todo', { detail: st.error }) }}</span></p>
      <div class="vtabs ds-br-tabs" role="tablist">
        <button class="vt" type="button" role="tab" data-anleitung="agents.tab.teams" :aria-selected="String(st.tab === 'workflows')" @click="st.tab = 'workflows'">{{ t('ag.tab.workflows') }} <small>{{ st.workflows.length }}</small></button>
        <button class="vt" type="button" role="tab" data-anleitung="agents.tab.agents" :aria-selected="String(st.tab === 'agents')" @click="st.tab = 'agents'">{{ t('ag.tab.agents') }} <small>{{ st.agents.length }}</small></button>
        <button class="vt" type="button" role="tab" data-anleitung="agents.tab.runs" :aria-selected="String(st.tab === 'runs')" @click="st.tab = 'runs'">{{ t('arl.ui.runs') }} <small>{{ agentResults.open ? t('arl.ui.res.tabOpen', { n: agentResults.open }) : agentRuns.data.defs.length }}</small></button>
        <button class="vt" type="button" role="tab" data-anleitung="agents.tab.formats" :aria-selected="String(st.tab === 'formats')" @click="st.tab = 'formats'">{{ t('arl.ui.formats') }}</button>
        <button class="vt" type="button" role="tab" data-anleitung="agents.tab.runners" :aria-selected="String(st.tab === 'runners')" @click="st.tab = 'runners'">{{ t('arl.ui.rt.tab') }}</button>
        <button class="vt" type="button" role="tab" data-anleitung="agents.tab.storage" :aria-selected="String(st.tab === 'storages')" @click="st.tab = 'storages'">{{ t('arl.ui.sp.tab') }}</button>
        <button class="vt" type="button" role="tab" data-anleitung="agents.tab.pfc" :aria-selected="String(st.tab === 'pfc')" @click="st.tab = 'pfc'">{{ t('ag.tab.pfc') }}</button>
      </div>
      <template v-if="st.tab === 'workflows'">
        <RegistryHint area="workflows" />
        <SearchBar class="ds-br-bar" v-model="st.wq" :placeholder="t('ag.wf.search')" :add="t('ag.wf.add')" @add="create" />
        <div class="ag-list">
          <StateLine v-if="st.loading" loading />
          <StateLine v-else-if="st.error" :text="t('ds.br.notLoaded')" />
          <StateLine v-else-if="!wfShown.length" :text="st.workflows.length ? t('ag.wf.none') : t('ag.wf.empty')" />
          <button v-for="wf in wfShown" :key="wf.id" type="button" class="ag-item ai" @click="edit(wf)">
            <span class="ai-pile"><AiMark v-for="m in wfModels(wf)" :key="m" :model="m" size="pile" /></span>
            <span class="ag-nm">{{ wf.name }}</span>
            <span class="ag-pa">agents/workflows/{{ wf.id }}.md</span>
            <span v-if="wf.when || wf.description" class="ag-tx">{{ wf.when || wf.description }}</span><span v-else class="ag-tx"><span class="ag-tag warn" :title="t('reg.noDescription.why')">{{ t('reg.noDescription') }}</span></span>
            <span class="ag-chips"><span v-for="a in used(wf)" :key="a" class="ai-chip" :title="aiText(a)"><AiMark :model="modelOf(a)" size="chip" />{{ a }}</span></span>
          </button>
        </div>
      </template>
      <AgentFilesView v-else-if="st.tab === 'pfc'" embedded />
      <AgentFormatsView v-else-if="st.tab === 'formats'" :overview="agentRuns" />
      <AgentRunnersView v-else-if="st.tab === 'runners'" :overview="agentRuns" />
      <AgentStoragesView v-else-if="st.tab === 'storages'" />
      <AgentRunsView v-else-if="st.tab === 'runs'" :overview="agentRuns" />
      <template v-else>
        <RegistryHint area="agents" />
        <SearchBar class="ds-br-bar" v-model="st.aq" :placeholder="t('ag.search')" :add="t('ag.add')" anleitung="agents.new" @add="newAgent(false)" />
        <div class="ag-list">
          <StateLine v-if="st.loading" loading />
          <StateLine v-else-if="st.error" :text="t('ds.br.notLoaded')" />
          <StateLine v-else-if="!agShown.length" :text="st.agents.length ? t('ag.search.none') : t('ag.agents.empty')" />
          <button v-for="a in agShown" :key="a.name" type="button" class="ag-item ai" @click="openAgent(a.name)">
            <PuzzleAgentMark :name="a.name" :model="a.model" />
            <span class="ag-nm">{{ a.name }}<WeightBadge :k="'agent:' + a.name" /><UsageBadge :k="'agent:' + a.name" /><span class="ag-tag" :class="{ acc: a.origin !== 'own' || a.overrides }">{{ originLabel(a) }}</span></span>
            <span class="ag-pa" :title="a.file">{{ shortFile(a.file) }}</span>
            <PlatformUpdateHint kind="agents" :name="a.name" />
            <span class="ai-line">{{ aiText(a.name) }}</span>
            <span v-if="a.description" class="ag-tx">{{ a.description }}</span><span v-else class="ag-tx"><span class="ag-tag warn" :title="t('reg.noDescription.why')">{{ t('reg.noDescription') }}</span></span>
            <span v-if="a.when" class="ag-tx quiet">{{ t('ag.a.when') }}: {{ a.when }}</span>
          </button>
        </div>
      </template>
      <p v-if="st.msg" class="note" role="status">{{ st.msg }}</p>
    </template>

    <!-- one agent: Lesen shows its fields as text, Bearbeiten is the form with the panel -->
    <template v-else-if="st.agent">
      <PageHead :back="st.agentFrom === 'workflow' && st.open ? st.open.name : t('ag.title')" :text="st.agent.was ? st.agent.description : ''" @back="closeAgent">
        <template v-if="st.agent.was" #pic><PuzzleIconField kind="agents" :id="st.agent.was" :name="st.agent.was" /></template>
        <template #title>{{ st.agentMode === 'settings' && st.agent.was ? t('sag.agent.title', { name: st.agent.was }) : (st.agent.was || t('ag.a.new')) }}</template>
        <span v-if="st.agent.was && st.agent.file" class="hintline"><a v-if="st.agent.abs && st.agent.origin === 'own'" class="ds-br-pathlink" :href="'vscode://file/' + st.agent.abs" :title="t('pj.open')"><code>{{ st.agent.file }}</code></a><code v-else>{{ st.agent.file }}</code></span>
        <!-- Trinity's own (2026-11-26, Thomas): changing it never touches the program, saving makes the project's copy;
             in both views, since „Mit Trinity ändern“ starts here too. Its file opens nowhere to be edited. -->
        <p v-if="st.agent.was && st.agent.origin !== 'own'" class="ag-warn" role="note">{{ t('ag.a.copyNote') }}</p>
        <p v-else-if="st.agent.was && st.agent.overrides" class="ag-warn" role="note">{{ t('ag.a.ownCopy') }}</p>
        <template v-if="st.agent.was" #actions>
          <SegButton v-if="st.agent.deletable" @click="askDelete">{{ t('ds.delete') }}</SegButton>
          <button v-else class="link" type="button" @click="deselect">{{ t('del.deselect') }}</button>
          <template v-if="st.agentMode === 'read'">
            <button class="btn" :class="{ primary: !st.chat }" type="button" @click="st.chat ? (st.chat = false) : openChat()">{{ st.chat ? t('agc.close') : t('agc.open') }}</button>
            <button class="link" type="button" @click="setAgentMode('edit')">{{ t('agc.all') }}</button>
          </template>
          <template v-else>
            <button v-if="st.agentMode === 'settings'" class="link" type="button" @click="setAgentMode('edit')">{{ t('agc.all') }}</button>
            <button class="link" type="button" @click="setAgentMode('read')">{{ t('agc.card') }}</button>
          </template>
        </template>
        <template v-else-if="st.agentFrom !== 'workflow'" #actions>
          <button class="link" type="button" :data-anleitung="st.agentMode === 'read' ? 'agent.form.all' : null" @click="setAgentMode(st.agentMode === 'read' ? 'edit' : 'read')">{{ st.agentMode === 'read' ? t('agc.all') : t('agc.card') }}</button>
        </template>
      </PageHead>
      <DeleteAsk :del="del" :question="delText" @yes="doDelete" />
      <p v-if="st.agentMsg && st.agentBad" class="err" role="alert"><b>{{ st.agentMsg }}</b> <span>{{ t('ds.br.rl.fix.name') }}</span></p>
      <p v-else-if="st.agentMsg" class="note" role="status">{{ st.agentMsg }}</p>

      <template v-if="st.agentMode === 'read'">
        <div class="ac-cols" :class="{ 'ac-closed': !st.chat }">
          <AgentChat v-if="st.chat" :agent="st.agent" :agents="st.agents" :opts="st.opts" :focus="st.focus" :first="st.first" :talk="st.talk" :save="saveAgentNow" />
          <div class="ac-right">
            <AgentCard v-if="st.agent.was || st.chat" :agent="st.agent" :agents="st.agents" :rule-name="ruleName" :on="st.chat ? st.focus : ''" @edit="editLine" @change="cardChange" />
            <!-- T-QBSY: the role's playbook, for every job that plays it (it was a tab of each job before) -->
            <AgentPlaybook v-if="st.agent.was" :agent="st.agent.was" />
            <div v-else class="locks ac-card">
              <h4>{{ t('agc.h') }}<span>{{ t('agc.emptyCard') }}</span></h4>
              <div class="ac-first">
                <div class="aic-comp ue-comp">
                  <textarea v-model="st.firstText" class="aic-ta" rows="2" :placeholder="t('agc.firstPh')" :aria-label="t('agc.firstPh')" @keydown.enter.exact.prevent="startFirst"></textarea>
                  <div class="aic-row"><span class="aic-sp" style="flex:1"></span><button class="aic-send" type="button" :aria-label="t('bc.send')" :title="t('bc.send')" :disabled="!st.firstText.trim()" @click="startFirst">↑</button></div>
                </div>
                <p class="hintline" style="margin:0">{{ t('agc.firstHint') }}</p>
              </div>
            </div>
            <div v-if="st.pending" class="sk-chg ac-save">
              <p class="p">{{ t('agc.pending') }} <code>{{ st.agent.file }}</code></p>
              <div class="share-btns" style="padding:0"><button class="btn primary" type="button" @click="commitAgent">{{ t('agc.commit') }}</button><button class="btn" type="button" @click="revertAll">{{ t('agc.revert') }}</button></div>
            </div>
          </div>
        </div>
        <template v-if="st.agent.was">
        <WeightPick :item="'agent:' + st.agent.was" />
        <RegistryEntry v-if="st.agent.was" block area="agents" :name="st.agent.was" :file="st.agent.file" :point="st.agent.origin === 'own' ? 'agent:' + st.agent.was : ''" />
        </template>
      </template>

      <div v-else class="ds-br-two" :class="{ 'ag-set': st.agentMode === 'settings' }">
        <div class="ds-br-main">
          <template v-if="st.agentMode === 'edit'">
          <div v-if="!st.agent.was && (st.roleInfo.roles || []).length" class="ag-role">
            <b>{{ t('sag.role.pick') }}</b>
            <span class="seg"><button type="button" :aria-pressed="String(!st.agent.role)" @click="pickRole('')">{{ t('sag.role.none') }}</button><button v-for="r in st.roleInfo.roles" :key="r.id" type="button" :aria-pressed="String(st.agent.role === r.id)" :title="r.description" @click="pickRole(r.id)">{{ r.name }}</button></span>
            <small class="hintline">{{ st.agent.role ? t('sag.role.picked') : t('sag.role.defaults') }}</small>
          </div>
          <p v-else-if="st.agent.was && st.agent.role" class="note">{{ t('sag.role.from', { role: ((st.roleInfo.roles || []).find(r => r.id === st.agent.role) || {}).name || st.agent.role }) }}</p>
          <div class="ag-facts">
            <label>{{ t('ag.f.name') }}<input id="ag-a-name" v-model="st.agent.name" data-anleitung="agent.form.name" autocomplete="off" :placeholder="t('ag.add.name')"></label>
            <label>{{ t('ag.a.origin') }}<span class="ag-path">{{ st.agent.was ? originLabel(st.agent) : t('ag.origin.own') }}</span></label>
            <label class="wide">{{ t('ag.f.desc') }}<input id="ag-a-desc" v-model="st.agent.description" data-anleitung="agent.form.description" autocomplete="off" :placeholder="t('ag.add.desc')"></label>
            <label class="wide">{{ t('ag.a.when') }}<textarea id="ag-a-when" v-model="st.agent.when" rows="2" :placeholder="t('ag.a.whenHint')"></textarea></label>
          </div>
          <WeightPick v-if="st.agent.was" :item="'agent:' + st.agent.was" />
          </template>
          <!-- the parts of the Einstellungen (design agent-einstellungen.html): in „Alle Felder“ the wrappers are invisible
               (display: contents), in the Einstellungen each is one foldable box with what the card line says -->
          <div class="ag-grp" data-grp="skills" :class="grpCls('skills')">
          <h4 v-if="st.agentMode === 'settings'" v-bind="grpHead('skills')"><b>{{ t('agc.l.skills') }}</b><span>{{ grpValue('skills') }}</span></h4>
          <div class="locks" data-line="skills">
            <h4>{{ t('ag.cap.skills') }}<span>{{ t('ag.cap.title') }}</span></h4>
            <div class="q-row">
              <small class="hintline">{{ t('ag.cap.skillsHint') }}</small>
              <div v-if="st.agent.skills.length" class="ag-chips"><span v-for="x in st.agent.skills" :key="x" class="ag-tag ssk-chip pi-chip" :class="{ warn: !st.opts.skills.some(o => o.id === x) }"><PuzzleIcon only kind="skills" :id="x" />{{ x }}<i v-if="!st.opts.skills.some(o => o.id === x)"> · {{ t('ag.cap.missing') }}</i><button type="button" class="link" :aria-label="t('rl.drop')" @click="toggle('skills', x)">✕</button></span></div>
              <label class="search ds-br-search"><Icon name="search" /><input id="ag-skq" v-model="st.skq" type="search" :placeholder="t('ds.br.sk.search')" :aria-label="t('ds.br.sk.search')" autocomplete="off"></label>
              <div class="ag-checks scroll">
                <label v-for="o in skillOpts" :key="o.id" class="ag-check"><button class="cb ds-br-cb" type="button" role="checkbox" :aria-checked="String(st.agent.skills.includes(o.id))" :aria-label="o.id" @click="toggle('skills', o.id)"></button><PuzzleIcon kind="skills" :id="o.id" /><span><b>{{ o.id }}</b><small>{{ o.description }}</small></span></label>
                <p v-if="!skillOpts.length" class="hintline">{{ t('ag.search.none') }}</p>
              </div>
            </div>
          </div>
          </div>
          <div class="ag-grp" data-grp="rules" :class="grpCls('rules')">
          <h4 v-if="st.agentMode === 'settings'" v-bind="grpHead('rules')"><b>{{ t('agc.l.rules') }}</b><span>{{ grpValue('rules') }}</span></h4>
          <div class="locks" data-line="rules">
            <h4>{{ t('ag.cap.rules') }}</h4>
            <div class="q-row">
              <small class="hintline">{{ t('ag.cap.rulesHint') }}</small>
              <div v-if="(st.agent.rules || []).length" class="ag-chips"><span v-for="id in st.agent.rules" :key="'c' + id" class="ag-tag ssk-chip">{{ ruleName(id) }}<button type="button" class="link" :aria-label="t('rl.drop')" @click="toggle('rules', id)">✕</button></span></div>
              <div v-if="ruleTags.length" class="ag-chips"><small class="hintline">{{ t('md.tags') }}:</small><button type="button" class="md-chip" :aria-pressed="String(!st.rtag)" @click="st.rtag = ''">{{ t('md.filter.all') }}</button><button v-for="g in ruleTags" :key="g" type="button" class="md-chip" :aria-pressed="String(st.rtag === g)" @click="st.rtag = st.rtag === g ? '' : g">{{ g }}</button></div>
              <label class="search ds-br-search"><Icon name="search" /><input id="ag-rq" v-model="st.rq" type="search" :placeholder="t('ssk.pick.search')" :aria-label="t('ssk.pick.search')" autocomplete="off"></label>
              <div class="ag-checks scroll">
                <label v-for="r in rulesShown" :key="r.id" class="ag-check"><button class="cb ds-br-cb" type="button" role="checkbox" :aria-checked="String((st.agent.rules || []).includes(r.id))" :aria-label="r.name" @click="toggle('rules', r.id)"></button><PuzzleIcon kind="rules" :id="r.id" /><span><b>{{ r.name }}</b><small>{{ (r.applies.length ? r.applies.join(', ') : t('rl.everywhere')) + ((r.tags || []).length ? ' · ' + r.tags.join(', ') : '') + (r.description ? ' · ' + r.description : '') }}</small></span></label>
                <p v-if="!rulesShown.length" class="hintline">{{ st.opts.rules.length ? t('rl.none') : t('ag.cap.rulesNone') }}</p>
              </div>
            </div>
          </div>
          </div>
          <div class="ag-grp" data-grp="more" :class="grpCls('more')">
          <h4 v-if="st.agentMode === 'settings'" v-bind="grpHead('more')"><b>{{ t('agc.l.more') }}</b><span>{{ grpValue('more') }}</span></h4>
          <div class="locks" data-line="more"><h4>{{ t('ag.cap.modules') }}</h4><div class="q-row"><small class="hintline">{{ t('ag.cap.modulesHint') }}</small><ModulePick v-model="st.agent.modules" :options="st.opts.modules" input-id="ag-mq" /></div></div>
          <div class="locks"><h4>{{ t('dp.title') }}</h4><div class="q-row"><small class="hintline">{{ t('dp.agent.hint') }}</small><DocPick v-model="st.agent.docs" :options="st.opts.docs" /></div></div>
          <div class="locks"><h4>{{ t('md.conv') }}</h4><div class="q-row"><ConventionPick v-model="st.agent.conventions" :options="st.opts.conventions" /></div></div>
          <div class="locks"><h4>{{ t('hk.title') }}</h4><div class="q-row"><HookPick v-model="st.agent.hooks" :options="st.opts.hooks" :hint="t('hk.pick.agent')" /></div></div>
          </div>
          <div class="ag-grp" data-grp="may" :class="grpCls('may')">
          <h4 v-if="st.agentMode === 'settings'" v-bind="grpHead('may')"><b>{{ t('agc.l.may') }}</b><span>{{ grpValue('may') }}</span></h4>
          <div class="locks" data-line="may">
            <h4>{{ t('ag.cap.tools') }}</h4>
            <div class="q-row">
              <small class="hintline">{{ t('ag.cap.toolsHint') }}</small>
              <div class="ag-checks cols">
                <label v-for="x in st.opts.tools" :key="x" class="ag-check"><button class="cb ds-br-cb" type="button" role="checkbox" :aria-checked="String(st.agent.tools.includes(x))" :aria-label="t('ag.tool.' + x)" @click="toggle('tools', x)"></button><span>{{ t('ag.tool.' + x) }}</span></label>
              </div>
            </div>
          </div>
          <div class="locks">
            <h4>{{ t('dlg.title') }}<span>{{ t('dlg.sub') }}</span></h4>
            <div class="q-row">
              <small class="hintline">{{ t('dlg.hint', { name: st.agent.name.trim() || t('ag.a.new') }) }}</small>
              <p v-for="c in dlgCircles" :key="c.join('>')" class="err" role="alert"><b>{{ t('dlg.circle', { path: c.join(' → ') }) }}</b> <span>{{ t('dlg.circle.todo') }}</span></p>
              <label v-if="dlgOthers > 6" class="search ds-br-search"><Icon name="search" /><input id="ag-dq" v-model="st.dq" type="search" :placeholder="t('ag.search')" :aria-label="t('ag.search')" autocomplete="off"></label>
              <div v-if="dlgOpts.length" class="ag-checks dgt-list">
                <div v-for="a in dlgOpts" :key="a.name" class="dgt-row">
                  <label class="ag-check"><button class="cb ds-br-cb" type="button" role="checkbox" :aria-checked="String(dlgOn(a.name))" :aria-label="a.name" @click="toggleDlg(a.name)"></button><span><b>{{ a.name }}<i v-if="a.missing" class="dgt-miss"> · {{ t('ag.cap.missing') }}</i></b><small :title="a.description">{{ a.description }}</small></span></label>
                  <div v-if="dlgOn(a.name) && !a.missing" class="dgt-ses">
                    <div class="seg" role="radiogroup" :aria-label="t('dlg.session.for', { name: a.name })">
                      <button v-for="m in DLG_MODES" :key="m" type="button" role="radio" :aria-checked="String(dlgMode(a.name) === m)" @click="setDlgMode(a.name, m)">{{ t('dlg.ses.' + m) }}</button>
                    </div>
                    <small class="hintline">{{ t('dlg.ses.' + dlgMode(a.name) + '.hint', { name: a.name }) }}</small>
                    <template v-if="dlgMode(a.name) === 'fixed'">
                      <div class="wfs-path">
                        <input class="inp" :value="dlgFocus === a.name ? dlgValue(a.name) : dlgShort(dlgValue(a.name))" :title="dlgValue(a.name)" :placeholder="t('wfs.sessionPath')" :aria-label="t('wfs.sessionPath')" spellcheck="false" autocomplete="off"
                          :disabled="!dlgSaved(a.name) || dlgEdits[a.name]?.saving" @focus="dlgFocus = a.name" @input="editDlg(a.name, $event.target.value)" @blur="dlgFocus = ''; setDlgFixed(a.name, $event.target.value)">
                        <button class="btn" type="button" :disabled="!dlgSaved(a.name) || !dlgTool" @click="browseDlg(a.name)">{{ t('wfs.browse') }}</button>
                      </div>
                      <small v-if="dlgEdits[a.name]?.error" class="err" role="alert">{{ dlgEdits[a.name].error === 'session' ? t('wfs.invalidSession') : workflowError(dlgEdits[a.name].error) }}</small>
                      <small v-else-if="!dlgSaved(a.name)" class="hintline">{{ t('dlg.saveFirst') }}</small>
                      <small v-else-if="dlgMem[a.name]?.fixed" class="hintline">{{ t('dlg.private') }}</small>
                      <small v-else class="hintline">{{ t('dlg.fixedNone') }}</small>
                    </template>
                  </div>
                </div>
              </div>
              <p v-else class="hintline">{{ dlgOthers ? t('ag.search.none') : t('dlg.empty') }}</p>
              <p v-if="dlgOthers && !(st.agent.delegates || []).length" class="hintline">{{ t('dlg.none', { name: st.agent.name.trim() || t('ag.a.new') }) }}</p>
            </div>
          </div>
          <div class="locks"><h4>{{ t('mcp.title') }}</h4><div class="q-row"><McpPick v-model="agentMcp" :options="st.opts.mcpServers || []" :hint="t('mcp.pick.agent')" /></div></div>
          </div>
          <div v-if="st.agentMode === 'edit'" class="locks">
            <h4>{{ t('wt.agent.title') }}</h4>
            <div class="q-row">
              <small class="hintline">{{ t('wt.agent.hint') }}</small>
              <div v-for="k in agentLinks" :key="k" class="wt-row">
                <span class="wt-k"><small>{{ t('wt.art.' + k.split(':')[0]) }}</small><b>{{ k.split(':').slice(1).join(':') }}</b><WeightBadge :k="k" /></span>
                <select class="inp inl" :value="agentWeight(k)" :aria-label="t('wt.agent.for', { name: k })" @change="setAgentWeight(k, $event.target.value)">
                  <option value="">{{ t('wt.agent.inherit') }}</option>
                  <option v-for="c in ['should', 'must-tell', 'must-block']" :key="c" :value="c">{{ t('wt.c.' + c) }}</option>
                </select>
              </div>
              <p v-if="!agentLinks.length" class="hintline">{{ t('wt.agent.none') }}</p>
            </div>
          </div>
          <div v-if="st.agentMode === 'edit'" class="locks" data-line="model">
            <h4>{{ t('ag.cap.model') }}</h4>
            <div class="q-row"><span class="q-l">{{ t('sag.model.which') }}</span>
              <span class="seg sag-models" role="radiogroup" :aria-label="t('sag.model.which')"><button v-for="m in MODELS" :key="m" type="button" role="radio" :aria-checked="String(!st.modelOther && (st.agent.model || 'inherit') === m)" @click="pickModel(m)">{{ t('ag.model.' + m) }}</button><button type="button" role="radio" :aria-checked="String(st.modelOther)" @click="pickModel(null)">{{ t('sag.model.other') }}</button></span></div>
            <div v-if="st.modelOther" class="q-row"><span class="q-l">{{ t('sag.model.name') }}</span><input id="ag-e-model" v-model="st.agent.model" class="inp mono" spellcheck="false" autocomplete="off" :placeholder="t('sag.model.ph')"></div>
            <p class="hintline hk-pad">{{ t('ag.cap.modelHint') }}</p>
          </div>
          <div v-else class="ag-grp locks foldable" data-grp="model" :class="{ folded: !grpOpen('model') }">
            <h4 v-bind="grpHead('model')"><b>{{ t('agc.l.model') }}</b><span>{{ grpValue('model') }}</span></h4>
            <div class="q-row"><span class="q-l">{{ t('sag.model.which') }}</span>
              <span class="seg sag-models" role="radiogroup" :aria-label="t('sag.model.which')"><button v-for="m in MODELS" :key="m" type="button" role="radio" :aria-checked="String(!st.modelOther && (st.agent.model || 'inherit') === m)" @click="pickModel(m)">{{ t('ag.model.' + m) }}</button><button type="button" role="radio" :aria-checked="String(st.modelOther)" @click="pickModel(null)">{{ t('sag.model.other') }}</button></span></div>
            <div v-if="st.modelOther" class="q-row"><span class="q-l">{{ t('sag.model.name') }}</span><input id="ag-s-model" v-model="st.agent.model" class="inp mono" spellcheck="false" autocomplete="off" :placeholder="t('sag.model.ph')"></div>
            <p class="hintline hk-pad">{{ t('ag.cap.modelHint') }}</p>
          </div>
          <template v-if="st.agentMode === 'edit'">
          <div v-if="st.agent.was" class="locks">
            <h4>{{ t('ag.a.used') }}</h4>
            <div class="q-row"><div class="ag-chips"><span v-for="w in usedIn(st.agent.was)" :key="w" class="ag-tag">{{ w }}</span><span v-if="!usedIn(st.agent.was).length" class="hintline">–</span></div></div>
          </div>
          <div class="ag-out">
            <div class="ag-out-top"><b>{{ t('ag.a.prompt') }}</b><span class="note">{{ t('ag.a.promptHint2') }}</span></div>
            <div class="ag-prompt">
              <textarea id="ag-a-body" v-model="st.agent.body" class="ag-body" rows="12" spellcheck="false"></textarea>
              <pre v-if="st.agent.uses" class="ag-uses"><small>{{ t('ag.a.usesHint') }}</small>{{ usesShown }}</pre>
            </div>
          </div>
          </template>
        </div>
        <ChangePanel :files="agentFiles" :input="st.agent" :dirty="agentDirty || !st.agent.was" :saving="st.saving" only :errors="st.agent.name.trim() ? [] : [t('rl.err.name')]" @save="saveAgentForm(true)" @save-only="saveAgentForm(false)" @cancel="cancelAgent">
          <p class="hintline">{{ t('ds.br.ag.sync') }}</p>
        </ChangePanel>
      </div>
      <DialogShell v-if="dlgPicker" :title="t('wfs.sessionFiles')" size="sm" @close="dlgPicker = null">
        <p v-if="dlgPicker.loading" class="hintline" role="status">{{ t('ds.loading') }}</p>
        <p v-else-if="dlgPicker.error" class="err" role="alert">{{ workflowError(dlgPicker.error) }}</p>
        <template v-else>
          <small class="wfs-folder hintline">{{ dlgPicker.dir }}</small>
          <p v-if="!(dlgPicker.files || []).length" class="hintline">{{ t('wfs.noFiles') }}</p>
          <ul v-else class="wfs-files">
            <li v-for="item in dlgPicker.files" :key="item.file">
              <button class="btn" type="button" :title="item.file" @click="chooseDlgFile(item.file)"><span>{{ workflowSessionLabel(item) }}</span><small>{{ t('wfs.fileSize', { size: fileSize(item.size) }) }}</small></button>
            </li>
          </ul>
        </template>
      </DialogShell>
    </template>

    <!-- one workflow: a narrow head, the canvas (special part, stays), the text for the AI with the panel -->
    <template v-else>
      <PageHead :back="t('ag.tab.workflows')" :text="st.wfMode === 'read' ? (st.open.description || '') : ''" @back="close">
        <template #title>{{ st.was ? st.open.name : (st.open.name || t('ds.br.wf.new')) }}</template>
        <span v-if="st.wfMode === 'read' && st.open.when" class="hintline">{{ t('ag.f.when') }}: {{ st.open.when }}</span>
        <span class="hintline"><code>{{ fileOf() }}</code></span>
        <template #actions><SegButton v-if="st.was" :disabled="st.asking" @click="st.asking = true">{{ t('ds.delete') }}</SegButton><ModeSeg v-if="st.was" :mode="st.wfMode" @pick="setWfMode" /></template>
      </PageHead>
      <ConfirmRow v-if="st.asking" :question="t('ds.br.wf.ask', { name: st.open.name })" @yes="remove" @no="st.asking = false" />
      <p v-if="missing.length" class="err" role="alert"><b>{{ t(missing.length > 1 ? 'del.agentMissing.n' : 'del.agentMissing', { names: missing.join(', ') }) }}</b> <span>{{ t('del.agentMissing.todo') }}</span></p>
      <p v-if="st.msg && st.bad" class="err" role="alert"><b>{{ st.msg }}</b></p>
      <p v-else-if="st.msg" class="note" role="status">{{ st.msg }}</p>
      <template v-if="st.wfMode === 'edit'">
        <div class="ag-facts">
          <label>{{ t('ag.f.name') }}<input id="ag-name" v-model="st.open.name" autocomplete="off"></label>
          <label>{{ t('ag.f.file') }}<span class="ag-path">{{ fileOf() }}</span></label>
          <label class="wide">{{ t('ag.f.desc') }}<input id="ag-desc" v-model="st.open.description" autocomplete="off"></label>
          <label class="wide">{{ t('ag.f.when') }}<textarea id="ag-when" v-model="st.open.when" rows="2"></textarea></label>
        </div>
        <div class="ag-tools">
          <span class="note">{{ selEdge ? t('ag.mode.edge') : t('ag.mode') }}</span>
          <div class="seg ag-rels" role="radiogroup">
            <button v-for="r in rels" :key="r.id" type="button" role="radio" :aria-checked="String((selEdge ? selEdge.type : st.mode) === r.id)" @click="setMode(r.id)" @dblclick="relOpen(r.id)"><i class="ag-line" :class="relClass(r.id)"></i>{{ r.name }}</button>
          </div>
          <button v-if="st.open.relations.some(r => r.id === (selEdge ? selEdge.type : st.mode))" type="button" class="ag-add" :title="t('ag.rel.edit')" :aria-label="t('ag.rel.edit')" @click="relOpen(selEdge ? selEdge.type : st.mode)">✎</button>
          <button type="button" class="ag-add" :title="t('ag.rel.add')" :aria-label="t('ag.rel.add')" :aria-expanded="String(!!st.relEdit && !st.relEdit.id)" @click="relNew">+</button>
          <button class="btn" type="button" :disabled="!st.sel" @click="removeSel">{{ t('ds.br.wf.delSel') }}</button>
        </div>
        <form v-if="st.relEdit" class="ag-relform" @submit.prevent="relSave">
          <b>{{ st.relEdit.id ? t('ag.rel.edit') : t('ag.rel.add') }}</b>
          <input id="ag-rel-name" v-model="st.relEdit.name" :placeholder="t('ag.rel.name')" :aria-label="t('ag.rel.name')" autocomplete="off" maxlength="40">
          <label class="ag-check"><button class="cb ds-br-cb" type="button" role="checkbox" :aria-checked="String(!!st.relEdit.dashed)" :aria-label="t('ag.rel.dashed')" @click="st.relEdit.dashed = !st.relEdit.dashed"></button><span>{{ t('ag.rel.dashed') }}</span></label>
          <button v-if="st.relEdit.id" class="link" type="button" @click="relRemove">{{ t('ds.remove') }}</button>
          <button class="btn" type="button" @click="st.relEdit = null">{{ t('tpl.cancel') }}</button>
          <button class="btn primary" type="submit" :disabled="!st.relEdit.name.trim()">{{ st.relEdit.id ? t('ag.save') : t('ag.rel.create') }}</button>
        </form>
        <p class="note ag-hint">{{ t('ag.hint') }}</p>
      </template>
      <div class="ag-studio" :class="{ 'ds-br-studio-read': st.wfMode === 'read' }">
        <div v-if="st.wfMode === 'edit'" class="ag-palette">
          <div class="ag-pal-head">
            <span class="ag-lbl">{{ t('ag.palette') }}</span>
            <button type="button" class="ag-add" :aria-expanded="String(st.adding)" :aria-label="t('ag.add')" :title="t('ag.add')" @click="st.adding = !st.adding">+</button>
          </div>
          <form v-if="st.adding" class="ag-addform" @submit.prevent="createAgent">
            <button class="link ag-full" type="button" @click="newAgent(true)">{{ t('ag.add.full') }}</button>
            <input id="ag-new-name" v-model="st.newName" :placeholder="t('ag.add.name')" :aria-label="t('ag.add.name')" autocomplete="off">
            <input id="ag-new-desc" v-model="st.newDesc" :placeholder="t('ag.add.desc')" :aria-label="t('ag.add.desc')" autocomplete="off">
            <div class="row ds-br-addrow"><button class="btn" type="button" @click="st.adding = false">{{ t('tpl.cancel') }}</button><button class="btn primary" type="submit" :disabled="!st.newName.trim()">{{ t('ag.add.create') }}</button></div>
            <p v-if="st.addErr" class="err" role="alert"><b>{{ st.addErr }}</b></p>
          </form>
          <label class="search ds-br-search"><Icon name="search" /><input id="ag-q" v-model="st.q" type="search" :placeholder="t('ag.search')" :aria-label="t('ag.search')" autocomplete="off"></label>
          <div class="ag-pal-list">
            <button v-for="a in shown" :key="a.name" type="button" class="ag-pal" :data-pal="a.name" :title="a.name"><b><AiMark :model="a.model" size="mark" /><span class="ag-pal-nm">{{ a.name }}</span></b><span>{{ a.description }}</span></button>
            <p v-if="!shown.length" class="hintline">{{ t('ag.search.none') }}</p>
          </div>
        </div>
        <div ref="box" class="ag-canvas" dir="ltr" @wheel="wheel">
          <svg ref="svg" :viewBox="viewBox" :class="{ linking: !!st.temp }" role="application" :aria-label="t('ag.canvas')">
            <defs>
              <pattern id="ag-dots" :width="GRID" :height="GRID" patternUnits="userSpaceOnUse"><circle class="ag-dot" cx="1" cy="1" r="1"/></pattern>
            </defs>
            <rect :x="view.x" :y="view.y" :width="size.w / view.k" :height="size.h / view.k" fill="url(#ag-dots)"/>
            <g v-for="(e, i) in st.open.edges" :key="'e' + i" class="ag-e" :class="[relClass(e.type), { sel: st.sel === 'e' + i, ghosted: relinking && st.sel === 'e' + i }]" :data-edge="i" :style="e.color ? { '--ec': 'var(--' + e.color + ')' } : null">
              <path class="ag-e-hit" :d="geos[i].d"/>
              <path class="ag-e-line" :d="geos[i].d"/>
              <path class="ag-e-ar" :d="geos[i].ar"/>
              <g v-if="st.sel !== 'e' + i" class="ag-e-lbl" :transform="'translate(' + geos[i].at.join(',') + ')'">
                <rect :x="-lblW(e.type) / 2" y="-10" :width="lblW(e.type)" height="20" rx="10"/>
                <text y="4" text-anchor="middle">{{ relName(e.type) }}</text>
              </g>
            </g>
            <g v-for="n in st.open.nodes" :key="n.id" class="ag-n" :class="{ lead: pureLead(n), sel: st.sel === n.id }" :data-node="n.id" :transform="'translate(' + n.x + ',' + n.y + ')'">
              <rect class="ag-n-box" :width="W" :height="H" rx="10"/>
              <foreignObject x="12" :y="st.open.start ? 8 : 14" width="32" height="32"><AiMark :model="modelOf(n.agent)" size="node" /></foreignObject>
              <text class="ag-n-name" x="54" :y="st.open.start ? 24 : 27">{{ clip(n.agent) }}<title>{{ n.agent }}</title></text>
              <text v-if="!st.open.start" class="ag-n-role" x="54" y="45">{{ aiShort(n.agent) }}<title>{{ aiText(n.agent) }}</title></text>
              <foreignObject v-if="st.open.start" x="12" y="45" :width="W - 24 - (wtBadges[n.id]?.w || 0)" height="15">
                <div class="wfs-summary" :title="startSummary(n)">{{ startSummary(n) }}</div>
              </foreignObject>
              <text v-if="pureLead(n)" class="ag-n-step lead" :x="W - 12" y="19" text-anchor="end">{{ t('ag.leads') }}</text>
              <text v-else-if="plan.inFlow.has(n.id) && plan.level[n.id] !== undefined" class="ag-n-step" :x="W - 12" y="19" text-anchor="end">{{ t('ag.step', { n: plan.level[n.id] + 1 }) }}</text>
              <g v-if="wtBadges[n.id]" class="ag-n-wt" :class="wtBadges[n.id].cls" :transform="'translate(' + (W - 10 - wtBadges[n.id].w) + ',' + (H - 8) + ')'"><title>{{ wtBadges[n.id].title }}</title><rect :width="wtBadges[n.id].w" height="16" rx="8"/><text :x="wtBadges[n.id].w / 2" y="11.5" text-anchor="middle">{{ wtBadges[n.id].label }}</text></g>
            </g>
            <template v-if="st.wfMode === 'edit'">
              <g v-for="n in st.open.nodes" :key="'p' + n.id" class="ag-ports">
                <g v-for="s in SIDES" :key="s" class="ag-port" :class="{ hot: isHot(n.id, s), lead: st.mode === 'lead' }" :data-handle="n.id" :data-side="s" :transform="'translate(' + port(n, s).join(',') + ')'">
                  <circle class="ag-port-hit" r="13"/>
                  <circle class="ag-handle" r="5.5"/>
                </g>
              </g>
            </template>
            <g v-if="selEdge" class="ag-bends" :style="selEdge.color ? { '--ec': 'var(--' + selEdge.color + ')' } : null" :class="relClass(selEdge.type)">
              <circle v-for="(m, j) in geos[+st.sel.slice(1)].mids" :key="'m' + j" class="ag-mid" :data-mid="j" :cx="m[0]" :cy="m[1]" r="5"><title>{{ t('ag.e.bendAdd') }}</title></circle>
              <circle v-for="(p, j) in (selEdge.route === 'custom' ? selEdge.pts || [] : [])" :key="'b' + j" class="ag-bend" :data-bend="j" :cx="p[0]" :cy="p[1]" r="6" @dblclick="dropBend(j)"><title>{{ t('ag.e.bendDrop') }}</title></circle>
            </g>
            <g v-if="ends && !relinking" class="ag-ends" :class="relClass(selEdge.type)" :style="selEdge.color ? { '--ec': 'var(--' + selEdge.color + ')' } : null">
              <circle v-for="k in ['from', 'to']" :key="k" class="ag-grip" :data-end="k" :cx="ends[k][0]" :cy="ends[k][1]" r="7"><title>{{ t('ag.e.relink') }}</title></circle>
            </g>
            <path class="ag-temp" :class="relinking && selEdge ? relClass(selEdge.type) : relClass(st.mode)" :d="st.temp"/>
          </svg>
          <div v-if="!st.open.nodes.length && !ghost.on" class="ag-empty">{{ t('ag.canvas.empty') }}</div>
          <div class="ag-zoom" role="group" :aria-label="t('ag.zoom')">
            <button type="button" :title="t('ag.zoom.out')" :aria-label="t('ag.zoom.out')" @click="zoomBy(1 / 1.2)">−</button>
            <button type="button" class="pct" :title="t('ag.zoom.fit')" @click="fitView">{{ Math.round(view.k * 100) }}%</button>
            <button type="button" :title="t('ag.zoom.in')" :aria-label="t('ag.zoom.in')" @click="zoomBy(1.2)">+</button>
          </div>
          <div v-if="selEdge && !relinking" class="ag-pop" :style="popStyle" @pointerdown.stop>
            <div class="ag-pop-row"><span>{{ t('ag.e.rel') }}</span>
              <div class="ag-chipset" role="radiogroup">
                <button v-for="r in rels" :key="r.id" type="button" role="radio" :aria-checked="String(selEdge.type === r.id)" @click="setMode(r.id)">{{ r.name }}</button>
                <button type="button" class="add" :title="t('ag.rel.add')" :aria-label="t('ag.rel.add')" @click="relNew">+</button>
              </div>
            </div>
            <div class="ag-pop-row"><span>{{ t('ag.e.route') }}</span>
              <div class="seg">
                <button v-for="r in ROUTES" :key="r" type="button" role="radio" :aria-checked="String((selEdge.route || 'curve') === r)" @click="setRoute(r)">{{ t('ag.e.' + r) }}</button>
              </div>
            </div>
            <div class="ag-pop-row"><span>{{ t('ag.e.color') }}</span>
              <div class="ag-sw">
                <button type="button" class="auto" :class="selEdge.type" :aria-pressed="String(!selEdge.color)" :title="t('ag.e.auto')" :aria-label="t('ag.e.auto')" @click="setColor('')"></button>
                <button v-for="c in COLORS" :key="c" type="button" :style="{ background: 'var(--' + c + ')' }" :aria-pressed="String(selEdge.color === c)" :aria-label="t('ag.e.color') + ' ' + c.slice(5)" @click="setColor(c)"></button>
              </div>
            </div>
            <p class="note">{{ selEdge.route === 'custom' ? t('ag.e.customHint') : t('ag.e.bendHint') }}</p>
            <div class="ag-pop-act">
              <button class="link" type="button" @click="reverse">{{ t('ag.e.reverse') }}</button>
              <button class="link" type="button" @click="removeSel">{{ t('ds.remove') }}</button>
              <span style="flex:1"></span>
              <button class="link" type="button" @click="st.sel = null">{{ t('ag.e.close') }}</button>
            </div>
          </div>
        </div>
      </div>
      <section v-if="selNode && st.wfMode === 'edit'" :key="selNode.id" class="wfs-fields wfs-box">
        <div class="wfs-field">
          <span>{{ t('wt.art.agent') }}</span>
          <b>{{ selNode.agent }}</b>
        </div>
        <div class="wfs-two" :class="{ 'wfs-two-model': startTool?.model }">
          <label class="wfs-field">
            <span>{{ t('asst.label.ai') }}</span>
            <select class="inp" :value="startTool?.id || ''" :disabled="!tools.workflowTools.length" @change="setStartTool($event.target.value)">
              <option v-if="!tools.workflowTools.length" value="">{{ t('wfs.noTool') }}</option>
              <option v-for="tool in tools.workflowTools" :key="tool.id" :value="tool.id">{{ tool.name }}</option>
            </select>
          </label>
          <label v-if="startTool?.model" class="wfs-field">
            <span>{{ t('ag.a.model') }}</span>
            <select class="inp" :value="startRole.model || ''" @change="setStartRole({ model: $event.target.value })">
              <option value="">{{ t('wfs.inheritModel') }}</option>
              <option v-if="startRole.model && !startTool.models.includes(startRole.model)" :value="startRole.model">{{ startRole.model }}</option>
              <option v-for="model in startTool.models" :key="model" :value="model">{{ model }}</option>
            </select>
          </label>
        </div>
        <div class="wfs-field">
          <span>{{ t('wfs.session') }}</span>
          <div class="seg wfs-context" role="radiogroup" :aria-label="t('wfs.session')">
            <button v-for="ctx in startContexts" :key="ctx" type="button" role="radio" :disabled="!supportsContext(ctx, startTool)" :aria-checked="String(startContext === ctx)" @click="setStartRole({ ctx })">{{ t('wfs.ctx.' + ctx) }}</button>
          </div>
          <small v-if="startTool && !supportsContext('last', startTool) && !supportsContext('ask', startTool)" class="hintline">{{ t('wfs.cannotResume', { tool: startTool.name }) }}</small>
          <small v-else-if="startContext === 'default' && !roleDefault" class="hintline">{{ t('wfs.default.none', { agent: selNode.agent }) }}</small>
          <small v-else-if="startContext === 'default' && roleDefault.mode === 'fixed'" class="hintline">{{ roleDefault.fixed ? t('wfs.default.fixed', { from: roleDefault.from, agent: selNode.agent, id: roleDefault.fixed.slice(0, 8) }) : t('wfs.default.fixedNone', { from: roleDefault.from, agent: selNode.agent }) }}</small>
          <small v-else-if="startContext === 'default'" class="hintline">{{ t('wfs.default.' + roleDefault.mode, { from: roleDefault.from, agent: selNode.agent }) }}</small>
          <small v-else-if="startContext === 'new' || startContext === 'last'" class="hintline">{{ t('dlg.ses.' + startContext + '.hint', { name: selNode.agent }) }}</small>
          <template v-if="startContext === 'fixed'">
            <div class="wfs-path">
              <input class="inp" :value="fixedValue" :placeholder="t('wfs.sessionPath')" :aria-label="t('wfs.sessionPath')" spellcheck="false" autocomplete="off"
                :disabled="!savedRole || historyLoading || fixedEdit?.saving" @input="editFixed($event.target.value)" @blur="setFixed($event.target.value)">
              <button class="btn" type="button" :disabled="!savedRole || historyLoading || !canBrowseFiles" @click="browseFiles">{{ t('wfs.browse') }}</button>
            </div>
            <small v-if="fixedEdit?.error || historyError" class="err" role="alert">{{ fixedEdit?.error === 'session' ? t('wfs.invalidSession') : workflowError(fixedEdit?.error || historyError) }}</small>
            <small v-else-if="!savedRole" class="hintline">{{ t('wfs.saveRoleFirst') }}</small>
            <small v-else-if="fixedRole.fixed && fixedValue === (fixedRole.fixedFile || fixedRole.fixed)" class="hintline">{{ t('wfs.private', { id: fixedRole.fixed }) }}</small>
          </template>
        </div>
        <div class="wfs-field">
          <span>{{ t('wfs.window') }}</span>
          <div class="seg" role="radiogroup" :aria-label="t('wfs.window')">
            <button v-for="(key, win) in startWindows" :key="win" type="button" role="radio" :aria-checked="String((startRole.win || 'console') === win)" @click="setStartRole({ win })">{{ t(key) }}</button>
          </div>
        </div>
        <details class="wfs-more">
          <summary>{{ t('wfs.more') }}</summary>
          <label class="wfs-field">
            <span>{{ t('wfs.workspace') }}</span>
            <select class="inp" :value="startRole.wt ? 'worktree' : 'project'" @change="setStartRole({ wt: $event.target.value === 'worktree' })">
              <option value="project">{{ t('wfs.projectDir') }}</option>
              <option value="worktree">{{ t('wfs.worktree') }}</option>
            </select>
          </label>
          <label class="wfs-field">
            <span>{{ t('wfs.message') }}</span>
            <textarea class="inp" rows="3" maxlength="2000" :value="startRole.msg || ''" @input="setStartRole({ msg: $event.target.value })"></textarea>
            <small class="hintline">{{ t('wfs.messageHint') }}</small>
          </label>
        </details>
      </section>
      <div v-if="st.wfMode === 'edit'" class="wfs-board-setting">
        <span>{{ t('wfs.board') }}<small class="hintline">{{ t('wfs.boardScope') }}</small></span>
        <button class="sw" type="button" role="switch" :aria-label="t('wfs.board')" :aria-checked="String(!!st.open.start?.board)" @click="setStartBoard"></button>
      </div>
      <DialogShell v-if="filePicker" :title="t('wfs.sessionFiles')" size="sm" @close="filePicker = null">
        <p v-if="filePicker.loading" class="hintline" role="status">{{ t('ds.loading') }}</p>
        <p v-else-if="filePicker.error" class="err" role="alert">{{ workflowError(filePicker.error) }}</p>
        <template v-else>
          <small class="wfs-folder hintline">{{ filePicker.dir }}</small>
          <p v-if="!filePicker.files.length" class="hintline">{{ t('wfs.noFiles') }}</p>
          <ul v-else class="wfs-files">
            <li v-for="item in filePicker.files" :key="item.file">
              <button class="btn" type="button" :title="item.file" :disabled="fixedEdit?.saving" @click="chooseFile(item.file)">
                <span>{{ workflowSessionLabel(item) }}</span><small>{{ t('wfs.fileSize', { size: fileSize(item.size) }) }}</small>
              </button>
            </li>
          </ul>
        </template>
      </DialogShell>
      <div v-if="selNode && st.wfMode === 'edit'" class="ag-cap-grp ag-step-wt">
        <b>{{ t('wt.step.title', { name: selNode.agent }) }}</b><p class="note">{{ t('wt.step.hint', { name: selNode.agent }) }}</p>
        <div v-for="k in stepKeys" :key="k" class="wt-row">
          <span class="wt-k"><small>{{ t('wt.art.' + k.split(':')[0]) }}</small><b>{{ k.split(':').slice(1).join(':') }}</b><WeightBadge :k="k" :w="baseOf(selNode.agent, k)" /></span>
          <select class="inp inl" :value="stepWeight(k)" :aria-label="t('wt.agent.for', { name: k })" @change="setStepWeight(k, $event.target.value)">
            <option value="">{{ t('wt.step.inherit') }}</option>
            <option v-for="c in ['should', 'must-tell', 'must-block']" :key="c" :value="c">{{ t('wt.c.' + c) }}</option>
          </select>
        </div>
        <p v-if="!stepKeys.length" class="hintline">{{ t('wt.agent.none') }}</p>
      </div>
      <div :class="st.wfMode === 'edit' ? 'ds-br-two' : ''">
        <div class="ag-out">
          <div class="ag-out-top"><b>{{ t('ag.text') }}</b><span class="note">{{ t('ag.text.hint2') }}</span><span style="flex:1"></span>
            <div v-if="st.wfMode === 'edit'" class="seg" role="radiogroup">
              <button type="button" role="radio" :aria-checked="String(st.textTab === 'text')" @click="st.textTab = 'text'">{{ t('ag.text.raw') }}</button>
              <button type="button" role="radio" :aria-checked="String(st.textTab === 'view')" @click="st.textTab = 'view'">{{ t('ag.text.view') }}</button>
            </div>
          </div>
          <div v-if="st.wfMode === 'edit' && st.textTab === 'text'" class="ag-prompt">
            <pre class="ag-gen top">{{ (st.head || '').trim() }}</pre>
            <textarea id="ag-notes" v-model="st.open.notes" class="ag-body ag-notes" rows="5" spellcheck="false" :placeholder="t('ag.text.notes')" :aria-label="t('ag.text.notesLabel')"></textarea>
            <pre class="ag-uses"><small>{{ t('ag.text.gen') }}</small>{{ st.open.nodes.length ? st.flow : t('ag.text.empty') }}</pre>
          </div>
          <div v-else class="ag-prompt ag-view md" v-html="textHtml"></div>
        </div>
        <ChangePanel v-if="st.wfMode === 'edit'" :files="wfFiles" :input="st.open" :dirty="st.dirty" :saving="st.saving" only @save="save(true)" @save-only="save(false)" @cancel="cancelWf">
          <p v-if="st.dirty" class="hintline">{{ t('ag.unsaved') }}</p>
        </ChangePanel>
      </div>
      <RegistryEntry v-if="st.wfMode === 'read' && st.was" block area="workflows" :name="st.open.name" :point="'workflow:' + st.was" />
    </template>
    <div v-if="ghost.on" class="ag-ghost" :style="{ left: ghost.x - ghost.ox + 'px', top: ghost.y - ghost.oy + 'px', width: W + 'px', height: H + 'px', transform: 'scale(' + view.k + ')' }">
      <b>{{ ghost.name }}</b><span>{{ ghost.role }}</span>
    </div>
  </section>`,
};
