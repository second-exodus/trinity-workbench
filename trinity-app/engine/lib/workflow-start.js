'use strict';

const fs = require('fs'), path = require('path'), os = require('os');

/**
 * Workflows als Konsolen-Gruppen (entwicklung/design/workflow-konsolen.html, docs/workflow-konsolen.md).
 *
 * A workflow (lib/workflows.js) may carry how its roles start — in its head, for the team:
 *   start: { board: true, roles: { <node id>: { win: console | chat, tool, model, ctx: last | fixed | ask | new, wt, msg } } }
 * On the Konsolen-Board it is then a group with a switch. On: every console role starts as a console of its tool
 * (a card with wf and role), in its own Arbeitsstand when wt; next becomes an Übergabe, lead a line. Chat roles
 * come back for the page to open. Off: its consoles end, the cards go; the conversations stay remembered.
 *
 * Which conversation a role had lives with the person only (sessions exist on one machine):
 *   ~/.trinity/workflow-sessions.json   { "<project root>": { <workflow id>: { <node id>: { last, fixed, fixedFile, chat, history: [{ id, at }], started } } } }
 * `last` comes from the agent's hooks (POST /api/tools/pty/status with a session) via noteSession().
 * Going on in a conversation needs the agent's resumeArgs (templates.json → shell.agents); without them a role that ran
 * before goes on with continueArgs (the folder's latest), else it starts new.
 * A fixed conversation is given as its id or the path of its session file (Entwurf v2): the id is read from the file
 * name (Claude: <id>.jsonl, Codex: rollout-…-<uuid>.jsonl). sessionFiles() lists a tool's recent files for the page
 * (templates.json → shell.agents.<prog>.sessions: { dir, depth }; {cwdSlug} is the console's folder as Claude names it).
 */

const home = () => process.env.TRINITY_HOME || path.join(os.homedir(), '.trinity');
const file = () => require('./storage-names').sibling(home(), home(), 'workflow-sitzungen.json', 'workflow-sessions.json');
const isObj = v => !!v && typeof v === 'object' && !Array.isArray(v);
const keyOf = root => path.resolve(root);
const SES = /^[A-Za-z0-9_-]{8,100}$/;
const CHAT = /^[a-z0-9-]{8,64}$/;
const NODE = /^[A-Za-z0-9_-]{1,64}$/;
// default (Vorgabe): what the agent that delegates to this role in the team says (lib/delegates.js), else last
const WINS = ['console', 'chat'], CTXS = ['default', 'last', 'fixed', 'ask', 'new'];
const HISTORY = 8;
const MODEL = /^[\w.:/@-]{1,80}$/;

function all() { try { const d = JSON.parse(fs.readFileSync(file(), 'utf8')); return isObj(d) ? d : {}; } catch { return {}; } }
function write(d) { fs.mkdirSync(home(), { recursive: true }); fs.writeFileSync(file(), JSON.stringify(d, null, 2) + '\n'); }

/** What Trinity remembers for one role: { last, fixed, chat, history, started }. */
function mem(root, wf, node) {
  const r = ((all()[keyOf(root)] || {})[wf] || {})[node];
  if (!isObj(r)) return { last: '', fixed: '', fixedFile: '', chat: '', tool: '', history: [], started: false };
  return { last: SES.test(r.last || '') ? r.last : '', fixed: SES.test(r.fixed || '') ? r.fixed : '',
    fixedFile: SES.test(r.fixed || '') && typeof r.fixedFile === 'string' ? r.fixedFile.slice(0, 600) : '', chat: CHAT.test(r.chat || '') ? r.chat : '',
    tool: typeof r.tool === 'string' && /^[a-z0-9][a-z0-9-]{0,63}$/.test(r.tool) ? r.tool : '',
    history: (Array.isArray(r.history) ? r.history : []).filter(h => isObj(h) && SES.test(h.id || '')).slice(0, HISTORY).map(h => ({ id: h.id, at: String(h.at || '') })),
    started: r.started === true };
}
function remember(root, wf, node, patch) {
  if (!NODE.test(String(node))) return null;
  const d = all(), k = keyOf(root);
  const m = { ...mem(root, wf, node) };
  for (const [f, v] of Object.entries(patch || {})) m[f] = v;
  // a conversation that comes in also goes to the top of the history (the choice „Beim Start wählen“)
  if (patch && patch.last) m.history = [{ id: patch.last, at: new Date().toISOString() }, ...m.history.filter(h => h.id !== patch.last)].slice(0, HISTORY);
  ((d[k] ||= {})[wf] ||= {})[node] = m;
  write(d);
  return m;
}

/** A role's start, cleaned (also what lib/workflows.js keeps in the file). Unknown nodes drop. */
function cleanStart(s, nodes) {
  if (!isObj(s)) return null;
  const ids = new Set((nodes || []).map(n => n.id));
  const roles = {};
  for (const [id, r] of Object.entries(isObj(s.roles) ? s.roles : {})) {
    if (!ids.has(id) || !NODE.test(id) || !isObj(r)) continue;
    const o = {};
    if (WINS.includes(r.win)) o.win = r.win;
    if (typeof r.tool === 'string' && /^[a-z0-9][a-z0-9-]{0,63}$/.test(r.tool)) o.tool = r.tool;
    // a model name the program knows (any provider's; empty: as the agent or the program has it)
    if (typeof r.model === 'string' && MODEL.test(r.model.trim())) o.model = r.model.trim();
    // „Vorgabe“ is no own choice: nothing in the file
    if (CTXS.includes(r.ctx) && r.ctx !== 'default') o.ctx = r.ctx;
    if (r.wt === true) o.wt = true;
    const msg = String(r.msg ?? '').replace(/\r\n/g, '\n').trim().slice(0, 2000);
    if (msg) o.msg = msg;
    if (Object.keys(o).length) roles[id] = o;
  }
  const out = {};
  if (s.board === true) out.board = true;
  if (Object.keys(roles).length) out.roles = roles;
  return Object.keys(out).length ? out : null;
}

/** The console tools that are agents, with what each can do with a conversation. */
function agentTools(root) {
  const tools = require('./tools'), ptys = require('./tools-pty');
  const all = tools.read(root), cfg = tools.templates(root).shell;
  return all.tools.filter(t => t.kind === 'shell').map(t => ({ t, a: ptys.agentOf(cfg, t.cmd) })).filter(x => x.a)
    .map(({ t, a }) => ({ id: t.id, name: t.name || t.id, resume: Array.isArray(a.resumeArgs), cont: Array.isArray(a.continueArgs),
      pick: Array.isArray(a.resumeArgs) && (a.hooks === 'claude' || isObj(a.sessions)), files: isObj(a.sessions),
      model: Array.isArray(a.modelArgs), models: (Array.isArray(a.models) ? a.models : []).filter(m => typeof m === 'string' && MODEL.test(m)) }));
}

/** The id in a pasted id or a session file's path ('' when there is none). */
function idOf(v) {
  const base = String(v || '').trim().split(/[\\/]/).pop().replace(/\.jsonl?$/i, '');
  const uuid = base.match(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i);
  return uuid ? uuid[0] : SES.test(base) ? base : '';
}

/** A tool's recent session files (newest first, at most 30): { id, file, at, size }. */
function sessionFiles(root, toolId) {
  const tools = require('./tools'), ptys = require('./tools-pty');
  const t = tools.read(root).tools.find(x => x.id === String(toolId || '') && x.kind === 'shell');
  const a = t && ptys.agentOf(tools.templates(root).shell, t.cmd);
  if (!a || !isObj(a.sessions) || typeof a.sessions.dir !== 'string') return { ok: false, error: 'files' };
  const cwd = path.resolve(tools.dirOf(root, t) || root);
  const dir = a.sessions.dir.replace(/^~(?=[\\/]|$)/, os.homedir()).replace(/\{cwdSlug\}/g, cwd.replace(/[^A-Za-z0-9]/g, '-'));
  const depth = Math.min(4, Math.max(0, +a.sessions.depth || 0)), out = [];
  const walk = (d, n) => {
    let es = [];
    try { es = fs.readdirSync(d, { withFileTypes: true }); } catch { return; }
    for (const e of es) {
      const p = path.join(d, e.name);
      if (e.isDirectory() && n < depth) walk(p, n + 1);
      else if (e.isFile() && /\.jsonl$/i.test(e.name) && idOf(e.name)) { try { const st = fs.statSync(p); out.push({ id: idOf(e.name), file: p, at: st.mtime.toISOString(), size: st.size }); } catch { /* gone */ } }
    }
  };
  walk(dir, 0);
  out.sort((x, y) => y.at.localeCompare(x.at));
  return { ok: true, dir, files: out.slice(0, 30) };
}

/**
 * One role with its defaults: console of the first agent tool; its session as the role says, or „Vorgabe“ (default,
 * also when nothing is set): what the agent of this team that delegates to it says (lib/delegates.js), else the last one.
 *   dflt: lib/delegates.js teamDefault() for this role (null: no agent of the team delegates to it)
 */
function roleOf(wf, node, tl, dflt = null) {
  const r = ((wf.start || {}).roles || {})[node.id] || {};
  const tool = tl.find(x => x.id === r.tool) || tl[0] || null;
  const asked = CTXS.includes(r.ctx) ? r.ctx : 'default';
  let ctx = asked === 'default' ? (dflt ? dflt.mode : 'last') : asked;
  if (tool && !tool.resume && !tool.cont) ctx = 'new';
  if (ctx === 'ask' && !(tool && tool.pick)) ctx = 'last';
  if (ctx === 'fixed' && !(tool && tool.resume)) ctx = 'last';
  return { node: node.id, agent: node.agent, win: r.win === 'chat' ? 'chat' : 'console', tool: tool ? tool.id : '', model: tool && tool.model && r.model ? r.model : '',
    ctx, asked, ...(asked === 'default' && dflt ? { from: dflt.from, fromFixed: dflt.fixed } : {}), wt: r.wt === true, msg: r.msg || '', canResume: !!(tool && (tool.resume || tool.cont)), canPick: !!(tool && tool.pick) };
}

const consolesOf = (root, wfId) => {
  const board = require('./tools-board').read(root), run = new Set(require('./tools-pty').running());
  return Object.entries(board.cards).filter(([n, c]) => c.wf === wfId && run.has(n)).map(([n, c]) => ({ id: n, node: c.role || '' }));
};

/** The workflows that are groups on the board, with their roles and whether they are on. */
function state(root) {
  const wfs = require('./workflows').list(root).filter(w => w.start && w.start.board), tl = agentTools(root), st = require('./tools-pty').statuses();
  const known = require('./workflows').agents(root), D = require('./delegates');
  return { ok: true, tools: tl, workflows: wfs.map(wf => {
    const cons = consolesOf(root, wf.id);
    return { id: wf.id, name: wf.name, on: cons.length > 0,
      roles: wf.nodes.filter(n => NODE.test(n.id)).map(n => {
        const r = roleOf(wf, n, tl, D.teamDefault(root, wf, n, known)), m = mem(root, wf.id, n.id), c = cons.find(x => x.node === n.id);
        return { ...r, last: m.last, fixed: m.fixed, fixedFile: m.fixedFile, chat: m.chat, history: m.history, console: c ? c.id : '', status: c ? st[c.id] || '' : '' };
      }) };
  }) };
}

/** Cards laid out like the drawing: columns and rows of the nodes' x and y, below what lies on the board already. */
function layout(root, nodes) {
  const cards = Object.values(require('./tools-board').read(root).cards);
  const top = cards.reduce((m, c) => Math.max(m, (c.y || 0) + (c.h || 320)), 0) + (cards.length ? 60 : 40);
  const rank = (vals, gap) => { const s = [...new Set(vals)].sort((a, b) => a - b), out = []; for (const v of s) if (!out.length || v - out[out.length - 1] > gap) out.push(v); return v => out.filter(o => o <= v + gap).length - 1; };
  const col = rank(nodes.map(n => n.x), 60), row = rank(nodes.map(n => n.y), 40);
  return Object.fromEntries(nodes.map(n => [n.id, { x: 40 + Math.max(0, col(n.x)) * 560, y: top + Math.max(0, row(n.y)) * 380 }]));
}

/**
 * Switch a workflow on: every console role starts, chat roles come back to be opened.
 *   pick  { <node>: session id | '' } for roles with „Beim Start wählen“ ('' = new); missing ones → { error: 'pick', ask }
 */
function on(root, id, { pick = {}, boardId, cols = 120, rows = 30 } = {}) {
  const wf = require('./workflows').list(root).find(w => w.id === String(id || ''));
  if (!wf) return { ok: false, error: 'workflow' };
  const tools = require('./tools'), ptys = require('./tools-pty'), board = require('./tools-board');
  const all = tools.read(root);
  if (!all.dev) return { ok: false, error: 'dev' };
  if (consolesOf(root, wf.id).length) return { ok: true, already: true, ...state(root) };
  const tl = agentTools(root), cfg = tools.templates(root);
  // the board the page shows: only one that exists (a tool of kind board), else the cards lie on the first
  const onBoard = all.tools.some(x => x.kind === 'board' && x.id === String(boardId || '')) ? String(boardId) : undefined;
  const nodes = wf.nodes.filter(n => NODE.test(n.id));
  const known = require('./workflows').agents(root), D = require('./delegates');
  const roles = nodes.map(n => roleOf(wf, n, tl, D.teamDefault(root, wf, n, known)));
  pick = isObj(pick) ? pick : {};
  const ask = roles.filter(r => r.win === 'console' && r.ctx === 'ask' && !(r.node in pick));
  if (ask.length) return { ok: false, error: 'pick', ask: ask.map(r => { const f = sessionFiles(root, r.tool);
    return { node: r.node, agent: r.agent, tool: r.tool, history: mem(root, wf.id, r.node).history, files: f.ok ? f.files.slice(0, 10) : [] }; }) };
  const t = require('./i18n').forProject(root);
  const agentFile = name => (require('./workflows').agents(root).find(a => a.name === name) || {}).file || '';
  const grp = board.group(root, wf.name), at = layout(root, nodes.filter(n => roles.find(r => r.node === n.id && r.win === 'console')));
  const taken = new Set([...ptys.running(), ...Object.keys(board.read(root).cards)]);
  const freeName = tool => { for (let n = 1; n < 100; n++) { const k = n === 1 ? tool : tool + '~' + n; if (!taken.has(k)) { taken.add(k); return k; } } return ''; };
  const started = {}, chats = [], errors = [];
  for (const r of roles) {
    const m = mem(root, wf.id, r.node);
    if (r.win === 'chat') {
      const keep = r.ctx !== 'new' && m.chat && require('./ai-chats').one(m.chat).ok;
      chats.push({ node: r.node, agent: r.agent, id: keep ? m.chat : '', title: `${wf.name} · ${r.agent}`,
        prompt: keep ? '' : [t('wfs.prompt', { agent: r.agent, file: agentFile(r.agent), workflow: wf.name }), r.msg].filter(Boolean).join('\n\n') });
      continue;
    }
    const tool = tl.find(x => x.id === r.tool);
    if (!tool) { errors.push({ node: r.node, error: 'tool' }); continue; }
    const name = freeName(tool.id);
    if (!name) { errors.push({ node: r.node, error: 'full' }); continue; }
    let wt = null;
    if (r.wt) {
      wt = require('./tools-worktree').add(root, (cfg.worktrees.prefix || '') + 'wf-' + wf.id + '-' + r.node.toLowerCase());
      if (!wt.ok) { errors.push({ node: r.node, error: wt.error || 'worktree' }); continue; }
    }
    // which conversation: the fixed one, the one picked now, the last one; none → new (or the folder's latest, see above)
    // „Vorgabe“ fixed: the session chosen at the agent that delegates to this role (one source, lib/delegates.js)
    const ses = r.ctx === 'new' ? '' : r.ctx === 'fixed' ? (r.fromFixed || m.fixed || m.last) : r.ctx === 'ask' ? idOf(pick[r.node]) : m.last;
    let resume = false;
    if (ses && tool.resume) resume = ses;
    // no conversation known (a program without hooks never tells it): the folder's latest, once the role ran here before
    else if (r.ctx !== 'new' && !(r.ctx === 'ask' && !pick[r.node]) && tool.cont && m.started) resume = true;
    // a new conversation learns who it is, the others in the group, and how to hand off and talk (trinity_tool or a HANDOFF: line)
    const others = [...new Set(roles.filter(x => x.node !== r.node).map(x => x.agent))].join(', ');
    const prompt = resume ? '' : [t('wfs.prompt', { agent: r.agent, file: agentFile(r.agent), workflow: wf.name }), others ? t('wfs.howto', { roles: others }) : '', r.msg].filter(Boolean).join('\n\n');
    board.set(root, name, { grp, board: onBoard, wf: wf.id, role: r.node, resumeSession: resume, title: r.agent, x: at[r.node].x, y: at[r.node].y, w: 520, h: 320, dir: wt && wt.dir, branch: wt && wt.branch });
    const s = ptys.start(root, name, { cols, rows, prompt, resume, model: r.model });
    if (!s.ok) { board.drop(root, name); errors.push({ node: r.node, error: s.error || 'start' }); continue; }
    started[r.node] = name;
    remember(root, wf.id, r.node, { started: true });
  }
  // the drawing's connections between the consoles that run: next → Übergabe (typed, no Enter), lead → line
  for (const e of wf.edges) {
    const a = started[e.from], b = started[e.to];
    if (!a || !b || (e.type !== 'next' && e.type !== 'lead')) continue;
    // next: passed on only when the role hands off, and sent at once (entwicklung/design/konsolen-kommunikation.html)
    board.link(root, e.type === 'next' ? { a, b, kind: 'hand', what: 'answer', send: 'enter', when: 'handoff' } : { a, b, kind: 'line', label: t('wfs.leads') });
  }
  // a leader's card knows whom it leads: it may send them work, read their state and hears when one hands off
  const leads = {};
  for (const e of wf.edges) if (e.type === 'lead' && started[e.from] && started[e.to]) (leads[started[e.from]] ||= []).push(started[e.to]);
  for (const [name, ls] of Object.entries(leads)) board.set(root, name, { leads: ls });
  // T-QBSY: the team as a run in the lists (lib/agent-team-run.js, mode console); its end comes with off()
  let teamRun = null;
  try { teamRun = require('./agent-team-run').consoleOn(root, wf, started); } catch { /* the board works without it */ }
  return { ...state(root), ok: Object.keys(started).length > 0 || chats.length > 0, id: wf.id, group: grp, consoles: started, chats, errors, teamRun };
}

/** Switch it off: its consoles end (their conversations remembered), the cards go, Arbeitsstände stay. Working ones only with force. */
function off(root, id, { force = false } = {}) {
  const wfId = String(id || ''), ptys = require('./tools-pty'), board = require('./tools-board');
  const cons = consolesOf(root, wfId);
  if (!cons.length) return { ok: true, already: true, ...state(root) };
  const st = ptys.statuses();
  const busy = cons.filter(c => st[c.id] === 'work').map(c => c.id);
  if (busy.length && !force) return { ok: false, error: 'busy', ids: busy };
  for (const c of cons) {
    const ses = ptys.sessionOf(c.id);
    if (c.node && SES.test(ses)) remember(root, wfId, c.node, { last: ses });
    ptys.kill(c.id); require('./tools-links').forget(c.id); board.drop(root, c.id);
  }
  let teamRun = null;
  try { teamRun = require('./agent-team-run').consoleOff(root, wfId); } catch { /* the board works without it */ }
  return { ok: true, ids: cons.map(c => c.id), teamRun, ...state(root) };
}

/** A console's agent told its conversation (its hooks): kept as the role's last, when the console is a workflow's role. */
function noteSession(root, consoleId, session) {
  if (!SES.test(String(session || ''))) return;
  const c = require('./tools-board').card(root, consoleId);
  // a delegate's console (lib/delegates.js run): its session is the delegate's last one at that agent
  if (c && c.dlg && c.role) {
    const k = require('./delegates').memKey(c.dlg);
    if (mem(root, k, c.role).last !== session) remember(root, k, c.role, { last: String(session) });
    return;
  }
  if (!c || !c.wf || !c.role) return;
  const m = mem(root, c.wf, c.role);
  if (m.last !== session) remember(root, c.wf, c.role, { last: String(session) });
}

/** The person's own choices for a role: a fixed conversation, the chat it is bound to ('' takes it away). */
function setRole(root, { id, node, fixed, chat } = {}) {
  const wf = require('./workflows').list(root).find(w => w.id === String(id || ''));
  if (!wf || !wf.nodes.some(n => n.id === node)) return { ok: false, error: 'missing' };
  const patch = {};
  // an id, or the path of the session file (the id is in its name; the path is kept to show it)
  if (fixed !== undefined) {
    const v = String(fixed || '').trim(), sid = idOf(v);
    if (v && !sid) return { ok: false, error: 'session' };
    patch.fixed = sid; patch.fixedFile = sid && /[\\/]/.test(v) ? v.slice(0, 600) : '';
  }
  if (chat !== undefined) { if (chat && !CHAT.test(String(chat))) return { ok: false, error: 'chat' }; patch.chat = chat ? String(chat) : ''; }
  remember(root, wf.id, node, patch);
  return { ok: true, ...state(root) };
}

module.exports = { cleanStart, state, on, off, noteSession, setRole, mem, remember, file, roleOf, agentTools, idOf, sessionFiles, CTXS };
