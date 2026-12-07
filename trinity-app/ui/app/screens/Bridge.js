import { t } from '../core/i18n.js';
import { isSetUp } from '../core/store.js';

// End of the explanation. Setup is its own flow; the person may also look around first (both in the footer, FlowFooter.js).
export default {
  setup() {
    return { t, isSetUp };
  },
  template: `
  <section class="screen">
    <div v-if="isSetUp()" class="frame center">
      <div class="eyebrow">{{ t('bridge.eyebrow') }}</div>
      <h3 class="slide-h">{{ t('bridge.done.title') }}</h3>
      <p class="slide-p">{{ t('bridge.done.text') }}</p>
    </div>
    <div v-else class="frame center">
      <div class="eyebrow">{{ t('bridge.eyebrow') }}</div>
      <h3 class="slide-h">{{ t('bridge.title') }}</h3>
      <p class="slide-p">{{ t('bridge.text') }}</p>
    </div>
  </section>`,
};
