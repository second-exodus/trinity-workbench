'use strict';

/**
 * Task kinds ("Sorten"): templates for tasks, one folder per kind, laid out like a skill.
 *
 * File: trinity-brain/templates/task-types/<id>/TYPE.md — front matter, then free text that tells
 * the AI how to work on tasks of this kind. Front-matter keys:
 *
 *   name            display name ("Bug"); the folder id is derived from it
 *   when            when to pick this kind
 *   flow            flow id new tasks go to (empty: the default flow)
 *   workflow        agent workflow <brain>/agents/workflows/<id>.md
 *   start-at        step folder ("2-in-arbeit") whose arrival hands the AI that job (lib/jobs.js)
 *   auftrag-fuer    who gets the job: hier (this machine, default) | alle (everyone pulling it) | erster
 *   parts           sections of every task, in order; they are its phases (lib/phases.js)
 *   part.<p>        what belongs in section p (shown to the AI and in new tasks)
 *   part.<p>.agent  the Modus of phase p — an agent working in it and checking it quietly
 *   part.<p>.pruefen  "nein" switches that quiet check off (on by default when there is an agent)
 *   abschluss       the agent that reviews the whole task after the last phase
 *   modus-start     "aus": do not hand the next Modus its job automatically
 *   fields          e.g. "severity!:choice(low|high), done:check, owner" — "!" required, ":type" else text
 *   card            fields shown on the card in list and board ("phase" allowed too)
 *   contains        kinds allowed below a task of this kind (empty: any; lib/hierarchy.js)
 *   language        language tasks of this kind are written in (empty: the work language)
 *   weights         JSON, see lib/weights.js
 *
 * id, title, kind, created and the hierarchy lines parent/iteration/links exist on every task and
 * can never be fields of a kind. With no kind at all the built-in "Standard" is used.
 */

const fs = require('node:fs');
const path = require('node:path');
const paths = require('./paths').paths;
const TYPE_FILE = 'TYPE.md';

// ─── small cleaners ─────────────────────────────────────────────────────────────────────────

const UMLAUTS = { ä: 'ae', ö: 'oe', ü: 'ue', ß: 'ss' };
/** Folder/field id of a name; '' when nothing usable is left. */
const taskTypeSlug = s => String(s || '').toLowerCase()
  .replace(/[äöüß]/g, c => UMLAUTS[c])
  .replace(/[^a-z0-9]+/g, '-')
  .replace(/^-+|-+$/g, '');
/** "a, b ,, c" → ['a', 'b', 'c'] */
const splitCommaList = s => String(s || '').split(',').map(x => x.trim()).filter(x => x !== '');
/** Text that must stay on one front-matter line and inside an HTML comment. */
const toSingleLine = s => String(s || '').replace(/-->/g, '→').replace(/\r?\n/g, ' ').trim();
/** Agent names: lower case letters, digits, dashes; at most 64 characters. */
const agentSlug = s => String(s || '').trim().toLowerCase().replace(/[^a-z0-9-]/g, '').slice(0, 64);
const NO = /^(nein|no|false|aus|off|0)$/i;
const languageOf = v => {
  const lang = String(v || '').toLowerCase();
  return require('./i18n').LANGS.includes(lang) ? lang : '';
};
const uniqueSlugs = values => [...new Set(values.map(taskTypeSlug).filter(Boolean))];

// ─── sections (parts) ───────────────────────────────────────────────────────────────────────

/** The three preset sections, referred to by id; any other section is kept under its own name. */
const PARTS = 'brainstorm plan tasks'.split(' ');
const PART_TITLE = Object.fromEntries(PARTS.map(p => [p, p[0].toUpperCase() + p.slice(1)]));
function partDisplayTitle(p) { return PART_TITLE[p] || p; }
/** German default hints for the preset sections; skeleton() takes taskai.about.* from the locales when it can. */
const ABOUT = {
  brainstorm: 'Solange offen ist, was gebaut wird: Ideen, offene Fragen und mögliche Varianten sammeln.',
  plan: 'Der gewählte Lösungsweg in kurzen Schritten – was, wo und in welcher Reihenfolge.',
  tasks: 'Schritte zum Abhaken. Abgehakt wird erst, was erledigt und geprüft ist.',
};
// the Modus agents shipped for the preset phases (setup/agents/phases/)
const MODES = { brainstorm: 'brainstormer', plan: 'planner', tasks: 'implementer' };

/** Section names cleaned: no separators, presets by lower-case id, each name once (any case). */
function cleanPartNames(names) {
  const kept = [];
  const seen = new Set();
  for (const raw of names || []) {
    const name = String(raw || '').replace(/[,\r\n#]/g, ' ').replace(/\s+/g, ' ').trim();
    if (!name) continue;
    const preset = PARTS.find(p => p === name.toLowerCase());
    const id = preset || name;
    if (seen.has(id.toLowerCase())) continue;
    seen.add(id.toLowerCase());
    kept.push(id);
  }
  return kept;
}

/** Keep, per section, only a non-empty value computed by fn. */
function perPart(parts, source, fn) {
  const out = {};
  for (const p of parts) {
    const v = fn((source || {})[p]);
    if (v !== undefined && v !== '') out[p] = v;
  }
  return out;
}
const cleanPartDescriptions = (about, parts) => perPart(parts, about, toSingleLine);
const cleanModes = (modes, parts) => perPart(parts, modes, agentSlug);
/** Only a switched-off check is stored (false); checking is the default. */
const cleanCheck = (check, parts) => perPart(parts, check, v => (v === false || NO.test(String(v ?? '')) ? false : undefined));

/** "## Plan", followed by the hint for the AI as a comment when the kind has one. */
function partHeading(kind, part) {
  const hint = kind && kind.about && kind.about[part];
  return `## ${partDisplayTitle(part)}\n\n${hint ? `<!-- ${hint} -->\n\n` : ''}`;
}

// lines every task has; a kind cannot declare them as own fields
const FIXED = ['id', 'title', 'kind', 'created', 'parent', 'iteration', 'links'];

// who receives the job a move starts (lib/jobs.js)
const JOB_FOR = ['hier', 'alle', 'erster'];
const cleanJob = s => { const v = String(s || '').trim(); return JOB_FOR.includes(v) ? v : 'hier'; };
// a step folder as written, without anything that would break the front-matter line
const cleanStep = s => String(s || '').replace(/[^\w.-]/g, '').slice(0, 80);

const STANDARD = {
  id: 'standard', name: 'Standard', when: 'Alles, was im Projekt zu tun ist und in keine andere Sorte gehört.',
  flow: '', workflow: '', startAt: '', jobFor: 'hier',
  parts: [...PARTS], about: { ...ABOUT }, modes: { ...MODES }, check: {},
  abschluss: 'overview', autoStart: true,
  fields: [], card: [], contains: [], body: '', builtin: true,
};

// ─── fields ─────────────────────────────────────────────────────────────────────────────────

/**
 * Field types. A value is always one front-matter line: check "true"/"false", date "2026-10-30",
 * multi "UI, Doku", number "3". Untyped fields are text, so older TYPE.md files keep working.
 */
const TYPES = ['text', 'longtext', 'number', 'date', 'check', 'choice', 'multi', 'link', 'person'];
const WITH_VALUES = ['choice', 'multi'];

/** A choice value without the characters the field syntax uses as separators. */
const cleanValue = v => String(v ?? '').replace(/[|,()\r\n]/g, ' ').replace(/\s+/g, ' ').trim();
function cleanValues(values) {
  const source = Array.isArray(values) ? values : String(values || '').split('|');
  const kept = [];
  for (const v of source.map(cleanValue)) {
    if (v && !kept.some(k => k.toLowerCase() === v.toLowerCase())) kept.push(v);
  }
  return kept;
}

/** A field as stored on a kind: { id, required }, plus type and (for choices) values unless text. */
function cleanField(f) {
  const type = TYPES.includes(f.type) ? f.type : 'text';
  const field = { id: taskTypeSlug(f.id || f.name), required: !!f.required };
  if (type === 'text') return field;
  field.type = type;
  if (WITH_VALUES.includes(type)) field.values = cleanValues(f.values);
  return field;
}

const FIELD_SYNTAX = /^([^!:]+)(!)?(?::\s*([a-z]+)(?:\(([^)]*)\))?)?$/;
/** "severity!:choice(low|high)" → { id: 'severity', required: true, type: 'choice', values: ['low', 'high'] } */
function parseField(s) {
  const hit = FIELD_SYNTAX.exec(String(s).trim());
  if (!hit) return { id: '', required: false };
  const [, id, bang, type, values] = hit;
  return cleanField({ id: id.trim(), required: !!bang, type, values: values || '' });
}

/** The inverse of parseField. */
function formatField(f) {
  let out = f.id + (f.required ? '!' : '');
  if (!f.type || f.type === 'text') return out;
  out += ':' + f.type;
  if (WITH_VALUES.includes(f.type)) out += `(${(f.values || []).join('|')})`;
  return out;
}

const TRUTHY = /^(true|1|yes|ja|y|x|on|wahr)$/i;
const ISO_DAY = /^\d{4}-\d{2}-\d{2}/;

/** A raw value (from a source, the AI or the page) written the way its field stores it; '' if it does not fit. */
function toValue(f, raw) {
  const type = (f && f.type) || 'text';
  if (raw == null) return '';
  switch (type) {
    case 'check': return raw === true || TRUTHY.test(String(raw).trim()) ? 'true' : 'false';
    case 'multi': return (Array.isArray(raw) ? raw : String(raw).split(',')).map(cleanValue).filter(Boolean).join(', ');
    default: break;
  }
  const text = String(raw).replace(/\r?\n/g, ' ').trim();
  if (!text) return '';
  if (type === 'number') {
    const n = Number(text.replace(',', '.'));
    return Number.isFinite(n) ? String(n) : '';
  }
  if (type === 'date') {
    if (ISO_DAY.test(text)) return text.slice(0, 10);
    const d = new Date(text);
    return isNaN(d) ? '' : d.toISOString().slice(0, 10);
  }
  return type === 'choice' ? cleanValue(text) : text;
}

/** Why a value does not fit its field: 'number' | 'date' | 'check' | 'choice', '' when it fits. */
function valueProblem(f, raw) {
  const type = (f && f.type) || 'text';
  const text = Array.isArray(raw) ? raw.join(', ') : String(raw ?? '').trim();
  if (!text) return '';
  const allowed = (f && f.values) || [];
  if ((type === 'number' || type === 'date') && !toValue(f, text)) return type;
  if (type === 'check') return /^(true|false)$/i.test(text) ? '' : 'check';
  if (type === 'choice' && allowed.length) return allowed.includes(cleanValue(text)) ? '' : 'choice';
  if (type === 'multi' && allowed.length) return toValue(f, raw).split(', ').every(v => allowed.includes(v)) ? '' : 'choice';
  return '';
}

/** A sensible type for a value arriving from a source; the person can change it afterwards. */
function guessType(v) {
  const s = String(v ?? '');
  if (typeof v === 'boolean' || /^(true|false)$/i.test(s)) return 'check';
  if (typeof v === 'number' || /^-?\d+([.,]\d+)?$/.test(s)) return 'number';
  if (Array.isArray(v)) return 'multi';
  if (/^\d{4}-\d{2}-\d{2}([T ][\d:.]+(Z|[+-]\d{2}:?\d{2})?)?$/.test(s)) return 'date';
  if (/^https?:\/\//i.test(s)) return 'link';
  return s.length > 80 || s.includes('\n') ? 'longtext' : 'text';
}

/** Card entries that point at real fields (or the phase). */
const cleanCard = (card, fields) => card.map(taskTypeSlug).filter(c => c === 'phase' || fields.some(f => f.id === c));

// ─── TYPE.md ↔ object ───────────────────────────────────────────────────────────────────────

const taskTypesFolder = root => path.join(paths(root).templatesDir, 'task-types');
const taskTypeFilePath = (root, id) => path.join(taskTypesFolder(root), taskTypeSlug(id), TYPE_FILE);

const TYPE_RE = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/;
function splitTypeFile(text) {
  const m = TYPE_RE.exec(text);
  const head = {};
  if (!m) return { head, body: text };
  for (const row of m[1].split(/\r?\n/)) {
    const kv = /^([\w.-]+):\s*(.*)$/.exec(row);
    if (kv) head[kv[1]] = kv[2].trim();
  }
  return { head, body: m[2] };
}

/** A kind from the text of its TYPE.md. */
function parseTaskType(id, source) {
  const { head, body } = splitTypeFile(source);
  const fields = splitCommaList(head.fields).map(parseField).filter(f => f.id && !FIXED.includes(f.id));
  const parts = cleanPartNames(splitCommaList(head.parts));
  const perPartKey = suffix => Object.fromEntries(parts.map(p => [p, head[`part.${taskTypeSlug(p)}${suffix}`]]));
  let weights;
  try { weights = require('./weights').cleanMap(JSON.parse(head.weights || '{}')); } catch { weights = {}; }
  return {
    id,
    name: head.name || id,
    when: head.when || '',
    flow: head.flow || '',
    workflow: taskTypeSlug(head.workflow),
    startAt: cleanStep(head['start-at']),
    jobFor: cleanJob(head['auftrag-fuer']),
    language: languageOf(head.language),
    parts,
    about: cleanPartDescriptions(perPartKey(''), parts),
    modes: cleanModes(perPartKey('.agent'), parts),
    check: cleanCheck(perPartKey('.pruefen'), parts),
    abschluss: agentSlug(head.abschluss),
    autoStart: !NO.test(String(head['modus-start'] || '')),
    fields,
    card: cleanCard(splitCommaList(head.card), fields),
    contains: uniqueSlugs(splitCommaList(head.contains)),
    weights,
    body: body.trim(),
  };
}

/** The TYPE.md text of a kind. Optional keys are only written when they differ from the default. */
function taskTypeToText(k) {
  const parts = k.parts || [];
  const head = [
    `name: ${k.name}`,
    `when: ${String(k.when || '').replace(/\r?\n/g, ' ').trim()}`,
    `flow: ${k.flow || ''}`,
  ];
  if (k.workflow) {
    head.push(`workflow: ${k.workflow}`);
    if (k.startAt) {
      head.push(`start-at: ${k.startAt}`);
      if (k.jobFor && k.jobFor !== 'hier') head.push(`auftrag-fuer: ${k.jobFor}`);
    }
  }
  head.push(`parts: ${parts.join(', ')}`, `fields: ${(k.fields || []).map(formatField).join(', ')}`, `card: ${(k.card || []).join(', ')}`);
  if ((k.contains || []).length) head.push(`contains: ${k.contains.join(', ')}`);
  for (const p of parts) if (k.about && k.about[p]) head.push(`part.${taskTypeSlug(p)}: ${toSingleLine(k.about[p])}`);
  for (const p of parts) if (k.modes && k.modes[p]) head.push(`part.${taskTypeSlug(p)}.agent: ${k.modes[p]}`);
  for (const p of parts) if (k.check && k.check[p] === false) head.push(`part.${taskTypeSlug(p)}.pruefen: nein`);
  if (k.abschluss) head.push(`abschluss: ${k.abschluss}`);
  if (k.autoStart === false) head.push('modus-start: aus');
  if (k.language) head.push(`language: ${k.language}`);
  if (k.weights && Object.keys(k.weights).length) head.push(`weights: ${JSON.stringify(k.weights)}`);
  const body = k.body && k.body.trim() ? [k.body.trim(), ''] : [];
  return ['---', ...head, '---', '', ...body].join('\n');
}

// ─── reading and writing kinds ──────────────────────────────────────────────────────────────

/**
 * Every kind of the project, "Standard" first (the one on disk, or the built-in one).
 * change { id, clean, previousId }: list as it would be after saving that kind — nothing written.
 */
function loadAllTaskTypes(root, change = null) {
  let folders = [];
  try { folders = fs.readdirSync(taskTypesFolder(root), { withFileTypes: true }).filter(e => e.isDirectory()).map(e => e.name); } catch { /* no kinds yet */ }
  if (change) folders = [...new Set([...folders.filter(n => n !== change.previousId && n !== change.id), change.id])];
  const all = [];
  for (const id of folders.sort()) {
    if (change && id === change.id) { all.push(parseTaskType(id, taskTypeToText(change.clean))); continue; }
    const file = path.join(taskTypesFolder(root), id, TYPE_FILE);
    if (fs.existsSync(file)) all.push(parseTaskType(id, fs.readFileSync(file, 'utf8')));
  }
  if (!all.some(k => k.id === 'standard')) return [{ ...STANDARD }, ...all];
  const rank = k => (k.id === 'standard' ? 0 : 1);
  return all.sort((a, b) => rank(a) - rank(b) || (rank(a) ? a.name.localeCompare(b.name) : 0));
}

/** A kind by id or name (any case); null when there is no such kind. */
function lookupTaskType(root, wanted) {
  if (!wanted) return null;
  const lower = String(wanted).toLowerCase();
  return loadAllTaskTypes(root).find(k => k.id === taskTypeSlug(wanted) || k.name.toLowerCase() === lower) || null;
}

/**
 * What a kind would be saved as: { id, clean }. Throws a readable error when it cannot be saved;
 * saveKind() relies on exactly this check.
 */
function planKind(root, kind, { previousId } = {}) {
  const name = (kind.name ? String(kind.name) : '').trim();
  if (!name) throw new Error('Jede Sorte braucht einen Namen.');
  const id = taskTypeSlug(name);
  if (!id) throw new Error('Im Namen muss mindestens ein Buchstabe oder eine Ziffer stehen.');
  const existing = loadAllTaskTypes(root).filter(k => !k.builtin).map(k => k.id);
  if (id !== previousId && existing.includes(id)) throw new Error(`Die Sorte „${name}“ gibt es bereits.`);

  const fields = (kind.fields || []).map(cleanField).filter(f => f.id && !FIXED.includes(f.id));
  const dupe = fields.find((f, i) => fields.findIndex(g => g.id === f.id) !== i);
  if (dupe) throw new Error(`Das Feld „${dupe.id}“ kommt zweimal vor.`);

  const parts = cleanPartNames(kind.parts || []);
  const contains = Array.isArray(kind.contains) ? kind.contains : splitCommaList(kind.contains);
  const clean = {
    name,
    when: kind.when || '',
    flow: kind.flow || '',
    workflow: taskTypeSlug(kind.workflow),
    startAt: cleanStep(kind.startAt),
    jobFor: cleanJob(kind.jobFor),
    parts,
    about: cleanPartDescriptions(kind.about, parts),
    modes: cleanModes(kind.modes, parts),
    check: cleanCheck(kind.check, parts),
    abschluss: agentSlug(kind.abschluss),
    autoStart: kind.autoStart !== false,
    fields,
    card: cleanCard(kind.card || [], fields),
    body: kind.body || '',
    contains: uniqueSlugs(contains),
    weights: require('./weights').cleanMap(kind.weights),
    language: languageOf(kind.language),
  };
  return { id, clean };
}

/** Save a kind (a renamed one takes its folder along); returns { id, ...clean }. */
function storeTaskType(root, kind, options = {}) {
  const { previousId } = options;
  const { id, clean } = planKind(root, kind, { previousId });
  const folder = path.join(taskTypesFolder(root), id);
  const oldFolder = previousId ? path.join(taskTypesFolder(root), previousId) : null;
  if (oldFolder && previousId !== id && fs.existsSync(oldFolder)) fs.renameSync(oldFolder, folder);
  fs.mkdirSync(folder, { recursive: true });
  const file = path.join(folder, TYPE_FILE);
  fs.writeFileSync(file, taskTypeToText(clean), 'utf8');
  require('./registry').refresh(root, [file]);
  return { id, ...clean };
}

function deleteTaskType(root, kindId) {
  const folder = path.join(taskTypesFolder(root), taskTypeSlug(kindId));
  if (fs.existsSync(folder)) fs.rmSync(folder, { recursive: true, force: true });
  require('./registry').refresh(root, [folder]);
}

/** The built-in kind with its section hints in the work language (t from lib/i18n forProject). */
function withLocalHints(k, t) {
  if (!k.builtin || !t) return k;
  return { ...k, about: Object.fromEntries(PARTS.map(p => [p, t('taskai.about.' + p)])) };
}
/** One section as a new task gets it: heading, hint, and a placeholder (a checkbox for tasks). */
const emptySection = (k, p) => partHeading(k, p) + (p === 'tasks' ? '- [ ] …' : '…') + '\n';

/**
 * The start of a new task of this kind: { fields: [ids for empty front-matter lines], body: sections }.
 * t (lib/i18n forProject): translates the built-in hints; a kind's own hints stay as written.
 */
function taskTypeTemplate(kind, { t } = {}) {
  const k = withLocalHints(kind || STANDARD, t);
  return { fields: k.fields.map(f => f.id), body: k.parts.map(p => emptySection(k, p)).join('\n') };
}

/**
 * Sections to append when an existing task is switched to this kind later (task set … kind=…): only the
 * ones its text lacks, so nothing already written is touched. Returns '' when none are missing.
 */
function missingParts(kind, body, { t } = {}) {
  const k = withLocalHints(kind || STANDARD, t);
  const escaped = p => partDisplayTitle(p).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const present = p => new RegExp('^##\\s+' + escaped(p) + '\\s*$', 'mi').test(body || '');
  return k.parts.filter(p => !present(p)).map(p => emptySection(k, p)).join('\n');
}

module.exports = {
  MODES, cleanModes, cleanCheck, JOB_FOR, TYPES, WITH_VALUES, cleanField, parseField, formatField,
  toValue, valueProblem, guessType, PARTS, PART_TITLE, ABOUT, partDisplayTitle, partHeading, cleanPartNames,
  STANDARD, loadAllTaskTypes, lookupTaskType, planKind, storeTaskType, deleteTaskType, taskTypeTemplate, missingParts, taskTypeToText, parseTaskType, taskTypeFilePath, taskTypesFolder, taskTypeSlug,
};
