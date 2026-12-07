#!/usr/bin/env node
'use strict';

const runFiles = require('./lib/agent-run-files');

/**
 * Claude's hooks during an agent run (task T-AL6J, lib/agent-run-start.js passes them with --settings):
 *
 *   pre    PreToolUse: Loop-Guard first (warn once, then stop the run), then what the agent may (lib/agent-run-policy.js):
 *          allow, deny with a reason, or ask the person — a question in the run's folder (approvals/<n>.json) that the
 *          workbench shows; the hook waits for the answer (yes, no, always) until the run's time is up.
 *   post   PostToolUse: messages the person wrote to the running agent (messages.jsonl) go in as added context.
 *
 * Only inside an agent run (TRINITY_AGENT_RUN = the run's folder); anywhere else it says nothing and ends with 0.
 * Every step it takes goes into the run's own lines (steps.jsonl), in the format Live reads.
 */

const fs = require('node:fs');
const path = require('node:path');
const policy = require('./lib/agent-run-policy');

const dir = process.env.TRINITY_AGENT_RUN || '';
const what = process.argv[2] || '';
const quiet = () => process.exit(0);
if (!dir || !fs.existsSync(path.join(dir, 'def.json'))) quiet();

const readJson = (f, d = null) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return d; } };
const step = line => { try { fs.appendFileSync(path.join(dir, runFiles.names.steps), JSON.stringify({ t: new Date().toISOString(), src: 'trinity', ev: 'trinity-hook', ...line }) + '\n'); } catch { /* never in the way */ } };
const say = obj => { process.stdout.write(JSON.stringify(obj)); process.exit(0); };
const pre = (decision, reason) => say({ hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: decision, permissionDecisionReason: reason } });

let input = '';
process.stdin.on('data', d => { input += d; if (input.length > 4000000) input = input.slice(-4000000); });
process.stdin.on('end', () => { try { (what === 'post' ? post : what === 'pre' ? onPre : quiet)(); } catch { quiet(); } });
process.stdin.on('error', quiet);

function texts() {
  // the run's language: the words the hook says back to the AI, in the project's work language
  try { const root = readJson(path.join(dir, 'def.json'), {}).root; if (root) return require('./lib/i18n').forProject(root); } catch { /* below */ }
  return k => ({ 'arl.hook.loop.warn': 'Loop-Guard: you made the same call several times in a row. Try another way; if it happens again, the run stops.', 'arl.hook.loop.stop': 'Loop-Guard: the run stops, it went in circles.', 'arl.hook.push': 'No push: Trinity takes your commits over; the person pushes.', 'arl.hook.outside': 'Only inside your own folder (the worktree).', 'arl.hook.off': 'Not allowed for this agent.', 'arl.hook.no': 'The person said no.', 'arl.hook.gone': 'No answer in time.', 'arl.hook.msg': 'Message from {by}: {text}' }[k] || k);
}

async function onPre() {
  const e = JSON.parse(input || '{}');
  const def = readJson(path.join(dir, 'def.json'), {});
  const call = { tool: String(e.tool_name || ''), input: e.tool_input || {} };
  const t = texts();
  const cwd = def.cwd || e.cwd || process.cwd();

  if (def.loopGuard !== false) {
    const gf = path.join(dir, 'guard.json');
    const g = policy.guard(readJson(gf, {}), call);
    try { fs.writeFileSync(gf, JSON.stringify(g.state)); } catch { /* next call */ }
    if (g.verdict === 'warn') {
      const c = readJson(path.join(dir, 'control.json'), {}) || {}; c.warned = true;
      try { fs.writeFileSync(path.join(dir, 'control.json'), JSON.stringify(c)); } catch { /* still warns */ }
      step({ hook: 'loop-guard', name: 'Loop-Guard', result: 'tell', text: call.tool + ' · ' + policy.whatOf(call, cwd).slice(0, 200) });
      return pre('deny', t('arl.hook.loop.warn'));
    }
    if (g.verdict === 'stop') {
      const c = readJson(path.join(dir, 'control.json'), {}) || {}; c.stop = 'loop';
      try { fs.writeFileSync(path.join(dir, 'control.json'), JSON.stringify(c)); } catch { /* the time limit still ends it */ }
      step({ hook: 'loop-guard', name: 'Loop-Guard', result: 'block', text: call.tool + ' · ' + policy.whatOf(call, cwd).slice(0, 200) });
      return pre('deny', t('arl.hook.loop.stop'));
    }
  }

  const d = policy.decide(def, call, { cwd, extra: def.out ? [def.out] : [] });
  if (d.decision === 'allow') return pre('allow', '');
  if (d.decision === 'deny') {
    step({ hook: 'darf', name: 'Darf', result: 'block', text: call.tool + ' · ' + d.what.slice(0, 200) });
    return pre('deny', t(d.reason === 'push' ? 'arl.hook.push' : d.reason === 'outside' ? 'arl.hook.outside' : d.reason === 'skill' ? 'arl.hook.skill' : 'arl.hook.off'));
  }

  // ask the person: a question in the run's folder, the workbench shows it, the answer comes back the same way
  const id = Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
  const qf = path.join(require('./lib/agent-runs').approvalsDir(def.root || dir, dir), id + '.json');
  fs.mkdirSync(path.dirname(qf), { recursive: true });
  fs.writeFileSync(qf, JSON.stringify({ id, t: new Date().toISOString(), tool: call.tool, kind: d.kind, what: d.what.slice(0, 2000), state: 'open' }, null, 2));
  step({ hook: 'freigabe', name: 'Freigabe', result: 'tell', text: call.tool + ' · ' + d.what.slice(0, 200) });
  const lauf = readJson(runFiles.readPath(dir, runFiles.names.run), {});
  const until = Date.parse(lauf.start || new Date().toISOString()) + ((def.minutes || 30) * 60000);
  while (Date.now() < until) {
    await new Promise(r => setTimeout(r, 1000));
    const a = readJson(qf, {});
    if (a && a.state === 'yes') { step({ hook: 'freigabe', name: 'Freigabe', result: 'ok', text: (a.how === 'always' ? 'immer · ' : '') + call.tool + ' · ' + d.what.slice(0, 160) }); return pre('allow', ''); }
    if (a && (a.state === 'no' || a.state === 'gone')) { step({ hook: 'freigabe', name: 'Freigabe', result: 'block', text: call.tool + ' · ' + d.what.slice(0, 160) }); return pre('deny', t(a.state === 'no' ? 'arl.hook.no' : 'arl.hook.gone')); }
  }
  try { const a = readJson(qf, {}); a.state = 'gone'; fs.writeFileSync(qf, JSON.stringify(a, null, 2)); } catch { /* over anyway */ }
  return pre('deny', t('arl.hook.gone'));
}

function post() {
  const f = runFiles.readPath(dir, runFiles.names.messages);
  let list = [];
  try { list = fs.readFileSync(f, 'utf8').split('\n').filter(Boolean).map(l => JSON.parse(l)); } catch { return quiet(); }
  const fresh = list.filter(m => !m.delivered);
  if (!fresh.length) return quiet();
  const t = texts();
  for (const m of fresh) { m.delivered = true; m.deliveredAt = new Date().toISOString(); }
  try { fs.writeFileSync(f, list.map(m => JSON.stringify(m)).join('\n') + '\n'); } catch { return quiet(); }
  step({ hook: 'nachricht', name: 'Nachricht', result: 'ok', text: fresh.map(m => m.text).join(' · ').slice(0, 200) });
  say({ hookSpecificOutput: { hookEventName: 'PostToolUse', additionalContext: fresh.map(m => t('arl.hook.msg', { by: m.by || '—', text: m.text })).join('\n') } });
}
