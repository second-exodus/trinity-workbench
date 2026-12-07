'use strict';

const { spawn } = require('node:child_process');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

/**
 * Copilot over ACP (Agent Client Protocol, JSON-RPC on stdin/stdout): one CLI process per chat session,
 * kept open while the chat is in use (design entwicklung/design/trinity-chat-ausbau.html, package C1).
 *
 * Why: `copilot -p` starts the CLI for every message (measured 2026-10-21: 16.7 s start, 28.7 s to the
 * first word); an open session answers after about 3 s. Checked with Copilot CLI 1.0.101:
 *   session/new → sessionId, models · session/set_model {sessionId, modelId} · session/prompt → stopReason
 *   session/update: agent_message_chunk {content:{text}}, agent_thought_chunk, tool_call, usage_update
 *   session/load {sessionId} resumes a session after the process (or Trinity) was restarted
 * A request for permission (session/request_permission) goes through when it only reads (the caller's allow());
 * anything else is asked in the chat („Erlauben / Ablehnen“): an `ask` event with a random id, answered by
 * answer(id, optionId) (POST /api/ai/answer). No answer within ASK_WAIT, or the answer stopped: declined / cancelled.
 *
 * A session's process ends after `keepAlive` minutes without a message (connection setting, default 10)
 * and with Trinity itself.
 */

const pool = new Map();          // sessionId → entry
const KEEP_DEFAULT = 10;         // minutes; a connection may set keepAlive
const ASK_WAIT = 10 * 60000;     // how long a question to the person waits
const FULL_MAX = 300000;         // characters of a file's new text the chat gets to show whole
const asks = new Map();          // ask id → (optionId | null) => void

/** The person's answer to a question of the chat: the option they chose (or null: cancelled). */
function answer(id, optionId) {
  const done = asks.get(String(id || ''));
  if (!done) return { ok: false, error: 'gone' };
  done(optionId ? String(optionId) : null);
  return { ok: true };
}

/**
 * A unified diff (git's form, as Copilot sends it in rawInput.diff) applied to a file's text: the text it would
 * have afterwards. Null when the diff does not fit the text (then only the diff is shown).
 */
function applyDiff(oldText, diff) {
  const old = oldText === '' ? [] : String(oldText).split(/\r?\n/);
  const lines = String(diff).split(/\r?\n/);
  const out = [];
  let at = 0, i = lines.findIndex(l => l.startsWith('@@'));
  if (i < 0) return null;
  while (i < lines.length) {
    const h = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/.exec(lines[i]);
    if (!h) { i++; continue; }
    // where the hunk starts in the old text (an empty range "-n,0" means: after line n)
    const start = Math.min(old.length, h[2] === '0' ? +h[1] : Math.max(0, +h[1] - 1));
    if (start < at) return null;
    while (at < start) out.push(old[at++]);
    for (i++; i < lines.length && !lines[i].startsWith('@@'); i++) {
      const l = lines[i], c = l[0], s = l.slice(1);
      if (c === ' ') { if (old[at] !== s) return null; out.push(old[at++]); }
      else if (c === '-') { if (old[at] !== s) return null; at++; }
      else if (c === '+') out.push(s);
      // "\ No newline at end of file", empty lines between hunks: nothing to do
    }
  }
  while (at < old.length) out.push(old[at++]);
  return out.join('\n');
}

/** What the person sees of a request: what it is, which files, the command or the change, and the whole new text. */
function describe(p, cwd) {
  const call = p.toolCall || {}, raw = call.rawInput || {};
  const inside = f => { const r = path.relative(cwd, path.resolve(cwd, f)); return !!r && !r.startsWith('..') && !path.isAbsolute(r); };
  const rel = f => (inside(f) ? path.relative(cwd, path.resolve(cwd, f)).split(path.sep).join('/') : f);
  // the files: where the call says, an ACP diff, or the input's own path field (Copilot: fileName)
  const diffs = (call.content || []).filter(c => c && c.type === 'diff' && c.path);
  const named = [raw.path, raw.file_path, raw.filePath, raw.fileName].filter(v => typeof v === 'string' && v);
  const paths = [...new Set([...(call.locations || []).map(l => l && l.path), ...diffs.map(d => d.path), ...named].filter(Boolean).map(rel))].slice(0, 8);
  const cmd = typeof raw.command === 'string' ? raw.command : Array.isArray(raw.command) ? raw.command.join(' ') : '';
  // a git diff in the input: the card shows the change itself (from the first hunk), not the JSON around it
  const gitDiff = typeof raw.diff === 'string' && raw.diff.includes('@@') ? raw.diff : '';
  const change = gitDiff ? gitDiff.slice(gitDiff.indexOf('@@')).replace(/\s+$/, '') : '';
  const input = cmd || change || (Object.keys(raw).length ? JSON.stringify(raw, null, 1) : '');
  // what the file will hold (for „Ganz ansehen“, before it is written): an ACP diff's new text, the input's content,
  // or the git diff applied to the file as it is now (a new file: empty before)
  let isNew = diffs.length > 0 && diffs[0].oldText == null;
  let full = [diffs.length ? diffs[0].newText : null, raw.content, raw.file_text, raw.new_str, raw.newText].find(v => typeof v === 'string');
  if (full === undefined && gitDiff) {
    const target = named[0] || (call.locations || []).map(l => l && l.path).find(Boolean) || '';
    isNew = /^(?:new|create) file mode/m.test(gitDiff) || /^--- (?:a\/)?dev\/null/m.test(gitDiff);
    let before = null;
    if (isNew) before = '';
    else if (target && inside(target)) { try { before = fs.readFileSync(path.resolve(cwd, target), 'utf8'); } catch { before = null; } }
    const after = before === null ? null : applyDiff(before, gitDiff);
    if (after !== null) full = after;
  }
  // call: the tool call it belongs to (its progress comes as step events with the same id); created: a new file
  return { title: String(call.title || call.kind || 'tool').slice(0, 300), kind: String(call.kind || ''), call: String(call.toolCallId || ''), created: !!isNew,
    paths, input: input.length > 1200 ? input.slice(0, 1200) + ' …' : input, command: !!cmd, diff: !!change,
    ...(full !== undefined ? { full: full.length > FULL_MAX ? full.slice(0, FULL_MAX) : full, cut: full.length > FULL_MAX } : {}) };
}

function startProcess(exe, args, cwd) {
  const child = spawn(exe, args, { cwd, windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'], env: process.env });
  let buf = '', next = 0, err = '', dead = null;
  const waiting = new Map(), listeners = new Set();
  const fail = e => { dead = e; for (const w of waiting.values()) w.reject(e); waiting.clear(); };
  child.stdout.setEncoding('utf8');
  child.stdout.on('data', d => {
    buf += d;
    let i;
    while ((i = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, i).trim(); buf = buf.slice(i + 1);
      let m; try { m = JSON.parse(line); } catch { continue; }
      if (m.id !== undefined && !m.method && waiting.has(m.id)) {
        const w = waiting.get(m.id); waiting.delete(m.id);
        if (m.error) w.reject(Object.assign(new Error(m.error.message || 'acp'), { rpc: m.error })); else w.resolve(m.result);
      } else if (m.method) for (const l of listeners) l(m);
    }
  });
  child.stderr.setEncoding('utf8');
  child.stderr.on('data', d => { err = (err + d).slice(-2000); });
  child.on('error', e => fail(Object.assign(new Error(e.message), { code: 'cli' })));
  child.on('exit', code => fail(Object.assign(new Error(err.trim().split('\n').pop() || `exit ${code}`), { code: /authentication/i.test(err) ? 'login' : 'cli' })));
  const write = m => child.stdin.write(JSON.stringify({ jsonrpc: '2.0', ...m }) + '\n');
  return {
    child,
    call(method, params) {
      if (dead) return Promise.reject(dead);
      const id = ++next;
      return new Promise((resolve, reject) => { waiting.set(id, { resolve, reject }); write({ id, method, params }); });
    },
    notify(method, params) { if (!dead) write({ method, params }); },
    reply(id, result) { if (!dead) write({ id, result }); },
    listen(fn) { listeners.add(fn); return () => listeners.delete(fn); },
    get dead() { return dead; },
  };
}

function close(entry) {
  clearTimeout(entry.idle);
  pool.delete(entry.sessionId);
  try { entry.rpc.child.stdin.end(); entry.rpc.child.kill(); } catch { /* gone */ }
}
function touch(entry) {
  clearTimeout(entry.idle);
  entry.idle = setTimeout(() => close(entry), (Number(entry.keep) > 0 ? Number(entry.keep) : KEEP_DEFAULT) * 60000);
  entry.idle.unref();
}

/** The open session for this chat, or a new one (resumed with session/load when the process is gone). */
async function open({ exe, args, cwd, keep, session, mcpServers = [] }) {
  const known = session && pool.get(session);
  if (known && !known.rpc.dead) return known;
  const rpc = startProcess(exe, args, cwd);
  await rpc.call('initialize', { protocolVersion: 1, clientCapabilities: {} });
  let sessionId = '', resumed = false, model = '';
  if (session) {
    try { const r = await rpc.call('session/load', { sessionId: session, cwd, mcpServers }); sessionId = session; resumed = true; model = ((r || {}).models || {}).currentModelId || ''; }
    catch { /* gone: a new session, the chat sends its history once */ }
  }
  if (!sessionId) { const r = await rpc.call('session/new', { cwd, mcpServers }); sessionId = r.sessionId; model = ((r.models || {}).currentModelId) || ''; }
  const entry = { rpc, sessionId, model, keep, fresh: !resumed, idle: null };
  pool.set(sessionId, entry);
  rpc.child.on('exit', () => { if (pool.get(sessionId) === entry) pool.delete(sessionId); clearTimeout(entry.idle); });
  return entry;
}

/**
 * One answer in an open session, as the chat's events (ai-via.js). `prompt(fresh)` gives the text to send:
 * for a new session the conversation so far, for a resumed one only the new question.
 */
async function chat({ exe, args, cwd, keep, session, model, prompt, signal, multiplier, blocks, mcpServers, allow, deny }, emit) {
  const mine = new Set();   // this answer's open questions: stopping the answer cancels them
  let entry;
  try { entry = await open({ exe, args, cwd, keep, session, mcpServers }); }
  catch (e) { return emit({ type: 'error', code: e.code || 'cli', detail: String(e.message || '').slice(0, 300) }); }
  clearTimeout(entry.idle);
  if (model && model !== entry.model) {
    try { await entry.rpc.call('session/set_model', { sessionId: entry.sessionId, modelId: model }); entry.model = model; }
    catch (e) { return emit({ type: 'error', code: 'model', detail: String(e.message || '').slice(0, 200) }); }
  }
  let thinking = false, usage = null, aborted = false;
  const off = entry.rpc.listen(m => {
    const p = m.params || {};
    if (m.method === 'session/request_permission' && m.id !== undefined) {
      const opts = p.options || [], kind = o => String(o.kind || '');
      const pick = optionId => entry.rpc.reply(m.id, { outcome: optionId ? { outcome: 'selected', optionId } : { outcome: 'cancelled' } });
      // what the chat never does (deny(request), ai-via.js programGuard): declined, nobody is asked
      if (deny && deny(p)) { pick((opts.find(x => kind(x) === 'reject_once') || opts.find(x => /reject/.test(kind(x))) || {}).optionId || null); return; }
      // what only reads (allow(request), ai-via.js) goes through once
      if (allow && allow(p)) { const o = opts.find(x => kind(x) === 'allow_once') || opts.find(x => /^allow/.test(kind(x))); pick(o ? o.optionId : null); return; }
      // the rest the person decides in the chat
      const id = crypto.randomBytes(12).toString('hex');
      const reject = (opts.find(x => kind(x) === 'reject_once') || opts.find(x => /reject/.test(kind(x))) || {}).optionId || null;
      const timer = setTimeout(() => finish(reject, 'timeout'), ASK_WAIT); timer.unref();
      const finish = (optionId, why) => {
        if (!asks.has(id)) return;
        asks.delete(id); mine.delete(id); clearTimeout(timer);
        const chosen = opts.find(x => x.optionId === optionId);
        pick(chosen ? chosen.optionId : (why === 'timeout' ? reject : null));
        emit({ type: 'asked', id, kind: why === 'timeout' ? 'timeout' : chosen ? kind(chosen) : 'cancelled' });
      };
      asks.set(id, optionId => finish(optionId, 'cancelled')); mine.add(id);
      emit({ type: 'ask', id, ...describe(p, cwd), options: opts.map(o => ({ id: o.optionId, kind: kind(o), name: String(o.name || '') })) });
      return;
    }
    if (m.method !== 'session/update' || p.sessionId !== entry.sessionId) return;
    const u = p.update || {};
    if (u.sessionUpdate === 'agent_message_chunk' && u.content && u.content.text) emit({ type: 'text', text: u.content.text });
    else if (u.sessionUpdate === 'agent_thought_chunk' && !thinking) { thinking = true; emit({ type: 'think' }); }
    // a tool call and its progress (pending → in_progress → completed | failed), by its id: the chat shows it at the card
    else if (u.sessionUpdate === 'tool_call') emit({ type: 'step', id: String(u.toolCallId || ''), name: u.title || u.kind || 'tool', kind: String(u.kind || ''), status: String(u.status || 'pending') });
    else if (u.sessionUpdate === 'tool_call_update' && u.status) emit({ type: 'step', id: String(u.toolCallId || ''), status: String(u.status) });
    else if (u.sessionUpdate === 'usage_update') usage = u;
  });
  const onAbort = () => { aborted = true; for (const id of [...mine]) answer(id, null); entry.rpc.notify('session/cancel', { sessionId: entry.sessionId }); };
  if (signal) signal.addEventListener('abort', onAbort, { once: true });
  try {
    const text = prompt(entry.fresh);
    entry.fresh = false;
    await entry.rpc.call('session/prompt', { sessionId: entry.sessionId, prompt: [{ type: 'text', text }, ...(blocks || [])] });
    emit(aborted ? { type: 'error', code: 'aborted' } : { type: 'done', session: entry.sessionId, model: entry.model, usage: premium(usage, multiplier && multiplier(entry.model)) });
  } catch (e) {
    emit({ type: 'error', code: aborted ? 'aborted' : (e.code || 'cli'), detail: String(e.message || '').slice(0, 300) });
  } finally {
    for (const id of [...mine]) answer(id, null);
    off(); if (signal) signal.removeEventListener('abort', onAbort);
    if (!entry.rpc.dead) touch(entry);
  }
}

/**
 * Premium requests of this one answer: Copilot bills each question with the model's multiplier ("0.33x",
 * "1x" from the model list). ACP's usage_update only tells the context window ({ used, size } tokens).
 */
function premium(u, mult) {
  const n = u && [u.premiumRequests, u._meta && u._meta.premiumRequests].find(v => Number.isFinite(v));
  if (Number.isFinite(n)) return { premiumRequests: n, answer: true };
  return Number.isFinite(mult) ? { premiumRequests: mult, answer: true } : null;
}

function closeAll() { for (const e of [...pool.values()]) close(e); }
process.once('exit', closeAll);

// asks: the open questions of every CLI chat (Claude's too, ai-claude.js), answered through answer()
module.exports = { chat, closeAll, pool, answer, describe, applyDiff, asks };
