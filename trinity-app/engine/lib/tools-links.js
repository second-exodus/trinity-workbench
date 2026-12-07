'use strict';

const { execFileSync } = require('node:child_process');
const ptys = require('./tools-pty');
const board = require('./tools-board');

/**
 * Verbindungen auf dem Konsolen-Board (design entwicklung/design/konsolen-verbindungen.html):
 *   line  only for the eye: these two consoles belong together
 *   hand  Übergabe: when the source is done, the target gets its result typed in — the last answer, the changed files,
 *         both, or an own text with {antwort} / {dateien}; Enter only when the link says so (send: enter)
 * The links live with the board (engine/lib/tools-board.js → links). Unter-Agenten come by themselves: Claude's hooks
 * (engine/console-status-hook.js) report a Task/Agent tool starting and returning; they are kept here, in memory,
 * while the console runs, and a finished one is forgotten a minute later.
 */

const last = new Map();   // console → its last answer, from Claude's Stop hook (the transcript)
const kids = new Map();   // console → [{ key, name, what, st: work | done, at }]
const KEEP_DONE = 60 * 1000;

/** What a hook brought besides the status: the last answer, an Unter-Agent starting or returning. */
function note(id, b = {}, emit = () => 0) {
  if (typeof b.text === 'string' && b.text.trim()) last.set(id, b.text.slice(-20000));
  const k = b.kid;
  if (k && typeof k === 'object' && /^(start|work|done)$/.test(String(k.op))) {
    const list = (kids.get(id) || []).filter(x => x.st === 'work' || Date.now() - x.at < KEEP_DONE);
    const key = String(k.key || '').slice(0, 120), agent = String(k.agent || '').slice(0, 80);
    // one Unter-Agent: by its tool call (key) or, once it runs in the background, by its agent id
    let x = list.find(y => (key && y.key === key) || (agent && y.agent === agent));
    if (k.op === 'start') {
      if (!x) list.push(x = { key: key || agent, agent: '', name: String(k.name || 'Agent').slice(0, 60), what: String(k.what || '').slice(0, 160), st: 'work', at: Date.now() });
      if (agent) x.agent = agent;
    } else if (k.op === 'work') {
      // a tool call of an Unter-Agent this console did not see start (Trinity started later): it shows from now on
      if (!x && agent) list.push(x = { key: agent, agent, name: String(k.name || 'Agent').slice(0, 60), what: '', st: 'work', at: Date.now() });
      if (x) { x.st = 'work'; x.at = Date.now(); }
    } else {
      // done: the one named; without key or agent (an older Claude) the last one still working
      if (!x && !key && !agent) x = [...list].reverse().find(y => y.st === 'work');
      if (x) { x.st = 'done'; x.at = Date.now(); }
    }
    kids.set(id, list.slice(-12));
    emit('tool-kids', { id, kids: kidsOf(id) });
  }
}
const kidsOf = id => (kids.get(id) || []).filter(x => x.st === 'work' || Date.now() - x.at < KEEP_DONE);
const allKids = () => Object.fromEntries([...kids.keys()].map(id => [id, kidsOf(id)]).filter(([, l]) => l.length));
function forget(id) { last.delete(id); kids.delete(id); marked.delete(id); require('./tools-messages').forget(id); }

// what changed in the source's folder (its own Arbeitsstand or the project)
function filesOf(id) {
  const cwd = ptys.cwdOf(id);
  if (!cwd) return '';
  try {
    const st = execFileSync('git', ['status', '--short'], { cwd, stdio: ['ignore', 'pipe', 'ignore'], timeout: 5000 }).toString().trim();
    const diff = execFileSync('git', ['diff', '--stat'], { cwd, stdio: ['ignore', 'pipe', 'ignore'], timeout: 5000 }).toString().trim();
    return [st, diff].filter(Boolean).join('\n\n');
  } catch { return ''; }
}
// a console as the person knows it: its tool's name, a further one with its number (PowerShell 2)
function nameOf(root, id, t) {
  const x = require('./tools').read(root).tools.find(o => o.id === ptys.toolOf(id)), n = +String(id).split('~')[1] || 1;
  const name = x ? x.name : id;
  return n > 1 ? t('tl.nth', { name, n }) : name;
}
const answerOf = id => last.get(id) || (ptys.context(id, 40) || '');

/** The text an Übergabe types in, by what the link says (given: the text of a handoff, instead of the last answer). */
function payload(root, l, given) {
  const t = require('./i18n').forProject(root);
  const from = (board.card(root, l.a) || {}).title || nameOf(root, l.a, t);
  const answer = () => (given !== undefined ? given : answerOf(l.a)), files = () => filesOf(l.a) || t('tb.hand.nofiles');
  let body;
  if (l.what === 'files') body = files();
  else if (l.what === 'both') body = answer() + '\n\n' + files();
  else if (l.what === 'text') body = String(l.text || '{antwort}').replace(/\{antwort\}/g, () => answer()).replace(/\{dateien\}/g, () => files());
  else body = answer();
  return (t('tb.hand.from', { name: from }) + '\n' + String(body).trim()).slice(0, 8000);
}

// the handoff line an agent may end its answer with (entwicklung/design/konsolen-kommunikation.html): what follows is its handoff
const MARK = /^[ \t>*_`]*HANDOFF:[ \t]*(.*)$/m;
const marked = new Map();   // console → the last handoff line already passed on (one answer is not handed twice)

/** The handoff in an answer: the text after the HANDOFF: line (else the answer before it), or null when there is none. */
function markOf(text) {
  const s = String(text || ''), m = MARK.exec(s);
  if (!m) return null;
  const after = (m[1] + s.slice(m.index + m[0].length)).replace(/^[\s*_`]+/, '').trim(), before = s.slice(0, m.index).trim();
  return { key: m[0] + after.slice(0, 200), text: after || before };
}

/**
 * Pass one handoff along: every Übergabe from the console goes into its target's queue (lib/tools-messages.js: typed in,
 * as one input, when the target is not working); the consoles that lead it hear who handed off.
 *   given: the handoff's text (MCP handoff); undefined: each link takes what it says (the last answer, the files …)
 */
function pass(root, id, links, given, emit) {
  const M = require('./tools-messages'), t = require('./i18n').forProject(root), out = [];
  for (const l of links) {
    if (!ptys.running().includes(l.b)) { out.push({ id: l.id, ok: false, error: 'gone' }); emit('tool-hand', { a: l.a, b: l.b, ok: false }); continue; }
    const grp = M.groupOf(root, l.b) || M.groupOf(root, l.a);
    const r = M.enqueue(root, { grp, kind: 'hand', from: l.a, to: l.b, text: payload(root, l, given), enter: l.send === 'enter', link: l.id });
    out.push({ id: l.id, ok: r.ok, to: l.b, waiting: M.waiting(l.b) });
    emit('tool-hand', { a: l.a, b: l.b, ok: r.ok, at: Date.now(), waiting: M.waiting(l.b) });
  }
  // the leaders of this console (their card leads it) hear of it
  const grp = M.groupOf(root, id);
  if (grp && out.some(o => o.ok)) for (const m of M.members(root, grp).filter(x => x.leads.includes(id))) {
    M.enqueue(root, { grp, kind: 'note', from: '', to: m.id, text: t('tb.hand.note', { name: M.nameOf(root, id), to: out.filter(o => o.ok).map(o => M.nameOf(root, o.to)).join(', ') }) });
  }
  return out;
}

/**
 * A console is done (its hook or its quiet output). Links with when: each pass its result on every time, as before;
 * links with when: handoff (the default of a workflow) only when the answer carries a HANDOFF: line not passed yet.
 */
function handover(root, id, emit = () => 0) {
  const hands = board.read(root).links.filter(x => x.kind === 'hand' && x.a === id);
  const out = pass(root, id, hands.filter(l => l.when !== 'handoff'), undefined, emit);
  const onHandoff = hands.filter(l => l.when === 'handoff');
  if (onHandoff.length) {
    const m = markOf(answerOf(id));
    if (m && marked.get(id) !== m.key) { marked.set(id, m.key); out.push(...pass(root, id, onHandoff, m.text, emit)); }
  }
  return out;
}

/** An agent hands off through Trinity (MCP handoff): its handoff links pass the text on now. */
function handoff(root, id, text, emit = () => 0) {
  const body = String(text || '').trim();
  if (!body) return { ok: false, error: 'empty' };
  const hands = board.read(root).links.filter(x => x.kind === 'hand' && x.a === id && x.when === 'handoff');
  if (!hands.length) return { ok: false, error: 'nolink' };
  const out = pass(root, id, hands, body, emit);
  return { ok: out.some(o => o.ok), to: out.filter(o => o.ok).map(o => require('./tools-messages').nameOf(root, o.to)), waiting: out.filter(o => o.waiting > 1).length };
}

module.exports = { note, kidsOf, allKids, forget, handover, handoff, payload, filesOf, answerOf, markOf };
