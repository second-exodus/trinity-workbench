'use strict';

const fs   = require('node:fs');
const path = require('node:path');

const { paths } = require('./paths.js');
const flows = require('./flows.js');
const verlauf = require('./history');

/**
 * Läufe: what one session used, kept with its task in git. The raw lines stay on this machine
 * (.cache/history/, lib/history.js); the summary says only what was used and how it went:
 *
 *   tasks/<flow>/<step>/T-142/runs/2026-10-20-0914-a1b2c3.json
 *   { "aufgabe": "T-142", "ki": "claude", "sitzung": "…", "von": "…", "bis": "…",
 *     "agents": [{ "name": "test-writer", "von": "Director",
 *       "genutzt": { "skills": ["trinity-generate-tests"], "konventionen": ["selector-patterns"],
 *                    "mcp": { "playwright": 2 }, "hooks": { "test-after-change": { "ok": 1, "blockiert": 1 } } },
 *       "pflicht": "1/2", "fehlt": ["convention:test-quality-rules"] }],
 *     "geschrieben": ["src/Login.vue", "trinity-memory/skill-output/…/2026-10-20_bericht.md"] }
 *
 * A session without a task goes to trinity-memory/runs/. A plain chat that used nothing from
 * the library leaves no file. The hook writes it at every stop (the same file again) and
 * commits it when the session ends ("lauf: T-142"), in a process of its own; the AI system may
 * stop that hook early, so the next session start takes any left over along.
 */

const GROUP = { skill: 'skills', rule: 'regelwerke', convention: 'konventionen', module: 'module', agent: 'agents', workflow: 'workflows', doc: 'doku' };
const ART_OF = Object.fromEntries(Object.entries(GROUP).map(([k, v]) => [v, k]));
const HOOK = { ok: 'ok', tell: 'erinnert', block: 'blockiert' };
const readJson = f => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return null; } };
const shortId = id => String(id).replace(/[^A-Za-z0-9]/g, '').slice(-6) || 'x';
const rel = (root, p) => path.relative(root, p).replaceAll(path.sep, '/');

/** Where a task's runs live, or the folder for runs without a task. */
function dirFor(root, taskId) {
  const S = require('./storage-location');
  if (S.where(root, 'runs') !== 'git') return path.join(S.directory(root, 'runs', S.localDir(root)), taskId || '_');
  return gitDirFor(root, taskId);
}

function gitDirFor(root, taskId) {
  if (taskId) { try { return require('./storage-location').directory(root, 'runs', flows.lookupTaskById(root, taskId).dir); } catch { /* gone */ } }
  return require('./storage-location').directory(root, 'runs', paths(root).memoryDir);
}

/** Per agent of a session: the weighted items that apply to it and whether it read them. */
function pflicht(root, sess) {
  const weights = require('./weights');
  const out = {};
  for (const a of sess.agents) {
    let req = [];
    try { req = weights.required(root, { agent: a.id === verlauf.DIRECTOR ? '' : a.name, task: sess.task }); } catch { /* none */ }
    out[a.id] = req.map(w => ({ key: w.key, art: w.art, id: w.id, level: w.level, missing: w.missing, from: w.from, read: weights.wasRead(a, w.art, w.id) }));
  }
  return out;
}

/** The task a session is about, with its flow's steps (for the Live canvas). */
function taskInfo(root, id) {
  if (!id) return null;
  try {
    const cfg = flows.loadWorkflowConfig(root);
    const t = flows.lookupTaskById(root, id, flows.scanAllTasks(root, cfg));
    const flow = cfg.flows.find(f => f.id === t.flow);
    let kindName = t.kind || '', workflow = null;
    try {
      const k = require('./kinds').lookupTaskType(root, t.kind || 'standard');
      if (k) kindName = k.name;
      // the type's agent workflow (TYPE.md workflow:): the ground the agents stand on in Live
      workflow = require('./jobs').workflowOf(root, k);
    } catch { /* as written */ }
    return { id: t.id, title: t.title, kind: t.kind || '', kindName, flow: t.flow, flowName: t.flowName, step: t.step, stepName: t.stepName,
      steps: flow ? flow.steps.map(s => ({ name: s.name, folder: flows.stepFolderName(s), cur: flows.stepFolderName(s) === t.step })) : [], workflow };
  } catch { return { id, title: '', kind: '', kindName: '', flow: '', flowName: '', step: '', stepName: '', steps: [], gone: true }; }
}

/** One session → the summary, or null when nothing from the library was used. */
function summarize(root, sessionId) {
  const ls = verlauf.lines(root, sessionId);
  if (!ls.length) return null;
  const sess = verlauf.session(root, sessionId);
  const req = pflicht(root, sess);
  const names = Object.fromEntries(sess.agents.map(a => [a.id, a.id === verlauf.DIRECTOR ? 'Director' : a.name]));
  const agents = sess.agents.map(a => {
    const u = verlauf.used(a), genutzt = {};
    for (const [art, group] of Object.entries(GROUP)) if (u[art]) genutzt[group] = Object.keys(u[art]).sort();
    if (u.mcp) genutzt.mcp = u.mcp;
    if (u.hook) genutzt.hooks = Object.fromEntries(Object.entries(u.hook).map(([id, r]) => [id, Object.fromEntries(Object.entries(r).filter(([, n]) => n).map(([k, n]) => [HOOK[k] || k, n]))]));
    const must = (req[a.id] || []).filter(w => w.level === 'must');
    const moved = a.steps.filter(s => s.art === 'task-move').map(s => ({ aufgabe: s.id, nach: s.to }));
    const out = { name: names[a.id], von: a.parent ? names[a.parent] || '' : '', genutzt };
    if (moved.length) out.verschoben = moved;
    if (must.length) out.pflicht = `${must.filter(w => w.read).length}/${must.length}`;
    const fehlt = (req[a.id] || []).filter(w => !w.read).map(w => w.key);
    if (fehlt.length) out.fehlt = fehlt;
    return out;
  });
  const usedAny = agents.some(a => Object.keys(a.genutzt).length || a.verschoben);
  if (!sess.task && !usedAny && sess.agents.length < 2) return null;
  // agents that did nothing are left out; the director stays as the root
  // the files the run wrote (Write/Edit), for the task's block „Ergebnisse“ (lib/results.js)
  const geschrieben = [...new Set(ls.filter(l => l.ev === 'after-write' && l.datei).map(l => String(l.datei).replace(/\\/g, '/')))].slice(0, 300);
  const out = { aufgabe: sess.task || '', ki: ls[0].src || '', sitzung: sessionId, von: ls[0].t, bis: ls[ls.length - 1].t,
    agents: agents.filter((a, i) => i === 0 || Object.keys(a.genutzt).length || a.verschoben || a.fehlt) };
  if (geschrieben.length) out.geschrieben = geschrieben;
  return require('./commit-checks').redact(out);
}

/** The file of a session's summary: the one already there, else a new name from its start. */
function fileFor(root, sessionId, sum) {
  const dir = dirFor(root, sum.aufgabe);
  const tail = '-' + shortId(sessionId) + '.json';
  try { const had = fs.readdirSync(dir).find(f => f.endsWith(tail)); if (had) return path.join(dir, had); } catch { /* new */ }
  const d = new Date(sum.von), p = n => String(n).padStart(2, '0');
  const stamp = isNaN(d) ? 'ohne-zeit' : `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}`;
  return path.join(dir, stamp + tail);
}

/** Write (or rewrite) a session's summary. → { file, summary } or null. */
function write(root, sessionId) {
  try {
    if (!verlauf.isOn(root)) return null;
    const sum = summarize(root, sessionId);
    if (!sum) return null;
    const file = fileFor(root, sessionId, sum);
    fs.mkdirSync(path.join(file, '..'), { recursive: true });
    let before = '';
    try { before = fs.readFileSync(file, 'utf8'); } catch { /* new */ }
    // the person's Urteil (lib/effect.js judge) stays when the hook writes the run again
    try { const had = JSON.parse(before); if (had && had.urteil) sum.urteil = had.urteil; } catch { /* new or unreadable */ }
    const text = JSON.stringify(require('./commit-checks').redact(sum), null, 2) + '\n';
    if (before !== text) fs.writeFileSync(file, text, 'utf8');
    if (require('./storage-location').where(root, 'runs') === 'internal') require('./runs-internal').enqueue(root, file);
    return { file, summary: sum };
  } catch { return null; }
}

/** Every summary in the project: { file, ...summary }, newest first. */
function all(root) {
  const S = require('./storage-location');
  const dirs = new Set([...S.gitRunDirs(root), ...S.localRunDirs(root)].map(x => x.dir));
  const out = [];
  for (const d of dirs) {
    let names = [];
    try { names = fs.readdirSync(d).filter(f => f.endsWith('.json')); } catch { continue; }
    for (const n of names) { const s = readJson(path.join(d, n)); if (s && Array.isArray(s.agents)) out.push({ file: rel(root, path.join(d, n)), ...s }); }
  }
  const seen = new Set(out.map(r => r.sitzung || path.basename(r.file, '.json')));
  for (const r of require('./runs-internal').team(root)) { const key = r.sitzung || r.id; if (!seen.has(key) && Array.isArray(r.agents)) { out.push({ ...r, file: 'internal:' + r.id }); seen.add(key); } }
  return out.sort((a, b) => String(b.von).localeCompare(String(a.von)));
}

/** Summaries not yet in git (this one and any left over). */
function uncommitted(root) {
  if (require('./storage-location').where(root, 'runs') !== 'git' || !flows.isGitRepository(root)) return [];
  try {
    const out = require('node:child_process').execFileSync('git', ['status', '--porcelain', '-z', '--no-renames', '-uall', '--', '.'], { cwd: root, stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true }).toString();
    let prefix = '';
    try { prefix = require('node:child_process').execFileSync('git', ['rev-parse', '--show-prefix'], { cwd: root, stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true }).toString().trim(); } catch { /* top */ }
    return out.split('\0').filter(line => !line.slice(0, 2).includes('D')).map(line => line.slice(3)).filter(f => f.endsWith('.json') && ['laeufe', 'runs', require('./storage-location').folder(root, 'runs')].includes(f.split('/').at(-2)))
      .map(f => (prefix && f.startsWith(prefix) ? f.slice(prefix.length) : f)).map(f => path.join(root, f));
  } catch { return []; }
}

/**
 * The summaries in one commit of their own, built in a temporary index: the person's index is
 * never touched, so staged work stays theirs and a stop halfway leaves no half-staged file —
 * at worst an untracked one the next run takes along. HEAD only moves if nobody moved it meanwhile.
 */
function commitAlone(root, list, message) {
  const { execFileSync } = require('node:child_process');
  const os = require('node:os');
  const tmp = path.join(os.tmpdir(), `trinity-runs-${process.pid}-${Date.now()}.index`);
  // windowsHide: this runs in a detached process without a console, every git without it opens a window of its own
  const g = (args, env) => execFileSync('git', args, { cwd: root, env: env || process.env, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true }).toString().trim();
  let head;
  try { head = g(['rev-parse', '--verify', '-q', 'HEAD']); } catch { head = ''; }
  const env = { ...process.env, GIT_INDEX_FILE: tmp };
  const mine = list.map(f => rel(root, f)).filter(f => {
    if (fs.existsSync(path.resolve(root, f))) return true;
    try { g(['ls-files', '--error-unmatch', '--', f]); return true; } catch { return false; }
  });
  if (!mine.length) return { committed: false };
  try {
    g(head ? ['read-tree', head] : ['read-tree', '--empty'], env);
    g(['add', '-A', '--', ...mine], env);
    require('./commit-checks').guard(root, env, head || null);
    const tree = g(['write-tree'], env);
    if (head && tree === g(['rev-parse', head + '^{tree}'])) return { committed: false };
    const commit = execFileSync('git', ['commit-tree', tree, ...(head ? ['-p', head] : []), '-F', '-'], { cwd: root, input: require('./puzzle-rules').ownCommit(root, message), stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true }).toString().trim();
    g(['update-ref', '-m', 'lauf', 'HEAD', commit, head || '0'.repeat(commit.length)]);
    // the person's index learns the committed files, nothing else in it changes
    try { g(['reset', '-q', '--', ...mine]); } catch { /* git status shows it until the next reset */ }
    return { committed: true };
  } catch (e) {
    return { committed: false, error: String(e.stderr || e.message).trim().split('\n').pop() };
  } finally {
    try { fs.unlinkSync(tmp); } catch { /* never written */ }
  }
}

/** Commit every summary not yet in git (this session's and any left over). */
function commit(root) {
  const list = uncommitted(root);
  if (!list.length) return { committed: false };
  // Leftover summaries may predate redaction; sanitize them before building the index too.
  for (const file of list) {
    const sum = readJson(file);
    if (sum) fs.writeFileSync(file, JSON.stringify(require('./commit-checks').redact(sum), null, 2) + '\n');
  }
  const tasks = [...new Set(list.map(f => (f.split(path.sep).at(-3) || '').match(/^T-[0-9A-Z]{4}$/)?.[0]).filter(Boolean))];
  return commitAlone(root, list, `lauf: ${tasks.length ? tasks.join(', ') : require('./i18n').commitMsg(root, 'run.notask')}`);
}

/** At the end of a session: write it, commit it (and leftovers). Never someone's staged work. */
function finish(root, sessionId) {
  const w = write(root, sessionId);
  const r = commit(root);
  return { written: w ? w.file : null, committed: !!r.committed, error: r.error || null };
}

module.exports = { gitDirFor, commitAlone, summarize, write, commit, finish, all, pflicht, taskInfo, dirFor, uncommitted, GROUP, ART_OF };
