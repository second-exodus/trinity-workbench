import { reactive, computed, watch, nextTick, onMounted } from 'vue';
import PlatformUpdateHint from './PlatformUpdateHint.js';   // G: „Update auf vN“ on the card
import { t, tw } from '../core/i18n.js';
import WeightPick from './WeightPick.js';
import WeightBadge from './WeightBadge.js';
import UsageBadge from './UsageBadge.js';
import { api } from '../core/api.js';
import { onLive, onShow } from '../core/live.js';
import { Icon } from './Icon.js';
import { app, openSettings } from '../core/store.js';
import FieldGroups from './FieldGroups.js';
import DocPick from './DocPick.js';
import ConventionPick from './ConventionPick.js';
import PageHead from './PageHead.js';
import CommunityShareButton, { CommunityOrigin } from './CommunityShareButton.js';
import PuzzleSend from './PuzzleSend.js';
import CommunityHint from './CommunityHint.js';
import ChangePanel from './ChangePanel.js';
import StateLine from './StateLine.js';
import SearchBar from './SearchBar.js';
import DialogShell from './DialogShell.js';
import { useUnsaved, leaveOk } from '../core/leave.js';

/**
 * Memory › Module (engine/lib/modules.js): the pieces of the project's software. Every module
 * is a folder with its MODULE.md; a sub-module is a folder inside a module's folder, as deep as
 * one likes. Which fields a module has comes from its template (Einstellungen › Module).
 *
 * The list: search, filters for the choice fields (Art, Status, …), cards with sub-modules
 * folded in. A module's page reads like a document; "Bearbeiten" turns it into rows with fields,
 * the rule sets to pick, and the whole MODULE.md — fields and text follow each other.
 * Rule sets and conventions whose paths meet "Wo im Code" are suggested (modules.fitting, fittingConventions).
 */

const slug = s => s.toLowerCase().replace(/ä/g, 'ae').replace(/ö/g, 'oe').replace(/ü/g, 'ue').replace(/ß/g, 'ss')
  .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'x';
const clone = x => JSON.parse(JSON.stringify(x));
const has = v => (Array.isArray(v) ? v.length > 0 : v !== undefined && v !== null && String(v).trim() !== '');

// one card: the module (click opens it), its sub-modules folded in below, each again a card
const ModCard = {
  components: { PuzzleIconField, PuzzleIcon, WeightBadge, UsageBadge, PlatformUpdateHint, CommunityHint },
  name: 'ModCard',
  props: { m: Object, path: String },
  emits: ['open'],
  setup() { return { t }; },
  template: `
  <div class="md-card">
    <button type="button" class="ag-item ai pi-row" @click="$emit('open', m.id)"><PuzzleIcon kind="modules" :id="m.id" />
      <span class="ag-nm"><span v-if="path" class="md-path">{{ path }} ›</span>{{ m.name }}<WeightBadge :k="'module:' + m.id" /><UsageBadge :k="'module:' + m.id" /><span v-if="m.id.includes('/')" class="ag-tag acc">{{ t('md.sub') }}</span><span v-for="c in m.choices" :key="c.id" class="ag-tag" :class="{ warn: c.id === 'status' && c.value === 'draft' }" :title="c.name">{{ c.id === 'status' && c.value === 'draft' ? t('md.draft.tag') : c.value }}</span></span>
      <span class="ag-pa">{{ m.folder }}/</span>
      <PlatformUpdateHint kind="modules" :name="m.id" />
      <CommunityHint kind="modules" :name="m.id" />
      <span v-if="m.description" class="ag-tx">{{ m.description }}</span><span v-else class="ag-tx"><span class="ag-tag warn" :title="t('reg.noDescription.why')">{{ t('reg.noDescription') }}</span></span>
    </button>
    <details v-if="!path && m.subs.length" class="md-subs">
      <summary>{{ t(m.subs.length === 1 ? 'md.subs.one' : 'md.subs.n', { n: m.subs.length }) }}</summary>
      <div class="md-in"><ModCard v-for="s in m.subs" :key="s.id" :m="s" @open="$emit('open', $event)" /></div>
    </details>
  </div>`,
};

import SegButton from './SegButton.js';
import DeleteAsk from './DeleteAsk.js';
import { useDelete, askFor, runDelete, usedLine } from '../core/delete.js';
import PuzzleIcon from './PuzzleIcon.js';
import PuzzleIconField from './PuzzleIconField.js';
import RegistryHint from './RegistryHint.js';
import RegistryEntry from './RegistryEntry.js';
export default {
  components: { RegistryHint, RegistryEntry, CommunityShareButton, PuzzleSend, PuzzleIconField, SegButton, DeleteAsk, WeightPick, WeightBadge, UsageBadge, ModCard, Icon, FieldGroups, DocPick, ConventionPick, PageHead, ChangePanel, StateLine, SearchBar, DialogShell },
  setup() {
    const st = reactive({ loading: true, error: '', list: [], filters: [], templates: [], dir: '', q: '', pick: {}, fopen: false,
      page: 'list', stack: [], msg: '', bad: false,
      cur: null, data: null, text: '', baseText: '', uses: '', suggest: [], suggestConv: [], typing: false, quiet: false, editing: false, saving: false,
      open: {}, rulesList: [], rq: '', rtag: '', docOpts: [], convOpts: [], chk: null, chkMod: null, fixing: false, drf: null, drfPick: [],
      nw: { kind: 'module', parent: '', name: '', description: '', template: '' } });

    async function load() {
      try {
        const r = await api.modules();
        Object.assign(st, { list: r.modules, filters: r.filters, templates: r.templates, dir: r.dir, error: '' });
      } catch (e) { st.error = e.message; } finally { st.loading = false; }
    }
    onMounted(load);
    onLive(() => { if (st.page === 'list') load(); });

    // ── the list ──
    const flat = computed(() => {
      const out = [];
      const walk = (l, names) => l.forEach(m => { out.push({ ...m, label: [...names, m.name].join(' › '), path: names.join(' › ') }); walk(m.subs, [...names, m.name]); });
      walk(st.list, []);
      return out;
    });
    const filtering = computed(() => !!st.q.trim() || Object.values(st.pick).some(Boolean));
    // the filters wait behind a button and open in a small window
    const picked = computed(() => Object.values(st.pick).filter(Boolean).length);
    function openFilters() { st.fopen = true; }
    function closeFilters() { st.fopen = false; nextTick(() => document.getElementById('md-fbtn')?.focus()); }
    function resetFilters() { for (const k of Object.keys(st.pick)) st.pick[k] = ''; }
    const found = computed(() => {
      const q = st.q.trim().toLowerCase();
      return flat.value.filter(m => (!q || [m.name, m.description, m.folder].join(' ').toLowerCase().includes(q))
        && Object.entries(st.pick).every(([fid, v]) => !v || m.choices.some(c => c.id === fid && c.value === v)));
    });

    // ── pages ──
    function go(page) { st.stack.push({ page: st.page, id: st.cur && st.cur.id }); st.page = page; st.msg = ''; st.bad = false; }
    async function back() {
      const prev = st.stack.pop() || { page: 'list' };
      st.editing = false;
      if (prev.page === 'mod' && prev.id) await show(prev.id); else { st.page = prev.page; st.cur = null; load(); }
      st.msg = '';
    }
    // ── delete: the module card with its sub-modules; the project's code stays ──
    const del = useDelete();
    const askDelete = () => askFor(del, 'module', st.cur.id);
    const delText = computed(() => {
      if (!st.cur) return '';
      const n = del.facts.subs || 0, folder = del.facts.folder || st.cur.folder;
      return t('del.ask', { name: st.cur.name }) + ' ' + t(n === 0 ? 'del.module.none' : n === 1 ? 'del.module.one' : 'del.module.n', { n, folder }) + usedLine(del.users, 'del.used.plain') + ' ' + t('del.module.code');
    });
    const doDelete = () => runDelete(del, () => api.moduleRemove(st.cur.id), async () => {
      const name = st.cur.name, parent = st.cur.parent;
      st.editing = false; st.stack = [];
      if (parent) await show(parent); else { st.page = 'list'; st.cur = null; await load(); }
      st.msg = t('del.done', { name }); st.bad = false;
    });
    const tplOf = id => st.templates.find(x => x.id === id) || st.templates.find(x => x.standard) || st.templates[0];
    async function show(id) {
      try {
        const m = await api.moduleOne(id);
        st.quiet = true;
        st.cur = m; st.uses = m.uses; st.suggest = m.suggest; st.suggestConv = m.suggestConventions || []; st.typing = false; st.chkMod = null; st.open.chk = false;
        // intro, notes (text around a table) and unknown columns ride along, so nothing of the text is lost (field-doc.js)
        st.data = { name: m.name, description: m.description, template: m.template, local: clone(m.local || []), rules: [...(m.rules || [])], docs: [...(m.docs || [])], conventions: [...(m.conventions || [])], values: clone(m.values || {}), extra: m.extra || '',
          intro: m.intro || '', notes: clone(m.notes || {}), cols: clone(m.cols || {}) };
        st.page = 'mod';
        const r = await api.moduleRender(id, st.data);
        st.text = r.raw; st.baseText = r.raw;
        await nextTick(); st.quiet = false;
      } catch { st.msg = t('md.err.missing'); st.bad = true; load(); }
    }
    async function open(id) { go('mod'); await show(id); }
    onShow('modules', open);
    function openNew(parent = '') {
      const p = parent ? flat.value.find(m => m.id === parent) : null;
      st.nw = { kind: parent ? 'sub' : 'module', parent: parent || (flat.value[0] ? flat.value[0].id : ''), name: '', description: '',
        template: (p && p.template) || (tplOf('') || {}).id || '' };
      go('new');
    }
    // the parent shown below the choice; the template follows it (or the standard one for a module of its own)
    const parentOf = computed(() => (st.nw && st.nw.kind === 'sub' ? flat.value.find(m => m.id === st.nw.parent) || null : null));
    watch(() => st.nw && st.nw.kind, k => { if (st.page !== 'new' || !k) return; const p = k === 'sub' ? parentOf.value : null; st.nw.template = (p && p.template) || (tplOf('') || {}).id || st.nw.template; });
    const tplGroups = computed(() => { const x = st.nw && st.templates.find(y => y.id === st.nw.template); return x ? x.groups.map(g => g.name + ' (' + g.fields.length + ')').join(' · ') : ''; });
    watch(() => st.nw.parent, id => { if (st.page === 'new' && st.nw.kind === 'sub') { const p = flat.value.find(m => m.id === id); if (p && p.template) st.nw.template = p.template; } });
    const newFolder = computed(() => `${st.dir || 'trinity-memory/modules'}/${st.nw.kind === 'sub' && st.nw.parent ? st.nw.parent + '/' : ''}${slug(st.nw.name || t('md.new.namePh'))}/`);
    const newFiles = computed(() => (st.nw.name.trim() ? [{ path: newFolder.value + 'MODULE.md', kind: 'add' }] : []));
    async function create(commit = true) {
      if (!st.nw.name.trim()) return;
      const r = await api.moduleNew(st.nw.name, st.nw.description, st.nw.kind === 'sub' ? st.nw.parent : '', st.nw.template, commit);
      if (!r.ok) { st.msg = t('md.err.' + (['exists', 'parent', 'name'].includes(r.error) ? r.error : 'other')); st.bad = true; return; }
      await load();
      await show(r.id);
      st.msg = t('md.created') + (r.error === 'staged' ? ' ' + t('ag.notCommitted') : '');
    }
    // Zurück says where to (design standard B): the parent module when it came from there, else Module
    const backName = computed(() => { const prev = st.stack[st.stack.length - 1]; if (prev && prev.page === 'mod' && prev.id) { const m = flat.value.find(x => x.id === prev.id); return m ? m.name : prev.id; } return prev && prev.page === 'check' ? t('md.chk.title') : t('md.title'); });

    // ── a module: its fields ──
    const tpl = computed(() => (st.data ? tplOf(st.data.template) : null));
    const groups = computed(() => {
      if (!tpl.value) return [];
      const ids = new Set(tpl.value.groups.flatMap(g => g.fields.map(f => f.id)));
      const own = (st.data.local || []).filter(f => !ids.has(f.id));
      return [...tpl.value.groups.map((g, i) => ({ key: 'g' + i, name: g.name, fields: g.fields })),
        ...(own.length ? [{ key: 'local', name: t('md.local'), fields: own, local: true }] : [])];
    });
    const filled = f => has(st.data.values[f.id]);
    const isOpen = (k, d) => (k in st.open ? st.open[k] : d);
    function fold(k, d) { st.open[k] = !isOpen(k, d); }
    function allOpen(on) { for (const g of groups.value) st.open[g.key] = on; for (const k of ['check', 'rules', 'docs', 'conv', 'subs', 'md']) st.open[k] = on; }
    function startEdit(key) { st.editing = true; if (key) st.open[key] = true; }

    // a new value of a choice field: chosen here, and kept in the template for every module
    async function addChoice(f, local, v) {
      if (!f.values.includes(v)) {
        f.values.push(v);
        if (!local) {
          const r = await api.moduleTemplateSave(tpl.value, tpl.value.builtIn ? null : tpl.value.id);
          if (r.ok) { st.templates = st.templates.map(x => (x.id === r.template.id ? r.template : x)); st.msg = t('md.value.saved', { v, tpl: tpl.value.name }); }
        }
      }
      st.data.values[f.id] = v;
    }
    // another template: values of fields it lacks stay, as fields only this module has
    function setTemplate(id) {
      const before = groups.value.flatMap(g => g.fields);
      const next = tplOf(id);
      const ids = new Set(next.groups.flatMap(g => g.fields.map(f => f.id)));
      const keep = before.filter(f => !ids.has(f.id) && filled(f) && !st.data.local.some(x => x.id === f.id));
      st.data.local = [...st.data.local.filter(f => !ids.has(f.id)), ...keep.map(clone)];
      st.data.template = next.id;
    }

    // ── rule sets ──
    async function loadRules() { try { st.rulesList = (await api.rules()).rules; } catch { st.rulesList = []; } }
    watch(() => st.page, p => { if (p === 'mod' && !st.rulesList.length) loadRules(); if (p === 'mod' && !st.docOpts.length) loadDocs(); if (p === 'mod' && !st.convOpts.length) loadConvs(); });
    async function loadDocs() { try { st.docOpts = (await api.documentationOptions()).options || []; } catch { st.docOpts = []; } }
    const docLabel = p => (st.docOpts.find(o => o.path === p) || { way: p }).way;
    const ruleName = id => (st.rulesList.find(r => r.id === id) || { name: id }).name;
    const ruleTags = computed(() => [...new Set(st.rulesList.flatMap(r => r.tags || []))].sort());
    const rulesShown = computed(() => {
      const q = st.rq.trim().toLowerCase();
      return st.rulesList.filter(r => (!st.rtag || (r.tags || []).includes(st.rtag))
        && (!q || [r.name, r.description, r.applies.join(' '), (r.tags || []).join(' ')].join(' ').toLowerCase().includes(q)));
    });
    function toggleRule(id) { const l = st.data.rules; st.data.rules = l.includes(id) ? l.filter(x => x !== id) : [...l, id]; }

    // ── fields ↔ text ──
    const dirty = computed(() => !!st.cur && st.text !== st.baseText);
    let rtimer = null;
    watch(() => st.data && JSON.stringify(st.data), (v, old) => {
      if (!v || !old || st.quiet || st.typing) return;
      clearTimeout(rtimer);
      rtimer = setTimeout(async () => {
        try { const r = await api.moduleRender(st.cur.id, st.data); if (!st.typing) st.text = r.raw; st.uses = r.uses; st.suggest = r.suggest; st.suggestConv = r.suggestConventions || []; } catch { /* keep */ }
      }, 200);
    });
    let ptimer = null;
    function onText() {
      st.typing = true;
      clearTimeout(ptimer);
      ptimer = setTimeout(async () => {
        try { const { data } = await api.moduleParse(st.text); st.data = { ...data, local: data.local || [], conventions: data.conventions || [] }; } catch { /* the text stays as typed */ }
      }, 400);
    }
    function textDone() { setTimeout(() => { st.typing = false; }, 450); }

    async function save(commit = true) {
      st.saving = true; st.msg = ''; st.bad = false;
      try {
        const r = await api.moduleSave(st.cur.id, st.text, commit);
        if (!r.ok) { st.msg = t('md.err.' + (r.error === 'name' ? 'name' : 'other')); st.bad = true; return; }
        await show(st.cur.id);
        // saved anyway; conventions it names that do not exist are said (they reach no AI)
        const missing = ((r.warnings || []).find(w => w.code === 'convention') || {}).ids || [];
        // a name or description longer than cards and lists show: kept whole, said
        const long = (r.warnings || []).filter(w => w.code === 'long').map(w => t('pzai.warn.long.' + w.field, { n: w.was, max: w.max }));
        st.msg = t('md.saved') + (r.error === 'staged' ? ' ' + t('ag.notCommitted') : '') + (missing.length ? ' ' + t('md.warn.conv', { ids: missing.join(', ') }) : '') + long.map(x => ' ' + x).join('');
        load();
      } finally { st.saving = false; }
    }
    async function undo() { await show(st.cur.id); }
    // Lesen · Bearbeiten in the head; leaving the editor with changes asks first (design standard D)
    async function setMode(edit) {
      if (edit === st.editing) return;
      if (!edit && dirty.value) { if (!(await leaveOk())) return; await undo(); }
      st.editing = edit;
    }
    async function cancelEdit() { await undo(); st.editing = false; }
    const modFiles = computed(() => (dirty.value && st.cur ? [{ path: st.cur.file, kind: 'mod' }] : []));
    const commitLine = computed(() => (st.data ? 'trinity: ' + tw('cm.module', { name: st.data.name }) : ''));
    const nameErr = computed(() => (st.editing && st.data && !st.data.name.trim() ? [t('md.err.name')] : []));
    useUnsaved(() => (st.page === 'mod' && st.editing && dirty.value) || (st.page === 'new' && !!(st.nw.name.trim() || st.nw.description.trim())));

    // Trinity's part, without its markers
    const usesShown = computed(() => String(st.uses || '').split('\n').filter(l => !l.trim().startsWith('<' + '!--')).join('\n').trim());
    // read mode: a value as text
    // "Genutzt von": open the skill (Einstellungen › Skills) or the agent (Brain › Agents)
    function openUser(u) {
      if (u.kind === 'skill') { app.settingsSkill = u.name; app.settingsSkillOpen = true; openSettings('skills'); }
      else { app.agentOpen = u.name; app.homeTab = 'agents'; }
    }
    // "Konventionen": the ones this module keeps (its sub-modules keep them too)
    async function loadConvs() { try { st.convOpts = (await api.conventions()).conventions || []; } catch { st.convOpts = []; } }
    const convName = id => (st.convOpts.find(c => c.id === id) || { name: id }).name;
    // „Alle zeigen“ under „Wo im Code“: every file the paths match, not only the first ones
    async function allFiles() { const id = st.cur && st.cur.id; try { const m = await api.moduleOne(id, true); if (st.cur && st.cur.id === id) st.cur.code = m.code; } catch { /* the first ones stay */ } }
    function takeConv(id) { if (!st.data.conventions.includes(id)) st.data.conventions = [...st.data.conventions, id]; }
    // „Zu prüfen“: what the module says that does not hold (modules.check), as sentences — the same keys as modules.say
    function say(w) {
      if (w.code === 'value') return t('pzai.warn.value', { value: w.value, field: w.field });
      if (w.code === 'rule' || w.code === 'convention') return t('pzai.warn.' + w.code, { id: w.value });
      return t('md.check.' + w.code + (w.hint ? 'Hint' : ''), { field: w.field, value: w.value, line: w.line || '', row: w.row || '', hint: w.hint || '' });
    }

    // ── what the cards say together (lib/module-findings.js): its own page from the list, one fold on a module ──
    const modName = id => { const m = flat.value.find(x => x.id === id); return m ? m.label : id; };
    async function loadCheck() { st.chk = null; try { st.chk = await api.moduleFindings(); } catch (e) { st.page = 'list'; st.stack = []; st.msg = e.message; st.bad = true; } }
    function openCheck() { go('check'); loadCheck(); }
    const chkPct = computed(() => (st.chk && st.chk.files ? Math.round((st.chk.covered / st.chk.files) * 100) : 100));
    const chkOpen = computed(() => (st.chk ? st.chk.overlaps.filter(o => !o.owner) : []));
    // the open overlaps by the modules that share them: one row per pair, its files inside
    const chkPairs = computed(() => {
      const by = new Map();
      for (const o of chkOpen.value) { const k = [...o.modules].sort().join('|'); if (!by.has(k)) by.set(k, { key: k, modules: [...o.modules].sort(), files: [] }); by.get(k).files.push(o.file); }
      return [...by.values()].sort((a, b) => b.files.length - a.files.length);
    });
    const chkDecided = computed(() => (st.chk ? st.chk.overlaps.filter(o => o.owner) : []));
    const chkCycles = c => (c ? c.list.filter(x => x.code === 'cycle') : []);
    const chkGroups = c => (c ? c.list.filter(x => x.code === 'cycle-group') : []);
    // a pair that names each other reads „a ↔ b“, a longer way round „a → b → c → a“
    const cycleWay = c => (c.way.length === 3 && c.way[0] === c.way[2] ? c.way.slice(0, 2) : c.way);
    // on a module page: loaded when the fold opens (it reads the whole project, about a second)
    async function loadCheckMod() { const id = st.cur && st.cur.id; st.chkMod = null; try { const r = await api.moduleFindings(id); if (st.cur && st.cur.id === id) st.chkMod = r; } catch { st.chkMod = { overlaps: [], cycles: [], links: [], parentOnly: [], cards: [], list: [] }; } }
    function foldCheck() { fold('chk', false); if (isOpen('chk', false) && !st.chkMod) loadCheckMod(); }
    const chkModCount = computed(() => (st.chkMod ? st.chkMod.list.filter(x => x.level === 'warn').length : null));
    // ── module cards suggested from the code (lib/module-draft.js): a preview to pick from, written as drafts ──
    async function openDraft() {
      go('draft'); st.drf = null;
      // a failure shows its message instead of loading for ever
      try { st.drf = await api.moduleDraft(); st.drfPick = st.drf.drafts.map(d => d.id); } catch (e) { st.drf = { drafts: [], skipped: [], hints: [] }; st.msg = e.message; st.bad = true; }
    }
    const isDraftOn = id => st.drfPick.includes(id);
    // off takes its sub-modules along (they need their parent), on takes its parents along
    function toggleDraft(id) {
      if (isDraftOn(id)) { st.drfPick = st.drfPick.filter(x => x !== id && !x.startsWith(id + '/')); return; }
      const ups = id.split('/').map((_, i, a) => a.slice(0, i + 1).join('/')).filter(x => st.drf.drafts.some(d => d.id === x));
      st.drfPick = [...new Set([...st.drfPick, ...ups])];
    }
    const drfFiles = computed(() => st.drfPick.map(id => ({ path: `${st.dir || 'trinity-memory/modules'}/${id}/MODULE.md`, kind: 'add' })));
    async function applyDraft(commit = true) {
      if (!st.drfPick.length) return;
      st.saving = true;
      try {
        const r = await api.moduleDraftApply(st.drfPick, commit);
        st.stack = []; st.page = 'list'; st.drf = null;
        await load();
        st.msg = t('md.drf.done', { n: (r.ids || []).length }) + (r.error === 'staged' ? ' ' + t('ag.notCommitted') : ''); st.bad = false;
      } finally { st.saving = false; }
    }
    // a draft (status: draft) reads „Entwurf“, wherever its status shows
    const choiceText = (id, v) => (id === 'status' && v === 'draft' ? t('md.draft.tag') : v);

    async function fixLinks(ids = null) {
      st.fixing = true;
      try {
        const r = await api.moduleLinksFix(ids);
        const n = (r.fixed || []).reduce((k, c) => k + c.fixed.length, 0);
        st.msg = t('md.chk.links.fixed', { n }) + (r.error === 'staged' ? ' ' + t('ag.notCommitted') : ''); st.bad = false;
        if (st.page === 'check') await loadCheck(); else { await show(st.cur.id); await loadCheckMod(); }
      } finally { st.fixing = false; }
    }

    return { del, askDelete, delText, doDelete, t, tw, st, flat, newFiles, backName, setMode, cancelEdit, modFiles, commitLine, nameErr, load, filtering, picked, openFilters, closeFilters, resetFilters, found, open, back, openNew, newFolder, parentOf, tplGroups, create, tpl, groups, filled, isOpen, fold, allOpen, startEdit,
      addChoice, setTemplate, docLabel, ruleName, ruleTags, rulesShown, toggleRule, dirty, usesShown, onText, textDone, save, undo, openUser, convName, takeConv, allFiles, say,
      openDraft, isDraftOn, toggleDraft, drfFiles, applyDraft, choiceText,
      modName, openCheck, loadCheck, chkPct, chkOpen, chkPairs, chkDecided, chkCycles, chkGroups, cycleWay, foldCheck, chkModCount, fixLinks };
  },
  template: `
  <section class="ag md">
    <p v-if="st.error" class="err" role="alert"><b>{{ st.error }}</b> <span>{{ t('me.err.server') }}</span></p>

    <!-- the list: the cards with their sub-modules stay (decision of the user), in the reading column -->
    <template v-if="st.page === 'list'">
      <PageHead :title="t('md.title')" :text="t('md.sub.text2')" />
      <RegistryHint area="modules" />
      <SearchBar v-model="st.q" data-anleitung="modules.search" :placeholder="t('md.search2')" :add="t('me.md.add')" anleitung="modules.add" @add="openNew()">
        <button v-if="st.filters.length" id="md-fbtn" type="button" class="md-fbtn" data-anleitung="modules.filter" :class="{ on: picked }" aria-haspopup="dialog" :aria-expanded="String(st.fopen)" @click="openFilters">{{ picked ? t('md.filter.btnN', { n: picked }) : t('md.filter.btn') }}</button>
      </SearchBar>
      <DialogShell v-if="st.fopen" :title="t('md.filter.btn')" size="sm" @close="closeFilters">
        <div v-for="f in st.filters" :key="f.id" class="md-filter">
          <small>{{ f.name }}</small>
          <button type="button" class="md-chip" :aria-pressed="String(!st.pick[f.id])" @click="st.pick[f.id] = ''">{{ t('md.filter.all') }}</button>
          <button v-for="v in f.values" :key="v" type="button" class="md-chip" :aria-pressed="String(st.pick[f.id] === v)" @click="st.pick[f.id] = st.pick[f.id] === v ? '' : v">{{ v }}</button>
        </div>
        <template #foot>
          <button class="btn" type="button" :disabled="!picked" @click="resetFilters">{{ t('md.filter.reset') }}</button>
          <button class="btn primary" type="button" @click="closeFilters">{{ t('md.filter.done') }}</button>
        </template>
      </DialogShell>
      <p v-if="!st.loading && st.list.length" class="md-tools"><span><button class="link" type="button" @click="openCheck">{{ t('md.chk.open') }}</button><button class="link" type="button" data-anleitung="modules.draft" @click="openDraft">{{ t('md.drf.open') }}</button></span></p>
      <StateLine v-if="st.loading" loading framed />
      <template v-else-if="filtering">
        <p class="note">{{ t('md.found', { n: found.length, of: flat.length }) }}</p>
        <div v-if="found.length" class="md-cards"><ModCard v-for="m in found" :key="m.id" :m="m" :path="m.path || ''" @open="open" /></div>
      </template>
      <div v-else-if="st.list.length" class="md-cards" data-anleitung="modules.list"><ModCard v-for="m in st.list" :key="m.id" :m="m" @open="open" /></div>
      <div v-else class="tf-empty framed"><p data-anleitung="modules.list">{{ t('me.md.empty') }}</p><p class="hintline">{{ t('md.empty.draft') }}</p><button class="btn primary" type="button" data-anleitung="modules.draft" @click="openDraft">{{ t('md.drf.open') }}</button></div>
      <p v-if="st.msg && st.bad" class="err" role="alert"><b>{{ st.msg }}</b></p>
      <p v-else-if="st.msg" class="note" role="status">{{ st.msg }}</p>
    </template>

    <!-- module cards suggested from the code (lib/module-draft.js): pick, then write them as drafts -->
    <template v-else-if="st.page === 'draft'">
      <PageHead :title="t('md.drf.title')" :text="t('md.drf.text')" :back="t('md.title')" @back="back" />
      <StateLine v-if="!st.drf" loading framed />
      <div v-else class="me-two">
        <div class="ssk-main">
          <p v-if="!st.drf.drafts.length" class="tf-empty framed">{{ t('md.drf.none') }}</p>
          <div v-else class="ag-checks">
            <label v-for="d in st.drf.drafts" :key="d.id" class="ag-check" :style="{ paddingLeft: (d.id.split('/').length - 1) * 24 + 'px' }"><button class="cb" type="button" role="checkbox" :aria-checked="String(isDraftOn(d.id))" :aria-label="d.name" @click="toggleDraft(d.id)"></button><PuzzleIcon kind="modules" :id="d.id" /><span><b>{{ d.name }}</b><small>{{ [d.values.art, d.id].filter(Boolean).join(' · ') }} · {{ (d.values.paths || []).slice(0, 3).join(', ') }}{{ (d.values.paths || []).length > 3 ? ', …' : '' }}</small><small>{{ d.description }}</small></span></label>
          </div>
          <details v-if="st.drf.skipped.length"><summary>{{ t('md.drf.skipped', { n: st.drf.skipped.length }) }}</summary><div v-for="x in st.drf.skipped" :key="x.id"><code>{{ x.id }}</code> → <button class="link md-inl" type="button" @click="open(x.as)">{{ modName(x.as) }}</button></div></details>
          <p v-for="h in st.drf.hints" :key="h" class="hintline">{{ h }}</p>
          <p v-if="st.msg && st.bad" class="err" role="alert"><b>{{ st.msg }}</b></p>
        </div>
        <ChangePanel :files="drfFiles" :input="st.drfPick" :dirty="!!st.drfPick.length" :saving="st.saving" only @save="applyDraft(true)" @save-only="applyDraft(false)" @cancel="back">
          <code v-if="st.drfPick.length" class="sk-commit">git commit -m "trinity: {{ tw('cm.module.drafts', { n: st.drfPick.length }) }}"</code>
        </ChangePanel>
      </div>
    </template>

    <!-- what the cards say together: coverage, overlaps, cycles, broken links (lib/module-findings.js) -->
    <template v-else-if="st.page === 'check'">
      <PageHead :title="t('md.chk.title')" :text="t('md.chk.text')" :back="t('md.title')" @back="back" />
      <StateLine v-if="!st.chk" loading framed />
      <div v-else class="md-doc"><div class="ssk-main">
        <p class="note">{{ t('md.chk.sum', { covered: st.chk.covered, files: st.chk.files, pct: chkPct }) }}</p>
        <div class="locks">
          <h4>{{ t('md.chk.unowned') }}<span>{{ st.chk.unowned.n }}</span></h4>
          <div class="q-row">
            <p v-if="!st.chk.unowned.n" class="hintline">{{ t('md.chk.none') }}</p>
            <details v-for="f in st.chk.unowned.folders" :key="f.folder"><summary><code>{{ f.folder }}</code> · {{ f.n }}</summary><div v-for="x in f.files" :key="x"><code>{{ x }}</code></div><small v-if="f.n > f.files.length" class="hintline">{{ t('reg.andMore', { n: f.n - f.files.length }) }}</small></details>
            <small v-if="st.chk.unowned.more" class="hintline">{{ t('reg.andMore', { n: st.chk.unowned.more }) }}</small>
            <small v-if="st.chk.unowned.n" class="hintline">{{ t('md.chk.unowned.hint') }}</small>
          </div>
        </div>
        <div v-if="st.chk.parentOnly.length" class="locks">
          <h4>{{ t('md.chk.parent') }}<span>{{ st.chk.parentOnly.reduce((n, p) => n + p.n, 0) }}</span></h4>
          <div class="q-row">
            <details v-for="p in st.chk.parentOnly" :key="p.id"><summary><button class="link md-inl" type="button" @click.prevent="open(p.id)">{{ modName(p.id) }}</button> · {{ p.n }}</summary><div v-for="f in p.folders" :key="f.folder"><code>{{ f.folder }}</code> · {{ f.n }}</div></details>
            <small class="hintline">{{ t('md.chk.parent.hint') }}</small>
          </div>
        </div>
        <div class="locks">
          <h4>{{ t('md.chk.overlap') }}<span>{{ chkOpen.length }}</span></h4>
          <div class="q-row">
            <p v-if="!chkOpen.length" class="hintline">{{ t('md.chk.none') }}</p>
            <details v-for="g in chkPairs" :key="g.key"><summary><template v-for="(id, i) in g.modules" :key="id"><span v-if="i"> · </span><button class="link md-inl" type="button" @click.prevent="open(id)">{{ modName(id) }}</button></template> · {{ g.files.length }}</summary><div v-for="f in g.files" :key="f"><code>{{ f }}</code></div></details>
            <details v-if="chkDecided.length"><summary>{{ t('md.chk.overlap.decided', { n: chkDecided.length }) }}</summary><div v-for="o in chkDecided" :key="o.file"><code>{{ o.file }}</code> · {{ t('md.chk.owner', { name: modName(o.owner) }) }}</div></details>
            <small class="hintline">{{ t('md.chk.overlap.hint') }}</small>
          </div>
        </div>
        <div class="locks">
          <h4>{{ t('md.chk.cycles') }}<span>{{ chkCycles(st.chk).length }}</span></h4>
          <div class="q-row">
            <p v-if="!chkCycles(st.chk).length" class="hintline">{{ t('md.chk.none') }}</p>
            <div v-for="c in chkCycles(st.chk).slice(0, 10)" :key="c.way.join('>')"><template v-for="(id, i) in cycleWay(c)" :key="i"><span v-if="i"> {{ c.way.length === 3 ? '↔' : '→' }} </span><button class="link md-inl" type="button" @click="open(id)">{{ modName(id) }}</button></template></div>
            <details v-if="chkCycles(st.chk).length > 10"><summary>{{ t('reg.andMore', { n: chkCycles(st.chk).length - 10 }) }}</summary><div v-for="c in chkCycles(st.chk).slice(10)" :key="c.way.join('>')"><template v-for="(id, i) in cycleWay(c)" :key="i"><span v-if="i"> {{ c.way.length === 3 ? '↔' : '→' }} </span><button class="link md-inl" type="button" @click="open(id)">{{ modName(id) }}</button></template></div></details>
            <small v-for="g in chkGroups(st.chk)" :key="'g' + g.ids[0]" class="hintline">{{ t('md.chk.group', { n: g.n }) }}</small>
            <small class="hintline">{{ t('md.chk.cycles.hint') }}</small>
          </div>
        </div>
        <div class="locks">
          <h4>{{ t('md.chk.links') }}<span>{{ st.chk.links.reduce((n, l) => n + l.broken.length, 0) }}</span></h4>
          <div class="q-row">
            <p v-if="!st.chk.links.length" class="hintline">{{ t('md.chk.none') }}</p>
            <details v-for="l in st.chk.links" :key="l.id"><summary><button class="link md-inl" type="button" @click.prevent="open(l.id)">{{ modName(l.id) }}</button> · {{ l.broken.length }}</summary><div v-for="b in l.broken" :key="b.line + b.target"><code>{{ b.target }}</code> · {{ t('md.chk.links.line', { line: b.line }) }}<template v-if="b.fix"> → <code>{{ b.fix }}</code></template></div></details>
            <button v-if="st.chk.links.some(l => l.broken.some(b => b.fix))" class="btn" type="button" :disabled="st.fixing" @click="fixLinks()">{{ t('md.chk.links.fix') }}</button>
          </div>
        </div>
        <div v-if="st.chk.cards.length" class="locks">
          <h4>{{ t('md.chk.card') }}<span>{{ st.chk.cards.length }}</span></h4>
          <div class="q-row"><div v-for="c in st.chk.cards" :key="c.id"><button class="link md-inl" type="button" @click="open(c.id)">{{ modName(c.id) }}</button>: {{ c.warnings.map(w => w.message || w.code).join(' · ') }}</div></div>
        </div>
        <div class="locks">
          <h4>{{ t('md.chk.rule') }}</h4>
          <p class="q-row hintline">{{ t('md.chk.rule.text') }}</p>
        </div>
        <p v-if="st.msg && st.bad" class="err" role="alert"><b>{{ st.msg }}</b></p>
        <p v-else-if="st.msg" class="note" role="status">{{ st.msg }}</p>
      </div></div>
    </template>

    <!-- a new module -->
    <template v-else-if="st.page === 'new'">
      <PageHead :title="t('md.new')" :text="t('md.new.text')" :back="t('md.title')" @back="back" />
      <div class="me-two">
      <div class="md-nform">
        <div class="md-nf">
          <span class="md-nl">{{ t('md.kind') }}</span>
          <div class="md-nline">
            <span class="seg" role="radiogroup" :aria-label="t('md.kind')">
              <button type="button" role="radio" :aria-checked="String(st.nw.kind === 'module')" @click="st.nw.kind = 'module'">{{ t('md.kind.module') }}</button>
              <button type="button" role="radio" :aria-checked="String(st.nw.kind === 'sub')" :disabled="!flat.length" @click="st.nw.kind = 'sub'">{{ t('md.sub') }}</button>
            </span>
            <template v-if="st.nw.kind === 'sub'">
              <span class="md-von">{{ t('md.parent') }}</span>
              <select id="md-parent" v-model="st.nw.parent" class="inp" :aria-label="t('md.sub') + ' ' + t('md.parent')"><option v-for="m in flat" :key="m.id" :value="m.id">{{ m.label }}</option></select>
            </template>
          </div>
          <small class="hintline">{{ st.nw.kind === 'sub' && parentOf ? t('md.as.sub', { name: parentOf.label }) : t('md.as.top') }}</small>
        </div>
        <div class="md-nf">
          <label class="md-nl" for="md-nname">{{ t('ag.f.name') }}</label>
          <input id="md-nname" v-model="st.nw.name" class="inp" autocomplete="off" :placeholder="t('md.new.namePh')">
          <small class="hintline">{{ t('md.folder') }}: <code class="sk-path">{{ newFolder }}</code></small>
        </div>
        <div class="md-nf">
          <label class="md-nl" for="md-ndesc">{{ t('ag.f.desc') }}</label>
          <input id="md-ndesc" v-model="st.nw.description" class="inp" maxlength="1000" autocomplete="off" :placeholder="t('md.new.descPh')">
        </div>
        <div class="md-nf">
          <label class="md-nl" for="md-ntpl">{{ t('md.template') }}</label>
          <select id="md-ntpl" v-model="st.nw.template" class="inp"><option v-for="x in st.templates" :key="x.id" :value="x.id">{{ x.name }}</option></select>
          <small class="hintline">{{ tplGroups ? tplGroups + '. ' : '' }}{{ t('md.tpl.fill') }}</small>
        </div>
        <p v-if="st.msg && st.bad" class="err" role="alert"><b>{{ st.msg }}</b> <span>{{ t('me.err.path') }}</span></p>
      </div>
      <ChangePanel :files="newFiles" :input="st.nw" :dirty="!!st.nw.name.trim()" :saving="st.saving" only @save="create(true)" @save-only="create(false)" @cancel="back">
        <code v-if="st.nw.name.trim()" class="sk-commit">git commit -m "trinity: {{ tw('cm.module', { name: st.nw.name.trim() }) }}"</code>
      </ChangePanel>
      </div>
    </template>

    <!-- a module -->
    <template v-else-if="st.cur && st.data">
      <PageHead :title="st.data.name || st.cur.name" :text="st.data.description" :back="backName" @back="back">
        <template #pic><PuzzleIconField kind="modules" :id="st.cur.id" :name="st.data.name || st.cur.id" /></template>
        <span class="hintline me-mhint"><span v-if="!st.data.description" class="ag-tag warn" :title="t('reg.noDescription.why')">{{ t('reg.noDescription') }}</span><span v-if="st.cur.parent" class="ag-tag acc">{{ t('md.sub') }}</span><template v-for="g in groups" :key="'c' + g.key"><span v-for="f in g.fields.filter(x => x.kind === 'choice' && filled(x))" :key="f.id" class="ag-tag" :class="{ warn: f.id === 'status' && st.data.values[f.id] === 'draft' }" :title="f.name">{{ choiceText(f.id, st.data.values[f.id]) }}</span></template>
          <template v-if="st.cur.parent">{{ t('md.subOf') }} <button class="link md-inl" type="button" @click="open(st.cur.parent)">{{ st.cur.parentName }}</button> · </template><code>{{ st.cur.folder }}/</code> ·
          <label v-if="st.editing" class="md-tpl">{{ t('md.template') }} <select id="md-tpl" class="inp" :value="st.data.template" @change="setTemplate($event.target.value)"><option v-for="x in st.templates" :key="x.id" :value="x.id">{{ x.name }}</option></select></label>
          <template v-else>{{ t('md.template') }}: {{ tpl && tpl.name }}</template></span>
        <template #actions>
          <CommunityShareButton v-if="!st.cur.parent" kind="modules" :name="st.cur.id" /><PuzzleSend v-if="!st.cur.parent" kind="modules" :name="st.cur.id" local />
          <SegButton @click="askDelete">{{ t('ds.delete') }}</SegButton>
          <span class="seg" role="radiogroup" :aria-label="t('me.mode')"><button type="button" role="radio" :aria-checked="String(!st.editing)" @click="setMode(false)">{{ t('dc.read') }}</button><button type="button" role="radio" :aria-checked="String(st.editing)" @click="setMode(true)">{{ t('md.edit') }}</button></span>
        </template>
      </PageHead>
      <DeleteAsk :del="del" :question="delText" @yes="doDelete" />
      <div :class="st.editing ? 'me-two' : 'md-doc'">
        <div class="ssk-main">
          <p v-if="!st.editing && st.data.values.status === 'draft'" class="note" role="status">{{ t('md.draft.note') }} <button class="link md-inl" type="button" @click="startEdit('g0')">{{ t('md.edit') }}</button></p>
          <WeightPick :item="'module:' + st.cur.id" />
          <div class="md-tools">
            <span><button class="link" type="button" @click="allOpen(true)">{{ t('md.all.open') }}</button><button class="link" type="button" @click="allOpen(false)">{{ t('md.all.close') }}</button></span>
          </div>

          <div v-if="(st.cur.warnings || []).length" class="locks">
            <h4><button class="foldh" type="button" :aria-expanded="String(isOpen('check', true))" @click="fold('check', true)">{{ t('md.check.title') }}</button><span class="ag-tag warn">{{ st.cur.warnings.length }}</span></h4>
            <div v-if="isOpen('check', true)" class="q-row"><span v-for="(w, i) in st.cur.warnings" :key="i" class="hintline">{{ say(w) }}</span><small class="hintline">{{ t('md.check.hint') }}</small></div>
          </div>

          <div v-if="st.editing" class="locks">
            <h4>{{ t('md.box') }}</h4>
            <div class="q-row"><span class="q-l">{{ t('ag.f.name') }}</span><input id="md-name" v-model="st.data.name" class="inp" autocomplete="off"></div>
            <div class="q-row"><span class="q-l">{{ t('ag.f.desc') }}</span><textarea id="md-desc" v-model="st.data.description" class="inp" rows="2" maxlength="1000"></textarea></div>
            <div class="q-row"><span class="q-l">{{ t('md.intro') }}</span><textarea id="md-intro" v-model="st.data.intro" class="inp" rows="2" :placeholder="t('md.intro.ph')"></textarea></div>
          </div>
          <p v-else-if="st.data.intro" class="md-pre">{{ st.data.intro }}</p>

          <FieldGroups :groups="groups" :data="st.data" :editing="st.editing" :open="st.open" :tpl-name="tpl ? tpl.name : ''" :modules="flat" :self-id="st.cur.id" :code="st.cur.code || {}" :req="st.editing ? {} : st.cur.req || {}"
            @start-edit="startEdit" @add-choice="addChoice" @open-module="open" @all-files="allFiles" />

          <div class="locks">
            <h4><button class="foldh" type="button" :aria-expanded="String(isOpen('rules', false))" @click="fold('rules', false)">{{ t('ssk.rules') }}</button><span>{{ t('md.rules.count', { n: st.data.rules.length }) }}<template v-if="st.suggest.length"> · {{ t('md.rules.sugg', { n: st.suggest.length }) }}</template></span></h4>
            <template v-if="isOpen('rules', false)">
              <div class="q-row">
                <div class="ag-chips"><span v-for="id in st.data.rules" :key="id" class="ag-tag ssk-chip">{{ ruleName(id) }}<button v-if="st.editing" type="button" class="link" :aria-label="t('rl.drop')" @click="toggleRule(id)">✕</button></span><span v-if="!st.data.rules.length" class="hintline">{{ t('md.rules.none') }}</span></div>
                <div v-for="id in st.suggest" :key="'s' + id" class="hintline">{{ t('md.rules.fits', { name: ruleName(id) }) }} · <button class="link md-inl" type="button" @click="st.editing = true; toggleRule(id)">{{ t('md.rules.take') }}</button></div>
                <small class="hintline">{{ t('md.rules.hint') }}</small>
              </div>
              <div v-if="st.editing" class="q-row">
                <div v-if="ruleTags.length" class="ag-chips"><small class="hintline">{{ t('md.tags') }}:</small>
                  <button type="button" class="md-chip" :aria-pressed="String(!st.rtag)" @click="st.rtag = ''">{{ t('md.filter.all') }}</button>
                  <button v-for="g in ruleTags" :key="g" type="button" class="md-chip" :aria-pressed="String(st.rtag === g)" @click="st.rtag = st.rtag === g ? '' : g">{{ g }}</button></div>
                <input v-model="st.rq" class="inp" type="search" :placeholder="t('ssk.pick.search')" :aria-label="t('ssk.pick.search')">
                <div class="ag-checks scroll">
                  <label v-for="r in rulesShown" :key="r.id" class="ag-check"><button class="cb" type="button" role="checkbox" :aria-checked="String(st.data.rules.includes(r.id))" :aria-label="r.name" @click="toggleRule(r.id)"></button><PuzzleIcon kind="rules" :id="r.id" /><span><b>{{ r.name }}</b><small>{{ (r.applies.length ? r.applies.join(', ') : t('rl.everywhere')) + ((r.tags || []).length ? ' · ' + r.tags.join(', ') : '') }}</small></span></label>
                  <p v-if="!rulesShown.length" class="hintline">{{ st.rulesList.length ? t('rl.none') : t('ag.cap.rulesNone') }}</p>
                </div>
              </div>
            </template>
          </div>

          <div class="locks">
            <h4><button class="foldh" type="button" :aria-expanded="String(isOpen('docs', false))" @click="fold('docs', false)">{{ t('dp.title') }}</button><span>{{ (st.data.docs || []).length }}</span></h4>
            <div v-if="isOpen('docs', false)" class="q-row">
              <DocPick v-if="st.editing" v-model="st.data.docs" :options="st.docOpts" />
              <div v-else class="ag-chips"><span v-for="p in (st.data.docs || [])" :key="p" class="ag-tag ssk-chip">{{ docLabel(p) }}</span><span v-if="!(st.data.docs || []).length" class="hintline">{{ t('dp.module.none') }}</span></div>
            </div>
          </div>

          <div class="locks">
            <h4><button class="foldh" type="button" :aria-expanded="String(isOpen('conv', false))" @click="fold('conv', false)">{{ t('md.conv') }}</button><span>{{ (st.data.conventions || []).length + (st.cur.inheritedConventions || []).length }}<template v-if="st.suggestConv.length"> · {{ t('md.rules.sugg', { n: st.suggestConv.length }) }}</template></span></h4>
            <div v-if="isOpen('conv', false)" class="q-row">
              <ConventionPick v-if="st.editing" v-model="st.data.conventions" :options="st.convOpts" />
              <div v-else class="ag-chips"><span v-for="id in (st.data.conventions || [])" :key="id" class="ag-tag ssk-chip">{{ convName(id) }}</span><span v-if="!(st.data.conventions || []).length" class="hintline">{{ t('md.conv.none') }}</span></div>
              <div v-for="id in st.suggestConv" :key="'s' + id" class="hintline">{{ t('md.rules.fits', { name: convName(id) }) }} · <button class="link md-inl" type="button" @click="st.editing = true; takeConv(id)">{{ t('md.rules.take') }}</button></div>
              <div v-if="(st.cur.inheritedConventions || []).length" class="md-conv-inh">
                <small class="hintline">{{ t('md.conv.inherited') }}</small>
                <div class="ag-chips"><span v-for="c in st.cur.inheritedConventions" :key="'i' + c.id" class="ag-tag">{{ c.name }} · {{ t('md.conv.from', { name: c.from }) }}</span></div>
              </div>
            </div>
          </div>

          <div v-if="!st.editing" class="locks">
            <h4><button class="foldh" type="button" :aria-expanded="String(isOpen('used', false))" @click="fold('used', false)">{{ t('rl.usedBy') }}</button><span>{{ (st.cur.usedBy || []).length }}</span></h4>
            <template v-if="isOpen('used', false)">
              <div v-for="u in st.cur.usedBy || []" :key="u.kind + u.name" class="md-used"><span class="md-kind">{{ t('rl.kindOf.' + u.kind) }}</span><b>{{ u.name }}</b><button class="link" type="button" @click="openUser(u)">{{ t('md.used.open') }}</button></div>
              <p class="hintline md-used-hint">{{ (st.cur.usedBy || []).length ? t('md.used.hint') : t('md.used.none') }}</p>
            </template>
          </div>

          <div class="locks">
            <h4><button class="foldh" type="button" :aria-expanded="String(isOpen('subs', false))" @click="fold('subs', false)">{{ t('md.subs') }}</button><span>{{ st.cur.subs.length }}</span></h4>
            <template v-if="isOpen('subs', false)">
              <button v-for="m in st.cur.subs" :key="m.id" class="item md-subrow" type="button" @click="open(m.id)"><b>{{ m.name }}</b><small class="hintline">{{ m.description }}</small></button>
              <button class="item add" type="button" @click="openNew(st.cur.id)">+ {{ t('md.sub') }}</button>
            </template>
          </div>

          <div v-if="!st.editing" class="locks">
            <h4><button class="foldh" type="button" :aria-expanded="String(isOpen('chk', false))" @click="foldCheck">{{ t('md.chk.mod') }}</button><span v-if="chkModCount !== null">{{ chkModCount }}</span></h4>
            <div v-if="isOpen('chk', false)" class="q-row">
              <StateLine v-if="!st.chkMod" loading />
              <template v-else>
                <p v-if="!st.chkMod.list.length" class="hintline">{{ t('md.chk.none') }}</p>
                <div v-for="o in st.chkMod.overlaps" :key="o.file"><code>{{ o.file }}</code> · <template v-for="(id, i) in o.modules.filter(x => x !== st.cur.id)" :key="id"><span v-if="i"> · </span><button class="link md-inl" type="button" @click="open(id)">{{ modName(id) }}</button></template><span v-if="o.owner" class="hintline"> · {{ t('md.chk.owner', { name: modName(o.owner) }) }}</span></div>
                <div v-for="c in chkCycles(st.chkMod)" :key="c.way.join('>')"><template v-for="(id, i) in cycleWay(c)" :key="i"><span v-if="i"> {{ c.way.length === 3 ? '↔' : '→' }} </span><button class="link md-inl" type="button" @click="open(id)">{{ modName(id) }}</button></template></div>
                <div v-for="p in st.chkMod.parentOnly" :key="p.id" class="hintline">{{ t('md.chk.parent') }}: {{ p.n }} · <span v-for="f in p.folders.slice(0, 5)" :key="f.folder"><code>{{ f.folder }}</code> ({{ f.n }}) </span></div>
                <template v-for="l in st.chkMod.links" :key="l.id"><div v-for="b in l.broken" :key="b.line + b.target"><code>{{ b.target }}</code> · {{ t('md.chk.links.line', { line: b.line }) }}<template v-if="b.fix"> → <code>{{ b.fix }}</code></template></div></template>
                <button v-if="st.chkMod.links.some(l => l.broken.some(b => b.fix))" class="btn" type="button" :disabled="st.fixing" @click="fixLinks([st.cur.id])">{{ t('md.chk.links.fix') }}</button>
                <div v-for="c in st.chkMod.cards" :key="'c' + c.id">{{ c.warnings.map(w => w.message || w.code).join(' · ') }}</div>
              </template>
            </div>
          </div>

          <div class="locks">
            <h4><button class="foldh" type="button" :aria-expanded="String(isOpen('md', false))" @click="fold('md', false)">MODULE.md</button><span>{{ t('md.text.short') }}</span></h4>
            <template v-if="isOpen('md', false)">
              <div class="q-row">
                <textarea v-if="st.editing" id="md-text" v-model="st.text" class="ag-body md-text" rows="18" spellcheck="false" @input="onText" @blur="textDone"></textarea>
                <pre v-else class="tf-pre sk-raw md-raw">{{ st.text }}</pre>
                <pre v-if="st.uses" class="ag-uses"><small>{{ t('md.uses.hint') }}</small>{{ usesShown }}</pre>
              </div>
            </template>
          </div>
          <p v-if="!st.editing && st.msg && st.bad" class="err" role="alert"><b>{{ st.msg }}</b> <span>{{ t('me.err.retry') }}</span></p>
          <p v-else-if="!st.editing && st.msg" class="note" role="status">{{ st.msg }}</p>
          <RegistryEntry v-if="!st.editing" block area="modules" :name="st.cur.name" :point="'module:' + st.cur.id" />
        </div>

        <ChangePanel v-if="st.editing" :files="modFiles" :input="st.data" :dirty="dirty" :errors="nameErr" :saving="st.saving" only @save="save(true)" @save-only="save(false)" @cancel="cancelEdit">
          <code v-if="dirty" class="sk-commit">git commit -m "{{ commitLine }}"</code>
          <p v-if="st.msg && st.bad" class="err" role="alert"><b>{{ st.msg }}</b> <span>{{ t('me.err.retry') }}</span></p>
          <p v-else-if="st.msg" class="note" role="status">{{ st.msg }}</p>
        </ChangePanel>
      </div>
    </template>
  </section>`,
};
