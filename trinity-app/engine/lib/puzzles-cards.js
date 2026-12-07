'use strict';

const path = require('node:path');
const { forProject } = require('./i18n');

/**
 * The puzzle "cards" for Trinity's own MCP server (engine/lib/puzzles.js): Karten im Chat (engine/lib/cards.js,
 * docs/chat-karten.md). Trinity builds, changes, switches and removes cards the same way as Einstellungen › Trinity ›
 * Karten im Chat. She may switch a card on; one that loads from outside still waits for the person's yes (F2) — that
 * yes is never hers to give.
 */
const isObj = v => !!v && typeof v === 'object' && !Array.isArray(v);
const slash = s => s.split(path.sep).join('/');
const where = (root, c) => (c.scope === 'team' ? slash(path.relative(root, path.join(require('./cards').teamDir(root), c.name))) : c.scope === 'me' ? slash(path.relative(root, path.join(require('./cards').meDir(root), c.name))) : 'setup/cards/' + c.name);

const cardsPuzzle = {
  id: 'cards',
  list(root) {
    return require('./cards').list(root).map(c => ({ id: c.name, name: c.title, sentence: c.sentence, for: c.scope, status: c.status, hosts: c.hosts, file: where(root, c) }));
  },
  read(root, id) {
    const c = require('./cards').get(root, id);
    if (!c) return null;
    return { id: c.name, title: c.title, sentence: c.sentence, inputs: c.inputs, example: c.example, hosts: c.hosts, may: c.may, for: c.scope, status: c.status, waitsFor: c.missing, html: c.html, file: where(root, c) };
  },
  explain(root) {
    const t = forProject(root), C = require('./cards');
    return {
      about: t('pzai.p.cards.about'),
      fields: {
        title: { required: true, hint: t('cards.f.title') },
        id: { hint: t('cards.f.name') + ' (a-z 0-9 -), ' + t('cards.f.name.ph') },
        sentence: { required: true, hint: t('cards.f.sentence.ph') },
        inputs: { hint: t('cards.f.inputs') + ': [{ key, type, required }]', types: C.TYPES },
        example: { hint: t('cards.f.example') },
        hosts: { hint: t('cards.f.hosts') + ' — ' + t('cards.ask', { name: '…', hosts: '…' }) },
        may: { values: C.MAY, hint: t('cards.f.may') },
        html: { required: true, hint: 'card.html: trinity.input, trinity.file(path) → Blob, trinity.reply(text); KIT.md' },
        for: { values: ['team', 'me'], standard: 'team', hint: t('cards.f.scope') },
        on: { values: [true, false], hint: t('cards.list.hint') },
      },
    };
  },
  plan(root, id, input) {
    const t = forProject(root), C = require('./cards');
    const before = id ? C.get(root, id) : null;
    if (id && !before) return { ok: false, errors: [{ code: 'missing', message: t('pzai.err.missing', { puzzle: 'cards', id }) }] };
    const x = isObj(input) ? input : {};
    const scope = ['team', 'me'].includes(x.for) ? x.for : before && before.scope !== 'app' ? before.scope : 'team';
    const card = { ...(before || {}), ...x, name: before ? before.name : x.id || x.title, scope };
    // only switching on or off: no new file
    const onlySwitch = before && Object.keys(x).every(k => k === 'on');
    let p = null;
    if (!onlySwitch) {
      try { p = C.plan(root, card); } catch (e) { return { ok: false, errors: [{ code: 'invalid', message: e.message }] }; }
    }
    const name = p ? p.name : before.name;
    const warnings = [];
    const hosts = p ? p.meta.hosts : before.hosts;
    const confirmed = before ? before.confirmed || [] : [];
    if (hosts.some(h => !confirmed.includes(h))) warnings.push({ code: 'hosts', message: t('cards.saved.ask', { hosts: hosts.filter(h => !confirmed.includes(h)).join(', ') }) });
    return { ok: true, id: name, action: before && (onlySwitch || before.scope === scope) ? 'change' : 'new', warnings,
      files: p ? [{ path: slash(path.relative(root, p.dir)), state: p.isNew ? 'new' : 'changed' }] : [],
      write: () => {
        if (p) C.save(root, card);
        if (x.on !== undefined) C.setState(root, name, { on: !!x.on, by: 'ai' });
        const now = C.get(root, name);
        return { ok: true, id: name, status: now ? now.status : '' };
      } };
  },
  remove(root, id) {
    const t = forProject(root), C = require('./cards');
    const c = C.get(root, id);
    if (!c) return { ok: false, errors: [{ code: 'missing', message: t('pzai.err.missing', { puzzle: 'cards', id }) }] };
    try { C.remove(root, c.name, c.scope); } catch (e) { return { ok: false, errors: [{ code: 'invalid', message: e.message }] }; }
    return { ok: true };
  },
};

module.exports = { cardsPuzzle };
