#!/usr/bin/env node
'use strict';
// A stand-in for an ACP agent (engine/test/ai-acp.test.js): sessions remember what was said, answers stream in
// two chunks, a "please ask" prompt sends a permission request first, a session id given to session/load resumes.
const sessions = new Map();
let buf = '', n = 0, waitingPermission = null;
const send = m => process.stdout.write(JSON.stringify({ jsonrpc: '2.0', ...m }) + '\n');
process.stdin.setEncoding('utf8');
process.stdin.on('data', d => {
  buf += d;
  let i;
  while ((i = buf.indexOf('\n')) >= 0) {
    const line = buf.slice(0, i); buf = buf.slice(i + 1);
    let m; try { m = JSON.parse(line); } catch { continue; }
    if (m.id !== undefined && !m.method && waitingPermission) { const w = waitingPermission; waitingPermission = null; w(m.result); continue; }
    const p = m.params || {};
    if (m.method === 'initialize') send({ id: m.id, result: { protocolVersion: 1 } });
    else if (m.method === 'session/new') { const id = 'sess-' + (++n) + '-' + process.pid; sessions.set(id, { said: [], model: 'base' }); send({ id: m.id, result: { sessionId: id, models: { currentModelId: 'base' } } }); }
    else if (m.method === 'session/load') {
      // a session from an earlier process: only ids that look like ours resume (with what was said kept in the id)
      if (/^sess-/.test(p.sessionId)) { sessions.set(p.sessionId, { said: ['(earlier)'], model: 'base' }); send({ id: m.id, result: { models: { currentModelId: 'base' } } }); }
      else send({ id: m.id, error: { code: -32000, message: 'unknown session' } });
    }
    else if (m.method === 'session/set_model') { sessions.get(p.sessionId).model = p.modelId; send({ id: m.id, result: {} }); }
    else if (m.method === 'session/prompt') {
      const s = sessions.get(p.sessionId), text = p.prompt[0].text;
      s.said.push(text);
      const answer = () => {
        const reply = `${s.model}:${s.said.length}:${text.slice(-12)}`;
        send({ method: 'session/update', params: { sessionId: p.sessionId, update: { sessionUpdate: 'agent_thought_chunk', content: { type: 'text', text: 'hm' } } } });
        send({ method: 'session/update', params: { sessionId: p.sessionId, update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: reply.slice(0, 4) } } } });
        send({ method: 'session/update', params: { sessionId: p.sessionId, update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: reply.slice(4) } } } });
        send({ id: m.id, result: { stopReason: 'end_turn' } });
      };
      if (/please ask/.test(text)) {
        // the tool call is announced, asked for, and (allowed) done — like Copilot does
        const upd = u => send({ method: 'session/update', params: { sessionId: p.sessionId, update: u } });
        upd({ sessionUpdate: 'tool_call', toolCallId: 'tc1', title: 'note.md schreiben', kind: 'edit', status: 'pending' });
        waitingPermission = r => {
          if (r.outcome && /yes|always/.test(r.outcome.optionId || '')) { upd({ sessionUpdate: 'tool_call_update', toolCallId: 'tc1', status: 'in_progress' }); upd({ sessionUpdate: 'tool_call_update', toolCallId: 'tc1', status: 'completed' }); }
          upd({ sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'perm:' + JSON.stringify(r.outcome) } });
          send({ id: m.id, result: { stopReason: 'end_turn' } });
        };
        send({ id: 9000, method: 'session/request_permission', params: { sessionId: p.sessionId, toolCall: { toolCallId: 'tc1', title: 'note.md schreiben', kind: 'edit', locations: [{ path: require('node:path').join(process.cwd(), 'note.md') }], rawInput: { path: 'note.md', content: 'Hallo' } }, options: [{ optionId: 'yes', kind: 'allow_once', name: 'Allow' }, { optionId: 'always', kind: 'allow_always', name: 'Always' }, { optionId: 'no', kind: 'reject_once', name: 'Reject' }] } });
      } else answer();
    }
  }
});
