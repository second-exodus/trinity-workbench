'use strict';

const path = require('node:path');

const { forProject: textsFor } = require('./i18n');

/**
 * "Nutzt": the part Trinity adds below an agent's prompt or a skill's text — every skill,
 * module and rule set it uses, each with the path of its file, so the AI opens and follows them.
 *
 *   <!-- trinity:uses -->
 *   ## Nutzt
 *
 *   Skills (lies sie, bevor du anfängst):
 *   - trinity-analyze-tests: trinity-brain/skills/trinity-analyze-tests/SKILL.md
 *
 *   Module (lies ihre MODULE.md, bevor du anfängst):
 *   - Engine › Skills: trinity-memory/modules/engine/skills/MODULE.md
 *
 *   Regelwerke (befolge sie):
 *   - UI-Tests: trinity-brain/rules/ui-tests/RULES.md
 *
 *   Konventionen (befolge sie):
 *   - Test-IDs: trinity-brain/conventions/test-ids/CONVENTION.md
 *   <!-- /trinity:uses -->
 *
 * Only Trinity writes this part: it is renewed on every save from what is ticked, and taken
 * off before anyone edits the text above it.
 */

const BEGIN = '<!-- trinity:uses -->';
const END = '<!-- /trinity:uses -->';
const BLOCK = /\n*<!-- trinity:uses -->[\s\S]*?<!-- \/trinity:uses -->\n*/g;

const slash = s => s.split(path.sep).join('/');

/** The text without Trinity's part. */
function strip(text) {
  return String(text || '').replace(BLOCK, '\n').replace(/\s+$/, '') + '\n';
}

/** Where each skill, module and rule set lives (relative to the project). Unknown ids are skipped. */
function targets(root, { skills = [], rules = [], modules = [], docs = [], conventions = [], mcp = [] }) {
  const skillList = (() => { try { return require('./skills').list(root); } catch { return []; } })();
  const ruleList = (() => { try { return require('./rules').list(root); } catch { return []; } })();
  const rulesLib = require('./rules');
  return {
    skills: skills.map(id => skillList.find(s => s.id === id)).filter(Boolean)
      .map(s => ({ id: s.id, file: slash(path.isAbsolute(s.file) ? path.relative(root, s.file) : s.file) })),
    rules: rules.map(id => ruleList.find(r => r.id === id)).filter(Boolean)
      .map(r => ({ id: r.id, name: r.name, file: slash(path.relative(root, rulesLib.fileOf(root, r.id))) })),
    modules: modules.length ? (() => { try { return require('./modules').targets(root, modules); } catch { return []; } })() : [],
    docs: docs.length ? (() => { try { const d = require('./documentation'); return d.cleanRefs(docs).map(r => d.refOf(root, r)).filter(Boolean); } catch { return []; } })() : [],
    conventions: conventions.length ? (() => { try { return require('./conventions').targets(root, conventions); } catch { return []; } })() : [],
    mcp: mcp.length ? mcpTargets(root, mcp) : [],
  };
}

/** MCP picks ("playwright", "playwright/browser_snapshot") → one entry per server with its MCP.md and the picked tools. */
function mcpTargets(root, picks) {
  let lib; try { lib = require('./mcp'); } catch { return []; }
  const out = [];
  for (const p of picks) {
    const { server, tool } = lib.splitPick(p);
    const s = lib.find(root, server);
    if (!s) continue;
    let e = out.find(x => x.id === server);
    if (!e) { e = { id: server, name: s.name, file: s.file, tools: [], all: false }; out.push(e); }
    if (tool) e.tools.push(tool); else e.all = true;
  }
  return out;
}

/** Trinity's part for these skills, modules and rule sets; empty when nothing is used. */
function block(root, uses) {
  const t = textsFor(root);
  const { skills, rules, modules, docs, conventions, mcp } = targets(root, uses);
  const parts = [];
  if (skills.length) parts.push(`${t('uses.skills')}\n` + skills.map(s => `- ${s.id}: ${s.file}`).join('\n') + '\n');
  if (modules.length) parts.push(`${t('uses.modules')}\n` + modules.map(m => `- ${m.name}: ${m.file}`).join('\n') + '\n');
  if (docs.length) parts.push(docsPart(t, docs));
  if (rules.length) parts.push(`${t('uses.rules')}\n` + rules.map(r => `- ${r.name}: ${r.file}`).join('\n') + '\n');
  if (conventions.length) parts.push(`${t('uses.conventions')}\n` + conventions.map(c => `- ${c.name}: ${c.file}`).join('\n') + '\n');
  if (mcp.length) parts.push(`${t('uses.mcp')}\n` + mcp.map(m => `- ${m.name}: ${m.file}${!m.all && m.tools.length ? ' (' + t('uses.mcp.only', { tools: m.tools.join(', ') }) + ')' : ''}`).join('\n') + '\n');
  if (!parts.length) return '';
  return `${BEGIN}\n## ${t('uses.title')}\n\n` + parts.join('\n') + END + '\n';
}

/** The documentation part: a Doku-Typ or folder points at its DOCS.md / AREA.md, which list what lies inside. */
function docsPart(t, docs) {
  return `${t('uses.docs')}\n` + docs.map(d => `- ${d.name}: ${d.file}${d.kind === 'type' ? ' (' + t('uses.docs.type') + ')' : d.kind === 'folder' ? ' (' + t('uses.docs.folder') + ')' : ''}${d.source ? ' · ' + d.source : ''}`).join('\n') + '\n';
}

/** The text with Trinity's part renewed at its end. */
function apply(root, text, uses) {
  const b = block(root, uses);
  return strip(text) + (b ? '\n' + b : '');
}

module.exports = { strip, block, apply, targets, docsPart, BEGIN, END };
