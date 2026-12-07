'use strict';

const fs = require('node:fs');
const path = require('node:path');

/**
 * The playbook of an agent role (task T-AL6J, S5; idea: ACE, Agentic Context Engineering, from OpenJarvis' research —
 * only the idea): short strategies the runs of this role learned, each with how often it helped or harmed. A line
 * counts only after the person said yes. One file per role (the agent in Brain), shared by every background agent
 * that plays it:
 *
 *   <defsDir>/playbooks/<agent>.md
 *     # Playbook: test-healer
 *     - [s-002] accepted helpful=6 harmful=0 since=2026-11-12 runs=2026-11-12-0700 :: Wenn nur die Reihenfolge …
 *     - [s-004] proposed helpful=0 harmful=0 since=2026-11-21 runs=2026-11-21-0042,2026-11-21-0700 :: Vor dem Ändern …
 *     - [s-005] rejected … :: …            (kept, so the same line is not proposed again; not shown, not given to runs)
 *
 * A run gets the accepted lines in its prompt and ends with playbook.md in its outbox:
 *     helped: s-002, s-005
 *     harmed: s-003
 *     new: <one new strategy per line>
 * apply() counts and adds; the run keeps what it did in run.json → playbook.
 */

const A = require('./agent-runs');

const LINE = /^-\s+\[(s-\d{3,})\]\s+(accepted|proposed|rejected)\s+helpful=(\d+)\s+harmful=(\d+)\s+since=(\S*)\s+runs=(\S*)\s+::\s+(.*)$/;
const AGENT = /^[A-Za-z0-9][A-Za-z0-9._-]{0,79}$/;
const today = () => new Date().toISOString().slice(0, 10);
const norm = s => String(s || '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

const fileOf = (root, agent) => path.join(A.defsDir(root), 'playbooks', String(agent) + '.md');

function read(root, agent) {
  if (!AGENT.test(String(agent || ''))) return { agent, file: '', entries: [] };
  const f = fileOf(root, agent);
  let text = '';
  try { text = fs.readFileSync(f, 'utf8'); } catch { /* none yet */ }
  const entries = [];
  for (const l of text.replace(/\r\n/g, '\n').split('\n')) {
    const m = LINE.exec(l.trim());
    if (m) entries.push({ id: m[1], state: m[2], helpful: +m[3], harmful: +m[4], since: m[5], runs: m[6] ? m[6].split(',').filter(Boolean) : [], text: m[7].trim() });
  }
  return { agent, file: path.relative(root, f).split(path.sep).join('/'), entries };
}

function write(root, agent, entries) {
  const f = fileOf(root, agent);
  fs.mkdirSync(path.dirname(f), { recursive: true });
  const lines = ['# Playbook: ' + agent, '',
    'What runs of this role learned. A line counts once a person said yes (accepted); helpful/harmful count the runs that said so.', ''];
  for (const e of entries) lines.push(`- [${e.id}] ${e.state} helpful=${e.helpful} harmful=${e.harmful} since=${e.since} runs=${e.runs.slice(-10).join(',')} :: ${e.text.replace(/\s+/g, ' ').trim()}`);
  fs.writeFileSync(f, lines.join('\n') + '\n');
}

const nextId = entries => 's-' + String(entries.reduce((n, e) => Math.max(n, Number(e.id.slice(2)) || 0), 0) + 1).padStart(3, '0');
/** Harms more often than it helps, at least twice: the page offers to take it out. */
const weak = e => e.state === 'accepted' && e.harmful >= 2 && e.harmful > e.helpful;

/** What a run's playbook.md says: helped, harmed (ids), new (texts). Anything else is ignored. */
function parseRunNote(text) {
  const out = { helped: [], harmed: [], new: [] };
  for (const raw of String(text || '').replace(/\r\n/g, '\n').split('\n')) {
    const l = raw.trim().replace(/^[-*]\s+/, '');
    const m = /^(helped|harmed|new)\s*:\s*(.*)$/i.exec(l);
    if (!m) continue;
    const k = m[1].toLowerCase();
    if (k === 'new') { const t = m[2].trim(); if (t.length >= 8) out.new.push(t.slice(0, 400)); }
    else out[k].push(...(m[2].match(/s-\d{3,}/g) || []));
  }
  out.helped = [...new Set(out.helped)]; out.harmed = [...new Set(out.harmed)].filter(id => !out.helped.includes(id)); out.new = [...new Set(out.new)].slice(0, 5);
  return out;
}

/** A run is over: count what helped or harmed, add its new lines as proposals (or one more run for a known one). */
function apply(root, agent, run, note) {
  const pb = read(root, agent);
  if (!pb.file) return { proposed: [], helped: [], harmed: [] };
  const { entries } = pb;
  const n = parseRunNote(note);
  const done = { proposed: [], helped: [], harmed: [] };
  for (const e of entries.filter(x => x.state === 'accepted')) {
    if (n.helped.includes(e.id)) { e.helpful++; done.helped.push(e.id); }
    if (n.harmed.includes(e.id)) { e.harmful++; done.harmed.push(e.id); }
  }
  for (const text of n.new) {
    const same = entries.find(e => norm(e.text) === norm(text));
    if (same) { if (same.state === 'proposed' && !same.runs.includes(run)) { same.runs.push(run); done.proposed.push(same.id); } continue; }
    const e = { id: nextId(entries), state: 'proposed', helpful: 0, harmful: 0, since: today(), runs: [run], text };
    entries.push(e); done.proposed.push(e.id);
  }
  if (done.proposed.length || done.helped.length || done.harmed.length) write(root, agent, entries);
  return done;
}

/** The person: yes (it counts from now on), no (kept as rejected, never proposed again), remove (gone). */
function answer(root, agent, id, how) {
  const pb = read(root, agent);
  const e = pb.entries.find(x => x.id === id);
  if (!e) return { ok: false, error: 'missing' };
  if (how === 'yes') { if (e.state !== 'proposed') return { ok: false, error: 'answered' }; e.state = 'accepted'; e.since = today(); }
  else if (how === 'no') { if (e.state !== 'proposed') return { ok: false, error: 'answered' }; e.state = 'rejected'; }
  else if (how === 'remove') pb.entries.splice(pb.entries.indexOf(e), 1);
  else return { ok: false, error: 'answer' };
  write(root, agent, pb.entries);
  return { ok: true };
}

/** For the page and the MCP: the lines a person sees (no rejected ones), weak ones marked. */
function view(root, agent) {
  const pb = read(root, agent);
  return { agent, file: pb.file, entries: pb.entries.filter(e => e.state !== 'rejected').map(e => ({ ...e, weak: weak(e) })) };
}

/** The accepted lines for a run's prompt: "[s-002] …", the most helpful first, at most 20. */
function forPrompt(root, agent) {
  return read(root, agent).entries.filter(e => e.state === 'accepted').sort((a, b) => (b.helpful - b.harmful) - (a.helpful - a.harmful)).slice(0, 20).map(e => `- [${e.id}] ${e.text}`);
}

module.exports = { read, write, apply, answer, view, forPrompt, parseRunNote, fileOf, weak, LINE };
