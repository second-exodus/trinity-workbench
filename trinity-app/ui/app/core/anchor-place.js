/**
 * The place of a box that hangs at an element or at the pointer (core/anchor.js): pure arithmetic, no page, no Vue, so
 * it can be tested on its own (engine/test/anchor.test.js).
 *
 * placeIn(anchor, size, opts, env) → { left, top, maxHeight, flipped } in CSS pixels for a position: fixed box
 *   anchor  { left, top, right, bottom } in zoomed pixels (getBoundingClientRect; the pointer: right = left, bottom = top)
 *   size    { width, height } of the box in CSS pixels (0 while it is not drawn yet)
 *   opts    side 'below' | 'above' | 'beside', align 'start' | 'end', gap (8), margin (8)
 *   env     { zoom, width, height, rtl }: the zoom of the page (core/screen.js), the window in zoomed pixels, the direction
 * Rects are zoomed on large screens, CSS lengths are not: everything is divided by the zoom first.
 */
export function placeIn(raw, size = {}, opts = {}, env = {}) {
  const z = env.zoom || 1, gap = opts.gap ?? 8, m = opts.margin ?? 8;
  const a = { left: raw.left / z, top: raw.top / z, right: (raw.right ?? raw.left) / z, bottom: (raw.bottom ?? raw.top) / z };
  const vw = (env.width || 0) / z, vh = (env.height || 0) / z;
  const w = Math.min(size.width || 0, vw - 2 * m), h = size.height || 0;
  const rtl = !!env.rtl;
  const side = opts.side || 'below';
  let left, top, flipped = false;
  if (side === 'beside') {
    const toEnd = rtl ? a.left - gap - w : a.right + gap, toStart = rtl ? a.right + gap : a.left - gap - w;
    const fits = x => x >= m && x + w <= vw - m;
    left = fits(toEnd) || !fits(toStart) ? toEnd : toStart;
    flipped = left === toStart;
    top = a.top;
  } else {
    const below = a.bottom + gap, above = a.top - gap - h;
    const roomBelow = vh - m - below, roomAbove = a.top - gap - m;
    const up = side === 'above' ? !(roomAbove < h && roomBelow > roomAbove) : roomBelow < h && roomAbove > roomBelow;
    top = up ? above : below;
    flipped = up !== (side === 'above');
    const start = (opts.align === 'end') !== rtl ? a.right - w : a.left;
    left = start;
  }
  left = Math.max(m, Math.min(left, vw - m - w));
  const maxHeight = Math.max(80, vh - 2 * m);
  top = Math.max(m, Math.min(top, vh - m - Math.min(h, maxHeight)));
  return { left: Math.round(left), top: Math.round(top), maxHeight: Math.round(maxHeight), flipped };
}
