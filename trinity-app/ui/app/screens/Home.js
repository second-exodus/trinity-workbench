import { Icon } from '../components/Icon.js';
import { ref, reactive, computed, onMounted, onBeforeUnmount, watch } from 'vue';
import { t } from '../core/i18n.js';
import { app, setup, isSetUp, show, startCoach, projectName, areaView, loadCatalogue } from '../core/store.js';
import { team, loadHistory, hasNews } from '../core/team.js';
import { room, setNav } from '../core/room.js';
import OverviewView from '../components/OverviewView.js';
import FocusNav from '../components/FocusNav.js';
import { lazy } from '../core/lazy.js';
import NewsModal from '../components/NewsModal.js';
import BlockWriteAsk from '../components/BlockWriteAsk.js';
import NavOwn from '../components/NavOwn.js';
import { load, store } from '../core/storage.js';
import { navPages, loadNavPages } from '../core/navpages.js';
import { seiten, idOfTab, findSeite } from '../core/pages.js';
import PageView from '../components/PageView.js';
import { onLive } from '../core/live.js';
import { useAgentResults, useNeeds, openText } from '../core/agent-runs.js';
import { frame } from '../core/frame.js';
import { look } from '../core/look.js';
import { useLayer } from '../core/layers.js';
import { leaveOk } from '../core/leave.js';

// the tabs load when they are first opened (core/lazy.js); the Übersicht and own pages come at once
const History = lazy(() => import('../components/History.js'));
const TasksView = lazy(() => import('../components/TasksView.js'));
const SkillsView = lazy(() => import('../components/SkillsView.js'));
const PromptsView = lazy(() => import('../components/PromptsView.js'));
const AgentsView = lazy(() => import('../components/AgentsView.js'));
const ProjectView = lazy(() => import('../components/ProjectView.js'));
const RulesView = lazy(() => import('../components/RulesView.js'));
const AreaRegistry = lazy(() => import('../components/AreaRegistry.js'));
const ConventionsView = lazy(() => import('../components/ConventionsView.js'));
const HooksView = lazy(() => import('../components/HooksView.js'));
const AreasView = lazy(() => import('../components/AreasView.js'));
const ModulesView = lazy(() => import('../components/ModulesView.js'));
const DocsView = lazy(() => import('../components/DocsView.js'));
const FocusView = lazy(() => import('../components/FocusView.js'));
const McpView = lazy(() => import('../components/McpView.js'));
const AssetsView = lazy(() => import('../components/AssetsView.js'));
const SecretsView = lazy(() => import('../components/SecretsView.js'));
const AbgleichView = lazy(() => import('../components/AbgleichView.js'));   // opened by the icon in the header, no entry here

// The sidebar: Übersicht, then Brain (what is shared) and Memory (what comes about here).
// Brain and Memory fold away; open by default, remembered per person. Below them the own pages (core/navpages.js).
const NAV = {
  brain: ['areas', 'rules', 'conventions', 'skills', 'prompts', 'agents', 'hooks', 'mcp'],
  memory: ['project', 'docs', 'modules', 'tasks', 'assets', 'secrets', 'history'],
};
const BUILT = ['abgleich', 'areas', 'overview', 'ai', 'fokus', 'assets', 'secrets', 'mcp', 'rules', 'conventions', 'hooks', 'modules', 'tasks', 'skills', 'prompts', 'agents', 'project', 'docs', 'history'];
const FOLD_KEY = 'trinity-nav-fold';
// The page frame of every tab (design standard B, core/frame.js): read = reading column (max 980px), full = the whole width.
// Both have the same padding, so pages of the same kind end at the same right edge. A sub-page may ask for the other frame.
const FRAME = { project: 'read', history: 'read', skills: 'read', prompts: 'read', rules: 'read', conventions: 'read', hooks: 'read', mcp: 'read', agents: 'read', modules: 'read', docs: 'read', tasks: 'full', assets: 'full', secrets: 'read', overview: 'full', fokus: 'full', ai: 'full', abgleich: 'full' };

/** Workbench home: the sidebar (Übersicht, Brain, Memory) and the tab it opens. */
export default {
  directives: { focus: { mounted: el => { el.focus(); } } },
  components: { AbgleichView, AreaRegistry, Icon, PageView, NavOwn, BlockWriteAsk, NewsModal, AssetsView, SecretsView, McpView, History, TasksView, SkillsView, PromptsView, OverviewView, AgentsView, ProjectView, RulesView, ConventionsView, HooksView, AreasView, ModulesView, DocsView, FocusNav, FocusView },
  setup() {
    const copied = ref('');
    // another tab ends a Registry/Graph screen of an area (components/AreaRegistry.js)
    watch(() => app.homeTab, () => { app.areaScreen = null; });
    const fold = reactive({ brain: false, memory: false, ...(load(FOLD_KEY, {}) || {}) });
    function toggle(g) { fold[g] = !fold[g]; store(FOLD_KEY, { brain: fold.brain, memory: fold.memory }); }
    // The saved assistant by name — only where the person has to open that very program.
    const asstId = computed(() => app.server?.config?.aiAssistant || 'generic');
    const assistant = computed(() => t('asst.' + asstId.value));
    const areaNames = computed(() => {
      const ids = app.server?.areas || [];
      const byId = Object.fromEntries(setup.catalog.list.map(d => [d.id, areaView(d).name]));
      // Until the catalogue is loaded, "testing/core" reads as "Core".
      const names = ids.map(id => byId[id] || areaView({ id, displayName: id.split('/').pop() }).name);
      return names.length > 2 ? t('home.areas.more', { names: names.slice(0, 2).join(', '), n: names.length - 2 }) : (names.join(', ') || '–');
    });
    async function copy() {
      try { await navigator.clipboard.writeText('start'); copied.value = t('copy.ok'); }
      catch { copied.value = t('copy.fail'); }
    }
    // the tab of an own page: page:<scope>:<id>
    const ownPage = computed(() => (app.homeTab.startsWith('page:') ? app.homeTab.slice(5) : ''));
    // the tab of a text page: seite:<where>:<path> (T-DX9D, components/PageView.js)
    const seiteId = computed(() => idOfTab(app.homeTab));
    const tabName = computed(() => {
      if (seiteId.value) return (findSeite(seiteId.value) || { s: {} }).s.title || '';
      if (!ownPage.value) return t('home.nav.' + app.homeTab);
      const [scope, id] = ownPage.value.split(':');
      return ((navPages[scope] || []).find(p => p.id === id) || {}).name || '';
    });
    onLive(() => loadNavPages());
    onMounted(() => {
      loadNavPages();
      if (isSetUp() && app.server.areas?.length && setup.catalog.status === 'idle') loadCatalogue();
      if (!team.history) loadHistory();
    });
    function startSetup() {
      setup.step = 0;
      setup.run = { active: false, items: [], error: null, done: false };
      show('setup');
    }
    const navOpen = ref(false);
    const agentResults = useAgentResults();   // the number at Brain › Agents (Ergebnisse von Agents)
    const needs = useNeeds();                 // T-QBSY: the number at Trinity („Braucht dich“)
    const moreOpen = ref(false), moreMenu = ref(null), moreButton = ref(null);
    const desktop = matchMedia('(min-width: 761px)'), roomy = matchMedia('(min-width: 1200px)');
    const desktopNav = ref(desktop.matches), roomyNav = ref(roomy.matches);
    const resizeNav = () => { desktopNav.value = desktop.matches; roomyNav.value = roomy.matches; };
    onMounted(() => { desktop.addEventListener('change', resizeNav); roomy.addEventListener('change', resizeNav); });
    onBeforeUnmount(() => { desktop.removeEventListener('change', resizeNav); roomy.removeEventListener('change', resizeNav); });
    const topNav = computed(() => false);   // Leiste „Oben“ entfernt (20.11.); Teleports und .nav-top-* bleiben vorerst ohne Wirkung
    const closeMore = () => { moreOpen.value = false; };
    watch([topNav, roomyNav], closeMore);
    useLayer(moreOpen, closeMore, { el: moreMenu, keep: [moreButton], outside: true });
    const tailTabs = ['tasks', 'assets', 'history'];
    const overflow = id => topNav.value && (!roomyNav.value || tailTabs.includes(id));

    // a page with unsaved changes asks first (core/leave.js); a new page starts without a remembered origin (BackLink)
    async function pick(id) {
      if (id !== app.homeTab && !(await leaveOk())) return;
      app.homeTab = id; app.from = null; navOpen.value = false; closeMore();
    }
    const frameOf = computed(() => frame.wish || (ownPage.value ? 'full' : FRAME[app.homeTab] || 'read'));
    // the overview from the moment the setup started (it may still miss areas)
    const hasOverview = computed(() => isSetUp() || !!app.server?.progress?.started);
    // "Seite öffnen" in the welcome: the block's Detail-Seite in the Übersicht
    function openBlock(id) { app.overviewOpen = id; app.homeTab = 'overview'; }
    return { topNav, tailTabs, moreOpen, moreMenu, moreButton, overflow, seiteId, seiten, frameOf, room, setNav, tabName, ownPage, navPages, openBlock, app, t, NAV, BUILT, fold, toggle, navOpen, pick, isSetUp, hasOverview, show, startCoach, projectName, assistant, areaNames, copied, copy, startSetup, hasNews, agentResults, needs, openText };
  },
  template: `
  <section class="home workbench-home" :class="{ 'nav-open': navOpen }">
    <aside data-coach="nav" :class="{ open: navOpen }">
      <button class="mobile-nav-toggle" type="button" :aria-expanded="String(navOpen)" @click="navOpen = !navOpen">
        <span>{{ tabName }}</span><i aria-hidden="true">{{ navOpen ? '▲' : '▼' }}</i>
      </button>
      <div class="home-nav-items">
        <a href="#" data-trinity="nav.overview" :class="{ on: app.homeTab === 'overview' }" :title="t('home.nav.overview')" @click.prevent="pick('overview')"><Icon class="design-nav-icon" name="nav-overview" /><span class="design-nav-label">{{ t('home.nav.overview') }}</span></a>
        <a href="#" data-trinity="nav.ai" :class="{ on: app.homeTab === 'ai' }" :title="t('home.nav.ai')" @click.prevent="pick('ai')"><Icon class="design-nav-icon" name="nav-ai" /><span class="design-nav-label">{{ t('home.nav.ai') }}</span><b v-if="needs.count" class="nav-count" :aria-label="t('aic.needs.count', { n: needs.count })">{{ needs.count }}</b></a>
        <template v-for="(items, g) in NAV" :key="g">
          <Teleport defer to="#workbench-nav-memory" :disabled="g !== 'memory' || !overflow(g)">
          <button type="button" class="nav-grp" :data-trinity="'nav.' + g" :aria-expanded="String(!fold[g])" :title="t('home.nav.' + g)" @click="toggle(g)"><i aria-hidden="true">{{ fold[g] ? '▸' : '▾' }}</i><span class="design-nav-label">{{ t('home.nav.' + g) }}</span></button>
          </Teleport>
          <template v-if="!fold[g]">
            <Teleport v-for="id in items" :key="id" defer :to="tailTabs.includes(id) ? '#workbench-nav-tail' : '#workbench-nav-memory'" :disabled="g !== 'memory' || !overflow(id)">
            <a href="#" class="sub" :data-trinity="'nav.' + id" :class="{ on: app.homeTab === id }" :title="t('home.nav.' + id)" @click.prevent="pick(id)"><Icon class="design-nav-icon" :name="'nav-' + id" /><span class="design-nav-label">{{ t('home.nav.' + id) }}</span><i v-if="id === 'history' && hasNews() && app.homeTab !== 'history'" class="news-dot" :aria-label="t('home.nav.history.new')"></i><b v-if="id === 'agents' && agentResults.open" class="nav-count" :aria-label="openText(agentResults.open)">{{ agentResults.open }}</b></a>
            </Teleport>
          </template>
        </template>
        <!-- Eigene Seiten below Memory: line, the word, own folders and pages, "+ Neu hinzufügen" (components/NavOwn.js); Brain and Memory stay as they are -->
        <Teleport defer to="#workbench-nav-extra" :disabled="!topNav"><NavOwn @pick="pick" /></Teleport>
        <!-- on a phone Fokus is one more entry of the list (the block below is hidden there, app.css) -->
        <Teleport defer to="#workbench-nav-extra" :disabled="!topNav">
        <a href="#" class="nav-fokus" data-trinity="nav.fokus" :class="{ on: app.homeTab === 'fokus' }" :title="t('fk.title')" @click.prevent="pick('fokus')"><Icon class="design-nav-icon" name="nav-fokus" /><span class="design-nav-label">{{ t('fk.title') }}</span></a>
        </Teleport>
      </div>
      <!-- Fokus at the bottom of the navigation, it stays there (components/FocusNav.js) -->
      <FocusNav />
      <button v-if="topNav" ref="moreButton" type="button" class="btn nav-top-more" aria-controls="workbench-nav-more" :aria-expanded="String(moreOpen)" @click="moreOpen = !moreOpen">{{ t('fk.view.more') }} <span aria-hidden="true">▾</span></button>
      <div v-show="topNav && moreOpen" id="workbench-nav-more" ref="moreMenu" class="nav-top-pop">
        <div id="workbench-nav-memory"></div>
        <div id="workbench-nav-tail"></div>
        <div id="workbench-nav-extra"></div>
      </div>
      <!-- Menü einklappen: the last row of the column, the same row as „Chats einklappen“ in the chat column (app.css .fold-row) -->
      <button class="fold-row nav-fold" type="button" data-trinity="nav.fold" :aria-expanded="String(!room.nav)" :title="t(room.nav ? 'room.nav.off' : 'room.nav.on')" :aria-label="t(room.nav ? 'room.nav.off' : 'room.nav.on')" @click="setNav(!room.nav)"><Icon name="fold" /><span>{{ t('room.nav.on') }}</span></button>
    </aside>
    <div v-if="seiteId" class="home-main read"><PageView :key="seiteId" :id="seiteId" @pick="pick" /></div>
    <div v-else-if="ownPage" class="home-main" :class="frameOf"><OverviewView :key="ownPage + ':' + navPages.rev" :nav="ownPage" /></div>
    <div v-else-if="!BUILT.includes(app.homeTab)" class="home-main read">
      <div class="home-soon">
        <div class="eyebrow">{{ t('home.nav.' + (NAV.brain.includes(app.homeTab) ? 'brain' : 'memory')) }}</div>
        <h3 class="h">{{ t('home.nav.' + app.homeTab) }}</h3>
        <p class="p">{{ t('home.soon.' + app.homeTab) }}</p>
      </div>
    </div>
    <!-- the Trinity tab: the chat window (App.js, ChatWindow.js) grows into this place and covers it -->
    <div v-else-if="app.homeTab === 'ai'" class="home-main aic-host"></div>
    <div v-else-if="app.homeTab === 'abgleich'" class="home-main" :class="frameOf"><AbgleichView /></div>
    <div v-else-if="app.homeTab === 'history'" class="home-main" :class="frameOf"><History /></div>
    <div v-else-if="app.homeTab === 'fokus'" class="home-main fk-host" :class="frameOf"><FocusView /></div>
    <div v-else-if="app.homeTab === 'tasks'" class="home-main" :class="frameOf"><TasksView /></div>
    <!-- Registry je Bereich (components/AreaRegistry.js): „Registry ›“ / „Graph ›“ above a Brain list open a screen of its own -->
    <div v-else-if="app.areaScreen && app.areaScreen.tab === app.homeTab" class="home-main" :class="frameOf"><AreaRegistry :key="app.areaScreen.area + app.areaScreen.mode + (app.areaScreen.focus || '')" :area="app.areaScreen.area" :mode="app.areaScreen.mode" :focus="app.areaScreen.focus || ''" /></div>
    <div v-else-if="app.homeTab === 'skills'" class="home-main sk-host" :class="frameOf"><SkillsView /></div>
    <div v-else-if="app.homeTab === 'prompts'" class="home-main sk-host" :class="frameOf"><PromptsView /></div>
    <div v-else-if="app.homeTab === 'agents'" class="home-main" :class="frameOf"><AgentsView /></div>
    <div v-else-if="app.homeTab === 'project'" class="home-main" :class="frameOf"><ProjectView /></div>
    <div v-else-if="app.homeTab === 'docs'" class="home-main" :class="frameOf"><DocsView /></div>
    <div v-else-if="app.homeTab === 'rules'" class="home-main" :class="frameOf"><RulesView /></div>
    <div v-else-if="app.homeTab === 'conventions'" class="home-main" :class="frameOf"><ConventionsView /></div>
    <div v-else-if="app.homeTab === 'hooks'" class="home-main" :class="frameOf"><HooksView /></div>
    <div v-else-if="app.homeTab === 'areas'" class="home-main" :class="frameOf"><AreasView /></div>
    <div v-else-if="app.homeTab === 'mcp'" class="home-main" :class="frameOf"><McpView /></div>
    <div v-else-if="app.homeTab === 'assets'" class="home-main" :class="frameOf"><AssetsView /></div>
    <div v-else-if="app.homeTab === 'secrets'" class="home-main" :class="frameOf"><SecretsView /></div>
    <div v-else-if="app.homeTab === 'modules'" class="home-main" :class="frameOf"><ModulesView /></div>
    <!-- The overview shows as soon as the setup has started; until it is complete, the setup note sits on top. -->
    <div v-else class="home-main" :class="{ [frameOf]: hasOverview }">
      <template v-if="!hasOverview">
        <div style="display:grid; gap:4px">
          <div class="eyebrow">{{ t('home.pending.eyebrow') }}</div>
          <h3 class="h">{{ projectName() }}</h3>
        </div>
        <div class="next">
          <p class="p">{{ t('home.pending.text') }}</p>
          <div class="row">
            <button class="btn primary" type="button" @click="startSetup">{{ app.setupStarted ? t('home.pending.resume') : t('home.pending.start') }}</button>
            <button class="link" type="button" @click="show('concept')">{{ t('home.pending.explain') }}</button>
          </div>
        </div>
      </template>
      <template v-else>
        <div v-if="!isSetUp() && app.server.bench !== 'server'" class="mig home-setupnote">
          <span>{{ t('home.setup.open', { done: app.server.progress.doneCount, total: app.server.progress.total }) + (app.server.progress.failed && app.server.progress.failed.length ? ' ' + t('home.setup.failed', { step: app.server.progress.failed[0].label }) : '') }}</span>
          <button class="btn" type="button" @click="startSetup">{{ t('home.pending.resume') }}</button>
        </div>
        <OverviewView />
      </template>
    </div>
    <NewsModal v-if="isSetUp() && !app.splash" @open="openBlock" />
    <!-- a block asks to change a file: confirm or not (core/blockframe.js) -->
    <BlockWriteAsk />
  </section>`,
};
