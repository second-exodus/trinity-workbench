import { Icon } from '../components/Icon.js';
import { computed, ref, reactive, onMounted, onBeforeUnmount, watch } from 'vue';
import { foldable } from '../core/fold.js';
import { leaveOk } from '../core/leave.js';
import { t, back } from '../core/i18n.js';
import { app, setup, isSetUp, show, startCoach, setExplainSeen, setTourSeen, resetRun } from '../core/store.js';
import { openPlace } from '../core/areas.js';
import LookSettings from '../components/LookSettings.js';
import SharingSettings from '../components/SharingSettings.js';
import SettingsTasks from '../components/SettingsTasks.js';
import SettingsSkills from '../components/SettingsSkills.js';
import SettingsConventions from '../components/SettingsConventions.js';
import SettingsRules from '../components/SettingsRules.js';
import SettingsAgentFiles from '../components/SettingsAgentFiles.js';
import SettingsHooks from '../components/SettingsHooks.js';
import SettingsKern from '../components/SettingsKern.js';
import PuzzleRules from '../components/PuzzleRules.js';
import SettingsModules from '../components/SettingsModules.js';
import SettingsLanguages from '../components/SettingsLanguages.js';
import SettingsAssets from '../components/SettingsAssets.js';
import SettingsStorage from '../components/SettingsStorage.js';
import SettingsLive from '../components/SettingsLive.js';
import SettingsMcp from '../components/SettingsMcp.js';
import SettingsAgents from '../components/SettingsAgents.js';
import SettingsOverview from '../components/SettingsOverview.js';
import SettingsPages from '../components/SettingsPages.js';
import SettingsAi from '../components/SettingsAi.js';
import SettingsDev from '../components/SettingsDev.js';
import SettingsWindows from '../components/SettingsWindows.js';
import SettingsKeys from '../components/SettingsKeys.js';
import FocusSettings from '../components/FocusSettings.js';
import SettingsStart from '../components/SettingsStart.js';
import SettingsUpdates from '../components/SettingsUpdates.js';

/**
 * Einstellungen: a vertical, grouped list on the left, the chosen area on the right.
 * Opened by the gear in the top bar while one is in the Workbench; trinity-internal and trinity-community have their own
 * (design entwicklung/design/einstellungen-je-bereich.html, core/areas.js). The part's name stands over „Einstellungen“
 * (E1); Aussehen and Sprachen close the first group of every list, here Allgemein (E3); the connections are in
 * the settings of their parts (E2).
 * Every block of an area folds at its heading (core/fold.js); „Alle einklappen / aufklappen“ at the top left does all.
 */

// Line icons for the list (stroke follows the text color).
const GROUPS = [
  { key: 'general', items: [{ id: 'intro' }, { id: 'start' }, { id: 'live' }, { id: 'fokus' }, { id: 'ai', inst: true }, { id: 'keys' }, { id: 'dev' }, { id: 'windows' }, { id: 'look', inst: true }, { id: 'languages', inst: true }] },
  { key: 'project', items: [{ id: 'puzzlerules' }, { id: 'kern' }, { id: 'tasks' }, { id: 'skills' }, { id: 'agents' }, { id: 'agentfiles' }, { id: 'rules' }, { id: 'conventions' }, { id: 'hooks' }, { id: 'mcp' }, { id: 'overview' }, { id: 'pages' }, { id: 'projectdocs' }, { id: 'modules' }, { id: 'assets' }, { id: 'storage' }, { id: 'sharing' }, { id: 'access', soon: true }, { id: 'areas', soon: true }] },
  { key: 'system', items: [{ id: 'updates' }, { id: 'diag', soon: true }] },
];

export default {
  components: { Icon, SettingsUpdates, SettingsStart, SettingsOverview, SettingsPages, SettingsAi, SettingsDev, SettingsWindows, SettingsKeys, FocusSettings, SettingsAgents, SettingsMcp, SettingsLive, LookSettings, SharingSettings, SettingsTasks, SettingsSkills, SettingsConventions, SettingsRules, SettingsAgentFiles, SettingsHooks, SettingsKern, PuzzleRules, SettingsModules, SettingsLanguages, SettingsAssets, SettingsStorage },
  setup() {
    // the Installer (T-IB1K): only what it needs — Trinity's connections, the look, the languages
    const groups = computed(() => GROUPS.map(g => ({ ...g, items: g.items.filter(i => i.inst || app.server?.bench !== 'server') })).filter(g => g.items.length));
    // Aussehen and Sprachen (core/areas.js ALL) stand in Allgemein; trinity-internal and trinity-community show the same pages
    const own = computed(() => groups.value);
    const current = computed(() => groups.value.flatMap(g => g.items).find(i => i.id === app.settingsSection) || groups.value[0].items[0]);
    // an unknown id says so instead of silently showing the first page
    const unknown = computed(() => (app.settingsSection && current.value.id !== app.settingsSection ? app.settingsSection : ''));
    // the old Connectoren (a link or a page kept over a reload): its boxes are with their parts now (core/areas.js)
    watch(() => app.settingsSection, id => { if (id === 'platform' || id === 'connectors') openPlace(id); }, { immediate: true });
    const navOpen = ref(false);
    // unsaved changes ask first (core/leave.js); another page starts without a remembered origin (BackLink)
    async function pick(id) {
      if (id !== app.settingsSection && !(await leaveOk())) return;
      app.settingsSection = id; app.from = null; navOpen.value = false;
    }
    async function toWorkbench() { if (await leaveOk()) show('home'); }
    function startSetup() { setup.step = 0; resetRun(); show('setup'); }
    const locks = computed(() => [
      { id: 'setup', on: isSetUp(), fixed: true, who: 'project' },
      { id: 'explain', on: app.explainSeen, who: 'me', set: setExplainSeen },
      { id: 'tour', on: app.tourAsked, who: 'me', set: setTourSeen },
    ]);
    // the blocks of the area fold (core/fold.js); the button at the top left opens or closes all of them
    const pane = ref(null), fold = reactive({ total: 0, closed: 0 });
    let folder = null;
    onMounted(() => { if (pane.value) folder = foldable(pane.value, () => current.value.id, fold); });
    onBeforeUnmount(() => { if (folder) folder.destroy(); });
    const foldAll = () => { if (folder) folder.all(fold.closed > 0 && fold.closed === fold.total); };
    // Wo finde ich was: every part of Brain and Memory, where it is in the workbench and its folder here (engine/ui.js state.where)
    const WHERE = [['brain', ['rules', 'conventions', 'skills', 'agents', 'hooks', 'mcp']], ['memory', ['project', 'docs', 'modules', 'tasks', 'assets', 'history']]];
    const where = computed(() => WHERE.flatMap(([g, ids]) => ids.map(id => ({ id, name: t('home.nav.' + id), place: t('home.nav.' + g) + ' › ' + t('home.nav.' + id), folder: (app.server?.where || {})[id] }))));
    return { unknown, toWorkbench, app, t, back, GROUPS, groups, own, current, navOpen, pick, isSetUp, show, startCoach, startSetup, locks, pane, fold, foldAll, where };
  },
  template: `
  <section class="settings" :class="{ 'nav-open': navOpen }">
      <nav class="snav" :class="{ open: navOpen }" :aria-label="t('settings.title')">
        <button class="settings-nav-toggle" type="button" :aria-expanded="String(navOpen)" @click="navOpen = !navOpen">
          <span>{{ t('settings.nav.' + current.id) }}</span><i aria-hidden="true">{{ navOpen ? '▲' : '▼' }}</i>
        </button>
        <div class="settings-nav-items" role="tablist" aria-orientation="vertical">
          <div class="snav-scroll">
            <button class="back" type="button" @click="toWorkbench">{{ back() }} {{ app.server?.bench === 'server' ? t('inst.back') : t('settings.back') }}</button>
            <div class="snav-head"><small class="snav-area">{{ app.server?.bench === 'server' ? t('inst.area') : t('parts.workbench') }}</small><div class="snav-title">{{ t('settings.title') }}</div></div>
            <template v-for="g in own" :key="g.key">
              <div class="gh">{{ t('settings.group.' + g.key) }}</div>
              <button v-for="i in g.items" :key="i.id" type="button" role="tab" class="stab" :data-trinity="'settings.' + i.id" :class="{ on: current.id === i.id, soon: i.soon }"
                :aria-selected="String(current.id === i.id)" @click="pick(i.id)">
                <Icon :name="i.id" />
                <span>{{ t('settings.nav.' + i.id) }}</span><small v-if="i.soon">{{ t('settings.soon') }}</small>
              </button>
            </template>
          </div>
        </div>
      </nav>

      <div class="spane-wrap"><div ref="pane" class="spane" role="tabpanel">
        <button v-if="fold.total > 1" class="sfold-all" type="button" data-trinity="settings.foldall" :aria-pressed="String(fold.closed === fold.total)" @click="foldAll"><i aria-hidden="true"></i>{{ fold.closed === fold.total ? t('shk.unfoldAll') : t('shk.foldAll') }}</button>
        <h3 class="spane-h">{{ t('settings.nav.' + current.id) }}</h3>
        <p v-if="unknown" class="err" role="alert">{{ t('ep.unknown', { id: unknown }) }}</p>

        <template v-if="current.id === 'intro'">
          <p class="p ea-lead">{{ t('ea.intro.lead') }}</p>
          <div class="acts">
            <div class="act">
              <b>{{ t('settings.setup.title') }}</b>
              <p class="p">{{ isSetUp() ? t('settings.setup.done') : t('settings.setup.open') }}</p>
              <button class="btn" :class="{ primary: !isSetUp() }" type="button" @click="startSetup">{{ isSetUp() ? t('settings.setup.again') : t('home.pending.resume') }}</button>
            </div>
            <div class="act">
              <b>{{ t('settings.explain.title') }}</b>
              <p class="p">{{ t('settings.explain.text') }}</p>
              <button class="btn" type="button" @click="show('concept')">{{ t('home.pending.explain') }}</button>
            </div>
            <div class="act">
              <b>{{ t('settings.tour.title') }}</b>
              <p class="p">{{ isSetUp() ? t('settings.tour.text') : t('settings.tour.later') }}</p>
              <button class="btn" type="button" :disabled="!isSetUp()" @click="startCoach">{{ t('settings.tour.go') }}</button>
            </div>
          </div>

          <div class="locks where">
            <h4>{{ t('settings.where.title') }}<span>{{ t('settings.where.hint') }}</span></h4>
            <div v-for="r in where" :key="r.id" class="srow"><b>{{ r.name }}</b><small>{{ r.place }}</small><span class="ea-ctl"><code v-if="r.folder">{{ r.folder }}</code><span v-else class="hintline">{{ t('settings.where.git') }}</span></span></div>
          </div>

          <div class="locks">
            <h4>{{ t('settings.locks.title') }}<span>{{ t('ea.locks.hint') }}</span></h4>
            <div v-for="l in locks" :key="l.id" class="srow">
              <b>{{ t('settings.lock.' + l.id) }}<span class="who">{{ t('settings.who.' + l.who) }}</span></b>
              <small>{{ t('ea.lock.' + l.id + '.desc') }}</small>
              <button class="sw" type="button" role="switch" :aria-checked="String(l.on)" :aria-disabled="l.fixed ? 'true' : null"
                :aria-label="t('settings.lock.' + l.id)" @click="l.fixed || l.set(!l.on)"></button>
            </div>
          </div>
        </template>

        <LookSettings v-else-if="current.id === 'look'" full />

        <SharingSettings v-else-if="current.id === 'sharing'" />

        <SettingsTasks v-else-if="current.id === 'tasks'" />

        <SettingsSkills v-else-if="current.id === 'skills'" />

        <SettingsConventions v-else-if="current.id === 'conventions'" />
        <SettingsRules v-else-if="current.id === 'rules'" />
        <SettingsAgentFiles v-else-if="current.id === 'agentfiles'" />

        <SettingsHooks v-else-if="current.id === 'hooks'" />
        <SettingsKern v-else-if="current.id === 'kern'" />
        <PuzzleRules v-else-if="current.id === 'puzzlerules'" />

        <SettingsModules v-else-if="current.id === 'modules'" />

        <SettingsModules v-else-if="current.id === 'projectdocs'" kind="doc" />

        <SettingsLanguages v-else-if="current.id === 'languages'" />
        <SettingsAssets v-else-if="current.id === 'assets'" />
        <SettingsStorage v-else-if="current.id === 'storage'" />
        <SettingsLive v-else-if="current.id === 'live'" />
        <SettingsAgents v-else-if="current.id === 'agents'" />
        <SettingsMcp v-else-if="current.id === 'mcp'" />
        <SettingsOverview v-else-if="current.id === 'overview'" />
        <SettingsPages v-else-if="current.id === 'pages'" />
        <SettingsAi v-else-if="current.id === 'ai'" />
        <SettingsDev v-else-if="current.id === 'dev'" />
        <SettingsWindows v-else-if="current.id === 'windows'" />
        <SettingsKeys v-else-if="current.id === 'keys'" />
        <FocusSettings v-else-if="current.id === 'fokus'" embedded />
        <SettingsStart v-else-if="current.id === 'start'" />
        <SettingsUpdates v-else-if="current.id === 'updates'" />

        <div v-else class="soonbox">
          <b>{{ t('settings.soon.title') }}</b>
          <p class="p">{{ t('settings.soon.' + current.id) }}</p>
        </div>
      </div></div>
  </section>`,
};
