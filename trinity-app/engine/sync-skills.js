/**
 * sync-skills.js — brings Claude Code's working copy (.claude/) up to date with the brain.
 *
 * The brain (trinity-brain/) is the one place skills and agents are maintained; .claude/ is a
 * generated copy that Claude Code reads and the repository does not commit.
 *
 *   node trinity-app/engine/sync-skills.js [--dry-run]
 *
 * With --dry-run every step only reports (trinity-upgrade uses this for its preview).
 *
 * Order of work:
 *   a) the brain itself: an older project's library is moved out of the memory, and the copy
 *      Trinity delivers under .trinity/trinity-brain/ is taken over (lib/library.js — files the
 *      project changed or added are kept)
 *   b) skill folders from the skill sources  → .claude/skills/<name>/
 *   c) brain agents, rendered for Claude Code → .claude/agents/<name>.md (lib/agents.js)
 *   d) the program's settings.json            → merged into .claude/settings.json
 *   e) hooks for every AI system that is on, pointers in the start folder when Trinity lives in
 *      its own folder (lib/pointers.js), and the start areas
 *   f) a summary line with the counts
 *
 * Ownership: .claude/.trinity-manifest.json lists what the previous run installed. Only those
 * entries are ever deleted; the project's own skills, agents and settings stay. Without a
 * manifest (installs that predate it) a skill counts as Trinity's when its folder starts with
 * `trinity-`, and the settings Trinity wrote are assumed to equal what it ships today.
 *
 * .claude/settings.local.json is never read or written here.
 */

const path = require('node:path');
const fs = require('node:fs');

const frontmatter = require('./lib/skill-frontmatter');
const projectRoot = require('./lib/project-root');
const { parseJson, deepEqual, mergeSettings } = require('./lib/settings-merge');
const { buildAgentFile, loadAllAgents } = require('./lib/agents');
const kern = require('./lib/core');

const ROOT = projectRoot.findProjectRoot();
const DRY = process.argv.includes('--dry-run');
const projectPaths = require('./lib/paths').paths(ROOT);

const target = {
  dir: path.join(ROOT, '.claude'),
};
target.skills = path.join(target.dir, 'skills');
target.settings = path.join(target.dir, 'settings.json');
target.manifest = path.join(target.dir, '.trinity-manifest.json');
target.waManifest = path.join(target.dir, '.wa-manifest.json');
target.backup = path.join(target.dir, 'settings.backup.json');
target.agents = require('./lib/agent-roles').agentDir(ROOT, 'claude');

const source = {
  skills: projectPaths.skillsDir,
  agents: projectPaths.agentsDir,
  settings: projectPaths.appSettings,
};

// Per-skill picks from Einstellungen › Skills (rule sets, modules, docs, …). Missing file = none.
const perSkill = readSkillPicks();

const counts = { added: 0, updated: 0, unchanged: 0, removed: 0 };
const say = line => console.log(line);
const fail = line => console.error(`[sync-skills] ${line}`);

// The settings file exactly as it was read before the merge; if the hooks step throws after
// the merge took Trinity's old hook entries out, this text is written back.
let settingsSnapshot = null;

// ── small file helpers ──────────────────────────────────────────────────────

function readSkillPicks() {
  try { return require('./lib/skills').readConfig(ROOT).skills || {}; }
  catch { return {}; }
}

function picksFor(name) {
  const entry = perSkill[name] || {};
  const list = key => entry[key] || [];
  return {
    rules: list('rules'),
    modules: list('modules'),
    docs: list('docs'),
    conventions: list('conventions'),
    mcp: list('mcp'),
    hasHooks: list('hooks').length > 0,
  };
}

function mkdirp(dir) {
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
}

function contentOf(file) {
  return fs.existsSync(file) ? fs.readFileSync(file) : null;
}

function sameBytes(left, right) {
  return Boolean(left && right) && left.length === right.length && left.equals(right);
}

function listFiles(dir) {
  const found = [];
  const pending = [dir];
  while (pending.length) {
    const current = pending.pop();
    for (const item of fs.readdirSync(current, { withFileTypes: true })) {
      const itemPath = path.join(current, item.name);
      if (item.isDirectory()) pending.push(itemPath);
      else if (item.isFile()) found.push(itemPath);
    }
  }
  return found;
}

function subfolders(dir) {
  return !fs.existsSync(dir) ? [] : fs.readdirSync(dir, { withFileTypes: true }).filter(e => e.isDirectory()).map(e => e.name);
}

function readJsonOr(file, fallback, parse = JSON.parse) {
  try { return parse(fs.readFileSync(file, 'utf8')); }
  catch { return fallback; }
}

function slashed(file) {
  return path.relative(ROOT, file).split(path.sep).join('/');
}

/**
 * Puts `bytes` at `file` unless the file already holds exactly them. `write` does the actual
 * writing (default: write the bytes). Counts and returns 'added' | 'updated' | 'unchanged'.
 */
function place(file, bytes, write = () => fs.writeFileSync(file, bytes)) {
  const before = contentOf(file);
  if (sameBytes(bytes, before)) {
    counts.unchanged++;
    return 'unchanged';
  }
  if (!DRY) {
    mkdirp(path.dirname(file));
    write();
  }
  const outcome = before === null ? 'added' : 'updated';
  counts[outcome]++;
  return outcome;
}

function announce(outcome, label) {
  if (outcome === 'added') say(`  + added:     ${label}`);
  else if (outcome === 'updated') say(`  ~ updated:     ${label}`);
}

// ── steps that also run for assistants other than Claude Code ──────────────

function currentAssistant() {
  const file = path.join(ROOT, 'trinity-memory', 'project', 'workbench.json');
  const data = readJsonOr(file, null);
  return (data && data.assistant) ?? 'claude-code';
}

function refreshBrain() {
  const library = require('./lib/library');
  const migrated = library.migrateMemory(ROOT, { dryRun: DRY });
  for (const [from, to] of migrated.moved) say(`  ↗ moved:     ${from} → ${to}`);

  const delivered = library.syncDelivered(ROOT, { dryRun: DRY });
  const lines = [
    ['added', f => `  + brain:     ${f}`],
    ['updated', f => `  ~ brain:     ${f}`],
    ['removed', f => `  - brain:     ${f}`],
    ['newer', f => `  ! brain:     ${f} — changed here, kept; Trinity has a newer version`],
  ];
  for (const [key, line] of lines) for (const f of delivered[key]) say(line(f));
}

function startAreas() {
  if (DRY || !kern.ready(ROOT)) return;
  try {
    const outcome = require('./lib/areas-start').supplement(ROOT);
    if (!outcome.ok) throw new Error(outcome.error);
  } catch (err) {
    const t = require('./lib/i18n').forProject(ROOT);
    console.warn(t('ar.start.warning', { error: err.message }));
  }
}

function hooksForAllSystems() {
  if (DRY) return;
  if (!kern.ready(ROOT)) {
    say('  (hooks: after the setup — until then Trinity writes nothing into the project but trinity-install)');
    return;
  }
  try {
    const outcome = require('./lib/hooks').apply(ROOT);
    outcome.touched.forEach(f => say(`  ~ hooks:     ${slashed(f)}`));
    outcome.warnings.forEach(w => say(`  ! hooks:     ${w}`));
  } catch (err) {
    fail(`hooks: ${err.message}`);
    if (settingsSnapshot === null) return;
    fs.writeFileSync(target.settings, settingsSnapshot, 'utf8');
    fail('.claude/settings.json restored as it was — the hooks there keep running. Run sync again once the problem is fixed.');
  }
}

function pointers() {
  let outcome;
  try {
    outcome = require('./lib/pointers').apply(ROOT, { dryRun: DRY });
  } catch (err) {
    fail(`pointers: ${err.message}`);
    return;
  }
  if (outcome.skipped) return;
  outcome.added.forEach(f => say(`  + pointer:   ${f}`));
  outcome.updated.forEach(f => say(`  ~ pointer:   ${f}`));
  outcome.removed.forEach(f => say(`  - pointer:   ${f}`));
  outcome.blocks.forEach(f => say(`  ~ part:      ${f} (trinity:zeiger)`));
  outcome.conflicts.forEach(f => say(`  ! pointer:   ${f} — the project has its own file there, left as it is`));
}

/** Brain › Prompts: tiny files through which each AI system finds a prompt by its name (lib/prompts.js). */
function promptStubs() {
  if (DRY) return;
  const shown = (abs) => path.relative(ROOT, abs).split(path.sep).join('/');
  try {
    const result = require('./lib/prompts').sync(ROOT);
    result.written.forEach(f => say(`  ~ prompt:    ${shown(f)}`));
    result.removed.forEach(f => say(`  - prompt:    ${shown(f)}`));
  } catch (err) {
    console.error(`[sync-skills] prompts: ${err.message}`);
  }
}

// ── skills ──────────────────────────────────────────────────────────────────

/**
 * name → folder. Sources are searched in skillDirs order and the first hit for a name wins.
 * The brain's own skills folder contributes every subfolder; the other sources only folders
 * that actually hold a SKILL.md.
 */
function locateSkills() {
  const found = new Map();
  const brainFolder = path.resolve(source.skills);
  for (const dir of frontmatter.skillDirs(ROOT)) {
    const isBrain = path.resolve(dir) === brainFolder;
    for (const name of subfolders(dir)) {
      if (found.has(name)) continue;
      const folder = path.join(dir, name);
      if (isBrain || fs.existsSync(path.join(folder, 'SKILL.md'))) found.set(name, folder);
    }
  }
  return found;
}

function chooseSkills(located, testTypes) {
  const chosen = [];
  for (const [name, folder] of located) {
    if (!kern.skillAllowed(ROOT, name)) {
      say(`  (left out by trinity-core: ${name})`);
      continue;
    }
    const meta = frontmatter.parseSkillFrontmatter(folder);
    // drafts wait until a person agrees: they stay in the brain and no AI gets them (an older copy is pruned below)
    if (frontmatter.isDraftMeta(meta)) {
      say(`  (draft, not placed: ${name})`);
      continue;
    }
    if (frontmatter.skillMatchesTestTypes(meta, testTypes)) chosen.push(name);
    else say(`  (skipped by test-type filter: ${name} — types: ${JSON.stringify(meta['test-types'])})`);
  }
  return chosen;
}

function pruneSkills(shipped, previous, workspaceOwned) {
  const present = subfolders(target.skills);
  const ours = new Set(previous ? (previous.skills ?? []) : present.filter(n => n.startsWith('trinity-')));
  const keep = new Set(shipped);
  for (const name of present) {
    if (keep.has(name) || workspaceOwned.has(name) || !ours.has(name)) continue;
    if (!DRY) fs.rmSync(path.join(target.skills, name), { recursive: true, force: true });
    counts.removed++;
    say(`  - removed:   .claude/skills/${name}/`);
  }
}

/** SKILL.md text for the AI's copy: the "Nutzt" part and the skill's hook notes are added. */
function decoratedSkillText(name, file, picks) {
  const { hasHooks, ...uses } = picks;
  const withUses = require('./lib/skills').copyText2(ROOT, fs.readFileSync(file, 'utf8'), uses);
  return Buffer.from(require('./lib/hooks').skillText(ROOT, name, withUses), 'utf8');
}

function needsDecoration(picks) {
  return picks.hasHooks || ['rules', 'modules', 'docs', 'conventions', 'mcp'].some(k => picks[k].length > 0);
}

function mirrorSkill(name, from) {
  const into = path.join(target.skills, name);
  const sourceFiles = listFiles(from);
  const wanted = new Set(sourceFiles.map(f => path.relative(from, f)));

  if (fs.existsSync(into)) {
    for (const stale of listFiles(into)) {
      const rel = path.relative(into, stale);
      if (wanted.has(rel)) continue;
      if (!DRY) fs.unlinkSync(stale);
      counts.removed++;
      say(`  - removed:   .claude/skills/${name}/${rel}`);
    }
  }

  const picks = picksFor(name);
  const decorate = needsDecoration(picks);
  for (const file of sourceFiles) {
    const rel = path.relative(from, file);
    const dest = path.join(into, rel);
    let outcome;
    if (rel === 'SKILL.md') {
      const aiSync = require('./lib/ai-sync');
      const bytes = decorate ? decoratedSkillText(name, file, picks) : fs.readFileSync(file);
      const text = bytes.toString('utf8');
      // changed at the AI since Trinity wrote it: it waits in the Abgleich (lib/ai-sync.js)
      if (aiSync.hold(ROOT, 'skills', dest, text)) { say(`  ! held:      .claude/skills/${name}/${rel} (changed at the AI — see Abgleich)`); continue; }
      mkdirp(path.dirname(dest));
      outcome = place(dest, bytes, () => (decorate ? fs.writeFileSync(dest, bytes) : fs.copyFileSync(file, dest)));
      if (!DRY) aiSync.wrote(ROOT, dest, text, { here: true });
    } else {
      // plain copy (keeps file modes); the folder is created even on a dry run, as before
      mkdirp(path.dirname(dest));
      outcome = place(dest, fs.readFileSync(file), () => fs.copyFileSync(file, dest));
    }
    announce(outcome, `.claude/skills/${name}/${rel}`);
  }
}

// ── agents (rendered per AI) ────────────────────────────────────────────────

function agentFile(name) {
  return path.join(target.agents, `${name}.md`);
}

function pruneAgents(shipped, previouslyOwned, workspaceOwned) {
  for (const name of previouslyOwned) {
    if (shipped[name] || workspaceOwned.has(name)) continue;
    const file = agentFile(name);
    if (!fs.existsSync(file)) continue; // already gone
    if (!DRY) fs.unlinkSync(file);
    counts.removed++;
    say(`  - removed:   .claude/agents/${name}.md`);
  }
}

function writeAgent(name, agent) {
  const aiSync = require('./lib/ai-sync');
  const label = `.claude/agents/${name}.md`;
  const file = agentFile(name);
  const rendered = buildAgentFile(agent, 'claude-code', w => say(`  ! ${name}: ${w}`));
  const text = require('./lib/hooks').agentText(ROOT, name, rendered);
  const bytes = Buffer.from(text, 'utf8');
  const before = contentOf(file);

  if (sameBytes(bytes, before)) {
    counts.unchanged++;
    if (!DRY) aiSync.wrote(ROOT, file, text);
    return;
  }
  // the AI edited its copy since Trinity last wrote it: leave it for the AI merge (lib/ai-sync.js)
  if (aiSync.hold(ROOT, 'agents', file, text)) {
    say(`  ! held:      ${label} (changed at the AI — the sync merges it)`);
    return;
  }
  if (!DRY) {
    mkdirp(target.agents);
    fs.writeFileSync(file, bytes);
    aiSync.wrote(ROOT, file, text);
  }
  const outcome = before ? 'updated' : 'added';
  counts[outcome]++;
  announce(outcome, label);
}

/** Returns the names Trinity now owns in .claude/agents. */
function syncAgents(testTypes, previous, workspace) {
  const shipped = loadAllAgents(source.agents, testTypes);
  // a draft agent is not rendered, nor is a helper switched off under Einstellungen › trinity-core › Startklar;
  // whatever copy an earlier run left is pruned below
  for (const [name, agent] of Object.entries(shipped)) {
    let skipWhy = null;
    if (frontmatter.isDraftMeta(agent.meta)) skipWhy = 'draft, not placed';
    else if (!kern.agentAllowed(ROOT, name)) skipWhy = 'left out by trinity-core';
    if (!skipWhy) continue;
    say(`  (${skipWhy}: ${name})`);
    delete shipped[name];
  }

  const previouslyOwned = new Set(previous?.agents ?? []);
  const workspaceOwned = new Set(workspace.agents ?? []);
  pruneAgents(shipped, previouslyOwned, workspaceOwned);

  const installed = [];
  for (const [name, agent] of Object.entries(shipped)) {
    if (workspaceOwned.has(name)) continue;
    if (!previouslyOwned.has(name) && fs.existsSync(agentFile(name))) {
      say(`  ! kept:      .claude/agents/${name}.md (the project's own — Trinity's version not installed)`);
      continue;
    }
    writeAgent(name, agent);
    installed.push(name);
  }
  return installed;
}

// ── settings ────────────────────────────────────────────────────────────────

function readCurrentSettings() {
  if (!fs.existsSync(target.settings)) return null;
  try {
    settingsSnapshot = fs.readFileSync(target.settings, 'utf8');
    return parseJson(settingsSnapshot);
  } catch {
    fail('.claude/settings.json is not valid JSON — left untouched, fix it and re-run.');
    process.exit(1);
  }
}

/** Merges the shipped settings into .claude/settings.json; returns what was shipped (or null). */
function syncSettings(previous) {
  if (!fs.existsSync(source.settings)) return null;
  const shipped = parseJson(fs.readFileSync(source.settings, 'utf8'));
  mkdirp(target.dir);
  const current = readCurrentSettings();

  // Before the manifest existed each sync replaced the file with the shipped copy, so the
  // shipped settings stand in for "what Trinity wrote last time".
  const lastWritten = previous ? (previous.settings ?? null) : shipped;

  const edited = current && !deepEqual(current, shipped);
  if (!previous && edited && !fs.existsSync(target.backup)) {
    if (!DRY) fs.copyFileSync(target.settings, target.backup);
    say('  + backup:    .claude/settings.backup.json (first merge — your previous file, just in case)');
  }

  const merged = mergeSettings(current, lastWritten, shipped);
  if (current !== null && deepEqual(current, merged)) {
    counts.unchanged++;
    return shipped;
  }
  if (!DRY) fs.writeFileSync(target.settings, JSON.stringify(merged, null, 2) + '\n', 'utf8');
  counts[current ? 'updated' : 'added']++;
  say(current ? '  ~ merged:     .claude/settings.json' : '  + added:     .claude/settings.json');
  return shipped;
}

// ── run ─────────────────────────────────────────────────────────────────────

function recordOwnership(skills, agents, settings) {
  if (DRY) return;
  mkdirp(target.dir);
  const manifest = {
    note: 'Kept by trinity sync-skills: the things Trinity put here. Please leave this file alone.',
    skills,
    agents,
    settings,
  };
  fs.writeFileSync(target.manifest, JSON.stringify(manifest, null, 2) + '\n', 'utf8');
}

function summary() {
  say('');
  if (DRY) say('[sync-skills] DRY RUN — no files written');
  const { added, updated, removed, unchanged } = counts;
  say(`[sync-skills] done — ${added} added, ${updated} updated, ${removed} removed, ${unchanged} unchanged`);
  if (added + updated + removed === 0) say('[sync-skills] .claude/ is already in sync.');
}

function main() {
  refreshBrain();
  require('./lib/rules').syncKern(ROOT, { dry: DRY });
  if (kern.ready(ROOT)) require('./lib/agent-files').syncRules(ROOT, { dry: DRY });

  // .claude/ belongs to Claude Code. Other assistants get their skills from
  // apply-workspaces.js (.cursor/rules, a single file, …); only the shared steps run here.
  const assistant = currentAssistant();
  if (assistant !== 'claude-code') { // not Claude Code: shared steps only
    startAreas();
    hooksForAllSystems();
    pointers();
    promptStubs();
    say(`[sync-skills] assistant is "${assistant}" — engine skills for this assistant`);
    say('[sync-skills] are deployed by apply-workspaces.js. Nothing to do (.claude/ is Claude Code only).');
    process.exit(0);
  }

  if (!fs.existsSync(source.skills)) {
    fail(`source missing: ${source.skills}`);
    process.exit(1);
  }
  mkdirp(target.skills);

  const testTypes = frontmatter.loadActiveTestTypes(ROOT);
  const previous = readJsonOr(target.manifest, null, parseJson);
  const workspace = readJsonOr(target.waManifest, { skills: [] });

  const located = locateSkills();
  const skills = chooseSkills(located, testTypes);
  pruneSkills(skills, previous, new Set(workspace.skills ?? []));
  for (const name of skills) mirrorSkill(name, located.get(name));

  const agents = syncAgents(testTypes, previous, workspace);
  const settings = syncSettings(previous);

  hooksForAllSystems();
  pointers();
  startAreas();

  recordOwnership(skills, agents, settings);
  summary();
}

main();
