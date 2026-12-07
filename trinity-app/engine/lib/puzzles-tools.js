'use strict';

const fs   = require('node:fs');
const path = require('node:path');

const { forProject: textsFor } = require('./i18n');

/**
 * The puzzle "tools" for Trinity's own MCP server (engine/lib/puzzles.js): the Werkzeuge beside the chat
 * (engine/lib/tools.js) — consoles, editor, pages, programs — the team's in the brain, one's own in the home.
 * Saving goes through the same save the UI uses. The developer mode is not part of it: whether a real
 * console may run on this PC is the person's switch alone (Einstellungen › Entwicklermodus).
 */

const isObj = v => !!v && typeof v === 'object' && !Array.isArray(v);
const slash = s => s.split(path.sep).join('/');
const state = f => (fs.existsSync(f) ? 'changed' : 'new');

const toolsPuzzle = {
  id: 'tools',
  list(root) {
    return require('./tools').read(root).tools.map(t => ({ id: t.id, name: t.name, kind: t.kind, for: t.scope, locked: t.locked }));
  },
  read(root, id) {
    const T = require('./tools'), r = T.read(root);
    const t = r.tools.find(x => x.id === id);
    if (!t) return null;
    const { locked, scope, ...tool } = t;
    return { ...tool, for: scope, locked, file: scope === 'team' ? r.files.team : scope === 'me' ? r.files.me : null };
  },
  explain(root) {
    const t = textsFor(root);
    const T = require('./tools'), r = T.read(root);
    return {
      about: t('pzai.p.tools.about'),
      fields: {
        name: { required: true },
        kind: { values: T.KINDS, hint: t('pzai.tl.kind') },
        cmd: { hint: t('pzai.tl.cmd') }, args: { hint: t('pzai.tl.args') },
        dir: { standard: '{project}', hint: t('pzai.tl.dir') },
        url: { hint: t('pzai.tl.url') },
        for: { values: T.SCOPES, standard: 'me', hint: t('pzai.tl.for') },
      },
      templates: r.templates,
      dev: { on: r.dev, hint: t('pzai.tl.dev') },
    };
  },
  plan(root, id, input) {
    const t = textsFor(root);
    const T = require('./tools');
    const before = id ? T.find(root, id) : null;
    if (id && !before) return { ok: false, errors: [{ code: 'missing', message: t('pzai.err.missing', { puzzle: 'tools', id }) }] };
    const { for: forWho, ...fields } = isObj(input) ? input : {};
    const scope = T.SCOPES.includes(forWho) ? forWho : before && before.scope !== 'default' ? before.scope : 'me';
    const tool = T.clean({ ...(before || {}), ...fields, ...(before && !fields.id ? { id: before.id } : {}) });
    if (!tool) return { ok: false, errors: [{ code: 'invalid', message: t('pzai.tl.invalid') }] };
    const warnings = [];
    if (tool.kind === 'shell' && !T.read(root).dev) warnings.push({ code: 'dev', message: t('pzai.tl.nodev') });
    const file = scope === 'team' ? T.teamFile(root) : T.meFile();
    return { ok: true, id: tool.id, action: before && before.scope === scope ? 'change' : 'new', warnings, tool,
      files: [{ path: scope === 'team' ? slash(path.relative(root, file)) : file, state: state(file) }],
      write: () => {
        const r = T.save(root, tool, { scope, was: before && before.scope === scope ? before.id : '' });
        return r.ok ? { ok: true, id: tool.id } : { ok: false, errors: [{ code: r.error, message: t('pzai.tl.invalid') }] };
      } };
  },
  remove(root, id) {
    const t = textsFor(root);
    const T = require('./tools');
    const x = T.find(root, id);
    if (!x) return { ok: false, errors: [{ code: 'missing', message: t('pzai.err.missing', { puzzle: 'tools', id }) }] };
    const r = T.remove(root, id, { scope: x.scope });
    // its console runs in the workbench, not in this MCP process: ended there (trinity-actions.js → tool)
    if (r.ok) require('./trinity-actions').tool(root, { do: 'stop', id }).catch(() => {});
    return r.ok ? { ok: true } : { ok: false, errors: [{ code: r.error, message: t('pzai.err.missing', { puzzle: 'tools', id }) }] };
  },
};

module.exports = { toolsPuzzle };
