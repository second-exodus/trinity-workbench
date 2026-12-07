'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const { paths, readProjectConfig } = require('./paths');
const { migrate } = require('./storage-names');
const agentFiles = require('./agent-run-files');
const { writeIfChanged } = require('./write-if-changed');

const KINDS = { runs: { std: 'local', folder: 'runs' }, pages: { std: 'git', folder: 'pages' }, databases: { std: 'git', folder: 'databases' }, tasks: { std: 'git', fixed: true } };
const slash = p => p.replaceAll(path.sep, '/');
const home = () => path.resolve(process.env.TRINITY_HOME || path.join(os.homedir(), '.trinity'));

function projectKey(root) {
  const abs = path.resolve(root);
  return path.basename(abs) + '-' + crypto.createHash('sha1').update(abs).digest('hex').slice(0, 6);
}
const oldLocalDir = root => path.join(home(), 'projekte', projectKey(root));
function localDir(root) {
  const key = projectKey(root);
  const dest = path.join(home(), folder(root, 'projects'), key);
  migrate(root, oldLocalDir(root), dest);
  return migrate(root, path.join(home(), 'projects', key), dest);
}

const LEGACY = { projects: 'projekte', runOutput: '.trinity-lauf', approvals: agentFiles.candidates(agentFiles.names.approvals)[1], entries: 'eintraege', agents: 'agents', runs: 'laeufe', pages: 'seiten', databases: 'datenbanken', channels: 'kanaele', inbox: 'eingang', assetPages: 'seiten', history: 'verlauf', templates: 'vorlagen', results: 'ergebnisse' };
const DEFAULT_FOLDERS = { projects: 'projects', runOutput: '.trinity-run', approvals: agentFiles.names.approvals, entries: 'entries', agents: 'agents', channels: 'channels', inbox: 'inbox', assetPages: 'pages', history: 'history', templates: 'templates', results: 'results' };

const defaultFolder = kind => KINDS[kind]?.folder || DEFAULT_FOLDERS[kind];

function folder(root, kind) {
  const name = readProjectConfig(root)?.storageFolders?.[kind];
  const allowed = kind === 'runOutput' ? /^\.?[a-z0-9][a-z0-9._-]*$/i : /^[a-z0-9][a-z0-9._-]*$/i;
  if (typeof name !== 'string' || !allowed.test(name) || ['.git', '.cache', '.claude', LEGACY[kind]].includes(name.toLowerCase())) return defaultFolder(kind);
  return process.platform === 'win32' ? name.toLowerCase() : name;
}

function directory(root, kind, parent) {
  const name = folder(root, kind), standard = defaultFolder(kind);
  const dest = path.join(parent, name);
  migrate(root, path.join(parent, LEGACY[kind]), dest);
  if (name !== standard) migrate(root, path.join(parent, standard), dest);
  return dest;
}

function directories(root, kind, parent) {
  const dest = directory(root, kind, parent);
  return [...new Set([dest, path.join(parent, LEGACY[kind]), path.join(parent, defaultFolder(kind))])];
}

function validate(kind, value, root) {
  if (!Object.hasOwn(KINDS, kind)) return { ok: false, error: 'kind' };
  if (!['git', 'local', 'internal'].includes(value)) return { ok: false, error: 'value' };
  if (value === 'internal' && !KINDS[kind].fixed && (!root || !require('./pages-internal').ready(root))) return { ok: false, error: 'not-connected' };
  if (KINDS[kind].fixed && value !== KINDS[kind].std) return { ok: false, error: 'fixed' };
  return { ok: true };
}

function where(root, kind) {
  if (!Object.hasOwn(KINDS, kind)) return undefined;
  const k = KINDS[kind], v = (readProjectConfig(root) || {}).storage?.[kind];
  return !k.fixed && ['git', 'local', 'internal'].includes(v) ? v : k.std;
}

function set(root, kind, value) {
  const check = validate(kind, value, root);
  if (!check.ok) return check;
  if (KINDS[kind].fixed) return { ok: true };
  const file = paths(root).projectConfigFile, cfg = readProjectConfig(root) || {};
  const storage = { ...(cfg.storage || {}) };
  if (value === KINDS[kind].std) delete storage[kind]; else storage[kind] = value;
  if (Object.keys(storage).length) cfg.storage = storage; else delete cfg.storage;
  writeIfChanged(file, JSON.stringify(cfg, null, 2) + '\n');   // keeps the line endings of config.json
  return { ok: true };
}

/** A readable local path; TRINITY_HOME overrides remain visible as their actual path. */
function displayPath(file) {
  const rel = path.relative(os.homedir(), file);
  return !rel.startsWith('..' + path.sep) && rel !== '..' && !path.isAbsolute(rel) ? '~/' + slash(rel) : slash(file);
}

function list(root) {
  const p = paths(root);
  return Object.entries(KINDS).map(([id, k]) => {
    const at = where(root, id);
    const dir = id === 'tasks' ? p.tasksDir : path.join(at === 'local' ? localDir(root) : p.memoryDir, folder(root, id));
    return { id, where: at, std: k.std, choices: k.fixed ? ['git'] : ['git', 'local', ...(require('./pages-internal').ready(root) ? ['internal'] : [])], fixed: !!k.fixed, internalReady: !k.fixed && require('./pages-internal').ready(root),
      path: at === 'internal' ? 'trinity-internal' : at === 'local' ? displayPath(dir) : slash(path.relative(root, dir)) };
  });
}

/** Include legacy runs regardless of the current setting. */
function gitRunDirs(root) {
  const dirs = directories(root, 'runs', paths(root).memoryDir).map(dir => ({ dir, task: '_' }));
  try { for (const t of require('./flows').scanAllTasks(root)) for (const dir of directories(root, 'runs', t.dir)) dirs.push({ dir, task: t.id || '_' }); } catch { /* no tasks */ }
  return dirs;
}
function localRunDirs(root) {
  const current = localDir(root);
  const previous = [oldLocalDir(root), path.join(home(), 'projects', projectKey(root))];
  const bases = [...new Set([current, ...previous].flatMap(parent => directories(root, 'runs', parent)))];
  return bases.flatMap(base => {
    try { return fs.readdirSync(base, { withFileTypes: true }).filter(e => e.isDirectory()).map(e => ({ dir: path.join(base, e.name), task: e.name })); } catch { return []; }
  });
}
function runFiles(root, from, to) {
  const dirs = from === 'git' ? gitRunDirs(root) : localRunDirs(root);
  const out = [];
  for (const d of dirs) {
    let entries;
    try { entries = fs.readdirSync(d.dir, { withFileTypes: true }); } catch (e) { if (e.code === 'ENOENT') continue; throw e; }
    const target = to !== 'git' ? path.join(directory(root, 'runs', localDir(root)), d.task) : require('./runs').gitDirFor(root, d.task === '_' ? '' : d.task);
    for (const e of entries) if (e.isFile() && e.name.endsWith('.json')) out.push({ from: path.join(d.dir, e.name), to: path.join(target, e.name) });
  }
  return out;
}
function planMove(root, kind, to) {
  const check = validate(kind, to, root);
  if (!check.ok) return check;
  const from = where(root, kind);
  if (kind !== 'runs' || from === to) return { files: 0, from, to };
  return { files: runFiles(root, from, to).length, from, to };
}
function move(root, kind, to) {
  const plan = planMove(root, kind, to);
  if (plan.ok === false) return plan;
  const files = kind === 'runs' && plan.from !== to ? runFiles(root, plan.from, to) : [];
  // Check every collision before touching either location. Equal copies are safe to merge.
  const targets = new Map();
  for (const f of files) {
    const previous = targets.get(f.to);
    if ((previous && !fs.readFileSync(f.from).equals(fs.readFileSync(previous))) ||
        (fs.existsSync(f.to) && !fs.readFileSync(f.from).equals(fs.readFileSync(f.to)))) return { ok: false, error: 'conflict' };
    targets.set(f.to, f.from);
  }
  for (const f of files) { if (f.from === f.to) continue; fs.mkdirSync(path.dirname(f.to), { recursive: true }); fs.copyFileSync(f.from, f.to); }
  if (to === 'internal') for (const f of files) require('./runs-internal').enqueue(root, f.to);
  for (const f of files) if (f.from !== f.to) fs.unlinkSync(f.from);
  let result = { committed: false };
  if (files.length && (to === 'git' || plan.from === 'git') && require('./flows').isGitRepository(root)) {
    result = require('./runs').commitAlone(root, files.map(f => to === 'git' ? f.to : f.from), to === 'git' ? 'trinity: Läufe ins Git (Speicherort)' : 'trinity: Läufe aus dem Git (Speicherort)');
    if (result.error) {
      // Restore the sources so a failed commit never strands data at an unselected location.
      for (const f of files) fs.copyFileSync(f.to, f.from);
      return { ok: false, error: result.error };
    }
  }
  const saved = set(root, kind, to);
  return { ...saved, files: files.length, committed: !!result.committed };
}

module.exports = { folder, directory, directories, where, list, set, localDir, planMove, move, validate, gitRunDirs, localRunDirs, runFiles, displayPath };
