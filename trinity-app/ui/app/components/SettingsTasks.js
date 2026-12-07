import { reactive, computed, onMounted, watch } from 'vue';
import { t, I18n, fwd, tw } from '../core/i18n.js';
import { api } from '../core/api.js';
import { tasks, loadTasks } from '../core/tasks.js';
import { choiceOf, fromChoice } from '../core/weights.js';
import WeightBadge from './WeightBadge.js';
import ChangePanel from './ChangePanel.js';
import FolderSection from './FolderSection.js';
import PageHead from './PageHead.js';
import RegistryEntry from './RegistryEntry.js';
import CommunityShareButton from './CommunityShareButton.js';
import PuzzleSend from './PuzzleSend.js';
import ConfirmRow from './ConfirmRow.js';
import StateLine from './StateLine.js';
import SearchBar from './SearchBar.js';
import IterationsSection from './IterationsSection.js';
import { useUnsaved, leaveOk } from '../core/leave.js';

/**
 * Einstellungen › Aufgaben: three searchable lists (flows, kinds, sources) and, on its own
 * screen, the editor for one flow — name, extra info, numbered steps (each a folder),
 * the board layout (drag blocks, drag the edge for the width), and collapsed previews of
 * the CLAUDE.md section and the tasks/ folder. Saving goes through the server
 * (engine/lib/flows.js saveWorkflow): folders are renamed/created, the AI section renewed.
 * A task type shows on the right what saving would change (ChangePanel: the AI's check, puzzle task-types).
 */
const W = { s: 1, m: 1.6, l: 2.4 };
const clone = x => JSON.parse(JSON.stringify(x));
const slug = s => String(s || '').toLowerCase().replace(/ä/g, 'ae').replace(/ö/g, 'oe').replace(/ü/g, 'ue').replace(/ß/g, 'ss').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'x';
const folder = s => `${s.n}-${slug(s.name)}`;
const sorted = f => f.steps.slice().sort((a, b) => a.n - b.n);

export default {
  components: { RegistryEntry, CommunityShareButton, PuzzleSend, FolderSection, WeightBadge, ChangePanel, PageHead, ConfirmRow, StateLine, SearchBar, IterationsSection },
  setup() {
    const st = reactive({
      cfg: null, kanban: null, git: true,
      kinds: [], kq: '', newPart: '', kdraft: null, kprev: null, kconfirm: false, kbase: '', dbase: '',
      src: null, sq: '', sdraft: null, hadSource: false, test: null, ex: 0, testing: false, running: false, fold: {},
      screen: 'overview', draft: null, index: -1,
      info: { newsrc: true }, open: {}, qf: '', qk: '', qs: '', loadErr: '',
      saving: false, msg: '', bad: false, confirmRemove: false,
      preview: '', dragI: null,
    });
    // a failed load says so (design standard D) instead of staying at „Lädt …“ for ever
    async function load() {
      try { await loadAll(); st.loadErr = ''; } catch (e) { st.loadErr = (e && e.message) || String(e); }
    }
    function reload() { st.loadErr = ''; load(); }
    async function loadAll() {
      const [r, k, q, a] = await Promise.all([api.workflow(), api.kinds(), api.sources(), api.agents().catch(() => ({}))]);
      st.cfg = r.config; st.kanban = r.kanban; st.git = r.git;
      st.kinds = k.kinds;
      st.src = q;
      st.wfs = a.workflows || [];   // the agent workflows a type can start (Brain › Agents)
      st.allAgents = (a.agents || []).map(x => x.name);   // „Agent fehlt“: an agent that is switched off is still there
      st.agents = (a.agents || []).filter(x => !x.off).map(x => ({ name: x.name, description: x.description || '' }));   // Modus of a phase
    }


    // ── values out of a source item (same rules as engine/lib/sources.js) ──
    const getv = (o, p) => { let v = o; for (const k of String(p).split('.')) { if (v == null) return ''; v = v[k]; } return v; };
    const show = v => (v == null ? '' : Array.isArray(v) ? v.map(x => (x && typeof x === 'object' ? x.displayName || x.name || JSON.stringify(x) : x)).join(', ')
      : typeof v === 'object' ? v.displayName || v.name || JSON.stringify(v) : String(v));
    const fill = (tpl, item) => String(tpl || '').replace(/\{([\w.-]+)\}/g, (m, p) => show(getv(item, p))).replace(/\s+$/, '');

    // ── kinds ──
    const PARTS = 'brainstorm plan tasks'.split(' ');
    const presetName = type => (st.src?.presets?.[type] || {}).name || type;
    const sourceOf = id => (st.src?.sources || []).find(x => x.kind === id) || null;
    const kindList = computed(() => st.kinds.filter(k => !st.kq || (k.name + ' ' + k.when + ' ' + (sourceOf(k.id) ? presetName(sourceOf(k.id).type) : '')).toLowerCase().includes(st.kq.toLowerCase())));
    const flowName = id => { const f = (st.cfg?.flows || []).find(x => x.id === id && x.on); return f ? f.name : null; };
    const defName = () => { const f = (st.cfg?.flows || []).find(x => x.id === defId.value); return f ? f.name : null; };
    const kindFlow = k => flowName(k.flow) || (defName() ? t('tf.k.default', { name: defName() }) : t('tf.k.noflow'));
    // the steps of the type's flow (its own or the default one): where its workflow can start
    const kindSteps = computed(() => {
      const f = (st.cfg?.flows || []).find(x => x.on && x.id === (st.kdraft?.flow || defId.value));
      return f ? f.steps.map(s => ({ name: s.name, folder: folder(s) })) : [];
    });
    const wfName = id => ((st.wfs || []).find(w => w.id === id) || {}).name || id;
    /** Open the editor for a kind; with a preset type a new kind that is filled from a source. */
    function editKind(k, type) {
      st.kprev = k && !k.builtin ? k.id : null;
      st.kdraft = k ? clone({ name: k.name, when: k.when, flow: k.flow, workflow: k.workflow || '', startAt: k.startAt || '', jobFor: k.jobFor || 'hier', parts: k.parts, about: k.about || {}, modes: k.modes || {}, check: k.check || {}, abschluss: k.abschluss || '', autoStart: k.autoStart !== false, fields: k.fields, card: k.card, contains: k.contains || [], body: k.body, weights: k.weights || {}, language: k.language || '' })
        : { name: type ? presetName(type) : tw('tf.k.newname'), when: '', flow: '', workflow: '', startAt: '', jobFor: 'hier', parts: ['plan', 'tasks'], about: { plan: tw('tf.part.plan.about'), tasks: tw('tf.part.tasks.about') }, modes: {}, check: {}, abschluss: '', autoStart: true, fields: [], card: [], body: '', language: '' };
      const src = k ? sourceOf(k.id) : null;
      st.hadSource = !!src;
      st.sdraft = src ? clone(src) : type ? newSource(type) : null;
      if (st.sdraft) takeMap();
      st.test = null; st.ex = 0; st.kconfirm = false; st.info = {}; say('');
      st.fold = { source: !!type || (!!src && !src.last), kind: !k, fields: true, parts: false, md: false, raw: false };
      st.kbase = k ? JSON.stringify([st.kdraft, st.sdraft]) : '';   // '' = new, so there is something to save
      st.screen = 'kind';
    }
    function newSource(type) {
      const p = clone(st.src.presets[type]);
      return { ...p, on: true, trigger: { mode: 'manual', every: 'daily', at: '08:00' }, groupBy: '', whenGone: true, auth: { tokenVar: '', userVar: '', passVar: '', ...p.auth } };
    }
    /** The source's field templates become rows of the field table ("from"). */
    function takeMap() {
      for (const [name, tpl] of Object.entries(st.sdraft.map.fields || {})) {
        const f = st.kdraft.fields.find(x => x.id === name);
        if (f) f.from = tpl; else st.kdraft.fields.push({ id: name, required: false, from: tpl });
      }
      if (!Object.keys(st.sdraft.map.parts || {}).length) return;
      for (const p of Object.keys(st.sdraft.map.parts)) if (!st.kdraft.parts.some(x => x.toLowerCase() === p.toLowerCase())) st.kdraft.parts.unshift(p);
    }
    function addSource(type) { st.sdraft = newSource(type); takeMap(); st.test = null; st.fold.source = true; }
    function dropSource() { st.sdraft = null; st.test = null; st.kdraft.fields.forEach(f => { delete f.from; }); }

    // ── testing the connection: what arrives, nothing is created ──
    const ex = computed(() => (st.test?.sample || [])[st.ex] || null);
    async function testSource() {
      st.testing = true;
      try { st.test = await api.sourceTest(srcOut()); st.ex = 0; if (st.test.ok) st.fold.fields = true; }
      catch (e) { st.test = { ok: false, error: e.message }; } finally { st.testing = false; }
    }
    const envList = computed(() => {
      if (st.test?.env) return st.test.env;
      const s = st.kprev && sourceOf(st.kprev);
      const a = st.sdraft?.auth || {};
      const names = { token: [a.tokenVar], basic: [a.userVar, a.passVar] }[a.mode] || [];
      return names.filter(Boolean).map(n => ({ name: n, set: s ? (s.env || []).some(e => e.name === n && e.set) : null }));
    });
    const srcStatus = computed(() => {
      if (!st.sdraft) return t('tf.q.none');
      const head = presetName(st.sdraft.type);
      if (st.testing) return head + ' · ' + t('tf.q.testing');
      if (!st.test) return head + ' · ' + t('tf.q.untested');
      return head + ' · ' + (st.test.ok ? t('tf.q.ok', { n: st.test.count, ms: st.test.ms }) : st.test.error);
    });

    // ── a source of type MCP-Server: a server from Einstellungen › MCP-Server, one of its tools, the tool's inputs.
    // The tools come from its last „Testen“; without one Trinity asks the server once. No key here: the server has them.
    const mcpSt = reactive({ servers: null, tools: {}, loading: '', error: '' });
    async function mcpLoad() {
      if (mcpSt.servers) return;
      try { mcpSt.servers = ((await api.mcp()).servers || []).filter(x => x.on); } catch (e) { mcpSt.servers = []; mcpSt.error = e.message; }
    }
    async function mcpToolsOf(id, fresh = false) {
      if (!id || (!fresh && mcpSt.tools[id])) return;
      mcpSt.loading = id; mcpSt.error = '';
      try {
        const one = fresh ? null : await api.mcpOne(id);
        let tools = one && one.report ? one.report.tools : null;
        if (!tools) { const r = await api.mcpTest(id); tools = r.ok ? r.tools : []; if (!r.ok) mcpSt.error = r.detail || r.error; }
        mcpSt.tools[id] = tools;
      } catch (e) { mcpSt.error = e.message; } finally { mcpSt.loading = ''; }
    }
    watch(() => st.sdraft && st.sdraft.type, ty => { if (ty === 'mcp') mcpLoad(); }, { immediate: true });
    watch(() => (st.sdraft && st.sdraft.type === 'mcp' ? st.sdraft.connect.server : ''), id => { if (id) mcpToolsOf(id); }, { immediate: true });
    const mcpTools = computed(() => (st.sdraft && st.sdraft.type === 'mcp' ? mcpSt.tools[st.sdraft.connect.server] || [] : []));
    const mcpTool = computed(() => mcpTools.value.find(x => x.name === st.sdraft.connect.tool) || null);
    const mcpArgs = computed(() => {
      const sc = (mcpTool.value && mcpTool.value.inputSchema) || {}, req = sc.required || [];
      return Object.entries(sc.properties || {}).map(([name, p]) => ({ name, type: p.type || 'string', description: p.description || '', required: req.includes(name) }));
    });
    const argText = a => { const v = (st.sdraft.connect.args || {})[a.name]; return v == null ? '' : typeof v === 'object' ? JSON.stringify(v) : String(v); };
    // the text typed in, in the type the tool asks for (number, yes/no, JSON for lists and objects)
    function setArg(a, text) {
      const args = { ...(st.sdraft.connect.args || {}) }, v = String(text).trim();
      if (!v) delete args[a.name];
      else if (a.type === 'number' || a.type === 'integer') args[a.name] = Number(v);
      else if (a.type === 'boolean') args[a.name] = /^(true|1|ja|yes)$/i.test(v);
      else if (a.type === 'object' || a.type === 'array') { try { args[a.name] = JSON.parse(v); } catch { args[a.name] = v; } }
      else args[a.name] = v;
      st.sdraft.connect.args = args;
    }
    function pickServer(id) { st.sdraft.connect = { ...st.sdraft.connect, server: id, tool: '', args: {} }; }
    function pickTool(name) { st.sdraft.connect = { ...st.sdraft.connect, tool: name, args: {} }; }

    // ── field table: rows from the data, own fields, card beside ──
    const keyRows = computed(() => (st.test?.keys || []).map(k => ({ ...k, f: st.kdraft.fields.find(x => x.from === '{' + k.path + '}') || null })));
    const ownFields = computed(() => st.kdraft.fields.filter(f => !st.sdraft || !keyRows.value.some(r => r.f === f)));
    function take(r) {
      if (r.f) { removeField(r.f); return; }
      let name = slug(r.path.split('.').pop()) || 'feld';
      while (st.kdraft.fields.some(x => x.id === name)) name += '2';
      st.kdraft.fields.push({ id: name, required: false, from: '{' + r.path + '}', ...(r.type && r.type !== 'text' ? { type: r.type } : {}), ...(r.values ? { values: [...r.values] } : {}) });
    }
    // the type of a field: text without a value list; a choice keeps its values while one switches back and forth
    const FTYPES = ['text', 'longtext', 'number', 'date', 'check', 'choice', 'multi', 'link', 'person'];
    const WITH_VALUES = ['choice', 'multi'];
    function setType(f, type) { if (type === 'text') delete f.type; else f.type = type; if (WITH_VALUES.includes(type) && !f.values) f.values = []; }
    const valuesText = f => (f.values || []).join(' | ');
    function setValues(f, text) { f.values = [...new Set(String(text).split('|').map(v => v.replace(/[,()]/g, ' ').replace(/\s+/g, ' ').trim()).filter(Boolean))]; }
    const fieldText = f => f.id + (f.required ? '!' : '') + (f.type && f.type !== 'text' ? ':' + f.type + (WITH_VALUES.includes(f.type) ? '(' + (f.values || []).join('|') + ')' : '') : '');
    function addField() { st.kdraft.fields.push(st.sdraft ? { id: '', required: false, from: '' } : { id: '', required: false }); }
    function removeField(f) { st.kdraft.fields.splice(st.kdraft.fields.indexOf(f), 1); st.kdraft.card = st.kdraft.card.filter(c => c !== f.id); }
    function toggleContains(id) { const c = st.kdraft.contains = st.kdraft.contains || []; const i = c.indexOf(id); if (i >= 0) c.splice(i, 1); else c.push(id); }
    function toggleCard(f) { const i = st.kdraft.card.indexOf(f.id); if (i >= 0) st.kdraft.card.splice(i, 1); else if (f.id) st.kdraft.card.push(f.id); }
    function renameField(f, value) {
      const n = slug(value);
      if (!n || st.kdraft.fields.some(x => x !== f && x.id === n)) return;
      st.kdraft.card = st.kdraft.card.map(c => (c === f.id ? n : c)); f.id = n;
    }
    function insert(target, path) {
      const m = st.sdraft.map; const v = '{' + path + '}';
      m[target] = m[target] && m[target].trim() ? m[target].replace(/\s+$/, '') + ' ' + v : v;
    }
    const keyCheck = computed(() => {
      if (!st.test?.ok || !st.sdraft?.map.key) return null;
      const vals = st.test.sample.map(i => fill(st.sdraft.map.key, i));
      return vals.every(Boolean) && new Set(vals).size === vals.length && st.test.unique !== false;
    });

    // Sections: presets by id (shown translated), own ones by name; order is the order in task.md.
    const partLabel = p => (PARTS.includes(p) ? t('tf.part.' + p) : p);
    const partKey = name => { const n = String(name || '').replace(/[,#\r\n]/g, ' ').replace(/\s+/g, ' ').trim(); const pre = PARTS.find(x => x === n.toLowerCase() || t('tf.part.' + x).toLowerCase() === n.toLowerCase()); return pre || n; };
    function addPart(name) {
      const k = partKey(name);
      if (k && !st.kdraft.parts.some(x => x.toLowerCase() === k.toLowerCase())) {
        st.kdraft.parts.push(k);
        if (PARTS.includes(k) && !st.kdraft.about[k]) st.kdraft.about[k] = tw('tf.part.' + k + '.about');
      }
      st.newPart = '';
    }
    const moveKey = (o, from, to) => { if (o && o[from] !== undefined) { o[to] = o[from]; delete o[from]; } };
    function renamePart(i, name) {
      const k = partKey(name), was = st.kdraft.parts[i];
      if (k && !st.kdraft.parts.some((x, j) => j !== i && x.toLowerCase() === k.toLowerCase())) {
        st.kdraft.parts.splice(i, 1, k);
        moveKey(st.kdraft.about, was, k); moveKey(st.kdraft.modes, was, k); moveKey(st.kdraft.check, was, k);
        if (st.sdraft) moveKey(st.sdraft.map.parts, was, k);
      } else st.kdraft.parts.splice(i, 1, was);
    }
    function removePart(i) { const p = st.kdraft.parts.splice(i, 1)[0]; delete st.kdraft.about[p]; if (st.kdraft.modes) delete st.kdraft.modes[p]; if (st.kdraft.check) delete st.kdraft.check[p]; if (st.sdraft) delete st.sdraft.map.parts[p]; }
    function movePart(i, d) { const a = st.kdraft.parts; const j = i + d; if (j < 0 || j >= a.length) return; [a[i], a[j]] = [a[j], a[i]]; }

    // Example values so the previews look like a real task (real ones once the source answered).
    const SAMPLE = { severity: 'hoch', priority: '2', owner: 'Sara', assignee: 'Sara', person: 'Sara', due: '2026-10-31', deadline: '2026-10-31', dod: '2 Punkte', estimate: '3 h', repro: '1. Seite öffnen …', description: 'Kurz beschrieben …', sprint: 'Sprint 42', component: 'Dashboard', link: 'https://…', url: 'https://…' };
    const sample = id => SAMPLE[id] || t('tf.k.sample.value');
    // an example in the field's type: a tick, the first value of a choice, a date
    const byType = f => ({ check: '✓', number: '3', date: '2026-10-31', link: 'https://…', choice: (f.values || [])[0], multi: (f.values || []).slice(0, 2).join(', ') })[f.type];
    const showValue = (f, v) => (f.type === 'check' ? (/^(true|1|yes|ja)$/i.test(String(v)) ? '✓' : '–') : v);
    const valueOf = f => (st.sdraft && ex.value && f.from ? showValue(f, fill(f.from, ex.value)) || '–' : byType(f) || sample(f.id));
    const cardTitle = computed(() => (st.sdraft && ex.value ? fill(st.sdraft.map.title, ex.value) || '–' : t('tf.k.sample')));
    const cardFields = computed(() => st.kdraft.card.map(id => st.kdraft.fields.find(f => f.id === id)).filter(Boolean));
    const previewFields = computed(() => [
      { id: 'id', fixed: true, value: 'T-9PX2' }, { id: 'title', fixed: true, value: cardTitle.value, required: true },
      { id: 'kind', fixed: true, value: slug(st.kdraft?.name || '') }, { id: 'created', fixed: true, value: '2026-10-15T09:12' },
      ...(st.sdraft ? [{ id: 'source', fixed: true, value: slug(st.kdraft.name) + ':' + (ex.value ? fill(st.sdraft.map.key, ex.value) : '…') }] : []),
      ...((st.kdraft?.fields || []).filter(f => f.id).map(f => ({ id: f.id, required: !!f.required, value: valueOf(f) }))),
    ]);
    const partText = p => {
      const tpl = st.sdraft && st.sdraft.map.parts[p];
      if (tpl && ex.value) return fill(tpl, ex.value) || '–';
      return p === 'tasks' ? '- [ ] …' : '…';
    };
    const fieldSum = computed(() => t('tf.q.fieldsum', { n: st.kdraft.fields.filter(f => f.id).length, c: st.kdraft.card.length }));
    const kindRaw = computed(() => {
      const k = st.kdraft; if (!k) return '';
      return ['---', 'name: ' + k.name, 'when: ' + k.when, 'flow: ' + (k.flow || ''),
        ...(k.workflow ? ['workflow: ' + k.workflow] : []), ...(k.workflow && k.startAt ? ['start-at: ' + k.startAt] : []),
        ...(k.workflow && k.startAt && k.jobFor && k.jobFor !== 'hier' ? ['auftrag-fuer: ' + k.jobFor] : []),
        'parts: ' + k.parts.join(', '),
        'fields: ' + k.fields.filter(f => f.id).map(fieldText).join(', '), 'card: ' + k.card.join(', '),
        ...k.parts.filter(p => (k.about[p] || '').trim()).map(p => 'part.' + slug(p) + ': ' + k.about[p].replace(/\s*\n\s*/g, ' ').trim()),
        ...k.parts.filter(p => (k.modes || {})[p]).map(p => 'part.' + slug(p) + '.agent: ' + k.modes[p]),
        ...k.parts.filter(p => (k.check || {})[p] === false).map(p => 'part.' + slug(p) + '.pruefen: nein'),
        ...(k.abschluss ? ['abschluss: ' + k.abschluss] : []), ...(k.autoStart === false ? ['modus-start: aus'] : []),
        ...(k.weights && Object.keys(k.weights).length ? ['weights: ' + JSON.stringify(k.weights)] : []),
        '---', '', k.body || ''].join('\n');
    });

    /** The source as it is saved: one per kind, named like the kind, field templates from the table. */
    function srcOut() {
      const s = clone(st.sdraft); delete s.env; delete s.last;
      s.name = st.kdraft.name;
      s.map.fields = Object.fromEntries(st.kdraft.fields.filter(f => f.id && f.from).map(f => [f.id, f.from]));
      s.map.parts = Object.fromEntries(Object.entries(s.map.parts || {}).filter(([p, v]) => v && st.kdraft.parts.includes(p)));
      return s;
    }
    // Gewichtung: what tasks of this type ask for, on top of each item's own weight
    const typeOpts = reactive({ skill: [], rule: [], convention: [], module: [] });
    api.agentOptions().then(o => { typeOpts.skill = (o.skills || []).map(x => x.id); typeOpts.rule = (o.rules || []).map(x => x.id); typeOpts.convention = (o.conventions || []).map(x => x.id); typeOpts.module = (o.modules || []).map(x => x.id || x.path || x).filter(Boolean); }).catch(() => {});
    const typeItems = computed(() => Object.entries(typeOpts).map(([art, items]) => ({ art, items: items.filter(x => !(st.kdraft && st.kdraft.weights && st.kdraft.weights[art + ':' + x])) })).filter(g => g.items.length));
    const typeChoice = w => choiceOf(w);
    function setTypeWeight(k, c) { const w = st.kdraft.weights[k] || {}; st.kdraft.weights = { ...st.kdraft.weights, [k]: fromChoice(c, { check: w.check || 'before-write', for: w.for || 'linked' }) }; }
    function addTypeWeight(k) { if (!k) return; st.kdraft.weights = { ...(st.kdraft.weights || {}), [k]: { level: 'must', missing: 'tell', check: 'before-write', for: 'linked' } }; }
    function dropTypeWeight(k) { const n = { ...st.kdraft.weights }; delete n[k]; st.kdraft.weights = n; }
    const kindOut = () => ({ ...clone(st.kdraft), fields: st.kdraft.fields.filter(f => f.id).map(f => ({ id: f.id, required: !!f.required, ...(f.type ? { type: f.type } : {}), ...(WITH_VALUES.includes(f.type) ? { values: [...(f.values || [])] } : {}) })) });
    const sourceOut = () => (st.sdraft ? srcOut() : st.hadSource ? null : undefined);
    // for the column on the right: the type as saving sends it, with its source
    const kindInput = computed(() => (st.kdraft ? { ...kindOut(), source: sourceOut() } : {}));
    const kindDirty = computed(() => !!st.kdraft && (!st.kbase || JSON.stringify([st.kdraft, st.sdraft]) !== st.kbase));
    async function saveKind(commit) {
      st.saving = true; say('');
      try {
        const kind = kindOut();
        const source = sourceOut();
        const r = await api.kindSave(kind, st.kprev, commit, source);
        if (!r.ok) return say(r.error, true);
        st.kinds = r.kinds; st.kprev = r.saved.id; st.hadSource = !!st.sdraft; st.kbase = JSON.stringify([st.kdraft, st.sdraft]);
        st.src = await api.sources();
        loadTasks();
        if (r.error === 'staged') return say(t('tf.saved.staged'), true);
        say(r.committed ? t('tf.k.saved.committed') : t('tf.saved.local'));
      } catch (e) { say(e.message, true); } finally { st.saving = false; }
    }

    // ── Vorlage für große Projekte (design aufgaben-hierarchie.html): the work-item types with their rules, the missing ones only ──
    const HIER_TPL = [
      { name: 'Epic', contains: ['feature'], parts: [], fields: [{ id: 'wer', type: 'person' }], card: ['wer'] },
      { name: 'Feature', contains: ['story', 'bug'], parts: [], fields: [{ id: 'wer', type: 'person' }], card: ['wer'] },
      { name: 'Story', contains: ['task', 'bug'], parts: ['plan', 'tasks'], fields: [{ id: 'wer', type: 'person' }, { id: 'punkte', type: 'number' }], card: ['wer', 'punkte'] },
      { name: 'Task', contains: [], parts: ['tasks'], fields: [{ id: 'wer', type: 'person' }], card: ['wer'] },
      { name: 'Bug', contains: [], parts: ['plan', 'tasks'], fields: [{ id: 'wer', type: 'person' }], card: ['wer'] },
    ];
    async function useHierTemplate() {
      st.saving = true; say('');
      const made = [];
      try {
        for (const k of HIER_TPL) {
          if (st.kinds.some(x => x.id === slug(k.name))) continue;
          const r = await api.kindSave({ ...k, when: tw('hier.tpl.when.' + slug(k.name)), flow: '', workflow: '', startAt: '', jobFor: 'hier', about: {}, modes: {}, check: {}, abschluss: '', autoStart: true, body: '', weights: {}, language: '' }, null, true, undefined);
          if (!r.ok) return say(r.error, true);
          st.kinds = r.kinds; made.push(k.name);
        }
        loadTasks();
        say(made.length ? t('hier.tpl.done', { list: made.join(', ') }) : t('hier.tpl.had'));
      } catch (e) { say(e.message, true); } finally { st.saving = false; }
    }

    // ── sources in the overview: every connected source is a kind; presets open a new one ──
    const srcList = computed(() => (st.src?.sources || []).filter(x => !st.sq || (x.name + ' ' + presetName(x.type)).toLowerCase().includes(st.sq.toLowerCase())));
    const presets = computed(() => Object.keys(st.src?.presets || {}).map(type => ({ type, name: presetName(type) }))
      .filter(c => !st.sq || (c.name + ' ' + t('tf.q.preset.' + c.type)).toLowerCase().includes(st.sq.toLowerCase())));
    const kindOf = x => st.kinds.find(k => k.id === x.kind) || null;
    function openSource(x) { const k = kindOf(x); if (k) editKind(k); else { editKind(null); st.sdraft = clone(x); st.hadSource = false; takeMap(); st.fold.source = true; } }
    function srcSummary(x) {
      return presetName(x.type) + ' · ' + t('tf.s.trig.' + x.trigger.mode) + (x.trigger.mode === 'timed' ? ' ' + (x.trigger.every === 'hourly' ? t('tf.s.hourly') : x.trigger.at) : '');
    }
    function lastRun(x) {
      if (!x || !x.last) return t('tf.s.never');
      const d = new Date(x.last.at).toLocaleString(I18n.state.lang, { dateStyle: 'short', timeStyle: 'short' });
      return x.last.error ? t('tf.s.last.err', { at: d, error: x.last.error }) : t('tf.s.last', { at: d, created: x.last.created || 0, done: x.last.done || 0 });
    }
    const savedSource = computed(() => (st.kprev && st.hadSource ? sourceOf(st.kprev) : null));
    async function runSource() {
      st.running = true; say('');
      try {
        const r = await api.sourceRun(savedSource.value.id);
        if (r.sources) st.src = { ...st.src, sources: r.sources };
        if (!r.ok) return say(r.error, true);
        say(t('tf.s.ran', { created: r.result.created.length, done: r.result.done.length }));
        loadTasks();
      } catch (e) { say(e.message, true); } finally { st.running = false; }
    }

    async function removeKind() {
      st.saving = true;
      try { const r = await api.kindRemove(st.kprev, st.git); if (r.ok) { st.kinds = r.kinds; st.src = await api.sources(); close(); } else say(r.error, true); }
      catch (e) { say(e.message, true); } finally { st.saving = false; }
    }
    onMounted(async () => { await load(); if (!tasks.data) loadTasks(); });

    const flows = computed(() => (st.cfg?.flows || []).filter(f => !st.qf || f.name.toLowerCase().includes(st.qf.toLowerCase())));
    const defId = computed(() => { const on = (st.cfg?.flows || []).filter(f => f.on); return (on.find(f => f.default) || on[0] || {}).id; });

    function say(m, bad = false) { st.msg = m; st.bad = bad; }
    function result(r, base) {
      if (!r.ok) return say(r.error || t('tf.err'), true);
      st.cfg = r.config;
      loadTasks();
      if (r.error === 'staged') return say(t('tf.saved.staged'), true);
      if (r.error === 'push') return say(t('tf.saved.nopush', { detail: r.detail }), true);
      say(r.committed ? t('tf.saved.committed') : t(base));
    }
    async function save(cfg, commit) {
      st.saving = true; say('');
      try { const r = await api.workflowSave(cfg, commit); result(r, commit ? 'tf.saved.committed' : 'tf.saved.local'); return r.ok; }
      catch (e) { say(e.message, true); return false; }
      finally { st.saving = false; }
    }

    // ── overview actions (saved right away, one commit each) ──
    async function toggle(f) { const c = clone(st.cfg); c.flows.find(x => x.key === f.key).on = !f.on; await save(c, st.git); }
    async function makeDefault(f) { const c = clone(st.cfg); c.flows.forEach(x => { x.default = x.key === f.key; }); await save(c, st.git); }
    async function useKanban() { const c = clone(st.cfg); c.flows.push(clone(st.kanban)); await save(c, st.git); }

    function edit(f) {
      st.index = f ? st.cfg.flows.findIndex(x => x.key === f.key) : -1;
      st.draft = f ? clone(f) : { name: tw('tf.newname'), on: true, default: !st.cfg.flows.length, info: '', steps: [
        { n: 1, name: tw('tf.step.open'), what: '', when: tw('tf.step.open.when'), row: 1, w: 'm' },
        { n: 2, name: tw('tf.step.done'), what: '', when: '', row: 1, w: 'm' }] };
      st.open = {}; st.info = {}; st.confirmRemove = false; say('');
      st.dbase = f ? JSON.stringify(st.draft) : '';   // '' = new
      st.screen = 'editor';
      refreshPreview();
    }
    function close() { st.screen = 'overview'; st.draft = null; st.kdraft = null; st.sdraft = null; st.kconfirm = false; st.confirmRemove = false; say(''); }
    // Zurück and Abbrechen ask first when something is not saved (core/leave.js)
    async function back() { if (await leaveOk()) close(); }

    // ── editor ──
    function draftCfg() {
      const c = clone(st.cfg);
      if (st.index >= 0) c.flows[st.index] = clone(st.draft); else c.flows.push(clone(st.draft));
      if (st.draft.default) c.flows.forEach(x => { if (x !== c.flows[st.index >= 0 ? st.index : c.flows.length - 1]) x.default = false; });
      return c;
    }
    // for the column on the right: the flows as saving sends them (the AI's settings › flows)
    const flowInput = computed(() => (st.draft ? { value: draftCfg() } : {}));
    const flowDirty = computed(() => !!st.draft && (!st.dbase || JSON.stringify(st.draft) !== st.dbase));
    useUnsaved(() => (st.screen === 'kind' && kindDirty.value) || (st.screen === 'editor' && flowDirty.value));
    async function saveDraft(commit) {
      const ok = await save(draftCfg(), commit);
      if (ok) { const f = st.cfg.flows.find(x => slug(x.name) === slug(st.draft.name)); if (f) { st.index = st.cfg.flows.indexOf(f); st.draft = clone(f); st.dbase = JSON.stringify(st.draft); } }
    }
    async function removeFlow() {
      const c = clone(st.cfg); c.flows.splice(st.index, 1);
      if (await save(c, st.git)) close();
    }
    let timer = null;
    function refreshPreview() {
      clearTimeout(timer);
      timer = setTimeout(async () => {
        try { const r = await api.workflowPreview(draftCfg()); st.preview = r.ok ? r.instructions : r.error; } catch { /* keep the last one */ }
      }, 250);
    }
    watch(() => st.draft && JSON.stringify(st.draft), () => { if (st.draft) refreshPreview(); });

    function renumber(s, value) {
      const to = Math.max(1, Math.min(st.draft.steps.length, parseInt(value, 10) || s.n));
      const order = sorted(st.draft).filter(x => x !== s);
      order.splice(to - 1, 0, s);
      order.forEach((x, i) => { x.n = i + 1; });
    }
    function addStep() { st.draft.steps.push({ n: st.draft.steps.length + 1, name: tw('tf.step.new'), what: '', when: '', row: 1, w: 'm' }); st.open[st.draft.steps.length - 1] = true; }
    function removeStep(s) { st.draft.steps.splice(st.draft.steps.indexOf(s), 1); sorted(st.draft).forEach((x, i) => { x.n = i + 1; }); st.open = {}; }

    const rows = computed(() => { const r = { 1: [], 2: [] }; if (st.draft) for (const s of sorted(st.draft)) r[s.row === 2 ? 2 : 1].push(s); return r; });
    function dragStart(s) { st.dragI = st.draft.steps.indexOf(s); }
    function dropOn(row, before) {
      if (st.dragI === null) return;
      const moving = st.draft.steps[st.dragI];
      const r = { 1: [], 2: [] };
      for (const s of sorted(st.draft)) if (s !== moving) r[s.row === 2 ? 2 : 1].push(s);
      const at = before && before !== moving ? r[row].indexOf(before) : r[row].length;
      r[row].splice(at < 0 ? r[row].length : at, 0, moving);
      moving.row = row;
      r[1].concat(r[2]).forEach((s, i) => { s.n = i + 1; });
      st.dragI = null;
    }
    function grip(e, s) {
      const blk = e.target.closest('.lay-b'), x0 = e.clientX, w0 = blk.getBoundingClientRect().width, f0 = W[s.w] || W.m, sign = I18n.dir() === 'rtl' ? -1 : 1;
      e.target.setPointerCapture(e.pointerId);
      const mv = ev => { blk.style.flex = Math.max(0.6, f0 * (w0 + sign * (ev.clientX - x0)) / w0); };
      const up = () => {
        e.target.removeEventListener('pointermove', mv); e.target.removeEventListener('pointerup', up);
        const v = parseFloat(blk.style.flex); let best = 's';
        for (const k of ['s', 'm', 'l']) if (Math.abs(W[k] - v) < Math.abs(W[best] - v)) best = k;
        s.w = best; blk.style.flex = '';
      };
      e.target.addEventListener('pointermove', mv); e.target.addEventListener('pointerup', up);
    }

    // tasks/ as it will look: every flow with its step folders and the tasks in them.
    const tree = computed(() => {
      if (!st.draft) return '';
      const c = draftCfg();
      const all = tasks.data?.tasks || [];
      const lines = ['tasks/'];
      const entries = [];
      for (const f of c.flows) {
        const id = slug(f.name), mine = all.filter(x => x.flow === (st.cfg.flows.find(o => o.key === f.key)?.id || id));
        const hasTasks = mine.length > 0;
        if (!f.on && !hasTasks) { entries.push({ head: id + '/', note: t('tf.tree.offempty'), kids: [] }); continue; }
        entries.push({ head: id + '/', note: f.on ? t('tf.tree.on') : t('tf.tree.off'), cur: f === c.flows[st.index >= 0 ? st.index : c.flows.length - 1],
          kids: sorted(f).map(s => {
            const old = st.cfg.flows.find(o => o.key === f.key)?.steps.find(o => o.key === s.key);
            const ids = mine.filter(x => old && x.step === folder(old)).map(x => x.id + '/');
            return folder(s) + '/' + (ids.length ? '   ' + ids.join('  ') : '');
          }) });
      }
      const known = new Set(c.flows.map(f => st.cfg.flows.find(o => o.key === f.key)?.id || slug(f.name)));
      const gone = [...new Set(all.filter(x => x.flow && !x.legacy && !known.has(x.flow)).map(x => x.flow))];
      for (const g of gone) entries.push({ head: g + '/', note: t('tf.tree.gone'), kids: [] });
      const legacy = all.filter(x => x.legacy).length;
      if (legacy) entries.push({ head: 'planned/ doing/ done/', note: t('tf.tree.legacy', { n: legacy }), kids: [] });
      const loose = all.filter(x => !x.flow);
      for (const x of loose) entries.push({ head: x.id + '/', note: t('tf.tree.loose'), kids: [] });
      entries.forEach((e, i) => {
        const last = i === entries.length - 1;
        lines.push((last ? '└─ ' : '├─ ') + e.head + (e.note ? '   ' + e.note : '') + (e.cur ? '   ←' : ''));
        e.kids.forEach((k, j) => lines.push((last ? '   ' : '│  ') + (j === e.kids.length - 1 ? '└─ ' : '├─ ') + k));
      });
      return lines.join('\n');
    });


    const agentGone = a => !!a && !!st.allAgents && !st.allAgents.includes(a);
    return { agentGone, load, reload, I18n, fwd, srcList, presets, openSource, srcSummary, lastRun, savedSource, runSource, sourceOf, presetName,
      addSource, dropSource, testSource, mcpSt, mcpTools, mcpTool, mcpArgs, mcpToolsOf, argText, setArg, pickServer, pickTool, FTYPES, WITH_VALUES, setType, valuesText, setValues, envList, srcStatus, ex, keyRows, ownFields, take, renameField, insert, keyCheck, fill,
      partLabel, addPart, renamePart, removePart, movePart, sample, valueOf, cardTitle, cardFields, previewFields, partText, fieldSum,
      kindInput, kindDirty, flowInput, flowDirty, typeItems, typeChoice, setTypeWeight, addTypeWeight, dropTypeWeight, PARTS, kindList, kindFlow, kindSteps, wfName, editKind, addField, removeField, toggleCard, toggleContains, useHierTemplate, kindRaw, saveKind, removeKind,
      t, st, flows, defId, toggle, makeDefault, useKanban, edit, back, saveDraft, removeFlow, renumber, addStep, removeStep, rows, dragStart, dropOn, grip, tree, sorted, folder, slug, W };
  },
  template: `
  <div v-if="!st.cfg && st.loadErr" class="ep-err"><p class="err" role="alert">{{ t('ep.loadfail', { msg: st.loadErr }) }}</p><button class="btn sm" type="button" @click="reload">{{ t('ep.reload') }}</button></div>
  <StateLine v-else-if="!st.cfg" loading framed />

  <div v-else-if="st.screen === 'overview'" class="tf ep-stack">
    <p class="p ep-lead">{{ t('tf.intro') }}</p>
    <div class="locks">
      <h4>{{ t('ep.tk.flows') }}<span class="ep-h4r">{{ t('ep.tk.flows.hint') }}<button class="i" type="button" :aria-expanded="String(!!st.info.flows)" @click="st.info.flows = !st.info.flows" :aria-label="t('tf.why')">i</button></span></h4>
      <div v-if="st.info.flows" class="info" v-html="t('tf.i.flows')"></div>
      <div class="ep-bar"><SearchBar v-model="st.qf" :placeholder="t('tf.flows.search')" :add="t('ep.tk.flow.add')" @add="edit(null)" /></div>
      <template v-if="st.cfg.flows.length">
        <div class="tf-scroll">
          <div v-for="f in flows" :key="f.key" class="tf-row">
            <button class="sw" type="button" role="switch" :aria-checked="String(f.on)" :disabled="st.saving" :aria-label="f.name" @click="toggle(f)"></button>
            <span class="tf-t"><b>{{ f.name }}<span v-if="f.id === defId" class="ag-tag acc">{{ t('tf.default') }}</span><button v-else-if="f.on" class="link ep-mkdef" type="button" :disabled="st.saving" @click="makeDefault(f)">{{ t('tf.makedefault') }}</button></b>
              <small><template v-for="(s, i) in f.steps" :key="i">{{ i ? ' ' + fwd() + ' ' : '' }}<bdi>{{ s.name }}</bdi></template></small></span>
            <button class="link" type="button" @click="edit(f)">{{ t('tf.edit') }} ›</button>
          </div>
          <div v-if="!flows.length" class="tf-empty">{{ t('tf.nohit', { q: st.qf }) }}</div>
        </div>
      </template>
      <div v-else class="tf-empty ep-err">
        <p class="p">{{ t('tf.none') }}</p>
        <button class="btn primary" type="button" :disabled="st.saving" @click="useKanban">{{ t('tf.usekanban') }}</button>
      </div>
    </div>

    <div class="locks">
      <h4>{{ t('ep.tk.kinds') }}<span class="ep-h4r">{{ t('ep.tk.kinds.hint') }}<button class="i" type="button" :aria-expanded="String(!!st.info.kinds)" @click="st.info.kinds = !st.info.kinds" :aria-label="t('tf.why')">i</button></span></h4>
      <div v-if="st.info.kinds" class="info" v-html="t('tf.i.kinds')"></div>
      <div class="ep-bar"><SearchBar v-model="st.kq" :placeholder="t('tf.k.search')" :add="t('ep.tk.kind.add')" @add="editKind(null)" /></div>
      <div class="tf-scroll">
        <div v-for="k in kindList" :key="k.id" class="tf-row tf-row2">
          <span class="tf-t"><b>{{ k.name }}<span v-if="k.builtin" class="ag-tag acc">{{ t('tf.k.builtin') }}</span><span v-if="sourceOf(k.id)" class="ag-tag">{{ t('tf.q.badge', { name: presetName(sourceOf(k.id).type) }) }}</span></b><small>{{ k.when || '–' }} · <span class="tf-acc">{{ t('tf.k.runs', { flow: kindFlow(k) }) }}</span></small></span>
          <button class="link" type="button" @click="editKind(k)">{{ t('tf.edit') }} ›</button>
        </div>
        <div v-if="!kindList.length" class="tf-empty">{{ t('tf.k.nohit', { q: st.kq }) }}</div>
      </div>
      <!-- large projects: Epic › Feature › Story › Task and Bug with their rules in one go (only the missing ones) -->
      <div class="q-row ep-newsrc">
        <button class="link ep-start" type="button" :disabled="st.saving" @click="useHierTemplate">+ {{ t('hier.tpl') }}</button>
        <small class="hintline">{{ t('hier.tpl.hint') }}</small>
      </div>
      <div class="q-row ep-newsrc">
        <button class="link ep-start" type="button" :aria-expanded="String(!!st.info.newsrc)" @click="st.info.newsrc = !st.info.newsrc">+ {{ t('tf.q.newfrom') }}</button>
        <div v-if="st.info.newsrc" class="chips tf-presets">
          <button v-for="p in Object.keys(st.src?.presets || {})" :key="p" class="chip" type="button" @click="editKind(null, p)">{{ presetName(p) }}</button>
        </div>
      </div>
    </div>

    <IterationsSection />

    <div class="locks">
      <h4>{{ t('ep.tk.sources') }}<span class="ep-h4r">{{ t('ep.tk.sources.hint') }}<button class="i" type="button" :aria-expanded="String(!!st.info.sources)" @click="st.info.sources = !st.info.sources" :aria-label="t('tf.why')">i</button></span></h4>
      <div v-if="st.info.sources" class="info" v-html="t('tf.i.sources')"></div>
      <template v-if="st.src">
        <div class="ep-bar"><SearchBar v-model="st.sq" :placeholder="t('tf.s.search')" /></div>
        <div class="tf-scroll">
          <div v-for="x in srcList" :key="x.id" class="srow">
            <b>{{ x.name }}</b><small>{{ srcSummary(x) }} · {{ lastRun(x) }}</small>
            <span class="ep-ctl"><span class="ag-tag" :class="{ acc: x.on }">{{ x.on ? t('tf.on') : t('tf.off') }}</span><button class="link" type="button" @click="openSource(x)">{{ t('tf.s.open') }} ›</button></span>
          </div>
          <!-- Every kind of source that can be connected is a row too, so the list is searchable from the start. -->
          <div v-for="c in presets" :key="c.type" class="srow">
            <b>{{ c.name }}</b><small>{{ t('tf.q.preset.' + c.type) }}</small>
            <span class="ep-ctl"><button class="link" type="button" @click="editKind(null, c.type)">{{ t('tf.q.newkind') }} ›</button></span>
          </div>
          <div v-if="!srcList.length && !presets.length" class="tf-empty">{{ t('tf.s.nohit', { q: st.sq }) }}</div>
        </div>
      </template>
    </div>
    <div v-if="st.msg && st.bad" class="ep-err"><p class="err" role="alert">{{ st.msg }}</p></div>
    <p v-else-if="st.msg" class="note" role="status">{{ st.msg }}</p>
    <FolderSection kind="tasks" @changed="load" />
  </div>

  <div v-else-if="st.screen === 'kind'" class="ep-sub">
  <PageHead :title="st.kdraft.name || t('tf.k.new')" :hint="'task-types/' + slug(st.kdraft.name) + '/TYPE.md'" :back="t('tf.back')" @back="back">
    <template v-if="st.kprev" #actions><CommunityShareButton kind="task-types" :name="st.kprev" /><PuzzleSend kind="task-types" :name="st.kprev" local /><button class="btn" type="button" :disabled="st.saving || st.kconfirm" @click="st.kconfirm = true">{{ t('tf.k.remove') }}</button></template>
  </PageHead>
  <ConfirmRow v-if="st.kconfirm" :question="st.hadSource ? t('tf.q.remove.sure') : t('tf.k.remove.sure')" :busy="st.saving" @yes="removeKind" @no="st.kconfirm = false" />
  <div class="ep-ed">
  <div class="tf ep-stack">
    <div class="locks">
      <h4>{{ t('ep.tk.kind.box') }}</h4>
      <div class="q-row">
        <span class="q-l">{{ t('tf.k.name') }}</span>
        <input class="inp" v-model="st.kdraft.name" :placeholder="t('tf.k.name.ph')">
        <small class="hintline">{{ t('tf.k.name.hint') }} <code>task-types/{{ slug(st.kdraft.name) }}/TYPE.md</code></small>
      </div>
    </div>

    <!-- 1 · Quelle: connection, access, test, raw data -->
    <div class="locks">
      <h4>{{ t('tf.q.title') }}<span>{{ srcStatus }}</span></h4>
      <div class="fold-in">
        <template v-if="!st.sdraft">
          <p class="hintline">{{ t('tf.q.nonehint') }}</p>
          <div class="chips"><button v-for="p in Object.keys(st.src?.presets || {})" :key="p" class="chip" type="button" @click="addSource(p)">+ {{ presetName(p) }}</button></div>
        </template>
        <template v-else>
          <div class="q-row q-inline">
            <span class="tf-sw"><button class="sw" type="button" role="switch" :aria-checked="String(st.sdraft.on)" :aria-label="t('tf.on')" @click="st.sdraft.on = !st.sdraft.on"></button>{{ st.sdraft.on ? t('tf.q.on') : t('tf.q.off') }}</span>
            <span style="flex:1"></span>
            <button class="link" type="button" @click="dropSource">{{ t('tf.q.drop') }}</button>
          </div>
          <template v-if="st.sdraft.type === 'mcp'">
            <div v-if="mcpSt.servers && !mcpSt.servers.length" class="q-row"><span class="hintline">{{ t('tf.m.none') }}</span></div>
            <div class="q-grid">
              <div class="q-row"><span class="q-l">{{ t('tf.m.server') }}</span>
                <select class="inp" :value="st.sdraft.connect.server" :aria-label="t('tf.m.server')" @change="pickServer($event.target.value)">
                  <option value="">{{ t('tf.m.pick') }}</option><option v-for="x in mcpSt.servers || []" :key="x.id" :value="x.id">{{ x.name }}</option>
                </select></div>
              <div class="q-row"><span class="q-l">{{ t('tf.m.tool') }}</span>
                <select class="inp mono" :value="st.sdraft.connect.tool" :disabled="!st.sdraft.connect.server || mcpSt.loading === st.sdraft.connect.server" :aria-label="t('tf.m.tool')" @change="pickTool($event.target.value)">
                  <option value="">{{ mcpSt.loading ? t('tf.q.testing') : t('tf.m.pick') }}</option><option v-for="x in mcpTools" :key="x.name" :value="x.name">{{ x.name }}</option>
                </select>
                <small class="hintline">{{ mcpTool ? mcpTool.description : t('tf.m.tools') }} <button v-if="st.sdraft.connect.server" class="link" type="button" @click="mcpToolsOf(st.sdraft.connect.server, true)">{{ t('tf.m.reload') }}</button></small>
                <small v-if="mcpSt.error" class="tf-bad">{{ mcpSt.error }}</small></div>
            </div>
            <div v-if="mcpArgs.length" class="q-row"><span class="q-l">{{ t('tf.m.args') }}</span>
              <div class="q-grid">
                <label v-for="a in mcpArgs" :key="a.name" class="q-arg"><span class="hintline mono">{{ a.name }}<b v-if="a.required" class="req">*</b> · {{ a.type }}</span>
                  <input class="inp mono" :value="argText(a)" :placeholder="a.description" @change="setArg(a, $event.target.value)"></label>
              </div></div>
            <div class="q-row"><span class="q-l">{{ t('tf.q.list') }} <button class="i" type="button" :aria-expanded="String(!!st.info.list)" @click="st.info.list = !st.info.list" :aria-label="t('tf.why')">i</button></span>
              <input class="inp mono" v-model="st.sdraft.connect.listPath" placeholder="issues"></div>
            <div v-if="st.info.list" class="info" v-html="t('tf.i.list')"></div>
            <div class="q-row"><small class="hintline">{{ t('tf.m.keys') }}</small></div>
          </template>
          <template v-else-if="st.sdraft.type === 'azure-devops'">
            <div class="q-grid">
              <div class="q-row"><span class="q-l">{{ t('tf.s.org') }}</span><input class="inp" v-model="st.sdraft.connect.org" placeholder="firma"></div>
              <div class="q-row"><span class="q-l">{{ t('tf.s.project') }}</span><input class="inp" v-model="st.sdraft.connect.project" placeholder="Metrics"></div>
            </div>
            <div class="q-row"><span class="q-l">{{ t('tf.s.query') }}</span><textarea class="inp mono" rows="2" v-model="st.sdraft.connect.query" :placeholder="t('tf.s.query.ph')"></textarea></div>
          </template>
          <template v-else>
            <div class="q-row"><span class="q-l">{{ t('tf.s.url') }}</span><input class="inp mono" v-model="st.sdraft.connect.url" placeholder="https://…"></div>
            <div class="q-grid">
              <div class="q-row"><span class="q-l">{{ t('tf.q.params') }}</span><input class="inp mono" v-model="st.sdraft.connect.params" placeholder="project=metrics&state=open"></div>
              <div class="q-row"><span class="q-l">{{ t('tf.q.list') }} <button class="i" type="button" :aria-expanded="String(!!st.info.list)" @click="st.info.list = !st.info.list" :aria-label="t('tf.why')">i</button></span>
                <input class="inp mono" v-model="st.sdraft.connect.listPath" placeholder="issues"></div>
            </div>
            <div v-if="st.info.list" class="info" v-html="t('tf.i.list')"></div>
          </template>
          <div v-if="st.sdraft.type !== 'mcp'" class="q-row">
            <span class="q-l">{{ t('tf.q.auth') }} <button class="i" type="button" :aria-expanded="String(!!st.info.auth)" @click="st.info.auth = !st.info.auth" :aria-label="t('tf.why')">i</button></span>
            <div v-if="st.info.auth" class="info" v-html="t('tf.i.auth')"></div>
            <span class="seg"><button v-for="m in (st.sdraft.type === 'azure-devops' ? ['browser', 'token', 'none'] : ['token', 'basic', 'none'])" :key="m" type="button" :aria-pressed="String(st.sdraft.auth.mode === m)" @click="st.sdraft.auth.mode = m">{{ t('tf.q.auth.' + m) }}</button></span>
            <div v-if="st.sdraft.auth.mode === 'token'" class="q-grid"><input class="inp mono" v-model="st.sdraft.auth.tokenVar" :aria-label="t('tf.q.var')" placeholder="API_TOKEN"></div>
            <div v-if="st.sdraft.auth.mode === 'basic'" class="q-grid">
              <input class="inp mono" v-model="st.sdraft.auth.userVar" :aria-label="t('tf.q.user')" placeholder="API_USER">
              <input class="inp mono" v-model="st.sdraft.auth.passVar" :aria-label="t('tf.q.pass')" placeholder="API_PASSWORD">
            </div>
            <small class="hintline">
              <template v-if="st.sdraft.auth.mode === 'browser'">{{ t('tf.s.token.browser') }}</template>
              <template v-else-if="st.sdraft.auth.mode === 'none'">{{ t('tf.s.token.none') }}</template>
              <template v-else><span v-for="e in envList" :key="e.name" class="envst" :class="e.set === true ? 'tf-ok' : e.set === false ? 'tf-bad' : ''">{{ e.set === true ? t('tf.s.token.set', { v: e.name }) : e.set === false ? t('tf.s.token.missing', { v: e.name }) : t('tf.q.env.unknown', { v: e.name }) }}</span></template>
            </small>
          </div>
          <div class="q-row q-inline">
            <button class="btn primary" type="button" :disabled="st.testing" @click="testSource">{{ st.testing ? t('tf.q.testing') : t('tf.q.test') }}</button>
            <span v-if="st.test" class="teststat" :class="st.test.ok ? 'tf-ok' : 'tf-bad'" aria-live="polite">{{ st.test.ok ? t('tf.q.ok', { n: st.test.count, ms: st.test.ms }) : st.test.error }}</span>
            <span v-else class="hintline">{{ t('tf.q.testhint') }}</span>
          </div>
          <details v-if="st.test && st.test.ok && st.test.sample.length" class="rawd">
            <summary>{{ t('tf.q.raw', { n: st.ex + 1, of: st.test.sample.length }) }}</summary>
            <div class="exnav">
              <button class="mv" type="button" :disabled="st.ex === 0" :aria-label="t('tf.q.prev')" @click="st.ex--">‹</button>
              <button class="mv" type="button" :disabled="st.ex >= st.test.sample.length - 1" :aria-label="t('tf.q.next')" @click="st.ex++">›</button>
            </div>
            <pre class="tf-pre">{{ JSON.stringify(ex, null, 2) }}</pre>
          </details>
          <div class="q-row">
            <span class="q-l">{{ t('tf.s.when') }}</span>
            <span class="seg"><button v-for="m in ['manual', 'open', 'timed', 'pull']" :key="m" type="button" :aria-pressed="String(st.sdraft.trigger.mode === m)" @click="st.sdraft.trigger.mode = m">{{ t('tf.s.trig.' + m) }}</button></span>
            <span v-if="st.sdraft.trigger.mode === 'timed'" class="tf-timed">
              <select class="inp" v-model="st.sdraft.trigger.every"><option value="daily">{{ t('tf.s.daily') }}</option><option value="hourly">{{ t('tf.s.hourly') }}</option></select>
              <template v-if="st.sdraft.trigger.every === 'daily'">{{ t('tf.s.at') }} <input class="inp" type="time" v-model="st.sdraft.trigger.at"></template>
            </span>
            <small class="hintline">{{ t('tf.s.trig.' + st.sdraft.trigger.mode + '.hint') }}</small>
          </div>
          <div class="q-grid">
            <div class="q-row"><span class="q-l">{{ t('tf.q.group') }}</span>
              <select class="inp" v-model="st.sdraft.groupBy"><option value="">{{ t('tf.q.group.none') }}</option><option v-for="k in (st.test?.keys || [])" :key="k.path" :value="'{' + k.path + '}'">{{ t('tf.q.group.by', { f: k.path }) }}</option>
                <option v-if="st.sdraft.groupBy && !(st.test?.keys || []).some(k => '{' + k.path + '}' === st.sdraft.groupBy)" :value="st.sdraft.groupBy">{{ st.sdraft.groupBy }}</option></select></div>
            <span class="src-chk"><button class="cb" type="button" role="checkbox" :aria-checked="String(!!st.sdraft.whenGone)" :aria-label="t('tf.s.gone')" @click="st.sdraft.whenGone = !st.sdraft.whenGone"></button> {{ t('tf.s.gone') }}</span>
          </div>
          <div v-if="savedSource" class="q-row q-inline">
            <button class="btn" type="button" :disabled="st.running" @click="runSource">{{ st.running ? t('tf.s.running') : t('tf.s.run') }}</button>
            <span class="hintline">{{ lastRun(savedSource) }}</span>
          </div>
        </template>
      </div>
    </div>

    <!-- 2 · Sorte: when the AI takes it, which flow -->
    <div class="locks">
      <h4>{{ t('tf.q.kind') }}<span>{{ t('tf.k.runs', { flow: kindFlow(st.kdraft) }) }}{{ st.kdraft.workflow ? ' · ' + t('tf.k.starts', { workflow: wfName(st.kdraft.workflow) }) : '' }}</span></h4>
      <div class="fold-in">
        <div class="q-row">
          <span class="q-l">{{ t('tf.k.when') }} <button class="i" type="button" :aria-expanded="String(!!st.info.kwhen)" @click="st.info.kwhen = !st.info.kwhen" :aria-label="t('tf.why')">i</button></span>
          <div v-if="st.info.kwhen" class="info" v-html="t('tf.i.kwhen')"></div>
          <textarea class="inp" rows="2" v-model="st.kdraft.when"></textarea>
        </div>
        <div class="q-row">
          <span class="q-l">{{ t('tf.k.flow') }}</span>
          <select class="inp" v-model="st.kdraft.flow">
            <option value="">{{ t('tf.k.flow.default') }}</option>
            <option v-for="f in st.cfg.flows.filter(x => x.on)" :key="f.id" :value="f.id">{{ f.name }}</option>
          </select>
        </div>
        <!-- which types may go below a task of this type (TYPE.md contains:, engine/lib/hierarchy.js) -->
        <div class="q-row">
          <span class="q-l">{{ t('hier.kind.contains') }}</span>
          <div class="chips"><button v-for="k in st.kinds.filter(x => x.id !== st.kprev)" :key="k.id" class="chip" type="button" :aria-pressed="String((st.kdraft.contains || []).includes(k.id))" @click="toggleContains(k.id)">{{ k.name }}</button></div>
          <small class="hintline">{{ (st.kdraft.contains || []).length ? t('hier.kind.contains.some') : t('hier.kind.contains.hint') }}</small>
        </div>
        <div class="q-row">
          <span class="q-l">{{ t('tf.k.workflow') }} <button class="i" type="button" :aria-expanded="String(!!st.info.kwf)" @click="st.info.kwf = !st.info.kwf" :aria-label="t('tf.why')">i</button></span>
          <div v-if="st.info.kwf" class="info" v-html="t('tf.i.kwf')"></div>
          <select class="inp" v-model="st.kdraft.workflow">
            <option value="">{{ t('tf.k.workflow.none') }}</option>
            <option v-for="w in st.wfs || []" :key="w.id" :value="w.id">{{ w.name }}</option>
          </select>
        </div>
        <div v-if="st.kdraft.workflow" class="q-row">
          <span class="q-l">{{ t('tf.k.startAt') }}</span>
          <select class="inp" v-model="st.kdraft.startAt">
            <option value="">{{ t('tf.k.startAt.none') }}</option>
            <option v-for="s in kindSteps" :key="s.folder" :value="s.folder">{{ s.name }}</option>
          </select>
          <small class="hintline">{{ t('tf.k.startAt.hint') }}</small>
        </div>
        <div v-if="st.kdraft.workflow && st.kdraft.startAt" class="q-row">
          <span class="q-l">{{ t('tf.k.jobFor') }}</span>
          <span class="seg" role="radiogroup" :aria-label="t('tf.k.jobFor')">
            <button v-for="j in ['hier', 'alle', 'erster']" :key="j" type="button" role="radio" :aria-checked="String((st.kdraft.jobFor || 'hier') === j)" @click="st.kdraft.jobFor = j">{{ t('tf.k.jobFor.' + j) }}</button>
          </span>
          <small class="hintline">{{ t('tf.k.jobFor.' + (st.kdraft.jobFor || 'hier') + '.text') }}</small>
        </div>
        <div class="q-row">
          <span class="q-l">{{ t('tf.k.lang') }}</span>
          <select id="tf-k-lang" class="inp" v-model="st.kdraft.language">
            <option value="">{{ t('dc.lang.work') }}</option>
            <option v-for="l in I18n.state.languages" :key="l.code" :value="l.code">{{ l.name }}</option>
          </select>
          <small class="hintline">{{ t('tf.k.lang.hint') }}</small>
        </div>
        <div class="q-row"><span class="q-l">{{ t('tf.k.body') }}</span><textarea class="inp" rows="3" v-model="st.kdraft.body" :placeholder="t('tf.k.body.ph')"></textarea></div>
      </div>
    </div>

    <!-- 3 · Felder, with the card right beside -->
    <div class="locks">
      <h4>{{ t('tf.k.fields') }}<span>{{ fieldSum }}</span></h4>
      <div class="fields-split">
        <div class="ft-wrap">
          <div v-if="st.info.kfields" class="info" v-html="t('tf.i.kfields')"></div>
          <div class="ft-scroll"><table class="ft">
            <thead><tr>
              <th v-if="st.sdraft" class="c">{{ t('tf.q.take') }}</th><th>{{ t('tf.q.ourname') }} <button class="i" type="button" :aria-expanded="String(!!st.info.kfields)" @click="st.info.kfields = !st.info.kfields" :aria-label="t('tf.why')">i</button></th>
              <th>{{ t('tf.k.type') }}</th><th v-if="st.sdraft">{{ t('tf.q.from') }}</th><th v-if="st.sdraft">{{ t('tf.q.example') }}</th>
              <th class="c">{{ t('tf.k.req') }}</th><th class="c th-card">{{ t('tf.k.card') }}</th><th></th>
            </tr></thead>
            <tbody>
              <!-- what every task has; with a source the heading and the key come from the data -->
              <tr class="fixed">
                <td v-if="st.sdraft" class="c">✓</td><td><b>title</b><small class="hintline">{{ t('tf.q.title.row') }}</small></td>
                <td><span class="hintline">{{ t('ftype.text') }}</span></td>
                <td v-if="st.sdraft"><input class="inp mono tplin" v-model="st.sdraft.map.title" :aria-label="t('tf.q.title.row')">
                  <span v-if="st.test?.keys" class="ins"><button v-for="k in st.test.keys.slice(0, 24)" :key="k.path" type="button" class="insb" @click="insert('title', k.path)">{{ '{' + k.path + '}' }}</button></span></td>
                <td v-if="st.sdraft"><span class="exv">{{ ex ? fill(st.sdraft.map.title, ex) : '–' }}</span></td>
                <td class="c">✓</td><td class="c">✓</td><td></td>
              </tr>
              <tr v-if="st.sdraft" class="fixed">
                <td class="c">✓</td><td><b>source</b><small class="hintline">{{ t('tf.q.key.row') }}</small></td>
                <td><span class="hintline">{{ t('ftype.text') }}</span></td>
                <td><input class="inp mono tplin" v-model="st.sdraft.map.key" :aria-label="t('tf.q.key.row')">
                  <small v-if="keyCheck !== null" :class="keyCheck ? 'tf-ok' : 'tf-bad'">{{ keyCheck ? t('tf.q.key.ok') : t('tf.q.key.bad') }}</small></td>
                <td><span class="exv">{{ ex ? fill(st.sdraft.map.key, ex) : '–' }}</span></td>
                <td class="c">✓</td><td class="c">–</td><td></td>
              </tr>
              <!-- every value the source sends: tick to take it over -->
              <tr v-for="r in keyRows" :key="r.path" :class="{ off: !r.f }">
                <td class="c"><button class="cb" type="button" role="checkbox" :aria-checked="String(!!r.f)" :aria-label="t('tf.q.take') + ' ' + r.path" @click="take(r)"></button></td>
                <td><input v-if="r.f" class="inp mono" :value="r.f.id" :aria-label="t('tf.q.ourname')" @change="renameField(r.f, $event.target.value)"><span v-else class="muted mono">–</span></td>
                <td class="ftype"><template v-if="r.f"><select class="inp" :value="r.f.type || 'text'" :aria-label="t('tf.k.type')" @change="setType(r.f, $event.target.value)"><option v-for="ty in FTYPES" :key="ty" :value="ty">{{ t('ftype.' + ty) }}</option></select>
                  <input v-if="WITH_VALUES.includes(r.f.type)" class="inp fvals" :value="valuesText(r.f)" :placeholder="t('tf.k.values.ph')" :aria-label="t('tf.k.values')" @change="setValues(r.f, $event.target.value)"></template><span v-else class="hintline">{{ t('ftype.' + (r.type || 'text')) }}</span></td>
                <td><code>{{ '{' + r.path + '}' }}</code></td>
                <td><span class="exv" :title="r.sample">{{ r.sample || '–' }}</span></td>
                <td class="c"><button class="cb" type="button" role="checkbox" :aria-checked="String(!!(r.f && r.f.required))" :aria-label="t('tf.k.req')" :disabled="!r.f" @click="r.f.required = !r.f.required"></button></td>
                <td class="c"><button class="cb" type="button" role="checkbox" :aria-checked="String(!!(r.f && st.kdraft.card.includes(r.f.id)))" :aria-label="t('tf.k.card')" :disabled="!r.f" @click="toggleCard(r.f)"></button></td>
                <td></td>
              </tr>
              <!-- own fields: free name, with a source a value from one or more fields -->
              <tr v-for="(f, i) in ownFields" :key="'own' + i">
                <td v-if="st.sdraft" class="c">✓</td>
                <td><input class="inp mono" :value="f.id" :placeholder="t('tf.k.field.ph')" :aria-label="t('tf.q.ourname')" @change="f.id ? renameField(f, $event.target.value) : (f.id = slug($event.target.value))"></td>
                <td class="ftype"><select class="inp" :value="f.type || 'text'" :aria-label="t('tf.k.type')" @change="setType(f, $event.target.value)"><option v-for="ty in FTYPES" :key="ty" :value="ty">{{ t('ftype.' + ty) }}</option></select>
                  <input v-if="WITH_VALUES.includes(f.type)" class="inp fvals" :value="valuesText(f)" :placeholder="t('tf.k.values.ph')" :aria-label="t('tf.k.values')" @change="setValues(f, $event.target.value)"></td>
                <td v-if="st.sdraft"><input class="inp mono" v-model="f.from" :placeholder="t('tf.q.from.ph')" :aria-label="t('tf.q.from')"></td>
                <td v-if="st.sdraft"><span class="exv">{{ ex && f.from ? fill(f.from, ex) : '–' }}</span></td>
                <td class="c"><button class="cb" type="button" role="checkbox" :aria-checked="String(!!f.required)" :aria-label="t('tf.k.req')" @click="f.required = !f.required"></button></td>
                <td class="c"><button class="cb" type="button" role="checkbox" :aria-checked="String(st.kdraft.card.includes(f.id))" :aria-label="t('tf.k.card')" :disabled="!f.id" @click="toggleCard(f)"></button></td>
                <td><button class="link" type="button" @click="removeField(f)">{{ t('tf.k.field.remove') }}</button></td>
              </tr>
            </tbody>
          </table></div>
          <p v-if="st.sdraft && !st.test" class="hintline ft-note">{{ t('tf.q.testfirst') }}</p>
          <button class="item add" type="button" @click="addField">+ {{ st.sdraft ? t('tf.q.field.add') : t('tf.k.field.add') }}</button>
        </div>
        <div class="cardside">
          <span class="prevlbl">{{ t('tf.k.preview') }}</span>
          <div class="pbox"><div class="tcard"><span class="kind"><span class="kname">{{ st.kdraft.name }}</span><span class="uid">T-9PX2</span></span><span class="ttl">{{ cardTitle }}</span>
            <span v-if="cardFields.length" class="tcard-f"><span v-for="f in cardFields" :key="f.id"><b>{{ f.id }}</b> {{ valueOf(f) }}</span></span></div>
            <small class="hintline">{{ st.sdraft && ex ? t('tf.q.card.from', { n: st.ex + 1 }) + ' ' : '' }}{{ cardFields.length ? t('tf.k.card.hint') : t('tf.k.card.none') }}</small></div>
        </div>
      </div>
    </div>

    <!-- 4 · Abschnitte: order, what belongs in each, with a source what fills it -->
    <div class="locks">
      <h4>{{ t('tf.k.parts') }}<span>{{ st.kdraft.parts.length ? st.kdraft.parts.map(partLabel).join(' · ') : t('tf.k.parts.none') }}</span></h4>
      <div class="fold-in">
        <div class="info" v-if="st.info.kparts" v-html="t('tf.i.kparts')"></div>
        <button class="link" type="button" style="justify-self:start" :aria-expanded="String(!!st.info.kparts)" @click="st.info.kparts = !st.info.kparts">{{ t('tf.why') }}</button>
        <div class="parts-ed">
          <div v-for="(p, i) in st.kdraft.parts" :key="p + i" class="part-card">
            <div class="part-row">
              <span class="lay-n">{{ i + 1 }}</span>
              <input class="inp" :value="partLabel(p)" :aria-label="t('tf.k.part.name')" @change="renamePart(i, $event.target.value)">
              <button class="mv" type="button" :disabled="i === 0" :aria-label="t('tf.k.part.up')" @click="movePart(i, -1)">↑</button>
              <button class="mv" type="button" :disabled="i === st.kdraft.parts.length - 1" :aria-label="t('tf.k.part.down')" @click="movePart(i, 1)">↓</button>
              <button class="link" type="button" @click="removePart(i)">{{ t('tf.k.field.remove') }}</button>
            </div>
            <label class="part-about"><span class="q-l">{{ t('tf.k.part.about') }}</span>
              <textarea class="inp" rows="2" v-model="st.kdraft.about[p]" :placeholder="PARTS.includes(p) ? t('tf.part.' + p + '.about') : t('tf.k.part.about.ph')"></textarea></label>
            <p v-if="agentGone((st.kdraft.modes || {})[p])" class="err" role="alert"><b>{{ t('del.agentMissing', { names: st.kdraft.modes[p] }) }}</b> <span>{{ t('del.agentMissing.todo') }}</span></p>
            <label class="part-about"><span class="q-l">{{ t('tph.k.mode') }}</span>
              <select class="inp" :value="(st.kdraft.modes || {})[p] || ''" @change="st.kdraft.modes = { ...(st.kdraft.modes || {}), [p]: $event.target.value }">
                <option value="">{{ t('tph.k.mode.none') }}</option>
                <option v-for="a in (st.agents || [])" :key="a.name" :value="a.name">{{ a.name }}</option>
              </select></label>
            <span v-if="(st.kdraft.modes || {})[p]" class="part-check"><button class="cb" type="button" role="checkbox" :aria-checked="String((st.kdraft.check || {})[p] !== false)" :aria-label="t('tph.k.check')" @click="st.kdraft.check = { ...(st.kdraft.check || {}), [p]: (st.kdraft.check || {})[p] === false ? undefined : false }"></button>{{ t('tph.k.check') }}</span>
            <label v-if="st.sdraft" class="part-about"><span class="q-l">{{ t('tf.q.part.fill') }}</span>
              <input class="inp mono" v-model="st.sdraft.map.parts[p]" :placeholder="t('tf.q.part.fill.ph')"></label>
          </div>
          <p v-if="!st.kdraft.parts.length" class="hintline">{{ t('tf.k.parts.none') }}</p>
          <div class="part-add">
            <input class="inp" v-model="st.newPart" :placeholder="t('tf.k.part.ph')" @keydown.enter.prevent="addPart(st.newPart)">
            <button class="btn" type="button" :disabled="!st.newPart.trim()" @click="addPart(st.newPart)">{{ t('tf.k.part.add') }}</button>
          </div>
          <div class="part-card tph-k">
            <p class="hintline" style="margin:0">{{ t('tph.k.hint') }}</p>
            <p v-if="agentGone(st.kdraft.abschluss)" class="err" role="alert"><b>{{ t('del.agentMissing', { names: st.kdraft.abschluss }) }}</b> <span>{{ t('del.agentMissing.todo') }}</span></p>
            <label class="part-about"><span class="q-l">{{ t('tph.k.final') }}</span>
              <select class="inp" v-model="st.kdraft.abschluss">
                <option value="">{{ t('tph.k.mode.none') }}</option>
                <option v-for="a in (st.agents || [])" :key="a.name" :value="a.name">{{ a.name }}</option>
              </select></label>
            <span class="part-check"><button class="cb" type="button" role="checkbox" :aria-checked="String(st.kdraft.autoStart !== false)" :aria-label="t('tph.k.auto')" @click="st.kdraft.autoStart = st.kdraft.autoStart === false"></button>{{ t('tph.k.auto') }}</span>
            <span class="part-check"><button class="cb" type="button" role="checkbox" :aria-checked="String(st.kdraft.card.includes('phase'))" :aria-label="t('tph.k.card')" @click="st.kdraft.card.includes('phase') ? st.kdraft.card.splice(st.kdraft.card.indexOf('phase'), 1) : st.kdraft.card.push('phase')"></button>{{ t('tph.k.card') }}</span>
          </div>
          <div v-if="PARTS.some(p => !st.kdraft.parts.includes(p))" class="chips">
            <span class="hintline">{{ t('tf.k.part.suggest') }}</span>
            <button v-for="p in PARTS.filter(p => !st.kdraft.parts.includes(p))" :key="p" class="chip" type="button" @click="addPart(p)">+ {{ t('tf.part.' + p) }}</button>
          </div>
        </div>
      </div>
    </div>

    <!-- Gewichtung: exceptions for tasks of this type (engine/lib/weights.js) -->
    <div class="locks">
      <h4>{{ t('wt.type.title') }}<span>{{ Object.keys(st.kdraft.weights || {}).length ? t('wt.type.n', { n: Object.keys(st.kdraft.weights).length }) : t('wt.type.none') }}</span></h4>
      <div class="fold-in">
        <p class="hintline">{{ t('wt.type.hint') }}</p>
        <div v-for="(w, k) in (st.kdraft.weights || {})" :key="k" class="wt-row">
          <span class="wt-k"><small>{{ t('wt.art.' + k.split(':')[0]) }}</small><b>{{ k.split(':').slice(1).join(':') }}</b><WeightBadge :k="k" /></span>
          <select class="inp inl" :value="typeChoice(w)" :aria-label="k" @change="setTypeWeight(k, $event.target.value)">
            <option v-for="c in ['should', 'must-tell', 'must-block']" :key="c" :value="c">{{ t('wt.c.' + c) }}</option>
          </select>
          <select class="inp inl" :value="w.for" :aria-label="t('wt.for')" @change="st.kdraft.weights[k] = { ...w, for: $event.target.value }">
            <option v-for="x in ['linked', 'always']" :key="x" :value="x">{{ t('wt.for.' + x) }}</option>
          </select>
          <button type="button" class="link" :aria-label="t('rl.drop')" @click="dropTypeWeight(k)">✕</button>
        </div>
        <select id="tf-wt-add" class="inp" value="" @change="addTypeWeight($event.target.value); $event.target.value = ''">
          <option value="">+ {{ t('wt.type.add') }}</option>
          <optgroup v-for="g in typeItems" :key="g.art" :label="t('wt.art.' + g.art)"><option v-for="x in g.items" :key="x" :value="g.art + ':' + x">{{ x }}</option></optgroup>
        </select>
      </div>
    </div>

    <!-- 5 · task.md as it will be created; 6 · TYPE.md -->
    <div class="locks">
      <h4>{{ t('tf.k.preview.task') }}<span>{{ st.sdraft && ex ? t('tf.q.md.from', { n: st.ex + 1 }) : t('tf.q.md.sum') }}</span></h4>
      <div class="fold-in"><div class="pbox task-prev">
        <span class="td-file">task.md</span>
        <dl class="tp-fields">
          <template v-for="f in previewFields" :key="f.id"><dt>{{ f.id }}<b v-if="f.required" :title="t('tf.k.req')">*</b></dt><dd>{{ f.value }}</dd></template>
        </dl>
        <div class="tp-title">{{ cardTitle }}</div>
        <div v-for="(p, i) in st.kdraft.parts" :key="p + i" class="tp-part"><span>## {{ partLabel(p) }}</span><small v-if="(st.kdraft.about[p] || '').trim()" class="tp-about">&lt;!-- {{ st.kdraft.about[p] }} --&gt;</small><small>{{ partText(p) }}</small></div>
        <small v-if="!st.kdraft.parts.length" class="hintline">{{ t('tf.k.parts.none') }}</small>
      </div></div>
    </div>
    <div class="locks"><h4>{{ t('tf.k.raw') }}</h4><pre class="tf-pre">{{ kindRaw }}</pre></div>
    <RegistryEntry v-if="st.kprev" block area="templates" group="taskTypes" :name="st.kdraft.name" />
  </div>
  <ChangePanel puzzle="task-types" :id="st.kprev || ''" :input="kindInput" :dirty="kindDirty" :saving="st.saving" only :commit="st.git" @save="saveKind(true)" @save-only="saveKind(false)" @cancel="back">
    <p v-if="st.msg && st.bad" class="err" role="alert">{{ st.msg }}</p>
    <p v-else-if="st.msg" class="note" role="status">{{ st.msg }}</p>
  </ChangePanel>
  </div>
  </div>

  <div v-else-if="st.screen === 'editor'" class="ep-sub">
  <PageHead :title="st.draft.name" :hint="'tasks/' + slug(st.draft.name) + '/'" :back="t('tf.back')" @back="back">
    <template #actions>
      <span class="ep-opt"><button class="sw" type="button" role="switch" :aria-checked="String(st.draft.on)" :aria-label="t('tf.on')" @click="st.draft.on = !st.draft.on"></button><span class="hintline">{{ st.draft.on ? t('tf.on') : t('tf.off') }}</span></span>
      <span class="ep-opt"><button class="cb" type="button" role="checkbox" :aria-checked="String(!!st.draft.default)" :aria-label="t('tf.default')" @click="st.draft.default = !st.draft.default"></button><span class="hintline">{{ t('tf.default') }}</span></span>
      <button v-if="st.index >= 0" class="btn" type="button" :disabled="st.saving || st.confirmRemove" @click="st.confirmRemove = true">{{ t('tf.remove') }}</button>
    </template>
  </PageHead>
  <ConfirmRow v-if="st.confirmRemove" :question="t('tf.remove.sure')" :busy="st.saving" @yes="removeFlow" @no="st.confirmRemove = false" />
  <div class="ep-ed">
  <div class="tf ep-stack">
    <div class="locks">
      <h4>{{ t('ep.tk.flow.box') }}</h4>
      <div class="q-row">
        <span class="q-l">{{ t('tf.name') }} <button class="i" type="button" :aria-expanded="String(!!st.info.name)" @click="st.info.name = !st.info.name" :aria-label="t('tf.why')">i</button></span>
        <div v-if="st.info.name" class="info" v-html="t('tf.i.name')"></div>
        <input class="inp" v-model="st.draft.name">
        <small class="hintline">{{ t('tf.folder') }} <code>tasks/{{ slug(st.draft.name) }}/</code></small>
      </div>
      <div class="q-row">
        <span class="q-l">{{ t('tf.extra') }} <button class="i" type="button" :aria-expanded="String(!!st.info.extra)" @click="st.info.extra = !st.info.extra" :aria-label="t('tf.why')">i</button></span>
        <div v-if="st.info.extra" class="info" v-html="t('tf.i.extra')"></div>
        <textarea class="inp" rows="2" v-model="st.draft.info"></textarea>
      </div>
    </div>

    <div class="locks">
      <h4>{{ t('tf.steps') }}<span>{{ t('tf.tree.sum', { n: st.draft.steps.length }) }}</span></h4>
      <div class="fold-in">
      <p class="hintline ep-flowline"><template v-for="(s, i) in sorted(st.draft)" :key="i">{{ i ? ' ' + fwd() + ' ' : '' }}<bdi>{{ s.name }}</bdi></template></p>
      <button class="link" type="button" style="justify-self:start" :aria-expanded="String(!!st.info.steps)" @click="st.info.steps = !st.info.steps">{{ t('tf.why') }}</button>
      <div v-if="st.info.steps" class="info" v-html="t('tf.i.steps')"></div>
      <p class="share-note" style="padding-top:12px">{{ t('tf.steps.hint', { dir: 'tasks/' + slug(st.draft.name) + '/' }) }}</p>
      <details v-for="s in sorted(st.draft)" :key="st.draft.steps.indexOf(s)" class="stepd" :open="!!st.open[st.draft.steps.indexOf(s)]" @toggle="st.open[st.draft.steps.indexOf(s)] = $event.target.open">
        <summary><span class="lay-n">{{ s.n }}</span><b>{{ s.name }}</b><code class="dir">{{ folder(s) }}/</code><small>{{ s.when || t('tf.step.norule') }}</small></summary>
        <div class="st-ed">
          <label class="numl">{{ t('tf.step.no') }}<input class="num" type="number" min="1" :max="st.draft.steps.length" :value="s.n" @change="renumber(s, $event.target.value)"></label>
          <div class="st-f">
            <label>{{ t('tf.step.name') }}<input class="inp b" v-model="s.name"></label>
            <label>{{ t('tf.step.what') }}<input class="inp" v-model="s.what"></label>
            <label>{{ t('tf.step.when') }}<input class="inp" v-model="s.when"></label>
            <button v-if="st.draft.steps.length > 1" class="link" type="button" style="justify-self:start" @click="removeStep(s)">{{ t('tf.step.remove') }}</button>
          </div>
        </div>
      </details>
      <button class="item add" type="button" @click="addStep">+ {{ t('tf.step.add') }}</button>
      </div>
    </div>

    <div class="locks">
      <h4>{{ t('tf.layout') }}<span>{{ rows[2].length ? t('tf.layout.sum2', { a: rows[1].length, b: rows[2].length }) : t('tf.layout.sum1', { a: rows[1].length }) }}</span></h4>
      <div class="fold-in">
      <button class="link" type="button" style="justify-self:start" :aria-expanded="String(!!st.info.layout)" @click="st.info.layout = !st.info.layout">{{ t('tf.why') }}</button>
      <div v-if="st.info.layout" class="info" v-html="t('tf.i.layout')"></div>
      <p class="share-note" style="padding-top:12px">{{ t('tf.layout.hint') }}</p>
      <div class="lay">
        <div v-for="r in [1, 2]" :key="r" class="lay-row" @dragover.prevent @drop.prevent="dropOn(r, null)">
          <span v-if="!rows[r].length" class="lay-empty">{{ t('tf.layout.row', { n: r }) }}</span>
          <div v-for="s in rows[r]" :key="st.draft.steps.indexOf(s)" class="lay-b" draggable="true" :style="{ flex: W[s.w] || W.m }"
            @dragstart="dragStart(s)" @dragover.prevent @drop.prevent.stop="dropOn(r, s)">
            <span class="lay-h"><span class="lay-n">{{ s.n }}</span><b>{{ s.name }}</b></span>
            <small>{{ t('tf.w.' + (s.w || 'm')) }}</small>
            <span class="lay-grip" :title="t('tasks.grip')" @pointerdown.prevent.stop="grip($event, s)"></span>
          </div>
        </div>
      </div>
      </div>
    </div>

    <div class="locks"><h4>{{ t('tf.preview.claude') }}<span>{{ t('tf.preview.claude.sum') }}</span></h4><pre class="tf-pre">{{ st.preview }}</pre></div>
    <div class="locks"><h4>{{ t('tf.preview.tree') }}<span>{{ 'tasks/' + slug(st.draft.name) + '/ · ' + t('tf.tree.sum', { n: st.draft.steps.length }) }}</span></h4>
      <div class="ep-pad"><button class="i" type="button" :aria-expanded="String(!!st.info.tree)" @click="st.info.tree = !st.info.tree" :aria-label="t('tf.why')">i</button><div v-if="st.info.tree" class="info" v-html="t('tf.i.tree')"></div></div>
      <pre class="tf-pre">{{ tree }}</pre>
    </div>
  </div>
  <ChangePanel puzzle="settings" id="flows" :input="flowInput" :dirty="flowDirty" :saving="st.saving" only :commit="st.git" @save="saveDraft(true)" @save-only="saveDraft(false)" @cancel="back">
    <p v-if="st.msg && st.bad" class="err" role="alert">{{ st.msg }}</p>
    <p v-else-if="st.msg" class="note" role="status">{{ st.msg }}</p>
  </ChangePanel>
  </div>
  </div>`,
};
