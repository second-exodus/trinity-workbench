import { createFace } from '../face/face.js';
import { faceStore, loadFace, faceModel } from './face.js';

/**
 * Trinity's face behind the chat (package K3), as worked out in the prototype "Trinity Chat"
 * (entwicklung/design/trinity-chat.html, artifact Qit8hiT47DrSi4iZxD8ven):
 *   - the points gather around her, thinning out towards the outside; after the build-up fewer stay
 *   - while the chat is short she stands big above the greeting (which sits at the very bottom)
 *   - once the messages reach up to her she becomes a swarm, flies to the left of the latest message and
 *     builds her face up again there; she follows the latest message from then on
 *   - she looks at the input while you type and at the answer while it arrives; after a few seconds of
 *     moving the mouse she slowly turns her head to it
 *   - her mouth follows the words of the answer
 * Coordinates are fractions of the canvas, y up (face.js).
 *
 *   const cf = chatFace({ canvas, scroller, column, greet, input, region?, mini?, miniSize? })
 *   cf.phase(p) · cf.text(answerSoFar) · cf.layout(instant, { ball, hold, pull }) · cf.set(settings) · cf.glance(el) · cf.destroy()
 *
 * The chat window (components/ChatWindow.js, prototype entwicklung/design/trinity-mini.html) gives a canvas over
 * the whole page and region(): the element she belongs to. Positions come from the region, sizes from the canvas.
 * mini() true: she always stands in the middle of the conversation, miniSize() px wide (no docking beside messages).
 */
// how far the mouth may stay behind a written answer (s); the signs markdown uses are not said (same length: word positions stay)
const LAG = 1.5;
// the least room she needs (px): above the greeting, and beside the messages
const ROOM_BIG = 90, ROOM_SIDE = 120;
const plain = t => String(t).replace(/[`*#_>|-]/g, ' ');

export function chatFace(els) {
  let resting = false;   // covered by the Werkzeuge dock (rest)
  let cramped = false;   // no room for her without covering text (a small screen with the dock open): she steps back
  const still = () => { if (face && face.rest) face.rest(resting || cramped); };
  const room = ok => { if (cramped !== !ok) { cramped = !ok; still(); } };
  let face = null, modelId = '', phase = 'idle', docked = false, wasDocked = false, said = 0, alive = true, voice = false;
  let mousePt = null, burst = 0, lastMove = 0, atMouse = false;
  const { canvas } = els;

  const box = () => canvas.getBoundingClientRect();
  // where she belongs: the chat window's region if there is one, else her own canvas
  const reg = () => { const el = els.region && els.region(); return el ? el.getBoundingClientRect() : box(); };
  let extra = {};   // flight options of the current layout call (ball, hold, pull)
  const put = (p, s, opts) => face.place(p.x, p.y, s, { ...opts, ...extra, ball: !!(opts.ball || extra.ball) });
  const uv = (x, y) => { const r = box(); return { x: (x - r.left) / (r.width || 1), y: 1 - (y - r.top) / (r.height || 1) }; };
  const centerOf = el => { const r = el.getBoundingClientRect(); return uv(r.left + r.width / 2, r.top + r.height / 2); };
  // in the small window no build-up over the whole page: the points stay with her
  const conf = () => ({ ...faceStore.settings, edge: false, ...(els.mini && els.mini() ? { intro: false } : {}) });
  const base = () => { const r = box(), asp = r.width / (r.height || 1); return Math.min(.6, 1.05 * asp) * ((faceStore.settings.size || 100) / 100); };

  function bigPlace() {
    const r = box(), R = reg(), g = els.greet && els.greet.getBoundingClientRect();
    const top = R.top + 24, bottom = g && g.height ? g.top - 8 : els.input.getBoundingClientRect().top - 24;
    const H = Math.max(56, bottom - top);   // little room (the Werkzeuge dock is open): she gets small, never over the greeting
    const scale = Math.min(1.6, (H / (r.height || 1)) * .92 / (1.15 * base()));
    const p = uv(R.left + R.width / 2, top + H / 2);
    return { x: p.x, y: p.y, s: scale, top, bottom };
  }

  function layout(instant = false, opts = {}) {
    if (!face) return;
    extra = opts || {};
    if (voice) {
      room(true);
      // voice mode: only her, big in the middle above the spoken text; from the side she flies in as a swarm
      const r = box(), R = reg(), panel = els.voicePanel && els.voicePanel();
      const bottom = panel ? panel.getBoundingClientRect().top - 16 : R.bottom - 200, top = R.top + 24, H = Math.max(140, bottom - top);
      const scale = Math.min(1.8, (H / (r.height || 1)) * .95 / (1.15 * base()));
      const p = uv(R.left + R.width / 2, top + H / 2);
      put(p, scale, { instant, ball: wasDocked }); wasDocked = false;
      return;
    }
    if (els.mini && els.mini()) {
      room(true);
      // the mini chat: always in the middle of the conversation, big enough to see her face
      const r = box(), S = els.scroller.getBoundingClientRect();
      const px = Math.min((els.miniSize && els.miniSize()) || 230, S.width * .8, S.height * .7);
      put(uv(S.left + S.width / 2, S.top + S.height * .45), Math.max(.08, (px / (r.height || 1)) / (1.15 * base())), { instant });
      docked = false; wasDocked = false;
      return;
    }
    const msgs = [...els.column.children].filter(el => el.matches('.aic-u, .aic-a'));
    const big = bigPlace();
    const firstTop = msgs.length ? msgs[0].getBoundingClientRect().top : Infinity;
    if (!docked && msgs.length && firstTop < big.bottom - (big.bottom - big.top) * .35) docked = true;
    if (!msgs.length) docked = false;
    // between the middle and the side she travels as a swarm
    const ball = docked !== wasDocked; wasDocked = docked;
    if (!docked) { room(big.bottom - big.top >= ROOM_BIG); put(big, big.s, { instant, ball }); return; }
    const r = box(), R = reg(), col = els.column.getBoundingClientRect();
    const last = [...msgs].reverse().find(m => m.classList.contains('aic-a')) || msgs[msgs.length - 1];
    const m = last.getBoundingClientRect();
    const left = col.left - R.left;
    // beside the messages only when there is room; on top of them she would cover the text
    room(left > ROOM_SIDE);
    const side = Math.max(70, Math.min(200, left - 24));
    const scale = Math.max(.2, (side / (r.height || 1)) / (1.15 * base()));
    const x = left > ROOM_SIDE ? col.left - side / 2 - 12 : col.left + 40;
    const y = Math.min(Math.max(m.top + Math.min(m.height, 200) / 2, R.top + 100), R.bottom - 140);
    put(uv(x, y), scale, { instant, ball });
  }

  function lookAtCurrent() {
    if (!face || atMouse) return;
    if (phase === 'speak' || phase === 'done') {
      const a = [...els.column.children].reverse().find(el => el.matches('.aic-a'));
      face.lookAt(a ? centerOf(a) : null);
    } else if (phase === 'listen') face.lookAt(centerOf(els.input));
    else face.lookAt(null);
  }

  // the mouse: after a few seconds of moving she turns to it; when it rests she looks at what goes on
  const onMove = e => {
    const now = performance.now();
    mousePt = uv(e.clientX, e.clientY);
    if (now - lastMove > 1500) burst = now;
    lastMove = now;
    if (atMouse && face) face.lookAt(mousePt);
  };
  const onLeave = () => { lastMove = 0; if (atMouse) { atMouse = false; lookAtCurrent(); } };
  const area = canvas.parentElement;
  area.addEventListener('pointermove', onMove);
  area.addEventListener('pointerleave', onLeave);
  const timer = setInterval(() => {
    const now = performance.now();
    if (!atMouse && lastMove && now - burst > 2500 && now - lastMove < 1200) { atMouse = true; if (face) face.lookAt(mousePt); }
    else if (atMouse && now - lastMove > 3500) { atMouse = false; lookAtCurrent(); }
  }, 200);
  const onResize = () => layout(true);
  addEventListener('resize', onResize);
  const onScroll = () => layout();
  els.scroller.addEventListener('scroll', onScroll);

  async function start() {
    if (!faceStore.ready) await loadFace();
    if (!alive || faceStore.settings.on === false || face) return;
    face = createFace(canvas, conf());
    if (!face) return;
    if ((resting || cramped) && face.rest) face.rest(true);
    layout(true);
    modelId = faceStore.settings.model;
    const startedFace = face, startedModel = modelId;
    const model = await faceModel(startedModel).catch(() => null);
    if (face !== startedFace) return;
    if (model && modelId === startedModel) {
      try { face.model(model); } catch { /* without a model the canvas stays empty */ }
    }
    face.state(phase, faceStore.settings.moods);
    lookAtCurrent();
  }
  start();

  return {
    /** Covered by the Werkzeuge dock: the face stops drawing (and starts again when shown). */
    rest(on) { resting = !!on; still(); },
    /** A glance at something new beside the conversation (the Werkzeuge dock); the next phase looks elsewhere again. */
    glance(el) {
      if (!face || !el || atMouse) return;
      face.lookAt(centerOf(el));
      setTimeout(() => { if (alive && !atMouse) lookAtCurrent(); }, 2500);
    },
    phase(p) {
      if (p === phase) return;
      phase = p;
      if (!face) return;
      face.state(p, faceStore.settings.moods);
      if (p !== 'speak') face.hush(p === 'done' ? LAG + .3 : 0);
      if (p === 'wait') said = 0;
      lookAtCurrent();
    },
    /** The answer so far: the mouth says the new part. */
    text(t) {
      const s = t || '';
      if (s.length < said) said = 0;
      const part = s.slice(said); said = s.length;
      // written: the mouth says the text at its own pace, never more than LAG seconds behind it, and stops with it;
      // the realtime voice (its transcript comes faster than its sound) keeps the mouth moving until the phase changes
      if (face && faceStore.settings.lipsync !== false && part.trim()) face.say(plain(part), voice ? { append: true, hold: phase === 'speak' } : { append: true, lag: LAG });
      if (face && phase === 'speak') lookAtCurrent();
    },
    layout,
    /** Her canvas moved by (dx, dy) px: she stays behind on screen and flies after it. */
    shift(dx, dy) { const r = canvas.getBoundingClientRect(); if (face && r.width) face.shift(-dx / r.width, dy / r.height); },
    /** Voice mode on or off: she stands alone in the middle; back in the chat she goes where she was. */
    voice(on) { voice = !!on; if (on) wasDocked = docked; else { wasDocked = !docked && wasDocked; } layout(); },
    /** Read aloud (voice mode), one sentence: with its sound's length (an mp3) the words are spread over it; without
        (the browser's voice) it keeps going until the sentence ends, and boundary(ci) keeps it at the spoken word. */
    say(t, { duration = 0 } = {}) { if (face && t) { face.state('speak', faceStore.settings.moods); face.say(plain(t), duration > 0 ? { duration } : { hold: true }); } },
    boundary(ci) { if (face && face.seek) face.seek(ci); },
    /** A sentence is said: the mouth closes until the next one starts. */
    pause() { if (face) face.hush(.12); },
    hush() { if (face) { face.hush(.4); face.state(phase, faceStore.settings.moods); } },
    /** Settings changed (Einstellungen › Trinity): follow them. Switched off, the canvas is hidden (the
        face pauses by itself while not visible); a new model is loaded. */
    async set() {
      if (faceStore.settings.on === false) return;
      if (!face) { start(); return; }
      face.set(conf()); layout();
      if (faceStore.settings.model !== modelId) {
        const currentFace = face, nextModel = faceStore.settings.model;
        modelId = nextModel;
        const model = await faceModel(nextModel).catch(() => null);
        if (model && face === currentFace && modelId === nextModel) {
          try { face.model(model); } catch { /* keep the old one */ }
        }
      }
    },
    destroy() {
      alive = false; clearInterval(timer);
      area.removeEventListener('pointermove', onMove); area.removeEventListener('pointerleave', onLeave);
      removeEventListener('resize', onResize); els.scroller.removeEventListener('scroll', onScroll);
      if (face) face.destroy(); face = null;
    },
  };
}
