import { reactive, onMounted } from 'vue';
import { t } from '../core/i18n.js';
import { api } from '../core/api.js';

/**
 * Willkommen: asks once (per project folder, on this machine) whether the workbench starts by itself when the folder
 * is opened (engine/lib/autostart.js). Yes switches Einstellungen › Start on, No only notes that it asked.
 * Not shown off Windows, nor when it was answered or set before.
 */
export default {
  setup() {
    const st = reactive({ show: false, project: '', scope: 'this', busy: false, done: '' });
    onMounted(async () => {
      try { const r = await api.start(); st.project = r.project; st.show = r.supported && !r.asked && r.mode === 'off'; } catch { /* no question */ }
    });
    async function answer(yes) {
      if (st.busy) return;
      st.busy = true;
      try {
        const r = yes ? await api.startSet({ mode: st.scope }) : await api.startAsked();
        st.done = r.ok === false ? t('ast.fail') : t(yes ? 'ast.ask.yesDone' : 'ast.ask.noDone');
      } catch { st.done = t('ast.fail'); }
      st.busy = false;
    }
    return { t, st, answer };
  },
  template: `
  <div v-if="st.show" class="stt-ask" role="group" :aria-label="t('ast.ask.head')">
    <template v-if="!st.done">
      <b>{{ t('ast.ask.head') }}</b>
      <p>{{ t('ast.ask.text', { dir: st.project }) }}</p>
      <div class="seg" role="radiogroup" :aria-label="t('ast.mode')">
        <button type="button" role="radio" :aria-checked="String(st.scope === 'this')" @click="st.scope = 'this'">{{ t('ast.mode.this') }}</button>
        <button type="button" role="radio" :aria-checked="String(st.scope === 'sub')" @click="st.scope = 'sub'">{{ t('ast.mode.sub') }}</button>
      </div>
      <div class="stt-acts">
        <button class="btn" type="button" :disabled="st.busy" @click="answer(false)">{{ t('ast.ask.no') }}</button>
        <button class="btn primary" type="button" :disabled="st.busy" @click="answer(true)">{{ t('ast.ask.yes') }}</button>
      </div>
    </template>
    <p v-else aria-live="polite">{{ st.done }}</p>
  </div>`,
};
