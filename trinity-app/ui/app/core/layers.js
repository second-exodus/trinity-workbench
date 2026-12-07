import { reactive, watch, onBeforeUnmount, isRef } from 'vue';

/**
 * Layers (design standard E): the stack of everything that lies over a page — a dialog, a menu,
 * a popover, a panel, the chat overlay. Esc closes only the top-most layer; the page's own Esc
 * (App.js: leave Live, the platform, a flow, the settings) only acts when no layer is open.
 * A click beside a layer that asks for it (menus, popovers) closes it too.
 *
 *   import { useLayer } from '../core/layers.js';
 *   const menu = ref(null);                                   // the menu's element
 *   useLayer(() => st.open, () => { st.open = false; }, { el: menu, outside: true });
 *
 *   open     getter (or ref): the layer is open while it is true; mounted alone = open (pass () => true)
 *   close    what Esc (and a click beside it) does
 *   el       the layer's element (ref or getter), for the click beside it
 *   keep     elements that do not count as "beside" (e.g. the button that opens the menu)
 *   outside  true: a click beside the layer closes it (menus, popovers; not dialogs)
 *   esc      false: Esc does not close it (a forced decision); it still blocks the page's Esc
 * The layer leaves the stack by itself when it closes or its component goes away.
 */
const stack = reactive([]);
let seq = 0;

const node = x => {
  const v = typeof x === 'function' ? x() : isRef(x) ? x.value : x;
  return v && v.$el ? v.$el : v;
};

/** Something is open over the page (the page's own Esc waits). */
export const layerOpen = () => stack.length > 0;

/** Closes the top-most layer that Esc may close; true when one was there. */
export function closeTop() {
  const top = stack[stack.length - 1];
  if (!top) return false;
  if (top.esc !== false) top.close();
  return true;
}

/** Puts a layer on the stack by hand; returns the function that takes it off. */
export function pushLayer(close, opts = {}) {
  const entry = { id: ++seq, close, ...opts };
  stack.push(entry);
  return () => { const i = stack.findIndex(e => e.id === entry.id); if (i >= 0) stack.splice(i, 1); };
}

export function useLayer(open, close, opts = {}) {
  let off = null;
  const stop = watch(typeof open === 'function' || isRef(open) ? open : () => !!open, on => {
    if (on && !off) off = pushLayer(close, opts);
    else if (!on && off) { off(); off = null; }
  }, { immediate: true });
  onBeforeUnmount(() => { stop(); if (off) off(); off = null; });
}

// Esc in the capture phase: before any page listener, so a page never acts under an open layer.
function onKey(e) {
  if (e.key !== 'Escape' || e.defaultPrevented || !stack.length) return;
  closeTop();
  e.preventDefault();
  e.stopImmediatePropagation();
}
// A click beside the top-most layer that asks for it closes that layer (only the top one).
function onDown(e) {
  const top = stack[stack.length - 1];
  if (!top || !top.outside) return;
  const inside = [top.el, ...(top.keep || [])].map(node).some(el => el && el.contains && el.contains(e.target));
  if (!inside) top.close();
}

if (typeof window !== 'undefined' && window.addEventListener) {
  window.addEventListener('keydown', onKey, true);
  window.addEventListener('pointerdown', onDown, true);
}
