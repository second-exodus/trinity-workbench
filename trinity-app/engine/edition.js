#!/usr/bin/env node
'use strict';

/**
 * edition.js — build a copy of this repo under a different product name.
 *
 * The code is written under one name. Another edition of the same product is
 * the same files with the technical name swapped: in file contents and in file
 * and folder names, lower case and UPPER case (folders, files, commands, env vars).
 * The Capitalized name is the product name people see and stays as it is, so the
 * other edition runs under its own technical names but still shows this product.
 *
 *     node <launcher> edition --from <name> --to <other> --out <dir>
 *
 * Only files tracked by git below the project root are copied (node_modules,
 * .env and the like stay behind; a surrounding repo, e.g. one that also holds
 * development notes, is not part of the edition). Binary files are copied as they are; only their names change.
 * The target folder must not exist yet or be empty.
 *
 * The script names no product itself, so it reads the same in every edition.
 */

const fs   = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { findProjectRoot } = require('./lib/project-root.js');

function spellings(from, to) {
  return [
    [from.toLowerCase(), to.toLowerCase()],
    [from.toUpperCase(), to.toUpperCase()],
  ];
}

function swap(text, pairs) {
  for (const [a, b] of pairs) text = text.split(a).join(b);
  return text;
}

function isBinary(buf) {
  return buf.subarray(0, 8000).includes(0);
}

function trackedFiles(root) {
  return execFileSync('git', ['ls-files', '-z'], { cwd: root, encoding: 'utf8' })
    .split('\0').filter(Boolean);
}

function build({ root, from, to, out, files = trackedFiles(root) }) {
  if (fs.existsSync(out) && fs.readdirSync(out).length) {
    throw new Error(`target folder is not empty: ${out}`);
  }
  const pairs = spellings(from, to);
  let changed = 0;
  for (const rel of files) {
    const src = path.join(root, rel);
    if (!fs.existsSync(src)) continue; // deleted but not yet committed
    const buf = fs.readFileSync(src);
    const dst = path.join(out, swap(rel, pairs));
    fs.mkdirSync(path.dirname(dst), { recursive: true });
    if (isBinary(buf)) {
      fs.writeFileSync(dst, buf);
    } else {
      const text = buf.toString('utf8');
      const next = swap(text, pairs);
      if (next !== text) changed++;
      fs.writeFileSync(dst, next);
    }
    const mode = fs.statSync(src).mode;
    if (mode & 0o111) fs.chmodSync(dst, mode);
  }
  return { files: files.length, changed };
}

module.exports = { spellings, swap, isBinary, build };

if (module === require.main) {
  const [, , ...args] = process.argv;
  const flag = name => { const i = args.indexOf(`--${name}`); return i === -1 ? null : args[i + 1]; };
  const from = flag('from'), to = flag('to'), out = flag('out');
  if (!from || !to || !out) {
    console.error('usage: edition --from <name> --to <other> --out <dir>');
    process.exit(2);
  }
  const root = findProjectRoot(process.cwd());
  try {
    const r = build({ root, from, to, out: path.resolve(out) });
    console.log(`edition "${to}": ${r.files} files copied, ${r.changed} with the name swapped → ${path.resolve(out)}`);
  } catch (e) {
    console.error(`edition: ${e.message}`);
    process.exit(1);
  }
}
