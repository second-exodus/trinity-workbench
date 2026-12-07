'use strict';

const fs = require('node:fs');
const path = require('node:path');

const { paths } = require('./paths.js');
const flows = require('./flows.js');

/**
 * Memory › Projekt › Verknüpfte Projekte (design verknuepfen-entdecken part 1, approved 2026-11-24; docs/projekt-uebersicht.md
 * „Für deine KI“): projects of the company's internal that this project's AI should know. One copies the text of the box
 * „Für deine KI“ (internal › Projekt › Übersicht, components/PlatformForAi.js) and pastes it here. Nothing of the other
 * project is fetched or stored: the AI reads it over Trinity's MCP (trinity_internal) with the sign-in of this workbench.
 *
 * Kept in the project config (trinity-memory/project/config.json → "linked"):
 *   "linked": [ { "id": "mnemorya-design", "name": "Mnemorya Design" } ]
 * The AI is told in a part of every instruction file (CLAUDE.md …), next to the one of project-docs.js.
 *
 *   parse(text)                         { id, name } | null — the calls in the text are the same in every language,
 *                                       the name comes from its first line in any of the languages (pfx.ov.ai.head)
 *   list(root)                          [{ id, name }]
 *   add(root, { text | id, name }, { commit })   → { ok, linked, files, committed } | { ok: false, error: 'id' }
 *   remove(root, id, { commit })        → { ok, linked, files, committed } | { ok: false, error: 'missing' }
 *   instructions(root), syncInstructions(root)
 */

const ID = /^[a-z0-9][a-z0-9-]{0,63}$/;
const BEGIN = '<!-- trinity:linked-projects (verwaltet von Trinity, nicht von Hand ändern) -->';
const END = '<!-- /trinity:linked-projects -->';
const MAX = 40;

const line = s => String(s ?? '').replace(/\s+/g, ' ').trim();
const readJson = f => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return {}; } };
const cfgFile = root => paths(root).projectConfigFile;

/** The first line of the box in every language, as a pattern: {name} and {id} become groups. */
let heads = null;
function headPatterns() {
  if (heads) return heads;
  heads = [];
  const dir = path.join(__dirname, '..', '..', 'locales');
  for (const f of fs.readdirSync(dir).filter(x => x.endsWith('.json') && x !== 'languages.json')) {
    const h = readJson(path.join(dir, f))['pfx.ov.ai.head'];
    if (typeof h !== 'string' || !h.includes('{name}') || !h.includes('{id}')) continue;
    const esc = h.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace('\\{name\\}', '(.+?)').replace('\\{id\\}', '([a-z0-9][a-z0-9-]{0,63})');
    heads.push(new RegExp('^\\s*' + esc + '\\s*$'));
  }
  return heads;
}

/** The project in a pasted text: from its calls ({"do": "project", "id": …}; a lone word is no project), the name from the first line. */
function parse(text) {
  const s = String(text || '').slice(0, 8000);
  const m = /"do"\s*:\s*"project"\s*,\s*"id"\s*:\s*"([^"]+)"/.exec(s) || /"project"\s*:\s*"([^"]+)"/.exec(s);
  const id = m ? m[1] : '';
  if (!ID.test(id)) return null;
  let name = '';
  const first = s.split(/\r?\n/).find(l => l.trim()) || '';
  for (const re of headPatterns()) {
    const h = re.exec(first);
    if (h && h[2] === id) { name = line(h[1]); break; }
  }
  return { id, name };
}

function list(root) {
  const l = readJson(cfgFile(root)).linked;
  return (Array.isArray(l) ? l : []).filter(x => x && ID.test(x.id)).map(x => ({ id: x.id, name: line(x.name).slice(0, 120) || x.id }));
}

function writeList(root, next) {
  const cfg = readJson(cfgFile(root));
  if (next.length) cfg.linked = next; else delete cfg.linked;
  require('./project-docs').writeConfig(root, cfg);
}

function finish(root, key, vars, commit) {
  const touched = [cfgFile(root), ...syncInstructions(root)];
  const r = commit ? flows.commitChangedFiles(root, touched, 'trinity: ' + require('./i18n').commitMsg(root, key, vars), false) : {};
  return { ok: true, linked: list(root), files: touched.map(f => path.relative(root, f).split(path.sep).join('/')), committed: !!r.committed, error: r.error || null };
}

function add(root, { text = '', id = '', name = '' } = {}, { commit = false } = {}) {
  const p = id ? (ID.test(String(id)) ? { id: String(id), name: '' } : null) : parse(text);
  if (!p) return { ok: false, error: 'id' };
  const nm = line(name).slice(0, 120) || p.name || p.id;
  const now = list(root);
  if (now.length >= MAX && !now.some(x => x.id === p.id)) return { ok: false, error: 'many' };
  const next = now.some(x => x.id === p.id) ? now.map(x => (x.id === p.id ? { id: p.id, name: nm } : x)) : [...now, { id: p.id, name: nm }];
  writeList(root, next);
  return finish(root, 'lp.add', { name: nm }, commit);
}

function remove(root, id, { commit = false } = {}) {
  const now = list(root);
  const e = now.find(x => x.id === id);
  if (!e) return { ok: false, error: 'missing' };
  writeList(root, now.filter(x => x.id !== id));
  return finish(root, 'lp.remove', { name: e.name }, commit);
}

// ── what the AI is told: a part in every instruction file ──

/** The part for the instruction files, in the work language; empty without a linked project. */
function instructions(root) {
  const l = list(root);
  if (!l.length) return '';
  const t = require('./i18n').forProject(root);
  const call = o => JSON.stringify(o).replace(/,"/g, ', "').replace(/":/g, '": ');
  return [t('lpai.title'), '', t('lpai.intro'), '',
    ...l.map(p => `- ${p.name} (${p.id}): ${call({ do: 'project', id: p.id })} · ${t('lpai.docs')} ${call({ do: 'knowledge-search', project: p.id, q: '…' })} · ${t('lpai.board')} ${call({ do: 'board', id: p.id })} · ${t('lpai.chat')} ${call({ do: 'chat', id: p.id })}`)].join('\n');
}

/** Put the part into every instruction file that is there, or take it out (project-docs.js writePart). Returns the files changed. */
function syncInstructions(root) {
  return require('./project-docs').writePart(root, BEGIN, END, instructions(root));
}

module.exports = { parse, list, add, remove, instructions, syncInstructions, BEGIN, END };
