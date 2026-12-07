'use strict';

const fs   = require('node:fs');
const path = require('node:path');

const { paths } = require('./paths.js');
const run = require('./hook-run');

/**
 * Der Verlauf: what the AI really did in a session — which skills, rules, conventions and
 * modules it read, which MCP tools it used, which agents it started, which of Trinity's hooks
 * answered. Written by a silent entry Trinity puts next to its hooks (hook apply), one line
 * per event, on this machine only:
 *
 *   .cache/history/<session>.jsonl
 *   {"t":"2026-10-20T09:18:52.120Z","src":"claude","ev":"before-read","agent":"a7f3","type":"test-writer",
 *    "datei":"trinity-brain/skills/trinity-generate-tests/SKILL.md"}
 *
 * session() turns the lines into the tree the Live tab shows: the director (the main
 * conversation) and every agent with its steps; who started whom comes from the start call
 * (the Task / Agent tool) the starter made just before. Claude Code names the agent on every
 * call (agent_id); Copilot may; Cursor does not — then everything sits under the director.
 *
 * Recording never blocks and never fails what it records: every error is swallowed.
 * It records in every set-up project; config.json → verlauf.on: false switches it off.
 */

const ID_SAFE = /[^A-Za-z0-9._-]/g;
const MAX_TEXT = 300;

const dirOf = root => require('./storage-location').directory(root, 'history', path.join(root, '.cache'));
const slash = p => String(p || '').replace(/\\/g, '/');
const cut = s => { const t = String(s ?? '').replace(/\s+/g, ' ').trim(); return t.length > MAX_TEXT ? t.slice(0, MAX_TEXT) + '…' : t; };
const readJson = f => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return null; } };

/** On in every set-up project (one with a config.json) unless config.json → verlauf.on is false. */
function isOn(root) {
  const cfg = readJson(paths(root).projectConfigFile);
  return !!cfg && !(cfg.verlauf && cfg.verlauf.on === false);
}

/** The first value at one of the keys (a.b.c), top level or under tool_input. */
function pick(p, ...keys) {
  for (const k of keys) {
    let v = p;
    for (const part of k.split('.')) v = v && typeof v === 'object' ? v[part] : undefined;
    if (v !== undefined && v !== null && v !== '') return v;
  }
  return '';
}

/** A path from the AI, made relative to the project when it is inside. */
function relPath(root, p) {
  const s = slash(p);
  if (!s) return '';
  const abs = path.isAbsolute(s) ? s : path.join(root, s);
  const r = slash(path.relative(root, abs));
  return r.startsWith('..') ? s : r;
}

// ── what a path is ──

/**
 * classify(root, 'trinity-brain/skills/trinity-generate-tests/SKILL.md') → { art: 'skill', id: 'trinity-generate-tests' }
 * art: skill | rule | convention | agent | workflow | hook | module | task | doc | file
 */
// classify runs per line of a session (thousands at once): the folders are looked up at most once a second
let folders = { root: '', at: 0, p: null };
function folderPaths(root) {
  if (folders.root !== root || Date.now() - folders.at > 1000) folders = { root, at: Date.now(), p: paths(root) };
  return folders.p;
}

function classify(root, file) {
  const p = folderPaths(root);
  const r = slash(file);
  const under = dir => { const d = slash(path.relative(root, dir)); return r === d || r.startsWith(d + '/') ? r.slice(d.length + 1) : null; };
  const first = rest => rest.split('/')[0].replace(/\.md$/i, '');
  // a folder's REGISTRY.md, a template (_new-skill-template.md) or a shell variable ($s) is not an item
  const notItem = id => !id || /^registry$/i.test(id) || id.startsWith('_') || /[$%{}*]/.test(id);
  let rest;
  if ((rest = under(p.skillsDir)) !== null || (rest = under(p.claudeSkills)) !== null) return notItem(first(rest)) ? { art: 'file', id: r } : { art: 'skill', id: first(rest) };
  if ((rest = under(p.rulesDir)) !== null) return notItem(first(rest)) ? { art: 'file', id: r } : { art: 'rule', id: first(rest) };
  const item = (art, id, last = id) => (notItem(last) ? { art: 'file', id: r } : { art, id });
  if ((rest = under(p.conventionsDir)) !== null || (rest = under(path.join(p.claudeDir, 'conventions'))) !== null) { const id = rest.replace(/\/CONVENTION\.md$/i, '').replace(/\.md$/i, ''); return item('convention', id, id.split('/').pop()); }
  if ((rest = under(path.join(p.agentsDir, 'workflows'))) !== null) return item('workflow', first(rest));
  if ((rest = under(p.agentsDir)) !== null || (rest = under(path.join(p.claudeDir, 'agents'))) !== null) return item('agent', rest.split('/').pop().replace(/\.md$/i, ''));
  if ((rest = under(p.hooksDir)) !== null) return item('hook', first(rest));
  if ((rest = under(p.modulesDir)) !== null) { const id = rest.replace(/\/MODULE\.md$/i, ''); return item('module', id, id.split('/').pop()); }
  const task = /(?:^|\/)tasks\/(?:.*\/)?(T-[0-9A-Z]{4})(?:\/|$)/.exec(r);
  if (task) return { art: 'task', id: task[1] };
  if ((rest = under(path.join(p.memoryDir, 'docs'))) !== null) return { art: 'doc', id: rest };
  return { art: 'file', id: r };
}

/** Known library files a shell command opens (cat, type, Get-Content …): their paths, relative. */
function pathsInCommand(root, cmd) {
  const p = paths(root);
  const roots = [p.skillsDir, p.rulesDir, p.conventionsDir, p.agentsDir, p.modulesDir, p.claudeSkills, path.join(p.claudeDir, 'conventions')]
    .map(d => slash(path.relative(root, d)));
  const out = new Set();
  for (const tok of String(cmd || '').split(/[\s"'`;|&<>()]+/)) {
    const t = relPath(root, tok.replace(/^\.\//, ''));
    if (t && roots.some(d => t === d || t.startsWith(d + '/')) && /\.(md|json|ya?ml)$/i.test(t)) out.add(t);
  }
  return [...out];
}

// ── settings: config.json → verlauf { on, open } ──

const OPEN = ['never', 'session', 'agent'];

/** { on, open }: open = never | session (when a session starts) | agent (when an agent starts). */
function config(root) {
  const v = (readJson(paths(root).projectConfigFile) || {}).verlauf || {};
  return { on: v.on !== false, open: OPEN.includes(v.open) ? v.open : 'never' };
}

/** Write verlauf { on, open } into config.json; the other keys stay. → the file */
function setConfig(root, { on, open } = {}) {
  const file = paths(root).projectConfigFile;
  const cfg = readJson(file) || {};
  const v = { ...(cfg.verlauf || {}) };
  if (typeof on === 'boolean') { if (on) delete v.on; else v.on = false; }
  if (OPEN.includes(open)) { if (open === 'never') delete v.open; else v.open = open; }
  if (Object.keys(v).length) cfg.verlauf = v; else delete cfg.verlauf;
  fs.mkdirSync(path.join(file, '..'), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(cfg, null, 2) + '\n', 'utf8');
  return file;
}

/** Does this line ask for the Live screen, by the setting? */
function wantsOpen(root, line) {
  if (!line) return false;
  const { open } = config(root);
  if (open === 'session') return line.ev === 'session-start';
  if (open === 'agent') return line.ev === 'spawn' || line.ev === 'subagent-start';
  return false;
}

// ── recording ──

/**
 * One event as a line. `source` is the hook source (claude, copilot, cursor), `native` the
 * event name it called with, `payload` what it sent on stdin. → the line written, or null.
 */
function record(root, source, native, payload, { now = new Date() } = {}) {
  try {
    if (!isOn(root) || !source) return null;
    const p = payload || {};
    const session = String(pick(p, 'session_id', 'sessionId', 'conversation_id', 'conversationId') || 'ohne-sitzung').replace(ID_SAFE, '').slice(0, 80) || 'ohne-sitzung';
    const { event, vars } = run.normalize(source, native || p.hook_event_name || '', p, root);
    const tool = String(pick(p, 'tool_name', 'toolName') || '');
    const line = { t: now.toISOString(), src: source.id, ev: event || '', native: String(native || p.hook_event_name || '') };
    const agent = pick(p, 'agent_id', 'agentId');
    if (agent) line.agent = String(agent);
    const type = pick(p, 'agent_type', 'agentType', 'subagent_type');
    if (type) line.type = String(type);
    const parent = pick(p, 'parent_agent_id', 'parentAgentId');
    if (parent) line.parent = String(parent);
    if (tool) line.tool = tool;
    // an agent being started: the Task / Agent tool says which one
    if (/^(task|agent)$/i.test(tool)) {
      line.ev = 'spawn';
      line.starts = String(pick(p, 'tool_input.subagent_type', 'tool_input.agent', 'toolArgs.subagent_type') || 'agent');
      // the model the agent is started with, when the call names one (else its file or the session decides)
      const m = pick(p, 'tool_input.model', 'toolArgs.model');
      if (typeof m === 'string' && m) line.model = m.slice(0, 80);
      const d = pick(p, 'tool_input.description', 'toolArgs.description');
      if (d) line.text = cut(d);
    } else if (/^skill$/i.test(tool)) {
      line.ev = 'skill';
      line.skill = String(pick(p, 'tool_input.skill', 'tool_input.name', 'toolArgs.skill') || '');
    }
    // the model the session or agent runs with, when the tool sends it (Claude Code: session-start)
    if (line.ev !== 'spawn' && typeof p.model === 'string' && p.model) line.model = p.model.slice(0, 80);
    if (vars.file) line.datei = relPath(root, vars.file);
    if (vars.command) { line.befehl = cut(vars.command); const seen = pathsInCommand(root, vars.command); if (seen.length) line.liest = seen; }
    if (vars.tool && /^mcp/i.test(vars.tool)) line.mcp = vars.tool;
    const tp = pick(p, 'agent_transcript_path', 'transcript_path');
    if (tp && /^(subagent-stop|stop|session-end|session-start)$/.test(line.ev)) line.protokoll = slash(tp);
    write(root, session, line);
    return line;
  } catch { return null; }
}

/** The session that is running now: the newest recording written to in the last minutes and not ended — '' if none. */
const RUNNING_MS = 180000;
function running(root, now = Date.now()) {
  let best = '', at = 0;
  try {
    for (const f of fs.readdirSync(dirOf(root))) {
      if (!f.endsWith('.jsonl') || f === 'ohne-sitzung.jsonl') continue;
      const m = fs.statSync(path.join(dirOf(root), f)).mtimeMs;
      if (m > at && now - m < RUNNING_MS) { best = f.slice(0, -6); at = m; }
    }
  } catch { return ''; }
  if (!best) return '';
  const ls = lines(root, best);
  return ls.length && ls[ls.length - 1].ev === 'session-end' ? '' : best;
}

/**
 * What one of Trinity's hooks answered, next to the event that fired it — also when it only let things pass ('ok'),
 * so „Live zeigen“ on the board lights it up. Hooks without a session of their own (Git, Trinity's events) go into
 * the session that is running now.
 */
function noteHook(root, source, payload, hook, res) {
  try {
    if (!isOn(root) || !source) return null;
    const p = payload || {};
    const own = pick(p, 'session_id', 'sessionId', 'conversation_id', 'conversationId');
    const session = String(own || running(root) || 'ohne-sitzung').replace(ID_SAFE, '').slice(0, 80) || 'ohne-sitzung';
    const line = { t: new Date().toISOString(), src: source.id, ev: 'trinity-hook', hook: hook.id, name: hook.name,
      result: res.block ? 'block' : res.tell ? 'tell' : 'ok' };
    const agent = pick(p, 'agent_id', 'agentId');
    if (agent) line.agent = String(agent);
    const why = res.block || res.tell;
    if (why) line.text = cut(why);
    write(root, session, line);
    return line;
  } catch { return null; }
}

function write(root, session, line) {
  const dir = dirOf(root);
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
  fs.appendFileSync(path.join(dir, session + '.jsonl'), JSON.stringify(line) + '\n');
}

// ── reading ──

function lines(root, session) {
  const f = path.join(dirOf(root), String(session).replace(ID_SAFE, '') + '.jsonl');
  let text = '';
  try { text = fs.readFileSync(f, 'utf8'); } catch { return []; }
  return text.split(/\r?\n/).filter(Boolean).map(l => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean);
}

// one summary per session file, kept while the file keeps its size and change time (a finished session never changes;
// building every session's tree on each call took seconds)
const summaries = new Map();

/**
 * The sessions on this machine, newest first: { id, src, from, to, events, task }.
 * „ohne-sitzung“ is no session: it collects what fired while none ran (every commit's Git hooks, Trinity's own commits
 * too), so it was always the newest, never ended, and Live opened it every time (2026-11-26). Only `loose: true` (the
 * area board, which lights up a hook that just passed) still reads it.
 */
const LOOSE = 'ohne-sitzung';
function sessions(root, { loose = false } = {}) {
  let files = [];
  try { files = fs.readdirSync(dirOf(root)).filter(f => f.endsWith('.jsonl') && (loose || f !== LOOSE + '.jsonl')); } catch { return []; }
  return files.map(f => {
    const file = path.join(dirOf(root), f);
    let key = '';
    try { const st = fs.statSync(file); key = root + '|' + st.size + ':' + st.mtimeMs; } catch { /* read it anyway */ }
    const hit = key && summaries.get(file);
    if (hit && hit.key === key) return { ...hit.value };
    const id = f.slice(0, -6), ls = lines(root, id);
    const s = build(root, ls);
    const value = { id, src: ls[0] ? ls[0].src : '', from: ls[0] ? ls[0].t : '', to: ls.length ? ls[ls.length - 1].t : '', events: ls.length, task: s.task, agents: s.agents.length - 1,
      ended: !!ls.length && ls[ls.length - 1].ev === 'session-end' };
    if (key) summaries.set(file, { key, value });
    return { ...value };
  }).sort((a, b) => String(b.to).localeCompare(String(a.to)));
}

/** One session as a tree. → { id, task, agents: [{ id, name, parent, from, to, done, steps: [...] }] } */
function session(root, id) { return { id, ...build(root, lines(root, id)) }; }

const DIRECTOR = 'director';

/** A line → the step the Live tab shows, or null for lines that are only bookkeeping. */
function stepOf(root, l) {
  const base = { t: l.t };
  if (l.ev === 'skill') return { ...base, art: 'skill', id: l.skill, via: 'aufruf' };
  if (l.ev === 'before-read' && l.datei) return { ...base, ...classify(root, l.datei), datei: l.datei, via: 'lesen' };
  if (l.ev === 'before-shell' || l.ev === 'after-shell') {
    // a task moved by the AI (node trinity.js task move T-142 4-review)
    const mv = /\btask\s+move\s+(T-[0-9A-Za-z]{4})\s+("[^"]+"|\S+)/.exec(l.befehl || '');
    if (mv) return l.ev === 'before-shell' ? { ...base, art: 'task-move', id: mv[1].toUpperCase(), to: mv[2].replace(/^"|"$/g, '') } : null;
    if (!l.liest) return l.ev === 'before-shell' ? { ...base, art: 'shell', id: l.befehl || '' } : null;
    return l.liest.map(d => ({ ...base, ...classify(root, d), datei: d, via: 'shell' }));
  }
  if (l.ev === 'after-write' && l.datei) return { ...base, art: 'write', id: l.datei, of: classify(root, l.datei) };
  if (l.ev === 'before-mcp' && l.mcp) { const m = /^mcp__([^_]+(?:_[^_]+)*?)__(.+)$/.exec(l.mcp); return { ...base, art: 'mcp', id: m ? m[1] : l.mcp, tool: m ? m[2] : '' }; }
  if (l.ev === 'trinity-hook') return { ...base, art: 'hook', id: l.hook, name: l.name, result: l.result, text: l.text || '' };
  return null;
}

/**
 * Lines → agents with steps. The director is the main conversation (calls without agent).
 * A spawn waits in its starter's queue until an agent of that type starts (subagent-start);
 * Copilot's parentAgentId wins when it is sent.
 */
function build(root, ls) {
  const agents = new Map([[DIRECTOR, { id: DIRECTOR, name: 'Director', parent: null, from: ls[0] ? ls[0].t : '', to: '', done: false, steps: [], model: '' }]]);
  const pending = [];   // { by, type, text, step }
  const agentOf = l => (l.agent && agents.has(l.agent) ? l.agent : l.agent ? ensure(l.agent, l.type, l) : DIRECTOR);
  function ensure(id, type, l) {
    let parent = l.parent && agents.has(l.parent) ? l.parent : null;
    let spawn = null;
    if (!parent) {
      const i = pending.findIndex(x => x.type === type);
      const j = i >= 0 ? i : pending.findIndex(x => x.type === 'agent');
      if (j >= 0) { spawn = pending.splice(j, 1)[0]; parent = spawn.by; }
    }
    agents.set(id, { id, name: type || 'agent', parent: parent || DIRECTOR, from: l.t, to: '', done: false, steps: [], model: (spawn && spawn.step.model) || l.model || '' });
    if (spawn) spawn.step.agent = id;
    return id;
  }
  let task = '';
  for (const l of ls) {
    if (l.ev === 'subagent-start' && l.agent) { if (!agents.has(l.agent)) ensure(l.agent, l.type, l); continue; }
    if (l.ev === 'subagent-stop' && l.agent) {
      // a stop nobody started and nobody spawned is the tool's own helper (Claude Code runs some after Stop), not an agent of the session
      if (!agents.has(l.agent) && !l.parent && !pending.length) continue;
      const a = agents.get(l.agent) || agents.get(ensure(l.agent, l.type, l)); a.to = l.t; a.done = true; continue;
    }
    if (l.ev === 'stop' || l.ev === 'session-end') { const d = agents.get(DIRECTOR); d.to = l.t; if (l.ev === 'session-end') d.done = true; continue; }
    // a spawn belongs to the one who starts; the agent it starts is filled in when it starts
    if (l.ev === 'spawn') {
      const by = l.agent && agents.has(l.agent) ? l.agent : l.agent ? ensure(l.agent, l.type, l) : DIRECTOR;
      const step = { t: l.t, art: 'start', id: l.starts, text: l.text || '', agent: '', model: l.model || '' };
      agents.get(by).steps.push(step);
      pending.push({ by, type: l.starts, step });
      continue;
    }
    if (l.model && !l.agent && !agents.get(DIRECTOR).model) agents.get(DIRECTOR).model = l.model;
    const s = stepOf(root, l);
    if (!s) continue;
    const a = agents.get(agentOf(l));
    for (const st of Array.isArray(s) ? s : [s]) {
      a.steps.push(st);
      if (!task && (st.art === 'task' || st.art === 'task-move' || (st.of && st.of.art === 'task'))) task = st.of ? st.of.id : st.id;
    }
    a.to = l.t;
  }
  return { task, agents: [...agents.values()] };
}

/** What an agent used, counted: { skill: { 'trinity-generate-tests': 1 }, mcp: { playwright: 2 }, hook: { id: { ok, tell, block } } }. */
function used(agent) {
  const out = {};
  for (const s of agent.steps) {
    if (['skill', 'rule', 'convention', 'module', 'agent', 'workflow', 'doc'].includes(s.art)) { out[s.art] = out[s.art] || {}; out[s.art][s.id] = (out[s.art][s.id] || 0) + 1; }
    if (s.art === 'start') { out.agent = out.agent || {}; out.agent[s.id] = (out.agent[s.id] || 0) + 1; }
    if (s.art === 'mcp') { out.mcp = out.mcp || {}; out.mcp[s.id] = (out.mcp[s.id] || 0) + 1; }
    if (s.art === 'hook') { out.hook = out.hook || {}; const h = out.hook[s.id] = out.hook[s.id] || { ok: 0, tell: 0, block: 0 }; h[s.result] = (h[s.result] || 0) + 1; }
  }
  return out;
}

/** The events Trinity records, per shared event id; plus the start and skill calls (Claude-style tools). */
const EVENTS = ['session-start', 'before-read', 'before-shell', 'before-mcp', 'after-write', 'subagent-start', 'subagent-stop', 'stop', 'session-end'];
const TOOL_MATCHER = 'Task|Agent|Skill';

/**
 * The consoles of the board as one session (Live › Aktuell): every console is an agent named by its role, under the
 * console it got its work from (a hand-over, a delegation, „leitet“); its own sub-agents hang under it as before.
 *   consoles: [{ name, role, session, parent }]  (parent = the console it got work from, '' = the board)
 * → { id: 'board', board: true, boardName, members, …build } — the director is the board itself.
 */
function boardSession(root, consoles, boardName = '') {
  const key = n => 'k:' + n;
  const merged = [];
  for (const c of consoles) {
    for (const l of lines(root, c.session)) {
      if (!l.agent) merged.push({ ...l, agent: key(c.name), type: c.role || c.name, ...(c.parent ? { parent: key(c.parent) } : {}) });
      else merged.push({ ...l, agent: key(c.name) + ':' + l.agent, parent: l.parent ? key(c.name) + ':' + l.parent : key(c.name) });
    }
  }
  merged.sort((a, b) => String(a.t).localeCompare(String(b.t)));
  return { id: 'board', board: true, boardName, members: consoles.map(c => c.session), ...build(root, merged) };
}

module.exports = { boardSession, config, setConfig, wantsOpen, OPEN, record, noteHook, running, sessions, session, lines, build, classify, pathsInCommand, used, isOn, dirOf, EVENTS, TOOL_MATCHER, DIRECTOR };
