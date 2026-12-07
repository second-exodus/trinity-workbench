'use strict';

/**
 * platform-mock.js — the stand-in for the platform server (Attrappe) until one is connected.
 *
 * It answers requests the way the server will, after plattform-vertrag/openapi.json, from the
 * examples in plattform-vertrag/beispiele/: a made-up company with a few projects. The tests
 * check every answer against the contract, so the mock cannot drift from what the server
 * must deliver. A report (PUT) is answered but kept nowhere — the mock never stores anything.
 *
 * Operations of a later step (x-stand "geruest" in the contract) and writing ones (submitting, deciding, taking
 * over) answer 501 not-built. Since 1.10 two open submissions with their diffs and the news come from the examples.
 */

const fs = require('node:fs');
const path = require('node:path');

const DIR = path.join(__dirname, '..', '..', 'plattform-vertrag', 'beispiele');
const read = name => JSON.parse(fs.readFileSync(path.join(DIR, name), 'utf8'));

const ok = body => ({ status: 200, body });
const fail = (status, error) => ({ status, body: { error } });

function projects() {
  return read('projects.json').projects.slice().sort((a, b) => String(b.addedAt).localeCompare(String(a.addedAt)));
}

// K3: the catalogue — a topic takes its sub-topics in; the list leaves out the version chain (the item has it)
function items({ q = '', kind = '', topic = '', sort = 'taken', project = '' } = {}) {
  const words = String(q).toLowerCase().split(/\s+/).filter(Boolean);
  const hit = i => (!kind || i.kind === kind) && (!project || i.project === project) && (!topic || i.topic === topic || i.topic.startsWith(topic + '/'))
    && words.every(w => [i.id, i.name, i.description, i.topic].join(' ').toLowerCase().includes(w));
  const by = sort === 'new' ? (a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt))
    : (a, b) => b.counts.taken - a.counts.taken || a.name.localeCompare(b.name);
  // Reden A: the examples carry no votes: Beliebt goes by taken, Umstritten is empty
  if (sort === 'disputed') return [];
  return read('items.json').items.filter(hit).sort(by).map(({ versions, ...i }) => i);
}

// D: Gewerke = the top level of the topic tree; who belongs says people.json (trades)
function trades() {
  const people = read('people.json').people;
  return read('topics.json').topics.map(t => ({ id: t.id, name: t.name, people: people.filter(p => (p.trades || []).includes(t.id)).length }));
}

// 1.28: an example's files: what dateien.json holds for it, else one main file made from its description; a suite
// holds its parts under <kind>/<name>/; the pictures and videos of the version stand beside them
const MAIN_FILE = { skills: 'SKILL.md', agents: 'AGENT.md', rules: 'RULES.md', conventions: 'CONVENTION.md', hooks: 'HOOK.md' };
function ownFiles(item) {
  const all = read('dateien.json');
  const name = item.id.split('/')[1];
  return all[item.id] || { [MAIN_FILE[item.kind] || 'README.md']: `# ${item.name}\n\n${item.description || name}\n` };
}
function exampleFiles(item, version) {
  const out = {};
  const add = (prefix, files) => { for (const [p, text] of Object.entries(files)) out[prefix + p] = { size: Buffer.byteLength(text), text }; };
  if (item.kind === 'suites') {
    const items = read('items.json').items;
    for (const p of item.parts || []) add(`${p.kind}/${p.name}/`, ownFiles(items.find(i => i.id === `${p.kind}/${p.name}`) || { id: `${p.kind}/${p.name}`, kind: p.kind, name: p.title || p.name }));
  } else add('', ownFiles(item));
  for (const m of version.media || []) out[m.file] = { size: m.size };
  return out;
}

// 1.51 A16: the example of the page „Runner“ (made up, like everything here)
function RUNNERS() {
  const now = Date.now(), ago = min => new Date(now - min * 60000).toISOString();
  const can = (programs, mcp, keys) => ({ programs, mcp, keys });
  const by = { id: 'demo', name: 'Demo' };
  const run = (id, agent, project, status, trigger, target, extra = {}) => ({ id, project, agent, status, trigger, test: false, by, target, needs: can(['claude'], [], []), created: ago(extra.min || 2), files: [], ...extra });
  return {
    groups: [{ id: 'support', runners: 2 }, { id: 'tests', runners: 1 }],
    runners: [
      { id: 'r1', name: 'team-rechner-01', group: 'support', owner: 'Server im Büro', can: can(['claude', 'codex'], ['mail', 'azure-devops'], ['AZDO_TOKEN']), state: 'busy', seen: ago(0), run: 'ex-1', created: ago(9000), usedBy: [{ project: 'kundenportal', agent: 'support-fehler' }, { project: 'shop', agent: 'shop-bestellung' }] },
      { id: 'r2', name: 'team-rechner-02', group: 'support', owner: 'Server im Büro', can: can(['claude'], ['mail', 'azure-devops'], ['AZDO_TOKEN']), state: 'free', seen: ago(0), created: ago(9000), usedBy: [{ project: 'kundenportal', agent: 'support-fehler' }, { project: 'shop', agent: 'shop-bestellung' }] },
      { id: 'r3', name: 'build-agent-03', group: 'tests', owner: 'CI-Maschine', can: can(['claude'], ['playwright'], []), state: 'off', seen: ago(180), created: ago(20000), usedBy: [{ project: 'kasse', agent: 'test-reviewer' }] },
    ],
    runs: [
      run('ex-1', 'support-fehler', 'kundenportal', 'running', { kind: 'source', spec: 'postfach:neu' }, { group: 'support' }, { started: ago(2), ranOn: 'team-rechner-01' }),
      run('ex-2', 'test-reviewer', 'kasse', 'queued', { kind: 'schedule', spec: 'daily 07:00' }, { group: 'tests' }, { waiting: 'busy', min: 40 }),
      run('ex-3', 'shop-bestellung', 'shop', 'done', { kind: 'webhook' }, { group: 'support' }, { started: ago(65), finished: ago(61), ranOn: 'team-rechner-02', summary: 'Bestellung 4711 geprüft', min: 66 }),
    ],
    admin: false,
  };
}

/** One request as the server would get it: method, path below /api/v1, optional body and query. */
function request(method, pathname, { body, query = {} } = {}) {
  const m = String(method).toUpperCase();
  const parts = String(pathname).replace(/^\/+|\/+$/g, '').split('/');
  if (m === 'GET' && pathname === '/about') return ok(read('about.json'));
  // 1.48: the example company has no cover; changing it is for the admin, the example person changes nothing
  // 1.50: no example project shares its knowledge; sharing is for a project's team, not the example person
  if (pathname === '/knowledge') return m === 'GET' ? ok({ projects: [] }) : fail(405, 'method');
  if (pathname === '/knowledge/search') return m !== 'GET' ? fail(405, 'method') : String(query.q || '').trim() ? ok({ hits: [] }) : fail(400, 'invalid');
  if (parts[0] === 'projects' && parts[2] === 'knowledge') return m === 'GET' ? fail(404, parts.length === 3 ? 'not-shared' : 'missing') : ['PUT', 'DELETE'].includes(m) ? fail(403, 'not-in-team') : fail(405, 'method');
  // 1.49: the example company has no company design either; setting it is for the admin
  if (pathname === '/design' || pathname.startsWith('/design/')) return m === 'GET' ? fail(404, 'missing') : ['PUT', 'DELETE'].includes(m) && pathname === '/design' ? fail(403, 'not-admin') : fail(405, 'method');
  // 1.66: nor a mascot of its own (everyone sees the built-in one); setting it is for the admin
  if (pathname === '/mascot' || pathname.startsWith('/mascot/')) return m === 'GET' ? fail(404, 'missing') : ['PUT', 'DELETE'].includes(m) && pathname === '/mascot' ? fail(403, 'not-admin') : fail(405, 'method');
  if (pathname === '/cover') return m === 'GET' ? fail(404, 'missing') : ['PUT', 'DELETE'].includes(m) ? fail(403, 'not-admin') : fail(405, 'method');
  // 1.51 A16: made-up runners and runs, so the page „Runner“ shows what it is for; the example person changes nothing
  if (pathname === '/runners') return m === 'GET' ? ok(RUNNERS()) : fail(405, 'method');
  if (parts[0] === 'runners') return m === 'POST' || m === 'DELETE' ? fail(403, 'not-admin') : fail(405, 'method');
  if (parts[0] === 'agent-runs') return m === 'GET' ? fail(404, 'missing') : fail(403, 'not-in-team');
  if (parts[0] === 'projects') {
    // A15: deterministic examples; writes are previews and do not persist.
    if (parts[2] === 'pages' || parts[2] === 'runs') {
      if (!projects().some(p => p.id === parts[1])) return fail(404, 'missing');
      const by = { id: 'demo', name: 'Demo' }, at = '2026-11-16T10:00:00Z';
      const page = { id: parts[3] || 'handbuch', parent: null, title: 'Handbuch', kind: 'seite', order: 0, version: 1, by, at };
      const full = { ...page, body: '# Handbuch', schema: null, viewers: [], editor: null };
      if (parts[2] === 'runs') {
        if (m === 'GET' && parts.length === 3) return ok({ runs: [] });
        if (m === 'PUT' && parts.length === 4) return { status: 201, body: { ...body, id: parts[3], by, at } };
      } else {
        if (m === 'GET' && parts.length === 3) return ok({ pages: [page] });
        if (m === 'GET' && parts.length === 4) return ok(full);
        if (m === 'PUT' && parts.length === 4) return { status: 201, body: { ...full, ...body, schema: body?.schema || (body?.kind === 'datenbank' ? { fields: [], views: [] } : null), version: (body?.version || 0) + 1 } };
        if (m === 'DELETE' && (parts.length === 4 || parts.length === 6)) return { status: 204, body: null };
        if (parts[4] === 'view' && m === 'POST') return ok({ viewers: [by], editor: body?.editing ? by : null });
        if (parts[4] === 'entries') {
          if (m === 'GET' && parts.length === 5) return ok({ entries: [] });
          if (m === 'PUT' && parts.length === 6) return { status: 201, body: { id: parts[5], title: '', body: '', fields: {}, ...body, version: (body?.version || 0) + 1, by, at, overwrote: [] } };
        }
      }
      return fail(405, 'method');
    }
    // 1.29: the examples' overview pictures are pictures of shared items
    if (parts.length === 3 && parts[2] === 'cover') {
      const pics = { kundenportal: 'skills/e2e-review/v3/media/03-was-geprueft-wird.webp', zahlungsportal: 'skills/release-notes/v2/media/01-aus-23-commits.webp' };
      const p = projects().find(x => x.id === parts[1]);
      if (m === 'GET') return p && p.cover ? { status: 200, body: null, media: p.cover, file: path.join(DIR, 'medien', ...pics[parts[1]].split('/')) } : fail(404, 'missing');
    }
    // A7 (1.12): two projects one does not see but may knock at
    if (parts.length === 1 && m === 'GET') return ok({ projects: projects(), locked: read('locked.json').locked });
    // A7: the access of a project: the whole company sees it, joining on request; its people from the git history are
    // the team, the first one its operator; the example person changes nothing
    if (parts.length === 3 && parts[2] === 'access' && m === 'GET') {
      const p = projects().find(x => x.id === parts[1]);
      const people = read('people.json').people;
      const members = (p ? p.people || [] : []).map((name, i) => {
        const known = people.find(x => x.name === name);
        return { person: known ? known.id : name.toLowerCase().replace(/[^a-z0-9]+/g, '-'), name, role: i === 0 ? 'operator' : 'redpill', state: 'member' };
      });
      const items = read('items.json').items.filter(i => i.project === parts[1]);
      return ok({
        access: { visibility: 'company', groups: [], join: 'request' }, members, mayChange: false,
        // D: the Gewerke (top level of the topic tree) stand next to the own groups, with how many belong
        groups: [...trades().map(t => ({ id: 'trade:' + t.id, name: t.name, kind: 'trade', people: t.people })), { id: 'frontend', name: 'Frontend', kind: 'group', people: 3 }, { id: 'qa', name: 'QA', kind: 'group', people: 2 }], roleNames: {},
        grants: items.map(i => ({ item: i.id, grant: 'company' })),
      });
    }
    // A8 A3 A9 (1.13): the board, the chat and a running call of one example project; changing needs a server
    if (parts.length === 3 && m === 'GET' && ['board', 'chat', 'calls'].includes(parts[2])) {
      if (!projects().some(p => p.id === parts[1])) return fail(404, 'missing');
      if (parts[2] === 'board') return ok(read('board.json')[parts[1]] || { project: parts[1], flows: [], kinds: [], tasks: [], ops: [], mayChange: false });
      if (parts[2] === 'chat') return ok({ messages: read('chat.json')[parts[1]] || [], mayWrite: false });
      const c = read('calls.json');
      return ok({ calls: c.calls[parts[1]] || [], setup: c.setup });
    }
    if (parts.length === 2) {
      const found = projects().find(p => p.id === parts[1]);
      if (m === 'GET') return found ? ok(found) : fail(404, 'missing');
      // J: the hashes of the git addresses stay on the server, the answer does not carry them
      if (m === 'PUT') { const { peopleHashes, ...kept } = body || {}; return ok({ ...kept, id: parts[1], addedAt: found ? found.addedAt : new Date().toISOString() }); }
      if (m === 'DELETE') return found ? { status: 204, body: null } : fail(404, 'missing');
    }
  }
  if (m === 'GET' && pathname === '/topics') return ok(read('topics.json'));
  // D: the Gewerke with how many of the example people belong (from their profiles)
  if (m === 'GET' && pathname === '/trades') return ok({ trades: trades() });
  // K2 Prüfen and K6 (1.10): two open submissions the example person may decide, their diffs, and what happened
  if (m === 'GET' && pathname === '/submissions') {
    const { state = '', item = '', by = '' } = query;
    return ok({ submissions: read('submissions.json').submissions.filter(s => (!state || s.state === state) && (!item || s.item === item) && (!by || s.by === by)) });
  }
  if (m === 'GET' && parts[0] === 'submissions' && parts[2] === 'diff' && parts.length === 3) {
    const text = read('diffs.json')[parts[1]];
    return text ? { status: 200, body: text } : fail(404, 'missing');
  }
  // K5 (1.11): the people of the examples; who has the profile on shows what they shared (the versions with their
  // name), their projects (their name among the project's people), the topics in people.json, their news
  if (m === 'GET' && parts[0] === 'people' && parts.length <= 2) {
    const all = read('people.json').people;
    const items = read('items.json').items;
    const shape = (p, full) => {
      const mine = items.map(i => ({ i, versions: (i.versions || []).filter(v => v.by === p.name).map(v => v.version) })).filter(x => x.versions.length);
      const out = {
        id: p.id, name: p.name, role: p.role, ...(p.handle ? { handle: p.handle } : {}), visible: true, bio: p.bio || '', since: p.since,
        ...(p.trades && p.trades.length ? { trades: p.trades } : {}),
        projects: projects().filter(x => (x.people || []).includes(p.name)).map(x => x.id),
        submitted: mine.map(x => x.i.id), cares: p.cares || [],
        counts: { shared: mine.length, versions: mine.reduce((n, x) => n + x.versions.length, 0), taken: mine.reduce((n, x) => n + x.i.counts.taken, 0) },
        thumbs: mine.filter(x => x.i.cover).sort((a, b) => b.i.counts.taken - a.i.counts.taken).slice(0, 3).map(x => ({ item: x.i.id, ...x.i.cover })),
      };
      if (full) {
        out.shared = mine.map(({ i, versions }) => { const { versions: all, ...rest } = i; return { item: rest, versions }; });
        out.news = read('news.json').news.filter(n => n.person === p.id).slice(0, 20);
        if (p.about) out.about = p.about;
      }
      return out;
    };
    if (parts.length === 1) return ok({ people: all.map(p => (p.visible ? shape(p, false) : { id: p.id, name: p.name, role: p.role, ...(p.handle ? { handle: p.handle } : {}) })) });
    const p = all.find(x => x.id === parts[1]);
    return p && p.visible ? ok(shape(p, true)) : fail(404, 'missing');
  }
  if (m === 'GET' && pathname === '/news') {
    const { since = '', before = '', limit = 50, project = '' } = query;
    return ok({ news: read('news.json').news.filter(n => (!since || n.at > since) && (!before || n.at < before) && (!project || n.project === project)).slice(0, Math.min(Number(limit) || 50, 200)) });
  }
  // A3 (1.15): the project chats of the example person's projects (those with messages), newest first
  if (m === 'GET' && pathname === '/chats') {
    const all = read('chat.json');
    const chats = projects().filter(p => Array.isArray(all[p.id]) && all[p.id].length)
      .map(p => ({ project: p.id, name: p.name, last: all[p.id].slice().sort((a, b) => b.at.localeCompare(a.at))[0] }))
      .sort((a, b) => b.last.at.localeCompare(a.last.at));
    return ok({ chats });
  }
  if (m === 'GET' && pathname === '/items') return ok({ items: items(query) });
  // A1: a picture or video of a version lies in beispiele/medien/<kind>/<name>/v<N>/<file>; the answer names the file
  if (m === 'GET' && parts[0] === 'items' && parts[3] === 'versions' && parts[5] === 'media' && parts.length >= 7) {
    const found = read('items.json').items.find(i => i.id === parts[1] + '/' + parts[2]);
    const version = found && (found.versions || []).find(v => String(v.version) === parts[4]);
    const media = version && (version.media || []).find(x => x.file === parts.slice(6).join('/'));
    if (!media) return fail(404, 'missing');
    let file = path.join(DIR, 'medien', found.id, 'v' + version.version, ...media.file.split('/'));
    // a suite's pictures are its parts' own: they lie with the part (beispiele/medien/<part>/v<N>/media/)
    if (media.part && !fs.existsSync(file)) {
      const part = read('items.json').items.find(i => i.id === media.part);
      const rest = media.file.slice(media.part.length + 1).split('/');
      if (part) file = path.join(DIR, 'medien', part.id, 'v' + part.latest, ...rest);
    }
    return { status: 200, body: null, media, file };
  }
  // 1.28: the files of a version, to read before taking it over (beispiele/dateien.json)
  if (m === 'GET' && parts[0] === 'items' && parts[3] === 'versions' && parts[5] === 'files' && parts.length >= 6) {
    const found = read('items.json').items.find(i => i.id === parts[1] + '/' + parts[2]);
    const version = found && (found.versions || []).find(v => String(v.version) === parts[4]);
    if (!version) return fail(404, 'missing');
    const files = exampleFiles(found, version);
    if (parts.length === 6) return ok({ files: Object.entries(files).map(([p, f]) => ({ path: p, size: f.size })) });
    const f = files[parts.slice(6).map(decodeURIComponent).join('/')];
    if (!f) return fail(404, 'missing');
    const { size, text } = f, name = parts.slice(6).map(decodeURIComponent).join('/');
    return ok(text === undefined ? { path: name, size, binary: true } : { path: name, size, text });
  }
  // 1.23: the small picture of a card: the examples have none, a change is only answered
  if (parts[0] === 'items' && parts[3] === 'icon' && parts.length === 4) {
    if (m === 'GET') return { status: 404, body: { error: 'missing' } };
    if (m === 'DELETE') return { status: 204, body: null };
    if (m === 'PUT') {
      const buf = Buffer.from(String((body && body.data) || ''), 'base64');
      return ok({ icon: { hash: require('node:crypto').createHash('sha256').update(buf).digest('hex'), mime: String((body && body.mime) || ''), size: buf.length } });
    }
  }
  if (m === 'GET' && parts[0] === 'items' && parts.length === 3) {
    const found = read('items.json').items.find(i => i.id === parts[1] + '/' + parts[2]);
    return found ? ok(found) : fail(404, 'missing');
  }
  return fail(501, 'not-built');
}

module.exports = { request, DIR };
/** Stateful A15 stand-in for adapter tests; default request() keeps deterministic previews. */
function createA15({ now = () => Date.now() } = {}) {
  const projects = new Map();
  const clone = x => JSON.parse(JSON.stringify(x));
  return function a15(method, pathname, { body = {}, person = { id: 'demo', name: 'Demo' } } = {}) {
    const u = new URL(pathname, 'http://mock'), p = u.pathname.split('/').filter(Boolean), m = method.toUpperCase();
    if (p[0] !== 'projects' || !['pages', 'runs'].includes(p[2])) return request(method, u.pathname, { body });
    if (!projects.has(p[1])) projects.set(p[1], { pages: new Map(), entries: new Map(), runs: new Map(), views: new Map() });
    const s = projects.get(p[1]), at = new Date(now()).toISOString(), by = person;
    const answer = (status, value) => ({ status, body: value == null ? null : clone(value) });
    if (p[2] === 'runs') {
      if (m === 'GET') return answer(200, { runs: [...s.runs.values()].filter(r => !u.searchParams.has('days') || Date.parse(r.von) >= now() - Number(u.searchParams.get('days')) * 864e5) });
      const old = s.runs.get(p[3]); if (old && old.by.id !== by.id) return fail(403, 'forbidden');
      const r = { ...body, id: p[3], by, at }; s.runs.set(p[3], r); return answer(old ? 200 : 201, r);
    }
    const key = p[3], old = s.pages.get(key);
    function presence() {
      const views = s.views.get(key) || new Map();
      for (const [id, v] of views) if (now() - v.at >= 90000) views.delete(id);
      s.views.set(key, views);
      return { viewers: [...views.values()].filter(v => now() - v.at < 60000).map(v => v.person), editor: [...views.values()].find(v => v.editing && now() - v.at < 90000)?.person || null };
    }
    if (p.length === 3 && m === 'GET') return answer(200, { pages: [...s.pages.values()].map(({ body, schema, ...r }) => r) });
    if (p[4] === 'view' && m === 'POST') {
      if (!old) return fail(404, 'missing'); const r = presence();
      if (body.editing && r.editor && r.editor.id !== by.id) return answer(409, { error: 'editing', editor: r.editor });
      s.views.get(key).set(by.id, { person: by, at: now(), editing: !!body.editing }); return answer(200, presence());
    }
    if (p[4] === 'entries') {
      if (!old) return fail(404, 'missing'); if (old.kind !== 'datenbank') return fail(400, 'kind');
      if (!s.entries.has(key)) s.entries.set(key, new Map()); const rows = s.entries.get(key), eid = p[5], was = rows.get(eid);
      if (m === 'GET') return answer(200, { entries: [...rows.values()] });
      if (m === 'DELETE') { rows.delete(eid); return answer(204, null); }
      const overwrote = was && body.version !== undefined && body.version !== was.version ? Object.keys(body.fields || {}).filter(k => was.fields[k] !== body.fields[k]) : [];
      const r = { id: eid, title: '', body: '', fields: {}, ...was, ...body, fields: { ...was?.fields, ...body.fields }, version: (was?.version || 0) + 1, by, at };
      rows.set(eid, r); return answer(was ? 200 : 201, { ...r, overwrote });
    }
    if (m === 'GET') return old ? answer(200, { ...old, ...presence() }) : fail(404, 'missing');
    if (m === 'DELETE') {
      if (!old) return fail(404, 'missing'); const gone = new Set([key]); let n;
      do { n = gone.size; for (const r of s.pages.values()) if (gone.has(r.parent)) gone.add(r.id); } while (n !== gone.size);
      for (const id of gone) { s.pages.delete(id); s.entries.delete(id); s.views.delete(id); } return answer(204, null);
    }
    if (m === 'PUT') {
      if (old && body.version !== old.version) return answer(409, { error: 'conflict', page: { ...old, ...presence() } });
      const { editor } = presence(); if (body.body !== undefined && editor && editor.id !== by.id) return answer(409, { error: 'editing', editor });
      const r = { id: key, parent: null, title: '', kind: 'seite', body: '', schema: null, order: 0, ...old, ...body, version: (old?.version || 0) + 1, by, at };
      s.pages.set(key, r); return answer(old ? 200 : 201, { ...r, ...presence() });
    }
    return fail(405, 'method');
  };
}
module.exports.createA15 = createA15;
