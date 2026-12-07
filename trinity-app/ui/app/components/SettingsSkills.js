import { reactive, computed, watch, onMounted } from 'vue';
import { t, fwd, tw } from '../core/i18n.js';
import { api } from '../core/api.js';
import { app, show, openSettings } from '../core/store.js';
import ModulePick from './ModulePick.js';
import SkillsView from './SkillsView.js';
import FolderSection from './FolderSection.js';
import PageHead from './PageHead.js';
import BackLink from './BackLink.js';
import SearchBar from './SearchBar.js';
import StateLine from './StateLine.js';
import ChangePanel from './ChangePanel.js';
import { useUnsaved, leaveOk } from '../core/leave.js';
import OutputEdit from './OutputEdit.js';
import { kernParts, loadKernParts, setPart } from '../core/coreparts.js';
import PuzzleIcon from './PuzzleIcon.js';

/**
 * Einstellungen › Skills: everything that changes something (design standard A). Sub-pages (.ep-sub) bring a head
 * with „‹ Ziel“ that replaces the page title:
 *   hub        one box „Skills“ (Alle · Neu · Firmen-Katalog), the folder, then three boxes for all skills:
 *              KI-Systeme (→ PFC), Ablageorte, Überall als /Befehl
 *   list       every skill, search; one opens its page
 *   skill      where its outputs go in this project, and which rule sets it follows
 *   edit       (mode of hub, list and skill)
 *   new        a new skill: name, when, creator, sections, outputs — optionally from a template
 *   catalogue  the company catalogue: look at a skill, take it as own (with its provider)
 * On the right "Das ändert sich im Projekt" only once something is changed (never next to a list); a new skill
 * and the catalogue use the shared ChangePanel (main button there: „Als eigenen Skill holen“).
 * Saving commits, it never pushes. Looking at skills is the Skills tab.
 */
const clone = x => JSON.parse(JSON.stringify(x));
const TODAY = new Date().toISOString().slice(0, 10);
const blankParts = () => [
  { title: tw('ssk.new.part.goal'), text: '', hint: t('ssk.new.part.goal.hint') },
  { title: tw('ssk.new.part.steps'), text: '', hint: t('ssk.new.part.steps.hint') },
  { title: tw('ssk.new.part.rules'), text: '', hint: t('ssk.new.part.rules.hint') },
  { title: tw('ssk.new.part.stop'), text: '', hint: t('ssk.new.part.stop.hint') },
];

export default {
  components: { PuzzleIcon, FolderSection, ModulePick, SkillsView, OutputEdit, PageHead, BackLink, SearchBar, StateLine, ChangePanel },
  setup() {
    const st = reactive({
      loading: true, error: '', skills: [], config: { skills: {} }, git: true, me: '', id: '', mode: 'edit',
      draft: { skills: {} }, plan: null, saving: false, msg: '', bad: false,
      nd: null, nplan: null, tpl: '',
      cat: null, cq: '', look: null, looking: '', lookErr: '',
      pd: null, psaved: null, pmeta: null, pplan: null, sys: '',
      page: 'hub', stack: [], sq: '', rulesList: [], rq: '', rtag: '', modList: [],
      file: { base: '', uses: '', id: '' },
      ntext: '', ntyping: false, nraw: false, stext: '', sdirty: false, ntouched: false, showFound: false,
    });
    async function loadPlace() {
      try {
        const r = await api.skillsPlace();
        st.pmeta = { primary: r.primary, systems: r.systems, found: r.found, sources: r.sources || [] };
        st.pd = clone(r.draft); st.psaved = clone(r.draft);
        if (!st.sys || !st.pd.systems[st.sys]) st.sys = r.primary || Object.keys(r.systems)[0];
      } catch { st.pmeta = null; }
    }
    async function load() {
      const r = await api.skills();
      st.skills = r.skills; st.config = r.config; st.git = r.git; st.me = r.me || ''; st.draft = clone(r.config);
    }
    // trinity-core: Trinity's own skills on or off here (the page trinity-core is gone)
    const kernPart = id => kernParts.byKey['skills:' + id] || null;
    async function init() {
      st.loading = true; st.error = '';
      try {
        await Promise.all([load(), loadPlace()]);
        st.id = (app.settingsSkill && st.skills.some(s => s.id === app.settingsSkill)) ? app.settingsSkill : (st.skills.find(s => s.outputs.length) || st.skills[0] || {}).id || '';
        if (app.settingsSkillNew) { app.settingsSkillNew = false; openNew(); }
        else if (app.settingsSkillOpen && st.id) { app.settingsSkillOpen = false; openSkill(st.id); }
        try { st.rulesList = (await api.rules()).rules; } catch { /* no rule sets yet */ }
        try { st.modList = (await api.modules()).options || []; } catch { /* no modules yet */ }
      } catch (e) { st.error = e.message; } finally { st.loading = false; }
    }
    onMounted(() => { loadKernParts(); init(); });
    const skill = computed(() => st.skills.find(s => s.id === st.id) || null);
    const originLabel = s => (s.taken ? t('sk.origin.taken') : s.origin === 'own' ? t('sk.origin.own') : s.origin === 'area' ? t('sk.origin.area', { area: s.area }) : t('sk.origin.engine'));
    function pick(id) { st.id = id; app.settingsSkill = id; st.mode = 'edit'; say(''); }

    // ── pages: every page opener remembers where it came from; "← Zurück" goes there ──
    function go(page) { st.stack.push(st.page); st.page = page; say(''); }
    function goBack() {
      st.page = st.stack.pop() || 'hub'; st.ntouched = false;
      if (['hub', 'list', 'skill'].includes(st.page) && st.mode !== 'edit') { st.mode = 'edit'; st.nplan = null; st.look = null; }
      say('');
    }
    function openSkill(id) { pick(id); go('skill'); }
    function openNew() { startNew(); go('new'); }
    function openCatalogue() { go('catalogue'); startCatalogue(); }
    const words = s => (s.id + ' ' + s.description + ' ' + originLabel(s)).toLowerCase().split(/[^a-z0-9äöüß]+/).filter(Boolean);
    const listShown = computed(() => {
      const q = st.sq.trim().toLowerCase().split(/\s+/).filter(Boolean);
      return q.length ? st.skills.filter(s => { const w = words(s); return q.every(x => s.id.toLowerCase().includes(x) || w.some(v => v.startsWith(x))); }) : st.skills;
    });

    // ── one skill: the rule sets it follows here ──
    const skillRules = id => (st.draft.skills[id] && st.draft.skills[id].rules) || [];
    // …and the modules it works on (the AI reads their MODULE.md first)
    const skillMods = id => (st.draft.skills[id] && st.draft.skills[id].modules) || [];
    function setMods(id, list) {
      const d = st.draft.skills[id] = st.draft.skills[id] || {};
      d.modules = list;
      if (!list.length) delete d.modules;
      replan();
    }
    // the rule set picker: search, chosen ones on top as chips
    const ruleName = id => (st.rulesList.find(r => r.id === id) || { name: id }).name;
    const rulesShown = computed(() => {
      const q = st.rq.trim().toLowerCase();
      return st.rulesList.filter(r => (!st.rtag || (r.tags || []).includes(st.rtag)) && (!q || [r.name, r.description, r.when || '', r.applies.join(' '), (r.tags || []).join(' ')].join(' ').toLowerCase().includes(q)));
    });
    const ruleTags = computed(() => [...new Set(st.rulesList.flatMap(r => r.tags || []))].sort());
    const rulesPartIdx = computed(() => (st.nd ? st.nd.sections.findIndex(p => p.title.trim().toLowerCase() === t('ssk.new.part.rules').toLowerCase()) : -1));
    // on the right: the skill as it reaches the AI — its SKILL.md, then Trinity's part for the rule sets
    const fileRules = () => (st.mode === 'new' ? (st.nd && st.nd.rules) || [] : st.page === 'skill' && st.id ? skillRules(st.id) : []);
    const fileMods = () => (st.mode !== 'new' && st.page === 'skill' && st.id ? skillMods(st.id) : []);
    async function fileBase() {
      if (st.mode === 'new') return (st.nplan && st.nplan.skillmd) || '';
      if (st.page !== 'skill' || !st.id) return '';
      if (st.file.id !== st.id) { try { st.file.base = (await api.skillOne(st.id)).raw || ''; st.file.id = st.id; } catch { st.file.base = ''; } st.stext = st.file.base; st.sdirty = false; }
      return st.file.base;
    }
    let ftimer = null;
    watch(() => JSON.stringify([st.page, st.mode, st.id, st.nplan && st.nplan.skillmd, fileRules(), fileMods()]), () => {
      clearTimeout(ftimer);
      ftimer = setTimeout(async () => {
        const base = await fileBase();
        if (st.mode === 'new') st.file.base = base;
        const rules = fileRules(), mods = fileMods();
        let u = '';
        if (rules.length || mods.length) { try { u = String((await api.agentUses([], rules, mods)).text || '').replace(/<!--[^>]*-->\n?/g, ''); } catch { /* none */ } }
        st.file.uses = u;
      }, 150);
    }, { immediate: true });
    const showFile = computed(() => (st.mode === 'new' || st.page === 'skill') && !!st.file.base);
    watch(() => st.nplan && st.nplan.skillmd, md => {
      if (st.mode === 'new' && md && !st.ntyping) { st.ntext = md; st.nraw = false; }
    });
    let ttimer = null;
    function onNewText() {
      st.ntyping = true; st.nraw = true;
      clearTimeout(ttimer);
      ttimer = setTimeout(async () => {
        try {
          const { skill: p } = await api.skillParse(st.ntext);
          const idChanged = p.id && p.id !== st.nd.id;
          Object.assign(st.nd, { description: p.description, author: p.author || st.nd.author, sections: p.sections, outputs: (p.outputs || []).map(outOf) });
          if (idChanged) { st.nd.id = p.id; replanNew(); }
        } catch { /* the text stays as typed */ }
      }, 400);
    }
    function toggleNewRule(rid) { const l = st.nd.rules || []; st.nd.rules = l.includes(rid) ? l.filter(x => x !== rid) : [...l, rid]; }
    function toggleRule(id, rid) {
      const d = st.draft.skills[id] = st.draft.skills[id] || {};
      const now = d.rules || [];
      d.rules = now.includes(rid) ? now.filter(x => x !== rid) : [...now, rid];
      if (!d.rules.length) delete d.rules;
      replan();
    }
    function look() { app.homeTab = 'skills'; show('home'); }
    // „‹ Ziel“: the page this one was opened from
    const backName = computed(() => { const p = st.stack[st.stack.length - 1] || 'hub'; return p === 'list' ? t('ssk.list') : t('ssk.card'); });
    async function cancelNew() { if (await leaveOk()) { st.ntouched = false; undo(); } }
    function say(m, bad = false) { st.msg = m; st.bad = bad; }

    // ── edit: output folders ──
    const folderOf = (s, o) => (st.draft.skills[s.id] && st.draft.skills[s.id].outputs && st.draft.skills[s.id].outputs[o.name]) || '';
    const defaultDir = loc => { const l = String(loc || '').replace(/\\/g, '/'); const last = l.split('/').pop(); return /\.[a-z0-9]+$/i.test(last) || last.includes('*') ? l.split('/').slice(0, -1).join('/') : l.replace(/\/+$/, ''); };
    const fileOf = loc => String(loc || '').split('/').pop().replace('YYYY-MM-DD', TODAY);
    function setFolder(s, o, value) {
      const d = st.draft.skills[s.id] = st.draft.skills[s.id] || { outputs: {} };
      d.outputs = d.outputs || {};
      const v = String(value || '').trim().replace(/\\/g, '/').replace(/\/+$/, '');
      if (!v || v === defaultDir(o.location)) delete d.outputs[o.name]; else d.outputs[o.name] = v;
      replan();
    }
    // A row slides in once, when it first appears; rows already shown stay still (one memory per plan).
    let timer = null, shown = new Set(), pshown = new Set();
    const markWith = (rows, prev) => { const next = new Set(); const out = rows.map(x => { const key = x.kind + '|' + x.path + '|' + (x.from || ''); next.add(key); return { ...x, key, fresh: !prev.has(key) }; }); return { out, next }; };
    const mark = rows => { const r = markWith(rows, shown); shown = r.next; return r.out; };
    function replan() {
      clearTimeout(timer);
      timer = setTimeout(async () => {
        let r;
        try { r = await api.skillsPlan(st.draft); } catch (e) { r = { ok: false, error: e.message }; }
        st.plan = r.ok ? { ...r, rows: mark(r.rows) } : { rows: [], error: r.error };
      }, 200);
    }

    // ── for all skills: AI systems, where they read, which skill where as /command ──
    const SYS = ['claude', 'copilot', 'cursor', 'windsurf', 'openclaw'];
    const sysOn = computed(() => (st.pd ? SYS.filter(k => st.pd.systems[k]) : []));
    const placeOf = (id, k) => { const v = st.pd.place[id] && st.pd.place[id][k] !== undefined ? st.pd.place[id][k] : ''; return v || (st.pd.every[id] === false ? '' : 'p'); };
    const everyOn = id => st.pd.every[id] !== false;
    const everyAll = computed(() => { if (!st.pd) return 'false'; const on = st.skills.filter(s => everyOn(s.id)).length; return on === st.skills.length ? 'true' : on ? 'mixed' : 'false'; });
    function toggleSystem(k) { if (k === st.pmeta.primary) return; st.pd.systems[k] = !st.pd.systems[k]; if (!st.pd.systems[st.sys]) st.sys = st.pmeta.primary; replanPlace(); }
    function setDir(lv, i, v) { st.pd.dirs[st.sys][lv][i] = v; replanPlace(); }
    function addDir(lv) { st.pd.dirs[st.sys][lv].push(lv === 'project' ? 'tools/ki/' + st.sys : '~/ki/' + st.sys); replanPlace(); }
    function rmDir(lv, i) { st.pd.dirs[st.sys][lv].splice(i, 1); replanPlace(); }
    function setEvery(id) { if (everyOn(id)) st.pd.every[id] = false; else delete st.pd.every[id]; replanPlace(); }
    function setEveryAll() { const to = everyAll.value !== 'true'; for (const s of st.skills) { if (to) delete st.pd.every[s.id]; else st.pd.every[s.id] = false; } replanPlace(); }
    function setPlace(id, k, v) { (st.pd.place[id] = st.pd.place[id] || {})[k] = v; if (!v) st.pd.every[id] = false; replanPlace(); }
    const foundHere = computed(() => (st.pmeta?.found || []).filter(f => f.system === st.sys));
    let ptimer = null;
    function replanPlace() {
      clearTimeout(ptimer);
      ptimer = setTimeout(async () => {
        let r;
        try { r = await api.skillsPlacePlan(st.pd); } catch (e) { r = { ok: false, error: e.message }; }
        if (!r.ok) { st.pplan = { rows: [], error: r.error }; return; }
        const m = markWith(r.rows, pshown); pshown = m.next;
        st.pplan = { ...r, rows: m.out };
        if (r.found) st.pmeta.found = r.found;
      }, 200);
    }
    const sysSummary = computed(() => sysOn.value.map(k => t('ssk.sysname.' + k)).join(', '));
    const placeSummary = computed(() => (st.pd ? t('ssk.places.sum', { n: sysOn.value.reduce((a, k) => a + st.pd.dirs[k].project.length + st.pd.dirs[k].global.length, 0) }) : ''));
    const cmdSummary = computed(() => (st.pd ? t('ssk.cmd.sum', { n: st.skills.filter(s => everyOn(s.id)).length, of: st.skills.length }) : ''));

    // ── new skill ──
    function startNew() {
      st.mode = 'new'; st.tpl = ''; say('');
      st.nd = { id: '', description: '', author: st.me, sections: blankParts(), outputs: [], basedOn: '', rules: [] };
      shown = new Set(); st.nplan = null;
    }
    function useTemplate(id) {
      st.tpl = id;
      const s = st.skills.find(x => x.id === id);
      if (!s) { st.nd.sections = blankParts(); st.nd.outputs = []; st.nd.basedOn = ''; return replanNew(); }
      st.nd.description = st.nd.description || s.description;
      st.nd.sections = s.sections.map(x => ({ title: x.title, text: x.text, hint: '' }));
      st.nd.outputs = s.outputs.map(outOf);
      st.nd.basedOn = s.provider.link || s.provider.repo || s.id;
      st.nd.rules = [...skillRules(s.id)];   // a copy keeps the rule sets of the original
      replanNew();
    }
    const addPart = () => { st.nd.sections.push({ title: '', text: '', hint: '' }); };
    // a result as the form holds it (format, weight and parts too; the name without „(run log)“)
    const outOf = o => ({ name: String(o.name || '').replace(/s*((run log|state))s*$/i, ''), kind: o.kind || 'file', what: o.what === '–' ? '' : o.what || '', location: o.location || '',
      format: o.format || 'md', weight: o.weight || 'should', template: o.template || '', parts: [...(o.parts || [])] });
    const addOut = () => { st.nd.outputs.push({ name: '', kind: 'hist', what: '', location: 'trinity-memory/skill-output/' + (st.nd.id || 'skill') + '/YYYY-MM-DD_bericht.md' }); replanNew(); };
    let ntimer = null;
    function replanNew() {
      clearTimeout(ntimer);
      ntimer = setTimeout(async () => {
        const d = st.mode === 'catalogue' ? { id: st.look?.id, raw: st.look?.raw, provider: st.look?.provider } : { ...st.nd, id: String(st.nd?.id || '').trim() };
        if (!d.id) { st.nplan = null; return; }
        let r;
        try { r = await api.skillNewPlan(d); } catch (e) { r = { ok: false, error: e.message }; }
        st.nplan = r.ok ? { ...r, rows: mark(r.rows) } : { rows: [], error: r.error };
      }, 200);
    }

    // ── from the catalogue ──
    async function startCatalogue() {
      st.mode = 'catalogue'; st.look = null; st.lookErr = ''; say(''); shown = new Set(); st.nplan = null;
      try { st.cat = await api.skillsCatalogue(); } catch (e) { st.cat = { ok: false, error: e.message, areas: [] }; }
    }
    async function loadCatalogue() {
      st.cat = null;
      try { await api.catalogue({ refresh: true }); } catch { /* shown below */ }
      try { st.cat = await api.skillsCatalogue(); } catch (e) { st.cat = { ok: false, error: e.message, areas: [] }; }
    }
    const catAreas = computed(() => (st.cat?.areas || []).map(a => ({ ...a, skills: a.skills.filter(s => !st.cq || (s.id + ' ' + a.name).toLowerCase().includes(st.cq.toLowerCase())) })).filter(a => a.skills.length));
    async function lookAt(area, id) {
      st.looking = area.id + '|' + id; st.lookErr = ''; st.look = null; st.nplan = null;
      try {
        const r = await api.skillLook(area.id, id);
        if (!r.ok) st.lookErr = r.error; else { st.look = { id, area: area.name, raw: r.raw, provider: r.provider }; replanNew(); }
      } catch (e) { st.lookErr = e.message; } finally { st.looking = ''; }
    }
    const hereLabel = h => (h === 'area' ? t('ssk.cat.here.area') : h === 'own' ? t('ssk.cat.here.own') : h === 'engine' ? t('ssk.cat.here.engine') : '');

    // ── the panel: what saving / creating would change ──
    // in edit mode both plans meet in one panel: output folders, and the settings for all skills
    const panel = computed(() => {
      if (st.mode !== 'edit') return st.nplan || { rows: [] };
      const a = st.plan || { rows: [] }, b = st.pplan || { rows: [] };
      const rowsAll = [...(a.rows || []), ...(b.rows || []).filter(r => !(a.rows || []).some(x => x.path === r.path))];
      const commits = [a.commit, b.commit].filter(Boolean);
      return { rows: rowsAll, error: a.error || b.error, commit: commits.join('" + "') };
    });
    const rows = computed(() => panel.value.rows || []);
    const pending = computed(() => rows.value.filter(r => r.kind !== 'later').length);
    const groupLabel = g => {
      const [k, lv] = String(g).split('|');
      return lv ? t('ssk.grp', { sys: t('ssk.sysname.' + k), level: t('ssk.lvl.' + lv) }) : t('sk.chg.group.' + g);
    };
    const canCreate = computed(() => st.mode !== 'edit' && st.nplan && !st.nplan.error && rows.value.length);
    // paths may break after a slash only (a zero-width space), never inside a name
    const brk = p => String(p).split('/').join('/' + String.fromCharCode(0x200b));

    // commit false = „Nur speichern“: the files are written, nothing is committed
    async function save(commit = true) {
      st.saving = true; say('');
      try {
        if (st.mode === 'edit') {
          let committed = false, staged = false;
          if (st.sdirty && st.page === 'skill') {
            const r = await api.skillText(st.id, st.stext, commit);
            if (!r.ok) return say(t('ssk.text.err.' + (r.error === 'notown' ? 'notown' : 'other')), true);
            st.sdirty = false; st.file.id = ''; committed = committed || r.committed; staged = staged || r.error === 'staged';
            try { st.skills = (await api.skills()).skills; } catch { /* list stays */ }
          }
          if ((st.plan?.rows || []).some(r => r.kind !== 'later')) {
            const r = await api.skillsSave(st.draft, commit);
            if (!r.ok) return say(r.error, true);
            st.skills = r.skills; st.config = r.config; st.draft = clone(r.config); st.plan = null; shown = new Set();
            committed = committed || r.committed; staged = staged || r.error === 'staged';
          }
          if ((st.pplan?.rows || []).length) {
            const r = await api.skillsPlaceSave(st.pd, commit);
            if (!r.ok) return say(r.error, true);
            st.pd = clone(r.draft); st.psaved = clone(r.draft); st.pmeta.found = r.found; st.pplan = null; pshown = new Set();
            committed = committed || r.committed; staged = staged || r.error === 'staged';
            if (r.kept && r.kept.length) return say(t('ssk.kept', { files: r.kept.join(', ') }), true);
          }
          return say(staged ? t('tf.saved.staged') : committed ? t('sk.saved.commit') : t('tf.saved.local'), staged);
        }
        const d = st.mode === 'catalogue' ? { id: st.look.id, raw: st.look.raw, provider: st.look.provider } : st.nraw ? { id: String(st.nd.id).trim(), raw: st.ntext } : { ...st.nd, id: String(st.nd.id).trim() };
        const r = await api.skillNew(d, commit);
        if (!r.ok) return say(r.error, true);
        if (!d.raw && (st.nd.rules || []).length) {
          const cfg = clone(st.config);
          cfg.skills = cfg.skills || {};
          cfg.skills[r.id] = { ...(cfg.skills[r.id] || {}), rules: [...st.nd.rules] };
          const s2 = await api.skillsSave(cfg, commit);
          if (s2.ok) { st.config = s2.config; st.draft = clone(s2.config); }
        }
        st.skills = r.skills; st.id = r.id; app.settingsSkill = r.id; st.mode = 'edit'; st.nplan = null; shown = new Set();
        st.page = 'skill'; st.stack = ['hub', 'list']; st.ntouched = false;
        say(t(d.provider ? 'ssk.taken' : 'ssk.created', { id: r.id }) + (r.committed ? ' ' + t('sk.saved.commit') : commit ? '' : ' ' + t('tf.saved.local')), false);
      } catch (e) { say(e.message, true); } finally { st.saving = false; }
    }
    function undo() {
      if (st.mode === 'edit') { st.stext = st.file.base; st.sdirty = false; st.draft = clone(st.config); st.plan = null; if (st.psaved) st.pd = clone(st.psaved); st.pplan = null; pshown = new Set(); }
      else { st.mode = 'edit'; st.nplan = null; goBack(); }
      shown = new Set(); say('');
    }
    // the shared panel (new skill, catalogue): the planned files, the check's error, the commit line
    const newFiles = computed(() => rows.value.filter(r => r.kind !== 'later').map(r => ({ path: r.path, kind: r.kind })));
    const newErrors = computed(() => (st.mode !== 'edit' && st.nplan && st.nplan.error ? [st.nplan.error] : []));
    const panelOpen = computed(() => st.mode === 'edit' && (pending.value > 0 || st.sdirty || (rows.value.length > 0 && st.page !== 'skill')));
    // a changed form says so (core/leave.js): the draft for all skills, a skill's text, a new skill
    useUnsaved(() => pending.value > 0 || st.sdirty || (st.mode === 'new' && st.ntouched));
    return { init, backName, cancelNew, newFiles, newErrors, panelOpen, kernParts, kernPart, setPart, load, fwd, go, goBack, openSkill, openNew, openCatalogue, listShown, skillRules, toggleRule, skillMods, setMods, ruleName, rulesShown, ruleTags, rulesPartIdx, toggleNewRule, showFile, onNewText,
      st, t, skill, originLabel, pick, look, folderOf, defaultDir, fileOf, setFolder, startNew, useTemplate, addPart, addOut, replanNew,
      startCatalogue, loadCatalogue, catAreas, lookAt, hereLabel, rows, pending, canCreate, panel, brk, save, undo, groupLabel,
      openSettings, SYS, sysOn, placeOf, everyOn, everyAll, toggleSystem, setDir, addDir, rmDir, setEvery, setEveryAll, setPlace, foundHere, replanPlace, sysSummary, placeSummary, cmdSummary };
  },
  template: `
  <StateLine v-if="st.loading" loading framed />
  <div v-else-if="st.error" class="ep-err"><p class="err" role="alert">{{ t('ep.loadfail', { msg: st.error }) }}</p><button class="btn sm" type="button" @click="init">{{ t('ep.reload') }}</button></div>

  <!-- the hub: the box of the puzzle, the folder, then what holds for all skills (panel only once something is changed) -->
  <div v-else-if="st.page === 'hub'" class="ep-stack">
    <p class="p ep-lead">{{ t('ssk.intro') }}</p>
    <div :class="panelOpen ? 'ep-ed' : 'ep-stack'">
      <div class="ep-stack">
        <div class="locks">
          <h4>{{ t('ssk.card') }}</h4>
          <div class="srow"><b>{{ t('ssk.list') }}</b><small>{{ t('ep.rl.count', { n: st.skills.length }) }}</small>
            <span class="ep-ctl"><button class="link" type="button" @click="go('list')">{{ t('ep.open') }} ›</button></span></div>
          <div class="srow"><b>{{ t('ssk.new') }}</b><small>{{ t('ep.rl.sk.new.sub') }}</small>
            <span class="ep-ctl"><button class="btn" type="button" @click="openNew">+ {{ t('ssk.new') }}</button></span></div>
          <div class="srow"><b>{{ t('ssk.cat') }}</b><small>{{ t('ep.rl.sk.cat.sub') }}</small>
            <span class="ep-ctl"><button class="link" type="button" @click="openCatalogue">{{ t('ep.open') }} ›</button></span></div>
        </div>
        <FolderSection kind="skills" @changed="load" />

        <template v-if="st.pd">
          <!-- 1 · which AI systems: switched on and off in Einstellungen › PFC, with the files each AI reads -->
          <div class="locks">
            <h4>{{ t('sk.page.systems') }} <span>{{ sysSummary }}</span></h4>
            <div class="srow"><b>{{ t('ep.rl.sys.skills') }}</b><small>{{ t('ssk.sys.moved') }}</small>
              <span class="ep-ctl"><button class="link" type="button" @click="openSettings('agentfiles')">{{ t('settings.nav.agentfiles') }} ›</button></span></div>
          </div>

          <!-- 2 · where each system reads skills: in the project, on this machine -->
          <div class="locks">
            <h4>{{ t('sk.page.places') }} <span>{{ placeSummary }}</span></h4>
            <p class="hintline ssk-why ep-rl-why">{{ t('ssk.places.why') }}</p>
            <!-- where the skills are kept and edited: no AI system reads these by itself -->
            <div class="q-row ssk-src"><span class="q-l">{{ t('ssk.src') }}</span><small class="hintline">{{ t('ssk.src.hint') }}</small>
              <div v-for="s in st.pmeta.sources" :key="s.path" class="ssk-src-row"><code class="sk-path">{{ s.path }}</code>
                <small class="hintline">{{ (s.origin === 'own' ? t('ssk.src.own') : s.origin === 'area' ? t('ssk.src.area', { area: s.area }) : t('ssk.src.engine')) + ' · ' + t('ssk.src.n', { n: s.n }) }}</small></div></div>
            <div class="q-row"><label class="q-l" for="ssk-sys">{{ t('ssk.places.sys') }}</label>
              <select id="ssk-sys" class="inp" v-model="st.sys"><option v-for="k in sysOn" :key="k" :value="k">{{ t('ssk.sysname.' + k) }}</option></select></div>
            <div class="q-row"><span class="q-l">{{ t('ssk.lvl.project') }}</span><small class="hintline">{{ t(st.pmeta.systems[st.sys].ignored ? 'ssk.lvl.project.ignored' : 'ssk.lvl.project.hint', { sys: t('ssk.sysname.' + st.sys) }) }}</small>
              <div v-for="(d, i) in st.pd.dirs[st.sys].project" :key="'p' + i" class="dirrow">
                <input class="inp mono" :value="d" :disabled="i === 0" :aria-label="t('ssk.lvl.project') + ' ' + (i + 1)" @change="setDir('project', i, $event.target.value)">
                <button v-if="i > 0" class="link" type="button" @click="rmDir('project', i)">{{ t('tf.k.field.remove') }}</button>
              </div>
              <small class="hintline">{{ st.pmeta.systems[st.sys].synced ? t('ssk.synced', { sys: t('ssk.sysname.' + st.sys) }) : t('ssk.reads', { sys: t('ssk.sysname.' + st.sys) }) }}</small>
              <button class="link ep-rl-start" type="button" @click="addDir('project')">+ {{ t('ssk.adddir') }}</button></div>
            <div class="q-row"><span class="q-l">{{ t('ssk.lvl.global') }}</span><small class="hintline">{{ t('ssk.lvl.global.hint', { sys: t('ssk.sysname.' + st.sys) }) }}</small>
              <div v-for="(d, i) in st.pd.dirs[st.sys].global" :key="'g' + i" class="dirrow">
                <input class="inp mono" :value="d" :aria-label="t('ssk.lvl.global') + ' ' + (i + 1)" @change="setDir('global', i, $event.target.value)">
                <button class="link" type="button" @click="rmDir('global', i)">{{ t('tf.k.field.remove') }}</button>
              </div>
              <small v-if="!st.pd.dirs[st.sys].global.length" class="hintline">{{ st.pmeta.systems[st.sys].global ? t('ssk.noglobal.off') : t('ssk.noglobal', { sys: t('ssk.sysname.' + st.sys) }) }}</small>
              <button class="link ep-rl-start" type="button" @click="addDir('global')">+ {{ t('ssk.adddir') }}</button></div>
            <div class="srow"><b>{{ t('ssk.found') }}</b><small>{{ foundHere.length ? t('ssk.found.sum', { n: foundHere.length }) : t('ssk.found.none') }}</small>
              <span v-if="foundHere.length" class="ep-ctl"><button class="link" type="button" :aria-expanded="String(st.showFound)" @click="st.showFound = !st.showFound">{{ st.showFound ? t('ep.rl.found.hide') : t('ep.rl.found.show') }}</button></span></div>
            <template v-if="st.showFound && foundHere.length">
              <div v-for="f in foundHere" :key="f.path" class="sk-li"><span class="dot"></span><span><code>{{ f.id }}</code> <small class="hintline">· {{ t('ssk.lvl.' + f.level) }}</small></span><code class="sk-path">{{ f.path }}</code></div>
              <p class="hintline ep-rl-pad">{{ t('ssk.found.hint') }}</p>
            </template>
          </div>

          <!-- 3 · every skill as /command (the boxes are a draft until „Speichern“: .cb) -->
          <div class="locks">
            <h4>{{ t('sk.page.commands') }} <span>{{ cmdSummary }}</span></h4>
            <p class="hintline ssk-why ep-rl-why">{{ t('ssk.cmd.why') }}</p>
            <div class="q-row"><span class="q-l"><button class="cb" type="button" role="checkbox" :aria-checked="everyAll" :aria-label="t('ssk.cmd.all')" @click="setEveryAll"></button>{{ t('ssk.cmd.all') }}</span></div>
            <div class="ssk-mx-wrap"><table class="ssk-mx">
              <thead><tr><th>{{ t('ssk.cmd.skill') }}</th><th class="c">{{ t('ssk.cmd.every') }}</th><th v-for="k in sysOn" :key="k">{{ t('ssk.sysname.' + k) }}</th></tr></thead>
              <tbody><tr v-for="s in st.skills" :key="s.id">
                <td><code>/{{ s.id }}</code></td>
                <td class="c"><button class="cb" type="button" role="checkbox" :aria-checked="String(everyOn(s.id))" :aria-label="s.id + ' ' + t('ssk.cmd.every')" @click="setEvery(s.id)"></button></td>
                <td v-for="k in sysOn" :key="k">
                  <!-- Claude Code: the project copy always comes with the sync, only "this machine too" is a choice -->
                  <select v-if="st.pmeta.systems[k].synced" class="inp" :value="placeOf(s.id, k).includes('g') ? 'pg' : 'p'" :aria-label="s.id + ' · ' + t('ssk.sysname.' + k)" @change="setPlace(s.id, k, $event.target.value)">
                    <option value="p">{{ t('ssk.where.psync') }}</option>
                    <option v-if="st.pd.dirs[k].global.length" value="pg">{{ t('ssk.where.pg') }}</option>
                  </select>
                  <select v-else class="inp" :value="placeOf(s.id, k)" :aria-label="s.id + ' · ' + t('ssk.sysname.' + k)" @change="setPlace(s.id, k, $event.target.value)">
                    <option value="p">{{ t('ssk.where.p') }}</option>
                    <option v-if="st.pd.dirs[k].global.length" value="g">{{ t('ssk.where.g') }}</option>
                    <option v-if="st.pd.dirs[k].global.length" value="pg">{{ t('ssk.where.pg') }}</option>
                    <option value="">{{ t('ssk.where.none') }}</option>
                  </select>
                </td>
              </tr></tbody>
            </table></div>
            <div class="q-row"><label class="q-l" for="ssk-wish">{{ t('ssk.wish') }}</label>
              <textarea id="ssk-wish" class="inp" rows="3" v-model="st.pd.wish" :placeholder="t('ssk.wish.ph')" @input="replanPlace"></textarea>
              <small class="hintline">{{ t('ssk.wish.hint') }}</small></div>
          </div>
        </template>
        <p class="hintline">{{ t('ep.rl.look') }} <button class="link" type="button" @click="look">{{ t('home.nav.brain') }} › {{ t('home.nav.skills') }} ›</button></p>
      </div>
      <aside v-if="panelOpen" class="sk-chg" :aria-label="t('sk.chg.title')">
        <h5>{{ t('sk.chg.title') }}</h5>
        <p class="p" aria-live="polite">{{ pending ? (pending === 1 ? t('sk.chg.one') : t('sk.chg.count', { n: pending })) : (rows.length ? t('sk.chg.runonly') : t('sk.chg.none')) }}</p>
        <div class="sk-tree">
          <template v-for="(r, i) in rows" :key="r.key">
            <div v-if="i === 0 || rows[i - 1].group !== r.group" class="sk-grp">{{ groupLabel(r.group) }}</div>
            <div class="sk-f" :class="[r.kind, { in: r.fresh }]">
              <span><span v-if="r.from" class="from">{{ brk(r.from) }}</span>{{ brk(r.path) }}</span>
              <span class="tag">{{ t('sk.chg.' + r.kind) }}</span>
            </div>
          </template>
        </div>
        <p v-if="panel.warning" class="hintline">{{ panel.warning }}</p>
        <p v-if="panel.error" class="err" role="alert">{{ panel.error }}</p>
        <code v-if="panel.commit && rows.length" class="sk-commit">git commit -m "{{ panel.commit }}"</code>
        <div class="share-btns ep-rl-btns">
          <button class="btn primary" type="button" :disabled="(!pending && !st.sdirty) || st.saving || !st.git" @click="save(true)">{{ t('share.save.commit') }}</button>
          <button class="btn" type="button" :disabled="(!pending && !st.sdirty) || st.saving" @click="save(false)">{{ t('share.save.only') }}</button>
          <button class="btn" type="button" :disabled="st.saving" @click="undo">{{ t('ds.cancel') }}</button>
        </div>
        <p v-if="st.msg" :class="st.bad ? 'err' : 'note'" :role="st.bad ? 'alert' : 'status'">{{ st.msg }}</p>
      </aside>
    </div>
    <p v-if="st.msg && !panelOpen" :class="st.bad ? 'err' : 'note'" :role="st.bad ? 'alert' : 'status'">{{ st.msg }}</p>
  </div>

  <!-- every skill: Trinity's own skills have their switch as a control of its own in front of the row -->
  <div v-else-if="st.page === 'list'" class="ep-sub">
    <PageHead :title="t('ssk.list')" :hint="t('ep.rl.count', { n: st.skills.length })" :back="t('ssk.card')" @back="goBack" />
    <SearchBar v-model="st.sq" :placeholder="t('sk.list.search')" :add="t('sk.add')" @add="openNew" />
    <div class="ag-list">
      <div v-for="s in listShown" :key="s.id" class="ep-rl-swrow" :class="{ sw1: !!kernPart(s.id) }">
        <button v-if="kernPart(s.id)" class="sw" type="button" role="switch" :aria-checked="String(kernPart(s.id).on)" :aria-label="t('ks.part.sw', { name: s.id })" @click="setPart(kernPart(s.id).key, !kernPart(s.id).on)"></button>
        <button type="button" class="ag-item ai pi-row" @click="openSkill(s.id)"><PuzzleIcon kind="skills" :id="s.id" />
          <span class="ag-nm">{{ s.id }}<span class="ag-tag" :class="{ acc: s.origin !== 'own' && !s.taken }">{{ originLabel(s) }}</span></span>
          <span class="ag-pa">skills/{{ s.id }}/</span>
          <span class="ag-tx">{{ s.description || '–' }}</span>
        </button>
      </div>
      <StateLine v-if="!listShown.length" :text="t('sk.list.none', { q: st.sq })" />
    </div>
  </div>

  <!-- one skill: the same view as Brain › Skills, opened to edit; then where its outputs go -->
  <div v-else-if="st.page === 'skill' && skill" class="ep-sub">
    <BackLink :name="backName" @back="goBack" />
    <div :class="pending || st.sdirty ? 'ep-ed' : 'ep-stack'">
      <div class="ep-stack">
        <SkillsView :key="'sv-' + skill.id" :open-id="skill.id" start-mode="edit" embedded @back="goBack" />
        <div class="locks">
          <h4>{{ t('sk.q.outs') }}</h4>
          <p class="hintline ep-rl-why">{{ t('sk.why.outs') }}</p>
          <div v-if="!skill.outputs.length" class="q-row"><b>{{ t('sk.outs.none') }}</b><span class="hintline">{{ t('sk.outs.none.why') }}</span></div>
          <div v-for="o in skill.outputs" :key="skill.id + o.name" class="q-row ep-rl-out">
            <span class="q-l">{{ o.name }} <small class="hintline">{{ t('sk.kind.' + o.kind) }} · {{ (folderOf(skill, o) || defaultDir(o.location)) + '/' }}</small></span>
            <div class="sk-kv ep-rl-kv">
              <span>{{ t('sk.outs.what') }}</span><span>{{ o.what }}</span>
              <span>{{ t('sk.outs.default') }}</span><code class="sk-path">{{ defaultDir(o.location) }}/</code>
              <span>{{ t('sk.outs.here') }} <span class="sk-local">{{ t('sk.local') }}</span></span>
              <input class="inp mono" :value="folderOf(skill, o)" :placeholder="defaultDir(o.location)" :aria-label="t('sk.outs.here') + ': ' + o.name" @input="setFolder(skill, o, $event.target.value)">
              <span>{{ t('sk.outs.gives') }}</span><code class="sk-res">{{ (folderOf(skill, o) || defaultDir(o.location)) + '/' + fileOf(o.location) }}</code>
            </div>
          </div>
          <p v-if="skill.outputs.length" class="hintline ep-rl-pad">{{ t('sk.outs.hint') }}</p>
        </div>
        <p class="hintline">{{ t('ep.rl.look') }} <button class="link" type="button" @click="look">{{ t('home.nav.brain') }} › {{ t('home.nav.skills') }} ›</button></p>
      </div>
      <aside v-if="pending || st.sdirty" class="sk-chg" :aria-label="t('sk.chg.title')">
        <h5>{{ t('sk.chg.title') }}</h5>
        <p class="p" aria-live="polite">{{ pending === 1 ? t('sk.chg.one') : t('sk.chg.count', { n: pending }) }}</p>
        <div class="sk-tree">
          <template v-for="(r, i) in rows" :key="r.key">
            <div v-if="i === 0 || rows[i - 1].group !== r.group" class="sk-grp">{{ groupLabel(r.group) }}</div>
            <div class="sk-f" :class="[r.kind, { in: r.fresh }]">
              <span><span v-if="r.from" class="from">{{ brk(r.from) }}</span>{{ brk(r.path) }}</span>
              <span class="tag">{{ t('sk.chg.' + r.kind) }}</span>
            </div>
          </template>
        </div>
        <p v-if="panel.error" class="err" role="alert">{{ panel.error }}</p>
        <code v-if="panel.commit && rows.length" class="sk-commit">git commit -m "{{ panel.commit }}"</code>
        <div class="share-btns ep-rl-btns">
          <button class="btn primary" type="button" :disabled="(!pending && !st.sdirty) || st.saving || !st.git" @click="save(true)">{{ t('share.save.commit') }}</button>
          <button class="btn" type="button" :disabled="(!pending && !st.sdirty) || st.saving" @click="save(false)">{{ t('share.save.only') }}</button>
          <button class="btn" type="button" :disabled="st.saving" @click="undo">{{ t('ds.cancel') }}</button>
        </div>
        <p v-if="st.msg" :class="st.bad ? 'err' : 'note'" :role="st.bad ? 'alert' : 'status'">{{ st.msg }}</p>
      </aside>
    </div>
    <p v-if="st.msg && !(pending || st.sdirty)" :class="st.bad ? 'err' : 'note'" :role="st.bad ? 'alert' : 'status'">{{ st.msg }}</p>
  </div>

  <!-- a new skill: „Aus Vorlage“ first, then the skill, its parts, its outputs and the SKILL.md -->
  <div v-else-if="st.mode === 'new' && st.nd" class="ep-sub">
    <PageHead :title="t('ssk.new.title')" :back="backName" @back="goBack" />
    <div class="ep-ed">
      <div class="ep-stack" @input="st.ntouched = true" @change="st.ntouched = true">
        <div class="locks">
          <h4>{{ t('ep.rl.from.h') }}</h4>
          <div class="q-row"><label class="q-l" for="ssk-tpl">{{ t('ssk.new.tpl') }}</label>
            <select id="ssk-tpl" class="inp" :value="st.tpl" @change="useTemplate($event.target.value)">
              <option value="">{{ t('ssk.new.tpl.none') }}</option>
              <option v-for="s in st.skills" :key="s.id" :value="s.id">{{ t('ssk.new.tpl.copy', { id: s.id }) }}</option>
            </select>
            <small class="hintline">{{ t('ssk.new.tpl.hint') }}</small></div>
        </div>
        <div class="locks">
          <h4>{{ t('ep.rl.box.skill') }}</h4>
          <div class="q-row"><label class="q-l" for="ssk-nid">{{ t('ssk.new.name') }}</label>
            <input id="ssk-nid" class="inp mono" v-model="st.nd.id" :placeholder="t('ssk.new.name.ph')" @input="replanNew">
            <small class="hintline">{{ t('ssk.new.name.hint') }}</small></div>
          <div class="q-row"><label class="q-l" for="ssk-nwhen">{{ t('ssk.new.when') }}</label>
            <textarea id="ssk-nwhen" class="inp" rows="2" v-model="st.nd.description" :placeholder="t('ssk.new.when.ph')" @input="replanNew"></textarea>
            <small class="hintline">{{ t('sk.why.general') }}</small></div>
          <div class="q-row"><label class="q-l" for="ssk-nauthor">{{ t('sk.or.author') }}</label>
            <input id="ssk-nauthor" class="inp" v-model="st.nd.author" @input="replanNew">
            <small class="hintline">{{ t('ssk.new.author.hint') }}</small></div>
        </div>
        <div class="locks">
          <h4>{{ t('sk.ov.work') }}</h4>
          <div v-for="(p, i) in st.nd.sections" :key="i" class="q-row">
            <div class="ssk-part-h"><input class="inp" v-model="p.title" :aria-label="t('ssk.new.part.name')" @input="replanNew"><button class="link" type="button" @click="st.nd.sections.splice(i, 1); replanNew()">{{ t('tf.k.field.remove') }}</button></div>
            <textarea class="inp" rows="3" v-model="p.text" :placeholder="p.hint" :aria-label="p.title" @input="replanNew"></textarea>
            <div v-if="i === rulesPartIdx" class="ssk-pick">
              <div class="ssk-pick-h"><b>{{ t('ssk.pick.title') }}</b><small class="hintline">{{ t('ssk.pick.hint') }}</small></div>
              <div v-if="st.nd.rules.length" class="ag-chips">
                <span v-for="id in st.nd.rules" :key="'c' + id" class="ag-tag ssk-chip">{{ ruleName(id) }}<button type="button" class="link" :aria-label="t('rl.drop')" @click="toggleNewRule(id)">✕</button></span>
              </div>
              <div v-if="ruleTags.length" class="ag-chips"><small class="hintline">{{ t('md.tags') }}:</small><button type="button" class="md-chip" :aria-pressed="String(!st.rtag)" @click="st.rtag = ''">{{ t('md.filter.all') }}</button><button v-for="g in ruleTags" :key="g" type="button" class="md-chip" :aria-pressed="String(st.rtag === g)" @click="st.rtag = st.rtag === g ? '' : g">{{ g }}</button></div>
              <input class="inp" v-model="st.rq" type="search" :placeholder="t('ssk.pick.search')" :aria-label="t('ssk.pick.search')">
              <div class="ag-checks scroll">
                <div v-for="r in rulesShown" :key="r.id" class="ag-check ep-rl-check"><button class="cb" type="button" role="checkbox" :aria-checked="String(st.nd.rules.includes(r.id))" :aria-label="r.name" @click="toggleNewRule(r.id)"></button><span><b>{{ r.name }}</b><small>{{ (r.applies.length ? r.applies.join(', ') : t('rl.everywhere')) + ((r.tags || []).length ? ' · ' + r.tags.join(', ') : '') + (r.description ? ' · ' + r.description : '') }}</small></span></div>
                <p v-if="!rulesShown.length" class="hintline">{{ st.rulesList.length ? t('rl.none') : t('ag.cap.rulesNone') }}</p>
              </div>
            </div>
          </div>
          <div v-if="rulesPartIdx < 0" class="q-row"><div class="ssk-pick">
              <div class="ssk-pick-h"><b>{{ t('ssk.pick.title') }}</b><small class="hintline">{{ t('ssk.pick.hint') }}</small></div>
              <div v-if="st.nd.rules.length" class="ag-chips">
                <span v-for="id in st.nd.rules" :key="'c' + id" class="ag-tag ssk-chip">{{ ruleName(id) }}<button type="button" class="link" :aria-label="t('rl.drop')" @click="toggleNewRule(id)">✕</button></span>
              </div>
              <div v-if="ruleTags.length" class="ag-chips"><small class="hintline">{{ t('md.tags') }}:</small><button type="button" class="md-chip" :aria-pressed="String(!st.rtag)" @click="st.rtag = ''">{{ t('md.filter.all') }}</button><button v-for="g in ruleTags" :key="g" type="button" class="md-chip" :aria-pressed="String(st.rtag === g)" @click="st.rtag = st.rtag === g ? '' : g">{{ g }}</button></div>
              <input class="inp" v-model="st.rq" type="search" :placeholder="t('ssk.pick.search')" :aria-label="t('ssk.pick.search')">
              <div class="ag-checks scroll">
                <div v-for="r in rulesShown" :key="r.id" class="ag-check ep-rl-check"><button class="cb" type="button" role="checkbox" :aria-checked="String(st.nd.rules.includes(r.id))" :aria-label="r.name" @click="toggleNewRule(r.id)"></button><span><b>{{ r.name }}</b><small>{{ (r.applies.length ? r.applies.join(', ') : t('rl.everywhere')) + ((r.tags || []).length ? ' · ' + r.tags.join(', ') : '') + (r.description ? ' · ' + r.description : '') }}</small></span></div>
                <p v-if="!rulesShown.length" class="hintline">{{ st.rulesList.length ? t('rl.none') : t('ag.cap.rulesNone') }}</p>
              </div>
            </div></div>
          <div class="q-row"><button class="link ep-rl-start" type="button" @click="addPart">+ {{ t('ssk.new.part.add') }}</button></div>
        </div>
        <div class="locks">
          <h4>{{ t('sk.ov.outs') }}</h4>
          <p class="hintline ep-rl-why">{{ t('ssk.new.outs.hint') }}</p>
          <OutputEdit :list="st.nd.outputs" :skill-id="st.nd.id" @change="replanNew" />
        </div>
        <div class="locks">
          <h4>{{ t('ssk.text.title') }} <span>{{ t('ssk.text.hint') }}</span></h4>
          <div class="q-row ag-prompt">
            <textarea id="ssk-ntext" v-model="st.ntext" class="ag-body" rows="18" spellcheck="false" :aria-label="t('ssk.text.title')" :placeholder="t('ssk.text.ph')" @input="onNewText" @blur="st.ntyping = false"></textarea>
            <pre v-if="st.file.uses" class="ag-uses"><small>{{ t('ssk.file.uses') }}</small>{{ st.file.uses }}</pre>
          </div>
        </div>
      </div>
      <ChangePanel :files="newFiles" :errors="newErrors" :input="st.nd" :dirty="!!canCreate" :saving="st.saving" :commit="st.git" only @save="save(true)" @save-only="save(false)" @cancel="cancelNew">
        <p v-if="!rows.length" class="hintline">{{ t('ssk.chg.fill') }}</p>
        <code v-if="panel.commit && rows.length" class="sk-commit">git commit -m "{{ panel.commit }}"</code>
        <p v-if="st.msg" :class="st.bad ? 'err' : 'note'" :role="st.bad ? 'alert' : 'status'">{{ st.msg }}</p>
      </ChangePanel>
    </div>
  </div>

  <!-- from the company catalogue -->
  <div v-else-if="st.mode === 'catalogue'" class="ep-sub">
    <PageHead :title="t('ssk.cat.title')" :text="t('ssk.cat.why')" :back="backName" @back="goBack" />
    <div class="ep-ed">
      <div class="ep-stack">
        <div class="locks">
          <h4>{{ t('ssk.cat.title') }}</h4>
          <StateLine v-if="!st.cat" loading />
          <div v-else-if="!st.cat.ok" class="q-row"><span class="hintline">{{ t('ssk.cat.none') }}</span><button class="btn ep-rl-start" type="button" @click="loadCatalogue">{{ t('ssk.cat.load') }}</button></div>
          <template v-else>
            <div class="q-row"><SearchBar v-model="st.cq" :placeholder="t('sk.list.search')" /></div>
            <template v-for="a in catAreas" :key="a.id">
              <div class="ssk-area"><b>{{ a.name }}</b><small>{{ a.description }} · {{ a.version }}</small></div>
              <div v-for="s in a.skills" :key="a.id + s.id" class="srow">
                <b>{{ s.id }}<span v-if="s.here" class="ag-tag">{{ hereLabel(s.here) }}</span></b>
                <span class="ep-ctl"><button class="link" type="button" :disabled="!!st.looking" @click="lookAt(a, s.id)">{{ st.looking === a.id + '|' + s.id ? t('ssk.cat.looking') : t('ssk.cat.look') + ' ›' }}</button></span>
              </div>
            </template>
            <StateLine v-if="!catAreas.length" :text="t('sk.list.none', { q: st.cq })" />
          </template>
        </div>
        <p v-if="st.lookErr" class="err" role="alert">{{ st.lookErr }}</p>
        <div v-if="st.look" class="locks">
          <h4>{{ st.look.id }} · {{ st.look.area }}</h4>
          <div class="sk-kv sk-kv-top">
            <span>{{ t('sk.or.provider') }}</span><code class="sk-path">{{ st.look.provider.repo }}</code>
            <span>{{ t('sk.or.path') }}</span><code class="sk-path">{{ st.look.provider.path }}</code>
            <span>{{ t('sk.or.ref') }}</span><span>{{ st.look.provider.ref }}</span>
          </div>
          <p class="hintline ep-rl-pad">{{ t('ssk.cat.keep') }}</p>
          <pre class="tf-pre sk-raw">{{ st.look.raw }}</pre>
        </div>
      </div>
      <ChangePanel :files="newFiles" :errors="newErrors" :input="st.look || {}" :dirty="!!canCreate" :saving="st.saving" :commit="st.git" :label="t('ssk.cat.go')" @save="save(true)" @cancel="cancelNew">
        <code v-if="panel.commit && rows.length" class="sk-commit">git commit -m "{{ panel.commit }}"</code>
        <p v-if="st.msg" :class="st.bad ? 'err' : 'note'" :role="st.bad ? 'alert' : 'status'">{{ st.msg }}</p>
      </ChangePanel>
    </div>
  </div>
  <StateLine v-else loading framed />`,
};
