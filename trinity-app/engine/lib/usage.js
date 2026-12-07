'use strict';

const fs   = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const laeufe = require('./runs');
const verlauf = require('./history');
const { paths } = require('./paths.js');

/**
 * Nutzung: what the AI really used in the project — counted over the run summaries in git (lib/runs.js), so
 * the whole team's runs count, plus what only this machine's raw lines know (lib/history.js, .cache/history/).
 * One agent run that used something counts once, however often it opened the file.
 * Design: entwicklung/design/nutzung.html, plan trinity-suite-statistik.html (trinity-core, step 1).
 *
 *   count(root, { days: 30 }) → { days, runs, items: { "skill:trinity-work-session": 3, … },
 *                                 top: [{ key, art, id, n }], never: ["skill:trinity-refresh", …], silence }
 *       the card „Nutzung“ in the Übersicht and the badges in Brain
 *   report(root, { days: 30 }) → everything the page „Nutzung“ shows:
 *       arts      { skill: [{ key, id, n, sessions, last, by, kis, results, calls, runs: [...] }], hook, agent, mcp, … }
 *                 (n = agent runs that used it; never-used items of the library follow with n 0)
 *       sessions  this machine: how many, minutes, per AI, sub-agents, MCP tools per server
 *       commands  the shell commands the AI ran most, by program and sub-command; `candidate` = often and in
 *                 several sessions — maybe a skill or a hook; `in` = a skill that already names it
 *       files     most read and most written files; docs (Baseline › Wissen) with how often the AI read them
 *       coverage  commits in the time and how many of them fall into a recorded run
 *       silence   no run recorded for 3 days although there are commits since (null when all is well)
 *
 * Only real items count: skills, rule sets, conventions and modules must be in the library; names like
 * REGISTRY, _new-skill-template or $s (a shell variable) are not items. project config.json → nutzung.ignore
 * (programs left out of the command list) replaces the default list of readers (ls, cat, grep …).
 */

const DAY = 86400000;
const SILENT_DAYS = 3;
const LIB_ARTS = ['skill', 'rule', 'convention', 'module'];
const ARTS = ['skill', 'hook', 'agent', 'mcp', 'rule', 'convention', 'module', 'workflow', 'doc'];
const IGNORE = ['cd', 'ls', 'dir', 'cat', 'type', 'head', 'tail', 'less', 'more', 'grep', 'rg', 'sed', 'awk', 'cut', 'tr', 'find', 'echo', 'printf', 'pwd',
  'wc', 'sort', 'uniq', 'xargs', 'which', 'where', 'sleep', 'true', 'test', 'get-content', 'select-string', 'get-childitem', 'test-path',
  'set-location', 'start-sleep', 'write-output', 'write-host', 'select-object', 'measure-object', 'get-item', 'out-null'];
const WITH_SUB = ['git', 'npm', 'pnpm', 'yarn', 'npx', 'docker', 'gh', 'cargo', 'go', 'dotnet', 'kubectl', 'pip', 'az', 'claude', 'copilot'];
const RUNNERS = ['node', 'python', 'python3', 'py', 'bash', 'sh', 'pwsh', 'powershell', 'deno', 'bun'];
const KEYWORDS = ['for', 'if', 'while', 'until', 'case', 'function', 'do', 'then', 'export', 'set', 'source', 'exit', 'return'];
const VALUE_FLAGS = ['-C', '-c', '--git-dir', '--work-tree', '--prefix', '--cwd', '-w'];
const OUTSIDE = /^(?:[A-Za-z]:\/|\/|\.\.\/)/;
const NAME = /^[A-Za-z0-9@][A-Za-z0-9._@:/ -]*$/;
const readJson = f => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return null; } };
const slash = p => String(p || '').replace(/\\/g, '/');
const runGit = (root, args) => { try { return execFileSync('git', args, { cwd: root, stdio: ['ignore', 'pipe', 'ignore'], timeout: 20000, maxBuffer: 16 * 1024 * 1024 }).toString(); } catch { return ''; } };
// git log reads only the history: the same answer until the next commit (lib/git-head.js)
const tryGit = (root, args) => (args[0] === 'log' ? require('./git-head').sameCommit(root, 'nutzung:' + args.join('\0'), () => runGit(root, args)) : runGit(root, args));

/** What the library has, as keys. */
function library(root) {
  const keys = [];
  const add = (art, list, id = x => x.id) => { try { for (const x of list()) keys.push(art + ':' + id(x)); } catch { /* none */ } };
  add('skill', () => require('./skills').list(root));
  add('rule', () => require('./rules').list(root));
  add('convention', () => require('./conventions').list(root));
  add('module', () => { const out = []; const walk = l => l.forEach(m => { out.push(m); walk(m.subs || []); }); walk(require('./modules').tree(root)); return out; });
  add('agent', () => require('./workflows').agents(root), a => a.name);
  return [...new Set(keys)];
}

/** Is art:id a real item? Library arts must be in the library; every name must look like one. */
function real(art, id, lib) {
  const s = String(id || '');
  if (s.length < 2 || !NAME.test(s) || /^registry$/i.test(s) || s.startsWith('_')) return false;
  return !LIB_ARTS.includes(art) || lib.has(art + ':' + s);
}

/** The runs of the time, oldest last. */
function runsIn(root, days, now) {
  const from = days ? now - days * DAY : 0;
  return laeufe.all(root).filter(r => !from || Date.parse(r.von) >= from);
}

/** Every use in a run: [{ key, art, id, agent, results?, calls? }] — real items only. */
function usesOf(r, lib) {
  const out = [];
  for (const a of r.agents || []) {
    const g = a.genutzt || {};
    const push = (art, id, extra = {}) => { if (real(art, id, lib)) out.push({ key: art + ':' + id, art, id, agent: a.name || '', ...extra }); };
    for (const [group, art] of Object.entries(laeufe.ART_OF)) for (const id of g[group] || []) push(art, id);
    for (const [id, n] of Object.entries(g.mcp || {})) push('mcp', id, { calls: Number(n) || 0 });
    for (const [id, res] of Object.entries(g.hooks || {})) push('hook', id, { results: res || {} });
  }
  return out;
}

/** The time of the last recorded run (git summaries or this machine's lines), as ms; 0 = none. */
function lastActivity(root, runs) {
  let last = 0;
  for (const r of runs) last = Math.max(last, Date.parse(r.bis || r.von) || 0);
  try { for (const s of verlauf.sessions(root)) last = Math.max(last, Date.parse(s.to) || 0); } catch { /* none */ }
  return last;
}

/** The commits since a time, without Trinity's own run commits. → [{ at, subject }] */
function commitsSince(root, sinceMs) {
  const args = ['log', '--format=%aI%x09%s', '--no-merges'];
  if (sinceMs) args.push(`--since=${new Date(sinceMs).toISOString()}`);
  return tryGit(root, args).split('\n').filter(Boolean).map(l => { const [at, ...s] = l.split('\t'); return { at, subject: s.join('\t') }; })
    .filter(c => !/^lauf:/.test(c.subject));
}

/** No run for SILENT_DAYS although there are commits since. → { last, days, commits } or null */
function silence(root, { now = Date.now(), runs = null } = {}) {
  const all = runs || laeufe.all(root);
  const last = lastActivity(root, all);
  if (last && now - last < SILENT_DAYS * DAY) return null;
  const commits = commitsSince(root, last || now - 30 * DAY).length;
  if (!commits) return null;
  return { last: last ? new Date(last).toISOString() : '', days: last ? Math.floor((now - last) / DAY) : null, commits };
}

function count(root, { days = 30, now = Date.now() } = {}) {
  const lib = new Set(library(root));
  const runs = runsIn(root, days, now);
  const items = {};
  for (const r of runs) for (const u of usesOf(r, lib)) items[u.key] = (items[u.key] || 0) + 1;
  const top = Object.entries(items).map(([key, n]) => { const [art, ...rest] = key.split(':'); return { key, art, id: rest.join(':'), n }; })
    .sort((a, b) => b.n - a.n || a.key.localeCompare(b.key));
  const never = runs.length ? [...lib].filter(k => !items[k]) : [];
  let quiet = null;
  try { quiet = silence(root, { now }); } catch { /* no git */ }
  return { days, runs: runs.length, items, top, never, silence: quiet };
}

// ── commands ──

const ignoreList = root => {
  const own = ((readJson(paths(root).projectConfigFile) || {}).nutzung || {}).ignore;
  return new Set((Array.isArray(own) ? own : IGNORE).map(s => String(s).toLowerCase()));
};

/** A shell command → what it is, by program and sub-command: "git status", "npm run test", "node trinity.js registry". */
function commandKey(cmd) {
  let c = String(cmd || '').trim().replace(/…$/, '');
  c = c.replace(/^(?:cd\s+(?:"[^"]*"|'[^']*'|\S+)\s*(?:&&|;)\s*)+/i, '');
  c = c.split(/\s*(?:&&|\|\||;|\||\n)\s*/)[0];
  const toks = (c.match(/"[^"]*"|'[^']*'|\S+/g) || []).map(t => t.replace(/^["']|["']$/g, ''));
  while (toks.length && /^[A-Za-z_][A-Za-z0-9_]*=/.test(toks[0])) toks.shift();
  if (toks[0] === '&' || toks[0] === '.') toks.shift();
  if (!toks.length) return '';
  const prog = slash(toks[0]).split('/').pop().toLowerCase().replace(/\.(exe|cmd|bat|ps1)$/, '');
  if (!prog || prog.startsWith('$') || KEYWORDS.includes(prog) || !/^[a-z0-9@._-]+$/.test(prog)) return '';
  const args = [];
  for (let i = 1; i < toks.length; i++) {
    if (VALUE_FLAGS.includes(toks[i])) { i++; continue; }
    if (!toks[i].startsWith('-')) args.push(toks[i]);
  }
  if (RUNNERS.includes(prog)) {
    // code in the command itself (node -e, python -c, a here-document): one entry per program
    if (toks.some(t => ['-e', '-c', '-p', '--eval', '--print', '-Command'].includes(t))) return prog + ' -e';
    if (toks.some(t => t.startsWith('<<'))) return prog + ' <<';
    const script = args[0] ? slash(args[0]).split('/').pop() : '';
    const sub = args[1] && /^[a-z][a-z0-9-]*$/i.test(args[1]) ? ' ' + args[1] : '';
    return script ? `${prog} ${script}${sub}` : prog;
  }
  if (WITH_SUB.includes(prog) && args[0] && /^[a-z][a-z0-9:-]*$/i.test(args[0])) {
    const more = (prog === 'npm' || prog === 'pnpm' || prog === 'yarn') && args[0] === 'run' && args[1] ? ' ' + args[1] : '';
    return `${prog} ${args[0]}${more}`;
  }
  return prog;
}

/** The skills' texts, to say which skill already names a command. */
function skillTexts(root) {
  const out = [];
  try {
    for (const s of require('./skills').list(root)) {
      const f = s.file ? path.resolve(root, s.file) : path.join(paths(root).skillsDir, s.id, 'SKILL.md');
      try { out.push({ id: s.id, text: fs.readFileSync(f, 'utf8') }); } catch { /* unreadable */ }
    }
  } catch { /* none */ }
  return out;
}

// ── the whole report ──

// the page asks for the same report a few times in a row (switching arts and back): 30 s are enough
let memo = { key: '', at: 0, value: null };

function report(root, { days = 30, now, limit = 15, fresh = false } = {}) {
  const key = [root, days, limit].join('|');
  if (!fresh && now === undefined && memo.key === key && Date.now() - memo.at < 30000) return memo.value;
  const value = build(root, { days, now: now === undefined ? Date.now() : now, limit });
  if (now === undefined) memo = { key, at: Date.now(), value };
  return value;
}

function build(root, { days, now, limit }) {
  const libList = library(root);
  const lib = new Set(libList);
  const runs = runsIn(root, days, now);
  const from = days ? now - days * DAY : 0;

  // items from the summaries in git
  const map = new Map();
  const get = (key, art, id) => {
    if (!map.has(key)) map.set(key, { key, art, id, n: 0, sessions: 0, last: '', by: {}, kis: {}, calls: 0, results: {}, runs: [] });
    return map.get(key);
  };
  for (const r of runs) {
    const seen = new Map();
    for (const u of usesOf(r, lib)) {
      const it = get(u.key, u.art, u.id);
      it.n++;
      if (u.agent) it.by[u.agent] = (it.by[u.agent] || 0) + 1;
      if (u.calls) it.calls += u.calls;
      for (const [k, v] of Object.entries(u.results || {})) it.results[k] = (it.results[k] || 0) + (Number(v) || 0);
      if (!seen.has(u.key)) seen.set(u.key, new Set());
      if (u.agent) seen.get(u.key).add(u.agent);
    }
    for (const [key, agents] of seen) {
      const it = map.get(key);
      it.sessions++;
      const at = r.bis || r.von || '';
      if (at > it.last) it.last = at;
      if (r.ki) it.kis[r.ki] = (it.kis[r.ki] || 0) + 1;
      if (it.runs.length < 20) it.runs.push({ von: r.von, ki: r.ki || '', agents: [...agents], aufgabe: r.aufgabe || '', file: r.file });
    }
  }
  const arts = Object.fromEntries(ARTS.map(a => [a, []]));
  for (const it of map.values()) (arts[it.art] || (arts[it.art] = [])).push(it);
  for (const a of Object.keys(arts)) arts[a].sort((x, y) => y.n - x.n || String(y.last).localeCompare(String(x.last)) || x.id.localeCompare(y.id));
  const never = {};
  if (runs.length) for (const key of libList) if (!map.has(key)) {
    const [art, ...rest] = key.split(':');
    (never[art] = never[art] || []).push(rest.join(':'));
    (arts[art] = arts[art] || []).push({ key, art, id: rest.join(':'), n: 0, sessions: 0, last: '', by: {}, kis: {}, calls: 0, results: {}, runs: [], never: true });
  }

  // this machine's lines: sessions, commands, files, MCP tools
  let local = [];
  try { local = verlauf.sessions(root).filter(s => !from || Date.parse(s.to) >= from); } catch { local = []; }
  const ignore = ignoreList(root);
  const cmds = new Map(), reads = new Map(), writes = new Map(), tools = {};
  // files outside the project (a temp folder, another repo) are not the project's
  const bump = (m, k, sid, extra) => { if (m !== cmds && OUTSIDE.test(k)) return null; if (!m.has(k)) m.set(k, { n: 0, s: new Set(), ...extra }); const e = m.get(k); e.n++; e.s.add(sid); return e; };
  const sess = { n: local.length, minutes: 0, byKi: {}, subagents: 0, longest: 0 };
  const windows = runs.map(r => [Date.parse(r.von), Date.parse(r.bis || r.von)]);
  for (const s of local) {
    const mins = Math.max(0, Math.round((Date.parse(s.to) - Date.parse(s.from)) / 60000)) || 0;
    sess.minutes += mins; sess.longest = Math.max(sess.longest, mins);
    sess.byKi[s.src || '?'] = (sess.byKi[s.src || '?'] || 0) + 1;
    sess.subagents += Math.max(0, s.agents || 0);
    windows.push([Date.parse(s.from), Date.parse(s.to)]);
    for (const l of verlauf.lines(root, s.id)) {
      if (l.ev === 'before-shell' && l.befehl) {
        const k = commandKey(l.befehl);
        if (k && !ignore.has(k.split(' ')[0])) bump(cmds, k, s.id, { example: l.befehl });
        for (const d of l.liest || []) bump(reads, slash(d), s.id);
      }
      if (l.ev === 'before-read' && l.datei) bump(reads, slash(l.datei), s.id);
      if (l.ev === 'after-write' && l.datei) bump(writes, slash(l.datei), s.id);
      if (l.ev === 'before-mcp' && l.mcp) {
        const m = /^mcp__([^_]+(?:_[^_]+)*?)__(.+)$/.exec(l.mcp);
        const server = m ? m[1] : l.mcp, tool = m ? m[2] : '';
        tools[server] = tools[server] || {};
        if (tool) tools[server][tool] = (tools[server][tool] || 0) + 1;
      }
    }
  }
  // the middle of the sessions that took time (a session that only started, with no work, is left out)
  sess.median = (() => { const v = local.map(s => Math.round((Date.parse(s.to) - Date.parse(s.from)) / 60000) || 0).filter(m => m > 0).sort((a, b) => a - b); return v.length ? v[Math.floor(v.length / 2)] : 0; })();
  sess.mcpTools = Object.fromEntries(Object.entries(tools).map(([k, v]) => [k, Object.entries(v).map(([tool, n]) => ({ tool, n })).sort((a, b) => b.n - a.n).slice(0, 10)]));

  const texts = skillTexts(root);
  // code typed into the command (node -e, python <<) is different every time: counted, never a candidate
  const inline = cmd => / (-e|<<)$/.test(cmd);
  const commands = [...cmds.entries()].map(([cmd, e]) => ({
    cmd, n: e.n, sessions: e.s.size, example: e.example, inline: inline(cmd),
    candidate: !inline(cmd) && e.n >= 3 && e.s.size >= 2,
    in: cmd.includes(' ') && !inline(cmd) ? texts.filter(t => t.text.includes(cmd)).map(t => t.id).slice(0, 3) : [],
  })).sort((a, b) => b.n - a.n || a.cmd.localeCompare(b.cmd)).slice(0, limit * 2);
  const top = m => [...m.entries()].map(([p, e]) => ({ path: p, n: e.n, sessions: e.s.size, ...verlauf.classify(root, p) }))
    .sort((a, b) => b.n - a.n || a.path.localeCompare(b.path)).slice(0, limit);

  // the docs of Baseline › Wissen that are there, with how often the AI read them on this machine
  let docs = [];
  try {
    const b = require('./basis').check(root, {});
    docs = b.items.filter(i => i.group === 'know' && ['ok', 'thin', 'else'].includes(i.status)).map(i => {
      const at = [i.at, ...(i.found || [])].filter(Boolean).map(slash);
      let n = 0, s = 0;
      for (const [p, e] of reads) if (at.some(a => p === a || p.endsWith('/' + a) || a.endsWith('/' + p))) { n += e.n; s += e.s.size; }
      return { id: i.id, name: i.name || i.id, path: at[0] || '', status: i.status, n, sessions: s };
    });
  } catch { docs = []; }

  // commits of the time and how many fall into a recorded run (a little slack around it)
  const commits = commitsSince(root, from || 0);
  const inRun = commits.filter(c => { const t = Date.parse(c.at); return windows.some(([a, z]) => t >= a - 2 * 60000 && t <= (z || a) + 15 * 60000); }).length;
  let quiet = null;
  try { quiet = silence(root, { now, runs: laeufe.all(root) }); } catch { /* no git */ }

  return {
    days, runs: runs.length, from: runs.length ? runs[runs.length - 1].von : '', to: runs.length ? runs[0].bis || runs[0].von : '',
    kis: [...new Set(runs.map(r => r.ki).filter(Boolean))],
    arts, never,
    counts: Object.fromEntries(Object.entries(arts).map(([a, l]) => [a, l.length])),
    sessions: sess, commands,
    files: { read: top(reads), written: top(writes), docs, docsNever: docs.filter(d => !d.n).map(d => d.id) },
    coverage: { commits: commits.length, inRun },
    silence: quiet,
    local: local.length > 0,
  };
}

/** One item with its runs, for the AI (trinity_stats with id): "skill:trinity-work-session" or only the name. */
function item(root, id, opts = {}) {
  const r = report(root, opts);
  const s = String(id || '');
  for (const list of Object.values(r.arts)) {
    const hit = list.find(x => x.key === s) || list.find(x => x.id === s);
    if (hit) return hit;
  }
  return null;
}

module.exports = { count, report, item, library, real, commandKey, silence, IGNORE, ARTS, SILENT_DAYS };
