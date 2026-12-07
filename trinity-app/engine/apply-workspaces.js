#!/usr/bin/env node
'use strict';

/**
 * apply-workspaces.js — install the cached work areas into the project's AI assistant
 *
 * Input:  every active entry of workbench.json → workAreas, already fetched by
 *         resolve-workspaces.js into .cache/sources/<name>@<ref>/.
 * Target: the assistant named in workbench.json → "assistant" (claude-code when unset).
 *
 *   host          where things go
 *   ───────────   ─────────────────────────────────────────────────────────────────
 *   claude-code   .claude/skills/<n>/SKILL.md, .claude/conventions/, .claude/agents/,
 *                 .mcp.json, and a marked part in CLAUDE.md
 *   cursor        one .mdc rule per skill/agent plus conventions.mdc in .cursor/rules/,
 *                 instructions in .cursorrules
 *   copilot       everything in .github/copilot-instructions.md, agents as
 *                 .github/agents/<n>.agent.md
 *   windsurf      everything in .windsurfrules (agents as "roles")
 *   openclaw      everything in the OpenClaw system file (AGENTS.md unless moved)
 *   other         everything in ai-assistant/instructions.md
 *
 * Layout of a cached area (all folders optional):
 *   skills/<n>/SKILL.md, conventions/*.md, instructions/fragment.md (or the older
 *   claudemd/fragment.md), mcps/*.json (Claude Code only), agents/<n>.md (lib/agents.js).
 *   A bundle.json listing "specializations" splits the area into shared/ plus one folder
 *   per specialization; only the active ones are read.
 *
 * Ownership: inside an instruction file this script only ever rewrites the span between the
 * <!-- trinity:workspaces --> markers. Inside .cursor/rules/, .claude/ and .github/agents/ it
 * only removes what its own manifest says it wrote earlier.
 *
 * Usage: node trinity-app/engine/apply-workspaces.js   (run from the project root)
 */

const fs = require('node:fs');
const path = require('node:path');
const { loadActiveTestTypes, skillDirs, collectEngineSkills, isDraftMeta } = require('./lib/skill-frontmatter');
const { loadAllAgents, buildAgentFile, agentOutputPath, agentAsMarkdownSection } = require('./lib/agents');
const projectPaths = require('./lib/paths').paths;
const sharing = require('./lib/sharing.js');

const HERE = process.cwd();
const at = (...segs) => path.join(HERE, ...segs);

// memoryDir from trinity.config.json is respected through lib/paths.
const LOC = {
  workbench:     projectPaths(HERE).workbenchFile,
  sources:       at('.cache', 'sources'),
  claude:        at('.claude'),
  claudeLedger:  at('.claude', '.wa-manifest.json'),
  claudeMd:      at('CLAUDE.md'),
  mcpConfig:     at('.mcp.json'),
  cursorRules:   at('.cursor', 'rules'),
  cursorLedger:  at('.cursor', '.trinity-rules.json'),
  cursorMain:    at('.cursorrules'),
  copilotMain:   at('.github', 'copilot-instructions.md'),
  copilotLedger: at('.github', '.trinity-agents.json'),
  windsurfMain:  at('.windsurfrules'),
  genericMain:   at('ai-assistant', 'instructions.md'),
};

const PART_OPEN = '<!-- trinity:workspaces (verwaltet von Trinity, nicht von Hand ändern) -->';
const PART_CLOSE = '<!-- /trinity:workspaces -->';

// ── small file utilities ─────────────────────────────────────────────────────

const pretty = value => JSON.stringify(value, null, 2) + '\n';

function jsonOr(file, fallback) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return fallback; }
}

function textOrNull(file) {
  return fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : null;
}

function entriesOf(dir) {
  return fs.existsSync(dir) ? fs.readdirSync(dir) : [];
}

function put(file, text) {
  const parent = path.dirname(file);
  fs.mkdirSync(parent, { recursive: true });
  fs.writeFileSync(file, text, { encoding: 'utf8' });
}

const sourceDirName = area => `${area.name.split('/').join('-')}@${area.ref}`;
const count = obj => Object.keys(obj).length;
const relToProject = f => path.relative(HERE, f);

/** A Cursor rule file: front matter with description/alwaysApply, then the body. */
const cursorRule = (description, always, body) =>
  `---\ndescription: ${description}\nalwaysApply: ${always}\n---\n\n${body}`;

// ── reading one cached area ──────────────────────────────────────────────────

/** The folders of an area that count: the whole cache, or shared/ + the active specializations. */
function contentFolders(cacheDir, bundle, activeSpecs) {
  const specs = bundle.specializations;
  if (!specs) return [cacheDir];
  const wanted = ['shared', ...specs.filter(s => activeSpecs.includes(s))];
  return wanted.map(sub => path.join(cacheDir, sub)).filter(dir => fs.existsSync(dir));
}

/** Read one content folder of an area into the shared haul. */
function harvest(folder, areaName, haul, testTypes) {
  const skillRoot = path.join(folder, 'skills');
  for (const name of entriesOf(skillRoot)) {
    const file = path.join(skillRoot, name, 'SKILL.md');
    if (fs.existsSync(file)) haul.skills[name] = file;
  }

  const convRoot = path.join(folder, 'conventions');
  for (const file of entriesOf(convRoot).filter(f => f.endsWith('.md'))) {
    haul.conventions[file] = path.join(convRoot, file);
  }

  const roles = require('./lib/agent-roles');
  for (const [name, agent] of Object.entries(loadAllAgents(path.join(folder, 'agents'), testTypes))) {
    if (roles.isOff(HERE, name)) continue; // switched off under Einstellungen › Agents
    if (haul.agents[name]) haul.warnings.push(`Agent conflict: "${name}" will be overwritten`);
    haul.agents[name] = agent;
  }

  const mcpRoot = path.join(folder, 'mcps');
  for (const file of entriesOf(mcpRoot).filter(f => f.endsWith('.json'))) {
    Object.assign(haul.mcp, JSON.parse(fs.readFileSync(path.join(mcpRoot, file), 'utf8')));
  }

  // instructions/ is the current folder name; claudemd/ is what older areas used
  const fragment = ['instructions', 'claudemd']
    .map(dir => path.join(folder, dir, 'fragment.md'))
    .find(f => fs.existsSync(f));
  if (fragment) haul.fragments.push({ wa: areaName, content: fs.readFileSync(fragment, 'utf8') });
}

/**
 * Non-Claude hosts don't get Trinity's own skills/agents from sync-skills.js (that one fills the
 * Claude-only .claude/ copy), so they ride along here. On a name clash Trinity's version wins.
 */
function addEngineContent(haul, assistant, testTypes) {
  const engineSkills = collectEngineSkills(skillDirs(HERE), loadActiveTestTypes(HERE));
  for (const [name, file] of Object.entries(engineSkills)) {
    if (haul.skills[name]) haul.warnings.push(`Engine skill "${name}" also provided by a work area — keeping the engine version`);
    haul.skills[name] = file;
  }
  console.log(`+  engine skills folded in: ${count(engineSkills)} (assistant: ${assistant})`);

  // the agents folder as configured — it need not sit next to the skills folder
  for (const [name, agent] of Object.entries(loadAllAgents(projectPaths(HERE).agentsDir, testTypes))) {
    if (isDraftMeta(agent.meta)) continue; // drafts stay out until someone approves them
    if (haul.agents[name]) haul.warnings.push(`Engine agent "${name}" also provided by a work area — keeping the engine version`);
    haul.agents[name] = agent;
  }
}

// ── the marked part inside an instruction file ───────────────────────────────

/** Older runs wrote each fragment as a "<!-- WA: name -->" block (up to the next block or part). */
const stripWaBlocks = text =>
  text.replace(/\r?\n?<!-- WA: .+ -->[^]*?(?=\r?\n?<!-- WA:|<!-- trinity:|$)/g, '');

/** Older runs wrote single-file hosts whole; that output reaches up to the first Trinity part. */
function stripWholeFile(text) {
  const legacyHeading = /^\s*# (?:Project Instructions|Available Skills|Conventions|Agent roles)\b/;
  if (!legacyHeading.test(text)) return text;
  const firstPart = text.indexOf('<!-- trinity:');
  return firstPart < 0 ? '' : text.slice(firstPart);
}

const wrapPart = body => `${PART_OPEN}\n${body.trim()}\n${PART_CLOSE}`;

/** Tidy a file whose part was just taken out: no runs of blank lines, one final newline. */
function tidyAfterRemoval(text, eol) {
  if (!text.trim()) return '';
  return text.replace(/(\r?\n){3,}/g, eol + eol).replace(/\s+$/, '') + eol;
}

/**
 * Set the work-area part of `file` to `body`: swap it in place when the markers exist,
 * otherwise append it (after `stripLegacy` has removed what older versions left).
 * An empty body takes the part out. Nothing outside the markers is changed.
 */
function setPart(file, body, stripLegacy) {
  const before = textOrNull(file);
  if (before === null && !body) return;
  const current = before ?? '';
  const eol = /\r\n/.test(current) ? '\r\n' : '\n'; // keep the file's own line endings
  const block = body ? wrapPart(body).split(/\r?\n/).join(eol) : '';

  const from = current.indexOf(PART_OPEN);
  const to = from < 0 ? -1 : current.indexOf(PART_CLOSE, from);
  let after;
  if (to >= 0) {
    after = current.slice(0, from) + block + current.slice(to + PART_CLOSE.length);
  } else {
    const kept = stripLegacy(current);
    if (!body) after = kept;
    else {
      const lead = kept.trimEnd();
      after = (lead ? lead + eol + eol : '') + block + eol;
    }
  }
  if (!body) after = tidyAfterRemoval(after, eol);
  if (after !== current) put(file, after);
}

/** The work-area fragments, each introduced by the area it belongs to. */
const fragmentBody = fragments =>
  fragments.map(({ wa, content }) => `<!-- WA: ${wa} -->\n${content.trim()}`).join('\n\n');

/** Where the main assistant keeps its instructions. */
function primaryFile(assistant) {
  switch (assistant) {
    case 'claude-code': return LOC.claudeMd;
    case 'cursor':      return LOC.cursorMain;
    case 'copilot':     return LOC.copilotMain;
    case 'windsurf':    return LOC.windsurfMain;
    case 'openclaw':    return require('./lib/agent-files').systemFile(HERE, 'openclaw');
    default:            return LOC.genericMain;
  }
}

/**
 * Copy the part into every further instruction file Trinity maintains (lib/agent-files.js).
 * Cursor's entry is a rules folder: there the part gets its own always-on rule file, unless
 * Cursor is the main host (then .cursorrules already has it). → number of files changed
 */
function spreadToSecondaryFiles(assistant, body) {
  const skip = path.resolve(primaryFile(assistant));
  let touched = 0;
  for (const file of require('./lib/agent-files').instructionFiles(HERE)) {
    if (path.resolve(file) === skip) continue;

    if (file.endsWith('.mdc')) {
      if (assistant === 'cursor') continue;
      const ruleFile = path.join(path.dirname(file), 'trinity-workspaces.mdc');
      const existing = textOrNull(ruleFile);
      if (!body) {
        if (existing !== null) { fs.unlinkSync(ruleFile); touched++; }
        continue;
      }
      const wanted = cursorRule('Work areas of this project', true, wrapPart(body) + '\n');
      if (existing !== wanted) { put(ruleFile, wanted); touched++; }
      continue;
    }

    const was = textOrNull(file);
    setPart(file, body, stripWaBlocks);
    if (textOrNull(file) !== was) touched++;
  }
  return touched;
}

// ── agents ───────────────────────────────────────────────────────────────────

/**
 * Write the agents as native files of `host`. Files written on an earlier run that are no longer
 * shipped are deleted; a file someone else put there is left alone (with a warning). → names written
 */
function placeAgents(agents, host, ownedBefore, warnings) {
  for (const gone of ownedBefore.filter(n => !agents[n])) {
    fs.rmSync(agentOutputPath(HERE, host, gone), { force: true });
  }
  const placed = [];
  for (const name of Object.keys(agents)) {
    const agent = agents[name];
    const target = agentOutputPath(HERE, host, name);
    const foreign = fs.existsSync(target) && !ownedBefore.includes(name);
    if (foreign) {
      warnings.push(`Agent "${name}": ${relToProject(target)} exists and was not written by a work area — not overwritten`);
      continue;
    }
    put(target, buildAgentFile(agent, host, msg => warnings.push(`Agent "${name}": ${msg}`)));
    placed.push(name);
  }
  if (placed.length || ownedBefore.length) console.log(`  Agents:       ${placed.length}`);
  return placed;
}

/** For hosts without subagents: the agents as a "roles" chapter of the instructions. */
function rolesChapter(agents, hostLabel, warnings) {
  const list = Object.values(agents);
  if (!list.length) return [];
  warnings.push(`${hostLabel} has no subagents — ${list.length} agent(s) folded into the instructions as roles`);
  return [
    '\n# Agent roles\n',
    '> This assistant has no subagents. Take on a role when the task matches it.\n',
    ...list.map(agentAsMarkdownSection),
  ];
}

// ── hosts ────────────────────────────────────────────────────────────────────

function toClaudeCode(haul) {
  const { skills, conventions, agents, mcp, fragments, warnings } = haul;
  const skillHome = path.join(LOC.claude, 'skills');
  const convHome = path.join(LOC.claude, 'conventions');
  fs.mkdirSync(LOC.claude, { recursive: true });

  // clear out what the last run installed; Trinity's own skills (sync-skills.js) stay
  const ledger = jsonOr(LOC.claudeLedger, null) ?? { skills: [], conventions: [] };
  for (const name of ledger.skills) fs.rmSync(path.join(skillHome, name), { recursive: true, force: true });
  for (const name of ledger.conventions) fs.rmSync(path.join(convHome, name), { force: true });

  Object.keys(skills).forEach(name => {
    const folder = path.join(skillHome, name);
    fs.mkdirSync(folder, { recursive: true });
    fs.copyFileSync(skills[name], path.join(folder, 'SKILL.md'));
  });
  console.log(`\n  Skills:       ${count(skills)}`);

  if (count(conventions)) fs.mkdirSync(convHome, { recursive: true });
  Object.keys(conventions).forEach(name => fs.copyFileSync(conventions[name], path.join(convHome, name)));
  console.log(`  Conventions:  ${count(conventions)}`);

  const agentNames = placeAgents(agents, 'claude-code', ledger.agents ?? [], warnings);
  put(LOC.claudeLedger, pretty({ skills: Object.keys(skills), conventions: Object.keys(conventions), agents: agentNames }));

  if (count(mcp)) {
    const config = fs.existsSync(LOC.mcpConfig)
      ? JSON.parse(fs.readFileSync(LOC.mcpConfig, 'utf8'))
      : { mcpServers: {} };
    config.mcpServers = Object.assign({}, config.mcpServers, mcp);
    fs.writeFileSync(LOC.mcpConfig, pretty(config), 'utf8');
    console.log(`  MCPs:         ${count(mcp)}`);
  }

  setPart(LOC.claudeMd, fragmentBody(fragments), stripWaBlocks);
  if (fragments.length) console.log(`  CLAUDE.md:    ${fragments.length} fragment(s)`);
}

function toCursor(haul) {
  const { skills, conventions, agents, fragments, warnings } = haul;
  // Only the rule files listed in our ledger are ours; trinity-*.mdc parts and the project's
  // own rules live in the same folder and are never touched.
  const ownedBefore = jsonOr(LOC.cursorLedger, {}).rules ?? [];
  for (const file of ownedBefore) fs.rmSync(path.join(LOC.cursorRules, path.basename(file)), { force: true });
  fs.mkdirSync(LOC.cursorRules, { recursive: true });

  const written = [];
  const emit = (file, text) => {
    fs.writeFileSync(path.join(LOC.cursorRules, file), text, 'utf8');
    written.push(file);
  };

  for (const name of Object.keys(skills)) {
    const text = fs.readFileSync(skills[name], 'utf8');
    const described = /^description:\s*(.+)$/m.exec(text);
    emit(`${name}.mdc`, cursorRule(described ? described[1].trim() : name, false, text));
  }
  console.log(`\n  Skills → .cursor/rules/:  ${count(skills)}`);

  // no subagents in Cursor: every agent turns into a rule the model pulls in on demand
  const agentList = Object.values(agents);
  for (const agent of agentList) {
    emit(`agent-${agent.name}.mdc`, cursorRule(agent.meta.description ?? agent.name, false, agentAsMarkdownSection(agent)));
  }
  if (agentList.length) {
    warnings.push(`Cursor has no subagents — ${agentList.length} agent(s) delivered as rules (agent-*.mdc)`);
    console.log(`  Agents → .cursor/rules/:  ${agentList.length}`);
  }

  if (count(conventions)) {
    const joined = Object.entries(conventions)
      .map(([title, file]) => '# ' + title + '\n\n' + fs.readFileSync(file, 'utf8'))
      .join('\n\n---\n\n');
    emit('conventions.mdc', cursorRule('Project conventions and coding standards', true, joined));
    console.log(`  Conventions:  ${count(conventions)} → conventions.mdc`);
  }

  if (written.length || ownedBefore.length) {
    fs.writeFileSync(LOC.cursorLedger, pretty({
      note: 'Written by trinity apply-workspaces — rules Trinity installed in .cursor/rules/. Do not edit.',
      rules: written,
    }), 'utf8');
  }

  setPart(LOC.cursorMain, fragmentBody(fragments), stripWaBlocks);
  if (fragments.length) console.log(`  .cursorrules: ${fragments.length} fragment(s)`);
}

/** Hosts that read a single file: instructions, skills, conventions (and roles) in one part. */
function toSingleFile(haul, target, roles) {
  const { skills, conventions, fragments } = haul;
  const chunks = [];
  if (fragments.length) chunks.push('# Project Instructions\n', ...fragments.map(f => f.content));
  if (count(skills)) {
    chunks.push('\n# Available Skills\n', '> Invoke a skill by describing the task in its trigger phrases.\n');
    for (const src of Object.values(skills)) chunks.push(`\n---\n\n${fs.readFileSync(src, 'utf8')}`);
  }
  if (count(conventions)) {
    chunks.push('\n# Conventions\n');
    for (const [name, src] of Object.entries(conventions)) chunks.push(`\n## ${name}\n\n${fs.readFileSync(src, 'utf8')}`);
  }
  chunks.push(...roles);

  setPart(target, chunks.join('\n'), stripWholeFile);
  console.log(`\n  Skills:       ${count(skills)}`);
  console.log(`  Conventions:  ${count(conventions)}`);
  console.log(`  Output:       ${relToProject(target)}`);
}

function toCopilot(haul) {
  toSingleFile(haul, LOC.copilotMain, []);
  // .github/agents/ also holds the project's own agents, hence a ledger of ours
  const ownedBefore = jsonOr(LOC.copilotLedger, {}).agents ?? [];
  const placed = placeAgents(haul.agents, 'copilot', ownedBefore, haul.warnings);
  if (placed.length || ownedBefore.length) {
    put(LOC.copilotLedger, pretty({
      note: 'Maintained by trinity apply-workspaces: the agents it placed in .github/agents/. Leave this file alone.',
      agents: placed,
    }));
  }
}

const HOSTS = {
  'claude-code': toClaudeCode,
  cursor: toCursor,
  copilot: toCopilot,
  windsurf: haul => toSingleFile(haul, LOC.windsurfMain, rolesChapter(haul.agents, 'Windsurf', haul.warnings)),
  openclaw: haul => toSingleFile(haul, require('./lib/agent-files').systemFile(HERE, 'openclaw'),
    rolesChapter(haul.agents, 'OpenClaw', haul.warnings)),
};
const toGeneric = haul =>
  toSingleFile(haul, LOC.genericMain, rolesChapter(haul.agents, 'This assistant', haul.warnings));

// ── after the host: the other Trinity sections ───────────────────────────────

/** The instruction files were just rewritten; let each section module put its part back. */
function resyncSections() {
  const sections = [
    ['./lib/flows',     'updateInstructionFiles', 'Abläufe', '  Abläufe:      '],
    ['./lib/languages', 'syncInstructions',       'Sprache', '  Sprache:      '],
    ['./lib/assets-ai', 'syncInstructions',       'Assets',  '  Assets:       '],
  ];
  for (const [mod, fn, label, prefix] of sections) {
    try {
      const changed = require(mod)[fn](HERE);
      if (changed.length) console.log(`${prefix}Abschnitt erneuert in ${changed.map(relToProject).join(', ')}`);
    } catch (e) {
      console.log(`⚠  ${label}: ${e.message}`);
    }
  }
}

// ── main ─────────────────────────────────────────────────────────────────────

function main() {
  if (!fs.existsSync(LOC.workbench)) {
    console.error(`workbench.json not found: ${LOC.workbench}`);
    process.exit(1);
  }
  const workbench = JSON.parse(fs.readFileSync(LOC.workbench, 'utf8'));
  const declared = workbench.workAreas ?? [];

  // areas declined under Einstellungen › Teilen stay in the project but not on this machine
  const declined = sharing.loadPersonalSettings(HERE).skipAreas;
  declared.filter(a => declined.includes(a.name))
    .forEach(a => console.log(`⊘  ${a.name} (not for you — Einstellungen › Teilen)`));
  const active = declared.filter(a => a.status !== 'disabled' && !declined.includes(a.name));
  // remembered so the workbench notices when a pull brings a new area or version
  const remember = () => sharing.markAreasInstalled(HERE, active.map(({ name, ref }) => ({ name, ref })));

  const assistant = workbench.assistant || 'claude-code';
  console.log(`AI assistant: ${assistant}`);
  if (!active.length) {
    console.log('No work area is active, so there is nothing to install.');
    remember();
    return;
  }

  const testTypes = loadActiveTestTypes(HERE);
  const specs = workbench.activeSpecializations ?? [];
  const haul = { skills: {}, conventions: {}, agents: {}, mcp: {}, fragments: [], warnings: [] };

  for (const area of active) {
    const cacheDir = path.join(LOC.sources, sourceDirName(area));
    if (!fs.existsSync(cacheDir)) {
      console.error(`Cache missing for ${area.name} — run resolve-workspaces.js first`);
      process.exit(1);
    }
    const bundleText = textOrNull(path.join(cacheDir, 'bundle.json'));
    const bundle = bundleText === null ? {} : JSON.parse(bundleText);
    for (const folder of contentFolders(cacheDir, bundle, specs)) harvest(folder, area.name, haul, testTypes);
    console.log(`✓  ${area.name}@${area.ref}`);
  }

  // Claude Code gets Trinity's own skills from sync-skills.js, which keeps .wa-manifest clean
  if (assistant !== 'claude-code') addEngineContent(haul, assistant, testTypes);

  (HOSTS[assistant] ?? toGeneric)(haul);

  // the other AIs switched on and extra files (Einstellungen › PFC) receive the fragments as well
  try {
    const n = spreadToSecondaryFiles(assistant, fragmentBody(haul.fragments));
    if (n) console.log(`  Andere KIs:   Arbeitsbereiche in ${n} weitere(n) Datei(en)`);
  } catch (e) {
    console.log(`⚠  Andere KIs: ${e.message}`);
  }

  if (haul.warnings.length) {
    console.log('\n⚠  Please check:');
    for (const w of haul.warnings) console.log(`   ${w}`);
  }

  resyncSections();
  remember();
  console.log('\n✅ apply-workspaces finished');
}

function runOrExit() {
  try {
    main();
  } catch (problem) {
    console.error(`\n${problem.message}`);
    process.exitCode = 1;
  }
}

runOrExit();
