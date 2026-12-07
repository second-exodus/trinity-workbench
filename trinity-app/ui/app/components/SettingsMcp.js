import { mcpDescription } from '../core/mcp-description.js';
import { reactive, computed, onMounted } from 'vue';
import { t } from '../core/i18n.js';
import { api } from '../core/api.js';
import { app } from '../core/store.js';
import { useLayer } from '../core/layers.js';
import McpEditor from './McpEditor.js';
import FolderSection from './FolderSection.js';
import PageHead from './PageHead.js';
import SearchBar from './SearchBar.js';
import StateLine from './StateLine.js';
import PuzzleIcon from './PuzzleIcon.js';

/**
 * Einstellungen › MCP-Server (engine/lib/mcp.js, design standard A–D). Pages:
 *   hub    the box „MCP-Server“: search with „+“, every server with its switch in front (on/off here, at
 *          once) and the rest of the row opening it; servers found in .mcp.json & co. that are not
 *          Trinity's („Übernehmen“). Then „Vorlagen“ (one row, a page of its own), the folder and where
 *          everything goes — the file every AI system reads, each with „Pfad ändern“
 *   tpls   the templates as a list (known servers, command and keys filled in); a click starts a new one
 *   edit   one server, and its tools: components/McpEditor.js
 * Sub-pages carry .ep-sub: their head replaces the settings title.
 */

export default {
  components: { PuzzleIcon, FolderSection, McpEditor, PageHead, SearchBar, StateLine },
  setup() {
    const st = reactive({ loading: true, error: '', page: 'hub', backTo: 'hub', servers: [], templates: [], targets: [], found: [], dir: '', env: { fields: [] }, q: '', tplq: '',
      editId: '', editStart: null, editKey: 0, msg: '', bad: false, pathEdit: null });
    const say = (m, bad = false) => { st.msg = m; st.bad = bad; };
    const errText = code => { const k = 'mcp.err.' + code; const s = t(k); return s === k ? t('mcp.err.other', { code }) : s; };
    useLayer(() => !!st.pathEdit, () => { st.pathEdit = null; });

    function take(r) { Object.assign(st, { servers: r.servers || [], templates: r.templates || [], targets: r.targets || [], found: r.found || [], dir: r.dir || '', env: r.env || { fields: [] } }); }
    async function load() {
      try { take(await api.mcp()); st.error = ''; } catch (e) { st.error = e.message; } finally { st.loading = false; }
    }
    async function reload() { st.loading = true; st.error = ''; await load(); }
    onMounted(async () => {
      await load();
      if (app.settingsMcpNew) { app.settingsMcpNew = false; openNew(); }
      else if (app.settingsMcp) { const id = app.settingsMcp; app.settingsMcp = ''; if (st.servers.find(s => s.id === id)) openEdit(id); }
    });

    function go(p) { st.page = p; say(''); }
    // Zurück (BackLink asked about unsaved changes already) and „Abbrechen“ in the panel: the drafts go
    function goBack() { go(st.page === 'edit' ? st.backTo : 'hub'); }
    const backName = computed(() => (st.page === 'edit' && st.backTo === 'tpls' ? t('ep.hk.tpls') : t('ep.hk.mcp.h')));
    function done(r, okText) {
      say(okText + (r.error === 'staged' ? ' ' + t('ag.notCommitted') : '') + ((r.warnings || []).length ? ' ' + r.warnings.join(' ') : ''));
    }

    // ── the hub ──
    const shown = computed(() => {
      const q = st.q.trim().toLowerCase();
      return q ? st.servers.filter(s => [s.name, mcpDescription(s), s.command, s.url].join(' ').toLowerCase().includes(q)) : st.servers;
    });
    const tplShown = computed(() => {
      const q = st.tplq.trim().toLowerCase();
      return q ? st.templates.filter(x => (x.name + ' ' + (x.description || '')).toLowerCase().includes(q)) : st.templates;
    });
    async function toggle(s) {
      const r = await api.mcpOn(s.id, !s.on);
      if (!r.ok) return say(errText(r.error), true);
      take(r); done(r, t(s.on ? 'mcp.offNow' : 'mcp.onNow', { name: s.name }));
    }
    async function adopt(f) {
      const r = await api.mcpAdopt(f.name);
      if (!r.ok) return say(errText(r.error), true);
      take(r); done(r, t('mcp.adopted', { name: f.name }));
    }
    const line = s => [mcpDescription(s), s.tested ? t('mcp.line.tools', { n: s.tested.tools, free: s.tested.allowed }) : t('mcp.line.untested'),
      s.usedBy.length ? t('mcp.line.used', { names: s.usedBy.map(u => u.name).join(', ') }) : ''].filter(Boolean).join(' · ');
    const missingKeys = s => (s.keys || []).filter(k => !k.set);
    function editPath(x) { st.pathEdit = st.pathEdit && st.pathEdit.id === x.id ? null : { id: x.id, path: x.path, local: x.local }; }
    async function savePath(x, reset = false) {
      const to = reset ? { path: x.defaultPath, local: x.defaultLocal } : { path: st.pathEdit.path, local: st.pathEdit.local };
      const r = await api.mcpTarget(x.id, to);
      if (!r.ok) return say(errText(r.error), true);
      take(r); st.pathEdit = null; done(r, t('mcp.path.saved'));
    }
    // ── one server: components/McpEditor.js ──
    function openEditor(id, start, backTo) { st.editId = id; st.editStart = start; st.backTo = backTo; st.editKey++; go('edit'); }
    function openNew(tpl = null, backTo = st.page === 'tpls' ? 'tpls' : 'hub') { openEditor('', tpl, backTo); }
    function openEdit(id) { openEditor(id, null, 'hub'); }
    async function removed(m) { await load(); go('hub'); say(m); }
    function failed(m) { go('hub'); say(m, true); }

    return { t, st, reload, backName, shown, tplShown, line, missingKeys, toggle, adopt, editPath, savePath, load, openNew, openEdit, removed, failed, goBack };
  },
  template: `
  <StateLine v-if="st.loading" loading framed />
  <div v-else-if="st.error" class="ep-err"><p class="err" role="alert">{{ t('ep.loadfail', { msg: st.error }) }}</p><button class="btn sm" type="button" @click="reload">{{ t('ep.reload') }}</button></div>

  <div v-else-if="st.page === 'hub'" class="ep-stack">
    <p class="ep-lead">{{ t('ep.hk.mcp.intro') }}</p>
    <p v-if="st.msg" :class="st.bad ? 'err' : 'note'" :role="st.bad ? 'alert' : 'status'">{{ st.msg }}</p>
    <div class="locks">
      <h4>{{ t('ep.hk.mcp.h') }}<span>{{ t('mcp.own.hint') }}</span></h4>
      <SearchBar v-model="st.q" :placeholder="t('ep.hk.mcp.search')" :add="t('ep.hk.mcp.addTip')" @add="openNew(null, 'hub')" />
      <div v-for="s in shown" :key="s.id" class="ep-swrow">
        <button class="sw" type="button" role="switch" :aria-checked="String(s.on)" :aria-label="s.name" @click="toggle(s)"></button>
        <button type="button" class="ag-item ai pi-row" @click="openEdit(s.id)"><PuzzleIcon kind="mcp" :id="s.id" />
          <span class="ag-nm">{{ s.name }}<span v-if="s.origin === 'trinity'" class="ag-tag acc">{{ t('hk.origin.trinity') }}</span><span v-if="s.origin === 'ref'" class="ag-tag">{{ t('mcp.origin.ref') }}</span><span v-if="s.for === 'me'" class="ag-tag">{{ t('hk.for.me') }}</span><span v-if="missingKeys(s).length" class="ag-tag warn">{{ t('mcp.keyMissing') }}</span></span>
          <span class="ag-pa">{{ s.file }}</span>
          <span class="ag-tx">{{ line(s) }}</span>
        </button>
      </div>
      <p v-if="!shown.length" class="tf-empty">{{ st.servers.length ? t('ep.hk.mcp.none') : t('mcp.none') }}</p>
      <template v-if="st.found.length">
        <div class="hk-sub">{{ t('mcp.found') }}<span>{{ t('mcp.found.hint') }}</span></div>
        <div v-for="f in st.found" :key="f.name" class="srow">
          <b>{{ f.name }}</b><small><code>{{ f.command || f.url }}</code> · {{ f.file }}</small>
          <span class="ep-ctl"><button class="link" type="button" @click="adopt(f)">{{ t('mcp.adopt') }} ›</button></span>
        </div>
      </template>
    </div>

    <div class="locks">
      <h4>{{ t('ep.hk.tpls') }}</h4>
      <div class="srow"><b>{{ t('mcp.tpls') }}</b><small>{{ t('ep.hk.mcp.tpls.sub', { n: st.templates.length }) }}</small>
        <span class="ep-ctl"><button class="link" type="button" @click="go('tpls')">{{ t('ep.open') }} ›</button></span></div>
    </div>

    <FolderSection kind="mcp" @changed="load" />

    <div class="locks">
      <h4>{{ t('mcp.where') }}<span>{{ t('mcp.where.hint') }}</span></h4>
      <template v-for="x in st.targets" :key="x.id">
        <div class="srow">
          <b>{{ x.name }}<span v-if="!x.on" class="ag-tag">{{ t('mcp.target.off') }}</span></b><small>{{ t('mcp.target.team') }} <code>{{ x.path }}</code> · {{ t('mcp.target.me') }} <code>{{ x.local }}</code></small>
          <span class="ep-ctl"><button class="link" type="button" :aria-expanded="String(!!st.pathEdit && st.pathEdit.id === x.id)" @click="editPath(x)">{{ t('shk.path.change') }}</button></span>
        </div>
        <div v-if="st.pathEdit && st.pathEdit.id === x.id" class="q-row hk-pathedit">
          <span class="q-l">{{ t('shk.path.label') }}</span><input :id="'mcp-path-' + x.id" v-model="st.pathEdit.path" class="inp mono" spellcheck="false">
          <span class="q-l">{{ t('shk.path.labelLocal') }}</span><input :id="'mcp-local-' + x.id" v-model="st.pathEdit.local" class="inp mono" spellcheck="false">
          <small class="hintline">{{ t('shk.path.default', { path: x.defaultPath }) }}</small>
          <div class="row"><button class="btn primary" type="button" :disabled="!st.pathEdit.path.trim()" @click="savePath(x)">{{ t('shk.path.save') }}</button><button class="btn" type="button" @click="st.pathEdit = null">{{ t('ssk.cancel') }}</button><button v-if="x.moved" class="link" type="button" @click="savePath(x, true)">{{ t('shk.path.reset') }}</button></div>
        </div>
      </template>
      <p class="hintline hk-pad">{{ t('mcp.target.hint') }}</p>
    </div>
  </div>

  <div v-else-if="st.page === 'tpls'" class="ep-sub">
    <PageHead :title="t('ep.hk.tpls')" :text="t('ep.hk.mcp.tpls.text')" :back="t('ep.hk.mcp.h')" @back="goBack" />
    <SearchBar v-model="st.tplq" :placeholder="t('ep.hk.tpls.search')" :add="t('ep.hk.mcp.addTip')" @add="openNew(null, 'tpls')" />
    <div class="ag-list">
      <button v-for="x in tplShown" :key="x.id" type="button" class="ag-item" @click="openNew(x, 'tpls')">
        <span class="ag-nm">{{ x.name }}<span class="ag-tag acc">{{ t('hk.origin.trinity') }}</span></span>
        <span class="ag-tx">{{ x.description }} · {{ x.keys.length ? x.keys.join(', ') : t('mcp.nokey') }}</span>
      </button>
      <p v-if="!tplShown.length" class="tf-empty">{{ t('ep.hk.mcp.none') }}</p>
    </div>
  </div>

  <McpEditor v-else-if="st.page === 'edit'" :key="st.editKey" :was="st.editId" :start="st.editStart" :back-name="backName" @saved="load" @removed="removed" @failed="failed" @close="goBack" />`,
};
