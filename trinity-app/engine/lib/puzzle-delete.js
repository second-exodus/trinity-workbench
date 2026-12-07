'use strict';

const fs = require('node:fs');
const path = require('node:path');

const paths = require('./paths').paths;
const flows = require('./flows.js');
const refs = require('./references');

/**
 * Löschen für Skills, Agents und Module. Wie rules.remove / conventions.remove: { commit }, committet, pusht nie.
 * Dokumentation, Projekt-Dokumente und Assets löschen in ihren eigenen Bibliotheken (documentation.js,
 * project-docs.js, assets.js), Aufgaben in task-archive.js.
 *
 * Was Trinity oder ein Bereich mitbringt und unverändert ist, lässt sich nicht löschen: Beim nächsten Update käme
 * es wieder. Es wird in den Einstellungen abgewählt (error: 'shipped'). Geänderte zählen als eigene.
 */

const slash = s => s.split(path.sep).join('/');
const msg = (root, key, vars) => 'trinity: ' + require('./i18n').commitMsg(root, key, vars);
const norm = f => { try { return fs.readFileSync(f, 'utf8').replace(/^﻿/, '').replace(/\r\n/g, '\n'); } catch { return null; } };
const inProject = (root, f) => { const r = path.relative(root, f); return !!r && !r.startsWith('..') && !path.isAbsolute(r); };

/** After the source went: the pointers in the start folder and the hook entries follow. */
function pointers(root) {
  const out = [...refs.afterUnlink(root)];
  try { out.push(...(require('./pointers').apply(root).touched || [])); } catch { /* the next sync does it */ }
  return out.filter(f => inProject(root, f));
}

// ── Skills ──

function removeSkill(root, id, { commit = false } = {}) {
  const S = require('./skills');
  const s = S.find(root, id);
  if (!s) return { ok: false, error: 'missing' };
  if (s.origin !== 'own') return { ok: false, error: 'shipped' };
  const users = refs.users(root, 'skill', id);
  const file = path.isAbsolute(s.file) ? s.file : path.join(root, s.file);
  const dir = path.dirname(file);
  fs.rmSync(dir, { force: true, recursive: true });
  const touched = [dir];
  // the copies the AI systems read
  const { copy } = S.targets(root, id);
  for (const d of [copy && path.dirname(copy), path.join(root, '.claude', 'skills', id)].filter(Boolean)) {
    if (path.resolve(d) !== path.resolve(dir) && fs.existsSync(d)) { fs.rmSync(d, { recursive: true, force: true }); touched.push(d); }
  }
  try { touched.push(...require('./skills-place').dropSkill(root, id)); } catch { /* the next sync does it */ }
  S.forget(root);
  touched.push(...refs.unlink(root, 'skill', id));
  // its own settings (skills.json) go with it
  const cfgFile = S.configFile(root);
  try {
    const cfg = JSON.parse(fs.readFileSync(cfgFile, 'utf8'));
    if (cfg.skills && cfg.skills[id]) { delete cfg.skills[id]; fs.writeFileSync(cfgFile, JSON.stringify(cfg, null, 2) + '\n', 'utf8'); touched.push(cfgFile); }
  } catch { /* no settings */ }
  S.forget(root);
  try { touched.push(...S.syncInstructions(root)); } catch { /* next save */ }
  touched.push(...pointers(root));
  const r = flows.saved(root, commit, [...new Set(touched)], msg(root, 'skill.deleted', { id }), false);
  return { ok: true, usedBy: users, committed: !!r.committed, error: r.error || null };
}

// ── Agents ──

/** 'own' or 'shipped': the same rule as for a skill (lib/skills.js originOf). */
function agentOrigin(root, a) {
  if (a.origin !== 'own') return 'shipped';
  const p = paths(root);
  const file = path.join(root, a.file);
  if (path.dirname(path.resolve(file)) !== path.resolve(p.agentsDir)) return 'own';   // read from a folder of the project
  if (path.resolve(p.deliveredDir) === path.resolve(p.brainDir)) return 'shipped';
  const delivered = norm(path.join(p.deliveredDir, 'agents', path.basename(file)));
  return delivered !== null && delivered === norm(file) ? 'shipped' : 'own';
}

function removeAgent(root, name, { commit = false } = {}) {
  const W = require('./workflows');
  const a = W.agents(root).find(x => x.name === name);
  if (!a) return { ok: false, error: 'missing' };
  if (agentOrigin(root, a) !== 'own') return { ok: false, error: 'shipped' };
  const users = refs.users(root, 'agent', name);
  const file = path.join(root, a.file);
  fs.rmSync(file, { force: true });
  const touched = [file];
  const R = require('./agent-roles');
  for (const [host, f] of [['claude', `${name}.md`], ['copilot', `${name}.agent.md`]]) {
    const d = R.agentDir(root, host);
    if (!d) continue;
    const copy = path.join(d, f);
    if (path.resolve(copy) !== path.resolve(file) && fs.existsSync(copy)) { fs.rmSync(copy, { force: true }); touched.push(copy); }
  }
  touched.push(...pointers(root));
  const r = flows.saved(root, commit, [...new Set(touched)], msg(root, 'agent.deleted', { id: name }), false);
  return { ok: true, usedBy: users, committed: !!r.committed, error: r.error || null };
}

// ── Module ──

function countSubs(m) { return (m.subs || []).reduce((n, s) => n + 1 + countSubs(s), 0); }

function removeModule(root, id, { commit = false } = {}) {
  const M = require('./modules');
  const folder = M.folderOf(root, id);
  if (!folder || !fs.existsSync(folder)) return { ok: false, error: 'missing' };
  const name = M.read(root, id).name;
  const users = refs.users(root, 'module', id).filter(u => !(u.kind === 'module' && (u.id === id || String(u.id).startsWith(id + '/'))));
  const own = (path.resolve(folder) + path.sep).startsWith(path.resolve(M.dir(root)) + path.sep);
  const touched = [];
  if (own) { fs.rmSync(folder, { recursive: true, force: true }); touched.push(folder); }
  else {
    // a folder of the project read under „Gelesen aus“: only Trinity's cards go, what else lies there is the project's
    const walk = d => {
      for (const e of fs.readdirSync(d, { withFileTypes: true })) {
        const f = path.join(d, e.name);
        if (e.isDirectory()) { if (e.name !== 'node_modules' && e.name !== '.git') walk(f); } else if (e.name === M.FILE) { fs.rmSync(f, { force: true }); touched.push(f); }
      }
    };
    walk(folder);
  }
  touched.push(...refs.unlink(root, 'module', id), ...pointers(root));
  const r = flows.saved(root, commit, [...new Set(touched)], msg(root, 'module.deleted', { name }), false);
  return { ok: true, usedBy: users, committed: !!r.committed, error: r.error || null };
}

/** What the question names for a module: how many sub-modules go, and its folder. */
function moduleFacts(root, id) {
  const M = require('./modules');
  const flat = l => l.flatMap(x => [x, ...flat(x.subs)]);
  const m = flat(M.tree(root)).find(x => x.id === id);
  return m ? { subs: countSubs(m), folder: slash(path.relative(root, M.folderOf(root, id))) } : { subs: 0, folder: '' };
}

module.exports = { removeSkill, removeAgent, removeModule, agentOrigin, moduleFacts };
