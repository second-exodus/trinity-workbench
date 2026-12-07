import { cleanDesignParts, paintParts, assetUrl, videoUrl, activeMedia, activeIcons } from './design-parts.js';
import { reactive } from 'vue';
import { withNames } from './lang-font.js';

/**
 * Design — how the whole workbench looks, on top of the colours.
 *
 * A design is a small JSON, the same one people copy, paste and save:
 *   { type: 'glass', version: 'night', color: <#rrggbb>, changes: { bg: {…}, el: { card: {…} } } }
 * The types and their versions live in themes/design/types.json (data, not code). A version is
 *   base ← type.common ← version.cfg ← changes,
 * and the colour is computed from one base colour (OKLCH, so derived colours look equally
 * light) — or, for a version with "theme", taken from that theme file, only the accent follows
 * the chosen colour. Everything ends up as CSS variables: the theme tokens app.css already reads
 * (--bg, --surface, …) plus --e-<element>-<property> for the 14 element types, --d-bg-* for the
 * background and --m-* for motion. app.css falls back to today's look for anything not set.
 *
 * Colours inside a design are words, never values in code: a role ("accent"), a palette step
 * ("second.700", mirrored in dark: 700 → 300), an own colour ("#rrggbb") or "none". An element
 * can give a colour for one mode only in el.<type>.light / el.<type>.dark (see inMode).
 */

export const ROLES = ['bg', 'surface', 'surface-2', 'line', 'text', 'text-2', 'text-3', 'accent', 'accent-hover', 'accent-text', 'on-accent', 'accent-soft', 'lead', 'bad'];
export const SCALES = ['accent', 'tint', 'second', 'gray'];
export const STEPS = [50, 100, 200, 300, 400, 500, 600, 700, 800, 900, 950];
export const ELEMENTS = [
  ['actions', 'btn-primary'], ['actions', 'btn'], ['actions', 'icon-btn'], ['actions', 'link'],
  ['inputs', 'inp'], ['inputs', 'sw'], ['inputs', 'seg'],
  ['surfaces', 'locks'], ['surfaces', 'card'], ['surfaces', 'dialog'],
  ['nav', 'bar'], ['nav', 'aside'],
  ['small', 'tag'], ['small', 'err'],
];
export const MATERIALS = ['none', 'frost', 'clear', 'acryl', 'mica', 'tinted', 'paper'];
export const HOVERS = ['none', 'lift', 'press', 'glow'];
export const RADII = ['none', 'sm', 'md', 'lg', 'xl', 'full'];
export const SHADOW_KINDS = ['none', 'soft', 'hard', 'color', 'neu', 'clay', 'glow'];
export const BG_KINDS = ['none', 'dots', 'grid', 'lines', 'grain', 'mesh', 'blobs', 'aurora', 'dusk'];
export const HARMONIES = ['comp', 'analog', 'triad', 'split'];
export const MOTION = { level: ['off', 'calm', 'normal', 'lively'], curve: ['soft', 'spring', 'sharp'], page: ['rise', 'fade', 'slide', 'zoom', 'blur'] };
export const MODES = ['light', 'dark'];
/** Element properties that are not colours. */
const NOT_COLOUR = ['radius', 'material', 'hover', 'font', 'shadow'];
/**
 * An element in one mode: its colours for that mode (el.<type>.light / el.<type>.dark, e.g. a header in the
 * app's glass colour for light and dark) over its colours for both. Older workbenches skip the blocks and
 * keep the colours for both, so a design that names them still looks right there.
 */
export function inMode(e, mode) {
  const own = isObj(e?.[mode]) ? e[mode] : {}, out = { ...(e || {}) };
  for (const m of MODES) delete out[m];
  for (const [p, v] of Object.entries(own)) if (typeof v === 'string' && !NOT_COLOUR.includes(p)) out[p] = v;
  return out;
}

const state = reactive({ ready: false, types: [], base: null, fonts: {}, suggest: [], themes: null });
const clone = o => (o === undefined ? undefined : JSON.parse(JSON.stringify(o)));
const isObj = x => x && typeof x === 'object' && !Array.isArray(x);
function merge(a, b) {
  if (b === undefined) return clone(a);
  if (isObj(a) && isObj(b)) { const o = clone(a); for (const k of Object.keys(b)) o[k] = merge(a[k], b[k]); return o; }
  return clone(b);
}

/* ───── colour maths: sRGB ↔ OKLCH ───── */
const toLin = c => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
const toGam = c => (c <= 0.0031308 ? 12.92 * c : 1.055 * c ** (1 / 2.4) - 0.055);
const HEX = /^#[0-9a-f]{6}$/i;
const rgbOf = h => { const n = parseInt(h.slice(1), 16); return [(n >> 16 & 255) / 255, (n >> 8 & 255) / 255, (n & 255) / 255]; };
export function toOklch(hex) {
  const [r, g, b] = rgbOf(hex).map(toLin);
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b), m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b), s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  const L = 0.2104542553 * l + 0.7936177850 * m - 0.0040720468 * s, A = 1.9779984951 * l - 2.4285922050 * m + 0.4505937099 * s, B = 0.0259040371 * l + 0.7827717662 * m - 0.8086757660 * s;
  return [L, Math.hypot(A, B), (Math.atan2(B, A) * 180 / Math.PI + 360) % 360];
}
function raw(L, C, H) {
  const a = C * Math.cos(H * Math.PI / 180), b = C * Math.sin(H * Math.PI / 180);
  const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3, m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3, s = (L - 0.0894841775 * a - 1.2914855480 * b) ** 3;
  return [4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s, -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s, -0.0041960863 * l - 0.7034186147 * m + 1.7076147010 * s].map(toGam);
}
const inGamut = v => v.every(x => x >= -1e-4 && x <= 1.0001);
/** OKLCH → '#rrggbb', lowering the chroma until the colour exists on a screen. */
export function oklch(L, C, H) {
  L = Math.min(1, Math.max(0, L));
  let v = raw(L, C, H);
  if (!inGamut(v)) { let lo = 0, hi = C; for (let i = 0; i < 20; i++) { const mid = (lo + hi) / 2; if (inGamut(raw(L, mid, H))) lo = mid; else hi = mid; } v = raw(L, lo, H); }
  return '#' + v.map(x => Math.round(Math.min(1, Math.max(0, x)) * 255).toString(16).padStart(2, '0')).join('');
}
const lum = h => { const [r, g, b] = rgbOf(h).map(toLin); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
export const contrast = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };
/** The colour of this hue nearest to the middle that still reads on `bg` (WCAG AA). */
function readable(C, H, bg, dark) {
  let best = null;
  for (let i = 0; i <= 60; i++) { const L = dark ? 0.98 - i * 0.0135 : 0.12 + i * 0.0135, c = oklch(L, C, H); if (contrast(c, bg) >= 4.5) best = c; else if (best) break; }
  return best || oklch(dark ? 1 : 0, 0, 0);
}
const WHITE = oklch(1, 0, 0), BLACK = oklch(0, 0, 0);
const mix = (c, p, other = 'transparent') => `color-mix(in oklab, ${c} ${Math.round(p)}%, ${other})`;
const labOf = h => { const [L, C, H] = toOklch(h); return [L, C * Math.cos(H * Math.PI / 180), C * Math.sin(H * Math.PI / 180)]; };
/** `share` of a, the rest b, mixed in OKLab — what color-mix(in oklab, a share, b) shows. */
function mixHex(a, b, share) {
  const x = labOf(a), y = labOf(b), [L, A, B] = x.map((v, i) => v * share + y[i] * (1 - share));
  return oklch(L, Math.hypot(A, B), (Math.atan2(B, A) * 180 / Math.PI + 360) % 360);
}
/** a laid over b with the opacity `alpha`, as the screen shows it. */
const over = (a, b, alpha) => { const x = rgbOf(a), y = rgbOf(b); return '#' + x.map((v, i) => Math.round((v * alpha + y[i] * (1 - alpha)) * 255).toString(16).padStart(2, '0')).join(''); };
/**
 * A colour as the tokens write it (#rrggbb, var(--role), rgb/rgba of a theme file, a mix of this file) as
 * '#rrggbb', seen on `under`; null when it cannot be told here.
 */
function solid(value, tk, under, depth = 0) {
  const v = String(value || '').trim();
  if (HEX.test(v)) return v.toLowerCase();
  if (v === 'transparent') return under || null;
  let m = /^var\(--([a-z0-9-]+)\)$/.exec(v);
  if (m) return depth < 4 && tk[m[1]] ? solid(tk[m[1]], tk, under, depth + 1) : null;
  m = /^rgba?\((\d+),(\d+),(\d+)(?:,([\d.]+))?\)$/.exec(v.replace(/\s+/g, ''));
  if (m) {
    const hex = '#' + m.slice(1, 4).map(x => Math.min(255, +x).toString(16).padStart(2, '0')).join(''), alpha = m[4] === undefined ? 1 : Math.min(1, +m[4]);
    return alpha >= 1 ? hex : under ? over(hex, under, alpha) : null;
  }
  m = /^color-mix\(in oklab, (\S+) ([\d.]+)%, (\S+)\)$/.exec(v);
  if (m && depth < 4) {
    const a = solid(m[1], tk, under, depth + 1), share = Math.min(1, m[2] / 100);
    if (!a) return null;
    if (m[3] === 'transparent') return under ? over(a, under, share) : null;
    const b = solid(m[3], tk, under, depth + 1);
    return b ? mixHex(a, b, share) : null;
  }
  return null;
}
/** `ink` moved toward `fill` (share = how much of the ink stays), but never below `min` contrast on the fill. */
function toward(ink, fill, share, min) {
  for (let p = share; p < 1; p += 0.02) { const c = mixHex(ink, fill, p); if (contrast(c, fill) >= min) return c; }
  return ink;
}

/* ───── types ───── */
function typeOf(id) { return state.types.find(t => t.id === id); }
function themeDef(id) {
  const th = state.themes?.state.themes, def = th?.[id] || th?.['me/' + id] || th?.['team/' + id];
  return def ? state.themes.complete(def) : null;
}

/** Versions of a type; "own" lists the person's own colour templates (theme files without a design). */
export function versions(typeId) {
  if (typeId === 'own') return Object.entries(state.themes?.state.themes || {}).filter(([, d]) => !d.builtin && !d.design).map(([key, d]) => ({ id: d.id, theme: key, name: d.name }));
  // a version that is only a theme (Ruhig: Papier, Grünstich …) is called like it; one with its own cfg (Ruhig · Mit Raster,
  // the Mnemorya versions) has its own name in the locales (dz.ver.<type>.<version>)
  return (typeOf(typeId)?.versions || []).map(v => ({ ...v, name: v.theme && !v.cfg ? themeDef(v.theme)?.name : null }));
}
function versionOf(spec) {
  const vs = versions(spec.type);
  return vs.find(v => v.id === spec.version) || vs[0] || { id: 'trinity', theme: 'trinity' };
}

/** The full config of a design: base ← type ← version ← changes. */
export function resolve(spec) {
  spec = spec || {};
  const type = typeOf(spec.type) || (spec.type === 'own' ? { common: {} } : typeOf('calm'));
  const ver = versionOf({ ...spec, type: type.id || spec.type });
  let cfg = merge(merge(merge(state.base, type.common || {}), ver.cfg || {}), spec.changes || {});
  cfg.theme = (spec.type === 'own' && spec.theme && themeDef(spec.theme) ? spec.theme : ver.theme) || null;
  const fromTheme = cfg.theme ? themeDef(cfg.theme)?.brand?.accent : null;
  cfg.color = HEX.test(spec.color || '') ? spec.color.toLowerCase() : (cfg.color || fromTheme || themeDef('trinity')?.brand?.accent);
  cfg.mode = ver.mode || null;
  if (cfg.theme && !spec.changes?.look?.font) cfg.fonts = themeDef(cfg.theme)?.fonts || null;
  return cfg;
}
/** What the chosen version itself would be, without the person's changes (for "Wie in der Vorlage"). */
export const template = spec => resolve({ type: spec.type, version: spec.version, color: spec.color });
export const themeIdOf = spec => resolve(spec).theme;
export const defaultColor = (typeId, versionId) => resolve({ type: typeId, version: versionId }).color;

/* ───── palette and tokens ───── */
function scales(cfg) {
  const [, C, H] = toOklch(cfg.color), NH = neutralHue(cfg, H), H2 = (H + ({ comp: 180, analog: 30, triad: 120, split: 150 }[cfg.harm] || 120)) % 360, nC = 0.022 * (cfg.recipe?.tint ?? 0.35);
  const L = [0.97, 0.93, 0.87, 0.79, 0.71, 0.63, 0.55, 0.47, 0.39, 0.31, 0.24], F = [0.25, 0.45, 0.7, 0.9, 1, 1, 1, 0.95, 0.85, 0.7, 0.55];
  const row = (c, h) => L.map((l, i) => oklch(l, c * F[i], h));
  return { accent: row(C, H), tint: row(Math.min(C, 0.12) * 0.45, H), second: row(Math.max(C, 0.1), H2), gray: row(nC * 2.2 + 0.004, NH) };
}
/** The hue of the greys: the accent's, unless the design fixes its own (Dämmerung: blue sky, warm light). */
const neutralHue = (cfg, H) => (typeof cfg.recipe?.hue === 'number' ? cfg.recipe.hue : H);
/** The accent family from one colour, readable on `bg`. */
function accentFamily(color, bg, surface, dark) {
  const [L0, C, H] = toOklch(color), acc = dark ? oklch(Math.max(L0, 0.72), C, H) : color, aL = toOklch(acc)[0];
  return {
    accent: acc,
    'accent-hover': oklch(aL + (dark ? 0.05 : -0.05), C, H),
    'accent-text': readable(Math.min(Math.max(C, 0.02), 0.2), H, bg, dark),
    'on-accent': contrast(WHITE, acc) >= 4.5 ? WHITE : oklch(0.17, Math.min(C, 0.06), H),
    'accent-soft': mix(acc, dark ? 14 : 10),
    'accent-mid': mix(acc, dark ? 36 : 30),
  };
}
export function tokens(cfg, mode) {
  const dark = mode === 'dark';
  if (cfg.theme) {
    const def = themeDef(cfg.theme) || themeDef('trinity');
    const tk = state.themes.tokensOf(def, mode);
    if (cfg.color.toLowerCase() !== String(def.brand.accent).toLowerCase()) Object.assign(tk, accentFamily(cfg.color, tk.bg, tk.surface, dark));
    return withRoles(tk, cfg, mode);
  }
  const rc = cfg.recipe, i = dark ? 1 : 0, [, C, H] = toOklch(cfg.color), nC = 0.022 * rc.tint, NH = neutralHue(cfg, H);
  const H2 = (H + ({ comp: 180, analog: 30, triad: 120, split: 150 }[cfg.harm] || 120)) % 360;
  const t = {};
  t.bg = oklch(rc.bg[i], nC * (dark ? 0.8 : 0.6), NH);
  t.surface = rc.soft ? t.bg : oklch(rc.surface[i], nC * (dark ? 1 : 0.4), NH);
  t['surface-2'] = rc.soft ? oklch(rc.bg[i] + (dark ? 0.04 : -0.035), nC, NH) : oklch(rc.s2[i], nC, NH);
  const tC = 0.022 * (rc.ink ?? rc.tint);   // ink: how coloured the writing is (low = nearly black, however coloured the paper)
  t.text = oklch(rc.text[i], tC * (dark ? 0.5 : 0.8), NH);
  t.line = rc.soft ? t.bg : rc.lineText ? t.text : oklch(rc.line[i], nC * 1.1, NH);
  t['text-2'] = oklch(rc.text2[i], tC * 0.9, NH);
  t['text-3'] = oklch(rc.text3[i], tC * 0.9, NH);
  Object.assign(t, accentFamily(cfg.color, t.bg, t.surface, dark));
  if (rc.quiet && contrast(WHITE, t.accent) >= 3) t['on-accent'] = WHITE;   // white on the accent as Claude does, as long as it still reads (bold button text)
  if (rc.quiet) {   // quiet: marks are a breath of ink on the paper, never a second colour (Druck, Dämmerung)
    t['surface-2'] = oklch(rc.s2[i], nC * (dark ? 0.8 : 0.6), NH);
    t['accent-soft'] = mix(t.text, dark ? 12 : 7);
    t['accent-mid'] = mix(t.text, dark ? 24 : 18);
    t.line = mix(t.text, dark ? 30 : 26);   // lines are ink too: the same contrast on the paper, on a darker block and on a coloured frame
  }
  t.lead = readable(Math.max(C, 0.12), H2, t.bg, dark);
  t['logo-mid'] = oklch(dark ? 0.33 : 0.25, C * 0.45, H);
  t['logo-base'] = oklch(dark ? 0.5 : 0.38, C * 0.65, H);
  for (let k = 1; k <= 6; k++) t['wire-' + k] = oklch(dark ? 0.74 : 0.55, k === 6 ? 0.02 : 0.14, (H + (k - 1) * 60) % 360);
  t.bad = readable(0.16, 25, t.bg, dark);   // the error role (design standard D): a readable red whatever the accent; wire-4 follows the accent here
  t.scrim = mix(dark ? BLACK : t.text, dark ? 55 : 30);
  t['scrim-soft'] = mix(dark ? BLACK : t.text, dark ? 40 : 18);
  t.shadow = mix(dark ? BLACK : t.text, dark ? 45 : 10);
  t.bar = mix(t.surface, dark ? 75 : 78);
  return withRoles(t, cfg, mode);
}
function withRoles(t, cfg, mode) {
  for (const [r, v] of Object.entries(cfg.roles || {})) if (ROLES.includes(r)) { const c = colour(v, mode, cfg); if (c && c !== 'transparent') t[r] = c; }
  return t;
}

/** A colour word → a CSS colour. Roles stay variables, so they follow light/dark by themselves. */
export function colour(word, mode, cfg, sc) {
  const w = String(word || 'none');
  if (w === 'none') return 'transparent';
  if (HEX.test(w)) return w;
  const step = /^(accent|tint|second|gray)\.(\d{2,3})$/.exec(w);
  if (step) { const i = STEPS.indexOf(+step[2]); if (i < 0) return 'transparent'; const s = (sc || scales(cfg))[step[1]]; return s[mode === 'dark' ? 10 - i : i]; }
  return ROLES.includes(w) ? `var(--${w})` : 'transparent';
}
export const paletteOf = cfg => scales(cfg);

/* ───── shadows, background, elements ───── */
export function shadow(n, kind, mode, dx = 0, dy = 1) {
  if (!n || kind === 'none') return 'none';
  const k = n / 5, f = v => v.toFixed(1), dark = mode === 'dark';
  switch (kind) {
    case 'hard': { const o = 2 + 4 * k; return `${f(o * (dx || 1))}px ${f(o * (dy || 1))}px 0 var(--text)`; }
    case 'color': return `${f(dx * (2 + 6 * k))}px ${f(dy * (4 + 12 * k))}px ${f(12 + 28 * k)}px ${mix('var(--accent)', 25 + 25 * k)}`;
    case 'neu': { const o = 3 + 7 * k; return `${f(o)}px ${f(o)}px ${f(2 * o)}px ${dark ? mix(BLACK, 60) : mix('var(--text)', 20)}, ${f(-o)}px ${f(-o)}px ${f(2 * o)}px ${mix(WHITE, dark ? 6 : 95)}`; }
    case 'clay': return `${f(dx * 4)}px ${f(4 + 10 * k)}px ${f(14 + 24 * k)}px ${mix('var(--accent)', 32)}, inset 0 2px 0 ${mix(WHITE, 55)}, inset 0 -4px 8px ${mix(BLACK, 8)}`;
    case 'glow': return `0 0 ${f(6 + 22 * k)}px ${mix('var(--accent)', 35 + 30 * k)}`;
    default: return `${f(dx * (1 + 2 * k))}px ${f(dy * (1 + 3 * k))}px ${f(2 + 4 * k)}px var(--shadow), ${f(dx * (4 + 14 * k))}px ${f(dy * (6 + 20 * k))}px ${f(10 + 36 * k)}px var(--shadow)`;
  }
}
const join = (...xs) => xs.filter(x => x && x !== 'none').join(', ') || 'none';
export const noise = a => `url("data:image/svg+xml;utf8,<svg xmlns='http://www.w3.org/2000/svg' width='160' height='160'><filter id='n'><feTurbulence type='fractalNoise' baseFrequency='.9' numOctaves='3' stitchTiles='stitch'/><feColorMatrix values='0 0 0 0 .5  0 0 0 0 .5  0 0 0 0 .5  0 0 0 ${a.toFixed(2)} 0'/></filter><rect width='100%' height='100%' filter='url(%23n)'/></svg>")`;

/** The background, with grain on top of it when the design wants it (bg.grain). */
function background(b) {
  const [img, size] = pattern(b);
  if (!(b.grain > 0)) return [img, size];
  if (img === 'none') return [noise(b.grain / 100), '160px 160px'];
  const n = (img.match(/(?:gradient|url)\(/g) || []).length;
  return [noise(b.grain / 100) + ', ' + img, ['160px 160px', ...Array(n).fill(size)].join(', ')];
}
function pattern(b) {
  const base = { text: 'var(--text)', accent: 'var(--accent)', lead: 'var(--lead)' }[b.color] || 'var(--text)', c = mix(base, b.str), s = b.size;
  const A = 'var(--accent)', B = 'var(--lead)', G = 'var(--wire-5)';
  switch (b.kind) {
    case 'dots': return [`radial-gradient(${c} 1.2px, transparent 1.7px)`, `${s}px ${s}px`];
    case 'grid': return [`linear-gradient(${c} 1px, transparent 1px), linear-gradient(90deg, ${c} 1px, transparent 1px)`, `${s}px ${s}px`];
    case 'lines': return [`linear-gradient(${c} 1px, transparent 1px)`, `100% ${s}px`];
    case 'grain': return [noise(b.str / 100), '160px 160px'];
    case 'mesh': return [`radial-gradient(at 10% 12%, ${mix(A, b.str)}, transparent 42%), radial-gradient(at 92% 30%, ${mix(B, b.str * 0.9)}, transparent 45%), radial-gradient(at 55% 95%, ${mix(G, b.str * 0.6)}, transparent 50%)`, 'auto'];
    case 'blobs': {
      const P = [[12, 14, A, 9], [38, 8, B, 7], [70, 18, G, 8], [88, 46, A, 10], [22, 52, B, 10], [55, 42, A, 6], [78, 80, B, 9], [35, 86, G, 8], [8, 92, A, 7]];
      return [P.map(([x, y, col, r]) => `radial-gradient(circle at ${x}% ${y}%, ${mix(col, b.str)} 0 ${r * 0.55}%, transparent ${r}%)`).join(', '), 'auto'];
    }
    case 'aurora': return [`radial-gradient(60% 50% at 20% 30%, ${mix(A, b.str)}, transparent 70%), radial-gradient(50% 60% at 80% 60%, ${mix(B, b.str)}, transparent 70%), radial-gradient(40% 40% at 50% 100%, ${mix(G, b.str * 0.6)}, transparent 70%)`, '200% 200%'];
    case 'dusk': {   // a sky at dusk: light from below, a few long flat clouds lit by it
      const s = b.str, T = 'var(--text)';
      return [[
        `radial-gradient(55% 8% at 18% 72%, ${mix(A, s * 0.55)}, transparent 72%)`,
        `radial-gradient(42% 6% at 74% 83%, ${mix(A, s * 0.45)}, transparent 72%)`,
        `radial-gradient(36% 5% at 84% 24%, ${mix(A, s * 0.22)}, transparent 72%)`,
        `radial-gradient(30% 5% at 28% 34%, ${mix(T, s * 0.1)}, transparent 72%)`,
        `linear-gradient(180deg, transparent 28%, ${mix(A, s * 0.3)} 76%, ${mix(A, s * 0.6)} 100%)`,
      ].join(', '), 'auto'];
    }
    default: return ['none', 'auto'];
  }
}
const radius = (r, base) => ({ none: 0, sm: base * 0.66, md: base * 0.75, lg: base, xl: base * 1.33, full: 999 }[r] ?? base) + 'px';
const DUR = { off: 0, calm: 320, normal: 220, lively: 420 };
const EASE = { soft: 'cubic-bezier(.2,.7,.2,1)', spring: 'cubic-bezier(.34,1.56,.64,1)', sharp: 'cubic-bezier(.4,0,.2,1)' };

/** Shadow variables only — recomputed while "Licht folgt der Maus" moves the light. */
function shadowVars(cfg, mode, dx = 0, dy = 1) {
  const out = {};
  for (const [, id] of ELEMENTS) {
    const e = cfg.el[id]; if (!e || !('shadow' in e)) continue;
    const mat = e.material && e.material !== 'none' ? cfg.mats[e.material] : null;
    const inset = mat && mat.edge ? `inset 0 1px 0 ${mix(WHITE, mat.edge * (mode === 'dark' ? 0.18 : 0.7))}` : '';
    const n = e.shadow || 0, kind = cfg.look.sh, base = join(shadow(n, kind, mode, dx, dy), inset), hv = e.hover || 'none';
    out[`--e-${id}-shadow`] = base;
    out[`--e-${id}-hsh`] = hv === 'lift' ? join(shadow(Math.min(5, n + 2), kind === 'none' ? 'soft' : kind, mode, dx, dy), inset)
      : hv === 'press' ? join(shadow(Math.max(0, n - 1), kind, mode, dx, dy), inset)
      : hv === 'glow' ? join(base, `0 0 0 3px ${mix('var(--accent)', 28)}`, `0 0 22px ${mix('var(--accent)', 40)}`) : base;
  }
  return out;
}

/** Every CSS variable of a design in one mode. */
export function vars(spec, mode, { reduce = false } = {}) {
  const cfg = resolve(spec), sc = scales(cfg), out = {}, tk = tokens(cfg, mode);
  for (const [k, v] of Object.entries(tk)) out['--' + k] = v;
  const fonts = cfg.fonts || state.fonts[cfg.look.font] || state.fonts.trinity;
  if (fonts) for (const k of ['display', 'body', 'mono']) if (fonts[k]) out['--font-' + k] = withNames(fonts[k]);
  // Titelschrift, Stärke und Laufweite kommen nur aus manchen Vorgaben (Vorlage Trinity) – sonst leer, damit nichts vom vorigen Design hängen bleibt
  out['--font-title'] = fonts?.title || null;
  out['--design-font-weight'] = fonts?.weight || null;
  out['--design-tracking'] = fonts?.tracking || null;
  out['--radius'] = cfg.look.rad + 'px';
  out['--title-size'] = (cfg.look.title || 1.55) + 'em';
  out['--font-nav'] = cfg.look.nav === 'display' ? 'var(--font-display)' : 'var(--font-body)';   // tabs and side bar: the UI font, or the headings' (Druck: serif)
  out['--nav-size'] = cfg.look.nav === 'display' ? '1.08em' : '1em';
  out['--nav-k'] = cfg.look.nav === 'display' ? '1.08' : '1';   // the page title: Druck sets it big, like a print
  out['--bw'] = cfg.look.bw + 'px';
  out['--d-white'] = WHITE;
  const [img, size] = background(cfg.bg);
  out['--d-bg-image'] = img; out['--d-bg-size'] = size;
  out['--d-bg-anim'] = cfg.bg.kind === 'aurora' && cfg.bg.anim && !reduce ? 'd-aurora 18s ease-in-out infinite alternate' : 'none';
  out['--m-dur'] = (reduce ? 0 : DUR[cfg.motion.level] ?? 220) + 'ms';
  out['--ease'] = EASE[cfg.motion.curve] || EASE.soft;
  out['--m-page'] = 'd-' + (MOTION.page.includes(cfg.motion.page) ? cfg.motion.page : 'rise');
  for (const [, id] of ELEMENTS) {
    const e = inMode(cfg.el[id], mode), set = (p, x) => { out[`--e-${id}-${p}`] = x; };
    const mat = e.material && e.material !== 'none' ? cfg.mats[e.material] : null;
    for (const [p, v] of Object.entries(e)) if (typeof v === 'string' && !NOT_COLOUR.includes(p)) set(p, colour(v, mode, cfg, sc));
    if (ELEMENT_FONTS.includes(id)) {
      const font = ELEMENT_FONT_OPTIONS.slice(1).includes(e.font) ? 'var(--font-' + e.font + ')' : 'inherit';
      set('font', font);
    }
    if ('radius' in e) set('radius', radius(e.radius, cfg.look.rad));
    if (mat) {
      const fill = colour(e.fill, mode, cfg, sc), tinted = mat.tint ? `color-mix(in oklab, ${fill}, var(--accent) ${mat.tint}%)` : fill;
      set('fill', mix(tinted, mat.op));
      set('border', e.border && e.border !== 'none' ? `color-mix(in oklab, ${colour(e.border, mode, cfg, sc)}, ${WHITE} ${Math.round(mat.edge * 0.45)}%)` : mix(WHITE, mat.edge * (mode === 'dark' ? 0.14 : 0.45)));
      set('filter', mat.blur ? `blur(${mat.blur}px) saturate(${mat.sat}%)` : 'none');
      set('grain', mat.grain ? noise(mat.grain / 100 * 0.55) : 'none');
    } else { set('filter', 'none'); set('grain', 'none'); }
    const hv = e.hover || 'none';
    set('htf', hv === 'lift' ? 'translateY(-2px)' : hv === 'press' ? 'translateY(1px) scale(.985)' : 'none');
    if (id === 'bar' || id === 'aside') Object.assign(out, onPart(id, e, mat, { cfg, mode, sc, tk, icon: inMode(cfg.el['icon-btn'], mode) }));
  }
  Object.assign(out, shadowVars(cfg, mode));
  return out;
}

/**
 * The colours of everything that sits on the header (bar) or the side bar (aside): chips, the parts in the
 * middle, group titles, small labels. They follow that part's own text colour (el.<part>.text), never the
 * page's text-2 / text-3 — on a strongly coloured part those would not read. From the text colour and what
 * the fill looks like on the page (its material included) come, each kept readable on the fill:
 *   --e-<part>-text-1   the full ink: the bar's text; on the side bar the page's text where it reads as well
 *                       as the side bar's own text (that one is the quieter link colour), else that one
 *   --e-<part>-text-2   quieter (about the page's text-2), at least 4.5:1
 *   --e-<part>-text-3   faint (about text-3), at least 3:1
 *   --e-<part>-text-line  lines and chip borders
 *   --e-<part>-text-mark  the accent for dots and marks where it stands out at least as on a plain light page (2:1), else the ink
 *   --e-<part>-text-accent  the accent text where it reads (4.5:1), else the ink
 *   --e-bar-text-icon / -hicon  icon buttons without a fill of their own, at rest and on hover
 * When a colour cannot be worked out here, the steps are the ink with transparency (color-mix).
 */
function onPart(id, e, mat, { cfg, mode, sc, tk, icon }) {
  const p = `--e-${id}-text-`, page = solid(tk.bg, tk, null), ink = colour(e.text || (id === 'bar' ? 'text' : 'text-2'), mode, cfg, sc);
  let fill = page && (!e.fill || e.fill === 'none' ? page : solid(colour(e.fill, mode, cfg, sc), tk, page));
  if (fill && mat) {
    const accent = solid(tk.accent, tk, page);
    if (mat.tint && accent) fill = mixHex(fill, accent, 1 - mat.tint / 100);
    fill = over(fill, page, mat.op / 100);
  }
  const own = fill && solid(ink, tk, fill), text = fill && solid(tk.text, tk, fill);
  const strong = !own ? ink : id === 'aside' && text && contrast(text, fill) >= contrast(own, fill) ? 'var(--text)' : own;
  const S = solid(strong, tk, fill) || own;
  const reads = (word, min) => { const c = fill && solid(colour(word, mode, cfg, sc), tk, fill); return c && contrast(c, fill) >= min; };
  const out = !S ? { [p + '1']: ink, [p + '2']: mix(ink, 70), [p + '3']: mix(ink, 57), [p + 'line']: mix(ink, 14), [p + 'mark']: 'var(--accent)', [p + 'accent']: 'var(--accent-text)' } : {
    [p + '1']: strong,
    [p + '2']: toward(S, fill, 0.7, 4.5),
    [p + '3']: toward(S, fill, 0.57, 3),
    [p + 'line']: mixHex(S, fill, 0.14),
    [p + 'mark']: reads('accent', 2) ? 'var(--accent)' : strong,
    [p + 'accent']: reads('accent-text', 4.5) ? 'var(--accent-text)' : strong,
  };
  if (id === 'bar') {   // icon buttons with a fill of their own keep their colours, the others sit on the bar
    const bare = w => !w || w === 'none';
    out[p + 'icon'] = bare(icon.fill) ? out[p + '2'] : null;
    out[p + 'hicon'] = bare(icon.hfill) ? strong : null;
  }
  return out;
}

/* ───── the JSON people pass around ───── */
const ID = /^[a-z0-9][a-z0-9-]{0,47}$/;
/** A design from pasted text; null when it is not one. Unknown keys are dropped. */
export function parse(text) {
  let o; try { o = typeof text === 'string' ? JSON.parse(text) : text; } catch { return null; }
  if (!isObj(o)) return null;
  const d = isObj(o.design) ? o.design : o;
  if (!ID.test(String(d.type || '')) || !ID.test(String(d.version || ''))) return null;
  return { ...cleanDesignParts({ ...d, ...o }), type: d.type, version: d.version, color: HEX.test(d.color || '') ? d.color.toLowerCase() : undefined, changes: isObj(d.changes) ? clean(d.changes) : {} };
}
/** Only known keys with plausible values survive (the same rules as the server). */
function clean(ch) {
  const out = {}, num = (x, lo, hi) => typeof x === 'number' && x >= lo && x <= hi;
  const word = x => typeof x === 'string' && (x === 'none' || HEX.test(x) || ROLES.includes(x) || /^(accent|tint|second|gray)\.\d{2,3}$/.test(x));
  if (HARMONIES.includes(ch.harm)) out.harm = ch.harm;
  if (isObj(ch.look)) { const l = {}; if (num(ch.look.rad, 0, 40)) l.rad = ch.look.rad; if (num(ch.look.title, 1, 3)) l.title = ch.look.title; if (['display', 'body'].includes(ch.look.nav)) l.nav = ch.look.nav; if (num(ch.look.bw, 0, 4)) l.bw = ch.look.bw; if (SHADOW_KINDS.includes(ch.look.sh)) l.sh = ch.look.sh; if (typeof ch.look.font === 'string' && ID.test(ch.look.font)) l.font = ch.look.font; out.look = l; }
  if (isObj(ch.recipe)) { const r = {}; if (num(ch.recipe.tint, 0, 4)) r.tint = ch.recipe.tint; if (num(ch.recipe.hue, 0, 360)) r.hue = ch.recipe.hue; if (num(ch.recipe.ink, 0, 4)) r.ink = ch.recipe.ink; out.recipe = r; }
  if (isObj(ch.bg)) { const b = {}; if (BG_KINDS.includes(ch.bg.kind)) b.kind = ch.bg.kind; if (num(ch.bg.size, 4, 80)) b.size = ch.bg.size; if (num(ch.bg.str, 0, 100)) b.str = ch.bg.str; if (['text', 'accent', 'lead'].includes(ch.bg.color)) b.color = ch.bg.color; if (typeof ch.bg.anim === 'boolean') b.anim = ch.bg.anim; if (num(ch.bg.grain, 0, 100)) b.grain = ch.bg.grain; out.bg = b; }
  if (isObj(ch.mats)) { out.mats = {}; for (const m of MATERIALS.slice(1)) if (isObj(ch.mats[m])) { const x = {}; for (const [k, lo, hi] of [['blur', 0, 60], ['op', 0, 100], ['sat', 50, 300], ['edge', 0, 100], ['grain', 0, 100], ['tint', 0, 100]]) if (num(ch.mats[m][k], lo, hi)) x[k] = ch.mats[m][k]; out.mats[m] = x; } }
  if (isObj(ch.motion)) { const m = {}; for (const k of ['level', 'curve', 'page']) if (MOTION[k].includes(ch.motion[k])) m[k] = ch.motion[k]; for (const k of ['stagger', 'follow']) if (typeof ch.motion[k] === 'boolean') m[k] = ch.motion[k]; out.motion = m; }
  if (isObj(ch.roles)) { out.roles = {}; for (const r of ROLES) if (word(ch.roles[r]) && ch.roles[r] !== 'none' && !ROLES.includes(ch.roles[r])) out.roles[r] = ch.roles[r]; }
  if (isObj(ch.el)) {
    out.el = {};
    for (const [, id] of ELEMENTS) {
      const src = ch.el[id]; if (!isObj(src)) continue; const e = {};
      for (const [p, v] of Object.entries(src)) {
        if (p === 'radius') { if (RADII.includes(v)) e[p] = v; }
        else if (p === 'shadow') { if (num(v, 0, 5)) e[p] = Math.round(v); }
        else if (p === 'material') { if (MATERIALS.includes(v)) e[p] = v; }
        else if (p === 'hover') { if (HOVERS.includes(v)) e[p] = v; }
        else if (p === 'font') { if (ELEMENT_FONTS.includes(id) && ELEMENT_FONT_OPTIONS.includes(v)) e[p] = v; }
        else if (MODES.includes(p)) {   // colours for one mode only, e.g. dark: { fill: 'tint.800', text: 'text' }
          if (!isObj(v)) continue;
          const own = {};
          for (const [q, w] of Object.entries(v)) if (/^[a-z]{2,8}$/.test(q) && !NOT_COLOUR.includes(q) && !MODES.includes(q) && word(w)) own[q] = w;
          if (Object.keys(own).length) e[p] = own;
        }
        else if (/^[a-z]{2,8}$/.test(p) && word(v)) e[p] = v;
      }
      out.el[id] = e;
    }
  }
  return out;
}
/** The text for "JSON kopieren". */
export function stringify(spec, name) {
  return JSON.stringify({ trinityDesign: 1, name: name || undefined, ...cleanDesignParts(spec), type: spec.type, version: spec.version, color: spec.color, changes: spec.changes && Object.keys(spec.changes).length ? spec.changes : undefined }, null, 2);
}

/* ───── live: apply to the page ───── */
let current = null, light = null, raf = 0;
function setAll(el, map) { for (const [k, v] of Object.entries(map)) v == null ? el.style.removeProperty(k) : el.style.setProperty(k, v); }

export const Design = {
  state,
  async init(themes) {
    state.themes = themes;
    try {
      const d = await fetch('./themes/design/types.json').then(r => r.json());
      Object.assign(state, { types: d.types || [], base: d.base, fonts: d.fonts || {}, suggest: d.suggest || [] });
    } catch { /* without the file the workbench keeps today's look */ }
    state.ready = !!state.base;
    // Licht folgt der Maus: shadows fall away from the pointer
    document.addEventListener('pointermove', e => {
      if (!current || !current.cfg.motion.follow || current.reduce) return;
      light = { dx: -((e.clientX / innerWidth) - 0.5) * 2, dy: -((e.clientY / innerHeight) - 0.5) * 2 };
      if (!raf) raf = requestAnimationFrame(() => { raf = 0; setAll(document.documentElement, shadowVars(current.cfg, current.mode, light.dx, light.dy)); });
    });
  },
  /** Write a design onto <html> (after the theme wrote its tokens). */
  apply(spec, mode, reduce) {
    if (!state.ready) return;
    const root = document.documentElement, cfg = resolve(spec);
    setAll(root, vars(spec, mode, { reduce }));
    paintParts(root, spec);
    activeIcons.value = spec?.icons === 'classic' ? 'classic' : 'trinity';
    activeMedia.logo = assetUrl(spec, 'images', spec?.images?.logo);
    activeMedia.video = reduce ? '' : videoUrl(spec);
    const icon = document.querySelector('link[rel="icon"]');
    if (icon) {
      const url = assetUrl(spec, 'images', spec?.images?.favicon);
      icon.href = url || './favicon.svg';
      if (url) icon.removeAttribute('type'); else icon.type = 'image/svg+xml';
    }
    root.classList.toggle('d-stagger', !!cfg.motion.stagger && !reduce);
    root.classList.toggle('d-bg', cfg.bg.kind !== 'none');
    current = { cfg, mode, reduce };
  },
  /** Variables for a small preview (a design card) — set on that element only. */
  paint(el, spec, mode) { if (state.ready) { setAll(el, vars(spec, mode, { reduce: true })); paintParts(el, spec); } },
};
import { ELEMENT_FONT_OPTIONS, ELEMENT_FONTS } from '../data/design-targets.js';
