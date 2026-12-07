'use strict';

/**
 * community — the workbench side of trinity-community (build plan steps S4a and S4b, task T-CM1V). The community is
 * its own server and its own contract (repo trinity-community, community-vertrag/); content stays in git repos, the
 * community keeps an index of shared versions (repo, path, tag, commit) and the social layer.
 *
 *   connection(root)              { url, signedIn, person } from personal.json (never committed)
 *   connect(root, url)            checks /about and keeps the address
 *   signInBegin(root, name)       a ticket for this workbench: { code, url } to open in the browser and confirm there
 *   signInTake(root)              once confirmed: the device key into personal.json → { ok, person } | { waiting }
 *   signOut(root)                 forgets the key here
 *   links(root)                   S4b: the git namespaces linked to the account (github.com/mara …): who may share what
 *   frame(root, origin)           S4b: may this workbench show the community in its frame, and a one-time ticket for
 *                                 signing in there (the device key never leaves the engine)
 *   state(root, { kind, name })   S4b: an own puzzle and the community: shared (newest version), prepared but not yet
 *                                 announced (pending), or nothing
 *   check(root, { kind, name })   S4b: everything the share dialog shows before „Vorbereiten“ (E2: the namespace is
 *                                 checked here, before a commit or a tag exists)
 *   prepare(root, { kind, name, description, tags, license })
 *                                 makes an own puzzle ready to share: trinity-share.json next to it, one commit with only
 *                                 that file, a local tag <name>-v<n>. Nothing is pushed: pushing is the person's step.
 *   announce(root, { kind, name, tag? })
 *                                 after the push: tells the community about the version (repo, path, tag, commit)
 *   items(root, query) / item(root, id)   reading the index
 *   takeCheck(root, id)           S4b: what taking would do: target folder, free / own folder there / older version
 *                                 (then the update dialog), the files of the version
 *   take(root, id, { replace })   fetches the version straight from the author's repo, checks its commit, puts the folder
 *                                 into this project and commits it; noted in <memory>/project/taken.json (source community)
 *   updateCheck(root, id)         S4b (E3): the update to version id: which files change, which were changed here since
 *                                 taking (those changes are replaced: the whole folder is swapped)
 *   updates(root)                 newer versions of what was taken from the community
 *   marks(root)                   S4b (E4): for the head, the overview and the Brain cards: updates, what was taken, what
 *                                 this person shared from this project
 *   listen(root, fn)              S8c: the number of new notes as it changes (one live connection to the community)
 *
 * Only puzzles that are a folder of their own can be shared this way (skills, rules, hooks, MCP servers, conventions,
 * modules, agent roles, task types, widgets): a shared version is a folder in a repo.
 */

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const sharing = require('./sharing');
const { paths } = require('./paths.js');

const SHARE_FILE = 'trinity-share.json';
const LICENSE = /^[A-Za-z0-9][A-Za-z0-9.+-]{0,63}( (OR|AND|WITH) [A-Za-z0-9][A-Za-z0-9.+-]{0,63})*$/;
const TAG = /^[a-z0-9][a-z0-9-]{0,39}$/;
const TIMEOUT = 20000;
// tests and an own setup on one machine: repos may be local paths (the community server needs hostOptions.allowLocal too)
const allowLocal = () => process.env.TRINITY_COMMUNITY_ALLOW_LOCAL === '1';

// where a kind lives in a project (the folder that holds one folder per puzzle)
const HOME = {
  skills: p => p.skillsDir, rules: p => p.rulesDir, conventions: p => p.conventionsDir, hooks: p => p.hooksDir,
  mcp: p => path.join(p.brainDir, 'mcp'), modules: p => p.modulesDir, 'agent-roles': p => path.join(p.templatesDir, 'agent-roles'),
  'task-types': p => path.join(p.templatesDir, 'task-types'), widgets: p => path.join(p.memoryDir, 'overview', 'blocks'),
  // a prompt is one file until it is shared; „Vorbereiten“ gives it a folder of its own (lib/prompts.js toFolder)
  prompts: p => path.join(p.brainDir, 'prompts'),
  // a Checklist (Aufgaben › Checklists): its folder with CHECKLIST.md; taken as its template (lib/checklists.js)
  checklists: p => path.join(p.projectDir, 'checklists'),
};
const KINDS = Object.keys(HOME);

const git = (cwd, args, opts = {}) => execFileSync('git', args, { cwd, stdio: ['ignore', 'pipe', 'pipe'], timeout: 60000, ...opts }).toString().trim();
const tryGit = (cwd, args) => { try { return git(cwd, args); } catch { return ''; } };
const slash = s => s.split(path.sep).join('/');
const vOf = tag => { const m = /-v(\d+)$/.exec(String(tag || '')); return m ? Number(m[1]) : 0; };
const short = c => String(c || '').slice(0, 7);

/**
 * The address: the person's own (Einstellungen › Verbindung › „Andere Adresse“, kept in personal.json) or the one
 * Trinity knows from the start — we host the community, so every workbench is connected without typing anything
 * (design entwicklung/design/community-leer-und-verbinden.html, 2). The default, the first that is set:
 *   TRINITY_COMMUNITY_URL (this machine; empty = none) · config.json › community.url (this project) · setup/community.json
 */
const cleanUrl = v => String(v || '').trim().replace(/\/+$/, '');
function defaultUrl(root) {
  if (process.env.TRINITY_COMMUNITY_URL !== undefined) return cleanUrl(process.env.TRINITY_COMMUNITY_URL);
  try { const c = JSON.parse(fs.readFileSync(paths(root).projectConfigFile, 'utf8')).community; if (c && typeof c.url === 'string') return cleanUrl(c.url); } catch { /* none */ }
  try { return cleanUrl(JSON.parse(fs.readFileSync(path.join(__dirname, '..', '..', 'setup', 'community.json'), 'utf8')).url); } catch { return ''; }
}
/**
 * personal.json with the address in effect (own or default). The key belongs to the address it was taken for
 * (communityKeyUrl): is another address in effect now (TRINITY_COMMUNITY_URL, config.json › community.url, a new
 * default), the key and the person count as none — the workbench is signed out there, not signed in with a key the
 * other community does not know. A key from before communityKeyUrl counts as it did.
 */
function personal(root) {
  const p = sharing.loadPersonalSettings(root), url = p.communityUrl || defaultUrl(root);
  const foreign = !!p.communityKey && !!p.communityKeyUrl && p.communityKeyUrl !== url;
  return { ...p, communityUrl: url, ...(foreign ? { communityKey: '', communityPerson: null } : {}) };
}

function connection(root) {
  const p = personal(root), def = defaultUrl(root), own = sharing.loadPersonalSettings(root).communityUrl;
  return { url: p.communityUrl, signedIn: !!p.communityKey, person: p.communityPerson || null, own: !!own && own !== def, fallback: def };
}

/** „Zurück zur Vorgabe“: the own address goes; signed in elsewhere, the key goes with it. */
function useDefault(root) {
  const prev = sharing.loadPersonalSettings(root);
  if (!prev.communityUrl) return { ok: true, url: defaultUrl(root) };
  const same = prev.communityUrl === defaultUrl(root);
  sharing.storePersonalSettings(root, { communityUrl: '', ...(same ? {} : { communityKey: '', communityPerson: null }) });
  if (!same) relisten();
  return { ok: true, url: defaultUrl(root) };
}

async function call(root, method, p, body, { key = true, raw = false, type } = {}) {
  const { communityUrl: url, communityKey } = personal(root);
  if (!url) return { status: 0, body: { error: 'not-connected' } };
  try {
    const r = await fetch(url.replace(/\/+$/, '') + '/api/v1' + p, {
      method,
      headers: { ...(body ? { 'content-type': type || 'application/json' } : {}), ...(key && communityKey ? { authorization: 'Bearer ' + communityKey } : {}) },
      body: type ? body : body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(TIMEOUT),
    });
    const text = await r.text();
    let data = raw && r.ok ? text : null;
    if (!raw || !r.ok) { try { data = text ? JSON.parse(text) : null; } catch { data = null; } }
    return { status: r.status, body: data };
  } catch { return { status: 0, body: { error: 'unreachable' } }; }
}
const fail = r => ({ ok: false, error: (r.body && r.body.error) || (r.status ? 'server' : 'unreachable'), ...(r.body && r.body.namespace ? { namespace: r.body.namespace } : {}) });

async function connect(root, url) {
  let u;
  try { u = new URL(String(url || '').trim()); } catch { return { ok: false, error: 'address' }; }
  if (!['https:', 'http:'].includes(u.protocol)) return { ok: false, error: 'address' };
  const clean = u.origin + u.pathname.replace(/\/+$/, '');
  let about;
  try {
    const r = await fetch(clean + '/api/v1/about', { signal: AbortSignal.timeout(TIMEOUT) });
    about = r.ok ? await r.json() : null;
  } catch { about = null; }
  if (!about || !about.contract) return { ok: false, error: 'unreachable' };
  const prev = personal(root);
  sharing.storePersonalSettings(root, { communityUrl: clean === defaultUrl(root) ? '' : clean, ...(prev.communityUrl && prev.communityUrl !== clean ? { communityKey: '', communityPerson: null } : {}) });
  if (prev.communityUrl !== clean) relisten();
  return { ok: true, url: clean, about };
}

// the ticket stays on this machine, next to the other things that are never committed
const ticketFile = root => path.join(root, '.cache', 'community', 'ticket.json');

async function signInBegin(root, name) {
  const r = await call(root, 'POST', '/auth/device/begin', { name: String(name || 'Workbench').slice(0, 60) }, { key: false });
  if (r.status !== 201) return fail(r);
  fs.mkdirSync(path.dirname(ticketFile(root)), { recursive: true });
  fs.writeFileSync(ticketFile(root), JSON.stringify({ ticket: r.body.ticket, at: new Date().toISOString(), minutes: r.body.minutes }), { mode: 0o600 });
  return { ok: true, code: r.body.code, url: r.body.url, minutes: r.body.minutes };
}

async function signInTake(root) {
  let t;
  try { t = JSON.parse(fs.readFileSync(ticketFile(root), 'utf8')); } catch { return { ok: false, error: 'no-ticket' }; }
  const r = await call(root, 'POST', '/auth/device/take', { ticket: t.ticket }, { key: false });
  if (r.status === 202) return { ok: false, waiting: true };
  fs.rmSync(ticketFile(root), { force: true });
  if (r.status !== 200) return fail(r);
  const person = { handle: r.body.me.handle, name: r.body.me.name, color: r.body.me.color };
  sharing.storePersonalSettings(root, { communityKey: r.body.key, communityKeyUrl: personal(root).communityUrl, communityPerson: person });
  relisten();   // S8c: the live number with the new key
  return { ok: true, person };
}

/** S4b: „Abbrechen“ while waiting for the code: the ticket here is forgotten (the server lets it run out). */
function signInCancel(root) {
  fs.rmSync(ticketFile(root), { force: true });
  return { ok: true };
}

function signOut(root) {
  sharing.storePersonalSettings(root, { communityKey: '', communityKeyUrl: '', communityPerson: null });
  fs.rmSync(ticketFile(root), { force: true });
  relisten();   // S8c: no key, no live number
  return { ok: true };
}

/** S4b (E2): the namespaces linked to the account, as the community knows them. */
async function links(root) {
  if (!connection(root).signedIn) return { ok: false, error: 'signed-out' };
  const r = await call(root, 'GET', '/me/links');
  if (r.status === 401) return { ok: false, error: 'signed-out' };
  return r.status === 200 ? { ok: true, links: r.body.links.map(l => ({ namespace: l.namespace, host: l.host, repo: l.repo, state: l.state })) } : fail(r);
}

/**
 * S4b (E1): the community in the workbench's frame. allowed: the community lets this origin frame its pages.
 * ticket: only when signed in; the page in the frame trades it for its own key (one minute, once).
 */
async function frame(root, origin) {
  const c = connection(root);
  if (!c.url) return { ok: false, error: 'not-connected' };
  const a = await call(root, 'GET', '/frame/allowed?origin=' + encodeURIComponent(String(origin || '')), null, { key: false });
  // a community before S4b has no such question: then the browser decides (its frame-ancestors)
  const allowed = a.status === 200 ? !!a.body.allowed : a.status === 404 ? null : false;
  if (a.status === 0) return { ok: false, error: 'unreachable', url: c.url };
  let ticket = '';
  if (c.signedIn && allowed !== false) {
    const t = await call(root, 'POST', '/auth/frame/ticket', {});
    if (t.status === 201) ticket = t.body.ticket;
  }
  return { ok: true, url: c.url, allowed, ticket, signedIn: c.signedIn, person: c.person };
}

/** git@host:owner/repo(.git) or https://… → https://host/owner/repo; '' when it is no public https form. */
function httpsOf(remote) {
  const s = String(remote || '').trim();
  let m = /^git@([^:]+):(.+?)(\.git)?$/.exec(s) || /^ssh:\/\/git@([^/:]+)(?::\d+)?\/(.+?)(\.git)?$/.exec(s);
  if (m) return `https://${m[1]}/${m[2]}`;
  m = /^https:\/\/(?:[^@/]+@)?([^/]+)\/(.+?)(\.git)?\/?$/.exec(s);
  return m ? `https://${m[1]}/${m[2]}` : '';
}
/** The repo as the community writes it (no .git, forward slashes). */
const repoKey = r => String(r || '').replace(/\\/g, '/').replace(/\/+$/, '').replace(/\.git$/, '');
/** host/owner of a repo address, as the community names a namespace (local paths: local/<owner>, tests). */
function namespaceOf(repo) {
  const r = repoKey(repo);
  const m = /^https:\/\/([^/]+)\/([^/]+)\//.exec(r);
  if (m) return `${m[1].toLowerCase()}/${m[2].toLowerCase()}`;
  const parts = r.split('/').filter(Boolean);
  return parts.length >= 2 ? 'local/' + parts[parts.length - 2] : '';
}

/** The own puzzle as a folder, with the repo it lives in: { abs, top, rel, remote } or { error }. */
function locate(root, kind, name) {
  if (!KINDS.includes(kind)) return { error: 'kind' };
  if (!/^[a-z0-9][a-z0-9-]{0,79}$/.test(String(name || ''))) return { error: 'name' };
  const abs = path.join(HOME[kind](paths(root)), name);
  // a prompt that is still one file: the folder it will get, and the file it is now
  const single = kind === 'prompts' && !fs.existsSync(abs) && fs.existsSync(abs + '.md') ? abs + '.md' : '';
  if (!single && (!fs.existsSync(abs) || !fs.statSync(abs).isDirectory())) return { error: 'missing' };
  const top = tryGit(single ? path.dirname(abs) : abs, ['rev-parse', '--show-toplevel']);
  if (!top) return { error: 'no-git', abs, single };
  const rel = slash(path.relative(top, abs));
  const origin = tryGit(top, ['remote', 'get-url', 'origin']);
  const remote = httpsOf(origin) || (allowLocal() && origin && fs.existsSync(origin) ? slash(path.resolve(origin)) : '');
  if (!remote) return { error: 'no-remote', abs, top, rel, single };
  return { abs, top, rel, remote, single };
}

const takenFile = root => path.join(paths(root).memoryDir, 'project', 'taken.json');
const readTaken = root => { try { return JSON.parse(fs.readFileSync(takenFile(root), 'utf8')); } catch { return { items: {} }; } };
/** Every folder this project took from somewhere (trinity-internal: parts, the community: target). */
function takenTargets(root) {
  const out = new Set();
  for (const x of Object.values(readTaken(root).items || {})) {
    if (x && x.target) out.add(slash(x.target));
    for (const t of Object.values((x && x.parts) || {})) if (typeof t === 'string') out.add(slash(t));
  }
  return out;
}
const communityTaken = root => Object.values(readTaken(root).items || {}).filter(x => x && x.source === 'community');

/** The page of a version in the community: /@handle/repo/name. */
function pageOf(url, it) {
  if (!url || !it) return '';
  return `${url.replace(/\/+$/, '')}/@${encodeURIComponent(it.by)}/${encodeURIComponent(repoKey(it.repo).split('/').pop())}/${encodeURIComponent(it.name)}`;
}

/** The versions of one folder of one repo the community knows, newest first ([] when it cannot be asked). */
async function knownVersions(root, remote, rel, name) {
  if (!connection(root).url) return [];
  const r = await call(root, 'GET', '/items?q=' + encodeURIComponent(name));
  if (r.status !== 200) return [];
  return r.body.items.filter(i => repoKey(i.repo) === repoKey(remote) && i.path === rel);
}

/** The first lines of the puzzle's own file: its description (frontmatter description:, else the first sentence). */
function descriptionOf(abs) {
  if (!fs.existsSync(abs)) { const text = fs.existsSync(abs + '.md') ? fs.readFileSync(abs + '.md', 'utf8') : ''; const d = /^description:\s*(.+)$/m.exec(text); return d ? d[1].trim().slice(0, 300) : ''; }
  const main = ['PROMPT.md', 'SKILL.md', 'RULES.md', 'CONVENTION.md', 'HOOK.md', 'MCP.md', 'MODULE.md', 'ROLE.md', 'TYPE.md', 'BLOCK.md', 'README.md'].map(f => path.join(abs, f)).find(f => fs.existsSync(f))
    || (fs.readdirSync(abs).filter(f => f.endsWith('.md')).map(f => path.join(abs, f))[0]);
  if (!main) return '';
  const text = fs.readFileSync(main, 'utf8').replace(/\r\n/g, '\n');
  const fm = /^---\n([\s\S]*?)\n---/.exec(text);
  const d = fm && /^description:\s*(.+)$/m.exec(fm[1]);
  if (d) return d[1].trim().replace(/^["']|["']$/g, '').slice(0, 300);
  const line = text.replace(/^---\n[\s\S]*?\n---\n?/, '').split('\n').map(x => x.trim()).find(x => x && !x.startsWith('#') && !x.startsWith('>') && !x.startsWith('|'));
  return (line || '').slice(0, 300);
}
const readShare = abs => { try { return JSON.parse(fs.readFileSync(path.join(abs, SHARE_FILE), 'utf8')) || {}; } catch { return {}; } };

/** S4b: where an own puzzle stands with the community (the button and the line „trinity-community“ at the puzzle). */
async function state(root, { kind, name } = {}) {
  const at = locate(root, kind, name);
  if (at.error === 'kind' || at.error === 'name' || at.error === 'missing') return { ok: false, error: at.error };
  const c = connection(root);
  const own = !takenTargets(root).has(slash(path.relative(root, at.abs)));
  const out = { ok: true, kind, name, own, connected: !!c.url, signedIn: c.signedIn, person: c.person, repo: at.remote || '', path: at.rel || '', shared: null, pending: null };
  if (!at.remote) return out;
  const local = tryGit(at.top, ['tag', '--list', `${name}-v*`, '--sort=-v:refname']).split('\n').filter(Boolean);
  const known = await knownVersions(root, at.remote, at.rel, name);
  if (known[0]) out.shared = { tag: known[0].tag, id: known[0].id, by: known[0].by, at: known[0].sharedAt, url: pageOf(c.url, known[0]) };
  const open = local.find(t => !known.some(k => k.tag === t) && vOf(t) > vOf(out.shared && out.shared.tag));
  if (open) {
    const branch = tryGit(at.top, ['rev-parse', '--abbrev-ref', 'HEAD']) || 'main';
    out.pending = { tag: open, commit: tryGit(at.top, ['rev-parse', `${open}^{commit}`]), push: `git push origin ${branch} ${open}` };
  }
  return out;
}

/** S4b: what the share dialog shows, checked before anything is written (E2). */
async function check(root, { kind, name } = {}) {
  const at = locate(root, kind, name);
  if (at.error === 'kind' || at.error === 'name' || at.error === 'missing') return { ok: false, error: at.error };
  const st = await state(root, { kind, name });
  const meta = readShare(at.abs);
  const n = at.top ? tryGit(at.top, ['tag', '--list', `${name}-v*`]).split('\n').filter(Boolean).map(vOf).reduce((a, b) => Math.max(a, b), 0) + 1 : 1;
  const nextTag = `${name}-v${n}`;
  const dirty = at.top ? tryGit(at.top, ['status', '--porcelain', '--', at.single ? at.rel + '.md' : at.rel]).split('\n').filter(l => l && !l.endsWith(`${at.rel}/${SHARE_FILE}`))
    .map(l => ({ file: l.slice(3).split('/').slice(at.rel.split('/').length).join('/') || l.slice(3), how: l.slice(0, 2).includes('?') ? 'new' : 'changed' })) : [];
  const namespace = at.remote ? namespaceOf(at.remote) : '';
  let linked = null, linkList = null;
  if (at.remote && st.signedIn) {
    const l = await links(root);
    if (l.ok) { linkList = l.links; linked = l.links.some(x => x.namespace === namespace && x.state === 'verified'); }
  }
  // tag suggestions: words of the name, tags the community uses that the name or description mention, then the most used
  const description = meta.description || descriptionOf(at.abs);
  const chosen = (Array.isArray(meta.tags) ? meta.tags : []).filter(x => TAG.test(x));
  const words = new Set(`${name} ${description}`.toLowerCase().split(/[^a-z0-9äöüß]+/).filter(w => w.length >= 3));
  let used = [];
  if (st.connected) { const r = await call(root, 'GET', '/tags'); if (r.status === 200) used = r.body.tags.map(x => x.tag); }
  const suggestions = [...new Set([...name.split('-').filter(w => w.length >= 3 && TAG.test(w)), ...used.filter(x => words.has(x)), ...used.slice(0, 5)])].filter(x => !chosen.includes(x)).slice(0, 6);
  return {
    ...st, ok: true, description, tags: chosen, license: meta.license || '', nextTag, namespace, links: linkList, suggestions,
    message: `trinity: ${name} für trinity-community (${nextTag})`,
    checks: { git: !!at.top, committed: !!at.top && !dirty.length, dirty, remote: !!at.remote, linked },
  };
}

async function prepare(root, { kind, name, description = '', tags = [], license } = {}) {
  const at = locate(root, kind, name);
  if (at.error) return { ok: false, error: at.error };
  if (!LICENSE.test(String(license || ''))) return { ok: false, error: 'license' };
  // only what is committed goes along: the folder must be clean (apart from the file written here)
  const dirty = tryGit(at.top, ['status', '--porcelain', '--', at.single ? at.rel + '.md' : at.rel]).split('\n').filter(l => l && !l.endsWith(`${at.rel}/${SHARE_FILE}`));
  if (dirty.length) return { ok: false, error: 'uncommitted', files: dirty.map(l => l.slice(3)) };
  // E2: no commit and no tag before it is clear that the community takes versions from this namespace
  if (!connection(root).signedIn) return { ok: false, error: 'signed-out' };
  const namespace = namespaceOf(at.remote);
  const l = await links(root);
  if (!l.ok) return l;
  if (!l.links.some(x => x.namespace === namespace && x.state === 'verified')) return { ok: false, error: 'not-linked', namespace };
  const meta = {
    kind, name, description: String(description).slice(0, 300),
    tags: [...new Set((Array.isArray(tags) ? tags : String(tags).split(/[\s,]+/)).map(x => String(x).toLowerCase().replace(/^#/, '')).filter(x => TAG.test(x)))].slice(0, 5),
    license: String(license),
  };
  const file = path.join(at.abs, SHARE_FILE);
  const before = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : null;
  const text = JSON.stringify(meta, null, 2) + '\n';
  const n = tryGit(at.top, ['tag', '--list', `${name}-v*`]).split('\n').filter(Boolean).map(vOf).reduce((a, b) => Math.max(a, b), 0) + 1;
  const tag = `${name}-v${n}`;
  // a prompt that is one file gets its folder now (a shared version is a folder): the move and its files for the AI
  // systems go into the same commit
  let moved = [];
  if (at.single) {
    const m = require('./prompts').toFolder(root, name);
    if (!m.ok) return { ok: false, error: 'missing' };
    moved = [...new Set([at.rel, at.rel + '.md', ...m.touched.map(f => slash(path.relative(at.top, f)))])].filter(r => r && !r.startsWith('..'));
  }
  if (before !== text || moved.length) {
    fs.writeFileSync(file, text);
    // only this one file in the commit, whatever else is staged
    const what = moved.length ? moved : [`${at.rel}/${SHARE_FILE}`];
    git(at.top, ['add', '-A', '--', ...what]);
    git(at.top, ['commit', '-q', '-m', require('./puzzle-rules').ownCommit(root, `trinity: ${name} für trinity-community (${tag})`), '--', ...what]);
  }
  git(at.top, ['tag', tag]);
  const commit = git(at.top, ['rev-parse', `${tag}^{commit}`]);
  const branch = tryGit(at.top, ['rev-parse', '--abbrev-ref', 'HEAD']) || 'main';
  return { ok: true, kind, name, tag, commit, repo: at.remote, path: at.rel, committed: before !== text || moved.length > 0, push: `git push origin ${branch} ${tag}` };
}

async function announce(root, { kind, name, tag } = {}) {
  const at = locate(root, kind, name);
  if (at.error) return { ok: false, error: at.error };
  const t = tag || tryGit(at.top, ['tag', '--list', `${name}-v*`, '--sort=-v:refname']).split('\n')[0];
  if (!t) return { ok: false, error: 'tag' };
  const commit = tryGit(at.top, ['rev-parse', `${t}^{commit}`]);
  const r = await call(root, 'POST', '/shares', { url: at.remote, path: at.rel, tag: t, commit });
  if (r.status === 400 && r.body && r.body.error === 'tag') return { ok: false, error: 'not-pushed', tag: t, push: `git push origin ${t}` };
  if (r.status !== 201 && r.status !== 200) return fail(r);
  return { ok: true, item: r.body, url: pageOf(connection(root).url, r.body) };
}

async function items(root, { q = '', kind = '', tag = '', by = '' } = {}) {
  const qs = new URLSearchParams(Object.entries({ q, kind, tag, by }).filter(([, v]) => v)).toString();
  const r = await call(root, 'GET', '/items' + (qs ? '?' + qs : ''));
  return r.status === 200 ? { ok: true, items: r.body.items } : fail(r);
}

async function item(root, id) {
  const r = await call(root, 'GET', '/items/' + encodeURIComponent(String(id)));
  return r.status === 200 ? { ok: true, item: r.body } : fail(r);
}

const nameOf = it => String(it.path || it.name).split('/').pop().replace(/[^a-z0-9-]/gi, '-').toLowerCase();
const targetOf = (root, it) => path.join(HOME[it.kind](paths(root)), nameOf(it));
const SCRIPT = /(^|\/)scripts\/|\.(js|mjs|cjs|ts|sh|ps1|py|cmd|bat|exe)$/i;

/** S4b: what taking this version would do, before anything is written. mode new | exists | update. */
async function takeCheck(root, id) {
  const got = await item(root, id);
  if (!got.ok) return got;
  const it = got.item;
  if (!HOME[it.kind]) return { ok: false, error: 'kind', item: it };
  const target = targetOf(root, it);
  const rel = slash(path.relative(root, target));
  const base = { item: it, target: rel, area: it.kind, message: `trinity: ${it.name} ${it.tag} aus trinity-community übernommen (@${it.by})`, url: pageOf(connection(root).url, it) };
  if (it.state === 'moved' || it.state === 'gone') return { ok: false, error: it.state, ...base };
  let mode = 'new', exists = null;
  if (fs.existsSync(target)) {   // something lies there already: ours from before, or the project's own
    const had = communityTaken(root).find(x => slash(x.target) === rel && repoKey(x.repo) === repoKey(it.repo) && x.path === it.path);
    if (had) { mode = had.tag === it.tag ? 'same' : 'update'; exists = { taken: true, tag: had.tag, commit: had.commit }; }
    else { mode = 'exists'; exists = { taken: takenTargets(root).has(rel), own: !takenTargets(root).has(rel) }; }
  }
  const f = await call(root, 'GET', `/items/${encodeURIComponent(it.id)}/files`);
  const files = f.status === 200 ? f.body.files.filter(x => x.type === 'file').map(x => x.path) : null;
  return { ok: true, ...base, mode, exists, files, scripts: files ? files.filter(x => SCRIPT.test(x)).length : 0 };
}

/** A temporary repo that fetches from someone else's: only tags, no hooks, no credentials, no prompt. */
function stranger() {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'trinity-cmt-'));
  const env = { ...process.env, GIT_TERMINAL_PROMPT: '0', GIT_ASKPASS: 'echo', GIT_ALLOW_PROTOCOL: allowLocal() ? 'https:file' : 'https' };
  const g = args => execFileSync('git', ['-c', 'credential.helper=', '-c', 'core.hooksPath=' + (process.platform === 'win32' ? 'NUL' : '/dev/null'), '-c', 'core.autocrlf=false', ...args], { cwd: tmp, env, stdio: ['ignore', 'pipe', 'pipe'], timeout: 120000, maxBuffer: 64 * 1024 * 1024 }).toString().trim();
  g(['init', '-q']);
  return { tmp, g, done: () => fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 3 }) };
}
const goneOr = e => (/not found|could not read|Authentication|does not appear|couldn't find remote ref/i.test(String(e.stderr || e.message)) ? 'gone' : 'unreachable');

async function take(root, id, { replace = false } = {}) {
  const got = await item(root, id);
  if (!got.ok) return got;
  const it = got.item;
  if (!HOME[it.kind]) return { ok: false, error: 'kind' };
  if (it.state === 'moved') return { ok: false, error: 'moved' };
  if (it.state === 'gone') return { ok: false, error: 'gone' };
  if (!/^https:\/\//.test(it.repo) && !allowLocal()) return { ok: false, error: 'address' };
  const target = targetOf(root, it);
  if (fs.existsSync(target) && !replace) return { ok: false, error: 'exists', target: slash(path.relative(root, target)) };
  // a prompt is called with /name: a name that a skill, a command or another prompt has cannot come in (lib/prompts.js)
  if (it.kind === 'prompts' && !fs.existsSync(target)) {
    const P = require('./prompts'), n = path.basename(target);
    const by = P.takenBy(root, n) || (P.has(root, n) ? 'prompt' : '');
    if (by) return { ok: false, error: 'prompt-name', by, name: n };
  }
  const s = stranger();
  try {
    s.g(['fetch', '-q', '--depth=1', it.repo, `refs/tags/${it.tag}`]);
    const commit = s.g(['rev-parse', 'FETCH_HEAD^{commit}']);
    if (commit !== it.commit) return { ok: false, error: 'moved' };
    s.g(['read-tree', 'FETCH_HEAD']);
    s.g(['checkout-index', '-a', '-f']);
    const src = path.join(s.tmp, ...String(it.path).split('/'));
    if (!fs.existsSync(src) || !fs.statSync(src).isDirectory()) return { ok: false, error: 'missing' };
    fs.rmSync(target, { recursive: true, force: true });
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.cpSync(src, target, { recursive: true });
    // a Checklist comes as its template: every point open, no task lines, no notes of the one who shared it
    if (it.kind === 'checklists') {
      const C = require('./checklists'), f = path.join(target, C.FILE);
      if (fs.existsSync(f)) fs.writeFileSync(f, C.template(fs.readFileSync(f, 'utf8')));
    }
    // the note of what was taken, next to what trinity-internal notes there; an older version in the same folder goes
    const rel = slash(path.relative(root, target));
    const t = readTaken(root);
    t.items = t.items || {};
    for (const [k, x] of Object.entries(t.items)) if (x && x.source === 'community' && slash(x.target || '') === rel) delete t.items[k];
    t.items['community:' + it.id] = { source: 'community', id: it.id, kind: it.kind, name: it.name, by: it.by, repo: it.repo, path: it.path, tag: it.tag, commit: it.commit, license: it.license, target: rel, at: new Date().toISOString() };
    fs.mkdirSync(path.dirname(takenFile(root)), { recursive: true });
    fs.writeFileSync(takenFile(root), JSON.stringify(t, null, 2) + '\n');
    let committed = '';
    if (tryGit(root, ['rev-parse', '--is-inside-work-tree']) === 'true') {
      const rels = [path.relative(root, target), path.relative(root, takenFile(root))];
      // a prompt gets its files for Claude and Copilot in the same commit
      if (it.kind === 'prompts') { try { const r = require('./prompts').sync(root); rels.push(...[...r.written, ...r.removed].map(f => path.relative(root, f))); } catch { /* the next sync writes them */ } }
      git(root, ['add', '-A', '--', ...rels]);
      try { git(root, ['commit', '-q', '-m', require('./puzzle-rules').ownCommit(root, `trinity: ${it.name} ${it.tag} aus trinity-community übernommen (@${it.by})`), '--', ...rels]); committed = git(root, ['rev-parse', 'HEAD']); } catch { /* nothing changed */ }
    }
    const files = [];
    (function walk(d, pre) { for (const e of fs.readdirSync(d, { withFileTypes: true })) { if (e.isDirectory()) walk(path.join(d, e.name), pre + e.name + '/'); else files.push(pre + e.name); } })(target, '');
    // S5 (E11): tell the community it was taken; one account counts once per puzzle. Only when signed in; never blocks.
    let counted = null;
    if (personal(root).communityKey) {
      const r = await call(root, 'POST', `/items/${encodeURIComponent(it.id)}/takes`, {});
      if (r.status === 200 && r.body) counted = { counted: !!r.body.counted, taken: r.body.taken };
    }
    return { ok: true, target: rel, commit: committed, files: files.length, kind: it.kind, name: nameOf(it), tag: it.tag, counted };
  } catch (e) {
    return { ok: false, error: goneOr(e) };
  } finally { s.done(); }
}

/**
 * S4b (E3): the update of a taken folder to version id. Both versions straight from the author's repo: which files
 * change (new, changed, gone, same), and which were changed here since taking. The update replaces the whole folder.
 */
async function updateCheck(root, id) {
  const got = await item(root, id);
  if (!got.ok) return got;
  const it = got.item;
  if (!HOME[it.kind]) return { ok: false, error: 'kind' };
  const rel = slash(path.relative(root, targetOf(root, it)));
  const had = communityTaken(root).find(x => repoKey(x.repo) === repoKey(it.repo) && x.path === it.path);
  const base = { item: it, target: rel, message: `trinity: ${it.name} ${it.tag} aus trinity-community übernommen (@${it.by})`, url: pageOf(connection(root).url, it) };
  if (!had) return { ok: false, error: 'not-taken', ...base };
  base.have = { tag: had.tag, commit: had.commit, short: short(had.commit) };
  base.latest = { tag: it.tag, commit: it.commit, short: short(it.commit) };
  if (it.state === 'moved' || it.state === 'gone') return { ok: false, error: it.state, ...base };
  const s = stranger();
  try {
    s.g(['fetch', '-q', '--depth=1', it.repo, `refs/tags/${it.tag}:refs/tags/neu`]);
    if (s.g(['rev-parse', 'neu^{commit}']) !== it.commit) return { ok: false, error: 'moved', ...base };
    let old = true;
    try { s.g(['fetch', '-q', '--depth=1', it.repo, `refs/tags/${had.tag}:refs/tags/alt`]); } catch { old = false; }
    const tree = ref => {
      const out = new Map();
      if (!ref) return out;
      const cut = it.path ? it.path.length + 1 : 0;
      for (const line of s.g(['ls-tree', '-r', ref, '--', it.path || '.']).split('\n').filter(Boolean)) {
        const m = /^\d+ blob ([0-9a-f]+)\t(.+)$/.exec(line);
        if (m) out.set(m[2].slice(cut), m[1]);
      }
      return out;
    };
    const A = tree(old ? 'alt' : ''), B = tree('neu');
    const norm = b => b.toString('utf8').replace(/\r\n/g, '\n');
    const blob = h => execFileSync('git', ['cat-file', 'blob', h], { cwd: s.tmp, stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 64 * 1024 * 1024 });
    // what was changed here: every file of the taken version against the folder now, and files added here
    const abs = path.join(root, ...rel.split('/'));
    const here = new Map();
    for (const [f, h] of A) {
      const p = path.join(abs, ...f.split('/'));
      if (!fs.existsSync(p)) here.set(f, 'removed');
      else if (norm(fs.readFileSync(p)) !== norm(blob(h))) here.set(f, 'changed');
    }
    if (fs.existsSync(abs)) {
      (function walk(d, pre) {
        for (const e of fs.readdirSync(d, { withFileTypes: true })) {
          const f = pre + e.name;
          if (e.isDirectory()) walk(path.join(d, e.name), f + '/');
          else if (!A.has(f)) here.set(f, 'added');
        }
      })(abs, '');
    }
    const files = [...new Set([...A.keys(), ...B.keys(), ...[...here].filter(([, how]) => how === 'added').map(([f]) => f)])].sort().map(f => ({
      path: f,
      state: B.has(f) && !A.has(f) ? (here.get(f) === 'added' ? 'changed' : 'new') : !B.has(f) ? 'gone' : A.get(f) === B.get(f) ? 'same' : 'changed',
      here: here.get(f) || '',
    }));
    return { ok: true, ...base, oldKnown: old, files, changedHere: files.filter(f => f.here).map(f => ({ path: f.path, how: f.here })) };
  } catch (e) {
    return { ok: false, error: goneOr(e), ...base };
  } finally { s.done(); }
}

/** Newer versions of what was taken: the newest version of the same folder of the same repo, if it is newer. */
async function updates(root) {
  const out = [];
  for (const x of communityTaken(root)) {
    const r = await call(root, 'GET', `/items/${encodeURIComponent(x.id)}/versions`);
    if (r.status !== 200) continue;
    const ok = r.body.versions.filter(v => v.state === 'ok' && v.tag !== x.tag && vOf(v.tag) > vOf(x.tag));
    const newer = ok.sort((a, b) => vOf(b.tag) - vOf(a.tag))[0];
    if (newer) out.push({ id: newer.id, kind: x.kind, name: x.name, folder: String(x.target || '').split('/').pop(), by: x.by, have: x.tag, latest: newer.tag, haveV: vOf(x.tag), latestV: vOf(newer.tag), sharedAt: newer.sharedAt, target: x.target, url: pageOf(connection(root).url, newer) });
  }
  return { ok: true, updates: out };
}

/** S4b (E4): one answer for the dot in the head, the box in the overview and the lines on the Brain cards. */
async function marks(root) {
  const c = connection(root);
  if (!c.url) return { ok: true, connected: false, updates: [], taken: {}, shared: {} };
  const up = await updates(root);
  const taken = {};
  for (const x of communityTaken(root)) {
    const k = `${x.kind}/${String(x.target || '').split('/').pop()}`;
    const u = up.updates.find(y => y.target === x.target);
    taken[k] = { by: x.by, name: x.name, tag: x.tag, v: vOf(x.tag), id: x.id, latest: u ? u.latest : '', latestV: u ? u.latestV : 0, latestId: u ? u.id : '' };
  }
  const shared = {};
  if (c.signedIn && c.person) {
    const top = tryGit(root, ['rev-parse', '--show-toplevel']);
    const origin = top ? tryGit(top, ['remote', 'get-url', 'origin']) : '';
    const remote = httpsOf(origin) || (allowLocal() && origin && fs.existsSync(origin) ? slash(path.resolve(origin)) : '');
    if (remote) {
      const r = await call(root, 'GET', '/items?by=' + encodeURIComponent(c.person.handle));
      for (const i of (r.status === 200 ? r.body.items : []).filter(i => repoKey(i.repo) === repoKey(remote))) {
        const k = `${i.kind}/${i.path.split('/').pop()}`;
        if (!shared[k] || vOf(i.tag) > vOf(shared[k].tag)) shared[k] = { tag: i.tag, v: vOf(i.tag), by: i.by, id: i.id, url: pageOf(c.url, i) };
      }
    }
  }
  return { ok: true, connected: true, updates: up.updates, taken, shared };
}

/**
 * S8 (E9): how many notes are new in the community since the list was last opened there (the number at the bell),
 * asked with this workbench's device key. Not signed in or not reachable: no number.
 */
async function notes(root) {
  const c = connection(root);
  if (!c.url || !c.signedIn) return { ok: true, connected: !!c.url, signedIn: false, unseen: 0, unread: 0, care: 0, messages: 0, requests: 0 };
  const r = await call(root, 'GET', '/me/notifications/count');
  if (r.status !== 200) return { ...fail(r), connected: true, signedIn: r.status !== 401, unseen: 0, unread: 0, care: 0, messages: 0, requests: 0 };
  // S8b: conversations with something new and open requests (a new message is a note too, so unseen counts it)
  return { ok: true, connected: true, signedIn: true, unseen: r.body.unseen || 0, unread: r.body.unread || 0, care: r.body.care || 0, messages: r.body.messages || 0, requests: r.body.requests || 0 };
}

/**
 * S8c: the number at the tab without waiting. The engine keeps one live connection to the community
 * (GET /me/notifications/stream with the device key, Server-Sent Events) while someone listens, and hands every new
 * count on: listen(root, fn) → stop. fn gets { event: 'counts', data } and { event: 'state', data: { live } }. A dropped
 * connection comes back after 1, 2, 4 … at most 30 seconds; signing in or out starts it anew (relisten).
 */
const live = { root: '', listeners: new Set(), ctl: null, timer: null, tries: 0, last: null, on: false };
function tellLive(ev) { for (const fn of live.listeners) { try { fn(ev); } catch { /* one listener */ } } }
function setLive(on) { if (live.on !== on) { live.on = on; tellLive({ event: 'state', data: { live: on } }); } }
async function liveOpen() {
  if (live.ctl || live.timer || !live.listeners.size) return;
  const { communityUrl: url, communityKey: key } = personal(live.root);
  if (!url || !key) { setLive(false); return; }
  const ctl = new AbortController();
  live.ctl = ctl;
  try {
    const r = await fetch(url.replace(/\/+$/, '') + '/api/v1/me/notifications/stream', { headers: { accept: 'text/event-stream', authorization: 'Bearer ' + key }, signal: ctl.signal });
    if (r.status === 401) { live.ctl = null; setLive(false); return; }   // the key ended: the next sign-in starts again
    if (!r.ok || !r.body) throw new Error('stream ' + r.status);
    live.tries = 0;
    setLive(true);
    const dec = new TextDecoder();
    let buf = '';
    for await (const chunk of r.body) {
      buf += dec.decode(chunk, { stream: true }).replace(/\r\n?/g, '\n');
      let i;
      while ((i = buf.indexOf('\n\n')) >= 0) {
        const block = buf.slice(0, i); buf = buf.slice(i + 2);
        let event = 'message'; const data = [];
        for (const row of block.split('\n')) {
          if (row.startsWith('event:')) event = row.slice(6).trim();
          else if (row.startsWith('data:')) data.push(row.slice(5).replace(/^ /, ''));
        }
        if (event !== 'counts' || !data.length) continue;
        try { live.last = JSON.parse(data.join('\n')); } catch { continue; }
        tellLive({ event: 'counts', data: live.last });
      }
    }
  } catch { /* dropped or aborted */ }
  if (live.ctl !== ctl) return;   // closed on purpose
  live.ctl = null;
  setLive(false);
  if (!live.listeners.size) return;
  const wait = Math.min(30000, 1000 * 2 ** live.tries++);
  live.timer = setTimeout(() => { live.timer = null; liveOpen(); }, wait);
  if (live.timer.unref) live.timer.unref();
}
function liveClose() {
  if (live.ctl) { const c = live.ctl; live.ctl = null; c.abort(); }
  if (live.timer) { clearTimeout(live.timer); live.timer = null; }
  live.last = null; live.tries = 0;
  setLive(false);
}
function listen(root, fn) {
  live.root = root;
  live.listeners.add(fn);
  fn({ event: 'state', data: { live: live.on } });
  if (live.last) fn({ event: 'counts', data: live.last });
  liveOpen();
  return () => { live.listeners.delete(fn); if (!live.listeners.size) liveClose(); };
}
/** After signing in or out: the connection starts again with the new key (or stops). */
function relisten() { if (!live.listeners.size) return; liveClose(); liveOpen(); }

// ── MCP parity (S5, S8, S8b, S9): everything the community's pages do, with this workbench's device key ───────────
const enc = encodeURIComponent;
/** One call; its answer flat with ok (a list answer as data). */
async function api(root, method, p, body, options) {
  const r = await call(root, method, p, body, options);
  if (r.status < 200 || r.status >= 300) return fail(r);
  return r.body && typeof r.body === 'object' && !Array.isArray(r.body) ? { ok: true, ...r.body } : { ok: true, data: r.body };
}
const qs = o => { const q = new URLSearchParams(Object.entries(o).filter(([, v]) => v !== undefined && v !== null && v !== '').map(([k, v]) => [k, String(v)])).toString(); return q ? '?' + q : ''; };
const LIBRARY_FILTERS = ['runsWith', 'for', 'kind', 'updated', 'category', 'tag', 'q', 'media'];   // media: video | any (Entdecken, 0.18.0)
const COLLECTION_FIELDS = ['name', 'about', 'items'];
const onOf = v => (v === 'post' ? 'posts' : 'items');
const IMAGE_TYPES = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.gif': 'image/gif' };
/** A picture from a file inside the project (the community strips its metadata). */
async function uploadImage(root, file, endpoint = '/posts/images') {
  const abs = path.resolve(root, String(file || ''));
  let real;
  try { real = fs.realpathSync(abs); } catch { return { ok: false, error: 'image-missing' }; }
  const top = fs.realpathSync(root);
  if (real !== top && !real.startsWith(top + path.sep)) return { ok: false, error: 'image-outside' };
  const type = IMAGE_TYPES[path.extname(real).toLowerCase()];
  if (!type) return { ok: false, error: 'image-type' };
  const { communityUrl: url, communityKey } = personal(root);
  if (!url) return { ok: false, error: 'not-connected' };
  try {
    const r = await fetch(url.replace(/\/+$/, '') + '/api/v1' + endpoint, { method: 'POST', headers: { 'content-type': type, ...(communityKey ? { authorization: 'Bearer ' + communityKey } : {}) }, body: fs.readFileSync(real), signal: AbortSignal.timeout(TIMEOUT) });
    const data = await r.json().catch(() => null);
    return r.ok ? { ok: true, ...data } : { ok: false, error: (data && data.error) || 'server' };
  } catch { return { ok: false, error: 'unreachable' }; }
}
async function post(root, a, endpoint = '/posts') {
  let image;
  if (a.image) { const up = await uploadImage(root, a.image); if (!up.ok) return up; image = up.id; }
  return api(root, 'POST', endpoint, { text: a.text, ...(a.kind ? { kind: a.kind } : {}), ...(a.event ? { event: a.event } : {}), ...(a.tags ? { tags: a.tags } : {}), ...(a.item ? { item: a.item } : {}), ...(image ? { image } : {}) });
}
/** S8: a note's settings per kind (page on/off, mail off/daily/now), as Einstellungen › Mitteilungen. */
async function noteSettings(root, change) {
  if (change) { const r = await api(root, 'PATCH', '/me', { settings: { notify: change } }); return r.ok ? { ok: true, notify: r.settings.notify } : r; }
  const r = await api(root, 'GET', '/me');
  return r.ok ? { ok: true, notify: r.settings.notify } : r;
}
/** Betreuung: only an account with the role. */
async function careOnly(root, fn) {
  const me = await api(root, 'GET', '/me');
  if (!me.ok) return me;
  if (!(me.roles || []).includes('care')) return { ok: false, error: 'care', hint: 'Only an account with the role Betreuung (care.handles of the community) decides cases.' };
  return fn();
}
/** Account settings that stay with the person: the AI only opens the place (trinity_show). */
const HUMAN = { 'delete-account': 'community/delete', password: 'community/signin', passkey: 'community/signin', 'backup-code': 'community/messages', 'ki-allow': 'community/messages', terms: 'community/profile',
  // ending every session also ends this workbench's own key: the person does it
  'sessions-end-all': 'community/sessions' };
let dmApi = null;
const dms = () => (dmApi = dmApi || require('./community-dm').create(call, fail));

// ── Teilen: the address of everything the community shows and the reference a message carries ─────────────────
// The same addresses and the same reference as the community's page (trinity-community web/links.js); a reference rides
// encrypted inside a message, so it is checked here before it leaves (refOf) and again by the page that shows it.
const REF_KINDS = ['item', 'line', 'post', 'project', 'person', 'version', 'comment', 'tag', 'group', 'search'];
const REF_FIELDS = ['id', 'name', 'by', 'repo', 'tag', 'itemKind', 'file', 'handle', 'color', 'title', 'sub', 'from', 'q', 'k', 'slug'];
function refOf(x) {
  if (!x || typeof x !== 'object' || !REF_KINDS.includes(x.kind)) return null;
  const out = { kind: x.kind };
  for (const k of REF_FIELDS) if (x[k] !== undefined && x[k] !== null && x[k] !== '') out[k] = String(x[k]).slice(0, k === 'sub' ? 300 : 200);
  if (out.color && !/^[a-z0-9-]{1,30}$/.test(out.color)) delete out.color;
  if (x.kind === 'line') { out.line = Math.max(0, parseInt(x.line, 10) || 0); out.text = String(x.text || '').slice(0, 300); }
  const p = String(x.path || '');
  if (/^\/(?![/\\])/.test(p)) out.path = p.slice(0, 600);
  return out;
}
/** What do "link" names (share): one per kind of thing the community shows. */
const SHARE = ['person', 'project', 'item', 'version', 'compare', 'comment', 'line', 'post', 'tag', 'group', 'search', 'collection', 'library'];
const tailOf = repo => repoKey(repo).split('/').pop();
const cut = (v, n) => { const x = String(v || '').replace(/\s+/g, ' ').trim(); return x.length > n ? x.slice(0, n - 1) + '…' : x; };
const pathOfItem = (i, extra = {}) => `/@${enc(i.by)}/${enc(tailOf(i.repo))}/${enc(i.name)}${qs(extra)}`;

/**
 * Teilen: the address of a person, a project, a puzzle (any kind, a suite too), a version, a comparison, a comment, a line
 * of a file, a post, a tag or a search: { url, path, title, ref }. ref goes as it is to dm-send or dm-start (ref) and
 * shows there as a card, as „In einer Nachricht senden“ on the page does. Reading only; needs the connection, not an
 * account (comments and posts of a blocked or hidden person are not found).
 */
async function link(root, a = {}) {
  const c = connection(root);
  if (!c.url) return { ok: false, error: 'not-connected' };
  const base = c.url.replace(/\/+$/, '');
  const s = v => (v === undefined || v === null ? '' : String(v));
  const done = (p, title, ref) => ({ ok: true, url: base + p, path: p, title, ref: refOf({ ...ref, path: p }) });
  const get = async p => { const r = await call(root, 'GET', p); return r.status === 200 ? { ok: true, body: r.body } : { ok: false, out: fail(r) }; };
  const itemOf = async () => {
    if (!s(a.id)) return { ok: false, out: { ok: false, error: 'id', hint: 'id: the id of a shared version (i-…), from items, item or view.' } };
    const r = await get(`/items/${enc(s(a.id))}`);
    return r.ok ? { ok: true, it: r.body } : r;
  };
  const versionsOf = async it => { const r = await get(`/items/${enc(it.id)}/versions`); return r.ok ? r.body.versions || [] : []; };
  switch (s(a.share)) {
    case 'collection': {
      const slug = s(a.slug);
      if (!slug) return { ok: false, error: 'slug' };
      const r = await get(`/collections/${enc(slug)}`);
      if (!r.ok) return r.out;
      const { name, about } = r.body;
      return done(`/bibliothek/sammlungen/${enc(slug)}`, name, { kind: 'search', id: slug, q: name, title: name, sub: about });
    }
    case 'library':
      return done('/bibliothek' + qs(pick(a, [...LIBRARY_FILTERS, 'sort'])), 'Bibliothek', { kind: 'search', q: a.q, title: 'Bibliothek' });
    case 'person': {
      const h = s(a.handle || a.target).replace(/^@/, '').toLowerCase();
      if (!h) return { ok: false, error: 'handle' };
      const r = await get(`/people/${enc(h)}`);
      if (!r.ok) return r.out;
      return done(`/@${enc(h)}`, `${r.body.name} (@${h})`, { kind: 'person', handle: h, color: r.body.color, title: r.body.name, sub: '@' + h });
    }
    case 'project': {
      const h = s(a.handle || a.by).replace(/^@/, '').toLowerCase(), repo = tailOf(s(a.repo));
      if (!h || !repo) return { ok: false, error: !h ? 'handle' : 'repo' };
      const r = await get(`/people/${enc(h)}`);
      if (!r.ok) return r.out;
      const items = (r.body.items || []).filter(i => tailOf(i.repo) === repo);
      if (!items.length) return { ok: false, error: 'not-found' };
      const n = new Set(items.map(i => i.path)).size;
      return done(`/@${enc(h)}/${enc(repo)}`, `@${h}/${repo}`, { kind: 'project', handle: h, repo, title: repo, sub: `${n} · @${h}` });
    }
    case 'item': case 'version': {
      const x = await itemOf();
      if (!x.ok) return x.out;
      let it = x.it;
      const want = s(a.tag);
      if (want && want !== it.tag) {
        const v = (await versionsOf(it)).find(y => y.tag === want);
        if (!v) return { ok: false, error: 'version', hint: `No version ${want}; versions lists them.` };
        it = v;
      }
      // a puzzle without tag: its newest version (the address without ?v=); a version: always named
      const tag = a.share === 'version' || want ? it.tag : '';
      const p = pathOfItem(it, { v: tag });
      return done(p, it.name + (tag ? ' · ' + tag : ''), { kind: 'item', id: it.id, name: it.name, by: it.by, repo: it.repo, tag: it.tag, itemKind: it.kind });
    }
    case 'compare': {
      const x = await itemOf();
      if (!x.ok) return x.out;
      const list = await versionsOf(x.it);
      const find = v => list.find(y => y.tag === v || y.id === v);
      const to = s(a.tag) ? find(s(a.tag)) : find(x.it.id) || x.it;
      if (!to) return { ok: false, error: 'version' };
      const from = s(a.from) ? find(s(a.from)) : null;
      if (s(a.from) && !from) return { ok: false, error: 'version', hint: `No version ${s(a.from)}.` };
      const older = from ? from.tag : (list[list.findIndex(y => y.id === to.id) + 1] || {}).tag || '';
      if (!older) return { ok: false, error: 'first', hint: 'The first version has nothing to compare with.' };
      const p = pathOfItem(to, { tab: 'versionen', bis: to.tag, von: from ? from.tag : '' });
      return done(p, `${to.name} · ${older} → ${to.tag}`, { kind: 'version', id: to.id, name: to.name, by: to.by, repo: to.repo, tag: to.tag, from: from ? from.tag : '', itemKind: to.kind, title: to.name, sub: `${older} → ${to.tag}` });
    }
    case 'comment': {
      const cid = s(a.comment || a.target);
      if (!s(a.id) || !cid) return { ok: false, error: !cid ? 'comment' : 'id', hint: 'id: the puzzle version (on item) or the post (on post); comment: the comment id (c-…).' };
      const on = a.on === 'post' ? 'post' : 'item';
      const r = await get(`/${on === 'post' ? 'posts' : 'items'}/${enc(s(a.id))}/comments?all=1`);
      if (!r.ok) return r.out;
      const k = (r.body.comments || []).find(y => y.id === cid && y.state === 'ok');
      if (!k) return { ok: false, error: 'not-found' };
      if (on === 'post') {
        const pr = await get(`/posts/${enc(s(a.id))}`);
        if (!pr.ok) return pr.out;
        const h = pr.body.by ? pr.body.by.handle : '-';
        const p = `/@${enc(h)}/beitrag/${enc(pr.body.id)}#k-${cid}`;
        return done(p, cut(k.text, 60), { kind: 'comment', id: cid, title: '@' + h, sub: cut(k.text, 140), by: k.by ? k.by.handle : '' });
      }
      const x = await itemOf();
      if (!x.ok) return x.out;
      const tag = k.version ? k.version.tag : x.it.tag;
      const p = pathOfItem(x.it, { v: tag, tab: 'diskussion' }) + '#k-' + cid;
      return done(p, cut(k.text, 60), { kind: 'comment', id: cid, title: `${x.it.name} · ${tag}`, sub: cut(k.text, 140), by: k.by ? k.by.handle : '' });
    }
    case 'line': {
      const x = await itemOf();
      if (!x.ok) return x.out;
      const n = parseInt(a.line, 10) || 0;
      if (!s(a.file) || n < 1) return { ok: false, error: !s(a.file) ? 'file' : 'line' };
      let text = '';
      try {
        const r = await fetch(`${base}/api/v1/items/${enc(x.it.id)}/raw?path=${enc(s(a.file))}`, { signal: AbortSignal.timeout(TIMEOUT) });
        if (r.status === 404) return { ok: false, error: 'file' };
        if (r.ok) text = (await r.text()).split('\n')[n - 1] || '';
      } catch { /* the link works without the line's text */ }
      const it = x.it;
      const p = pathOfItem(it, { v: it.tag, tab: 'dateien', datei: s(a.file), zeile: n });
      return done(p, `${it.name} · ${s(a.file)}:${n}`, { kind: 'line', id: it.id, name: it.name, by: it.by, repo: it.repo, tag: it.tag, file: s(a.file), line: n, text });
    }
    case 'post': {
      if (!s(a.id)) return { ok: false, error: 'id' };
      const r = await get(`/posts/${enc(s(a.id))}`);
      if (!r.ok) return r.out;
      const h = r.body.by ? r.body.by.handle : '-';
      return done(`/@${enc(h)}/beitrag/${enc(r.body.id)}`, cut(r.body.text, 60), { kind: 'post', id: r.body.id, handle: h, title: cut(r.body.text, 80) });
    }
    case 'group': {
      const slug = s(a.slug);
      if (!slug) return { ok: false, error: 'slug' };
      const r = await get(`/groups/${enc(slug)}`);
      if (!r.ok) return r.out;
      return done(`/gruppen/${enc(slug)}`, r.body.name, { kind: 'group', slug, title: r.body.name, color: r.body.color });
    }
    case 'tag': {
      const tag = s(a.tag).replace(/^#/, '').toLowerCase();
      if (!TAG.test(tag)) return { ok: false, error: 'tag' };
      return done(`/tags/${enc(tag)}`, '#' + tag, { kind: 'tag', tag, title: '#' + tag });
    }
    case 'search': {
      const q = s(a.q).trim(), k = s(a.kind);
      const p = `/entdecken${qs({ q, kind: k })}`;
      const title = [q, k].filter(Boolean).join(' · ') || 'Entdecken';
      return done(p, title, { kind: 'search', q, k, title, sub: 'Entdecken' });
    }
    default: return { ok: false, error: 'share', detail: `link: share one of ${SHARE.join(', ')}` };
  }
}

/**
 * trinity_community (lib/trinity-mcp.js): the AI does what the person does, through the same functions. Signing in
 * gives a code the person confirms in the browser; pushing stays the person's step (prepare says how). Deleting the
 * account, password, passkeys, the backup code, agreeing to the terms and allowing the AI to read messages stay
 * human: those answer with the place to open (trinity_show). Messages only through the AI's own approved device.
 */
const PICTURES = {
  avatar: () => '/me/avatar',
  'group-avatar': a => '/groups/' + mediaSegment(a.slug) + '/avatar',
  'group-cover': a => '/groups/' + mediaSegment(a.slug) + '/cover',
  'project-cover': a => '/projects/' + mediaSegment(String(a.handle || '').replace(/^@/, '')) + '/' + mediaSegment(a.repo) + '/cover',
  'collection-picture': a => '/collections/' + mediaSegment(a.slug) + '/picture',
  'community-cover': () => '/cover',   // 0.15.0: the community's cover on the start page, Betreuung only
};
const MEDIA_ACTIONS = [
  ...Object.keys(PICTURES).flatMap(x => [x, x + '-remove']),
  'gallery', 'gallery-image', 'gallery-video', 'gallery-set', 'gallery-remove',
  'media-subtitles', 'media-subtitles-remove', 'care-media', 'care-media-approve', 'care-media-remove',
];

const mediaSegment = value => ['.', '..'].includes(String(value)) ? '' : enc(value);
const galleryPath = id => '/items/' + mediaSegment(id) + '/gallery';
const uploadPath = id => '/uploads/' + mediaSegment(id);
const subtitlesPath = id => '/media/' + mediaSegment(id) + '/subtitles';

async function mediaRequest(root, action, q, body) {
  const binary = 'application/octet-stream';
  switch (action) {
    case 'image': {
      const type = IMAGE_TYPES[path.extname(String(q.name || '')).toLowerCase()];
      return type ? api(root, 'POST', galleryPath(q.id) + qs(pick(q, ['name', 'title'])), body, { type }) :
        { ok: false, error: 'image-type' };
    }
    case 'begin': return api(root, 'POST', '/items/' + mediaSegment(q.id) + '/uploads', body);
    case 'status': return api(root, 'GET', uploadPath(q.id));
    case 'part': {
      const r = await call(root, 'PUT', uploadPath(q.id) + qs({ offset: q.offset }), body, { type: binary });
      return r.status >= 200 && r.status < 300 ? { ok: true, ...r.body } :
        { ...fail(r), ...(r.status === 409 && Number.isSafeInteger(r.body?.offset) ? { offset: r.body.offset } : {}) };
    }
    case 'subtitles': return api(root, 'PUT', subtitlesPath(q.id), body, { type: 'text/vtt' });
    default: return { ok: false, error: 'invalid' };
  }
}

function projectMedia(root, name) {
  if (!name) return null;
  try {
    const top = fs.realpathSync(root);
    const file = fs.realpathSync(path.resolve(top, name));
    const rel = path.relative(top, file);
    const stat = fs.statSync(file);
    return rel && !rel.startsWith('..' + path.sep) && !path.isAbsolute(rel) && stat.isFile() ? { file, size: stat.size } : null;
  } catch { return null; }
}

async function uploadVideo(root, a) {
  const local = projectMedia(root, a.file);
  if (!local) return { ok: false, error: 'media-file' };
  const up = a.upload
    ? await mediaRequest(root, 'status', { id: a.upload })
    : await mediaRequest(root, 'begin', a, { size: local.size, name: path.basename(local.file), sound: a.sound, title: a.title });
  if (!up.ok) return up;
  if (up.size !== local.size || !Number.isSafeInteger(up.part) || up.part <= 0) return { ok: false, error: 'upload-size', upload: up.id };
  const file = await fs.promises.open(local.file, 'r');
  let conflicts = 0;
  try {
    let offset = up.offset;
    while (Number.isSafeInteger(offset) && offset >= 0 && offset < local.size) {
      const buffer = Buffer.alloc(Math.min(up.part, local.size - offset));
      const { bytesRead } = await file.read(buffer, 0, buffer.length, offset);
      if (bytesRead !== buffer.length) break;
      const part = await mediaRequest(root, 'part', { id: up.id, offset }, buffer);
      if (part.media && part.ok) return part;
      if (!part.ok && (!Number.isSafeInteger(part.offset) || ++conflicts > 3)) return { ...part, upload: up.id };
      if (part.ok && part.offset <= offset) break;
      offset = part.offset;
    }
    return { ok: false, error: 'upload-offset', upload: up.id };
  } finally { await file.close(); }
}

async function mediaTool(root, a) {
  const gallery = galleryPath(a.id);
  const pictureName = a.do.replace(/-remove$/, '');
  if (Object.hasOwn(PICTURES, pictureName)) {
    const endpoint = PICTURES[pictureName](a);
    return a.do.endsWith('-remove') ? api(root, 'DELETE', endpoint) :
      uploadImage(root, a.file, endpoint + qs({ crop: a.crop, name: path.basename(a.file || '') }));
  }
  switch (a.do) {
    case 'gallery': return api(root, 'GET', gallery);
    case 'gallery-image': return uploadImage(root, a.file, gallery + qs({ name: path.basename(a.file || ''), title: a.title }));
    case 'gallery-video': return uploadVideo(root, a);
    case 'gallery-set': return api(root, 'PUT', gallery, pick(a, ['order', 'titles', 'result']));
    case 'gallery-remove': return api(root, 'DELETE', gallery + '/' + mediaSegment(a.mediaRef));
    case 'media-subtitles': {
      const local = projectMedia(root, a.file);
      if (!local || local.size > 256 * 1024) return { ok: false, error: local ? 'too-large' : 'media-file' };
      return mediaRequest(root, 'subtitles', a, await fs.promises.readFile(local.file));
    }
    case 'media-subtitles-remove': return api(root, 'DELETE', subtitlesPath(a.id));
    case 'care-media': return api(root, 'GET', '/care/media');
    case 'care-media-approve':
    case 'care-media-remove': return api(root, 'POST', '/care/media/' + mediaSegment(a.id), { action: a.do.slice('care-media-'.length) });
  }
}

const DOS = ['status', 'connect', 'default', 'signin', 'signin-done', 'signin-cancel', 'signout', 'links', 'items', 'item', 'state', 'check', 'prepare', 'announce', 'take-check', 'take', 'update-check', 'updates', 'marks', 'notes',
  // Social-Vibe: Puls, profiles, tags, groups and events
  'about', 'pulse-versions', 'pulse-seen', 'pulse-active', 'pulse-trend', 'suggestions', 'activity', 'pin', 'cover-remove', 'project', 'project-about', 'tag-show', 'tag-items', 'tag-people', 'tag-groups', 'tag-update', 'groups', 'group', 'group-create', 'group-update', 'group-delete', 'join', 'leave', 'members', 'care', 'care-remove', 'member-remove', 'group-feed', 'pin-post', 'unpin-post', 'collection', 'events', 'rsvp', 'unrsvp', 'cover', 'group-post', 'ics',
  ...MEDIA_ACTIONS,
  // BIB
  'library', 'library-facets', 'library-categories', 'library-popular', 'library-rows', 'pulse-happening', 'collections', 'collection-show', 'collection-create',
  'collection-update', 'collection-delete', 'collection-follow', 'collection-unfollow', 'runs-confirm', 'runs-remove',
  'search', 'weekly-status', 'weekly-on', 'weekly-off', 'weekly-confirm',
  // S9
  'view', 'versions', 'diff',
  // S5
  'feed', 'help', 'unhelp', 'save', 'unsave', 'saved', 'follow', 'unfollow', 'follows', 'comments', 'comment', 'comment-edit', 'comment-delete', 'react', 'unreact',
  'post', 'post-get', 'post-edit', 'post-delete', 'people', 'person', 'person-posts', 'followers', 'following', 'projects', 'tags', 'report', 'block', 'unblock', 'blocks', 'comments-setting',
  // S8
  'notes-list', 'note-read', 'notes-read-all', 'notes-seen', 'note-settings', 'note-settings-set', 'decision', 'appeal', 'care-cases', 'care-decide', 'care-appeals', 'care-appeal-decide', 'care-suspend', 'care-lift',
  // account
  'me', 'profile', 'mail-lang', 'privacy', 'dm-who', 'sessions', 'session-end', 'export',
  // S8b
  'dm', 'ki-state', 'ki-off', 'dm-read', 'dm-send', 'dm-start',
  // Teilen: the address of anything (share: person, project, item, version, compare, comment, line, post, tag, search)
  'link',
  ...Object.keys(HUMAN)];
/** A reference for a message: the object link gave (or its JSON); undefined without one, null when it is not one. */
const refArg = v => {
  if (v === undefined || v === null || v === '') return undefined;
  let x = v;
  if (typeof v === 'string') { try { x = JSON.parse(v); } catch { return null; } }
  return refOf(x);
};
const pick = (a, keys) => Object.fromEntries(keys.filter(k => a[k] !== undefined).map(k => [k, a[k]]));
async function tool(root, a = {}) {
  const s = v => (v === undefined || v === null ? '' : String(v));
  if (MEDIA_ACTIONS.includes(a.do)) return mediaTool(root, a);
  if (HUMAN[a.do]) return { ok: false, error: 'human-only', show: { puzzle: 'settings', id: HUMAN[a.do] }, hint: `Only the person does this. Open the place with trinity_show { puzzle: "settings", id: "${HUMAN[a.do]}" }.` };
  const id = enc(s(a.id));
  const handle = enc(s(a.handle || a.target).replace(/^@/, ''));
  const slug = enc(s(a.slug)), tag = enc(s(a.tag).replace(/^#/, '').toLowerCase());
  switch (a.do) {
    case 'library': return api(root, 'GET', '/library' + qs(pick(a, [...LIBRARY_FILTERS, 'sort', 'before'])));
    case 'library-facets': return api(root, 'GET', '/library/facets' + qs(pick(a, LIBRARY_FILTERS)));
    case 'library-categories': return api(root, 'GET', '/library/categories');
    case 'library-popular': return api(root, 'GET', '/library/popular' + qs({ days: a.days }));
    // 0.18.0 Entdecken: Bühne und Reihen (Im Trend, Mit Video, Neu), und „Gerade passiert“ an Puzzles
    case 'library-rows': return api(root, 'GET', '/library/rows');
    case 'pulse-happening': return api(root, 'GET', '/pulse/happening');
    case 'collections': return api(root, 'GET', '/collections' + qs(pick(a, ['group', 'owner', 'q'])));
    case 'collection-show': return api(root, 'GET', `/collections/${slug}`);
    case 'collection-create': return api(root, 'POST', '/collections', pick(a, [...COLLECTION_FIELDS, 'group']));
    case 'collection-update': return api(root, 'PATCH', `/collections/${slug}`, pick(a, COLLECTION_FIELDS));
    case 'collection-delete': return api(root, 'DELETE', `/collections/${slug}`);
    case 'collection-follow': return api(root, 'PUT', `/me/follows/collection/${slug}`, {});
    case 'collection-unfollow': return api(root, 'DELETE', `/me/follows/collection/${slug}`);
    case 'runs-confirm': return api(root, 'PUT', `/items/${id}/runs/${enc(s(a.tool))}`, {});
    case 'runs-remove': return api(root, 'DELETE', `/items/${id}/runs/${enc(s(a.tool))}`);
    case 'search': return api(root, 'GET', '/search' + qs({ q: a.q }));
    case 'weekly-status': return api(root, 'GET', '/me/weekly');
    case 'weekly-on': return api(root, 'PUT', '/me/weekly', {});
    case 'weekly-off': return api(root, 'DELETE', '/me/weekly');
    case 'weekly-confirm': return api(root, 'POST', '/mail/weekly', { token: a.token }, { key: false });
    case 'pulse-versions': return api(root, 'GET', `/pulse/versions`);
    case 'pulse-seen': return api(root, 'PUT', `/pulse/versions/${id}/seen`, {});
    case 'pulse-active': return api(root, 'GET', `/pulse/active`);
    case 'pulse-trend': return api(root, 'GET', `/pulse/trend`);
    case 'about': return api(root, 'GET', '/about');   // 0.15.0: name, cover, numbers (puzzles, groups, people)
    case 'suggestions': return api(root, 'GET', `/me/suggestions`);
    case 'activity': return api(root, 'GET', `/people/${handle}/activity` + qs({ before: s(a.before) }));
    case 'pin': return api(root, 'PUT', `/me/pinned`, { items: a.items });
    case 'cover-remove': return api(root, 'DELETE', `/me/cover`);
    case 'project': return api(root, 'GET', `/projects/${handle}/${enc(s(a.repo))}`);
    // 0.19.0: the description of an own project (plain text, at most 300 characters; empty removes it)
    case 'project-about': return api(root, 'PATCH', `/projects/${handle}/${enc(s(a.repo))}`, { description: s(a.description) });
    case 'tag-show': return api(root, 'GET', `/tags/${tag}`);
    case 'tag-items': return api(root, 'GET', `/tags/${tag}/items` + qs({ sort: s(a.sort), range: s(a.range) }));
    case 'tag-people': return api(root, 'GET', `/tags/${tag}/people`);
    case 'tag-groups': return api(root, 'GET', `/tags/${tag}/groups`);
    case 'tag-update': return api(root, 'PATCH', `/tags/${tag}`, pick(a, ['about', 'same', 'keptBy']));
    case 'groups': return api(root, 'GET', `/groups` + qs({ tab: s(a.tab), q: s(a.q) }));
    case 'group': return api(root, 'GET', `/groups/${slug}`);
    case 'group-create': return api(root, 'POST', `/groups`, pick(a, ['name', 'about', 'color', 'tags']));
    case 'group-update': return api(root, 'PATCH', `/groups/${slug}`, pick(a, ['name', 'about', 'color', 'tags', 'rules']));
    case 'group-delete': return api(root, 'DELETE', `/groups/${slug}`);
    case 'join': return api(root, 'PUT', `/groups/${slug}/members/me`, {});
    case 'leave': return api(root, 'DELETE', `/groups/${slug}/members/me`);
    case 'members': return api(root, 'GET', `/groups/${slug}/members` + qs({ before: s(a.before) }));
    case 'care': return api(root, 'PUT', `/groups/${slug}/care/${handle}`, {});
    case 'care-remove': return api(root, 'DELETE', `/groups/${slug}/care/${handle}`);
    case 'member-remove': return api(root, 'DELETE', `/groups/${slug}/members/${handle}`);
    case 'group-feed': return api(root, 'GET', `/groups/${slug}/feed` + qs({ before: s(a.before) }));
    case 'pin-post': return api(root, 'PUT', `/posts/${id}/pin`, {});
    case 'unpin-post': return api(root, 'DELETE', `/posts/${id}/pin`);
    case 'collection': return api(root, 'GET', `/groups/${slug}/collection`);
    case 'events': return api(root, 'GET', `/groups/${slug}/events` + qs({ range: s(a.range) }));
    case 'rsvp': return api(root, 'PUT', `/events/${id}/rsvp`, {});
    case 'unrsvp': return api(root, 'DELETE', `/events/${id}/rsvp`);
    case 'cover': return uploadImage(root, a.image, '/me/cover');
    case 'group-post': return post(root, a, `/groups/${slug}/posts`);
    case 'ics': {
      const r = await call(root, 'GET', `/events/${id}/ics`, undefined, { raw: true });
      return r.status >= 200 && r.status < 300 ? { ok: true, data: r.body } : fail(r);
    }
    // S9: the page of a version (facts of a role or widget, newer, since), the versions with their changes, a comparison
    case 'view': return api(root, 'GET', `/items/${id}/view`);
    case 'versions': return api(root, 'GET', `/items/${id}/versions`);
    case 'diff': return api(root, 'GET', `/items/${id}/diff${qs({ from: s(a.from) })}`);
    // S5
    case 'feed': return api(root, 'GET', '/feed' + qs({ scope: s(a.scope), before: s(a.before) }));
    case 'help': return api(root, 'PUT', `/${onOf(a.on)}/${id}/helps`, {});
    case 'unhelp': return api(root, 'DELETE', `/${onOf(a.on)}/${id}/helps`);
    case 'save': return api(root, 'PUT', `/me/saved/${a.on === 'post' ? 'post' : 'item'}/${id}`, {});
    case 'unsave': return api(root, 'DELETE', `/me/saved/${a.on === 'post' ? 'post' : 'item'}/${id}`);
    case 'saved': return api(root, 'GET', '/me/saved');
    case 'follow': return api(root, 'PUT', `/me/follows/${enc(s(a.kind) || 'person')}/${enc(s(a.target))}`, {});
    case 'unfollow': return api(root, 'DELETE', `/me/follows/${enc(s(a.kind) || 'person')}/${enc(s(a.target))}`);
    case 'follows': return api(root, 'GET', '/me/follows');
    case 'comments': return api(root, 'GET', `/${onOf(a.on)}/${id}/comments${a.all === true ? '?all=1' : ''}`);
    case 'comment': return api(root, 'POST', `/${onOf(a.on)}/${id}/comments`, { text: s(a.text), ...(a.parent ? { parent: s(a.parent) } : {}), ...(a.file ? { file: s(a.file), line: Number(a.line) || undefined } : {}) });
    case 'comment-edit': return api(root, 'PATCH', `/comments/${id}`, { text: s(a.text) });
    case 'comment-delete': return api(root, 'DELETE', `/comments/${id}`);
    case 'react': return api(root, 'PUT', `/comments/${id}/reactions/${enc(s(a.sign))}`, {});
    case 'unreact': return api(root, 'DELETE', `/comments/${id}/reactions/${enc(s(a.sign))}`);
    case 'comments-setting': return api(root, 'PATCH', `/items/${id}/settings`, { comments: a.value !== false && a.value !== 'false' });
    case 'post': return post(root, { text: s(a.text), item: s(a.item), image: s(a.image), tags: a.tags });
    case 'post-get': return api(root, 'GET', `/posts/${id}`);
    case 'post-edit': return api(root, 'PATCH', `/posts/${id}`, { text: s(a.text) });
    case 'post-delete': return api(root, 'DELETE', `/posts/${id}`);
    case 'people': return api(root, 'GET', '/people' + qs({ q: s(a.q), tab: s(a.tab) }));
    case 'person': return api(root, 'GET', `/people/${enc(s(a.handle || a.target).replace(/^@/, ''))}`);
    case 'person-posts': return api(root, 'GET', `/people/${enc(s(a.handle || a.target).replace(/^@/, ''))}/posts`);
    case 'followers': return api(root, 'GET', `/people/${enc(s(a.handle || a.target).replace(/^@/, ''))}/followers`);
    case 'following': return api(root, 'GET', `/people/${enc(s(a.handle || a.target).replace(/^@/, ''))}/following`);
    case 'projects': return api(root, 'GET', '/projects' + qs({ repo: s(a.repo) }));
    case 'tags': return api(root, 'GET', '/tags' + qs({ tab: s(a.tab), q: s(a.q) }));
    case 'report': return api(root, 'POST', '/reports', { kind: s(a.kind), target: s(a.target || a.id), reason: s(a.reason), text: s(a.text) });
    case 'block': return api(root, 'PUT', `/me/blocks/${enc(s(a.handle || a.target).replace(/^@/, ''))}`, {});
    case 'unblock': return api(root, 'DELETE', `/me/blocks/${enc(s(a.handle || a.target).replace(/^@/, ''))}`);
    case 'blocks': return api(root, 'GET', '/me/blocks');
    // S8
    case 'notes-list': return api(root, 'GET', '/me/notifications' + qs({ filter: s(a.filter), before: s(a.before), limit: a.limit }));
    case 'note-read': return api(root, 'PATCH', `/me/notifications/${id}`, { read: a.read !== false });
    case 'notes-read-all': return api(root, 'POST', '/me/notifications/read-all', {});
    case 'notes-seen': return api(root, 'POST', '/me/notifications/seen', {});
    case 'note-settings': return noteSettings(root, null);
    case 'note-settings-set': return noteSettings(root, a.settings && typeof a.settings === 'object' ? a.settings : {});
    case 'decision': return api(root, 'GET', `/me/decisions/${id}`);
    case 'appeal': return api(root, 'POST', `/me/decisions/${id}/appeal`, { text: s(a.text) });
    case 'care-cases': return careOnly(root, () => api(root, 'GET', '/care/reports' + qs({ state: s(a.state) })));
    case 'care-decide': return careOnly(root, () => api(root, 'PATCH', `/care/reports/${id}`, { action: s(a.action), reason: s(a.reason), statement: s(a.statement) }));
    case 'care-appeals': return careOnly(root, () => api(root, 'GET', '/care/appeals' + qs({ state: s(a.state) })));
    case 'care-appeal-decide': return careOnly(root, () => api(root, 'PATCH', `/care/appeals/${id}`, { result: s(a.result), statement: s(a.statement) }));
    case 'care-suspend': return careOnly(root, () => api(root, 'PUT', `/care/accounts/${enc(s(a.handle || a.target).replace(/^@/, ''))}/suspension`, { days: a.days === undefined ? undefined : a.days, reason: s(a.reason), statement: s(a.statement) }));
    case 'care-lift': return careOnly(root, () => api(root, 'DELETE', `/care/accounts/${enc(s(a.handle || a.target).replace(/^@/, ''))}/suspension`));
    // account (what Einstellungen › Konto shows; the rest is HUMAN above)
    case 'me': return api(root, 'GET', '/me');
    case 'profile': return api(root, 'PATCH', '/me', Object.fromEntries(['name', 'bio', 'color', 'handle'].filter(k => a[k] !== undefined).map(k => [k, s(a[k])])));
    case 'mail-lang': return api(root, 'PATCH', '/me', { settings: { lang: s(a.lang) } });
    case 'privacy': return api(root, 'PATCH', '/me', { settings: { privacy: a.settings && typeof a.settings === 'object' ? a.settings : {} } });
    case 'dm-who': return api(root, 'PATCH', '/me', { settings: { dm: { from: s(a.value) } } });
    case 'sessions': return api(root, 'GET', '/me/sessions');
    case 'session-end': return api(root, 'DELETE', `/me/sessions/${id}`);
    case 'export': return api(root, 'GET', '/me/export');
    // S8b: metadata always; content only through the AI's own device after the person allowed and approved it
    case 'dm': return dms().list(root);
    case 'ki-state': return dms().state(root);
    case 'ki-off': return dms().forbid(root);
    case 'dm-read': return dms().read(root, s(a.conv || a.id), { limit: a.limit });
    // Teilen: ref (from link) rides along as a card, as „In einer Nachricht senden“ on the page; then the text may be empty
    case 'dm-send': return dms().send(root, s(a.conv || a.id), s(a.text), refArg(a.ref));
    case 'dm-start': return dms().start(root, s(a.to || a.handle), s(a.text), refArg(a.ref));
    case 'link': return link(root, a);
  }
  switch (a.do) {
    case 'status': return { ok: true, ...connection(root) };
    case 'connect': return connect(root, s(a.url));
    case 'default': return useDefault(root);   // „Zurück zur Vorgabe“: the address Trinity knows from the start
    case 'signin': return signInBegin(root, s(a.name) || 'Workbench');
    case 'signin-done': return signInTake(root);
    case 'signin-cancel': return signInCancel(root);
    case 'signout': return signOut(root);
    case 'links': return links(root);
    case 'items': return items(root, { q: s(a.q), kind: s(a.kind), tag: s(a.tag), by: s(a.by) });
    case 'item': return item(root, s(a.id));
    case 'state': return state(root, { kind: s(a.kind), name: s(a.name) });
    case 'check': return check(root, { kind: s(a.kind), name: s(a.name) });
    case 'prepare': return prepare(root, { kind: s(a.kind), name: s(a.name), description: s(a.description), tags: a.tags || [], license: s(a.license) });
    case 'announce': return announce(root, { kind: s(a.kind), name: s(a.name), tag: s(a.tag) || undefined });
    case 'take-check': return takeCheck(root, s(a.id));
    case 'take': return take(root, s(a.id), { replace: a.replace === true });
    case 'update-check': return updateCheck(root, s(a.id));
    case 'updates': return updates(root);
    case 'marks': return marks(root);
    case 'notes': return notes(root);
    default: return { ok: false, error: 'invalid', detail: `trinity_community: do "${s(a.do)}" — one of ${DOS.join(', ')}` };
  }
}

/** Einstellungen › Konto › Nachrichten: the person allows the AI its own device (the UI only, never the MCP). */
const kiAllow = root => dms().allow(root);
const kiState = root => dms().state(root);
const kiForbid = root => dms().forbid(root);

module.exports = { mediaRequest, tool, DOS, HUMAN, SHARE, link, refOf, connection, connect, useDefault, defaultUrl, personal, signInBegin, signInTake, signInCancel, signOut, links, frame, state, check, prepare, announce, items, item, takeCheck, take, updateCheck, updates, marks, notes, listen, relisten, httpsOf, namespaceOf, kiAllow, kiState, kiForbid, KINDS, SHARE_FILE };
