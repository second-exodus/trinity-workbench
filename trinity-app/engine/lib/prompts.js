'use strict';

/**
 * prompts.js — Brain › Prompts: requests to the AI that are needed often, saved once and called with / in the chat
 * (docs/prompts.md; design entwicklung/design/vorlagen.html).
 *
 * A prompt is one file, <brain>/prompts/<name>.md (the team's, in git) or ~/.trinity/prompts/<name>.md (only mine):
 *   ---
 *   name: pr-beschreibung
 *   description: Beschreibung für einen Pull Request schreiben
 *   placeholders:
 *     - name: ziel-branch
 *       description: Wohin der Pull Request geht
 *       default: main
 *   ---
 *   Schreib die Beschreibung für einen Pull Request nach {{ziel-branch}}. …
 *
 * A prompt that is shared with trinity-community lies in a folder of its own instead, <brain>/prompts/<name>/PROMPT.md
 * (a shared version there is a folder in a repo, with trinity-share.json beside the text): toFolder() moves it, and a
 * prompt taken over from the community arrives that way. Both forms are read; everything else is the same.
 *
 * A gap is written {{name}} in the text; the list in the head only says what belongs into it and what stands there
 * when nothing is filled in. Gaps are found in the text, never declared: a gap that is no longer in the text is gone.
 * What Trinity fills in itself stays as in the own commands: {argument} (what follows the command), {zeit}, {sprint},
 * {ich}, {projekt} (lib/commands.js fill) — that works in Trinity's chat only.
 *
 * So that every AI finds a prompt under the same name, Trinity writes one small file per AI system into the start
 * folder that refers to the prompt (TARGETS; which systems and folders: readSettings). It carries MARK; Trinity only
 * ever renews or removes files with that mark. A file with the same name that is not Trinity's stays untouched — it
 * is listed by found() and becomes a prompt with adopt().
 *
 * A name is a skill or a prompt, never both: both are called with /name and both land in the prompt folder of
 * Copilot. plan() says so (problem „skill“), and lib/skills.js refuses a new skill with a prompt's name.
 *
 * The own commands of the chat that only send a text (action: ask, lib/commands.js) are prompts: migrate() moves them
 * here, one by one, the new file first and the old one away only when the new one is written. What cannot move (a
 * name that is taken) stays where it is and keeps working.
 */

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { paths } = require('./paths.js');

const MARK = 'trinity:prompt';
const FOLDER_FILE = 'PROMPT.md';
const NAME = /^[a-z0-9][a-z0-9-]{0,40}$/;
const GAP = /\{\{\s*([\p{L}\p{N}][\p{L}\p{N}_-]{0,40})\s*\}\}/gu;
const FOREIGN_MARKS = ['trinity: Kopie des Skills', 'trinity:zeiger'];

// one small file per AI system: the folder in the start folder, the file's ending and its form
const TARGETS = {
  claude: { dir: '.claude/commands', suffix: '.md', form: 'claude', standard: true },
  copilot: { dir: '.github/prompts', suffix: '.prompt.md', form: 'copilot', standard: true },
  cursor: { dir: '.cursor/commands', suffix: '.md', form: 'plain', standard: false },
};

const home = () => process.env.TRINITY_HOME || path.join(os.homedir(), '.trinity');
const dir = root => path.join(paths(root).brainDir, 'prompts');
const meDir = () => path.join(home(), 'prompts');
const settingsFile = root => path.join(paths(root).projectDir, 'prompts.json');
const slash = p => p.split(path.sep).join(path.posix.sep);
const one = s => String(s == null ? '' : s).replace(/\r?\n/g, ' ').trim();
const readOr = f => { try { return fs.readFileSync(f, 'utf8'); } catch { return null; } };
const readJson = (f, d) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return d; } };
const slug = s => String(s || '').toLowerCase().replace(/ä/g, 'ae').replace(/ö/g, 'oe').replace(/ü/g, 'ue').replace(/ß/g, 'ss').replace(/[^a-z0-9-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 41);
const shown = (root, f) => { const r = path.relative(root, f); return r.startsWith('..') || path.isAbsolute(r) ? slash(f.replace(os.homedir(), '~')) : slash(r); };

// ── gaps ─────────────────────────────────────────────────────────────────────

/** The gaps of a text, each once, in the order they appear. */
function gapsOf(text) {
  const out = [];
  for (const m of String(text || '').matchAll(GAP)) if (!out.includes(m[1])) out.push(m[1]);
  return out;
}

/** The gaps of a text with what the head says about them: [{ name, description, default }]. */
function gapsWith(text, meta) {
  const by = new Map((Array.isArray(meta) ? meta : []).filter(g => g && g.name).map(g => [String(g.name), g]));
  return gapsOf(text).map(name => ({ name, description: one((by.get(name) || {}).description).slice(0, 160), default: one((by.get(name) || {}).default).slice(0, 400) }));
}

// ── the file ─────────────────────────────────────────────────────────────────

function parse(text, scope, file, folderName = '') {
  const m = text.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/);
  const fm = {}, meta = [];
  let inList = false, cur = null;
  if (m) for (const l of m[1].split(/\r?\n/)) {
    const item = /^\s+-\s+name:\s*(.*)$/.exec(l), more = /^\s+(description|default):\s*(.*)$/.exec(l), kv = /^([\w-]+):\s*(.*)$/.exec(l);
    if (inList && item) { cur = { name: item[1].trim(), description: '', default: '' }; meta.push(cur); }
    else if (inList && more && cur) cur[more[1]] = more[2].trim();
    else if (kv) { inList = kv[1] === 'placeholders'; cur = null; if (!inList) fm[kv[1]] = kv[2].trim(); }
  }
  const body = (m ? m[2] : text).trim();
  // in a folder of its own the folder is the name (it is the name of the shared version)
  return { name: slug(folderName || fm.name || path.basename(file, '.md')), description: one(fm.description), body, gaps: gapsWith(body, meta), args: one(fm.args), shortcut: one(fm.shortcut), source: one(fm.source), scope, file, ...(folderName ? { folder: true } : {}) };
}

function serialize(p) {
  const gaps = gapsWith(p.body, p.gaps).filter(g => g.description || g.default);
  return ['---', `name: ${p.name}`, `description: ${one(p.description)}`,
    ...(p.args ? [`args: ${one(p.args)}`] : []), ...(p.shortcut ? [`shortcut: ${one(p.shortcut)}`] : []), ...(p.source ? [`source: ${one(p.source)}`] : []),
    ...(gaps.length ? ['placeholders:', ...gaps.flatMap(g => [`  - name: ${g.name}`, ...(g.description ? [`    description: ${g.description}`] : []), ...(g.default ? [`    default: ${g.default}`] : [])])] : []),
    '---', '', String(p.body || '').trim(), ''].join('\n');
}

function readAll(root) {
  const out = [];
  for (const [scope, d] of [['team', dir(root)], ['me', meDir()]]) {
    let entries = [];
    try { entries = fs.readdirSync(d, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name)); } catch { continue; }
    for (const ent of entries) {
      const e = ent, folder = e.isDirectory();
      if (!folder && (!e.name.endsWith('.md') || e.name === 'REGISTRY.md')) continue;
      const file = folder ? path.join(d, e.name, FOLDER_FILE) : path.join(d, e.name);
      const text = readOr(file);
      if (text !== null && !out.some(p => p.scope === scope && p.name === slug(folder ? e.name : path.basename(e.name, '.md')))) out.push(parse(text, scope, file, folder ? e.name : ''));
    }
  }
  // a prompt of the person's own wins over the team's with the same name
  return out.filter((p, i) => p.name && !out.some((q, j) => j !== i && q.name === p.name && q.scope === 'me' && p.scope === 'team'));
}

/** Every prompt: [{ name, description, body, gaps, scope, file }]. Own commands that are prompts move here first. */
function list(root) {
  migrate(root);
  return readAll(root).sort((a, b) => a.name.localeCompare(b.name));
}
const get = (root, name) => list(root).find(p => p.name === slug(String(name || '').replace(/^\//, ''))) || null;
/** Is there a prompt with this name (without moving anything)? */
const has = (root, name) => readAll(root).some(p => p.name === slug(name));

// ── the files for the AI systems ─────────────────────────────────────────────

/** Which AI systems get a file, and in which folder of the start folder: { claude: { on, dir, suffix, form }, … }. */
function readSettings(root) {
  const own = readJson(settingsFile(root), {});
  let place = { systems: {}, dirs: {} };
  try { place = require('./skills-place').readSettings(root); } catch { /* the standards */ }
  const out = {};
  for (const [k, t] of Object.entries(TARGETS)) {
    const wanted = own.systems && typeof own.systems[k] === 'boolean' ? own.systems[k] : t.standard || !!(place.systems || {})[k];
    // Copilot's folder is the one the skills go to (Einstellungen › Skills); every folder can be set in prompts.json
    const fromSkills = k === 'copilot' ? (((place.dirs || {})[k] || {}).project || [])[0] : '';
    const d = String((own.dirs && own.dirs[k]) || fromSkills || t.dir).replace(/\\/g, '/').replace(/\/+$/, '');
    out[k] = { on: wanted, dir: /(^|\/)\.\.(\/|$)/.test(d) || path.isAbsolute(d) ? t.dir : d, suffix: t.suffix, form: t.form };
  }
  return out;
}

/** The text of the file that refers to a prompt, in the form of one AI system. */
function pointerText(root, p, form) {
  const rel = slash(path.relative(paths(root).host, p.file));
  const names = p.gaps.map(g => g.name);
  const mark = `<!-- ${MARK} "${p.name}" (${rel}). Trinity renews this file; change the prompt in Brain › Prompts, not here. -->`;
  const body = [
    `Read \`${rel}\` and do what its text says.`,
    ...(names.length ? [`Fill each gap (${names.map(x => `{{${x}}}`).join(', ')}) from what the person wrote after the command. Where nothing is given, use the default from the head of that file; ask for each gap that is still open.`] : []),
    ...(/\{(argument|zeit|sprint|ich|projekt)\}/.test(p.body) ? ['Words in single braces ({argument} = what the person wrote after the command, {projekt}, {ich}, {sprint}, {zeit}) are filled in by Trinity\'s own chat; here, work them out yourself or ask.'] : []),
  ];
  const desc = one(p.description) || p.name;
  if (form === 'claude') return ['---', `description: ${desc}`, ...(names.length ? [`argument-hint: ${names.map(x => `[${x}]`).join(' ')}`] : []), '---', mark, '', ...body, '', 'What the person wrote: $ARGUMENTS', ''].join('\n');
  if (form === 'copilot') return ['---', `description: ${desc}`, 'mode: agent', '---', mark, '', ...body, ''].join('\n');
  return [mark, '', `# ${p.name}`, '', desc, '', ...body, ''].join('\n');
}

/** The files for one prompt: [{ system, file, rel, text }] — only the team's prompts get them. */
function pointers(root, p, st = readSettings(root)) {
  if (p.scope !== 'team') return [];
  const host = paths(root).host;
  return Object.entries(st).filter(([, s]) => s.on).map(([system, s]) => {
    const file = path.join(host, s.dir, p.name + s.suffix);
    return { system, file, rel: slash(path.relative(host, file)), text: pointerText(root, p, s.form) };
  });
}

const isOurs = text => text !== null && text.includes(MARK);

/** Write the files of one prompt; a file that is not Trinity's stays (unless adopt hands it over). → written files */
function writePointers(root, p, { take = [] } = {}) {
  const done = [];
  for (const x of pointers(root, p)) {
    const cur = readOr(x.file);
    if (cur !== null && !isOurs(cur) && !take.includes(path.resolve(x.file))) continue;
    if (cur !== null && cur.replace(/\r\n/g, '\n') === x.text) continue;
    fs.mkdirSync(path.dirname(x.file), { recursive: true });
    fs.writeFileSync(x.file, x.text, 'utf8');
    done.push(x.file);
  }
  return done;
}

/** Every file with Trinity's mark in the folders of the AI systems: [{ system, file, name }]. */
function ourPointers(root) {
  const host = paths(root).host, out = [];
  for (const [system, s] of Object.entries(readSettings(root))) {
    let names = [];
    try { names = fs.readdirSync(path.join(host, s.dir)); } catch { continue; }
    const ours = names.filter(x => x.endsWith(s.suffix) && isOurs(readOr(path.join(host, s.dir, x))));
    for (const n of ours) out.push({ system, file: path.join(host, s.dir, n), name: n.slice(0, -s.suffix.length) });
  }
  return out;
}

/** Bring the files for the AI systems in step with the prompts: write what is missing or old, remove what is left over. */
function sync(root) {
  const st = readSettings(root);
  const all = readAll(root).filter(p => p.scope === 'team');
  const want = new Set(all.flatMap(p => pointers(root, p, st).map(x => path.resolve(x.file))));
  const written = all.flatMap(p => writePointers(root, p));
  const removed = [];
  for (const x of ourPointers(root)) if (!want.has(path.resolve(x.file))) { try { fs.unlinkSync(x.file); removed.push(x.file); } catch { /* gone */ } }
  return { written, removed };
}

// ── saving ───────────────────────────────────────────────────────────────────

/** Who else has this name: 'builtin' (a command of Trinity), 'skill', 'command' (an own command), or ''. */
function takenBy(root, name) {
  const C = require('./commands');
  if (C.BUILTIN.some(b => b.id === name)) return 'builtin';
  try { if (require('./skills').list(root).some(s => s.id === name)) return 'skill'; } catch { /* no skills */ }
  if (C.ownList(root).some(c => c.name === name && c.action !== 'ask')) return 'command';
  return '';
}

/**
 * What saving a prompt would write. input: { name, description, body, gaps: [{ name, description, default }], for: 'team' | 'me' }.
 * → { name, scope, file, text, prompt, files: [{ file, state }], problems: [{ code }], previous }
 * problems: name · body · builtin · skill · command (the name is taken) · exists · taken (a file of the project's own
 * lies where an AI system's file would go: take it over first, Brain › Prompts › Gefunden im Projekt).
 */
function plan(root, input, { previous = '', take = [] } = {}) {
  const x = input || {};
  const name = slug(String(x.name || '').replace(/^\//, ''));
  const problems = [];
  if (!NAME.test(name)) problems.push({ code: 'name' });
  const body = String(x.body == null ? x.text || '' : x.body).replace(/\r\n/g, '\n').slice(0, 20000);
  if (!body.trim()) problems.push({ code: 'body' });
  const by = takenBy(root, name);
  if (by) problems.push({ code: by });
  const prev = previous ? readAll(root).find(p => p.name === slug(previous)) || null : null;
  const scope = x.for === 'me' || x.scope === 'me' ? 'me' : x.for === 'team' || x.scope === 'team' ? 'team' : prev ? prev.scope : 'team';
  const base = scope === 'team' ? dir(root) : meDir();
  // a prompt in a folder of its own stays in one (it is shared from there)
  const folder = !!(prev && prev.folder && prev.scope === scope);
  const file = folder ? path.join(base, name, FOLDER_FILE) : path.join(base, name + '.md');
  const other = folder ? path.join(base, name + '.md') : path.join(base, name, FOLDER_FILE);
  if (((!prev || path.resolve(prev.file) !== path.resolve(file)) && fs.existsSync(file)) || fs.existsSync(other)) problems.push({ code: 'exists' });
  const prompt = { name, description: one(x.description).slice(0, 200), body, gaps: gapsWith(body, x.gaps || x.placeholders || (prev ? prev.gaps : [])),
    args: one(x.args == null && prev ? prev.args : x.args).slice(0, 60), shortcut: one(x.shortcut == null && prev ? prev.shortcut : x.shortcut).slice(0, 40), source: one(x.source == null && prev ? prev.source : x.source).slice(0, 200), scope, file, ...(folder ? { folder: true } : {}) };
  const text = serialize(prompt);
  const state = (f, t) => { const cur = readOr(f); return cur === null ? 'new' : cur.replace(/\r\n/g, '\n') === t ? 'same' : 'changed'; };
  const files = [{ file, state: state(file, text) }];
  if (!problems.length) for (const p of pointers(root, prompt)) {
    const cur = readOr(p.file);
    if (cur !== null && !isOurs(cur) && !take.includes(path.resolve(p.file))) { problems.push({ code: 'taken', file: p.rel }); continue; }
    files.push({ file: p.file, state: state(p.file, p.text) });
  }
  return { name, scope, file, text, prompt, files, problems, previous: prev };
}

function save(root, input, { previous = '', take = [] } = {}) {
  const p = plan(root, input, { previous, take });
  if (p.problems.length) return { ok: false, problems: p.problems };
  const touched = [];
  const moved = p.previous && path.resolve(p.previous.file) !== path.resolve(p.file);
  // a renamed folder moves as a whole: what lies beside the text (trinity-share.json, pictures) goes along
  if (moved && p.previous.folder && p.prompt.folder) { try { fs.renameSync(path.dirname(p.previous.file), path.dirname(p.file)); touched.push(path.dirname(p.previous.file)); } catch { /* written new below */ } }
  fs.mkdirSync(path.dirname(p.file), { recursive: true });
  fs.writeFileSync(p.file, p.text, 'utf8');
  touched.unshift(p.prompt.folder ? path.dirname(p.file) : p.file);
  if (moved) {
    try { if (fs.existsSync(p.previous.file)) { fs.unlinkSync(p.previous.file); touched.push(p.previous.file); } } catch { /* gone */ }
    touched.push(...dropPointers(root, p.previous));
  }
  touched.push(...writePointers(root, p.prompt, { take }));
  if (p.previous && p.previous.name !== p.name) renamePref(p.previous.name, p.name);
  return { ok: true, name: p.name, scope: p.scope, file: p.file, touched };
}

/** Remove Trinity's files for one prompt (never a file without the mark). → removed files */
function dropPointers(root, p) {
  const gone = [];
  for (const x of ourPointers(root).filter(o => o.name === p.name)) { try { fs.unlinkSync(x.file); gone.push(x.file); } catch { /* gone */ } }
  return gone;
}

function remove(root, name) {
  const p = readAll(root).find(x => x.name === slug(String(name || '').replace(/^\//, '')));
  if (!p) return { ok: false, error: 'missing' };
  // in a folder of its own the folder is the prompt
  if (p.folder) fs.rmSync(path.dirname(p.file), { recursive: true, force: true });
  else fs.unlinkSync(p.file);
  // the team's prompt of the same name may show again under a removed own one: its files stay then
  const still = readAll(root).some(x => x.name === p.name && x.scope === 'team');
  return { ok: true, file: p.file, scope: p.scope, touched: [p.folder ? path.dirname(p.file) : p.file, ...(still ? [] : dropPointers(root, p))] };
}

/**
 * Give a team prompt a folder of its own (<name>.md → <name>/PROMPT.md), so it can be shared with trinity-community.
 * The files for the AI systems follow. → { ok, dir, from, touched } — nothing happens when it has one already.
 */
function toFolder(root, name) {
  const p = readAll(root).find(x => x.name === slug(name) && x.scope === 'team');
  if (!p) return { ok: false, error: 'missing' };
  const to = path.join(dir(root), p.name);
  if (p.folder) return { ok: true, dir: to, from: '', touched: [] };
  if (!fs.existsSync(to)) fs.mkdirSync(to, { recursive: true });
  fs.renameSync(p.file, path.join(to, FOLDER_FILE));
  const written = writePointers(root, { ...p, file: path.join(to, FOLDER_FILE), folder: true });
  return { ok: true, dir: to, from: p.file, touched: [to, p.file, ...written] };
}

// ── found in the project ─────────────────────────────────────────────────────

/** Files in the folders of the AI systems that are not Trinity's: [{ system, file (from the start folder), name, description }]. */
function found(root) {
  const host = paths(root).host, out = [];
  let skillIds = new Set(), placed = {};
  try { skillIds = new Set(require('./skills').list(root).map(s => s.id)); } catch { /* none */ }
  placed = { ...readJson(path.join(paths(root).projectDir, 'skills-placed.json'), {}), ...(readJson(path.join(host, '.zeiger.json'), {}).files || {}) };
  for (const [system, s] of Object.entries(readSettings(root))) {
    let names = [];
    try { names = fs.readdirSync(path.join(host, s.dir), { withFileTypes: true }).filter(e => e.isFile() && e.name.endsWith(s.suffix)).map(e => e.name).sort(); } catch { continue; }
    for (const n of names) {
      const file = path.join(host, s.dir, n), rel = slash(path.relative(host, file)), name = n.slice(0, -s.suffix.length);
      // Copilot's prompt folder also holds *.md of other kinds: only its own ending counts there
      if (s.suffix === '.md' && n.endsWith('.prompt.md')) continue;
      const text = readOr(file);
      if (text === null || isOurs(text) || FOREIGN_MARKS.some(k => text.includes(k))) continue;
      if (skillIds.has(name) || placed[rel] || placed[slash(path.relative(root, file))]) continue;
      const m = text.match(/^---\r?\n([\s\S]*?)\r?\n---/);
      const d = m ? (/^description:\s*(.*)$/m.exec(m[1]) || [])[1] : '';
      out.push({ system, file: rel, name: slug(name), description: one(d).replace(/^["']|["']$/g, '').slice(0, 200) });
    }
  }
  // only foreign files are left: candidates to take over
  return out;
}

/** The text of a found file as a prompt's text: its own ways of naming a gap become {{name}}. */
function convert(text) {
  const m = text.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/);
  const gaps = [];
  const body = (m ? m[2] : text)
    .replace(/\$\{input:([\w-]+)(?::([^}]*))?\}/g, (_, n, hint) => { if (!gaps.some(g => g.name === n)) gaps.push({ name: n, description: one(hint) }); return `{{${n}}}`; })
    .replace(/\$ARGUMENTS\b/g, '{argument}')
    .replace(/\$([1-9])\b/g, (_, n) => `{{arg${n}}}`)
    .trim();
  const d = m ? (/^description:\s*(.*)$/m.exec(m[1]) || [])[1] : '';
  return { body, gaps, description: one(d).replace(/^["']|["']$/g, '') };
}

/** Make a found file a prompt: its text goes into the brain, the file itself then refers to it. file: as found() names it. */
function adopt(root, file) {
  const f = found(root).find(x => x.file === slash(String(file || '')));
  if (!f) return { ok: false, problems: [{ code: 'missing' }] };
  const abs = path.join(paths(root).host, f.file);
  const c = convert(readOr(abs) || '');
  // the same prompt may lie there for two AI systems: the others with that name are handed over with it
  const twins = found(root).filter(x => x.name === f.name).map(x => path.resolve(paths(root).host, x.file));
  const r = save(root, { name: f.name, description: c.description || f.description, body: c.body, gaps: c.gaps, source: f.file, for: 'team' }, { take: twins });
  return r.ok ? { ...r, from: f.file } : r;
}

// ── filling in ───────────────────────────────────────────────────────────────

/** The text of a prompt with the gaps filled: values { gap: text }, argument = what followed the command. → { ok, text, missing } */
function fill(root, name, values = {}, argument = '') {
  const p = get(root, name);
  if (!p) return { ok: false, error: 'missing' };
  const v = values && typeof values === 'object' ? values : {};
  const val = g => { const s = v[g.name] == null ? '' : String(v[g.name]).trim(); return s || g.default; };
  const missing = p.gaps.filter(g => !val(g)).map(g => g.name);
  const by = new Map(p.gaps.map(g => [g.name, val(g)]));
  const text = p.body.replace(GAP, (m, n) => (by.has(n) ? by.get(n) : m));
  return { ok: true, name: p.name, text: require('./commands').fill(root, text, String(argument || '')), missing };
}

/** „/name a=1 b="two words" and the rest“ → the values of the gaps named so, and the rest. */
function fromArgs(p, args) {
  const values = {};
  let rest = String(args || '');
  for (const g of p.gaps) {
    const re = new RegExp('(^|\\s)' + g.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '=(?:"([^"]*)"|(\\S+))');
    const m = re.exec(rest);
    if (m) { values[g.name] = m[2] != null ? m[2] : m[3]; rest = (rest.slice(0, m.index) + ' ' + rest.slice(m.index + m[0].length)).trim(); }
  }
  // what is written without a name goes into the first gap that has neither a value nor a default
  const open = p.gaps.find(g => values[g.name] == null && !g.default);
  if (rest.trim() && open && !/\{argument\}/.test(p.body)) { values[open.name] = rest.trim(); rest = ''; }
  return { values, rest: rest.trim() };
}

// ── own commands that are prompts move here ──────────────────────────────────

const prefsFile = () => path.join(home(), 'commands.json');
/** The person's order, hidden, pinned and shortcuts follow a command that became a prompt (own:x → prompt:x), or a renamed prompt. */
function renamePref(from, to, fromKind = 'prompt') {
  const f = prefsFile(), p = readJson(f, null);
  if (!p) return;
  const a = `${fromKind}:${from}`, b = `prompt:${to}`;
  let hit = false;
  for (const k of ['order', 'hidden', 'pinned']) if (Array.isArray(p[k]) && p[k].includes(a)) { p[k] = p[k].map(x => (x === a ? b : x)); hit = true; }
  if (p.shortcuts && p.shortcuts[a]) { p.shortcuts[b] = p.shortcuts[a]; delete p.shortcuts[a]; hit = true; }
  if (hit) { try { fs.writeFileSync(f, JSON.stringify(p, null, 2) + '\n', 'utf8'); } catch { /* next time */ } }
}

/**
 * Own commands with action „ask“ become prompts: the team's go to <brain>/prompts/, the person's to ~/.trinity/prompts/.
 * The prompt is written first and read back; only then the command's file goes. A command whose name is taken here
 * stays where it is — lib/commands.js keeps reading it. → { moved: [names], kept: [names] }
 */
function migrate(root) {
  const C = require('./commands');
  const res = { moved: [], kept: [] };
  let own = [];
  try { own = C.ownList(root).filter(c => c.action === 'ask'); } catch { return res; }
  if (!own.length) return res;
  for (const c of own) {
    const file = path.join(c.scope === 'team' ? dir(root) : meDir(), c.name + '.md');
    let taken = !NAME.test(c.name) || fs.existsSync(file) || C.BUILTIN.some(b => b.id === c.name);
    try { taken = taken || require('./skills').list(root).some(s => s.id === c.name); } catch { /* no skills */ }
    if (taken) { res.kept.push(c.name); continue; }
    const prompt = { name: c.name, description: c.description, body: c.body, gaps: [], args: c.args, shortcut: c.shortcut, source: '', scope: c.scope, file };
    const text = serialize(prompt);
    try {
      fs.mkdirSync(path.join(file, '..'), { recursive: true });
      fs.writeFileSync(file, text, 'utf-8');
      if (readOr(file) !== text) throw new Error('not written');
      fs.unlinkSync(c.file);
    } catch { res.kept.push(c.name); continue; }
    try { writePointers(root, { ...prompt, gaps: gapsWith(prompt.body, []) }); } catch { /* sync writes them later */ }
    renamePref(c.name, c.name, 'own');
    res.moved.push(c.name);
  }
  return res;
}

module.exports = { MARK, FOLDER_FILE, toFolder, TARGETS, NAME, dir, meDir, settingsFile, readSettings, gapsOf, gapsWith, parse, serialize, list, get, has, plan, save, remove, pointers, pointerText, sync, found, adopt, convert, fill, fromArgs, migrate, takenBy, shown, slug };
