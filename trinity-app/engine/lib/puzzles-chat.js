'use strict';

const { forProject: textsFor } = require('./i18n');

/**
 * Two puzzles for Trinity's own MCP server (engine/lib/puzzles.js), from the chat's settings
 * (Einstellungen › Trinity): her face and her voice. Like "look", each is a file of the person's
 * own (~/.trinity/face.json, ~/.trinity/voice.json), the id is always "me", and saving goes through
 * the same functions the UI uses (lib/face-file.js, lib/voice.js). Neither is ever deleted.
 */

const isObj = v => !!v && typeof v === 'object' && !Array.isArray(v);
const notMe = (t, puzzle, id) => ({ ok: false, errors: [{ code: 'missing', message: t('pzai.err.missing', { puzzle, id }) }] });
const droppedMsg = (t, field) => ({ code: 'dropped', field, message: t('pzai.l.dropped', { field }) });

// ── Trinitys Gesicht ──

const facePuzzle = {
  id: 'face',
  list(root) {
    const f = require('./face-file').read(root);
    return [{ id: 'me', file: f.path, on: f.settings.on !== false, model: f.settings.model }];
  },
  read(root, id) {
    if (id !== 'me') return null;
    const f = require('./face-file').read(root);
    return { id: 'me', file: f.path, settings: f.settings, own: f.own };
  },
  explain(root) {
    const t = textsFor(root);
    const ff = require('./face-file'), d = ff.defaults(root);
    const sliders = Object.fromEntries(Object.entries(ff.SLIDERS).map(([k, [lo, hi]]) => [k, { min: lo, max: hi }]));
    return {
      about: t('pzai.p.face.about'),
      fields: {
        on: { values: [true, false] }, field: { values: [true, false] }, lipsync: { values: [true, false] }, intro: { values: [true, false] },
        model: { values: d.models.map(m => m.id) },
        ...sliders,
        color: { values: ff.COLORS, hint: t('pzai.fc.color') },
        tint: { hint: t('pzai.fc.tint') },
        expression: { values: d.expressions },
        moods: { shape: '{ <phase>: <expression> }', phases: d.phases, values: d.expressions, hint: t('pzai.fc.moods') },
      },
      defaults: d.settings,
    };
  },
  plan(root, id, input) {
    const t = textsFor(root);
    if (id && id !== 'me') return notMe(t, 'face', id);
    const ff = require('./face-file');
    const cur = ff.read(root);
    const merged = { ...cur.own, ...(isObj(input) ? input : {}) };
    if (isObj(input && input.moods)) merged.moods = { ...(cur.own.moods || {}), ...input.moods };
    const d = ff.defaults(root).settings;
    // a value that does not hold is not taken, and the AI hears about it (one equal to the default is simply not written)
    const lost = Object.keys(isObj(input) ? input : {}).filter(k => ff.clean(root, { [k]: input[k] })[k] === undefined && JSON.stringify(input[k]) !== JSON.stringify(d[k]));
    for (const k of lost) { if (cur.own[k] !== undefined) merged[k] = cur.own[k]; else delete merged[k]; }
    const kept = ff.clean(root, merged);
    return { ok: true, id: 'me', action: Object.keys(cur.own).length ? 'change' : 'new', warnings: lost.map(k => droppedMsg(t, k)),
      files: [{ path: cur.path, state: Object.keys(cur.own).length ? 'changed' : 'new' }], face: { ...d, ...kept },
      write: () => { const r = ff.write(root, merged); return { ok: true, file: r.path, settings: r.settings }; } };
  },
  // one's own face is changed, never deleted
};

// ── Trinitys Stimme ──

const PARTS = { hear: ['via', 'model'], think: ['conn', 'model'], speak: ['via', 'model', 'voice', 'elVoice', 'elModel'], realtime: ['conn', 'model', 'voice', 'transcribe'] };

const voicePuzzle = {
  id: 'voice',
  list(root) {
    const v = require('./voice').read(root);
    return [{ id: 'me', file: v.path, mode: v.settings.mode }];
  },
  read(root, id) {
    if (id !== 'me') return null;
    const v = require('./voice').read(root);
    return { id: 'me', file: v.path, settings: v.settings, own: v.own };
  },
  explain(root) {
    const t = textsFor(root);
    const v = require('./voice').read(root), c = v.choices || {};
    const conns = v.conns.map(x => x.id);
    return {
      about: t('pzai.p.voice.about'),
      fields: {
        mode: { values: ['parts', 'realtime'], hint: t('pzai.vo.mode') },
        hear: { shape: '{ via, model }', via: ['browser', ...v.audio], model: c.hearModels || [] },
        think: { shape: '{ conn, model }', conn: ['', ...conns], hint: t('pzai.vo.think') },
        // via 'elevenlabs': the person's own ElevenLabs key (.env), a voice id (elVoice: Trinity's six or one of the
        // account's) and a take (elModel: A multilingual v2, B v3)
        speak: { shape: '{ via, model, voice, elVoice, elModel }', via: ['browser', 'elevenlabs', ...v.audio], model: c.speakModels || [], voice: c.voices || [],
          elVoice: (c.elevenVoices || []).map(x => x.id), elModel: (c.elevenModels || []).map(x => x.id) },
        realtime: { shape: '{ conn, model, voice, transcribe }', conn: ['', ...v.audio], model: c.realtimeModels || [], voice: c.voices || [], transcribe: ['', ...(c.hearModels || [])] },
      },
      connections: v.conns.map(x => ({ id: x.id, name: x.name, via: x.via, audio: v.audio.includes(x.id) })),
      keys: t('pzai.vo.keys'),
    };
  },
  plan(root, id, input) {
    const t = textsFor(root);
    if (id && id !== 'me') return notMe(t, 'voice', id);
    const voice = require('./voice');
    const cur = voice.read(root);
    const inp = isObj(input) ? input : {};
    const merged = { ...cur.settings };
    if (inp.mode !== undefined) merged.mode = inp.mode;
    for (const k of Object.keys(PARTS)) if (isObj(inp[k])) merged[k] = { ...(cur.settings[k] || {}), ...inp[k] };
    const tried = voice.clean(merged);
    const lost = [];
    if (inp.mode !== undefined && tried.mode !== inp.mode) { lost.push('mode'); merged.mode = cur.settings.mode; }
    for (const [k, keys] of Object.entries(PARTS)) for (const f of keys) {
      if (!isObj(inp[k]) || inp[k][f] === undefined || (tried[k] || {})[f] === String(inp[k][f]).trim()) continue;
      lost.push(k + '.' + f); merged[k][f] = (cur.settings[k] || {})[f];   // the value before stays
    }
    const kept = voice.clean(merged);
    // a connection that is not there, or one that cannot do audio where audio is needed
    const known = id2 => !id2 || id2 === 'browser' || id2 === 'elevenlabs' || cur.conns.some(c => c.id === id2);
    const audio = id2 => !id2 || id2 === 'browser' || id2 === 'elevenlabs' || cur.audio.includes(id2);
    const warnings = lost.map(f => droppedMsg(t, f));
    for (const [f, val, needAudio] of [['hear.via', (kept.hear || {}).via, true], ['speak.via', (kept.speak || {}).via, true], ['think.conn', (kept.think || {}).conn, false], ['realtime.conn', (kept.realtime || {}).conn, true]]) {
      if (!known(val)) warnings.push({ code: 'conn', field: f, message: t('pzai.vo.noconn', { id: val }) });
      else if (needAudio && !audio(val)) warnings.push({ code: 'via', field: f, message: t('pzai.vo.noaudio', { id: val }) });
    }
    return { ok: true, id: 'me', action: Object.keys(cur.own).length ? 'change' : 'new', warnings,
      files: [{ path: cur.path, state: Object.keys(cur.own).length ? 'changed' : 'new' }], voice: kept,
      write: () => { const r = voice.write(root, merged); return { ok: true, file: r.path, settings: r.settings }; } };
  },
  // one's own voice is changed, never deleted
};

module.exports = { facePuzzle, voicePuzzle };
