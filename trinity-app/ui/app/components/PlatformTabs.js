import { reactive, ref, onMounted, onBeforeUnmount, nextTick } from 'vue';

/**
 * Plattform-Reiter (design standard C, the class .ptabs) that slide sideways when they do not fit (design
 * verknuepfen-entdecken, part 2, 2026-11-24): the bar scrolls by swiping, the trackpad or the arrow keys, without a
 * visible scrollbar; the edge where more waits fades out (a mask) and a round ‹ or › there slides on by most of a width.
 * The chosen tab is brought into view when it changes. The bar never widens the page (min-width: 0 on the wrap).
 *   <PlatformTabs :label="…" class="ipg-tabs"><button role="tab" …>…</button></PlatformTabs>
 * A class on the component lands on the wrap (margins, place in the page); tabsClass on the bar itself (gap, padding).
 * Writing direction: start and end follow it; in RTL the end arrow stands on the left, and ‹ › mirror by themselves
 * (bidi-mirrored characters), so no transform turns them.
 */
const EDGE = 76;   // a tab brought into view stands this far inside the edge: past the 72 px that fade out (app.css)

export default {
  props: { label: { type: String, default: '' }, tabsClass: { type: [String, Array, Object], default: '' } },
  setup() {
    const bar = ref(null);
    const more = reactive({ start: false, end: false });
    const rtl = () => !!bar.value && getComputedStyle(bar.value).direction === 'rtl';
    // in RTL scrollLeft runs from 0 to minus the overflow; the distance from the start is the same either way
    function edge() {
      const el = bar.value;
      if (!el) return;
      const max = el.scrollWidth - el.clientWidth, x = Math.abs(el.scrollLeft);
      more.start = x > 2;
      more.end = max - x > 2;
    }
    const smooth = () => (matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth');
    // d = 1 towards the end, -1 towards the start
    function slide(d) {
      const el = bar.value;
      if (!el) return;
      el.scrollBy({ left: d * (rtl() ? -1 : 1) * Math.max(80, el.clientWidth * 0.7), behavior: smooth() });
    }
    // only the bar scrolls, never the page around it (scrollIntoView would move the column too)
    function reveal(tab, behavior = smooth()) {
      const el = bar.value;
      if (!el || !tab) return;
      const r = tab.getBoundingClientRect(), s = el.getBoundingClientRect();
      if (r.left < s.left + EDGE) el.scrollBy({ left: r.left - s.left - EDGE, behavior });
      else if (r.right > s.right - EDGE) el.scrollBy({ left: r.right - s.right + EDGE, behavior });
    }
    const tabs = () => (bar.value ? [...bar.value.children].filter(b => b.tagName === 'BUTTON' && !b.disabled) : []);
    const chosen = () => (bar.value ? bar.value.querySelector(':scope > [aria-selected="true"], :scope > .on') : null);
    // ← → (mirrored in RTL), Home, End move the focus from tab to tab, as in every tab list; Enter or Space opens it
    function keys(e) {
      const all = tabs(), i = all.indexOf(document.activeElement);
      if (i < 0 || e.altKey || e.ctrlKey || e.metaKey) return;
      const next = rtl() ? 'ArrowLeft' : 'ArrowRight', prev = rtl() ? 'ArrowRight' : 'ArrowLeft';
      const n = e.key === next ? (i + 1) % all.length : e.key === prev ? (i - 1 + all.length) % all.length : e.key === 'Home' ? 0 : e.key === 'End' ? all.length - 1 : -1;
      if (n < 0) return;
      e.preventDefault();
      all[n].focus({ preventScroll: true });
      reveal(all[n]);
    }
    let ro = null, mo = null, was = null;
    function watchTabs() {
      edge();
      for (const c of bar.value ? bar.value.children : []) ro && ro.observe(c);
      const now = chosen();
      if (now && now !== was) { was = now; reveal(now); }
    }
    onMounted(async () => {
      await nextTick();
      const el = bar.value;
      if (!el) return;
      // tabs and their numbers come later and change: the edges follow them, and the window
      if (typeof ResizeObserver === 'function') { ro = new ResizeObserver(edge); ro.observe(el); }
      mo = new MutationObserver(watchTabs);
      mo.observe(el, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ['class', 'aria-selected'] });
      was = chosen();
      if (was) reveal(was, 'auto');
      edge();
    });
    onBeforeUnmount(() => { if (ro) ro.disconnect(); if (mo) mo.disconnect(); });
    return { bar, more, edge, slide, keys };
  },
  template: `
  <div class="ptabs-wrap" :class="{ 'more-start': more.start, 'more-end': more.end }">
    <div ref="bar" class="ptabs" :class="tabsClass" role="tablist" :aria-label="label || null" @scroll.passive="edge" @keydown="keys"><slot /></div>
    <button type="button" class="ptabs-arrow start" tabindex="-1" aria-hidden="true" @click="slide(-1)">‹</button>
    <button type="button" class="ptabs-arrow end" tabindex="-1" aria-hidden="true" @click="slide(1)">›</button>
  </div>`,
};
