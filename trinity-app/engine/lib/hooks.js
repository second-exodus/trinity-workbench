'use strict';

const fs   = require('node:fs');
const mkdirp = dir => fs.mkdirSync(dir, { recursive: true });
const path = require('node:path');
const { execFileSync, spawn } = require('node:child_process');

const { paths, call } = require('./paths');
const flows = require('./flows.js');
const sources = require('./hook-sources');

/**
 * Hooks: when something happens, Trinity does something — always, without the AI having to
 * remember it. A hook is a sentence:
 *
 *   Wenn   <sources> · <event>        e.g. Git · vor dem Commit; or Claude Code + Copilot + Cursor · vor einem Shell-Befehl
 *   nur wenn <var> <op> <value> …     e.g. {dateien} enthält *.ts
 *   dann   <action> …                 Befehl · Skript · blockieren mit Grund · der KI mitgeben · Aufgabe anlegen
 *   bei Fehler  block | tell | ignore
 *
 * One folder per hook: <brain>/hooks/<id>/HOOK.md (scripts may sit next to it). Hooks that come
 * with Trinity live in <app>/setup/hooks/<id>/; an own hook of the same id wins (editing one
 * makes the copy). Hook files somewhere else (a shared folder, another repository) are referenced,
 * not copied: config.json → hooks.refs: ["../team-hooks/lint-check.md", "../team-hooks", …] — a
 * file of any name (its name is the id), a folder with a HOOK.md, or a folder of hook files;
 * editing one changes that file.
 *
 * Scripts ("dann: Skript ausführen"): a name is looked up in the hook's own folder first, then in
 * <brain>/hooks/scripts/, shared by every hook; a path (with /) is taken as it is. On / off is per project (config.json → hooks.off).
 *
 *   ---
 *   name: "Lint vor Commit"
 *   description: "Kein Commit mit Lint-Fehlern."
 *   sources: ["git"]
 *   when: "pre-commit"
 *   if: [{ "var": "dateien", "op": "contains", "value": "*.ts" }]
 *   do: [{ "type": "run", "value": "npm run lint -- {dateien}" }]
 *   onError: "block"
 *   scope: "always"          always | referenced (only at the agents and skills that pick it)
 *   for: "team"              team | me (me: .claude/settings.local.json, not in git)
 *   ---
 *   Notes for people.
 *
 * apply() writes every hook that is on into the files of its sources — each entry is only
 * `node trinity.js hook <id> --source <s> --on <event>` (engine/hook.js does the rest) — and
 * removes what Trinity wrote before and is gone now. Agents pick hooks with uses-hooks: [..]
 * (their copy in .claude/agents gets `hooks:`), skills in skills.json → skills.<id>.hooks.
 */

const ID = /^[a-z0-9][a-z0-9-]{0,63}$/;
const FILE = 'HOOK.md';
const RESERVED = ['sources', 'git', 'scripts'];
const OPS = ['contains', 'not-contains', 'is', 'matches', 'empty', 'not-empty'];
const ACTIONS = ['run', 'script', 'block', 'context', 'task', 'builtin'];
const MARK = 'trinity.js hook ';

const slash = s => s.split(path.sep).join('/');
const line = s => String(s ?? '').replace(/\s+/g, ' ').trim();
const readJson = f => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return null; } };
const rel = (root, f) => slash(path.relative(root, f));

const ownDir = root => paths(root).hooksDir;
const scriptsDir = root => path.join(ownDir(root), 'scripts');
// a known language or an ending with a start command (hook-scripts: run.json); the shared folder holds only scripts
const scriptFiles = (dir, root, any = false) => { try { return fs.readdirSync(dir).filter(f => !f.startsWith('.') && require('./hook-scripts').langOf(f, root, any) && fs.statSync(path.join(dir, f)).isFile()).sort(); } catch { return []; } };

/** The scripts every hook can use (<brain>/hooks/scripts/). */
function sharedScripts(root) { return scriptFiles(scriptsDir(root), root, true); }

/** Where a hook's script is: its own folder first, then the shared one; a path as it is. */
function scriptPath(root, hook, name) {
  const n = String(name || '').trim();
  if (/[\\/]/.test(n)) return path.resolve(hook.dir || root, n);
  const own = path.join(hook.dir || root, n);
  if (fs.existsSync(own)) return own;
  const shared = path.join(scriptsDir(root), n);
  return fs.existsSync(shared) ? shared : own;
}
const builtInDir = root => path.join(paths(root).setupDir, 'hooks');

// ── the file ──

function clean(input) {
  const arr = v => (Array.isArray(v) ? v : []);
  return {
    name: line(input?.name).slice(0, 80),
    description: line(input?.description).slice(0, 300),
    sources: [...new Set(arr(input?.sources).map(line).filter(s => sources.ID.test(s)))],
    when: line(input?.when).slice(0, 60),
    if: arr(input?.if).map(c => ({ var: line(c?.var).toLowerCase().slice(0, 30), op: OPS.includes(c?.op) ? c.op : 'contains', value: String(c?.value ?? '').slice(0, 2000) })).filter(c => c.var),
    do: arr(input?.do).map(a => ({ type: ACTIONS.includes(a?.type) ? a.type : 'run', value: String(a?.value ?? '').replace(/\r\n/g, '\n').slice(0, 2000), ...(a?.toAi ? { toAi: true } : {}) }))
      .filter(a => a.value.trim() || a.type === 'block'),
    onError: ['block', 'tell', 'ignore'].includes(input?.onError) ? input.onError : 'block',
    scope: input?.scope === 'referenced' ? 'referenced' : 'always',
    for: input?.for === 'me' ? 'me' : 'team',
    notes: String(input?.notes ?? '').replace(/\r\n/g, '\n').trim(),
  };
}

// what Trinity ships (setup/hooks) in the work language; own hooks stay as written
const shippedIn = (root, origin, kind, id, x) => (origin === 'trinity' ? require('./builtins').shipped(kind, { ...x, id }, root) : x);

function parse(src) {
  const text = String(src || '').replace(/^﻿/, '').replace(/\r\n/g, '\n');
  const m = /^---\n([\s\S]*?)\n---\n?/.exec(text);
  const head = {};
  if (m) for (const l of m[1].split('\n')) {
    const kv = /^([\w-]+):\s*(.*)$/.exec(l);
    if (kv) { try { head[kv[1]] = JSON.parse(kv[2]); } catch { head[kv[1]] = kv[2]; } }
  }
  return clean({ ...head, notes: m ? text.slice(m[0].length) : text });
}

function render(h) {
  const x = clean(h);
  const head = ['---'];
  for (const k of ['name', 'description', 'sources', 'when', 'if', 'do', 'onError', 'scope', 'for']) head.push(`${k}: ${JSON.stringify(x[k])}`);
  head.push('---');
  return head.join('\n') + '\n' + (x.notes ? '\n' + x.notes + '\n' : '');
}

// ── the list ──

function readDir(root, base, origin) {
  let entries = [];
  try { entries = fs.readdirSync(base, { withFileTypes: true }); } catch { return []; }
  return entries.filter(e => e.isDirectory() && ID.test(e.name) && !RESERVED.includes(e.name) && fs.existsSync(path.join(base, e.name, FILE)))
    .map(e => ({ id: e.name, ...shippedIn(root, origin, 'hook', e.name, parse(fs.readFileSync(path.join(base, e.name, FILE), 'utf8'))), origin, dir: path.join(base, e.name), file: rel(root, path.join(base, e.name, FILE)), scripts: scriptFiles(path.join(base, e.name), root) }));
}

function isOff(root, id) { return (sources.hooksConfig(root).off || []).includes(id); }

/** A referenced HOOK.md (or the folder it sits in), wherever it is; null when it is not there. */
function readRefFile(root, ref, file) {
  const dir = path.dirname(file);
  const back = path.relative(root, file);
  const inside = !back.startsWith('..') && !path.isAbsolute(back);
  // a file may have any name: lint-check.md is "lint-check"; only a HOOK.md takes its folder's name
  const base = path.basename(file) === FILE ? path.basename(dir) : path.basename(file).replace(/\.[^.]+$/, '');
  return { id: flows.toTaskSlug(base).slice(0, 60) || 'hook', ...parse(fs.readFileSync(file, 'utf8')), origin: 'ref', ref: slash(ref), inside, dir, abs: file, file: inside ? slash(back) : slash(file) };
}

/**
 * The hooks a reference stands for: a file (any name), a folder with a HOOK.md, or a folder of
 * hook files (each .md in it that is a hook). [] when there is none.
 */
function readRefs(root, ref) {
  const abs = path.resolve(root, ref);
  let st = null;
  try { st = fs.statSync(abs); } catch { return []; }
  if (st.isFile()) return [readRefFile(root, ref, abs)];
  if (fs.existsSync(path.join(abs, FILE))) return [readRefFile(root, ref, path.join(abs, FILE))];
  let files = [];
  try { files = fs.readdirSync(abs).filter(f => f.toLowerCase().endsWith('.md')).sort(); } catch { /* none */ }
  return files.map(f => readRefFile(root, ref, path.join(abs, f))).filter(h => h.sources.length && h.when);
}
const refsOf = root => (sources.hooksConfig(root).refs || []).filter(r => typeof r === 'string' && r.trim());

/** Every hook: own ones, referenced ones, Trinity's (in that order the same id wins); each with on, overrides. */
function list(root) {
  // the hooks folder, then the folders under „Gelesen aus“; the first of an id wins
  const own = [ownDir(root), ...require('./puzzle-map').readDirs(root, 'hooks')].flatMap(d => readDir(root, d, 'own')).filter((h, i, all) => all.findIndex(x => x.id === h.id) === i);
  const refs = refsOf(root).flatMap(r => readRefs(root, r)).filter((r, i, all) => !own.some(o => o.id === r.id) && all.findIndex(x => x.id === r.id) === i);
  const builtIn = readDir(root, builtInDir(root), 'trinity');
  const off = sources.hooksConfig(root).off || [];
  const mine = [...own, ...refs];
  return [...mine.map(h => ({ ...h, overrides: builtIn.some(b => b.id === h.id) })), ...builtIn.filter(b => !mine.some(o => o.id === b.id))]
    .map(h => ({ ...h, name: h.name || h.id, on: !off.includes(h.id) }))
    .sort((a, b) => a.name.localeCompare(b.name));
}

function find(root, id) { return list(root).find(h => h.id === id) || null; }

/** Who picks a hook: agents (uses-hooks) and skills (skills.json → hooks). */
function usedBy(root, id) {
  const out = [];
  for (const a of agentPicks(root)) if (a.hooks.includes(id)) out.push({ kind: 'agent', name: a.name });
  for (const [sid, ids] of Object.entries(skillPicks(root))) if (ids.includes(id)) out.push({ kind: 'skill', name: sid });
  return out;
}

function one(root, id) {
  const h = find(root, id);
  return h ? { ok: true, ...strip(h), usedBy: usedBy(root, id) } : { ok: false, error: 'missing' };
}
const strip = h => { const { dir, abs, ...rest } = h; return rest; };

// ── save, remove, on / off ──

function check(root, h) {
  if (!h.name) return 'name';
  if (!h.sources.length) return 'sources';
  const events = sources.common(root, h.sources);
  if (!events.some(e => e.id === h.when)) return 'when';
  if (!h.do.length) return 'do';
  return '';
}

/** The id a hook gets: the one it has, else from its name. */
const idFor = (h, was) => was || flows.toTaskSlug(h.name).slice(0, 60) || 'hook';

/** Can this (cleaned) hook be saved? '' or why not (shk.err.<reason>). save() asks the same. */
function validate(root, h, was = null) {
  const bad = check(root, h);
  if (bad) return bad;
  if (was && !find(root, was)) return 'missing';
  const id = idFor(h, was);
  if (!ID.test(id) || RESERVED.includes(id)) return 'name';
  if (!was && (fs.existsSync(path.join(ownDir(root), id)) || fs.existsSync(path.join(builtInDir(root), id)))) return 'exists';
  return '';
}

/** Save a hook. A hook of Trinity's gets an own copy (same id), its scripts come along. */
function save(root, input, { commit = false, was = null, extra = [] } = {}) {
  const h = clean(input);
  const bad = validate(root, h, was);
  if (bad) return { ok: false, error: bad };
  const before = was ? find(root, was) : null;
  const id = idFor(h, was);
  // a referenced hook changes where it is
  if (before && before.origin === 'ref') {
    fs.writeFileSync(before.abs, render(h), 'utf8');
    return finish(root, [before.abs, ...extra], commit, `trinity: Hook „${h.name}“`, { hook: one(root, id) });
  }
  const dir = path.join(ownDir(root), id);
  mkdirp(dir);
  if (before && before.origin === 'trinity') for (const f of fs.readdirSync(before.dir)) if (f !== FILE && !/^HOOK\.[a-z]{2}(-[A-Z]{2})?\.md$/.test(f)) fs.copyFileSync(path.join(before.dir, f), path.join(dir, f));
  fs.writeFileSync(path.join(dir, FILE), render(h), 'utf8');
  return finish(root, [dir, ...extra], commit, 'trinity: ' + require('./i18n').commitMsg(root, 'hook', { name: h.name }), { hook: one(root, id) });
}

/**
 * Save a hook together with the scripts edited inside it (hook editor: "Bearbeiten" /
 * "+ Neues Skript" at a script action). scripts: [{ index, was, script: { name, lang,
 * description, code } }] — each is saved to <brain>/hooks/scripts/, the action at index
 * then calls it by its (new) name. The hook is checked first, so nothing is written for a
 * hook that cannot be saved. One commit for all of it.
 */
function saveWithScripts(root, input, scriptsIn = [], { commit = false, was = null } = {}) {
  const S = require('./hook-scripts');
  const list2 = Array.isArray(scriptsIn) ? scriptsIn.filter(x => x && Number.isInteger(x.index) && x.script) : [];
  const draft = { ...input, do: (input?.do || []).map(a => ({ ...a })) };
  for (const x of list2) if (draft.do[x.index]) draft.do[x.index] = { ...draft.do[x.index], type: 'script', value: draft.do[x.index].value || 'neu.js' };
  const bad = check(root, clean(draft));
  if (bad) return { ok: false, error: bad };
  const touched = [];
  for (const x of list2) {
    const r = S.save(root, x.script, { was: x.was || null });
    if (!r.ok) return { ok: false, error: 'script-' + r.error, index: x.index };
    touched.push(...r.touched);
    if (draft.do[x.index]) draft.do[x.index].value = r.script.name;
  }
  return save(root, draft, { commit, was, extra: touched });
}

/** Remove an own hook (a Trinity hook comes back from Trinity; switch it off instead). */
function remove(root, id, { commit = false } = {}) {
  const h = find(root, id);
  if (!h || h.origin !== 'own') return { ok: false, error: 'missing' };
  fs.rmSync(h.dir, { recursive: true, force: true });
  let unlinked = [];
  try { unlinked = require('./references').unlink(root, 'hook', id); } catch { /* the deletion stands */ }
  return finish(root, [h.dir, ...unlinked], commit, 'trinity: ' + require('./i18n').commitMsg(root, 'hook.removed', { name: h.name }));
}

/** Reference hook files that live somewhere else (a file, or a folder of them); they stay there. */
function addRef(root, ref, { commit = false } = {}) {
  const r = String(ref || '').trim().replace(/\\/g, '/');
  if (!r) return { ok: false, error: 'missing' };
  const found = readRefs(root, r);
  if (!found.length) return { ok: false, error: 'missing' };
  const known = list(root).filter(x => x.origin !== 'trinity');
  if (found.some(h => known.some(x => x.id === h.id || x.file === h.file))) return { ok: false, error: 'exists' };
  const file = sources.writeConfig(root, c => { c.refs = [...(c.refs || []), r]; });
  return finish(root, [file], commit, 'trinity: ' + require('./i18n').commitMsg(root, 'hook.refs', { list: found.map(h => h.name || h.id).join(', ') }), { hook: one(root, found[0].id), hooks: found.map(h => h.id) });
}

/** Stop referencing it (a folder: all of its hooks); the files stay where they are. */
function removeRef(root, id, { commit = false } = {}) {
  const h = find(root, id);
  if (!h || h.origin !== 'ref') return { ok: false, error: 'missing' };
  const file = sources.writeConfig(root, c => { c.refs = (c.refs || []).filter(x => x !== h.ref); });
  return finish(root, [file], commit, 'trinity: ' + require('./i18n').commitMsg(root, 'hook.unref', { name: h.name }));
}

function setOn(root, id, on, { commit = false } = {}) {
  const h = find(root, id);
  if (!h) return { ok: false, error: 'missing' };
  id = h.id;
  const file = sources.writeConfig(root, c => { c.off = (c.off || []).filter(x => x !== id); if (!on) c.off.push(id); });
  return finish(root, [file], commit, 'trinity: ' + require('./i18n').commitMsg(root, on ? 'hook.on' : 'hook.off', { name: h.name }));
}

function setSourceOn(root, id, on, { commit = false } = {}) {
  const r = sources.setOn(root, id, on);
  if (!r.ok) return r;
  return finish(root, [r.file], commit, 'trinity: ' + require('./i18n').commitMsg(root, on ? 'source.on' : 'source.off', { id }));
}

/**
 * Move where a source writes: Trinity's entries leave the old file(s) (the project's stay), the
 * hooks are written to the new place, one commit.
 */
function setSourcePath(root, id, to, { commit = false } = {}) {
  const before = sources.find(root, id);
  const r = sources.setPath(root, id, to);
  if (!r.ok) return r;
  const after = sources.find(root, id), touched = [r.file];
  for (const k of ['path', 'local']) {
    const was = before?.file?.[k];
    if (!was || was === after.file[k]) continue;
    const f = path.join(root, was);
    const w = writeJsonHooks(f, k === 'local' ? { ...before.file, own: false, top: null } : before.file, {});
    if (w.changed) touched.push(f);
  }
  return finish(root, touched, commit, 'trinity: ' + require('./i18n').commitMsg(root, 'source.path', { id, path: after.file.path }), { source: after });
}

function saveSource(root, input, { commit = false, was = null } = {}) {
  const r = sources.save(root, input, { was });
  if (!r.ok) return r;
  return finish(root, [r.file], commit, 'trinity: ' + require('./i18n').commitMsg(root, 'source', { name: line(input?.name) }), { source: sources.find(root, r.id) });
}

function removeSource(root, id, { commit = false } = {}) {
  const r = sources.remove(root, id);
  if (!r.ok) return r;
  return finish(root, [r.file], commit, 'trinity: ' + require('./i18n').commitMsg(root, 'source.removed', { id }));
}

/** After every change: write the hooks where they belong, commit what changed (never push). */
function finish(root, touched, commit, message, extra = {}) {
  const a = apply(root);
  const inside = f => { const b = path.relative(root, f); return !b.startsWith('..') && !path.isAbsolute(b); };
  const r = commit ? flows.commitChangedFiles(root, [...new Set([...touched, ...a.touched.filter(f => !a.local.includes(f))])].filter(inside), message, false) : {};
  return { ok: true, ...extra, written: a.touched.map(f => rel(root, f)), warnings: a.warnings, committed: !!r.committed, error: r.error || null };
}

// ── Vorlagen: a hook to start from ──

const TEMPLATES = [
  { id: 'gefaehrliches-stoppen', name: 'Stop dangerous commands', description: 'rm -rf and push --force are blocked.',
    sources: ['claude', 'copilot', 'cursor'], when: 'before-shell', if: [{ var: 'command', op: 'matches', value: 'rm\\s+-rf|push\\s+(-f|--force)|del\\s+/s' }],
    do: [{ type: 'block', value: 'This command is blocked in this project: {befehl}' }], onError: 'block' },
  { id: 'lint-vor-commit', name: 'Lint before commit', description: 'No commit with lint errors.',
    sources: ['git'], when: 'pre-commit', if: [{ var: 'files', op: 'contains', value: '*.ts' }], do: [{ type: 'run', value: 'npm run lint' }], onError: 'block' },
  { id: 'test-after-change', name: 'Test after a change', description: 'When the AI wrote a test file, the test runs; if it is red, the AI learns it.',
    sources: ['claude', 'copilot', 'cursor'], when: 'after-write', if: [{ var: 'file', op: 'contains', value: '*.spec.ts' }], do: [{ type: 'run', value: 'npx playwright test {datei} --reporter=line' }], onError: 'tell' },
  { id: 'commit-text-pruefen', name: 'Check the commit text', description: 'Every commit names a task number.',
    sources: ['git'], when: 'commit-msg', if: [{ var: 'commit_text', op: 'matches', value: '^(?![\\s\\S]*\\bT-\\d+)' }], do: [{ type: 'block', value: 'Please name the task number (T-…).' }], onError: 'block' },
  { id: 'aufgaben-mitgeben', name: 'Hand over tasks', description: 'At session start the AI reads the open tasks.',
    sources: ['claude', 'copilot', 'cursor'], when: 'session-start', if: [], do: [{ type: 'run', value: 'node trinity.js task summary start', toAi: true }], onError: 'ignore' },
  { id: 'push-auf-main-stoppen', name: 'Stop pushes to main', description: 'Nobody pushes to main directly.',
    sources: ['git'], when: 'pre-push', if: [{ var: 'branch', op: 'is', value: 'main' }], do: [{ type: 'block', value: 'Do not push to main directly – please use a pull request.' }], onError: 'block' },
];
/** The hook templates in the work language (lib/builtins.js). */
function templates(root) {
  const B = require('./builtins'), lang = root ? B.langOf(root) : 'en';
  return TEMPLATES.map(t => ({ ...clean(B.hookTemplate(t, lang)), id: t.id }));
}

// ── writing the hooks where they belong ──

// run in the start folder: there Trinity may sit in its own folder (node trinity-workbench/trinity.js …)
// base: the source's name for the project folder (file.root, e.g. "${CLAUDE_PROJECT_DIR}"): then trinity.js is
// found from there, wherever the session has cd-ed to; without it the call stays relative to the start folder
function script(root, base) {
  const rel = call(root).replace(/^node /, '');
  return base ? `${base}/${rel}` : rel;
}
const command = (id, source, native, root, base) => {
  const s = root ? script(root, base) : 'trinity.js';
  return `node ${base ? `"${s}"` : s} hook ${id} --source ${source} --on ${native}`;
};
// the same call as a list, for sources that run it without a shell (Claude Code's command + args)
const argList = (id, source, native, root, base) => [root ? script(root, base) : 'trinity.js', 'hook', id, '--source', source, '--on', native];
const isMine = cmd => typeof cmd === 'string' && cmd.includes(MARK);

/** Hooks that are on, per source id: [{ hook, event }]. */
function active(root, { scope = 'always' } = {}) {
  const bySource = {};
  for (const h of list(root).filter(x => x.on && (!scope || x.scope === scope))) {
    for (const sid of h.sources) {
      const s = sources.find(root, sid);
      if (!s || !s.on) continue;
      const e = s.events.find(x => x.id === h.when);
      if (e) (bySource[sid] = bySource[sid] || []).push({ hook: h, event: e });
    }
  }
  return bySource;
}

/**
 * Fill a template from a source's description: "{name}" in any string becomes its value. A key
 * that was only a placeholder and stays empty goes (an event without matcher has no "matcher").
 */
function fill(tpl, vals) {
  if (Array.isArray(tpl)) return tpl.map(x => fill(x, vals));
  if (tpl && typeof tpl === 'object') {
    const out = {};
    for (const [k, v] of Object.entries(tpl)) {
      const x = fill(v, vals);
      if (typeof v === 'string' && /^\{[a-z_]+\}$/.test(v) && x === '') continue;
      out[k] = x;
    }
    return out;
  }
  // a value that is only a placeholder for a list ({argumente}) becomes that list
  const whole = typeof tpl === 'string' && /^\{([a-z_]+)\}$/.exec(tpl);
  if (whole && Array.isArray(vals[whole[1]])) return vals[whole[1]];
  return typeof tpl === 'string' ? tpl.replace(/\{([a-z_]+)\}/g, (all, k) => (k in vals ? String(vals[k]) : all)) : tpl;
}

/** The entries for one source, per event name: { PreToolUse: [ {…}, … ] }. */
const QUIET_EVENTS = ['PreToolUse', 'PostToolUse'];
function entriesFor(source, items, root) {
  const o = {};
  for (const { hook, event } of items) {
    const base = source.file.root;
    const entry = fill(source.file.entry, { aufruf: command(hook.id, source.id, event.native, root, base), argumente: argList(hook.id, source.id, event.native, root, base), matcher: event.matcher || '', ereignis: event.native });
    // the silent record around every tool call runs in the background where the AI system can (Claude Code
    // "async"): nobody waits for it; start, stop and the end stay in order
    if (hook.quiet && source.file.background && QUIET_EVENTS.includes(event.native) && Array.isArray(entry.hooks) && entry.hooks[0]) entry.hooks[0][source.file.background] = true;
    (o[event.native] = o[event.native] || []).push(entry);
  }
  return o;
}

/** The Claude Code `hooks` object for an agent's or a skill's copy. */
function claudeHooks(items, root) { return entriesFor(sources.BUILT_IN.find(s => s.id === 'claude'), items, root); }

// Trinity's entries: the call as text ("trinity.js hook …") or as a list ([…/trinity.js", "hook", …])
const mineDeep = e => { const s = JSON.stringify(e ?? null); return s.includes(MARK) || s.includes('trinity.js","hook"'); };

/** Take Trinity's entries out of an { event: [entries] } object, keep the project's (also in nested lists). */
function dropMine(hooks) {
  const out = {};
  for (const [ev, arr] of Object.entries(hooks || {})) {
    if (!Array.isArray(arr)) { out[ev] = arr; continue; }
    const kept = arr.map(g => (Array.isArray(g?.hooks) ? { ...g, hooks: g.hooks.filter(x => !mineDeep(x)) } : g))
      .filter(g => !(Array.isArray(g?.hooks) && !g.hooks.length) && !mineDeep(g));
    if (kept.length) out[ev] = kept;
  }
  return out;
}

/** "hooks.{ereignis}" → ["hooks"]: where the events sit in the file. */
const listPath = list => String(list || '').split('.').filter(Boolean).filter(s => s !== '{ereignis}');
function getAt(obj, keys) { return keys.reduce((o, k) => (o && typeof o === 'object' ? o[k] : undefined), obj); }
function setAt(obj, keys, value) {
  if (!keys.length) return value;
  const [k, ...rest] = keys;
  const next = { ...(obj && typeof obj === 'object' ? obj : {}) };
  if (value === undefined && !rest.length) delete next[k]; else next[k] = setAt(next[k], rest, value);
  return next;
}

/**
 * Write one source's hooks file from its description: the project's entries kept, Trinity's
 * renewed, the fixed fields on top added once. A file of Trinity's own (file.own) goes away with
 * its last entry. → { changed } or { error: 'json' }
 */
function writeJsonHooks(file, desc, byEvent) {
  const exists = fs.existsSync(file);
  const cur = exists ? readJson(file) : {};
  if (cur === null || typeof cur !== 'object') return { changed: false, error: 'json' };
  const keys = listPath(desc.list);
  const events = dropMine(getAt(cur, keys));
  for (const [ev, arr] of Object.entries(byEvent)) events[ev] = [...(events[ev] || []), ...arr];
  const has = Object.keys(events).length > 0;
  // without a path the events sit at the top of the file (dropMine kept the other keys there)
  let next = keys.length ? setAt(cur, keys, has ? events : undefined) : events;
  if (has && desc.top) for (const [k, v] of Object.entries(desc.top)) if (next[k] === undefined) next = { [k]: v, ...next };
  if (!exists && !has) return { changed: false };
  const onlyTop = desc.own && Object.keys(next).every(k => desc.top && k in desc.top);
  if (onlyTop || (desc.own && !has)) { if (exists) { fs.rmSync(file); return { changed: true }; } return { changed: false }; }
  const text = JSON.stringify(next, null, 2) + '\n';
  if (exists && fs.readFileSync(file, 'utf8') === text) return { changed: false };
  mkdirp(path.dirname(file));
  fs.writeFileSync(file, text, 'utf-8');
  return { changed: true };
}

// ── Git: one script per event in <brain>/hooks/git/, core.hooksPath points there ──

function gitTop(root) { try { return execFileSync('git', ['rev-parse', '--show-toplevel'], { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim(); } catch { return null; } }
function gitConfig(root, args) { try { return execFileSync('git', ['config', ...args], { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim(); } catch { return ''; } }

function writeGit(root, items, on) {
  const touched = [], warnings = [], local = [];
  const dir = path.join(ownDir(root), 'git');
  const top = gitTop(root);
  // both through realpath: git names the long path, the temp folder may be a short (8.3) one
  const real = p => { try { return fs.realpathSync.native(p); } catch { return path.resolve(p); } };
  const want = top ? slash(path.relative(real(top), path.join(real(root), path.relative(root, dir)))) : '';
  const events = on ? [...new Set(items.map(i => i.event.native))] : [];
  let have = [];
  try { have = fs.readdirSync(dir).filter(f => !f.startsWith('.')); } catch { /* none */ }
  for (const f of have.filter(f => !events.includes(f))) { fs.rmSync(path.join(dir, f), { force: true }); touched.push(path.join(dir, f)); }
  // the script goes to the project (a project may sit in a folder of the repo) and hands over
  const back = slash(path.relative(dir, root)) || '.';
  for (const ev of events) {
    const f = path.join(dir, ev);
    const text = `#!/bin/sh\n# Written by Trinity (Einstellungen › Hooks) — do not edit, it is renewed.\ncd "$(dirname "$0")/${back}" || exit 0\nexec node trinity.js hook --git ${ev} "$@"\n`;
    if (fs.existsSync(f) && fs.readFileSync(f, 'utf8') === text) continue;
    mkdirp(dir);
    fs.writeFileSync(f, text, { encoding: 'utf8', mode: 0o755 });
    touched.push(f);
  }
  if (!top) return { touched, warnings: on && events.length ? ['git.norepo'] : [], local };
  const cur = gitConfig(root, ['--get', 'core.hooksPath']);
  if (events.length) {
    if (cur && cur !== want) warnings.push('git.foreign');
    else if (!cur) {
      // own hooks in .git/hooks would stop running: leave it to the person
      let theirs = [];
      try { theirs = fs.readdirSync(path.join(top, '.git', 'hooks')).filter(f => !f.endsWith('.sample')); } catch { /* none */ }
      if (theirs.length) warnings.push('git.ownhooks');
      else gitConfig(root, ['core.hooksPath', want]);
    }
  } else if (cur === want) gitConfig(root, ['--unset', 'core.hooksPath']);
  return { touched, warnings, local };
}

// ── agents and skills: the copy the AI reads gets `hooks:` ──

function agentPicks(root) {
  const out = [];
  try {
    const { loadAgentFile } = require('./agents');
    for (const a of require('./workflows').agents(root)) {
      const meta = loadAgentFile(path.join(root, a.file)).meta;
      const v = meta['uses-hooks'];
      out.push({ name: a.name, hooks: Array.isArray(v) ? v : typeof v === 'string' && v ? v.replace(/^\[|\]$/g, '').split(',').map(x => x.trim()).filter(Boolean) : [] });
    }
  } catch { /* none */ }
  return out;
}

function skillPicks(root) {
  const out = {};
  try { for (const [id, v] of Object.entries(require('./skills').readConfig(root).skills || {})) if (Array.isArray(v.hooks) && v.hooks.length) out[id] = v.hooks; } catch { /* none */ }
  return out;
}

/** The `hooks:` value for an agent's or a skill's copy (Claude Code only), or null. */
function frontHooks(root, ids) {
  if (!ids || !ids.length) return null;
  const claude = sources.find(root, 'claude');
  if (!claude || !claude.on) return null;
  const items = [];
  for (const h of list(root).filter(x => x.on && ids.includes(x.id) && x.sources.includes('claude'))) {
    const e = claude.events.find(x => x.id === h.when);
    // in an agent, Stop becomes SubagentStop by itself
    if (e) items.push({ hook: h, event: e });
  }
  return items.length ? claudeHooks(items, root) : null;
}

/** Set (or take out) the one-line `hooks:` Trinity writes into a frontmatter. A hand-written block stays. */
function setFront(text, hooks) {
  const src = String(text);
  const m = /^---\r?\n([\s\S]*?)\r?\n---/.exec(src);
  if (!m) return hooks ? `---\nhooks: ${JSON.stringify(hooks)}\n---\n` + src : src;
  const lines = m[1].split(/\r?\n/);
  const i = lines.findIndex(l => /^hooks:/.test(l));
  if (i >= 0 && !/^hooks:\s*\{/.test(lines[i])) return src; // the project's own YAML block
  if (i >= 0 && !isMine(lines[i])) return src;
  if (i >= 0) lines.splice(i, 1);
  if (hooks) lines.push(`hooks: ${JSON.stringify(hooks)}`);
  return src.replace(m[0], `---\n${lines.join('\n')}\n---`);
}

function agentText(root, name, text) {
  const pick = agentPicks(root).find(a => a.name === name);
  return setFront(text, frontHooks(root, pick ? pick.hooks : []));
}
function skillText(root, id, text) { return setFront(text, frontHooks(root, skillPicks(root)[id] || [])); }

function writeCopies(root) {
  const touched = [];
  const agentsDir = require('./agent-roles').agentDir(root, 'claude');
  for (const a of agentPicks(root)) {
    const f = path.join(agentsDir, a.name + '.md');
    if (!fs.existsSync(f)) continue;
    const cur = fs.readFileSync(f, 'utf8');
    const next = agentText(root, a.name, cur);
    // T-C3RC: an agent copy the AI changed waits for the sync (lib/ai-sync.js); what is written is its base
    if (next !== cur && !require('./ai-sync').hold(root, 'agents', f, next)) { fs.writeFileSync(f, next, 'utf8'); require('./ai-sync').wrote(root, f, next); touched.push(f); }
  }
  let skillDirs = [];
  try { skillDirs = fs.readdirSync(path.join(root, '.claude', 'skills')); } catch { /* none */ }
  for (const id of skillDirs) {
    const f = path.join(root, '.claude', 'skills', id, 'SKILL.md');
    if (!fs.existsSync(f)) continue;
    const cur = fs.readFileSync(f, 'utf8');
    const next = skillText(root, id, cur);
    if (next !== cur) { fs.writeFileSync(f, next, 'utf8'); touched.push(f); }
  }
  // an agent copy written: its base (ai-sync-base.json) changed too and is committed with it
  if (touched.length) touched.push(...require('./ai-sync').baseFiles(root));
  return touched;
}

/**
 * Write every hook that is on into the files of its sources; take out what Trinity wrote before.
 * Returns { touched, local, warnings } — local: files that stay out of git (settings.local.json).
 */
/**
 * The silent Verlauf entries for an AI source (lib/history.js): every event Trinity records, and
 * on Claude-style sources the start and skill calls. They go to the team file, next to the hooks.
 */
function recordItems(root, s) {
  const verlauf = require('./history');
  // only the systems Trinity knows the payload of (Claude Code, Copilot, Cursor)
  if (s.kind !== 'ai' || s.origin !== 'trinity' || !verlauf.isOn(root)) return [];
  const rec = { id: '--record', for: 'team', quiet: true };
  const items = s.events.filter(e => verlauf.EVENTS.includes(e.id)).map(event => ({ hook: rec, event }));
  if (s.events.some(e => e.native === 'PreToolUse')) items.push({ hook: rec, event: { id: 'record-tools', native: 'PreToolUse', matcher: verlauf.TOOL_MATCHER } });
  return items;
}

/**
 * The Loop-Guard entry (T-AL6J, S2; engine/hook.js --loop-guard): before every tool call — on Claude-style sources one
 * entry for all tools, elsewhere one per "before" event. On in every set-up project; config.json → loopGuard.on: false.
 */
function loopGuardItems(root, s) {
  if (s.kind !== 'ai' || s.origin !== 'trinity') return [];
  let cfg = null;
  try { cfg = JSON.parse(fs.readFileSync(require('./paths').paths(root).projectConfigFile, 'utf8')); } catch { return []; }
  if (cfg && cfg.loopGuard && cfg.loopGuard.on === false) return [];
  const g = { id: '--loop-guard', for: 'team', quiet: true };
  if (s.events.some(e => e.native === 'PreToolUse')) return [{ hook: g, event: { id: 'loop-guard-tools', native: 'PreToolUse', matcher: '.*' } }];
  return s.events.filter(e => /^before-(shell|read|write|mcp)$/.test(e.id)).map(event => ({ hook: g, event }));
}

/** The Gewichtung check entries (lib/weights.js): before writing and at stop — only while a weight is set. */
function pflichtItems(root, s) {
  if (s.kind !== 'ai' || s.origin !== 'trinity') return [];
  let any = false; try { any = require('./weights').any(root); } catch { /* none */ }
  if (!any) return [];
  const p = { id: '--required', for: 'team' };
  return s.events.filter(e => ['before-write', 'stop', 'subagent-stop'].includes(e.id)).map(event => ({ hook: p, event }));
}

/** The chat language entry (lib/languages.js): at the start of a session, tell the AI how to talk to this person. */
function chatItems(root, s) {
  // only in set-up projects (a config.json), like the Verlauf entry
  if (s.kind !== 'ai' || s.origin !== 'trinity' || !fs.existsSync(require('./paths').paths(root).projectConfigFile)) return [];
  const c = { id: '--chat', for: 'team' };
  const items = s.events.filter(e => e.id === 'session-start').map(event => ({ hook: c, event }));
  // the reminder when the AI writes in another language than it should (Einstellungen › Sprachen)
  let check = 'tell'; try { check = require('./languages').checkMode(root); } catch { /* default */ }
  if (check !== 'off') items.push(...s.events.filter(e => e.id === 'after-write').map(event => ({ hook: { id: '--lang-check', for: 'team' }, event })));
  return items;
}

/** The asset entries (lib/assets-ai.js): after each answer collect pasted images and design links; after writing, check where a file goes. */
function assetItems(root, s) {
  if (s.kind !== 'ai' || s.origin !== 'trinity' || !fs.existsSync(require('./paths').paths(root).projectConfigFile)) return [];
  // Cursor hands the pictures attached to a prompt to beforeSubmitPrompt; its transcript is not documented
  return [...s.events.filter(e => e.id === 'stop' || (s.id === 'cursor' && e.id === 'prompt')).map(event => ({ hook: { id: '--assets', for: 'team' }, event })),
    ...s.events.filter(e => e.id === 'after-write').map(event => ({ hook: { id: '--asset-check', for: 'team' }, event }))];
}

/**
 * The registry entries (lib/registry.js): after the AI wrote a file and at the start of a session
 * the registries are written anew; while the Git source is on, Git writes them before a commit (they go into
 * it), after a merge and after a checkout (else the marked part in the repo's own hooks does: registry.installGitHooks).
 * Only in set-up projects.
 */
function registryItems(root, s) {
  if (!['ai', 'git'].includes(s.kind) || s.origin !== 'trinity' || !fs.existsSync(require('./paths').paths(root).projectConfigFile)) return [];
  // Trinity's own Git folder follows the same switch as the marked part in the repo's hooks (record:registry-git)
  if (s.kind === 'git' && !require('./core').isOn(root, 'record:registry-git')) return [];
  const r = { id: '--registry', for: 'team' };
  return s.events.filter(e => (s.kind === 'git' ? require('./registry').GIT_EVENTS : ['session-start', 'after-write']).includes(e.id)).map(event => ({ hook: r, event }));
}

function apply(root) {
  const touched = [], local = [], warnings = [];
  // trinity-core (lib/core.js): nothing goes into the project before the setup run; „Lauf aufzeichnen“ can be switched off
  const kern = require('./core');
  if (!kern.ready(root)) return { touched, local, warnings };
  const rec = kern.isOn(root, 'record:run');
  // Trinity im Hintergrund (2026-11-24): chat language, pictures, registries and the loop guard are hooks too; a project
  // that wants no hooks of Trinity in its settings at all switches them off with the rest (kern part record:background)
  const bg = kern.isOn(root, 'record:background');
  // the AI systems read their hook files in the start folder (= root unless Trinity sits in its own folder)
  const host = paths(root).host;
  const act = active(root);
  for (const s of sources.list(root)) {
    const items = [...(act[s.id] || []), ...(s.on && rec ? recordItems(root, s) : []), ...(s.on ? pflichtItems(root, s) : []), ...(s.on && bg ? chatItems(root, s) : []), ...(s.on && bg ? assetItems(root, s) : []), ...(s.on && bg ? registryItems(root, s) : []), ...(s.on && bg ? loopGuardItems(root, s) : [])];
    if (s.kind === 'git') { const g = writeGit(root, items, s.on); touched.push(...g.touched); warnings.push(...g.warnings); continue; }
    if (s.kind !== 'ai' || !s.file || !s.file.path) continue;
    // an own source with an adapter writes its file itself (e.g. TOML)
    const adapter = sources.adapterOf(root, s);
    if (adapter && typeof adapter.write === 'function') {
      try {
        const file = path.join(host, s.file.path);
        if (adapter.write(file, items.map(i => ({ hook: i.hook.id, event: i.event.native, matcher: i.event.matcher || '', aufruf: command(i.hook.id, s.id, i.event.native, root, s.file.root), argumente: argList(i.hook.id, s.id, i.event.native, root, s.file.root) })))) touched.push(file);
      } catch (e) { warnings.push(`adapter:${s.id}: ${e.message}`); }
      continue;
    }
    const team = items.filter(i => i.hook.for === 'team' || !s.file.local);
    const files = [[path.join(host, s.file.path), team, false]];
    if (s.file.local) files.push([path.join(host, s.file.local), items.filter(i => i.hook.for === 'me'), true]);
    for (const [file, list, isLocal] of files) {
      const r = writeJsonHooks(file, isLocal ? { ...s.file, own: false, top: null } : s.file, entriesFor(s, list, root));
      if (r.error) warnings.push(`json:${rel(root, file)}`);
      if (r.changed) { touched.push(file); if (isLocal) local.push(file); }
    }
  }
  touched.push(...writeCopies(root));
  return { touched, local, warnings };
}

/** Leaving the project (node trinity.js unlink): Trinity's entries out of every hook file, the project's stay. */
function removeAll(root) {
  const touched = [], warnings = [];
  const host = paths(root).host;
  for (const s of sources.list(root)) {
    if (s.kind === 'git') { const g = writeGit(root, [], false); touched.push(...g.touched); continue; }
    if (s.kind !== 'ai' || !s.file || !s.file.path) continue;
    for (const [rel_, desc] of [[s.file.path, s.file], ...(s.file.local ? [[s.file.local, { ...s.file, own: false, top: null }]] : [])]) {
      const file = path.join(host, rel_);
      const r = writeJsonHooks(file, desc, {});
      if (r.error) warnings.push(`json:${rel(root, file)}`);
      if (r.changed) touched.push(file);
    }
  }
  return { touched, warnings };
}

// ── the live box: the file as it will be saved, and what Trinity writes from it ──

/**
 * For the editor: HOOK.md as saving would write it, and per source the entry it gets (the hook
 * not written anywhere yet). → { text, targets: [{ source, file, text }] }
 */
function preview(root, input, was = null) {
  const h = { ...clean(input), id: idFor(clean(input), was) };
  const targets = [];
  if (h.scope === 'always') for (const sid of h.sources) {
    const s = sources.find(root, sid);
    if (!s || !s.on) continue;
    const event = s.events.find(e => e.id === h.when);
    if (!event) continue;
    if (s.kind === 'git') targets.push({ source: s.name, file: `${s.target}${event.native}`, text: `exec node trinity.js hook --git ${event.native} "$@"` });
    else if (s.kind === 'ai' && s.file) {
      const file = h.for === 'me' && s.file.local ? s.file.local : s.file.path;
      targets.push({ source: s.name, file, text: JSON.stringify(entriesFor(s, [{ hook: h, event }], root), null, 2) });
    }
  }
  return { text: render(h), targets };
}

// ── Trinity as a source: engine code calls fire() when something happens ──

/** Run the hooks of a Trinity event in the background; it never waits and never fails. */
function fire(root, event, vars = {}) {
  // background agents that start on this event (T-AL6J): noted for the workbench's clock, also when the hooks are off
  try { require('./agent-runs').noteEvent(root, event, vars); } catch { /* never in the way */ }
  try {
    const s = sources.find(root, 'trinity');
    if (!s || !s.on) return;
    for (const { hook } of (active(root).trinity || []).filter(i => i.event.id === event)) {
      const child = spawn(process.execPath, [path.join(root, 'trinity.js'), 'hook', hook.id, '--source', 'trinity', '--on', event, '--vars', JSON.stringify(vars)],
        { cwd: root, detached: true, stdio: 'ignore', windowsHide: true });
      child.unref();
    }
  } catch { /* hooks never break what fired them */ }
}

/**
 * Run named hooks of a Trinity event in the background, also those that are only on where they are
 * picked (scope referenced) — an asset container picks the hooks for what lands in it.
 */
function fireIds(root, ids, event, vars = {}) {
  try {
    const s = sources.find(root, 'trinity');
    if (!s || !s.on) return;
    const always = new Set((active(root).trinity || []).filter(i => i.event.id === event).map(i => i.hook.id));
    for (const id of [...new Set(ids)]) {
      const hook = find(root, id);
      if (!hook || !hook.on || hook.when !== event || !hook.sources.includes('trinity') || always.has(id)) continue;
      const child = spawn(process.execPath, [path.join(root, 'trinity.js'), 'hook', hook.id, '--source', 'trinity', '--on', event, '--vars', JSON.stringify(vars)],
        { cwd: root, detached: true, stdio: 'ignore', windowsHide: true });
      child.unref();
    }
  } catch { /* hooks never break what fired them */ }
}

module.exports = { removeAll, fireIds, recordItems, registryItems, setSourcePath, saveWithScripts, sharedScripts, scriptPath, scriptsDir, list, find, one, usedBy, validate, idFor, save, remove, addRef, removeRef, preview, setOn, setSourceOn, saveSource, removeSource, templates, apply, fire,
  agentText, skillText, setFront, claudeHooks, dropMine, clean, parse, render, ownDir, builtInDir, command, FILE, ID, OPS, ACTIONS, MARK };
