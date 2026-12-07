'use strict';

const crypto = require('node:crypto');
const tools = require('./tools');
const ptys = require('./tools-pty');

/**
 * /api/tools/* for engine/ui.js — the Werkzeuge beside the chat (engine/lib/tools.js, tools-pty.js).
 * A console can do everything on this PC, so more than the usual guards:
 *   - the request must come to this machine by name (Host 127.0.0.1 / localhost / [::1]) and, when a
 *     browser says where it comes from, from the same place (Origin) — against DNS rebinding;
 *   - what starts, types into or writes needs the key of this server run (x-trinity-key, or ?key= for the
 *     event stream). The page gets it with GET /api/tools; another site cannot read that answer;
 *   - POST only as application/json (a foreign page cannot send that without a preflight we never allow).
 */

const KEY = crypto.randomBytes(24).toString('hex');
const LOCAL = new Set(['127.0.0.1', 'localhost', '[::1]', '::1']);

function local(req) {
  const host = String(req.headers.host || '').replace(/:\d+$/, '').toLowerCase();
  if (!LOCAL.has(host)) return false;
  const origin = req.headers.origin;
  if (!origin) return true;
  try { return new URL(origin).host.toLowerCase() === String(req.headers.host || '').toLowerCase(); } catch { return false; }
}
const keyOk = (req, url) => {
  const k = String(req.headers['x-trinity-key'] || url.searchParams.get('key') || '');
  return k.length === KEY.length && crypto.timingSafeEqual(Buffer.from(k), Buffer.from(KEY));
};

/** Answers /api/tools…; false when the path is not one of them. */
async function handle(req, res, url, { root, json, readBody, readBigBody = readBody, emit = () => 0 }) {
  const p = url.pathname;
  if (p !== '/api/tools' && !p.startsWith('/api/tools/')) return false;
  if (!local(req)) { json(res, 403, { ok: false, error: 'origin' }); return true; }
  // a console's status reaches every open page (the board, the tabs, a task's card)
  // a console done: its Übergaben type its result into the next ones (lib/tools-links.js)
  // a console not working any more: the next message waiting for it is typed in (lib/tools-messages.js)
  if (!listening) {
    listening = true;
    require('./tools-messages').setEmit(emit);
    ptys.listen((id, st, at) => {
      const l = st === 'limit' ? ptys.limits()[id] || {} : {};
      emit('tool-status', { id, st, at, until: l.until || '', pool: !!l.pool });
      if (st === 'done') require('./tools-links').handover(root, id, emit);
      if (st !== 'work') require('./tools-messages').flush(id);
    });
  }

  if (req.method === 'GET') {
    if (p === '/api/tools') { json(res, 200, { ...tools.read(root), running: ptys.running(), key: KEY, ...boardState(root) }); return true; }
    // Workflows als Konsolen-Gruppen (lib/workflow-start.js): which workflows are groups, their roles and conversations
    if (p === '/api/tools/workflows') { json(res, 200, require('./workflow-start').state(root)); return true; }
    if (!keyOk(req, url)) { json(res, 403, { ok: false, error: 'key' }); return true; }
    const id = String(url.searchParams.get('id') || '');
    // a group's messages (Übergaben, messages, notes), for the column beside the board
    if (p === '/api/tools/messages') { json(res, 200, { ok: true, group: String(url.searchParams.get('group') || ''), messages: require('./tools-messages').list(root, url.searchParams.get('group') || ''), waiting: require('./tools-messages').allWaiting() }); return true; }
    // a tool's recent session files, for „Fest“ and „Beim Start wählen“ (paths on this machine: only with the key)
    if (p === '/api/tools/workflows/sessions') { const r = require('./workflow-start').sessionFiles(root, url.searchParams.get('tool') || ''); json(res, r.ok ? 200 : 400, r); return true; }
    // Delegierte (lib/delegates.js): what this machine remembers for an agent's delegates (fixed session, last one)
    if (p === '/api/tools/delegates') { json(res, 200, { ok: true, ...require('./delegates').sessionsOf(root, url.searchParams.get('agent') || '') }); return true; }
    if (p === '/api/tools/workflows/role') {
      const { mem } = require('./workflow-start');
      const wf = require('./workflows').list(root).find(w => w.id === id);
      const roles = Object.fromEntries((wf?.nodes || []).map(n => {
        const { fixed, fixedFile, history } = mem(root, id, n.id);
        return [n.id, { fixed, fixedFile, history }];
      }));
      json(res, 200, { ok: true, roles }); return true;
    }
    if (p === '/api/tools/pty/stream') { ptys.stream(req, res, id); return true; }
    if (p === '/api/tools/context') { const text = ptys.context(id); json(res, 200, { ok: text !== null, text: text || '' }); return true; }
    if (p === '/api/tools/frame') { const r = await tools.frame(root, id); json(res, r.ok ? 200 : 400, r); return true; }
    // the same for an address Trinity opens on her stage (engine/lib/stage.js)
    if (p === '/api/tools/frame-url') { const r = await tools.frameOf(String(url.searchParams.get('url') || '')); json(res, r.ok ? 200 : 400, r); return true; }
    if (p === '/api/tools/fs/list') { const r = tools.list(root, id, url.searchParams.get('path') || '', url.searchParams.get('console') || ''); json(res, r.ok ? 200 : 400, r); return true; }
    if (p === '/api/tools/fs/read') { const r = tools.readFile(root, id, url.searchParams.get('path') || '', url.searchParams.get('console') || ''); json(res, r.ok ? 200 : 400, r); return true; }
    // Einstellungen › Schlüssel: the variables of .env (names, set or not); one value only when asked for it
    if (p === '/api/tools/keys') { json(res, 200, { ok: true, ...require('./env-file').fields(root), aiKeys: tools.read(root).aiKeys }); return true; }
    if (p === '/api/tools/keys/value') {
      const name = String(url.searchParams.get('name') || '');
      json(res, 200, { ok: true, name, value: require('./env-file').values(root, [name])[name] || '' }); return true;
    }
    return false;
  }
  if (req.method !== 'POST') return false;
  if (!/^application\/json\b/.test(req.headers['content-type'] || '')) { json(res, 415, { ok: false }); return true; }
  // „Speichern unter“ may carry a drawing the page made (base64): the larger body
  const b = await (url.pathname === '/api/tools/save-as' ? readBigBody(req) : readBody(req));
  const id = String(b.id || '');
  let r = null;
  // the list and the developer mode: like every other setting (Einstellungen › Entwicklermodus)
  if (p === '/api/tools') r = tools.save(root, b.tool || {}, { scope: b.scope, was: String(b.was || ''), commit: true });
  else if (p === '/api/tools/remove') { r = tools.remove(root, id, { scope: b.scope, commit: true }); if (r.ok) ptys.killTool(id); }
  else if (p === '/api/tools/file') r = tools.setFile(root, b.file, { commit: true });
  else if (p === '/api/tools/unhide') r = tools.unhide();
  else if (p === '/api/tools/dev') r = tools.setDev(b.on === true);
  else if (!keyOk(req, url)) { json(res, 403, { ok: false, error: 'key' }); return true; }
  // starting, typing, writing: only with the key
  else if (p === '/api/tools/launch') r = tools.launch(root, id);
  else if (p === '/api/tools/outside') r = tools.outside(root, id);
  else if (p === '/api/tools/pty/start') r = ptys.start(root, id, { cols: b.cols, rows: b.rows });
  else if (p === '/api/tools/pty/input') r = ptys.input(id, b.data, { clear: b.clear === true });
  else if (p === '/api/tools/pty/resize') r = ptys.resize(id, b.cols, b.rows);
  else if (p === '/api/tools/pty/kill') r = ptys.kill(id);
  // Konsolen-Board: a console with its own Arbeitsstand, task and group · closing it · typing into a group ·
  // the cards' layout · a console's status from its agent's hook (engine/console-status-hook.js)
  // the Werkraum (engine/lib/platform-workroom.js): the hook before writing, signing in, a Server-Workspace as a card
  else if (p === '/api/tools/workroom/claim') r = keyOk(req, url) ? await require('./platform-workroom').claim(root, String(req.headers['x-trinity-console'] || ''), String(b.area || '')) : { ok: false, error: 'key' };
  else if (p === '/api/tools/workroom/approval') r = keyOk(req, url) ? await require('./platform-workroom').approval(root, String(req.headers['x-trinity-console'] || ''), { tool: b.tool, what: b.what }) : { ok: false, error: 'key' };
  else if (p === '/api/tools/workroom/ai') r = keyOk(req, url) ? await werkraumAi(root, b) : { ok: false, error: 'key' };
  else if (p === '/api/tools/workroom/join') r = await require('./platform-workroom').join(root, id, { areas: Array.isArray(b.areas) ? b.areas : [] });
  else if (p === '/api/tools/workroom/release') r = await require('./platform-workroom').release(root, id, Array.isArray(b.areas) ? b.areas : []);
  else if (p === '/api/tools/workroom/leave') r = await require('./platform-workroom').leaveConsole(root, id);
  else if (p === '/api/tools/workroom/collaborate') r = await collaborate(root, b);
  else if (p === '/api/tools/workroom/workspace') { r = await require('./platform-workroom').startWorkspace(root, 'local', b); if (r.ok) r = { ...r, ...boardState(root), running: ptys.running(), ...tools.read(root) }; }
  else if (p === '/api/tools/console/new') r = newConsole(root, b);
  else if (p === '/api/tools/console/close') r = closeConsole(root, b);
  else if (p === '/api/tools/console/send') r = sendGroup(root, b);
  else if (p === '/api/tools/limit/continue') r = await limitContinue(root, b, emit);
  // a workflow's group on the board: on (with the conversations picked for „Beim Start wählen“), off, a role's own choices
  else if (p === '/api/tools/workflows/on') { r = require('./workflow-start').on(root, id, { pick: b.pick, boardId: b.board }); if (r.ok) emit('tool', { board: true }); r = { ...r, ...boardState(root) }; }
  else if (p === '/api/tools/workflows/off') { r = require('./workflow-start').off(root, id, { force: b.force === true }); if (r.ok) emit('tool', { board: true }); r = { ...r, ...boardState(root) }; }
  // the person writes to a group: to a role, a console or all (it waits where a console is working)
  else if (p === '/api/tools/messages/send') r = require('./tools-messages').send(root, { group: b.group, to: b.to, text: b.text });
  else if (p === '/api/tools/delegates/fixed') r = require('./delegates').setFixed(root, { agent: b.agent, delegate: b.delegate, fixed: b.fixed, tool: b.tool });
  else if (p === '/api/tools/workflows/role') r = require('./workflow-start').setRole(root, { id, node: String(b.node || ''), fixed: b.fixed, chat: b.chat });
  else if (p === '/api/tools/board') r = { ...require('./tools-board').saveLayout(root, b), status: ptys.statuses() };
  else if (p === '/api/tools/board/group') { const g = require('./tools-board').group(root, b.name); r = g ? { ok: true, id: g, ...boardState(root) } : { ok: false, error: 'name' }; }
  else if (p === '/api/tools/pty/status') { require('./tools-links').note(id, b, emit); if (b.session) { ptys.setSession(id, b.session); require('./workflow-start').noteSession(root, id, b.session); } r = b.st === 'keep' ? { ok: true } : ptys.setStatus(id, String(b.st || ''), 'hook'); }
  // Verbindungen: a line or an Übergabe between two consoles, and taking one away
  else if (p === '/api/tools/board/link') { r = require('./tools-board').link(root, b.link || {}); if (r.ok) r = { ...r, ...boardState(root) }; }
  else if (p === '/api/tools/board/unlink') { r = require('./tools-board').unlink(root, id); if (r.ok) r = { ...r, ...boardState(root) }; }
  else if (p === '/api/tools/fs/write') r = tools.writeFile(root, id, String(b.path || ''), b.text, { mtime: b.mtime, create: b.create === true, inConsole: b.console ? String(b.console) : '' });
  // the person's own switches (aiRun, aiKeys) — only from this page with the key, never from the AI
  else if (p === '/api/tools/flag') r = tools.setFlag(String(b.flag || ''), b.on === true, String(b.value || ''));
  // Einstellungen › Schlüssel: set or remove one variable in .env
  else if (p === '/api/tools/keys') {
    const env = require('./env-file');
    try {
      if (b.remove) r = { ok: env.remove(root, String(b.remove)) };
      else r = { ok: env.write(root, { [String(b.name || '')]: String(b.value ?? '') }).length > 0, error: 'empty' };
    } catch (e) { r = { ok: false, error: /line break/.test(e.message) ? 'line' : 'name' }; }
    if (r.ok) r = { ok: true, ...env.fields(root) };
  }
  // Trinity works with the tools herself (Trinity MCP: trinity_tool; it reads the key from .cache/workbench.json)
  else if (p === '/api/tools/ai') r = await forAi(root, b, emit);
  // "Speichern unter …" from the chat (text, a file of the project, or an address), to a path the person names
  else if (p === '/api/tools/save-as') r = await tools.saveAs(root, { path: b.path, text: b.text, file: b.file, url: b.url, data: b.data, overwrite: b.overwrite === true });
  if (!r) return false;
  const withList = ['/api/tools', '/api/tools/remove', '/api/tools/file', '/api/tools/dev', '/api/tools/unhide'].includes(p);
  json(res, r.ok ? 200 : 400, r.ok && withList ? { ...r, ...tools.read(root), running: ptys.running() } : r);
  return true;
}

let listening = false;

// ── Konsolen-Board (entwicklung/design/konsolen-board.html, docs/werkzeuge.md → Board) ──

/** What the page needs besides the list: the cards and groups, each console's status, which programs are agents. */
function boardState(root) {
  const cfg = tools.templates(root);
  return { board: require('./tools-board').read(root), status: ptys.statuses(), limits: ptys.limits(), kids: require('./tools-links').allKids(), waiting: require('./tools-messages').allWaiting(),
    agents: Object.keys(cfg.shell.agents || {}), worktrees: { prefix: cfg.worktrees.prefix, dir: require('./tools-worktree').baseDir(root) } };
}

/**
 * One more console of a console tool, as the form „Neue Konsole“ (and Trinity) asks for it:
 *   { tool, branch? (own Arbeitsstand), task? (its id: the first input), group? (id) | groupName?, cols?, rows? }
 * Its name is the lowest free one (claude, claude~2 …) that no console and no card has.
 */
function newConsole(root, b = {}) {
  const all = tools.read(root), x = all.tools.find(t => t.id === String(b.tool || ''));
  if (!x || x.kind !== 'shell') return { ok: false, error: 'missing' };
  if (!all.dev) return { ok: false, error: 'dev' };
  const board = require('./tools-board'), cards = board.read(root).cards, run = new Set(ptys.running());
  let id = '';
  for (let n = 1; n < 100 && !id; n++) { const k = n === 1 ? x.id : x.id + '~' + n; if (!run.has(k) && !cards[k]) id = k; }
  if (!id) return { ok: false, error: 'full' };
  let task = null, prompt = '';
  if (b.task) {
    try { task = require('./flows').lookupTaskById(root, String(b.task)); } catch { return { ok: false, error: 'task' }; }
    prompt = require('./i18n').forProject(root)('tl.task.prompt', { id: task.id || task.key, title: task.title, file: task.rel });
  }
  let wt = null;
  if (b.branch) { wt = require('./tools-worktree').add(root, String(b.branch), b.from ? String(b.from) : ''); if (!wt.ok) return wt; }
  const grp = b.groupName ? board.group(root, b.groupName) : String(b.group || '');
  const onBoard = all.tools.some(t => t.kind === 'board' && t.id === String(b.board || '')) ? String(b.board) : undefined;
  board.set(root, id, { board: onBoard, dir: wt && wt.dir, branch: wt && wt.branch, task: task && (task.id || task.key), title: task ? task.title : undefined,
    grp: board.read(root).groups.some(g => g.id === grp) ? grp : undefined });
  const r = ptys.start(root, id, { cols: b.cols || 100, rows: b.rows || 30, prompt });
  if (!r.ok) { board.drop(root, id); return { ...r, dir: wt && wt.dir }; }
  return { ok: true, id, dir: r.cwd, branch: wt ? wt.branch : '', ...boardState(root) };
}

/**
 * „Mitarbeiten“ asks the person whose agent it is; after a yes a new console starts in its own Arbeitsstand on that
 * agent's branch and signs in to the live match. { request } reads how the question stands, with { cancel } takes it back.
 */
async function collaborate(root, b = {}) {
  const wr = require('./platform-workroom');
  if (b.request) return b.cancel ? wr.collabCancel(b.request) : wr.collabState(b.request);
  const agent = String(b.agent || ''), all = tools.read(root), x = all.tools.find(t => t.id === String(b.tool || ''));
  if (!x || x.kind !== 'shell') return { ok: false, error: 'missing' };
  if (!all.dev) return { ok: false, error: 'dev' };
  return wr.collabAsk(root, agent, async () => {
    const plan = await wr.collabPlan(root, agent);
    if (!plan.ok) return plan;
    const c = newConsole(root, { tool: b.tool, task: b.task, board: b.board, branch: plan.branch, from: plan.from });
    if (!c.ok) return c;
    const j = await wr.collabJoin(root, c.id);
    return { ...c, joined: !!j.ok, ...(j.ok ? {} : { detail: j.error }) };
  });
}

/**
 * End a console and forget its card. With its own Arbeitsstand: { keep: true } leaves folder and branch,
 * { remove: true } removes the folder — not when something is uncommitted (then { error: 'dirty', files }, the card stays).
 */
function closeConsole(root, b = {}) {
  const id = String(b.id || ''), board = require('./tools-board'), card = board.card(root, id);
  ptys.kill(id); require('./tools-links').forget(id);
  require('./platform-workroom').leaveConsole(root, id).catch(() => {});   // its areas in the Werkraum are free
  if (b.remove === true && card && card.dir) {
    const w = require('./tools-worktree').remove(root, card.dir);
    if (!w.ok) return { ...w, id, dir: card.dir };
  }
  board.drop(root, id);
  return { ok: true, id, ...boardState(root) };
}

/** What a Hook of the Übersicht gets about a console (konsole:wartet, konsole:fertig): its name, tool, card and last lines. */
function consoleInfo(root, id) {
  const c = require('./tools-board').card(root, id) || {}, x = tools.read(root).tools.find(t => t.id === ptys.toolOf(id)) || {};
  return { id, tool: ptys.toolOf(id), name: c.title || x.name || id, status: ptys.statuses()[id] || '', bis: (ptys.limits()[id] || {}).until || '',
    branch: c.branch || '', task: c.task || '', group: c.grp || '',
    zeilen: String(ptys.context(id, 8) || '').split('\n') };
}

/**
 * „Mit Team-Topf weiter“ (entwicklung/design/konsolen-limit.html): the consoles at their limit whose agent can go
 * through the pool (templates.json → shell.agents.<prog>.pool, today Claude) — all of them, or { ids } — start again
 * in the same conversation with a first prompt; before that the pool is switched on for this project until midnight
 * ({ pool }, the switch of Einstellungen › Connectoren), unless one is on already. Claude reads it when it starts.
 */
async function limitContinue(root, b = {}, emit = () => {}) {
  const P = require('./platform'), at = ptys.limits();
  const want = Array.isArray(b.ids) && b.ids.length ? b.ids.map(String) : Object.keys(at);
  const ids = want.filter(id => at[id] && ptys.canPool(id));
  if (!ids.length) return { ok: false, error: 'none' };
  let using = P.poolInUse(root);
  if (!using) {
    if (!b.pool) return { ok: false, error: 'pool' };
    const u = P.usePool(root, String(b.pool));
    if (!u.ok) return u;
    using = P.poolInUse(root);
  }
  const prompt = require('./i18n').forProject(root)('tl.limit.prompt');
  const done = [];
  for (const id of ids) done.push({ ...(await ptys.restart(root, id, { prompt })), id });
  emit('tool', { board: true });
  return { ok: done.every(d => d.ok), pool: using && using.pool, consoles: done };
}

/** Type the same text into every running console of a group — without Enter (the person presses it in each). */
function sendGroup(root, b = {}) {
  const board = require('./tools-board').read(root), want = String(b.group || '');
  const g = board.groups.find(x => x.id === want || x.name.toLowerCase() === want.toLowerCase());
  if (!g) return { ok: false, error: 'group' };
  const text = String(b.text || '').replace(/\r?\n$/, '').replace(/\r?\n/g, ' ');
  if (!text) return { ok: false, error: 'empty' };
  const ids = ptys.running().filter(id => (board.cards[id] || {}).grp === g.id);
  for (const id of ids) ptys.input(id, text, { clear: true });
  return { ok: true, group: g.id, ids };
}

/**
 * What the AI does in the Werkraum (trinity_workroom), as the console it runs in (b.console):
 *   state       rules, who works on what, open Danger-Zones with their thread, Absprachen, overlaps — and which agent it is
 *   join        { areas, plan? } this console's areas (signs it in), plan: one sentence for the Absprache
 *   say         { text } say something to all in the Workroom (as this console's agent, else as the person) · release { areas } · leave (all free, signed out)
 *   resolve     { zone, text? | parts? (a proposal) | accept | reject } — as this console's agent
 *   start       { name, dangerZone?, area?, where? } · close · workspace { name, tool, task?, areas?, prompt? }
 */
async function werkraumAi(root, b = {}) {
  const wr = require('./platform-workroom'), c = String(b.console || ''), what = String(b.do || 'state');
  const mine = c && ptys.running().includes(c) ? c : '';
  const areas = Array.isArray(b.areas) ? b.areas.map(String) : [];
  if (['join', 'release', 'leave'].includes(what) && !mine) return { ok: false, error: 'no-console' };
  if (what === 'state') {
    const s = await wr.state(root, 'local');
    if (!s.ok) return s;
    if (!s.werkraum) return { ok: true, open: false, mayStart: s.mayStart };
    const me = mine ? s.me + '_' + mine : '';
    const who = id => { const a = s.agents.find(x => x.id === id); return a ? a.person.name + ' · ' + a.name : id; };
    return { ok: true, open: true, werkraum: { name: s.werkraum.name, base: s.werkraum.base, rules: s.werkraum.rules }, me, signedIn: s.agents.some(a => a.id === me),
      agents: s.agents.map(a => ({ id: a.id, who: a.person.name + ' · ' + a.name, task: a.task || '', where: a.where, areas: a.areas, status: a.status || '' })),
      approvals: (s.approvals || []).map(q => ({ who: who(q.agent), tool: q.tool, what: q.what })),
      joins: (s.joins || []).map(q => ({ who: q.by.name, agent: who(q.agent), branch: q.branch })),
      zones: s.zones.filter(z => z.state === 'open').map(z => ({ id: z.id, area: z.area, mode: z.mode, agents: z.agents.map(who), agentIds: z.agents,
        thread: z.messages.slice(-8).map(m => ({ who: m.agent ? who(m.agent) : m.by.name, kind: m.kind, text: m.text })),
        proposal: z.proposal ? { parts: z.proposal.parts.map(p => ({ agent: p.agent, who: who(p.agent), areas: p.areas })), votes: z.proposal.votes.map(who) } : null })),
      agreements: s.agreements.map(g => ({ area: g.area, between: g.agents.map(who), owner: g.owner ? who(g.owner) : 'beide' })), overlaps: s.overlaps,
      talk: (s.talk || []).slice(0, 12).map(x => ({ who: x.agent ? who(x.agent) : x.by.name, kind: x.kind, text: x.text, at: x.at })) };
  }
  if (what === 'join') return wr.join(root, mine, { areas, name: b.name ? String(b.name) : '', plan: b.plan ? String(b.plan) : '' });
  if (what === 'say') return b.text ? wr.talk(root, 'local', { text: String(b.text), ...(mine ? { agent: mine } : {}) }) : { ok: false, error: 'what' };
  if (what === 'release') return wr.release(root, mine, areas);
  if (what === 'leave') return wr.leaveConsole(root, mine);
  if (what === 'follow') return wr.follow(root, String(b.agent || ''));
  if (what === 'collaborate') return collaborate(root, { agent: b.agent, tool: b.tool, task: b.task, request: b.request });
  if (what === 'versions') return wr.versions(root);
  if (what === 'version') return wr.version(root, mine, String(b.path || ''), b.hunk, String(b.keep || ''));
  if (what === 'start') return wr.start(root, 'local', b);
  if (what === 'close') return wr.close(root, 'local');
  if (what === 'workspace') return wr.startWorkspace(root, 'local', { name: b.name, tool: b.tool, task: b.task, areas, prompt: b.prompt });
  if (what === 'resolve') {
    const zone = String(b.zone || '');
    if (!zone) return { ok: false, error: 'no-zone' };
    const agent = mine ? { agent: mine } : {};
    if (Array.isArray(b.parts) && b.parts.length) return wr.propose(root, 'local', zone, { parts: b.parts, note: b.text, ...agent });
    if (b.accept === true) return wr.decide(root, 'local', zone, { action: 'accept', ...agent });
    if (b.reject === true) return wr.decide(root, 'local', zone, { action: 'reject', ...agent });
    if (b.text) return wr.message(root, 'local', zone, { text: String(b.text), ...agent });
    return { ok: false, error: 'what' };
  }
  return { ok: false, error: 'what' };
}

/** A console's WebSocket (engine/lib/tools-ws.js), with the same guards; false when the path is not ours. */
const upgrade = (req, socket, head) => require('./tools-ws').upgrade(req, socket, head, { local, keyOk });

/** For other routes that act on the open pages (stage, point, fokus): this machine, and JSON (no simple form post from elsewhere). */
const fromHere = req => local(req) && /^application\/json\b/.test(req.headers['content-type'] || '');

/**
 * What the AI may do with the Werkzeuge (trinity_tool), the same the page can — with the person's switches:
 *   list · open · close (in the dock of every open page) · start · stop · type (no Enter) · read (what the console shows)
 *   a console is named like its tool (powershell) or, a further one, powershell~2 — start with new: true opens one more
 *   run   type and Enter, then wait and read — only with the developer mode and „Trinity darf Befehle ausführen“
 *   files · readfile · writefile (the editor's folder, with its protection) · launch (a program outside)
 *   continue  consoles at their limit: Team-Topf on and started again (claude --continue), like „Mit Team-Topf weiter“
 */
async function forAi(root, b, emit) {
  let id = String(b.id || '');
  const all = tools.read(root), x = all.tools.find(t => t.id === ptys.toolOf(id));
  const wait = ms => new Promise(r => setTimeout(r, ms));
  switch (String(b.do || '')) {
    case 'list': return { ok: true, dev: all.dev, aiRun: all.aiRun, running: ptys.running(), tools: all.tools.map(t => ({ id: t.id, name: t.name, kind: t.kind, locked: t.locked, dir: t.dir, cmd: t.cmd, url: t.href })) };
    case 'open': {
      if (!x || x.locked) return { ok: false, error: x ? 'dev' : 'missing' };
      // the editor with a path: that file is shown (it must be readable there: inside its folder, text, not too big)
      if (x.kind === 'editor' && b.path) { const f = tools.readFile(root, x.id, String(b.path)); if (!f.ok) return f; return { ok: true, path: f.path, pages: emit('tool', { open: id, path: f.path }) }; }
      return { ok: true, pages: emit('tool', { open: id }) };
    }
    case 'close': return { ok: true, pages: emit('tool', { close: id }) };
    case 'start': {
      if (!x || x.kind !== 'shell') return { ok: false, error: 'missing' };
      if (b.new === true) { id = ptys.nextName(x.id); if (!id) return { ok: false, error: 'full' }; }
      const r = ptys.start(root, id, { cols: 120, rows: 30 });
      if (r.ok) emit('tool', { open: id });
      return { ...r, id };
    }
    case 'stop': ptys.kill(id); emit('tool', { close: id }); return { ok: true };
    case 'type': return ptys.input(id, String(b.text || '').replace(/\r?\n$/, ''), { clear: true });
    case 'read': { const text = ptys.context(id, Math.min(400, Math.max(1, +b.lines || 80))); return text === null ? { ok: false, error: 'gone' } : { ok: true, text }; }
    case 'run': {
      if (!all.dev || !all.aiRun) return { ok: false, error: 'norun' };
      if (!ptys.running().includes(id)) { const s = ptys.start(root, id, { cols: 120, rows: 30 }); if (!s.ok) return s; emit('tool', { open: id }); await wait(1500); }
      const r = ptys.input(id, String(b.text || '').replace(/\r?\n$/, '') + '\r', { clear: true });
      if (!r.ok) return r;
      await wait(Math.min(60000, Math.max(200, +b.wait || 2000)));
      return { ok: true, text: ptys.context(id, Math.min(400, Math.max(1, +b.lines || 80))) };
    }
    case 'files': return tools.list(root, id, String(b.path || ''));
    case 'readfile': return tools.readFile(root, id, String(b.path || ''));
    case 'writefile': return tools.writeFile(root, id, String(b.path || ''), b.text, { mtime: b.mtime, create: b.create === true });
    case 'launch': return tools.launch(root, id);
    // Konsolen-Board: what each console does, one more with its own Arbeitsstand / task / group, typing into a group
    case 'status': {
      const board = require('./tools-board').read(root), st = ptys.statuses();
      return { ok: true, groups: board.groups, consoles: ptys.running().map(n => { const c = board.cards[n] || {};
        return { id: n, tool: ptys.toolOf(n), status: st[n] || 'shell', ...(st[n] === 'limit' ? { until: (ptys.limits()[n] || {}).until || '', pool: ptys.canPool(n) } : {}), dir: ptys.cwdOf(n), branch: c.branch || '', group: c.grp || '', board: c.board || '', task: c.task || '', kids: require('./tools-links').kidsOf(n) }; }), links: board.links };
    }
    case 'new': {
      const r = newConsole(root, { tool: ptys.toolOf(id) || id, branch: b.branch, task: b.task, groupName: b.group, board: b.board, cols: 120, rows: 30 });
      if (r.ok) emit('tool', { open: r.id, board: true });
      return r.ok ? { ok: true, id: r.id, dir: r.dir, branch: r.branch } : r;
    }
    case 'group': {
      if (!ptys.running().includes(id)) return { ok: false, error: 'gone' };
      const B = require('./tools-board'), g = b.group ? B.group(root, String(b.group)) : '';
      B.set(root, id, { grp: g || undefined });
      emit('tool', { board: true });
      return { ok: true, id, group: g };
    }
    case 'send': return sendGroup(root, { group: b.group, text: b.text });
    // the consoles at their limit (or id): Team-Topf on (pool, unless one is on) and started again in the same conversation
    case 'continue': return limitContinue(root, { ids: id ? [id] : [], pool: b.pool }, emit);
    // a line or an Übergabe from this console (id) to another (link.to); unlink takes one away by its id
    case 'link': {
      const l = b.link && typeof b.link === 'object' ? b.link : {};
      const r = require('./tools-board').link(root, { a: id, b: String(l.to || ''), kind: l.kind, what: l.what, send: l.send, label: l.label, text: l.text });
      if (r.ok) emit('tool', { board: true });
      return r.ok ? { ok: true, link: r.link } : r;
    }
    case 'unlink': { const r = require('./tools-board').unlink(root, id); if (r.ok) emit('tool', { board: true }); return r.ok ? { ok: true } : r; }
    // Übergabe und Kommunikation, from the console the AI runs in (b.console, from its MCP's environment):
    //   handoff { text }  my part is done: along my handoff links · message { to: role | console | all, text } · inbox · team (a leader)
    case 'handoff': case 'message': case 'inbox': case 'team': {
      const me = String(b.console || '');
      if (!me || !ptys.running().includes(me)) return { ok: false, error: 'no-console' };
      if (b.do === 'handoff') return require('./tools-links').handoff(root, me, b.text, emit);
      if (b.do === 'message') return require('./tools-messages').fromConsole(root, me, { to: b.to, text: b.text });
      if (b.do === 'inbox') return require('./tools-messages').inbox(root, me);
      return require('./tools-messages').team(root, me);
    }
    // Agent-Teams (files and actions keep their old name „workflow“) as Konsolen-Gruppen: which there are (workflows),
    // one on or off (workflow: id, on: true | false, pick, force); agent-teams / agent-team are the same under the new name
    case 'workflows': case 'agent-teams': return require('./workflow-start').state(root);
    // Delegierte: an agent hands work to one of its delegates, in the delegate's session (lib/delegates.js)
    case 'delegate': return require('./delegates').run(root, { agent: b.agent, to: b.to, text: b.text, console: b.console }, emit);
    case 'workflow': case 'agent-team': {
      const W = require('./workflow-start'), wid = String(b.workflow || id);
      const r = b.on === false ? W.off(root, wid, { force: b.force === true }) : W.on(root, wid, { pick: b.pick });
      if (r.ok) emit('tool', { board: true });
      return r;
    }
    default: return { ok: false, error: 'do' };
  }
}

/** This run's key, for the note the MCP reads (.cache/workbench.json is the person's own, never committed). */
const runKey = () => KEY;

module.exports = { werkraumAi, handle, upgrade, fromHere, local, keyOk, runKey, forAi, newConsole, closeConsole, sendGroup, consoleInfo, limitContinue };
