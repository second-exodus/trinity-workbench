import { reactive, computed, onMounted, watch } from 'vue';
import { t } from '../core/i18n.js';
import { api } from '../core/api.js';
import { app, show } from '../core/store.js';
import { useUnsaved, leaveOk } from '../core/leave.js';
import { choiceOf, fromChoice } from '../core/weights.js';
import McpPick from './McpPick.js';
import ChangePanel from './ChangePanel.js';
import AiMark from './AiMark.js';
import PageHead from './PageHead.js';
import ConfirmRow from './ConfirmRow.js';
import SearchBar from './SearchBar.js';
import StateLine from './StateLine.js';
import { aiOf, aiLine } from '../core/ai-models.js';
import FolderSection from './FolderSection.js';
import { kernParts, loadKernParts, setPart, partsOf } from '../core/coreparts.js';
import PuzzleAgentMark from './PuzzleAgentMark.js';

/**
 * Einstellungen › Agents (engine/lib/agent-roles.js, design entwicklung/design/agents-settings.html,
 * design standard entwicklung/design/design-standard/screens/einstellungen-projekt.js ep-agents-*, ep-pfad).
 * What holds for all agents — agents themselves are made in Brain › Agents:
 *   Rollen               templates for new agents (search + „+“); Trinity brings Tester, Reviewer, Planer; an own one wins
 *   Mitgelieferte        the agents of the areas, on/off in this project (switch: at once)
 *   Neue Agents bekommen model and tools when no role is picked (at once, „Gespeichert“ at the row)
 *   Deine Agents         every agent with its model; a click opens its settings
 *   Wohin Trinity …      the folder each AI system reads (Claude Code, Copilot; Cursor has none) — the path pattern
 *   Ordner               FolderSection
 * A role opens on its own page (editor: boxes left, ChangePanel right). An agent's settings open from Brain › Agents
 * too (openSettings('agents', { agent })): then Zurück goes back to the agent in the Brain, otherwise to the hub.
 */
const MODELS = ['inherit', 'sonnet', 'opus', 'haiku'];
const blank = () => ({ name: '', description: '', model: 'inherit', tools: ['read', 'search'], skills: [], rules: [], conventions: [], modules: [], weights: {}, body: '' });
const clone = x => JSON.parse(JSON.stringify(x));

export default {
  components: { PuzzleAgentMark, FolderSection, McpPick, ChangePanel, AiMark, PageHead, ConfirmRow, SearchBar, StateLine },
  setup() {
    const st = reactive({ loading: true, error: '', page: 'hub', roles: [], settings: null, tools: [], dir: '', shipped: [], opts: { skills: [], rules: [], conventions: [], modules: [], mcpServers: [] },
      cur: null, was: null, file: '', origin: 'own', msg: '', bad: false, at: '', saving: false, pathEdit: null, sk: '', agents: [], ag: null, agFrom: '', other: false, base: '',
      ask: false, rq: '', aq: '' });
    // a message stands where it belongs (at = the row or page that caused it)
    const say = (m, bad = false, at = '') => { st.msg = m; st.bad = bad; st.at = at; };
    const take = r => Object.assign(st, { roles: r.roles || [], settings: r.settings, tools: r.tools || [], dir: r.dir || '', shipped: r.shipped || [] });
    async function load() {
      try { take(await api.agentRoles()); st.error = ''; } catch (e) { st.error = e.message; } finally { st.loading = false; }
    }
    async function reload() { st.loading = true; st.error = ''; await load(); await loadAgents(); }
    const loadAgents = async () => { try { st.agents = (await api.agents()).agents || []; } catch { st.agents = []; } };
    onMounted(async () => {
      loadKernParts();
      await load();
      await loadAgents();
      if (app.settingsAgent) openAgent(app.settingsAgent, 'brain');
      try { st.opts = { ...st.opts, ...(await api.agentOptions()) }; } catch { /* the lists stay empty */ }
    });
    // already open and asked again from Brain › Agents
    watch(() => app.settingsAgent, n => { if (n) openAgent(n, 'brain'); });
    const done = (r, ok, at) => say(ok + (r.error === 'staged' ? ' ' + t('ag.notCommitted') : ''), false, at);

    // ── settings for all agents: each value saved at once ──
    async function setSettings(patch, ok, at) {
      try {
        const r = await api.agentSettings(patch);
        if (!r.ok) return say(t('sag.err.' + (r.error || 'other')), true, at);
        take(r); done(r, ok, at);
      } catch (e) { say(t('ep.failed', { msg: e.message }), true, at); }
    }
    const toggleShipped = a => setSettings({ off: a.off ? st.settings.off.filter(x => x !== a.name) : [...st.settings.off, a.name] }, t(a.off ? 'sag.on' : 'sag.off', { name: a.name }), 'ship:' + a.name);
    function editPath(k) { st.pathEdit = st.pathEdit && st.pathEdit.k === k ? null : { k, v: st.settings.paths[k] }; }
    async function savePath(reset = false, k = st.pathEdit && st.pathEdit.k) {
      const v = reset ? st.settings.defaultPaths[k] : st.pathEdit.v;
      await setSettings({ paths: { [k]: v } }, t('sag.path.saved'), 'path:' + k);
      st.pathEdit = null;
    }
    const toggleDefaultTool = x => { const d = st.settings.defaults; setSettings({ defaults: { model: d.model, tools: d.tools.includes(x) ? d.tools.filter(y => y !== x) : [...d.tools, x] } }, t('ep.saved'), 'def:tools'); };
    const saveModel = m => setSettings({ defaults: { model: m, tools: st.settings.defaults.tools } }, t('ep.saved'), 'def:model');

    // ── lists ──
    const has0 = (q, ...xs) => !q || xs.join(' ').toLowerCase().includes(q);
    const rolesShown = computed(() => { const q = st.rq.trim().toLowerCase(); return st.roles.filter(r => has0(q, r.name, r.description, r.id)); });
    const agentsShown = computed(() => { const q = st.aq.trim().toLowerCase(); return st.agents.filter(a => has0(q, a.name, a.description || '', a.area || '')); });
    const roleTag = r => (r.origin === 'trinity' ? t('hk.origin.trinity') : r.overrides ? t('sag.ownCopy') : t('ep.ag.own'));

    // ── one agent's settings: its model (saved into its file like Brain › Agents does) ──
    const modelName = m => (MODELS.includes(m || 'inherit') ? t('ag.model.' + (m || 'inherit')) : m);
    // an agent's model is set on its own page in Brain › Agents (design agent-einstellungen.html: one page, no second
    // place for „Sonnet, Opus …“); from here a click opens it there with Modell unfolded
    function openAgent(name) { app.settingsAgent = ''; app.homeTab = 'agents'; app.brainAgent = name; app.brainLine = 'model'; show('home'); }
    async function openAgentHere(name, from = 'hub') {
      app.settingsAgent = '';
      say('');
      try {
        const r = await api.agent(name);
        if (!r.ok && !r.name) return say(t('sag.err.agentMissing', { name }), true, 'hub');
        st.ag = { conventions: [], hooks: [], docs: [], modules: [], weights: {}, ...r, model: r.model || 'inherit' };
        st.other = !MODELS.includes(st.ag.model);
        st.base = st.ag.model;
        st.agFrom = from;
        if (from === 'brain') app.from = null;   // Zurück leads into the Brain (toBrain), not to an older origin
        st.page = 'agent';
      } catch (e) { say(t('ep.failed', { msg: e.message }), true, 'hub'); }
    }
    function pickModel(m) { st.other = m === null; if (m !== null) st.ag.model = m; else if (MODELS.includes(st.ag.model)) st.ag.model = ''; }
    async function saveAgentModel() {
      const a = st.ag;
      st.saving = true;
      try {
        const r = await api.agentSave({ was: a.name, name: a.name, description: a.description, when: a.when, skills: a.skills, rules: a.rules, modules: a.modules, docs: a.docs, conventions: a.conventions, hooks: a.hooks,
          tools: a.tools, model: String(a.model || '').trim() || 'inherit', body: a.body, weights: a.weights, role: a.role || '' });
        if (!r.ok) return say(t('sag.err.other'), true, 'agent');
        st.ag = { ...st.ag, ...r.agent }; st.base = st.ag.model;
        await loadAgents();
        done(r, t('sag.model.saved', { name: a.name, model: modelName(r.agent.model || 'inherit') }), 'agent');
      } catch (e) { say(t('ep.failed', { msg: e.message }), true, 'agent'); } finally { st.saving = false; }
    }
    // back into the agent in Brain › Agents
    function toBrain() { app.homeTab = 'agents'; app.brainAgent = st.ag ? st.ag.name : ''; show('home'); }
    const agentBack = computed(() => (st.agFrom === 'brain' && st.ag ? t('home.nav.brain') + ' › ' + t('home.nav.agents') + ' › ' + st.ag.name : t('settings.nav.agents')));

    // ── a role ──
    function openRole(r) {
      st.cur = r ? clone({ name: r.name, description: r.description, model: r.model, tools: r.tools, skills: r.skills, rules: r.rules, conventions: r.conventions, modules: r.modules, weights: r.weights || {}, body: r.body }) : blank();
      st.was = r ? r.id : null; st.file = r ? r.file || '' : ''; st.origin = r ? r.origin : 'own'; st.page = 'role'; st.ask = false; say('');
      st.base = r ? JSON.stringify(st.cur) : '';   // '' = new
    }
    function close() { st.page = 'hub'; st.cur = null; st.ag = null; st.ask = false; }
    // Zurück, Abbrechen: unsaved changes ask first; an agent opened from the Brain goes back there
    async function back() {
      if (!(await leaveOk())) return;
      const brain = st.page === 'agent' && st.agFrom === 'brain';
      if (brain) { st.base = st.ag ? st.ag.model : ''; toBrain(); }
      close(); say('');
    }
    async function saveRole() {
      st.saving = true;
      try {
        const r = await api.agentRoleSave(st.cur, st.was);
        if (!r.ok) return say(t('sag.err.' + (r.error || 'other')), true, 'role');
        take(r); st.was = r.role.id; st.file = r.role.file || st.file; st.origin = 'own'; st.base = JSON.stringify(st.cur); done(r, t('cv.saved'), 'role');
      } catch (e) { say(t('ep.failed', { msg: e.message }), true, 'role'); } finally { st.saving = false; }
    }
    // Entfernen asks in the row first (ConfirmRow); only „Entfernen“ there removes and commits
    async function removeRole() {
      st.ask = false;
      try {
        const r = await api.agentRoleRemove(st.was);
        if (!r.ok) return say(t('sag.err.' + (r.error || 'other')), true, 'role');
        take(r); close(); done(r, t('cv.removed'), 'hub');
      } catch (e) { say(t('ep.failed', { msg: e.message }), true, 'role'); }
    }
    const has = (k, x) => (st.cur[k] || []).includes(x);
    const flip = (k, x) => { st.cur[k] = has(k, x) ? st.cur[k].filter(y => y !== x) : [...(st.cur[k] || []), x]; };
    const roleMcp = computed({
      get: () => (st.cur ? st.cur.tools.filter(x => x.startsWith('mcp:')).map(x => x.slice(4)) : []),
      set: v => { st.cur.tools = [...st.cur.tools.filter(x => !x.startsWith('mcp:')), ...v.map(x => 'mcp:' + x)]; },
    });
    const links = computed(() => (st.cur ? [...st.cur.skills.map(x => 'skill:' + x), ...st.cur.rules.map(x => 'rule:' + x), ...st.cur.conventions.map(x => 'convention:' + x), ...st.cur.modules.map(x => 'module:' + x)] : []));
    const linkWeight = k => { const w = st.cur.weights[k]; return w ? choiceOf(w) : ''; };
    function setLinkWeight(k, c) { const n = { ...st.cur.weights }; if (!c) delete n[k]; else n[k] = fromChoice(c, { check: 'before-write', for: 'linked' }); st.cur.weights = n; }
    const skillsShown = computed(() => { const q = st.sk.trim().toLowerCase(); return (st.opts.skills || []).filter(s => !q || (s.id + ' ' + s.description).toLowerCase().includes(q)).slice(0, 40); });
    // for the column on the right
    const roleDirty = computed(() => !!st.cur && (!st.base || JSON.stringify(st.cur) !== st.base));
    const agentInput = computed(() => (st.ag ? { model: String(st.ag.model || '').trim() || 'inherit' } : {}));
    const agentDirty = computed(() => !!st.ag && String(st.ag.model || '') !== String(st.base || ''));
    useUnsaved(() => (st.page === 'role' && roleDirty.value) || (st.page === 'agent' && agentDirty.value));
    const toolsOf = r => r.tools.filter(x => !x.startsWith('mcp:')).map(x => t('ag.tool.' + x)).concat(r.tools.filter(x => x.startsWith('mcp:')));

    return { kernParts, partsOf, setPart, load, reload, aiOf, aiLine, MODELS, modelName, openAgent, pickModel, saveAgentModel, toBrain, agentBack, t, st, toggleShipped, editPath, savePath, toggleDefaultTool, saveModel, openRole, back, saveRole, removeRole, has, flip, roleMcp, links, linkWeight, setLinkWeight, skillsShown, toolsOf, roleDirty, agentInput, agentDirty, rolesShown, agentsShown, roleTag };
  },
  template: `
  <StateLine v-if="st.loading" loading framed />
  <div v-else-if="st.error" class="ep-err"><p class="err" role="alert">{{ t('ep.loadfail', { msg: st.error }) }}</p><button class="btn sm" type="button" @click="reload">{{ t('ep.reload') }}</button></div>

  <!-- ── Hub ── -->
  <div v-else-if="st.page === 'hub'" class="ep-stack ep-ag">
    <p class="p ep-lead">{{ t('sag.intro') }}</p>
    <p v-if="st.msg && st.at === 'hub'" :class="st.bad ? 'err' : 'note'" :role="st.bad ? 'alert' : 'status'">{{ st.msg }}</p>

    <div class="locks">
      <h4>{{ t('sag.roles') }}<span>{{ t('ep.ag.roles.hint') }}</span></h4>
      <SearchBar v-model="st.rq" :placeholder="t('ep.ag.roles.search')" :add="t('ep.ag.roles.add')" @add="openRole(null)" />
      <button v-for="r in rolesShown" :key="r.id" type="button" class="ag-item" @click="openRole(r)">
        <span class="ag-nm">{{ r.name }}<span class="ag-tag" :class="{ acc: r.origin === 'trinity' }">{{ roleTag(r) }}</span></span>
        <span class="ag-pa">{{ r.origin === 'trinity' && !r.overrides ? t('hk.origin.trinity') : (r.file || st.dir + '/') }}</span>
        <span class="ag-tx">{{ r.description }}</span>
        <span class="ag-chips ep-ag-chips"><span v-for="x in toolsOf(r)" :key="x" class="ag-tag">{{ x }}</span><span v-for="x in r.skills" :key="'s' + x" class="ag-tag acc">{{ x }}</span><span v-for="x in r.rules" :key="'r' + x" class="ag-tag">{{ t('wt.art.rule') }} {{ x }}</span></span>
      </button>
      <StateLine v-if="!rolesShown.length" :text="st.rq ? t('ep.ag.roles.none') : t('sag.roles.where', { dir: st.dir })" />
      <p v-else class="hintline hk-pad">{{ t('sag.roles.where', { dir: st.dir }) }}</p>
    </div>

    <div class="locks">
      <h4>{{ t('sag.shipped') }}<span>{{ t('sag.shipped.hint') }}</span></h4>
      <!-- trinity-core: the agents Trinity brings (Startklar-Helfer) -->
      <div v-for="p in partsOf('agents')" :key="p.key" class="srow">
        <b>{{ p.name }}<span class="ag-tag acc">{{ t('ks.from.trinity') }}</span></b>
        <small>{{ t('ks.row.' + p.row) }} · {{ t('ks.row.' + p.row + '.d') }}</small>
        <span class="ep-ctl"><button class="sw" type="button" role="switch" :aria-checked="String(p.on)" :aria-label="p.name" :disabled="kernParts.busy === p.key" @click="setPart(p.key, !p.on)"></button></span>
      </div>
      <div v-for="a in st.shipped" :key="a.name" class="srow">
        <b>{{ a.name }}</b>
        <small>{{ t('sag.area', { area: a.area }) }} · {{ a.description }}</small>
        <span class="ep-ctl">
          <span v-if="st.msg && st.at === 'ship:' + a.name" :class="st.bad ? 'note bad' : 'ep-saved'" role="status">{{ st.bad ? st.msg : t('ep.saved') }}</span>
          <button class="sw" type="button" role="switch" :aria-checked="String(!a.off)" :aria-label="a.name" @click="toggleShipped(a)"></button>
        </span>
      </div>
      <StateLine v-if="!st.shipped.length && !partsOf('agents').length" :text="t('sag.shipped.none')" />
      <p class="hintline hk-pad">{{ t('sag.shipped.after') }}</p>
    </div>

    <div class="locks">
      <h4>{{ t('sag.defaults') }}<span>{{ t('sag.defaults.hint') }}</span></h4>
      <div class="srow">
        <b>{{ t('ag.cap.model') }}</b>
        <small>{{ t('sag.defaults.hint') }}</small>
        <span class="ep-ctl">
          <span v-if="st.msg && st.at === 'def:model'" :class="st.bad ? 'note bad' : 'ep-saved'" role="status">{{ st.bad ? st.msg : t('ep.saved') }}</span>
          <input id="sag-model" class="inp ep-ag-model" :value="st.settings.defaults.model" spellcheck="false" :aria-label="t('ag.cap.model')" @change="saveModel($event.target.value)">
        </span>
      </div>
      <div class="srow ep-ag-tools">
        <b>{{ t('ag.cap.tools') }}<span v-if="st.msg && st.at === 'def:tools'" :class="st.bad ? 'note bad' : 'ep-saved'" role="status">{{ st.bad ? st.msg : t('ep.saved') }}</span></b>
        <div class="ag-chipset"><button v-for="x in st.tools" :key="x" type="button" role="checkbox" :aria-checked="String(st.settings.defaults.tools.includes(x))" @click="toggleDefaultTool(x)">{{ t('ag.tool.' + x) }}</button></div>
      </div>
    </div>

    <div class="locks">
      <h4>{{ t('sag.mine') }}<span>{{ t('ep.ag.mine.hint') }}</span></h4>
      <SearchBar v-model="st.aq" :placeholder="t('ep.ag.agents.search')" />
      <button v-for="a in agentsShown" :key="a.name" type="button" class="ag-item ai" @click="openAgent(a.name, 'hub')">
        <PuzzleAgentMark :name="a.name" :model="a.model" size="node" />
        <span class="ag-nm">{{ a.name }}<span v-if="a.origin !== 'own'" class="ag-tag">{{ t('sag.area', { area: a.area }) }}</span></span>
        <span class="ag-pa">{{ a.file }}</span>
        <span class="ag-tx">{{ t('ep.ag.model.line', { model: aiLine(aiOf(a.model)) }) }}</span>
      </button>
      <StateLine v-if="!agentsShown.length" :text="st.aq ? t('ep.ag.agents.none') : t('ag.agents.empty')" />
    </div>

    <!-- the path pattern (design standard C): code + „Ändern“ → field + „Übernehmen“ / „Abbrechen“, Standard below -->
    <div class="locks fo">
      <h4>{{ t('sag.where') }}<span>{{ t('sag.where.hint') }}</span></h4>
      <div v-for="k in ['claude', 'copilot']" :key="k" class="q-row">
        <span class="q-l">{{ t('sag.sys.' + k) }}</span>
        <div class="fo-line">
          <code class="ag-path">{{ st.settings.paths[k] }}/{{ k === 'copilot' ? '&lt;name&gt;.agent.md' : '&lt;name&gt;.md' }}</code>
          <button class="link" type="button" :aria-expanded="String(!!st.pathEdit && st.pathEdit.k === k)" @click="editPath(k)">{{ st.pathEdit && st.pathEdit.k === k ? t('ssk.cancel') : t('ep.ag.change') }}</button>
          <span v-if="st.msg && st.at === 'path:' + k" :class="st.bad ? 'note bad' : 'ep-saved'" role="status">{{ st.msg }}</span>
        </div>
        <div v-if="st.pathEdit && st.pathEdit.k === k" class="fo-add">
          <input :id="'sag-path-' + k" v-model="st.pathEdit.v" class="inp mono" spellcheck="false" :aria-label="t('sag.sys.' + k) + ' · ' + t('saf.folder')" @keydown.enter.prevent="st.pathEdit.v.trim() && savePath()">
          <button class="btn" type="button" :disabled="!st.pathEdit.v.trim()" @click="savePath()">{{ t('shk.path.save') }}</button>
        </div>
        <small class="hintline">{{ t('shk.path.default', { path: st.settings.defaultPaths[k] }) }}<template v-if="st.settings.paths[k] !== st.settings.defaultPaths[k]"> · <button class="link" type="button" @click="savePath(true, k)">{{ t('shk.path.reset') }}</button></template></small>
      </div>
      <div class="q-row"><span class="q-l">{{ t('sag.sys.cursor') }}</span><small class="hintline">{{ t('sag.sys.cursor.none') }}</small></div>
    </div>

    <FolderSection kind="agents" @changed="load" />
  </div>

  <!-- ── one agent's settings ── -->
  <div v-else-if="st.page === 'agent' && st.ag" class="ep-sub ep-ag">
    <PageHead :title="t('sag.agent.title', { name: st.ag.name })" :text="t('sag.agent.hint')" :hint="st.ag.file || ''" :back="agentBack" @back="back">
      <template #actions><button class="link" type="button" @click="toBrain">{{ t('sag.agent.toBrain') }} ›</button></template>
    </PageHead>
    <div class="ep-ed">
      <div class="ep-stack">
        <div class="locks">
          <h4>{{ t('ag.cap.model') }}<span>{{ t('sag.model.hint') }}</span></h4>
          <div class="q-row"><span class="q-l">{{ t('sag.model.which') }}</span>
            <span class="seg sag-models" role="radiogroup" :aria-label="t('sag.model.which')"><button v-for="m in MODELS" :key="m" type="button" role="radio" :aria-checked="String(!st.other && st.ag.model === m)" @click="pickModel(m)">{{ t('ag.model.' + m) }}</button><button type="button" role="radio" :aria-checked="String(st.other)" @click="pickModel(null)">{{ t('sag.model.other') }}</button></span></div>
          <div v-if="st.other" class="q-row"><span class="q-l">{{ t('sag.model.name') }}</span><input id="sag-amodel" v-model="st.ag.model" class="inp mono" spellcheck="false" autocomplete="off" :placeholder="t('sag.model.ph')"></div>
          <p class="hintline hk-pad">{{ t('ag.cap.modelHint') }}</p>
        </div>
        <p v-if="st.ag.origin && st.ag.origin !== 'own'" class="hintline">{{ t('ag.a.copyNote') }}</p>
      </div>
      <ChangePanel puzzle="agents" :id="st.ag.name" :input="agentInput" :dirty="agentDirty" :saving="st.saving" @save="saveAgentModel" @cancel="back">
        <p v-if="st.msg && st.at === 'agent'" :class="st.bad ? 'err' : 'note'" :role="st.bad ? 'alert' : 'status'">{{ st.msg }}</p>
      </ChangePanel>
    </div>
  </div>

  <!-- ── a role ── -->
  <div v-else-if="st.page === 'role' && st.cur" class="ep-sub ep-ag">
    <PageHead :title="st.was ? st.cur.name : t('sag.role.new')" :text="t('sag.role.keep')" :hint="st.origin === 'trinity' ? '' : st.file" :back="t('settings.nav.agents')" @back="back">
      <span v-if="st.origin === 'trinity'" class="ep-ag-from"><span class="ag-tag acc">{{ t('hk.origin.trinity') }}</span> <small class="hintline">{{ t('sag.role.copy') }}</small></span>
      <template v-if="st.was && st.origin === 'own'" #actions><button class="btn" type="button" :aria-expanded="String(st.ask)" @click="st.ask = true">{{ t('ds.delete') }}</button></template>
    </PageHead>
    <ConfirmRow v-if="st.ask" :question="t('ep.ag.role.ask', { name: st.cur.name })" @yes="removeRole" @no="st.ask = false" />
    <div class="ep-ed">
      <div class="ep-stack">
        <div class="locks">
          <h4>{{ t('ep.ag.box.role') }}</h4>
          <div class="q-row"><span class="q-l">{{ t('cv.f.name') }}</span><input id="sag-name" v-model="st.cur.name" class="inp" autocomplete="off"></div>
          <div class="q-row"><span class="q-l">{{ t('shk.f.desc') }}</span><input id="sag-desc" v-model="st.cur.description" class="inp" autocomplete="off"></div>
        </div>
        <div class="locks">
          <h4>{{ t('ep.ag.box.brings') }}</h4>
          <div class="q-row"><span class="q-l">{{ t('ag.cap.model') }}</span><input id="sag-rmodel" v-model="st.cur.model" class="inp" spellcheck="false"></div>
          <div class="q-row"><span class="q-l">{{ t('ag.cap.tools') }}</span><div class="ag-chipset"><button v-for="x in st.tools" :key="x" type="button" role="checkbox" :aria-checked="String(has('tools', x))" @click="flip('tools', x)">{{ t('ag.tool.' + x) }}</button></div></div>
          <div class="q-row"><span class="q-l">{{ t('ag.cap.skills') }}</span>
            <div class="ag-chips"><span v-for="x in st.cur.skills" :key="x" class="ag-tag ssk-chip">{{ x }}<button type="button" class="link" :aria-label="t('rl.drop')" @click="flip('skills', x)">✕</button></span></div>
            <input id="sag-sk" v-model="st.sk" class="inp" type="search" :placeholder="t('ag.cap.skillSearch')" :aria-label="t('ag.cap.skillSearch')">
            <div class="ag-checks scroll"><div v-for="s in skillsShown" :key="s.id" class="ag-check ep-ag-check"><button class="cb" type="button" role="checkbox" :aria-checked="String(has('skills', s.id))" :aria-label="s.id" @click="flip('skills', s.id)"></button><span @click="flip('skills', s.id)"><b>{{ s.id }}</b><small>{{ s.description }}</small></span></div></div></div>
          <div class="q-row"><span class="q-l">{{ t('home.nav.rules') }}</span><div class="ag-chipset"><button v-for="r in st.opts.rules" :key="r.id" type="button" role="checkbox" :aria-checked="String(has('rules', r.id))" @click="flip('rules', r.id)">{{ r.name }}</button><small v-if="!st.opts.rules.length" class="hintline">{{ t('ag.cap.rulesNone') }}</small></div></div>
          <div class="q-row"><span class="q-l">{{ t('home.nav.conventions') }}</span><div class="ag-chipset"><button v-for="c in st.opts.conventions" :key="c.id" type="button" role="checkbox" :aria-checked="String(has('conventions', c.id))" @click="flip('conventions', c.id)">{{ c.name }}</button><small v-if="!st.opts.conventions.length" class="hintline">–</small></div></div>
          <div class="q-row"><span class="q-l">{{ t('mcp.title') }}</span><McpPick v-model="roleMcp" :options="st.opts.mcpServers || []" :hint="t('mcp.pick.agent')" /></div>
        </div>
        <div class="locks">
          <h4>{{ t('wt.title') }}</h4>
          <div class="q-row">
            <div class="ep-ag-wts">
              <div v-for="k in links" :key="k" class="wt-row"><span class="wt-k"><small>{{ t('wt.art.' + k.split(':')[0]) }}</small><b>{{ k.split(':').slice(1).join(':') }}</b></span>
                <select class="inp inl" :value="linkWeight(k)" :aria-label="k" @change="setLinkWeight(k, $event.target.value)"><option value="">{{ t('wt.agent.inherit') }}</option><option v-for="c in ['should', 'must-tell', 'must-block']" :key="c" :value="c">{{ t('wt.c.' + c) }}</option></select></div>
              <small v-if="!links.length" class="hintline">{{ t('wt.agent.none') }}</small>
            </div></div>
        </div>
        <div class="locks">
          <h4>{{ t('sag.role.body') }}</h4>
          <div class="q-row"><textarea id="sag-body" v-model="st.cur.body" class="ag-body" rows="8" :aria-label="t('sag.role.body')" :placeholder="t('sag.role.body.ph')"></textarea></div>
        </div>
      </div>
      <ChangePanel puzzle="agent-roles" :id="st.was || ''" :input="st.cur" :dirty="roleDirty" :saving="st.saving" @save="saveRole" @cancel="back">
        <p v-if="st.msg && st.at === 'role'" :class="st.bad ? 'err' : 'note'" :role="st.bad ? 'alert' : 'status'">{{ st.msg }}</p>
      </ChangePanel>
    </div>
  </div>`,
};
