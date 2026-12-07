'use strict';

const fs   = require('node:fs');
const mkdirp = dir => fs.mkdirSync(dir, { recursive: true });
const path = require('node:path');

const { paths } = require('./paths.js');

/**
 * Blaupausen (Thema B, T-PR53, design entwicklung/design/bereiche.html): what an area shall do, as topics with
 * conditions. A blueprint is a puzzle: Markdown, English like every puzzle file, read strictly.
 *
 *   ---
 *   name: security-software            id (kebab-case)
 *   title: Security · Software
 *   version: 2
 *   discipline: security               optional: the field it belongs to (design, architecture, testing …)
 *   description: …                     optional
 *   ---
 *   ## Secrets                         a topic (Unterthema)
 *   - A secret scan runs before every commit       a condition
 *     id: secret-scan                  optional; else made from the text
 *     needs: git-hook                  what may meet it: agent, skill, mcp, hook, git-hook, rule, convention, workflow, schedule
 *     check: config secrets.store     Trinity checks file <path>, standard <id> (Basis), or config <dotted path>.
 *
 * Where they lie: Trinity's own in <app>/setup/blueprints/<id>/blueprint.md, the project's own in
 * trinity-brain/blueprints/<id>/blueprint.md (an own one with the same name comes first). „basis“ is not a file:
 * it is the standards (setup/standards.json, lib/basis.js), one topic per group, one condition per standard.
 *
 *   list(root)            [{ id, title, version, discipline, description, origin: trinity | own | basis, topics, conditions, file }]
 *   one(root, id)         { …, topics: [{ id, name, conditions: [{ id, key, text, needs, check }] }], text }
 *   parse(text)           { ok, blueprint } or { ok: false, errors: [{ line, code }] }
 *   save(root, text)      writes an own one after parse (the AI and the page use it); never commits
 *   remove(root, id)      an own one goes; Trinity's own and basis cannot
 */

const NEEDS = ['agent', 'skill', 'mcp', 'hook', 'git-hook', 'rule', 'convention', 'workflow', 'schedule'];
const ID = /^[a-z0-9][a-z0-9-]{0,63}$/;
const { locations, itemIds, readable } = require('./area-paths');
const SHIPPED = path.join(__dirname, '..', '..', 'setup', 'blueprints');
const FILE = 'blueprint.md';
const slug = s => String(s || '').toLowerCase().replace(/ä/g, 'ae').replace(/ö/g, 'oe').replace(/ü/g, 'ue').replace(/ß/g, 'ss').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 48);
const readText = f => { try { return fs.readFileSync(f, 'utf8').replace(/^﻿/, ''); } catch { return null; } };
const ownDir = root => path.join(paths(root).brainDir, 'blueprints');
const itemSlug = s => slug(s) || Array.from(String(s).trim()).map(c => c.codePointAt(0).toString(36)).join('-').slice(0, 48).replace(/-$/, '');

/** Read a blueprint's text strictly: every line must mean something; the errors say where. */
function parse(text, { allowDraft = false } = {}) {
  const lines = String(text || '').replace(/\r\n/g, '\n').split('\n');
  const errors = [], head = {}, topics = [];
  const err = (line, code, more = {}) => errors.push({ line, code, ...more });
  let i = 0;
  if (lines[0] !== '---') err(1, 'head');
  else {
    for (i = 1; i < lines.length && lines[i] !== '---'; i++) {
      const m = /^([a-z]+):\s*(.*)$/.exec(lines[i]);
      if (!m) { if (lines[i].trim()) err(i + 1, 'head-line'); continue; }
      head[m[1]] = m[2].trim();
    }
    if (i >= lines.length) err(1, 'head');
    i++;
  }
  const draft = head.draft === 'true' && allowDraft;
  if (head.draft === 'true' && !allowDraft) err(2, 'line');
  let topic = null, cond = null;
  for (; i < lines.length; i++) {
    const l = lines[i], n = i + 1;
    if (!l.trim()) continue;
    let m;
    if ((m = /^##\s+(.+)$/.exec(l)) || draft && /^##\s*$/.test(l)) {
      const name = (m?.[1] || '').trim();
      topic = { id: draft ? '' : itemSlug(name), name, conditions: [] }; topics.push(topic); cond = null; continue;
    }
    if (topic && !cond && (m = /^<!-- topic-id: ([a-z0-9-]+) -->$/.exec(l))) {
      if (ID.test(m[1])) topic.id = m[1]; else err(n, 'id', { value: m[1] });
      continue;
    }
    if (topic && !cond && (m = /^>\s+(.+)$/.exec(l))) { topic.description = m[1].trim(); continue; }
    if ((m = /^-\s+(.+)$/.exec(l)) || draft && /^-\s*$/.test(l)) {
      if (!topic) { err(n, 'no-topic'); continue; }
      cond = { text: (m?.[1] || '').trim(), id: '', needs: [], check: null };
      topic.conditions.push(cond);
      continue;
    }
    if ((m = /^\s{2,}([a-z]+):\s*(.*)$/.exec(l)) && cond) {
      const [, k, v] = m;
      if (k === 'id') { if (!ID.test(v)) err(n, 'id', { value: v }); cond.id = v; }
      else if (k === 'needs') {
        cond.needs = v.split(',').map(x => x.trim()).filter(Boolean);
        const bad = cond.needs.filter(x => !NEEDS.includes(x));
        if (bad.length) err(n, 'needs', { value: bad.join(', '), known: NEEDS.join(', ') });
      } else if (k === 'check') {
        const c = /^(file|standard|config)\s+(\S.*)$/.exec(v);
        if (!c) err(n, 'check', { value: v }); else cond.check = { kind: c[1], value: c[2].trim() };
      } else err(n, 'key', { value: k });
      continue;
    }
    if (/^#\s/.test(l) || /^>/.test(l)) continue;   // a title or a quote: read, not used
    err(n, 'line');
  }
  if (!ID.test(head.name || '')) err(2, 'name');
  if (!head.title) err(2, 'title');
  const version = head.version === undefined ? 1 : Number(head.version);
  if (!Number.isInteger(version) || version < 1) err(2, 'version');
  if (!draft && !topics.length) err(lines.length, 'empty');
  const seenTopics = new Set(), seenNames = new Set();
  for (const t of topics) {
    const name = t.name.toLowerCase();
    if (!draft && (!t.id || seenTopics.has(t.id) || seenNames.has(name))) errors.push({ line: 0, code: 'twice', value: t.name });
    seenTopics.add(t.id);
    seenNames.add(name);
    if (!draft && !t.conditions.length) errors.push({ line: 0, code: 'topic-empty', value: t.name });
    const seen = new Set();
    for (const c of t.conditions) {
      if (!draft) {
        c.id = c.id || itemSlug(c.text);
        c.key = t.id + '/' + c.id;
        if (!c.id || seen.has(c.id)) errors.push({ line: 0, code: 'twice', value: c.key });
      }
      seen.add(c.id);
    }
  }
  if (errors.length) return { ok: false, errors };
  return { ok: true, blueprint: { id: head.name, title: head.title, version, discipline: head.discipline || '', description: head.description || '', topics, ...(draft ? { draft } : {}) } };
}

/** Write a blueprint as text (the format above), e.g. after the page changed it. */
function render(b) {
  const out = ['---', 'name: ' + b.id, 'title: ' + b.title, 'version: ' + (b.version || 1)];
  if (b.draft) out.push('draft: true');
  if (b.discipline) out.push('discipline: ' + b.discipline);
  if (b.description) out.push('description: ' + b.description);
  out.push('---');
  for (const t of b.topics) {
    out.push('', t.name ? '## ' + t.name : '##');
    if (t.id && (b.draft || t.id !== itemSlug(t.name))) out.push('<!-- topic-id: ' + t.id + ' -->');
    if (t.description) out.push('> ' + t.description);
    for (const c of t.conditions) {
      out.push(c.text ? '- ' + c.text : '-');
      if (c.id && (b.draft || c.id !== itemSlug(c.text))) out.push('  id: ' + c.id);
      if (c.needs && c.needs.length) out.push('  needs: ' + c.needs.join(', '));
      if (c.check) out.push('  check: ' + c.check.kind + ' ' + c.check.value);
    }
  }
  return out.join('\n') + '\n';
}

function fromDir(layout, origin) {
  const names = itemIds(layout);
  const out = [];
  for (const n of names) {
    const file = readable(layout, n, FILE, 'BLAUPAUSE.md'), text = readText(file);
    if (text === null) continue;
    const r = parse(text);
    out.push(r.ok ? { ...r.blueprint, origin, file, text } : { id: n, title: n, version: 0, origin, file, text, topics: [], errors: r.errors });
  }
  return out;
}

const own = root => fromDir(locations(root, 'blueprints'), 'own');
const shipped = () => fromDir({ dir: SHIPPED, legacy: path.join(path.dirname(SHIPPED), 'blaupausen') }, 'trinity');
function inArea(file, options) {
  const text = readText(file);
  if (text === null) return null;
  const r = parse(text, options);
  return r.ok ? { ...r.blueprint, origin: 'area', file, text } : null;
}

// Basis: the standards, one topic per group (Wissen, Anleitung für die KI, Absicherung), one condition per standard
function basis(root, lang) {
  const B = require('./basis'), I = require('./i18n');
  const L = lang || I.resolveLang(root), t = I.translator(L);
  const items = B.check(root, { lang: L }).items;
  const topics = B.GROUPS.map(g => ({ id: g, name: t('bl.g.' + g), conditions: items.filter(s => s.group === g).map(s => ({ id: s.id, key: g + '/' + s.id, text: s.name, why: s.why || '', needs: [], check: { kind: 'standard', value: s.id }, level: s.level })) })).filter(t => t.conditions.length);
  return { id: 'basis', title: I.TEXTS[L]?.['bp.basis.title'] || 'Basis', version: 1, discipline: 'basis', description: '', origin: 'basis', file: '', topics };
}

// Display texts only: keep the English source, identifiers and own blueprints intact.
function localized(root, b) {
  if (!b || b.origin !== 'trinity') return b;
  const I = require('./i18n'), texts = I.TEXTS[I.resolveLang(root)] || {};
  const prefix = 'bp.' + b.id + '.';
  const text = (key, fallback) => texts[prefix + key] ?? fallback;
  return { ...b, title: text('title', b.title), description: text('description', b.description),
    topics: b.topics.map(t => ({ ...t, name: text('t.' + t.id, t.name), ...(t.description ? { description: text('d.' + t.id, t.description) } : {}),
      conditions: t.conditions.map(c => ({ ...c, text: text('c.' + t.id + '.' + c.id, c.text) })) })) };
}

function list(root) {
  const project = own(root);
  return [basis(root), ...project, ...shipped().filter(b => !project.some(o => o.id === b.id))].map(b => localized(root, b)).map(b => ({ id: b.id, title: b.title, version: b.version, discipline: b.discipline || '', description: b.description || '', origin: b.origin,
    topics: b.topics.length, conditions: b.topics.reduce((n, t) => n + t.conditions.length, 0), file: b.file ? path.relative(root, b.file).split(path.sep).join('/') : '', ...(b.errors ? { errors: b.errors } : {}) }));
}

function one(root, id) {
  if (id === 'basis') return basis(root);
  return own(root).find(b => b.id === id) || localized(root, shipped().find(b => b.id === id)) || null;
}

function save(root, text) {
  const r = parse(text);
  if (!r.ok) return r;
  if (r.blueprint.id === 'basis') return { ok: false, errors: [{ line: 2, code: 'basis' }] };
  const layout = locations(root, 'blueprints');
  const file = path.join(ownDir(root), r.blueprint.id, FILE);
  if (readable(layout, r.blueprint.id, FILE, 'BLAUPAUSE.md') !== file) return { ok: false, errors: [{ line: 0, code: 'conflict' }] };
  mkdirp(path.dirname(file));
  fs.writeFileSync(file, render(r.blueprint));
  return { ok: true, id: r.blueprint.id, file };
}

function remove(root, id) {
  if (!ID.test(String(id || ''))) return { ok: false, error: 'missing' };
  const layout = locations(root, 'blueprints');
  const dir = path.join(ownDir(root), id);
  if (fs.existsSync(path.join(layout.legacy, id)) || fs.existsSync(path.join(dir, 'BLAUPAUSE.md'))) return { ok: false, error: 'conflict' };
  if (!fs.existsSync(path.join(dir, FILE))) return { ok: false, error: one(root, id) ? 'shipped' : 'missing' };
  fs.rmSync(dir, { force: true, recursive: true });
  return { ok: true };
}

module.exports = { parse, render, list, one, own, inArea, save, remove, basis, ownDir, NEEDS, SHIPPED, FILE, slug };
