'use strict';

const fs   = require('node:fs');
const mkdirp = dir => fs.mkdirSync(dir, { recursive: true });
const os   = require('node:os');
const path = require('node:path');

const { paths, fromHost } = require('./paths');
// the AI systems read their MCP files in the start folder (= root unless Trinity sits in its own folder)
const hostFile = (root, rel) => path.join(paths(root).host, rel);
const flows = require('./flows.js');
const envFile = require('./env-file');
const sources = require('./hook-sources');

/**
 * MCP servers: tools the AI gets on top — a system it can read or operate itself (a browser,
 * Azure DevOps, a database). Built like hooks: one folder per server with an MCP.md, Trinity
 * writes it into every AI system that is switched on (the same switches as Einstellungen ›
 * Hooks › Quellen), keys only ever live in the .env.
 *
 *   <brain>/mcp/<id>/MCP.md       (the folder is changeable: config.json → mcp.dir)
 *   <brain>/mcp/<id>/tools.json   what the server reported at „Testen“ (its tools, resources, prompts)
 *   ---
 *   name: "Azure DevOps"
 *   description: "Work Items, Pull Requests und Pipelines lesen."
 *   kind: "program"                       program (a command) | http (an address)
 *   command: "npx -y @azure-devops/mcp ${AZURE_DEVOPS_ORG}"
 *   url: "https://…"                      for http
 *   headers: {"Authorization": "Bearer ${TOKEN}"}   for http
 *   env: {"AZURE_DEVOPS_ORG": "what it is"}         names only; values come from the .env
 *   tools: {"allow": ["wit_get_work_item", …]}      released tools; without: only the read-only ones
 *   for: "team"                           team (project files, committed) | me (this person's files)
 *   ---
 *   When the AI should use it (text for the AI).
 *
 * What goes into the AI systems' files is never the server's own command but Trinity's runner,
 * `node trinity.js mcp run <id>` (engine/mcp.js): it takes the keys from the .env when starting,
 * passes them to the server, and lets only released tools through — in every AI system alike.
 * A server at an address runs through the mcp-remote bridge the same way.
 *
 * Targets and their files (changeable: config.json → mcp.paths.<target> = { path, local }):
 *   claude   .mcp.json › mcpServers            me: ~/.claude.json › projects.<project>.mcpServers
 *   copilot  .vscode/mcp.json › servers        me: VS Code's user mcp.json › servers
 *   cursor   .cursor/mcp.json › mcpServers     me: ~/.cursor/mcp.json › mcpServers
 * A server that lives somewhere else (a team folder, another repository) is referenced, not copied:
 * config.json → mcp.refs: ["../team-mcp/sonar.md", "../team-mcp", …] — a file of any name (its name
 * is the id), a folder with an MCP.md, or a folder of such files. Editing one changes that file; what
 * „Testen“ found is kept in .cache/mcp/<id>/tools.json, not next to it.
 *
 * Servers that come with Trinity (setup/mcp-builtin/<id>/MCP.md — Trinity's own one) are there in every
 * project and on, like Trinity's hooks: off goes through mcp.off, editing one makes the project's own copy
 * (same id, the own one wins), what „Testen“ found goes to .cache/mcp/<id>/. Removing one is not possible.
 *
 * Agents and skills pick servers, or single tools of them: `mcp:<id>` / `mcp:<id>/<tool>` in an agent's
 * tools, skills.json → skills.<id>.mcp: ["<id>", "<id>/<tool>"]. Picks only narrow what is released.
 *
 * Entries Trinity wrote are remembered (config.json → mcp.written, ~/.trinity/mcp-written.json for
 * the personal files), so a removed server goes again — servers the project has itself stay.
 */

const ID = /^[a-z0-9][a-z0-9-]{0,63}$/;
const FILE = 'MCP.md';
const TOOLS = 'tools.json';
const ENV = /^[A-Za-z_][A-Za-z0-9_]*$/;

const slash = s => s.split(path.sep).join('/');
const line = s => String(s ?? '').replace(/\s+/g, ' ').trim();
const readJson = f => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return null; } };
const writeJson = (f, v) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, JSON.stringify(v, null, 2) + '\n', 'utf8'); };
const isObj = v => v && typeof v === 'object' && !Array.isArray(v);
const rel = (root, f) => slash(path.relative(root, f));
const home = () => process.env.TRINITY_HOME || path.join(os.homedir(), '.trinity');
/** The person's home for the AI systems' own files (tests point it elsewhere). */
const userHome = () => process.env.TRINITY_USER_HOME || os.homedir();

// ── config ──

const cfgOf = root => (readJson(paths(root).projectConfigFile) || {}).mcp || {};
function writeCfg(root, mutate) {
  const file = paths(root).projectConfigFile;
  const cfg = readJson(file) || {};
  const m = { ...(cfg.mcp || {}) };
  mutate(m);
  for (const k of Object.keys(m)) if ((Array.isArray(m[k]) && !m[k].length) || (isObj(m[k]) && !Object.keys(m[k]).length) || m[k] === undefined) delete m[k];
  if (Object.keys(m).length) cfg.mcp = m; else delete cfg.mcp;
  writeJson(file, cfg);
  return file;
}

/** Where the servers live: config.json → mcp.dir (relative to the project), else <brain>/mcp. */
function dir(root) {
  const d = cfgOf(root).dir;
  return typeof d === 'string' && d && !path.isAbsolute(d) && !d.split(/[\\/]/).includes('..') ? path.join(root, d) : path.join(paths(root).brainDir, 'mcp');
}
const templatesDir = root => path.join(paths(root).setupDir, 'mcp');
const builtInDir = root => path.join(paths(root).setupDir, 'mcp-builtin');

// ── the file ──

function strMap(o, valueMax = 300) {
  const out = {};
  if (isObj(o)) for (const [k, v] of Object.entries(o)) if (ENV.test(k) || /^[A-Za-z][A-Za-z0-9-]{0,60}$/.test(k)) out[k] = line(v).slice(0, valueMax);
  return out;
}

function clean(input) {
  const kind = input?.kind === 'http' ? 'http' : 'program';
  const env = {};
  if (isObj(input?.env)) for (const [k, v] of Object.entries(input.env)) if (ENV.test(k)) env[k] = line(v).slice(0, 200);
  const allow = isObj(input?.tools) && Array.isArray(input.tools.allow) ? [...new Set(input.tools.allow.map(line).filter(t => /^[\w.:/-]{1,128}$/.test(t)))] : null;
  return {
    name: line(input?.name).slice(0, 80),
    description: line(input?.description).slice(0, 300),
    kind,
    command: kind === 'program' ? String(input?.command ?? '').replace(/[\r\n]+/g, ' ').trim().slice(0, 1000) : '',
    url: kind === 'http' ? line(input?.url).slice(0, 500) : '',
    headers: kind === 'http' ? strMap(input?.headers, 500) : {},
    env,
    ...(allow ? { tools: { allow } } : {}),
    for: input?.for === 'me' ? 'me' : 'team',
    notes: String(input?.notes ?? '').replace(/\r\n/g, '\n').trim(),
  };
}

function parse(src) {
  const text = String(src || '').replace(/^﻿/, '').replace(/\r\n/g, '\n');
  const m = /^---\n([\s\S]*?)\n---\n?/.exec(text);
  const head = {};
  if (m) for (const l of m[1].split('\n')) {
    const kv = /^([\w-]+):\s*(.*)$/.exec(l);
    if (kv) { try { head[kv[1]] = JSON.parse(kv[2]); } catch { head[kv[1]] = kv[2]; } }
  }
  return clean({ ...head, notes: m ? text.slice(m[0].length) : text });
}

function render(s) {
  const x = clean(s);
  const keys = ['name', 'description', 'kind', ...(x.kind === 'http' ? ['url', 'headers'] : ['command']), 'env', ...(x.tools ? ['tools'] : []), 'for'];
  return ['---', ...keys.map(k => `${k}: ${JSON.stringify(x[k])}`), '---', ''].join('\n') + (x.notes ? '\n' + x.notes + '\n' : '');
}

/** The variables a server needs: its env names plus every ${NAME} in command, url and headers. */
function needs(s) {
  const found = new Set(Object.keys(s.env || {}));
  for (const t of [s.command, s.url, ...Object.values(s.headers || {})]) for (const m of String(t || '').matchAll(/\$\{([A-Za-z_][A-Za-z0-9_]*)\}/g)) found.add(m[1]);
  return [...found];
}

// ── the list ──

function read(root, d, origin) {
  let entries = [];
  try { entries = fs.readdirSync(d, { withFileTypes: true }); } catch { return []; }
  return entries.filter(e => e.isDirectory() && ID.test(e.name) && fs.existsSync(path.join(d, e.name, FILE)))
    .map(e => ({ id: e.name, ...(origin === 'trinity' ? require('./builtins').shipped('mcp', { id: e.name, ...parse(fs.readFileSync(path.join(d, e.name, FILE), 'utf8')) }, root) : parse(fs.readFileSync(path.join(d, e.name, FILE), 'utf8'))), origin, dir: path.join(d, e.name), abs: path.join(d, e.name, FILE), file: rel(root, path.join(d, e.name, FILE)) }));
}

// ── referenced servers: an MCP.md somewhere else ──

const refsOf = root => (cfgOf(root).refs || []).filter(r => typeof r === 'string' && r.trim());
function readRefFile(root, ref, file) {
  const back = path.relative(root, file);
  const inside = !back.startsWith('..') && !path.isAbsolute(back);
  const base = path.basename(file) === FILE ? path.basename(path.dirname(file)) : path.basename(file).replace(/\.[^.]+$/, '');
  const id = flows.toTaskSlug(base).slice(0, 60) || 'server';
  return { id, ...parse(fs.readFileSync(file, 'utf8')), origin: 'ref', ref: slash(ref), inside,
    dir: path.join(root, '.cache', 'mcp', id), abs: file, file: inside ? slash(back) : slash(file) };
}
/** The servers a reference stands for: a file, a folder with an MCP.md, or a folder of server files. */
function readRefs(root, ref) {
  const abs = path.resolve(root, ref);
  let st = null;
  try { st = fs.statSync(abs); } catch { return []; }
  if (st.isFile()) return [readRefFile(root, ref, abs)];
  if (fs.existsSync(path.join(abs, FILE))) return [readRefFile(root, ref, path.join(abs, FILE))];
  let names = [];
  try { names = fs.readdirSync(abs, { withFileTypes: true }); } catch { return []; }
  const out = [];
  for (const e of names) {
    if (e.isDirectory() && fs.existsSync(path.join(abs, e.name, FILE))) out.push(readRefFile(root, ref, path.join(abs, e.name, FILE)));
    else if (e.isFile() && /\.md$/i.test(e.name)) out.push(readRefFile(root, ref, path.join(abs, e.name)));
  }
  return out.filter(s => s.name && (s.command || s.url));
}
/** Every server: own ones first, then referenced ones, then Trinity's (the same id: the first one wins). */
function all(root) {
  const own = read(root, dir(root), 'own');
  for (const ref of refsOf(root)) for (const s of readRefs(root, ref)) if (!own.some(o => o.id === s.id)) own.push(s);
  for (const s of read(root, builtInDir(root), 'trinity')) if (!own.some(o => o.id === s.id)) own.push({ ...s, dir: path.join(root, '.cache', 'mcp', s.id) });
  return own;
}

/** What „Testen“ found last time: { at, ms, server, tools, resources, prompts } or null. */
function cached(s) { return s.dir ? readJson(path.join(s.dir, TOOLS)) : null; }
/** Where „Testen“ keeps it: next to an own MCP.md; for a referenced one in .cache/mcp/<id>/. */
function toolsFile(s) { fs.mkdirSync(s.dir, { recursive: true }); return path.join(s.dir, TOOLS); }

const kindOf = t => (t?.annotations?.readOnlyHint === true ? 'read' : t?.annotations?.destructiveHint === true ? 'delete' : 'write');
/** For pickers (agents, skills): every server with its released tools and whether a key is missing here. */
function options(root) {
  return list(root).map(s => {
    const raw = find(root, s.id), c = cached(raw);
    return { id: s.id, name: s.name, description: s.description, on: s.on, origin: s.origin, missing: s.keys.filter(k => !k.set).map(k => k.name),
      tools: c ? (c.tools || []).filter(t => allowed(raw, t)).map(t => ({ name: t.name, kind: kindOf(t), description: String(t.description || '').split('\n')[0].slice(0, 160) })) : null };
  });
}
/** "playwright/browser_snapshot" → { server, tool }; a whole server has no tool. */
function splitPick(p) { const [server, ...rest] = String(p || '').split('/'); return { server, tool: rest.join('/') }; }

/** Is a tool released? A list in the file decides; without one, only tools that say they only read. */
function allowed(s, tool) {
  if (s.tools && Array.isArray(s.tools.allow)) {
    return s.tools.allow.includes(String(tool.name || tool));
  }
  return !!(tool && tool.annotations && tool.annotations.readOnlyHint === true);
}

/** Agents and skills that picked a server or tools of it (mcp:<id>[/<tool>] at an agent, skills.json at a skill). */
function usedBy(root, id) {
  const out = [];
  const hit = x => { const v = String(x).trim().replace(/^["']|["']$/g, ''); return v === 'mcp:' + id || v.startsWith('mcp:' + id + '/'); };
  try {
    const wf = require('./workflows');
    for (const a of wf.agents(root)) {
      const m = /^tools:\s*\[?([^\]\n]*)\]?\s*$/m.exec(fs.readFileSync(path.join(root, a.file), 'utf8'));
      if (m && m[1].split(',').some(hit)) out.push({ kind: 'agent', name: a.name });
    }
  } catch { /* no agents */ }
  try {
    for (const [sid, v] of Object.entries(require('./skills').readConfig(root).skills || {})) {
      if (Array.isArray(v.mcp) && v.mcp.some(p => splitPick(p).server === id)) out.push({ kind: 'skill', name: sid });
    }
  } catch { /* no skills */ }
  try { out.push(...require('./references').extra(root, 'mcp', id)); } catch { /* none */ }
  return out;
}

function list(root) {
  const off = cfgOf(root).off || [];
  const env = envFile.fields(root).fields;
  return all(root).map(s => {
    const c = cached(s), keys = needs(s);
    return {
      ...strip(s), on: !off.includes(s.id),
      keys: keys.map(k => ({ name: k, hint: s.env[k] || '', set: !!(env.find(f => f.name === k) || {}).set })),
      tested: c ? { at: c.at, ms: c.ms, tools: (c.tools || []).length, allowed: (c.tools || []).filter(t => allowed(s, t)).length } : null,
      usedBy: usedBy(root, s.id),
    };
  }).sort((a, b) => a.name.localeCompare(b.name));
}
const strip = s => { const { dir: _d, abs: _a, ...rest } = s; return rest; };
function find(root, id) { return all(root).find(s => s.id === id) || null; }

function one(root, id) {
  const s = list(root).find(x => x.id === id);
  if (!s) return { ok: false, error: 'missing' };
  const raw = find(root, id), c = cached(raw);
  return { ok: true, ...s, text: render(raw), report: c ? { ...c, tools: (c.tools || []).map(t => ({ ...t, allowed: allowed(raw, t) })) } : null };
}

/** The templates Trinity ships (setup/mcp/): offered under „Aus Vorlage“. */
function templates(root) { return read(root, templatesDir(root), 'template').map(s => ({ ...strip(s), keys: needs(s) })); }

// ── targets: where each AI system reads its servers ──

function vsCodeUser() {
  if (process.env.TRINITY_USER_HOME) return path.join(userHome(), '.vscode-user', 'mcp.json');
  if (process.platform === 'win32') return path.join(process.env.APPDATA || path.join(userHome(), 'AppData', 'Roaming'), 'Code', 'User', 'mcp.json');
  if (process.platform === 'darwin') return path.join(userHome(), 'Library', 'Application Support', 'Code', 'User', 'mcp.json');
  return path.join(userHome(), '.config', 'Code', 'User', 'mcp.json');
}
const TARGETS = {
  claude: { name: 'Claude Code', path: '.mcp.json', key: ['mcpServers'], local: () => path.join(userHome(), '.claude.json'), localKey: root => ['projects', slash(path.resolve(root)), 'mcpServers'] },
  copilot: { name: 'Copilot (VS Code)', path: '.vscode/mcp.json', key: ['servers'], local: vsCodeUser, localKey: () => ['servers'], vscode: true },
  cursor: { name: 'Cursor', path: '.cursor/mcp.json', key: ['mcpServers'], local: () => path.join(userHome(), '.cursor', 'mcp.json'), localKey: () => ['mcpServers'] },
};

/** Each target with on (the hook source switch), its files and whether one of them was moved. */
function targets(root) {
  const moved = cfgOf(root).paths || {};
  return Object.entries(TARGETS).map(([id, t]) => {
    const m = moved[id] || {};
    return { id, name: t.name, on: sources.isOn(root, id), path: m.path || t.path, local: m.local || t.local(), defaultPath: t.path, defaultLocal: t.local(), moved: !!(m.path || m.local) };
  });
}

const okRel = p => !!p && !path.isAbsolute(p) && !/^[a-z]:/i.test(p) && !p.split(/[\\/]/).includes('..');
/** Change a target's file: path (in the project) and/or local (a personal file, absolute). */
function setTargetPath(root, id, to, { commit = false } = {}) {
  if (!TARGETS[id]) return { ok: false, error: 'missing' };
  const before = targets(root).find(t => t.id === id);
  const want = {};
  if (to?.path !== undefined) { const p = line(to.path).replace(/\\/g, '/'); if (!okRel(p)) return { ok: false, error: 'target' }; want.path = p; }
  if (to?.local !== undefined) { const p = line(to.local); if (!path.isAbsolute(p) || !/\.json$/i.test(p)) return { ok: false, error: 'local' }; want.local = p; }
  // take Trinity's entries out of the old files first
  const old = apply(root, { only: id, empty: true });
  const file = writeCfg(root, m => {
    const next = { ...((m.paths || {})[id] || {}), ...want };
    if (next.path === TARGETS[id].path) delete next.path;
    if (next.local === TARGETS[id].local()) delete next.local;
    m.paths = { ...(m.paths || {}) };
    if (Object.keys(next).length) m.paths[id] = next; else delete m.paths[id];
  });
  return finish(root, [file, ...old.touched], commit, 'trinity: ' + require('./i18n').commitMsg(root, 'mcp.target', { name: TARGETS[id].name, path: want.path || before.path }));
}

/** The entry an AI system gets for a server: Trinity's runner, never the server's own command. */
function entry(root, t, id, personal) {
  const back = fromHost(root);
  const args = personal ? [path.join(path.resolve(root), 'trinity.js'), 'mcp', 'run', id, '--root', path.resolve(root)] : [back ? `${back}/trinity.js` : 'trinity.js', 'mcp', 'run', id];
  const e = { command: 'node', args };
  return TARGETS[t].vscode ? { type: 'stdio', ...e, ...(personal ? {} : { cwd: '${workspaceFolder}' }) } : e;
}

const getAt = (o, keys) => keys.reduce((x, k) => (isObj(x) ? x[k] : undefined), o);
function setAt(o, keys, v) {
  const out = isObj(o) ? { ...o } : {};
  if (keys.length === 1) { if (v === undefined) delete out[keys[0]]; else out[keys[0]] = v; return out; }
  out[keys[0]] = setAt(out[keys[0]], keys.slice(1), v);
  return out;
}

/** Put Trinity's servers into one file: the old ones Trinity wrote go, the project's stay. */
function writeServers(file, keys, mine, was) {
  const exists = fs.existsSync(file);
  const cur = exists ? readJson(file) : {};
  if (cur === null) return { changed: false, error: 'json' };
  const before = getAt(cur, keys) || {}, servers = { ...before };
  for (const n of was) if (!(n in mine)) delete servers[n];
  Object.assign(servers, mine);
  // nothing of Trinity's changed: leave the file exactly as it is (a personal file may hold much more)
  if (JSON.stringify(servers) === JSON.stringify(before)) return { changed: false };
  let next = setAt(cur, keys, Object.keys(servers).length ? servers : undefined);
  // a level on the way that held nothing but Trinity's path and is empty now goes again
  // (e.g. projects.<this project> in ~/.claude.json); the file's top-level keys always stay
  for (let i = keys.length - 2; i >= 1; i--) {
    const at = keys.slice(0, i + 1), v = getAt(next, at), was = getAt(cur, at);
    const onlyOurs = was === undefined || (isObj(was) && Object.keys(was).every(k => k === keys[i + 1]));
    if (onlyOurs && isObj(v) && !Object.keys(v).length) next = setAt(next, at, undefined);
  }
  const text = JSON.stringify(next, null, 2) + '\n';
  if (exists && fs.readFileSync(file, 'utf8') === text) return { changed: false };
  mkdirp(path.dirname(file));
  fs.writeFileSync(file, text, 'utf-8');
  return { changed: true };
}

const meLedgerFile = () => path.join(home(), 'mcp-written.json');

/**
 * Write every server that is on into the files of every target that is on; take out what Trinity
 * wrote before and is gone now. { only: target } limits it, { empty: true } only takes out.
 * → { touched, local, warnings }
 */
function apply(root, { only = null, empty = false } = {}) {
  const touched = [], local = [], warnings = [];
  if (!empty && !require('./core').ready(root)) return { touched, local, warnings };   // trinity-core: not before the setup run
  const servers = empty ? [] : list(root).filter(s => s.on);
  const cfg = cfgOf(root), teamWas = cfg.written || {};
  const meAll = readJson(meLedgerFile()) || {}, meKey = slash(path.resolve(root)), meWas = meAll[meKey] || {};
  const teamNow = { ...teamWas }, meNow = { ...meWas };
  for (const t of targets(root)) {
    if (only && t.id !== only) continue;
    const on = t.on && !empty;
    const team = {}, me = {};
    if (on) for (const s of servers) (s.for === 'me' ? me : team)[s.id] = entry(root, t.id, s.id, s.for === 'me');
    const a = writeServers(hostFile(root, t.path), TARGETS[t.id].key, team, teamWas[t.id] || []);
    if (a.error) warnings.push(`json:${t.path}`); else if (a.changed) touched.push(hostFile(root, t.path));
    const b = writeServers(t.local, TARGETS[t.id].localKey(paths(root).host), me, meWas[t.id] || []);
    if (b.error) warnings.push(`json:${t.local}`); else if (b.changed) { local.push(t.local); }
    teamNow[t.id] = Object.keys(team); meNow[t.id] = Object.keys(me);
  }
  if (JSON.stringify(teamNow) !== JSON.stringify(teamWas)) touched.push(writeCfg(root, m => { m.written = Object.fromEntries(Object.entries(teamNow).filter(([, v]) => v.length)); }));
  if (JSON.stringify(meNow) !== JSON.stringify(meWas)) { meAll[meKey] = meNow; writeJson(meLedgerFile(), meAll); }
  return { touched, local, warnings };
}

/** Servers in the targets' files that Trinity did not write (the project's own): for „Übernehmen“. */
function found(root) {
  const cfg = cfgOf(root), foreign = [];
  const mine = new Set(list(root).map(s => s.id));
  for (const t of targets(root)) {
    const cur = readJson(hostFile(root, t.path));
    for (const [name, e] of Object.entries(getAt(cur, TARGETS[t.id].key) || {})) {
      if (mine.has(name) || (cfg.written?.[t.id] || []).includes(name) || foreign.some(o => o.name === name)) continue;
      foreign.push({ name, target: t.id, file: t.path, command: [e.command, ...(e.args || [])].filter(Boolean).join(' '), url: e.url || '', env: Object.keys(e.env || {}) });
    }
  }
  return foreign;
}

// ── save, remove, on / off ──

function check(s) {
  if (!s.name) return 'name';
  if (s.kind === 'program' && !s.command) return 'command';
  if (s.kind === 'http' && !/^https?:\/\//.test(s.url)) return 'url';
  return '';
}

/** The id a server gets: the one it has, else from its name. */
const idFor = (s, was) => was || flows.toTaskSlug(s.name).slice(0, 60) || 'server';

/** Can this (cleaned) server be saved? '' or why not (mcp.err.<reason>). save() asks the same. */
function validate(root, s, was = null) {
  const bad = check(s);
  if (bad) return bad;
  const id = idFor(s, was);
  if (!ID.test(id)) return 'name';
  if (!was && fs.existsSync(path.join(dir(root), id))) return 'exists';
  if (was && !find(root, was)) return 'missing';
  return '';
}

/** Save a server; the keys it needs are named in .env.example (with their hint) for the team. */
function save(root, input, { commit = false, was = null } = {}) {
  const s = clean(input);
  const bad = validate(root, s, was);
  if (bad) return { ok: false, error: bad };
  const id = idFor(s, was);
  const before = was ? find(root, was) : null;
  // a referenced server changes in its own file
  const file = before && before.origin === 'ref' ? before.abs : path.join(dir(root), id, FILE);
  mkdirp(path.dirname(file));
  fs.writeFileSync(file, render(s), 'utf8');
  const touched = [file];
  for (const k of needs(s)) if (envFile.ensureExample(root, k, s.env[k] ? `${s.name} (MCP): ${s.env[k]}` : `${s.name} (MCP)`)) touched.push(envFile.files(root).example);
  return finish(root, [...new Set(touched)], commit, 'trinity: ' + require('./i18n').commitMsg(root, 'mcp', { name: s.name }), { server: one(root, id) });
}

function remove(root, id, { commit = false } = {}) {
  const s = find(root, id);
  if (!s) return { ok: false, error: 'missing' };
  if (s.origin === 'trinity') return { ok: false, error: 'builtIn' };   // switch it off instead
  if (s.origin === 'ref') return removeRef(root, id, { commit });
  fs.rmSync(s.dir, { recursive: true, force: true });
  const file = writeCfg(root, m => { m.off = (m.off || []).filter(x => x !== id); });
  let unlinked = [];
  try { unlinked = require('./references').unlink(root, 'mcp', id); } catch { /* the deletion stands */ }
  return finish(root, [s.dir, file, ...unlinked], commit, 'trinity: ' + require('./i18n').commitMsg(root, 'mcp.removed', { name: s.name }));
}

function setOn(root, id, on, { commit = false } = {}) {
  const s = find(root, id);
  if (!s) return { ok: false, error: 'missing' };
  const file = writeCfg(root, m => { m.off = (m.off || []).filter(x => x !== id); if (!on) m.off.push(id); });
  return finish(root, [file], commit, 'trinity: ' + require('./i18n').commitMsg(root, on ? 'mcp.on' : 'mcp.off', { name: s.name }));
}

/** Release tools: the list replaces what the file had. */
function setTools(root, id, allow, { commit = false } = {}) {
  const s = find(root, id);
  if (!s) return { ok: false, error: 'missing' };
  // one of Trinity's gets the project's own copy, so the program's folder stays as it came
  const file = s.origin === 'trinity' ? path.join(dir(root), id, FILE) : s.abs;
  mkdirp(path.dirname(file));
  fs.writeFileSync(file, render({ ...s, tools: { allow: Array.isArray(allow) ? allow : [] } }), 'utf8');
  return finish(root, [file], commit, 'trinity: ' + require('./i18n').commitMsg(root, 'mcp.tools', { name: s.name }), { server: one(root, id) });
}

/** Take a server the project already had in a target file: it becomes an MCP.md, the entry Trinity's. */
function adopt(root, name, { commit = false } = {}) {
  const f = found(root).find(x => x.name === name);
  if (!f) return { ok: false, error: 'missing' };
  const t = targets(root).find(x => x.id === f.target);
  const e = getAt(readJson(hostFile(root, t.path)), TARGETS[t.id].key)[name];
  const env = {};
  for (const k of Object.keys(e.env || {})) if (ENV.test(k)) env[k] = '';
  const quote = a => (/[\s"]/.test(a) ? `"${String(a).replace(/"/g, '\\"')}"` : a);
  const input = e.url ? { name, kind: 'http', url: e.url, headers: e.headers || {}, env } : { name, kind: 'program', command: [e.command, ...(e.args || [])].map(quote).join(' '), env };
  const id = flows.toTaskSlug(name).slice(0, 60);
  if (!ID.test(id) || fs.existsSync(path.join(dir(root), id))) return { ok: false, error: 'exists' };
  // the old entry has the project's name; Trinity's has the id — remove the old one so it is not there twice
  const file = hostFile(root, t.path), cur = readJson(file), servers = { ...getAt(cur, TARGETS[t.id].key) };
  delete servers[name];
  fs.writeFileSync(file, JSON.stringify(setAt(cur, TARGETS[t.id].key, servers), null, 2) + '\n', 'utf8');
  return save(root, input, { commit });
}

/** Reference an MCP.md elsewhere (a file, a folder with MCP.md, a folder of them); nothing is copied. */
function addRef(root, ref, { commit = false } = {}) {
  const r = String(ref || '').trim().replace(/\\/g, '/');
  if (!r) return { ok: false, error: 'target' };
  const found = readRefs(root, r);
  if (!found.length) return { ok: false, error: 'refMissing' };
  if (refsOf(root).includes(r)) return { ok: false, error: 'exists' };
  const file = writeCfg(root, m => { m.refs = [...(m.refs || []), r]; });
  return finish(root, [file], commit, 'trinity: ' + require('./i18n').commitMsg(root, 'mcp.refs', { list: r }), { referenced: found.map(s => s.name) });
}
/** Forget a reference (the file stays where it is). */
function removeRef(root, id, { commit = false } = {}) {
  const s = find(root, id);
  if (!s || s.origin !== 'ref') return { ok: false, error: 'missing' };
  const file = writeCfg(root, m => { m.refs = (m.refs || []).filter(x => x !== s.ref); m.off = (m.off || []).filter(x => x !== id); });
  return finish(root, [file], commit, 'trinity: ' + require('./i18n').commitMsg(root, 'mcp.unref', { name: s.name }));
}

/** Move the folder of the servers (relative to the project); the servers move along. */
function setDir(root, to, { commit = false } = {}) {
  const want = line(to).replace(/\\/g, '/').replace(/\/+$/, '');
  if (!okRel(want)) return { ok: false, error: 'target' };
  const from = dir(root), dest = path.join(root, want);
  if (path.resolve(from) === path.resolve(dest)) return { ok: true, dir: want };
  if (fs.existsSync(dest) && fs.readdirSync(dest).length) return { ok: false, error: 'exists' };
  if (fs.existsSync(from)) { fs.mkdirSync(path.dirname(dest), { recursive: true }); fs.renameSync(from, dest); }
  const def = slash(path.relative(root, path.join(paths(root).brainDir, 'mcp')));
  const file = writeCfg(root, m => { if (want === def) delete m.dir; else m.dir = want; });
  return finish(root, [from, dest, file], commit, 'trinity: ' + require('./i18n').commitMsg(root, 'mcp.dir', { dir: want }), { dir: want });
}

// ── the live box ──

/** For the editor: MCP.md as saving would write it, and the entry each target gets. */
function preview(root, input, was = null) {
  const s = clean(input), id = was || flows.toTaskSlug(s.name).slice(0, 60) || 'server';
  const out = [];
  for (const t of targets(root).filter(x => x.on)) {
    const personal = s.for === 'me';
    out.push({ target: t.name, file: personal ? t.local : t.path, text: JSON.stringify({ [id]: entry(root, t.id, id, personal) }, null, 2) });
  }
  return { text: render(s), targets: out, keys: needs(s) };
}

/** After every change: write the servers where they belong, commit what changed (never push). */
function finish(root, touched, commit, message, extra = {}) {
  const a = apply(root);
  const inside = f => { const r = path.relative(root, f); return !r.startsWith('..') && !path.isAbsolute(r); };
  const files = [...new Set([...touched, ...a.touched])].filter(inside);
  const r = flows.saved(root, commit, files, message, false);
  return { ok: true, written: files.map(f => rel(root, f)), local: a.local, warnings: a.warnings, committed: !!r.committed, error: r.error || null, ...extra };
}

module.exports = { options, splitPick, kindOf, toolsFile, addRef, removeRef, refsOf, all, list, one, find, templates, validate, idFor, needs, save, remove, setOn, setTools, adopt, setDir, setTargetPath, targets, found, apply, preview, parse, render, clean, needs, allowed, cached, dir, TARGETS, FILE, TOOLS, ID };
