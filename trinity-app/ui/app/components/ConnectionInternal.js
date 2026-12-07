import { reactive, computed } from 'vue';
import { t, I18n } from '../core/i18n.js';
import { app, show } from '../core/store.js';
import { api } from '../core/api.js';
import { platform, setPreview, loadConnection } from '../core/platform.js';

/**
 * trinity-internal › Einstellungen › Verbindung (design einstellungen-je-bereich, E2 A): the box that was under
 * Workbench › Einstellungen › Connectoren, unchanged, now in the settings of the part it connects.
 *
 * 1. Address: checked before it is kept (GET /about: is it a platform, does its contract fit).
 * 2. Sign-in: every way the platform allows (1.61, ways: company account, invitation code, 1.63 e-mail; an admin ticks them
 *    there), side by side; the company account names the company addresses (domains), so it is clear which mail
 *    counts. Code + name or the company account → the server gives a personal key. Signed in, the box says who, with
 *    the mail address of the company account. Address and key stay per person in personal.json, never in the repo; the
 *    UI never sees the key. Inviting someone is in the platform's own settings. An invitation link fills in address and code here;
 *    connecting stays a click of the person (main.js).
 *
 * Design standard A: every part is a box .locks > h4 with its area in the head (Nur für dich);
 * without git each part saves by itself.
 *
 * Without a server, the preview with example data turns trinity-internal on (the part shows example data) — also per
 * person; the switch is only here while no server is connected.
 */
export default {
  setup() {
    const invited = app.invitation; app.invitation = null;
    const st = reactive({ input: (invited && invited.url) || platform.url, busy: false, result: null, code: (invited && invited.code) || '', name: platform.name, joinError: '', way: '', oidcWaiting: false, oidcCode: '', email: '', mailTo: '', mailWaiting: false, mailCode: '' });
    async function connect() {
      st.busy = true;
      try {
        const r = await api.platformConnect(st.input);
        st.result = r;
        if (r.ok) { st.input = r.url; await loadConnection(); if (!st.name) st.name = platform.name; }
      } catch { st.result = { ok: false, error: 'unreachable' }; }
      finally { st.busy = false; }
    }
    async function disconnect() {
      st.busy = true;
      try { await api.platformConnect(''); await loadConnection(); Object.assign(st, { input: '', result: null }); }
      finally { st.busy = false; }
    }
    // 1.61: the ways one can sign in with here (open needs none)
    const ways = computed(() => (platform.ways && platform.ways.length ? platform.ways : [platform.auth]).filter(w => ['oidc', 'invite', 'mail'].includes(w)));
    // 1.63: a link by mail for an invited address; the page behind it shows the same code and asks, then the key comes
    async function mailLink() {
      st.busy = true; st.joinError = ''; st.mailWaiting = false; st.mailCode = ''; st.way = 'mail';
      try {
        const b = await api.platformMailBegin(st.email, I18n.state.lang);
        if (!b.ok) { st.joinError = b.error; return; }
        st.mailCode = b.code || ''; st.mailTo = st.email.trim(); st.mailWaiting = true;
        const until = Date.now() + 30 * 60 * 1000;
        while (Date.now() < until && st.mailWaiting) {
          await new Promise(r => setTimeout(r, 2000));
          const r = await api.platformMailTake(b.ticket);
          if (r.ok) { await loadConnection(); break; }
          if (!r.waiting) { st.joinError = r.error; break; }
        }
      } catch { st.joinError = 'unreachable'; }
      finally { st.busy = false; st.mailWaiting = false; st.mailCode = ''; }
    }
    async function join() {
      st.busy = true; st.joinError = ''; st.way = 'invite';
      try {
        const r = await api.platformJoin(st.code, st.name);
        if (r.ok) { st.code = ''; await loadConnection(); } else st.joinError = r.error;
      } catch { st.joinError = 'unreachable'; }
      finally { st.busy = false; }
    }
    async function leave() { await api.platformLeave(); await loadConnection(); }
    // the company account (OIDC): the provider's page opens in the browser, here we wait for the key (up to ten minutes)
    async function oidc() {
      st.busy = true; st.joinError = ''; st.oidcWaiting = false; st.oidcCode = ''; st.way = 'oidc';
      try {
        const b = await api.platformOidcBegin();
        if (!b.ok) { st.joinError = b.error; return; }
        st.oidcCode = b.code || '';
        window.open(b.url, '_blank', 'noopener');
        st.oidcWaiting = true;
        const until = Date.now() + 10 * 60 * 1000;
        while (Date.now() < until && st.oidcWaiting) {
          await new Promise(r => setTimeout(r, 2000));
          const r = await api.platformOidcTake(b.ticket);
          if (r.ok) { await loadConnection(); break; }
          if (!r.waiting) { st.joinError = r.error; break; }
        }
      } catch { st.joinError = 'unreachable'; }
      finally { st.busy = false; st.oidcWaiting = false; st.oidcCode = ''; }
    }
    // „Öffnen“: the part itself (the settings close); without a server the preview turns on first
    function open() { if (!platform.url) setPreview(true); platform.settings = ''; show('platform'); }
    return { oidc, mailLink, t, platform, setPreview, open, st, connect, disconnect, join, leave, ways };
  },
  template: `
  <div class="cn ep-stack">
    <p class="ep-lead">{{ t('cn.intro.internal') }}</p>
    <div class="locks cn-box">
      <h4>{{ t('cn.platform') }}<span>{{ t('settings.who.me') }}</span></h4>
      <div class="srow">
        <b>{{ platform.url || t('cn.platform') }}</b>
        <small>{{ platform.url ? t('cn.platform.connected') + (platform.me ? ' · ' + t('cn.me', { name: platform.me.name }) : '') : t('cn.platform.state') }}</small>
        <span v-if="platform.url" class="ep-ctl"><button type="button" class="link accent" @click="open">{{ t('cn.open') }} ›</button></span>
      </div>
      <div class="cn-in">
      <form class="cn-form" @submit.prevent="connect">
        <label class="cn-field">{{ t('cn.url') }}<input v-model="st.input" class="inp" type="text" inputmode="url" autocomplete="off" spellcheck="false" :placeholder="t('cn.url.placeholder')"></label>
        <button v-if="platform.url" type="button" class="btn" :disabled="st.busy" @click="disconnect">{{ t('cn.disconnect') }}</button>
        <button type="submit" class="btn primary" :disabled="st.busy || !st.input.trim()">{{ st.busy ? t('cn.checking') : t('cn.connect') }}</button>
      </form>
      <p v-if="st.result && st.result.ok && st.result.about" class="note" role="status">{{ t('cn.ok', { name: st.result.about.name, contract: st.result.about.contract }) }}</p>
      <p v-else-if="st.result && !st.result.ok" class="err" role="alert">{{ t('cn.err.' + st.result.error, { contract: st.result.about ? st.result.about.contract : '' }) }}</p>
      <small class="hintline">{{ t('cn.url.desc') }}</small>

      <!-- signed in: who, with the mail address from the company account (1.61) -->
      <div v-if="platform.url && platform.me && platform.auth !== 'open'" class="cn-me"><div class="cn-row">
        <span class="cn-who">{{ t('cn.me', { name: platform.me.name }) }}<small v-if="platform.me.role === 'admin'" class="ag-tag">{{ t('cn.role.admin') }}</small><small v-if="platform.me.email" class="hintline">{{ platform.me.email }}</small></span>
        <button type="button" class="link" @click="leave">{{ t('cn.leave') }}</button></div></div>
      <!-- 1.61: every way the platform allows (an admin ticks them there), side by side -->
      <div v-else-if="platform.url && ways.length" class="cn-join cn-ways">
        <b>{{ t('cn.ways.h', { name: platform.title || t('cn.platform') }) }}</b>
        <small class="hintline">{{ t('cn.ways.desc') }}</small>
        <div class="cn-ways-grid">
          <div v-if="ways.includes('oidc')" class="cn-way">
            <b>{{ t('pfa.signin.oidc') }}</b>
            <small class="hintline">{{ t('cn.oidc.desc') }}</small>
            <small v-if="platform.domains.length" class="cn-dom">{{ t('cn.oidc.domains', { list: platform.domains.map(d => '@' + d).join(', ') }) }}</small>
            <small v-if="st.oidcWaiting" class="hintline"><template v-if="st.oidcCode">{{ t('cn.oidc.code') }} <b class="mono">{{ st.oidcCode }}</b> · </template>{{ t('cn.oidc.waiting') }} <button type="button" class="link" @click="st.oidcWaiting = false">{{ t('pst.cancel') }}</button></small>
            <span v-else><button type="button" class="btn primary" :disabled="st.busy" @click="oidc">{{ t('cn.oidc.btn') }}</button></span>
            <p v-if="st.joinError && st.way === 'oidc'" class="err" role="alert">{{ t('cn.oidc.err.' + st.joinError) }}</p>
          </div>
          <form v-if="ways.includes('invite')" class="cn-way" @submit.prevent="join">
            <b>{{ t('pfa.signin.invite') }}</b>
            <small class="hintline">{{ t(ways.length > 1 ? 'cn.join.short' : 'cn.join.desc') }}</small>
            <label class="cn-field">{{ t('cn.code') }}<input v-model="st.code" class="inp mono" type="text" autocomplete="off" spellcheck="false" placeholder="XXXX-XXXX-XXXX-XXXX"></label>
            <label class="cn-field">{{ t('cn.name') }}<input v-model="st.name" class="inp" type="text" autocomplete="name"></label>
            <span><button type="submit" class="btn" :class="{ primary: !ways.includes('oidc') }" :disabled="st.busy || !st.code.trim() || !st.name.trim()">{{ t('cn.join.go') }}</button></span>
            <p v-if="st.joinError && st.way === 'invite'" class="err" role="alert">{{ t('cn.join.err.' + st.joinError) }}</p>
          </form>
          <!-- 1.63: a link by mail, for people an admin invited with their address -->
          <form v-if="ways.includes('mail')" class="cn-way" @submit.prevent="mailLink">
            <b>{{ t('cn.mail') }}</b>
            <small class="hintline">{{ t('cn.mail.desc') }}</small>
            <template v-if="st.mailWaiting">
              <small class="hintline"><b>{{ st.mailTo }}</b></small>
              <small class="hintline"><template v-if="st.mailCode">{{ t('cn.oidc.code') }} <b class="mono">{{ st.mailCode }}</b> · </template>{{ t('cn.mail.waiting') }} <button type="button" class="link" @click="st.mailWaiting = false">{{ t('pst.cancel') }}</button></small>
            </template>
            <template v-else>
              <label class="cn-field">{{ t('cn.mail.addr') }}<input v-model="st.email" class="inp" type="email" autocomplete="email" spellcheck="false"></label>
              <span><button type="submit" class="btn" :class="{ primary: !ways.includes('oidc') }" :disabled="st.busy || !st.email.includes('@')">{{ t('cn.mail.send') }}</button></span>
            </template>
            <p v-if="st.joinError && st.way === 'mail'" class="err" role="alert">{{ t('cn.mail.err.' + st.joinError) }}</p>
          </form>
        </div>
      </div>
      </div>
    </div>

    <div v-if="!platform.url" class="locks cn-box">
      <h4>{{ t('cn.preview') }}<span>{{ t('settings.who.me') }}</span></h4>
      <div class="srow">
        <b>{{ t('cn.preview') }}</b>
        <small>{{ t('cn.preview.desc') }}</small>
        <span class="ep-ctl"><button v-if="platform.preview" type="button" class="link accent" @click="open">{{ t('cn.open') }} ›</button><button class="sw" type="button" role="switch" :aria-checked="String(platform.preview)" :aria-label="t('cn.preview')" @click="setPreview(!platform.preview)"></button></span>
      </div>
    </div>
  </div>`,
};
