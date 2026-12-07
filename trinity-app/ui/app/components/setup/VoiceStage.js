import { ref, watch, onMounted, onBeforeUnmount, computed } from 'vue';
import { t } from '../../core/i18n.js';
import { speak, stopSpeaking, listen, canListen } from '../../core/voice.js';
import { realtime } from '../../core/voice-cloud.js';
import { cssColor, disc } from '../../face/ring.js';
import { createFace } from '../../face/face.js';
import { faceStore, loadFace, faceModel } from '../../core/face.js';

/**
 * The setup in voice mode (Setup v3): it looks like the chat's voice mode (AiChat .aic-vpanel) and teases it —
 * only instead of Trinity's face her points as a swarm: the face engine itself (face/face.js) with the person's
 * settings, held as the ball she flies as (place … ball, hold, calm: hovering in place, not circling), so it is her points, her swirl and her free field,
 * never a face; her state (speak, listen, work) moves the swarm as it does her face.
 * Without WebGL 2 a turning sphere of soft discs (face/ring.js disc) stands in.
 * Her voice is OpenAI Realtime (core/voice-cloud.js realtime, purpose 'setup'): one session for the whole stage, she
 * reads each step's question word for word and what the person says comes back as the answer. Without it (no
 * OpenAI connection, no key, no microphone) the browser's voice reads and its speech recognition listens once.
 *
 *   props: step (key), title, eyebrow, question (spoken), live ({ said, heard, doing, state } from the analysis)
 *   emits: answer({ text, action })  action = next | back | later | '' (plain text, e.g. for a field)
 *          spoken()   she has finished saying the step's question (the autopilot goes on after a statement)
 *   An empty question is a step she passes in silence.
 */
const NEXT = /\b(weiter|ja|passt|ok(ay)?|genau|gut|richtig|einrichten|beitreten|next|yes|continue|correct|sure)\b/i;
const BACK = /\b(zurück|back|vorher|previous)\b/i;
const LATER = /\b(später|überspring\w*|nein|skip|later|no)\b/i;

export default {
  props: { step: String, title: String, eyebrow: String, question: String, live: Object },
  emits: ['answer', 'screen', 'spoken'],
  setup(props, { emit }) {
    const canvas = ref(null);
    const state = ref('speak');   // speak | listen | got | work | done
    const heard = ref('');
    let rec = null, alive = true, raf = 0, stopColours = () => {}, face = null, rt = null, rtFailed = false, turn = '';

    const shown = computed(() => props.live ? {
      state: props.live.state, said: props.live.said || props.question, heard: props.live.heard || '', doing: props.live.doing || '',
    } : { state: state.value, said: props.question, heard: heard.value, doing: '' });

    // what was said becomes the answer: next / back / later, or the words themselves (e.g. for a field)
    function answer(said) {
      said = String(said || '').trim();
      if (!said) return;
      const action = BACK.test(said) ? 'back' : LATER.test(said) ? 'later' : NEXT.test(said) ? 'next' : '';
      emit('answer', { text: said, action });
    }
    // Realtime: one session; her states are the stage's, a finished sentence of the person is the answer
    function openRealtime() {
      rt = realtime({ purpose: 'setup',
        onState: s => {
          if (!alive || props.live) return;
          if (state.value === 'speak' && s === 'listen') emit('spoken');
          if (s === 'speak' || s === 'listen' || s === 'work') state.value = s; else if (s === 'wait') state.value = 'got';
        },
        onUser: (id, text, final) => {
          if (!alive || props.live) return;
          heard.value = text;
          if (final && id !== turn) { turn = id; state.value = 'got'; answer(text); }
        },
        onError: () => { rt = null; rtFailed = true; if (alive) ask(); },
      });
    }
    function ask() {
      if (props.live) return;
      stopSpeaking(); if (rec) rec.stop();
      heard.value = '';
      if (!String(props.question || '').trim()) { state.value = 'got'; return; }
      state.value = 'speak';
      if (!rtFailed) { if (!rt) openRealtime(); rt.say(props.question); return; }
      speak(props.question, { onEnd: () => { if (alive && !props.live) { emit('spoken'); hear(); } } });
    }
    function hear() {
      if (!canListen()) { state.value = 'got'; return; }
      state.value = 'listen';
      let text = '';
      rec = listen({ once: true, onText: (interim, final) => { text += final; heard.value = (text + interim).trim(); }, onEnd: () => {
        if (!alive) return;
        state.value = 'got';
        answer(heard.value);
      } });
    }
    watch(() => [props.step, props.question], () => ask());

    // the swarm: points on a slowly turning sphere
    function swarm() {
      const c = canvas.value; if (!c) return;
      const ctx = c.getContext('2d');
      // the colours of the look, as soft discs (redone when the look changes)
      let col = null;
      const colours = () => {
        const bg = cssColor(getComputedStyle(document.documentElement).getPropertyValue('--bg').trim() || 'white');
        col = { dark: bg[0] * .3 + bg[1] * .59 + bg[2] * .11 < 110, text: disc(cssColor('var(--text)')), accent: disc(cssColor('var(--accent)')) };
      };
      const mo = new MutationObserver(() => { col = null; });
      mo.observe(document.documentElement, { attributes: true, attributeFilter: ['class', 'style', 'data-mode', 'data-theme'] });
      stopColours = () => mo.disconnect();
      const N = 520, P = [];
      for (let i = 0; i < N; i++) {
        const y = 1 - (i + .5) / N * 2, r = Math.sqrt(1 - y * y), th = i * 2.399963, sd = Math.random();
        P.push({ x: Math.cos(th) * r, y, z: Math.sin(th) * r, sx: (Math.random() - .5) * 3, sy: (Math.random() - .5) * 3, d: Math.random() * .8, acc: i % 23 === 0, j: Math.random() * 6.28,
          sz: 1.05 + sd * .95, al: .7 + .6 * Math.random() });
      }
      const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
      const t0 = performance.now();
      const frame = now => {
        if (!alive || !c.isConnected) return;
        const w = c.clientWidth, h = c.clientHeight, dpr = devicePixelRatio || 1;
        if (c.width !== Math.round(w * dpr)) { c.width = Math.round(w * dpr); c.height = Math.round(h * dpr); }
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0); ctx.clearRect(0, 0, w, h);
        if (!col) colours();
        ctx.globalCompositeOperation = col.dark ? 'lighter' : 'source-over';
        const pt = 2.6 * Math.pow(Math.min(w, h) / 300, .35), lvl = col.dark ? .5 : .62;
        const tt = still ? 5 : (now - t0) / 1000, st = shown.value.state;
        const speaking = st === 'speak', listening = st === 'listen', working = st === 'work';
        const R = Math.min(w, h) * .2 * (listening ? .9 : 1), cx = w / 2, cy = h * .36, rot = still ? 0 : tt * (working ? .5 : .18);
        const amp = speaking ? .07 + .06 * Math.abs(Math.sin(tt * 7.3) * Math.sin(tt * 3.1)) : listening ? .02 * Math.sin(tt * 2) : .015;
        for (const q of P) {
          const k = Math.min(1, Math.max(0, (tt - q.d) / 1.4)), e = 1 - Math.pow(1 - k, 3);
          const co = Math.cos(rot), si = Math.sin(rot), x = q.x * co - q.z * si, z = q.x * si + q.z * co;
          const wob = 1 + amp * Math.sin(q.j + tt * (speaking ? 9 : 2) + q.y * 4);
          const tx = cx + x * R * wob, ty = cy - q.y * R * wob * .98;
          const px = cx + q.sx * w * (1 - e) + (tx - cx) * e, py = cy + q.sy * h * (1 - e) + (ty - cy) * e;
          const depth = (z + 1) / 2;
          ctx.globalAlpha = Math.min(1, (.25 + .75 * depth) * (.3 + .7 * e) * q.al * lvl);
          const s = q.sz * pt * 1.6 * (.6 + depth * .5);
          ctx.drawImage(q.acc ? col.accent : col.text, px - s / 2, py - s / 2, s, s);
        }
        ctx.globalAlpha = 1; ctx.globalCompositeOperation = 'source-over';
        raf = requestAnimationFrame(frame);
      };
      raf = requestAnimationFrame(frame);
    }
    // her points as a swarm; the state of the step is hers
    const PHASE = { speak: 'speak', listen: 'listen', got: 'idle', work: 'work', done: 'done' };
    async function points() {
      const c = canvas.value; if (!c) return;
      if (!faceStore.ready) await loadFace().catch(() => null);
      face = alive ? createFace(c, faceStore.settings) : null;
      if (!face) return swarm();
      try { face.model(await faceModel(faceStore.settings.model)); } catch { /* the points swarm without a model too */ }
      face.place(.5, .64, 1, { instant: true });
      face.place(.5, .64, 1, { ball: true, hold: true, calm: true });
      face.state(PHASE[shown.value.state] || 'idle');
    }
    watch(() => shown.value.state, st => { if (face) face.state(PHASE[st] || 'idle'); });
    onMounted(() => { points(); ask(); });
    onBeforeUnmount(() => { alive = false; cancelAnimationFrame(raf); stopColours(); if (rt) rt.stop(); rt = null; if (face) face.destroy(); face = null; stopSpeaking(); if (rec) rec.stop(); });
    const stateText = s => t('s3.voice.' + (s === 'got' ? 'got' : s));
    return { t, canvas, shown, stateText, ask, emit };
  },
  template: `
  <div class="s3v">
    <canvas ref="canvas" class="s3v-swarm" aria-hidden="true"></canvas>
    <div class="s3v-top"><span class="eyebrow">{{ eyebrow }}</span><h3 class="slide-h">{{ title }}</h3></div>
    <div class="aic-vpanel s3v-panel">
      <p class="aic-vstate" role="status">{{ stateText(shown.state) }}</p>
      <div class="aic-vanswer s3v-said" aria-live="polite">{{ shown.said }}</div>
      <p v-if="shown.doing" class="s3v-doing">{{ shown.doing }}</p>
      <div class="aic-vtext" :class="{ empty: !shown.heard }" aria-live="polite">{{ shown.heard || t('aic.voice.say') }}</div>
      <div class="row s3v-acts">
        <button v-if="!live" class="link" type="button" @click="ask">{{ t('s3.voice.again') }}</button>
        <button class="btn" type="button" @click="emit('screen')">{{ t('s3.voice.screen') }}</button>
      </div>
    </div>
  </div>`,
};
