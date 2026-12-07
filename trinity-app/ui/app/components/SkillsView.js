import { Icon } from './Icon.js';
import { reactive, computed, watch, onMounted } from 'vue';
import { t, tw } from '../core/i18n.js';
import { api } from '../core/api.js';
import { onLive, onShow } from '../core/live.js';
import { app, openSettings, openSettingsFrom } from '../core/store.js';
import { mdToHtml } from '../core/tasks.js';
import ModulePick from './ModulePick.js';
import DocPick from './DocPick.js';
import ConventionPick from './ConventionPick.js';
import HookPick from './HookPick.js';
import McpPick from './McpPick.js';
import WeightPick from './WeightPick.js';
import WeightBadge from './WeightBadge.js';
import UsageBadge from './UsageBadge.js';
import PlatformUpdateHint from './PlatformUpdateHint.js';   // G: „Update auf vN“ on the card
import OutputEdit from './OutputEdit.js';
import PageHead from './PageHead.js';
import CommunityShareButton, { CommunityOrigin } from './CommunityShareButton.js';
import PuzzleSend from './PuzzleSend.js';
import CommunityHint from './CommunityHint.js';
import SearchBar from './SearchBar.js';
import StateLine from './StateLine.js';
import ModeSeg from './ModeSeg.js';
import ChangePanel from './ChangePanel.js';
import { useUnsaved, leaveOk } from '../core/leave.js';
import SegButton from './SegButton.js';
import DeleteAsk from './DeleteAsk.js';
import { useDelete, askFor, runDelete, usedLine } from '../core/delete.js';
import PuzzleIcon from './PuzzleIcon.js';
import PuzzleIconField from './PuzzleIconField.js';
import RegistryHint from './RegistryHint.js';
import RegistryEntry from './RegistryEntry.js';

/**
 * Brain › Skills: every skill; one skill to read (overview, raw SKILL.md, history) or — with
 * "Bearbeiten" on top — to change: its description and parts, and what it uses here (rule sets,
 * modules, documentation). Fields and SKILL.md follow each other. A skill that comes with
 * Trinity or an area becomes an own copy when its text changes (engine/lib/skills.js edit()).
 * What holds for all skills (AI systems, places, wishes) stays in Einstellungen › Skills.
 * Design standard: the list like every Brain list; a skill's head with „Lesen · Bearbeiten“ on the right of
 * its tab row; saving through the ChangePanel; leaving an edit with changes asks first (core/leave.js);
 * a skill that cannot be opened keeps its head, „‹ Skills“ and „Nochmal“.
 */
const TODAY = new Date().toISOString().slice(0, 10);
const clone = x => JSON.parse(JSON.stringify(x));

export default {
  components: { Icon, RegistryHint, RegistryEntry, CommunityShareButton, PuzzleSend, CommunityOrigin, CommunityHint, PuzzleIconField, PuzzleIcon, PlatformUpdateHint, WeightPick, WeightBadge, UsageBadge, OutputEdit, ModulePick, DocPick, ConventionPick, HookPick, McpPick, PageHead, SearchBar, StateLine, ModeSeg, ChangePanel, SegButton, DeleteAsk },
  // in Einstellungen › Skills the same view opens straight on one skill (embedded: "back" goes to the settings)
  props: { openId: { type: String, default: '' }, startMode: { type: String, default: 'read' }, embedded: { type: Boolean, default: false } },
  emits: ['back'],
  setup(props, { emit }) {
    // S1 (design puzzles-beschreibung): the README.md next to the SKILL.md — read, start, edit
    const rm = reactive({ edit: false, text: '', busy: false, err: '' });
    // S2: the links at the skill (head key links of its SKILL.md); they go along when it is shared
    const wl = reactive({ rows: [], base: '[]', busy: false, err: false });
    const wlClean = () => wl.rows.map(r => ({ name: r.name.trim(), url: r.url.trim() })).filter(r => r.url);
    const wlDirty = computed(() => JSON.stringify(wlClean()) !== wl.base);
    async function saveLinks() {
      wl.busy = true; wl.err = false;
      try { const r = await api.skillLinks(st.id, wlClean()); if (r.ok) st.one = await api.skillOne(st.id); else wl.err = true; }
      catch { wl.err = true; }
      wl.busy = false;
    }
    function startReadme() { rm.text = (st.one && st.one.readme) || `# ${st.id}\n\n${(st.one && st.one.skill && st.one.skill.description) || ''}\n\n## ${t('pbd.start.use')}\n\n\n## ${t('pbd.start.example')}\n\n`; rm.edit = true; rm.err = ''; }
    async function saveReadme() {
      rm.busy = true; rm.err = '';
      try { const r = await api.skillReadme(st.id, rm.text); if (r.ok) { st.one.readme = r.readme; rm.edit = false; } else rm.err = r.error || 'server'; }
      catch { rm.err = 'server'; }
      rm.busy = false;
    }
    const st = reactive({ loading: true, error: '', skills: [], config: { skills: {} }, dir: '', configFile: '', rulesList: [], modOpts: [], docOpts: [], convOpts: [], hookOpts: [], mcpOpts: [], uses: '', q: '', id: null, one: null, tab: 'overview',
      mode: 'read', ed: null, base: null, raw: '', baseRaw: '', typing: false, quiet: false, rq: '', saving: false, msg: '', bad: false, openError: '' });
    // S2: the links follow the skill that is open (after st: the watch reads it at once)
    watch(() => st.one, one => { const l = (one && one.links) || []; wl.rows = l.map(x => ({ ...x })); wl.base = JSON.stringify(l); wl.err = false; });
    async function load() {
      const r = await api.skills(); st.skills = r.skills; st.config = r.config || { skills: {} }; st.dir = r.dir || ''; st.configFile = r.configFile || '';
      try { st.rulesList = (await api.rules()).rules; } catch { st.rulesList = []; }
      try { st.convOpts = (await api.conventions()).conventions || []; } catch { st.convOpts = []; }
      try { st.hookOpts = (await api.hooks()).hooks || []; } catch { st.hookOpts = []; }
      try { st.mcpOpts = (await api.agentOptions()).mcpServers || []; } catch { st.mcpOpts = []; }
      if (st.id && st.mode === 'read') usesFor(st.id);
    }
    async function loadOptions() {
      try { st.modOpts = (await api.modules()).options || []; } catch { st.modOpts = []; }
      try { st.docOpts = (await api.documentationOptions()).options || []; } catch { st.docOpts = []; }
    }
    onMounted(async () => {
      try { await load(); loadOptions(); } catch (e) { st.error = e.message; } finally { st.loading = false; }
      if (props.openId) { await open(props.openId); if (props.startMode === 'edit') setMode('edit'); }
    });
    onLive(async () => { if (st.mode === 'edit') return; try { await load(); } catch { /* next change */ } });
    // what a skill uses here (skills.json): rule sets, modules, documentation — and Trinity's part for them
    const linksOf = id => { const v = (st.config.skills || {})[id] || {}; return { rules: v.rules || [], modules: v.modules || [], docs: v.docs || [], conventions: v.conventions || [], hooks: v.hooks || [], mcp: v.mcp || [] }; };
    const rulesOf = id => linksOf(id).rules;
    const ruleSet = id => st.rulesList.find(r => r.id === id);
    const modWay = id => (st.modOpts.find(m => m.id === id) || { way: id }).way;
    const doc = p => st.docOpts.find(o => o.path === p) || null;
    async function usesFor(id) {
      const l = linksOf(id);
      st.uses = '';
      if (l.rules.length || l.modules.length || l.docs.length || l.conventions.length || l.mcp.length) { try { st.uses = String((await api.agentUses([], l.rules, l.modules, l.docs, l.conventions, l.mcp)).text || '').replace(/<!--[^>]*-->\n?/g, ''); } catch { /* not shown */ } }
    }
    const skill = computed(() => st.skills.find(s => s.id === st.id) || null);
    // search: every word typed must start a word of the skill (or be part of its name)
    const words = s => (s.id + ' ' + s.description + ' ' + (s.author || '') + ' ' + originLabel(s)).toLowerCase().split(/[^a-z0-9äöüß]+/).filter(Boolean);
    const list = computed(() => {
      const q = st.q.trim().toLowerCase().split(/\s+/).filter(Boolean);
      return q.length ? st.skills.filter(s => { const w = words(s); return q.every(x => s.id.toLowerCase().includes(x) || w.some(v => v.startsWith(x))); }) : st.skills;
    });
    function newSkill() { app.settingsSkillNew = true; openSettingsFrom(t('home.nav.brain') + ' › ' + t('home.nav.skills'), 'skills'); }
    // S8c: taken from trinity-community says so (before: „eigener“)
    function originLabel(s) { return s.takenFrom === 'community' ? t('sk.origin.community') : s.taken ? t('sk.origin.taken') : s.origin === 'own' ? t('sk.origin.own') : s.origin === 'area' ? t('sk.origin.area', { area: s.area }) : t('sk.origin.engine'); }
    function refLabel(p) {
      if (!p.ref) return '';
      return p.refKind === 'branch' ? t('sk.ref.branch', { ref: p.ref, commit: (p.commit || '').slice(0, 7) }) : p.refKind === 'tag' ? p.ref : p.ref.slice(0, 7);
    }
    async function open(id) {
      st.id = id; st.tab = 'overview'; st.one = null; st.mode = 'read'; st.ed = null; st.msg = ''; st.openError = ''; usesFor(id);
      // a skill that cannot be opened: the error stays with the skill (its head, „‹ Skills“, „Nochmal“), not over the whole page
      try { st.one = await api.skillOne(id); } catch (e) { st.openError = e.message; }
    }
    // asked from elsewhere (Übersicht › Graph, trinity_show): straight on that skill
    onShow('skills', open);
    function back() { if (props.embedded) { emit('back'); return; } st.id = null; st.one = null; st.mode = 'read'; st.ed = null; st.msg = ''; st.openError = ''; }
    const defaultDir = loc => { const l = String(loc || '').replace(/\\/g, '/'); const last = l.split('/').pop(); return /\.[a-z0-9]+$/i.test(last) || last.includes('*') ? l.split('/').slice(0, -1).join('/') : l.replace(/\/+$/, ''); };
    // where each output lands here: the project's folder if set, else the skill's own
    const where = (s, o) => ((s.project && s.project.outputs && s.project.outputs[o.name]) || defaultDir(o.location)) + '/' + String(o.location || '').split('/').pop().replace('YYYY-MM-DD', TODAY);
    const tplName = n => String(n || '').toLowerCase().replace(/ä/g, 'ae').replace(/ö/g, 'oe').replace(/ü/g, 'ue').replace(/ß/g, 'ss').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'ergebnis';
    const commitLink = (s, hash) => (s.provider.repo && /dev\.azure\.com|github\.com/.test(s.provider.repo) && s.origin !== 'area' ? s.provider.repo + '/commit/' + hash : '');
    // the output folders stay in the settings (they are per project and per output)
    function outputsInSettings() { app.settingsSkill = st.id; app.settingsSkillOpen = true; openSettingsFrom(t('home.nav.brain') + ' › ' + t('home.nav.skills'), 'skills'); }

    // ── delete: only own skills; what comes with Trinity or an area is switched off in the settings ──
    const del = useDelete();
    const askDelete = () => askFor(del, 'skill', st.id);
    const delText = computed(() => t('del.ask', { name: st.id }) + usedLine(del.users, 'del.used.er'));
    const doDelete = () => runDelete(del, () => api.skillRemove(st.id), async () => {
      const name = st.id;
      if (props.embedded) { emit('back'); return; }
      st.id = null; st.one = null; st.mode = 'read'; st.ed = null; st.msg = t('del.done', { name }); st.bad = false; await load();
    });
    function deselect() { if (props.embedded) { emit('back'); return; } openSettingsFrom(t('home.nav.brain') + ' › ' + t('home.nav.skills'), 'skills'); }

    // ── edit ──
    async function setMode(m) {
      if (m === st.mode || !st.one) return;
      if (m === 'read' && !(await leaveOk())) return;
      st.msg = '';
      if (m === 'read') { st.mode = 'read'; st.ed = null; usesFor(st.id); return; }
      const raw = st.one.raw.replace(/\r\n/g, '\n');
      let p = { description: skill.value.description, sections: clone(skill.value.sections || []) };
      try { const r = await api.skillParse(raw); p = r.skill; } catch { /* the list's view */ }
      st.quiet = true;
      st.ed = { description: p.description || '', sections: (p.sections || []).map(s => ({ title: s.title, text: s.text })), outputs: outputsOf(skill.value), ...clone(linksOf(st.id)) };
      st.base = JSON.stringify(st.ed); st.raw = raw; st.baseRaw = raw; st.mode = 'edit';
      setTimeout(() => { st.quiet = false; }, 0);
    }
    // a skill's results as the editor holds them (the name without „(run log)“, parts from its template)
    const outputsOf = s => (s.outputs || []).map(o => ({ name: o.name.replace(/s*((run log|state))s*$/i, ''), kind: o.kind, what: o.what === '–' ? '' : o.what, location: o.location,
      format: o.format || 'md', weight: o.weight || 'should', template: o.template || '', parts: [...(o.parts || [])] }));
    const fieldsKey = () => (st.ed ? JSON.stringify([st.ed.description, st.ed.sections, st.ed.outputs]) : '');
    let ptimer = null;
    watch(fieldsKey, (v, old) => {
      if (!v || !old || st.quiet || st.typing) return;
      clearTimeout(ptimer);
      ptimer = setTimeout(async () => { try { const r = await api.skillPatch(st.raw, { description: st.ed.description, sections: st.ed.sections, outputs: st.ed.outputs }); if (!st.typing) st.raw = r.raw; } catch { /* keep */ } }, 200);
    });
    let ttimer = null;
    function onText() {
      st.typing = true;
      clearTimeout(ttimer);
      ttimer = setTimeout(async () => {
        try { const r = await api.skillParse(st.raw); st.quiet = true; st.ed.description = r.skill.description || ''; st.ed.sections = (r.skill.sections || []).map(s => ({ title: s.title, text: s.text }));
          // the results from the text; their parts stay (they live in the template, not in SKILL.md)
          st.ed.outputs = (r.skill.outputs || []).map(o => { const had = st.ed.outputs.find(x => x.name === o.name); return { ...o, template: o.template || (had ? had.template : ''), parts: had ? had.parts : [] }; }); setTimeout(() => { st.quiet = false; }, 0); } catch { /* as typed */ }
      }, 400);
    }
    function textDone() { setTimeout(() => { st.typing = false; }, 450); }
    const linksDirty = computed(() => !!st.ed && JSON.stringify([st.ed.rules, st.ed.modules, st.ed.docs, st.ed.conventions, st.ed.hooks, st.ed.mcp]) !== JSON.stringify((() => { const b = JSON.parse(st.base); return [b.rules, b.modules, b.docs, b.conventions, b.hooks, b.mcp]; })()));
    const textDirty = computed(() => !!st.ed && st.raw !== st.baseRaw);
    const outsDirty = computed(() => !!st.ed && JSON.stringify(st.ed.outputs) !== JSON.stringify(JSON.parse(st.base).outputs));
    const changes = computed(() => {
      if (!st.ed || !skill.value) return [];
      const out = [];
      // own and delivered skills change in place in the brain; an area's skill gets a copy there
      const copy = skill.value.origin === 'area';
      if (textDirty.value) out.push({ file: copy ? `${st.dir}/${st.id}/SKILL.md` : skill.value.file, kind: copy ? 'copy' : 'mod' });
      if (linksDirty.value) out.push({ file: st.configFile, kind: 'mod' });
      // the templates of results with parts, next to SKILL.md
      if (outsDirty.value) for (const o of st.ed.outputs.filter(x => x.parts.length)) out.push({ file: `${copy ? st.dir + '/' + st.id : skill.value.file.replace(/\/SKILL\.md$/, '')}/${o.template || 'outputs/' + tplName(o.name) + '.md'}`, kind: 'mod' });
      return out;
    });
    // the "Nutzt" part as the AI will read it (live)
    let utimer = null;
    watch(() => st.ed && JSON.stringify([st.ed.rules, st.ed.modules, st.ed.docs, st.ed.conventions]), v => {
      if (!v) return;
      clearTimeout(utimer);
      utimer = setTimeout(async () => { try { st.uses = String((await api.agentUses([], st.ed.rules, st.ed.modules, st.ed.docs, st.ed.conventions, st.ed.mcp || [])).text || '').replace(/<!--[^>]*-->\n?/g, ''); } catch { /* keep */ } }, 150);
    });
    function toggleRule(id) { const l = st.ed.rules; st.ed.rules = l.includes(id) ? l.filter(x => x !== id) : [...l, id]; }
    const rulesShown = computed(() => { const q = st.rq.trim().toLowerCase(); return q ? st.rulesList.filter(r => [r.name, r.description, (r.tags || []).join(' ')].join(' ').toLowerCase().includes(q)) : st.rulesList; });
    async function save(commit = true) {
      st.saving = true; st.msg = ''; st.bad = false;
      try {
        const body = { id: st.id, commit, rules: st.ed.rules, modules: st.ed.modules, docs: st.ed.docs, conventions: st.ed.conventions, hooks: st.ed.hooks || [], mcp: st.ed.mcp || [] };
        if (textDirty.value) body.raw = st.raw;
        if (outsDirty.value) body.outputs = st.ed.outputs;
        const r = await api.skillEdit(body);
        if (!r.ok) { st.msg = t('sv.err'); st.bad = true; return; }
        await load();
        st.one = await api.skillOne(st.id);
        st.base = JSON.stringify(st.ed); st.raw = st.one.raw.replace(/\r\n/g, '\n'); st.baseRaw = st.raw;
        st.msg = (!commit ? t('ds.br.savedOnly') : r.copied ? t('sv.copied') : t('sv.saved')) + (commit && r.error === 'staged' ? ' ' + t('ag.notCommitted') : '');
      } catch (e) { st.msg = t('sv.err') + ' (' + e.message + ')'; st.bad = true; } finally { st.saving = false; }
    }
    async function undo() { st.mode = 'read'; await setMode('edit'); }
    const usesShown = computed(() => st.uses);
    // unsaved: an edit with changes (Zurück, Lesen, a tab, the navigation ask first)
    useUnsaved(() => st.mode === 'edit' && changes.value.length > 0);
    const panelFiles = computed(() => changes.value.map(c => ({ path: c.file, kind: c.kind === 'copy' ? 'add' : 'mod' })));
    const copyOf = computed(() => changes.value.find(c => c.kind === 'copy'));
    async function pickTab(tb) { if (st.mode === 'edit') { await setMode('read'); if (st.mode === 'edit') return; } st.tab = tb; }
    const listHint = computed(() => [st.loading || st.error ? '' : (st.skills.length === 1 ? t('ds.br.n.skills.one') : t('ds.br.n.skills', { n: st.skills.length })), st.dir ? st.dir + '/' : ''].filter(Boolean).join(' · '));
    // what a skill uses besides rule sets, modules and documentation: conventions, hooks, MCP servers
    const convName = id => (st.convOpts.find(c => c.id === id) || { name: id }).name;
    const hookName = id => (st.hookOpts.find(h => h.id === id) || { name: id }).name;
    const usesNothing = id => { const l = linksOf(id); return !['rules', 'modules', 'docs', 'conventions', 'hooks', 'mcp'].some(k => l[k].length); };
    async function retry() { await open(st.id); }

    return { wl, wlDirty, saveLinks, rm, startReadme, saveReadme, del, askDelete, delText, doDelete, deselect, props, rulesOf, linksOf, ruleSet, modWay, doc, newSkill, st, t, tw, skill, list, open, back, originLabel, refLabel, where, commitLink, outputsInSettings, mdToHtml,
      setMode, onText, textDone, changes, toggleRule, rulesShown, save, undo, usesShown, panelFiles, copyOf, pickTab, listHint, convName, hookName, usesNothing, retry };
  },
  template: `
  <div class="skv">
    <!-- a skill asked for while the list still loads: its name is known, only the content waits -->
    <template v-if="!skill && st.loading && (openId || st.id)">
      <PageHead :title="openId || st.id" :back="embedded ? null : t('home.nav.skills')" @back="back" />
      <StateLine loading />
    </template>

    <!-- every skill -->
    <template v-else-if="!skill">
      <template v-if="!embedded">
        <PageHead data-anleitung="skills.head" :title="t('home.nav.skills')" :text="t('sk.list.why')" :hint="listHint" />
        <p v-if="st.error" class="err" role="alert"><b>{{ t('ds.br.err.load', { what: t('home.nav.skills') }) }}</b> <span>{{ t('ds.br.err.todo', { detail: st.error }) }}</span></p>
        <p v-else-if="st.msg && !st.id" class="note" role="status">{{ st.msg }}</p>
        <RegistryHint data-anleitung="skills.registry" area="skills" />
        <SearchBar class="ds-br-bar" data-anleitung="skills.search" v-model="st.q" :placeholder="t('ds.br.sk.search')" :add="t('sk.add')" anleitung="skills.new" @add="newSkill" />
        <div class="ag-list">
          <StateLine v-if="st.loading" loading />
          <StateLine v-else-if="st.error" :text="t('ds.br.notLoaded')" />
          <StateLine v-else-if="!list.length" :text="st.q ? t('sk.list.none', { q: st.q }) : t('ds.br.sk.empty')" />
          <button v-for="s in list" :key="s.id" type="button" class="ag-item ai pi-row" @click="open(s.id)"><PuzzleIcon kind="skills" :id="s.id" />
            <span class="ag-nm">{{ s.id }}<WeightBadge :k="'skill:' + s.id" /><UsageBadge :k="'skill:' + s.id" /><span class="ag-tag" :class="{ acc: s.origin !== 'own' && s.origin !== 'area' && !s.taken }" :data-anleitung="s === list[0] ? 'skills.origin' : null">{{ originLabel(s) }}</span><span v-if="s.version" class="ag-tag">{{ s.version }}</span></span>
            <span class="ag-pa">{{ s.id }}/SKILL.md</span>
            <PlatformUpdateHint kind="skills" :name="s.id" />
            <CommunityHint kind="skills" :name="s.id" />
            <span v-if="s.description" class="ag-tx">{{ s.description }}</span><span v-else class="ag-tx"><span class="ag-tag warn" :title="t('reg.noDescription.why')">{{ t('reg.noDescription') }}</span></span>
            <span v-if="s.author" class="ag-tx quiet">{{ t('sk.by', { who: s.author }) }}</span>
          </button>
        </div>
      </template>
      <StateLine v-else-if="st.loading" loading />
      <p v-else-if="st.error" class="err" role="alert"><b>{{ t('ds.br.err.load', { what: t('home.nav.skills') }) }}</b> <span>{{ t('ds.br.err.todo', { detail: st.error }) }}</span></p>
    </template>

    <!-- one skill -->
    <template v-else>
      <PageHead :back="embedded ? null : t('home.nav.skills')" :text="skill.description" @back="back">
        <template #pic><PuzzleIconField kind="skills" :id="skill.id" :name="skill.id" /></template>
        <template #title>{{ skill.id }} <span class="ag-tag" :class="{ acc: skill.origin !== 'own' && skill.origin !== 'area' && !skill.taken }">{{ originLabel(skill) }}</span></template>
        <span v-if="!skill.description" class="ag-tx"><span class="ag-tag warn" :title="t('reg.noDescription.why')">{{ t('reg.noDescription') }}</span></span>
        <span class="hintline"><code>{{ skill.file }}</code></span>
        <template v-if="skill.origin === 'own'" #actions><CommunityShareButton kind="skills" :name="skill.id" /><PuzzleSend kind="skills" :name="skill.id" local /></template>
      </PageHead>
      <div class="ds-br-tabrow">
        <div class="vtabs" role="tablist">
          <button v-for="tb in ['overview', 'raw', 'history', 'ai']" :key="tb" class="vt" type="button" role="tab" :aria-selected="String(st.mode === 'read' && st.tab === tb)" @click="pickTab(tb)">{{ tb === 'ai' ? t('rgy.forAi') : t('sk.tab.' + tb) }}</button>
        </div>
        <span class="ds-br-acts">
          <SegButton v-if="skill.origin === 'own'" :disabled="!st.one" @click="askDelete">{{ t('ds.delete') }}</SegButton>
          <button v-else class="link" type="button" @click="deselect">{{ t('del.deselect') }}</button>
          <ModeSeg :mode="st.mode" :edit-off="!st.one" @pick="setMode" />
        </span>
      </div>
      <DeleteAsk :del="del" :question="delText" @yes="doDelete" />

      <template v-if="st.openError">
        <p class="err" role="alert"><b>{{ t('ds.br.sk.openErr') }}</b> <span>{{ t('ds.br.sk.openTodo', { detail: st.openError }) }}</span></p>
        <button class="btn ds-br-start" type="button" @click="retry">{{ t('ds.br.again') }}</button>
      </template>

      <WeightPick v-if="!st.openError" :item="'skill:' + skill.id" />
      <!-- read: overview, raw, history -->
      <template v-if="st.mode === 'read' && !st.openError">
        <template v-if="st.tab === 'overview'">
          <!-- S1: Über — the README.md for people (shared along); the text for the AI is the rest of this page -->
          <div class="locks pbd-about">
            <h4>{{ t('pbd.about') }}<span class="mono">README.md</span></h4>
            <div v-if="rm.edit" class="pbd-edit">
              <textarea v-model="rm.text" class="inp pbd-ta" rows="12" :aria-label="t('pbd.about')"></textarea>
              <div class="pbd-row"><small class="hintline">{{ t('pbd.hint') }}</small><span><button type="button" class="btn sm" @click="rm.edit = false">{{ t('pst.cancel') }}</button> <button type="button" class="btn sm primary" :disabled="rm.busy" @click="saveReadme">{{ t('pbd.save') }}</button></span></div>
              <p v-if="rm.err" class="err" role="alert">{{ t('pbd.err') }}</p>
            </div>
            <template v-else-if="st.one && st.one.readme">
              <div class="sk-md pbd-md" v-html="mdToHtml(st.one.readme, { doc: true })"></div>
              <span v-if="skill.origin === 'own'"><button type="button" class="btn sm" @click="startReadme">{{ t('pbd.edit') }}</button></span>
            </template>
            <div v-else class="pbd-none"><small class="hintline">{{ t('pbd.none') }}</small><button v-if="skill.origin === 'own'" type="button" class="btn sm" @click="startReadme">{{ t('pbd.create') }}</button></div>
          </div>
          <!-- S2: Links — the folder in the repo comes by itself; the own ones are entered here and go along when shared -->
          <div v-if="skill.origin === 'own' || (st.one && st.one.links && st.one.links.length) || skill.provider.link" class="locks pbd-about">
            <h4>{{ t('pbl.h') }}</h4>
            <div v-if="skill.origin === 'own'" class="pbl-rows">
              <div class="pbl-row"><span class="pbl-auto"><a v-if="skill.provider.link" :href="skill.provider.link" target="_blank" rel="noopener">{{ t('pbl.repo') }} ↗</a><template v-else>{{ t('pbl.repo') }}</template></span><small class="hintline">{{ t('pbl.auto') }}</small></div>
              <div v-for="(r, i) in wl.rows" :key="i" class="pbl-row">
                <input v-model="r.name" class="inp" type="text" maxlength="80" :placeholder="t('pbl.name')" :aria-label="t('pbl.name')">
                <input v-model="r.url" class="inp" type="url" maxlength="500" placeholder="https://" :aria-label="t('pbl.url')">
                <button type="button" class="pfm-ic" :aria-label="t('pbl.remove')" :title="t('pbl.remove')" @click="wl.rows.splice(i, 1)">✕</button>
              </div>
              <div class="pbl-foot">
                <span><button v-if="wl.rows.length < 20" type="button" class="btn sm" @click="wl.rows.push({ name: '', url: '' })">{{ t('pbl.add') }}</button></span>
                <span v-if="wlDirty"><button type="button" class="btn sm primary" :disabled="wl.busy" @click="saveLinks">{{ t('pbl.save') }}</button></span>
              </div>
              <small class="hintline">{{ t('pbl.hint') }}</small>
              <p v-if="wl.err" class="err" role="alert">{{ t('pbl.err') }}</p>
            </div>
            <ul v-else class="pbl-list">
              <li v-if="skill.provider.link"><a :href="skill.provider.link" target="_blank" rel="noopener">{{ t('pbl.repo') }} ↗</a></li>
              <li v-for="(l, i) in st.one.links" :key="i"><a :href="l.url" target="_blank" rel="noopener noreferrer" :title="l.url">{{ l.name }} ↗</a></li>
            </ul>
          </div>
          <div class="locks">
            <h4>{{ t('sk.ov.origin') }}</h4>
            <div class="sk-kv sk-kv-top">
              <span>{{ t('sk.or.author') }}</span><span>{{ skill.author || t('sk.or.unknown') }} <small class="hintline">· {{ skill.authorFrom === 'skill' ? t('sk.or.author.skill.short') : skill.authorFrom === 'git' ? t('sk.or.author.git.short') : '' }}</small></span>
              <span>{{ t('sk.or.provider') }}</span><code class="sk-path">{{ skill.provider.repo || t('sk.or.norepo') }}</code>
              <span>{{ t('sk.or.path') }}</span><code class="sk-path">{{ skill.provider.path || '–' }}</code>
              <span>{{ t('sk.or.ref') }}</span><span>{{ refLabel(skill.provider) || '–' }}</span>
              <span>{{ t('sk.or.version') }}</span><span>{{ skill.version || '–' }}</span>
              <CommunityOrigin v-if="skill.origin === 'own'" kind="skills" :name="skill.id" />
            </div>
            <div v-if="skill.provider.link" style="padding:0 16px 14px"><a class="btn" :href="skill.provider.link" target="_blank" rel="noopener">{{ t('sk.or.openrepo') }} ↗</a></div>
            <p v-if="skill.changedHere" class="hintline" style="padding:0 16px 14px">{{ t('sk.or.changed') }}: {{ t('sk.or.changed.why') }}</p>
          </div>
          <div class="locks">
            <h4>{{ t('sv.uses') }}</h4>
            <div v-for="id in linksOf(skill.id).rules" :key="'r' + id" class="sk-li"><span class="dot on"></span>
              <span><b>{{ t('sv.kind.rules') }}</b> · {{ ruleSet(id) ? ruleSet(id).name : id }}</span><code class="sk-res">{{ ruleSet(id) ? 'rules/' + id + '/RULES.md' : t('sk.rules.missing') }}</code></div>
            <div v-for="id in linksOf(skill.id).modules" :key="'m' + id" class="sk-li"><span class="dot on"></span><span><b>{{ t('sv.kind.module') }}</b> · {{ modWay(id) }}</span><code class="sk-res">{{ id }}</code></div>
            <div v-for="p in linksOf(skill.id).docs" :key="'d' + p" class="sk-li"><span class="dot on"></span><span><b>{{ t('sv.kind.doc') }}</b> · {{ doc(p) ? doc(p).way : p }}</span><code class="sk-res">{{ p }}</code></div>
            <div v-for="id in linksOf(skill.id).conventions" :key="'c' + id" class="sk-li"><span class="dot on"></span><span><b>{{ t('ds.br.kind.conv') }}</b> · {{ convName(id) }}</span><code class="sk-res">{{ 'conventions/' + id + '/CONVENTION.md' }}</code></div>
            <div v-for="id in linksOf(skill.id).hooks" :key="'h' + id" class="sk-li"><span class="dot on"></span><span><b>{{ t('ds.br.kind.hook') }}</b> · {{ hookName(id) }}</span><code class="sk-res">{{ 'hooks/' + id + '/' }}</code></div>
            <div v-for="id in linksOf(skill.id).mcp" :key="'p' + id" class="sk-li"><span class="dot on"></span><span><b>{{ t('ds.br.kind.mcp') }}</b> · {{ id }}</span><code class="sk-res">{{ 'mcp/' + id.split('/')[0] + '/MCP.md' }}</code></div>
            <p v-if="usesNothing(skill.id)" class="tf-empty">{{ t('ds.br.sk.usesNone') }}</p>
          </div>
          <div class="locks">
            <h4>{{ t('sk.ov.outs') }}</h4>
            <div v-for="o in skill.outputs" :key="o.name" class="sk-li"><span class="dot on"></span>
              <span><b>{{ o.name }}</b> · {{ o.what }}<small class="hintline"> · {{ t('sk.kind.' + o.kind) }} · {{ t('er.format.' + (o.format || 'md')) }}</small> <span class="er-w" :class="{ must: o.weight === 'must' }">{{ t('er.weight.' + (o.weight || 'should')) }}</span>
                <span v-if="(o.parts || []).length" class="er-parts er-parts-ro"><span v-for="p in o.parts" :key="p" class="er-part">{{ p }}</span></span></span><code class="sk-res">{{ where(skill, o) }}</code></div>
            <p v-if="!skill.outputs.length" class="tf-empty">{{ t('sk.outs.none') }}</p>
          </div>
          <div class="locks">
            <h4>{{ t('sk.ov.work') }}</h4>
            <details v-for="(sec, i) in skill.sections" :key="sec.title + i" class="sk-more">
              <summary><span><b>{{ sec.title }}</b><small>{{ sec.text.replace(/[#*\`|>-]/g, ' ').replace(/\\s+/g, ' ').trim().slice(0, 110) }}</small></span></summary>
              <div class="sk-md" v-html="mdToHtml(sec.text)"></div>
            </details>
            <p v-if="!skill.sections.length" class="tf-empty">{{ t('sk.work.none') }}</p>
          </div>
        </template>

        <RegistryEntry v-else-if="st.tab === 'ai'" area="skills" :name="skill.id" :file="skill.file" :point="'skill:' + skill.id" />

        <div v-else-if="st.tab === 'raw'" class="locks">
          <h4>{{ skill.file }}</h4>
          <StateLine v-if="!st.one" loading />
          <pre v-else class="tf-pre sk-raw">{{ st.one.raw }}</pre>
          <pre v-if="st.one && st.uses" class="ag-uses sk-uses"><small>{{ t('sk.uses.hint') }}</small>{{ st.uses }}</pre>
        </div>

        <template v-else>
          <StateLine v-if="!st.one" loading framed />
          <template v-else>
            <div class="locks">
              <h4>{{ t('sk.hist.runs') }}</h4>
              <div v-for="r in st.one.runs" :key="(r.hash || r.path)" class="sk-li"><span class="dot on"></span>
                <span>{{ r.date }} · {{ r.kind === 'file' ? r.name : r.subject }}<small v-if="r.author" class="hintline"> · {{ r.author }}</small></span><code v-if="r.path" class="sk-path">{{ r.path }}</code><span v-else></span></div>
              <p v-if="!st.one.runs.length" class="tf-empty">{{ t('sk.hist.noruns') }}</p>
            </div>
            <div class="locks">
              <h4>{{ t('sk.hist.versions') }}</h4>
              <div v-for="v in st.one.versions" :key="v.hash" class="sk-li"><span class="dot"></span><span>{{ v.date }} · {{ v.subject }}<small class="hintline"> · {{ v.author }}</small></span>
                <a v-if="commitLink(skill, v.hash)" class="link" :href="commitLink(skill, v.hash)" target="_blank" rel="noopener">{{ v.hash.slice(0, 7) }} ↗</a><code v-else class="sk-path">{{ v.hash.slice(0, 7) }}</code></div>
              <p v-if="!st.one.versions.length" class="tf-empty">{{ t('sk.hist.noversions') }}</p>
            </div>
          </template>
        </template>
      </template>

      <!-- edit -->
      <template v-else-if="st.ed">
        <p v-if="skill.origin !== 'own'" class="pd-note">{{ t('sv.copy.note') }}</p>
        <div class="ds-br-two">
          <div class="ds-br-main">
            <div class="locks"><h4>{{ t('sv.box') }}</h4>
              <div class="q-row"><span class="q-l">{{ t('ag.f.name') }}</span><code class="sk-path">{{ skill.id }}</code><small class="hintline">{{ t('sv.name.hint') }}</small></div>
              <div class="q-row"><span class="q-l">{{ t('ag.f.desc') }}</span><textarea id="sv-desc" v-model="st.ed.description" class="inp" rows="3"></textarea><small class="hintline">{{ t('sv.desc.hint') }}</small></div>
            </div>
            <div class="locks"><h4>{{ t('sv.parts') }}<span>{{ t('sv.parts.hint') }}</span></h4>
              <div v-for="(p, i) in st.ed.sections" :key="i" class="q-row">
                <div class="ssk-part-h"><input v-model="p.title" class="inp" :aria-label="t('sv.part.title')">
                  <span class="mdt-mv"><button type="button" :aria-label="t('mdt.up')" @click="i > 0 && st.ed.sections.splice(i - 1, 2, st.ed.sections[i], st.ed.sections[i - 1])">↑</button><button type="button" :aria-label="t('mdt.down')" @click="i < st.ed.sections.length - 1 && st.ed.sections.splice(i, 2, st.ed.sections[i + 1], st.ed.sections[i])">↓</button></span>
                  <button class="link" type="button" @click="st.ed.sections.splice(i, 1)">{{ t('tf.k.field.remove') }}</button></div>
                <textarea v-model="p.text" class="inp" rows="4"></textarea>
              </div>
              <button class="item add" type="button" @click="st.ed.sections.push({ title: tw('sv.part.new'), text: '' })">+ {{ t('sv.part.add') }}</button>
            </div>
            <div class="locks"><h4>{{ t('sk.ov.outs') }}</h4>
              <p class="hintline" style="padding:12px 16px 0;margin:0">{{ t('er.edit.hint') }}</p>
              <OutputEdit :list="st.ed.outputs" :skill-id="skill.id" />
              <p class="hintline" style="padding:10px 16px 14px;margin:0">{{ t('sv.outs.hint') }} <button v-if="skill.outputs.length && !embedded" class="link" type="button" @click="outputsInSettings">{{ t('sv.outs.go') }} ›</button></p>
            </div>
            <div class="locks"><h4>{{ t('sv.uses') }}<span>{{ t('sv.uses.hint') }}</span></h4>
              <div class="q-row"><span class="q-l">{{ t('ssk.rules') }}</span>
                <div v-if="st.ed.rules.length" class="ag-chips"><span v-for="id in st.ed.rules" :key="'c' + id" class="ag-tag ssk-chip">{{ ruleSet(id) ? ruleSet(id).name : id }}<button type="button" class="link" :aria-label="t('rl.drop')" @click="toggleRule(id)">✕</button></span></div>
                <label class="search ds-br-search"><Icon name="search" /><input v-model="st.rq" type="search" :placeholder="t('ssk.pick.search')" :aria-label="t('ssk.pick.search')"></label>
                <div class="ag-checks scroll"><label v-for="r in rulesShown" :key="r.id" class="ag-check"><button class="cb ds-br-cb" type="button" role="checkbox" :aria-checked="String(st.ed.rules.includes(r.id))" :aria-label="r.name" @click="toggleRule(r.id)"></button><PuzzleIcon kind="rules" :id="r.id" /><span><b>{{ r.name }}</b><small>{{ (r.applies.length ? r.applies.join(', ') : t('rl.everywhere')) + ((r.tags || []).length ? ' · ' + r.tags.join(', ') : '') }}</small></span></label>
                  <p v-if="!rulesShown.length" class="hintline">{{ st.rulesList.length ? t('rl.none') : t('ag.cap.rulesNone') }}</p></div>
              </div>
              <div class="q-row"><span class="q-l">{{ t('ssk.modules') }}</span><ModulePick v-model="st.ed.modules" :options="st.modOpts" /></div>
              <div class="q-row"><span class="q-l">{{ t('dp.title') }}</span><DocPick v-model="st.ed.docs" :options="st.docOpts" /></div>
              <div class="q-row"><span class="q-l">{{ t('md.conv') }}</span><ConventionPick v-model="st.ed.conventions" :options="st.convOpts" /></div>
              <div class="q-row"><span class="q-l">{{ t('hk.title') }}</span><HookPick v-model="st.ed.hooks" :options="st.hookOpts" :hint="t('hk.pick.skill')" /></div>
              <div class="q-row"><span class="q-l">{{ t('mcp.title') }}</span><McpPick v-model="st.ed.mcp" :options="st.mcpOpts" :hint="t('mcp.pick.skill')" /></div>
            </div>
            <div class="locks"><h4>SKILL.md<span>{{ t('sv.text.hint') }}</span></h4>
              <div class="q-row"><textarea id="sv-text" v-model="st.raw" class="ag-body md-text" rows="18" spellcheck="false" @input="onText" @blur="textDone"></textarea>
                <pre v-if="usesShown" class="ag-uses"><small>{{ t('sk.uses.hint') }}</small>{{ usesShown }}</pre></div>
            </div>
          </div>
          <ChangePanel :files="panelFiles" :input="st.ed" :dirty="changes.length > 0" :saving="st.saving" only @save="save(true)" @save-only="save(false)" @cancel="setMode('read')">
            <p v-if="copyOf" class="hintline">{{ t('sv.chg.copy') }}: {{ copyOf.file }}</p>
            <code v-if="changes.length" class="sk-commit">git commit -m "trinity: Skill {{ skill.id }}"</code>
            <p v-if="st.msg && st.bad" class="err" role="alert"><b>{{ st.msg }}</b></p>
            <p v-else-if="st.msg" class="note" role="status">{{ st.msg }}</p>
          </ChangePanel>
        </div>
      </template>
      <p v-if="st.mode === 'read' && st.msg" class="note" role="status">{{ st.msg }}</p>
    </template>
  </div>`,
};
