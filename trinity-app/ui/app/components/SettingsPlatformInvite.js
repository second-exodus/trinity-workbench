import { reactive, computed, onMounted } from 'vue';
import { t, I18n } from '../core/i18n.js';
import { api } from '../core/api.js';
import { platform } from '../core/platform.js';

/**
 * Settings of trinity-internal › Admin › Personen einladen: a link to pass on by mail or chat, plus the code for a
 * computer without a browser link. It works once and for seven days, like the code always did.
 * 1.63 (T-EA1N step 2, design trinity-design/screens/anmeldung/anmelden-mit-email.html): with the way e-mail on top
 * „Per Mail einladen“ — name and address, the platform sends the invitation; the list says who has signed in, and an
 * invitation can be taken back (no new links; who is signed in stays). The link with code stays below while the
 * invitation code is a way.
 */
export default {
  setup() {
    const st = reactive({ busy: false, invite: null, error: '', copied: '', counts: null });
    const ways = computed(() => (platform.ways && platform.ways.length ? platform.ways : [platform.auth]));
    async function counts() { if (!ways.value.includes('invite')) return; const r = await api.platformInvites().catch(() => null); st.counts = r && r.ok ? r : null; }
    // 1.63: inviting by mail
    const mi = reactive({ list: [], name: '', email: '', busy: false, error: '', answer: '', sent: '', ask: '' });
    async function mailList() { if (!ways.value.includes('mail')) return; const r = await api.platformMailInvites().catch(() => null); if (r && r.ok) mi.list = r.invites; }
    async function mailInvite() {
      mi.busy = true; mi.error = ''; mi.answer = ''; mi.sent = '';
      try {
        const r = await api.platformMailInvite({ name: mi.name, email: mi.email, lang: I18n.state.lang });
        if (r.ok) { mi.sent = r.invite.email; mi.name = ''; mi.email = ''; await mailList(); } else { mi.error = r.error; mi.answer = r.answer || ''; }
      } catch { mi.error = 'unreachable'; }
      finally { mi.busy = false; }
    }
    async function mailRemove(email) {
      mi.busy = true; mi.error = '';
      try { const r = await api.platformMailInviteRemove(email); if (!r.ok) mi.error = r.error; mi.ask = ''; await mailList(); }
      catch { mi.error = 'unreachable'; }
      finally { mi.busy = false; }
    }
    const day = iso => { const d = new Date(iso); return isNaN(d) ? '' : d.toLocaleDateString([], { day: 'numeric', month: 'short' }); };
    onMounted(() => { counts(); mailList(); });
    async function make() {
      st.busy = true; st.error = ''; st.copied = '';
      try { const r = await api.platformInvite(); if (r.ok) { st.invite = r; await counts(); } else st.error = r.error; }
      catch { st.error = 'unreachable'; }
      finally { st.busy = false; }
    }
    async function copy(what) {
      try { await navigator.clipboard.writeText(what === 'link' ? st.invite.link : st.invite.code); st.copied = what; } catch { st.copied = ''; }
    }
    const until = iso => { const d = new Date(iso); return isNaN(d) ? '' : d.toLocaleDateString([], { day: 'numeric', month: 'long' }); };
    return { t, st, make, copy, until, ways, mi, mailInvite, mailRemove, day };
  },
  template: `
  <div class="ep-stack">
  <div v-if="ways.includes('mail')" class="locks cn-box">
    <h4>{{ t('pfa.mail.h') }}<span>{{ t('pfa.only') }}</span></h4>
    <form class="cn-in" @submit.prevent="mailInvite">
      <small class="hintline">{{ t('pfa.mail.desc') }}</small>
      <div class="cn-form">
        <label class="cn-field">{{ t('pfa.mail.name') }}<input v-model="mi.name" class="inp" type="text" maxlength="80" autocomplete="off"></label>
        <label class="cn-field">{{ t('pfa.mail.addr') }}<input v-model="mi.email" class="inp" type="email" maxlength="200" autocomplete="off" spellcheck="false"></label>
        <button type="submit" class="btn primary" :disabled="mi.busy || !mi.name.trim() || !mi.email.includes('@')">{{ t('pfa.mail.send') }}</button>
      </div>
      <p v-if="mi.sent" class="note" role="status">{{ t('pfa.mail.sent', { email: mi.sent }) }}</p>
      <p v-if="mi.error" class="err" role="alert">{{ t('pfa.mail.err.' + (['invalid', 'company-domain', 'exists', 'mail-not-set-up', 'mail-refused', 'not-mail', 'not-admin'].includes(mi.error) ? mi.error : 'other')) }}<template v-if="mi.answer"> ({{ mi.answer }})</template></p>
    </form>
    <template v-for="x in mi.list" :key="x.email">
      <div class="srow">
        <b>{{ x.name }}</b>
        <small>{{ x.email }} · {{ x.signedIn ? t('pfa.mail.in', { date: day(x.since) }) : t('pfa.mail.waits') }}</small>
        <span class="ep-ctl"><button type="button" class="link" :disabled="mi.busy" @click="mi.ask = x.email">{{ t('pfa.mail.remove') }}</button></span>
      </div>
      <div v-if="mi.ask === x.email" class="cn-in"><div class="cn-row"><small class="hintline">{{ t('pfa.mail.remove.ask', { name: x.name }) }}</small><span class="cn-save"><button type="button" class="btn" @click="mi.ask = ''">{{ t('pst.cancel') }}</button><button type="button" class="btn primary" :disabled="mi.busy" @click="mailRemove(x.email)">{{ t('pfa.mail.remove') }}</button></span></div></div>
    </template>
  </div>
  <div v-if="ways.includes('invite')" class="locks cn-box">
    <h4>{{ t('pfset.invite') }}<span>{{ t('pfa.only') }}</span></h4>
    <div class="srow">
      <b>{{ st.invite ? st.invite.link : t('pfa.invite.new') }}</b>
      <small>{{ st.invite ? t('pfa.invite.desc', { date: until(st.invite.expiresAt) }) : t('pfa.invite.new.d') }}</small>
      <span class="ep-ctl">
        <button v-if="st.invite" type="button" class="btn sm" @click="copy('link')">{{ st.copied === 'link' ? t('cn.copied') : t('cn.copy') }}</button>
        <button v-else type="button" class="btn sm primary" :disabled="st.busy" @click="make">{{ t('pfa.invite.make') }}</button>
      </span>
    </div>
    <div v-if="st.invite" class="srow">
      <b><code>{{ st.invite.code }}</code></b>
      <small>{{ t('pfa.invite.code') }}</small>
      <span class="ep-ctl"><button type="button" class="link" @click="copy('code')">{{ st.copied === 'code' ? t('cn.copied') : t('cn.copy') }}</button></span>
    </div>
    <div v-if="st.invite" class="srow">
      <b>{{ t('pfa.invite.another') }}</b>
      <small>{{ t('pfa.invite.another.d') }}</small>
      <span class="ep-ctl"><button type="button" class="btn sm" :disabled="st.busy" @click="make">{{ t('pfa.invite.make') }}</button></span>
    </div>
    <div v-if="st.counts" class="srow"><b>{{ t('pfa.invite.open', { n: st.counts.open }) }}</b><small>{{ t('pfa.invite.used', { n: st.counts.used }) }}</small></div>
    <div v-if="st.error" class="cn-in"><p class="err" role="alert">{{ t('cn.invite.err.' + st.error) }}</p></div>
  </div>
  </div>`,
};
