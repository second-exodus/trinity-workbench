import { ref, computed, onMounted, onBeforeUnmount, nextTick } from 'vue';
import { t } from '../core/i18n.js';
import { useLayer } from '../core/layers.js';
import { Icon } from './Icon.js';

/**
 * DialogShell — the one shell of a modal dialog (design standard E): the --e-dialog-* tokens of the look
 * (surface, one radius, one shadow), the scrim --scrim, centred. Head = title + ✕ (icon-btn), body, foot
 * with the actions on the right (main button last, i.e. far right). Esc closes it (core/layers.js; only the
 * top-most layer), so does a click on the scrim. Put it behind v-if; it lies over the whole window.
 *
 *   <DialogShell v-if="st.ask" :title="t('x.title')" size="md" @close="st.ask = false">
 *     <p class="p">…</p>
 *     <template #foot><button class="btn" @click="st.ask = false">{{ t('ssk.cancel') }}</button><button class="btn primary">…</button></template>
 *   </DialogShell>
 *
 *   title    the heading (also the dialog's accessible name)
 *   size     sm 420 · md 620 · lg 780 · wide 1180 · tall (wide and nearly the window's height: the Bühne) · full
 *   dismiss  false: a forced decision — no ✕, Esc and the scrim do nothing (BlockWriteAsk)
 *   role     'dialog' (default) or 'alertdialog' for a question that needs an answer
 *   closeLabel  what the ✕ says when „Schließen“ is too little (the Bühne)
 * Events: close. Slots: default (body), head (instead of the title, the ✕ stays), foot.
 */
const SIZES = ['sm', 'md', 'lg', 'wide', 'tall', 'full'];
let seq = 0;

export default {
  components: { Icon },
  props: {
    title: { type: String, default: '' },
    size: { type: String, default: 'sm' },
    dismiss: { type: Boolean, default: true },
    role: { type: String, default: 'dialog' },
    closeLabel: { type: String, default: '' },
  },
  emits: ['close'],
  setup(props, { emit }) {
    const box = ref(null);
    const id = 'dlg-' + (++seq);
    const cls = computed(() => 'dlg-' + (SIZES.includes(props.size) ? props.size : 'sm'));
    const close = () => { if (props.dismiss) emit('close'); };
    useLayer(() => true, close, { el: box, esc: props.dismiss });
    // focus moves into the dialog and back to where it was when it closes
    let before = null;
    onMounted(() => {
      before = document.activeElement;
      nextTick(() => {
        const el = box.value;
        if (!el) return;
        const first = el.querySelector('[autofocus], .dlg-b input, .dlg-b select, .dlg-b textarea, .dlg-f .btn.primary, .dlg-f .btn');
        (first || el).focus();
      });
    });
    onBeforeUnmount(() => { if (before && before.focus && document.contains(before)) before.focus(); });
    return { t, box, id, cls, close };
  },
  template: `
  <Teleport to="body">
    <div class="dlg-scrim" @click.self="close">
      <div ref="box" class="dlg" :class="cls" :role="role" aria-modal="true" :aria-labelledby="$slots.head ? null : id + '-h'" :aria-label="$slots.head ? title : null" tabindex="-1">
        <div class="dlg-h">
          <slot name="head"><b :id="id + '-h'">{{ title }}</b></slot>
          <button v-if="dismiss" class="icon-btn" type="button" :aria-label="closeLabel || t('ds.close')" :title="closeLabel || t('ds.close')" @click="close"><Icon name="close" /></button>
        </div>
        <div class="dlg-b"><slot /></div>
        <div v-if="$slots.foot" class="dlg-f"><slot name="foot" /></div>
      </div>
    </div>
  </Teleport>`,
};
