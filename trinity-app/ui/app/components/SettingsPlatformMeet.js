import { reactive, onMounted } from 'vue';
import { t } from '../core/i18n.js';
import { api } from '../core/api.js';
import StateLine from './StateLine.js';

/**
 * Einstellungen › Connectoren › Plattform einrichten, for an admin (design entwicklung/design/trinity-internal-rest-v1.html
 * "H" and "I"):
 *   Kalender — whether the server may read calendar addresses inside the company network (off: otherwise anyone could
 *   make the server fetch internal pages).
 *   Calls — Direkt (up to 5, nothing to install) · Automatisch (direct up to 5, from the 6th person LiveKit) · LiveKit
 *   (address here, key and secret in the server's environment) · Jitsi (own Jitsi server, embedded) · Link (Teams, Zoom …).
 *   The server refuses what cannot run (e.g. LiveKit without keys) and says why.
 */
const ADAPTERS = ['direct', 'auto', 'livekit', 'jitsi', 'link'];
export default {
  components: { StateLine },
  setup() {
    const st = reactive({ loading: true, error: '', allowInternal: false, calls: { adapter: 'direct', link: '', livekit: '', jitsi: '' }, keys: { livekitKeys: false, jitsiKeys: false },
      busy: false, saved: '', saveError: '', details: '' });
    function fill(s) {
      st.allowInternal = !!(s.calendar && s.calendar.allowInternal);
      const c = s.calls || {};
      st.calls = { adapter: c.adapter || 'direct', link: c.link || '', livekit: (c.livekit && c.livekit.url) || '', jitsi: (c.jitsi && c.jitsi.url) || '' };
      st.keys = (s.setup && s.setup.calls) || { livekitKeys: false, jitsiKeys: false };
    }
    async function load() {
      try {
        const r = await api.platformSettings();
        if (!r.ok) { st.error = r.error; return; }
        fill(r.settings);
      } catch { st.error = 'unreachable'; } finally { st.loading = false; }
    }
    onMounted(load);
    async function save(part) {
      st.busy = true; st.saved = ''; st.saveError = ''; st.details = '';
      const body = part === 'calendar' ? { calendar: { allowInternal: st.allowInternal } }
        : { calls: { adapter: st.calls.adapter, link: st.calls.link, livekit: { url: st.calls.livekit }, jitsi: { url: st.calls.jitsi } } };
      const r = await api.workMeetSettings(body).catch(() => ({ ok: false, error: 'unreachable' }));
      st.busy = false;
      if (r.ok) { fill(r.settings); st.saved = part; } else { st.saveError = part; st.details = r.error === 'calls-setup' ? t('plat.media.err.setup') + ' ' + (r.details || []).join(' ') : t('pw.err.' + (r.error || 'server')); }
    }
    const needsLivekit = () => ['livekit', 'auto'].includes(st.calls.adapter);
    return { t, st, save, ADAPTERS, needsLivekit };
  },
  template: `
  <div class="ep-stack">
    <div class="locks cn-box">
      <h4>{{ t('plat.busy.admin.h') }}<span>{{ t('ep.mx.cn.forall') }}</span></h4>
      <StateLine v-if="st.loading" loading />
      <div v-else-if="st.error" class="cn-in"><p class="err" role="alert">{{ t('cn.setup.err.' + st.error) }}</p></div>
      <template v-else>
        <div class="srow">
          <b>{{ t('plat.busy.admin.internal') }}</b>
          <small>{{ t('plat.busy.admin.why') }}</small>
          <span class="ep-ctl"><button class="cb" type="button" role="checkbox" :aria-checked="String(st.allowInternal)" :aria-label="t('plat.busy.admin.internal')" @click="st.allowInternal = !st.allowInternal; st.saved = ''"></button></span>
        </div>
        <div class="cn-in">
          <p v-if="st.saveError === 'calendar'" class="err" role="alert">{{ st.details }}</p>
          <div class="cn-row"><span></span><span class="cn-save"><small v-if="st.saved === 'calendar'" class="note" role="status">{{ t('cn.setup.saved') }}</small><button type="button" class="btn primary" :disabled="st.busy" @click="save('calendar')">{{ t('cn.setup.save') }}</button></span></div>
        </div>
      </template>
    </div>
    <div v-if="!st.loading && !st.error" class="locks cn-box">
      <h4>{{ t('plat.media.h') }}<span>{{ t('plat.media.' + st.calls.adapter) }}</span></h4>
      <div class="cn-in cn-calls">
        <small class="hintline">{{ t('plat.media.what') }}</small>
        <span class="seg" role="radiogroup" :aria-label="t('plat.media.h')">
          <button v-for="a in ADAPTERS" :key="a" type="button" role="radio" :aria-checked="String(st.calls.adapter === a)" @click="st.calls.adapter = a; st.saved = ''">{{ t('plat.media.' + a) }}</button>
        </span>
        <small class="hintline">{{ t('plat.media.' + st.calls.adapter + '.what') }}</small>
        <label v-if="needsLivekit()" class="cn-field">{{ t('plat.media.livekit.url') }}<input v-model="st.calls.livekit" class="inp mono" type="text" inputmode="url" spellcheck="false" placeholder="wss://livekit.firma.example"></label>
        <p v-if="needsLivekit() && !st.keys.livekitKeys" class="err">{{ t('plat.media.keys.missing') }}</p>
        <small v-else-if="needsLivekit()" class="hintline">{{ t('plat.media.keys.ok') }}</small>
        <label v-if="st.calls.adapter === 'jitsi'" class="cn-field">{{ t('plat.media.jitsi.url') }}<input v-model="st.calls.jitsi" class="inp mono" type="text" inputmode="url" spellcheck="false" placeholder="https://meet.firma.example"></label>
        <small v-if="st.calls.adapter === 'jitsi'" class="hintline">{{ st.keys.jitsiKeys ? t('plat.media.jitsi.token') : t('plat.media.jitsi.open') }}</small>
        <label v-if="st.calls.adapter === 'link'" class="cn-field">{{ t('plat.media.link.url') }}<input v-model="st.calls.link" class="inp mono" type="text" inputmode="url" spellcheck="false" placeholder="https://…"></label>
        <p v-if="st.saveError === 'calls'" class="err" role="alert">{{ st.details }}</p>
        <div class="cn-row"><span></span><span class="cn-save"><small v-if="st.saved === 'calls'" class="note" role="status">{{ t('cn.setup.saved') }}</small><button type="button" class="btn primary" :disabled="st.busy" @click="save('calls')">{{ t('cn.setup.save') }}</button></span></div>
      </div>
    </div>
  </div>`,
};
