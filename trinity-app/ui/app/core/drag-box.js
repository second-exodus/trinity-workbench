import { ref, computed, watch, nextTick, onBeforeUnmount } from 'vue';
import { screen } from './screen.js';

/**
 * A box one can drag anywhere in the window: the call's small picture and the call bar (components/PlatformCall.js).
 * Where it was put is kept in this browser under key; it stays inside the window when the window or the box changes
 * size. Until it is moved the page's CSS places it.
 *
 *   const bar = useDragBox('trinity-call-bar', { el: barRef, skip: 'button, a, input' });
 *   <div ref="barRef" :style="bar.style.value" @pointerdown="bar.down" @pointermove="bar.move" @pointerup="bar.up" @pointercancel="bar.up">
 *
 *   skip     a CSS selector: pressing there does not start a drag (buttons keep their click)
 *   dragged() true once after a drag, so the click that ends it can be ignored
 * Rects are zoomed on large screens, CSS lengths are not (core/screen.js): both are divided by screen.zoom.
 */
export function useDragBox(key, { el = null, skip = '' } = {}) {
  const load = () => {
    try { const p = JSON.parse(localStorage.getItem(key) || 'null'); return p && Number.isFinite(p.x) && Number.isFinite(p.y) ? { x: p.x, y: p.y } : null; } catch { return null; }
  };
  const pos = ref(load());
  // physical sides only: a logical one (inset-inline-*) set after left would take left back in one writing direction
  const style = computed(() => (pos.value ? { left: pos.value.x + 'px', top: pos.value.y + 'px', right: 'auto', bottom: 'auto' } : null));
  const box = () => { const v = el && (typeof el === 'function' ? el() : el.value); return v && v.$el ? v.$el : v; };
  const inside = (x, y, w, h) => {
    const z = screen.zoom || 1, W = innerWidth / z, H = innerHeight / z;
    return { x: Math.round(Math.max(8, Math.min(x, W - w - 8))), y: Math.round(Math.max(8, Math.min(y, H - h - 8))) };
  };
  let drag = null, moved = false;
  function down(e) {
    if (e.button !== 0 || (skip && e.target.closest && e.target.closest(skip))) return;
    const b = e.currentTarget, r = b.getBoundingClientRect(), z = screen.zoom || 1;
    drag = { b, sx: e.clientX, sy: e.clientY, x: r.left / z, y: r.top / z, w: r.width / z, h: r.height / z, id: e.pointerId };
    moved = false;
  }
  function move(e) {
    if (!drag) return;
    const z = screen.zoom || 1, dx = (e.clientX - drag.sx) / z, dy = (e.clientY - drag.sy) / z;
    if (!moved && Math.abs(dx) + Math.abs(dy) < 5) return;
    if (!moved) { moved = true; try { drag.b.setPointerCapture(drag.id); } catch { /* still moves */ } }
    e.preventDefault();
    pos.value = inside(drag.x + dx, drag.y + dy, drag.w, drag.h);
  }
  function up() {
    if (!drag) return;
    drag = null;
    if (moved && pos.value) { try { localStorage.setItem(key, JSON.stringify(pos.value)); } catch { /* only for this visit */ } }
  }
  const dragged = () => { if (!moved) return false; moved = false; return true; };
  // the window got smaller, or the box wider (a name, an error): keep it inside, without storing it
  function fit() {
    const b = box();
    if (!pos.value || !b || !b.isConnected) return;
    const r = b.getBoundingClientRect(), z = screen.zoom || 1;
    const next = inside(pos.value.x, pos.value.y, r.width / z, r.height / z);
    if (next.x !== pos.value.x || next.y !== pos.value.y) pos.value = next;
  }
  let ro = null;
  const stopWatch = watch(box, b => {
    if (ro) { ro.disconnect(); ro = null; }
    if (!b) return;
    nextTick(fit);
    if (typeof ResizeObserver === 'function') { ro = new ResizeObserver(() => fit()); ro.observe(b); }
  }, { immediate: true });
  window.addEventListener('resize', fit);
  onBeforeUnmount(() => { stopWatch(); if (ro) ro.disconnect(); window.removeEventListener('resize', fit); });
  return { pos, style, down, move, up, dragged };
}
