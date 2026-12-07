import { reactive, computed, watch, nextTick, onMounted, onBeforeUnmount } from 'vue';
import { t, tw } from '../core/i18n.js';
import { api } from '../core/api.js';
import { onLive } from '../core/live.js';
import { mdToHtml } from '../core/tasks.js';
import FieldGroups from './FieldGroups.js';
import { app } from '../core/store.js';
import PageHead from './PageHead.js';
import BackLink from './BackLink.js';
import ChangePanel from './ChangePanel.js';
import StateLine from './StateLine.js';
import { useUnsaved, leaveOk } from '../core/leave.js';
import { platform, platformOn, projectCoverUrl } from '../core/platform.js';
import { tone as peopleTone } from '../core/people.js';

/**
 * Memory › Projekt (engine/lib/project-docs.js): the documents that explain the project.
 * On top the project description at a glance (the first group of its template, "Pitch" by
 * default), below the other documents — architecture, the README, anything one adds. "Seite
 * anpassen" sets the order, whether the AI reads a document, and takes one off the tab.
 *
 * A document with a template opens like a module: it reads like a document, "Bearbeiten" turns
 * it into fields, own fields, and the whole file — fields and text follow each other. A plain
 * file is shown as it is, its raw text can be edited, and it can become a document with a template.
 *
 * Below the documents „Verknüpfte Projekte“ (engine/lib/linked-projects.js, design verknuepfen-entdecken part 1): one pastes
 * the text of internal › Projekt › „Für deine KI“, Trinity shows what it found and, like everywhere, the files a save
 * changes (ChangePanel); the AI then knows the project and reads it over Trinity's MCP. The cards look like the projects
 * of the internal and take name, sentence and picture from there when it can be reached.
 */

const clone = x => JSON.parse(JSON.stringify(x));
const has = v => (Array.isArray(v) ? v.length > 0 : v !== undefined && v !== null && String(v).trim() !== '');
const slug = s => s.toLowerCase().replace(/ä/g, 'ae').replace(/ö/g, 'oe').replace(/ü/g, 'ue').replace(/ß/g, 'ss')
  .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'dokument';

import SegButton from './SegButton.js';
import DeleteAsk from './DeleteAsk.js';
import { useDelete, askFor, runDelete } from '../core/delete.js';
import SearchBar from './SearchBar.js';
import GraphMap from './GraphMap.js';
export default {
  components: { SegButton, DeleteAsk, FieldGroups, PageHead, BackLink, ChangePanel, StateLine, SearchBar, GraphMap },
  setup() {
    const st = reactive({ loading: true, error: '', docs: [], candidates: [], templates: [], dir: '', page: 'list', msg: '', bad: false,
      arrange: null, offTab: [], links: null, ll: null, lm: 'view', lo: null, lraw: null, fd: null, fv: null, found: null, sugOpen: false, candInfo: {}, hostPrefix: '', cur: null, data: null, text: '', baseText: '', editing: false, typing: false, quiet: false, saving: false, open: {},
      raw: null, pathDraft: null, convertTpl: '', showRaw: false, showHist: false, copied: '', aiSaved: false, config: '', instr: [],
      nw: { path: '', name: '', ai: true, named: false, text: '', base: '', exists: false, onTab: '', mode: 'raw', checked: '' } });

    async function load() {
      try { const r = await api.projectDocs(); Object.assign(st, { docs: r.docs, candidates: r.candidates || [], candInfo: r.candidateInfo || {}, hostPrefix: r.hostPrefix || '', templates: r.templates, dir: r.dir, config: r.config || '', instr: r.instructions || [], linked: r.linked || [], error: '' }); loadInfo(); }
      catch (e) { st.error = e.message; } finally { st.loading = false; }
      api.llms().then(r => { st.ll = r; }).catch(() => { st.ll = null; });
    }
    onMounted(load);
    onLive(() => { if (st.page === 'list' && !st.arrange) load(); });   // never pull away what someone is arranging or typing
    const say = (m, bad = false) => { st.msg = m; st.bad = bad; };

    // ── Verknüpfte Projekte ──
    st.linked = [];
    const lp = reactive({ text: '', found: null, none: false, remove: '', info: {}, saving: false });
    let infoAsked = false;
    /** Name, sentence and picture of the linked projects, from the internal (once, when it is there). */
    async function loadInfo(force = false) {
      if ((infoAsked && !force) || !platformOn()) return;
      infoAsked = true;
      try { const r = await api.platformProjects(); lp.info = Object.fromEntries((r.projects || []).filter(x => !x.local).map(x => [x.id, x])); } catch { /* shown without */ }
    }
    const cardOf = l => { const x = lp.info[l.id]; return { id: l.id, name: (x && x.name) || l.name || l.id, sentence: x ? x.sentence || '' : '', cover: x && x.cover ? x.cover : null, known: !!x }; };
    const lpCards = computed(() => st.linked.map(cardOf));
    const lpFound = computed(() => (lp.found ? cardOf(lp.found) : null));
    const lpAlready = computed(() => !!lp.found && st.linked.some(x => x.id === lp.found.id));
    const lpDraft = computed(() => !st.arrange && ((!!lp.found && !lpAlready.value) || !!lp.remove));
    const lpFiles = computed(() => (lpDraft.value ? [st.config, ...st.instr].filter(Boolean) : []));
    const lpName = computed(() => (lp.remove ? (cardOf(st.linked.find(x => x.id === lp.remove) || { id: lp.remove })).name : lpFound.value ? lpFound.value.name : ''));
    let parseSeq = 0;
    async function lpParse() {
      const text = lp.text, n = ++parseSeq;
      if (!text.trim()) { lp.found = null; lp.none = false; return; }
      const r = await api.projectLinkedParse(text).catch(() => ({ project: null }));
      if (n !== parseSeq) return;
      lp.found = r.project || null; lp.none = !r.project;
      if (lp.found) { lp.remove = ''; loadInfo(); }
    }
    function lpUnlink(id) { lp.remove = id; lp.text = ''; lp.found = null; lp.none = false; say(''); }
    function lpCancel() { lp.remove = ''; lp.text = ''; lp.found = null; lp.none = false; }
    async function lpSave(commit = true) {
      if (!lpDraft.value || lp.saving) return;
      lp.saving = true;
      try {
        const name = lpName.value;
        const r = lp.remove ? await api.projectLinkedRemove(lp.remove, commit) : await api.projectLinkedAdd({ text: lp.text, name, commit });
        if (!r.ok) { say(r.error === 'many' ? t('lp.err.many') : t('pd.err.other'), true); return; }
        st.linked = r.linked;
        say((lp.remove ? t('lp.removed', { name }) : t('lp.added', { name })) + done(r));
        lpCancel();
      } finally { lp.saving = false; }
    }
    /** „Im internal öffnen“: the project's page there. */
    function lpOpen(id) { Object.assign(platform, { tab: 'projects', project: id, item: '', from: null }); app.screen = 'platform'; }
    const done = r => (r.error === 'staged' ? ' ' + t('ag.notCommitted') : '');

    // ── the tab ──
    const desc = computed(() => st.docs.find(d => d.id === 'description') || null);
    const others = computed(() => st.docs.filter(d => d.id !== 'description'));
    const tplName = id => (st.templates.find(x => x.id === id) || { name: id }).name;
    function startArrange() { st.arrange = st.docs.map(d => ({ id: d.id, name: d.name, path: d.path, ai: d.ai })); st.offTab = []; say(''); }
    // „vom Tab nehmen“ keeps the row below until „Fertig“: one click brings it back (design projekt-dokumente.html B)
    function takeOff(i) { st.offTab.push({ ...st.arrange.splice(i, 1)[0], at: i }); }
    function putBack(j) { const { at, ...d } = st.offTab.splice(j, 1)[0]; st.arrange.splice(Math.min(at, st.arrange.length), 0, d); }
    // „+ Dokument hinzufügen“ in Seite anpassen opens „Neues Dokument“; a change not saved yet asks first
    async function addFromArrange() { if (arrangeDirty.value && !(await leaveOk())) return; st.arrange = null; st.offTab = []; openNew(); }
    function move(i, j) { const a = st.arrange; if (i < 1 || j < 1 || j >= a.length) return; [a[i], a[j]] = [a[j], a[i]]; }
    const arrangeDirty = computed(() => !!st.arrange && JSON.stringify(st.arrange.map(d => [d.id, d.ai])) !== JSON.stringify(st.docs.map(d => [d.id, d.ai])));
    // what „Fertig“ writes (design standard D.3): the tab's list, and the AI's instructions when „KI liest“ changes
    const arrangeFiles = computed(() => {
      if (!arrangeDirty.value) return [];
      const aiChanged = st.arrange.some(d => (st.docs.find(x => x.id === d.id) || {}).ai !== d.ai) || st.docs.some(d => d.ai && !st.arrange.some(x => x.id === d.id));
      return [{ path: st.config || (st.dir + '/config.json'), kind: 'mod' }, ...(aiChanged ? st.instr.map(p => ({ path: p, kind: 'mod' })) : [])];
    });
    // „Fertig“ ends arranging as before: with changes it saves them (with a commit), without it just closes
    async function endArrange(commit = true) {
      if (arrangeDirty.value) {
        st.saving = true;
        try {
          const r = await api.projectDocsArrange(st.arrange, commit);
          if (!r.ok) { say(t('pd.err.other'), true); return; }
          st.docs = r.docs; say(t('pd.arranged') + done(r));
        } finally { st.saving = false; }
      }
      st.arrange = null; st.offTab = [];
    }
    function cancelArrange() { st.arrange = null; st.offTab = []; say(''); }

    // a box: the glance without its first field (that one stands on top)
    const glanceRest = d => (d.glance || []).slice(d.id === 'description' ? 1 : 0).filter(x => x.value);
    async function copy(text) { try { await navigator.clipboard.writeText(text); st.copied = text; } catch { st.copied = ''; } }

    // ── one document ──
    function go(page) { st.page = page; st.editing = false; st.raw = null; st.pathDraft = null; st.showRaw = false; st.showHist = false; st.aiSaved = false; say(''); }
    async function back() { go('list'); st.cur = null; st.data = null; await load(); }
    // ── delete: only off the page, or with its file; the Projektbeschreibung stays ──
    const del = useDelete();
    const askDelete = () => askFor(del, null);
    const delName = () => (st.data && st.data.name) || st.cur.name;
    const delText = computed(() => (!st.cur ? '' : st.cur.exists ? t('del.pd.ask', { name: delName(), file: seen(st.cur.path) }) : t('del.pd.ask.nofile', { name: delName() })));
    const doRemove = file => runDelete(del, () => api.projectDocRemove(st.cur.id, file), async () => { const name = delName(); await back(); say(t(file ? 'del.done' : 'del.done.entry', { name })); });
    const tplOf = id => st.templates.find(x => x.id === id) || st.templates.find(x => x.standard) || st.templates[0];
    async function show(id) {
      const d = await api.projectDoc(id);
      st.quiet = true;
      st.cur = d;
      st.data = d.data ? { ...clone(d.data), local: clone(d.data.local || []) } : null;
      st.text = d.raw; st.baseText = d.draft ? '' : d.raw;
      await nextTick(); st.quiet = false;
      st.links = null;
      api.projectDocLinks(d.path).then(r => { if (st.cur && st.cur.path === d.path) st.links = r; }).catch(() => {});
    }
    async function open(id) { go('doc'); try { await show(id); } catch { say(t('pd.err.missing'), true); go('list'); } }
    const tpl = computed(() => (st.data ? tplOf(st.data.template) : null));
    const groups = computed(() => {
      if (!tpl.value || !st.data) return [];
      const ids = new Set(tpl.value.groups.flatMap(g => g.fields.map(f => f.id)));
      const own = (st.data.local || []).filter(f => !ids.has(f.id));
      return [...tpl.value.groups.map((g, i) => ({ key: 'g' + i, name: g.name, fields: g.fields })),
        ...(own.length ? [{ key: 'local', name: t('md.local'), fields: own, local: true }] : [])];
    });
    function startEdit(key) { st.editing = true; if (key) st.open[key] = true; }
    // another template: values of fields it lacks stay, as fields only this document has
    function setTemplate(id) {
      const before = groups.value.flatMap(g => g.fields);
      const next = tplOf(id);
      const ids = new Set(next.groups.flatMap(g => g.fields.map(f => f.id)));
      const keep = before.filter(f => !ids.has(f.id) && has(st.data.values[f.id]) && !st.data.local.some(x => x.id === f.id));
      st.data.local = [...st.data.local.filter(f => !ids.has(f.id)), ...keep.map(clone)];
      st.data.template = next.id;
    }
    // a new value of a choice field: chosen here, and kept in the template
    async function addChoice(f, local, v) {
      if (!f.values.includes(v)) {
        f.values.push(v);
        if (!local) {
          const r = await api.docTemplateSave(tpl.value, tpl.value.builtIn ? null : tpl.value.id);
          if (r.ok) { st.templates = st.templates.map(x => (x.id === r.template.id ? r.template : x)); say(t('md.value.saved', { v, tpl: tpl.value.name })); }
        }
      }
      st.data.values[f.id] = v;
    }

    // fields ↔ text
    const dirty = computed(() => !!st.cur && (st.text !== st.baseText));
    let rtimer = null;
    watch(() => st.data && JSON.stringify(st.data), (v, old) => {
      if (!v || !old || st.quiet || st.typing) return;
      clearTimeout(rtimer);
      rtimer = setTimeout(async () => { try { const r = await api.projectDocRender(st.data); if (!st.typing) st.text = r.raw; } catch { /* keep */ } }, 200);
    });
    let ptimer = null;
    function onText() {
      st.typing = true;
      clearTimeout(ptimer);
      ptimer = setTimeout(async () => { try { const { data } = await api.projectDocParse(st.text); st.data = { ...data, local: data.local || [] }; } catch { /* the text stays as typed */ } }, 400);
    }
    function textDone() { setTimeout(() => { st.typing = false; }, 450); }
    async function save(text = st.text, commit = true) {
      st.saving = true; say('');
      try {
        const r = await api.projectDocSave(st.cur.id, text, commit);
        if (!r.ok) { say(t('pd.err.other'), true); return; }
        await show(st.cur.id);
        st.editing = false; st.raw = null;
        say(commit ? t('pd.saved') + done(r) : t('tf.saved.local'));
      } finally { st.saving = false; }
    }
    async function undo() { await show(st.cur.id); }
    // Lesen · Bearbeiten (Roh bearbeiten for a plain file): leaving the editor with changes asks first (core/leave.js)
    const rawDirty = computed(() => st.raw !== null && !!st.cur && st.raw !== st.cur.raw);
    const editDirty = computed(() => (st.editing && dirty.value) || rawDirty.value);
    async function setMode(edit) {
      const on = st.data ? st.editing : st.raw !== null;
      if (edit === on) return;
      if (!edit) {
        if (editDirty.value && !(await leaveOk())) return;
        if (st.data) { if (dirty.value) await undo(); st.editing = false; } else st.raw = null;
        return;
      }
      st.pathDraft = null;
      if (st.data) st.editing = true; else st.raw = st.cur.raw;
    }
    async function cancelEdit() { if (st.data) { await undo(); st.editing = false; } else st.raw = null; say(''); }
    const docFiles = computed(() => (st.cur && editDirty.value ? [{ path: st.cur.path, kind: st.cur.exists ? 'mod' : 'add' }] : []));
    const commitLine = computed(() => (st.cur ? 'trinity: ' + tw('cm.pd.changed', { name: st.cur.name }) : ''));

    // a plain file: raw text, another path, "KI liest", a template
    async function savePath() {
      const r = await api.projectDocPath(st.cur.id, st.pathDraft);
      if (!r.ok) { say(t('pd.err.' + (['outside', 'type', 'exists'].includes(r.error) ? r.error : 'other')), true); return; }
      st.pathDraft = null; await show(st.cur.id); say(t('pd.path.saved', { path: seen(r.doc.path) }) + done(r));
    }
    async function setAi(on) {
      const r = await api.projectDocsArrange(st.docs.map(d => ({ id: d.id, ai: d.id === st.cur.id ? on : d.ai })));
      if (r.ok) { st.docs = r.docs; st.cur.ai = on; st.aiSaved = true; say(t(on ? 'pd.ai.on' : 'pd.ai.off') + done(r)); setTimeout(() => { st.aiSaved = false; }, 2400); }
      else say(t('pd.err.other'), true);
    }
    async function convert() {
      const r = await api.projectDocConvert(st.cur.id, st.convertTpl || (tplOf('') || {}).id);
      if (!r.ok) { say(t('pd.err.other'), true); return; }
      await show(st.cur.id); st.convertTpl = ''; say(t('pd.converted', { tpl: tplName(r.doc.template) }) + done(r));
    }

    // ── a new document on the tab ──
    // ── a new document on the tab (one path with search, one page block: Ansicht · Roh) ──
    // The path is typed as one sees it in the repository; there is a file there → it is linked and its text shows,
    // there is none → it is written with what the block holds.
    function openNew() {
      st.found = null; st.sugOpen = false;
      st.nw = { path: '', name: '', ai: true, named: false, text: '', base: '', exists: false, onTab: '', mode: 'raw', checked: '' };
      go('new');
    }
    // a path as one sees it in the repository: from the start folder, never „../“ (Trinity may sit in its own folder)
    const seen = p => { p = String(p || ''); return p.startsWith('../') ? p.slice(3) : st.hostPrefix + p; };
    // … and back to what the engine reads (from Trinity's folder); no ending means Markdown
    const rootPath = p => {
      p = String(p || '').trim().replace(/^\.?\/+/, '');
      if (!p) return '';
      if (!/\.(md|markdown|txt)$/i.test(p) && !p.endsWith('/')) p += '.md';
      const pre = st.hostPrefix;
      return !pre ? p : p.startsWith(pre) ? p.slice(pre.length) : '../' + p;
    };
    const infoOf = p => (st.found && st.found.info && st.found.info[p]) || st.candInfo[p] || { title: String(p).split('/').pop(), where: '', name: String(p).split('/').pop() };
    // the list under the field: while typing every text file that fits (engine findFiles), before that the suggestions
    const sugg = computed(() => (st.nw.path.trim() ? (st.found ? st.found.files : []) : st.candidates).slice(0, 12));
    function pick(p) { st.nw.path = seen(p); st.sugOpen = false; }
    let findTimer = null, peekTimer = null;
    watch(() => st.nw.path, q => {
      if (st.page !== 'new') return;
      clearTimeout(findTimer); clearTimeout(peekTimer);
      if (!q.trim()) { st.found = null; st.nw.exists = false; st.nw.onTab = ''; if (st.nw.text === st.nw.base) { st.nw.text = ''; st.nw.base = ''; } return; }
      findTimer = setTimeout(async () => { try { const r = await api.projectDocsFind(q); if (st.nw.path === q) st.found = r; } catch { st.found = { files: [], info: {} }; } }, 200);
      peekTimer = setTimeout(async () => {
        let r; try { r = await api.projectDocsPeek(rootPath(q)); } catch { return; }
        if (st.nw.path !== q || !r.ok) return;
        const untouched = st.nw.text === st.nw.base;
        st.nw.exists = r.exists; st.nw.onTab = r.onTab || ''; st.nw.checked = q;
        if (untouched) { st.nw.text = r.exists ? r.text : ''; st.nw.base = st.nw.text; st.nw.mode = r.exists ? 'view' : 'raw'; }
        if (!st.nw.named) st.nw.name = r.title || nameFromPath(q);
      }, 260);
    });
    const nameFromPath = p => { const b = String(p || '').split('/').pop().replace(/\.(md|markdown|txt)$/i, ''); return b ? b.charAt(0).toUpperCase() + b.slice(1).replace(/[-_]+/g, ' ') : ''; };
    const addPath = computed(() => rootPath(st.nw.path));
    const newDirty = computed(() => st.page === 'new' && (!!st.nw.path.trim() || !!st.nw.name.trim() || st.nw.text !== st.nw.base));
    // what „Speichern“ writes: the file (new or changed), the tab's list, the AI's instructions when it reads it
    const newFiles = computed(() => [
      ...(addPath.value && (!st.nw.exists || st.nw.text !== st.nw.base) ? [{ path: seen(addPath.value), kind: st.nw.exists ? 'mod' : 'add' }] : []),
      { path: st.config || (st.dir + '/config.json'), kind: 'mod' }, ...(st.nw.ai ? st.instr.map(p => ({ path: p, kind: 'mod' })) : [])]);
    const canAdd = computed(() => !!st.nw.name.trim() && !!addPath.value && st.nw.checked === st.nw.path && !st.nw.onTab);
    async function add(commit = true) {
      if (!canAdd.value) return;
      const changed = !st.nw.exists || st.nw.text !== st.nw.base;
      const body = { kind: st.nw.exists ? 'link' : 'new', name: st.nw.name, ai: st.nw.ai, path: addPath.value, ...(changed ? { text: st.nw.text || `# ${st.nw.name.trim()}\n` } : {}), commit };
      st.saving = true;
      let r;
      try { r = await api.projectDocAdd(body); } finally { st.saving = false; }
      if (!r.ok) { say(t('pd.err.' + (['outside', 'type', 'exists', 'missing', 'taken', 'name'].includes(r.error) ? r.error : 'other')), true); return; }
      await load(); await open(r.id); say(t('pd.added') + done(r));
    }
    // ── Ordner-Übersicht (design entwicklung/design/ordner-uebersicht.html; engine lib/doc-folder.js) ──
    // every text file of one folder: search, filter, sort, select; „Löschen …“ asks and names the links that break,
    // then ten seconds „Rückgängig“ (a new commit that brings the files back). Only files are deleted, never a folder.
    const fresh = dir => ({ dir, data: null, sel: [], q: '', filter: 'all', sort: 'name', ask: false, broken: [], undo: null, err: '', busy: false, newOpen: false, nf: { file: '', title: '', template: '', tab: false }, from: '' });
    let undoTimer = null;
    async function openFolder(dir, from = '') {
      if (st.fd && st.fd.undo) clearUndo();
      st.fd = { ...fresh(dir), from: from || (st.fd && st.fd.from) || (st.cur ? st.cur.name : '') };
      st.page = 'folder'; say('');
      await loadFolder();
    }
    async function loadFolder() {
      try { const r = await api.projectFolder(st.fd.dir); if (!r.ok) { st.fd.err = t('pf.err.missing'); return; } st.fd.data = r; st.fd.dir = r.dir; } catch (e) { st.fd.err = e.message; }
    }
    const fdFiles = computed(() => {
      const f = st.fd && st.fd.data; if (!f) return [];
      const q = st.fd.q.trim().toLowerCase();
      let l = f.files.filter(x => !q || (x.name + ' ' + x.title + ' ' + x.sentence).toLowerCase().includes(q));
      if (st.fd.filter === 'tab') l = l.filter(x => x.tab);
      if (st.fd.filter === 'norefs') l = l.filter(x => !x.refs);
      const by = { name: (a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }), when: (a, b) => b.when - a.when, refs: (a, b) => b.refs - a.refs };
      return [...l].sort(by[st.fd.sort] || by.name);
    });
    const fdCount = k => { const f = st.fd && st.fd.data; if (!f) return 0; return k === 'tab' ? f.files.filter(x => x.tab).length : k === 'norefs' ? f.files.filter(x => !x.refs).length : f.files.length; };
    const isSel = p => st.fd.sel.includes(p);
    const flipSel = p => { st.fd.sel = isSel(p) ? st.fd.sel.filter(x => x !== p) : [...st.fd.sel, p]; st.fd.ask = false; };
    const whenText = s => { if (!s) return ''; const d = new Date(s * 1000), days = Math.floor((Date.now() - d) / 864e5); return days < 1 ? t('pf.when.today') : days < 2 ? t('pf.when.yesterday') : days < 8 ? t('pf.when.days', { n: days }) : d.toLocaleDateString(undefined, { day: '2-digit', month: '2-digit', year: d.getFullYear() === new Date().getFullYear() ? undefined : 'numeric' }); };
    const isDescription = p => { const d = st.docs.find(x => x.id === 'description'); return !!d && d.path === p; };
    async function askFolderDelete() {
      st.fd.err = '';
      try { st.fd.broken = (await api.projectDocsBreaking(st.fd.sel)).broken || []; } catch { st.fd.broken = []; }
      st.fd.ask = true;
    }
    function clearUndo() { clearInterval(undoTimer); undoTimer = null; if (st.fd) st.fd.undo = null; }
    async function folderDelete() {
      st.fd.busy = true; st.fd.err = '';
      try {
        const r = await api.projectFolderDelete(st.fd.dir, st.fd.sel);
        if (!r.ok) { st.fd.err = t('pf.err.' + (['required', 'none'].includes(r.error) ? r.error : 'other')); return; }
        if (r.error) st.fd.err = t('pf.err.commit', { why: r.error });
        st.fd.ask = false; st.fd.sel = [];
        clearUndo();
        if (r.commit) {
          st.fd.undo = { commit: r.commit, n: r.files.length, left: 10 };
          undoTimer = setInterval(() => { if (!st.fd || !st.fd.undo) return clearUndo(); if (--st.fd.undo.left <= 0) clearUndo(); }, 1000);
        }
        await loadFolder(); load();
      } catch (e) { st.fd.err = e.message; } finally { st.fd.busy = false; }
    }
    async function folderUndo() {
      const u = st.fd.undo; if (!u) return;
      clearUndo(); st.fd.busy = true;
      try { const r = await api.projectFolderUndo(u.commit); if (!r.ok) st.fd.err = t('pf.err.undo'); await loadFolder(); load(); } finally { st.fd.busy = false; }
    }
    async function folderToTab() {
      st.fd.busy = true;
      try { const r = await api.projectFolderTab(st.fd.sel); if (!r.ok) st.fd.err = t('pf.err.' + (r.error === 'none' ? 'onTab' : 'other')); else { st.fd.sel = []; await load(); await loadFolder(); } } finally { st.fd.busy = false; }
    }
    // „+ Datei“: a folder with numbered files (NNNN-titel.md) suggests the next number, a folder of decisions the template
    function openNewFile() {
      const p = st.fd.data && st.fd.data.pattern;
      st.fd.nf = { file: p ? p.next + '-' : '', title: '', template: p ? p.template : '', tab: false };
      st.fd.newOpen = true;
    }
    const nfSlug = computed(() => (st.fd && st.fd.nf.title ? slug(st.fd.nf.title) : ''));
    watch(() => st.fd && st.fd.nf.title, () => { const p = st.fd && st.fd.data && st.fd.data.pattern; if (p && st.fd.newOpen) st.fd.nf.file = p.next + '-' + nfSlug.value; else if (st.fd && st.fd.newOpen && !st.fd.nf.fileTouched) st.fd.nf.file = nfSlug.value; });
    async function folderNew() {
      const nf = st.fd.nf; if (!nf.file.trim()) return;
      st.fd.busy = true; st.fd.err = '';
      try {
        const r = await api.projectFolderNew({ dir: st.fd.dir, file: nf.file.trim(), title: nf.title.trim() || nf.file.trim(), template: nf.template, tab: nf.tab });
        if (!r.ok) { st.fd.err = t('pf.err.' + (['taken', 'name'].includes(r.error) ? r.error : 'other')); return; }
        st.fd.newOpen = false; await loadFolder(); load();
      } finally { st.fd.busy = false; }
    }
    // one file of the folder that is not on the tab: read it here (its text, Ansicht · Roh is the tab's job)
    async function openFile(f) {
      if (f.tab) { await open(f.tab); return; }
      try { const r = await api.projectDocsPeek(f.path); st.fv = { ...f, text: r.text || '' }; st.page = 'file'; } catch { /* stays in the list */ }
    }
    async function folderBack() {
      clearUndo();
      if (st.page === 'file') { st.page = 'folder'; st.fv = null; return; }
      const back = st.cur; st.fd = null;
      if (back) { go('doc'); await show(back.id); } else await backList();
    }
    async function backList() { if (llDirty.value && !(await leaveOk())) return; st.lm = 'view'; st.lo = null; st.lraw = null; go('list'); st.cur = null; st.data = null; await load(); }
    onBeforeUnmount(() => clearInterval(undoTimer));

    // ── llms.txt (design entwicklung/design/llms-txt.html; engine lib/llms.js) ──
    // the person's part as a form (title, sentence, notes), Trinity's part from the switches; Roh is the whole file
    const llOwn = o => ['# ' + (o.title || ''), '', ...(o.summary ? ['> ' + o.summary, ''] : []), ...(o.notes ? [o.notes, ''] : [])].join('\n');
    const llShown = computed(() => (!st.ll ? '' : st.ll.exists ? st.ll.text.replace(/<!--[\s\S]*?-->/g, '') : llOwn(st.ll.own) + '\n' + st.ll.preview));
    async function openLlms() { go('llms'); st.lm = 'view'; st.lo = null; st.lraw = null; try { st.ll = await api.llms(); } catch { /* the card said what it knew */ } }
    function llMode(m) { st.lm = m; st.lo = m === 'edit' ? { ...st.ll.own } : null; st.lraw = m === 'raw' ? st.ll.text : null; say(''); }
    const llDirty = computed(() => (st.lm === 'edit' && !!st.lo && JSON.stringify(st.lo) !== JSON.stringify(st.ll.own)) || (st.lm === 'raw' && st.lraw !== null && st.lraw !== st.ll.text));
    const llFiles = computed(() => (llDirty.value ? [{ path: st.ll.path, kind: 'mod' }, ...(st.lm === 'edit' ? [{ path: st.config, kind: 'mod' }] : [])] : []));
    async function llDo(what, body = {}) {
      st.saving = true;
      try {
        const r = await api.llmsDo(what, body);
        if (!r.ok) { say(t('ll.err.' + (['hand', 'exists'].includes(r.error) ? r.error : 'other')), true); return false; }
        st.ll = { ok: true, ...r.state }; say(t('ll.done.' + what) + done(r)); return true;
      } catch (e) { say(e.message, true); return false; } finally { st.saving = false; }
    }
    async function llSave(commit = true) {
      const ok = st.lm === 'raw' ? await llDo('raw', { text: st.lraw, commit }) : await llDo('own', { own: st.lo, commit });
      if (ok) { st.lm = 'view'; st.lo = null; st.lraw = null; }
    }
    const llSection = (k, on) => llDo('sections', { sections: { [k]: on } });

    // a page with a changed form says so (design standard D)
    useUnsaved(() => editDirty.value || newDirty.value || arrangeDirty.value || llDirty.value);
    // „Pfad ändern“ (design standard C: the path as code, „Ändern“ → Übernehmen · Abbrechen), for every document
    function startPath() { st.pathDraft = st.cur.path; }

    return { lp, lpCards, lpFound, lpAlready, lpDraft, lpFiles, lpName, lpParse, lpUnlink, lpCancel, lpSave, lpOpen, platformOn, projectCoverUrl, peopleTone,
      del, askDelete, delText, doRemove, t, tw, app, st, desc, others, tplName, glanceRest, copy, startArrange, takeOff, putBack, addFromArrange, sugg, pick, infoOf, seen, openFolder, openLlms, backList, llMode, llDirty, llFiles, llDo, llSave, llSection, llShown, fdFiles, fdCount, isSel, flipSel, whenText, isDescription, askFolderDelete, folderDelete, folderUndo, folderToTab, openNewFile, folderNew, openFile, folderBack, move, endArrange, cancelArrange, arrangeDirty, arrangeFiles, back, open, tpl, groups, startEdit, setTemplate, addChoice,
      dirty, rawDirty, editDirty, setMode, cancelEdit, docFiles, commitLine, onText, textDone, save, undo, savePath, startPath, setAi, convert, openNew, addPath, newDirty, newFiles, canAdd, add, mdToHtml };
  },
  template: `
  <section class="ag pd">
    <p v-if="st.error" class="err" role="alert"><b>{{ st.error }}</b> <span>{{ t('me.err.server') }}</span></p>

    <!-- the tab (design standard A: Übersicht = head with its controls on the right, the documents as boxes) -->
    <template v-if="st.page === 'list'">
      <PageHead :title="t('home.nav.project')" :text="desc && desc.text ? desc.text : ''">
        <p v-if="!st.loading && !(desc && desc.text)" class="hintline">{{ t('pd.desc.none') }} <button class="link" type="button" @click="open('description')">{{ t('pd.desc.fill') }}</button></p>
        <span class="hintline">{{ t('pd.fromDocs') }} <button class="link" type="button" data-anleitung="project.toDocs" @click="app.homeTab = 'docs'">{{ t('pd.toDocs') }} ›</button></span>
        <template #actions>
          <button v-if="st.arrange" class="btn primary" type="button" :disabled="st.saving" @click="endArrange()">{{ t('pd.arrange.done') }}</button>
          <template v-else>
            <button class="btn" type="button" data-anleitung="project.arrange" :disabled="st.loading" @click="startArrange">{{ t('pd.arrange') }}</button>
            <button type="button" class="ag-add" data-anleitung="project.add" :disabled="st.loading" :title="t('me.pd.add')" :aria-label="t('me.pd.add')" @click="openNew">+</button>
          </template>
        </template>
      </PageHead>

      <div v-if="st.loading" class="locks"><StateLine loading /></div>
      <!-- the documents as boxes, one below the other; each shows the start of what it holds; the name opens it -->
      <div v-else-if="!st.arrange" :class="lpDraft ? 'me-two' : 'pd-list'"><div :class="lpDraft ? 'ssk-main' : 'pd-list'">
        <div v-for="d in st.docs" :key="d.id" class="locks me-doc">
          <h4><button class="link me-dname" type="button" @click="open(d.id)">{{ d.name }}</button>
            <span class="me-dtags"><span v-if="d.draft" class="ag-tag warn">{{ t('pd.unsaved') }}</span><span v-if="d.kind === 'doc'" class="ag-tag">{{ tplName(d.template) }}</span><span v-if="d.ai" class="ag-tag acc" :data-anleitung="d.id === 'description' ? 'project.ai' : null">{{ t('pd.ai') }}</span></span></h4>
          <div class="q-row">
            <template v-if="!d.exists && !d.draft"><p class="hintline pd-say-l">{{ t('pd.missing') }}</p></template>
            <template v-else-if="d.empty">
              <p class="hintline pd-say-l">{{ t('pd.say.title') }}</p>
              <div class="pd-say"><code>{{ t('pd.say', { path: d.path }) }}</code><button class="btn" type="button" @click="copy(t('pd.say', { path: d.path }))">{{ st.copied === t('pd.say', { path: d.path }) ? t('copy.ok') : t('pj.copy') }}</button></div>
            </template>
            <template v-else-if="d.kind === 'doc'">
              <div v-if="glanceRest(d).length" class="pd-two"><template v-for="x in glanceRest(d)" :key="x.id"><span>{{ x.name }}</span><span>{{ x.value }}</span></template></div>
              <div v-if="d.long" class="pd-exl"><span>{{ d.long.name }}</span><p class="pd-ex">{{ d.long.text }}</p></div>
              <p v-if="!glanceRest(d).length && !d.long" class="hintline">{{ t('pd.empty') }}</p>
            </template>
            <p v-else class="pd-ex">{{ d.excerpt }}</p>
          </div>
        </div>
        <!-- llms.txt: the signpost for any AI (design llms-txt.html); Trinity keeps its part current -->
        <div v-if="st.ll" class="locks me-doc pd-llms">
          <h4><button class="link me-dname" type="button" @click="openLlms">llms.txt</button>
            <span class="me-dtags"><span v-if="!st.ll.exists" class="ag-tag">{{ t('ll.tag.none') }}</span><span v-else-if="st.ll.hand" class="ag-tag warn">{{ t('ll.tag.hand') }}</span><span v-else-if="st.ll.managed" class="ag-tag">{{ t('ll.tag.kept') }}</span><span v-else class="ag-tag warn">{{ t('ll.tag.foreign') }}</span></span></h4>
          <div class="q-row"><p class="pd-ex">{{ t('ll.card') }}</p></div>
        </div>
        <!-- Verknüpfte Projekte: paste the text of „Für deine KI“ from the internal (engine/lib/linked-projects.js) -->
        <div class="locks me-doc pd-linked" data-trinity="project.linked">
          <h4>{{ t('lp.title') }}
            <span class="me-dtags"><span v-if="st.linked.length" class="ag-tag">{{ st.linked.length === 1 ? t('lp.n.one') : t('lp.n', { n: st.linked.length }) }}</span><span class="ag-tag acc">{{ t('pd.ai') }}</span><code v-if="st.config">{{ st.config }}</code></span></h4>
          <div class="q-row">
            <p v-if="!st.linked.length && !lpFound" class="hintline pd-say-l">{{ t('lp.hint') }}</p>
            <div v-if="lpCards.length" class="pf-cards pd-lcards">
              <div v-for="p in lpCards" :key="p.id" class="pf-card pd-lcard" :class="{ 'pd-lgone': lp.remove === p.id }">
                <span class="pf-pic" :class="'pfx-k' + peopleTone(p.id)"><template v-if="p.cover"><video v-if="p.cover.mime && p.cover.mime.startsWith('video/')" :src="projectCoverUrl(p) + '#t=0.1'" muted preload="metadata" tabindex="-1"></video><img v-else :src="projectCoverUrl(p)" alt="" loading="lazy"></template><span v-else class="pfx-cover pf-pic-band"></span></span>
                <span class="pf-card-top"><b>{{ p.name }}</b></span>
                <span class="pf-card-text">{{ p.known ? p.sentence : t('lp.offline') }}</span>
                <span class="pf-card-foot"><span>internal · {{ p.id }}</span><span class="pd-lacts"><button class="link" type="button" :disabled="!!lp.remove" @click="lpUnlink(p.id)">{{ t('lp.unlink') }}</button><button v-if="platformOn()" class="link" type="button" @click="lpOpen(p.id)">{{ t('lp.open') }} ›</button></span></span>
              </div>
            </div>
            <textarea id="pd-lpaste" v-model="lp.text" class="inp pd-lpaste" :aria-label="st.linked.length ? t('lp.more') : t('lp.paste')" :rows="lp.text ? 6 : 3" spellcheck="false" :placeholder="st.linked.length ? t('lp.more') : t('lp.paste')" :disabled="!!lp.remove" @input="lpParse"></textarea>
            <p v-if="lp.none" class="note bad" role="status">{{ t('lp.none') }}</p>
            <p v-else-if="lpAlready" class="note" role="status">{{ t('lp.already', { name: lpFound.name }) }}</p>
            <template v-else-if="lpFound">
              <p class="hintline pd-lfound" role="status">{{ t('lp.found', { name: lpFound.name, id: lpFound.id }) }} {{ t('lp.found.more') }}</p>
              <div class="pf-cards pd-lcards">
                <div class="pf-card pd-lcard">
                  <span class="pf-pic" :class="'pfx-k' + peopleTone(lpFound.id)"><img v-if="lpFound.cover && !(lpFound.cover.mime || '').startsWith('video/')" :src="projectCoverUrl(lpFound)" alt="" loading="lazy"><span v-else class="pfx-cover pf-pic-band"></span></span>
                  <span class="pf-card-top"><b>{{ lpFound.name }}</b></span>
                  <span class="pf-card-text">{{ lpFound.known ? lpFound.sentence : t('lp.offline') }}</span>
                  <span class="pf-card-foot"><span>internal · {{ lpFound.id }}</span><span></span></span>
                </div>
              </div>
            </template>
          </div>
        </div>
      </div>
        <ChangePanel v-if="lpDraft" :files="lpFiles" :input="{ add: lpFound && lpFound.id, remove: lp.remove }" :dirty="lpDraft" :saving="lp.saving" only @save="lpSave(true)" @save-only="lpSave(false)" @cancel="lpCancel">
          <code class="sk-commit">git commit -m "trinity: {{ lp.remove ? tw('cm.lp.remove', { name: lpName }) : tw('cm.lp.add', { name: lpName }) }}"</code>
        </ChangePanel>
      </div>
      <!-- Seite anpassen: a draft until „Fertig“; the panel says what that writes (design standard D.3) -->
      <div v-else class="me-two">
        <div class="ssk-main">
          <div class="pd-docs">
            <div v-for="(d, i) in st.arrange" :key="d.id" class="pd-arr">
              <span class="mdt-mv"><button type="button" :disabled="i < 2" :aria-label="t('mdt.up')" @click="move(i, i - 1)">↑</button><button type="button" :disabled="i < 1 || i === st.arrange.length - 1" :aria-label="t('mdt.down')" @click="move(i, i + 1)">↓</button></span>
              <b>{{ d.name }}<small>{{ seen(d.path) }}</small></b>
              <span class="me-cbl"><button class="cb" type="button" role="checkbox" :aria-checked="String(!!d.ai)" :aria-label="t('pd.ai.read') + ': ' + d.name" @click="d.ai = !d.ai"></button>{{ t('pd.ai.read') }}</span>
              <span v-if="d.id === 'description'" class="hintline">{{ t('pd.stays') }}</span>
              <button v-else class="link" type="button" @click="takeOff(i)">{{ t('pd.off') }}</button>
            </div>
            <div v-for="(d, j) in st.offTab" :key="'off-' + d.id" class="pd-arr pd-off">
              <span class="mdt-mv"></span>
              <b>{{ d.name }}<small>{{ seen(d.path) }} · {{ t('pd.justOff') }}</small></b>
              <span></span>
              <button class="link" type="button" @click="putBack(j)">{{ t('pd.backOn') }}</button>
            </div>
            <div class="pd-arr pd-addrow">
              <span class="mdt-mv"></span>
              <b>{{ t('pd.addDoc') }}<small>{{ t('pd.addDoc.hint') }}</small></b>
              <span></span>
              <button class="btn" type="button" @click="addFromArrange">{{ t('pd.addDoc.go') }}</button>
            </div>
          </div>
          <p class="hintline">{{ t('pd.arrange.hint') }}</p>
        </div>
        <ChangePanel :files="arrangeFiles" :input="{ docs: st.arrange }" :dirty="arrangeDirty" :saving="st.saving" only @save="endArrange(true)" @save-only="endArrange(false)" @cancel="cancelArrange">
          <code v-if="arrangeDirty" class="sk-commit">git commit -m "trinity: {{ tw('cm.pd.tab') }}"</code>
        </ChangePanel>
      </div>
      <p v-if="st.msg && st.bad" class="err" role="alert"><b>{{ st.msg }}</b> <span>{{ t('me.err.retry') }}</span></p>
      <p v-else-if="st.msg" class="note" role="status">{{ st.msg }}</p>
    </template>

    <!-- a new document (design standard A Neu: Zurück · head · form · ChangePanel) -->
    <template v-else-if="st.page === 'new'">
      <PageHead :title="t('me.pd.new.title')" :text="t('pd.new.text')" :back="t('home.nav.project')" @back="back" />
      <div class="me-two">
        <div class="md-nform">
          <div class="md-nf pd-pathf">
            <label class="md-nl" for="pd-path">{{ t('pd.file') }}</label>
            <div class="pd-pathbox">
            <input id="pd-path" v-model="st.nw.path" class="inp mono" autocomplete="off" spellcheck="false" :placeholder="t('pd.path.ph')"
              role="combobox" aria-autocomplete="list" :aria-expanded="String(st.sugOpen && !!sugg.length)" aria-controls="pd-path-list"
              @focus="st.sugOpen = true" @input="st.sugOpen = true" @keydown.esc="st.sugOpen = false" @blur="st.sugOpen = false">
            <div v-if="st.sugOpen && sugg.length" id="pd-path-list" class="pd-pathlist" role="listbox">
              <button v-for="p in sugg" :key="p" type="button" role="option" @mousedown.prevent="pick(p)"><b>{{ infoOf(p).title }}</b><small>{{ seen(p) }}</small></button>
            </div>
            </div>
            <small class="hintline">{{ !st.nw.path.trim() ? t('pd.path.hint') : st.nw.onTab ? t('pd.path.onTab') : st.nw.checked !== st.nw.path ? '…' : st.nw.exists ? t('pd.path.exists') : t('pd.path.new') }}</small>
          </div>
          <div class="md-nf">
            <label class="md-nl" for="pd-name">{{ t('pd.name') }}</label>
            <input id="pd-name" v-model="st.nw.name" class="inp" autocomplete="off" :placeholder="t('pd.new.namePh')" @input="st.nw.named = true">
          </div>
          <span class="me-cbl"><button class="cb" type="button" role="checkbox" :aria-checked="String(st.nw.ai)" @click="st.nw.ai = !st.nw.ai"></button>{{ t('pd.ai.read.long') }}</span>
          <div class="ag-out pd-block">
            <div class="ag-out-top"><b>{{ t('pd.block') }}</b><span class="note">{{ st.nw.exists ? t('pd.block.exists') : t('pd.block.new') }}</span><span style="flex:1"></span>
              <div class="seg" role="radiogroup" :aria-label="t('pd.block')">
                <button type="button" role="radio" :aria-checked="String(st.nw.mode === 'view')" @click="st.nw.mode = 'view'">{{ t('pj.view.look') }}</button>
                <button type="button" role="radio" :aria-checked="String(st.nw.mode === 'raw')" @click="st.nw.mode = 'raw'">{{ t('pj.view.raw') }}</button>
              </div>
            </div>
            <textarea v-if="st.nw.mode === 'raw'" id="pd-text" v-model="st.nw.text" class="ag-body md-text" rows="16" spellcheck="false" :aria-label="t('pd.block')" :placeholder="t('pd.block.ph')"></textarea>
            <div v-else class="ag-prompt ag-view md sk-md" v-html="st.nw.text.trim() ? mdToHtml(st.nw.text) : ''"></div>
          </div>

          <p v-if="st.msg && st.bad" class="err" role="alert"><b>{{ st.msg }}</b> <span>{{ t('me.err.path') }}</span></p>
        </div>
        <ChangePanel :files="canAdd ? newFiles : []" :input="st.nw" :dirty="canAdd" :saving="st.saving" only @save="add(true)" @save-only="add(false)" @cancel="back">
          <code v-if="canAdd" class="sk-commit">git commit -m "trinity: {{ tw('cm.pd.doc', { name: st.nw.name.trim() }) }}"</code>
        </ChangePanel>
      </div>
    </template>

    <!-- a document (design standard A Detail: Zurück · head with Lesen · Bearbeiten on the right) -->
    <!-- llms.txt (design llms-txt.html): Ansicht · Bearbeiten (the person's part) · Roh; the sections Trinity writes -->
    <template v-else-if="st.page === 'llms' && st.ll">
      <PageHead title="llms.txt" :text="st.ll.exists ? t('ll.sub') : t('ll.sub.none')" :hint="st.ll.path" :back="t('home.nav.project')" @back="backList">
        <template #actions>
          <span v-if="st.ll.exists" class="seg" role="radiogroup" :aria-label="t('ll.mode')">
            <button type="button" role="radio" :aria-checked="String(st.lm === 'view')" @click="llMode('view')">{{ t('pj.view.look') }}</button>
            <button type="button" role="radio" :aria-checked="String(st.lm === 'edit')" :disabled="st.ll.hand || !st.ll.managed" @click="llMode('edit')">{{ t('ll.edit') }}</button>
            <button type="button" role="radio" :aria-checked="String(st.lm === 'raw')" @click="llMode('raw')">{{ t('pj.view.raw') }}</button>
            <button type="button" role="radio" :aria-checked="String(st.lm === 'graph')" @click="llMode('graph')">{{ t('ll.graph') }}</button>
          </span>
          <button v-else class="btn primary" type="button" :disabled="st.saving" @click="llDo('create', { own: st.ll.own })">{{ t('ll.create') }}</button>
        </template>
      </PageHead>
      <div v-if="st.ll.hand" class="del-ask"><div class="confirm-row" role="alertdialog" :aria-label="t('ll.hand')">
        <span class="confirm-q"><b>{{ t('ll.hand') }}</b> {{ t('ll.hand.why') }}</span>
        <button class="btn sm" type="button" :disabled="st.saving" @click="llDo('takeover')">{{ t('ll.takeover') }}</button>
        <button class="btn sm primary" type="button" :disabled="st.saving" @click="llDo('regenerate')">{{ t('ll.regenerate') }}</button>
      </div></div>
      <div v-else-if="st.ll.exists && !st.ll.managed" class="del-ask"><div class="confirm-row" role="alertdialog" :aria-label="t('ll.foreign')">
        <span class="confirm-q"><b>{{ t('ll.foreign') }}</b> {{ t('ll.foreign.why') }}</span>
        <button class="btn sm primary" type="button" :disabled="st.saving" @click="llDo('adopt')">{{ t('ll.adopt') }}</button>
      </div></div>
      <p v-if="!st.ll.exists" class="ag-warn" role="note">{{ t('ll.none') }}</p>
      <div v-if="st.lm === 'edit' && st.lo" class="me-two">
        <div class="md-nform">
          <div class="md-nf"><label class="md-nl" for="ll-title">{{ t('ll.f.title') }}</label><input id="ll-title" v-model="st.lo.title" class="inp" autocomplete="off"></div>
          <div class="md-nf"><label class="md-nl" for="ll-sum">{{ t('ll.f.summary') }}</label><textarea id="ll-sum" v-model="st.lo.summary" class="inp ll-ta" rows="3"></textarea><small class="hintline">{{ t('ll.f.summary.hint') }}</small></div>
          <div class="md-nf"><label class="md-nl" for="ll-notes">{{ t('ll.f.notes') }}</label><textarea id="ll-notes" v-model="st.lo.notes" class="inp ll-ta ll-ta-l" rows="6"></textarea><small class="hintline">{{ t('ll.f.notes.hint') }}</small></div>
        </div>
        <ChangePanel :files="llFiles" :input="st.lo" :dirty="llDirty" :saving="st.saving" only @save="llSave(true)" @save-only="llSave(false)" @cancel="llMode('view')">
          <code v-if="llDirty" class="sk-commit">git commit -m "trinity: {{ tw('cm.llms.saved') }}"</code>
        </ChangePanel>
      </div>
      <div v-else-if="st.lm === 'raw' && st.lraw !== null" class="me-two">
        <div class="ssk-main"><div class="locks"><h4>llms.txt<span>{{ t('ll.raw.hint') }}</span></h4><div class="q-row"><textarea id="ll-raw" v-model="st.lraw" class="ag-body md-text" rows="22" spellcheck="false" aria-label="llms.txt"></textarea></div></div></div>
        <ChangePanel :files="llFiles" :input="{ text: st.lraw }" :dirty="llDirty" :saving="st.saving" only @save="llSave(true)" @save-only="llSave(false)" @cancel="llMode('view')">
          <code v-if="llDirty" class="sk-commit">git commit -m "trinity: {{ tw('cm.llms.saved') }}"</code>
        </ChangePanel>
      </div>
      <!-- Verknüpfungen: the graph of Übersicht (GraphMap, lib/brain-graph.js), on the llms.txt and two steps around it -->
      <div v-else-if="st.lm === 'graph'" class="ll-graph"><GraphMap full start="entry:llms" :depth="2" /></div>
      <template v-else>
        <div class="pd-view"><div class="sk-md" v-html="mdToHtml(llShown)"></div></div>
        <div class="locks">
          <h4>{{ t('ll.sections') }}<span>{{ t('ll.sections.hint') }}</span></h4>
          <div v-for="k in ['project', 'docs', 'trinity', 'optional']" :key="k" class="srow">
            <b>{{ t('llms.h.' + k) }}</b><small>{{ t('ll.s.' + k) }}</small>
            <button class="sw" type="button" role="switch" :aria-checked="String(!!st.ll.sections[k])" :aria-label="t('llms.h.' + k)" :disabled="st.saving || st.ll.hand" @click="llSection(k, !st.ll.sections[k])"></button>
          </div>
        </div>
      </template>
      <p v-if="st.msg && st.bad" class="err" role="alert"><b>{{ st.msg }}</b></p>
      <p v-else-if="st.msg" class="note" role="status">{{ st.msg }}</p>
    </template>

    <!-- Ordner-Übersicht (design ordner-uebersicht.html): the files of one folder, as they lie in the repository -->
    <template v-else-if="st.page === 'folder' && st.fd">
      <PageHead :title="seen(st.fd.dir) || t('pd.group.top')" :text="t('pf.sub')" :hint="st.fd.data ? t('pf.count', { n: fdCount('all'), tab: fdCount('tab') }) : ''" :back="st.fd.from || t('home.nav.project')" @back="folderBack">
        <template #actions><button type="button" class="btn" :aria-expanded="String(st.fd.newOpen)" @click="st.fd.newOpen ? (st.fd.newOpen = false) : openNewFile()">{{ t('pf.new') }}</button></template>
      </PageHead>
      <div v-if="st.fd.undo" class="rg-hint pf-bar" role="status">
        <span class="rg-st"><i></i>{{ t('pf.deleted.st') }}</span>
        <span class="rg-tx">{{ t('pf.deleted', { n: st.fd.undo.n, s: st.fd.undo.left }) }}</span>
        <span class="rg-acts"><button class="btn sm" type="button" :disabled="st.fd.busy" @click="folderUndo">{{ t('pf.undo') }}</button></span>
      </div>
      <p v-if="st.fd.err" class="err" role="alert"><b>{{ st.fd.err }}</b></p>
      <div v-if="st.fd.newOpen" class="locks pf-new">
        <h4>{{ t('pf.new.h', { dir: seen(st.fd.dir) }) }}</h4>
        <p v-if="st.fd.data && st.fd.data.pattern" class="hintline hk-pad">{{ t('pf.new.pattern', { next: st.fd.data.pattern.next }) }}</p>
        <div class="q-row"><span class="q-l">{{ t('pf.new.title') }}</span><input id="pf-title" v-model="st.fd.nf.title" class="inp" autocomplete="off" :placeholder="t('pd.new.namePh')"></div>
        <div class="q-row"><span class="q-l">{{ t('pd.file') }}</span><input id="pf-file" v-model="st.fd.nf.file" class="inp mono" autocomplete="off" spellcheck="false" @input="st.fd.nf.fileTouched = true"><small class="hintline">{{ seen(st.fd.dir) }}{{ st.fd.nf.file || '…' }}{{ /\.(md|markdown|txt)$/i.test(st.fd.nf.file) ? '' : '.md' }}</small></div>
        <div class="q-row"><span class="q-l">{{ t('md.template') }}</span><select v-model="st.fd.nf.template" class="inp"><option value="">{{ t('pd.tpl.none') }}</option><option v-for="x in st.templates" :key="x.id" :value="x.id">{{ x.name }}</option></select></div>
        <div class="q-row"><span class="me-cbl"><button class="cb" type="button" role="checkbox" :aria-checked="String(st.fd.nf.tab)" @click="st.fd.nf.tab = !st.fd.nf.tab"></button>{{ t('pf.new.tab') }}</span></div>
        <div class="q-row pf-acts"><button class="btn" type="button" @click="st.fd.newOpen = false">{{ t('ssk.cancel') }}</button><button class="btn primary" type="button" :disabled="!st.fd.nf.file.trim() || st.fd.busy" @click="folderNew">{{ t('pf.new.go') }}</button></div>
      </div>
      <div v-if="st.fd.sel.length && !st.fd.ask" class="rg-hint pf-bar" role="status">
        <span class="rg-st"><i></i>{{ t('pf.sel', { n: st.fd.sel.length }) }}</span>
        <span class="rg-tx">{{ st.fd.sel.map(p => p.split('/').pop()).join(', ') }}</span>
        <span class="rg-acts"><button class="link" type="button" :disabled="st.fd.busy" @click="folderToTab">{{ t('pf.toTab') }}</button> <button class="link" type="button" :disabled="st.fd.sel.some(isDescription)" @click="askFolderDelete">{{ t('pf.delete') }}</button> <button class="link" type="button" @click="st.fd.sel = []">{{ t('pf.unsel') }}</button></span>
      </div>
      <div v-if="st.fd.ask" class="del-ask"><div class="confirm-row" role="alertdialog" :aria-label="t('pf.ask', { n: st.fd.sel.length })">
        <span class="confirm-q"><b>{{ t('pf.ask', { n: st.fd.sel.length }) }}</b> {{ t('pf.ask.why') }}<template v-for="b in st.fd.broken" :key="b.from + b.to"><br>{{ t('pf.ask.broken', { to: b.to.split('/').pop(), from: seen(b.from) }) }}</template></span>
        <button class="btn sm" type="button" @click="st.fd.ask = false">{{ t('ssk.cancel') }}</button>
        <button class="btn sm primary bad" type="button" :disabled="st.fd.busy" @click="folderDelete">{{ t('pf.ask.go', { n: st.fd.sel.length }) }}</button>
      </div></div>
      <StateLine v-if="!st.fd.data && !st.fd.err" loading />
      <template v-else-if="st.fd.data">
        <SearchBar v-model="st.fd.q" class="ds-br-bar" :placeholder="t('pf.search', { dir: seen(st.fd.dir) || t('pd.group.top') })" />
        <div class="pf-tools">
          <span class="seg" role="radiogroup" :aria-label="t('pf.filter')"><button v-for="k in ['all', 'tab', 'norefs']" :key="k" type="button" role="radio" :aria-checked="String(st.fd.filter === k)" @click="st.fd.filter = k">{{ t('pf.f.' + k) }} {{ fdCount(k) }}</button></span>
          <label class="pf-sort"><span class="hintline">{{ t('pf.sort') }}</span><select v-model="st.fd.sort" class="inp"><option value="name">{{ t('pf.s.name') }}</option><option value="when">{{ t('pf.s.when') }}</option><option value="refs">{{ t('pf.s.refs') }}</option></select></label>
        </div>
        <div class="ag-list">
          <button v-for="d in st.fd.data.folders" :key="d.path" type="button" class="ag-item ai pi-row" @click="openFolder(d.path)">
            <span class="pi-ic none" aria-hidden="true">▸</span>
            <span class="ag-nm">{{ d.name }}/</span><span class="ag-pa">{{ t('pf.files', { n: d.count }) }}</span><span class="ag-tx">{{ t('pf.sub.folder') }}</span>
          </button>
          <div v-for="x in fdFiles" :key="x.path" class="ag-item ai pi-row pf-row" :class="{ on: isSel(x.path) }">
            <span class="pi-ic pf-cb"><button class="cb" type="button" role="checkbox" :aria-checked="String(isSel(x.path))" :aria-label="t('pf.pick', { name: x.name })" @click="flipSel(x.path)"></button></span>
            <span class="ag-nm"><button class="link pf-open" type="button" @click="openFile(x)">{{ x.title || x.name }}</button><span v-if="x.stand" class="ag-tag">{{ x.stand }}</span><span v-if="x.tab" class="ag-tag">{{ t('pf.onTab') }}</span><span v-if="x.ai" class="ag-tag acc">{{ t('pd.ai') }}</span></span>
            <span class="ag-pa">{{ whenText(x.when) }} · {{ x.refs ? t('pf.refs', { n: x.refs }) : t('pf.refs.none') }}</span>
            <span class="ag-tx"><code v-if="x.title">{{ x.name }}</code><template v-if="x.title && x.sentence"> · </template>{{ x.sentence }}</span>
          </div>
          <StateLine v-if="!fdFiles.length && !st.fd.data.folders.length" :text="st.fd.data.files.length ? t('pf.nohit') : t('pf.empty')" />
        </div>
      </template>
    </template>

    <!-- one file of a folder that is not on the tab: its text, and „Auf den Tab“ -->
    <template v-else-if="st.page === 'file' && st.fv">
      <PageHead :title="st.fv.title || st.fv.name" :hint="seen(st.fv.path)" :back="seen(st.fd.dir)" @back="folderBack">
        <template #actions><button class="btn" type="button" @click="st.fd.sel = [st.fv.path]; folderToTab().then(() => folderBack())">{{ t('pf.toTab') }}</button></template>
      </PageHead>
      <div class="pd-view"><div v-if="st.fv.text.trim()" class="sk-md" v-html="mdToHtml(st.fv.text)"></div><p v-else class="hintline">{{ t('pd.empty') }}</p></div>
    </template>

    <template v-else-if="st.cur">
      <PageHead :title="st.data ? (st.data.name || st.cur.name) : st.cur.name" :back="t('home.nav.project')" @back="back">
        <span class="hintline"><code>{{ seen(st.cur.path) }}</code><template v-if="st.cur.linked"> · {{ t('pd.linked') }}</template><template v-if="tpl && !st.editing"> · {{ t('md.template') }} {{ tpl.name }}</template><template v-if="st.data && st.editing"> · <label class="md-tpl">{{ t('md.template') }} <select id="pd-dtpl" class="inp" :value="st.data.template" @change="setTemplate($event.target.value)"><option v-for="x in st.templates" :key="x.id" :value="x.id">{{ x.name }}</option></select></label></template><template v-if="st.pathDraft === null && !editDirty"> · <button class="link" type="button" @click="startPath">{{ t('pd.path.btn') }}</button></template></span>
        <template #actions>
          <SegButton v-if="st.cur.id !== 'description'" @click="askDelete">{{ t('ds.delete') }}</SegButton>
          <span class="seg" role="radiogroup" :aria-label="t('me.mode')">
            <button type="button" role="radio" :aria-checked="String(st.data ? !st.editing : st.raw === null)" @click="setMode(false)">{{ t('dc.read') }}</button>
            <button type="button" role="radio" :aria-checked="String(st.data ? st.editing : st.raw !== null)" @click="setMode(true)">{{ st.data ? t('md.edit') : t('me.raw.edit') }}</button>
          </span>
        </template>
      </PageHead>
      <DeleteAsk :del="del" :question="delText" :third="st.cur.exists ? t('del.onlyEntry') : ''" :yes="st.cur.exists ? t('del.file') : t('ds.remove')" @yes="doRemove(!!st.cur.exists)" @third="doRemove(false)" />
      <div v-if="st.pathDraft !== null" class="locks"><h4>{{ t('pd.path.btn') }}</h4>
        <div class="q-row"><input id="pd-pathd" v-model="st.pathDraft" class="inp mono" spellcheck="false" :aria-label="t('pd.path.btn')" @keydown.enter.prevent="savePath"><small class="hintline">{{ t('pd.path.hint') }}</small>
          <div class="row"><button class="btn" type="button" @click="st.pathDraft = null">{{ t('tpl.cancel') }}</button><button class="btn primary" type="button" :disabled="!st.pathDraft.trim() || st.pathDraft === st.cur.path" @click="savePath">{{ t('me.apply') }}</button></div></div></div>
      <p v-if="st.cur.draft" class="pd-note">{{ t(st.cur.fromProduct ? 'pd.draft.note' : 'pd.draft.note.setup', { path: st.cur.path }) }} <button class="link" type="button" :disabled="st.saving" @click="save()">{{ t('pd.draft.save') }}</button></p>

      <div :class="{ 'me-two': st.editing || st.raw !== null }">
        <div class="ssk-main">
          <!-- with fields -->
          <template v-if="st.data">
            <FieldGroups :groups="groups" :data="st.data" :editing="st.editing" :open="st.open" :tpl-name="tpl ? tpl.name : ''" doc @start-edit="startEdit" @add-choice="addChoice" />
            <div v-if="st.data.extra && !st.editing" class="locks"><h4>{{ t('pd.extra') }}</h4><div class="q-row"><div class="sk-md" v-html="mdToHtml(st.data.extra)"></div></div></div>
            <div class="locks">
              <h4><button class="foldh" type="button" :aria-expanded="String(st.editing || st.showRaw)" @click="st.showRaw = !st.showRaw">{{ st.cur.path.split('/').pop() }}</button><span>{{ t('pd.raw.short') }}</span></h4>
              <div v-if="st.editing || st.showRaw" class="q-row">
                <textarea v-if="st.editing" id="pd-text" v-model="st.text" class="ag-body md-text" rows="18" spellcheck="false" @input="onText" @blur="textDone"></textarea>
                <pre v-else class="tf-pre sk-raw md-raw">{{ st.text }}</pre>
              </div>
            </div>
          </template>

          <!-- a plain file -->
          <template v-else>
            <div v-if="st.raw !== null" class="locks"><h4>{{ st.cur.path.split('/').pop() }}<span>{{ t('pd.raw.short') }}</span></h4>
              <div class="q-row"><textarea id="pd-raw" v-model="st.raw" class="ag-body md-text" rows="18" spellcheck="false" :aria-label="st.cur.path"></textarea></div></div>
            <div v-else class="pd-view">
              <div v-if="st.cur.raw.trim()" class="sk-md" v-html="mdToHtml(st.cur.raw)"></div>
              <p v-else class="hintline">{{ st.cur.exists ? t('pd.empty') : t('pd.missing') }}</p>
            </div>
            <div v-if="st.raw === null" class="locks">
              <h4>{{ t('me.settings') }}</h4>
              <div class="srow">
                <b>{{ t('pd.ai.read') }}</b><small>{{ t('me.pd.ai.text') }}<template v-if="st.aiSaved"> · <span class="note" role="status">{{ t('me.saved') }}</span></template></small>
                <button class="sw" type="button" role="switch" :aria-checked="String(!!st.cur.ai)" :aria-label="t('pd.ai.read')" @click="setAi(!st.cur.ai)"></button>
              </div>
              <div class="srow">
                <b>{{ t('pd.convert') }}</b><small>{{ t('pd.convert.hint') }}</small>
                <span class="me-ctl"><select v-model="st.convertTpl" class="inp" :aria-label="t('md.template')"><option value="">{{ t('pd.convert.std') }}</option><option v-for="x in st.templates" :key="x.id" :value="x.id">{{ x.name }}</option></select><button class="btn" type="button" :disabled="!st.cur.exists" @click="convert">{{ t('me.convert') }}</button></span>
              </div>
            </div>
          </template>

          <!-- Ordner und Verweise (designs projekt-dokumente.html A + D): where it lies, who links to it, what it links to -->
          <div v-if="!st.editing && st.raw === null && st.links" class="locks pd-where">
            <h4>{{ t('pf.where') }}<span>{{ t('pf.where.hint') }}</span></h4>
            <div v-if="st.links.folder" class="srow">
              <b>{{ t('pf.folder') }}</b><small><code>{{ seen(st.links.folder.dir) }}</code> · {{ st.links.folder.others ? t('pf.others', { n: st.links.folder.others, tab: st.links.folder.onTab }) : t('pf.others.none') }}</small>
              <button class="btn" type="button" @click="openFolder(st.links.folder.dir, st.cur.name)">{{ t('pf.open') }}</button>
            </div>
            <div class="srow"><b>{{ t('pf.from', { n: st.links.from.length }) }}</b><small><template v-if="st.links.from.length"><span v-for="(p, i) in st.links.from" :key="p" :title="seen(p)">{{ i ? ' · ' : '' }}{{ (st.links.info && st.links.info[p] || {}).title || p.split('/').pop() }}</span></template><template v-else>{{ t('pf.from.none') }}</template></small><span></span></div>
            <div class="srow"><b>{{ t('pf.to', { n: st.links.to.length }) }}</b><small><template v-if="st.links.to.length"><span v-for="(p, i) in st.links.to" :key="p" :title="seen(p)">{{ i ? ' · ' : '' }}{{ (st.links.info && st.links.info[p] || {}).title || p.split('/').pop() }}</span></template><template v-else>{{ t('pf.to.none') }}</template></small><span></span></div>
            <div class="srow"><b>{{ t('pf.broken') }}</b><small><template v-if="st.links.broken.length"><span v-for="(b, i) in st.links.broken" :key="b.to + b.line">{{ i ? ' · ' : '' }}{{ t('pf.broken.line', { to: seen(b.to), line: b.line }) }}</span></template><template v-else>{{ t('pf.broken.none') }}</template></small><span v-if="!st.links.broken.length" class="ag-tag acc">{{ t('pf.ok') }}</span><span v-else class="ag-tag warn">{{ st.links.broken.length }}</span></div>
          </div>

          <div v-if="!st.editing && st.raw === null && st.cur.history.length" class="locks">
            <h4><button class="foldh" type="button" :aria-expanded="String(st.showHist)" @click="st.showHist = !st.showHist">{{ t('pj.view.hist') }}</button><span>{{ st.cur.history.length }}</span></h4>
            <div v-if="st.showHist" class="q-row"><div v-for="(h, i) in st.cur.history" :key="i" class="pj-hrow"><span>{{ h.date }}</span><span>{{ h.what }}</span><span>{{ h.who }}</span></div></div>
          </div>
          <p v-if="!(st.editing || st.raw !== null) && st.msg && st.bad" class="err" role="alert"><b>{{ st.msg }}</b> <span>{{ t('me.err.retry') }}</span></p>
          <p v-else-if="!(st.editing || st.raw !== null) && st.msg" class="note" role="status">{{ st.msg }}</p>
        </div>

        <ChangePanel v-if="st.editing || st.raw !== null" :files="docFiles" :input="{ text: st.raw !== null ? st.raw : st.text }" :dirty="editDirty" :saving="st.saving" only
          @save="save(st.raw !== null ? st.raw : st.text, true)" @save-only="save(st.raw !== null ? st.raw : st.text, false)" @cancel="cancelEdit">
          <code v-if="editDirty" class="sk-commit">git commit -m "{{ commitLine }}"</code>
          <p v-if="st.msg && st.bad" class="err" role="alert"><b>{{ st.msg }}</b> <span>{{ t('me.err.retry') }}</span></p>
          <p v-else-if="st.msg" class="note" role="status">{{ st.msg }}</p>
        </ChangePanel>
      </div>
    </template>
  </section>`,
};
