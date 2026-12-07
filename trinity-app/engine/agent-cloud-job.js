#!/usr/bin/env node
'use strict';

/**
 * agent-cloud-job.js — one agent run inside GitHub Actions or Azure Pipelines (task T-AL6J, design
 * entwicklung/design/secrets.html; the workflow comes from setup/agent-cloud/, written by lib/agent-cloud.js).
 *
 * Does what a Runner does with a job (lib/agent-runner-serve.js runJob), without a server to talk to:
 *   the definition from the workbench (TRINITY_DEF, base64) or, for a schedule, from the repo
 *   the agent's secrets from the environment (the workflow maps only those Memory › Secrets lets this place use)
 *   the AI: the Team-Topf of the internal by the run's OIDC token (TRINITY_KI=pool, POST /ci/ki), else its own key
 *   a question of the agent ("fragt vorher") gets "no" — nobody is there to answer
 *   at the end its files into TRINITY_OUT (the names the server keeps) and status.json; the workflow uploads them
 *   as the artifact "trinity-run", and the workbench fetches it (lib/agent-cloud.js sync).
 */

const fs = require('node:fs');
const path = require('node:path');

const A = require('./lib/agent-runs');
const F = require('./lib/agent-run-files');
const S = require('./lib/agent-run-start');
const serve = require('./lib/agent-runner-serve');

const env = process.env;
const wait = ms => new Promise(r => setTimeout(r, ms));
const say = t => process.stdout.write(String(t) + '\n');

/** Which agent, from where: the workbench names it; a schedule by its cron (GitHub) or its name (Azure). */
function target() {
  let def = null;
  if (env.TRINITY_DEF && env.TRINITY_DEF.trim()) { try { def = JSON.parse(Buffer.from(env.TRINITY_DEF.trim(), 'base64').toString('utf8')); } catch { def = null; } }
  let agent = String(env.TRINITY_AGENT || '').trim();
  let root = def && def.root ? def.root : '';
  if (!agent) {
    let map = {};
    try { map = JSON.parse(env.TRINITY_SCHEDULES || '{}'); } catch { /* none */ }
    const cron = String(env.TRINITY_CRON || '').trim();
    const hit = map[cron] || Object.values(map).find(x => x.agent === cron);
    if (hit) { agent = hit.agent; root = hit.root || ''; }
  }
  return { agent, def, root: path.join(env.TRINITY_REPO_DIR || process.cwd(), root || '') };
}

/** The Team-Topf by the run's OIDC token (GitHub): a key only for this run. */
async function pool() {
  const url = env.ACTIONS_ID_TOKEN_REQUEST_URL, tok = env.ACTIONS_ID_TOKEN_REQUEST_TOKEN;
  if (!url || !tok) throw new Error('oidc: permissions id-token: write fehlt');
  const aud = encodeURIComponent(env.TRINITY_AUDIENCE || 'trinity-plattform');
  const t = await (await fetch(`${url}${url.includes('?') ? '&' : '?'}audience=${aud}`, { headers: { Authorization: 'bearer ' + tok } })).json();
  const base = String(env.TRINITY_PLATFORM || '').replace(/\/+$/, '');
  const r = await fetch(base + '/api/v1/ci/ki', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ token: t.value, project: env.TRINITY_PROJECT, agent: env.TRINITY_AGENT }) });
  const b = await r.json().catch(() => ({}));
  if (r.status !== 200) throw new Error('team-topf: ' + (b.error || r.status));
  say('::add-mask::' + b.key);
  return { ANTHROPIC_BASE_URL: b.base, ANTHROPIC_AUTH_TOKEN: b.key, ANTHROPIC_API_KEY: '' };
}

function end(out, data) {
  fs.mkdirSync(out, { recursive: true });
  fs.writeFileSync(path.join(out, 'status.json'), JSON.stringify({ place: env.TRINITY_PLACE || '', trigger: String(env.TRINITY_TRIGGER || ''), ...data }, null, 2));
}

async function main({ program = null, wait: nap = wait } = {}) {
  const out = env.TRINITY_OUT || path.join(process.cwd(), 'trinity-run');
  const { agent, def: given, root } = target();
  if (!agent) { end(out, { status: 'failed', summary: 'agent' }); say('Kein Agent für diesen Lauf.'); return 1; }
  const def = given ? serve.writeDef(root, { agent, def: given }) : A.read(root, agent);
  if (!def) { end(out, { agent, status: 'failed', summary: 'definition' }); say('Definition fehlt: ' + agent); return 1; }
  // only the keys its agent names
  const runEnv = Object.fromEntries((def.keys || []).filter(k => env[k] !== undefined && env[k] !== '').map(k => [k, env[k]]));
  if (env.TRINITY_KI === 'pool') {
    try { Object.assign(runEnv, await pool()); } catch (e) { end(out, { agent, status: 'failed', summary: String(e.message || e).slice(0, 200) }); say(e.message || e); return 1; }
  }
  let input;
  if (env.TRINITY_INPUT && env.TRINITY_INPUT.trim()) { try { input = JSON.parse(env.TRINITY_INPUT); } catch { input = env.TRINITY_INPUT; } }
  const kind = String(env.TRINITY_TRIGGER || 'manual');
  const test = env.TRINITY_TEST === 'true';
  const event = input !== undefined ? { at: Date.now(), event: kind, vars: typeof input === 'object' && input && !Array.isArray(input) ? input : { input } } : null;
  const by = env.TRINITY_PLACE === 'azure' ? 'Azure Pipelines' : 'GitHub Actions';
  const started = new Date().getTime();
  const r = S.start(root, agent, { trigger: test ? 'test' : ['manual', 'source', 'event', 'message', 'schedule'].includes(kind) ? kind : 'manual', test, event, env: runEnv, remote: true, by, ...(program ? { program } : {}) });
  if (!r.ok) { end(out, { agent, status: 'failed', summary: 'start: ' + r.error }); say('start: ' + r.error); return 1; }
  say(`${agent} · ${r.run}`);
  const dir = A.runDirOf(root, agent, r.run);
  let seen = 0;
  for (;;) {
    await nap(2000);
    let steps = [];
    try { steps = A.parseLines(fs.readFileSync(F.readPath(dir, F.names.steps), 'utf8')); } catch { /* none yet */ }
    for (const s of steps.slice(seen)) say([s.name, s.text].filter(Boolean).join(' · ').slice(0, 500));
    seen = steps.length;
    for (const a of A.openApprovals(dir, root)) { A.answer(root, agent, r.run, a.id, 'no', by); say(`abgelehnt: ${a.tool || ''} (niemand da, der freigibt)`); }
    const lauf = A.readJson(F.readPath(dir, F.names.run)) || {};
    if (!S.isRunning(agent, r.run) && !['running', 'waiting'].includes(lauf.status)) {
      fs.mkdirSync(out, { recursive: true });
      for (const [name, file] of serve.filesOf(dir)) fs.copyFileSync(file, path.join(out, name));
      end(out, { agent, run: r.run, ...serve.endOf(dir, lauf), durationMs: Date.now() - started, ...(lauf.usd != null ? { cost: lauf.usd } : {}) });
      say(`Ende: ${lauf.status}`);
      return lauf.status === 'done' || lauf.status === 'incomplete' ? 0 : 1;
    }
  }
}

if (require.main === module) main().then(c => process.exit(c), e => { say(e && e.stack || e); process.exit(1); });
module.exports = { main, target };
