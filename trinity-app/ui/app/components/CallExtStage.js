import { computed, onMounted, ref } from 'vue';
import { t } from '../core/i18n.js';
import { api } from '../core/api.js';
import { exts, loadExts, setExts, stageExt } from '../core/call-ext.js';
import CallExtFrame from './CallExtFrame.js';

/**
 * An extension on the stage of a call (design calls-v2.html, 15): everyone sees the same, because it sends its data
 * through the call, not as a picture. One that is not here (another project's own) or waits for a yes says so.
 */
export default {
  components: { CallExtFrame },
  props: { name: { type: String, required: true }, by: { type: String, default: '' } },
  setup(props) {
    onMounted(() => loadExts());
    const x = computed(() => exts.list.find(e => e.name === props.name) || null);
    const msg = ref('');
    async function yes() {
      try { const r = await api.callExtState(props.name, { on: true, yes: true }); if (r.ok) setExts(r.exts); else msg.value = r.error; } catch (e) { msg.value = e.message; }
    }
    const down = () => stageExt(props.name, false);
    return { t, x, exts, yes, down, msg };
  },
  template: `<div class="pcx-stage">
    <div class="pcx-stage-h"><span><b>{{ x ? x.title : name }}</b> · {{ by ? t('pcx.stage.by', { name: by }) : t('pcx.stage.all') }}</span>
      <button type="button" class="btn sm" @click="down">{{ t('pcx.unstage') }}</button></div>
    <CallExtFrame v-if="x && x.status === 'on'" :key="x.name" :ext="x" place="stage" />
    <div v-else class="pcx-stage-off">
      <p v-if="!exts.ready">{{ t('pcx.loading') }}</p>
      <p v-else-if="!x">{{ t('pcx.stage.missing', { name }) }}</p>
      <template v-else-if="x.status === 'ask'"><p>{{ t('pcx.stage.ask', { name: x.title }) }}</p><button type="button" class="btn primary" @click="yes">{{ t('pcx.yes') }}</button></template>
      <p v-else>{{ t('pcx.stage.offline', { name: x.title }) }}</p>
      <small v-if="msg" class="hint" role="alert">{{ msg }}</small>
    </div>
  </div>`,
};
