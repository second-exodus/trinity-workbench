'use strict';

const crypto = require('node:crypto');
const path = require('node:path');

/**
 * What a background agent may do (Darf) and the Loop-Guard — pure functions, no files, no processes.
 * Used by engine/agent-run-hook.js (Claude's PreToolUse during an agent run) and by the tests;
 * the Loop-Guard is meant for every AI session later as well (task T-AL6J, step S2).
 *
 *   kindOf(tool)                       read | write | commands | network | mcp | free | other
 *   decide(def, call, { cwd, extra })  { decision: allow | deny | ask, kind, what, reason }
 *   guard(state, call, opts)           { state, verdict: ok | warn | stop, reason }
 *
 * def.may: { read, write, commands, network } each 'on' | 'ask' | 'off'. A push is never allowed, a write
 * outside the agent's own folder (the worktree, cwd) never; 'always' lists what the person allowed for good
 * ("Bash npx playwright test" allows every command that starts with it).
 */

const READ = new Set(['Read', 'Glob', 'Grep', 'LS', 'NotebookRead']);
const WRITE = new Set(['Edit', 'Write', 'MultiEdit', 'NotebookEdit']);
const COMMANDS = new Set(['Bash', 'PowerShell', 'BashOutput', 'KillShell', 'KillBash']);
const NETWORK = new Set(['WebFetch', 'WebSearch']);
// the agent's own bookkeeping: always fine, nothing leaves the run
const FREE = new Set(['TodoWrite', 'Task', 'Agent', 'Skill', 'ToolSearch', 'ExitPlanMode']);

function kindOf(tool) {
  const t = String(tool || '');
  if (READ.has(t)) return 'read';
  if (WRITE.has(t)) return 'write';
  if (COMMANDS.has(t)) return 'commands';
  if (NETWORK.has(t)) return 'network';
  if (FREE.has(t)) return 'free';
  if (/^mcp__/.test(t)) return 'mcp';
  return 'other';
}

const VALUES = ['on', 'ask', 'off'];
const val = v => (VALUES.includes(v) ? v : 'ask');

/** The words a person reads for a call: the command, the file, the address — else the input as JSON. */
function whatOf(call, cwd) {
  const ti = (call && call.input) || {};
  const file = ti.file_path || ti.notebook_path || ti.path;
  if (typeof ti.command === 'string') return ti.command.trim();
  if (typeof file === 'string' && file) {
    const abs = path.resolve(cwd || '.', file);
    const rel = path.relative(cwd || '.', abs);
    return (rel.startsWith('..') || path.isAbsolute(rel) ? abs : rel).split(path.sep).join('/');
  }
  if (typeof ti.url === 'string') return ti.url;
  if (typeof ti.query === 'string') return ti.query;
  try { return JSON.stringify(ti).slice(0, 400); } catch { return ''; }
}

const PUSH = /(^|[\s;&|(])git(\s+-[^\s]+(\s+[^\s-][^\s]*)?)*\s+push\b/;

/** Is the file inside one of the folders (the worktree, the run's outbox)? */
function inside(file, dirs) {
  const abs = path.resolve(file);
  return dirs.some(d => { const r = path.relative(path.resolve(d), abs); return r === '' || (!r.startsWith('..') && !path.isAbsolute(r)); });
}

/** Allowed for good: "Bash npx playwright test" → a Bash call whose command starts with "npx playwright test". */
function always(def, tool, what) {
  for (const a of def.always || []) {
    const s = String(a).trim();
    const i = s.indexOf(' ');
    const t = i < 0 ? s : s.slice(0, i), rest = i < 0 ? '' : s.slice(i + 1).trim();
    if (t === tool && (!rest || what === rest || what.startsWith(rest + ' ') || what.startsWith(rest))) return true;
  }
  return false;
}

function decide(def, call, { cwd = '.', extra = [] } = {}) {
  const tool = String((call && call.tool) || '');
  const kind = kindOf(tool);
  const what = whatOf(call, cwd);
  const may = (def && def.may) || {};
  if (kind === 'commands' && PUSH.test(' ' + what)) return { decision: 'deny', kind, what, reason: 'push' };
  if (kind === 'write') {
    const ti = call.input || {};
    const file = ti.file_path || ti.notebook_path || '';
    if (file && !inside(path.resolve(cwd, file), [cwd, ...extra])) return { decision: 'deny', kind, what, reason: 'outside' };
  }
  // only the skills the agent was given (none named: all)
  if (tool === 'Skill' && Array.isArray(def.skills) && def.skills.length) {
    const name = String((call.input || {}).skill || (call.input || {}).name || '');
    if (!def.skills.includes(name)) return { decision: 'deny', kind: 'skill', what: name, reason: 'skill' };
  }
  if (kind === 'free') return { decision: 'allow', kind, what, reason: '' };
  // Trinity's own MCP server is the project's library; other servers reach out of the run → ask
  // an MCP server: Trinity's own may; a chosen one by its own setting (mcpMay), else on; any other asks
  const server = kind === 'mcp' ? tool.split('__')[1] || '' : '';
  const mcpV = server === 'trinity' ? 'on' : (def.mcpMay || {})[server] || ((def.mcp || []).includes(server) ? 'on' : 'ask');
  const v = kind === 'mcp' ? mcpV : kind === 'other' ? 'ask' : val(may[kind]);
  if (v === 'on') return { decision: 'allow', kind, what, reason: '' };
  if (v === 'off') return { decision: 'deny', kind, what, reason: 'off' };
  if (always(def, tool, what)) return { decision: 'allow', kind, what, reason: 'always' };
  return { decision: 'ask', kind, what, reason: '' };
}

// ── Loop-Guard ──

const keyOf = call => {
  let s = '';
  try { s = String(call.tool) + '\n' + JSON.stringify(call.input || {}); } catch { s = String(call.tool); }
  return crypto.createHash('sha256').update(s).digest('hex').slice(0, 16);
};

/**
 * One more call. Stuck is: the same call (tool and input) `same` times in a row, or two or three calls taking turns
 * (A-B-A-B-A-B) over `window` calls. The first time it warns (the call is refused with a reason, the AI can change
 * course), the second time it stops the run. state: { recent: [keys], warned: bool }.
 */
function guard(state, call, { same = 3, window = 6 } = {}) {
  const st = { recent: Array.isArray(state && state.recent) ? state.recent.slice(-40) : [], warned: !!(state && state.warned) };
  const k = keyOf(call);
  st.recent.push(k);
  const r = st.recent;
  let stuck = '';
  if (r.length >= same && r.slice(-same).every(x => x === k)) stuck = 'same';
  else if (r.length >= window) {
    const w = r.slice(-window);
    for (const p of [2, 3]) {
      if (window % p) continue;
      if (new Set(w.slice(0, p)).size === p && w.every((x, i) => x === w[i % p])) { stuck = 'cycle'; break; }
    }
  }
  if (!stuck) return { state: st, verdict: 'ok', reason: '' };
  if (!st.warned) { st.warned = true; st.recent = []; return { state: st, verdict: 'warn', reason: stuck }; }
  return { state: st, verdict: 'stop', reason: stuck };
}

module.exports = { kindOf, decide, guard, whatOf, keyOf, inside, VALUES, PUSH };
