import { reactive, computed, onMounted, onBeforeUnmount, nextTick, ref, watch } from 'vue';
import { t, tw } from '../core/i18n.js';
import { api } from '../core/api.js';
import { onLive } from '../core/live.js';
import { openSettings } from '../core/store.js';
import PageHead from './PageHead.js';
import ChangePanel from './ChangePanel.js';
import StateLine from './StateLine.js';
import { Icon } from './Icon.js';
import { useLayer } from '../core/layers.js';
import { useAnchor } from '../core/anchor.js';
import { useUnsaved } from '../core/leave.js';
import { usePageFrame } from '../core/frame.js';
import { mdToHtml, resolveRel } from '../core/markdown.js';

/**
 * Memory › Assets (engine/lib/assets.js, designs entwicklung/design/asset-bibliothek.html and
 * asset-container.html): everything in the folders the library shows — screenshots, diagrams,
 * links, videos, documents, and assets that lie elsewhere (a row with a URL in ASSETS.md) — by type
 * or by folder, with search, a task and a session filter. Folders you make are containers: a
 * sentence what goes in, whether the files are in git (git says it), hooks for what lands in it,
 * who writes the sentence per asset. A gallery (design entwicklung/design/asset-galerie.html):
 * hovering a tile shows a card with the picture, its sentence, task, folder and folds for the rest
 * (edit the sentence, used in, place and session, move); a click opens the whole screen for the
 * asset (← → for the next, Esc closes). Files dragged onto the page make the whole gallery the drop
 * area; a click on the drop strip makes it big and waits for Ctrl+V. They go where the rule for
 * "uploaded" says (into the folder shown, by folder).
 */
const CARD_DELAY = 350;   // ms before the card shows: passing over the tiles shows nothing
const CARD_W = 360;
// v = the file's change time: a changed file gets a new address, so the browser may keep each version (engine/ui.js sendFile)
const fileUrl = (p, v) => '/api/assets/file?path=' + encodeURIComponent(p) + (v ? '&v=' + encodeURIComponent(v) : '');
// tiles shown at first and added per step while scrolling: a large library does not load every picture at once
const PAGE = 40;
// a text artifact (Markdown, JSON) bigger than this is not read into the page; „Öffnen“ shows it
const TEXT_MAX = 2 * 1048576;
const pretty = raw => { try { return JSON.stringify(JSON.parse(raw), null, 2); } catch { return raw; } };
const base = p => String(p || '').split('/').pop();
const size = n => (n > 1048576 ? (n / 1048576).toFixed(1) + ' MB' : n > 1024 ? Math.round(n / 1024) + ' KB' : (n || 0) + ' B');
const isUrl = s => /^https?:\/\/\S+$/i.test(String(s || '').trim());
// a hash and the last number of a ticket's link: the name people know it by
const ticketLabel = u => { const m = /(\d+)\D*$/.exec(String(u || '')); return m ? '#' + m[1] : u; };
// the container's days for the copy after an upload: a number, ∞ (always), empty (as the type says)
const keepValue = s => { const v = String(s ?? '').trim(); if (!v) return ''; if (v === '∞' || /^(always|immer)$/i.test(v)) return 'always'; const n = Math.floor(+v); return Number.isFinite(n) && n >= 0 ? n : ''; };

// a sentence with its web addresses as parts ({ text } | { url }): shown as text and links, never as HTML
const URL_IN = /https?:\/\/[^\s<>"'\])]+/g;
function linkParts(s) {
  const text = String(s || ''), out = [];
  let at = 0;
  for (const m of text.matchAll(URL_IN)) {
    const url = m[0].replace(/[.,;:!?]+$/, '');
    if (m.index > at) out.push({ text: text.slice(at, m.index) });
    out.push({ url });
    at = m.index + url.length;
  }
  if (at < text.length) out.push({ text: text.slice(at) });
  return out;
}
// an address as people read it: without https://, long paths cut
const shortUrl = u => { const s = String(u || '').replace(/^https?:\/\/(www\.)?/i, ''); return s.length > 48 ? s.slice(0, 46) + '…' : s; };

const slugOf = s => String(s || '').toLowerCase().replace(/ä/g, 'ae').replace(/ö/g, 'oe').replace(/ü/g, 'ue').replace(/ß/g, 'ss').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'ordner';

import DeleteAsk from './DeleteAsk.js';
import { useDelete, askFor, runDelete } from '../core/delete.js';
export default {
  components: { DeleteAsk, PageHead, ChangePanel, StateLine, Icon },
  setup() {
    const st = reactive({
      inbox: false, upload: { waiting: [] }, uploading: false,
      loading: true, error: '', types: [], assets: [], folders: [], roots: [], git: {}, boxes: [], hooks: [], canWrite: false,
      view: 'type', folder: '', ftype: [], ftag: [], dd: '', tagNew: '', q: '', task: '', session: '', sel: null, msg: '', bad: false, busy: false, over: false, copied: '',
      form: '', box: null, link: null, desc: '', moveTo: '', tracked: [], trackedIn: '',
      card: null, cardOver: false, dragging: false, dropBig: false, addOpen: false,
      // a page shown large: its versions (commits) and the one shown ('' = as it is now)
      versions: [], version: '',
      // a text artifact shown large: its text ('' while loading) and how that went ('' | loading | ok | big | fail)
      text: '', textState: '',
      // a file above its type's limit on its way into git: the question where it goes ({ files, name, size, max, lfs })
      big: null,
      // a hosted workbench: the project around it ({ back: '..', name }) for folders shown with {host}/…, and the
      // workbench seen from there (page addresses go from the project's start folder, engine/lib/assets.js pagePart)
      beside: null, pageBase: '',
      // the sibling repos of place.yaml (engine/lib/siblings.js): their libraries, read only; sib = the one chosen by
      // type; sibPath / sibErr: where one lies on this computer, when it was not found
      siblings: [], sib: '', sibPath: '', sibErr: '',
      limit: PAGE,
      formStart: '', saving: false, gitSaved: false,
    });
    try { st.view = localStorage.getItem('trinity.assets.view') === 'folder' ? 'folder' : 'type'; } catch { /* default */ }
    function setView(v) { st.view = v; try { localStorage.setItem('trinity.assets.view', v); } catch { /* only now */ } if (v === 'folder') loadGit(); }
    // the git state of the folders: slow (git check-ignore per folder), so only for the folder view
    async function loadGit() {
      try { const r = await api.assetsGit(); if (r && r.git) st.git = r.git; } catch { /* the marks stay as they were */ }
    }
    // D step 3: a file in the internal's store opens through the workbench (the browser has no key)
    const hrefOf = a => (a && /\/api\/v1\/files\/f-[0-9a-f]{12}$/.test(String(a.url || '')) ? '/api/assets/internal?url=' + encodeURIComponent(a.url) : a && a.url);
    async function uploadNow() {
      st.uploading = true;
      try { await api.assetsUploadNow(); await load(); } catch (e) { st.error = e.message; }
      st.uploading = false;
    }
    async function keep(a) {
      try { await api.assetKeep({ file: a.url ? '' : a.file, url: a.url || '', name: label(a) }); st.card = null; await load(); } catch (e) { st.error = e.message; }
    }
    async function load() {
      try {
        const r = await api.assets(true);
        if (st.view === 'folder') loadGit();
        Object.assign(st, { siblings: r.siblings || [], beside: r.beside || null, pageBase: r.pageBase || '', upload: r.upload || { waiting: [] }, types: r.types || [], assets: r.assets || [], folders: r.folders || [], roots: r.roots || [], boxes: r.containers || [], hooks: r.assetHooks || [], canWrite: !!r.canWrite, error: '' });
        if (st.sel) select(st.assets.find(a => keyOf(a) === keyOf(st.sel)) || null);
      } catch (e) { st.error = e.message; } finally { st.loading = false; }
    }
    onMounted(load);
    onLive(load);
    const keyOf = a => (a.url ? a.file + '#' + a.url : a.file);
    const typeName = id => { const ty = st.types.find(x => x.id === id); return (ty && ty.name) || t('as.type.' + id); };
    const previewOf = a => (a.external ? 'far' : (st.types.find(x => x.id === a.type) || {}).preview || 'file');
    const inFolder = a => !st.folder || a.folder === st.folder || String(a.folder || '').startsWith(st.folder + '/');
    const inInbox = a => !!a.inbox && !(a.used || []).length;
    const inboxCount = computed(() => st.assets.filter(inInbox).length);
    // a sibling's assets only when it is chosen: by type with its chip, by folder with its folders; else the project's
    const shownHere = a => (st.view === 'folder' ? (st.folder ? inFolder(a) : !a.sibling) : st.sib ? a.sibling === st.sib : !a.sibling);
    const base0 = computed(() => st.assets.filter(a => shownHere(a) && (st.inbox ? inInbox(a) : !inInbox(a))));
    const ownCount = computed(() => st.assets.filter(a => !a.sibling).length);
    const counts = computed(() => { const c = {}; for (const a of base0.value) c[a.type] = (c[a.type] || 0) + 1; return c; });
    // the tags of what is shown here, most used first: a second row of filter chips
    const tagCounts = computed(() => { const c = {}; for (const a of base0.value) for (const x of a.tags || []) c[x] = (c[x] || 0) + 1; return Object.entries(c).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])); });
    // the filter row (as in Aufgaben, TaskFilter): Typ and Tags as menus with ticks, values in one menu mean „or“
    const typeOpts = computed(() => st.types.filter(x => counts.value[x.id] || st.ftype.includes(x.id)).map(x => ({ v: x.id, label: typeName(x.id), n: counts.value[x.id] || 0 })));
    const flip = name => { st.dd = st.dd === name ? '' : name; };
    const toggleIn = (list, v) => { const i = list.indexOf(v); if (i >= 0) list.splice(i, 1); else list.push(v); };
    const filtered = computed(() => !!(st.ftype.length || st.ftag.length || st.sib || st.inbox));
    function clearFilters() { st.ftype = []; st.ftag = []; st.sib = ''; st.inbox = false; st.dd = ''; }
    function pickSib(name) { st.sib = name; st.ftype = []; st.inbox = false; st.dd = ''; }
    const allTags = computed(() => [...new Set(st.assets.flatMap(a => a.tags || []))].sort());
    const tasks = computed(() => [...new Set(st.assets.filter(a => !a.sibling).map(a => a.task).filter(Boolean))].sort());
    const sessions = computed(() => {
      const m = new Map();
      for (const a of st.assets) if (a.session && !a.sibling && (!m.has(a.session) || a.mtime > m.get(a.session))) m.set(a.session, a.mtime);
      return [...m.entries()].sort((a, b) => String(b[1]).localeCompare(String(a[1]))).map(([id, at]) => ({ id, at }));
    });
    const shown = computed(() => {
      const q = st.q.trim().toLowerCase();
      return base0.value.filter(a => (!st.ftype.length || st.ftype.includes(a.type)) && (!st.ftag.length || st.ftag.some(x => (a.tags || []).includes(x))) && (!st.task || (st.task === '-' ? !a.task : a.task === st.task)) && (!st.session || a.session === st.session)
        && (!q || [a.file, a.title, a.url, a.task, a.note, a.description, a.source, a.level, ...(a.tags || [])].join(' ').toLowerCase().includes(q)));
    });
    // the tiles on the page: the first PAGE, more when the end comes into sight; search and filters still go through all
    const page = computed(() => shown.value.slice(0, st.limit));
    watch(() => [st.view, st.folder, st.ftype.join(), st.ftag.join(), st.task, st.session, st.q, st.sib], () => { st.limit = PAGE; });
    const more = () => { st.limit += PAGE; };
    let seen = null;
    const moreAt = el => {
      if (seen) { seen.disconnect(); seen = null; }
      if (el && 'IntersectionObserver' in window) { seen = new IntersectionObserver(es => { if (es.some(e => e.isIntersecting)) more(); }, { rootMargin: '400px' }); seen.observe(el); }
    };
    onBeforeUnmount(() => { if (seen) seen.disconnect(); });
    const label = a => a.title || base(a.url || a.file);
    const day = iso => { const d = new Date(iso); return isNaN(d) ? '' : d.toLocaleDateString([], { day: '2-digit', month: '2-digit' }); };
    // a day from the ASSETS.md row without a time (dayOnly) shows as a day; a link only ever has its day
    const when = a => { const d = new Date(a.mtime); return isNaN(d) ? '' : day(a.mtime) + (a.type === 'link' || a.external || a.dayOnly ? '' : ' ' + d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })); };
    const local = a => /^\.cache\//.test(a.file);
    // beside the workbench ({host}/…): only to look at; a folder there is named after the project, not with ../
    const isBeside = f => !!st.beside && (f === st.beside.back || String(f || '').startsWith(st.beside.back + '/'));
    // a sibling repo's asset or folder: @<name>/<path in its workbench>; shown as <name>/<path in that repo>
    const sibName = f => (/^@([^/]+)(?:\/|$)/.exec(String(f || '')) || [])[1] || '';
    const sibOf = n => st.siblings.find(x => x.name === n) || null;
    const restOf = (n, f) => String(f || '').slice(n.length + 2);
    const inRepo = (n, f) => resolveRel((sibOf(n) || {}).pageBase || '', restOf(n, f));
    const where = f => { const n = sibName(f); if (n) return n + (String(f) === '@' + n ? '' : '/' + inRepo(n, f)); return isBeside(f) ? st.beside.name + String(f).slice(st.beside.back.length) : f; };
    const ownFolders = computed(() => st.folders.filter(f => !isBeside(f) && !sibName(f)));
    const hereRo = computed(() => (st.view === 'folder' ? isBeside(st.folder) || !!sibName(st.folder) : !!st.sib));
    // the sibling shown now (its chip, or one of its folders), with where it lies and that changes are made there
    const sibHere = computed(() => { const n = st.view === 'folder' ? sibName(st.folder) : st.sib; return n ? sibOf(n) || { name: n, label: '', url: '', dir: '', workbench: false } : null; });
    async function sibSave(name) {
      st.sibErr = '';
      try {
        const r = await api.assetSibling({ name, path: st.sibPath.trim() });
        if (!r.ok) { st.sibErr = r.error || 'other'; return; }
        st.sibPath = ''; await load();
      } catch (e) { st.sibErr = 'other'; }
    }
    const sessionLabel = s => t('asv.session.one', { id: s.id, date: day(s.at) });

    // ── the tree: the library's folders, the folders assets lie in, the containers ──
    const rootOf = f => st.roots.find(r => f === r || f.startsWith(r + '/')) || '';
    const boxOf = f => st.boxes.find(b => b.folder === f) || null;
    const countIn = f => st.assets.filter(a => a.folder === f || String(a.folder || '').startsWith(f + '/')).length;
    // the project's folders first, then each sibling: its own entry („aus mnemorya-design“), its folders under it
    const tree = computed(() => [...st.folders.filter(f => !sibName(f)), ...st.folders.filter(f => sibName(f))].map(f => {
      const n = sibName(f);
      if (n && f === '@' + n) return { f, depth: 0, name: t('asv.sib', { name: n }), box: false, n: countIn(f), git: 'git', head: true, sib: n };
      const r = rootOf(f), depth = (f === r ? 0 : f.slice(r.length + 1).split('/').length) + (n ? 1 : 0);
      const b = boxOf(f);
      return { f, depth, name: b ? b.name : f === r ? (n ? restOf(n, f) : where(f)) : f.split('/').pop(), box: !!b, n: countIn(f), git: n ? 'git' : (st.git[f] || {}).state || 'git', sib: n };
    }));
    const here = computed(() => (st.folder ? { folder: st.folder, box: boxOf(st.folder), git: st.git[st.folder] || { state: 'git' }, ro: isBeside(st.folder) || !!sibName(st.folder), sib: sibName(st.folder) } : null));
    const gitLabel = g => (g.state === 'project' ? t('asv.git.project', { source: g.source || '.gitignore', line: g.line || '?' }) : t('asv.git.' + (g.state || 'git')));
    const hookName = id => (st.hooks.find(h => h.id === id) || {}).name || id;
    const noHook = computed(() => here.value && here.value.box && ['team', 'me'].includes(here.value.git.state) && !here.value.box.after.length);

    // the whole screen for one asset (a click on a tile)
    const pageUrl = (a, v) => (a.sibling ? api.assetSiblingPageUrl(a.sibling, inRepo(a.sibling, a.file), v) : api.assetPageUrl(resolveRel(st.pageBase, a.file), v));
    async function loadVersions(a) {
      st.versions = []; st.version = '';
      if (!a || a.external || previewOf(a) !== 'page') return;
      try { const r = await api.assetVersions(a.file); if (st.sel && st.sel.file === a.file) st.versions = r.versions || []; } catch { /* none */ }
    }
    // Markdown read as a page (front matter left out), JSON tidy; never as the file's own HTML
    async function loadText(a) {
      st.text = ''; st.textState = '';
      const pv = a && !a.external ? previewOf(a) : '';
      if (pv !== 'text' && pv !== 'data') return;
      if (a.size > TEXT_MAX) { st.textState = 'big'; return; }
      st.textState = 'loading';
      try {
        const res = await fetch(fileUrl(a.file, a.changed || a.mtime));
        if (!res.ok) throw new Error(String(res.status));
        const raw = await res.text();
        if (!st.sel || st.sel.file !== a.file) return;
        st.text = pv === 'data' ? pretty(raw) : raw; st.textState = 'ok';
      } catch { if (st.sel && st.sel.file === a.file) st.textState = 'fail'; }
    }
    const textHtml = computed(() => (st.sel && st.textState === 'ok' && previewOf(st.sel) === 'text' ? mdToHtml(st.text.replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n/, ''), { base: st.sel.folder, doc: true }) : ''));
    function select(a) {
      if (!st.sel || !a || st.sel.file !== a.file) { loadVersions(a); loadText(a); }
      st.sel = a; st.desc = a ? a.description || '' : ''; st.moveTo = a ? a.folder || '' : '';
      if (a) { st.card = null; nextTick(() => document.getElementById('asv-full-x')?.focus()); }
    }
    // ── delete: the file, or only off the tab; an asset that is only a link has only „Entfernen“ ──
    const del = useDelete();
    const askDelete = () => askFor(del, null);
    const delText = computed(() => {
      const a = st.sel;
      if (!a) return '';
      const used = (a.used && a.used.length) ? ' ' + t('del.asset.used', { files: a.used.slice(0, 3).join(', ') }) : '';
      return (a.url ? t('del.asset.link', { name: label(a) }) : t('del.asset.ask', { name: label(a) })) + used;
    });
    const doRemove = keep => runDelete(del, () => api.assetRemove(st.sel.url ? { url: st.sel.url } : { file: st.sel.file, keep }), async () => {
      const name = label(st.sel), link = !!st.sel.url;
      st.sel = null; await load();
      st.msg = t(link || keep ? 'del.done.entry' : 'del.done', { name }); st.bad = false;
    });
    function closeFull() {
      const k = st.sel && keyOf(st.sel);
      select(null);
      nextTick(() => [...document.querySelectorAll('.asv-tile')].find(el => el.dataset.key === k)?.focus());
    }
    function step(by) {
      const list = shown.value, i = st.sel ? list.findIndex(a => keyOf(a) === keyOf(st.sel)) : -1;
      if (i >= 0 && list.length > 1) select(list[(i + by + list.length) % list.length]);
    }

    // ── the card on hover: more than the name, with the picture; folds for the rest ──
    let cardTimer = 0;
    function cardIn(a, e) {
      if (e.pointerType && e.pointerType !== 'mouse') return;
      clearTimeout(cardTimer);
      const el = e.currentTarget;
      cardTimer = setTimeout(() => showCard(a, el), CARD_DELAY);
    }
    function cardOut() { clearTimeout(cardTimer); setTimeout(() => { if (!st.cardOver) st.card = null; }, 140); }
    // the card hangs beside the tile (the other side when there is no room), goes along when the page scrolls and closes
    // when the tile scrolls away (core/anchor.js)
    let cardAt = null;
    function showCard(a, el) {
      if (st.sel) return;
      cardAt = el;
      st.card = { a, desc: a.description || '', moveTo: a.folder || '', x: 0, y: 0 };
      cardPlace.update();
    }
    const cardPlace = useAnchor(() => !!st.card, { anchor: () => cardAt, pop: () => document.querySelector('.asv-pop'), side: 'beside', gap: 10, margin: 12, width: CARD_W,
      set: p => { if (st.card) Object.assign(st.card, { x: p.left, y: p.top }); }, close: () => { st.card = null; } });
    function cardLeave() { st.cardOver = false; setTimeout(() => { if (!st.cardOver) st.card = null; }, 140); }

    // ── a container: new or changed ──
    function newBox() {
      const parent = st.folder && rootOf(st.folder) && !isBeside(st.folder) ? st.folder : (st.roots.find(r => /\/assets$/.test(r)) || st.roots.find(r => !isBeside(r)) || '');
      st.box = { folder: '', parent, name: '', about: '', git: 'git', after: [], describe: 'none', keep: '', touchedDescribe: false };
      st.form = 'box'; st.tracked = []; st.formStart = JSON.stringify(st.box); st.msg = ''; st.bad = false;
    }
    function editBox() {
      const h = here.value; if (!h) return;
      const b = h.box || { name: base(h.folder), about: '', after: [], describe: 'none', keep: '' };
      st.box = { folder: h.folder, parent: '', name: b.name, about: b.about, git: h.git.state === 'project' ? 'keep' : h.git.state, after: [...b.after], describe: b.describe, keep: b.keep === 'always' ? '∞' : b.keep === undefined || b.keep === null ? '' : String(b.keep), touchedDescribe: true, locked: h.git.state === 'project' };
      st.form = 'box'; st.tracked = []; st.formStart = JSON.stringify(st.box); st.msg = ''; st.bad = false;
    }
    function setBoxGit(v) {
      st.box.git = v;
      // a container whose files stay out of git gets its sentences from the agent, unless you chose
      if (!st.box.touchedDescribe) st.box.describe = v === 'git' ? 'none' : 'agent';
    }
    function toggleHook(id) { const i = st.box.after.indexOf(id); if (i >= 0) st.box.after.splice(i, 1); else st.box.after.push(id); }
    async function saveBox(commit = true) {
      const b = st.box; st.msg = ''; st.bad = false; st.saving = true;
      try {
        const r = await api.assetContainer({ folder: b.folder, parent: b.parent, name: b.name, about: b.about, after: b.after, describe: b.describe, keep: keepValue(b.keep), git: b.git, commit });
        if (!r.ok) throw new Error(t('asv.err.' + (r.error || 'other')));
        if (r.git && !r.git.ok) throw new Error(t('asv.err.' + (r.git.error || 'other')));
        st.form = ''; st.folder = r.folder; setView('folder');
        st.tracked = (r.git && r.git.tracked) || []; st.trackedIn = r.folder;
        st.msg = t(r.committed ? 'asv.box.saved' : 'asv.box.savedLocal');
        await load();
      } catch (e) { st.msg = e.message; st.bad = true; } finally { st.saving = false; }
    }
    async function setGit(mode) {
      const h = here.value; if (!h) return;
      st.msg = ''; st.bad = false;
      try {
        const r = await api.assetGit({ folder: h.folder, mode });
        if (!r.ok) throw new Error(t('asv.err.' + (r.error || 'other')));
        st.tracked = r.tracked || []; st.trackedIn = h.folder;
        st.gitSaved = true; setTimeout(() => { st.gitSaved = false; }, 2400);
        await load();
      } catch (e) { st.msg = e.message; st.bad = true; }
    }
    async function untrack() {
      try {
        const r = await api.assetUntrack({ folder: st.trackedIn });
        if (!r.ok) throw new Error(t('asv.err.' + (r.error || 'other')));
        st.msg = t('asv.untracked', { n: r.removed.length }); st.bad = false; st.tracked = [];
        await load();
      } catch (e) { st.msg = e.message; st.bad = true; }
    }

    // ── + Link: an asset that lies elsewhere ──
    function newLink(url = '') {
      st.link = { url, title: '', type: guessType(url), folder: (!isBeside(st.folder) && st.folder) || (st.roots.find(r => /\/assets$/.test(r)) || st.roots.find(r => !isBeside(r)) || ''), task: st.task && st.task !== '-' ? st.task : '', description: '' };
      st.form = 'link'; st.formStart = JSON.stringify(st.link); st.msg = ''; st.bad = false;
    }
    function guessType(url) {
      const name = String(url || '').split(/[?#]/)[0].toLowerCase();
      let best = 'link', len = 0;
      for (const ty of st.types) for (const e of ty.ext || []) if (name.endsWith(e) && e.length > len) { best = ty.id; len = e.length; }
      return best;
    }
    function autoType() { if (st.link.type === 'link') st.link.type = guessType(st.link.url); }
    async function saveLink(commit = true) {
      st.msg = ''; st.bad = false; st.saving = true;
      try {
        const r = await api.assetLink({ ...st.link, commit });
        if (!r.ok) throw new Error(t('asv.err.' + (r.error || 'other')));
        st.form = ''; st.msg = t('asv.link.saved');
        await load();
      } catch (e) { st.msg = e.message; st.bad = true; } finally { st.saving = false; }
    }
    // the form is its own page (design standard A Neu): Zurück · head · form · ChangePanel; leaving it with changes asks
    const formDirty = computed(() => !!st.form && JSON.stringify(st.form === 'box' ? st.box : st.link) !== st.formStart);
    useUnsaved(() => formDirty.value);
    usePageFrame(() => (st.form ? 'read' : ''));
    const linkOk = computed(() => !!st.link && /^https?:\/\/\S+$/i.test(String(st.link.url || '').trim()));
    const formOk = computed(() => (st.form === 'box' ? !!st.box && !!st.box.name.trim() : st.form === 'link' ? linkOk.value : false));
    const formFiles = computed(() => {
      if (!formOk.value) return [];
      if (st.form === 'link') return [{ path: st.link.folder + '/ASSETS.md', kind: 'mod' }];
      const b = st.box, dir = b.folder || (b.parent + '/' + slugOf(b.name));
      return [{ path: dir + '/ASSETS.md', kind: b.folder ? 'mod' : 'add' }, ...(b.git === 'team' ? [{ path: dir + '/.gitignore', kind: 'mod' }] : [])];
    });
    const formCommit = computed(() => (st.form === 'box' && st.box ? tw(st.box.folder ? 'cm.asset.box.changed' : 'cm.asset.box.new', { name: st.box.name.trim() }) : st.form === 'link' && st.link ? tw('cm.asset', { name: st.link.title || st.link.url }) : ''));
    function closeForm() { st.form = ''; }

    // ── the selected asset: its sentence, its place ──
    async function saveDesc(a = st.sel, text = st.desc) {
      if (!a) return;
      try {
        const r = await api.assetDescribe({ file: a.file, url: a.url || '', text });
        if (!r.ok) throw new Error(t('asv.err.' + (r.error || 'other')));
        st.msg = t('asv.desc.saved'); st.bad = false; await load();
      } catch (e) { st.msg = e.message; st.bad = true; }
    }
    // tags: set all at once; a new one is typed and taken with Enter or a comma
    async function saveTags(a, tags) {
      if (!a) return;
      try {
        const r = await api.assetTags({ file: a.file, url: a.url || '', tags });
        if (!r.ok) throw new Error(t('asv.err.' + (r.error || 'other')));
        st.msg = t('asv.tags.saved'); st.bad = false; await load();
      } catch (e) { st.msg = e.message; st.bad = true; }
    }
    function addTag(a = st.sel) {
      const add = String(st.tagNew || '').split(',').map(x => x.trim().toLowerCase().replace(/^#/, '').replace(/\s+/g, '-')).filter(Boolean);
      st.tagNew = '';
      if (!add.length) return;
      saveTags(a, [...new Set([...(a.tags || []), ...add])]);
    }
    const dropTag = (a, x) => saveTags(a, (a.tags || []).filter(y => y !== x));
    async function moveSel(a = st.sel, to = st.moveTo) {
      if (!a || !to || to === a.folder) return;
      try {
        const r = await api.assetMove({ file: a.file, url: a.url || '', to });
        if (!r.ok) throw new Error(t('asv.err.' + (r.error || 'other')));
        st.msg = t('asv.moved', { to }); st.bad = false; st.card = null;
        await load();
        if (st.sel) select(st.assets.find(x => (a.url ? x.url === a.url : x.file === r.file)) || null);
      } catch (e) { st.msg = e.message; st.bad = true; }
    }

    // the Markdown reference, relative to where it is used most likely (the task's file, else the repo root)
    function reference(a) {
      const sb = a.sibling && !a.url ? sibOf(a.sibling) : null;
      if (sb) return `${previewOf(a) === 'image' ? '!' : ''}[${label(a).replace(/\.[^.]+$/, '')}](${sb.url ? sb.url + '/blob/HEAD/' + inRepo(a.sibling, a.file).split('/').map(encodeURIComponent).join('/') : where(a.file)})`;
      if (a.url) return `${previewOf({ ...a, external: false }) === 'image' ? '!' : ''}[${label(a)}](${a.url})`;
      const img = previewOf(a) === 'image';
      const target = a.task && /\/material\//.test(a.file) ? 'material/' + a.file.split('/material/')[1] : a.file;
      return `${img ? '!' : ''}[${label(a).replace(/\.[^.]+$/, '')}](${target})`;
    }
    async function copyRef(a) {
      try { await navigator.clipboard.writeText(reference(a)); st.copied = keyOf(a); setTimeout(() => { st.copied = ''; }, 1600); }
      catch { st.msg = reference(a); }
    }

    // ── dropping or pasting files: the rule for "uploaded" decides where they go (by folder: the folder shown) ──
    const read = f => new Promise((ok, no) => { const r = new FileReader(); r.onload = () => ok(r.result); r.onerror = no; r.readAsDataURL(f); });
    // store: where a big file goes, as the person chose after the question ('' = ask when it is above its limit)
    async function upload(files, store = '') {
      if (hereRo.value) { st.msg = sibHere.value ? t('asv.sib.ro', { name: sibHere.value.name }) : t('asv.host.ro'); st.bad = true; return; }
      st.busy = true; st.msg = t('asv.uploading'); st.bad = false; st.big = null;
      const done = [];
      for (let i = 0; i < files.length; i++) {
        const f = files[i];
        try {
          const r = await api.assetUpload({ name: f.name || 'screenshot.png', data: await read(f), task: st.task && st.task !== '-' ? st.task : '', folder: st.view === 'folder' ? st.folder : '', ask: !store, store });
          if (r.error === 'big') { st.big = { files: files.slice(i), name: r.name || f.name, size: r.size, max: r.max, lfs: r.lfs || { ok: false, why: 'missing' } }; st.busy = false; nextTick(() => document.getElementById('asv-big')?.scrollIntoView({ block: 'nearest' })); st.msg = done.length ? t('asv.uploaded', { file: done.map(base).join(', ') }) : ''; if (done.length) await load(); return; }
          if (!r.ok) throw new Error(t('asv.err.' + (r.error || 'other')));
          done.push(r.file);
        } catch (e) { st.msg = t('asv.upload.fail', { name: f.name || 'screenshot', why: e.message }); st.bad = true; }
      }
      st.busy = false;
      if (done.length && !st.bad) st.msg = t('asv.uploaded', { file: done.map(base).join(', ') });
      await load();
    }
    // the answer to the question: this one file where the person said ('' = not at all), the rest asks again if need be
    async function bigGo(store) {
      const b = st.big; st.big = null;
      if (!b) return;
      if (store) await upload(b.files.slice(0, 1), store);
      if (b.files.length > 1 && !st.big) await upload(b.files.slice(1));
    }
    // + Hinzufügen › Datei and „Datei auswählen“: the system's file picker, then the same upload
    function pickFiles() { st.addOpen = false; document.getElementById('asv-pick')?.click(); }
    function onPick(e) { const fs = [...(e.target.files || [])]; e.target.value = ''; if (fs.length) upload(fs); }
    function addGo(what) { st.addOpen = false; if (what === 'link') newLink(); else if (what === 'box') newBox(); else pickFiles(); }
    function onDrop(e) { st.over = false; st.dragging = false; dragDepth = 0; const fs = [...(e.dataTransfer?.files || [])]; if (fs.length) upload(fs); }
    // files dragged onto the page: the whole gallery becomes the drop area
    let dragDepth = 0;
    const hasFiles = e => [...(e.dataTransfer?.types || [])].includes('Files');
    function onDragEnter(e) { if (!hasFiles(e)) return; dragDepth++; st.dragging = true; st.card = null; }
    function onDragLeave() { dragDepth = Math.max(0, dragDepth - 1); if (!dragDepth) st.dragging = false; }
    function onDragOver(e) { if (hasFiles(e)) e.preventDefault(); }
    function onWinDrop(e) { if (hasFiles(e)) e.preventDefault(); dragDepth = 0; st.dragging = false; }
    // a click on the drop strip: big, waiting for Ctrl+V
    function bigDrop() { st.dropBig = true; nextTick(() => document.getElementById('asv-drop')?.focus()); }
    function dropBlur() { setTimeout(() => { if (document.activeElement?.id !== 'asv-drop') st.dropBig = false; }, 150); }
    // Esc goes through the layers (core/layers.js): the whole screen, the + menu, the card, the big drop strip
    const addMenu = ref(null), addBtn = ref(null);
    useLayer(() => !!st.sel, closeFull);
    useLayer(() => st.addOpen, () => { st.addOpen = false; }, { el: addMenu, keep: [addBtn], outside: true });
    useLayer(() => !!st.card, () => { st.card = null; });
    useLayer(() => st.dropBig, () => { st.dropBig = false; });
    function onKey(e) {
      if (!st.sel || /^(INPUT|TEXTAREA|SELECT)$/.test(e.target?.tagName || '')) return;
      if (e.key === 'ArrowRight') step(1);
      if (e.key === 'ArrowLeft') step(-1);
    }
    function onPaste(e) {
      if (e.target && /^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName)) return;
      const fs = [...(e.clipboardData?.files || [])];
      if (fs.length) { e.preventDefault(); upload(fs); return; }
      const text = e.clipboardData?.getData('text') || '';
      if (isUrl(text)) { e.preventDefault(); newLink(text.trim()); }
    }
    function ddOutside(e) { if (st.dd && !e.target.closest?.('.tflt-dd')) st.dd = ''; }
    function ddEsc(e) { if (e.key === 'Escape' && st.dd) st.dd = ''; }
    const win = [['click', ddOutside], ['keydown', ddEsc], ['paste', onPaste], ['dragenter', onDragEnter], ['dragleave', onDragLeave], ['dragover', onDragOver], ['drop', onWinDrop], ['keydown', onKey]];
    onMounted(() => { for (const [ev, fn] of win) window.addEventListener(ev, fn); });
    onBeforeUnmount(() => { for (const [ev, fn] of win) window.removeEventListener(ev, fn); clearTimeout(cardTimer); });

    return { ownCount, sibHere, sibSave, bigGo, isBeside, where, ownFolders, hereRo, textHtml, linkParts, shortUrl, hrefOf, uploadNow, inInbox, inboxCount, keep, del, askDelete, delText, doRemove, load, addMenu, addBtn, formDirty, formOk, formFiles, formCommit, closeForm, saveBox, saveLink, t, st, fileUrl, pageUrl, base, size, ticketLabel, typeName, previewOf, counts, tasks, sessions, sessionLabel, shown, page, more, moreAt, label, when, local, keyOf, copyRef, onDrop, openSettings,
      setView, tree, here, gitLabel, hookName, noHook, select, closeFull, step, cardIn, cardOut, cardLeave, bigDrop, dropBlur, newBox, editBox, setBoxGit, toggleHook, setGit, untrack, newLink, autoType, saveDesc, moveSel, base0, tagCounts, allTags, addTag, dropTag, typeOpts, flip, toggleIn, filtered, clearFilters, pickSib, shown, pickFiles, onPick, addGo };
  },
  template: `
  <section class="asv">
    <!-- a new folder („Ablage“), a folder's settings, a link: their own page (design standard A Neu) -->
    <template v-if="st.form === 'box' && st.box">
      <PageHead :title="st.box.folder ? t('asv.box.edit') : t('me.asv.box.new')" :text="st.box.folder ? st.box.folder : t('me.asv.box.text')" :back="t('home.nav.assets')" @back="closeForm" />
      <div class="me-two">
        <div class="md-nform">
          <div class="md-nf"><label class="md-nl" for="asv-bname">{{ t('asv.box.name') }}</label><input id="asv-bname" v-model="st.box.name" class="inp" autocomplete="off"></div>
          <div v-if="!st.box.folder" class="md-nf"><label class="md-nl" for="asv-bparent">{{ t('asv.box.parent') }}</label><select id="asv-bparent" v-model="st.box.parent" class="inp"><option v-for="f in ownFolders.filter(x => !x.includes('/T-'))" :key="f" :value="f">{{ f }}</option></select></div>
          <div class="md-nf"><label class="md-nl" for="asv-babout">{{ t('asv.box.about') }}</label><textarea id="asv-babout" v-model="st.box.about" class="inp" rows="2" :placeholder="t('asv.box.about.ph')"></textarea></div>
          <div class="md-nf"><span class="md-nl" id="asv-bgit">{{ t('asv.box.git') }}</span>
            <span v-if="st.box.locked" class="hintline">{{ gitLabel(st.git[st.box.folder] || {}) }} · {{ t('asv.git.locked') }}</span>
            <span v-else-if="!st.canWrite" class="hintline">{{ t('asv.git.view') }}</span>
            <span v-else class="seg" role="radiogroup" aria-labelledby="asv-bgit">
              <button v-for="m in ['git', 'team', 'me']" :key="m" type="button" role="radio" :aria-checked="String(st.box.git === m)" @click="setBoxGit(m)">{{ t('asv.gitmode.' + m) }}</button>
            </span>
            <small class="hintline">{{ t('asv.box.git.hint') }}</small>
          </div>
          <div class="md-nf"><span class="md-nl">{{ t('asv.box.after') }}</span>
            <span v-if="!st.hooks.length" class="hintline">{{ t('asv.box.after.none') }}</span>
            <label v-for="h in st.hooks" :key="h.id" class="ag-check"><button class="cb" type="button" role="checkbox" :aria-checked="String(st.box.after.includes(h.id))" @click="toggleHook(h.id)"></button><span><b>{{ h.name }}</b><small>{{ h.description }}</small></span></label>
          </div>
          <div class="md-nf"><label class="md-nl" for="asv-bkeep">{{ t('sas.keep') }}</label><input id="asv-bkeep" v-model="st.box.keep" class="inp" :placeholder="t('asv.box.keep.ph')"></div>
          <div class="md-nf"><span class="md-nl" id="asv-bdesc">{{ t('asv.box.describe') }}</span>
            <span class="seg" role="radiogroup" aria-labelledby="asv-bdesc">
              <button v-for="m in ['none', 'me', 'agent']" :key="m" type="button" role="radio" :aria-checked="String(st.box.describe === m)" @click="st.box.describe = m; st.box.touchedDescribe = true">{{ t('asv.describe.' + m) }}</button>
            </span>
            <small class="hintline">{{ t('asv.describe.hint') }}</small>
          </div>
          <p v-if="st.msg && st.bad" class="err" role="alert"><b>{{ st.msg }}</b> <span>{{ t('me.err.retry') }}</span></p>
        </div>
        <ChangePanel :files="formFiles" :input="st.box" :dirty="formOk" :saving="st.saving" only @save="saveBox(true)" @save-only="saveBox(false)" @cancel="closeForm">
          <code v-if="formOk" class="sk-commit">git commit -m "{{ formCommit }}"</code>
        </ChangePanel>
      </div>
    </template>
    <template v-else-if="st.form === 'link' && st.link">
      <PageHead :title="t('asv.link.new')" :text="t('asv.link.hint')" :back="t('home.nav.assets')" @back="closeForm" />
      <div class="me-two">
        <div class="md-nform">
          <div class="md-nf"><label class="md-nl" for="asv-lurl">{{ t('asv.link.url') }}</label><input id="asv-lurl" v-model="st.link.url" class="inp mono" type="url" placeholder="https://…" autocomplete="off" @change="autoType"></div>
          <div class="md-nf"><label class="md-nl" for="asv-ltitle">{{ t('asv.link.title') }}</label><input id="asv-ltitle" v-model="st.link.title" class="inp" autocomplete="off"></div>
          <div class="md-nf"><label class="md-nl" for="asv-ltype">{{ t('asv.f.type') }}</label><select id="asv-ltype" v-model="st.link.type" class="inp"><option v-for="ty in st.types" :key="ty.id" :value="ty.id">{{ typeName(ty.id) }}</option></select></div>
          <div class="md-nf"><label class="md-nl" for="asv-lfolder">{{ t('asv.f.folder') }}</label><select id="asv-lfolder" v-model="st.link.folder" class="inp"><option v-for="f in ownFolders" :key="f" :value="f">{{ f }}</option></select></div>
          <div class="md-nf"><label class="md-nl" for="asv-ltask">{{ t('asv.f.task') }}</label><select id="asv-ltask" v-model="st.link.task" class="inp"><option value="">{{ t('asv.task.none') }}</option><option v-for="x in tasks" :key="x" :value="x">{{ x }}</option></select></div>
          <div class="md-nf"><label class="md-nl" for="asv-ldesc">{{ t('asv.f.desc') }}</label><input id="asv-ldesc" v-model="st.link.description" class="inp" autocomplete="off" :placeholder="t('asv.desc.ph')"></div>
          <p v-if="st.msg && st.bad" class="err" role="alert"><b>{{ st.msg }}</b> <span>{{ t('me.err.retry') }}</span></p>
        </div>
        <ChangePanel :files="formFiles" :input="st.link" :dirty="formOk" :saving="st.saving" only @save="saveLink(true)" @save-only="saveLink(false)" @cancel="closeForm">
          <code v-if="formOk" class="sk-commit">git commit -m "{{ formCommit }}"</code>
        </ChangePanel>
      </div>
    </template>

    <template v-else>
    <!-- the gallery (design standard A Galerie): head with the view on the right · search · the types as filter chips with „+“ · grid -->
    <PageHead :title="t('home.nav.assets')" :text="t('asv.sub')">
      <template #actions>
        <span class="seg" role="radiogroup" data-anleitung="assets.view" :aria-label="t('asv.view')">
          <button type="button" role="radio" :aria-checked="String(st.view === 'type')" @click="setView('type')">{{ t('asv.view.type') }}</button>
          <button type="button" role="radio" :aria-checked="String(st.view === 'folder')" @click="setView('folder')">{{ t('asv.view.folder') }}</button>
        </span>
        <button class="link" type="button" data-anleitung="assets.settings" @click="openSettings('assets')">{{ t('asv.settings') }} ›</button>
      </template>
    </PageHead>
    <!-- a failed (re)load keeps what was there; the button under the message loads again -->
    <div v-if="st.error" class="me-errbox">
      <p class="err" role="alert"><b>{{ st.error }}</b> <span>{{ t('me.err.server') }}</span></p>
      <div class="row"><button class="btn" type="button" @click="load">{{ t('me.reload') }}</button></div>
    </div>
    <StateLine v-if="st.loading" loading framed />
    <template v-else>
      <div class="ag-bar asv-filters">
        <label class="search me-search" data-anleitung="assets.search"><Icon name="search" /><input id="asv-q" v-model="st.q" type="search" :placeholder="t('asv.search')" :aria-label="t('asv.search')" autocomplete="off"></label>
        <select id="asv-task" v-model="st.task" class="inp asv-task" data-anleitung="assets.task" :aria-label="t('asv.f.task')">
          <option value="">{{ t('asv.task.all') }}</option><option value="-">{{ t('asv.task.none') }}</option>
          <option v-for="x in tasks" :key="x" :value="x">{{ x }}</option>
        </select>
        <select v-if="sessions.length" id="asv-session" v-model="st.session" class="inp asv-task" :aria-label="t('asv.f.session')">
          <option value="">{{ t('asv.session.all') }}</option>
          <option v-for="s in sessions" :key="s.id" :value="s.id">{{ sessionLabel(s) }}</option>
        </select>
      </div>
      <div v-if="st.upload && st.upload.waiting.length" class="asv-wait" role="status"><b>{{ t('asv.up.waiting', { n: st.upload.waiting.length }) }}</b><span>{{ t('asv.up.why', { error: t('asv.up.err.' + (['not-connected', 'unreachable', 'quota', 'too-large'].includes(st.upload.waiting[0].error) ? st.upload.waiting[0].error : st.upload.waiting[0].error ? 'other' : 'none')) }) }}</span><button type="button" class="link" :disabled="st.uploading" @click="uploadNow">{{ t('asv.up.now') }}</button></div>
      <p v-if="st.inbox" class="hintline asv-inbox-h">{{ t('asv.inbox.hint') }}</p>
      <div class="me-chips asv-flt">
        <span class="asv-fltset">
          <span class="tflt-dd" data-anleitung="assets.types">
            <button class="tflt-btn dd" :class="{ on: st.ftype.length }" type="button" aria-haspopup="menu" :aria-expanded="String(st.dd === 'type')" @click="flip('type')">
              <span>{{ t('asv.f.type') }}<template v-if="st.ftype.length">: <b>{{ st.ftype.map(typeName).join(', ') }}</b></template></span></button>
            <div v-if="st.dd === 'type'" class="tflt-pop" role="menu">
              <button class="tflt-opt" type="button" role="menuitemcheckbox" :aria-checked="String(!st.ftype.length)" @click="st.ftype = []"><span class="cbx"></span>{{ t('asv.all') }}<em>{{ base0.length }}</em></button>
              <div class="tflt-sep"></div>
              <button v-for="o in typeOpts" :key="o.v" class="tflt-opt" type="button" role="menuitemcheckbox" :aria-checked="String(st.ftype.includes(o.v))" @click="toggleIn(st.ftype, o.v)"><span class="cbx"></span>{{ o.label }}<em>{{ o.n }}</em></button>
            </div>
          </span>
          <span v-if="tagCounts.length || st.ftag.length" class="tflt-dd">
            <button class="tflt-btn dd" :class="{ on: st.ftag.length }" type="button" aria-haspopup="menu" :aria-expanded="String(st.dd === 'tag')" @click="flip('tag')">
              <span>{{ t('asv.f.tags') }}<template v-if="st.ftag.length">: <b>{{ st.ftag.join(', ') }}</b></template></span></button>
            <div v-if="st.dd === 'tag'" class="tflt-pop" role="menu">
              <button class="tflt-opt" type="button" role="menuitemcheckbox" :aria-checked="String(!st.ftag.length)" @click="st.ftag = []"><span class="cbx"></span>{{ t('asv.all') }}<em>{{ base0.length }}</em></button>
              <div class="tflt-sep"></div>
              <button v-for="[x, n] in tagCounts" :key="x" class="tflt-opt" type="button" role="menuitemcheckbox" :aria-checked="String(st.ftag.includes(x))" @click="toggleIn(st.ftag, x)"><span class="cbx"></span>{{ x }}<em>{{ n }}</em></button>
            </div>
          </span>
          <span v-if="st.view === 'type' && st.siblings.length" class="tflt-dd">
            <button class="tflt-btn dd" :class="{ on: st.sib }" type="button" aria-haspopup="menu" :aria-expanded="String(st.dd === 'sib')" @click="flip('sib')">
              <span>{{ t('asv.f.from') }}<template v-if="st.sib">: <b>{{ st.sib }}</b></template></span></button>
            <div v-if="st.dd === 'sib'" class="tflt-pop" role="menu">
              <button class="tflt-opt" type="button" role="menuitemradio" :aria-checked="String(!st.sib)" @click="pickSib('')"><span class="cbx"></span>{{ t('asv.from.here') }}<em>{{ ownCount }}</em></button>
              <div class="tflt-sep"></div>
              <button v-for="sb in st.siblings" :key="sb.name" class="tflt-opt" type="button" role="menuitemradio" :aria-checked="String(st.sib === sb.name)" :title="sb.label" @click="pickSib(sb.name)"><span class="cbx"></span>{{ sb.name }}<em>{{ sb.workbench ? sb.count : '↗' }}</em></button>
            </div>
          </span>
          <button v-if="inboxCount || st.inbox" class="tflt-btn" :class="{ on: st.inbox }" type="button" :aria-pressed="String(st.inbox)" :title="t('asv.inbox.title')" @click="st.inbox = !st.inbox">{{ t('asv.inbox') }} <b>{{ inboxCount }}</b></button>
          <span v-if="filtered" class="tflt-count" role="status">{{ t('tflt.of', { n: shown.length, m: ownCount }) }}</span>
          <button v-if="filtered" class="link" type="button" @click="clearFilters">{{ t('tflt.clear') }}</button>
        </span>
        <span class="asv-add">
          <button ref="addBtn" class="ag-add" type="button" data-anleitung="assets.new" :title="t('me.asv.add')" :aria-label="t('me.asv.add')" aria-haspopup="menu" :aria-expanded="String(st.addOpen)" aria-controls="asv-addmenu" @click="st.addOpen = !st.addOpen">+</button>
          <div v-if="st.addOpen" id="asv-addmenu" ref="addMenu" class="asv-menu" role="menu">
            <button class="asv-mi" type="button" role="menuitem" @click="addGo('file')"><i aria-hidden="true">⇪</i><b>{{ t('asv.add.file') }}</b><span>{{ st.view === 'folder' && st.folder ? t('asv.add.file.here', { folder: st.folder }) : t('asv.add.file.d') }}</span></button>
            <button class="asv-mi" type="button" role="menuitem" @click="addGo('link')"><i aria-hidden="true">↗</i><b>{{ t('asv.add.link') }}</b><span>{{ t('asv.add.link.d') }}</span></button>
            <div class="asv-msep" role="separator"></div>
            <button class="asv-mi" type="button" role="menuitem" @click="addGo('box')"><i aria-hidden="true">▢</i><b>{{ t('asv.add.box') }}</b><span>{{ t('asv.add.box.d') }}</span></button>
            <div class="asv-mkeys">{{ t('asv.add.keys') }}</div>
          </div>
        </span>
        <input id="asv-pick" type="file" multiple hidden @change="onPick">
      </div>

      <div class="asv-body" :class="{ tree: st.view === 'folder' }">
        <nav v-if="st.view === 'folder'" class="asv-tree" :aria-label="t('asv.view.folder')">
          <button type="button" :aria-pressed="String(!st.folder)" @click="st.folder = ''">{{ t('asv.all') }} <em>{{ ownCount }}</em></button>
          <button v-for="n in tree" :key="n.f" type="button" :aria-pressed="String(st.folder === n.f)" :class="{ box: n.box, 'asv-tree-sib': n.head }" :style="{ paddingInlineStart: (10 + n.depth * 14) + 'px' }" :title="n.f" @click="st.folder = n.f">
            <span>{{ n.name }}</span><i v-if="n.git !== 'git'" class="asv-gs" :class="n.git" :title="gitLabel(st.git[n.f] || {})">{{ t('asv.gitshort.' + n.git) }}</i><em>{{ n.n }}</em>
          </button>
          <button type="button" class="asv-tree-add" @click="newBox">{{ t('asv.box.add') }}</button>
        </nav>

        <div class="asv-main" :class="{ dragging: st.dragging }">
          <div v-if="st.view === 'folder' && here" class="asv-head">
            <div class="asv-head-r">
              <b>{{ here.box ? here.box.name : here.sib && here.folder === '@' + here.sib ? t('asv.sib', { name: here.sib }) : where(here.folder) }}</b>
              <span v-if="!here.sib" class="asv-git" :class="here.git.state">{{ gitLabel(here.git) }}</span>
              <span v-for="h in (here.box ? here.box.after : [])" :key="h" class="asv-git">{{ t('asv.after', { name: hookName(h) }) }}</span>
              <span class="sp"></span>
              <button v-if="!here.ro" class="link" type="button" @click="editBox">{{ here.box ? t('asv.box.edit') : t('asv.box.make') }}</button>
            </div>
            <p v-if="here.box && here.box.about" class="p">{{ here.box.about }}</p>
            <code v-if="here.box" class="hintline">{{ where(here.folder) }}</code>
            <p v-if="noHook" class="asv-warn">{{ t('asv.box.nohook') }}</p>
            <p v-if="here.ro && !here.sib" class="hintline">{{ t('asv.host.ro') }}</p>
            <template v-else-if="here.sib"><!-- a sibling repo: the note above the tiles says where it lies --></template>
            <div v-else-if="st.canWrite && here.git.state !== 'project'" class="asv-head-r">
              <span class="hintline">{{ t('asv.box.git') }}</span>
              <span class="seg" role="radiogroup" :aria-label="t('asv.box.git')"><button v-for="m in ['git', 'team', 'me']" :key="m" type="button" role="radio" :aria-checked="String(here.git.state === m)" @click="setGit(m)">{{ t('asv.gitmode.' + m) }}</button></span>
              <span v-if="st.gitSaved" class="note" role="status">{{ t('me.saved') }}</span>
            </div>
            <p v-else-if="here.git.state === 'project'" class="hintline">{{ t('asv.git.locked') }}</p>
            <p v-else class="hintline">{{ t('asv.git.view') }}</p>
          </div>
          <div v-if="st.tracked.length" class="asv-warn">
            <p>{{ t('asv.trap.tracked', { n: st.tracked.length, folder: st.trackedIn }) }}</p>
            <div class="row"><button class="btn" type="button" @click="untrack">{{ t('asv.trap.untrack') }}</button><button class="link" type="button" @click="st.tracked = []">{{ t('asv.trap.keep') }}</button></div>
          </div>

          <div v-if="sibHere" class="asv-warn asv-sibnote" role="note">
            <p v-if="sibHere.workbench">{{ t('asv.sib.here', { name: sibHere.name, label: sibHere.label || sibHere.name, dir: sibHere.dir }) }}</p>
            <template v-else>
              <p>{{ t('asv.sib.missing', { name: sibHere.name, label: sibHere.label || sibHere.name }) }}</p>
              <div class="row"><input id="asv-sibpath" v-model="st.sibPath" class="inp mono" :placeholder="t('asv.sib.where', { name: sibHere.name })" :aria-label="t('asv.sib.where', { name: sibHere.name })" spellcheck="false" @keydown.enter="st.sibPath.trim() && sibSave(sibHere.name)"><button class="btn" type="button" :disabled="!st.sibPath.trim()" @click="sibSave(sibHere.name)">{{ t('asv.sib.save') }}</button></div>
              <small class="hintline">{{ t('asv.sib.keep') }}</small>
              <p v-if="st.sibErr" class="err" role="alert">{{ t('asv.sib.bad', { name: sibHere.name }) }}</p>
            </template>
            <a v-if="sibHere.url" class="link" :href="sibHere.url" target="_blank" rel="noopener noreferrer">{{ t('asv.sib.github') }} ↗</a>
          </div>
          <div v-if="st.big" id="asv-big" class="asv-warn" role="alertdialog" aria-labelledby="asv-big-q">
            <p id="asv-big-q"><b>{{ t('asv.big.ask', { name: st.big.name, size: size(st.big.size), max: st.big.max }) }}</b></p>
            <small class="hintline">{{ t('asv.big.hint') }}</small>
            <div class="row">
              <button class="btn" type="button" @click="bigGo('git')">{{ t('sas.store.git') }}</button>
              <button class="btn" type="button" :disabled="!st.big.lfs.ok" @click="bigGo('lfs')">{{ t('sas.store.lfs') }}</button>
              <button class="btn primary" type="button" @click="bigGo('local')">{{ t('sas.store.local') }}</button>
              <button class="link" type="button" @click="bigGo('')">{{ t('asv.cancel') }}</button>
            </div>
            <small v-if="!st.big.lfs.ok" class="hintline">{{ t('sas.lfs.' + st.big.lfs.why) }}</small>
          </div>
          <div v-if="shown.length" class="asv-grid">
            <button v-for="a in page" :key="keyOf(a)" type="button" class="asv-tile" :data-key="keyOf(a)" :aria-label="label(a)" @click="select(a)" @pointerenter="cardIn(a, $event)" @pointerleave="cardOut">
              <span class="asv-thumb" :class="{ far: a.external }">
                <img v-if="previewOf(a) === 'image'" :src="fileUrl(a.file, a.changed || a.mtime)" alt="" loading="lazy" decoding="async">
                <iframe v-else-if="previewOf(a) === 'page' && !a.over" class="asv-page-mini" :src="pageUrl(a)" sandbox="allow-scripts" loading="lazy" tabindex="-1" aria-hidden="true"></iframe>
                <span v-else-if="a.external" class="asv-faron">{{ t('asv.far', { host: (a.url.split('/')[2] || '') }) }}</span>
                <span v-else class="asv-icon" :class="a.type">{{ a.type === 'link' ? '↗' : (base(a.file).split('.').pop() || '').toUpperCase() }}</span>
                <span class="asv-ty">{{ typeName(a.type) }}</span>
                <span v-if="a.external" class="asv-ext">{{ t('asv.external') }}</span>
                <span v-if="a.over" class="asv-over">{{ t('asv.over', { max: a.max }) }}</span>
              </span>
              <span class="asv-tt"><b>{{ label(a) }}</b>
                <small>{{ [a.task, a.level ? t('asv.f.level') + ' ' + a.level : '', when(a)].filter(Boolean).join(' · ') }}<template v-if="local(a)"> · {{ t('asv.local') }}</template></small>
                <small :class="{ never: !a.used.length }">{{ a.used.length ? t('asv.used', { n: a.used.length }) : t('asv.unused') }}</small></span>
            </button>
          </div>
          <!-- a sibling repo without anything to show: its note says why; „drop files here“ would be wrong there -->
          <p v-else-if="sibHere && sibHere.workbench && base0.length" class="tf-empty framed">{{ t('asv.none') }}</p>
          <template v-else-if="sibHere"></template>
          <p v-else class="tf-empty framed">{{ !ownCount && !(st.view === 'folder' && st.folder) ? t('asv.empty') : st.view === 'folder' && st.folder && !base0.length ? t('asv.folder.empty') : t('asv.none') }}</p>
          <div v-if="shown.length > page.length" :ref="moreAt" class="row"><button class="btn" type="button" @click="more">{{ t('asv.more', { n: shown.length - page.length }) }}</button></div>
          <div v-if="!hereRo" id="asv-drop" class="asv-drop" data-anleitung="assets.drop" :class="{ over: st.over, big: st.dropBig }" tabindex="0" role="button" :aria-label="t('asv.drop')" @click="bigDrop" @keydown.enter.prevent="bigDrop" @blur="dropBlur" @dragover.prevent="st.over = true" @dragleave="st.over = false" @drop.prevent="onDrop">
            <template v-if="st.busy">{{ t('asv.uploading') }}</template>
            <template v-else-if="st.dropBig"><b>{{ t('asv.drop.paste') }}</b>{{ t('asv.drop.paste.hint') }}</template>
            <template v-else>{{ st.view === 'folder' && st.folder ? t('asv.drop.here', { folder: st.folder }) : t('asv.drop') }}</template>
          </div>
          <div v-if="st.dragging" class="asv-dropall" @dragover.prevent @drop.prevent="onDrop"><div><b>{{ t('asv.drop.release') }}</b><span>{{ st.view === 'folder' && st.folder ? t('asv.drop.here', { folder: st.folder }) : t('asv.drop') }}</span></div></div>
          <p v-if="st.msg && st.bad && !st.sel" class="err" role="alert"><b>{{ st.msg }}</b> <span>{{ t('me.err.retry') }}</span></p>
          <p v-else-if="st.msg && !st.sel" class="note" role="status">{{ st.msg }}</p>
        </div>

      </div>

      <!-- the card on hover: the picture, more than the name, folds for the rest -->
      <div v-if="st.card" class="asv-pop" :style="{ left: st.card.x + 'px', top: st.card.y + 'px' }" role="dialog" aria-modal="false" :aria-label="label(st.card.a)" @pointerenter="st.cardOver = true" @pointerleave="cardLeave">
        <button type="button" class="asv-pop-pv" :class="{ far: st.card.a.external }" :aria-label="t('asv.card.all')" @click="select(st.card.a)">
          <img v-if="previewOf(st.card.a) === 'image'" :src="fileUrl(st.card.a.file, st.card.a.changed || st.card.a.mtime)" alt="">
          <iframe v-else-if="previewOf(st.card.a) === 'page' && !st.card.a.over" class="asv-page-mini" :src="pageUrl(st.card.a)" sandbox="allow-scripts" tabindex="-1" aria-hidden="true"></iframe>
          <span v-else-if="st.card.a.external" class="asv-faron">{{ t('asv.far', { host: (st.card.a.url.split('/')[2] || '') }) }}</span>
          <span v-else class="asv-icon big">{{ st.card.a.type === 'link' ? '↗' : (base(st.card.a.file).split('.').pop() || '').toUpperCase() }}</span>
        </button>
        <b class="asv-pop-t">{{ label(st.card.a) }}</b>
        <small class="hintline">{{ [typeName(st.card.a.type), st.card.a.size ? size(st.card.a.size) : '', st.card.a.over ? t('asv.over', { max: st.card.a.max }) : '', when(st.card.a)].filter(Boolean).join(' · ') }}</small>
        <p class="asv-pop-d" :class="{ never: !st.card.a.description }"><template v-if="st.card.a.description"><template v-for="(p, i) in linkParts(st.card.a.description)" :key="i"><a v-if="p.url" :href="p.url" target="_blank" rel="noopener noreferrer">{{ shortUrl(p.url) }}</a><template v-else>{{ p.text }}</template></template></template><template v-else>{{ t('asv.desc.none') }}</template></p>
        <p v-if="inInbox(st.card.a)" class="asv-inbox-p"><span>{{ st.card.a.inboxUntil ? t('asv.inbox.until', { date: st.card.a.inboxUntil.split('-').reverse().join('.') }) : t('asv.inbox.stays') }}</span><button type="button" class="btn sm" @click="keep(st.card.a)">{{ t('asv.inbox.keep') }}</button></p>
        <dl class="asv-kv asv-pop-kv">
          <template v-if="st.card.a.task"><dt>{{ t('asv.f.task') }}</dt><dd>{{ st.card.a.task }}</dd></template>
          <template v-if="st.card.a.source"><dt>{{ t('asv.f.source') }}</dt><dd><a :href="st.card.a.source" target="_blank" rel="noopener noreferrer">{{ shortUrl(st.card.a.source) }} ↗</a></dd></template>
          <template v-if="st.card.a.level"><dt>{{ t('asv.f.level') }}</dt><dd>{{ st.card.a.level }}</dd></template>
          <template v-if="(st.card.a.tags || []).length"><dt>{{ t('asv.f.tags') }}</dt><dd class="asv-tags"><span v-for="x in st.card.a.tags" :key="x" class="asv-tag">#{{ x }}</span></dd></template>
          <template v-if="st.card.a.ticket"><dt>{{ t('asv.f.ticket') }}</dt><dd><a :href="st.card.a.ticket" target="_blank" rel="noopener noreferrer">{{ st.card.a.ticketName || ticketLabel(st.card.a.ticket) }} ↗</a></dd></template>
          <dt>{{ t('asv.f.folder') }}</dt><dd><code>{{ where(st.card.a.folder) }}</code><template v-if="local(st.card.a)"> · {{ t('asv.local') }}</template></dd>
          <template v-if="st.card.a.note"><dt>{{ t('asv.f.note') }}</dt><dd>{{ st.card.a.note }}</dd></template>
        </dl>
        <details class="asv-pop-f"><summary>{{ t('asv.f.used') }} · {{ st.card.a.used.length }}</summary>
          <template v-if="st.card.a.used.length"><code v-for="u in st.card.a.used" :key="u" class="asv-used">{{ u }}</code></template><span v-else class="never">{{ t('asv.unused') }}</span>
        </details>
        <details class="asv-pop-f"><summary>{{ t('asv.card.where') }}</summary>
          <dl class="asv-kv asv-pop-kv"><dt>{{ st.card.a.external ? t('asv.f.listed') : t('asv.f.where') }}</dt><dd><code>{{ where(st.card.a.file) }}</code></dd>
            <template v-if="st.card.a.session"><dt>{{ t('asv.f.session') }}</dt><dd><code>{{ st.card.a.session }}</code></dd></template>
            <template v-if="st.card.a.external"><dt>{{ t('asv.f.far') }}</dt><dd><code>{{ st.card.a.url }}</code></dd></template></dl>
        </details>
        <div class="row"><button type="button" class="btn" @click="copyRef(st.card.a)">{{ st.copied === keyOf(st.card.a) ? t('asv.copied') : t('asv.copy') }}</button><button type="button" class="btn primary" @click="select(st.card.a)">{{ t('asv.card.all') }}</button></div>
      </div>

      <!-- a click: the whole screen for the asset -->
      <div v-if="st.sel" class="asv-full" role="dialog" aria-modal="true" :aria-label="label(st.sel)">
        <div class="asv-full-pv" :class="{ far: st.sel.external }">
          <img v-if="previewOf(st.sel) === 'image'" :src="fileUrl(st.sel.file, st.sel.changed || st.sel.mtime)" :alt="label(st.sel)">
          <video v-else-if="previewOf(st.sel) === 'video'" :src="fileUrl(st.sel.file)" controls preload="metadata"></video>
          <audio v-else-if="previewOf(st.sel) === 'audio'" :src="fileUrl(st.sel.file)" controls preload="metadata"></audio>
          <iframe v-else-if="previewOf(st.sel) === 'page'" :key="st.sel.file + st.version" class="asv-page" :src="pageUrl(st.sel, st.version)" sandbox="allow-scripts" :title="label(st.sel)"></iframe>
          <div v-else-if="previewOf(st.sel) === 'text' || previewOf(st.sel) === 'data'" class="asv-textpv">
            <p v-if="st.textState === 'big'" class="hintline">{{ t('asv.text.big', { size: size(st.sel.size) }) }}</p>
            <p v-else-if="st.textState === 'fail'" class="err" role="alert">{{ t('asv.err.other') }}</p>
            <StateLine v-else-if="st.textState === 'loading'" loading />
            <div v-else-if="previewOf(st.sel) === 'text'" class="md asv-text" v-html="textHtml"></div>
            <pre v-else class="asv-data">{{ st.text }}</pre>
          </div>
          <span v-else-if="st.sel.external" class="asv-faron">{{ t('asv.far.none', { host: (st.sel.url.split('/')[2] || '') }) }}</span>
          <a v-else-if="st.sel.type === 'link'" class="asv-linkpv" :href="hrefOf(st.sel)" target="_blank" rel="noopener noreferrer">{{ st.sel.url }}</a>
          <span v-else class="asv-icon big">{{ (base(st.sel.file).split('.').pop() || '').toUpperCase() }}</span>
          <button v-if="shown.length > 1" type="button" class="asv-full-nav l" :aria-label="t('asv.prev')" @click="step(-1)">‹</button>
          <button v-if="shown.length > 1" type="button" class="asv-full-nav r" :aria-label="t('asv.next')" @click="step(1)">›</button>
        </div>
        <div class="asv-full-info">
          <div class="asv-ph"><b>{{ label(st.sel) }}</b><button id="asv-full-x" type="button" class="icon-btn" :aria-label="t('lv.close')" :title="t('lv.close')" @click="closeFull"><Icon name="close" /></button></div>
          <dl class="asv-kv">
            <dt>{{ t('asv.f.type') }}</dt><dd>{{ typeName(st.sel.type) }}<template v-if="st.sel.external"> · {{ t('asv.external') }}</template><template v-if="st.sel.size"> · {{ size(st.sel.size) }}</template><b v-if="st.sel.over" class="asv-overt"> · {{ t('asv.over', { max: st.sel.max }) }}</b></dd>
            <template v-if="when(st.sel)"><dt>{{ t('asv.f.date') }}</dt><dd>{{ when(st.sel) }}</dd></template>
            <template v-if="st.sel.note"><dt>{{ t('asv.f.note') }}</dt><dd>{{ st.sel.note }}</dd></template>
            <template v-if="st.sel.source"><dt>{{ t('asv.f.source') }}</dt><dd><a :href="st.sel.source" target="_blank" rel="noopener noreferrer">{{ shortUrl(st.sel.source) }} ↗</a></dd></template>
            <template v-if="st.sel.level"><dt>{{ t('asv.f.level') }}</dt><dd>{{ st.sel.level }}</dd></template>
            <dt>{{ t('asv.f.tags') }}</dt><dd class="asv-tags">
              <span v-for="x in (st.sel.tags || [])" :key="x" class="asv-tag">#{{ x }}<button v-if="!st.sel.host && !st.sel.sibling" type="button" :aria-label="t('asv.tags.drop', { tag: x })" :title="t('asv.tags.drop', { tag: x })" @click="dropTag(st.sel, x)">×</button></span>
              <template v-if="!st.sel.host && !st.sel.sibling"><input id="asv-tagnew" v-model="st.tagNew" class="inp asv-taginp" list="asv-taglist" autocomplete="off" :placeholder="t('asv.tags.ph')" :aria-label="t('asv.tags.ph')" @keydown.enter.prevent="addTag()" @keydown="$event.key === ',' && ($event.preventDefault(), addTag())" @blur="st.tagNew && addTag()"><datalist id="asv-taglist"><option v-for="x in allTags" :key="x" :value="x"></option></datalist></template>
              <span v-else-if="!(st.sel.tags || []).length" class="never">{{ t('asv.tags.none') }}</span>
            </dd>
            <template v-if="st.sel.task"><dt>{{ t('asv.f.task') }}</dt><dd>{{ st.sel.task }}</dd></template>
            <template v-if="st.sel.ticket"><dt>{{ t('asv.f.ticket') }}</dt><dd><a :href="st.sel.ticket" target="_blank" rel="noopener noreferrer">{{ st.sel.ticketName || ticketLabel(st.sel.ticket) }} ↗</a></dd></template>
            <template v-if="st.sel.session"><dt>{{ t('asv.f.session') }}</dt><dd><code>{{ st.sel.session }}</code></dd></template>
            <template v-if="st.sel.external"><dt>{{ t('asv.f.far') }}</dt><dd><code>{{ st.sel.url }}</code></dd></template>
            <dt>{{ st.sel.external ? t('asv.f.listed') : t('asv.f.where') }}</dt><dd><code>{{ where(st.sel.file) }}</code><template v-if="local(st.sel)"> · {{ t('asv.local') }}</template></dd>
            <template v-if="previewOf(st.sel) === 'page'"><dt>{{ t('asv.f.versions') }}</dt><dd>
              <span v-if="!st.versions.length" class="never">{{ t('asv.versions.none') }}</span>
              <span v-else class="asv-vers">
                <button type="button" :aria-pressed="String(!st.version)" @click="st.version = ''"><b>{{ t('asv.versions.now') }}</b></button>
                <button v-for="(v, i) in st.versions" :key="v.hash" type="button" :aria-pressed="String(st.version === v.hash)" :title="v.subject" @click="st.version = v.hash"><b>{{ st.versions.length - i }}</b> <span>{{ v.subject }}</span> <small>{{ when({ mtime: v.date }) }} · <code>{{ v.short }}</code></small></button>
              </span></dd></template>
            <dt>{{ t('asv.f.used') }}</dt><dd><template v-if="st.sel.used.length"><code v-for="u in st.sel.used" :key="u" class="asv-used">{{ u }}</code></template><span v-else class="never">{{ t('asv.unused') }}</span></dd>
          </dl>
          <div v-if="st.sel.host || st.sel.sibling" class="asv-desc">
            <p class="hintline">{{ st.sel.sibling ? t('asv.sib.ro', { name: st.sel.sibling }) : t('asv.host.ro') }}</p>
            <p v-if="st.sel.description" class="asv-pop-d asv-ro-d"><template v-for="(p, i) in linkParts(st.sel.description)" :key="i"><a v-if="p.url" :href="p.url" target="_blank" rel="noopener noreferrer">{{ shortUrl(p.url) }}</a><template v-else>{{ p.text }}</template></template></p>
          </div>
          <div v-else-if="st.sel.type !== 'link' || st.sel.external" class="asv-desc">
            <label for="asv-desc">{{ t('asv.f.desc') }}</label>
            <textarea id="asv-desc" v-model="st.desc" class="inp" rows="4" :placeholder="t('asv.desc.ph')"></textarea>
            <p v-if="linkParts(st.sel.description).some(p => p.url)" class="asv-desc-links"><a v-for="p in linkParts(st.sel.description).filter(x => x.url)" :key="p.url" :href="p.url" target="_blank" rel="noopener noreferrer">{{ shortUrl(p.url) }} ↗</a></p>
            <div class="row"><small class="hintline">{{ t('asv.desc.hint') }}</small><span class="sp"></span><button class="btn" type="button" :disabled="st.desc === (st.sel.description || '')" @click="saveDesc()">{{ t('asv.desc.save') }}</button></div>
          </div>
          <div v-if="!st.sel.host && !st.sel.sibling && (!local(st.sel) && st.sel.type !== 'link' || st.sel.external)" class="asv-move">
            <label for="asv-move">{{ t('asv.move') }}</label>
            <div class="row"><select id="asv-move" v-model="st.moveTo" class="inp"><option v-for="f in ownFolders" :key="f" :value="f">{{ f }}</option></select><button class="btn" type="button" :disabled="!st.moveTo || st.moveTo === st.sel.folder" @click="moveSel()">{{ t('asv.move.do') }}</button></div>
          </div>
          <div class="asv-acts">
            <button type="button" class="btn primary" @click="copyRef(st.sel)">{{ st.copied === keyOf(st.sel) ? t('asv.copied') : t('asv.copy') }}</button>
            <a v-if="st.sel.url" class="btn" :href="hrefOf(st.sel)" target="_blank" rel="noopener noreferrer">{{ t('asv.open') }} ↗</a>
            <a v-else-if="previewOf(st.sel) === 'page'" class="btn" :href="pageUrl(st.sel, st.version)" target="_blank" rel="noopener">{{ t('asv.open') }}</a>
            <a v-else class="btn" :href="fileUrl(st.sel.file)" target="_blank" rel="noopener">{{ t('asv.open') }}</a>
            <span class="sp"></span>
            <button v-if="!st.sel.host && !st.sel.sibling" class="btn" type="button" @click="askDelete">{{ st.sel.url ? t('ds.remove') : t('ds.delete') }}</button>
          </div>
          <DeleteAsk :del="del" :question="delText" :yes="st.sel.url ? t('ds.remove') : t('del.file')" :third="st.sel.url ? '' : t('del.onlyEntry')" @yes="doRemove(false)" @third="doRemove(true)" />
          <p v-if="st.msg && st.bad" class="err" role="alert"><b>{{ st.msg }}</b> <span>{{ t('me.err.reload') }}</span></p>
          <p v-else-if="st.msg" class="note" role="status">{{ st.msg }}</p>
        </div>
      </div>
    </template>
    </template>
  </section>`,
};
