import { reactive, markRaw } from 'vue';
import { api } from './api.js';
import { t, I18n } from './i18n.js';
import { app, show } from './store.js';
import { chime } from './chimes.js';

/**
 * Die Werkzeuge beside Trinity's chat (design entwicklung/design/werkzeuge.html; server engine/lib/tools*.js).
 * The list sits under the chats (components/ToolsList.js); a click opens the tool in the dock below the
 * conversation (components/ToolDock.js) — a console, the editor, a page — or starts a program outside.
 * The dock can be dragged; dragged to the top it fills the chat, and a fixed tab „Trinity“ brings her back.
 *
 * What stays per person in this browser: which tools are open, the dock's height, whether Trinity reads along.
 * Consoles keep running on the server when the dock folds or the page reloads.
 * A console tool may have several consoles: the tabs are named like the tool (`powershell`) and, for each further
 * one, `powershell~2` — the same names the server uses (engine/lib/tools-pty.js).
 */

const VIEW = 'trinity-tools-view';

export const tools = reactive({
  ready: false, error: '',
  list: [], dev: false, aiRun: false, aiFree: false, pty: false, key: '', templates: [], files: {}, hidden: [],
  running: [],      // consoles running on the server, by name (tool id or tool id~n)
  open: [], active: '', shown: false, h: 300, max: false,
  read: true,       // Trinity reads the open tool along with the next question
  here: false,      // the dock is on screen (the Trinity page), not only remembered
  edit: null,       // a file the editor should show: { id, path, n } (openInEditor, Trinity's trinity_tool open)
  // Konsolen-Board (components/ToolBoard.js, design entwicklung/design/konsolen-board.html)
  view: 'tabs',     // 'tabs' | 'board' — how the dock shows its consoles
  board: '',        // the board shown (a tool of kind board); a console belongs to one (its card's board, else the first)
  status: {},       // console name → work | wait | done | shell | limit (engine/lib/tools-pty.js)
  limits: {},       // console name → { until, pool } while it is at its limit (ToolLimit.js, the line above the board)
  cards: {},        // console name → { x, y, w, h, grp, board, dir, branch, task, title }
  workflows: [], workflowTools: [], chatWorkflows: {},
  groups: [],       // [{ id, name }]
  links: [],        // Verbindungen: [{ id, a, b, kind: line | hand, label, what, text, send }] (engine/lib/tools-links.js)
  kids: {},         // console → its Unter-Agenten [{ key, name, what, st }] (Claude's hooks)
  flowing: {},      // link id → animation key for the latest successful handover
  waiting: {},
  messages: {},
  agents: [],       // program names that are agents (templates.json → shell.agents)
  worktrees: { prefix: 'trinity/', dir: '' },
  waitSound: 'holz', // the tone when a console starts waiting (Einstellungen › Entwicklermodus; aus = none)
  waitNote: false,   // and a system message when Trinity is not in front
  // Sprechen in Konsolen (components/ToolTerm.js, design entwicklung/design/konsolen-sprechen.html)
  talk: { on: true, key: 'Tab', send: 'send' },   // the key starts the recording and sends it; send | insert
  talking: '',      // the console that records right now (only one: there is one microphone)
  adding: null,     // the form „Neue Konsole“ is open: { tool?, task?, group? }
  closing: null,    // a console with its own Arbeitsstand asks before it ends: { id, files?, error? }
  fit: 0,           // bumps when the board should show all its cards („Alle zeigen“)
  focus: 0,         // bumps when the board should show tools.active large (status pill, a task's „Konsole zeigen“)
});

// what an open tool shows right now (ToolEditor, ToolTerm register it): id → () => ({ path?, text })
const providers = markRaw(new Map());
export function provide(id, fn) { if (fn) providers.set(id, fn); else providers.delete(id); }

function restoreView() {
  try {
    const v = JSON.parse(localStorage.getItem(VIEW) || '{}');
    for (const k of ['open', 'active', 'shown', 'h', 'max', 'read', 'view', 'board']) if (v[k] !== undefined) tools[k] = v[k];
  } catch { /* a fresh view */ }
  if (tools.shown && narrow()) tools.max = true;
}
export function saveView() {
  try { localStorage.setItem(VIEW, JSON.stringify({ open: tools.open, active: tools.active, shown: tools.shown, h: tools.h, max: tools.max && !narrow(), read: tools.read, view: tools.view, board: tools.board })); } catch { /* not kept */ }   // on a phone a tool always fills the screen: not kept for the PC
}

function apply(r) {
  if (!r || !Array.isArray(r.tools)) return;
  tools.list = r.tools; tools.dev = !!r.dev; if (r.waitSound) tools.waitSound = r.waitSound; if ('waitNote' in r) tools.waitNote = !!r.waitNote; if (r.talk) tools.talk = r.talk; tools.aiRun = !!r.aiRun; tools.aiFree = !!r.aiFree; tools.pty = !!r.pty; tools.templates = r.templates || [];
  tools.files = r.files || {}; tools.hidden = r.hidden || [];
  if (Array.isArray(r.running)) tools.running = r.running;
  if (r.key) tools.key = r.key;
  applyBoard(r);
  // what is no longer there (or locked again) leaves the dock
  const ok = new Set(r.tools.filter(x => !x.locked && x.kind !== 'extern').map(x => x.id));
  tools.open = tools.open.filter(id => ok.has(baseOf(id)) && (id === baseOf(id) || (toolOf(id) || {}).kind === 'shell'));
  if (!tools.open.includes(tools.active)) tools.active = tools.open[tools.open.length - 1] || '';
  if (!tools.open.length && !(tools.view === 'board' && curBoard())) { tools.shown = false; tools.max = false; }
}

export async function loadTools() {
  if (!tools.ready) restoreView();
  try { apply(await api.tools()); tools.error = ''; } catch (e) { tools.error = String(e.message || e); }
  tools.ready = true;
  saveView();
}

/** The tool a tab belongs to: powershell~2 → powershell. */
export const baseOf = id => String(id || '').split('~')[0];
const numOf = id => +String(id || '').split('~')[1] || 1;
export const toolOf = id => tools.list.find(x => x.id === baseOf(id)) || null;
/** A tab's name: the tool's, a further console with its number (PowerShell 2). */
export function labelOf(id) {
  const x = toolOf(id), name = x ? x.name : baseOf(id);
  return numOf(id) > 1 ? t('tl.nth', { name, n: numOf(id) }) : name;
}
/** Is one of the tool's consoles running (the dot in the list)? */
export const runsAny = id => tools.running.some(r => baseOf(r) === id);
/** The tools the list shows: a console only in developer mode. */
export const visibleTools = () => tools.list.filter(x => !x.locked && !x.remote);   // a Server-Workspace's tool only through its card

/** A phone: no room for the conversation and a tool at once — a tool fills the screen, back is the Trinity tab (app.css, 760px). */
export function narrow() { return matchMedia('(max-width: 760px)').matches; }
// turned to a phone with a tool open: it fills the screen there too
matchMedia('(max-width: 760px)').addEventListener('change', e => { if (e.matches && tools.shown) tools.max = true; });

export async function openTool(id) {
  const x = toolOf(id);
  if (!x || x.locked) return { ok: false };
  if (x.kind === 'extern') return launch(id);
  if (x.kind === 'board') { await openBoard(x.id); return { ok: true }; }
  if (x.kind !== 'shell') id = x.id;
  // the list opens the tool: a tab of it that is open already, else its first console
  if (id === x.id && !tools.open.includes(id)) id = tools.open.find(o => baseOf(o) === x.id) || id;
  if (!tools.open.includes(id)) tools.open.push(id);
  if (x.kind === 'shell') claim(id);
  tools.active = id; tools.shown = true;
  if (narrow()) tools.max = true;
  // the board shows consoles only: the editor or a page opens as a tab; a console shows large on the board
  if (x.kind !== 'shell') tools.view = 'tabs'; else if (tools.view === 'board') tools.focus++;
  saveView();
  return { ok: true };
}

/**
 * A file of the project in the editor: the first editor tool whose folder holds it opens and shows it (the folders
 * on the way unfold). False when none can (no editor, outside its folder, not a text file, too big): the caller
 * then does what it did before.
 */
export async function openInEditor(projectPath) {
  const f = await readText(projectPath);
  if (!f) return false;
  await openTool(f.id);
  tools.edit = { id: f.id, path: f.path, n: Date.now() };
  return true;
}

/**
 * A text file of the project, read the editor's way (inside an editor tool's folder, text only, not too big, with
 * this page's key): { id, path (in that editor), text } or null. The stage shows files from the chat with it.
 */
export async function readText(projectPath) {
  const p = String(projectPath || '').replace(/\\/g, '/').replace(/^\/+/, '');
  if (!p) return null;
  if (!tools.ready) await loadTools();
  for (const x of visibleTools().filter(t => t.kind === 'editor')) {
    // the editor's folder as part of the project: {project} or {project}/sub
    const dir = String(x.dir || '{project}').replace(/\\/g, '/').replace(/\/+$/, '');
    if (dir !== '{project}' && !dir.startsWith('{project}/')) continue;
    const sub = dir.slice('{project}'.length).replace(/^\//, '');
    if (sub && !p.startsWith(sub + '/')) continue;
    const rel = sub ? p.slice(sub.length + 1) : p;
    let r; try { r = await api.toolGet('fs/read', { id: x.id, path: rel }, tools.key); } catch { r = null; }
    if (r && r.ok) return { id: x.id, path: r.path, text: r.text };
  }
  return null;
}

/** Trinity opened or closed a tool (live event "tool"): the dock follows; a new console makes the list load again. */
export async function onToolEvent(e) {
  if (!e) return;
  await loadTools();
  if (e.board) {
    await loadWorkflowStarts();
    if (tools.view === 'board' && tools.shown) {
      for (const wf of tools.workflows) for (const { console: id } of wf.roles) {
        if (id && !tools.open.includes(id)) tools.open.push(id);
      }
      saveView();
    }
  }
  // a console Trinity made for the board (trinity_tool new): shown there
  if (e.open && e.board && !narrow()) { tools.view = 'board'; tools.max = true; tools.board = boardOf(e.open); }
  if (e.open) { await openTool(e.open); if (e.path && toolOf(e.open)?.kind === 'editor') tools.edit = { id: baseOf(e.open), path: String(e.path), n: Date.now() }; if (app.screen !== 'home' || app.homeTab !== 'ai') { app.homeTab = 'ai'; if (app.screen !== 'home') show('home'); } }
  if (e.close && tools.open.includes(e.close)) {
    tools.open = tools.open.filter(x => x !== e.close);
    if (tools.active === e.close) tools.active = tools.open[tools.open.length - 1] || '';
    if (!tools.open.length) { tools.shown = false; tools.max = false; }
    saveView();
  }
}

/** One more console of a console tool, as its own tab (the lowest number no tab and no console has). */
export function newConsole(id) {
  const x = toolOf(id);
  if (!x || x.kind !== 'shell') return { ok: false };
  const taken = new Set([...tools.open, ...tools.running]);
  let name = x.id;
  for (let n = 2; taken.has(name) && n < 100; n++) name = x.id + '~' + n;
  if (taken.has(name)) return { ok: false };
  const at = tools.open.findLastIndex(o => baseOf(o) === x.id);
  tools.open.splice(at < 0 ? tools.open.length : at + 1, 0, name);
  claim(name);
  tools.active = name; tools.shown = true;
  if (narrow()) tools.max = true;
  saveView();
  return { ok: true, id: name };
}

/** Closing a tab ends its console; folding the dock does not. A console with its own Arbeitsstand asks first (keep or remove). */
export async function closeTool(id, how = null) {
  const card = tools.cards[id];
  if (!how && card && card.dir && (toolOf(id) || {}).kind === 'shell') { tools.closing = { id }; return; }
  if (how && card) {
    let r; try { r = await api.toolPost('console/close', { id, remove: how === 'remove' }, tools.key); } catch { r = { ok: false, error: 'net' }; }
    if (!r.ok) { tools.closing = { id, error: r.error, files: r.files || [] }; return; }
    applyBoard(r);
  }
  tools.closing = null;
  tools.open = tools.open.filter(x => x !== id);
  if (tools.active === id) tools.active = tools.open[tools.open.length - 1] || '';
  if (!tools.open.length && tools.view !== 'board') { tools.shown = false; tools.max = false; }
  saveView();
  const x = toolOf(id);
  if (x && x.kind === 'shell') {
    // its card goes too (console/close); the Arbeitsstand was handled above
    if (!how) { try { applyBoard(await api.toolPost('console/close', { id }, tools.key)); } catch { /* gone anyway */ } }
    tools.running = tools.running.filter(r => r !== id); delete tools.status[id];
    if (card?.wf) void loadWorkflowStarts();
  }
}

// ── Konsolen-Board ──

function applyBoard(r) {
  if (!r) return;
  if (r.waiting) applyWaiting(r.waiting);
  if (r.board) { tools.cards = r.board.cards || {}; tools.groups = r.board.groups || []; if (Array.isArray(r.board.links)) tools.links = r.board.links; }
  if (r.kids) tools.kids = { ...r.kids };
  if (r.status) tools.status = { ...r.status };
  if (r.limits) tools.limits = { ...r.limits };
  if (Array.isArray(r.agents)) tools.agents = r.agents;
  if (r.worktrees) tools.worktrees = r.worktrees;
}

/** A console's status changed (live event "tool-status", or its own WebSocket). */
export function onToolStatus(e) {
  if (!e || !e.id) return;
  if (tools.waiting[e.id] && e.st !== 'work') refreshWaiting();
  if (e.st === 'ended') {
    delete tools.status[e.id];
    delete tools.limits[e.id];
    tools.running = tools.running.filter(x => x !== e.id);
    if (tools.cards[e.id]?.wf) {
      tools.open = tools.open.filter(id => id !== e.id);
      if (tools.active === e.id) tools.active = tools.open.at(-1) || '';
      saveView();
      void loadWorkflowStarts();
    }
    return;
  }
  const was = tools.status[e.id];
  tools.status[e.id] = e.st;
  if (e.st === 'limit') tools.limits[e.id] = { until: e.until || '', pool: !!e.pool };
  else delete tools.limits[e.id];
  if (e.st === 'wait' && was && was !== 'wait') waited(e.id, e.at);
}

// ── a console waits for the person: a tone, and with Trinity not in front a system message ──

let audio = null;
/** The tone chosen for a waiting console (core/chimes.js). */
export function waitTone() {
  if (tools.waitSound === 'aus') return;
  try { audio = audio || new AudioContext(); if (audio.state === 'suspended') audio.resume().catch(() => {}); chime(audio, null, tools.waitSound, { volume: .6 }); } catch { /* no sound here */ }
}
function waited(id, at) {
  if (!tools.dev) return;
  // several Trinity tabs hear the same event: the first one that notes it here sounds, the others stay quiet
  const key = 'trinity-wait-' + id, mark = String(at || '');
  try { if (mark && localStorage.getItem(key) === mark) return; localStorage.setItem(key, mark); } catch { /* sound anyway */ }
  waitTone();
  if (!tools.waitNote || !('Notification' in window) || Notification.permission !== 'granted') return;
  if (document.visibilityState === 'visible' && document.hasFocus()) return;
  const card = tools.cards[id] || {};
  try {
    const n = new Notification(t('tb.note.title', { name: card.title || labelOf(id) }), { body: t('tb.note.body'), tag: key });
    n.onclick = () => { window.focus(); n.close(); if (!narrow()) { tools.view = 'board'; tools.max = true; tools.board = boardOf(id); } showConsole(id); app.homeTab = 'ai'; if (app.screen !== 'home') show('home'); };
  } catch { /* the browser does not show it */ }
}

/** Is the tool's program an agent (Claude, Copilot …): its consoles have a status and start in their own Arbeitsstand. */
export function isAgent(x) {
  if (!x || x.kind !== 'shell') return false;
  const prog = String(x.cmd || '').split(/[\\/]/).pop().replace(/\.(exe|cmd|bat|ps1)$/i, '').toLowerCase();
  return tools.agents.includes(prog);
}

/** The boards (tools of kind board): each shows its own consoles; consoles run only in developer mode with node-pty. */
export const boards = () => tools.pty ? visibleTools().filter(x => x.kind === 'board') : [];
/** The board shown: the one chosen last, else the first. */
export const curBoard = () => { const bs = boards(); return bs.find(b => b.id === tools.board) || bs[0] || null; };
/** The board a console lies on: its card's, else the first board. */
export function boardOf(id) {
  const bs = boards(), b = (tools.cards[id] || {}).board;
  return bs.some(x => x.id === b) ? b : bs[0] ? bs[0].id : '';
}
/** A console opened while a board shows (and not yet on one): it lies on that board. */
function claim(id) {
  const b = curBoard();
  if (!b || tools.view !== 'board' || (tools.cards[id] || {}).board) return;
  tools.cards[id] = { ...(tools.cards[id] || {}), board: b.id };
  saveBoard();
}
/** The consoles the board shows: the open console tabs that lie on it. */
export const boardIds = () => { const b = curBoard(); return b ? tools.open.filter(id => (toolOf(id) || {}).kind === 'shell' && boardOf(id) === b.id) : []; };
/** The consoles of one board that run (the list's count) and wait (its dot). */
export const runsOn = bid => tools.running.filter(id => (toolOf(id) || {}).kind === 'shell' && boardOf(id) === bid);

/** How many consoles do what (the pills above the board). */
export function counts() {
  const c = { work: 0, wait: 0, done: 0 };
  for (const id of boardIds()) { const s = tools.status[id]; if (s in c) c[s]++; }
  return c;
}

let saveT = 0;
/** The cards' layout and the groups, a moment after the last change (~/.trinity/tools-board.json). */
export function saveBoard() {
  clearTimeout(saveT);
  saveT = setTimeout(async () => {
    const cards = {};
    for (const [id, c] of Object.entries(tools.cards)) cards[id] = { x: c.x, y: c.y, w: c.w, h: c.h, grp: c.grp || '', board: c.board || '' };
    try { const r = await api.toolPost('board', { cards, groups: tools.groups }, tools.key); if (r.ok) applyBoard({ board: r }); } catch { /* next change */ }
  }, 400);
}

/** A line or an Übergabe between two consoles (link: { a, b, kind, what, send, label, text }). */
export async function addLink(link) {
  try { const r = await api.toolPost('board/link', { link }, tools.key); if (r.ok) applyBoard(r); return r; } catch { return { ok: false, error: 'net' }; }
}
export async function dropLink(id) {
  try { const r = await api.toolPost('board/unlink', { id }, tools.key); if (r.ok) applyBoard(r); return r; } catch { return { ok: false, error: 'net' }; }
}
const HAND_BEAM = 900;
let handRun = 0;
/** A successful handover restarts its beam and briefly labels the target. */
export function onToolHand(e) {
  if (!e?.ok) return;
  if (Number.isFinite(e.waiting)) applyWaiting({ ...tools.waiting, [e.b]: e.waiting });
  const link = tools.links.find(l => l.kind === 'hand' && l.a === e.a && l.b === e.b);
  if (!link) return;
  const run = ++handRun;
  tools.flowing[link.id] = run;
  setTimeout(() => {
    if (tools.flowing[link.id] === run) delete tools.flowing[link.id];
  }, HAND_BEAM + 50);
}
export function onToolKids(e) { if (e && e.id) tools.kids = { ...tools.kids, [e.id]: e.kids || [] }; }

let waitingVersion = 0, waitingTimer;
const messageRequests = new Map();
function applyWaiting(waiting) {
  waitingVersion++;
  tools.waiting = waiting;
}
function refreshWaiting() {
  waitingVersion++;
  if (waitingTimer) return;
  // The live event can be emitted before the queue mutation has finished.
  waitingTimer = setTimeout(() => {
    waitingTimer = null;
    void loadBoardMessages('');
  }, 0);
}

function mergeMessages(base, updates) {
  const byId = new Map(base.map(m => [m.id, m]));
  for (const m of updates) byId.set(m.id, m);
  return [...byId.values()].sort((a, b) => a.at.localeCompare(b.at));
}

export function onToolMsg(e) {
  if (!e?.group || !e.msg?.id) return;
  tools.messages[e.group] = mergeMessages(tools.messages[e.group] || [], [e.msg]);
  refreshWaiting();
}

export async function loadBoardMessages(group) {
  const request = Symbol();
  messageRequests.set(group, request);
  const version = waitingVersion;
  const before = new Map((tools.messages[group] || []).map(m => [m.id, m]));
  try {
    const r = await api.toolGet('messages', { group }, tools.key);
    if (r.ok && messageRequests.get(group) === request) {
      if (r.waiting && waitingVersion === version) applyWaiting(r.waiting);
      if (group) {
        const updates = (tools.messages[group] || []).filter(m => before.get(m.id) !== m);
        tools.messages[group] = mergeMessages(r.messages || [], updates);
      }
    }
    return r;
  } catch { return { ok: false, error: 'net' }; }
  finally { if (messageRequests.get(group) === request) messageRequests.delete(group); }
}

export async function sendBoardMessage(group, to, text) {
  try {
    const r = await api.toolPost('messages/send', { group, to, text }, tools.key);
    if (r.ok) {
      // A live delivery can arrive before the POST's initial queued record.
      tools.messages[group] = mergeMessages(r.msgs || [], tools.messages[group] || []);
      void loadBoardMessages(group);
    }
    return r;
  } catch { return { ok: false, error: 'net' }; }
}

/** One more group: its id. */
export async function newGroup(name) {
  try { const r = await api.toolPost('board/group', { name }, tools.key); if (r.ok) { applyBoard(r); return r.id; } } catch { /* none */ }
  return '';
}

/**
 * The form „Neue Konsole“: { tool, branch?, task?, group?, groupName? } → the console starts on the server (its own
 * Arbeitsstand, its task as the first input), then shows as a tab and a card.
 */
export async function startConsole(opts) {
  const b = curBoard();
  let r; try { r = await api.toolPost('console/new', { board: b ? b.id : '', ...opts }, tools.key); } catch { r = { ok: false, error: 'net' }; }
  if (!r.ok) return r;
  applyBoard(r);
  if (!tools.running.includes(r.id)) tools.running.push(r.id);
  if (!tools.open.includes(r.id)) tools.open.push(r.id);
  tools.active = r.id; tools.shown = true; tools.adding = null;
  if (narrow()) tools.max = true;
  saveView();
  return r;
}

let workflowRequest = 0;
function applyWorkflowStarts(r) {
  if (Array.isArray(r.workflows)) tools.workflows = r.workflows;
  if (Array.isArray(r.tools)) tools.workflowTools = r.tools;
}

export async function loadWorkflowStarts() {
  const request = ++workflowRequest;
  try {
    const r = await api.toolGet('workflows', {}, tools.key);
    if (r.ok && request === workflowRequest) applyWorkflowStarts(r);
  } catch { /* keep the last state */ }
}

export async function workflowRoleHistory(id) {
  if (!tools.key) await loadTools();
  return api.toolGet('workflows/role', { id }, tools.key);
}

export async function workflowSessionFiles(tool) {
  if (!tools.key) await loadTools();
  return api.toolGet('workflows/sessions', { tool }, tools.key);
}

/** Delegierte (engine/lib/delegates.js): what this machine remembers for an agent's delegates — { delegates: [{ name, mode, fixed, fixedFile, last }] }. */
export async function delegateSessions(agent) {
  if (!tools.key) await loadTools();
  return api.toolGet('delegates', { agent }, tools.key);
}
/** The fixed session of one delegate: its id or the path of its session file ('' takes it away). Private, never in the agent's file. */
export async function delegateFixed(body) {
  if (!tools.key) await loadTools();
  try { return await api.toolPost('delegates/fixed', body, tools.key); } catch { return { ok: false, error: 'net' }; }
}

export async function workflowStartAction(action, body) {
  if (!tools.key) await loadTools();
  let r;
  try { r = await api.toolPost('workflows/' + action, body, tools.key); }
  catch { return { ok: false, error: 'net' }; }
  applyBoard(r);
  if (r.workflows) { workflowRequest++; applyWorkflowStarts(r); }
  if (!r.ok) return r;
  if (action === 'on') {
    const ids = Object.values(r.consoles || {});
    for (const id of ids) {
      if (!tools.running.includes(id)) tools.running.push(id);
      if (!tools.open.includes(id)) tools.open.push(id);
    }
    if (ids.length) {
      tools.active = ids[0]; tools.view = 'board'; tools.shown = true; tools.adding = null;
      tools.fit++;
      saveView();
    }
    if (r.chats?.length) {
      if (!ids.length) tools.chatWorkflows[body.id] = true;
      const { openWorkflowChats } = await import('./chat.js');
      await openWorkflowChats(body.id, r.chats);
    }
  } else if (action === 'off') {
    delete tools.chatWorkflows[body.id];
    const ids = new Set(r.ids || []);
    tools.running = tools.running.filter(id => !ids.has(id));
    tools.open = tools.open.filter(id => !ids.has(id));
    if (ids.has(tools.active)) tools.active = boardIds()[0] || tools.open.at(-1) || '';
    saveView();
  }
  return r;
}

export function workflowSessionLabel({ id, at }) {
  const date = new Date(at);
  const stamp = at && Number.isFinite(+date) ? date.toLocaleString(I18n.state.lang, { dateStyle: 'short', timeStyle: 'short' }) : '';
  return [stamp, id.slice(0, 8) + '…'].filter(Boolean).join(' · ');
}

export function workflowError(code) {
  const key = 'tb.err.' + (code === 'tool' ? 'missing' : code || 'other');
  const message = t(key);
  if (message !== key && !message.includes('{')) return message;
  return t('wfs.error', { reason: code || '–' });
}

/** Type into every console of a group, without Enter. */
export async function sendGroup(group, text) {
  try { return await api.toolPost('console/send', { group, text }, tools.key); } catch { return { ok: false, error: 'net' }; }
}

/** Show a console: its tab, or large on the board. */
export function showConsole(id) {
  if (!tools.open.includes(id)) tools.open.push(id);
  if (tools.view === 'board') tools.board = boardOf(id);
  tools.active = id; tools.shown = true; tools.focus++;
  saveView();
}

/**
 * A board in the list (a tool of kind board, default „Konsolen-Board“): the dock opens on it with every running console
 * that lies there (also those whose tab was folded away); without one, the form „Neue Konsole“ opens for it.
 */
export async function openBoard(bid) {
  if (!tools.ready) await loadTools();
  if (bid) tools.board = bid; else if (curBoard()) tools.board = curBoard().id;
  for (const id of tools.running) if (!tools.open.includes(id) && (toolOf(id) || {}).kind === 'shell') tools.open.push(id);
  // the board shows even while empty (its first console lands there); the form asks for that console
  tools.view = 'board';
  await loadWorkflowStarts();
  if (!boardIds().length && !tools.workflows.length) tools.adding = {};
  tools.shown = true; tools.max = true; tools.fit++;
  if (!boardIds().includes(tools.active)) tools.active = boardIds()[0];
  saveView();
}

export function fold() { tools.shown = false; tools.max = false; saveView(); }
export function unfold() { if (tools.open.length) { tools.shown = true; saveView(); } }
/** Back to Trinity: the dock leaves the top. */
export function restore() { if (narrow()) return fold(); tools.max = false; if (tools.h > innerHeight * .7) tools.h = 300; saveView(); }

export async function launch(id) {
  try { return await api.toolPost('launch', { id }, tools.key); } catch (e) { return { ok: false, error: 'net' }; }
}
export async function outside(id) {
  try { return await api.toolPost('outside', { id }, tools.key); } catch (e) { return { ok: false, error: 'net' }; }
}

/** The open console Trinity's suggestions go into: the active one, else the last opened. */
export function shellTarget() {
  const shells = tools.open.filter(id => (toolOf(id) || {}).kind === 'shell');
  return shells.includes(tools.active) ? tools.active : shells[shells.length - 1] || '';
}
/** Put a command into the console without Enter: the person runs it (or not). */
export async function typeIn(text) {
  const id = shellTarget();
  if (!id) return { ok: false };
  tools.active = id; tools.shown = true; saveView();
  const one = String(text).replace(/\r?\n$/, '').replace(/\r?\n/g, '\r');
  try { return await api.toolPost('pty/input', { id, data: one, clear: true }, tools.key); } catch { return { ok: false }; }
}

/** What Trinity reads along with the next question: the open tool's last lines or file, or nothing. */
export async function toolContext() {
  if (!tools.read || !tools.here || !tools.shown || !tools.active) return '';
  const x = toolOf(tools.active);
  if (!x) return '';
  if (x.kind === 'shell') {
    const id = tools.active, name = labelOf(id);
    const seen = providers.get(id) && providers.get(id)();
    if (seen && seen.text) return block(t('tl.ctx.shell', { name }), seen.text);
    try { const r = await api.toolGet('context', { id }, tools.key); return r.ok && r.text ? block(t('tl.ctx.shell', { name }), r.text) : ''; } catch { return ''; }
  }
  if (x.kind === 'editor') {
    const f = providers.get(x.id) && providers.get(x.id)();
    return f && f.path ? block(t('tl.ctx.file', { name: x.name, path: f.path }), String(f.text || '').slice(0, 12000)) : '';
  }
  if (x.kind === 'web') return '\n\n' + t('tl.ctx.web', { name: x.name, url: x.url });
  return '';
}
const FENCE = '`'.repeat(3);
const block = (head, text) => '\n\n' + head + '\n' + FENCE + '\n' + text.split(FENCE).join("'''") + '\n' + FENCE;
