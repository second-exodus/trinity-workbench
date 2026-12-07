import { reactive, computed, watch, nextTick, onMounted, onBeforeUnmount } from 'vue';
import { t, I18n, tw } from '../core/i18n.js';
import { api } from '../core/api.js';
import { onLive, onShow } from '../core/live.js';
import { mdToHtml } from '../core/tasks.js';
import { load as loadLocal, store as storeLocal } from '../core/storage.js';
import FieldGroups from './FieldGroups.js';
import { usePageFrame } from '../core/frame.js';
import PageHead from './PageHead.js';
import BackLink from './BackLink.js';
import ChangePanel from './ChangePanel.js';
import StateLine from './StateLine.js';
import SearchBar from './SearchBar.js';
import { useUnsaved, leaveOk } from '../core/leave.js';

/**
 * Memory › Dokumentation (engine/lib/documentation.js): the project's documentation as
 * Doku-Typen — boxes like the chapters of a book. One opens to read: its tree on the left, a
 * folder's overview or a document in the middle, its headings and history on the right.
 * "Bearbeiten" turns it into an editor: tree (+ Ordner, + Dokument, drag to move), the settings
 * of what is picked (the Doku-Typ, a folder, a document, a template) and on the right what saving
 * changes. Tree and changes fold away; the widths can be dragged. Reading has the same grip between
 * the tree and the middle, and both share the tree's width. A reference is read only.
 */

const clone = x => JSON.parse(JSON.stringify(x));
const slug = s => s.toLowerCase().replace(/ä/g, 'ae').replace(/ö/g, 'oe').replace(/ü/g, 'ue').replace(/ß/g, 'ss')
  .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'neu';
const KINDS = ['text', 'section', 'choice', 'list'];
const LAYOUT = 'trinity-docs-layout';

// a node of the tree, with its children (folders fold)
const DocNode = {
  name: 'DocNode',
  props: { n: Object, depth: Number, sel: Object, open: Object, edit: Boolean, marks: { type: Object, default: () => ({}) } },
  emits: ['pick', 'drop'],
  setup() { return { t }; },
  template: `
  <div>
    <button type="button" class="dc-node" :class="{ on: sel && sel.id === n.id && sel.kind === n.kind, folder: n.kind === 'folder', pending: n.pending }" :style="{ paddingLeft: (10 + 16 * depth) + 'px' }"
      :draggable="edit && !n.pending" @dragstart="$event.dataTransfer.setData('text/plain', n.id)" @dragover.prevent="n.kind === 'folder' && edit ? $event.dataTransfer.dropEffect = 'move' : null"
      @drop.prevent="n.kind === 'folder' && edit ? $emit('drop', $event.dataTransfer.getData('text/plain'), n.id) : null" @click="$emit('pick', n)">
      <span class="dc-ic">{{ n.kind === 'folder' ? (open[n.id] ? '▾' : '▸') : '·' }}</span><span class="dc-nm">{{ n.name }}</span><small v-if="n.pending || marks[n.id]" class="me-mark">{{ n.pending ? t('sk.chg.add') : marks[n.id] }}</small><small v-else-if="n.kind === 'folder'">{{ n.count }}</small>
    </button>
    <template v-if="n.kind === 'folder' && open[n.id]"><DocNode v-for="c in n.children" :key="c.id" :n="c" :depth="depth + 1" :sel="sel" :open="open" :edit="edit" :marks="marks" @pick="$emit('pick', $event)" @drop="(a, b) => $emit('drop', a, b)" /></template>
  </div>`,
};

import SegButton from './SegButton.js';
import DeleteAsk from './DeleteAsk.js';
import { useDelete, askFor, runDelete, usedLine } from '../core/delete.js';
import PuzzleIcon from './PuzzleIcon.js';
export default {
  components: { PuzzleIcon, SegButton, DeleteAsk, DocNode, FieldGroups, PageHead, BackLink, ChangePanel, StateLine, SearchBar },
  setup() {
    const st = reactive({ loading: true, error: '', types: [], recent: [], presets: [], templates: [], config: { root: 'docs', extra: [] },
      page: 'list', q: '', hits: null, msg: '', bad: false,
      nt: { preset: 'empty', name: '', description: '', where: 'here', path: '', source: '', named: false },
      cur: null, mode: 'read', sel: null, open: {}, fopen: {}, doc: null,
      draft: null, base: null, docData: {}, saving: false,
      fold: { tree: false, chg: false }, widths: { tree: 270, chg: 300 },
      add: null, nd: null, tplAdd: '', presetName: null, usedBy: [] });

    async function load() {
      try { const r = await api.documentation(); Object.assign(st, { types: r.types, recent: r.recent, presets: r.presets, templates: r.templates, config: r.config, error: '' }); }
      catch (e) { st.error = t('dc.err.server', { msg: e.message }); } finally { st.loading = false; }
    }
    onMounted(load);
    // inside a Doku-Typ (reader, editor) the page takes the whole width; the start page stays in the reading column (core/frame.js)
    usePageFrame(() => (st.page === 'type' ? 'full' : ''));
    onLive(() => { if (st.page === 'list') load(); });
    // a reference from elsewhere (the graph): a path in the project — a Doku-Typ, a folder or a document in it
    async function openRef(ref) {
      const p = String(ref || '').replace(/\\/g, '/').replace(/\/+$/, '');
      if (!st.types.length) await load();
      const type = st.types.filter(x => p === x.path || p.startsWith(x.path + '/')).sort((a, b) => b.path.length - a.path.length)[0];
      if (!type) return;
      await openType(type.id);
      if (p === type.path) return;
      const id = p.slice(type.path.length + 1);
      const n = findNode(id);
      if (!n) return;
      // the folders above it open, so the point is visible in the tree
      id.split('/').slice(0, -1).reduce((way, part) => { const w = way ? way + '/' + part : part; if (findNode(w)) st.open[w] = true; return w; }, '');
      await pick(n);
    }
    onShow('docs', openRef);
    const say = (m, bad = false) => { st.msg = m; st.bad = bad; };
    const done = r => (r.error === 'staged' ? ' ' + t('ag.notCommitted') : '');
    // a server that does not know the documentation yet (started before it existed) answers 404: say so
    const guard = fn => async (...a) => { try { return await fn(...a); } catch (e) { st.saving = false; say(t('dc.err.server', { msg: e.message }), true); } };
    const tplName = id => (st.templates.find(x => x.id === id) || { name: id }).name;

    // ── search ──
    let qtimer = null;
    watch(() => st.q, q => {
      clearTimeout(qtimer);
      if (!q.trim()) { st.hits = null; return; }
      qtimer = setTimeout(async () => { try { st.hits = (await api.documentationSearch(q)).hits; } catch { st.hits = []; } }, 250);
    });

    // ── a new Doku-Typ ──
    function openNewType(preset = 'empty', where = 'here') {
      st.nt = { preset, name: '', description: '', where, path: '', source: '', named: false };
      st.page = 'newType'; say('');
    }
    const ntPreset = computed(() => st.presets.find(p => p.id === st.nt.preset) || st.presets[0] || { folders: [] });
    watch(() => st.nt.preset, () => { if (st.page === 'newType' && !st.nt.named) { const p = ntPreset.value; st.nt.name = p.id === 'empty' ? '' : p.name; st.nt.description = p.id === 'empty' ? '' : p.description; } });
    const ntPath = computed(() => st.nt.path || `${st.config.root}/${slug(st.nt.name || t('dc.nt.namePh'))}`);
    // what „Speichern“ makes (design standard A Neu: form · ChangePanel): the DOCS.md and the preset's folders
    const ntFiles = computed(() => [{ path: ntPath.value + '/DOCS.md', kind: 'add' }, ...(st.nt.where === 'here' ? (ntPreset.value.folders || []).map(f => ({ path: ntPath.value + '/' + f.path + '/AREA.md', kind: 'add' })) : [])]);
    const ntOk = computed(() => !!st.nt.name.trim() && !(st.nt.where === 'ref' && !st.nt.source.trim()));
    async function createType(commit = true) {
      if (!ntOk.value) return;
      const r = await api.documentationCreate({ name: st.nt.name, description: st.nt.description, preset: st.nt.where === 'ref' ? 'empty' : st.nt.preset, path: ntPath.value, source: st.nt.where === 'ref' ? st.nt.source : '', commit });
      if (!r.ok) { say(t('dc.err.' + (['exists', 'outside', 'name'].includes(r.error) ? r.error : 'other')), true); return; }
      await load(); await openType(r.id, 'edit'); say(t('dc.created') + done(r));
    }

    // ── one Doku-Typ: read or edit ──
    async function openType(id, mode = 'read') {
      try {
        const r = await api.documentationType(id);
        st.cur = r; st.page = 'type'; st.mode = mode; st.doc = null;
        st.sel = mode === 'edit' ? { kind: 'type', id: '' } : null;
        if (!Object.keys(st.open).length) for (const c of r.children) if (c.kind === 'folder') st.open[c.id] = true;
        const lay = loadLocal(LAYOUT, {}) || {};
        if (lay[id]) { st.fold = { ...st.fold, ...lay[id].fold }; st.widths = { ...st.widths, ...lay[id].widths }; }
        resetDraft();
      } catch { say(t('dc.err.missing'), true); }
    }
    async function reloadType() { if (st.cur) { const r = await api.documentationType(st.cur.id); st.cur = r; } }
    function back() { st.page = 'list'; st.cur = null; st.doc = null; st.draft = null; say(''); load(); }
    // ── delete: the whole Doku-Typ (head), one document (right column), a folder (asks about what lies in it) ──
    const del = useDelete();
    const docRef = () => st.cur.path + '/' + (st.sel ? st.sel.id : '');
    const askType = () => askFor(del, 'doc', st.cur.path, { what: 'type', type: true });
    const askDoc = () => askFor(del, 'doc', docRef(), { what: 'doc' });
    const askFolder = () => askFor(del, 'doc', docRef(), { what: 'folder' });
    const delText = computed(() => {
      if (!st.cur || !del.what) return '';
      if (del.what === 'type') {
        const d = del.facts.docs || 0, f = del.facts.folders || 0;
        return t('del.ask', { name: st.cur.name }) + ' ' + t('del.type.goes', { docs: d, folders: f }) + usedLine(del.users);
      }
      if (del.what === 'folder') return t('del.ask', { name: selFolder.value ? selFolder.value.name : '' }) + usedLine(del.users);
      return t('del.ask', { name: st.doc ? st.doc.name : '' }) + usedLine(del.users);
    });
    const folderFull = computed(() => !!(selFolder.value && selFolder.value.children.length));
    const reopen = async (m) => { const id = st.cur.id; st.doc = null; st.sel = null; st.usedBy = []; await openType(id, 'read'); say(m); };
    const doDelete = (contents = true) => runDelete(del, () => (del.what === 'type' ? api.docRemove({ what: 'type', type: st.cur.id })
      : del.what === 'doc' ? api.docRemove({ what: 'doc', type: st.cur.id, id: st.sel.id }) : api.docRemove({ what: 'folder', type: st.cur.id, id: st.sel.id, contents })), async () => {
      const name = del.what === 'type' ? st.cur.name : del.what === 'doc' ? (st.doc ? st.doc.name : '') : (selFolder.value ? selFolder.value.name : '');
      if (del.what === 'type') { back(); say(t('del.done', { name })); } else await reopen(t('del.done', { name }));
    });
    const findNode = (id, list = st.cur ? st.cur.children : []) => { for (const x of list) { if (x.id === id) return x; if (x.kind === 'folder') { const y = findNode(id, x.children); if (y) return y; } } return null; };
    const folders = computed(() => { const out = []; const each = (l, way) => l.forEach(x => { if (x.kind === 'folder') { const w = way ? way + ' › ' + x.name : x.name; out.push({ id: x.id, way: w, effective: x.effective }); each(x.children, w); } }); if (st.cur) each(st.cur.children, ''); return out; });

    async function pick(n) {
      if (n.pending) { st.sel = { kind: n.kind, id: n.id, pending: true }; st.doc = null; if (n.kind === 'folder') st.open[n.id] = true; return; }
      if (n.kind === 'folder') st.open[n.id] = !st.open[n.id] || (st.sel && st.sel.id !== n.id);
      st.sel = { kind: n.kind, id: n.id };
      if (n.kind === 'folder' && st.mode === 'edit') folderDraft(n.id);
      if (n.kind === 'doc') await openDoc(n.id); else st.doc = null;
    }
    async function openDoc(id) {
      try {
        const d = await api.documentationDoc(st.cur.id, id);
        st.doc = d;
        if (st.mode === 'edit' && !(id in st.draft.docs)) {
          st.base.docs[id] = d.raw; st.draft.docs[id] = d.raw;
          st.docData[id] = d.data ? { ...clone(d.data), local: clone(d.data.local || []) } : null;
        }
      } catch { st.doc = null; }
    }
    function pickType() { st.sel = st.mode === 'edit' ? { kind: 'type', id: '' } : null; st.doc = null; }
    const selFolder = computed(() => (st.sel && st.sel.kind === 'folder' ? findNode(st.sel.id) : null));
    // the draft of the picked folder (made when it is picked, never while drawing)
    const selDraft = computed(() => (st.sel && st.sel.kind === 'folder' && st.draft ? st.draft.folders[st.sel.id] || null : null));
    const docFolder = computed(() => (st.sel && st.sel.kind === 'doc' ? st.sel.id.split('/').slice(0, -1).join('/') : (st.sel && st.sel.kind === 'folder' ? st.sel.id : '')));
    const bodyHtml = computed(() => (st.doc ? mdToHtml(st.doc.raw, { base: String(st.doc.path || '').replace(/[^/]*$/, '') }) : ''));
    // who points at what is shown: skills, agents, rule sets, modules
    watch(() => st.cur && st.page === 'type' && st.mode === 'read' && (st.cur.path + (st.sel ? '/' + st.sel.id : '')), async ref => {
      st.usedBy = [];
      if (!ref) return;
      try { st.usedBy = (await api.documentationUsedBy(ref.replace(/\/$/, ''))).usedBy || []; } catch { /* none */ }
    });

    // ── the editor's drafts: the Doku-Typ, folders, documents, templates ──
    function metaOf(x) { return { name: x.name, description: x.description, templates: [...(x.templates || [])], default: x.default || '', ai: x.ai || '', notes: x.notes || '', language: x.language || '', also: [...(x.also || [])] }; }
    function resetDraft() {
      if (!st.cur) return;
      const type = { ...metaOf(st.cur), path: st.cur.path, source: st.cur.source || '', links: clone(st.cur.links || []) };
      st.base = { type: clone(type), folders: {}, docs: {}, templates: {} };
      st.draft = { type, folders: {}, docs: {}, templates: {}, adds: [], moves: [] };
      st.docData = {};
    }
    function folderDraft(id) {
      if (!st.draft.folders[id]) { const n = findNode(id); const m = { ...metaOf(n), path: id }; st.base.folders[id] = clone(m); st.draft.folders[id] = m; }
      return st.draft.folders[id];
    }
    const changes = computed(() => {
      if (!st.draft || !st.base) return [];
      const out = [];
      const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
      if (!same(st.draft.type, st.base.type)) out.push({ file: `${st.cur.path}/DOCS.md`, kind: 'mod' });
      for (const [id, f] of Object.entries(st.draft.folders)) if (!same(f, st.base.folders[id])) out.push({ file: `${st.cur.path}/${id}/AREA.md`, kind: 'mod' });
      for (const [id, raw] of Object.entries(st.draft.docs)) if (raw !== st.base.docs[id]) out.push({ file: `${st.cur.path}/${id}`, kind: 'mod' });
      for (const x of Object.values(st.draft.templates)) out.push({ file: t('dc.chg.tpl', { name: x.template.name }), kind: x.was ? 'mod' : 'add' });
      // what was confirmed in the tree waits for „Speichern“ too (design standard D.2: in the editor only the panel writes)
      for (const a of st.draft.adds || []) out.push({ file: `${st.cur.path}/${a.id}${a.kind === 'folder' ? '/AREA.md' : ''}`, kind: 'add' });
      for (const m of st.draft.moves || []) out.push({ file: t('me.dc.chg.moved', { from: m.from, to: (m.to || st.cur.name) + '/' }), kind: 'mod' });
      return out;
    });
    const chgFiles = computed(() => changes.value.map(c => ({ path: c.file, kind: c.kind })));
    const commitLine = computed(() => (st.draft ? 'trinity: ' + tw('cm.doc.type.changed', { name: st.draft.type.name || st.cur.name }) : ''));
    // the tree with what waits to be made: a new folder or document shows where it will be, marked „neu“
    function withPending(list, parent) {
      const adds = (st.draft && st.draft.adds) || [];
      const out = list.map(x => (x.kind === 'folder' ? { ...x, children: withPending(x.children || [], x.id) } : x));
      for (const a of adds.filter(y => y.parent === parent)) out.push({ kind: a.kind, id: a.id, name: a.name, count: 0, pending: true, children: a.kind === 'folder' ? withPending([], a.id) : [] });
      return out;
    }
    const treeKids = computed(() => (st.cur ? (st.mode === 'edit' ? withPending(st.cur.children, '') : st.cur.children) : []));
    const moveMarks = computed(() => Object.fromEntries(((st.draft && st.draft.moves) || []).map(m => [m.from, '→ ' + ((m.to && (findNode(m.to) || {}).name) || m.to || st.cur.name)])));
    const pendingOf = id => ((st.draft && st.draft.adds) || []).find(a => a.id === id) || null;
    function dropPending(id) {
      st.draft.adds = st.draft.adds.filter(a => a.id !== id && !a.id.startsWith(id + '/'));
      st.sel = { kind: 'type', id: '' };
    }
    async function saveAll(commit = true) {
      st.saving = true; say('');
      try {
        const body = { templates: Object.values(st.draft.templates), adds: st.draft.adds.map(a => ({ kind: a.kind, parent: a.parent, name: a.name, template: a.template || '' })), moves: st.draft.moves, commit };
        if (JSON.stringify(st.draft.type) !== JSON.stringify(st.base.type)) body.type = st.draft.type;
        body.folders = Object.fromEntries(Object.entries(st.draft.folders).filter(([id, f]) => JSON.stringify(f) !== JSON.stringify(st.base.folders[id])));
        body.docs = Object.fromEntries(Object.entries(st.draft.docs).filter(([id, raw]) => raw !== st.base.docs[id]));
        const r = await api.documentationSave(st.cur.id, body);
        if (!r.ok) { say(t('dc.err.' + (['exists', 'outside', 'name', 'template'].includes(r.error) ? r.error : 'other')), true); return; }
        st.cur = r.type; resetDraft(); if (st.sel && st.sel.kind === 'folder') { if (findNode(st.sel.id)) folderDraft(st.sel.id); else st.sel = { kind: 'type', id: '' }; }
        if (st.sel && st.sel.kind === 'doc' && !findNode(st.sel.id)) st.sel = { kind: 'type', id: '' };
        await load();
        if (st.sel && st.sel.kind === 'doc') await openDoc(st.sel.id);
        say(commit ? t('dc.saved') + done(r) : t('tf.saved.local'));
      } finally { st.saving = false; }
    }
    function discard() { resetDraft(); if (st.sel && st.sel.kind === 'doc') openDoc(st.sel.id); if (st.sel && st.sel.kind === 'folder') folderDraft(st.sel.id); say(''); }
    // Lesen with unsaved changes asks first; „Verwerfen“ resets the draft (design standard D)
    async function setMode(m) {
      if (m === st.mode) return;
      if (m === 'read' && changes.value.length) { if (!(await leaveOk())) return; resetDraft(); }
      st.mode = m;
      if (m === 'edit') { resetDraft(); if (!st.sel) st.sel = { kind: 'type', id: '' }; if (st.sel.kind === 'doc') openDoc(st.sel.id); if (st.sel.kind === 'folder') folderDraft(st.sel.id); }
    }

    // a document with fields: fields ↔ text
    const docTpl = computed(() => { const d = st.sel && st.sel.kind === 'doc' && st.docData[st.sel.id]; return d ? (st.templates.find(x => x.id === d.template) || null) : null; });
    const docGroups = computed(() => {
      const d = st.sel && st.docData[st.sel.id]; const tp = docTpl.value;
      if (!d || !tp) return [];
      const ids = new Set(tp.groups.flatMap(g => g.fields.map(f => f.id)));
      const own = (d.local || []).filter(f => !ids.has(f.id));
      return [...tp.groups.map((g, i) => ({ key: 'g' + i, name: g.name, fields: g.fields })), ...(own.length ? [{ key: 'local', name: t('md.local'), fields: own, local: true }] : [])];
    });
    let rtimer = null;
    watch(() => st.sel && st.docData[st.sel.id] && JSON.stringify(st.docData[st.sel.id]), (v, old) => {
      if (!v || !old || !st.sel || st.sel.kind !== 'doc') return;
      const id = st.sel.id;
      clearTimeout(rtimer);
      rtimer = setTimeout(async () => { try { st.draft.docs[id] = (await api.documentationRender(st.docData[id])).raw; } catch { /* keep */ } }, 200);
    });
    let ptimer = null;
    function onDocText(id) {
      clearTimeout(ptimer);
      if (!st.docData[id]) return;
      ptimer = setTimeout(async () => { try { const { data } = await api.documentationParse(st.draft.docs[id]); st.docData[id] = { ...data, local: data.local || [] }; } catch { /* as typed */ } }, 500);
    }
    function addChoice(f, local, v) { if (!f.values.includes(v)) f.values.push(v); st.docData[st.sel.id].values[f.id] = v; }

    // templates of the Doku-Typ or a folder; a new one or one to change
    function addTemplate(target, id) { if (id && !target.templates.includes(id)) { target.templates.push(id); if (!target.default) target.default = id; } st.tplAdd = ''; }
    function dropTemplate(target, id) { target.templates = target.templates.filter(x => x !== id); if (target.default === id) target.default = target.templates[0] || ''; }
    function editTemplate(id) {
      if (!st.draft.templates[id]) { const tp = st.templates.find(x => x.id === id); st.draft.templates[id] = { template: clone(tp), was: tp.id }; }
      st.sel = { kind: 'tpl', id, from: st.sel };
    }
    function newTemplate(target) {
      const name = t('dc.tpl.newName');
      let id = slug(name), n = 2; while (st.templates.some(x => x.id === id) || st.draft.templates[id]) id = slug(name) + '-' + n++;
      st.draft.templates[id] = { template: { id, name, description: '', standard: false, groups: [{ name: tw('dc.tpl.group'), fields: [{ id: '', name: tw('dc.tpl.field'), kind: 'section' }] }] }, was: null };
      addTemplate(target, id);
      st.sel = { kind: 'tpl', id, from: st.sel };
    }
    const tplDraft = computed(() => (st.sel && st.sel.kind === 'tpl' ? st.draft.templates[st.sel.id] : null));
    const tplLabel = id => (st.draft && st.draft.templates[id] ? st.draft.templates[id].template.name : tplName(id));
    function setKind(f, k) { f.kind = k; if (k === 'choice' && !f.values) f.values = []; if (k === 'list' && !f.columns) f.columns = [t('mdt.col.first')]; }
    const listText = a => (a || []).join(', ');
    const fromText = s => s.split(',').map(x => x.trim()).filter(Boolean);
    const swap = (a, i, j) => { if (j >= 0 && j < a.length) [a[i], a[j]] = [a[j], a[i]]; };
    const tplPreview = computed(() => {
      const d = tplDraft.value; if (!d) return '';
      const fs = d.template.groups.flatMap(g => g.fields);
      return `---\ntemplate: "${d.template.id}"\n---\n\n# …\n` + fs.map(x => `\n## ${x.name}\n\n${x.kind === 'list' ? '| ' + (x.columns || []).join(' | ') + ' |' : '…'}\n`).join('');
    });

    // ── tree: + Ordner, + Dokument, move by dragging ──
    function startAdd(kind) { st.add = { kind, name: '', parent: docFolder.value }; nextTick(() => document.getElementById('dc-add-name')?.focus()); }
    // the question stays (name, „Anlegen“, Esc): what is confirmed waits in the panel as „neu“ until „Speichern“
    function confirmAdd() {
      const a = st.add; if (!a || !a.name.trim()) return;
      const name = a.name.trim();
      const id = (a.parent ? a.parent + '/' : '') + slug(name) + (a.kind === 'doc' ? '.md' : '');
      if (findNode(id) || pendingOf(id)) { say(t('dc.err.exists'), true); return; }
      const eff = a.parent ? (findNode(a.parent) || {}).effective : st.cur;
      st.draft.adds.push({ kind: a.kind, parent: a.parent, name, id, template: a.kind === 'doc' ? ((eff && eff.default) || '') : '' });
      st.add = null; if (a.parent) st.open[a.parent] = true;
      st.sel = { kind: a.kind, id, pending: true }; st.doc = null; say('');
    }
    function dropOn(fromId, toFolder) {
      if (!fromId || fromId === toFolder || pendingOf(fromId)) return;
      if (toFolder === fromId || (toFolder || '').startsWith(fromId + '/')) { say(t('dc.err.inside'), true); return; }
      const now = fromId.split('/').slice(0, -1).join('/');
      st.draft.moves = st.draft.moves.filter(m => m.from !== fromId);
      if (now !== (toFolder || '')) st.draft.moves.push({ from: fromId, to: toFolder || '' });
      if (toFolder) st.open[toFolder] = true;
      say('');
    }

    // ── a new document (from reading) ──
    function openNewDoc() {
      const folder = docFolder.value;
      const eff = folder ? (findNode(folder) || {}).effective : st.cur;
      st.nd = { folder, title: '', template: (eff && eff.default) || '', path: '', pathTouched: false };
      st.page = 'newDoc'; say('');
    }
    const ndOffer = computed(() => { if (!st.nd) return []; const eff = st.nd.folder ? (findNode(st.nd.folder) || {}).effective : st.cur; return (eff && eff.templates) || []; });
    const ndNumbered = computed(() => !!(st.templates.find(x => x.id === st.nd?.template) || {}).numbered);
    const ndPath = computed(() => (st.nd ? (st.nd.pathTouched ? st.nd.path : `${st.cur.path}/${st.nd.folder ? st.nd.folder + '/' : ''}${ndNumbered.value ? 'NNNN-' : ''}${slug(st.nd.title || t('dc.nd.titlePh'))}.md`) : ''));
    const ndFiles = computed(() => (st.nd && st.nd.title.trim() ? [{ path: ndPath.value, kind: 'add' }] : []));
    async function createDoc(commit = true) {
      if (!st.nd.title.trim()) return;
      const r = await api.documentationDocNew(st.cur.id, st.nd.folder, { title: st.nd.title, template: st.nd.template, path: st.nd.pathTouched ? st.nd.path : '', commit });
      if (!r.ok) { say(t('dc.err.' + (['exists', 'outside', 'name'].includes(r.error) ? r.error : 'other')), true); return; }
      st.page = 'type'; await reloadType(); if (st.nd.folder) st.open[st.nd.folder] = true; st.sel = { kind: 'doc', id: r.id }; await openDoc(r.id); say(t('dc.doc.added') + done(r));
    }

    // ── panels: fold, drag the widths (remembered per Doku-Typ) ──
    function remember() { const lay = loadLocal(LAYOUT, {}) || {}; if (st.cur) lay[st.cur.id] = { fold: st.fold, widths: st.widths }; storeLocal(LAYOUT, lay); }
    function toggleFold(k) { st.fold[k] = !st.fold[k]; remember(); }
    let drag = null;
    function startDrag(which, e) { drag = { which, x: e.clientX, w: st.widths[which] }; e.preventDefault(); }
    function onMove(e) { if (!drag) return; const dx = e.clientX - drag.x; st.widths[drag.which] = Math.max(180, Math.min(520, drag.w + (drag.which === 'tree' ? dx : -dx))); }
    function onUp() { if (drag) { drag = null; remember(); } }
    onMounted(() => { window.addEventListener('mousemove', onMove); window.addEventListener('mouseup', onUp); });
    onBeforeUnmount(() => { window.removeEventListener('mousemove', onMove); window.removeEventListener('mouseup', onUp); });
    const cols = computed(() => [st.fold.tree ? '44px' : st.widths.tree + 'px', '6px', 'minmax(0, 1fr)', '6px', st.fold.chg ? '44px' : st.widths.chg + 'px'].join(' '));
    const readCols = computed(() => `${st.widths.tree}px 6px minmax(0, 1fr) 220px`);

    async function saveAsPreset() {
      const r = await api.documentationPreset(st.cur.id, st.presetName);
      st.presetName = null;
      if (!r.ok) { say(t('dc.err.other'), true); return; }
      await load(); say(t('dc.preset.saved') + done(r));
    }
    const aiLabel = a => t('dc.ai.' + (a || 'inherit'));
    // a page with a changed form says so (design standard D): the editor, a new Doku-Typ, a new document
    const ntDirty = computed(() => st.page === 'newType' && (!!st.nt.name.trim() || !!st.nt.description.trim() || !!st.nt.source.trim()));
    const ndDirty = computed(() => st.page === 'newDoc' && !!st.nd && !!st.nd.title.trim());
    useUnsaved(() => (st.page === 'type' && st.mode === 'edit' && changes.value.length > 0) || ntDirty.value || ndDirty.value);
    // Zurück from a template goes where it was opened: the Doku-Typ or a folder (design standard B: „‹ Ziel“)
    const tplFrom = computed(() => { const f = st.sel && st.sel.from; if (!f || f.kind === 'type') return st.draft ? st.draft.type.name || st.cur.name : ''; const n = findNode(f.id); return n ? n.name : f.id; });
    async function backToDoc() { if (await leaveOk()) st.page = 'type'; }
    const links = computed(() => (st.cur && st.cur.links) || []);

    return { del, askType, askDoc, askFolder, delText, doDelete, folderFull, load, I18n, t, tw, st, KINDS, ntFiles, ntOk, chgFiles, commitLine, treeKids, moveMarks, pendingOf, dropPending, ndFiles, tplFrom, backToDoc, selDraft, tplName, openNewType, ntPreset, ntPath, createType: guard(createType), openType: guard(openType), back, pick: guard(pick), pickType, folders, selFolder, docFolder, bodyHtml,
      folderDraft, changes, saveAll: guard(saveAll), discard, setMode, docTpl, docGroups, onDocText, addChoice, addTemplate, dropTemplate, editTemplate, newTemplate, tplDraft, tplLabel,
      setKind, listText, fromText, swap, tplPreview, startAdd, confirmAdd, dropOn, openNewDoc, ndOffer, ndNumbered, ndPath, createDoc: guard(createDoc),
      toggleFold, startDrag, cols, readCols, saveAsPreset: guard(saveAsPreset), aiLabel, links, findNode };
  },
  template: `
  <section class="ag dc">
    <p v-if="st.error" class="err" role="alert"><b>{{ st.error }}</b> <button class="link" type="button" @click="load">{{ t('me.reload') }}</button></p>

    <!-- all Doku-Typen, as boxes („Bücher“, decision of the user); head · search with „+“ · books · Zuletzt geändert -->
    <template v-if="st.page === 'list'">
      <PageHead :title="t('dc.title')" :text="t('me.dc.sub')">
        <span v-if="!st.loading" class="hintline">{{ t('dc.count', { n: st.types.length, d: st.types.reduce((a, x) => a + x.count, 0) }) }} · <code>{{ st.config.root }}/</code></span>
      </PageHead>
      <SearchBar v-model="st.q" data-anleitung="docs.search" :placeholder="t('dc.search')" :add="t('me.dc.add')" anleitung="docs.new" @add="openNewType()" />
      <div v-if="st.hits" class="dc-hits">
        <button v-for="h in st.hits" :key="h.type + h.id" class="dc-hit" type="button" @click="openType(h.type).then(() => pick({ kind: 'doc', id: h.id }))"><b>{{ h.name }}</b><small>{{ h.typeName }} · {{ h.id }}</small><span>{{ h.snippet }}</span></button>
        <p v-if="!st.hits.length" class="tf-empty framed">{{ t('dc.search.none') }}</p>
      </div>
      <StateLine v-else-if="st.loading" loading framed />
      <template v-else>
        <div v-if="!st.types.length" class="tf-empty framed me-start">
          <b>{{ t('dc.start.title') }}</b><span>{{ t('me.dc.start') }}</span>
          <span class="row"><button class="btn" type="button" @click="openNewType('dev')">{{ t('dc.start.offer') }}</button><button class="btn" type="button" @click="openNewType('empty', 'ref')">{{ t('dc.start.ref') }}</button></span>
        </div>
        <div v-else class="dc-books">
          <button v-for="b in st.types" :key="b.id" class="dc-book" :class="{ ref: b.ref }" type="button" :data-anleitung="b === st.types[0] ? 'docs.book' : null" @click="openType(b.id)">
            <span class="dc-bt"><b>{{ b.name }}</b><span>{{ b.ref && !b.refLocal ? '↗' : t('dc.docs', { n: b.count }) }}</span></span>
            <p v-if="b.description">{{ b.description }}</p>
            <span v-if="b.folders.length" class="dc-subs"><span v-for="f in b.folders" :key="f">{{ f }}</span></span>
            <span class="dc-foot"><code>{{ b.ref ? b.source : b.path + '/' }}</code><span v-if="b.ref" class="ag-tag">{{ t('dc.ref') }}</span><span v-else-if="b.ai === 'all'" class="ag-tag acc">{{ t('pd.ai') }}</span></span>
          </button>
        </div>
        <div v-if="st.recent.length" class="locks" data-anleitung="docs.recent">
          <h4>{{ t('dc.recent') }}</h4>
          <button v-for="r in st.recent" :key="r.path" class="ag-item ai pi-row" type="button" @click="openType(r.type).then(() => pick({ kind: 'doc', id: r.id }))"><PuzzleIcon kind="docs" :id="r.path" /><span class="ag-nm">{{ r.name }}</span><span class="ag-pa">{{ r.path }}</span><span class="ag-tx">{{ r.date }} · {{ r.who }} · {{ r.what }}</span></button>
        </div>
      </template>
      <p v-if="st.msg && st.bad" class="err" role="alert"><b>{{ st.msg }}</b></p>
      <p v-else-if="st.msg" class="note" role="status">{{ st.msg }}</p>
    </template>

    <!-- a new Doku-Typ (design standard A Neu): form · „So entsteht es“ (stays, decision of the user) above the panel -->
    <template v-else-if="st.page === 'newType'">
      <PageHead :title="t('dc.nt.title')" :text="t('dc.nt.text')" :back="t('dc.title')" @back="back" />
      <div class="me-two">
        <div class="md-nform dc-nform">
          <div class="md-nf"><span id="dc-nt-where" class="md-nl">{{ t('dc.nt.where') }}</span>
            <span class="seg" role="radiogroup" aria-labelledby="dc-nt-where"><button type="button" role="radio" :aria-checked="String(st.nt.where === 'here')" @click="st.nt.where = 'here'">{{ t('dc.here') }}</button><button type="button" role="radio" :aria-checked="String(st.nt.where === 'ref')" @click="st.nt.where = 'ref'">{{ t('dc.refRo') }}</button></span></div>
          <div v-if="st.nt.where === 'here'" class="md-nf"><span class="md-nl">{{ t('dc.nt.preset') }}</span>
            <div class="dc-presets"><button v-for="p in st.presets" :key="p.id" type="button" :aria-pressed="String(st.nt.preset === p.id)" @click="st.nt.preset = p.id"><b>{{ p.name }}</b><small>{{ p.id === 'empty' ? p.description : (p.folders || []).map(f => f.name).join(', ') || p.description }}</small></button></div>
            <small class="hintline">{{ t('dc.nt.preset.hint') }}</small></div>
          <div class="md-nf"><label class="md-nl" for="dc-nt-name">{{ t('ag.f.name') }}</label><input id="dc-nt-name" v-model="st.nt.name" class="inp" :placeholder="t('dc.nt.namePh')" @input="st.nt.named = true"></div>
          <div class="md-nf"><label class="md-nl" for="dc-nt-desc">{{ t('dc.for') }}</label><input id="dc-nt-desc" v-model="st.nt.description" class="inp" :placeholder="t('dc.for.ph')"></div>
          <div class="md-nf"><label class="md-nl" for="dc-nt-path">{{ t('dc.path') }}</label><input id="dc-nt-path" class="inp mono" :value="ntPath" @input="st.nt.path = $event.target.value"><small class="hintline">{{ t('dc.nt.path.hint', { root: st.config.root }) }}</small></div>
          <div v-if="st.nt.where === 'ref'" class="md-nf"><label class="md-nl" for="dc-nt-src">{{ t('dc.source') }}</label><input id="dc-nt-src" v-model="st.nt.source" class="inp mono" placeholder="https://… oder ../anderes-repo/docs"><small class="hintline">{{ t('dc.source.hint') }}</small></div>
          <p v-if="st.msg && st.bad" class="err" role="alert"><b>{{ st.msg }}</b> <span>{{ t('me.err.path') }}</span></p>
        </div>
        <div class="me-side">
          <div class="md-nf"><span class="md-nl">{{ t('dc.nt.result') }}</span>
            <pre class="dc-prev">{{ ntPath }}/
├── DOCS.md{{ st.nt.where === 'ref' ? '   (' + (st.nt.source || '…') + ')' : '' }}<template v-if="st.nt.where === 'here'"><template v-for="f in (ntPreset.folders || [])" :key="f.path">
├── {{ f.path }}/AREA.md   {{ f.templates && f.templates.length ? f.templates.map(tplName).join(', ') : '' }}</template></template></pre></div>
          <ChangePanel :files="ntOk ? ntFiles : []" :input="st.nt" :dirty="ntOk" :saving="st.saving" only @save="createType(true)" @save-only="createType(false)" @cancel="back">
            <code v-if="ntOk" class="sk-commit">git commit -m "trinity: {{ tw('cm.doc.type', { name: st.nt.name.trim() }) }}"</code>
          </ChangePanel>
        </div>
      </div>
    </template>

    <!-- a new document: Zurück to its Doku-Typ, the template as a select (like Neues Modul), form · panel -->
    <template v-else-if="st.page === 'newDoc' && st.cur && st.nd">
      <PageHead :title="t('dc.nd.title')" :text="t('dc.nd.text', { where: st.cur.name + (st.nd.folder ? ' › ' + ((folders.find(f => f.id === st.nd.folder) || {}).way || st.nd.folder) : '') })" :back="st.cur.name" @back="st.page = 'type'" />
      <div class="me-two">
        <div class="md-nform dc-nform">
          <div class="md-nf"><label class="md-nl" for="dc-nd-tpl">{{ t('md.template') }}</label>
            <select id="dc-nd-tpl" v-model="st.nd.template" class="inp"><option v-for="id in ndOffer" :key="id" :value="id">{{ tplName(id) }}</option><option value="">{{ t('pd.tpl.none') }}</option></select>
            <small class="hintline">{{ t('dc.nd.tpl.hint') }}</small></div>
          <div class="md-nf"><label class="md-nl" for="dc-nd-t">{{ t('dc.nd.titleL') }}</label><input id="dc-nd-t" v-model="st.nd.title" class="inp" :placeholder="t('dc.nd.titlePh')"></div>
          <div class="md-nf"><label class="md-nl" for="dc-nd-f">{{ t('dc.folder') }}</label>
            <select id="dc-nd-f" v-model="st.nd.folder" class="inp"><option value="">{{ st.cur.name }}</option><option v-for="f in folders" :key="f.id" :value="f.id">{{ st.cur.name }} › {{ f.way }}</option></select></div>
          <div class="md-nf"><label class="md-nl" for="dc-nd-p">{{ t('dc.path') }}</label><input id="dc-nd-p" class="inp mono" :value="ndPath" @input="st.nd.path = $event.target.value; st.nd.pathTouched = true">
            <small class="hintline">{{ ndNumbered ? t('dc.nd.numbered') : t('dc.nd.path.hint') }}</small></div>
          <p v-if="st.msg && st.bad" class="err" role="alert"><b>{{ st.msg }}</b> <span>{{ t('me.err.path') }}</span></p>
        </div>
        <ChangePanel :files="ndFiles" :input="st.nd" :dirty="!!st.nd.title.trim()" :saving="st.saving" only @save="createDoc(true)" @save-only="createDoc(false)" @cancel="st.page = 'type'">
          <code v-if="st.nd.title.trim()" class="sk-commit">git commit -m "trinity: {{ tw('cm.doc.doc', { name: st.nd.title.trim(), type: st.cur.name }) }}"</code>
        </ChangePanel>
      </div>
    </template>

    <!-- one Doku-Typ -->
    <template v-else-if="st.page === 'type' && st.cur">
      <PageHead :title="st.cur.name" :back="t('dc.title')" @back="back">
        <p class="hintline">{{ st.cur.description }}<template v-for="l in links" :key="l.url"> · <a class="pj-path" :href="l.url" target="_blank" rel="noopener">{{ l.label || l.url }} ↗</a></template><template v-if="st.cur.ref"> · {{ t('dc.ref') }}: <a class="pj-path" v-if="/^[a-z]+:\\/\\//i.test(st.cur.source)" :href="st.cur.source" target="_blank" rel="noopener">{{ st.cur.source }} ↗</a><code v-else>{{ st.cur.source }}</code></template></p>
        <template #actions>
          <button v-if="st.mode === 'read' && !st.cur.ref" class="ag-add" type="button" :title="t('me.pd.add')" :aria-label="t('me.pd.add')" @click="openNewDoc">+</button>
          <SegButton v-if="!st.cur.project" @click="askType">{{ t('del.type') }}</SegButton>
          <span class="seg" role="radiogroup" :aria-label="t('me.mode')"><button type="button" role="radio" :aria-checked="String(st.mode === 'read')" @click="setMode('read')">{{ t('dc.read') }}</button><button type="button" role="radio" :aria-checked="String(st.mode === 'edit')" @click="setMode('edit')">{{ t('md.edit') }}</button></span>
        </template>
      </PageHead>

      <DeleteAsk v-if="del.what === 'type'" :del="del" :question="delText" @yes="doDelete()" />

      <!-- read -->
      <div v-if="st.mode === 'read'" class="dc-reader" :style="{ gridTemplateColumns: readCols }">
        <div class="dc-tree">
          <button type="button" class="dc-node root" :class="{ on: !st.sel }" @click="pickType">{{ st.cur.name }}</button>
          <DocNode v-for="n in st.cur.children" :key="n.id" :n="n" :depth="1" :sel="st.sel" :open="st.open" @pick="pick" />
          <p v-if="!st.cur.children.length" class="hintline dc-pad">{{ st.cur.ref && !st.cur.refLocal ? t('dc.ref.web') : t('dc.empty') }}</p>
        </div>
        <div class="dc-grip" @mousedown="startDrag('tree', $event)"></div>
        <div class="dc-mid">
          <DeleteAsk v-if="del.what === 'doc'" :del="del" :question="delText" @yes="doDelete()" />
          <DeleteAsk v-if="del.what === 'folder'" :del="del" :question="delText" :yes="folderFull ? t('del.folder.all') : t('ds.delete')" :third="folderFull ? t('del.folder.only') : ''" @yes="doDelete(true)" @third="doDelete(false)" />
          <template v-if="st.doc">
            <div class="dc-meta"><span v-if="st.doc.template" class="ag-tag">{{ tplName(st.doc.template) }}</span><code>{{ st.doc.path }}</code></div>
            <div class="sk-md dc-body" v-html="bodyHtml"></div>
          </template>
          <template v-else-if="selFolder">
            <div class="dc-meta"><span class="ag-tag">{{ t('dc.folder') }}</span><code>{{ st.cur.path }}/{{ selFolder.id }}/AREA.md</code></div>
            <p class="dc-lede">{{ selFolder.description }}</p>
            <div class="dc-ovw"><button v-for="c in selFolder.children" :key="c.id" class="dc-sub" type="button" @click="pick(c)"><b>{{ c.name }}</b><small>{{ c.kind === 'folder' ? (c.description || t('dc.folder')) + ' · ' + t('dc.docs', { n: c.count }) : (c.template ? tplName(c.template) : t('dc.doc')) }}</small></button>
              <p v-if="!selFolder.children.length" class="hintline">{{ t('dc.empty') }}</p></div>
          </template>
          <template v-else>
            <div class="dc-meta"><span class="ag-tag">{{ t('dc.type') }}</span><code>{{ st.cur.path }}/DOCS.md</code></div>
            <p class="dc-lede">{{ st.cur.description }}</p>
            <div class="dc-ovw"><button v-for="c in st.cur.children" :key="c.id" class="dc-sub" type="button" @click="pick(c)"><b>{{ c.name }}</b><small>{{ c.kind === 'folder' ? (c.description || t('dc.folder')) + ' · ' + t('dc.docs', { n: c.count }) : (c.template ? tplName(c.template) : t('dc.doc')) }}</small></button></div>
            <p v-if="st.cur.ref && !st.cur.refLocal" class="hintline">{{ t('dc.ref.web') }} <a class="pj-path" :href="st.cur.source" target="_blank" rel="noopener">{{ t('dc.ref.open') }} ↗</a></p>
          </template>
        </div>
        <div class="dc-side">
          <template v-if="st.doc">
            <div v-if="st.doc.headings.length"><b>{{ t('dc.onPage') }}</b><span v-for="h in st.doc.headings" :key="h">{{ h }}</span></div>
            <div v-if="st.doc.history.length"><b>{{ t('pj.view.hist') }}</b><span v-for="(h, i) in st.doc.history.slice(0, 5)" :key="i">{{ h.date }} · {{ h.what }}</span></div>
          </template>
          <div v-if="st.usedBy.length"><b>{{ t('rl.usedBy') }}</b><span v-for="u in st.usedBy" :key="u.kind + u.name">{{ u.name }} · {{ t('dp.kind.' + u.kind) }}</span></div>
          <div v-if="st.doc && !st.cur.ref"><button class="link del-doc" type="button" @click="askDoc">{{ t('del.doc') }}</button></div>
          <div v-else-if="selFolder && !st.cur.ref"><button class="link del-doc" type="button" @click="askFolder">{{ t('del.folder') }}</button></div>
          <template v-if="!st.doc">
            <div><b>{{ t('dc.templates.here') }}</b><span>{{ ((selFolder ? selFolder.effective.templates : st.cur.templates) || []).map(tplName).join(' · ') || '–' }}</span></div>
            <div><b>{{ t('dc.ai') }}</b><span>{{ aiLabel(selFolder ? selFolder.effective.ai : st.cur.ai) }}</span></div>
          </template>
        </div>
      </div>

      <!-- edit -->
      <div v-else class="dc-editor" :style="{ gridTemplateColumns: cols }">
        <div v-if="st.fold.tree" class="dc-rail"><button type="button" :aria-label="t('dc.tree.open')" :title="t('dc.tree.open')" @click="toggleFold('tree')">▸</button><span>{{ t('dc.tree') }}</span></div>
        <div v-else class="dc-tree">
          <div class="dc-ph"><b>{{ t('dc.tree') }}</b><button type="button" :aria-label="t('dc.fold')" :title="t('dc.fold')" @click="toggleFold('tree')">◂</button></div>
          <button type="button" class="dc-node root" :class="{ on: st.sel && st.sel.kind === 'type' }" @dragover.prevent @drop.prevent="dropOn($event.dataTransfer.getData('text/plain'), '')" @click="pickType">▤ {{ st.cur.name }}</button>
          <DocNode v-for="n in treeKids" :key="n.id" :n="n" :depth="1" :sel="st.sel" :open="st.open" :edit="!st.cur.ref" :marks="moveMarks" @pick="pick" @drop="dropOn" />
          <template v-if="!st.cur.ref">
            <div v-if="st.add" class="dc-addf"><input id="dc-add-name" v-model="st.add.name" class="inp" :placeholder="st.add.kind === 'folder' ? t('dc.folder.ph') : t('dc.nd.titlePh')" @keydown.enter.prevent="confirmAdd" @keydown.esc="st.add = null">
              <small class="hintline">{{ t('dc.add.in', { where: st.add.parent ? ((folders.find(f => f.id === st.add.parent) || {}).way || st.add.parent) : st.cur.name }) }}</small>
              <div class="row"><button class="btn" type="button" @click="st.add = null">{{ t('tpl.cancel') }}</button><button class="btn primary" type="button" :disabled="!st.add.name.trim()" @click="confirmAdd">{{ t('md.create') }}</button></div></div>
            <div v-else class="dc-tadd"><button type="button" @click="startAdd('folder')">+ {{ t('dc.folder') }}</button><button type="button" @click="startAdd('doc')">+ {{ t('dc.doc') }}</button></div>
            <p class="hintline dc-pad">{{ t('dc.drag') }}</p>
            <p v-if="st.draft && (st.draft.adds.length || st.draft.moves.length)" class="hintline dc-pad">{{ t('me.dc.pending') }}</p>
          </template>
        </div>
        <div class="dc-grip" @mousedown="startDrag('tree', $event)"></div>

        <div class="dc-pane">
          <!-- something added in the tree, not made yet -->
          <template v-if="st.sel && st.sel.pending && pendingOf(st.sel.id)">
            <div class="dc-eh"><h4>{{ pendingOf(st.sel.id).name }}</h4><span>{{ t(st.sel.kind === 'folder' ? 'dc.folder' : 'dc.doc') }} · {{ st.cur.path }}/{{ st.sel.id }}</span></div>
            <div class="locks"><h4>{{ t('sk.chg.add') }}</h4>
              <div class="q-row"><p class="hintline">{{ t('me.dc.pending') }}</p>
                <div class="row"><button class="btn" type="button" @click="dropPending(st.sel.id)">{{ t('me.dc.pending.drop') }}</button></div></div></div>
          </template>

          <!-- the Doku-Typ -->
          <template v-else-if="st.sel && st.sel.kind === 'type'">
            <div class="dc-eh"><h4>{{ st.draft.type.name || st.cur.name }}</h4><span>{{ t('dc.type') }} · {{ st.cur.path }}/DOCS.md</span></div>
            <div class="locks"><h4>{{ t('dc.box.type') }}</h4>
              <div class="q-row"><span class="q-l">{{ t('ag.f.name') }}</span><input id="dc-t-name" v-model="st.draft.type.name" class="inp"></div>
              <div class="q-row"><span class="q-l">{{ t('dc.for') }}</span><textarea id="dc-t-desc" v-model="st.draft.type.description" class="inp" rows="2"></textarea></div>
              <div class="q-row"><span class="q-l">{{ t('dc.path') }}</span><input id="dc-t-path" v-model="st.draft.type.path" class="inp mono"><small class="hintline">{{ t('dc.path.move') }}</small></div>
              <div class="q-row"><span class="q-l">{{ t('dc.nt.where') }}</span>
                <span class="seg" role="radiogroup"><button type="button" role="radio" :aria-checked="String(!st.cur.ref && !st.draft.type.source)" :disabled="st.cur.ref" @click="st.draft.type.source = ''">{{ t('dc.here') }}</button><button type="button" role="radio" :aria-checked="String(!!st.cur.ref || !!st.draft.type.source)" :disabled="!st.cur.ref && st.cur.count > 0" @click="st.draft.type.source = st.draft.type.source || 'https://'">{{ t('dc.refRo') }}</button></span>
                <input v-if="st.cur.ref || st.draft.type.source" v-model="st.draft.type.source" class="inp mono" :aria-label="t('dc.source')"><small v-if="st.cur.ref || st.draft.type.source" class="hintline">{{ t('dc.source.hint') }}</small></div>
            </div>
            <div class="locks"><h4>{{ t('dc.links') }}<span>{{ t('dc.links.hint') }}</span></h4>
              <div class="q-row"><div v-for="(l, i) in st.draft.type.links" :key="i" class="dc-link"><input v-model="l.label" class="inp" :placeholder="t('dc.link.label')"><input v-model="l.url" class="inp mono" placeholder="https://…"><button class="link" type="button" :aria-label="t('rl.drop')" @click="st.draft.type.links.splice(i, 1)">✕</button></div>
                <button class="link" type="button" style="justify-self:start" @click="st.draft.type.links.push({ label: '', url: '' })">+ {{ t('dc.link') }}</button></div>
            </div>
            <div v-if="!st.cur.ref" class="locks"><h4>{{ t('dc.tpl.type') }}<span>{{ t('dc.tpl.type.hint') }}</span></h4>
              <div class="q-row">
                <div v-for="id in st.draft.type.templates" :key="id" class="dc-tplr"><span><b>{{ tplLabel(id) }}</b> <small v-if="st.draft.type.default === id">{{ t('dc.tpl.std') }}</small><button v-else class="link" type="button" @click="st.draft.type.default = id">{{ t('dc.tpl.makeStd') }}</button></span><span><button class="link" type="button" @click="editTemplate(id)">{{ t('md.edit') }}</button> <button class="link" type="button" :aria-label="t('rl.drop')" @click="dropTemplate(st.draft.type, id)">✕</button></span></div>
                <div class="dc-tpladd"><select v-model="st.tplAdd" class="inp" :aria-label="t('dc.tpl.pick')" @change="addTemplate(st.draft.type, st.tplAdd)"><option value="">{{ t('dc.tpl.pick') }}</option><option v-for="x in st.templates.filter(x => !st.draft.type.templates.includes(x.id))" :key="x.id" :value="x.id">{{ x.name }}</option></select><button class="link" type="button" @click="newTemplate(st.draft.type)">+ {{ t('dc.tpl.new') }}</button></div>
              </div>
            </div>
            <div class="locks"><h4>{{ t('dc.ai') }}</h4><div class="q-row"><select v-model="st.draft.type.ai" class="inp"><option value="all">{{ t('dc.ai.all') }}</option><option value="need">{{ t('dc.ai.need') }}</option><option value="no">{{ t('dc.ai.no') }}</option></select></div></div>
            <div class="locks"><h4>{{ t('dc.lang') }}</h4>
              <div class="q-row"><select id="dc-lang" v-model="st.draft.type.language" class="inp"><option value="">{{ t('dc.lang.work') }}</option><option v-for="l in I18n.state.languages" :key="l.code" :value="l.code">{{ l.name }}</option></select></div>
              <div class="q-row"><span class="q-l">{{ t('dc.lang.also') }}</span><div class="ag-chipset"><button v-for="l in I18n.state.languages.filter(x => x.code !== st.draft.type.language)" :key="l.code" type="button" role="checkbox" :aria-checked="String(st.draft.type.also.includes(l.code))" @click="st.draft.type.also = st.draft.type.also.includes(l.code) ? st.draft.type.also.filter(c => c !== l.code) : [...st.draft.type.also, l.code]">{{ l.name }}</button></div></div>
              <small class="hintline hk-pad">{{ t('dc.lang.hint') }}</small></div>
            <div v-if="!st.cur.ref" class="row">
              <template v-if="st.presetName !== null"><input v-model="st.presetName" class="inp" :placeholder="t('dc.preset.ph')" style="max-width:260px"><button class="btn" type="button" :disabled="!st.presetName.trim()" @click="saveAsPreset">{{ t('ag.save') }}</button><button class="link" type="button" @click="st.presetName = null">{{ t('tpl.cancel') }}</button></template>
              <button v-else class="link" type="button" @click="st.presetName = st.cur.name">{{ t('dc.preset.save') }}</button>
            </div>
          </template>

          <!-- a folder -->
          <template v-else-if="st.sel && st.sel.kind === 'folder' && selFolder && selDraft">
            <div class="dc-eh"><h4>{{ selDraft.name }}</h4><span>{{ t('dc.folder') }} · {{ st.cur.path }}/{{ st.sel.id }}/AREA.md</span></div>
            <div class="locks"><h4>{{ t('dc.box.folder') }}</h4>
              <div class="q-row"><span class="q-l">{{ t('ag.f.name') }}</span><input id="dc-f-name" v-model="selDraft.name" class="inp"></div>
              <div class="q-row"><span class="q-l">{{ t('dc.for') }}</span><input id="dc-f-desc" v-model="selDraft.description" class="inp"></div>
              <div class="q-row"><span class="q-l">{{ t('dc.path') }}</span><div class="dc-pathrow"><code>{{ st.cur.path }}/</code><input v-model="selDraft.path" class="inp mono"></div><small class="hintline">{{ t('dc.path.moveF') }}</small></div>
            </div>
            <div class="locks"><h4>{{ t('dc.tpl.folder') }}</h4>
              <div class="q-row">
                <span class="me-cbl"><button class="cb" type="button" role="checkbox" :aria-checked="String(!selDraft.templates.length)" @click="!selDraft.templates.length ? addTemplate(selDraft, (selFolder.effective.templates[0] || '')) : (selDraft.templates = [], selDraft.default = '')"></button>{{ t('dc.tpl.inherit') }}<template v-if="!selDraft.templates.length && selFolder.effective.templates.length"> ({{ selFolder.effective.templates.map(tplLabel).join(', ') }})</template></span>
                <template v-if="selDraft.templates.length">
                  <div v-for="id in selDraft.templates" :key="id" class="dc-tplr"><span><b>{{ tplLabel(id) }}</b> <small v-if="selDraft.default === id">{{ t('dc.tpl.std') }}</small><button v-else class="link" type="button" @click="selDraft.default = id">{{ t('dc.tpl.makeStd') }}</button></span><span><button class="link" type="button" @click="editTemplate(id)">{{ t('md.edit') }}</button> <button class="link" type="button" :aria-label="t('rl.drop')" @click="dropTemplate(selDraft, id)">✕</button></span></div>
                </template>
                <div class="dc-tpladd"><select v-model="st.tplAdd" class="inp" :aria-label="t('dc.tpl.pick')" @change="addTemplate(selDraft, st.tplAdd)"><option value="">{{ t('dc.tpl.pick') }}</option><option v-for="x in st.templates.filter(x => !selDraft.templates.includes(x.id))" :key="x.id" :value="x.id">{{ x.name }}</option></select><button class="link" type="button" @click="newTemplate(selDraft)">+ {{ t('dc.tpl.new') }}</button></div>
                <small class="hintline">{{ t('dc.tpl.below') }}</small>
              </div>
            </div>
            <div class="locks"><h4>{{ t('dc.ai') }}</h4><div class="q-row"><select v-model="selDraft.ai" class="inp"><option value="">{{ t('dc.ai.inherit') }}</option><option value="all">{{ t('dc.ai.all') }}</option><option value="need">{{ t('dc.ai.need') }}</option><option value="no">{{ t('dc.ai.no') }}</option></select></div></div>
          </template>

          <!-- a document -->
          <template v-else-if="st.sel && st.sel.kind === 'doc' && st.doc">
            <div class="dc-eh"><h4>{{ st.doc.name }}</h4><span>{{ st.doc.template ? tplName(st.doc.template) + ' · ' : '' }}{{ st.doc.path }}</span></div>
            <p v-if="st.doc.readOnly" class="pd-note">{{ t('dc.ro') }}</p>
            <template v-else-if="st.docData[st.sel.id] && docTpl">
              <FieldGroups :groups="docGroups" :data="st.docData[st.sel.id]" editing :open="st.fopen" :tpl-name="docTpl.name" doc @add-choice="addChoice" />
              <div class="locks"><h4>{{ st.doc.id.split('/').pop() }}<span>{{ t('pd.raw.short') }}</span></h4><div class="q-row"><textarea v-model="st.draft.docs[st.sel.id]" class="ag-body md-text" rows="14" spellcheck="false" @input="onDocText(st.sel.id)"></textarea></div></div>
            </template>
            <div v-else class="locks"><h4>{{ st.doc.id.split('/').pop() }}</h4><div class="q-row"><textarea v-model="st.draft.docs[st.sel.id]" class="ag-body md-text" rows="22" spellcheck="false"></textarea></div></div>
          </template>

          <!-- a template -->
          <template v-else-if="tplDraft">
            <button class="link back-link" type="button" @click="st.sel = st.sel.from || { kind: 'type', id: '' }"><span aria-hidden="true">‹</span> {{ tplFrom }}</button>
            <div class="dc-eh"><h4>{{ t('dc.tpl') }}: {{ tplDraft.template.name }}</h4><span>{{ tplDraft.was ? '' : t('dc.tpl.isNew') }}</span></div>
            <div class="locks"><h4>{{ t('dc.tpl') }}</h4>
              <div class="q-row"><span class="q-l">{{ t('ag.f.name') }}</span><input v-model="tplDraft.template.name" class="inp"></div>
              <div class="q-row"><span class="q-l">{{ t('ag.f.desc') }}</span><input v-model="tplDraft.template.description" class="inp"></div>
              <div class="q-row"><span class="me-cbl"><button class="cb" type="button" role="checkbox" :aria-checked="String(!!tplDraft.template.numbered)" @click="tplDraft.template.numbered = !tplDraft.template.numbered"></button>{{ t('dc.tpl.numbered') }}</span></div>
            </div>
            <div v-for="(g, gi) in tplDraft.template.groups" :key="gi" class="locks">
              <h4><input v-model="g.name" class="inp dc-gname" :aria-label="t('mdt.group.name')"><span><button class="link" type="button" @click="swap(tplDraft.template.groups, gi, gi - 1)">↑</button> <button class="link" type="button" @click="swap(tplDraft.template.groups, gi, gi + 1)">↓</button> <button class="link" type="button" @click="tplDraft.template.groups.splice(gi, 1)">✕</button></span></h4>
              <div v-for="(f, fi) in g.fields" :key="fi" class="q-row">
                <div class="dc-frow"><input v-model="f.name" class="inp" :aria-label="t('mdt.field.name')"><select class="inp" :value="f.kind" :aria-label="t('mdt.field.kind')" @change="setKind(f, $event.target.value)"><option v-for="k in KINDS" :key="k" :value="k">{{ t('mdt.kind.' + k) }}</option></select>
                  <span><button class="link" type="button" @click="swap(g.fields, fi, fi - 1)">↑</button> <button class="link" type="button" @click="swap(g.fields, fi, fi + 1)">↓</button> <button class="link" type="button" @click="g.fields.splice(fi, 1)">✕</button></span></div>
                <input v-model="f.hint" class="inp mdt-hint" :placeholder="t('mdt.hint.ph')">
                <input v-if="f.kind === 'choice'" class="inp" :value="listText(f.values)" :placeholder="t('dc.tpl.values')" @change="f.values = fromText($event.target.value)">
                <input v-if="f.kind === 'list'" class="inp" :value="listText(f.columns)" :placeholder="t('dc.tpl.columns')" @change="f.columns = fromText($event.target.value)">
              </div>
              <button class="item add" type="button" @click="g.fields.push({ id: '', name: t('dc.tpl.field'), kind: 'section' })">+ {{ t('mdt.field.add') }}</button>
            </div>
            <button class="item add mdt-boxed" type="button" @click="tplDraft.template.groups.push({ name: t('dc.tpl.group'), fields: [] })">+ {{ t('mdt.group.add') }}</button>
            <div class="locks"><h4>{{ t('dc.tpl.preview') }}</h4><div class="q-row"><pre class="dc-prev">{{ tplPreview }}</pre></div></div>
          </template>
        </div>

        <div class="dc-grip" @mousedown="startDrag('chg', $event)"></div>
        <div v-if="st.fold.chg" class="dc-rail"><button type="button" :aria-label="t('dc.chg.open')" :title="t('dc.chg.open')" @click="toggleFold('chg')">◂</button><span>{{ t('sk.chg.title') }}</span><i v-if="changes.length">{{ changes.length }}</i></div>
        <div v-else class="dc-chg me-chg">
          <div class="dc-ph"><button type="button" :aria-label="t('dc.fold')" :title="t('dc.fold')" @click="toggleFold('chg')">▸</button></div>
          <ChangePanel :files="chgFiles" :input="st.draft" :dirty="changes.length > 0" :saving="st.saving" only @save="saveAll(true)" @save-only="saveAll(false)" @cancel="discard">
            <code v-if="changes.length" class="sk-commit">git commit -m "{{ commitLine }}"</code>
            <p v-if="st.msg && st.bad" class="err" role="alert"><b>{{ st.msg }}</b> <span>{{ t('me.err.retry') }}</span></p>
            <p v-else-if="st.msg" class="note" role="status">{{ st.msg }}</p>
          </ChangePanel>
        </div>
      </div>
      <p v-if="st.mode === 'read' && st.msg && st.bad" class="err" role="alert"><b>{{ st.msg }}</b></p>
      <p v-else-if="st.mode === 'read' && st.msg" class="note" role="status">{{ st.msg }}</p>
    </template>
  </section>`,
};
