'use strict';

const F = require('./agent-run-files');

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const A = require('./agent-runs');

/**
 * Speicher (task T-AL6J, design entwicklung/design/agent-laeufe-internal.html, ok 2026-11-22): where the result of an
 * agent's run lies. Like the Runners (where it runs), a storage is made once and set up in full; every agent picks its
 * storages ("store: projekt, team"), apart from where it runs.
 *
 * A storage is a file <agentsDir>/storages/<id>.md (team, committed). Two are always there:
 *   projekt   kind project   the run's folder in this project and, if wanted, the branch with the commit (never pushed)
 *   team      kind internal  the run's page in the project on the internal (contract 1.52: reported runs, keepDays)
 * A file with their id changes their settings. Every kind is an adapter (KINDS): project · internal · assets (the
 * project's file store on the internal, A14) · folder (a folder on this machine, also a network drive) · s3 (cloud,
 * S3-compatible) · webdav (cloud, WebDAV / Nextcloud). SOON lists the kinds that come later.
 *
 * Access: only the NAMES of keys stand in the file (key-id, secret, token, password); the values are in the .env of the
 * machine that places the result (lib/env-file.js). Nothing secret goes into Brain or to the internal.
 *
 * Who places: the workbench of the project, after the run — here at once, for a run on a Runner after it fetched the
 * result from the internal (lib/agent-runner-remote.js). Without "team" the internal was only the way: its copy goes
 * (DELETE /agent-runs/{run}/files). A test run places nothing.
 *
 *   list(root) · read(root, id) · save(root, input) · remove(root, id)
 *   storesOf(root, def)       the storages of an agent (its "store:", or the old way)
 *   wantsBranch(root, def)    the branch with the commit stays
 *   place(root, ctx)          after a run: into every storage of the agent → [{ to, ok, where?, error? }]
 *   check(root, id)           reachable, writing works
 *   keyNames(st) · keysHere(root, st)    the names of its keys, which of them have a value here
 *   defaultOf(root) · setDefault(root, ids)   the storages of a new agent (config.json → agentRuns.defaultStore)
 *   sweep(root)               "Behalten" of folders: runs older than their days go
 */

const ID = /^[a-z0-9][a-z0-9-]{0,63}$/;
const KEY = /^[A-Za-z_][A-Za-z0-9_]{0,79}$/;
const WHAT = ['report', 'steps', 'artifacts', 'diff'];
const AUTHS = ['none', 'token', 'keypair', 'basic', 'oauth'];
const KINDS = {
  project: { fields: ['branch'], auths: ['none'], builtIn: 'projekt' },
  internal: { fields: [], auths: ['none'], builtIn: 'team' },
  assets: { fields: [], auths: ['none'] },
  folder: { fields: ['path'], auths: ['none'] },
  s3: { fields: ['url', 'bucket', 'folder', 'region'], auths: ['keypair'] },
  webdav: { fields: ['url', 'folder'], auths: ['basic', 'token', 'none'] },
};
const SOON = ['sharepoint', 'gdrive', 'azure-blob', 'sftp', 'github'];
const BUILT_IN = {
  projekt: { id: 'projekt', name: '', kind: 'project', what: [...WHAT], keep: 0, branch: true },
  team: { id: 'team', name: '', kind: 'internal', what: [...WHAT], keep: 90 },
};

const line1 = s => String(s ?? '').replace(/\s+/g, ' ').trim();
const listOf = v => (Array.isArray(v) ? v : String(v || '').split(/[,;]/)).map(line1).filter(Boolean);
const slash = p => String(p).split(path.sep).join('/');
const dirOf = root => path.join(path.dirname(A.defsDir(root)), 'storages');
const fileOf = (root, id) => path.join(dirOf(root), id + '.md');

/** Only known fields with allowed values survive. */
function clean(input) {
  const i = input || {};
  const kind = KINDS[i.kind] ? i.kind : 'folder';
  const k = KINDS[kind];
  const what = listOf(i.what).filter(w => WHAT.includes(w));
  const auth = k.auths.includes(i.auth) ? i.auth : k.auths[0];
  const key = v => (KEY.test(line1(v)) ? line1(v) : '');
  const st = { id: String(i.id || ''), name: line1(i.name).slice(0, 80), kind, what: what.length ? [...new Set(what)] : [...WHAT],
    keep: Math.min(3650, Math.max(0, Math.round(+i.keep || 0))), auth, keys: {} };
  if (kind === 'project') st.branch = !/^(false|off|no|nein|0)$/i.test(String(i.branch ?? 'on'));
  if (kind === 'folder') st.path = line1(i.path).slice(0, 400);
  if (kind === 's3' || kind === 'webdav') {
    st.url = line1(i.url).replace(/\/+$/, '').slice(0, 300);
    st.folder = line1(i.folder).replace(/^\/+/, '').replace(/\\/g, '/').slice(0, 200);
  }
  if (kind === 's3') { st.bucket = line1(i.bucket).slice(0, 80); st.region = line1(i.region).slice(0, 40) || 'us-east-1'; }
  const ks = i.keys && typeof i.keys === 'object' ? i.keys : { id: i['key-id'], secret: i.secret, token: i.token, password: i.password };
  if (auth === 'keypair') st.keys = { id: key(ks.id), secret: key(ks.secret) };
  if (auth === 'token') st.keys = { token: key(ks.token) };
  if (auth === 'basic') { st.user = line1(i.user).slice(0, 120); st.keys = { password: key(ks.password) }; }
  return st;
}

function render(st) {
  const s = clean(st);
  const lines = ['---', `name: ${s.name}`, `kind: ${s.kind}`, `what: ${s.what.join(', ')}`, `keep: ${s.keep}`];
  if (s.kind === 'project') lines.push(`branch: ${s.branch ? 'on' : 'off'}`);
  if (s.kind === 'folder') lines.push(`path: ${s.path}`);
  if (s.url !== undefined) lines.push(`url: ${s.url}`, `folder: ${s.folder}`);
  if (s.kind === 's3') lines.push(`bucket: ${s.bucket}`, `region: ${s.region}`);
  lines.push(`auth: ${s.auth}`);
  if (s.user) lines.push(`user: ${s.user}`);
  if (s.keys.id) lines.push(`key-id: ${s.keys.id}`);
  if (s.keys.secret) lines.push(`secret: ${s.keys.secret}`);
  if (s.keys.token) lines.push(`token: ${s.keys.token}`);
  if (s.keys.password) lines.push(`password: ${s.keys.password}`);
  lines.push('---', '', 'A storage for the results of agent runs (Brain › Agents › Speicher). Only the names of keys stand here; the values are in the .env.', '');
  return lines.join('\n');
}
function parse(text, id) {
  const m = String(text || '').replace(/\r\n/g, '\n').match(/^---\n([\s\S]*?)\n---/);
  const meta = {};
  if (m) for (const l of m[1].split('\n')) { const kv = l.match(/^([\w-]+)\s*:\s*(.*)$/); if (kv) meta[kv[1]] = kv[2].trim(); }
  return clean({ ...meta, id });
}

function list(root) {
  const out = new Map(Object.entries(BUILT_IN).map(([id, s]) => [id, { ...clean(s), builtIn: true }]));
  let files = [];
  try { files = fs.readdirSync(dirOf(root)).filter(f => f.endsWith('.md') && ID.test(f.slice(0, -3))); } catch { /* none yet */ }
  for (const f of files.sort()) {
    const id = f.slice(0, -3);
    const st = parse(fs.readFileSync(path.join(dirOf(root), f), 'utf8'), id);
    // a built-in keeps its kind; its file only changes the settings
    if (BUILT_IN[id]) out.set(id, { ...clean({ ...st, kind: BUILT_IN[id].kind }), builtIn: true, file: slash(path.relative(root, path.join(dirOf(root), f))) });
    else out.set(id, { ...st, file: slash(path.relative(root, path.join(dirOf(root), f))) });
  }
  return [...out.values()];
}
const read = (root, id) => list(root).find(s => s.id === id) || null;

function save(root, input, { was = null } = {}) {
  const raw = input || {};
  const st = clean(BUILT_IN[raw.id] ? { ...raw, kind: BUILT_IN[raw.id].kind } : raw);
  if (!ID.test(st.id)) return { ok: false, error: 'id' };
  if (!KINDS[raw.kind] && !BUILT_IN[st.id]) return { ok: false, error: 'kind' };
  if (st.kind === 'folder' && !path.isAbsolute(st.path)) return { ok: false, error: 'path' };
  if ((st.kind === 's3' || st.kind === 'webdav') && !/^https?:\/\/[^\s/]+/i.test(st.url)) return { ok: false, error: 'url' };
  if (st.kind === 's3' && !/^[a-z0-9][a-z0-9.-]{2,62}$/.test(st.bucket)) return { ok: false, error: 'bucket' };
  if (st.auth === 'keypair' && (!st.keys.id || !st.keys.secret)) return { ok: false, error: 'keys' };
  if (st.auth === 'token' && !st.keys.token) return { ok: false, error: 'keys' };
  if (st.auth === 'basic' && (!st.user || !st.keys.password)) return { ok: false, error: 'keys' };
  if (was && was !== st.id && (BUILT_IN[was] || BUILT_IN[st.id])) return { ok: false, error: 'built-in' };
  const f = fileOf(root, st.id);
  if (was !== st.id && !BUILT_IN[st.id] && fs.existsSync(f)) return { ok: false, error: 'storage-exists' };
  fs.mkdirSync(path.dirname(f), { recursive: true });
  fs.writeFileSync(f, render(st));
  if (was && was !== st.id) {
    try { fs.unlinkSync(fileOf(root, was)); } catch { /* gone */ }
    // the agents that named the old id follow
    for (const d of A.list(root)) if ((d.store || []).includes(was)) A.save(root, { ...d, store: d.store.map(x => (x === was ? st.id : x)) }, { was: d.id });
  }
  return { ok: true, id: st.id, file: slash(path.relative(root, f)) };
}

function remove(root, id) {
  if (!ID.test(String(id || ''))) return { ok: false, error: 'id' };
  const users = A.list(root).filter(d => (d.store || []).includes(id)).map(d => d.id);
  if (users.length) return { ok: false, error: 'in-use', agents: users };
  // a built-in goes back to its defaults
  try { fs.unlinkSync(fileOf(root, id)); return { ok: true }; } catch { return BUILT_IN[id] ? { ok: true } : { ok: false, error: 'storage-missing' }; }
}

// ── which storages an agent has ──

function defaultOf(root) {
  const d = listOf(A.cfg(root).defaultStore);
  return d.length ? d : ['projekt', 'team'];
}
function setDefault(root, ids) {
  const want = listOf(ids).filter(id => ID.test(id));
  const known = new Set(list(root).map(s => s.id));
  if (!want.length || want.some(id => !known.has(id))) return { ok: false, error: 'store' };
  const f = require('./paths').paths(root).projectConfigFile;
  const c = A.readJson(f, {}) || {};
  c.agentRuns = { ...(c.agentRuns || {}), defaultStore: want };
  fs.mkdirSync(path.dirname(f), { recursive: true });
  fs.writeFileSync(f, JSON.stringify(c, null, 2) + '\n');
  return { ok: true, defaultStore: want };
}
/** An agent with "store:" has its storages; one written before the storages keeps what it did: the folder, on a runner also the internal. */
function storesOf(root, def) {
  if (def && Array.isArray(def.store) && def.store.length) return def.store;
  return def && def.runsOn && def.runsOn.where === 'runner' ? ['projekt', 'team'] : ['projekt'];
}
function wantsBranch(root, def) {
  if (!(def && Array.isArray(def.store) && def.store.length)) return !!(def && def.deliver && def.deliver.includes('branch'));
  const all = list(root);
  return def.store.some(id => { const s = all.find(x => x.id === id); return s && s.kind === 'project' && s.branch; });
}
/** How many days the internal keeps the files of this agent's runs: those of "team", or 0 when the internal is only the way. */
function keepOnInternal(root, def) {
  const ids = storesOf(root, def);
  const team = list(root).find(s => s.kind === 'internal' && ids.includes(s.id));
  return team ? { keep: true, days: team.keep } : { keep: false, days: 0 };
}

// ── what goes ──

function filesOf(dir, what) {
  const out = [];
  const add = name => { const abs = F.readPath(dir, name); if (fs.existsSync(abs) && fs.statSync(abs).isFile()) out.push({ rel: name, abs, name }); };
  add(F.names.run);
  if (what.includes('report')) { add(F.names.report); add(F.names.note); add(F.names.playbook); add(F.names.results); }
  if (what.includes('steps')) add(F.names.timeline);
  const walk = (d, pre) => { let es = []; try { es = fs.readdirSync(d, { withFileTypes: true }); } catch { return; }
    for (const e of es) { const rel = pre ? pre + '/' + e.name : e.name; if (e.isDirectory()) walk(path.join(d, e.name), rel); else out.push({ rel: 'artifacts/' + rel, abs: path.join(d, e.name), name: 'artifact.' + rel.split('/').join('__') }); } };
  const arts = [];
  const before = out.length;
  walk(path.join(dir, 'artifacts'), '');
  arts.push(...out.splice(before));
  for (const a of arts) {
    const isDiff = a.rel === 'artifacts/diff.patch';
    if ((isDiff && what.includes('diff')) || (!isDiff && what.includes('artifacts'))) out.push(a);
  }
  return out;
}

// ── access ──

function keyNames(st) { return Object.values(st.keys || {}).filter(Boolean); }
function keysHere(root, st) {
  const names = keyNames(st);
  const have = require('./env-file').values(root, names);
  return names.map(n => ({ name: n, here: !!have[n] }));
}
async function secrets(root, st) {
  const v = await require('./secrets').values(root, keyNames(st));
  const k = st.keys || {};
  const miss = keyNames(st).filter(n => !v[n]);
  if (miss.length) return { error: 'keys-missing', missing: miss };
  return { id: v[k.id], secret: v[k.secret], token: v[k.token], password: v[k.password] };
}

// ── the adapters ──

const sha = b => crypto.createHash('sha256').update(b).digest('hex');
const hmac = (k, s) => crypto.createHmac('sha256', k).update(s).digest();
/** One request to an S3-compatible store, signed (AWS Signature Version 4, path style). */
async function s3(st, sec, method, key, body) {
  const u = new URL(st.url);
  const objectPath = '/' + [st.bucket, ...String(key).split('/')].map(p => encodeURIComponent(p).replace(/[!'()*]/g, c => '%' + c.charCodeAt(0).toString(16).toUpperCase())).join('/');
  const now = new Date();
  const amzDate = now.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
  const day = amzDate.slice(0, 8);
  const payload = sha(body || '');
  const base = (u.pathname || '').replace(/\/+$/, '');
  const canonicalPath = base + objectPath;
  const headers = { host: u.host, 'x-amz-content-sha256': payload, 'x-amz-date': amzDate };
  const signed = Object.keys(headers).sort();
  const canonical = [method, canonicalPath, '', signed.map(h => `${h}:${headers[h]}\n`).join(''), signed.join(';'), payload].join('\n');
  const scope = `${day}/${st.region}/s3/aws4_request`;
  const toSign = ['AWS4-HMAC-SHA256', amzDate, scope, sha(canonical)].join('\n');
  const kSign = hmac(hmac(hmac(hmac('AWS4' + sec.secret, day), st.region), 's3'), 'aws4_request');
  const auth = `AWS4-HMAC-SHA256 Credential=${sec.id}/${scope}, SignedHeaders=${signed.join(';')}, Signature=${crypto.createHmac('sha256', kSign).update(toSign).digest('hex')}`;
  const r = await fetch(u.origin + canonicalPath, { method, headers: { ...headers, authorization: auth }, body: body || undefined, signal: AbortSignal.timeout(120000) });
  return r.status;
}
function davHeaders(st, sec) {
  if (st.auth === 'basic') return { authorization: 'Basic ' + Buffer.from(st.user + ':' + sec.password).toString('base64') };
  if (st.auth === 'token') return { authorization: 'Bearer ' + sec.token };
  return {};
}
async function dav(st, sec, method, rel, body) {
  const url = st.url + '/' + rel.split('/').filter(Boolean).map(encodeURIComponent).join('/') + (method === 'MKCOL' ? '/' : '');
  const r = await fetch(url, { method, headers: davHeaders(st, sec), body: body || undefined, signal: AbortSignal.timeout(120000) });
  return r.status;
}
async function davDirs(st, sec, rel) {
  const parts = rel.split('/').filter(Boolean);
  for (let i = 1; i <= parts.length; i++) {
    const s = await dav(st, sec, 'MKCOL', parts.slice(0, i).join('/'));
    if (![201, 405, 301, 200].includes(s)) return s;   // 405: it is there
  }
  return 201;
}
const ok2 = s => s >= 200 && s < 300;
const join = (...p) => p.filter(Boolean).join('/').replace(/\/{2,}/g, '/');

/** Into one storage. ctx: { dir, lauf, id, run, remoteId } */
async function putInto(root, st, ctx) {
  const where = join(ctx.id, ctx.run);
  const files = filesOf(ctx.dir, st.what);
  if (st.kind === 'project') return { ok: true, where: slash(path.relative(root, ctx.dir)) };
  if (st.kind === 'internal') {
    if (ctx.remoteId) return { ok: true, where: 'internal', remote: ctx.remoteId };   // a Runner's run is there already
    return reportRun(root, st, ctx, files);
  }
  if (st.kind === 'assets') {
    const c = require('./platform-files');
    const conn = (() => { const pe = require('./sharing').loadPersonalSettings(root); const p = require('./platform'); const id = p.projectId(p.local(root).repo); return pe.platformUrl && pe.platformKey && id ? { url: String(pe.platformUrl).replace(/\/+$/, ''), key: pe.platformKey, id } : null; })();
    if (!conn) return { ok: false, error: 'not-connected' };
    for (const f of files.filter(x => x.name !== 'run.json')) {
      const name = `${ctx.id}-${ctx.run}-${path.basename(f.rel)}`;
      let r;
      try { r = await fetch(`${conn.url}/api/v1/projects/${encodeURIComponent(conn.id)}/files?name=${encodeURIComponent(name)}`, { method: 'PUT', headers: { authorization: 'Bearer ' + conn.key, 'content-type': c.mimeOf(f.rel), 'x-trinity-workbench': '1' }, body: fs.readFileSync(f.abs), signal: AbortSignal.timeout(120000) }); } catch { return { ok: false, error: 'unreachable' }; }
      if (r.status !== 200 && r.status !== 201) return { ok: false, error: 'status-' + r.status };
    }
    return { ok: true, where: 'assets' };
  }
  if (st.kind === 'folder') {
    if (!path.isAbsolute(st.path)) return { ok: false, error: 'path' };
    const to = path.join(st.path, ctx.id, ctx.run);
    try {
      for (const f of files) { const t = path.join(to, f.rel); fs.mkdirSync(path.dirname(t), { recursive: true }); fs.copyFileSync(f.abs, t); }
    } catch (e) { return { ok: false, error: String(e.code || e.message || e).slice(0, 120) }; }
    return { ok: true, where: to };
  }
  const sec = await secrets(root, st);
  if (sec.error) return { ok: false, ...sec };
  try {
    if (st.kind === 's3') {
      for (const f of files) { const s = await s3(st, sec, 'PUT', join(st.folder, where, f.rel), fs.readFileSync(f.abs)); if (!ok2(s)) return { ok: false, error: 'status-' + s }; }
      return { ok: true, where: `${st.url}/${st.bucket}/${join(st.folder, where)}` };
    }
    if (st.kind === 'webdav') {
      const dirs = [...new Set(files.map(f => join(st.folder, where, path.posix.dirname(f.rel))))];
      for (const d of dirs) { const s = await davDirs(st, sec, d); if (!ok2(s) && s !== 405) return { ok: false, error: 'status-' + s }; }
      for (const f of files) { const s = await dav(st, sec, 'PUT', join(st.folder, where, f.rel), fs.readFileSync(f.abs)); if (!ok2(s)) return { ok: false, error: 'status-' + s }; }
      return { ok: true, where: `${st.url}/${join(st.folder, where)}` };
    }
  } catch { return { ok: false, error: 'unreachable' }; }
  return { ok: false, error: 'kind' };
}

/** "internal · Team" for a run here: the run reported (contract 1.52), then its files. */
async function reportRun(root, st, ctx, files) {
  const plat = require('./platform');
  const c = plat.connection(root);
  if (!c.url || !c.person) return { ok: false, error: 'not-connected' };
  const project = plat.projectId(plat.local(root).repo);
  if (!project) return { ok: false, error: 'not-connected' };
  const l = ctx.lauf;
  const status = ['done', 'incomplete', 'failed', 'stopped'].includes(l.status) ? l.status : l.status === 'loop' || l.status === 'time' ? 'stopped' : 'failed';
  const kind = ['manual', 'schedule', 'webhook', 'source', 'event', 'message'].includes(l.trigger) ? l.trigger : 'manual';
  const head = A.reportHead((() => { try { return fs.readFileSync(F.readPath(ctx.dir, F.names.report), 'utf8'); } catch { return ''; } })());
  const body = { agent: ctx.id, place: 'here', ranOn: require('node:os').hostname().toLowerCase().slice(0, 80), status, trigger: { kind },
    started: l.start, finished: l.end || new Date().toISOString(), summary: (head.title || head.line || l.reason || '').slice(0, 500),
    durationMs: Math.max(0, Math.round((l.minutes || 0) * 60000)), ...(typeof l.usd === 'number' ? { cost: l.usd } : {}), keepDays: st.keep,
    // 1.62: when the team hears of it (the agent's setting „Bescheid“)
    ...(['results', 'always', 'never'].includes((ctx.def || {}).notifyOn) ? { notifyOn: ctx.def.notifyOn } : {}) };
  const r = await plat.callAs(root, 'POST', `/projects/${encodeURIComponent(project)}/agent-runs/reported`, body);
  if (r.status !== 201) return { ok: false, error: !r.status ? 'unreachable' : (r.body && r.body.error) || 'server' };
  const id = r.body.run.id;
  const pe = require('./sharing').loadPersonalSettings(root);
  for (const f of files) {
    try {
      const res = await fetch(`${pe.platformUrl}/api/v1/agent-runs/${encodeURIComponent(id)}/files/${encodeURIComponent(f.name)}`, { method: 'PUT', headers: { ...plat.headers(pe.platformKey), 'content-type': 'application/octet-stream' }, body: fs.readFileSync(f.abs), signal: AbortSignal.timeout(120000) });
      if (res.status !== 200) return { ok: false, error: 'status-' + res.status, remote: id };
    } catch { return { ok: false, error: 'unreachable', remote: id }; }
  }
  return { ok: true, where: 'internal', remote: id };
}

/**
 * After a run: into every storage of the agent. A test places nothing. For a run on a Runner without "team" the
 * internal's copy goes once the workbench has it. → [{ to, ok, where?, error? }]
 */
async function place(root, ctx) {
  const { def, lauf } = ctx;
  if (!def || lauf.test) return [];
  const all = list(root);
  const out = [];
  for (const id of storesOf(root, def)) {
    const st = all.find(s => s.id === id);
    if (!st) { out.push({ to: id, ok: false, error: 'missing' }); continue; }
    let r;
    try { r = await putInto(root, st, ctx); } catch (e) { r = { ok: false, error: String(e.message || e).slice(0, 120) }; }
    out.push({ to: id, kind: st.kind, ...r });
  }
  if (ctx.remoteId && !keepOnInternal(root, def).keep) {
    const r = await require('./platform').callAs(root, 'DELETE', `/agent-runs/${encodeURIComponent(ctx.remoteId)}/files`);
    out.push({ to: 'internal-copy', ok: r.status === 200, ...(r.status === 200 ? { gone: true } : { error: 'status-' + r.status }) });
  }
  return out;
}

/** Reachable, and writing works (a small file, then it goes again). */
async function check(root, id) {
  const st = read(root, id);
  if (!st) return { ok: false, error: 'storage-missing' };
  if (st.kind === 'project') return { ok: true };
  if (st.kind === 'internal' || st.kind === 'assets') {
    const c = require('./platform').connection(root);
    return c.url && c.person ? { ok: true } : { ok: false, error: 'not-connected' };
  }
  if (st.kind === 'folder') {
    try { fs.mkdirSync(st.path, { recursive: true }); const f = path.join(st.path, '.trinity-probe'); fs.writeFileSync(f, 'ok'); fs.unlinkSync(f); return { ok: true, write: true }; } catch (e) { return { ok: false, error: 'path', detail: String(e.code || e.message || e).slice(0, 80) }; }
  }
  const sec = await secrets(root, st);
  if (sec.error) return { ok: false, ...sec };
  try {
    if (st.kind === 's3') {
      const k = join(st.folder, '.trinity-probe');
      const s = await s3(st, sec, 'PUT', k, Buffer.from('ok'));
      if (!ok2(s)) return { ok: false, error: s === 403 ? 'denied' : 'answer', status: s };
      await s3(st, sec, 'DELETE', k);
      return { ok: true, write: true };
    }
    if (st.kind === 'webdav') {
      if (st.folder) { const d = await davDirs(st, sec, st.folder); if (!ok2(d) && d !== 405) return { ok: false, error: d === 401 || d === 403 ? 'denied' : 'answer', status: d }; }
      const s = await dav(st, sec, 'PUT', join(st.folder, '.trinity-probe'), Buffer.from('ok'));
      if (!ok2(s)) return { ok: false, error: s === 401 || s === 403 ? 'denied' : 'answer', status: s };
      await dav(st, sec, 'DELETE', join(st.folder, '.trinity-probe'));
      return { ok: true, write: true };
    }
  } catch { return { ok: false, error: 'unreachable' }; }
  return { ok: false, error: 'kind' };
}

/** "Behalten" of folders: a run older than its days goes. (The internal keeps its days itself; a cloud by its own rules.) */
function sweep(root, now = Date.now()) {
  let n = 0;
  for (const st of list(root).filter(s => s.kind === 'folder' && s.keep && path.isAbsolute(s.path || ''))) {
    let agents = [];
    try { agents = fs.readdirSync(st.path, { withFileTypes: true }).filter(e => e.isDirectory() && A.ID.test(e.name)); } catch { continue; }
    for (const a of agents) {
      let runs = [];
      try { runs = fs.readdirSync(path.join(st.path, a.name), { withFileTypes: true }).filter(e => e.isDirectory() && A.RUN.test(e.name)); } catch { continue; }
      for (const r of runs) {
        const d = path.join(st.path, a.name, r.name);
        let t = 0; try { t = fs.statSync(d).mtimeMs; } catch { continue; }
        if (now - t > st.keep * 86400000) { try { fs.rmSync(d, { recursive: true, force: true }); n++; } catch { /* stays */ } }
      }
    }
  }
  return n;
}

module.exports = { ID, WHAT, AUTHS, KINDS, SOON, BUILT_IN, clean, render, parse, list, read, save, remove, defaultOf, setDefault, storesOf, wantsBranch,
  keepOnInternal, filesOf, keyNames, keysHere, place, check, sweep, dirOf, s3, putInto };
