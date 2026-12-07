import { activeMedia } from './core/design-parts.js';
import { ref, computed, onMounted, onBeforeUnmount } from 'vue';
import { t } from './core/i18n.js';
import { motionOn } from './core/look.js';
import { startMascot } from './core/mascot.js';
import { app, setup, FLOW, CONCEPT_SLIDES, show, closeFlow, steps, projectName, startCoach, resetRun, openSettings } from './core/store.js';
import { gear, gearOn } from './core/areas.js';
import Welcome from './screens/Welcome.js';
import Installer from './screens/Installer.js';
import { openFlow } from './core/server-setup.js';
import Home from './screens/Home.js';
import CommunityDialogs from './components/CommunityDialogs.js';
import { community, watchCommunity, openCommunity } from './core/community.js';
import { verlauf, running, refreshVerlauf } from './core/history.js';
import DesignWorkbench from './components/DesignWorkbench.js';
import LookPanel from './components/LookPanel.js';
import BarTools from './components/BarTools.js';
import { updates, loadUpdates } from './core/updates.js';
import Coach from './components/Coach.js';
import TrinityAwake from './components/TrinityAwake.js';
import GitChip from './components/GitChip.js';
import ProjectSwitch from './components/ProjectSwitch.js';
import FlowFooter from './components/FlowFooter.js';
import Splash from './components/Splash.js';
import { Icon } from './components/Icon.js';
import AiChat from './components/AiChat.js';
import ChatWindow from './components/ChatWindow.js';
import StageModal from './components/StageModal.js';
import FocusMini from './components/FocusMini.js';
import FocusModal from './components/FocusModal.js';
import PointOverlay from './components/PointOverlay.js';
import PlatformCall from './components/PlatformCall.js';
import PlatformAfter from './components/PlatformAfter.js';
import PlatformRing from './components/PlatformRing.js';
import NotifyBell from './components/NotifyBell.js';
import AbgleichButton from './components/AbgleichButton.js';
import { chat } from './core/chat.js';
import { platformOn, platform, watchHandIns } from './core/platform.js';
import { s3, steps as s3Steps, doneRun } from './core/setup3.js';
import { useLayer } from './core/layers.js';
import { leaveOk } from './core/leave.js';
import LeaveAsk from './components/LeaveAsk.js';
import WorkroomChip from './components/WorkroomChip.js';
import { lazy, preloadLater } from './core/lazy.js';

// screens that are not the first one load when they are first shown (core/lazy.js)
const Concept = lazy(() => import('./screens/Concept.js'));
const Bridge = lazy(() => import('./screens/Bridge.js'));
const Setup = lazy(() => import('./screens/Setup.js'));
const Settings = lazy(() => import('./screens/Settings.js'));
const LiveScreen = lazy(() => import('./screens/LiveScreen.js'));
const Platform = lazy(() => import('./screens/Platform.js'));
const Community = lazy(() => import('./screens/Community.js'));

export default {
  components: { BarTools, DesignWorkbench, WorkroomChip, Community, CommunityDialogs, LeaveAsk, AiChat, ChatWindow, StageModal, FocusMini, FocusModal, PointOverlay, PlatformCall, PlatformAfter, PlatformRing, AbgleichButton, NotifyBell, Welcome, Concept, Bridge, Setup, Installer, Home, Settings, LiveScreen, Platform, LookPanel, Coach, TrinityAwake, GitChip, ProjectSwitch, FlowFooter, Splash, Icon },
  setup() {
    // a design's logo that is not there (a team design whose images lie in another project): the Trinity sign instead of a broken picture
    const logoBad = ref('');
    const flow = computed(() => FLOW[app.screen] || null);
    // the three parts in the middle of the head: not while explaining or setting up
    // shown in a frame (the tab „Ich“ of trinity-internal in another workbench, T-PW3I): without the parts,
    // so trinity-internal never opens inside trinity-internal
    const framed = (() => { try { return window.top !== window.self; } catch { return true; } })();
    // the Installer (a bench on the server, screens/Installer.js): only its chip, no parts, no Git, no Live
    const inst = computed(() => app.server?.bench === 'server');
    const partsShown = computed(() => !framed && !app.splash && !inst.value && !FLOW[app.screen] && !['loading', 'welcome'].includes(app.screen));
    const stepLabel = computed(() => {
      if (app.screen === 'concept') return t('step.concept', { n: app.conceptIndex + 1, total: CONCEPT_SLIDES });
      if (app.screen === 'setup') {
        if (s3.run.active || s3.run.items.length) return t('step.run');
        return t('step.setup', { n: s3.step + 1, total: s3Steps().length });
      }
      return '';
    });
    let first = true;
    const enterClass = computed(() => {
      void app.screen;
      const cls = !first && motionOn() ? 'enter' : '';
      first = false;
      return cls;
    });

    function jump(to) {
      app.lookOpen = false;
      if (to === 'explain') { show('concept'); app.conceptIndex = 0; }
      else { resetRun(); show('setup'); }
    }
    // the ? in the Installer opens the flow „Server einrichten“ from its start, everywhere else the explanation
    function help() {
      app.lookOpen = false;
      if (inst.value) { show('installer'); openFlow(); return; }
      show('concept');
    }
    // Esc closes the top-most layer first (core/layers.js: the chat overlay, the look panel, the tour question, the
    // coach and every dialog or menu that registers there), then leaves a flow for the workbench.
    // Strg+K opens the KI chat over any page (not during the welcome and the setup flow).
    // the chat window (C5, components/ChatWindow.js): big on the Trinity tab, small on every other page when it is
    // open; not in the flows. While it shows, Strg+K jumps into it instead of opening the overlay
    const chatBig = computed(() => app.screen === 'home' && app.homeTab === 'ai');
    const miniShown = computed(() => !app.splash && !FLOW[app.screen] && !['loading', 'welcome'].includes(app.screen) && (chatBig.value || (chat.mini && !chat.overlay)));
    // a finished setup ends like „Fertig“ (workbench + the question about the tour)
    const closeSetupOrFlow = () => (app.screen === 'setup' && s3.run.done ? doneRun() : closeFlow());
    function onKey(e) {
      if (e.key.toLowerCase() === 'k' && (e.ctrlKey || e.metaKey) && !e.altKey && !app.splash && !FLOW[app.screen]) {
        e.preventDefault();
        if (miniShown.value) { chat.focusMini++; return; }
        chat.overlay = !(chat.overlay || (app.screen === 'home' && app.homeTab === 'ai'));
        return;
      }
      if (e.key !== 'Escape' || app.splash || e.defaultPrevented) return;
      if (app.screen === 'live' || app.screen === 'community') show('home');
      else if (app.screen === 'platform') leaveOk().then(ok => { if (ok) show('home'); });
      else if (app.screen === 'settings' && !s3.run.active) leaveOk().then(ok => { if (ok) closeFlow(); });
      else if (FLOW[app.screen] && !s3.run.active) closeSetupOrFlow();
    }
    useLayer(() => chat.overlay, () => { chat.overlay = false; });
    useLayer(() => app.lookOpen, () => { app.lookOpen = false; });
    useLayer(() => app.coachOn, () => { app.coachOn = false; });
    // ✕ in the bar: the settings ask first when a form there has unsaved changes (core/leave.js)
    const closeBar = () => {
      if (s3.run.active) return undefined;   // while Trinity sets up, ✕ waits like Esc
      return app.screen === 'settings' || app.screen === 'platform' ? leaveOk().then(ok => { if (ok) closeFlow(); }) : closeSetupOrFlow();
    };
    onMounted(() => { document.addEventListener('keydown', onKey); refreshVerlauf(); watchHandIns(); watchCommunity(); preloadLater(); startMascot(); loadUpdates(); });
    onBeforeUnmount(() => document.removeEventListener('keydown', onKey));

    const footer = computed(() => ['concept', 'bridge', 'setup'].includes(app.screen));
    // the Live button: how many sessions run right now; on the Live screen it closes it again
    const liveN = computed(() => running().length);
    const toggleLive = () => { if (app.screen !== 'live' && liveN.value) app.liveTab = 'now'; show(app.screen === 'live' ? 'home' : 'live'); };
    // trinity-community (S4b): a button like trinity-internal once an address is connected, a dot for updates (E4)
    const areaContext = computed(() => {
      if (app.screen === 'platform') return [t('bar.organization'), (platformOn() && platform.organization) || t('cn.cm.off')];
      if (app.screen === 'community') return [t('bar.community'), (community.signedIn && (community.person?.name || community.person?.handle)) || t('cms.signedout')];
      return null;
    });
    const cmDot = computed(() => community.marks.updates.length);
    // „Im Browser öffnen ↗“ in the head: the page the frame shows, in a tab of its own
    const cmBrowser = computed(() => community.url.replace(/\/+$/, '') + (community.path || '/'));
    return { updates, logoBad, cmBrowser, openCommunity,activeMedia, areaContext, gear, gearOn, community, cmDot, inst, s3, closeBar, chat, miniShown, chatBig, app, t, verlauf, liveN, toggleLive, show, flow, stepLabel, enterClass, jump, help, closeFlow, projectName, startCoach, footer, openSettings, partsShown, platformOn, platform };
  },
  template: `
  <div v-if="app.offline" class="notice"><p>{{ t('app.offline') }}</p></div>
  <div v-else class="shell" :class="{ 'with-footer': footer }">
    <header class="bar">
      <div class="bar-left">
        <span v-if="activeMedia.logo && logoBad !== activeMedia.logo" class="brand"><img class="design-logo" :src="activeMedia.logo" alt="Trinity" @error="logoBad = activeMedia.logo"></span><span v-else class="brand"><svg class="brand-a" viewBox="46 27 164 164" aria-hidden="true"><polygon class="left" points="128,44 53,173.9 87.64,153.9 128,84"/><polygon class="base" points="53,173.9 203,173.9 168.36,153.9 87.64,153.9"/><polygon class="right" points="203,173.9 128,44 128,84 168.36,153.9"/></svg><span class="brand-name">Trinity</span></span>
        <button v-if="areaContext && app.screen === 'community' && community.url && !community.signedIn" type="button" class="here area-context" data-coach="here" :title="t('cmw.signinHere')" @click="openCommunity('/anmelden')"><span>{{ areaContext[0] }}</span><b>{{ areaContext[1] }}</b></button>
        <span v-else-if="areaContext" class="here area-context" data-coach="here" :title="areaContext.join(' ')"><span>{{ areaContext[0] }}</span><b>{{ areaContext[1] }}</b></span>
        <span v-else-if="inst" class="here inst-chip"><span class="lbl-long">{{ t('inst.chip') }}</span>&nbsp;<b>{{ (app.bench && app.bench.host) || projectName() }}</b></span>
        <ProjectSwitch v-else />
        <GitChip v-if="!inst" />
      </div>
      <!-- the three parts that make Trinity: this workbench, the company's platform, trinity-community. A part not connected
           is grey and opens itself with „Nicht verbunden“ and its settings on Verbindung (design einstellungen-je-bereich, E5) -->
      <nav v-if="partsShown" class="parts" data-coach="parts" :aria-label="t('parts.aria')">
        <button type="button" :data-label="t('parts.workbench')" :class="{ on: app.screen !== 'platform' && app.screen !== 'community' }" :aria-current="app.screen !== 'platform' && app.screen !== 'community' ? 'page' : null" @click="show('home')">{{ t('parts.workbench') }}</button>
        <i aria-hidden="true">|</i>
        <button v-if="platformOn()" type="button" class="mono" data-label="trinity-internal" :class="{ on: app.screen === 'platform' }" :aria-current="app.screen === 'platform' ? 'page' : null" @click="show('platform')">trinity-internal<i v-if="platform.handIn.length" class="parts-dot" :title="t('ho.dot', { n: platform.handIn.length })"></i></button>
        <button v-else type="button" class="mono" data-label="trinity-internal" :class="{ on: app.screen === 'platform' }" :aria-current="app.screen === 'platform' ? 'page' : null" :title="t('parts.platform.off')" @click="show('platform')">trinity-internal<i class="parts-dot disconnected" aria-hidden="true"></i></button>
        <i aria-hidden="true">|</i>
        <button v-if="community.url" type="button" class="mono" data-label="trinity-community" :class="{ on: app.screen === 'community' }" :aria-current="app.screen === 'community' ? 'page' : null" @click="show('community')">trinity-community<i v-if="cmDot" class="parts-dot" :title="t(cmDot === 1 ? 'cmw.dot.one' : 'cmw.dot.n', { n: cmDot })"></i><span v-if="community.notes" class="pst-count parts-n" :title="t('cmw.notes', { n: community.notes })">{{ community.notes > 99 ? '99+' : community.notes }}</span></button>
        <button v-else type="button" class="mono off" data-label="trinity-community" :class="{ on: app.screen === 'community' }" :title="t('parts.community.off')" @click="show('community')">trinity-community</button>
      </nav>
      <div class="tools" data-coach="tools">
        <span v-if="flow && flow !== 'bench'" class="flowchips">
          <button type="button" :aria-current="flow === 'explain' ? 'step' : null" @click="jump('explain')"><span class="n">1</span> {{ t('flow.explain') }}</button>
          <button type="button" :aria-current="flow === 'setup' ? 'step' : null" @click="jump('setup')"><span class="n">2</span> {{ t('flow.setup') }}</button>
        </span>
        <span class="step-label">{{ stepLabel }}</span>
        <!-- Live first, at the left end of the right-hand group (the person, 2026-12-03) -->
        <button v-if="verlauf.on && !flow && app.screen !== 'loading' && !inst" class="live-btn" data-coach="live" :class="{ on: app.screen === 'live', busy: liveN }" type="button" :title="liveN ? t('bar.live.busy', { n: liveN }) : t('bar.live')" @click="toggleLive"><i aria-hidden="true"></i>{{ t('bar.live.label') }}<b v-if="liveN">{{ liveN }}</b></button>
        <WorkroomChip v-if="!flow && app.screen !== 'loading' && !inst" />
        <!-- Mitteilungen (1.60): the bell, everywhere in the workbench (not in the flows, not in a frame) -->
        <AbgleichButton v-if="partsShown && !inst" />
        <NotifyBell v-if="partsShown" />
        <a v-if="app.screen === 'community' && community.url && !community.settings" class="bar-browser" :href="cmBrowser" target="_blank" rel="noopener" :title="t('cmw.browser')" :aria-label="t('cmw.browser')"><span class="bar-browser-t">{{ t('cmw.browser') }} </span>↗</a>
        <span class="abl-help">
          <span ref="helpBtn" class="btm-wrap"><BarTools @explain="help" /></span>
        </span>
        <button class="icon-btn" data-coach="settings" :class="{ on: gearOn() }" type="button" :aria-label="t('bar.settings')" :title="t('bar.settings')" @click="gear"><Icon name="gear" /><i v-if="updates.newer && updates.canUpdate" class="gear-dot" aria-hidden="true"></i></button>
        <button v-if="flow || app.screen === 'settings' || app.screen === 'live' || app.screen === 'platform' || app.screen === 'community'" class="icon-btn" type="button" :disabled="s3.run.active" :aria-label="t('flow.close')" :title="s3.run.active ? t('abl.run.locked') : t('flow.close')" @click="closeBar"><Icon name="close" /></button>
      </div>
    </header>

    <main class="main" :class="{ 'design-home': app.screen === 'home' }">
      <video v-if="activeMedia.video && app.screen === 'home'" class="design-workbench-video" :src="activeMedia.video" autoplay muted loop playsinline aria-hidden="true"></video>
      <div v-if="app.screen === 'loading'" class="notice">{{ t('app.loading') }}</div>
      <Welcome v-else-if="app.screen === 'welcome'" />
      <Concept v-else-if="app.screen === 'concept'" :class="enterClass" />
      <Bridge v-else-if="app.screen === 'bridge'" :class="enterClass" />
      <Setup v-else-if="app.screen === 'setup'" :class="enterClass" />
      <Installer v-else-if="app.screen === 'installer'" :class="enterClass" />
      <Home v-else-if="app.screen === 'home'" :class="enterClass" />
      <Settings v-else-if="app.screen === 'settings'" :class="enterClass" />
      <LiveScreen v-else-if="app.screen === 'live'" :class="enterClass" />
      <Platform v-else-if="app.screen === 'platform'" :class="enterClass" />
      <Community v-else-if="app.screen === 'community'" :class="enterClass" />
    </main>
    <FlowFooter v-if="footer" />

    <TrinityAwake v-if="app.awake" />
    <Coach v-if="app.coachOn" />
    <Splash v-if="app.splash" />
    <ChatWindow v-if="miniShown" :big="chatBig" />
    <StageModal />
    <FocusMini />
    <FocusModal />
    <PointOverlay />
    <PlatformCall />
    <PlatformAfter />
    <PlatformRing />
    <LeaveAsk />
    <CommunityDialogs />
    <template v-if="chat.overlay">
      <div class="scrim look-scrim" @click="chat.overlay = false"></div>
      <div class="aic-panel" role="dialog" aria-modal="true" :aria-label="t('aic.title')"><AiChat overlay /></div>
    </template>
    <template v-if="app.lookOpen">
      <div class="scrim look-scrim" @click="app.lookOpen = false"></div>
      <LookPanel />
    </template>
    <DesignWorkbench />
  </div>`,
};
