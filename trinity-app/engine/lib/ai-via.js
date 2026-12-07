'use strict';

const fs   = require('node:fs');
const os   = require('node:os');
const path = require('node:path');
const { spawn, spawnSync } = require('node:child_process');

const envFile = require('./env-file');
const { stop } = require('./mcp-client');
const acp = require('./ai-acp');
const { paths } = require('./paths.js');
const cc = require('./ai-claude');

/**
 * The interfaces ("via") a KI connection talks through (engine/lib/ai.js holds the connections).
 * Every one answers the chat in the same events, so the chat never knows a provider:
 *   { type: 'text', text }        a piece of the answer
 *   { type: 'think' }             the model is thinking (the face shows it; the thoughts stay here)
 *   { type: 'step', id, name?, kind?, status }   the AI does something (a tool) and how far it is (pending,
 *                                 in_progress, completed, failed) — chat-only interfaces never send it
 *   { type: 'ask', … }            the AI asks before changing something — K4
 *   { type: 'done', session?, usage?, model? }
 *   { type: 'error', code, detail? }
 *
 *   anthropic           Messages API with a key from the .env
 *   openai-compatible   any /chat/completions server (OpenAI, Ollama, LM Studio, a company endpoint)
 *                       both with Trinity's looking and showing tools (API_TOOLS), called in this process
 *   cli-copilot         the official Copilot CLI with its own login (subscription). Trinity keeps one ACP
 *                       session per chat open (ai-acp.js) and never touches its token. Models come live over ACP
 *                       (`copilot --acp` → session/new → models.availableModels).
 *   cli-claude          the person's own Claude Code with its own login (subscription), over its stream-json
 *                       interface (ai-claude.js); the models come from the template, Claude Code has no list.
 * Checked against Copilot CLI 1.0.101 on 2026-10-21. Values from the .env stay in this process;
 * an error text that would carry one has it blanked out.
 */

const home = () => process.env.TRINITY_HOME || path.join(os.homedir(), '.trinity');
/** Where a CLI chat runs: an empty folder of the person's, so a chat-only CLI sees no project files. */
const workDir = () => { const d = path.join(home(), 'ai', 'work'); fs.mkdirSync(d, { recursive: true }); return d; };

const VIAS = {
  'anthropic':         { kind: 'api', needs: ['key', 'url'] },
  'openai-compatible': { kind: 'api', needs: ['url'] },
  'cli-copilot':       { kind: 'cli', needs: ['command'], login: true },
  'cli-claude':        { kind: 'cli', needs: ['command'], login: true },
};

// ── secrets ──

function secrets(root, conn) {
  if (conn.poolKey) return { [conn.key]: conn.poolKey };
  if (!conn.key) return {};
  return envFile.values(root, [conn.key]);
}
function redact(text, vals) {
  let s = String(text ?? '');
  for (const v of Object.values(vals)) if (v && v.length > 3) s = s.split(v).join('***');
  return s.slice(0, 600);
}

// ── finding a program ──

/** Windows: PATH as the registry has it now (a program installed after Trinity started is found too). */
function freshPathWin() {
  const read = key => {
    try {
      const out = spawnSync('reg', ['query', key, '/v', 'Path'], { encoding: 'utf8', windowsHide: true }).stdout || '';
      const m = out.match(/Path\s+REG_(?:EXPAND_)?SZ\s+(.*)/i);
      return m ? m[1].trim().replace(/%([^%]+)%/g, (x, n) => process.env[n] ?? x) : '';
    } catch { return ''; }
  };
  return [read('HKCU\\Environment'), read('HKLM\\SYSTEM\\CurrentControlSet\\Control\\Session Manager\\Environment')].join(path.delimiter);
}

/**
 * The program a command names, or null. Only a real program counts on Windows (.exe/.com):
 * a .bat/.cmd/.ps1 launcher would need a shell, and the prompt must never pass through one.
 * An npm launcher (<name>.cmd) that only starts a program of its package (Claude Code: "%dp0%\node_modules\
 * @anthropic-ai\claude-code\bin\claude.exe") gives that program instead.
 */
function findProgram(command) {
  const c = String(command || '').trim();
  if (!c) return null;
  if (/[\\/]/.test(c)) return fs.existsSync(c) ? c : null;
  const win = process.platform === 'win32';
  const dirs = String(process.env.PATH || process.env.Path || '').split(path.delimiter).concat(win ? freshPathWin().split(path.delimiter) : []).filter(Boolean);
  for (const d of dirs) {
    for (const f of win ? [c + '.exe', c + '.com'] : [c]) {
      const p = path.join(d, f);
      try { if (fs.statSync(p).isFile()) return p; } catch { /* not here */ }
    }
  }
  if (win) for (const d of dirs) { const p = programOfShim(path.join(d, c + '.cmd')); if (p) return p; }
  return null;   // on none of the PATH folders
}

/** The .exe an npm launcher starts ("%dp0%\…\x.exe"), if that is all it does and the file is there. */
function programOfShim(file) {
  let s;
  try { s = fs.readFileSync(file, 'utf8'); } catch { return null; }
  const m = s.match(/"%dp0%\\([^"%]+\.exe)"/i);
  if (!m || m[1].split(/[\\/]/).includes('..')) return null;
  const p = path.join(path.dirname(file), m[1]);
  try { return fs.statSync(p).isFile() ? p : null; } catch { return null; }
}

// ── HTTP streaming (server-sent events) ──

async function* sse(res) {
  const dec = new TextDecoder();
  let buf = '';
  for await (const chunk of res.body) {
    buf += dec.decode(chunk, { stream: true });
    let i;
    while ((i = buf.indexOf('\n\n')) >= 0) {
      const block = buf.slice(0, i); buf = buf.slice(i + 2);
      const data = block.split(/\r?\n/).filter(l => l.startsWith('data:')).map(l => l.slice(5).trim()).join('\n');
      const event = (block.match(/^event:\s*(.*)$/m) || [])[1] || '';
      if (data) yield { event, data };
    }
  }
}

async function httpError(res, vals) {
  let detail = '';
  try { const b = await res.json(); detail = (b.error && (b.error.message || b.error)) || b.message || ''; } catch { /* no body */ }
  const code = res.status === 401 || res.status === 403 ? 'auth' : res.status === 404 ? 'notfound' : res.status === 429 ? 'limit' : 'http';
  const out = { type: 'error', code, detail: redact(`${res.status} ${typeof detail === 'string' ? detail : JSON.stringify(detail)}`, vals) };
  if (code === 'limit') { const u = freeAt(res.headers); if (u) out.until = u; }
  return out;
}

/** When a limit is over: retry-after (seconds or a date) or the provider's reset time, as ISO; '' when unsaid. */
function freeAt(headers, now = Date.now()) {
  const get = k => (headers && typeof headers.get === 'function' ? headers.get(k) : headers && headers[k]) || '';
  const ra = String(get('retry-after')).trim();
  if (/^\d+$/.test(ra)) return new Date(now + Number(ra) * 1000).toISOString();
  const d = Date.parse(ra || get('anthropic-ratelimit-requests-reset') || get('anthropic-ratelimit-tokens-reset'));
  return isNaN(d) ? '' : new Date(d).toISOString();
}

/**
 * Team-Topf (Einstellungen › Connectoren, lib/platform.js usePool): while this project uses a pool,
 * an Anthropic chat goes through the platform's gateway with the person's own platform key,
 * like Claude Code does. Other interfaces stay as they are.
 */
function viaPool(root, conn) {
  if (conn.via !== 'anthropic') return conn;
  let use = null, pe = {};
  try { const P = require('./platform'); use = P.poolInUse(root); pe = require('./sharing').loadPersonalSettings(root); } catch { return conn; }
  if (!use || !pe.platformUrl || !pe.platformKey) return conn;
  return { ...conn, url: String(pe.platformUrl).replace(/\/+$/, '') + '/api/v1/ki/' + use.pool, key: conn.key || 'TRINITY_POOL', poolKey: pe.platformKey, pool: use.pool };
}

const base = conn => String(conn.url || '').replace(/\/+$/, '');

/** Files the interface cannot hand over themselves: their names and where they lie, as a line for the AI. */
function noteOf(atts, kinds) {
  const rest = (atts || []).filter(a => kinds.includes(a.kind));
  return rest.length ? '\n\n' + rest.map(a => `[Attached file: ${a.name} (${Math.max(1, Math.round(a.size / 1024))} KB), saved at ${a.file}]`).join('\n') : '';
}
const textBlocks = atts => (atts || []).filter(a => a.kind === 'text').map(a => `\n\n--- ${a.name} ---\n${a.text}`).join('');

// ── Trinity's own tools for the interfaces without any (anthropic, openai-compatible) ──
// Called in this process (trinity-mcp.js), as the voice does (voice-tools.js). Only what looks or shows: these chats
// have no „Erlauben/Ablehnen“, so nothing here may change a file.
const API_TOOLS = ['trinity_list', 'trinity_read', 'trinity_explain', 'trinity_check', 'trinity_show', 'trinity_point', 'trinity_stage', 'trinity_board', 'trinity_graph', 'trinity_baseline', 'trinity_internal', 'trinity_server'];
// „Server einrichten“ with a key or an endpoint too (the Installer, any AI): only what reads or fills the open slide
// (never saves); a test mail or changed settings stay the person's click on the slide — here nobody is asked first
const SERVER_DO = ['steps', 'guide', 'prefill', 'backup_check', 'errors'];
const serverOk = input => SERVER_DO.includes(input && input.do) || (input && input.do === 'settings' && !input.settings);
const ROUNDS = 8;   // tool rounds per answer; the last round has no tools, so she has to answer
function apiTools(root) {
  try { return require('./trinity-mcp').tools(root).filter(x => API_TOOLS.includes(x.name)); } catch { return []; }
}
async function runTool(root, name, input, emit, id) {
  emit({ type: 'step', id, name, kind: /list|read|explain|check/.test(name) ? 'read' : 'other', status: 'in_progress' });
  let r;
  if (!API_TOOLS.includes(name)) r = { error: 'not available in this chat' };
  else if (name === 'trinity_server' && !serverOk(input)) r = { error: 'not available in this chat: the person does this on the slide (Probe-Mail schicken, Speichern)' };
  else try { const out = await require('./trinity-mcp').callAsync(root, name, input && typeof input === 'object' ? input : {}); r = out.error ? { error: out.error } : out.result; }
  catch (e) { r = { error: String((e && e.message) || e) }; }
  const bad = !!(r && (r.error || r.ok === false));
  emit({ type: 'step', id, status: bad ? 'failed' : 'completed' });
  // a picture (trinity_board read) stays out of the text: here the shapes say what is on the board
  const s = JSON.stringify(r === undefined ? null : r && typeof r.image === 'string' ? { ...r, image: undefined, howto: undefined } : r);
  return { text: s.length > 40000 ? s.slice(0, 40000) + '…' : s, bad };
}
const parseArgs = s => { try { return JSON.parse(s || '{}'); } catch { return {}; } };

// ── anthropic ──

const anthropic = {
  headers(conn, vals) { return { 'x-api-key': vals[conn.key] || '', 'anthropic-version': conn.version || '2023-06-01', 'content-type': 'application/json' }; },
  async check(root, conn) {
    const vals = secrets(root, conn);
    if (!vals[conn.key]) return { status: 'missing', note: 'key' };
    const res = await fetch(base(conn) + '/v1/models?limit=100', { headers: this.headers(conn, vals) });
    if (!res.ok) { const e = await httpError(res, vals); return { status: e.code === 'auth' ? 'missing' : 'error', note: e.code, detail: e.detail }; }
    const b = await res.json();
    return { status: 'ok', models: (b.data || []).map(m => ({ id: m.id, name: m.display_name || m.id })) };
  },
  async chat(root, conn, { model, messages, system, signal, attachments, noTools }, emit) {
    const vals = secrets(root, conn);
    if (!vals[conn.key]) return emit({ type: 'error', code: 'key' });
    const msgs = messages.map(m => ({ role: m.role, content: m.content }));
    if (attachments && attachments.length) {
      const last = msgs[msgs.length - 1];
      last.content = [
        ...attachments.filter(a => a.kind === 'image').map(a => ({ type: 'image', source: { type: 'base64', media_type: a.mime, data: a.data } })),
        ...attachments.filter(a => a.kind === 'pdf').map(a => ({ type: 'document', source: { type: 'base64', media_type: 'application/pdf', data: a.data } })),
        { type: 'text', text: last.content + textBlocks(attachments) + noteOf(attachments, ['other']) },
      ];
    }
    // noTools: a question that only wants an answer (the drawing board, board-ops.js)
    const tools = noTools ? [] : apiTools(root).map(x => ({ name: x.name, description: x.description, input_schema: x.inputSchema }));
    let thinking = false;
    // she may call her tools; their results go back as the next turn until she answers without one
    for (let round = 0; round <= ROUNDS; round++) {
      const body = { model, max_tokens: conn.maxTokens || 4096, stream: true, messages: msgs };
      if (system) body.system = system;
      if (tools.length && round < ROUNDS) body.tools = tools;
      const res = await fetch(base(conn) + '/v1/messages', { method: 'POST', headers: this.headers(conn, vals), body: JSON.stringify(body), signal });
      if (!res.ok) return emit(await httpError(res, vals));
      const blocks = [];
      let stopReason = '';
      for await (const { data } of sse(res)) {
        let e; try { e = JSON.parse(data); } catch { continue; }
        if (e.type === 'content_block_start' && e.content_block) blocks[e.index] = e.content_block.type === 'tool_use' ? { ...e.content_block, json: '' } : { ...e.content_block };
        else if (e.type === 'content_block_delta' && e.delta) {
          const b = blocks[e.index];
          if (e.delta.type === 'text_delta') { emit({ type: 'text', text: e.delta.text }); if (b) b.text = (b.text || '') + e.delta.text; }
          else if (e.delta.type === 'input_json_delta' && b) b.json += e.delta.partial_json || '';
          else if (e.delta.type === 'thinking_delta' && !thinking) { thinking = true; emit({ type: 'think' }); }
        } else if (e.type === 'message_delta' && e.delta && e.delta.stop_reason) stopReason = e.delta.stop_reason;
        else if (e.type === 'message_stop') break;
        else if (e.type === 'error') return emit({ type: 'error', code: 'provider', detail: redact((e.error && e.error.message) || '', vals) });
      }
      const uses = blocks.filter(b => b && b.type === 'tool_use');
      if (stopReason !== 'tool_use' || !uses.length) return emit({ type: 'done', model });
      msgs.push({ role: 'assistant', content: blocks.filter(b => b && ((b.type === 'text' && b.text) || b.type === 'tool_use'))
        .map(b => (b.type === 'text' ? { type: 'text', text: b.text } : { type: 'tool_use', id: b.id, name: b.name, input: parseArgs(b.json) })) });
      const results = [];
      for (const u of uses) { const r = await runTool(root, u.name, parseArgs(u.json), emit, u.id); results.push({ type: 'tool_result', tool_use_id: u.id, content: r.text, ...(r.bad ? { is_error: true } : {}) }); }
      msgs.push({ role: 'user', content: results });
      // a new paragraph after what she said before her tools
      if (blocks.some(b => b && b.type === 'text' && b.text)) emit({ type: 'text', text: '\n\n' });
    }
    emit({ type: 'done', model });
  },
};

// ── openai-compatible ──

const openai = {
  headers(conn, vals) { const h = { 'content-type': 'application/json' }; if (conn.key && vals[conn.key]) h.authorization = 'Bearer ' + vals[conn.key]; return h; },
  async check(root, conn) {
    const vals = secrets(root, conn);
    if (conn.key && !vals[conn.key]) return { status: 'missing', note: 'key' };
    const res = await fetch(base(conn) + '/models', { headers: this.headers(conn, vals) });
    if (!res.ok) { const e = await httpError(res, vals); return { status: e.code === 'auth' ? 'missing' : 'error', note: e.code, detail: e.detail }; }
    const b = await res.json();
    return { status: 'ok', models: (b.data || b.models || []).map(m => ({ id: m.id || m.name, name: m.name || m.id })) };
  },
  async chat(root, conn, { model, messages, system, signal, attachments, noTools }, emit) {
    const vals = secrets(root, conn);
    if (conn.key && !vals[conn.key]) return emit({ type: 'error', code: 'key' });
    const msgs = (system ? [{ role: 'system', content: system }] : []).concat(messages.map(m => ({ role: m.role, content: m.content })));
    if (attachments && attachments.length) {
      const last = msgs[msgs.length - 1];
      last.content = [{ type: 'text', text: last.content + textBlocks(attachments) + noteOf(attachments, ['pdf', 'other']) },
        ...attachments.filter(a => a.kind === 'image').map(a => ({ type: 'image_url', image_url: { url: `data:${a.mime};base64,${a.data}` } }))];
    }
    let tools = noTools ? [] : apiTools(root).map(x => ({ type: 'function', function: { name: x.name, description: x.description, parameters: x.inputSchema } }));
    let thinking = false;
    for (let round = 0; round <= ROUNDS; round++) {
      const body = { model, messages: msgs, stream: true, ...(tools.length && round < ROUNDS ? { tools } : {}) };
      const res = await fetch(base(conn) + '/chat/completions', { method: 'POST', headers: this.headers(conn, vals), body: JSON.stringify(body), signal });
      // a server that knows no tools (some local models) gets the question once more without them
      if (!res.ok && res.status === 400 && body.tools && round === 0) { tools = []; round--; continue; }
      if (!res.ok) return emit(await httpError(res, vals));
      let text = '';
      const calls = [];
      for await (const { data } of sse(res)) {
        if (data === '[DONE]') break;
        let e; try { e = JSON.parse(data); } catch { continue; }
        const d = ((e.choices || [])[0] || {}).delta || {};
        if ((d.reasoning_content || d.reasoning) && !thinking) { thinking = true; emit({ type: 'think' }); }
        if (d.content) { emit({ type: 'text', text: d.content }); text += d.content; }
        for (const tc of d.tool_calls || []) {
          const c = calls[tc.index || 0] = calls[tc.index || 0] || { id: '', name: '', args: '' };
          if (tc.id) c.id = tc.id;
          if (tc.function && tc.function.name) c.name += tc.function.name;
          if (tc.function && tc.function.arguments) c.args += tc.function.arguments;
        }
      }
      const used = calls.filter(c => c && c.name);
      if (!used.length) return emit({ type: 'done', model });
      msgs.push({ role: 'assistant', content: text || null, tool_calls: used.map((c, i) => ({ id: c.id || 'call_' + i, type: 'function', function: { name: c.name, arguments: c.args || '{}' } })) });
      for (const [i, c] of used.entries()) { const r = await runTool(root, c.name, parseArgs(c.args), emit, c.id || 'call_' + i); msgs.push({ role: 'tool', tool_call_id: c.id || 'call_' + i, content: r.text }); }
      if (text) emit({ type: 'text', text: '\n\n' });
    }
    emit({ type: 'done', model });
  },
};

// ── cli-copilot ──

const NO_LOGIN = /No authentication information found|not authenticated|authentication required|auth_required/i;

/** Start the CLI with fixed arguments — never through a shell. */
function startCli(conn, args, { cwd = workDir() } = {}) {
  const exe = findProgram(conn.command);
  if (!exe) return null;
  return spawn(exe, args, { cwd, windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'], env: process.env });
}

/** ACP (JSON-RPC over stdin/stdout): initialize, open a session, read what models it offers. */
function acpModels(conn, { timeout = 45000 } = {}) {
  return new Promise(settle => {
    const child = startCli(conn, ['--acp', '--no-auto-update']);
    if (!child) return settle({ status: 'missing', note: 'cli' });
    let buf = '', err = '', over = false;
    const end = r => { if (over) return; over = true; clearTimeout(timer); stop(child); settle(r); };
    const timer = setTimeout(() => end({ status: 'error', note: 'timeout' }), timeout);
    const send = (id, method, params) => child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n');
    child.stdout.setEncoding('utf8');
    child.stdout.on('data', d => {
      buf += d;
      let i;
      while ((i = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, i).trim(); buf = buf.slice(i + 1);
        let m; try { m = JSON.parse(line); } catch { continue; }
        if (m.error) return end(NO_LOGIN.test(JSON.stringify(m.error)) || m.error.code === -32000 ? { status: 'out', note: 'login' } : { status: 'error', note: 'cli', detail: String(m.error.message || '').slice(0, 300) });
        if (m.id === 1) send(2, 'session/new', { cwd: workDir(), mcpServers: [] });
        else if (m.id === 2) {
          const seen = new Map();
          for (const x of ((m.result || {}).models || {}).availableModels || []) {
            const meta = x._meta || {};
            if (seen.has(x.modelId) && !x._meta) continue;
            seen.set(x.modelId, { id: x.modelId, name: x.name || x.modelId, usage: meta.copilotUsage || '', enabled: meta.copilotEnablement ? meta.copilotEnablement === 'enabled' : true });
          }
          end({ status: 'ok', models: [...seen.values()], current: (((m.result || {}).models) || {}).currentModelId || '' });
        }
      }
    });
    child.stderr.setEncoding('utf8');
    child.stderr.on('data', d => { err = (err + d).slice(-2000); });
    child.on('error', () => end({ status: 'missing', note: 'cli' }));
    child.on('exit', () => end(NO_LOGIN.test(err) ? { status: 'out', note: 'login' } : { status: 'error', note: 'cli', detail: err.trim().split('\n').pop() || '' }));
    send(1, 'initialize', { protocolVersion: 1, clientCapabilities: {} });
  });
}

/** One prompt for the CLI: the last question; without a session the conversation so far goes in front. */
function promptOf(messages, session) {
  const last = messages[messages.length - 1] || { content: '' };
  if (session || messages.length < 2) return String(last.content);
  const before = messages.slice(0, -1).map(m => `${m.role === 'user' ? 'User' : 'Assistant'}: ${m.content}`).join('\n\n');
  return `${before}\n\nUser: ${last.content}`;
}

/** Trinity's own MCP server for a CLI session (ACP mcpServers): node trinity.js mcp serve in the project. */
function trinityMcp(root) {
  const entry = [path.join(root, 'trinity.js'), path.join(paths(root).appDir, '..', 'trinity.js')].find(f => fs.existsSync(f));
  return entry ? [{ name: 'trinity', command: process.execPath, args: [entry, 'mcp', 'serve'], env: [] }] : [];
}
// Trinity's tools that only look (or show something on the screen); everything else would change something
const LOOK = /\btrinity_(list|read|explain|check|show|point|stage|board)\b/;
/**
 * May this request of the CLI go through? Her looking tools, and reading or searching files inside the project
 * (Read, Glob, Grep: kind read or search). Anything that names a path outside the project, writes, runs or fetches is
 * asked. Searching without a path searches the project itself — the CLI runs in it (2026-11-24: every Glob and Grep in
 * Block bauen waited for a „Darf ich?“ the chat there did not show).
 */
/**
 * What the chat never does, whoever allows it: write into Trinity's program (.trinity/trinity-app/), which an update
 * replaces. The project's hooks do not run in the chat (Claude Code without the project's settings, Copilot without its
 * instructions), so the hook protect-trinity-program says it here too, with its own text, and follows its switch.
 * 2026-11-26, Thomas: a shipped agent renamed in the chat ended up changed in the engine. → p => '' | why
 */
function programGuard(root) {
  let hook = null, app = '';
  try { hook = require('./hooks').find(root, 'protect-trinity-program'); } catch { /* none */ }
  try { app = path.resolve(paths(root).appDir); } catch { /* none */ }
  // only the installed program (a nested clone in .trinity/): Trinity's own repo keeps it in trinity-app/ and is worked on
  if (!hook || !hook.on || !app || path.basename(path.dirname(app)) !== '.trinity') return () => '';
  const inApp = f => { const r = path.resolve(root, f); return r === app || r.startsWith(app + path.sep); };
  const block = ((hook.do || []).find(d => d.type === 'block') || {}).value || '';
  return p => {
    const call = p.toolCall || {};
    if (!['edit', 'delete', 'move'].includes(call.kind)) return '';
    const where = [...(call.locations || []).map(l => l && l.path), ...Object.values(call.rawInput || {})].filter(v => typeof v === 'string' && /[\\/]/.test(v));
    const hit = where.find(inApp);
    return hit ? block.replace(/\{datei\}/g, hit) : '';
  };
}

function readOnly(root) {
  const inside = f => { const r = path.resolve(root, f); return r === root || r.startsWith(root + path.sep); };
  return p => {
    const call = p.toolCall || {}, text = JSON.stringify(call);
    if (LOOK.test(text) && !/trinity_(save|remove|run|fokus|tool|frei|keys)\b/.test(text)) return true;
    if (call.kind !== 'read' && call.kind !== 'search') return false;
    const where = [...(call.locations || []).map(l => l && l.path), ...Object.values(call.rawInput || {})].filter(v => typeof v === 'string' && /[\\/]/.test(v));
    if (call.kind === 'search' && !where.length) return true;
    return where.length > 0 && where.every(inside);
  };
}

const copilot = {
  check(root, conn) { return acpModels(conn); },
  /**
   * One answer in an open ACP session (ai-acp.js): the CLI starts once per chat and stays open while the
   * chat is used. Trinity works in the project (its folder), with her own MCP server (trinity.js mcp serve) and
   * reads freely: files inside the project, her puzzles (readOnly). Whatever would change something — writing,
   * a command, a puzzle saved — the person allows or declines in the chat (ai-acp.js, ask). No GitHub tools, no
   * project instructions of other AIs (she gets her own, ai-know.js).
   */
  chat(root, conn, { model, messages, session, system, signal, models, attachments }, emit) {
    const exe = findProgram(conn.command);
    const multiplier = id => { const m = (models || []).find(x => x.id === id); const n = m && parseFloat(String(m.usage || '').replace(',', '.')); return Number.isFinite(n) ? n : undefined; };
    if (!exe) { emit({ type: 'error', code: 'cli' }); return Promise.resolve(); }
    const args = ['--acp', '--no-auto-update', '--no-ask-user', '--no-custom-instructions', '--disable-builtin-mcps'];
    return acp.chat({ exe, args, cwd: root, keep: conn.keepAlive, session, model, mcpServers: trinityMcp(root), allow: readOnly(root), deny: programGuard(root),
      // the CLI has no system message: what Trinity can show goes in front of a fresh session's first prompt
      prompt: fresh => (fresh && system ? system + '\n\n' : '') + promptOf(messages, fresh ? '' : session) + noteOf(attachments, ['other']), signal, multiplier,
      // the content goes along under a neutral name: the real path lies outside the CLI's folder and would
      // make it ask to open the original (which a chat may not)
      blocks: (attachments || []).map(a => a.kind === 'image' ? { type: 'image', data: a.data, mimeType: a.mime }
        : a.kind === 'text' ? { type: 'resource', resource: { uri: 'trinity://attachment/' + encodeURIComponent(a.name), mimeType: 'text/plain', text: a.text } }
        : a.kind === 'pdf' ? { type: 'resource', resource: { uri: 'trinity://attachment/' + encodeURIComponent(a.name), mimeType: 'application/pdf', blob: a.data } } : null).filter(Boolean) }, emit);
  },
  /**
   * `copilot login`: the CLI opens the browser and waits for GitHub's answer. Returns the address it shows. Without a
   * browser on this computer (the Installer on a server) the device code flow: the address and a code the person types
   * there (`device`); the CLI waits for GitHub by itself. Copilot cannot sign out from outside (only /logout inside it).
   */
  login(root, conn) {
    return new Promise(settle => {
      const headless = require('./bench').mode(root) === 'server';
      const child = startCli(conn, headless ? ['login', '--device-code'] : ['login']);
      if (!child) return settle({ ok: false, error: 'cli' });
      let out = '';
      const done = r => { clearTimeout(timer); settle(r); };
      const timer = setTimeout(() => done({ ok: true, url: '' }), headless ? 8000 : 4000);
      setTimeout(() => stop(child), 5 * 60 * 1000).unref();
      const look = d => {
        out += d;
        const m = out.match(/https:\/\/github\.com\/\S+/), code = out.match(/\b[A-Z0-9]{4}-[A-Z0-9]{4}\b/);
        if (m && (!headless || code)) done({ ok: true, url: m[0].replace(/[.,;)]+$/, ''), ...(code ? { device: code[0] } : {}) });
      };
      child.stdout.setEncoding('utf8'); child.stdout.on('data', look);
      if (child.stderr) { child.stderr.setEncoding('utf8'); child.stderr.on('data', look); }
      child.on('error', () => done({ ok: false, error: 'cli' }));
    });
  },
};

// ── cli-claude ──

const claude = {
  check(root, conn) {
    const exe = findProgram(conn.command);
    return exe ? cc.check(exe, { cwd: workDir(), setupDir: paths(root).setupDir }) : Promise.resolve({ status: 'missing', note: 'cli' });
  },
  /**
   * One answer in an open Claude Code session (ai-claude.js), the same as Copilot's: in the project, with Trinity's
   * own MCP server, reading freely (readOnly); what changes something the person allows or declines in the chat.
   */
  chat(root, conn, { model, messages, session, system, signal, attachments }, emit) {
    const exe = findProgram(conn.command);
    if (!exe) { emit({ type: 'error', code: 'cli' }); return Promise.resolve(); }
    return cc.chat({ exe, root, keep: conn.keepAlive, session, model, mcpServers: trinityMcp(root), allow: readOnly(root), deny: programGuard(root), signal,
      // Trinity's own text goes in front of a fresh session's first question, as with Copilot
      prompt: fresh => (fresh && system ? system + '\n\n' : '') + promptOf(messages, fresh ? '' : session) + textBlocks(attachments) + noteOf(attachments, ['other']),
      blocks: (attachments || []).map(a => a.kind === 'image' ? { type: 'image', source: { type: 'base64', media_type: a.mime, data: a.data } }
        : a.kind === 'pdf' ? { type: 'document', source: { type: 'base64', media_type: 'application/pdf', data: a.data } } : null).filter(Boolean) }, emit);
  },
  /** `claude auth login`: Claude Code opens Anthropic's sign-in page. */
  login(root, conn) {
    const exe = findProgram(conn.command);
    return exe ? cc.login(exe, { cwd: workDir() }) : Promise.resolve({ ok: false, error: 'cli' });
  },
  /** Without a browser here (the Installer): the code the page shows, handed to the waiting login. */
  loginCode(root, conn, code) { return cc.loginCode(code); },
  /** The subscription's sign-in off this computer (the Installer when it ends). */
  logout(root, conn) {
    const exe = findProgram(conn.command);
    return exe ? cc.logout(exe, { cwd: workDir() }) : Promise.resolve({ ok: false, error: 'cli' });
  },
};

const IMPL = { 'anthropic': anthropic, 'openai-compatible': openai, 'cli-copilot': copilot, 'cli-claude': claude };

/** Light state without asking anyone: is the key set, is the program there? */
function state(root, conn) {
  const v = VIAS[conn.via];
  if (!v) return { status: 'error', note: 'via' };
  if (v.kind === 'cli') return findProgram(conn.command) ? { status: 'unchecked' } : { status: 'missing', note: 'cli' };
  if (conn.key && !(conn.key in envFile.values(root, [conn.key]))) return pooled(root, conn) ? { status: 'ok', note: 'pool' } : { status: 'missing', note: 'key' };
  if (VIAS[conn.via].needs.includes('url') && !conn.url) return { status: 'missing', note: 'url' };
  return { status: 'unchecked' };
}

// a pool is on for this connection (viaPool): it then needs no key of its own
const pooled = (root, conn) => !!viaPool(root, conn).poolKey;

async function check(root, conn) {
  const impl = IMPL[conn.via];
  if (!impl) return { status: 'error', note: 'via' };
  // without an own key the pool's gateway carries the chat; it lists no models, so there is nothing more to ask
  if (conn.key && !secrets(root, conn)[conn.key] && pooled(root, conn)) return { status: 'ok', note: 'pool', models: [] };
  try { return await impl.check(root, conn); }
  catch (e) { return { status: 'error', note: 'net', detail: redact(e.cause ? e.cause.code || e.cause.message : e.message, secrets(root, conn)) }; }
}

async function chat(root, conn, opts, emit) {
  conn = viaPool(root, conn);
  const impl = IMPL[conn.via];
  if (!impl) return emit({ type: 'error', code: 'via' });
  try { await impl.chat(root, conn, opts, emit); }
  catch (e) { emit(e.name === 'AbortError' ? { type: 'error', code: 'aborted' } : { type: 'error', code: 'net', detail: redact(e.cause ? e.cause.code || e.cause.message : e.message, secrets(root, conn)) }); }
}

function login(root, conn) {
  const impl = IMPL[conn.via];
  return impl && impl.login ? impl.login(root, conn) : Promise.resolve({ ok: false, error: 'via' });
}
function loginCode(root, conn, code) {
  const impl = IMPL[conn.via];
  return impl && impl.loginCode ? impl.loginCode(root, conn, code) : Promise.resolve({ ok: false, error: 'via' });
}
function logout(root, conn) {
  const impl = IMPL[conn.via];
  return impl && impl.logout ? impl.logout(root, conn) : Promise.resolve({ ok: false, error: 'via' });
}

module.exports = { VIAS, API_TOOLS, serverOk, state, check, chat, viaPool, freeAt, login, loginCode, logout, findProgram, promptOf, redact, secrets, workDir, readOnly, programGuard, trinityMcp };
