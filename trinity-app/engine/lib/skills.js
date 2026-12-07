'use strict';

/**
 * skills.js — every skill of the project with where it comes from, and the project's own
 * settings for them.
 *
 *   engine  trinity-brain/skills/<id>/SKILL.md            delivered by Trinity, unchanged
 *   area    .cache/sources/<area>@<ref>[/<path>]/skills/   a work area from workbench.json
 *   own     trinity-brain/skills/<id>/SKILL.md            written or changed in this project
 *
 * Engine and own skills share the brain's skills folder. What Trinity delivered is the brain
 * next to the program (.trinity/trinity-brain in an install): a skill there with the same text
 * is "engine"; with another text it is an own, changed copy (`changed: true`); not there at
 * all, it is own. In the dev repo the two brains are one folder, so every skill is "engine".
 *
 * Each skill knows its creator (`author:` in the front matter, else the first git author of
 * the file) and its provider: repo address, path, version/ref and a link to open it. Name and
 * provider together say whether two skills are the same — what a catalogue or a platform
 * needs to recognise a skill, offer updates and send changes back.
 *
 * The shared skill says which outputs it has ("Bericht"); where they go in this project lives
 * in trinity-memory/project/skills.json and in a managed section of the AI's instructions.
 */

const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const paths = require('./paths').paths;
const { parseFrontmatterText } = require('./skill-frontmatter');
const flows = require('./flows.js');

const BEGIN = '<!-- trinity:skills (verwaltet von Trinity, nicht von Hand ändern) -->';
const END = '<!-- /trinity:skills -->';

const git = (cwd, args) => execFileSync('git', args, { cwd, stdio: ['ignore', 'pipe', 'ignore'], timeout: 10000 }).toString().trim();
const tryGit = (cwd, args) => { try { return git(cwd, args); } catch { return ''; } };
// German letters spelled out, everything else that is not a-z/0-9 becomes one dash
const UMLAUT = { ä: 'ae', ö: 'oe', ü: 'ue', ß: 'ss' };
const slug = s => String(s || '').toLowerCase().replace(/[äöüß]/g, c => UMLAUT[c]).replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
/** A front-matter block that may use CRLF; group 1 holds its lines. */
const FRONT = /^---\r?\n([\s\S]*?)\r?\n---/;
// a module: its folder path below the modules folder, e.g. engine/skills
const MODULE_ID = /^[a-z0-9][\w.-]{0,63}(\/[a-z0-9][\w.-]{0,63}){0,15}$/i;
const configFile = root =>path.join(paths(root).projectDir, 'skills.json');
const ownDir = root => paths(root).skillsDir;
const norm = f => { try { return fs.readFileSync(f, 'utf8').replace(/^﻿/, '').replace(/\r\n/g, '\n'); } catch { return null; } };

/** A skill in the brain: delivered by Trinity and unchanged ("engine"), or the project's own. */
function originOf(root, id, dir = paths(root).skillsDir) {
  const p = paths(root);
  if (path.resolve(p.deliveredDir) === path.resolve(p.brainDir)) return { origin: 'engine' };
  const shipped = norm(path.join(p.deliveredDir, 'skills', id, 'SKILL.md'));
  if (shipped === null) return { origin: 'own' };
  return shipped === norm(path.join(dir, id, 'SKILL.md')) ? { origin: 'engine' } : { origin: 'own', changed: true };
}

// ── provider: where a skill comes from, as a link a person can open ──────────

/** Strip credentials from a remote and make it an https address. */
function cleanRemote(url) {
  let u = String(url || '').trim();
  if (!u) return '';
  u = u.replace(/^git@ssh\.dev\.azure\.com:v3\/([^/]+)\/([^/]+)\/(.+)$/, 'https://dev.azure.com/$1/$2/_git/$3');
  u = u.replace(/^git@github\.com:(.+?)(\.git)?$/, 'https://github.com/$1');
  u = u.replace(/^(https?:\/\/)[^@/]+@/, '$1');
  return u.replace(/\.git$/, '');
}

/** A link that opens the folder at the given version — Azure DevOps and GitHub, else the repo. */
function webLink(repo, rel, ref) {
  if (!repo) return '';
  const p = String(rel || '').replace(/\\/g, '/').replace(/^\/+/, '');
  if (/dev\.azure\.com|visualstudio\.com/.test(repo)) {
    const kind = /^[0-9a-f]{40}$/.test(ref) ? 'GC' : /^branch:/.test(ref) ? 'GB' : 'GT';
    const v = !ref ? '' : `&version=${kind}${encodeURIComponent(String(ref).replace(/^branch:/, ''))}`;
    return `${repo}?path=/${p.split('/').map(encodeURIComponent).join('/')}${v}`;
  }
  if (/github\.com/.test(repo)) return `${repo}/tree/${encodeURIComponent(String(ref || 'HEAD').replace(/^branch:/, ''))}/${p}`;
  return repo;
}

/**
 * The repo a folder belongs to: address, path inside it, and a version the server knows —
 * a tag if HEAD has one, else the tracked branch (local commits that are not pushed yet
 * would make a link that leads nowhere).
 */
const repoCache = new Map();
function repoOf(dir) {
  const top = tryGit(dir, ['rev-parse', '--show-toplevel']);
  if (!top) return null;
  if (!repoCache.has(top)) {
    const upstream = tryGit(top, ['rev-parse', '--abbrev-ref', '--symbolic-full-name', '@{u}']);
    repoCache.set(top, {
      repo: cleanRemote(tryGit(top, ['remote', 'get-url', 'origin'])),
      commit: tryGit(top, ['rev-parse', upstream ? '@{u}' : 'HEAD']),
      tag: tryGit(top, ['describe', '--tags', '--exact-match']),
      branch: upstream ? upstream.replace(/^[^/]+\//, '') : '',
      ahead: upstream ? Number(tryGit(top, ['rev-list', '--count', '@{u}..HEAD'])) || 0 : 0,
    });
  }
  // git's own view of the path: path.relative breaks on Windows short names (JEAN-N~1)
  return { ...repoCache.get(top), rel: tryGit(dir, ['rev-parse', '--show-prefix']).replace(/\/+$/, ''), top };
}

/**
 * Who first added each SKILL.md below a folder — one git call for all of them
 * (a `git log --follow` per skill took seconds). Keyed by "<skill>/SKILL.md".
 */
const authorCache = new Map();
function authorsIn(dir) {
  const head = tryGit(dir, ['rev-parse', 'HEAD']);
  const key = dir + '|' + head;
  if (authorCache.has(key)) return authorCache.get(key);
  const map = {};
  let who = '';
  for (const line of tryGit(dir, ['log', '--diff-filter=A', '--format=@@%an', '--name-only', '--relative', '--', '.']).split('\n')) {
    if (line.startsWith('@@')) who = line.slice(2);
    else if (line.trim()) map[line.trim().replace(/\\/g, '/')] = who;   // newest first: the oldest add wins
  }
  authorCache.set(key, map);
  return map;
}

// ── reading one SKILL.md ─────────────────────────────────────────────────────

// ── what a skill makes: its results ──────────────────────────────────────────
// A result can say more than kind, description and place: its format, its weight (Pflicht ·
// sollte · kann) and a template (outputs/<name>.md next to SKILL.md) whose "## " headings are the
// parts it must have. Old tables with three columns stay valid: the format comes from the file
// ending, the weight is "should".
const FORMATS = ['md', 'html', 'diagram', 'image', 'json'];
const OUT_WEIGHTS = ['must', 'should', 'may'];

/** The format a place suggests: .html → html, .mmd → diagram, .png → image, .json → json, else md. */
function formatOf(location) {
  const l = String(location || '').toLowerCase();
  if (/\.html?$/.test(l)) return 'html';
  if (/\.(mmd|mermaid|puml|drawio|excalidraw)$/.test(l)) return 'diagram';
  if (/\.(png|jpe?g|gif|svg|webp|avif)$/.test(l)) return 'image';
  if (/\.json$/.test(l)) return 'json';
  return 'md';
}
const FORMAT_WORDS = { md: /^(md|markdown|text)$/i, html: /^(html?|seite|page)$/i, diagram: /^(diagram|diagramm|mermaid)$/i, image: /^(image|bild|png|svg)$/i, json: /^(json|data|daten)$/i };
const WEIGHT_WORDS = { must: /^(must|pflicht|required)$/i, should: /^(should|sollte|empfohlen)$/i, may: /^(may|kann|optional)$/i };
const word = (map, v) => (Object.entries(map).find(([, re]) => re.test(String(v || '').trim())) || [])[0] || '';

/** The parts a template asks for: its "## " headings. */
function partsOf(text) { return [...String(text || '').matchAll(/^##\s+(.+?)\s*$/gm)].map(m => m[1].trim()).filter(Boolean); }

/** "## Output" table rows: | Kind | Description | Location | Format | Weight | Template | → outputs. */
function outputsOf(body, skillDir) {
  const sec = /^##\s+Outputs?\b[^\n]*\n([\s\S]*?)(?=^##\s|(?![\s\S]))/m.exec(body);
  if (!sec) return [];
  const rows = sec[1].split(/\r?\n/).filter(l => /^\s*\|/.test(l) && !/^\s*\|\s*-/.test(l));
  return rows.slice(1).map(l => l.split('|').slice(1, -1).map(c => c.trim()))
    .filter(c => c.length >= 3 && c[1] && !/^_?\(/.test(c[1]))
    .map(c => {
      const name = c[0].replace(/^\d+\s*[—–-]\s*/, '').replace(/\*\*/g, '').trim();
      const loc = (/`([^`]+)`/.exec(c[2]) || [, c[2]])[1].trim();
      const template = c[5] ? (/`([^`]+)`/.exec(c[5]) || [, c[5]])[1].trim().replace(/\\/g, '/') : '';
      const safeTpl = template && !/(^|\/)\.\.(\/|$)/.test(template) && !path.isAbsolute(template) && !/^[—–-]$/.test(template) ? template : '';
      let parts = [];
      if (safeTpl && skillDir) { try { parts = partsOf(fs.readFileSync(path.join(skillDir, safeTpl), 'utf8')); } catch { /* not there yet */ } }
      return { name, kind: /log|protokoll/i.test(name) ? 'hist' : /state|zustand/i.test(name) ? 'state' : 'file', what: c[1].replace(/\*\*/g, ''), location: loc,
        format: word(FORMAT_WORDS, c[3]) || formatOf(loc), weight: word(WEIGHT_WORDS, c[4]) || 'should', template: safeTpl, parts };
    });
}

/** Where a result's template lives in the skill folder. */
const templatePath = name => `outputs/${slug(name) || 'ergebnis'}.md`;

/** The Output section of a SKILL.md. Three columns while nothing more is set, else six. */
function outputsTable(outputs) {
  const outs = (outputs || []).filter(o => String(o.name || '').trim() && String(o.location || '').trim());
  if (!outs.length) return [];
  const cell = v => yamlLine(v).replace(/\|/g, '/');
  const label = o => (o.kind === 'hist' ? `${o.name} (run log)` : o.kind === 'state' ? `${o.name} (state)` : o.name);
  const more = outs.some(o => (o.format && o.format !== formatOf(o.location)) || (o.weight && o.weight !== 'should') || (o.parts && o.parts.length));
  const L = ['## Output', ''];
  if (!more) {
    L.push('| Kind | Description | Location |', '|------|-------------|----------|');
    for (const o of outs) L.push(`| ${cell(label(o))} | ${cell(o.what || '–')} | \`${yamlLine(o.location).replace(/`/g, '')}\` |`);
  } else {
    L.push('| Kind | Description | Location | Format | Weight | Template |', '|------|-------------|----------|--------|--------|----------|');
    for (const o of outs) {
      const f = FORMATS.includes(o.format) ? o.format : formatOf(o.location);
      const w = OUT_WEIGHTS.includes(o.weight) ? o.weight : 'should';
      const tpl = o.parts && o.parts.length ? `\`${o.template || templatePath(o.name)}\`` : '–';
      L.push(`| ${cell(label(o))} | ${cell(o.what || '–')} | \`${yamlLine(o.location).replace(/`/g, '')}\` | ${f} | ${w} | ${tpl} |`);
    }
  }
  L.push('');
  return L;
}

/**
 * A template with these parts: the headings in this order, the text under a heading that was there
 * already stays (a person may have written what belongs in a part).
 */
function templateText(before, name, what, parts) {
  const had = {};
  for (const m of String(before || '').replace(/\r\n/g, '\n').matchAll(/^##\s+(.+?)\s*\n([\s\S]*?)(?=^##\s|(?![\s\S]))/gm)) had[m[1].trim()] = m[2].trim();
  const L = [`# ${name}`, ''];
  if (String(what || '').trim()) L.push(`<!-- ${String(what).trim().replace(/--+/g, '–')} -->`, '');
  for (const p of parts) { L.push(`## ${p}`, ''); if (had[p]) L.push(had[p], ''); }
  return L.join('\n');
}

/** Write the templates of the results that have parts into a skill folder (and the AI's copy). → files written */
function writeTemplates(dirs, outputs) {
  const written = [];
  for (const o of outputs || []) {
    const parts = (o.parts || []).map(p => String(p || '').trim()).filter(Boolean);
    if (!parts.length || !String(o.name || '').trim()) continue;
    const rel = o.template || templatePath(o.name);
    for (const d of dirs.filter(Boolean)) {
      const f = path.join(d, rel);
      let before = null; try { before = fs.readFileSync(f, 'utf8'); } catch { /* new */ }
      const next = templateText(before, o.name, o.what, parts);
      if (before === next) continue;
      fs.mkdirSync(path.dirname(f), { recursive: true });
      fs.writeFileSync(f, next, 'utf8');
      written.push(f);
    }
  }
  return written;
}

/** Clean results from a form: known format and weight, parts without empties. */
function cleanOutputs(list) {
  return (Array.isArray(list) ? list : []).map(o => ({
    name: String(o.name || '').trim().replace(/\s*\((run log|state)\)\s*$/i, ''), kind: ['hist', 'state', 'file'].includes(o.kind) ? o.kind : 'file', what: String(o.what || '').trim(),
    location: String(o.location || '').trim(), format: FORMATS.includes(o.format) ? o.format : formatOf(o.location),
    weight: OUT_WEIGHTS.includes(o.weight) ? o.weight : 'should', template: String(o.template || '').trim(),
    parts: [...new Set((Array.isArray(o.parts) ? o.parts : []).map(p => String(p || '').trim().replace(/^#+\s*/, '')).filter(Boolean))].slice(0, 30),
  })).filter(o => o.name);
}

/** The body as sections: "## Goal" … — what "Wie er arbeitet" shows. */
function sectionsOf(body) {
  const out = [];
  const re = /^##\s+(.+)$/gm;
  const marks = [];
  let m;
  while ((m = re.exec(body))) marks.push({ title: m[1].trim(), at: m.index, start: m.index + m[0].length });
  marks.forEach((s, i) => {
    const text = body.slice(s.start, i + 1 < marks.length ? marks[i + 1].at : body.length).replace(/^\s*---\s*$/gm, '').trim();
    if (!/^outputs?\b/i.test(s.title)) out.push({ title: s.title, text });
  });
  return out;
}

function readSkill(file, origin, extra = {}) {
  const text = fs.readFileSync(file, 'utf8');
  const { meta, body } = parseFrontmatterText(text);   // reads `description: >` over several lines too
  const dir = path.dirname(file);
  const id = meta.name || path.basename(dir);
  // the repo is looked up once per skills folder (base), not per skill
  const base = extra.base || null;
  const r = extra.repo ? null : base ? { ...base, rel: [base.rel, path.basename(dir)].filter(Boolean).join('/') } : repoOf(dir);
  // taken from the catalogue: the provider written into its SKILL.md wins over where the file lies
  const taken = !!meta.provider;
  const ref = taken ? String(meta['provider-ref'] || '') : extra.ref || (r && (r.tag || (r.branch ? 'branch:' + r.branch : r.commit))) || '';
  const repo = taken ? cleanRemote(meta.provider) : extra.repo || (r && r.repo) || '';
  const rel = taken ? String(meta['provider-path'] || '') : extra.rel || (r && r.rel) || '';
  const gitAuthor = meta.author ? '' : ((extra.authors || authorsIn(path.dirname(dir)))[path.basename(dir) + '/SKILL.md'] || '');
  return {
    id,
    name: id,
    description: meta.description || '',
    category: meta.category || '',
    version: meta.version || (r && r.tag) || (extra.ref || ''),
    author: meta.author || gitAuthor || '',
    authorFrom: meta.author ? 'skill' : gitAuthor ? 'git' : '',
    origin,
    taken,
    basedOn: meta['based-on'] || '',
    area: extra.area || '',
    provider: { repo, path: rel, ref: String(ref).replace(/^branch:/, ''), refKind: /^branch:/.test(ref) ? 'branch' : taken || extra.ref ? 'tag' : r && r.tag ? 'tag' : 'commit', commit: taken ? '' : (r && r.commit) || '', link: webLink(repo, rel, ref) },
    tools: meta['allowed-tools'] || meta.tools || '',
    outputs: outputsOf(body, path.dirname(file)),
    sections: sectionsOf(body),
    file,
  };
}

// ── all skills ───────────────────────────────────────────────────────────────

function dirsWithSkill(dir) {
  try {
    return fs.readdirSync(dir, { withFileTypes: true }).filter(e => e.isDirectory() && fs.existsSync(path.join(dir, e.name, 'SKILL.md'))).map(e => e.name).sort();
  } catch { return []; }
}

function workAreas(root) {
  try { return JSON.parse(fs.readFileSync(path.join(paths(root).projectDir, 'workbench.json'), 'utf8')).workAreas || []; } catch { return []; }
}

/**
 * Every skill: own first (they override), then work areas, then the engine. One entry per id.
 * Kept while no SKILL.md, no setting and no commit changed — reading takes git calls.
 */
const listCache = new Map();
function signature(root) {
  const p = paths(root);
  // HEAD from the .git folder (lib/git-head.js); git itself only where the files cannot say
  const parts = [require('./git-head').head(root) || tryGit(root, ['rev-parse', 'HEAD'])];
  const stamp = f => { try { return f + ':' + fs.statSync(f).mtimeMs; } catch { return f + ':-'; } };
  for (const d of [...new Set([p.skillsDir, path.join(p.brainDir, 'skills'), path.join(p.deliveredDir, 'skills'), ...require('./puzzle-map').readDirs(root, 'skills')])]) for (const n of dirsWithSkill(d)) parts.push(stamp(path.join(d, n, 'SKILL.md')));
  parts.push(stamp(configFile(root)), stamp(path.join(p.projectDir, 'workbench.json')), stamp(path.join(root, '.claude', 'skills')), stamp(path.join(p.memoryDir, 'project', 'taken.json')));
  return parts.join('|');
}
function list(root) {
  const sig = signature(root);
  const hit = listCache.get(root);
  if (hit && hit.sig === sig) return hit.value;
  const value = readAll(root);
  listCache.set(root, { sig, value });
  return value;
}
function readAll(root) {
  const p = paths(root);
  const seen = new Map();
  const add = s => { if (!seen.has(s.id)) seen.set(s.id, s); else (seen.get(s.id).shadows = seen.get(s.id).shadows || []).push(s.origin); };
  const ctx = d => ({ base: repoOf(d), authors: authorsIn(d) });
  // own ones win over the areas, the areas over what Trinity delivered
  const inBrain = dirsWithSkill(p.skillsDir).map(n => ({ n, ...originOf(root, n) }));
  const c = inBrain.length ? ctx(p.skillsDir) : null;
  // the brain's skills folder, when the project chose another one: Trinity's update keeps putting its skills there
  const home = path.join(p.brainDir, 'skills');
  const moved = path.resolve(home) !== path.resolve(p.skillsDir);
  const atHome = moved ? dirsWithSkill(home).map(n => ({ n, ...originOf(root, n, home) })) : [];
  const ch = atHome.length ? ctx(home) : null;
  // the folders under „Gelesen aus“ (e.g. the old one after „Liegen lassen“) count as own ones too
  const kept = require('./puzzle-map').readDirs(root, 'skills').filter(d => !moved || path.resolve(d) !== path.resolve(home))
    .flatMap(d => dirsWithSkill(d).map(n => ({ d, n })));
  for (const s of inBrain.filter(x => x.origin === 'own')) add({ ...readSkill(path.join(p.skillsDir, s.n, 'SKILL.md'), 'own', c), ...(s.changed ? { changed: true } : {}) });
  for (const k of kept) add(readSkill(path.join(k.d, k.n, 'SKILL.md'), 'own', ctx(k.d)));
  for (const s of atHome.filter(x => x.origin === 'own')) add({ ...readSkill(path.join(home, s.n, 'SKILL.md'), 'own', ch), ...(s.changed ? { changed: true } : {}) });
  for (const wa of workAreas(root)) {
    if (wa.status && !/^(active|enabled)$/.test(wa.status)) continue;
    const base = path.join(root, '.cache', 'sources', String(wa.name).replace(/\//g, '-') + '@' + wa.ref, wa.path || '');
    const dir = path.join(base, 'skills');
    for (const n of dirsWithSkill(dir)) {
      add(readSkill(path.join(dir, n, 'SKILL.md'), 'area', { authors: authorsIn(dir), area: wa.name, repo: cleanRemote(wa.repo), ref: wa.ref, rel: [wa.path, 'skills', n].filter(Boolean).join('/') }));
    }
  }
  for (const s of inBrain.filter(x => x.origin === 'engine')) add(readSkill(path.join(p.skillsDir, s.n, 'SKILL.md'), 'engine', c));
  for (const s of atHome.filter(x => x.origin === 'engine')) add(readSkill(path.join(home, s.n, 'SKILL.md'), 'engine', ch));
  const cfg = readConfig(root);
  const fromCommunity = communityTaken(root);
  return [...seen.values()].map(s => ({
    ...s, project: cfg.skills[s.id] || { outputs: {} }, changedHere: deployedDiffers(root, s),
    // taken from trinity-community (taken.json, source community): shown as taken, not as an own one
    ...(fromCommunity.has(path.relative(root, path.dirname(s.file)).split(path.sep).join('/')) ? { taken: true, takenFrom: 'community' } : {}),
  }));
}

/** The folders this project took from trinity-community (<memory>/project/taken.json, written by lib/community.js). */
function communityTaken(root) {
  try {
    const t = JSON.parse(fs.readFileSync(path.join(paths(root).memoryDir, 'project', 'taken.json'), 'utf8'));
    return new Set(Object.values(t.items || {}).filter(x => x && x.source === 'community' && x.target).map(x => String(x.target).replace(/\\/g, '/')));
  } catch { return new Set(); }
}

/** Is the copy Claude Code reads different from the source? ("lokal geändert") */
function deployedDiffers(root, s) {
  const copy = path.join(root, '.claude', 'skills', s.id, 'SKILL.md');
  try { return fs.readFileSync(copy, 'utf8').replace(/\r\n/g, '\n') !== fs.readFileSync(s.file, 'utf8').replace(/\r\n/g, '\n'); } catch { return false; }
}

function find(root, id) { return list(root).find(s => s.id === id) || null; }

/** Versions of the skill file (git log), newest first. */
function versions(root, id, limit = 20) {
  const s = find(root, id);
  if (!s) return [];
  const out = tryGit(path.dirname(s.file), ['log', `-${limit}`, '--format=%H%x09%ad%x09%an%x09%s', '--date=short', '--', 'SKILL.md']);
  return out.split('\n').filter(Boolean).map(l => { const [hash, date, author, subject] = l.split('\t'); return { hash, date, author, subject }; });
}

/** Runs of the skill here: protocol files in its output folder + commits "skill: <id> …". */
function runs(root, id, limit = 20) {
  const items = [];
  const dir = path.join(paths(root).memoryDir, 'skill-output', id);
  try {
    for (const f of fs.readdirSync(dir).filter(x => x.endsWith('.md')).sort().reverse().slice(0, limit)) {
      items.push({ kind: 'file', name: f, path: path.relative(root, path.join(dir, f)).replace(/\\/g, '/'), date: (/^(\d{4}-\d{2}-\d{2})/.exec(f) || [])[1] || '' });
    }
  } catch { /* no runs yet */ }
  const log = tryGit(root, ['log', `-${limit}`, '--format=%H%x09%ad%x09%an%x09%s', '--date=short', `--grep=^skill: ${id}\\b`, '-E']);
  for (const l of log.split('\n').filter(Boolean)) { const [hash, date, author, subject] = l.split('\t'); items.push({ kind: 'commit', hash, date, author, subject }); }
  return items.sort((a, b) => String(b.date).localeCompare(String(a.date))).slice(0, limit);
}

// ── the project's settings: where outputs go here ────────────────────────────

function readConfig(root) {
  try {
    const c = JSON.parse(fs.readFileSync(configFile(root), 'utf8'));
    return { version: 1, skills: c.skills && typeof c.skills === 'object' ? c.skills : {} };
  } catch { return { version: 1, skills: {} }; }
}

/** Keep only real overrides: a folder per output that differs from the skill's own default. */
function normalize(root, cfg) {
  const all = Object.fromEntries(list(root).map(s => [s.id, s]));
  const out = { version: 1, skills: {} };
  for (const [id, v] of Object.entries((cfg && cfg.skills) || {})) {
    const s = all[id];
    if (!s) continue;
    const outputs = {};
    for (const [name, dir] of Object.entries((v && v.outputs) || {})) {
      const o = s.outputs.find(x => x.name === name);
      const d = String(dir || '').trim().replace(/\\/g, '/').replace(/\/+$/, '');
      if (!o || !d) continue;
      if (/(^|\/)\.\.(\/|$)/.test(d) || path.isAbsolute(d)) throw new Error(`„${d}“: nur Ordner im Projekt, ohne ../`);
      if (d !== defaultDir(o.location)) outputs[name] = d;
    }
    // the rule sets this skill follows here (they go below its text when it reaches the AI systems)
    const rules = Array.isArray(v && v.rules) ? [...new Set(v.rules.filter(x => /^[a-z0-9][a-z0-9-]{0,63}$/.test(String(x))))] : [];
    // the modules it works on here (their MODULE.md goes below its text the same way)
    const modules = Array.isArray(v && v.modules) ? [...new Set(v.modules.map(String).filter(x => MODULE_ID.test(x)))] : [];
    // the documentation it reads (Doku-Typ, folder or document; paths in the project)
    const docs = require('./documentation').cleanRefs(v && v.docs);
    // the conventions it keeps here
    const conventions = Array.isArray(v && v.conventions) ? [...new Set(v.conventions.filter(x => /^[a-z0-9][a-z0-9-]{0,63}$/.test(String(x))))] : [];
    // the hooks that run while it is in use (Claude Code: from its call to the end of the session)
    const hooks = Array.isArray(v && v.hooks) ? [...new Set(v.hooks.filter(x => /^[a-z0-9][a-z0-9-]{0,63}$/.test(String(x))))] : [];
    // the MCP servers (or one tool of a server) it brings along; without this line a skill's pick was dropped on saving
    const mcp = Array.isArray(v && v.mcp) ? [...new Set(v.mcp.map(String).filter(x => /^[a-z0-9][a-z0-9-]{0,63}(\/[\w.:-]{1,128})?$/.test(x)))] : [];
    if (Object.keys(outputs).length || rules.length || modules.length || docs.length || conventions.length || hooks.length || mcp.length) out.skills[id] = { ...(Object.keys(outputs).length ? { outputs } : {}), ...(rules.length ? { rules } : {}), ...(modules.length ? { modules } : {}), ...(docs.length ? { docs } : {}), ...(conventions.length ? { conventions } : {}), ...(hooks.length ? { hooks } : {}), ...(mcp.length ? { mcp } : {}) };
  }
  return out;
}

/** The folder part of a location like "trinity-memory/skill-output/<skill>/YYYY-MM-DD_*.md". */
function defaultDir(location) {
  const l = String(location || '').replace(/\\/g, '/');
  return /\.[a-z0-9]+$/i.test(l.split('/').pop()) || /[*]/.test(l.split('/').pop()) ? l.split('/').slice(0, -1).join('/') : l.replace(/\/+$/, '');
}

/** The free wishes for the AI (Einstellungen › Skills › Sonderfälle), as saved. */
function savedWish(root) { try { return String(JSON.parse(fs.readFileSync(configFile(root), 'utf8')).wish || '').trim(); } catch { return ''; } }

/** What the AI must know: the outputs that go somewhere else here, and the team's own wishes. */
function instructions(root, cfg = readConfig(root), wish = savedWish(root)) {
  const all = Object.fromEntries(list(root).map(s => [s.id, s]));
  const t = require('./i18n').forProject(root);   // in the work language (lib/languages.js)
  const lines = [];
  for (const [id, v] of Object.entries(cfg.skills)) {
    for (const [name, dir] of Object.entries(v.outputs || {})) {
      const o = all[id] && all[id].outputs.find(x => x.name === name);
      if (o) lines.push(t('skai.out', { id, name, dir, was: defaultDir(o.location) }));
    }
  }
  const out = [];
  if (lines.length) out.push(t('skai.outs.title'), '', t('skai.outs.intro'), '', ...lines);
  if (wish) out.push(...(out.length ? [''] : []), t('skai.wish.title'), '', t('skai.wish.intro'), '', wish);
  return out.join('\n');
}

function instructionFiles(projectRoot) {
  // the Cursor rule gets a file of its own beside the workflow rule
  return flows.listAgentInstructionFiles(projectRoot).map(f => (f.endsWith('trinity-workflow.mdc') ? path.join(path.dirname(f), 'trinity-skills.mdc') : f));
}

/** The content a file should have after our section is put in (text) or taken out (no text); null = leave it. */
function withSection(old, text, cursorRule) {
  const nl = /\r\n/.test(old) ? '\r\n' : '\n';
  const part = text ? [BEGIN, ...text.split('\n'), END].join(nl) : '';
  const from = old.indexOf(BEGIN);
  const to = from < 0 ? -1 : old.indexOf(END, from);
  let out;
  if (from > -1 && to > -1) out = old.slice(0, from) + part + old.slice(to + END.length);
  else if (!text) return null;
  else if (cursorRule && !old) out = ['---', 'description: Ausgänge der Skills in diesem Projekt', 'alwaysApply: true', '---', '', part, ''].join(nl);
  else {
    const kept = old.trimEnd();
    out = (kept ? kept + nl + nl : '') + part + nl;
  }
  return text ? out : out.replace(/(?:\r?\n){3,}/g, nl + nl).trimEnd() + nl;
}

/** Put the section into every instruction file, or take it out when nothing differs. */
function syncInstructions(root, cfg = readConfig(root), { dry = false } = {}) {
  const section = instructions(root, cfg);
  const touched = [];
  for (const target of instructionFiles(root)) {
    let before = null;
    try { before = fs.readFileSync(target, 'utf8'); } catch { /* no such file */ }
    if (before === null && !section) continue;
    const old = before || '';
    const after = withSection(old, section, target.endsWith('.mdc'));
    if (after === null || after === old) continue;
    if (!dry) {
      fs.mkdirSync(path.join(target, '..'), { recursive: true });
      fs.writeFileSync(target, after, 'utf8');
    }
    touched.push(target);
  }
  return touched;
}

/**
 * What saving a draft would change in the project, without writing anything:
 * skills.json, the instruction files, and per output the file the next run creates.
 */
function plan(root, draft) {
  const saved = readConfig(root);
  const next = normalize(root, draft);
  const rel = f => path.relative(root, f).replace(/\\/g, '/');
  const rows = [];
  const cfgSame = JSON.stringify(saved) === JSON.stringify(next);
  if (!cfgSame) rows.push({ kind: fs.existsSync(configFile(root)) ? 'mod' : 'add', path: rel(configFile(root)), group: 'project' });
  const instrNow = instructions(root, saved), instrNext = instructions(root, next);
  if (instrNow !== instrNext) for (const f of instructionFiles(root)) rows.push({ kind: fs.existsSync(f) ? 'mod' : 'add', path: rel(f) + ' › Skills', group: 'ai' });
  const all = list(root);
  for (const s of all) {
    for (const o of s.outputs) {
      const was = (saved.skills[s.id] && saved.skills[s.id].outputs[o.name]) || defaultDir(o.location);
      const now = (next.skills[s.id] && next.skills[s.id].outputs[o.name]) || defaultDir(o.location);
      if (was !== now) rows.push({ kind: 'later', path: now + '/', from: was + '/', group: 'run', skill: s.id, output: o.name });
    }
  }
  return { rows, config: next, commit: rows.some(r => r.kind !== 'later') ? 'trinity: ' + require('./i18n').commitMsg(root, 'skills.files', { n: rows.filter(r => r.kind !== 'later').length }) : '' };
}

/** Save the project's settings (+ the AI section); with commit: one commit. */
function save(root, draft, { commit = false, push = false } = {}) {
  const next = normalize(root, draft);
  const file = configFile(root);
  fs.mkdirSync(path.join(file, '..'), { recursive: true });
  // the file also holds the settings for all skills (systems, places, wishes): keep them
  let rest = {};
  try { rest = JSON.parse(fs.readFileSync(file, 'utf8')); } catch { /* new */ }
  const merged = { ...rest, version: 1, skills: next.skills };
  if (!Object.keys(merged.skills).length) delete merged.skills;
  if (Object.keys(next.skills).length || fs.existsSync(file)) fs.writeFileSync(file, JSON.stringify(merged, null, 2) + '\n', 'utf8');
  const touched = [file, ...syncInstructions(root, next)].filter(f => fs.existsSync(f));
  const r = flows.saved(root, commit, touched, 'trinity: ' + require('./i18n').commitMsg(root, 'skills'), push);
  return { config: next, committed: !!r.committed, error: r.error || null, detail: r.detail || '' };
}

// ── creating: a new skill, or one taken from the company catalogue ──────────

const ID = /^[a-z0-9][a-z0-9-]{1,62}$/;
const yamlLine = s => String(s || '').replace(/\r?\n/g, ' ').trim();

/** The assistant of this project (setup choice), default Claude Code. */
function assistantOf(root) {
  try { return JSON.parse(fs.readFileSync(paths(root).projectConfigFile, 'utf8')).aiAssistant || 'claude-code'; } catch { return 'claude-code'; }
}

/** git user.name of this machine: the creator suggested for a new skill. */
function me(root) { return tryGit(root, ['config', 'user.name']); }

/** A SKILL.md from the form: front matter, then the sections, then the Output table. */
function render(d) {
  const L = ['---', `name: ${d.id}`, `description: ${yamlLine(d.description)}`];
  if (d.author) L.push(`author: ${yamlLine(d.author)}`);
  if (d.version) L.push(`version: ${yamlLine(d.version)}`);
  if (d.basedOn) L.push(`based-on: ${yamlLine(d.basedOn)}`);
  L.push('---', '', `# Skill: ${d.id}`, '');
  for (const s of d.sections || []) {
    if (!String(s.title || '').trim()) continue;
    L.push(`## ${yamlLine(s.title)}`, '');
    if (String(s.text || '').trim()) L.push(String(s.text).trim(), '');
  }
  L.push(...outputsTable(d.outputs));
  return L.join('\n');
}

/** Put provider fields into a fetched SKILL.md (keeps everything else as it is). */
function withProvider(raw, prov) {
  const text = raw.replace(/^﻿/, '');
  const m = FRONT.exec(text);
  const add = [`provider: ${prov.repo}`, `provider-path: ${prov.path}`, `provider-ref: ${prov.ref}`];
  if (!m) return ['---', ...add, '---', '', text].join('\n');
  const keep = m[1].split(/\r?\n/).filter(l => !/^provider(-path|-ref)?\s*:/.test(l));
  return text.replace(m[0], ['---', ...keep, ...add, '---'].join('\n'));
}

/** Where a new skill goes, and the copy the AI system reads (Claude Code only here). */
function targets(root, id) {
  const src = path.join(ownDir(root), id, 'SKILL.md');
  const copy = assistantOf(root) === 'claude-code' ? path.join(root, '.claude', 'skills', id, 'SKILL.md') : null;
  return { src, copy };
}

function checkNew(root, id) {
  if (!ID.test(id)) throw new Error('Name: nur Kleinbuchstaben, Ziffern und Bindestriche, mindestens 2 Zeichen (z. B. release-notes).');
  if (fs.existsSync(path.join(ownDir(root), id))) throw new Error(`Einen Skill „${id}“ gibt es schon.`);
  // a name is a skill or a prompt: both are called with /name and both land in Copilot's prompt folder (lib/prompts.js)
  let prompt = false;
  try { prompt = require('./prompts').has(root, id); } catch { /* no prompts */ }
  if (prompt) throw new Error(require('./i18n').forProject(root)('pmt.err.asSkill', { name: id }));
  const other = list(root).find(s => s.id === id);
  return other ? `Überdeckt den Skill „${id}“ (${other.origin === 'area' ? 'aus ' + other.area : 'mit Trinity'}): in diesem Projekt gilt dann der neue.` : '';
}

/** What creating would add — nothing written. */
function planCreate(root, d) {
  const id = String(d.id || '').trim();
  const warning = checkNew(root, id);
  const t = targets(root, id);
  const rel = f => path.relative(root, f).replace(/\\/g, '/');
  const rows = [{ kind: 'add', path: rel(t.src), group: 'source' }];
  if (t.copy) rows.push({ kind: fs.existsSync(t.copy) ? 'mod' : 'add', path: rel(t.copy), group: 'assistant' });
  // the templates of results with parts (outputs/<name>.md next to SKILL.md)
  for (const o of cleanOutputs(d.outputs).filter(x => x.parts.length)) rows.push({ kind: 'add', path: rel(path.join(path.dirname(t.src), o.template || templatePath(o.name))), group: 'source' });
  return { rows, warning, commit: 'trinity: ' + require('./i18n').commitMsg(root, d.raw ? 'skill.fetched' : 'skill.created', { id }), skillmd: d.raw ? withProvider(d.raw, d.provider || {}) : render({ ...d, id }) };
}

/** Write the skill (+ the copy Claude Code reads); with commit: one commit, never pushed. */
function create(root, d, { commit = false } = {}) {
  const id = String(d.id || '').trim();
  checkNew(root, id);
  // own text typed in the editor stays as it is; only a skill from the catalogue gets its provider fields
  const text = d.raw ? (d.provider && d.provider.repo ? withProvider(d.raw, d.provider) : String(d.raw).replace(/\r\n/g, '\n')) : render({ ...d, id });
  const t = targets(root, id);
  for (const f of [t.src, t.copy].filter(Boolean)) { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, text, 'utf8'); }
  const tpls = writeTemplates([path.dirname(t.src), t.copy && path.dirname(t.copy)], cleanOutputs(d.outputs));
  listCache.delete(root);
  // the copy is only committed where the project tracks .claude/skills
  const ignored = f => { try { git(root, ['check-ignore', '-q', f]); return true; } catch { return false; } };
  const files = commit ? [t.src, t.copy, ...tpls].filter(f => f && !ignored(f)) : [t.src, ...tpls.filter(f => f.startsWith(path.dirname(t.src)))];
  const r = flows.saved(root, commit, files, 'trinity: ' + require('./i18n').commitMsg(root, d.raw ? 'skill.fetched' : 'skill.created', { id }), false);
  return { id, committed: !!r.committed, error: r.error || null, detail: r.detail || '' };
}

/** The company catalogue (registry.json): areas with their skills, and which are here already. */
function catalogue(root) {
  const p = paths(root);
  let reg;
  try { reg = JSON.parse(fs.readFileSync(p.registryFile, 'utf8')); } catch { return { ok: false, areas: [] }; }
  const here = Object.fromEntries(list(root).map(s => [s.id, s]));
  const areas = (reg.workAreas || []).map(w => ({
    id: w.id, name: w.displayName || w.id, description: w.description || '', repo: cleanRemote(w.repo), tag: w.latestTag || w.latestVersion || '', version: w.latestVersion || '', path: w.path || '',
    skills: ((w.provides && w.provides.skills) || []).map(id => ({ id, here: here[id] ? (here[id].origin === 'area' && here[id].area === w.id ? 'area' : here[id].origin) : '' })),
  }));
  return { ok: true, areas };
}

/**
 * One skill of the catalogue as text, to look at before taking it. Read from the cached area
 * when it is there, else fetched alone (sparse, depth 1) — auth like every other fetch:
 * a token from the environment or the browser sign-in, never in a URL.
 */
function fetchFromCatalogue(root, areaId, id) {
  const area = (catalogue(root).areas || []).find(a => a.id === areaId);
  if (!area) throw new Error('Diesen Bereich gibt es im Katalog nicht.');
  if (!area.skills.some(s => s.id === id)) throw new Error(`„${id}“ gehört nicht zu ${area.name}.`);
  const rel = [area.path, 'skills', id, 'SKILL.md'].filter(Boolean).join('/');
  const provider = { repo: area.repo, path: [area.path, 'skills', id].filter(Boolean).join('/'), ref: area.tag };
  const cached = path.join(root, '.cache', 'sources', areaId.replace(/\//g, '-') + '@' + area.tag, rel);
  if (fs.existsSync(cached)) return { raw: fs.readFileSync(cached, 'utf8'), provider, area: area.name };
  const remote = require('./git-remote');
  if (!remote.hasRemoteAuth(area.repo)) throw new Error(remote.remoteAuthHint(area.repo));
  // a short folder name: Windows stops at 260 characters per path ("Filename too long")
  const short = require('node:crypto').createHash('sha1').update(areaId + '@' + area.tag + '/' + id).digest('hex').slice(0, 8);
  const dir = path.join(root, '.cache', 'skill-fetch', short);
  fs.rmSync(dir, { force: true, recursive: true });
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
  const env = remote.gitAuthEnv(area.repo);
  const run = args => execFileSync('git', ['-c', 'core.longpaths=true', ...args], { cwd: dir, env, stdio: ['ignore', 'pipe', 'pipe'], timeout: 60000 });
  try {
    run(['init', '-q']);
    run(['remote', 'add', 'origin', area.repo]);
    run(['config', 'core.sparseCheckout', 'true']);
    fs.writeFileSync(path.join(dir, '.git', 'info', 'sparse-checkout'), path.posix.dirname(rel) + '/\n');
    run(['fetch', '-q', '--depth', '1', 'origin', area.tag]);
    run(['checkout', '-q', 'FETCH_HEAD']);
  } catch (e) {
    // the first error line says why ("Filename too long", "Authentication failed"); the last only that it failed
    const lines = remote.hideSecrets(String(e.stderr || e.message)).split('\n').map(l => l.trim()).filter(Boolean);
    const why = lines.find(l => /^error:/.test(l)) || lines.find(l => /^fatal:/.test(l)) || lines.pop() || '';
    throw new Error(`Konnte ${area.name} nicht holen: ${why.replace(/^(error|fatal):\s*/, '')}`);
  }
  const file = path.join(dir, rel);
  if (!fs.existsSync(file)) throw new Error(`Im Repo von ${area.name} fehlt ${rel}.`);
  return { raw: fs.readFileSync(file, 'utf8'), provider, area: area.name };
}

/** A SKILL.md text → the fields of the skill form (the text is the source when someone edits it). */
function parseText(raw) {
  const text = String(raw || '').replace(/^﻿/, '');
  const { meta, body } = parseFrontmatterText(text);   // a value over several lines is read as one text
  const sections = sectionsOf(body).map(x => ({ title: x.title, text: x.text, hint: '' }));
  const outputs = outputsOf(body).map(o => ({ name: o.name.replace(/\s*\((run log|state)\)\s*$/i, ''), kind: o.kind, what: o.what === '–' ? '' : o.what, location: o.location, format: o.format, weight: o.weight, template: o.template, parts: [] }));
  return { id: String(meta.name || '').trim(), description: String(meta.description || '').trim(), author: String(meta.author || '').trim(), sections, outputs };
}

/** Save the text of an own skill (and the copy the AI system reads). Skills from an area or Trinity stay untouched. */
function saveText(root, id, raw, { commit = false } = {}) {
  const s = find(root, id);
  if (!s) return { ok: false, error: 'missing' };
  if (s.origin !== 'own') return { ok: false, error: 'notown' };
  const text = String(raw || '').replace(/\r\n/g, '\n');
  const t = targets(root, id);
  const files = [s.file, t.copy].filter(Boolean);
  for (const f of files) { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, text, 'utf8'); }
  listCache.delete(root);
  const r = flows.saved(root, commit, files, 'trinity: ' + require('./i18n').commitMsg(root, 'skill.edited', { id }), false);
  return { ok: true, committed: !!r.committed, error: r.error || null };
}

/**
 * The long description for people (design puzzles-beschreibung, S1): README.md next to the SKILL.md. readme() gives its
 * text or null; saveReadme() writes it (own skills only), empty text removes it. It goes along when the skill is shared.
 */
const readmeOf = s => path.join(path.dirname(s.file), 'README.md');
function readme(root, id) {
  const s = find(root, id);
  if (!s) return null;
  try { return fs.readFileSync(readmeOf(s), 'utf8'); } catch { return null; }
}
function saveReadme(root, id, raw, { commit = false } = {}) {
  const s = find(root, id);
  if (!s) return { ok: false, error: 'missing' };
  if (s.origin !== 'own') return { ok: false, error: 'notown' };
  const f = readmeOf(s);
  const text = String(raw || '').replace(/\r\n/g, '\n');
  if (text.trim()) fs.writeFileSync(f, text.endsWith('\n') ? text : text + '\n', 'utf8');
  else { try { fs.rmSync(f); } catch { /* there was none */ } }
  listCache.delete(root);
  const r = flows.saved(root, commit, [f], 'trinity: ' + require('./i18n').commitMsg(root, 'skill.edited', { id }), false);
  return { ok: true, readme: text.trim() ? text : null, committed: !!r.committed, error: r.error || null };
}

/**
 * The links at a skill (design puzzles-beschreibung, S2): in the head of its SKILL.md (skill-frontmatter linksOf).
 * saveLinks() sets them anew, own skills only, and the copy the AI system reads with it.
 */
function links(root, id) {
  const s = find(root, id);
  if (!s) return [];
  try { return require('./skill-frontmatter').linksOfText(fs.readFileSync(s.file, 'utf8')); } catch { return []; }
}
function saveLinks(root, id, list, { commit = false } = {}) {
  const s = find(root, id);
  if (!s) return { ok: false, error: 'missing' };
  if (s.origin !== 'own') return { ok: false, error: 'notown' };
  const fm = require('./skill-frontmatter');
  const raw = fs.readFileSync(s.file, 'utf8');
  const r = saveText(root, id, fm.setLinksText(raw, list), { commit });
  return r.ok ? { ...r, links: links(root, id) } : r;
}

/**
 * Fields → text, for the editor in Brain › Skills: the description goes into the head, the parts
 * become the "## …" sections. What the form does not show stays as it is: other head keys, the
 * title above the first section, the Output table.
 */
function patchText(raw, { description, sections, outputs } = {}) {
  const text = String(raw || '').replace(/\r\n/g, '\n');
  const m = /^---\n([\s\S]*?)\n---\n?/.exec(text);
  let head = m ? m[1] : '';
  let body = m ? text.slice(m[0].length) : text;
  if (description !== undefined) {
    const lines = head.split('\n');
    const i = lines.findIndex(l => /^description\s*:/.test(l));
    // a plain YAML line cannot hold ": " or start with a sign YAML reads differently: then a folded block
    const d = yamlLine(description);
    const val = /:\s|\s#|^[[\]{}>|*&!%@`'"-]/.test(d) ? `description: >\n  ${d}` : `description: ${d}`;
    if (i < 0) lines.push(val);
    else { let j = i + 1; if (/:\s*[>|][-+]?\s*$/.test(lines[i])) while (j < lines.length && /^\s/.test(lines[j])) j++; lines.splice(i, j - i, val); }
    head = lines.join('\n');
  }
  if (Array.isArray(sections)) {
    const parts = body.split(/^(?=## )/m);
    const out = parts.slice(1).filter(p => /^##\s+Outputs?\b/i.test(p));
    body = parts[0].replace(/\s*$/, '\n\n') + sections.filter(s => String(s.title || '').trim())
      .map(s => `## ${yamlLine(s.title)}\n\n${String(s.text || '').trim()}\n`).join('\n') + (out.length ? '\n' + out.join('').replace(/\s*$/, '\n') : '');
  }
  // the results: the Output section is written anew from the fields (sections after it stay)
  if (Array.isArray(outputs)) {
    const table = outputsTable(cleanOutputs(outputs)).join('\n');
    const parts = body.split(/^(?=## )/m);
    const at = parts.findIndex((p, i) => i > 0 && /^##\s+Outputs?\b/i.test(p));
    if (at > 0) { if (table) parts[at] = table.replace(/\s*$/, '\n\n'); else parts.splice(at, 1); body = parts.join(''); }
    else if (table) body = body.replace(/\s*$/, '\n\n') + table;
    body = body.replace(/\s*$/, '\n');
  }
  return (m ? `---\n${head}\n---\n` : '') + body.replace(/\n{3,}/g, '\n\n');
}

/**
 * Save a skill from Brain › Skills: its text, and what it uses here (rule sets, modules,
 * documentation). An own skill is changed in place; a skill that comes with Trinity or an area
 * gets an own copy in the brain, which then wins over the shipped one — updates never overwrite
 * it. The copy the AI system reads gets Trinity's "Nutzt" part. One commit.
 */
function edit(root, id, { raw, rules, modules, docs, conventions, hooks, mcp, outputs } = {}, { commit = false } = {}) {
  const s = find(root, id);
  if (!s) return { ok: false, error: 'missing' };
  const touched = [];
  let copied = false;
  const cfg = readConfig(root);
  const now = cfg.skills[id] || {};
  const links = { rules: rules !== undefined ? rules : now.rules || [], modules: modules !== undefined ? modules : now.modules || [], docs: docs !== undefined ? docs : now.docs || [],
    conventions: conventions !== undefined ? conventions : now.conventions || [], hooks: hooks !== undefined ? hooks : now.hooks || [],
    mcp: (mcp !== undefined ? mcp : now.mcp || []).filter(p => /^[a-z0-9][a-z0-9-]{0,63}(\/[\w.:-]{1,128})?$/.test(String(p))) };
  const before = fs.readFileSync(s.file, 'utf8').replace(/\r\n/g, '\n');
  const text = typeof raw === 'string' ? raw.replace(/\r\n/g, '\n') : before;
  const t = targets(root, id);
  // results with parts get their template next to SKILL.md; an area's skill gets its copy for that too
  const outs = Array.isArray(outputs) ? cleanOutputs(outputs) : null;
  const tplDir = s.origin === 'area' ? path.dirname(t.src) : path.dirname(s.file);
  const readOr = f => { try { return fs.readFileSync(f, 'utf8'); } catch { return null; } };
  const tplChange = !!outs && outs.some(o => {
    if (!o.parts.length) return false;
    const was = readOr(path.join(tplDir, o.template || templatePath(o.name)));
    return templateText(was, o.name, o.what, o.parts) !== was;
  });
  if (text !== before || (tplChange && s.origin === 'area')) {
    // own and delivered skills sit in the brain and change in place; an area's skill gets a copy there
    const file = s.origin === 'area' ? t.src : s.file;
    fs.mkdirSync(path.join(file, '..'), { recursive: true });
    fs.writeFileSync(file, text, 'utf-8');
    touched.push(file);
    copied = s.origin === 'area' || (s.origin === 'engine' && originOf(root, id).origin === 'own');
  }
  let copyText;
  if (t.copy) {
    const use = require('./uses');
    const withUses = copyText2(root, text, links);
    let cur = null; try { cur = fs.readFileSync(t.copy, 'utf8'); } catch { /* not there */ }
    copyText = withUses;
    if (cur !== withUses) { fs.mkdirSync(path.dirname(t.copy), { recursive: true }); fs.writeFileSync(t.copy, withUses, 'utf8'); touched.push(t.copy); }
  }
  const draft = { ...cfg, skills: { ...cfg.skills, [id]: { ...now, ...links } } };
  const r0 = save(root, draft);
  // the copy gets its hooks once skills.json knows them
  if (t.copy && copyText !== undefined) {
    const h = require('./hooks');
    const next = h.skillText(root, id, copyText);
    if (next !== fs.readFileSync(t.copy, 'utf8')) { fs.writeFileSync(t.copy, next, 'utf8'); if (!touched.includes(t.copy)) touched.push(t.copy); }
  }
  // the templates: next to SKILL.md and next to the AI's copy (the table names them relative to the skill folder)
  if (outs) touched.push(...writeTemplates([tplDir, t.copy && path.dirname(t.copy)], outs));
  try { require('./hooks').fire(root, 'saved', { art: 'skill', element: id, datei: path.relative(root, s.file).split(path.sep).join('/') }); } catch { /* hooks never break saving */ }
  touched.push(configFile(root), ...instructionFiles(root));
  listCache.delete(root);
  // a result with Pflicht needs Trinity's check at the end of a run (the --required hook entries)
  if (outs && outs.some(o => o.weight === 'must')) {
    try {
      const a = require('./hooks').apply(root);
      const inside = f => { const x = path.relative(root, f); return !x.startsWith('..') && !path.isAbsolute(x); };
      touched.push(...a.touched.filter(f => !a.local.includes(f) && inside(f)));
    } catch { /* the entries come with the next hook apply */ }
  }
  const r = flows.saved(root, commit, touched.filter(f => fs.existsSync(f) || !f.endsWith('.json')), 'trinity: ' + require('./i18n').commitMsg(root, copied ? 'skill.copy' : 'skill', { id }), false);
  return { ok: true, copied, config: r0.config, committed: !!r.committed, error: r.error || null };
}

/**
 * The AI's copy of a SKILL.md: Trinity's "Nutzt" part when something is ticked, and the picked MCP
 * servers / tools in `allowed-tools` (Claude Code lets the skill use them while it runs) on top of the
 * skill's own. Used when saving a skill and by sync-skills, so both write the same.
 */
function copyText2(root, text, links) {
  const use = require('./uses');
  const any = (links.rules || []).length || (links.modules || []).length || (links.docs || []).length || (links.conventions || []).length || (links.mcp || []).length;
  return withMcpTools(any ? use.apply(root, text, links) : text, links.mcp || []);
}
function withMcpTools(text, picks) {
  if (!picks.length) return text;
  const ours = picks.map(p => { const [server, ...rest] = String(p).split('/'); return `mcp__${server.replace(/[^\w-]/g, '_')}${rest.length ? '__' + rest.join('/').replace(/[^\w.-]/g, '_') : ''}`; });
  const m = FRONT.exec(text);
  if (!m) return `---\nallowed-tools: ${ours.join(', ')}\n---\n` + text;
  const lines = m[1].split(/\r?\n/);
  const i = lines.findIndex(l => /^allowed-tools:/.test(l));
  const have = i >= 0 ? lines[i].slice('allowed-tools:'.length).trim().replace(/^\[|\]$/g, '').split(',').map(x => x.trim().replace(/^["']|["']$/g, '')).filter(Boolean) : [];
  const line = `allowed-tools: ${[...new Set([...have, ...ours])].join(', ')}`;
  if (i >= 0) lines[i] = line; else lines.push(line);
  return text.replace(m[0], `---\n${lines.join('\n')}\n---`);
}

/** After a skill went: the next list reads the folders again. */
const forget = root => listCache.delete(root);

module.exports = { links, saveLinks, readme, saveReadme, forget, targets, FORMATS, OUT_WEIGHTS, formatOf, partsOf, outputsTable, templateText, templatePath, writeTemplates, cleanOutputs, copyText2, withMcpTools, edit, patchText, parseText, saveText, me, render, withProvider, planCreate, create, catalogue, fetchFromCatalogue, list, find, versions, runs, readConfig, normalize, plan, save, instructions, syncInstructions, instructionFiles, outputsOf, sectionsOf, defaultDir, webLink, cleanRemote, configFile, ownDir, BEGIN, END, slug };
