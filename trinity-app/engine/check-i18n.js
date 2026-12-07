#!/usr/bin/env node
'use strict';

/*
 * `node trinity.js check-i18n` — translation audit for every language in locales/languages.json.
 *
 * Fails (exit 1) if a language lacks keys, a translation loses or adds a {placeholder}, a "dir"
 * value is invalid, a file is absent, or outdated vocabulary (Vault, Fähigkeiten, Pakete) appears.
 * Gaps don't break the app — German is used instead — but this makes them visible.
 */

const { check } = require('./lib/i18n-check.js');
const { LOCALES_DIR } = require('./lib/i18n.js');

const LIST_LIMIT = 20;

function summaryLine(lang) {
  const problems = lang.missing.length + lang.placeholders.length;
  const parts = [`${lang.keys} keys`];
  if (lang.missing.length) parts.push(`${lang.missing.length} missing`);
  if (lang.placeholders.length) parts.push(`${lang.placeholders.length} placeholder mismatches`);
  if (lang.extra.length) parts.push(`${lang.extra.length} extra`);
  return `${problems ? '✗' : '✓'} ${lang.code} (${lang.name}): ${parts.join(', ')}`;
}

function report(lang) {
  const label = `${lang.code} (${lang.name})`;
  if (lang.badDir) return [`✗ ${label}: "dir" must be ltr or rtl, not ${JSON.stringify(lang.badDir)}`];
  if (lang.fileMissing) return [`✗ ${label}: locales/${lang.code}.json fehlt / is missing`];
  return [
    summaryLine(lang),
    ...lang.missing.slice(0, LIST_LIMIT).map(key => `    missing: ${key}`),
    ...lang.placeholders.slice(0, LIST_LIMIT).map(key => `    placeholders differ: ${key}`),
  ];
}

const outcome = check(LOCALES_DIR);
const lines = outcome.languages.flatMap(report);
for (const hit of outcome.retired) {
  lines.push(`✗ ${hit.code}: retired word in ${hit.key} (use Plattform / Skills / Bereiche)`);
}
console.log(lines.join('\n'));
process.exitCode = outcome.ok ? 0 : 1;
