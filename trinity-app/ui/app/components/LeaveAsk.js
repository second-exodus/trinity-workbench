import { t } from '../core/i18n.js';
import { leave, answerLeave } from '../core/leave.js';
import DialogShell from './DialogShell.js';

/**
 * LeaveAsk — the one question before unsaved changes are lost (core/leave.js, design standard D):
 * „Änderungen verwerfen? Verwerfen · Weiter bearbeiten“. Mounted once in App.js; Esc, ✕ and the scrim
 * mean „Weiter bearbeiten“.
 */
export default {
  components: { DialogShell },
  setup() { return { t, leave, answerLeave }; },
  template: `
  <DialogShell v-if="leave.asking" :title="t('ds.leave.title')" size="sm" role="alertdialog" @close="answerLeave(false)">
    <p class="p">{{ t('ds.leave.text') }}</p>
    <template #foot>
      <button class="btn" type="button" autofocus @click="answerLeave(false)">{{ t('ds.leave.stay') }}</button>
      <button class="btn primary bad" type="button" @click="answerLeave(true)">{{ t('ds.leave.discard') }}</button>
    </template>
  </DialogShell>`,
};
