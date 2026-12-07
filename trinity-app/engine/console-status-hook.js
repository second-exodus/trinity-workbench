#!/usr/bin/env node
'use strict';

/**
 * Claude's hook for a console Trinity started (Konsolen-Board): tells the workbench what the console does.
 *   node console-status-hook.js work|wait|done|keep      (keep: no status of its own — SubagentStop)
 * Claude passes the event as JSON on stdin; the environment holds which console it is (TRINITY_CONSOLE) and where
 * to report (TRINITY_STATUS_URL, TRINITY_KEY) — set by engine/lib/tools-pty.js only for its own consoles, so the
 * project's Claude settings stay as they are. Never fails Claude: every error ends quietly with 0.
 * Besides the status it brings (engine/lib/tools-links.js): with "done" the last answer (from the transcript, for an
 * Übergabe to the next console), and its Unter-Agenten: the Task / Agent tool starting one (Pre-/PostToolUse; in the
 * background it hands back an agentId), its own tool calls (agent_id) and its end (SubagentStop). A Stop while one still
 * runs (background_tasks) is no "done": Claude goes on when it hands back.
 */

const st = process.argv[2];
const id = process.env.TRINITY_CONSOLE, url = process.env.TRINITY_STATUS_URL, key = process.env.TRINITY_KEY;
const done = () => process.exit(0);
if (!id || !url || !key || !['work', 'wait', 'done', 'keep'].includes(st)) done();
setTimeout(done, 2500).unref();

let input = '';
process.stdin.on('data', d => { input += d; if (input.length > 200000) input = input.slice(-200000); });
process.stdin.on('end', send);
process.stdin.on('error', send);
setTimeout(send, 600).unref();   // no stdin: report anyway

let sent = false;
function send() {
  if (sent) return; sent = true;
  // Claude's reminder after a minute without input is no question: the console stays "fertig"
  if (st === 'wait') {
    try { const e = JSON.parse(input || '{}'); if (e.notification_type === 'idle_prompt' || /waiting for your input/i.test(String(e.message || ''))) return done(); } catch { /* report */ }
  }
  let e = {}; try { e = JSON.parse(input || '{}'); } catch { /* status only */ }
  const msg = { id, st };
  // the conversation of this console (not of an Unter-Agent): after a limit Trinity resumes exactly this one
  if (e.session_id && !e.agent_id) msg.session = String(e.session_id).slice(0, 100);
  const ev = String(e.hook_event_name || ''), bt = Array.isArray(e.background_tasks) ? e.background_tasks : [];
  // Claude stops its turn while an Unter-Agent still runs in the background (it waits for it): not done yet, no Übergabe
  if (st === 'done' && bt.some(x => x && x.status === 'running')) msg.st = 'work';
  if (msg.st === 'done') { const text = lastAnswer(e); if (text) msg.text = text; }
  if (/^(Task|Agent)$/.test(String(e.tool_name || '')) && /^(Pre|Post)ToolUse$/.test(ev)) {
    const ti = e.tool_input || {}, r = e.tool_response && typeof e.tool_response === 'object' ? e.tool_response : {};
    const base = { key: String(e.tool_use_id || ti.description || ''), name: String(ti.subagent_type || 'Agent'), what: String(ti.description || '') };
    // started in the background (Claude Code 2.1: isAsync / async_launched + agentId): it runs on, its own hooks say when it ends
    if (ev === 'PreToolUse') msg.kid = { op: 'start', ...base };
    else if (r.isAsync || r.status === 'async_launched') msg.kid = { op: 'start', ...base, agent: String(r.agentId || '') };
    else msg.kid = { op: 'done', ...base };
  } else if (e.agent_id && ev === 'SubagentStop') msg.kid = { op: 'done', agent: String(e.agent_id), name: String(e.agent_type || '') };
  else if (e.agent_id && /ToolUse$/.test(ev)) msg.kid = { op: 'work', agent: String(e.agent_id), name: String(e.agent_type || '') };
  try {
    const u = new URL(url), body = JSON.stringify(msg);
    const req = require('node:http').request({ host: u.hostname, port: u.port, path: u.pathname, method: 'POST', timeout: 1500,
      headers: { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body), 'x-trinity-key': key, Host: u.host } },
    res => { res.resume(); res.on('end', done); });
    req.on('error', done); req.on('timeout', () => { req.destroy(); done(); });
    req.end(body);
  } catch { done(); }
}

// the last answer: given by Claude, else the last assistant message with text in the transcript (its tail is enough)
function lastAnswer(e) {
  if (typeof e.last_assistant_message === 'string' && e.last_assistant_message.trim()) return e.last_assistant_message.slice(-20000);
  const f = String(e.transcript_path || '');
  if (!f) return '';
  try {
    const fs = require('node:fs'), size = fs.statSync(f).size, fd = fs.openSync(f, 'r'), n = Math.min(size, 2000000), buf = Buffer.alloc(n);
    fs.readSync(fd, buf, 0, n, size - n); fs.closeSync(fd);
    const lines = buf.toString('utf8').split(/\r?\n/).reverse();
    for (const l of lines) {
      let x; try { x = JSON.parse(l); } catch { continue; }
      const m = x && x.type === 'assistant' && x.message;
      const parts = m && Array.isArray(m.content) ? m.content.filter(c => c && c.type === 'text' && c.text).map(c => c.text) : [];
      if (parts.length) return parts.join('\n\n').slice(-20000);
    }
  } catch { /* no transcript */ }
  return '';
}
