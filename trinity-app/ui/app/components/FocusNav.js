import { computed, onMounted } from 'vue';
import { t } from '../core/i18n.js';
import { app } from '../core/store.js';
import { fokus, loadFokus, leftNow, fmt, total, profileOf } from '../core/focus.js';

/**
 * Fokus at the bottom of the navigation (screens/Home.js): time, phase and rounds; a click opens the timer page.
 * Without a running timer it shows the active profile and its focus time.
 */
export default {
  setup() {
    onMounted(() => { if (!fokus.ready) loadFokus(); });
    const p = computed(() => profileOf());
    const frac = computed(() => { void fokus.tick; return fokus.state.idle ? 0 : 1 - leftNow() / total(); });
    const time = computed(() => { void fokus.tick; return fmt(leftNow()); });
    const open = () => { app.homeTab = 'fokus'; };
    return { t, fokus, p, frac, time, open, app };
  },
  template: `
  <button v-if="fokus.ready && p" type="button" class="fk-nav" data-trinity="fokus.nav" :class="{ on: app.homeTab === 'fokus', run: fokus.state.running }" :aria-label="t('fk.open')" @click="open">
    <span class="fk-nav-t"><b>{{ time }}</b><small>{{ fokus.state.idle ? p.name : t('fk.ph.' + fokus.state.phase) }}</small></span>
    <span class="fk-bar"><i :style="{ width: (frac * 100) + '%' }"></i></span>
    <span class="fk-nav-r">
      <span class="fk-dots" aria-hidden="true"><i v-for="n in p.rounds" :key="n" :class="{ done: !fokus.state.idle && n <= fokus.state.round }"></i></span>
      <span>{{ fokus.state.idle ? t('fk.title') : t('fk.round', { n: fokus.state.round, of: p.rounds }) }}</span>
    </span>
  </button>`,
};
