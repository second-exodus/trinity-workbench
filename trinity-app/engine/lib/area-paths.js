'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { paths } = require('./paths.js');

const layouts = {
  areas: { dir: 'bereiche', files: { 'BEREICH.md': 'area.md', 'brett.json': 'board.json' } },
  blueprints: { dir: 'blaupausen', files: { 'BLAUPAUSE.md': 'blueprint.md' } },
};

const entries = dir => fs.existsSync(dir) ? fs.readdirSync(dir, { withFileTypes: true }) : [];
const exists = file => !!fs.lstatSync(file, { throwIfNoEntry: false });

function locations(root, kind) {
  const brain = paths(root).brainDir;
  const { dir: oldName, files } = layouts[kind];
  const dir = path.join(brain, kind), legacy = path.join(brain, oldName);
  const warnings = [];
  function move(from, to) {
    if (!exists(from)) return;
    try {
      if (exists(to)) throw new Error('destination exists');
      fs.renameSync(from, to);
    } catch {
      warnings.push(path.relative(root, from).split(path.sep).join('/'));
    }
  }
  if (!exists(dir)) move(legacy, dir);
  else if (exists(legacy)) {
    for (const entry of entries(legacy)) move(path.join(legacy, entry.name), path.join(dir, entry.name));
    if (!warnings.length && entries(legacy).length === 0) {
      try { fs.rmdirSync(legacy); } catch { /* another writer may have used it */ }
    }
  }
  for (const entry of entries(dir)) {
    if (entry.isDirectory() === false) continue;
    for (const [old, name] of Object.entries(files)) move(path.join(dir, entry.name, old), path.join(dir, entry.name, name));
  }
  return { dir, legacy, warnings };
}

function itemIds(layout) {
  return [...new Set([layout.dir, layout.legacy].flatMap(dir =>
    entries(dir).filter(e => e.isDirectory()).map(e => e.name)))].sort();
}

function readable(layout, id, name, old = name) {
  const candidates = [path.join(layout.dir, id, name), path.join(layout.dir, id, old),
    path.join(layout.legacy, id, name), path.join(layout.legacy, id, old)];
  return candidates.find(exists) || candidates[0];
}

module.exports = { locations, itemIds, readable };
