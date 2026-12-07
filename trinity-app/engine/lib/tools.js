'use strict';

const fs   = require('node:fs');
const os   = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');

const paths = require('./paths').paths;
const flows = require('./flows.js');

/**
 * Werkzeuge (design entwicklung/design/werkzeuge.html): programs that open beside Trinity's chat.
 * Five kinds — shell (a real console in the dock, engine/lib/tools-pty.js), editor (files in the dock),
 * web (a page by its address in the dock), extern (a desktop program in a window of its own) and board (a Konsolen-Board:
 * the consoles side by side as cards, ui/app/components/ToolBoard.js; it starts nothing itself, a console belongs to one
 * board — engine/lib/tools-board.js → card.board).
 *
 *   <brain>/tools/tools.json     the team's tools, committed     (changeable: config.json → tools.file)
 *   ~/.trinity/tools.json        my own tools and the developer mode: { "dev": true, "tools": [ … ] }
 *
 * A tool: { "id", "kind", "name", "cmd", "args": [], "dir", "url" }. Placeholders {project} and {home}
 * are filled in when it runs. The program's defaults (setup/tools/templates.json → defaults) always show
 * unless one of the lists has a tool with the same id or I hid it (~/.trinity/tools.json → hide); the
 * templates for new tools and the command that opens a console outside (→ outside, per platform) come
 * from the same file, so no program, path or address is fixed in code.
 * Shells only run in developer mode: they can do everything on this PC.
 */

const KINDS = ['shell', 'editor', 'web', 'extern', 'board'];
const SCOPES = ['team', 'me'];
const ID = /^[a-z0-9][a-z0-9-]{0,63}$/;

const slash = s => s.split(path.sep).join('/');
const readJson = f => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return null; } };
const writeJson = (f, v) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, JSON.stringify(v, null, 2) + '\n', 'utf8'); };
const isObj = v => !!v && typeof v === 'object' && !Array.isArray(v);
const line = s => String(s ?? '').replace(/\s+/g, ' ').trim();
const slug = s => String(s || '').toLowerCase().replace(/ä/g, 'ae').replace(/ö/g, 'oe').replace(/ü/g, 'ue').replace(/ß/g, 'ss').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60) || 'werkzeug';

// ── where ──

const home = () => process.env.TRINITY_HOME || path.join(os.homedir(), '.trinity');
const meFile = () => path.join(home(), 'tools.json');
const cfgOf = root => (readJson(paths(root).projectConfigFile) || {}).tools || {};
const okRel = f => typeof f === 'string' && f && !path.isAbsolute(f) && !f.split(/[\\/]/).includes('..');

/** The team's file: config.json → tools.file (relative to the project), else <brain>/tools/tools.json. */
function teamFile(root) {
  const f = cfgOf(root).file;
  return okRel(f) ? path.join(root, f) : path.join(paths(root).brainDir, 'tools', 'tools.json');
}

function setFile(root, f, { commit = false } = {}) {
  f = String(f || '').trim().replace(/\\/g, '/');
  if (!okRel(f) || !/\.json$/i.test(f)) return { ok: false, error: 'file' };
  const from = teamFile(root), to = path.join(root, f);
  if (from !== to && fs.existsSync(from) && !fs.existsSync(to)) { fs.mkdirSync(path.join(to, '..'), { recursive: true }); fs.renameSync(from, to); }
  const cfgFile = paths(root).projectConfigFile;
  const cfg = readJson(cfgFile) || {};
  cfg.tools = { ...(cfg.tools || {}), file: f };
  writeJson(cfgFile, cfg);
  return finish(root, [cfgFile, from, to], commit, 'tools.file', { file: f });
}

function templates(root) {
  const d = readJson(path.join(paths(root).setupDir, 'tools', 'templates.json')) || {};
  return {
    defaults: (Array.isArray(d.defaults) ? d.defaults : []).map(clean).filter(Boolean),
    templates: (Array.isArray(d.templates) ? d.templates : []).map(x => clean({ id: slug(x && x.name), ...x })).filter(Boolean),
    outside: isObj(d.outside) ? d.outside : {},
    editor: { maxBytes: 2e6, skip: ['.git', 'node_modules'], ...(isObj(d.editor) ? d.editor : {}) },
    shell: { keepLines: 400, contextLines: 80, backlogBytes: 200000, ...(isObj(d.shell) ? d.shell : {}) },
    worktrees: { dir: '{repo}-wt', prefix: 'trinity/', ...(isObj(d.worktrees) ? d.worktrees : {}) },
  };
}

// ── the list ──

/** Only known fields with plausible values; what a kind does not use is left out. */
function clean(x) {
  if (!isObj(x)) return null;
  const kind = KINDS.includes(x.kind) ? x.kind : null;
  const name = line(x.name).slice(0, 60);
  if (!kind || !name) return null;
  const out = { id: ID.test(String(x.id || '')) ? String(x.id) : slug(name), kind, name };
  if (kind === 'shell' || kind === 'extern') {
    const cmd = String(x.cmd ?? '').trim();
    if (!cmd) return null;
    out.cmd = cmd;
    const args = Array.isArray(x.args) ? x.args.map(a => String(a ?? '')).filter(a => a !== '').slice(0, 40) : [];
    if (args.length) out.args = args;
  }
  // a console tool may name its own window outside Trinity (Git Bash: git-bash.exe), tried before the general ones
  if (kind === 'shell' && isObj(x.outside) && String(x.outside.cmd || '').trim()) {
    const oa = Array.isArray(x.outside.args) ? x.outside.args.map(a => String(a ?? '')).filter(a => a !== '').slice(0, 20) : [];
    out.outside = { cmd: String(x.outside.cmd).trim(), ...(oa.length ? { args: oa } : {}) };
  }
  if (kind === 'web') {
    const url = String(x.url ?? '').trim();
    if (!/^https?:\/\//i.test(url)) return null;
    out.url = url;
  }
  if (kind !== 'web' && kind !== 'board') out.dir = String(x.dir ?? '').trim() || '{project}';
  return out;
}

function readMe() {
  const raw = readJson(meFile());
  return { dev: !!(raw && raw.dev === true), aiRun: !!(raw && raw.aiRun === true), aiKeys: !!(raw && raw.aiKeys === true), aiFree: !!(raw && raw.aiFree === true),
    waitSound: raw && SOUNDS.includes(raw.waitSound) ? raw.waitSound : 'holz', waitNote: !!(raw && raw.waitNote === true),
    talk: talkOf(raw && raw.talk),
    tools: (raw && Array.isArray(raw.tools) ? raw.tools : []).map(clean).filter(Boolean),
    hide: (raw && Array.isArray(raw.hide) ? raw.hide : []).filter(x => ID.test(String(x))), exists: !!raw };
}
function readTeam(root) {
  const raw = readJson(teamFile(root));
  const list = Array.isArray(raw) ? raw : raw && Array.isArray(raw.tools) ? raw.tools : null;
  return { tools: (list || []).map(clean).filter(Boolean), exists: !!list };
}

/** Everything the page needs: the merged list (team, then mine; mine wins on the same id), where each lives, the templates. */
const REMOTE = 'server-workspace';

function read(root) {
  const me = readMe(), team = readTeam(root), tpl = templates(root);
  const hidden = tpl.defaults.filter(t => me.hide.includes(t.id));
  const byId = new Map();
  for (const t of tpl.defaults) if (!me.hide.includes(t.id)) byId.set(t.id, { ...t, scope: 'default' });
  for (const t of team.tools) byId.set(t.id, { ...t, scope: 'team' });
  for (const t of me.tools) byId.set(t.id, { ...t, scope: 'me' });
  const tools = [...byId.values()].map(t => ({ ...t, locked: (t.kind === 'shell' || t.kind === 'board') && !me.dev, ...(t.kind === 'web' ? { href: expand(root, t.url) } : {}) }));
  // Server-Workspaces of the Werkraum (engine/lib/platform-workroom.js): their consoles belong to this tool, shown only while one has a card
  if (Object.values(require('./tools-board').read(root).cards).some(c => c.ws || c.live)) tools.push({ id: REMOTE, name: 'Server-Workspace', kind: 'shell', remote: true, cmd: '', scope: 'default', locked: !me.dev });
  return {
    dev: me.dev, aiRun: me.aiRun, aiKeys: me.aiKeys, aiFree: me.aiFree, waitSound: me.waitSound, waitNote: me.waitNote, talk: me.talk, tools, hidden: hidden.map(t => ({ id: t.id, name: t.name })),
    files: { team: slash(path.relative(root, teamFile(root))), me: meFile() },
    templates: tpl.templates, pty: require('./tools-pty').available(),
  };
}

const find = (root, id) => read(root).tools.find(t => t.id === id) || null;

function save(root, tool, { scope = 'me', was = '', commit = false } = {}) {
  if (!SCOPES.includes(scope)) return { ok: false, error: 'scope' };
  const t = clean(tool);
  if (!t) return { ok: false, error: 'invalid' };
  if (scope === 'me') {
    const me = readMe();
    const raw = readJson(meFile()) || {};
    const list = me.tools.filter(x => x.id !== t.id && x.id !== was);
    const i = me.tools.findIndex(x => x.id === (was || t.id));
    list.splice(i < 0 ? list.length : Math.min(i, list.length), 0, t);
    writeJson(meFile(), { ...raw, dev: me.dev, tools: list });
    return { ok: true, tool: t, scope };
  }
  const f = teamFile(root), team = readTeam(root);
  const list = team.tools.filter(x => x.id !== t.id && x.id !== was);
  const i = team.tools.findIndex(x => x.id === (was || t.id));
  list.splice(i < 0 ? list.length : Math.min(i, list.length), 0, t);
  writeJson(f, list);
  return finish(root, [f], commit, 'tools', { name: t.name }, { tool: t, scope });
}

function remove(root, id, { scope = 'me', commit = false } = {}) {
  // a default is not deleted, only hidden for me
  if (scope === 'default') {
    if (!templates(root).defaults.some(t => t.id === id)) return { ok: false, error: 'missing' };
    const raw = readJson(meFile()) || {}, me = readMe();
    writeJson(meFile(), { ...raw, dev: me.dev, tools: me.tools, hide: [...new Set([...me.hide, id])] });
    return { ok: true };
  }
  if (scope === 'me') {
    const raw = readJson(meFile()) || {}, me = readMe();
    if (!me.tools.some(t => t.id === id)) return { ok: false, error: 'missing' };
    writeJson(meFile(), { ...raw, dev: me.dev, tools: me.tools.filter(t => t.id !== id) });
    return { ok: true };
  }
  if (scope !== 'team') return { ok: false, error: 'scope' };
  const team = readTeam(root), t = team.tools.find(x => x.id === id);
  if (!t) return { ok: false, error: 'missing' };
  const f = teamFile(root);
  writeJson(f, team.tools.filter(x => x.id !== id));
  return finish(root, [f], commit, 'tools.removed', { name: t.name });
}

/** The hidden defaults show again. */
function unhide() {
  const raw = readJson(meFile()) || {};
  delete raw.hide;
  writeJson(meFile(), raw);
  return { ok: true };
}

/** Developer mode: mine alone, never the team's — it decides whether a real console may run here. */
/**
 * The person's own switches beside the developer mode (Einstellungen › Entwicklermodus, › Schlüssel); only the
 * page sets them, never the AI:  aiRun  Trinity may run commands in a console (with Enter), not only type them;
 * aiKeys  Trinity may read the values in .env (Trinity MCP: trinity_keys); aiFree  her small window on the desktop
 * (engine/lib/roam.js, trinity_roam).
 * Konsolen-Board: waitNote  a system message when a console waits and Trinity is not in front; waitSound  the tone
 * then (core/chimes.js: holz, glocke, schale, auf, aus). talk  speaking into the consoles (below).
 */
const SOUNDS = ['holz', 'glocke', 'schale', 'auf', 'aus'];
/**
 * Sprechen in Konsolen (design entwicklung/design/konsolen-sprechen.html): on, the key that starts the recording and
 * sends it (a KeyboardEvent key name: Tab, F2 or one of one's own), and what happens then at a waiting console
 * (send: paste + Enter, insert: paste only).
 */
const TALK_KEY = /^(Tab|F([1-9]|1[0-9]|2[0-4])|Insert|Pause|ScrollLock|ContextMenu|[A-Za-z0-9§^°])$/;
function talkOf(x) {
  const o = x && typeof x === 'object' ? x : {};
  return { on: o.on !== false, key: TALK_KEY.test(String(o.key || '')) ? String(o.key) : 'Tab', send: o.send === 'insert' ? 'insert' : 'send' };
}
function setFlag(flag, on, value) {
  if (flag === 'talk') {
    let v; try { v = typeof value === 'string' ? JSON.parse(value) : value; } catch { return { ok: false, error: 'value' }; }
    if (!v || typeof v !== 'object' || (v.key !== undefined && !TALK_KEY.test(String(v.key))) || (v.send !== undefined && !['send', 'insert'].includes(v.send))) return { ok: false, error: 'value' };
    const talk = talkOf({ ...readMe().talk, ...v });
    writeJson(meFile(), { ...(readJson(meFile()) || {}), talk });
    return { ok: true, talk };
  }
  if (flag === 'waitSound') {
    if (!SOUNDS.includes(value)) return { ok: false, error: 'value' };
    writeJson(meFile(), { ...(readJson(meFile()) || {}), waitSound: value });
    return { ok: true, waitSound: value };
  }
  if (!['aiRun', 'aiKeys', 'aiFree', 'waitNote'].includes(flag)) return { ok: false, error: 'flag' };
  writeJson(meFile(), { ...(readJson(meFile()) || {}), [flag]: !!on });
  return { ok: true, [flag]: !!on };
}

function setDev(on) {
  const raw = readJson(meFile()) || {};
  writeJson(meFile(), { ...raw, dev: !!on, tools: readMe().tools });
  if (!on) require('./tools-pty').killAll();
  return { ok: true, dev: !!on };
}

function finish(root, touched, commit, msgKey, vars, extra = {}) {
  const inside = f => { const r = path.relative(root, f); return !r.startsWith('..') && !path.isAbsolute(r); };
  const files = [...new Set(touched)].filter(inside);
  const message = 'trinity: ' + require('./i18n').commitMsg(root, msgKey, vars);
  const r = commit ? flows.commitChangedFiles(root, files, message, false) : {};
  return { ok: true, written: files.filter(f => fs.existsSync(f)).map(f => slash(path.relative(root, f))), committed: !!r.committed, error: r.error || null, ...extra };
}

// ── running ──

/** {project} and {home} filled in. */
/**
 * Placeholders in a tool's fields: {project}, {home}, {gitdir} — the folder Git for Windows is installed in, found
 * from git on PATH (it may live in Program Files or in the person's AppData; a bare "bash" could be WSL's).
 */
const expand = (root, s) => String(s ?? '').replace(/\{project\}/g, root).replace(/\{home\}/g, os.homedir())
  .replace(/\{gitdir\}/g, () => gitDir() || '{gitdir}');
let gitDirWas;
function gitDir() {
  if (gitDirWas !== undefined) return gitDirWas;
  gitDirWas = '';
  const g = resolveCmd('git');
  // …/Git/cmd/git.exe, …/Git/bin/git.exe, …/Git/mingw64/bin/git.exe: up to the folder that holds bin/bash.exe
  for (let d = g && path.dirname(g.file), i = 0; d && i < 4; d = path.dirname(d), i++) {
    if (fs.existsSync(path.join(d, 'bin', 'bash.exe')) || fs.existsSync(path.join(d, 'bin', 'bash'))) { gitDirWas = slash(d); break; }
  }
  return gitDirWas;
}
const dirOf = (root, t) => path.resolve(expand(root, t.dir || '{project}'));

/**
 * A command as the system can start it: a bare name is looked up on PATH (on Windows with PATHEXT);
 * a .cmd or .bat runs through cmd.exe, which spawn cannot start directly. Null when nothing is found.
 */
function resolveCmd(cmd) {
  const win = process.platform === 'win32';
  // Windows: a bare name only with an extension of its own — npm puts an extensionless sh script next to
  // claude.cmd, and Windows refuses to start that one (error 193)
  const pathext = (process.env.PATHEXT || '.COM;.EXE;.BAT;.CMD').split(';').filter(Boolean).map(e => e.toLowerCase());
  const exts = !win ? [''] : path.extname(cmd) ? ['', ...pathext] : pathext;
  const isFile = f => { try { return fs.statSync(f).isFile(); } catch { return false; } };
  const tryAt = base => { for (const e of exts) if (isFile(base + e)) return base + e; return null; };
  let found = null;
  if (/[\\/]/.test(cmd) || path.isAbsolute(cmd)) found = tryAt(path.resolve(cmd));
  else for (const d of (process.env.PATH || '').split(path.delimiter).filter(Boolean)) { found = tryAt(path.join(d, cmd)); if (found) break; }
  if (!found) return null;
  if (win && /\.(cmd|bat)$/i.test(found)) return { file: process.env.ComSpec || 'cmd.exe', pre: ['/d', '/s', '/c', found], viaCmd: true };
  return { file: found, pre: [] };
}

function startDetached(file, args, cwd) {
  let child;
  try { child = spawn(file, args, { cwd, detached: true, stdio: 'ignore', windowsHide: false }); } catch { return false; }
  child.on('error', () => { /* reported by the caller through resolveCmd already */ });
  child.unref();
  return true;
}

/**
 * Can a page (kind web) show in the dock? The browser keeps a refused frame silent (an empty area), so the
 * server asks first: 'down' = nothing answers there, 'blocked' = the page forbids frames
 * (X-Frame-Options, CSP frame-ancestors), 'ok' = it should show.
 */
async function frame(root, id) {
  const t = find(root, id);
  if (!t || t.kind !== 'web') return { ok: false, error: 'missing' };
  return frameOf(expand(root, t.url));
}
/** The same for any http(s) address (Trinity's stage, engine/lib/stage.js). */
async function frameOf(url) {
  if (!/^https?:\/\//i.test(String(url || ''))) return { ok: false, error: 'url' };
  let r;
  try { r = await fetch(url, { method: 'GET', redirect: 'follow', signal: AbortSignal.timeout(4000) }); }
  catch { return { ok: true, frame: 'down' }; }
  try { r.body && r.body.cancel(); } catch { /* only the headers matter */ }
  const xfo = String(r.headers.get('x-frame-options') || '').toLowerCase();
  const fa = (String(r.headers.get('content-security-policy') || '').match(/frame-ancestors([^;]*)/i) || [, null])[1];
  const blocked = /deny|sameorigin/.test(xfo) || (fa !== null && !/\*/.test(fa));
  return { ok: true, frame: blocked ? 'blocked' : 'ok' };
}

/**
 * "Speichern unter …" in the chat: something from Trinity's answer to a path the person names — inside the
 * project (relative) or anywhere on this PC (absolute; it is their machine). One of:
 *   text   the answer or a code block      file  a path in the project (a picture she showed)
 *   url    http(s), fetched here (at most saveAs.maxBytes)
 *   data   what the page made itself, base64 or a data: URL (a drawing of the Zeichenbrett)
 * An existing file is only replaced with overwrite: true (the page asks first). Returns where it went.
 */
async function saveAs(root, { path: to, text, file, url, data: made, overwrite = false } = {}, { fetchFn = fetch } = {}) {
  const target = String(to || '').trim();
  const inside = (r, f) => { const x = path.relative(r, f); return !x.startsWith('..') && !path.isAbsolute(x); };
  if (!target || /[\0<>|"?*]/.test(target.replace(/^[a-z]:/i, ''))) return { ok: false, error: 'path' };
  // "~/…" is the person's own folder (Downloads, Desktop …)
  const home = target.replace(/^~(?=$|[\\/])/, require('node:os').homedir());
  const abs = path.isAbsolute(home) ? path.resolve(home) : path.resolve(root, home);
  if (fs.existsSync(abs) && fs.statSync(abs).isDirectory()) return { ok: false, error: 'isdir' };
  if (fs.existsSync(abs) && !overwrite) return { ok: false, error: 'exists', path: abs };
  let data;
  if (typeof text === 'string') data = Buffer.from(text, 'utf8');
  else if (typeof made === 'string' && made) {
    const b64 = made.replace(/^data:[^,]*;base64,/, '');
    if (!/^[A-Za-z0-9+/=]+$/.test(b64)) return { ok: false, error: 'empty' };
    data = Buffer.from(b64, 'base64');
  } else if (file) {
    const src = path.resolve(root, String(file));
    if (!inside(root, src) || !fs.existsSync(src) || !fs.statSync(src).isFile()) return { ok: false, error: 'missing' };
    data = fs.readFileSync(src);
  } else if (/^https?:\/\//i.test(String(url || ''))) {
    try {
      const r = await fetchFn(String(url), { redirect: 'follow', signal: AbortSignal.timeout(30000) });
      if (!r.ok) return { ok: false, error: 'http', detail: String(r.status) };
      const buf = Buffer.from(await r.arrayBuffer());
      if (buf.length > saveAs.maxBytes) return { ok: false, error: 'big' };
      data = buf;
    } catch { return { ok: false, error: 'net' }; }
  } else return { ok: false, error: 'empty' };
  if (data.length > saveAs.maxBytes) return { ok: false, error: 'big' };
  try { fs.mkdirSync(path.dirname(abs), { recursive: true }); fs.writeFileSync(abs, data); }
  catch { return { ok: false, error: 'write' }; }
  return { ok: true, path: abs, rel: inside(root, abs) ? path.relative(root, abs).split(path.sep).join('/') : '', size: data.length };
}
saveAs.maxBytes = 200 * 1024 * 1024;

/** A desktop program (kind extern) in a window of its own. */
function launch(root, id) {
  const t = find(root, id);
  if (!t || t.kind !== 'extern') return { ok: false, error: 'missing' };
  const r = resolveCmd(expand(root, t.cmd));
  if (!r) return { ok: false, error: 'notfound', cmd: t.cmd };
  const cwd = dirOf(root, t);
  const ok = startDetached(r.file, [...r.pre, ...(t.args || []).map(a => expand(root, a))], fs.existsSync(cwd) ? cwd : root);
  return ok ? { ok: true } : { ok: false, error: 'start' };
}

/**
 * A shell tool in a console window outside Trinity: the tool's own way first (its "outside", e.g. Git Bash's own
 * window), else setup/tools/templates.json → outside, the first that is installed.
 */
function outside(root, id) {
  const t = find(root, id);
  if (!t || t.kind !== 'shell') return { ok: false, error: 'missing' };
  const me = readMe();
  if (!me.dev) return { ok: false, error: 'dev' };
  const cwd = dirOf(root, t), args = (t.args || []).map(a => expand(root, a));
  const own = t.outside && t.outside.cmd ? [{ cmd: expand(root, t.outside.cmd), args: t.outside.args || [] }] : [];
  for (const o of [...own, ...(templates(root).outside[process.platform] || [])]) {
    const r = o && o.cmd ? resolveCmd(o.cmd) : null;
    if (!r) continue;
    const filled = (o.args || []).flatMap(a => a === '{args}' ? args : [String(a).replace(/\{dir\}/g, cwd).replace(/\{cmd\}/g, expand(root, t.cmd))]);
    if (startDetached(r.file, [...r.pre, ...filled], fs.existsSync(cwd) ? cwd : root)) return { ok: true };
  }
  return { ok: false, error: 'noterminal' };
}

// ── the editor's files: only inside the tool's folder ──

function inDir(root, id, rel, inConsole = '') {
  const t = find(root, id);
  if (!t || t.kind !== 'editor') return { error: 'missing' };
  // inConsole: the Arbeitsstand of a console, for the „2 Versionen“ of Mitarbeiten
  const own = inConsole ? (require('./tools-board').card(root, inConsole) || {}).dir : '';
  if (inConsole && !own) return { error: 'missing' };
  const base = own || dirOf(root, t);
  const p = path.resolve(base, String(rel || '').replace(/^[\\/]+/, ''));
  const r = path.relative(base, p);
  if (r.startsWith('..') || path.isAbsolute(r)) return { error: 'outside' };
  return { base, file: p, rel: slash(r) };
}

function list(root, id, rel = '', inConsole = '') {
  const w = inDir(root, id, rel, inConsole);
  if (w.error) return { ok: false, error: w.error };
  const skip = new Set(templates(root).editor.skip || []);
  let entries;
  try { entries = fs.readdirSync(w.file, { withFileTypes: true }); } catch { return { ok: false, error: 'read' }; }
  const items = entries.filter(e => !skip.has(e.name) && (e.isDirectory() || e.isFile()))
    .map(e => ({ name: e.name, path: (w.rel ? w.rel + '/' : '') + e.name, dir: e.isDirectory() }))
    .sort((a, b) => (b.dir - a.dir) || a.name.localeCompare(b.name));
  return { ok: true, path: w.rel, base: slash(w.base), items };
}

function readFile(root, id, rel, inConsole = '') {
  const w = inDir(root, id, rel, inConsole);
  if (w.error) return { ok: false, error: w.error };
  let st; try { st = fs.statSync(w.file); } catch { return { ok: false, error: 'missing' }; }
  if (!st.isFile()) return { ok: false, error: 'missing' };
  if (st.size > templates(root).editor.maxBytes) return { ok: false, error: 'big' };
  const buf = fs.readFileSync(w.file);
  if (buf.subarray(0, 8000).includes(0)) return { ok: false, error: 'binary' };
  return { ok: true, path: w.rel, text: buf.toString('utf8'), mtime: st.mtimeMs };
}

/**
 * Trinity's installed program (.trinity/trinity-app/): an update replaces it, so the editor does not save into it
 * (2026-11-26, Thomas: the engine must not simply be changeable). Trinity's own repo keeps it in trinity-app/ and is free.
 */
function inProgram(root, file) {
  let app = '';
  try { app = path.resolve(paths(root).appDir); } catch { return false; }
  if (path.basename(path.dirname(app)) !== '.trinity') return false;
  const r = path.relative(app, path.resolve(file));
  return r === '' || (!r.startsWith('..') && !path.isAbsolute(r));
}

/** Saving keeps the file's line endings; a file changed on disk since it was read is not overwritten.
    create: a new file (missing folders are made) — one that is there already is never overwritten. */
function writeFile(root, id, rel, text, { mtime, create = false, inConsole = '' } = {}) {
  const w = inDir(root, id, rel, inConsole);
  if (w.error) return { ok: false, error: w.error };
  if (inProgram(root, w.file)) return { ok: false, error: 'program' };
  if (!w.rel || /[\\/]$/.test(String(rel || ''))) return { ok: false, error: 'name' };
  let st = null; try { st = fs.statSync(w.file); } catch { /* a new file */ }
  if (create && st) return { ok: false, error: 'exists' };
  if (st && mtime && Math.abs(st.mtimeMs - mtime) > 1) return { ok: false, error: 'changed' };
  let out = String(text ?? '');
  if (st) { const old = fs.readFileSync(w.file, 'utf8'); if (/\r\n/.test(old)) out = out.replace(/\r?\n/g, '\r\n'); }
  fs.mkdirSync(path.dirname(w.file), { recursive: true });
  fs.writeFileSync(w.file, out, 'utf8');
  return { ok: true, path: w.rel, mtime: fs.statSync(w.file).mtimeMs };
}

module.exports = { KINDS, SCOPES, meFile, teamFile, setFile, templates, clean, read, find, save, remove, unhide, setDev, expand, dirOf, resolveCmd, frame, frameOf, saveAs, setFlag, launch, outside, list, readFile, writeFile, inProgram };
