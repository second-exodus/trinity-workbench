'use strict';

const fs   = require('node:fs');
const mkdirp = dir => fs.mkdirSync(dir, { recursive: true });
const path = require('node:path');

const { paths } = require('./paths.js');
const flows = require('./flows.js');

/**
 * Quellen for hooks: who reports that something happens, and which events it has. A hook picks
 * one or more sources and one event they share (engine/lib/hooks.js); Trinity writes it into each
 * source's file and engine/hook.js translates what the source sends and expects.
 *
 * A source describes its own format — the four things every hook documentation answers:
 *
 *   file     where the hooks go and what one entry looks like
 *              { path: ".devin/hooks.json", list: "hooks.{ereignis}", entry: { command: "{aufruf}" }, top: { version: 1 } }
 *              {aufruf} is Trinity's call, {matcher} the event's matcher (a key that stays empty goes);
 *              {argumente} instead is the call as a list (program "node" + args, no shell in between)
 *            root  optional: how the system names the project folder in a hook, e.g. "${CLAUDE_PROJECT_DIR}".
 *                  Then the call finds trinity.js from there, not from wherever the session has cd-ed to;
 *                  without it the call stays relative ("node trinity.js …")
 *   input    where in what the program sends each variable stands (a path; "a | b" tries a, then b)
 *              { command: "tool_info.command_line", file: "tool_info.file_path" }   (the old names befehl, datei … still work)
 *   block    how to say no: { exit: 2, reason: "stderr" } or { exit: 2, reason: "json", json: { … "{grund}" … } }
 *   context  how to give the AI text: null (not possible), { as: "text" } or { as: "json", json: { … "{text}" … } }
 *
 * Claude Code, Copilot and Cursor below are three such descriptions, filled in from their docs;
 * Git and Trinity are their own kind. The project adds its own, one folder each:
 *   <brain>/hooks/sources/<id>/SOURCE.md          (frontmatter: name, file, input, block, context, events)
 *   <brain>/hooks/sources/<id>/adapter.js         optional, when a description is not enough (write, read, answer)
 * On / off is per project: trinity-memory/project/config.json → hooks.sourcesOn / sourcesOff.
 * Where a built-in source writes is changeable too (the project may keep its AI files elsewhere):
 * hooks.paths.<id> = { path, local }; an own source keeps its path in its SOURCE.md.
 */

const ID = /^[a-z0-9][a-z0-9-]{0,63}$/;
const VAR = /^[a-z_][a-z0-9_]{0,30}$/;
const FILE = 'SOURCE.md';
const ADAPTER = 'adapter.js';

const slash = s => s.split(path.sep).join('/');
const line = s => String(s ?? '').replace(/\s+/g, ' ').trim();
const readJson = f => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return {}; } };
const isObj = v => v && typeof v === 'object' && !Array.isArray(v);

// Events several AI systems have: the same id everywhere, so one hook can serve them all.
// label: [de, en]
const SHARED = {
  'session-start': { label: ['Sitzung beginnt', 'Session starts'], vars: [], blocks: false },
  'prompt':        { label: ['du schreibst der KI', 'you write to the AI'], vars: ['input'], blocks: true },
  'before-shell':  { label: ['vor einem Shell-Befehl', 'before a shell command'], vars: ['command'], blocks: true },
  'after-shell':   { label: ['nach einem Shell-Befehl', 'after a shell command'], vars: ['command'], blocks: false },
  'before-write':  { label: ['vor Datei schreiben', 'before writing a file'], vars: ['file'], blocks: true },
  'after-write':   { label: ['nach Datei geändert', 'after a file changed'], vars: ['file'], blocks: false },
  'before-read':   { label: ['vor Datei lesen', 'before reading a file'], vars: ['file'], blocks: true },
  'before-mcp':    { label: ['vor einem MCP-Werkzeug', 'before an MCP tool'], vars: ['tool'], blocks: true },
  'stop':          { label: ['KI ist fertig', 'the AI is done'], vars: [], blocks: false },
  'subagent-stop': { label: ['ein Agent ist fertig', 'an agent is done'], vars: ['agent'], blocks: false },
};
const ev = (id, native, matcher = '', extra = {}) => ({ id, ...SHARED[id], native, matcher, ...extra });

// Claude-style tool events: the matcher picks the tool; after a tool, exit 2 shows the reason to the AI
const CLAUDE_TOOLS = { 'before-shell': ['PreToolUse', 'Bash|PowerShell'], 'after-shell': ['PostToolUse', 'Bash|PowerShell'], 'before-write': ['PreToolUse', 'Edit|MultiEdit|Write'],
  'after-write': ['PostToolUse', 'Edit|MultiEdit|Write'], 'before-read': ['PreToolUse', 'Read'], 'before-mcp': ['PreToolUse', 'mcp__.*'] };
const claudeEvents = () => [
  ev('session-start', 'SessionStart'), ev('prompt', 'UserPromptSubmit'),
  ...Object.entries(CLAUDE_TOOLS).map(([id, [n, m]]) => ev(id, n, m, n === 'PostToolUse' ? { tellExit: 2 } : {})),
  ev('stop', 'Stop'), ev('subagent-stop', 'SubagentStop'),
];
const claudeInput = {
  command: 'tool_input.command | toolArgs.command', file: 'tool_input.file_path | tool_input.filePath | tool_input.path | toolArgs.path | toolArgs.filePath',
  tool: 'tool_name | toolName', input: 'prompt', agent: 'agent_type | agentName', text: 'message',
};
const claudeContext = { as: 'json', json: { hookSpecificOutput: { hookEventName: '{ereignis}', additionalContext: '{text}' } }, textOn: ['SessionStart', 'UserPromptSubmit'] };

// Claude Code and Copilot run a hook in PowerShell on Windows, and PowerShell gives 1 for any failed program:
// a "no" (exit 2) would only be an error. "; exit $LASTEXITCODE" passes node's code on; in bash the
// variable is empty and a bare exit gives the last command's code as well.
const CALL = '{aufruf}; exit $LASTEXITCODE';

const BUILT_IN = [
  // Claude Code: exec form (command + args, no shell), so Claude Code itself puts the project folder in for
  // ${CLAUDE_PROJECT_DIR} — in Git Bash and in PowerShell alike — and node's exit code comes back unchanged.
  // A session that cd-ed into a subfolder still finds trinity.js.
  { id: 'claude', name: 'Claude Code', kind: 'ai', agents: true,
    file: { path: '.claude/settings.json', local: '.claude/settings.local.json', list: 'hooks.{ereignis}', entry: { matcher: '{matcher}', hooks: [{ type: 'command', command: 'node', args: '{argumente}' }] }, background: 'async', root: '${CLAUDE_PROJECT_DIR}' },
    input: claudeInput, block: { exit: 2, reason: 'stderr' }, context: claudeContext,
    events: [...claudeEvents(),
      { id: 'subagent-start', label: ['ein Agent startet', 'an agent starts'], native: 'SubagentStart', vars: ['agent'], blocks: false },
      { id: 'pre-compact', label: ['vor dem Zusammenfassen des Verlaufs', 'before the history is compacted'], native: 'PreCompact', vars: [], blocks: true },
      { id: 'notification', label: ['die KI meldet sich', 'the AI sends a notification'], native: 'Notification', vars: ['text'], blocks: false },
      { id: 'session-end', label: ['Sitzung endet', 'session ends'], native: 'SessionEnd', vars: [], blocks: false }] },
  // PascalCase event names: the Copilot CLI then sends the Claude payload (snake_case, Claude tool names)
  { id: 'copilot', name: 'Copilot', kind: 'ai',
    file: { path: '.github/hooks/trinity.json', own: true, top: { version: 1 }, list: 'hooks.{ereignis}', entry: { type: 'command', command: CALL, matcher: '{matcher}' } },
    input: claudeInput, block: { exit: 2, reason: 'stderr' }, context: claudeContext, events: claudeEvents() },
  { id: 'cursor', name: 'Cursor', kind: 'ai',
    file: { path: '.cursor/hooks.json', top: { version: 1 }, list: 'hooks.{ereignis}', entry: { command: '{aufruf}', matcher: '{matcher}' } },
    input: { command: 'command | tool_input.command', file: 'file_path | tool_input.file_path', tool: 'tool_name', input: 'prompt', agent: 'subagent_type | agent_type' },
    block: { exit: 2, reason: 'json', json: { permission: 'deny', user_message: '{grund}', agent_message: '{grund}' } },
    context: { as: 'json', json: { additional_context: '{text}' }, on: ['sessionStart', 'postToolUse', 'postToolUseFailure'] },
    events: [ev('session-start', 'sessionStart'), ev('prompt', 'beforeSubmitPrompt', '', { blockJson: { continue: false, user_message: '{grund}' } }),
      ev('before-shell', 'beforeShellExecution'), ev('after-shell', 'afterShellExecution'), ev('before-write', 'preToolUse', 'Write'), ev('after-write', 'afterFileEdit'),
      ev('before-read', 'beforeReadFile'), ev('before-mcp', 'beforeMCPExecution'), ev('stop', 'stop'), ev('subagent-stop', 'subagentStop')] },
  { id: 'git', name: 'Git', kind: 'git',
    events: [
      { id: 'pre-commit', label: ['vor dem Commit', 'before the commit'], native: 'pre-commit', vars: ['files', 'branch'], blocks: true },
      { id: 'commit-msg', label: ['Commit-Text prüfen', 'check the commit message'], native: 'commit-msg', vars: ['commit_text', 'branch'], blocks: true },
      { id: 'post-commit', label: ['nach dem Commit', 'after the commit'], native: 'post-commit', vars: ['branch'], blocks: false },
      { id: 'pre-push', label: ['vor dem Push', 'before the push'], native: 'pre-push', vars: ['target', 'branch'], blocks: true },
      { id: 'post-merge', label: ['nach Pull / Merge', 'after pull / merge'], native: 'post-merge', vars: ['branch'], blocks: false },
      { id: 'post-checkout', label: ['Branch gewechselt', 'branch switched'], native: 'post-checkout', vars: ['branch'], blocks: false }] },
  { id: 'trinity', name: 'Trinity', kind: 'trinity',
    events: [
      { id: 'task-created', label: ['Aufgabe angelegt', 'task created'], native: 'task-created', vars: ['task', 'title', 'status'], blocks: false },
      { id: 'task-moved', label: ['Aufgabe wechselt den Status', 'task changes status'], native: 'task-moved', vars: ['task', 'title', 'status'], blocks: false },
      // Phasen (lib/phases.js): the sections of a task type, one after another
      { id: 'task-phase', label: ['Aufgabe wechselt die Phase', 'task changes phase'], native: 'task-phase', vars: ['task', 'title', 'phase', 'from', 'by'], blocks: false },
      { id: 'task-checked', label: ['Phase geprüft: erfüllt', 'phase checked: fulfilled'], native: 'task-checked', vars: ['task', 'title', 'phase', 'result'], blocks: false },
      { id: 'task-check-open', label: ['Phase geprüft: noch nicht erfüllt', 'phase checked: not yet fulfilled'], native: 'task-check-open', vars: ['task', 'title', 'phase', 'result', 'attempt'], blocks: false },
      { id: 'task-fulfilled', label: ['Aufgabe erfüllt (Abschluss)', 'task fulfilled (final check)'], native: 'task-fulfilled', vars: ['task', 'title', 'result'], blocks: false },
      { id: 'saved', label: ['Konvention, Skill oder Agent gespeichert', 'convention, skill or agent saved'], native: 'saved', vars: ['kind', 'element', 'file'], blocks: false },
      { id: 'asset-placed', label: ['Artifact abgelegt', 'artifact placed'], native: 'asset-placed', vars: ['file', 'type', 'folder', 'container', 'task', 'session', 'title'], blocks: false }] },
];

// ── own sources ──

function dir(root) { return path.join(paths(root).hooksDir, 'sources'); }
const fileOf = (root, id) => path.join(dir(root), id, FILE);

function cleanEvent(e) {
  const label = line(Array.isArray(e?.label) ? e.label[0] : e?.label).slice(0, 80);
  const id = ID.test(String(e?.id || '')) ? e.id : flows.toTaskSlug(label).slice(0, 60);
  const vars = Array.isArray(e?.vars) ? [...new Set(e.vars.map(v => line(v).toLowerCase()).filter(v => VAR.test(v)))] : [];
  const out = { id, label, native: line(e?.native).slice(0, 60), matcher: line(e?.matcher).slice(0, 120), vars, blocks: !!e?.blocks };
  if (isObj(e?.blockJson)) out.blockJson = e.blockJson;
  if (Number.isInteger(e?.tellExit)) out.tellExit = e.tellExit;
  return out;
}

/** A source's description, cleaned: what is missing gets a safe default. */
function clean(input) {
  const f = isObj(input?.file) ? input.file : {};
  const file = {
    path: line(f.path).replace(/\\/g, '/').slice(0, 200),
    list: line(f.list || 'hooks.{ereignis}').slice(0, 120),
    entry: isObj(f.entry) ? f.entry : { command: '{aufruf}' },
    ...(isObj(f.top) && Object.keys(f.top).length ? { top: f.top } : {}),
    ...(line(f.root) ? { root: line(f.root).slice(0, 120) } : {}),
  };
  const input2 = {};
  for (const [k, v] of Object.entries(isObj(input?.input) ? input.input : {})) if (VAR.test(k) && line(v)) input2[k] = line(v).slice(0, 300);
  const b = isObj(input?.block) ? input.block : {};
  const block = { exit: Number.isInteger(b.exit) && b.exit >= 0 && b.exit < 256 ? b.exit : 2, reason: b.reason === 'json' ? 'json' : 'stderr', ...(b.reason === 'json' && isObj(b.json) ? { json: b.json } : {}) };
  const c = isObj(input?.context) ? input.context : null;
  const context = c && ['text', 'json'].includes(c.as) ? { as: c.as, ...(c.as === 'json' && isObj(c.json) ? { json: c.json } : {}) } : null;
  const events = (Array.isArray(input?.events) ? input.events : []).map(cleanEvent).filter(e => e.id && e.native);
  const seen = new Set();
  return { name: line(input?.name).slice(0, 60), description: line(input?.description).slice(0, 300), file, input: input2, block, context,
    events: events.filter(e => !seen.has(e.id) && seen.add(e.id)) };
}

function parse(src) {
  const text = String(src || '').replace(/^﻿/, '').replace(/\r\n/g, '\n');
  const m = /^---\n([\s\S]*?)\n---\n?/.exec(text);
  const head = {};
  if (m) for (const l of m[1].split('\n')) {
    const kv = /^([\w-]+):\s*(.*)$/.exec(l);
    if (kv) { try { head[kv[1]] = JSON.parse(kv[2]); } catch { head[kv[1]] = kv[2]; } }
  }
  return clean(head);
}

function render(s) {
  const x = clean(s);
  return ['---', ...['name', 'description', 'file', 'input', 'block', 'context', 'events'].map(k => `${k}: ${JSON.stringify(x[k])}`), '---', ''].join('\n');
}

function own(root) {
  let entries = [];
  try { entries = fs.readdirSync(dir(root), { withFileTypes: true }); } catch { return []; }
  return entries.filter(e => e.isDirectory() && ID.test(e.name) && fs.existsSync(fileOf(root, e.name)))
    .map(e => {
      const adapter = path.join(dir(root), e.name, ADAPTER);
      return { id: e.name, ...parse(fs.readFileSync(fileOf(root, e.name), 'utf8')), kind: 'ai', origin: 'own', file2: slash(path.relative(root, fileOf(root, e.name))),
        ...(fs.existsSync(adapter) ? { adapter: slash(path.relative(root, adapter)) } : {}) };
    });
}

// ── on / off ──

function hooksConfig(root) { return readJson(paths(root).projectConfigFile).hooks || {}; }

/** Off unless the project switched it on: Git (it changes core.hooksPath), and the AI systems the project does not use. */
function defaultOn(root, id) {
  let asst = 'claude-code';
  try { asst = JSON.parse(fs.readFileSync(paths(root).projectConfigFile, 'utf8')).aiAssistant || asst; } catch { /* default */ }
  if (id === 'claude' || id === 'trinity') return true;
  if (id === 'copilot') return asst === 'copilot';
  if (id === 'cursor') return asst === 'cursor';
  if (id === 'git') return false;
  return true; // an own source is on once it exists
}

function isOn(root, id, cfg = hooksConfig(root)) {
  if ((cfg.sourcesOn || []).includes(id)) return true;
  if ((cfg.sourcesOff || []).includes(id)) return false;
  return defaultOn(root, id);
}

function labelOf(e, lang) { return Array.isArray(e.label) ? (lang === 'de' ? e.label[0] : e.label[1] || e.label[0]) : e.label; }

/**
 * Every source: built-in ones first, own ones after; each with on, its events (label in the
 * language) and `target`, the file its hooks go to (for lists).
 */
function list(root, lang = 'en') {
  const cfg = hooksConfig(root);
  const brainRel = slash(path.relative(root, paths(root).brainDir));
  const moved = cfg.paths || {};
  const withPath = s => (s.file && moved[s.id] ? { ...s, defaultFile: s.file, file: { ...s.file, ...pick(moved[s.id]) } } : { ...s, defaultFile: s.file || null });
  const all = [...BUILT_IN.map(s => withPath({ ...s, origin: 'trinity' })), ...own(root).filter(o => !BUILT_IN.some(b => b.id === o.id))];
  return all.map(s => ({ ...s, on: isOn(root, s.id, cfg),
    target: s.kind === 'git' ? `${brainRel}/hooks/git/` : s.file ? s.file.path : '',
    events: s.events.map(e => ({ ...e, label: labelOf(e, lang), shared: !!SHARED[e.id] })) }));
}

const okPath = p => !!p && !path.isAbsolute(p) && !/^[a-z]:/i.test(p) && !p.split('/').includes('..');
const pick = o => { const out = {}; for (const k of ['path', 'local']) if (typeof o?.[k] === 'string' && okPath(o[k])) out[k] = o[k]; return out; };

/**
 * Change where a source writes its hooks: { path, local } relative to the project. A built-in
 * source keeps the change in the project config (back to its default = the entry goes away),
 * an own source in its SOURCE.md. → { ok, file } or { ok: false, error: 'target' | 'missing' }
 */
function setPath(root, id, to) {
  const s = list(root).find(x => x.id === id);
  if (!s || s.kind !== 'ai' || !s.file) return { ok: false, error: 'missing' };
  const want = {};
  for (const k of ['path', 'local']) {
    if (to?.[k] === undefined) continue;
    const v = line(to[k]).replace(/\\/g, '/');
    if (k === 'local' && !v) { want.local = ''; continue; }
    if (!okPath(v)) return { ok: false, error: 'target' };
    want[k] = v;
  }
  if (s.origin === 'own') {
    const cur = parse(fs.readFileSync(fileOf(root, id), 'utf8'));
    cur.file.path = want.path || cur.file.path;
    fs.writeFileSync(fileOf(root, id), render(cur), 'utf8');
    return { ok: true, file: fileOf(root, id) };
  }
  const def = BUILT_IN.find(b => b.id === id).file;
  const file = writeConfig(root, h => {
    const next = { ...((h.paths || {})[id] || {}), ...want };
    for (const k of Object.keys(next)) if (next[k] === (def[k] || '') || next[k] === undefined) delete next[k];
    h.paths = { ...(h.paths || {}) };
    if (Object.keys(next).length) h.paths[id] = next; else delete h.paths[id];
    if (!Object.keys(h.paths).length) delete h.paths;
  });
  return { ok: true, file };
}

function find(root, id, lang) { return list(root, lang).find(s => s.id === id) || null; }

/** The events every given source has (by id), labelled from the first. */
function common(root, ids, lang) {
  const srcs = ids.map(id => find(root, id, lang)).filter(Boolean);
  if (!srcs.length) return [];
  return srcs[0].events.filter(e => srcs.every(s => s.events.some(x => x.id === e.id)))
    .map(e => ({ ...e, blocks: srcs.every(s => s.events.find(x => x.id === e.id).blocks) }));
}

function writeConfig(root, mutate) {
  const file = paths(root).projectConfigFile;
  const cfg = readJson(file);
  const h = { ...(cfg.hooks || {}) };
  mutate(h);
  for (const k of Object.keys(h)) if (Array.isArray(h[k]) && !h[k].length) delete h[k];
  if (Object.keys(h).length) cfg.hooks = h; else delete cfg.hooks;
  mkdirp(path.dirname(file));
  fs.writeFileSync(file, JSON.stringify(cfg, null, 2) + '\n', 'utf8');
  return file;
}

function setOn(root, id, on) {
  if (!find(root, id)) return { ok: false, error: 'missing' };
  const file = writeConfig(root, h => {
    h.sourcesOn = (h.sourcesOn || []).filter(x => x !== id);
    h.sourcesOff = (h.sourcesOff || []).filter(x => x !== id);
    if (on !== defaultOn(root, id)) (on ? (h.sourcesOn = [...h.sourcesOn, id]) : (h.sourcesOff = [...h.sourcesOff, id]));
  });
  return { ok: true, file };
}

const hasCall = v => /\{(aufruf|argumente)\}/.test(JSON.stringify(v));

function save(root, input, { was = null } = {}) {
  const s = clean(input);
  if (!s.name) return { ok: false, error: 'name' };
  const p = s.file.path;
  if (!p || path.isAbsolute(p) || /^[a-z]:/i.test(p) || p.split('/').includes('..')) return { ok: false, error: 'target' };
  const id = was || flows.toTaskSlug(s.name).slice(0, 60);
  if (!ID.test(id)) return { ok: false, error: 'name' };
  if (!was && (BUILT_IN.some(b => b.id === id) || fs.existsSync(path.join(dir(root), id)))) return { ok: false, error: 'exists' };
  // without an adapter the description must say where Trinity's call goes
  if (!fs.existsSync(path.join(dir(root), id, ADAPTER)) && (!s.file.list.includes('{ereignis}') || !hasCall(s.file.entry))) return { ok: false, error: 'entry' };
  const file = fileOf(root, id);
  mkdirp(path.dirname(file));
  fs.writeFileSync(file, render(s), 'utf8');
  return { ok: true, id, file };
}

function remove(root, id) {
  if (!ID.test(id) || !fs.existsSync(fileOf(root, id))) return { ok: false, error: 'missing' };
  fs.rmSync(path.join(dir(root), id), { recursive: true, force: true });
  return { ok: true, file: fileOf(root, id) };
}

/** The adapter of an own source (write, read, answer), or null. */
function adapterOf(root, s) {
  if (!s || !s.adapter) return null;
  try { return require(path.resolve(root, s.adapter)); } catch { return null; }
}

module.exports = { list, find, common, isOn, setOn, setPath, save, remove, parse, render, clean, own, dir, fileOf, adapterOf, hooksConfig, writeConfig, SHARED, BUILT_IN, ID, ADAPTER };
