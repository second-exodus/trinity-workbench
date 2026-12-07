'use strict';

/**
 * agents.js — subagent definitions, written once in a host-neutral form and
 * translated into whatever file each AI host understands.
 *
 * A source lives at <root>/agents/<name>.md and looks like:
 *
 *   ---
 *   name: test-writer
 *   description: Writes Playwright tests from a spec.md   <- one line
 *   test-types: ["ui", "api"]                              <- filtered like skills
 *   uses-skills: [trinity-generate-tests]                  <- required + preloaded skills
 *   tools: [read, edit, bash, search]                      <- neutral names (TOOL_MAP)
 *   delegates: [planner, coder]                            <- Delegierte: who it may pass work on to
 *   delegate-sessions: {coder: fixed}                      <- per delegate new | last | fixed (default new; lib/delegates.js)
 *   model: inherit
 *   ---
 *   <the agent's prompt>
 *
 * sync-skills.js renders the engine's own agents into .claude/agents/;
 * apply-workspaces.js renders work-area agents for the project's host.
 * The host details were last checked on 2026-10-01 (docs/bundle-structure.md,
 * section "Agents").
 */

const fs = require('node:fs');
const path = require('node:path');
const frontmatter = require('./skill-frontmatter');

// For every host: neutral capability → the tool names that grant it there.
// Claude Code wants its literal tool names; Copilot understands the shared
// aliases that VS Code, the CLI and GitHub.com all accept. MCP tools
// (`mcp:<server>[/<tool>]`) are translated separately in mapTools().
const TOOL_MAP = {
  'claude-code': {
    read: ['Read'], edit: ['Edit', 'Write'], bash: ['Bash'], search: ['Grep', 'Glob'],
    web: ['WebFetch', 'WebSearch'], agent: ['Agent'], skill: ['Skill'],
  },
  copilot: {
    read: ['read'], edit: ['edit'], bash: ['execute'], search: ['search'],
    web: ['web'], agent: ['agent'],
    skill: [], // Copilot finds skills by itself; there is nothing to grant
  },
};

const MCP_REF = /^mcp:([^/]+)(?:\/(.+))?$/;

/** Host-specific spelling of an MCP grant (whole server or a single tool). */
function mcpGrant(host, server, tool) {
  const safeTool = tool ? tool.replace(/[^\w.-]/g, '_') : '';
  if (host !== 'claude-code') return `${server}/${safeTool || '*'}`;
  return `mcp__${server.replace(/[^\w-]/g, '_')}__${safeTool || '.*'}`;
}

/**
 * Translate neutral tool names into the host's names, without duplicates.
 * Names the host table does not know are passed to `warn` and skipped.
 */
function translateToolNames(neutral, host, warn = function ignore() {}) {
  const known = TOOL_MAP[host];
  const granted = new Set();
  for (const name of neutral) {
    const ref = MCP_REF.exec(name);
    if (ref) {
      granted.add(mcpGrant(host, ref[1], ref[2]));
      continue;
    }
    if (!known[name]) {
      warn(`unknown tool "${name}" — skipped (known: ${Object.keys(known).join(', ')}, mcp:<server>)`);
      continue;
    }
    for (const hostName of known[name]) granted.add(hostName);
  }
  return Array.from(granted);
}

/** Load one source file as { name, meta, body, file }; the name defaults to the file name. */
function loadAgentFile(source) {
  const parsed = frontmatter.parseFrontmatterText(fs.readFileSync(source, 'utf8'));
  const name = parsed.meta.name || path.basename(source, '.md');
  return { name, meta: parsed.meta, body: parsed.body, file: source };
}

const isAgentFileName = (fileName) => fileName.endsWith('.md') && !fileName.startsWith('_');

/**
 * Gather the agents in `dir` that apply to the active test types, keyed by
 * name. Markdown without front matter (READMEs, notes) is ignored, as are
 * files starting with an underscore (templates).
 */
function loadAllAgents(folder, wantedTypes = ['*']) {
  const byName = {};
  if (!folder || !fs.existsSync(folder)) return byName;
  const files = fs.readdirSync(folder, { withFileTypes: true })
    .filter((d) => d.isFile() && isAgentFileName(d.name));
  for (const d of files) {
    const agent = loadAgentFile(path.join(folder, d.name));
    const hasFrontmatter = Object.keys(agent.meta).length > 0;
    if (hasFrontmatter && frontmatter.skillMatchesTestTypes(agent.meta, wantedTypes)) byName[agent.name] = agent;
  }
  return byName;
}

function toYamlList(items) {
  return '[' + items.map((item) => JSON.stringify(item)).join(', ') + ']';
}

// Leave a scalar bare unless YAML would misread it (": ", " #", or a
// reserved first character) — then emit it double-quoted.
function toYamlScalar(text) {
  const risky = /: | #|^[\[\]{}&*!|>'"%@`,?:-]/.test(text);
  return risky ? JSON.stringify(text) : text;
}

/**
 * Tool list for an agent that has Delegierte (lib/delegates.js). Only used when
 * the agent lists its tools at all: without a tools line every tool is
 * available, and writing one here would silently remove the rest.
 *
 * Delegates started fresh ('new') are real subagents of the host:
 *   claude-code  `Agent(a, b)` replaces the bare Agent grant and acts as an
 *                allowlist (honoured for `claude --agent` main threads; inside a
 *                subagent it is ignored, which is why the prompt repeats it)
 *   copilot      the plain `agent` tool; the names go into the `agents` field
 * Delegates kept in their last or a fixed session are reached through the
 * trinity MCP server (trinity_tool delegate), so that grant is added for them.
 */
function toolsWithDelegates(meta, host, deleg, warn) {
  const D = require('./delegates');
  const startedFresh = deleg.delegates.filter((who) => D.modeOf(deleg, who) === 'new');
  const needsTrinity = deleg.delegates.some((who) => D.modeOf(deleg, who) !== 'new');
  const base = meta.tools.filter((t) => t !== 'agent');
  const hasTrinityGrant = base.some((t) => /^mcp:trinity(\/|$)/.test(t));
  if (needsTrinity && !hasTrinityGrant) base.push('mcp:trinity/trinity_tool');
  const result = translateToolNames(base, host, warn);
  if (startedFresh.length > 0) {
    result.unshift(host === 'claude-code' ? 'Agent(' + startedFresh.join(', ') + ')' : 'agent');
  }
  return result;
}

const skillsOf = (agent) => agent.meta['uses-skills'] ?? [];
const bodyWithoutLeadingBreak = (body) => body.replace(/^\r?\n/, '');

const RENDERERS = {
  'claude-code'(agent, header, ctx) {
    const { meta } = agent;
    const skills = skillsOf(agent);
    if (meta.tools) header.push(`tools: ${ctx.tools().join(', ')}`);
    if (meta.model) header.push(`model: ${meta.model}`);
    if (skills.length > 0) header.push(`skills: ${toYamlList(skills)}`); // loaded when the agent starts
    const prompt = bodyWithoutLeadingBreak(agent.body);
    const withDelegates = ctx.delegSection ? `${prompt.trimEnd()}\n${ctx.delegSection}` : prompt;
    return `${header.join('\n')}\n---\n${withDelegates}`;
  },

  copilot(agent, header, ctx) {
    const { meta } = agent;
    const skills = skillsOf(agent);
    if (meta.tools) header.push(`tools: ${toYamlList(ctx.tools())}`);
    // Fresh delegates are custom agents it may start as subagents (VS Code:
    // `agents` next to the agent tool). An empty list forbids subagents, so
    // every delegate then goes through trinity_tool delegate.
    const { deleg, D } = ctx;
    if (deleg.delegates.length > 0) header.push(`agents: ${toYamlList(deleg.delegates.filter((who) => D.modeOf(deleg, who) === 'new'))}`);
    if (meta.model && meta.model !== 'inherit') header.push(`model: ${meta.model}`);
    // Copilot agent files have no skills field, so the prompt names them instead.
    let tail = '';
    if (skills.length > 0) {
      const named = skills.map((s) => '`' + s + '`').join(', ');
      tail = `\n\n## Skills\nBefore you start, read and follow these skills: ${named}.\n`;
    }
    return `${header.join('\n')}\n---\n${bodyWithoutLeadingBreak(agent.body).trimEnd()}\n${tail}${ctx.delegSection}`;
  },
};

/** Produce the host's native agent file for `agent`. */
function buildAgentFile(agent, host, warn = function ignore() {}) {
  const render = RENDERERS[host];
  if (!render) throw new Error(`renderAgent: no native agent format for host "${host}"`);
  const header = [
    '---',
    `name: ${agent.name}`,
    `description: ${toYamlScalar(agent.meta.description ?? agent.name)}`,
  ];
  const D = require('./delegates');
  const deleg = D.fromMeta(agent.meta, agent.name);
  const hasDelegates = deleg.delegates.length > 0;
  const ctx = {
    D, deleg,
    // every host also gets the Delegierte as a prompt section: who, and how to reach the ones with their own session
    delegSection: hasDelegates ? '\n' + D.section(agent.name, deleg, { subagents: true }) : '',
    tools: () => (hasDelegates ? toolsWithDelegates(agent.meta, host, deleg, warn) : translateToolNames(agent.meta.tools, host, warn)),
  };
  return render(agent, header, ctx);
}

/**
 * Path of the agent file for `name` on `host`, or null for hosts that have no
 * agent concept (those get agentAsSection() instead). The folder itself is
 * configurable (Einstellungen › Agents → config.json agents.paths).
 */
function agentOutputPath(root, host, agentName) {
  const suffix = { 'claude-code': '.md', copilot: '.agent.md' }[host];
  if (!suffix) return null;
  const folder = require('./agent-roles').agentDir(root, host);
  return path.join(folder, agentName + suffix);
}

/** Plain-markdown stand-in for hosts without agents, to embed in an instructions file. */
function agentAsMarkdownSection(role) {
  const skills = skillsOf(role);
  const parts = [
    `## Role: ${role.name}\n`,
    `> ${role.meta.description ?? ''}\n`,
  ];
  if (skills.length > 0) parts.push(`_Uses skills: ${skills.join(', ')}_\n`);
  // No subagents in such hosts: all delegation runs via trinity_tool delegate.
  // The section sits one level below the role heading.
  const D = require('./delegates');
  const delegText = D.section(role.name, D.fromMeta(role.meta, role.name), { subagents: false });
  const nested = delegText ? '\n' + delegText.replace(/^## /, '### ') : '';
  return `${parts.join('\n')}\n${role.body.trim()}\n${nested}`;
}

/** For each agent needing skills that are not installed: { agent, missing }. */
function findMissingSkills(agentMap, present) {
  const installed = new Set(present);
  return Object.values(agentMap)
    .map((agent) => ({ agent: agent.name, missing: skillsOf(agent).filter((s) => !installed.has(s)) }))
    .filter((entry) => entry.missing.length > 0);
}

module.exports = {
  TOOL_MAP, translateToolNames, loadAgentFile, loadAllAgents,
  buildAgentFile, agentOutputPath, agentAsMarkdownSection, findMissingSkills,
};
