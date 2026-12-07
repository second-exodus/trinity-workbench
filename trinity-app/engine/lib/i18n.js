'use strict';

/*
 * Translations for everything a person reads in Trinity.
 *
 * Texts live in trinity-app/locales: one <code>.json per language, plus languages.json which
 * lists the offered languages ({ code, name, dir }). "dir" is "rtl" for scripts written right to
 * left (Arabic, Hebrew, Persian, Urdu). Adding a language = drop in its file + add its entry;
 * `node trinity.js check-i18n` then shows the gaps. A regional code such as "pt-BR" is used when
 * its own file exists, otherwise the two-letter base language stands in.
 *
 * Writing guidelines for the texts themselves:
 *   - assume the reader knows nothing about registries, work areas or access tokens;
 *   - first what will happen, then why it helps them;
 *   - every error ends with the next step to take;
 *   - vocabulary: Plattform (never Vault), Skills (never Fähigkeiten), Bereiche (never Pakete).
 *
 * Which language applies (the first usable answer counts):
 *   1. environment variable TRINITY_LANG
 *   2. "language" in trinity.config.json
 *   3. "language" in the project config
 *   4. inside a project that names none: German (see LEGACY_LANG below)
 *   5. no project at all: English
 */

const fs = require('node:fs');
const path = require('node:path');
const { readProjectConfig, readTrinityConfig, paths } = require('./paths.js');

const LOCALES_DIR = path.resolve(__dirname, '../../locales');
// English is the base (docs/sprache.md): used when nothing is chosen, and for any text a language lacks.
const DEFAULT_LANG = 'en';
// Projects created before English became the base (2026-11-26) carry no language setting and were German.
// They keep German so new folders, steps, templates and commits look like the existing ones; new projects
// get a language written by the setup.
const LEGACY_LANG = 'de';

const loadLocaleFile = name => JSON.parse(fs.readFileSync(path.join(LOCALES_DIR, name), 'utf8'));
const hasLocaleFile = code => fs.existsSync(path.join(LOCALES_DIR, `${code}.json`));

/** Offered languages as listed in languages.json, minus those without a text file. */
const LANGUAGES = loadLocaleFile('languages.json').filter(entry => hasLocaleFile(entry.code));
const LANGS = LANGUAGES.map(entry => entry.code);

/** code → { key: text }. Looked up on every call, so later changes to it are seen. */
const TEXTS = {};
for (const code of LANGS) TEXTS[code] = loadLocaleFile(`${code}.json`);

/** Keys present in the English texts but absent in `lang` (shown in English at runtime). */
function missing(lang) {
  const own = TEXTS[lang] || {};
  const gaps = [];
  for (const key of Object.keys(TEXTS[DEFAULT_LANG])) {
    if (own[key] === undefined) gaps.push(key);
  }
  return gaps;
}

/**
 * Map any spelling of a language code onto one we ship: exact match first (case-insensitive),
 * then the base language of a regional code. Unknown or empty → null.
 */
function known(code) {
  const wanted = String(code == null ? '' : code).trim().toLowerCase();
  if (!wanted) return null;
  const base = wanted.slice(0, 2);
  let fallback = null;
  for (const lang of LANGS) {
    const lower = lang.toLowerCase();
    if (lower === wanted) return lang;
    if (!fallback && lower === base) fallback = lang;
  }
  return fallback;
}

/** The candidate sources in priority order, each as [label, code or undefined]. */
function candidates(root) {
  const list = [['env', process.env.TRINITY_LANG]];
  if (root) {
    list.push(['layout', readTrinityConfig(root).language]);
    list.push(['project', (readProjectConfig(root) || {}).language]);
  }
  return list;
}

function pickSource(root) {
  for (const [label, code] of candidates(root)) {
    const lang = known(code);
    if (lang) return { label, lang };
  }
  // still 'default' as the source, but a project without its own setting stays on the old German
  return { label: 'default', lang: root ? LEGACY_LANG : DEFAULT_LANG };
}

function resolveLang(projectRoot) {
  return pickSource(projectRoot).lang;
}

/** Where the active language was found: 'env', 'layout', 'project' or 'default'. */
function langSource(root) {
  return pickSource(root).label;
}

/** Fill {name} slots from `vars`; slots without a value are left as written. */
function interpolate(template, vars) {
  return template.replace(/\{(\w+)\}/g, (slot, name) => {
    if (!vars || !(name in vars)) return slot;
    return String(vars[name]);
  });
}

/**
 * translator('fr') → t, with t(key, vars) returning the text. A key the language lacks falls
 * back to English; a key nobody knows comes back unchanged so it shows up on screen without
 * breaking anything. t.lang names the language actually used.
 */
function translator(code) {
  const chosen = known(code) || DEFAULT_LANG;
  function t(key, vars) {
    let text = TEXTS[chosen][key];
    if (text === undefined || text === null) text = TEXTS[DEFAULT_LANG][key];
    if (text === undefined || text === null) text = key;
    return interpolate(text, vars);
  }
  t.lang = chosen;
  return t;
}

/** Translator for whatever language the project at `root` is set to. */
function forProject(projectRoot) {
  const lang = resolveLang(projectRoot);
  return translator(lang);
}

/**
 * Text of a commit message (key under "cm."); the caller adds the prefix. The language is the one the
 * puzzle rule for commit language picks (lib/puzzle-rules.js commitLang), which defaults to the work language.
 */
function commitMsg(root, key, vars) {
  let commitLang;
  try { commitLang = require('./puzzle-rules').commitLang(root); } catch { commitLang = resolveLang(root); /* rules not available */ }
  return translator(commitLang)(`cm.${key}`, vars);
}

/**
 * Store `code` as the project language in the project config. Gives back the written file,
 * or null when the code is not one we ship.
 */
function setProjectLang(root, code) {
  const lang = known(code);
  if (lang === null) return null;
  const target = paths(root).projectConfigFile;
  const next = Object.assign({}, readProjectConfig(root) || {}, { language: lang });
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, `${JSON.stringify(next, null, 2)}\n`, 'utf8');
  return target;
}

module.exports = {
  translator,
  forProject,
  commitMsg,
  resolveLang,
  langSource,
  setProjectLang,
  interpolate,
  missing,
  LANGS,
  LANGUAGES,
  DEFAULT_LANG,
  TEXTS,
  LOCALES_DIR,
};
