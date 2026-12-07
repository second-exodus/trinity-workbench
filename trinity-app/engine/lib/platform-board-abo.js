'use strict';

/**
 * platform-board-abo — the board as a subscription (A8, contract 1.30; design entwicklung/design/ein-projekt-ein-raum.html).
 *
 * The tasks stay in the repo. What a person, an agent or the MCP changes there is seen here by comparing the board with
 * how it was last time, so it does not matter who changed it. Each change goes to the server as one event; the server
 * numbers them and passes them on to everyone who sees the project. Who is not on the same Git state yet keeps those
 * changes as a layer over the local board until Git has caught up.
 *
 *   load(root, url, pid)            what this workbench remembers (.cache/board-abo.json, never committed)
 *   push(root, pid, st, snap)       this workbench's changes as events; what cannot be sent now stays for the next time
 *   catchUp(root, pid, st, snap, b) everything after the last known number; the layer follows, drops what Git has now
 *   mayReport(root, b, head)        only the newest Git state on the main branch reports the whole board
 *   withLayer(snap, st)             the board with the layer on it: a report must not undo what others have not pushed
 *   layerOf(root)                   the layer and the hints, for the board on the page and for trinity_list
 *   hideHint(root, n)               „Ausblenden“ on a hint, only in this workbench
 *
 * A pull, checkout or merge changes the tasks too, but nobody made those changes here: they are recorded without events.
 */

const fs = require('node:fs');
const mkdirp = dir => fs.mkdirSync(dir, { recursive: true });
const path = require('node:path');
const crypto = require('node:crypto');
const { execFileSync } = require('node:child_process');
const { isDeepStrictEqual: same } = require('node:util');
const platform = require('./platform');

const MAX = 200;                              // more at once is no change by hand: the whole board says it
const STALE = 3 * 24 * 60 * 60 * 1000;        // a reported commit nobody can reach (rebased away) blocks reports only so long
const LAYER_DAYS = 30 * 24 * 60 * 60 * 1000;
const HINT_MS = 24 * 60 * 60 * 1000;
const PAGES = 20;

const file = root => path.join(root, '.cache', 'board-abo.json');
const git = (root, args) => execFileSync('git', args, { cwd: root, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true }).toString().trim();
const tryGit = (root, args) => { try { return git(root, args); } catch { return ''; } };
const cards = snap => Object.fromEntries(snap.tasks.map(t => [t.key, t]));

function read(root) { try { return JSON.parse(fs.readFileSync(file(root), 'utf8')); } catch { return null; } }

function load(root, url, pid) {
  const where = url + '|' + pid;
  const had = read(root);
  if (had && had.where === where) return { ...had, written: JSON.stringify(had) };
  return { where, origin: (had && had.origin) || crypto.randomBytes(8).toString('hex'), head: '', tasks: null, last: null, layer: {}, hints: [] };
}

function save(root, st) {
  const { written, ...keep } = st;
  const text = JSON.stringify(keep);
  if (text === written) return;
  mkdirp(path.dirname(file(root)));
  fs.writeFileSync(file(root), text, 'utf8');
  st.written = text;
}

/** The project stopped showing on the platform: start anew when it shows again, without sending all that happened since. */
function forget(root) { fs.rmSync(file(root), { force: true }); }

const headOf = root => tryGit(root, ['rev-parse', 'HEAD']);

/** Did the tasks change because Git brought them here (pull, checkout, merge …) and not because someone worked? */
function gitMoved(root, from, to) {
  if (from === to) return false;
  if (!from || !to) return true;
  const lines = tryGit(root, ['reflog', 'show', 'HEAD', '--format=%H%x09%gs', '-n', '100']).split(/\r?\n/);
  for (const l of lines) {
    const [sha, what = ''] = l.split('\t');
    if (sha === from) return false;
    if (!/^commit( \((initial|amend)\))?:/.test(what)) return true;
  }
  return true;
}

function diff(before, now) {
  const out = [];
  for (const [key, card] of Object.entries(now)) {
    const was = before[key];
    if (!was) out.push({ type: 'added', key, card });
    else if (was.flow !== card.flow || was.step !== card.step) out.push({ type: 'moved', key, card, from: { flow: was.flow, step: was.step } });
    else if (!same(was, card)) out.push({ type: 'changed', key, card });
  }
  for (const key of Object.keys(before)) if (!now[key]) out.push({ type: 'removed', key });
  return out;
}

async function push(root, pid, st, snap) {
  const now = cards(snap), head = headOf(root);
  const record = () => { st.tasks = now; st.head = head; };
  if (!st.tasks || gitMoved(root, st.head, head)) { record(); return { sent: 0 }; }
  const events = diff(st.tasks, now);
  if (!events.length) { record(); return { sent: 0 }; }
  if (events.length > MAX) { record(); return { sent: 0, tooMany: true }; }
  const r = await platform.callAs(root, 'POST', `/projects/${pid}/board/events`, { origin: st.origin, events });
  // unreachable or a server problem: it stays different from what we remember, so it goes out next time
  if (r.status === 0 || r.status === 401 || r.status >= 500) return { sent: 0, waiting: events.length };
  record();                             // refused for good (no right, older server): no use sending it again
  if (r.status === 200) for (const e of events) delete st.layer[e.key];
  return { sent: r.status === 200 ? events.length : 0 };
}

function take(st, e) {
  if (e.origin === st.origin) delete st.layer[e.key];
  else st.layer[e.key] = { type: e.type, key: e.key, ...(e.card ? { card: e.card } : {}), ...(e.from ? { from: e.from } : {}), by: e.by, at: e.at, n: e.n };
  if (e.over) st.hints.push({ n: e.n, key: e.key, ...(e.card ? { title: e.card.title, flow: e.card.flow, step: e.card.step } : {}), by: e.by, over: e.over, at: e.at, mine: e.origin === st.origin });
}

/** A change of the layer is finished when this copy shows the same: Git has caught up. */
function settled(entry, local) {
  if (entry.type === 'removed') return !local;
  if (!local) return false;
  if (entry.type === 'added') return true;
  if (entry.type === 'moved') return local.flow === entry.card.flow && local.step === entry.card.step;
  return same(local, entry.card);
}

function tidy(st, snap, now = Date.now()) {
  const here = cards(snap);
  for (const [key, entry] of Object.entries(st.layer)) if (settled(entry, here[key]) || now - Date.parse(entry.at) > LAYER_DAYS) delete st.layer[key];
  st.hints = st.hints.filter(h => now - Date.parse(h.at) < HINT_MS).slice(-20);
}

async function catchUp(root, pid, st, snap, board) {
  // the first time: from now on; what happened before is in the board
  if (!Number.isInteger(st.last)) st.last = Number.isInteger(board.last) ? board.last : 0;
  else {
    for (let page = 0; page < PAGES; page++) {
      const r = await platform.callAs(root, 'GET', `/projects/${pid}/board/events?after=${st.last}`);
      if (r.status !== 200 || !r.body) break;
      if (r.body.gap) { st.last = r.body.last; break; }
      for (const e of r.body.events) { take(st, e); st.last = e.n; }
      if (!r.body.more) break;
    }
  }
  tidy(st, snap);
}

function mainBranch(root) {
  const named = tryGit(root, ['symbolic-ref', '--short', 'refs/remotes/origin/HEAD']).replace(/^origin\//, '');
  if (named) return named;
  return ['main', 'master'].find(b => tryGit(root, ['rev-parse', '--verify', '-q', 'refs/remotes/origin/' + b])) || '';
}

function mayReport(root, board, head, now = Date.now()) {
  const main = mainBranch(root);
  if (main && tryGit(root, ['rev-parse', '--abbrev-ref', 'HEAD']) !== main) return false;
  if (!board.head || !head || board.head === head) return true;
  try { git(root, ['merge-base', '--is-ancestor', board.head, head]); return true; } catch { /* behind, apart, or a commit unknown here */ }
  return !board.at || now - Date.parse(board.at) > STALE;
}

function withLayer(snap, st) {
  const here = cards(snap);
  for (const [key, entry] of Object.entries(st.layer)) {
    if (entry.type === 'removed') delete here[key];
    else here[key] = entry.card;
  }
  return { ...snap, tasks: Object.values(here) };
}

// hints put away by the person: a file of its own, so a sync that is running cannot write them back
const hidden = root => path.join(root, '.cache', 'board-abo-hidden.json');
function hiddenOf(root) { try { return JSON.parse(fs.readFileSync(hidden(root), 'utf8')); } catch { return []; } }

function layerOf(root) {
  const st = read(root);
  if (!st) return { layer: [], hints: [] };
  const now = Date.now(), away = new Set(hiddenOf(root));
  return { layer: Object.values(st.layer || {}), hints: (st.hints || []).filter(h => now - Date.parse(h.at) < HINT_MS && !away.has(h.n)) };
}

/** „Ausblenden“ on a hint: only here, the others keep theirs. */
function hideHint(root, n) {
  if (!Number.isInteger(n)) return false;
  const st = read(root);
  const known = new Set(((st && st.hints) || []).map(h => h.n));
  const keep = hiddenOf(root).filter(x => known.has(x));
  if (!keep.includes(n)) keep.push(n);
  mkdirp(path.dirname(hidden(root)));
  fs.writeFileSync(hidden(root), JSON.stringify(keep), 'utf8');
  return true;
}

module.exports = { load, save, forget, push, catchUp, mayReport, withLayer, layerOf, hideHint, headOf, diff, gitMoved, settled };
