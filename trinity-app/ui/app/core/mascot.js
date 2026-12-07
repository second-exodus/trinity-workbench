import { reactive, watch } from 'vue';
import { look, motionOn } from './look.js';
import { app } from './store.js';
import { chat } from './chat.js';
import { fokus } from './focus.js';
import { api } from './api.js';
import { platform } from './platform.js';

/**
 * The mascot (docs/maskottchen.md): a gimmick, not a helper. Now and then, at a random moment, Mnemo walks once through the
 * top bar on its lower edge, seen from the side; in the free space between the left group and the three parts he turns,
 * waves and walks on, then he is gone. Never during work: not while the focus timer runs, not while Trinity writes,
 * not with motion off, not when the window is hidden, not in the setup or the explanation (no parts in the bar).
 *
 *   look.mascot   'rare' (default) · 'very-rare' · 'never'   (Einstellungen › Maskottchen, ~/.trinity/look.json)
 *   startMascot() once from App.js; walkMascot() walks at once (the button in the settings)
 *
 * The pictures: ui/app/mascot/mnemo/ (three side steps, front, wave; one ground line, 128 px high). A company connected to
 * trinity-internal may set its own mascot there (1.66, engine/lib/platform-mascot.js): then that one walks instead, with
 * the same pictures by name (wave is free: without it he waves with the front picture). mascotNow says which one.
 */

const MIN = 60e3;
// minutes between two walks, at random in this range; the first walk comes at the earliest after FIRST
const EVERY = { rare: [60, 120], 'very-rare': [240, 480] };
const FIRST = 10 * MIN, RETRY = 3 * MIN;
const H = 34;                        // px high in the bar
const SPEED = 115;                   // px per second
const STEPS = 7.5;                   // pictures per second while he walks
const pic = n => new URL('../mascot/mnemo/' + n + '.webp', import.meta.url).href;
const MNEMO = { w1: pic('walk-1'), w2: pic('walk-2'), w3: pic('walk-3'), front: pic('front'), wave: pic('wave') };
const KEY = { w1: 'walk-1', w2: 'walk-2', w3: 'walk-3', front: 'front', wave: 'wave' };

/** Which figure walks: company null is Mnemo, else { name, hash, pictures } of the company mascot (1.66). */
// builder: the page Maskottchen bauen is open (components/MascotBuilder.js); notice: what it says when it set the mascot
export const mascotNow = reactive({ company: null, loaded: false, admin: false, connected: false, builder: false, notice: '' });

/** The pictures of the figure that walks now, by the walk's keys (w1 … wave). */
export function mascotPics() {
  const c = mascotNow.company;
  if (!c || !c.pictures) return MNEMO;
  const at = n => '/api/platform/company-mascot/file/' + n + '?h=' + encodeURIComponent(String(c.hash || '').slice(0, 16));
  const out = {};
  for (const [k, n] of Object.entries(KEY)) out[k] = c.pictures[n] ? at(n) : at('front');
  return out;
}

let asking = null;
/** Ask the engine which figure walks (it looks at the server only when the company's mascot changed there). */
export function loadCompanyMascot() {
  if (!platform.url) { mascotNow.company = null; mascotNow.loaded = true; return Promise.resolve(); }
  if (asking) return asking;
  asking = (async () => {
    try {
      const r = await api.platformCompanyMascot();
      if (r && (r.ok !== false || r.mascot)) mascotNow.company = r.mascot || null;
      mascotNow.admin = !!(r && r.admin); mascotNow.connected = !!(r && r.connected);
    } catch { /* keeps what it had */ }
    mascotNow.loaded = true;
  })().finally(() => { asking = null; });
  return asking;
}
const CYCLE = ['w1', 'w2', 'w3', 'w2'];

let timer = 0, walking = null, started = false;
const rand = (a, b) => a + Math.random() * (b - a);

/** Whether he may walk right now: the bar with its parts is there and nothing asks for attention. */
function free() {
  if (look.mascot === 'never' || !EVERY[look.mascot] || !motionOn()) return false;
  if (document.hidden || app.splash || app.awake) return false;
  if (chat.busy || (fokus.state && fokus.state.running)) return false;
  return !!document.querySelector('header.bar .parts');
}

function plan(ms) {
  clearTimeout(timer);
  const range = EVERY[look.mascot];
  if (!range) return;
  timer = setTimeout(async () => {
    if (!free()) return plan(RETRY);
    await loadCompanyMascot();   // the admin may have changed it meanwhile
    if (free()) walkMascot();
    plan(rand(range[0], range[1]) * MIN);
  }, ms);
}

/** Walk once through the top bar now. Resolves when he is gone. */
export function walkMascot() {
  if (walking) return walking;
  const bar = document.querySelector('header.bar');
  if (!bar) return Promise.resolve();
  const r = bar.getBoundingClientRect(), rtl = document.documentElement.dir === 'rtl';
  // the free space: between the last chip of the left group and the first word of the three parts (their boxes are wider
  // than what shows); no stop when one of them is missing
  const leftEnd = bar.querySelector('.bar-left > :last-child'), partsStart = bar.querySelector('.parts > button');
  const stop = leftEnd && partsStart ? (rtl ? (partsStart.getBoundingClientRect().right + leftEnd.getBoundingClientRect().left) / 2
    : (leftEnd.getBoundingClientRect().right + partsStart.getBoundingClientRect().left) / 2) : null;
  const el = document.createElement('div');
  el.className = 'mascot';
  el.setAttribute('aria-hidden', 'true');
  el.style.top = (r.bottom - H - 1) + 'px';
  el.style.height = H + 'px';
  const imgs = {};
  for (const [k, src] of Object.entries(mascotPics())) {
    const i = document.createElement('img'); i.src = src; i.alt = ''; i.dataset.k = k;
    if (rtl && k.startsWith('w')) i.style.transform = 'translateX(-50%) scaleX(-1)';
    el.append(i); imgs[k] = i;
  }
  document.body.append(el);
  const show = k => { for (const [n, i] of Object.entries(imgs)) i.classList.toggle('on', n === k); };
  const from = rtl ? r.right + 40 : r.left - 40, to = rtl ? r.left - 40 : r.right + 40, dir = rtl ? -1 : 1;
  const tStop = stop == null ? Infinity : Math.abs(stop - from) / SPEED, hold = 2.2;
  const tEnd = stop == null ? Math.abs(to - from) / SPEED : tStop + hold + Math.abs(to - stop) / SPEED;
  walking = Promise.all(Object.values(imgs).map(i => i.decode().catch(() => {}))).then(() => new Promise(done => {
    const t0 = performance.now();
    (function step(now) {
      const t = (now - t0) / 1000;
      let x, moving = true;
      if (t < tStop) x = from + dir * t * SPEED;
      else if (t < tStop + hold) {
        x = stop; moving = false;
        const s = t - tStop;
        show(s < .35 ? 'w2' : s < .7 ? 'front' : s < 1.6 ? 'wave' : s < 1.85 ? 'front' : 'w2');
      } else x = stop + dir * (t - tStop - hold) * SPEED;
      if (moving) show(CYCLE[Math.floor(t * STEPS) % CYCLE.length]);
      const bob = moving ? -Math.abs(Math.sin(t * STEPS * Math.PI / 2)) * 1.2 : 0;
      el.style.transform = `translate(${x - H / 2}px, ${bob}px)`;
      // gone early when something needs the bar: the focus starts, Trinity writes, the window hides
      if (t < tEnd && !document.hidden && !chat.busy) requestAnimationFrame(step);
      else { el.remove(); walking = null; done(); }
    })(t0);
  }));
  return walking;
}

/** Once, from App.js: the first walk at the earliest after FIRST; a change in the settings plans anew. */
export function startMascot() {
  if (started) return;
  started = true;
  const first = () => { const range = EVERY[look.mascot]; if (range) plan(FIRST + rand(0, range[0] * MIN - FIRST)); };
  first();
  watch(() => look.mascot, v => { clearTimeout(timer); if (EVERY[v]) first(); });
  // connecting or leaving the internal changes which figure walks
  watch(() => platform.url, () => { loadCompanyMascot(); }, { immediate: true });
}
