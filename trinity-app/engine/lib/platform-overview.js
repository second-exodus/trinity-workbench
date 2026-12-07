'use strict';

/**
 * internal › Projekt › Übersicht (design entwicklung/design/bereiche-v5-entwurf.html part 4, 2026-11-24): what a project
 * set up in its workbench, in one answer for the page. Each part opens the tab Puzzles at its place.
 *
 *   summary(root, id)   id 'local': this workbench's own files; another project: the read copy of its repo
 *                       (platform-repo materialize) and its runs from the internal (platform-agent-runs)
 *   → { ok, id, areas, agents, counts, fromRepo? }
 *       areas    [{ id, name, virtual?, on, puzzles, met?, of? }] — met/of only with a blueprint, counted as Brain ›
 *                Bereiche counts them (met = ok, of = all but „nicht nötig“); with a blueprint first
 *       agents   { count, names, background: [{ id, agent, on, trigger, schedule, place, last: { status, at } | null }],
 *                  runs: [{ where: 'here' | 'internal', def, run, status, at, ms, title, artifacts: [{ name, path, kind }] }] }
 *       counts   { skills, rules, conventions, agents, modules } — what Puzzles lists of each kind, without what Trinity
 *                brings to every project: its own skills (trinity-…) and the skills and agents of its areas (origin
 *                engine, area); the read copy of another project holds only the Brain, so the same rule fits both
 * A part that cannot be read is null; the page leaves its section out. Status words are those of Brain › Agents ›
 * Läufe (arl.ui.status.*): the internal's „ask“ is „waiting“ there.
 */

const RUNS = 3;            // the latest runs the page shows
const ARTIFACTS = 6;       // per run; the page says how many there are
const PREFIX = 'artifact.';

const status = s => (s === 'ask' ? 'waiting' : String(s || ''));
const shipped = x => ['engine', 'trinity', 'area'].includes(x.origin) || String(x.id || '').startsWith('_');
const ownSkill = x => !shipped(x) && !String(x.id || '').startsWith('trinity-');
const ownAgent = x => !shipped(x);

async function listOf(dir, kind) {
  try { return (await require('./puzzles').get(dir, kind).puzzle.list(dir)) || []; } catch { return null; }
}

function areasOf(dir) {
  let list;
  try { list = require('./areas').list(dir); } catch { return null; }
  const out = list.map(a => {
    const bp = a.blueprint && !a.blueprint.missing ? a.blueprint : null;
    const s = (bp && bp.states) || {};
    return { id: a.id, name: a.name, ...(a.virtual ? { virtual: true } : {}), on: a.on || 0, puzzles: a.puzzles || 0,
      ...(bp ? { met: s.ok || 0, of: Math.max(0, (bp.of || 0) - (s.nein || 0)) } : {}) };
  });
  return [...out.filter(a => 'of' in a), ...out.filter(a => !('of' in a))];
}

async function countsOf(dir) {
  const [skills, rules, conventions, agents, modules] = await Promise.all(['skills', 'rules', 'conventions', 'agents', 'modules'].map(k => listOf(dir, k)));
  if ([skills, rules, conventions, agents, modules].every(x => x === null)) return null;
  const n = x => (x === null ? null : x.length);
  return { skills: skills === null ? null : skills.filter(ownSkill).length, rules: n(rules), conventions: n(conventions), agents: agents === null ? null : agents.filter(ownAgent).length, modules: n(modules) };
}

// the project's own agents first, Trinity's (trinity-…) last: the names the page shows when nothing runs alone
function agentNames(list) {
  const rank = a => (String(a.id).startsWith('trinity-') ? 2 : a.origin === 'own' ? 0 : 1);
  return (list || []).slice().sort((a, b) => rank(a) - rank(b)).map(a => String(a.id));
}

async function own(dir) {
  const list = await listOf(dir, 'agents');
  return list === null ? null : list.filter(ownAgent);
}

function defsOf(dir) {
  try { return require('./agent-runs').list(dir); } catch { return []; }
}

/** This workbench: its background agents with their last run, the latest runs with what they left. */
function localRuns(root) {
  const A = require('./agent-runs');
  const background = defsOf(root).map(d => {
    const r = A.runsOf(root, d.id, { limit: 1 })[0];
    return { id: d.id, agent: d.agent, on: !!d.on, trigger: d.trigger, schedule: d.schedule || '', place: 'here', last: r ? { status: status(r.status), at: r.end || r.start } : null };
  });
  const runs = A.allRuns(root, { limit: RUNS }).map(r => {
    const files = (r.artifacts || []).filter(a => !a.top && a.kind !== 'diff');
    const ms = r.start && r.end ? Date.parse(r.end) - Date.parse(r.start) : 0;
    return { where: 'here', def: r.id, run: r.run, status: status(r.status), at: r.end || r.start, ms: ms > 0 ? ms : 0, title: r.title || '',
      count: files.length, artifacts: files.slice(0, ARTIFACTS).map(a => ({ name: a.name, path: a.name, kind: a.kind })) };
  });
  return { background, runs };
}

/** Another project: background agents from the repo copy, places and runs from the internal (never the made-up example). */
async function serverRuns(root, id, defs) {
  let r = null;
  try { r = await require('./platform-agent-runs').project(root, id); } catch { r = null; }
  const ok = r && r.ok && !r.example;
  const runs = ok ? r.runs || [] : [];
  const lastOf = agent => { const x = runs.find(y => y.agent === agent); return x ? { status: status(x.status), at: x.finished || x.started || x.created } : null; };
  const background = defs.map(d => ({ id: d.id, agent: d.agent, on: !!d.on, trigger: d.trigger, schedule: d.schedule || '', place: 'copy', last: lastOf(d.id) }));
  for (const a of ok ? r.agents || [] : []) {
    if (background.some(b => b.id === a.id)) continue;
    background.push({ id: a.id, agent: '', on: true, trigger: (a.schedules || []).length ? 'schedule' : a.webhook ? 'webhook' : 'manual', schedule: (a.schedules || [])[0] || '', place: a.place || 'runner', last: a.last ? { status: status(a.last.status), at: a.last.at } : null });
  }
  const kind = require('./agent-runs').kindOfFile;
  const list = runs.slice(0, RUNS).map(x => {
    const files = (x.files || []).filter(f => String(f.name).startsWith(PREFIX)).map(f => ({ name: f.name, path: f.name.slice(PREFIX.length).split('__').join('/') }))
      .filter(f => f.path !== 'diff.patch');
    return { where: 'internal', def: x.agent, run: x.id, status: status(x.status), at: x.finished || x.started || x.created, ms: x.durationMs || 0, title: x.summary || '',
      count: files.length, artifacts: files.slice(0, ARTIFACTS).map(f => ({ ...f, kind: kind(f.path) })) };
  });
  return { background, runs: list, any: ok };
}

async function summary(root, id) {
  const local = !id || id === 'local';
  if (local) {
    const platform = require('./platform');
    const agents = await own(root);
    let runs = { background: [], runs: [] };
    try { runs = localRuns(root); } catch { /* no runs yet */ }
    return { ok: true, id: platform.projectId(platform.localBrief(root).repo) || '', areas: areasOf(root), counts: await countsOf(root),
      agents: agents === null ? null : { count: agents.length, names: agentNames(agents), ...runs } };
  }
  const m = await require('./platform-repo').materialize(root, id).catch(() => ({ ok: false }));
  const dir = m && m.ok ? m.dir : '';
  const agents = dir ? await own(dir) : null;
  const runs = await serverRuns(root, id, dir ? defsOf(dir) : []);
  const hasAgents = agents !== null || runs.background.length || runs.runs.length;
  return { ok: true, id: String(id), areas: dir ? areasOf(dir) : null, counts: dir ? await countsOf(dir) : null,
    agents: hasAgents ? { count: agents === null ? null : agents.length, names: agentNames(agents), background: runs.background, runs: runs.runs } : null,
    ...(dir ? { fromRepo: { branch: m.branch, commit: m.commit, at: m.readAt } } : {}) };
}

module.exports = { summary, RUNS };
