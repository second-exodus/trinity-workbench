'use strict';

/*
 * Audit of a locales folder, from the point of view of someone maintaining translations.
 * For each entry of languages.json it reports:
 *   - a "dir" other than "ltr" / "rtl" (leaving it out counts as ltr),
 *   - a language file that does not exist,
 *   - keys the German reference has and the language lacks (missing) or vice versa (extra),
 *   - translations whose {placeholder} set differs from the German one.
 * Across all files it also flags outdated vocabulary (Vault as the platform's name, Fähigkeiten, Pakete, skill sets).
 * Only reads the folder it is given, which keeps it testable against a scratch directory.
 */

const fs = require('node:fs');
const path = require('node:path');

// every other locale is compared with German: new texts are written there first (docs/sprache.md)
const REFERENCE_LANG = 'de';

/*
 * Words that were replaced in the product language. Only the capitalised stand-alone "Vault" counts:
 * that was the platform's former name. A secrets vault (lib/secret-vaults.js) as well as the products
 * "Azure Key Vault" and "HashiCorp Vault" legitimately keep the word.
 */
const OLD_PLATFORM_NAME = /(?<!(?:Key|HashiCorp) )\bVault\b/;
const OLD_TERMS = /fähigkeit|\bpakete?\b|\bskill sets?\b/i;
const OUTDATED_WORDS = { test: text => OLD_PLATFORM_NAME.test(text) || OLD_TERMS.test(text) };
/* The drop-in texts speak of the downloaded ZIP as a "Paket" on purpose. */
const isExemptKey = key => key.startsWith('dropin.');

/** Canonical form of the {slots} in a text, so two texts can be compared. */
function slotSignature(text) {
  const slots = String(text).match(/\{(\w+)\}/g);
  return slots ? slots.sort().join(',') : '';
}

function emptyEntry(code, name, extra) {
  return Object.assign({ code, name }, extra, { missing: [], extra: [], placeholders: [] });
}

function auditLanguage(code, name, texts, reference) {
  const own = Object.keys(texts);
  return {
    code,
    name,
    keys: own.length,
    missing: Object.keys(reference).filter(key => texts[key] === undefined),
    extra: own.filter(key => reference[key] === undefined),
    placeholders: own.filter(key => reference[key] !== undefined && slotSignature(texts[key]) !== slotSignature(reference[key])),
  };
}

function check(dir) {
  const load = name => JSON.parse(fs.readFileSync(path.join(dir, name), 'utf8'));
  const listed = load('languages.json');
  const reference = load(`${REFERENCE_LANG}.json`);

  const result = { languages: [], retired: [], ok: true };
  const fail = () => { result.ok = false; };

  for (const lang of listed) {
    const { code, name } = lang;
    if (lang.dir !== undefined && !['ltr', 'rtl'].includes(lang.dir)) {
      result.languages.push(emptyEntry(code, name, { badDir: lang.dir }));
      fail();
      continue;
    }
    if (!fs.existsSync(path.join(dir, `${code}.json`))) {
      result.languages.push(emptyEntry(code, name, { fileMissing: true }));
      fail();
      continue;
    }

    const texts = load(`${code}.json`);
    for (const key of Object.keys(texts)) {
      if (!isExemptKey(key) && OUTDATED_WORDS.test(texts[key])) result.retired.push({ code, key });
    }

    const entry = auditLanguage(code, name, texts, reference);
    if (entry.missing.length > 0 || entry.placeholders.length > 0) fail();
    result.languages.push(entry);
  }

  if (result.retired.length > 0) fail();
  return result;
}

module.exports = { DEFAULT_LANG: REFERENCE_LANG, check };
