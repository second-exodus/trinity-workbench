'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { forProject } = require('./i18n');

/**
 * The secrets store and its Tresore as puzzles (lib/puzzles.js, Trinity's MCP server) — names only. The AI may list,
 * read, plan, save and remove entries; a value never goes through here (the person enters it in Memory › Secrets or
 * Einstellungen › Secrets). Tresore: their access only by name, too.
 *   secrets         list, read, explain, plan (check/save), remove — lib/secrets.js
 *   secret-vaults   list, read, explain, plan, remove — lib/secret-vaults.js
 */
const slash = p => String(p).split(path.sep).join('/');
const rel = (root, f) => slash(path.relative(root, f));
const readText = f => { try { return fs.readFileSync(f, 'utf8'); } catch { return null; } };

const secretsPuzzle = {
  id: 'secrets',
  list(root) { return require('./secrets').list(root).map(s => ({ id: s.name, kind: s.kind, for: s.for, vault: s.vault, allow: s.allow })); },
  read(root, id) { const S = require('./secrets'); const s = S.read(root, id); return s ? { ...s, users: S.usersOf(root, id) } : null; },
  explain(root) {
    const t = forProject(root); const S = require('./secrets'); const V = require('./secret-vaults');
    return { about: t('pzai.p.secrets.about'), file: rel(root, S.fileOf(root)), fields: {
      name: { required: true, hint: t('pzai.sec.name') }, kind: { values: S.KINDS }, for: {}, vault: { values: V.list(root).map(v => v.id) },
      ref: {}, allow: { hint: t('pzai.sec.allow') }, renew: { hint: 'YYYY-MM-DD' } } };
  },
  plan(root, id, input) {
    const t = forProject(root); const S = require('./secrets');
    const before = id ? S.read(root, id) : null;
    if (id && !before) return { ok: false, errors: [{ code: 'secret-missing', message: t('sec.err.secret-missing') }] };
    const i = { ...(before || {}), ...(input || {}) };
    if ('value' in (input || {})) return { ok: false, errors: [{ code: 'value', message: t('pzai.sec.noValue') }] };
    const merged = S.clean({ ...i, name: before ? (input && input.name) || id : String(i.name || '') });
    const now = readText(S.fileOf(root));
    const all = S.list(root).filter(x => x.name !== (id || merged.name)).concat(merged);
    const text = S.render(all);
    return { ok: true, id: merged.name, action: before ? 'change' : 'new', warnings: [], text,
      files: [{ path: rel(root, S.fileOf(root)), state: now === null ? 'new' : 'changed' }],
      write: () => { const r = S.save(root, merged, { was: before ? id : null }); return r.ok ? r : { ok: false, errors: [{ code: r.error, message: t('sec.err.' + r.error) }] }; } };
  },
  remove(root, id) {
    const r = require('./secrets').remove(root, id);
    return r.ok ? { ok: true } : { ok: false, errors: [{ code: r.error, message: forProject(root)('sec.err.' + r.error, { list: (r.users || []).join(', ') }) }] };
  },
};

const secretVaultsPuzzle = {
  id: 'secret-vaults',
  list(root) { return require('./secret-vaults').list(root).map(v => ({ id: v.id, name: v.name, kind: v.kind, builtIn: !!v.builtIn, file: v.file || '' })); },
  read(root, id) { const V = require('./secret-vaults'); const v = V.read(root, id); return v ? { ...v, default: V.defaultOf(root) === id } : null; },
  explain(root) {
    const t = forProject(root); const V = require('./secret-vaults');
    return { about: t('pzai.p.secret-vaults.about'), file: rel(root, V.dirOf(root)) + '/<id>.md', fields: {
      id: {}, name: {}, kind: { values: Object.keys(V.KINDS).filter(k => !V.KINDS[k].builtIn) }, url: {}, mount: {}, path: {}, namespace: {}, tenant: {}, clientId: {},
      auth: { values: ['token', 'approle', 'client-secret'] }, keys: { hint: t('pzai.sec.access') } } };
  },
  plan(root, id, input) {
    const t = forProject(root); const V = require('./secret-vaults');
    const before = id ? V.read(root, id) : null;
    if (id && (!before || before.builtIn)) return { ok: false, errors: [{ code: before ? 'built-in' : 'vault-missing', message: t('sec.err.' + (before ? 'built-in' : 'vault-missing')) }] };
    const merged = V.clean({ ...(before || {}), ...(input || {}), id: before ? id : String((input || {}).id || '') });
    const file = path.join(V.dirOf(root), merged.id + '.md'), now = readText(file), text = V.render(merged);
    return { ok: true, id: merged.id, action: now === null ? 'new' : 'change', warnings: [], text, files: [{ path: rel(root, file), state: now === null ? 'new' : 'changed' }],
      write: () => { const r = V.save(root, { ...merged, kind: (input || {}).kind || (before || {}).kind }, { was: before ? id : null }); return r.ok ? r : { ok: false, errors: [{ code: r.error, message: t('sec.err.' + r.error) }] }; } };
  },
  remove(root, id) {
    const r = require('./secret-vaults').remove(root, id);
    return r.ok ? { ok: true } : { ok: false, errors: [{ code: r.error, message: forProject(root)('sec.err.' + r.error, { list: (r.secrets || []).join(', ') }) }] };
  },
};

module.exports = { secretsPuzzle, secretVaultsPuzzle };
