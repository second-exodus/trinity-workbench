'use strict';

/**
 * Routes of Memory › Secrets and Einstellungen › Secrets (lib/secrets.js, lib/secret-vaults.js; engine/ui.js hands
 * /api/secrets* here). A value only ever goes IN (POST /api/secrets/value); no route sends one back.
 *
 *   GET  /api/secrets                 secrets (where, here?, users), names only in this .env, Tresore, default, kinds
 *   POST /api/secrets/save            { secret, was }
 *   POST /api/secrets/remove          { name }
 *   POST /api/secrets/value           { name, value }   into its Tresor
 *   POST /api/secrets/adopt           { name }          a name only in this .env becomes a secret of the project (Tresor: Dieser Rechner)
 *   POST /api/secrets/vault           { vault, was }
 *   POST /api/secrets/vault/remove    { id }
 *   POST /api/secrets/vault/check     { id }
 *   POST /api/secrets/vault/default   { id }
 */

const S = require('./secrets');
const V = require('./secret-vaults');

async function view(root) {
  const st = await S.status(root);
  const vaults = V.list(root).map(v => ({ ...v, count: st.secrets.filter(s => s.vault === v.id).length, keysHere: V.access(root, v).error ? false : true }));
  return { ok: true, ...st, vaults, default: V.defaultOf(root), kinds: S.KINDS, vaultKinds: Object.keys(V.KINDS).map(id => ({ id, ...V.KINDS[id] })), soon: V.SOON, file: require('path').relative(root, S.fileOf(root)).split(require('path').sep).join('/') };
}

async function post(root, route, b) {
  if (route === '/api/secrets/save') return S.save(root, b.secret || {}, { was: b.was || null });
  if (route === '/api/secrets/remove') return S.remove(root, String(b.name || ''));
  if (route === '/api/secrets/move') return S.moveTo(root, String(b.name || ''), String(b.to || 'team'));
  if (route === '/api/secrets/value') return S.setValue(root, String(b.name || ''), String(b.value ?? ''));
  if (route === '/api/secrets/adopt') {
    const name = String(b.name || '');
    if (!S.NAME.test(name)) return { ok: false, error: 'secret-name' };
    return S.save(root, { name, kind: /TOKEN/i.test(name) ? 'token' : /PASS/i.test(name) ? 'password' : /KEY/i.test(name) ? 'api-key' : 'secret', vault: 'rechner', allow: ['me'] });
  }
  if (route === '/api/secrets/vault') return V.save(root, b.vault || {}, { was: b.was || null });
  if (route === '/api/secrets/vault/remove') return V.remove(root, String(b.id || ''));
  if (route === '/api/secrets/vault/check') return V.check(root, String(b.id || ''));
  if (route === '/api/secrets/vault/default') return V.setDefault(root, String(b.id || ''));
  return null;
}

module.exports = { view, post };
