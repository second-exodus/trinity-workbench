#!/usr/bin/env node
'use strict';

/**
 * hook.js — what every hook entry Trinity writes calls (engine/lib/hooks.js).
 *
 *   node trinity.js hook <id> --source claude --on PreToolUse     an AI system calls it, the payload on stdin
 *   node trinity.js hook --git pre-commit [args]                  a script in <brain>/hooks/git/ calls it
 *   node trinity.js hook <id> --source trinity --on task-moved --vars '{…}'
 *   node trinity.js hook --record --source claude --on PreToolUse  the silent Verlauf entry (lib/history.js)
 *   node trinity.js hook --required --source claude --on PreToolUse the Gewichtung check (lib/weights.js)
 *   node trinity.js hook --chat --source claude --on SessionStart  the chat language for this person (lib/languages.js)
 *   node trinity.js hook --lang-check --source claude --on PostToolUse  a text written in the wrong language (lib/languages.js)
 *   node trinity.js hook --assets --source claude --on Stop            pasted images and design links into their places (lib/assets-ai.js)
 *   node trinity.js hook --asset-check --source claude --on PostToolUse where a file the AI wrote goes (lib/assets-ai.js)
 *   node trinity.js hook --registry --source claude --on PostToolUse    the registries after a write and at session start (lib/registry.js)
 *   node trinity.js hook apply                                    write every hook where it belongs
 *   node trinity.js hook list
 *
 * A hook that cannot run (its file gone, a bug here) lets the action through: Trinity never
 * blocks by accident.
 */

const fs = require('node:fs');

const { findProjectRoot } = require('./lib/project-root.js');
const hooks = require('./lib/hooks');
const sources = require('./lib/hook-sources');
const run = require('./lib/hook-run');
const verlauf = require('./lib/history');

const ROOT = findProjectRoot(process.cwd());
const argv = process.argv.slice(2);
const opt = name => { const i = argv.indexOf('--' + name); return i >= 0 ? argv[i + 1] : undefined; };

function out(r) {
  if (r.stdout) process.stdout.write(r.stdout + '\n');
  if (r.stderr) process.stderr.write(r.stderr + '\n');
  process.exit(r.code);
}

function readStdin() {
  if (process.stdin.isTTY) return {};
  try { return JSON.parse(fs.readFileSync(0, 'utf8') || '{}'); } catch { return {}; }
}

const createTask = title => require('./lib/flows').addNewTask(ROOT, { title, commit: true });
// a script name: the hook's own folder first, then <brain>/hooks/scripts/
const scriptPath = (hook, name) => hooks.scriptPath(ROOT, hook, name);

function main() {
  if (argv[0] === 'apply') {
    const a = hooks.apply(ROOT);
    for (const f of a.touched) console.log('  ~ ' + require('node:path').relative(ROOT, f).split(require('node:path').sep).join('/'));
    for (const w of a.warnings) console.log('  ! ' + w);
    console.log(`[hook] ${a.touched.length ? a.touched.length + ' Dateien geschrieben' : 'alles aktuell'}`);
    return;
  }
  if (argv[0] === 'list' || !argv.length) {
    for (const h of hooks.list(ROOT)) console.log(`${h.on ? '●' : '○'} ${h.id.padEnd(28)} ${h.sources.join('+')} · ${h.when}${h.scope === 'referenced' ? ' · nur an Agents/Skills' : ''}`);
    return;
  }

  // Git: every hook that is on for this event, one after the other; the first block stops the commit
  if (argv[0] === '--git') {
    const native = argv[1];
    const git = sources.find(ROOT, 'git');
    if (!git || !git.on) return out({ code: 0 });
    const event = git.events.find(e => e.native === native);
    if (!event) return out({ code: 0 });
    // the registries (lib/registry.js): written anew; before a commit they go into it. Never stops the commit.
    if (require('./lib/registry').GIT_EVENTS.includes(native)) {
      try { require('./lib/registry').onGit(ROOT, native); } catch { /* the commit goes on */ }
    }
    const vars = run.gitVars(ROOT, native, argv.slice(2));
    for (const h of hooks.list(ROOT).filter(x => x.on && x.sources.includes('git') && x.when === event.id)) {
      if (!run.matches(h, vars)) continue;
      const res = run.act(ROOT, h, vars, { blocks: event.blocks, createTask, scriptPath });
      verlauf.noteHook(ROOT, git, {}, h, res);
      if (res.block) return out(run.respond(git, native, res));
      if (res.tell) process.stderr.write(res.tell + '\n');
    }
    return out({ code: 0 });
  }

  // the repo's own Git hooks (a marked part, lib/registry.js installGitHooks): the registries before a commit
  // (they go into it), after a merge, after a checkout. Silent, never stops Git.
  if (argv[0] === '--registry-git') {
    try { require('./lib/registry').onGit(ROOT, argv[1] || ''); } catch { /* Git goes on */ }
    return out({ code: 0 });
  }

  // the registries (lib/registry.js): after the AI wrote a file in a listed folder or a module's
  // code, and at session start (git pull, changes by hand); silent, never blocks
  if (argv[0] === '--registry') {
    const source = sources.find(ROOT, opt('source') || 'claude');
    if (!source || !source.on) return out({ code: 0 });
    const payload = readStdin();
    const native = opt('on') || payload.hook_event_name || '';
    const { event, vars } = run.normalize(source, native, payload, ROOT);
    if (event !== 'session-start' && !(event === 'after-write' && vars.file)) return out({ code: 0 });
    // Copilot also reads .claude/settings.json: the same call once
    run.once(['registry', native, JSON.stringify(payload)].join('|'), () => {
      try {
        const registry = require('./lib/registry');
        if (event === 'session-start') { registry.build(ROOT); registry.installGitHooks(ROOT); }
        else registry.refresh(ROOT, [vars.file]);
      } catch { /* never fails the AI */ }
      return { block: '' };
    });
    return out({ code: 0 });
  }

  // started by --record at session-end: the run summaries into git (lib/runs.js)
  if (argv[0] === '--commit-runs') {
    try { require('./lib/runs').commit(ROOT); } catch { /* the next session takes it along */ }
    return require('./lib/runs-internal').run(ROOT).catch(() => {}).finally(() => out({ code: 0 }));
  }

  // the Verlauf: write one line, answer nothing, never block (lib/history.js)
  if (argv[0] === '--record') {
    const source = sources.find(ROOT, opt('source') || 'claude');
    if (!source || !source.on) return out({ code: 0 });
    const payload = readStdin();
    // Copilot also reads .claude/settings.json: the same call once
    run.once(['record', JSON.stringify(payload)].join('|'), () => {
      const line = verlauf.record(ROOT, source, opt('on') || '', payload);
      // the run's summary at its task (lib/runs.js): rewritten at every stop, committed at the end
      if (line && /^(stop|subagent-stop|session-end)$/.test(line.ev)) {
        const sid = String(payload.session_id || payload.sessionId || payload.conversation_id || payload.conversationId || '').replace(/[^A-Za-z0-9._-]/g, '').slice(0, 80);
        if (sid) require('./lib/runs').write(ROOT, sid);
      }
      // the AI system gives the end of a session little time and may stop this hook before it
      // even ran: the commit runs on its own, at the end and again when the next session starts
      if (line && /^(session-start|session-end)$/.test(line.ev)) {
        try { require('node:child_process').spawn(process.execPath, [__filename, '--commit-runs'], { cwd: ROOT, detached: true, stdio: 'ignore', windowsHide: true }).unref(); } catch { /* the next session takes it along */ }
      }
      // Einstellungen › Live: open the Live screen when a session or an agent starts (ui.js --live
      // does nothing when a workbench is open: that one switches by itself)
      if (verlauf.wantsOpen(ROOT, line)) {
        try {
          const ui = require('node:path').join(__dirname, 'ui.js');
          require('node:child_process').spawn(process.execPath, [ui, '--live'], { cwd: ROOT, detached: true, stdio: 'ignore', windowsHide: true }).unref();
        } catch { /* the Live screen is a convenience */ }
      }
      return { block: '' };
    });
    return out({ code: 0 });
  }

  // the chat language (lib/languages.js): at session start, how the AI talks to this person
  if (argv[0] === '--chat') {
    const source = sources.find(ROOT, opt('source') || 'claude');
    if (!source || !source.on) return out({ code: 0 });
    const payload = readStdin();
    const native = opt('on') || payload.hook_event_name || '';
    const res = run.once(['chat', native, JSON.stringify(payload)].join('|'), () => {
      let line = '';
      try { line = require('./lib/languages').chatLine(ROOT); } catch { /* no language set */ }
      return { block: '', tell: '', context: line ? [line] : [], log: [] };
    });
    return out(run.respond(source, native, res, ROOT));
  }

  // assets (lib/assets-ai.js): after an answer, pasted images and design links into their places; after writing, where a file goes
  if (argv[0] === '--assets' || argv[0] === '--asset-check') {
    const source = sources.find(ROOT, opt('source') || 'claude');
    if (!source || !source.on) return out({ code: 0 });
    const payload = readStdin();
    const native = opt('on') || payload.hook_event_name || '';
    const sid = String(payload.session_id || payload.sessionId || payload.conversation_id || '');
    let task = '';
    try { task = sid ? verlauf.session(ROOT, sid.replace(/[^A-Za-z0-9._-]/g, '')).task : ''; } catch { /* no Verlauf */ }
    const ai = require('./lib/assets-ai');
    if (argv[0] === '--assets') {
      let ask = [];
      try {
        // pictures sent with the prompt (Cursor's attachments), else the transcript after an answer:
        // the path the hook gave, or found by the session's id (lib/transcripts.js)
        const r = Array.isArray(payload.attachments) ? ai.attached(ROOT, sid, payload.attachments, payload.prompt || '', { task })
          : ai.collect(ROOT, sid, require('./lib/transcripts').find(payload), { task });
        if (r.files.length) {
          const tr = require('./lib/i18n');
          require('./lib/flows').commitChangedFiles(ROOT, r.touched, 'trinity: ' + tr.commitMsg(ROOT, 'assets.session', { n: r.files.length }), false, 'assets');
        }
        // where the container's agent describes: it saw the pictures, so it writes the sentence now (asked once)
        if (/stop/i.test(native) && payload.stop_hook_active !== true) ask = ai.toDescribe(ROOT, [...r.files, ...r.local]);
      } catch { /* never fails the answer */ }
      if (!ask.length) return out({ code: 0 });
      return out(run.respond(source, native, { block: ai.describeAsk(ROOT, ask), tell: '', context: [], log: [] }, ROOT));
    }
    const { event, vars } = run.normalize(source, native, payload, ROOT);
    if (event !== 'after-write' || !vars.file) return out({ code: 0 });
    const res = run.once(['asset-check', native, JSON.stringify(payload)].join('|'), () => {
      let r = { tell: '' };
      try { r = ai.checkWritten(ROOT, vars.file, { task }); } catch { /* never fails the write */ }
      return { block: '', tell: '', context: r.tell ? [r.tell] : [], log: [] };
    });
    return out(run.respond(source, native, res, ROOT));
  }

  // the language reminder (lib/languages.js): a text file the AI just wrote, in another language than it should be
  if (argv[0] === '--lang-check') {
    const source = sources.find(ROOT, opt('source') || 'claude');
    if (!source || !source.on) return out({ code: 0 });
    const payload = readStdin();
    const native = opt('on') || payload.hook_event_name || '';
    const { event, vars } = run.normalize(source, native, payload, ROOT);
    if (event !== 'after-write' || !vars.file) return out({ code: 0 });
    const res = run.once(['lang-check', native, JSON.stringify(payload)].join('|'), () => {
      let say = '';
      try { say = require('./lib/languages').checkWritten(ROOT, vars.file); } catch { /* never fails the write */ }
      if (say) verlauf.noteHook(ROOT, source, payload, { id: 'sprache', name: say.split('.')[0] }, { tell: say });
      return { block: '', tell: '', context: say ? [say] : [], log: [] };
    });
    return out(run.respond(source, native, res, ROOT));
  }

  // Gewichtung (lib/weights.js): before writing and before saying "done", were the must / should items read?
  if (argv[0] === '--required') {
    const source = sources.find(ROOT, opt('source') || 'claude');
    if (!source || !source.on) return out({ code: 0 });
    const payload = readStdin();
    const native = opt('on') || payload.hook_event_name || '';
    const sid = String(payload.session_id || payload.sessionId || payload.conversation_id || '');
    if (!sid) return out({ code: 0 });
    const phase = /stop/i.test(native) ? 'stop' : 'before-write';
    if (phase === 'before-write' && run.normalize(source, native, payload, ROOT).event !== 'before-write') return out({ code: 0 });
    const res = run.once(['pflicht', native, JSON.stringify(payload)].join('|'), () => {
      const W = require('./lib/weights');
      const r = W.check(ROOT, sid, String(payload.agent_id || payload.agentId || ''), phase);
      // "Prüfen durch": once per run, when the main conversation stops (not an agent), on the changed files
      const v = phase === 'stop' && !/subagent/i.test(native) && payload.stop_hook_active !== true ? W.verifyAtStop(ROOT, sid) : { block: '', tell: '' };
      // the results the skills of this run promise (lib/results.js): a missing Pflicht holds it back once
      const e = phase === 'stop' && !/subagent/i.test(native) && payload.stop_hook_active !== true ? require('./lib/results').atStop(ROOT, sid) : { block: '', tell: '' };
      const t = require('./lib/i18n').forProject(ROOT);
      const out2 = { block: '', tell: '', context: [], log: [] };
      // at the end a reminder only works by not letting it stop yet — once (stop_hook_active: Claude is already continuing)
      if (phase === 'stop' && (r.block || r.tell || v.block || v.tell || e.block || e.tell) && payload.stop_hook_active !== true) {
        out2.block = [r.block || r.tell ? t('wt.stop', { list: [r.block, r.tell].filter(Boolean).join('\n') }) : '',
          v.block || v.tell ? t('wt.verify.stop', { list: [v.block, v.tell].filter(Boolean).join('\n\n') }) : '',
          e.block || e.tell ? t('er.ai.stop', { list: [e.block, e.tell].filter(Boolean).join('\n') }) : ''].filter(Boolean).join('\n\n');
      }
      // a block carries the reminders too (only the reason reaches the AI then)
      else if (phase !== 'stop' && r.block) out2.block = t('wt.block', { list: r.block }) + (r.tell ? '\n\n' + t('wt.tell', { list: r.tell }) : '');
      else if (phase !== 'stop' && r.tell) out2.context.push(t('wt.tell', { list: r.tell }));
      if (out2.block || out2.context.length) verlauf.noteHook(ROOT, source, payload, { id: 'pflicht', name: t('wt.hook') }, { block: out2.block, tell: out2.context.join('\n') });
      return out2;
    });
    return out(run.respond(source, native, res, ROOT));
  }

  // the Loop-Guard in every session (T-AL6J, S2; lib/agent-run-policy.js guard): the same call again and again, or two
  // calls taking turns — the first time the call is refused with a reason, after that each further circle too.
  // Agent runs have their own (engine/agent-run-hook.js). config.json → loopGuard.on: false switches it off.
  if (argv[0] === '--loop-guard') {
    const source = sources.find(ROOT, opt('source') || 'claude');
    if (!source || !source.on || process.env.TRINITY_AGENT_RUN) return out({ code: 0 });
    const payload = readStdin();
    const native = opt('on') || payload.hook_event_name || '';
    const sid = String(payload.session_id || payload.sessionId || payload.conversation_id || payload.conversationId || '').replace(/[^A-Za-z0-9._-]/g, '').slice(0, 80);
    if (!sid) return out({ code: 0 });
    const res = run.once(['loop-guard', native, JSON.stringify(payload)].join('|'), () => {
      const { vars } = run.normalize(source, native, payload, ROOT);
      const tool = String(payload.tool_name || payload.toolName || vars.tool || (vars.command ? 'shell' : vars.file ? 'file' : native));
      const input = payload.tool_input || payload.toolArgs || { command: vars.command || undefined, file: vars.file || undefined };
      const f = require('path').join(ROOT, '.cache', 'loop-guard', sid + '.json');
      let state = {};
      try { state = JSON.parse(fs.readFileSync(f, 'utf8')); } catch { /* first call */ }
      const g = require('./lib/agent-run-policy').guard(state, { tool, input });
      try { fs.mkdirSync(require('path').dirname(f), { recursive: true }); fs.writeFileSync(f, JSON.stringify({ ...g.state, at: Date.now() })); } catch { /* next call */ }
      if (g.verdict === 'ok') return { block: '', tell: '', context: [], log: [] };
      const t = require('./lib/i18n').forProject(ROOT);
      const block = t(g.verdict === 'warn' ? 'lg.warn' : 'lg.stop');
      verlauf.noteHook(ROOT, source, payload, { id: 'loop-guard', name: 'Loop-Guard' }, { block, tell: '' });
      return { block, tell: '', context: [], log: [] };
    });
    return out(run.respond(source, native, res, ROOT));
  }

  const id = argv[0];
  const sourceId = opt('source') || 'claude';
  const native = opt('on') || '';
  const hook = hooks.find(ROOT, id);
  const source = sources.find(ROOT, sourceId);
  if (!hook || !hook.on || !source || !source.on) return out({ code: 0 });

  if (source.kind === 'trinity') {
    const vars = (() => { try { return JSON.parse(opt('vars') || '{}'); } catch { return {}; } })();
    if (!run.matches(hook, vars)) return out({ code: 0 });
    const res = run.act(ROOT, hook, vars, { blocks: false, createTask, scriptPath });
    verlauf.noteHook(ROOT, source, {}, hook, res);
    // an asset hook that uploaded the file answers with its link ({"url": …} or the URL alone): the asset points there now;
    // a ticket hook answers {"ticket": …, "label": "#4411"}: the ticket's link goes into the asset's row, the file stays
    if (native === 'asset-placed' && vars.file) {
      const said = res.log.filter(Boolean).join('\n');
      let url = '', ticket = '', label = '';
      for (const l of said.split(/\r?\n/).reverse()) {
        const s = l.trim();
        try { const o = JSON.parse(s); if (o && typeof o.ticket === 'string' && !ticket) { ticket = o.ticket; label = typeof o.label === 'string' ? o.label : ''; } if (o && typeof o.url === 'string') { url = o.url; break; } } catch { /* not JSON */ }
        if (/^https?:\/\/\S+$/i.test(s)) { url = s; break; }
      }
      if (ticket && /^https?:\/\//i.test(ticket)) {
        try {
          const p = require('node:path'), abs = p.resolve(ROOT, vars.file);
          const f = require('./lib/asset-meta').upsert(ROOT, p.dirname(abs), { target: p.basename(abs), ticket, ticketName: label });
          require('./lib/flows').commitChangedFiles(ROOT, [f], 'trinity: ' + require('./lib/i18n').commitMsg(ROOT, 'asset.ticket', { name: p.basename(vars.file) }), false);
        } catch { /* the row stays as it was */ }
      }
      if (url) {
        try {
          const r = require('./lib/assets').uploaded(ROOT, vars.file, url);
          if (r.ok) require('./lib/flows').commitChangedFiles(ROOT, r.touched, 'trinity: ' + require('./lib/i18n').commitMsg(ROOT, 'asset.uploaded', { name: require('node:path').basename(vars.file) }), false);
        } catch { /* the file stays where it is */ }
      }
    }
    return out(run.respond(source, native, res));
  }

  const payload = readStdin();
  const { event, vars } = run.normalize(source, native || payload.hook_event_name || '', payload, ROOT);
  // VS Code and Cursor call for more tools than the hook is about
  if (event !== hook.when) return out({ code: 0 });
  if (!run.matches(hook, vars)) return out({ code: 0 });
  const ev = source.events.find(e => e.id === event) || {};
  const res = run.once([hook.id, event, JSON.stringify(vars)].join('|'), () => run.act(ROOT, hook, vars, { blocks: ev.blocks !== false, createTask, scriptPath }));
  if (!res.repeat) verlauf.noteHook(ROOT, source, payload, hook, res);
  out(run.respond(source, native, res, ROOT));
}

try { main(); }
catch (e) {
  process.stderr.write(`[trinity hook] ${e.message}\n`);
  process.exit(0);
}
