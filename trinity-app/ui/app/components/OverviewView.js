import { reactive, computed, watch, onMounted, ref } from 'vue';
import { t, I18n, fwd, back } from '../core/i18n.js';
import { api } from '../core/api.js';
import { onLive, onBlock, onShow } from '../core/live.js';
import { frameFor } from '../core/blockframe.js';
import BlockBuild from './BlockBuild.js';
import BlockPage from './BlockPage.js';
import { openAs } from '../core/windows.js';
import GraphMap from './GraphMap.js';
import BaselineView from './BaselineView.js';
import UsageView from './UsageView.js';
import CommunityUpdates from './CommunityUpdates.js';
import { app, projectName, openSettings, show } from '../core/store.js';
import { platform, openHandIns } from '../core/platform.js';
import { bars, line, widthOf } from '../core/charts.js';
import { loadNavPages } from '../core/navpages.js';
import ConfirmRow from './ConfirmRow.js';
import ChangePanel from './ChangePanel.js';
import PageHead from './PageHead.js';
import PageAi from './PageAi.js';
import { useLayer } from '../core/layers.js';
import { useUnsaved, leaveOk } from '../core/leave.js';
import { localPages } from '../core/stdnames.js';

/**
 * Übersicht: pages made of blocks. Trinity ships a simple page; "+ Seite" adds more (for the
 * team in git, or only for me on this machine); "+ Block" adds blocks from the library, the
 * builder (no code); "+ Block hinzufügen" opens Block bauen (BlockBuild.js): a code block with
 * three parts — Übersichts-Widget (the tile here), Detail-Seite (BlockPage.js, opened by a
 * click on the tile) and Modal (a slide in the welcome, NewsModal.js). Code blocks run in a
 * sealed frame (core/blockframe.js); they get data only through trinity.data(key), and only
 * what they declared. A tile draws again when its Hook fires and the Bedingung holds.
 * "Anpassen" to move, size and remove blocks; "Fertig" saves (team: a commit, never a push).
 */
const clone = x => JSON.parse(JSON.stringify(x));
// the pages as shown: a copy, Trinity's start page named in the person's language (core/stdnames.js)
const pagesOf = x => localPages(clone(x));
const SPANS = [[3, '¼'], [4, '⅓'], [6, '½'], [8, '⅔'], [9, '¾'], [12, 'ganz']];
const SPAN = { project: 12, next: 12, kpis: 12, flow: 12, open: 6, step: 6, oldest: 6, attn: 6, news: 6, kind: 6, person: 6, lead: 6, commits: 6, runs: 6, usage: 6, baseline: 12, 'brain-graph': 12 };
// every block the Übersicht knows, the standard ones too: a removed block always comes back from here
// blocks inside a text page (embed, only) share one answer of the engine for a short while: four boxes, one request
const shared = new Map();
let freshAfter = 0;   // a live change: what was fetched before it is old (set once per change, not by every box)
const changedNow = () => { if (Date.now() - freshAfter > 1500) freshAfter = Date.now(); };
function once(key, get) {
  const hit = shared.get(key);
  if (hit && hit.at >= freshAfter && Date.now() - hit.at < 20000) return hit.p;
  const p = get();
  shared.set(key, { at: Date.now(), p });
  p.catch(() => shared.delete(key));
  return p;
}
export const LIB = ['project', 'next', 'kpis', 'flow', 'open', 'step', 'oldest', 'attn', 'news', 'kind', 'person', 'lead', 'commits', 'runs', 'usage', 'baseline', 'brain-graph'];
// what each block is about, shown before its title ("Aufgaben – Offen nach Status"): nothing explains itself
const KIND = { project: 'project', next: 'tasks', kpis: 'tasks', flow: 'tasks', open: 'tasks', step: 'tasks', oldest: 'tasks', kind: 'tasks', person: 'tasks', lead: 'tasks', attn: 'hints', news: 'history', usage: 'usage', commits: 'git', runs: 'skills', baseline: 'project', 'brain-graph': 'brain' };
const SRC_KIND = { tasks: 'tasks', commits: 'git', runs: 'skills' };
const lang = () => I18n.state.lang;

function isoWeek(d) {
  const x = new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()));
  const day = x.getUTCDay() || 7;
  x.setUTCDate(x.getUTCDate() + 4 - day);
  return Math.ceil(((x - new Date(Date.UTC(x.getUTCFullYear(), 0, 1))) / 86400000 + 1) / 7);
}

export default {
  // nav: "<scope>:<id>" shows only that page, as an own page in the sidebar (Brain or Memory, core/navpages.js);
  // without it the Übersicht shows every page that has no nav
  // embed: the page inside a text page (components/PageView.js, „/Dashboard“): only its blocks, no head and no editing
  // only: these items alone, as blocks inside a text page (Seiten mit KI step 4: a number, a chart, a widget; PageView.js)
  props: { nav: { type: String, default: '' }, embed: Boolean, only: { type: Array, default: null } },
  setup(props) {
    const st = reactive({
      loading: true, error: '', range: 30, mine: false, edit: false, data: null,
      pages: { team: [], me: [] }, blocks: [], cur: 'team:0', removed: false, berr: {}, renaming: '', dirty: { team: false, me: false },
      picker: false, ptab: 'lib', who: 'team', msg: '', bad: false, saving: false, ask: '', review: false, addMenu: false, written: [], tasks: null, view: '', open: null, graphSel: '', build: null, redraw: {}, events: {},
      b: { title: t('ov.b.sample'), src: 'tasks', what: 'done', by: 'week', filter: '', view: 'bars', span: 6 },
    });
    async function load() {
      try {
        const r = await (props.embed ? once('ov:' + st.range + ':' + st.mine, () => api.overview(st.range, st.mine)) : api.overview(st.range, st.mine));
        st.data = r;
        if (!st.edit) { st.pages = pagesOf(r.pages); st.blocks = r.blocks; st.events = r.events || {}; fitCur(); }
        if (st.view === 'page' && st.open) st.open = r.blocks.find(b => b.id === st.open.id) || st.open;
        // pages with built blocks over tasks count from the task list
        if ([...r.pages.team, ...r.pages.me, { items: props.only || [] }].some(p => p.items.some(x => x.type === 'built' && x.src === 'tasks'))) needTasks();
      } catch (e) { st.error = e.message; } finally { st.loading = false; }
    }
    onMounted(load);
    onLive(() => { if (props.embed) { changedNow(); st.tasks = null; } if (!st.edit && st.view !== 'build') load(); });
    // a Hook fired and the Bedingung of a tile held: draw that tile again, with its new event
    onBlock(parts => {
      const ids = parts.filter(p => p.endsWith('/widget')).map(p => p.split('/')[0]);
      if (!ids.length) return;
      for (const id of ids) st.redraw[id] = (st.redraw[id] || 0) + 1;
      api.overview(st.range, st.mine).then(r => { st.events = r.events || {}; }).catch(() => {});
    });
    // "Seite öffnen" in the welcome
    // sidebar "⋯ › Anpassen" on an own page: it opens right in Anpassen (components/NavOwn.js)
    // (after the first load: while Anpassen is on, load() leaves the pages as they are)
    watch(() => [app.pageEdit, !!st.data], ([k, ready]) => { if (ready && props.nav && k === 'page:' + props.nav) { st.edit = true; app.pageEdit = ''; } }, { immediate: true });
    watch(() => app.overviewOpen, id => { if (id) { const b = st.blocks.find(x => x.id === id); if (b) openPage(b); app.overviewOpen = ''; } });
    function openPage(b) { if (b && b.has && b.has.page) { st.open = b; st.view = 'page'; window.scrollTo(0, 0); } }
    function openBuild(b = null) { st.build = b; st.view = 'build'; st.picker = false; window.scrollTo(0, 0); }
    function closeView() { st.view = ''; st.open = null; st.build = null; load(); }
    // Zurück from a sub-page names the page it was opened from: this own page, or the Übersicht (design standard B)
    const backTo = computed(() => (props.nav && page.value.p ? page.value.p.name : t('home.nav.overview')));
    // the card „Graph“: „Öffnen ›“ shows it big here, with the point that was picked on the card
    function openBaseline() { st.view = 'baseline'; window.scrollTo(0, 0); const m = document.querySelector('.home-main'); if (m) m.scrollTo(0, 0); }
    function openGraph(sel = '') { st.graphSel = typeof sel === 'string' ? sel : ''; st.view = 'graph'; window.scrollTo(0, 0); const m = document.querySelector('.home-main'); if (m) m.scrollTo(0, 0); }
    // „Im Graph zeigen“ on a puzzle page (RegistryEntry): { tab: 'overview', id: 'graph:<point>' }
    onShow('overview', id => { if (String(id).startsWith('graph:')) openGraph(String(id).slice(6)); });
    function openUsage() { st.view = 'usage'; window.scrollTo(0, 0); const m = document.querySelector('.home-main'); if (m) m.scrollTo(0, 0); }
    // Block bauen › Für Seite: every page (the Übersicht's and the own ones), the page on show first choice
    const buildPages = computed(() => ['team', 'me'].flatMap(scope => st.pages[scope].map((p, i) => ({ key: scope + ':' + i, scope, name: p.name, own: !!p.nav }))));
    async function built(r) {
      st.blocks = r.blocks;
      if (r.isNew && r.target !== 'none') {
        // the page chosen under „Für Seite“; a block only for me goes on a page only for me (never on the team's page in git)
        const [ts, ti] = String(r.target || '').split(':');
        const scope = r.block.scope === 'me' ? 'me' : ts === 'me' ? 'me' : 'team';
        let p = ts === scope && st.pages[scope][+ti] ? st.pages[scope][+ti] : page.value.scope === scope ? page.value.p : st.pages[scope][0];
        if (!p) { st.pages.me.push({ id: 'meine', name: t('ov.page.mine'), items: [] }); p = st.pages.me[st.pages.me.length - 1]; }
        p.items.push({ type: 'code', block: r.block.id, span: r.block.span });
        st.cur = scope + ':' + st.pages[scope].indexOf(p);
        try { const s2 = await api.overviewPages(scope, st.pages[scope], scope === 'team'); if (s2.ok) st.pages = pagesOf(s2.pages); } catch { mark(scope); }
      }
    }
    async function removeBlock(b) {
      try {
        const r = await api.overviewBlockRemove(b.id, b.scope);
        if (!r.ok) return say(r.error, true);
        st.blocks = r.blocks;
        // off every page that showed it
        for (const scope of ['team', 'me']) {
          const hit = st.pages[scope].some(p => p.items.some(x => x.type === 'code' && x.block === b.id));
          if (!hit) continue;
          for (const p of st.pages[scope]) p.items = p.items.filter(x => !(x.type === 'code' && x.block === b.id));
          await api.overviewPages(scope, st.pages[scope], scope === 'team');
        }
        closeView();
      } catch (e) { say(e.message, true); }
    }
    function setRange(r) { st.range = r; load(); }
    function setMine(m) { st.mine = m; load(); }
    const allPages = computed(() => [...st.pages.team.map((p, i) => ({ key: 'team:' + i, scope: 'team', p })), ...st.pages.me.map((p, i) => ({ key: 'me:' + i, scope: 'me', p }))]
      .filter(x => (props.nav ? x.scope + ':' + x.p.id === props.nav : !x.p.nav)));
    // the page on show must be one of these: an own page of the sidebar, or one of the Übersicht's
    function fitCur() { if (!allPages.value.some(x => x.key === st.cur) && allPages.value.length) st.cur = allPages.value[0].key; }
    // "Wo" while Anpassen on an own page: under "Eigene Seiten", or back among the Übersicht's pages
    function setNav(v) { const { p, scope } = page.value; if (v) p.nav = v; else delete p.nav; mark(scope); }
    const page = computed(() => { if (props.only) return { scope: 'team', p: { id: '', name: '', items: props.only } }; const [scope, i] = st.cur.split(':'); return { scope, p: st.pages[scope][+i] || st.pages.team[0] }; });
    const say = (m, bad = false) => { st.msg = m; st.bad = bad; };

    // ── labels for the buckets: weekdays for 7 days, calendar weeks otherwise ──
    const labels = computed(() => (st.data ? st.data.stats.buckets.map(b => (b.kind === 'day' ? new Date(b.to).toLocaleDateString(lang(), { weekday: 'short' }) : t('ov.week', { n: isoWeek(new Date(b.to)) }))) : []));
    const sum = a => (a || []).reduce((s, x) => s + x, 0);
    const delta = computed(() => { const k = st.data?.stats.kpis; if (!k || !k.doneBefore) return null; return Math.round(100 * (k.done - k.doneBefore) / k.doneBefore); });
    const lead = d => (d === null || d === undefined ? '–' : d < 1 ? t('ov.lead.lt1') : t('ov.lead.days', { n: Number(d).toLocaleString(lang()) }));
    const maxOf = rows => Math.max(1, ...rows.map(r => (r.open || 0) + (r.done || 0) + (r.v || 0)));
    const spanOf = item => item.span || (item.type ? 6 : SPAN[item.id] || 6);
    const personName = n => n || t('ov.noperson');
    const artName = a => (a === 'mcp' ? 'MCP' : t('lv.k.' + a));

    // ── built blocks: a description (data, grouping, view), counted here from the data ──
    async function needTasks() { if (!st.tasks) { try { st.tasks = (await (props.embed ? once('tasks', () => api.overviewData('tasks')) : api.overviewData('tasks'))).value; } catch { st.tasks = []; } } }
    function builtSeries(b) {
      const s = st.data?.stats; if (!s) return { labels: [], v: [] };
      if (b.src === 'commits') return { labels: labels.value, v: s.commits };
      if (b.src === 'runs') return { labels: labels.value, v: s.runs };
      const list = (st.tasks || []).filter(x => !b.filter || x.kind === b.filter);
      const key = b.what === 'new' ? 'created' : 'done';
      if (b.by === 'kind' || b.by === 'person') {
        const m = {};
        for (const x of list) { if (!x[key]) continue; const d = new Date(x[key]); if (d < new Date(s.buckets[0].from)) continue; const k = b.by === 'kind' ? x.kind : personName(x.person); m[k] = (m[k] || 0) + 1; }
        return { labels: Object.keys(m), v: Object.values(m) };
      }
      return { labels: labels.value, v: s.buckets.map(bk => list.filter(x => x[key] && new Date(x[key]) >= new Date(bk.from) && new Date(x[key]) <= new Date(bk.to)).length) };
    }
    function builtHtml(b, span) {
      const sr = builtSeries(b);
      if (b.by === 'none' || b.view === 'number') return `<div class="ov-big">${sum(sr.v)}<small>${t('ov.inrange', { n: st.range })}${b.filter ? ' · ' + t('ov.only', { what: b.filter }) : ''}</small></div>`;
      if (b.view === 'hbars') { const max = Math.max(1, ...sr.v); return '<div class="ov-hb">' + sr.labels.map((l, i) => `<div class="ov-hbr"><span>${l}</span><span class="tr"><i class="d" style="width:${100 * sr.v[i] / max}%"></i></span><span>${sr.v[i]}</span></div>`).join('') + '</div>'; }
      return '<div class="chart">' + (b.view === 'line' ? line(sr.v, sr.labels, widthOf(span)) : bars([{ v: sr.v, c: b.what === 'new' ? 'b-new' : 'b-done' }], sr.labels, widthOf(span))) + '</div>';
    }

    // ── code blocks: the tile in its sealed frame (core/blockframe.js); a click opens the Detail-Seite ──
    const blockOf = id => st.blocks.find(b => b.id === id) || null;
    // a code block says its area in block.json (kind), else it follows from what it reads
    function codeKind(b) {
      if (!b) return 'own';
      if (b.kind) return b.kind;
      const n = b.needs || [];
      const src = n.find(k => k.startsWith('quelle:'));
      return n.includes('graph') || n.includes('commits') ? 'git' : n.includes('tasks') ? 'tasks' : n.includes('skills') ? 'skills' : src ? 'source:' + src.slice(7) : 'own';
    }
    const kindOf = item => (item.type === 'built' ? SRC_KIND[item.src] || 'tasks' : item.type === 'code' ? codeKind(blockOf(item.block)) : KIND[item.id] || 'project');
    const titleOf = item => (item.type === 'built' ? item.title : item.type === 'code' ? (blockOf(item.block) || {}).title || item.block : t('ov.blk.' + item.id));
    const kindName = k => (k.startsWith('source:') ? k.slice(7) : t('ov.kind.' + k));
    const tileFrame = b => frameFor('b-' + b.id, b.html, b.needs, { event: st.events[b.id] || null, writes: b.writes, block: { id: b.id, title: b.title }, onError: m => { st.berr[b.id] = m; }, onOpen: () => { if (!st.edit) openPage(b); } });
    // a code block with part "page" shows its Detail-Seite right on the page (e.g. an own page that is one tool),
    // as tall as the room left in the window
    const room = el => Math.max(360, Math.round(window.innerHeight - el.getBoundingClientRect().top - 24));
    const pageFrame = b => frameFor('bpi-' + b.id, b.page, b.needs, { event: st.events[b.id] || null, writes: b.writes, block: { id: b.id, title: b.title }, max: room, onError: m => { st.berr[b.id] = m; } });

    // ── editing pages and blocks ──
    function mark(scope) { st.dirty[scope] = true; }
    function addPage() {
      const scope = st.mine ? 'me' : 'team';
      st.pages[scope].push({ id: 'seite-' + Date.now().toString(36), name: t('ov.page.new'), items: [] });
      st.cur = scope + ':' + (st.pages[scope].length - 1); st.renaming = st.cur; st.edit = true; mark(scope);
    }
    function renameDone(e) { const { p, scope } = page.value; p.name = e.target.value.trim() || t('ov.page.new'); st.renaming = ''; mark(scope); }
    // „Diese Seite entfernen“ and „Auf Standard zurücksetzen“ ask first, in the row (design standard D);
    // only the answer changes the page — an own page is then saved right away (one commit, as before)
    function removePage() {
      st.ask = '';
      const [scope, i] = st.cur.split(':'); if (scope === 'team' && st.pages.team[+i].std) return;
      st.pages[scope].splice(+i, 1); st.cur = 'team:0'; mark(scope);
      if (props.nav) { st.removed = true; saveEdit(true); }
    }
    function resetPage() { st.ask = ''; const { p, scope } = page.value; p.items = clone(st.data.pages.standard.items); mark(scope); say(t('ov.reset.done')); }
    const askText = computed(() => {
      if (st.ask === 'reset') return t('ue.reset.ask');
      const p = page.value.p;
      return t('nav.page.ask', { name: p ? p.name : '' }) + ' ' + (page.value.scope === 'me' ? t('nav.page.ask.me') : t('nav.page.ask.team'));
    });
    function setSpan(i, v) { page.value.p.items[i].span = +v; mark(page.value.scope); }
    function removeItem(i) { page.value.p.items.splice(i, 1); mark(page.value.scope); }
    let dragI = null;
    function dragStart(i) { dragI = i; }
    function dropOn(i) { if (dragI === null || dragI === i) return; const items = page.value.p.items; const it = items.splice(dragI, 1)[0]; items.splice(i, 0, it); dragI = null; mark(page.value.scope); }
    // Anpassen is a draft; „Fertig“ shows once what saving changes (design standard D.3), the panel saves
    const dirtyAny = computed(() => st.dirty.team || st.dirty.me);
    useUnsaved(() => st.edit && dirtyAny.value);
    const files = computed(() => {
      const f = (st.data && st.data.files) || {};
      return [...(st.dirty.team ? [{ path: f.team || 'trinity-memory/overview/pages.json', kind: 'mod' }] : []), ...(st.dirty.me ? [{ path: f.me || '.cache/overview-me.json', kind: 'mod' }] : [])];
    });
    function toggleEdit() {
      if (!st.edit) { st.edit = true; st.review = false; st.written = []; say(''); return; }
      if (!dirtyAny.value) { st.edit = false; st.renaming = ''; st.review = false; return; }
      st.review = true;
    }
    async function saveEdit(commit = true) {
      st.saving = true; say('');
      const wrote = files.value.map(f => f.path);
      try {
        for (const scope of ['team', 'me']) {
          if (!st.dirty[scope]) continue;
          const r = await api.overviewPages(scope, st.pages[scope], scope === 'team' && commit);
          if (!r.ok) return say(r.error, true);
          st.dirty[scope] = false;
          if (scope === 'team') say(r.committed ? t('ov.saved.commit') : t('ov.saved'));
          else say(t('ov.saved.me'));
          st.pages = pagesOf(r.pages);
        }
        st.edit = false; st.renaming = ''; st.review = false; st.written = wrote;
        loadNavPages();
        // an own page removed or moved into the Übersicht: show the Übersicht
        if (props.nav && (st.removed || !allPages.value.some(x => x.p.nav))) { st.removed = false; app.homeTab = 'overview'; }
        else fitCur();
      } catch (e) { say(e.message, true); } finally { st.saving = false; }
    }

    // ── + Block ──
    function openPicker() {
      st.picker = true; st.who = page.value.scope; st.ptab = 'lib'; needTasks();
      // the box stays where it was (below the blocks): bring it into view
      setTimeout(() => { const el = document.querySelector('.ov-picker'); if (el && el.scrollIntoView) el.scrollIntoView({ behavior: 'smooth', block: 'nearest' }); }, 30);
    }
    // the one „+“ of the blocks: Block bauen · Aus der Auswahl (design standard C), Esc and a click beside close it
    const addPop = ref(null), addBtn = ref(null);
    useLayer(() => st.addMenu, () => { st.addMenu = false; }, { el: addPop, keep: [addBtn], outside: true });
    function addPick(id) { st.addMenu = false; if (id === 'build') openBuild(); else openPicker(); }
    const libOn = id => page.value.p.items.some(x => x.id === id);
    const codeOn = id => page.value.p.items.some(x => x.type === 'code' && x.block === id);
    function addApp(b) { page.value.p.items.push({ type: 'code', block: b.id, span: b.span }); mark(page.value.scope); st.edit = true; say(t('ov.added', { title: b.title })); }
    function addLib(id) { page.value.p.items.push({ id }); mark(page.value.scope); st.edit = true; say(t('ov.added', { title: t('ov.blk.' + id) })); }
    function addBuilt() { page.value.p.items.push({ type: 'built', ...clone(st.b) }); mark(page.value.scope); st.edit = true; st.picker = false; say(t('ov.added', { title: st.b.title })); }
    const ago = at => { const d = Math.round((Date.now() - new Date(at)) / 3600000); return d < 1 ? t('ov.ago.now') : d < 24 ? t('ov.ago.h', { n: d }) : t('ov.ago.d', { n: Math.round(d / 24) }); };
    async function copy(text) { try { await navigator.clipboard.writeText(text); say(t('copy.ok')); } catch { say(t('copy.fail'), true); } }
    // Übergaben to me still open (trinity-internal › Personen › Team): at the top of Hinweise
    const handIn = computed(() => platform.handIn || []);
    function openHandIn() { openHandIns(); show('platform'); }
    function go(where) { if (where === 'baseline') openBaseline(); else if (where === 'usage') openUsage(); else if (where === 'sharing') openSettings('sharing'); else app.homeTab = where; }

    // Mit Trinity bearbeiten (PageAi.js): Trinity proposes the page's new block list; Übernehmen saves it like Anpassen › Fertig
    const ai = reactive({ open: false });
    const aiCatalog = computed(() => ({ lib: LIB.map(id => ({ id, name: t('ov.blk.' + id) + ' – ' + t('ov.lib.' + id) })), code: (st.blocks || []).map(b => ({ id: b.id, name: b.title || b.id })) }));
    async function aiApply(items) {
      const scope = page.value.scope;
      page.value.p.items = items; mark(scope);
      await saveEdit(true);
      if (!st.bad) ai.open = false;
    }
    const aiFoot = computed(() => t(page.value.scope === 'me' ? 'pai.foot.me' : st.data && st.data.git === false ? 'pai.foot.nogit' : 'pai.foot.team'));
    return { ai, aiCatalog, aiApply, aiFoot, app, backTo, askText, files, dirtyAny, saveEdit, addPop, addBtn, addPick, leaveOk, buildPages, setNav, openAs, st, t, fwd, handIn, openHandIn, projectName, allPages, page, labels, sum, delta, lead, maxOf, spanOf, personName, artName, builtHtml, tileFrame, pageFrame, blockOf, SPANS, LIB,
      setRange, setMine, addPage, renameDone, removePage, resetPage, setSpan, removeItem, dragStart, dropOn, toggleEdit, openPicker, libOn, addLib, addBuilt, ago, copy, go, bars, line, widthOf,
      openPage, openBuild, closeView, openGraph, openBaseline, openUsage, back, built, removeBlock, kindOf, kindName, titleOf, KIND, codeOn, addApp };
  },
  components: { CommunityUpdates, BlockBuild, BlockPage, GraphMap, BaselineView, UsageView, ConfirmRow, ChangePanel, PageHead, PageAi },
  template: `
  <BlockBuild v-if="st.view === 'build'" :block="st.build" :scope="page.scope" :pages="buildPages" :current="st.cur" :back-to="backTo" :files="st.data && st.data.files" @back="closeView" @saved="built" @remove="removeBlock" />
  <div v-else-if="st.view === 'baseline'" class="ov">
    <BaselineView full :back-to="backTo" @close="closeView" />
  </div>
  <div v-else-if="st.view === 'graph'" class="ov">
    <PageHead :title="t('ov.blk.brain-graph')" :text="t('ov.lib.brain-graph')" :back="backTo" @back="closeView" />
    <GraphMap full :start="st.graphSel" />
  </div>
  <div v-else-if="st.view === 'usage'" class="ov">
    <UsageView :back-to="backTo" @close="closeView" />
  </div>
  <div v-else-if="st.view === 'page' && st.open" class="ov">
    <BlockPage :block="st.open" :back-to="backTo" @back="closeView" @edit="openBuild(st.open)" />
  </div>
  <div v-else class="ov">
    <div v-if="!embed" class="ov-head">
      <div v-if="nav" class="ag-head"><h3 class="h">{{ page.p ? page.p.name : '' }}</h3><p class="p">{{ page.scope === 'me' ? t('ue.own.me') : t('ue.own.team') }}</p></div>
      <div v-else class="ag-head"><h3 class="h">{{ projectName() }}</h3><p class="p">{{ t('ov.sub') }}</p></div>
      <div class="ov-ctl">
        <!-- days and who count only for blocks with numbers: an own page of code blocks (a tool) has none -->
        <template v-if="!nav || (page.p && page.p.items.some(x => x.type !== 'code'))">
        <span class="seg" role="group" data-anleitung="uebersicht.range" :aria-label="t('ov.range')"><button v-for="r in [7, 30, 90]" :key="r" type="button" :aria-pressed="String(st.range === r)" @click="setRange(r)">{{ t('ov.days', { n: r }) }}</button></span>
        <span class="seg" role="group" data-anleitung="uebersicht.who" :aria-label="t('ov.who')"><button type="button" :aria-pressed="String(st.mine)" @click="setMine(true)">{{ t('ov.mine') }}</button><button type="button" :aria-pressed="String(!st.mine)" @click="setMine(false)">{{ t('ov.team') }}</button></span>
        </template>
        <button v-if="st.edit && page.p && page.p.std" class="btn" type="button" @click="st.ask = 'reset'">{{ t('ov.reset') }}</button>
        <button v-if="!st.edit" class="btn pai-btn" type="button" data-trinity="page.ai" :disabled="st.saving || !st.data || !page.p" @click="ai.open = true"><span aria-hidden="true">✦</span>{{ t('pai.btn') }}</button>
        <button class="btn" type="button" data-anleitung="uebersicht.edit" :aria-pressed="String(st.edit)" :disabled="st.saving || !st.data" @click="toggleEdit">{{ st.edit ? t('ov.done') : t('ov.edit') }}</button>
        <span v-if="st.data" class="ue-add">
          <button ref="addBtn" type="button" class="ag-add" data-anleitung="uebersicht.block.new" :title="t('ue.block.new')" :aria-label="t('ue.block.new')" aria-haspopup="menu" :aria-expanded="String(st.addMenu)" @click="st.addMenu = !st.addMenu">+</button>
          <div v-if="st.addMenu" ref="addPop" class="ue-addmenu" role="menu">
            <button type="button" role="menuitem" @click="addPick('build')"><span>{{ t('bb.h') }}</span><small>{{ t('ov.block.add.sub') }}</small></button>
            <button type="button" role="menuitem" @click="addPick('lib')"><span>{{ t('ue.block.lib') }}</span><small>{{ t('ue.block.lib.sub') }}</small></button>
          </div>
        </span>
      </div>
    </div>
    <!-- Install-Bench: the server's state line and its cards above the blocks (T-IB1K) -->
    <!-- trinity-community (S4b, E4): taken puzzles with a newer version; only while there are some -->
    <CommunityUpdates v-if="!nav && !only" />
    <!-- Mit Trinity bearbeiten: the modal (PageAi.js) for the open page -->
    <PageAi v-if="ai.open && page.p" kind="blocks" :title="page.p.name" :items="page.p.items" :catalog="aiCatalog" :name="titleOf" :foot="aiFoot" :saving="st.saving" @close="ai.open = false" @apply="aiApply" />

    <p v-if="st.loading" class="tf-empty framed" role="status">{{ t('tasks.loading') }}</p>
    <p v-else-if="st.error" class="err" role="alert"><b>{{ t('ue.load.err') }}</b> <span>{{ st.error }}</span></p>
    <template v-else-if="st.data">
      <div v-if="nav && st.edit && page.p" class="ov-pages ov-navedit">
        <label class="field"><span>{{ t('nav.page.name') }}</span><input class="inp" :value="page.p.name" @change="renameDone"></label>
        <span class="seg" role="radiogroup" :aria-label="t('nav.page.where')">
          <button type="button" role="radio" :aria-checked="String(!!page.p.nav)" @click="setNav('own')">{{ t('nav.page.where.own') }}</button>
          <button type="button" role="radio" :aria-checked="String(!page.p.nav)" @click="setNav('')">{{ t('nav.page.where.overview') }}</button>
        </span>
        <button type="button" class="link ov-rmpage" @click="st.ask = 'page'">{{ t('ov.page.remove') }}</button>
      </div>
      <div v-if="!nav && !only" class="vtabs ue-tabs" role="tablist">
        <template v-for="x in allPages" :key="x.key">
          <input v-if="st.renaming === x.key" class="inp" :value="x.p.name" :aria-label="t('ov.page.name')" @keydown.enter="$event.target.blur()" @blur="renameDone" v-focus>
          <button v-else class="vt" type="button" role="tab" :data-anleitung="x === allPages[0] ? 'uebersicht.page' : null" :aria-selected="String(st.cur === x.key)" @click="st.cur === x.key && st.edit ? (st.renaming = x.key) : (st.cur = x.key)">{{ x.p.name }}<small v-if="x.scope === 'me'" class="ov-mine">{{ t('ov.onlyme') }}</small></button>
        </template>
        <button type="button" class="vt ue-addpage" data-anleitung="uebersicht.page.add" :title="t('ue.page.new')" @click="addPage">+ {{ t('ov.page.add') }}</button>
        <button v-if="st.edit && !(page.p && page.p.std)" type="button" class="link ov-rmpage" @click="st.ask = 'page'">{{ t('ov.page.remove') }}</button>
      </div>
      <ConfirmRow v-if="st.ask" :question="askText" :yes="st.ask === 'reset' ? t('ue.reset.yes') : ''" :danger="st.ask !== 'reset'" :busy="st.saving" @yes="st.ask === 'reset' ? resetPage() : removePage()" @no="st.ask = ''" />

      <!-- Anpassen › Fertig: what saving changes, once (design standard D.3) -->
      <ChangePanel v-if="st.edit && st.review && dirtyAny" class="ue-chg" :input="st.pages" :files="files" dirty only :commit="!!st.dirty.team && st.data.git !== false" :saving="st.saving"
        @save="saveEdit(true)" @save-only="saveEdit(false)" @cancel="st.review = false">
        <p v-if="st.dirty.team" class="hintline">{{ t('ue.chg.commit') }}</p>
      </ChangePanel>

      <div class="ov-board" :class="{ edit: st.edit }">
        <div v-for="(item, i) in page.p.items" :key="i + (item.id || item.block || item.title)" class="locks ov-card" :style="{ gridColumn: 'span ' + spanOf(item) }" :data-coach="item.id === 'next' ? 'next' : item.id === 'kpis' ? 'cards' : null"
          :draggable="st.edit" @dragstart="dragStart(i)" @dragover.prevent @drop.prevent="dropOn(i)">
          <div class="ov-ch">
            <span class="ov-t"><span v-if="st.edit" class="ov-handle" aria-hidden="true">⠿</span><b><template v-if="kindName(kindOf(item)) !== titleOf(item)"><span class="ov-kind">{{ kindName(kindOf(item)) }}</span> – </template>{{ titleOf(item) }}</b><span v-if="item.type === 'code' && (blockOf(item.block) || {}).scope !== 'app'" class="ov-code">{{ t('ov.code') }}</span></span>
            <span v-if="st.edit" class="ov-tools">
              <select class="inp" :value="spanOf(item)" :aria-label="t('ov.width')" @change="setSpan(i, $event.target.value)"><option v-for="s in SPANS" :key="s[0]" :value="s[0]">{{ s[1] === 'ganz' ? t('ov.full') : s[1] }}</option></select>
              <button class="link" type="button" @click="removeItem(i)">{{ t('ds.remove') }}</button>
            </span>
            <span v-if="st.edit && item.type === 'code' && blockOf(item.block)" class="ov-tools"><button class="link" type="button" @click="openBuild(blockOf(item.block))">{{ t('bp.edit') }}</button></span>
            <button v-if="!st.edit && item.type === 'code' && blockOf(item.block)" class="link ov-win" type="button" :title="t('win.as.title')" :aria-label="t('win.as') + ': ' + titleOf(item)" @click="openAs({ kind: 'widget', id: item.block }, titleOf(item))">↗</button>
            <a v-else-if="item.type === 'code' && blockOf(item.block) && blockOf(item.block).has.page" class="link" href="#" @click.prevent="openPage(blockOf(item.block))">{{ t('ov.open') }} ›</a>
            <a v-else-if="['step', 'oldest', 'next'].includes(item.id)" class="link" href="#" @click.prevent="go('tasks')">{{ t('home.nav.tasks') }} ›</a>
            <a v-else-if="item.id === 'baseline' && !st.edit" class="link" href="#" @click.prevent="openBaseline()">{{ t('ov.open') }} ›</a>
            <a v-else-if="item.id === 'brain-graph' && !st.edit" class="link" href="#" @click.prevent="openGraph()">{{ t('ov.open') }} ›</a>
            <a v-else-if="item.id === 'news'" class="link" href="#" @click.prevent="go('history')">{{ t('home.nav.history') }} ›</a>
            <a v-else-if="item.id === 'usage' && !st.edit" class="link" href="#" @click.prevent="openUsage()">{{ t('ov.open') }} ›</a>
          </div>

          <!-- the shipped blocks -->
          <!-- label, text, the file it comes from: nothing more -->
          <div v-if="item.id === 'project'" class="ov-proj">
            <div class="ov-sec">
              <div class="ov-lbl"><span>{{ t('ov.pr.desc') }}</span><a class="ov-path" :href="'vscode://file/' + st.data.project.files.description.abs" :title="t('ov.pr.open')">{{ st.data.project.files.description.rel }}</a></div>
              <p class="ov-text">{{ st.data.project.description || t('ov.pr.nodesc') }}</p>
            </div>
            <div class="ov-sec">
              <div class="ov-lbl"><span>{{ t('ov.pr.product') }}</span><a class="ov-path" :href="'vscode://file/' + st.data.project.files.product.abs" :title="t('ov.pr.open')">{{ st.data.project.files.product.rel }}</a></div>
              <p v-if="st.data.project.product" class="ov-text">{{ st.data.project.product }}</p>
              <template v-else>
                <p class="hintline" style="margin:0">{{ t('ov.pr.empty') }}</p>
                <div class="say"><code>{{ t('ov.pr.say') }}</code><button class="btn" type="button" @click="copy(t('ov.pr.say'))">{{ t('home.copy') }}</button></div>
              </template>
            </div>
          </div>
          <div v-else-if="item.id === 'next'" class="ov-next">
            <template v-if="st.data.next"><b>{{ t('ov.next.title', { id: st.data.next.id, title: st.data.next.title }) }}</b>
              <span class="hintline">{{ t('ov.next.why', { step: st.data.next.stepName }) }}</span>
              <div class="say"><code>{{ t('ov.next.say', { id: st.data.next.id }) }}</code><button class="btn" type="button" @click="copy(t('ov.next.say', { id: st.data.next.id }))">{{ t('home.copy') }}</button></div></template>
            <template v-else><b>{{ t('home.next') }}</b><div class="say"><code>start</code><button class="btn" type="button" @click="copy('start')">{{ t('home.copy') }}</button></div></template>
          </div>
          <div v-else-if="item.id === 'kpis'" class="ov-kpis">
            <div class="ov-kpi"><small>{{ t('ov.k.done') }}</small><b>{{ st.data.stats.kpis.done }}</b><span v-if="delta !== null"><i :class="delta >= 0 ? 'up' : 'down'">{{ (delta >= 0 ? '+' : '') + delta }} %</i> {{ t('ov.k.before') }}</span><span v-else>{{ t('ov.k.nobefore') }}</span></div>
            <div class="ov-kpi"><small>{{ t('ov.k.created') }}</small><b>{{ st.data.stats.kpis.created }}</b><span>{{ st.data.stats.kpis.created > st.data.stats.kpis.done ? t('ov.k.morenew') : t('ov.k.moredone') }}</span></div>
            <div class="ov-kpi"><small>{{ t('ov.k.open') }}</small><b>{{ st.data.stats.kpis.open }}</b><span>{{ t('ov.k.inprogress', { n: st.data.stats.kpis.inProgress }) }}</span></div>
            <div class="ov-kpi"><small>{{ t('ov.k.lead') }}</small><b>{{ lead(st.data.stats.kpis.leadDays) }}</b><span>{{ t('ov.k.lead.sub') }}</span></div>
          </div>
          <div v-else-if="item.id === 'flow'" class="chart" v-html="bars([{ v: st.data.stats.created, c: 'b-new', name: t('ov.l.new') }, { v: st.data.stats.done, c: 'b-done', name: t('ov.l.done') }], labels, widthOf(spanOf(item)))"></div>
          <div v-else-if="item.id === 'open'" class="chart" v-html="line(st.data.stats.open, labels, widthOf(spanOf(item)), t('ov.l.open'))"></div>
          <div v-else-if="item.id === 'commits'" class="chart" v-html="bars([{ v: st.data.stats.commits, c: 'b-new' }], labels, widthOf(spanOf(item)))"></div>
          <div v-else-if="item.id === 'runs'" class="chart" v-html="bars([{ v: st.data.stats.runs, c: 'b-done' }], labels, widthOf(spanOf(item)))"></div>
          <div v-else-if="item.id === 'step'" class="ov-hb">
            <div v-for="r in st.data.stats.bySteps" :key="r.name" class="ov-hbr"><span>{{ r.name }}</span><span class="tr"><i :class="r.n > 1 ? 'd' : 'o'" :style="{ width: 100 * r.open / maxOf(st.data.stats.bySteps) + '%' }"></i></span><span>{{ r.open }}</span></div>
            <p v-if="!st.data.stats.bySteps.length" class="tf-empty">{{ t('ov.none') }}</p>
          </div>
          <div v-else-if="item.id === 'kind' || item.id === 'person'" class="ov-hb">
            <div v-for="r in (item.id === 'kind' ? st.data.stats.byKind : st.data.stats.byPerson)" :key="r.name" class="ov-hbr"><span>{{ item.id === 'person' ? personName(r.name) : r.name }}</span>
              <span class="tr"><i class="o" :style="{ width: 100 * r.open / maxOf(item.id === 'kind' ? st.data.stats.byKind : st.data.stats.byPerson) + '%' }"></i><i class="d" :style="{ width: 100 * r.done / maxOf(item.id === 'kind' ? st.data.stats.byKind : st.data.stats.byPerson) + '%' }"></i></span><span>{{ r.open }} / {{ r.done }}</span></div>
            <p class="hintline" style="padding:0 16px">{{ t('ov.opendone') }}</p>
          </div>
          <div v-else-if="item.id === 'lead'" class="ov-hb">
            <div v-for="r in st.data.stats.byKind.filter(x => x.lead !== null)" :key="r.name" class="ov-hbr"><span>{{ r.name }}</span><span class="tr"><i class="o" :style="{ width: 100 * r.lead / Math.max(1, ...st.data.stats.byKind.map(x => x.lead || 0)) + '%' }"></i></span><span>{{ lead(r.lead) }}</span></div>
            <p v-if="!st.data.stats.byKind.some(x => x.lead !== null)" class="tf-empty">{{ t('ov.none') }}</p>
          </div>
          <div v-else-if="item.id === 'oldest'">
            <div v-for="x in st.data.stats.oldest" :key="x.id" class="ov-row"><span class="ov-id">{{ x.id }}</span><span>{{ x.title }}<small class="hintline"> · {{ x.stepName }}</small></span><span class="ov-age">{{ t('ov.days.n', { n: x.days }) }}</span></div>
            <p v-if="!st.data.stats.oldest.length" class="tf-empty">{{ t('ov.none') }}</p>
          </div>
          <div v-else-if="item.id === 'attn'">
            <div v-for="h in handIn" :key="'ho' + h.id" class="ov-row"><span class="dot acc"></span>
              <span><b>{{ t('ho.hint', { name: h.from.name, id: h.task.id }) }}</b><small class="hintline" style="display:block">{{ h.task.title }}<template v-if="h.note"> · „{{ h.note }}“</template></small></span>
              <a class="link" href="#" @click.prevent="openHandIn">{{ t('ho.hint.go') }} ›</a></div>
            <div v-for="(a, j) in st.data.attention" :key="j" class="ov-row"><span class="dot acc"></span>
              <span><b>{{ t('ov.a.' + a.kind, a) }}</b><small class="hintline" style="display:block">{{ t('ov.a.' + a.kind + '.why', a) }}</small></span>
              <a class="link" href="#" @click.prevent="go(a.go)">{{ t('ov.a.go.' + a.go) }} ›</a></div>
            <div v-if="!st.data.attention.length && !handIn.length" class="ov-row"><span class="dot ok"></span><span>{{ t('ov.a.none') }}</span><span></span></div>
          </div>
          <div v-else-if="item.id === 'news'">
            <div v-for="(n, j) in st.data.news" :key="j" class="ov-row"><span class="ov-who">{{ (n.name || '?').slice(0, 2).toUpperCase() }}</span>
              <span>{{ n.me ? t('ov.n.you') : n.name }} · {{ n.kind && n.kind.startsWith('task') ? (n.id + ' ' + (n.title || '')) : (n.kind || '') }}<small v-if="n.step" class="hintline"> {{ fwd() }} <bdi>{{ n.step }}</bdi></small></span><small class="hintline">{{ ago(n.at) }}</small></div>
            <p v-if="!st.data.news.length" class="tf-empty">{{ t('ov.none') }}</p>
          </div>

          <BaselineView v-else-if="item.id === 'baseline'" @open="openBaseline" />
          <GraphMap v-else-if="item.id === 'brain-graph'" @open="openGraph" />
          <div v-else-if="item.id === 'usage'" class="ov-hb">
            <template v-if="st.data.usage && st.data.usage.runs">
              <div v-for="r in st.data.usage.top.slice(0, 8)" :key="r.key" class="ov-hbr"><span>{{ r.id }}<small class="hintline"> · {{ artName(r.art) }}</small></span><span class="tr"><i class="d" :style="{ width: 100 * r.n / st.data.usage.top[0].n + '%' }"></i></span><span>{{ r.n }}</span></div>
              <p class="hintline" style="padding:0 16px">{{ t('ov.use.runs', { n: st.data.usage.runs, days: st.data.usage.days }) }}</p>
              <p v-if="st.data.usage.never.length" class="hintline" style="padding:0 16px"><b>{{ t('ov.use.never') }}</b> {{ st.data.usage.never.slice(0, 6).map(k => k.split(':').slice(1).join(':')).join(', ') }}<template v-if="st.data.usage.never.length > 6"> {{ t('ov.use.more', { n: st.data.usage.never.length - 6 }) }}</template></p>
            </template>
            <p v-else class="tf-empty">{{ t('ov.use.none') }}</p>
            <div v-if="st.data.usage && st.data.usage.silence" class="ov-row nu-hint"><span class="dot warn"></span>
              <span><b>{{ st.data.usage.silence.last ? t('nu.quiet', { date: new Date(st.data.usage.silence.last).toLocaleDateString(undefined, { day: 'numeric', month: 'short' }), n: st.data.usage.silence.commits }) : t('nu.quiet.never', { n: st.data.usage.silence.commits }) }}</b></span>
              <a class="link" href="#" @click.prevent="openUsage()">{{ t('nu.quiet.go') }} ›</a></div>
          </div>

          <!-- built and code blocks -->
          <div v-else-if="item.type === 'built'" v-html="builtHtml(item, spanOf(item))"></div>
          <template v-else-if="item.type === 'code'">
            <iframe v-if="item.part === 'page' && blockOf(item.block) && blockOf(item.block).has.page" :key="'bpi-' + item.block + '-' + (st.redraw[item.block] || 0)" class="ov-frame" sandbox="allow-scripts" :data-frame="'bpi-' + item.block" :title="blockOf(item.block).title" :srcdoc="pageFrame(blockOf(item.block))"></iframe>
            <iframe v-else-if="blockOf(item.block)" :key="'b-' + item.block + '-' + (st.redraw[item.block] || 0)" class="ov-frame" sandbox="allow-scripts" :data-frame="'b-' + item.block" :title="blockOf(item.block).title" :srcdoc="tileFrame(blockOf(item.block))"></iframe>
            <p v-else class="tf-empty">{{ t('ov.c.missing') }}</p>
            <div v-if="st.berr[item.block]" class="ue-cardmsg"><p class="err" role="alert"><b>{{ st.berr[item.block] }}</b></p></div>
          </template>
        </div>
        <p v-if="!page.p.items.length" class="tf-empty" style="grid-column:1/-1">{{ t('ov.empty') }}</p>
      </div>


      <div v-if="st.picker" class="ov-picker">
        <div class="vtabs ue-ptabs" role="tablist"><button v-for="p in ['lib', 'build']" :key="p" class="vt" type="button" role="tab" :aria-selected="String(st.ptab === p)" @click="st.ptab = p">{{ t('ov.p.' + p) }}</button></div>
        <div v-if="st.ptab === 'lib'" class="ov-lib">
          <div v-for="id in LIB" :key="id" class="ov-libi" :class="{ off: libOn(id) }"><span><b><template v-if="kindName(KIND[id]) !== t('ov.blk.' + id)"><span class="ov-kind">{{ kindName(KIND[id]) }}</span> – </template>{{ t('ov.blk.' + id) }}</b><small>{{ t('ov.lib.' + id) }}</small></span>
            <button class="btn" type="button" :disabled="libOn(id)" @click="addLib(id)">{{ libOn(id) ? t('ov.there') : '+' }}</button></div>
          <div v-for="b in st.blocks.filter(x => x.scope === 'app')" :key="'app-' + b.id" class="ov-libi" :class="{ off: codeOn(b.id) }"><span><b><span class="ov-kind">{{ kindName(kindOf({ type: 'code', block: b.id })) }}</span> – {{ b.title }}</b><small>{{ t('ov.lib.app') }}</small></span>
            <button class="btn" type="button" :disabled="codeOn(b.id)" @click="addApp(b)">{{ codeOn(b.id) ? t('ov.there') : '+' }}</button></div>
        </div>
        <div v-else-if="st.ptab === 'build'" class="ov-two">
          <div class="ov-form">
            <label>{{ t('ov.b.title') }}<input class="inp" v-model="st.b.title"></label>
            <div class="ov-f2"><label>{{ t('ov.b.src') }}<select class="inp" v-model="st.b.src"><option value="tasks">{{ t('ov.b.src.tasks') }}</option><option value="commits">{{ t('ov.b.src.commits') }}</option><option value="runs">{{ t('ov.b.src.runs') }}</option></select></label>
              <label v-if="st.b.src === 'tasks'">{{ t('ov.b.what') }}<select class="inp" v-model="st.b.what"><option value="done">{{ t('ov.l.done') }}</option><option value="new">{{ t('ov.l.new') }}</option></select></label></div>
            <div class="ov-f2"><label>{{ t('ov.b.by') }}<select class="inp" v-model="st.b.by"><option value="week">{{ t('ov.b.by.time') }}</option><option v-if="st.b.src === 'tasks'" value="kind">{{ t('ov.b.by.kind') }}</option><option v-if="st.b.src === 'tasks'" value="person">{{ t('ov.b.by.person') }}</option><option value="none">{{ t('ov.b.by.none') }}</option></select></label>
              <label v-if="st.b.src === 'tasks'">{{ t('ov.b.only') }}<select class="inp" v-model="st.b.filter"><option value="">{{ t('ov.b.only.all') }}</option><option v-for="k in st.data.stats.byKind" :key="k.name" :value="k.name">{{ k.name }}</option></select></label></div>
            <div class="ov-f2"><label>{{ t('ov.b.view') }}<select class="inp" v-model="st.b.view"><option value="bars">{{ t('ov.b.view.bars') }}</option><option value="line">{{ t('ov.b.view.line') }}</option><option value="hbars">{{ t('ov.b.view.hbars') }}</option><option value="number">{{ t('ov.b.view.number') }}</option></select></label>
              <label>{{ t('ov.width') }}<select class="inp" v-model.number="st.b.span"><option v-for="s in SPANS" :key="s[0]" :value="s[0]">{{ s[1] === 'ganz' ? t('ov.full') : s[1] }}</option></select></label></div>
          </div>
          <div class="ov-form"><span>{{ t('ov.preview') }}</span><div class="locks"><div class="ov-ch"><b>{{ st.b.title }}</b></div><div v-html="builtHtml(st.b, st.b.span)"></div></div></div>
        </div>
        <div class="ov-pfoot">
          <label class="hintline">{{ t('ov.applies') }} <select class="inp" v-model="st.who" style="width:auto"><option value="team">{{ t('ov.applies.team') }}</option><option value="me">{{ t('ov.applies.me') }}</option></select></label>
          <span style="flex:1"></span>
          <button v-if="st.ptab === 'build'" class="btn primary" type="button" @click="addBuilt">{{ t('ov.block.add.go') }}</button>
          <button class="btn" type="button" @click="st.picker = false">{{ t('ov.close') }}</button>
        </div>
      </div>
      <p v-if="st.bad && st.msg" class="err" role="alert"><b>{{ st.msg }}</b></p>
      <p v-else class="share-msg" aria-live="polite" style="padding:0">{{ st.msg }}</p>
    </template>
  </div>`,
  directives: { focus: { mounted: el => { el.focus(); el.select && el.select(); } } },
};
