import { reactive, markRaw } from 'vue';
import { api } from './api.js';
import { t } from './i18n.js';
import { toolContext, workflowStartAction } from './tools.js';
import { askOf } from './aistream.js';
import { play } from './sounds.js';

/**
 * The KI chat (package K2): one state for the page „KI“ and the overlay (Strg+K), so both show the
 * same conversation. Connections and models come from Einstellungen › KI (engine/lib/ai.js), the
 * chats are the person's own (~/.trinity/ai/chats, engine/lib/ai-chats.js).
 *
 * phase — what the face (K3) will show: idle, wait, think, speak, work, done, error.
 *
 * place (1.39, T4/T5, design internal-trinity-chat): Trinity in trinity-internal — the same chat, its chats on the
 * server (scope me or a project), run there with the Team-Topf (engine/lib/platform.js runTrinityChat). enterPlace
 * switches to it, leavePlace back to the workbench's own chats; a tool that waits for a yes shows as the same card.
 *
 * A chat keeps answering when another one is opened or a new one started (2026-11-26, Thomas: switching away broke the
 * answer off). Each answer belongs to its chat (runs: chat → its AbortController, phases: its phase); busy and phase
 * say what the chat on screen does. Opening a chat that is still answering shows it live. Stop stops the one on screen;
 * entering or leaving trinity-internal stops all (their chats would be saved at the wrong place).
 */
export const chat = reactive({
  ready: false, conns: [], list: [], overlay: false, mini: stored('trinity-chat-mini') === '1', focusMini: 0,
  win: winWas(), back: null, workflowDrafts: [],
  cur: blank(), busy: false, phase: 'idle', ctl: null, error: '',
  running: [],   // the ids of the chats answering now (a dot in the list)
  place: null,   // { scope, pool } while Trinity runs on the server (trinity-internal); null: the workbench's own chats
  run: null,     // T-QBSY: an agent run open in the chat frame { id, run }; chat.cur stays a chat (never a run)
});

/** T-QBSY: an agent run in the chat frame of the Trinity page (ChatRunPane.js); a chat opened later closes it. */
export function openRun(id, run) { if (!chat.place) chat.run = { id: String(id), run: String(run) }; }
export function closeRun() { chat.run = null; }

// ── the answers that run (local connections) ──
const runs = new Map();          // chat (its cur object) → AbortController
const phases = new WeakMap();    // chat → the phase of its answer
/** busy and phase for the chat that is on screen now. */
function showRun() {
  const r = runs.has(chat.cur);
  chat.busy = r;
  chat.phase = r ? phases.get(chat.cur) || 'work' : 'idle';
  chat.ctl = r ? runs.get(chat.cur) : null;
}
function stopAll() { for (const c of runs.values()) c.abort(); }
const markRunning = () => { chat.running = [...runs.keys()].map(c => c.id).filter(Boolean); };
// a reload or a closed tab would end an answer that is still coming: the browser asks first
if (typeof window !== 'undefined') window.addEventListener('beforeunload', e => { if (runs.size) { e.preventDefault(); e.returnValue = ''; } });

// ── Trinity in trinity-internal: the chats on the server (T4) ──
const SERVER = 'team-topf';
let before = null;   // the workbench's own chat state while a place is open
const serverConn = name => ({ id: SERVER, name, state: { status: chat.place && chat.place.pool ? 'ok' : 'error' }, models: [{ id: 'trinity', name: 'Trinity' }], model: 'trinity', chat: [] });
const ANSWERS = { allow: 'allow_once', reject: 'reject_once' };
// a question of the server's run as the chat's card: the two buttons; reading without a question is not shown
function fromServer(m) {
  if (!Array.isArray(m.asks)) return m;
  const asks = m.asks.filter(a => !(a.answer === 'auto' && a.kind === 'read')).map(a => ({
    ...a, paths: a.paths || [], options: a.answer ? [] : [{ id: 'allow', kind: 'allow_once' }, { id: 'reject', kind: 'reject_once' }],
    answer: ANSWERS[a.answer] || a.answer, status: a.answer === '' ? '' : a.status === 'failed' && a.answer !== 'reject' && a.answer !== 'rules' ? 'failed' : '',
  }));
  return { ...m, asks };
}
/** Trinity in trinity-internal at a place (scope me or a project id): its chats on the server. */
export async function enterPlace(scope, name = 'Team-Topf') {
  stop(); stopAll();
  if (!chat.place) before = { cur: chat.cur, list: chat.list, conns: chat.conns, ready: chat.ready };
  chat.place = { scope, pool: '' };
  chat.ready = false;
  const [m, l] = await Promise.all([api.myTrinity(scope === 'me' ? '' : scope).catch(() => ({})), api.trinityChats(scope).catch(() => ({}))]);
  if (!chat.place || chat.place.scope !== scope) return;
  chat.place.pool = m && m.ok ? m.pool || '' : '';
  // T6: in the workbench also the person's own connections (Einstellungen › KI); in the browser only the Team-Topf
  const own = typeof window !== 'undefined' && window.TRINITY_BROWSER ? [] : ((before && before.conns) || []).filter(usable);
  chat.conns = [serverConn(name), ...own];
  chat.list = l.chats || [];
  // the Team-Topf first when there is one, else the own connection the workbench had
  const was = before && before.cur && own.find(c => c.id === before.cur.conn);
  chat.cur = chat.place.pool || !was ? { ...blank(), conn: SERVER, model: 'trinity' } : { ...blank(), conn: was.id, model: before.cur.model };
  chat.phase = 'idle'; chat.error = chat.place.pool || own.length ? '' : 'no-pool';
  chat.ready = true;
}
/** F1 (T5): one answer of a project's chat with Trinity into the project's chat, as the person, marked as Trinity's. */
export async function postToProject(message) {
  const cur = chat.cur, i = cur.messages.indexOf(message);
  if (!chat.place || chat.place.scope === 'me' || !cur.id || i < 0) return { ok: false, error: 'invalid' };
  try { return await api.trinityChatPost(cur.id, i); } catch { return { ok: false, error: 'unreachable' }; }
}
/** Back to the workbench's own chats. */
export function leavePlace() {
  if (!chat.place) return;
  stop(); stopAll();
  chat.place = null;
  if (before) Object.assign(chat, before);
  before = null;
  chat.phase = 'idle'; chat.error = '';
}
function applyRun(cur, r, answer) {
  if (!r || !r.ok) { chat.phase = 'error'; if (answer) answer.error = (r && r.error) || 'server'; return; }
  cur.messages = r.chat.messages.map(fromServer);
  cur.title = r.chat.title;
  chat.phase = r.pending ? 'ask' : 'done';
}
async function sendPlace(q, atts, cmd) {
  if (!chat.place.pool) { chat.error = 'no-pool'; return false; }
  const cur = chat.cur;
  if (!cur.id) cur.id = crypto.randomUUID();
  cur.messages.push({ role: 'user', content: q, at: new Date().toISOString(), ...(cmd ? { cmd } : {}) });
  cur.messages.push({ role: 'assistant', content: '', at: new Date().toISOString() });
  const answer = cur.messages[cur.messages.length - 1];
  // 1.65: what an open page tells her (Server einrichten: the slide, what is open), for this question only
  const pageSays = contextOf && contextOf();
  chat.busy = true; chat.phase = 'think'; chat.error = '';
  play('gesendet');   // to Trinity in trinity-internal (core/sounds.js); the workbench's own go through api.aiChat
  try { applyRun(cur, await api.trinityChatRun(cur.id, { scope: chat.place.scope, text: q, ...(pageSays ? { context: pageSays } : {}) }), answer); }
  catch (err) { chat.phase = 'error'; answer.error = 'net: ' + err.message; }
  finally { chat.busy = false; }
  await refreshList();
  return true;
}

// The chat window (C5, components/ChatWindow.js): small it floats on every page, big it is the Trinity tab.
// Whether it is open and where it floats are conveniences of this browser only.
function stored(k) { try { return localStorage.getItem(k); } catch { return null; } }
function keep(k, v) { try { localStorage.setItem(k, v); } catch { /* only for this time */ } }
function winWas() { try { const w = JSON.parse(stored('trinity-chat-win') || 'null'); return w && [w.x, w.y, w.w, w.h].every(Number.isFinite) ? w : null; } catch { return null; } }
/** The small window on or off. */
export function setMini(on) {
  chat.mini = !!on;
  if (on) chat.overlay = false;
  keep('trinity-chat-mini', on ? '1' : '0');
}
/** Where the small window floats and how big it is: { x, y, w, h } in px. */
export function setWin(w) { chat.win = w; keep('trinity-chat-win', JSON.stringify(w)); }

function blank() { return { id: '', title: '', conn: '', model: '', session: '', premium: 0, messages: [] }; }

const usable = c => c && c.state && !['missing', 'error'].includes(c.state.status);
export const usableConn = () => chat.conns.find(usable) || null;
// Mit Trinity einrichten (core/server-setup.js): what the open flow tells her with every question — the slide, what is
// open, which tool reaches it. A function, so it is always the slide of now; null when no flow wants it
let contextOf = null;
export function setChatContext(fn) { contextOf = typeof fn === 'function' ? fn : null; }
export const connOf = id => chat.conns.find(c => c.id === id) || null;
/** How a connection pays, for after its name: „ (Abo)“ for a subscription, „ (API)“ for a key, nothing for an endpoint. */
export const accessTag = c => (c && c.access === 'subscription' ? ' (' + t('ai.access.subscription') + ')' : c && c.access === 'key' ? ' (' + t('ai.access.short.key') + ')' : '');
export const modelsOf = c => (c && c.models ? c.models.filter(m => m.enabled !== false) : []);
/**
 * What the chat offers of a connection: the models chosen for it (Einstellungen › KI › „Im Chat“, or „+ Modell“
 * here), in their order — none chosen: only its own model. A chosen model the last „Prüfen“ did not find still shows.
 */
export function chatModelsOf(c) {
  if (!c) return [];
  const found = modelsOf(c), byId = id => found.find(m => m.id === id) || { id, name: id };
  if (c.chat && c.chat.length) return c.chat.map(byId);
  const own = firstModel(c);
  return own ? [byId(own)] : [];
}
/** The models of a connection the chat does not offer yet (for „+ Modell“). */
export const moreModelsOf = c => { const on = new Set(chatModelsOf(c).map(m => m.id)); return modelsOf(c).filter(m => !on.has(m.id)); };
/** „+ Modell“: the model goes into the connection's list (saved like in Einstellungen › KI) and is picked. */
export async function addChatModel(c, id) {
  const list = [...new Set([...chatModelsOf(c).map(m => m.id), id])];
  const conn = { ...c, chat: list };
  for (const k of ['state', 'models', 'checkedAt', 'kind', 'canLogin']) delete conn[k];
  const r = await api.aiSave(conn, c.id);
  if (r.ok && r.connections) chat.conns = r.connections;
  else if (r.ok) c.chat = list;
  if (r.ok) pick(c.id, id);
  return r;
}
/** The model a connection starts with: its default if the list has it (or there is no list), else the list's first.
    With models chosen for the chat, the list is that one. */
function firstModel(c) {
  const ms = modelsOf(c);
  if (!c) return '';
  if (c.chat && c.chat.length) return c.chat.includes(c.model) ? c.model : c.chat[0];
  if (!ms.length || ms.some(m => m.id === c.model)) return c.model || '';
  return ms[0].id;
}

/** Einstellungen › KI saved, checked or removed a connection: the chat has it at once, no reload. */
export function setConns(list) {
  chat.conns = list || [];
  if (!connOf(chat.cur.conn)) {
    const c = chat.conns.find(x => x.state && x.state.status === 'ok') || chat.conns.find(usable) || null;
    chat.cur.conn = c ? c.id : '';
    chat.cur.model = firstModel(c);
  }
}

export async function loadChat() {
  const [a, l] = await Promise.all([api.ai(), api.aiChats()]);
  chat.conns = a.connections || [];
  chat.list = l.chats || [];
  chat.ready = true;
  if (!connOf(chat.cur.conn)) {
    const c = chat.conns.find(x => x.state && x.state.status === 'ok') || chat.conns.find(usable) || null;
    chat.cur.conn = c ? c.id : '';
    chat.cur.model = firstModel(c);
  }
}

/** Another connection or model. A CLI session belongs to its connection: changing it starts a new one. */
export function pick(connId, model) {
  if (connId !== chat.cur.conn) { chat.cur.session = ''; chat.cur.premium = 0; }
  chat.cur.conn = connId;
  chat.cur.model = model === undefined ? firstModel(connOf(connId)) : model;
}

export function newChat() {
  chat.run = null;
  // in trinity-internal a run belongs to the screen (sendPlace); the workbench's own keep answering in the background
  if (chat.place) stop();
  const { conn, model } = chat.cur;
  chat.cur = { ...blank(), conn, model };
  chat.error = '';
  showRun();
}

export function openWorkflowDraft(draft) {
  if (chat.place || chat.cur === draft.cur && !chat.run) return;
  chat.run = null;
  const { conn, model } = chat.cur;
  if (!connOf(draft.cur.conn)) Object.assign(draft.cur, { conn, model });
  chat.cur = draft.cur;
  chat.error = '';
  showRun();
}

export async function openWorkflowChats(workflow, roles) {
  if (chat.place) return;
  const first = roles[0];
  for (const role of roles) {
    chat.workflowDrafts = chat.workflowDrafts.filter(d => d.workflow !== workflow || d.node !== role.node);
    if (!role.id) chat.workflowDrafts.push({ workflow, node: role.node, cur: { ...blank(), title: role.title }, prompt: role.prompt || '', error: false });
    else if (role !== first) await openChat(role.id);
  }
  if (first.id) await openChat(first.id);
  else openWorkflowDraft(chat.workflowDrafts.find(d => d.workflow === workflow && d.node === first.node));
}

export async function openChat(id) {
  chat.run = null;
  if (chat.place) stop();
  // still answering: the chat itself, live (loading it would show it without the answer that is coming)
  const live = !chat.place && [...runs.keys()].find(c => c.id === id);
  if (live) { chat.cur = live; chat.error = ''; showRun(); return; }
  try {
    if (chat.place) {
      const r = await api.trinityChat(id);
      if (!r.ok) return;
      const { ok, ...one } = r;
      // a chat keeps the connection that is chosen now (Team-Topf or the own one, T6)
      const keep = connOf(chat.cur.conn) ? { conn: chat.cur.conn, model: chat.cur.model } : { conn: SERVER, model: 'trinity' };
      chat.cur = { ...blank(), ...one, ...keep, messages: (one.messages || []).map(fromServer) };
      chat.phase = 'idle'; chat.error = '';
      return;
    }
    const r = await api.aiChatOne(id);
    if (!r.ok) return;
    chat.cur = { ...blank(), ...r.chat };
    if (!connOf(chat.cur.conn)) pick((chat.conns.find(usable) || {}).id || '');
    chat.error = '';
    showRun();
  } catch { /* gone meanwhile */ await refreshList(); }
}

export async function removeChat(id) {
  for (const [c, ctl] of runs) if (c.id === id) ctl.abort();
  if (chat.place) await api.trinityChatRemove(id); else await api.aiChatRemove(id);
  if (chat.cur.id === id) newChat();
  await refreshList();
}

async function refreshList() { try { chat.list = (await (chat.place ? api.trinityChats(chat.place.scope) : api.aiChats())).chats || []; } catch { /* keep the old list */ } }

/** Stop the answer of the chat on screen. */
export function stop() { const c = runs.get(chat.cur); if (c) c.abort(); else if (chat.ctl) chat.ctl.abort(); chat.ctl = null; }

/**
 * Ask: the question goes in (with the files attached to it, already stored by /api/ai/attach), the answer
 * comes in pieces; afterwards the chat is saved.
 */
export async function send(text, attachments = [], { cmd = null } = {}) {
  const atts = (attachments || []).filter(a => a && a.file);
  const q = String(text || '').trim() || (atts.length ? atts.map(a => a.name).join(', ') : '');
  if (!q || chat.busy || runs.has(chat.cur) || !chat.cur.conn) return false;
  if (chat.place && chat.cur.conn === SERVER) return sendPlace(q, atts, cmd);
  const cur = chat.cur, place = chat.place;
  // Befehle im Chat: what the cards showed since her last answer goes along (a running CLI session only hears the last
  // message, engine/lib/ai-via.js), so she can talk about it
  const shown = [];
  for (let i = cur.messages.length - 1; i >= 0; i--) { const m = cur.messages[i]; if (m.role === 'assistant' && !m.card) break; if (m.card && m.content) shown.unshift(m.content); }
  cur.messages.push({ role: 'user', content: q, at: new Date().toISOString(), ...(atts.length ? { attachments: atts } : {}), ...(cmd ? { cmd } : {}) });
  // two messages of one side in a row (a page changed by hand after her answer) go as one
  const history = [];
  for (const m of cur.messages.filter(x => !x.error)) {
    const prev = history[history.length - 1];
    if (prev && prev.role === m.role && m.role === 'assistant') prev.content += '\n\n' + m.content;
    else history.push({ role: m.role, content: m.content });
  }
  if (shown.length) history[history.length - 1].content = shown.join('\n') + '\n\n' + history[history.length - 1].content;
  // „liest mit“ (core/tools.js): the open console's last lines or the open file go along with this question only
  const seen = await toolContext();
  if (seen) history[history.length - 1].content += seen;
  const flowSays = contextOf && contextOf();
  if (flowSays) history[history.length - 1].content = flowSays + '\n\n' + history[history.length - 1].content;
  // T6: the own connection at a place of trinity-internal — what the place is, and which tools reach it
  if (chat.place) history[0].content = `[Trinity im Internal · Ort: ${chat.place.scope === 'me' ? 'das ganze Internal' : 'Projekt ' + chat.place.scope}. Für das Internal nimm trinity_internal (lesen), trinity_share und trinity_team (handeln); sie gelten nach Trinitys Regeln. Zeig nie rohes JSON.]\n\n` + history[0].content;
  cur.messages.push({ role: 'assistant', content: '', at: new Date().toISOString(), model: cur.model });
  const answer = cur.messages[cur.messages.length - 1];
  const ctl = markRaw(new AbortController());
  // its phase follows the chat; the screen shows it only while this chat is open (showRun)
  const phase = v => { phases.set(cur, v); if (chat.cur === cur) chat.phase = v; };
  runs.set(cur, ctl); phases.set(cur, 'wait'); chat.error = '';
  showRun();
  // a new chat is in the list right away: when another one is opened meanwhile, the way back is there
  if (!cur.id) await saveChat(cur, place);
  markRunning();
  try {
    await api.aiChat({ id: cur.conn, model: cur.model, session: cur.session, messages: history, attachments: atts.map(a => ({ file: a.file })) }, e => {
      if (e.type === 'think') phase('think');
      else if (e.type === 'step') {
        phase('work');
        // the progress of a change she asked for: at its card (wird erstellt … → erstellt / fehlgeschlagen)
        const a = e.id && (answer.asks || []).find(x => x.call === e.id);
        if (a && e.status) a.status = e.status;
      }
      else if (e.type === 'text') { phase('speak'); answer.content += e.text; }
      // „Erlauben / Ablehnen“: she wants to change something; the person decides in the chat (answerAsk)
      else if (e.type === 'ask') { phase('ask'); answer.asks = [...(answer.asks || []), askOf(e)]; }
      // answered: the card keeps her whole proposal (it stays in the saved chat, to look at again later)
      else if (e.type === 'asked') { const a = (answer.asks || []).find(x => x.id === e.id); if (a) a.answer = e.kind; if (phases.get(cur) === 'ask') phase('work'); }
      else if (e.type === 'done') {
        phase('done');
        if (e.session) cur.session = e.session;
        if (e.model) answer.model = e.model;
        // the CLI counts for its whole session; the answer shows its own share
        if (e.usage && e.usage.answer && e.usage.premiumRequests != null) answer.usage = { premiumRequests: e.usage.premiumRequests };
        else if (e.usage && e.usage.premiumRequests != null) {
          const total = e.usage.premiumRequests;
          answer.usage = { premiumRequests: Math.round((total - (cur.premium || 0)) * 100) / 100 };
          cur.premium = total;
        }
      } else if (e.type === 'error') { phase('error'); answer.error = e.code + (e.detail ? ': ' + e.detail : ''); if (e.until) answer.until = e.until; }
    }, ctl.signal);
  } catch (err) {
    phase('error');
    answer.error = err.name === 'AbortError' ? 'aborted' : 'net: ' + err.message;
  } finally {
    runs.delete(cur); markRunning();
    const end = phases.get(cur);
    if (chat.cur === cur) { chat.busy = false; chat.ctl = null; chat.phase = end; }
    for (const a of answer.asks || []) if (!a.answer) a.answer = 'cancelled';
  }
  // where it was asked: a chat of the workbench stays one, also when trinity-internal was opened meanwhile
  await saveChat(cur, place);
  return true;
}

/**
 * A page changed by hand on the canvas (LiveCanvas, „Eigenschaften“): its next version goes into the chat as a
 * message of its own (marked hand), so the preview, the canvas and Trinity all see it as the page's newest version.
 */
export function addHandVersion(name, html, note) {
  const cur = chat.cur;
  cur.messages.push({ role: 'assistant', hand: true, content: String(note || '') + '\n\n```html ' + name + '\n' + html + '\n```', at: new Date().toISOString() });
  if (cur.id && !chat.busy) saveChat(cur);
}

/**
 * The last question once more (after „Mit Team-Topf weiter“, AiChatLimit.js): the question and the
 * failed answer leave the chat, then the question goes in again with its files.
 */
export async function resendLast() {
  if (chat.busy) return false;
  const msgs = chat.cur.messages;
  const i = msgs.map(m => m.role).lastIndexOf('user');
  if (i < 0) return false;
  const q = msgs[i];
  msgs.splice(i);
  return send(q.content, q.attachments || []);
}

/**
 * A sketch Trinity drew (on the drawing board or her stage, core/stage.js) goes into her answer as a card, so the draft
 * can be looked at again later: into the answer she is writing, else her last one. Saved with the chat.
 */
// lesson: her explanation on it ({ question, steps: [{ say, ids }] }, DrawBoard Erklären), so the card can play it again
export function addSketch({ title = '', shapes = [], relations = [], lesson = null } = {}, { grows = false } = {}) {
  if (!shapes.length) return;
  const msgs = chat.cur.messages, m = msgs[msgs.length - 1];
  if (!m || m.role !== 'assistant') return;
  const sk = JSON.parse(JSON.stringify({ title: String(title || ''), shapes, relations, ...(lesson ? { lesson } : {}) }));
  // her add builds on the draft of this answer: its card shows the whole board now instead of a second card
  const list = m.sketches || [];
  m.sketches = grows && list.length ? [...list.slice(0, -1), { ...sk, title: sk.title || list[list.length - 1].title }] : [...list, sk];
  if (!chat.busy && chat.cur.id) saveChat();
}

/** The person's answer to one of her questions: the chosen option goes to the CLI; the ask event's „asked“ confirms it. */
export async function answerAsk(a, option) {
  if (a.answer || a.sending) return;
  if (chat.place && chat.cur.conn === SERVER) {
    // the run on the server waits for this: yes or no, and it goes on
    a.sending = true; chat.busy = true; chat.phase = 'work';
    const cur = chat.cur;
    try { applyRun(cur, await api.trinityChatRun(cur.id, { answer: { id: a.id, allow: option.id === 'allow' } })); }
    catch { a.answer = 'gone'; chat.phase = 'error'; }
    finally { a.sending = false; chat.busy = false; }
    await refreshList();
    return;
  }
  a.sending = true;
  try { const r = await api.aiAnswer(a.id, option.id); if (!r.ok) a.answer = 'gone'; } catch { a.answer = 'gone'; }
  a.sending = false;
}

/**
 * Befehle im Chat (core/commands.js): a command that answered by itself — the question as typed, the answer its card
 * with a short text of what it showed (that text goes to Trinity with the next question). Saved with the chat.
 */
export async function addCommandAnswer({ name, args }, r) {
  const cur = chat.cur, at = new Date().toISOString();
  cur.messages.push({ role: 'user', content: ('/' + name + ' ' + (args || '')).trim(), at, cmd: { name, args: args || '' } });
  cur.messages.push({ role: 'assistant', content: r.text || '', at, card: { ...(r.card || {}), ...(r.confirm ? { type: 'confirm', confirm: r.confirm } : {}), cmd: name, args: args || '' } });
  if (cur.conn || cur.id || cur.messages.length) await saveChat(cur);
}
/** A card that was answered again (Aktualisieren, „Ja“ on a confirm card): the new answer takes its place. */
export async function replaceCard(message, r) {
  message.card = { ...(r.card || {}), cmd: message.card.cmd, args: message.card.args, ...(r.confirm ? { type: 'confirm', confirm: r.confirm } : {}) };
  message.content = r.text || '';
  message.at = new Date().toISOString();
  await saveChat(chat.cur);
}

/** Save the chat (after an answer; the realtime voice saves after each turn) and refresh the list. */
export async function saveChat(cur = chat.cur, place = chat.place) {
  if (place) {
    try {
      if (!cur.id) cur.id = crypto.randomUUID();
      const r = await api.trinityChatSave({ id: cur.id, scope: place.scope, title: cur.title, messages: JSON.parse(JSON.stringify(cur.messages)) });
      if (r.ok && chat.cur === cur) cur.title = r.title;
    } catch { /* not saved — stays on screen */ }
    return refreshList();
  }
  try {
    const r = await api.aiChatSave(cur);
    if (r.ok) {
      const draft = chat.workflowDrafts.find(d => d.cur === cur);
      // also a chat that finished in the background: it keeps its id, the next save is no second chat
      if (draft || chat.cur === cur || !cur.id) { cur.id = r.chat.id; cur.title = r.chat.title; }
      if (draft) {
        const bound = await workflowStartAction('role', { id: draft.workflow, node: draft.node, chat: cur.id });
        draft.error = !bound.ok;
        if (bound.ok) chat.workflowDrafts = chat.workflowDrafts.filter(d => d !== draft);
      }
    }
  } catch { /* not saved — stays on screen */ }
  await refreshList();
}
