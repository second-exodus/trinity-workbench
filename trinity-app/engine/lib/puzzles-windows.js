'use strict';

const fs   = require('node:fs');
const path = require('node:path');

const { forProject } = require('./i18n');

/**
 * The puzzle "windows" for Trinity's own MCP server (engine/lib/puzzles.js): the Fenster (engine/lib/windows.js) —
 * anything of Trinity in a window of its own. The team's in the brain, one's own in the home. Saving goes through the
 * same save the UI uses; opening one is trinity_window open (the workbench starts it). Shared to trinity-internal as
 * the kind "windows" (contract 1.15): the file, and with an own page or widget the block along (lib/platform-share.js).
 */

const isObj = v => !!v && typeof v === 'object' && !Array.isArray(v);
const slash = s => s.split(path.sep).join('/');
const state = f => (fs.existsSync(f) ? 'changed' : 'new');
const fileOf = (root, w) => path.join(require('./windows').dirOf(root, w.scope), w.id + '.json');

const windowsPuzzle = {
  id: 'windows',
  list(root) {
    return require('./windows').list(root).windows.map(w => ({ id: w.id, name: w.name, shows: w.shows, for: w.scope, scope: w.scope,
      file: w.scope === 'team' ? slash(path.relative(root, fileOf(root, w))) : undefined }));
  },
  read(root, id) {
    const w = require('./windows').find(root, id);
    if (!w) return null;
    const { scope, ...win } = w;
    return { ...win, for: scope, file: scope === 'team' ? slash(path.relative(root, fileOf(root, w))) : fileOf(root, w) };
  },
  explain(root) {
    const t = forProject(root), W = require('./windows');
    return {
      about: t('pzai.p.windows.about'),
      fields: {
        name: { required: true, hint: t('pzai.win.name') },
        shows: { required: true, hint: t('pzai.win.shows'), kinds: W.KINDS },
        size: { standard: { w: 1100, h: 760 }, hint: t('pzai.win.size') },
        place: { values: W.PLACES, standard: 'last', hint: t('pzai.win.place') },
        start: { standard: false, hint: t('pzai.win.start') },
        top: { standard: false, hint: t('pzai.win.top') },
        for: { values: W.SCOPES, standard: 'me', hint: t('pzai.tl.for') },
      },
    };
  },
  plan(root, id, input) {
    const t = forProject(root), W = require('./windows');
    const before = id ? W.find(root, id) : null;
    if (id && !before) return { ok: false, errors: [{ code: 'missing', message: t('pzai.err.missing', { puzzle: 'windows', id }) }] };
    const { for: forWho, ...fields } = isObj(input) ? input : {};
    const scope = W.SCOPES.includes(forWho) ? forWho : before ? before.scope : 'me';
    const win = W.clean({ ...(before || {}), ...fields, ...(before && !fields.id ? { id: before.id } : {}) });
    if (!win) return { ok: false, errors: [{ code: 'invalid', message: t('pzai.win.invalid') }] };
    const file = fileOf(root, { ...win, scope });
    return { ok: true, id: win.id, action: before && before.scope === scope ? 'change' : 'new', warnings: [], window: win,
      files: [{ path: scope === 'team' ? slash(path.relative(root, file)) : file, state: state(file) }],
      write: () => {
        const r = W.save(root, win, { scope, was: before && before.scope === scope ? before.id : '' });
        return r.ok ? { ok: true, id: r.window.id } : { ok: false, errors: [{ code: r.error, message: t('pzai.win.invalid') }] };
      } };
  },
  remove(root, id) {
    const t = forProject(root), W = require('./windows');
    const w = W.find(root, id);
    if (!w) return { ok: false, errors: [{ code: 'missing', message: t('pzai.err.missing', { puzzle: 'windows', id }) }] };
    const r = W.remove(root, id, w.scope);
    return r.ok ? { ok: true } : { ok: false, errors: [{ code: r.error, message: t('pzai.err.missing', { puzzle: 'windows', id }) }] };
  },
};

module.exports = { windowsPuzzle };
