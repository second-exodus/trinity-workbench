import { ref, onMounted, onBeforeUnmount } from 'vue';
import { t } from '../../core/i18n.js';
import { useLayer } from '../../core/layers.js';

/**
 * The setup's intro (Setup v3, entwicklung/design/setup-v3.html): a blueprint pyramid — its outline is Trinity's
 * triangle — is scanned, the cubes found turn solid, the gaps drop in, then every face takes the logo's colours
 * and the word "Setup" rises with the three phases. About five seconds; "Überspringen" and "Setup starten" close it.
 * app.css: "Setup v3 intro" (.s3i-*).
 */
const W = 86, H = 43, Z = 50;
const p = (x, y, z) => [((x - y) * W / 2).toFixed(1), ((x + y) * H / 2 - z * Z).toFixed(1)].join(',');
const faces = (i, j, k) => ({
  t: [p(i, j, k + 1), p(i + 1, j, k + 1), p(i + 1, j + 1, k + 1), p(i, j + 1, k + 1)],
  l: [p(i, j + 1, k + 1), p(i + 1, j + 1, k + 1), p(i + 1, j + 1, k), p(i, j + 1, k)],
  r: [p(i + 1, j, k + 1), p(i + 1, j + 1, k + 1), p(i + 1, j + 1, k), p(i + 1, j, k)],
});

function pyramid() {
  const cubes = [];
  for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) cubes.push([i, j, 0]);
  for (let i = 0; i < 2; i++) for (let j = 0; j < 2; j++) cubes.push([i + .5, j + .5, 1]);
  cubes.push([1, 1, 2]);
  const GAPS = ['2,2,0', '0,2,0', '2,0,0', '1.5,1.5,1', '1,1,2'];
  cubes.sort((a, b) => a[2] - b[2] || (a[0] + a[1]) - (b[0] + b[1]));
  let g = 2.75;
  const body = cubes.map(([i, j, k], n) => {
    const f = faces(i, j, k);
    const poly = `<polygon class="f-t" points="${f.t.join(' ')}"/><polygon class="f-l" points="${f.l.join(' ')}"/><polygon class="f-r" points="${f.r.join(' ')}"/>`;
    const outline = `M${f.t[0]} L${f.t[1]} L${f.r[1]} L${f.r[2]} L${f.l[3]} L${f.l[0]} Z M${f.t[2]} L${f.l[2]}`;
    const w = (.25 + n * .06).toFixed(2), m = (1.35 + k * .4 + (i + j) * .05).toFixed(2);
    if (GAPS.includes([i, j, k].join(','))) {
      const gd = (g += .28).toFixed(2);
      return `<path class="s3i-gap" d="${outline} M${f.t[0]} L${f.t[2]}" style="--m:${m}s;--g:${gd}s"/><g class="s3i-drop" style="--g:${gd}s">${poly}</g><path class="s3i-wire" d="${outline}" style="--w:${w}s"/>`;
    }
    return `<g class="s3i-have" style="--m:${m}s">${poly}</g><path class="s3i-wire" d="${outline}" style="--w:${w}s"/>`;
  }).join('');
  let grid = '';
  for (let a = -2; a <= 5; a++) grid += `<path d="M${p(a, -2, 0)} L${p(a, 5, 0)}"/><path d="M${p(-2, a, 0)} L${p(5, a, 0)}"/>`;
  const plane = [p(-.4, -.4, 0), p(3.4, -.4, 0), p(3.4, 3.4, 0), p(-.4, 3.4, 0)].join(' ');
  const br = (x, y, dx, dy) => `<path class="s3i-bracket" d="M${x + dx * 16} ${y} H${x} V${y + dy * 16}"/>`;
  const [lx, ly] = p(3.4, -.4, 0).split(',');
  return { body, grid, plane, brackets: br(-185, -125, 1, 1) + br(185, -125, -1, 1) + br(-185, 150, 1, -1) + br(185, 150, -1, -1), label: { x: lx, y: (+ly - 6).toFixed(1) } };
}
const PY = pyramid();

export default {
  emits: ['close'],
  setup(props, { emit }) {
    const done = ref(false), out = ref(false);
    let timer = null;
    onMounted(() => { timer = setTimeout(() => { done.value = true; }, 4100); });
    onBeforeUnmount(() => clearTimeout(timer));
    const close = () => { if (out.value) return; out.value = true; setTimeout(() => emit('close'), 450); };
    // Esc ends the intro, like „Setup starten“, not the whole setup
    useLayer(() => !out.value, close);
    const phases = [['01', 's3.intro.p1', '0.3s', '2.6s'], ['02', 's3.intro.p2', '2.6s', '3.9s'], ['03', 's3.intro.p3', '3.0s', '4.3s']];
    return { t, PY, done, out, close, phases, letters: [...'Setup'] };
  },
  template: `
  <div class="s3i" :class="{ done, out }" role="dialog" :aria-label="t('s3.intro.aria')">
    <button class="link s3i-skip" type="button" @click="close">{{ t('s3.intro.skip') }}</button>
    <div class="s3i-in">
      <svg viewBox="-200 -140 400 300" aria-hidden="true">
        <defs><radialGradient id="s3i-fade"><stop offset="40%" class="s3i-stop"/><stop offset="100%" class="s3i-stop0"/></radialGradient><mask id="s3i-mask"><rect x="-200" y="-140" width="400" height="300" fill="url(#s3i-fade)"/></mask></defs>
        <g class="s3i-grid" mask="url(#s3i-mask)" v-html="PY.grid"></g>
        <g v-html="PY.brackets"></g>
        <g v-html="PY.body"></g>
        <g class="s3i-scan"><polygon :points="PY.plane"/><text :x="PY.label.x" :y="PY.label.y">{{ t('s3.intro.scan') }}</text></g>
      </svg>
      <div class="s3i-word" aria-hidden="true"><span v-for="(ch, i) in letters" :key="i" :style="{ '--i': i }">{{ ch }}</span></div>
      <div class="s3i-phases"><span v-for="ph in phases" :key="ph[0]" class="s3i-ph" :style="{ '--a': ph[2], '--z': ph[3] }"><i>{{ ph[0] }}</i>{{ t(ph[1]) }}<b>✓</b></span></div>
      <button class="btn primary s3i-go" type="button" @click="close">{{ t('s3.intro.go') }}</button>
    </div>
  </div>`,
};
