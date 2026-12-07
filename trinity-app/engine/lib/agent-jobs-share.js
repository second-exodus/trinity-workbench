'use strict';

/**
 * The jobs of this project into the internal (task T-QBSY, plan step 8.3, contract 1.68): the internal's Brain › Agents ›
 * Läufe › Aufträge shows what starts agents by itself — also the jobs that run only on a person's machine. The agents'
 * clock (engine/ui.js agentTick) calls push() every half minute; the whole list goes only when it changed since the last
 * time it went (or after a failure, ten minutes later). The internal only shows it: a job changes here, never there.
 * Live states of local runs do not go (the runs themselves go to the internal through their storage „internal · Team“).
 *
 *   jobsOf(root)        the list as it goes (AgentJob of the contract)
 *   push(root, opts)    → { ok, sent?, same?, error? }
 */

const A = require('./agent-runs');

const RETRY = 10 * 60 * 1000;
const last = new Map();   // root → { sig, failedAt }

function jobsOf(root, now = Date.now()) {
  const st = A.state(root);
  return A.list(root).map(d => {
    const on = d.runsOn || {};
    const next = d.on && d.trigger === 'schedule' ? A.nextDue(d.schedule, now, { last: Number(st.lastFire[d.id]) || 0 }) : 0;
    return { id: d.id, ...(d.team ? { team: d.team } : { agent: d.agent }), on: !!d.on,
      triggers: (d.triggers || []).map(t => ({ kind: t.kind, ...(t.spec ? { spec: String(t.spec).slice(0, 200) } : {}) })),
      where: on.where || 'here', ...(on.runner ? { runner: on.runner } : {}), ...(on.group ? { group: on.group } : {}),
      store: Array.isArray(d.store) ? d.store : [], task: String(d.task || '').replace(/\s+/g, ' ').trim().slice(0, 500),
      ...(next ? { next: new Date(next).toISOString() } : {}) };
  });
}

async function push(root, { now = Date.now(), plat = require('./platform') } = {}) {
  const c = plat.connection(root);
  if (!c.url || !c.person) return { ok: false, error: 'not-connected' };
  const project = plat.projectId(plat.local(root).repo);
  if (!project) return { ok: false, error: 'not-connected' };
  const jobs = jobsOf(root, now);
  const sig = project + '\n' + JSON.stringify(jobs);
  const was = last.get(root) || {};
  if (was.sig === sig) return { ok: true, same: true };
  if (was.failedAt && was.failSig === sig && now - was.failedAt < RETRY) return { ok: false, error: 'later' };
  const r = await plat.callAs(root, 'PUT', `/projects/${encodeURIComponent(project)}/agent-jobs`, { jobs });
  if (r.status === 200) { last.set(root, { sig }); return { ok: true, sent: jobs.length }; }
  // an older server (before 1.68), not in the team, unreachable: again in ten minutes, or at once when the list changes
  last.set(root, { ...was, failedAt: now, failSig: sig });
  return { ok: false, error: !r.status ? 'unreachable' : (r.body && r.body.error) || 'status-' + r.status };
}

module.exports = { jobsOf, push };
