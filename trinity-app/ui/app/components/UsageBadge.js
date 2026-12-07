import { computed } from 'vue';
import { t } from '../core/i18n.js';
import { onLive } from '../core/live.js';
import { usage, usageOf, loadUsage } from '../core/usage.js';

/** How often an item was used, as a small count on its card: "14×", or "nie genutzt"; nothing before the first run. */
export default {
  props: { k: { type: String, required: true } },
  setup(props) {
    const n = computed(() => usageOf(props.k));
    onLive(() => loadUsage(true));
    return { t, n, usage };
  },
  template: `<span v-if="n !== null" class="use-badge" :class="{ never: !n }" :title="n ? t('use.title', { n, days: usage.days, runs: usage.runs }) : t('use.never.title', { days: usage.days })">{{ n ? t('use.n', { n }) : t('use.never') }}</span>`,
};
