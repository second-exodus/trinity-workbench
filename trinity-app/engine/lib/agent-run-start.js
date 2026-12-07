'use strict';

const runFiles = require('./agent-run-files');

const fs = require('node:fs');
const path = require('node:path');
const { spawn, execFileSync } = require('node:child_process');

const A = require('./agent-runs');
const { paths } = require('./paths.js');

/**
 * Starting an agent run (task T-AL6J; what a run is: lib/agent-runs.js). One run:
 *
 *   1. a folder for the run and a worktree on its own branch agent/<id>/<run> (lib/tools-worktree.js)
 *   2. the prompt: the agent's role from Brain, the order, what earlier runs noted, how to end (report, artifacts, note)
 *   3. the AI without a person: claude -p (stream-json, --max-budget-usd, our hooks via --settings: what it may,
 *      Loop-Guard, questions, messages — engine/agent-run-hook.js) or codex exec --json
 *   4. at the end: report, artifacts and note move from the worktree's .trinity-run/ into the run's folder, the
 *      changes become one commit on the branch (Trinity never pushes), the diff an artifact, the worktree folder goes
 *      (the branch stays), the note goes into the agent's memory.
 *
 * running: the runs this process started, by "<id>/<run>". A run started by another process (the CLI) is seen in its
 * run.json only. onChange(id, run) tells the workbench to tell its pages.
 */

const running = new Map();
const storage = require('./storage-location');
const slash = p => String(p).split(path.sep).join('/');
const git = (cwd, args, opts = {}) => execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true, timeout: 120000, ...opts }).trim();
const stampOf = d => { const p = n => String(n).padStart(2, '0'); return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}`; };

function writeLauf(dir, l) { fs.writeFileSync(path.join(dir, runFiles.names.run), JSON.stringify(l, null, 2) + '\n'); }
function step(dir, line) { try { fs.appendFileSync(path.join(dir, runFiles.names.steps), JSON.stringify({ t: new Date().toISOString(), ...line }) + '\n'); } catch { /* never stops a run */ } }

// ── the programs ──

/** [command, ...prefix args] for the AI, or null. Codex on Windows is an npm launcher: node + its codex.js. */
function programOf(ai) {
  const via = require('./ai-via');
  if (ai === 'claude') { const p = via.findProgram('claude'); return p ? [p] : null; }
  if (process.platform !== 'win32') { const p = via.findProgram('codex'); return p ? [p] : null; }
  const dirs = String(process.env.PATH || process.env.Path || '').split(path.delimiter).filter(Boolean);
  for (const d of dirs) {
    const cmd = path.join(d, 'codex.cmd');
    let s = ''; try { s = fs.readFileSync(cmd, 'utf8'); } catch { continue; }
    const m = s.match(/"%dp0%\\([^"%]+codex\.js)"/i);
    if (m) { const js = path.join(d, m[1]); if (fs.existsSync(js)) return [process.execPath, js]; }
  }
  return null;
}

function kill(child) {
  if (!child || child.exitCode !== null) return;
  if (process.platform === 'win32') { try { execFileSync('taskkill', ['/pid', String(child.pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true }); return; } catch { /* fall back */ } }
  try { child.kill('SIGTERM'); } catch { /* gone */ }
}

// ── the prompt ──

function roleOf(root, agent) {
  const a = require('./workflows').agents(root).find(x => x.name === agent);
  if (!a) return { text: '', model: '' };
  try {
    const { body } = require('./skill-frontmatter').parseFrontmatterText(fs.readFileSync(path.resolve(root, a.file), 'utf8'));
    return { text: body.trim(), model: a.model && a.model !== 'inherit' ? a.model : '' };
  } catch { return { text: '', model: '' }; }
}

/** The artifacts a run must publish, as the AI reads them: name, kind, how it looks (the format's text or own words). */
function artifactsText(root, def, out) {
  const F = require('./agent-formats');
  return def.artifacts.map(a => {
    const f = a.how === 'format' ? F.read(root, a.format) : null;
    const how = a.how === 'asis' ? '—' : f ? `${f.name}: ${f.text}` : a.text;
    // template files of the format (Excel, HTML, Word …): start from a copy, same kind of file
    const tpl = f && f.files && f.files.length ? '\n  ' + require('./i18n').forProject(root)('arl.prompt.template', { files: f.files.map(x => x.file).join('`, `'), kind: f.files[0].ext }) : '';
    return `- \`${out}/artifacts/${a.name}\` (${a.kind}${a.required ? ', required' : ''})${how && how !== '—' ? '\n  ' + how.replace(/\n/g, '\n  ') : ''}${tpl}`;
  }).join('\n');
}

function promptOf(root, def, { trigger, event, out, test = false }) {
  const t = require('./i18n').forProject(root);
  const role = roleOf(root, def.agent);
  const trig = trigger === 'schedule' ? t('arl.trig.schedule', { spec: def.schedule }) : trigger === 'event' || trigger === 'source' ? t('arl.trig.event', { event: event ? event.event : def.event }) : trigger === 'catchup' ? t('arl.trig.catchup') : trigger === 'test' ? t('arl.trig.test') : t('arl.trig.manual');
  const parts = [t('arl.prompt.intro', { agent: def.agent }), t('arl.prompt.trigger', { trigger: trig })];
  if (test) parts.push(t('arl.prompt.test'));
  if (role.text) parts.push(t('arl.prompt.role') + '\n\n' + role.text);
  parts.push(t('arl.prompt.task') + '\n\n' + (def.task || t('arl.prompt.notask')));
  if (event && event.vars && Object.keys(event.vars).length) parts.push(t('arl.prompt.vars') + '\n' + Object.entries(event.vars).map(([k, v]) => `- ${k}: ${(typeof v === 'string' ? v : JSON.stringify(v)).slice(0, 4000)}`).join('\n'));
  if (def.mcp.length) parts.push(t('arl.prompt.mcp', { list: def.mcp.join(', ') }));
  if (def.skills.length) parts.push(t('arl.prompt.skills', { list: def.skills.join(', ') }));
  // the report's form: the format "laufbericht" when the team changed it (a file of that id), else the words of arl.prompt.end
  const lb = require('./agent-formats').read(root, 'laufbericht');
  const report = lb && lb.file ? `- \`${out}/report.md\` (markdown, required)\n  ${lb.name}: ${lb.text.replace(/\n/g, '\n  ')}` : '';
  if (def.artifacts.length || report) parts.push(t('arl.prompt.artifacts') + '\n\n' + [report, def.artifacts.length ? artifactsText(root, def, out) : ''].filter(Boolean).join('\n'));
  if (def.deliver.includes('reply')) parts.push(t(test ? 'arl.prompt.replyTest' : 'arl.prompt.reply'));
  const notes = def.memory ? A.notes(root, def.id) : [];
  if (notes.length) parts.push(t('arl.prompt.notes') + '\n\n' + notes.join('\n\n'));
  // the playbook of the role (lib/agent-playbook.js): what counts, and how to tell what helped and what is new
  const pb = require('./agent-playbook').forPrompt(root, def.agent);
  if (pb.length) parts.push(t('arl.prompt.playbook') + '\n\n' + pb.join('\n'));
  // Ergebnisse (lib/agent-results.js): what became of the last ones, then how to lay down new ones
  const since = require('./agent-results').forPrompt(root, def.id);
  if (since.length) parts.push(t('arl.prompt.resultsSince') + '\n\n' + since.join('\n'));
  parts.push(t('arl.prompt.end', { out }));
  parts.push(t('arl.prompt.results', { out }));
  parts.push(t('arl.prompt.playbookEnd', { out }));
  return { text: parts.join('\n\n'), model: role.model };
}

// ── hooks for Claude (engine/agent-run-hook.js), one settings file per run ──

function hookSettings(root, key) {
  const node = process.execPath.replace(/\\/g, '/'), script = path.join(__dirname, '..', 'agent-run-hook.js').replace(/\\/g, '/');
  const q = s => (/\s/.test(s) ? '"' + s + '"' : s);
  const cmd = (what, timeout) => [{ type: 'command', command: q(node) + ' ' + q(script) + ' ' + what, timeout }];
  const settings = { hooks: { PreToolUse: [{ matcher: '*', hooks: cmd('pre', 3600) }], PostToolUse: [{ matcher: '*', hooks: cmd('post', 10) }] } };
  const f = path.join(root, '.cache', 'agent-runs', key.replace(/\//g, '--') + '.json');
  fs.mkdirSync(path.dirname(f), { recursive: true });
  fs.writeFileSync(f, JSON.stringify(settings, null, 2) + '\n');
  return f;
}

// ── start ──

/**
 * Starts a run of the background agent `id`. → { ok, id, run } at once; the run goes on in this process.
 * opts: trigger (manual | schedule | event | catchup), event, by, onChange, program (tests: [command, ...args]),
 *       def (T-QBSY: a job that exists only for this run — an agent started by hand, startAdHoc; run.json → job: null),
 *       base (a commit to start from instead of HEAD — the role before in a team run), partOf ('<team>/<run>': this run
 *       is a role of a team run, lib/agent-team-run.js)
 */
function start(root, id, opts = {}) {
  const def = opts.def ? { ...A.clean(opts.def), id } : A.read(root, id);
  if (!def) return { ok: false, error: 'missing' };
  if ([...running.keys()].some(k => k.startsWith(id + '/'))) return { ok: false, error: 'busy' };
  const program = opts.program || programOf(def.ai);
  if (!program) return { ok: false, error: 'program', ai: def.ai };
  // at most n runs a day (a test does not count)
  if (def.perDay && !opts.test) {
    const today = stampOf(new Date()).slice(0, 10);
    if (A.runsOf(root, id, { limit: 1000 }).filter(r => r.run.startsWith(today) && !r.test).length >= def.perDay) return { ok: false, error: 'per-day' };
  }
  // "Jetzt testen": the last thing the first Quelle brought, nothing goes out
  if (opts.test && !opts.event) {
    const src = def.triggers.find(x => x.kind === 'source');
    if (src) { try { const ev = require('./channels').sample(root, src.spec.split(' ')[0]); opts = { ...opts, event: { at: Date.now(), event: ev.hook, vars: { neu: ev.neu, source: ev.source } } }; } catch { /* no sample */ } }
  }

  // the run's folder (a second run in the same minute gets the seconds)
  const now = new Date();
  let run = stampOf(now);
  if (fs.existsSync(A.runDirOf(root, id, run))) run += '-' + String(now.getSeconds()).padStart(2, '0');
  const dir = A.runDirOf(root, id, run);
  fs.mkdirSync(path.join(dir, 'artifacts'), { recursive: true });
  fs.mkdirSync(A.approvalsDir(root, dir), { recursive: true });
  const key = id + '/' + run;

  // the worktree: the project's place inside the repository is the same inside the worktree
  let repo = '';
  try { repo = path.resolve(git(root, ['rev-parse', '--show-toplevel'])); } catch { return fail(root, dir, def, run, 'git'); }
  let base = '';
  try { base = opts.base ? git(root, ['rev-parse', '--verify', opts.base + '^{commit}']) : git(root, ['rev-parse', 'HEAD']); } catch { return fail(root, dir, def, run, 'git'); }
  const branch = 'agent/' + id + '/' + run;
  const wt = require('./tools-worktree').add(root, branch, base);
  if (!wt.ok) return fail(root, dir, def, run, 'worktree', wt.detail || wt.error);
  const host = require('./paths').hostOf(root);
  const cwd = path.join(wt.dir, path.relative(repo, path.resolve(host)));
  const wtRoot = path.join(wt.dir, path.relative(repo, path.resolve(root)));
  const out = storage.directory(root, 'runOutput', cwd);
  const outbox = path.basename(out);
  fs.mkdirSync(path.join(out, 'artifacts'), { recursive: true });
  try { const ex = path.join(git(root, ['rev-parse', '--git-common-dir'], {}), 'info', 'exclude'); const abs = path.resolve(root, ex); const t = fs.existsSync(abs) ? fs.readFileSync(abs, 'utf8') : ''; if (!t.split(/\r?\n/).includes(outbox + '/')) fs.appendFileSync(abs, (t && !t.endsWith('\n') ? '\n' : '') + outbox + '/\n'); } catch { /* the move at the end still keeps it out */ }

  const trigger = opts.test ? 'test' : opts.trigger || 'manual';
  const outRel = slash(path.relative(cwd, out)) || outbox;
  const prompt = promptOf(root, def, { trigger, event: opts.event, out: outRel, test: !!opts.test });
  const model = def.model || prompt.model;
  const lauf = {
    agent: def.agent, job: opts.def ? null : id, ...(opts.partOf ? { partOf: String(opts.partOf) } : {}), ai: def.ai, model, trigger, test: !!opts.test, event: opts.event ? opts.event.event : '', by: String(opts.by || ''), outRel,
    deliver: def.deliver, artifactsWanted: def.artifacts.map(a => ({ name: a.name, kind: a.kind, required: a.required, format: a.format })),
    start: now.toISOString(), end: '', status: 'running', reason: '', branch, base, worktree: slash(wt.dir), cwd: slash(cwd), session: '', verlauf: '',
    tokens: { in: 0, out: 0 }, usd: null, minutes: 0, limits: { minutes: def.minutes, usd: def.usd }, loop: { warned: false, stopped: false }, files: 0, diff: null,
    notes: def.ai === 'codex' ? ['codex-no-questions'] : [],
  };
  writeLauf(dir, lauf);
  fs.writeFileSync(path.join(dir, 'def.json'), JSON.stringify({ ...def, cwd, out, root: path.resolve(root) }, null, 2));
  step(dir, { src: 'trinity', ev: 'trinity-hook', hook: 'start', name: 'Start', result: 'ok', text: lauf.trigger + (lauf.event ? ' · ' + lauf.event : '') + ' · ' + branch });

  // the AI: only the keys, MCP servers and skills of this agent (lib/env-file.js, lib/mcp.js, the hook for skills)
  const keys = def.keys.length ? require('./env-file').values(root, def.keys) : {};
  // on a Runner (lib/agent-runner-serve.js): its keys and the Team-Topf's gateway come in opts.env
  const env = { ...process.env, ...keys, ...(opts.env || {}), TRINITY_AGENT_RUN: dir, TRINITY_AGENT_CWD: cwd };
  const servers = mcpServers(root, def, wtRoot, dir);
  const argsFor = (resume, msgPrompt) => {
    if (def.ai === 'claude') {
      const a = ['-p', '--output-format', 'stream-json', '--verbose', '--settings', hookSettings(root, key), '--max-budget-usd', String(def.usd), '--mcp-config', mcpFile(root, key, servers), '--strict-mcp-config'];
      if (model) a.push('--model', model);
      if (resume) a.push('--resume', resume);
      return a;
    }
    // --approve-for-me brings the workspace-write sandbox along and refuses a second -s; without commands: only the sandbox
    const a = ['exec', '--json', '-C', cwd, '--skip-git-repo-check'];
    a.push(...(def.may.commands !== 'off' ? ['--approve-for-me'] : ['-s', 'workspace-write']));
    if (def.may.network === 'on') a.push('-c', 'sandbox_workspace_write.network_access=true');
    for (const [name, s] of Object.entries(servers)) {
      a.push('-c', `mcp_servers.${name}.command=${JSON.stringify(s.command)}`, '-c', `mcp_servers.${name}.args=${JSON.stringify(s.args)}`);
      for (const [k, v] of Object.entries(s.env || {})) a.push('-c', `mcp_servers.${name}.env.${k}=${JSON.stringify(v)}`);
    }
    if (model) a.push('-m', model);
    if (resume) a.push('resume', resume);
    a.push('-');
    return a;
  };
  const entry = { id, run, dir, child: null, lauf, def, cwd, wtRoot, out, stop: '', retried: false, remote: !!opts.remote, onChange: opts.onChange || (() => {}) };
  running.set(key, entry);
  const timer = setTimeout(() => { entry.stop = 'time'; kill(entry.child); }, def.minutes * 60000);
  // the hook asks for a stop (Loop-Guard, the person) through control.json
  const watch = setInterval(() => {
    const c = A.readJson(path.join(dir, 'control.json'));
    if (c && c.stop && !entry.stop) { entry.stop = c.stop; kill(entry.child); }
  }, 1500);
  let errText = '';
  const over = code => {
    clearTimeout(timer); clearInterval(watch);
    try { finish(root, entry, code, errText); } catch (e) { lauf.status = 'failed'; lauf.reason = 'finish: ' + String(e.message || e).slice(0, 300); writeLauf(dir, lauf); }
    running.delete(key);
    entry.onChange(id, run);
  };
  const go = (args, text) => {
    let child;
    try { child = spawn(program[0], [...program.slice(1), ...args], { cwd, env, stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true }); }
    catch (e) { errText += String(e.message || e); return false; }
    entry.child = child;
    child.stdin.on('error', () => {});
    child.stdin.end(text);
    let buf = '';
    child.stdout.on('data', d => { buf += d; let i; while ((i = buf.indexOf('\n')) >= 0) { const l = buf.slice(0, i).trim(); buf = buf.slice(i + 1); if (l) onLine(entry, l); } });
    child.stderr.on('data', d => { errText = (errText + d).slice(-4000); });
    child.on('error', e => { errText += String(e.message || e); });
    child.on('close', code => {
      // an artifact with Pflicht is missing: ask once more in the same conversation, then it is over
      const missing = !entry.stop && code === 0 && !entry.retried ? missingArtifacts(def, path.join(out, 'artifacts')) : [];
      if (missing.length && lauf.session) {
        entry.retried = true;
        lauf.retried = missing;
        step(dir, { src: 'trinity', ev: 'trinity-hook', hook: 'artifacts', name: 'Artifacts', result: 'tell', text: missing.join(', ') });
        writeLauf(dir, lauf);
        const t = require('./i18n').forProject(root);
        if (go(argsFor(lauf.session), t('arl.prompt.missing', { list: missing.map(m => outRel + '/artifacts/' + m).join(', ') }))) return;
      }
      over(code);
    });
    return true;
  };
  if (!go(argsFor(''), prompt.text)) { running.delete(key); clearTimeout(timer); clearInterval(watch); return fail(root, dir, def, run, 'spawn', errText); }
  entry.onChange(id, run);
  return { ok: true, id, run, branch };
}

// ── MCP servers of the agent ──

/** The agent's MCP servers as entries an AI starts: Trinity's runner for each chosen server, and Trinity's own (on the worktree). */
function mcpServers(root, def, wtRoot, runDir = '') {
  const out = {};
  const launcher = path.join(path.resolve(root), 'trinity.js');
  const known = new Set(require('./mcp').all(root).map(s => s.id));
  for (const id of def.mcp) if (known.has(id)) out[id] = { command: process.execPath, args: [launcher, 'mcp', 'run', id, '--root', path.resolve(root)] };
  const own = path.join(wtRoot, 'trinity.js');
  out.trinity = { command: process.execPath, args: [fs.existsSync(own) ? own : launcher, 'mcp', 'serve'], ...(runDir ? { env: { TRINITY_AGENT_RUN: runDir } } : {}) };
  return out;
}
function mcpFile(root, key, servers) {
  const f = path.join(root, '.cache', 'agent-runs', key.replace(/\//g, '--') + '.mcp.json');
  fs.mkdirSync(path.dirname(f), { recursive: true });
  fs.writeFileSync(f, JSON.stringify({ mcpServers: servers }, null, 2) + '\n');
  return f;
}

// ── artifacts ──

/** A name with placeholders as a pattern: <x> and * stand for one part of a path, ** for any. */
function nameRe(name) {
  let s = '';
  for (const part of String(name).split(/(\*\*|\*|<[^>/]*>)/)) s += part === '**' ? '.*' : part === '*' || /^<[^>/]*>$/.test(part) ? '[^/]+' : part.replace(/[.+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp('^' + s + '$');
}
function filesBelow(dir) {
  const out = [];
  const walk = (d, pre) => { let es = []; try { es = fs.readdirSync(d, { withFileTypes: true }); } catch { return; } for (const e of es) { const r = pre ? pre + '/' + e.name : e.name; if (e.isDirectory()) walk(path.join(d, e.name), r); else out.push(r); } };
  walk(dir, '');
  return out;
}
/** The artifacts with Pflicht that no file matches. */
function missingArtifacts(def, dir) {
  const files = filesBelow(dir);
  return (def.artifacts || []).filter(a => a.required && !files.some(f => nameRe(a.name).test(f))).map(a => a.name);
}
/** Each wanted artifact with the files that matched it (✓) or none (–). */
function artifactCheck(def, dir) {
  const files = filesBelow(dir);
  return (def.artifacts || []).map(a => ({ name: a.name, kind: a.kind, required: a.required, format: a.format, files: files.filter(f => nameRe(a.name).test(f)) }));
}

function fail(root, dir, def, run, error, detail = '') {
  writeLauf(dir, { agent: def.agent, ai: def.ai, start: new Date().toISOString(), end: new Date().toISOString(), status: 'failed', reason: error + (detail ? ': ' + detail : ''), tokens: { in: 0, out: 0 }, usd: null });
  return { ok: false, error, detail, id: def.id, run };
}

// ── what the AI says while it runs ──

function onLine(entry, l) {
  let e; try { e = JSON.parse(l); } catch { return; }
  const { lauf, dir } = entry;
  if (entry.def.ai === 'claude') {
    if (e.type === 'system' && e.subtype === 'init') {
      lauf.session = String(e.session_id || '');
      if (e.model && !lauf.model) lauf.model = String(e.model);
      lauf.verlauf = lauf.session ? slash(path.join(require('./history').dirOf(entry.wtRoot), lauf.session.replace(/[^A-Za-z0-9._-]/g, '') + '.jsonl')) : '';
      writeLauf(dir, lauf); entry.onChange(entry.id, entry.run);
    } else if (e.type === 'assistant' && e.message) {
      if (e.message.usage) lauf.tokens.out += Number(e.message.usage.output_tokens) || 0;
      // Claude's own steps from its output: the steps when the project records nothing (no Trinity hooks there)
      for (const c of Array.isArray(e.message.content) ? e.message.content : []) {
        if (!c || c.type !== 'tool_use') continue;
        const line = streamLine(entry, String(c.name || ''), c.input || {});
        if (line) { try { fs.appendFileSync(path.join(dir, runFiles.names.stream), JSON.stringify({ t: new Date().toISOString(), src: 'claude', ...line }) + '\n'); } catch { /* never stops a run */ } }
      }
    } else if (e.type === 'result') {
      const u = e.usage || {};
      lauf.tokens = { in: (Number(u.input_tokens) || 0) + (Number(u.cache_read_input_tokens) || 0) + (Number(u.cache_creation_input_tokens) || 0), out: Number(u.output_tokens) || 0 };
      if (typeof e.total_cost_usd === 'number') lauf.usd = Math.round(e.total_cost_usd * 10000) / 10000;
      if (e.subtype && e.subtype !== 'success') lauf.reason = String(e.subtype);
      if (e.is_error) lauf.error = String(e.result || e.subtype || 'error').slice(0, 500);
      writeLauf(dir, lauf);
    }
    return;
  }
  // Codex: its steps become the run's own lines (Live's format), its usage the tokens
  if (e.type === 'thread.started') { lauf.session = String(e.thread_id || ''); writeLauf(dir, lauf); return; }
  if (e.type === 'turn.completed' && e.usage) { lauf.tokens.in += (Number(e.usage.input_tokens) || 0); lauf.tokens.out += Number(e.usage.output_tokens) || 0; writeLauf(dir, lauf); return; }
  if (e.type === 'item.completed' && e.item) {
    const it = e.item;
    if (it.type === 'command_execution') step(dir, { src: 'codex', ev: 'before-shell', tool: 'shell', befehl: String(it.command || '').slice(0, 300) });
    else if (it.type === 'file_change') for (const c of it.changes || []) step(dir, { src: 'codex', ev: 'after-write', tool: 'apply_patch', datei: slash(path.relative(entry.wtRoot, path.resolve(entry.cwd, String(c.path || '')))) });
    else if (it.type === 'mcp_tool_call') step(dir, { src: 'codex', ev: 'before-mcp', mcp: 'mcp__' + (it.server || '') + '__' + (it.tool || '') });
    entry.onChange(entry.id, entry.run);
  }
}

/** A tool call of Claude's output as a line Live reads (lib/history.js stepOf), or null. */
function streamLine(entry, tool, input) {
  const rel = f => slash(path.relative(entry.wtRoot, path.resolve(entry.cwd, String(f || ''))));
  if (/^(Bash|PowerShell)$/.test(tool)) return { ev: 'before-shell', tool, befehl: String(input.command || '').slice(0, 300) };
  if (/^(Read|NotebookRead)$/.test(tool) && input.file_path) return { ev: 'before-read', tool, datei: rel(input.file_path) };
  if (/^(Edit|Write|MultiEdit|NotebookEdit)$/.test(tool) && (input.file_path || input.notebook_path)) return { ev: 'after-write', tool, datei: rel(input.file_path || input.notebook_path) };
  if (/^mcp__/.test(tool)) return { ev: 'before-mcp', tool, mcp: tool };
  if (tool === 'Skill') return { ev: 'skill', tool, skill: String(input.skill || input.name || '') };
  return null;
}

// ── the end ──

function moveDir(from, to) {
  let es = [];
  try { es = fs.readdirSync(from, { withFileTypes: true }); } catch { return 0; }
  let n = 0;
  for (const e of es) {
    const a = path.join(from, e.name), b = path.join(to, e.name);
    if (e.isDirectory()) { fs.mkdirSync(b, { recursive: true }); n += moveDir(a, b); continue; }
    try { fs.renameSync(a, b); } catch { fs.copyFileSync(a, b); try { fs.unlinkSync(a); } catch { /* left */ } }
    n++;
  }
  try { fs.rmSync(from, { recursive: true, force: true }); } catch { /* left */ }
  return n;
}

function finish(root, entry, code, errText) {
  const { lauf, dir, def, out } = entry;
  lauf.end = new Date().toISOString();
  lauf.minutes = Math.round((Date.parse(lauf.end) - Date.parse(lauf.start)) / 6000) / 10;
  const control = A.readJson(path.join(dir, 'control.json')) || {};
  lauf.loop = { warned: !!control.warned || lauf.loop.warned, stopped: entry.stop === 'loop' };
  lauf.status = entry.stop === 'loop' ? 'loop' : entry.stop === 'time' ? 'time' : entry.stop === 'person' ? 'stopped' : code === 0 && !lauf.error ? 'done' : 'failed';
  if (lauf.status === 'failed' && !lauf.reason) lauf.reason = ('exit ' + code + (errText ? ': ' + errText.trim().split('\n').slice(-3).join(' ') : '')).slice(0, 500);
  // open questions are over with the run
  for (const a of A.openApprovals(dir, root)) { a.state = 'gone'; try { fs.writeFileSync(path.join(A.approvalsDir(root, dir), a.id + '.json'), JSON.stringify(a, null, 2)); } catch { /* left */ } }

  // report, artifacts and note out of the worktree
  // the report names its files as they lie in the run's folder (artifacts/…), not in the worktree's outbox
  for (const f of [runFiles.names.report, runFiles.names.note, runFiles.names.playbook, runFiles.names.results]) {
    const a = runFiles.readPath(out, f);
    if (!fs.existsSync(a)) continue;
    try { fs.writeFileSync(path.join(dir, f), fs.readFileSync(a, 'utf8').split(path.basename(out) + '/').join('')); fs.unlinkSync(a); } catch { /* left */ }
  }
  lauf.files = moveDir(path.join(out, 'artifacts'), path.join(dir, 'artifacts'));
  try { fs.rmSync(out, { recursive: true, force: true }); } catch { /* left */ }
  // the wanted artifacts: ✓ (a file matched) or – ; one with Pflicht missing makes a finished run "incomplete"
  lauf.artifactsCheck = artifactCheck(def, path.join(dir, 'artifacts'));
  if (lauf.status === 'done' && lauf.artifactsCheck.some(a => a.required && !a.files.length)) lauf.status = 'incomplete';

  // the changes: one commit on the run's branch, the diff as an artifact; the folder goes, the branch stays
  const wtDir = lauf.worktree;
  try {
    if (git(wtDir, ['status', '--porcelain'])) {
      git(wtDir, ['add', '-A']);
      git(wtDir, ['commit', '-q', '-m', `agent ${entry.id}: Lauf ${entry.run}`, '-m', (lauf.status === 'done' ? '' : 'Status: ' + lauf.status + '\n') + 'Trinity, Agent-Lauf (T-AL6J)']);
    }
    const stat = git(wtDir, ['diff', '--shortstat', lauf.base + '..HEAD']);
    if (stat) {
      const patch = git(wtDir, ['diff', lauf.base + '..HEAD'], { maxBuffer: 64 * 1024 * 1024 });
      fs.writeFileSync(path.join(dir, 'artifacts', 'diff.patch'), patch + '\n');
      const m = (k) => Number((stat.match(new RegExp('(\\d+) ' + k)) || [])[1] || 0);
      lauf.diff = { files: m('files? changed'), plus: m('insertions?'), minus: m('deletions?'), head: git(wtDir, ['rev-parse', 'HEAD']) };
    }
  } catch (e) { lauf.notes = [...(lauf.notes || []), 'commit: ' + String(e.stderr || e.message || e).trim().slice(0, 200)]; }
  try { const r = require('./tools-worktree').remove(root, wtDir); if (r.ok) lauf.worktreeRemoved = true; } catch { /* stays */ }
  // no "Branch mit Commit" wanted (or only a test): the diff stays as an artifact, the branch goes
  // on a Runner the branch is made by the project's workbench from diff.patch (lib/agent-runner-remote.js)
  if ((!require('./agent-storages').wantsBranch(root, def) || lauf.test || entry.remote) && lauf.worktreeRemoved) { try { git(root, ['branch', '-D', lauf.branch]); lauf.branchRemoved = true; } catch { /* stays */ } }

  // the steps: Trinity's recording in the worktree (gone with the folder, so read first) + the run's own lines
  let live = [];
  try { if (lauf.verlauf) live = A.parseLines(fs.readFileSync(lauf.verlauf, 'utf8')); } catch { /* none */ }
  let own = [];
  try { own = A.parseLines(fs.readFileSync(path.join(dir, runFiles.names.steps), 'utf8')); } catch { /* none */ }
  // no recording in the worktree (a project without Trinity's hooks): Claude's steps from its own output
  if (!live.length) { try { live = A.parseLines(fs.readFileSync(path.join(dir, runFiles.names.stream), 'utf8')); } catch { /* none */ } }
  fs.writeFileSync(path.join(dir, runFiles.names.timeline), A.mergeLines(live, own).map(l => JSON.stringify(l)).join('\n') + '\n');

  // the playbook: what helped, what harmed, new proposals (they count after the person's yes)
  try {
    const pf = path.join(dir, runFiles.names.playbook);
    if (fs.existsSync(pf) && !entry.remote) lauf.playbook = require('./agent-playbook').apply(root, def.agent, entry.run, fs.readFileSync(pf, 'utf8'));
  } catch (e) { lauf.notes = [...(lauf.notes || []), 'playbook: ' + String(e.message || e).slice(0, 200)]; }
  // memory: the note of this run for the next one (on a Runner: the project's workbench keeps it)
  const note = path.join(dir, runFiles.names.note);
  if (def.memory && fs.existsSync(note) && !entry.remote) {
    const text = fs.readFileSync(note, 'utf8').trim();
    if (text) fs.appendFileSync(A.notesFile(root, entry.id), `## ${entry.run}\n\n${text}\n\n`);
  }
  // where the result goes (only a finished run that is no test; what goes outward the AI did as a draft)
  if (lauf.status === 'done' && !lauf.test && !entry.remote) lauf.delivered = deliver(root, entry);
  writeLauf(dir, lauf);
  // into the agent's storages (lib/agent-storages.js); on a Runner the project's workbench does it after fetching
  if (!entry.remote && !lauf.test) store(root, entry);
}

/** The result into the agent's storages; what happened stands in run.json → stored. Never throws. */
function store(root, entry) {
  const { def, lauf, dir } = entry;
  const p = require('./agent-storages').place(root, { def, lauf, dir, id: entry.id, run: entry.run })
    .then(stored => { const l = A.readJson(path.join(dir, runFiles.names.run)) || lauf; l.stored = stored; writeLauf(dir, l); return stored; })
    .catch(() => []);
  entry.storing = p;
  return p;
}

/** Task, notice — what Trinity does itself after a run. The reply to the source is a draft the AI made during the run. */
function deliver(root, entry) {
  const { def, lauf, dir } = entry;
  const done = [];
  let report = '';
  try { report = fs.readFileSync(path.join(dir, runFiles.names.report), 'utf8'); } catch { /* none */ }
  const head = A.reportHead(report);
  const runRel = slash(path.relative(root, dir));
  for (const d of def.deliver) {
    const [what, arg] = d.split(':');
    try {
      if (what === 'task') {
        const t = require('./flows').addNewTask(root, { title: head.title || `${entry.id}: ${entry.run}`, kind: arg || '', body: `${head.line}\n\nLauf: ${runRel}\n`, commit: false });
        done.push({ to: 'task', id: t.id || '' });
      } else if (what === 'notify') done.push({ to: 'notify', text: head.title || entry.id });
      else if (what === 'reply') done.push({ to: 'reply', draft: true });
      else if (what === 'branch') done.push({ to: 'branch', branch: lauf.branch });
      else if (what === 'channel') done.push({ to: 'channel', later: true });
    } catch (e) { done.push({ to: what, error: String(e.message || e).slice(0, 200) }); }
  }
  return done;
}

/** The person stops a run — of this process at once, of another one (the CLI) through control.json, which it watches. */
function stop(root, id, run) {
  if (!A.ID.test(String(id || '')) || !A.RUN.test(String(run || ''))) return { ok: false, error: 'missing' };
  const dir = A.runDirOf(root, id, run);
  const l = A.readJson(path.join(dir, runFiles.names.run));
  if (!l) return { ok: false, error: 'missing' };
  if (!['running', 'waiting'].includes(l.status)) return { ok: false, error: 'running' };
  // a team run (lib/agent-team-run.js): its role that works now stops, the roles after it do not start
  if (l.kind === 'team') return require('./agent-team-run').stop(root, id, run);
  const c = A.readJson(path.join(dir, 'control.json'), {}) || {};
  c.stop = 'person';
  fs.writeFileSync(path.join(dir, 'control.json'), JSON.stringify(c));
  const e = running.get(id + '/' + run);
  if (e) { e.stop = 'person'; kill(e.child); }
  return { ok: true };
}

/** Runs that were running when their process ended (the workbench was closed): marked, never left "running". */
function sweep(root) {
  let n = 0;
  for (const d of A.list(root)) {
    for (const r of A.runsOf(root, d.id, { limit: 10 })) {
      if (!['running', 'waiting'].includes(r.status) || running.has(d.id + '/' + r.run)) continue;
      const f = path.join(A.runDirOf(root, d.id, r.run), runFiles.names.run);
      const l = A.readJson(f);
      if (l && l.remote) continue;   // a run on a Runner: lib/agent-runner-remote.js follows it
      // another process (the CLI) may still run it: only runs older than their time limit are over for sure
      if (!l || Date.now() - Date.parse(l.start) < ((l.limits && l.limits.minutes) || 30) * 60000 + 120000) continue;
      l.status = 'failed'; l.reason = 'interrupted'; l.end = l.end || new Date().toISOString();
      writeLauf(path.dirname(f), l); n++;
    }
  }
  return n;
}

const isRunning = (id, run) => running.has(id + '/' + run);
const runningKeys = () => [...running.keys()];

/**
 * T-QBSY: an agent started by hand from the Trinity page (Wer · Wo · Aufgabe in the reply box) — a run without a job.
 * The run lies under the agent's name (runs/agents/<agent>/<run>/), job: null in run.json; it runs here in its own
 * worktree like every run. A: { agent, ai, model, prompt, task ('T-XXXX title', optional), store (storage ids; default the
 * project's), by, onChange, env, program } → { ok, id, run } or { ok: false, error }.
 */
function startAdHoc(root, a = {}) {
  const agent = String(a.agent || '').trim();
  if (!A.ID.test(agent)) return { ok: false, error: 'agent' };
  if (!require('./workflows').agents(root).some(x => x.name === agent)) return { ok: false, error: 'agent' };
  const prompt = String(a.prompt || '').replace(/\r\n/g, '\n').trim();
  if (!prompt) return { ok: false, error: 'prompt' };
  const task = String(a.task || '').replace(/\s+/g, ' ').trim().slice(0, 200);
  let store = Array.isArray(a.store) ? a.store.filter(x => A.ID.test(String(x))) : [];
  if (!store.length) { try { store = require('./agent-storages').defaultOf(root); } catch { store = ['projekt']; } }
  const def = { id: agent, agent, ai: a.ai, model: a.model || '', on: true, triggers: [], store, memory: false,
    task: prompt + (task ? '\n\nTask on the board: ' + task : '') };
  return start(root, agent, { def, trigger: 'manual', by: a.by || '', onChange: a.onChange, env: a.env, program: a.program });
}

module.exports = { deliver, start, startAdHoc, stop, sweep, isRunning, runningKeys, programOf, promptOf, hookSettings, stampOf, nameRe, missingArtifacts, artifactCheck, mcpServers };
