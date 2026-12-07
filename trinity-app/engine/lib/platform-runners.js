'use strict';

/**
 * The internal's page „Runner“ (task T-AL6J S7, contract 1.51 A16, design entwicklung/design/agent-runner.html): the
 * team's machines that run agent runs, their groups, the queue. Without a connection the example from
 * lib/platform-mock.js (made up), so the page shows what it is for.
 *
 *   overview(root)                 { groups, runners, runs, admin, example }
 *   code(root, group)              admin: a one-time code for a group and the command for the machine
 *   remove(root, id)               admin: a runner signs out (its run goes back to the queue)
 *   stop(root, run) · answer(root, run, ask, allow)    the project's team: stop a run, answer its question
 */

const mock = require('./platform-mock');

const lib = () => require('./platform');
const q = s => encodeURIComponent(String(s || ''));
const fail = r => ({ ok: false, error: !r.status ? 'unreachable' : (r.body && r.body.error) || 'server' });

async function call(root, method, p, body) {
  const { url } = lib().connection(root);
  const r = url ? await lib().callAs(root, method, p, body) : mock.request(method, p, { body });
  return { ...r, example: !url };
}

async function overview(root) {
  const r = await call(root, 'GET', '/runners');
  if (r.status !== 200) return { ...fail(r), groups: [], runners: [], runs: [], admin: false, example: r.example };
  return { ok: true, ...r.body, example: r.example };
}

async function code(root, group) {
  const r = await call(root, 'POST', '/runners/codes', { group: String(group || '').trim().toLowerCase() });
  return r.status === 201 ? { ok: true, ...r.body } : fail(r);
}

async function remove(root, id) {
  const r = await call(root, 'DELETE', '/runners/' + q(id));
  return r.status === 204 ? { ok: true } : fail(r);
}

async function stop(root, run) {
  const r = await call(root, 'POST', `/agent-runs/${q(run)}/stop`);
  return r.status === 200 || r.status === 202 ? { ok: true, run: r.body.run } : fail(r);
}

async function answer(root, run, ask, allow) {
  const r = await call(root, 'POST', `/agent-runs/${q(run)}/answer`, { ask: String(ask || ''), allow: !!allow });
  return r.status === 200 ? { ok: true, run: r.body.run } : fail(r);
}

module.exports = { overview, code, remove, stop, answer };
