'use strict';

const fs   = require('node:fs');
const path = require('node:path');

const paths = require('./paths').paths;

/**
 * Puzzle-Regeln: how puzzles look — skills, agents, rule sets, conventions, templates (entwicklung/design/puzzle-regeln.html).
 * The list and Trinity's proposals: setup/puzzle-rules.json. What the project chose: trinity-memory/project/config.json
 * → puzzleRules { <id>: <value> } (for the team, committed). Three tiers decide where a rule shows first:
 * setup (the slide), more (folded on the slide), and every rule in Einstellungen › Puzzle-Regeln.
 *
 *   list(root)                  every rule with its value, options, tier, and how many puzzles deviate (with the files)
 *   set(root, id, value)        one rule; choose(root, values) many at once (the setup run)
 *   prefix(root)                the prefix of own puzzles without its dash: the one the person typed (puzzleRules.prefix,
 *                               set like a rule: set(root, 'prefix', text), '' = back to the project's name), else the
 *                               project's name in kebab-case (2026-11-26: the repo name is not always wanted)
 *   check(root)                 { puzzles, deviations: [{ rule, kind, name, path, why }] } — the project's own puzzles only:
 *                               what Trinity delivers is Trinity's to keep right (and stays English, whatever is chosen)
 *   forAi(root, t)              the short lines for the Trinity part of every instruction file (lib/pointers.js)
 *   commitLang(root)            the language commit messages are written in ('en' or the work language)
 *   ownCommit(root, message)    Trinity's own commit message in the project's form: with rule commits „conventional“
 *                               „trinity: x“ becomes „chore(trinity): x“ (also lauf:, task:, workspace:)
 *   puzzleLang(root)            the language puzzle files are written in (rule language: 'en' or the work language);
 *   translator(root)            its texts — headings Trinity writes into a puzzle (lib/rules.js, lib/pointers.js) use them
 *
 * Trinity never changes a puzzle to fit a rule: a deviation is a finding of the Bestandsaufnahme (lib/stocktake.js,
 * „normalisieren“) and a line of the Baseline (standard puzzle-rules).
 */

const readJson = f => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return null; } };
const read = f => { try { return fs.readFileSync(f, 'utf8'); } catch { return null; } };
const list0 = d => { try { return fs.readdirSync(d, { withFileTypes: true }); } catch { return []; } };
const slash = s => s.split(path.sep).join('/');

function defs(root) {
  return readJson(path.join(paths(root).setupDir, 'puzzle-rules.json')) || readJson(path.join(__dirname, '..', '..', 'setup', 'puzzle-rules.json')) || { groups: [], rules: [] };
}
const cfgFile = root => paths(root).projectConfigFile;
function chosen(root) { const c = readJson(cfgFile(root)) || {}; return c.puzzleRules && typeof c.puzzleRules === 'object' ? c.puzzleRules : {}; }
/** { <id>: value } — the project's choice, else Trinity's proposal; a fixed rule is always its fixed value. */
function values(root) {
  const c = chosen(root), out = {};
  for (const r of defs(root).rules) out[r.id] = r.fixed || (r.options.includes(c[r.id]) ? c[r.id] : r.default);
  return out;
}
function write(root, next) {
  const f = cfgFile(root), c = readJson(f) || {};
  c.puzzleRules = next;
  fs.mkdirSync(path.dirname(f), { recursive: true });
  fs.writeFileSync(f, JSON.stringify(c, null, 2) + '\n', 'utf8');
  return f;
}
// a prefix as typed → kebab-case without umlauts and without the dash at its end ('' when nothing is left)
const PREFIX = 'prefix';
const kebabOf = v => String(v || '').toLowerCase().replace(/ä/g, 'ae').replace(/ö/g, 'oe').replace(/ü/g, 'ue').replace(/ß/g, 'ss').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
const cleanPrefix = v => kebabOf(v).slice(0, 40).replace(/-+$/, '');
function set(root, id, value) {
  if (id === PREFIX) {
    const next = { ...chosen(root) }, v = cleanPrefix(value);
    if (v) next[PREFIX] = v; else delete next[PREFIX];
    write(root, next);
    return list(root);
  }
  const r = defs(root).rules.find(x => x.id === id);
  if (!r) throw new Error(`unknown rule: ${id}`);
  if (r.fixed) throw new Error(`fixed: ${id}`);
  if (!r.options.includes(String(value))) throw new Error(`${id}: ${r.options.join(' | ')}`);
  write(root, { ...chosen(root), [id]: String(value) });
  return list(root);
}
/** The setup run: what the slide shows is taken as chosen (also the proposals, so a later change of Trinity's default does not move the project). */
function choose(root, given = {}) {
  const next = { ...chosen(root) };
  for (const r of defs(root).rules) if (!r.fixed) next[r.id] = r.options.includes(String(given[r.id])) ? String(given[r.id]) : (next[r.id] || r.default);
  // the prefix typed on the slide; empty = the project's name
  if (given[PREFIX] !== undefined) { const v = cleanPrefix(given[PREFIX]); if (v) next[PREFIX] = v; else delete next[PREFIX]; }
  write(root, next);
  return values(root);
}

// ── the puzzles of the project ───────────────────────────────────────────────

/** Files Trinity delivered into the brain (.delivered.json): Trinity's own, not checked here. */
function delivered(root) {
  const m = readJson(path.join(paths(root).brainDir, '.delivered.json')) || {};
  return new Set(Object.keys(m.files || m).map(k => slash(k)));
}
/** Templates the kern brings (setup/core/SUITE.json, kind templates): Trinity's own. */
function kernTemplates() { try { return require('./core').suite().parts.filter(x => x.kind === 'templates').map(x => x.name); } catch { return []; } }
function puzzles(root) {
  const p = paths(root), own = delivered(root), tpl = kernTemplates(), out = [];
  let host = null;
  try { host = require('./setup-detect').projectDir(root).dir; } catch { host = null; }
  // paths are shown from the project (the folder the person knows), like the Bestandsaufnahme does
  const add = (kind, name, file, where = 'brain') => {
    const rel = slash(path.relative(p.brainDir, file));
    const trinity = own.has(rel) || /^trinity-/.test(name) || (kind === 'templates' && tpl.some(n => name === n || name.startsWith(n + '/')));
    out.push({ kind, name, file, rel: slash(path.relative(host || root, file)), trinity, where });
  };
  // the project's own skills, agents and rule files outside the brain (.claude/…): puzzles too, not yet taken over
  // (Bestandsaufnahme) — the same ones the import finds (lib/puzzle-import.js candidates), folder agents included
  if (host) { try { for (const c of require('./puzzle-import').candidates(root)) add(c.kind, c.name, c.file, 'project'); } catch { /* none */ } }
  for (const e of list0(p.skillsDir)) if (e.isDirectory() && fs.existsSync(path.join(p.skillsDir, e.name, 'SKILL.md'))) add('skills', e.name, path.join(p.skillsDir, e.name, 'SKILL.md'));
  for (const e of list0(p.agentsDir)) if (e.isFile() && /\.md$/i.test(e.name) && e.name !== 'REGISTRY.md') add('agents', e.name.replace(/\.md$/i, ''), path.join(p.agentsDir, e.name));
  // rule sets and conventions: one folder each (<id>/RULES.md, <id>/CONVENTION.md); a loose .md as before
  let rulesDir = p.rulesDir, convDir = p.conventionsDir;
  try { rulesDir = require('./rules').dir(root); } catch { /* the default */ }
  try { convDir = require('./conventions').dir(root); } catch { /* the default */ }
  for (const [kind, dir, file] of [['rules', rulesDir, 'RULES.md'], ['conventions', convDir, 'CONVENTION.md']]) {
    for (const e of list0(dir)) {
      if (e.isFile() && /\.md$/i.test(e.name) && e.name !== 'REGISTRY.md') add(kind, e.name.replace(/\.md$/i, ''), path.join(dir, e.name));
      else if (e.isDirectory() && fs.existsSync(path.join(dir, e.name, file))) add(kind, e.name, path.join(dir, e.name, file));
    }
  }
  const walk = (d, depth) => { for (const e of list0(d)) { const f = path.join(d, e.name); if (e.isDirectory() && depth < 3) walk(f, depth + 1); else if (e.isFile() && /\.md$/i.test(e.name) && e.name !== 'REGISTRY.md') add('templates', path.relative(p.templatesDir, f).replace(/\.md$/i, '').split(path.sep).join('/'), f); } };
  walk(p.templatesDir, 0);
  return out;
}

// ── the checks ───────────────────────────────────────────────────────────────

function front(text) {
  const m = /^---\r?\n([\s\S]*?)\r?\n---/.exec(text || '');
  const out = {};
  if (m) for (const l of m[1].split(/\r?\n/)) { const k = /^([A-Za-z][\w-]*):\s*(.*)$/.exec(l); if (k) out[k[1]] = k[2].replace(/^["']|["']$/g, ''); }
  return out;
}
const prose = t => String(t || '').replace(/^---[\s\S]*?\n---/, '').replace(/```[\s\S]*?```/g, ' ').replace(/`[^`]*`/g, ' ');
// \b does not see umlauts as letters: German words are matched between non-letters
const DE = /(?<![\p{L}])(und|nicht|ist|mit|für|wenn|eine?|auf|dass|wird|sich|auch|oder|der|die|das|den|dem|des|zu|zum|zur|im|vom|bei|nach|aus|seit|über|nur|alle|werden|kann|soll|lies|schreib\p{L}*)(?![\p{L}])/giu;
const EN = /\b(the|and|is|to|of|with|for|when|not|this|that|be|from|it|on|as|are|should|can|will|each|only)\b/gi;
/** 'de' · 'en' · '' (too little text to say) */
function langOf(text) {
  const s = prose(text), de = (s.match(DE) || []).length + (s.match(/[äöüß]/gi) || []).length / 3, en = (s.match(EN) || []).length;
  if (de + en < 5) return '';
  return de > en * 1.2 ? 'de' : en > de * 1.2 ? 'en' : '';
}
const CLAUDE_ONLY = /allowed-tools:|\$ARGUMENTS|\bTodoWrite\b|\bTask tool\b|CLAUDE_PROJECT_DIR|\bclaude -p\b/;
const KEBAB = /^[a-z0-9]+(-[a-z0-9]+)*$/;
const ABS = /(^|[\s`'"(])([A-Za-z]:[\\/][^\s`'")]+|\/(Users|home)\/[^\s`'")]+)/m;

function projectSlug(root) {
  const c = readJson(cfgFile(root)) || {};
  return kebabOf(c.projectName);
}
/** The prefix of own puzzles, without its dash: typed by the person, else the project's name. */
function prefix(root) { return cleanPrefix(chosen(root)[PREFIX]) || projectSlug(root); }

function check(root) {
  const v = values(root), rules = defs(root).rules, out = [];
  const work = (() => { try { return require('./i18n').resolveLang(root); } catch { return 'en'; } })();
  const want = v.language === 'en' ? 'en' : work;
  const slug = prefix(root);
  const own = puzzles(root).filter(x => !x.trinity);
  for (const x of own) {
    const text = read(x.file) || '';
    const fm = front(text);
    const dev = (rule, why, n = '') => { const r = rules.find(y => y.id === rule); if (r && r.applies.includes(x.kind)) out.push({ rule, kind: x.kind, name: x.name, path: x.rel, why, ...(n ? { n } : {}) }); };
    // the description counts too: short skills say most in it
    const l = langOf((fm.description || '') + '\n' + text);
    if (l && (want === 'en' || want === 'de') && l !== want) dev('language', l);
    if (v.ais === 'all' && CLAUDE_ONLY.test(text)) dev('ais', 'claude');
    const leaf = x.name.split('/').pop();
    if (!KEBAB.test(leaf)) dev('names', 'kebab');
    else if (v.names === 'project' && slug && !leaf.startsWith(slug + '-')) dev('names', 'prefix');
    if (x.kind === 'skills') {
      if (v.triggers === 'must' && !/trigger|when the user|"[^"]+"|„[^“]+“|\/[a-z][\w-]+/i.test(fm.description || '')) dev('triggers', fm.description ? 'none' : 'nodesc');
      if (v.sections === 'fixed' && !(/^##\s+Goal\b/mi.test(text) && /^#{2,3}\s+Steps?\b/mi.test(text))) dev('sections', 'goal-steps');
      if (v.evals === 'must' && !fs.existsSync(path.join(path.dirname(x.file), 'evals.json'))) dev('evals', 'missing');
    }
    if (v.length !== 'none' && text.split(/\r?\n/).length > Number(v.length)) dev('length', 'long', String(text.split(/\r?\n/).length));
    if (v.origin === 'must' && (fm.source || fm.origin || fm.from) && !fm.license) dev('origin', 'license');
    if (ABS.test(prose(text).replace(/https?:\/\/\S+/g, ''))) dev('paths', 'absolute');
    if (text.charCodeAt(0) === 0xFEFF || text.includes('�')) dev('format', text.charCodeAt(0) === 0xFEFF ? 'bom' : 'utf8');
  }
  return { puzzles: own.length, deviations: out };
}

/** Every rule for the page and the slide: { id, group, tier, value, options, fixed, applies, deviations: [...] } */
function list(root) {
  const v = values(root), c = chosen(root), d = check(root);
  return {
    groups: defs(root).groups,
    puzzles: d.puzzles,
    deviating: new Set(d.deviations.map(x => x.path)).size,
    chosen: Object.keys(c).length > 0,
    prefix: prefix(root) ? prefix(root) + '-' : '',
    // what the person typed ('' = the project's name counts) and the project's name as the proposal
    prefixOwn: cleanPrefix(c[PREFIX]),
    prefixProject: projectSlug(root),
    rules: defs(root).rules.map(r => ({ id: r.id, group: r.group, tier: r.tier, value: v[r.id], options: r.options || [], fixed: r.fixed || '', applies: r.applies, checked: !!r.check, deviations: d.deviations.filter(x => x.rule === r.id) })),
  };
}

/**
 * The language of commit messages (rule commitLanguage): 'en', or the work language when the project keeps „work“.
 * Trinity's own commits follow it too (lib/i18n.js commitMsg), and the part „Sprache“ names it (lib/languages.js).
 */
function commitLang(root) {
  const work = (() => { try { return require('./i18n').resolveLang(root); } catch { return 'en'; } })();
  return values(root).commitLanguage === 'en' ? 'en' : work;
}

/**
 * Trinity's own commits in the form the project chose (rule commits). Their prefixes (trinity:, lauf:, task:,
 * workspace:) stand in the program in many places; they all pass through here before git sees them. With
 * „conventional“ they become a Conventional Commit with Trinity's part as the scope: „chore(trinity): Regelwerk x“.
 * 2026-11-26, Thomas: commits from the chat and from saving ignored the project's commit convention.
 */
const OWN = /^(trinity|lauf|task|workspace):\s+/i;
function ownCommit(root, message) {
  const m = String(message || '');
  let form = 'line';
  try { form = values(root).commits; } catch { /* the default */ }
  return form === 'conventional' && OWN.test(m) ? m.replace(OWN, (all, kind) => `chore(${kind.toLowerCase()}): `) : m;
}

/**
 * The language puzzle files are written in (rule language): 'en', or the work language when the project keeps „work“.
 * What Trinity writes into a puzzle (the headings of a RULES.md, a pointer) follows it, so a file written in English
 * does not get German headings when it is saved again.
 */
function puzzleLang(root) {
  const work = (() => { try { return require('./i18n').resolveLang(root); } catch { return 'en'; } })();
  return values(root).language === 'work' ? work : 'en';
}
const translator = root => require('./i18n').translator(puzzleLang(root));

/**
 * The lines for the Trinity part of the instruction files, in the work language. The commit lines say the language
 * the project chose and end with: the project's own rules about commits win (its CLAUDE.md, AGENTS.md … come after
 * this part and must not be overruled by it).
 */
function forAi(root, t) {
  const v = values(root), slug = prefix(root);
  const lines = [t('zg.pr.head'), t('zg.pr.language.' + v.language), t('zg.pr.people'), t('zg.pr.ais.' + v.ais)];
  lines.push(v.names === 'project' && slug ? t('zg.pr.names.project', { prefix: slug + '-' }) : t('zg.pr.names.none'));
  lines.push(t('zg.pr.review.' + v.review));
  const skill = [v.triggers === 'must' ? t('zg.pr.triggers') : '', v.length !== 'none' ? t('zg.pr.length', { n: v.length }) : '', v.sections === 'fixed' ? t('zg.pr.sections') : ''].filter(Boolean);
  if (skill.length) lines.push(t('zg.pr.skill', { what: skill.join(', ') }));
  if (v.origin === 'must') lines.push(t('zg.pr.origin'));
  lines.push(t('zg.pr.commitLanguage.' + v.commitLanguage), t('zg.pr.commits.' + v.commits), t('zg.pr.commits.own'), t('zg.pr.paths'));
  return lines.map((l, i) => (i ? '- ' + l : l));
}

/** One rule from the page or the MCP: saved, the Trinity part of the instruction files renewed, both committed. */
function apply(root, id, value, { commit = false } = {}) {
  set(root, id, value);
  let touched = [];
  try { if (require('./core').ready(root)) touched = require('./pointers').apply(root).touched || []; } catch { touched = []; }
  // the commit language is also an exception in the part „Sprache“, where that part is written
  if (id === 'commitLanguage') { try { touched.push(...require('./languages').syncIfUsed(root)); } catch { /* no such part */ } }
  let committed = false;
  if (commit) {
    try { committed = !!require('./flows').commitChangedFiles(root, [cfgFile(root), ...touched].filter(f => fs.existsSync(f)), 'trinity: ' + require('./i18n').commitMsg(root, 'pr.set', { rule: id, value: String(value) }), false).committed; } catch { committed = false; }
  }
  return { ok: true, id, value: String(value), committed, ...list(root) };
}

module.exports = { defs, values, chosen, set, choose, apply, check, list, forAi, commitLang, ownCommit, puzzleLang, translator, puzzles, langOf, prefix, cleanPrefix };
