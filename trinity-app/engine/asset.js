#!/usr/bin/env node
'use strict';

/**
 * asset.js — assets from the command line (lib/assets.js). The AI uses it to write the sentence
 * for a picture it saw; a hook that uploads later uses it to give back the link.
 *
 *   node trinity.js asset describe <file> "<one sentence what it shows>" [--no-commit]
 *   node trinity.js asset uploaded <file> <url> [--no-commit]     → the asset points to the link, the file goes
 *   node trinity.js asset list [--json]
 *   node trinity.js asset import <file|folder>… --folder <folder> [--title …] [--date 2026-11-03] [--description …]
 *        [--source <url>] [--level B] [--list <files.json>] [--rename] [--move] [--store git|lfs|local] [--dry] [--no-commit]
 *        → files as they are into a folder of the library, with their rows in ASSETS.md (lib/assets.js importExisting);
 *          --list: a JSON array of { from, name, title, date, description, source, level } (paths from where you are);
 *          big ones (above a type's limit, or together above assets.askAbove) stop and ask for --store (exit 3)
 *   node trinity.js asset siblings                          → the sibling repos of place.yaml and where each lies here
 *   node trinity.js asset sibling <name> <folder|"">        → where a sibling lies on this computer (~/.trinity/repos.json)
 */

const path = require('node:path');
const { findProjectRoot } = require('./lib/paths.js');
const assets = require('./lib/assets');
const flows = require('./lib/flows.js');
const i18n = require('./lib/i18n');

const ROOT = findProjectRoot(process.cwd());
const [, , cmd, ...args] = process.argv;
const flag = name => args.includes(name);
const positional = args.filter(a => !a.startsWith('--'));
function fail(msg) { console.error(`✗ ${msg}`); process.exit(1); }
const relOf = f => path.relative(ROOT, path.resolve(process.cwd(), f)).split(path.sep).join('/');

if (cmd === 'describe') {
  const [file, ...words] = positional;
  const text = words.join(' ').trim();
  if (!file || !text) fail('usage: asset describe <file> "<sentence>"');
  const f = assets.describe(ROOT, { file: relOf(file), text });
  if (!f) fail('no such asset: ' + file);
  if (!flag('--no-commit')) flows.commitChangedFiles(ROOT, [f], 'trinity: ' + i18n.commitMsg(ROOT, 'asset.described', { name: path.basename(file) }), false);
  console.log('✓ ' + path.relative(ROOT, f).split(path.sep).join('/'));
} else if (cmd === 'uploaded') {
  const [file, url] = positional;
  if (!file || !url) fail('usage: asset uploaded <file> <url>');
  const r = assets.uploaded(ROOT, relOf(file), url);
  if (!r.ok) fail(r.error);
  if (!flag('--no-commit')) flows.commitChangedFiles(ROOT, r.touched, 'trinity: ' + i18n.commitMsg(ROOT, 'asset.uploaded', { name: path.basename(file) }), false);
  console.log('✓ ' + url);
} else if (cmd === 'list') {
  const all = assets.list(ROOT);
  if (flag('--json')) console.log(JSON.stringify(all, null, 2));
  else for (const a of all) console.log(`${a.type.padEnd(9)} ${a.url || a.file}${a.description ? '  — ' + a.description : ''}`);
} else if (cmd === 'import') {
  // options with a value: --folder x; what is left are the files
  const VAL = ['--folder', '--title', '--date', '--description', '--source', '--level', '--store', '--list'];
  const opt = {}, files = [];
  for (let i = 0; i < args.length; i++) {
    if (VAL.includes(args[i])) opt[args[i].slice(2)] = args[++i];
    else if (!args[i].startsWith('--')) files.push(path.resolve(process.cwd(), args[i]));
  }
  if (opt.list) {
    let list;
    try { list = JSON.parse(require('fs').readFileSync(path.resolve(process.cwd(), opt.list), 'utf8')); } catch (e) { fail('--list: ' + e.message); }
    if (!Array.isArray(list)) fail('--list: a JSON array');
    for (const e of list) files.push({ ...e, from: path.resolve(process.cwd(), String(e.from || '')) });
  }
  if (!files.length || !opt.folder) fail('usage: asset import <file|folder>… --folder <folder> [--date …] [--source …] [--level …] [--store git|lfs|local]');
  const folder = opt.folder.startsWith('{') ? opt.folder : relOf(opt.folder);
  const r = assets.importExisting(ROOT, files, { folder, keepName: !flag('--rename'), title: opt.title, date: opt.date, description: opt.description,
    source: opt.source, level: opt.level, move: flag('--move'), store: opt.store || '', dry: flag('--dry') });
  const mb = n => (n / 1048576).toFixed(1) + ' MB';
  if (!r.ok && r.error === 'ask') {
    console.error(`? ${r.files} files, ${mb(r.total)} together (asks above ${r.askAbove} MB)` + (r.over.length ? `; above their type's limit: ${r.over.map(o => `${o.file} (${mb(o.size)} > ${o.max} MB)`).join(', ')}` : ''));
    console.error('  where to? --store git (as they are) | lfs (big and binary files through git LFS' + (r.lfs.ok ? '' : `, not ready here: ${r.lfs.why}`) + ') | local (the folder stays out of git, only on this machine)');
    process.exit(3);
  }
  if (!r.ok) fail(r.error + (r.files ? ': ' + [].concat(r.files).join(', ') : r.file ? ': ' + r.file : r.why ? ': ' + r.why : r.folder ? ': ' + r.folder : ''));
  if (r.dry) { for (const x of r.plan) console.log(`${x.action.padEnd(8)} ${x.file}${x.over ? '  (over its limit)' : ''}`); console.log(`= ${r.plan.length} files, ${mb(r.total)} to copy, store ${r.store}`); process.exit(0); }
  if (!flag('--no-commit')) flows.commitChangedFiles(ROOT, r.touched, 'trinity: ' + i18n.commitMsg(ROOT, 'asset.imported', { n: r.files.length + r.registered.length, folder }), false);
  console.log(`✓ ${r.files.length} copied, ${r.registered.length} registered, ${mb(r.total)}, ${r.store}`);
} else if (cmd === 'siblings') {
  const S = require('./lib/asset-siblings');
  const all = S.list(ROOT);
  if (!all.length) console.log('(place.yaml names no siblings)');
  for (const x of all) console.log(`${x.name.padEnd(24)} ${x.dir ? x.dir + (x.workbench ? '' : '  (no workbench)') + `  [${x.how}]` : 'not on this computer' + (x.url ? '  ' + x.url : '')}`);
} else if (cmd === 'sibling') {
  const [name, dir = ''] = positional;
  if (!name) fail('usage: asset sibling <name> <folder|"">');
  const r = require('./lib/asset-siblings').remember(ROOT, name, dir ? path.resolve(process.cwd(), dir) : '');
  if (!r.ok) fail(r.error);
  console.log('✓ ' + r.file);
} else {
  fail('usage: asset describe | uploaded | list | import | siblings | sibling');
}
