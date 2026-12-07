'use strict';

const fs   = require('node:fs');
const path = require('node:path');

const paths = require('./paths').paths;

/**
 * Verweise zwischen Dateien (design entwicklung/design/projekt-dokumente.html D): which text file links to which.
 * Read from the Markdown links that are already in the files — [Text](pfad.md) — never from a block of its own.
 * A link counts when it points to a file inside the project; web addresses and anchors in the same file do not.
 * A link to a file that is not there is „ins Leere“ (broken).
 *
 *   index(root)            { out: Map<file, [{ to, line, broken }]>, in: Map<file, [file]> }   files relative to root
 *   about(root, file)      { from: [file], to: [file], broken: [{ to, line }] }
 *   countsIn(root, files)  { file: number of other files that link to it }
 *   breaking(root, files)  links from files that stay to the given ones: [{ from, to }] — what deleting them breaks
 *
 * The walk is the one of „+ Dokument hinzufügen“ (project-docs findFiles): the start folder, without hidden folders,
 * node_modules and Trinity's own program, at most SCAN files; text files over MAX_BYTES are not read.
 */
const TEXT = /\.(md|markdown|txt)$/i;
const SCAN = 20000;
const MAX_BYTES = 1024 * 1024;
const LINK = /\[[^\]\n]*\]\(\s*<?([^)\s>]+)>?(?:\s+"[^"]*")?\s*\)/g;

const slash = s => s.split(path.sep).join('/');
const rel = (root, f) => slash(path.relative(root, f));

function textFiles(root) {
  const host = paths(root).host;
  const app = paths(root).appDir ? path.resolve(paths(root).appDir) : null;
  const out = [];
  let seen = 0;
  const walk = (d, depth) => {
    if (seen > SCAN || depth > 8) return;
    let items = [];
    try { items = fs.readdirSync(d, { withFileTypes: true }); } catch { return; }
    for (const it of items) {
      if (it.name.startsWith('.') || it.name === 'node_modules') continue;
      const f = path.join(d, it.name);
      if (it.isDirectory()) { if (f !== app) walk(f, depth + 1); continue; }
      if (++seen > SCAN) return;
      if (it.isFile() && TEXT.test(it.name)) out.push(f);
    }
  };
  walk(host, 0);
  return out;
}

/** The links of one file's text, as absolute paths (null for one that leaves the project). */
function linksOf(root, file, text) {
  const host = paths(root).host;
  const found = [];
  const lines = String(text).split(/\r?\n/);
  let fence = false;
  lines.forEach((l, i) => {
    if (/^\s*(```|~~~)/.test(l)) { fence = !fence; return; }
    if (fence) return;
    for (const m of l.matchAll(LINK)) {
      let target = m[1];
      if (/^[a-z][a-z0-9+.-]*:/i.test(target) || target.startsWith('#') || target.startsWith('//')) continue;
      target = target.split('#')[0].split('?')[0];
      if (!target) continue;
      try { target = decodeURIComponent(target); } catch { /* keep as written */ }
      const abs = target.startsWith('/') ? path.join(host, target) : path.resolve(path.dirname(file), target);
      const inHost = path.relative(host, abs);
      if (inHost.startsWith('..') || path.isAbsolute(inHost)) continue;
      found.push({ abs, line: i + 1 });
    }
  });
  return found;
}

function index(root) {
  const out = new Map(), into = new Map();
  for (const f of textFiles(root)) {
    let text;
    try { if (fs.statSync(f).size > MAX_BYTES) continue; text = fs.readFileSync(f, 'utf8'); } catch { continue; }
    const from = rel(root, f);
    const list = [];
    for (const { abs, line } of linksOf(root, f, text)) {
      if (abs === f) continue;
      const to = rel(root, abs);
      const broken = !fs.existsSync(abs);
      list.push({ to, line, broken });
      if (!broken) { if (!into.has(to)) into.set(to, new Set()); into.get(to).add(from); }
    }
    if (list.length) out.set(from, list);
  }
  return { out, in: new Map([...into].map(([k, v]) => [k, [...v].sort()])) };
}

const norm = (root, f) => rel(root, path.resolve(root, f));

function about(root, file) {
  const f = norm(root, file);
  const ix = index(root);
  const mine = ix.out.get(f) || [];
  return {
    from: ix.in.get(f) || [],
    to: [...new Set(mine.filter(l => !l.broken).map(l => l.to))],
    broken: mine.filter(l => l.broken).map(l => ({ to: l.to, line: l.line })),
  };
}

function countsIn(root, files) {
  const ix = index(root);
  return Object.fromEntries(files.map(f => [f, (ix.in.get(norm(root, f)) || []).length]));
}

function breaking(root, files) {
  const gone = new Set(files.map(f => norm(root, f)));
  const ix = index(root);
  const out = [];
  for (const to of gone) for (const from of ix.in.get(to) || []) if (!gone.has(from)) out.push({ from, to });
  return out;
}

module.exports = { index, about, countsIn, breaking, linksOf, textFiles };
