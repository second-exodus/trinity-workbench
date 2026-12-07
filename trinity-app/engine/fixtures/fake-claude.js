'use strict';

/**
 * A stand-in for Claude Code's stream-json interface (engine/lib/ai-claude.js), for the tests: no network, no login.
 *   initialize → control_response · a user message → system/init, the answer as text deltas, result
 *   the answer: "<model>:<n>:<question>" (n counts the questions of this process)
 *   a question with WRITE asks can_use_tool for Write first and says "allowed" or "declined"
 *   a question with SLOW waits until interrupted · NOLOGIN answers like a logged-out Claude Code
 *   --resume gone-… : that session is unknown, the process ends at once
 *   set_model changes the model; an unknown model ("bad") is refused
 */

const [, , ...args] = process.argv;
const val = k => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : ''; };
const resume = val('--resume');
if (resume.startsWith('gone-')) { process.stderr.write('No conversation found with session ID: ' + resume + '\n'); process.exit(1); }

let model = val('--model') || 'claude-sonnet-5-5';
const session = resume || 'sess-' + process.pid;
let n = 0, waiting = null, slow = null;
const out = m => process.stdout.write(JSON.stringify(m) + '\n');
const ok = (id, response = {}) => out({ type: 'control_response', response: { subtype: 'success', request_id: id, response } });

function answer(text) {
  out({ type: 'stream_event', event: { type: 'message_start' } });
  out({ type: 'stream_event', event: { type: 'content_block_delta', index: 0, delta: { type: 'thinking_delta', thinking: '…' } } });
  const half = Math.ceil(text.length / 2);
  for (const part of [text.slice(0, half), text.slice(half)]) out({ type: 'stream_event', event: { type: 'content_block_delta', index: 1, delta: { type: 'text_delta', text: part } } });
  out({ type: 'result', subtype: 'success', is_error: false, result: text, session_id: session });
}

let buf = '';
process.stdin.setEncoding('utf8');
process.stdin.on('data', d => {
  buf += d;
  let i;
  while ((i = buf.indexOf('\n')) >= 0) {
    const line = buf.slice(0, i).trim(); buf = buf.slice(i + 1);
    let m; try { m = JSON.parse(line); } catch { continue; }
    if (m.type === 'control_request') {
      const r = m.request || {};
      if (r.subtype === 'initialize') ok(m.request_id, { commands: [] });
      else if (r.subtype === 'set_model') {
        if (r.model === 'bad') out({ type: 'control_response', response: { subtype: 'error', request_id: m.request_id, error: 'unknown model' } });
        else { model = r.model; ok(m.request_id); }
      } else if (r.subtype === 'interrupt') {
        ok(m.request_id);
        if (slow) { slow = null; out({ type: 'result', subtype: 'error_during_execution', is_error: true, result: '', session_id: session }); }
      }
    } else if (m.type === 'control_response' && waiting) {
      const w = waiting; waiting = null;
      const yes = m.response && m.response.response && m.response.response.behavior === 'allow';
      out({ type: 'user', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'toolu_1', is_error: !yes, content: yes ? 'written' : 'declined' }] }, parent_tool_use_id: null });
      out({ type: 'stream_event', event: { type: 'message_start' } });
      answer(w + (yes ? ' allowed' : ' declined'));
    } else if (m.type === 'user') {
      n++;
      const c = m.message.content;
      const q = Array.isArray(c) ? c.filter(b => b.type === 'text').map(b => b.text).join('') : String(c);
      const pics = Array.isArray(c) ? c.filter(b => b.type === 'image').length : 0;
      out({ type: 'system', subtype: 'init', session_id: session, model, tools: ['Read', 'Write'] });
      if (q.includes('NOLOGIN')) { out({ type: 'result', subtype: 'success', is_error: true, result: 'Not logged in · Please run /login', session_id: session }); continue; }
      if (q.includes('SLOW')) { slow = q; out({ type: 'stream_event', event: { type: 'content_block_delta', index: 0, delta: { type: 'thinking_delta', thinking: '…' } } }); continue; }
      const text = `${model}:${n}:${q}${pics ? ':pics' + pics : ''}`;
      if (q.includes('WRITE')) {
        out({ type: 'stream_event', event: { type: 'message_start' } });
        out({ type: 'stream_event', event: { type: 'content_block_start', index: 0, content_block: { type: 'tool_use', id: 'toolu_1', name: 'Write', input: {} } } });
        out({ type: 'assistant', message: { content: [{ type: 'tool_use', id: 'toolu_1', name: 'Write', input: { file_path: 'neu.txt', content: 'hallo' } }] }, parent_tool_use_id: null });
        waiting = text;
        out({ type: 'control_request', request_id: 'perm-1', request: { subtype: 'can_use_tool', tool_name: 'Write', display_name: 'Write', input: { file_path: 'neu.txt', content: 'hallo' }, tool_use_id: 'toolu_1' } });
        continue;
      }
      answer(text);
    }
  }
});
process.stdin.on('end', () => process.exit(0));
