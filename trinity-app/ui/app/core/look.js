import { reactive, shallowRef, watch } from 'vue';
import { load, store } from './storage.js';
import { Theme, themeById, specOfTheme, designKey } from './theme.js';
import { Design, resolve, themeIdOf } from './design.js';
import { mediaMotion } from './design-parts.js';
import { I18n } from './i18n.js';

/**
 * Personal look: language, mode, design and comfort settings. Only for this person, never committed.
 * The source is a file of the person's own (engine/lib/look-file.js: ~/.trinity/look.json, path
 * shown and changeable in Aussehen); the browser keeps a copy only to paint the first frame.
 * The design (type, version, colour, changes — see core/design.js) decides colours, glass, shadows,
 * background and motion; "Bewegung aus" and the system's "less motion" always win over it.
 */

const KEY = 'trinity-look-v1';
const DEFAULT_DESIGN = () => ({ type: 'calm', version: 'trinity', changes: {} });

export function defaults(lang) {
  return { lang, mode: 'system', motion: 'on', scale: '1', space: '1', mascot: 'rare', design: DEFAULT_DESIGN() };
}

let saved = load(KEY, {}) || {};
export const look = reactive({ ...defaults(''), ...saved });
/** Where the look file is (shown in Aussehen) and whether it could be written. */
export const designPreview = shallowRef(null);
const paintedDesign = () => designPreview.value || lookOver.design || look.design;   // preview (Gestalten) › company design (internal) › own
export const lookFile = reactive({ path: '', ok: true, loaded: false });

/**
 * 1.49: a design shown instead of the person's own while it is set — the company design inside trinity-internal
 * (core/company-design.js). Never saved: leaving the internal brings the own look back as it was.
 */
export const lookOver = reactive({ design: null });

export const motionOn = () => look.motion === 'on' && !mediaMotion.reduced;

/** Before the design studio, theme, glass and corners were separate settings — carry them over once. */
function migrate() {
  if (saved.design) return;
  const d = DEFAULT_DESIGN(), th = saved.theme;
  if (th && th !== 'trinity') {
    const def = themeById(th);
    if (def?.builtin) d.version = th;
    else if (def) Object.assign(d, { type: 'own', version: th });
  }
  if (saved.radius && saved.radius !== '12') d.changes.look = { rad: +saved.radius };
  look.design = d;
  delete look.theme; delete look.glass; delete look.radius;
}

/** Read the look file once at start; the first time the browser's copy becomes the file. */
export async function loadLookFile() {
  try {
    const r = await fetch('/api/look').then(x => x.json());
    lookFile.path = r.path || '';
    if (r.look) { saved = { ...r.look }; Object.assign(look, defaults(look.lang), r.look); }
    else pushSoon(0);
  } catch { lookFile.ok = false; }
  lookFile.loaded = true;
}
let timer = 0;
function pushSoon(ms = 400) {
  clearTimeout(timer);
  timer = setTimeout(async () => {
    try {
      const r = await fetch('/api/look', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ look: { ...look } }) }).then(x => x.json());
      lookFile.ok = !!r.ok; if (r.path) lookFile.path = r.path;
    } catch { lookFile.ok = false; }
  }, ms);
}
/** Move the look file; returns the server's answer ({ ok, path } or { ok: false, error }). */
export async function moveLookFile(to) {
  const r = await fetch('/api/look/path', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ path: to }) }).then(x => x.json()).catch(() => ({ ok: false, error: 'write' }));
  if (r.ok) lookFile.path = r.path;
  return r;
}

function paint() {
  const still = !motionOn() || resolve(paintedDesign()).motion.level === 'off';
  Theme.set({ theme: themeIdOf(paintedDesign()) || 'trinity', mode: look.mode });   // tokens first, the design paints over them (Theme.onApply)
  if (I18n.state.lang !== look.lang) I18n.set(look.lang);
  const root = document.documentElement;
  root.style.setProperty('--scale', look.scale);
  root.style.setProperty('--space', look.space);
  root.style.setProperty('--design-space', look.space);
  root.classList.toggle('still', still);
}

function apply() {
  paint();
  store(KEY, { ...look });
  if (lookFile.loaded) pushSoon();
}

/** The project's language counts until the person picks one in the panel. */
export function initLook(projectLang) {
  if (!saved.lang) look.lang = projectLang;   // saved = the look file, or the browser's copy before there was one
  migrate();
  Theme.onApply(mode => Design.apply(paintedDesign(), mode, !motionOn() || resolve(paintedDesign()).motion.level === 'off'));
  watch(() => mediaMotion.reduced, apply);
  watch(() => lookOver.design, apply);
  // the company design follows the part one is in; loaded here so App.js stays as it is
  import('./company-design.js').then(m => m.initCompanyDesign()).catch(() => {});
  apply();
  watch(designPreview, paint);
  watch(look, apply, { deep: true });
  // an own theme in use: when it changes (saved again here, by the team or by Trinity), the look follows
  watch(() => { const id = look.design?.theme, d = id && specOfTheme(themeById(id)); return d ? JSON.stringify(d) : ''; }, js => {
    if (!js) return;
    const id = look.design.theme, d = JSON.parse(js), { theme, ...now } = look.design;
    if (JSON.stringify({ ...now, changes: now.changes || {} }) !== JSON.stringify({ ...d, changes: d.changes || {} })) look.design = { ...d, theme: id };
  }, { immediate: true });
}

/** Take an own theme (Einstellungen › Aussehen › Eigene Themes): its design, and its mode when it is made for one only. */
export function useTheme(id) {
  const def = themeById(id);
  if (!def || def.builtin) return false;
  look.design = { ...JSON.parse(JSON.stringify(specOfTheme(def))), theme: designKey(def.scope, def.id) };
  if (Array.isArray(def.modes) && def.modes.length === 1) look.mode = def.modes[0];
  return true;
}
/** A design changed by hand is no longer the theme it came from. */
export const ownDesign = d => { const { theme, ...rest } = d || {}; const def = themeById(theme); return def ? { ...rest, assetRef: d.assetRef || designKey(def.scope, def.id) } : rest; };

export function resetLook() {
  Object.assign(look, defaults(look.lang));
}
