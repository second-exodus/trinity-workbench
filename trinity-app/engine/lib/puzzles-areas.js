'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { forProject: textsFor } = require('./i18n');

/**
 * Two puzzles for Trinity's own MCP server (engine/lib/puzzles.js), Thema B (T-PR53):
 *   areas       Brain › Bereiche (lib/areas.js): the areas with how much of their blueprint is met, one area with the
 *               state of every condition, and saving which puzzle meets which condition (or that one is not needed)
 *   blueprints  the blueprints (lib/blueprints.js): Basis (the standards), Trinity's own, the project's own; an own one
 *               is written as its Markdown text, read strictly
 * Areas are overviews: nothing here switches or changes a puzzle. Saving does not commit, like every other puzzle.
 */
const isObj = v => !!v && typeof v === 'object' && !Array.isArray(v);
const slash = s => s.split(path.sep).join('/');
const state = (root, file) => ({ path: slash(path.relative(root, file)), state: fs.existsSync(file) ? 'changed' : 'new' });
const fail = (t, code, vars = {}) => ({ ok: false, errors: [{ code, message: t('pzai.ar.err.' + code, vars) }] });

const areasPuzzle = {
  id: 'areas',
  list(root) { return require('./areas').list(root); },
  read(root, id) {
    const A = require('./areas'), a = A.one(root, id);
    if (!a) return null;
    const migrationWarnings = A.migrationWarnings(root);
    return { ...a, ...(migrationWarnings.length ? { migrationWarnings } : {}), live: require('./area-live').forArea(root, a) };
  },
  explain(root) {
    const t = textsFor(root), A = require('./areas');
    return { about: t('pzai.p.areas.about'), fields: {
      action: { values: ['supplement-start'], hint: t('ar.start.text', { action: t('ar.start.add') }) },
      name: { required: true, hint: t('pzai.ar.name') },
      description: { hint: t('pzai.ar.description') },
      blueprint: { values: ['', ...require('./blueprints').list(root).filter(b => !b.errors).map(b => b.id)], hint: t('pzai.ar.blueprint') },
      blueprintDesign: { hint: t('ar.design.mcp'), needs: require('./blueprints').NEEDS, structure: { draft: false, topics: [{ name: 'string', description: 'string', conditions: [{ text: 'string', needs: ['skill'] }] }] } },
      puzzles: { hint: t('pzai.ar.puzzles', { kinds: A.KINDS.join(', ') }) },
      met: { hint: t('pzai.ar.met') },
      secretStore: { question: t('ar.store.question'), hint: t('ar.store.metadata'), stores: require('./secret-store').STORES, recommended: 'vaultwarden', project: 'https://github.com/dani-garcia/vaultwarden', fields: ['store', 'where', 'note'], choices: { vaultwarden: t('ar.store.vaultwarden'), other: t('ar.store.other'), none: t('ar.store.none') } },
      notNeeded: { hint: t('pzai.ar.notNeeded') },
      takeVersion: { values: [true], hint: t('pzai.ar.takeVersion') },
      board: { hint: t('pzai.ar.board', { rels: A.RELS.join(', ') }) },
      arrange: { values: [true], hint: t('pzai.ar.arrange') },
      picture: { hint: t('pzai.ar.picture') },
    } };
  },
  plan(root, id, input) {
    const t = textsFor(root), A = require('./areas');
    const i = isObj(input) ? input : {};
    if (i.action === 'supplement-start') {
      const S = require('./areas-start'), pending = S.pending(root);
      return { ok: true, id: 'start', action: 'supplement-start', warnings: [],
        files: [...pending.flatMap(a => [state(root, path.join(A.dirOf(root), a.id, A.FILE)), state(root, path.join(A.dirOf(root), a.id, A.BOARD))]), state(root, S.ledgerFile(root))],
        write: () => S.supplement(root) };
    }
    const aid = String(id || i.id || '').trim() || require('./blueprints').slug(i.name || '');
    if (!/^[a-z0-9][a-z0-9-]{0,63}$/.test(aid)) return fail(t, 'id');
    const now = A.one(root, aid);
    // a picture of the area, a topic or a condition (lib/area-media.js), the same as on the page; Basis too
    if (i.picture !== undefined) {
      const M = require('./area-media'), pc = isObj(i.picture) ? i.picture : {}, what = String(pc.what || 'area');
      if (!now) return fail(t, 'name');
      const base = M.baseOf(what);
      if (!base) return fail(t, 'picture');
      let body = { remove: true };
      if (pc.remove !== true) {
        const abs = pc.path ? require('./platform-take').safeTarget(root, String(pc.path)) : null;
        const fromFile = !!abs && fs.existsSync(abs) && fs.statSync(abs).isFile();
        body = { mime: String(pc.mime || (fromFile ? M.MIME[path.extname(abs).toLowerCase()] || '' : '')), data: fromFile ? fs.readFileSync(abs).toString('base64') : typeof pc.data === 'string' ? pc.data : '' };
        if (!body.mime || !body.data) return fail(t, 'picture');
      }
      const where = path.join(path.dirname(path.resolve(root, now.file)), 'media', 'pictures', base);
      return { ok: true, id: aid, action: 'update', warnings: [], files: [{ path: slash(path.relative(root, where)) + '.*', state: body.remove ? 'removed' : 'changed' }],
        write: () => { const r = M.set(root, aid, what, body); return r.ok ? { ok: true, id: aid } : fail(t, 'picture'); } };
    }
    if (!now && !String(i.name || '').trim()) return fail(t, 'name');
    if (i.blueprint && !(i.blueprint === A.LOCAL ? now?.localBlueprint : require('./blueprints').one(root, i.blueprint))) return fail(t, 'blueprint', { id: i.blueprint });
    const file = now ? path.resolve(root, now.file) : path.join(A.dirOf(root), aid, A.FILE);
    if (i.secretStore !== undefined && !require('./secret-store').clean(i.secretStore)) return fail(t, 'secretStore');
    const files = [state(root, file)];
    if (i.blueprintDesign !== undefined) {
      const design = A.designBlueprint(aid, i.name ?? now?.name, i.blueprintDesign);
      if (!design.ok) return { ok: false, errors: [{ code: 'design', message: t('ar.design.invalid') }] };
      files.push(state(root, A.designPath(file, i.blueprintDesign.draft)));
      const draft = path.join(path.dirname(file), A.DRAFT);
      if (!i.blueprintDesign.draft && fs.existsSync(draft)) files.push({ path: slash(path.relative(root, draft)), state: 'removed' });
    }
    if (i.secretStore !== undefined) files.push(state(root, require('./paths').paths(root).projectConfigFile));
    return { ok: true, id: aid, action: now ? 'update' : 'create', warnings: [], files,
      write: () => { const r = A.save(root, aid, i); return r.ok ? { ok: true, id: aid } : r.error === 'design' ? { ok: false, errors: [{ code: 'design', message: t('ar.design.invalid') }] } : fail(t, r.error, { key: r.key || '' }); } };
  },
  remove(root, id) {
    const t = textsFor(root), A = require('./areas');
    const r = A.remove(root, id);
    return r.ok ? { ok: true } : r.error === 'conflict' ? { ok: false, errors: [{ code: 'conflict', message: t('ar.migration', { paths: A.migrationWarnings(root).join(', ') }) }] } : fail(t, r.error);
  },
};

const blueprintsPuzzle = {
  id: 'blueprints',
  list(root) { return require('./blueprints').list(root); },
  read(root, id) {
    const b = require('./blueprints').one(root, id);
    if (!b) return null;
    const migrationWarnings = require('./area-paths').locations(root, 'blueprints').warnings;
    return migrationWarnings.length ? { ...b, migrationWarnings } : b;
  },
  explain(root) {
    const t = textsFor(root), B = require('./blueprints');
    return { about: t('pzai.p.blueprints.about'), fields: { text: { required: true, hint: t('pzai.bp.text', { needs: B.NEEDS.join(', ') }) } } };
  },
  plan(root, id, input) {
    const t = textsFor(root), B = require('./blueprints');
    const i = isObj(input) ? input : {};
    const r = B.parse(i.text);
    if (!r.ok) return { ok: false, errors: r.errors.map(e => ({ code: e.code, line: e.line, message: t('pzai.bp.err.' + e.code, { line: e.line, value: e.value || '', known: e.known || '' }) })) };
    if (r.blueprint.id === 'basis') return { ok: false, errors: [{ code: 'basis', message: t('pzai.bp.err.basis') }] };
    if (id && id !== r.blueprint.id) return { ok: false, errors: [{ code: 'rename', message: t('pzai.bp.err.rename', { id }) }] };
    B.one(root, r.blueprint.id);
    const file = path.join(B.ownDir(root), r.blueprint.id, B.FILE);
    return { ok: true, id: r.blueprint.id, action: fs.existsSync(file) ? 'update' : 'create', warnings: [], files: [state(root, file)],
      write: () => { const w = B.save(root, i.text); return w.ok ? { ok: true, id: w.id } : { ok: false, errors: w.errors }; } };
  },
  remove(root, id) {
    const t = textsFor(root);
    const r = require('./blueprints').remove(root, id);
    return r.ok ? { ok: true } : { ok: false, errors: [{ code: r.error, message: t('pzai.bp.err.' + r.error) }] };
  },
};

module.exports = { areasPuzzle, blueprintsPuzzle };
