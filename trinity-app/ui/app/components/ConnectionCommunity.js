import { reactive, computed, onBeforeUnmount } from 'vue';
import { t } from '../core/i18n.js';
import { app } from '../core/store.js';
import { api } from '../core/api.js';
import { community, loadCommunity, loadMarks } from '../core/community.js';

/**
 * trinity-community › Einstellungen › Verbindung (design einstellungen-je-bereich, E2 A): the box that was under
 * Workbench › Einstellungen › Connectoren, unchanged, now in the settings of the part it connects.
 * We host the community: the address is known from the start (lib/community.js defaultUrl), so the box says „verbunden“
 * and offers Anmelden / Konto anlegen; this workbench signs in as a device (a code the person confirms in the browser).
 * Another address (self-hosted, a test) is folded away under „Andere Adresse“, with „Zurück zur Vorgabe“.
 * Design: entwicklung/design/community-leer-und-verbinden.html (2b).
 * „Verknüpfte Git-Hosts ›“ leads to Konto › Verknüpfte Git-Hosts in the same list (components/CommunitySettings.js).
 */
export default {
  setup() {
    const cm = reactive({ url: '', input: '', own: false, fallback: '', signedIn: false, person: null, busy: false, error: '', code: '', link: '', until: 0, left: 0, links: null });
    let poll = null, tick = null;
    async function cmLoad() {
      try { const r = await api.communityStatus(); Object.assign(cm, { url: r.url, input: cm.input || (r.own ? r.url : ''), own: !!r.own, fallback: r.fallback || '', signedIn: r.signedIn, person: r.person }); } catch { /* no engine */ }
      // the head, the overview, the cards and the list of these settings follow (core/community.js)
      loadCommunity().then(() => loadMarks(true));
      // S4b (E2): the linked git namespaces, from which this person can share
      cm.links = null;
      if (cm.signedIn) { const l = await api.community('links').catch(() => null); cm.links = l && l.ok ? l.links : null; }
    }
    cmLoad();
    async function cmConnect() {
      cm.busy = true; cm.error = '';
      const r = await api.community('connect', { url: cm.input }).catch(() => ({ ok: false, error: 'unreachable' }));
      cm.busy = false;
      if (!r.ok) cm.error = r.error; else await cmLoad();
    }
    async function cmDefault() {
      cm.busy = true; cm.error = '';
      await api.community('default').catch(() => null);
      cm.busy = false; cm.input = '';
      await cmLoad();
    }
    // fresh: „Konto anlegen“ — the community's page to confirm opens its sign-up first (/geraet?neu=1#c=…)
    async function cmSignIn(fresh = false) {
      cm.busy = true; cm.error = '';
      const r = await api.community('signin', { name: 'Workbench · ' + (app.projectName || 'Trinity') }).catch(() => ({ ok: false, error: 'unreachable' }));
      cm.busy = false;
      if (!r.ok) { cm.error = r.error; return; }
      cm.code = r.code; cm.link = fresh === true ? r.url.replace(/(#|$)/, '?neu=1$1') : r.url;
      window.open(cm.link, '_blank', 'noopener');
      clearInterval(poll); clearInterval(tick);
      const until = Date.now() + r.minutes * 60000;
      cm.until = until; cm.left = r.minutes;
      tick = setInterval(() => { cm.left = Math.max(0, Math.ceil((cm.until - Date.now()) / 60000)); if (!cm.code) clearInterval(tick); }, 15000);
      poll = setInterval(async () => {
        if (!cm.code) { clearInterval(poll); return; }
        if (Date.now() > until) { clearInterval(poll); cm.code = ''; cm.error = 'expired'; return; }
        const d = await api.community('signin-done').catch(() => null);
        if (d && d.ok) { clearInterval(poll); cm.code = ''; await cmLoad(); }
        else if (d && !d.waiting) { clearInterval(poll); cm.code = ''; cm.error = d.error || 'server'; }
      }, 2000);
    }
    async function cmSignOut() { await api.community('signout'); await cmLoad(); }
    // „Abbrechen“ while the code waits: the ticket here is forgotten, the code runs out on the server
    async function cmCancel() { clearInterval(poll); clearInterval(tick); cm.code = ''; await api.community('signin-cancel').catch(() => {}); }
    onBeforeUnmount(() => { clearInterval(tick); });
    const verified = computed(() => (cm.links || []).filter(l => l.state === 'verified'));
    const toHosts = () => { community.settings = 'hosts'; };
    const host = computed(() => { try { return new URL(cm.url).host; } catch { return cm.url; } });
    return { t, cm, cmConnect, cmDefault, cmSignIn, cmSignOut, cmCancel, verified, toHosts, host };
  },
  template: `
  <div class="cn ep-stack">
    <p class="ep-lead">{{ t('cn.intro.community') }}</p>
    <div class="locks cn-box">
      <h4>trinity-community<span>{{ t('settings.who.me') }}</span></h4>
      <div class="srow">
        <b>{{ cm.url ? host : 'trinity-community' }}</b>
        <small>{{ cm.signedIn && cm.person ? t('cn.cm.signedin', { handle: cm.person.handle }) : cm.url ? t('cn.cm.read') : t('cn.cm.off') }}</small>
        <span v-if="cm.url" class="ep-ctl">
          <template v-if="!cm.signedIn">
            <button type="button" class="btn primary" :disabled="cm.busy || !!cm.code" @click="cmSignIn(false)">{{ t('cn.cm.signin') }}</button>
            <button type="button" class="btn" :disabled="cm.busy || !!cm.code" @click="cmSignIn(true)">{{ t('cn.cm.signup') }}</button>
          </template>
          <button v-else type="button" class="link" @click="cmSignOut">{{ t('cn.cm.signout') }}</button>
        </span>
      </div>
      <div v-if="cm.code" class="cn-in" role="status">
        <small>{{ t('cn.cm.code') }}</small>
        <b class="mono cmw-code">{{ cm.code }}</b>
        <span class="row"><a class="link accent" :href="cm.link" target="_blank" rel="noopener">{{ t('cn.cm.open') }} ›</a><small class="hintline">{{ t('cmw.code.left', { n: cm.left }) }}</small><button type="button" class="link" @click="cmCancel">{{ t('cmw.cancel') }}</button></span>
      </div>
      <div v-if="cm.signedIn && cm.links" class="srow">
        <b>{{ t('cmw.hosts') }}</b>
        <small>{{ verified.length ? t('cmw.hosts.some', { list: verified.map(l => l.namespace + ' ✓').join(' · ') }) : t('cmw.hosts.none') }}</small>
        <span class="ep-ctl"><button type="button" class="link" data-trinity="community.hosts" @click="toHosts">{{ t('cmw.hosts') }} ›</button></span>
      </div>
      <small v-if="cm.error && !cm.code" class="err cn-err" role="alert"><b>{{ t('cn.cm.err.' + (['unreachable', 'address', 'expired', 'not-connected'].includes(cm.error) ? cm.error : 'other')) }}</b></small>
      <details class="cn-other" :open="cm.own || !cm.url">
        <summary>{{ t('cn.cm.other') }}<small v-if="cm.own" class="hintline"> · {{ t('cn.cm.own') }}</small></summary>
        <div class="cn-in">
          <label class="cn-field">{{ t('cn.cm.url') }}<input v-model="cm.input" class="inp" type="text" inputmode="url" autocomplete="off" spellcheck="false" placeholder="https://community.eure-firma.example"></label>
          <div class="row">
            <button type="button" class="btn" :disabled="cm.busy || !cm.input" @click="cmConnect">{{ t('cn.cm.take') }}</button>
            <button v-if="cm.own && cm.fallback" type="button" class="link" :disabled="cm.busy" @click="cmDefault">{{ t('cn.cm.default') }}</button>
          </div>
          <small class="hintline">{{ cm.fallback ? t('cn.cm.hint.default', { url: cm.fallback }) : t('cn.cm.hint') }}</small>
        </div>
      </details>
    </div>
  </div>`,
};
