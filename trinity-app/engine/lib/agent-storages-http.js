'use strict';

/**
 * Routes of Brain › Agents › Speicher (lib/agent-storages.js; engine/ui.js hands /api/agent-runs/storage* here).
 *
 *   GET  /api/agent-runs/storages           storages (with the agents that use them and where their keys are), kinds, default
 *   POST /api/agent-runs/storage            { storage, was }      save
 *   POST /api/agent-runs/storage/remove     { id }
 *   POST /api/agent-runs/storage/check      { id }                reachable, writing works
 *   POST /api/agent-runs/storage/default    { store: [ids] }      the storages of a new agent
 *   POST /api/agent-runs/storage/secret     { name, value }       a key's value into the .env — only a name a storage uses
 * Answers { ok, … } or { ok: false, error } — the caller adds the message.
 */

const A = require('./agent-runs');
const S = require('./agent-storages');

async function view(root) {
  const defs = A.list(root);
  let runners = [];
  try { const info = await require('./agent-runner-remote').info(root); runners = (info.runners || []).map(r => ({ name: r.name, group: r.group, state: r.state, keys: (r.can && r.can.keys) || [] })); } catch { /* not connected */ }
  const storages = S.list(root).map(st => ({ ...st,
    uses: defs.filter(d => S.storesOf(root, d).includes(st.id)).map(d => d.id),
    keysHere: S.keysHere(root, st),
    keysOn: runners.map(r => ({ runner: r.name, missing: S.keyNames(st).filter(k => !r.keys.includes(k)) })) }));
  return { ok: true, storages, kinds: Object.keys(S.KINDS).map(id => ({ id, ...S.KINDS[id] })), soon: S.SOON, what: S.WHAT, auths: S.AUTHS, default: S.defaultOf(root), runners };
}

async function post(root, route, b) {
  if (route === '/api/agent-runs/storage') {
    const r = S.save(root, b.storage || {}, { was: b.was || null });
    // the internal keeps a runner agent's files as long as its "team" storage says: register them anew
    if (r.ok) for (const d of A.list(root).filter(x => x.runsOn.where === 'runner' && S.storesOf(root, x).includes(r.id))) await require('./agent-runner-remote').register(root, d.id).catch(() => null);
    return r;
  }
  if (route === '/api/agent-runs/storage/remove') {
    const r = S.remove(root, String(b.id || ''));
    if (r.ok) { const d = S.defaultOf(root).filter(x => x !== b.id); if (d.length !== S.defaultOf(root).length) S.setDefault(root, d.length ? d : ['projekt']); }
    return r;
  }
  if (route === '/api/agent-runs/storage/check') return S.check(root, String(b.id || ''));
  if (route === '/api/agent-runs/storage/default') return S.setDefault(root, b.store || []);
  if (route === '/api/agent-runs/storage/secret') {
    const name = String(b.name || ''), value = String(b.value ?? '');
    if (!S.list(root).some(st => S.keyNames(st).includes(name))) return { ok: false, error: 'key-unknown' };
    if (!value || /[\r\n]/.test(value)) return { ok: false, error: 'value' };
    require('./env-file').write(root, { [name]: value });
    return { ok: true, name };
  }
  return null;
}

module.exports = { view, post };
