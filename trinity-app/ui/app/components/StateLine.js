import { t } from '../core/i18n.js';

/**
 * StateLine — the one line for „Lädt …“ and for an empty list (design standard D), at the place of the
 * content and inside the list's frame. It is the class .tf-empty; inside a list box (.ag-list, .locks)
 * it sits flush; on its own (a page without a box) pass framed and it gets the list's frame. Text only — the page says what
 * the emptiness means („nichts gefunden“ ≠ „noch nichts da“).
 *
 *   <StateLine v-if="st.loading" loading />
 *   <StateLine v-else-if="!shown.length" :text="st.q ? t('rl.none') : t('rl.empty')" framed />
 *   or the plain markup: <p class="tf-empty">…</p>
 */
export default {
  props: { text: { type: String, default: '' }, loading: Boolean, framed: Boolean },
  setup() { return { t }; },
  template: `<p class="tf-empty" :class="{ framed }" :role="loading ? 'status' : null" :aria-busy="loading ? 'true' : null">{{ loading && !text ? t('ds.loading') : text }}<slot /></p>`,
};
