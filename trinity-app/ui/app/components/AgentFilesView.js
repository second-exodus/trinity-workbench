import { reactive, computed, onMounted } from 'vue';
import { t } from '../core/i18n.js';
import { api } from '../core/api.js';
import { openSettings } from '../core/store.js';
import { onLive } from '../core/live.js';
import { mdToHtml } from '../core/tasks.js';
import { useUnsaved, leaveOk } from '../core/leave.js';
import PageHead from './PageHead.js';
import SearchBar from './SearchBar.js';
import StateLine from './StateLine.js';
import ModeSeg from './ModeSeg.js';
import ChangePanel from './ChangePanel.js';
import RegistryPanel from './RegistryPanel.js';
import AiEntryForm from './AiEntryForm.js';
import AiSyncView from './AiSyncView.js';

/**
 * Brain › Agents › PFC (engine/lib/agent-files.js): the files each AI reads first. PFC is for every
 * provider (design standard H): a list of all PFCs — the built-in AIs (on or off) and the further files
 * (AGENTS.md for Codex …) — with „+“ for a new one; each PFC on a page of its own under the tabs
 * („Lesen · Bearbeiten“: its own text, Trinity's parts, its name and file); below the list the state of
 * Trinity's parts per file (✓ ! ✕ –, „Alle nachtragen“) and where each AI keeps agents, skills, hooks, MCP.
 * Which rule sets go in, the start folder and the rest stay in Einstellungen › PFC (SettingsAgentFiles).
 */

const MARK = { ok: '✓', old: '!', missing: '✕', none: '–' };
const clone = x => JSON.parse(JSON.stringify(x));
// T-C3RC: a new AI is an entry (lib/ai-systems.js) — Codex, Gemini CLI, Aider as templates, or one's own (components/AiEntryForm.js)

export default {
  components: { PageHead, SearchBar, StateLine, ModeSeg, ChangePanel, RegistryPanel, AiEntryForm, AiSyncView },
  // embedded: a tab in Brain › Agents (the sentence instead of a heading)
  props: { embedded: { type: Boolean, default: false } },
  setup() {
    const st = reactive({ ais: null, loading: true, error: '', data: null, page: null, draft: null, q: '', open: null, mode: 'read', view: null, own: [], baseOwn: '[]',
      saving: false, msg: '', bad: false, busy: false, done: '', nw: null });

    const draftOf = p => ({ systems: Object.fromEntries(p.systems.map(s => [s.id, s.on])), paths: Object.fromEntries(p.systems.map(s => [s.id, s.path])),
      extra: clone(p.extra), rules: p.rules.filter(r => r.on).map(r => r.id) });
    async function load() {
      try {
        const [d, p] = await Promise.all([api.agentFiles(), api.agentFilesSettings()]);
        st.data = d; st.page = p; st.draft = draftOf(p); st.error = '';
      } catch (e) { st.error = e.message; } finally { st.loading = false; }
    }
    onMounted(load);
    // a change from outside reloads, unless something is being edited
    onLive(async () => { if (st.mode === 'edit' || st.nw) return; await load(); if (st.open) show(st.open); });

    const inside = computed(() => (st.data ? st.data.parts.filter(p => !p.ref) : []));
    const refs = computed(() => (st.data ? st.data.parts.filter(p => p.ref) : []));
    const behind = computed(() => (st.data ? st.data.rows.reduce((n, r) => n + Object.values(r.cells).filter(c => c === 'old' || c === 'missing').length, 0) : 0));
    const systems = computed(() => (st.data ? st.data.rows.filter(r => r.system) : []));

    // every PFC: the built-in AIs (on or off), the further files, the generic file
    const entries = computed(() => {
      if (!st.page || !st.data) return [];
      const rows = st.data.rows;
      const out = st.page.systems.map(s => ({ key: s.id, kind: 'system', id: s.id, name: s.name, path: s.path, on: s.on, folder: s.folder, primary: s.primary, standard: s.standard, row: rows.find(r => r.key === s.id) || null }));
      for (const x of st.page.extra) out.push({ key: 'x:' + x.id, kind: 'extra', id: x.id, name: x.name, path: x.path, on: x.on, row: rows.find(r => r.key === 'x:' + x.id) || null });
      for (const r of rows) if (!out.some(e => e.key === r.key)) out.push({ key: r.key, kind: 'generic', id: r.key, name: r.name, path: r.path, on: true, row: r });
      return out;
    });
    const shown = computed(() => { const q = st.q.trim().toLowerCase(); return q ? entries.value.filter(e => (e.name + ' ' + e.path).toLowerCase().includes(q)) : entries.value; });
    const sentence = e => {
      if (!e.on) return t('ds.br.pfc.off');
      if (!e.row) return t('ds.br.pfc.same');
      if (!e.row.exists) return t('afv.notyet');
      const n = Object.values(e.row.cells).filter(c => c === 'old' || c === 'missing').length;
      return n === 1 ? t('ds.br.pfc.behind.one') : n ? t('ds.br.pfc.behind', { n }) : t('ds.br.pfc.ok');
    };
    const one = computed(() => entries.value.find(e => e.key === st.open) || null);
    const filePath = e => (e.row ? e.row.path : e.path);

    // ── one PFC ──
    async function show(key) {
      st.open = key; st.msg = ''; st.bad = false; st.view = null; st.own = [];
      const e = entries.value.find(x => x.key === key);
      if (e && e.on) {
        try { const r = await api.agentFileView(filePath(e)); st.view = r.ok ? r.pieces : null; } catch { st.view = null; }
      }
      // own text: the pieces between Trinity's parts, editable; the parts stay as they are
      st.own = st.view ? st.view.filter(x => !x.part).map(x => x.text) : [];
      st.baseOwn = JSON.stringify(st.own);
    }
    function close() { st.open = null; st.view = null; st.own = []; st.baseOwn = '[]'; st.mode = 'read'; st.msg = ''; if (st.page) st.draft = draftOf(st.page); }
    async function openOne(key) { st.mode = 'read'; await show(key); }
    const ownDirty = computed(() => JSON.stringify(st.own) !== st.baseOwn);
    const setDirty = computed(() => !!st.page && !!st.draft && JSON.stringify(st.draft) !== JSON.stringify(draftOf(st.page)));
    const dirty = computed(() => (st.mode === 'edit' && (ownDirty.value || setDirty.value)) || (!!st.nw && st.nw.touched));
    useUnsaved(() => dirty.value);
    async function setMode(m) {
      if (m === 'read' && dirty.value) { if (!(await leaveOk())) return; if (st.page) st.draft = draftOf(st.page); await show(st.open); }
      st.mode = m; st.msg = '';
    }
    const ownAt = i => st.view.slice(0, i).filter(x => !x.part).length;
    const rows = text => Math.min(30, Math.max(3, text.split('\n').length + 1));
    const partName = p => (p.id ? t('afv.part.' + p.id) : p.part);
    const partHtml = p => mdToHtml(p.text.replace(/^<!--[^>]*-->\n?/, '').replace(/\n?<!--[^>]*-->\s*$/, '').trim());
    const ownHtml = text => mdToHtml(text.trim());
    function edit(n, v) { st.own[n] = v; st.msg = ''; }
    // the draft row of this PFC in the settings (name, file, on)
    const extraOf = e => (e && e.kind === 'extra' ? st.draft.extra.find(x => x.id === e.id) : null);
    const files = computed(() => {
      const e = one.value;
      if (!e) return [];
      const out = [];
      if (ownDirty.value) out.push({ path: filePath(e), kind: 'mod' });
      if (setDirty.value) out.push({ path: st.page.file, kind: 'mod' });
      return out;
    });
    async function save(commit = true) {
      st.saving = true; st.msg = ''; st.bad = false;
      try {
        if (setDirty.value) {
          const r = await api.agentFilesSave(st.draft, commit);
          if (!r.ok) { st.msg = t('saf.err.' + r.error, { field: r.field || '' }); st.bad = true; return; }
        }
        if (ownDirty.value) {
          const e = one.value;
          const r = await api.agentFileSaveOwn(filePath(e), st.own, commit);
          if (!r.ok) { st.msg = t('afv.edit.err.' + r.error); st.bad = true; return; }
        }
        st.msg = commit ? t('saf.saved') : t('ds.br.savedOnly');
        const key = st.open;
        await load(); st.mode = 'read'; await show(key); st.msg = commit ? t('saf.saved') : t('ds.br.savedOnly');
      } catch (e) { st.msg = e.message; st.bad = true; } finally { st.saving = false; }
    }
    async function cancel() { await setMode('read'); }

    // ── a new PFC: a provider (built-in ones that are off, known ones, any other), its name and file ──
    const providers = computed(() => (st.page ? [
      ...st.page.systems.filter(s => !s.on).map(s => ({ id: 'sys:' + s.id, name: s.name, file: s.folder ? '' : s.standard.split('/').pop(), dir: s.folder ? s.standard : s.standard.split('/').slice(0, -1).join('/'), sys: s.id })),
      ...(st.ais ? st.ais.templates.filter(tp => !st.ais.entries.some(e => e.id === tp.id)).map(tp => ({ id: 'ai:' + tp.id, name: tp.name, file: '', dir: '' })) : []),
      { id: 'ai:', name: t('aie.own'), file: '', dir: '' },
      { id: 'other', name: t('ds.br.pfc.other'), file: '', dir: '' },
    ] : []));
    // the AI entries and their templates, for „+“ (T-C3RC)
    async function loadAis() { try { st.ais = await api.aiSystems(); } catch { st.ais = null; } }
    const nwAi = computed(() => (st.nw && st.nw.provider.startsWith('ai:') ? st.nw.provider.slice(3) || 'own' : ''));
    async function aiSaved(r) { st.nw = null; await load(); await loadAis(); st.msg = t('aie.added', { name: r.name }); st.bad = false; }
    function startNew() {
      if (!st.ais) loadAis();
      const p = providers.value[0] || { id: 'other', name: '', file: '', dir: '' };
      st.nw = { provider: p.id, name: p.id === 'other' ? '' : p.name, file: p.file, dir: p.dir || './', touched: false, msg: '', bad: false };
    }
    function pickProvider(id) {
      const p = providers.value.find(x => x.id === id);
      Object.assign(st.nw, { provider: id, name: id === 'other' ? '' : p.name, file: p.file, dir: p.dir || './', touched: true });
    }
    const nwSys = computed(() => (st.nw && st.nw.provider.startsWith('sys:') ? st.nw.provider.slice(4) : ''));
    const nwPath = computed(() => {
      if (!st.nw) return '';
      const dir = st.nw.dir.trim().replace(/\\/g, '/').replace(/^(\.\/)+/, '').replace(/^\.$/, '').replace(/\/+$/, '');
      const f = st.nw.file.trim();
      return dir && f ? dir + '/' + f : dir || f;
    });
    const nwErrors = computed(() => (!st.nw ? [] : !nwPath.value ? [t('ds.br.pfc.err.file')] : !nwSys.value && !st.nw.name.trim() ? [t('ds.br.pfc.err.name')] : []));
    const nwFiles = computed(() => (st.nw && st.page ? [{ path: nwPath.value || '…', kind: 'add' }, { path: st.page.file, kind: 'mod' }] : []));
    async function saveNew(commit = true) {
      const d = draftOf(st.page);
      if (nwSys.value) { d.systems[nwSys.value] = true; d.paths[nwSys.value] = nwPath.value; }
      else d.extra.push({ name: st.nw.name.trim(), path: nwPath.value, on: true });
      st.saving = true;
      try {
        const r = await api.agentFilesSave(d, commit);
        if (!r.ok) { st.nw.msg = t('saf.err.' + r.error, { field: r.field || '' }); st.nw.bad = true; return; }
        const name = st.nw.name.trim() || nwPath.value;
        st.nw = null; await load(); st.msg = t('ds.br.pfc.added', { name }); st.bad = false;
      } catch (e) { st.nw.msg = e.message; st.nw.bad = true; } finally { st.saving = false; }
    }
    function closeNew() { st.nw = null; }
    async function cancelNew() { if (await leaveOk()) closeNew(); }

    async function sync() {
      st.busy = true; st.done = '';
      try { const r = await api.agentFilesSync(); st.done = r.changed.length ? t('afv.synced', { n: r.changed.length }) : t('afv.same'); await load(); if (st.open) show(st.open); }
      catch (e) { st.error = e.message; } finally { st.busy = false; }
    }
    const tip = (row, p) => t('afv.cell.' + row.cells[p.id], { part: t('afv.part.' + p.id), file: row.path });
    // the sentence under the tab: "Benannt nach dem {pfc}, … ({files}) …"; {pfc} is the term with its explanation on hover
    const SPLIT = '\u0001';
    const sub = computed(() => {
      const fs = st.data && st.data.rows.length ? st.data.rows.map(r => r.path).join(', ') : 'CLAUDE.md, .github/copilot-instructions.md, .windsurfrules';
      const [before, after = ''] = t('afv.sub', { pfc: SPLIT, files: fs }).split(SPLIT);
      return { before, after };
    });
    return { t, st, MARK, inside, refs, behind, systems, entries, shown, sentence, one, filePath, openOne, close, setMode, ownAt, rows, partName, partHtml, ownHtml, edit, extraOf,
      nwAi, aiSaved, files, save, cancel, dirty, providers, startNew, pickProvider, nwSys, nwPath, nwErrors, nwFiles, saveNew, closeNew, cancelNew, sync, tip, sub, openSettings };
  },
  template: `
  <section class="ag afv">
    <p class="p">{{ sub.before }}<span class="afv-term" tabindex="0" :title="t('afv.pfc.tip')">{{ t('afv.pfc') }}</span>{{ sub.after }}</p>
    <p v-if="st.error" class="err" role="alert"><b>{{ t('ds.br.err.load', { what: t('afv.title') }) }}</b> <span>{{ t('ds.br.err.todo', { detail: st.error }) }}</span></p>
    <StateLine v-if="st.loading" loading framed />

    <!-- a new PFC -->
    <template v-else-if="st.nw">
      <PageHead :back="t('afv.title')" :title="t('ds.br.pfc.new')" :text="t('ds.br.pfc.new.sub')" @back="closeNew" />
      <p v-if="st.nw.msg" class="err" role="alert"><b>{{ st.nw.msg }}</b></p>
      <div class="ds-br-two">
        <div class="locks">
          <h4>{{ t('afv.title') }}</h4>
          <div class="q-row"><span class="q-l">{{ t('ds.br.pfc.provider') }}</span>
            <select id="pfc-provider" class="inp" :value="st.nw.provider" @change="pickProvider($event.target.value)">
              <option v-for="p in providers" :key="p.id" :value="p.id">{{ p.name }}</option>
            </select><small class="hintline">{{ t('ds.br.pfc.provider.hint') }}</small></div>
          <div v-if="!nwSys && !nwAi" class="q-row"><span class="q-l">{{ t('saf.extra.name') }}</span><input id="pfc-name" v-model="st.nw.name" class="inp" autocomplete="off" @input="st.nw.touched = true"></div>
          <div v-if="!nwAi" class="q-row"><span class="q-l">{{ t('ds.br.pfc.file') }}</span><input id="pfc-file" v-model="st.nw.file" class="inp mono" spellcheck="false" autocomplete="off" placeholder="AGENTS.md" @input="st.nw.touched = true"></div>
          <div v-if="!nwAi" class="q-row"><span class="q-l">{{ t('ds.br.pfc.dir') }}</span><input id="pfc-dir" v-model="st.nw.dir" class="inp mono" spellcheck="false" autocomplete="off" :aria-label="t('ds.br.pfc.dir')" @input="st.nw.touched = true"><small class="hintline">{{ t('ds.br.pfc.dir.hint') }}</small></div>
        </div>
        <ChangePanel v-if="!nwAi" :files="nwFiles" :input="st.nw" dirty :saving="st.saving" only :errors="nwErrors" @save="saveNew(true)" @save-only="saveNew(false)" @cancel="cancelNew" />
      </div>
      <AiEntryForm v-if="nwAi && st.ais" :key="nwAi" :data="st.ais" :template="nwAi" @saved="aiSaved" @cancel="cancelNew" />
    </template>

    <!-- one PFC: under the tabs, with its own head -->
    <template v-else-if="st.open && one">
      <PageHead :back="t('afv.title')" :title="one.name" :text="t('afv.edit.hint')" @back="close">
        <span class="hintline"><code>{{ filePath(one) }}</code> · {{ t('ds.br.pfc.reads', { name: one.name }) }}</span>
        <template #actions><ModeSeg :mode="st.mode" :edit-off="one.kind === 'generic'" @pick="setMode" /></template>
      </PageHead>
      <p v-if="st.msg && st.bad" class="err" role="alert"><b>{{ st.msg }}</b></p>
      <p v-else-if="st.msg" class="note" role="status">{{ st.msg }}</p>

      <template v-if="st.mode === 'read'">
        <StateLine v-if="!one.on" :text="t('ds.br.pfc.off')" framed />
        <StateLine v-else-if="!st.view" :text="t('afv.notyet')" framed />
        <div v-else class="locks afv-file">
          <h4>{{ t('ds.br.pfc.content') }}</h4>
          <template v-for="(p, i) in st.view" :key="i">
            <div v-if="p.part" class="q-row afv-lock">
              <div class="afv-lock-h"><b>{{ t('afv.view.part', { part: partName(p) }) }}</b><small>{{ t('afv.view.auto') }}</small></div>
              <div class="sk-md afv-md" v-html="partHtml(p)"></div>
            </div>
            <div v-else-if="p.text.trim()" class="q-row"><div class="sk-md" v-html="ownHtml(p.text)"></div></div>
          </template>
        </div>
      </template>

      <div v-else class="ds-br-two">
        <div class="ds-br-main">
          <div v-if="one.kind !== 'generic'" class="locks">
            <h4>{{ t('afv.title') }}</h4>
            <template v-if="one.kind === 'extra' && extraOf(one)">
              <div class="srow"><b>{{ t('ds.br.pfc.on') }}</b><small>{{ t('saf.extra.why') }}</small><button class="cb ds-br-cbr" type="button" role="checkbox" :aria-checked="String(extraOf(one).on)" :aria-label="t('ds.br.pfc.on')" @click="extraOf(one).on = !extraOf(one).on"></button></div>
              <div class="q-row"><span class="q-l">{{ t('saf.extra.name') }}</span><input id="pfc-ed-name" v-model="extraOf(one).name" class="inp" autocomplete="off"></div>
              <div class="q-row"><span class="q-l">{{ t('saf.file') }}</span><input id="pfc-ed-path" v-model="extraOf(one).path" class="inp mono" spellcheck="false" autocomplete="off"></div>
            </template>
            <template v-else>
              <div class="srow"><b>{{ t('ds.br.pfc.on') }}</b><small>{{ t('saf.how.' + one.id) }}</small><button class="cb ds-br-cbr" type="button" role="checkbox" :aria-checked="String(!!st.draft.systems[one.id])" :aria-disabled="one.primary ? 'true' : null" :aria-label="t('ds.br.pfc.on')" @click="!one.primary && (st.draft.systems[one.id] = !st.draft.systems[one.id])"></button></div>
              <div class="q-row"><span class="q-l">{{ one.folder ? t('saf.folder') : t('saf.file') }}</span><input id="pfc-ed-path" v-model="st.draft.paths[one.id]" class="inp mono" spellcheck="false" autocomplete="off" :placeholder="one.standard"><small v-if="st.draft.paths[one.id] !== one.standard" class="hintline">{{ t('saf.standard', { path: one.standard }) }}</small></div>
            </template>
          </div>
          <div v-if="st.view" class="locks afv-file">
            <h4>{{ t('ds.br.pfc.content') }}<span>{{ t('afv.edit.hint') }}</span></h4>
            <template v-for="(p, i) in st.view" :key="i">
              <div v-if="p.part" class="q-row afv-lock">
                <div class="afv-lock-h"><b>{{ t('afv.view.part', { part: partName(p) }) }}</b><small>{{ t('afv.view.auto') }}</small></div>
                <div class="sk-md afv-md" v-html="partHtml(p)"></div>
              </div>
              <div v-else-if="st.own[ownAt(i)].trim() || i === 0 || i === st.view.length - 1" class="q-row">
                <textarea class="ag-body md-text afv-own-text" :rows="rows(st.own[ownAt(i)])" spellcheck="false"
                  :value="st.own[ownAt(i)]" :placeholder="i === 0 ? t('afv.edit.top') : t('afv.edit.end')" :aria-label="t('afv.view.own')" @input="edit(ownAt(i), $event.target.value)"></textarea>
              </div>
            </template>
          </div>
        </div>
        <ChangePanel :files="files" :input="{ own: st.own, draft: st.draft }" :dirty="dirty" :saving="st.saving" only @save="save(true)" @save-only="save(false)" @cancel="cancel" />
      </div>
    </template>

    <!-- every PFC -->
    <template v-else-if="st.data && st.page">
      <!-- T-C3RC: der Abgleich zwischen Brain und den KIs -->
      <AiSyncView />
      <div class="mig">
        <span>{{ st.data.rules.length ? t('afv.rules', { names: st.data.rules.map(r => r.name).join(', ') }) : t('afv.rules.none') }}</span>
        <button class="btn" type="button" @click="openSettings('agentfiles')">{{ t('afv.settings') }}</button>
      </div>
      <p v-if="st.msg" class="note" role="status">{{ st.msg }}</p>
      <SearchBar class="ds-br-bar" v-model="st.q" :placeholder="t('ds.br.pfc.search')" :add="t('ds.br.pfc.add')" @add="startNew" />
      <div class="ag-list">
        <StateLine v-if="!shown.length" :text="t('ds.br.pfc.none')" />
        <button v-for="e in shown" :key="e.key" type="button" class="ag-item" @click="openOne(e.key)">
          <span class="ag-nm">{{ e.name }}<span v-if="!e.on" class="ag-tag">{{ t('hk.off') }}</span><span v-if="e.kind === 'extra'" class="ag-tag">{{ t('ds.br.pfc.extra') }}</span></span>
          <span class="ag-pa">{{ e.path }}</span>
          <span class="ag-tx">{{ sentence(e) }}<template v-if="e.row && e.row.own && e.row.system === 'claude'"> · {{ t('ds.br.pfc.own', { n: e.row.ownLines }) }}</template></span>
          <span v-if="e.row && e.row.limit && e.row.chars > e.row.limit" class="ag-tx quiet">{{ t('afv.long', { name: e.name, n: e.row.chars, max: e.row.limit }) }}</span>
        </button>
      </div>

      <div class="locks">
        <h4>{{ t('ds.br.pfc.state') }}</h4>
        <div class="ssk-mx-wrap"><table class="ssk-mx afv-mx">
          <thead>
            <tr><th rowspan="2">{{ t('afv.file') }}</th><th :colspan="inside.length" class="c afv-grp">{{ t('afv.inside') }}</th><th :colspan="refs.length" class="c afv-grp">{{ t('afv.ref') }}</th></tr>
            <tr><th v-for="p in inside" :key="p.id" class="c">{{ t('afv.part.' + p.id) }}</th><th v-for="p in refs" :key="p.id" class="c">{{ t('afv.part.' + p.id) }}</th></tr>
          </thead>
          <tbody>
            <tr v-for="r in st.data.rows" :key="r.key" class="afv-row" tabindex="0" @click="openOne(r.key)" @keydown.enter="openOne(r.key)">
              <td><b>{{ r.name }}</b><br><code class="ag-path">{{ r.path }}</code>
                <small v-if="!r.exists" class="hintline">{{ t('afv.notyet') }}</small></td>
              <td v-for="p in [...inside, ...refs]" :key="p.id" class="c"><span class="afv-c" :class="r.cells[p.id]" :title="tip(r, p)" :aria-label="tip(r, p)">{{ MARK[r.cells[p.id]] }}</span></td>
            </tr>
          </tbody>
        </table></div>
        <div class="afv-foot ds-br-foot">
          <small class="hintline">{{ t('afv.legend') }}</small>
          <span class="afv-act">
            <small v-if="st.done" class="hintline">{{ st.done }}</small>
            <button class="btn" :class="{ primary: behind }" type="button" :disabled="st.busy" @click="sync">{{ behind ? t('afv.sync.n', { n: behind }) : t('afv.sync') }}</button>
          </span>
        </div>
      </div>
      <p v-if="st.data.registry" class="hintline">{{ t('afv.registry', { file: st.data.registry }) }}</p>
      <RegistryPanel />

      <div class="locks">
        <h4>{{ t('afv.more') }}</h4>
        <div class="ssk-mx-wrap"><table class="ssk-mx">
          <thead><tr><th>{{ t('afv.ai') }}</th><th>{{ t('afv.agents') }}</th><th>{{ t('afv.skills') }}</th><th>{{ t('afv.hooks') }}</th><th>{{ t('afv.mcp') }}</th></tr></thead>
          <tbody>
            <tr v-for="r in systems" :key="'x' + r.key">
              <td><b>{{ r.name }}</b></td>
              <td><template v-if="r.extras.agents">{{ r.extras.agents.n }}<br><code class="ag-path">{{ r.extras.agents.path }}</code></template><template v-else>–</template></td>
              <td><template v-if="r.extras.skills">{{ r.extras.skills.n }}<br><code class="ag-path">{{ r.extras.skills.path }}</code></template><template v-else>–</template></td>
              <td><template v-if="r.extras.hooks">{{ r.extras.hooks.there ? '✓' : '–' }}<br><code class="ag-path">{{ r.extras.hooks.path }}</code></template><template v-else>–</template></td>
              <td><template v-if="r.extras.mcp">{{ r.extras.mcp.n }}<br><code class="ag-path">{{ r.extras.mcp.path }}</code></template><template v-else>–</template></td>
            </tr>
          </tbody>
        </table></div>
      </div>
    </template>
  </section>`,
};
