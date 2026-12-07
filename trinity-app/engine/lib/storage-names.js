'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

function stat(file) {
  try { return fs.lstatSync(file); } catch (e) { if (e.code !== 'ENOENT' && e.code !== 'ENOTDIR') throw e; }
}

const reported = new Set();
function report(from, to, reason) {
  const message = `Trinity storage migration: ${from} → ${to} (${reason})`;
  if (!reported.has(message)) {
    reported.add(message);
    console.warn(message);
  }
}

function migrate(root, from, to) {
  if (from === to) return to;
  try {
    const source = stat(from);
    if (!source) return to;
    const target = stat(to);
    if (source.isSymbolicLink() || target?.isSymbolicLink()) {
      report(from, to, 'symbolic link');
    } else if (source.isDirectory() && target?.isDirectory()) {
      for (const name of fs.readdirSync(from)) migrate(root, path.join(from, name), path.join(to, name));
      if (fs.readdirSync(from).length === 0) fs.rmdirSync(from);
    } else if (target) {
      report(from, to, 'destination already exists');
    } else {
      fs.mkdirSync(path.join(to, '..'), { recursive: true });
      const git = args => execFileSync('git', args, { cwd: root, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'], encoding: 'utf8' }).trim();
      try {
        const top = git(['rev-parse', '--show-toplevel']);
        const inside = file => { const rel = path.relative(top, file); return rel && rel !== '..' && !path.isAbsolute(rel) && !rel.startsWith('..' + path.sep); };
        if (inside(from) && inside(to) && git(['ls-files', '--', from]) &&
            !git(['status', '--porcelain', '--untracked-files=all', '--ignored', '--', from, to])) {
          git(['mv', '--', from, to]);
          return to;
        }
      } catch { /* Outside Git, or Git could not stage the move. */ }
      if (source.isDirectory()) {
        if (process.platform === 'win32') {
          try { fs.renameSync(from, to); return to; } catch (e) {
            if (!['EXDEV', 'EACCES', 'EPERM', 'EEXIST', 'ENOTEMPTY'].includes(e.code)) throw e;
          }
        }
        // Reserve the destination before moving children so a concurrent writer cannot be overwritten.
        try {
          fs.mkdirSync(to);
        } catch (e) {
          if (e.code !== 'EEXIST') throw e;
        }
        if (stat(to)?.isDirectory()) {
          for (const name of fs.readdirSync(from)) migrate(root, path.join(from, name), path.join(to, name));
          if (fs.readdirSync(from).length === 0) fs.rmdirSync(from);
        } else report(from, to, 'destination already exists');
      } else if (source.isFile()) {
        try { fs.linkSync(from, to); } catch (e) {
          if (e.code === 'EEXIST') { report(from, to, 'destination already exists'); return to; }
          if (!['EXDEV', 'EPERM', 'ENOTSUP'].includes(e.code)) throw e;
          fs.copyFileSync(from, to, fs.constants.COPYFILE_EXCL);
        }
        fs.unlinkSync(from);
      } else report(from, to, 'unsupported file type');
    }
  } catch (e) {
    if (e.code !== 'ENOENT') report(from, to, e.message);
  }
  return to;
}

const sibling = (root, parent, from, to) => migrate(root, path.join(parent, from), path.join(parent, to));

module.exports = { migrate, sibling, stat };
