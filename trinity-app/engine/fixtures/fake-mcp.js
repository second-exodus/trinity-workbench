'use strict';

// A tiny MCP server for the tests: two tools (one only reads, one changes), stdio, one JSON per line.
let buf = '';
const send = m => process.stdout.write(JSON.stringify({ jsonrpc: '2.0', ...m }) + '\n');
process.stdout.write('fake-mcp starting (a log line that is not JSON)\n');
process.stdin.setEncoding('utf8');
process.stdin.on('data', d => {
  buf += d;
  let i;
  while ((i = buf.indexOf('\n')) >= 0) {
    const l = buf.slice(0, i); buf = buf.slice(i + 1);
    if (!l.trim()) continue;
    const m = JSON.parse(l);
    if (m.id === undefined) continue;
    if (m.method === 'initialize') send({ id: m.id, result: { protocolVersion: m.params.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: 'fake', version: '1.0' } } });
    else if (m.method === 'tools/list') send({ id: m.id, result: { tools: [
      { name: 'read_item', description: 'Reads an item.', inputSchema: { type: 'object', required: ['id'], properties: { id: { type: 'number', description: 'Item number' } } }, annotations: { readOnlyHint: true } },
      { name: 'delete_item', description: 'Deletes an item.', inputSchema: { type: 'object', properties: { id: { type: 'number' } } }, annotations: { readOnlyHint: false, destructiveHint: true } },
    ] } });
    // list_items (not listed, so the tool list stays two): a list as a task source reads it (task-fields.test.js)
    else if (m.method === 'tools/call' && m.params.name === 'list_items') send({ id: m.id, result: { content: [{ type: 'text', text: JSON.stringify({ issues: [
      { key: 'W-1', title: 'Login hakt', status: 'Offen', flagged: false, due: '2026-10-30', points: 3 },
      { key: 'W-2', title: 'Export leer', status: 'In Arbeit', flagged: true, due: '2026-11-02', points: 5 },
      { key: 'W-3', title: 'Logo unscharf', status: 'Offen', flagged: false, due: '2026-11-04', points: 1 },
      { key: 'W-4', title: 'Suche langsam', status: m.params.arguments && m.params.arguments.extra ? 'Review' : 'Offen', flagged: false, due: '2026-11-09', points: 8 },
    ] }) }] } });
    else if (m.method === 'tools/call') send({ id: m.id, result: { content: [{ type: 'text', text: JSON.stringify({ tool: m.params.name, args: m.params.arguments, secret: process.env.FAKE_SECRET || null }) }] } });
    else send({ id: m.id, error: { code: -32601, message: 'unknown method' } });
  }
});
process.stdin.on('end', () => process.exit(0));
