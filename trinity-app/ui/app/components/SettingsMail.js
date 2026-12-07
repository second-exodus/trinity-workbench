import { reactive, onMounted } from 'vue';
import { t } from '../core/i18n.js';
import { api } from '../core/api.js';
import { app, openSettings } from '../core/store.js';
import StateLine from './StateLine.js';

/**
 * Einstellungen › Connectoren › Mail-Server — only for an admin of the platform (Reden B, design
 * entwicklung/design/trinity-internal-rest-v1.html). The company's mail server (SMTP) the platform uses to tell people
 * what happened while their Trinity was closed: address, port, security, user, sender; a test mail. The password stays
 * in the server's environment (PLATTFORM_MAIL_PASSWORT), never here; this only shows whether one is set.
 * The same value as the slide Mail of „Server einrichten“ (ServerSetupFlow.js, also in the Installer): both write the
 * platform's settings (api.platformSaveSettings → mail); each page reads it fresh when it opens.
 * Without a mail server the column "Mail" in everyone's Benachrichtigungen goes away.
 */
const SECURITY = ['starttls', 'tls', 'none'];
export default {
  components: { StateLine },
  setup() {
    const st = reactive({ loading: true, error: '', base: null, mail: { host: '', port: 0, security: 'starttls', user: '', from: '' }, password: false, busy: false, msg: '', bad: false, to: '', tmsg: '', tbad: false });
    async function load() {
      try {
        const r = await api.platformSettings();
        if (!r.ok) { st.error = r.error; return; }
        st.base = r.settings;
        st.mail = { host: '', port: 0, security: 'starttls', user: '', from: '', ...(r.settings.mail || {}) };
        st.password = !!r.settings.mailPassword;
        st.error = '';
      } catch { st.error = 'unreachable'; } finally { st.loading = false; }
    }
    onMounted(load);
    async function save() {
      st.busy = true; st.msg = ''; st.bad = false;
      const b = st.base;
      const r = await api.platformSaveSettings({ name: b.name, company: b.company, allowedRepos: b.allowedRepos, mail: { ...st.mail, port: Number(st.mail.port) || 0 } }).catch(() => ({ ok: false }));
      st.busy = false;
      if (r.ok) { st.base = r.settings; st.msg = t('rd.mail.saved'); } else { st.msg = t('cn.setup.err.' + (r.error || 'server')); st.bad = true; }
    }
    async function test() {
      st.tmsg = ''; st.tbad = false; st.busy = true;
      const r = await api.redenTestMail(st.to).catch(() => ({ ok: false }));
      st.busy = false;
      if (r.ok) st.tmsg = t('rd.mail.test.ok', { to: st.to });
      else { st.tmsg = t('rd.mail.test.err.' + (['not-set-up', 'invalid', 'mail'].includes(r.error) ? r.error : 'server')) + (r.detail ? ' · ' + r.detail : ''); st.tbad = true; }
    }
    const bench = () => app.server?.bench === 'server';
    return { t, st, save, test, SECURITY, openSettings, bench: bench() };
  },
  template: `
  <div class="locks cn-box">
    <h4>{{ t('rd.mail.h') }}<span>{{ t('ep.mx.cn.forall') }}</span></h4>
    <StateLine v-if="st.loading" loading />
    <div v-else-if="st.error" class="cn-in"><p class="err" role="alert">{{ t('cn.setup.err.' + st.error) }}</p></div>
    <div v-else class="cn-in">
      <small class="hintline">{{ t('rd.mail.sub') }}</small>
      <form class="cn-setup-form" @submit.prevent="save" @input="st.msg = ''">
        <label class="cn-field">{{ t('rd.mail.host') }}<input v-model="st.mail.host" class="inp mono" type="text" spellcheck="false" placeholder="smtp.firma.example"></label>
        <label class="cn-field">{{ t('rd.mail.port') }}<input v-model.number="st.mail.port" class="inp mono" type="number" min="0" max="65535" :placeholder="t('rd.mail.port.ph')"></label>
        <div class="cn-field">{{ t('rd.mail.security') }}<span class="seg" role="radiogroup" :aria-label="t('rd.mail.security')"><button v-for="s in SECURITY" :key="s" type="button" role="radio" :aria-checked="String(st.mail.security === s)" @click="st.mail.security = s; st.msg = ''">{{ t('rd.mail.sec.' + s) }}</button></span></div>
        <label class="cn-field">{{ t('rd.mail.user') }}<input v-model="st.mail.user" class="inp mono" type="text" autocomplete="off" spellcheck="false"></label>
        <label class="cn-field cn-wide">{{ t('rd.mail.from') }}<input v-model="st.mail.from" class="inp" type="text" spellcheck="false" :placeholder="t('rd.mail.from.ph')"></label>
        <small class="hintline cn-wide">{{ st.password ? t('rd.mail.pw.set') : t('rd.mail.pw.none') }}</small>
        <p v-if="bench" class="hintline cn-wide">{{ t('ep.mx.mail.same.cn') }} <button type="button" class="link" @click="openSettings('server')">{{ t('settings.nav.server') }} › {{ t('rd.mail.h') }} ›</button></p>
        <div class="cn-row cn-wide"><span v-if="st.msg && !st.bad" class="note" role="status">{{ st.msg }}</span><span v-else></span><button type="submit" class="btn primary" :disabled="st.busy">{{ t('rd.mail.save') }}</button></div>
        <p v-if="st.msg && st.bad" class="err cn-wide" role="alert">{{ st.msg }}</p>
      </form>
      <form class="cn-form" @submit.prevent="test">
        <label class="cn-field">{{ t('rd.mail.test.to') }}<input v-model="st.to" class="inp" type="email" autocomplete="email" maxlength="200"></label>
        <button type="submit" class="btn" :disabled="st.busy || !st.to.trim() || !st.base || !st.base.mail || !st.base.mail.host">{{ t('rd.mail.test') }}</button>
      </form>
      <p v-if="st.tmsg && st.tbad" class="err" role="alert">{{ st.tmsg }}</p>
      <p v-else-if="st.tmsg" class="note" role="status">{{ st.tmsg }}</p>
    </div>
  </div>`,
};
