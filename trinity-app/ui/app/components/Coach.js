import { ref, reactive, onMounted, onBeforeUnmount, nextTick, watch } from 'vue';
import { t, I18n } from '../core/i18n.js';
import { app } from '../core/store.js';
import { screen } from '../core/screen.js';

/**
 * Guided tour over the real home (after the explanation and the setup; design entwicklung/design/erklaerung-v2.html):
 * mark one place, explain it next to it, top left to bottom. Targets are found by data-coach and data-trinity
 * attributes, so the tour follows the layout; a place that is not there (on a phone, the parts before a platform, …)
 * is left out. It ends at any time: "Rundgang beenden", Esc (App.js) or a click beside the marked place.
 */
const ALL = [
  { sel: '[data-coach="here"]', key: 'here' },
  { sel: '[data-coach="parts"]', key: 'parts' },
  { sel: '[data-coach="live"]', key: 'live' },
  { sel: '[data-coach="tools"]', key: 'tools' },
  { sel: '[data-trinity="nav.overview"]', key: 'overview' },
  { sel: '[data-coach="next"]', key: 'next' },
  { sel: '[data-trinity="nav.ai"]', key: 'ai' },
  { sel: '[data-trinity="nav.brain"]', key: 'brain' },
  { sel: '[data-trinity="nav.memory"]', key: 'memory' },
  { sel: '[data-trinity="fokus.nav"]', key: 'fokus' },
  { sel: '[data-coach="settings"]', key: 'where' },
];
const shown = el => !!el && el.getClientRects().length > 0;

export default {
  setup() {
    const i = ref(0), tip = ref(null), nextBtn = ref(null);
    const STEPS = ALL.filter(s => shown(document.querySelector(s.sel)));
    const ring = reactive({ top: 0, left: 0, width: 0, height: 0 });
    const pos = reactive({ top: 0, left: 0 });

    function place() {
      const target = document.querySelector(STEPS[i.value].sel);
      const host = document.querySelector('.shell');
      if (!target || !host) return;
      // Rects are in zoomed pixels; CSS lengths are not (core/screen.js).
      const z = screen.zoom, pr = host.getBoundingClientRect(), r = target.getBoundingClientRect(), pad = 6;
      Object.assign(ring, { top: (r.top - pr.top) / z - pad, left: (r.left - pr.left) / z - pad, width: r.width / z + pad * 2, height: r.height / z + pad * 2 });
      // Next to tall narrow blocks and to anything in the sidebar on the left (the tip would cover what it explains),
      // otherwise below (or above when there is no room).
      const W = pr.width / z, H = pr.height / z, tw = Math.min(340, W - 24), th = tip.value?.offsetHeight || 170;
      let x, y;
      if ((ring.width < 240 && ring.height > 200) || ring.left + ring.width < 260) { x = ring.left + ring.width + 14; y = Math.min(ring.top + 24, H - th - 12); }
      else { y = ring.top + ring.height + 14; if (y + th > H - 12) y = ring.top - th - 14; x = ring.left + ring.width / 2 - tw / 2; }
      pos.left = Math.max(12, Math.min(x, W - tw - 12));
      pos.top = Math.max(12, y);
    }
    const go = async d => {
      if (i.value + d >= STEPS.length) { app.coachOn = false; return; }
      i.value = Math.max(0, i.value + d);
      await nextTick(); place();
    };
    watch(() => I18n.state.lang, () => nextTick(place));
    onMounted(async () => { await nextTick(); place(); nextBtn.value?.focus(); window.addEventListener('resize', place); });
    onBeforeUnmount(() => window.removeEventListener('resize', place));

    if (!STEPS.length) app.coachOn = false;
    return { t, i, STEPS, ring, pos, tip, nextBtn, go, end: () => { app.coachOn = false; } };
  },
  template: `
  <div v-if="STEPS.length" class="coach" @click.self="end">
    <div class="coach-ring" :style="{ top: ring.top + 'px', left: ring.left + 'px', width: ring.width + 'px', height: ring.height + 'px' }"></div>
    <div ref="tip" class="coach-tip" role="dialog" aria-modal="false" aria-labelledby="coach-title" :style="{ top: pos.top + 'px', left: pos.left + 'px' }">
      <div class="dots" role="img" :aria-label="t('coach.step', { n: i + 1, total: STEPS.length })"><i v-for="(s, j) in STEPS" :key="s.key" :class="{ on: j === i }"></i></div>
      <b id="coach-title">{{ t('coach.' + STEPS[i].key + '.t') }}</b>
      <p>{{ t('coach.' + STEPS[i].key + '.p') }}</p>
      <div class="coach-act">
        <button class="link" type="button" @click="end">{{ t('coach.skip') }}</button>
        <span style="flex:1"></span>
        <button class="btn" type="button" :style="{ visibility: i === 0 ? 'hidden' : 'visible' }" @click="go(-1)">{{ t('coach.back') }}</button>
        <button ref="nextBtn" class="btn primary" type="button" @click="go(1)">{{ i === STEPS.length - 1 ? t('coach.done') : t('coach.next') }}</button>
      </div>
    </div>
  </div>`,
};
