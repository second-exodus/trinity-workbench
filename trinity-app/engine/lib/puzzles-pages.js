"use strict";
const fs = require('node:fs');
const P = require('./pages');
const { forProject: textsFor } = require('./i18n');
const error = r => ({ ok: false, errors: [{ code: r.error, message: r.error }] });
const seitenPuzzle = {
  id: 'seiten',
  list(root) {
    const rows = [];
    const walk = (nodes, parent = '') => { for (const p of nodes) { rows.push({ id: p.id, title: p.title, where: p.where, parent }); walk(p.children, p.id); } };
    walk(P.tree(root)); return rows;
  },
  read(root, id) {
    const r = P.read(root, id);
    return r.ok ? { ...r, text: fs.readFileSync(P.locate(root, id).file, 'utf8') } : null;
  },
  explain(root) {
    const t = textsFor(root);
    return { about: t('pzai.p.seiten.about'), fields: {
      title: { required: true, hint: t('pzai.p.seiten.title') }, body: { hint: t('pzai.p.seiten.body') },
      parent: { hint: t('pzai.p.seiten.parent') }, where: { values: ['git', 'local'], hint: t('pzai.p.seiten.where') },
    } };
  },
  plan(root, id, input = {}) {
    if (!input || typeof input !== 'object' || Array.isArray(input)) return error({ error: 'input' });
    const before = id ? P.read(root, id) : null;
    if (before && !before.ok) return error(before);
    if ((!id || input.title !== undefined) && (typeof input.title !== 'string' || !input.title.trim())) return error({ error: 'title' });
    if (input.body !== undefined && typeof input.body !== 'string') return error({ error: 'body' });
    let dest = id ? { ok: true, id } : P.destination(root, input);
    if (id && input.parent !== undefined && input.parent !== (id.includes('/') ? id.slice(0, id.lastIndexOf('/')) : '')) return error({ error: 'top-only' });
    if (id && input.where !== undefined) dest = P.moveTarget(root, id, input.where);
    if (!dest.ok) return error(dest);
    const target = P.locate(root, dest.id), source = id ? P.locate(root, id) : null;
    const old = source ? fs.readFileSync(source.file, 'utf8') : null;
    const text = P.render(old === null ? { front: '', body: '' } : P.parse(old), { title: input.title ?? before?.title, body: input.body });
    const files = [{ path: P.display(root, target), state: old === null || dest.id !== id ? 'new' : old.replace(/\r\n/g, '\n') === text ? 'same' : 'changed' }];
    if (source && dest.id !== id) {
      files.push({ path: P.display(root, source), state: 'removed' });
      for (const child of (() => { const out = []; const walk = nodes => { for (const p of nodes) { out.push(p); walk(p.children); } }; walk(P.localTree(root)); return out; })().filter(p => p.id.startsWith(id + '/'))) {
        files.push({ path: P.display(root, P.locate(root, child.id)), state: 'removed' }, { path: P.display(root, P.locate(root, dest.id + child.id.slice(id.length))), state: 'new' });
      }
    }
    return { ok: true, id: dest.id, action: id ? 'change' : 'new', warnings: [], files, text,
      write: () => {
        let r = id ? (dest.id !== id ? P.move(root, id, input.where) : { ok: true, id }) : P.create(root, input);
        if (!r.ok) return error(r);
        const saved = P.save(root, r.id, input);
        return saved.ok ? { ...saved, id: r.id, committed: r.committed || saved.committed } : error(saved);
      } };
  },
  remove(root, id) { const r = P.remove(root, id); return r.ok ? r : error(r); },
};
require('./puzzles-internal').attach(seitenPuzzle, false);
module.exports = { seitenPuzzle };
