'use strict';

const fs = require('node:fs');
const path = require('node:path');

const uses = require('./uses');

/**
 * Who points at a puzzle, and taking the pointers out when it goes. One place for every puzzle that can be deleted,
 * so „Genutzt von“, the question before deleting and the clean-up afterwards say the same.
 *
 *   users(root, kind, id)     every place that names it: [{ kind, name, id, keep?, shipped? }]
 *   extra(root, kind, id)     the places the older usedBy of a puzzle did not know (Rollen, Modul-Felder)
 *   unlink(root, kind, id)    takes it out of the pick lists → the files written
 *   rename(root, from, to)    documentation that moved: the references follow → the files written
 *
 * kind: skill, rule, convention, module, doc, hook, mcp, agent.
 *
 * In pick lists a deleted puzzle is taken out: agent heads (uses-skills, uses-rules, uses-modules, uses-docs,
 * uses-conventions, uses-hooks, tools: mcp:<id>), agent roles, skills.json, the conventions and docs of a rule set,
 * the rules, conventions, docs and module fields of a module. The „Nutzt“ part below follows.
 * In workflow steps and task types nothing is taken out (keep: true): the name stays and the page says „Agent fehlt“
 * until someone replaces it (missingAgents), because a workflow without a step would quietly run differently.
 * An agent or role that comes with Trinity or an area is only named: its file is not the project's to change.
 */

const slash = s => s.split(path.sep).join('/');
const read = f => { try { return fs.readFileSync(f, 'utf8'); } catch { return null; } };
const inline = v => (Array.isArray(v) ? v : v ? [v] : []).map(String);

const AGENT_KEYS = { skill: ['uses-skills', 'skills'], rule: ['uses-rules'], module: ['uses-modules'], doc: ['uses-docs'], convention: ['uses-conventions'], hook: ['uses-hooks'], mcp: ['tools'] };
const ROLE_KEYS = { skill: ['uses-skills'], rule: ['uses-rules'], module: ['uses-modules'], convention: ['uses-conventions'], mcp: ['tools'] };
const SKILL_FIELD = { rule: 'rules', module: 'modules', doc: 'docs', convention: 'conventions', hook: 'hooks', mcp: 'mcp' };

/** Does this list value name the puzzle? A module takes its sub-modules along, a document folder what lies in it. */
function matcher(kind, id) {
  const v = String(id);
  if (kind === 'module') return x => x === v || x.startsWith(v + '/');
  if (kind === 'doc') { const p = slash(v).replace(/\/+$/, ''); return x => { const r = slash(String(x).trim()).replace(/\/+$/, ''); return r === p || r.startsWith(p + '/'); }; }
  if (kind === 'mcp') return x => { const s = String(x).replace(/^mcp:/, ''); return s === v || s.startsWith(v + '/'); };
  return x => x === v;
}
// in `tools:` only the mcp: entries are about servers (a server called "read" is not the tool read)
const forKey = (kind, key, hit) => (kind === 'mcp' && key === 'tools' ? x => /^mcp:/.test(x) && hit(x) : hit);

function agentsOf(root) { try { return require('./workflows').agents(root); } catch { return []; } }
function rolesOf(root) { try { return require('./agent-roles').roles(root); } catch { return []; } }
function metaOf(root, a) { try { return require('./agents').loadAgentFile(path.join(root, a.file)).meta; } catch { return {}; } }
function skillsCfg(root) { try { return require('./skills').readConfig(root).skills || {}; } catch { return {}; } }
function modulesFlat(root) {
  try { const m = require('./modules'); const flat = l => l.flatMap(x => [x, ...flat(x.subs)]); return flat(m.tree(root)); } catch { return []; }
}
function rulesOf(root) { try { return require('./rules').list(root); } catch { return []; } }

/** The module's own lists that can name this kind: [[getter value array]] with a setter. */
function moduleLists(root, data, kind) {
  const lists = [];
  if (kind === 'rule' || kind === 'convention' || kind === 'doc') {
    const k = { rule: 'rules', convention: 'conventions', doc: 'docs' }[kind];
    lists.push({ now: inline(data[k]), set: l => { data[k] = l; } });
  }
  if (kind === 'module') {
    const { fieldsFor } = require('./modules');
    for (const f of fieldsFor(root, data).fields.filter(x => x.kind === 'modules')) {
      lists.push({ now: inline((data.values || {})[f.id]), set: l => { data.values = { ...data.values, [f.id]: l }; } });
    }
  }
  return lists;
}

/** The places the older usedBy functions did not look at. */
function extra(root, kind, id) {
  const more = [];
  const hit = matcher(kind, id);
  for (const key of ROLE_KEYS[kind] || []) {
    const field = key.replace('uses-', '');
    for (const r of rolesOf(root)) if (inline(r[field]).some(forKey(kind, key, hit)) && !more.some(x => x.kind === 'role' && x.id === r.id)) more.push({ kind: 'role', name: r.name || r.id, id: r.id, ...(r.origin === 'own' ? {} : { shipped: true }) });
  }
  if (kind === 'module') {
    const M = require('./modules');
    for (const m of modulesFlat(root)) {
      if (hit(m.id)) continue;   // it goes along
      let data; try { data = M.read(root, m.id); } catch { continue; }
      if (moduleLists(root, data, 'module').some(l => l.now.some(hit))) more.push({ kind: 'module', name: m.name, id: m.id });
    }
  }
  return more;
}

/** Every place that names this puzzle. */
function users(root, kind, id) {
  const out = [];
  const hit = matcher(kind, id);
  for (const a of agentsOf(root)) {
    const meta = metaOf(root, a);
    if ((AGENT_KEYS[kind] || []).some(k => inline(meta[k]).some(forKey(kind, k, hit)))) out.push({ kind: 'agent', name: a.name, id: a.name, ...(a.origin === 'own' ? {} : { shipped: true }) });
  }
  if (SKILL_FIELD[kind]) for (const [sid, v] of Object.entries(skillsCfg(root))) if (inline(v[SKILL_FIELD[kind]]).some(hit)) out.push({ kind: 'skill', name: sid, id: sid });
  if (kind === 'convention' || kind === 'doc') {
    const k = kind === 'doc' ? 'docs' : 'conventions';
    for (const r of rulesOf(root)) if (inline(r[k]).some(hit)) out.push({ kind: 'rules', name: r.name, id: r.id });
  }
  if (kind === 'rule' || kind === 'convention' || kind === 'doc') {
    const M = require('./modules');
    for (const m of modulesFlat(root)) {
      let data; try { data = M.read(root, m.id); } catch { continue; }
      if (moduleLists(root, data, kind).some(l => l.now.some(hit))) out.push({ kind: 'module', name: m.name, id: m.id });
    }
  }
  out.push(...extra(root, kind, id));
  if (kind === 'agent') {
    try { for (const w of require('./workflows').list(root)) if (w.nodes.some(n => n.agent === id)) out.push({ kind: 'workflow', name: w.name, id: w.id, keep: true }); } catch { /* none */ }
    try {
      for (const k of require('./kinds').loadAllTaskTypes(root)) if (Object.values(k.modes || {}).includes(id) || k.abschluss === id) out.push({ kind: 'type', name: k.name, id: k.id, keep: true });
    } catch { /* none */ }
  }
  return out;
}

// ── taking it out ──

/** A list in a head line: `key: [a, b]`. fn(value) → the value, another value, or null to take it out. */
function editHeadList(src, key, fn) {
  const m = src.match(/^---\r?\n([\s\S]*?)\r?\n---/);
  if (!m) return src;
  const eol = m[0].includes('\r\n') ? '\r\n' : '\n';
  const lines = m[1].split(/\r?\n/);
  const i = lines.findIndex(l => l.startsWith(key + ':'));
  if (i < 0) return src;
  const now = lines[i].slice(key.length + 1).trim().replace(/^\[|\]$/g, '').split(',').map(v => v.trim().replace(/^["']|["']$/g, '')).filter(Boolean);
  const next = now.map(fn).filter(v => v !== null);
  if (next.length === now.length && next.every((v, j) => v === now[j])) return src;
  if (next.length) lines[i] = `${key}: [${next.join(', ')}]`; else lines.splice(i, 1);
  return src.replace(m[0], `---${eol}${lines.join(eol)}${eol}---`);
}

const headList = (head, key) => {
  const hit = head.split(/\r?\n/).find(l => l.startsWith(key + ':'));
  return (hit ? hit.slice(key.length + 1).trim().replace(/^\[|\]$/g, '') : '').split(',').map(v => v.trim().replace(/^["']|["']$/g, '')).filter(Boolean);
};

/** An agent's file after a list changed: its „Nutzt“ part follows. */
function rewriteAgent(root, file, keys, fn) {
  const src = read(file);
  if (src === null) return false;
  let next = src;
  for (const k of keys) next = editHeadList(next, k, fn(k));
  if (next === src) return false;
  const m = next.match(/^---\r?\n[\s\S]*?\r?\n---\r?\n?/);
  if (m) {
    const head = m[0].replace(/\r?\n?$/, '\n');
    const mcp = headList(head, 'tools').filter(t => t.startsWith('mcp:')).map(t => t.slice(4));
    next = head + uses.apply(root, next.slice(m[0].length), { skills: headList(head, 'uses-skills'), rules: headList(head, 'uses-rules'), modules: headList(head, 'uses-modules'), docs: headList(head, 'uses-docs'), conventions: headList(head, 'uses-conventions'), mcp });
  }
  fs.writeFileSync(file, next, 'utf-8');
  return true;
}

/** skills.json and the copies of the skills that changed. */
function rewriteSkills(root, field, fn) {
  const S = require('./skills');
  const file = S.configFile(root);
  let raw; try { raw = JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return []; }
  const touched = [];
  for (const [sid, v] of Object.entries(raw.skills || {})) {
    if (!Array.isArray(v[field])) continue;
    const next = v[field].map(fn).filter(x => x !== null);
    if (next.length === v[field].length && next.every((x, i) => x === v[field][i])) continue;
    if (next.length) v[field] = next; else delete v[field];
    if (!Object.keys(v).length) delete raw.skills[sid];
    touched.push(sid);
  }
  if (!touched.length) return [];
  fs.writeFileSync(file, JSON.stringify(raw, null, 2) + '\n', 'utf8');
  const out = [file];
  for (const sid of touched) out.push(...refreshSkillCopy(root, sid));
  return out;
}

/** The AI's copy of a skill gets the „Nutzt“ part of what is ticked now. */
function refreshSkillCopy(root, sid) {
  const S = require('./skills');
  const s = S.find(root, sid);
  const { copy } = S.targets(root, sid);
  if (!s || !copy || !fs.existsSync(copy)) return [];
  const v = S.readConfig(root).skills[sid] || {};
  const text = fs.readFileSync(path.isAbsolute(s.file) ? s.file : path.join(root, s.file), 'utf8');
  const withUses = S.copyText2(root, text, { rules: v.rules || [], modules: v.modules || [], docs: v.docs || [], conventions: v.conventions || [], mcp: v.mcp || [] });
  let next = withUses;
  try { next = require('./hooks').skillText(root, sid, withUses); } catch { /* without hooks */ }
  if (next === read(copy)) return [];
  fs.writeFileSync(copy, next, 'utf8');
  return [copy];
}

function rewriteRules(root, field, fn) {
  const R = require('./rules');
  const out = [];
  for (const r of rulesOf(root)) {
    const now = inline(r[field]);
    const next = now.map(fn).filter(x => x !== null);
    if (next.length === now.length && next.every((x, i) => x === now[i])) continue;
    const res = R.save(root, { ...r, [field]: next }, { was: r.id });
    if (res.ok) out.push(...(res.touched || [R.fileOf(root, r.id)]));
  }
  return out;
}

function rewriteModules(root, kind, fn) {
  const M = require('./modules');
  const out = [], ids = [];
  for (const m of modulesFlat(root)) {
    let data; try { data = M.parse(root, M.read(root, m.id).raw); } catch { continue; }
    if (!data || !M.read(root, m.id).hasFile) continue;
    let changed = false;
    for (const l of moduleLists(root, data, kind)) {
      const next = l.now.map(fn).filter(x => x !== null);
      if (next.length !== l.now.length || next.some((x, i) => x !== l.now[i])) { l.set(next); changed = true; }
    }
    if (!changed) continue;
    const file = path.join(M.folderOf(root, m.id), M.FILE);
    fs.writeFileSync(file, M.full(root, m.id, data), 'utf8');
    out.push(file); ids.push(m.id);
  }
  // a sub-module keeps its parents' conventions: their „Nutzt“ part follows
  if (ids.length) { try { out.push(...M.refreshUses(root, ids)); } catch { /* next save */ } }
  return out;
}

function rewriteRoles(root, kind, fn) {
  const R = require('./agent-roles');
  const out = [];
  for (const r of rolesOf(root).filter(x => x.origin === 'own')) {
    const file = path.join(R.ownDir(root), r.id, R.FILE);
    const src = read(file);
    if (src === null) continue;
    let next = src;
    for (const k of ROLE_KEYS[kind] || []) next = editHeadList(next, k, forEdit(kind, k, fn));
    if (next !== src) { fs.writeFileSync(file, next, 'utf-8'); out.push(file); }
  }
  return out;
}
const forEdit = (kind, key, fn) => (kind === 'mcp' && key === 'tools' ? x => (/^mcp:/.test(x) ? fn(x) : x) : fn);

function apply(root, kind, fn) {
  const touched = [];
  for (const a of agentsOf(root).filter(x => x.origin === 'own')) {
    const file = path.join(root, a.file);
    if (rewriteAgent(root, file, AGENT_KEYS[kind] || [], k => forEdit(kind, k, fn))) touched.push(file);
  }
  touched.push(...rewriteRoles(root, kind, fn));
  if (SKILL_FIELD[kind]) touched.push(...rewriteSkills(root, SKILL_FIELD[kind], fn));
  if (kind === 'convention') touched.push(...rewriteRules(root, 'conventions', fn));
  if (kind === 'doc') touched.push(...rewriteRules(root, 'docs', fn));
  if (kind === 'rule' || kind === 'convention' || kind === 'doc' || kind === 'module') touched.push(...rewriteModules(root, kind, fn));
  return touched;
}

/** Take a deleted puzzle out of every pick list. The workflow steps and task types of an agent stay (see above). */
function unlink(root, kind, id) {
  if (kind === 'agent') return [];
  const hit = matcher(kind, id);
  return apply(root, kind, x => (hit(x) ? null : x));
}

/** Documentation moved (a folder dissolved): what pointed below it points at the new place. */
function rename(root, from, to) {
  const a = slash(from).replace(/\/+$/, ''), b = slash(to).replace(/\/+$/, '');
  return apply(root, 'doc', x => { const r = slash(String(x).trim()).replace(/\/+$/, ''); return r === a ? b : r.startsWith(a + '/') ? b + r.slice(a.length) : x; });
}

/** After links changed: the agents' hook entries. */
function afterUnlink(root) {
  try { const a = require('./hooks').apply(root); const inside = f => { const x = path.relative(root, f); return !x.startsWith('..') && !path.isAbsolute(x); }; return (a.touched || []).filter(f => !(a.local || []).includes(f) && inside(f)); } catch { return []; }
}

// ── the agents a workflow or a task type names that are gone ──

/** „Agent fehlt“: the names in this workflow or type without an agent. */
function missingAgents(root, names) {
  const have = new Set(agentsOf(root).map(a => a.name));
  return [...new Set(inline(names).filter(n => n && !have.has(n)))];
}

module.exports = { users, extra, unlink, rename, afterUnlink, missingAgents, matcher, editHeadList };
