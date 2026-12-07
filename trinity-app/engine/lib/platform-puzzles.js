'use strict';

/**
 * platform-puzzles — internal › Projekt › Puzzles for another project (T-DX9D, design entwicklung/design/puzzles-reiter.html):
 * Brain and Memory of that project, read from the read copy of its repo (Thema F, lib/platform-repo.js materialize)
 * with the same puzzle functions the AI uses over MCP (lib/puzzles.js list/read). Reading only — nobody writes into
 * another project (decided 2026-11-16).
 *
 *   KINDS                       nav id of the workbench sidebar → puzzle id (T-AT7D: also prompts, secrets — names only —,
 *                               Tresore, agent teams, background agents, formats, storages, PFC)
 *   list(root, id, nav)         { ok, kind, items: [{ id, name, description, file }], fromRepo }
 *   item(root, id, nav, itemId) { ok, kind, item: { …fields of read }, text, file, fromRepo }
 */

const fs = require('node:fs');
const path = require('node:path');

const KINDS = { areas: 'areas', rules: 'rules', conventions: 'conventions', skills: 'skills', prompts: 'prompts', agents: 'agents', hooks: 'hooks', mcp: 'mcp', project: 'project-docs', modules: 'modules', assets: 'assets',
  secrets: 'secrets', vaults: 'secret-vaults', agentTeams: 'workflows', bgAgents: 'background-agents', formats: 'agent-formats', storages: 'agent-storages', pfc: 'pfc' };
// a few fields of a row that the list shows (never a value of a secret: the puzzles give names only)
const ROW = { secrets: ['kind', 'vault', 'allow'], vaults: ['kind', 'builtIn'], bgAgents: ['agent', 'trigger', 'schedule', 'on'], storages: ['kind', 'builtIn'], pfc: ['system', 'exists'] };
const SHORT = 400;

async function snapshot(root, id) {
  const m = await require('./platform-repo').materialize(root, id);
  return m.ok ? { ok: true, dir: m.dir, fromRepo: { branch: m.branch, commit: m.commit, at: m.readAt } } : { ok: false, error: m.error || 'x' };
}
function puzzleOf(dir, nav) {
  const kind = KINDS[nav];
  if (!kind) return { error: 'kind' };
  const g = require('./puzzles').get(dir, kind);
  return g.puzzle ? { kind, p: g.puzzle } : { error: 'kind' };
}
const text = v => (typeof v === 'string' ? v : '');
// a file of the snapshot, only inside it
function fileText(dir, file) {
  if (!file || /^https?:/.test(file)) return '';
  const abs = path.resolve(dir, file);
  if (!abs.startsWith(path.resolve(dir) + path.sep)) return '';
  try { const st = fs.statSync(abs); return st.isFile() && st.size <= 512 * 1024 ? fs.readFileSync(abs, 'utf8') : ''; } catch { return ''; }
}

async function list(root, id, nav) {
  const s = await snapshot(root, id); if (!s.ok) return s;
  const q = puzzleOf(s.dir, nav); if (q.error) return { ok: false, error: q.error };
  let items = [];
  try { items = await q.p.list(s.dir); } catch (e) { return { ok: false, error: e.message || 'x' }; }
  const keep = ROW[nav] || [];
  const out = (items || []).map(x => ({ id: String(x.id), name: x.name || x.title || x.id, description: text(x.description || x.note || x.for).slice(0, SHORT), file: x.file || '',
    ...(keep.length ? { info: Object.fromEntries(keep.filter(k => x[k] !== undefined).map(k => [k, x[k]])) } : {}) }));
  // secrets: whether the team vault holds a value — a yes or no from the server, never the value
  if (nav === 'secrets') {
    try {
      const r = await require('./platform').callAs(root, 'GET', `/projects/${encodeURIComponent(id)}/secrets`);
      const there = new Set(r.status === 200 ? (r.body.secrets || []).filter(x => x.set).map(x => x.name) : []);
      for (const x of out) x.info = { ...(x.info || {}), inTeam: there.has(x.id) };
    } catch { /* without the server: names only */ }
  }
  return { ok: true, kind: q.kind, fromRepo: s.fromRepo, items: out };
}

async function item(root, id, nav, itemId) {
  const s = await snapshot(root, id); if (!s.ok) return s;
  const q = puzzleOf(s.dir, nav); if (q.error) return { ok: false, error: q.error };
  let r = null;
  try { r = await q.p.read(s.dir, String(itemId || '')); } catch (e) { return { ok: false, error: e.message || 'x' }; }
  if (!r || r.ok === false || r.error) return { ok: false, error: 'missing' };
  const file = r.file || '';
  return { ok: true, kind: q.kind, fromRepo: s.fromRepo, item: r, file, text: text(r.text) || fileText(s.dir, file) };
}

module.exports = { KINDS, list, item, fileText };
