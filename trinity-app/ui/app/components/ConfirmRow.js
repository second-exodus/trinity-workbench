import { ref, onMounted, nextTick } from 'vue';
import { t } from '../core/i18n.js';
import { useLayer } from '../core/layers.js';

/**
 * ConfirmRow — the question in the row itself (design standard D): „Wirklich löschen? Abbrechen · Löschen“.
 * Löschen = it is gone afterwards; for what only leaves a list pass the words of „Entfernen“ (ds.remove, ds.remove.ask).
 * The main button is destructive by default (in --bad); a third answer where there are three ways
 * („Mit Inhalt löschen · Nur Ordner · Abbrechen“). Esc = Abbrechen (core/layers.js). Focus starts on Abbrechen.
 *
 *   <ConfirmRow v-if="st.ask === r.id" @yes="remove(r)" @no="st.ask = ''" />
 *   <ConfirmRow :question="t('x.ask')" :yes="t('x.withContent')" :third="t('x.folderOnly')" @yes="…" @third="…" @no="…" />
 *
 *   question  default „Wirklich löschen?“ (a path in `backticks` is shown as code)    yes  default „Löschen“    no  default „Abbrechen“
 *   third     optional third answer (a plain button between the two)
 *   danger    false: the main button is a normal primary button (a question that destroys nothing)
 *   busy      the answer is running: buttons off
 * Events: yes, no, third.
 */
export default {
  props: {
    question: { type: String, default: '' },
    yes: { type: String, default: '' },
    no: { type: String, default: '' },
    third: { type: String, default: '' },
    danger: { type: Boolean, default: true },
    busy: Boolean,
  },
  emits: ['yes', 'no', 'third'],
  setup(props, { emit }) {
    const row = ref(null), cancel = ref(null);
    useLayer(() => true, () => emit('no'), { el: row });
    onMounted(() => nextTick(() => cancel.value && cancel.value.focus()));
    const parts = () => String(props.question || t('ds.delete.ask')).split(/`([^`]+)`/);
    return { t, row, cancel, parts };
  },
  template: `
  <div ref="row" class="confirm-row" role="alertdialog" :aria-label="question || t('ds.delete.ask')">
    <span class="confirm-q"><template v-for="(p, i) in parts()" :key="i"><code v-if="i % 2">{{ p }}</code><template v-else>{{ p }}</template></template></span>
    <button ref="cancel" class="btn sm" type="button" :disabled="busy" @click="$emit('no')">{{ no || t('ds.cancel') }}</button>
    <button v-if="third" class="btn sm" type="button" :disabled="busy" @click="$emit('third')">{{ third }}</button>
    <button class="btn sm primary" :class="{ bad: danger }" type="button" :disabled="busy" @click="$emit('yes')">{{ yes || t('ds.delete') }}</button>
  </div>`,
};
