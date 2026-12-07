import { ref, onMounted, onBeforeUnmount } from 'vue';
import { faceStore } from '../core/face.js';

/**
 * Shows where Trinity is working right now (package K3): the Trinity logo tips over on the spot — a third
 * of a turn about its own middle, a short rest, the next third — so its three faces roll along. Beside it
 * a whimsical word that changes every few seconds (setup/face/defaults.json → working, English on purpose):
 * a small wave runs through its letters (each lights up and lifts a little, one after the other), a new
 * word slides in from below. Then the seconds so far. With reduced
 * motion nothing moves.
 */
const MARK = { l: '128,44 53,173.9 87.64,153.9 128,84', b: '53,173.9 203,173.9 168.36,153.9 87.64,153.9', r: '203,173.9 128,44 128,84 168.36,153.9' };
const CX = 128, CY = 130.6;   // the middle of the logo's triangle (centroid)

export default {
  setup() {
    const angle = ref(0), lift = ref(0), word = ref(''), secs = ref(0);
    const words = () => (faceStore.working.length ? faceStore.working : ['…']);
    const t0 = performance.now(), still = matchMedia('(prefers-reduced-motion: reduce)').matches;
    let w = Math.floor(Math.random() * words().length), lastWord = t0, raf = 0;
    word.value = words()[w];
    function tick(now) {
      const el = (now - t0) / 1000, step = .9, n = Math.floor(el / step), p = (el % step) / step;
      const r = still ? 0 : Math.min(1, p / .55), e = r < .5 ? 2 * r * r : 1 - Math.pow(-2 * r + 2, 2) / 2;
      angle.value = still ? 0 : (n + e) * 120;
      lift.value = still ? 0 : -Math.sin(Math.PI * e) * 10;   // a small hop while it tips
      // the list arrived after the start: show a word at once
      if (word.value === '…' && faceStore.working.length) lastWord = 0;
      if (now - lastWord > 2600) { const list = words(); w = (w + 1 + Math.floor(Math.random() * 4)) % list.length; word.value = list[w]; lastWord = now; }
      secs.value = Math.floor(el);
      raf = requestAnimationFrame(tick);
    }
    onMounted(() => { raf = requestAnimationFrame(tick); });
    onBeforeUnmount(() => cancelAnimationFrame(raf));
    return { MARK, CX, CY, angle, lift, word, secs };
  },
  template: `
  <div class="work-roll" role="status">
    <svg viewBox="40 20 176 176" aria-hidden="true">
      <g :transform="'translate(0 ' + lift + ') rotate(' + angle + ' ' + CX + ' ' + CY + ')'"><polygon class="l" :points="MARK.l"/><polygon class="b" :points="MARK.b"/><polygon class="r" :points="MARK.r"/></g>
    </svg>
    <span class="work-wrap"><Transition name="work-w" mode="out-in"><span :key="word" class="work-word"><span v-for="(c, i) in (word + ' …').split('')" :key="i" class="work-ch" :style="{ '--i': i }">{{ c === ' ' ? ' ' : c }}</span></span></Transition></span><span class="work-secs">{{ secs }} s</span>
  </div>`,
};
