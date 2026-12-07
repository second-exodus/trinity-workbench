import { onBeforeUnmount, ref, watch } from 'vue';
import { t } from '../core/i18n.js';
import { extFrame, dropExtFrame } from '../core/call-ext.js';

/**
 * One extension of a call in its sealed frame (core/call-ext.js → extFrame). The frame is made once per extension and
 * place; data, people and lines go in as messages, so it keeps its own state while the call runs.
 */
export default {
  props: { ext: { type: Object, required: true }, place: { type: String, default: 'side' } },
  setup(props) {
    const err = ref('');
    let cur = null;
    const make = () => {
      if (cur) dropExtFrame(cur.id);
      cur = extFrame(props.ext, props.place, { onError: m => { err.value = m === 'send' ? t('pcx.err.send') : m === 'tasks' ? t('pcx.err.tasks') : t('pcx.err.frame', { msg: m }); } });
      return cur;
    };
    const f = ref(make());
    watch(() => props.ext.name + props.ext.html, () => { f.value = make(); });
    onBeforeUnmount(() => { if (cur) dropExtFrame(cur.id); });
    return { f, err, t };
  },
  template: `<div class="pcx-frame" :class="'pcx-at-' + place">
    <iframe sandbox="allow-scripts" :data-frame="f.id" :srcdoc="f.srcdoc" :title="ext.title"></iframe>
    <p v-if="err" class="pcx-err" role="status">{{ err }}</p>
  </div>`,
};
