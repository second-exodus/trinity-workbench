'use strict';

const F = require('./agent-run-files');

/**
 * Agents and their runs of a project in the internal (task T-AL6J, design entwicklung/design/agent-laeufe-internal.html,
 * parts 1–6, contract 1.52 A16). For a project of others in Projekt › Puzzles › Agents (to read; a team member starts an
 * agent that runs on a Runner), and for the page „Runner“ (a run's page). The files come from the server; the browser has
 * no key, so a file goes through the workbench (file()). Without a connection: the made-up example of lib/platform-mock.js.
 *
 *   project(root, id)        { agents: [{ id, place, group, runner, by, schedules, webhook, last }], runs, jobs, example } —
 *                            jobs (1.68): { list, by, at } as the project's workbench sent them, or null
 *   run(root, runId)         { run, report, steps: [{ t, name, text }], files } — the run's page (Bericht, Ablauf, Artifacts)
 *   file(root, runId, name)  { status, buf } — a file of the run
 *   start(root, id, agent)   a run of an agent on a Runner now (the project's team)
 *   decide(root, runId, rid, how, extra)   1.62: a person of the team decides on a result (task, reject, done, reopen)
 *   resultTask(root, runId, rid, { project, title, kind })   1.62: „Als Aufgabe anlegen“ in Internal: a new task with the
 *                            result's text on the target project's board, written back into its repo (Pull Request or
 *                            direct, as set in Projekt › Repo); without writing back it waits there for a workbench
 */

const mock = require('./platform-mock');
const lib = () => require('./platform');
const q = s => encodeURIComponent(String(s || ''));
const fail = r => ({ ok: false, error: !r.status ? 'unreachable' : (r.body && r.body.error) || 'server' });
const connected = root => !!lib().connection(root).url;
const pidOf = (root, id) => (id && id !== 'local' ? String(id) : lib().projectId(lib().local(root).repo) || '');

function example(pid) {
  const runs = mock.request('GET', '/runners').body.runs.filter(r => !pid || r.project === pid);
  const agents = [...new Set(runs.map(r => r.agent))].map(id => {
    const r = runs.find(x => x.agent === id);
    return { id, place: 'runner', group: r.target.group || '', runner: r.target.runner || '', by: r.by, schedules: r.trigger.kind === 'schedule' ? [r.trigger.spec] : [], webhook: r.trigger.kind === 'webhook', last: { status: r.status, at: r.finished || r.started || r.created } };
  });
  return { ok: true, agents, runs, example: true };
}

async function project(root, id) {
  const pid = pidOf(root, id);
  if (!pid) return { ok: false, error: 'missing' };
  if (!connected(root)) return example(pid);
  const [ag, rn, jb] = await Promise.all([lib().callAs(root, 'GET', `/projects/${q(pid)}/runner-agents`), lib().callAs(root, 'GET', `/projects/${q(pid)}/agent-runs`),
    lib().callAs(root, 'GET', `/projects/${q(pid)}/agent-jobs`)]);
  if (rn.status !== 200) return { ...fail(rn), agents: [], runs: [] };
  const runs = (rn.body.runs || []).slice().sort((a, b) => String(b.created).localeCompare(String(a.created)));
  const lastOf = a => { const r = runs.find(x => x.agent === a); return r ? { status: r.status, at: r.finished || r.started || r.created } : null; };
  const agents = ((ag.body && ag.body.agents) || []).map(a => ({ id: a.id, place: 'runner', group: a.group, runner: a.runner, by: a.by, schedules: a.schedules, webhook: a.webhook, last: lastOf(a.id) }));
  // agents that ran elsewhere (a person's machine): known from their reported runs
  for (const r of runs) if (r.target && r.target.place && !agents.some(a => a.id === r.agent)) agents.push({ id: r.agent, place: r.target.place, ranOn: r.ranOn || '', by: r.by, schedules: [], webhook: false, last: lastOf(r.agent) });
  // 1.68 (T-QBSY): the jobs as the project's workbench sent them — null on an older server or before the first time
  const jobs = jb.status === 200 && jb.body && jb.body.at ? { list: jb.body.jobs || [], by: jb.body.by || null, at: jb.body.at } : null;
  return { ok: true, agents, runs, jobs, example: false };
}

async function run(root, runId) {
  if (!connected(root)) {
    const r = mock.request('GET', '/runners').body.runs.find(x => x.id === runId);
    return r ? { ok: true, run: { ...r, lines: [] }, report: r.summary ? '# ' + r.summary + '\n' : '', steps: [], files: [], example: true } : { ok: false, error: 'missing' };
  }
  const r = await lib().callAs(root, 'GET', `/agent-runs/${q(runId)}`);
  if (r.status !== 200) return fail(r);
  const one = r.body.run;
  const text = async name => ((one.files || []).some(f => F.canonical(f.name) === name) ? ((await file(root, runId, name)).buf || Buffer.alloc(0)).toString('utf8') : '');
  const report = await text(F.names.report);
  let steps = [];
  const ablauf = await text(F.names.timeline);
  if (ablauf) {
    for (const line of ablauf.split('\n')) { try { const l = JSON.parse(line); steps.push({ t: l.t || '', name: l.name || l.tool || l.ev || '', text: String(l.text || l.detail || l.result || '').slice(0, 400) }); } catch { /* not a line */ } }
  } else steps = (one.lines || []).map(t => ({ t: '', name: one.ranOn || '', text: t }));
  const files = (one.files || []).filter(f => f.name.startsWith('artifact.')).map(f => ({ name: f.name, path: f.name.slice('artifact.'.length).split('__').join('/'), size: f.size }));
  return { ok: true, run: one, report, steps: steps.slice(-300), files, resultItems: resultItemsOf(one, await text(F.names.results)), example: false };
}

/**
 * 1.62 Ergebnisse: the cards from results.json while the run's files are there (else only id and title from the server),
 * each with what the team decided (run.resultsState). Pictures and files are named as the server keeps them (artifact.…).
 */
function resultItemsOf(one, raw) {
  const R = require('./agent-results');
  let items = [];
  try { items = raw ? R.clean(JSON.parse(raw)) : []; } catch { items = []; }
  if (!items.length && Array.isArray(one.resultTitles)) items = R.clean(one.resultTitles.map(x => ({ id: x.id, title: x.title })));
  const art = n => 'artifact.' + String(n).split('/').join('__');
  const st = one.resultsState || {};
  return items.map(x => {
    const s = st[x.id];
    const y = { ...x, images: x.images.map(art), file: x.file ? art(x.file) : '', actions: x.actions.map(a => (a.file ? { ...a, file: art(a.file) } : a)) };
    return s ? { ...y, state: s.state, by: (s.by && s.by.name) || '', at: s.at || '', ...(s.task ? { taskId: s.task } : {}), ...(s.project ? { taskProject: s.project } : {}), ...(s.pr ? { pr: s.pr } : {}) } : { ...y, state: 'open' };
  });
}

async function decide(root, runId, rid, how, extra = {}) {
  if (!connected(root)) return { ok: false, error: 'example' };
  const body = { how: String(how || '') };
  for (const k of ['task', 'project', 'pr']) if (extra[k]) body[k] = String(extra[k]);
  const r = await lib().callAs(root, 'POST', `/agent-runs/${q(runId)}/results/${q(rid)}`, body);
  return r.status === 200 ? { ok: true, ...r.body } : fail(r);
}

/** „Als Aufgabe anlegen“ for a run in Internal: the task into the target project's repo, the number back on the result. */
async function resultTask(root, runId, rid, { project = '', title = '', kind = '' } = {}) {
  if (!connected(root)) return { ok: false, error: 'example' };
  const one = await run(root, runId);
  if (!one.ok) return one;
  const item = (one.resultItems || []).find(x => x.id === String(rid || ''));
  if (!item) return { ok: false, error: 'result' };
  if (item.state !== 'open') return { ok: false, error: 'result-closed' };
  const t = require('./i18n').forProject(root);
  const target = String(project || one.run.project);
  const text = [item.task && item.task.body ? item.task.body : item.text, item.from ? t('arl.res.task.from', { from: item.from }) : '', item.suggest ? t('arl.res.task.suggest', { text: item.suggest }) : '',
    t('arl.res.task.runAt', { agent: one.run.agent, run: runId, id: item.id })].filter(Boolean).join('\n\n');
  const op = await require('./platform-work').op(root, target, { op: 'new', title: title || (item.task && item.task.title) || item.title, kind: kind || (item.task && item.task.kind) || '', body: text });
  if (!op.ok) return op;
  // written back now when the project allows it (Projekt › Repo › Zurückschreiben), else the change waits for a workbench
  const w = await require('./platform-repo').writeBack(root, target, { message: t('arl.res.task.commit', { title: title || item.title, agent: one.run.agent }) }).catch(e => ({ ok: false, error: String(e.message || e) }));
  const ran = w.ok && Array.isArray(w.ran) ? w.ran.find(x => op.op && x.id === op.op.id) : null;
  const task = ran && ran.state === 'done' && ran.result ? ran.result : '';
  const pr = w.ok && w.mode === 'pr' ? String(w.url || '') : '';
  const d = await decide(root, runId, item.id, 'task', { task, project: target, ...(/^https?:\/\//.test(pr) ? { pr } : {}) });
  if (!d.ok) return d;
  return { ok: true, task, project: target, pr, written: !!(w.ok && w.mode && w.mode !== 'none'), waiting: !task, ...(w.ok ? {} : { writeError: w.error }), result: d.result, run: d.run };
}

async function file(root, runId, name) {
  if (!connected(root)) return { status: 404 };
  const pe = require('./sharing').loadPersonalSettings(root);
  try {
    for (const candidate of F.candidates(name)) {
      const res = await fetch(`${String(pe.platformUrl).replace(/\/+$/, '')}/api/v1/agent-runs/${q(runId)}/files/${q(candidate)}`, { headers: lib().headers(pe.platformKey), signal: AbortSignal.timeout(60000) });
      if (res.status !== 404) return res.status === 200 ? { status: 200, buf: Buffer.from(await res.arrayBuffer()) } : { status: res.status };
    }
    return { status: 404 };
  } catch { return { status: 0 }; }
}

async function start(root, id, agent) {
  const pid = pidOf(root, id);
  if (!connected(root)) return { ok: false, error: 'example' };
  const r = await lib().callAs(root, 'POST', `/projects/${q(pid)}/agent-runs`, { agent: String(agent || ''), trigger: { kind: 'manual' } });
  return r.status === 201 ? { ok: true, run: r.body.run } : fail(r);
}

module.exports = { project, run, file, start, decide, resultTask, resultItemsOf };
