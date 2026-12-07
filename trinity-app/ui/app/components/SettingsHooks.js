import { reactive, computed, onMounted } from 'vue';
import { t } from '../core/i18n.js';
import { api } from '../core/api.js';
import { app } from '../core/store.js';
import { oneLine, hookSlug as slugify, scrFile, brainRelOf, hookPath, scriptLangs } from '../core/hooks.js';
import { useUnsaved } from '../core/leave.js';
import { useLayer } from '../core/layers.js';
import FolderSection from './FolderSection.js';
import PageHead from './PageHead.js';
import SearchBar from './SearchBar.js';
import ConfirmRow from './ConfirmRow.js';
import StateLine from './StateLine.js';
import ChangePanel from './ChangePanel.js';
import HookEditor from './HookEditor.js';
import { kernParts, loadKernParts, setPart } from '../core/coreparts.js';
import PuzzleIcon from './PuzzleIcon.js';

/**
 * Einstellungen › Hooks: everything that changes something about hooks (design standard A–D). Pages:
 *   hub     the box „Hooks“ (Alle Hooks · Vorlagen · Neuer Hook), then Quellen (what can fire a hook,
 *           each with its switch, „Pfad ändern“ at AI sources) and Skripte (what a hook can run),
 *           Aufzeichnung and the folder
 *   list    every hook: the switch in front (at once), the rest of the row opens it
 *   tpls    the templates as a list; a click starts a new hook from one
 *   edit    a hook as a sentence: components/HookEditor.js
 *   source  a source: Trinity's to look at and switch, an own one to edit (target, format, events)
 *   script  a shared script: name, language, description, code — every hook can run it
 * Sub-pages carry .ep-sub: their head (Zurück + name) replaces the settings title. On the right the
 * shared ChangePanel. Saving commits, it never pushes. Removing asks first in the row (ConfirmRow). Every box is a plain .locks > h4: folding and „Alle
 * einklappen“ are core/fold.js's (screens/Settings.js), remembered per person and page.
 */
const clone = x => JSON.parse(JSON.stringify(x));

export default {
  components: { PuzzleIcon, FolderSection, PageHead, SearchBar, ConfirmRow, StateLine, ChangePanel, HookEditor },
  setup() {
    const st = reactive({ loading: true, error: '', page: 'hub', backTo: 'hub', hooks: [], sources: [], templates: [], ops: [], actions: [], scripts: [], langs: [], scriptsDir: '', scr: null, scrWas: null, scrBase: '', q: '', tq: '',
      editId: '', editStart: null, editKey: 0, src: null, srcWas: null, srcOrigin: 'own', srcFrom: '', srcBase: '', pathEdit: null, msg: '', bad: false, saving: false, ask: '' });
    const say = (m, bad = false) => { st.msg = m; st.bad = bad; };

    // what is not saved yet: the script and the own source (compared with how they were opened); the hook says it itself (HookEditor)
    const scrDirty = computed(() => st.page === 'script' && !!st.scr && JSON.stringify(st.scr) !== st.scrBase);
    const srcDirty = computed(() => st.page === 'source' && !!st.src && st.srcOrigin !== 'trinity' && JSON.stringify(st.src) !== st.srcBase);
    useUnsaved(() => scrDirty.value || srcDirty.value);
    // Esc closes an open path field
    useLayer(() => !!st.pathEdit, () => { st.pathEdit = null; });

    async function load() {
      try {
        const r = await api.hooks();
        Object.assign(st, { hooks: r.hooks, sources: r.sources, templates: r.templates, ops: r.ops, actions: r.actions, scripts: r.scripts || [], langs: r.langs || [], scriptsDir: r.scriptsDir || '', error: '' });
      } catch (e) { st.error = e.message; } finally { st.loading = false; }
    }
    // Aufzeichnung (lib/recording.js): the hook „Lauf aufzeichnen“, when it last recorded, and the start folder when sessions start elsewhere
    const rec = reactive({ data: null, busy: false, msg: '' });
    async function loadRec() { try { const r = await api.wirkung(30); rec.data = r && r.recording ? r.recording : null; } catch { rec.data = null; } }
    async function recHost(dir) { rec.busy = true; try { const r = await api.wirkungDo('host', { dir }); rec.msg = r.ok === false ? (r.error || t('wk.err')) : t('wk.rec.done'); await loadRec(); } finally { rec.busy = false; } }
    const recDate = s => { const d = new Date(s); return isNaN(d) ? '–' : d.toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' }); };
    onMounted(async () => {
      loadKernParts(); loadRec();
      await load();
      if (app.settingsHookNew) {
        const source = typeof app.settingsHookNew === 'string' ? app.settingsHookNew : '';
        app.settingsHookNew = false;
        openNew(source ? { sources: [source] } : null);
      }
      else if (app.settingsHook) { const id = app.settingsHook; app.settingsHook = ''; const h = st.hooks.find(x => x.id === id); if (h) openEdit(h); }
    });

    function go(p) { st.page = p; say(''); st.ask = ''; }
    // Zurück (BackLink asked about unsaved changes already) and „Abbrechen“ in the panel: the drafts go
    function goBack() { const to = st.page === 'edit' ? st.backTo : 'hub'; st.src = null; st.scr = null; go(to); }
    const backName = computed(() => (st.page === 'edit' && st.backTo === 'list' ? t('ep.hk.all') : st.page === 'edit' && st.backTo === 'tpls' ? t('ep.hk.tpls') : t('hk.title')));
    // where a hook's file lives (the list shows it on the right)
    const pathOf = h => hookPath(h, st.sources);
    const tplShown = computed(() => {
      const q = st.tq.trim().toLowerCase();
      return q ? st.templates.filter(x => (x.name + ' ' + x.description).toLowerCase().includes(q)) : st.templates;
    });

    const listShown = computed(() => {
      const q = st.q.trim().toLowerCase();
      return q ? st.hooks.filter(h => [h.name, h.description, oneLine(h, st.sources)].join(' ').toLowerCase().includes(q)) : st.hooks;
    });
    const line = h => oneLine(h, st.sources);
    const brainRel = computed(() => brainRelOf(st.sources));

    // ── a hook: components/HookEditor.js ──
    function openEditor(id, start, backTo) { st.editId = id; st.editStart = start; st.backTo = backTo; st.editKey++; go('edit'); }
    function openNew(from, backTo = st.page === 'tpls' ? 'tpls' : st.page === 'list' ? 'list' : 'hub') { openEditor('', from || null, backTo); }
    function openEdit(h) { openEditor(h.id, null, 'list'); }
    async function removed(m) { await load(); go('list'); say(m); }
    async function toggleHook(h) {
      const r = await api.hookOn(h.id, !h.on);
      if (!r.ok) return say(errText(r.error), true);
      await load(); done(r, t(h.on ? 'shk.offNow' : 'shk.onNow', { name: h.name }));
    }
    const errText = e => (['name', 'sources', 'when', 'do', 'exists', 'missing', 'target', 'entry', 'script-name', 'script-exists', 'script-missing', 'lang', 'script-lang'].includes(e) ? t('shk.err.' + e) : t('cv.err.other'));
    const warnText = w => (/^(git\.(foreign|ownhooks|norepo))$/.test(w) ? t('shk.warn.' + w) : w.startsWith('json:') ? t('shk.warn.json', { file: w.slice(5) }) : w);
    function done(r, okText) {
      const warn = (r.warnings || []).map(warnText).join(' ');
      say([okText + (r.error === 'staged' ? ' ' + t('ag.notCommitted') : ''), warn].filter(Boolean).join(' '));
    }
    const { starterOf, ownLang, setLangOf } = scriptLangs(() => st.langs);

    // ── a shared script: name, language, description, code ──
    function openScript(x) {
      const lang = x ? x.lang : 'js';
      st.scr = x ? { name: x.name.replace(/\.[^.]+$/, ''), lang, description: x.description, code: x.code, run: x.run || '', file: x.file, usedBy: x.usedBy || [] }
        : { name: '', lang, description: '', code: starterOf(lang), run: '', file: '', usedBy: [] };
      st.scrWas = x ? x.name : null;
      st.scrBase = JSON.stringify(st.scr);
      go('script');
    }
    function setLang(id) { setLangOf(st.scr, id); }
    // what saving the script writes: the file, and on a new name the old file and the hooks that call it
    const scrFiles = computed(() => {
      if (!st.scr || !scrDirty.value) return [];
      const out = [{ path: scriptFile.value, kind: st.scrWas ? 'mod' : 'add' }];
      if (st.scrWas && scriptFile.value.split('/').pop() !== st.scrWas) {
        out.push({ path: `${st.scriptsDir}/${st.scrWas}`, kind: 'del' });
        for (const u of st.scr.usedBy) out.push({ path: t('shk.scr.renameIn', { name: u.name }), kind: 'mod' });
      }
      return out;
    });
    // the file name as the engine makes it (pruefe-tests.ps1)
    const scriptFile = computed(() => (st.scr ? `${st.scriptsDir}/${scrFile(st.scr)}` : ''));
    async function saveScript(commit = true) {
      const r = await api.hookScriptSave(st.scr, st.scrWas, commit !== false);
      if (!r.ok) return say(errText(r.error), true);
      st.scrWas = r.script.name; await load();
      const x = st.scripts.find(s => s.name === r.script.name); if (x) st.scr.usedBy = x.usedBy;
      st.scrBase = JSON.stringify(st.scr);
      say(commit === false ? t('tf.saved.local') : t('cv.saved') + (r.error === 'staged' ? ' ' + t('ag.notCommitted') : ''));
    }
    async function removeScript() {
      st.ask = '';
      if (!st.scrWas) return;
      const r = await api.hookScriptRemove(st.scrWas);
      if (!r.ok) return say(errText(r.error), true);
      await load(); st.scr = null; go('hub');
      say(r.usedBy && r.usedBy.length ? t('shk.scr.removedUsed', { hooks: r.usedBy.map(h => h.name).join(', ') }) : t('cv.removed'), !!(r.usedBy && r.usedBy.length));
    }

    // ── a source: its own description of the format (file · input · block · context) and its events ──
    const shared = computed(() => ((st.sources.find(s => s.id === 'claude') || {}).events || []).filter(e => e.shared));
    const aiBuiltIns = computed(() => st.sources.filter(s => s.origin === 'trinity' && s.kind === 'ai'));
    const pretty = v => (v && Object.keys(v).length ? JSON.stringify(v, null, 2) : '');
    /** The source as the form edits it: JSON parts as text, the input as rows. */
    function toForm(s, { copy = false } = {}) {
      const f = s.file || {};
      return {
        id: copy ? '' : s.id || '', name: copy ? '' : s.name || '', description: s.description || '', on: s.on, kind: s.kind || 'ai', adapter: s.adapter || '',
        path: f.path || '', local: f.local || '', list: f.list || 'hooks.{ereignis}', entry: pretty(f.entry) || '{\n  "command": "{aufruf}"\n}', top: pretty(f.top),
        input: Object.entries(s.input || {}).map(([v, p]) => ({ v, p })),
        exit: (s.block || {}).exit ?? 2, reason: (s.block || {}).reason || 'stderr', blockJson: pretty((s.block || {}).json),
        ctx: s.context ? s.context.as : 'none', ctxJson: pretty((s.context || {}).json),
        events: clone((s.events || []).map(e => ({ id: e.shared ? e.id : '', label: e.label, native: e.native, matcher: e.matcher || '', vars: e.vars || [], blocks: !!e.blocks }))),
      };
    }
    const blankForm = () => toForm({ kind: 'ai', input: { befehl: '', datei: '' }, block: { exit: 2, reason: 'stderr' }, context: null,
      events: [{ label: '', native: '', matcher: '', vars: [], blocks: true }] });
    function openSource(s) {
      st.srcOrigin = s ? s.origin : 'own';
      st.src = s ? toForm(s) : blankForm();
      st.srcWas = s && s.origin === 'own' ? s.id : null;
      st.srcFrom = '';
      st.srcBase = JSON.stringify(st.src);
      go('source');
    }
    /** "Start mit": a copy of Claude Code's, Copilot's or Cursor's description, to change freely. */
    function startFrom(id) {
      st.srcFrom = id;
      const name = st.src.name;
      const s = st.sources.find(x => x.id === id);
      st.src = s ? { ...toForm(s, { copy: true }), name } : { ...blankForm(), name };
    }
    // Where a source writes: always visible, changeable (Trinity's entries move along)
    function editPath(s) { st.pathEdit = st.pathEdit?.id === s.id ? null : { id: s.id, path: s.file.path, local: s.file.local || '' }; }
    async function savePath(s, back) {
      const to = back ? { path: s.defaultFile.path, local: s.defaultFile.local || '' } : { path: st.pathEdit.path.trim(), ...(s.file.local !== undefined || st.pathEdit.local ? { local: st.pathEdit.local.trim() } : {}) };
      const r = await api.hookSourcePath(s.id, to);
      if (!r.ok) return say(r.error === 'target' ? t('shk.path.bad') : errText(r.error), true);
      st.pathEdit = null; await load();
      if (st.src && st.src.id === s.id) st.src = { ...st.src, file: r.source?.file || st.src.file };
      done(r, t('shk.path.moved', { name: s.name, path: r.source?.file?.path || to.path }));
    }
    const movedPath = s => s.defaultFile && s.file && (s.file.path !== s.defaultFile.path || (s.file.local || '') !== (s.defaultFile.local || ''));
    async function toggleSource2(s) {
      const r = await api.hookSourceOn(s.id, !s.on);
      if (!r.ok) return say(errText(r.error), true);
      await load(); if (st.src && st.src.id === s.id) { st.src.on = !s.on; const b = JSON.parse(st.srcBase || '{}'); b.on = st.src.on; st.srcBase = JSON.stringify(b); }
      done(r, t(s.on ? 'shk.offNow' : 'shk.onNow', { name: s.name }));
    }
    function setVars(e, text) { e.vars = text.split(',').map(x => x.trim()).filter(Boolean); }
    const parseOr = (text, fallback) => { if (!String(text).trim()) return fallback; return JSON.parse(text); };
    async function saveSource(commit = true) {
      const x = st.src;
      let desc;
      try {
        desc = {
          name: x.name, description: x.description,
          file: { path: x.path, list: x.list, entry: parseOr(x.entry, {}), ...(x.top.trim() ? { top: parseOr(x.top, {}) } : {}) },
          input: Object.fromEntries(x.input.filter(r => r.v.trim() && r.p.trim()).map(r => [r.v.trim(), r.p.trim()])),
          block: { exit: Number(x.exit), reason: x.reason, ...(x.reason === 'json' ? { json: parseOr(x.blockJson, {}) } : {}) },
          context: x.ctx === 'none' ? null : { as: x.ctx, ...(x.ctx === 'json' ? { json: parseOr(x.ctxJson, {}) } : {}) },
          events: x.events,
        };
      } catch (e) { return say(t('shk.err.json', { msg: e.message }), true); }
      const r = await api.hookSourceSave(desc, st.srcWas, commit !== false);
      if (!r.ok) return say(errText(r.error), true);
      st.srcWas = r.source.id; st.srcOrigin = 'own'; st.src.id = r.source.id; st.srcBase = JSON.stringify(st.src); await load(); done(r, commit === false ? t('tf.saved.local') : t('cv.saved'));
    }
    // what saving an own source writes: its SOURCE.md, and the AI's file the hooks land in
    const srcFiles = computed(() => {
      if (!st.src || !srcDirty.value) return [];
      const id = st.srcWas || slugify(st.src.name) || '…';
      return [{ path: `${brainRel.value}/hooks/sources/${id}/SOURCE.md`, kind: st.srcWas ? 'mod' : 'add' }, ...(st.src.path.trim() ? [{ path: st.src.path.trim(), kind: 'mod' }] : [])];
    });
    const srcErrors = computed(() => (!st.src ? [] : [!st.src.name.trim() ? t('shk.err.name') : '', !st.src.path.trim() ? t('shk.err.target') : ''].filter(Boolean)));
    const scrErrors = computed(() => (!st.scr || st.scr.name.trim() ? [] : [t('shk.err.script-name')]));
    async function reload() { st.loading = true; st.error = ''; await load(); }
    async function removeSource() {
      st.ask = '';
      if (!st.srcWas) return;
      const r = await api.hookSourceRemove(st.srcWas);
      if (!r.ok) return say(errText(r.error), true);
      await load(); st.src = null; go('hub'); done(r, t('cv.removed'));
    }

    return { kernParts, setPart, rec, recHost, recDate, load, reload, t, st, backName, pathOf, tplShown, removed, scrDirty, srcDirty, scrFiles, srcFiles, srcErrors, scrErrors, listShown, line, go, goBack, openNew, openEdit,
      editPath, savePath, movedPath, toggleHook, ownLang, openScript, setLang, scriptFile, saveScript, removeScript, shared, aiBuiltIns, openSource, startFrom, toggleSource2, setVars, saveSource, removeSource };
  },
  template: `
  <StateLine v-if="st.loading" loading framed />
  <div v-else-if="st.error" class="ep-err"><p class="err" role="alert">{{ t('ep.loadfail', { msg: st.error }) }}</p><button class="btn sm" type="button" @click="reload">{{ t('ep.reload') }}</button></div>

  <div v-else-if="st.page === 'hub'" class="ep-stack">
    <p class="ep-lead">{{ t('ep.hk.intro') }}</p>
    <p v-if="st.msg" :class="st.bad ? 'err' : 'note'" :role="st.bad ? 'alert' : 'status'">{{ st.msg }}</p>
    <div class="locks">
      <h4>{{ t('hk.title') }}</h4>
      <div class="srow"><b>{{ t('ep.hk.all') }}</b><small>{{ t('shk.card.sub', { n: st.hooks.length, on: st.hooks.filter(h => h.on).length }) }}</small>
        <span class="ep-ctl"><button class="link" type="button" @click="go('list')">{{ t('ep.open') }} ›</button></span></div>
      <div class="srow"><b>{{ t('ep.hk.tpls') }}</b><small>{{ t('ep.hk.tpls.sub', { n: st.templates.length }) }}</small>
        <span class="ep-ctl"><button class="link" type="button" @click="go('tpls')">{{ t('ep.open') }} ›</button></span></div>
      <div class="srow"><b>{{ t('hk.add') }}</b><small>{{ t('ep.hk.new.sub') }}</small>
        <span class="ep-ctl"><button class="btn" type="button" @click="openNew(undefined, 'hub')">+ {{ t('hk.add') }}</button></span></div>
    </div>

    <div class="locks">
      <h4>{{ t('ep.hk.sources') }}<span>{{ t('ep.hk.sources.hint') }}</span></h4>
      <template v-for="s in st.sources" :key="s.id">
        <div class="srow">
          <b>{{ s.name }}<span class="ag-tag" :class="{ acc: s.origin === 'trinity' }">{{ t('hk.origin.' + s.origin) }}</span></b>
          <small>{{ t('shk.source.line', { n: s.events.length }) }}<template v-if="s.target"> · <code>{{ s.target }}</code></template><template v-if="s.file && s.file.local"> · {{ t('shk.path.local') }} <code>{{ s.file.local }}</code></template></small>
          <span class="ep-ctl">
            <button v-if="s.kind === 'ai' && s.file" class="link" type="button" :aria-expanded="String(st.pathEdit?.id === s.id)" @click="editPath(s)">{{ t('shk.path.change') }}</button>
            <button class="link" type="button" @click="openSource(s)">{{ t('shk.open') }} ›</button>
            <button class="sw" type="button" role="switch" :aria-checked="String(s.on)" :aria-label="s.name" @click="toggleSource2(s)"></button>
          </span>
        </div>
        <div v-if="st.pathEdit?.id === s.id" class="q-row hk-pathedit">
          <span class="q-l">{{ t('shk.path.label') }}</span><input id="shk-path" v-model="st.pathEdit.path" class="inp mono" spellcheck="false">
          <template v-if="s.file.local !== undefined || s.defaultFile?.local"><span class="q-l">{{ t('shk.path.labelLocal') }}</span><input id="shk-path-local" v-model="st.pathEdit.local" class="inp mono" spellcheck="false"></template>
          <small class="hintline">{{ t('shk.path.hint') }}<template v-if="s.defaultFile"> {{ t('shk.path.default', { path: s.defaultFile.path }) }}</template></small>
          <div class="row"><button class="btn primary" type="button" :disabled="!st.pathEdit.path.trim()" @click="savePath(s)">{{ t('shk.path.save') }}</button><button class="btn" type="button" @click="st.pathEdit = null">{{ t('ssk.cancel') }}</button><button v-if="movedPath(s)" class="link" type="button" @click="savePath(s, true)">{{ t('shk.path.reset') }}</button></div>
        </div>
      </template>
      <div class="srow ep-hk-add"><small>{{ t('shk.sources.off') }}</small><span class="ep-ctl"><button class="link" type="button" @click="openSource(null)">+ {{ t('shk.source.new') }}</button></span></div>
    </div>

    <div class="locks">
      <h4>{{ t('shk.scr.title') }}<span>{{ t('shk.scr.hint', { dir: st.scriptsDir }) }}</span></h4>
      <div v-for="x in st.scripts" :key="x.name" class="srow">
        <b><code>{{ x.name }}</code></b><small>{{ x.description ? x.description.split('\\n')[0] : t('shk.scr.nodesc') }} · {{ x.usedBy.length ? t('shk.scr.used', { n: x.usedBy.length }) : t('shk.scr.unused') }}</small>
        <span class="ep-ctl"><button class="link" type="button" @click="openScript(x)">{{ t('shk.open') }} ›</button></span>
      </div>
      <p v-if="!st.scripts.length" class="tf-empty">{{ t('shk.scr.empty') }}</p>
      <div class="srow ep-hk-add"><span class="ep-ctl"><button class="link" type="button" @click="openScript(null)">+ {{ t('shk.scr.new') }}</button></span></div>
    </div>

    <div class="locks">
      <h4>{{ t('wk.set.h') }}<span>{{ t('wk.set.d') }}</span></h4>
      <div v-if="kernParts.byKey['record:run']" class="srow">
        <b>{{ t('ks.row.run') }}<span class="ag-tag acc">{{ t('ks.from.trinity') }}</span></b>
        <small v-if="rec.data && rec.data.last">✓ {{ t('wk.rec.ok', { date: recDate(rec.data.last), n: rec.data.runs30, kis: rec.data.kis.join(', ') || '–' }) }}</small><small v-else>{{ t('wk.rec.never') }}</small>
        <button class="sw" type="button" role="switch" :aria-checked="String(kernParts.byKey['record:run'].on)" :aria-label="t('ks.row.run')" :disabled="kernParts.busy === 'record:run'" @click="setPart('record:run', !kernParts.byKey['record:run'].on)"></button>
      </div>
      <div v-if="rec.data && rec.data.elsewhere.length && !rec.data.ok" class="srow">
        <b class="wk-badline">{{ t('wk.rec.bad.short') }}</b><small>{{ t('wk.rec.bad.d', { n: rec.data.elsewhere[0].sessions, dir: rec.data.elsewhere[0].dir }) }}</small>
        <span class="ep-ctl"><button class="btn" type="button" :disabled="rec.busy" @click="recHost(rec.data.elsewhere[0].rel)">{{ t('wk.rec.fix.short') }}</button></span>
      </div>
      <p v-if="rec.msg" class="hintline hk-pad" role="status">{{ rec.msg }}</p>
    </div>

    <FolderSection kind="hooks" @changed="load" />
  </div>

  <div v-else-if="st.page === 'list'" class="ep-sub">
    <PageHead :title="t('ep.hk.all')" :text="t('shk.card.sub', { n: st.hooks.length, on: st.hooks.filter(h => h.on).length })" :back="t('hk.title')" @back="goBack" />
    <p v-if="st.msg" :class="st.bad ? 'err' : 'note'" :role="st.bad ? 'alert' : 'status'">{{ st.msg }}</p>
    <SearchBar v-model="st.q" :placeholder="t('hk.search')" :add="t('hk.add')" @add="openNew(undefined, 'list')" />
    <div class="ag-list">
      <div v-for="h in listShown" :key="h.id" class="ep-swrow">
        <button class="sw" type="button" role="switch" :aria-checked="String(h.on)" :aria-label="h.name" @click="toggleHook(h)"></button>
        <button type="button" class="ag-item ai pi-row" @click="openEdit(h)"><PuzzleIcon kind="hooks" :id="h.id" />
          <span class="ag-nm">{{ h.name }}<span class="ag-tag" :class="{ acc: h.origin === 'trinity' }">{{ t('hk.origin.' + h.origin) }}</span><span v-if="h.scope === 'referenced'" class="ag-tag">{{ t('hk.scope.referenced') }}</span></span>
          <span class="ag-pa">{{ pathOf(h) }}</span>
          <span class="ag-tx">{{ line(h) }}</span>
        </button>
      </div>
      <p v-if="!listShown.length" class="tf-empty">{{ st.hooks.length ? t('hk.none') : t('hk.empty') }}</p>
    </div>
  </div>

  <div v-else-if="st.page === 'tpls'" class="ep-sub">
    <PageHead :title="t('ep.hk.tpls')" :text="t('ep.hk.tpls.text')" :back="t('hk.title')" @back="goBack" />
    <SearchBar v-model="st.tq" :placeholder="t('ep.hk.tpls.search')" :add="t('hk.add')" @add="openNew(undefined, 'tpls')" />
    <div class="ag-list">
      <button v-for="x in tplShown" :key="x.id" type="button" class="ag-item" @click="openNew(x, 'tpls')">
        <span class="ag-nm">{{ x.name }}<span class="ag-tag acc">{{ t('hk.origin.trinity') }}</span></span>
        <span class="ag-tx">{{ x.description }}</span>
      </button>
      <p v-if="!tplShown.length" class="tf-empty">{{ t('hk.none') }}</p>
    </div>
  </div>

  <HookEditor v-else-if="st.page === 'edit'" :key="st.editKey" :was="st.editId" :start="st.editStart" :back-name="backName" @saved="load" @removed="removed" @close="goBack" />

  <div v-else-if="st.page === 'script' && st.scr" class="ep-sub">
    <PageHead :back="t('hk.title')" :hint="st.scrWas ? scriptFile : ''" @back="goBack">
      <template #title><code v-if="st.scr.name.trim()">{{ scriptFile.split('/').pop() }}</code><template v-else>{{ t('shk.scr.new') }}</template></template>
    </PageHead>
    <div class="ep-ed">
      <div class="ep-stack">
        <div class="locks">
          <h4>{{ t('shk.scr.box') }}<span>{{ t('shk.scr.box.hint') }}</span></h4>
          <div class="q-row"><span class="q-l">{{ t('cv.f.name') }}</span>
            <div class="hk-cond"><input id="shk-scrname" v-model="st.scr.name" class="inp mono" placeholder="pruefe-tests" spellcheck="false" autocomplete="off"><span class="hintline">.{{ st.scr.lang }}</span></div></div>
          <div class="q-row"><span class="q-l">{{ t('shk.scr.lang') }}</span>
            <span class="seg" role="radiogroup" :aria-label="t('shk.scr.lang')"><button v-for="l in st.langs" :key="l.id" type="button" role="radio" :aria-checked="String(st.scr.lang === l.id)" @click="setLang(l.id)">{{ l.label }}</button></span>
            <div class="hk-cond"><span class="hintline">{{ t('shk.scr.ext') }} .</span><input id="shk-scrext" :value="st.scr.lang" class="inp mono" placeholder="rb" spellcheck="false" autocomplete="off" :aria-label="t('shk.scr.ext')" @input="setLang($event.target.value)"></div>
            <small class="hintline">{{ t('shk.scr.ext.hint') }}</small></div>
          <div v-if="ownLang(st.scr.lang)" class="q-row"><span class="q-l">{{ t('shk.scr.run') }}</span>
            <input id="shk-scrrun" v-model="st.scr.run" class="inp mono" placeholder="ruby {file}" spellcheck="false" autocomplete="off">
            <small class="hintline">{{ t('shk.scr.run.hint', { ext: st.scr.lang }) }}</small></div>
          <div class="q-row"><span class="q-l">{{ t('shk.scr.desc') }}</span><textarea id="shk-scrdesc" v-model="st.scr.description" class="ag-body hk-notes" rows="3" :placeholder="t('shk.scr.desc.ph')"></textarea><small class="hintline">{{ ownLang(st.scr.lang) ? t('shk.scr.desc.hintOwn', { ext: st.scr.lang }) : t('shk.scr.desc.hint') }}</small></div>
        </div>
        <div class="locks">
          <h4>{{ t('shk.scr.code') }}<span>{{ t('shk.scr.code.hint') }}</span></h4>
          <div class="q-row"><textarea id="shk-scrcode" v-model="st.scr.code" class="ag-body" rows="16" spellcheck="false" :aria-label="t('shk.scr.code')"></textarea></div>
        </div>
        <div class="locks">
          <h4>{{ t('cv.usedBy') }}</h4>
          <div class="q-row"><div class="ag-chips"><span v-for="u in st.scr.usedBy" :key="u.id" class="ag-tag">{{ u.name }}</span><span v-if="!st.scr.usedBy.length" class="hintline">{{ t('shk.scr.unusedLong') }}</span></div></div>
        </div>
        <ConfirmRow v-if="st.ask === 'script'" :question="st.scr.usedBy.length ? t('ep.hk.ask.scriptUsed', { name: st.scrWas, hooks: st.scr.usedBy.map(u => u.name).join(', ') }) : t('ep.hk.ask.script', { name: st.scrWas })" @yes="removeScript" @no="st.ask = ''" />
        <div v-else-if="st.scrWas" class="row ag-actions"><button class="btn" type="button" @click="st.ask = 'script'">{{ t('ds.delete') }}</button></div>
      </div>
      <ChangePanel :input="st.scr" :files="scrFiles" :errors="scrDirty ? scrErrors : []" :dirty="scrDirty" :saving="st.saving" only @save="saveScript(true)" @save-only="saveScript(false)" @cancel="goBack">
        <code v-if="scrDirty" class="sk-commit">git commit -m "trinity: Hook-Skript {{ scriptFile.split('/').pop() }}"</code>
        <p v-if="st.msg" :class="st.bad ? 'note bad' : 'note'" :role="st.bad ? 'alert' : 'status'">{{ st.msg }}</p>
      </ChangePanel>
    </div>
  </div>

  <div v-else-if="st.page === 'source' && st.src" class="ep-sub">
    <PageHead :title="st.src.name || t('shk.source.new')" :back="t('hk.title')" @back="goBack">
      <div class="ag-chips"><span class="ag-tag" :class="{ acc: st.srcOrigin === 'trinity' }">{{ t('hk.origin.' + st.srcOrigin) }}</span></div>
    </PageHead>
    <div :class="st.srcOrigin === 'trinity' ? 'ep-stack' : 'ep-ed'">
      <div class="ep-stack">
        <div v-if="st.srcOrigin === 'trinity'" class="locks">
          <h4>{{ t('shk.box.source') }}</h4>
          <div class="srow"><b>{{ t('shk.src.on') }}</b><small>{{ st.src.on ? t('shk.src.isOn') : t('shk.src.isOff') }}</small>
            <button class="sw" type="button" role="switch" :aria-checked="String(st.src.on)" :aria-label="st.src.name" @click="toggleSource2(st.sources.find(s => s.id === st.src.id))"></button></div>
          <div v-if="st.src.kind === 'git'" class="q-row"><small class="hintline">{{ t('shk.src.git') }}</small></div>
          <div v-if="st.src.kind === 'trinity'" class="q-row"><small class="hintline">{{ t('shk.src.trinity') }}</small></div>
          <div v-if="st.src.kind === 'ai'" class="q-row"><small class="hintline">{{ t('shk.src.builtin') }}</small></div>
        </div>
        <div v-else class="locks">
          <h4>{{ t('shk.box.source') }}</h4>
          <div class="q-row"><span class="q-l">{{ t('cv.f.name') }}</span><input id="shk-sname" v-model="st.src.name" class="inp" autocomplete="off"></div>
          <div v-if="!st.srcWas" class="q-row"><span class="q-l">{{ t('shk.src.from') }}</span>
            <select id="shk-sfrom" class="inp" :value="st.srcFrom" @change="startFrom($event.target.value)">
              <option value="">{{ t('shk.src.from.none') }}</option>
              <option v-for="s in aiBuiltIns" :key="s.id" :value="s.id">{{ t('scv.from.copy', { name: s.name }) }}</option>
            </select><small class="hintline">{{ t('shk.src.from.hint') }}</small></div>
          <div v-if="st.src.adapter" class="q-row"><span class="q-l">{{ t('shk.src.adapter') }}</span><code class="ag-path">{{ st.src.adapter }}</code><small class="hintline">{{ t('shk.src.adapter.on') }}</small></div>
        </div>

        <fieldset v-if="st.src.kind === 'ai'" class="hk-fs ep-stack" :disabled="st.srcOrigin === 'trinity'">
          <div class="locks">
            <h4>1 · {{ t('shk.part.file') }}<span>{{ t('shk.part.file.hint') }}</span></h4>
            <div class="q-row"><span class="q-l">{{ t('shk.src.path') }}</span><input id="shk-spath" v-model="st.src.path" class="inp mono" placeholder=".devin/hooks.json" spellcheck="false"><small v-if="st.src.local" class="hintline">{{ t('shk.src.local', { file: st.src.local }) }}</small></div>
            <div class="q-row"><span class="q-l">{{ t('shk.src.list') }}</span><input id="shk-slist" v-model="st.src.list" class="inp mono" spellcheck="false"><small class="hintline">{{ t('shk.src.list.hint') }}</small></div>
            <div class="q-row"><span class="q-l">{{ t('shk.src.entry') }}</span><textarea id="shk-sentry" v-model="st.src.entry" class="ag-body" rows="4" spellcheck="false"></textarea><small class="hintline">{{ t('shk.src.entry.hint') }}</small></div>
            <div class="q-row"><span class="q-l">{{ t('shk.src.top') }}</span><textarea id="shk-stop" v-model="st.src.top" class="ag-body" rows="2" spellcheck="false" placeholder='{ "version": 1 }'></textarea><small class="hintline">{{ t('shk.src.top.hint') }}</small></div>
          </div>
          <div class="locks">
            <h4>2 · {{ t('shk.part.input') }}<span>{{ t('shk.part.input.hint') }}</span></h4>
            <div v-for="(r, i) in st.src.input" :key="i" class="q-row"><div class="hk-cond">
              <input v-model="r.v" class="inp mono inl" :aria-label="t('shk.f.var')" spellcheck="false" size="10"><span class="hintline">←</span>
              <input v-model="r.p" class="inp mono" :aria-label="t('shk.src.inpath')" placeholder="tool_info.command_line" spellcheck="false">
              <button type="button" class="link" :aria-label="t('rl.drop')" @click="st.src.input.splice(i, 1)">✕</button>
            </div></div>
            <div class="q-row"><button type="button" class="link rl-addrule" @click="st.src.input.push({ v: '', p: '' })">+ {{ t('shk.f.var') }}</button><small class="hintline">{{ t('shk.part.input.more') }}</small></div>
          </div>
          <div class="locks">
            <h4>3 · {{ t('shk.part.block') }}</h4>
            <div class="q-row"><span class="q-l">{{ t('shk.src.exit') }}</span><input id="shk-sexit" v-model.number="st.src.exit" class="inp mono inl" type="number" min="0" max="255"></div>
            <div class="q-row"><span class="q-l">{{ t('shk.src.reason') }}</span>
              <span class="seg" role="radiogroup" :aria-label="t('shk.src.reason')"><button v-for="m in ['stderr', 'json']" :key="m" type="button" role="radio" :aria-checked="String(st.src.reason === m)" @click="st.src.reason = m">{{ t('shk.src.reason.' + m) }}</button></span>
              <textarea v-if="st.src.reason === 'json'" v-model="st.src.blockJson" class="ag-body" rows="3" spellcheck="false" placeholder='{ "permission": "deny", "user_message": "{grund}" }'></textarea></div>
          </div>
          <div class="locks">
            <h4>4 · {{ t('shk.part.context') }}</h4>
            <div class="q-row"><span class="seg" role="radiogroup" :aria-label="t('shk.part.context')"><button v-for="m in ['text', 'json', 'none']" :key="m" type="button" role="radio" :aria-checked="String(st.src.ctx === m)" @click="st.src.ctx = m">{{ t('shk.src.ctx.' + m) }}</button></span>
              <textarea v-if="st.src.ctx === 'json'" v-model="st.src.ctxJson" class="ag-body" rows="3" spellcheck="false" placeholder='{ "additional_context": "{text}" }'></textarea>
              <small class="hintline">{{ t('shk.src.ctx.hint.' + st.src.ctx) }}</small></div>
          </div>
        </fieldset>

        <div class="locks">
          <h4>{{ t('shk.src.events') }}<span>{{ st.src.events.length }}</span></h4>
          <template v-if="st.srcOrigin === 'trinity'">
            <div v-for="e in st.src.events" :key="e.native + e.matcher" class="srow">
              <b>{{ e.label }}</b><small><code>{{ e.native }}{{ e.matcher ? ' · ' + e.matcher : '' }}</code><template v-if="e.vars.length"> · {{ e.vars.map(v => '{' + v + '}').join(' ') }}</template></small>
              <span class="ep-ctl"><span class="ag-tag">{{ e.blocks ? t('shk.src.blocks') : t('shk.src.noblock') }}</span></span>
            </div>
          </template>
          <template v-else>
            <div v-for="(e, i) in st.src.events" :key="i" class="q-row hk-ev">
              <div class="hk-cond">
                <input v-model="e.label" class="inp" :placeholder="t('shk.ev.label')" :aria-label="t('shk.ev.label')">
                <select v-model="e.id" class="inp inl" :aria-label="t('shk.ev.same')"><option value="">{{ t('shk.ev.own') }}</option><option v-for="x in shared" :key="x.id" :value="x.id">= {{ x.label }}</option></select>
                <button type="button" class="link" :aria-label="t('rl.drop')" @click="st.src.events.splice(i, 1)">✕</button>
              </div>
              <div class="hk-cond">
                <input v-model="e.native" class="inp mono" :placeholder="t('shk.ev.native')" :aria-label="t('shk.ev.native')" spellcheck="false">
                <input v-model="e.matcher" class="inp mono" :placeholder="t('shk.ev.matcher')" :aria-label="t('shk.ev.matcher')" spellcheck="false">
                <input :value="(e.vars || []).join(', ')" class="inp mono" :placeholder="t('shk.ev.vars')" :aria-label="t('shk.ev.vars')" spellcheck="false" @change="setVars(e, $event.target.value)">
                <span class="ep-hk-cb"><button class="cb" type="button" role="checkbox" :aria-checked="String(!!e.blocks)" :aria-label="t('shk.src.blocks')" @click="e.blocks = !e.blocks"></button>{{ t('shk.src.blocks') }}</span>
              </div>
            </div>
            <div class="q-row"><button type="button" class="link rl-addrule" @click="st.src.events.push({ id: '', label: '', native: '', matcher: '', vars: [], blocks: false })">+ {{ t('shk.ev.add') }}</button><small class="hintline">{{ t('shk.ev.hint') }}</small></div>
          </template>
        </div>

        <p v-if="st.srcOrigin !== 'trinity'" class="hintline">{{ t('shk.src.adapter.hint') }}</p>
        <p v-if="st.msg && st.srcOrigin === 'trinity'" :class="st.bad ? 'err' : 'note'" :role="st.bad ? 'alert' : 'status'">{{ st.msg }}</p>
        <ConfirmRow v-if="st.ask === 'source'" :question="t('ep.hk.ask.source', { name: st.src.name })" @yes="removeSource" @no="st.ask = ''" />
        <div v-else-if="st.srcWas && st.srcOrigin !== 'trinity'" class="row ag-actions"><button class="btn" type="button" @click="st.ask = 'source'">{{ t('ds.delete') }}</button></div>
      </div>
      <ChangePanel v-if="st.srcOrigin !== 'trinity'" :input="st.src" :files="srcFiles" :errors="srcDirty ? srcErrors : []" :dirty="srcDirty" :saving="st.saving" only @save="saveSource(true)" @save-only="saveSource(false)" @cancel="goBack">
        <p v-if="st.msg" :class="st.bad ? 'note bad' : 'note'" :role="st.bad ? 'alert' : 'status'">{{ st.msg }}</p>
      </ChangePanel>
    </div>
  </div>`,
};
