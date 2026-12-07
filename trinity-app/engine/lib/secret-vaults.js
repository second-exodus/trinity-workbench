'use strict';

const fs = require('node:fs');
const path = require('node:path');

/**
 * Tresore — where the values of the project's secrets lie (task T-AL6J, design entwicklung/design/secrets.html v3,
 * user 2026-11-23: „den Tresor konfigurieren können, wie schon bei allem anderen auch … OpenBao“). Like Runner and
 * Speicher a Tresor is made once and set up in full; each is an adapter (KINDS).
 *
 * A Tresor is a file <memoryDir>/project/vaults/<id>.md (team, committed; config.json → secretsStore.vaults). Two are
 * always there:
 *   rechner   kind env       the .env of this machine (lib/env-file.js) — only the person on this machine
 *   team      kind internal  the project's team vault on the internal (contract 1.53: /projects/{id}/secrets)
 * Further kinds: openbao (OpenBao / HashiCorp Vault, KV version 2), azure-kv (Azure Key Vault). SOON: the kinds still
 * to come. The access to a Tresor is itself a secret; it is read from the .env of this machine only (never from another
 * Tresor), so there is no circle.
 *
 * An adapter answers: has(names) → { name: bool } · get(name) → value or '' · set(name, value) · remove(name) · check().
 * Nothing here ever reaches the UI or the AI as a value; lib/secrets.js uses get() only to hand a value to a run.
 *
 *   list(root) · read(root, id) · save(root, input, { was }) · remove(root, id) · adapter(root, vault)
 *   defaultOf(root) · setDefault(root, id)
 */

const A = () => require('./agent-runs');
const ID = /^[a-z0-9][a-z0-9-]{0,63}$/;
const KEY = /^[A-Za-z_][A-Za-z0-9_]{0,79}$/;
const KINDS = {
  env: { builtIn: 'rechner', fields: [], auths: ['none'] },
  internal: { builtIn: 'team', fields: [], auths: ['none'] },
  openbao: { fields: ['url', 'mount', 'path', 'namespace'], auths: ['token', 'approle'] },
  'azure-kv': { fields: ['url', 'tenant', 'clientId'], auths: ['client-secret'] },
};
const SOON = ['aws-sm', 'bitwarden', '1password', 'infisical', 'gcp-sm'];
const BUILT_IN = {
  rechner: { id: 'rechner', name: '', kind: 'env', auth: 'none', keys: {} },
  team: { id: 'team', name: '', kind: 'internal', auth: 'none', keys: {} },
};
const line1 = s => String(s ?? '').replace(/\s+/g, ' ').trim();
const slash = p => String(p).split(path.sep).join('/');
function conf(root) { const c = A().readJson(require('./paths').paths(root).projectConfigFile, {}) || {}; return c.secretsStore || {}; }
const dirOf = root => path.resolve(root, conf(root).vaults || path.join(require('./paths').paths(root).memoryDir, 'project', 'vaults'));
const fileOf = (root, id) => path.join(dirOf(root), id + '.md');

function clean(input) {
  const i = input || {};
  const kind = KINDS[i.kind] ? i.kind : 'openbao';
  const k = KINDS[kind];
  const auth = k.auths.includes(i.auth) ? i.auth : k.auths[0];
  const key = v => (KEY.test(line1(v)) ? line1(v) : '');
  const v = { id: String(i.id || ''), name: line1(i.name).slice(0, 80), kind, auth, keys: {}, for: [] };
  if (kind === 'openbao') {
    v.url = line1(i.url).replace(/\/+$/, '').slice(0, 300);
    v.mount = line1(i.mount || 'secret').replace(/^\/+|\/+$/g, '').slice(0, 80);
    v.path = line1(i.path).replace(/^\/+|\/+$/g, '').slice(0, 200);
    v.namespace = line1(i.namespace).slice(0, 120);
  }
  if (kind === 'azure-kv') { v.url = line1(i.url).replace(/\/+$/, '').slice(0, 300); v.tenant = line1(i.tenant).slice(0, 80); v.clientId = line1(i.clientId ?? i['client-id']).slice(0, 80); }
  const ks = i.keys && typeof i.keys === 'object' ? i.keys : { token: i.token, roleId: i['role-id'], secretId: i['secret-id'], clientSecret: i['client-secret'] };
  if (auth === 'token') v.keys = { token: key(ks.token) };
  if (auth === 'approle') v.keys = { roleId: key(ks.roleId), secretId: key(ks.secretId) };
  if (auth === 'client-secret') v.keys = { clientSecret: key(ks.clientSecret) };
  // who reaches this vault directly (runner groups, github, azure); others get the value from the workbench for the run
  v.for = (Array.isArray(i.for) ? i.for : String(i.for || '').split(/[,;]/)).map(line1).filter(x => /^(here|github|azure|runner:[a-z0-9-]+)$/.test(x));
  return v;
}
function render(v) {
  const c = clean(v);
  const lines = ['---', `name: ${c.name}`, `kind: ${c.kind}`];
  for (const f of KINDS[c.kind].fields) lines.push(`${f === 'clientId' ? 'client-id' : f}: ${c[f] || ''}`);
  lines.push(`auth: ${c.auth}`);
  if (c.keys.token) lines.push(`token: ${c.keys.token}`);
  if (c.keys.roleId) lines.push(`role-id: ${c.keys.roleId}`);
  if (c.keys.secretId) lines.push(`secret-id: ${c.keys.secretId}`);
  if (c.keys.clientSecret) lines.push(`client-secret: ${c.keys.clientSecret}`);
  if (c.for.length) lines.push(`for: ${c.for.join(', ')}`);
  lines.push('---', '', 'A Tresor for the project\'s secrets (Memory › Secrets). Its access stands here only by name; the value is in the .env of the machine that opens it.', '');
  return lines.join('\n');
}
function parse(text, id) {
  const m = String(text || '').replace(/\r\n/g, '\n').match(/^---\n([\s\S]*?)\n---/);
  const meta = {};
  if (m) for (const l of m[1].split('\n')) { const kv = l.match(/^([\w-]+)\s*:\s*(.*)$/); if (kv) meta[kv[1]] = kv[2].trim(); }
  return clean({ ...meta, id });
}

function list(root) {
  const out = new Map(Object.entries(BUILT_IN).map(([id, v]) => [id, { ...clean(v), kind: v.kind, builtIn: true }]));
  let files = [];
  try { files = fs.readdirSync(dirOf(root)).filter(f => f.endsWith('.md') && ID.test(f.slice(0, -3))); } catch { /* none yet */ }
  for (const f of files.sort()) {
    const id = f.slice(0, -3);
    if (BUILT_IN[id]) continue;
    out.set(id, { ...parse(fs.readFileSync(path.join(dirOf(root), f), 'utf8'), id), file: slash(path.relative(root, path.join(dirOf(root), f))) });
  }
  return [...out.values()];
}
const read = (root, id) => list(root).find(v => v.id === id) || null;

function save(root, input, { was = null } = {}) {
  const v = clean(input);
  if (!ID.test(v.id)) return { ok: false, error: 'id' };
  if (BUILT_IN[v.id] || (was && BUILT_IN[was])) return { ok: false, error: 'built-in' };
  if (!KINDS[(input || {}).kind] || KINDS[v.kind].builtIn) return { ok: false, error: 'kind' };
  if (!/^https?:\/\/[^\s/]+/i.test(v.url || '')) return { ok: false, error: 'url' };
  if (v.kind === 'azure-kv' && (!v.tenant || !v.clientId)) return { ok: false, error: 'keys' };
  if (Object.values(v.keys).some(x => !x) || !Object.keys(v.keys).length) return { ok: false, error: 'keys' };
  const f = fileOf(root, v.id);
  if (was !== v.id && fs.existsSync(f)) return { ok: false, error: 'vault-exists' };
  fs.mkdirSync(path.dirname(f), { recursive: true });
  fs.writeFileSync(f, render(v));
  if (was && was !== v.id) {
    try { fs.unlinkSync(fileOf(root, was)); } catch { /* gone */ }
    require('./secrets').moveVault(root, was, v.id);
  }
  return { ok: true, id: v.id, file: slash(path.relative(root, f)) };
}
function remove(root, id) {
  if (BUILT_IN[id]) return { ok: false, error: 'built-in' };
  const users = require('./secrets').list(root).filter(s => s.vault === id).map(s => s.name);
  if (users.length) return { ok: false, error: 'in-use', secrets: users };
  try { fs.unlinkSync(fileOf(root, id)); return { ok: true }; } catch { return { ok: false, error: 'vault-missing' }; }
}
function defaultOf(root) {
  const d = conf(root).defaultVault;
  if (d && read(root, d)) return d;
  const c = require('./platform').connection(root);
  return c.url && c.person ? 'team' : 'rechner';
}
function setDefault(root, id) {
  if (!read(root, id)) return { ok: false, error: 'vault-missing' };
  const f = require('./paths').paths(root).projectConfigFile;
  const c = A().readJson(f, {}) || {};
  c.secretsStore = { ...(c.secretsStore || {}), defaultVault: id };
  fs.mkdirSync(path.dirname(f), { recursive: true });
  fs.writeFileSync(f, JSON.stringify(c, null, 2) + '\n');
  return { ok: true, defaultVault: id };
}

// ── the adapters ──

/** The access of a vault: from the .env of this machine only. */
function access(root, v) {
  const names = Object.values(v.keys || {}).filter(Boolean);
  const vals = require('./env-file').values(root, names);
  const miss = names.filter(n => !vals[n]);
  if (miss.length) return { error: 'keys-missing', missing: miss };
  const out = {};
  for (const [slot, n] of Object.entries(v.keys)) out[slot] = vals[n];
  return out;
}
const timeout = () => AbortSignal.timeout(20000);

function envAdapter(root) {
  const E = require('./env-file');
  return {
    async has(names) { const v = E.values(root, names); return Object.fromEntries(names.map(n => [n, !!v[n]])); },
    async get(name) { return E.values(root, [name])[name] || ''; },
    async set(name, value) { E.write(root, { [name]: value }); return { ok: true }; },
    async remove(name) { return { ok: E.remove(root, name) }; },
    async check() { return { ok: true }; },
  };
}

function internalAdapter(root) {
  const plat = require('./platform');
  const pid = () => plat.projectId(plat.local(root).repo);
  const ready = () => { const c = plat.connection(root); return !!(c.url && c.person && pid()); };
  const q = encodeURIComponent;
  return {
    async has(names) {
      if (!ready()) return Object.fromEntries(names.map(n => [n, false]));
      const r = await plat.callAs(root, 'GET', `/projects/${q(pid())}/secrets`);
      const set = new Set(r.status === 200 ? (r.body.secrets || []).filter(s => s.set).map(s => s.name) : []);
      return Object.fromEntries(names.map(n => [n, set.has(n)]));
    },
    async get(name) {
      if (!ready()) return '';
      const r = await plat.callAs(root, 'GET', `/projects/${q(pid())}/secrets/${q(name)}/value`);
      return r.status === 200 && r.body ? String(r.body.value || '') : '';
    },
    async set(name, value) {
      if (!ready()) return { ok: false, error: 'not-connected' };
      const r = await plat.callAs(root, 'PUT', `/projects/${q(pid())}/secrets/${q(name)}`, { value });
      return r.status === 200 || r.status === 201 ? { ok: true } : { ok: false, error: (r.body && r.body.error) || (r.status ? 'server' : 'unreachable') };
    },
    async remove(name) {
      if (!ready()) return { ok: false, error: 'not-connected' };
      const r = await plat.callAs(root, 'DELETE', `/projects/${q(pid())}/secrets/${q(name)}`);
      return { ok: r.status === 204 || r.status === 404 };
    },
    async check() {
      if (!ready()) return { ok: false, error: 'not-connected' };
      const r = await plat.callAs(root, 'GET', `/projects/${q(pid())}/secrets`);
      return r.status === 200 ? { ok: true, write: true } : { ok: false, error: (r.body && r.body.error) || (r.status ? 'server' : 'unreachable') };
    },
  };
}

/** OpenBao / HashiCorp Vault, KV version 2: <mount>/data/<path>/<name> holds { value }. */
function openbaoAdapter(root, v) {
  let token = '';
  const base = v.url + '/v1/';
  const ns = v.namespace ? { 'x-vault-namespace': v.namespace } : {};
  const sub = name => [v.path, name].filter(Boolean).join('/');
  async function login() {
    if (token) return { token };
    const a = access(root, v);
    if (a.error) return a;
    if (v.auth === 'token') { token = a.token; return { token }; }
    const r = await fetch(base + 'auth/approle/login', { method: 'POST', headers: { 'content-type': 'application/json', ...ns }, body: JSON.stringify({ role_id: a.roleId, secret_id: a.secretId }), signal: timeout() });
    if (r.status !== 200) return { error: r.status === 400 || r.status === 403 ? 'denied' : 'answer', status: r.status };
    token = (await r.json()).auth.client_token;
    return { token };
  }
  async function call(method, p, body) {
    const l = await login();
    if (l.error) return { error: l };
    try {
      const r = await fetch(base + p, { method, headers: { 'x-vault-token': l.token, ...ns, ...(body ? { 'content-type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined, signal: timeout() });
      let j = null; try { j = await r.json(); } catch { /* no body */ }
      return { status: r.status, body: j };
    } catch { return { error: { error: 'unreachable' } }; }
  }
  const fail = r => (r.error ? { ok: false, ...r.error } : { ok: false, error: r.status === 403 ? 'denied' : 'answer', status: r.status });
  return {
    async has(names) {
      const out = {};
      for (const n of names) { const r = await call('GET', `${v.mount}/data/${sub(n)}`); out[n] = !r.error && r.status === 200 && !!(r.body && r.body.data && r.body.data.data && r.body.data.data.value); }
      return out;
    },
    async get(name) { const r = await call('GET', `${v.mount}/data/${sub(name)}`); return !r.error && r.status === 200 ? String(((r.body.data || {}).data || {}).value || '') : ''; },
    async set(name, value) { const r = await call('POST', `${v.mount}/data/${sub(name)}`, { data: { value } }); return !r.error && r.status >= 200 && r.status < 300 ? { ok: true } : fail(r); },
    async remove(name) { const r = await call('DELETE', `${v.mount}/metadata/${sub(name)}`); return !r.error && (r.status === 204 || r.status === 404) ? { ok: true } : fail(r); },
    async check() {
      const probe = '.trinity-probe';
      const w = await call('POST', `${v.mount}/data/${sub(probe)}`, { data: { value: 'ok' } });
      if (w.error || w.status >= 300) return fail(w);
      await call('DELETE', `${v.mount}/metadata/${sub(probe)}`);
      return { ok: true, write: true };
    },
  };
}

/** Azure Key Vault: a Service Principal (client credentials); names become kebab-case (only [0-9a-zA-Z-] are allowed). */
function azureAdapter(root, v) {
  let token = '';
  const api = 'api-version=7.4';
  const nameOf = n => String(n).replace(/[^0-9A-Za-z-]/g, '-').slice(0, 127);
  async function login() {
    if (token) return { token };
    const a = access(root, v);
    if (a.error) return a;
    const host = (process.env.TRINITY_AZURE_LOGIN || 'https://login.microsoftonline.com').replace(/\/+$/, '');
    try {
      const r = await fetch(`${host}/${encodeURIComponent(v.tenant)}/oauth2/v2.0/token`, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({ grant_type: 'client_credentials', client_id: v.clientId, client_secret: a.clientSecret, scope: 'https://vault.azure.net/.default' }), signal: timeout() });
      if (r.status !== 200) return { error: 'denied', status: r.status };
      token = (await r.json()).access_token;
      return { token };
    } catch { return { error: 'unreachable' }; }
  }
  async function call(method, name, body) {
    const l = await login();
    if (l.error) return { error: l };
    try {
      const r = await fetch(`${v.url}/secrets/${nameOf(name)}?${api}`, { method, headers: { authorization: 'Bearer ' + l.token, ...(body ? { 'content-type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined, signal: timeout() });
      let j = null; try { j = await r.json(); } catch { /* none */ }
      return { status: r.status, body: j };
    } catch { return { error: { error: 'unreachable' } }; }
  }
  const fail = r => (r.error ? { ok: false, ...r.error } : { ok: false, error: r.status === 401 || r.status === 403 ? 'denied' : 'answer', status: r.status });
  return {
    async has(names) { const out = {}; for (const n of names) { const r = await call('GET', n); out[n] = !r.error && r.status === 200; } return out; },
    async get(name) { const r = await call('GET', name); return !r.error && r.status === 200 ? String(r.body.value || '') : ''; },
    async set(name, value) { const r = await call('PUT', name, { value }); return !r.error && r.status === 200 ? { ok: true } : fail(r); },
    async remove(name) { const r = await call('DELETE', name); return !r.error && (r.status === 200 || r.status === 404) ? { ok: true } : fail(r); },
    async check() { const w = await call('PUT', 'trinity-probe', { value: 'ok' }); if (w.error || w.status !== 200) return fail(w); await call('DELETE', 'trinity-probe'); return { ok: true, write: true }; },
  };
}

function adapter(root, v) {
  if (!v) return null;
  if (v.kind === 'env') return envAdapter(root);
  if (v.kind === 'internal') return internalAdapter(root);
  if (v.kind === 'openbao') return openbaoAdapter(root, v);
  if (v.kind === 'azure-kv') return azureAdapter(root, v);
  return null;
}
async function check(root, id) {
  const v = read(root, id);
  if (!v) return { ok: false, error: 'vault-missing' };
  return adapter(root, v).check();
}

module.exports = { ID, KINDS, SOON, BUILT_IN, clean, render, parse, list, read, save, remove, defaultOf, setDefault, adapter, check, dirOf, access };
