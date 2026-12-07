import { reactive } from 'vue';

/**
 * I18n — one file per language in trinity-app/locales/, shared with the server and
 * the assistant. Components never contain text, only keys: t('setup.name.title').
 * A missing translation falls back to German, an unknown key shows the key itself.
 * New language: add <code>.json and one line in languages.json — it appears in the panel.
 * The line says the writing direction too: { "code": "ar", "name": "العربية", "dir": "rtl" }.
 * The page follows it (<html dir>); the CSS speaks of start/end, never left/right.
 */

// English is Trinity's base (docs/sprache.md): a text missing in a language, or a language without a file, shows English
const FALLBACK = 'en';
const state = reactive({ lang: FALLBACK, work: '', languages: [], dicts: {} });   // work: the project's work language (Einstellungen › Sprachen)

/** 'pt-BR' → 'pt-BR' when there is such a file, else 'pt', else null. */
function known(code) {
  const c = String(code || '').trim();
  const hit = state.languages.find(l => l.code.toLowerCase() === c.toLowerCase())
    || state.languages.find(l => l.code.toLowerCase() === c.slice(0, 2).toLowerCase());
  return hit ? hit.code : null;
}

// A language file is fetched when it is first needed (each is ~0.7 MB; all of them were ~10 MB at every start).
// The texts follow by themselves: state.dicts is reactive.
const loading = {};
function load(code) {
  if (!code || state.dicts[code]) return Promise.resolve();
  if (!loading[code]) {
    loading[code] = fetch(`/locales/${code}.json`).then(r => r.json()).then(d => { state.dicts[code] = d; })
      .catch(() => { delete loading[code]; state.languages = state.languages.filter(l => l.code !== code); });   // no file: not offered, English instead
  }
  return loading[code];
}

export function t(key, vars) {
  let v = state.dicts[state.lang]?.[key];
  if (v === undefined) v = state.dicts[FALLBACK]?.[key];
  if (v === undefined) return key;
  if (vars) for (const [k, x] of Object.entries(vars)) v = v.split('{' + k + '}').join(String(x));
  return v;
}

/**
 * Text that goes into the repository (a new task type's sections, a new flow's steps, a new
 * template's groups …): in the work language, not in the language of the app (engine/lib/languages.js).
 */
export function tw(key, vars) {
  const w = known(state.work) || state.lang;
  if (!state.dicts[w]) load(w);
  let v = state.dicts[w]?.[key];
  if (v === undefined) v = state.dicts.en?.[key] ?? state.dicts[FALLBACK]?.[key];
  if (v === undefined) return key;
  if (vars) for (const [k, x] of Object.entries(vars)) v = v.split('{' + k + '}').join(String(x));
  return v;
}

/** Arrows that point along the reading direction: forward → (← in RTL), back ← (→ in RTL). */
export const fwd = () => (I18n.dir() === 'rtl' ? '←' : '→');
export const back = () => (I18n.dir() === 'rtl' ? '→' : '←');

export const I18n = {
  state,
  t,
  /** lang: the app's language; work: the project's (tw). Only these, German and English are fetched now. */
  async init(lang, work = state.work) {
    state.languages = await fetch('/locales/languages.json').then(r => r.json());
    await Promise.all([...new Set([known(lang), known(work), FALLBACK, 'en'].filter(Boolean))].map(load));
    await this.set(lang);
  },
  /** Switches the app's language; its file is fetched first when it is not there yet. */
  async set(code) {
    const c = known(code) || FALLBACK;
    await load(c);
    state.lang = state.dicts[c] ? c : FALLBACK;
    document.documentElement.lang = state.lang;
    document.documentElement.dir = this.dir();
  },
  /** Fetches a language's file (for views that need one that is not shown). */
  load,
  /** Every language's file: where one can be picked, so switching is at once (Einstellungen › Sprachen, › Aussehen). */
  loadAll: () => Promise.all(state.languages.map(l => load(l.code))),
  /** 'rtl' or 'ltr' for a language (the current one by default), from languages.json. */
  dir(code = state.lang) {
    return state.languages.find(l => l.code === code)?.dir === 'rtl' ? 'rtl' : 'ltr';
  },
  missing(code) {
    load(code);
    const have = state.dicts[code] || {};
    return Object.keys(state.dicts[FALLBACK] || {}).filter(k => have[k] === undefined);
  },
};
