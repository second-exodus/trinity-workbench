'use strict';

const fs = require('node:fs');
const path = require('node:path');

const { forProject: textsFor } = require('./i18n');
const A = require('./agent-runs');

/**
 * The agent runs as puzzles (lib/puzzles.js, Trinity's MCP server): the same functions the page uses.
 *   background-agents   list, read, explain, plan (check/save), remove — the definitions in Brain
 *   agent-runs          list, read — the runs (id <agent>/<run>), to read only; starting is trinity_run agent-start
 */

const slash = p => String(p).split(path.sep).join('/');
const rel = (root, f) => slash(path.relative(root, f));
const readText = f => { try { return fs.readFileSync(f, 'utf8'); } catch { return null; } };
const same = (a, b) => String(a ?? '').replace(/\r\n/g, '\n') === String(b ?? '').replace(/\r\n/g, '\n');

const backgroundAgentsPuzzle = {
  id: 'background-agents',
  list(root) {
    return A.list(root).map(d => ({ id: d.id, agent: d.agent, ai: d.ai, on: d.on, trigger: d.trigger, schedule: d.schedule, event: d.event, file: d.file }));
  },
  read(root, id) {
    const d = A.read(root, id);
    return d ? { ...d, runs: A.runsOf(root, id, { limit: 10 }).map(r => ({ run: r.run, status: r.status, title: r.title, usd: r.usd })), playbook: require('./agent-playbook').view(root, d.agent), text: readText(A.defFile(root, id)) } : null;
  },
  explain(root) {
    const t = textsFor(root);
    return {
      about: t('pzai.p.background-agents.about'),
      file: rel(root, A.defsDir(root)) + '/<id>.md',
      fields: {
        id: { hint: t('pzai.w.id') },
        agent: { required: true, known: require('./workflows').agents(root).map(a => a.name) },
        ai: { values: A.AIS }, model: {}, on: { values: [true, false] },
        trigger: { values: A.TRIGGERS }, schedule: { hint: t('pzai.bg.schedule') }, event: { hint: t('pzai.bg.event') },
        read: { values: A.VALUES, hint: t('pzai.bg.may') }, write: { values: A.VALUES }, commands: { values: A.VALUES }, network: { values: A.VALUES },
        minutes: {}, usd: {}, loopGuard: { values: [true, false] }, memory: { values: [true, false] },
        always: { hint: t('pzai.bg.always') }, task: { required: true },
        store: { values: require('./agent-storages').list(root).map(s => s.id), hint: t('pzai.bg.store') },
        triggers: { hint: t('pzai.bg.triggers') },
        runsOn: { hint: t('pzai.bg.runsOn') },
        keys: { known: (() => { try { return require('./secrets').names(root); } catch { return []; } })(), hint: t('pzai.bg.keys') },
        deliver: { values: A.DELIVER }, mcp: {}, artifacts: {},
        notifyOn: { values: A.NOTIFY_ON, hint: t('pzai.bg.notifyOn') },
      },
    };
  },
  plan(root, id, input) {
    const t = textsFor(root);
    const before = id ? A.read(root, id) : null;
    if (id && !before) return { ok: false, errors: [{ code: 'missing', message: t('arl.err.missing') }] };
    const i = input || {};
    const may = { ...(before ? before.may : {}), ...(i.may || {}) };
    for (const k of ['read', 'write', 'commands', 'network']) if (i[k] !== undefined) may[k] = i[k];
    // a new agent without a place runs where the project's default says (Brain › Agents › Runner)
    const runsOn = before || i.runsOn || i['runs-on'] ? {} : { runsOn: require('./agent-runner-local').defaultOf(root) };
    // … and stores where the project's default says (Brain › Agents › Speicher)
    const store = before || i.store ? {} : { store: require('./agent-storages').defaultOf(root) };
    const merged = A.clean({ ...runsOn, ...store, ...(before || {}), ...i, may, id: before ? id : String(i.id || '') });
    const errors = [];
    if (!A.ID.test(merged.id)) errors.push('id');
    else if (!before && fs.existsSync(A.defFile(root, merged.id))) errors.push('exists');
    if (!merged.agent) errors.push('agent');
    if (merged.trigger === 'schedule' && !A.scheduleOk(merged.schedule)) errors.push('schedule');
    if (merged.trigger === 'event' && !merged.event) errors.push('event');
    if (errors.length) return { ok: false, errors: errors.map(code => ({ code, message: t('arl.err.' + code) })) };
    const warnings = require('./workflows').agents(root).some(a => a.name === merged.agent) ? [] : [{ code: 'agent', message: t('pzai.warn.agent', { agent: merged.agent }) }];
    const text = A.render(merged);
    const file = A.defFile(root, merged.id);
    const now = readText(file);
    return { ok: true, id: merged.id, action: before ? 'change' : 'new', warnings, text,
      files: [{ path: rel(root, file), state: now === null ? 'new' : same(now, text) ? 'same' : 'changed' }],
      write: () => { const r = A.save(root, merged, { was: before ? id : null }); if (r.ok) onRunner(root, r.id, before); return r.ok ? r : { ok: false, errors: [{ code: r.error, message: t('arl.err.' + r.error) }] }; } };
  },
  remove(root, id) {
    const was = A.read(root, id);
    const r = A.remove(root, id);
    if (r.ok && was && was.runsOn.where === 'runner') require('./agent-runner-remote').unregister(root, id).catch(() => {});
    return r.ok ? { ok: true } : { ok: false, errors: [{ code: 'missing', message: textsFor(root)('arl.err.missing') }] };
  },
};

/** S7: an agent on a Runner is registered on the internal after saving (in the background; the workbench's sync retries a start). */
function onRunner(root, id, before) {
  const d = A.read(root, id);
  const RR = require('./agent-runner-remote');
  if (d && d.runsOn.where === 'runner') RR.register(root, id).catch(() => {});
  else if (d && require('./agent-cloud').PLACES.includes(d.runsOn.where) && (d.runsOn.pool || d.triggers.some(x => x.kind === 'webhook'))) require('./agent-cloud').register(root, d).catch(() => {});
  else if (before && before.runsOn && before.runsOn.where === 'runner') RR.unregister(root, id).catch(() => {});
}

const agentRunsPuzzle = {
  id: 'agent-runs',
  // every run, also by hand and of deleted jobs (lib/agent-run-index.js); filter: agent, kind, status, trigger, where,
  // job, from, to, q, limit, before — the same as GET /api/agent-runs/all
  list(root, filter = {}) {
    return require('./agent-run-index').query(root, { limit: 50, ...filter }).rows.map(r => ({
      id: r.id + '/' + r.run, job: r.job, kind: r.kind, agent: r.agent, team: r.team, status: r.status, trigger: r.trigger,
      where: r.where, start: r.start, minutes: r.minutes, title: r.title, task: r.task, usd: r.usd,
      approvalsOpen: r.approvalsOpen, resultsOpen: r.resultsOpen,
    }));
  },
  read(root, id) {
    const [agent, run] = String(id || '').split('/');
    const r = A.runOne(root, agent, run);
    if (!r) return null;
    return { ...r, ablauf: r.ablauf ? r.ablauf.agents.map(a => ({ name: a.name, model: a.model, steps: a.steps.length })) : null };
  },
  explain(root) {
    const t = textsFor(root);
    return { about: t('pzai.p.agent-runs.about'), file: rel(root, A.runsRoot(root)) + '/<agent>/<run>/', fields: {} };
  },
};

// formats of artifacts (lib/agent-formats.js)
const agentFormatsPuzzle = {
  id: 'agent-formats',
  list(root) { return require('./agent-formats').list(root).map(f => ({ id: f.id, name: f.name, kind: f.kind, description: f.description, builtIn: !!f.builtin, file: f.file })); },
  read(root, id) { const F = require('./agent-formats'); const f = F.read(root, id); return f ? { ...f, usedBy: F.usedBy(root, id) } : null; },
  explain(root) {
    const t = textsFor(root); const F = require('./agent-formats');
    return { about: t('pzai.p.agent-formats.about'), file: rel(root, F.dir(root)) + '/<id>.md', fields: { id: {}, name: { required: true }, kind: { values: F.KINDS }, description: {}, text: { required: true, hint: t('pzai.fmt.text') } } };
  },
  plan(root, id, input) {
    const t = textsFor(root); const F = require('./agent-formats');
    const before = id ? F.read(root, id) : null;
    if (id && (!before || before.builtin && !before.file)) { if (!before) return { ok: false, errors: [{ code: 'missing', message: t('arl.err.missing') }] }; }
    const merged = F.clean({ ...(before || {}), ...(input || {}), id: before ? id : String((input || {}).id || '') });
    if (!F.ID.test(merged.id)) return { ok: false, errors: [{ code: 'id', message: t('arl.err.id') }] };
    if (!merged.name) return { ok: false, errors: [{ code: 'name', message: t('arl.err.name') }] };
    const text = F.render(merged), file = F.fileOf(root, merged.id), now = readText(file);
    return { ok: true, id: merged.id, action: now === null ? 'new' : 'change', warnings: [], text, files: [{ path: rel(root, file), state: now === null ? 'new' : same(now, text) ? 'same' : 'changed' }],
      write: () => { const r = F.save(root, merged, { was: now === null ? null : merged.id }); return r.ok ? r : { ok: false, errors: [{ code: r.error, message: t('arl.err.' + r.error) }] }; } };
  },
  remove(root, id) {
    const F = require('./agent-formats'); const used = F.usedBy(root, id);
    if (used.length) return { ok: false, errors: [{ code: 'used', message: textsFor(root)('arl.err.used', { list: used.join(', ') }) }] };
    const r = F.remove(root, id);
    return r.ok ? { ok: true } : { ok: false, errors: [{ code: 'missing', message: textsFor(root)('arl.err.missing') }] };
  },
};

// Speicher: where the results of the runs lie (lib/agent-storages.js). Key values never go through here — only their names;
// the values the person types into Brain › Agents › Speicher (they land in the .env).
const agentStoragesPuzzle = {
  id: 'agent-storages',
  list(root) { const S = require('./agent-storages'); return S.list(root).map(s => ({ id: s.id, name: s.name, kind: s.kind, what: s.what, keep: s.keep, builtIn: !!s.builtIn, file: s.file || '' })); },
  read(root, id) {
    const S = require('./agent-storages'); const s = S.read(root, id);
    return s ? { ...s, keysHere: S.keysHere(root, s), usedBy: A.list(root).filter(d => S.storesOf(root, d).includes(id)).map(d => d.id), default: S.defaultOf(root).includes(id) } : null;
  },
  explain(root) {
    const t = textsFor(root); const S = require('./agent-storages');
    return { about: t('pzai.p.agent-storages.about'), file: rel(root, S.dirOf(root)) + '/<id>.md', fields: {
      id: {}, name: {}, kind: { values: Object.keys(S.KINDS), hint: t('pzai.sp.kind') }, what: { values: S.WHAT }, keep: { hint: t('pzai.sp.keep') },
      branch: { values: [true, false] }, path: {}, url: {}, bucket: {}, folder: {}, region: {}, auth: { values: S.AUTHS.filter(a => a !== 'oauth') }, user: {},
      keys: { hint: t('pzai.sp.keys') } } };
  },
  plan(root, id, input) {
    const t = textsFor(root); const S = require('./agent-storages');
    const before = id ? S.read(root, id) : null;
    if (id && !before) return { ok: false, errors: [{ code: 'storage-missing', message: t('arl.err.storage-missing') }] };
    const merged = S.clean({ ...(before || {}), ...(input || {}), id: before ? id : String((input || {}).id || '') });
    if (!S.ID.test(merged.id)) return { ok: false, errors: [{ code: 'id', message: t('arl.err.id') }] };
    const file = path.join(S.dirOf(root), merged.id + '.md'), now = readText(file), text = S.render(merged);
    return { ok: true, id: merged.id, action: now === null ? 'new' : 'change', warnings: [], text, files: [{ path: rel(root, file), state: now === null ? 'new' : same(now, text) ? 'same' : 'changed' }],
      write: () => { const r = S.save(root, { ...merged, kind: (input || {}).kind || (before || {}).kind || merged.kind }, { was: before ? id : null }); return r.ok ? r : { ok: false, errors: [{ code: r.error, message: t('arl.err.' + r.error) }] }; } };
  },
  remove(root, id) {
    const r = require('./agent-storages').remove(root, id);
    return r.ok ? { ok: true } : { ok: false, errors: [{ code: r.error, message: textsFor(root)('arl.err.' + r.error, { list: (r.agents || []).join(', ') }) }] };
  },
};

module.exports = { backgroundAgentsPuzzle, agentRunsPuzzle, agentFormatsPuzzle, agentStoragesPuzzle };
