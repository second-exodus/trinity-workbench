import { reactive, onMounted } from 'vue';
import { t } from '../core/i18n.js';
import { api } from '../core/api.js';
import DialogShell from './DialogShell.js';
import StateLine from './StateLine.js';

/**
 * One list for the AI (a REGISTRY.md) to read: the file as Trinity wrote it. Read-only — Trinity writes it.
 *   <RegistryReader v-if="st.open" :file="st.open" @close="st.open = ''" />
 */
export default {
  components: { DialogShell, StateLine },
  props: { file: { type: String, required: true } },
  emits: ['close'],
  setup(props) {
    const st = reactive({ loading: true, error: '', text: '', current: true });
    onMounted(async () => {
      try { const r = await api.registryFile(props.file); st.text = r.text; st.current = r.current; } catch (e) { st.error = e.message; } finally { st.loading = false; }
    });
    return { st, t };
  },
  template: `
  <DialogShell :title="file" size="lg" @close="$emit('close')">
    <p class="hintline rg-ro">{{ t('rgy.readonly') }}<template v-if="!st.loading && !st.current"> · <span class="rg-st old"><i></i>{{ t('rgy.outdated') }}</span></template></p>
    <StateLine v-if="st.loading" loading />
    <p v-else-if="st.error" class="err" role="alert"><b>{{ st.error }}</b></p>
    <pre v-else class="tf-pre rg-pre">{{ st.text || t('rgy.empty') }}</pre>
    <template #foot><button class="btn" type="button" @click="$emit('close')">{{ t('rgy.close') }}</button></template>
  </DialogShell>`,
};
