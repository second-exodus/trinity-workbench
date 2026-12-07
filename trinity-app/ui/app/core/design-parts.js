import { reactive, ref } from 'vue';
import { withNames } from './lang-font.js';

export const FONTS = {
  readexpro: '"Readex Pro", system-ui, sans-serif', manrope: 'Manrope, system-ui, sans-serif',
  figtree: 'Figtree, system-ui, sans-serif', nunito: 'Nunito, system-ui, sans-serif',
  newsreader: 'Newsreader, Georgia, serif', roboto: 'Roboto, system-ui, sans-serif',
  caveat: 'Caveat, cursive', jetbrainsmono: '"JetBrains Mono", monospace', jost: 'Jost, system-ui, sans-serif',
  trinitymode: '"Trinity Mode", Georgia, serif',
  serif: 'Georgia, serif', mono: 'ui-monospace, monospace', system: 'system-ui, sans-serif',
};
export const FONT_LABELS = { readexpro: 'Readex Pro', manrope: 'Manrope', figtree: 'Figtree', nunito: 'Nunito',
  newsreader: 'Newsreader', roboto: 'Roboto', caveat: 'Caveat', jetbrainsmono: 'JetBrains Mono', jost: 'Jost',
  trinitymode: 'Trinity Mode' };
export const NAV = ['left', 'icons', 'float'];   // „Oben“ entfernt (Wunsch 20.11.); alte Designs mit nav: top fallen auf links zurück
export const TITLE_FONTS = ['trinitymode'];
export const TITLE_TEXT = 'jost';   // Begleitschrift zu Trinity Mode, leicht (300) und etwas gesperrt – vom Nutzer gewählt (Entwurf schrift-begleitung, 4)   // eigene Titelschriften, nie für Fließtext oder kleine Überschriften
export const FONT_FIELDS = [['size', 12, 22, 1, 15], ['weight', 100, 900, 100, 400], ['lineHeight', 1, 2, 0.05, 1.5]];
export const LAYOUT_FIELDS = [['width', 160, 360, 1, 240], ['density', 0.75, 1.4, 0.05, 1], ['radius', 0, 32, 1, 12], ['depth', 0, 3, 1, 0]];
export const IMAGE_FIELDS = ['background', 'logo', 'favicon', 'cover'];
const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
export const mediaMotion = reactive({ reduced: reducedMotion.matches });
reducedMotion.addEventListener('change', event => { mediaMotion.reduced = event.matches; });
export const activeMedia = reactive({ logo: '', video: '' });
export const activeIcons = ref('trinity');
const validFont = /^[a-z0-9][a-z0-9-]{0,79}\.(woff2|ttf)$/;
const validImage = /^[a-z0-9][a-z0-9-]{0,79}\.(png|jpg|webp|mp4|webm)$/;
const isVideo = value => /\.(mp4|webm)$/.test(value);
const refPattern = /^(me|team|company)\/([a-z0-9][a-z0-9-]{0,47})$/;

export function cleanDesignParts(input) {
  const font = {}, layout = {}, images = {};
  for (const [fields, source, out] of [[FONT_FIELDS, input?.font, font], [LAYOUT_FIELDS, input?.layout, layout]]) {
    for (const [key, min, max] of fields) if (typeof source?.[key] === 'number' && source[key] >= min && source[key] <= max) out[key] = source[key];
  }
  for (const key of ['display', 'body']) {
    const name = input?.font?.[key];
    if (typeof name === 'string' && (Object.hasOwn(FONTS, name) || validFont.test(name))) font[key] = name;
  }
  if (NAV.includes(input?.layout?.nav)) layout.nav = input.layout.nav;
  for (const key of IMAGE_FIELDS) {
    const name = input?.images?.[key];
    if (typeof name === 'string' && validImage.test(name) && (key === 'background' || !isVideo(name))) images[key] = name;
  }
  const parts = Object.fromEntries(Object.entries({ font, layout, images }).filter(([, value]) => Object.keys(value).length));
  if (['trinity', 'classic'].includes(input?.icons)) parts.icons = input.icons;
  return parts;
}

export function assetUrl(spec, kind, name) {
  if (typeof name !== 'string' || !(kind === 'fonts' ? validFont : validImage).test(name)) return '';
  const value = spec?.assetRef || spec?.theme || '';
  const ref = refPattern.test(value) ? value : '';
  return ref ? '/api/designs/asset/' + ref + '/' + kind + '/' + name : '';
}
export const videoUrl = spec => isVideo(spec?.images?.background) ? assetUrl(spec, 'images', spec.images.background) : '';
const url = value => value ? 'url("' + value + '")' : 'none';

const fonts = new Map();
function customFont(src) {
  if (!fonts.has(src)) {
    const name = 'trinity-design-font-' + fonts.size;
    const rule = document.createElement('style');
    rule.textContent = '@font-face { font-family: ' + name + '; src: ' + url(src) + '; font-display: swap; }';
    document.head.append(rule);
    fonts.set(src, name);
  }
  return fonts.get(src) + ', system-ui, sans-serif';
}

export function paintParts(el, spec) {
  const { font = {}, layout = {}, images = {} } = cleanDesignParts(spec);
  el.dataset.layout = layout.nav || 'left';
  // Trinity Mode ist eine Titelschrift: als Überschrift gewählt gilt sie nur für Seitentitel und Wortmarke (--font-title)
  if (el.dataset.partTitle) { el.style.removeProperty('--font-title'); el.style.removeProperty('--title-size'); delete el.dataset.partTitle; }
  if (el.dataset.titleText) { for (const p of ['--font-body', '--font-display', '--design-font-weight', '--design-tracking']) el.style.removeProperty(p); delete el.dataset.titleText; }
  for (const key of ['display', 'body']) {
    const value = font[key], src = assetUrl(spec, 'fonts', value);
    if (key === 'display' && TITLE_FONTS.includes(value)) { el.style.setProperty('--font-title', withNames(FONTS[value])); el.style.setProperty('--title-size', '2.4em'); el.style.removeProperty('--font-display'); el.dataset.partTitle = '1'; continue; }   // Titelschriften brauchen Größe
    if (key === 'body' && TITLE_FONTS.includes(value)) continue;   // als Fließtext nicht lesbar
    if (src || Object.hasOwn(FONTS, value)) el.style.setProperty('--font-' + key, withNames(src ? customFont(src) : FONTS[value]));
  }
  // Zu Trinity Mode gehört als Text-Schrift Jost in Leicht: Text und kleine Überschriften,
  // solange das Design keine eigene Text-Schrift wählt
  if (TITLE_FONTS.includes(font.display) && !(Object.hasOwn(FONTS, font.body) && !TITLE_FONTS.includes(font.body)) && !assetUrl(spec, 'fonts', font.body)) {
    el.style.setProperty('--font-body', withNames(FONTS[TITLE_TEXT])); el.style.setProperty('--font-display', withNames(FONTS[TITLE_TEXT]));
    if (font.weight === undefined) el.style.setProperty('--design-font-weight', '300');
    el.style.setProperty('--design-tracking', '.01em'); el.dataset.titleText = '1';
  }
  const values = {
    '--design-font-size': font.size === undefined ? null : font.size + 'px',
    '--design-line-height': font.lineHeight,
    '--design-nav-width': layout.width === undefined ? null : layout.width + 'px',
    '--design-density': layout.density,
    '--design-radius': layout.radius === undefined ? null : layout.radius + 'px',
    '--design-depth': layout.depth === undefined ? null : layout.depth === 0 ? 'none' : '0 ' + layout.depth * 3 + 'px ' + layout.depth * 8 + 'px var(--shadow)',
    '--design-bg': !isVideo(images.background) && assetUrl(spec, 'images', images.background) ? url(assetUrl(spec, 'images', images.background)) : 'none',
    '--design-cover': url(assetUrl(spec, 'images', images.cover)),
  };
  for (const [key, value] of Object.entries(values)) el.style.setProperty(key, value ?? 'initial');
  if (font.weight !== undefined) el.style.setProperty('--design-font-weight', font.weight);   // sonst gilt die Stärke der Vorlage (vars) oder der Begleitschrift
  if (layout.radius !== undefined) el.style.setProperty('--radius', values['--design-radius']);
}
