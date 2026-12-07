'use strict';

/**
 * library.js — the brain as the project's library, and what Trinity delivers into it.
 *
 * The brain (trinity-brain/) is committed in the project and survives every update. The program
 * (.trinity/trinity-app/) is replaced on every update, and next to it lies what Trinity delivers
 * (.trinity/trinity-brain/). Installing copies that delivery into the project's brain; each copied
 * file is noted with its fingerprint in <brain>/.delivered.json. An update then decides per file:
 *
 *   unchanged since delivered   replaced by the new version
 *   changed here                stays; reported as "a new version is there"
 *   not delivered (own)         never touched
 *   no longer delivered         removed when unchanged, else it stays and counts as own
 *
 * Two moves for older projects:
 *   rescue()          own or changed files inside an old .trinity/trinity-brain (a git clone),
 *                     copied into the project's brain before that folder is replaced
 *   migrateMemory()   library content that used to lie in the memory (own skills,
 *                     conventions, templates) moved into the brain
 */

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { execFileSync } = require('node:child_process');
const { paths } = require('./paths.js');

/** The folders of the library — what the UI shows under Brain. */
const PARTS = ['rules', 'skills', 'agents', 'conventions', 'templates', 'themes'];
const MANIFEST = '.delivered.json';

const slash = s => s.split(path.sep).join('/');
const readJson = f => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return null; } };
// line endings do not count: git on Windows may check out CRLF
const hash = f => { try { return crypto.createHash('sha1').update(fs.readFileSync(f, 'utf8').replace(/\r\n/g, '\n')).digest('hex'); } catch { return null; } };

/** Every file below the library folders of `brain`, as paths relative to it. */
function filesIn(brain) {
  const out = [];
  const walk = (abs, rel) => {
    let entries = [];
    try { entries = fs.readdirSync(abs, { withFileTypes: true }); } catch { return; }
    for (const ent of entries) {
      const r = rel ? rel + '/' + ent.name : ent.name;
      if (ent.isDirectory()) walk(path.join(abs, ent.name), r);
      // every project writes its own (engine/lib/registry.js): never delivered, never replaced
      else if (ent.isFile() && ent.name !== 'REGISTRY.md') out.push(r);
    }
  };
  for (const part of PARTS) walk(path.join(brain, part), part);
  return out;
}

const same = (a, b) => path.resolve(a) === path.resolve(b);

/**
 * Copy what Trinity delivers into the project's brain. Returns what happened, per file:
 *   { added, updated, kept, newer, removed, unchanged } — lists of brain-relative paths.
 * A no-op when the delivery is the brain itself (the dev repo).
 */
function syncDelivered(root, { dryRun = false } = {}) {
  const p = paths(root);
  const res = { added: [], updated: [], kept: [], newer: [], removed: [], unchanged: [] };
  if (same(p.deliveredDir, p.brainDir) || !fs.existsSync(p.deliveredDir)) return res;
  const manFile = path.join(p.brainDir, MANIFEST);
  const before = (readJson(manFile) || {}).files || {};
  const after = {};
  const write = (from, to) => { if (dryRun) return; fs.mkdirSync(path.dirname(to), { recursive: true }); fs.copyFileSync(from, to); };

  const now = filesIn(p.deliveredDir);
  for (const rel of now) {
    const src = path.join(p.deliveredDir, rel), dst = path.join(p.brainDir, rel);
    const next = hash(src), here = hash(dst), was = before[rel];
    if (here === null) {
      // never delivered before: add it. Delivered once and gone since: someone removed it on purpose.
      if (was) { after[rel] = was; res.kept.push(rel); continue; }   // remembered, so it stays away
      write(src, dst); after[rel] = next; res.added.push(rel);
    } else if (here === next) {
      after[rel] = next; res.unchanged.push(rel);
    } else if (was && here === was) {
      write(src, dst); after[rel] = next; res.updated.push(rel);
    } else {
      // changed here, or an own file of the same name: it stays; Trinity's version is newer
      if (was) after[rel] = was;
      res.newer.push(rel);
    }
  }
  // delivered before, not any more
  const still = new Set(now);
  for (const [rel, was] of Object.entries(before)) {
    if (still.has(rel)) continue;
    const dst = path.join(p.brainDir, rel);
    if (hash(dst) === was) { if (!dryRun) fs.rmSync(dst, { force: true }); res.removed.push(rel); }
  }
  if (!dryRun) {
    fs.mkdirSync(p.brainDir, { recursive: true });
    const keys = Object.keys(after).sort();
    fs.writeFileSync(manFile, JSON.stringify({ version: 1, files: Object.fromEntries(keys.map(k => [k, after[k]])) }, null, 2) + '\n', 'utf8');
  }
  return res;
}

/** Was this file in the brain delivered by Trinity (and noted so)? */
function delivered(root) {
  const p = paths(root);
  return (readJson(path.join(p.brainDir, MANIFEST)) || {}).files || {};
}

/**
 * Own or changed library files inside an old Trinity clone (`oldTrinity`, the .trinity folder),
 * copied into the project's brain. A file that already exists in the brain is left alone.
 * Returns the brain-relative paths copied, and the ones skipped because they exist.
 */
function rescue(oldTrinity, root, { dryRun = false, to = null } = {}) {
  const brain = to || paths(root).brainDir;
  const report = { copied: [], skipped: [] };
  const oldBrain = path.join(oldTrinity, 'trinity-brain');
  if (!fs.existsSync(oldBrain) || same(oldBrain, brain)) return report;
  let lines = [];
  try {
    lines = execFileSync('git', ['-C', oldTrinity, 'status', '--porcelain', '-uall', '--', 'trinity-brain'], { stdio: ['ignore', 'pipe', 'ignore'] })
      .toString().split('\n').filter(Boolean);
  } catch { return report; }   // not a clone: nothing tells own from delivered
  for (const l of lines) {
    const status = l.slice(0, 2), file = l.slice(3).replace(/^"|"$/g, '');
    if (status.includes('D')) continue;
    const rel = file.replace(/^trinity-brain\//, '');
    if (!PARTS.includes(rel.split('/')[0])) continue;
    const src = path.join(oldBrain, rel), dst = path.join(brain, rel);
    if (!fs.existsSync(src) || !fs.statSync(src).isFile()) continue;
    if (fs.existsSync(dst)) { report.skipped.push(rel); continue; }
    if (!dryRun) { fs.mkdirSync(path.dirname(dst), { recursive: true }); fs.copyFileSync(src, dst); }
    report.copied.push(rel);
  }
  return report;
}

/**
 * Library content that an older project keeps in the memory, moved into the brain. A folder the
 * project config points elsewhere (folders.moduleTemplates …) stays where it is. Returns the moves as
 * [from, to] pairs relative to the project root, and what was skipped because it exists.
 */
function migrateMemory(root, { dryRun = false } = {}) {
  const p = paths(root);
  const cfg = readJson(p.projectConfigFile) || {};
  const folders = cfg.folders || {};
  const res = { moved: [], skipped: [] };
  const moves = [
    [path.join(p.memoryDir, 'skills'), p.skillsDir, null],
    [path.join(p.memoryDir, 'conventions'), p.conventionsDir, null],
    [path.join(p.projectDir, 'module-templates'), path.join(p.templatesDir, 'modules'), 'moduleTemplates'],
    [path.join(p.projectDir, 'doc-templates'), path.join(p.templatesDir, 'documents'), 'docTemplates'],
    [path.join(p.projectDir, 'doc-type-templates'), path.join(p.templatesDir, 'doc-types'), null],
    [path.join(p.projectDir, 'task-types'), path.join(p.templatesDir, 'task-types'), null],
  ];
  const rel = f => slash(path.relative(root, f));
  for (const [from, to, key] of moves) {
    if (key && typeof folders[key] === 'string' && folders[key].trim()) continue;   // the project chose a folder
    let entries = [];
    try { entries = fs.readdirSync(from); } catch { continue; }
    for (const name of entries) {
      const a = path.join(from, name), b = path.join(to, name);
      if (fs.existsSync(b)) { res.skipped.push(rel(a)); continue; }
      if (!dryRun) { fs.mkdirSync(to, { recursive: true }); fs.renameSync(a, b); }
      res.moved.push([rel(a), rel(b)]);
    }
    if (!dryRun) try { if (!fs.readdirSync(from).length) fs.rmdirSync(from); } catch { /* keep */ }
  }
  return res;
}

module.exports = { PARTS, MANIFEST, syncDelivered, delivered, rescue, migrateMemory, filesIn };
