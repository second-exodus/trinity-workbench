'use strict';

/**
 * puzzle-import.js — the project's own skills, agents and rule files into the brain, for every AI
 * (trinity-core › Startklar › Import; skill trinity-import; design entwicklung/design/startklar-helfer.html).
 *
 * What it finds in the project folder (the host); never Trinity's own (trinity-*, a pointer, a copy Trinity wrote):
 *   skills  .claude/skills/<name>/SKILL.md, .github/skills/<name>/SKILL.md
 *   agents  .claude/agents/<name>.md, .github/agents/<name>.agent.md (or .md), and folder agents
 *           .claude/agents/<name>/agent.md — or the .md in <name>/ without `name:`; a .md there that has its own
 *           `name:` is an agent of its own
 *   rules   .claude/rules/<id>.md (paths:), .github/instructions/<id>.instructions.md (applyTo:),
 *           .cursor/rules/<id>.mdc (globs:, alwaysApply:)
 *
 *   check(root, keys?)  per puzzle: origin, licence, scripts, Claude-only parts, outward actions, tools, applies,
 *                       triggers that overlap with another puzzle, the Puzzle-Regeln → result ok | chg (with changes)
 *                       | stop, plus what lies where afterwards. Reads only: scripts are read, never run.
 *                       keys: "<kind>:<name>" or a bare name (the first kind that has it: skills, agents, rules).
 *   take(root, key)     into the brain under the name the Puzzle-Regel „Namen“ gives, `origin:` and `license:` noted
 *                       (an own puzzle carries the project's licence, licenceOf):
 *                         skill  <brain>/skills/<target>/ as it is
 *                         agent  <brain>/agents/<target>.md in Trinity's neutral format (lib/agents.js): the tools by
 *                                their neutral names, every other field and the prompt kept as they are
 *                         rules  <rules>/<target>/RULES.md (lib/rules.js) as a draft (`status: draft`, the marker of
 *                                every puzzle) that goes to no AI: applies from paths: / applyTo: / globs:, the whole
 *                                text kept (extra)
 *                       A skill or agent: the original goes (Trinity commits it first, git keeps it) and Trinity's
 *                       pointer takes its place (lib/pointers.js). A rule file stays binding until a person says yes to
 *                       the draft; then take switches (below). A "stop" is never taken.
 *   switch              take on a puzzle whose brain version is there already (someone wrote it before, or the rule set
 *                       was taken as a draft): nothing is copied. The original goes, the pointer takes its place, the
 *                       brain version gets its `origin:`. A skill or agent marked `status: draft` goes live then: the
 *                       switch is the person's yes, the line goes before sync-skills. A rule set only once it goes to
 *                       that AI (no `status: draft`, send on), else the AI would lose the rule.
 *
 * Paths: an imported puzzle keeps its paths as the project wrote them — from the project folder, as the Puzzle-Regel
 * „Pfade“ says — and so do a rule set's applies (Claude reads the pointer's paths: from there). `origin: "project: …"`
 * marks such a puzzle; its pointer tells the AI that its paths start from the project folder, not from Trinity's
 * folder as for Trinity's own puzzles (lib/pointers.js pointerText). Nothing in the text is rewritten.
 *
 * What the check finds stays a finding: rewriting the text (language, triggers, Goal/Steps, neutral wording, rules
 * sorted into must / must not) is the AI's job with the skill trinity-import; then the Baseline line „Puzzles nach den
 * Regeln“ is green again.
 */

const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const paths = require('./paths').paths;

const read = f => { try { return fs.readFileSync(f, 'utf8'); } catch { return null; } };
const list0 = d => { try { return fs.readdirSync(d, { withFileTypes: true }); } catch { return []; } };
const slash = s => s.split(path.sep).join('/');
const SCRIPT = /\.(sh|bash|ps1|psm1|bat|cmd|js|mjs|cjs|ts|py|rb)$/i;
const KINDS = ['skills', 'agents', 'rules'];

// a script that deletes without asking, or loads code from the net and runs it → never taken
const DANGER = [
  [/\brm\s+-[a-z]*r[a-z]*f|\brm\s+-[a-z]*f[a-z]*r/i, 'rm'],
  [/\b(curl|wget|iwr|Invoke-WebRequest)\b[^\n|]*\|\s*(sh|bash|zsh|iex|Invoke-Expression|python|node)\b/i, 'pipe'],
  [/\b(Invoke-Expression|iex)\s*\(/i, 'iex'],
  [/\bDROP\s+(DATABASE|SCHEMA|TABLE)\b/i, 'drop'],
  [/\bgit\s+push\b[^\n]*--force\b|\bgit\s+push\b[^\n]*\s-f\b/i, 'force'],
  [/\b(del|rd|rmdir)\s+\/[sq]\b|\bRemove-Item\b[^\n]*-Recurse\b[^\n]*-Force\b/i, 'rm'],
];
// acts outside the project: fine, but the puzzle must ask first. Sending data makes curl POST without -X.
const OUTWARD = [
  [/\bgh\s+(pr|release|issue)\s+(create|merge|edit|close)\b/i, 'gh'],
  [/\bgit\s+push\b/i, 'push'],
  [/\b(npm|pnpm|yarn)\s+publish\b/i, 'publish'],
  [/\bcurl\b[^\n]*(-X\s*|--request[\s=]+)['"]?(POST|PUT|DELETE|PATCH)\b/i, 'http'],
  [/\bcurl\b[^\n]*\s(-d|--data(-raw|-binary|-urlencode|-ascii)?|--json|-F|--form(-string)?|-T|--upload-file)(?=[\s='"@]|$)/, 'http'],
  [/\bwget\b[^\n]*--(post-data|post-file|body-data|method[= ]['"]?(POST|PUT|DELETE|PATCH))/i, 'http'],
  [/\b(Invoke-RestMethod|Invoke-WebRequest|irm|iwr)\b[^\n]*-Method\s+['"]?(Post|Put|Delete|Patch)\b/i, 'http'],
];
// a shell command over several lines (\ at the end) is one command: the checks read it as one line
const joined = s => String(s || '').replace(/[ \t]*\\\r?\n[ \t]*/g, ' ');
// Claude-only: what only Claude's files know (anywhere in the file) …
const CLAUDE = [/^allowed-tools\s*:/m, /^disable-model-invocation\s*:/m, /\$ARGUMENTS\b/, /^model\s*:\s*['"]?(opus|sonnet|haiku|claude)/mi];
// … and what the text leans on that other AIs do not have: [pattern, why]
const CLAUDE_TEXT = [
  [/\bmcp__[\w-]+__[\w.*-]*/g, 'mcp'],
  [/\bMCP[- ](?:server|servers|Server|Servern?|tools?|Tools?|Werkzeuge?)\b/g, 'mcp'],
  [/\.claude\/settings(?:\.local)?\.json\b|\bCLAUDE_PROJECT_DIR\b|\bclaude\s+-p\b/g, 'settings'],
  [/\b(?:TodoWrite|AskUserQuestion|ExitPlanMode|NotebookEdit|SlashCommand)\b|\bTask tool\b/g, 'tool'],
];
const CLAUDE_WHY = ['neutral', 'mcp', 'settings', 'tool', 'slash'];

// Claude Code and Copilot tool names → Trinity's neutral names (lib/agents.js TOOL_MAP the other way round)
const TOOL_BACK = {
  read: 'read', notebookread: 'read', edit: 'edit', write: 'edit', multiedit: 'edit', notebookedit: 'edit', editfiles: 'edit',
  bash: 'bash', execute: 'bash', runcommands: 'bash', runinterminal: 'bash', terminal: 'bash',
  grep: 'search', glob: 'search', ls: 'search', search: 'search', codebase: 'search', usages: 'search',
  webfetch: 'web', websearch: 'web', web: 'web', fetch: 'web', agent: 'agent', task: 'agent', skill: 'skill',
};

// ── front matter: key: value, key: [a, b], a list below (- a), a text over several lines (> or |) ──
function front(text) {
  const src = String(text || '').replace(/^﻿/, '').replace(/\r\n/g, '\n');
  const m = /^---\n([\s\S]*?)\n---[ \t]*(?:\n|$)/.exec(src);
  const meta = {}, order = [];
  if (!m) return { meta, order, raw: '', body: src };
  const lines = m[1].split('\n');
  for (let i = 0; i < lines.length; i++) {
    const kv = /^([\w-]+)\s*:\s*(.*)$/.exec(lines[i]);
    if (!kv) continue;
    const key = kv[1], start = i;
    let val = kv[2].trim();
    const below = [];
    while (i + 1 < lines.length && (/^\s/.test(lines[i + 1]) || lines[i + 1] === '')) below.push(lines[++i]);
    if (!val && below.some(l => /^\s*-\s/.test(l))) val = below.filter(l => /^\s*-\s/.test(l)).map(l => unquote(l.replace(/^\s*-\s+/, '').trim()));
    else if (/^[>|][-+]?$/.test(val)) val = val[0] === '>' ? below.map(l => l.trim()).filter(Boolean).join(' ') : below.map(l => l.replace(/^\s{2}/, '')).join('\n').trim();
    else val = unquote(val);
    meta[key] = val;
    order.push({ key, lines: lines.slice(start, i + 1) });
  }
  return { meta, order, raw: m[1], body: src.slice(m[0].length) };
}
function unquote(v) {
  if (v.length >= 2 && v[0] === '"' && v.endsWith('"')) { try { return String(JSON.parse(v)); } catch { return v.slice(1, -1); } }
  if (v.length >= 2 && v[0] === "'" && v.endsWith("'")) return v.slice(1, -1).replace(/''/g, "'");
  return v;
}
/** A list from a front matter value: [a, "b"], "a, b", a list below. */
function listOf(v) {
  if (Array.isArray(v)) return v.map(String).map(s => s.trim()).filter(Boolean);
  const s = String(v || '').trim();
  if (!s) return [];
  if (s.startsWith('[')) { try { const j = JSON.parse(s); if (Array.isArray(j)) return j.map(String); } catch { /* lenient below */ } }
  return s.replace(/^\[|\]$/g, '').split(',').map(x => x.trim().replace(/^['"]|['"]$/g, '')).filter(Boolean);
}

function walk(dir) {
  const out = [];
  const go = (abs, rel) => { for (const e of list0(abs)) { const r = rel ? rel + '/' + e.name : e.name; if (e.isDirectory()) go(path.join(abs, e.name), r); else if (e.isFile()) out.push(r); } };
  go(dir, ''); return out;
}
function since(host, rel) {
  try { const d = execFileSync('git', ['-C', host, 'log', '--diff-filter=A', '--format=%as', '--', rel], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim().split('\n').filter(Boolean).pop(); return d || ''; } catch { return ''; }
}
const isPointer = text => /<!-- trinity:zeiger/.test(text || '');
// the draft marker of every puzzle: `status: draft` until a person says yes; the older `draft: true` and the tag "draft" count too
const DRAFT_LINE = /^(status\s*:\s*["']?draft["']?|draft\s*:\s*true)\s*$/;
function isDraft(text) {
  const f = front(text);
  return f.raw.split('\n').some(l => DRAFT_LINE.test(l.trim())) || listOf(f.meta.tags).some(x => x.toLowerCase() === 'draft');
}
/** The person's yes: the text without its draft line (status: draft, draft: true). */
function approved(text) {
  return String(text).replace(/^---\n([\s\S]*?)\n---/, (m, h) => `---\n${h.split('\n').filter(l => !DRAFT_LINE.test(l.trim())).join('\n')}\n---`);
}
const isTrinityCopy = text => /<!-- trinity:rules /.test(text || '');
const kebab = name => String(name).toLowerCase().replace(/ä/g, 'ae').replace(/ö/g, 'oe').replace(/ü/g, 'ue').replace(/ß/g, 'ss').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');

// ── what the project has ─────────────────────────────────────────────────────

/**
 * The project's own puzzles Trinity can take. → [{ kind, name, key, src (host-relative: the folder of a skill or a
 * folder agent, else the file), file (absolute), folder (src is a folder), system (claude | copilot | cursor) }]
 */
function candidates(root) {
  const host = paths(root).host, picks = [];
  const add = c => { if (!picks.some(x => x.kind === c.kind && x.name === c.name)) picks.push({ ...c, key: c.kind + ':' + c.name }); };
  // Trinity spread over the project (no folder of its own): what sync-skills installed there is Trinity's copy
  const synced = new Set();
  if (path.resolve(host) === path.resolve(root)) for (const f of ['.trinity-manifest.json', '.wa-manifest.json']) {
    let m = null; try { m = JSON.parse(read(path.join(root, '.claude', f)) || 'null'); } catch { m = null; }
    for (const k of ['skills', 'agents']) for (const n of (m && Array.isArray(m[k]) ? m[k] : [])) synced.add(k + ':' + n);
  }
  const own = (name, text, kind) => !String(name).startsWith('trinity-') && !synced.has(kind + ':' + name) && text != null && !isPointer(text) && !isTrinityCopy(text);
  for (const [base, system] of [['.claude/skills', 'claude'], ['.github/skills', 'copilot']]) {
    for (const e of list0(path.join(host, base)).filter(d => d.isDirectory())) {
      const file = path.join(host, base, e.name, 'SKILL.md');
      if (own(e.name, read(file), 'skills')) add({ kind: 'skills', name: e.name, src: base + '/' + e.name, file, folder: true, system });
    }
  }
  for (const [base, system] of [['.claude/agents', 'claude'], ['.github/agents', 'copilot']]) {
    for (const e of list0(path.join(host, base))) {
      const abs = path.join(host, base, e.name);
      if (e.isFile() && /\.md$/i.test(e.name)) {
        const text = read(abs), name = front(text).meta.name || e.name.replace(/(\.agent)?\.md$/i, '');
        if (own(name, text, 'agents')) add({ kind: 'agents', name: String(name), src: base + '/' + e.name, file: abs, folder: false, system });
        continue;
      }
      if (!e.isDirectory()) continue;   // neither a .md nor a folder
      // a folder agent: its name is the folder's; a .md in it with its own name: is an agent of its own
      const mds = list0(abs).filter(x => x.isFile() && /\.md$/i.test(x.name)).map(x => x.name).sort();
      const named = mds.filter(n => front(read(path.join(abs, n))).meta.name);
      for (const n of named) { const text = read(path.join(abs, n)), name = String(front(text).meta.name); if (own(name, text, 'agents')) add({ kind: 'agents', name, src: base + '/' + e.name + '/' + n, file: path.join(abs, n), folder: false, system }); }
      const rest = mds.filter(n => !named.includes(n));
      const pick = rest.find(n => n.toLowerCase() === 'agent.md') || rest.find(n => n.toLowerCase() === e.name.toLowerCase() + '.md') || (rest.length === 1 ? rest[0] : rest.find(n => !/^readme\.md$/i.test(n)));
      if (pick && own(e.name, read(path.join(abs, pick)), 'agents')) add({ kind: 'agents', name: e.name, src: base + '/' + e.name, file: path.join(abs, pick), folder: true, system });
    }
  }
  for (const [base, re, system] of [['.claude/rules', /\.md$/i, 'claude'], ['.github/instructions', /\.instructions\.md$/i, 'copilot'], ['.cursor/rules', /\.mdc$/i, 'cursor']]) {
    for (const e of list0(path.join(host, base))) {
      if (!e.isFile() || !re.test(e.name)) continue;
      const file = path.join(host, base, e.name), name = e.name.replace(/(\.instructions)?\.(md|mdc)$/i, '');
      if (own(name, read(file), 'rules')) add({ kind: 'rules', name, src: base + '/' + e.name, file, folder: false, system });
    }
  }
  return picks;
}

/** The project's prefix when the Puzzle-Regel „Namen“ asks for one ('<slug>-'), else ''. */
function prefixOf(root) {
  try { const pr = require('./puzzle-rules'); const p = pr.values(root).names === 'project' ? pr.prefix(root) : ''; return p ? p + '-' : ''; } catch { return ''; }
}

/** The name in the brain: kebab-case, with the project's prefix when the Puzzle-Regel „Namen“ says so. */
function targetOf(root, name, pre = prefixOf(root)) {
  const k = kebab(name);
  return pre && !k.startsWith(pre) ? pre + k : k;
}

/** The brain version of a puzzle when there is one already (the target name, else the plain name). → { id, file } | null */
function brainOf(root, kind, target, name) {
  const p = paths(root);
  for (const id of [...new Set([target, kebab(name)])]) {
    if (!id) continue;
    if (kind === 'skills' && fs.existsSync(path.join(p.skillsDir, id, 'SKILL.md'))) return { id, file: path.join(p.skillsDir, id, 'SKILL.md') };
    if (kind === 'agents' && fs.existsSync(path.join(p.agentsDir, id + '.md'))) return { id, file: path.join(p.agentsDir, id + '.md') };
    if (kind === 'rules') { const R = require('./rules'); const f = R.fileOf(root, id); if (fs.existsSync(f)) return { id, file: f }; }
  }
  return null;
}

/**
 * The licence an own puzzle carries: the project's (package.json license, else what LICENSE says), else
 * "proprietary" (no licence = all rights stay with the project). The Puzzle-Regel „Herkunft“ wants one next to origin.
 */
function licenceOf(host) {
  let pkg = null; try { pkg = JSON.parse(read(path.join(host, 'package.json')) || 'null'); } catch { pkg = null; }
  const l = pkg && typeof pkg.license === 'string' ? pkg.license.trim() : '';
  if (l) return /^unlicensed$/i.test(l) ? 'proprietary' : l;
  const text = ['LICENSE', 'LICENSE.md', 'LICENSE.txt', 'COPYING'].map(f => read(path.join(host, f))).find(Boolean) || '';
  const head = text.slice(0, 1500);
  for (const [re, id] of [[/\bMIT License\b|Permission is hereby granted, free of charge/i, 'MIT'], [/Apache License[\s,]+Version 2\.0/i, 'Apache-2.0'],
    [/GNU AFFERO GENERAL PUBLIC LICENSE/i, 'AGPL-3.0'], [/GNU LESSER GENERAL PUBLIC LICENSE/i, 'LGPL-3.0'], [/GNU GENERAL PUBLIC LICENSE[\s\S]{0,80}Version 3/i, 'GPL-3.0'],
    [/GNU GENERAL PUBLIC LICENSE[\s\S]{0,80}Version 2/i, 'GPL-2.0'], [/Mozilla Public License,? (v\. |Version )?2\.0/i, 'MPL-2.0'], [/\bISC License\b/i, 'ISC'],
    [/BSD 3-Clause|Redistributions of source code must retain[\s\S]*Neither the name/i, 'BSD-3-Clause'], [/BSD 2-Clause|Redistributions of source code must retain/i, 'BSD-2-Clause']]) {
    if (re.test(head)) return id;
  }
  return 'proprietary';
}

// ── the checks ───────────────────────────────────────────────────────────────

/** Tools of an agent by their neutral names. → { tools: [...] | null (no tools line: every tool), unknown: [...], narrowed: [...] } */
function neutralTools(value) {
  if (value === undefined || value === '') return { tools: null, unknown: [], narrowed: [] };
  const out = [], unknown = [], narrowed = [];
  for (const raw of listOf(value)) {
    if (/^mcp:[\w-]+(\/[\w.*-]+)?$/.test(raw)) { out.push(raw); continue; }   // neutral already
    const mcp = /^mcp__([\w-]+?)__([\w.*-]*)$/.exec(raw) || /^mcp__([\w-]+)$/.exec(raw);
    if (mcp) { out.push('mcp:' + mcp[1] + (mcp[2] && mcp[2] !== '*' && mcp[2] !== '.*' ? '/' + mcp[2] : '')); continue; }
    const bare = raw.replace(/\(.*\)$/, '');
    if (bare !== raw) narrowed.push(raw);
    const n = TOOL_BACK[bare.toLowerCase().replace(/[^a-z]/g, '')];
    if (n) { out.push(n); continue; }
    const srv = /^([\w-]+)\/([\w.*-]+)$/.exec(raw);   // Copilot: server/tool or server/*
    if (srv) { out.push('mcp:' + srv[1] + (srv[2] === '*' ? '' : '/' + srv[2])); continue; }
    unknown.push(raw);
  }
  return { tools: [...new Set(out)], unknown, narrowed };
}

/** applies of a rule file: paths: (Claude), applyTo: (Copilot), globs: (Cursor) → { applies, bad } ([] = every file) */
function appliesOf(meta) {
  if (String(meta.alwaysApply).trim() === 'true') return { applies: [], bad: [] };
  const raw = listOf(meta.paths !== undefined ? meta.paths : meta.applyTo !== undefined ? meta.applyTo : meta.globs);
  const GLOB = /^[\w.*?/{}[\],!@+-]{1,200}$/;   // lib/rules.js keeps these
  const all = raw.map(g => g.replace(/^\.\//, ''));
  if (all.every(g => g === '**' || g === '**/*')) return { applies: [], bad: [] };
  return { applies: [...new Set(all.filter(g => GLOB.test(g)))], bad: all.filter(g => !GLOB.test(g)) };
}

// what calls a puzzle with / : the names of skills and commands the project knows
function slashNames(root) {
  const p = paths(root), host = p.host, names = new Set();
  for (const d of [path.join(host, '.claude', 'skills'), path.join(host, '.github', 'skills'), p.skillsDir]) for (const e of list0(d)) if (e.isDirectory()) names.add(e.name.toLowerCase());
  for (const d of [path.join(host, '.claude', 'commands'), path.join(host, '.github', 'prompts')]) for (const e of list0(d)) if (e.isFile()) names.add(e.name.replace(/(\.prompt)?\.md$/i, '').toLowerCase());
  return names;
}

/**
 * Claude-only parts: [{ why, what }] in the order of CLAUDE_WHY. A / call counts in the body only (the description
 * names triggers) and only for another puzzle (a skill naming itself, „# Skill: /x“, is its own title).
 */
function claudeParts(text, calls, self = []) {
  const found = [];
  if (CLAUDE.some(re => re.test(text))) found.push({ why: 'neutral', what: (text.match(/^(allowed-tools|disable-model-invocation)\s*:|\$ARGUMENTS|^model\s*:\s*['"]?\w+/mi) || [''])[0].replace(/\s*:\s*$/, '') });
  for (const [re, why] of CLAUDE_TEXT) for (const m of text.matchAll(re)) found.push({ why, what: m[0] });
  const body = front(text).body;
  for (const m of body.matchAll(/(^|[\s"'`(„])\/([a-z][a-z0-9-]*)(?=$|[\s"'`)“.,;:!?])/gim)) if (calls.has(m[2].toLowerCase()) && !self.includes(m[2].toLowerCase())) found.push({ why: 'slash', what: '/' + m[2] });
  return found;
}

// trigger words: the name, the quoted phrases of the description; "/x <id>" and "x" are the same
const norm = s => String(s).toLowerCase().replace(/&lt;[^&]*&gt;|<[^>]*>/g, ' ').replace(/^\s*\//, '').replace(/[^\p{L}\p{N}' -]+/gu, ' ').replace(/\s+/g, ' ').trim();
function triggersOf(name, description) {
  const out = new Set([norm(name)]);
  for (const m of String(description || '').matchAll(/"([^"\n]{1,60})"|„([^“"\n]{1,60})“|“([^”\n]{1,60})”/g)) { const n = norm(m[1] || m[2] || m[3]); if (n) out.add(n); }
  return out;
}
/** The other puzzles of a kind, for the overlap check: the brain's (Trinity's own too) and the other candidates. */
function others(root, kind, cands) {
  const p = paths(root), out = [];
  if (kind === 'skills') for (const e of list0(p.skillsDir)) { const f = path.join(p.skillsDir, e.name, 'SKILL.md'); if (e.isDirectory() && fs.existsSync(f)) out.push({ name: e.name, description: String(front(read(f)).meta.description || ''), brain: true }); }
  if (kind === 'agents') for (const e of list0(p.agentsDir)) if (e.isFile() && /\.md$/.test(e.name) && e.name !== 'REGISTRY.md') out.push({ name: e.name.replace(/\.md$/, ''), description: '', brain: true });
  for (const c of cands.filter(x => x.kind === kind)) out.push({ name: c.name, description: kind === 'skills' ? String(front(read(c.file)).meta.description || '') : '', key: c.key });
  return out;
}
/** Puzzles whose triggers (skills) or names (agents) are the same as this one's. → names */
function overlaps(root, c, target, description, pool, prefix) {
  const mine = c.kind === 'skills' ? triggersOf(c.name, description) : new Set([norm(c.name)]);
  const self = new Set([c.name, target, kebab(c.name)]);
  const hit = [];
  for (const o of pool) {
    if (o.key === c.key || (o.brain && self.has(o.name))) continue;
    const theirs = c.kind === 'skills' ? triggersOf(o.name, o.description) : new Set([norm(o.name)]);
    const same = [...mine].some(x => theirs.has(x));
    const named = ['trinity-', prefix].filter(Boolean).some(pre => o.name === pre + kebab(c.name) || kebab(c.name) === pre + o.name);
    if (same || named) hit.push(o.name);
  }
  return [...new Set(hit)];
}

/** Where Trinity's pointers will stand for the systems that are on (relative to the project folder). */
function pointersFor(root, kind, target) {
  let on = { claude: true };
  try { on = require('./skills-place').readSettings(root).systems || on; } catch { /* Claude only */ }
  const fromRoot = abs => slash(path.relative(root, abs));
  if (kind === 'skills') return ['.claude/skills/' + target + '/SKILL.md'];
  if (kind === 'agents') {
    const A = require('./agents'), out = [];
    for (const [sys, host] of [['claude', 'claude-code'], ['copilot', 'copilot']]) if (on[sys]) { try { out.push(fromRoot(A.agentOutputPath(root, host, target))); } catch { /* none */ } }
    return out.length ? out : ['.claude/agents/' + target + '.md'];
  }
  const R = require('./rules');
  const out = R.SYSTEMS.filter(s => on[s]).map(s => R.TARGETS[s](target));
  return out.length ? out : [R.TARGETS.claude(target)];
}

/** One puzzle checked. checks: [{ key, ok: 'y' | 'n' | 'w' | 'stop', why, n? }] */
function checkOne(root, c, ctx) {
  const p = paths(root), host = p.host;
  const target = targetOf(root, c.name, ctx.prefix);
  const brain = brainOf(root, c.kind, target, c.name);
  const mode = brain ? 'switch' : 'take';
  // what goes live is checked: the brain version when there is one, else the original
  const liveFile = brain ? brain.file : c.file;
  const liveDir = brain ? (c.kind === 'skills' ? path.dirname(brain.file) : null) : (c.folder ? path.join(host, c.src) : null);
  const text = read(liveFile) || '', orig = read(c.file) || '';
  const fm = front(text), fmOrig = front(orig);
  const files = liveDir ? walk(liveDir) : [path.basename(liveFile)];
  const scripts = files.filter(f => SCRIPT.test(f));
  const all = joined([text, ...scripts.map(f => read(path.join(liveDir, f)) || '')].join('\n'));
  const checks = [];
  // origin and licence: a puzzle that names a source needs a licence; one without is the project's own
  const src = fmOrig.meta.source || fmOrig.meta.from || (/^project:/.test(String(fmOrig.meta.origin || '')) ? '' : fmOrig.meta.origin) || '';
  if (src) checks.push(fmOrig.meta.license || fm.meta.license ? { key: 'origin', ok: 'y', why: 'source', n: src } : { key: 'license', ok: 'n', why: 'none', n: src });
  else checks.push({ key: 'origin', ok: 'y', why: 'own', n: since(host, c.src) });
  // scripts: read, never run
  const danger = [...new Set(DANGER.filter(([re]) => re.test(all)).map(([, k]) => k))];
  checks.push(danger.length ? { key: 'scripts', ok: 'stop', why: danger[0], n: scripts.join(', ') } : { key: 'scripts', ok: 'y', why: scripts.length ? 'read' : 'none', n: scripts.join(', ') });
  // an agent's tools by their neutral names; what has none is a finding (the AI says it in the text)
  if (c.kind === 'agents') {
    const tools = neutralTools((brain ? fm : fmOrig).meta.tools);
    if (tools.unknown.length || tools.narrowed.length) checks.push({ key: 'tools', ok: 'n', why: 'unknown', n: [...tools.unknown, ...tools.narrowed].join(', ') });
    else if (tools.tools && !brain) checks.push({ key: 'tools', ok: 'y', why: 'map', n: tools.tools.join(', ') });
  }
  // where a rule set applies
  if (c.kind === 'rules') {
    const applies = appliesOf(fmOrig.meta);
    checks.push(applies.bad.length ? { key: 'applies', ok: 'n', why: 'bad', n: applies.bad.join(', ') } : { key: 'applies', ok: 'y', why: applies.applies.length ? 'some' : 'all', n: applies.applies.join(', ') });
  }
  const claude = claudeParts(text, ctx.calls, [c.name, target, brain ? brain.id : ''].map(x => String(x).toLowerCase()));
  if (claude.length) {
    const why = CLAUDE_WHY.find(w => claude.some(x => x.why === w));
    checks.push({ key: 'claude', ok: 'n', why, n: [...new Set(claude.map(x => x.what).filter(Boolean))].slice(0, 4).join(', ') });
  }
  const out = [...new Set(OUTWARD.filter(([re]) => re.test(all)).map(([, k]) => k))];
  if (out.length) checks.push({ key: 'outward', ok: 'w', why: out[0] });
  if (c.kind !== 'rules') {
    const hit = overlaps(root, c, brain ? brain.id : target, fm.meta.description || fmOrig.meta.description || '', ctx.pool[c.kind], ctx.prefix);
    if (hit.length) checks.push({ key: 'overlap', ok: 'w', why: 'trigger', n: hit.slice(0, 3).join(', ') });
  }
  const at = slash(path.relative(host, liveFile)), atDir = liveDir ? slash(path.relative(host, liveDir)) : null;
  const dev = ctx.deviations.filter(d => d.path === at || (atDir && d.path.startsWith(atDir + '/')));
  const rules = [...new Set(dev.map(d => d.rule))];
  checks.push(rules.length ? { key: 'rules', ok: 'n', why: 'dev', n: rules.join(','), rules } : { key: 'rules', ok: 'y', why: 'ok' });
  const result = checks.some(x => x.ok === 'stop') ? 'stop' : checks.some(x => x.ok === 'n' || x.ok === 'w') ? 'chg' : 'ok';

  // a rule set switches only once it goes to the AI the original was for
  let ready = true;
  if (brain && c.kind === 'rules') ready = ruleLive(root, brain.id, c.system);
  const id = brain ? brain.id : target;
  const rel = abs => slash(path.relative(host, abs));
  const into = c.kind === 'skills' ? path.join(p.skillsDir, id) : c.kind === 'agents' ? path.join(p.agentsDir, id + '.md') : require('./rules').fileOf(root, id);
  const pointers = pointersFor(root, c.kind, id).map(x => ({ how: '+', path: x, why: 'pointer' }));
  let after;
  if (brain) after = [{ how: '=', path: rel(brain.file), why: c.kind !== 'rules' && isDraft(text) ? 'approved' : 'kept' }, { how: '-', path: c.src + (c.folder ? '/' : ''), why: 'git' }, ...pointers];
  else if (c.kind === 'rules') after = [{ how: '+', path: rel(into), why: 'draft' }, { how: '=', path: c.src, why: 'stays' }];
  else {
    const extra = c.folder ? walk(path.join(host, c.src)).filter(f => path.join(host, c.src, f) !== c.file) : [];
    after = [
      { how: '+', path: c.kind === 'skills' ? rel(into) + '/SKILL.md' : rel(into), why: 'brain' },
      ...(c.kind === 'skills' ? scripts : extra).map(f => ({ how: '+', path: (c.kind === 'skills' ? rel(into) : rel(into).replace(/\.md$/, '')) + '/' + f, why: 'same' })),
      { how: '-', path: c.src + (c.folder ? '/' : ''), why: 'git' },
      ...pointers,
    ];
  }
  return { kind: c.kind, key: c.key, name: c.name, target: id, dir: c.src, src: c.src, system: c.system, mode, ready, description: String(fm.meta.description || fmOrig.meta.description || ''), result, checks, after, files: c.folder ? walk(path.join(host, c.src)).length : 1 };
}

/** Does the brain's rule set go to this AI now (no `status: draft`, send on, allowed)? Only then the original may give way. */
function ruleLive(root, id, system) {
  const R = require('./rules');
  if (isDraft(read(R.fileOf(root, id)) || '')) return false;
  const rs = R.list(root).find(r => r.id === id);
  return !!(rs && !rs.draft && rs.status !== 'draft' && rs.send[system] && rs.send[system].on && R.toAi(root, id));
}

/**
 * The same check on texts that are not in the project yet (a skill read from GitHub, lib/github-source.js):
 * { text: the SKILL.md, files: [{ path, text }] } → { result, checks }. Scripts are read, never run.
 */
function checkTexts({ text = '', files = [] } = {}) {
  const scripts = files.filter(f => SCRIPT.test(f.path));
  const all = joined([text, ...scripts.map(f => f.text || '')].join('\n'));
  const checks = [];
  const danger = [...new Set(DANGER.filter(([re]) => re.test(all)).map(([, k]) => k))];
  const named = scripts.map(f => f.path).join(', ');
  checks.push(danger.length ? { key: 'scripts', ok: 'stop', why: danger[0], n: named } : { key: 'scripts', ok: 'y', why: scripts.length ? 'read' : 'none', n: named });
  const claude = claudeParts(text, new Set());
  if (claude.length) checks.push({ key: 'claude', ok: 'n', why: CLAUDE_WHY.find(w => claude.some(x => x.why === w)), n: [...new Set(claude.map(x => x.what).filter(Boolean))].slice(0, 4).join(', ') });
  const out = [...new Set(OUTWARD.filter(([re]) => re.test(all)).map(([, k]) => k))];
  if (out.length) checks.push({ key: 'outward', ok: 'w', why: out[0] });
  const result = checks.some(x => x.ok === 'stop') ? 'stop' : checks.some(x => x.ok === 'n' || x.ok === 'w') ? 'chg' : 'ok';
  return { result, checks };
}

/** "agents:x" → { kind, name }; a bare name → { kind: null, name } */
function parseKey(k) {
  const m = /^(skills|agents|rules):(.+)$/.exec(String(k || ''));
  return m ? { kind: m[1], name: m[2] } : { kind: null, name: String(k || '') };
}
function pickFrom(cands, keys) {
  if (!Array.isArray(keys) || !keys.length) return cands;
  const want = keys.map(parseKey);
  return cands.filter(c => want.some(w => w.name === c.name && (!w.kind || w.kind === c.kind)));
}

/** The check for every own puzzle (or the named ones: "<kind>:<name>" or a bare name). Changes nothing. */
function check(root, keys = null) {
  let deviations = [];
  try { deviations = require('./puzzle-rules').check(root).deviations; } catch { deviations = []; }
  const prefix = prefixOf(root);
  const cands = candidates(root);
  const ctx = { deviations, prefix, calls: slashNames(root), pool: { skills: others(root, 'skills', cands), agents: others(root, 'agents', cands) } };
  const items = pickFrom(cands, keys).map(c => checkOne(root, c, ctx));
  const count = (k, v) => items.filter(x => x[k] === v).length;
  return {
    ok: true, items,
    counts: { ok: count('result', 'ok'), chg: count('result', 'chg'), stop: count('result', 'stop'), switch: count('mode', 'switch') },
    kinds: Object.fromEntries(KINDS.map(k => [k, count('kind', k)])),
  };
}

// ── taking ───────────────────────────────────────────────────────────────────

function gitIn(host, args) { return execFileSync('git', ['-C', host, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }); }
function isRepo(host) { try { gitIn(host, ['rev-parse', '--is-inside-work-tree']); return true; } catch { return false; } }

/** Front matter lines added where missing (origin, license …), the rest of the file as it is. */
function withFields(text, fields) {
  const src = String(text).replace(/\r\n/g, '\n');
  const add = Object.entries(fields).filter(([k, v]) => v && !new RegExp('^' + k + '\\s*:', 'm').test(front(src).raw)).map(([k, v]) => `${k}: ${JSON.stringify(v)}`);
  if (!add.length) return src;
  return /^---\n/.test(src) && front(src).raw !== '' ? src.replace(/^---\n([\s\S]*?)\n---/, (m, h) => `---\n${h}\n${add.join('\n')}\n---`) : `---\n${add.join('\n')}\n---\n\n${src}`;
}

/** A skill's SKILL.md in the brain: its name, origin and licence. */
function skillText(text, target, origin, license) {
  let src = String(text).replace(/\r\n/g, '\n');
  if (/^---\n/.test(src) && /^name\s*:/m.test(front(src).raw)) src = src.replace(/^---\n([\s\S]*?)\n---/, (m, h) => `---\n${h.replace(/^name\s*:.*$/m, 'name: ' + target)}\n---`);
  else if (/^---\n/.test(src) && front(src).raw !== '') src = src.replace(/^---\n/, `---\nname: ${target}\n`);
  else return withFields(`---\nname: ${target}\n---\n\n${src}`, { origin, license });
  return withFields(src, { origin, license });
}

const yamlLine = s => (/^[\w .,()/-]*$/.test(s) && !/^[-\s]/.test(s) && !/: /.test(s) ? s : JSON.stringify(s));

/**
 * An agent in Trinity's format (lib/agents.js): name, a description on one line, the tools by their neutral names; every
 * other field of the original stays as it was written (lib/agents.js renders what it knows), the prompt unchanged.
 */
function agentText(text, target, origin, license) {
  const f = front(text);
  const desc = String(f.meta.description || '').replace(/\s+/g, ' ').trim();
  const t = neutralTools(f.meta.tools);
  const lines = ['---', `name: ${target}`, `description: ${yamlLine(desc || target)}`];
  if (t.tools) lines.push(`tools: [${t.tools.join(', ')}]`);
  for (const o of f.order) if (!['name', 'description', 'tools', 'origin', 'license'].includes(o.key)) lines.push(...o.lines.filter((l, i) => i === 0 || l.trim()));
  if (f.meta.origin) lines.push(`origin: ${JSON.stringify(String(f.meta.origin))}`); else lines.push(`origin: ${JSON.stringify(origin)}`);
  if (license) lines.push(`license: ${JSON.stringify(license)}`);
  lines.push('---');
  return lines.join('\n') + '\n' + f.body.replace(/^\n+/, '');
}

/**
 * A rule file as a rule set (lib/rules.js): the name from its first heading, the description, applies from paths: /
 * applyTo: / globs:, and the rest of the text as it is (extra).
 */
function ruleSet(root, text, id, origin, license) {
  const f = front(text);
  let body = f.body.replace(/^\s*\n/, '');
  let name = '';
  const h = /^#\s+(.+?)\s*#*\s*(?:\n|$)/.exec(body);
  if (h) { name = h[1].trim(); body = body.slice(h[0].length); }
  return { id, name: (name || id).replace(/\s+/g, ' ').trim(), description: String(f.meta.description || '').replace(/\r\n/g, '\n').trim(),
    applies: appliesOf(f.meta).applies, origin, license, extra: body.replace(/\s+$/, '') };
}
/**
 * RULES.md of an imported rule set, the way lib/rules.js writes it (render): the same front matter, then `status: draft`
 * (no AI gets it until a person says yes), `origin` and `license` (rules.js keeps keys it has no field for, more), all
 * systems off; the body `# name`, the description, then the original text as it is — rules.js keeps what it cannot
 * read as rules as sections at their place, and a save writes it again unchanged.
 */
function ruleSetText(root, rs) {
  const R = require('./rules');
  const send = Object.fromEntries(R.SYSTEMS.map(k => [k, false]));
  const fm = ['---', `name: ${JSON.stringify(rs.name)}`, `description: ${JSON.stringify(rs.description)}`, 'when: ""',
    `applies: [${rs.applies.map(g => JSON.stringify(g)).join(', ')}]`, 'version: "1.0"', 'author: ""',
    `send: ${JSON.stringify(send)}`, 'status: draft', `origin: ${JSON.stringify(rs.origin)}`, ...(rs.license ? [`license: ${JSON.stringify(rs.license)}`] : []), '---', ''].join('\n');
  return `${fm}\n# ${rs.name}\n\n${rs.description ? rs.description + '\n\n' : ''}${rs.extra ? rs.extra + '\n' : ''}`;
}

/**
 * Where the AI systems' copy and the pointer of a puzzle lie (both committed: sync-skills may have written them before
 * zeiger.apply looks, then they are not among its touched files).
 */
function placesOf(root, kind, id) {
  const host = paths(root).host;
  return pointersFor(root, kind, id).flatMap(rel => [path.join(host, rel), path.join(root, rel)]);
}

/** The AI systems' copy and the pointers, as when trinity-core switches a row (lib/core-actions.js). → touched files */
async function renew(root, sync, kind) {
  if (sync) { try { await require('./orchestrate').runScript(root, 'sync-skills', []); } catch { /* the next sync fixes the files */ } }
  // a rule set's copy at the AI: where the original sat (Trinity spread over the project) it could not be written before
  if (kind === 'rules') { try { require('./rules').placeAll(root); } catch { /* none */ } }
  try { return [...(require('./pointers').apply(root).touched || []), path.join(root, '.zeiger.json')]; } catch { return []; }
}

/** One puzzle into the brain, or switched to its brain version. → Promise of { ok, kind, name, target, path, mode, draft?, committed } */
async function take(root, key, { commit = true, sync = true } = {}) {
  const i18n = require('./i18n'), t = i18n.forProject(root);
  const r = check(root, [key]).items[0];
  if (!r) return { ok: false, error: t('im.err.none', { name: parseKey(key).name }) };
  if (r.result === 'stop') return { ok: false, error: t('im.err.stop', { name: r.name }) };
  const p = paths(root), host = p.host, from = path.join(host, r.src);
  const git = isRepo(host) && commit;
  const fl = require('./flows');
  const keep = () => { if (git) { try { if (gitIn(host, ['status', '--porcelain', '--', r.src]).trim()) fl.commitChangedFiles(root, [from], 'trinity: ' + i18n.commitMsg(root, 'im.before', { name: r.name }), false); } catch { /* nothing to keep */ } } };
  const origin = `project: ${r.src}`;
  const c = candidates(root).find(x => x.key === r.key);
  const own = !(r.checks.find(x => x.key === 'origin') || {}).why || (r.checks.find(x => x.key === 'origin') || {}).why === 'own';
  const license = own ? licenceOf(host) : '';

  if (r.mode === 'switch') {
    if (!r.ready) return { ok: false, error: t('im.err.draft', { name: r.target }) };
    const brain = brainOf(root, r.kind, r.target, r.name);
    keep();
    // the brain version says where it came from (someone wrote it before, maybe without); a skill's or agent's draft
    // goes live with the switch (the person's yes), so its draft line goes before sync-skills renders it
    const was = read(brain.file) || '';
    const withOrigin = withFields(was, { origin, license });
    const now = r.kind === 'rules' ? withOrigin : approved(withOrigin);
    if (now !== was) fs.writeFileSync(brain.file, now, 'utf8');
    fs.rmSync(from, { recursive: true, force: true });
    const pointers = await renew(root, sync, r.kind);
    const touched = [brain.file, from, ...pointers, ...placesOf(root, r.kind, r.target)];
    const cm = git ? fl.commitChangedFiles(root, touched, 'trinity: ' + i18n.commitMsg(root, 'im.switch', { name: r.name, target: r.target }), false) : {};
    return { ok: true, kind: r.kind, name: r.name, target: r.target, mode: 'switch', path: slash(path.relative(host, brain.file)), committed: !!(cm && cm.committed) };
  }

  if (r.kind === 'rules') {
    // a draft beside the original: the original stays binding until a person says yes
    const file = require('./rules').fileOf(root, r.target);
    fs.mkdirSync(path.join(file, '..'), { recursive: true });
    fs.writeFileSync(file, ruleSetText(root, ruleSet(root, read(c.file) || '', r.target, origin, license)), 'utf8');
    const cm = git ? fl.commitChangedFiles(root, [file], 'trinity: ' + i18n.commitMsg(root, 'im.draft', { name: r.name, target: r.target }), false) : {};
    return { ok: true, kind: r.kind, name: r.name, target: r.target, mode: 'take', draft: true, path: slash(path.relative(host, file)), committed: !!(cm && cm.committed) };
  }

  keep();
  let to;
  if (r.kind === 'skills') {
    to = path.join(p.skillsDir, r.target);
    if (!fs.existsSync(to)) fs.mkdirSync(to, { recursive: true });
    for (const f of walk(from)) {
      const src = path.join(from, f), dst = path.join(to, f);
      fs.mkdirSync(path.dirname(dst), { recursive: true });
      if (f === 'SKILL.md') fs.writeFileSync(dst, skillText(fs.readFileSync(src, 'utf8'), r.target, origin, license), 'utf8');
      else fs.copyFileSync(src, dst);
    }
  } else {
    to = path.join(p.agentsDir, r.target + '.md');
    fs.mkdirSync(path.join(to, '..'), { recursive: true });
    fs.writeFileSync(to, agentText(read(c.file) || '', r.target, origin, license), 'utf8');
    // a folder agent's other files lie next to it, in a folder of its name (lib/agents.js reads only the .md)
    if (c.folder) for (const f of walk(from).filter(f => path.join(from, f) !== c.file)) {
      const dst = path.join(p.agentsDir, r.target, f);
      fs.mkdirSync(path.dirname(dst), { recursive: true });
      fs.copyFileSync(path.join(from, f), dst);
    }
  }
  fs.rmSync(from, { recursive: true, force: true });
  const pointers = await renew(root, sync, r.kind);
  const touched = [to, from, ...(r.kind === 'agents' && c.folder ? [path.join(p.agentsDir, r.target)] : []), ...pointers, ...placesOf(root, r.kind, r.target),
    path.join(host, '.claude', 'skills', r.target), path.join(host, '.github', 'skills', r.target)];
  const msg = r.kind === 'skills' ? i18n.commitMsg(root, 'im.take', { name: r.name, target: r.target }) : i18n.commitMsg(root, 'im.agent', { name: r.name, target: r.target });
  const cm = git ? fl.commitChangedFiles(root, touched, 'trinity: ' + msg, false) : {};
  return { ok: true, kind: r.kind, name: r.name, target: r.target, mode: 'take', path: slash(path.relative(host, to)), committed: !!(cm && cm.committed) };
}

module.exports = { check, checkTexts, take, candidates, targetOf, brainOf, licenceOf, neutralTools, appliesOf, triggersOf, ruleSet, ruleSetText, KINDS };
