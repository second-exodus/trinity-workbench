'use strict';

/**
 * platform.js — the internal platform as the workbench sees it (trinity-internal).
 *
 * Until a server is connected, the mock (platform-mock.js) answers in its place, after the
 * contract in plattform-vertrag/openapi.json: a few projects of a made-up company. The project one works in joins them as "this project",
 * built from what it already holds — the description (Memory › Projekt), the git remote,
 * the people in its history and what its Brain contains. That is exactly what the platform
 * will show of it later; nothing is sent anywhere.
 *
 * A project shows on the platform only with "platform": { "show": true } in its project
 * config (memory/project/config.json). The preview shows it either way and says which it is.
 */

const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { readProjectConfig: projectConfig } = require('./paths');

const mock = require('./platform-mock');

const KINDS = ['skills', 'rules', 'conventions', 'agents', 'hooks'];

// the contract version this workbench is built against (R4)
// A12: every call says which workbench asks (X-Trinity-Workbench); the platform keeps it per person and may set a minimum
const WORKBENCH = require('../../package.json').version;
// 1.36: what the AI does (trinity_internal/share/team, engine/lib/trinity-internal.js) runs inside asAgent; every call to
// the platform then says so (X-Trinity-Agent) and the server applies Trinity's rules (its lib/trinity-rules.js)
const { AsyncLocalStorage } = require('async_hooks');
const agent = new AsyncLocalStorage();
const asAgent = (name, fn) => agent.run(String(name || 'trinity').slice(0, 60), fn);
const headers = (key, extra = {}) => ({ 'x-trinity-workbench': WORKBENCH, ...(agent.getStore() ? { 'x-trinity-agent': agent.getStore() } : {}), ...(key ? { authorization: 'Bearer ' + key } : {}), ...extra });

const CONTRACT = JSON.parse(fs.readFileSync(path.join(__dirname, '..', '..', 'plattform-vertrag', 'openapi.json'), 'utf8')).info.version;

/**
 * Whether a server's contract fits this workbench: the same major version, and at least the
 * minor version the workbench uses (1.x only adds). 'ok', 'server-old' or 'other-major'.
 */
function compatible(serverContract, own = CONTRACT) {
  const v = x => String(x || '').split('.').map(n => parseInt(n, 10) || 0);
  const [sMaj, sMin] = v(serverContract);
  const [oMaj, oMin] = v(own);
  if (sMaj !== oMaj) return 'other-major';
  return sMin >= oMin ? 'ok' : 'server-old';
}

/** a < b for plain x.y.z versions (A12); anything else is never older */
function older(a, b) {
  const v = x => (/^\d+\.\d+\.\d+$/.test(String(x)) ? String(x).split('.').map(Number) : null);
  const x = v(a), y = v(b);
  if (!x || !y) return false;
  for (let k = 0; k < 3; k++) if (x[k] !== y[k]) return x[k] < y[k];
  return false;
}

function git(root, argv) {
  try { return execFileSync('git', argv, { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim(); } catch { return ''; }
}

/**
 * A remote as an address one can open in the browser: credentials off, ".git" off,
 * SSH forms (GitHub, GitLab, Azure DevOps) as https. Unknown forms stay as they are.
 */
function repoWeb(remote) {
  let u = String(remote || '').trim();
  if (!u) return '';
  u = u.replace(/^git@ssh\.dev\.azure\.com:v3\/([^/]+)\/([^/]+)\/(.+)$/, 'https://dev.azure.com/$1/$2/_git/$3');
  u = u.replace(/^[^@\s]+@vs-ssh\.visualstudio\.com:v3\/([^/]+)\/([^/]+)\/(.+)$/, 'https://dev.azure.com/$1/$2/_git/$3');
  u = u.replace(/^git@([^:]+):(.+)$/, 'https://$1/$2');
  u = u.replace(/^ssh:\/\/git@([^/:]+)(?::\d+)?\/(.+)$/, 'https://$1/$2');
  u = u.replace(/^(https?:\/\/)[^@/]+@/, '$1');
  return u.replace(/\.git$/, '').replace(/\/+$/, '');
}

/** Which host a repo address belongs to — only for the label next to the link. */
function hostOf(repo) {
  if (/dev\.azure\.com|visualstudio\.com/.test(repo)) return 'azure';
  if (/github\.com/.test(repo)) return 'github';
  if (/gitlab/.test(repo)) return 'gitlab';
  return repo ? 'git' : '';
}

/**
 * J: the git addresses in the project's history, only as hashes (the hash the setup uses, setup-detect emailHash):
 * the platform matches people who entered their git addresses by them. No address leaves the machine.
 */
function peopleHashes(root, max = 200) {
  const { emailHash } = require('./setup-detect');
  const out = git(root, ['log', '--no-merges', '--max-count=10000', '--format=%aN%x1f%aE', 'HEAD']);
  const seen = new Set();
  for (const l of out.split(/\r?\n/)) {
    const [name, mail] = l.split('\x1f');
    if (!mail || /\b(bot|pipeline|build|ci|service)\b/i.test(name || '')) continue;
    seen.add(emailHash(mail));
    if (seen.size >= max) break;
  }
  return [...seen].filter(Boolean);
}

/** People in the project's history, most commits first — names only, no addresses. */
function people(root, max = 8) {
  const out = git(root, ['shortlog', '-sn', '--no-merges', 'HEAD']);
  return out.split(/\r?\n/).map(l => l.replace(/^\s*\d+\s+/, '').trim()).filter(Boolean)
    .filter(n => !/\b(bot|pipeline|build|ci|service)\b/i.test(n)).slice(0, max);
}

// the names of what the project's Brain holds itself — not what Trinity ships with every
// project, not skills from an area; a kind that cannot be read counts as empty
function contents(root) {
  const names = (fn, keep) => { try { return fn().filter(keep).map(x => x.name || x.id).filter(Boolean); } catch { return []; } };
  const notShipped = x => x.origin !== 'trinity';
  return {
    skills: names(() => require('./skills').list(root), s => s.origin === 'own'),
    rules: names(() => require('./rules').list(root), notShipped),
    conventions: names(() => require('./conventions').list(root), notShipped),
    agents: names(() => require('./agent-roles').roles(root), a => a.origin === 'own'),
    hooks: names(() => require('./hooks').list(root), notShipped),
  };
}

/**
 * What the workbench reports about this project (ProjectReport in the contract), read from its
 * own Trinity files and git. openTasks comes from the caller (engine/ui.js counts them);
 * areas are topic paths like testing/e2e-tests.
 */
function report(root, { openTasks = 0, areas = [] } = {}) {
  const cfg = projectConfig(root) || {};
  let title = '';
  let sentence = '';
  let description = '';
  try {
    const d = require('./project-docs').list(root).find(x => x.id === 'description');
    if (d) {
      title = d.title || '';
      sentence = d.text || '';
      description = ((d.glance || []).slice(1).find(x => x.value) || {}).value || '';
    }
  } catch { /* no description yet */ }
  // the address as configured, not after url.<x>.insteadOf (a local mirror stays this machine's business)
  const repo = repoWeb(git(root, ['config', '--get', 'remote.origin.url']) || git(root, ['remote', 'get-url', 'origin']));
  return {
    name: cfg.projectName || title || path.basename(root),
    sentence,
    description,
    repo,
    branch: git(root, ['rev-parse', '--abbrev-ref', 'HEAD']),
    topics: areas.map(a => String(a).split(/[\\/]/).filter(Boolean).join('/')).filter(Boolean),
    people: people(root),
    peopleHashes: peopleHashes(root),
    contents: contents(root),
    state: { lastActivity: git(root, ['log', '-1', '--format=%cI']) || null, openTasks },
  };
}

/** What only the workbench counts for its report: the open tasks and the chosen areas (the UI and Trinity's MCP alike). */
function reportOpts(root) {
  let openTasks = 0, areas = [];
  try { openTasks = require('./flows').openTasks(root).length; } catch { /* no tasks yet */ }
  try { areas = require('./ledger').ledgerSelectedAreas(root); } catch { /* no areas */ }
  return { openTasks, areas };
}

/** A Personal Workbench: a workbench whose project is the person (memory/project/config.json "kind": "personal"). */
const isPersonal = cfg => !!cfg && cfg.kind === 'personal';

/** This project as the platform would show it, with what only the workbench knows: whether it shows. */
// 1.29: the overview picture lies in the project: <memory>/project/media/cover.<ext>. The file is the truth; reportLocal
// brings the platform in line with it.
const COVER_EXT = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.mp4': 'video/mp4', '.webm': 'video/webm' };
const COVER_MAX = 40 * 1024 * 1024;
const coverDir = root => path.join(require('./paths').paths(root).memoryDir, 'project', 'media');
function coverFile(root) {
  let names = [];
  try { names = fs.readdirSync(coverDir(root)); } catch { return null; }
  const n = names.find(x => /^cover\.[a-z0-9]+$/i.test(x) && COVER_EXT[path.extname(x).toLowerCase()]);
  if (!n) return null;
  const file = path.join(coverDir(root), n), size = fs.statSync(file).size;
  return size && size <= COVER_MAX ? { file, mime: COVER_EXT[path.extname(n).toLowerCase()], size, mtime: fs.statSync(file).mtimeMs } : null;
}
/** Set or remove this project's picture: { mime, data (base64) } or { remove: true }. Saved in the project, not committed. */
function coverSet(root, body = {}) {
  const dir = coverDir(root), old = coverFile(root);
  if (body.remove) { if (old) fs.rmSync(old.file, { force: true }); return { ok: true }; }
  const ext = Object.keys(COVER_EXT).find(e => COVER_EXT[e] === body.mime);
  const buf = ext && typeof body.data === 'string' ? Buffer.from(body.data, 'base64') : null;
  if (!buf || !buf.length) return { ok: false, error: 'type' };
  if (buf.length > COVER_MAX) return { ok: false, error: 'big' };
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
  if (old) fs.rmSync(old.file, { force: true });
  fs.writeFileSync(path.join(dir, 'cover' + ext), buf);
  return { ok: true };
}
/** The platform's picture follows the file: uploaded when it differs, removed when the file is gone. */
async function syncCover(root, id, onServer) {
  const pe = personal(root), f = coverFile(root);
  if (!pe.platformUrl) return;
  if (!f) { if (onServer) await callAs(root, 'DELETE', `/projects/${id}/cover`); return; }
  const buf = fs.readFileSync(f.file);
  if (onServer && onServer.hash === require('node:crypto').createHash('sha256').update(buf).digest('hex')) return;
  await fetch(`${pe.platformUrl}/api/v1/projects/${id}/cover`, { method: 'PUT', headers: headers(pe.platformKey, { 'content-type': f.mime }), body: buf, signal: AbortSignal.timeout(120000) }).catch(() => {});
}
/** The file of a project's picture, here: this project's own, the examples', or the server's fetched once by its hash. */
async function projectCover(root, id) {
  if (id === 'local') { const f = coverFile(root); return f ? { file: f.file, mime: f.mime } : { error: 'missing' }; }
  if (!/^[a-z0-9][a-z0-9-]*$/.test(String(id))) return { error: 'missing' };
  const { url } = connection(root);
  if (!url) { const r = mock.request('GET', `/projects/${id}/cover`); return r.file && fs.existsSync(r.file) ? { file: r.file, mime: r.media.mime } : { error: 'missing' }; }
  const p = await project(root, id);
  const c = p && p.cover;
  if (!c || !/^[0-9a-f]{64}$/.test(c.hash)) return { error: 'missing' };
  const dir = path.join(root, '.cache', 'platform', 'media'), abs = path.join(dir, c.hash + (MEDIA_EXT[c.mime] || ''));
  if (fs.existsSync(abs)) return { file: abs, mime: c.mime };
  const pe = personal(root);
  try {
    const r = await fetch(`${url}/api/v1/projects/${id}/cover`, { headers: headers(pe.platformKey), signal: AbortSignal.timeout(120000) });
    if (r.status !== 200) return { error: r.status === 401 ? 'sign-in' : r.status === 404 ? 'missing' : 'server' };
    const buf = Buffer.from(await r.arrayBuffer());
    if (require('node:crypto').createHash('sha256').update(buf).digest('hex') !== c.hash) return { error: 'server' };
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    const tmp = abs + '.' + process.pid + '.part';
    fs.writeFileSync(tmp, buf); fs.renameSync(tmp, abs);
    trimMedia(root, abs);
    return { file: abs, mime: c.mime };
  } catch { return { error: 'unreachable' }; }
}

/**
 * 1.48: the company at the top of the internal's start (components/PlatformCompany.js): name, cover and four numbers
 * read from the lists that exist (people, projects, shared items, who is online — null when presence is off or not
 * readable). Without a server the example company answers.
 */
async function company(root) {
  const { url } = connection(root);
  const get = p => (url ? callAs(root, 'GET', p) : Promise.resolve(mock.request('GET', p)));
  const [about, people, projectsR, itemsR, presenceR] = await Promise.all(['/about', '/people', '/projects', '/items', '/presence'].map(p => get(p).catch(() => ({ status: 0, body: null }))));
  if (!about || about.status !== 200 || !about.body) return { ok: false, error: url ? 'unreachable' : 'missing' };
  const n = (r, k) => (r && r.status === 200 && r.body && Array.isArray(r.body[k]) ? r.body[k].length : null);
  const a = about.body;
  return {
    ok: true, example: !url, name: a.name || '', company: a.company || '',
    ...(a.cover && /^[0-9a-f]{64}$/.test(a.cover.hash) ? { cover: { hash: a.cover.hash, mime: a.cover.mime, size: a.cover.size } } : {}),
    counts: { people: n(people, 'people'), projects: n(projectsR, 'projects'), items: n(itemsR, 'items'), online: n(presenceR, 'people') },
  };
}
/**
 * internal v2: what an empty feed shows until the first real post — three posts of the made-up example company
 * (plattform-vertrag/beispiele, the same as the preview), marked „Beispiel“ by the page. Nothing of it is on a server.
 */
function examples() {
  const items = mock.request('GET', '/items').body.items;
  const posts = mock.request('GET', '/news').body.news.filter(n => n.type === 'published' || n.type === 'accepted').slice(0, 3);
  return {
    ok: true,
    posts: posts.map(n => {
      const i = items.find(x => x.id === n.item) || {};
      return { id: n.id, person: n.personName || '', project: n.projectName || '', kind: i.kind || n.kind || '', name: i.name || n.name || '', description: i.description || '', topic: i.topic || n.topic || '' };
    }),
  };
}
/** The file of the company's cover, fetched once by its hash (like a project's). */
async function companyCover(root) {
  const { url } = connection(root);
  if (!url) return { error: 'missing' };
  const c = await company(root);
  if (!c.ok || !c.cover) return { error: 'missing' };
  const dir = path.join(root, '.cache', 'platform', 'media'), abs = path.join(dir, c.cover.hash + (MEDIA_EXT[c.cover.mime] || ''));
  if (fs.existsSync(abs)) return { file: abs, mime: c.cover.mime };
  try {
    const r = await fetch(`${url}/api/v1/cover`, { headers: headers(personal(root).platformKey), signal: AbortSignal.timeout(120000) });
    if (r.status !== 200) return { error: r.status === 401 ? 'sign-in' : r.status === 404 ? 'missing' : 'server' };
    const buf = Buffer.from(await r.arrayBuffer());
    if (require('node:crypto').createHash('sha256').update(buf).digest('hex') !== c.cover.hash) return { error: 'server' };
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    const tmp = abs + '.' + process.pid + '.part';
    fs.writeFileSync(tmp, buf); fs.renameSync(tmp, abs);
    trimMedia(root, abs);
    return { file: abs, mime: c.cover.mime };
  } catch { return { error: 'unreachable' }; }
}
/** Set or remove the company's cover (admin only on the server): { mime, data (base64) } or { remove: true }. */
async function companyCoverSet(root, body = {}) {
  const pe = personal(root);
  if (!pe.platformUrl) return { ok: false, error: 'not-connected' };
  if (body.remove) {
    const r = await callAs(root, 'DELETE', '/cover');
    return r.status === 204 ? { ok: true } : { ok: false, error: (r.body && r.body.error) || 'server' };
  }
  if (!Object.values(COVER_EXT).includes(body.mime) || typeof body.data !== 'string') return { ok: false, error: 'type' };
  const buf = Buffer.from(body.data, 'base64');
  if (!buf.length) return { ok: false, error: 'type' };
  if (buf.length > COVER_MAX) return { ok: false, error: 'big' };
  try {
    const r = await fetch(`${pe.platformUrl}/api/v1/cover`, { method: 'PUT', headers: headers(pe.platformKey, { 'content-type': body.mime }), body: buf, signal: AbortSignal.timeout(120000) });
    const b = await r.json().catch(() => ({}));
    return r.status === 200 ? { ok: true, cover: b.cover } : { ok: false, error: r.status === 413 ? 'big' : b.error || 'server' };
  } catch { return { ok: false, error: 'unreachable' }; }
}

function local(root, opts) {
  const cfg = projectConfig(root) || {};
  const { peopleHashes: _h, ...r } = report(root, opts);   // the hashes go only to the server
  // a Personal Workbench (kind "personal", T-PW3I) never shows on the platform, whatever platform.show says
  const personal = isPersonal(cfg);
  const pic = coverFile(root);
  return { ...r, id: 'local', local: true, personal, host: hostOf(r.repo), shown: !personal && !!(cfg.platform && cfg.platform.show), addedAt: null, ...(pic ? { cover: { hash: String(Math.round(pic.mtime)), mime: pic.mime, size: pic.size } } : {}) };
}

/**
 * What the background jobs need of local() (the board sync every half minute, the presence beat, the Werkraum at every
 * console output): the repo address, the name, whether it shows. local() builds the whole report for that (git log over
 * the history, every skill …), ~1.5 s in which the workbench answers nobody. The address is kept a minute.
 */
const repoSeen = new Map();
function localBrief(root) {
  const cfg = projectConfig(root) || {};
  let r = repoSeen.get(root);
  if (!r || Date.now() - r.at > 60000) {
    r = { at: Date.now(), repo: repoWeb(git(root, ['config', '--get', 'remote.origin.url']) || git(root, ['remote', 'get-url', 'origin'])) };
    repoSeen.set(root, r);
  }
  let name = cfg.projectName || '';
  if (!name) { try { name = ((require('./project-docs').list(root).find(x => x.id === 'description') || {}).title) || ''; } catch { /* no description yet */ } }
  return { repo: r.repo, name: name || path.basename(root), shown: !isPersonal(cfg) && !!(cfg.platform && cfg.platform.show) };
}

function withCounts(p) {
  const counts = Object.fromEntries(KINDS.map(k => [k, ((p.contents || {})[k] || []).length]));
  return { ...p, host: p.host || hostOf(p.repo), counts };
}

// ── the connection (Einstellungen › Connectoren) ──────────────────────────────
// The address is per person, in personal.json (never committed). Without one, the mock answers.

/** "plattform.firma.de", "https://…/", "https://…/api/v1" → "https://plattform.firma.de" (no trailing /api/v1). */
function normalizeUrl(input) {
  let u = String(input || '').trim();
  if (!u) return '';
  if (!/^https?:\/\//i.test(u)) u = 'https://' + u;
  try { u = new URL(u).href; } catch { return ''; }
  return u.replace(/\/+$/, '').replace(/\/api\/v1$/, '');
}

const personal = root => require('./sharing').loadPersonalSettings(root);

/** What the UI may know about the connection: the address and who one is there — never the key. */
function connection(root) {
  const p = personal(root);
  return { url: p.platformUrl || '', person: p.platformKey ? p.platformPerson : null };
}

/**
 * The connection with what the server says about itself (how one signs in), for trinity-internal › Verbindung.
 * 1.61: ways (every way an admin allows, in order; older servers: their one auth), domains (the company addresses for
 * the company account), title (the platform's own name) and, once signed in, the person's own mail address (GET /me).
 */
async function state(root) {
  const c = connection(root);
  if (!c.url) return { ...c, name: gitName(root) };
  const pe = personal(root);
  const [about, me] = await Promise.all([call(c.url, 'GET', '/about'), c.person && pe.platformKey ? call(c.url, 'GET', '/me', null, pe.platformKey) : null]);
  const b = about.body || {};
  const auth = b.auth || 'open';
  const ways = Array.isArray(b.ways) && b.ways.length ? b.ways.map(String) : [auth];
  const email = me && me.status === 200 && me.body && typeof me.body.email === 'string' ? me.body.email : '';
  return { ...c, ...(c.person && email ? { person: { ...c.person, email } } : {}), name: gitName(root), reachable: about.status === 200, auth, ways,
    domains: Array.isArray(b.domains) ? b.domains.map(String) : [], title: typeof b.name === 'string' ? b.name : '' };
}

// the name to suggest when joining: the one git knows for this person
function gitName(root) { return git(root, ['config', 'user.name']); }

// one call to the server; answers like the mock ({ status, body }), 0 when it cannot be reached
async function call(url, method, p, body, key) {
  try {
    const r = await fetch(url + '/api/v1' + p, {
      method,
      headers: headers(key, body ? { 'content-type': 'application/json' } : {}),
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(8000),
    });
    const text = await r.text();
    let parsed = null;
    try { parsed = text ? JSON.parse(text) : null; } catch { parsed = null; }
    return { status: r.status, body: parsed, text };
  } catch { return { status: 0, body: null, text: '' }; }
}

// a call as the person who is signed in here
function callAs(root, method, p, body) {
  const pe = personal(root);
  return call(pe.platformUrl, method, p, body, pe.platformKey);
}

/**
 * Is there a platform at this address that fits? { ok, url, about?, fits?, error? }
 * error: invalid-url | unreachable | not-platform | other-major | server-old
 */
async function check(input) {
  let url = normalizeUrl(input);
  if (!url) return { ok: false, url: '', error: 'invalid-url' };
  let r = await call(url, 'GET', '/about');
  // typed without http(s)://: https first, then http (a server inside the company network may have no certificate)
  if (r.status === 0 && !/^https?:\/\//i.test(String(input).trim())) {
    const plain = url.replace(/^https:/, 'http:');
    const again = await call(plain, 'GET', '/about');
    if (again.status !== 0) { url = plain; r = again; }
  }
  if (r.status === 0) return { ok: false, url, error: 'unreachable' };
  const about = r.body;
  if (r.status !== 200 || !about || typeof about.contract !== 'string') return { ok: false, url, error: 'not-platform' };
  const fits = compatible(about.contract);
  return fits === 'ok' ? { ok: true, url, about, fits } : { ok: false, url, about, fits, error: fits };
}

/**
 * Connect: only an address that answers and fits is kept. An empty address disconnects.
 * Another address than before drops the key: a key belongs to one server.
 */
async function connect(root, input) {
  const sharing = require('./sharing');
  const forget = { platformKey: '', platformPerson: null };
  if (!String(input || '').trim()) { sharing.storePersonalSettings(root, { platformUrl: '', ...forget }); return { ok: true, url: '' }; }
  const r = await check(input);
  if (r.ok) sharing.storePersonalSettings(root, { platformUrl: r.url, ...(r.url !== personal(root).platformUrl ? forget : {}) });
  return r;
}

// what the UI has a text for; any other answer counts as a server error
const JOIN_ERRORS = ['code-invalid', 'invalid', 'not-invite'];

/** Join with a code (auth invite): the key the server gives stays in personal.json, on this machine. */
async function join(root, code, name) {
  const { platformUrl: url } = personal(root);
  if (!url) return { ok: false, error: 'no-server' };
  const r = await call(url, 'POST', '/join', { code: String(code || ''), name: String(name || '').trim() });
  if (r.status === 201 && r.body && r.body.key) {
    require('./sharing').storePersonalSettings(root, { platformKey: r.body.key, platformPerson: r.body.person });
    return { ok: true, person: r.body.person };
  }
  const said = r.body && r.body.error;
  return { ok: false, error: !r.status ? 'unreachable' : JOIN_ERRORS.includes(said) ? said : 'server' };
}

/** Sign out here: the key is dropped from this machine (the server keeps the person). */
/**
 * Sign-in with the company account (auth oidc, contract 1.14): begin gives the provider's address to open in the
 * browser and a ticket; take picks the personal key up once the person has signed in there (202 while waiting).
 */
async function oidcBegin(root) {
  const { platformUrl: url } = personal(root);
  if (!url) return { ok: false, error: 'no-server' };
  const r = await call(url, 'POST', '/auth/oidc/begin');
  // 1.35: code = what the server's page in the browser shows too and asks about before the key is handed out
  return r.status === 201 && r.body ? { ok: true, ticket: r.body.ticket, url: r.body.url, ...(typeof r.body.code === 'string' ? { code: r.body.code } : {}) } : { ok: false, error: !r.status ? 'unreachable' : 'provider' };
}
async function oidcTake(root, ticket) {
  const { platformUrl: url } = personal(root);
  if (!url) return { ok: false, error: 'no-server' };
  const r = await call(url, 'POST', '/auth/oidc/ticket', { ticket: String(ticket || '') });
  if (r.status === 202) return { ok: false, waiting: true };
  if (r.status === 200 && r.body && r.body.key) {
    require('./sharing').storePersonalSettings(root, { platformKey: r.body.key, platformPerson: r.body.person });
    return { ok: true, person: r.body.person };
  }
  return { ok: false, error: !r.status ? 'unreachable' : r.status === 404 ? 'expired' : 'denied' };
}

// 1.63: signing in with a link by mail (way mail): the server sends a link to an invited address; the answer is the
// same for every address. The ticket waits for the yes on the page behind the link (with the code), then the key.
async function mailBegin(root, email, lang) {
  const { platformUrl: url } = personal(root);
  if (!url) return { ok: false, error: 'no-server' };
  const r = await call(url, 'POST', '/auth/mail/begin', { email: String(email || '').trim(), ...(lang ? { lang: String(lang) } : {}) });
  if (r.status === 201 && r.body) return { ok: true, ticket: r.body.ticket, code: r.body.code };
  return { ok: false, error: !r.status ? 'unreachable' : r.status === 429 ? 'too-many' : r.status === 400 && r.body && r.body.error === 'invalid' ? 'invalid' : r.status === 400 ? 'not-mail' : 'server' };
}
async function mailTake(root, ticket) {
  const { platformUrl: url } = personal(root);
  if (!url) return { ok: false, error: 'no-server' };
  const r = await call(url, 'POST', '/auth/mail/ticket', { ticket: String(ticket || '') });
  if (r.status === 202) return { ok: false, waiting: true };
  if (r.status === 200 && r.body && r.body.key) {
    require('./sharing').storePersonalSettings(root, { platformKey: r.body.key, platformPerson: r.body.person });
    return { ok: true, person: r.body.person };
  }
  return { ok: false, error: !r.status ? 'unreachable' : r.status === 404 ? 'expired' : 'denied' };
}
// 1.63: inviting by mail (admins): the list, a new invitation, taking one back
async function mailInvites(root) {
  const r = await callAs(root, 'GET', '/mail-invites');
  return r.status === 200 && r.body ? { ok: true, invites: r.body.invites || [] } : { ok: false, error: r.status === 403 ? 'not-admin' : failed(r) };
}
async function mailInvite(root, body) {
  const r = await callAs(root, 'POST', '/mail-invites', { email: String((body && body.email) || '').trim(), name: String((body && body.name) || '').trim(), ...(body && body.lang ? { lang: String(body.lang) } : {}) });
  if (r.status === 201 && r.body) return { ok: true, invite: r.body };
  return { ok: false, error: (r.body && r.body.error) || (r.status === 403 ? 'not-admin' : failed(r)), ...(r.body && r.body.answer ? { answer: r.body.answer } : {}) };
}
async function mailInviteRemove(root, email) {
  const r = await callAs(root, 'DELETE', '/mail-invites/' + encodeURIComponent(String(email || '')));
  return r.status === 204 ? { ok: true } : { ok: false, error: r.status === 404 ? 'missing' : r.status === 403 ? 'not-admin' : failed(r) };
}

// the backups of the platform (admins): the list and one now
async function backups(root) {
  const r = await callAs(root, 'GET', '/backups');
  return r.status === 200 && r.body ? { ok: true, ...r.body } : { ok: false, error: r.status === 403 ? 'not-admin' : failed(r) };
}
async function runBackup(root) {
  const r = await callAs(root, 'POST', '/backups');
  return r.status === 201 && r.body ? { ok: true, backup: r.body } : { ok: false, error: r.status === 403 ? 'not-admin' : (r.body && r.body.error) || failed(r) };
}

/** Forget the key here (the server still knows it: signOut ends it there too). */
function leave(root) {
  require('./sharing').storePersonalSettings(root, { platformKey: '', platformPerson: null });
  return { ok: true };
}

/**
 * 1.34: signing out. The server ends the key first (this device, or every key of the person with everywhere), then it
 * is forgotten here. Without the server (unreachable, or one before 1.34) it is still forgotten here and the answer
 * says so (server: 'kept'): the key then stays valid there until someone signs out everywhere.
 */
async function signOut(root, { everywhere = false } = {}) {
  const r = await callAs(root, 'DELETE', everywhere ? '/me/sessions' : '/me/sessions/current');
  leave(root);
  return { ok: true, server: r.status === 204 || r.status === 401 ? 'ended' : 'kept' };
}
/** 1.34: where I am signed in (newest first; current is this workbench). */
async function sessions(root) {
  const r = await callAs(root, 'GET', '/me/sessions');
  return r.status === 200 && r.body ? { ok: true, sessions: r.body.sessions || [] } : { ok: false, error: !r.status ? 'unreachable' : r.status === 401 ? 'sign-in' : r.status === 404 ? 'server-old' : 'server' };
}
/** 1.35: a one-time link that signs me in in the browser (five minutes): { ok, url, expiresAt }. */
async function browserLink(root) {
  const r = await callAs(root, 'POST', '/me/browser-link');
  const base = personal(root).platformUrl || '';
  if (r.status === 201 && r.body && typeof r.body.path === 'string' && r.body.path.startsWith('/')) return { ok: true, url: base + r.body.path, expiresAt: r.body.expiresAt };
  return { ok: false, error: !r.status ? 'unreachable' : r.status === 401 ? 'sign-in' : r.status === 404 ? 'server-old' : r.status === 400 ? 'open' : 'server' };
}
/** 1.34: end another of my sign-ins (a lost machine). */
async function endSession(root, id) {
  if (!/^[0-9a-f]{12}$/.test(String(id))) return { ok: false, error: 'missing' };
  const r = await callAs(root, 'DELETE', '/me/sessions/' + id);
  return r.status === 204 ? { ok: true } : { ok: false, error: r.status === 404 ? 'missing' : !r.status ? 'unreachable' : 'server' };
}

// 1.36: Trinity's rules (what the AI may do in trinity-internal): the company's per role (admins change it), a
// project's per project role (its operators change it), what applies to me now. "local" is this project
const trinityId = (root, id) => (!id || id === 'local' ? projectId(local(root).repo) : String(id));
const PID_T = /^[a-z0-9][a-z0-9-]*$/;
const rulesBody = b => ({ ...(typeof (b && b.pool) === 'string' ? { pool: b.pool } : {}), ...(b && b.roles && typeof b.roles === 'object' ? { roles: b.roles } : {}) });
const trinityRules = async root => adminAnswer(await callAs(root, 'GET', '/trinity/rules'));
const saveTrinityRules = async (root, body) => adminAnswer(await callAs(root, 'PUT', '/trinity/rules', rulesBody(body)));
async function projectTrinity(root, id) {
  const pid = trinityId(root, id);
  if (!PID_T.test(pid)) return { ok: false, error: 'missing' };
  return { id: pid, ...adminAnswer(await callAs(root, 'GET', '/projects/' + pid + '/trinity')) };
}
async function saveProjectTrinity(root, id, body) {
  const pid = trinityId(root, id);
  if (!PID_T.test(pid)) return { ok: false, error: 'missing' };
  return { id: pid, ...adminAnswer(await callAs(root, 'PUT', '/projects/' + pid + '/trinity', rulesBody(body))) };
}
async function myTrinity(root, project) {
  const pid = project ? trinityId(root, project) : '';
  if (pid && !PID_T.test(pid)) return { ok: false, error: 'missing' };
  return adminAnswer(await callAs(root, 'GET', '/me/trinity' + (pid ? '?project=' + encodeURIComponent(pid) : '')));
}

// 1.38: Trinity's chats in the internal, kept on the server per person (T2): scope "me" or a project ("local": this one)
const CHAT_ID = /^[a-z0-9-]{8,64}$/;
const scopeOf = (root, s) => (!s || s === 'me' ? 'me' : trinityId(root, s));
async function trinityChats(root, scope = '') {
  const sc = scope ? scopeOf(root, scope) : '';
  if (sc && sc !== 'me' && !PID_T.test(sc)) return { ok: false, error: 'missing' };
  return adminAnswer(await callAs(root, 'GET', '/me/trinity/chats' + (sc ? '?scope=' + encodeURIComponent(sc) : '')));
}
async function trinityChat(root, id) {
  if (!CHAT_ID.test(String(id))) return { ok: false, error: 'missing' };
  return adminAnswer(await callAs(root, 'GET', '/me/trinity/chats/' + id));
}
async function saveTrinityChat(root, chat = {}) {
  const id = String(chat.id || '');
  if (!CHAT_ID.test(id)) return { ok: false, error: 'invalid' };
  const body = { scope: scopeOf(root, chat.scope), messages: Array.isArray(chat.messages) ? chat.messages : [], ...(chat.title ? { title: String(chat.title) } : {}), ...(chat.model ? { model: String(chat.model) } : {}) };
  return adminAnswer(await callAs(root, 'PUT', '/me/trinity/chats/' + id, body));
}
async function removeTrinityChat(root, id) {
  if (!CHAT_ID.test(String(id))) return { ok: false, error: 'missing' };
  const r = await callAs(root, 'DELETE', '/me/trinity/chats/' + id);
  return r.status === 204 ? { ok: true } : adminAnswer(r);
}
/**
 * 1.39: Trinity's chat run on the server (T3): a question ({ text }, a new chat with { scope }), or yes/no to a tool
 * that waits ({ answer: { id, allow } }) → { ok, chat, pending? }. The model is the Team-Topf of Trinity's rules.
 */
async function runTrinityChat(root, id, body = {}) {
  if (!CHAT_ID.test(String(id))) return { ok: false, error: 'invalid' };
  // 1.65: context — what the open page tells her with this question (Server einrichten), for this question only
  const b = body.answer ? { answer: { id: String(body.answer.id || ''), allow: body.answer.allow === true } } : { text: String(body.text || ''), ...(body.scope ? { scope: scopeOf(root, body.scope) } : {}), ...(typeof body.context === 'string' && body.context ? { context: body.context.slice(0, 2000) } : {}) };
  return adminAnswer(await callAs(root, 'POST', '/me/trinity/chats/' + id + '/run', b));
}
/** F1: one answer (its place in the chat) into the project's chat, marked as Trinity's. */
async function postTrinityAnswer(root, id, message, channel = '') {
  if (!CHAT_ID.test(String(id)) || !Number.isInteger(message)) return { ok: false, error: 'invalid' };
  const r = await callAs(root, 'POST', '/me/trinity/chats/' + id + '/post', { message, ...(channel ? { channel: String(channel) } : {}) });
  return r.status === 201 ? { ok: true, message: r.body } : adminAnswer(r);
}

/** A code to invite someone (admins only). */
async function invite(root) {
  const r = await callAs(root, 'POST', '/invites', {});
  if (r.status === 201 && r.body) return { ok: true, ...r.body, ...(r.body.path ? { link: personal(root).platformUrl + r.body.path } : {}) };
  const said = r.body && r.body.error;
  return { ok: false, error: !r.status ? 'unreachable' : r.status === 401 ? 'sign-in' : said === 'not-admin' ? 'not-admin' : 'server' };
}

// 1.25: what an admin does about people, and the protocol. The answer as it is, with the reason when it was refused
const adminAnswer = r => (r.status >= 200 && r.status < 300 && r.body ? { ok: true, ...r.body } : { ok: false, error: !r.status ? 'unreachable' : r.status === 401 ? 'sign-in' : (r.body && r.body.error) || 'server' });
const invites = async root => adminAnswer(await callAs(root, 'GET', '/invites'));
const itemState = async (root, id, state, successor) => adminAnswer(await callAs(root, 'POST', '/items/' + id + '/state', { state, ...(successor ? { successor } : {}) }));
const privacy = async root => adminAnswer(await callAs(root, 'GET', '/privacy'));
const privacySave = async (root, body) => adminAnswer(await callAs(root, 'PUT', '/privacy', body || {}));
const profileDelete = async root => { const r = await callAs(root, 'DELETE', '/me/profile'); return r.status === 204 ? { ok: true } : adminAnswer(r); };
const raw_ = (root, p) => callAs(root, 'GET', p);
const usage = async root => adminAnswer(await callAs(root, 'GET', '/admin/usage'));
const adminPeople = async root => adminAnswer(await callAs(root, 'GET', '/admin/people'));
const adminBlock = async (root, id, blocked) => adminAnswer(await callAs(root, 'POST', '/admin/people/' + encodeURIComponent(id) + '/block', { blocked: blocked !== false }));
const adminAnonymize = async (root, id) => adminAnswer(await callAs(root, 'POST', '/admin/people/' + encodeURIComponent(id) + '/anonymize'));
const audit = async (root, before, limit, kind) => adminAnswer(await callAs(root, 'GET', '/admin/audit?' + new URLSearchParams({ before: String(before || ''), limit: String(limit || 100), ...(kind ? { kind: String(kind) } : {}) })));
const auditCsv = root => callAs(root, 'GET', '/admin/audit?format=csv');

/**
 * The organisation a repo belongs to, as an address prefix for allowedRepos: GitHub and GitLab
 * drop the repo (GitLab subgroups stay), Azure Repos keeps the organisation.
 */
function orgOf(repo) {
  const u = String(repo || '').replace(/\/+$/, '');
  const azure = /^(https?:\/\/dev\.azure\.com\/[^/]+)\//.exec(u);
  if (azure) return azure[1];
  const i = u.lastIndexOf('/');
  return i > u.indexOf('//') + 2 ? u.slice(0, i) : '';
}

// what an admin may answer for: a failed call becomes a short reason
const why = r => (!r.status ? 'unreachable' : r.status === 401 ? 'sign-in' : r.status === 403 ? 'not-admin' : r.status === 400 ? 'invalid' : 'server');

/** The platform's setup and its people, for the admin (Einstellungen › Connectoren › Plattform einrichten). */
async function settings(root) {
  const [s, people] = await Promise.all([callAs(root, 'GET', '/settings'), callAs(root, 'GET', '/people')]);
  if (s.status !== 200 || !s.body) return { ok: false, error: why(s) };
  const repo = local(root).repo;
  return { ok: true, settings: s.body, people: people.status === 200 && people.body ? people.body.people : [], suggest: orgOf(repo) };
}

/**
 * 1.64 Server einrichten (admins, design trinity-design/screens/anmeldung/server-einrichten.html): every step with its
 * state, whether this person closed the guided flow, secrets that only go in (mail password, repo key), the second
 * place of the backup. Nothing secret comes back, only where a secret is (env or file).
 */
async function serverSetup(root) {
  const r = await callAs(root, 'GET', '/admin/setup');
  return r.status === 200 && r.body ? { ok: true, steps: r.body.steps || [], seen: !!r.body.seen } : { ok: false, error: why(r) };
}
async function serverSetupSeen(root) {
  const r = await callAs(root, 'POST', '/admin/setup/seen', {});
  return r.status === 200 ? { ok: true } : { ok: false, error: why(r) };
}
async function serverSecret(root, name, value) {
  if (!['mail.password', 'repo.read'].includes(String(name))) return { ok: false, error: 'invalid' };
  const r = await callAs(root, 'PUT', '/admin/secrets/' + encodeURIComponent(name), { value: String(value || '') });
  return r.status === 200 && r.body ? { ok: true, source: r.body.source || '' } : { ok: false, error: why(r) };
}
async function backupCopy(root, dir) {
  const r = await callAs(root, 'PUT', '/admin/backup-copy', { dir: String(dir || '') });
  if (r.status === 200 && r.body) return { ok: true, dir: r.body.dir, sameDisk: !!r.body.sameDisk };
  return { ok: false, error: r.status === 400 && r.body && r.body.reason ? r.body.reason : why(r) };
}

async function saveSettings(root, body) {
  const r = await callAs(root, 'PUT', '/settings', {
    name: String((body && body.name) || ''),
    company: String((body && body.company) || ''),
    allowedRepos: Array.isArray(body && body.allowedRepos) ? body.allowedRepos.map(String) : [],
    ...(typeof (body && body.workbenchDownload) === 'string' ? { workbenchDownload: body.workbenchDownload } : {}),
    ...(Array.isArray(body && body.scanWords) ? { scanWords: body.scanWords.map(String) } : {}),
    // A7 (1.12): groups for "Zugang und Freigabe" and own names for the roles; left out, the server keeps them
    ...(Array.isArray(body && body.groups) ? { groups: body.groups.map(g => ({ id: String(g.id || ''), name: String(g.name || ''), members: Array.isArray(g.members) ? g.members.map(String) : [] })) } : {}),
    ...(body && body.roleNames && typeof body.roleNames === 'object' ? { roleNames: Object.fromEntries(Object.entries(body.roleNames).filter(([, v]) => typeof v === 'string' && v.trim()).map(([k, v]) => [k, v.trim()])) } : {}),
    // Reden B: the mail server (no password: that stays in the server's environment); left out, the server keeps it
    ...(body && body.mail && typeof body.mail === 'object' ? { mail: { host: String(body.mail.host || '').trim(), port: Number(body.mail.port) || 0, security: ['tls', 'starttls', 'none'].includes(body.mail.security) ? body.mail.security : 'starttls',
      user: String(body.mail.user || '').trim(), from: String(body.mail.from || '').trim() } } : {}),
    // 1.61: how one signs in (Plattform einrichten › Anmeldung); left out, the server keeps it
    ...(body && body.signIn && typeof body.signIn === 'object' ? { signIn: { ...(Array.isArray(body.signIn.ways) ? { ways: body.signIn.ways.map(String) } : {}), ...(Array.isArray(body.signIn.domains) ? { domains: body.signIn.domains.map(String) } : {}) } } : {}),
    // A11 (1.19): the limits of a Server-Workspace; left out, the server keeps them
    ...(body && body.workspaces && typeof body.workspaces === 'object' ? { workspaces: { cpus: Math.max(0.25, +body.workspaces.cpus || 2), memoryMb: Math.max(256, Math.round(+body.workspaces.memoryMb || 4096)), hours: Math.max(0.25, +body.workspaces.hours || 8), perPerson: Math.max(0, Math.round(+body.workspaces.perPerson || 0)) } } : {}),
  });
  return r.status === 200 && r.body ? { ok: true, settings: r.body } : { ok: false, error: why(r) };
}

// what the UI has a text for (pf.report.*); any other answer counts as a server error
const REPORT_ERRORS = ['repo-not-allowed', 'id-taken', 'invalid'];

/** The id this project gets on the platform: the last part of its repo address. */
function projectId(repo) {
  const last = String(repo || '').replace(/\/+$/, '').split('/').pop() || '';
  return last.toLowerCase().replace(/[^a-z0-9-]+/g, '-').replace(/^-+|-+$/g, '');
}

// K1: a project that shows reports itself whenever the platform is opened; the answer says how it went
// the report is the workbench's own doing, also when the AI opened the projects: it goes without X-Trinity-Agent
function reportLocal(root, opts, me) { return agent.exit(() => reportLocalNow(root, opts, me)); }
async function reportLocalNow(root, opts, me) {
  if (me.personal || isPersonal(projectConfig(root))) return { ok: false, error: 'personal' };
  if (!me.shown) return { ok: false, error: 'not-shown' };
  const id = projectId(me.repo);
  if (!id) return { ok: false, error: 'no-repo' };
  const r = await callAs(root, 'PUT', '/projects/' + id, report(root, opts));
  if (r.status === 200) { await syncCover(root, id, r.body && r.body.cover).catch(() => {}); return { ok: true, id }; }
  const said = r.body && r.body.error;
  return { ok: false, id, error: !r.status ? 'unreachable' : REPORT_ERRORS.includes(said) ? said : 'server' };
}

/** The Projekte page: this project first, then the platform's (newest first, as the server sends them). */
async function projects(root, opts) {
  const me = local(root, opts);
  const { url } = connection(root);
  if (!url) {
    const about = mock.request('GET', '/about').body;
    const body = mock.request('GET', '/projects').body;
    return { source: 'mock', about, contract: { own: CONTRACT, server: about.contract, fits: compatible(about.contract) }, projects: [me, ...body.projects].map(withCounts), locked: body.locked || [] };
  }
  // without the platform's list: only this project, and why
  const only = extra => ({ source: 'server', url, ...extra, ...(extra.contract ? { workbench } : {}), projects: [withCounts(me)] });
  const about = await call(url, 'GET', '/about');
  if (about.status !== 200 || !about.body) return only({ error: about.status ? 'not-platform' : 'unreachable' });
  const fits = compatible(about.body.contract);
  const contract = { own: CONTRACT, server: about.body.contract, fits };
  // A12: below the platform's minimum this workbench may read, not change (the server answers 426 workbench-old)
  const min = about.body.workbenchMin || '';
  const workbench = { version: WORKBENCH, min, old: !!min && older(WORKBENCH, min) };
  if (fits !== 'ok') return only({ about: about.body, contract, error: fits });
  me.report = await reportLocal(root, opts, me);
  const list = await callAs(root, 'GET', '/projects');
  if (list.status === 401) return only({ about: about.body, contract, error: 'sign-in' });
  if (list.status !== 200 || !list.body) return only({ about: about.body, contract, error: 'server' });
  // this project is on the server too once reported: show it once, as "this project"
  const rest = list.body.projects.filter(p => !(me.report.ok && p.id === me.report.id));
  const mine = list.body.projects.find(p => me.report.ok && p.id === me.report.id);
  // decided 2026-11-26: Internal shows this project as it is on Internal (its record, its repo), never the files of this
  // computer — those are the workbench's. `here` marks it as the project this workbench has open (editing its card and
  // sharing from it stay); `local` stays only for a project the server does not know yet (not reported).
  if (mine) {
    const here = { ...mine, here: true, report: me.report, shown: me.shown, personal: me.personal };
    return { source: 'server', workbench, url, about: about.body, contract, projects: [here, ...rest].map(withCounts), locked: list.body.locked || [] };
  }
  return { source: 'server', workbench, url, about: about.body, contract, projects: [me, ...rest].map(withCounts), locked: list.body.locked || [] };
}

async function project(root, id, opts) {
  if (id === 'local') return withCounts(local(root, opts));
  const { url } = connection(root);
  const r = url ? await callAs(root, 'GET', '/projects/' + encodeURIComponent(id)) : mock.request('GET', '/projects/' + encodeURIComponent(id));
  if (!(r.status === 200 && r.body)) return null;
  // F step 2: a project whose repo the internal reads shows what is in the repo, not what a workbench reported
  const fromRepo = url ? await require('./platform-repo').profile(root, id, r.body).catch(() => null) : null;
  return withCounts(fromRepo || { ...r.body, from: 'report' });
}

// ── K3 Finden ────────────────────────────────────────────────────────────────
//
// Entdecken: the catalogue of what was shared, its topic tree and one item with its versions. From
// the server when one is connected, else from the examples. The answer says where it came from and,
// when the server could not answer, why: { source, …, error? } (error: unreachable | sign-in | server).

// Reden A: popular (Beliebt) and disputed (Umstritten) from the votes on the server
const SORTS = ['taken', 'new', 'popular', 'disputed'];
// every kind and the id form as the contract names them (1.7: suites and every shareable puzzle)
const CONTRACT_DOC = JSON.parse(fs.readFileSync(path.join(__dirname, '..', '..', 'plattform-vertrag', 'openapi.json'), 'utf8'));
const ALL_KINDS = CONTRACT_DOC.components.schemas.Kind.enum;
const ITEM_ID = new RegExp(CONTRACT_DOC.components.schemas.ItemId.pattern);
function itemQuery({ q = '', kind = '', topic = '', sort = '', project = '', retired = '' } = {}) {
  const o = {};
  if (retired === '1') o.retired = '1';
  if (String(q).trim()) o.q = String(q).trim().slice(0, 200);
  if (ALL_KINDS.includes(kind)) o.kind = kind;
  if (/^[^/]+(\/[^/]+)*$/.test(String(topic))) o.topic = String(topic);
  if (SORTS.includes(sort)) o.sort = sort;
  if (/^[a-z0-9][a-z0-9-]*$/.test(String(project))) o.project = String(project);
  return o;
}
async function ask(root, p, query) {
  const { url } = connection(root);
  const qs = new URLSearchParams(query || {}).toString();
  if (!url) return { source: 'mock', ...mock.request('GET', p, { query }) };
  const r = await callAs(root, 'GET', p + (qs ? '?' + qs : ''));
  return { source: 'server', ...r };
}
const failed = r => (r.status === 0 ? 'unreachable' : r.status === 401 ? 'sign-in' : 'server');

async function items(root, input) {
  const r = await ask(root, '/items', itemQuery(input));
  return r.status === 200 && r.body ? { source: r.source, items: r.body.items } : { source: r.source, items: [], error: failed(r) };
}
async function item(root, id) {
  if (!ITEM_ID.test(String(id))) return { source: '', item: null, error: 'missing' };
  const r = await ask(root, '/items/' + id);
  if (r.status === 404) return { source: r.source, item: null, error: 'missing' };
  return r.status === 200 && r.body ? { source: r.source, item: r.body } : { source: r.source, item: null, error: failed(r) };
}
// 1.28: what a version holds, to read it before taking it over
const FILE_FAILED = r => (r.status === 404 ? 'missing' : r.status === 410 ? 'withdrawn' : failed(r));
const safeVersion = (id, version) => ITEM_ID.test(String(id)) && /^[1-9]\d*$/.test(String(version));
async function itemFiles(root, id, version) {
  if (!safeVersion(id, version)) return { files: [], error: 'missing' };
  const r = await ask(root, `/items/${id}/versions/${version}/files`);
  return r.status === 200 && r.body ? { source: r.source, files: r.body.files } : { source: r.source, files: [], error: FILE_FAILED(r) };
}
async function itemFile(root, id, version, file) {
  if (!safeVersion(id, version) || !file || /(^|\/)\.\.(\/|$)/.test(file)) return { error: 'missing' };
  const r = await ask(root, `/items/${id}/versions/${version}/files/${String(file).split('/').map(encodeURIComponent).join('/')}`);
  return r.status === 200 && r.body ? { source: r.source, file: r.body } : { source: r.source, error: FILE_FAILED(r) };
}

// ── A1 Bilder und Videos ─────────────────────────────────────────────────────
//
// A picture or video of a version, as a file here: the examples' own file, or the server's, fetched once with the
// key, checked against its SHA-256 and kept in .cache/platform/media/<hash>.<ext> (a version never changes, so the
// file never goes stale). The UI gets it from /api/platform/media, whole or by Range (lib ui.js sendFile).
// The folder has a ceiling (MEDIA_CACHE_MB, or platform.mediaCacheMb in the project config): after each download the
// files used longest ago go until it fits again (a file used is touched, at most once an hour); gone is only fetched again.
const MEDIA_EXT = { 'image/png': '.png', 'image/jpeg': '.jpg', 'image/gif': '.gif', 'image/webp': '.webp', 'image/svg+xml': '.svg', 'video/mp4': '.mp4', 'video/webm': '.webm' };
const fetching = new Map();
const MEDIA_CACHE_MB = 500;
function mediaCacheMb(root) {
  const n = Number(((projectConfig(root) || {}).platform || {}).mediaCacheMb);
  return Number.isFinite(n) && n > 0 ? n : MEDIA_CACHE_MB;
}
/** Keep .cache/platform/media under its ceiling: the files used longest ago go first. → { removed, bytes } */
function trimMedia(root, keep = '') {
  const dir = path.join(root, '.cache', 'platform', 'media');
  let files;
  try { files = fs.readdirSync(dir).filter(n => !n.endsWith('.part')).map(n => { const f = path.join(dir, n); const st = fs.statSync(f); return { f, size: st.size, used: st.mtimeMs }; }); }
  catch { return { removed: 0, bytes: 0 }; }
  const max = mediaCacheMb(root) * 1024 * 1024;
  let bytes = files.reduce((n, x) => n + x.size, 0), removed = 0;
  for (const x of files.sort((a, b) => a.used - b.used)) {
    if (bytes <= max) break;
    if (x.f === keep) continue;
    try { fs.rmSync(x.f, { force: true }); bytes -= x.size; removed++; } catch { /* in use: next time */ }
  }
  return { removed, bytes };
}
async function media(root, id, version, file) {
  if (!ITEM_ID.test(String(id)) || !/^[1-9]\d*$/.test(String(version)) || !file || /(^|\/)\.\.(\/|$)/.test(file)) return { error: 'missing' };
  const p = `/items/${id}/versions/${version}/media/${String(file).split('/').map(encodeURIComponent).join('/')}`;
  const { url } = connection(root);
  if (!url) {
    const r = mock.request('GET', `/items/${id}/versions/${version}/media/${file}`);
    return r.file && fs.existsSync(r.file) ? { file: r.file, mime: r.media.mime } : { error: 'missing' };
  }
  const got = await item(root, id);
  const v = got.item && (got.item.versions || []).find(x => x.version === Number(version));
  // the file itself or its small preview (1.19, thumb)
  const m = v && ((v.media || []).find(x => x.file === file) || (v.media || []).map(x => x.thumb).find(x => x && x.file === file));
  if (!m || !/^[0-9a-f]{64}$/.test(m.hash)) return { error: got.error && got.error !== 'missing' ? got.error : 'missing' };
  const dir = path.join(root, '.cache', 'platform', 'media');
  const abs = path.join(dir, m.hash + (MEDIA_EXT[m.mime] || ''));
  if (fs.existsSync(abs)) {
    // used now: the trimming keeps it longer
    try { const now = Date.now(); if (now - fs.statSync(abs).mtimeMs > 3600 * 1000) fs.utimesSync(abs, now / 1000, now / 1000); } catch { /* read-only: fine */ }
    return { file: abs, mime: m.mime };
  }
  // one download per file, however many parts of a video the browser asks for at once
  if (!fetching.has(abs)) {
    fetching.set(abs, (async () => {
      const pe = personal(root);
      try {
        const r = await fetch(url + '/api/v1' + p, { headers: headers(pe.platformKey), signal: AbortSignal.timeout(120000) });
        if (r.status !== 200) return r.status === 401 ? 'sign-in' : r.status === 404 ? 'missing' : 'server';
        const buf = Buffer.from(await r.arrayBuffer());
        if (require('node:crypto').createHash('sha256').update(buf).digest('hex') !== m.hash) return 'server';
        if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
        const tmp = abs + '.' + process.pid + '.part';
        fs.writeFileSync(tmp, buf);
        fs.renameSync(tmp, abs);
        trimMedia(root, abs);
        return '';
      } catch { return 'unreachable'; }
    })().finally(() => setTimeout(() => fetching.delete(abs), 1000)));
  }
  const error = await fetching.get(abs);
  return error ? { error } : { file: abs, mime: m.mime };
}

// 1.23: the small picture of a card: fetched once by its hash, like the media of a version
async function icon(root, id) {
  if (!ITEM_ID.test(String(id))) return { error: 'missing' };
  const { url } = connection(root);
  if (!url) { const r = mock.request('GET', `/items/${id}/icon`); return r.file && fs.existsSync(r.file) ? { file: r.file, mime: r.media.mime } : { error: 'missing' }; }
  const got = await item(root, id);
  const m = got.item && got.item.icon;
  if (!m || !/^[0-9a-f]{64}$/.test(m.hash)) return { error: got.error && got.error !== 'missing' ? got.error : 'missing' };
  const dir = path.join(root, '.cache', 'platform', 'media');
  const abs = path.join(dir, m.hash + (MEDIA_EXT[m.mime] || ''));
  if (fs.existsSync(abs)) return { file: abs, mime: m.mime };
  const pe = personal(root);
  try {
    const r = await fetch(url + '/api/v1/items/' + id + '/icon', { headers: headers(pe.platformKey), signal: AbortSignal.timeout(30000) });
    if (r.status !== 200) return { error: r.status === 401 ? 'sign-in' : r.status === 404 ? 'missing' : 'server' };
    const buf = Buffer.from(await r.arrayBuffer());
    if (require('node:crypto').createHash('sha256').update(buf).digest('hex') !== m.hash) return { error: 'server' };
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    const tmp = abs + '.' + process.pid + '.part';
    fs.writeFileSync(tmp, buf);
    fs.renameSync(tmp, abs);
    trimMedia(root, abs);
    return { file: abs, mime: m.mime };
  } catch { return { error: 'unreachable' }; }
}
function iconPut(root, id, mime, data) { return ask2(root, 'PUT', `/items/${id}/icon`, { mime, data }); }
function iconDelete(root, id) { return ask2(root, 'DELETE', `/items/${id}/icon`); }
// a change on the platform: at the server the person is signed in to, or at the mock
async function ask2(root, method, p, body) {
  const { url } = connection(root);
  return url ? callAs(root, method, p, body) : mock.request(method, p, { body });
}

async function topics(root) {
  const r = await ask(root, '/topics');
  return r.status === 200 && r.body ? { source: r.source, topics: r.body.topics } : { source: r.source, topics: [], error: failed(r) };
}

// ── A5 Team-Topf ─────────────────────────────────────────────────────────────
//
// The company's AI account through the platform's gateway instead of shared logins. "Use" points
// Claude Code in this project at the gateway: ANTHROPIC_BASE_URL and ANTHROPIC_AUTH_TOKEN (the
// personal key) in .claude/settings.local.json, which stays on this machine (git's local exclude
// when no .gitignore covers it). It holds until midnight or until switched back.

const CLAUDE_LOCAL = root => path.join(root, '.claude', 'settings.local.json');
const ENV_KEYS = ['ANTHROPIC_BASE_URL', 'ANTHROPIC_AUTH_TOKEN'];
const endOfToday = () => { const d = new Date(); d.setHours(23, 59, 59, 999); return d.toISOString(); };

function readLocal(root) { try { return JSON.parse(fs.readFileSync(CLAUDE_LOCAL(root), 'utf8')); } catch { return {}; } }
function writeLocal(root, data) {
  const f = CLAUDE_LOCAL(root);
  fs.mkdirSync(path.dirname(f), { recursive: true });
  fs.writeFileSync(f, JSON.stringify(data, null, 2) + '\n', { encoding: 'utf8', mode: 0o600 });
  // never into git: .gitignore or, if it does not cover it, this clone's own exclude list
  const rel = path.relative(root, f).split(path.sep).join('/');
  if (git(root, ['rev-parse', '--is-inside-work-tree']) !== 'true') return;
  try { execFileSync('git', ['check-ignore', '-q', '--', rel], { cwd: root, stdio: 'ignore' }); return; } catch { /* not ignored */ }
  const exclude = git(root, ['rev-parse', '--git-path', 'info/exclude']);
  if (!exclude) return;
  const file = path.resolve(root, exclude);
  const have = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '';
  const line = '/' + path.relative(git(root, ['rev-parse', '--show-toplevel']) || root, f).split(path.sep).join('/');
  if (!have.split(/\r?\n/).includes(line)) { fs.mkdirSync(path.join(file, '..'), { recursive: true }); fs.appendFileSync(file, (have && !have.endsWith('\n') ? '\n' : '') + line + '\n'); }
}

/** Which pool this project uses now, or null; a switch from an earlier day is taken back first. */
function poolInUse(root) {
  const t = personal(root).teamPool;
  if (!t || !t.pool) return null;
  if (t.until && t.until < new Date().toISOString()) { usePool(root, null); return null; }
  return t;
}

/** Point Claude Code at a pool (id) or back to the person's own access (null). */
function usePool(root, id) {
  const pe = personal(root);
  const local = readLocal(root);
  local.env = { ...(local.env || {}) };
  for (const k of ENV_KEYS) delete local.env[k];
  if (id) {
    if (!pe.platformUrl || !pe.platformKey) return { ok: false, error: 'sign-in' };
    if (!/^[a-z0-9][a-z0-9-]*$/.test(id)) return { ok: false, error: 'invalid' };
    local.env.ANTHROPIC_BASE_URL = pe.platformUrl + '/api/v1/ki/' + id;
    local.env.ANTHROPIC_AUTH_TOKEN = pe.platformKey;
  }
  if (!Object.keys(local.env).length) delete local.env;
  writeLocal(root, local);
  require('./sharing').storePersonalSettings(root, { teamPool: id ? { pool: id, until: endOfToday() } : null });
  return { ok: true, using: id ? { pool: id, until: endOfToday() } : null };
}

/** The pools the person sees, with their usage, and which one this project uses. */
async function pools(root) {
  const using = poolInUse(root);
  const r = await callAs(root, 'GET', '/pool');
  if (r.status !== 200 || !r.body) return { ok: false, error: why(r), using };
  return { ok: true, ...r.body, using };
}

async function poolSettings(root) {
  const [s, people] = await Promise.all([callAs(root, 'GET', '/pool/settings'), callAs(root, 'GET', '/people')]);
  if (s.status !== 200 || !s.body) return { ok: false, error: why(s) };
  return { ok: true, settings: s.body, people: people.status === 200 && people.body ? people.body.people : [] };
}

async function savePoolSettings(root, body) {
  const r = await callAs(root, 'PUT', '/pool/settings', body);
  return r.status === 200 && r.body ? { ok: true, settings: r.body } : { ok: false, error: r.status === 409 ? 'read-only' : why(r) };
}

/** A pool's key goes to the server's vault; it is never kept or shown here. */
async function setPoolKey(root, id, key) {
  const r = await callAs(root, 'PUT', '/pool/' + encodeURIComponent(id) + '/key', { key: String(key || '') });
  return r.status === 204 ? { ok: true } : { ok: false, error: r.status === 409 ? 'read-only' : why(r) };
}

// ── A6 Präsenz und Übergabe ──────────────────────────────────────────────────
//
// Presence is off until the person switches it on (personal.json presence). Then the workbench
// reports every half minute what runs here: agent names and task numbers from the run records
// on this machine (lib/history.js), never contents. Off sends a leave at once.

const ACTIVE_MS = 10 * 60 * 1000;   // a session with no line for this long counts as over

/** What runs in this project now: per active session its running agents (or the session itself). */
function running(root, now = Date.now()) {
  const verlauf = require('./history');
  const out = [];
  for (const s of verlauf.sessions(root)) {
    if (!s.to || now - Date.parse(s.to) > ACTIVE_MS) continue;
    const full = verlauf.session(root, s.id);
    if (full.agents.find(a => a.id === verlauf.DIRECTOR && a.done)) continue;
    const subs = full.agents.filter(a => a.id !== verlauf.DIRECTOR && !a.done);
    const task = full.task || undefined;
    if (subs.length) for (const a of subs) out.push({ name: a.name, ...(task ? { task } : {}), ...(a.from ? { since: a.from } : {}) });
    else out.push({ name: s.src || 'ki', ...(task ? { task } : {}), ...(s.from ? { since: s.from } : {}) });
  }
  return out.slice(0, 20);
}

/** One heartbeat, only when the person chose to show. */
async function presenceBeat(root) {
  const pe = personal(root);
  if (!pe.presence || !pe.platformUrl || !pe.platformKey) return { ok: false, skipped: true };
  // 1.14: the status the person set (da, beschäftigt, nicht stören), kept in personal.json
  const status = ['busy', 'dnd'].includes(pe.presenceStatus) ? pe.presenceStatus : 'here';
  const r = await callAs(root, 'PUT', '/presence', { project: localBrief(root).name || '', agents: running(root), status });
  return { ok: r.status === 204 };
}

async function setPresence(root, on) {
  require('./sharing').storePersonalSettings(root, { presence: !!on });
  if (on) return presenceBeat(root);
  const r = await callAs(root, 'DELETE', '/presence');
  return { ok: r.status === 204 || r.status === 0 };
}

/** The team list and whether this person shows. */
async function presence(root) {
  const r = await callAs(root, 'GET', '/presence');
  if (r.status !== 200 || !r.body) return { ok: false, error: why(r), on: !!personal(root).presence, status: personal(root).presenceStatus };
  return { ok: true, people: r.body.people, on: !!personal(root).presence, status: personal(root).presenceStatus, me: (personal(root).platformPerson || {}).id || '' };
}

async function handovers(root) {
  const r = await callAs(root, 'GET', '/handovers');
  if (r.status !== 200 || !r.body) return { ok: false, error: why(r) };
  // an accepted hand-over shows what is here of it: the branch, the task and its column (platform-handover.js)
  const incoming = (r.body.incoming || []).map(h => (h.state === 'accepted' ? { ...h, here: here(root, h) } : h));
  return { ok: true, ...r.body, incoming };
}

function here(root, h) {
  const name = h.branch ? require('./platform-handover').cleanBranch(root, h.branch) : '';
  const branch = !!name && git(root, ['rev-parse', '--verify', '-q', 'refs/heads/' + name]) !== '';
  let task = null;
  try { const x = require('./flows').lookupTaskById(root, h.task && h.task.id); task = { id: x.id, column: x.stepName || '' }; } catch { /* not here */ }
  return { branch, current: !!name && git(root, ['rev-parse', '--abbrev-ref', 'HEAD']) === name, task };
}

/** Pass a task on: title, project and repo come from here; the branch must be on the remote already. */
async function handOver(root, { to, task, branch, note } = {}) {
  let title = '';
  try { title = require('./flows').lookupTaskById(root, task).title; } catch { return { ok: false, error: 'task-missing' }; }
  const l = local(root);
  const r = await callAs(root, 'POST', '/handovers', {
    to: String(to || ''), task: { id: String(task).toUpperCase(), title }, project: l.name || '', repo: l.repo || '',
    branch: String(branch || '').trim(), note: String(note || '').trim(),
  });
  return r.status === 201 && r.body ? { ok: true, handover: r.body } : { ok: false, error: r.status === 404 ? 'person-missing' : why(r) };
}

/** Accepting also fetches the branch and puts the task here (platform-handover.js take); declining only answers. */
async function decideHandover(root, id, accept) {
  const r = await callAs(root, 'POST', '/handovers/' + encodeURIComponent(id) + '/decision', { accept: !!accept });
  if (r.status !== 200 || !r.body) return { ok: false, error: r.status === 409 ? 'decided' : why(r) };
  if (!accept) return { ok: true, handover: r.body };
  const steps = require('./platform-handover').take(root, r.body);
  return { ok: true, handover: { ...r.body, here: here(root, r.body) }, steps };
}

/** „Auf den Branch wechseln“ under „Angenommen“: the person's own click (platform-handover.js switchTo). */
function switchBranch(root, branch) { return require('./platform-handover').switchTo(root, branch); }

/** The branch checked out here, for the hand-over form ('' on the default branch or detached). */
function currentBranch(root) {
  const b = git(root, ['rev-parse', '--abbrev-ref', 'HEAD']);
  return b && b !== 'HEAD' && b !== 'main' && b !== 'master' ? b : '';
}

module.exports = { serverSetup, serverSetupSeen, serverSecret, backupCopy, asAgent, runTrinityChat, trinityChats, trinityChat, saveTrinityChat, removeTrinityChat, postTrinityAnswer, trinityRules, saveTrinityRules, projectTrinity, saveProjectTrinity, myTrinity, browserLink, signOut, sessions, endSession, coverSet, projectCover, company, companyCover, companyCoverSet, examples, usage, privacy, privacySave, profileDelete, rawGet: raw_, itemState, invites, adminPeople, adminBlock, adminAnonymize, audit, auditCsv, icon, iconPut, iconDelete, headers, WORKBENCH, older, trimMedia, reportOpts, oidcBegin, oidcTake, mailBegin, mailTake, mailInvites, mailInvite, mailInviteRemove, backups, runBackup, ask, callAs, items, item, itemFiles, itemFile, topics, media, itemQuery, running, presenceBeat, setPresence, presence, handovers, handOver, decideHandover, switchBranch, currentBranch, pools, poolSettings, savePoolSettings, setPoolKey, usePool, poolInUse, projects, project, report, local, localBrief, compatible, check, connect, connection, state, join, leave, invite, settings, saveSettings, orgOf, normalizeUrl, projectId, repoWeb, hostOf, KINDS, CONTRACT };
