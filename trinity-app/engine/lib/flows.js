'use strict';

/**
 * Task flows ("Abläufe") and the tasks that live in them.
 *
 * On disk a status is nothing more than the folder a task sits in:
 *
 *     <tasks>/<flow-id>/<n>-<step-slug>/<T-XXXX>/task.md
 *
 * The step number is part of the folder name, so a plain file browser already shows the order;
 * renaming or renumbering a step renames its folder. A task folder is named after the task's
 * permanent id: moving a task changes its path, never its id.
 *
 * Besides that, scan() understands
 *   <tasks>/<T-XXXX>/                  a task that belongs to no flow,
 *   <tasks>/<flow>/… without config    a flow that was switched off or deleted (still listed),
 *   <tasks>/planned|doing|done/…       the layout from before flows, shown as flow "legacy"
 *                                      until migrate() brings it in.
 *
 * Configuration: trinity-memory/project/workflow.json. A status only ever changes through
 * moveTask() (git mv + one commit) — that single path is what keeps every id unique.
 */

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { execFileSync } = require('node:child_process');
const paths = require('./paths').paths;
const kinds = require('./kinds.js');

// The pre-flow buckets and the column title each one is shown with; their order is the step number.
const LEGACY = {
  planned: 'Offen',
  doing: 'In Arbeit',
  done: 'Erledigt',
};
const LEGACY_BUCKETS = Object.keys(LEGACY);
const isLegacyBucket = name => LEGACY_BUCKETS.includes(name);
const ID_RE = /^T-[A-Z0-9]{4}$/;
// Characters an id is drawn from: digits and capitals minus the look-alikes 0, 1, I, L and O,
// because people read ids out loud and type them into chats.
const ID_CHARS = '23456789' + [...'ABCDEFGHIJKLMNOPQRSTUVWXYZ'].filter(c => !'ILO'.includes(c)).join('');
const BOARD_WIDTHS = new Set(['s', 'm', 'l']);
// Entries in a tasks folder that are never tasks ("archiv" belongs to lib/task-archive.js).
const NOT_TASKS = new Set(['taskboard.md', 'README.md', '.gitkeep', 'archiv']);
const HEAD_RE = /^---\r?\n([\s\S]*?)\r?\n---/;

const GERMAN_LETTERS = { ä: 'ae', ö: 'oe', ü: 'ue', ß: 'ss' };
/** Folder-safe id of a name: lower case ASCII words joined by dashes ("Größe A" → "groesse-a"). */
function toTaskSlug(s) {
  const ascii = String(s || '').toLowerCase().replace(/[äöüß]/g, ch => GERMAN_LETTERS[ch]);
  return ascii.replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'x';
}

const ensureDir = dir => fs.mkdirSync(dir, { recursive: true });
const writeText = (file, text) => fs.writeFileSync(file, text, 'utf8');
const eolOf = text => (text.includes('\r\n') ? '\r\n' : '\n');
const alreadyThere = (root, p) => new Error(`${relativeToRoot(root, p)} gibt es bereits.`);
const toPosix = p => p.split(path.sep).join('/');
const relativeToRoot = (root, p) => toPosix(path.relative(root, p));
const isInside = (parent, child) => { const r = path.relative(parent, child); return !!r && !r.startsWith('..') && !path.isAbsolute(r); };
const samePath = (a, b) => path.resolve(a) === path.resolve(b);

function tasksRootFolder(root) { return paths(root).tasksDir; }
/** Where tasks are read from: the tasks folder plus any extra folders set under Einstellungen › Aufgaben › Ordner. */
const taskBases = root => [tasksRootFolder(root), ...require('./puzzle-map').readDirs(root, 'tasks')];
/** The base folder a task directory lies below (moves stay inside it); the tasks folder if none. */
const baseOf = (root, dir) => taskBases(root).find(b => isInside(b, dir)) || tasksRootFolder(root);
const WORKFLOW_NAME = 'workflow.json';
const workflowConfigPath = root => path.join(paths(root).projectDir, WORKFLOW_NAME);
const stepFolderName = ({ n, name }) => `${n}-${toTaskSlug(name)}`;
const freshKey = () => crypto.randomBytes(4).toString('hex');
const oneLine = v => String(v).replace(/\r?\n/g, ' ');

/** Hooks configured by the user (Einstellungen › Hooks) — fire and forget, never break the action. */
function fireHook(root, event, vars) {
  try { require('./hooks').fire(root, event, vars); } catch { /* no hooks set up */ }
}

// ═══ the configuration ══════════════════════════════════════════════════════════════════════

/** Steps in their given order, renumbered from 1; every value checked. */
function cleanSteps(list, flowName) {
  const ordered = (Array.isArray(list) ? list : [])
    .map((step, pos) => ({ step, pos }))
    .sort((a, b) => ((Number(a.step.n) || 0) - (Number(b.step.n) || 0)) || (a.pos - b.pos));
  const steps = ordered.map(({ step }, i) => ({
    key: step.key || freshKey(),
    n: i + 1,
    name: String(step.name || '').trim() || `Schritt ${i + 1}`,
    what: String(step.what || ''),
    when: String(step.when || ''),
    row: step.row === 2 ? 2 : 1,
    w: BOARD_WIDTHS.has(step.w) ? step.w : 'm',
  }));
  if (steps.length === 0) throw new Error(`Der Ablauf „${flowName}“ braucht mindestens einen Schritt.`);
  const seenFolders = new Set();
  for (const step of steps) {
    const folder = toTaskSlug(step.name);
    if (seenFolders.has(folder)) throw new Error(`Im Ablauf „${flowName}“ gibt es zwei Schritte „${step.name}“.`);
    seenFolders.add(folder);
  }
  return steps;
}

function isReservedFlowName(name) {
  const id = toTaskSlug(name);
  return isLegacyBucket(id) || id === 'archiv' || ID_RE.test(name.toUpperCase());
}

/** A config in its canonical form: ids from names, steps numbered 1..n, at most one default. */
function normalizeWorkflowConfig(input) {
  const given = Array.isArray(input?.flows) ? input.flows : [];
  const taken = new Set();
  const flows = given.map(raw => {
    const name = (raw.name ? String(raw.name) : '').trim();
    if (!name) throw new Error('Jeder Ablauf braucht einen Namen.');
    if (isReservedFlowName(name)) throw new Error(`„${name}“ ist als Name für einen Ablauf reserviert.`);
    const id = toTaskSlug(name);
    if (taken.has(id)) throw new Error(`Zwei Abläufe heißen „${name}“.`);
    taken.add(id);
    const steps = cleanSteps(raw.steps, name);
    return { key: raw.key || freshKey(), id, name, on: raw.on !== false, default: !!raw.default, info: String(raw.info || ''), steps };
  });
  // Only the first flow marked as default keeps the mark. With none marked, pickFlow() falls back
  // to the first flow that is switched on.
  const firstDefault = flows.findIndex(f => f.default);
  flows.forEach((f, i) => { f.default = i === firstDefault; });
  return { version: 1, flows };
}

const emptyConfig = () => ({ version: 1, flows: [] });
function loadWorkflowConfig(projectRoot) {
  let raw;
  try { raw = fs.readFileSync(workflowConfigPath(projectRoot), 'utf8'); } catch (e) {
    if (e.code === 'ENOENT') return emptyConfig();
    throw e;
  }
  return normalizeWorkflowConfig(JSON.parse(raw));
}

/** A flow by its id or (case-insensitive) name. */
const flowByRef = (cfg, ref) => cfg.flows.find(f => f.id === toTaskSlug(ref) || f.name.toLowerCase() === String(ref).toLowerCase());

/** Where a new task goes: the flow asked for, otherwise the default, otherwise the first one switched on. */
function selectWorkflowFlow(cfg, wanted) {
  if (wanted) {
    const named = flowByRef(cfg, wanted);
    if (!named) throw new Error(`Keinen Ablauf „${wanted}“ gefunden.`);
    return named;
  }
  const active = cfg.flows.filter(f => f.on);
  return active.find(f => f.default) || active[0] || null;
}

/** A step by number ("4"), folder ("4-review") or name ("Review"). */
function lookupWorkflowStep(flow, stepRef) {
  const wanted = String(stepRef || '').trim();
  const asNumber = /^\d+$/.test(wanted) ? Number(wanted) : null;
  return flow.steps.find(s => s.n === asNumber || stepFolderName(s) === wanted || toTaskSlug(s.name) === toTaskSlug(wanted));
}

// ═══ reading tasks ══════════════════════════════════════════════════════════════════════════

// Characters that make YAML read a plain value differently: at the start, a trailing blank, or ": " / " #" inside.
const YAML_RISKY_START = /^[\s\-?:,[\]{}#&*!|>'"%@`]/;
const YAML_RISKY_INSIDE = /:(\s|$)|\s#/;
/**
 * A front-matter value as Trinity writes it: unquoted when any YAML reader gets the same text back,
 * otherwise JSON-quoted (valid YAML too). Found 2026-11-24: a title containing „: “ broke the whole head
 * for other YAML tools. "true"/"false" stay unquoted on purpose — check fields write them.
 */
function headValue(v) {
  const text = String(v ?? '').replace(/\r?\n/g, ' ');
  if (text === '') return '';
  const needsQuotes = YAML_RISKY_START.test(text) || /\s$/.test(text) || YAML_RISKY_INSIDE.test(text);
  return needsQuotes ? JSON.stringify(text) : text;
}

/** Reads a value back: "…" via JSON, '…' with YAML's doubled quote, anything else trimmed of stray quotes. */
function headRead(raw) {
  const text = String(raw || '').trim();
  const wrapped = q => text.length >= 2 && text.startsWith(q) && text.endsWith(q);
  if (wrapped('"')) {
    try { return JSON.parse(text); } catch { return text.slice(1, -1); }
  }
  if (wrapped("'")) return text.slice(1, -1).split("''").join("'");
  return text.replace(/^["']|["']$/g, '').trim();
}

/** key: value pairs from a file's front matter (quoted values unquoted, see headRead). */
function parseTaskHeader(source) {
  const values = {};
  const head = HEAD_RE.exec(source);
  if (!head) return values;
  for (const row of head[1].split(/\r?\n/)) {
    const pair = /^([A-Za-z][\w-]*):\s*(.*)$/.exec(row);
    if (pair) values[pair[1]] = headRead(pair[2]);
  }
  return values;
}

/**
 * Parsed task files kept in memory for big projects: a file is parsed again only when its mtime
 * or size changed. scan() still walks the folders every time, so a moved task is found at once.
 */
const parsedFiles = new Map();
const PARSED_LIMIT = 50000;
const EMPTY_TASK = () => ({ fm: {}, title: '' });

function loadTaskFromFile(taskFile) {
  const file = taskFile;
  let stat;
  try { stat = fs.statSync(file); } catch { parsedFiles.delete(file); return EMPTY_TASK(); }
  const known = parsedFiles.get(file);
  let parsed = known && known.mtime === stat.mtimeMs && known.size === stat.size ? known.parsed : null;
  if (!parsed) {
    let text;
    try { text = fs.readFileSync(file, 'utf8'); } catch { return EMPTY_TASK(); }
    const fields = parseTaskHeader(text);
    const heading = /^# (.+)$/m.exec(text);
    parsed = { fm: fields, title: fields.title || (heading ? heading[1].trim() : '') };
    if (parsedFiles.size >= PARSED_LIMIT) parsedFiles.clear();
    parsedFiles.set(file, { mtime: stat.mtimeMs, size: stat.size, parsed });
  }
  // copies, so a caller changing the result never changes the cache
  return { fm: { ...parsed.fm }, title: parsed.title };
}

/** A task folder's main file: task.md, then spec.md, then any .md; null when there is none. */
function taskMarkdownFile(dir) {
  const preferred = ['task.md', 'spec.md'].map(n => path.join(dir, n)).find(f => fs.existsSync(f));
  if (preferred) return preferred;
  try {
    const anyMd = fs.readdirSync(dir).find(n => n.endsWith('.md'));
    return anyMd ? path.join(dir, anyMd) : null;
  } catch { return null; }
}

const subdirs = dir => fs.readdirSync(dir, { withFileTypes: true }).filter(e => e.isDirectory());
const isTaskEntry = e => !NOT_TASKS.has(e.name) && !e.name.startsWith('.');

const NO_FLOW = { flow: '', flowName: '', flowOn: false, step: '', stepName: '', stepN: 0, legacy: false };
const legacyPlace = bucket => ({ flow: 'legacy', flowName: 'Bisher', flowOn: true, step: bucket, stepName: LEGACY[bucket], stepN: LEGACY_BUCKETS.indexOf(bucket) + 1, legacy: true });
function flowPlace(folder, flow, stepDir) {
  const step = flow ? flow.steps.find(s => stepFolderName(s) === stepDir) : null;
  const parts = /^(\d+)-(.+)$/.exec(stepDir);
  return {
    flow: folder,
    flowName: flow ? flow.name : folder,
    flowOn: !!(flow && flow.on),
    step: stepDir,
    stepName: step ? step.name : parts ? parts[2] : stepDir,
    stepN: step ? step.n : parts ? Number(parts[1]) : 0,
    legacy: false,
  };
}

/**
 * Every task below every task base:
 * { id, key, title, kind, fields, flow, flowName, flowOn, step, stepName, stepN, legacy, dir, file, rel }
 * Sorted: configured flows in their order, removed flows, tasks without a flow, the old layout.
 */
function scanAllTasks(root, config = loadWorkflowConfig(root)) {
  const configured = new Map(config.flows.map(f => [f.id, f]));
  const found = [];

  for (const base of taskBases(root)) {
    const record = (dir, file, place) => {
      const parsed = loadTaskFromFile(file);
      const { fm } = parsed;
      const fromFolder = path.basename(dir).toUpperCase();
      const id = fm.id && ID_RE.test(fm.id) ? fm.id : ID_RE.test(fromFolder) ? fromFolder : null;
      found.push({
        id,
        key: id || toPosix(path.relative(base, file)),
        title: parsed.title || path.basename(dir),
        kind: [fm.kind, fm.type].find(Boolean) || '',
        fields: fm,
        ...place,
        dir, file,
        rel: relativeToRoot(root, file),
      });
    };
    const recordFolder = (dir, place) => { const f = taskMarkdownFile(dir); if (f) record(dir, f, place); };

    let entries;
    try { entries = fs.readdirSync(base, { withFileTypes: true }); } catch { continue; }
    for (const entry of entries) {
      if (!isTaskEntry(entry) || !entry.isDirectory()) continue;
      const here = path.join(base, entry.name);

      if (ID_RE.test(entry.name.toUpperCase())) { recordFolder(here, NO_FLOW); continue; }

      if (isLegacyBucket(entry.name)) {
        // old layout: <bucket>/<id>/spec.md or a flat <bucket>/<date>_<id>.md
        const place = legacyPlace(entry.name);
        for (const item of fs.readdirSync(here, { withFileTypes: true })) {
          if (!isTaskEntry(item)) continue;
          const at = path.join(here, item.name);
          if (item.isDirectory()) recordFolder(at, place);
          else if (item.name.endsWith('.md')) record(at.slice(0, -3), at, place);
        }
        continue;
      }

      // a flow folder — configured, or left behind by a flow that was removed
      const flow = configured.get(entry.name);
      for (const stepDir of subdirs(here)) {
        const place = flowPlace(entry.name, flow, stepDir.name);
        for (const taskDir of subdirs(path.join(here, stepDir.name))) recordFolder(path.join(here, stepDir.name, taskDir.name), place);
      }
    }
  }

  const group = t => (t.legacy ? 3 : !t.flow ? 2 : configured.has(t.flow) ? 0 : 1);
  const position = t => config.flows.findIndex(f => f.id === t.flow);
  return found.sort((a, b) => group(a) - group(b)
    || position(a) - position(b)
    || a.flow.localeCompare(b.flow)
    || a.stepN - b.stepN
    || a.title.localeCompare(b.title));
}

/**
 * Tasks of a kind with a required field (`!` in TYPE.md) left empty: [{ task, kind, fields }]. task check
 * shows them as a warning only, so boards made before a field became required stay green
 * (2026-11-24: 22 decisions had no `frage`).
 */
function missingRequired(root, tasks = scanAllTasks(root)) {
  const all = kinds.loadAllTaskTypes(root);
  const byId = new Map(all.map(k => [k.id, k]));
  const kindOf = ref => byId.get(kinds.taskTypeSlug(ref)) || all.find(k => k.name.toLowerCase() === String(ref).toLowerCase());
  const report = [];
  for (const task of tasks) {
    const kind = task.kind ? kindOf(task.kind) : null;
    if (!kind) continue;
    const isBlank = f => String((task.fields || {})[f.id] ?? '').trim() === '';
    const blank = kind.fields.filter(f => f.required && isBlank(f)).map(f => f.id);
    if (blank.length > 0) report.push({ task, kind: kind.id, fields: blank });
  }
  return report;
}

/** Ids found in more than one place: [{ id, where: [rel, …] }]. Anything here means a move went wrong. */
function findDuplicateTaskIds(list) {
  const places = new Map();
  for (const t of list) {
    if (!t.id) continue;
    if (!places.has(t.id)) places.set(t.id, []);
    places.get(t.id).push(t.rel);
  }
  return [...places].filter(([, where]) => where.length > 1).map(([id, where]) => ({ id, where }));
}

/** A random id not used by any of these tasks. */
function generateTaskId(tasks) {
  const used = new Set();
  for (const t of tasks) if (t.id) used.add(t.id);
  let tries = 1000;
  while (tries-- > 0) {
    const candidate = 'T-' + [...crypto.randomBytes(4)].map(b => ID_CHARS[b % ID_CHARS.length]).join('');
    if (!used.has(candidate)) return candidate;
  }
  throw new Error('Es ließ sich keine freie Nummer finden.');
}

/** The one task with this id (any case) or key; an error with a sentence for none or several. */
function lookupTaskById(root, id, pool = scanAllTasks(root)) {
  const upper = String(id || '').toUpperCase();
  const matches = pool.filter(t => t.id === upper || t.key === id);
  if (matches.length === 0) throw new Error(`Keine Aufgabe ${id} gefunden.`);
  if (matches.length > 1) throw new Error(`${id} gibt es mehrfach: ${matches.map(t => t.rel).join(', ')}`);
  return matches[0];
}

// ═══ git ════════════════════════════════════════════════════════════════════════════════════

function execGitCommand(cwd, args) {
  // windowsHide: hook.js calls this from detached processes; without it each git call flashes a console window
  return execFileSync('git', args, { cwd, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true }).toString();
}
const gitLines = (root, args) => execGitCommand(root, args).split(/\r?\n/).map(s => s.trim()).filter(Boolean);

function isGitRepository(root) {
  let inside = false;
  try { inside = execGitCommand(root, ['rev-parse', '--is-inside-work-tree']).trim() === 'true'; } catch { /* no repository here */ }
  return inside;
}
function isTrackedByGit(root, p) {
  try { return execGitCommand(root, ['ls-files', '--', p]).trim() !== ''; } catch { return false; }
}

/** Move a folder; with git mv when git knows it, so its history follows. */
function gitMoveFolder(root, source, target) {
  ensureDir(path.dirname(target));
  const src = relativeToRoot(root, source);
  if (isGitRepository(root) && isTrackedByGit(root, src)) execGitCommand(root, ['mv', src, relativeToRoot(root, target)]);
  else fs.renameSync(source, target);
}

/** Paths (relative to root) that .gitignore excludes — asked in batches, a sprint can touch dozens of tasks. */
function ignoredPaths(root, list) {
  const ignored = new Set();
  const BATCH = 200;
  for (let at = 0; at < list.length; at += BATCH) {
    let out;
    // exit code 1 just means "none of these is ignored"
    try { out = execGitCommand(root, ['check-ignore', '--', ...list.slice(at, at + BATCH)]); } catch (e) { out = String(e.stdout || ''); }
    for (const line of out.split(/\r?\n/)) if (line.trim()) ignored.add(line.trim());
  }
  return ignored;
}

/**
 * Commit exactly these paths — never work someone else already staged — and push when asked.
 * Returns { committed, pushed, error } (error 'staged' or 'push'; detail with push).
 */
function commitChangedFiles(root, list, message, push, kind = null, opts = {}) {
  const result = { committed: false, pushed: false, error: null };
  if (!isGitRepository(root)) return result;
  // the taskboard (lib/taskboard.js) is part of any commit that touches task folders, even when the
  // caller (bestand, wirkung, platform-work …) lists only its own paths
  list = withBoard(root, list);

  // Git sichtbar (lib/git-view.js): kinds of commits the person wants to make themselves are held
  // back, and a message the person sent along with the request wins over Trinity's.
  const view = require('./git-view');
  const ctx = view.context.getStore() || {};
  if (!opts.force) {
    const commitKind = kind || ctx.kind;
    if (commitKind && !view.allowed(root, commitKind)) return { ...result, ...view.hold(root, commitKind, message, list) };
    if (ctx.message) message = ctx.message;
  }

  // git reports staged names from the repository top; the project may be a subfolder of it
  let prefix = '';
  try { prefix = execGitCommand(root, ['rev-parse', '--show-prefix']).trim(); } catch { /* project is the top */ }
  const ours = list.map(p => relativeToRoot(root, p));
  const fromTop = ours.map(p => path.posix.normalize(prefix + p));   // "../x" above the project becomes "x"
  const ownsStaged = name => fromTop.some(p => name === p || name.startsWith(p + '/'));
  if (gitLines(root, ['diff', '--cached', '--name-only']).some(name => !ownsStaged(name))) return { ...result, error: 'staged' };

  // Existing files are added (ignored ones left out); paths that are gone are added one by one so
  // their removal is staged — a git mv already staged the old side.
  const ignored = ignoredPaths(root, ours);
  const existing = ours.filter(p => !ignored.has(p) && fs.existsSync(path.join(root, p)));
  if (existing.length) execGitCommand(root, ['add', '-A', '--', ...existing]);
  for (const p of ours) {
    if (existing.includes(p)) continue;
    try { execGitCommand(root, ['add', '-A', '--', p]); } catch { /* git never knew it */ }
  }
  if (!execGitCommand(root, ['diff', '--cached', '--name-only']).trim()) return result;

  // Trinity's message in the project's own style (rule commits, e.g. „chore(trinity): …“)
  execGitCommand(root, ['commit', '--quiet', '-m', require('./puzzle-rules').ownCommit(root, message)]);
  result.committed = true;
  if (!push) return result;
  try {
    execGitCommand(root, ['push', '-q']);
    result.pushed = true;
  } catch (e) {
    // keep only git's last line: that is the reason
    Object.assign(result, { error: 'push', detail: String(e.stderr || e.message).trim().split('\n').slice(-1)[0] });
  }
  return result;
}

/**
 * Every save in the workbench ends here: the registries are refreshed (lib/registry.js) and, with
 * commit, go into the same commit as the saved files.
 */
function saved(root, commit, list, message, push = false, { registry = true } = {}) {
  let registryFiles = [];
  // registry: false is for bulk writes (an import) that refresh the registries once when they are done
  if (registry) {
    try { registryFiles = require('./registry').refresh(root, list); } catch { /* the save counts anyway */ }
  }
  // archiving, restoring or deleting a task changes the taskboard as well
  const boardFiles = touchesTasks(root, list) ? board(root) : [];
  if (!commit) return {};
  return commitChangedFiles(root, [...list, ...registryFiles, ...boardFiles], message, push);
}

/** True when any of the paths is a tasks base or lies inside one. */
function touchesTasks(root, list) {
  const bases = taskBases(root);
  const within = (base, p) => { const r = path.relative(base, path.resolve(root, p)); return !r.startsWith('..') && !path.isAbsolute(r); };
  return list.some(p => bases.some(base => within(base, p)));
}

/** list plus taskboard.md, if the board file exists, the list touches tasks and does not name it yet. */
function withBoard(root, list) {
  let boardFile;
  try { boardFile = require('./taskboard').file(root); } catch { return list; }
  const named = list.some(p => path.resolve(root, p) === boardFile);
  if (named || !fs.existsSync(boardFile) || !touchesTasks(root, list)) return list;
  return list.concat(boardFile);
}

/** Rewrite taskboard.md (lib/taskboard.js); [its path] when the text changed, so it joins the commit. */
function board(root) {
  try {
    const written = require('./taskboard').write(root);
    return written ? [written] : [];
  } catch { return []; }
}

// ═══ creating, moving and editing tasks ═════════════════════════════════════════════════════

/** Local time as YYYY-MM-DDTHH:MM. */
function timestamp(d = new Date()) {
  const two = n => String(n).padStart(2, '0');
  const date = [d.getFullYear(), two(d.getMonth() + 1), two(d.getDate())].join('-');
  return `${date}T${two(d.getHours())}:${two(d.getMinutes())}`;
}

/**
 * Where a new task would be created: { id, dir, flow, step, kind, hier, values }. Throws a readable
 * error when it cannot be created; createTask() relies on exactly this check.
 * at: the starting step — 'first' (default), 'doing' (the second), 'last', or a step number/name
 * (used by imports that carry a status, lib/board-import.js). set: values for the kind's fields.
 */
function planTask(root, { title, flow: flowRef, kind = '', parent, iteration, links, at = 'first', set = {} } = {}) {
  if (!String(title || '').trim()) throw new Error('Ohne Titel lässt sich keine Aufgabe anlegen.');
  const cfg = loadWorkflowConfig(root), tasks = scanAllTasks(root, cfg);
  const id = generateTaskId([...tasks, ...require('./task-archive').ids(root)]);
  // a known kind brings flow, fields and sections; an unknown one stays a plain label
  const known = kinds.lookupTaskType(root, kind);

  // parent, sprint and links (lib/hierarchy.js) are checked just as on an existing task
  const H = require('./hierarchy');
  const hier = {};
  for (const [field, value] of Object.entries({ parent, iteration, links })) {
    if (value != null && String(value).trim()) hier[field] = H.toValue(field, value);
  }
  const problem = H.problems(root, { id: null, kind: known ? known.id : kind }, hier, tasks)[0];
  if (problem) throw new Error(H.message(root, problem));
  // field values handed in at once (task new --set, batch imports) must fit the kind's field types
  const checked = fieldValues(root, known || kinds.STANDARD, set);
  if (checked.problems.length) throw new Error(fieldMessage(root, checked.problems[0]));

  const flowOfKind = !flowRef && known && known.flow ? cfg.flows.find(f => f.on && f.id === known.flow) : null;
  const flow = flowOfKind || selectWorkflowFlow(cfg, flowRef);
  let step = null;
  if (flow) {
    step = stepAt(flow, at);
    if (!step) throw new Error(`Der Ablauf „${flow.name}“ hat keinen Schritt „${at}“. Vorhanden: ${flow.steps.map(stepFolderName).join(', ')}`);
  }
  const dir = flow ? path.join(tasksRootFolder(root), flow.id, stepFolderName(step), id) : path.join(tasksRootFolder(root), id);
  return { id, dir, flow, step, kind: known, hier, values: checked.values };
}

/**
 * Checks values for a kind's own fields (parent/iteration/links are skipped, hierarchy handles them).
 * → { values: converted, problems: [{ field, code, values? }] }
 */
function fieldValues(root, kind, given) {
  const H = require('./hierarchy');
  const out = { values: {}, problems: [] };
  for (const [name, raw] of Object.entries(given || {})) {
    if (H.FIELDS.includes(name)) continue;
    const field = kind.fields.find(f => f.id === name);
    if (!field) { out.problems.push({ field: name, code: 'unknown' }); continue; }
    const code = kinds.valueProblem(field, raw);
    if (code) out.problems.push({ field: name, code, values: field.values });
    out.values[name] = kinds.toValue(field, raw);
  }
  return out;
}

/** A field problem as a sentence in the work language — the same wording task set uses. */
function fieldMessage(root, problem) {
  const t = require('./i18n').forProject(root);
  if (problem.code === 'unknown') return t('pzai.t.nofield', { field: problem.field });
  const allowed = (problem.values || []).join(' | ');
  return t('pzai.t.badvalue', { field: problem.field, type: t('ftype.' + problem.code), values: allowed });
}

/** A step by position — 'first', 'doing' (second, or the only one), 'last' — else via findStep(). */
function stepAt(flow, at = 'first') {
  const { steps } = flow;
  switch (at || 'first') {
    case 'first': return steps[0];
    case 'doing': return steps[Math.min(1, steps.length - 1)];
    case 'last': return steps[steps.length - 1];
    default: return lookupWorkflowStep(flow, at) || null;
  }
}

/**
 * A new task in its starting step (or loose in tasks/ without a flow); commit: "task: new <id>".
 * set: kind field values, checked; fields: extra head lines taken as they are (an import's source:).
 * board: false leaves taskboard.md to the caller (batches write it once at the end).
 */
function addNewTask(root, { title, flow: flowRef, kind = '', body = '', parent, iteration, links, at, set = {}, fields = {}, commit = false, push = false, board: updateBoard = true } = {}) {
  const plan = planTask(root, { title, flow: flowRef, kind, parent, iteration, links, at, set });
  const heading = String(title).trim();
  const skeleton = plan.kind ? kinds.taskTypeTemplate(plan.kind, { t: require('./i18n').forProject(root) }) : null;

  const head = { id: plan.id, title: headValue(heading) };
  if (plan.flow) head.status = headValue(plan.step.name);
  if (kind) head.kind = plan.kind ? plan.kind.id : kind;
  head.created = timestamp();
  Object.assign(head, plan.hier);
  const headLines = Object.entries(head).map(([k, v]) => `${k}: ${v}`);
  const hasLine = name => headLines.some(l => l.startsWith(name + ':'));
  if (skeleton) for (const field of skeleton.fields) headLines.push(`${field}: ${headValue(plan.values[field] ?? '')}`);
  for (const [name, v] of Object.entries(plan.values)) if (!hasLine(name)) headLines.push(`${name}: ${headValue(v)}`);
  // caller's extra lines: valid names only, never replacing a line written above
  for (const [name, v] of Object.entries(fields || {})) {
    if (/^[A-Za-z][\w-]*$/.test(name) && !hasLine(name)) headLines.push(`${name}: ${headValue(v)}`);
  }

  const content = ['---', ...headLines, '---', '', `# ${heading}`, '', body || (skeleton ? skeleton.body : '')].join('\n');
  ensureDir(plan.dir);
  writeText(path.join(plan.dir, 'task.md'), content.replace(/\n*$/, '\n'));

  const boardFiles = updateBoard ? board(root) : [];
  const committed = commit ? commitChangedFiles(root, [plan.dir, ...boardFiles], `task: new ${plan.id}`, push, 'board') : {};
  const task = lookupTaskById(root, plan.id);
  fireHook(root, 'task-created', { aufgabe: plan.id, titel: heading, status: task.stepName || '' });
  return { ...task, ...committed };
}

/**
 * Mirror the step into the task's own text ("status: In Arbeit" in the front matter) so a reader
 * sees it without knowing the folders. The folder decides; this line only follows. True if written.
 */
function writeStatus(file, stepName) {
  let text;
  try { text = fs.readFileSync(file, 'utf8'); } catch { return false; }
  const eol = eolOf(text);
  const statusLine = `status: ${headValue(stepName)}`;
  const head = HEAD_RE.exec(text);
  let next;
  if (head) {
    const rows = head[1].split(/\r?\n/);
    const existing = rows.findIndex(r => r.startsWith('status:'));
    if (existing >= 0) rows[existing] = statusLine;
    else {
      const titleAt = rows.findIndex(r => r.startsWith('title:'));
      rows.splice(titleAt >= 0 ? titleAt + 1 : rows.length, 0, statusLine);
    }
    next = `---${eol}${rows.join(eol)}${eol}---` + text.slice(head[0].length);
  } else {
    next = `---${eol}${statusLine}${eol}---${eol}${text}`;
  }
  if (next === text) return false;
  writeText(file, next);
  return true;
}

/**
 * Where moving a task would take it: { task, flow, step, to }. ref is a step of the task's own flow
 * or "<flow>/<step>". Throws a readable error when the move is not possible; moveTask() uses this.
 */
function planMove(root, id, ref) {
  const cfg = loadWorkflowConfig(root), tasks = scanAllTasks(root, cfg);
  const doubled = findDuplicateTaskIds(tasks);
  if (doubled.length) throw new Error(`Nummern doppelt vorhanden, bitte zuerst bereinigen: ${doubled.map(d => d.id).join(', ')}`);
  const task = lookupTaskById(root, id, tasks), hasId = !!task.id;
  if (!hasId) {
    throw new Error(`${id} hat noch keine Nummer, weil sie in der alten Form vorliegt. Zuerst übernehmen (task migrate), dann verschieben.`);
  }

  const [flowRef, stepRef] = String(ref).includes('/') ? String(ref).split('/') : [task.flow, ref];
  const flow = flowByRef(cfg, flowRef);
  if (!flow) {
    throw new Error(task.flow
      ? `Der Ablauf „${task.flowName}“ ist nicht mehr eingerichtet. Gib einen Ablauf mit an: <ablauf>/<schritt>.`
      : 'Diese Aufgabe hat keinen Ablauf. Gib einen mit an: <ablauf>/<schritt>.');
  }
  const target = lookupWorkflowStep(flow, stepRef);
  if (!target) {
    const known = flow.steps.map(stepFolderName).join(', ');
    throw new Error(`Im Ablauf „${flow.name}“ gibt es keinen Schritt „${stepRef}“. Vorhanden: ${known}`);
  }

  const to = path.join(baseOf(root, task.dir), flow.id, stepFolderName(target), task.id);
  if (!samePath(to, task.dir) && fs.existsSync(to)) throw alreadyThere(root, to);
  return { task, flow, step: target, to };
}

/**
 * Move a task into another step: git mv, status line, one commit "task: <step-slug> <id>".
 * queue: a person moved it (workbench), so a job the step starts waits for the next session
 * (lib/jobs.js); when the AI moved it, the job is only returned.
 */
function moveTaskToStep(root, id, ref, { commit = true, push = false, queue = false } = {}) {
  const { task, step, to } = planMove(root, id, ref);
  if (samePath(to, task.dir)) return { ...task, moved: false };
  const from = task.dir;
  gitMoveFolder(root, from, to);
  writeStatus(path.join(to, path.relative(from, task.file)), step.name);

  // a job the new step starts — kept on this machine, or carried in the task folder with the commit
  let job = null;
  try {
    const jobs = require('./jobs');
    job = jobs.forMove(root, task, step);
    jobs.carry(root, to, job, { byAi: !queue });
    if (queue && job && job.fuer === 'hier') jobs.queue(root, job);
  } catch { /* the move is done either way */ }

  const boardFiles = board(root);
  const committed = commit ? commitChangedFiles(root, [from, to, ...boardFiles], `task: ${toTaskSlug(step.name)} ${task.id}`, push, 'board') : {};
  fireHook(root, 'task-moved', { aufgabe: task.id, titel: task.title || '', status: step.name });
  const after = { ...lookupTaskById(root, task.id), moved: true, from: relativeToRoot(root, from), ...committed };
  if (job) after.auftrag = job;
  return after;
}

/** Set, replace or (for an empty hierarchy value) drop one "name: value" line in a front matter body. */
function putHeadLine(head, name, value, dropWhenEmpty) {
  const safe = name.replace(/[^\w-]/g, '');
  if (!value && dropWhenEmpty) return head.replace(new RegExp(`(\\r?\\n)?^${name}:.*$`, 'm'), '');
  const line = `${name}: ${headValue(value)}`;
  const existing = new RegExp(`^${safe}:.*$`, 'm');
  return existing.test(head) ? head.replace(existing, () => line) : `${head}\n${line}`;
}

/**
 * What setting fields on a task would write, without writing: { task, file, text, values, problems }.
 * Only fields of the task's kind plus parent/iteration/links; each value converted to its type.
 * kind=<id> switches the task to another kind (empty: Standard): the new kind's fields and sections
 * are added, nothing the task already has is removed, and the other values are checked against it.
 * problems: [{ field, code, values? }] — unknown field or kind, value of the wrong type, hierarchy issue.
 */
function planFields(root, id, given) {
  const tasks = scanAllTasks(root), task = lookupTaskById(root, id, tasks);
  let kind = kinds.lookupTaskType(root, task.kind) || kinds.STANDARD;
  const H = require('./hierarchy');
  let entries = Object.entries(given || {});
  const values = {};
  const problems = [];

  // 2026-11-24: 22 tasks had to become „entscheidung“ and task set only answered „unknown field“
  let newKind = null;
  const kindEntry = entries.find(([name]) => name === 'kind');
  if (kindEntry) {
    const wanted = String(kindEntry[1] || '').trim();
    newKind = wanted ? kinds.lookupTaskType(root, wanted) : kinds.STANDARD;
    if (newKind) {
      kind = newKind;
      values.kind = newKind.builtin ? '' : newKind.id;
    } else {
      problems.push({ field: 'kind', code: 'kind-unknown', id: wanted, known: kinds.loadAllTaskTypes(root).map(k => k.id) });
    }
    entries = entries.filter(([name]) => name !== 'kind');
  }

  const hierEntries = entries.filter(([name]) => H.FIELDS.includes(name));
  for (const [name, raw] of hierEntries) values[name] = H.toValue(name, raw);
  problems.push(...H.problems(root, newKind ? { ...task, kind: kind.id } : task, Object.fromEntries(hierEntries), tasks));

  const own = fieldValues(root, kind, Object.fromEntries(entries));
  Object.assign(values, own.values);
  problems.push(...own.problems);

  let text = fs.readFileSync(task.file, 'utf8');
  if (newKind && (newKind.builtin ? '' : newKind.id) !== (task.kind || '')) {
    // fields of the new kind not in the head yet come as empty lines; its missing sections go at the end
    const currentHead = (HEAD_RE.exec(text) || [])[1] || '';
    const inHead = f => new RegExp(`^${f.id.replace(/[^\w-]/g, '')}:`, 'm').test(currentHead);
    for (const f of newKind.fields) if (!(f.id in values) && !inHead(f)) values[f.id] = '';
    const sections = kinds.missingParts(newKind, text.replace(/^---\r?\n[\s\S]*?\r?\n---/, ''), { t: require('./i18n').forProject(root) });
    if (sections) text = text.replace(/\s*$/, '\n\n') + sections;
  } else if (newKind) {
    delete values.kind;   // already that kind
  }

  const head = HEAD_RE.exec(text);
  if (head && Object.keys(values).length) {
    let body = head[1];
    // an emptied parent/iteration/links (or kind) loses its line; a kind's own field keeps an empty one
    const drops = name => H.FIELDS.includes(name) || name === 'kind';
    for (const [name, value] of Object.entries(values)) body = putHeadLine(body, name, value, drops(name));
    text = text.replace(head[1], () => body);
  }
  return { task, file: task.file, text, values, problems };
}

/**
 * Give a task a new title: the `title:` head line (quoted if needed) and the first "# heading" when
 * it still showed the old title. One commit "task: rename <id>"; the taskboard is updated too.
 */
function renameTask(root, id, title, { commit = true, push = false } = {}) {
  const wanted = oneLine(title || '').trim();
  if (!wanted) throw new Error('Ein leerer Titel geht nicht – jede Aufgabe braucht einen.');
  const task = lookupTaskById(root, id);
  const original = fs.readFileSync(task.file, 'utf8');
  const eol = eolOf(original);
  const titleLine = `title: ${headValue(wanted)}`;
  const head = HEAD_RE.exec(original);
  let text;
  if (head) {
    const rows = head[1].split(/\r?\n/);
    const titleAt = rows.findIndex(r => r.startsWith('title:'));
    if (titleAt >= 0) rows[titleAt] = titleLine;
    else rows.splice(rows.findIndex(r => r.startsWith('id:')) + 1, 0, titleLine);
    text = original.replace(head[0], () => ['---', ...rows, '---'].join(eol));
  } else {
    text = ['---', titleLine, '---', '', ''].join(eol) + original;
  }
  // a heading of its own stays; one that repeated the old title follows
  text = text.replace(/^# (.+)$/m, (whole, shown) => (shown.trim() === task.title.trim() ? `# ${wanted}` : whole));
  if (wanted === task.title) return { ...task, changed: false };
  writeText(task.file, text);
  const boardFiles = board(root);
  const committed = commit ? commitChangedFiles(root, [task.file, ...boardFiles], `task: rename ${task.id}`, push, 'board') : {};
  return { ...lookupTaskById(root, task.id), changed: true, before: task.title, ...committed };
}

/** The local git user.name — who "ich" is in the task filter. */
function me(root) {
  try { return execGitCommand(root, ['config', 'user.name']).trim(); } catch { return ''; }
}

/** Candidates for a person field: authors of the last 500 commits, sorted. */
function people(root) {
  try {
    return [...new Set(gitLines(root, ['log', '-n', '500', '--format=%an']))].sort((a, b) => a.localeCompare(b));
  } catch { return []; }
}

/** Write fields on a task (workbench and AI alike), one commit. A bad hierarchy value is refused. */
function setTaskFields(root, id, given, { commit = true, push = false } = {}) {
  const plan = planFields(root, id, given);
  const H = require('./hierarchy');
  const blocking = plan.problems.find(p => H.FIELDS.includes(p.field) || p.code === 'kind-unknown');
  if (blocking) throw new Error(H.message(root, blocking));
  const names = Object.keys(plan.values);
  if (!names.length) return { ...plan, changed: false };
  writeText(plan.file, plan.text);
  // a new kind shows on the board, so the board follows; the message then names the kind only
  const kindChanged = 'kind' in plan.values;
  const boardFiles = kindChanged ? board(root) : [];
  const what = kindChanged ? `kind=${plan.values.kind || 'standard'}` : names.join(', ');
  const committed = commit ? commitChangedFiles(root, [plan.file, ...boardFiles], `task: ${what} ${plan.task.id}`, push, 'board') : {};
  return { ...plan, changed: true, ...committed };
}

// ═══ saving the configuration ═══════════════════════════════════════════════════════════════

/**
 * What saving a new config would do: { before, cfg, renames: [[from, to], …] }. Flows and steps are
 * matched to their previous version by their stable key; a changed id, name or number means the
 * step folder has to move. saveWorkflow() relies on this plan.
 */
function planWorkflow(root, next) {
  const before = loadWorkflowConfig(root), cfg = normalizeWorkflowConfig(next), base = tasksRootFolder(root);
  const renames = [];
  for (const flow of cfg.flows) {
    const previous = before.flows.find(f => f.key === flow.key);
    if (!previous) continue;
    for (const step of flow.steps) {
      const prevStep = previous.steps.find(s => s.key === step.key);
      if (!prevStep) continue;
      const from = path.join(base, previous.id, stepFolderName(prevStep));
      const to = path.join(base, flow.id, stepFolderName(step));
      if (!samePath(from, to) && fs.existsSync(from)) renames.push([from, to]);
    }
  }
  return { before, cfg, renames };
}

/** Delete a folder tree that contains only folders and .gitkeep files. True when it is gone. */
function deleteEmptyFolders(folder) {
  if (!fs.existsSync(folder)) return true;
  const keep = fs.readdirSync(folder, { withFileTypes: true }).filter(e => (e.isDirectory() ? !deleteEmptyFolders(path.join(folder, e.name)) : e.name !== '.gitkeep'));
  if (keep.length) return false;
  fs.rmSync(folder, { force: true, recursive: true });
  return true;
}

/**
 * Store a new config. Step folders follow renamed flows and renamed or renumbered steps; every
 * flow that is on gets a folder (with .gitkeep) per step. Removed flows and steps keep their
 * folders, so no task is ever deleted. The AI instructions and the taskboard are renewed in the same go.
 * instructions: false keeps CLAUDE.md & co. untouched (init-project runs before the rulebook exists; a
 * CLAUDE.md holding only Trinity's part would stop the setup from rendering its template).
 * also: further paths for the same commit (initFlows: the empty old folders it removed).
 */
function storeWorkflowConfig(root, next, { commit = false, push = false, message = '', instructions = true, also = [] } = {}) {
  const commitMessage = message || 'trinity: ' + require('./i18n').commitMsg(root, 'flows');
  const { before, cfg, renames } = planWorkflow(root, next);
  const base = tasksRootFolder(root), touched = [workflowConfigPath(root)];

  // two passes through parking names, so two steps that swap numbers never collide
  const parked = renames.map(([from], i) => path.join(path.dirname(from), `.flow-rename-${i}`));
  renames.forEach(([from], i) => gitMoveFolder(root, from, parked[i]));
  renames.forEach(([from, to], i) => {
    if (fs.existsSync(to)) throw alreadyThere(root, to);
    gitMoveFolder(root, parked[i], to);
    touched.push(path.dirname(from), to);
  });

  // a flow that got a new id leaves its old folder behind — removed when nothing is in it
  for (const flow of cfg.flows) {
    const previous = before.flows.find(f => f.key === flow.key);
    if (!previous || previous.id === flow.id) continue;
    const oldDir = path.join(base, previous.id);
    try { deleteEmptyFolders(oldDir); } catch { /* left as it is */ }
    touched.push(oldDir);
  }

  for (const flow of cfg.flows) {
    if (!flow.on) continue;
    for (const step of flow.steps) {
      const dir = path.join(base, flow.id, stepFolderName(step));
      ensureDir(dir);
      const marker = path.join(dir, '.gitkeep');
      if (!fs.existsSync(marker)) fs.writeFileSync(marker, '');
      touched.push(dir);
    }
  }

  ensureDir(path.dirname(workflowConfigPath(root)));
  writeText(workflowConfigPath(root), `${JSON.stringify(cfg, null, 2)}\n`);
  if (instructions) touched.push(...updateInstructionFiles(root, cfg));
  touched.push(...board(root), ...also);
  const committed = commit ? commitChangedFiles(root, touched, commitMessage, push) : {};
  return { config: cfg, renamed: renames.map(pair => pair.map(p => relativeToRoot(root, p))), ...committed };
}

/**
 * The pre-flow planned/ doing/ done/ folders, removed when no task is left in them (the setup created
 * them empty until 2026-11-24), so nothing hints at the old layout. Only once a flow exists, unless
 * force; git still has whatever they held. → the removed folders
 */
function removeEmptyLegacy(root, { force = false } = {}) {
  if (!force && loadWorkflowConfig(root).flows.length === 0) return [];
  return LEGACY_BUCKETS.map(b => path.join(tasksRootFolder(root), b)).filter(d => fs.existsSync(d) && deleteEmptyFolders(d));
}

/**
 * `task commit`: one commit of the board's own files only — task folders, workflow.json,
 * iterations.json, taskboard.md — never other work (commitPaths refuses while foreign files are staged).
 * → { files: changed paths, committed, error }
 */
function commitBoard(root, { message = '', push = false } = {}) {
  const projectDir = require('./paths').paths(root).projectDir;
  const scope = [...taskBases(root), workflowConfigPath(root), path.join(projectDir, 'iterations.json'), require('./taskboard').file(root)];
  let files = [];
  try {
    const status = execGitCommand(root, ['status', '--porcelain', '--untracked-files=all', '--', ...scope.map(p => relativeToRoot(root, p))]);
    files = status.split(/\r?\n/).filter(Boolean).map(line => line.slice(3));
  } catch { /* not a repository */ }
  if (files.length === 0) return { files, committed: false, error: null };
  const ids = [...new Set(files.map(f => (/T-[0-9A-Z]{4}/.exec(f) || [])[0]).filter(Boolean))];
  const named = ids.length > 6 ? `${ids.slice(0, 6).join(', ')} (+${ids.length - 6})` : ids.join(', ');
  return { files, ...commitChangedFiles(root, scope, message || `task: ${named || 'board'}`, push) };
}

// ═══ the section the AI reads ═══════════════════════════════════════════════════════════════

// the markers around the section; their exact text is what finds the section in existing files
const BEGIN = '<!-- trinity:workflow · von Trinity gepflegt, bitte nicht von Hand ändern -->';
const END = '<!-- trinity:workflow:ende -->';
// markers older versions wrote; still found, and swapped for the current ones on the next write
const LEGACY_MARKERS = [[
  ['<!--', 'trinity:workflow', '(verwaltet', 'von', 'Trinity,', 'nicht', 'von', 'Hand', 'ändern)', '-->'].join(' '),
  ['<!--', '/trinity:workflow', '-->'].join(' '),
]];
function findSection(current) {
  for (const [open, close] of [[BEGIN, END], ...LEGACY_MARKERS]) {
    const start = current.indexOf(open);
    const stop = start >= 0 ? current.indexOf(close, start) : -1;
    if (start >= 0 && stop >= 0) return { start, end: stop + close.length };
  }
  return null;
}

function flowSection(t, flow, isDefault, tasksRel) {
  const out = [t('wfai.flow', { name: flow.name, std: isDefault ? t('wfai.std') : '', path: `${tasksRel}/${flow.id}/` }), ''];
  for (const step of flow.steps) {
    const notes = [];
    if (step.what && step.what.trim()) notes.push(step.what.trim());
    if (step.when) notes.push(t('wfai.in', { when: step.when.trim() }));
    out.push(`${step.n}. **${step.name}** (\`${stepFolderName(step)}/\`)` + (notes.length ? ': ' + notes.join(' ') : ''));
  }
  if (flow.info.trim()) out.push('', t('wfai.info', { info: flow.info.trim() }));
  out.push('');
  return out;
}

function kindLine(t, quote, cfg, kind) {
  const flow = cfg.flows.find(f => f.on && f.id === kind.flow);
  const required = kind.fields.filter(f => f.required).map(f => f.id);
  // typed fields: how their value has to be written into the front matter
  const typed = kind.fields.filter(f => f.type).map(f => {
    const choices = f.values && f.values.length ? ': ' + f.values.join(' | ') : '';
    return `${f.id} (${t('ftype.' + f.type)}${choices})`;
  });
  const sections = kind.parts.map(p => kinds.partDisplayTitle(p) + (kind.about && kind.about[p] ? ` (${kind.about[p]})` : ''));
  const notes = [
    kind.when,
    flow && t('wfai.kind.flow', { name: quote(flow.name) }),
    required.length && t('wfai.kind.req', { list: required.join(', ') }),
    typed.length && t('wfai.kind.typed', { list: typed.join(', ') }),
    sections.length && t('wfai.kind.parts', { list: sections.join(', ') }),
  ].filter(Boolean);
  return `- **${kind.name}** (\`${kind.id}\`): ${notes.join(' ')}`;
}

/** The managed section for CLAUDE.md and the other instruction files; '' when no flow exists. */
function buildWorkflowInstructions(root, cfg = loadWorkflowConfig(root), kindList = kinds.loadAllTaskTypes(root)) {
  if (cfg.flows.length === 0) return '';
  // written in the project's work language (lib/languages.js) — the AI reads it
  const t = require('./i18n').forProject(root);
  const quote = name => t('wfai.quote', { name });
  const tasksPath = relativeToRoot(root, tasksRootFolder(root));
  const fallback = selectWorkflowFlow(cfg);
  const which = fallback ? t('wfai.which.def', { name: fallback.name }) : t('wfai.which.ask');

  const out = [t('wfai.title'), '', t('wfai.legacy'), '', t('wfai.layout', { tasks: tasksPath }), '',
    t('wfai.cmds'), t('wfai.new'), t('wfai.move'), t('wfai.find'), '', t('wfai.which', { pick: which }), ''];
  for (const flow of cfg.flows) if (flow.on) out.push(...flowSection(t, flow, !!fallback && fallback.id === flow.id, tasksPath));

  const switchedOff = cfg.flows.filter(f => !f.on);
  if (switchedOff.length) out.push(t('wfai.off', { names: switchedOff.map(f => quote(f.name)).join(', ') }), '');

  const ownKinds = kindList.filter(k => !k.builtin);
  if (ownKinds.length) {
    out.push(t('wfai.kinds'), '', t('wfai.kinds.pick', { dir: relativeToRoot(root, kinds.taskTypesFolder(root)) }), '');
    for (const kind of ownKinds) out.push(kindLine(t, quote, cfg, kind));
    out.push('');
  }
  // the sections of a kind are its phases (lib/phases.js)
  out.push(t('wfai.phases'), '');
  for (const part of ['what', 'mode', 'done', 'set']) out.push('- ' + t('wfai.phases.' + part));
  out.push('');
  return out.join('\n').trimEnd();
}

/**
 * The instruction files that carry Trinity's sections — one per AI system switched on under
 * Einstellungen › Agent-Dateien plus the extra files listed there (lib/agent-files.js).
 */
function listAgentInstructionFiles(projectRoot) {
  return require('./agent-files').instructionFiles(projectRoot);
}

/** The new full text of one instruction file, or null when it stays as it is / is not created. */
function withSection(file, current, section) {
  const eol = eolOf(current);
  const block = section ? [BEGIN, section, END].join('\n').split('\n').join(eol) : '';
  const found = findSection(current);
  let next;
  if (found) next = current.slice(0, found.start) + block + current.slice(found.end);
  else if (!section) return null;
  else if (file.endsWith('.mdc') && !current) next = ['---', 'description: Aufgaben und Abläufe dieses Projekts', 'alwaysApply: true', '---', '', block, ''].join(eol);
  else next = (current.trimEnd() ? current.trimEnd() + eol + eol : '') + block + eol;
  // section taken out: no blank-line gap left where it was
  if (!section) next = next.replace(/(\r?\n){3,}/g, eol + eol).replace(/\s+$/, '') + eol;
  return next === current ? null : next;
}

/**
 * The files the section would change and their new text: [{ file, text }] — nothing written.
 * Inside the markers the section is replaced, otherwise appended; with no flow it is removed.
 * kindList: kinds.loadAllTaskTypes(root, change) to preview a kind that is not saved yet.
 */
function planInstructions(root, cfg = loadWorkflowConfig(root), kindList = kinds.loadAllTaskTypes(root)) {
  const section = buildWorkflowInstructions(root, cfg, kindList);
  const changes = [];
  for (const target of listAgentInstructionFiles(root)) {
    let current = '';
    try { current = fs.readFileSync(target, 'utf8'); } catch { if (!section) continue; }
    const text = withSection(target, current, section);
    if (text !== null) changes.push({ file: target, text });
  }
  return changes;
}

/** Write the planned section into the instruction files; returns every file that changed. */
function updateInstructionFiles(root, config = loadWorkflowConfig(root)) {
  const changed = planInstructions(root, config).map(({ file, text }) => {
    ensureDir(path.dirname(file));
    writeText(file, text);
    return file;
  });
  // a kind with its own language is announced in the language part (lib/languages.js)
  try {
    for (const f of require('./languages').syncIfUsed(root)) if (!changed.includes(f)) changed.push(f);
  } catch { /* no language part */ }
  return changed;
}

// ═══ overviews ══════════════════════════════════════════════════════════════════════════════

/**
 * Tasks that are not finished, "doing" ones first: [{ id, title, status, step }]. Finished means
 * the last step of the flow (or done/ in the old layout); "doing" means past the first step.
 * Used by the Übersicht and reported to the platform.
 */
function openTasks(root) {
  const cfg = loadWorkflowConfig(root), finalStep = new Map(cfg.flows.map(f => [f.id, stepFolderName(f.steps[f.steps.length - 1])]));
  const statusOf = t => {
    if (t.legacy) return t.step === 'done' ? null : t.step;
    if (!t.flow) return 'planned';
    const finished = finalStep.has(t.flow) ? finalStep.get(t.flow) === t.step : /erledigt|done|fertig|behoben/i.test(t.stepName);
    if (finished) return null;
    return t.stepN > 1 ? 'doing' : 'planned';
  };
  const open = [];
  for (const t of scanAllTasks(root, cfg)) {
    const status = statusOf(t);
    if (status) open.push({ id: t.id || t.key, title: t.title, status, step: t.flow ? t.stepName : '' });
  }
  const rank = t => (t.status === 'doing' ? 0 : 1);
  return open.sort((a, b) => rank(a) - rank(b));
}

/** For the session hooks: counts per open step and flow, plus loose and old-layout tasks. */
function workflowOverview(root) {
  const cfg = loadWorkflowConfig(root), tasks = scanAllTasks(root, cfg);
  const parts = [];
  for (const flow of cfg.flows.filter(f => f.on)) {
    const counts = flow.steps.slice(0, -1)
      .map(step => ({ step, n: tasks.filter(t => t.flow === flow.id && t.step === stepFolderName(step)).length }))
      .filter(c => c.n > 0);
    if (counts.length) parts.push(`${flow.name}: ` + counts.map(c => `${c.n} ${c.step.name}`).join(', '));
  }
  const old = tasks.filter(t => t.legacy);
  for (const bucket of LEGACY_BUCKETS.slice(0, 2).reverse()) {
    const n = old.filter(t => t.step === bucket).length;
    if (n) parts.push(`${n} in ${bucket}/`);
  }
  const loose = tasks.reduce((n, t) => n + (t.flow ? 0 : 1), 0);
  if (loose) parts.push(require('./i18n').forProject(root)('sumai.loose', { n: loose }));
  return { parts, duplicates: findDuplicateTaskIds(tasks), total: tasks.length };
}

// ═══ bringing the old layout into a flow ═══════════════════════════════════════════════════

/**
 * The tasks still in planned/ doing/ done/ and where each would go: planned → first step,
 * doing → second, done → last. Without any flow the Kanban starter is planned (create: true).
 * Each task gets a new id; the old one is kept as legacyId so history and references still work.
 * Loose tasks (tasks/T-XXXX/, created while no flow was on) go to the first step with their id
 * unchanged (bucket '', loose: true) so they show up on a board (2026-11-24: platform had 33 of them).
 */
function previewTaskMigration(root, options = {}) {
  const cfg = loadWorkflowConfig(root), tasks = scanAllTasks(root, cfg);
  const target = selectWorkflowFlow(cfg, options.flow) || null;
  const flow = target || normalizeWorkflowConfig({ flows: [kanbanFor(root)] }).flows[0];
  const { steps } = flow;
  const targetStep = { planned: steps[0], doing: steps[Math.min(1, steps.length - 1)], done: steps[steps.length - 1] };
  const archived = require('./task-archive').ids(root);
  const taken = [...tasks];
  const moves = [];
  for (const task of tasks) {
    if (!task.legacy) continue;
    const id = generateTaskId([...taken, ...archived]);
    taken.push({ id });
    const step = targetStep[task.step] || targetStep.doing;
    const flat = !['spec.md', 'task.md'].includes(path.basename(task.file));
    moves.push({
      id,
      legacyId: task.fields.id || path.basename(task.dir).replace(/^\d{4}-\d{2}-\d{2}_/, ''),
      title: task.title,
      from: relativeToRoot(root, flat ? task.file : task.dir),
      flat,
      to: relativeToRoot(root, path.join(tasksRootFolder(root), flow.id, stepFolderName(step), id)), // the new folder
      bucket: task.step,
      step: step.name,
    });
  }
  for (const task of tasks) {
    if (task.legacy || task.flow || !task.id) continue;
    moves.push({
      id: task.id, legacyId: '', title: task.title,
      from: relativeToRoot(root, task.dir), flat: false, loose: true,
      to: relativeToRoot(root, path.join(baseOf(root, task.dir), flow.id, stepFolderName(steps[0]), task.id)),
      bucket: '', step: steps[0].name,
    });
  }
  const about = { id: flow.id, name: flow.name, create: !target };
  return { flow: about, moves };
}

/** New id in, old id kept as legacyId, the old status line out (writeStatus adds the new one). */
function renumberText(text, id, legacyId) {
  if (!/^---\r?\n/.test(text)) return `---\nid: ${id}\nlegacyId: ${legacyId}\n---\n\n` + text;
  let out = text.replace(/^status:.*\r?\n/m, '');
  out = /^id:/m.test(out) ? out.replace(/^id:.*$/m, () => `id: ${id}`) : out.replace(/^---\r?\n/, () => `---\nid: ${id}\n`);
  return out.replace(/^(---\r?\n[\s\S]*?)(\r?\n---)/, (all, head, close) => `${head}\nlegacyId: ${legacyId}${close}`);
}

/**
 * Carry out planMigration(): create the flow if needed, move and renumber every task, one commit.
 * instructions: false leaves CLAUDE.md & co. alone (task flows --init without --sync); the workbench
 * button keeps writing them like every other flow change there.
 */
function migrateLegacyTasks(root, { flow, commit = false, push = false, instructions = true } = {}) {
  const plan = previewTaskMigration(root, { flow });
  if (plan.moves.length === 0) return { ...plan, moved: 0 };
  if (plan.flow.create) {
    const current = loadWorkflowConfig(root);
    const starter = { ...kanbanFor(root), default: !current.flows.some(f => f.default) };
    storeWorkflowConfig(root, { flows: [...current.flows, starter] }, { instructions });
  }
  const touched = [];
  touched.push(workflowConfigPath(root), path.join(tasksRootFolder(root), plan.flow.id));
  for (const move of plan.moves) {
    const from = path.join(root, move.from);
    const to = path.join(root, move.to);
    if (move.loose) {
      // already numbered: it only changes folder, and its status line follows the new step
      gitMoveFolder(root, from, to);
      const movedFile = taskMarkdownFile(to);
      if (movedFile) writeStatus(movedFile, move.step);
      touched.push(from, to);
      continue;
    }
    if (move.flat) {
      // a single file becomes <id>/task.md
      ensureDir(to);
      const target = path.join(to, 'task.md');
      if (isGitRepository(root) && isTrackedByGit(root, move.from)) execGitCommand(root, ['mv', move.from, relativeToRoot(root, target)]);
      else fs.renameSync(from, target);
    } else {
      gitMoveFolder(root, from, to);
    }
    const main = taskMarkdownFile(to);
    writeText(main, renumberText(fs.readFileSync(main, 'utf8'), move.id, move.legacyId));
    writeStatus(main, move.step);
    touched.push(from, to);
  }
  for (const bucket of LEGACY_BUCKETS) {
    const dir = path.join(tasksRootFolder(root), bucket);
    try { deleteEmptyFolders(dir); } catch { /* left as it is */ }
    touched.push(dir);
  }
  // the renewed AI section (if wanted) and the taskboard go into the same commit
  if (instructions) {
    updateInstructionFiles(root);
    for (const file of listAgentInstructionFiles(root)) touched.push(file);
  }
  touched.push(...board(root));
  const msg = 'trinity: ' + require('./i18n').commitMsg(root, 'flows.migrated', { n: plan.moves.length, name: plan.flow.name });
  const committed = commit ? commitChangedFiles(root, touched, msg, push) : {};
  return { ...plan, moved: plan.moves.length, ...committed };
}

/**
 * A project's first flow: the Kanban starter as default, as long as there is no workflow.json yet
 * (init-project in the setup, `task flows --init`). A workflow.json emptied on purpose is respected.
 * → { created, config, loose, legacy, …commit }
 */
function initFlows(root, { commit = false, push = false, force = false, instructions = true, review = false } = {}) {
  const hasFile = fs.existsSync(workflowConfigPath(root));
  const current = loadWorkflowConfig(root);
  const counts = () => {
    const tasks = scanAllTasks(root);
    return { loose: tasks.filter(t => !t.legacy && !t.flow).length, legacy: tasks.filter(t => t.legacy).length };
  };
  if (current.flows.length > 0 || (hasFile && !force)) return { created: false, config: current, ...counts() };
  // from here on the flow is the layout: the empty planned/ doing/ done/ leave in the same commit
  const removed = removeEmptyLegacy(root, { force: true });
  const starter = { ...kanbanFor(root, { review }), default: true };
  const saved = storeWorkflowConfig(root, { flows: [starter] }, { commit, push, instructions, also: removed });
  return { created: true, ...saved, removed: removed.map(d => relativeToRoot(root, d)), ...counts() };
}

/** The starter flow: three numbered columns (English base; kanbanFor() translates to the work language). */
const KANBAN = {
  name: 'Kanban',
  on: true,
  default: true,
  info: '',
  steps: [
    { n: 1, name: 'Open', what: 'Waiting; nobody has started on it yet.', when: 'As soon as the task exists.' },
    { n: 2, name: 'In progress', what: 'Someone is working on it at the moment.', when: 'As soon as you say “start”.' },
    { n: 3, name: 'Done', what: 'Implemented and confirmed by the tests.', when: 'As soon as every test passes.' },
  ],
};
// optional step before the last one, e.g. for checking a build on a real device
const REVIEW = { name: 'Review', what: 'Built and now under review (on a device, for example).', when: 'As soon as the work is built.' };

/** The review step in the work language. */
function reviewStep(root) {
  const builtins = require('./builtins');
  const lang = builtins.langOf(root);
  if (lang === 'en') return { ...REVIEW };
  const L = builtins.lookup(lang);
  return { name: L('kanban.review.name', REVIEW.name), what: L('kanban.review.what', REVIEW.what), when: L('kanban.review.when', REVIEW.when) };
}

/** The starter in the work language; review: true puts the review step in front of the last step. */
function kanbanFor(root, { review = false } = {}) {
  const builtins = require('./builtins');
  const flow = builtins.kanban(KANBAN, builtins.langOf(root));
  if (!review) return flow;
  const last = flow.steps[flow.steps.length - 1];
  const steps = flow.steps.slice(0, -1).concat({ n: flow.steps.length, ...reviewStep(root) }, { ...last, n: flow.steps.length + 1 });
  return { ...flow, steps };
}

/**
 * One more step in a flow (task flows --add-step): after the step named in after, else just before
 * the last one. Later steps are renumbered; saveWorkflow renames their folders, tasks move with them.
 */
function addStep(root, { flow: flowRef, name, what = '', when = '', after, commit = false, push = false, instructions = false } = {}) {
  const current = loadWorkflowConfig(root);
  const flow = selectWorkflowFlow(current, flowRef);
  if (!flow) throw new Error('Es ist noch kein Ablauf eingerichtet. Zuerst: node trinity.js task flows --init');
  const stepName = String(name || '').trim();
  if (!stepName) throw new Error('Ohne Namen lässt sich kein Schritt anlegen.');
  const anchor = after ? lookupWorkflowStep(flow, after) : flow.steps[flow.steps.length - 2] || flow.steps[0];
  if (after && !anchor) throw new Error(`Der Ablauf „${flow.name}“ hat keinen Schritt „${after}“.`);
  const steps = flow.steps.map(s => ({ ...s }));
  steps.splice(steps.findIndex(s => s.key === anchor.key) + 1, 0, { name: stepName, what, when });
  steps.forEach((s, i) => { s.n = i + 1; });
  const flows = current.flows.map(f => (f.id === flow.id ? { ...f, steps } : f));
  return storeWorkflowConfig(root, { flows }, { commit, push, instructions });
}

module.exports = {
  LEGACY, ID_RE, KANBAN, kanbanFor, reviewStep,
  toTaskSlug, stepFolderName, normalizeWorkflowConfig, loadWorkflowConfig, planWorkflow, storeWorkflowConfig, selectWorkflowFlow, lookupWorkflowStep, stepAt, addStep,
  scanAllTasks, findDuplicateTaskIds, missingRequired, generateTaskId, lookupTaskById, planTask, addNewTask, fieldValues, fieldMessage,
  planMove, moveTaskToStep, planFields, setTaskFields, renameTask, people, me, parseTaskHeader, headValue, headRead,
  buildWorkflowInstructions, listAgentInstructionFiles, planInstructions, updateInstructionFiles, workflowOverview, openTasks, BEGIN, END,
  commitChangedFiles, saved, board, isGitRepository, writeStatus, gitMoveFolder, taskBases, baseOf,
  previewTaskMigration, migrateLegacyTasks, initFlows, removeEmptyLegacy, commitBoard,
};
