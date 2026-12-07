#!/usr/bin/env node
'use strict';

/**
 * Claude's PermissionRequest hook in the Werkraum (shared session, step 2; docs/werkraum.md): while Claude's own
 * question stands in the console, the same question goes to the team. The first answer counts, here or there.
 *   no Werkraum, rule off, console not signed in   nothing said, only the question in the console
 *   another person answers                         allow or deny for exactly this one action, nothing is remembered
 * Asks the workbench that started this console (TRINITY_WERKRAUM_URL, TRINITY_KEY, TRINITY_CONSOLE, set by
 * engine/lib/tools-pty.js). Never in the way: on any failure it ends with 0 and Claude's own question stays.
 */

const path = require('node:path');

const url = String(process.env.TRINITY_WERKRAUM_URL || '').replace(/\/claim$/, '/approval');
const key = process.env.TRINITY_KEY, consoleId = process.env.TRINITY_CONSOLE;
const quiet = () => process.exit(0);
if (!url || !key || !consoleId) quiet();
const WAIT = 29.5 * 60000, MAX_WHAT = 4000;
// these are questions to the person at the console, not permission for an action
const NOT_OURS = ['AskUserQuestion', 'ExitPlanMode'];
setTimeout(quiet, WAIT);

let input = '';
process.stdin.on('data', d => { input += d; if (input.length > 2000000) input = input.slice(-2000000); });
process.stdin.on('end', go);
process.stdin.on('error', quiet);

function what(e) {
  const ti = e.tool_input || {};
  const file = ti.file_path || ti.notebook_path;
  if (file) return path.relative(String(e.cwd || process.cwd()), path.resolve(String(e.cwd || process.cwd()), String(file))).replace(/\\/g, '/');
  if (typeof ti.command === 'string') return ti.command;
  if (typeof ti.url === 'string') return ti.url;
  return JSON.stringify(ti);
}

function go() {
  let e; try { e = JSON.parse(input || '{}'); } catch { return quiet(); }
  const tool = String(e.tool_name || '');
  if (!tool || NOT_OURS.includes(tool)) return quiet();
  const text = what(e);
  // an action that cannot be shown whole is not put to the team: nobody decides on half of it
  if (!text || text.length > MAX_WHAT) return quiet();
  ask(tool, text);
}

function ask(tool, text) {
  let u; try { u = new URL(url); } catch { return quiet(); }
  const body = JSON.stringify({ tool, what: text });
  const headers = { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body), 'x-trinity-key': key, 'x-trinity-console': consoleId };
  const req = require('node:http').request({ hostname: u.hostname, port: u.port, path: u.pathname + u.search, method: 'POST', headers }, res => {
    let out = '';
    res.on('data', d => { out += d; });
    res.on('end', () => { let r; try { r = JSON.parse(out); } catch { return quiet(); } answer(r); });
  });
  req.on('error', quiet);
  req.end(body);
}

function answer(r) {
  const say = String((r && r.say) || '');
  let out = null;
  if (r && r.answer === 'allow') out = { systemMessage: say, hookSpecificOutput: { hookEventName: 'PermissionRequest', decision: { behavior: 'allow' } } };
  if (r && r.answer === 'deny') out = { systemMessage: say, hookSpecificOutput: { hookEventName: 'PermissionRequest', decision: { behavior: 'deny', message: say } } };
  if (!out) return quiet();
  process.stdout.write(JSON.stringify(out), quiet);
}
