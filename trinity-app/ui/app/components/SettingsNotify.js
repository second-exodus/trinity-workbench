import { reactive, computed, onMounted } from 'vue';
import { t, I18n } from '../core/i18n.js';
import { api } from '../core/api.js';
import { loadBells } from '../core/notify.js';

/**
 * Einstellungen › Connectoren › Benachrichtigungen (Reden B, design entwicklung/design/trinity-internal-rest-v1.html):
 * per person, what reaches them and how — a table of events × In Trinity / Systemmeldung / Mail, wenn Trinity zu ist.
 * The mail column only when the company set up a mail server on the platform (Plattform einrichten › Mail-Server).
 * Mail at the earliest after 10 minutes unread (or at once, or after an hour), gathered in one mail; "Nicht stören"
 * holds mails too. Kept on the server (GET/PUT /me/notifications); every change is saved at once, with the language,
 * the time zone and this workbench's address for the link in the mail.
 * 1.60 Mitteilungen: a fourth column „In der Liste“ (list: the entry stays 30 days in the bell and on Ich ›
 * Mitteilungen, on from the start) and the row „Neue Version eines übernommenen Puzzles“ (update) — both only when the
 * server knows them (an older one sends neither).
 */
const EVENTS = ['mention', 'direct', 'missed', 'invite', 'review', 'channel', 'update', 'results'];
const WAYS = ['app', 'system', 'mail', 'list'];
const AFTER = [10, 0, 60];

export default {
  setup() {
    const st = reactive({ loading: true, error: '', s: null, msg: '', bad: false, busy: false });
    async function load() {
      try {
        const r = await api.redenNotifications();
        if (r.ok) Object.assign(st, { s: r.settings, error: '' }); else st.error = r.error || 'server';
      } catch { st.error = 'unreachable'; }
      st.loading = false;
    }
    onMounted(load);
    const known = e => !!(st.s && st.s.events && st.s.events[e]);
    const events = computed(() => EVENTS.filter(known));
    const hasList = computed(() => events.value.some(e => typeof st.s.events[e].list === 'boolean'));
    const ways = computed(() => WAYS.filter(w => (w !== 'mail' || (st.s && st.s.mail)) && (w !== 'list' || hasList.value)));
    let timer = null;
    function later() { clearTimeout(timer); timer = setTimeout(save, 500); }
    async function save() {
      if (!st.s) return;
      st.busy = true; st.msg = ''; st.bad = false;
      const { mail, ...body } = st.s;
      let tz = '';
      try { tz = Intl.DateTimeFormat().resolvedOptions().timeZone || ''; } catch { /* none */ }
      const r = await api.redenSaveNotifications({ ...body, lang: I18n.state.lang, ...(tz ? { tz } : {}), link: location.origin }).catch(() => ({ ok: false }));
      st.busy = false;
      if (r.ok) { st.s = r.settings; st.msg = t('rd.n.saved'); loadBells(true); } else { st.msg = t('rd.n.err.' + (r.error === 'invalid' ? 'invalid' : 'server')); st.bad = true; }
    }
    async function flip(e, w) {
      const on = !(st.s.events[e][w] ?? (w === 'list'));
      st.s.events[e][w] = on;
      // a Systemmeldung needs the browser's permission once
      if (on && w === 'system' && typeof Notification !== 'undefined' && Notification.permission === 'default') await Notification.requestPermission().catch(() => {});
      later();
    }
    const blocked = computed(() => typeof Notification !== 'undefined' && Notification.permission === 'denied' && st.s && events.value.some(e => st.s.events[e].system));
    const isOn = (e, w) => !!(st.s.events[e][w] ?? (w === 'list'));
    function after(n) { st.s.mailAfter = n; later(); }
    return { t, st, events, ways, AFTER, flip, after, later, blocked, isOn };
  },
  template: `
  <div class="cn-setup rd-n">
    <b>{{ t('rd.n.h') }}</b>
    <small class="hintline">{{ t('rd.n.sub') }}</small>
    <p v-if="st.loading" class="p">{{ t('pf.loading') }}</p>
    <p v-else-if="st.error" class="p cn-err" role="alert">{{ t('rd.n.err.' + (st.error === 'not-connected' ? 'not-connected' : 'server')) }}</p>
    <template v-else>
      <div class="rd-ntab" role="table" :aria-label="t('rd.n.h')" :style="{ '--rd-cols': ways.length }">
        <div class="rd-nrow head" role="row"><span role="columnheader"></span><span v-for="w in ways" :key="w" role="columnheader">{{ t('rd.n.way.' + w) }}</span></div>
        <div v-for="e in events" :key="e" class="rd-nrow" role="row">
          <span role="rowheader">{{ t('rd.n.ev.' + e) }}<small v-if="e === 'channel'">{{ t('rd.n.ev.channel.sub') }}</small></span>
          <span v-for="w in ways" :key="w" role="cell"><button class="sw" type="button" role="switch" :aria-checked="String(isOn(e, w))" :aria-label="t('rd.n.ev.' + e) + ' · ' + t('rd.n.way.' + w)" @click="flip(e, w)"></button></span>
        </div>
      </div>
      <p v-if="blocked" class="p cn-err">{{ t('rd.n.blocked') }}</p>
      <template v-if="st.s.mail">
        <div class="rd-nmail">
          <span>{{ t('rd.n.after') }}</span>
          <span class="seg" role="group" :aria-label="t('rd.n.after')"><button v-for="n in AFTER" :key="n" type="button" :aria-pressed="String(st.s.mailAfter === n)" @click="after(n)">{{ t('rd.n.after.' + n) }}</button></span>
        </div>
        <label class="cn-field">{{ t('rd.n.email') }}<input v-model="st.s.email" class="inp" type="email" autocomplete="email" maxlength="200" :placeholder="t('rd.n.email.ph')" @change="later"></label>
        <small class="hintline">{{ t('rd.n.mail.how') }}</small>
      </template>
      <small v-else class="hintline">{{ t('rd.n.nomail') }}</small>
      <p v-if="st.msg" class="share-msg" :class="{ bad: st.bad }" role="status">{{ st.msg }}</p>
    </template>
  </div>`,
};
