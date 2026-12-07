import { reactive, computed, onMounted } from 'vue';
import RuleEditor from './RuleEditor.js';
import { t } from '../core/i18n.js';
import { api } from '../core/api.js';
import { app, openSettings } from '../core/store.js';
import FolderSection from './FolderSection.js';
import PageHead from './PageHead.js';
import SearchBar from './SearchBar.js';
import StateLine from './StateLine.js';
import PuzzleIcon from './PuzzleIcon.js';

/**
 * Einstellungen › Regelwerke: everything that changes a rule set, like Einstellungen › Konventionen.
 * The pages follow the design standard (A „Einstellungsseite“ / „Einstellungs-Unterseite“):
 *   hub        one box „Regelwerke“ (Alle · Vorlagen · Neu), the folder, where the AI systems are set (PFC)
 *   list       every rule set, search with „+“; one opens to edit
 *   edit       a rule set (RuleEditor) — a new one empty, from a template or as a copy
 *   templates  the templates as a list with search and „+“
 *   tpl        one template (RuleEditor without file, systems and links)
 * A sub-page (.ep-sub) brings its own head with „‹ Ziel“; it replaces the page title.
 * Saving commits (or „Nur speichern“), it never pushes. Looking at rule sets is Brain › Regelwerke.
 */
export default {
  components: { PuzzleIcon, FolderSection, RuleEditor, PageHead, SearchBar, StateLine },
  setup() {
    const st = reactive({ loading: true, error: '', page: 'hub', ret: 'hub', list: [], templates: [], dir: '', q: '', tq: '',
      was: '', tpl: null, msg: '', bad: false, n: 0 });
    const say = (m, bad = false) => { st.msg = m; st.bad = bad; };

    async function load() {
      try {
        const [r, tp] = await Promise.all([api.rules(), api.ruleTemplates()]);
        st.list = r.rules; st.dir = r.dir; st.templates = tp.templates; st.error = '';
      } catch (e) { st.error = e.message; } finally { st.loading = false; }
    }
    async function reload() { st.loading = true; await load(); }
    onMounted(async () => {
      await load();
      if (app.settingsRuleNew) { app.settingsRuleNew = false; openNew(); }
      else if (app.settingsRule) { const id = app.settingsRule; app.settingsRule = ''; if (st.list.some(x => x.id === id)) openEdit(id); }
    });

    function go(p) { st.page = p; say(''); }
    // Zurück: a template goes to the templates, an editor to where it was opened from
    function goBack() { go(st.page === 'tpl' ? 'templates' : st.page === 'edit' ? st.ret : 'hub'); st.tpl = null; load(); }
    const backName = computed(() => (st.page === 'tpl' ? t('srl.tpls') : st.page === 'edit' && st.ret === 'list' ? t('ep.rl.all.rules') : t('rl.title')));

    const listShown = computed(() => {
      const q = st.q.trim().toLowerCase();
      return q ? st.list.filter(r => [r.name, r.description, r.when, r.applies.join(' '), (r.tags || []).join(' ')].join(' ').toLowerCase().includes(q)) : st.list;
    });
    const tplShown = computed(() => {
      const q = st.tq.trim().toLowerCase();
      return q ? st.templates.filter(x => [x.name, x.description].join(' ').toLowerCase().includes(q)) : st.templates;
    });
    const ownTpls = computed(() => st.templates.filter(x => !x.builtIn).length);

    // st.n: a new number per opened editor, so it starts fresh
    function openNew() { st.ret = st.page === 'list' ? 'list' : 'hub'; st.was = ''; st.n++; go('edit'); }
    function openEdit(id) { st.ret = 'list'; st.was = id; st.n++; go('edit'); }
    function openTpl(x) { st.tpl = x; st.n++; go('tpl'); }
    async function saved(id) { st.was = id; await load(); }
    async function removed(m) { await load(); go(st.page === 'tpl' ? 'templates' : 'list'); say(m); }

    // the AI systems of a new rule set are set in the PFC (Einstellungen › PFC), not in Skills any more
    function toPfc() { openSettings('agentfiles'); }

    return { t, st, listShown, tplShown, ownTpls, backName, go, goBack, openNew, openEdit, openTpl, saved, removed, load, reload, toPfc };
  },
  template: `
  <StateLine v-if="st.loading" loading framed />
  <div v-else-if="st.error" class="ep-err"><p class="err" role="alert">{{ t('ep.loadfail', { msg: st.error }) }}</p><button class="btn sm" type="button" @click="reload">{{ t('ep.reload') }}</button></div>

  <RuleEditor v-else-if="st.page === 'edit'" :key="'e' + st.n" :was="st.was" :back-name="backName" :from="{ templates: st.templates, rules: st.list }" @saved="saved" @removed="removed" @close="goBack" />
  <RuleEditor v-else-if="st.page === 'tpl'" :key="'t' + st.n" template :was="st.tpl ? st.tpl.id : ''" :start="st.tpl" :back-name="backName" @saved="saved" @removed="removed" @close="goBack" />

  <div v-else-if="st.page === 'hub'" class="ep-stack">
    <p class="p ep-lead">{{ t('srl.intro') }}</p>
    <div class="locks">
      <h4>{{ t('rl.title') }}</h4>
      <div class="srow"><b>{{ t('ep.rl.all.rules') }}</b><small>{{ t('ep.rl.count', { n: st.list.length }) }}</small>
        <span class="ep-ctl"><button class="link" type="button" @click="go('list')">{{ t('ep.open') }} ›</button></span></div>
      <div class="srow"><b>{{ t('srl.tpls') }}</b><small>{{ t('srl.tpls.sub', { n: st.templates.length }) }}</small>
        <span class="ep-ctl"><button class="link" type="button" @click="go('templates')">{{ t('ep.open') }} ›</button></span></div>
      <div class="srow"><b>{{ t('ep.rl.new.rules') }}</b><small>{{ t('ep.rl.new.sub') }}</small>
        <span class="ep-ctl"><button class="btn" type="button" @click="openNew">+ {{ t('ep.rl.new.rules') }}</button></span></div>
    </div>
    <FolderSection kind="rules" @changed="load" />
    <div class="locks">
      <h4>{{ t('sk.page.systems') }}</h4>
      <div class="srow"><b>{{ t('ep.rl.sys.rules') }}</b><small>{{ t('ssk.sys.moved') }}</small>
        <span class="ep-ctl"><button class="link" type="button" @click="toPfc">{{ t('settings.nav.agentfiles') }} ›</button></span></div>
    </div>
    <p v-if="st.msg" class="note" :class="{ bad: st.bad }" role="status">{{ st.msg }}</p>
  </div>

  <div v-else-if="st.page === 'list'" class="ep-sub">
    <PageHead :title="t('ep.rl.all.rules')" :hint="t('ep.rl.count', { n: st.list.length }) + (st.dir ? ' · ' + st.dir + '/' : '')" :back="t('rl.title')" @back="goBack" />
    <SearchBar v-model="st.q" :placeholder="t('rl.search')" :add="t('rl.add')" @add="openNew" />
    <div class="ag-list">
      <button v-for="r in listShown" :key="r.id" type="button" class="ag-item ai pi-row" @click="openEdit(r.id)"><PuzzleIcon kind="rules" :id="r.id" />
        <span class="ag-nm">{{ r.name }}<span v-for="a in r.applies" :key="'a' + a" class="ag-tag">{{ a }}</span><span v-for="g in (r.tags || [])" :key="'g' + g" class="ag-tag">{{ g }}</span></span>
        <span class="ag-pa">{{ (st.dir || 'trinity-brain/rules') + '/' + r.id + '/' }}</span>
        <span class="ag-tx">{{ r.description || '–' }}</span>
      </button>
      <StateLine v-if="!listShown.length" :text="st.list.length ? t('rl.none') : t('rl.empty')" />
    </div>
    <p v-if="st.msg" class="note" :class="{ bad: st.bad }" role="status">{{ st.msg }}</p>
  </div>

  <div v-else-if="st.page === 'templates'" class="ep-sub">
    <PageHead :title="t('srl.tpls')" :text="t('srl.tpls.intro')" :hint="t('srl.tpls.sub', { n: st.templates.length })" :back="t('rl.title')" @back="goBack" />
    <SearchBar v-model="st.tq" :placeholder="t('ep.rl.tpl.search')" :add="t('ep.rl.tpl.add')" @add="openTpl(null)" />
    <div class="ag-list">
      <button v-for="x in tplShown" :key="x.id" type="button" class="ag-item" @click="openTpl(x)">
        <span class="ag-nm">{{ x.name }}<span v-if="x.builtIn" class="ag-tag acc">{{ t('srl.tpl.builtIn') }}</span></span>
        <span class="ag-pa">{{ x.file || t('srl.tpl.builtIn') }}</span>
        <span class="ag-tx">{{ x.description || '–' }}</span>
      </button>
      <StateLine v-if="!tplShown.length" :text="t('rl.none')" />
    </div>
    <p v-if="st.msg" class="note" :class="{ bad: st.bad }" role="status">{{ st.msg }}</p>
  </div>`,
};
