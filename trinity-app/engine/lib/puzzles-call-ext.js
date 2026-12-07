'use strict';

const path = require('node:path');
const { forProject } = require('./i18n');

/**
 * The puzzle "call-ext" for Trinity's own MCP server (engine/lib/puzzles.js): Erweiterungen im Call
 * (engine/lib/call-ext.js, docs/calls-v2.md). Trinity builds, changes, switches and removes them the same way as
 * Einstellungen › Trinity › Erweiterungen im Call. The yes to a team extension's rights and addresses is never hers to give.
 */
const isObj = v => !!v && typeof v === 'object' && !Array.isArray(v);
const slash = s => s.split(path.sep).join('/');
const where = (root, x) => { const L = require('./call-ext'); return x.scope === 'team' ? slash(path.relative(root, path.join(L.teamDir(root), x.name))) : x.scope === 'me' ? slash(path.relative(root, path.join(L.meDir(root), x.name))) : 'setup/call-ext/' + x.name; };

const callExtPuzzle = {
  id: 'call-ext',
  list(root) {
    return require('./call-ext').list(root).map(x => ({ id: x.name, name: x.title, sentence: x.sentence, description: x.sentence, for: x.scope, status: x.status, place: x.place, may: x.may, file: where(root, x) }));
  },
  read(root, id) {
    const x = require('./call-ext').get(root, id);
    if (!x) return null;
    return { id: x.name, title: x.title, sentence: x.sentence, place: x.place, may: x.may, hosts: x.hosts, triggers: x.triggers, for: x.scope, status: x.status, waitsFor: x.missing, html: x.html, file: where(root, x) };
  },
  explain(root) {
    const t = forProject(root), L = require('./call-ext');
    return {
      about: t('pzai.p.call-ext.about'),
      fields: {
        title: { required: true, hint: t('cards.f.title') },
        id: { hint: t('cards.f.name') + ' (a-z 0-9 -)' },
        sentence: { required: true, hint: t('pcx.f.sentence') },
        place: { values: L.PLACES, hint: t('pcx.f.place') },
        may: { values: L.MAY, hint: t('cards.f.may') },
        hosts: { hint: t('cards.f.hosts') },
        triggers: { hint: '[{ hook: ' + L.HOOKS.join(' | ') + ', condition: "code over ereignis, neu", action: ' + L.ACTIONS.join(' | ') + ' }]' },
        html: { required: true, hint: 'ext.html: trinity.call.me, people(), state, send(data, { keep }), stage(on), on("data" | "people" | "line", fn); KIT.md' },
        for: { values: ['team', 'me'], standard: 'team', hint: t('cards.f.scope') },
        on: { values: [true, false], hint: t('pcx.list.hint') },
      },
    };
  },
  plan(root, id, input) {
    const t = forProject(root), L = require('./call-ext');
    const before = id ? L.get(root, id) : null;
    if (id && !before) return { ok: false, errors: [{ code: 'missing', message: t('pzai.err.missing', { puzzle: 'call-ext', id }) }] };
    const x = isObj(input) ? input : {};
    const scope = ['team', 'me'].includes(x.for) ? x.for : before && before.scope !== 'app' ? before.scope : 'team';
    const ext = { ...(before || {}), ...x, name: before ? before.name : x.id || x.title, scope };
    const onlySwitch = before && Object.keys(x).every(k => k === 'on');
    let p = null;
    if (!onlySwitch) {
      try { p = L.plan(root, ext); } catch (e) { return { ok: false, errors: [{ code: 'invalid', message: e.message }] }; }
    }
    const name = p ? p.name : before.name;
    const warnings = scope === 'team' && p && (p.meta.may.length || p.meta.hosts.length) ? [{ code: 'yes', message: t('pcx.saved.ask') }] : [];
    return { ok: true, id: name, action: before && (onlySwitch || before.scope === scope) ? 'change' : 'new', warnings,
      files: p ? [{ path: slash(path.relative(root, p.dir)), state: p.isNew ? 'new' : 'changed' }] : [],
      write: () => {
        if (p) L.save(root, ext);
        if (x.on !== undefined) L.setState(root, name, { on: !!x.on, by: 'ai' });
        const now = L.get(root, name);
        return { ok: true, id: name, status: now ? now.status : '' };
      } };
  },
  remove(root, id) {
    const t = forProject(root), L = require('./call-ext');
    const x = L.get(root, id);
    if (!x) return { ok: false, errors: [{ code: 'missing', message: t('pzai.err.missing', { puzzle: 'call-ext', id }) }] };
    try { L.remove(root, x.name, x.scope); } catch (e) { return { ok: false, errors: [{ code: 'invalid', message: e.message }] }; }
    return { ok: true };
  },
};

module.exports = { callExtPuzzle };
