'use strict';

const fs   = require('node:fs');
const path = require('node:path');

/**
 * Registry je Bereich (design entwicklung/design/registry-bereich.html): what one puzzle area's REGISTRY.md lists,
 * as entries for the screen „Registry“ — each with its sentence and facts from the registry (lib/registry.js entryOf)
 * and what it uses and who uses it from the graph (lib/brain-graph.js). The screen „Graph“ uses the graph itself.
 *
 *   area(root, key) → { ok, key, file, title, intro, entries: [{ id, kind, name, file, text, facts, uses, by }] }
 *   key: areas · skills · agents · workflows · rules · conventions · mcp · hooks · modules (the list points of the graph)
 */
const KEYS = ['areas', 'skills', 'agents', 'workflows', 'rules', 'conventions', 'mcp', 'hooks', 'modules'];

function intro(text) {
  const lines = String(text || '').replace(/<!--[\s\S]*?-->/g, '').split(/\r?\n/);
  let i = lines.findIndex(l => /^#\s/.test(l));
  if (i < 0) return '';
  const out = [];
  for (i++; i < lines.length; i++) {
    const l = lines[i].trim();
    if (!l) { if (out.length) break; continue; }
    if (/^[-*#]/.test(l)) break;
    out.push(l);
  }
  return out.join(' ');
}

function area(root, key) {
  if (!KEYS.includes(key)) return { ok: false, error: 'area' };
  const g = require('./brain-graph').build(root);
  const list = 'list:' + key;
  const node = g.nodes.find(n => n.id === list);
  if (!node) return { ok: true, key, file: '', title: '', intro: '', entries: [] };
  const byId = new Map(g.nodes.map(n => [n.id, n]));
  const pick = id => { const n = byId.get(id); return n ? { id: n.id, kind: n.kind, name: n.name, file: n.file || '', gap: !!n.gap } : null; };
  const isList = id => /^(list|entry):/.test(id);
  const reg = require('./registry');
  let text = '';
  try { text = fs.readFileSync(path.resolve(root, node.file), 'utf8'); } catch { /* not written yet */ }
  const entries = g.edges.filter(e => e.from === list && e.rel === 'list').map(e => byId.get(e.to)).filter(Boolean).map(n => {
    let r = null;
    try { r = reg.entryOf(root, key, { name: n.name, file: n.file }); } catch { /* no entry */ }
    const uses = g.edges.filter(e => e.from === n.id && !isList(e.to)).map(e => ({ ...pick(e.to), rel: e.rel })).filter(x => x.id);
    const by = g.edges.filter(e => e.to === n.id && !isList(e.from)).map(e => ({ ...pick(e.from), rel: e.rel })).filter(x => x.id);
    const uniq = l => l.filter((x, i) => l.findIndex(y => y.id === x.id) === i);
    return { id: n.id, kind: n.kind, name: n.name, file: n.file || '', text: (r && !r.noDescription && r.description) || '', facts: (r && r.facts) || [], uses: uniq(uses), by: uniq(by) };
  }).sort((a, b) => a.name.localeCompare(b.name));
  return { ok: true, key, file: node.file, title: node.name, intro: intro(text), entries };
}

module.exports = { area, KEYS };
