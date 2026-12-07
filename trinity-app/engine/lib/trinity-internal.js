'use strict';

/**
 * trinity-internal for Trinity's MCP server (lib/trinity-mcp.js): the AI does on the platform what the person does on
 * its pages, through the same functions the routes /api/platform/* call (engine/ui.js) — nothing of its own.
 * The table of every action of the pages and its do here: docs/internal-mcp.md.
 *
 *   read(root, args)    trinity_internal (only reads): Projekte, Entdecken (items, also retired, topics, item with
 *                       versions and its pictures, files), Personen (and their pictures, Gewerke), Start (Prüfen, news,
 *                       diff, Erste Schritte), Teilen (what can be shared, the content check), Übernehmen (plan, taken,
 *                       an update file by file, updates), Zugang, Zusammenarbeit (board, chat, channels, direct chats,
 *                       unread, calls, calendar, the own busy calendar), Reden (votes, problems, notifications, topic
 *                       channels and their chat), Werkraum (state, consoles, Server-Workspaces), Einstellungen
 *                       (connection, sign-ins, privacy, my data, Team-Topf; for admins setup, people, protocol,
 *                       backups, invites as numbers, usage)
 *   share(root, args)   trinity_share: share, the pictures and videos of an own item and its card picture, take over
 *                       (with the AI's suggestion, an update file merged by the AI), accept or decline a submission
 *                       (declining needs a reason), retire an item, the own profile (also picture, name, Gewerke, git
 *                       addresses, delete), the project's picture, Zugang und Freigabe, the connection (address, sign
 *                       out, end a sign-in), the Team-Topf here, and the admin's Einstellungen (setup, privacy,
 *                       meetings, Gewerke, people blocked or anonymised, Team-Topf pools, a backup)
 *   team(root, args)    trinity_team: a card moved or made (and a failed change again or dropped, a sync now), write in
 *                       a channel, a direct chat or a topic channel, a channel, read up to here, reactions and votes,
 *                       notifications and bells, follow a topic, the own status, meetings (new, change, cancel, one of a
 *                       series, answer with a note), start a call (project room, people, a meeting's — the answer
 *                       names the place for trinity_show, puzzle call), in a call (ring more, decline, leave, a sign,
 *                       lead), after a call (summary, keep), stop a Server-Workspace
 *
 * Every answer is the function's own ({ ok, …, error? } or { source, …, error? }); an unknown do says which there are.
 * Left with the person (HUMAN: the answer names the place for trinity_show): secrets — the invite code, joining with a
 * code, signing in (OIDC), a Team-Topf key, the calendar subscription link, the address of one's own busy calendar —
 * and pushing („Branch teilen“). The AI may start a call (decided 2026-11-12); being in it with sound and picture (join,
 * signal, screen, mic and camera, agreeing to the transcript) happens in the browser, the person joins themselves.
 * Trinity's rules on the server (lib/trinity-rules.js there) have no ability of their own for calls: /calls/… and
 * /projects/…/calls count as admin (open only where admin is at least „ask“), a meeting's call (/meetings/…/join) as meeting.
 */

const fs = require('node:fs');
const path = require('node:path');
const platform = require('./platform');

const lib = name => require('./' + name);
const str = v => (v === undefined || v === null ? '' : String(v));
const list = v => (Array.isArray(v) ? v : typeof v === 'string' && v ? v.split(',').map(s => s.trim()).filter(Boolean) : []);
const obj = v => (v && typeof v === 'object' && !Array.isArray(v) ? v : {});

const READ = ['company', 'company-cover', 'company-design', 'runners', 'agent-runs', 'agent-run', 'project-puzzles', 'project-puzzle', 'knowledge-list', 'knowledge-read', 'knowledge-search', 'projects', 'project', 'items', 'item', 'files', 'file', 'media', 'icon', 'cover', 'photo', 'topics', 'people', 'person', 'trades', 'presence',
  'start', 'my-topics', 'first-steps', 'news', 'diff', 'shareable', 'share-check', 'taken', 'plan', 'take-files', 'updates', 'access',
  'board', 'chat', 'channels', 'direct', 'dchat', 'unread', 'calls', 'mycalls', 'meetings', 'meeting', 'freebusy', 'busy-calendar',
  'votes', 'problems', 'notifications', 'topic-channels', 'topic-channel', 'tchat',
  'werkraum', 'consoles', 'workspaces',
  'connection', 'check', 'sessions', 'privacy', 'my-data', 'pools',
  'settings', 'pool-settings', 'admin-people', 'audit', 'backups', 'invites', 'privacy-sheet', 'usage',
  'trinity-rules', 'project-trinity', 'my-trinity', 'trinity-chats', 'trinity-chat', 'github', 'refs', 'project-files', 'project-file'];
const SHARE = ['company-cover', 'company-design', 'runner-code', 'runner-remove', 'knowledge-share', 'share', 'template-file', 'media-add', 'media-remove', 'media-order', 'icon-push', 'suggest', 'take', 'merge', 'decide', 'item-state',
  'profile', 'photo', 'profile-delete', 'cover', 'access', 'member', 'remove', 'join', 'grant', 'release', 'stewards', 'steward-request', 'steward-decide',
  'connect', 'sign-out', 'session-end', 'pool',
  'settings', 'privacy', 'meet-settings', 'trade', 'block', 'anonymize', 'pool-settings', 'backup',
  'trinity-rules', 'project-trinity', 'send', 'give', 'trinity-chat-remove', 'trinity-chat-post',
  'github-take', 'github-refer', 'ref-remove', 'ref-decide', 'project-file-share', 'project-file-remove'];
const TEAM = ['op', 'op-again', 'sync', 'say', 'channel', 'dopen', 'read', 'react', 'vote', 'notifications', 'bell', 'test-mail', 'follow',
  'status', 'meeting', 'meeting-cancel', 'occurrence', 'respond', 'call', 'after', 'keep', 'workspace-stop', 'run-stop', 'run-answer', 'run-agent'];
// a call, what needs no sound and no picture of the person (lib/platform-work.js call): start one (as the start
// buttons do), and in a call the person is in
const CALL = ['start', 'ring', 'decline', 'leave', 'react', 'lead'];
const MEETING = /^m-[a-f0-9]{12}$/;

/**
 * Start a call as the start buttons of the pages do (ui/app/core/call.js enter): people → it rings for them (a direct
 * call); id of a meeting (m-…) → the meeting's call; else the room of the project id (empty = local), with channel and
 * task. The person counts as in it; joining with sound and picture stays theirs in the browser: the answer names the
 * place for trinity_show (puzzle call), where „Beitreten“ is one click. What the browser needs to connect (ICE with TURN
 * credentials, the media server's token, extension state) stays out of the AI's answer.
 */
async function startCall(root, a) {
  const people = list(a.people), id = str(a.id);
  const r = await lib('platform-work').call(root, people.length ? { action: 'people', to: people }
    : MEETING.test(id) ? { action: 'meeting', meeting: id }
      : { action: 'start', id: id || 'local', task: str(a.task), channel: str(a.channel) });
  if (!r.ok || !r.call) return r;
  return { ok: true, call: r.call, me: r.me, show: { tool: 'trinity_show', puzzle: 'call', id: r.call.id },
    detail: 'started; the person joins with sound and picture in the browser — open the call for them with trinity_show (puzzle call, id); the server keeps them in it 90 s without joining' };
}

/**
 * What stays with the person: a secret or pushing. The answer names the place to open with trinity_show
 * (puzzle settings, id), so the AI shows it instead of doing it.
 */
const HUMAN = {
  invite: 'internal/invite', 'join-code': 'internal/connection', 'sign-in': 'internal/connection', 'pool-key': 'internal/pool',
  'calendar-link': 'internal/calendar', 'busy-calendar-set': 'internal/calendar', 'share-branch': 'workbench/sharing',
};

const unknown = (tool, all, d) => (HUMAN[str(d)]
  ? { ok: false, error: 'human', show: { tool: 'trinity_show', puzzle: 'settings', id: HUMAN[str(d)] }, detail: `${tool}: "${str(d)}" is the person's (a secret or a push) — open the place with trinity_show` }
  : { ok: false, error: 'invalid', detail: `${tool}: do "${str(d)}" — one of ${all.join(', ')}` });

// a picture as an image the AI can see (svg and videos only by their file)
const IMAGE_MAX = 4 * 1024 * 1024;
function mediaOf(file, mime) {
  const out = { ok: true, file, mime };
  try {
    if (/^image\/(png|jpeg|gif|webp)$/.test(mime) && fs.statSync(file).size <= IMAGE_MAX) out.image = `data:${mime};base64,${fs.readFileSync(file).toString('base64')}`;
  } catch { /* the path is enough */ }
  return out;
}
const picture = r => (r && r.file ? mediaOf(r.file, r.mime) : { ok: false, error: (r && r.error) || 'missing' });

// someone's picture: the hash from the list of people (the picture counts also while the profile is off) when not given
const hashOf = ph => (ph && typeof ph === 'object' ? str(ph.hash) : typeof ph === 'string' ? ph : '');
async function photoOf(root, id, hash) {
  let h = hash;
  if (!h) {
    const all = await lib('platform-people').list(root);
    const p = (all.people || []).find(x => x.id === id) || (all.me && all.me.id === id ? all.me : null);
    h = p ? hashOf(p.photo) : '';
    if (!h) { const one = await lib('platform-people').person(root, id); h = hashOf(one.person && one.person.photo); }
    if (!h) return { error: all.error || 'missing' };
  }
  return lib('platform-people').photo(root, id, h);
}

/** trinity_internal: everything one sees on trinity-internal; nothing changes. */
async function read(root, a = {}) {
  const id = str(a.id);
  switch (a.do) {
    case 'usage': return platform.usage(root);
    // 1.48: the company at the top of the start (name, cover, numbers) and its cover's picture
    case 'company': return platform.company(root);
    // 1.51 A16: the page „Runner“ — groups, runners, the queue of agent runs
    case 'runners': return lib('platform-runners').overview(root);
    // 1.52 A16: a project's agents and runs from every place (id: the project, or local), one run with its report and steps
    case 'agent-runs': return lib('platform-agent-runs').project(root, id || 'local');
    case 'agent-run': return lib('platform-agent-runs').run(root, str(a.run || id));
    // a colleague's project, only to read (as internal › Projekt › Puzzles): kind = a nav id (agents, bgAgents, prompts,
    // secrets — names only —, vaults, agentTeams, formats, storages, pfc, skills, rules …), item = one of them
    case 'project-puzzles': return lib('platform-puzzles').list(root, id, str(a.kind));
    case 'project-puzzle': return lib('platform-puzzles').item(root, id, str(a.kind), str(a.item));
    case 'company-cover': return picture(await platform.companyCover(root));
    // 1.50: Wissen je Projekt — without id the projects that share; with id (or local) one project's list; a file; a search
    case 'knowledge-list': return id ? lib('platform-knowledge').list(root, id) : lib('platform-knowledge').all(root);
    case 'knowledge-read': return lib('platform-knowledge').read(root, id || 'local', str(a.file));
    case 'knowledge-search': return lib('platform-knowledge').search(root, { q: str(a.q), project: str(a.project || id), limit: a.limit });
    // 1.49: the company design (Firmendesign), as kept here after a look at the server
    case 'company-design': return lib('platform-design').info(root);
    case 'projects': return platform.projects(root, platform.reportOpts(root));
    case 'project': { const p = await platform.project(root, id || 'local', platform.reportOpts(root)); return p ? { ok: true, project: p } : { ok: false, error: 'missing' }; }
    case 'items': return platform.items(root, { q: a.q, kind: a.kind, topic: a.topic, sort: a.sort, project: a.project, retired: a.retired === true ? '1' : '' });
    case 'item': return platform.item(root, id);
    case 'files': return platform.itemFiles(root, id, str(a.version));
    case 'file': return platform.itemFile(root, id, str(a.version), str(a.file));
    case 'media': { const r = await platform.media(root, id, str(a.version), str(a.file)); return r.file ? mediaOf(r.file, r.mime) : { ok: false, error: r.error }; }
    case 'icon': return picture(await platform.icon(root, id));
    case 'cover': return picture(await platform.projectCover(root, id || 'local'));
    case 'photo': return picture(await photoOf(root, id, str(a.file)));
    case 'topics': return platform.topics(root);
    case 'people': return lib('platform-people').list(root);
    case 'person': return lib('platform-people').person(root, id);
    case 'trades': return lib('platform-people').trades(root);
    case 'presence': return platform.presence(root);
    case 'start': return lib('platform-start').start(root);
    // 1.57: the topics the person looks after (Prüfungen › Deine Themen)
    case 'my-topics': return (async () => { const s = await lib('platform-start').start(root); return { topics: s.topics || [], requested: s.requested || [], allTopics: s.allTopics || [], ...(s.error ? { error: s.error } : {}) }; })();
    case 'first-steps': return lib('platform-start').firstSteps(root);
    case 'news': return lib('platform-start').news(root, str(a.before));
    case 'diff': return lib('platform-start').diff(root, id);
    case 'shareable': return lib('platform-share').shareable(root);
    case 'share-check': return lib('platform-share').check(root, (Array.isArray(a.items) ? a.items : []).map(i => ({ kind: str(i && i.kind), name: str(i && i.name) })));
    case 'taken': return { taken: lib('platform-take').taken(root) };
    case 'plan': return lib('platform-take').plan(root, id);
    case 'take-files': return lib('platform-take-files').files(root, id);
    case 'updates': return lib('platform-take-files').updates(root);
    case 'access': return lib('platform-access').get(root, id || 'local');
    case 'board': return lib('platform-work').board(root, id || 'local');
    case 'chat': return lib('platform-work').chat(root, id || 'local', str(a.before), str(a.channel));
    case 'channels': return lib('platform-work').channels(root, id || 'local');
    case 'direct': return lib('platform-work').direct(root);
    case 'dchat': return lib('platform-work').directChat(root, str(a.dm), str(a.before));
    case 'unread': return lib('platform-work').unread(root);
    case 'calls': return lib('platform-work').calls(root, id || 'local');
    case 'mycalls': return lib('platform-work').myCalls(root);
    case 'meetings': return lib('platform-work').meetings(root, str(a.from), str(a.to));
    case 'meeting': return lib('platform-work').meeting(root, id);
    case 'freebusy': return lib('platform-work').freeBusy(root, list(a.people).join(','), str(a.from), str(a.to));
    case 'busy-calendar': return lib('platform-work').busyCalendar(root);
    case 'votes': return lib('platform-reden').votes(root, id);
    case 'problems': return lib('platform-reden').problems(root);
    case 'notifications': return lib('platform-reden').notifications(root);
    case 'topic-channels': return lib('platform-reden').topicChannels(root);
    case 'topic-channel': return lib('platform-reden').topicChannel(root, str(a.topic));
    case 'tchat': return lib('platform-reden').topicChat(root, str(a.topic), str(a.before));
    case 'werkraum': return lib('platform-werkraum').state(root, id || 'local');
    case 'consoles': return lib('platform-werkraum').consoles(root);
    case 'workspaces': return lib('platform-werkraum').workspaces(root, id || 'local');
    case 'connection': return platform.state(root);
    case 'check': return platform.check(str(a.url));
    case 'sessions': return platform.sessions(root);
    case 'privacy': return platform.privacy(root);
    case 'pools': return platform.pools(root);
    case 'settings': return platform.settings(root);
    case 'pool-settings': return platform.poolSettings(root);
    case 'admin-people': return platform.adminPeople(root);
    case 'audit': return platform.audit(root, str(a.before), Number.isInteger(a.limit) ? a.limit : 100, str(a.kind));
    case 'backups': return platform.backups(root);
    case 'invites': return platform.invites(root);
    // 1.36: what Trinity may do: the company's rule, a project's (id), what applies to me now (project)
    case 'trinity-rules': return platform.trinityRules(root);
    case 'project-trinity': return platform.projectTrinity(root, id || 'local');
    case 'my-trinity': return platform.myTrinity(root, str(a.project));
    // 1.38: the person's chats with Trinity in the internal (scope me, a project, local), and one (id)
    case 'trinity-chats': return platform.trinityChats(root, str(a.scope));
    case 'trinity-chat': return platform.trinityChat(root, id);
    // 1.41 (S3): what lies at a GitHub address (url), with licence, skill check and what may be done; the references
    case 'github': return lib('github-source').read(root, str(a.url));
    case 'refs': return lib('github-source').refs(root, { q: str(a.q), topic: str(a.topic) });
    // Thema D (lib/platform-files.js): the project's file store — the list, and one file fetched into a cache to read
    case 'project-files': return lib('platform-files').list(root, id || 'local');
    case 'project-file': { const r = await lib('platform-files').fetchTo(root, { url: str(a.url), file: str(a.file) }); return r.ok ? { ...mediaOf(r.path, r.mime), ...r } : r; }
    // Meine Daten and the admin's Datenschutz-Blatt: what the download buttons save, as the answer
    case 'my-data': case 'privacy-sheet': {
      const r = await platform.rawGet(root, a.do === 'my-data' ? '/me/data' : '/admin/privacy-sheet');
      if (r.status !== 200) return { ok: false, error: !r.status ? 'unreachable' : r.status === 401 ? 'sign-in' : r.status === 403 ? 'not-admin' : (r.body && r.body.error) || 'server' };
      return a.do === 'my-data' ? { ok: true, data: r.body } : { ok: true, text: r.text };
    }
    default: return unknown('trinity_internal', READ, a.do);
  }
}

// a file to add as a picture or video: { name, data (base64) } as the page sends it, or { path } of a file in the project
function fileOf(root, f) {
  if (!f || typeof f !== 'object') return null;
  if (typeof f.data === 'string') return { name: str(f.name), data: f.data, ...(f.mime ? { mime: str(f.mime) } : {}) };
  const abs = lib('platform-take').safeTarget(root, f.path);
  if (!abs || !fs.existsSync(abs) || !fs.statSync(abs).isFile()) return { name: str(f.name || f.path), data: '' };
  return { name: str(f.name) || path.basename(abs), data: fs.readFileSync(abs).toString('base64') };
}
// one picture (profile, project): { mime, data } from the first of files, the type by its name when not given
const MIME = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.gif': 'image/gif', '.avif': 'image/avif', '.svg': 'image/svg+xml' };
function pictureOf(root, a) {
  if (a.remove === true) return { remove: true };
  const f = fileOf(root, (Array.isArray(a.files) ? a.files : [])[0]);
  if (!f) return {};
  return { mime: f.mime || MIME[path.extname(f.name).toLowerCase()] || '', data: f.data };
}
// the pool settings go whole to the server: what is left out stays as it is
const poolOf = p => ({ id: str(p.id), name: str(p.name), provider: str(p.provider), limitDayPerson: p.limitDayPerson ?? null, limitMonth: p.limitMonth ?? null, members: Array.isArray(p.members) ? p.members.map(String) : [] });

/** trinity_share: Teilen, Medien, Übernehmen, Prüfen, Profil, Zugang und Freigabe, Verbindung, Einstellungen. */
async function share(root, a = {}) {
  const id = str(a.id);
  const pa = () => lib('platform-access');
  switch (a.do) {
    case 'share': return lib('platform-share').submit(root, {
      mode: ['suite', 'template'].includes(a.mode) ? a.mode : 'single', items: (Array.isArray(a.items) ? a.items : []).map(i => ({ kind: str(i && i.kind), name: str(i && i.name) })),
      topic: a.topic, title: a.title, description: a.description, ...(Array.isArray(a.baseline) ? { baseline: a.baseline } : {}),
      ...(Array.isArray(a.answers) ? { answers: a.answers.map(str) } : {}),
    });
    // Setup-Vorlage as a file (lib/setup-template.js), the same one the share screen saves with target „Datei“
    case 'template-file': return lib('setup-vorlage').exportFile(root, {
      title: a.title, description: a.description, topic: a.topic, items: (Array.isArray(a.items) ? a.items : []).map(i => ({ kind: str(i && i.kind), name: str(i && i.name) })),
      ...(Array.isArray(a.answers) ? { answers: a.answers.map(str) } : {}),
    });
    case 'media-add': return lib('platform-media').add(root, str(a.kind), str(a.name), (Array.isArray(a.files) ? a.files : []).map(f => fileOf(root, f)).filter(Boolean));
    case 'media-remove': return lib('platform-media').remove(root, str(a.kind), str(a.name), str(a.file));
    case 'media-order': return lib('platform-media').arrange(root, str(a.kind), str(a.name), Array.isArray(a.order) ? a.order : []);
    // „Bild aktualisieren“: only the card picture of a shared item, no new version
    case 'icon-push': return lib('platform-share').pushIcon(root, { kind: str(a.kind), name: str(a.name) });
    case 'suggest': return lib('platform-take-ai').suggest(root, id, { connection: str(a.connection) });
    case 'take': return lib('platform-take').take(root, id, { parts: obj(a.parts) });
    // „Mischen (KI)“ for one file of an update (take-files): the merged text for the preview, nothing written
    case 'merge': return lib('platform-take-files').mergeAi(root, id, str(a.key), str(a.rel), { connection: str(a.connection) });
    case 'decide': return lib('platform-start').decide(root, id, a.accept === true, str(a.note));
    case 'item-state': return platform.itemState(root, id, str(a.state), str(a.successor));
    case 'profile': return lib('platform-people').saveProfile(root, {
      ...(typeof a.visible === 'boolean' ? { visible: a.visible } : {}), ...(typeof a.bio === 'string' ? { bio: a.bio } : {}),
      ...(typeof a.displayName === 'string' ? { displayName: a.displayName } : {}), ...(typeof a.about === 'string' ? { about: a.about } : {}),
      ...(Array.isArray(a.trades) ? { trades: a.trades } : {}), ...(Array.isArray(a.gitAddresses) ? { gitAddresses: a.gitAddresses } : {}),
    });
    case 'photo': return lib('platform-people').photoSet(root, pictureOf(root, a));
    case 'profile-delete': return platform.profileDelete(root);
    case 'cover': return platform.coverSet(root, pictureOf(root, a));
    case 'company-cover': return platform.companyCoverSet(root, pictureOf(root, a));   // 1.48: admin only
    // 1.50: share this project's knowledge — items: the Doku-Typen (folder names); none given: bring it up to date; remove: true ends it
    // 1.51 A16 (admin): a one-time code for a runner of a group; a runner signs out
    case 'runner-code': return lib('platform-runners').code(root, str(a.group || id));
    case 'runner-remove': return lib('platform-runners').remove(root, id);
    case 'knowledge-share': return lib('platform-knowledge').share(root, a.remove === true ? { remove: true } : Array.isArray(a.items) && a.items.length ? { types: a.items.map(x => (typeof x === 'string' ? x : str(x && (x.id || x.name)))) } : {});
    // 1.49: admin only. id me/<id> or team/<id>: an own design; settings { type, version, color } with name: a template;
    // settings as a design.json: only its settings; remove: true
    case 'company-design': {
      const s = obj(a.settings);
      return lib('platform-design').set(root, a.remove === true ? { remove: true } : id ? { from: id } : typeof s.type === 'string' ? { template: s, name: str(a.name) } : { def: s, name: str(a.name) });
    }
    case 'access': {
      // what is left out stays as it is (the page sends the whole access with one part changed)
      const now = await pa().get(root, id || 'local');
      if (now.error) return { ok: false, error: now.error };
      const was = now.access || {};
      return pa().setAccess(root, id || 'local', { visibility: a.visibility || was.visibility, groups: Array.isArray(a.groups) ? a.groups : was.groups || [], join: a.join || was.join });
    }
    case 'member': return pa().setMember(root, id || 'local', a.person, a.role);
    case 'remove': return pa().removeMember(root, id || 'local', str(a.person));
    case 'join': return pa().join(root, id);
    case 'grant': return pa().setGrant(root, str(a.item), a.grant);
    // 1.57: who publishes what the project shares (Operator); who looks after a topic and whether it asks for review
    case 'release': {
      const now = await pa().get(root, id || 'local');
      if (now.error) return { ok: false, error: now.error };
      const was = now.release || { mode: 'now', fourEyes: false };
      return pa().setRelease(root, id || 'local', { mode: a.release || was.mode, fourEyes: typeof a.fourEyes === 'boolean' ? a.fourEyes : was.fourEyes });
    }
    // 1.58: ask to look after a topic; accept or decline (person, accept) someone who asked
    case 'steward-request': return lib('platform-start').requestSteward(root, str(a.topic));
    case 'steward-decide': return lib('platform-start').decideSteward(root, str(a.topic), str(a.person), a.accept === true);
    case 'stewards': return lib('platform-start').setStewards(root, str(a.topic), Array.isArray(a.stewards) ? a.stewards : [], typeof a.review === 'boolean' ? a.review : undefined);
    // Einstellungen › Verbindung: the address (empty disconnects); signing in with a code or the company account is the person's
    case 'connect': return platform.connect(root, str(a.url));
    case 'sign-out': return platform.signOut(root, { everywhere: a.everywhere === true });
    case 'session-end': return platform.endSession(root, id);
    // Team-Topf: Claude Code here on a pool until tonight, or back to the own access (pool empty)
    case 'pool': return platform.usePool(root, a.pool ? str(a.pool) : null);
    // the admin's Einstellungen: left out stays as it is
    case 'settings': {
      const now = await platform.settings(root);
      if (!now.ok) return now;
      return platform.saveSettings(root, { ...now.settings, ...obj(a.settings) });
    }
    case 'privacy': return platform.privacySave(root, obj(a.settings));
    case 'meet-settings': return lib('platform-work').saveMeetSettings(root, obj(a.settings));
    case 'trade': return lib('platform-people').setTrade(root, id, Array.isArray(a.members) ? a.members : []);
    case 'block': return platform.adminBlock(root, str(a.person), a.blocked !== false);
    case 'anonymize': return platform.adminAnonymize(root, str(a.person));
    case 'pool-settings': {
      const now = await platform.poolSettings(root);
      if (!now.ok) return now;
      const was = obj(now.settings), given = obj(a.settings);
      return platform.savePoolSettings(root, {
        pools: (Array.isArray(given.pools) ? given.pools : Array.isArray(was.pools) ? was.pools : []).map(poolOf),
        prices: obj(given.prices || was.prices), currency: str(given.currency ?? was.currency ?? 'EUR'),
      });
    }
    case 'backup': return platform.runBackup(root);
    // 1.36: Trinity's rules; the server refuses the AI here while its admin ability is "no"
    // 1.37: Puzzles schicken — an item (id, or kind and name of this project's puzzle) to people, project chats, topic
    // channels; not shared yet: upload true puts it up only for the people it goes to; give: to single people besides
    case 'send': return lib('platform-work').sendItem(root, { id: a.id, kind: a.kind, name: a.name, to: Array.isArray(a.to) ? a.to : [], text: a.text, upload: a.upload === true });
    case 'give': return lib('platform-work').give(root, id, list(a.people));
    // 1.38: remove one of the person's chats with Trinity; an answer of it into the project's chat (message: its place)
    case 'trinity-chat-remove': return platform.removeTrinityChat(root, id);
    // 1.41 (S3): a skill from GitHub with a free licence into the brain (url); else a reference in the catalogue (url, topic)
    case 'github-take': return lib('github-source').take(root, str(a.url));
    case 'github-refer': return lib('github-source').refer(root, str(a.url), { topic: str(a.topic) });
    case 'project-file-share': return lib('platform-files').share(root, id || 'local', str(a.file), str(a.fileShare));
    case 'project-file-remove': return lib('platform-files').remove(root, id || 'local', str(a.file));
    case 'ref-remove': return lib('github-source').removeRef(root, id);
    case 'ref-decide': return lib('github-source').decideRef(root, id, a.accept === true);
    case 'trinity-chat-post': return platform.postTrinityAnswer(root, id, Number.isInteger(a.message) ? a.message : -1, str(a.channel));
    case 'trinity-rules': return platform.saveTrinityRules(root, { pool: a.pool, roles: obj(a.roles) });
    case 'project-trinity': return platform.saveProjectTrinity(root, id || 'local', { pool: a.pool, roles: obj(a.roles) });
    default: return unknown('trinity_share', SHARE, a.do);
  }
}

/** trinity_team: Zusammenarbeit im Projekt — Aufgaben, Chat, Reden, Lesestand, Status, Termine, im Call, nach dem Call. */
async function team(root, a = {}) {
  const id = str(a.id);
  const pw = () => lib('platform-work');
  const pr = () => lib('platform-reden');
  switch (a.do) {
    case 'op': return pw().op(root, id || 'local', { op: a.op, task: a.task, step: a.step, title: a.title, kind: a.kind, flow: a.flow });
    // a board change that failed: again, or dropped
    case 'op-again': return pw().opAgain(root, id || 'local', str(a.opId), a.how === 'discard' ? 'discard' : 'retry');
    case 'sync': return pw().sync(root);
    case 'say':
      if (a.dm) return pw().sayDirect(root, str(a.dm), a.text, a.item ? str(a.item) : '');
      if (a.topic) return pr().sayTopic(root, str(a.topic), a.text, a.item ? str(a.item) : '');
      return pw().say(root, id || 'local', a.text, str(a.channel), a.item ? str(a.item) : '');
    case 'channel': return pw().createChannel(root, id || 'local', a.name, a.about);
    case 'dopen': return pw().openDirect(root, list(a.people));
    case 'read': return pw().markRead(root, a.dm ? { dm: a.dm, at: a.at } : a.topic ? { topic: a.topic, at: a.at } : { id: id || 'local', channel: a.channel, at: a.at });
    case 'react': return pr().react(root, str(a.message), str(a.emoji));
    // „Hilft“ or „Probleme“ (with text) on a shared item; vote empty takes mine back
    case 'vote': return a.vote ? pr().vote(root, str(a.item), str(a.vote), str(a.text)) : pr().unvote(root, str(a.item));
    case 'notifications': {
      // what is left out stays as it is (the page sends all of it)
      const cur = await pr().notifications(root);
      if (!cur.ok) return cur;
      const { mail, ...was } = cur.settings || {}, given = obj(a.settings);
      return pr().saveNotifications(root, { ...was, ...given, events: { ...obj(was.events), ...obj(given.events) } });
    }
    case 'bell': return pr().bell(root, str(a.conv), a.on !== false);
    case 'test-mail': return pr().testMail(root, str(a.to));
    case 'follow': return pr().follow(root, str(a.topic), a.on !== false);
    case 'status': {
      // as the person's status menu: off stops showing; anything else shows (switched on first) with that status
      if (a.status === 'off') return platform.setPresence(root, false);
      if (!lib('sharing').loadPersonalSettings(root).presence) await platform.setPresence(root, true);
      return pw().setStatus(root, str(a.status));
    }
    case 'meeting': return pw().saveMeeting(root, obj(a.meeting), id);
    case 'meeting-cancel': return pw().cancelMeeting(root, id);
    case 'occurrence': return pw().occurrence(root, id, str(a.occurrence), { cancel: a.cancel === true, start: a.start, end: a.end });
    case 'respond': return pw().respond(root, id, str(a.response), str(a.occurrence), str(a.text));
    // start a call (the person joins in the browser); in a call the person is in: ring more, decline, leave, a sign, lead
    case 'call': {
      if (!CALL.includes(a.action)) return { ok: false, error: 'invalid', detail: `trinity_team call: action one of ${CALL.join(', ')} — joining, sound and picture are the browser's` };
      if (a.action === 'start') return startCall(root, a);
      return pw().call(root, { action: a.action, call: str(a.call), to: list(a.people), sign: str(a.sign), do: str(a.lead), person: str(a.person), ...(typeof a.on === 'boolean' ? { on: a.on } : {}) });
    }
    case 'after': return pw().after(root, str(a.call), { connection: str(a.connection) });
    case 'keep': return pw().keep(root, { call: str(a.call), points: a.points, tasks: a.tasks, flow: a.flow, attach: a.attach === true });
    case 'workspace-stop': return lib('platform-werkraum').stopWorkspace(root, str(a.ws));
    // 1.51 A16 (the project's team): stop an agent run on a runner, answer its question
    case 'run-stop': return lib('platform-runners').stop(root, str(a.run || id));
    case 'run-answer': return lib('platform-runners').answer(root, str(a.run || id), str(a.ask), a.allow === true);
    // 1.52: start an agent of a project that runs on a Runner (id: the project, agent)
    case 'run-agent': return lib('platform-agent-runs').start(root, id || 'local', str(a.agent));
    default: return unknown('trinity_team', TEAM, a.do);
  }
}

// 1.36: everything these do reaches the platform as the AI's (X-Trinity-Agent): the server applies Trinity's rules
const asAI = fn => (root, a) => platform.asAgent('mcp', () => fn(root, a));
module.exports = { read: asAI(read), share: asAI(share), team: asAI(team), READ, SHARE, TEAM, CALL, HUMAN };
