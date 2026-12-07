'use strict';

const { forProject: textsFor } = require('./i18n');

/**
 * Three puzzles for Trinity's own MCP server (engine/lib/puzzles.js), so the AI can do what the page can there:
 *   pfc         the AI systems' instruction files (engine/lib/agent-files.js, Brain › Agents › PFC): which there are,
 *               a file in its pieces, the person's own text in it (saved, Trinity's parts stay), and "abgleichen"
 *   live        Live (engine/lib/history.js, runs.js): the recorded sessions, one session, the runs of a task;
 *               Live on/off and when it opens are its settings
 *   workspaces  a task on GitHub (engine/lib/workspaces.js): its state and the review; setting it up commits locally.
 *               Starting a run pushes the branch — that stays with the person (like every push).
 * Saving does not commit, like every other puzzle.
 */
const isObj = v => !!v && typeof v === 'object' && !Array.isArray(v);
const err = (code, message) => ({ ok: false, errors: [{ code, message }] });

const pfcPuzzle = {
  id: 'pfc',
  list(root) {
    return require('./agent-files').status(root).rows.map(r => ({ id: r.path, name: r.name, system: r.system, kind: r.kind, exists: r.exists, ownLines: r.ownLines }));
  },
  read(root, id) {
    const A = require('./agent-files');
    // id 'settings': what Einstellungen › PFC shows (systems, paths, extra files, rule sets)
    if (id === 'settings') return { id: 'settings', ...A.page(root) };
    const r = A.view(root, id);
    return r.ok ? r : null;
  },
  explain(root) {
    const t = textsFor(root);
    return { about: t('pzai.p.pfc.about'), fields: { own: { hint: t('pzai.pfc.own') }, sync: { values: [true], hint: t('pzai.pfc.sync') },
      settings: { hint: t('pzai.pfc.settings') }, importClaude: { values: [true], hint: t('pzai.pfc.import') } } };
  },
  plan(root, id, input) {
    const t = textsFor(root), A = require('./agent-files');
    const i = isObj(input) ? input : {};
    if (i.sync === true) return { ok: true, id: '', action: 'sync', warnings: [], files: [], write: () => { const r = A.sync(root, { commit: false }); return { ok: true, changed: r.changed }; } };
    // Einstellungen › PFC, as the page saves it: only the keys given change
    if (isObj(i.settings)) {
      const d = {};
      if (isObj(i.settings.systems)) d.systems = { ...Object.fromEntries(A.page(root).systems.map(x => [x.id, x.on])), ...i.settings.systems };
      if (isObj(i.settings.paths)) d.paths = i.settings.paths;
      if (Array.isArray(i.settings.extra)) d.extra = i.settings.extra;
      if ('rules' in i.settings) d.rules = i.settings.rules;
      if (!Object.keys(d).length) return err('input', t('pzai.pfc.settings'));
      return { ok: true, id: 'settings', action: 'change', warnings: [], files: [{ path: A.page(root).file, state: 'changed' }],
        write: () => { const r = A.save(root, d, { commit: false }); return r.ok ? { ok: true, id: 'settings', settings: r.settings } : err(r.error, t('pzai.pfc.bad', { field: r.field || '' })); } };
    }
    if (i.importClaude === true) return { ok: true, id: 'settings', action: 'change', warnings: [], files: [],
      write: () => { const r = A.importClaude(root, { commit: false }); return r.ok ? { ok: true, id: r.id, moved: r.moved } : err(r.error, t('pzai.pfc.import')); } };
    const v = A.view(root, id);
    if (!v.ok) return err('missing', t('pzai.err.missing', { puzzle: 'pfc', id }));
    const parts = v.pieces.filter(p => p.part).length;
    if (!Array.isArray(i.own) || i.own.length !== parts + 1) return err('own', t('pzai.pfc.count', { n: parts + 1 }));
    return { ok: true, id: v.path, action: 'change', warnings: [], files: [{ path: v.path, state: v.exists ? 'changed' : 'new' }],
      write: () => { const r = A.saveOwn(root, v.path, i.own, { commit: false }); return r.ok ? { ok: true, id: v.path } : err(r.error, t('pzai.pfc.changed')); } };
  },
};

const livePuzzle = {
  id: 'live',
  list(root) {
    const V = require('./history');
    return V.sessions(root).slice(0, 50);
  },
  read(root, id) {
    const V = require('./history'), L = require('./runs');
    if (String(id).startsWith('runs:')) {
      const task = String(id).slice(5);
      return { task, runs: L.all(root).filter(r => !task || r.task === task).slice(0, 50) };
    }
    if (!V.sessions(root).some(s => s.id === id)) return null;
    return V.session(root, id);
  },
  explain(root) {
    const t = textsFor(root), V = require('./history');
    return { about: t('pzai.p.live.about'), settings: V.config(root), fields: { on: { values: [true, false] }, open: { values: V.OPEN, hint: t('pzai.live.open') } } };
  },
  plan(root, id, input) {
    const t = textsFor(root), V = require('./history');
    const i = isObj(input) ? input : {};
    const next = { ...V.config(root), ...(typeof i.on === 'boolean' ? { on: i.on } : {}), ...(V.OPEN.includes(i.open) ? { open: i.open } : {}) };
    if (typeof i.on !== 'boolean' && !V.OPEN.includes(i.open)) return err('input', t('pzai.live.input', { open: V.OPEN.join(', ') }));
    return { ok: true, id: 'live', action: 'change', warnings: [], settings: next, files: [],
      write: () => { V.setConfig(root, next); return { ok: true, id: 'live' }; } };
  },
};

const workspacesPuzzle = {
  id: 'workspaces',
  list(root) {
    const W = require('./workspaces'), flows = require('./flows');
    let tasks = [];
    try { tasks = flows.scanAllTasks(root); } catch { /* no tasks */ }
    return tasks.map(x => { let s = null; try { s = W.state(root, x.id); } catch { /* none */ } return s ? { id: x.id, title: x.title, branch: s.branch, runs: (s.runs || []).length } : null; }).filter(Boolean);
  },
  read(root, id) {
    const W = require('./workspaces');
    let s = null;
    try { s = W.state(root, id); } catch { return null; }
    if (!s) return null;
    let review = null;
    try { review = W.review(root, id); } catch (e) { review = { error: String(e.message || e).slice(0, 300) }; }
    return { id, state: s, review };
  },
  explain(root) {
    const t = textsFor(root);
    return { about: t('pzai.p.workspaces.about'), fields: { setup: { values: [true], hint: t('pzai.ws.setup') }, start: { hint: t('pzai.ws.start') } } };
  },
  plan(root, id, input) {
    const t = textsFor(root), W = require('./workspaces');
    const i = isObj(input) ? input : {};
    if (i.start) return err('human', t('pzai.ws.start'));
    if (i.setup !== true) return err('input', t('pzai.ws.setup'));
    return { ok: true, id: 'workspaces', action: 'setup', warnings: [], files: [],
      write: () => { try { const r = W.setup(root); return { ok: true, id: 'workspaces', ...r }; } catch (e) { return err('setup', String(e.message || e).slice(0, 300)); } } };
  },
};

module.exports = { pfcPuzzle, livePuzzle, workspacesPuzzle };
