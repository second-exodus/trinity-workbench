#!/usr/bin/env node
'use strict';

/**
 * mcp.js — Trinity's MCP runner and commands (engine/lib/mcp.js).
 *
 *   node trinity.js mcp run <id> [--root <project>]   what every AI system starts (the entry Trinity writes)
 *   node trinity.js mcp apply                         write the servers into every AI system that is on
 *   node trinity.js mcp list
 *   node trinity.js mcp test <id>                     start it once, show what it offers
 *   node trinity.js mcp serve                         Trinity's own server: its puzzles for the AI (lib/trinity-mcp.js)
 *   node trinity.js mcp server                        Install-Bench only: the platform server it runs (lib/server-mcp.js)
 *
 * `run` sits between the AI system and the server: it starts the server with its keys from the
 * .env, passes every message through, shows the AI only released tools (tools/list) and answers
 * a call to any other tool itself with an error that says where to release it.
 */

const path = require('node:path');
const { findProjectRoot } = require('./lib/project-root.js');
const mcp = require('./lib/mcp');
const client = require('./lib/mcp-client');

const [, , ...argv] = process.argv;
const opt = name => { const i = argv.indexOf('--' + name); return i >= 0 ? argv[i + 1] : undefined; };
const ROOT = opt('root') ? path.resolve(opt('root')) : findProjectRoot();

function run(id) {
  const s = mcp.find(ROOT, id);
  if (!s) { process.stderr.write(`trinity mcp: no server "${id}" (Einstellungen › MCP-Server)\n`); process.exit(1); }
  const known = new Map();                       // tool name → tool, from the last tools/list
  for (const t of (mcp.cached(s) || {}).tools || []) known.set(t.name, t);
  const ok = name => mcp.allowed(s, known.get(name) || { name });
  let child;
  try { child = client.start(ROOT, s).child; } catch (e) { process.stderr.write(`trinity mcp: ${e.message}\n`); process.exit(1); }
  child.stderr.pipe(process.stderr);
  const listIds = new Set();
  const lines = (stream, each) => { let buf = ''; stream.setEncoding('utf8'); stream.on('data', d => { buf += d; let i; while ((i = buf.indexOf('\n')) >= 0) { const l = buf.slice(0, i); buf = buf.slice(i + 1); each(l); } }); };

  // the AI system → the server
  lines(process.stdin, l => {
    let m; try { m = JSON.parse(l); } catch { child.stdin.write(l + '\n'); return; }
    if (m.method === 'tools/list' && m.id !== undefined) listIds.add(m.id);
    if (m.method === 'tools/call' && m.id !== undefined && !ok(m.params?.name)) {
      process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: m.id, error: { code: -32601, message: `Trinity: das Werkzeug "${m.params?.name}" ist nicht freigegeben (Einstellungen › MCP-Server › ${s.name}).` } }) + '\n');
      return;
    }
    child.stdin.write(l + '\n');
  });
  process.stdin.on('end', () => child.stdin.end());

  // the server → the AI system
  lines(child.stdout, l => {
    let m; try { m = JSON.parse(l); } catch { process.stdout.write(l + '\n'); return; }
    if (m.id !== undefined && listIds.has(m.id) && m.result && Array.isArray(m.result.tools)) {
      listIds.delete(m.id);
      for (const t of m.result.tools) known.set(t.name, t);
      m.result.tools = m.result.tools.filter(t => mcp.allowed(s, t));
      process.stdout.write(JSON.stringify(m) + '\n');
      return;
    }
    process.stdout.write(l + '\n');
  });
  child.on('exit', code => process.exit(code ?? 0));
  child.on('error', e => { process.stderr.write(`trinity mcp: ${e.message}\n`); process.exit(1); });
}

async function main() {
  const [cmd, id] = argv.filter(a => !a.startsWith('--') && a !== opt('root'));
  if (cmd === 'run' && id) return run(id);
  if (cmd === 'serve') return require('./lib/trinity-mcp').serve(ROOT);
  if (cmd === 'server') return require('./lib/server-mcp').serve(ROOT);   // Install-Bench: the platform server it runs (setup/operations)
  if (cmd === 'apply') { const r = mcp.apply(ROOT); console.log(r.touched.length || r.local.length ? [...r.touched, ...r.local].map(f => '  ' + f).join('\n') : 'nothing to change'); for (const w of r.warnings) console.log('! ' + w); return; }
  if (cmd === 'list') { for (const s of mcp.list(ROOT)) console.log(`${s.on ? '●' : '○'} ${s.id}  ${s.name} — ${s.description}${s.keys.some(k => !k.set) ? '  (Schlüssel fehlt)' : ''}`); return; }
  if (cmd === 'test' && id) {
    const r = await client.test(ROOT, id);
    if (!r.ok) { console.error(`✗ ${r.error}: ${r.detail || ''}\n${r.stderr || ''}`); process.exit(1); }
    console.log(`✓ ${r.server.name || id} antwortet nach ${r.ms} ms · ${r.tools.length} Werkzeuge`);
    for (const t of r.tools) console.log(`  ${t.annotations?.readOnlyHint ? '·' : '!'} ${t.name}`);
    return;
  }
  console.error('usage: node trinity.js mcp run <id> | serve | apply | list | test <id>');
  process.exit(2);
}

main();
