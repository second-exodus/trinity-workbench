'use strict';

const fs   = require('node:fs');
const path = require('node:path');

const { paths } = require('./paths.js');
const flows = require('./flows.js');

/**
 * Hook scripts every hook can use ("dann: Skript ausführen"), whatever source fired it:
 * <brain>/hooks/scripts/<name>.<ext>. Einstellungen › Hooks › Skripte creates and edits them.
 *
 * The description is the comment block at the top (after a #! line), then a blank line, then
 * the code — so the file says itself what it is for:
 *
 *   // Prüft die geänderten .ts-Dateien mit ESLint.
 *   // Rot: der Commit bricht ab.
 *
 *   const vars = JSON.parse(require('node:fs').readFileSync(0, 'utf8') || '{}');
 *
 * A script gets the hook's variables as JSON on stdin and as TRINITY_<NAME>; exit 0 is fine,
 * anything else is an error (the hook's "bei Fehler" decides).
 *
 * Any other file ending works too (.rb, .ts, .go, …). Trinity does not know its comment sign,
 * so its description and how it starts sit in <scripts>/run.json:
 *
 *   { "run": { "rb": "ruby {file}", "ts": "npx tsx {file}", "pl": "" },
 *     "about": { "pruefe.rb": "Prüft …" } }
 *
 * An empty start command: the system's own program for that ending (file association).
 */

const LANGS = {
  js:  { comment: '//', label: 'JavaScript (Node)', starter: "const vars = JSON.parse(require('node:fs').readFileSync(0, 'utf8') || '{}');\n// vars.file, vars.command, … — exit code 0: alles gut, sonst Fehler\nconsole.log('ok');\n" },
  ps1: { comment: '#', label: 'PowerShell', starter: "$vars = [Console]::In.ReadToEnd() | ConvertFrom-Json\n# $vars.file, $env:TRINITY_FILE, … — exit 0: alles gut, sonst Fehler\nexit 0\n" },
  sh:  { comment: '#', label: 'Shell', shebang: '#!/bin/sh', starter: "# $TRINITY_FILE, $TRINITY_COMMAND, … — exit 0: alles gut, sonst Fehler\nexit 0\n" },
  py:  { comment: '#', label: 'Python', starter: "import json, sys\nvars = json.load(sys.stdin)\n# vars['file'], vars['command'], … — exit 0: alles gut, sonst Fehler\n" },
  cmd: { comment: 'REM', label: 'Windows (cmd)', starter: "@echo off\nREM %TRINITY_FILE%, %TRINITY_COMMAND%, … — exit /b 0: alles gut, sonst Fehler\nexit /b 0\n" },
};
const EXT = { js: 'js', cjs: 'js', mjs: 'js', ps1: 'ps1', sh: 'sh', py: 'py', cmd: 'cmd', bat: 'cmd' };
const NAME = /^[a-z0-9][a-z0-9._-]{0,63}$/i;
const EXT_OK = /^[a-z0-9]{1,10}$/;
const RUN = 'run.json';

const slash = s => s.split(path.sep).join('/');
const dir = root => path.join(paths(root).hooksDir, 'scripts');
const extOf = file => path.extname(file).slice(1).toLowerCase();

/** run.json: start commands of the other endings and the descriptions of their scripts. */
function readRun(root) {
  try { const j = JSON.parse(fs.readFileSync(path.join(dir(root), RUN), 'utf8')); return { run: j.run && typeof j.run === 'object' ? j.run : {}, about: j.about && typeof j.about === 'object' ? j.about : {} }; }
  catch { return { run: {}, about: {} }; }
}
function writeRun(root, r) {
  const file = path.join(dir(root), RUN);
  if (!Object.keys(r.run).length && !Object.keys(r.about).length) { fs.rmSync(file, { force: true }); return file; }
  fs.mkdirSync(dir(root), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(r, null, 2) + '\n', 'utf8');
  return file;
}
/** The start command of an ending of its own: '' = the system's program, null = not one of them. */
const runOf = (root, ext) => { const r = readRun(root).run; const e = String(ext || '').replace(/^\./, '').toLowerCase(); return Object.prototype.hasOwnProperty.call(r, e) ? String(r[e] ?? '') : null; };

/** A known language, an ending with an entry in run.json, or (in the shared folder) any file. */
const langOf = (file, root, any = false) => {
  const e = extOf(file);
  if (EXT[e]) return EXT[e];
  if (!EXT_OK.test(e) || path.basename(file) === RUN) return null;
  return any || (root && runOf(root, e) !== null) ? e : null;
};

/** Description (the top comment block) and code. */
function parse(text, lang) {
  if (!LANGS[lang]) return { description: '', code: String(text || '').replace(/\r\n/g, '\n') };
  const c = LANGS[lang].comment;
  const lines = String(text || '').replace(/\r\n/g, '\n').split('\n');
  const shebang = lines[0] && lines[0].startsWith('#!') ? lines.shift() : '';
  const desc = [];
  let i = 0;
  const isComment = l => l.trim().toUpperCase().startsWith(c.toUpperCase());
  while (i < lines.length && isComment(lines[i])) { desc.push(lines[i].trim().slice(c.length).replace(/^ /, '')); i++; }
  // a comment block is the description only when a blank line ends it
  if (desc.length && (i >= lines.length || lines[i].trim() !== '')) return { description: '', code: (shebang ? shebang + '\n' : '') + lines.join('\n') };
  while (i < lines.length && lines[i].trim() === '') i++;
  return { description: desc.join('\n').trim(), code: (shebang ? shebang + '\n' : '') + lines.slice(i).join('\n') };
}

function render({ description, code }, lang) {
  if (!LANGS[lang]) return String(code || '').replace(/\r\n/g, '\n').replace(/\s*$/, '\n');
  const L = LANGS[lang];
  let body = String(code || '').replace(/\r\n/g, '\n');
  let shebang = '';
  if (body.startsWith('#!')) { shebang = body.slice(0, body.indexOf('\n') + 1 || body.length); body = body.slice(shebang.length); }
  else if (L.shebang) shebang = L.shebang + '\n';
  const desc = String(description || '').replace(/\r\n/g, '\n').trim();
  const head = desc ? desc.split('\n').map(l => `${L.comment} ${l}`.trimEnd()).join('\n') + '\n\n' : '';
  return shebang + head + body.replace(/^\n+/, '').replace(/\s*$/, '\n');
}

/** Which hooks run a script (by its name, in their own list of actions). */
function usedBy(root, name) {
  try { return require('./hooks').list(root).filter(h => (h.do || []).some(a => a.type === 'script' && a.value.trim() === name)).map(h => ({ id: h.id, name: h.name })); }
  catch { return []; }
}

/** Every shared script: { name, lang, description, code, file, usedBy, run } (run: only for endings of their own). */
function list(root) {
  let files = [];
  try { files = fs.readdirSync(dir(root)).filter(f => !f.startsWith('.') && langOf(f, root, true) && fs.statSync(path.join(dir(root), f)).isFile()).sort(); } catch { return []; }
  const own = readRun(root);
  return files.map(f => {
    const lang = langOf(f, root, true);
    const p = parse(fs.readFileSync(path.join(dir(root), f), 'utf8'), lang);
    if (!LANGS[lang]) Object.assign(p, { description: String(own.about[f] || ''), run: String(own.run[lang] ?? '') });
    return { name: f, lang, ...p, file: slash(path.relative(root, path.join(dir(root), f))), usedBy: usedBy(root, f) };
  });
}

/**
 * Save a script. A new name renames the file, and the hooks that ran it under the old name get
 * the new one (own and referenced hooks; Trinity's own hooks never use shared scripts).
 */
function save(root, input, { was = null, commit = false } = {}) {
  const asked = String(input?.lang || 'js').trim().replace(/^\./, '').toLowerCase();
  const lang = EXT[asked] || asked;
  if (!EXT_OK.test(lang)) return { ok: false, error: 'lang' };
  const base = String(input?.name || '').trim().replace(new RegExp(`\\.(js|cjs|mjs|ps1|sh|py|cmd|bat|${lang})$`, 'i'), '');
  const name = base ? `${flows.toTaskSlug(base).slice(0, 60) || base}.${lang}` : '';
  if (!name || !NAME.test(name) || name === RUN) return { ok: false, error: 'name' };
  const file = path.join(dir(root), name);
  if (name !== was && fs.existsSync(file)) return { ok: false, error: 'exists' };
  if (was && !fs.existsSync(path.join(dir(root), was))) return { ok: false, error: 'missing' };
  fs.mkdirSync(dir(root), { recursive: true });
  fs.writeFileSync(file, render(input, lang), { encoding: 'utf8', mode: 0o755 });
  const touched = [file];
  // an ending of its own: start command and description in run.json
  const own = readRun(root);
  const before = JSON.stringify(own);
  if (was) delete own.about[was];
  if (!LANGS[lang]) {
    own.run[lang] = String(input?.run || '').trim();
    const desc = String(input?.description || '').replace(/\r\n/g, '\n').trim();
    if (desc) own.about[name] = desc; else delete own.about[name];
  }
  if (JSON.stringify(own) !== before) touched.push(writeRun(root, own));
  if (was && was !== name) {
    fs.rmSync(path.join(dir(root), was), { force: true });
    touched.push(path.join(dir(root), was));
    const hooks = require('./hooks');
    for (const h of hooks.list(root).filter(x => x.origin !== 'trinity' && (x.do || []).some(a => a.type === 'script' && a.value.trim() === was))) {
      const r = hooks.save(root, { ...h, do: h.do.map(a => (a.type === 'script' && a.value.trim() === was ? { ...a, value: name } : a)) }, { was: h.id });
      if (r.ok) touched.push(path.join(h.dir, h.origin === 'ref' ? path.basename(h.abs) : 'HOOK.md'));
    }
  }
  const r = commit ? flows.commitChangedFiles(root, touched.filter(f => !path.relative(root, f).startsWith('..')), 'trinity: ' + require('./i18n').commitMsg(root, 'script', { name }), false) : {};
  return { ok: true, script: list(root).find(s => s.name === name), touched, committed: !!r.committed, error: r.error || null };
}

function remove(root, name, { commit = false } = {}) {
  const file = path.join(dir(root), String(name || ''));
  if (!NAME.test(String(name || '')) || !fs.existsSync(file)) return { ok: false, error: 'missing' };
  const users = usedBy(root, name);
  fs.rmSync(file, { force: true });
  const touched = [file];
  const own = readRun(root);
  if (own.about[name] !== undefined) { delete own.about[name]; touched.push(writeRun(root, own)); }
  const r = commit ? flows.commitChangedFiles(root, touched, 'trinity: ' + require('./i18n').commitMsg(root, 'script.removed', { name }), false) : {};
  return { ok: true, usedBy: users, committed: !!r.committed, error: r.error || null };
}

/** The known languages, then the endings of their own (from run.json) with their start command. */
const langs = root => [
  ...Object.entries(LANGS).map(([id, l]) => ({ id, label: l.label, starter: (l.shebang ? l.shebang + '\n' : '') + l.starter })),
  ...(root ? Object.entries(readRun(root).run).filter(([id]) => EXT_OK.test(id) && !LANGS[id] && !EXT[id]).map(([id, run]) => ({ id, label: '.' + id, starter: '', own: true, run: String(run ?? '') })) : []),
];

module.exports = { list, save, remove, parse, render, usedBy, langs, langOf, runOf, dir, LANGS };
