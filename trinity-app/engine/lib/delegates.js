'use strict';

/**
 * Delegierte (docs/agent-teams.md, entwicklung/design/teams-delegation.html): to whom an agent may hand work,
 * and in which session each of them works.
 *
 * In the agent's head, neutral for every AI (lib/workflows.js saveAgent, lib/agents.js renders it per AI):
 *   delegates: [planner, coder, tester]
 *   delegate-sessions: {coder: fixed, tester: last}        (missing = new)
 *     new    a fresh session each time: the AI starts the delegate as its own subagent
 *     last   it goes on in its last session  ┐ no AI can continue a subagent in a given session, so these run
 *     fixed  always in one chosen session    ┘ through Trinity: trinity_tool delegate (run below)
 *
 * The concrete session stays with the person (sessions exist on one machine), next to the agent teams' roles:
 *   ~/.trinity/workflow-sitzungen.json   { "<project root>": { "@agent:<agent>": { <delegate>: { last, fixed, fixedFile, tool, started } } } }
 */

const MODES = ['new', 'last', 'fixed'];
const ID = /^[a-z0-9][a-z0-9-]{0,63}$/;
const isObj = v => !!v && typeof v === 'object' && !Array.isArray(v);
/** Where the private sessions of an agent's delegates are kept (a key no agent team id can have). */
const memKey = agent => '@agent:' + agent;

/** A map written in the head ({coder: fixed} or JSON), as an object. */
function parseMap(v) {
  if (isObj(v)) return v;
  const s = String(v ?? '').trim();
  if (!s) return {};
  try { const j = JSON.parse(s); if (isObj(j)) return j; } catch { /* YAML flow style */ }
  const out = {};
  for (const part of s.replace(/^\{|\}$/g, '').split(',')) {
    const m = part.match(/^\s*["']?([^:"']+?)["']?\s*:\s*["']?([^"']*?)["']?\s*$/);
    if (m) out[m[1].trim()] = m[2].trim();
  }
  return out;
}
const listOf = v => (Array.isArray(v) ? v : typeof v === 'string' && v.trim() ? v.replace(/^\[|\]$/g, '').split(',') : [])
  .map(x => String(x).trim().replace(/^["']|["']$/g, '')).filter(Boolean);

/** Clean delegates and their sessions: known names only once, never the agent itself; a session only for a delegate. */
function clean(delegates, sessions, self = '') {
  const list = [...new Set(listOf(delegates).map(x => x.toLowerCase()).filter(x => ID.test(x) && x !== self))].slice(0, 40);
  const map = parseMap(sessions), out = {};
  for (const d of list) if (MODES.includes(map[d]) && map[d] !== 'new') out[d] = map[d];
  return { delegates: list, sessions: out };
}

/** What an agent's head says: { delegates, sessions } (sessions: only last and fixed; missing = new). */
function fromMeta(meta = {}, self = '') {
  return clean(meta.delegates, meta['delegate-sessions'], self || String(meta.name || ''));
}
/** The session of one delegate: new · last · fixed. */
const modeOf = (d, name) => (d.sessions[name] || 'new');

/** The two lines for the head ('' = leave the line out). */
function headValues({ delegates, sessions }) {
  const s = Object.entries(sessions || {}).filter(([k]) => (delegates || []).includes(k));
  return { delegates: delegates && delegates.length ? `[${delegates.join(', ')}]` : '', sessions: s.length ? `{${s.map(([k, v]) => `${k}: ${v}`).join(', ')}}` : '' };
}

/**
 * Circles among the delegates: the paths that lead from an agent back to itself.
 *   graph  { <agent>: [delegates] }   (lib/workflows.js agents() gives each agent its delegates)
 *   name, list: the agent being edited and what it would delegate to now
 */
function circles(graph, name, list) {
  const g = { ...graph, [name]: list || graph[name] || [] }, out = [];
  const walk = (at, pathSoFar) => {
    for (const next of g[at] || []) {
      if (next === name) { out.push([...pathSoFar, name]); continue; }
      if (pathSoFar.includes(next) || out.length >= 5) continue;
      walk(next, [...pathSoFar, next]);
    }
  };
  walk(name, [name]);
  return out;
}

/**
 * The part of the prompt every AI reads (English, like every puzzle): whom it may hand work to, and how.
 *   subagents: the AI can start subagents itself (Claude, Copilot); false: a plain section (Codex, Cursor …)
 */
function section(name, d, { subagents = true } = {}) {
  if (!d.delegates.length) return '';
  const call = to => `\`trinity_tool { do: "delegate", agent: "${name}", to: "${to}", text: "<the task>" }\``;
  const lines = ['## Delegates', '', `Hand work only to these agents: ${d.delegates.map(x => '`' + x + '`').join(', ')}. Do not start other agents.`, ''];
  for (const x of d.delegates) {
    const m = modeOf(d, x);
    if (m === 'new') lines.push(subagents ? `- \`${x}\`: start it as your own subagent; it begins with a new session each time.`
      : `- \`${x}\`: a new session each time. Hand it over with ${call(x)} (Trinity opens it as its own console).`);
    else if (m === 'last') lines.push(`- \`${x}\`: it goes on in its last session. Always hand work over with ${call(x)}${subagents ? ', never as a subagent' : ''}.`);
    else lines.push(`- \`${x}\`: it always works in its fixed session. Always hand work over with ${call(x)}${subagents ? ', never as a subagent' : ''}.`);
  }
  if (d.delegates.some(x => modeOf(d, x) !== 'new') || !subagents) lines.push('', 'Trinity opens the delegate as its own console on the board, in its session, and types the task in. When it is done, it hands its result back to your console.');
  return `${lines.join('\n')}\n`;
}

// ── the private part: which session a delegate has, on this machine ──

const ws = () => require('./workflow-start');
function mem(root, agent, delegate) { return ws().mem(root, memKey(agent), delegate); }

/** The person's choice of a fixed session for one delegate: its id or the path of its session file ('' takes it away). */
function setFixed(root, { agent, delegate, fixed, tool } = {}) {
  const a = require('./workflows').agents(root).find(x => x.name === String(agent || ''));
  if (!a) return { ok: false, error: 'missing' };
  if (!(a.delegates || []).includes(String(delegate || ''))) return { ok: false, error: 'delegate' };
  const v = String(fixed || '').trim(), sid = ws().idOf(v);
  if (v && !sid) return { ok: false, error: 'session' };
  const patch = { fixed: sid, fixedFile: sid && /[\\/]/.test(v) ? v.slice(0, 600) : '' };
  if (typeof tool === 'string' && ID.test(tool)) patch.tool = tool;
  ws().remember(root, memKey(a.name), delegate, patch);
  return { ok: true, ...sessionsOf(root, a.name) };
}

/** An agent's delegates with what is remembered for each: { delegates: [{ name, mode, fixed, fixedFile, last }] }. */
function sessionsOf(root, agent) {
  const a = require('./workflows').agents(root).find(x => x.name === String(agent || ''));
  if (!a) return { delegates: [] };
  const d = { delegates: a.delegates || [], sessions: a.delegateSessions || {} };
  return { delegates: d.delegates.map(x => { const m = mem(root, a.name, x); return { name: x, mode: modeOf(d, x), fixed: m.fixed, fixedFile: m.fixedFile, last: m.last, tool: m.tool || '' }; }) };
}

/**
 * The session a delegate brings into an agent team (the role's „Vorgabe“): the agent in the same team that delegates
 * to it says how. → { from, mode, fixed } or null when no agent of the team delegates to it.
 */
function teamDefault(root, wf, node, known) {
  const agents = known || require('./workflows').agents(root);
  const others = (wf.nodes || []).filter(n => n.id !== node.id).map(n => agents.find(a => a.name === n.agent)).filter(Boolean);
  const from = others.find(a => (a.delegates || []).includes(node.agent));
  if (!from) return null;
  const mode = (from.delegateSessions || {})[node.agent] || 'new';
  return { from: from.name, mode, fixed: mode === 'fixed' ? mem(root, from.name, node.agent).fixed : '' };
}

/**
 * trinity_tool delegate: an agent hands work to one of its delegates. The delegate opens as its own console on the
 * board (the caller's group), in its session — the fixed one, the last one, or new — and gets the task; a console of it
 * that runs already gets the task through its queue (lib/tools-messages.js, never into a working console). An Übergabe
 * „bei Übergabe“ leads back to the caller's console, so the result comes back when the delegate hands off.
 *   b: { agent, to, text, console (the caller's, from TRINITY_CONSOLE) }
 */
function run(root, b = {}, emit = () => 0) {
  const ptys = require('./tools-pty'), board = require('./tools-board'), tools = require('./tools'), M = require('./tools-messages');
  const t = require('./i18n').forProject(root);
  const me = String(b.console || ''), mine = me && ptys.running().includes(me) ? board.card(root, me) || {} : null;
  const agentName = String(b.agent || (mine && mine.title) || '').trim().toLowerCase();
  const to = String(b.to || '').trim().toLowerCase(), text = String(b.text || '').trim().slice(0, 7000);
  const known = require('./workflows').agents(root);
  const a = known.find(x => x.name === agentName);
  if (!a) return { ok: false, error: 'agent' };
  if (!(a.delegates || []).includes(to)) return { ok: false, error: 'delegate', delegates: a.delegates || [] };
  if (!known.some(x => x.name === to)) return { ok: false, error: 'delegate-gone' };
  if (!text) return { ok: false, error: 'empty' };
  const mode = (a.delegateSessions || {})[to] || 'new';
  const all = tools.read(root);
  if (!all.dev) return { ok: false, error: 'dev' };
  const m = mem(root, a.name, to);
  const ask = [t('dlg.task', { from: a.name }), text, t('dlg.back')].join('\n\n');

  // a console of this delegate runs already: the task waits in its queue (it is typed in when the console is free)
  const cards = board.read(root).cards, run = new Set(ptys.running());
  const there = Object.entries(cards).find(([n, c]) => c.dlg === a.name && c.role === to && run.has(n));
  if (there && mode !== 'new') {
    const r = M.enqueue(root, { grp: there[1].grp || M.groupOf(root, me), kind: 'hand', from: mine ? me : '', to: there[0], text: ask, enter: true });
    if (mine) board.link(root, { a: there[0], b: me, kind: 'hand', what: 'answer', send: 'enter', when: 'handoff' });
    emit('tool', { board: true });
    return { ok: r.ok, console: there[0], session: mode, queued: M.waiting(there[0]) };
  }

  // the tool: the caller's own program when it is an agent, else the one the fixed session came from, else the first
  const tl = ws().agentTools(root);
  const tool = tl.find(x => mine && x.id === ptys.toolOf(me)) || tl.find(x => x.id === m.tool) || tl[0];
  if (!tool) return { ok: false, error: 'tool' };
  const ses = mode === 'fixed' ? (m.fixed || m.last) : mode === 'last' ? m.last : '';
  if (mode === 'fixed' && !m.fixed) return { ok: false, error: 'no-fixed' };
  let resume = false;
  if (ses && tool.resume) resume = ses;
  else if (mode !== 'new' && tool.cont && m.started) resume = true;
  const name = ptys.nextName(tool.id);
  if (!name) return { ok: false, error: 'full' };
  const grp = (mine && mine.grp) || board.group(root, t('dlg.group', { agent: a.name }));
  const at = mine ? { x: (mine.x || 0) + (mine.w || 520) + 40, y: (mine.y || 0) } : { x: 40, y: 40 };
  const file = (known.find(x => x.name === to) || {}).file || '';
  // a new session learns who it is; one going on knows it already
  const prompt = resume ? ask : [t('dlg.prompt', { agent: to, file, from: a.name }), ask].join('\n\n');
  board.set(root, name, { grp, board: mine && mine.board, dlg: a.name, role: to, resumeSession: resume, title: to, x: at.x, y: at.y, w: 520, h: 320 });
  const s = ptys.start(root, name, { cols: 120, rows: 30, prompt, resume });
  if (!s.ok) { board.drop(root, name); return { ok: false, error: s.error || 'start' }; }
  ws().remember(root, memKey(a.name), to, { started: true, ...(tool.id !== m.tool ? { tool: tool.id } : {}) });
  // the result comes back: an Übergabe from the delegate to the caller, only when it hands off
  if (mine) board.link(root, { a: name, b: me, kind: 'hand', what: 'answer', send: 'enter', when: 'handoff' });
  emit('tool', { open: name, board: true });
  return { ok: true, console: name, session: mode, resumed: !!resume, back: !!mine };
}

module.exports = { MODES, clean, fromMeta, modeOf, headValues, circles, section, parseMap, mem, memKey, setFixed, sessionsOf, teamDefault, run };
