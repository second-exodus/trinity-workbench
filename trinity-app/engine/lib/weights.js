'use strict';

const fs   = require('node:fs');
const path = require('node:path');

const paths = require('./paths').paths;
const flows = require('./flows.js');

/**
 * Gewichtung: how important a skill, rule set, convention, module or agent is — and what happens
 * when the AI skips it. Three places, the later wins:
 *
 *   1. the item itself (its editor):      config.json → weights { "rule:security": { … } }
 *   2. a task type (Ausnahmen):           TYPE.md → weights: {"rule:security": { … }}
 *   3. an agent (at its links):           the agent's file → weights: {"convention:test-quality-rules": { … }}
 *
 * One weight: { level, missing, check, for }
 *   level    must (Pflicht) | should (Empfohlen) | may (Optional: no weight, shown nowhere)
 *   missing  block (stop with a reason) | tell (remind the AI) — only for must; should always tells
 *   check    before-write (before the first file is written) | stop (before the AI says it is done)
 *   for      linked (agents that picked it) | always (every agent and the main conversation)
 *   verify   none | script | agent — whether it was followed, once per run on the changed files
 *            (verifyAtStop): a script from <brain>/hooks/scripts/ (`script`), or a Prüf-Agent the AI starts
 *
 * Whether it was read comes from the Verlauf (lib/history.js): the agent opened its file (or called
 * the skill). Read is not the same as followed — the check says read, nothing more.
 */

const ARTS = ['skill', 'rule', 'convention', 'module', 'agent'];
const LEVELS = ['must', 'should', 'may'];
const DEFAULT = { level: 'may', missing: 'tell', check: 'before-write', for: 'linked' };

const readJson = f => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return null; } };
const KEY = /^(skill|rule|convention|module|agent):[\w./-]{1,160}$/;

/** A weight as written anywhere → the clean form, or null for "Optional". */
function clean(w) {
  if (!w || typeof w !== 'object') return null;
  const level = LEVELS.includes(w.level) ? w.level : 'may';
  if (level === 'may') return null;
  const out = {
    level,
    missing: level === 'must' && w.missing === 'block' ? 'block' : 'tell',
    check: w.check === 'stop' ? 'stop' : 'before-write',
    for: w.for === 'always' ? 'always' : 'linked',
  };
  // only written when set, so weights from before stay as they are
  const script = String(w.script || '').trim();
  if (w.verify === 'agent') out.verify = 'agent';
  else if (w.verify === 'script' && script && !/[\\/]|\.\./.test(script)) { out.verify = 'script'; out.script = script; }
  return out;
}
function cleanMap(m) {
  const out = {};
  if (m && typeof m === 'object' && !Array.isArray(m)) for (const [k, v] of Object.entries(m)) { const w = clean(v); if (KEY.test(k) && w) out[k] = w; }
  return out;
}

// ── level 1: the item itself ──

function own(root) { return cleanMap(((readJson(paths(root).projectConfigFile) || {}).weights)); }

/** Set (or with level may: drop) the weight of one item. → { ok, file, weights } */
function set(root, key, w, { commit = false } = {}) {
  if (!KEY.test(String(key || ''))) return { ok: false, error: 'key' };
  const file = paths(root).projectConfigFile;
  const cfg = readJson(file) || {};
  const all = cleanMap(cfg.weights);
  const c = clean(w);
  if (c) all[key] = c; else delete all[key];
  if (Object.keys(all).length) cfg.weights = all; else delete cfg.weights;
  fs.mkdirSync(path.join(file, '..'), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(cfg, null, 2) + '\n', 'utf8');
  const r = commit ? flows.commitChangedFiles(root, [file], 'trinity: ' + require('./i18n').commitMsg(root, 'weight', { key, level: c ? c.level : 'optional' }), false) : {};
  return { ok: true, weights: own(root), committed: !!r.committed, error: r.error || null };
}

// ── levels 2 and 3: a task type, an agent ──

/** "weights: {…}" in a file's head (TYPE.md, an agent's file) → the clean map. */
function fromHead(text) {
  const m = /^---\r?\n([\s\S]*?)\r?\n---/.exec(String(text || ''));
  const l = m && m[1].split(/\r?\n/).find(x => /^weights:/.test(x));
  if (!l) return {};
  try { return cleanMap(JSON.parse(l.slice('weights:'.length).trim())); } catch { return {}; }
}
/** The file's head with "weights: {…}" set (or taken out when empty). */
function toHead(text, map) {
  const src = String(text || '');
  const m = /^---\r?\n([\s\S]*?)\r?\n---/.exec(src);
  const c = cleanMap(map), line = Object.keys(c).length ? `weights: ${JSON.stringify(c)}` : '';
  if (!m) return line ? `---\n${line}\n---\n` + src : src;
  const lines = m[1].split(/\r?\n/).filter(x => !/^weights:/.test(x));
  if (line) lines.push(line);
  return src.replace(m[0], `---\n${lines.join('\n')}\n---`);
}

function kindOfTask(root, taskId) {
  if (!taskId) return null;
  try {
    const t = flows.lookupTaskById(root, taskId);
    const kinds = require('./kinds.js');
    const k = kinds.lookupTaskType(root, t.kind || 'standard');
    if (!k || k.builtin) return null;
    const f = path.join(kinds.taskTypesFolder(root), k.id, 'TYPE.md');
    return fs.existsSync(f) ? { id: k.id, workflow: k.workflow || '', weights: fromHead(fs.readFileSync(f, 'utf8')) } : null;
  } catch { return null; }
}

function agentFile(root, name) {
  try { const a = require('./workflows').agents(root).find(x => x.name === name); return a ? path.join(root, a.file) : null; } catch { return null; }
}
const metaList = (text, key) => {
  const m = /^---\r?\n([\s\S]*?)\r?\n---/.exec(String(text || ''));
  const l = m && m[1].split(/\r?\n/).find(x => x.startsWith(key + ':'));
  return l ? l.slice(key.length + 1).trim().replace(/^\[|\]$/g, '').split(',').map(v => v.trim().replace(/^["']|["']$/g, '')).filter(Boolean) : [];
};

/** What an agent picked, as keys: skill:x, rule:y, convention:z, module:w. */
function linksOf(text) {
  return [...metaList(text, 'uses-skills').map(x => 'skill:' + x), ...metaList(text, 'uses-rules').map(x => 'rule:' + x),
    ...metaList(text, 'uses-conventions').map(x => 'convention:' + x), ...metaList(text, 'uses-modules').map(x => 'module:' + x)];
}

/**
 * What applies to one agent (or, without a name, the main conversation) in one task:
 * [{ key, art, id, level, missing, check, for, from }] — from: item | type | agent.
 */
function required(root, { agent = '', task = '' } = {}) {
  const file = agent ? agentFile(root, agent) : null;
  const type = kindOfTask(root, task);
  return applies(own(root), type, file ? fs.readFileSync(file, 'utf8') : '', stepWeights(root, type && type.workflow, agent));
}
/**
 * Level 4, a workflow step: the agent's box in the workflow the task's type names may carry its own
 * exceptions (node.weights in the drawing) — the most specific, so they come last.
 */
function stepWeights(root, workflowId, agent) {
  if (!workflowId || !agent) return {};
  try {
    const wf = require('./workflows').list(root).find(w => w.id === workflowId);
    const out = {};
    for (const n of (wf ? wf.nodes : []).filter(x => x.agent === agent)) Object.assign(out, n.weights || {});
    return out;
  } catch { return {}; }
}
function applies(items, type, text, step = {}) {
  const out = new Map();
  const put = (k, w, from) => { if (w) out.set(k, { ...w, from }); else out.delete(k); };
  const links = new Set(linksOf(text));
  const mine = fromHead(text);
  for (const [k, w] of Object.entries(items)) put(k, w, 'item');
  if (type) for (const [k, w] of Object.entries(type.weights)) put(k, w, 'type');
  for (const [k, w] of Object.entries(mine)) put(k, w, 'agent');
  for (const [k, w] of Object.entries(step)) put(k, w, 'step');
  return [...out.entries()]
    .filter(([k, w]) => w.for === 'always' || links.has(k) || w.from === 'agent' || w.from === 'step')
    .map(([k, w]) => { const [art, ...rest] = k.split(':'); return { key: k, art, id: rest.join(':'), ...w }; });
}

/**
 * What applies to each agent, without a task — for the workflow drawing: { name: [items] }, its badges
 * (must/should) and the exceptions per step; linked items without a weight come as level "may".
 */
function byAgent(root) {
  const items = own(root), out = {};
  let list = [];
  try { list = require('./workflows').agents(root); } catch { /* none */ }
  for (const a of list) {
    let text = '';
    try { text = fs.readFileSync(path.join(root, a.file), 'utf8'); } catch { /* gone */ }
    const w = applies(items, null, text);
    for (const k of linksOf(text)) if (!w.some(x => x.key === k)) { const [art, ...rest] = k.split(':'); w.push({ key: k, art, id: rest.join(':'), level: 'may', from: 'link' }); }
    if (w.length) out[a.name] = w;
  }
  return out;
}

// ── the check (engine/hook.js --required) ──

/** Where an item's file is, for the message to the AI. */
function fileOf(root, art, id) {
  try {
    const uses = require('./uses');
    const t = uses.targets(root, { [art === 'rule' ? 'rules' : art + 's']: [id] });
    const hit = (t[art === 'rule' ? 'rules' : art + 's'] || [])[0];
    if (hit) return hit.file;
  } catch { /* unknown */ }
  if (art === 'agent') { const f = agentFile(root, id); if (f) return path.relative(root, f).split(path.sep).join('/'); }
  return '';
}

/** Was the item read (or the skill called) by this agent in this session? */
function wasRead(agentNode, art, id) {
  // an agent counts when it was started (or its file read)
  return (agentNode ? agentNode.steps : []).some(s => (s.art === art && (s.id === id || String(s.id).startsWith(id + '/'))) || (art === 'agent' && s.art === 'start' && s.id === id));
}

/**
 * At a phase (before-write | stop) of one agent in one session: { block, tell, missing: [...] }.
 * must+block → block; must+tell and should → tell (once per session and item, kept in
 * .cache/history/<session>.told.json so the AI is not reminded on every write).
 */
function check(root, sessionId, agentId, phase) {
  const verlauf = require('./history');
  const sess = verlauf.session(root, sessionId);
  const node = sess.agents.find(a => a.id === (agentId || verlauf.DIRECTOR)) || sess.agents[0];
  const name = node && node.id !== verlauf.DIRECTOR ? node.name : '';
  const due = required(root, { agent: name, task: sess.task })
    .filter(w => phase === 'stop' || w.check === 'before-write')
    .filter(w => !wasRead(node, w.art, w.id));
  if (!due.length) return { block: '', tell: '', missing: [] };
  const toldFile = path.join(verlauf.dirOf(root), String(sessionId).replace(/[^\w.-]/g, '') + '.told.json');
  const told = readJson(toldFile) || {};
  const say = w => { const f = fileOf(root, w.art, w.id); return `${w.art} ${w.id}${f ? ': ' + f : ''}`; };
  const blocking = due.filter(w => w.level === 'must' && w.missing === 'block');
  // while working: each reminder once; before "done": everything still unread
  const reminding = due.filter(w => !(w.level === 'must' && w.missing === 'block') && (phase === 'stop' || !told[(agentId || '') + '|' + w.key]));
  if (reminding.length) {
    for (const w of reminding) told[(agentId || '') + '|' + w.key] = true;
    try { fs.mkdirSync(path.dirname(toldFile), { recursive: true }); fs.writeFileSync(toldFile, JSON.stringify(told)); } catch { /* reminded again next time */ }
  }
  return { block: blocking.map(say).join('\n'), tell: reminding.map(say).join('\n'), missing: due.map(w => w.key) };
}

/**
 * "Prüfen durch": was it followed? Once per run, when the main conversation stops and files were
 * written: every weighted item that applies to someone in the session and says verify script|agent.
 * A script runs with the changed files (TRINITY_FILES, one per line; the same as JSON on stdin)
 * and says no with an exit code other than 0; a Prüf-Agent is a job for the AI. → { block, tell }:
 * must+block → block, everything else → tell (at the end both hold the AI back once, engine/hook.js).
 */
/**
 * Files a shell command may have written: only when the run used the shell, the files git sees as
 * changed or new (below the project folder) that were touched after the run began. Another session
 * working in the same folder at the same time can add its files here — then it checks a little more.
 */
function shellWritten(root, lines) {
  if (!lines.some(l => l.ev === 'before-shell' || l.ev === 'after-shell')) return [];
  const since = Date.parse((lines[0] || {}).t) || 0;
  const r = require('node:child_process').spawnSync('git', ['ls-files', '-m', '-o', '--exclude-standard', '-z'], { cwd: root, encoding: 'utf8', windowsHide: true });
  if (r.status !== 0) return [];
  return [...new Set(r.stdout.split('\0').filter(Boolean))].filter(p => {
    if (/^\.cache\//.test(p)) return false;
    try { const st = fs.statSync(path.join(root, p)); return st.isFile() && st.mtimeMs >= since - 1000; } catch { return false; }
  });
}

function verifyAtStop(root, sessionId) {
  const verlauf = require('./history');
  const lines = verlauf.lines(root, sessionId);
  const written = [...new Set([...lines.filter(l => l.ev === 'after-write' && l.datei).map(l => l.datei), ...shellWritten(root, lines)])];
  if (!written.length) return { block: '', tell: '' };
  const sess = verlauf.session(root, sessionId);
  const due = new Map();
  for (const a of sess.agents) {
    const name = a.id !== verlauf.DIRECTOR ? a.name : '';
    for (const w of required(root, { agent: name, task: sess.task })) if (w.verify && !due.has(w.key)) due.set(w.key, w);
  }
  if (!due.size) return { block: '', tell: '' };
  const toldFile = path.join(verlauf.dirOf(root), String(sessionId).replace(/[^\w.-]/g, '') + '.told.json');
  const told = readJson(toldFile) || {};
  const todo = [...due.values()].filter(w => !told['verify|' + w.key]);
  if (!todo.length) return { block: '', tell: '' };
  const t = require('./i18n').forProject(root);
  const say = w => { const f = fileOf(root, w.art, w.id); return `${w.art} ${w.id}${f ? ': ' + f : ''}`; };
  const block = [], tell = [];
  const agentItems = [];
  for (const w of todo) {
    told['verify|' + w.key] = true;
    if (w.verify === 'agent') { agentItems.push(w); continue; }
    const hooks = require('./hooks');
    const file = hooks.scriptPath(root, {}, w.script);
    const r = fs.existsSync(file) ? require('./hook-run').runScript(root, file, { files: written, element: w.key, file: fileOf(root, w.art, w.id) })
      : { ok: false, out: '', err: t('wt.verify.noscript', { script: w.script }) };
    if (r.ok) continue;
    const said = String((r.out || '') + '\n' + (r.err || '')).trim().split(/\r?\n/).slice(-15).join('\n');
    (w.level === 'must' && w.missing === 'block' ? block : tell).push(t('wt.verify.failed', { item: say(w), script: w.script }) + (said ? '\n' + said : ''));
  }
  if (agentItems.length) {
    const text = t('wt.verify.agentJob', { items: agentItems.map(say).join('\n'), files: written.join('\n') });
    (agentItems.some(w => w.level === 'must' && w.missing === 'block') ? block : tell).push(text);
  }
  try { fs.mkdirSync(path.dirname(toldFile), { recursive: true }); fs.writeFileSync(toldFile, JSON.stringify(told)); } catch { /* checked again next time */ }
  return { block: block.join('\n\n'), tell: tell.join('\n\n') };
}

/** Is any weight set at all (else the check entries are not written)? */
function any(root) {
  if (Object.keys(own(root)).length) return true;
  // a skill result with Pflicht (lib/results.js) is checked at stop too
  if (require('./results').anyMust(root)) return true;
  try { const kinds = require('./kinds'); for (const k of kinds.loadAllTaskTypes(root)) { const f = path.join(kinds.taskTypesFolder(root), k.id, 'TYPE.md'); if (fs.existsSync(f) && Object.keys(fromHead(fs.readFileSync(f, 'utf8'))).length) return true; } } catch { /* none */ }
  try { for (const a of require('./workflows').agents(root)) if (Object.keys(fromHead(fs.readFileSync(path.join(root, a.file), 'utf8'))).length) return true; } catch { /* none */ }
  return false;
}

module.exports = { ARTS, LEVELS, DEFAULT, clean, cleanMap, own, set, fromHead, toHead, required, byAgent, check, verifyAtStop, shellWritten, wasRead, fileOf, any, linksOf, KEY };
