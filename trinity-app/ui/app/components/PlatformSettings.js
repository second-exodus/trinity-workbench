import { Icon } from './Icon.js';
import PageHead from './PageHead.js';
import { computed, onBeforeUnmount, ref } from 'vue';
import { t, back } from '../core/i18n.js';
import { platform, platformOn, myFace, inBrowser } from '../core/platform.js';
import { show } from '../core/store.js';
import { ALL } from '../core/areas.js';
import { leaveOk } from '../core/leave.js';
import PlatformStart from './PlatformStart.js';
import SettingsNotify from './SettingsNotify.js';
import SettingsPlatformCalendar from './SettingsPlatformCalendar.js';
import SettingsTeamPool from './SettingsTeamPool.js';
import SettingsPlatformSetup from './SettingsPlatformSetup.js';
import SettingsMail from './SettingsMail.js';
import SettingsPlatformMeet from './SettingsPlatformMeet.js';
import SettingsPlatformInvite from './SettingsPlatformInvite.js';
import SettingsPlatformPeople from './SettingsPlatformPeople.js';
import SettingsPlatformLog from './SettingsPlatformLog.js';
import SettingsPlatformUse from './SettingsPlatformUse.js';
import SettingsPlatformPrivacy from './SettingsPlatformPrivacy.js';
import SettingsPlatformMyData from './SettingsPlatformMyData.js';
import SettingsPlatformProfile from './SettingsPlatformProfile.js';
import TrinityRules from './TrinityRules.js';
import ConnectionInternal from './ConnectionInternal.js';
import SettingsAllPage from './SettingsAllPage.js';
import SettingsServerSetup from './SettingsServerSetup.js';
import { openCount, loadServerSetup } from '../core/server-setup.js';


/**
 * The settings of trinity-internal, a screen of the platform of its own. The gear in the bar opens it while the platform
 * is open (core/areas.js). Same layout as the workbench's settings (.settings, .snav, .stab, .spane), with the part's name
 * over „Einstellungen“ (design einstellungen-je-bereich, E1). Neuigkeiten is what the tab „Start“ was: review, what
 * concerns this project, the news. Verbindung is the box that was under Workbench › Connectoren (E2); without a server
 * (not connected, or the preview with example data) it is the only entry (E5). Aussehen and Sprachen close „Nur für
 * dich“, the same pages as in the Workbench (E3). The group for admins only shows for admins, and the server
 * refuses everyone else anyway.
 */
const withAll = groups => groups.map((g, n) => (n === 0 ? { ...g, items: [...g.items, ...ALL] } : g));

export default {
  props: { place: { type: String, default: '' } },
  components: { Icon, PageHead, ConnectionInternal, SettingsAllPage, SettingsServerSetup, PlatformStart, SettingsNotify, SettingsPlatformCalendar, SettingsTeamPool, SettingsPlatformSetup, SettingsMail, SettingsPlatformMeet, SettingsPlatformInvite, SettingsPlatformPeople, SettingsPlatformLog, SettingsPlatformUse, SettingsPlatformPrivacy, SettingsPlatformMyData, SettingsPlatformProfile, TrinityRules },
  setup() {
    const signedIn = computed(() => platform.auth === 'open' || !!platform.me);
    const admin = computed(() => platform.auth === 'open' || !!(platform.me && platform.me.role === 'admin'));
    const label = {
      profile: () => t('mpf.h'), news: () => t('pfn.work'), notify: () => t('rd.n.h'), calendar: () => t('plat.busy.h'), pool: () => t('tp.title'),
      server: () => t('sv.nav'), setup: () => t('cn.setup'), mail: () => t('rd.mail.h'), meet: () => t('plat.busy.admin.h') + ' · ' + t('plat.media.h'),
      invite: () => t('pfset.invite'), people: () => t('pfset.people'), log: () => t('pfset.log'), use: () => t('pfset.use'), privacy: () => t('pfset.privacy'), mydata: () => t('pfset.mydata'), trinity: () => t('trr.nav'),
      connection: () => t('cn.connection'), look: () => t('settings.nav.look'), languages: () => t('settings.nav.languages'),
    };
    // A preview that supplies its own profile can open it directly from the rail.
    // Aussehen and Sprachen (core/areas.js ALL) at the end of „Nur für dich“, no group of their own
    const groups = computed(() => withAll(!platform.url ? [{ key: 'me', name: t('settings.who.me'), items: [...(platform.preview && myFace() && platform.settings === 'profile' ? ['profile'] : []), 'connection'] }] : [
      { key: 'me', name: t('settings.who.me'), items: [...(platform.me ? ['profile'] : []), 'news', ...(signedIn.value ? ['notify'] : []), ...(platform.me ? ['calendar'] : []), ...(signedIn.value ? ['pool'] : []), ...(platform.me ? ['mydata'] : []), ...(inBrowser() ? [] : ['connection'])] },
      ...(admin.value ? [{ key: 'admin', name: t('cn.role.admin'), items: ['server', 'setup', 'trinity', 'mail', 'meet', ...((platform.ways && platform.ways.length ? platform.ways : [platform.auth]).some(w => w === 'invite' || w === 'mail') ? ['invite'] : []), ...(platform.auth === 'open' ? [] : ['people']), 'log', 'use', 'privacy'] }] : []),
    ]));
    const all = computed(() => groups.value.flatMap(g => g.items));
    const current = computed(() => (all.value.includes(platform.settings) ? platform.settings : platform.url ? 'news' : 'connection'));
    const isAll = id => ALL.includes(id);
    const navOpen = ref(false);
    async function pick(id) { if (id === current.value || await leaveOk()) { platform.settings = id; navOpen.value = false; } }
    // Zurück: to trinity-internal; not connected there is nothing behind the settings, so back to the Workbench
    const on = computed(() => platformOn());
    async function close() { if (!(await leaveOk())) return; if (on.value) platform.settings = ''; else show('home'); }
    onBeforeUnmount(() => { platform.settings = ''; });
    // 1.64: the number at „Server einrichten“ (what is missing or needs a look), for admins
    if (admin.value && platform.url) loadServerSetup();
    return { t, back, platform, admin, label, groups, current, navOpen, pick, close, ALL, isAll, on, openCount };
  },
  template: `
  <section class="settings" :class="{ 'nav-open': navOpen }">
    <nav class="snav" :class="{ open: navOpen }" :aria-label="t('settings.title')">
      <button type="button" class="settings-nav-toggle" :aria-expanded="String(navOpen)" @click="navOpen = !navOpen"><span>{{ label[current]() }}</span><i aria-hidden="true">{{ navOpen ? '▲' : '▼' }}</i></button>
      <div class="settings-nav-items" role="tablist" aria-orientation="vertical">
        <div class="snav-scroll">
          <button class="back" type="button" @click="close">{{ back() }} {{ on ? t('settings.back.area', { area: 'trinity-internal' }) : t('settings.back') }}</button>
          <div class="snav-head"><small class="snav-area mono">trinity-internal</small><div class="snav-title">{{ t('settings.title') }}</div></div>
          <template v-for="g in groups" :key="g.key">
            <div class="gh">{{ g.name }}</div>
            <button v-for="id in g.items" :key="id" type="button" role="tab" class="stab" :data-trinity="'internal.' + id" :class="{ on: current === id }" :aria-selected="String(current === id)" @click="pick(id)">
              <Icon :name="id === 'server' ? 'setup' : id" />
              <span>{{ label[id]() }}</span>
              <i v-if="id === 'server' && openCount" class="sv-count" :aria-label="t('sv.count', { n: openCount })">{{ openCount }}</i>
            </button>
          </template>
        </div>
      </div>
    </nav>
    <div class="spane-wrap"><div class="spane" role="tabpanel">
      <SettingsAllPage v-if="isAll(current)" :id="current" />
      <template v-else>
      <PageHead v-if="current === 'connection'" :title="label[current]()" :hint="place" />
      <h3 v-else class="spane-h">{{ label[current]() }}</h3>
      <ConnectionInternal v-if="current === 'connection'" />
      <PlatformStart v-else-if="current === 'news'" />
      <div v-else class="cn ep-stack">
        <div v-if="current === 'notify'" class="locks cn-box cn-wrap">
          <h4>{{ t('rd.n.h') }}<span>{{ t('settings.who.me') }}</span></h4>
          <div class="cn-in"><SettingsNotify /></div>
        </div>
        <SettingsPlatformCalendar v-else-if="current === 'calendar'" />
        <SettingsTeamPool v-else-if="current === 'pool'" :admin="admin" />
        <SettingsServerSetup v-else-if="current === 'server'" />
        <SettingsPlatformSetup v-else-if="current === 'setup'" />
        <SettingsMail v-else-if="current === 'mail'" />
        <SettingsPlatformMeet v-else-if="current === 'meet'" />
        <SettingsPlatformInvite v-else-if="current === 'invite'" />
        <SettingsPlatformPeople v-else-if="current === 'people'" />
        <SettingsPlatformLog v-else-if="current === 'log'" />
        <SettingsPlatformUse v-else-if="current === 'use'" />
        <SettingsPlatformPrivacy v-else-if="current === 'privacy'" />
        <SettingsPlatformMyData v-else-if="current === 'mydata'" />
        <SettingsPlatformProfile v-else-if="current === 'profile'" />
        <TrinityRules v-else-if="current === 'trinity'" />
      </div>
      </template>
    </div></div>
  </section>`,
};
