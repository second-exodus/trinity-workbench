'use strict';

/**
 * platform-werkraum — the Werkraum in the workbench (A11, contract 1.19; design entwicklung/design/werkraum-v1.html,
 * docs/werkraum.md). The Werkraum itself lives on the platform; the workbench brings its consoles in:
 *
 *   state(root, id)                       the Werkraum of a project ("local": this one), plus which agents are mine
 *   start(root, id, body) · close(root, id)
 *   message · propose · decide (root, id, zone, body)   the thread of a Danger-Zone
 *   talk(root, id, { text, agent? })      the Absprache: say something to all in the Werkraum (1.45)
 *
 * Consoles (Konsolen-Board): every agent console Trinity starts carries the Werkraum hook (engine/workroom-hook.js,
 * PreToolUse on Edit/Write …). Before a file is written it asks claim(): no Werkraum open → nothing to say; else the
 * console is signed in (if it is not yet) and the file is asked for as its area.
 *   join(root, consoleId, { areas, name? })  sign in with areas (the MCP tool, the board)
 *   leaveConsole(root, consoleId)            areas free (the console closed)
 *   claim(root, consoleId, area)             { granted, warning, zone, with, say } — say: the text for the agent
 * Every 30 s the signed-in consoles send their heartbeat with the files their Arbeitsstand changed against the
 * Werkraum's base branch (git diff and status; nothing is pushed).
 *
 * Server-Workspaces: workspaces(root, id) · startWorkspace(root, id, body) · stopWorkspace(root, ws) — a started one
 * becomes a card on the Konsolen-Board; its console is a remote terminal (remoteTerm, used by engine/lib/tools-pty.js).
 * shareBranch(root, ws | { dir }) is „Branch teilen“: only from Einstellungen › Teilen, by the person's click.
 */

const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const platform = require('./platform');
const sync = require('./platform-sync');

const BEAT = 30000;
const STATE_TTL = 15000;
const NONE_TTL = 2000;
const LIVE_MS = 400;
const LIVE_MAX = 200000;
const ASK_EVERY = 1200;
const ASK_MAX = 29 * 60000;
const JOIN_MAX = 10 * 60000;
const failed = r => (r.status === 0 ? 'unreachable' : r.status === 401 ? 'sign-in' : r.status === 404 ? 'missing' : r.status === 403 ? ((r.body && r.body.error) || 'not-in-team')
  : r.status === 409 ? ((r.body && r.body.error) || 'conflict') : r.status === 400 ? 'invalid' : r.status === 501 ? ((r.body && r.body.error) || 'off') : 'server');
const localId = root => platform.projectId(platform.localBrief(root).repo);
const idOf = (root, id) => (!id || id === 'local' ? localId(root) : String(id));
const enc = encodeURIComponent;
const W = id => '/projects/' + enc(id) + '/werkraum';

// what is known per project root: the last state (for quick claims), the signed-in consoles
const roots = new Map();   // root → { state, at, joined: Map(console → { since }), timer }
function here(root) {
  const k = path.resolve(root);
  if (!roots.has(k)) roots.set(k, { state: null, at: 0, joined: new Map(), timer: null });
  return roots.get(k);
}

async function ask(root, method, p, body) { return platform.callAs(root, method, p, body); }
const connected = root => { const c = platform.connection(root); return !!(c.url && c.person); };

/** The Werkraum of a project: { ok, ...WerkraumState, me, mine: [agent ids of this workbench] } or { ok: false, error }. */
async function state(root, id = 'local') {
  const pid = idOf(root, id);
  if (!pid) return { ok: false, error: 'no-project' };
  const r = await ask(root, 'GET', W(pid));
  if (r.status !== 200) return { ok: false, error: failed(r) };
  if (pid === localId(root)) { const h = here(root); h.state = r.body; h.at = Date.now(); }
  const me = await meId(root);
  return { ok: true, ...r.body, me, mine: r.body.agents.filter(a => a.person.id === me).map(a => a.id), local: pid === localId(root) };
}
let meCache = { key: '', id: '' };
async function meId(root) {
  const pe = require('./sharing').loadPersonalSettings(root);
  if (meCache.key === pe.platformKey && meCache.id) return meCache.id;
  const r = await ask(root, 'GET', '/me');
  meCache = { key: pe.platformKey, id: r.status === 200 ? r.body.id : '' };
  return meCache.id;
}
// the state of this project, at most STATE_TTL old (a claim must be quick)
async function fresh(root) {
  const h = here(root);
  if (h.state && Date.now() - h.at < STATE_TTL) return h.state;
  const s = await state(root, 'local');
  return s.ok ? h.state : null;
}

async function start(root, id, body = {}) {
  const pid = idOf(root, id);
  const b = { name: String(body.name || '').trim() };
  for (const k of ['base', 'dangerZone', 'area', 'where']) if (body[k]) b[k] = String(body[k]);
  for (const k of ['live', 'approvals']) if (typeof body[k] === 'boolean') b[k] = body[k];
  if (body.ttlMin) b.ttlMin = Math.max(1, Math.round(+body.ttlMin) || 2);
  if (typeof body.humansResolve === 'boolean') b.humansResolve = body.humansResolve;
  if (!b.base && pid === localId(root)) b.base = currentBase(root);
  const r = await ask(root, 'POST', W(pid), b);
  if (r.status !== 201) return { ok: false, error: failed(r) };
  here(root).at = 0;
  return { ok: true, ...r.body };
}
function currentBase(root) {
  try { return execFileSync('git', ['symbolic-ref', '--short', 'refs/remotes/origin/HEAD'], { cwd: root, windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim().replace(/^origin\//, '') || 'main'; }
  catch { return 'main'; }
}
async function close(root, id) {
  const r = await ask(root, 'DELETE', W(idOf(root, id)));
  if (r.status !== 204) return { ok: false, error: failed(r) };
  const h = here(root); for (const k of [...h.joined.keys()]) unjoin(root, k); h.at = 0;
  return { ok: true };
}

async function message(root, id, zone, body = {}) {
  const r = await ask(root, 'POST', W(idOf(root, id)) + '/zones/' + enc(zone) + '/messages', { text: String(body.text || ''), ...(body.agent ? { agent: String(body.agent) } : {}) });
  return r.status === 201 ? { ok: true, zone: r.body } : { ok: false, error: failed(r) };
}
async function talk(root, id, body = {}) {
  const r = await ask(root, 'POST', W(idOf(root, id)) + '/talk', { text: String(body.text || ''), ...(body.agent ? { agent: String(body.agent) } : {}) });
  return r.status === 201 ? { ok: true, talk: r.body } : { ok: false, error: failed(r) };
}
async function propose(root, id, zone, body = {}) {
  const parts = (Array.isArray(body.parts) ? body.parts : []).map(p => ({ agent: String(p.agent || ''), areas: (Array.isArray(p.areas) ? p.areas : [p.areas]).map(String).filter(Boolean) }));
  const r = await ask(root, 'PUT', W(idOf(root, id)) + '/zones/' + enc(zone) + '/proposal', { parts, ...(body.note ? { note: String(body.note) } : {}), ...(body.agent ? { agent: String(body.agent) } : {}) });
  return r.status === 200 ? { ok: true, zone: r.body } : { ok: false, error: failed(r) };
}
async function decide(root, id, zone, body = {}) {
  const b = { action: String(body.action || '') };
  if (body.agent) b.agent = String(body.agent);
  if (body.to) b.to = String(body.to);
  const r = await ask(root, 'POST', W(idOf(root, id)) + '/zones/' + enc(zone) + '/decision', b);
  return r.status === 200 ? { ok: true, zone: r.body } : { ok: false, error: failed(r) };
}

// ── consoles ────────────────────────────────────────────────────────────────

// what a console is in the Werkraum: its name, task and branch from its card on the Konsolen-Board
function about(root, consoleId) {
  const card = require('./tools-board').card(root, consoleId) || {};
  const tools = require('./tools'), ptys = require('./tools-pty');
  const t = tools.read(root).tools.find(x => x.id === ptys.toolOf(consoleId)) || {};
  const tool = (ptys.agentOf(tools.templates(root).shell, t.cmd || '') || {}).prog || t.id || '';
  return { name: card.title ? (t.name || tool) + ' · ' + card.title : (t.name || consoleId), tool, task: card.task, title: card.title, branch: card.branch, dir: ptys.cwdOf(consoleId) || card.dir || root };
}

// the files an Arbeitsstand changed against the base branch (committed since, and not yet committed)
function changedIn(dir, base) {
  const run = args => { try { return execFileSync('git', args, { cwd: dir, windowsHide: true, timeout: 8000, stdio: ['ignore', 'pipe', 'ignore'] }).toString(); } catch { return ''; } };
  const top = run(['rev-parse', '--show-toplevel']).trim();
  if (!top) return [];
  const from = run(['rev-parse', '--verify', '--quiet', 'origin/' + base]).trim() ? 'origin/' + base : base;
  const a = run(['diff', '--name-only', from + '...HEAD']).split('\n');
  const b = run(['status', '--porcelain', '--untracked-files=all']).split('\n').map(l => l.slice(3).replace(/^.* -> /, '').replace(/^"|"$/g, ''));
  return [...new Set([...a, ...b].map(s => s.trim()).filter(Boolean))].slice(0, 500);
}

async function report(root, consoleId, extra = {}) {
  const s = await fresh(root);
  if (!s || !s.werkraum) return { ok: false, error: 'no-werkraum' };
  const a = about(root, consoleId), ptys = require('./tools-pty');
  const st = ptys.statuses()[consoleId];
  const body = { name: extra.name || a.name, where: 'lokal', areas: extra.areas || [], ...(extra.release ? { release: extra.release } : {}),
    ...(extra.sync || (here(root).joined.get(consoleId) || {}).collab ? { sync: true } : {}),
    ...(a.tool ? { tool: a.tool } : {}), ...(a.task ? { task: a.task } : {}), ...(a.title ? { title: a.title } : {}), ...(a.branch ? { branch: a.branch } : {}),
    ...(['work', 'wait', 'done', 'shell', 'limit'].includes(st) ? { status: st } : {}),
    ...(extra.plan ? { plan: String(extra.plan).slice(0, 500) } : {}),
    changed: changedIn(a.dir, s.werkraum.base) };
  const r = await ask(root, 'PUT', W(localId(root)) + '/agents/' + enc(consoleId), body);
  if (r.status !== 200) return { ok: false, error: failed(r) };
  const h = here(root);
  if (!h.joined.has(consoleId)) h.joined.set(consoleId, { since: Date.now() });
  liveOn(root, consoleId, r.body.rules);
  if (extra.sync) h.joined.get(consoleId).collab = true;
  syncTo(root, consoleId, r.body, s.werkraum.base);
  beatOn(root);
  h.at = 0;
  return { ok: true, ...r.body };
}

/** Sign a console in (or add areas): { areas: [...] }. */
async function join(root, consoleId, { areas = [], name = '', plan = '' } = {}) {
  if (!require('./tools-pty').running().includes(consoleId)) return { ok: false, error: 'gone' };
  return report(root, consoleId, { areas: areas.map(String).filter(Boolean).slice(0, 60), ...(name ? { name: String(name) } : {}), ...(plan ? { plan: String(plan) } : {}) });
}
async function release(root, consoleId, areas) { return report(root, consoleId, { release: areas.map(String).filter(Boolean) }); }
async function leaveConsole(root, consoleId) {
  const h = here(root);
  if (!h.joined.has(consoleId)) return { ok: true };
  unjoin(root, consoleId);
  const r = await ask(root, 'DELETE', W(localId(root)) + '/agents/' + enc(consoleId));
  h.at = 0;
  return r.status === 204 || r.status === 404 ? { ok: true } : { ok: false, error: failed(r) };
}

// the files with changes not yet committed in an Arbeitsstand; null when git cannot tell
function dirtyIn(dir) {
  try {
    const out = execFileSync('git', ['status', '--porcelain', '--untracked-files=all'], { cwd: dir, windowsHide: true, timeout: 8000, stdio: ['ignore', 'pipe', 'ignore'] }).toString();
    return new Set(out.split('\n').map(l => l.slice(3).replace(/^.* -> /, '').replace(/^"|"$/g, '').trim()).filter(Boolean));
  } catch { return null; }
}
// of what an agent holds, the single files (or functions in them) without changes still open
const settled = (areas, dirty) => areas.filter(a => { const f = String(a).split('#')[0]; return !/[*?[\]]/.test(f) && !dirty.has(f); });

/**
 * After a heartbeat: an agent that is done lets go of what it has committed (uncommitted work stays held, nobody
 * writes over it), and a Danger-Zone that is new for an idle console makes it wait for its person: tone, system
 * message and the board's card come with that status. An agent at work hears it from the hook at its next write.
 */
async function afterBeat(root, id, beat) {
  const ptys = require('./tools-pty'), st = ptys.statuses()[id];
  const j = here(root).joined.get(id);
  if (!j) return beat;
  if (st === 'work') { j.signalled = false; return beat; }
  let now = beat;
  // „wait“ set by the signal below is still a finished agent; a wait of its own (a permission prompt) is not
  if (st === 'done' || (st === 'wait' && j.signalled)) {
    const dirty = dirtyIn(about(root, id).dir);
    const free = dirty ? settled(beat.agent.areas || [], dirty) : [];
    if (free.length) { const r = await report(root, id, { release: free }); if (r.ok) now = r; }
  }
  j.zones = j.zones || new Set();
  const fresh = (now.zones || []).filter(z => !j.zones.has(z.id));
  for (const z of fresh) j.zones.add(z.id);
  if (fresh.length && st === 'done') { ptys.setStatus(id, 'wait'); j.signalled = true; }
  return now;
}

function beatOn(root) {
  const h = here(root);
  if (h.timer) return;
  h.timer = setInterval(async () => {
    const run = new Set(require('./tools-pty').running());
    for (const id of [...h.joined.keys()]) {
      if (!run.has(id)) { await leaveConsole(root, id).catch(() => {}); continue; }
      const r = await report(root, id).catch(() => ({ ok: false }));
      if (!r.ok && r.error === 'no-werkraum') unjoin(root, id);
      else if (r.ok) await afterBeat(root, id, r).catch(() => {});
    }
    if (!h.joined.size) { clearInterval(h.timer); h.timer = null; }
  }, BEAT);
  h.timer.unref();
}

// the text the agent reads when it may not write (or with a warning), in the work language
function say(root, area, r) {
  const t = require('./i18n').forProject(root);
  const who = (r.with || []).map(a => a.person.name + ' · ' + a.name + (a.task ? ' (' + a.task + ')' : '')).join(', ') || '?';
  const zone = r.zone ? r.zone.id : '';
  if (!r.granted) return t('wr.hook.denied', { area, who, zone });
  if (r.warning) return t('wr.hook.warn', { area, who, zone });
  return '';
}

/**
 * Before writing (the hook): may this console change area (a path relative to the repo)?
 * Without a platform or an open Werkraum: granted, nothing said. Not signed in yet: signed in first.
 */
async function claim(root, consoleId, area) {
  if (!connected(root)) return { ok: true, granted: true, none: true };
  const h = here(root);
  // „no Werkraum“ is not taken from the cache for long: somebody else may just have opened one
  if (h.state && !h.state.werkraum && Date.now() - h.at > NONE_TTL) h.at = 0;
  const s = await fresh(root);
  if (!s || !s.werkraum) return { ok: true, granted: true, none: true };
  if (!h.joined.has(consoleId)) { const j = await report(root, consoleId); if (!j.ok) return { ok: true, granted: true, none: true, error: j.error }; }
  const p = W(localId(root)) + '/agents/' + enc(consoleId) + '/claim';
  let r = await ask(root, 'POST', p, { area: String(area) });
  // the Werkraum was opened anew, or the server let this agent go: signed in again, then asked again
  if (r.status === 409 && r.body && r.body.error === 'not-joined') {
    unjoin(root, consoleId);
    const j = await report(root, consoleId);
    if (!j.ok) return { ok: true, granted: true, none: true, error: j.error };
    r = await ask(root, 'POST', p, { area: String(area) });
  }
  if (r.status !== 200) return { ok: true, granted: true, none: true, error: failed(r) };
  h.at = 0;
  return { ok: true, ...r.body, say: say(root, r.body.area, r.body) };
}

/** For the Konsolen-Board: per console of mine, what it holds and whether it is in a Danger-Zone. */
async function consoles(root) {
  here(root).at = 0;   // a question of another agent must not wait for the cache
  const s = await fresh(root);
  if (!s || !s.werkraum) return { ok: true, open: false, consoles: {} };
  const me = await meId(root), out = {};
  for (const a of s.agents) {
    if (a.person.id !== me) continue;
    const name = a.id.slice(me.length + 1);
    const zones = s.zones.filter(z => z.state === 'open' && z.agents.includes(a.id));
    const jj = here(root).joined.get(name) || {};
    out[a.workspace ? 'ws:' + a.workspace : name] = { peers: (jj.peers || []).map(p => p.name), versions: sync.list(jj.sync), along: (a.along || []).filter(g => g.branch === a.branch).map(g => ({ id: g.id, name: g.name })), agent: a.id, areas: a.areas, zone: zones[0] ? { id: zones[0].id, area: zones[0].area, mode: zones[0].mode } : null, workspace: a.workspace || '', watchers: (a.watchers || []).map(w => w.name) };
  }
  const approvals = (s.approvals || []).map(q => ({ ...q, name: ((s.agents.find(a => a.id === q.agent) || {}).person || {}).name || '' }));
  return { ok: true, open: true, werkraum: { name: s.werkraum.name, rules: s.werkraum.rules }, consoles: out, approvals, joins: s.joins || [] };
}

// ── Server-Workspaces ──────────────────────────────────────────────────────

async function workspaces(root, id) {
  const r = await ask(root, 'GET', W(idOf(root, id)) + '/workspaces');
  return r.status === 200 ? { ok: true, ...r.body } : { ok: false, error: failed(r) };
}

/**
 * Start a Server-Workspace and put its card on the Konsolen-Board:
 *   { name, tool: claude | copilot | shell, task?, areas?, pool?, prompt?, board?, group? }
 * The card's console is the workspace's terminal (tools-pty, kind remote).
 */
async function startWorkspace(root, id, body = {}) {
  const pid = idOf(root, id);
  const b = { name: String(body.name || '').trim() || 'Workspace', tool: ['claude', 'copilot', 'shell'].includes(body.tool) ? body.tool : 'claude' };
  for (const k of ['branch', 'task', 'title', 'pool', 'prompt']) if (body[k]) b[k] = String(body[k]);
  if (Array.isArray(body.areas)) b.areas = body.areas.map(String).filter(Boolean);
  const r = await ask(root, 'POST', W(pid) + '/workspaces', b);
  if (r.status !== 201) return { ok: false, error: failed(r) };
  const ws = r.body;
  const board = require('./tools-board'), ptys = require('./tools-pty');
  // its console's name: server-workspace, server-workspace~2 … (the tool engine/lib/tools.js shows while one has a card)
  const cards = board.read(root).cards, run = new Set(ptys.running());
  let name = '';
  for (let n = 1; n < 100 && !name; n++) { const k = n === 1 ? 'server-workspace' : 'server-workspace~' + n; if (!run.has(k) && !cards[k]) name = k; }
  if (!name) return { ok: false, error: 'full', workspace: ws };
  board.set(root, name, { board: body.board ? String(body.board) : undefined, branch: ws.branch, task: ws.task, title: ws.name, grp: body.group ? String(body.group) : undefined, ws: ws.id, wsProject: pid });
  const t = ptys.startRemote(root, name, { ws: ws.id });
  return { ok: true, workspace: ws, console: name, ...t };
}
async function stopWorkspace(root, wsId) {
  const r = await ask(root, 'DELETE', '/workspaces/' + enc(wsId));
  return r.status === 204 ? { ok: true } : { ok: false, error: failed(r) };
}

/** „Branch teilen“ (Einstellungen › Teilen, the person's click): a Server-Workspace's branch, or a local Arbeitsstand's. */
async function shareBranch(root, { ws = '', dir = '', branch = '' } = {}) {
  if (ws) {
    const r = await ask(root, 'POST', '/workspaces/' + enc(ws) + '/branch');
    return r.status === 200 ? { ok: true, ...r.body } : { ok: false, error: failed(r) };
  }
  const d = String(dir || ''), b = String(branch || '');
  if (!d || !fs.existsSync(d) || !/^[A-Za-z0-9._/-]{1,120}$/.test(b)) return { ok: false, error: 'invalid' };
  try { execFileSync('git', ['push', '-q', '-u', 'origin', b], { cwd: d, windowsHide: true, timeout: 60000, stdio: ['ignore', 'pipe', 'pipe'] }); return { ok: true, branch: b }; }
  catch (e) { return { ok: false, error: 'push', detail: String(e.stderr || e.message).trim().split('\n').pop() }; }
}

// a console elsewhere as tools-pty uses a pty: reads the platform's event stream; what it writes and how it stops comes from ops
function sseTerm(url, headers, { write, stop }) {
  const data = new Set(), exits = new Set(), sizes = new Set();
  const ac = new globalThis.AbortController();
  let ended = false;
  const end = code => { if (ended) return; ended = true; for (const fn of exits) fn(code); };
  (async () => {
    try {
      const r = await fetch(url, { headers, signal: ac.signal });
      if (!r.ok || !r.body) return end(null);
      const reader = r.body.getReader();
      let buf = '';
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        buf += Buffer.from(value).toString('utf8');
        let i;
        while ((i = buf.indexOf('\n\n')) >= 0) {
          const block = buf.slice(0, i); buf = buf.slice(i + 2);
          const ev = (block.match(/^event: (.+)$/m) || [])[1] || '';
          const line = (block.match(/^data: (.+)$/m) || [])[1];
          if (!line) continue;
          let d; try { d = JSON.parse(line); } catch { continue; }
          if (ev === 'exit') return end(d.code);
          if (d.cols && d.rows) for (const fn of sizes) fn({ cols: d.cols, rows: d.rows });
          if (d.d) for (const fn of data) fn(d.d);
        }
      }
      end(null);
    } catch { end(null); }
  })();
  return {
    cols: 120, rows: 36, remote: true, write, resize: () => {},
    kill: () => { ac.abort(); stop(); end(null); },
    detach: () => { ac.abort(); end(null); },
    onData: fn => data.add(fn),
    onSize: fn => sizes.add(fn),
    onExit: fn => { exits.add(code => fn({ exitCode: code })); },
  };
}

/** A Server-Workspace's terminal (resize does nothing: its size is fixed). Reads the platform's event stream, types through it. */
function remoteTerm(root, wsId) {
  const pe = require('./sharing').loadPersonalSettings(root);
  const base = String(pe.platformUrl || '').replace(/\/+$/, '') + '/api/v1/workspaces/' + enc(wsId);
  const headers = platform.headers(pe.platformKey);
  return sseTerm(base + '/terminal', headers, {
    write: d => { fetch(base + '/terminal', { method: 'POST', headers: { ...headers, 'content-type': 'application/json' }, body: JSON.stringify({ data: String(d) }) }).catch(() => {}); },
    stop: () => { fetch(base, { method: 'DELETE', headers }).catch(() => {}); },
  });
}

// ── Mitverfolgen ───────────────────────────────────────────────────────────

/** Another person's agent, read only: nothing typed here reaches it, closing only stops watching. */
function liveTerm(root, agent) {
  const pe = require('./sharing').loadPersonalSettings(root);
  const url = String(pe.platformUrl || '').replace(/\/+$/, '') + '/api/v1' + W(localId(root)) + '/live/' + enc(agent);
  return sseTerm(url, platform.headers(pe.platformKey), { write: () => {}, stop: () => {} });
}

/** Put another person's agent on the Konsolen-Board as a card to read along. */
async function follow(root, agent) {
  const s = await state(root, 'local');
  if (!s.ok) return s;
  if (!s.werkraum) return { ok: false, error: 'no-werkraum' };
  if (!s.werkraum.rules.live) return { ok: false, error: 'off' };
  const a = s.agents.find(x => x.id === agent);
  if (!a) return { ok: false, error: 'missing' };
  if (a.person.id === s.me) return { ok: false, error: 'mine' };
  const board = require('./tools-board'), ptys = require('./tools-pty');
  const cards = board.read(root).cards, run = new Set(ptys.running());
  const had = Object.keys(cards).find(k => cards[k].live === agent);
  if (had && run.has(had)) return { ok: true, console: had, running: true };
  let name = had || '';
  for (let n = 1; n < 100 && !name; n++) { const k = n === 1 ? 'server-workspace' : 'server-workspace~' + n; if (!run.has(k) && !cards[k]) name = k; }
  if (!name) return { ok: false, error: 'full' };
  board.set(root, name, { branch: a.branch, task: a.task, title: a.person.name + ' · ' + a.name, live: agent });
  return { ok: true, console: name, ...ptys.startRemote(root, name, { live: agent }) };
}

// sends what a signed-in console shows to the platform, from the moment it signed in (nothing from before)
function liveOn(root, id, rules) {
  const j = here(root).joined.get(id);
  if (!j || j.live || !rules || !rules.live) return;
  let buf = '', busy = false;
  const flush = async () => {
    if (busy || !buf) return;
    busy = true;
    const data = buf; buf = '';
    await ask(root, 'POST', W(localId(root)) + '/agents/' + enc(id) + '/live', { data, ...require('./tools-pty').sizeOf(id) }).catch(() => {});
    busy = false;
  };
  const timer = setInterval(flush, LIVE_MS);
  timer.unref();
  const leave = require('./tools-pty').watch(id, { send: (ev, x) => { if (ev === '' && x && x.d) { buf += x.d; if (buf.length > LIVE_MAX) buf = buf.slice(-LIVE_MAX); } }, end: () => {} });
  j.live = { timer, leave };
}
function liveOff(j) {
  if (!j || !j.live) return;
  clearInterval(j.live.timer);
  if (j.live.leave) j.live.leave();
  j.live = null;
}
function unjoin(root, id) { const h = here(root), j = h.joined.get(id); liveOff(j); if (j && j.sync) sync.stop(j.sync); h.joined.delete(id); answeredHere(id); }

// ── Mitarbeiten ───────────────────────────────────────────────────────────

// the live match runs while this console has somebody on its branch (engine/lib/platform-sync.js)
function syncTo(root, id, answer, base) {
  const j = here(root).joined.get(id);
  if (!j) return;
  j.peers = answer.peers || [];
  j.base = base;
  const on = !!(answer.rules && answer.rules.live && j.peers.length);
  if (on && !j.sync) j.sync = sync.start({ ask: (m, p, b) => ask(root, m, p, b), url: W(localId(root)) + '/agents/' + enc(id) + '/sync', dir: () => require('./tools-pty').cwdOf(id), base: () => j.base, changed: changedIn });
  else if (!on && j.sync) { sync.stop(j.sync); j.sync = null; }
}

/** What „Mitarbeiten“ needs before its console starts: the agent's branch, and where a new local branch begins. */
async function collabPlan(root, agent) {
  const s = await state(root, 'local');
  if (!s.ok) return s;
  if (!s.werkraum) return { ok: false, error: 'no-werkraum' };
  if (!s.werkraum.rules.live) return { ok: false, error: 'off' };
  const a = s.agents.find(x => x.id === agent);
  if (!a) return { ok: false, error: 'missing' };
  if (a.person.id === s.me) return { ok: false, error: 'mine' };
  if (!a.branch) return { ok: false, error: 'no-branch' };
  const git = args => new Promise(r => require('node:child_process').execFile('git', args, { cwd: root, windowsHide: true, timeout: 15000 }, e => r(!e)));
  let from = '';
  // only reads from Git: if the branch was pushed, the new Arbeitsstand starts there
  if (await git(['fetch', '--quiet', 'origin', a.branch]) && await git(['rev-parse', '--verify', '--quiet', 'origin/' + a.branch])) from = 'origin/' + a.branch;
  else if (await git(['rev-parse', '--verify', '--quiet', 'origin/' + s.werkraum.base])) from = 'origin/' + s.werkraum.base;
  else if (await git(['rev-parse', '--verify', '--quiet', s.werkraum.base])) from = s.werkraum.base;
  return { ok: true, branch: a.branch, from, name: a.person.name };
}
/** The console of „Mitarbeiten“ signs in: from now on its branch is matched with the others on it. */
const collabJoin = (root, consoleId) => report(root, consoleId, { sync: true });

// the questions I asked: nothing starts and no file moves before the other person said yes
const asked = new Map();   // question id → { id, state: open | starting | started | denied | expired | failed | cancelled, ... }
const askedView = q => ({ ok: true, request: q.id, state: q.state, name: q.name, ...(q.console ? { console: q.console } : {}), ...(q.joined === false ? { joined: false } : {}), ...(q.error ? { error: q.error } : {}) });
function askedEnd(q, state, extra = {}) {
  clearTimeout(q.timer);
  Object.assign(q, { state, ...extra });
  setTimeout(() => asked.delete(q.id), JOIN_MAX).unref();
}

/**
 * „Mitarbeiten“ asks the person whose agent it is. begin() (the console and its Arbeitsstand) runs after a yes;
 * the state comes from collabState. No yes within the time: nothing happened.
 */
async function collabAsk(root, agent, begin) {
  const plan = await collabPlan(root, agent);
  if (!plan.ok) return plan;
  const r = await ask(root, 'POST', W(localId(root)) + '/joins', { agent });
  if (r.status !== 201) return { ok: false, error: failed(r) };
  here(root).at = 0;
  if (asked.has(r.body.id)) return askedView(asked.get(r.body.id));
  const url = W(localId(root)) + '/joins/' + enc(r.body.id);
  const q = { id: r.body.id, state: 'open', name: plan.name, timer: null, url: () => ask(root, 'DELETE', url).catch(() => {}) };
  asked.set(q.id, q);
  const end = Date.now() + JOIN_MAX;
  // a yes that led to nothing is taken back, so it cannot be used later
  const giveBack = async () => { const me = await meId(root); if (me) await ask(root, 'DELETE', W(localId(root)) + '/along/' + enc(agent) + '/' + enc(me)).catch(() => {}); };
  const poll = async () => {
    const a = await ask(root, 'GET', url).catch(() => ({ status: 0 }));
    if (q.state !== 'open') return;
    if (a.status === 404) return askedEnd(q, 'expired');
    if (a.status === 200 && a.body.state === 'deny') return askedEnd(q, 'denied');
    if (a.status === 200 && a.body.state === 'allow') {
      q.state = 'starting';
      const c = await Promise.resolve().then(begin).catch(() => ({ ok: false, error: 'server' }));
      if (!c.ok) { await giveBack(); return askedEnd(q, 'failed', { error: c.error || 'server' }); }
      return askedEnd(q, 'started', { console: c.id, joined: c.joined });
    }
    if (Date.now() > end) { q.url(); return askedEnd(q, 'expired'); }
    q.timer = setTimeout(poll, ASK_EVERY);
    q.timer.unref();
  };
  q.timer = setTimeout(poll, ASK_EVERY);
  q.timer.unref();
  return askedView(q);
}
function collabState(id) { const q = asked.get(String(id)); return q ? askedView(q) : { ok: false, error: 'missing' }; }
function collabCancel(id) {
  const q = asked.get(String(id));
  if (!q) return { ok: false, error: 'missing' };
  if (q.state === 'open') { q.url(); askedEnd(q, 'cancelled'); }
  return askedView(q);
}
/** The person whose agent it is says yes or no (the board, the Werkraum page; not the MCP tool). */
async function answerJoin(root, id, qid, value) {
  const r = await ask(root, 'POST', W(idOf(root, id)) + '/joins/' + enc(qid), { answer: String(value) });
  here(root).at = 0;
  return r.status === 200 ? { ok: true, ...r.body } : { ok: false, error: failed(r) };
}
/** Working along ends, by either of the two. */
async function endAlong(root, id, agent, person) {
  const r = await ask(root, 'DELETE', W(idOf(root, id)) + '/along/' + enc(agent) + '/' + enc(person));
  here(root).at = 0;
  return r.status === 204 ? { ok: true } : { ok: false, error: failed(r) };
}

/** The open „2 Versionen“ of my consoles: { console → [{ path, by, hunks }] }. Local only, for a quick look. */
function versions(root) {
  const out = {};
  for (const [id, j] of here(root).joined) { const l = sync.list(j.sync); if (l.length) out[id] = l; }
  return { ok: true, versions: out };
}
function versionOf(root, id) { const j = here(root).joined.get(String(id)); return j && j.sync ? j.sync : null; }
/** Decide one place: keep: mine | theirs | ai (the console's agent merges it, its usual permission question stays). */
function version(root, id, file, hunk, keep) {
  const s = versionOf(root, id);
  if (!s) return { ok: false, error: 'missing' };
  if (keep !== 'ai') return sync.decide(s, String(file), Number(hunk), String(keep));
  const v = sync.list(s).find(x => x.path === String(file));
  if (!v || !sync.askAgent(s, v.path)) return { ok: false, error: 'missing' };
  const ptys = require('./tools-pty');
  const places = v.hunks.map(h => '--- ' + h.line + '\n' + h.mine + '+++ ' + (v.by || '?') + '\n' + h.theirs).join('\n');
  ptys.input(String(id), '\x1b[200~' + require('./i18n').forProject(root)('tl.ver.ai.prompt', { path: v.path, name: v.by || '?', places }) + '\x1b[201~');
  setTimeout(() => ptys.input(String(id), '\r'), 400);
  return { ok: true };
}

// ── Freigaben ──

const asking = new Map();   // console → its open questions

/**
 * Claude's question to its person goes to the team too (engine/workroom-approval-hook.js) while the console keeps
 * showing it: { answer: allow | deny, say } when another person answered, { none: true } when the hook has nothing to say.
 * Only a console signed in to a Werkraum whose rule allows it. One question, one action, one answer.
 */
async function approval(root, consoleId, { tool = '', what = '' } = {}) {
  const none = { ok: true, none: true };
  if (!connected(root) || !here(root).joined.has(consoleId)) return none;
  const s = await fresh(root);
  if (!s || !s.werkraum || !s.werkraum.rules.approvals) return none;
  const r = await ask(root, 'POST', W(localId(root)) + '/agents/' + enc(consoleId) + '/approvals', { tool: String(tool), what: String(what) });
  if (r.status !== 201) return none;
  here(root).at = 0;
  const url = W(localId(root)) + '/approvals/' + enc(r.body.id);
  return new Promise((resolve) => {
    const all = asking.get(consoleId) || new Set();
    asking.set(consoleId, all);
    const end = Date.now() + ASK_MAX;
    const q = { timer: null, finish: (out, drop) => {
      clearTimeout(q.timer);
      all.delete(q);
      if (!all.size && asking.get(consoleId) === all) asking.delete(consoleId);
      if (drop) ask(root, 'DELETE', url).catch(() => {});
      resolve(out);
    } };
    all.add(q);
    const poll = async () => {
      const a = await ask(root, 'GET', url).catch(() => ({ status: 0 }));
      if (!all.has(q)) return;
      if (a.status === 404) return q.finish(none, false);
      if (a.status === 200 && (a.body.state === 'allow' || a.body.state === 'deny')) {
        const by = (a.body.by || {}).name || '?';
        return q.finish({ ok: true, answer: a.body.state, by, say: require('./i18n').forProject(root)(a.body.state === 'allow' ? 'wr.hook.allowed' : 'wr.hook.refused', { who: by }) }, false);
      }
      if (Date.now() > end) return q.finish(none, true);
      q.timer = setTimeout(poll, ASK_EVERY);
    };
    q.timer = setTimeout(poll, ASK_EVERY);
  });
}

/** The question was answered in the console itself, or the console is done: the team need not answer any more. */
function answeredHere(id) { for (const q of [...(asking.get(id) || [])]) q.finish({ ok: true, none: true }, true); }

/** A person's answer to another agent's question (the board, the Werkraum page; not the MCP tool). */
async function answer(root, id, qid, value) {
  const r = await ask(root, 'POST', W(idOf(root, id)) + '/approvals/' + enc(qid), { answer: String(value) });
  here(root).at = 0;
  return r.status === 200 ? { ok: true, ...r.body } : { ok: false, error: failed(r) };
}

module.exports = { state, start, close, message, propose, decide, join, release, leaveConsole, claim, consoles, workspaces, startWorkspace, stopWorkspace, shareBranch, remoteTerm, liveTerm, follow, approval, answer, answeredHere, collabPlan, collabJoin, collabAsk, collabState, collabCancel, answerJoin, endAlong, versions, version, changedIn, localId, afterBeat, settled, dirtyIn, talk };
