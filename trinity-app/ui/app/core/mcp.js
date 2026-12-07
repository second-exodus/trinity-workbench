// What the workbench makes of a tool an MCP server reports (engine/lib/mcp-client.js „Testen“):
// whether it only reads, which inputs it takes (from its JSON schema), and how its answer reads.

/** read | write | delete — from the server's own hints; without a hint it counts as changing. */
export function toolKind(tool) {
  const a = (tool && tool.annotations) || {};
  if (a.readOnlyHint === true) return 'read';
  if (a.destructiveHint === true) return 'delete';
  return 'write';
}

/** The inputs of a tool as fields: { name, type, required, description, enum, default }. */
export function fields(schema) {
  const s = schema || {}, req = new Set(s.required || []);
  return Object.entries(s.properties || {}).map(([name, p]) => ({
    name, type: Array.isArray(p.type) ? p.type.find(x => x !== 'null') || 'string' : p.type || (p.enum ? 'string' : 'string'),
    required: req.has(name), description: p.description || p.title || '', enum: Array.isArray(p.enum) ? p.enum : null, default: p.default,
  }));
}

/** Form values (strings) → the arguments the tool gets; empty optional fields are left out. → { args, bad } */
export function argsFrom(list, values) {
  const args = {};
  for (const f of list) {
    const v = values[f.name];
    if (v === undefined || v === '' || v === null) continue;
    if (f.type === 'boolean') { args[f.name] = v === true || v === 'true'; continue; }
    if (f.type === 'number' || f.type === 'integer') { const n = Number(v); if (Number.isNaN(n)) return { args, bad: f.name }; args[f.name] = n; continue; }
    if (f.type === 'array' || f.type === 'object') { try { args[f.name] = JSON.parse(v); } catch { return { args, bad: f.name }; } continue; }
    args[f.name] = String(v);
  }
  return { args, bad: '' };
}

/** A tools/call result → parts to show: text (JSON pretty when it is JSON), image, or the raw rest. */
export function resultParts(result) {
  const out = [];
  for (const c of (result && result.content) || []) {
    if (c.type === 'text') {
      let pretty = '';
      try { const j = JSON.parse(c.text); if (j && typeof j === 'object') pretty = JSON.stringify(j, null, 2); } catch { /* plain text */ }
      out.push(pretty ? { kind: 'json', text: pretty } : { kind: 'text', text: c.text });
    } else if (c.type === 'image' && c.data) out.push({ kind: 'image', src: `data:${c.mimeType || 'image/png'};base64,${c.data}` });
    else out.push({ kind: 'json', text: JSON.stringify(c, null, 2) });
  }
  if (result && result.structuredContent) out.push({ kind: 'json', text: JSON.stringify(result.structuredContent, null, 2) });
  return out;
}
