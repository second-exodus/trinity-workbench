'use strict';

/**
 * trinity-server — the MCP server of the Install-Bench (T-IB1K Teil 2, design entwicklung/design/install-bench.html).
 * Trinity sees the platform server this bench runs: its state, log, errors, setup, backups, workbench versions, and sends a
 * test mail. Everything goes through the platform's own routes (A12 /admin/*, /settings, /backups) with the admin key of
 * this bench's connection (Einstellungen › Connectoren), so the server decides what is allowed — never a secret goes out.
 *
 *   node trinity.js mcp server       stdio, JSON-RPC like lib/trinity-mcp.js
 *
 * Shipped only with the Install-Bench (setup/operations/mcp/trinity-server/MCP.md), never into project workbenches.
 * Writing tools (server_settings set, server_backup now, server_workbenches min, server_mail_test) say so in their
 * annotations; the AI system asks before each of them, and the suite's rule set tells Trinity to show the change first.
 */

const { forProject: textsFor } = require('./i18n');
const platform = require('./platform');

const PROTOCOL = '2025-06-18';
const VERSIONS = [PROTOCOL, '2025-03-26', '2024-11-05'];
const VERSION = require('../../package.json').version;

// what /settings takes; everything else in the answer is shown, not set
const SETTABLE = ['name', 'company', 'allowedRepos', 'groups', 'roleNames', 'mail', 'calendar', 'calls', 'workspaces'];

function tool(name, description, properties, required, kind) {
  return { name, description, inputSchema: { type: 'object', properties, required, additionalProperties: false },
    annotations: { readOnlyHint: kind === 'read', destructiveHint: false, idempotentHint: kind === 'read', openWorldHint: false } };
}

function tools(root) {
  const t = textsFor(root);
  return [
    tool('server_status', t('srv.tool.status'), {}, [], 'read'),
    tool('server_log', t('srv.tool.log'), {
      level: { type: 'string', enum: ['', 'warn', 'error'] }, limit: { type: 'integer', minimum: 1, maximum: 1000 } }, [], 'read'),
    tool('server_errors', t('srv.tool.errors'), { hours: { type: 'integer', minimum: 1, maximum: 336 } }, [], 'read'),
    tool('server_settings', t('srv.tool.settings'), {
      do: { type: 'string', enum: ['read', 'set'] }, settings: { type: 'object', description: SETTABLE.join(', ') } }, [], 'write'),
    tool('server_backup', t('srv.tool.backup'), { do: { type: 'string', enum: ['list', 'now'] } }, [], 'write'),
    tool('server_workbenches', t('srv.tool.workbenches'), {
      do: { type: 'string', enum: ['list', 'min'] }, min: { type: 'string', pattern: '^(\\d+\\.\\d+\\.\\d+)?$' } }, [], 'write'),
    tool('server_mail_test', t('srv.tool.mail'), { to: { type: 'string' } }, ['to'], 'write'),
  ];
}

// what the platform said, in words the AI can pass on
function why(root, r) {
  const t = textsFor(root);
  if (!platform.connection(root).url) return t('srv.err.no-platform');
  if (r.status === 0) return t('srv.err.unreachable');
  if (r.status === 401) return t('srv.err.sign-in');
  if (r.status === 403) return t('srv.err.not-admin');
  const said = r.body && (r.body.answer || r.body.error);
  return `${r.status}${said ? ': ' + said : ''}${r.body && r.body.details ? ' (' + r.body.details.join('; ') + ')' : ''}`;
}

async function ask(root, method, p, body) {
  if (!platform.connection(root).url) return { error: why(root, { status: -1 }) };
  const r = await platform.callAs(root, method, p, body);
  return r.status >= 200 && r.status < 300 ? { result: r.body === null ? { ok: true } : r.body } : { error: why(root, r) };
}

async function call(root, name, args = {}) {
  const q = o => { const s = new URLSearchParams(Object.entries(o).filter(([, v]) => v !== undefined && v !== '').map(([k, v]) => [k, String(v)])).toString(); return s ? '?' + s : ''; };
  switch (name) {
    case 'server_status': return ask(root, 'GET', '/admin/status');
    case 'server_log': return ask(root, 'GET', '/admin/log' + q({ level: args.level, limit: args.limit }));
    case 'server_errors': return ask(root, 'GET', '/admin/errors' + q({ hours: args.hours }));
    case 'server_settings': {
      const now = await ask(root, 'GET', '/settings');
      if (now.error || args.do !== 'set') return now;
      const given = args.settings && typeof args.settings === 'object' ? args.settings : {};
      const unknown = Object.keys(given).filter(k => !SETTABLE.includes(k));
      if (unknown.length) return { error: textsFor(root)('srv.err.unknown', { fields: unknown.join(', '), known: SETTABLE.join(', ') }) };
      // only what is given changes; the rest is sent as it is now (the server keeps what is left out anyway)
      const body = Object.fromEntries(SETTABLE.filter(k => k in now.result).map(k => [k, now.result[k]]));
      return ask(root, 'PUT', '/settings', { ...body, ...given });
    }
    case 'server_backup': return args.do === 'now' ? ask(root, 'POST', '/backups') : ask(root, 'GET', '/backups');
    case 'server_workbenches': return args.do === 'min' ? ask(root, 'PUT', '/admin/workbench-min', { min: String(args.min || '') }) : ask(root, 'GET', '/admin/workbenches');
    case 'server_mail_test': return ask(root, 'POST', '/admin/mail-test', { to: String(args.to || '') });
    default: return { error: `unknown tool: ${name}` };
  }
}

async function handle(root, msg) {
  const reply = result => ({ jsonrpc: '2.0', id: msg.id, result });
  const fail = (code, message) => ({ jsonrpc: '2.0', id: msg.id ?? null, error: { code, message } });
  if (!msg || msg.jsonrpc !== '2.0' || typeof msg.method !== 'string') return fail(-32600, 'invalid request');
  if (msg.id === undefined) return null;
  const params = msg.params || {};
  switch (msg.method) {
    case 'initialize':
      return reply({ protocolVersion: VERSIONS.includes(params.protocolVersion) ? params.protocolVersion : PROTOCOL,
        capabilities: { tools: { listChanged: false } }, serverInfo: { name: 'trinity-server', version: VERSION }, instructions: textsFor(root)('srv.server') });
    case 'ping': return reply({});
    case 'tools/list': return reply({ tools: tools(root) });
    case 'tools/call': {
      let r;
      try { r = await call(root, params.name, params.arguments || {}); } catch (e) { r = { error: String((e && e.message) || e) }; }
      if (r.error) return reply({ content: [{ type: 'text', text: r.error }], isError: true });
      return reply({ content: [{ type: 'text', text: JSON.stringify(r.result, null, 2) }], structuredContent: r.result });
    }
    default: return fail(-32601, `method not found: ${msg.method}`);
  }
}

function serve(root, input = process.stdin, output = process.stdout) {
  let buf = '';
  input.setEncoding('utf8');
  input.on('data', d => {
    buf += d;
    let i;
    while ((i = buf.indexOf('\n')) >= 0) {
      const l = buf.slice(0, i).trim();
      buf = buf.slice(i + 1);
      if (!l) continue;
      let msg;
      try { msg = JSON.parse(l); } catch { output.write(JSON.stringify({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'parse error' } }) + '\n'); continue; }
      handle(root, msg).then(out => { if (out) output.write(JSON.stringify(out) + '\n'); });
    }
  });
}

module.exports = { tools, call, handle, serve, SETTABLE };
