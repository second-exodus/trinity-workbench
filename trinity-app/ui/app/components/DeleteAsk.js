import { t } from '../core/i18n.js';
import ConfirmRow from './ConfirmRow.js';

/**
 * DeleteAsk — the question before deleting, below the head of the page (it covers nothing), and what went wrong.
 * del comes from core/delete.js useDelete().
 *
 *   <DeleteAsk :del="del" :question="text" @yes="doDelete" />
 *   <DeleteAsk :del="del" :question="text" :third="t('del.onlyEntry')" :yes="t('del.file')" @yes="…" @third="…" />
 */
export default {
  components: { ConfirmRow },
  props: { del: { type: Object, required: true }, question: { type: String, default: '' }, third: { type: String, default: '' }, yes: { type: String, default: '' } },
  emits: ['yes', 'third'],
  setup() { return { t }; },
  template: `
  <div v-if="del.open || del.error" class="del-ask">
    <ConfirmRow v-if="del.open" :question="question" :third="third" :yes="yes || t('ds.delete')" :busy="del.busy" @yes="$emit('yes')" @third="$emit('third')" @no="del.open = false" />
    <p v-if="del.error" class="err" role="alert"><b>{{ t('del.err') }}</b> <span>{{ del.error }}</span></p>
  </div>`,
};
