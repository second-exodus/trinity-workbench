'use strict';

const path = require('node:path');
const { forProject } = require('./i18n');

/**
 * The puzzle "prompts" for Trinity's own MCP server (engine/lib/puzzles.js): Brain › Prompts (engine/lib/prompts.js,
 * docs/prompts.md). The AI lists the prompts, reads one, makes, changes and removes one like the page does;
 * trinity_run { action: 'command', id: 'name gap=value …' } fills one in and sends it.
 * A prompt is the team's (in git) unless „for: me“.
 */
const isObj = v => !!v && typeof v === 'object' && !Array.isArray(v);
const slash = p => p.split(path.sep).join(path.posix.sep);

const promptsPuzzle = {
  id: 'prompts',
  list(root) {
    const P = require('./prompts');
    return P.list(root).map(p => ({ id: p.name, description: p.description, placeholders: p.gaps.map(g => g.name), call: '/' + p.name, for: p.scope, file: P.shown(root, p.file) }));
  },
  read(root, id) {
    const P = require('./prompts');
    const p = P.get(root, id);
    if (!p) return null;
    return { id: p.name, description: p.description, body: p.body, placeholders: p.gaps, call: '/' + p.name, for: p.scope, file: P.shown(root, p.file),
      ...(p.source ? { source: p.source } : {}), ...(p.args ? { args: p.args } : {}), ...(p.shortcut ? { shortcut: p.shortcut } : {}),
      files: P.pointers(root, p).map(x => ({ system: x.system, path: x.rel })), text: P.serialize(p) };
  },
  explain(root) {
    const t = forProject(root), P = require('./prompts');
    const st = P.readSettings(root);
    return {
      about: t('pzai.p.prompts.about'),
      fields: {
        name: { required: true, hint: t('pzai.pmt.name') },
        description: { hint: t('pzai.pmt.description') },
        body: { required: true, hint: t('pzai.pmt.body') },
        placeholders: { hint: t('pzai.pmt.placeholders') },
        for: { values: ['team', 'me'], standard: 'team', hint: t('pzai.pmt.for') },
      },
      folder: P.shown(root, P.dir(root)),
      systems: Object.fromEntries(Object.entries(st).map(([k, s]) => [k, { on: s.on, folder: s.dir }])),
      found: P.found(root).map(f => ({ file: f.file, system: f.system })),
    };
  },
  plan(root, id, input) {
    const t = forProject(root), P = require('./prompts');
    const x = isObj(input) ? input : {};
    const before = id ? P.get(root, id) : null;
    if (id && !before) return { ok: false, errors: [{ code: 'missing', message: t('pzai.err.missing', { puzzle: 'prompts', id }) }] };
    // a found file of the project becomes a prompt: { adopt: '.github/prompts/review.prompt.md' }
    if (!id && typeof x.adopt === 'string') {
      const f = P.found(root).find(y => y.file === x.adopt.replace(/\\/g, '/'));
      if (!f) return { ok: false, errors: [{ code: 'missing', message: t('pmt.err.found', { file: x.adopt }) }] };
      return { ok: true, id: f.name, action: 'new', warnings: [], files: [{ path: P.shown(root, path.join(P.dir(root), f.name + '.md')), state: 'new' }, { path: f.file, state: 'changed' }],
        write: () => { const r = P.adopt(root, f.file); return r.ok ? { ok: true, id: r.name } : { ok: false, errors: r.problems.map(q => ({ code: q.code, message: t('pmt.err.' + q.code, { file: q.file || '' }) })) }; } };
    }
    const merged = before ? { name: before.name, description: before.description, body: before.body, gaps: before.gaps, for: before.scope, ...x, ...(x.placeholders ? { gaps: x.placeholders } : {}) } : { ...x, ...(x.placeholders ? { gaps: x.placeholders } : {}) };
    const opt = { previous: before ? before.name : '' };
    const p = P.plan(root, merged, opt);
    const errs = list => list.map(q => ({ code: q.code, message: t('pmt.err.' + q.code, { file: q.file || '', name: p.name }) }));
    if (p.problems.length) return { ok: false, errors: errs(p.problems) };
    const host = require('./paths').paths(root).host;
    const files = p.files.map(f => ({ path: f.file === p.file ? P.shown(root, f.file) : slash(path.relative(host, f.file)), state: f.state }));
    if (p.previous && path.resolve(p.previous.file) !== path.resolve(p.file)) files.push({ path: P.shown(root, p.previous.file), state: 'removed' });
    return { ok: true, id: p.name, action: before ? 'change' : 'new', warnings: [], files, text: p.text, placeholders: p.prompt.gaps.map(g => g.name),
      write: () => { const r = P.save(root, merged, opt); return r.ok ? { ok: true, id: r.name } : { ok: false, errors: errs(r.problems) }; } };
  },
  remove(root, id) {
    const r = require('./prompts').remove(root, id);
    return r.ok ? { ok: true } : { ok: false, errors: [{ code: 'missing', message: forProject(root)('pzai.err.missing', { puzzle: 'prompts', id }) }] };
  },
};

module.exports = { promptsPuzzle };
