import { watch, onBeforeUnmount, isRef, nextTick } from 'vue';
import { screen } from './screen.js';
import { I18n } from './i18n.js';
import { placeIn } from './anchor-place.js';

/**
 * Something that hangs at an element or at the pointer: a popover, a menu, a hover card (design standard E, with
 * core/layers.js). Every one of them takes its place from here, so none sits beside its element, none runs out of the
 * window and none stays behind when the page scrolls.
 *
 *   const pos = reactive({ left: 0, top: 0, maxHeight: 0 });
 *   useAnchor(() => st.open, { anchor: btnRef, pop: popRef, set: p => Object.assign(pos, p), close: () => { st.open = false; } });
 *   <div ref="pop" class="…" :style="{ left: pos.left + 'px', top: pos.top + 'px', maxHeight: pos.maxHeight + 'px' }">
 *
 * place(anchor, popSize, opts) → { left, top, maxHeight, flipped }: CSS pixels for a position: fixed box. Rects are
 * zoomed on large screens, CSS lengths are not (core/screen.js), so both are divided by screen.zoom here.
 *   anchor   an element, or a box { left, top, right, bottom } in zoomed pixels (the pointer: right = left, bottom = top)
 *   side     'below' (default; above when below has no room and above has more), 'above' (the other way round),
 *            'beside' (next to it, at the end side; the other side when there is no room)
 *   align    'start' (default; the start edge of the element, right in RTL) or 'end'
 *   gap      the space to the element (8), margin the space to the window's edge (8)
 *
 * useAnchor(open, { anchor, pop, set, close, ...place options, scroll }) places it when it opens and while it is open:
 * on scrolling (any scroll box), resizing the window and when the box itself changes size. When the element scrolls out
 * of sight or leaves the page, close() is called — a popover never hangs in the air without its element. A box the
 * page's CSS puts into the flow (position other than fixed, e.g. on a phone) is left alone.
 *   scroll   'follow' (default) or 'close' (menus at the pointer: they close on the first scroll)
 *   rect     (el, box) → box: where to hang it instead of the element's own box (e.g. beside the whole sidebar at the
 *            height of its button); the element still decides whether it is in sight
 */

const val = x => {
  const v = typeof x === 'function' ? x() : isRef(x) ? x.value : x;
  return v && v.$el ? v.$el : v;
};
const isEl = x => !!x && typeof x.getBoundingClientRect === 'function';

/** The anchor's box in zoomed pixels, or null when it is not on the page. */
function boxOf(anchor) {
  const a = val(anchor);
  if (!a) return null;
  if (!isEl(a)) return { left: a.left, top: a.top, right: a.right ?? a.left, bottom: a.bottom ?? a.top };
  if (!a.isConnected || !a.getClientRects().length) return null;
  return a.getBoundingClientRect();
}

/** Is the element still to be seen: in the window and in every box around it that cuts off what overflows. */
function inSight(el, r) {
  if (r.bottom <= 0 || r.top >= innerHeight || r.right <= 0 || r.left >= innerWidth) return false;
  for (let p = el.parentElement; p && p !== document.body && p !== document.documentElement; p = p.parentElement) {
    const o = getComputedStyle(p);
    if (!/(auto|scroll|hidden|clip)/.test(o.overflow + o.overflowX + o.overflowY)) continue;
    const c = p.getBoundingClientRect();
    if (r.bottom <= c.top || r.top >= c.bottom || r.right <= c.left || r.left >= c.right) return false;
  }
  return true;
}

export function place(anchor, size = {}, opts = {}) {
  const raw = isEl(anchor) ? anchor.getBoundingClientRect() : anchor;
  return placeIn(raw, size, opts, { zoom: screen.zoom || 1, width: innerWidth, height: innerHeight, rtl: I18n.dir() === 'rtl' });
}

export function useAnchor(open, { anchor, pop, set, close, scroll = 'follow', rect, ...opts }) {
  let ro = null, frame = 0, on = false;
  const isOpen = () => !!(typeof open === 'function' ? open() : isRef(open) ? open.value : open);
  function update() {
    frame = 0;
    if (!on) return;
    const p = val(pop), z = screen.zoom || 1;
    // the page's CSS put the box into the flow (a phone): nothing to place, nothing to follow
    if (p && getComputedStyle(p).position !== 'fixed') return;
    const own = boxOf(anchor);
    const el = val(anchor);
    if (!own || (isEl(el) && !inSight(el, own))) { close(); return; }
    const box = rect ? rect(el, own) : own;
    const r = p && p.getBoundingClientRect();
    set(place(box, { width: r ? r.width / z : opts.width || 0, height: r ? r.height / z : 0 }, opts));
  }
  const later = () => { if (!frame) frame = requestAnimationFrame(update); };
  const onScroll = e => {
    if (!on) return;
    const p = val(pop);
    if (p && e.target && e.target !== document && p.contains(e.target)) return;   // scrolling inside the box itself
    if (scroll === 'close') close(); else later();
  };
  function start() {
    on = true;
    window.addEventListener('scroll', onScroll, true);
    window.addEventListener('resize', later);
    update();
    // once it is drawn its size is known: place it again (above, or kept inside the window)
    nextTick(() => {
      update();
      const p = val(pop);
      if (p && typeof ResizeObserver === 'function') { ro = new ResizeObserver(later); ro.observe(p); }
    });
  }
  function stop() {
    on = false;
    window.removeEventListener('scroll', onScroll, true);
    window.removeEventListener('resize', later);
    if (ro) { ro.disconnect(); ro = null; }
    if (frame) { cancelAnimationFrame(frame); frame = 0; }
  }
  const off = watch(isOpen, v => { if (v && !on) start(); else if (!v && on) stop(); }, { immediate: true });
  onBeforeUnmount(() => { off(); stop(); });
  return { update: later };
}
