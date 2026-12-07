'use strict';
/**
 * pipelines.js — the pipeline files of a project, for code blocks (the Pipeline-Baukasten, design
 * entwicklung/design/seiten-pipeline.html). Reading: `trinity.data('pipelines')`. Writing: a block that
 * declares "writes": ["pipelines"] asks with `trinity.save('pipelines', { path, text })`; the workbench
 * shows the change and writes only after the person confirms (core/blockframe.js). Nothing is committed.
 *
 * Which files: Azure Pipelines (azure-pipelines*.yml, .azure-pipelines/, pipelines/), GitHub Actions
 * (.github/workflows/), GitLab CI (.gitlab-ci.yml), and any other YAML file in git whose top level
 * has stages:, jobs: or steps: next to trigger:/pool:/on:.
 */
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const MAX = 200000;          // bytes per file
const MAX_FILES = 60;
const YML = /\.ya?ml$/i;

const slash = s => s.replace(/\\/g, '/');
function formatOf(rel, text) {
  if (/^\.github\/workflows\//.test(rel)) return 'github';
  if (/(^|\/)\.gitlab-ci\.ya?ml$/.test(rel)) return 'gitlab';
  if (/(^|\/)azure-pipelines[^/]*\.ya?ml$/i.test(rel) || /^\.azure-pipelines\//.test(rel) || /^(trigger|pool|stages|extends):/m.test(text)) return 'azure';
  return 'yaml';
}
/** A path that may hold a pipeline (also for a new file). */
const allowed = rel => YML.test(rel) && (
  /^azure-pipelines[^/]*\.ya?ml$/i.test(rel) || /^\.azure-pipelines\//.test(rel) || /^pipelines\//.test(rel)
  || /^\.github\/workflows\/[^/]+$/.test(rel) || /^\.gitlab-ci\.ya?ml$/.test(rel) || /(^|\/)(ci|build|deploy)\/[^/]+\.ya?ml$/i.test(rel));
const looksLike = text => /^(stages|jobs|steps):/m.test(text) && /^(trigger|pr|pool|on|stages|variables|resources|schedules|name|extends|image|workflow):/m.test(text);

function gitFiles(root) {
  try {
    return execFileSync('git', ['ls-files', '-co', '--exclude-standard', '--', '*.yml', '*.yaml', '.github/workflows/*'], { cwd: root, stdio: ['ignore', 'pipe', 'ignore'], maxBuffer: 1 << 24 })
      .toString().split('\n').filter(Boolean).map(slash);
  } catch {
    // not a git folder: the usual places only
    const out = [];
    for (const f of fs.readdirSync(root)) if (YML.test(f)) out.push(f);
    const wf = path.join(root, '.github', 'workflows');
    try { for (const f of fs.readdirSync(wf)) if (YML.test(f)) out.push('.github/workflows/' + f); } catch { /* none */ }
    return out;
  }
}

// the project's code lives in the start folder (hostDir), the workbench may be a folder in it
const hostOf = root => { try { return require('./paths').hostOf(root); } catch { return root; } };
const wbOf = root => { try { return require('./paths').fromHost(root); } catch { return ''; } };
const skip = rel => /(^|\/)(node_modules|\.trinity|trinity-app|dist|\.cache)\//.test(rel);

/** Every pipeline file: { path, format, text }, the usual places first. */
function list(root) {
  const host = hostOf(root), wb = wbOf(root);
  const out = [];
  for (const rel of gitFiles(host)) {
    if (out.length >= MAX_FILES || skip(rel) || !YML.test(rel) || (wb && (rel + '/').startsWith(wb + '/'))) continue;
    const abs = path.join(host, rel);
    let text;
    try { const st = fs.statSync(abs); if (!st.isFile() || st.size > MAX) continue; text = fs.readFileSync(abs, 'utf8'); } catch { continue; }
    if (!allowed(rel) && !looksLike(text)) continue;
    out.push({ path: rel, format: formatOf(rel, text), text });
  }
  const rank = p => (p.format === 'azure' ? 0 : p.format === 'github' ? 1 : p.format === 'gitlab' ? 2 : 3);
  return out.sort((a, b) => rank(a) - rank(b) || a.path.localeCompare(b.path));
}

// characters that hide or turn text (bidi controls, zero width, other controls but tab)
const HIDDEN = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f\u200b-\u200f\u202a-\u202e\u2060-\u2064\u2066-\u2069\ufeff]/;
const RISKY = /\$\{\{\s*secrets\.|\$\((?:[A-Za-z_]*(?:TOKEN|SECRET|KEY|PASSWORD|PAT)[A-Za-z_]*)\)|\b(?:curl|wget|Invoke-WebRequest|Invoke-RestMethod|iwr|irm|nc|scp)\b|https?:\/\//i;

/**
 * What changes, line by line, for the confirmation: the lines between the common start and end, with two lines
 * around them; each { t: ' ' | '-' | '+', s, n }. Long changes are cut (more: how many lines are not shown).
 */
function diff(before, after, { max = 400 } = {}) {
  const a = before.split('\n'), b = after.split('\n');
  let p = 0; while (p < a.length && p < b.length && a[p] === b[p]) p++;
  let q = 0; while (q < a.length - p && q < b.length - p && a[a.length - 1 - q] === b[b.length - 1 - q]) q++;
  const out = [];
  for (let i = Math.max(0, p - 2); i < p; i++) out.push({ t: ' ', s: a[i], n: i + 1 });
  for (let i = p; i < a.length - q; i++) out.push({ t: '-', s: a[i], n: i + 1 });
  for (let i = p; i < b.length - q; i++) out.push({ t: '+', s: b[i], n: i + 1 });
  for (let i = b.length - q; i < Math.min(b.length, b.length - q + 2); i++) out.push({ t: ' ', s: b[i], n: i + 1 });
  return { lines: out.slice(0, max), more: Math.max(0, out.length - max) };
}

/** Lines added and removed (a count for the confirmation, not a patch). */
function count(before, after) {
  const a = before.split('\n'), b = after.split('\n');
  const left = new Map();
  for (const l of a) left.set(l, (left.get(l) || 0) + 1);
  let added = 0;
  for (const l of b) { const n = left.get(l) || 0; if (n) left.set(l, n - 1); else added++; }
  let removed = 0;
  for (const n of left.values()) removed += n;
  return { added, removed };
}

/**
 * Check (and with write: true, write) one pipeline file. The path must be a pipeline file of the
 * project already, or a new one at a usual place. Returns { ok, path, isNew, added, removed } or { ok: false, error }.
 */
function save(root, value, { write = false } = {}) {
  const v = value || {};
  const rel = slash(String(v.path || '')).replace(/^\.\//, '');
  const text = String(v.text == null ? '' : v.text);
  if (!rel || rel.includes('..') || path.isAbsolute(rel) || /^[a-z]:/i.test(rel)) return { ok: false, error: 'Kein gültiger Pfad im Projekt.' };
  // a path a person can read as it is: plain characters only
  if (/[^\x21-\x7e]/.test(rel.replace(/ /g, '_'))) return { ok: false, error: 'Der Pfad enthält Zeichen, die man nicht sicher lesen kann.' };
  if (!YML.test(rel)) return { ok: false, error: 'Nur .yml- oder .yaml-Dateien.' };
  if (Buffer.byteLength(text) > MAX) return { ok: false, error: 'Die Datei ist zu groß (höchstens 200 KB).' };
  const host = hostOf(root);
  const abs = path.resolve(host, rel);
  if (!abs.startsWith(path.resolve(host) + path.sep)) return { ok: false, error: 'Kein gültiger Pfad im Projekt.' };
  // the real place: no symlink or junction may lead out of the project, the file itself is no link
  try {
    const realHost = fs.realpathSync(host);
    let dir = path.dirname(abs); while (!fs.existsSync(dir)) dir = path.dirname(dir);
    const realDir = fs.realpathSync(dir);
    if (realDir !== realHost && !realDir.startsWith(realHost + path.sep)) return { ok: false, error: 'Kein gültiger Pfad im Projekt.' };
    if (fs.existsSync(abs) && fs.lstatSync(abs).isSymbolicLink()) return { ok: false, error: 'Die Datei ist eine Verknüpfung.' };
  } catch { return { ok: false, error: 'Kein gültiger Pfad im Projekt.' }; }
  const known = list(root).some(p => p.path === rel);
  const exists = fs.existsSync(abs);
  if (!known && (exists || !allowed(rel))) return { ok: false, error: `„${rel}“ ist keine Pipeline-Datei dieses Projekts.` };
  const before = exists ? fs.readFileSync(abs, 'utf8') : '';
  // the file keeps its line endings
  const out = before.includes('\r\n') ? text.replace(/\r?\n/g, '\r\n') : text;
  const b0 = before.replace(/\r\n/g, '\n'), t0 = text.replace(/\r\n/g, '\n');
  const d = diff(b0, t0);
  const added = d.lines.filter(l => l.t === '+').map(l => l.s).join('\n');
  const warn = [
    ...(/^\.github\/workflows\/|(^|\/)\.gitlab-ci\.ya?ml$|^azure-pipelines|^\.azure-pipelines\//.test(rel) ? ['ci'] : []),
    ...(HIDDEN.test(t0) ? ['hidden'] : []),
    ...(RISKY.test(added) ? ['risky'] : []),
  ];
  const r = { ok: true, path: rel, isNew: !exists, ...count(b0, t0), diff: d.lines, more: d.more, warn };
  if (write) { fs.mkdirSync(path.dirname(abs), { recursive: true }); fs.writeFileSync(abs, out, 'utf8'); }
  return r;
}

module.exports = { list, save, formatOf, allowed, diff };
