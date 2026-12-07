'use strict';
const fs = require('node:fs');
const path = require('node:path');
const D = require('./databases');
const P = require('./pages');
const K = require('./kinds');
const { forProject: textsFor } = require('./i18n');
const error = r => ({ ok: false, errors: [{ code: r.error, message: r.error, ...(r.field ? { field: r.field } : {}) }] });
const split = id => String(id || '').split('#');
const display = (root, p, file) => P.display(root, { ...p, file });
function filePlan(root, p, file, text) {
  const old = fs.existsSync(file) ? fs.readFileSync(file, 'utf8').replace(/\r\n/g, '\n') : null;
  return { path: display(root, p, file), state: old === null ? 'new' : old === text ? 'same' : 'changed', text };
}
const datenbankenPuzzle = {
  id: 'datenbanken',
  list(root) {
    const rows = [];
    const walk = nodes => { for (const p of nodes) { if (p.kind === 'datenbank') { const s = D.schema(root, p.id); rows.push({ id: p.id, title: p.title, where: p.where, fields: s.ok ? s.fields.map(f => f.id) : [] }); } walk(p.children); } };
    walk(P.tree(root)); return rows;
  },
  read(root, ref) {
    const [id, eid, extra] = split(ref); if (extra !== undefined) return null;
    if (eid !== undefined) { const r = D.entry(root, id, eid); return r.ok ? { ...r, text: fs.readFileSync(D.locate(root, id, eid).file, 'utf8') } : null; }
    const s = D.schema(root, id), r = D.entries(root, id);
    return s.ok && r.ok ? { ...P.read(root, id), schema: { fields: s.fields, views: s.views }, entries: r.entries } : null;
  },
  explain(root) {
    const t = textsFor(root);
    return { about: t('pzai.p.datenbanken.about'), types: K.TYPES, fields: { title: { hint: t('pzai.p.datenbanken.title') }, parent: { hint: t('pzai.p.datenbanken.parent') }, where: { values: ['git', 'local'] }, schema: { hint: t('pzai.p.datenbanken.schema'), shape: { fields: [{ id: 'slug', name: 'Name', type: K.TYPES, values: ['choice/multi'], required: false }], views: [{ id: 'slug', name: 'Name', type: ['table', 'board', 'list'], group: 'choice-field-id', sort: { field: 'field-id', dir: ['asc', 'desc'] }, hide: ['field-id'] }] } }, entry: { hint: t('pzai.p.datenbanken.entry'), shape: { id: 'optional-slug', title: 'Title', fields: { 'field-id': 'value' }, body: 'Markdown' } } } };
  },
  plan(root, id, input = {}) {
    if (!input || typeof input !== 'object' || Array.isArray(input)) return error({ error: 'input' });
    if (!id) {
      if (input.entry !== undefined || input.schema !== undefined) return error({ error: 'input' });
      const p = D.destination(root, input); if (!p.ok) return error(p);
      const files = [filePlan(root, p, p.file, P.render({ front: '', body: '' }, { title: p.title, kind: 'datenbank' })), filePlan(root, p, path.join(p.dir, 'fields.json'), JSON.stringify(D.defaults(), null, 2) + '\n')];
      return { ok: true, id: p.id, action: 'new', warnings: [], files, write: () => { const r = D.create(root, input); return r.ok ? r : error(r); } };
    }
    const p = D.locate(root, id); if (!p.ok) return error(p);
    if ((input.schema !== undefined) === (input.entry !== undefined)) return error({ error: 'input' });
    let files, write, target = id;
    if (input.schema !== undefined) {
      const r = D.validateSchema(input.schema); if (!r.ok) return error(r);
      files = [filePlan(root, p, path.join(p.dir, 'fields.json'), JSON.stringify({ fields: r.fields, views: r.views }, null, 2) + '\n')];
      write = () => D.setSchema(root, id, input.schema);
    } else {
      const e = input.entry;
      if (!e || typeof e !== 'object' || Array.isArray(e)) return error({ error: 'entry' });
      const chosen = e.id === undefined ? D.entryId(root, id, e.title) : { ok: true, eid: e.id };
      if (!chosen.ok) return error(chosen);
      if (e.id !== undefined) { const r = D.entry(root, id, e.id); if (!r.ok) return error(r); }
      const r = D.planEntry(root, id, chosen.eid, e); if (!r.ok) return error(r);
      files = [filePlan(root, r.p, r.p.file, r.text)]; target += '#' + chosen.eid;
      write = () => { const r = e.id === undefined ? D.add(root, id, e) : D.update(root, id, e.id, e); return { ...r, id: id + '#' + (r.eid || e.id) }; };
    }
    return { ok: true, id: target, action: 'change', warnings: [], files, write: () => { const r = write(); return r.ok ? r : error(r); } };
  },
  remove(root, ref) {
    const [id, eid, extra] = split(ref); if (extra !== undefined) return error({ error: 'id' });
    const p = D.locate(root, id); if (!p.ok) return error(p);
    const r = eid === undefined ? P.remove(root, id) : D.remove(root, id, eid);
    return r.ok ? r : error(r);
  },
};
require('./puzzles-internal').attach(datenbankenPuzzle, true);
module.exports = { datenbankenPuzzle };
