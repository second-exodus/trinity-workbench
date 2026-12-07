import { reactive, onMounted } from 'vue';
import { t } from '../core/i18n.js';
import { api } from '../core/api.js';
import ConfirmRow from './ConfirmRow.js';

/**
 * Einstellungen › Connectoren › Kalender, je Person (design entwicklung/design/trinity-internal-rest-v1.html "H"):
 * the subscription link for Trinity's meetings (exists since 1.14) and, new, "Mein Kalender, nur Frei/Belegt": the ICS
 * address of one's own calendar (Outlook and Google offer one when a calendar is published; any provider works).
 * "Prüfen" lets the server read it now; then it reads it every 15 minutes and keeps only times. "Löschen" removes all.
 */
export default {
  components: { ConfirmRow },
  setup() {
    const st = reactive({ ask: false, url: '', saved: '', checked: '', ok: false, error: '', events: 0, busy: 0, msg: '', bad: false, working: false, link: null, linkMsg: '' });
    const why = e => (String(e || '').startsWith('calendar-') ? t('plat.busy.err.' + e) : t('pw.err.' + (e || 'server')));
    function fill(r) { Object.assign(st, { url: r.url || '', saved: r.url || '', checked: r.checked || '', ok: !!r.ok, error: r.error || '', events: r.events || 0, busy: r.busy || 0 }); }
    async function load() { const r = await api.workBusyCalendar().catch(() => ({ ok: false })); if (r && r.ok) fill(r.calendar); }
    onMounted(load);
    async function check() {
      st.working = true; st.msg = ''; st.bad = false;
      const r = await api.workSetBusyCalendar(st.url.trim()).catch(() => ({ ok: false, error: 'unreachable' }));
      st.working = false;
      if (!r.ok) { st.msg = why(r.error); st.bad = true; return; }
      fill(r.calendar);
    }
    async function remove() {
      st.working = true; st.msg = '';
      const r = await api.workSetBusyCalendar('').catch(() => ({ ok: false, error: 'unreachable' }));
      st.working = false;
      if (!r.ok) { st.msg = why(r.error); st.bad = true; return; }
      fill({}); st.msg = t('plat.busy.removed'); st.bad = false;
    }
    const when = iso => new Date(iso).toLocaleString([], { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
    async function showLink(renew = false) {
      const r = await api.workCalendarLink(renew).catch(() => ({ ok: false }));
      st.link = r.ok ? r.url : ''; st.linkMsg = r.ok ? '' : t('pw.err.' + (r.error || 'server'));
    }
    async function copyLink() { try { await navigator.clipboard.writeText(st.link); st.linkMsg = t('cal.link.copied'); } catch { st.linkMsg = t('copy.fail'); } }
    return { t, st, check, remove, when, why, showLink, copyLink };
  },
  template: `
  <div class="locks cn-box cn-cal">
    <h4>{{ t('plat.busy.h') }}<span>{{ t('plat.busy.sub') }}</span></h4>
    <div class="srow">
      <b>{{ t('plat.busy.link.h') }}</b>
      <small>{{ t('plat.busy.link.what') }}</small>
      <span class="ep-ctl"><button type="button" class="btn sm" :aria-expanded="String(st.link !== null)" @click="st.link === null ? showLink() : (st.link = null)">{{ t('cal.link') }}</button></span>
    </div>
    <div v-if="st.link !== null" class="cn-in">
      <code v-if="st.link" class="cal-url">{{ st.link }}</code>
      <span class="cal-row"><button v-if="st.link" type="button" class="btn sm" @click="copyLink">{{ t('cal.link.copy') }}</button><button type="button" class="link" @click="showLink(true)">{{ t('cal.link.renew') }}</button><small v-if="st.linkMsg" class="hintline">{{ st.linkMsg }}</small></span>
    </div>
    <form class="cn-in cn-cal-form" @submit.prevent="check">
      <label class="cn-field">{{ t('plat.busy.mine') }}
        <input v-model="st.url" class="inp mono" type="text" inputmode="url" autocomplete="off" spellcheck="false" :placeholder="t('plat.busy.ph')"></label>
      <small class="hintline">{{ t('plat.busy.how') }} {{ t('plat.busy.where') }}</small>
      <template v-if="st.saved && st.checked">
        <p v-if="st.ok" class="note" role="status">{{ t('plat.busy.ok', { time: when(st.checked), events: st.events, busy: st.busy }) }}</p>
        <p v-else class="err" role="alert">{{ t('plat.busy.failed', { time: when(st.checked), why: why(st.error) }) }}</p>
      </template>
      <p v-if="st.msg && st.bad" class="err" role="alert">{{ st.msg }}</p>
      <p v-else-if="st.msg" class="note" role="status">{{ st.msg }}</p>
      <div class="cn-row">
        <span></span>
        <span class="cn-save">
          <button v-if="st.saved && !st.ask" type="button" class="link" :disabled="st.working" @click="st.ask = true">{{ t('plat.busy.remove') }}</button>
          <button type="submit" class="btn primary" :disabled="st.working || !st.url.trim()">{{ st.working ? t('cn.checking') : t('plat.busy.check') }}</button>
        </span>
      </div>
      <ConfirmRow v-if="st.ask" :question="t('ep.mx.cal.ask')" :busy="st.working" @yes="st.ask = false; remove()" @no="st.ask = false" />
    </form>
  </div>`,
};
