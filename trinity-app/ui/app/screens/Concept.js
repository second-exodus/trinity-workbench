import { ref, computed, onMounted, onBeforeUnmount } from 'vue';
import { t } from '../core/i18n.js';
import { app } from '../core/store.js';
import { createFace } from '../face/face.js';
import { faceStore, loadFace, faceModel } from '../core/face.js';
import Avatar from '../components/Avatar.js';

/**
 * The explanation before the setup (design entwicklung/design/einfuehrung-v1.html): what Trinity is, in eleven slides.
 * 1 Trinity-Universe, the all-in-one agentic development environment → 2 what is inside → 3 your AI agents do the work →
 * 4 the workbench lives in your project → 5 Brain → 6 Memory → 7 tasks → 8 several agents, one repo (Werkraum) →
 * 9 trinity-internal → 10 Trinity knows your project → 11 your code stays with you. Then the setup, then the tour.
 *
 * Each picture is made of real parts of the interface (chips, rows, cards). Beside them Trinity's points form her
 * triangle (face/face.js, calm: 'dreieck'), the same swarm as in the chat. One canvas lies over the picture area for all
 * slides: on the next slide she gathers into a ball and flies there exactly as she flies in the chat (place … ball),
 * and once she has landed the ball becomes the triangle again. `tri` is where it stands: [x, y, h] in percent of the
 * picture area (centre and height). Without motion or WebGL there is no triangle; the pictures stand on their own.
 */

const SLIDES = [
  { id: 'universe', eyebrow: 'cx2.universe.eyebrow', title: 'cx2.universe.title', lead: 'cx2.universe.lead', a: 'cx2.universe.text', bare: true, tri: [50, 46, 62] },
  { id: 'all', eyebrow: 'big.eyebrow', title: 'cx2.all.title', a: 'cx2.all.text', tri: [50, 40, 48] },
  { id: 'ai', eyebrow: 'big.eyebrow', title: 'cx2.ai.title', a: 'cx2.ai.text', tri: [74, 45, 40] },
  { id: 'folder', eyebrow: 'wb.eyebrow', title: 'wb1.title', a: 'cx.folder.text', tri: [86, 76, 22] },
  { id: 'brain', eyebrow: 'wb.eyebrow', title: 'cx2.brain.title', a: 'cx2.brain.text', tri: [13, 50, 26] },
  { id: 'memory', eyebrow: 'wb.eyebrow', title: 'cx2.memory.title', a: 'cx2.memory.text', tri: [13, 50, 26] },
  { id: 'tasks', eyebrow: 'wb.eyebrow', title: 'cx2.tasks.title', a: 'cx2.tasks.text', tri: [50, 13, 16] },
  { id: 'room', eyebrow: 'wb.eyebrow', title: 'cx2.room.title', a: 'cx2.room.text', tri: [50, 13, 16] },
  { id: 'internal', eyebrow: 'cx2.eb.team', title: 'cx2.int.title', a: 'cx2.int.text', tri: [13, 50, 26] },
  { id: 'trinity', eyebrow: 'cx2.eb.always', title: 'cx.trinity.title', a: 'cx.trinity.text', tri: [13, 50, 26] },
  { id: 'keep', eyebrow: 'cx2.eb.always', title: 'wb4.title', a: 'cx.split.text', tri: [50, 50, 22] },
];
export const SLIDE_COUNT = SLIDES.length;

const AIS = ['Claude Code', 'GitHub Copilot', 'Cursor', 'Windsurf', 'OpenClaw'];
const BRAIN = [['home.nav.rules', 'cx2.b.rules'], ['home.nav.conventions', 'cx2.b.conventions'], ['home.nav.skills', 'cx2.b.skills'], ['home.nav.agents', 'cx2.b.agents'], ['home.nav.hooks', 'cx2.b.hooks'], ['home.nav.mcp', 'cx2.b.mcp']];
const MEMORY = [['home.nav.project', 'cx2.m.project'], ['home.nav.docs', 'cx2.m.docs'], ['home.nav.modules', 'cx2.m.modules'], ['home.nav.tasks', 'cx2.m.tasks'], ['home.nav.assets', 'cx2.m.assets'], ['home.nav.history', 'cx2.m.history']];
// at size 1 her triangle is .42 of the canvas high and stands .12 above the point she is placed at (face.js, calm: 'dreieck')
const TRI_H = .42, TRI_LIFT = .12;

export default {
  components: { Avatar },
  setup() {
    const slide = computed(() => SLIDES[app.conceptIndex] || SLIDES[0]);
    // the folder picture names this project's real folders (/api/state › folders)
    const folders = computed(() => ({ host: 'mein-projekt', box: '', brain: 'trinity-brain', memory: 'trinity-memory', app: 'trinity-app', ...(app.server?.folders || {}) }));

    // ── her triangle over the picture area ──
    const frame = ref(null), cv = ref(null);
    let face = null, alive = true, landing = 0;
    const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
    // where the picture area lies in the frame, from the layout (offsetLeft/Top): getBoundingClientRect counts the
    // slide's transition (translateX) — measured then, the canvas stayed beside the picture and the triangle with it
    function boxIn(el, root) {
      let x = 0, y = 0, e = el;
      while (e && e !== root) { x += e.offsetLeft; y += e.offsetTop; e = e.offsetParent; }
      return e === root ? { x, y, w: el.offsetWidth, h: el.offsetHeight } : null;
    }
    function fit() {
      const f = frame.value, c = cv.value, pic = f && f.querySelector('.cxn-pic');
      if (!c || !pic) return;
      const b = boxIn(pic, f) || (() => { const a = f.getBoundingClientRect(), r = pic.getBoundingClientRect(); return { x: r.left - a.left, y: r.top - a.top, w: r.width, h: r.height }; })();
      Object.assign(c.style, { left: b.x + 'px', top: b.y + 'px', width: b.w + 'px', height: b.h + 'px' });
    }
    function spot() {
      const [x, y, h] = slide.value.tri, s = (h / 100) / TRI_H;
      return { x: x / 100, y: 1 - y / 100 - TRI_LIFT * s, s };
    }
    function fly(first) {
      if (!face) return;
      const p = spot();
      cancelAnimationFrame(landing);
      if (first) face.place(p.x, p.y, p.s, { instant: true });
      // like in the chat: she gathers into a ball and flies; held as a ball until she has landed
      else face.place(p.x, p.y, p.s, { ball: true, hold: true });
      const t0 = performance.now();
      const wait = () => {
        if (!alive || !face) return;
        if (face.landed() || performance.now() - t0 > 4000) face.place(p.x, p.y, p.s, { ball: true, hold: true, calm: 'dreieck' });
        else landing = requestAnimationFrame(wait);
      };
      landing = requestAnimationFrame(wait);
    }
    async function start() {
      if (reduce || !cv.value) return;
      fit();
      if (!faceStore.ready) await loadFace().catch(() => null);
      if (!alive || !cv.value) return;
      face = createFace(cv.value, { ...faceStore.settings, intro: false, field: false });
      if (!face) return;
      try { face.model(await faceModel(faceStore.settings.model)); } catch { face.destroy(); face = null; return; }
      if (alive) fly(true);
    }
    // a new slide is in place (after its transition): the canvas follows the picture area, she flies
    function entered() { watchSlide(); fit(); fly(false); }
    const onResize = () => fit();
    // the layout can still move after a slide is in (fonts, the bar above, a panel): follow the frame and the slide
    const ro = typeof ResizeObserver === 'function' ? new ResizeObserver(() => fit()) : null;
    const watchSlide = () => { const s = frame.value && frame.value.querySelector('.slide'); if (ro && s) ro.observe(s); };
    onMounted(() => {
      addEventListener('resize', onResize); requestAnimationFrame(start);
      if (ro && frame.value) { ro.observe(frame.value); watchSlide(); }
      if (document.fonts && document.fonts.ready) document.fonts.ready.then(() => { if (alive) fit(); });
    });
    onBeforeUnmount(() => { alive = false; cancelAnimationFrame(landing); removeEventListener('resize', onResize); if (ro) ro.disconnect(); if (face) face.destroy(); });

    // a click on the picture lets its parts come in again
    const again = ref(0);
    return { app, t, slide, folders, frame, cv, entered, again, AIS, BRAIN, MEMORY };
  },
  template: `
  <section class="screen">
    <div ref="frame" class="frame concept cxn" :style="{ '--dir': app.slideDir }">
      <Transition name="sl" mode="out-in" @after-enter="entered">
      <div class="slide" :key="app.conceptIndex">
        <div class="ill-wrap cx-pic cxn-pic" :class="{ bare: slide.bare }" role="img" :aria-label="t(slide.title)" @click="again++">
          <div :key="again" class="cxn-stage" :class="'cxn-' + slide.id">

            <template v-if="slide.id === 'all'">
              <span class="cxn-lab acc" style="left:24%;top:40%"><b>Workbench</b><small>{{ t('cx2.l.project') }}</small></span>
              <span class="cxn-lab" style="left:76%;top:40%"><b>trinity-community</b><small>{{ t('cx2.l.everyone') }}</small></span>
              <span class="cxn-lab" style="left:50%;top:80%"><b>trinity-internal</b><small>{{ t('cx2.l.company') }}</small></span>
              <span class="cxn-core" style="left:50%;top:91%">{{ t('cx2.l.middle') }}</span>
            </template>

            <template v-else-if="slide.id === 'ai'">
              <svg class="cxn-lines" viewBox="0 0 560 320" aria-hidden="true"><path v-for="(a, i) in AIS" :key="a" class="cxn-flow" :style="{ '--i': i }" :d="'M 112 ' + (60 + i * 46) + ' C 230 ' + (60 + i * 46) + ', 270 160, 352 160'" /></svg>
              <div class="cxn-ais"><span v-for="(a, i) in AIS" :key="a" class="chip cxn-ai cxn-in" :style="{ '--i': i }"><i>{{ a[0] }}</i>{{ a }}</span></div>
              <span class="cxn-lab" style="left:74%;top:80%"><b>{{ t('cx2.l.rules') }}</b><small>{{ t('cx2.l.knowledge') }}</small></span>
            </template>

            <div v-else-if="slide.id === 'folder'" class="cxn-tree">
              <div class="cxn-in" style="--i:0"><span class="cxn-f">{{ folders.host }}/</span></div>
              <div class="cxn-in d1" style="--i:1"><span class="cxn-f">…</span><small>{{ t('cx2.f.code') }}</small></div>
              <div v-if="folders.box" class="cxn-in d1 on" style="--i:2"><span class="cxn-f">{{ folders.box }}/</span><small>{{ t('cx2.f.wb') }}</small></div>
              <div class="cxn-in on" :class="folders.box ? 'd2' : 'd1'" style="--i:3"><span class="cxn-f">{{ folders.brain }}/</span><small>{{ t('cx2.f.brain') }}</small></div>
              <div class="cxn-in on" :class="folders.box ? 'd2' : 'd1'" style="--i:4"><span class="cxn-f">{{ folders.memory }}/</span><small>{{ t('cx2.f.memory') }}</small></div>
              <div class="cxn-in on" :class="folders.box ? 'd2' : 'd1'" style="--i:5"><span class="cxn-f">{{ folders.app }}/</span><small>{{ t('cx2.f.app') }}</small></div>
              <div class="cxn-in d1" style="--i:6"><span class="cxn-f">CLAUDE.md · AGENTS.md</span><small>{{ t('cx2.f.start') }}</small></div>
            </div>

            <div v-else-if="slide.id === 'brain' || slide.id === 'memory'" class="cxn-side">
              <i></i>
              <div class="cxn-rows"><div v-for="([a, b], i) in (slide.id === 'brain' ? BRAIN : MEMORY)" :key="a" class="cxn-row cxn-in" :style="{ '--i': i }"><b>{{ t(a) }}</b><span>{{ t(b) }}</span></div></div>
            </div>

            <div v-else-if="slide.id === 'tasks'" class="cxn-board">
              <div class="tb"><div class="tb-row">
                <div class="tb-col cxn-in" style="--i:0"><h5><span><span class="lay-n">1</span>{{ t('cx2.k.open') }}</span><span>2</span></h5>
                  <div class="tcard"><span class="kind"><span class="uid">T-41</span><span>{{ t('cx2.k.kind') }}</span></span><span class="ttl">{{ t('cx2.k.t1') }}</span></div>
                  <div class="tcard"><span class="kind"><span class="uid">T-43</span><span>{{ t('cx2.k.kind') }}</span></span><span class="ttl">{{ t('cx2.k.t2') }}</span></div></div>
                <div class="tb-col cxn-in" style="--i:1"><h5><span><span class="lay-n">2</span>{{ t('cx2.k.doing') }}</span><span>1</span></h5>
                  <div class="tcard"><span class="kind"><span class="uid">T-40</span><span>{{ t('cx2.k.kind') }}</span></span><span class="ttl">{{ t('cx2.k.t3') }}</span>
                    <span class="tcard-f"><span class="pw-who"><Avatar name="Claude Code" id="claude-code" :size="20" />Claude Code</span></span>
                    <span class="cxn-phase"><i class="ok"></i><i class="ok"></i><i class="now"></i><i></i><em>{{ t('cx2.k.phase') }}</em></span></div></div>
                <div class="tb-col cxn-in" style="--i:2"><h5><span><span class="lay-n">3</span>{{ t('cx2.k.done') }}</span><span>1</span></h5>
                  <div class="tcard"><span class="kind"><span class="uid">T-35</span><span>{{ t('cx2.k.kind') }}</span></span><span class="ttl">{{ t('cx2.k.t4') }}</span></div></div>
              </div></div>
            </div>

            <div v-else-if="slide.id === 'room'" class="cxn-cons">
              <div class="cxn-con cxn-in" style="--i:0"><div class="cxn-con-h"><Avatar name="Anna Berg" id="anna-berg" :size="20" /><b>Anna Berg</b><small>Claude Code</small></div>
                <pre>› {{ t('cx2.r.job1') }}
  {{ t('cx2.r.reads', { file: 'src/payment/retry.ts' }) }}
  <b>{{ t('cx2.r.writes', { file: 'src/payment/retry.ts' }) }}</b></pre></div>
              <div class="cxn-con cxn-in" style="--i:1"><div class="cxn-con-h"><Avatar :name="t('cx2.r.you')" id="du" :size="20" /><b>{{ t('cx2.r.you') }}</b><small>GitHub Copilot</small></div>
                <pre>› {{ t('cx2.r.job2') }}
  {{ t('cx2.r.reads', { file: 'src/export/csv.ts' }) }}
  {{ t('cx2.r.wants', { file: 'src/payment/retry.ts' }) }}</pre></div>
              <div class="cxn-claim cxn-in" style="--i:2"><b>src/payment/retry.ts</b> · {{ t('cx2.r.claim', { name: 'Anna' }) }}</div>
            </div>

            <div v-else-if="slide.id === 'internal'" class="cxn-side">
              <i></i>
              <div class="cxn-items">
                <div class="cxn-item cxn-in" style="--i:0"><small>{{ t('cx2.i.skill') }}</small><b>{{ t('cx2.i.n1') }}</b><span class="pw-who"><Avatar name="Anna Berg" id="anna-berg" :size="20" />Anna Berg</span></div>
                <div class="cxn-item cxn-in" style="--i:1"><small>{{ t('cx2.i.agent') }}</small><b>{{ t('cx2.i.n2') }}</b><span class="pw-who"><Avatar name="Tarek Aydin" id="tarek-aydin" :size="20" />Tarek Aydin</span></div>
                <div class="cxn-item cxn-in" style="--i:2"><small>{{ t('cx2.i.rules') }}</small><b>{{ t('cx2.i.n3') }}</b><span class="pw-who"><Avatar name="Lea Kraus" id="lea-kraus" :size="20" />Lea Kraus</span></div>
                <div class="cxn-item cxn-in" style="--i:3"><small>{{ t('cx2.i.skill') }}</small><b>{{ t('cx2.i.n4') }}</b><span class="pw-who"><Avatar name="Jonas Weber" id="jonas-weber" :size="20" />Jonas Weber</span></div>
                <div class="cxn-take cxn-in" style="--i:4">{{ t('cx2.i.fit', { n: 3, m: 4 }) }} · <b>{{ t('cx2.i.take') }}</b></div>
              </div>
            </div>

            <div v-else-if="slide.id === 'trinity'" class="cxn-side">
              <i></i>
              <div class="cxn-chat">
                <div class="cxn-msg me cxn-in" style="--i:0">{{ t('cx2.t.q') }}</div>
                <div class="cxn-msg cxn-in" style="--i:1">{{ t('cx2.t.a', { where: t('home.nav.conventions') + ' › commits' }) }}</div>
                <div class="cxn-key cxn-in" style="--i:2"><kbd>{{ t('cx2.t.ctrl') }}</kbd> + <kbd>K</kbd></div>
              </div>
            </div>

            <div v-else-if="slide.id === 'keep'" class="cxn-keepbox">
              <div class="cxn-box cxn-in" style="--i:0"><h6>{{ t('cx2.s.stays') }}</h6><ul><li>{{ t('cx2.s.code') }}</li><li>{{ t('cx2.s.keys') }}</li><li>{{ t('cx2.s.tasks') }}</li><li>{{ t('cx2.s.agents') }}</li></ul></div>
              <i></i>
              <div class="cxn-box out cxn-in" style="--i:1"><h6>{{ t('cx2.s.sees') }}</h6><ul><li>{{ t('cx2.s.exists') }}</li><li>{{ t('cx2.s.uses') }}</li></ul></div>
            </div>

          </div>
        </div>
        <div class="slide-text">
          <div class="eyebrow">{{ t(slide.eyebrow) }}</div>
          <h3 class="slide-h">{{ t(slide.title) }}</h3>
          <p v-if="slide.lead" class="cxn-lead">{{ t(slide.lead) }}</p>
          <p class="slide-p">{{ t(slide.a) }}</p>
        </div>
      </div>
      </Transition>
      <canvas ref="cv" class="cxn-face" aria-hidden="true"></canvas>
    </div>
  </section>`,
};
