'use strict';

const fs     = require('node:fs');
const path   = require('node:path');
const crypto = require('node:crypto');

const { paths } = require('./paths.js');

/**
 * Zeiger: when Trinity sits in its own folder (trinity-workbench/), the AI systems start in the
 * folder above and look for skills, agents and rules only there. Trinity keeps writing its files
 * as before, inside its own folder; this writes a small pointer for each of them into the start
 * folder, at the same place: the frontmatter of the real file (name, description, tools, hooks …,
 * so the / menu shows it as it is) and one sentence that sends the AI to the real file.
 *
 *   Claude    <skills>/<id>/SKILL.md, .claude/commands, <agents>, .claude/rules
 *   Copilot   <prompts>, <agents>, .github/instructions
 *   Cursor    <commands>, <cursor rules folder>
 *   Windsurf  <workflows>
 * The folders come from the settings (skills.json, Einstellungen › Agents, agent-files.json), only
 * for the AI systems that are on. The instruction files (CLAUDE.md, copilot-instructions.md, …)
 * get a part `trinity:zeiger` at the top instead: where Trinity sits and what to read first.
 *
 * What Trinity wrote is recorded in <root>/.zeiger.json (committed, it is the team's). A file in
 * the start folder that is not in it is the project's own and is never touched: a pointer with
 * the same name is left out and reported. Hooks and MCP do not follow pointers — lib/hooks.js and
 * lib/mcp.js write their entries into the start folder themselves.
 *
 * The sentence says where paths start: from Trinity's folder for its own puzzles, from the project folder for a
 * puzzle the project brought (origin "project: …", lib/puzzle-import.js) — those keep the paths the project wrote.
 */

const MARK  = 'trinity:zeiger';
const LIST  = '.zeiger.json';
const BEGIN = `<!-- ${MARK} (verwaltet von Trinity, nicht von Hand ändern) -->`;
const END   = `<!-- /${MARK} -->`;
const PART  = /<!-- trinity:zeiger[^>]*-->[\s\S]*?<!-- \/trinity:zeiger -->\r?\n?\r?\n?/;

const slash = p => p.split(path.sep).join(path.posix.sep);
const sha = s => crypto.createHash('sha1').update(s).digest('hex').slice(0, 16);
const readOr = f => { try { return fs.readFileSync(f, 'utf8'); } catch { return null; } };
const readJson = (f, d) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return d; } };
const listFile = root => path.join(root, LIST);
const inside = (base, f) => { const r = path.relative(base, f); return !!r && !r.startsWith('..') && !path.isAbsolute(r); };

/** The folder of a setting as a path inside root, or null (outside / absolute = not ours to mirror). */
function relIn(root, p) {
  if (!p) return null;
  const abs = path.resolve(root, p);
  return inside(root, abs) ? slash(path.relative(root, abs)) : null;
}

/**
 * Where Trinity's files for the AI systems sit inside root, for the systems that are on.
 * → [{ system, dir, form: 'dir' | 'file', suffix }]
 */
function sets(root) {
  let place = { systems: { claude: true }, dirs: {} };
  try { place = require('./skills-place').readSettings(root); } catch { /* defaults */ }
  const on = k => !!(place.systems || {})[k];
  const dirs = k => ((place.dirs || {})[k] || {}).project || [];
  const agentDir = k => { try { return require('./agent-roles').agentDir(root, k); } catch { return null; } };
  let cursorRules = '.cursor/rules';
  try { cursorRules = require('./agent-files').read(root).paths.cursor || cursorRules; } catch { /* default */ }

  const out = [];
  const add = (system, dir, form, suffix) => { const d = relIn(root, dir); if (d && !out.some(x => x.dir === d && x.suffix === suffix)) out.push({ system, dir: d, form, suffix }); };
  if (on('claude')) {
    for (const d of dirs('claude').length ? dirs('claude') : ['.claude/skills']) add('claude', d, 'dir', 'SKILL.md');
    add('claude', '.claude/commands', 'file', '.md');
    add('claude', agentDir('claude') || '.claude/agents', 'file', '.md');
    add('claude', '.claude/rules', 'file', '.md');
  }
  if (on('copilot')) {
    for (const d of dirs('copilot')) add('copilot', d, 'file', '.prompt.md');
    add('copilot', agentDir('copilot') || '.github/agents', 'file', '.agent.md');
    add('copilot', '.github/instructions', 'file', '.instructions.md');
  }
  if (on('cursor')) {
    for (const d of dirs('cursor')) add('cursor', d, 'file', '.md');
    add('cursor', cursorRules, 'file', '.mdc');
  }
  if (on('windsurf')) for (const d of dirs('windsurf')) add('windsurf', d, 'file', '.md');
  if (on('openclaw')) for (const d of dirs('openclaw')) add('openclaw', d, 'dir', 'SKILL.md');
  return out;
}

/** Every real file in root a pointer is wanted for, relative to root. */
function sources(root) {
  const out = [];
  for (const s of sets(root)) {
    const base = path.join(root, s.dir);
    let entries = [];
    try { entries = fs.readdirSync(base, { withFileTypes: true }); } catch { continue; }
    for (const e of entries) if (s.form === 'dir') {
        if (e.isDirectory() && fs.existsSync(path.join(base, e.name, s.suffix))) out.push({ system: s.system, rel: `${s.dir}/${e.name}/${s.suffix}` });
      } else if (e.isFile() && e.name.endsWith(s.suffix) && !e.name.startsWith('.')) out.push({ system: s.system, rel: `${s.dir}/${e.name}` });
  }
  return out;
}

/** The instruction files that get the part `trinity:zeiger` (Cursor reads its rules folder instead). */
function instructionFiles(projectRoot) {
  let list = [];
  try { list = require('./agent-files').entries(projectRoot); } catch { /* none */ }
  return list.filter(e => e.system !== 'cursor' && !String(e.file).endsWith('.mdc'))
    .map(e => ({ key: e.key, system: e.system || e.key, rel: relIn(projectRoot, e.file) })).filter(e => e.rel);
}

// ── texts ──

function translator(root) {
  try { return require('./i18n').forProject(root); } catch { return k => k; }
}
// a pointer is a puzzle file too: in the language the Puzzle-Regel „Sprache der Puzzle-Dateien“ sets (English by default)
function puzzleTranslator(root) {
  try { return require('./puzzle-rules').translator(root); } catch { return translator(root); }
}

/**
 * Does the real file come from the project (taken in by lib/puzzle-import.js: `origin: "project: …"`)? Then its paths
 * start from the project folder, as the project wrote them, not from Trinity's folder. A skill's AI copy carries the
 * line itself; an agent's and a rule set's copy are rendered, so their file in the brain is read.
 */
function fromProject(root, rel, text) {
  const ORIGIN = /^origin\s*:\s*["']?project:/m;
  const head = s => (/^---\r?\n([\s\S]*?)\r?\n---/.exec(s || '') || [])[1] || '';
  if (ORIGIN.test(head(text))) return true;
  let src = null;
  const rule = /<!-- trinity:rules ([a-z0-9][a-z0-9-]*) /.exec(text || '');
  if (rule) { try { src = require('./rules').fileOf(root, rule[1]); } catch { src = null; } }
  else { const a = /(?:^|\/)agents\/([^/]+?)(?:\.agent)?\.md$/.exec(rel); if (a) src = path.join(paths(root).agentsDir, a[1] + '.md'); }
  return !!src && ORIGIN.test(head(readOr(src)));
}

/** A pointer for one real file: its frontmatter, then the sentence that sends the AI there. */
function pointerText(root, rel, text, back = paths(root).fromHost) {
  const t = puzzleTranslator(root);
  const m = /^---\r?\n[\s\S]*?\r?\n---\r?\n?/.exec(text || '');
  let front = m ? m[0].replace(/\r\n/g, '\n').replace(/\n?$/, '\n') : '';
  // a rule set's copy names its patterns from Trinity's folder; the pointer lies in the start folder (lib/rules.js hostFront)
  if (front && String(text).includes('<!-- trinity:rules ')) { try { front = require('./rules').hostFront(root, front); } catch { /* as written */ } }
  return `${front}\n<!-- ${MARK} · ${t('zg.mark')} -->\n${t(fromProject(root, rel, text) ? 'zg.read.project' : 'zg.read', { file: `${back}/${rel}`, dir: back })}\n`;
}

/** The part at the top of an instruction file. Claude Code also imports Trinity's own file. */
function blockText(root, file, back = paths(root).fromHost) {
  const t = translator(root);
  const own = fs.existsSync(path.join(root, file.rel));
  const lines = [BEGIN, `## ${t('zg.block.title')}`, '', t(own ? 'zg.block.read' : 'zg.block.where', { dir: back, file: `${back}/${file.rel}` })];
  if (own && file.system === 'claude' && /\.md$/i.test(file.rel)) lines.push('', `@${back}/${file.rel}`);
  // Bestandsaufnahme: differences between the project's files nobody decided yet — the AI asks before it picks one
  let diffs = [];
  try { diffs = require('./stocktake').openDiffs(root); } catch { diffs = []; }
  if (diffs.length) lines.push('', t('zg.block.diff'), ...diffs.map(d => t('zg.block.diff.item', { name: d.name, files: d.files.join(' · ') })));
  // Puzzle-Regeln: how the AI writes skills, agents, rule sets … in this project (lib/puzzle-rules.js)
  try { lines.push('', ...require('./puzzle-rules').forAi(root, t)); } catch { /* no rules */ }
  lines.push(END);
  return `${lines.join('\n')}\n`;
}

/** Put the part at the top of a file's text (or renew it where it is). */
function withBlock(text, block) {
  const cur = text || '';
  if (PART.test(cur)) return cur.replace(PART, () => block + '\n');
  return cur ? `${block}\n${cur}` : block;
}

// ── writing ──

function rmEmptyUp(dir, stop) {
  let d = dir;
  while (inside(stop, d)) {
    try { if (fs.readdirSync(d).length) return; fs.rmdirSync(d); } catch { return; }
    d = path.dirname(d);
  }
}

/**
 * Bring the start folder in line: write new pointers and parts, renew changed ones, take out
 * what Trinity wrote and is gone now. { remove: true } takes everything out (unlink).
 * → { skipped?, added, updated, removed, conflicts, blocks, touched }
 */
function apply(root, { dryRun = false, remove = false } = {}) {
  const p = paths(root);
  const res = { added: [], updated: [], removed: [], conflicts: [], blocks: [], touched: [] };
  const was = readJson(listFile(root), null) || { files: {}, blocks: {} };
  was.files = was.files || {}; was.blocks = was.blocks || {};
  if (!p.inFolder && !Object.keys(was.files).length && !Object.keys(was.blocks).length) return { ...res, skipped: 'same' };
  // a start folder inside Trinity's own folder would point at itself
  if (p.inFolder && !inside(p.host, root)) return { ...res, skipped: 'host' };
  const host = p.host;
  // what was written before sits where the start folder was then (it may have been switched back)
  const oldHost = was.host ? path.resolve(root, was.host) : host;
  // trinity-core (lib/core.js): before the setup only the skill trinity-install; a skill switched off gets no pointer
  const kern = require('./core');
  const skillOf = rel => { const m = /[/]([^/]+)[/]SKILL[.]md$/.exec(rel); return m ? m[1] : null; };
  const want = remove || !p.inFolder ? [] : sources(root).filter(x => { const n = skillOf(x.rel); return n ? kern.skillAllowed(root, n) : kern.ready(root); });
  const now = { files: {}, blocks: {} };
  const write = (f, text) => { if (!dryRun) { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, text, 'utf8'); } res.touched.push(f); };

  for (const s of want) {
    const target = path.join(host, s.rel);
    const next = pointerText(root, s.rel, readOr(path.join(root, s.rel)));
    const cur = readOr(target);
    if (cur !== null && !(s.rel in was.files) && !cur.includes(MARK)) { res.conflicts.push(s.rel); continue; }
    now.files[s.rel] = sha(next);
    if (cur === next) continue;
    write(target, next);
    res[cur === null ? 'added' : 'updated'].push(s.rel);
  }
  for (const rel of Object.keys(was.files)) {
    if (rel in now.files) continue;
    const target = path.join(oldHost, rel);
    const cur = readOr(target);
    // changed by hand since (the marker is gone): it is the project's now, it stays
    if (cur !== null && cur.includes(MARK)) {
      if (!dryRun) { fs.rmSync(target, { force: true }); rmEmptyUp(path.dirname(target), oldHost); }
      res.touched.push(target);
      res.removed.push(rel);
    }
  }

  const files = remove || !p.inFolder || !kern.ready(root) ? [] : instructionFiles(root).filter(f => f.system !== 'claude' || kern.isOn(root, 'project:pointer-claude'));
  for (const f of files) {
    const target = path.join(host, f.rel);
    const cur = readOr(target);
    const next = withBlock(cur, blockText(root, f));
    now.blocks[f.rel] = cur === null || was.blocks[f.rel] === 'created' ? 'created' : 'part';
    if (cur === next) continue;
    write(target, next);
    res.blocks.push(f.rel);
  }
  for (const rel of Object.keys(was.blocks)) {
    if (rel in now.blocks) continue;
    const target = path.join(oldHost, rel);
    const cur = readOr(target);
    if (cur === null || !PART.test(cur)) continue;
    const rest = cur.replace(PART, '');
    if (!dryRun) {
      if (!rest.trim() && was.blocks[rel] === 'created') { fs.rmSync(target, { force: true }); rmEmptyUp(path.dirname(target), oldHost); }
      else fs.writeFileSync(target, rest, 'utf8');
    }
    res.touched.push(target);
    res.removed.push(rel);
  }

  const empty = !Object.keys(now.files).length && !Object.keys(now.blocks).length;
  const nextList = { note: 'Written by Trinity (lib/pointers.js): the pointers in the start folder. Do not edit.', host: slash(path.relative(root, host)) || '.', ...now };
  const listNow = JSON.stringify(nextList, null, 2) + '\n';
  if (!dryRun) {
    if (empty) { if (fs.existsSync(listFile(root))) { fs.rmSync(listFile(root)); res.touched.push(listFile(root)); } }
    else if (readOr(listFile(root)) !== listNow) { fs.writeFileSync(listFile(root), listNow, 'utf8'); res.touched.push(listFile(root)); }
  }
  return res;
}

// ── the start folder: asked once in the setup ──

const layoutFile = root => path.join(root, 'trinity.config.json');
const PROJECT_MARKS = ['.git', 'package.json', 'README.md', 'src', 'pom.xml', 'pyproject.toml', 'go.mod', 'Cargo.toml'];

function gitTop(root) {
  try {
    return require('node:child_process').execFileSync('git', ['rev-parse', '--show-toplevel'], { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
  } catch { return null; }
}
const real = p => { try { return fs.realpathSync.native(p); } catch { return path.resolve(p); } };

/**
 * Where the project probably is, for the setup's question. The answer, once given, stays in
 * trinity.config.json (hostDir) and wins. → { set, hostDir, why: 'set' | 'git' | 'parent' | 'here', name, here }
 */
function suggest(root) {
  const raw = readJson(layoutFile(root), {}) || {};
  // up: the folder above for the other choice, when the suggestion is "here"
  const out = (hostDir, why) => {
    const up = hostDir !== '.' ? hostDir : '..';
    return { set: why === 'set', hostDir, why, name: path.basename(path.resolve(root, hostDir)), here: path.basename(path.resolve(root)), up, upName: path.basename(path.resolve(root, up)) };
  };
  if (typeof raw.hostDir === 'string' && raw.hostDir.trim()) return out(raw.hostDir.trim(), 'set');
  if (fs.existsSync(path.join(root, '.git'))) return out('.', 'here');
  const top = gitTop(root);
  if (top && inside(real(top), real(root))) return out(slash(path.relative(real(root), real(top))), 'git');
  const parent = path.dirname(path.resolve(root));
  if (!top && parent !== path.resolve(root) && PROJECT_MARKS.some(m => fs.existsSync(path.join(parent, m)))) return out('..', 'parent');
  return out('.', 'here');
}

/**
 * Write the answer once: '.' (Trinity spread over the project) or a folder above ('..', '../..').
 * A second, different answer is refused — moving Trinity is its own step, not a setting.
 */
function setHost(root, want) {
  const d = slash(String(want || '').trim()) || '.';
  if (d !== '.' && !/^\.\.(\/\.\.)*$/.test(d)) return { ok: false, error: 'invalid' };
  const raw = readJson(layoutFile(root), {}) || {};
  if (typeof raw.hostDir === 'string' && raw.hostDir.trim()) return raw.hostDir.trim() === d ? { ok: true, hostDir: d, changed: false } : { ok: false, error: 'set', hostDir: raw.hostDir.trim() };
  if (path.resolve(root, d) === path.parse(path.resolve(root)).root && d !== '.') return { ok: false, error: 'invalid' };
  fs.writeFileSync(layoutFile(root), JSON.stringify({ ...raw, hostDir: d }, null, 2) + '\n', 'utf8');
  return { ok: true, hostDir: d, changed: true };
}

/** Take every pointer and part out of the start folder again. */
function unlink(root, opts = {}) { return apply(root, { ...opts, remove: true }); }

/** What sits in the start folder now: [{ rel, kind: 'pointer' | 'part', target, ok }] for Einstellungen › PFC. */
function status(root) {
  const p = paths(root);
  const list = readJson(listFile(root), null) || { files: {}, blocks: {} };
  const out = [];
  for (const rel of Object.keys(list.files || {})) {
    const cur = readOr(path.join(p.host, rel));
    out.push({ rel, kind: 'pointer', target: `${p.fromHost}/${rel}`, ok: !!cur && cur.includes(MARK) && fs.existsSync(path.join(root, rel)) });
  }
  for (const rel of Object.keys(list.blocks || {})) {
    const cur = readOr(path.join(p.host, rel));
    out.push({ rel, kind: 'part', target: '', ok: !!cur && PART.test(cur) });
  }
  return { inFolder: p.inFolder, host: p.host, fromHost: p.fromHost, items: out };
}

module.exports = { apply, unlink, status, suggest, setHost, sets, sources, instructionFiles, pointerText, fromProject, blockText, withBlock, MARK, LIST, BEGIN, END };
