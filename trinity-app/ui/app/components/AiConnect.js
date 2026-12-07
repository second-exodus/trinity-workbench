import { reactive, onMounted } from 'vue';
import { t } from '../core/i18n.js';
import { api } from '../core/api.js';
import { openSettings } from '../core/store.js';

/**
 * No AI connection in this project yet, in a chat of the workbench (Block bauen, Theme bauen, Puzzle-Bild, Mit Trinity
 * bearbeiten; design entwicklung/design/seiten-mit-ki.html, F2 yes): connect right here. One button per subscription
 * template (Claude-Abo, Copilot: the CLI on this computer, no key), the same as Einstellungen › KI › „+ Verbindung“
 * with the template unchanged: saved in the project (one commit, like there) and checked at once. „Andere ›“ opens
 * Einstellungen › KI for keys and own addresses. emit('connected', id) when the check says it works.
 */
export default {
  emits: ['connected'],
  setup(props, { emit }) {
    const st = reactive({ tpls: [], busy: '', msg: '', bad: false, install: '' });
    onMounted(async () => {
      try { const r = await api.ai(); st.tpls = (r.templates || []).filter(x => x.access === 'subscription'); } catch { st.tpls = []; }
    });
    async function connect(tpl) {
      if (st.busy) return;
      st.busy = tpl.template; st.msg = ''; st.bad = false; st.install = '';
      try {
        const c = { name: '', provider: '', access: 'key', via: 'openai-compatible', url: '', command: '', key: '', model: '', ...JSON.parse(JSON.stringify(tpl)) };
        for (const k of ['template', 'install', 'models']) delete c[k];
        const r = await api.aiSave(c, null, true);
        if (!r.ok) { st.msg = t('aico.err', { e: r.error || '?' }); st.bad = true; return; }
        const k = await api.aiCheck(r.connection.id);
        if (k.ok && k.status === 'ok') { st.msg = t('aico.ok', { name: r.connection.name }); emit('connected', r.connection.id); return; }
        // saved, but not working yet (the program is missing or not signed in): say how to go on
        st.msg = t('aico.not', { name: r.connection.name }); st.bad = true; st.install = tpl.install || '';
      } catch (e) { st.msg = t('aico.err', { e: e.message || '?' }); st.bad = true; } finally { st.busy = ''; }
    }
    return { t, st, connect, openSettings };
  },
  template: `
  <div class="bc-none aico-connect" role="group" :aria-label="t('aico.none')">
    <span>{{ t('aico.none') }}</span>
    <span class="aico-btns">
      <button v-for="x in st.tpls" :key="x.template" type="button" class="btn sm" :disabled="!!st.busy" @click="connect(x)">{{ st.busy === x.template ? t('aico.busy') : t('aico.connect', { name: x.name }) }}</button>
      <button type="button" class="link accent" @click="openSettings('ai')">{{ t('aico.other') }} ›</button>
    </span>
    <p v-if="st.msg" :class="st.bad ? 'err' : 'hintline'" role="status">{{ st.msg }} <a v-if="st.install" :href="st.install" target="_blank" rel="noopener">{{ t('aico.install') }} ↗</a> <button v-if="st.bad" type="button" class="link" @click="openSettings('ai')">{{ t('settings.nav.ai') }} ›</button></p>
  </div>`,
};
