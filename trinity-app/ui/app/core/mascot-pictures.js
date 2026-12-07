/**
 * The pictures of a company mascot, made ready in the browser before they go to trinity-internal (docs/maskottchen.md,
 * contract 1.66: four or five pictures of one size, transparent, the feet at the lower edge).
 *
 * The template is 720 × 720 with the ground line at 670 (93 %). Every picture is laid on such a square (scaled to fit,
 * standing on its lower edge), then all are cut out with the same frame (the union of what is not transparent) and made
 * at most OUT_H high: so they keep their places to each other and the feet end at the lower edge.
 *
 *   readPicture(file)       a PNG, WebP or SVG as { img, url, opaque } (opaque: its edge is not transparent)
 *   makeReady(pics)         { name: { img } } → [{ name, mime, data }] for PUT /mascot (base64)
 *   templatePng()           the template as a PNG Blob (the ground line and the middle, in the theme's quiet line colour)
 */

export const SIDE = 720, LINE = 670, OUT_H = 256;
export const TYPES = ['image/png', 'image/webp', 'image/svg+xml'];

function square(img) {
  const c = document.createElement('canvas');
  c.width = SIDE; c.height = SIDE;
  const w = img.naturalWidth || SIDE, h = img.naturalHeight || SIDE;
  const s = Math.min(SIDE / w, SIDE / h);
  const g = c.getContext('2d');
  g.drawImage(img, (SIDE - w * s) / 2, SIDE - h * s, w * s, h * s);
  return c;
}

/** What is not transparent on the square: { x, y, w, h } or null. */
function bounds(c) {
  const d = c.getContext('2d').getImageData(0, 0, SIDE, SIDE).data;
  let x0 = SIDE, y0 = SIDE, x1 = -1, y1 = -1;
  for (let y = 0; y < SIDE; y++) for (let x = 0; x < SIDE; x++) {
    if (d[(y * SIDE + x) * 4 + 3] > 24) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
  }
  return x1 < 0 ? null : { x: x0, y: y0, w: x1 - x0 + 1, h: y1 - y0 + 1 };
}

/** Whether the edge of the square is mostly covered: then the background is not transparent. */
function opaqueEdge(c) {
  const d = c.getContext('2d').getImageData(0, 0, SIDE, SIDE).data;
  let n = 0, hard = 0;
  const at = (x, y) => { n++; if (d[(y * SIDE + x) * 4 + 3] > 200) hard++; };
  for (let i = 0; i < SIDE; i += 4) { at(i, 0); at(i, SIDE - 1); at(0, i); at(SIDE - 1, i); }
  return hard / n > 0.5;
}

export async function readPicture(file) {
  if (!file || !TYPES.includes(file.type)) throw new Error('type');
  const url = URL.createObjectURL(file);
  const img = new Image();
  img.src = url;
  try { await img.decode(); } catch { URL.revokeObjectURL(url); throw new Error('read'); }
  const c = square(img);
  if (!bounds(c)) { URL.revokeObjectURL(url); throw new Error('empty'); }
  return { img, url, opaque: opaqueEdge(c) };
}

const blobOf = (c, type) => new Promise(done => c.toBlob(done, type, 0.9));
const base64 = blob => new Promise((done, fail) => {
  const r = new FileReader();
  r.onload = () => done(String(r.result).split(',')[1] || '');
  r.onerror = fail;
  r.readAsDataURL(blob);
});

export async function makeReady(pics) {
  const names = Object.keys(pics).filter(n => pics[n] && pics[n].img);
  const squares = Object.fromEntries(names.map(n => [n, square(pics[n].img)]));
  let u = null;
  for (const n of names) {
    const b = bounds(squares[n]);
    if (!b) continue;
    u = u ? { x0: Math.min(u.x0, b.x), y0: Math.min(u.y0, b.y), x1: Math.max(u.x1, b.x + b.w), y1: Math.max(u.y1, b.y + b.h) } : { x0: b.x, y0: b.y, x1: b.x + b.w, y1: b.y + b.h };
  }
  if (!u) throw new Error('empty');
  const x = Math.max(0, u.x0 - 2), y = Math.max(0, u.y0 - 2), w = Math.min(SIDE, u.x1 + 2) - x, h = Math.min(SIDE, u.y1 + 2) - y;
  const s = Math.min(1, OUT_H / h), ow = Math.max(16, Math.round(w * s)), oh = Math.max(16, Math.round(h * s));
  const out = [];
  for (const n of names) {
    const c = document.createElement('canvas');
    c.width = ow; c.height = oh;
    const g = c.getContext('2d');
    g.imageSmoothingQuality = 'high';
    g.drawImage(squares[n], x, y, w, h, 0, 0, ow, oh);
    let blob = await blobOf(c, 'image/webp');
    if (!blob || blob.type !== 'image/webp') blob = await blobOf(c, 'image/png');
    out.push({ name: n, mime: blob.type, data: await base64(blob) });
  }
  return out;
}

export async function templatePng() {
  const c = document.createElement('canvas');
  c.width = SIDE; c.height = SIDE;
  const g = c.getContext('2d');
  g.strokeStyle = getComputedStyle(document.documentElement).getPropertyValue('--text-3').trim() || getComputedStyle(document.body).color;
  g.lineWidth = 2;
  g.setLineDash([14, 10]);
  g.beginPath(); g.moveTo(24, LINE); g.lineTo(SIDE - 24, LINE); g.stroke();
  g.lineWidth = 1;
  g.setLineDash([4, 12]);
  g.beginPath(); g.moveTo(SIDE / 2, 24); g.lineTo(SIDE / 2, LINE); g.stroke();
  return blobOf(c, 'image/png');
}
