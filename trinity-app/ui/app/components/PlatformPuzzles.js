import { reactive, computed, watch, onMounted } from 'vue';
import { t } from '../core/i18n.js';
import { load, store } from '../core/storage.js';
import { app } from '../core/store.js';
import { loadNavPages } from '../core/navpages.js';
import { loadSeiten } from '../core/pages.js';
import NavOwn from './NavOwn.js';
import { Icon } from './Icon.js';
import PageView from './PageView.js';
import OverviewView from './OverviewView.js';
import AreasView from './AreasView.js';
import RulesView from './RulesView.js';
import ConventionsView from './ConventionsView.js';
import SkillsView from './SkillsView.js';
import AgentsView from './AgentsView.js';
import HooksView from './HooksView.js';
import McpView from './McpView.js';
import ProjectView from './ProjectView.js';
import DocsView from './DocsView.js';
import ModulesView from './ModulesView.js';
import AssetsView from './AssetsView.js';
import SecretsView from './SecretsView.js';
import PromptsView from './PromptsView.js';
import History from './History.js';
import PlatformTasks from './PlatformTasks.js';
import PlatformDocs from './PlatformDocs.js';
import PlatformKnowledgeShare from './PlatformKnowledgeShare.js';
import PlatformPages from './PlatformPages.js';
import PlatformPuzzleList from './PlatformPuzzleList.js';
import PlatformFiles from './PlatformFiles.js';
import PlatformAgentRuns from './PlatformAgentRuns.js';
import PlatformRunners from './PlatformRunners.js';

/**
 * internal › Projekt › Puzzles (T-DX9D, design entwicklung/design/puzzles-reiter.html; decided 11.11. in
 * puzzles-ueberall-gleich): Brain and Memory of the project exactly as in the workbench — the same sidebar (Brain and
 * Memory fold like there, Eigene Seiten below) and the same views. One tab instead of Aufgaben, Doku and Seiten.
 *   own project (local)  the workbench's own views: work as in the workbench
 *   another project      reading only, from the repo copy: Aufgaben (the team board), Dokumentation (PlatformDocs), the pages
 *                        (PlatformPages) and every other Brain and Memory kind (PlatformPuzzleList); Verlauf is not in the copy
 * Memory › Aufgaben is the team board of the internal (PlatformTasks) and Memory › Assets the project's file store
 * (PlatformFiles, Thema D) in both cases — what were the tabs „Aufgaben“ and „Dateien“.
 * start: a nav id to open at, or 'agents:runs' / 'agents:list' for Brain › Agents › Läufe or the list of agents
 * (Projekt › Übersicht; the own project's AgentsView reads app.agentsTab when it opens).
 */
const NAV = {
  brain: ['areas', 'rules', 'conventions', 'skills', 'prompts', 'agents', 'hooks', 'mcp'],
  memory: ['project', 'docs', 'modules', 'tasks', 'assets', 'secrets', 'history'],
};
const OWN = { areas: AreasView, rules: RulesView, conventions: ConventionsView, skills: SkillsView, prompts: PromptsView, agents: AgentsView, hooks: HooksView, mcp: McpView, project: ProjectView, docs: DocsView, modules: ModulesView, assets: AssetsView, secrets: SecretsView, history: History };
const FOREIGN = ['docs', 'tasks', 'areas', 'rules', 'conventions', 'skills', 'prompts', 'agents', 'hooks', 'mcp', 'project', 'modules', 'assets', 'secrets'];
// Brain › Agents of a colleague's project: the tabs of the workbench, each only to read (T-AT7D)
const AG_TABS = { teams: 'ag.tab.workflows', list: 'par.ptab.list', runs: 'par.ptab.runs', formats: 'arl.ui.formats', runners: 'par.ptab.runners', storages: 'arl.ui.sp.tab', pfc: 'ag.tab.pfc' };   // Verlauf is not in the repo copy
const FOLD_KEY = 'trinity-puzzles-fold';

export default {
  name: 'PlatformPuzzles',
  components: { Icon, NavOwn, PageView, OverviewView, PlatformTasks, PlatformDocs, PlatformKnowledgeShare, PlatformPages, PlatformPuzzleList, PlatformFiles, PlatformAgentRuns, PlatformRunners },
  // source: where the content comes from (the read copy: url, branch, commit, at) — shown on top of the sidebar with „Verbindung“
  props: { id: { type: String, required: true }, local: Boolean, name: { type: String, default: '' }, start: { type: String, default: '' }, source: { type: Object, default: null }, open: { type: Number, default: 0 } },
  emits: ['connection'],
  setup(props) {
    // agTab: Brain › Agents of a project of others — its roles (list), its background agents and runs, the Runners (T-AL6J)
    const st = reactive({ cur: props.local ? 'docs' : 'tasks', agTab: 'list' });
    function goTo(v) {
      const [nav, sub] = String(v || '').split(':');
      if (!nav) return;
      st.cur = nav;
      // the list of agents is „agents“ in the workbench's AgentsView and „list“ in the tabs of a project of others
      if (nav === 'agents') { st.agTab = sub && AG_TABS[sub] ? sub : 'list'; if (props.local && sub) app.agentsTab = sub === 'list' ? 'agents' : sub; }
    }
    goTo(props.start);
    const fold = reactive({ brain: false, memory: false, ...(load(FOLD_KEY, {}) || {}) });
    function toggle(g) { fold[g] = !fold[g]; store(FOLD_KEY, { brain: fold.brain, memory: fold.memory }); }
    const can = id => props.local || FOREIGN.includes(id);
    function pick(id) { if (String(id).startsWith('seite:') || String(id).startsWith('page:') || can(id)) st.cur = id; }
    watch(() => props.start, v => goTo(v));
    // the own pages and block pages (in the workbench Home loads them; here the tab does)
    onMounted(() => { if (props.local) { loadNavPages(); loadSeiten(); } });
    const view = computed(() => OWN[st.cur] || null);
    const seite = computed(() => (String(st.cur).startsWith('seite:') ? String(st.cur).slice(6) : ''));
    const blockPage = computed(() => (String(st.cur).startsWith('page:') ? String(st.cur).slice(5) : ''));
    // the time of the last read in words (as Projekt › Repo says it)
    const ago = iso => { const m = Math.round((Date.now() - Date.parse(iso)) / 60000); return !iso || isNaN(m) ? '' : m < 1 ? t('rpx.now') : m < 60 ? t('rpx.min', { n: m }) : m < 1440 ? t('rpx.h', { n: Math.round(m / 60) }) : t('rpx.d', { n: Math.round(m / 1440) }); };
    const repoName = computed(() => { const u = String((props.source && props.source.url) || ''); return u.replace(/\.git$/, '').split('/').filter(Boolean).slice(-1)[0] || props.name; });
    return { st, t, NAV, AG_TABS, fold, toggle, can, pick, view, seite, blockPage, repoName, ago };
  },
  template: `
  <section class="home pzx">
    <aside class="pzx-nav">
      <div v-if="source" class="pzx-repo" data-anleitung="projekt-repo.quelle">
        <b><Icon name="branch" />{{ repoName }}</b>
        <span class="hintline">{{ [source.branch, String(source.commit || '').slice(0, 7), source.at ? ago(source.at) : ''].filter(Boolean).join(' · ') }}</span>
        <a href="#" class="link" @click.prevent="$emit('connection')">{{ t('pfx.src.conn') }}</a>
      </div>
      <div class="home-nav-items">
        <template v-for="(items, g) in NAV" :key="g">
          <button type="button" class="nav-grp" :data-anleitung="'projekt-repo.' + g" :aria-expanded="String(!fold[g])" @click="toggle(g)"><i aria-hidden="true">{{ fold[g] ? '▸' : '▾' }}</i>{{ t('home.nav.' + g) }}</button>
          <template v-if="!fold[g]">
            <a v-for="id in items" :key="id" href="#" class="sub" :class="{ on: st.cur === id, 'pzx-off': !can(id) }" :aria-disabled="String(!can(id))" :title="can(id) ? null : t('pzx.later')" @click.prevent="pick(id)">{{ t('home.nav.' + id) }}<b v-if="id === 'agents' && open && !local" class="nav-count">{{ open }}</b></a>
          </template>
        </template>
        <!-- the own pages: in the own project the workbench's own section (with „+ Neu hinzufügen“) -->
        <NavOwn v-if="local" @pick="pick" />
        <template v-else>
          <div class="nav-line" aria-hidden="true"></div>
          <a href="#" class="sub" :class="{ on: st.cur === 'pages' }" @click.prevent="st.cur = 'pages'">{{ t('nav.page.own') }}</a>
        </template>
      </div>
    </aside>
    <div class="home-main read pzx-main" data-anleitung="projekt-repo.ansicht">
      <PlatformTasks v-if="st.cur === 'tasks'" :id="local ? 'local' : id" :name="name" />
      <PlatformFiles v-else-if="st.cur === 'assets'" :id="local ? 'local' : id" />
      <template v-else-if="local">
        <!-- 1.50: above the own documentation, whether the project shares it as Wissen -->
        <PlatformKnowledgeShare v-if="st.cur === 'docs'" />
        <PageView v-if="seite" :key="seite" :id="seite" @pick="pick" />
        <OverviewView v-else-if="blockPage" :key="blockPage" :nav="blockPage" />
        <component :is="view" v-else-if="view" />
      </template>
      <template v-else>
        <PlatformDocs v-if="st.cur === 'docs'" :id="id" />
        <PlatformPages v-else-if="st.cur === 'pages'" :id="id" />
        <template v-else-if="st.cur === 'agents'">
          <div class="vtabs pzx-agtabs" role="tablist">
            <button v-for="(lbl, tb) in AG_TABS" :key="tb" class="vt" type="button" role="tab" :aria-selected="String(st.agTab === tb)" @click="st.agTab = tb">{{ t(lbl) }} <small v-if="tb === 'runs' && open">{{ t('arl.ui.res.tabOpen', { n: open }) }}</small></button>
          </div>
          <template v-if="st.agTab === 'runs'">
            <PlatformPuzzleList key="bgAgents" :id="id" nav="bgAgents" :title="t('ppl.bgs')" />
            <PlatformAgentRuns class="pzx-next" :id="id" />
          </template>
          <PlatformRunners v-else-if="st.agTab === 'runners'" />
          <PlatformPuzzleList v-else-if="st.agTab === 'teams'" key="agentTeams" :id="id" nav="agentTeams" :title="t('ag.tab.workflows')" />
          <PlatformPuzzleList v-else-if="st.agTab === 'formats'" key="formats" :id="id" nav="formats" :title="t('arl.ui.formats')" />
          <PlatformPuzzleList v-else-if="st.agTab === 'storages'" key="storages" :id="id" nav="storages" :title="t('arl.ui.sp.tab')" />
          <PlatformPuzzleList v-else-if="st.agTab === 'pfc'" key="pfc" :id="id" nav="pfc" :title="t('ag.tab.pfc')" />
          <PlatformPuzzleList v-else key="agents" :id="id" nav="agents" />
        </template>
        <template v-else-if="st.cur === 'secrets'">
          <PlatformPuzzleList key="secrets" :id="id" nav="secrets" />
          <PlatformPuzzleList key="vaults" class="pzx-next" :id="id" nav="vaults" :title="t('sec.vaults')" />
        </template>
        <PlatformPuzzleList v-else-if="can(st.cur)" :key="st.cur" :id="id" :nav="st.cur" />
        <p v-else class="tf-empty framed">{{ t('pzx.later') }}</p>
      </template>
    </div>
  </section>`,
};
