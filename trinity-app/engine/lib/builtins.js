'use strict';

const fs   = require('node:fs');
const path = require('node:path');

/**
 * What Trinity ships, in the work language (lib/languages.js). Two sources (docs/sprache.md):
 *  - setup/ (HOOK.md, ROLE.md, MCP.md) is English since 2026-11-25, the base for everyone; every other language,
 *    German too, is setup/i18n/<lang>.json, and a key missing there shows the English file (shipped()).
 *  - The code next to the ids (doc and module templates, doc type presets, the convention template, hook templates,
 *    the Kanban flow) is English since 2026-11-26: another language, German too, comes from setup/i18n/<lang>.json,
 *    and a key missing there shows the English original (lookup()). Ids, field ids and file names never change.
 *
 *   tpl.<template>.name / .description / .g<n> / .f.<field> / .f.<field>.hint / .f.<field>.values / .f.<field>.columns
 *   preset.<id>.name / .description / .dir.<path>.name / .dir.<path>.description
 *   conv.<id>.name / .description / .p<n>
 *   ruletpl.<id>.name / .description / .<kind><n> / .<kind><n>.why
 *   hooktpl.<id>.name / .description / .block
 *   kanban.s<n>.name / .what / .when
 *   hook.<id>.name / .description / .block / .notes     role.<id>.name / .description / .body
 *   mcp.<id>.description / .notes / .env.<NAME>
 */

const DIR = path.join(__dirname, '..', '..', 'setup', 'i18n');
const cache = {};
function dict(lang) {
  if (!lang) return null;
  if (!(lang in cache)) { try { cache[lang] = JSON.parse(fs.readFileSync(path.join(DIR, lang + '.json'), 'utf8').replace(/^﻿/, '')); } catch { cache[lang] = null; } }
  return cache[lang];
}
const langOf = root => require('./i18n').resolveLang(root);

/** A lookup for one language: the text for a key, else the English original in the code. */
function lookup(lang) {
  const d = lang === 'en' ? null : dict(lang);
  return (key, base) => {
    const v = d && d[key] !== undefined ? d[key] : undefined;
    return v === undefined || v === null || v === '' ? base : v;
  };
}

/** A field template (doc / module): name, description, group names, field names, hints, values, columns. */
function template(t, lang, prefix = 'tpl.' + t.id) {
  if (lang === 'en' || !dict(lang)) return t;
  const L = lookup(lang);
  return {
    ...t, name: L(prefix + '.name', t.name), description: L(prefix + '.description', t.description),
    groups: (t.groups || []).map((g, i) => ({
      ...g, name: L(`${prefix}.g${i}`, g.name),
      fields: (g.fields || []).map(f => ({
        ...f, name: L(`${prefix}.f.${f.id}`, f.name),
        ...(f.hint !== undefined ? { hint: L(`${prefix}.f.${f.id}.hint`, f.hint) } : {}),
        ...(f.values ? { values: L(`${prefix}.f.${f.id}.values`, f.values) } : {}),
        ...(f.columns ? { columns: L(`${prefix}.f.${f.id}.columns`, f.columns) } : {}),
        // optional columns are named: the same column in the translated list
        ...(f.optional ? { optional: f.optional.map(c => (L(`${prefix}.f.${f.id}.columns`, f.columns) || [])[f.columns.indexOf(c)] || c) } : {}),
      })),
    })),
  };
}

function preset(p, lang) {
  if (lang === 'en') return p;
  const L = lookup(lang), k = 'preset.' + p.id;
  return { ...p, name: L(k + '.name', p.name), description: L(k + '.description', p.description),
    folders: (p.folders || []).map(f => ({ ...f, name: L(`${k}.dir.${f.path}.name`, f.name), description: L(`${k}.dir.${f.path}.description`, f.description) })) };
}

function convention(c, lang) {
  if (lang === 'en') return c;
  const L = lookup(lang), k = 'conv.' + c.id;
  return { ...c, name: L(k + '.name', c.name), description: L(k + '.description', c.description), parts: (c.parts || []).map((x, i) => ({ ...x, title: L(`${k}.p${i}`, x.title) })) };
}

function ruleTemplate(r, lang) {
  if (lang === 'en') return r;
  const L = lookup(lang), k = 'ruletpl.' + r.id;
  const rules = Object.fromEntries(Object.entries(r.rules || {}).map(([kind, list]) => [kind, list.map((x, i) => ({ text: L(`${k}.${kind}${i}`, x.text), why: x.why ? L(`${k}.${kind}${i}.why`, x.why) : '' }))]));
  return { ...r, name: L(k + '.name', r.name), description: L(k + '.description', r.description), rules };
}

function hookTemplate(h, lang) {
  if (lang === 'en') return h;
  const L = lookup(lang), k = 'hooktpl.' + h.id;
  return { ...h, name: L(k + '.name', h.name), description: L(k + '.description', h.description), do: (h.do || []).map(a => (a.type === 'block' ? { ...a, value: L(k + '.block', a.value) } : a)) };
}

function kanban(f, lang) {
  if (lang === 'en') return f;
  const L = lookup(lang);
  return { ...f, steps: f.steps.map(s => ({ ...s, name: L(`kanban.s${s.n}.name`, s.name), what: L(`kanban.s${s.n}.what`, s.what), when: L(`kanban.s${s.n}.when`, s.when) })) };
}

/** A shipped hook, role or MCP server as read from setup/ (English), in the work language. */
function shipped(kind, item, root) {
  const lang = langOf(root), d = item && lang !== 'en' ? dict(lang) : null;
  if (!d) return item;
  const L = (key, base) => (d[key] === undefined || d[key] === null || d[key] === '' ? base : d[key]), k = `${kind}.${item.id}`;
  const out = { ...item };
  if ('name' in item && kind !== 'mcp') out.name = L(k + '.name', item.name);
  if ('description' in item) out.description = L(k + '.description', item.description);
  if (kind === 'hook') {
    if (Array.isArray(item.do)) out.do = item.do.map(a => (a.type === 'block' ? { ...a, value: L(k + '.block', a.value) } : a));
    if ('notes' in item) out.notes = L(k + '.notes', item.notes);
  }
  if (kind === 'role' && 'body' in item) out.body = L(k + '.body', item.body);
  if (kind === 'mcp') {
    if ('notes' in item) out.notes = L(k + '.notes', item.notes);
    if (item.env) out.env = Object.fromEntries(Object.entries(item.env).map(([n, v]) => [n, L(`${k}.env.${n}`, v)]));
  }
  return out;
}

module.exports = { dict, lookup, template, preset, convention, ruleTemplate, hookTemplate, kanban, shipped, langOf, DIR };
