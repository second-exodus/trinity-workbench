'use strict';

const fs   = require('node:fs');
const path = require('node:path');
const { spawn } = require('node:child_process');

const envFile = require('./env-file');
const mcp = require('./mcp');

/**
 * Talking to an MCP server (stdio: one JSON message per line). Used by „Testen“ (what tools,
 * resources and prompts does it offer?), „Ausprobieren“ (call one tool once) and the runner.
 *
 * How a server starts, the same everywhere:
 *   program  its command, ${NAME} filled in from the .env, the .env values of its keys in its environment
 *   http     through the mcp-remote bridge: npx -y mcp-remote <url> --header "Name: value"
 * Values never leave this process except into the server's own process.
 */

const PROTOCOL = '2025-06-18';
const VERSION = (() => { try { return require('../../package.json').version || '0'; } catch { return '0'; } })();

/** "npx -y pkg \"a b\"" → ['npx', '-y', 'pkg', 'a b'] */
function split(cmd) {
  const out = []; let cur = '', q = null, any = false;
  for (const ch of String(cmd)) {
    if (q) { if (ch === q) q = null; else cur += ch; continue; }
    if (ch === '"' || ch === "'") { q = ch; any = true; continue; }
    if (/\s/.test(ch)) { if (cur || any) out.push(cur); cur = ''; any = false; continue; }
    cur += ch;
  }
  if (cur || any) out.push(cur);
  return out;
}

const fill = (text, vals) => String(text).replace(/\$\{([A-Za-z_][A-Za-z0-9_]*)\}/g, (m, k) => (k in vals ? vals[k] : ''));

/** How to start a server: { cmd, args, env, missing } — missing: keys it needs that the .env does not have. */
function launch(root, s) {
  const names = mcp.needs(s), vals = envFile.values(root, names);
  const missing = names.filter(n => !(n in vals));
  const env = { ...process.env, ...vals };
  if (s.kind === 'http') {
    const args = ['-y', 'mcp-remote', fill(s.url, vals)];
    for (const [k, v] of Object.entries(s.headers || {})) args.push('--header', `${k}: ${fill(v, vals)}`);
    return { cmd: 'npx', args, env, missing };
  }
  const [cmd, ...args] = split(s.command).map(a => fill(a, vals));
  return { cmd, args, env, missing };
}

/** Windows: the program a name stands for on the PATH (node → node.exe, npx → npx.cmd), or null. */
function whichWin(cmd, env) {
  if (/[\\/]/.test(cmd) || /\.[a-z]{2,4}$/i.test(cmd)) return cmd;
  const exts = (env.PATHEXT || '.COM;.EXE;.BAT;.CMD').split(';').filter(Boolean);
  for (const d of String(env.PATH || env.Path || '').split(path.delimiter)) {
    for (const e of exts) { const f = path.join(d, cmd + e.toLowerCase()); if (fs.existsSync(f)) return f; }
  }
  return null;
}

/**
 * Start it. Windows: a real program (.exe) starts directly; a .cmd launcher (npx, npm) needs the
 * shell, so the line is quoted for cmd.exe — and stop() then ends the whole tree, not just the shell.
 */
function start(root, s, { cwd = root } = {}) {
  const l = launch(root, s);
  if (!l.cmd) throw Object.assign(new Error('no command'), { code: 'command' });
  if (process.platform === 'win32') {
    const exe = l.cmd === 'node' ? process.execPath : whichWin(l.cmd, l.env);
    if (exe && /\.(exe|com)$/i.test(exe)) return { child: spawn(exe, l.args, { cwd, env: l.env, windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] }), missing: l.missing };
    const q = a => (/^[\w./:=@+,-]+$/.test(a) ? a : `"${String(a).replace(/"/g, '""')}"`);
    const child = spawn([l.cmd, ...l.args].map(q).join(' '), { cwd, env: l.env, shell: true, windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] });
    return { child, missing: l.missing };
  }
  return { child: spawn(l.cmd, l.args, { cwd, env: l.env, stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true }), missing: l.missing };
}

/** End a server and everything it started (on Windows the shell's children too). */
function stop(child) {
  try { child.stdin.end(); } catch { /* gone */ }
  if (process.platform === 'win32' && child.pid) {
    try { require('node:child_process').spawnSync('taskkill', ['/pid', String(child.pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true }); } catch { /* gone */ }
  } else { try { child.kill(); } catch { /* gone */ } }
}

/**
 * One conversation with a server: request(method, params) → result, notify(method, params),
 * close(). Every request waits at most `timeout` ms.
 */
function session(root, s, { timeout = 60000 } = {}) {
  const { child, missing } = start(root, s);
  let buf = '', next = 1, err = '', dead = null;
  const waiting = new Map();
  const fail = e => { dead = e; for (const w of waiting.values()) w.reject(e); waiting.clear(); };
  child.stdout.setEncoding('utf8');
  child.stdout.on('data', d => {
    buf += d;
    let i;
    while ((i = buf.indexOf('\n')) >= 0) {
      const lineText = buf.slice(0, i).trim(); buf = buf.slice(i + 1);
      if (!lineText) continue;
      let msg; try { msg = JSON.parse(lineText); } catch { continue; }   // a server's own log line
      if (msg.id !== undefined && waiting.has(msg.id)) {
        const w = waiting.get(msg.id); waiting.delete(msg.id); clearTimeout(w.timer);
        if (msg.error) w.reject(Object.assign(new Error(msg.error.message || 'error'), { code: 'rpc', rpc: msg.error })); else w.resolve(msg.result);
      }
    }
  });
  child.stderr.setEncoding('utf8');
  child.stderr.on('data', d => { err = (err + d).slice(-4000); });
  child.on('error', e => fail(Object.assign(new Error(e.message), { code: 'start' })));
  child.on('exit', code => fail(Object.assign(new Error(`exited (${code})`), { code: 'exit' })));
  const send = m => child.stdin.write(JSON.stringify({ jsonrpc: '2.0', ...m }) + '\n');
  return {
    missing,
    stderr: () => err,
    request(method, params = {}) {
      if (dead) return Promise.reject(dead);
      const id = next++;
      return new Promise((settle, fail) => {
        const timer = setTimeout(() => { waiting.delete(id); fail(Object.assign(new Error('timeout'), { code: 'timeout' })); }, timeout);
        waiting.set(id, { resolve: settle, reject: fail, timer });
        send({ id, method, params });
      });
    },
    notify(method, params = {}) { if (!dead) send({ method, params }); },
    close() { for (const w of waiting.values()) clearTimeout(w.timer); waiting.clear(); stop(child); },
  };
}

async function open(root, s, opts) {
  const c = session(root, s, opts);
  const init = await c.request('initialize', { protocolVersion: PROTOCOL, capabilities: {}, clientInfo: { name: 'trinity', version: VERSION } });
  c.notify('notifications/initialized');
  return { c, init };
}

async function all(c, method, key) {
  const out = []; let cursor;
  for (let i = 0; i < 20; i++) {
    const r = await c.request(method, cursor ? { cursor } : {});
    out.push(...(r?.[key] || []));
    cursor = r?.nextCursor; if (!cursor) break;
  }
  return out;
}

const explain = (e, c) => ({ ok: false, error: e.code || 'error', detail: e.message, stderr: c ? c.stderr().trim().split(/\r?\n/).slice(-12).join('\n') : '', missing: c ? c.missing : [] });

/**
 * „Testen“: start it once, ask what it offers, remember that next to its MCP.md (tools.json).
 * → { ok, ms, server, tools, resources, prompts, missing } or { ok: false, error, detail, stderr, missing }
 */
async function test(root, id, opts = {}) {
  const s = mcp.find(root, id);
  if (!s) return { ok: false, error: 'missing' };
  const t0 = Date.now();
  let c;
  try {
    const o = await open(root, s, opts); c = o.c;
    const caps = o.init?.capabilities || {};
    const tools = caps.tools ? await all(c, 'tools/list', 'tools') : [];
    const resources = caps.resources ? await all(c, 'resources/list', 'resources').catch(() => []) : [];
    const prompts = caps.prompts ? await all(c, 'prompts/list', 'prompts').catch(() => []) : [];
    const report = {
      at: new Date().toISOString(), ms: Date.now() - t0, server: o.init?.serverInfo || {},
      tools: tools.map(t => ({ name: t.name, title: t.title || t.annotations?.title || '', description: t.description || '', inputSchema: t.inputSchema || {}, ...(t.outputSchema ? { outputSchema: t.outputSchema } : {}), annotations: t.annotations || {} })),
      resources: resources.map(r => ({ uri: r.uri, name: r.name || '', description: r.description || '', mimeType: r.mimeType || '' })),
      prompts: prompts.map(p => ({ name: p.name, description: p.description || '', arguments: p.arguments || [] })),
    };
    fs.writeFileSync(mcp.toolsFile(s), JSON.stringify(report, null, 2) + '\n', 'utf8');
    return { ok: true, ...report, missing: c.missing };
  } catch (e) { return explain(e, c); } finally { if (c) c.close(); }
}

/** „Ausprobieren“: call one tool once with the given arguments. → { ok, ms, result } */
async function call(root, id, tool, args = {}, opts = {}) {
  const s = mcp.find(root, id);
  if (!s) return { ok: false, error: 'missing' };
  const t0 = Date.now();
  let c;
  try {
    c = (await open(root, s, opts)).c;
    const result = await c.request('tools/call', { name: tool, arguments: args || {} });
    return { ok: true, ms: Date.now() - t0, result };
  } catch (e) { return explain(e, c); } finally { if (c) c.close(); }
}

module.exports = { split, launch, start, stop, session, test, call, PROTOCOL };
