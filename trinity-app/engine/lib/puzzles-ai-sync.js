'use strict';

const { forProject } = require('./i18n');

/**
 * The puzzle „ai-sync“ for Trinity's MCP server (engine/lib/puzzles.js; T-C3RC step 2, lib/ai-sync.js): the sync between
 * the brain and the AIs. list names every file at an AI that is not the same as the brain (with its state and a waiting
 * proposal), read one shows brain, copy and base, save decides one (choice take | brain | drop) or, with the id
 * „regeln“, sets the rules per puzzle type. trinity_run with action ai-sync runs the sync itself.
 */
const isObj = v => !!v && typeof v === 'object' && !Array.isArray(v);
const fail = (t, code, vars = {}) => ({ ok: false, errors: [{ code, message: t('pzai.sync.err.' + code, vars) }] });

const aiSyncPuzzle = {
  id: 'ai-sync',
  list(root) {
    const s = require('./ai-sync').status(root);
    return [{ id: 'regeln', rules: s.rules, ki: s.ki, wann: s.wann, repo: s.repo, last: s.last }, ...s.rows.filter(r => r.state !== 'same')];
  },
  read(root, id) {
    const S = require('./ai-sync');
    if (id === 'regeln') return { id, ...S.settings(root), rules: S.RULES, wannValues: S.WANN, outputs: S.outputs(root) };
    return S.one(root, id);
  },
  explain(root) {
    const t = forProject(root), S = require('./ai-sync');
    return { about: t('pzai.p.ai-sync.about'), fields: {
      choice: { values: ['take', 'brain', 'drop', 'keep', 'unkeep'], hint: t('pzai.sync.choice') },
      wann: { hint: t('pzai.sync.wann', { values: S.WANN.join(', ') }) },
      repo: { values: [true, false], hint: t('pzai.sync.repo') },
      regeln: { hint: t('pzai.sync.regeln', { types: S.TYPES.join(', '), rules: S.RULES.join(', ') }) },
      ki: { hint: t('pzai.sync.ki') },
    } };
  },
  plan(root, id, input) {
    const t = forProject(root), S = require('./ai-sync');
    const i = isObj(input) ? input : {};
    if (id === 'regeln') {
      if (i.regeln !== undefined && !isObj(i.regeln)) return fail(t, 'regeln');
      for (const [k, v] of Object.entries(i.regeln || {})) {
        if (!S.TYPES.includes(k)) return fail(t, 'type', { value: k });
        if (!S.RULES.includes(v)) return fail(t, 'rule', { value: String(v) });
      }
      const rel = require('node:path').relative(root, S.settingsFile(root)).split(require('node:path').sep).join('/');
      return { ok: true, id, action: 'update', warnings: [], files: [{ path: rel, state: 'changed' }],
        write: () => { const r = S.saveSettings(root, { ...(i.regeln ? { regeln: i.regeln } : {}), ...('ki' in i ? { ki: i.ki } : {}), ...(i.wann !== undefined ? { wann: i.wann } : {}), ...(i.repo !== undefined ? { repo: !!i.repo } : {}) }); return r.ok ? { ok: true, id } : fail(t, r.error, { value: r.value || '' }); } };
    }
    const row = S.one(root, String(id || ''));
    if (!row) return fail(t, 'missing');
    if (!['take', 'brain', 'drop', 'keep', 'unkeep'].includes(i.choice)) return fail(t, 'choice');
    if (['take', 'drop'].includes(i.choice) && !row.proposal) return fail(t, 'proposal');
    const files = [{ path: row.id, state: 'changed' }, ...(i.choice === 'take' && row.source ? [{ path: row.source, state: 'changed' }] : [])];
    return { ok: true, id: row.id, action: 'update', warnings: [], files,
      write: () => { const r = S.decide(root, row.id, i.choice); return r.ok ? { ok: true, id: row.id } : fail(t, r.error); } };
  },
  remove(root) { return fail(forProject(root), 'remove'); },
};

module.exports = { aiSyncPuzzle };
