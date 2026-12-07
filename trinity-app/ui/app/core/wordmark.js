import { triangle } from './mark.js';

/**
 * The Trinity wordmark without a framework: the triangle around "WILLKOMMEN BEI / Trinity.", the word in its base
 * (the same picture as the app's start, components/Wordmark.js uses this). The platform server's own pages (sign in,
 * the one-time link, …) load this file too, so the mark looks the same everywhere and changes in one place.
 *
 *   mountWordmark(el, { play, small, aria, motion, onDone })
 *     play    shine sweeps, the period takes the accent, the word shrinks while the three sides draw one after another;
 *             without play (or with motion off, or prefers-reduced-motion) it stands still at once
 *     small   the line above the word (default "WILLKOMMEN BEI"), aria its label
 *   → { destroy() }
 * The look is app.css (.wm …); colours are tokens (--accent, --logo-mid, --logo-base, --text …).
 */

const FRAME = triangle(280, 285, 24);
let uid = 0;
const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

function svg(id, small, aria) {
  const masks = FRAME.sides.map((s, i) => `<mask id="${id}-m${i}" maskUnits="userSpaceOnUse" x="-40" y="0" width="340" height="320"><path class="draw k${i + 1}" pathLength="1" stroke-width="${s.drawWidth}" d="${s.drawPath}"/></mask>`).join('');
  const sides = FRAME.sides.map((s, i) => `<polygon class="wl ${s.part}" points="${s.points}" mask="url(#${id}-m${i})"/>`).join('');
  return `<svg class="wm snap" viewBox="-24 30 304 266" role="img" aria-label="${esc(aria)}"><defs>${masks}
<linearGradient id="${id}-shine" gradientUnits="userSpaceOnUse" x1="54" y1="0" x2="202" y2="0" gradientTransform="translate(-168 0)">
<stop offset="0" class="stop-text"/><stop offset=".42" class="stop-text"/><stop offset=".49" class="stop-accent"/><stop offset=".51" class="stop-accent-hover"/><stop offset=".58" class="stop-text"/><stop offset="1" class="stop-text"/>
<animateTransform attributeName="gradientTransform" type="translate" from="-168 0" to="168 0" dur="1.9s" begin="indefinite" fill="freeze" calcMode="spline" keyTimes="0;1" keySplines=".25 .1 .25 1"/>
</linearGradient></defs>${sides}
<g class="wgrp"><text class="wm-s" x="128" y="204" text-anchor="middle">${esc(small)}</text><text class="wm-t" x="128" y="238" text-anchor="middle" textLength="128" lengthAdjust="spacingAndGlyphs" fill="url(#${id}-shine)">Trinity<tspan class="wm-dot">.</tspan></text></g></svg>`;
}

export function mountWordmark(el, { play = false, small = 'WILLKOMMEN BEI', aria = 'Willkommen bei Trinity', motion = true, onDone = () => {} } = {}) {
  const id = 'wm' + (++uid) + Math.random().toString(36).slice(2, 6);
  el.innerHTML = svg(id, small, aria);
  const s = el.firstElementChild, dot = s.querySelector('.wm-dot'), shine = s.querySelector('animateTransform');
  const timers = [];
  const after = (ms, fn) => timers.push(setTimeout(fn, ms));
  const set = (cls, on) => s.classList.toggle(cls, on);
  const still = !play || !motion || (typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches);
  (async () => {
    if (still) {
      set('big', false); set('show', true); dot.classList.add('on');
      requestAnimationFrame(() => set('snap', false));
      after(play ? 700 : 0, onDone);
      return;
    }
    // start only when the fonts are loaded, so the word never switches typeface mid-way
    set('big', true); set('wait', true);
    if (document.fonts) {
      // the fonts the word and the line above it really use (the template's: Trinity Mode and Jost, or others)
      const fontOf = el => { const cs = getComputedStyle(el); return cs.fontWeight + ' ' + cs.fontSize + ' ' + cs.fontFamily; };
      await Promise.race([
        Promise.all([s.querySelector('.wm-t'), s.querySelector('.wm-s')].map(el => document.fonts.load(fontOf(el)))).catch(() => {}),
        new Promise(r => setTimeout(r, 1500)),
      ]);
    }
    set('wait', false);
    requestAnimationFrame(() => requestAnimationFrame(() => set('snap', false)));
    after(450, () => { try { shine.beginElement(); } catch { /* no SMIL: no shine */ } });
    after(2050, () => dot.classList.add('on'));
    after(2650, () => { set('show', true); set('big', false); });
    after(4400, onDone);
  })();
  return { destroy() { timers.forEach(clearTimeout); el.innerHTML = ''; } };
}
