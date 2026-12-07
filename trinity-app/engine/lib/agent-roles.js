'use strict';

const fs   = require('node:fs');
const mkdirp = dir => fs.mkdirSync(dir, { recursive: true });
const path = require('node:path');

const { paths } = require('./paths.js');
const flows = require('./flows.js');

/**
 * Rollen and Einstellungen › Agents.
 *
 * A Rolle is a template for new agents — the same file as an agent, without a name of its own:
 *
 *   <brain>/templates/agent-roles/<id>/ROLE.md     own ones (a shipped one of the same id: own wins)
 *   <app>/setup/agent-roles/<id>/ROLE.md           what Trinity brings (Tester, Reviewer, Planer)
 *   ---
 *   name: Reviewer
 *   description: prüft, ändert nichts
 *   tools: [read, search]
 *   model: inherit
 *   uses-skills: [trinity-analyze-tests]
 *   uses-rules: [security]
 *   weights: {"rule:security":{"level":"must","missing":"block"}}
 *   ---
 *   the prompt to start from
 *
 * A new agent made from a role gets all of it and `role: <id>`; changing the role later leaves
 * existing agents as they are (decided 2026-10-20).
 *
 * For all agents (config.json → agents):
 *   paths     { claude: ".claude/agents", copilot: ".github/agents" }   where the AI systems read them
 *   off       ["test-healer"]                                           shipped agents switched off here
 *   defaults  { model, tools }                                          what a new agent without a role gets
 */

const ID = /^[a-z0-9][a-z0-9-]{0,63}$/;
const FILE = 'ROLE.md';
const TOOLS = ['read', 'edit', 'bash', 'search', 'web', 'agent', 'skill'];
const PATHS = { claude: '.claude/agents', copilot: '.github/agents' };

const readJson = f => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return null; } };
const line = s => String(s ?? '').replace(/\s+/g, ' ').trim();
const slash = s => s.split(path.sep).join('/');
const ownDir = root => path.join(paths(root).templatesDir, 'agent-roles');
const shippedDir = root => path.join(paths(root).setupDir, 'agent-roles');

// ── the file ──

const list = v => String(v || '').trim().replace(/^\[|\]$/g, '').split(',').map(x => x.trim().replace(/^["']|["']$/g, '')).filter(Boolean);
function parse(id, raw) {
  const src = String(raw || '').replace(/^﻿/, '').replace(/\r\n/g, '\n');
  const m = /^---\n([\s\S]*?)\n---\n?([\s\S]*)$/.exec(src);
  const head = {};
  if (m) for (const l of m[1].split('\n')) { const kv = /^([\w-]+):\s*(.*)$/.exec(l); if (kv) head[kv[1]] = kv[2].trim(); }
  let weights = {};
  try { weights = require('./weights').cleanMap(JSON.parse(head.weights || '{}')); } catch { /* none */ }
  return {
    id, name: line(head.name) || id, description: line(head.description), model: line(head.model) || 'inherit',
    tools: list(head.tools), skills: list(head['uses-skills']), rules: list(head['uses-rules']),
    conventions: list(head['uses-conventions']), modules: list(head['uses-modules']), weights, body: (m ? m[2] : src).trim(),
  };
}
function render(r) {
  const arr = a => `[${(a || []).join(', ')}]`;
  const head = ['---', `name: ${line(r.name)}`, `description: ${line(r.description)}`, `tools: ${arr(r.tools)}`, `model: ${line(r.model) || 'inherit'}`];
  if ((r.skills || []).length) head.push(`uses-skills: ${arr(r.skills)}`);
  if ((r.rules || []).length) head.push(`uses-rules: ${arr(r.rules)}`);
  if ((r.conventions || []).length) head.push(`uses-conventions: ${arr(r.conventions)}`);
  if ((r.modules || []).length) head.push(`uses-modules: ${arr(r.modules)}`);
  const w = require('./weights').cleanMap(r.weights);
  if (Object.keys(w).length) head.push(`weights: ${JSON.stringify(w)}`);
  head.push('---', '');
  return head.join('\n') + (String(r.body || '').trim() ? String(r.body).trim() + '\n' : '');
}
function clean(input) {
  const ids = (a, re = /^[\w./:-]{1,160}$/) => [...new Set((Array.isArray(a) ? a : []).map(line).filter(x => re.test(x)))];
  return {
    name: line(input?.name).slice(0, 80), description: line(input?.description).slice(0, 300), model: line(input?.model).slice(0, 80) || 'inherit',
    tools: ids(input?.tools).filter(t => TOOLS.includes(t) || /^mcp:[\w.-]+(\/[\w.:-]+)?$/.test(t)),
    skills: ids(input?.skills), rules: ids(input?.rules), conventions: ids(input?.conventions), modules: ids(input?.modules),
    weights: input?.weights || {}, body: String(input?.body ?? '').replace(/\r\n/g, '\n').slice(0, 20000),
  };
}

// ── the list ──

function readDir(root, d, origin) {
  let names = [];
  try { names = fs.readdirSync(d, { withFileTypes: true }).filter(e => e.isDirectory() && ID.test(e.name)).map(e => e.name); } catch { return []; }
  return names.filter(n => fs.existsSync(path.join(d, n, FILE)))
    .map(n => ({ ...(origin === 'trinity' ? require('./builtins').shipped('role', parse(n, fs.readFileSync(path.join(d, n, FILE), 'utf8')), root) : parse(n, fs.readFileSync(path.join(d, n, FILE), 'utf8'))), origin, file: slash(path.relative(root, path.join(d, n, FILE))) }));
}
/** Every role: own ones, then Trinity's (an own one with the same id wins and says so). */
function roles(root) {
  const own = readDir(root, ownDir(root), 'own');
  const shipped = readDir(root, shippedDir(root), 'trinity');
  for (const o of own) if (shipped.some(s => s.id === o.id)) o.overrides = true;
  return [...own, ...shipped.filter(s => !own.some(o => o.id === s.id))].sort((a, b) => a.name.localeCompare(b.name));
}
const role = (root, id) => roles(root).find(r => r.id === id) || null;

/** Save a role (a shipped one becomes an own copy). → { ok, role } */
function saveRole(root, input, { was = null, commit = false } = {}) {
  const r = clean(input);
  if (!r.name) return { ok: false, error: 'name' };
  const id = was || flows.toTaskSlug(r.name).slice(0, 60);
  if (!ID.test(id)) return { ok: false, error: 'name' };
  if (!was && fs.existsSync(path.join(ownDir(root), id))) return { ok: false, error: 'exists' };
  const file = path.join(ownDir(root), id, FILE);
  mkdirp(path.dirname(file));
  fs.writeFileSync(file, render(r), 'utf8');
  const c = flows.saved(root, commit, [file], 'trinity: ' + require('./i18n').commitMsg(root, 'role', { name: r.name }), false);
  return { ok: true, role: role(root, id), committed: !!c.committed, error: c.error || null };
}
/** Remove an own role (an own copy of a shipped one: Trinity's comes back). */
function removeRole(root, id, { commit = false } = {}) {
  const d = path.join(ownDir(root), String(id || ''));
  if (!ID.test(String(id || '')) || !fs.existsSync(path.join(d, FILE))) return { ok: false, error: 'missing' };
  fs.rmSync(d, { recursive: true, force: true });
  const c = flows.saved(root, commit, [d], 'trinity: ' + require('./i18n').commitMsg(root, 'role.removed', { id }), false);
  return { ok: true, committed: !!c.committed, error: c.error || null };
}

// ── settings for all agents ──

function settings(root) {
  const a = (readJson(paths(root).projectConfigFile) || {}).agents || {};
  const p = a.paths || {};
  const okRel = x => typeof x === 'string' && x && !path.isAbsolute(x) && !x.split(/[\\/]/).includes('..');
  return {
    paths: { claude: okRel(p.claude) ? p.claude : PATHS.claude, copilot: okRel(p.copilot) ? p.copilot : PATHS.copilot },
    defaultPaths: { ...PATHS },
    off: Array.isArray(a.off) ? a.off.filter(x => ID.test(x)) : [],
    defaults: { model: line(a.defaults?.model) || 'inherit', tools: Array.isArray(a.defaults?.tools) ? a.defaults.tools.filter(t => TOOLS.includes(t)) : [] },
  };
}
/** Change paths, off or defaults; the rest stays. → the new settings */
function setSettings(root, patch = {}, { commit = false } = {}) {
  const file = paths(root).projectConfigFile;
  const cfg = readJson(file) || {};
  const a = { ...(cfg.agents || {}) };
  const cur = settings(root);
  if (patch.paths) {
    const next = { ...cur.paths };
    for (const k of Object.keys(PATHS)) if (typeof patch.paths[k] === 'string') {
      const v = line(patch.paths[k]).replace(/\\/g, '/').replace(/\/+$/, '');
      if (!v || path.isAbsolute(v) || v.split('/').includes('..')) return { ok: false, error: 'target' };
      next[k] = v;
    }
    const moved = Object.fromEntries(Object.entries(next).filter(([k, v]) => v !== PATHS[k]));
    if (Object.keys(moved).length) a.paths = moved; else delete a.paths;
  }
  if (Array.isArray(patch.off)) { const off = [...new Set(patch.off.filter(x => ID.test(x)))]; if (off.length) a.off = off; else delete a.off; }
  if (patch.defaults) a.defaults = { model: line(patch.defaults.model) || 'inherit', tools: (patch.defaults.tools || []).filter(t => TOOLS.includes(t)) };
  if (Object.keys(a).length) cfg.agents = a; else delete cfg.agents;
  mkdirp(path.dirname(file));
  fs.writeFileSync(file, JSON.stringify(cfg, null, 2) + '\n', 'utf8');
  const c = flows.saved(root, commit, [file], 'trinity: ' + require('./i18n').commitMsg(root, 'agents.settings'), false);
  return { ok: true, settings: settings(root), committed: !!c.committed, error: c.error || null };
}

/** Where a host keeps the project's agents (the folder), or null when it has none. */
function agentDir(root, host) {
  const s = settings(root);
  if (host === 'claude-code' || host === 'claude') return path.join(root, s.paths.claude);
  if (host === 'copilot') return path.join(root, s.paths.copilot);
  return null;
}
const isOff = (root, name) => settings(root).off.includes(name);

module.exports = { roles, role, saveRole, removeRole, settings, setSettings, agentDir, isOff, parse, render, clean, TOOLS, PATHS, FILE, ownDir, shippedDir };
