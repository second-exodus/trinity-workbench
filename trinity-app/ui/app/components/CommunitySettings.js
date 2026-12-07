import { Icon } from './Icon.js';
import PageHead from './PageHead.js';
import { computed, ref, reactive, watch, onMounted, onBeforeUnmount } from 'vue';
import { t, back } from '../core/i18n.js';
import { api } from '../core/api.js';
import { show } from '../core/store.js';
import { leaveOk } from '../core/leave.js';
import { community, loadCommunity, takeFromFrame, signedOutThere } from '../core/community.js';
import { ALL } from '../core/areas.js';
import ConnectionCommunity from './ConnectionCommunity.js';
import SettingsAllPage from './SettingsAllPage.js';

// Konto: the boxes of the community's own settings page (trinity-community web/account.js Settings), each its own
// address there: /einstellungen?teil=<part>
// S8b: messages (Nachrichten: who may write, devices, backup code, readable download); the frame is a device of its own
export const ACCOUNT = ['profile', 'signin', 'hosts', 'sessions', 'notify', 'messages', 'privacy', 'blocked', 'data', 'delete'];
const PART = { profile: 'profil', signin: 'anmeldung', hosts: 'git-hosts', sessions: 'sitzungen', notify: 'mitteilungen', messages: 'nachrichten', privacy: 'privatsphaere', blocked: 'blockiert', data: 'daten', delete: 'loeschen' };
// what does not work inside the frame opens in the browser (checked 2026-11-11, docs/einstellungen.md): a passkey
// is made by the browser for the community's own page, a frame on another site may not ask for one
export const BROWSER = ['signin'];

/**
 * The settings of trinity-community in the workbench (design einstellungen-je-bereich, E2 A, E4 A): the gear opens
 * them while trinity-community is open (core/areas.js). Same layout as the other two settings (.settings, .snav,
 * .stab, .spane), the part's name over „Einstellungen“ (E1).
 *   Nur für dich › Verbindung   the box that was under Workbench › Connectoren (components/ConnectionCommunity.js)
 *   Konto · @handle             after signing in: the community's own settings, one entry per box; the page itself
 *                               comes from the community in a frame (?rahmen=1, signed in by a ticket like
 *                               screens/Community.js), built once, there. What may not run in a frame (BROWSER)
 *                               says so and opens in the browser.
 *   (in Nur für dich)           Aussehen, Sprachen: the same pages as in the Workbench (E3)
 * Not connected, the part opens on Verbindung (E5).
 */
export default {
  components: { Icon, PageHead, ConnectionCommunity, SettingsAllPage },
  setup() {
    const label = id => (id === 'connection' ? t('cn.connection') : ALL.includes(id) ? t('settings.nav.' + id) : t('cms.' + id));
    const signedIn = computed(() => !!community.url && community.signedIn && !!community.person);
    const groups = computed(() => [
      { key: 'me', name: t('settings.who.me'), items: ['connection', ...ALL] },   // Aussehen and Sprachen at the end of „Nur für dich“
      ...(signedIn.value ? [{ key: 'account', name: t('cms.account', { handle: community.person.handle }), items: ACCOUNT }] : []),
    ]);
    const all = computed(() => groups.value.flatMap(g => g.items));
    const current = computed(() => (all.value.includes(community.settings) ? community.settings : 'connection'));
    const isAll = id => ALL.includes(id);
    const isAccount = id => ACCOUNT.includes(id);
    const navOpen = ref(false);
    async function pick(id) { if (id === current.value || await leaveOk()) { community.settings = id; navOpen.value = false; } }
    async function close() { if (!(await leaveOk())) return; if (community.url) community.settings = ''; else show('home'); }

    // the page of a Konto entry in the frame
    const frame = ref(null);
    const fr = reactive({ src: '', error: '', allowed: null, busy: false });
    const origin = computed(() => { try { return new URL(community.url).origin; } catch { return ''; } });
    const host = computed(() => { try { return new URL(community.url).host; } catch { return community.url; } });
    const pathOf = id => '/einstellungen?teil=' + PART[id];
    const browserUrl = id => community.url.replace(/\/+$/, '') + pathOf(id);
    async function build() {
      fr.src = ''; fr.error = ''; fr.allowed = null;
      const id = current.value;
      if (!isAccount(id) || BROWSER.includes(id) || !community.url) return;
      fr.busy = true;
      const r = await api.communityGet('frame', { origin: location.origin }).catch(() => ({ ok: false, error: 'unreachable' }));
      fr.busy = false;
      if (current.value !== id) return;
      if (!r.ok) { fr.error = r.error || 'unreachable'; return; }
      fr.allowed = r.allowed;
      if (r.allowed === false) return;
      fr.src = community.url.replace(/\/+$/, '') + pathOf(id) + '&rahmen=1&wb=' + encodeURIComponent(location.origin) + (r.ticket ? '#rt=' + r.ticket : '');
    }
    watch(current, build, { immediate: true });
    // S8b: the AI's own device for Nachrichten (engine/lib/community-dm.js). Off by default; only the person switches it
    // on here, the device then waits for the approval on another device like every new one
    const ki = reactive({ loaded: false, allowed: false, device: null, busy: false, error: '' });
    async function loadKi() {
      const r = await api.communityGet('ki').catch(() => ({ ok: false, error: 'unreachable' }));
      ki.loaded = true; ki.error = r.ok ? '' : (r.error || 'unreachable');
      if (r.ok) { ki.allowed = r.allowed; ki.device = r.device; }
    }
    async function setKi(on) {
      ki.busy = true;
      const r = await api.community(on ? 'ki/allow' : 'ki/off').catch(() => ({ ok: false, error: 'unreachable' }));
      ki.busy = false; ki.error = r.ok ? '' : (r.error || 'unreachable');
      if (r.ok) { ki.allowed = r.allowed; ki.device = r.device; }
    }
    watch(current, id => { if (id === 'messages') loadKi(); }, { immediate: true });
    // the page in the frame says where it is: leaving the settings there (a profile, „Konto löschen“ → Start) shows
    // that page in trinity-community itself; „Übernehmen“ opens the workbench's own dialog
    function onMessage(e) {
      if (!frame.value || e.source !== frame.value.contentWindow || e.origin !== origin.value) return;
      const d = e.data;
      if (!d || d.source !== 'trinity-community') return;
      if (d.type === 'page' && typeof d.path === 'string' && d.path.startsWith('/') && !d.path.startsWith('/einstellungen')) {
        community.settings = ''; community.path = d.path; community.frameAt++;
        loadCommunity();
      }
      takeFromFrame(d);
      if (d.type === 'signed-out') signedOutThere();
    }
    onMounted(() => window.addEventListener('message', onMessage));
    onBeforeUnmount(() => { window.removeEventListener('message', onMessage); community.settings = ''; });
    return { ki, setKi, loadKi, t, back, community, groups, current, label, isAll, isAccount, navOpen, pick, close, ALL, BROWSER, frame, fr, host, pathOf, browserUrl, origin: location.origin };
  },
  template: `
  <section class="settings" :class="{ 'nav-open': navOpen }">
    <nav class="snav" :class="{ open: navOpen }" :aria-label="t('settings.title')">
      <button type="button" class="settings-nav-toggle" :aria-expanded="String(navOpen)" @click="navOpen = !navOpen"><span>{{ label(current) }}</span><i aria-hidden="true">{{ navOpen ? '▲' : '▼' }}</i></button>
      <div class="settings-nav-items" role="tablist" aria-orientation="vertical">
        <div class="snav-scroll">
          <button class="back" type="button" @click="close">{{ back() }} {{ community.url ? t('settings.back.area', { area: 'trinity-community' }) : t('settings.back') }}</button>
          <div class="snav-head"><small class="snav-area mono">trinity-community</small><div class="snav-title">{{ t('settings.title') }}</div></div>
          <template v-for="g in groups" :key="g.key">
            <div class="gh">{{ g.name }}</div>
            <button v-for="id in g.items" :key="id" type="button" role="tab" class="stab" :data-trinity="'community.' + id" :class="{ on: current === id }" :aria-selected="String(current === id)" @click="pick(id)">
              <Icon :name="id" />
              <span>{{ label(id) }}</span>
            </button>
          </template>
        </div>
      </div>
    </nav>
    <div class="spane-wrap"><div class="spane" role="tabpanel">
      <SettingsAllPage v-if="isAll(current)" :id="current" />
      <template v-else>
        <PageHead v-if="current === 'connection'" :title="label(current)" hint="trinity-community" />
        <h3 v-else class="spane-h">{{ label(current) }}</h3>
        <ConnectionCommunity v-if="current === 'connection'" />
        <div v-else-if="BROWSER.includes(current)" class="locks cn-box">
          <h4>{{ label(current) }}<span>{{ t('cms.browser.where') }}</span></h4>
          <div class="srow">
            <b>{{ t('cms.browser.' + current) }}</b>
            <small>{{ t('cms.browser.' + current + '.d') }}</small>
            <span class="ep-ctl"><a class="link accent" :href="browserUrl(current)" target="_blank" rel="noopener">{{ t('cmw.browser') }} ↗</a></span>
          </div>
        </div>
        <div v-if="current === 'messages'" class="locks cn-box cms-ki" data-trinity="community.ki">
          <h4>{{ t('cms.ki.h') }}<span>{{ t('cms.ki.where') }}</span></h4>
          <div class="srow">
            <b>{{ t('cms.ki.allow') }}</b>
            <small>{{ t('cms.ki.what') }}</small>
            <span class="ep-ctl"><button class="sw" type="button" role="switch" :disabled="ki.busy || !ki.loaded" :aria-checked="String(ki.allowed)" :aria-label="t('cms.ki.allow')" @click="setKi(!ki.allowed)"></button></span>
          </div>
          <div v-if="ki.allowed && ki.device" class="srow">
            <b>{{ t('cms.ki.device', { name: 'Workbench · KI' }) }}</b>
            <small v-if="ki.device.state === 'pending'">{{ t('cms.ki.pending', { code: ki.device.code }) }}</small>
            <small v-else-if="ki.device.state === 'active'">{{ t('cms.ki.active') }}</small>
            <small v-else>{{ t('cms.ki.gone') }}</small>
            <span class="ep-ctl"><button type="button" class="link" :disabled="ki.busy" @click="loadKi">{{ t('cms.ki.check') }}</button></span>
          </div>
          <p v-if="ki.error" class="err" role="alert"><b>{{ t('cn.cm.err.' + (['unreachable', 'not-connected'].includes(ki.error) ? ki.error : 'other')) }}</b></p>
        </div>
        <div v-if="!BROWSER.includes(current) && current !== 'connection'" class="cms-page">
          <div class="cms-page-head"><code>{{ host + pathOf(current) }}</code><small>{{ t('cms.frame') }}</small></div>
          <iframe v-if="fr.src" ref="frame" class="cms-frame" :src="fr.src" :title="label(current)" sandbox="allow-scripts allow-same-origin allow-forms allow-popups allow-popups-to-escape-sandbox allow-downloads" referrerpolicy="no-referrer"></iframe>
          <p v-else-if="fr.allowed === false" class="err" role="alert"><b>{{ t('cmw.frame.no') }}</b> <span>{{ t('cmw.frame.no.d', { origin }) }}</span></p>
          <p v-else-if="fr.error" class="err" role="alert"><b>{{ t('cn.cm.err.' + (['unreachable', 'not-connected'].includes(fr.error) ? fr.error : 'other')) }}</b></p>
          <p v-else class="hintline cms-wait">{{ t('cms.loading') }}</p>
        </div>
      </template>
    </div></div>
  </section>`,
};
