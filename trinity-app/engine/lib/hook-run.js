'use strict';

const fs   = require('node:fs');
const os   = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const { spawnSync, execFileSync } = require('node:child_process');

/**
 * What happens when a hook fires (engine/hook.js): read what the source sent; turn it into the
 * hook's variables; check "nur wenn"; run "dann"; answer the way the source expects. How a
 * source sends and answers is its description (engine/lib/hook-sources.js: input, block,
 * context) — or its adapter.js; Git and Trinity are their own kind:
 *
 *   git      arguments, the index    block: exit 1, reason on stderr
 *   trinity  --vars JSON             runs in the background, never blocks
 */

// ── variables ──

function json(v) { if (typeof v !== 'string') return v; try { return JSON.parse(v); } catch { return v; } }

/** "tool_input.command | toolArgs.command": the first path that holds a value (a JSON string on the way is read). */
function valueAt(payload, spec) {
  for (const alt of String(spec || '').split('|').map(s => s.trim()).filter(Boolean)) {
    let v = payload;
    for (const k of alt.split('.')) { v = json(v); v = v && typeof v === 'object' ? v[k] : undefined; }
    if (v !== undefined && v !== null && v !== '') return Array.isArray(v) ? v.map(String) : typeof v === 'object' ? JSON.stringify(v) : String(v);
  }
  return '';
}

/** Which shared event a tool call is, when no matcher says it (VS Code's own tool names). */
function toolKind(name) {
  const n = String(name || '');
  if (/^mcp[_:]/i.test(n)) return 'mcp';
  if (/^(bash|powershell|shell)$|terminal|run_?command|exec/i.test(n)) return 'shell';
  if (/^(read|view)$|read_?file|readfile/i.test(n)) return 'read';
  if (/^(edit|multiedit|write|create|apply_patch|str_replace)|edit|write|create_?file|replace|patch/i.test(n)) return 'write';
  return '';
}
const matcherHits = (m, tool) => { try { return new RegExp('^(' + m + ')$').test(tool); } catch { return false; } };

/**
 * The event (one of the source's ids) and the variables. `native` is the event the source was
 * told to call us for (--on). Several events on one native (PreToolUse) are told apart by the
 * matcher against {werkzeug}, else by the kind of tool.
 */
function normalize(source, native, payload, root) {
  const p = payload || {};
  const adapter = source.adapter && root ? (() => { try { return require(path.resolve(root, source.adapter)); } catch { return null; } })() : null;
  const vars = adapter && typeof adapter.read === 'function' ? { ...adapter.read(p, native) } : {};
  if (!adapter || typeof adapter.read !== 'function') for (const [k, spec] of Object.entries(source.input || {})) vars[k] = valueAt(p, spec);
  for (const k of ['command', 'file', 'tool', 'input', 'agent', 'text']) if (vars[k] === undefined) vars[k] = '';
  // one way to write a path, whatever the system: patterns in hooks use /
  vars.file = String(vars.file).replace(/\\/g, '/');
  Object.assign(vars, { befehl: vars.command, datei: vars.file, werkzeug: vars.tool, eingabe: vars.input });
  const candidates = (source.events || []).filter(e => e.native === native);
  let event = '';
  if (candidates.length === 1 && !candidates[0].matcher) event = candidates[0].id;
  else {
    const byMatcher = vars.tool && candidates.find(e => e.matcher && matcherHits(e.matcher, vars.tool));
    if (byMatcher) event = byMatcher.id;
    else {
      const kind = toolKind(vars.tool) || (vars.command ? 'shell' : vars.file ? 'write' : '');
      const want = { shell: /shell/, write: /write/, read: /read/, mcp: /mcp/ }[kind];
      const hit = want && candidates.find(e => want.test(e.id));
      // a known tool that is not this event's (Cursor's preToolUse fires for every tool) is not it
      event = hit ? hit.id : !want && candidates.length === 1 ? candidates[0].id : '';
    }
  }
  return { event, vars };
}

// ── "nur wenn" ──

const asList = v => (Array.isArray(v) ? v : String(v ?? '').split(/\r?\n/).filter(Boolean));
function glob(pattern) {
  const re = pattern.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*\*/g, '\u0000').replace(/\*/g, '[^/\\\\]*').replace(/\?/g, '.').replace(/\u0000/g, '.*');
  return new RegExp('(^|[/\\\\])' + re + '$', 'i');
}

function test(c, vars) {
  const v = vars[c.var];
  const items = asList(v);
  const value = String(c.value ?? '');
  const one = s => {
    if (c.op === 'is') return s === value;
    if (c.op === 'matches') { try { return new RegExp(value, 'i').test(s); } catch { return false; } }
    // contains: a pattern with * or ? matches file names, else plain text
    return /[*?]/.test(value) ? glob(value).test(s) : s.toLowerCase().includes(value.toLowerCase());
  };
  if (c.op === 'empty') return !items.length;
  if (c.op === 'not-empty') return items.length > 0;
  if (c.op === 'not-contains') return !items.some(s => one(s));
  if (c.op === 'matches' && !Array.isArray(v)) return one(String(v ?? ''));
  return items.some(one);
}
const matches = (hook, vars) => (hook.if || []).every(c => test(c, vars));

// ── "dann" ──

/** {name} → the value, quoted, with nothing a shell would act on. Lists: one quoted value each. */
function fill(text, vars, { shell = false } = {}) {
  return String(text).replace(/\{([a-z_][a-z0-9_]*)\}/gi, (all, k) => {
    if (!(k in vars)) return all;
    const items = Array.isArray(vars[k]) ? vars[k] : [vars[k] ?? ''];
    if (!shell) return items.join(Array.isArray(vars[k]) ? ', ' : '');
    return items.map(s => '"' + String(s).replace(/[^\w ./\\:@+=,~#-]/g, '') + '"').join(' ');
  });
}

const envOf = vars => Object.fromEntries(Object.entries(vars).map(([k, v]) => ['TRINITY_' + k.toUpperCase(), Array.isArray(v) ? v.join('\n') : String(v ?? '')]));
const tail = (s, n = 25) => String(s || '').trim().split(/\r?\n/).slice(-n).join('\n');

function exec(root, cmd, args, vars, { shell = false, stdin = '' } = {}) {
  const r = spawnSync(cmd, args, { cwd: root, shell, input: stdin, encoding: 'utf8', env: { ...process.env, ...envOf(vars) }, timeout: 10 * 60 * 1000, windowsHide: true, maxBuffer: 16 * 1024 * 1024 });
  return { ok: r.status === 0, out: r.stdout || '', err: (r.stderr || '') + (r.error ? String(r.error.message) : '') };
}

function runScript(root, file, vars) {
  const ext = path.extname(file).toLowerCase();
  const stdin = JSON.stringify(vars);
  if (ext === '.js' || ext === '.cjs' || ext === '.mjs') return exec(root, process.execPath, [file], vars, { stdin });
  if (ext === '.ps1') return exec(root, 'powershell', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', file], vars, { stdin });
  if (ext === '.sh') return exec(root, 'sh', [file], vars, { stdin });
  if (ext === '.py') return exec(root, process.platform === 'win32' ? 'python' : 'python3', [file], vars, { stdin });
  if (ext === '.cmd' || ext === '.bat') return exec(root, `"${file}"`, [], vars, { shell: true, stdin });
  // an ending of its own: the start command from run.json ({file} = the script), else the system's program
  const run = require('./hook-scripts').runOf(root, ext);
  if (run) return exec(root, run.includes('{file}') ? run.split('{file}').join(`"${file}"`) : `${run} "${file}"`, [], vars, { shell: true, stdin });
  if (process.platform === 'win32') {
    const cmd = associated(ext);
    if (!cmd) return { ok: false, out: '', err: require('./i18n').forProject(root)('hookai.norun', { ext }) };
    return exec(root, cmd.replace(/"?%[1L]"?/i, `"${file}"`).replace(/\s*%\*/g, ''), [], vars, { shell: true, stdin });
  }
  return exec(root, file, [], vars, { stdin });
}

/** Windows: the program the system opens an ending with (assoc + ftype), e.g. "C:\Ruby\bin\ruby.exe" "%1" %*. */
function associated(ext) {
  try {
    const type = execFileSync('cmd', ['/d', '/c', 'assoc', ext], { encoding: 'utf8', windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] }).trim().split('=')[1];
    if (!type) return '';
    const cmd = execFileSync('cmd', ['/d', '/c', 'ftype', type], { encoding: 'utf8', windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] }).trim().split('=').slice(1).join('=');
    return /%[1L]/i.test(cmd) ? cmd : '';
  } catch { return ''; }
}

/**
 * Run the hook's actions in order. Returns { block, tell, context: [..], log: [..] }.
 * An action that fails stops the rest; onError decides what that means.
 */
function act(root, hook, vars, { blocks = true, createTask, scriptPath } = {}) {
  const res = { block: '', tell: '', context: [], log: [] };
  const fail = msg => {
    if (hook.onError === 'ignore') return;
    if (hook.onError === 'block' && blocks) res.block = msg; else res.tell = msg;
  };
  for (const a of hook.do || []) {
    if (a.type === 'builtin') {
      try {
        const errors = require('./commit-checks').run(root, a.value, vars);
        if (errors.length) { fail(errors.join('\n')); break; }
      } catch { fail('Commit checks could not inspect the active index.'); break; }
      continue;
    }
    if (a.type === 'block') { const dflt = require('./i18n').forProject(root)('hookai.blocked'); res.block = fill(a.value || dflt, vars) || dflt; break; }
    if (a.type === 'context') {
      const v = fill(a.value, vars);
      const f = path.resolve(root, v.trim());
      res.context.push(!v.includes('\n') && fs.existsSync(f) && fs.statSync(f).isFile() ? fs.readFileSync(f, 'utf8') : v);
      continue;
    }
    if (a.type === 'task') {
      try { (createTask || (() => {}))(fill(a.value, vars)); } catch (e) { fail(`${hook.name}: ${e.message}`); break; }
      continue;
    }
    const r = a.type === 'script' ? runScript(root, (scriptPath || ((h, n) => path.resolve(h.dir || root, n)))(hook, a.value.trim()), vars) : exec(root, fill(a.value, vars, { shell: true }), [], vars, { shell: true });
    res.log.push(r.out, r.err);
    if (a.toAi && r.out.trim()) res.context.push(r.out.trim());
    if (!r.ok) { fail(`${hook.name}: ${tail(r.err || r.out) || require('./i18n').forProject(root)('hookai.failed')}`); break; }
  }
  return res;
}

// ── the answer ──

/** "{grund}" / "{text}" in a JSON template; values stay JSON-safe. */
function fillJson(tpl, vals) {
  if (Array.isArray(tpl)) return tpl.map(x => fillJson(x, vals));
  if (tpl && typeof tpl === 'object') return Object.fromEntries(Object.entries(tpl).map(([k, v]) => [k, fillJson(v, vals)]));
  return typeof tpl === 'string' ? tpl.replace(/\{([a-z_]+)\}/g, (all, k) => (k in vals ? String(vals[k]) : all)) : tpl;
}

/** → { code, stdout, stderr } for the source, from its description (block, context) or its adapter. */
function respond(source, native, res, root) {
  const ctx = res.context.join('\n\n').trim();
  if (source.kind === 'git') return { code: res.block ? 1 : 0, stdout: '', stderr: res.block || res.tell };
  if (source.kind === 'trinity') return { code: 0, stdout: '', stderr: res.block || res.tell };
  const adapter = source.adapter && root ? (() => { try { return require(path.resolve(root, source.adapter)); } catch { return null; } })() : null;
  if (adapter && typeof adapter.answer === 'function') return { code: 0, stdout: '', stderr: '', ...adapter.answer({ block: res.block, tell: res.tell, context: ctx }, native) };
  const ev = (source.events || []).find(e => e.native === native) || {};
  const b = source.block || { exit: 2, reason: 'stderr' };
  if (res.block) {
    const tpl = ev.blockJson || (b.reason === 'json' ? b.json : null);
    return { code: b.exit, stdout: tpl ? JSON.stringify(fillJson(tpl, { grund: res.block })) : '', stderr: res.block };
  }
  if (res.tell) return { code: ev.tellExit || 1, stdout: '', stderr: res.tell };
  const c = source.context;
  if (!ctx || !c) return { code: 0, stdout: '', stderr: '' };
  if (c.as === 'text' || (c.textOn || []).includes(native)) return { code: 0, stdout: ctx, stderr: '' };
  if (c.on && !c.on.includes(native)) return { code: 0, stdout: '', stderr: '' };
  return { code: 0, stdout: JSON.stringify(fillJson(c.json || {}, { text: ctx, ereignis: native })), stderr: '' };
}

// ── once, even when two systems call for the same thing (Copilot also reads .claude/settings.json) ──

function once(key, compute) {
  const dir = path.join(os.tmpdir(), 'trinity-hooks');
  const file = path.join(dir, crypto.createHash('sha1').update(key).digest('hex'));
  try { fs.mkdirSync(dir, { recursive: true }); } catch { /* tmp */ }
  try {
    const st = fs.statSync(file);
    if (Date.now() - st.mtimeMs < 3000) {
      // the other call decides; wait briefly for its answer and give the same block (never the text twice)
      for (let i = 0; i < 40; i++) {
        const prev = json(fs.readFileSync(file, 'utf8'));
        if (prev.done) return { block: prev.block || '', tell: '', context: [], log: [], repeat: true };
        Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 50);
      }
      return { block: '', tell: '', context: [], log: [], repeat: true };
    }
  } catch { /* first one */ }
  try { fs.writeFileSync(file, '{}'); } catch { /* tmp */ }
  const res = compute();
  try { fs.writeFileSync(file, JSON.stringify({ done: true, block: res.block })); } catch { /* tmp */ }
  return res;
}

// ── Git: what the index and the arguments say ──

function gitVars(root, native, args) {
  const g = a => { try { return execFileSync('git', a, { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim(); } catch { return ''; } };
  const vars = { branch: g(['rev-parse', '--abbrev-ref', 'HEAD']) };
  if (native === 'pre-commit') vars.files = g(['diff', '--cached', '--name-only', '--diff-filter=ACMR']).split(/\r?\n/).filter(Boolean);
  if (native === 'commit-msg') { try { vars.commit_text = fs.readFileSync(path.resolve(root, args[0] || ''), 'utf8').split(/\r?\n/).filter(l => !l.startsWith('#')).join('\n'); } catch { vars.commit_text = ''; } }
  if (native === 'pre-push') vars.target = args[0] || '';
  return vars;
}

module.exports = { normalize, matches, test, act, respond, once, fill, glob, gitVars, toolKind, runScript };
