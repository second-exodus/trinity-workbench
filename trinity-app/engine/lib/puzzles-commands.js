'use strict';

const { forProject } = require('./i18n');

/**
 * The puzzle "commands" for Trinity's own MCP server (engine/lib/puzzles.js): Befehle im Chat (engine/lib/commands.js,
 * docs/chat-befehle.md). The AI lists every command, reads one, makes, changes and removes own commands like
 * Einstellungen › Trinity › Befehle; trinity_run { action: 'command', id: 'stats 30' } runs one.
 * An own command is the person's own unless „for: team“ (design decision 2026-11-11).
 */
const isObj = v => !!v && typeof v === 'object' && !Array.isArray(v);

const commandsPuzzle = {
  id: 'commands',
  list(root) {
    return require('./commands').list(root).map(c => ({ id: c.name, group: c.group, args: c.args, description: c.desc, ...(c.own ? { for: c.own, file: c.file } : {}), ...(c.hidden ? { hidden: true } : {}), ...(c.pinned ? { pinned: true } : {}), ...(c.changes ? { changes: true } : {}) }));
  },
  read(root, id) {
    const C = require('./commands');
    const c = C.list(root).find(x => x.name === String(id).replace(/^\//, ''));
    if (!c) return null;
    const own = c.own ? C.ownList(root).find(x => x.name === c.name) : null;
    return { id: c.name, group: c.group, args: c.args, description: c.desc, changes: !!c.changes, hidden: c.hidden, pinned: c.pinned, shortcut: c.shortcut,
      ...(own ? { for: own.scope, action: own.action, target: own.target, text: own.body, file: c.file } : {}) };
  },
  explain(root) {
    const t = forProject(root), C = require('./commands');
    return {
      about: t('pzai.p.commands.about'),
      fields: {
        name: { required: true, hint: t('pzai.cmd.name') },
        description: { hint: t('pzai.cmd.description') },
        action: { values: C.ACTIONS, standard: 'ask', hint: t('pzai.cmd.action') },
        target: { hint: t('pzai.cmd.target') },
        body: { hint: t('pzai.cmd.body') },
        args: { hint: t('pzai.cmd.args') },
        shortcut: { hint: t('pzai.cmd.shortcut') },
        for: { values: ['me', 'team'], standard: 'me', hint: t('pzai.cmd.for') },
      },
      builtin: C.BUILTIN.map(b => b.id),
    };
  },
  plan(root, id, input) {
    const t = forProject(root), C = require('./commands');
    const x = isObj(input) ? input : {};
    const before = id ? C.ownList(root).find(c => c.name === String(id).replace(/^\//, '')) : null;
    if (id && !before) return { ok: false, errors: [{ code: 'missing', message: t('pzai.err.missing', { puzzle: 'commands', id }) }] };
    const merged = before ? { name: before.name, description: before.description, action: before.action, target: before.target, args: before.args, shortcut: before.shortcut, body: before.body, for: before.scope, ...x } : x;
    const p = C.planOwn(root, merged, { previous: before ? before.name : '' });
    if (p.problems.length) return { ok: false, errors: p.problems.map(q => ({ code: q.code, message: t('cmd.err.' + q.code) })) };
    const rel = require('node:path').relative(root, p.file).split(require('node:path').sep).join('/');
    return { ok: true, id: p.name, action: before ? 'change' : 'new', warnings: [], files: [{ path: rel.startsWith('..') ? '~/.trinity/commands/' + p.name + '.md' : rel, state: before ? 'changed' : 'new' }], text: p.text,
      write: () => { const r = C.saveOwn(root, merged, { previous: before ? before.name : '' }); return r.ok ? { ok: true, id: r.name } : { ok: false, errors: r.problems.map(q => ({ code: q.code, message: t('cmd.err.' + q.code) })) }; } };
  },
  remove(root, id) {
    const r = require('./commands').removeOwn(root, String(id || '').replace(/^\//, ''));
    return r.ok ? { ok: true } : { ok: false, errors: [{ code: 'missing', message: forProject(root)('pzai.err.missing', { puzzle: 'commands', id }) }] };
  },
};

module.exports = { commandsPuzzle };
