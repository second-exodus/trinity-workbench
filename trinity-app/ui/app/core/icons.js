import { reactive } from 'vue';
import { api } from './api.js';

/**
 * The small pictures of the puzzles (engine/lib/puzzle-icon.js, docs/puzzle-bilder.md): one list for all lists and cards,
 * loaded once and again after a change. A picture is drawn small here, in the browser: the program has no image library.
 */
export const icons = reactive({ map: {}, settings: null, loaded: false });
let loading = null;

export function loadIcons(force = false) {
  if (loading) return loading;
  if (icons.loaded && !force) return Promise.resolve();
  loading = api.puzzleIcons().then(r => { icons.map = r.icons || {}; icons.settings = r.settings || null; icons.loaded = true; }).catch(() => {}).finally(() => { loading = null; });
  return loading;
}

export const hasIcon = (kind, id) => !!icons.map[`${kind}:${id}`];
export function iconUrl(kind, id) {
  const x = icons.map[`${kind}:${id}`];
  return x ? '/api/puzzle-icon?' + new URLSearchParams({ kind, id, v: String(x.v) }) : '';
}
/** The picture of a card on the platform (contract 1.23: item.icon). */
export const platformIconUrl = item => (item && item.icon ? '/api/platform/icon?' + new URLSearchParams({ id: item.id, h: item.icon.hash }) : '');

const toImage = file => new Promise((resolve, reject) => {
  const url = URL.createObjectURL(file), img = new Image();
  img.onload = () => resolve({ img, done: () => URL.revokeObjectURL(url) });
  img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('not-image')); };
  img.src = url;
});
const size = data => Math.floor((data.length * 3) / 4);

/**
 * A wide picture (an area's, a topic's, a condition's; components/AreasView.js): keeps its shape, the longer side at
 * most maxSide, webp (jpeg where the browser cannot write webp) with less quality until it fits. A video goes as it is.
 * → { mime, data (base64) }; throws Error('not-image').
 */
export async function shrinkWide(file, maxSide = 1600, maxKb = 450) {
  if (/^video\/(mp4|webm)$/.test(file.type)) {
    const data = await new Promise((ok, no) => { const r = new FileReader(); r.onload = () => ok(String(r.result).split(',')[1]); r.onerror = no; r.readAsDataURL(file); });
    return { mime: file.type, data };
  }
  const { img, done } = await toImage(file);
  try {
    const w0 = img.naturalWidth, h0 = img.naturalHeight;
    if (!w0 || !h0) throw new Error('not-image');
    const k = Math.min(1, maxSide / Math.max(w0, h0)), c = document.createElement('canvas');
    c.width = Math.round(w0 * k); c.height = Math.round(h0 * k);
    const g = c.getContext('2d');
    g.imageSmoothingQuality = 'high';
    g.drawImage(img, 0, 0, c.width, c.height);
    let out = '', mime = 'image/webp';
    for (const q of [0.86, 0.76, 0.66, 0.56, 0.46]) {
      out = c.toDataURL('image/webp', q);
      if (!out.startsWith('data:image/webp')) { out = c.toDataURL('image/jpeg', q); mime = 'image/jpeg'; }
      if (size(out.slice(out.indexOf(',') + 1)) <= maxKb * 1024) break;
    }
    return { mime, data: out.slice(out.indexOf(',') + 1) };
  } finally { done(); }
}

/**
 * A chosen file as the picture to send: an SVG stays text; anything else is cut to a square from its middle and drawn
 * at the size that is set, as webp (jpeg where the browser cannot write webp), with less quality until it fits.
 * → { svg } or { ext, data (base64) }; throws Error('not-image').
 */
export async function shrink(file, px = 256, maxKb = 100) {
  if (file.type === 'image/svg+xml' || /\.svg$/i.test(file.name)) return { svg: await file.text() };
  const { img, done } = await toImage(file);
  try {
    const side = Math.min(img.naturalWidth, img.naturalHeight);
    if (!side) throw new Error('not-image');
    const c = document.createElement('canvas');
    c.width = c.height = px;
    const g = c.getContext('2d');
    g.imageSmoothingQuality = 'high';
    g.drawImage(img, (img.naturalWidth - side) / 2, (img.naturalHeight - side) / 2, side, side, 0, 0, px, px);
    let out = '', ext = 'webp';
    for (const q of [0.86, 0.72, 0.58, 0.44, 0.3]) {
      out = c.toDataURL('image/webp', q);
      if (!out.startsWith('data:image/webp')) {
        const ground = getComputedStyle(document.documentElement).getPropertyValue('--surface').trim();
        if (ground) { g.globalCompositeOperation = 'destination-over'; g.fillStyle = ground; g.fillRect(0, 0, px, px); }
        out = c.toDataURL('image/jpeg', q); ext = 'jpg';
      }
      if (size(out.slice(out.indexOf(',') + 1)) <= maxKb * 1024) break;
    }
    return { ext, data: out.slice(out.indexOf(',') + 1) };
  } finally { done(); }
}
