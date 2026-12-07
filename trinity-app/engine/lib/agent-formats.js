'use strict';

const fs = require('node:fs');
const path = require('node:path');

const { paths } = require('./paths.js');

/**
 * Formats for artifacts (task T-AL6J, design entwicklung/design/agent-konfiguration.html v3): how an artifact a run
 * publishes looks — the sections of a report, the columns of a table, the layout of an HTML page. Shared in the
 * project: every background agent, every role ("Liefert") and every agent team uses them, also to hand an artifact
 * from one agent to the next. One file each, like the other puzzles (it can go to the internal):
 *
 *   <agentsDir>/formats/<id>.md          (config.json → agentRuns.formats)
 *     ---
 *     name: Fehlerbericht
 *     kind: markdown | html | pdf | csv | json | image | files
 *     description: one line
 *     ---
 *     <how it looks: free text, an outline, columns, a page layout — what the AI reads>
 *
 * The built-in format "laufbericht" (the run's report) exists without a file; a file of that id replaces it.
 *
 * Template files (2026-11-25): a format can carry files of any kind next to it, in <agentsDir>/formats/<id>/ (an
 * Excel workbook, an HTML page, a Word file … whatever the AI can make). The run gets their paths and starts from a
 * copy, in the same kind of file. With files, the kind of the format is the extension of the first one (xlsx, html …);
 * the list of KINDS is only what a format without files can be. saveFile/removeFile/fileOf keep them; a name stays
 * inside the folder (no path), at most FILE_MB, at most FILES per format.
 */

const ID = /^[a-z0-9][a-z0-9-]{0,63}$/;
const KINDS = ['markdown', 'html', 'pdf', 'csv', 'json', 'image', 'files'];
const EXT = /^[a-z0-9]{1,12}$/;   // the kind of a format with template files: their extension
const FILE_NAME = /^[A-Za-z0-9][A-Za-z0-9 ._()+-]{0,119}\.[A-Za-z0-9]{1,12}$/;
const FILE_MB = 25, FILES = 10;
const slash = p => String(p).split(path.sep).join('/');
const readJson = (f, d = null) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return d; } };

function dir(root) {
  const c = (readJson(paths(root).projectConfigFile, {}) || {}).agentRuns || {};
  return path.resolve(root, c.formats || path.join(paths(root).agentsDir, 'formats'));
}
const fileOf = (root, id) => path.join(dir(root), id + '.md');
const folderOf = (root, id) => path.join(dir(root), id);
const extOf = name => (path.extname(String(name)).slice(1) || '').toLowerCase();
/** The template files of a format: [{ name, size, ext, file }] (file: the path from the project), oldest first. */
function files(root, id) {
  if (!ID.test(String(id || ''))) return [];
  const d = folderOf(root, id);
  let names = [];
  try { names = fs.readdirSync(d).filter(n => FILE_NAME.test(n)); } catch { return []; }
  return names.map(n => { const st = fs.statSync(path.join(d, n)); return st.isFile() ? { name: n, size: st.size, ext: extOf(n), at: st.mtimeMs, file: slash(path.relative(root, path.join(d, n))) } : null; })
    .filter(Boolean).sort((a, b) => a.at - b.at || a.name.localeCompare(b.name)).map(({ at, ...f }) => f);
}

const BUILTIN = {
  laufbericht: { id: 'laufbericht', name: 'Laufbericht', kind: 'markdown', builtin: true,
    description: 'The report every run writes at its end.',
    text: 'First line: "# " and a short title. Then one sentence on what came out.\n\n## What happened\n## What I changed\n## Result\n## Open' },
};

function clean(input) {
  const i = input || {};
  return {
    id: String(i.id || ''),
    name: String(i.name || i.id || '').replace(/\s+/g, ' ').trim().slice(0, 80),
    kind: KINDS.includes(i.kind) || EXT.test(String(i.kind || '')) ? String(i.kind) : 'markdown',
    description: String(i.description || '').replace(/\s+/g, ' ').trim().slice(0, 300),
    text: String(i.text || '').replace(/\r\n/g, '\n').trim(),
  };
}

function parse(text, id) {
  const src = String(text || '').replace(/^﻿/, '').replace(/\r\n/g, '\n');
  const m = src.match(/^---\n([\s\S]*?)\n---[ \t]*(?:\n|$)/);
  const meta = {};
  if (m) for (const line of m[1].split('\n')) { const kv = line.match(/^([\w-]+)\s*:\s*(.*)$/); if (kv) meta[kv[1]] = kv[2].trim(); }
  return clean({ ...meta, id, text: m ? src.slice(m[0].length) : src });
}

function render(f) {
  const d = clean(f);
  return ['---', `name: ${d.name}`, `kind: ${d.kind}`, `description: ${d.description}`, '---', '', d.text, ''].join('\n');
}

function list(root) {
  // the built-in format's sentence in the work language (the AI reads its text, the person this sentence)
  const t = require('./i18n').forProject(root);
  const out = new Map(Object.entries(BUILTIN).map(([k, v]) => [k, { ...v, description: t('arl.fmt.' + k), file: '' }]));
  let mds = [];
  try { mds = fs.readdirSync(dir(root)).filter(f => f.endsWith('.md') && ID.test(f.slice(0, -3))); } catch { /* none yet */ }
  for (const f of mds.sort()) {
    const id = f.slice(0, -3);
    const fl = files(root, id);
    const f0 = parse(fs.readFileSync(path.join(dir(root), f), 'utf8'), id);
    out.set(id, { ...f0, kind: fl.length ? fl[0].ext : f0.kind, builtin: false, file: slash(path.relative(root, path.join(dir(root), f))), files: fl });
  }
  return [...out.values()].map(f => ({ files: [], ...f }));
}
const read = (root, id) => list(root).find(f => f.id === id) || null;

function save(root, input, { was = null } = {}) {
  const d = clean(input);
  if (!ID.test(d.id)) return { ok: false, error: 'id' };
  if (!d.name) return { ok: false, error: 'name' };
  const f = fileOf(root, d.id);
  if (was !== d.id && fs.existsSync(f)) return { ok: false, error: 'exists' };
  fs.mkdirSync(path.dirname(f), { recursive: true });
  fs.writeFileSync(f, render(d));
  if (was && was !== d.id) {
    try { fs.unlinkSync(fileOf(root, was)); } catch { /* gone */ }
    // the template files go along with a new id
    if (ID.test(String(was)) && fs.existsSync(folderOf(root, was)) && !fs.existsSync(folderOf(root, d.id))) fs.renameSync(folderOf(root, was), folderOf(root, d.id));
  }
  return { ok: true, id: d.id, file: slash(path.relative(root, f)) };
}

function remove(root, id) {
  if (!ID.test(String(id || ''))) return { ok: false, error: 'id' };
  try { fs.unlinkSync(fileOf(root, id)); } catch { return { ok: false, error: 'missing' }; }
  fs.rmSync(folderOf(root, id), { recursive: true, force: true });
  return { ok: true };
}

/** A template file for a saved format (not the built-in one): buf at most FILE_MB, the name without a path. */
function saveFile(root, id, name, buf) {
  if (!ID.test(String(id || '')) || !fs.existsSync(fileOf(root, id))) return { ok: false, error: 'id' };
  if (/[\\/]/.test(String(name || ''))) return { ok: false, error: 'file' };   // a name, never a path
  const n = String(name || '').trim();
  if (!FILE_NAME.test(n) || !Buffer.isBuffer(buf) || !buf.length || buf.length > FILE_MB * 1024 * 1024) return { ok: false, error: 'file' };
  const had = files(root, id);
  if (had.length >= FILES && !had.some(f => f.name === n)) return { ok: false, error: 'file' };
  fs.mkdirSync(folderOf(root, id), { recursive: true });
  fs.writeFileSync(path.join(folderOf(root, id), n), buf);
  return { ok: true, id, name: n, file: slash(path.relative(root, path.join(folderOf(root, id), n))) };
}
function removeFile(root, id, name) {
  const n = path.basename(String(name || ''));
  if (!ID.test(String(id || '')) || !FILE_NAME.test(n)) return { ok: false, error: 'file' };
  try { fs.unlinkSync(path.join(folderOf(root, id), n)); return { ok: true }; } catch { return { ok: false, error: 'missing' }; }
}
/** The path of one template file, or null (the name is checked; nothing outside the folder). */
function filePath(root, id, name) {
  const n = path.basename(String(name || ''));
  if (!ID.test(String(id || '')) || !FILE_NAME.test(n)) return null;
  const p = path.join(folderOf(root, id), n);
  return fs.existsSync(p) ? p : null;
}

/** Who uses a format: the background agents whose artifacts name it. */
function usedBy(root, id) {
  return require('./agent-runs').list(root).filter(d => (d.artifacts || []).some(a => a.how === 'format' && a.format === id)).map(d => d.id);
}

module.exports = { ID, KINDS, EXT, FILE_MB, FILES, BUILTIN, dir, fileOf, folderOf, files, clean, parse, render, list, read, save, remove, usedBy, saveFile, removeFile, filePath };
