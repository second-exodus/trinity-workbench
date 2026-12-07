'use strict';

const { spawn } = require('node:child_process');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

const acp = require('./ai-acp');

/**
 * Claude with the person's own subscription: Trinity starts the Claude Code that is installed on this machine and
 * talks to it on stdin/stdout (design entwicklung/design/claude-abo.html). The login stays with Claude Code; Trinity
 * never reads a token. Checked with Claude Code 2.1.326 on 2026-11-17:
 *
 *   claude -p --input-format stream-json --output-format stream-json --verbose --include-partial-messages
 *          --permission-mode manual --permission-prompts host --permission-prompt-tool stdio
 *   in   {type:'control_request', request:{subtype:'initialize'}} once, then {type:'user', message:{role,content}}
 *        per question; the process stays open for the next one
 *   out  system/init (session_id, model) · stream_event (text_delta, thinking_delta, tool_use start) ·
 *        assistant / user (tool_use, tool_result) · control_request can_use_tool (answered with
 *        control_response allow | deny) · result (the end of one answer)
 *
 * Like Copilot (ai-acp.js): one process per chat, kept open `keepAlive` minutes; it works in the project, with
 * Trinity's own MCP server and nothing else (--strict-mcp-config), without the project's or the person's Claude
 * settings (--setting-sources ""), skills and commands. What only reads goes through (Claude Code allows reading
 * inside the project itself; Trinity's looking tools by allow()); the rest the person allows or declines in the chat.
 *
 * Billing stays with the subscription: a key in the environment would win over the login (Claude Code takes
 * ANTHROPIC_API_KEY first), so the process gets the environment without these.
 */

const DROP = ['ANTHROPIC_API_KEY', 'ANTHROPIC_AUTH_TOKEN'];
const KEEP_DEFAULT = 10;         // minutes
const START_WAIT = 60000;        // initialize
const ASK_WAIT = 10 * 60000;
const NO_LOGIN = /not logged in|login expired|please run \/login|authentication required|authentication_failed|invalid api key|oauth/i;

const pool = new Map();          // session id → entry

/** The environment for Claude Code: everything but an API key, so the subscription pays. */
function env() {
  const e = { ...process.env };
  for (const k of DROP) delete e[k];
  return e;
}

/** The models the template names (setup/ai/templates.json): Claude Code has no list to ask. */
function models(setupDir) {
  try {
    const all = JSON.parse(fs.readFileSync(path.join(setupDir, 'ai', 'templates.json'), 'utf8'));
    const tpl = (Array.isArray(all) ? all : []).find(x => x && x.via === 'cli-claude');
    return (tpl && Array.isArray(tpl.models) ? tpl.models : []).filter(m => m && m.id).map(m => ({ id: String(m.id), name: String(m.name || m.id) }));
  } catch { return []; }
}

/** Run Claude Code once and collect what it says (auth status, login). */
function runOnce(exe, args, { cwd, timeout = 30000 } = {}) {
  return new Promise((resolve) => {
    let out = '', err = '', over = false;
    const child = spawn(exe, args, { cwd, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'], env: env() });
    const end = r => { if (over) return; over = true; clearTimeout(timer); resolve(r); };
    const timer = setTimeout(() => { try { child.kill(); } catch { /* gone */ } end({ code: null, out, err, timeout: true }); }, timeout);
    child.stdout.setEncoding('utf8'); child.stderr.setEncoding('utf8');
    child.stdout.on('data', d => { out += d; });
    child.stderr.on('data', d => { err = (err + d).slice(-4000); });
    child.on('error', e => end({ code: null, out, err: e.message, failed: true }));
    child.on('exit', code => end({ code, out, err }));
  });
}

/** „Prüfen“: is Claude Code logged in? `claude auth status` answers in JSON (exit 1 when not). */
async function check(exe, { cwd, setupDir }) {
  const r = await runOnce(exe, ['auth', 'status'], { cwd });
  if (r.failed) return { status: 'missing', note: 'cli' };
  if (r.timeout) return { status: 'error', note: 'timeout' };
  let j = null;
  try { j = JSON.parse(r.out); } catch { /* an older Claude Code: plain text */ }
  if (j && j.loggedIn) return { status: 'ok', models: models(setupDir) };
  if ((j && j.loggedIn === false) || r.code === 1 || NO_LOGIN.test(r.out + r.err)) return { status: 'out', note: 'login' };
  return { status: 'error', note: 'cli', detail: (r.err || r.out).trim().split('\n').pop().slice(0, 300) };
}

// the `claude auth login` that waits for its code (a computer without a browser, the Installer on a server)
let pending = null;

/**
 * `claude auth login`: Claude Code opens Anthropic's sign-in page itself. Returns the address if it prints one. Without a
 * browser on this computer (the Installer) the page shows a code after signing in; Claude Code waits for it
 * („Paste code here“) and loginCode() hands it over. The process ends by itself after 5 minutes.
 */
function login(exe, { cwd }) {
  return new Promise((resolve) => {
    let out = '', over = false;
    if (pending && pending.exitCode === null) { try { pending.kill(); } catch { /* gone */ } }
    const child = spawn(exe, ['auth', 'login'], { cwd, windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'], env: env() });
    pending = child;
    child.on('exit', () => { if (pending === child) pending = null; });
    const done = r => { if (over) return; over = true; clearTimeout(timer); resolve(r); };
    const timer = setTimeout(() => done({ ok: true, url: '' }), 4000);
    setTimeout(() => { try { child.kill(); } catch { /* gone */ } }, 5 * 60 * 1000).unref();
    // paste: Claude Code takes the code of the sign-in page here when this computer has no browser (loginCode)
    const look = d => { out += d; const m = out.match(/https:\/\/[^\s"']*(?:claude\.ai|claude\.com|anthropic\.com)[^\s"']*/); if (m) done({ ok: true, url: m[0], paste: true }); };
    child.stdout.setEncoding('utf8'); child.stderr.setEncoding('utf8');
    child.stdout.on('data', look); child.stderr.on('data', look);
    child.on('error', () => done({ ok: false, error: 'cli' }));
  });
}

/**
 * The code Anthropic's page shows after signing in, typed into the waiting `claude auth login` as the person would in a
 * terminal. Trinity keeps nothing of it: the CLI turns it into its own sign-in, which Trinity never reads.
 */
function loginCode(code) {
  return new Promise((resolve) => {
    const child = pending, c = String(code || '').trim();
    if (!child || child.exitCode !== null) return resolve({ ok: false, error: 'no-login' });
    if (!c || c.length > 2000 || /\s/.test(c)) return resolve({ ok: false, error: 'code' });
    let said = '';
    const look = d => { said = (said + d).slice(-2000); };
    child.stdout.on('data', look); child.stderr.on('data', look);
    const timer = setTimeout(() => resolve({ ok: false, error: 'timeout' }), 30000);
    child.once('exit', n => { clearTimeout(timer); resolve(n === 0 ? { ok: true } : { ok: false, error: 'code' }); });
    try { child.stdin.write(c + '\n'); } catch { clearTimeout(timer); resolve({ ok: false, error: 'no-login' }); }
  });
}

/** `claude auth logout`: the subscription's sign-in leaves this computer (the Installer when it ends, F2). */
async function logout(exe, { cwd }) {
  if (pending && pending.exitCode === null) { try { pending.kill(); } catch { /* gone */ } }
  const r = await runOnce(exe, ['auth', 'logout'], { cwd });
  return r.failed ? { ok: false, error: 'cli' } : { ok: r.code === 0 };
}

// ── what a tool call is, for the chat ──

const KIND = { Read: 'read', Glob: 'search', Grep: 'search', LS: 'read', Write: 'edit', Edit: 'edit', MultiEdit: 'edit', NotebookEdit: 'edit',
  Bash: 'execute', PowerShell: 'execute', WebFetch: 'fetch', WebSearch: 'fetch', TodoWrite: 'think', Task: 'other' };
const kindOf = name => KIND[name] || (/^mcp__trinity__trinity_(list|read|explain|check|graph|baseline)$/.test(name) ? 'read' : 'other');
const short = name => String(name || '').replace(/^mcp__trinity__/, '');

/** For a file change: the text the file has now (null: new file) and the text it will have. */
function change(root, name, input) {
  const f = input && (input.file_path || input.notebook_path);
  if (!f || !['Write', 'Edit', 'MultiEdit'].includes(name)) return null;
  const abs = path.resolve(root, f);
  let before = null;
  try { before = fs.readFileSync(abs, 'utf8'); } catch { /* a new file */ }
  if (name === 'Write') return typeof input.content === 'string' ? { path: abs, oldText: before, newText: input.content } : null;
  if (before === null) return null;
  const edits = name === 'MultiEdit' ? (input.edits || []) : [input];
  let after = before;
  for (const e of edits) {
    if (!e || typeof e.old_string !== 'string' || typeof e.new_string !== 'string' || !after.includes(e.old_string)) return null;
    after = e.replace_all ? after.split(e.old_string).join(e.new_string) : after.replace(e.old_string, () => e.new_string);
  }
  return { path: abs, oldText: before, newText: after };
}

/** A can_use_tool request as ACP describes a tool call, so readOnly() and describe() (ai-acp.js) read it the same. */
function asToolCall(root, r, toolId) {
  const input = r.input && typeof r.input === 'object' ? r.input : {};
  const name = String(r.tool_name || '');
  const c = change(root, name, input);
  const where = [input.file_path, input.notebook_path, input.path].filter(v => typeof v === 'string' && v);
  return {
    toolCall: {
      title: name.startsWith('mcp__') ? short(name) : [r.display_name || name, r.description].filter(Boolean).join(': '),
      kind: kindOf(name), toolCallId: toolId || '', rawInput: input,
      locations: where.map(p => ({ path: p })),
      content: c ? [{ type: 'diff', path: c.path, oldText: c.oldText, newText: c.newText }] : [],
    },
  };
}

// ── the process ──

function startProcess(exe, args, cwd) {
  const child = spawn(exe, args, { cwd, windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'], env: env() });
  let buf = '', err = '', dead = null;
  const waiting = new Map(), listeners = new Set();
  const fail = e => { if (dead) return; dead = e; for (const w of waiting.values()) w.reject(e); waiting.clear(); for (const l of listeners) l({ type: '__exit', error: e }); };
  child.stdout.setEncoding('utf8');
  child.stdout.on('data', d => {
    buf += d;
    let i;
    while ((i = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, i).trim(); buf = buf.slice(i + 1);
      let m; try { m = JSON.parse(line); } catch { continue; }
      if (m.type === 'control_response' && m.response && waiting.has(m.response.request_id)) {
        const w = waiting.get(m.response.request_id); waiting.delete(m.response.request_id);
        if (m.response.subtype === 'error') w.reject(Object.assign(new Error(String(m.response.error || 'claude')), { code: NO_LOGIN.test(String(m.response.error)) ? 'login' : 'cli' }));
        else w.resolve(m.response.response || {});
      } else for (const l of listeners) l(m);
    }
  });
  child.stderr.setEncoding('utf8');
  child.stderr.on('data', d => { err = (err + d).slice(-4000); });
  child.on('error', e => fail(Object.assign(new Error(e.message), { code: 'cli' })));
  child.on('exit', code => fail(Object.assign(new Error(err.trim().split('\n').pop() || `exit ${code}`), { code: NO_LOGIN.test(err) ? 'login' : 'cli' })));
  const write = m => { if (!dead) child.stdin.write(JSON.stringify(m) + '\n'); };
  return {
    child, write,
    control(request, wait = START_WAIT) {
      if (dead) return Promise.reject(dead);
      const id = 'trinity-' + crypto.randomBytes(6).toString('hex');
      return new Promise((resolve, fail) => {
        const timer = setTimeout(() => { waiting.delete(id); fail(Object.assign(new Error('timeout'), { code: 'timeout' })); }, wait);
        waiting.set(id, { resolve: v => { clearTimeout(timer); resolve(v); }, reject: e => { clearTimeout(timer); fail(e); } });
        write({ type: 'control_request', request_id: id, request });
      });
    },
    listen(fn) { listeners.add(fn); return () => listeners.delete(fn); },
    get dead() { return dead; },
  };
}

function close(entry) {
  clearTimeout(entry.idle);
  for (const [k, v] of pool) if (v === entry) pool.delete(k);
  try { entry.proc.child.stdin.end(); entry.proc.child.kill(); } catch { /* gone */ }
}
function touch(entry) {
  clearTimeout(entry.idle);
  entry.idle = setTimeout(() => close(entry), (Number(entry.keep) > 0 ? Number(entry.keep) : KEEP_DEFAULT) * 60000);
  entry.idle.unref();
}

function argsFor({ model, mcpServers, resume }) {
  const servers = {};
  for (const s of mcpServers || []) servers[s.name] = { command: s.command, args: s.args };
  const a = ['-p', '--input-format', 'stream-json', '--output-format', 'stream-json', '--verbose', '--include-partial-messages',
    '--permission-mode', 'manual', '--permission-prompts', 'host', '--permission-prompt-tool', 'stdio',
    '--strict-mcp-config', '--mcp-config', JSON.stringify({ mcpServers: servers }),
    '--setting-sources', '', '--disable-slash-commands'];
  if (model) a.push('--model', model);
  if (resume) a.push('--resume', resume);
  return a;
}

/** The open process for this chat, or a new one (with --resume when the chat had a session before). */
async function open({ exe, pre, root, keep, session, model, mcpServers }) {
  const known = session && pool.get(session);
  if (known && !known.proc.dead) return known;
  const proc = startProcess(exe, [...(pre || []), ...argsFor({ model, mcpServers, resume: session })], root);   // pre: the tests' stand-in script
  await proc.control({ subtype: 'initialize' });
  const entry = { proc, session: session || '', model: model || '', keep, fresh: !session, resumed: !!session, idle: null, always: new Map() };
  if (session) pool.set(session, entry);
  proc.child.on('exit', () => { for (const [k, v] of pool) if (v === entry) pool.delete(k); clearTimeout(entry.idle); });
  return entry;
}

/**
 * One answer, as the chat's events (ai-via.js). `prompt(fresh)` gives the question: for a new session the
 * conversation so far (and Trinity's own text in front), for a resumed one only the new question.
 */
async function chat(o, emit) {
  const { exe, root, keep, model, signal, blocks, allow, deny } = o;
  let entry;
  try { entry = await open(o); }
  catch (e) {
    // a session Claude Code no longer has: a new one, the chat sends its history once
    if (o.session) { try { entry = await open({ ...o, session: '' }); } catch (e2) { return emit({ type: 'error', code: e2.code || 'cli', detail: String(e2.message || '').slice(0, 300) }); } }
    else return emit({ type: 'error', code: e.code || 'cli', detail: String(e.message || '').slice(0, 300) });
  }
  clearTimeout(entry.idle);
  // stopped while Claude Code was starting: nothing is sent
  if (signal && signal.aborted) { if (entry.session) touch(entry); else close(entry); return emit({ type: 'error', code: 'aborted' }); }
  if (model && model !== entry.model) {
    try { await entry.proc.control({ subtype: 'set_model', model }); entry.model = model; }
    catch (e) { return emit({ type: 'error', code: 'model', detail: String(e.message || '').slice(0, 200) }); }
  }

  const mine = new Set();
  const tools = new Map();          // tool_use id → name, for the asks
  let thinking = false, aborted = false, wrote = false, para = false, limitUntil = '', authBad = false;
  let off = () => {}, onAbort = null;
  const result = await new Promise(resolve => {
    off = entry.proc.listen(m => {
      if (m.type === '__exit') return resolve({ error: m.error });
      if (m.parent_tool_use_id) return;   // a sub-agent's own talk
      if (m.type === 'system' && m.subtype === 'init') {
        if (m.session_id) { entry.session = m.session_id; pool.set(m.session_id, entry); }
        if (m.model) entry.model = entry.model || m.model;
        entry.used = m.model || entry.used;
      } else if (m.type === 'system' && m.subtype === 'api_retry' && NO_LOGIN.test(String(m.error || ''))) authBad = true;
      else if (m.type === 'rate_limit_event' && m.rate_limit_info && m.rate_limit_info.status === 'rejected' && m.rate_limit_info.resetsAt) limitUntil = new Date(m.rate_limit_info.resetsAt * 1000).toISOString();
      else if (m.type === 'stream_event' && m.event) {
        const e = m.event;
        if (e.type === 'message_start' && wrote) para = true;
        else if (e.type === 'content_block_start' && e.content_block && e.content_block.type === 'tool_use') {
          tools.set(e.content_block.id, e.content_block.name);
          emit({ type: 'step', id: String(e.content_block.id), name: short(e.content_block.name), kind: kindOf(e.content_block.name), status: 'pending' });
        } else if (e.type === 'content_block_delta' && e.delta) {
          if (e.delta.type === 'text_delta' && e.delta.text) { if (para) { emit({ type: 'text', text: '\n\n' }); para = false; } emit({ type: 'text', text: e.delta.text }); wrote = true; }
          else if (e.delta.type === 'thinking_delta' && !thinking) { thinking = true; emit({ type: 'think' }); }
        }
      } else if (m.type === 'assistant' && m.message) {
        for (const b of m.message.content || []) if (b && b.type === 'tool_use') { tools.set(b.id, b.name); emit({ type: 'step', id: String(b.id), status: 'in_progress' }); }
      } else if (m.type === 'user' && m.message && Array.isArray(m.message.content)) {
        for (const b of m.message.content) if (b && b.type === 'tool_result') emit({ type: 'step', id: String(b.tool_use_id), status: b.is_error ? 'failed' : 'completed' });
      } else if (m.type === 'control_request' && m.request && m.request.subtype === 'can_use_tool') {
        ask(m);
      } else if (m.type === 'result') resolve({ result: m });
    });

    function reply(m, allowIt, input, why = '') {
      entry.proc.write({ type: 'control_response', response: { subtype: 'success', request_id: m.request_id,
        response: allowIt ? { behavior: 'allow', updatedInput: input } : { behavior: 'deny', message: why || 'The person declined this in Trinity.' } } });
    }
    function ask(m) {
      const r = m.request, name = String(r.tool_name || ''), input = r.input || {};
      const toolId = r.tool_use_id || [...tools].reverse().find(([, n]) => n === name)?.[0] || '';
      const p = asToolCall(root, r, toolId);
      // what the chat never does (deny(request), ai-via.js programGuard): declined with the reason, nobody is asked
      const no = deny ? deny(p) : '';
      if (no) return reply(m, false, input, no);
      if (allow && allow(p)) return reply(m, true, input);
      const rule = entry.always.get(name);
      if (rule) return reply(m, rule === 'allow', input);
      const id = crypto.randomBytes(12).toString('hex');
      const timer = setTimeout(() => finish('reject_once', 'timeout'), ASK_WAIT); timer.unref();
      const finish = (optionId, why) => {
        if (!acp.asks.has(id)) return;
        acp.asks.delete(id); mine.delete(id); clearTimeout(timer);
        const yes = optionId === 'allow_once' || optionId === 'allow_always';
        if (optionId === 'allow_always') entry.always.set(name, 'allow');
        reply(m, yes, input);
        emit({ type: 'asked', id, kind: why === 'timeout' ? 'timeout' : optionId || 'cancelled' });
      };
      acp.asks.set(id, optionId => finish(optionId, 'answer')); mine.add(id);
      emit({ type: 'ask', id, ...acp.describe(p, root), options: [
        { id: 'allow_once', kind: 'allow_once', name: 'Allow once' },
        { id: 'allow_always', kind: 'allow_always', name: 'Allow for this chat' },
        { id: 'reject_once', kind: 'reject_once', name: 'Decline' }] });
    }

    onAbort = () => {
      aborted = true;
      for (const id of [...mine]) acp.answer(id, null);
      entry.proc.control({ subtype: 'interrupt' }, 15000).catch(() => { try { entry.proc.child.kill(); } catch { /* gone */ } });
    };
    if (signal) signal.addEventListener('abort', onAbort, { once: true });

    const text = o.prompt(entry.fresh);
    entry.fresh = false;
    entry.proc.write({ type: 'user', message: { role: 'user', content: [{ type: 'text', text }, ...(blocks || [])] }, parent_tool_use_id: null });
  });
  off();
  if (signal && onAbort) signal.removeEventListener('abort', onAbort);
  for (const id of [...mine]) acp.answer(id, null);

  if (result.error) {
    // the resumed session was gone: once more as a new one, with the whole conversation
    if (entry.resumed && !wrote && !aborted && o.session) { close(entry); return chat({ ...o, session: '' }, emit); }
    return emit({ type: 'error', code: aborted ? 'aborted' : (result.error.code || 'cli'), detail: String(result.error.message || '').slice(0, 300) });
  }
  if (!entry.proc.dead) touch(entry);
  const r = result.result;
  const said = String(r.result || (Array.isArray(r.errors) ? r.errors.join(' ') : '') || '');
  if (aborted) return emit({ type: 'error', code: 'aborted' });
  if (r.is_error || (r.subtype && r.subtype !== 'success')) {
    if (limitUntil) return emit({ type: 'error', code: 'limit', until: limitUntil });
    return emit({ type: 'error', code: authBad || NO_LOGIN.test(said) ? 'login' : 'provider', detail: said.slice(0, 300) });
  }
  emit({ type: 'done', session: entry.session, model: entry.used || entry.model, usage: null });
}

function closeAll() { for (const e of new Set(pool.values())) close(e); }
process.once('exit', closeAll);

module.exports = { check, login, loginCode, logout, chat, closeAll, pool, env, models, change, asToolCall, argsFor, DROP };
