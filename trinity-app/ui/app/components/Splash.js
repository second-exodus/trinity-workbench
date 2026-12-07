import { ref, onMounted, onBeforeUnmount } from 'vue';
import { t } from '../core/i18n.js';
import { app } from '../core/store.js';
import Wordmark from './Wordmark.js';

/**
 * Splash on every start: the wordmark animation plays over the opened screen, then the
 * layer fades away. A click or any key skips it.
 */
export default {
  components: { Wordmark },
  setup() {
    const leaving = ref(false);
    let timer = null;
    function finish() {
      if (leaving.value) return;
      leaving.value = true;
      timer = setTimeout(() => { app.splash = false; }, 500);
    }
    const onKey = () => finish();
    onMounted(() => document.addEventListener('keydown', onKey));
    onBeforeUnmount(() => { document.removeEventListener('keydown', onKey); clearTimeout(timer); });
    return { t, leaving, finish };
  },
  template: `
  <div class="splash" :class="{ leaving }" role="presentation" @click="finish">
    <Wordmark play @done="finish" />
  </div>`,
};
