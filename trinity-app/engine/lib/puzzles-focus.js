'use strict';

const { forProject } = require('./i18n');

/**
 * The puzzle "fokus" for Trinity's own MCP server (engine/lib/puzzles.js): the Fokus profiles (engine/lib/focus.js) —
 * name, three phases, rounds, what plays in each phase (a playlist, "*" for every song at random, "" for silence),
 * how loud the breaks are. They are the person's own (~/.trinity/fokus.json);
 * removing a profile the program brings only hides it. The clock itself is trinity_focus.
 */
const isObj = v => !!v && typeof v === 'object' && !Array.isArray(v);

const fokusPuzzle = {
  id: 'fokus',
  list(root) {
    const F = require('./focus'), r = F.read(root);
    return r.profiles.map(p => ({ id: p.id, name: p.name, focus: p.focus, short: p.short, long: p.long, rounds: p.rounds, active: p.id === r.active, own: p.own }));
  },
  read(root, id) {
    const F = require('./focus'), r = F.read(root);
    const p = r.profiles.find(x => x.id === id);
    if (!p) return null;
    const named = v => (v === F.RANDOM ? { id: v, name: 'random' } : v ? { id: v, name: (r.playlists.find(l => l.id === v) || {}).name || v } : { id: '', name: 'silence' });
    return { ...p, music: Object.fromEntries(F.PHASES.map(k => [k, named(p.music[k])])), active: p.id === r.active, file: r.file };
  },
  explain(root) {
    const t = forProject(root), F = require('./focus'), r = F.read(root);
    return {
      about: t('pzai.p.fokus.about'),
      fields: {
        name: { required: true },
        focus: { range: r.limits.focus, unit: 'min' }, short: { range: r.limits.short, unit: 'min' }, long: { range: r.limits.long, unit: 'min' },
        rounds: { range: r.limits.rounds, hint: t('pzai.fk.rounds') },
        music: { hint: t('pzai.fk.music'), fields: Object.fromEntries(F.PHASES.map(k => [k, { values: ['', F.RANDOM, ...r.playlists.map(l => l.id)] }])) },
        pause: { values: r.pauses, hint: t('pzai.fk.pause') },
      },
    };
  },
  plan(root, id, input) {
    const t = forProject(root), F = require('./focus'), r = F.read(root);
    const before = id ? r.profiles.find(p => p.id === id) : null;
    if (id && !before) return { ok: false, errors: [{ code: 'missing', message: t('pzai.err.missing', { puzzle: 'fokus', id }) }] };
    const p = { ...(before || {}), ...(isObj(input) ? input : {}) };
    if (!String(p.name || '').trim()) return { ok: false, errors: [{ code: 'name', message: t('pzai.fk.name') }] };
    const m = isObj(p.music) ? p.music : {};
    const unknown = F.PHASES.map(k => m[k]).filter(v => typeof v === 'string' && v && v !== F.RANDOM && !r.playlists.some(l => l.id === v));
    const warnings = unknown.length ? [{ code: 'music', message: t('pzai.fk.nolist', { lists: unknown.join(', ') }) }] : [];
    return { ok: true, id: before ? before.id : '', action: before ? 'change' : 'new', warnings, profile: p, files: [{ path: F.file(), state: 'changed' }],
      write: () => { const w = F.saveProfile(root, p, { was: before ? before.id : '' }); return w.ok ? { ok: true, id: w.id } : { ok: false, errors: [{ code: w.error, message: t('pzai.fk.name') }] }; } };
  },
  remove(root, id) {
    const t = forProject(root), r = require('./focus').removeProfile(root, id);
    return r.ok ? { ok: true } : { ok: false, errors: [{ code: r.error, message: t('pzai.err.missing', { puzzle: 'fokus', id }) }] };
  },
};

/**
 * The puzzle "fokus-playlists": the playlists of the Fokus timer (engine/lib/focus.js) — a name and its songs in order.
 * A profile names one per phase. Removing one the program brings only hides it.
 */
const fokusPlaylistsPuzzle = {
  id: 'fokus-playlists',
  list(root) { return require('./focus').read(root).playlists.map(l => ({ id: l.id, name: l.name, songs: l.songs.length, own: l.own })); },
  read(root, id) {
    const r = require('./focus').read(root), l = r.playlists.find(x => x.id === id);
    if (!l) return null;
    return { ...l, songs: l.songs.map(s => ({ id: s, name: (r.songs.find(x => x.id === s) || {}).name || s })), usedBy: r.profiles.filter(p => Object.values(p.music).includes(l.id)).map(p => p.id), file: r.file };
  },
  explain(root) {
    const t = forProject(root), r = require('./focus').read(root);
    return {
      about: t('pzai.p.fokus-playlists.about'),
      fields: { name: { required: true }, songs: { values: r.songs.map(s => ({ id: s.id, name: s.name, kind: s.kind })), hint: t('pzai.fkp.songs') } },
    };
  },
  plan(root, id, input) {
    const t = forProject(root), F = require('./focus'), r = F.read(root);
    const before = id ? r.playlists.find(l => l.id === id) : null;
    if (id && !before) return { ok: false, errors: [{ code: 'missing', message: t('pzai.err.missing', { puzzle: 'fokus-playlists', id }) }] };
    const l = { ...(before || {}), ...(isObj(input) ? input : {}) };
    if (!String(l.name || '').trim()) return { ok: false, errors: [{ code: 'name', message: t('pzai.fkp.name') }] };
    const unknown = (Array.isArray(l.songs) ? l.songs : []).filter(s => !r.songs.some(x => x.id === s));
    const warnings = unknown.length ? [{ code: 'songs', message: t('pzai.fk.unknown', { songs: unknown.join(', ') }) }] : [];
    return { ok: true, id: before ? before.id : '', action: before ? 'change' : 'new', warnings, playlist: l, files: [{ path: F.file(), state: 'changed' }],
      write: () => { const w = F.savePlaylist(root, l, { was: before ? before.id : '' }); return w.ok ? { ok: true, id: w.id } : { ok: false, errors: [{ code: w.error, message: t('pzai.fkp.name') }] }; } };
  },
  remove(root, id) {
    const t = forProject(root), r = require('./focus').removePlaylist(root, id);
    return r.ok ? { ok: true } : { ok: false, errors: [{ code: r.error, message: t('pzai.err.missing', { puzzle: 'fokus-playlists', id }) }] };
  },
};

/**
 * The puzzle "fokus-settings": the person's Fokus settings (Fokus › Einstellungen, engine/lib/focus.js → prefs) —
 * one item "mine" with toene, pausen, board, anzeige, kreis. A change names only what changes; the rest stays.
 */
const fokusSettingsPuzzle = {
  id: 'fokus-settings',
  list(root) { return [{ id: 'mine', name: require('./i18n').forProject(root)('pzai.p.fokus-settings') }]; },
  read(root, id) {
    if (id !== 'mine') return null;
    const r = require('./focus').read(root);
    return { id: 'mine', ...r.prefs, file: r.file };
  },
  explain(root) {
    const t = forProject(root), F = require('./focus'), r = F.read(root);
    const tone = { sound: { values: r.sounds }, volume: { range: [0, 1] }, path: { hint: t('pzai.fks.path') } };
    return {
      about: t('pzai.p.fokus-settings.about'),
      fields: {
        toene: { hint: t('pzai.fks.toene'), fields: Object.fromEntries(F.TONES.map(k => [k, { fields: tone }])) },
        pausen: { hint: t('pzai.fks.pausen'), fields: { profile: { values: ['', ...r.profiles.map(p => p.id)] }, start: { hint: t('pzai.fks.actions', { actions: r.actions.join(', ') }) }, end: { hint: t('pzai.fks.actions', { actions: r.actions.join(', ') }) } } },
        board: { hint: t('pzai.fks.board'), fields: { ...Object.fromEntries(Object.entries(F.CHOICES.board).map(([k, v]) => [k, { values: v }])), flow: { hint: t('pzai.fks.flow') }, to: { hint: t('pzai.fks.to') } } },
        anzeige: { hint: t('pzai.fks.anzeige'), fields: { ...Object.fromEntries(Object.entries(F.CHOICES.anzeige).map(([k, v]) => [k, { values: v }])), wait: { type: 'boolean' }, more: { type: 'boolean' }, warn: { type: 'boolean' }, fly: { type: 'boolean' } } },
        kreis: { hint: t('pzai.fks.kreis'), fields: { ...Object.fromEntries(Object.entries(F.CHOICES.kreis).map(([k, v]) => [k, { values: v }])), punkte: { range: [36, 180] }, ausschlag: { range: [0, 100] }, glaette: { range: [0, 100] }, groesse: { range: [0, 100] }, drehung: { range: [0, 100] }, feder: { range: [0, 100] }, fluss: { range: [0, 100] }, umgebung: { range: [0, 100] } } },
      },
    };
  },
  plan(root, id, input) {
    const t = forProject(root), F = require('./focus');
    if (id && id !== 'mine') return { ok: false, errors: [{ code: 'missing', message: t('pzai.err.missing', { puzzle: 'fokus-settings', id }) }] };
    if (!isObj(input)) return { ok: false, errors: [{ code: 'prefs', message: t('pzai.fks.empty') }] };
    const before = F.read(root).prefs, after = F.cleanPrefs(input, F.defaults(root), before);
    return { ok: true, id: 'mine', action: 'change', warnings: [], settings: after, files: [{ path: F.file(), state: 'changed' }],
      write: () => { const w = F.savePrefs(root, input); return w.ok ? { ok: true, id: 'mine' } : { ok: false, errors: [{ code: w.error, message: t('pzai.fks.empty') }] }; } };
  },
  remove(root) { return { ok: false, errors: [{ code: 'fixed', message: forProject(root)('pzai.fks.noremove') }] }; },
};

module.exports = { fokusPuzzle, fokusPlaylistsPuzzle, fokusSettingsPuzzle };
