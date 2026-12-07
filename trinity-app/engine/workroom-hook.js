#!/usr/bin/env node
'use strict';

/**
 * Claude's PreToolUse hook in the Werkraum (A11; design entwicklung/design/werkraum-v1.html): before Edit, Write,
 * MultiEdit, NotebookEdit the file is asked for as an area of this agent.
 *   free / own / agreed     nothing said, the tool runs as always (the normal permission prompt stays)
 *   Danger-Zone, hart       denied, with the reason for Claude (who works there, how to clarify)
 *   Danger-Zone, weich      runs, with a warning for Claude (additionalContext) and for the person (systemMessage)
 * Where it asks:
 *   in a workbench console  TRINITY_WERKRAUM_URL = the workbench's /api/tools/workroom/claim, with TRINITY_KEY and
 *                           TRINITY_CONSOLE (set by engine/lib/tools-pty.js for its own consoles)
 *   in a Server-Workspace   TRINITY_WERKRAUM_URL = the platform's …/werkraum/agents/<name>/claim, TRINITY_WERKRAUM_BEARER
 * The same file lies in the server repo (workspace/workroom-hook.js); change both.
 * Never in the way when something fails: no answer, no platform — it ends with 0 (the commit check is the net).
 */

const url = process.env.TRINITY_WERKRAUM_URL;
const bearer = process.env.TRINITY_WERKRAUM_BEARER, key = process.env.TRINITY_KEY, consoleId = process.env.TRINITY_CONSOLE;
const quiet = () => process.exit(0);
if (!url || (!bearer && !key)) quiet();
setTimeout(quiet, 8000).unref();

let input = '';
process.stdin.on('data', d => { input += d; if (input.length > 2000000) input = input.slice(-2000000); });
process.stdin.on('end', go);
process.stdin.on('error', quiet);

function repoRoot(dir) {
  const fs = require('node:fs'), path = require('node:path');
  let d = path.resolve(dir);
  for (let i = 0; i < 40; i++) {
    if (fs.existsSync(path.join(d, '.git'))) return d;
    const up = path.dirname(d);
    if (up === d) return '';
    d = up;
  }
  return '';
}

function go() {
  let e; try { e = JSON.parse(input || '{}'); } catch { return quiet(); }
  const ti = e.tool_input || {};
  const file = String(ti.file_path || ti.notebook_path || ti.path || '');
  if (!file) return quiet();
  const path = require('node:path');
  const cwd = String(e.cwd || process.cwd());
  const abs = path.isAbsolute(file) ? file : path.resolve(cwd, file);
  const root = repoRoot(path.dirname(abs)) || repoRoot(cwd);
  if (!root) return quiet();
  const rel = path.relative(root, abs).replace(/\\/g, '/');
  if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) return quiet();
  ask(rel);
}

function ask(area) {
  let u; try { u = new URL(url); } catch { return quiet(); }
  const body = JSON.stringify({ area });
  const headers = { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body) };
  if (bearer) headers.Authorization = 'Bearer ' + bearer; else { headers['x-trinity-key'] = key; if (consoleId) headers['x-trinity-console'] = consoleId; }
  const lib = u.protocol === 'https:' ? require('node:https') : require('node:http');
  const req = lib.request({ hostname: u.hostname, port: u.port, path: u.pathname + u.search, method: 'POST', timeout: 6000, headers }, res => {
    let text = '';
    res.on('data', d => { text += d; });
    res.on('end', () => { let r; try { r = JSON.parse(text); } catch { return quiet(); } answer(area, r); });
  });
  req.on('error', quiet);
  req.on('timeout', () => { req.destroy(); quiet(); });
  req.end(body);
}

function names(r) {
  return (r.with || []).map(a => (a.person && a.person.name ? a.person.name + ' · ' : '') + (a.name || a.id) + (a.task ? ' (' + a.task + ')' : '')).join(', ');
}

function answer(area, r) {
  if (!r || r.granted === undefined) return quiet();
  const zone = r.zone && r.zone.id ? r.zone.id : '';
  if (!r.granted) {
    const reason = r.say || `Workroom: danger zone in ${area}. ${names(r) || 'Another agent'} is working here. Do not write here until it is settled: `
      + `propose with trinity_workroom (klaeren${zone ? ', zone ' + zone : ''}) who does which part, or work somewhere else first.`;
    process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: reason } }));
    return process.exit(0);
  }
  if (r.warning) {
    const text = r.say || `Workroom (soft): ${area} also belongs to ${names(r) || 'another agent'}. You may write; settle with trinity_workroom (klaeren${zone ? ', zone ' + zone : ''}) who does what.`;
    process.stdout.write(JSON.stringify({ systemMessage: text, hookSpecificOutput: { hookEventName: 'PreToolUse', additionalContext: text } }));
    return process.exit(0);
  }
  quiet();
}
