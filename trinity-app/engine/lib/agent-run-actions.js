'use strict';

const runFiles = require('./agent-run-files');

const path = require('node:path');
const { spawn } = require('node:child_process');

const A = require('./agent-runs');
const S = require('./agent-run-start');
const { forProject: textsFor } = require('./i18n');

/**
 * The actions of the agent runs, one place for the workbench's routes (engine/ui.js), the MCP server
 * (trinity_run agent-…, lib/trinity-actions.js) and the CLI (engine/agent-run.js):
 *
 *   agent-start    id = background agent          in the workbench: started there; elsewhere the workbench is asked,
 *                                                 and when it is closed a process of its own runs it (agent-run.js)
 *   agent-stop     id = <agent>/<run>
 *   agent-catchup  id = agent ('' = all)          start the missed runs once, then forget them
 *   agent-skip     id = agent ('' = all)          forget the missed runs
 *   agent-approve  id = <agent>/<run>/<question>/<yes|no|always>
 *   agent-message  id = <agent>/<run>/<text>
 *   agent-result   id = <agent>/<run>/<result>/<task|reject|done|reopen>   a person decides on a result (lib/agent-results.js);
 *                  never from inside a run: an agent does not close its own results
 *   agent-cloud-check  id = agent                   GitHub Actions / Azure Pipelines: what is there, what is missing
 *   agent-cloud-setup  id = github | azure          write and commit the workflow file (pushing stays with the person)
 *
 * inWorkbench: { onChange } when called by the workbench itself (then runs start in its process).
 */

const ACTIONS = ['agent-start', 'agent-result', 'agent-stop', 'agent-catchup', 'agent-skip', 'agent-approve', 'agent-message', 'agent-playbook', 'agent-test', 'agent-storage-check', 'agent-cloud-check', 'agent-cloud-setup'];

function err(root, code, vars = {}) {
  const t = textsFor(root);
  return { ok: false, error: code, message: t('arl.err.' + code, vars) };
}

/** Start without the workbench: a process of its own (engine/agent-run.js run <id>), detached. */
function startDetached(root, id, trigger) {
  const child = spawn(process.execPath, [path.join(root, 'trinity.js'), 'agent-run', 'run', id, '--trigger', trigger], { cwd: root, detached: true, stdio: 'ignore', windowsHide: true });
  child.unref();
  return { ok: true, id, detached: true };
}

/** Without the workbench in this process: ask the running workbench to start it (its key from .cache/workbench.json). */
async function startViaWorkbench(root, id, trigger, by, test) {
  const act = require('./trinity-actions');
  const port = act.workbenchPort(root);
  let key = '';
  try { key = String(JSON.parse(require('node:fs').readFileSync(path.join(root, '.cache', 'workbench.json'), 'utf8')).key || ''); } catch { /* none */ }
  const r = await act.post(port, test ? '/api/agent-runs/test' : '/api/agent-runs/start', { id, trigger, by }, { key, timeout: 15000 });
  if (r) return r;
  return startDetached(root, id, trigger);
}

async function start(root, id, { trigger = 'manual', by = '', inWorkbench = null, test = false, event = null } = {}) {
  const def = A.read(root, id);
  if (!def) return err(root, 'missing');
  // T-QBSY: a job of an agent team — its roles one after the other here (lib/agent-team-run.js)
  if (def.team && (inWorkbench || !test)) {
    // a team runs in the workbench (its chain lives there): without one there is nothing that could run it
    if (!inWorkbench) {
      const act = require('./trinity-actions');
      let key = '';
      try { key = String(JSON.parse(require('node:fs').readFileSync(path.join(root, '.cache', 'workbench.json'), 'utf8')).key || ''); } catch { /* none */ }
      const r = await act.post(act.workbenchPort(root), '/api/agent-runs/start', { id, trigger, by }, { key, timeout: 15000 });
      return r || err(root, 'team-workbench');
    }
    const r = require('./agent-team-run').start(root, { team: def.team, prompt: def.task, store: def.store, job: id, trigger, by, onChange: inWorkbench.onChange });
    if (r.ok) inWorkbench.onChange(r.id, r.run);
    return r.ok ? r : err(root, r.error, { list: (r.agents || []).join(', ') });
  }
  // on a Runner of the internal: into its queue (lib/agent-runner-remote.js)
  if (def.runsOn.where === 'runner') {
    const r = await require('./agent-runner-remote').start(root, id, { trigger, test, by, event });
    if (r.ok && inWorkbench) inWorkbench.onChange(id, r.run);
    return r.ok ? r : err(root, r.error);
  }
  // on GitHub Actions / Azure Pipelines (lib/agent-cloud.js)
  if (require('./agent-cloud').PLACES.includes(def.runsOn.where)) {
    const r = await require('./agent-cloud').start(root, id, { trigger, test, by, event });
    if (r.ok && inWorkbench) inWorkbench.onChange(id, r.run);
    return r.ok ? r : err(root, 'cloud-' + r.error, { name: r.name || '', ai: r.ai || '', status: r.status || '' });
  }
  if (inWorkbench) {
    // the agent's secrets from their Tresor (lib/secrets.js); the run gets only these
    const env = await require('./secrets').values(root, def.keys).catch(() => ({}));
    const r = S.start(root, id, { trigger, by, test, env, onChange: inWorkbench.onChange });
    return r.ok ? r : err(root, r.error, { ai: r.ai || '' });
  }
  return startViaWorkbench(root, id, trigger, by, test);
}

async function run(root, action, id, { by = '', inWorkbench = null } = {}) {
  const s = String(id || '');
  if (action === 'agent-start') return start(root, s, { by, inWorkbench });
  // Speicher: reachable, writing works (id = the storage)
  if (action === 'agent-cloud-check') { const def = A.read(root, s); if (!def) return err(root, 'missing'); return { ok: true, ...(await require('./agent-cloud').check(root, def)) }; }
  if (action === 'agent-cloud-setup') { const r = require('./agent-cloud').setup(root, s); return r.ok ? r : err(root, 'cloud-' + r.error); }
  if (action === 'agent-storage-check') { const r = await require('./agent-storages').check(root, s); return r.ok ? r : err(root, r.error, { list: (r.missing || []).join(', '), status: r.status || '' }); }
  // „Jetzt testen“: the last thing the Quelle brought, nothing goes out, no branch stays
  if (action === 'agent-test') return start(root, s, { by, inWorkbench, test: true, trigger: 'test' });
  if (action === 'agent-stop') {
    const [agent, runId] = s.split('/');
    const l = A.readJson(require('node:path').join(A.runDirOf(root, agent, runId), runFiles.names.run));
    const r = l && l.remote && l.remote.place && l.remote.place !== 'internal' && require('./agent-cloud').PLACES.includes(l.remote.place) ? await require('./agent-cloud').stop(root, agent, runId)
      : l && l.remote ? await require('./agent-runner-remote').stop(root, agent, runId) : S.stop(root, agent, runId);
    return r.ok ? r : err(root, r.error);
  }
  if (action === 'agent-catchup' || action === 'agent-skip') {
    const missed = A.missed(root).filter(m => !s || m.id === s);
    A.clearMissed(root, missed.map(m => m.id));
    if (action === 'agent-skip') return { ok: true, skipped: missed.map(m => m.id) };
    const started = [];
    for (const m of missed) started.push(await start(root, m.id, { trigger: 'catchup', by, inWorkbench }));
    return { ok: true, started };
  }
  if (action === 'agent-approve') {
    const [agent, runId, q, how] = s.split('/');
    const r = A.answer(root, agent, runId, q, how, by);
    if (r.ok && inWorkbench) inWorkbench.onChange(agent, runId);
    // a question of a run on a Runner: the answer goes to the internal now
    if (r.ok) require('./agent-runner-remote').sync(root).catch(() => {});
    return r.ok ? r : err(root, r.error);
  }
  // the playbook of a role (lib/agent-playbook.js): id = <agent>/<entry>/<yes|no|remove>
  if (action === 'agent-playbook') {
    const [agent, entry, how] = s.split('/');
    const r = require('./agent-playbook').answer(root, agent, entry, how);
    if (r.ok && inWorkbench) inWorkbench.onChange('', '');
    return r.ok ? r : err(root, r.error === 'answered' ? 'answered' : 'missing');
  }
  if (action === 'agent-result') {
    if (process.env.TRINITY_AGENT_RUN) return err(root, 'result-self');
    const [agent, runId, rid, how] = s.split('/');
    const r = require('./agent-results').act(root, agent, runId, rid, how, { by });
    if (r.ok && inWorkbench) inWorkbench.onChange(agent, runId);
    return r.ok ? r : err(root, r.error);
  }
  if (action === 'agent-message') {
    const [agent, runId, ...rest] = s.split('/');
    const r = A.addMessage(root, agent, runId, rest.join('/'), by);
    if (r.ok && inWorkbench) inWorkbench.onChange(agent, runId);
    return r.ok ? r : err(root, r.error === 'empty' ? 'missing' : r.error);
  }
  return { ok: false, error: 'action' };
}

/**
 * The workbench's clock: every half minute what is due starts, missed runs are noted (the page offers to catch up),
 * runs left "running" by a closed workbench are marked. → what changed, for the pages.
 */
function tick(root, { onChange }) {
  const changed = [];
  try {
    S.sweep(root);
    const { due } = A.tick(root);
    for (const d of due) {
      const def = A.read(root, d.id);
      // a Quelle or an event for an agent on a Runner: into the internal's queue
      if (def && def.runsOn.where === 'runner') { require('./agent-runner-remote').start(root, d.id, { trigger: d.trigger, event: d.event, by: 'trinity' }).then(r => { if (r.ok) onChange(d.id, r.run); }).catch(() => {}); changed.push({ id: d.id, ok: true, remote: true }); continue; }
      // … on GitHub/Azure: a run there (its schedules run there by themselves)
      if (def && require('./agent-cloud').PLACES.includes(def.runsOn.where)) { if (d.trigger !== 'schedule') require('./agent-cloud').start(root, d.id, { trigger: d.trigger, event: d.event, by: 'trinity' }).then(r => { if (r.ok) onChange(d.id, r.run); }).catch(() => {}); continue; }
      if (def && def.runsOn.where !== 'here') continue;
      // T-QBSY: a team job — its roles one after the other (lib/agent-team-run.js)
      if (def && def.team) { const r = require('./agent-team-run').start(root, { team: def.team, prompt: def.task, store: def.store, job: d.id, trigger: d.trigger, by: 'trinity', onChange }); if (r.ok) onChange(r.id, r.run); changed.push({ id: d.id, ok: r.ok }); continue; }
      // its secrets come from their Tresor first, then it starts
      require('./secrets').values(root, def.keys).catch(() => ({})).then(env => S.start(root, d.id, { trigger: d.trigger, event: d.event, by: 'trinity', env, onChange })).catch(() => {});
      changed.push({ id: d.id, ok: true });
    }
  } catch { /* the next tick tries again */ }
  return changed;
}

/** Everything the page needs at once: agents with their state, missed runs, the latest runs, what to pick from. */
function overview(root) {
  const results = require('./agent-results').counts(root);
  const defs = A.list(root).map(d => {
    const runs = A.runsOf(root, d.id, { limit: 1 });
    const last = runs[0] || null;
    const live = last && ['running', 'waiting'].includes(last.status) ? last : null;
    const st = A.state(root);
    return { ...d, status: live ? live.status : 'idle', current: live ? { run: live.run, approvals: live.approvals, model: live.model } : null,
      last: last ? { run: last.run, status: last.status, start: last.start, title: last.title, line: last.line, usd: last.usd } : null,
      open: results.agents[d.id] || 0,
      next: d.on && d.trigger === 'schedule' ? A.nextDue(d.schedule, Date.now(), { last: Number(st.lastFire[d.id]) || 0 }) : 0,
      playbook: (() => { const e = require('./agent-playbook').view(root, d.agent).entries; return { proposed: e.filter(x => x.state === 'proposed').length, accepted: e.filter(x => x.state === 'accepted').length }; })() };
  });
  const hookEvents = (() => {
    try { const src = require('./hook-sources').find(root, 'trinity'); return (src && src.events || []).map(e => ({ id: e.id, label: e.label })); } catch { return []; }
  })();
  return {
    defs, missed: A.missed(root), runs: A.allRuns(root, { limit: 20 }), results: { open: results.open, agents: results.agents },
    events: [{ id: 'test-red', label: ['Test zweimal rot', 'test red twice'] }, ...hookEvents],
    agents: require('./workflows').agents(root).map(a => ({ name: a.name, description: a.description, model: a.model })),
    // T-QBSY: the agent teams a job may start instead of one agent
    teams: require('./workflows').list(root).filter(w => w.nodes.length).map(w => ({ id: w.id, name: w.name })),
    // what the settings pick from: Quellen (lib/channels.js), MCP servers, skills, the names of the keys, formats
    sources: (() => { try { return require('./channels').readSources(root).map(s => ({ id: s.id, name: s.name, hook: s.id + ':neu', on: s.on, every: s.every })); } catch { return []; } })(),
    mcp: (() => { try { return require('./mcp').list(root).map(s => ({ id: s.id, name: s.name, on: s.on })); } catch { return []; } })(),
    skills: (() => { try { return require('./puzzles').get(root, 'skills').puzzle.list(root).map(x => ({ id: x.id || x.name, description: x.description || '' })); } catch { return []; } })(),
    // Secrets (lib/secrets.js): the store's names, then those only in this .env — names only, never values
    keys: (() => { try { const n = require('./secrets').names(root); return [...n.store.map(s => ({ name: s.name, set: true, store: true, kind: s.kind })), ...n.envOnly.map(name => ({ name, set: true, store: false }))]; } catch { return []; } })(),
    formats: require('./agent-formats').list(root).map(f => ({ ...f, usedBy: require('./agent-formats').usedBy(root, f.id) })),
    programs: { claude: !!S.programOf('claude'), codex: !!S.programOf('codex') },
  };
}

module.exports = { ACTIONS, run, start, tick, overview };
