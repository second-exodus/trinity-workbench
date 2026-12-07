import { reactive } from 'vue';
import { load, store } from './storage.js';
import { withNames } from './lang-font.js';

/**
 * Theme — the one source of colors. A theme is a JSON file in themes/ with a light and
 * a dark block; this singleton writes the active tokens as CSS variables on <html>.
 * Components only ever use token names: var(--surface), var(--accent), …
 * `bar` (glass) and `accent-soft` are derived, so a template only sets the basics.
 */

export const EDITABLE = ['bg', 'surface', 'surface-2', 'line', 'text', 'text-2', 'text-3', 'accent', 'accent-text', 'accent-hover', 'on-accent', 'logo-mid', 'logo-base', 'lead', 'bad'];
const CUSTOM_KEY = 'trinity-themes-v1';
// fonts of a template: title (page titles and the wordmark, Trinity Mode), display, body, mono
const FONT_ROLES = ['title', 'display', 'body', 'mono'];

export const designKey = (scope, id) => scope + '/' + id;
const after = [];   // Design paints over the tokens after every apply
const state = reactive({ themes: {}, theme: 'trinity', mode: 'system', resolved: 'light', draft: null });
export const themeById = id => state.themes[id] || state.themes['me/' + id] || state.themes['team/' + id];
export const specOfTheme = def => def && ({ ...(def.design || { type: 'own', version: def.id, changes: {} }), font: def.font, layout: def.layout, images: def.images, icons: def.icons ?? def.design?.icons });
const mq = window.matchMedia ? window.matchMedia('(prefers-color-scheme: dark)') : null;

function rgba(hex, a) {
  const n = parseInt(hex.slice(1), 16);
  return `rgba(${n >> 16},${(n >> 8) & 255},${n & 255},${a})`;
}

/** Templates only carry what they change; everything else comes from the Trinity theme. */
function complete(def) {
  const base = state.themes.trinity;
  return { ...def, brand: { ...base.brand, ...def.brand }, light: { ...base.light, ...def.light }, dark: { ...base.dark, ...def.dark }, fonts: { ...base.fonts, ...def.fonts } };
}

export function tokensOf(def, mode) {
  const tk = { accent: def.brand.accent, ...def[mode] };
  if (!tk.bar) tk.bar = rgba(tk.surface, mode === 'dark' ? 0.75 : 0.78);
  if (!tk['accent-soft']) tk['accent-soft'] = rgba(tk.accent, mode === 'dark' ? 0.12 : 0.08);
  if (!tk.bad) tk.bad = tk['wire-4'] || tk.accent;   // the error role (design standard D): wire-4 of every theme unless it names its own
  if (!tk['accent-mid']) tk['accent-mid'] = rgba(tk.accent, mode === 'dark' ? 0.36 : 0.30);
  return tk;
}

function resolve() {
  return state.mode === 'system' ? (mq && mq.matches ? 'dark' : 'light') : state.mode;
}

function apply() {
  if (!state.themes.trinity) return;
  const def = complete(state.draft || themeById(state.theme) || state.themes.trinity);
  state.resolved = resolve();
  const root = document.documentElement;
  for (const [k, v] of Object.entries(tokensOf(def, state.resolved))) root.style.setProperty('--' + k, v);
  // the font roles; weight and tracking of a template go through the design (core/design.js vars: --design-font-weight, --design-tracking)
  for (const k of FONT_ROLES) root.style.setProperty('--font-' + k, def.fonts[k] ? withNames(def.fonts[k]) : null);
  root.dataset.mode = state.resolved;
  root.style.colorScheme = state.resolved;
  for (const fn of after) fn(state.resolved);
}

const post = (url, body) => fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }).then(r => r.json());

/** Own themes live as files (engine/lib/themes.js): me = this machine, team = the project. */
async function loadOwn() {
  let own;
  try { own = await fetch('/api/designs').then(r => r.json()); } catch { return; }
  for (const [id, def] of Object.entries(state.themes)) if (!def.builtin) delete state.themes[id];
  // 1.49: the company design of trinity-internal (scope company, read only here; core/company-design.js)
  for (const def of [...own.team, ...own.me, ...(own.company || [])]) state.themes[designKey(def.scope, def.id)] = def;
}

/** Themes from the time they lived only in this browser move to "me" once. */
async function moveOldOnes() {
  const old = load(CUSTOM_KEY, {}) || {};
  const ids = Object.keys(old).filter(id => !themeById(id));
  for (const id of ids) {
    try { if ((await post('/api/designs', { id, scope: 'me', def: old[id] })).ok) delete old[id]; }
    catch { break; }
  }
  store(CUSTOM_KEY, Object.fromEntries(Object.entries(old).filter(([id]) => !themeById(id))));
  if (ids.length) await loadOwn();
}

export const Theme = {
  state,
  async init() {
    const ids = await fetch('./themes/index.json').then(r => r.json());
    const defs = await Promise.all(ids.map(id => fetch(`./themes/${id}.json`).then(r => r.json())));
    ids.forEach((id, i) => { state.themes[id] = { ...defs[i], builtin: true }; });
    await loadOwn();
    await moveOldOnes();
    if (mq) mq.addEventListener('change', () => { if (state.mode === 'system') apply(); });
    apply();
  },
  set(patch) {
    Object.assign(state, patch);
    if (!themeById(state.theme)) state.theme = 'trinity';
    apply();
  },
  /** Live preview while a template is edited; null ends it. */
  preview(def) { state.draft = def; apply(); },
  /** Run after every apply (the design writes its variables on top). */
  onApply(fn) { after.push(fn); },
  tokensOf,
  /** Full token set of a theme, e.g. for the preview tiles. */
  tokens(mode, id = 'trinity') { return tokensOf(complete(themeById(id) || state.themes.trinity), mode); },
  complete,
  /** Own templates: scope 'me' (this machine, all projects) or 'team' (this project, committed). */
  async save(id, def, scope = 'me', source) {
    const r = await post('/api/designs', { id, scope, def, source });
    if (r.ok) {
      state.themes[designKey(scope, id)] = r.theme;
      apply();
    }
    return r;
  },
  async remove(key) {
    const def = themeById(key);
    if (!def || def.builtin) return;
    const r = await post('/api/designs/remove', { id: def.id, scope: def.scope });
    if (r.ok) {
      delete state.themes[designKey(def.scope, def.id)];
      this.set({});
    }
    return r;
  },
  /** Live: a theme file changed on disk (e.g. a teammate's theme came in with a pull). */
  async reload() { await loadOwn(); apply(); },
};
