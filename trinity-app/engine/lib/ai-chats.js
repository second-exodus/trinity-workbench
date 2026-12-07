'use strict';

const fs   = require('node:fs');
const os   = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');

/**
 * The person's chats with the KI (the page „KI“ and the overlay, package K2). Personal, never in git:
 *
 *   ~/.trinity/ai/chats/<id>.json
 *   { id, title, created, updated, conn, model, session, premium (the session's premium requests so far), block?,
 *     messages: [{ role: 'user' | 'assistant', content, at, model?, usage?, error?, attachments?, asks?, sketches? }] }
 *
 * asks: her questions in an answer („Erlauben / Ablehnen“) with what she proposed and how the person decided —
 * kept, so the card and „Ganz ansehen“ are there when the chat is opened again.
 *
 * `session` is the CLI's own session (Copilot --resume), so a chat goes on where it stopped.
 * What a chat says goes to the provider of its connection — that is the person's choice per chat.
 */

const ID = /^[a-z0-9-]{8,64}$/;
const MAX_MESSAGES = 2000;
const MAX_TEXT = 200000;
const MAX_PROPOSAL = 300000;   // a proposal's whole new text, as the chat got it (ai-acp.js FULL_MAX)

const home = () => process.env.TRINITY_HOME || path.join(os.homedir(), '.trinity');
const dir = () => path.join(home(), 'ai', 'chats');
const fileOf = id => path.join(dir(), id + '.json');
const readJson = f => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return null; } };
const str = (v, n = 200) => String(v ?? '').slice(0, n);

const newId = () => crypto.randomUUID();
// "updated" always moves forward, also for two saves in the same millisecond (the list sorts by it, newest first)
let last = 0;
const stamp = () => { last = Math.max(Date.now(), last + 1); return new Date(last).toISOString(); };

/** A title from the first question: one line, at most 60 characters. */
// her explanation on a sketch (the drawing board's Erklären): the question and per step its sentence and the ids of its
// shapes in that sketch; ids that are not there drop, a step without a sentence drops
function lessonOf(l, shapes) {
  if (!l || typeof l !== 'object' || !Array.isArray(l.steps)) return {};
  const have = new Set(shapes.map(s => s.id));
  const steps = l.steps.slice(0, 8).filter(x => x && x.say).map(x => ({ say: str(x.say, 400), ids: (Array.isArray(x.ids) ? x.ids : []).slice(0, 24).map(id => str(id, 60)).filter(id => have.has(id)) }));
  return steps.length ? { lesson: { question: str(l.question, 2000), steps } } : {};
}
function titleOf(messages) {
  const first = (messages.find(m => m.role === 'user') || {}).content || '';
  const line = first.replace(/\s+/g, ' ').trim();
  return line.length > 60 ? line.slice(0, 59).trimEnd() + '…' : line;
}

// a question kept in the chat: what, where, the short view, the whole proposal and the answer (no options: it is over)
function askOf(a) {
  const out = { id: str(a.id, 40), title: str(a.title, 300), kind: str(a.kind, 40),
    paths: (Array.isArray(a.paths) ? a.paths : []).slice(0, 8).map(p => str(p, 400)), input: str(a.input, 1300), command: !!a.command,
    answer: str(a.answer, 40) || 'cancelled', call: str(a.call, 80), created: !!a.created, diff: !!a.diff,
    status: ['pending', 'in_progress', 'completed', 'failed'].includes(a.status) ? a.status : '' };
  if (typeof a.full === 'string') { out.full = a.full.slice(0, MAX_PROPOSAL); out.cut = !!a.cut || a.full.length > MAX_PROPOSAL; }
  return out;
}

function clean(c) {
  const messages = (Array.isArray(c.messages) ? c.messages : []).slice(-MAX_MESSAGES)
    .filter(m => m && ['user', 'assistant'].includes(m.role) && typeof m.content === 'string')
    .map(m => {
      const out = { role: m.role, content: m.content.slice(0, MAX_TEXT), at: str(m.at, 40) || new Date().toISOString() };
      if (m.model) out.model = str(m.model, 120);
      if (m.error) out.error = str(m.error, 600);
      if (Array.isArray(m.attachments)) out.attachments = m.attachments.slice(0, 20).filter(a => a && a.file).map(a => ({ file: str(a.file, 400), name: str(a.name, 200), type: str(a.type, 40), size: Number(a.size) || 0, ...(a.sketch ? { sketch: str(a.sketch, 400) } : {}) }));   // sketch: the drawing board's shapes beside the PNG
      if (m.usage && typeof m.usage === 'object' && Number.isFinite(m.usage.premiumRequests)) out.usage = { premiumRequests: m.usage.premiumRequests };
      if (Array.isArray(m.asks) && m.asks.length) out.asks = m.asks.slice(0, 20).filter(a => a && typeof a === 'object').map(askOf);
      // Befehle im Chat (lib/commands.js): the question was a command, the answer its card (kept as it was shown)
      if (m.role === 'user' && m.cmd && typeof m.cmd === 'object') out.cmd = { name: str(m.cmd.name, 60), args: str(m.cmd.args, 300) };
      if (m.role === 'assistant' && m.card && typeof m.card === 'object') { const j = JSON.stringify(m.card); if (j.length <= 40000) out.card = JSON.parse(j); }
      // her sketches in this answer (the drawing board or her stage), checked like a stage sketch (stage.js)
      if (m.role === 'assistant' && Array.isArray(m.sketches) && m.sketches.length) {
        const sk = m.sketches.slice(0, 6).filter(x => x && typeof x === 'object')
          .map(x => { const s = require('./stage').sketch({ shapes: x.shapes, relations: x.relations }); return { title: str(x.title, 120), ...s, ...lessonOf(x.lesson, s.shapes) }; }).filter(x => x.shapes.length);
        if (sk.length) out.sketches = sk;
      }
      return out;
    });
  return { id: c.id, title: str(c.title, 120).trim() || titleOf(messages), created: str(c.created, 40), updated: stamp(),
    conn: str(c.conn, 64), model: str(c.model, 120), session: str(c.session, 120), premium: Number.isFinite(c.premium) ? c.premium : 0,
    // a chat of Block bauen: which block and part ("team:offene-bugs:widget"); it stays out of the chat list
    ...(c.block ? { block: str(c.block, 140) } : {}), messages };
}

/** The chats, newest first, without their messages. The chats of Block bauen (block) stay with their block. */
function list() {
  let names = [];
  try { names = fs.readdirSync(dir()).filter(f => f.endsWith('.json')); } catch { return []; }
  return names.map(f => readJson(path.join(dir(), f))).filter(c => c && ID.test(c.id) && !c.block)
    .map(c => ({ id: c.id, title: c.title || '', updated: c.updated || '', conn: c.conn || '', model: c.model || '', n: (c.messages || []).length }))
    .sort((a, b) => String(b.updated).localeCompare(String(a.updated)));
}

function one(id) {
  if (!ID.test(String(id))) return { ok: false, error: 'id' };
  const c = readJson(fileOf(id));
  return c ? { ok: true, chat: c } : { ok: false, error: 'notfound' };
}

function save(input) {
  if (!input || typeof input !== 'object') return { ok: false, error: 'input' };
  const id = input.id ? String(input.id) : newId();
  if (!ID.test(id)) return { ok: false, error: 'id' };
  const was = readJson(fileOf(id));
  const c = clean({ ...input, id, created: (was && was.created) || input.created || new Date().toISOString() });
  if (!c.messages.length) return { ok: false, error: 'empty' };
  fs.mkdirSync(dir(), { recursive: true });
  fs.writeFileSync(fileOf(id), JSON.stringify(c, null, 2) + '\n', 'utf8');
  return { ok: true, chat: c };
}

function remove(id) {
  if (!ID.test(String(id))) return { ok: false, error: 'id' };
  try { fs.unlinkSync(fileOf(id)); return { ok: true }; } catch { return { ok: false, error: 'notfound' }; }
}

module.exports = { list, one, save, remove, titleOf, dir, clean };
