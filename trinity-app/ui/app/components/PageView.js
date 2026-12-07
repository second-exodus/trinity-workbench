import { Icon } from './Icon.js';
import { reactive, computed, watch, onMounted, onBeforeUnmount, nextTick } from 'vue';
import { t } from '../core/i18n.js';
import { api } from '../core/api.js';
import { mdToHtml } from '../core/markdown.js';
import { useUnsaved } from '../core/leave.js';
import { useLayer } from '../core/layers.js';
import { seiten, changed, tabOf } from '../core/pages.js';
import { onLive } from '../core/live.js';
import { frameFor } from '../core/blockframe.js';
import { navPages, loadNavPages } from '../core/navpages.js';
import OverviewView, { LIB } from './OverviewView.js';
import DbView from './DbView.js';
import PageAi from './PageAi.js';
import { app } from '../core/store.js';
import BlockBuild from './BlockBuild.js';
import { split, join, kindOf, fenceOf, move, insert, replace, GROUPS, assetMd, itemOf, builtFence, emptyBlock } from '../core/pageblocks.js';

/**
 * One text page (T-DX9D step 2, design entwicklung/design/seiten-speicherort.html, screen 1): crumbs, title, where it
 * lives (a button: Im Projekt · Nur auf diesem Rechner · Im trinity-internal — the last greyed until step 4), the text,
 * its sub-pages as cards with „+ Unterseite“. „Bearbeiten“ turns it into Markdown with a „/“ menu for blocks
 * (headings, lists, a note, code, a table, a new sub-page, a link to another page). A link to a page is written
 * [Name](seite:<id>) and opens the page. Only top pages move; a sub-page lives where its parent lives.
 * Step 2b: „/Block“ and „/Dashboard“ put a live block of the Übersicht (its sealed frame, core/blockframe.js) or a whole
 * block page (OverviewView embed) into the text. In the file it stays readable for every AI and for GitHub:
 *   ```trinity-block            ```trinity-block
 *   block: git                  dashboard: team:seite-abc
 *   ```                         ```
 * Blocks are built as before (Anpassen, Block bauen); a text page only shows them.
 * Step 3: a page of kind „datenbank“ shows its entries below the text (components/DbView.js); „/Datenbank“ puts a
 * database into any text (database: <id>, optional view: <view id>) or makes a new one right there.
 * Seiten mit KI (design entwicklung/design/seiten-mit-ki.html, Fassung 2; docs/seiten-mit-ki.md): the page shows its
 * Markdown block by block (core/pageblocks.js). A click on text edits only that block; „+“ at the margin opens the
 * „/“ menu in groups (Text, Medien, Seiten, Trinity, Daten und Dashboard) right there, ⠿ moves a block (drag, or
 * ↑ ↓ on it). Changes gather until „Speichern“ (Strg+S): one save, one commit, like „Bearbeiten“. „Bearbeiten“ stays the
 * whole Markdown; „Mit Trinity schreiben“ opens the AI modal for this place, „Neuer Block mit Trinity“ Block bauen.
 */
const FENCE = /^```trinity-block[ \t]*\r?\n([\s\S]*?)\r?\n```[ \t]*$/gm;
const FENCE_TEXT = (k, v) => '\n```trinity-block\n' + k + ': ' + v + '\n```\n‸';

export default {
  name: 'PageView',
  // crumb: the first word of the crumbs (in the internal „Seiten“, components/PlatformPages.js)
  props: { id: { type: String, required: true }, crumb: { type: String, default: '' } },
  components: { Icon, OverviewView, DbView, PageAi, BlockBuild },
  emits: ['pick'],
  directives: { focus: { mounted: el => el.focus() } },
  setup(props, { emit }) {
    const st = reactive({ loading: true, error: '', p: null, edit: false, title: '', body: '', base: '', busy: false, msg: '', bad: false,
      where: false, sub: false, subName: '', ai: false, aiPart: '', aiAt: -1, aiWish: '', aiSaving: false });
    // the page as blocks: items { id, src }; edit = the block being written (draft), at/how = where the „/“ menu puts
    // what it makes (insert before index at, or replace the block at), drag/over = moving, assets = Memory › Assets
    const bl = reactive({ items: [], dirty: false, edit: -1, draft: '', at: -1, how: 'insert', drag: -1, over: -1, assets: null, kind: '', build: false, buildAt: -1, locked: false, tap: -1, up: false });
    let seed = 0;
    const toItems = body => split(body).map(src => ({ id: ++seed, src }));
    const working = () => join(bl.items.map(x => x.src));
    const slash = reactive({ open: false, q: '', at: -1, i: 0, mode: '', name: '', x: 12, y: 34 });
    // where the cursor is in the textarea (a hidden copy with the same font measures it), so the menu opens under it
    function caretAt(pos) {
      if (!ta) return;
      const cs = getComputedStyle(ta), m = document.createElement('div');
      for (const k of ['fontFamily', 'fontSize', 'fontWeight', 'lineHeight', 'letterSpacing', 'paddingTop', 'paddingLeft', 'paddingRight', 'borderTopWidth', 'borderLeftWidth', 'tabSize']) m.style[k] = cs[k];
      Object.assign(m.style, { position: 'absolute', visibility: 'hidden', whiteSpace: 'pre-wrap', overflowWrap: 'break-word', width: ta.clientWidth + 'px', top: '0', left: '-9999px' });
      m.textContent = st.body.slice(0, pos);
      const mark = document.createElement('span'); mark.textContent = 'x'; m.appendChild(mark);
      document.body.appendChild(m);
      const lh = parseFloat(cs.lineHeight) || 20;
      const y = ta.offsetTop + mark.offsetTop - ta.scrollTop + lh + 4, x = ta.offsetLeft + mark.offsetLeft;
      m.remove();
      slash.y = Math.max(ta.offsetTop + 8, Math.min(y, ta.offsetTop + ta.clientHeight - 8));
      slash.x = Math.max(8, Math.min(x, ta.offsetLeft + ta.clientWidth - 370));
    }
    let ta = null;
    async function load() {
      st.loading = true; st.error = '';
      try {
        const r = await api.seite(props.id); if (r.ok === false) throw new Error(t('sv.err.' + (r.error || 'x'), { e: r.error || '' }));
        st.p = r; st.stale = false;
        if (!bl.dirty && bl.edit < 0) bl.items = toItems(r.body || '');
        // a new page from „Mit Trinity bauen“ (NavOwn.js): the AI modal opens with the wish
        if (app.pageAiWish && app.pageAiWish.id === props.id) { Object.assign(st, { aiWish: app.pageAiWish.wish, aiPart: '', aiAt: -1, ai: true }); app.pageAiWish = null; }
        if (r.viewers) live.viewers = r.viewers;
        if (r.editor !== undefined) live.editor = r.editor || null;
      }
      catch (e) { st.error = e.message || '?'; } finally { st.loading = false; }
    }
    onMounted(load);
    const live = reactive({ viewers: [], editor: null });
    const inInternal = () => !!st.p && st.p.where === 'internal' && !st.p.offline;
    async function beat(editing = false) {
      if (!inInternal()) return null;
      try { const r = await api.seiteView(props.id, editing); if (r) { live.viewers = r.viewers || []; live.editor = r.editor || null; } return r; } catch { return null; }
    }
    let beatTimer = null;
    watch(() => st.p && st.p.id, () => { clearInterval(beatTimer); if (inInternal()) { beat(st.edit); beatTimer = setInterval(() => beat(st.edit), 30000); } });
    onBeforeUnmount(() => { clearInterval(beatTimer); if (st.edit) beat(false); });
    watch(() => seiten.rev, () => { if (!st.edit && !bl.dirty && bl.edit < 0) load(); });
    // step 4d: someone changed something (the internal reports it, engine/ui.js broadcasts „data“). Not writing: the page
    // reloads, viewers included. Writing: nothing is replaced under the hands — a line says so, „Neu laden“ takes theirs.
    onLive(async () => {
      if (!st.p || st.busy) return;
      if (!st.edit && !bl.dirty && bl.edit < 0) { load(); return; }
      try { const r = await api.seite(props.id); if (r && r.ok !== false) { if (r.version !== undefined && st.p.version !== undefined && r.version !== st.p.version) st.stale = true; if (r.viewers) live.viewers = r.viewers; } } catch { /* the next event tries again */ }
    });
    function takeTheirs() { st.edit = false; slash.open = false; Object.assign(bl, { dirty: false, edit: -1, locked: false }); beat(false); load(); }
    useUnsaved(() => (st.edit && (st.title !== st.p?.title || st.body !== st.base)) || bl.dirty || (bl.edit >= 0 && bl.draft !== ((bl.items[bl.edit] || {}).src || '')));
    const say = (m, bad = false) => { st.msg = m; st.bad = bad; };
    // the engine lists the page itself as the last crumb; above it are its parents
    const parents = computed(() => (st.p ? (st.p.crumbs || []).filter(c => c.id !== st.p.id) : []));
    const top = computed(() => !!st.p && !parents.value.length);
    // each block as the page shows it: Markdown, or a ```trinity-block (a block, a dashboard, a database)
    const parts = computed(() => bl.items.map(x => {
      const kv = fenceOf(x.src), base = { id: x.id, src: x.src, kind: kindOf(x.src) };
      if (kv && kv.block) return { ...base, block: kv.block };
      if (kv && kv.dashboard) return { ...base, dash: kv.dashboard };
      if (kv && kv.database) return { ...base, db: kv.database, view: kv.view || '' };
      const it = itemOf(kv, LIB);
      if (it) return { ...base, ...(it.missing ? { gone: it.missing } : { item: it }) };
      if (emptyBlock(x.src)) return { ...base, empty: true };
      return { ...base, html: mdToHtml(x.src, { doc: true }) };
    }));
    // the code blocks of the Übersicht (with their html), loaded once when a part or the menu needs them
    const ov = reactive({ blocks: [], loaded: false });
    async function loadBlocks() {
      if (ov.loaded) return;
      try { const r = await api.overview(30, false); ov.blocks = r.blocks || []; ov.loaded = true; } catch { /* the part says it is missing */ }
    }
    watch(parts, p => { if (p.some(x => x.block)) loadBlocks(); if (p.some(x => x.dash) && !navPages.loaded) loadNavPages(); }, { immediate: true });
    const blockOf = id => ov.blocks.find(b => b.id === id) || null;
    const frameKey = (b, n) => 'sb-' + props.id.replace(/[^a-z0-9]/gi, '-') + '-' + n + '-' + b.id;
    const frameOf = (b, n) => frameFor(frameKey(b, n), b.html, b.needs, { writes: b.writes, block: { id: b.id, title: b.title } });
    const dashboards = computed(() => ['team', 'me'].flatMap(sc => (navPages[sc] || []).map(p => ({ key: sc + ':' + p.id, name: p.name || p.id, me: sc === 'me' }))));
    const dashOf = key => dashboards.value.find(d => d.key === key) || null;
    // a click on a page link [Name](seite:…) opens that page
    function onText(e) {
      const a = e.target.closest('.md-link');
      const to = a && a.getAttribute('title');
      if (to && to.startsWith('seite:')) { e.preventDefault(); emit('pick', to); }
    }
    async function startEdit() {
      if (st.p.offline) { say(t('sv.offline'), true); return; }
      // in the internal one person writes the text at a time (F1): ask for the lock first
      if (st.p.where === 'internal') { const r = await beat(true); if (!r || r.ok === false) { say(r && r.editor ? t('sv.locked', { name: r.editor.name }) : t('sv.err.' + ((r && r.error) || 'x'), { e: (r && r.error) || '' }), true); return; } }
      Object.assign(st, { edit: true, title: st.p.title, body: st.p.body || '', base: st.p.body || '', msg: '' }); nextTick(() => { ta = document.getElementById('sv-body'); if (ta) ta.focus(); });
    }
    function cancel() { st.edit = false; slash.open = false; say(''); beat(false); }
    async function save() {
      if (st.busy) return;
      st.busy = true; say('');
      try {
        // the version that was opened: if someone saved in between, the internal says so instead of overwriting
        const r = await api.seiteSave(props.id, st.title.trim() || st.p.title, st.body, st.p.version);
        if (r.ok === false) {
          // someone else changed it meanwhile, or holds the text: say so, keep what was written
          if (r.error === 'conflict' && st.p.where === 'internal') { say(t('sv.err.changed'), true); return; }
          if (r.error === 'editing') { say(t('sv.locked', { name: (r.editor && r.editor.name) || '?' }), true); return; }
          say(t('sv.err.' + (r.error || 'x'), { e: r.error || '' }), true); return;
        }
        st.edit = false; slash.open = false; beat(false);
        say(r.committed ? t('kn.saved.commit') : t('kn.saved'));
        await changed(); await load();
      } catch (e) { say(t('ep.failed', { msg: e.message || '' }), true); } finally { st.busy = false; }
    }
    function keys(e) {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') { e.preventDefault(); save(); return; }
      if (slash.open && slash.mode === '') {
        if (e.key === 'ArrowDown') { e.preventDefault(); slash.i = Math.min(slash.i + 1, shown.value.length - 1); return; }
        if (e.key === 'ArrowUp') { e.preventDefault(); slash.i = Math.max(slash.i - 1, 0); return; }
        if (e.key === 'Enter' && shown.value.length) { e.preventDefault(); choose(shown.value[slash.i]); return; }
        if (e.key === 'Escape') { e.preventDefault(); slash.open = false; return; }
      }
    }
    // „/“ at the start of a line or after a space opens the blocks; typing filters them
    function typed() {
      if (!ta) ta = document.getElementById('sv-body');
      const pos = ta.selectionStart, before = st.body.slice(0, pos);
      const m = /(^|\s)\/([\p{L}\d-]*)$/u.exec(before);
      if (m) { Object.assign(slash, { open: true, q: m[2].toLowerCase(), at: pos - m[2].length - 1, mode: '' }); if (slash.i >= shown.value.length) slash.i = 0; caretAt(pos); }
      else if (slash.mode === '') slash.open = false;
    }
    function openBlocks() { if (!ta) ta = document.getElementById('sv-body'); Object.assign(slash, { open: true, q: '', at: -1, i: 0, mode: '' }); caretAt(ta ? ta.selectionStart : 0); }
    const menuGroups = computed(() => GROUPS.map(g => ({ id: g.id, items: g.items.filter(b => (!st.edit || (!b.ai && b.id !== 'p')) && (!slash.q || t('sv.b.' + b.id).toLowerCase().includes(slash.q) || b.id.startsWith(slash.q))) })).filter(g => g.items.length));
    const shown = computed(() => menuGroups.value.flatMap(g => g.items));
    // replace „/query“ (or insert at the cursor) with text; ‸ marks where the cursor goes
    function put(text) {
      if (!st.edit) { putBlocks(text); return; }
      const pos = ta ? ta.selectionStart : st.body.length;
      const from = slash.at >= 0 ? slash.at : pos, to = slash.at >= 0 ? from + 1 + slash.q.length : pos;
      const lineStart = from === 0 || st.body[from - 1] === '\n';
      const ins = (lineStart || !text.includes('\n') ? '' : '\n') + text;
      const cur = ins.indexOf('‸');
      const clean = ins.replace('‸', '');
      st.body = st.body.slice(0, from) + clean + st.body.slice(to);
      Object.assign(slash, { open: false, q: '', at: -1, i: 0, mode: '', name: '' });
      nextTick(() => { if (ta) { const c = from + (cur >= 0 ? cur : clean.length); ta.focus(); ta.setSelectionRange(c, c); } });
    }
    function choose(b) {
      if (!b) return;
      if (b.ask === 'built') { Object.assign(bf, { title: '', src: 'tasks', what: 'done', by: b.id === 'num' ? 'none' : 'week', view: b.id === 'num' ? 'number' : 'bars', chart: b.id === 'chart' }); }
      if (b.ask) { slash.mode = b.ask; slash.name = ''; if (b.ask === 'block') loadBlocks(); if (b.ask === 'dash' && !navPages.loaded) loadNavPages(); if (b.ask === 'asset') loadAssets(b.id); return; }
      if (b.ai) { aiHere(b.ai); return; }
      if (!st.edit) { makeBlock(b.ins); return; }
      put(b.ins);
    }
    // ── the page as blocks ──
    async function lockIfNeeded() {
      if (st.p.where !== 'internal' || bl.locked) return true;
      const r = await beat(true);
      if (!r || r.ok === false) { say(r && r.editor ? t('sv.locked', { name: r.editor.name }) : t('sv.err.' + ((r && r.error) || 'x'), { e: (r && r.error) || '' }), true); return false; }
      bl.locked = true; return true;
    }
    let dta = null;
    function grow() { dta = document.getElementById('sb-draft'); if (dta) { dta.style.height = 'auto'; dta.style.height = dta.scrollHeight + 'px'; } }
    function focusDraft(c = -1) { nextTick(() => { grow(); if (!dta) return; dta.focus(); const p = c < 0 ? dta.value.length : c; dta.setSelectionRange(p, p); }); }
    async function editBlock(i, e) {
      if (e && e.target.closest('a, button, input, select, textarea, iframe, video, audio, summary')) return;
      if (st.edit || st.p.offline || bl.edit === i || (e && String(window.getSelection && window.getSelection()).trim())) return;
      if (!(await lockIfNeeded())) return;
      finishBlock();
      bl.edit = i; bl.draft = bl.items[i].src; focusDraft();
    }
    // the block written: one block, more (a blank line splits), or none (gone)
    function finishBlock() {
      if (bl.edit < 0) return;
      const i = bl.edit, was = bl.items[i] ? bl.items[i].src : '';
      bl.edit = -1;
      if (slash.open && bl.how === 'replace') slash.open = false;
      const srcs = split(bl.draft).filter(x => !emptyBlock(x));   // an empty table goes, it would show as a tiny grid
      if (srcs.length === 1 && srcs[0] === was) return;
      bl.items = replace(bl.items, i, srcs.map(src => ({ id: ++seed, src })));
      if (was || srcs.length) bl.dirty = true;
    }
    function newBlock(at, src = '', caret = -1) {
      finishBlock();
      bl.items = insert(bl.items, Math.max(0, Math.min(at, bl.items.length)), [{ id: ++seed, src }]);
      bl.edit = Math.max(0, Math.min(at, bl.items.length - 1)); bl.draft = src; focusDraft(caret);
    }
    async function startFirst() { if (await lockIfNeeded()) newBlock(0); }
    function draftBlur() { setTimeout(() => { const a = document.activeElement; if (a && (a.id === 'sb-draft' || a.closest('.sb-menu'))) return; finishBlock(); }, 0); }
    const MARK = /^(\s*)([-*+] \[[ xX]\] |[-*+] |\d+[.)] |> )/;
    function draftKeys(e) {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') { e.preventDefault(); saveBlocks(); return; }
      if (slash.open && slash.mode === '' && bl.how === 'replace') {
        if (e.key === 'ArrowDown') { e.preventDefault(); slash.i = Math.min(slash.i + 1, shown.value.length - 1); return; }
        if (e.key === 'ArrowUp') { e.preventDefault(); slash.i = Math.max(slash.i - 1, 0); return; }
        if (e.key === 'Enter' && shown.value.length) { e.preventDefault(); choose(shown.value[slash.i]); return; }
        if (e.key === 'Escape') { e.preventDefault(); slash.open = false; return; }
      }
      if (e.key === 'Escape') { e.preventDefault(); finishBlock(); return; }
      if (!dta) dta = document.getElementById('sb-draft');
      const atEnd = dta && dta.selectionStart === bl.draft.length && dta.selectionEnd === bl.draft.length;
      if (e.key === 'Enter' && !e.shiftKey && atEnd) {
        const k = kindOf(bl.draft), lines = bl.draft.split('\n'), last = lines[lines.length - 1], m = MARK.exec(last);
        // a list or quote: Enter goes on with the same mark; on an empty item the block ends and a new one starts
        if (m && ['ul', 'ol', 'todo', 'quote'].includes(k)) {
          e.preventDefault();
          if (last.trim() === m[0].trim()) { bl.draft = lines.slice(0, -1).join('\n'); const i = bl.edit; finishBlock(); newBlock(i + 1); return; }
          const next = /^\d+/.test(m[2]) ? m[2].replace(/\d+/, d => String(+d + 1)) : m[2].replace('[x]', '[ ]').replace('[X]', '[ ]');
          bl.draft += '\n' + m[1] + next; nextTick(() => { grow(); dta.setSelectionRange(bl.draft.length, bl.draft.length); });
          return;
        }
        if (['p', 'h1', 'h2', 'h3'].includes(k) && bl.draft.trim()) { e.preventDefault(); const i = bl.edit; finishBlock(); newBlock(i + 1); return; }
      }
      // an empty block: Backspace removes it and goes on at the end of the one before
      if (e.key === 'Backspace' && bl.draft === '') {
        e.preventDefault();
        const i = bl.edit; bl.edit = -1; bl.items = replace(bl.items, i, []);
        if (i > 0 && bl.items[i - 1] && !fenceOf(bl.items[i - 1].src)) { bl.edit = i - 1; bl.draft = bl.items[i - 1].src; focusDraft(); }
      }
    }
    function draftInput() {
      grow();
      const m = /^\/([\p{L}\d-]*)$/u.exec(bl.draft);
      if (m) openMenu(bl.edit, 'replace', m[1]);
      else if (slash.open && bl.how === 'replace' && slash.mode === '') slash.open = false;
    }
    // the „/“ menu of the block view: under the block it belongs to
    async function openMenu(at, how, q = '') {
      if (how === 'insert') { if (!(await lockIfNeeded())) return; finishBlock(); }
      const keep = how === 'replace' && slash.open && bl.how === how && bl.at === at;
      Object.assign(slash, { open: true, q: q.toLowerCase(), at: -1, mode: keep ? slash.mode : '', name: keep ? slash.name : '', i: keep ? Math.min(slash.i, Math.max(0, shown.value.length - 1)) : 0 });
      bl.at = at; bl.how = how;
      nextTick(() => {
        const list = document.querySelector('.sb-list');
        const el = list && list.querySelector(`.sb-blk[data-i="${how === 'replace' ? at : at - 1}"]`);
        slash.y = el ? el.offsetTop + el.offsetHeight + 4 : 4; slash.x = el ? el.offsetLeft : 0;
      });
    }
    function menuKeys(e) {
      if (e.key === 'ArrowDown') { e.preventDefault(); slash.i = Math.min(slash.i + 1, shown.value.length - 1); }
      else if (e.key === 'ArrowUp') { e.preventDefault(); slash.i = Math.max(slash.i - 1, 0); }
      else if (e.key === 'Enter') { e.preventDefault(); if (shown.value.length) choose(shown.value[slash.i]); }
      else if (e.key === 'Escape') { e.preventDefault(); slash.open = false; }
    }
    watch(() => slash.q, () => { slash.i = 0; });
    // a block from the menu: Markdown to write in at once (| = the cursor)
    function makeBlock(ins) {
      const c = ins.indexOf('‸'), src = ins.replace('‸', '');
      slash.open = false;
      if (bl.how === 'replace' && bl.edit === bl.at) { bl.draft = src; focusDraft(c); return; }
      newBlock(bl.at, src, c);
    }
    // a block made by a small form (a sub-page, a link, a block, a dashboard, a database, an asset)
    function putBlocks(text) {
      const srcs = split(String(text).replace('‸', '')).map(src => ({ id: ++seed, src }));
      Object.assign(slash, { open: false, q: '', at: -1, i: 0, mode: '', name: '' });
      if (!srcs.length) return;
      if (bl.how === 'replace' && bl.at >= 0 && bl.at < bl.items.length) { if (bl.edit === bl.at) bl.edit = -1; bl.items = replace(bl.items, bl.at, srcs); }
      else bl.items = insert(bl.items, Math.max(0, Math.min(bl.at, bl.items.length)), srcs);
      bl.dirty = true;
    }
    // Medien: a picture, a video or a file of Memory › Assets
    async function loadAssets(kind) {
      bl.kind = kind;
      if (bl.assets) return;
      try { const r = await api.assets(true); bl.assets = (r.assets || []).filter(a => a.file && !a.external); } catch { bl.assets = []; }
    }
    const PIC = /\.(png|jpe?g|gif|webp|svg|avif)$/i, VID = /\.(mp4|webm|mov|m4v)$/i;
    const assetList = computed(() => (bl.assets || []).filter(a => (bl.kind === 'img' ? PIC.test(a.file) : bl.kind === 'video' ? VID.test(a.file) : !PIC.test(a.file) && !VID.test(a.file)))
      .filter(a => !slash.name || (a.file + ' ' + (a.title || '')).toLowerCase().includes(slash.name.toLowerCase())).slice(0, 14));
    // new media right here (the menu's „Hochladen …“ or files dragged onto the page): the same upload as Memory › Assets
    // (POST /api/assets/upload: the asset rules choose the folder, type and size), then the block where the menu or the drop was
    const MAXB = 40 * 1024 * 1024;
    const readUrl = f => new Promise((ok, no) => { const r = new FileReader(); r.onload = () => ok(r.result); r.onerror = no; r.readAsDataURL(f); });
    async function uploadMd(files) {
      const out = [];
      bl.up = true; say(t('asv.uploading'));
      for (const f of files) {
        try {
          if (f.size > MAXB) throw new Error(t('asv.err.size'));
          const r = await api.assetUpload({ name: f.name || 'screenshot.png', data: await readUrl(f) });
          if (!r.ok) throw new Error(t('asv.err.' + (r.error || 'other')));
          out.push(assetMd({ file: r.file }));
        } catch (e) { say(t('asv.upload.fail', { name: f.name || 'screenshot', why: e.message }), true); }
      }
      bl.up = false; bl.assets = null;
      if (out.length && !st.bad) say('');
      return out;
    }
    const PARA = '\n\n';
    const upAccept = computed(() => (bl.kind === 'img' ? 'image/*' : bl.kind === 'video' ? 'video/*' : ''));
    let upKeep = null;
    function pickUpload() { upKeep = { at: slash.at, q: slash.q, how: bl.how, bat: bl.at, pos: ta ? ta.selectionStart : -1 }; document.getElementById('sb-up')?.click(); }
    async function onUpload(e) {
      const files = [...(e.target.files || [])]; e.target.value = '';
      if (!files.length || !upKeep) return;
      const k = upKeep; upKeep = null;
      const mds = await uploadMd(files);
      if (!mds.length) return;
      Object.assign(slash, { at: k.at, q: k.q }); bl.how = k.how; bl.at = k.bat;
      if (st.edit && ta && k.pos >= 0 && k.at < 0) ta.setSelectionRange(k.pos, k.pos);
      put(mds.join(PARA) + PARA + '‸');
    }
    // files dragged onto the page: a line shows where they land (before the block under the pointer, else at the end)
    const hasFiles = e => [...(e.dataTransfer?.types || [])].includes('Files');
    function fileOver(e, n) { if (!hasFiles(e) || st.p.offline) return; e.preventDefault(); if (n !== undefined) bl.over = n; }
    async function dropFiles(e) {
      if (!hasFiles(e)) return;
      e.preventDefault();
      const at = bl.over; bl.over = -1;
      const files = [...(e.dataTransfer.files || [])];
      if (!files.length || st.p.offline || bl.up) return;
      if (!st.edit && !(await lockIfNeeded())) return;
      const mds = await uploadMd(files);
      if (!mds.length) return;
      if (st.edit) { Object.assign(slash, { at: -1, q: '' }); put(mds.join(PARA) + PARA + '‸'); return; }
      finishBlock();
      bl.how = 'insert'; bl.at = at >= 0 ? at : bl.items.length;
      putBlocks(mds.join(PARA));
    }
    function fileLeave(e) { if (!e.currentTarget.contains(e.relatedTarget)) bl.over = -1; }
    // Daten und Dashboard: a number or a chart (the Baukasten's form), a widget of the Übersicht
    const bf = reactive({ title: '', src: 'tasks', what: 'done', by: 'week', view: 'bars', chart: true });
    function putBuilt() { put('\n' + builtFence({ ...bf, title: bf.title.trim() || t('ov.b.src.' + bf.src) }) + '\n‸'); }
    const putWidget = id => put(FENCE_TEXT('widget', id));
    const widgetList = computed(() => LIB.map(id => ({ id, name: t('ov.blk.' + id), say: t('ov.lib.' + id) })).filter(w => !slash.name || (w.name + ' ' + w.say).toLowerCase().includes(slash.name.toLowerCase())));
    // Trinity in the menu: write at this place (the AI modal) or build a new block here (Block bauen)
    function aiHere(kind) {
      const at = bl.at;
      slash.open = false;
      if (bl.how === 'replace' && bl.edit === at) { bl.draft = ''; finishBlock(); }
      if (kind === 'block') { bl.buildAt = at; bl.build = true; return; }
      st.aiPart = ''; st.aiAt = at; st.ai = true;
    }
    async function blockBuilt(r) {
      bl.build = false;
      if (!r || !r.block) return;
      ov.loaded = false; await loadBlocks();
      bl.at = bl.buildAt; bl.how = 'insert';
      putBlocks(FENCE_TEXT('block', r.block.id));
    }
    // moving: drag ⠿ onto another block, or ↑ ↓ on ⠿
    function dragStart(e, i) { finishBlock(); bl.drag = i; e.dataTransfer.effectAllowed = 'move'; try { e.dataTransfer.setData('text/plain', String(i)); } catch { /* old browsers */ } }
    function dragEnd() { bl.drag = -1; bl.over = -1; }
    function dropAt(i) { const from = bl.drag; if (from < 0) return; dragEnd(); if (from === i) return; bl.items = move(bl.items, from, i > from ? i + 1 : i); bl.dirty = true; }
    function gripKeys(e, i) {
      const to = e.key === 'ArrowUp' ? i - 1 : e.key === 'ArrowDown' ? i + 2 : null;
      if (to === null || to < 0 || to > bl.items.length) return;
      e.preventDefault(); finishBlock();
      bl.items = move(bl.items, i, to); bl.dirty = true;
      nextTick(() => { const g = document.querySelector(`.sb-blk[data-i="${e.key === 'ArrowUp' ? i - 1 : i + 1}"] .sb-grip`); if (g) g.focus(); });
    }
    async function saveBlocks() {
      finishBlock();
      if (!bl.dirty || st.busy) return;
      st.busy = true; say('');
      try {
        const r = await api.seiteSave(props.id, st.p.title, working(), st.p.version);
        if (r.ok === false) {
          if (r.error === 'conflict' && st.p.where === 'internal') { say(t('sv.err.changed'), true); return; }
          if (r.error === 'editing') { say(t('sv.locked', { name: (r.editor && r.editor.name) || '?' }), true); return; }
          say(t('sv.err.' + (r.error || 'x'), { e: r.error || '' }), true); return;
        }
        bl.dirty = false; slash.open = false;
        if (bl.locked) { bl.locked = false; beat(false); }
        say(r.committed ? t('kn.saved.commit') : t('kn.saved'));
        await changed(); await load();
      } catch (e) { say(t('ep.failed', { msg: e.message || '' }), true); } finally { st.busy = false; }
    }
    function dropBlocks() { Object.assign(bl, { edit: -1, dirty: false }); slash.open = false; bl.items = toItems(st.p.body || ''); if (bl.locked) { bl.locked = false; beat(false); } say(''); }
    const blockList = computed(() => ov.blocks.filter(b => !slash.name || (b.title + ' ' + b.id).toLowerCase().includes(slash.name.toLowerCase())).slice(0, 14));
    const dashList = computed(() => dashboards.value.filter(d => !slash.name || d.name.toLowerCase().includes(slash.name.toLowerCase())).slice(0, 14));
    const putBlock = b => put(FENCE_TEXT('block', b.id));
    const putDash = d => put(FENCE_TEXT('dashboard', d.key));
    // „/Datenbank“: an existing one, or a new one made below this page
    const dbs = computed(() => { const out = []; const walk = l => { for (const s of l) { if (s.kind === 'datenbank') out.push(s); walk(s.children || []); } }; walk(seiten.tree); return out; });
    const dbList = computed(() => dbs.value.filter(d => !slash.name || d.title.toLowerCase().includes(slash.name.toLowerCase())).slice(0, 12));
    const dbTitle = id => { const d = dbs.value.find(x => x.id === id); return d ? d.title : id; };
    const putDb = d => put(FENCE_TEXT('database', d.id));
    async function makeDb() {
      const name = slash.name.trim(); if (!name) return;
      const r = await api.dbNew(props.id, name, '');
      if (!r || r.ok === false) { say(t('sv.err.' + ((r && r.error) || 'x'), { e: (r && r.error) || '' }), true); return; }
      put(FENCE_TEXT('database', r.id)); changed();
    }
    // „/Unterseite“: the sub-page is made at once, its link goes into the text
    async function makeSub() {
      const name = slash.name.trim(); if (!name) return;
      const r = await api.seiteNew(props.id, name, '');
      if (!r || r.ok === false) { say(t('sv.err.' + ((r && r.error) || 'x'), { e: (r && r.error) || '' }), true); return; }
      put(`[${name}](${tabOf(r.id)})‸`);
      changed();
    }
    const allPages = computed(() => { const out = []; const walk = (l, up) => { for (const s of l) { out.push({ id: s.id, title: s.title, path: [...up, s.title].join(' › ') }); walk(s.children || [], [...up, s.title]); } }; walk(seiten.tree, []); return out.filter(x => x.id !== props.id); });
    const linkList = computed(() => allPages.value.filter(x => !slash.name || x.path.toLowerCase().includes(slash.name.toLowerCase())).slice(0, 12));
    useLayer(() => slash.open, () => { slash.open = false; }, { el: () => document.querySelector('.sv-slash'), keep: [() => document.getElementById('sv-body'), () => document.getElementById('sb-draft'), () => document.activeElement && document.activeElement.closest('.sb-gut')], outside: true });
    // where the page lives
    useLayer(() => st.where, () => { st.where = false; }, { el: () => document.querySelector('.sv-pop'), keep: [() => document.querySelector('.sv-where')], outside: true });
    // the internal can be picked when it is connected and knows this project (step 4b)
    const offInternal = computed(() => !seiten.internalReady);
    async function moveTo(to) {
      st.where = false;
      if (!st.p || to === st.p.where || !top.value) return;
      st.busy = true; say('');
      try {
        const r = await api.seiteMove(props.id, to);
        if (r.ok === false) { say(t('sv.err.' + (r.error || 'x'), { e: r.error || '' }), true); return; }
        await changed(); emit('pick', tabOf(r.id));
      } catch (e) { say(t('ep.failed', { msg: e.message || '' }), true); } finally { st.busy = false; }
    }
    async function addSub() {
      const name = st.subName.trim(); if (!name) return;
      const r = await api.seiteNew(props.id, name, '');
      if (!r || r.ok === false) { say(t('sv.err.' + ((r && r.error) || 'x'), { e: (r && r.error) || '' }), true); return; }
      st.sub = false; st.subName = '';
      emit('pick', tabOf(r.id)); changed();
    }
    // Mit Trinity bearbeiten (PageAi.js): what is marked on the page becomes the scope „Nur Auswahl“
    function openAi() {
      const sel = window.getSelection ? window.getSelection() : null;
      const inPage = sel && sel.rangeCount && document.querySelector('.sv-parts') && document.querySelector('.sv-parts').contains(sel.anchorNode);
      const part = inPage ? String(sel).trim() : '';
      st.aiPart = part && working().includes(part) ? part : '';
      st.aiAt = -1; st.ai = true;
    }
    async function aiApply(body) {
      st.aiSaving = true;
      try {
        const r = await api.seiteSave(props.id, st.p.title, body, st.p.version);
        if (r.ok === false) { say(r.error === 'editing' ? t('sv.locked', { name: (r.editor && r.editor.name) || '?' }) : t('sv.err.' + (r.error || 'x'), { e: r.error || '' }), true); return; }
        st.ai = false; Object.assign(bl, { dirty: false, edit: -1 });
        if (bl.locked) { bl.locked = false; beat(false); }
        say(r.committed ? t('kn.saved.commit') : t('kn.saved'));
        await changed(); await load();
      } catch (e) { say(t('ep.failed', { msg: e.message || '' }), true); } finally { st.aiSaving = false; }
    }
    const aiFoot = computed(() => (st.p ? t('pai.foot.' + (st.p.where === 'local' ? 'local' : st.p.where === 'internal' ? 'internal' : 'git')) : ''));
    const aiAtText = computed(() => (st.aiAt > 0 && bl.items[st.aiAt - 1] ? bl.items[st.aiAt - 1].src : ''));
    return { upAccept, pickUpload, onUpload, fileOver, dropFiles, fileLeave, bf, putBuilt, putWidget, widgetList, bl, working, aiAtText, editBlock, finishBlock, newBlock, startFirst, draftBlur, draftKeys, draftInput, openMenu, menuKeys, menuGroups, assetList, assetMd, blockBuilt, dragStart, dragEnd, dropAt, gripKeys, saveBlocks, dropBlocks, openAi, aiApply, aiFoot, takeTheirs, live, dbList, dbTitle, putDb, makeDb, parts, ov, blockOf, frameKey, frameOf, dashOf, blockList, dashList, putBlock, putDash, st, t, parents, top, onText, startEdit, cancel, save, keys, typed, openBlocks, shown, slash, choose, makeSub, linkList, put, moveTo, offInternal, addSub, seiten, emit, tabOf };
  },
  template: `
  <!-- „/ Neuer Block mit Trinity“: Block bauen in place of the page; the block lands where „+“ was -->
  <BlockBuild v-if="bl.build && st.p" :block="null" :scope="st.p.where === 'local' ? 'me' : 'team'" :pages="[]" current="" place="none" :back-to="st.p.title" @back="bl.build = false" @saved="blockBuilt" />
  <div v-else class="sv-page" @dragover="fileOver($event)" @drop="dropFiles" @dragleave="fileLeave">
    <input id="sb-up" type="file" multiple hidden :accept="upAccept" @change="onUpload">
    <p v-if="st.loading && !st.p" class="tf-empty framed" role="status">{{ t('ds.loading') }}</p>
    <div v-else-if="st.error" class="ep-err"><p class="err" role="alert">{{ st.error }}</p></div>
    <template v-else-if="st.p">
      <nav class="sv-crumb" :aria-label="t('sv.crumbs')">
        <span>{{ crumb || t('nav.page.own') }}</span>
        <template v-for="c in parents" :key="c.id"> › <a href="#" @click.prevent="emit('pick', tabOf(c.id))">{{ c.title }}</a></template>
        › <b>{{ st.p.title }}</b>
      </nav>
      <header class="sv-head">
        <div class="sv-trow">
          <input v-if="st.edit" id="sv-title" v-model="st.title" class="inp sv-title-in" :aria-label="t('sv.title')">
          <h1 v-else class="sv-title">{{ st.p.title }}</h1>
          <span class="sv-acts">
            <template v-if="st.edit">
              <button type="button" class="btn" @click="cancel">{{ t('pfs.cancel') }}</button>
              <button type="button" class="btn primary" :disabled="st.busy" @click="save">{{ st.busy ? t('sv.saving') : t('sv.save') }}</button>
            </template>
            <template v-else-if="bl.dirty">
              <small class="sb-unsaved" role="status">{{ t('sb.unsaved') }}</small>
              <button type="button" class="btn" :disabled="st.busy" @click="dropBlocks">{{ t('pai.drop') }}</button>
              <button type="button" class="btn primary" data-trinity="page.save" :disabled="st.busy" @mousedown.prevent @click="saveBlocks">{{ st.busy ? t('sv.saving') : t('sv.save') }}</button>
            </template>
            <template v-else>
              <button type="button" class="btn pai-btn" data-trinity="page.ai" :disabled="!!st.p.offline" @mousedown.prevent @click="openAi"><span aria-hidden="true">✦</span>{{ t('pai.btn') }}</button>
              <button type="button" class="btn" :disabled="!!st.p.offline" :title="t('sv.edit.say')" @click="startEdit">{{ t('sv.edit') }}</button>
            </template>
          </span>
        </div>
        <div class="sv-meta">
          <span class="sv-wwrap">
            <button type="button" class="sv-where" :class="'w-' + st.p.where" :aria-expanded="String(st.where)" :disabled="st.busy" @click="st.where = !st.where"><i aria-hidden="true"></i>{{ t('sst.where.' + st.p.where) }} ▾</button>
            <div v-if="st.where" class="sv-pop" role="menu">
              <h5>{{ t('sv.where.q') }}</h5>
              <button v-for="w in ['git', 'local', 'internal']" :key="w" type="button" role="menuitemradio" class="sv-opt" :class="{ on: st.p.where === w }" :aria-checked="String(st.p.where === w)"
                :disabled="w === 'internal' ? offInternal : (!top && st.p.where !== w)" @click="moveTo(w)">
                <span class="r" aria-hidden="true"></span><b>{{ t('sst.where.' + w) }}</b>
                <small>{{ w === 'internal' ? t(seiten.connected ? 'sv.where.internal.later' : 'sv.where.internal.off') : t('sv.where.' + w + '.say') }}</small>
              </button>
              <p class="sv-popf">{{ top ? t('sv.where.move') : t('sv.where.sub') }}</p>
            </div>
          </span>
          <code class="sv-path">{{ st.p.file }}</code>
          <span v-if="live.viewers.length" class="sv-live" :title="live.viewers.map(v => v.name).join(', ')"><b><span v-for="v in live.viewers.slice(0, 4)" :key="v.id">{{ (v.name || '?').split(/\s+/).map(x => x[0]).join('').slice(0, 2).toUpperCase() }}</span></b>{{ t('sv.viewers', { n: live.viewers.length }) }}</span>
          <span v-if="live.editor && !st.edit" class="sv-lock">{{ t('sv.locked', { name: live.editor.name }) }}</span>
          <span v-if="st.p.offline" class="sv-offline">{{ t('sv.offline') }}</span>
        </div>
      </header>

      <p v-if="st.edit && st.stale" class="mig sv-stale" role="status"><span>{{ t('sv.stale') }}</span><button type="button" class="btn sm" @click="takeTheirs">{{ t('sv.stale.take') }}</button></p>
      <p v-if="!st.edit && bl.dirty && st.stale" class="mig sv-stale" role="status"><span>{{ t('sv.stale') }}</span><button type="button" class="btn sm" @click="takeTheirs">{{ t('sv.stale.take') }}</button></p>
      <div v-if="st.edit" class="sv-edwrap">
        <div class="sv-tools"><button type="button" class="link" @click="openBlocks">/ {{ t('sv.blocks') }}</button><small class="hintline">{{ t('sv.ed.hint') }}</small></div>
        <textarea id="sv-body" v-model="st.body" class="inp mono sv-ed" spellcheck="true" :aria-label="t('sv.body')" @input="typed" @click="typed" @keydown="keys"></textarea>
        <div v-if="slash.open" class="sv-slash sb-menu" :style="{ top: slash.y + 'px', left: slash.x + 'px' }" role="listbox" :aria-label="t('sv.blocks')">
          <template v-if="slash.mode === ''">
            <input v-if="!st.edit && bl.how === 'insert'" v-model="slash.q" class="inp sb-q" :placeholder="t('sb.find')" :aria-label="t('sb.find')" v-focus @keydown="menuKeys">
            <div class="sb-groups">
              <div v-for="g in menuGroups" :key="g.id" class="sb-grp" :data-g="g.id" role="group" :aria-label="t('sb.g.' + g.id)">
                <h5>{{ t('sb.g.' + g.id) }}</h5>
                <button v-for="x in g.items" :key="x.id" type="button" role="option" :data-trinity="'page.block.' + x.id" :aria-selected="String(shown.indexOf(x) === slash.i)" :class="{ on: shown.indexOf(x) === slash.i }" @mousedown.prevent="choose(x)">
                  <i aria-hidden="true">{{ x.ico }}</i><b>{{ t('sv.b.' + x.id) }}</b><small>{{ t('sv.b.' + x.id + '.say') }}</small>
                </button>
              </div>
            </div>
            <p v-if="!shown.length" class="tf-empty">{{ t('sv.b.none') }}</p>
          </template>
          <form v-else-if="slash.mode === 'sub'" class="sv-slf" @submit.prevent="makeSub">
            <label class="field"><span>{{ t('sv.sub.name') }}</span><input v-model="slash.name" class="inp" v-focus @keydown.esc="slash.open = false"></label>
            <button type="submit" class="btn sm primary" :disabled="!slash.name.trim()">{{ t('nav.page.create') }}</button>
          </form>
          <template v-else-if="slash.mode === 'block'">
            <input v-model="slash.name" class="inp" :placeholder="t('sv.block.find')" :aria-label="t('sv.block.find')" v-focus @keydown.esc="slash.open = false">
            <button v-for="b in blockList" :key="b.id" type="button" role="option" @mousedown.prevent="putBlock(b)"><b>{{ b.title || b.id }}</b><small>{{ b.id }}</small></button>
            <p v-if="!blockList.length" class="tf-empty">{{ ov.loaded ? t('sv.block.none') : t('ds.loading') }}</p>
          </template>
          <template v-else-if="slash.mode === 'db'">
            <input v-model="slash.name" class="inp" :placeholder="t('db.find')" :aria-label="t('db.find')" v-focus @keydown.esc="slash.open = false" @keydown.enter.prevent="dbList.length ? putDb(dbList[0]) : makeDb()">
            <button v-for="d in dbList" :key="d.id" type="button" role="option" @mousedown.prevent="putDb(d)"><b>{{ d.title }}</b><small>{{ d.id }}</small></button>
            <button v-if="slash.name.trim()" type="button" role="option" @mousedown.prevent="makeDb"><b>+ {{ t('db.newhere', { name: slash.name.trim() }) }}</b><small>{{ t('db.newhere.say') }}</small></button>
            <p v-else-if="!dbList.length" class="tf-empty">{{ t('db.none.yet') }}</p>
          </template>
          <template v-else-if="slash.mode === 'dash'">
            <input v-model="slash.name" class="inp" :placeholder="t('sv.dash.find')" :aria-label="t('sv.dash.find')" v-focus @keydown.esc="slash.open = false">
            <button v-for="d in dashList" :key="d.key" type="button" role="option" @mousedown.prevent="putDash(d)"><b>{{ d.name }}</b><small>{{ d.me ? t('ov.onlyme') : t('sv.dash.team') }}</small></button>
            <p v-if="!dashList.length" class="tf-empty">{{ t('sv.dash.none') }}</p>
          </template>
          <template v-else-if="slash.mode === 'link'">
            <input v-model="slash.name" class="inp" :placeholder="t('sv.link.find')" :aria-label="t('sv.link.find')" v-focus @keydown.esc="slash.open = false">
            <button v-for="x in linkList" :key="x.id" type="button" role="option" @mousedown.prevent="put('[' + x.title + '](' + tabOf(x.id) + ')‸')"><b>{{ x.title }}</b><small>{{ x.path }}</small></button>
            <p v-if="!linkList.length" class="tf-empty">{{ t('sv.link.none') }}</p>
          </template>
          <form v-else-if="slash.mode === 'built'" class="sv-slf sb-built" @submit.prevent="putBuilt">
            <label class="field"><span>{{ t('ov.b.title') }}</span><input v-model="bf.title" class="inp" v-focus :placeholder="t('ov.b.src.' + bf.src)" @keydown.esc="slash.open = false"></label>
            <label class="field"><span>{{ t('ov.b.src') }}</span><select v-model="bf.src" class="inp"><option v-for="x in ['tasks', 'commits', 'runs']" :key="x" :value="x">{{ t('ov.b.src.' + x) }}</option></select></label>
            <label v-if="bf.src === 'tasks'" class="field"><span>{{ t('ov.b.what') }}</span><select v-model="bf.what" class="inp"><option value="done">{{ t('ov.l.done') }}</option><option value="new">{{ t('ov.l.new') }}</option></select></label>
            <template v-if="bf.chart">
              <label class="field"><span>{{ t('ov.b.by') }}</span><select v-model="bf.by" class="inp"><option value="week">{{ t('ov.b.by.time') }}</option><option value="kind">{{ t('ov.b.by.kind') }}</option><option value="person">{{ t('ov.b.by.person') }}</option></select></label>
              <label class="field"><span>{{ t('ov.b.view') }}</span><select v-model="bf.view" class="inp"><option value="bars">{{ t('ov.b.view.bars') }}</option><option value="line">{{ t('ov.b.view.line') }}</option><option value="hbars">{{ t('ov.b.view.hbars') }}</option></select></label>
            </template>
            <button type="submit" class="btn sm primary">{{ t('sb.put') }}</button>
          </form>
          <template v-else-if="slash.mode === 'widget'">
            <input v-model="slash.name" class="inp" :placeholder="t('sb.widget.find')" :aria-label="t('sb.widget.find')" v-focus @keydown.esc="slash.open = false" @keydown.enter.prevent="widgetList.length && putWidget(widgetList[0].id)">
            <button v-for="w in widgetList" :key="w.id" type="button" role="option" @mousedown.prevent="putWidget(w.id)"><b>{{ w.name }}</b><small>{{ w.say }}</small></button>
          </template>
          <template v-else-if="slash.mode === 'asset'">
            <button type="button" role="option" class="sb-upbtn" data-trinity="page.upload" :disabled="bl.up" @mousedown.prevent="pickUpload"><b>⤒ {{ bl.up ? t('asv.uploading') : t('sb.up') }}</b><small>{{ t('sb.up.say') }}</small></button>
            <input v-model="slash.name" class="inp" :placeholder="t('sb.asset.find')" :aria-label="t('sb.asset.find')" v-focus @keydown.esc="slash.open = false" @keydown.enter.prevent="assetList.length && put(assetMd(assetList[0]))">
            <button v-for="x in assetList" :key="x.file" type="button" role="option" @mousedown.prevent="put(assetMd(x))"><b>{{ x.title || x.file.split('/').pop() }}</b><small>{{ x.file }}</small></button>
            <p v-if="!assetList.length" class="tf-empty">{{ bl.assets ? t('sb.asset.none') : t('ds.loading') }}</p>
          </template>
        </div>
      </div>
      <!-- the page as blocks (core/pageblocks.js): + and ⠿ at the margin, a click on text writes that block -->
      <div v-else-if="parts.length" class="sv-parts sb-list" :class="{ 'sb-ro': !!st.p.offline }">
        <div v-for="(x, n) in parts" :key="x.id" class="sb-blk" :data-i="n" :class="['sb-' + x.kind, { 'sb-over': bl.over === n && bl.drag !== n, 'sb-drag': bl.drag === n, 'sb-on': bl.edit === n }]"
          @dragover="bl.drag >= 0 ? ($event.preventDefault(), bl.over = n) : fileOver($event, n)" @drop="bl.drag >= 0 && ($event.preventDefault(), dropAt(n))" @click="bl.tap = n" :data-tap="bl.tap === n ? '' : null">
          <span v-if="!st.p.offline" class="sb-gut">
            <button type="button" class="sb-plus" data-trinity="page.add" :aria-label="t('sb.add')" :title="t('sb.add')" @mousedown.prevent @click="openMenu(n + 1, 'insert')">+</button>
            <button type="button" class="sb-grip" draggable="true" :aria-label="t('sb.move')" :title="t('sb.move')" @dragstart="dragStart($event, n)" @dragend="dragEnd" @keydown="gripKeys($event, n)">⠿</button>
          </span>
          <textarea v-if="bl.edit === n" id="sb-draft" v-model="bl.draft" class="sb-draft" :class="'sb-d-' + x.kind" rows="1" spellcheck="true" :aria-label="t('sb.block')" :placeholder="t('sb.ph')" @input="draftInput" @keydown="draftKeys" @blur="draftBlur"></textarea>
          <button v-else-if="x.empty" type="button" class="sb-emptyblk" @click="editBlock(n)">{{ t('sb.table.empty') }}</button>
          <div v-else-if="x.html" class="sv-md sb-md" v-html="x.html" @click="onText($event); editBlock(n, $event)"></div>
          <figure v-else-if="x.block" class="locks sv-emb">
            <figcaption><h4>{{ blockOf(x.block) ? blockOf(x.block).title : x.block }}<span>{{ t('sv.emb.block') }}</span></h4></figcaption>
            <iframe v-if="blockOf(x.block)" class="ov-frame" sandbox="allow-scripts" :data-frame="frameKey(blockOf(x.block), x.id)" :title="blockOf(x.block).title" :srcdoc="frameOf(blockOf(x.block), x.id)"></iframe>
            <p v-else class="tf-empty">{{ ov.loaded ? t('sv.emb.gone', { id: x.block }) : t('ds.loading') }}</p>
          </figure>
          <figure v-else-if="x.item" class="sv-emb sv-dash sb-data">
            <div class="sv-dashin"><OverviewView :only="[x.item]" embed /></div>
          </figure>
          <p v-else-if="x.gone" class="tf-empty">{{ t('sv.emb.gone', { id: x.gone }) }}</p>
          <figure v-else-if="x.db" class="sv-emb sv-dash sv-dbemb">
            <figcaption><h4>{{ dbTitle(x.db) }}<span>{{ t('db.emb') }}</span></h4></figcaption>
            <DbView :id="x.db" :view="x.view" embed @pick="v => emit('pick', v)" />
          </figure>
          <figure v-else-if="x.dash" class="locks sv-emb sv-dash">
            <figcaption><h4>{{ dashOf(x.dash) ? dashOf(x.dash).name : x.dash }}<a href="#" class="link" @click.prevent="emit('pick', 'page:' + x.dash)">{{ t('sv.emb.open') }} ›</a></h4></figcaption>
            <div class="sv-dashin"><OverviewView :nav="x.dash" embed /></div>
          </figure>
        </div>
        <div v-if="slash.open && !st.edit" class="sv-slash sb-menu" :style="{ top: slash.y + 'px', left: slash.x + 'px' }" role="listbox" :aria-label="t('sv.blocks')">
          <template v-if="slash.mode === ''">
            <input v-if="!st.edit && bl.how === 'insert'" v-model="slash.q" class="inp sb-q" :placeholder="t('sb.find')" :aria-label="t('sb.find')" v-focus @keydown="menuKeys">
            <div class="sb-groups">
              <div v-for="g in menuGroups" :key="g.id" class="sb-grp" :data-g="g.id" role="group" :aria-label="t('sb.g.' + g.id)">
                <h5>{{ t('sb.g.' + g.id) }}</h5>
                <button v-for="x in g.items" :key="x.id" type="button" role="option" :data-trinity="'page.block.' + x.id" :aria-selected="String(shown.indexOf(x) === slash.i)" :class="{ on: shown.indexOf(x) === slash.i }" @mousedown.prevent="choose(x)">
                  <i aria-hidden="true">{{ x.ico }}</i><b>{{ t('sv.b.' + x.id) }}</b><small>{{ t('sv.b.' + x.id + '.say') }}</small>
                </button>
              </div>
            </div>
            <p v-if="!shown.length" class="tf-empty">{{ t('sv.b.none') }}</p>
          </template>
          <form v-else-if="slash.mode === 'sub'" class="sv-slf" @submit.prevent="makeSub">
            <label class="field"><span>{{ t('sv.sub.name') }}</span><input v-model="slash.name" class="inp" v-focus @keydown.esc="slash.open = false"></label>
            <button type="submit" class="btn sm primary" :disabled="!slash.name.trim()">{{ t('nav.page.create') }}</button>
          </form>
          <template v-else-if="slash.mode === 'block'">
            <input v-model="slash.name" class="inp" :placeholder="t('sv.block.find')" :aria-label="t('sv.block.find')" v-focus @keydown.esc="slash.open = false">
            <button v-for="b in blockList" :key="b.id" type="button" role="option" @mousedown.prevent="putBlock(b)"><b>{{ b.title || b.id }}</b><small>{{ b.id }}</small></button>
            <p v-if="!blockList.length" class="tf-empty">{{ ov.loaded ? t('sv.block.none') : t('ds.loading') }}</p>
          </template>
          <template v-else-if="slash.mode === 'db'">
            <input v-model="slash.name" class="inp" :placeholder="t('db.find')" :aria-label="t('db.find')" v-focus @keydown.esc="slash.open = false" @keydown.enter.prevent="dbList.length ? putDb(dbList[0]) : makeDb()">
            <button v-for="d in dbList" :key="d.id" type="button" role="option" @mousedown.prevent="putDb(d)"><b>{{ d.title }}</b><small>{{ d.id }}</small></button>
            <button v-if="slash.name.trim()" type="button" role="option" @mousedown.prevent="makeDb"><b>+ {{ t('db.newhere', { name: slash.name.trim() }) }}</b><small>{{ t('db.newhere.say') }}</small></button>
            <p v-else-if="!dbList.length" class="tf-empty">{{ t('db.none.yet') }}</p>
          </template>
          <template v-else-if="slash.mode === 'dash'">
            <input v-model="slash.name" class="inp" :placeholder="t('sv.dash.find')" :aria-label="t('sv.dash.find')" v-focus @keydown.esc="slash.open = false">
            <button v-for="d in dashList" :key="d.key" type="button" role="option" @mousedown.prevent="putDash(d)"><b>{{ d.name }}</b><small>{{ d.me ? t('ov.onlyme') : t('sv.dash.team') }}</small></button>
            <p v-if="!dashList.length" class="tf-empty">{{ t('sv.dash.none') }}</p>
          </template>
          <template v-else-if="slash.mode === 'link'">
            <input v-model="slash.name" class="inp" :placeholder="t('sv.link.find')" :aria-label="t('sv.link.find')" v-focus @keydown.esc="slash.open = false">
            <button v-for="x in linkList" :key="x.id" type="button" role="option" @mousedown.prevent="put('[' + x.title + '](' + tabOf(x.id) + ')‸')"><b>{{ x.title }}</b><small>{{ x.path }}</small></button>
            <p v-if="!linkList.length" class="tf-empty">{{ t('sv.link.none') }}</p>
          </template>
          <form v-else-if="slash.mode === 'built'" class="sv-slf sb-built" @submit.prevent="putBuilt">
            <label class="field"><span>{{ t('ov.b.title') }}</span><input v-model="bf.title" class="inp" v-focus :placeholder="t('ov.b.src.' + bf.src)" @keydown.esc="slash.open = false"></label>
            <label class="field"><span>{{ t('ov.b.src') }}</span><select v-model="bf.src" class="inp"><option v-for="x in ['tasks', 'commits', 'runs']" :key="x" :value="x">{{ t('ov.b.src.' + x) }}</option></select></label>
            <label v-if="bf.src === 'tasks'" class="field"><span>{{ t('ov.b.what') }}</span><select v-model="bf.what" class="inp"><option value="done">{{ t('ov.l.done') }}</option><option value="new">{{ t('ov.l.new') }}</option></select></label>
            <template v-if="bf.chart">
              <label class="field"><span>{{ t('ov.b.by') }}</span><select v-model="bf.by" class="inp"><option value="week">{{ t('ov.b.by.time') }}</option><option value="kind">{{ t('ov.b.by.kind') }}</option><option value="person">{{ t('ov.b.by.person') }}</option></select></label>
              <label class="field"><span>{{ t('ov.b.view') }}</span><select v-model="bf.view" class="inp"><option value="bars">{{ t('ov.b.view.bars') }}</option><option value="line">{{ t('ov.b.view.line') }}</option><option value="hbars">{{ t('ov.b.view.hbars') }}</option></select></label>
            </template>
            <button type="submit" class="btn sm primary">{{ t('sb.put') }}</button>
          </form>
          <template v-else-if="slash.mode === 'widget'">
            <input v-model="slash.name" class="inp" :placeholder="t('sb.widget.find')" :aria-label="t('sb.widget.find')" v-focus @keydown.esc="slash.open = false" @keydown.enter.prevent="widgetList.length && putWidget(widgetList[0].id)">
            <button v-for="w in widgetList" :key="w.id" type="button" role="option" @mousedown.prevent="putWidget(w.id)"><b>{{ w.name }}</b><small>{{ w.say }}</small></button>
          </template>
          <template v-else-if="slash.mode === 'asset'">
            <button type="button" role="option" class="sb-upbtn" data-trinity="page.upload" :disabled="bl.up" @mousedown.prevent="pickUpload"><b>⤒ {{ bl.up ? t('asv.uploading') : t('sb.up') }}</b><small>{{ t('sb.up.say') }}</small></button>
            <input v-model="slash.name" class="inp" :placeholder="t('sb.asset.find')" :aria-label="t('sb.asset.find')" v-focus @keydown.esc="slash.open = false" @keydown.enter.prevent="assetList.length && put(assetMd(assetList[0]))">
            <button v-for="x in assetList" :key="x.file" type="button" role="option" @mousedown.prevent="put(assetMd(x))"><b>{{ x.title || x.file.split('/').pop() }}</b><small>{{ x.file }}</small></button>
            <p v-if="!assetList.length" class="tf-empty">{{ bl.assets ? t('sb.asset.none') : t('ds.loading') }}</p>
          </template>
        </div>
      </div>
      <div v-else-if="st.p.kind !== 'datenbank' && !st.p.offline" class="sb-empty"><button type="button" class="btn" data-trinity="page.first" @click="startFirst">+ {{ t('sb.first') }}</button><small class="hintline">{{ t('sb.first.say') }}</small></div>
      <p v-else-if="st.p.kind !== 'datenbank'" class="tf-empty framed">{{ t('sv.empty') }}</p>
      <!-- a database page: its entries below the text -->
      <DbView v-if="st.p.kind === 'datenbank' && !st.edit" :id="id" @pick="v => emit('pick', v)" />
      <!-- Mit Trinity bearbeiten: the modal (PageAi.js); Übernehmen saves like Speichern -->
      <PageAi v-if="st.ai" kind="text" :title="st.p.title" :text="working()" :part="st.aiPart" :at="st.aiAt" :at-text="aiAtText" :wish="st.aiWish" :foot="aiFoot" :saving="st.aiSaving" @close="st.ai = false; st.aiWish = ''" @apply="aiApply" />

      <section class="sv-subs-wrap">
        <div class="eyebrow">{{ t('sv.subs') }}</div>
        <div class="sv-subs">
          <a v-for="c in st.p.children" :key="c.id" href="#" class="sv-sub" @click.prevent="emit('pick', tabOf(c.id))"><b><span><Icon name="pages" /></span>{{ c.title }}</b></a>
          <form v-if="st.sub" class="sv-sub sv-subnew" @submit.prevent="addSub">
            <input v-model="st.subName" class="inp" :placeholder="t('sv.sub.name')" :aria-label="t('sv.sub.name')" v-focus @keydown.esc="st.sub = false">
            <span class="sv-subacts"><button type="button" class="btn sm" @click="st.sub = false">{{ t('pfs.cancel') }}</button><button type="submit" class="btn sm primary" :disabled="!st.subName.trim()">{{ t('nav.page.create') }}</button></span>
          </form>
          <button v-else type="button" class="sv-sub sv-subadd" @click="st.sub = true">+ {{ t('sv.sub.add') }}</button>
        </div>
      </section>
      <p v-if="st.msg && st.bad" class="err" role="alert">{{ st.msg }}</p>
      <p v-else-if="st.msg" class="note" role="status">{{ st.msg }}</p>
    </template>
  </div>`,
};
