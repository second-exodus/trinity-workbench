import { reactive, computed, onMounted } from 'vue';
import ChangePanel from './ChangePanel.js';
import ConventionEditor from './ConventionEditor.js';
import FolderSection from './FolderSection.js';
import PageHead from './PageHead.js';
import SearchBar from './SearchBar.js';
import StateLine from './StateLine.js';
import ConfirmRow from './ConfirmRow.js';
import { t } from '../core/i18n.js';
import { api } from '../core/api.js';
import { app, show } from '../core/store.js';
import { useUnsaved, leaveOk } from '../core/leave.js';
import PuzzleIcon from './PuzzleIcon.js';

/**
 * Einstellungen › Konventionen: everything that changes something, like Einstellungen › Regelwerke.
 * The pages follow the design standard (A „Einstellungsseite“ / „Einstellungs-Unterseite“):
 *   hub        one box „Konventionen“ (Alle · Vorlagen · Neu), the folder
 *   list       every convention, search with „+“; one opens to edit
 *   edit       a convention: components/ConventionEditor.js
 *   templates  the templates as a list with search and „+“
 *   tpl        one template: name, description, its parts (headings only) — with the ChangePanel like every form
 * Saving commits (or „Nur speichern“), it never pushes. Entfernen asks first (ConfirmRow).
 */
const clone = x => JSON.parse(JSON.stringify(x));
const slug = s => String(s || '').toLowerCase().replace(/ä/g, 'ae').replace(/ö/g, 'oe').replace(/ü/g, 'ue').replace(/ß/g, 'ss')
  .replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 60);

export default {
  components: { PuzzleIcon, FolderSection, ConventionEditor, ChangePanel, PageHead, SearchBar, StateLine, ConfirmRow },
  setup() {
    const st = reactive({ loading: true, error: '', page: 'hub', ret: 'hub', list: [], templates: [], dir: '', q: '', tq: '',
      editId: '', editKey: 0, tpl: null, tplWas: null, tplDirty: false, msg: '', bad: false, saving: false, ask: false, busy: false });
    const say = (m, bad = false) => { st.msg = m; st.bad = bad; };
    // a form the person changed says so (core/leave.js)
    useUnsaved(() => st.page === 'tpl' && st.tplDirty);

    async function load() {
      try {
        const [c, tp] = await Promise.all([api.conventions(), api.conventionTemplates()]);
        st.list = c.conventions; st.dir = c.dir; st.templates = tp.templates; st.error = '';
      } catch (e) { st.error = e.message; } finally { st.loading = false; }
    }
    async function reload() { st.loading = true; await load(); }
    onMounted(async () => {
      await load();
      if (app.settingsConventionNew) { app.settingsConventionNew = false; openNew(); }
      else if (app.settingsConvention) { const id = app.settingsConvention; app.settingsConvention = ''; const c = st.list.find(x => x.id === id); if (c) openEdit(c); }
    });

    function go(p) { st.page = p; st.ask = false; say(''); }
    function goBack() { go(st.page === 'tpl' ? 'templates' : st.page === 'edit' ? st.ret : 'hub'); st.tpl = null; st.tplDirty = false; }
    async function cancel() { if (await leaveOk()) goBack(); }
    const backName = computed(() => (st.page === 'tpl' ? t('scv.tpls') : st.page === 'edit' && st.ret === 'list' ? t('ep.rl.all.conv') : t('cv.title')));

    const listShown = computed(() => {
      const q = st.q.trim().toLowerCase();
      return q ? st.list.filter(c => [c.name, c.description, (c.tags || []).join(' ')].join(' ').toLowerCase().includes(q)) : st.list;
    });
    const tplShown = computed(() => {
      const q = st.tq.trim().toLowerCase();
      return q ? st.templates.filter(x => [x.name, x.description, x.parts.map(p => p.title).join(' ')].join(' ').toLowerCase().includes(q)) : st.templates;
    });
    const pathOf = c => (c.file || ((st.dir || 'trinity-brain/conventions') + '/' + c.id + '/'));

    // ── a convention: components/ConventionEditor.js ──
    function openEditor(id, ret) { st.ret = ret; st.editId = id; st.editKey++; go('edit'); }
    function openNew() { openEditor('', st.page === 'list' ? 'list' : 'hub'); }
    function openEdit(c) { openEditor(c.id, 'list'); }
    async function removed(m) { await load(); go('list'); say(m); }

    // ── templates ──
    function openTpl(x) {
      st.tpl = x ? clone({ name: x.name, description: x.description, tags: [], parts: x.parts }) : { name: '', description: '', tags: [], parts: [{ title: '', text: '' }] };
      st.tplWas = x && !x.builtIn ? x.id : null; st.tplDirty = !x; go('tpl');
    }
    // the file the template is written to (shown in the ChangePanel)
    const tplFile = computed(() => {
      if (!st.tpl) return '';
      const own = st.templates.find(x => x.id === st.tplWas && x.file);
      if (own) return own.file;
      const any = st.templates.find(x => x.file);
      const dir = any ? any.file.replace(/[^/]+$/, '') : '';
      return dir + (slug(st.tpl.name) || '…') + '.md';
    });
    const tplFiles = computed(() => (st.tpl && st.tpl.name.trim() ? [{ path: tplFile.value, kind: st.tplWas ? 'mod' : 'add' }] : []));
    const tplErrors = computed(() => (st.tpl && !st.tpl.name.trim() ? [t('cv.err.name')] : []));
    async function saveTpl(commit = true) {
      st.saving = true;
      try {
        const r = await api.conventionTemplateSave(st.tpl, st.tplWas, commit);
        if (!r.ok) return say(t('cv.err.' + (['name', 'exists'].includes(r.error) ? r.error : 'other')), true);
        st.tplWas = r.template.id; st.tplDirty = false; say(commit ? t('cv.saved') : t('tf.saved.local'));
        await load();
      } catch (e) { say(t('ep.failed', { msg: e.message }), true); } finally { st.saving = false; }
    }
    async function removeTpl() {
      if (!st.tplWas) return;
      st.busy = true;
      try {
        const r = await api.conventionTemplateRemove(st.tplWas);
        if (r && r.ok === false) { st.ask = false; return say(t('ep.failed', { msg: r.error || '' }), true); }
        st.tplDirty = false; await load(); go('templates'); say(t('ep.rl.removed'));
      } catch (e) { st.ask = false; say(t('ep.failed', { msg: e.message }), true); } finally { st.busy = false; }
    }

    return { t, st, listShown, tplShown, pathOf, backName, go, goBack, cancel, openNew, openEdit, removed, openTpl, tplFiles, tplErrors, saveTpl, removeTpl, load, reload, show };
  },
  template: `
  <StateLine v-if="st.loading" loading framed />
  <div v-else-if="st.error" class="ep-err"><p class="err" role="alert">{{ t('ep.loadfail', { msg: st.error }) }}</p><button class="btn sm" type="button" @click="reload">{{ t('ep.reload') }}</button></div>

  <div v-else-if="st.page === 'hub'" class="ep-stack">
    <p class="p ep-lead">{{ t('scv.intro') }}</p>
    <div class="locks">
      <h4>{{ t('cv.title') }}</h4>
      <div class="srow"><b>{{ t('ep.rl.all.conv') }}</b><small>{{ t('ep.rl.count', { n: st.list.length }) }}</small>
        <span class="ep-ctl"><button class="link" type="button" @click="go('list')">{{ t('ep.open') }} ›</button></span></div>
      <div class="srow"><b>{{ t('scv.tpls') }}</b><small>{{ t('scv.tpls.sub', { n: st.templates.length }) }}</small>
        <span class="ep-ctl"><button class="link" type="button" @click="go('templates')">{{ t('ep.open') }} ›</button></span></div>
      <div class="srow"><b>{{ t('ep.rl.new.conv') }}</b><small>{{ t('ep.rl.new.sub') }}</small>
        <span class="ep-ctl"><button class="btn" type="button" @click="openNew">+ {{ t('ep.rl.new.conv') }}</button></span></div>
    </div>
    <FolderSection kind="conventions" @changed="load" />
    <p v-if="st.msg" class="note" :class="{ bad: st.bad }" role="status">{{ st.msg }}</p>
  </div>

  <div v-else-if="st.page === 'list'" class="ep-sub">
    <PageHead :title="t('ep.rl.all.conv')" :hint="t('ep.rl.count', { n: st.list.length }) + (st.dir ? ' · ' + st.dir + '/' : '')" :back="t('cv.title')" @back="goBack" />
    <SearchBar v-model="st.q" :placeholder="t('cv.search')" :add="t('ep.rl.conv.add')" @add="openNew" />
    <div class="ag-list">
      <button v-for="c in listShown" :key="c.id" type="button" class="ag-item ai pi-row" @click="openEdit(c)"><PuzzleIcon kind="conventions" :id="c.id" />
        <span class="ag-nm">{{ c.name }}<span v-for="g in (c.tags || [])" :key="g" class="ag-tag">{{ g }}</span></span>
        <span class="ag-pa">{{ pathOf(c) }}</span>
        <span class="ag-tx">{{ c.description || '–' }}</span>
      </button>
      <StateLine v-if="!listShown.length" :text="st.list.length ? t('cv.none') : t('cv.empty')" />
    </div>
    <p v-if="st.msg" class="note" :class="{ bad: st.bad }" role="status">{{ st.msg }}</p>
  </div>

  <ConventionEditor v-else-if="st.page === 'edit'" :key="st.editKey" :was="st.editId" :back-name="backName" @saved="load" @removed="removed" @close="goBack" />

  <div v-else-if="st.page === 'templates'" class="ep-sub">
    <PageHead :title="t('scv.tpls')" :text="t('scv.tpls.intro')" :hint="t('scv.tpls.sub', { n: st.templates.length })" :back="t('cv.title')" @back="goBack" />
    <SearchBar v-model="st.tq" :placeholder="t('ep.rl.tpl.search')" :add="t('ep.rl.tpl.add')" @add="openTpl(null)" />
    <div class="ag-list">
      <button v-for="x in tplShown" :key="x.id" type="button" class="ag-item" @click="openTpl(x)">
        <span class="ag-nm">{{ x.name }}<span v-if="x.builtIn" class="ag-tag acc">{{ t('scv.tpl.builtIn') }}</span></span>
        <span class="ag-pa">{{ x.file || t('scv.tpl.builtIn') }}</span>
        <span class="ag-tx">{{ x.parts.map(p => p.title).filter(Boolean).join(' · ') || '–' }}</span>
      </button>
      <StateLine v-if="!tplShown.length" :text="t('cv.none')" />
    </div>
    <p v-if="st.msg" class="note" :class="{ bad: st.bad }" role="status">{{ st.msg }}</p>
  </div>

  <div v-else-if="st.page === 'tpl' && st.tpl" class="ep-sub">
    <PageHead :title="st.tpl.name || t('scv.tpl.new')" :hint="t('ep.rl.tpl.conv')" :back="backName" @back="goBack">
      <template #actions><button v-if="st.tplWas" class="btn" type="button" :aria-expanded="String(st.ask)" @click="st.ask = true">{{ t('ds.delete') }}</button></template>
    </PageHead>
    <ConfirmRow v-if="st.ask" :question="t('ep.rl.ask.tpl', { name: st.tpl.name || st.tplWas })" :busy="st.busy" @yes="removeTpl" @no="st.ask = false" />
    <div class="ep-ed">
      <div class="ep-stack" @input="st.tplDirty = true">
        <div class="locks">
          <h4>{{ t('ep.rl.box.tpl') }}</h4>
          <div class="q-row"><label class="q-l" for="scv-tname">{{ t('cv.f.name') }}</label><input id="scv-tname" v-model="st.tpl.name" class="inp" autocomplete="off"></div>
          <div class="q-row"><label class="q-l" for="scv-tdesc">{{ t('cv.f.desc') }}</label><input id="scv-tdesc" v-model="st.tpl.description" class="inp" autocomplete="off"></div>
        </div>
        <div class="locks">
          <h4>{{ t('cv.parts') }} <span>{{ t('scv.tpl.parts.hint') }}</span></h4>
          <div class="q-row cv-parts">
            <div v-for="(p, i) in st.tpl.parts" :key="i" class="cv-part">
              <div class="cv-part-h">
                <input :id="'scv-tpt-' + i" v-model="p.title" class="ag-search" :placeholder="t('cv.part.title')" :aria-label="t('cv.part.title')" autocomplete="off">
                <button type="button" class="link" :aria-label="t('cv.part.drop')" :title="t('cv.part.drop')" @click="st.tpl.parts.splice(i, 1); st.tplDirty = true">✕</button>
              </div>
            </div>
            <button type="button" class="link rl-addrule" @click="st.tpl.parts.push({ title: '', text: '' }); st.tplDirty = true">{{ t('cv.part.add') }}</button>
          </div>
        </div>
      </div>
      <ChangePanel :files="tplFiles" :errors="tplErrors" :input="st.tpl" :dirty="st.tplDirty" :saving="st.saving" only @save="saveTpl(true)" @save-only="saveTpl(false)" @cancel="cancel">
        <p v-if="st.msg" :class="st.bad ? 'err' : 'note'" :role="st.bad ? 'alert' : 'status'">{{ st.msg }}</p>
      </ChangePanel>
    </div>
  </div>`,
};
