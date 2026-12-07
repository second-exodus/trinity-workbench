import { ref, onMounted, onBeforeUnmount } from 'vue';
import { t } from '../core/i18n.js';
import { app, show } from '../core/store.js';
import { createFace } from '../face/face.js';
import { faceStore, loadFace, faceModel } from '../core/face.js';
import { api } from '../core/api.js';
import { soundsOn, loadSounds } from '../core/sounds.js';

/**
 * Trinity erwacht (T-EW5K, designs entwicklung/design/trinity-erwacht.html and trinity-feueraugen.html): once, after the
 * first setup, over the whole app. Her triangle appears small and grows, becomes her face asleep, she wakes up; her
 * eyes catch white fire, then her face's points light up from the outside in and fly in a slight bow into her small
 * triangle (variant A of trinity-design/screens/setup/erwachen-aufloesen.html); her eyes burn on until the points around
 * them leave. Then the dark goes, the triangle flies to her place in the big Trinity chat, and her own chat face takes
 * over there.
 * A click or Esc goes straight to the chat. No motion wanted, no WebGL or her face switched off: straight to the chat.
 * app.awake: 'scene' while it runs (her chat face stays hidden), 'handover' while the two faces cross-fade, then false.
 * Below it the chat greets and asks about the tour (AiChat, app.tourOffer).
 */
// start of each step (s, by her own clock): she comes · grows · asleep · awake · her eyes catch fire · her face flies
// into her triangle · the triangle stands · into the chat · her chat face takes over
// Her burning eyes are a moment of their own: she looks at you with them (SAY) before she speaks, and her face only
// dissolves once she has spoken (the greeting lasts about 2 s, other voices up to 2.4 s).
const T = { come: .4, grow: .9, sleep: 3.0, wake: 5.4, fire: 6.9, burn: 10.8, sign: 14.1, chat: 14.7, over: 15.7 };
const IGNITE = .5;      // her eyes go from nothing to full fire in this time
const SIZE = 74;        // she stands smaller than in the chat: room around her head for the flames of her eyes
// Her sound and her first words (sounds/, made with ElevenLabs, sounds/LICENSE-sounds.txt). The sound starts as she wakes
// and swells; its loudest moment (PEAK s into the file, measured on the file) falls on the moment her eyes catch fire.
// When her eyes burn she says WELCOME with her mouth (face.say spreads the sounds of the words over the length of the
// file); the sound's tail steps back under her voice (DUCK).
// The shipped greeting is Natasha, take A. Chose the person another ElevenLabs voice or take (Einstellungen › Trinity ›
// Stimme, or the setup step „Trinity eine Stimme geben“), she says it in that one: made once by the server
// (engine/lib/voice-eleven.js welcome) and kept on this computer. Not there in time, or anything failed: the shipped file.
const WAKE_SOUND = new URL('../sounds/wake.mp3', import.meta.url).href, PEAK = 1.45, DUCK = .3;
const WELCOME_VOICE = new URL('../sounds/welcome.mp3', import.meta.url).href, WELCOME = 'Welcome to Trinity', SAY = 1.4;
const ease = (a, b, x) => { const k = Math.min(1, Math.max(0, (x - a) / (b - a))); return k * k * (3 - 2 * k); };

export default {
  setup() {
    const cv = ref(null), off = ref(false), gone = ref(false);
    let face = null, timers = [], alive = true, raf = 0;
    // sound and voice: loaded with the scene, silent if the browser does not allow sound yet
    const wakeSound = new Audio(WAKE_SOUND), voice = new Audio(WELCOME_VOICE);
    wakeSound.preload = voice.preload = 'auto';
    wakeSound.volume = .8;
    const play = a => { const p = a.play(); if (p && p.catch) p.catch(() => {}); };
    let ownVoice = '', said = false;
    const asked = new AbortController();
    const hush = () => { said = true; for (const a of [wakeSound, voice]) { a.pause(); a.removeAttribute('src'); a.load(); } if (ownVoice) { URL.revokeObjectURL(ownVoice); ownVoice = ''; } };
    const later = (s, f) => timers.push(setTimeout(f, s * 1000));
    // the chat behind it, with her place in it
    app.homeTab = 'ai';
    show('home');

    function end() {
      if (!alive) return;
      alive = false;
      cancelAnimationFrame(raf);
      timers.forEach(clearTimeout);
      app.awake = false;
    }
    // hand over: her chat face fades in where she landed, this one fades out
    function handOver() { if (!alive || app.awake === 'handover') return; cancelAnimationFrame(raf); app.awake = 'handover'; gone.value = true; later(.6, end); }
    // where her chat face stands in the big chat (core/chatface.js bigPlace), in this canvas
    function chatSpot() {
      const c = cv.value, chatCv = document.querySelector('.cw-face.big');
      if (!c || !chatCv) return { x: .5, y: .5, s: 1 };
      const r = c.getBoundingClientRect(), R = chatCv.getBoundingClientRect();
      const g = document.querySelector('.aic-greet'), gr = g && g.getBoundingClientRect(), inp = document.querySelector('.aic-comp');
      const top = R.top + 24, bottom = gr && gr.height ? gr.top - 8 : (inp ? inp.getBoundingClientRect().top - 24 : R.bottom - 200);
      const H = Math.max(56, bottom - top), base = Math.min(.6, 1.05 * (r.width / (r.height || 1))) * (SIZE / 100);
      return { x: (R.left + R.width / 2 - r.left) / r.width, y: 1 - (top + H / 2 - r.top) / r.height, s: Math.min(1.6, (H / r.height) * .92 / (1.15 * base)) };
    }
    function skip() { if (!alive) return; cancelAnimationFrame(raf); timers.forEach(clearTimeout); timers = []; off.value = true; hush(); handOver(); }
    const onKey = e => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); skip(); } };

    onMounted(async () => {
      addEventListener('keydown', onKey, true);
      if (matchMedia('(prefers-reduced-motion: reduce)').matches) return end();
      if (!faceStore.ready) await loadFace().catch(() => null);
      await loadSounds();
      if (!alive || faceStore.settings.on === false || !cv.value) return end();
      // eyes 0: no eye points — her eyes are dark until they burn
      face = createFace(cv.value, { ...faceStore.settings, intro: false, size: SIZE, eyes: 0, room: 1.2 });
      if (!face) return end();
      try { face.model(await faceModel(faceStore.settings.model)); } catch { return end(); }
      if (!alive) return;
      // her greeting in the chosen voice: asked for now, needed in about seven seconds
      api.voiceWelcome(asked.signal).then(b => { if (b && alive && !said) { ownVoice = URL.createObjectURL(b); voice.src = ownVoice; } }).catch(() => {});
      const M = [.5, .5];
      face.set({ expression: 'schlaf' });
      let burns = true, spot = null;   // burns: this device can draw the fire; without it she flies into the chat as a ball
      const cues = [
        [T.come, () => { cv.value.classList.add('on'); face.place(M[0], M[1], .3, { instant: true }); face.place(M[0], M[1], .3, { ball: true, hold: true, calm: 'dreieck' }); }],
        [T.grow, () => face.place(M[0], M[1], 1, { ball: true, hold: true, calm: 'dreieck' })],
        [T.sleep, now => { face.place(M[0], M[1], 1); mark = { now, real: performance.now() }; }],
        // the sound follows Einstellungen › Trinity › Töne (core/sounds.js); her voice speaks either way. The scene runs on
        // her clock, which falls behind the wall clock when frames are slow (big screens); the sound runs on the wall clock.
        // So shortly before she wakes, how fast her clock went since she fell asleep is measured, and the sound is started
        // so that its peak lands on the fire in her eyes.
        [T.wake - 1, now => {
          if (!soundsOn()) return;
          const from = mark || { now: 0, real: t0 };
          const rate = Math.min(1, Math.max(.2, (now - from.now) / Math.max(.001, (performance.now() - from.real) / 1000)));
          later(Math.max(0, (T.fire - now) / rate - PEAK), () => play(wakeSound));
        }],
        [T.wake, () => face.set({ expression: 'neugierig' })],
        [T.fire, () => { burns = face.fire({ eyes: .01 }); }],
        [T.fire + SAY, () => {
          said = true;
          voice.addEventListener('playing', () => {
            face.say(WELCOME, { duration: Number.isFinite(voice.duration) ? voice.duration : 2 });
            // the sound's tail goes quieter in a few steps, so her words stay clear
            for (let i = 1; i <= 6; i++) timers.push(setTimeout(() => { wakeSound.volume = .8 - (.8 - DUCK) * i / 6; }, i * 60));
          }, { once: true });
          play(voice);
        }],
        [T.burn, () => { if (!burns) { off.value = true; const p = chatSpot(); face.set({ expression: 'freundlich' }); face.place(p.x, p.y, p.s, { ball: true }); later(1.8, handOver); } }],
        [T.chat, () => { off.value = true; spot = chatSpot(); }],
        [T.over, handOver],
      ];
      let next = 0;
      const start = face.clock(), t0 = performance.now();
      let mark = null;   // her clock and the wall clock when she fell asleep
      (function frame() {
        if (!alive) return;
        // TRINITY_AWAKE_HALT (seconds, set by a test): the scene waits there, for a screenshot
        const halt = +window.TRINITY_AWAKE_HALT || 0;
        let now = face.clock() - start;
        if (halt && now > halt) now = halt;
        cv.value.dataset.t = now.toFixed(1);
        while (next < cues.length && now >= cues[next][0] && alive && app.awake === 'scene') cues[next++][1](now);
        if (burns && now >= T.fire && app.awake === 'scene') {
          const burn = Math.min(1, Math.max(0, (now - T.burn) / (T.sign - T.burn)));
          // the triangle forms where she stood and then flies to her place in the chat
          const k = spot ? ease(T.chat, T.over - .1, now) : 0;
          // (the fire in each eye goes out by itself as the points around it fly off: face.fire)
          face.fire({ eyes: ease(T.fire, T.fire + IGNITE, now), burn,
            to: { x: M[0] + ((spot ? spot.x : M[0]) - M[0]) * k, y: M[1] + ((spot ? spot.y : M[1]) - M[1]) * k } });
        }
        if (alive && app.awake === 'scene') raf = requestAnimationFrame(frame);
      })();
    });
    onBeforeUnmount(() => { alive = false; asked.abort(); cancelAnimationFrame(raf); timers.forEach(clearTimeout); removeEventListener('keydown', onKey, true); hush(); if (face) face.destroy(); });
    return { t, cv, off, gone, skip };
  },
  template: `
  <div class="ew" :class="{ off }" @click="skip">
    <div class="ew-veil"><span class="ew-skip">{{ t('ew.skip') }}</span></div>
    <canvas ref="cv" class="ew-face" :class="{ gone }" aria-hidden="true"></canvas>
  </div>`,
};
