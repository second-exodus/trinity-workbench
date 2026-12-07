'use strict';

const fs   = require('node:fs');
const path = require('node:path');
const http = require('node:http');

const { forProject: textsFor } = require('./i18n');

/**
 * What the AI can start and show through Trinity's MCP server (lib/trinity-mcp.js), besides the
 * puzzles (lib/puzzles.js):
 *
 *   run(root, action, { id })   the same things the UI's buttons start, never committed:
 *     doctor     can this project work? (doctor.js; only reads)
 *     registry   write the REGISTRY.md files new (lib/registry.js)
 *     hooks      write the hooks that are on into every AI system (lib/hooks.js apply)
 *     mcp        write the MCP servers that are on into every AI system (lib/mcp.js apply)
 *     source     fetch one Quelle now (lib/sources.js sync), id = the source
 *     zeiger     write the pointers in the start folder new, when Trinity sits in its own folder (lib/pointers.js)
 *   show(root, { tab, id })     the running workbench opens a tab, and an item in it where the
 *                               view can (Hooks, Regelwerke, Module; Skills, Agents, Aufgaben, Konventionen,
 *                               Workflows — in the Agents tab —, Übersicht, Doku, Assets, MCP-Server only the tab so far); without one it says so.
 *                               It is also where the person does what stays theirs in trinity-internal: a secret or a
 *                               push answers error "human" with the place (lib/trinity-internal.js HUMAN: settings
 *                               internal/invite, internal/connection, internal/pool, internal/calendar, workbench/sharing).
 *                               puzzle call, id c-…: a call the AI started (trinity_team call start) — the page offers
 *                               it with „Beitreten“; the person joins with one click, sound and picture in the browser.
 *
 * The workbench (engine/ui.js) notes where it listens in .cache/workbench.json; show() asks it
 * there, else on TRINITY_UI_PORT / 3040, and it tells every open page over /api/live.
 */

const ACTIONS = ['doctor', 'registry', 'hooks', 'mcp', 'source', 'zeiger', 'command', 'ai-sync', ...require('./agent-run-actions').ACTIONS];
// the tabs of the workbench a puzzle lives on (ui/app/screens/Home.js)
const TABS = { seiten: 'seite', datenbanken: 'seite', areas: 'areas', blueprints: 'areas', hooks: 'hooks', rules: 'rules', modules: 'modules', skills: 'skills', prompts: 'prompts', agents: 'agents', tasks: 'tasks', conventions: 'conventions', workflows: 'agents', pages: 'overview', widgets: 'overview', docs: 'docs', assets: 'assets', mcp: 'mcp',
  fokus: 'fokus', 'fokus-playlists': 'fokus', 'fokus-settings': 'fokus', tools: 'ai', pfc: 'agents', live: 'history', workspaces: 'tasks',
  // not a tab: a place in the settings of an area, id "<area>/<section>" (SETTINGS)
  settings: 'settings', designs: 'designs',
  // not a tab: a running call, id "c-…" (trinity_team call start names it): the page offers it with „Beitreten“
  // (components/PlatformRing.js); joining with sound and picture is the person's click
  call: 'call' };
const CALL_ID = /^c-[a-f0-9]{12}$/;
/**
 * The places of the settings per area (design entwicklung/design/einstellungen-je-bereich.html; the lists in
 * ui/app/screens/Settings.js, components/PlatformSettings.js, components/CommunitySettings.js). „all“ are the pages every
 * area shows at the end of its first group (Aussehen, Sprachen): all/look opens Aussehen in the area that is open. trinity_show (puzzle settings) and
 * trinity_point (step.settings) open them.
 */
const ALL = ['look', 'languages'];
const SETTINGS = {
  workbench: ['intro', 'start', 'live', 'fokus', 'ai', 'keys', 'dev', 'windows', 'server', 'puzzlerules', 'kern', 'tasks', 'skills', 'agents', 'agentfiles',
    'rules', 'conventions', 'hooks', 'mcp', 'overview', 'pages', 'projectdocs', 'modules', 'assets', 'sharing', 'access', 'areas', 'updates', 'diag', ...ALL],
  internal: ['profile', 'news', 'notify', 'calendar', 'pool', 'mydata', 'connection', 'setup', 'mail', 'meet', 'invite', 'people', 'log', 'use', 'privacy', ...ALL],
  community: ['connection', 'profile', 'signin', 'hosts', 'sessions', 'notify', 'messages', 'privacy', 'blocked', 'data', 'delete', ...ALL],   // S8b: messages
  all: ALL,
};
const settingsPlaces = () => Object.entries(SETTINGS).flatMap(([a, ids]) => ids.map(id => a + '/' + id));

const slash = s => s.split(path.sep).join('/');
const rel = (root, f) => slash(path.relative(root, path.resolve(root, f)));
const fail = (code, message) => ({ ok: false, errors: [{ code, message }] });

async function run(root, action, { id = '' } = {}) {
  const t = textsFor(root);
  if (action === 'doctor') {
    const r = await require('../doctor').run(root);
    const short = c => ({ id: c.id, label: c.label, ok: c.ok, level: c.level, message: c.message, fix: c.fix });
    return { ok: true, works: r.summary.ok, blocking: r.summary.blocking.map(short), warnings: r.summary.warnings.map(short) };
  }
  if (action === 'registry') {
    // „Alle neu schreiben“ in PFC: what changed, and the Git hooks that keep them current while nothing runs
    const reg = require('./registry'), r = reg.build(root), g = reg.installGitHooks(root);
    return { ok: true, files: [...r.changed, ...r.removed, ...g].map(f => rel(root, f)), state: reg.overview(root), committed: false };
  }
  if (action === 'hooks' || action === 'mcp') {
    const r = require(action === 'hooks' ? './hooks' : './mcp').apply(root);
    return { ok: true, files: [...r.touched, ...r.local].map(f => rel(root, f)), warnings: r.warnings, committed: false };
  }
  if (action === 'zeiger') {
    const r = require('./pointers').apply(root);
    const host = require('./paths').paths(root).host;
    return { ok: true, skipped: r.skipped || null, added: r.added, updated: r.updated, removed: r.removed, conflicts: r.conflicts, parts: r.blocks,
      files: r.touched.map(f => slash(path.relative(host, f))), committed: false };
  }
  // Befehle im Chat (lib/commands.js): id is the command with what follows, „stats 30“; what changes waits for
  // confirm (id ending in „ !“ confirms, like the „Ja“ on its card)
  if (action === 'command') {
    const text = String(id || '').trim();
    const confirm = /\s!$/.test(text);
    const r = require('./commands').run(root, text.replace(/\s!$/, ''), { confirm });
    return r.ok ? r : fail(r.error, t('cmd.err.' + r.error, { name: r.name || '' }));
  }
  // T-C3RC: „Abgleichen“ — what an AI changed is merged by an AI (by the rules per type), then every AI gets the brain
  if (action === 'ai-sync') return require('./ai-sync').sync(root, { commit: false, connection: id || undefined });
  // Agent-Läufe (T-AL6J, lib/agent-run-actions.js): start, stop, missed runs, answers, messages
  if (String(action || '').startsWith('agent-')) return require('./agent-run-actions').run(root, action, id);
  if (action === 'source') {
    try {
      const r = await require('./sources').syncSource(root, String(id || ''), { commit: false, push: false });
      return { ok: true, result: r, committed: false };
    } catch (e) { return fail('source', String(e && e.message || e)); }
  }
  return fail('action', t('pzai.err.action', { action: String(action || ''), known: ACTIONS.join(', ') }));
}

// the run's key of the last workbench asked: every call carries it (the Installer lets nothing in without it or its cookie)
let lastKey = '';
/** Where the workbench listens: its own note, else the usual port. */
function workbenchPort(root) {
  lastKey = workbenchKey(root);
  try { const p = JSON.parse(fs.readFileSync(path.join(root, '.cache', 'workbench.json'), 'utf8')).port; if (Number.isInteger(p)) return p; } catch { /* not noted */ }
  return parseInt(process.env.TRINITY_UI_PORT || '3040', 10);
}

function post(port, route, body, { key = lastKey, timeout = 4000 } = {}) {
  return new Promise(done => {
    const data = JSON.stringify(body);
    const req = http.request({ host: '127.0.0.1', port, path: route, method: 'POST', timeout,
      headers: { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(data), ...(key ? { 'x-trinity-key': key } : {}) } }, res => {
      let out = '';
      res.on('data', d => { out += d; });
      res.on('end', () => { try { done(JSON.parse(out)); } catch { done(null); } });
    });
    req.on('timeout', () => req.destroy());
    req.on('error', () => done(null));
    req.end(data);
  });
}

async function show(root, { puzzle, id = '' } = {}) {
  const t = textsFor(root);
  let tab = TABS[puzzle];
  if (!tab) return fail('puzzle', t('pzai.err.puzzle', { puzzle: String(puzzle || ''), known: Object.keys(TABS).join(', ') }));
  // a bare section is one of the Workbench's (keys = workbench/keys)
  if (tab === 'settings') {
    const place = String(id || '').includes('/') ? String(id) : 'workbench/' + String(id || 'intro');
    if (!settingsPlaces().includes(place)) return fail('place', t('pzai.show.settings', { place: String(id || ''), known: settingsPlaces().join(', ') }));
    id = place;
  }
  if (tab === 'call' && !CALL_ID.test(String(id || ''))) return fail('place', t('pzai.show.call', { id: String(id || '') }));
  if (tab === 'seite') {
    const page = await require('./pages').read(root, id);
    if (!page.ok) return fail('place', page.error);
    tab = 'seite:' + id;
  }
  const port = workbenchPort(root);
  const r = await post(port, '/api/show', { tab, id: String(id || '') });
  const url = `http://localhost:${port}/app/`;
  if (!r || !r.ok) return fail('closed', t('pzai.show.closed', { url }));
  if (!r.clients) return fail('nopage', t('pzai.show.nopage', { url }));
  return { ok: true, tab, id: String(id || ''), pages: r.clients };
}

/**
 * Trinity's stage (engine/lib/stage.js): open it on every page with what she shows — or close it.
 * Checked here first, so a mistake comes back to the AI at once and not as a silent page.
 */
async function stage(root, { title = '', items = [], at = 0, close = false } = {}) {
  const t = textsFor(root);
  const port = workbenchPort(root), url = `http://localhost:${port}/app/`;
  let body;
  if (close === true) body = { close: true };
  else {
    const c = require('./stage').clean({ title, items, at });
    if (!c.ok) return fail('empty', t('pzai.stage.empty', { kinds: require('./stage').KINDS.join(', ') }));
    body = { stage: c.stage };
  }
  const r = await post(port, '/api/stage', body);
  if (!r || !r.ok) return fail('closed', t('pzai.show.closed', { url }));
  if (!r.clients) return fail('nopage', t('pzai.show.nopage', { url }));
  return { ok: true, closed: close === true, items: r.items || 0, dropped: r.dropped || [], pages: r.clients };
}

function get(port, route) {
  return new Promise(done => {
    const req = http.get({ host: '127.0.0.1', port, path: route, timeout: 4000, headers: lastKey ? { 'x-trinity-key': lastKey } : {} }, res => {
      let out = '';
      res.on('data', d => { out += d; });
      res.on('end', () => { try { done(JSON.parse(out)); } catch { done(null); } });
    });
    req.on('timeout', () => req.destroy());
    req.on('error', () => done(null));
  });
}
/** This run's key from the workbench's note (engine/ui.js writes it; tools-http checks it). */
function workbenchKey(root) {
  try { return String(JSON.parse(fs.readFileSync(path.join(root, '.cache', 'workbench.json'), 'utf8')).key || ''); } catch { return ''; }
}
const closed = (t, port) => fail('closed', t('pzai.show.closed', { url: `http://localhost:${port}/app/` }));

/**
 * Trinity points at something in the app (trinity_point): steps of { target, say, tab?, settings? }, or close,
 * or list = the named places the open page shows (data-trinity), so she knows what she can point at.
 */
async function point(root, { steps = [], close = false, list = false } = {}) {
  const t = textsFor(root), port = workbenchPort(root);
  if (list) {
    const r = await get(port, '/api/point/anchors');
    if (!r || !r.ok) return closed(t, port);
    return { ok: true, where: r.where, anchors: r.anchors, more: t('pzai.point.more') };
  }
  const body = close === true ? { close: true } : { steps: Array.isArray(steps) ? steps : [] };
  if (!body.close && !body.steps.length) return fail('empty', t('pzai.point.empty'));
  const r = await post(port, '/api/point', body);
  if (!r) return closed(t, port);
  if (!r.ok) return fail(r.error || 'point', t('pzai.point.empty'));
  if (!r.clients) return fail('nopage', t('pzai.show.nopage', { url: `http://localhost:${port}/app/` }));
  return { ok: true, steps: r.steps || 0, pages: r.clients };
}

/**
 * Fokus (trinity_focus): the clock — state, start (a profile), pause, resume, skip, reset, stop, more (back into the
 * phase that just ended for some minutes); the board — board (what lies on it), note (put a task in a round),
 * unnote; the window — window (open its own small window), close-window. The settings are the puzzle fokus-settings.
 */
async function fokus(root, { do: what = 'state', profile = '', minutes, task = '', title = '', round } = {}) {
  const t = textsFor(root), port = workbenchPort(root);
  if (what === 'state' || what === 'board') {
    const r = await get(port, '/api/focus');
    if (!r) return closed(t, port);
    if (what === 'board') return { ok: true, board: r.board, state: r.state };
    return { ok: true, state: r.state, active: r.active, board: (r.board || {}).items, profiles: r.profiles.map(p => ({ id: p.id, name: p.name, focus: p.focus, short: p.short, long: p.long, rounds: p.rounds })) };
  }
  if (what === 'note' || what === 'unnote') {
    const r = await post(port, '/api/focus', what === 'note' ? { board: { task, title, round } } : { boardRemove: task });
    if (!r) return closed(t, port);
    return r.ok ? { ok: true, board: r.board } : fail(r.error || 'fokus', t('pzai.fokus.err.' + (r.error === 'task' ? 'task' : 'other')));
  }
  if (what === 'window' || what === 'close-window') {
    const r = await post(port, '/api/focus/window', { do: what === 'window' ? 'open' : 'close' });
    if (!r) return closed(t, port);
    return r.ok ? { ok: true, ...r } : fail(r.error || 'window', t('pzai.fokus.err.window'));
  }
  const r = await post(port, '/api/focus/ctl', { do: what, profile, minutes });
  if (!r) return closed(t, port);
  return r.ok ? { ok: true, state: r.state } : fail(r.error || 'fokus', t('pzai.fokus.err.' + (r.error || 'other')));
}

/** The Werkzeuge (trinity_tool): through the running workbench, with this run's key (engine/lib/tools-http.js → forAi). */
async function tool(root, args = {}) {
  const t = textsFor(root), port = workbenchPort(root), key = workbenchKey(root);
  // continue starts consoles again (each up to ~10 s): it gets that time
  const wait = args.do === 'continue' || args.do === 'workflow' || args.do === 'agent-team' || args.do === 'delegate' ? 60000 : Math.min(60000, Math.max(0, +args.wait || 0));
  // the console this AI runs in (its MCP server inherits the console's environment): who hands off, writes, reads
  if (['handoff', 'message', 'inbox', 'team', 'delegate'].includes(args.do) && !args.console && process.env.TRINITY_CONSOLE) args = { ...args, console: process.env.TRINITY_CONSOLE };
  const r = await post(port, '/api/tools/ai', args, { key, timeout: 8000 + wait });
  if (!r) return closed(t, port);
  if (!r.ok) return fail(r.error || 'tool', t('pzai.tool.err.' + (r.error || 'other'), { id: String(args.id || '') }));
  return r;
}

/**
 * Fenster (trinity_window, engine/lib/windows.js): list, save, remove, export and import straight on the files;
 * open asks the workbench, which starts the window (it knows its port).
 */
async function window(root, args = {}) {
  const t = textsFor(root), W = require('./windows'), what = String(args.do || 'list'), scope = args.scope === 'team' ? 'team' : 'me';
  if (what === 'list') return W.list(root);
  if (what === 'save') return W.save(root, args.window, { scope, was: String(args.id || '') });
  if (what === 'remove') return W.remove(root, String(args.id || ''), scope);
  if (what === 'export') return W.exportOf(root, String(args.id || ''));
  if (what === 'import') return W.importFile(root, args.file, { scope, addPage: args.addPage === true });
  if (what === 'open') {
    const port = workbenchPort(root), r = await post(port, '/api/windows/open', { id: String(args.id || '') }, { timeout: 30000 });
    return r || closed(t, port);
  }
  return fail('what', t('pzai.window.err.what'));
}

/**
 * The project's .env (trinity_keys): list the names, set a value — and get one only when the person allowed it
 * (Einstellungen › Schlüssel → „Trinity darf die Werte lesen“). Straight on the file, no workbench needed.
 */
function keys(root, { do: what = 'list', name = '', value = '' } = {}) {
  const t = textsFor(root), env = require('./env-file');
  if (what === 'list') return { ok: true, ...env.fields(root), canRead: require('./tools').read(root).aiKeys };
  if (what === 'set') {
    try { return env.write(root, { [String(name)]: String(value) }).length ? { ok: true, name, committed: false } : fail('empty', t('pzai.keys.empty')); }
    catch { return fail('name', t('pzai.keys.name')); }
  }
  if (what === 'get') {
    if (!require('./tools').read(root).aiKeys) return fail('nokeys', t('pzai.keys.locked'));
    const v = env.values(root, [String(name)])[String(name)];
    return v === undefined ? fail('missing', t('pzai.keys.missing', { name })) : { ok: true, name, value: v };
  }
  return fail('do', t('pzai.keys.do'));
}

/** Trinity frei (trinity_roam): her small window on the desktop — info, open, move, say, close (engine/lib/roam.js). */
async function frei(root, args = {}) {
  const t = textsFor(root), port = workbenchPort(root);
  const r = await post(port, '/api/roam', args, { timeout: 15000 });
  if (!r) return closed(t, port);
  return r.ok ? r : fail(r.error || 'frei', t('pzai.frei.err.' + (r.error || 'other')));
}

/**
 * The drawing board (ui/app/components/DrawBoard.js) for Trinity, when she wants to explain something by drawing:
 * read what is on it (the person's sketch with its connections in words), draw a sketch into it (replaces), add to it
 * (her shapes may connect to blocks already there), or close it. The page opens it in the chat; without a chat
 * the sketch goes on the stage with „Weiterzeichnen“.
 */
async function board(root, { do: what = 'read', title = '', shapes = [], relations = [], steps = [] } = {}) {
  const t = textsFor(root), port = workbenchPort(root);
  if (what === 'read') {
    const r = await get(port, '/api/board');
    if (!r) return closed(t, port);
    // the picture goes to the AI as an image of its own (trinity-mcp.js), the frame says how its pixels lie on the board
    return { ok: true, open: !!r.open, shapes: r.shapes || [], relations: r.relations || [], connections: (r.connections || []).map(c => c.text), at: r.at || '',
      ...(r.image ? { image: r.image, frame: r.frame || null, howto: t('pzai.board.frame') } : {}) };
  }
  if (!['draw', 'add', 'explain', 'close'].includes(what)) return fail('do', t('pzai.board.do'));
  // explain: steps [{ say, shapes }] — the board draws them one after another, each sentence as its caption
  const r = await post(port, '/api/board', { do: what, title, shapes, relations, steps });
  if (!r) return closed(t, port);
  if (!r.ok) return fail(r.error || 'board', t('pzai.board.empty'));
  if (!r.clients) return fail('nopage', t('pzai.show.nopage', { url: `http://localhost:${port}/app/` }));
  return { ok: true, done: what, shapes: r.shapes || 0, ...(what === 'explain' ? { steps: r.steps || 0 } : {}), dropped: r.dropped || [], pages: r.clients };
}

/**
 * Der Werkraum (trinity_workroom, engine/lib/platform-workroom.js): through the running workbench, as the console the
 * agent runs in (TRINITY_CONSOLE, set by engine/lib/tools-pty.js) — lage · anmelden · freigeben · fertig · klaeren ·
 * starten · schliessen · workspace · sagen (the Absprache; outside a console as the person).
 */
async function werkraum(root, args = {}) {
  const t = textsFor(root), port = workbenchPort(root), key = workbenchKey(root);
  const r = await post(port, '/api/tools/workroom/ai', { ...args, console: process.env.TRINITY_CONSOLE || '' }, { key, timeout: 30000 });
  if (!r) return closed(t, port);
  const KNOWN = ['no-console', 'no-werkraum', 'no-zone', 'unreachable', 'sign-in', 'not-in-team', 'where', 'people-only', 'off', 'open', 'what'];
  if (!r.ok) return fail(r.error || 'other', t('pzai.werkraum.err.' + (KNOWN.includes(r.error) ? r.error : 'other'), { error: String(r.error || '') }));
  return r;
}

module.exports = { run, show, stage, point, fokus, tool, keys, frei, board, window, werkraum, post, ACTIONS, TABS, SETTINGS, workbenchPort };
