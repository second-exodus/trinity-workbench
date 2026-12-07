import { reactive, computed, onMounted } from 'vue';
import { t } from '../core/i18n.js';
import { api } from '../core/api.js';
import { app } from '../core/store.js';
import { platform, loadConnection } from '../core/platform.js';
import { sv, openFlow, loadServerSetup } from '../core/server-setup.js';
import ServerSetupFlow from '../components/ServerSetupFlow.js';
import SettingsServerSetup from '../components/SettingsServerSetup.js';

/**
 * The Installer (T-IB1K, design trinity-design/screens/anmeldung/installer.html, accepted 2026-11-26): a bench on the
 * server, opened through the link the terminal shows (engine/lib/installer.js). No setup, no explanation: straight at
 * the slide „Wie einrichten?“ of „Server einrichten“ — the same flow as in the Internal (ServerSetupFlow.js), with the
 * slides only the Installer has (address, database, sign-in into the config file and a restart). Closed with ✕: the
 * overview (SettingsServerSetup.js, its „Geführt einrichten“ opens the flow again) and „Fertig“. Fertig ends the Installer: the subscription
 * signs out, the Installer too, the process ends; the page then names the Internal's address.
 */
let opened = false;   // the flow opens by itself once per page

export default {
  components: { ServerSetupFlow, SettingsServerSetup },
  setup() {
    const st = reactive({ busy: false, err: '', checked: false });
    const ready = computed(() => !!(platform.url && platform.me && platform.me.role === 'admin' && sv.loaded));
    async function load() {
      await loadConnection();
      await loadServerSetup();
      st.checked = true;
      if (ready.value && !opened && !sv.ended) { opened = true; openFlow(); sv.flow.i = 1; }
    }
    async function reconnect() {
      st.busy = true; st.err = '';
      try { const r = await api.benchConnect(); if (!r.ok) st.err = r.error || 'unreachable'; await load(); }
      catch { st.err = 'unreachable'; } finally { st.busy = false; }
    }
    async function finish() {
      st.busy = true;
      try { const r = await api.benchFinish(); sv.ended = { url: (r && r.url) || '' }; }
      catch { st.err = 'unreachable'; } finally { st.busy = false; }
    }
    onMounted(load);
    const host = computed(() => (app.bench && app.bench.host) || '');
    return { t, st, sv, ready, reconnect, finish, host };
  },
  template: `
  <section class="inst">
    <div v-if="sv.ended" class="inst-card" role="status">
      <h2 class="inst-h">{{ t('inst.done.h') }}</h2>
      <p>{{ t('inst.done.p') }}</p>
      <p v-if="sv.ended.url" class="inst-url"><span>{{ t('inst.done.url') }}</span> <a :href="sv.ended.url" target="_blank" rel="noopener">{{ sv.ended.url }}</a></p>
      <p class="hintline">{{ t('inst.done.close') }}</p>
    </div>
    <ServerSetupFlow v-else-if="sv.flow.on" />
    <div v-else-if="ready" class="inst-over">
      <div class="inst-top"><h2 class="inst-h">{{ t('sv.nav') }}<span v-if="host"> · {{ host }}</span></h2>
        <button type="button" class="btn primary" :disabled="st.busy" @click="finish">{{ t('inst.finish') }}</button></div>
      <SettingsServerSetup />
    </div>
    <div v-else-if="st.checked" class="inst-card" role="alert">
      <h2 class="inst-h">{{ t('inst.off.h') }}</h2>
      <p>{{ t('inst.off.p') }}</p>
      <p v-if="st.err" class="err">{{ t('inst.off.err', { error: st.err }) }}</p>
      <div class="row"><button type="button" class="btn primary" :disabled="st.busy" @click="reconnect">{{ t('inst.off.retry') }}</button></div>
    </div>
  </section>`,
};
