import { reactive, computed, onMounted, watch, watchEffect, nextTick, ref, onBeforeUnmount } from 'vue';
import PageHead from '../components/PageHead.js';
import { t } from '../core/i18n.js';
import { api } from '../core/api.js';
import { platform, platformOn, PLATFORM_TABS, markFrom, loadFaces, myFace, inBrowser } from '../core/platform.js';
import { openConnection } from '../core/areas.js';
import PlatformError from '../components/PlatformError.js';
import TestingMark from '../components/TestingMark.js';
import { testing } from '../core/testing.js';
import StateLine from '../components/StateLine.js';
import { Icon } from '../components/Icon.js';
import PlatformProjects from '../components/PlatformProjects.js';
import PlatformPersons from '../components/PlatformPersons.js';
import PlatformPerson from '../components/PlatformPerson.js';
import PlatformDiscover from '../components/PlatformDiscover.js';
import PlatformNews from '../components/PlatformNews.js';
import PlatformItem from '../components/PlatformItem.js';
import PlatformSettings from '../components/PlatformSettings.js';
import PlatformSuites from '../components/PlatformSuites.js';
import PlatformTake from '../components/PlatformTake.js';
import PlatformRunners from '../components/PlatformRunners.js';
import PlatformInbox from '../components/PlatformInbox.js';
import PlatformCalendar from '../components/PlatformCalendar.js';
import PlatformMe from '../components/PlatformMe.js';
import PlatformTrinity from '../components/PlatformTrinity.js';
import PlatformNotes from '../components/PlatformNotes.js';
import NotifyBell from '../components/NotifyBell.js';
import { inboxUnread, watchInbox } from '../core/notify.js';
import { unread, watchUnread } from '../core/unread.js';
import { leaveOk } from '../core/leave.js';
import { setDnd } from '../core/sounds.js';
import ServerSetupFlow from '../components/ServerSetupFlow.js';
import { sv, autoStart } from '../core/server-setup.js';

/**
 * trinity-internal: the company's platform as its own screen — its own head (the platform's
 * name, status, search), its own tabs on the left and its own settings behind the gear (PlatformSettings.js: review, news, everything set up for the platform). It is
 * one of the three parts in the middle of the app's head (App.js), next to the Workbench.
 *
 * Chat (A3: every conversation, channels and direct chats) and Termine (A10: the calendar like Teams), a status in
 * the platform's head (da, beschäftigt, nicht stören; needs presence on). Entdecken is the first tab and where the platform opens (since 2026-11-24; K3: catalogue with a tab per puzzle kind,
 * topics, one item), Neuigkeiten the second (PlatformNews: posts of what is shared, live). Built so far: Suiten (whole packages as albums with a collage of their parts' pictures), Projekte (K1), Personen (K5: everyone with their profile on, one profile;
 * the hand-overs of A6 as the view Übergaben: who is there,
 * hand-overs). The other tabs say what they will hold. The search in the head searches Entdecken while it is open,
 * else the projects. An item opens as its own page in the main column (PlatformItem: its pictures and videos, every file, versions,
 * Übernehmen); the tab behind it stays as it was. Übernehmen takes the main column, whichever tab is open. With a server connected
 * (trinity-internal › Einstellungen › Verbindung) the data are real; otherwise examples (engine/lib/platform.js)
 * plus this project as it would show. Not connected and no preview (design einstellungen-je-bereich, E5 A): the part
 * opens with „Nicht verbunden“ and its settings on Verbindung.
 * Ich › Mitteilungen (1.60, PlatformNotes.js) above Ich › Trinity, with the number of what is unread; in the browser the
 * bell of the Mitteilungen sits next to the person's menu (in the workbench it is in the app's head, App.js).
 */
export default {
  components: { PageHead, TestingMark, PlatformNews, PlatformSettings, Icon, PlatformError, StateLine, PlatformProjects, PlatformPersons, PlatformPerson, PlatformDiscover, PlatformItem, PlatformTake, PlatformSuites, PlatformInbox, PlatformCalendar, PlatformMe, PlatformTrinity, PlatformRunners, PlatformNotes, NotifyBell, ServerSetupFlow },
  setup() {
    const st = reactive({ loading: true, error: '', about: null, projects: [], locked: [], q: '', source: '', server: '', url: '', workbench: null });
    let request = 0;
    async function load() {
      const current = ++request;
      // a Personal Workbench (kind "personal", T-PW3I) is no project of the platform: not in the list, not „Mein Projekt“
      try { const r = await api.platformProjects();
        if (current !== request) return;
        platform.organization = r.about?.name || '';
        testing.off = !!(r.about && r.about.testingMarkers === false);   // the admin switched „Testing“ off (T-8XPK)
        Object.assign(st, { about: r.about || null, projects: r.projects.filter(p => !(p.local && (p.personal || inBrowser()))), locked: r.locked || [], error: '', source: r.source, server: r.error || '', url: r.url || '', workbench: r.workbench || null }); }
      catch (e) { if (current === request) st.error = e.message; }
      finally { if (current === request) st.loading = false; }
    }
    // the number at Start: what waits for this person to decide (Start keeps it current while it is open)
    // the number at Chat: what is unread in all conversations (kept on the server, 1.16)
    onMounted(watchUnread);
    // the number at Ich › Mitteilungen: what is unread there (core/notify.js, live)
    onMounted(watchInbox);
    const notesN = computed(inboxUnread);
    const on = computed(() => platformOn());
    function start() { load(); loadFaces(); api.platformStart().then(r => { platform.review = (r.review || []).length; }).catch(() => {}); }
    watch([on, () => platform.url], ([enabled]) => {
      request++;
      platform.organization = '';
      if (enabled) { st.loading = true; start(); }
    }, { immediate: true });
    onBeforeUnmount(() => { request++; });
    // not connected: nothing but the settings on Verbindung; they stay open when the preview or a server switches the part on
    watchEffect(() => { if (!on.value && !platform.settings) platform.settings = 'connection'; });
    // a tab in the left column: a changed form (a meeting, a hand-over …) asks first (core/leave.js)
    async function pickTab(tab) { if (await leaveOk()) go(tab); }
    function go(tab) { platform.itemSettings = ''; platform.tab = tab; platform.project = ''; platform.item = ''; platform.take = ''; platform.person = ''; platform.from = null; }
    // typing in the head: Entdecken, Suiten, Personen and Chat search themselves; Start, Projekte and Termine hand
    // over to the projects (the placeholder says beforehand what is searched)
    const SELF = ['discover', 'suites', 'people', 'chat'];
    function typed() {
      if (platform.item) { platform.item = ''; platform.itemSettings = ''; }
      if (platform.tab === 'discover' || platform.tab === 'suites') platform.item = '';
      else if (platform.tab === 'people') platform.person = '';
      else if (platform.tab === 'chat') { /* the list on the left filters */ }
      else if (platform.tab !== 'projects' || platform.project) go('projects');
    }
    // an item is a page of its own: opened from the settings it closes them (Zurück opens them again); the column comes
    // back where it was scrolled to
    const mainEl = ref(null);
    let scrolled = 0;
    watch(() => platform.item, async (id, was) => {
      if (id && platform.settings) { platform.itemSettings = platform.settings; platform.settings = ''; }
      if (id && !was && mainEl.value) scrolled = mainEl.value.scrollTop;
      await nextTick();
      if (mainEl.value) mainEl.value.scrollTop = id ? 0 : scrolled;
    });
    const placeholder = computed(() => (platform.tab === 'people' ? t('dsp.search.people') : platform.tab === 'chat' ? t('dsp.search.chat') : SELF.includes(platform.tab) ? t('pf.search') : t('dsp.search.projects')));
    // the rail opens a project; Zurück in its profile leads back here (design standard B)
    function openProject(id, from) { if (from) markFrom(from); else platform.from = null; platform.tab = 'projects'; platform.project = id; platform.person = ''; platform.take = ''; }
    const mine = computed(() => st.projects.find(p => p.here) || st.projects.find(p => p.local) || null);
    watch(mine, project => {
      if (!project || !platform.sharePick) return;
      openProject(project.id);
      platform.share = 'suite';
    });
    // the own status (1.14): only with presence switched on, else the switch to show oneself
    const me = reactive({ on: false, status: 'here', busy: false });
    // „Nicht stören“ keeps the sounds for moments quiet (core/sounds.js)
    watch(() => me.on && me.status === 'dnd', setDnd);
    async function loadMe() { try { const p = await api.presence(); me.on = !!p.on; me.status = p.status || 'here'; } catch { me.on = false; } }
    async function setStatus(s) { me.busy = true; try { if (!me.on) { await api.presenceSet(true); me.on = true; } const r = await api.workStatus(s); me.status = r.status || s; } catch { /* stays */ } me.busy = false; }
    async function pickStatus(e) { const v = e.target.value; if (v === 'off') { me.busy = true; try { await api.presenceSet(false); me.on = false; } catch { /* stays */ } me.busy = false; } else setStatus(v); }
    onMounted(loadMe);
    const place = computed(() => ['trinity-internal', platform.organization].filter(Boolean).join(' · '));
    const person = computed(() => myFace() || platform.me);
    const personName = computed(() => person.value?.displayName || person.value?.name || '');
    async function openProfile() { if (await leaveOk()) platform.settings = 'profile'; }
    onMounted(() => { if (platform.url) api.platformPrivacy().then(r => { platform.privacy = r.ok ? r : null; }).catch(() => {}); });
    // 1.64 Server einrichten (F3): an admin gets the guided flow once by itself while something can be set up
    watch(() => !!(platform.url && platform.me && platform.me.role === 'admin'), on => { if (on) autoStart(); }, { immediate: true });
    return { sv, place, person, personName, openProfile, openConnection, mainEl, t, platform, PLATFORM_TABS, unread, notesN, inBrowser, st, go, pickTab, typed, placeholder, openProject, mine, load, me, pickStatus };
  },
  template: `
  <section class="pf">
    <ServerSetupFlow v-if="sv.flow.on" />
    <PlatformSettings v-if="platform.settings" :place="place" />
    <div v-else class="pf-body">
      <nav class="pf-nav" :aria-label="t('pf.title')">
        <div class="pf-grp">{{ t('pf.company') }}</div>
        <button v-for="id in PLATFORM_TABS" :key="id" type="button" :data-anleitung="'internal.nav.' + id" :class="{ on: platform.tab === id }" :aria-current="platform.tab === id ? 'page' : null" @click="pickTab(id)"><Icon :name="id === 'discover' ? 'search' : id" /><span class="pf-nav-label">{{ t('pf.tab.' + id) }}</span><TestingMark where="nav" :tab="id" :label="t('pf.tab.' + id)" /><span v-if="id === 'chat' && unread.total" class="pst-count" :aria-label="t('pw.unread.n', { n: unread.total })">{{ unread.total > 99 ? '99+' : unread.total }}</span></button>
        <!-- Ich › Mitteilungen (1.60, design trinity-design/screens/internal/mitteilungen.html) above Ich › Trinity (T4: Trinity for
             everything in the internal, design internal-trinity-chat, part 1); Mitteilungen without a server too (the workbench's own) -->
        <div class="pf-grp">{{ t('pf.me') }}</div>
        <button type="button" data-anleitung="internal.nav.notes" :class="{ on: platform.tab === 'notes' }" :aria-current="platform.tab === 'notes' ? 'page' : null" @click="pickTab('notes')"><Icon name="notes" /><span class="pf-nav-label">{{ t('pf.tab.notes') }}</span><span v-if="notesN" class="pst-count" :aria-label="t('nt.unread.n', { n: notesN })">{{ notesN > 99 ? '99+' : notesN }}</span></button>
        <button v-if="platform.url && platform.me" type="button" :class="{ on: platform.tab === 'trinity' }" :aria-current="platform.tab === 'trinity' ? 'page' : null" @click="pickTab('trinity')"><Icon name="nav-trinity" /><span class="pf-nav-label">{{ t('tl.trinity') }}</span></button>
        <template v-if="mine">
          <div class="pf-grp">{{ t('pf.mine') }}</div>
          <button type="button" class="pf-mine" :class="{ on: platform.tab === 'projects' && (platform.project === 'local' || (mine && platform.project === mine.id)) }" @click="openProject('local')"><Icon name="projects" /><span class="pf-nav-label">{{ mine.name }}</span></button>
        </template>
        <button v-if="!(platform.url && platform.me) && person && personName" type="button" class="pf-own" :title="t('mpf.h')" @click="openProfile">
          <Icon name="profile" /><span class="pf-nav-label">{{ personName }}</span>
        </button>
      </nav>

      <div ref="mainEl" class="pf-main">
        <PageHead :title="t(platform.tab === 'trinity' ? 'tl.trinity' : 'pf.tab.' + platform.tab)" :text="t('pf.head.' + platform.tab)" :hint="place">
          <template #actions>
            <button v-if="platform.review" type="button" class="link pf-review" @click="platform.settings = 'news'">{{ t('pst.review') }}<span class="pst-count" :aria-label="t('pst.review.n', { n: platform.review })">{{ platform.review }}</span></button>
            <label v-if="platform.url" class="pf-status" :class="'st-' + (me.on ? me.status : 'off')"><i></i><select :value="me.on ? me.status : 'off'" :disabled="me.busy" :aria-label="t('pw.status.h')" @change="pickStatus">
              <option v-for="s in ['here', 'busy', 'dnd', 'off']" :key="s" :value="s">{{ t('pw.status.' + s) }}</option></select></label>
            <label class="search pf-search" :data-anleitung="{ discover: 'entdecken.search', suites: 'suiten.search', people: 'personen.search' }[platform.tab] || null"><Icon name="search" /><input v-model="st.q" type="search" :placeholder="placeholder" :aria-label="placeholder" @input="typed"></label>
            <NotifyBell v-if="inBrowser() && platform.url" />
            <PlatformMe v-if="platform.url" />
          </template>
        </PageHead>
        <p v-if="st.source === 'mock'" class="pf-rail-note">{{ t('pf.preview.note') }} <button type="button" class="link" @click="openConnection('internal')">{{ t('pf.preview.settings') }}</button></p>
        <PlatformError v-if="st.error" :what="t('pf.error')" :todo="t('dsp.err.reload')" />
        <StateLine v-else-if="st.loading" loading />
        <p v-if="!st.loading && st.server" class="err" role="alert"><b>{{ t('pf.server.' + st.server, { contract: st.about ? st.about.contract : '' }) }}</b> <span>{{ t('dsp.server.todo') }} <button type="button" class="link" @click="openConnection('internal')">{{ t('pf.preview.settings') }}</button>.</span></p>
        <div v-if="!st.loading && st.workbench && st.workbench.old" class="mig" role="alert"><span>{{ t('pf.workbench.old', { version: st.workbench.version, min: st.workbench.min }) }}</span></div>
        <PlatformTake v-if="platform.take" />
        <PlatformItem v-show="platform.item && !platform.take" :projects="st.projects" />
        <div v-if="!platform.take" v-show="!platform.item" class="pf-tabview">
        <PlatformNews v-if="!st.loading && platform.tab === 'news'" :projects="st.projects" />
        <PlatformProjects v-else-if="!st.loading && !st.error && platform.tab === 'projects'" :projects="st.projects" :locked="st.locked" :q="st.q" @reload="load" />
        <PlatformDiscover v-else-if="!st.loading && platform.tab === 'discover'" :q="st.q" :projects="st.projects" />
          <PlatformSuites v-else-if="!st.loading && platform.tab === 'suites'" :q="st.q" :projects="st.projects" />
        <PlatformPerson v-else-if="!st.loading && platform.tab === 'people' && platform.person" />
        <PlatformInbox v-else-if="!st.loading && platform.tab === 'chat'" :q="st.q" :projects="st.projects" />
        <PlatformCalendar v-else-if="!st.loading && platform.tab === 'calendar'" :projects="st.projects" />
        <PlatformRunners v-else-if="!st.loading && platform.tab === 'runners'" />
        <PlatformTrinity v-else-if="!st.loading && platform.tab === 'trinity'" scope="me" />
        <PlatformNotes v-else-if="platform.tab === 'notes'" />
        <PlatformPersons v-else-if="!st.loading && platform.tab === 'people'" :q="st.q" :connected="!!platform.url && st.source !== 'mock'" :projects="st.projects" />
        <div v-else-if="!st.loading && !st.error" class="home-soon">
          <div class="eyebrow">{{ t('pf.soon') }}</div>
          <p class="p">{{ t('pf.soon.' + platform.tab) }}</p>
        </div>
        </div>
      </div>

    </div>
  </section>`,
};
