#!/usr/bin/env node
'use strict';

/**
 * agent-run.js — the agent runs from the command line (task T-AL6J; docs/agent-laeufe.md).
 *
 *   node trinity.js agent-run list                      the background agents and their state
 *   node trinity.js agent-run runs <agent>              its runs, newest first
 *   node trinity.js agent-run show <agent>/<run>        one run: status, report, artifacts
 *   node trinity.js agent-run start <agent>             start (in the workbench when it runs, else in a process of its own)
 *   node trinity.js agent-run run <agent> [--trigger t] run it here and wait until it ends
 *   node trinity.js agent-run stop <agent>/<run>
 *   node trinity.js agent-run missed | catchup [agent] | skip [agent]
 *
 * --json prints the answers as JSON.
 */

const { findProjectRoot } = require('./lib/project-root.js');
const A = require('./lib/agent-runs');
const S = require('./lib/agent-run-start');
const act = require('./lib/agent-run-actions');

const ROOT = findProjectRoot(process.cwd());
const [, , ...args] = process.argv;
const json = args.includes('--json');
const opt = name => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : ''; };
const [cmd, arg] = args.filter((a, i) => !a.startsWith('--') && !(i > 0 && args[i - 1] === '--trigger'));
const print = (o, text) => { if (json || !text) console.log(JSON.stringify(o, null, 2)); else console.log(text); };

async function main() {
  if (cmd === 'list' || !cmd) {
    const o = act.overview(ROOT);
    return print(o, o.defs.map(d => `${d.id.padEnd(24)} ${d.ai.padEnd(7)} ${d.trigger.padEnd(9)} ${d.status.padEnd(8)} ${d.last ? d.last.run + ' ' + d.last.status : '—'}`).join('\n') || '(keine)');
  }
  if (cmd === 'runs') return print(A.runsOf(ROOT, arg), A.runsOf(ROOT, arg).map(r => `${r.run}  ${String(r.status).padEnd(8)} ${r.usd != null ? r.usd + ' $' : ''}  ${r.title || r.line || ''}`).join('\n'));
  if (cmd === 'show') {
    const [id, run] = String(arg || '').split('/');
    const r = A.runOne(ROOT, id, run);
    if (!r) { console.error('unknown run'); process.exitCode = 1; return; }
    return print(r, `${r.status} · ${r.trigger} · ${r.branch}\n\n${r.report || '(kein Bericht)'}\n\nArtifacts:\n${r.artifacts.map(a => '  ' + a.name).join('\n')}`);
  }
  if (cmd === 'start') return print(await act.run(ROOT, 'agent-start', arg));
  if (cmd === 'stop') return print(await act.run(ROOT, 'agent-stop', arg));
  if (cmd === 'missed') return print(A.missed(ROOT));
  if (cmd === 'catchup' || cmd === 'skip') return print(await act.run(ROOT, 'agent-' + cmd, arg || ''));
  if (cmd === 'run') {
    let started = '';
    const def = A.read(ROOT, arg);
    const env = def ? await require('./lib/secrets').values(ROOT, def.keys).catch(() => ({})) : {};
    const done = new Promise(resolve => {
      const r = S.start(ROOT, arg, { trigger: opt('--trigger') || 'manual', by: 'cli', env, onChange: (id, run) => { if (started && !S.isRunning(id, run)) resolve(run); } });
      if (!r.ok) { print(r); process.exitCode = 1; resolve(''); return; }
      started = r.run;
    });
    const run = await done;
    if (run) print(A.summary(ROOT, arg, run));
    return;
  }
  console.error('usage: node trinity.js agent-run list | runs <agent> | show <agent>/<run> | start <agent> | run <agent> | stop <agent>/<run> | missed | catchup [agent] | skip [agent]');
  process.exitCode = 2;
}

main().catch(e => { console.error(e && e.stack || e); process.exitCode = 1; });
