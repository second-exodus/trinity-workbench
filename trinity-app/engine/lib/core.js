'use strict';

const fs   = require('node:fs');
const path = require('node:path');

const { paths } = require('./paths.js');

/**
 * trinity-core: everything Trinity brings into a project, as one suite (design entwicklung/design/kern-suite.html).
 *
 *   <app>/setup/core/SUITE.json   the parts: { kind, name, group, row, default?: on | off | found, fixed?, needs? }
 *
 * needs: what the project must have before a part that is on goes to the AI; the need also gives the lines the part
 * then carries (NEEDS below). Today only the rule secret-store: „secret-place“ = the project names where its keys
 * live (lib/secret-store.js forAi). Until then the part stays on but waits (list() → waits), nothing is written.
 *
 * A part is switched where its kind already keeps its switch, so there is never a second truth:
 *
 *   hooks        config.json → hooks.off          (lib/hooks.js setOn)
 *   mcp          config.json → mcp.off            (lib/mcp.js setOn)
 *   project:copilot  Copilot as an AI system: skills.json → systems.copilot + the hook source „copilot“
 *                (its pointer, prompts, hooks and .vscode/mcp.json follow from those two)
 *   everything else (skills, templates, agent-roles, record, project:pointer-claude)
 *                config.json → kern.off: ["skills:trinity-spec-first", …]
 *   fixed        no switch (Baseline, Registry, Nutzung are views; they write nothing into the project)
 *
 * config.json → kern = { version, at, off, pending } — a fresh drop-in sets pending (install-into.js); until the setup
 * run sets `at`, Trinity writes nothing into the project except the skill trinity-install, so „setup“ in the chat works:
 * ready() below, used by sync-skills.js, lib/pointers.js, lib/hooks.js and lib/mcp.js.
 */

const SUITE_FILE = path.join(__dirname, '..', '..', 'setup', 'core', 'SUITE.json');
const BEFORE_SETUP = ['trinity-install'];
const readJson = (f, d = null) => { try { return JSON.parse(fs.readFileSync(f, 'utf8').replace(/^﻿/, '')); } catch { return d; } };
const keyOf = p => p.kind + ':' + p.name;

let cached = null;
function suite() {
  if (!cached) {
    const s = readJson(SUITE_FILE, { version: 0, groups: [], parts: [] });
    cached = { ...s, parts: (s.parts || []).map(p => ({ ...p, key: keyOf(p), default: p.default || 'on' })) };
  }
  return cached;
}

const cfgOf = root => readJson(paths(root).projectConfigFile, {}) || {};
function writeCfg(root, mutate) {
  const file = paths(root).projectConfigFile;
  const cfg = readJson(file, {}) || {};
  const k = { ...(cfg.kern || {}) };
  mutate(k);
  if (Array.isArray(k.off) && !k.off.length) delete k.off;
  cfg.kern = k;
  fs.mkdirSync(path.join(file, '..'), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(cfg, null, 2) + '\n', 'utf8');
  return file;
}

/**
 * May Trinity write into the project? A fresh drop-in (install-into.js) marks kern.pending; then only after the setup
 * run started (kern.at). A project from before the kern has neither mark and works as it always did.
 */
function ready(root) {
  const k = cfgOf(root).kern || {};
  if (k.at) return true;
  return !k.pending;
}

/** install-into.js on a fresh drop-in (no setup yet): nothing goes into the project until the setup run. */
function markPending(root) {
  const cfg = cfgOf(root);
  if (cfg.kern || (cfg.setup && cfg.setup.done) || cfg.projectName) return false;
  writeCfg(root, k => { k.pending = true; });
  return true;
}

/** Copilot here? Its instruction file in the start folder, or the program on this machine. */
/**
 * Does this project work with Copilot? Its own Copilot files say so (AGENTS.md and .agents/ belong to every assistant,
 * they do not count). Else only when Copilot is the project's assistant (the setup's answer, or config.json →
 * aiAssistant): Copilot installed on this computer says nothing about the project (2026-11-24, Mnemorya got the
 * Copilot files although it works with Claude Code). Only before any assistant is chosen does the computer decide.
 */
function copilotFound(root, assistant = '') {
  const host = paths(root).host;
  if (['.github/copilot-instructions.md', '.github/instructions', '.github/prompts'].some(f => fs.existsSync(path.join(host, f)))) return true;
  const asst = String(assistant || cfgOf(root).aiAssistant || '');
  if (asst) return asst === 'copilot';
  try { return require('./setup-detect').assistants().some(a => a.id === 'copilot' && a.found); } catch { return false; }
}

function systemsFile(root) { return require('./skills').configFile(root); }
function copilotOn(root) {
  const s = readJson(systemsFile(root), {}) || {};
  return !!(s.systems && s.systems.copilot);
}

/** Is one part on, read from where its kind keeps the switch. */
function isOn(root, key, cfg = cfgOf(root)) {
  const p = suite().parts.find(x => x.key === key);
  if (!p) return false;
  if (p.fixed) return true;
  if (p.kind === 'hooks') return !((cfg.hooks && cfg.hooks.off) || []).includes(p.name);
  if (p.kind === 'mcp') return !((cfg.mcp && cfg.mcp.off) || []).includes(p.name);
  if (key === 'project:copilot') return copilotOn(root);
  return !((cfg.kern && cfg.kern.off) || []).includes(key);
}

/** What a fresh setup starts with: on, except default off, and „found“ = on when it is there. */
function defaultOf(root, p, { assistant = '' } = {}) {
  if (p.fixed) return true;
  if (p.default === 'off') return false;
  if (p.default === 'found') return p.key === 'project:copilot' ? copilotFound(root, assistant) : true;
  return true;
}

/** Switch one part (no commit; the caller syncs and commits). → { ok, files } */
function set(root, key, on) {
  const p = suite().parts.find(x => x.key === key);
  if (!p) return { ok: false, error: 'missing' };
  if (p.fixed) return { ok: false, error: 'fixed' };
  on = !!on;
  if (p.kind === 'hooks') { const r = require('./hooks').setOn(root, p.name, on); return { ok: r.ok !== false, files: r.files || [] }; }
  if (p.kind === 'mcp') { const r = require('./mcp').setOn(root, p.name, on); return { ok: r.ok !== false, files: r.files || [] }; }
  if (key === 'project:copilot') {
    const f = systemsFile(root);
    const s = readJson(f, { version: 1, skills: {} }) || { version: 1, skills: {} };
    s.systems = { ...(s.systems || {}) };
    if (on) s.systems.copilot = true; else delete s.systems.copilot;
    if (!Object.keys(s.systems).length) delete s.systems;
    fs.mkdirSync(path.dirname(f), { recursive: true });
    fs.writeFileSync(f, JSON.stringify(s, null, 2) + '\n', 'utf8');
    try { require('./hook-sources').setOn(root, 'copilot', on); } catch { /* no such source */ }
    return { ok: true, files: [f, paths(root).projectConfigFile] };
  }
  const file = writeCfg(root, k => { k.off = (k.off || []).filter(x => x !== key); if (!on) k.off.push(key); });
  return { ok: true, files: [file] };
}

/**
 * The setup run starts: take the person's choices ({ key: bool }, missing = the default) and mark the kern as chosen.
 * From here on ready() is true and sync-skills may write into the project.
 */
function choose(root, choices = {}) {
  choices = choices || {};
  const s = suite();
  for (const p of s.parts) {
    if (p.fixed) continue;
    const want = Object.prototype.hasOwnProperty.call(choices, p.key) ? !!choices[p.key] : defaultOf(root, p);
    if (want !== isOn(root, p.key)) set(root, p.key, want);
  }
  writeCfg(root, k => { k.version = s.version; k.at = new Date().toISOString(); delete k.pending; });
  return { ok: true };
}

// ── needs: a part that is on goes to the AI only when the project has what it speaks about ──
const NEEDS = {
  'secret-place': root => require('./secret-store').forAi(root),
};
/** The lines a part's need gives for this project ([] = not met, or the part needs nothing). */
function needLines(root, part) {
  const f = part && part.needs && NEEDS[part.needs];
  if (!f) return [];
  try { return (f(root) || []).filter(Boolean); } catch { return []; }
}
/** Is the part's need met (always, when it needs nothing)? */
function needsMet(root, part) { return !part || !part.needs || needLines(root, part).length > 0; }

/** Skills that stay out of the AI systems' folders (switched off here; before the setup: all but trinity-install). */
function skillAllowed(root, name) {
  if (!ready(root)) return BEFORE_SETUP.includes(name);
  const p = suite().parts.find(x => x.kind === 'skills' && x.name === name);
  return !p || isOn(root, p.key);
}

/** Agents the kern brings (Startklar-Helfer): switched off → not rendered into .claude/agents. Own agents are always allowed. */
function agentAllowed(root, name) {
  const p = suite().parts.find(x => x.kind === 'agents' && x.name === name);
  if (!p) return true;
  return ready(root) && isOn(root, p.key);
}

/** What the kern writes into the project's own files (the start folder), for the setup slide and its summary. */
function writes(root, on) {
  const host = paths(root).host;
  const has = rel => fs.existsSync(path.join(host, rel));
  const out = [];
  const add = (rel, why) => out.push({ path: rel, how: has(rel.replace(/\/$/, '')) ? 'change' : 'new', why });
  const any = kind => suite().parts.some(p => p.kind === kind && on[p.key]);
  if (on['project:pointer-claude']) add('CLAUDE.md', 'pointer');
  if (any('skills')) add('.claude/skills/', 'skills');
  const anyHook = any('hooks') || on['record:run'] || on['record:background'];
  if (any('rules')) add('.claude/rules/', 'rules');
  if (anyHook) add('.claude/settings.json', 'hooks');
  if (on['mcp:trinity']) add('.mcp.json', 'mcp');
  if (on['project:copilot']) {
    add('.github/copilot-instructions.md', 'pointer');
    if (any('rules')) add('.github/instructions/', 'rules');
    if (anyHook) add('.github/hooks/', 'hooks');
    if (on['mcp:trinity']) add('.vscode/mcp.json', 'mcp');
  }
  // a folder entry ends in '/', a file entry does not
  return out;
}

/**
 * The list for the setup slide, Einstellungen › trinity-core and trinity_core: groups → rows → parts.
 * draft: true = what a fresh setup would choose (defaults), else the project's state now.
 */
function list(root, { draft = false, choices = null, assistant = '' } = {}) {
  const s = suite();
  const cfg = cfgOf(root);
  const on = {};
  for (const p of s.parts) {
    on[p.key] = choices && Object.prototype.hasOwnProperty.call(choices, p.key) ? !!choices[p.key]
      : draft ? defaultOf(root, p, { assistant }) : isOn(root, p.key, cfg);
  }
  const groups = s.groups.map(g => {
    const rows = [];
    for (const p of s.parts.filter(x => x.group === g)) {
      let r = rows.find(x => x.row === p.row);
      if (!r) rows.push(r = { row: p.row, parts: [], fixed: true });
      r.parts.push({ key: p.key, kind: p.kind, name: p.name, on: on[p.key], fixed: !!p.fixed, default: p.default,
        ...(p.needs ? { needs: p.needs, waits: !!on[p.key] && !needsMet(root, p) } : {}) });
      if (!p.fixed) r.fixed = false;
    }
    for (const r of rows) { r.on = r.parts.every(x => x.on); r.some = r.parts.some(x => x.on); }
    return { group: g, rows, on: rows.reduce((n, r) => n + r.parts.filter(x => x.on).length, 0), of: rows.reduce((n, r) => n + r.parts.length, 0) };
  });
  const parts = s.parts.length, count = s.parts.filter(p => on[p.key]).length;
  const k = cfg.kern || {};
  return { id: s.id, version: s.version, chosen: k.version || 0, at: k.at || '', ready: ready(root), on: count, of: parts,
    groups, writes: writes(root, on), copilotFound: copilotFound(root) };
}

/** Switch a whole row (or one part with its key). → the new list */
function setRow(root, row, on) {
  const parts = suite().parts.filter(p => (p.row === row || p.key === row) && !p.fixed);
  if (!parts.length) return { ok: false, error: 'missing' };
  for (const p of parts) set(root, p.key, on);
  return { ok: true, list: list(root) };
}

/** What ship.js keeps of trinity-brain/: the skill template plus every skill and template the kern names. */
function shipsPatterns() {
  const esc = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const out = [/^skills\/_new-skill-template\.md$/];
  for (const p of suite().parts) {
    if (p.kind === 'skills') out.push(new RegExp('^skills/' + esc(p.name) + '/SKILL\\.md$'));
    if (p.kind === 'rules') out.push(new RegExp('^rules/' + esc(p.name) + '/RULES\\.md$'));
    if (p.kind === 'templates') out.push(new RegExp('^templates/' + esc(p.name) + '/TYPE\\.md$'));
    if (p.kind === 'agents') out.push(new RegExp('^agents/' + esc(p.name) + '\\.md$'));
  }
  return out;
}

module.exports = { suite, ready, markPending, isOn, set, setRow, choose, list, writes, skillAllowed, agentAllowed, needLines, needsMet, shipsPatterns, copilotFound, defaultOf, BEFORE_SETUP, SUITE_FILE };
