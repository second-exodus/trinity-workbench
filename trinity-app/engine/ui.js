#!/usr/bin/env node
'use strict';

/**
 * ui.js — set the project up in a browser, for people who do not live in a terminal.
 *
 *   node trinity.js ui            # → http://localhost:3040/app/ (the workbench)
 *   node trinity.js ui --port 4000
 *   node trinity.js ui --no-open
 *   node trinity.js ui --live      # opens on the Live screen; when a workbench already runs, only a browser
 *                                  # (or nothing, if one is open: it switches itself)
 *
 * Deliberately dependency-free: plain node:http plus static files. A React/Next
 * wizard would mean shipping a build step and a few hundred megabytes of
 * node_modules into every project that clones the engine — for a page with six
 * screens. The engine has to stay something you can `git pull` in two seconds.
 *
 * The new workbench lives in ui/app/ and is served under /app/: Vue 3 as one vendored
 * file, ES modules straight in the browser, still no build step and no npm install.
 * The old page (ui/public/, the first setup) is gone since 2026-10-28: / leads to /app/.
 *
 * All the thinking lives in engine/lib/ (orchestrate, ledger, doctor, i18n); this
 * file is only transport. Both front-ends — this and the assistant — drive the same
 * orchestrator, so they cannot drift apart.
 *
 * The server is local-only (binds 127.0.0.1). Tokens it is handed stay in memory
 * for the life of the process: never written to disk, never sent back to the client.
 */

const fs   = require('node:fs');
const os   = require('node:os');
const http = require('node:http');
const path = require('node:path');
const { execSync, execFileSync } = require('node:child_process');

const { paths, findProjectRoot: locateProject, readProjectConfig: readConfigFile } = require('./lib/paths');
// the project config, with the project's sentence from its description (Memory › Projekt) for the setup
function readProjectConfig(dir) {
  const c = readConfigFile(dir);
  if (!c) return c;
  try { return { ...c, projectDescription: require('./lib/project-docs').projectSentence(dir) }; } catch { return c; }
}
const { forProject, translator, TEXTS, LANGS, resolveLang, langSource, setProjectLang, LOCALES_DIR } = require('./lib/i18n');
const { registrySource } = require('./lib/registry-source');
const orchestrate = require('./lib/orchestrate');
const doctor = require('./doctor.js');
const ledger = require('./lib/ledger.js');
const status = require('./status.js');
const { credentialHelperConfigured } = require('./lib/git-remote.js');
const envFile = require('./lib/env-file');
const sharing = require('./lib/sharing.js');
const flows = require('./lib/flows.js');
const kinds = require('./lib/kinds');
const sources = require('./lib/sources.js');
const skillsLib = require('./lib/skills');
const placeLib = require('./lib/skills-place');
const overviewLib = require('./lib/overview');
const live = require('./lib/live');
const verlaufLib = require('./lib/history');
const themesLib = require('./lib/themes');
const lookFile = require('./lib/look-file');
const mcpLib = require('./lib/mcp');
const mcpClient = require('./lib/mcp-client');
const workflowsLib = require('./lib/workflows');
const projectDocs = require('./lib/project-docs');
const linkedProjects = require('./lib/linked-projects');
const docTemplatesLib = require('./lib/doc-templates');
const documentation = require('./lib/documentation');
const rulesLib = require('./lib/rules');
const modulesLib = require('./lib/modules');
const templatesLib = require('./lib/module-templates');

const ROOT = locateProject();
// The new workbench (Vue 3, no build step): plain ES modules served as they are.
const APP_DIR = path.join(paths(ROOT).uiDir, 'app');

const [, , ...args] = process.argv;
// the word after a flag, or the fallback when the flag is missing or has nothing after it
const argVal = (flag, fallback) => {
  const at = args.indexOf(flag);
  const value = at < 0 ? undefined : args[at + 1];
  return value || fallback;
};
// a port asked for (--port, TRINITY_UI_PORT) is kept; the default moves on to the next free one when busy
// (a second workbench on this machine, e.g. started from Trinity.exe)
const PORT_ASKED = args.includes('--port') || !!process.env.TRINITY_UI_PORT;
// the Installer (a bench, lib/installer.js) listens on 3043, beside a workbench on 3040; it never opens a browser itself:
// on a server that would be the wrong one, and the link's key works once
const INSTALLER = require('./lib/bench').mode(ROOT) === 'server';
let PORT = parseInt(argVal('--port', process.env.TRINITY_UI_PORT || (INSTALLER ? '3043' : '3040')), 10);
// a restart after an update (POST /api/updates/restart) starts again without a new browser window
const RESTARTED = process.env.TRINITY_RESTARTED === '1';
const OPEN = !args.includes('--no-open') && !INSTALLER && !RESTARTED;
const LIVE = args.includes('--live');

const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8', '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.wasm': 'application/wasm', '.mp3': 'audio/mpeg' };

const ASSISTANTS = [
  { id: 'claude-code', label: 'Claude Code' },
  { id: 'cursor',      label: 'Cursor' },
  { id: 'copilot',     label: 'GitHub Copilot' },
  { id: 'windsurf',    label: 'Windsurf' },
  { id: 'openclaw',    label: 'OpenClaw' },
  { id: 'generic',     label: 'Other / generic' },
];

// ── helpers ───────────────────────────────────────────────────────────────────

const json = (res, code, body) => {
  const payload = JSON.stringify(body);
  res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8', 'Content-Length': Buffer.byteLength(payload) });
  res.end(payload);
};

function readBody(req) {
  return new Promise((done, fail) => {
    let raw = '';
    req.on('data', c => {
      raw += c;
      if (raw.length > 1e6) { fail(new Error('body too large')); req.destroy(); }
    });
    req.on('end', () => {
      try { done(raw ? JSON.parse(raw) : {}); } catch (e) { fail(e); }
    });
  });
}

/** A larger body for uploads (Memory › Assets): JSON with the file as base64, up to about 40 MB. */
function readBigBody(req, limit = 56e6) {
  return new Promise((done, fail) => {
    const parts = []; let n = 0;
    req.on('data', c => { n += c.length; if (n > limit) { fail(new Error('too large')); req.destroy(); } else parts.push(c); });
    req.on('end', () => { try { done(n ? JSON.parse(Buffer.concat(parts).toString('utf8')) : {}); } catch (e) { fail(e); } });
  });
}
const ASSET_MIME = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp', '.svg': 'image/svg+xml',
  '.mp4': 'video/mp4', '.webm': 'video/webm', '.mov': 'video/quicktime', '.mp3': 'audio/mpeg', '.m4a': 'audio/mp4', '.wav': 'audio/wav', '.ogg': 'audio/ogg', '.pdf': 'application/pdf', '.md': 'text/plain; charset=utf-8', '.json': 'application/json; charset=utf-8',
  '.html': 'text/html; charset=utf-8', '.htm': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.woff2': 'font/woff2', '.woff': 'font/woff' };
// what a page (asset type "page") may load next to it: its own styles, scripts, pictures, fonts, other pages — never data files
const PAGE_PARTS = new Set(['.html', '.htm', '.css', '.js', '.png', '.jpg', '.jpeg', '.gif', '.webp', '.svg', '.woff2', '.woff', '.mp4', '.webm', '.mp3', '.ogg', '.wav']);
/**
 * A page in its closed frame: a sandbox without the workbench's origin, no network (no fetch, no form, nothing from
 * outside), only what lies next to it in the project. Its own script runs when its type says so (Einstellungen › Assets).
 */
function pageHead(abs, scripts) {
  return { 'Content-Type': ASSET_MIME[path.extname(abs).toLowerCase()] || 'application/octet-stream', 'Cache-Control': 'no-cache', 'X-Content-Type-Options': 'nosniff',
    'Content-Security-Policy': `sandbox${scripts ? ' allow-scripts' : ''}; default-src 'none'; script-src ${scripts ? "'self' 'unsafe-inline'" : "'none'"}; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; img-src 'self' data: blob:; font-src 'self' data: https://fonts.gstatic.com; media-src 'self' data: blob:; connect-src 'none'; form-action 'none'; base-uri 'none'; frame-ancestors 'self'` };
}

function serveStatic(res, urlPath, dir) {
  const rel = urlPath === '/' || urlPath === '' ? 'index.html' : decodeURIComponent(urlPath).replace(/^\/+/, '');
  const file = path.join(dir, rel);
  // Never serve outside the box, whatever the URL claims.
  if (!file.startsWith(dir + path.sep) || !fs.existsSync(file) || !fs.statSync(file).isFile()) {
    res.writeHead(404, { 'Content-Type': 'text/plain' });
    return res.end('not found');
  }
  // no-cache: the browser asks again every time, so after an update it never mixes old and new modules;
  // the ETag (size + change time) lets it keep what did not change: 304 without reading the file
  const st = fs.statSync(file), tag = `W/"${st.size.toString(36)}-${Math.floor(st.mtimeMs).toString(36)}"`;
  const head = { 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-cache', ETag: tag };
  if (path.extname(file) !== '.html' && String((res.req && res.req.headers['if-none-match']) || '') === tag) { res.writeHead(304, head); return res.end(); }
  // a page of the app may be framed only by the workbench itself and the addresses in frameFrom (lib/frame.js, T-PW3I)
  if (path.extname(file) === '.html') head['Content-Security-Policy'] = 'frame-ancestors ' + require('./lib/frame').ancestors(readConfigFile(ROOT));
  // the workbench page names every module it needs at start, so the browser asks for all at once (lib/preload.js)
  if (dir === APP_DIR && rel === 'index.html') {
    delete head.ETag;
    let html = fs.readFileSync(file, 'utf8');
    try { html = require('./lib/preload').withPreload(html, APP_DIR); } catch { /* without the list it still works, only slower */ }
    res.writeHead(200, head);
    return res.end(html);
  }
  res.writeHead(200, head);
  fs.createReadStream(file).pipe(res);
}

function openBrowser(url) {
  const cmd = process.platform === 'win32' ? `start "" "${url}"`
    : process.platform === 'darwin' ? `open "${url}"`
    : `xdg-open "${url}"`;
  try { execSync(cmd, { stdio: 'ignore' }); } catch { /* the URL is printed anyway */ }
}

/**
 * First name for the welcome screen. git user.name first (that is what people
 * chose to be called), but CI identities like "Azure Pipeline Bot" are not a
 * person — fall back to the OS login ("max.muster" → "Max").
 * Empty string when nothing usable is found; the UI then greets without a name.
 */
// asked at every /api/state (start, every live refresh); git config takes ~0.1 s each, so kept a minute
const minute = fn => { let at = 0, v; return () => { if (!at || Date.now() - at > 60000) { v = fn(); at = Date.now(); } return v; }; };
const credentialHelper = minute(() => credentialHelperConfigured());
const displayName = minute(displayNameNow);
function displayNameNow() {
  const first = raw => {
    const part = String(raw || '').trim().split(/[\s._@]+/)[0] || '';
    return part.replace(/(^|-)(\p{L})/gu, (m, sep, c) => sep + c.toUpperCase());
  };
  try {
    const git = execSync('git config user.name', { cwd: ROOT, stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim();
    if (git && !/\b(bot|pipeline|build|ci|service)\b/i.test(git)) return first(git);
  } catch { /* no git or no name set */ }
  try { return first(os.userInfo().username); } catch { return ''; }
}

/**
 * Which assistant is this? The saved answer wins. Otherwise a hint from the process
 * that started us (Claude Code sets CLAUDECODE, Cursor and VS Code set TERM_PROGRAM),
 * then the folders each assistant keeps in the project. null = unclear → the UI asks.
 */
function detectAssistant(config) {
  if (config?.aiAssistant) return config.aiAssistant;
  if (process.env.CLAUDECODE) return 'claude-code';
  if (process.env.CURSOR_TRACE_ID || /cursor/i.test(process.env.TERM_PROGRAM || '')) return 'cursor';
  // the AI files sit in the start folder (above Trinity's own folder, when it has one)
  const has = rel => fs.existsSync(path.join(paths(ROOT).host, rel));
  const hits = [
    has('.claude') || has('CLAUDE.md') ? 'claude-code' : null,
    has('.cursor') || has('.cursorrules') ? 'cursor' : null,
    has('.github/copilot-instructions.md') ? 'copilot' : null,
    has('.windsurf') || has('.windsurfrules') ? 'windsurf' : null,
    has('SOUL.md') ? 'openclaw' : null,
  ].filter(Boolean);
  return hits.length === 1 ? hits[0] : null;
}

/** Does the project already test in a browser? Then testing areas are recommended. */
function hasPlaywright(config) {
  const dirs = [paths(ROOT).host, path.join(ROOT, config?.testDir || 'e2e-tests')];
  return dirs.some(d => ['ts', 'js', 'mjs', 'cjs'].some(ext => fs.existsSync(path.join(d, `playwright.config.${ext}`))));
}

/** Numbers for the workbench home: open tasks and skills that came from the catalogue. */
function homeNumbers() {
  const p = paths(ROOT);
  const count = dir => { try { return fs.readdirSync(dir).filter(n => !n.startsWith('.')).length; } catch { return 0; } };
  let catalogSkills = 0;
  try { catalogSkills = (JSON.parse(fs.readFileSync(p.waManifest, 'utf8')).skills || []).length; } catch { /* nothing fetched yet */ }
  // open tasks with their title, from every flow (lib/flows.js openTasks)
  const tasks = flows.openTasks(ROOT);
  return { openTasks: tasks.length, tasks: tasks.slice(0, 8), catalogSkills };
}

/**
 * Install the project's areas on this machine again (after Holen / Nicht für mich / skip chips).
 * fetch = also download what is missing; otherwise only re-apply what is cached.
 * Only the last line of output goes back — enough to say what failed.
 */
async function syncAreas(fetch) {
  const steps = fetch ? ['resolve-workspaces', 'apply-workspaces'] : ['apply-workspaces'];
  for (const s of steps) {
    const r = await orchestrate.runScript(ROOT, s, []);
    if (r.code !== 0) return { ok: false, step: s, detail: r.output.trim().split('\n').pop() };
  }
  return { ok: true };
}

// Live: the consoles of the board that have a Claude session, each with its role and the console it got work from
// (a hand-over link, the agent that delegated, the console that leads it); the group's name when they share one
function boardConsoles() {
  try {
    const B = require('./lib/tools-board').read(ROOT), P = require('./lib/tools-pty');
    const names = Object.keys(B.cards).filter(n => P.sessionOf && P.sessionOf(n));
    const parentOf = n => {
      const hand = B.links.find(l => l.kind === 'hand' && l.b === n && names.includes(l.a)); if (hand) return hand.a;
      const d = B.cards[n].dlg; const byRole = d && names.find(m => m !== n && (B.cards[m].role || m) === d); if (byRole) return byRole;
      return names.find(m => m !== n && (B.cards[m].leads || []).includes(n)) || '';
    };
    const consoles = names.map(n => ({ name: n, role: B.cards[n].role || n, session: P.sessionOf(n), parent: parentOf(n) }));
    const grps = [...new Set(names.map(n => B.cards[n].grp).filter(Boolean))];
    const name = grps.length === 1 ? ((B.groups.find(g => g.id === grps[0]) || {}).name || '') : '';
    return { consoles, name };
  } catch { return { consoles: [], name: '' }; }
}
function isGitRepo() {
  try { return execSync('git rev-parse --is-inside-work-tree', { cwd: ROOT, stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim() === 'true'; } catch { return false; }
}

// ── API ───────────────────────────────────────────────────────────────────────

async function apiState(res, url) {
  const lang = LANGS.includes(url.searchParams.get('lang')) ? url.searchParams.get('lang') : resolveLang(ROOT);
  const t = translator(lang);
  const s = status.build(ROOT, t);
  const prog = s.progress;

  json(res, 200, {
    root: ROOT,
    lang,
    texts: TEXTS[lang],
    // Install-Bench: 'server' when this workbench runs a trinity-internal server (lib/bench.js), else ''
    bench: require('./lib/bench').mode(ROOT),
    langs: LANGS,
    assistants: ASSISTANTS,
    defaultProjectName: path.basename(path.resolve(ROOT, require('./lib/pointers').suggest(ROOT).hostDir)),
    // where the project is (asked once in the setup): Trinity spread over it, or in its own folder inside it
    where: require('./lib/pointers').suggest(ROOT),
    // the folder names as they are here, for the explanation's folder picture: the project, Trinity's own folder in
    // it ('' when Trinity is spread over the project) and the three parts
    folders: (() => { const p = paths(ROOT), base = d => path.basename(d); return { host: base(p.host), box: p.inFolder ? path.relative(p.host, p.root).split(path.sep).join('/') : '', brain: base(p.brainDir), memory: base(p.memoryDir), app: base(p.appDir) }; })(),
    // Einstellungen › Oberfläche › Wo finde ich was: every part of Brain and Memory with its folder as configured
    // here (relative to the project; history has none, it is read from git)
    where: (() => {
      const p = paths(ROOT), rel = d => path.relative(ROOT, d).split(path.sep).join('/');
      const assetRoot = (() => { try { return require('./lib/assets').roots(ROOT)[0] || ''; } catch { return ''; } })();
      return { rules: rel(p.rulesDir), conventions: rel(p.conventionsDir), skills: rel(p.skillsDir), agents: rel(p.agentsDir),
        hooks: rel(p.hooksDir), mcp: rel(require('./lib/mcp').dir(ROOT)), project: rel(p.projectDir),
        docs: rel(require('./lib/documentation').dir(ROOT)), modules: rel(p.modulesDir), tasks: rel(p.tasksDir), assets: assetRoot, history: '' };
    })(),
    userName: displayName(),
    config: readProjectConfig(ROOT),
    detectedAssistant: detectAssistant(readProjectConfig(ROOT)),
    platform: registrySource(ROOT, 'internal'),
    community: registrySource(ROOT, 'community'),
    playwright: hasPlaywright(readProjectConfig(ROOT)),
    home: homeNumbers(),
    tokens: orchestrate.tokenStatus(),
    signIn: credentialHelper(),
    tokenVars: orchestrate.TOKEN_VARS,
    areas: s.areas,
    preflight: await doctor.preflight(ROOT, t),
    progress: {
      started: prog.started,
      // a setup ran on this computer (the ledger is never committed; a fresh clone has none): Trinity erwacht only then
      here: Object.keys((prog.ledger && prog.ledger.steps) || {}).length > 0,
      complete: prog.complete,
      doneCount: prog.doneCount,
      total: prog.total,
      lastRun: prog.lastRun,
      done:   prog.done.map(e   => ({ id: e.id, label: status.stepLabel(t, e), inferred: !!e.inferred })),
      open:   prog.open.map(e   => ({ id: e.id, label: status.stepLabel(t, e) })),
      failed: prog.failed.map(e => ({ id: e.id, label: status.stepLabel(t, e), detail: e.detail })),
    },
    headline: s.headline,
    next: s.next,
  });
}

async function apiSetup(req, res) {
  const input = await readBody(req);
  res.writeHead(200, {
    'Content-Type': 'text/event-stream; charset=utf-8',
    'Cache-Control': 'no-cache',
    'Connection': 'keep-alive',
    'X-Accel-Buffering': 'no',
  });

  const emit = (event, data) => {
    res.write(`event: ${event}\n`);
    res.write(`data: ${JSON.stringify(data)}\n\n`);
  };

  try {
    await orchestrate.orchestrate({ ...input, targetRoot: ROOT }, emit);
  } catch (err) {
    emit('done', { ok: false, fatal: err.message });
  }
  res.end();
}

// Live updates: every open workbench keeps /api/live open and hears 'code' or 'data'.
const liveClients = new Set();
// Mit Trinity einrichten: which slide of „Server einrichten“ a page has open ('' = none), for trinity_server prefill
const setupWhere = { step: '' };
function apiLive(req, res) {
  res.writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-cache', 'Connection': 'keep-alive', 'X-Accel-Buffering': 'no' });
  res.write(': live\n\n');
  liveClients.add(res);
  req.on('close', () => liveClients.delete(res));
}
// trinity_show (engine/lib/trinity-actions.js): every open page opens this tab, and the item in it
function showOnPages(tab, id) {
  const data = JSON.stringify({ tab, id });
  for (const res of liveClients) res.write(`event: show\ndata: ${data}\n\n`);
  return liveClients.size;
}
/**
 * A file as it is (assets, Fokus songs): a part of it when asked (video and audio jump with Range), else the whole.
 * An SVG can carry script: it goes out sandboxed, shown only as an image, never as a page of its own.
 */
function sendFile(req, res, abs, keep = false, mime) {
  // keep: the address names the file's version (?v=<mtime>), so the browser may hold on to it; a changed file gets a new address
  const head = { 'Content-Type': mime || ASSET_MIME[path.extname(abs).toLowerCase()] || 'application/octet-stream', 'Cache-Control': keep ? 'private, max-age=31536000, immutable' : 'no-cache', 'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; sandbox", 'X-Content-Type-Options': 'nosniff', 'Accept-Ranges': 'bytes' };
  const size = fs.statSync(abs).size, m = /^bytes=(\d*)-(\d*)$/.exec(String(req.headers.range || ''));
  if (m && (m[1] || m[2])) {
    const start = m[1] ? Math.min(+m[1], size - 1) : Math.max(0, size - +m[2]), end = m[1] && m[2] ? Math.min(+m[2], size - 1) : size - 1;
    if (start > end) { res.writeHead(416, { 'Content-Range': `bytes */${size}` }); return res.end(); }
    res.writeHead(206, { ...head, 'Content-Range': `bytes ${start}-${end}/${size}`, 'Content-Length': end - start + 1 });
    return fs.createReadStream(abs, { start, end }).pipe(res);
  }
  res.writeHead(200, { ...head, 'Content-Length': size });
  return fs.createReadStream(abs).pipe(res);
}

// the named places the open page shows right now (trinity_point list), as the page last told
let pointAnchors = { anchors: [], where: '', at: 0 };
// what is on the drawing board, as the page last told (trinity_board read); the last sketch stays after it closes
let board = { open: false, shapes: [], relations: [], connections: [], at: '' };
// connection|model pairs whose model took no picture at the board (Trinity an der Tafel): asked without one from then on
const boardBlind = new Set();
// the Fokus music as the person last set it in any page ({ music, volume }); kept in memory while the workbench runs
let fokusView = null;

/** An event with its own data for every open page (stage, point, fokus); how many pages heard it. */
function liveEvent(kind, payload) {
  const data = JSON.stringify(payload);
  for (const res of liveClients) res.write(`event: ${kind}\ndata: ${data}\n\n`);
  return liveClients.size;
}
/** The Fokus timer's own window (setup/focus/defaults.json → window): open (or bring up), close, info. */
async function fokusWindow(what) {
  const frei = require('./lib/roam'), w = require('./lib/focus').defaults(ROOT).window || {};
  const win = { title: w.title || 'Trinity Fokus', dir: 'fokus-fenster', size: w.size || { w: 300, h: 360 } };
  if (what === 'close') { liveEvent('focus-window', { close: true }); return frei.close(ROOT, win); }
  if (what === 'info') return frei.info(ROOT, win);
  return frei.open(ROOT, { url: `http://localhost:${PORT}/app/#fokus` }, win);
}
function broadcast(kind, files = []) {
  const data = JSON.stringify({ files });
  for (const res of liveClients) res.write(`event: ${kind}\ndata: ${data}\n\n`);
}

// ── Agent-Läufe (T-AL6J): open pages hear 'agent-runs' with { id, run, status } when a run changes ──
// status: the run's own (running, done, failed …); the page sounds „erledigt“ or „fehler“ when it ends (core/sounds.js)
const agentRunsChanged = (id, run) => liveEvent('agent-runs', { id: id || '', run: run || '', ...(id && run ? { status: require('./lib/agent-runs').statusOf(ROOT, id, run) } : {}) });
async function agentRunsRoute(req, res, url) {
  const A = require('./lib/agent-runs'), act = require('./lib/agent-run-actions');
  const q = k => url.searchParams.get(k) || '';
  const t = require('./lib/i18n').forProject(ROOT);
  const inWorkbench = { onChange: agentRunsChanged };
  if (req.method === 'GET') {
    if (url.pathname === '/api/agent-runs') return json(res, 200, { ok: true, ...act.overview(ROOT) });
    if (url.pathname === '/api/agent-runs/def') { const d = A.read(ROOT, q('id')); return d ? json(res, 200, { ok: true, def: d, text: A.render(d) }) : json(res, 404, { ok: false, error: 'missing' }); }
    // „Braucht dich“: what waits for this person (lib/agent-run-needs.js; the Trinity page, its number and the bell)
    if (url.pathname === '/api/agent-runs/needs') return json(res, 200, { ok: true, ...require('./lib/agent-run-needs').needs(ROOT) });
    // every run as a light row, with filters and paging (lib/agent-run-index.js; Agents › Läufe and the Trinity list)
    if (url.pathname === '/api/agent-runs/all') {
      const f = {};
      for (const k of ['agent', 'kind', 'status', 'trigger', 'where', 'job', 'from', 'to', 'q', 'limit', 'before', 'parts']) if (q(k)) f[k] = q(k);
      return json(res, 200, { ok: true, ...require('./lib/agent-run-index').query(ROOT, f) });
    }
    if (url.pathname === '/api/agent-runs/runs') return json(res, 200, { ok: true, runs: A.runsOf(ROOT, q('id'), { limit: Number(q('limit')) || 50 }) });
    if (url.pathname === '/api/agent-runs/run') { const r = A.runOne(ROOT, q('id'), q('run')); return r ? json(res, 200, { ok: true, run: r }) : json(res, 404, { ok: false, error: 'missing' }); }
    if (url.pathname === '/api/agent-runs/playbook') return json(res, 200, { ok: true, ...require('./lib/agent-playbook').view(ROOT, q('agent')) });
    if (url.pathname === '/api/agent-runs/formats') return json(res, 200, { ok: true, formats: require('./lib/agent-formats').list(ROOT) });
    // Ergebnisse von Agents: how many wait (the number at Brain › Agents)
    if (url.pathname === '/api/agent-runs/results') return json(res, 200, { ok: true, ...require('./lib/agent-results').counts(ROOT) });
    // a template file of a format (any kind: Excel, HTML, Word …), always as a download: it is never shown inside the workbench
    if (url.pathname === '/api/agent-runs/format/file') {
      const f = require('./lib/agent-formats').filePath(ROOT, q('id'), q('name'));
      if (!f) return json(res, 404, { ok: false, error: 'missing' });
      res.writeHead(200, { 'Content-Type': 'application/octet-stream', 'Content-Length': fs.statSync(f).size, 'Content-Disposition': `attachment; filename="${path.basename(f).replace(/"/g, '')}"`, 'X-Content-Type-Options': 'nosniff', 'Content-Security-Policy': "default-src 'none'" });
      return fs.createReadStream(f).pipe(res);
    }
    // S7: groups and runners of the internal, the agents registered there, webhook addresses
    if (url.pathname === '/api/agent-runs/runners') return json(res, 200, { ok: true, ...(await require('./lib/agent-runner-remote').info(ROOT)), default: require('./lib/agent-runner-local').defaultOf(ROOT), here: require('./lib/agent-runner-local').status(ROOT) });
    // Brain › Agents › Speicher: where the results of the runs lie (lib/agent-storages.js)
    if (url.pathname === '/api/agent-runs/storages') return json(res, 200, await require('./lib/agent-storages-http').view(ROOT));
    if (url.pathname === '/api/agent-runs/file') {
      const f = A.fileOf(ROOT, q('id'), q('run'), q('name'));
      if (!f) return json(res, 404, { ok: false, error: 'missing' });
      const type = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp', '.svg': 'image/svg+xml', '.mp4': 'video/mp4', '.webm': 'video/webm', '.pdf': 'application/pdf', '.json': 'application/json; charset=utf-8', '.md': 'text/markdown; charset=utf-8', '.html': 'text/plain; charset=utf-8' }[path.extname(f).toLowerCase()] || 'text/plain; charset=utf-8';
      // an HTML artifact (like a Claude artifact) shows as a page, locked in: its own opaque origin (sandbox without
      // allow-same-origin), no requests (default-src 'none' also covers fetch, forms go nowhere), only inline script and style
      // and embedded pictures — it may come from foreign content (a mail) and must never reach the workbench's routes
      const html = path.extname(f).toLowerCase() === '.html' && url.searchParams.get('view') === '1';
      const csp = html ? "sandbox allow-scripts; default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; font-src data:; form-action 'none'; frame-ancestors 'self'"
        : "default-src 'none'; img-src 'self' data:; media-src 'self'; style-src 'unsafe-inline'";
      res.writeHead(200, { 'Content-Type': html ? 'text/html; charset=utf-8' : type, 'Content-Length': fs.statSync(f).size, 'X-Content-Type-Options': 'nosniff', 'Content-Security-Policy': csp });
      return fs.createReadStream(f).pipe(res);
    }
    return json(res, 404, { ok: false, error: 'route' });
  }
  if (req.method !== 'POST') return json(res, 405, { ok: false });
  // T-QBSY: an agent started by hand from the reply box on the Trinity page — a run without a job, here in a worktree
  if (url.pathname === '/api/agent-runs/adhoc') {
    const ab = await readBody(req).catch(() => ({}));
    const r = require('./lib/agent-run-start').startAdHoc(ROOT, { agent: ab.agent, ai: ab.ai, model: ab.model, prompt: ab.prompt, task: ab.task, store: ab.store, by: ab.by, onChange: agentRunsChanged });
    if (r.ok) agentRunsChanged(r.id, r.run);
    return json(res, r.ok ? 200 : 400, r.ok ? r : { ...r, message: t('arl.err.' + r.error, { ai: r.ai || '' }) });
  }
  // T-QBSY: an agent team without consoles, role after role (lib/agent-team-run.js)
  if (url.pathname === '/api/agent-runs/team') {
    const tb = await readBody(req).catch(() => ({}));
    const r = require('./lib/agent-team-run').start(ROOT, { team: tb.team, prompt: tb.prompt, task: tb.task, store: tb.store, by: tb.by, onChange: agentRunsChanged });
    if (r.ok) agentRunsChanged(r.id, r.run);
    return json(res, r.ok ? 200 : 400, r.ok ? r : { ...r, message: t('arl.err.' + r.error, { list: (r.agents || []).join(', ') }) });
  }
  // a failed run was looked at: it leaves „Braucht dich“ (per person, on this machine)
  if (url.pathname === '/api/agent-runs/seen') {
    const sb = await readBody(req).catch(() => ({}));
    const r = require('./lib/agent-run-needs').markSeen(ROOT, sb.keys || []);
    if (r.ok) agentRunsChanged('', '');
    return json(res, r.ok ? 200 : 400, r);
  }
  // a template file for a format: JSON with the bytes as base64 (like Memory › Assets), up to FILE_MB
  if (url.pathname === '/api/agent-runs/format/file') {
    const F = require('./lib/agent-formats');
    const fb = await readBigBody(req, Math.ceil(F.FILE_MB * 1024 * 1024 * 1.4) + 4096).catch(() => null);
    if (!fb) return json(res, 400, { ok: false, error: 'file', message: t('arl.err.file') });
    const r = F.saveFile(ROOT, String(fb.id || ''), String(fb.name || ''), Buffer.from(String(fb.data || ''), 'base64'));
    if (r.ok) agentRunsChanged('', '');
    return json(res, r.ok ? 200 : 400, r.ok ? { ...r, committed: false } : { ...r, message: t('arl.err.' + r.error) });
  }
  const b = await readBody(req).catch(() => ({}));
  const by = String(b.by || '').slice(0, 80);
  if (url.pathname === '/api/agent-runs/format/file/remove') { const r = require('./lib/agent-formats').removeFile(ROOT, String(b.id || ''), String(b.name || '')); if (r.ok) agentRunsChanged('', ''); return json(res, r.ok ? 200 : 400, r); }
  if (url.pathname === '/api/agent-runs/def') {
    const before = A.read(ROOT, String(b.was || (b.def && b.def.id) || ''));
    const r = A.save(ROOT, { ...(b.def || {}) }, { was: b.was || null });
    if (!r.ok) return json(res, 400, { ...r, message: t('arl.err.' + r.error) });
    agentRunsChanged(r.id, '');
    // S7: an agent on a Runner is registered on the internal (its schedules and webhook run there)
    const RR = require('./lib/agent-runner-remote');
    let runner = null;
    const saved = A.read(ROOT, r.id);
    if (saved.runsOn.where === 'runner') { runner = await RR.register(ROOT, r.id); if (!runner.ok) runner.message = t('arl.err.' + runner.error); }
    // 1.56: GitHub/Azure with a webhook or a Team-Topf: registered on the internal (the address comes back)
    else if (require('./lib/agent-cloud').PLACES.includes(saved.runsOn.where) && (saved.runsOn.pool || saved.triggers.some(x => x.kind === 'webhook')) && require('./lib/platform').connection(ROOT).url) { runner = await require('./lib/agent-cloud').register(ROOT, saved).catch(() => null); }
    else if (before && before.runsOn.where === 'runner') runner = await RR.unregister(ROOT, before.id);
    if (before && b.was && b.was !== r.id && before.runsOn.where === 'runner') await RR.unregister(ROOT, before.id);
    return json(res, 200, { ...r, committed: false, ...(runner ? { runner } : {}) });
  }
  // formats of artifacts (lib/agent-formats.js): shared by every agent and agent team
  if (url.pathname === '/api/agent-runs/format') { const r = require('./lib/agent-formats').save(ROOT, b.format || {}, { was: b.was || null }); if (r.ok) agentRunsChanged('', ''); return json(res, r.ok ? 200 : 400, r.ok ? { ...r, committed: false } : { ...r, message: t('arl.err.' + r.error) }); }
  if (url.pathname === '/api/agent-runs/format/remove') { const F = require('./lib/agent-formats'); const used = F.usedBy(ROOT, String(b.id || '')); if (used.length) return json(res, 400, { ok: false, error: 'used', used, message: t('arl.err.used', { list: used.join(', ') }) }); const r = F.remove(ROOT, String(b.id || '')); if (r.ok) agentRunsChanged('', ''); return json(res, r.ok ? 200 : 400, r); }
  // GitHub Actions / Azure Pipelines (lib/agent-cloud.js): the module of the place; „übertragen“ only on a person's click here
  if (url.pathname === '/api/agent-runs/cloud/check') {
    const C = require('./lib/agent-cloud');
    const def = b.def ? A.clean({ ...b.def }) : A.read(ROOT, String(b.id || ''));
    if (!def) return json(res, 404, { ok: false, error: 'missing' });
    return json(res, 200, { ok: true, ...(await C.check(ROOT, def, b.place || def.runsOn.where)) });
  }
  if (url.pathname === '/api/agent-runs/cloud/setup') { const r = require('./lib/agent-cloud').setup(ROOT, String(b.place || '')); return json(res, r.ok ? 200 : 400, r.ok ? r : { ...r, message: t('arl.err.cloud-' + r.error) }); }
  // the run's branch as a pull request (GitHub / Azure Repos): pushes only that branch, on the person's click
  if (url.pathname === '/api/agent-runs/cloud/pr') { const r = await require('./lib/agent-cloud').pullRequest(ROOT, String(b.id || ''), String(b.run || '')); if (r.ok) agentRunsChanged(String(b.id || ''), String(b.run || '')); return json(res, r.ok ? 200 : 400, r.ok ? r : { ...r, message: t('arl.err.cloud-' + r.error, { name: r.name || '', status: r.status || '', detail: r.detail || '' }) }); }
  if (url.pathname === '/api/agent-runs/cloud/transfer') { const r = await require('./lib/agent-cloud').transfer(ROOT, String(b.place || ''), String(b.name || '')); return json(res, r.ok ? 200 : 400, r.ok ? r : { ...r, message: t('arl.err.cloud-' + r.error, { name: r.name || '' }) }); }
  if (url.pathname === '/api/agent-runs/def/remove') { const was = A.read(ROOT, String(b.id || '')); const r = A.remove(ROOT, String(b.id || '')); if (r.ok && was && was.runsOn.where === 'runner') await require('./lib/agent-runner-remote').unregister(ROOT, was.id); if (r.ok) agentRunsChanged(String(b.id), ''); return json(res, r.ok ? 200 : 400, r); }
  if (url.pathname.startsWith('/api/agent-runs/storage')) {
    const r = await require('./lib/agent-storages-http').post(ROOT, url.pathname, b);
    if (r) { if (r.ok) agentRunsChanged('', ''); return json(res, r.ok ? 200 : 400, r.ok ? { ...r, committed: false } : { ...r, message: t('arl.err.' + r.error, { list: (r.agents || r.missing || []).join(', '), status: r.status || '' }) }); }
  }
  // S7 Brain › Agents › Runner: the project's default, and this machine as a runner (lib/agent-runner-local.js)
  if (url.pathname === '/api/agent-runs/default') { const r = require('./lib/agent-runner-local').setDefault(ROOT, b.runsOn || {}); return json(res, r.ok ? 200 : 400, r.ok ? r : { ...r, message: t('arl.err.' + r.error) }); }
  if (url.pathname === '/api/agent-runs/this-runner') {
    const L = require('./lib/agent-runner-local');
    const r = b.do === 'join' ? await L.join(ROOT, b) : b.do === 'leave' ? await L.leave(ROOT) : await L.update(ROOT, b);
    agentRunsChanged('', '');
    return json(res, r.ok ? 200 : 400, r.ok ? { ...r, here: L.status(ROOT) } : { ...r, message: t('arl.err.' + r.error) });
  }
  const ACTION = { start: 'agent-start', stop: 'agent-stop', catchup: 'agent-catchup', skip: 'agent-skip', approve: 'agent-approve', message: 'agent-message', playbook: 'agent-playbook', test: 'agent-test', result: 'agent-result' }[url.pathname.slice('/api/agent-runs/'.length)];
  if (!ACTION) return json(res, 404, { ok: false, error: 'route' });
  const id = ACTION === 'agent-start' || ACTION === 'agent-test' ? String(b.id || '')
    : ACTION === 'agent-catchup' || ACTION === 'agent-skip' ? String(b.id || '')
    : ACTION === 'agent-approve' ? [b.id, b.run, b.approval, b.answer].join('/')
    : ACTION === 'agent-message' ? [b.id, b.run, String(b.text || '')].join('/')
    : ACTION === 'agent-playbook' ? [b.agent, b.entry, b.answer].join('/')
    : ACTION === 'agent-result' ? [b.id, b.run, b.result, b.how].map(x => String(x || '').replace(/\//g, '')).join('/')
    : [b.id, b.run].join('/');
  const r = await act.run(ROOT, ACTION, id, { by, inWorkbench });
  agentRunsChanged(String(b.id || ''), String(b.run || r.run || ''));
  return json(res, r.ok ? 200 : 400, r);
}
// A Hook fired (new commits here, a Quelle brought something): the parts whose Bedingung
// holds react; open pages hear 'block' with "<block>/<part>" for each.
function kanaeleReact(event) {
  // background agents that start when a Quelle brings something (T-AL6J): noted for the agents' clock
  try { if (event && event.hook) require('./lib/agent-runs').noteEvent(ROOT, event.hook, { neu: (event.neu || []).slice(0, 20), source: event.source || '' }); } catch { /* never in the way */ }
  try {
    const fired = require('./lib/channels').fire(ROOT, event, overviewLib.listBlocks(ROOT));
    if (fired.length) broadcast('block', fired.map(f => f.block + '/' + f.part));
  } catch { /* the next event tries again */ }
}

// ── server ────────────────────────────────────────────────────────────────────

// A · Git sichtbar (lib/git-view.js): every request carries where its commits come from (the switches under
// Einstellungen › Teilen › „Von selbst committen“) and a person's own commit message (header x-trinity-message)
function commitContext(req) {
  const p = String(req.url || '').split('?')[0];
  let kind = null;
  if (/\/(remove|delete)(\/|$)/.test(p)) kind = 'remove';
  else if (/\/(on|off)$/.test(p) || p === '/api/core') kind = 'switches';
  else if (p.startsWith('/api/tasks')) kind = 'board';
  else if (p.startsWith('/api/asset')) kind = 'assets';
  let message = '';
  try { message = decodeURIComponent(String(req.headers['x-trinity-message'] || '')).trim().slice(0, 2000); } catch { /* not readable: Trinity's own */ }
  return { kind, message };
}
// the context ends with the answer: a timer or job started during the request does not keep its kind or message
const server = http.createServer((req, res) => {
  const ctx = commitContext(req);
  res.on('close', () => { ctx.kind = null; ctx.message = ''; });
  return require('./lib/git-view').context.run(ctx, () => handleRequest(req, res));
});
async function handleRequest(req, res) {
  const url = new URL(req.url, `http://localhost:${PORT}`);
  // DNS rebinding: the server listens on 127.0.0.1 only, so a request under another host name came through a foreign site
  if (url.pathname.startsWith('/api/') && !require('./lib/tools-http').local(req)) { res.writeHead(403, { 'Content-Type': 'application/json' }); res.end('{"ok":false,"error":"origin"}'); return; }
  // the Installer (lib/installer.js): the link's key once → a cookie for that browser; without it no /api/… (other people
  // on the server reach 127.0.0.1 too); its own MCP comes with this run's key
  if (INSTALLER) {
    const inst = require('./lib/installer');
    if (req.method === 'GET' && (url.pathname === '/' || url.pathname === '/index.html') && url.searchParams.has('k')) {
      const c = inst.claim(url.searchParams.get('k'));
      if (c) console.log('  ✓ ' + forProject(ROOT)('inst.term.claimed'));
      res.writeHead(302, { Location: '/app/', 'Cache-Control': 'no-store', ...(c ? { 'Set-Cookie': c.cookie } : {}) });
      return res.end();
    }
    if (inst.gate(req, res, url, r => require('./lib/tools-http').keyOk(r, url), forProject(ROOT))) return;
  }

  try {
    // Werkzeuge beside the chat: consoles, editor, pages, programs (engine/lib/tools-http.js, its own guards)
    if (await require('./lib/tools-http').handle(req, res, url, { root: ROOT, json, readBody, readBigBody: r => readBigBody(r, 40e6), emit: liveEvent })) return;
    if (req.method === 'GET'  && url.pathname === '/api/live')      return apiLive(req, res);
    // A · Git sichtbar (lib/git-view.js): branch, what is not pushed or not committed, held changes, push on a click
    if (url.pathname.startsWith('/api/git')) {
      const gv = require('./lib/git-view');
      if (req.method === 'GET' && url.pathname === '/api/git') return json(res, 200, await gv.statusAsync(ROOT));
      if (req.method === 'POST') {
        const b = await readBody(req);
        if (url.pathname === '/api/git/commit') { const r = gv.commitHeld(ROOT, Array.isArray(b.ids) ? b.ids : null, b.message); return json(res, r.ok ? 200 : 400, { ...r, git: gv.status(ROOT) }); }
        if (url.pathname === '/api/git/push') { const r = gv.push(ROOT); return json(res, r.ok ? 200 : 400, { ...r, git: gv.status(ROOT) }); }
        if (url.pathname === '/api/git/auto') {
          const r = gv.setAuto(ROOT, String(b.kind || ''), !!b.on);
          if (!r.ok) return json(res, 400, r);
          const c = flows.commitChangedFiles(ROOT, [r.file], 'trinity: ' + require('./lib/i18n').commitMsg(ROOT, 'git.auto', { kind: String(b.kind), state: b.on ? 'an' : 'aus' }), false, null, { force: true });
          return json(res, 200, { ...r, committed: !!c.committed, git: gv.status(ROOT) });
        }
      }
    }
    if (req.method === 'GET' && url.pathname === '/api/clients') return json(res, 200, { clients: liveClients.size });
    // Einstellungen › Start: start a workbench when its folder is opened (engine/lib/autostart.js, engine/watcher.js).
    // POST only as JSON: a page of another site cannot send that without asking first.
    // Projekt wechseln (the menu on the project's name, lib/projects.js): the projects on this computer, pin and order
    // them, write a folder down, start or end another project's workbench (POST only as JSON, from this page only)
    if (url.pathname === '/api/projects' && req.method === 'GET') return json(res, 200, { projects: require('./lib/projects').list(ROOT) });
    if (url.pathname.startsWith('/api/projects/') && req.method === 'POST') {
      const pj = require('./lib/projects'), b = await readBody(req), name = String(b.name || '');
      const what = url.pathname.slice('/api/projects/'.length);
      const r = what === 'pin' ? pj.pin(name, !!b.on) : what === 'order' ? pj.order(b.names) : what === 'add' ? pj.add(b.dir, b.name)
        : what === 'start' ? await pj.start(ROOT, name) : what === 'stop' ? pj.stop(ROOT, name) : null;
      if (!r) return json(res, 404, { ok: false, error: 'not found' });
      return json(res, r.ok ? 200 : 400, { ...r, projects: pj.list(ROOT) });
    }
    if (req.method === 'GET' && url.pathname === '/api/start') return json(res, 200, await require('./lib/autostart').read(ROOT));
    if (req.method === 'POST' && url.pathname.startsWith('/api/start')) {
      if (!/^application\/json\b/.test(req.headers['content-type'] || '')) return json(res, 415, { ok: false });
      const b = await readBody(req), autostart = require('./lib/autostart');
      const r = url.pathname === '/api/start' ? autostart.set(ROOT, b)
        : url.pathname === '/api/start/watcher' ? autostart.waechter(b.on === true)
        : url.pathname === '/api/start/asked' ? autostart.markAsked(ROOT) : null;
      if (r) return json(res, r.ok ? 200 : 400, r.ok ? await autostart.read(ROOT) : r);
    }
    // Listen für die KI (lib/registry.js): every REGISTRY.md with its state (PFC, the line above each list), one file as text,
    // one puzzle's entry (the tab „Für die KI“), and „Neu schreiben“ — the same trinity_read / trinity_run give the AI
    if (req.method === 'GET' && url.pathname === '/api/registry') return json(res, 200, { ok: true, ...require('./lib/registry').overview(ROOT) });
    // Registry je Bereich (lib/area-registry.js): one area's list as entries with what they use and who uses them
    if (req.method === 'GET' && url.pathname === '/api/registry/area') { const r = require('./lib/area-registry').area(ROOT, String(url.searchParams.get('area') || '')); return json(res, r.ok ? 200 : 400, r); }
    if (req.method === 'GET' && url.pathname === '/api/registry/file') {
      const reg = require('./lib/registry'), want = String(url.searchParams.get('file') || '');
      const o = reg.overview(ROOT), known = [o.entry.file, ...o.lists.flatMap(l => l.files)];
      if (!known.includes(want)) return json(res, 404, { ok: false, error: 'not a registry: ' + want });
      let text = '';
      try { text = fs.readFileSync(path.join(ROOT, want), 'utf8'); } catch { /* not written yet */ }
      return json(res, 200, { ok: true, file: want, text, current: !o.outdated.includes(want) });
    }
    if (req.method === 'GET' && url.pathname === '/api/registry/entry') {
      const q = url.searchParams, e = require('./lib/registry').entryOf(ROOT, String(q.get('area') || ''), { name: String(q.get('name') || ''), file: String(q.get('file') || ''), group: String(q.get('group') || '') });
      return e ? json(res, 200, { ok: true, ...e }) : json(res, 404, { ok: false, error: 'area' });
    }
    if (req.method === 'POST' && url.pathname === '/api/registry/build') {
      const reg = require('./lib/registry'), r = reg.build(ROOT), g = reg.installGitHooks(ROOT);
      const rel = f => path.relative(ROOT, f).split(path.sep).join('/');
      return json(res, 200, { ok: true, changed: [...r.changed, ...g].map(rel), removed: r.removed.map(rel), ...reg.overview(ROOT) });
    }
    // Formulare aus der Beschreibung (lib/puzzles.js): what a puzzle's form holds, and what saving would change — the same the AI gets
    if (req.method === 'GET' && url.pathname === '/api/puzzles/explain') {
      const p = require('./lib/puzzles').get(ROOT, url.searchParams.get('puzzle') || '');
      return p.error ? json(res, 404, { ok: false, error: p.error }) : json(res, 200, { ok: true, ...p.puzzle.explain(ROOT, {}) });
    }
    if (req.method === 'POST' && url.pathname === '/api/puzzles/check') {
      const b = await readBody(req);
      const p = require('./lib/puzzles').get(ROOT, String(b.puzzle || ''));
      if (p.error) return json(res, 404, { ok: false, error: p.error });
      const { write, ...plan } = p.puzzle.plan(ROOT, b.id ? String(b.id) : '', b.input && typeof b.input === 'object' ? b.input : {});
      return json(res, 200, plan);
    }
    // Mit Trinity einrichten (lib/server-assist.js): the slide of „Server einrichten“ open on a page, and her proposal for
    // its fields — shown green on the pages (event server-prefill), never saved here; only the open slide takes one
    if (url.pathname === '/api/server-setup/where') {
      if (req.method === 'GET') return json(res, 200, { ok: true, step: setupWhere.step });
      if (req.method === 'POST') { const b = await readBody(req); setupWhere.step = /^[a-z]{0,20}$/.test(String(b.step || '')) ? String(b.step || '') : ''; return json(res, 200, { ok: true }); }
    }
    if (req.method === 'POST' && url.pathname === '/api/server-setup/prefill') {
      const b = await readBody(req), p = require('./lib/server-assist').prefillOf(String(b.step || ''), b.fields);
      if (!p.ok) return json(res, 400, p);
      if (setupWhere.step !== b.step) return json(res, 409, { ok: false, error: 'not-open', open: setupWhere.step });
      const data = JSON.stringify({ step: b.step, fields: p.fields });
      for (const r of liveClients) r.write(`event: server-prefill\ndata: ${data}\n\n`);
      return json(res, 200, { ok: true, clients: liveClients.size });
    }
    if (req.method === 'POST' && url.pathname === '/api/show') {
      const b = await readBody(req);
      const tab = String(b.tab || '');
      if (!(tab.startsWith('seite:') ? require('./lib/pages').locate(ROOT, tab.slice(6)).ok : Object.values(require('./lib/trinity-actions').TABS).filter(t => t !== 'seite').includes(tab))) return json(res, 400, { ok: false, error: 'tab' });
      return json(res, 200, { ok: true, clients: showOnPages(tab, String(b.id || '').slice(0, 200)) });
    }
    // Fokus (engine/lib/focus.js): profiles and songs of the person, the one clock of this server, music
    if (url.pathname === '/api/focus' || url.pathname.startsWith('/api/focus/')) {
      const fokus = require('./lib/focus');
      if (req.method === 'GET' && url.pathname === '/api/focus') return json(res, 200, { ...fokus.read(ROOT), state: fokus.now(ROOT), board: fokus.board(ROOT), ...(fokusView ? { view: fokusView } : {}) });
      // a tone the person chose as their own file (Fokus › Einstellungen › Töne › Eigene Datei)
      if (req.method === 'GET' && url.pathname === '/api/focus/tone') {
        const abs = fokus.toneFile(ROOT, String(url.searchParams.get('key') || ''));
        if (!abs) { res.writeHead(404, { 'Content-Type': 'text/plain' }); return res.end('not found'); }
        return sendFile(req, res, abs);
      }
      if (req.method === 'GET' && url.pathname === '/api/focus/song') {
        const abs = fokus.songFile(ROOT, String(url.searchParams.get('id') || ''));
        if (!abs) { res.writeHead(404, { 'Content-Type': 'text/plain' }); return res.end('not found'); }
        return sendFile(req, res, abs);
      }
      if (req.method !== 'POST') return json(res, 405, { ok: false });
      if (!require('./lib/tools-http').fromHere(req)) return json(res, 403, { ok: false, error: 'origin' });
      const b = await readBody(req);
      // music on/off and its volume, set in one page: every page and the Fokus window (its own browser) follow
      if (url.pathname === '/api/focus/view') {
        const v = { ...(fokusView || {}) };
        if (typeof b.music === 'boolean') v.music = b.music;
        if (Number.isFinite(b.volume)) v.volume = Math.max(0, Math.min(1, b.volume));
        // a song picked in the timer for the running phase
        const c = b.choice;
        if (c && typeof c === 'object' && ['focus', 'short', 'long'].includes(c.phase) && /^[a-z0-9][a-z0-9-]{0,60}$/.test(String(c.id || ''))) v.choice = { phase: c.phase, round: Math.max(1, Math.min(99, parseInt(c.round, 10) || 1)), id: String(c.id) };
        fokusView = v;
        return json(res, 200, { ok: true, clients: liveEvent('focus-view', v) });
      }
      if (url.pathname === '/api/focus/ctl') { const r = fokus.control(ROOT, String(b.do || ''), { profile: String(b.profile || ''), minutes: b.minutes }); return json(res, r.ok ? 200 : 400, r); }
      // the timer in a small window of its own, above everything (engine/lib/roam.js with the Fokus window)
      if (url.pathname === '/api/focus/window') return json(res, 200, await fokusWindow(String(b.do || 'open')));
      if (url.pathname === '/api/focus/generate') { const r = await fokus.generate(ROOT, b); return json(res, r.ok ? 200 : 400, r.ok ? { ...r, ...fokus.read(ROOT) } : r); }
      let r = { ok: false, error: 'what' };
      if (b.profile) r = fokus.saveProfile(ROOT, b.profile, { was: String(b.was || '') });
      else if (b.removeProfile) r = fokus.removeProfile(ROOT, String(b.removeProfile));
      else if (b.active) r = fokus.setActive(ROOT, String(b.active));
      else if (b.playlist) r = fokus.savePlaylist(ROOT, b.playlist, { was: String(b.was || '') });
      else if (b.removePlaylist) r = fokus.removePlaylist(ROOT, String(b.removePlaylist));
      else if (b.song) r = fokus.saveSong(ROOT, b.song);
      else if (b.removeSong) r = fokus.removeSong(ROOT, String(b.removeSong));
      else if (b.prefs) r = fokus.savePrefs(ROOT, b.prefs);
      else if (b.board) r = fokus.boardPut(ROOT, b.board);
      else if (b.boardRemove) r = fokus.boardRemove(ROOT, String(b.boardRemove));
      if (r.ok) { liveEvent('focus', fokus.now(ROOT)); liveEvent('focus-data', {}); }
      return json(res, r.ok ? 200 : 400, r.ok ? { ...r, ...fokus.read(ROOT), state: fokus.now(ROOT), board: fokus.board(ROOT) } : r);
    }
    // Trinity points at something in the app (trinity_point): an outline and her speech bubble, step by step.
    // The pages tell which named places they show (data-trinity), so she can ask before she points.
    if (url.pathname === '/api/point' || url.pathname === '/api/point/anchors') {
      if (req.method === 'GET' && url.pathname === '/api/point/anchors') return json(res, 200, { ok: true, ...pointAnchors });
      if (req.method !== 'POST') return json(res, 405, { ok: false });
      if (!require('./lib/tools-http').fromHere(req)) return json(res, 403, { ok: false, error: 'origin' });
      const b = await readBody(req);
      if (url.pathname === '/api/point/anchors') {
        pointAnchors = { anchors: (Array.isArray(b.anchors) ? b.anchors : []).slice(0, 400).map(a => ({ name: String(a.name || '').slice(0, 80), label: String(a.label || '').slice(0, 120) })).filter(a => a.name), where: String(b.where || '').slice(0, 80), at: Date.now() };
        return json(res, 200, { ok: true });
      }
      if (b.close === true) return json(res, 200, { ok: true, clients: liveEvent('point', { close: true }) });
      const steps = (Array.isArray(b.steps) ? b.steps : []).slice(0, 20).map(s => ({
        target: String(s.target || '').slice(0, 300), say: String(s.say || '').slice(0, 600),
        tab: String(s.tab || '').slice(0, 40), settings: String(s.settings || '').slice(0, 40),
      })).filter(s => s.target);
      if (!steps.length) return json(res, 400, { ok: false, error: 'empty' });
      return json(res, 200, { ok: true, steps: steps.length, clients: liveEvent('point', { steps }) });
    }
    // Trinity frei (engine/lib/roam.js): her small window on the desktop — only with the person's switch (aiFree)
    if (req.method === 'POST' && url.pathname === '/api/roam') {
      if (!require('./lib/tools-http').fromHere(req)) return json(res, 403, { ok: false, error: 'origin' });
      const b = await readBody(req), frei = require('./lib/roam');
      const what = String(b.do || '');
      if (what === 'close') { liveEvent('roam', { close: true }); return json(res, 200, await frei.close(ROOT)); }
      if (!require('./lib/tools').read(ROOT).aiFree) return json(res, 403, { ok: false, error: 'nofree' });
      if (what === 'info') return json(res, 200, await frei.info(ROOT));
      if (what === 'open') return json(res, 200, await frei.open(ROOT, { url: `http://localhost:${PORT}/app/#frei`, x: b.x, y: b.y, w: b.w, h: b.h }));
      if (what === 'move') return json(res, 200, await frei.move(ROOT, { x: b.x, y: b.y, w: b.w, h: b.h }));
      if (what === 'say') return json(res, 200, { ok: true, pages: liveEvent('roam', { say: String(b.text || '').slice(0, 400), mood: String(b.mood || '') }) });
      return json(res, 400, { ok: false, error: 'do' });
    }
    // Trinity's stage, opened by the AI (engine/lib/stage.js, trinity-actions.js → stage): every open page shows it
    if (req.method === 'POST' && url.pathname === '/api/stage') {
      if (!require('./lib/tools-http').fromHere(req)) return json(res, 403, { ok: false, error: 'origin' });
      const b = await readBigBody(req, 8e6).catch(() => ({}));
      if (b.close === true) return json(res, 200, { ok: true, clients: liveEvent('stage', { close: true }) });
      const r = require('./lib/stage').clean(b.stage);
      if (!r.ok) return json(res, 400, r);
      return json(res, 200, { ok: true, dropped: r.dropped, items: r.stage.items.length, clients: liveEvent('stage', r.stage) });
    }
    // Fenster (engine/lib/windows.js): anything of Trinity in a window of its own; list, save, remove, open, export, import
    if (url.pathname === '/api/windows' || url.pathname.startsWith('/api/windows/')) {
      const W = require('./lib/windows');
      if (req.method === 'GET') return json(res, 200, W.list(ROOT));
      if (!require('./lib/tools-http').fromHere(req)) return json(res, 403, { ok: false, error: 'origin' });
      const b = await readBigBody(req, 4e6).catch(() => ({}));
      const scope = b.scope === 'team' ? 'team' : 'me', id = String(b.id || '');
      let r;
      if (url.pathname === '/api/windows/save') r = W.save(ROOT, b.window, { scope, was: String(b.was || '') });
      else if (url.pathname === '/api/windows/remove') r = W.remove(ROOT, id, scope);
      else if (url.pathname === '/api/windows/open') r = await W.open(ROOT, id, { port: PORT });
      else if (url.pathname === '/api/windows/export') r = W.exportOf(ROOT, id);
      else if (url.pathname === '/api/windows/import') r = W.importFile(ROOT, b.file, { scope, addPage: b.addPage === true });
      else return json(res, 404, { ok: false, error: 'what' });
      if (r.ok && !url.pathname.endsWith('/open') && !url.pathname.endsWith('/export')) liveEvent('windows', {});
      return json(res, r.ok ? 200 : 400, r.ok && !url.pathname.endsWith('/export') && !url.pathname.endsWith('/open') ? { ...r, ...W.list(ROOT) } : r);
    }
    // Trinity an der Tafel (lib/board-ops.js): a question asked at the drawing board, with a picture of the sketch. One
    // answer without tools from the chat's connection; back come her sentence and her shapes in board coordinates.
    // side: a question in the middle of an explanation — her answer in the second colour (another than hers).
    // /api/board/explain (Erklären): the same question, answered in steps; each step goes out as soon as it is complete,
    // as one JSON line { type: 'step', say, shapes }, then { type: 'done' } or { type: 'error', error }.
    if (req.method === 'POST' && (url.pathname === '/api/board/ask' || url.pathname === '/api/board/explain')) {
      if (!require('./lib/tools-http').fromHere(req)) return json(res, 403, { ok: false, error: 'origin' });
      let b; try { b = await readBigBody(req, 8e6); } catch { return json(res, 413, { ok: false, error: 'size' }); }
      const ops = require('./lib/board-ops'), t = require('./lib/i18n').forProject(ROOT), explain = url.pathname === '/api/board/explain';
      const question = String(b.question || '').trim().slice(0, 2000);
      if (!question) return json(res, 400, { ok: false, error: 'empty' });
      const f = b.frame && typeof b.frame === 'object' ? b.frame : {}, image = String(b.image || '');
      const list = (v, n, len) => (Array.isArray(v) ? v : []).slice(0, n).map(x => String(x ?? '').replace(/\s+/g, ' ').trim().slice(0, len)).filter(Boolean);
      const texts = list(b.texts, 20, 40), conns = list(b.connections, 20, 120);
      const history = (Array.isArray(b.history) ? b.history : []).slice(-4).filter(h => h && h.q).map(h => t('board.ask.turn', { q: String(h.q).slice(0, 400), a: String(h.a || '').slice(0, 1200) }));
      const content = [history.length ? t('board.ask.before') + '\n' + history.join('\n') : '', texts.length ? t('board.ask.texts') + ' ' + texts.join(' · ') : '',
        conns.length ? t('board.ask.conns') + ' ' + conns.join(' · ') : '', t('board.ask.question') + ' ' + question].filter(Boolean).join('\n\n');
      const her = require('./lib/draw-file').read(ROOT).settings.color;
      const color = b.side === true ? (her === 'wire-3' ? 'wire-1' : 'wire-3') : her;
      const size = { width: +f.width || 800, height: +f.height || 600, empty: !image };
      const ctl = new AbortController();
      res.on('close', () => { if (!res.writableEnded) ctl.abort(); });
      // a model that takes no pictures (a local one): its error names the picture, the question goes once more without
      // it, the board says so (blind); remembered per connection and model while the workbench runs
      const blindKey = String(b.conn || '') + '|' + String(b.model || '');
      let blind = !!image && boardBlind.has(blindKey);
      const once = (system, onText) => {
        let err = '', detail = '', got = false;
        return require('./lib/ai').chat(ROOT, { id: String(b.conn || ''), model: b.model, messages: [{ role: 'user', content: content }], noTools: true, signal: ctl.signal, system: system(),
          images: image && !blind ? [{ mime: 'image/png', data: image, name: 'drawing-board.png' }] : [] }, e => {
          if (e.type === 'text') { got = true; onText(e.text); }
          else if (e.type === 'error' && !err) { err = e.code || 'provider'; detail = String(e.detail || ''); }
        }).then(() => ({ err, detail, got }));
      };
      const call = async (system, onText, onBlind) => {
        const r = await once(system, onText);
        if (!r.err || r.got || blind || !image || !ops.refusesPicture(r.err, r.detail)) return r.err;
        blind = true; boardBlind.add(blindKey); if (onBlind) onBlind();
        return (await once(system, onText)).err;
      };
      if (!explain) {
        let text = '';
        const err = await call(() => ops.prompt(t, { ...size, blind }), x => { text += x; });
        if (err) return json(res, 200, { ok: false, error: err });
        const r = ops.parseReply(text);
        if (!r.ok) return json(res, 200, r);
        return json(res, 200, { ok: true, say: r.say, shapes: ops.opsToShapes(r.ops, f, { color }), dropped: r.dropped, ...(blind ? { blind: true } : {}) });
      }
      res.writeHead(200, { 'Content-Type': 'application/x-ndjson; charset=utf-8', 'Cache-Control': 'no-cache', 'X-Accel-Buffering': 'no' });
      let buf = '', n = 0, early = -1;
      const send = o => { if (!res.writableEnded) res.write(JSON.stringify(o) + '\n'); };
      const take = () => {
        const got = ops.takeObjects(buf); buf = got.rest;
        for (const o of got.objs) {
          const step = n < ops.LIMIT.steps ? ops.parseStep(o) : null;
          if (step) { n++; send({ type: 'step', say: step.say, shapes: ops.opsToShapes(step.ops, f, { color }) }); }
        }
        // the next step's sentence is complete before its shapes: it goes out first, so its voice can be fetched early
        if (early < n && n < ops.LIMIT.steps) { const say = ops.earlySay(buf); if (say) { early = n; send({ type: 'say', i: n, say }); } }
      };
      if (blind) send({ type: 'blind' });
      const err = await call(() => ops.explainPrompt(t, { ...size, room: +f.room || 0, blind }), x => { buf += x; take(); }, () => send({ type: 'blind' }));
      take();
      send(n ? { type: 'done', steps: n } : { type: 'error', error: err || 'invalid_response' });
      return res.end();
    }
    // the drawing board for Trinity (trinity_board, trinity-actions.js → board): the page reports what is on it,
    // the AI reads that, draws a new sketch into it, adds to it or closes it. Kept in memory only, never on disk.
    if (url.pathname === '/api/board' || url.pathname === '/api/board/state') {
      if (req.method === 'GET') return json(res, 200, { ok: true, ...board });
      if (!require('./lib/tools-http').fromHere(req)) return json(res, 403, { ok: false, error: 'origin' });
      const b = await readBigBody(req, 8e6).catch(() => ({}));
      if (url.pathname === '/api/board/state') {
        board = { open: b.open === true, shapes: Array.isArray(b.shapes) ? b.shapes : board.shapes, relations: Array.isArray(b.relations) ? b.relations : board.relations,
          connections: Array.isArray(b.connections) ? b.connections : board.connections, at: new Date().toISOString(),
          // a picture of the board and where it lies (board = x0 + px / scale), for trinity_board read (board-ops.js)
          image: typeof b.image === 'string' && b.image.length < 6e6 ? b.image : '', frame: b.frame && typeof b.frame === 'object' ? b.frame : null };
        return json(res, 200, { ok: true });
      }
      if (b.do === 'close') return json(res, 200, { ok: true, clients: liveEvent('board', { do: 'close' }) });
      // Erklären from another AI (trinity_board explain): steps of a sentence and shapes, checked like her sketches
      if (b.do === 'explain') {
        const stageLib = require('./lib/stage'), dropped = [], her = require('./lib/draw-file').read(ROOT).settings.color;
        // a step may connect to blocks of the steps before it, not only to what is on the board already
        const known = [...board.shapes];
        const steps = (Array.isArray(b.steps) ? b.steps : []).slice(0, 12).map(x => {
          const say = String((x && x.say) || '').replace(/\s+/g, ' ').trim().slice(0, 400);
          const sk = stageLib.sketch({ shapes: (x && Array.isArray(x.shapes) ? x.shapes : []).map(s => (s && typeof s === 'object' ? { ...s, by: 'trinity', c: s.c || her } : s)) }, dropped, known);
          known.push(...sk.shapes);
          return say ? { say, shapes: sk.shapes } : null;
        }).filter(Boolean);
        if (!steps.length) return json(res, 400, { ok: false, error: 'empty', dropped });
        return json(res, 200, { ok: true, steps: steps.length, shapes: steps.reduce((n, x) => n + x.shapes.length, 0), dropped: [...new Set(dropped)], clients: liveEvent('board', { do: 'explain', title: String(b.title || ''), steps }) });
      }
      const stageLib = require('./lib/stage'), dropped = [];
      // adding to a closed board opens it with what was on it last, plus the new shapes
      // her shapes, marked as hers; without a colour of their own in her colour (Einstellungen › Trinity › Zeichenbrett)
      const her = require('./lib/draw-file').read(ROOT).settings.color;
      const add = b.do === 'add', sk = stageLib.sketch({ shapes: (Array.isArray(b.shapes) ? b.shapes : []).map(s => (s && typeof s === 'object' ? { ...s, by: 'trinity', c: s.c || her } : s)), relations: b.relations }, dropped, add ? board.shapes : []);
      if (!sk.shapes.length && !(add && sk.relations.length)) return json(res, 400, { ok: false, error: 'empty', dropped });
      const sketch = add && !board.open
        ? { do: 'draw', title: String(b.title || ''), shapes: [...board.shapes, ...sk.shapes], relations: [...board.relations.filter(r => !sk.relations.some(x => x.id === r.id)), ...sk.relations] }
        : { do: add ? 'add' : 'draw', title: String(b.title || ''), shapes: sk.shapes, relations: sk.relations };
      return json(res, 200, { ok: true, dropped: [...new Set(dropped)], shapes: sk.shapes.length, clients: liveEvent('board', sketch) });
    }
    // Einstellungen › Agents (engine/lib/agent-roles.js): roles, shipped agents on/off, paths, defaults
    if (url.pathname === '/api/agent-roles' || url.pathname.startsWith('/api/agent-roles/')) {
      const rl = require('./lib/agent-roles');
      const view = () => ({ roles: rl.roles(ROOT), settings: rl.settings(ROOT), tools: rl.TOOLS, dir: path.relative(ROOT, rl.ownDir(ROOT)).split(path.sep).join('/'),
        shipped: workflowsLib.agents(ROOT).filter(a => a.origin === 'area').map(a => ({ name: a.name, description: a.description, area: a.area, off: !!a.off })) });
      if (req.method === 'GET' && url.pathname === '/api/agent-roles') return json(res, 200, view());
      if (req.method === 'POST') {
        const b = await readBody(req);
        let r = null;
        if (url.pathname === '/api/agent-roles') r = rl.saveRole(ROOT, b.role || {}, { was: b.was || null, commit: true });
        if (url.pathname === '/api/agent-roles/remove') r = rl.removeRole(ROOT, String(b.id || ''), { commit: true });
        if (url.pathname === '/api/agent-roles/settings') r = rl.setSettings(ROOT, b.settings || {}, { commit: true });
        if (r) return json(res, r.ok ? 200 : 400, { ...r, ...view() });
      }
    }
    // Gewichtung (engine/lib/weights.js): an item's own weight; setting one may write or remove the check entries
    // scripts: what "Prüfen durch › Skript" can pick (<brain>/hooks/scripts/)
    if (req.method === 'GET' && url.pathname === '/api/weights') return json(res, 200, { weights: require('./lib/weights').own(ROOT), scripts: require('./lib/hooks').sharedScripts(ROOT) });
    if (req.method === 'POST' && url.pathname === '/api/weights') {
      const b = await readBody(req);
      const w = require('./lib/weights');
      const r = w.set(ROOT, String(b.key || ''), b.weight || {}, { commit: false });
      if (!r.ok) return json(res, 400, r);
      // check entries and commit in their own process, at most 20 s (lib/weights-commit.js): a hanging git hook
      // no longer stops the server; the page hears „weights“ with the outcome
      const ctx = require('./lib/git-view').context.getStore() || {};
      const job = require('./lib/weights-commit').schedule(ROOT, String(b.key), ctx.message || '', e => liveEvent('weights', e));
      return json(res, 200, { ok: true, weights: r.weights, job });
    }
    // Agent-Läufe (T-AL6J, lib/agent-runs.js, lib/agent-run-actions.js): background agents, their runs, questions, messages
    if (url.pathname.startsWith('/api/agent-runs')) return agentRunsRoute(req, res, url);
    // Secrets (T-AL6J, lib/secrets.js, lib/secret-vaults.js): the project's secrets store and its Tresore; values only go in
    if (url.pathname === '/api/secrets' || url.pathname.startsWith('/api/secrets/')) {
      const H = require('./lib/secrets-http'), t = require('./lib/i18n').forProject(ROOT);
      if (req.method === 'GET' && url.pathname === '/api/secrets') return json(res, 200, await H.view(ROOT));
      if (req.method !== 'POST') return json(res, 405, { ok: false });
      const r = await H.post(ROOT, url.pathname, await readBody(req).catch(() => ({})) || {});
      if (!r) return json(res, 404, { ok: false, error: 'route' });
      if (r.ok) agentRunsChanged('', '');
      return json(res, r.ok ? 200 : 400, r.ok ? { ...r, committed: false } : { ...r, message: t('sec.err.' + r.error, { list: (r.users || r.secrets || r.missing || []).join(', '), status: r.status || '' }) });
    }
    // Live (engine/lib/history.js): what the AI did, session by session, from .cache/history
    if (req.method === 'GET' && url.pathname === '/api/log/config') return json(res, 200, verlaufLib.config(ROOT));
    if (req.method === 'POST' && url.pathname === '/api/log/config') {
      const b = await readBody(req);
      const before = verlaufLib.config(ROOT);
      const file = verlaufLib.setConfig(ROOT, { on: typeof b.on === 'boolean' ? b.on : undefined, open: b.open });
      // switching recording on or off writes or removes the silent entries
      const touched = [file];
      if (verlaufLib.config(ROOT).on !== before.on) { const a = require('./lib/hooks').apply(ROOT); touched.push(...a.touched.filter(f => !a.local.includes(f))); }
      const inside = f => { const r = path.relative(ROOT, f); return !r.startsWith('..') && !path.isAbsolute(r); };
      const c = flows.commitChangedFiles(ROOT, [...new Set(touched)].filter(inside), 'trinity: ' + require('./lib/i18n').commitMsg(ROOT, 'live'), false);
      return json(res, 200, { ok: true, ...verlaufLib.config(ROOT), config: readProjectConfig(ROOT), committed: !!c.committed });
    }
    if (req.method === 'GET' && url.pathname === '/api/log/active') return json(res, 200, require('./lib/area-live').snapshot(ROOT));
    if (req.method === 'GET' && url.pathname === '/api/log') {
      const sessions = verlaufLib.sessions(ROOT).slice(0, 60), b = boardConsoles();
      // two or more consoles of the board with a session: the board as one entry (Live › Aktuell shows it instead of them)
      if (b.consoles.length > 1) {
        const mine = sessions.filter(s => b.consoles.some(c => c.session === s.id));
        // in its place by time, not always on top: an old board would else be what Live opens every time
        if (mine.length > 1) {
          const board = { id: 'board', board: true, boardName: b.name, members: mine.map(s => s.id), src: 'claude',
            from: mine.map(s => s.from).sort()[0], to: mine.map(s => s.to).sort().pop(), events: mine.reduce((n, s) => n + s.events, 0), task: '', agents: mine.length, ended: mine.every(s => s.ended) };
          const at = sessions.findIndex(s => String(s.to) <= String(board.to));
          sessions.splice(at < 0 ? sessions.length : at, 0, board);
        }
      }
      return json(res, 200, { on: verlaufLib.isOn(ROOT), sessions });
    }
    if (req.method === 'GET' && url.pathname === '/api/log/one') {
      const id = url.searchParams.get('id') || '';
      if (id === 'board') { const b = boardConsoles(); return b.consoles.length ? json(res, 200, { ok: true, ...verlaufLib.boardSession(ROOT, b.consoles, b.name), taskInfo: null, pflicht: {} }) : json(res, 404, { ok: false, error: 'unknown session' }); }
      if (!verlaufLib.lines(ROOT, id).length) return json(res, 404, { ok: false, error: 'unknown session' });
      const sess = verlaufLib.session(ROOT, id), laeufe = require('./lib/runs');
      const run = laeufe.all(ROOT).find(r => r.sitzung === id && !r.file.startsWith('internal:'));
      const file = !run ? '' : /^(?:\.\.\/|[a-z]:)/i.test(run.file) ? require('./lib/storage-location').displayPath(path.resolve(ROOT, run.file)) : run.file;
      return json(res, 200, { ok: true, ...sess, taskInfo: laeufe.taskInfo(ROOT, sess.task), pflicht: laeufe.pflicht(ROOT, sess), lauf: file });
    }
    // Nutzung (engine/lib/usage.js): how often each item was used, over the run summaries in git
    if (req.method === 'GET' && url.pathname === '/api/usage') {
      const days = Math.max(0, Math.min(3650, Number(url.searchParams.get('days') || 30) || 0));
      // full=1: the page Übersicht › Nutzung (lists per art, sessions, commands, files, coverage)
      if (url.searchParams.get('full') === '1') return json(res, 200, { ok: true, ...require('./lib/usage').report(ROOT, { days, fresh: url.searchParams.get('fresh') === '1' }) });
      return json(res, 200, { ok: true, ...require('./lib/usage').count(ROOT, { days }) });
    }
    // Wirkung (engine/lib/effect.js): Befund, Kennzahlen, weeks, „Was auffällt“; the Urteil of a run, the next step, „Lassen“, the start folder
    if (req.method === 'GET' && url.pathname === '/api/effect') {
      const days = Math.max(0, Math.min(3650, Number(url.searchParams.get('days') || 30) || 0));
      return json(res, 200, require('./lib/effect').analyze(ROOT, { days }));
    }
    if (req.method === 'POST' && url.pathname === '/api/effect') {
      const b = await readBody(req), wk = require('./lib/effect');
      let r;
      if (b.do === 'urteil') r = wk.judge(ROOT, String(b.file || ''), String(b.wert || ''), String(b.satz || ''));
      else if (b.do === 'act') r = wk.act(ROOT, String(b.insight || ''));
      else if (b.do === 'lassen') r = wk.dismiss(ROOT, String(b.insight || ''));
      else if (b.do === 'host') r = await require('./lib/recording').setHost(ROOT, String(b.dir || '..'));
      else r = { ok: false, error: 'do' };
      return json(res, r.ok ? 200 : 400, r);
    }
    // trinity-core (engine/lib/core.js): what Trinity brings, Setup › trinity-core and Einstellungen › trinity-core
    if (url.pathname === '/api/core' && req.method === 'GET') return json(res, 200, { ok: true, ...require('./lib/core').list(ROOT) });
    if (url.pathname === '/api/core/draft' && req.method === 'POST') {
      const b = await readBody(req);
      return json(res, 200, { ok: true, ...require('./lib/core').list(ROOT, { draft: true, choices: b && typeof b.choices === 'object' ? b.choices : {}, assistant: b && typeof b.assistant === 'string' ? b.assistant : '' }) });
    }
    if (url.pathname === '/api/core' && req.method === 'POST') {
      const b = await readBody(req);
      return json(res, 200, await require('./lib/core-actions').setRow(ROOT, String(b.row || ''), !!b.on));
    }
    // Checklists (lib/checklists.js; Aufgaben › Checklists): one Markdown file per list next to the tasks; ticks and notes are
    // written into it, one commit each. Reading first ticks the points whose task is finished (sync), in a commit of its own.
    if (url.pathname === '/api/checklists' || url.pathname === '/api/checklists/one' || url.pathname === '/api/checklists/act') {
      const C = require('./lib/checklists');
      const cm = (key, vars) => 'trinity: ' + require('./lib/i18n').commitMsg(ROOT, 'checklist.' + key, vars);
      if (req.method === 'GET') {
        const tasks = C.taskIndex(ROOT);
        const synced = C.sync(ROOT, tasks);
        for (const x of synced) flows.commitChangedFiles(ROOT, [x.file], cm('synced', { name: x.title, n: x.n }), false);
        if (url.pathname === '/api/checklists') return json(res, 200, { lists: C.list(ROOT) });
        const x = C.one(ROOT, url.searchParams.get('id') || '', tasks);
        return json(res, x ? 200 : 404, x || { error: 'missing' });
      }
      if (req.method === 'POST' && url.pathname === '/api/checklists/act') {
        const b = await readBody(req);
        const input = b.input || {};
        const r = C.act(ROOT, String(b.id || ''), input, { commitTask: isGitRepo() });
        const id = r.id || String(b.id || '');
        if (r.ok) {
          const x = C.one(ROOT, id);
          const name = (x && x.title) || id;
          const key = ['create', 'remove', 'tick', 'task'].includes(input.act) ? input.act : 'save';
          flows.commitChangedFiles(ROOT, [r.file], cm(key, { name, task: r.task || '' }), false);
        }
        return json(res, r.ok ? 200 : 400, r.ok ? { ok: true, id, task: r.task || '', list: r.removed ? null : C.one(ROOT, id) } : r);
      }
      return json(res, 405, { error: 'method' });
    }
    // Thema B · Brain › Bereiche (lib/areas.js, lib/blueprints.js): areas are overviews; the switch is the puzzle's own
    if (url.pathname.startsWith('/api/areas') || url.pathname === '/api/blueprints/one') {
      const A = require('./lib/areas'), B = require('./lib/blueprints');
      const msg = (key, vars) => 'trinity: ' + require('./lib/i18n').commitMsg(ROOT, key, vars);
      if (req.method === 'GET' && url.pathname === '/api/areas') return json(res, 200, { areaDir: path.relative(ROOT, A.dirOf(ROOT)).split(path.sep).join('/') + '/', areas: A.list(ROOT), blueprints: B.list(ROOT), migrationWarnings: A.migrationWarnings(ROOT), ...require('./lib/areas-start').status(ROOT) });
      if (req.method === 'GET' && url.pathname === '/api/areas/one') { const a = A.one(ROOT, url.searchParams.get('id') || ''); return json(res, a ? 200 : 404, a || { error: 'missing' }); }
      if (req.method === 'GET' && url.pathname === '/api/areas/puzzles') {
        const de = require('./lib/i18n').resolveLang(ROOT) === 'de', S = require('./lib/hook-sources').SHARED;
        return json(res, 200, { puzzles: A.everything(ROOT), needKinds: A.NEED_KIND, events: Object.entries(S).map(([id, e]) => ({ id, label: de ? e.label[0] : e.label[1] })) });
      }
      if (req.method === 'GET' && url.pathname === '/api/blueprints/one') { const x = B.one(ROOT, url.searchParams.get('id') || ''); return json(res, x ? 200 : 404, x || { error: 'missing' }); }
      // the pictures of an area, its topics and conditions (lib/area-media.js, design bereiche-v5 part 2)
      if (url.pathname === '/api/areas/media') {
        const M = require('./lib/area-media');
        if (req.method === 'GET') { const f = M.find(ROOT, url.searchParams.get('id') || '', url.searchParams.get('what') || ''); return f ? sendFile(req, res, f.file) : json(res, 404, { error: 'missing' }); }
        if (req.method === 'POST') {
          const b = await readBigBody(req, 22e6).catch(() => ({}));
          const id = String(b.id || ''), r = M.set(ROOT, id, String(b.what || ''), b.remove ? { remove: true } : { mime: String(b.mime || ''), data: b.data });
          if (r.ok && (r.file || r.removed)) flows.commitChangedFiles(ROOT, [r.file, r.removed].filter(Boolean), msg('area.media', { name: (A.one(ROOT, id) || {}).name || id }), false);
          return json(res, r.ok ? 200 : 400, r.ok ? { ok: true, media: M.list(ROOT, id) } : r);
        }
      }
      if (req.method === 'POST') {
        // a board with much handwriting is bigger than the usual 1 MB of a request
        const b = url.pathname === '/api/areas/board' ? await readBigBody(req, 8e6).catch(() => null) : await readBody(req);
        if (!b) return json(res, 413, { ok: false, error: 'size' });
        if (url.pathname === '/api/areas/start') {
          try {
            const r = require('./lib/areas-start').supplement(ROOT);
            const names = r.created.map(id => (A.one(ROOT, id) || {}).name || id);
            if (r.created.length > 0) flows.commitChangedFiles(ROOT, r.files, msg('area.start', { names: names.join(', ') }), false);
            return json(res, r.ok ? 200 : 400, { ...r, names });
          } catch (e) { return json(res, 400, { ok: false, error: e.message }); }
        }
        if (url.pathname === '/api/areas/save') {
          const r = A.save(ROOT, String(b.id || ''), b.input || {});
          if (r.ok) flows.commitChangedFiles(ROOT, [r.file, ...r.changed, ...[r.configFile, r.board].filter(Boolean)], msg('area.save', { name: (A.one(ROOT, r.id) || {}).name || r.id }), false);
          return json(res, r.ok ? 200 : 400, r);
        }
        if (url.pathname === '/api/areas/remove') {
          const a = A.one(ROOT, String(b.id || ''));
          const r = A.remove(ROOT, String(b.id || ''));
          if (r.ok && a) flows.commitChangedFiles(ROOT, [r.dir], msg('area.remove', { name: a.name }), false);
          return json(res, r.ok ? 200 : 404, r);
        }
        // The board is an overview; arrange lays out what the puzzles say about each other.
        if (url.pathname === '/api/areas/board' || url.pathname === '/api/areas/arrange') {
          const id = String(b.id || '');
          const r = url.pathname === '/api/areas/arrange' ? A.arrange(ROOT, id) : A.saveBoard(ROOT, id, b.board);
          if (r.ok) flows.commitChangedFiles(ROOT, [r.file], msg('area.board', { name: (A.one(ROOT, id) || {}).name || id }), false);
          return json(res, r.ok ? 200 : 404, r.ok ? { ok: true, board: (A.one(ROOT, id) || {}).board } : r);
        }
        if (url.pathname === '/api/areas/on') { const r = A.setOn(ROOT, String(b.kind || ''), String(b.id || ''), !!b.on); return json(res, r.ok === false ? 400 : 200, { ok: r.ok !== false, ...r }); }
      }
      return json(res, 405, { error: 'method' });
    }
    // Puzzle-Regeln (engine/lib/puzzle-rules.js): how puzzles look, Setup › Puzzle-Regeln and Einstellungen › Puzzle-Regeln
    // Bestandsaufnahme › Prüfen (lib/puzzle-import.js): the check reads only; take brings one skill, agent or rule file into
    // the brain (committed; names "<kind>:<name>" or bare), or switches one the brain has already
    if (url.pathname === '/api/import/check' && req.method === 'GET') return json(res, 200, require('./lib/puzzle-import').check(ROOT, (url.searchParams.get('names') || '').split(',').filter(Boolean)));
    if (url.pathname === '/api/import/take' && req.method === 'POST') {
      const b = await readBody(req);
      const r = await require('./lib/puzzle-import').take(ROOT, String(b.name || ''));
      return json(res, r.ok ? 200 : 400, r);
    }
    // the small picture of a puzzle (lib/puzzle-icon.js): set, take away, the folder of a kind, „Bild aktualisieren“ on the platform
    if (req.method === 'POST' && url.pathname.startsWith('/api/puzzle-icon')) {
      let b;
      try { b = await readBigBody(req); } catch { return json(res, 413, { ok: false, error: 'too-large' }); }
      const ic = require('./lib/puzzle-icon');
      if (url.pathname === '/api/puzzle-icon/folder') return json(res, 200, ic.setFolder(ROOT, String(b.kind || ''), { dir: String(b.dir || ''), take: !!b.take, plan: !!b.plan }));
      if (url.pathname === '/api/puzzle-icon/push') return json(res, 200, await require('./lib/platform-share').pushIcon(ROOT, b));
      if (url.pathname === '/api/puzzle-icon') return json(res, 200, b.remove ? ic.remove(ROOT, String(b.kind || ''), String(b.id || '')) : ic.put(ROOT, String(b.kind || ''), String(b.id || ''), b.file || {}));
    }
    if (req.method === 'GET' && url.pathname.startsWith('/api/puzzle-icon')) {
      const ic = require('./lib/puzzle-icon');
      const kind = url.searchParams.get('kind') || '', id = url.searchParams.get('id') || '';
      if (url.pathname === '/api/puzzle-icons') return json(res, 200, { icons: ic.list(ROOT), settings: ic.settings(ROOT) });
      if (url.pathname === '/api/puzzle-icon/folder') return json(res, 200, ic.folder(ROOT, kind));
      if (url.pathname === '/api/puzzle-icon/target') return json(res, 200, { target: ic.target(ROOT, kind, id), ...ic.limits(ROOT) });
      if (url.pathname === '/api/puzzle-icon') { const got = ic.find(ROOT, kind, id); return got ? sendFile(req, res, got.abs) : json(res, 404, { error: 'missing' }); }
    }
    if (url.pathname === '/api/puzzle-rules' && req.method === 'GET') return json(res, 200, { ok: true, ...require('./lib/puzzle-rules').list(ROOT) });
    if (url.pathname === '/api/puzzle-rules' && req.method === 'POST') {
      const b = await readBody(req);
      try { return json(res, 200, require('./lib/puzzle-rules').apply(ROOT, String(b.id || ''), String(b.value || ''), { commit: isGitRepo() })); }
      catch (e) { return json(res, 200, { ok: false, error: e.message }); }
    }
    // Brain › Agent-Dateien and Einstellungen › Agent-Dateien
    // Trinity in its own folder: the pointers in the start folder above (lib/pointers.js), Einstellungen › PFC
    if (url.pathname === '/api/pointers' && req.method === 'GET') {
      const s = require('./lib/pointers').status(ROOT);
      return json(res, 200, { ...s, name: path.basename(s.host) });
    }
    if (url.pathname === '/api/pointers/sync' && req.method === 'POST') {
      const r = require('./lib/pointers').apply(ROOT);
      const c = r.touched.length ? require('./lib/flows').saved(ROOT, true, r.touched, 'trinity: ' + require('./lib/i18n').commitMsg(ROOT, 'zg.sync'), false) : {};
      return json(res, 200, { ok: true, skipped: r.skipped || null, changed: r.touched.length, conflicts: r.conflicts, committed: !!c.committed, error: c.error || null });
    }
    // T-C3RC: the AIs as entries (lib/ai-systems.js; Brain › Agents › PFC › + KI hinzufügen)
    // T-C3RC step 2: the sync core (lib/ai-sync.js) — the difference by code, what stays by an AI
    if (url.pathname.startsWith('/api/ai-sync')) {
      const S = require('./lib/ai-sync');
      if (req.method === 'GET' && url.pathname === '/api/ai-sync') return json(res, 200, S.status(ROOT));
      // T-JW39: the page „Abgleich“ (lib/ai-compare.js)
      const C = require('./lib/ai-compare');
      if (req.method === 'GET' && url.pathname === '/api/ai-sync/page') return json(res, 200, url.searchParams.get('new') ? C.look(ROOT) : C.page(ROOT));
      if (req.method === 'GET' && url.pathname === '/api/ai-sync/count') return json(res, 200, { n: C.count(ROOT) });
      if (req.method === 'GET' && url.pathname === '/api/ai-sync/whole') { const r = C.whole(ROOT, url.searchParams.get('id') || ''); return json(res, r ? 200 : 404, r || { ok: false, error: 'missing' }); }
      if (req.method === 'GET' && url.pathname === '/api/ai-sync/one') { const r = S.one(ROOT, url.searchParams.get('id') || ''); return json(res, r ? 200 : 404, r || { ok: false, error: 'missing' }); }
      if (req.method === 'POST') {
        const b = await readBody(req);
        if (url.pathname === '/api/ai-sync/run') { const r = await S.sync(ROOT, { commit: b.commit !== false, connection: b.connection || undefined, why: 'knopf' }); broadcast('data'); return json(res, 200, r); }
        // T-C3RC step 4: „Von einer KI zusammenführen lassen“ on one field — the merge waits as a proposal
        if (url.pathname === '/api/ai-sync/apply') { const r = C.apply(ROOT, b.choices, { commit: isGitRepo() && b.commit !== false }); broadcast('data'); return json(res, 200, r); }
        if (url.pathname === '/api/ai-sync/merge') { const r = await S.mergeOne(ROOT, String(b.id || ''), { connection: b.connection || undefined, note: b.note, with: b.with }); return json(res, r.ok ? 200 : 400, r); }
        if (url.pathname === '/api/ai-sync/decide') { const r = S.decide(ROOT, String(b.id || ''), String(b.choice || ''), { commit: b.commit !== false }); if (r.ok) broadcast('data'); return json(res, r.ok ? 200 : 400, r); }
        if (url.pathname === '/api/ai-sync/settings') { const r = S.saveSettings(ROOT, b.settings || {}, { commit: b.commit !== false }); return json(res, r.ok ? 200 : 400, r); }
      }
    }
    if (url.pathname.startsWith('/api/ai-systems')) {
      const A = require('./lib/ai-systems');
      if (req.method === 'GET' && url.pathname === '/api/ai-systems') return json(res, 200, A.page(ROOT));
      if (req.method === 'POST') {
        const b = await readBody(req);
        if (url.pathname === '/api/ai-systems/save') { const r = A.addAndSync(ROOT, String(b.id || ''), b.entry || {}, { commit: b.commit !== false }); return json(res, r.ok ? 200 : 400, r); }
        if (url.pathname === '/api/ai-systems/setup') { const r = A.setUp(ROOT, String(b.id || ''), b, { commit: isGitRepo() && b.commit !== false }); return json(res, r.ok ? 200 : 400, r); }
        if (url.pathname === '/api/ai-systems/remove') { const r = A.remove(ROOT, String(b.id || '')); return json(res, r.ok ? 200 : 400, r); }
      }
    }
    if (url.pathname.startsWith('/api/agent-files')) {
      const af = require('./lib/agent-files');
      if (req.method === 'GET' && url.pathname === '/api/agent-files') return json(res, 200, af.status(ROOT));
      if (req.method === 'GET' && url.pathname === '/api/agent-files/view') { const r = af.view(ROOT, url.searchParams.get('path') || ''); return json(res, r.ok ? 200 : 404, r); }
      if (req.method === 'GET' && url.pathname === '/api/agent-files/settings') return json(res, 200, af.page(ROOT));
      if (req.method === 'POST') {
        const b = await readBody(req);
        if (url.pathname === '/api/agent-files/sync') return json(res, 200, af.sync(ROOT, { commit: true }));
        if (url.pathname === '/api/agent-files/own') { const r = af.saveOwn(ROOT, String(b.path || ''), b.own, { commit: b.commit !== false }); return json(res, r.ok ? 200 : 400, r); }
        if (url.pathname === '/api/agent-files/settings') { const r = af.save(ROOT, b.settings || {}, { commit: b.commit !== false }); return json(res, r.ok ? 200 : 400, r); }
        if (url.pathname === '/api/agent-files/import') { const r = af.importClaude(ROOT, { id: b.id || undefined, commit: true }); return json(res, r.ok ? 200 : 400, r); }
      }
    }
    if (url.pathname.startsWith('/api/rules')) {
      if (req.method === 'GET' && url.pathname === '/api/rules') return json(res, 200, { rules: rulesLib.list(ROOT), dir: path.relative(ROOT, rulesLib.dir(ROOT)).split(path.sep).join('/') });
      if (req.method === 'GET' && url.pathname === '/api/rules/one') { const r = rulesLib.one(ROOT, url.searchParams.get('id') || ''); return json(res, r.ok ? 200 : 404, r); }
      if (req.method === 'GET' && url.pathname === '/api/rules/templates') return json(res, 200, { templates: rulesLib.templates(ROOT) });
      if (req.method === 'POST') {
        const b = await readBody(req);
        // the text typed in the editor; where it leaves out send or draft, the form's values stay (base)
        if (url.pathname === '/api/rules/parse') { const rs = rulesLib.parse(ROOT, String(b.id || ''), String(b.text || ''), { base: b.base ? rulesLib.clean(b.base, ROOT) : null }); return json(res, 200, { rules: rs }); }
        if (url.pathname === '/api/rules/preview') { const rs = rulesLib.clean(b.rules || {}, ROOT); return json(res, 200, { text: rulesLib.render(ROOT, rs), targets: rulesLib.targets(ROOT, { ...rs, id: rs.id || 'name' }) }); }
        if (url.pathname === '/api/rules/remove') { const r = rulesLib.remove(ROOT, b.id, { commit: true }); return json(res, r.ok ? 200 : 400, r); }
        // a draft: ja / nein for the whole rule set (approve) or one open rule (decide), each committed
        if (url.pathname === '/api/rules/approve') { const r = rulesLib.approve(ROOT, String(b.id || ''), !!b.yes, { commit: true }); return json(res, r.ok ? 200 : 400, r); }
        if (url.pathname === '/api/rules/decide') { const r = rulesLib.decide(ROOT, String(b.id || ''), Number(b.n) || 0, !!b.yes, { commit: true, all: !!b.all }); return json(res, r.ok ? 200 : 400, r); }
        // Einstellungen › Regelwerke: templates and the folder
        if (url.pathname === '/api/rules/templates') { const r = rulesLib.saveTemplate(ROOT, b.template || {}, { commit: b.commit !== false, was: b.was || null }); return json(res, r.ok ? 200 : 400, r); }
        if (url.pathname === '/api/rules/templates/remove') { const r = rulesLib.removeTemplate(ROOT, String(b.id || ''), { commit: true }); return json(res, r.ok ? 200 : 400, r); }
        if (url.pathname === '/api/rules/dir') { const r = rulesLib.setDir(ROOT, b.dir, { commit: true }); return json(res, r.ok ? 200 : 400, r); }
        if (url.pathname === '/api/rules') { const r = rulesLib.save(ROOT, b.rules || {}, { commit: b.commit !== false, was: b.was || null }); return json(res, r.ok ? 200 : 400, r); }
      }
    }
    // Brain › Konventionen (engine/lib/conventions.js): an item that applies where it is referenced
    if (url.pathname.startsWith('/api/conventions')) {
      const conventionsLib = require('./lib/conventions');
      if (req.method === 'GET' && url.pathname === '/api/conventions') return json(res, 200, { conventions: conventionsLib.list(ROOT), dir: path.relative(ROOT, conventionsLib.dir(ROOT)).split(path.sep).join('/') });
      if (req.method === 'GET' && url.pathname === '/api/conventions/one') { const r = conventionsLib.one(ROOT, url.searchParams.get('id') || '', { all: url.searchParams.get('all') === '1' }); return json(res, r.ok ? 200 : 404, r); }
      if (req.method === 'GET' && url.pathname === '/api/conventions/templates') return json(res, 200, { templates: conventionsLib.templates(ROOT) });
      if (req.method === 'POST' && url.pathname.startsWith('/api/conventions/')) {
        const b = await readBody(req);
        if (url.pathname === '/api/conventions/templates') { const r = conventionsLib.saveTemplate(ROOT, b.template || {}, { commit: b.commit !== false, was: b.was || null }); return json(res, r.ok ? 200 : 400, r); }
        if (url.pathname === '/api/conventions/templates/remove') { const r = conventionsLib.removeTemplate(ROOT, String(b.id || ''), { commit: true }); return json(res, r.ok ? 200 : 400, r); }
        if (url.pathname === '/api/conventions/dir') { const r = conventionsLib.setDir(ROOT, b.dir, { commit: true }); return json(res, r.ok ? 200 : 400, r); }
        // a draft: one open rule (or all) yes or no
        // a draft convention (status: draft): ja → it applies, nein → it is deleted; committed
        if (url.pathname === '/api/conventions/approve') { const r = conventionsLib.approve(ROOT, String(b.id || ''), !!b.yes, { commit: true }); return json(res, r.ok ? 200 : 400, r); }
        if (url.pathname === '/api/conventions/decide') { const r = conventionsLib.decide(ROOT, String(b.id || ''), Number(b.n) || 0, !!b.yes, { commit: true, all: !!b.all }); return json(res, r.ok ? 200 : 400, r); }
        if (url.pathname === '/api/conventions/remove') { const r = conventionsLib.remove(ROOT, String(b.id || ''), { commit: true }); return json(res, r.ok ? 200 : 400, r); }
      }
      if (req.method === 'POST' && url.pathname === '/api/conventions') {
        const b = await readBody(req);
        // convention.id: the id a new one gets (else from its name); hooks false: a quiet write for imports
        const r = conventionsLib.save(ROOT, b.convention || {}, { commit: b.commit !== false, was: b.was || null, hooks: b.hooks !== false });
        return json(res, r.ok ? 200 : 400, r);
      }
    }
    // Brain › Hooks (engine/lib/hooks.js): when something happens, Trinity does something; the sources say what can happen
    if (url.pathname.startsWith('/api/hooks')) {
      const hooksLib = require('./lib/hooks');
      const sourcesLib = require('./lib/hook-sources');
      const strip = ({ dir, abs, ...h }) => h;
      if (req.method === 'GET' && url.pathname === '/api/hooks') return json(res, 200, { hooks: hooksLib.list(ROOT).map(strip), sources: sourcesLib.list(ROOT, resolveLang(ROOT)), templates: hooksLib.templates(ROOT), ops: hooksLib.OPS, actions: hooksLib.ACTIONS,
        scripts: require('./lib/hook-scripts').list(ROOT), langs: require('./lib/hook-scripts').langs(ROOT), scriptsDir: path.relative(ROOT, hooksLib.scriptsDir(ROOT)).split(path.sep).join('/') });
      if (req.method === 'GET' && url.pathname === '/api/hooks/one') { const r = hooksLib.one(ROOT, url.searchParams.get('id') || ''); return json(res, r.ok ? 200 : 404, r); }
      if (req.method === 'POST') {
        const b = await readBody(req);
        let r = null;
        if (url.pathname === '/api/hooks') r = hooksLib.saveWithScripts(ROOT, b.hook || {}, b.scripts || [], { commit: b.commit !== false, was: b.was || null });
        if (url.pathname === '/api/hooks/remove') r = hooksLib.remove(ROOT, String(b.id || ''), { commit: true });
        if (url.pathname === '/api/hooks/preview') return json(res, 200, { ok: true, ...hooksLib.preview(ROOT, b.hook || {}, b.was || null) });
        if (url.pathname === '/api/hooks/parse') return json(res, 200, { ok: true, hook: hooksLib.parse(String(b.raw || '')) });
        if (url.pathname === '/api/hooks/script') r = require('./lib/hook-scripts').save(ROOT, b.script || {}, { commit: b.commit !== false, was: b.was || null });
        if (url.pathname === '/api/hooks/script/remove') r = require('./lib/hook-scripts').remove(ROOT, String(b.name || ''), { commit: true });
        if (url.pathname === '/api/hooks/ref') r = hooksLib.addRef(ROOT, String(b.path || ''), { commit: true });
        if (url.pathname === '/api/hooks/ref/remove') r = hooksLib.removeRef(ROOT, String(b.id || ''), { commit: true });
        if (url.pathname === '/api/hooks/on') r = hooksLib.setOn(ROOT, String(b.id || ''), !!b.on, { commit: true });
        if (url.pathname === '/api/hooks/source') r = hooksLib.saveSource(ROOT, b.source || {}, { commit: b.commit !== false, was: b.was || null });
        if (url.pathname === '/api/hooks/source/remove') r = hooksLib.removeSource(ROOT, String(b.id || ''), { commit: true });
        if (url.pathname === '/api/hooks/source/on') r = hooksLib.setSourceOn(ROOT, String(b.id || ''), !!b.on, { commit: true });
        if (url.pathname === '/api/hooks/source/path') r = hooksLib.setSourcePath(ROOT, String(b.id || ''), { path: b.path, local: b.local }, { commit: true });
        if (r) return json(res, r.ok ? 200 : 400, r);
      }
    }
    if (url.pathname.startsWith('/api/module-templates')) {
      if (req.method === 'GET') return json(res, 200, { templates: templatesLib.list(ROOT), used: modulesLib.templateUse(ROOT), kinds: templatesLib.KINDS, dir: path.relative(ROOT, templatesLib.dir(ROOT)).split(path.sep).join('/') });
      if (req.method === 'POST' && url.pathname === '/api/module-templates/plan') { const b = await readBody(req); return json(res, 200, templatesLib.plan(ROOT, b.dir)); }
      if (req.method === 'POST' && url.pathname === '/api/module-templates/dir') { const b = await readBody(req); const r = templatesLib.setDir(ROOT, b.dir, { commit: true, move: b.move !== false }); return json(res, r.ok ? 200 : 400, r); }
      if (req.method === 'POST') { const b = await readBody(req); const r = templatesLib.save(ROOT, b.template || {}, { commit: b.commit !== false, was: b.was || null }); return json(res, r.ok ? 200 : 400, r); }
    }
    // who points at a puzzle, for „Genutzt von“ and the question before deleting (lib/references.js)
    if (req.method === 'GET' && url.pathname === '/api/references') {
      const kind = url.searchParams.get('kind') || '', id = url.searchParams.get('id') || '';
      const del = require('./lib/puzzle-delete');
      const users = require('./lib/references').users(ROOT, kind, id).filter(u => !(kind === 'module' && u.kind === 'module' && (u.id === id || String(u.id).startsWith(id + '/'))));
      return json(res, 200, { users, ...(kind === 'module' ? del.moduleFacts(ROOT, id) : {}), ...(kind === 'doc' && url.searchParams.get('type') ? require('./lib/documentation').typeFacts(ROOT, id) : {}) });
    }
    if (url.pathname.startsWith('/api/modules')) {
      if (req.method === 'GET' && url.pathname === '/api/modules') return json(res, 200, { modules: modulesLib.tree(ROOT), filters: modulesLib.filters(ROOT), templates: templatesLib.list(ROOT), options: modulesLib.options(ROOT), dir: path.relative(ROOT, modulesLib.dir(ROOT)).split(path.sep).join('/') });
      if (req.method === 'GET' && url.pathname === '/api/modules/one') { const r = modulesLib.one(ROOT, url.searchParams.get('id') || '', { all: url.searchParams.get('all') === '1' }); return json(res, r.ok ? 200 : 404, r); }
      // what the cards say together (lib/module-findings.js): coverage, overlaps, cycles, broken links; ?id= one module's
      if (req.method === 'GET' && url.pathname === '/api/modules/findings') { const id = url.searchParams.get('id'); return json(res, 200, require('./lib/module-findings').findings(ROOT, { ids: id ? [id] : null })); }
      // module cards suggested from the code (lib/module-draft.js): the preview, then POST writes the chosen ones as drafts
      if (req.method === 'GET' && url.pathname === '/api/modules/draft') return json(res, 200, require('./lib/module-draft').plan(ROOT));
      if (req.method === 'POST') {
        const b = await readBody(req);
        if (url.pathname === '/api/modules/parse') return json(res, 200, { data: modulesLib.parse(ROOT, String(b.raw || '')) });
        if (url.pathname === '/api/modules/render') { const d = b.data || {}; return json(res, 200, { raw: modulesLib.render(ROOT, d), uses: modulesLib.usesBlock(ROOT, String(b.id || ''), d), suggest: modulesLib.fitting(ROOT, d), suggestConventions: modulesLib.fittingConventions(ROOT, d, String(b.id || '')) }); }
        if (url.pathname === '/api/modules/new') { const r = modulesLib.create(ROOT, b, { commit: b.commit !== false }); return json(res, r.ok ? 200 : 400, r); }
        if (url.pathname === '/api/modules/remove') { const r = require('./lib/puzzle-delete').removeModule(ROOT, String(b.id || ''), { commit: true }); return json(res, r.ok ? 200 : 400, r); }
        if (url.pathname === '/api/modules/save') { const r = modulesLib.save(ROOT, String(b.id || ''), b.raw, { commit: b.commit !== false }); return json(res, r.ok ? 200 : 400, r); }
        // broken text links with a clear fix (the card moved): written, the registries follow (lib/module-links.js)
        if (url.pathname === '/api/modules/links/fix') {
          const L = require('./lib/module-links');
          const fixed = L.repair(ROOT, { ids: Array.isArray(b.ids) ? b.ids.map(String) : null });
          const files = fixed.map(c => c.file);
          const r = files.length ? require('./lib/flows').saved(ROOT, b.commit !== false, files, 'trinity: ' + require('./lib/i18n').commitMsg(ROOT, 'module.links', { n: fixed.reduce((n, c) => n + c.fixed.length, 0) }), false) : {};
          return json(res, 200, { ok: true, fixed, committed: !!r.committed, error: r.error || null });
        }
        if (url.pathname === '/api/modules/draft') { const D = require('./lib/module-draft'); const r = D.apply(ROOT, D.plan(ROOT), { ids: Array.isArray(b.ids) ? b.ids.map(String) : null, commit: b.commit !== false }); return json(res, 200, r); }
        if (url.pathname === '/api/modules/move') { const r = require('./lib/module-links').move(ROOT, String(b.id || ''), String(b.to || ''), { commit: b.commit !== false }); return json(res, r.ok ? 200 : 400, r); }
      }
    }
    // trinity-community, the public platform (engine/lib/community.js, S4): the same actions as the MCP tool
    if (url.pathname.startsWith('/api/community/')) {
      const C = require('./lib/community');
      const what = url.pathname.slice('/api/community/'.length);
      const q = Object.fromEntries(url.searchParams);
      if (req.method === 'GET' && what === 'status') return json(res, 200, { ok: true, ...C.connection(ROOT) });
      if (req.method === 'GET' && what === 'items') return json(res, 200, await C.tool(ROOT, { ...q, do: 'items' }));
      if (req.method === 'GET' && what === 'updates') return json(res, 200, await C.tool(ROOT, { do: 'updates' }));
      // S4b: the dot, the box in the overview and the lines on the cards; an own puzzle's state; the frame (E1)
      if (req.method === 'GET' && what === 'marks') return json(res, 200, await C.tool(ROOT, { do: 'marks' }));
      // S8 (E9): the number of new notes at the tab
      if (req.method === 'GET' && what === 'notes') return json(res, 200, await C.tool(ROOT, { do: 'notes' }));
      // S8c: the same number as it changes (the engine keeps one live connection to the community, with its key)
      if (req.method === 'GET' && what === 'notes/stream') {
        res.writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-cache', Connection: 'keep-alive' });
        res.write('retry: 3000\n\n');
        const off = C.listen(ROOT, ev => { try { res.write(`event: ${ev.event}\ndata: ${JSON.stringify(ev.data)}\n\n`); } catch { /* closed */ } });
        const beat = setInterval(() => { try { res.write(': da\n\n'); } catch { /* closed */ } }, 25000);
        req.on('close', () => { clearInterval(beat); off(); });
        return;
      }
      if (req.method === 'GET' && what === 'state') return json(res, 200, await C.tool(ROOT, { ...q, do: 'state' }));
      if (req.method === 'GET' && what === 'frame') return json(res, 200, await C.frame(ROOT, q.origin));
      // S8b: the AI's own device for Nachrichten; only the person switches it on, here in Einstellungen › Konto › Nachrichten
      if (req.method === 'GET' && what === 'ki') return json(res, 200, await C.kiState(ROOT));
      if (req.method === 'POST' && what === 'ki/allow') return json(res, 200, await C.kiAllow(ROOT));
      if (req.method === 'POST' && what === 'ki/off') return json(res, 200, await C.kiForbid(ROOT));
      if (req.method === 'POST' && what.startsWith('media/')) {
        const action = what.slice('media/'.length);
        if (!/^[A-Za-z0-9_-]{1,80}$/.test(q.id || '')) return json(res, 400, { ok: false, error: 'invalid' });
        if (action === 'begin' || action === 'status') {
          return json(res, 200, await C.mediaRequest(ROOT, action, q, action === 'begin' ? await readBody(req) : undefined));
        }
        if (!['image', 'part', 'subtitles'].includes(action)) return json(res, 404, { ok: false, error: 'invalid' });
        const max = action === 'subtitles' ? 256 * 1024 : 50 * 1024 * 1024;
        const parts = [];
        let size = 0;
        for await (const chunk of req) {
          size += chunk.length;
          if (size <= max) parts.push(chunk);
        }
        if (size > max) return json(res, 413, { ok: false, error: 'too-large' });
        return json(res, 200, await C.mediaRequest(ROOT, action, q, Buffer.concat(parts)));
      }
      if (req.method === 'POST' && C.DOS.includes(what)) { const b = await readBody(req) || {}; return json(res, 200, await C.tool(ROOT, { ...b, do: what })); }
      return json(res, 404, { error: 'not found' });
    }
    // Pages use the same engine as the MCP puzzle, including local storage.
    if (url.pathname === '/api/db' || url.pathname.startsWith('/api/db/')) {
      const D = require('./lib/databases');
      let r;
      if (req.method === 'GET') {
        const id = url.searchParams.get('id');
        if (url.pathname === '/api/db/entry') r = await D.entry(ROOT, id, url.searchParams.get('eid'));
        else if (url.pathname === '/api/db') {
          const schema = await D.schema(ROOT, id), rows = schema.ok ? await D.entries(ROOT, id) : schema;
          r = rows.ok ? { ok: true, schema: { fields: schema.fields, views: schema.views }, entries: rows.entries, offline: !!(schema.offline || rows.offline) } : rows;
        }
      } else if (req.method === 'POST') {
        const b = await readBody(req) || {}, action = url.pathname.slice('/api/db/'.length);
        if (action === 'new') r = await D.create(ROOT, b);
        else if (action === 'schema') r = await D.setSchema(ROOT, b.id, b);
        else if (action === 'add') r = await D.add(ROOT, b.id, b);
        else if (action === 'update') r = await D.update(ROOT, b.id, b.eid, b);
        else if (action === 'remove') r = await D.remove(ROOT, b.id, b.eid);
        else if (action === 'convert') r = await D.toDatabase(ROOT, b.id);
        if (r?.ok) broadcast('data');
      }
      r = r || { ok: false, error: 'action' };
      return json(res, r.ok ? 200 : 400, r);
    }

    if (url.pathname === '/api/pages' || url.pathname.startsWith('/api/pages/')) {
      const P = require('./lib/pages'), S = require('./lib/storage-location');
      if (req.method === 'GET' && url.pathname === '/api/pages') return json(res, 200, { ok: true, tree: await P.tree(ROOT), std: S.where(ROOT, 'pages'), internalReady: require('./lib/pages-internal').ready(ROOT), connected: !!require('./lib/platform').connection(ROOT).url });
      if (req.method === 'GET' && url.pathname === '/api/pages/page') {
        const r = await P.read(ROOT, url.searchParams.get('id'));
        return json(res, r.ok ? 200 : 400, r);
      }
      if (req.method === 'POST') {
        const b = await readBody(req) || {}, action = url.pathname.slice('/api/pages/'.length);
        let r;
        if (action === 'view') r = await P.view(ROOT, b.id, { editing: b.editing });
        else if (action === 'new') r = await P.create(ROOT, b);
        else if (action === 'save') r = await P.save(ROOT, b.id, b);
        else if (action === 'remove') r = await P.remove(ROOT, b.id);
        else if (action === 'move') r = await P.move(ROOT, b.id, b.to);
        else if (action === 'order') r = await P.order(ROOT, b.id, b.order);
        else if (action === 'reorder') r = await P.reorder(ROOT, b.ids);
        else r = { ok: false, error: 'action' };
        if (r.ok) broadcast('data');
        return json(res, r.ok ? 200 : 400, r);
      }
    }

    // Storage locations share validation and migrations with MCP.
    if (url.pathname === '/api/storage' || url.pathname === '/api/storage/plan') {
      const S = require('./lib/storage-location');
      if (req.method === 'GET' && url.pathname === '/api/storage') return json(res, 200, { ok: true, connected: !!require('./lib/platform').connection(ROOT).url, kinds: S.list(ROOT) });
      if (req.method === 'POST') {
        const b = await readBody(req), check = S.validate(b.kind, b.where);
        if (!check.ok) return json(res, 400, check);
        if (url.pathname === '/api/storage/plan') {
          const move = S.planMove(ROOT, b.kind, b.where);
          return json(res, move.ok === false ? 400 : 200, move.ok === false ? move : { ok: true, move });
        }
        const r = b.move === true ? S.move(ROOT, b.kind, b.where) : S.set(ROOT, b.kind, b.where);
        return json(res, r.ok ? 200 : 400, r.ok ? { ok: true, kinds: S.list(ROOT), ...(b.move === true ? { moved: { files: r.files, committed: r.committed } } : {}) } : r);
      }
    }

    // trinity-internal: the platform; example data until a server is connected (engine/lib/platform.js). The routes are
    // in engine/lib/platform-http.js: the platform server serves the same ones to browser sessions (P4).
    if (url.pathname.startsWith('/api/platform/') && await require('./lib/platform-http').handle(req, res, url, { root: ROOT, json, readBody, readBigBody, sendFile })) return;
    // llms.txt (engine/lib/llms.js, design entwicklung/design/llms-txt.html): the person's part and the one Trinity keeps current
    if (url.pathname === '/api/llms' || url.pathname.startsWith('/api/llms/')) {
      const L = require('./lib/llms');
      if (req.method === 'GET' && url.pathname === '/api/llms') return json(res, 200, { ok: true, ...L.state(ROOT) });
      if (req.method !== 'POST') return json(res, 405, { ok: false });
      const b = await readBody(req).catch(() => ({})) || {};
      const o = { commit: b.commit !== false };
      const act = { create: () => L.create(ROOT, b.own || {}, o), own: () => L.saveOwn(ROOT, b.own || {}, o), raw: () => L.saveRaw(ROOT, String(b.text || ''), o),
        sections: () => L.setSections(ROOT, b.sections || {}, o), adopt: () => L.adopt(ROOT, o), takeover: () => L.takeOver(ROOT, o), regenerate: () => L.regenerate(ROOT, o) }[url.pathname.slice('/api/llms/'.length)];
      if (!act) return json(res, 404, { ok: false, error: 'route' });
      const r = act();
      return json(res, r.ok ? 200 : 400, r);
    }
    // Memory › Projekt: the documents that explain the project (engine/lib/project-docs.js)
    if (url.pathname.startsWith('/api/project-docs')) {
      // Ordner-Übersicht and Verweise (lib/doc-folder.js, lib/doc-links.js; designs ordner-uebersicht.html, projekt-dokumente.html D)
      if (req.method === 'GET' && url.pathname === '/api/project-docs/folder') return json(res, 200, require('./lib/doc-folder').folder(ROOT, url.searchParams.get('dir') || ''));
      if (req.method === 'GET' && url.pathname === '/api/project-docs/links') { const p = url.searchParams.get('path') || ''; const a = require('./lib/doc-links').about(ROOT, p); return json(res, 200, { ...a, info: projectDocs.describeAll(ROOT, [...a.from, ...a.to]), folder: require('./lib/doc-folder').beside(ROOT, p) }); }
      if (req.method === 'GET' && url.pathname === '/api/project-docs/breaking') return json(res, 200, { broken: require('./lib/doc-links').breaking(ROOT, url.searchParams.getAll('f')) });
      if (req.method === 'GET' && url.pathname === '/api/project-docs/peek') return json(res, 200, projectDocs.peek(ROOT, url.searchParams.get('path') || ''));
      if (req.method === 'GET' && url.pathname === '/api/project-docs/find') return json(res, 200, projectDocs.findFiles(ROOT, url.searchParams.get('q') || ''));
      if (req.method === 'GET' && url.pathname === '/api/project-docs') return json(res, 200, { docs: projectDocs.list(ROOT), ...(c => ({ candidates: c, candidateInfo: projectDocs.describeAll(ROOT, c) }))(projectDocs.candidates(ROOT)), hostPrefix: (r => (r ? r.split(path.sep).join('/') + '/' : ''))(path.relative(paths(ROOT).host, ROOT)), templates: docTemplatesLib.list(ROOT), dir: path.relative(ROOT, projectDocs.dir(ROOT)).split(path.sep).join('/'), config: path.relative(ROOT, projectDocs.cfgFile(ROOT)).split(path.sep).join('/'), instructions: projectDocs.instructionFiles(ROOT).map(f => path.relative(ROOT, f).split(path.sep).join('/')), linked: linkedProjects.list(ROOT) });
      if (req.method === 'GET' && url.pathname === '/api/project-docs/one') { const r = projectDocs.one(ROOT, url.searchParams.get('id') || ''); return json(res, r.ok ? 200 : 404, r); }
      if (req.method === 'POST') {
        const b = await readBody(req);
        if (url.pathname === '/api/project-docs/parse') return json(res, 200, { data: projectDocs.parseText(ROOT, String(b.raw || '')) });
        if (url.pathname === '/api/project-docs/render') return json(res, 200, { raw: projectDocs.renderData(ROOT, b.data || {}) });
        const done = r => json(res, r.ok ? 200 : 400, r);
        if (url.pathname === '/api/project-docs/save') return done(projectDocs.save(ROOT, String(b.id || ''), b.raw, { commit: b.commit !== false }));
        // trinity-internal › Projekt › Bearbeiten: name, sentence and „Worum es geht“ of this project ({ name?, sentence?, about? })
        if (url.pathname === '/api/project-docs/head') return done(projectDocs.setHead(ROOT, { name: b.name, sentence: b.sentence, about: b.about }, { commit: b.commit !== false }));
        if (url.pathname === '/api/project-docs/folder/delete') return done(require('./lib/doc-folder').remove(ROOT, String(b.dir || ''), Array.isArray(b.files) ? b.files : []));
        if (url.pathname === '/api/project-docs/folder/undo') return done(require('./lib/doc-folder').undo(ROOT, String(b.commit || '')));
        if (url.pathname === '/api/project-docs/folder/new') return done(require('./lib/doc-folder').create(ROOT, String(b.dir || ''), { file: b.file, title: b.title, template: b.template || '', tab: !!b.tab, ai: b.ai !== false }));
        if (url.pathname === '/api/project-docs/folder/tab') return done(require('./lib/doc-folder').toTab(ROOT, Array.isArray(b.files) ? b.files : [], { ai: b.ai !== false }));
        if (url.pathname === '/api/project-docs/add') return done(projectDocs.add(ROOT, b, { commit: b.commit !== false }));
        if (url.pathname === '/api/project-docs/arrange') return done(projectDocs.arrange(ROOT, b.docs, { commit: b.commit !== false }));
        if (url.pathname === '/api/project-docs/remove') return done(projectDocs.removeEntry(ROOT, String(b.id || ''), { file: !!b.file, commit: true }));
        if (url.pathname === '/api/project-docs/path') return done(projectDocs.setPath(ROOT, String(b.id || ''), b.path, { commit: true }));
        if (url.pathname === '/api/project-docs/convert') return done(projectDocs.convert(ROOT, String(b.id || ''), String(b.template || ''), { commit: true }));
        // Verknüpfte Projekte (engine/lib/linked-projects.js): parse shows what a pasted text holds, before anything is saved
        if (url.pathname === '/api/project-docs/linked/parse') return json(res, 200, { project: linkedProjects.parse(b.text) });
        if (url.pathname === '/api/project-docs/linked/add') return done(linkedProjects.add(ROOT, { text: b.text, id: b.id, name: b.name }, { commit: b.commit !== false }));
        if (url.pathname === '/api/project-docs/linked/remove') return done(linkedProjects.remove(ROOT, String(b.id || ''), { commit: b.commit !== false }));
      }
    }
    // Memory › Dokumentation: Doku-Typen, their folders and documents (engine/lib/documentation.js)
    if (url.pathname.startsWith('/api/documentation')) {
      const q = k => url.searchParams.get(k) || '';
      if (req.method === 'GET') {
        if (url.pathname === '/api/documentation') return json(res, 200, { types: documentation.types(ROOT), recent: documentation.recent(ROOT), presets: documentation.presets(ROOT), templates: docTemplatesLib.list(ROOT), config: documentation.config(ROOT) });
        if (url.pathname === '/api/documentation/type') { const r = documentation.typeOne(ROOT, q('id')); return json(res, r.ok ? 200 : 404, r); }
        if (url.pathname === '/api/documentation/doc') { const r = documentation.docOne(ROOT, q('type'), q('id')); return json(res, r.ok ? 200 : 404, r); }
        if (url.pathname === '/api/documentation/search') return json(res, 200, { hits: documentation.search(ROOT, q('q')) });
        if (url.pathname === '/api/documentation/options') return json(res, 200, { options: documentation.options(ROOT) });
        if (url.pathname === '/api/documentation/usedby') return json(res, 200, { usedBy: documentation.usedBy(ROOT, q('ref')) });
      }
      if (req.method === 'POST') {
        const b = await readBody(req);
        const done = r => json(res, r.ok ? 200 : 400, r);
        if (url.pathname === '/api/documentation/type') return done(documentation.createType(ROOT, b, { commit: b.commit !== false }));
        if (url.pathname === '/api/documentation/folder') return done(documentation.addFolder(ROOT, String(b.type || ''), String(b.parent || ''), b.name));
        if (url.pathname === '/api/documentation/doc') return done(documentation.addDoc(ROOT, String(b.type || ''), String(b.folder || ''), b, { commit: b.commit !== false }));
        if (url.pathname === '/api/documentation/remove') {
          const type = String(b.type || ''), id = String(b.id || '');
          return done(b.what === 'type' ? documentation.removeType(ROOT, type) : b.what === 'doc' ? documentation.removeDoc(ROOT, type, id) : documentation.removeFolder(ROOT, type, id, { contents: b.contents !== false }));
        }
        if (url.pathname === '/api/documentation/move') return done(documentation.moveItem(ROOT, String(b.type || ''), String(b.from || ''), String(b.to || '')));
        if (url.pathname === '/api/documentation/save') return done(documentation.save(ROOT, String(b.id || ''), b, { commit: b.commit !== false }));
        if (url.pathname === '/api/documentation/preset') return done(documentation.saveAsPreset(ROOT, String(b.type || ''), b.name));
        if (url.pathname === '/api/documentation/root') return done(documentation.setRoot(ROOT, b.root));
        if (url.pathname === '/api/documentation/extra') return done(documentation.setExtra(ROOT, b.extra));
        if (url.pathname === '/api/documentation/parse') return json(res, 200, { data: documentation.parseText(ROOT, String(b.raw || '')) });
        if (url.pathname === '/api/documentation/render') return json(res, 200, { raw: documentation.renderData(ROOT, b.data || {}) });
        if (url.pathname === '/api/documentation/preview') return json(res, 200, { raw: documentation.preview(ROOT, String(b.type || ''), String(b.kind || ''), b.data || {}) });
      }
    }
    if (url.pathname.startsWith('/api/doc-templates')) {
      if (req.method === 'GET') return json(res, 200, { templates: docTemplatesLib.list(ROOT), kinds: docTemplatesLib.KINDS, dir: path.relative(ROOT, docTemplatesLib.dir(ROOT)).split(path.sep).join('/') });
      if (req.method === 'POST' && url.pathname === '/api/doc-templates/plan') { const b = await readBody(req); return json(res, 200, docTemplatesLib.plan(ROOT, b.dir)); }
      if (req.method === 'POST' && url.pathname === '/api/doc-templates/dir') { const b = await readBody(req); const r = docTemplatesLib.setDir(ROOT, b.dir, { commit: true, move: b.move !== false }); return json(res, r.ok ? 200 : 400, r); }
      if (req.method === 'POST') { const b = await readBody(req); const r = docTemplatesLib.save(ROOT, b.template || {}, { commit: b.commit !== false, was: b.was || null }); return json(res, r.ok ? 200 : 400, r); }
    }
    // Einstellungen › Assistent: the language every text for the AI is written in (workflows now, the rest on its next save)
    if (url.pathname === '/api/project/language') {
      const file = path.relative(ROOT, paths(ROOT).projectConfigFile).split(path.sep).join('/');
      if (req.method === 'GET') return json(res, 200, { lang: resolveLang(ROOT), source: langSource(ROOT), file });
      if (req.method === 'POST') {
        const b = await readBody(req);
        const touched = require('./lib/languages').setWork(ROOT, b.lang);
        if (!touched) return json(res, 400, { ok: false, error: 'lang' });
        let r = {};
        try { r = flows.commitChangedFiles(ROOT, touched, 'trinity: ' + require('./lib/i18n').commitMsg(ROOT, 'lang.work', { lang: b.lang }), false); } catch { r = { error: 'commit' }; }   // e.g. the memory is kept out of git
        return json(res, 200, { ok: true, lang: resolveLang(ROOT), source: langSource(ROOT), file, config: readProjectConfig(ROOT), committed: !!r.committed, error: r.error || null });
      }
    }
    // Einstellungen › Sprachen (lib/languages.js): app (look.json), work (above), chat (personal.json, not in git)
    // Bestand prüfen: texts in another language than they should be; on request one task for the AI
    // Memory › Assets (lib/assets.js): the library, one file, an upload, the settings
    if (url.pathname === '/api/assets' || url.pathname.startsWith('/api/assets/')) {
      const assetsLib = require('./lib/assets');
      const cm = (k, v) => 'trinity: ' + require('./lib/i18n').commitMsg(ROOT, k, v);
      // the folders of the tree: the library's own, every folder an asset lies in (with the ones above it), the containers
      // a sibling repo's folders (@<name>/…, lib/siblings.js) are known to be there, they are not in this project
      const treeOf = (list, boxes, tops) => {
        const folders = new Set(tops.filter(f => f.startsWith('@') || fs.existsSync(path.join(ROOT, f))));
        const up = f => { const top = tops.find(r => f === r || f.startsWith(r + '/')); if (!top) return; for (let x = f; x && x !== top; x = x.split('/').slice(0, -1).join('/')) folders.add(x); folders.add(top); };
        for (const a of list) if (a.folder && !a.folder.startsWith('.cache/')) up(a.folder);
        for (const b of boxes) up(b.folder);
        return [...folders].sort();
      };
      // ?light=1 (Memory › Assets): the list without the git state of the folders and the LFS check, the slow parts;
      // the library asks /api/assets/git for them when it shows the folders
      if (req.method === 'GET' && url.pathname === '/api/assets') {
        const light = url.searchParams.get('light') === '1';
        const list = assetsLib.list(ROOT), used = assetsLib.usedIn(ROOT, list), cfg = assetsLib.config(ROOT);
        const gitLib = require('./lib/asset-git'), boxes = assetsLib.containers(ROOT), tops = assetsLib.roots(ROOT);
        // the sibling repos of place.yaml (designs, marketing, user docs): their libraries, read only, grouped by sibling;
        // '@<name>' is each sibling's own entry in the tree (also when it does not lie on this computer)
        const sib = require('./lib/asset-siblings').libraries(ROOT);
        const sibTops = [...sib.roots, ...sib.siblings.map(x => '@' + x.name)];
        const folders = treeOf([...list, ...sib.assets], [...boxes, ...sib.containers], [...tops, ...sibTops]);
        const assetHooks = require('./lib/hooks').list(ROOT).filter(h => h.when === 'asset-placed' && h.sources.includes('trinity')).map(h => ({ id: h.id, name: h.name, description: h.description, scope: h.scope, on: !!h.on }));
        // pageBase: the workbench seen from the start folder ('' when Trinity is spread over it), for page addresses
        return json(res, 200, { ok: true, ...cfg, pageBase: paths(ROOT).fromHost, vias: assetsLib.VIA, stores: assetsLib.STORE, canWrite: gitLib.canWrite(ROOT), upload: require('./lib/platform-files').status(ROOT),
          roots: [...tops, ...sibTops], folders, containers: [...boxes, ...sib.containers], assetHooks, siblings: sib.siblings,
          ...(light ? {} : { git: gitLib.states(ROOT, folders), lfs: require('./lib/asset-lfs').ready(ROOT) }),
          assets: [...list.map(a => ({ ...a, used: used[a.url || a.file] || [] })), ...sib.assets] });
      }
      // the git state of every folder of the tree (Memory › Assets, folder view)
      if (req.method === 'GET' && url.pathname === '/api/assets/git') {
        const list = assetsLib.list(ROOT), folders = treeOf(list, assetsLib.containers(ROOT), assetsLib.roots(ROOT));
        return json(res, 200, { ok: true, git: require('./lib/asset-git').states(ROOT, folders) });
      }
      if (req.method === 'GET' && url.pathname === '/api/assets/file') {
        const want = url.searchParams.get('path') || '';
        // @<name>/… : a file of a sibling repo's library (lib/siblings.js), by its own checks, read only
        const abs = assetsLib.fileFor(ROOT, want) || (want.startsWith('@') ? require('./lib/asset-siblings').fileFor(ROOT, want) : null);
        if (!abs) { res.writeHead(404, { 'Content-Type': 'text/plain' }); return res.end('not found'); }
        // an SVG can carry script: shown only as an image, never as a page of its own
        return sendFile(req, res, abs, !!url.searchParams.get('v'));
      }
      // a page and what it loads next to it (/api/assets/page/<path from the project's start folder>[?v=<commit>]):
      // a hosted workbench and the folders beside it are one tree, so a page's ../ reaches its pictures there;
      // beside the workbench only read, never outside the project (assets.pagePart); see pageHead
      if (req.method === 'GET' && url.pathname.startsWith('/api/assets/page/')) {
        let rel = '';
        try { rel = decodeURIComponent(url.pathname.slice('/api/assets/page/'.length)); } catch { /* bad */ }
        const part = assetsLib.pagePart(ROOT, rel, PAGE_PARTS);
        if (!part) { res.writeHead(404, { 'Content-Type': 'text/plain' }); return res.end('not found'); }
        const abs = part.abs;
        const cfg = assetsLib.config(ROOT), ty = assetsLib.typeOf(cfg, abs);
        const scripts = !!ty && ty.preview === 'page' && ty.scripts === 'on';
        const v = url.searchParams.get('v');
        if (v) {
          if (!ty || ty.preview !== 'page') { res.writeHead(404, { 'Content-Type': 'text/plain' }); return res.end('not found'); }
          const old = require('./lib/asset-git').fileAt(part.base, part.file, v);
          if (!old) { res.writeHead(404, { 'Content-Type': 'text/plain' }); return res.end('not found'); }
          res.writeHead(200, { ...pageHead(abs, scripts), 'Content-Length': old.length });
          return res.end(old);
        }
        if (!fs.existsSync(abs) || !fs.statSync(abs).isFile()) { res.writeHead(404, { 'Content-Type': 'text/plain' }); return res.end('not found'); }
        const size = fs.statSync(abs).size;
        res.writeHead(200, { ...pageHead(abs, scripts), 'Content-Length': size });
        return fs.createReadStream(abs).pipe(res);
      }
      // a sibling repo's page and its parts (/api/assets/sibling/<name>/page/<path from its start folder>[?v=<commit>]):
      // the same closed frame and checks as the project's own pages, read only (lib/siblings.js pagePart)
      if (req.method === 'GET' && /^\/api\/assets\/sibling\/[^/]+\/page\//.test(url.pathname)) {
        const m = /^\/api\/assets\/sibling\/([^/]+)\/page\/(.*)$/.exec(url.pathname);
        let name = '', rel = '';
        try { name = decodeURIComponent(m[1]); rel = decodeURIComponent(m[2]); } catch { /* bad */ }
        const part = require('./lib/asset-siblings').pagePart(ROOT, name, rel, PAGE_PARTS);
        if (!part) { res.writeHead(404, { 'Content-Type': 'text/plain' }); return res.end('not found'); }
        const cfg = assetsLib.config(ROOT), ty = assetsLib.typeOf(cfg, part.abs);
        const scripts = !!ty && ty.preview === 'page' && ty.scripts === 'on';
        const v = url.searchParams.get('v');
        if (v) {
          const old = ty && ty.preview === 'page' ? require('./lib/asset-git').fileAt(part.base, part.file, v) : null;
          if (!old) { res.writeHead(404, { 'Content-Type': 'text/plain' }); return res.end('not found'); }
          res.writeHead(200, { ...pageHead(part.abs, scripts), 'Content-Length': old.length });
          return res.end(old);
        }
        if (!fs.existsSync(part.abs) || !fs.statSync(part.abs).isFile()) { res.writeHead(404, { 'Content-Type': 'text/plain' }); return res.end('not found'); }
        res.writeHead(200, { ...pageHead(part.abs, scripts), 'Content-Length': fs.statSync(part.abs).size });
        return fs.createReadStream(part.abs).pipe(res);
      }
      // where a sibling repo lies on this computer: the person's, in <TRINITY_HOME>/repos.json (never in git); '' forgets it
      if (req.method === 'POST' && url.pathname === '/api/assets/sibling') {
        const b = await readBody(req);
        const r = require('./lib/asset-siblings').remember(ROOT, String(b.name || ''), String(b.path || '').trim());
        return json(res, r.ok ? 200 : 400, r.ok ? { ok: true } : r);
      }
      // the versions of an asset: the commits that changed it, newest first
      if (req.method === 'GET' && url.pathname === '/api/assets/versions') {
        const want = url.searchParams.get('path') || '';
        const abs = assetsLib.fileFor(ROOT, want);
        const at = abs ? assetsLib.gitPlace(ROOT, abs) : want.startsWith('@') ? require('./lib/asset-siblings').gitPlace(ROOT, want) : null;
        if (!at) return json(res, 404, { ok: false, error: 'not found' });
        return json(res, 200, { ok: true, versions: require('./lib/asset-git').versions(at.base, at.file) });
      }
      if (req.method === 'POST' && url.pathname === '/api/assets/upload') {
        let b; try { b = await readBigBody(req); } catch { return json(res, 413, { ok: false, error: 'size' }); }
        const data = Buffer.from(String(b.data || '').replace(/^data:[^,]*,/, ''), 'base64');
        if (!data.length) return json(res, 400, { ok: false, error: 'empty' });
        // ask: above its type's limit on the way into git, the library asks first (error 'big'); store: what the person chose
        const r = assetsLib.place(ROOT, { via: 'uploaded', name: String(b.name || 'datei'), data, title: b.title || '', task: b.task || '', folder: b.folder || '', ask: !!b.ask, store: b.store || '' });
        if (!r.ok) return json(res, 400, r);
        const c = r.local ? {} : flows.commitChangedFiles(ROOT, r.touched, cm('asset', { name: r.file.split('/').pop() }), false);
        return json(res, 200, { ...r, committed: !!c.committed });
      }
      // files that exist already, brought in as they are (names kept, own date, original, level); big ones ask first
      if (req.method === 'POST' && url.pathname === '/api/assets/import') {
        const b = await readBody(req);
        const r = assetsLib.importExisting(ROOT, Array.isArray(b.files) ? b.files : [], { folder: b.folder, keepName: b.keepName !== false, title: b.title, date: b.date,
          description: b.description, source: b.source, level: b.level, move: !!b.move, store: b.store || '', dry: !!b.dry });
        if (!r.ok || r.dry) return json(res, r.ok ? 200 : 400, r);
        const c = b.commit === false ? {} : flows.commitChangedFiles(ROOT, r.touched, cm('asset.imported', { n: r.files.length + r.registered.length, folder: b.folder }), false);
        return json(res, 200, { ...r, committed: !!c.committed });
      }
      // + Link: an asset that lies elsewhere, as a row in the chosen folder's ASSETS.md
      if (req.method === 'POST' && url.pathname === '/api/assets/link') {
        const b = await readBody(req);
        if (!/^https?:\/\/\S+$/i.test(String(b.url || '').trim())) return json(res, 400, { ok: false, error: 'url' });
        const r = assetsLib.place(ROOT, { via: 'linked', url: String(b.url).trim(), title: b.title || '', type: b.type || '', folder: b.folder || '', task: b.task || '', description: b.description || '', who: 'Trinity' });
        if (!r.ok) return json(res, 400, r);
        const c = b.commit === false ? {} : flows.commitChangedFiles(ROOT, r.touched, cm('asset', { name: b.title || b.url }), false);
        return json(res, 200, { ...r, committed: !!c.committed });
      }
      if (req.method === 'POST' && url.pathname === '/api/assets/describe') {
        const b = await readBody(req);
        const f = assetsLib.describe(ROOT, { file: b.file, url: b.url, text: b.text || '' });
        if (!f) return json(res, 400, { ok: false, error: 'missing' });
        const c = flows.commitChangedFiles(ROOT, [f], cm('asset.described', { name: String(b.url || b.file).split('/').pop() }), false);
        return json(res, 200, { ok: true, committed: !!c.committed });
      }
      if (req.method === 'POST' && url.pathname === '/api/assets/tags') {
        const b = await readBody(req);
        const f = assetsLib.tag(ROOT, { file: b.file, url: b.url, tags: Array.isArray(b.tags) ? b.tags : [] });
        if (!f) return json(res, 400, { ok: false, error: 'missing' });
        const c = flows.commitChangedFiles(ROOT, [f], cm('asset.tagged', { name: String(b.url || b.file).split('/').pop() }), false);
        return json(res, 200, { ok: true, committed: !!c.committed });
      }
      if (req.method === 'POST' && url.pathname === '/api/assets/move') {
        const b = await readBody(req);
        const r = assetsLib.move(ROOT, { file: b.file, url: b.url, to: b.to });
        if (!r.ok) return json(res, 400, r);
        const c = flows.commitChangedFiles(ROOT, r.touched.filter(Boolean), cm('asset.moved', { name: String(b.url || b.file).split('/').pop(), to: b.to }), false);
        return json(res, 200, { ...r, committed: !!c.committed });
      }
      // a container: name, sentence, hooks, who describes — and whether its files are in git
      if (req.method === 'POST' && url.pathname === '/api/assets/container') {
        const b = await readBody(req);
        const r = assetsLib.saveContainer(ROOT, { folder: b.folder, parent: b.parent, name: b.name, about: b.about, after: b.after, describe: b.describe, keep: b.keep });
        if (!r.ok) return json(res, 400, r);
        const touched = [r.file];
        let g = null;
        if (b.git && b.git !== 'keep') {
          g = require('./lib/asset-git').set(ROOT, r.folder, b.git);
          if (g.ok) touched.push(...g.written);
        }
        try { touched.push(...require('./lib/assets-ai').syncInstructions(ROOT)); } catch { /* with the next sync */ }
        const c = b.commit === false ? {} : flows.commitChangedFiles(ROOT, touched, cm(b.folder ? 'asset.box.changed' : 'asset.box.new', { name: b.name }), false);
        return json(res, 200, { ...r, git: g, committed: !!c.committed });
      }
      if (req.method === 'POST' && url.pathname === '/api/assets/git') {
        const b = await readBody(req);
        const g = require('./lib/asset-git').set(ROOT, b.folder, b.mode);
        if (!g.ok) return json(res, 400, g);
        const c = g.written.length ? flows.commitChangedFiles(ROOT, g.written, cm('asset.git.' + b.mode, { folder: b.folder }), false) : {};
        return json(res, 200, { ...g, committed: !!c.committed });
      }
      // D step 3: what waits for the upload into the internal goes now (else every minute by itself)
      if (req.method === 'POST' && url.pathname === '/api/assets/upload-now') return json(res, 200, { ok: true, ...(await require('./lib/platform-files').run(ROOT)) });
      // D step 3: a file of the internal's store, through the workbench (the browser has no key); Range for videos
      if (req.method === 'GET' && url.pathname === '/api/assets/internal') {
        const r = await require('./lib/platform-files').fetchFile(ROOT, url.searchParams.get('url') || '', String(req.headers.range || ''));
        if (!r.body) return json(res, r.status === 404 ? 404 : 502, { error: r.status === 404 ? 'missing' : 'unreachable' });
        res.writeHead(r.status, { ...r.headers, 'cache-control': 'private, max-age=3600', 'x-content-type-options': 'nosniff', 'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'; sandbox" });
        return res.end(r.body);
      }
      // D step 1: keep something from the Eingang (or put it back); it then counts as the project's asset
      if (req.method === 'POST' && url.pathname === '/api/assets/keep') {
        const b = await readBody(req);
        const r = assetsLib.keepInbox(ROOT, { file: b.file, url: b.url, keep: b.keep !== false });
        if (!r.ok) return json(res, 400, r);
        const c = flows.saved(ROOT, true, r.touched, cm(b.keep !== false ? 'asset.kept' : 'asset.unkept', { name: String(b.name || b.url || b.file || '') }), false);
        return json(res, 200, { ok: true, committed: !!c.committed });
      }
      if (req.method === 'POST' && url.pathname === '/api/assets/remove') {
        const b = await readBody(req);
        const r = assetsLib.remove(ROOT, { file: b.file, url: b.url, keep: !!b.keep });
        if (!r.ok) return json(res, 400, r);
        const c = flows.saved(ROOT, true, r.touched, cm(b.keep || b.url ? 'asset.removed' : 'asset.deleted', { name: r.name }), false);
        return json(res, 200, { ok: true, committed: !!c.committed, error: c.error || null });
      }
      if (req.method === 'POST' && url.pathname === '/api/assets/untrack') {
        const b = await readBody(req);
        const r = require('./lib/asset-git').untrack(ROOT, b.folder, cm('asset.untracked', { folder: b.folder }));
        return json(res, r.ok ? 200 : 400, r);
      }
      if (req.method === 'POST' && url.pathname === '/api/assets/config') {
        const b = await readBody(req);
        // a folder line that leaves the workbench and is not {host}/… is not kept; the answer names it
        const dropped = (Array.isArray(b.show) ? b.show : []).map(String).filter(x => x.trim() && !assetsLib.cleanShowLine(ROOT, x));
        const touched = [assetsLib.save(ROOT, { types: b.types, show: b.show, rules: b.rules, hosts: b.hosts, local: b.local, keep: b.keep, askAbove: b.askAbove })];
        try { touched.push(...require('./lib/assets-ai').syncInstructions(ROOT)); } catch { /* the part for the AI comes with the next sync */ }
        // commit: false = „Nur speichern“ (Einstellungen › Assets, the ChangePanel)
        const c = b.commit === false ? {} : flows.commitChangedFiles(ROOT, touched, cm('assets.config'), false);
        const after = assetsLib.config(ROOT);
        return json(res, 200, { ok: true, committed: !!c.committed, ...after, showSkipped: [...after.showSkipped, ...dropped] });
      }
    }
    if (url.pathname === '/api/languages/scan') {
      const languages = require('./lib/languages');
      if (req.method === 'GET') return json(res, 200, { ok: true, found: languages.scan(ROOT) });
      if (req.method === 'POST') { const r = languages.scanTask(ROOT); return json(res, r.ok ? 200 : 400, r); }
    }
    if (url.pathname === '/api/languages') {
      const languages = require('./lib/languages');
      if (req.method === 'GET') return json(res, 200, { ok: true, ...languages.view(ROOT) });
      if (req.method === 'POST') {
        const b = await readBody(req);
        // the reminder is the team's: config.json + the hook entries, one commit
        if (b.check === 'off' || b.check === 'tell') {
          const c = flows.commitChangedFiles(ROOT, languages.setCheck(ROOT, b.check), 'trinity: ' + require('./lib/i18n').commitMsg(ROOT, 'lang.check', { mode: b.check }), false);
          return json(res, 200, { ok: true, committed: !!c.committed, ...languages.view(ROOT) });
        }
        const r = languages.setChat(ROOT, String(b.chat || ''));
        return json(res, r.ok ? 200 : 400, { ...r, ...languages.view(ROOT) });
      }
    }
    if (url.pathname.startsWith('/api/agents') || url.pathname.startsWith('/api/workflows')) {
      if (req.method === 'POST' && url.pathname === '/api/agents/uses') { const b = await readBody(req); return json(res, 200, { text: workflowsLib.usesPreview(ROOT, { skills: b.skills || [], rules: b.rules || [], modules: b.modules || [], docs: b.docs || [], conventions: b.conventions || [], mcp: Array.isArray(b.mcp) ? b.mcp : [] }) }); }
      if (req.method === 'GET' && url.pathname === '/api/agents/options') return json(res, 200, workflowsLib.agentOptions(ROOT));
      if (req.method === 'GET' && url.pathname === '/api/agents/one') { const r = workflowsLib.agentOne(ROOT, url.searchParams.get('name') || ''); return json(res, r.ok ? 200 : 404, r); }
      if (req.method === 'GET' && url.pathname === '/api/agents') return json(res, 200, { agents: workflowsLib.agents(ROOT), workflows: workflowsLib.list(ROOT), weights: require('./lib/weights').byAgent(ROOT) });
      if (req.method === 'POST') {
        const body = await readBody(req);
        if (url.pathname === '/api/agents') { const r = workflowsLib.createAgent(ROOT, body, { commit: true }); return json(res, r.ok ? 200 : 400, r); }
        if (url.pathname === '/api/agents/remove') { const r = require('./lib/puzzle-delete').removeAgent(ROOT, String(body.name || ''), { commit: true }); return json(res, r.ok ? 200 : 400, r); }
        if (url.pathname === '/api/agents/save') { const r = workflowsLib.saveAgent(ROOT, body, { commit: body.commit !== false }); return json(res, r.ok ? 200 : 400, r); }
        if (url.pathname === '/api/workflows/preview') { const wf = workflowsLib.clean(body.workflow || {}); return json(res, 200, { text: workflowsLib.text(ROOT, wf), ...workflowsLib.parts(ROOT, wf) }); }
        if (url.pathname === '/api/workflows/remove') { const r = workflowsLib.remove(ROOT, body.id, { commit: true }); return json(res, r.ok ? 200 : 400, r); }
        if (url.pathname === '/api/workflows') { const r = workflowsLib.save(ROOT, body.workflow || {}, { commit: body.commit !== false, was: body.was || null }); return json(res, r.ok ? 200 : 400, r); }
      }
    }
    // MCP-Server (Einstellungen › MCP-Server, Brain › MCP-Server). Every write needs a JSON request.
    if (url.pathname === '/api/mcp' || url.pathname.startsWith('/api/mcp/')) {
      if (req.method === 'POST' && !/^application\/json\b/.test(req.headers['content-type'] || '')) return json(res, 415, { ok: false });
      const view = () => ({ servers: mcpLib.list(ROOT), templates: mcpLib.templates(ROOT), targets: mcpLib.targets(ROOT), found: mcpLib.found(ROOT),
        dir: path.relative(ROOT, mcpLib.dir(ROOT)).split(path.sep).join('/'), env: { file: '.env', example: '.env.example', fields: envFile.fields(ROOT).fields.map(f => ({ name: f.name, set: f.set })) } });
      if (req.method === 'GET' && url.pathname === '/api/mcp') return json(res, 200, view());
      if (req.method === 'GET' && url.pathname === '/api/mcp/one') { const r = mcpLib.one(ROOT, url.searchParams.get('id') || ''); return json(res, r.ok ? 200 : 404, r); }
      if (req.method === 'POST') {
        const b = await readBody(req);
        let r = null;
        if (url.pathname === '/api/mcp') r = mcpLib.save(ROOT, b.server || {}, { commit: b.commit !== false, was: b.was || null });
        if (url.pathname === '/api/mcp/remove') r = mcpLib.remove(ROOT, String(b.id || ''), { commit: true });
        if (url.pathname === '/api/mcp/on') r = mcpLib.setOn(ROOT, String(b.id || ''), !!b.on, { commit: true });
        if (url.pathname === '/api/mcp/tools') r = mcpLib.setTools(ROOT, String(b.id || ''), Array.isArray(b.allow) ? b.allow : [], { commit: b.commit !== false });
        if (url.pathname === '/api/mcp/adopt') r = mcpLib.adopt(ROOT, String(b.name || ''), { commit: true });
        if (url.pathname === '/api/mcp/ref') r = mcpLib.addRef(ROOT, String(b.path || ''), { commit: true });
        if (url.pathname === '/api/mcp/ref/remove') r = mcpLib.removeRef(ROOT, String(b.id || ''), { commit: true });
        if (url.pathname === '/api/mcp/dir') r = mcpLib.setDir(ROOT, b.dir, { commit: true });
        if (url.pathname === '/api/mcp/target') r = mcpLib.setTargetPath(ROOT, String(b.id || ''), { ...(b.path !== undefined ? { path: b.path } : {}), ...(b.local !== undefined ? { local: b.local } : {}) }, { commit: true });
        if (url.pathname === '/api/mcp/preview') return json(res, 200, { ok: true, ...mcpLib.preview(ROOT, b.server || {}, b.was || null) });
        if (url.pathname === '/api/mcp/parse') return json(res, 200, { ok: true, server: mcpLib.parse(String(b.raw || '')) });
        if (url.pathname === '/api/mcp/test') r = await mcpClient.test(ROOT, String(b.id || ''));
        if (url.pathname === '/api/mcp/call') r = await mcpClient.call(ROOT, String(b.id || ''), String(b.tool || ''), b.args && typeof b.args === 'object' ? b.args : {});
        // a key's value only goes in (into the .env), never back out
        if (url.pathname === '/api/mcp/key') { try { envFile.write(ROOT, { [String(b.name || '')]: String(b.value || '') }); r = { ok: true }; } catch (e) { r = { ok: false, error: 'key' }; } }
        if (r) return json(res, r.ok ? 200 : 400, r.ok && !['/api/mcp/test', '/api/mcp/call'].includes(url.pathname) ? { ...r, ...view() } : r);
      }
    }
    // KI-Verbindungen (Einstellungen › KI, engine/lib/ai.js). Every write needs a JSON request.
    // /api/ai/chat answers as JSON lines (one event per line) until the answer is done.
    // Updates of Trinity itself (lib/self-update.js, docs/updates.md): the newest version, taking it, starting again
    if (url.pathname === '/api/updates' && req.method === 'GET') return json(res, 200, { ...(await require('./lib/self-update').check(ROOT, { force: url.searchParams.get('force') === '1' })) });
    if (url.pathname === '/api/updates/run' && req.method === 'POST') { const r = await require('./lib/self-update').update(ROOT); return json(res, r.ok ? 200 : 400, r); }
    if (url.pathname === '/api/updates/restart' && req.method === 'POST') {
      json(res, 202, { ok: true, restarting: true });
      // the new program in a new process on the same port; this one ends once the answer is out
      setTimeout(() => {
        try {
          const { spawn } = require('child_process');
          spawn(process.execPath, process.argv.slice(1), { cwd: process.cwd(), env: { ...process.env, TRINITY_RESTARTED: '1', TRINITY_UI_PORT: String(PORT) }, detached: true, stdio: 'ignore', windowsHide: true }).unref();
        } catch { /* the page says to start it by hand */ }
        server.close(); setTimeout(() => process.exit(0), 300);
      }, 400);
      return;
    }
    // the company mascot drawn with Trinity (lib/mascot-draw.js): the connections that make pictures, one picture per call
    if (url.pathname === '/api/mascot/drawers' && req.method === 'GET') return json(res, 200, { drawers: require('./lib/mascot-draw').drawers(ROOT) });
    if (url.pathname === '/api/mascot/draw' && req.method === 'POST') {
      const b = await readBigBody(req, 48e6).catch(() => null);
      if (!b) return json(res, 413, { ok: false, error: 'big' });
      return json(res, 200, await require('./lib/mascot-draw').draw(ROOT, b));
    }
    if (url.pathname === '/api/ai' || url.pathname.startsWith('/api/ai/')) {
      if (req.method === 'POST' && !/^application\/json\b/.test(req.headers['content-type'] || '')) return json(res, 415, { ok: false });
      const aiLib = require('./lib/ai');
      const view = () => ({ ...aiLib.view(ROOT), env: { fields: envFile.fields(ROOT).fields.map(f => ({ name: f.name, set: f.set })) } });
      if (req.method === 'GET' && url.pathname === '/api/ai') return json(res, 200, view());
      // the person's chats (~/.trinity/ai/chats, never in git)
      if (url.pathname.startsWith('/api/ai/chats')) {
        const chats = require('./lib/ai-chats');
        if (req.method === 'GET' && url.pathname === '/api/ai/chats') return json(res, 200, { chats: chats.list() });
        if (req.method === 'GET' && url.pathname === '/api/ai/chats/one') { const r = chats.one(url.searchParams.get('id') || ''); return json(res, r.ok ? 200 : 404, r); }
        if (req.method === 'POST') {
          const b = await readBody(req);
          if (url.pathname === '/api/ai/chats') { const r = chats.save(b.chat); return json(res, r.ok ? 200 : 400, r); }
          if (url.pathname === '/api/ai/chats/remove') { const r = chats.remove(String(b.id || '')); return json(res, r.ok ? 200 : 400, r); }
        }
      }
      // a file for the chat: stored where the asset rules say (way "chat"), committed unless it stays local
      if (req.method === 'POST' && url.pathname === '/api/ai/attach') {
        let b; try { b = await readBigBody(req); } catch { return json(res, 413, { ok: false, error: 'size' }); }
        const data = Buffer.from(String(b.data || '').replace(/^data:[^,]*,/, ''), 'base64');
        if (!data.length) return json(res, 400, { ok: false, error: 'empty' });
        const r = require('./lib/assets').place(ROOT, { via: 'chat', name: String(b.name || 'datei'), data, title: String(b.name || ''), session: String(b.chat || '') });
        if (!r.ok) return json(res, 400, r);
        const c = r.local ? {} : flows.commitChangedFiles(ROOT, r.touched, 'trinity: ' + require('./lib/i18n').commitMsg(ROOT, 'asset', { name: r.file.split('/').pop() }), false);
        return json(res, 200, { ok: true, file: r.file, type: r.type, local: r.local, size: data.length, committed: !!c.committed });
      }
      // „Erlauben / Ablehnen“: the answer to a question of the chat (only from this page; the id is in its answer stream)
      if (req.method === 'POST' && url.pathname === '/api/ai/answer') {
        if (!require('./lib/tools-http').fromHere(req)) return json(res, 403, { ok: false, error: 'origin' });
        const b = await readBody(req);
        const r = require('./lib/ai-acp').answer(b.id, b.option);
        return json(res, r.ok ? 200 : 404, r);
      }
      if (req.method === 'POST' && url.pathname === '/api/ai/chat') {
        const b = await readBody(req);
        const ctl = new AbortController();
        res.on('close', () => { if (!res.writableEnded) ctl.abort(); });
        res.writeHead(200, { 'Content-Type': 'application/x-ndjson; charset=utf-8', 'Cache-Control': 'no-cache', 'X-Accel-Buffering': 'no' });
        let over = false;
        await aiLib.chat(ROOT, { id: String(b.id || ''), model: b.model, messages: b.messages, session: b.session, system: b.system, attachments: b.attachments, signal: ctl.signal }, e => {
          if (over || res.writableEnded) return;
          res.write(JSON.stringify(e) + '\n');
          if (e.type === 'done' || e.type === 'error') over = true;
        });
        return res.end();
      }
      if (req.method === 'POST') {
        const b = await readBody(req);
        let r = null;
        if (url.pathname === '/api/ai') r = aiLib.save(ROOT, b.connection || {}, { commit: b.commit !== false, was: b.was || null });
        if (url.pathname === '/api/ai/remove') r = aiLib.remove(ROOT, String(b.id || ''), { commit: true });
        if (url.pathname === '/api/ai/order') r = aiLib.arrange(ROOT, b.ids, { commit: true });
        if (url.pathname === '/api/ai/file') r = aiLib.setFile(ROOT, b.file, { commit: true });
        if (url.pathname === '/api/ai/check') r = await aiLib.check(ROOT, String(b.id || ''));
        if (url.pathname === '/api/ai/login') r = await aiLib.login(ROOT, String(b.id || ''));
        // without a browser on this computer (the Installer): the code of the sign-in page into the waiting login
        if (url.pathname === '/api/ai/login-code') r = await aiLib.loginCode(ROOT, String(b.id || ''), String(b.code || ''));
        // a key's value only goes in (into the .env), never back out
        if (url.pathname === '/api/ai/key') { try { envFile.write(ROOT, { [String(b.name || '')]: String(b.value || '') }); r = { ok: true }; } catch (e) { r = { ok: false, error: 'key' }; } }
        if (r) return json(res, r.ok ? 200 : 400, r.ok && !['/api/ai/login', '/api/ai/login-code'].includes(url.pathname) ? { ...r, ...view() } : r);
      }
    }
    // Trinity's voice (~/.trinity/voice.json over setup/ai/voice.json): hear, speak and the realtime key go
    // through here, so the connections' keys never reach the page
    if (url.pathname === '/api/voice' || url.pathname.startsWith('/api/voice/')) {
      const voice = require('./lib/voice');
      if (req.method === 'GET' && url.pathname === '/api/voice') return json(res, 200, voice.read(ROOT));
      if (req.method === 'POST') {
        if (!/^application\/json\b/.test(req.headers['content-type'] || '')) return json(res, 415, { ok: false });
        if (url.pathname === '/api/voice/hear') {
          let b; try { b = await readBigBody(req, 30e6); } catch { return json(res, 413, { ok: false, error: 'size' }); }
          const r = await voice.hear(ROOT, { data: b.data, mime: b.mime, lang: b.lang });
          return json(res, r.ok ? 200 : 400, r);
        }
        const b = await readBody(req);
        // ElevenLabs (lib/voice-eleven.js): the key into the .env, the voices, their free samples, and her greeting
        const el = await require('./lib/voice-eleven').route(ROOT, url.pathname, b);
        if (el && el.audio) { res.writeHead(200, { 'Content-Type': el.mime, 'Content-Length': el.audio.length, 'Cache-Control': 'no-store' }); return res.end(el.audio); }
        if (el) return json(res, el.status, el.json);
        if (url.pathname === '/api/voice') return json(res, 200, voice.write(ROOT, b.settings || {}));
        // the realtime voice's reading tools (voice-tools.js): the page asks, the answer goes back to her
        if (url.pathname === '/api/voice/tool') {
          const r = require('./lib/voice-tools').call(ROOT, String(b.name || ''), b.args);
          return json(res, 200, r);
        }
        if (url.pathname === '/api/voice/realtime') {
          const r = await voice.realtime(ROOT, { lang: b.lang, name: require('./lib/face-file').greetName(ROOT), purpose: b.purpose === 'setup' ? 'setup' : '' });
          return json(res, r.ok ? 200 : 400, r);
        }
        if (url.pathname === '/api/voice/speak') {
          const r = await voice.speak(ROOT, { text: b.text, lang: b.lang, sample: b.sample === 'realtime' ? 'realtime' : '' });
          if (!r.ok) return json(res, 400, r);
          res.writeHead(200, { 'Content-Type': r.mime, 'Content-Length': r.audio.length, 'Cache-Control': 'no-store' });
          return res.end(r.audio);
        }
      }
    }
    // the drawing board's defaults: where a drawing is saved (~/.trinity/draw.json over setup/draw/defaults.json)
    if (url.pathname === '/api/draw') {
      const drawFile = require('./lib/draw-file');
      if (req.method === 'GET') return json(res, 200, drawFile.read(ROOT));
      if (req.method === 'POST') {
        if (!/^application\/json\b/.test(req.headers['content-type'] || '')) return json(res, 415, { ok: false });
        const b = await readBody(req);
        return json(res, 200, drawFile.save(ROOT, b.settings || {}));
      }
    }
    // Trinity's face as the person sets it (~/.trinity/face.json over setup/face/defaults.json)
    if (url.pathname === '/api/face') {
      const faceFile = require('./lib/face-file');
      if (req.method === 'GET') return json(res, 200, faceFile.read(ROOT));
      if (req.method === 'POST') {
        if (!/^application\/json\b/.test(req.headers['content-type'] || '')) return json(res, 415, { ok: false });
        const b = await readBody(req);
        return json(res, 200, faceFile.write(ROOT, b.settings || {}));
      }
    }
    // Klänge für Momente on or off (~/.trinity/sounds.json) and whether „Nicht stören“ is set (ui/app/core/sounds.js)
    if (url.pathname === '/api/sounds') {
      const soundsFile = require('./lib/sounds-file');
      if (req.method === 'GET') return json(res, 200, soundsFile.read(ROOT));
      if (req.method === 'POST') {
        if (!/^application\/json\b/.test(req.headers['content-type'] || '')) return json(res, 415, { ok: false });
        const b = await readBody(req);
        return json(res, 200, soundsFile.save(ROOT, b || {}));
      }
    }
    // The person's look as a file of their own (~/.trinity/look.json, path changeable)
    if (url.pathname === '/api/look' || url.pathname === '/api/look/path') {
      if (req.method === 'GET' && url.pathname === '/api/look') return json(res, 200, lookFile.read());
      if (req.method === 'POST') {
        const body = await readBody(req);
        const r = url.pathname === '/api/look' ? lookFile.write(body.look) : lookFile.move(body.path);
        return json(res, r.ok ? 200 : 400, r);
      }
    }
    if (url.pathname === '/api/designs/upload' && req.method === 'POST') {
      const body = await readBigBody(req, 36e6);
      const result = themesLib.upload(ROOT, body);
      return json(res, result.ok ? 200 : 400, result);
    }
    const designAsset = /^\/api\/designs\/asset\/(me|team|company)\/([a-z0-9-]+)\/(fonts|images|preview)\/([a-z0-9.-]+)$/.exec(url.pathname);
    if (designAsset && req.method === 'GET') {
      const asset = themesLib.asset(ROOT, ...designAsset.slice(1));
      return asset ? sendFile(req, res, asset.file, false, asset.mime) : json(res, 404, { error: 'asset' });
    }
    if (['/api/themes', '/api/designs', '/api/themes/remove', '/api/designs/remove'].includes(url.pathname)) {
      if (req.method === 'GET' && !url.pathname.endsWith('/remove')) return json(res, 200, themesLib.list(ROOT));
      if (req.method === 'POST') {
        const body = await readBody(req);
        const r = !url.pathname.endsWith('/remove') ? themesLib.save(ROOT, body, { commit: true }) : themesLib.remove(ROOT, body, { commit: true });
        return json(res, r.ok ? 200 : 400, r);
      }
    }
    if (req.method === 'GET'  && url.pathname === '/api/state')     return await apiState(res, url);
    // Install-Bench, the Installer (lib/bench.js, lib/installer.js): the own server, signing in to it, its config file and
    // a restart so it counts, the end
    if (url.pathname.startsWith('/api/bench')) {
      const bench = require('./lib/bench');
      if (!bench.mode(ROOT)) return json(res, 404, { ok: false, error: 'not-a-bench' });
      if (req.method === 'GET' && url.pathname === '/api/bench') return json(res, 200, await bench.info(ROOT));
      if (req.method === 'POST' && url.pathname === '/api/bench/connect') return json(res, 200, await bench.connect(ROOT));
      if (req.method === 'GET' && url.pathname === '/api/bench/config') return json(res, 200, bench.readConfig(ROOT));
      if (req.method === 'PUT' && url.pathname === '/api/bench/config') { const r = bench.writeConfig(ROOT, await readBody(req)); return json(res, r.ok ? 200 : 400, r); }
      if (req.method === 'POST' && url.pathname === '/api/bench/restart') { const r = await bench.restart(ROOT); return json(res, r.ok ? 200 : 400, r); }
      if (req.method === 'POST' && url.pathname === '/api/bench/finish') return json(res, 200, await require('./lib/installer').finish(ROOT, { t: forProject(ROOT) }));
      return json(res, 404, { ok: false, error: 'missing' });
    }
    if (req.method === 'POST' && url.pathname === '/api/setup')     return await apiSetup(req, res);
    // Setup v3: detection, linking, areas, standards, the AI analysis, joining (engine/lib/setup-api.js)
    if (url.pathname.startsWith('/api/setup/') && await require('./lib/setup-api').handle(req, res, url, { root: ROOT, json, readBody })) return;

    if (req.method === 'POST' && url.pathname === '/api/token') {
      const { name, value } = await readBody(req);
      if (!value) return json(res, 400, { ok: false });
      orchestrate.setToken(name || 'AZURE_DEVOPS_TOKEN', value);
      return json(res, 200, { ok: true, tokens: orchestrate.tokenStatus() }); // never echo the token back
    }

    // .env: names and set/unset only — a value goes in, never comes back out.
    if (req.method === 'GET' && url.pathname === '/api/env') return json(res, 200, envFile.fields(ROOT));
    if (req.method === 'POST' && url.pathname === '/api/env') {
      // Only a JSON request writes a file: a foreign web page can POST text/plain to
      // localhost without asking, but application/json forces a CORS preflight we never allow.
      if (!/^application\/json\b/.test(req.headers['content-type'] || '')) return json(res, 415, { ok: false });
      const { values } = await readBody(req);
      try {
        const written = envFile.write(ROOT, values);
        return json(res, 200, { ok: true, written, ...envFile.fields(ROOT) });
      } catch (e) {
        return json(res, 400, { ok: false, error: e.message });
      }
    }

    // Teilen + Verlauf. Every write needs a JSON request (same CORS guard as /api/env).
    if (url.pathname.startsWith('/api/sharing') || url.pathname.startsWith('/api/history') || url.pathname.startsWith('/api/areas/')) {
      if (req.method === 'POST' && !/^application\/json\b/.test(req.headers['content-type'] || '')) return json(res, 415, { ok: false });
      if (req.method === 'GET' && url.pathname === '/api/sharing') return json(res, 200, sharing.sharingStatus(ROOT));
      if (req.method === 'POST' && url.pathname === '/api/sharing') {
        const { shared, commit, personal } = await readBody(req);
        const before = sharing.loadPersonalSettings(ROOT).skipAreas.join('\n');
        const result = shared ? sharing.applySharingPlan(ROOT, shared, { commit: !!commit }) : { ok: true, ran: [] };
        let applied = null;
        if (result.ok !== false && personal) {
          const p = sharing.storePersonalSettings(ROOT, personal);
          // Areas switched off or on for this person: install / remove their skills here.
          if (p.skipAreas.join('\n') !== before) applied = await syncAreas(false);
        }
        return json(res, 200, { ...result, applied, state: sharing.sharingStatus(ROOT) });
      }
      if (req.method === 'GET' && url.pathname === '/api/history') {
        const p = sharing.loadPersonalSettings(ROOT);
        return json(res, 200, { events: sharing.sharingHistory(ROOT), pending: sharing.areasNotInstalled(ROOT), personal: p });
      }
      if (req.method === 'POST' && url.pathname === '/api/history/seen') {
        return json(res, 200, { personal: sharing.storePersonalSettings(ROOT, { lastSeen: new Date().toISOString() }) });
      }
      if (req.method === 'POST' && (url.pathname === '/api/areas/fetch' || url.pathname === '/api/areas/skip')) {
        const { area } = await readBody(req);
        if (typeof area !== 'string' || !area) return json(res, 400, { ok: false });
        const skip = sharing.loadPersonalSettings(ROOT).skipAreas.filter(a => a !== area);
        if (url.pathname.endsWith('/skip')) skip.push(area);
        sharing.storePersonalSettings(ROOT, { skipAreas: skip });
        const r = url.pathname.endsWith('/fetch') ? await syncAreas(true) : { ok: true };
        return json(res, 200, { ...r, pending: sharing.areasNotInstalled(ROOT), personal: sharing.loadPersonalSettings(ROOT) });
      }
    }

    // Abläufe: read, save (folders renamed/created, CLAUDE.md section renewed, optional commit), preview.
    if (url.pathname === '/api/workflow' || url.pathname === '/api/workflow/preview') {
      if (req.method === 'POST' && !/^application\/json\b/.test(req.headers['content-type'] || '')) return json(res, 415, { ok: false });
      if (req.method === 'GET') return json(res, 200, { config: flows.loadWorkflowConfig(ROOT), kanban: flows.kanbanFor(ROOT), git: isGitRepo() });
      const body = await readBody(req);
      try {
        if (url.pathname.endsWith('/preview')) {
          const cfg = flows.normalizeWorkflowConfig(body.config);
          return json(res, 200, { ok: true, instructions: flows.buildWorkflowInstructions(ROOT, cfg), folders: cfg.flows.map(f => ({ id: f.id, steps: f.steps.map(flows.stepFolderName) })) });
        }
        const r = flows.storeWorkflowConfig(ROOT, body.config, { commit: !!body.commit, push: false });
        return json(res, 200, { ok: true, config: r.config, renamed: r.renamed, committed: !!r.committed, pushed: !!r.pushed, error: r.error || null, detail: r.detail || '' });
      } catch (e) { return json(res, 400, { ok: false, error: e.message }); }
    }

    // Quellen: list (with "is the token set" — never the value), save, run one now, run what is due.
    if (url.pathname.startsWith('/api/sources')) {
      if (req.method === 'POST' && !/^application\/json\b/.test(req.headers['content-type'] || '')) return json(res, 415, { ok: false });
      const view = () => {
        const cfg = sources.loadSourcesConfig(ROOT), st = sources.loadSyncState(ROOT);
        return {
          sources: cfg.sources.map(s => ({ ...s, env: sources.checkSourceEnv(ROOT, s), last: st[s.id] || null })),
          presets: sources.PRESETS, git: isGitRepo(),
        };
      };
      if (req.method === 'GET' && url.pathname === '/api/sources') return json(res, 200, view());
      const body = await readBody(req);
      try {
        if (url.pathname === '/api/sources') {
          const r = sources.storeSourcesConfig(ROOT, body.config, { commit: !!body.commit, push: false });
          return json(res, 200, { ok: true, ...view(), committed: !!r.committed, error: r.error || null });
        }
        // Verbindung testen: what arrives, nothing is created. Names of .env entries only, never values.
        if (url.pathname === '/api/sources/test') {
          const src = body.source || {};
          let env = [];
          try {
            env = sources.checkSourceEnv(ROOT, sources.normalizeSourceEntry(src));
            return json(res, 200, { ok: true, env, ...(await sources.testSourceConnection(ROOT, src)) });
          } catch (e) { return json(res, 200, { ok: false, env, error: e.message }); }
        }
        if (url.pathname === '/api/sources/run') {
          const r = await sources.syncSource(ROOT, body.id, { commit: true, push: false });
          return json(res, 200, { ok: true, result: r, ...view() });
        }
        if (url.pathname === '/api/sources/due') {
          const r = await sources.syncDueSources(ROOT, body.reason === 'open' ? 'open' : 'tick', { commit: true, push: false });
          return json(res, 200, { ok: true, results: r });
        }
      } catch (e) { return json(res, 400, { ok: false, error: e.message, ...view() }); }
    }

    // Sorten: list, save (renames the folder, renews the AI section), remove.
    if (url.pathname === '/api/kinds' || url.pathname === '/api/kinds/remove') {
      if (req.method === 'POST' && !/^application\/json\b/.test(req.headers['content-type'] || '')) return json(res, 415, { ok: false });
      const all = () => kinds.loadAllTaskTypes(ROOT).map(k => ({ ...k, raw: k.builtin ? kinds.taskTypeToText(k) : fs.readFileSync(kinds.taskTypeFilePath(ROOT, k.id), 'utf8') }));
      if (req.method === 'GET') return json(res, 200, { kinds: all(), sources: sources.loadSourcesConfig(ROOT).sources, git: isGitRepo() });
      const body = await readBody(req);
      try {
        // A kind with a source: the source is saved in the same step (one commit). source: null removes it. The AI's task-types does the same.
        let saved = null, touched;
        if (url.pathname.endsWith('/remove')) ({ touched } = sources.removeKind(ROOT, body.id));
        else ({ saved, touched } = sources.saveKind(ROOT, body.kind || {}, { previousId: body.previousId, source: body.source }));
        const r = body.commit ? flows.commitChangedFiles(ROOT, touched, 'trinity: ' + require('./lib/i18n').commitMsg(ROOT, saved ? 'kind.saved' : 'kind.removed', { name: saved ? saved.name : body.id }), false) : {};
        return json(res, 200, { ok: true, saved, kinds: all(), sources: sources.loadSourcesConfig(ROOT).sources, committed: !!r.committed, error: r.error || null, detail: r.detail || '' });
      } catch (e) { return json(res, 400, { ok: false, error: e.message }); }
    }

    // Übersicht: the numbers for a time range (team or me), what needs attention, the next step,
    // what happened; pages (team in git, mine on this machine) and code blocks. Data for code
    // blocks only for known keys — the page checks what each block may read.
    // Karten im Chat (lib/cards.js, docs/chat-karten.md): list, save, remove, on/off and the yes to addresses
    if (url.pathname === '/api/cards' || url.pathname.startsWith('/api/cards/')) {
      if (!require('./lib/tools-http').local(req)) return json(res, 403, { ok: false, error: 'origin' });
      if (req.method === 'POST' && !/^application\/json\b/.test(req.headers['content-type'] || '')) return json(res, 415, { ok: false });
      const cardsLib = require('./lib/cards');
      try {
        if (req.method === 'GET' && url.pathname === '/api/cards') return json(res, 200, { ok: true, cards: cardsLib.list(ROOT), types: cardsLib.TYPES, may: cardsLib.MAY, git: isGitRepo(), ...(url.searchParams.get('rules') === '1' ? { rules: cardsLib.rulesText(ROOT) } : {}) });
        if (req.method !== 'POST') return json(res, 405, { ok: false });
        const body = await readBody(req);
        if (url.pathname === '/api/cards/save') { const r = cardsLib.save(ROOT, body.card || {}, { commit: !!body.commit && isGitRepo() }); return json(res, 200, { ok: true, ...r, cards: cardsLib.list(ROOT) }); }
        if (url.pathname === '/api/cards/remove') { const r = cardsLib.remove(ROOT, String(body.name || ''), String(body.scope || ''), { commit: isGitRepo() }); return json(res, 200, { ok: true, ...r, cards: cardsLib.list(ROOT) }); }
        if (url.pathname === '/api/cards/state') { const c = cardsLib.setState(ROOT, String(body.name || ''), { on: body.on === undefined ? undefined : !!body.on, yes: !!body.yes }); return json(res, 200, { ok: true, card: c, cards: cardsLib.list(ROOT) }); }
        return json(res, 404, { ok: false });
      } catch (e) { return json(res, 200, { ok: false, error: e.message }); }
    }
    // Erweiterungen im Call (lib/call-ext.js, docs/calls-v2.md): list, save, remove, on/off and the yes to rights and addresses
    if (url.pathname === '/api/call-ext' || url.pathname.startsWith('/api/call-ext/')) {
      if (!require('./lib/tools-http').local(req)) return json(res, 403, { ok: false, error: 'origin' });
      if (req.method === 'POST' && !/^application\/json\b/.test(req.headers['content-type'] || '')) return json(res, 415, { ok: false });
      const extLib = require('./lib/call-ext');
      try {
        if (req.method === 'GET' && url.pathname === '/api/call-ext') return json(res, 200, { ok: true, exts: extLib.list(ROOT), places: extLib.PLACES, may: extLib.MAY, hooks: extLib.HOOKS, actions: extLib.ACTIONS, git: isGitRepo(), ...(url.searchParams.get('rules') === '1' ? { rules: extLib.rulesText(ROOT) } : {}) });
        if (req.method !== 'POST') return json(res, 405, { ok: false });
        const body = await readBody(req);
        if (url.pathname === '/api/call-ext/save') {
          const r = extLib.save(ROOT, body.ext || {}, { commit: !!body.commit && isGitRepo() });
          // who saves it here is the person: their yes to its rights and addresses goes with it (the others still say yes once)
          if (r.ext && r.ext.status === 'ask') r.ext = extLib.setState(ROOT, r.ext.name, { yes: true });
          return json(res, 200, { ok: true, ...r, exts: extLib.list(ROOT) });
        }
        if (url.pathname === '/api/call-ext/remove') { const r = extLib.remove(ROOT, String(body.name || ''), String(body.scope || ''), { commit: isGitRepo() }); return json(res, 200, { ok: true, ...r, exts: extLib.list(ROOT) }); }
        if (url.pathname === '/api/call-ext/state') { const c = extLib.setState(ROOT, String(body.name || ''), { on: body.on === undefined ? undefined : !!body.on, yes: !!body.yes }); return json(res, 200, { ok: true, ext: c, exts: extLib.list(ROOT) }); }
        // a call hook from the call's page: what the extensions do, and the blocks of the Übersicht react too
        if (url.pathname === '/api/call-ext/fire') {
          const hook = String(body.hook || '');
          if (!extLib.HOOKS.includes(hook)) return json(res, 400, { ok: false, error: 'invalid' });
          const ev = { hook, source: 'call', neu: Array.isArray(body.neu) ? body.neu.slice(0, 20) : [], call: body.call && typeof body.call === 'object' ? body.call : {} };
          kanaeleReact(ev);
          return json(res, 200, { ok: true, do: extLib.fire(ROOT, ev) });
        }
        if (url.pathname === '/api/call-ext/ask') return json(res, 200, await extLib.ask(ROOT, { ext: String(body.ext || ''), question: body.question, context: body.context }));
        return json(res, 404, { ok: false });
      } catch (e) { return json(res, 200, { ok: false, error: e.message }); }
    }
    if (url.pathname === '/api/overview' || url.pathname.startsWith('/api/overview/')) {
      // this machine only, GET too: blocks read project data here and may ask to write files (DNS rebinding)
      if (!require('./lib/tools-http').local(req)) return json(res, 403, { ok: false, error: 'origin' });
      if (req.method === 'POST' && !/^application\/json\b/.test(req.headers['content-type'] || '')) return json(res, 415, { ok: false });
      try {
        if (req.method === 'GET' && url.pathname === '/api/overview') {
          const range = [7, 30, 90].includes(+url.searchParams.get('range')) ? +url.searchParams.get('range') : 30;
          const mine = url.searchParams.get('mine') === '1';
          const blocks = overviewLib.listBlocks(ROOT);
          return json(res, 200, {
            project: overviewLib.project(ROOT), stats: overviewLib.stats(ROOT, { range, mine }), usage: require('./lib/usage').count(ROOT, { days: range }), attention: overviewLib.attention(ROOT), next: overviewLib.next(ROOT),
            news: sharing.sharingHistory(ROOT, { limit: 6 }), pages: overviewLib.readPages(ROOT), blocks, git: isGitRepo(),
            // what each tile last reacted to (Hook + Bedingung): trinity.event in its frame
            events: Object.fromEntries(blocks.map(b => [b.id, require('./lib/channels').lastEvent(ROOT, b.id, 'widget')])),
            // where Anpassen and Block bauen write (the ChangePanel shows these paths)
            files: overviewLib.files(ROOT),
          });
        }
        // the card „Graph“: Brain and Memory as points and lines (lib/brain-graph.js)
        // the card „Baseline“: what the project has for the AI, any time (lib/basis.js)
        // Aus Suite: per standard the suites of trinity-internal that fill it (empty without a connection)
        if (req.method === 'GET' && url.pathname === '/api/overview/baseline/suites') return json(res, 200, { ok: true, suites: await require('./lib/basis').suites(ROOT) });
        if (req.method === 'GET' && url.pathname === '/api/overview/baseline') {
          const lang = LANGS.includes(url.searchParams.get('lang')) ? url.searchParams.get('lang') : resolveLang(ROOT);
          return json(res, 200, { ok: true, ...require('./lib/basis').check(ROOT, { lang }) });
        }
        // the Bestandsaufnahme that fills the Baseline of a full project (lib/stocktake.js); the last run as it stands now
        if (req.method === 'GET' && url.pathname === '/api/overview/baseline/stocktake') {
          const lang = LANGS.includes(url.searchParams.get('lang')) ? url.searchParams.get('lang') : resolveLang(ROOT);
          return json(res, 200, require('./lib/stocktake').view(ROOT, { lang }));
        }
        // the pages only (the sidebar shows the ones with nav under Brain or Memory)
        if (req.method === 'GET' && url.pathname === '/api/overview/pages') return json(res, 200, { ok: true, pages: overviewLib.readPages(ROOT) });
        if (req.method === 'GET' && url.pathname === '/api/overview/graph') return json(res, 200, { ok: true, ...require('./lib/brain-graph').build(ROOT) });
        if (req.method === 'GET' && url.pathname === '/api/overview/data') return json(res, 200, { ok: true, value: await overviewLib.data(ROOT, url.searchParams.get('key') || '') });
        const body = await readBody(req);
        // one standard: make (template) · map (the file found elsewhere) · no · later · undo · sync (Trinity's parts in the instruction files)
        if (url.pathname === '/api/overview/baseline') {
          const bl = require('./lib/basis'), id = String(body.id || ''), lang = LANGS.includes(body.lang) ? body.lang : resolveLang(ROOT);
          let r = {};
          if (body.act === 'make') r = bl.make(ROOT, id, lang);
          else if (body.act === 'map') r = { file: bl.mapTo(ROOT, id, String(body.path || '')) };
          else if (['no', 'later', 'undo'].includes(body.act)) r = { file: bl.choose(ROOT, id, body.act === 'undo' ? '' : body.act) };
          else if (body.act === 'sync') r = { changed: require('./lib/agent-files').syncAll(ROOT) };
          else if (body.act === 'edit') { try { r = { file: bl.edit(ROOT, id, body.edit === undefined ? null : body.edit) }; } catch (e) { return json(res, 400, { ok: false, error: e.message }); } }
          else return json(res, 400, { ok: false, error: 'act: make, map, no, later, undo, sync, edit' });
          return json(res, 200, { ok: true, ...r, ...bl.check(ROOT, { lang }) });
        }
        // run (writes baseline.md, committed) · tasks { ids } · pick { topic, say } · way { id, way } — the same ways as the MCP
        if (url.pathname === '/api/overview/baseline/stocktake') {
          const b = require('./lib/stocktake'), lang = LANGS.includes(body.lang) ? body.lang : resolveLang(ROOT), commit = isGitRepo();
          let r = {};
          try {
            if (body.do === 'run') r = { committed: b.run(ROOT, { lang, write: true, commit }).committed };
            else if (body.do === 'tasks') r = b.tasks(ROOT, body.ids || [], { lang, commit });
            else if (body.do === 'pick') r = b.pick(ROOT, String(body.topic || ''), String(body.say || ''), { lang, commit });
            else if (body.do === 'way') { r = b.way(ROOT, String(body.id || ''), String(body.way || '')); b.commitIt(ROOT, 'bs.way'); }
            else return json(res, 400, { ok: false, error: 'do: run, tasks, pick, way' });
          } catch (e) { return json(res, 200, { ok: false, error: e.message }); }
          return json(res, 200, { ...b.view(ROOT, { lang }), done: r });
        }
        if (url.pathname === '/api/overview/pages') {
          const r = overviewLib.savePages(ROOT, body.scope === 'me' ? 'me' : 'team', body.pages || [], { commit: !!body.commit && isGitRepo(), folders: Array.isArray(body.folders) ? body.folders : undefined });
          return json(res, 200, { ok: true, ...r, pages: overviewLib.readPages(ROOT) });
        }
        if (url.pathname === '/api/overview/blocks') {
          const r = overviewLib.saveBlock(ROOT, body.block || {}, { commit: !!body.commit && isGitRepo() });
          return json(res, 200, { ok: true, block: r, blocks: overviewLib.listBlocks(ROOT) });
        }
        // a block asks to change a file ("writes"): dry = what would change, else write (after the person confirmed)
        if (url.pathname === '/api/overview/write') return json(res, 200, overviewLib.write(ROOT, String(body.block || ''), String(body.key || ''), body.value, { dry: body.dry !== false }));
        if (url.pathname === '/api/overview/blocks/remove') {
          const r = overviewLib.removeBlock(ROOT, String(body.id || ''), body.scope === 'me' ? 'me' : 'team', { commit: isGitRepo() });
          return json(res, 200, { ok: true, ...r, blocks: overviewLib.listBlocks(ROOT) });
        }
      } catch (e) { return json(res, 400, { ok: false, error: e.message }); }
    }

    // Übersicht › what makes blocks react (lib/channels.js): Hooks, Quellen (MCP, asked
    // regularly), Bedingungen; the Kanal per block and the welcome since the last visit.
    if (url.pathname.startsWith('/api/channels')) {
      if (req.method === 'POST' && !/^application\/json\b/.test(req.headers['content-type'] || '')) return json(res, 415, { ok: false });
      const kanaele = require('./lib/channels');
      const view = () => ({
        hooks: kanaele.hooks(ROOT), sources: kanaele.readSources(ROOT), state: kanaele.sourceState(ROOT), conditions: kanaele.readConditions(ROOT),
        blocks: overviewLib.listBlocks(ROOT).map(b => ({ id: b.id, title: b.title, triggers: b.triggers })), servers: mcpLib.options(ROOT), templates: overviewLib.templates(ROOT), rules: overviewLib.rulesText(ROOT), git: isGitRepo(),
      });
      try {
        if (req.method === 'GET' && url.pathname === '/api/channels') return json(res, 200, view());
        if (req.method === 'GET' && url.pathname === '/api/channels/event') return json(res, 200, { event: kanaele.lastEvent(ROOT, url.searchParams.get('block') || '', url.searchParams.get('part') || '') });
        if (req.method === 'GET' && url.pathname === '/api/channels/welcome') return json(res, 200, kanaele.welcome(ROOT, overviewLib.listBlocks(ROOT)));
        if (req.method === 'POST') {
          const b = await readBody(req);
          const commit = isGitRepo();
          if (url.pathname === '/api/channels/welcome/seen') return json(res, 200, { ok: true, ...kanaele.markSeen(ROOT) });
          if (url.pathname === '/api/channels/welcome/on') return json(res, 200, { ok: true, ...kanaele.setWelcome(ROOT, !!b.on) });
          if (url.pathname === '/api/channels/test') {
            const ev = b.event && typeof b.event === 'object' ? b.event : kanaele.sample(ROOT, String(b.hook || ''));
            return json(res, 200, { ok: true, event: ev, result: kanaele.check(String(b.code || ''), ev) });
          }
          if (url.pathname === '/api/channels/source') {
            const srv = mcpLib.options(ROOT).find(s => s.id === (b.source || {}).mcp);
            if (!srv) return json(res, 400, { ok: false, error: 'mcp' });
            if (srv.tools && !srv.tools.some(t => t.name === b.source.tool)) return json(res, 400, { ok: false, error: 'tool' });
            const r = kanaele.saveSource(ROOT, b.source || {}, { was: b.was || null, commit });
            return json(res, 200, { ok: true, ...r, ...view() });
          }
          if (url.pathname === '/api/channels/source/remove') return json(res, 200, { ok: true, ...kanaele.removeSource(ROOT, String(b.id || ''), { commit }), ...view() });
          if (url.pathname === '/api/channels/source/fetch') {
            const r = await kanaele.fetchSource(ROOT, String(b.id || ''));
            if (r.event) kanaeleReact(r.event);
            return json(res, 200, { ...r, event: undefined, ...view() });
          }
          if (url.pathname === '/api/channels/condition') return json(res, 200, { ok: true, ...kanaele.saveCondition(ROOT, b.condition || {}, { was: b.was || null, commit }), ...view() });
          if (url.pathname === '/api/channels/condition/remove') return json(res, 200, { ok: true, ...kanaele.removeCondition(ROOT, String(b.id || ''), { commit }), ...view() });
        }
      } catch (e) { return json(res, 400, { ok: false, error: e.message }); }
    }

    // Skills: every skill with where it comes from; one skill with history; what saving would
    // change (nothing written); save the project's output folders (+ AI section), commit, no push.
    if (url.pathname === '/api/skills' || url.pathname.startsWith('/api/skills/')) {
      if (req.method === 'POST' && !/^application\/json\b/.test(req.headers['content-type'] || '')) return json(res, 415, { ok: false });
      const view = s => ({ ...s, file: path.relative(ROOT, s.file).replace(/\\/g, '/') });
      try {
        if (req.method === 'GET' && url.pathname === '/api/skills') {
          const rel = f => path.relative(ROOT, f).replace(/\\/g, '/');
          return json(res, 200, { skills: skillsLib.list(ROOT).map(view), config: skillsLib.readConfig(ROOT), git: isGitRepo(), me: skillsLib.me(ROOT), dir: rel(skillsLib.ownDir(ROOT)), configFile: rel(skillsLib.configFile(ROOT)) });
        }
        if (req.method === 'GET' && url.pathname === '/api/skills/catalogue') return json(res, 200, skillsLib.catalogue(ROOT));
        // for all skills: which AI systems, where they read skills, which skill where as /command
        if (req.method === 'GET' && url.pathname === '/api/skills/place') {
          // is the system's project folder kept out of git here (.gitignore)? then "goes into git" is not true
          const ignored = d => { try { execFileSync('git', ['check-ignore', '-q', d + '/x'], { cwd: ROOT, stdio: 'ignore' }); return true; } catch { return false; } };
          const systems = Object.fromEntries(Object.entries(placeLib.SYSTEMS).map(([k, v]) => [k, { form: v.form, project: v.project, global: v.global ? placeLib.tilde(v.global()) : '', synced: !!v.synced, ignored: isGitRepo() && ignored(v.project) }]));
          // where the skills come from (edited there) — shown above the places the systems read
          const rel = d => path.relative(ROOT, d).replace(/\\/g, '/');
          const bySource = {};
          for (const s of skillsLib.list(ROOT)) {
            const dir = rel(path.dirname(path.dirname(s.file)));          // …/skills/<id>/SKILL.md → …/skills
            const key = s.origin + '|' + dir;
            bySource[key] = bySource[key] || { origin: s.origin, area: s.area || '', path: dir + '/', n: 0 };
            bySource[key].n++;
          }
          return json(res, 200, { draft: placeLib.readSettingsDraft(ROOT), primary: placeLib.primary(ROOT), systems, found: placeLib.found(ROOT), sources: Object.values(bySource), git: isGitRepo() });
        }
        if (req.method === 'GET' && url.pathname === '/api/skills/one') {
          const id = url.searchParams.get('id') || '';
          const s = skillsLib.find(ROOT, id);
          if (!s) return json(res, 404, { ok: false, error: 'Diesen Skill gibt es nicht.' });
          return json(res, 200, { skill: view(s), raw: fs.readFileSync(s.file, 'utf8'), readme: skillsLib.readme(ROOT, id), links: skillsLib.links(ROOT, id), versions: skillsLib.versions(ROOT, id), runs: skillsLib.runs(ROOT, id) });
        }
        const body = await readBody(req);
        if (url.pathname === '/api/skills/remove') { const r = require('./lib/puzzle-delete').removeSkill(ROOT, String(body.id || ''), { commit: true }); return json(res, r.ok ? 200 : 400, r); }
        // the long description for people (README.md next to the SKILL.md); empty removes it
        if (url.pathname === '/api/skills/readme') { const r = skillsLib.saveReadme(ROOT, String(body.id || ''), body.text, { commit: isGitRepo() && body.commit !== false }); return json(res, r.ok ? 200 : 400, r); }
        // the links at a skill (head key links of its SKILL.md)
        if (url.pathname === '/api/skills/links') { const r = skillsLib.saveLinks(ROOT, String(body.id || ''), body.links, { commit: isGitRepo() && body.commit !== false }); return json(res, r.ok ? 200 : 400, r); }
        if (url.pathname === '/api/skills/parse') return json(res, 200, { ok: true, skill: skillsLib.parseText(body.raw) });
        if (url.pathname === '/api/skills/patch') return json(res, 200, { ok: true, raw: skillsLib.patchText(body.raw, body.fields || {}) });
        if (url.pathname === '/api/skills/edit') { const r = skillsLib.edit(ROOT, String(body.id || ''), body, { commit: isGitRepo() && body.commit !== false }); return json(res, r.ok ? 200 : 400, { ...r, skills: skillsLib.list(ROOT).map(view) }); }
        if (url.pathname === '/api/skills/text') { const r = skillsLib.saveText(ROOT, body.id, body.raw, { commit: isGitRepo() && body.commit !== false }); return json(res, r.ok ? 200 : 400, r); }
        if (url.pathname === '/api/skills/plan') return json(res, 200, { ok: true, ...skillsLib.plan(ROOT, body.config || {}) });
        // a new skill / one from the catalogue: look first (nothing written), then create (commit, no push)
        if (url.pathname === '/api/skills/catalogue/look') {
          try { return json(res, 200, { ok: true, ...skillsLib.fetchFromCatalogue(ROOT, String(body.area || ''), String(body.id || '')) }); }
          catch (e) { return json(res, 200, { ok: false, error: e.message }); }
        }
        if (url.pathname === '/api/skills/place/plan') {
          try { return json(res, 200, { ok: true, ...placeLib.plan(ROOT, body.draft || {}), found: placeLib.found(ROOT, body.draft || {}) }); }
          catch (e) { return json(res, 200, { ok: false, error: e.message }); }
        }
        if (url.pathname === '/api/skills/place') {
          const r = placeLib.apply(ROOT, body.draft || {}, { commit: !!body.commit && isGitRepo() });
          return json(res, 200, { ok: true, ...r, draft: placeLib.readSettingsDraft(ROOT), found: placeLib.found(ROOT) });
        }
        if (url.pathname === '/api/skills/new/plan') {
          try { return json(res, 200, { ok: true, ...skillsLib.planCreate(ROOT, body.draft || {}) }); }
          catch (e) { return json(res, 200, { ok: false, error: e.message }); }
        }
        if (url.pathname === '/api/skills/new') {
          const r = skillsLib.create(ROOT, body.draft || {}, { commit: !!body.commit && isGitRepo() });
          return json(res, 200, { ok: true, ...r, skills: skillsLib.list(ROOT).map(view) });
        }
        if (url.pathname === '/api/skills') {
          const r = skillsLib.save(ROOT, body.config || {}, { commit: !!body.commit && isGitRepo(), push: false });
          return json(res, 200, { ok: true, ...r, skills: skillsLib.list(ROOT).map(view) });
        }
      } catch (e) { return json(res, 400, { ok: false, error: e.message }); }
    }

    // Brain › Prompts (lib/prompts.js; design vorlagen.html): the list with what lies in the project already, one prompt, saving, filling in
    if (url.pathname === '/api/prompts' || url.pathname.startsWith('/api/prompts/')) {
      if (req.method === 'POST' && !/^application\/json\b/.test(req.headers['content-type'] || '')) return json(res, 415, { ok: false });
      const P = require('./lib/prompts');
      const view = p => ({ name: p.name, description: p.description, body: p.body, gaps: p.gaps, scope: p.scope, file: P.shown(ROOT, p.file), folder: !!p.folder, source: p.source, files: P.pointers(ROOT, p).map(x => ({ system: x.system, path: x.rel })) });
      const all = () => ({ prompts: P.list(ROOT).map(view), found: P.found(ROOT), dir: P.shown(ROOT, P.dir(ROOT)), systems: P.readSettings(ROOT) });
      const msg = require('./lib/i18n').commitMsg;
      try {
        if (req.method === 'GET' && url.pathname === '/api/prompts') return json(res, 200, { ok: true, ...all() });
        if (req.method === 'GET' && url.pathname === '/api/prompts/one') { const p = P.get(ROOT, url.searchParams.get('name') || ''); return p ? json(res, 200, { ok: true, prompt: { ...view(p), text: P.serialize(p) } }) : json(res, 404, { ok: false, error: 'missing' }); }
        const b = (await readBody(req)) || {};
        if (url.pathname === '/api/prompts/gaps') return json(res, 200, { ok: true, gaps: P.gapsWith(String(b.body || ''), Array.isArray(b.gaps) ? b.gaps : []) });
        if (url.pathname === '/api/prompts/fill') { const r = P.fill(ROOT, String(b.name || ''), b.values || {}, String(b.argument || '')); return json(res, r.ok ? 200 : 404, r); }
        if (url.pathname === '/api/prompts/save') {
          const r = P.save(ROOT, b.prompt || {}, { previous: String(b.previous || '') });
          // a team prompt is a puzzle in the brain: one commit with its files for the AI systems, when the person wants it
          if (r.ok && r.scope === 'team' && b.commit !== false && isGitRepo()) Object.assign(r, flows.saved(ROOT, true, r.touched, 'trinity: ' + msg(ROOT, 'prompt', { name: r.name })));
          else if (r.ok) { try { require('./lib/registry').refresh(ROOT, r.touched); } catch { /* the save stands */ } }
          return json(res, r.ok ? 200 : 400, { ...r, ...all() });
        }
        if (url.pathname === '/api/prompts/adopt') {
          const r = P.adopt(ROOT, String(b.file || ''));
          if (r.ok && isGitRepo()) Object.assign(r, flows.saved(ROOT, true, r.touched, 'trinity: ' + msg(ROOT, 'prompt.adopt', { name: r.name })));
          return json(res, r.ok ? 200 : 400, { ...r, ...all() });
        }
        if (url.pathname === '/api/prompts/remove') {
          const r = P.remove(ROOT, String(b.name || ''));
          if (r.ok && r.scope === 'team' && isGitRepo()) Object.assign(r, flows.saved(ROOT, true, r.touched, 'trinity: ' + msg(ROOT, 'prompt.remove', { name: String(b.name || '') })));
          return json(res, r.ok ? 200 : 404, { ...r, ...all() });
        }
      } catch (e) { return json(res, 400, { ok: false, error: e.message }); }
      return json(res, 404, { ok: false });
    }

    // Befehle im Chat (lib/commands.js; design chat-befehle.html): the list, running one, the person's order and own commands
    if (url.pathname === '/api/commands' || url.pathname.startsWith('/api/commands/')) {
      if (req.method === 'POST' && !/^application\/json\b/.test(req.headers['content-type'] || '')) return json(res, 415, { ok: false });
      const C = require('./lib/commands');
      try {
        if (req.method === 'GET' && url.pathname === '/api/commands') return json(res, 200, { ok: true, commands: C.list(ROOT), prefs: C.prefs(), actions: C.ACTIONS });
        const b = (await readBody(req)) || {};
        if (url.pathname === '/api/commands/run') return json(res, 200, C.run(ROOT, String(b.text || ''), { confirm: b.confirm === true }));
        if (url.pathname === '/api/commands/prefs') return json(res, 200, { ok: true, prefs: C.savePrefs(b.prefs || {}) });
        if (url.pathname === '/api/commands/own') {
          const r = C.saveOwn(ROOT, b.command || {}, { previous: String(b.previous || '') });
          // a team command is a puzzle in the brain: one commit, like a skill
          if (r.ok && r.scope === 'team' && isGitRepo()) Object.assign(r, flows.saved(ROOT, true, [r.file], 'trinity: ' + require('./lib/i18n').commitMsg(ROOT, 'command', { name: r.name })));
          return json(res, r.ok ? 200 : 400, { ...r, commands: C.list(ROOT) });
        }
        if (url.pathname === '/api/commands/own/remove') {
          const r = C.removeOwn(ROOT, String(b.name || ''));
          if (r.ok && r.scope === 'team' && isGitRepo()) Object.assign(r, flows.saved(ROOT, true, [r.file], 'trinity: ' + require('./lib/i18n').commitMsg(ROOT, 'command.remove', { name: String(b.name || '') })));
          return json(res, r.ok ? 200 : 404, { ...r, commands: C.list(ROOT) });
        }
      } catch (e) { return json(res, 400, { ok: false, error: e.message }); }
      return json(res, 404, { ok: false });
    }

    // Aufgaben: everything under tasks/, one task with its files, a move (git mv + commit).
    if (url.pathname === '/api/tasks' || url.pathname.startsWith('/api/tasks/')) {
      if (req.method === 'POST' && !/^application\/json\b/.test(req.headers['content-type'] || '')) return json(res, 415, { ok: false });
      // A8: a change on the own board shows on the platform soon after (only with a platform and a project that shows)
      if (req.method === 'POST') setTimeout(() => require('./lib/platform-work').sync(ROOT).catch(() => {}), 800).unref();
      if (req.method === 'GET' && url.pathname === '/api/tasks') {
        const wf = flows.loadWorkflowConfig(ROOT);
        const tasks = flows.scanAllTasks(ROOT, wf).map(({ dir, file, ...t }) => t);
        const H = require('./lib/hierarchy');
        return json(res, 200, {
          // releases › sprints (iterations.json) and the sprint of today: the filter „Iteration“ over board and list
          iterations: H.readIterations(ROOT),
          current: (H.current(ROOT) || {}).id || '',
          flows: wf.flows.map(f => ({ ...f, steps: f.steps.map(s => ({ ...s, folder: flows.stepFolderName(s) })) })),
          defaultFlow: flows.selectWorkflowFlow(wf)?.id || null,
          kinds: kinds.loadAllTaskTypes(ROOT),
          people: flows.people(ROOT),   // names for fields of type person
          me: flows.me(ROOT),           // the own name: „Ich“ in the filter over board and list
          tasks,
          duplicates: flows.findDuplicateTaskIds(flows.scanAllTasks(ROOT, wf)),
          // what others changed and Git has not brought here yet (lib/platform-board-abo.js; design board-schicht-v1.html)
          others: require('./lib/platform-board-abo').layerOf(ROOT),
          // the company's other repos whose board lies on this computer: where „In anderes Repo“ can move a task
          repos: (() => { try { return require('./lib/siblings').list(ROOT).filter(x => x.workbench).map(x => ({ name: x.name, about: x.about, group: x.group })); } catch { return []; } })(),
        });
      }
      if (req.method === 'POST' && url.pathname === '/api/tasks/hint') {
        const { n } = await readBody(req);
        return json(res, 200, { ok: require('./lib/platform-board-abo').hideHint(ROOT, Number(n)) });
      }
      if (url.pathname.startsWith('/api/tasks/archive') || url.pathname === '/api/tasks/remove') {
        const A = require('./lib/task-archive');
        if (req.method === 'GET' && url.pathname === '/api/tasks/archive') return json(res, 200, { tasks: A.list(ROOT) });
        if (req.method === 'GET' && url.pathname === '/api/tasks/archive/one') { const r = A.one(ROOT, url.searchParams.get('id') || ''); return json(res, r.ok ? 200 : 404, r); }
        if (req.method === 'POST') {
          const { id } = await readBody(req);
          const r = url.pathname === '/api/tasks/remove' ? A.remove(ROOT, id, { commit: true }) : url.pathname === '/api/tasks/archive/restore' ? A.restore(ROOT, id, { commit: true }) : A.archive(ROOT, id, { commit: true });
          return json(res, r.ok ? 200 : 400, r);
        }
      }
      if (req.method === 'GET' && url.pathname === '/api/tasks/one') {
        try {
          const t = flows.lookupTaskById(ROOT, url.searchParams.get('id') || '');
          // The main file first, then the other markdown files of a task folder (plan.md, tasks.md …).
          const files = [];
          const main = path.basename(t.file);
          const others = fs.existsSync(t.dir) && fs.statSync(t.dir).isDirectory()
            ? fs.readdirSync(t.dir).filter(n => n.endsWith('.md') && n !== main).sort() : [];
          for (const n of [main, ...others]) files.push({ name: n, text: fs.readFileSync(path.join(path.dirname(t.file) === t.dir ? t.dir : path.dirname(t.file), n), 'utf8') });
          const { dir, file, ...meta } = t;
          // the block „Ergebnisse“: per skill expected / made, every run (lib/results.js)
          let ergebnisse = null;
          try { ergebnisse = require('./lib/results').forTask(ROOT, meta.id); } catch { /* shown without */ }
          // where it stands in the tree: the chain above, the sub-tasks, its sprint, the links both ways (lib/hierarchy.js)
          let hierarchy = null;
          try { hierarchy = meta.id ? require('./lib/hierarchy').about(ROOT, meta.id) : null; } catch { /* shown without */ }
          return json(res, 200, { ok: true, task: meta, files, ergebnisse, hierarchy });
        } catch (e) { return json(res, 404, { ok: false, error: e.message }); }
      }
      // one result of a task to look at (block „Ergebnisse“): only a file the block lists — text, or the file itself (?raw=1)
      if (req.method === 'GET' && url.pathname === '/api/tasks/result') {
        try {
          const id = url.searchParams.get('id') || '', want = String(url.searchParams.get('path') || '').replace(/\\/g, '/');
          const e = require('./lib/results').forTask(ROOT, id);
          const listed = new Set([...e.skills.flatMap(s => s.outputs.map(o => o.file)), ...e.extra].filter(Boolean));
          if (!listed.has(want)) return json(res, 404, { ok: false });
          const abs = path.join(ROOT, want);
          if (url.searchParams.get('raw') === '1') return sendFile(req, res, abs);
          if (fs.statSync(abs).size > 1024 * 1024) return json(res, 200, { ok: true, path: want, big: true });
          return json(res, 200, { ok: true, path: want, text: fs.readFileSync(abs, 'utf8') });
        } catch { return json(res, 404, { ok: false }); }
      }
      if (url.pathname === '/api/tasks/migrate') {
        try {
          if (req.method === 'GET') return json(res, 200, { ok: true, plan: flows.previewTaskMigration(ROOT) });
          const r = flows.migrateLegacyTasks(ROOT, { commit: true, push: false });
          return json(res, 200, { ok: true, moved: r.moved, flow: r.flow, committed: !!r.committed, error: r.error || null });
        } catch (e) { return json(res, 400, { ok: false, error: e.message }); }
      }
      // a new task from the board: first step of its flow, "status:" in its text, one commit (no push)
      if (req.method === 'POST' && url.pathname === '/api/tasks/new') {
        const { title, kind, flow, parent, iteration, links } = await readBody(req);
        try {
          const r = flows.addNewTask(ROOT, { title: String(title || ''), kind: String(kind || ''), flow: String(flow || ''), parent: parent ? String(parent) : '', iteration: iteration ? String(iteration) : '', links: links ? String(links) : '', commit: isGitRepo(), push: false });
          const { dir, file, ...t } = r;
          return json(res, 200, { ok: true, task: t, committed: !!r.committed });
        } catch (e) { return json(res, 400, { ok: false, error: e.message }); }
      }
      // fields of a task, each in its type (Haken, Auswahl, Datum …); one commit
      if (req.method === 'POST' && url.pathname === '/api/tasks/fields') {
        const { id, fields } = await readBody(req);
        try {
          const r = flows.setTaskFields(ROOT, String(id || ''), fields && typeof fields === 'object' ? fields : {}, { commit: isGitRepo(), push: false });
          return json(res, 200, { ok: true, values: r.values, problems: r.problems, committed: !!r.committed });
        } catch (e) { return json(res, 400, { ok: false, error: e.message }); }
      }
      // Iterationen (lib/hierarchy.js): releases › sprints, saved as iterations.json; one commit
      if (url.pathname === '/api/tasks/iterations') {
        const H = require('./lib/hierarchy');
        if (req.method === 'GET') return json(res, 200, { ok: true, iterations: H.readIterations(ROOT), current: (H.current(ROOT) || {}).id || '' });
        const b = await readBody(req);
        const r = H.saveIterationsCommitted(ROOT, b.iterations || {}, { commit: isGitRepo() });
        return json(res, r.ok ? 200 : 400, r.ok ? { ok: true, iterations: r.iterations, committed: !!r.committed } : { ok: false, problems: r.problems });
      }
      // Sprint abschließen: GET the preview, POST { from, to } moves the open tasks; one commit
      if (url.pathname === '/api/tasks/sprint') {
        const H = require('./lib/hierarchy');
        if (req.method === 'GET') {
          const p = H.planSprint(ROOT, url.searchParams.get('from') || '', url.searchParams.get('to') || '');
          return json(res, p.ok ? 200 : 400, p.ok ? { ...p, open: p.open.map(({ file, ...x }) => x) } : { ok: false, error: H.message(ROOT, { code: p.error, id: p.id, known: p.known }) });
        }
        const b = await readBody(req);
        try {
          const r = H.closeSprint(ROOT, String(b.from || ''), String(b.to || ''), { commit: isGitRepo() });
          return json(res, r.ok ? 200 : 400, r.ok ? { ok: true, moved: r.moved, to: r.to, committed: !!r.committed } : { ok: false, error: H.message(ROOT, { code: r.error, id: r.id, known: r.known }) });
        } catch (e) { return json(res, 400, { ok: false, error: e.message }); }
      }
      // Phasen (lib/phases.js): GET where a task stands; POST do: fertig (checked by its Modus) · weiter · zurueck · <phase>
      if (url.pathname === '/api/tasks/phase') {
        const P = require('./lib/phases');
        try {
          if (req.method === 'GET') {
            const st = P.state(ROOT, url.searchParams.get('id') || '');
            return json(res, 200, { ok: true, phases: st.phases, at: st.at, phase: st.phase, checks: st.checks, waits: st.waits, abschluss: st.abschluss, autoStart: st.autoStart, job: P.job(ROOT, st.task.id) });
          }
          const b = await readBody(req);
          const id = String(b.id || ''), what = String(b.do || '');
          if (what === 'fertig') {
            liveEvent('phase', { id, checking: true });
            const r = await P.done(ROOT, id, { by: b.by === 'ki' ? 'ki' : 'person' });
            liveEvent('phase', { id, checking: false, result: r.result, phase: r.phase, fehlt: r.fehlt || '' });
            return json(res, 200, r);
          }
          const r = P.setPhase(ROOT, id, what, { commit: isGitRepo(), by: b.by === 'ki' ? 'ki' : 'person' });
          liveEvent('phase', { id, checking: false, result: 'gesetzt', phase: r.phase });
          return json(res, r.ok ? 200 : 400, r);
        } catch (e) { return json(res, 400, { ok: false, error: e.message }); }
      }
      // the job of a task's current Modus: typed into its waiting console, else queued (lib/phases.js → startMode)
      if (req.method === 'POST' && url.pathname === '/api/tasks/mode') {
        const { id } = await readBody(req);
        try { return json(res, 200, require('./lib/phases').startMode(ROOT, String(id || ''))); }
        catch (e) { return json(res, 400, { ok: false, error: e.message }); }
      }
      // a task into another repo's board (lib/task-repos.js): the copy there, then gone here; each repo its own commit
      if (req.method === 'POST' && url.pathname === '/api/tasks/move-repo') {
        const { id, to } = await readBody(req);
        try {
          const r = require('./lib/task-repos').moveTo(ROOT, String(id || ''), String(to || ''), { commit: isGitRepo(), push: false });
          return json(res, 200, { ok: true, to: r.to, file: r.file, step: r.step, repointed: r.repointed, committed: !!(r.here && r.here.committed) });
        } catch (e) { return json(res, 400, { ok: false, error: e.message }); }
      }
      if (req.method === 'POST' && url.pathname === '/api/tasks/move') {
        const { id, step } = await readBody(req);
        try {
          // moved by a person: a job the step starts waits for the next session (lib/jobs.js)
          const r = flows.moveTaskToStep(ROOT, id, step, { commit: true, push: false, queue: true });
          const { dir, file, auftrag, ...t } = r;
          return json(res, 200, { ok: true, task: t, auftrag: auftrag || null });
        } catch (e) { return json(res, 400, { ok: false, error: e.message }); }
      }
      // Workspace: the task keeps working on GitHub (engine/lib/workspaces.js); the token never leaves the engine
      if (url.pathname.startsWith('/api/tasks/workspace')) {
        const ws = require('./lib/workspaces');
        try {
          if (req.method === 'GET' && url.pathname === '/api/tasks/workspace') {
            const id = url.searchParams.get('id') || '';
            const [check, status] = await Promise.all([ws.check(ROOT), ws.status(ROOT, id)]);
            return json(res, 200, { ok: true, check, ...status });
          }
          if (req.method === 'GET' && url.pathname === '/api/tasks/workspace/review') return json(res, 200, { ok: true, ...ws.review(ROOT, url.searchParams.get('id') || '') });
          if (req.method === 'POST' && url.pathname === '/api/tasks/workspace/setup') { await readBody(req); return json(res, 200, { ok: true, ...ws.setup(ROOT) }); }
          if (req.method === 'POST' && url.pathname === '/api/tasks/workspace/start') {
            const b = await readBody(req);
            const r = await ws.start(ROOT, String(b.id || ''), { agent: b.agent, auftrag: b.auftrag, hours: b.hours, turns: b.turns });
            return json(res, 200, { ok: true, ...r });
          }
        } catch (e) { return json(res, 400, { ok: false, error: e.message, problems: e.problems || null }); }
      }
    }

    if (req.method === 'POST' && url.pathname === '/api/catalogue') {
      const { refresh, repo, kind } = await readBody(req);
      const result = await orchestrate.loadCatalogue(ROOT, { refresh: !!refresh, repo: typeof repo === 'string' && repo.trim() ? repo.trim() : null, kind: kind === 'community' ? 'community' : 'internal' });
      return json(res, 200, result);
    }

    if (req.method === 'GET' && url.pathname === '/api/doctor') {
      return json(res, 200, await doctor.run(ROOT));
    }

    if (req.method === 'GET' && (url.pathname === '/app' || url.pathname === '/' || url.pathname === '/index.html')) { res.writeHead(url.pathname === '/app' ? 301 : 302, { Location: '/app/' }); return res.end(); }
    // Every theme file in ui/app/themes/ is a theme: drop in an exported JSON and it appears.
    if (req.method === 'GET' && url.pathname === '/app/themes/index.json') {
      const rank = id => (id === 'trinity' ? 0 : 1);   // Papier first
      const ids = fs.readdirSync(path.join(APP_DIR, 'themes')).filter(n => n.endsWith('.json')).map(n => n.slice(0, -5)).sort((a, b) => rank(a) - rank(b) || a.localeCompare(b));
      return json(res, 200, ids);
    }
    if (req.method === 'GET' && url.pathname.startsWith('/app/')) return serveStatic(res, url.pathname.slice(4), APP_DIR);
    if (req.method === 'GET' && url.pathname === '/api/locales') return json(res, 200, { dir: path.relative(ROOT, LOCALES_DIR).split(path.sep).join('/') });
    if (req.method === 'GET' && url.pathname.startsWith('/locales/')) return serveStatic(res, url.pathname.slice(8), LOCALES_DIR);

    json(res, 404, { error: 'not found' });
  } catch (err) {
    json(res, 500, { error: err.message });
  }
}

function start() {
  const storage = require('./lib/storage-location');
  storage.gitRunDirs(ROOT);
  storage.localRunDirs(ROOT);
  server.listen(PORT, '127.0.0.1', () => {
  const t = forProject(ROOT);
  // The workbench (Vue, ui/app). The old page still answers on / until it is removed.
  const url = `http://localhost:${PORT}/app/` + (LIVE ? '#live' : '');
  if (INSTALLER) {
    // the Installer: signed in to its own server, then the tunnel line and the link (lib/installer.js); the end
    // (Strg+C, a stop of the service) signs the subscription and the Installer out like „Fertig“ (F2)
    const inst = require('./lib/installer');
    require('./lib/bench').ensure(ROOT);
    inst.begin(ROOT, PORT, { t }).then(r => { process.stdout.write(r.lines.join('\n') + '\n'); if (!r.ok) process.exit(1); });
    const end = () => inst.finish(ROOT, { t });
    process.once('SIGINT', end);
    process.once('SIGTERM', end);
  } else {
    console.log(`\n  ${t('ui.title')} → ${url}`);
    console.log(`  ${ledger.setupProgress(ROOT, ledger.ledgerSelectedAreas(ROOT)).started ? t('ui.resume') : t('ui.intro.head')}`);
    console.log(`\n  (Ctrl+C to stop)\n`);
  }
  // written down as running, for „Projekt wechseln“ in the other workbenches (lib/projects.js)
  if (!INSTALLER) require('./lib/projects').register(ROOT, PORT);
  if (OPEN) openBrowser(url);
  // Live updates: a moved task or an edited file shows up without reloading.
  // A task moved by anyone (page, MCP, an agent, by hand): the board's subscribers hear it (engine/lib/platform-board-abo.js)
  let boardTimer = null;
  const boardLater = () => { clearTimeout(boardTimer); boardTimer = setTimeout(() => require('./lib/platform-work').boardTouched(ROOT).then(r => { if (r && r.layerChanged) broadcast('data'); }).catch(() => {}), 700); boardTimer.unref(); };
  live.watch(ROOT, (kind, files) => { broadcast(kind, files); if (kind === 'data') boardLater(); });
  // the Fokus clock tells every page when a phase ends (engine/lib/focus.js); a phase end also fires its Hooks
  // (fokus:fokus-ende …) and, with „Eigenes Fenster kommt nach vorn“, brings the timer's window up
  require('./lib/focus').onChange((s, ev) => {
    liveEvent('focus', s);
    if (!ev) return;
    const fokus = require('./lib/focus');
    liveEvent('focus-end', ev);
    for (const hook of fokus.hooksOf(ev)) kanaeleReact({ hook, source: 'fokus', neu: [], fokus: ev });
    if (ev.by === 'clock' && fokus.read(ROOT).prefs.anzeige.end === 'win') fokusWindow('open').catch(() => {});
  });
  // Konsolen-Board: a console starts waiting or is done → the Hooks konsole:wartet / konsole:fertig (engine/lib/channels.js)
  // Phasen: the next Modus can be typed into the task's console when it waits (lib/phases.js → startMode)
  {
    const ptys = require('./lib/tools-pty'), board = require('./lib/tools-board');
    require('./lib/phases').useConsoles({
      forTask: id => ptys.running().find(cid => (board.card(ROOT, cid) || {}).task === id) || '',
      status: cid => ptys.statuses()[cid] || '',
      input: (cid, text) => ptys.input(cid, text),
    });
  }
  require('./lib/tools-pty').listen((id, st) => {
    const hook = st === 'wait' ? 'konsole:wartet' : st === 'done' ? 'konsole:fertig' : st === 'limit' ? 'konsole:limit' : '';
    if (hook) kanaeleReact({ hook, source: 'konsole', neu: [require('./lib/tools-http').consoleInfo(ROOT, id)] });
  });
  // where this workbench listens, for trinity_show (engine/lib/trinity-actions.js)
  // with this run's key, for the MCP's trinity_tool (this machine only; .cache is never committed)
  // (the Installer: only for the owner of the folder — on a server other people may look around)
  try { fs.mkdirSync(path.join(ROOT, '.cache'), { recursive: true }); fs.writeFileSync(path.join(ROOT, '.cache', 'workbench.json'), JSON.stringify({ port: PORT, pid: process.pid, key: require('./lib/tools-http').runKey() }) + '\n', { mode: 0o600 }); fs.chmodSync(path.join(ROOT, '.cache', 'workbench.json'), 0o600); } catch { /* show then tries the usual port */ }
  // Fenster that open with Trinity (Einstellungen › Fenster → „Beim Start von Trinity mit öffnen“); not in tests
  if (!process.env.TRINITY_NO_WINDOWS) setTimeout(() => { for (const w of require('./lib/windows').atStart(ROOT)) require('./lib/windows').open(ROOT, w.id, { port: PORT }).catch(() => {}); }, 1500).unref();
  // The registries follow every change, whoever made it (engine/lib/registry.js).
  // the catch-up run after 15 s: it blocks the server ~1 s, the first page comes first (Git hooks keep them current meanwhile)
  require('./lib/registry').watch(ROOT, { first: 15000 });
  // … and Git keeps them current while the workbench is closed: before a commit, after a merge and a checkout
  try { require('./lib/registry').installGitHooks(ROOT); } catch { /* PFC shows what is missing */ }
  setInterval(() => { for (const res of liveClients) res.write(': ping\n\n'); }, 25 * 1000).unref();
  // Scheduled sources (zeitgesteuert, nach git pull) while the workbench server runs.
  setInterval(() => { sources.syncDueSources(ROOT, 'tick', { commit: true, push: false }).catch(() => {}); }, 60 * 1000).unref();
  // T-C3RC step 5: the AI sync at its times (Einstellungen › PFC › Abgleich: start, after saving, every n minutes, button)
  const aiSyncTick = why => require('./lib/ai-sync').tick(ROOT, why).then(r => { if (r && r.ran) broadcast('data'); }).catch(() => {});
  setTimeout(() => aiSyncTick('start'), 20 * 1000).unref();
  setInterval(() => aiSyncTick('tick'), 60 * 1000).unref();
  // T-AL6J: the agents' clock — what is due starts, missed runs are noted for the page, events start agents
  const agentTick = () => {
    // T-QBSY: a team run of an earlier workbench that still says running is over (its chain lived in that process)
    try { if (require('./lib/agent-team-run').sweep(ROOT)) agentRunsChanged('', ''); } catch { /* next tick */ }
    // T-QBSY: missed runs belong to „Braucht dich“ — a change of them is an event too
    const missedSig = () => { try { return JSON.stringify(require('./lib/agent-runs').missed(ROOT)); } catch { return ''; } };
    const before = missedSig();
    const c = require('./lib/agent-run-actions').tick(ROOT, { onChange: agentRunsChanged }); if (c.length || missedSig() !== before) agentRunsChanged('', '');
    // S7: runs on Runners of the internal — their state, lines, questions and their end come into the project
    require('./lib/agent-runner-remote').sync(ROOT).then(ch => { for (const x of ch) agentRunsChanged(x.id, x.run); }).catch(() => {});
    // T-QBSY 8.3: the jobs into the internal (contract 1.68) — only when the list changed
    require('./lib/agent-jobs-share').push(ROOT).catch(() => {});
    // runs on GitHub Actions / Azure Pipelines (lib/agent-cloud.js)
    require('./lib/agent-cloud').sync(ROOT).then(ch => { for (const x of ch) agentRunsChanged(x.id, x.run); }).catch(() => {});
  };
  setTimeout(agentTick, 5 * 1000).unref();
  // T-QBSY: a new question of a running run (the hook only writes a file) — the pages hear it at once, status „waiting“
  require('./lib/agent-run-needs').watch(ROOT, ({ id, run, status }) => liveEvent('agent-runs', { id, run, status }));
  // S7: this machine as a runner (mode „open“): it takes runs while a workbench runs — one loop per machine
  setTimeout(() => { try { require('./lib/agent-runner-local').startLoop(); } catch { /* not joined */ } }, 8 * 1000).unref();
  setInterval(agentTick, 30 * 1000).unref();
  // Speicher: „Behalten“ of folders — runs older than their days go (lib/agent-storages.js sweep)
  setInterval(() => { try { require('./lib/agent-storages').sweep(ROOT); } catch { /* next time */ } }, 6 * 3600 * 1000).unref();
  // D step 1: the Eingang tidies itself — what nobody kept or used goes after its days (config.json → assets.inboxKeep);
  // a minute after the start, then every six hours; one commit for what went (kind assets: Einstellungen › Teilen)
  const tidyInbox = () => {
    try {
      const r = assetsLib.sweepInbox(ROOT);
      assetsLib.sweep(ROOT);
      if (r.removed.length) flows.commitChangedFiles(ROOT, r.touched, 'trinity: ' + require('./lib/i18n').commitMsg(ROOT, 'asset.inbox', { n: r.removed.length }), false, 'assets');
    } catch { /* next time */ }
  };
  setTimeout(tidyInbox, 60 * 1000).unref();
  // D step 3: the upload queue into the internal, every minute while something waits (lib/platform-files.js)
  let uploading = false;
  setInterval(() => {
    if (uploading) return;
    const pf = require('./lib/platform-files');
    if (!pf.status(ROOT).waiting.length) return;
    uploading = true;
    pf.run(ROOT).catch(() => {}).finally(() => { uploading = false; });
  }, 60 * 1000).unref();
  const runUploads = () => require('./lib/runs-internal').run(ROOT).catch(() => {});
  const teamRuns = () => require('./lib/runs-internal').refresh(ROOT).then(r => { if (r.ok) broadcast('data'); }).catch(() => {});
  runUploads(); teamRuns();
  setInterval(runUploads, 60 * 1000).unref();
  setInterval(teamRuns, 5 * 60 * 1000).unref();
  setInterval(tidyInbox, 6 * 3600 * 1000).unref();
  // A6: "I am here" to the platform — only when the person switched presence on (engine/lib/platform.js)
  const beat = () => require('./lib/platform').presenceBeat(ROOT).catch(() => {});
  beat();
  setInterval(beat, 30 * 1000).unref();
  // A8: this project's board to the platform when it changed, and what waits for a workbench of the team — every
  // half minute, and at once when the platform says something changed for this project (engine/lib/platform-work.js)
  const work = () => require('./lib/platform-work').sync(ROOT).then(r => { if (r && r.layerChanged) broadcast('data'); }).catch(() => {});
  work();
  setInterval(work, 30 * 1000).unref();
  try {
    if (require('./lib/sharing').loadPersonalSettings(ROOT).platformUrl) {
      const me = () => require('./lib/platform').projectId(require('./lib/platform').localBrief(ROOT).repo);
      require('./lib/platform-start').subscribeLive(ROOT, n => { if (['page', 'page-view'].includes(n.live) && n.project === me()) broadcast('data'); if (n.live === 'board' && (n.op || n.n) && n.project === me()) work(); });
    }
  } catch { /* no platform */ }
  // Übersicht: new commits here react at once; Quellen are asked at start and every few minutes.
  const kanaele = require('./lib/channels');
  // 1.50: shared knowledge follows commits that touch the documentation, and is checked once at start (lib/platform-knowledge.js auto)
  const knowledgeAuto = commits => require('./lib/platform-knowledge').auto(ROOT, { commits }).then(r => { if (r && r.shared) broadcast('data'); }).catch(() => {});
  kanaele.watchGit(ROOT, ev => { kanaeleReact(ev); if (ev && ev.neu) knowledgeAuto(ev.neu); });
  setTimeout(() => knowledgeAuto(), 15000).unref();
  const askSources = start => kanaele.fetchDue(ROOT, { start }).then(evs => evs.forEach(kanaeleReact)).catch(() => {});
  askSources(true);
  setInterval(() => askSources(false), 60 * 1000).unref();
}); }

// --live while a workbench already runs on this port: an open page switches to Live by itself,
// otherwise only a browser opens on it. Without a running server: start one on Live.
if (LIVE) {
  const probe = http.get({ host: '127.0.0.1', port: PORT, path: '/api/clients', timeout: 800 }, res => {
    let body = '';
    res.on('data', d => { body += d; });
    res.on('end', () => {
      let n = 0; try { n = JSON.parse(body).clients || 0; } catch { /* not ours */ }
      if (!n && OPEN) openBrowser(`http://localhost:${PORT}/app/#live`);
      process.exit(0);
    });
  });
  probe.on('timeout', () => probe.destroy());
  probe.on('error', () => start());
} else start();

// a console's WebSocket (engine/lib/tools-ws.js); nothing else upgrades
// the Installer: a console's socket only for the browser with the link's cookie (lib/installer.js)
server.on('upgrade', (req, socket, head) => { if ((INSTALLER && !require('./lib/installer').allowed(req)) || !require('./lib/tools-http').upgrade(req, socket, head)) socket.destroy(); });

let restartTries = 0;
server.on('error', err => {
  if (err.code === 'EADDRINUSE' && !PORT_ASKED && !LIVE && PORT < 3060) { PORT++; start(); return; }
  // after an update the old process may still hold the port for a moment: wait for it (up to about 15 s)
  if (err.code === 'EADDRINUSE' && RESTARTED && (restartTries = (restartTries || 0) + 1) < 50) { setTimeout(start, 300); return; }
  if (err.code === 'EADDRINUSE') {
    console.error(`\n✗ Port ${PORT} is busy. Try: node trinity.js ui --port ${PORT + 1}\n`);
    process.exit(1);
  }
  throw err;
});
