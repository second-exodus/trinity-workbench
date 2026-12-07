'use strict';

const fs = require('fs'), path = require('path'), os = require('os'), crypto = require('crypto');

/**
 * Übergabe und Kommunikation zwischen Konsolen (entwicklung/design/konsolen-kommunikation.html, docs/konsolen-kommunikation.md).
 *
 * Everything that goes from one console of a group to another, or from the person to them, is a message:
 *   kind  hand (an Übergabe along a link) · msg (a message to a role or to all) · note (Trinity tells a leader who handed off)
 * A message never types into a console that is working: it waits in the target's queue and is typed in, with Enter,
 * when the target is no longer working (flush on every status change, lib/tools-http.js). One at a time: the next one
 * waits until the target is done with the first.
 *
 * The messages of a group stay readable after its consoles closed, per person and project:
 *   ~/.trinity/board-messages.json   { "<project root>": { <group id>: [ { id, at, kind, from, fromName, to, toName, text, st, done, link } ] } }
 *   st: queued · delivered · gone (the target ended before it came in)
 * The queues themselves live in memory with the consoles.
 */

const home = () => process.env.TRINITY_HOME || path.join(os.homedir(), '.trinity');
const file = () => path.join(home(), 'board-messages.json');
const isObj = v => !!v && typeof v === 'object' && !Array.isArray(v);
const keyOf = root => path.resolve(root);
const KEEP = 300, TEXT = 8000;
const KINDS = ['hand', 'msg', 'note'];

function all() { try { const d = JSON.parse(fs.readFileSync(file(), 'utf8')); return isObj(d) ? d : {}; } catch { return {}; } }
function write(d) { fs.mkdirSync(home(), { recursive: true }); fs.writeFileSync(file(), JSON.stringify(d, null, 2) + '\n'); }

const queues = new Map();   // target console → [{ id, root, grp, data }]
const readAt = new Map();   // console → time of its last inbox read
let emit = () => 0;
/** Where the open pages hear of new and delivered messages (lib/tools-http.js sets it). */
function setEmit(fn) { if (typeof fn === 'function') emit = fn; }

/** A group's messages, oldest first. */
function list(root, grp) {
  const l = ((all()[keyOf(root)] || {})[String(grp || '')]);
  return Array.isArray(l) ? l.filter(isObj) : [];
}
function store(root, grp, msg) {
  const d = all(), k = keyOf(root);
  const l = list(root, grp).filter(m => m.id !== msg.id);
  l.push(msg);
  ((d[k] ||= {})[grp] = l.slice(-KEEP));
  write(d);
  emit('tool-msg', { group: grp, msg });
  return msg;
}
function update(root, grp, id, patch) {
  const m = list(root, grp).find(x => x.id === id);
  if (!m) return null;
  return store(root, grp, { ...m, ...patch });
}

/** A console's name as the group knows it: its card's title (the role), else the console name. */
const nameOf = (root, id) => (require('./tools-board').card(root, id) || {}).title || id;
/** The group a console's card lies in ('' when none). */
const groupOf = (root, id) => (require('./tools-board').card(root, id) || {}).grp || '';
/** The running consoles of a group. */
function members(root, grp) {
  const board = require('./tools-board').read(root), run = new Set(require('./tools-pty').running());
  return Object.entries(board.cards).filter(([n, c]) => c.grp === grp && run.has(n)).map(([n, c]) => ({ id: n, title: c.title || n, role: c.role || '', leads: Array.isArray(c.leads) ? c.leads : [] }));
}
/** A target named by a console name, its role (the card's title or role node), or 'all'. */
function resolve(root, grp, to) {
  const ms = members(root, grp), t = String(to || '').trim().toLowerCase();
  if (!t || t === 'all' || t === 'alle') return ms;
  return ms.filter(m => m.id === t || m.title.toLowerCase() === t || m.role.toLowerCase() === t);
}

/** The text as it lands in an agent's console: one input (bracketed paste) and Enter. */
function typeIn(target, text, { enter = true } = {}) {
  const ptys = require('./tools-pty');
  const data = ptys.isAgent(target) ? '\x1b[200~' + text + '\x1b[201~' : String(text).replace(/\s*\r?\n\s*/g, ' ');
  return ptys.input(target, data + (enter ? '\r' : ''));
}

/** Put a message in the target's queue (and the log), then try to deliver at once. */
function enqueue(root, { grp, kind = 'msg', from = '', to, text, enter = true, link = '' }) {
  const body = String(text || '').trim().slice(0, TEXT);
  if (!body) return { ok: false, error: 'empty' };
  const msg = { id: 'm-' + crypto.randomBytes(5).toString('hex'), at: new Date().toISOString(), kind: KINDS.includes(kind) ? kind : 'msg',
    from: from || 'me', fromName: from ? nameOf(root, from) : '', to, toName: nameOf(root, to), text: body, st: 'queued', ...(link ? { link } : {}) };
  if (grp) store(root, grp, msg);
  const q = queues.get(to) || [];
  q.push({ id: msg.id, root, grp, data: body, enter });
  queues.set(to, q);
  flush(to);
  return { ok: true, msg };
}

/** Deliver the next waiting message of a console, when it is running and not working. */
function flush(target) {
  const ptys = require('./tools-pty'), q = queues.get(target);
  if (!q || !q.length) return false;
  if (!ptys.running().includes(target)) {
    for (const m of q.splice(0)) if (m.grp) update(m.root, m.grp, m.id, { st: 'gone' });
    return false;
  }
  if ((ptys.statuses()[target] || '') === 'work') return false;
  const m = q.shift();
  const r = typeIn(target, m.data, { enter: m.enter });
  if (m.grp) update(m.root, m.grp, m.id, { st: r.ok ? 'delivered' : 'gone', done: new Date().toISOString() });
  // it works now on this one; the next comes when it is done again
  try { if (r.ok && ptys.isAgent(target)) ptys.setStatus(target, 'work', 'out'); } catch { /* status stays as it was */ }
  return r.ok;
}
const waiting = id => (queues.get(id) || []).length;
const allWaiting = () => Object.fromEntries([...queues.entries()].filter(([, q]) => q.length).map(([id, q]) => [id, q.length]));
function forget(id) { queues.delete(id); readAt.delete(id); }

/** The person writes to the group: to a role, a console or all. */
function send(root, { group, to, text } = {}) {
  const grp = String(group || '');
  const ts = resolve(root, grp, to);
  if (!ts.length) return { ok: false, error: 'to' };
  const out = ts.map(t => enqueue(root, { grp, from: '', to: t.id, text })).filter(r => r.ok).map(r => r.msg);
  return out.length ? { ok: true, msgs: out } : { ok: false, error: 'empty' };
}

/** An agent writes from its console (MCP message): to a role of its group, a console, or all but itself. */
function fromConsole(root, from, { to, text } = {}) {
  const grp = groupOf(root, from);
  if (!grp) return { ok: false, error: 'group' };
  const ts = resolve(root, grp, to).filter(t => t.id !== from);
  if (!ts.length) return { ok: false, error: 'to' };
  const label = require('./i18n').forProject(root)('tb.msg.from', { name: nameOf(root, from) });
  const out = ts.map(t => enqueue(root, { grp, from, to: t.id, text: label + '\n' + String(text || '').trim() })).filter(r => r.ok).map(r => r.msg);
  return out.length ? { ok: true, to: ts.map(t => t.title) } : { ok: false, error: 'empty' };
}

/** What came to a console (and to all) since it last asked. */
function inbox(root, id) {
  const grp = groupOf(root, id);
  if (!grp) return { ok: false, error: 'group' };
  const since = readAt.get(id) || '';
  readAt.set(id, new Date().toISOString());
  const msgs = list(root, grp).filter(m => m.to === id && m.at > since).map(m => ({ at: m.at, kind: m.kind, from: m.fromName || m.from, text: m.text, st: m.st }));
  return { ok: true, group: grp, messages: msgs };
}

/** For a leader (its card leads others): each led role's status, its last answer and what waits for it. */
function team(root, id) {
  const c = require('./tools-board').card(root, id) || {};
  const leads = Array.isArray(c.leads) ? c.leads : [];
  if (!leads.length) return { ok: false, error: 'lead' };
  const ptys = require('./tools-pty'), st = ptys.statuses(), links = require('./tools-links');
  return { ok: true, roles: leads.filter(n => st[n] !== undefined).map(n => ({ console: n, role: nameOf(root, n), status: st[n] || '', waiting: waiting(n), last: String(links.answerOf(n) || '').slice(-1500) })) };
}

module.exports = { list, send, fromConsole, inbox, team, enqueue, flush, waiting, allWaiting, forget, setEmit, resolve, members, groupOf, nameOf, file };
