import { computed } from 'vue';
import { t } from '../core/i18n.js';
import { weightOf, choiceOf } from '../core/weights.js';

/** The weight of an item as a small badge on its card: "Pflicht · blockiert", "Empfohlen"; nothing when optional. */
export default {
  props: { k: { type: String, required: true }, w: { type: Object, default: null } },
  setup(props) {
    const c = computed(() => choiceOf(props.w || weightOf(props.k)));
    return { t, c };
  },
  template: `<span v-if="c !== 'may'" class="wt-badge" :class="c" :title="t('wt.badge.title')">{{ t('wt.c.' + c) }}</span>`,
};
