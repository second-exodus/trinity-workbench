'use strict';
// Remote plans describe A15 writes without changing server state.
const I = require('./pages-internal');
const P = require('./pages');
const D = require('./databases');
const S = require('./storage-location');
const remote = id => typeof id === 'string' && id.startsWith('internal:');
const error = (root, r) => ({ ...r, ok: false, errors: [{ code: r.error, message: ['offline', 'conflict', 'editing', 'not-connected'].includes(r.error) ? require('./i18n').forProject(root)('pzai.internal.' + r.error) : r.error, ...(r.editor ? { editor: r.editor } : {}) }] });
async function list(root, database) {
  const rows = [];
  async function walk(nodes) { for (const p of nodes) { if (!database || p.kind === 'datenbank') { const s = database ? await D.schema(root, p.id) : null; rows.push({ id: p.id, title: p.title, where: p.where, ...(s ? { fields: s.ok ? s.fields.map(f => f.id) : [] } : {}) }); } await walk(p.children); } }
  await walk(await P.tree(root)); return rows;
}
async function plan(root, id, input, database) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return error(root, { error: 'input' });
  if (database && !id && (input.entry !== undefined || input.schema !== undefined)) return error(root, { error: 'input' });
  const before = id ? await P.read(root, id) : null;
  if (before && !before.ok) return error(root, before);
  if (before?.offline) return error(root, { error: 'offline' });
  let dest = id ? { ok: true, id } : await (database ? D : P).destination(root, input);
  if (id && input.where !== undefined) dest = await P.moveTarget(root, id, input.where);
  if (!dest.ok) return error(root, dest);
  if (input.title !== undefined && (typeof input.title !== 'string' || !input.title.trim())) return error(root, { error: 'title' });
  if (input.body !== undefined && typeof input.body !== 'string') return error(root, { error: 'body' });
  if (id && input.parent !== undefined && input.parent !== (before.parent ? 'internal:' + before.parent : '')) return error(root, { error: 'top-only' });
  let write, target = dest.id;
  if (database && id) {
    if ((input.schema !== undefined) === (input.entry !== undefined)) return error(root, { error: 'input' });
    if (input.schema !== undefined) {
      const r = D.validateSchema(input.schema); if (!r.ok) return error(root, r);
      write = () => D.setSchema(root, id, input.schema);
    } else {
      const e = input.entry; if (!e || typeof e !== 'object' || Array.isArray(e)) return error(root, { error: 'entry' });
      const chosen = e.id === undefined ? await D.entryId(root, id, e.title) : { ok: true, eid: e.id }; if (!chosen.ok) return error(root, chosen);
      if (e.id !== undefined) { const r = await D.entry(root, id, e.id); if (!r.ok) return error(root, r); }
      const r = await D.planEntry(root, id, chosen.eid, e); if (!r.ok) return error(root, r);
      target += '#' + chosen.eid;
      write = async () => { const r = await (e.id === undefined ? D.add(root, id, e) : D.update(root, id, e.id, e)); return { ...r, id: target }; };
    }
  } else {
    write = async () => {
      const r = id ? dest.id !== id ? await P.move(root, id, input.where) : { ok: true, id } : await (database ? D : P).create(root, input);
      if (!r.ok) return r;
      const saved = await P.save(root, r.id, { ...input, version: input.version ?? (dest.id === id ? before?.version : undefined) });
      return { ...saved, id: r.id, committed: r.committed || saved.committed };
    };
  }
  return { ok: true, id: target, action: id ? 'change' : 'new', warnings: [], files: [{ path: target, state: id ? 'changed' : 'new' }], write: async () => { const r = await write(); return r.ok ? r : error(root, r); } };
}
function attach(puzzle, database) {
  const original = { ...puzzle };
  puzzle.list = root => I.ready(root) || require('node:fs').existsSync(I.cacheFile(root)) ? list(root, database) : original.list(root);
  puzzle.read = (root, ref) => {
    if (!remote(ref)) return original.read(root, ref);
    return (async () => {
      const [id, eid, extra] = ref.split('#'); if (extra !== undefined) return null;
      if (database && eid !== undefined) { const r = await D.entry(root, id, eid); return r.ok ? { ...r, text: r.body } : null; }
      const r = await P.read(root, id); if (!r.ok) return null;
      if (!database) return { ...r, text: P.render({ front: '', body: r.body }, { title: r.title, kind: r.kind }) };
      const s = await D.schema(root, id), e = await D.entries(root, id); return s.ok && e.ok ? { ...r, schema: { fields: s.fields, views: s.views }, entries: e.entries } : null;
    })();
  };
  puzzle.plan = (root, id, input = {}) => remote(id) || remote(input.parent) || input.where === 'internal' || (!id && (input.where ?? S.where(root, database ? 'databases' : 'pages')) === 'internal') ? plan(root, id, input, database) : original.plan(root, id, input);
  puzzle.remove = (root, ref) => {
    if (!remote(ref)) return original.remove(root, ref);
    const [id, eid, extra] = ref.split('#'); if (extra !== undefined) return error(root, { error: 'id' });
    return Promise.resolve(eid === undefined ? P.remove(root, id) : D.remove(root, id, eid)).then(r => r.ok ? r : error(root, r));
  };
  puzzle.explain = root => { const r = original.explain(root); if (I.ready(root)) r.fields.where.values.push('internal'); return r; };
}
module.exports = { attach };
