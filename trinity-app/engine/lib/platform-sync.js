'use strict';

/**
 * platform-sync — the live match of the shared session (step 3, docs/werkraum.md): several Arbeitsstände on one branch
 * stay equal through the Trinity server. Nothing is pushed, the app commits nothing here.
 *
 * Every few seconds a console in a session does two things:
 *   pull   what the others changed. Untouched here → written. Changed here too → merged by lines (git merge-file);
 *          where the same lines differ the file stays as it is and the place is listed as „2 Versionen“.
 *   push   what changed here against the base branch, whole files, as text.
 * „over“ on a file names the version it was built on. Only a version built on what is here replaces it without a look:
 * two people sending at the same moment are never taken for one following the other.
 *
 * What never travels, in either direction: anything that could run code on the other person's machine or holds
 * secrets (NEVER). A file that is binary or too big stays out too.
 */

const fs = require('node:fs'), path = require('node:path'), os = require('node:os'), crypto = require('node:crypto');
const { execFileSync } = require('node:child_process');

const EVERY = 3000;
const MAX_FILE = 256 * 1024, MAX_BATCH = 700 * 1024;
const DELETED = 'deleted';
const HISTORY = 6;
const NEVER = /(^|\/)(\.git|\.github|\.claude|\.vscode|\.idea|node_modules)(\/|$)|(^|\/)\.env(\.|$)|\.(pem|key|p12|pfx)$|(^|\/)(\.mcp\.json|CLAUDE\.md|AGENTS\.md|REGISTRY\.md|\.gitignore|trinity\.config\.json)$/i;
const MINE = 'trinity-mine', BASE = 'trinity-base', THEIRS = 'trinity-theirs';

const lf = t => String(t).replace(/\r\n/g, '\n');
const hashOf = t => crypto.createHash('sha1').update(t).digest('hex');
const hashOr = t => (t === null ? DELETED : hashOf(t));

/** May this path travel? Relative, inside the folder, and not on the list above. */
function mayShare(p) {
  const s = String(p || '');
  if (!s || s.length > 400 || path.isAbsolute(s) || s.includes('\\') || s.split('/').includes('..')) return false;
  return !NEVER.test(s);
}

/** The file's text with LF; null when it is not there; undefined when it stays out (binary, too big, a link). */
function readLocal(dir, p) {
  let st; try { st = fs.lstatSync(path.join(dir, p)); } catch { return null; }
  if (!st.isFile() || st.size > MAX_FILE) return undefined;
  let b; try { b = fs.readFileSync(path.join(dir, p)); } catch { return undefined; }
  return b.includes(0) ? undefined : lf(b.toString('utf8'));
}

// never through a link out of the folder
function inside(dir, p) {
  const real = fs.realpathSync(dir);
  let d = path.dirname(path.resolve(dir, p));
  while (!fs.existsSync(d)) { const up = path.dirname(d); if (up === d) return false; d = up; }
  const r = path.relative(real, fs.realpathSync(d));
  if (r.startsWith('..') || path.isAbsolute(r)) return false;
  try { if (fs.lstatSync(path.resolve(dir, p)).isSymbolicLink()) return false; } catch { /* a new file */ }
  return true;
}

/** Write (or with null remove) a file the way this working copy keeps its line ends. */
function writeLocal(dir, p, text) {
  if (!mayShare(p) || !inside(dir, p)) return false;
  const f = path.resolve(dir, p);
  if (text === null) { try { fs.unlinkSync(f); } catch { /* gone already */ } return true; }
  let crlf = false;
  try { crlf = fs.readFileSync(f).includes('\r\n'); } catch { /* a new file */ }
  fs.mkdirSync(path.dirname(f), { recursive: true });
  const tmp = f + '.trinity-' + process.pid;
  fs.writeFileSync(tmp, crlf ? text.replace(/\n/g, '\r\n') : text);
  fs.renameSync(tmp, f);
  return true;
}

function parse(out) {
  const segs = [];
  let text = '', cur = null, side = '', line = 1;
  const flush = () => { if (text) segs.push({ text }); text = ''; };
  for (const l of out.split(/(?<=\n)/)) {
    const m = l.replace(/\n$/, '');
    if (m === '<<<<<<< ' + MINE) { flush(); cur = { mine: '', theirs: '', line }; side = 'mine'; continue; }
    if (cur && m === '=======') { side = 'theirs'; continue; }
    if (cur && m === '>>>>>>> ' + THEIRS) { segs.push(cur); cur = null; continue; }
    if (cur) { cur[side] += l; if (side === 'mine') line++; continue; }
    text += l; line++;
  }
  flush();
  return segs;
}
const joined = segs => segs.map(s => s.text).join('');

/** Merge by lines: { clean: true, text } or { clean: false, segments } (text parts and the places that differ). */
function threeWay(base, mine, theirs) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'trinity-merge-'));
  const f = n => path.join(dir, n);
  try {
    fs.writeFileSync(f('m'), mine); fs.writeFileSync(f('b'), base); fs.writeFileSync(f('t'), theirs);
    let out, code = 0;
    try { out = execFileSync('git', ['merge-file', '-p', '-L', MINE, '-L', BASE, '-L', THEIRS, f('m'), f('b'), f('t')], { encoding: 'utf8', windowsHide: true, maxBuffer: 1 << 26, stdio: ['ignore', 'pipe', 'ignore'] }); }
    catch (e) { code = e.status; out = String(e.stdout || ''); }
    if (code === 0) return { clean: true, text: out };
    if (code > 0 && code < 128) return { clean: false, segments: parse(out) };
    return { clean: false, segments: [{ mine, theirs, line: 1 }] };
  } finally { fs.rmSync(dir, { force: true, recursive: true }); }
}

// the common start of this working copy and the base branch: what „untouched“ means before anything was matched
function baseCommit(dir, base) {
  const run = a => execFileSync('git', a, { cwd: dir, encoding: 'utf8', windowsHide: true, timeout: 8000, stdio: ['ignore', 'pipe', 'ignore'] }).trim();
  for (const ref of ['origin/' + base, base]) { try { return run(['merge-base', 'HEAD', ref]); } catch { /* next */ } }
  return '';
}
function baseText(dir, commit, p) {
  if (!commit) return null;
  try { return lf(execFileSync('git', ['show', commit + ':' + p], { cwd: dir, encoding: 'utf8', windowsHide: true, timeout: 8000, maxBuffer: 1 << 26, stdio: ['ignore', 'pipe', 'ignore'] })); }
  catch { return null; }
}

/** One console in a session. o: { ask(method, path, body), url, dir(), base(), changed(dir, base) } */
function create(o) {
  // sent: the last version sent or settled · seen: the last version of the others taken in (what „over“ names)
  // agreed: the text last shared · history: recent versions by hash, the exact common start of a merge · force: send even if unchanged
  return { ...o, sent: new Map(), seen: new Map(), agreed: new Map(), history: new Map(), force: new Set(), versions: new Map(), since: 0, busy: false, timer: null };
}
function start(o) {
  const s = create(o);
  s.timer = setInterval(() => tick(s), EVERY);
  s.timer.unref();
  tick(s);
  return s;
}
function stop(s) { if (s) clearInterval(s.timer); }

function remember(s, p, h, text) {
  if (text === null) return;
  if (!s.history.has(p)) s.history.set(p, new Map());
  const m = s.history.get(p);
  m.delete(h); m.set(h, text);
  if (m.size > HISTORY) m.delete(m.keys().next().value);
}
function settle(s, p, text) { const h = hashOr(text); s.sent.set(p, h); s.seen.set(p, h); s.agreed.set(p, text); remember(s, p, h, text); s.versions.delete(p); }
// their version is taken into account here: what goes out next is built on it
function tookIn(s, p, theirs, th) { s.seen.set(p, th); s.agreed.set(p, theirs); remember(s, p, th, theirs); s.versions.delete(p); }

// merged cleanly: written here, and it goes out with the next push, as covering their version
function merged(s, dir, p, text, theirs) {
  writeLocal(dir, p, text);
  tookIn(s, p, theirs, hashOr(theirs));
}

function conflict(s, dir, p, v) {
  const r = threeWay(v.base, v.mineText, v.theirs);
  if (r.clean) return merged(s, dir, p, r.text, v.theirs);
  s.versions.set(p, { ...v, segments: r.segments, whole: false });
}
function whole(s, p, v) { s.versions.set(p, { ...v, whole: true, segments: [{ mine: v.mineText || '', theirs: v.theirs || '', line: 1 }] }); }

function incoming(s, dir, commit, f) {
  const p = f.path;
  if (!mayShare(p)) return;
  const mine = readLocal(dir, p);
  if (mine === undefined) return;
  const theirs = f.deleted ? null : lf(f.text);
  const mh = hashOr(mine), th = hashOr(theirs);
  if (mh === th) return settle(s, p, mine);
  const was = baseText(dir, commit, p);
  // nothing of mine in it (only what came from the others or the base), or their version was built on exactly this
  const untouched = s.seen.has(p) ? s.seen.get(p) === mh : mh === hashOr(was);
  if (untouched || (f.over && f.over === mh)) { writeLocal(dir, p, theirs); return settle(s, p, theirs); }
  const start = f.over && s.history.has(p) ? s.history.get(p).get(f.over) : undefined;
  const v = { theirs, theirsHash: th, by: f.name || '', mineHash: mh, mineText: mine, base: start !== undefined ? start : (s.agreed.has(p) && s.agreed.get(p) !== null ? s.agreed.get(p) : (was || '')) };
  if (mine === null || theirs === null) return whole(s, p, v);
  conflict(s, dir, p, v);
}

// a place that is open: if the file changed here since, look again (an agent asked to merge has finished it)
function again(s, dir) {
  for (const [p, v] of [...s.versions]) {
    const mine = readLocal(dir, p);
    if (mine === undefined || hashOr(mine) === v.mineHash) continue;
    if (v.ai) { tookIn(s, p, v.theirs, v.theirsHash); continue; }
    if (mine === null || v.theirs === null) { whole(s, p, { ...v, mineHash: hashOr(mine), mineText: mine }); continue; }
    conflict(s, dir, p, { ...v, mineHash: hashOr(mine), mineText: mine });
  }
}

async function pull(s, dir, commit) {
  const r = await s.ask('GET', s.url + '?since=' + s.since);
  if (!r || r.status !== 200) return;
  for (const f of r.body.files) incoming(s, dir, commit, f);
  s.since = r.body.rev;
}

async function push(s, dir, base) {
  const files = [], sent = [];
  let size = 0;
  for (const p of new Set([...s.changed(dir, base), ...s.sent.keys()])) {
    if (!mayShare(p) || s.versions.has(p)) continue;
    const text = readLocal(dir, p);
    if (text === undefined) continue;
    const h = hashOr(text);
    if (!s.force.has(p) && (s.sent.get(p) === h || (text === null && !s.sent.has(p)))) continue;
    if (text !== null && size + text.length > MAX_BATCH) continue;
    size += text === null ? 0 : text.length;
    files.push({ path: p, hash: h, ...(text === null ? { deleted: true } : { text }), ...(s.seen.has(p) ? { over: s.seen.get(p) } : {}) });
    sent.push([p, text]);
  }
  if (!files.length) return;
  const r = await s.ask('POST', s.url, { files });
  if (r && r.status === 200) for (const [p, text] of sent) { const h = hashOr(text); s.sent.set(p, h); remember(s, p, h, text); s.force.delete(p); }
}

async function tick(s) {
  if (s.busy) return;
  s.busy = true;
  try {
    const dir = s.dir(), base = s.base();
    if (!dir || !base) return;
    const commit = baseCommit(dir, base);
    await pull(s, dir, commit);
    again(s, dir);
    await push(s, dir, base);
  } catch { /* the next round */ } finally { s.busy = false; }
}

/** The open places, for the board, the editor and the MCP tool. i is the place's number in the file. */
function list(s) {
  if (!s) return [];
  return [...s.versions].map(([p, v]) => ({ path: p, by: v.by, hunks: v.segments.map((x, i) => ({ i, x })).filter(h => h.x.text === undefined).map(({ i, x }) => {
    const at = x.mine && v.mineText ? v.mineText.indexOf(x.mine) : -1;
    return { i, line: at >= 0 ? v.mineText.slice(0, at).split('\n').length : x.line, mine: x.mine, theirs: x.theirs };
  }) }));
}

/** Decide one place: keep mine or take theirs. When none is left the file is written and goes out as covering their version. */
function decide(s, p, i, keep) {
  const v = s.versions.get(p), seg = v && v.segments[i];
  if (!seg || seg.text !== undefined) return { ok: false, error: 'missing' };
  if (keep !== 'mine' && keep !== 'theirs') return { ok: false, error: 'what' };
  const dir = s.dir();
  if (v.whole) {
    if (keep === 'theirs') writeLocal(dir, p, v.theirs);
    tookIn(s, p, v.theirs, v.theirsHash); s.force.add(p);
    return { ok: true, done: true };
  }
  seg.text = keep === 'mine' ? seg.mine : seg.theirs;
  if (v.segments.some(x => x.text === undefined)) return { ok: true, done: false };
  writeLocal(dir, p, joined(v.segments));
  tookIn(s, p, v.theirs, v.theirsHash); s.force.add(p);
  return { ok: true, done: true };
}

/** „KI zusammenführen“: the agent gets the places to merge; when it changed the file its result goes out. */
function askAgent(s, p) {
  const v = s.versions.get(p);
  if (!v) return null;
  v.ai = true;
  return v;
}

module.exports = { start, stop, tick, create, list, decide, askAgent, threeWay, mayShare, readLocal, writeLocal, hashOf };
