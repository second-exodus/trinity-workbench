'use strict';

const path = require('node:path');
const fs = require('node:fs');
const { forProject: textsFor } = require('./i18n');

/**
 * The puzzle „ai-systems“ for Trinity's MCP server (engine/lib/puzzles.js; T-C3RC step 1, lib/ai-systems.js): the AIs as
 * entries — list (with on/off), read one, add or change one (writes trinity-brain/ai/<id>/KI.md, switches it on, places
 * its skills and instruction file), remove an added one. The same as Brain › Agents › PFC › „+ KI hinzufügen“.
 */
const isObj = v => !!v && typeof v === 'object' && !Array.isArray(v);
const fail = (t, code, vars = {}) => ({ ok: false, errors: [{ code, message: t('pzai.ais.err.' + code, vars) }] });

const aiSystemsPuzzle = {
  id: 'ai-systems',
  list(root) { return require('./ai-systems').page(root).entries.map(e => ({ id: e.id, name: e.name, on: e.on, builtin: e.builtin, file: e.file || '' })); },
  read(root, id) { const A = require('./ai-systems'); const e = A.one(root, id); return e ? { ...e, brain: A.brainPaths(root) } : null; },
  explain(root) {
    const t = textsFor(root), A = require('./ai-systems');
    return { about: t('pzai.p.ai-systems.about'), fields: {
      template: { values: A.templates().map(x => x.id), hint: t('pzai.ais.template') },
      name: { required: true, hint: t('pzai.ais.name') },
      rows: { hint: t('pzai.ais.rows', { types: A.TYPES.join(', '), forms: Object.entries(A.FORMS).map(([k, v]) => k + ': ' + v.join('|')).join('; '), levels: A.LEVELS.join(', ') }) },
    } };
  },
  plan(root, id, input) {
    const t = textsFor(root), A = require('./ai-systems');
    const i = isObj(input) ? input : {};
    const tp = i.template ? A.templates().find(x => x.id === i.template) : null;
    if (i.template && !tp) return fail(t, 'template', { id: i.template });
    const aid = String(id || i.id || (tp && tp.id) || '').trim();
    const entry = { name: String(i.name || (tp && tp.name) || '').trim(), short: tp ? tp.short : '', color: tp ? tp.color : '', rows: Array.isArray(i.rows) ? i.rows : tp ? tp.rows : [] };
    if (!entry.name) return fail(t, 'name');
    const p = A.parse(A.render({ ...entry, rows: entry.rows.map(r => ({ type: String(r.type), where: String(r.where || ''), form: String(r.form), level: String(r.level || 'projekt') })) }));
    if (p.error) return fail(t, p.error, { value: p.value || '' });
    if (!/^[a-z0-9][a-z0-9-]{0,40}$/.test(aid)) return fail(t, 'id');
    const file = A.fileOf(root, aid);
    return { ok: true, id: aid, action: fs.existsSync(file) ? 'update' : 'create', warnings: [],
      files: [{ path: path.relative(root, file).split(path.sep).join('/'), state: fs.existsSync(file) ? 'changed' : 'new' }],
      write: () => { const r = A.addAndSync(root, aid, entry, { commit: false }); return r.ok ? { ok: true, id: aid } : fail(t, r.error, { value: r.value || '' }); } };
  },
  remove(root, id) {
    const t = textsFor(root);
    const r = require('./ai-systems').remove(root, id);
    return r.ok ? { ok: true } : fail(t, r.error);
  },
};

module.exports = { aiSystemsPuzzle };
