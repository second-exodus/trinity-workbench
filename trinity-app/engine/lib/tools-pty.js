'use strict';

const fs = require('node:fs'), path = require('node:path');

/**
 * The real consoles of the Werkzeuge (kind shell, engine/lib/tools.js): one pseudo-terminal per tool through
 * node-pty, the only native package Trinity uses — optional: without it the page says how to add it.
 * A tool may run several consoles: the first is named like the tool (`powershell`), each further one gets a
 * number (`powershell~2`) — that name is what the page, the WebSocket and Trinity use.
 * A console keeps running when its dock is folded or the page reloads; the page reattaches and gets
 * what came meanwhile (backlog). Closing its tab ends it, so does leaving the developer mode.
 *
 * What Trinity may read (the chat's „liest mit“) is the last lines as plain text, escape codes removed.
 * Typing goes only through input() — the page sends what the person types, or a command Trinity
 * suggested and the person inserted with a click (it is never run without their Enter).
 */

let ptyMod;   // undefined = not tried, null = not installed
function pty() {
  if (ptyMod === undefined) { try { ptyMod = require('node-pty'); } catch { ptyMod = null; } }
  return ptyMod;
}
const available = () => !!pty();

const sessions = new Map();   // console name (tool id, or tool id~n) → { p, raw, lines, part, subs, exit, st, agent, hooked }

/*
 * What a console does (Konsolen-Board, docs/werkzeuge.md → Status):
 *   work  an agent works       wait  it waits for the person (a question, a permission)
 *   done  it is ready for input        shell  no agent: no status, only when output came last
 *   limit its agent stopped at its usage limit (templates.json → shell.agents.<prog>.limit, read from the output,
 *         also for Claude: its hooks say nothing about a limit); until it works again or the time it names is over
 * Claude reports it through its own hooks (engine/console-status-hook.js, only in consoles Trinity starts);
 * every other agent is read from its output: output in the last moments → work; quiet and the last lines end
 * with a question (templates.json → shell.status.ask) → wait; else → done.
 */
const STATES = ['work', 'wait', 'done', 'shell', 'limit'];
const hearers = new Set();
/**
 * Who hears status changes besides the console's own watchers: tools-http (a live event for every page), engine/ui.js
 * (the Hooks konsole:wartet / konsole:fertig of the Übersicht). Returns how to stop listening.
 */
function listen(fn) { if (typeof fn !== 'function') return () => {}; hearers.add(fn); return () => hearers.delete(fn); }
function onStatus(id, st, at) { for (const fn of hearers) { try { fn(id, st, at); } catch { /* one hearer gone */ } } }
const untilOf = s => (s && s.limit && s.limit.until) || '';
// can its agent go on through the Team-Topf (templates.json: pool, continueArgs)? sent with the status limit
const poolOf = s => !!(s && s.ag && s.ag.pool && Array.isArray(s.ag.continueArgs));
function setStatus(id, st, from = 'out') {
  const s = sessions.get(id);
  if (!s || s.exit !== null || !STATES.includes(st)) return { ok: false, error: s ? 'st' : 'gone' };
  if (from === 'hook') {
    s.hooked = true;
    // at the limit Claude's Stop hook still says "done": the limit stays until it works again (a new prompt)
    if (s.limit && st !== 'work') return { ok: true };
  }
  if (s.limit && st !== 'limit') clearLimit(s);
  s.at = Date.now();
  if (st === 'done') require('./platform-workroom').answeredHere(id);
  if (s.st === st) return { ok: true };
  s.st = st;
  for (const sub of s.subs) sub.send('status', { st, at: s.at, until: untilOf(s), pool: st === 'limit' && poolOf(s) });
  onStatus(id, st, s.at);
  return { ok: true };
}
// the status read from the output (agents without hooks, and Claude before its first hook)
function guess(s) {
  if (!s.agent) return 'shell';
  const cfg = s.cfg.status || {};
  if (Date.now() - s.out < (cfg.quietMs || 2500)) return 'work';
  const tail = [...s.lines.slice(-8), s.part].map(l => l.trimEnd()).filter(Boolean).slice(-6).join('\n');
  let ask; try { ask = new RegExp(cfg.ask || '\\?\\s*$', 'im'); } catch { ask = /\?\s*$/m; }
  return ask.test(tail) ? 'wait' : 'done';
}
function outCame(id, s) {
  const prev = s.out, now = s.out = Date.now();
  if (!s.agent) return;
  const q = (s.cfg.status || {}).quietMs || 2500;
  // a single redraw (the prompt box, an echo of a key) is no work yet: only output that keeps coming
  // at the limit only the person's own input makes it work again: a redraw (a page attaching, a resize) is no new turn
  if (!s.hooked && s.st !== 'work' && (s.st !== 'limit' || s.typed)) { if (now - prev > q) s.first = now; else if (now - s.first > 600) setStatus(id, 'work'); }
  clearTimeout(s.quiet);
  s.quiet = setTimeout(() => {
    if (sessions.get(id) !== s || s.exit !== null) return;
    const l = s.limit ? null : limitIn(s);
    if (l) { s.limit = l; s.typed = false; armLimit(id, s); return setStatus(id, 'limit'); }
    if (!s.hooked && !s.limit) setStatus(id, guess(s));
  }, q + 50);
}

/**
 * The agent's limit in the lines since it last went on: { until: ISO | '', line } or null.
 * The pattern comes from templates.json (shell.agents.<prog>.limit); "resets 3pm" / "reset at 15:30" gives the time.
 */
function limitIn(s) {
  const pat = s.ag && s.ag.limit;
  // just started again (restart): what it shows of the conversation so far may still hold the old message
  if (!pat || Date.now() < (s.limitAfter || 0)) return null;
  let re; try { re = new RegExp(pat, 'i'); } catch { return null; }
  const fresh = [...s.lines.slice(Math.max(s.limitFrom || 0, s.lines.length - 12)), s.part];
  const line = fresh.map(l => l.trim()).filter(Boolean).reverse().find(l => re.test(l));
  return line ? { until: resetAt(line), line: line.slice(0, 300) } : null;
}
/**
 * When the limit is over, from the agent's line → ISO, '' when it names no time:
 * "resets 3pm", "reset at 15:00", "continuing automatically at 3:30 pm" (the next such time), "in 2h 5m", "in 40m".
 */
function resetAt(line, now = new Date()) {
  const text = String(line || '');
  const rel = /\bin\s+(?:(\d{1,3})\s*h(?:ours?)?)?\s*(?:(\d{1,3})\s*m(?:in(?:utes?)?)?)?\b/i.exec(text);
  if (rel && (rel[1] || rel[2])) return new Date(now.getTime() + ((+rel[1] || 0) * 60 + (+rel[2] || 0)) * 60000).toISOString();
  const m = /\b(?:resets?|automatically|until)\b(?:\s+at)?\s+(\d{1,2})(?::(\d{2}))?\s*(am|pm)?/i.exec(text);
  if (!m) return '';
  let h = +m[1]; const min = +(m[2] || 0), ap = (m[3] || '').toLowerCase();
  if (ap === 'pm' && h < 12) h += 12;
  if (ap === 'am' && h === 12) h = 0;
  if (h > 23 || min > 59) return '';
  const d = new Date(now); d.setHours(h, min, 0, 0);
  if (d <= now) d.setDate(d.getDate() + 1);
  return d.toISOString();
}
// the limit is over at its time: the console counts as ready again
function armLimit(id, s) {
  clearTimeout(s.limitTimer);
  const ms = s.limit.until ? Date.parse(s.limit.until) - Date.now() : 0;
  if (ms > 0 && ms < 2 ** 31 - 1) s.limitTimer = setTimeout(() => { if (sessions.get(id) === s && s.exit === null && s.limit) setStatus(id, 'done'); }, ms);
}
function clearLimit(s) { clearTimeout(s.limitTimer); s.limit = null; s.limitFrom = s.lines.length; }
/** The consoles at their limit, by name → { until, pool } (until '' when the agent named no time; pool: can go through the Team-Topf). */
const limits = () => Object.fromEntries([...sessions.entries()].filter(([, s]) => s.exit === null && s.limit).map(([id, s]) => [id, { until: s.limit.until, pool: poolOf(s) }]));
/** The agent's conversation in this console, as its hooks report it (Claude: session_id); kept over a restart. */
function setSession(id, v) {
  const s = sessions.get(id), x = String(v || '');
  if (s && /^[A-Za-z0-9_-]{8,100}$/.test(x)) s.session = x;
}
/** The conversation its agent reported last ('' when none came). */
const sessionOf = id => (sessions.get(id) || {}).session || '';
/** Can this console's agent go through the Team-Topf and start again in its conversation (templates.json: pool, continueArgs)? */
const canPool = id => { const s = sessions.get(id); return !!(s && s.exit === null && s.ag && s.ag.pool && Array.isArray(s.ag.continueArgs)); };
/** Every running console's status, by name. */
const statuses = () => Object.fromEntries([...sessions.entries()].filter(([, s]) => s.exit === null).map(([id, s]) => [id, s.st || 'shell']));

/** The agent a console's program is (templates.json → shell.agents, by program name), or null. */
function agentOf(cfg, cmd) {
  const prog = path.basename(String(cmd || '')).replace(/\.(exe|cmd|bat|ps1)$/i, '').toLowerCase();
  const a = (cfg.agents || {})[prog];
  return a && typeof a === 'object' ? { prog, ...a } : null;
}

/**
 * A path in a hook command that every shell reads the same: Claude Code runs hooks through PowerShell on Windows and
 * through sh elsewhere — a quoted path first is a syntax error in PowerShell ("…" "…" needs &), and & is one in sh.
 * So no quotes: forward slashes, and a path with spaces as its short 8.3 form on Windows (quoted only as a last resort).
 */
function hookPath(p) {
  let out = String(p);
  if (/\s/.test(out) && process.platform === 'win32') {
    try {
      const short = require('node:child_process').execFileSync('cmd.exe', ['/d', '/c', 'for %I in ("' + out + '") do @echo %~sI'], { windowsHide: true, timeout: 5000 }).toString().trim();
      if (short && !/\s/.test(short)) out = short;
    } catch { /* keep it */ }
  }
  out = out.replace(/\\/g, '/');
  return /\s/.test(out) ? '"' + out + '"' : out;
}

// Claude's hooks for Trinity's own consoles: one settings file, passed with --settings (the project's stay untouched)
function hookFile(root) {
  const node = hookPath(process.execPath), script = hookPath(path.join(__dirname, '..', 'console-status-hook.js'));
  const cmd = st => [{ type: 'command', command: node + ' ' + script + ' ' + st, timeout: 5 }];
  // the Werkraum (engine/workroom-hook.js): before a file is written, is it this console's area? (quiet without a Werkraum)
  const wr = [{ type: 'command', command: node + ' ' + hookPath(path.join(__dirname, '..', 'workroom-hook.js')), timeout: 10 }];
  // the Werkraum's Freigaben (engine/workroom-approval-hook.js): it runs beside Claude's own question and may wait for the team
  const ask = [{ type: 'command', command: node + ' ' + hookPath(path.join(__dirname, '..', 'workroom-approval-hook.js')), timeout: 1800 }];
  const settings = { hooks: {
    PermissionRequest: [{ matcher: '*', hooks: ask }],
    UserPromptSubmit: [{ hooks: cmd('work') }], PreToolUse: [{ matcher: '*', hooks: cmd('work') }, { matcher: 'Edit|Write|MultiEdit|NotebookEdit', hooks: wr }], PostToolUse: [{ matcher: '*', hooks: cmd('work') }],
    Notification: [{ hooks: cmd('wait') }], Stop: [{ hooks: cmd('done') }], SubagentStop: [{ hooks: cmd('keep') }],
  } };
  const f = path.join(root, '.cache', 'console-hooks.json');
  try { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, JSON.stringify(settings, null, 2) + '\n'); return f; } catch { return ''; }
}
function statusUrl(root) {
  try { const w = JSON.parse(fs.readFileSync(path.join(root, '.cache', 'workbench.json'), 'utf8')); return w.port ? 'http://127.0.0.1:' + w.port + '/api/tools/pty/status' : ''; } catch { return ''; }
}

// a console's name: the tool's id, a further one with ~2 … ~99
const NAME = /^([a-z0-9][a-z0-9-]{0,63})(?:~([2-9]|[1-9][0-9]))?$/;
/** The tool a console belongs to ('' for a name that is none). */
const toolOf = name => { const m = NAME.exec(String(name || '')); return m ? m[1] : ''; };
/** A free name for one more console of the tool: the tool id if none runs, else the lowest free number. */
function nextName(id) {
  if (!sessions.has(id) || sessions.get(id).exit !== null) return id;
  for (let n = 2; n < 100; n++) { const k = id + '~' + n; if (!sessions.has(k) || sessions.get(k).exit !== null) return k; }
  return '';
}

// escape sequences (CSI, OSC, single-character) out, carriage returns resolved: what a person would read
const ANSI = /\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)|\x1b\[[0-?]*[ -/]*[@-~]|\x1b[@-Z\\-_]/g;
function plain(chunk) { return chunk.replace(ANSI, '').replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/g, ''); }

function keep(s, text, cfg) {
  s.raw += text;
  if (s.raw.length > cfg.backlogBytes) s.raw = s.raw.slice(s.raw.length - cfg.backlogBytes);
  const parts = (s.part + plain(text)).split('\n');
  s.part = parts.pop();
  for (const l of parts) { const seg = l.split('\r').filter(x => x !== ''); s.lines.push(seg.length ? seg[seg.length - 1] : ''); }
  if (s.lines.length > cfg.keepLines) s.lines.splice(0, s.lines.length - cfg.keepLines);
}

// who watches a console: an event stream (stream) or a WebSocket (engine/lib/tools-ws.js), both as { send(event, data), end() }
const sse = res => ({
  send: (event, data) => { try { res.write((event ? 'event: ' + event + '\n' : '') + 'data: ' + JSON.stringify(data) + '\n\n'); } catch { /* gone */ } },
  end: () => { try { res.end(); } catch { /* gone */ } },
});

/** Start a console (name: the tool id, or tool id~n for a further one), or keep the one that runs. */
function start(root, id, { cols = 100, rows = 30, prompt = '', resume = false, model = '' } = {}) {
  // a Server-Workspace's card (Werkraum): its console is the workspace's terminal on the platform
  const remote = require('./tools-board').card(root, id);
  if (remote && remote.ws) return startRemote(root, id, { ws: remote.ws });
  const tools = require('./tools');
  const all = tools.read(root);
  const t = all.tools.find(x => x.id === toolOf(id));
  if (!t || t.kind !== 'shell') return { ok: false, error: 'missing' };
  if (!all.dev) return { ok: false, error: 'dev' };
  const old = sessions.get(id);
  if (old && old.exit === null) return { ok: true, running: true };
  const P = pty();
  if (!P) return { ok: false, error: 'nopty' };
  const r = tools.resolveCmd(tools.expand(root, t.cmd));
  if (!r) return { ok: false, error: 'notfound', cmd: t.cmd };
  // a card of the Konsolen-Board may have its own Arbeitsstand (git worktree): the console starts there
  const card = require('./tools-board').card(root, id);
  const cwd = card && card.dir && fs.existsSync(card.dir) ? card.dir : tools.dirOf(root, t);
  const cfg = tools.templates(root).shell;
  const agent = agentOf(cfg, t.cmd);
  // a fresh console: not marked as part of the session that started Trinity (templates.json → shell.dropEnv)
  const env = { ...process.env, TERM: 'xterm-256color', COLORTERM: 'truecolor' };
  for (const k of cfg.dropEnv || []) delete env[k];
  const args = (t.args || []).map(a => tools.expand(root, a));
  if (agent) {
    // who this console is, for the agent's hooks (engine/console-status-hook.js)
    const url = statusUrl(root);
    if (url) Object.assign(env, { TRINITY_CONSOLE: id, TRINITY_STATUS_URL: url, TRINITY_KEY: require('./tools-http').runKey(), TRINITY_WERKRAUM_URL: url.replace(/\/api\/tools\/pty\/status$/, '/api/tools/workroom/claim') });
    if (agent.hooks === 'claude' && url) { const f = hookFile(root); if (f) args.push('--settings', f); }
    // started again after its limit (restart): exactly its conversation (claude --resume <id>, the id from its hooks);
    // without one the folder's latest (claude --continue) — with two Claude consoles in one folder that may be the other's
    if (typeof resume === 'string' && resume && Array.isArray(agent.resumeArgs)) args.push(...agent.resumeArgs.map(a => String(a).replace(/\{session\}/g, resume)));
    else if (resume && Array.isArray(agent.continueArgs)) args.push(...agent.continueArgs.map(String));
    // a model chosen for this console (a workflow's role): where the program takes one (templates.json → modelArgs)
    if (model && /^[\w.:/@-]{1,80}$/.test(String(model)) && Array.isArray(agent.modelArgs)) args.push(...agent.modelArgs.map(a => String(a).replace(/\{model\}/g, String(model))));
    // a task as the first input: as arguments where the agent takes them (claude "…"), else typed in later (no Enter)
    if (prompt && Array.isArray(agent.promptArgs)) { for (const a of agent.promptArgs) args.push(String(a).replace(/\{prompt\}/g, prompt)); prompt = ''; }
  }
  let p;
  try {
    p = P.spawn(r.file, [...r.pre, ...args], {
      name: 'xterm-256color', cols: clamp(cols, 20, 400), rows: clamp(rows, 5, 200),
      cwd: fs.existsSync(cwd) ? cwd : root, env,
    });
  } catch (e) { return { ok: false, error: 'start', detail: String(e.message || e).slice(0, 200) }; }
  hookExit();
  // what empties a half-typed line before Trinity inserts a command (templates.json → shell.clearLine, by program)
  const prog = path.basename(String(t.cmd)).replace(/\.(exe|cmd|bat)$/i, '').toLowerCase(), cl = cfg.clearLine || {};
  const clear = String(cl[prog] ?? cl['*'] ?? '');
  const s = { p, raw: old ? old.raw : '', lines: old ? old.lines : [], part: '', subs: old ? old.subs : new Set(), exit: null, cfg, clear,
    agent: !!agent, ag: agent, limit: null, limitFrom: old ? old.lines.length : 0, limitAfter: resume ? Date.now() + 20000 : 0, session: old ? old.session : '', st: agent ? 'work' : 'shell', hooked: false, out: Date.now(), first: Date.now(), at: Date.now(), quiet: 0, cwd: fs.existsSync(cwd) ? cwd : root };
  sessions.set(id, s);
  p.onData(d => { keep(s, d, cfg); for (const sub of s.subs) sub.send('', { d }); outCame(id, s); });
  p.onExit(({ exitCode }) => {
    s.exit = exitCode; clearTimeout(s.quiet); clearTimeout(s.limitTimer);
    // ended for a restart (restart below): the pages keep watching, the new run comes into the same console
    if (s.restarting) return s.restarting(exitCode);
    for (const sub of s.subs) sub.send('exit', { code: exitCode });
    if (sessions.get(id) === s) onStatus(id, 'ended', Date.now());
  });
  if (prompt) setTimeout(() => { if (sessions.get(id) === s && s.exit === null) s.p.write(String(prompt).replace(/\r?\n/g, ' ')); }, (cfg.status || {}).typeAfterMs || 3000);
  return { ok: true, running: false, cwd: s.cwd };
}

/**
 * A Server-Workspace's console (engine/lib/platform-workroom.js → remoteTerm): the same session as a local one —
 * backlog, watchers, status read from the output (its hooks report to the platform, not here) — only that
 * ending it here stops the workspace, and Trinity ending (killAll) only lets go of it.
 */
function startRemote(root, id, { ws, live }) {
  const old = sessions.get(id);
  if (old && old.exit === null) return { ok: true, running: true };
  const tools = require('./tools');
  const cfg = tools.templates(root).shell;
  const ag = agentOf(cfg, 'claude');
  const wr = require('./platform-workroom');
  const p = live ? wr.liveTerm(root, live) : wr.remoteTerm(root, ws);
  const s = { p, raw: old ? old.raw : '', lines: old ? old.lines : [], part: '', subs: old ? old.subs : new Set(), exit: null, cfg, clear: '', remote: ws || live, readonly: !!live,
    agent: !!ag, ag, limit: null, limitFrom: 0, limitAfter: 0, session: '', st: ag ? 'work' : 'shell', hooked: false, out: Date.now(), first: Date.now(), at: Date.now(), quiet: 0, cwd: root };
  sessions.set(id, s);
  hookExit();
  // the backlog comes again with every new connection: the old one is replaced, not doubled
  if (p.onSize) p.onSize(size => { s.size = size; for (const sub of s.subs) sub.send('size', size); });
  let first = true;
  p.onData(d => { if (first) { first = false; s.raw = ''; s.lines = []; s.part = ''; } keep(s, d, cfg); for (const sub of s.subs) sub.send('', { d }); outCame(id, s); });
  p.onExit(({ exitCode }) => {
    s.exit = exitCode; clearTimeout(s.quiet);
    for (const sub of s.subs) sub.send('exit', { code: exitCode });
    if (sessions.get(id) === s) onStatus(id, 'ended', Date.now());
  });
  return { ok: true, running: false, cwd: root, remote: ws || live };
}

/**
 * Start a console's agent again in the same conversation (after its limit, with the Team-Topf on): it is asked to
 * end (templates.json → shell.agents.<prog>.exit, e.g. "/exit"), stopped after a few seconds if it does not,
 * then started with resumeArgs (its conversation's id, setSession) or continueArgs and the prompt as its first input.
 * The open pages stay attached.
 */
async function restart(root, id, { prompt = '', waitMs = 8000 } = {}) {
  const s = sessions.get(id);
  if (!s || s.exit !== null) return { ok: false, error: 'gone' };
  if (!s.ag || !Array.isArray(s.ag.continueArgs)) return { ok: false, error: 'agent' };
  const cols = s.p.cols || 100, rows = s.p.rows || 30;
  const ended = new Promise(resolve => { s.restarting = resolve; });
  if (s.clear) s.p.write(s.clear);
  s.p.write(String(s.ag.exit || '/exit') + '\r');
  const late = setTimeout(() => { try { s.p.kill(); } catch { /* gone meanwhile */ } }, waitMs);
  await ended;
  clearTimeout(late);
  const r = start(root, id, { cols, rows, prompt, resume: s.session || true });
  return r.ok ? { ok: true, id, session: s.session || '' } : { ...r, id };
}

const clamp = (n, lo, hi) => Math.min(hi, Math.max(lo, Math.round(+n) || lo));

/** Server-sent events for one console: first what came so far, then every new piece. */
function stream(req, res, id) {
  res.writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-cache', 'X-Accel-Buffering': 'no' });
  const leave = watch(id, sse(res));
  if (!leave) return;
  const ping = setInterval(() => { try { res.write(': ping\n\n'); } catch { /* gone */ } }, 25000);
  req.on('close', () => { clearInterval(ping); leave(); });
}

/** One watcher more: first what came so far, then every new piece; returns how to let go (null: nothing runs). */
function watch(id, sub) {
  const s = sessions.get(id);
  if (!s) { sub.send('exit', { code: null, none: true }); sub.end(); return null; }
  if (s.size) sub.send('size', s.size);
  sub.send('backlog', { d: s.raw });
  if (s.exit === null) sub.send('status', { st: s.st || 'shell', at: s.at, until: untilOf(s), pool: s.st === 'limit' && poolOf(s) });
  if (s.exit !== null) { sub.send('exit', { code: s.exit }); sub.end(); return null; }
  s.subs.add(sub);
  return () => s.subs.delete(sub);
}

function input(id, data, { clear = false } = {}) {
  const s = sessions.get(id);
  if (!s || s.exit !== null) return { ok: false, error: 'gone' };
  if (s.readonly) return { ok: false, error: 'readonly' };   // another person's agent, read along only
  if (s.limit) s.typed = true;
  // a key that answers Claude's question (Enter, Esc, a number): the team need not answer any more
  if (/^(?:\r|\x1b|[1-9])$/.test(String(data ?? ''))) require('./platform-workroom').answeredHere(id);
  if (clear && s.clear) s.p.write(s.clear);
  s.p.write(String(data ?? '').slice(0, 100000));
  return { ok: true };
}

const sizeOf = id => { const s = sessions.get(id); return s && s.p.cols && s.p.rows ? { cols: s.p.cols, rows: s.p.rows } : {}; };

function resize(id, cols, rows) {
  const s = sessions.get(id);
  if (!s || s.exit !== null) return { ok: false, error: 'gone' };
  try { s.p.resize(clamp(cols, 20, 400), clamp(rows, 5, 200)); } catch { /* ended meanwhile */ }
  return { ok: true };
}

function kill(id) {
  const s = sessions.get(id);
  if (!s) return { ok: true };
  sessions.delete(id);
  clearTimeout(s.quiet);
  if (s.exit === null) onStatus(id, 'ended', Date.now());
  for (const sub of s.subs) { sub.send('exit', { code: null }); sub.end(); }
  if (s.exit === null) { try { s.p.kill(); } catch { /* already gone */ } }
  return { ok: true };
}
// Trinity ends: a Server-Workspace keeps running on the platform, only its console here lets go
function killAll() { for (const [id, s] of [...sessions.entries()]) { if (s.remote && s.p.detach) { sessions.delete(id); s.p.detach(); } else kill(id); } }
/** Every console of one tool (the tool was removed). */
function killTool(tool) { for (const id of [...sessions.keys()]) if (toolOf(id) === tool) kill(id); }

/** Which consoles run, by name (for the dot in the list and the tabs after a reload). */
const running = () => [...sessions.entries()].filter(([, s]) => s.exit === null).map(([id]) => id);

/** The last lines as plain text — what Trinity reads when „liest mit“ is on. */
function context(id, n) {
  const s = sessions.get(id);
  if (!s) return null;
  const all = s.part ? [...s.lines, s.part] : s.lines;
  return all.slice(-(n || s.cfg.contextLines)).join('\n').replace(/\n{3,}/g, '\n\n').trim();
}

// consoles end with the server, also on Ctrl+C (a signal skips 'exit' unless someone listens)
let hooked = false;
function hookExit() {
  if (hooked) return;
  hooked = true;
  process.on('exit', killAll);
  for (const sig of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.once(sig, () => { killAll(); process.exit(130); });
}

/** Where a running console works (its Arbeitsstand or the tool's folder). */
const cwdOf = id => { const s = sessions.get(id); return s ? s.cwd : ''; };
/** Is the console's program an agent (Claude, Copilot …)? Then pasted text stays one input (bracketed paste). */
const isAgent = id => { const s = sessions.get(id); return !!(s && s.exit === null && s.agent); };

module.exports = { available, start, startRemote, stream, watch, input, resize, sizeOf, kill, killAll, killTool, running, context, plain, toolOf, nextName,
  setStatus, setSession, sessionOf, statuses, limits, canPool, listen, agentOf, cwdOf, isAgent, guess, restart, resetAt, STATES };
