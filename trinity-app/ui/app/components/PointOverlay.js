import { ref, computed, watch, onMounted, onBeforeUnmount } from 'vue';
import { t } from '../core/i18n.js';
import { point, nextPoint, prevPoint, stopPoint, startAnchors } from '../core/point.js';
import { screen } from '../core/screen.js';
import { useLayer } from '../core/layers.js';

/**
 * Trinity shows something in the app (core/point.js): an outline around the element and her speech bubble
 * beside it, step by step ("Weiter", Esc or a click elsewhere ends it). The outline follows the element while
 * the page scrolls or changes; the rest of the page is dimmed a little.
 */
const MARK = '<svg viewBox="46 27 164 164" aria-hidden="true"><polygon points="128,44 53,173.9 203,173.9" fill="currentColor"/></svg>';

export default {
  setup() {
    const box = ref(null), bubble = ref({ left: 0, top: 0, side: 'right' }), bub = ref(null);
    let raf = 0;
    const step = computed(() => point.steps[point.at] || null);
    // window coordinates are zoomed on big screens (core/screen.js): divided back into CSS pixels
    function place() {
      raf = 0;
      const el = point.el;
      if (!el || !el.isConnected) { box.value = null; return; }
      const z = screen.zoom || 1, r = el.getBoundingClientRect();
      const b = { left: r.left / z - 6, top: r.top / z - 6, width: r.width / z + 12, height: r.height / z + 12 };
      box.value = b;
      const W = innerWidth / z, H = innerHeight / z, bw = Math.min(300, W - 24);
      const right = b.left + b.width + 14, fitsRight = right + bw < W - 8;
      const left = fitsRight ? right : Math.max(12, b.left - bw - 14);
      const below = b.top + b.height + 12;
      const side = fitsRight ? 'right' : b.left - bw - 14 > 8 ? 'left' : 'below';
      bubble.value = side === 'below' ? { left: Math.min(Math.max(12, b.left), W - bw - 12), top: Math.min(below, H - 190), side } : { left, top: Math.min(Math.max(12, b.top), H - 190), side };
    }
    const follow = () => { if (!raf) raf = requestAnimationFrame(place); };
    let ro = null;
    watch(() => point.el, el => { if (ro) ro.disconnect(); if (el) { ro = new ResizeObserver(follow); ro.observe(el); } follow(); });
    const key = e => {
      if (point.at < 0) return;
      if (e.key === 'ArrowRight' || e.key === 'Enter') { e.preventDefault(); nextPoint(); }
      if (e.key === 'ArrowLeft') { e.preventDefault(); prevPoint(); }
    };
    useLayer(() => point.at >= 0, stopPoint, { el: bub, outside: true });
    onMounted(() => {
      startAnchors();
      addEventListener('scroll', follow, true); addEventListener('resize', follow);
      document.addEventListener('keydown', key, true);
    });
    onBeforeUnmount(() => {
      removeEventListener('scroll', follow, true); removeEventListener('resize', follow);
      document.removeEventListener('keydown', key, true);
      if (ro) ro.disconnect();
    });
    return { t, point, step, box, bubble, bub, nextPoint, prevPoint, stopPoint, MARK };
  },
  template: `
  <template v-if="point.at >= 0 && step">
    <div v-if="box" class="pt-ring" :style="{ left: box.left + 'px', top: box.top + 'px', width: box.width + 'px', height: box.height + 'px' }" aria-hidden="true"></div>
    <div ref="bub" class="pt-bub" :class="'side-' + (box ? bubble.side : 'none')" role="status" aria-live="polite"
      :style="box ? { left: bubble.left + 'px', top: bubble.top + 'px' } : null">
      <span class="pt-who"><span class="pt-mark" v-html="MARK"></span>Trinity<button v-if="point.at < point.steps.length - 1" class="link pt-skip" type="button" @click="stopPoint">{{ t('nav.skip') }}</button></span>
      <p>{{ point.miss ? t('pt.miss') : step.say }}</p>
      <div class="coach-act pt-act">
        <button class="btn" type="button" :style="{ visibility: point.at > 0 ? 'visible' : 'hidden' }" @click="prevPoint">{{ t('st.prev') }}</button>
        <div class="dots" role="img" :aria-label="t('pt.step', { n: point.at + 1, of: point.steps.length })"><i v-for="(s, j) in point.steps" :key="j" :class="{ on: j === point.at }"></i></div>
        <button class="btn primary" type="button" @click="nextPoint">{{ point.at < point.steps.length - 1 ? t('st.next') : t('pt.done') }}</button>
      </div>
    </div>
  </template>`,
};
