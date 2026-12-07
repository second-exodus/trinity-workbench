'use strict';

/**
 * platform-repo — F (T-CGPW, design entwicklung/design/repo-lesen.html, contract A13): where trinity-internal reads a
 * project's main repo from. The workbench and the browser session ask the server; the server keeps the read copy.
 *
 *   get(root, id)            { connected, repo?, hookUrl? } — hookUrl only for who may write (the server decides)
 *   save(root, id, input)    connect or change: { provider, url, branch, access, secret? }
 *   read(root, id)           read now
 *   remove(root, id)         disconnect
 * id 'local' is this project (its id from its repo address).
 */

const platform = require('./platform');

const ID = /^[a-z0-9][a-z0-9-]*$/;
const idOf = (root, id) => (!id || id === 'local' ? platform.projectId(platform.local(root).repo) : String(id));
const err = r => ({ ok: false, error: (r.body && r.body.error) || (r.status === 0 ? 'unreachable' : 'status-' + r.status) });

async function get(root, id) {
  const pid = idOf(root, id);
  if (!pid || !ID.test(pid)) return { ok: false, error: 'missing' };
  const r = await platform.callAs(root, 'GET', `/projects/${pid}/repo`);
  if (r.status === 404 && r.body && r.body.error === 'not-connected') return { ok: true, id: pid, connected: false };
  if (r.status !== 200) return err(r);
  const { hookPath, ...repo } = r.body;
  // in a browser session (the server's bridge) the connection is 127.0.0.1: the provider needs the public address
  const base = String(process.env.TRINITY_PUBLIC_URL || platform.connection(root).url || '').replace(/\/+$/, '');
  // hookPath begins with the server's api path (/api/v1/hooks/…): the whole address for the provider's webhook
  return { ok: true, id: pid, connected: true, repo, ...(hookPath ? { hookUrl: base + hookPath } : {}) };
}

async function save(root, id, input = {}) {
  const pid = idOf(root, id);
  if (!pid || !ID.test(pid)) return { ok: false, error: 'missing' };
  const body = { provider: String(input.provider || ''), url: String(input.url || '').trim(), branch: String(input.branch || 'main').trim() || 'main', access: input.access === 'project' ? 'project' : 'company' };
  if (body.access === 'project' && input.secret) body.secret = String(input.secret);
  // step 3: write the board changes back (off, direct, pr); a project's own write access when the read one cannot write
  if (['off', 'direct', 'pr'].includes(input.write)) body.write = input.write;
  if (body.access === 'project' && input.writeSecret) body.writeSecret = String(input.writeSecret);
  const r = await platform.callAs(root, 'PUT', `/projects/${pid}/repo`, body);
  return r.status === 200 ? { ok: true, repo: r.body } : err(r);
}

async function read(root, id) {
  const pid = idOf(root, id);
  const r = await platform.callAs(root, 'POST', `/projects/${pid}/repo/read`, {});
  return r.status === 200 ? { ok: !r.body.error, state: r.body } : err(r);
}

async function remove(root, id) {
  const pid = idOf(root, id);
  const r = await platform.callAs(root, 'DELETE', `/projects/${pid}/repo`);
  return r.status === 204 ? { ok: true } : err(r);
}

// ── step 2: draw from the read copy ──
// The server hands the text files of trinity-memory/ and trinity-brain/ at the read commit (getRepoSnapshot). They land
// in <root>/.cache/platform/repos/<id>/<commit>/ once per commit; board and profile are then built from that folder with
// the same code that reads this project's own files. Two commits are kept per project, older ones go.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const KEEP = 2;

async function materialize(root, id) {
  const pid = idOf(root, id);
  if (!pid || !ID.test(pid)) return { ok: false, error: 'missing' };
  const g = await platform.callAs(root, 'GET', `/projects/${pid}/repo`);
  if (g.status === 404) return { ok: false, error: 'not-connected' };
  if (g.status !== 200) return err(g);
  const state = g.body.state || {};
  if (!state.commit) return { ok: false, error: 'not-read' };
  const top = path.join(root, '.cache', 'platform', 'repos', pid), dir = path.join(top, state.commit.slice(0, 12));
  const done = path.join(dir, '.trinity-snapshot.json');
  if (!fs.existsSync(done)) {
    const r = await platform.callAs(root, 'GET', `/projects/${pid}/repo/snapshot`);
    if (r.status !== 200 || !r.body) return err(r);
    fs.rmSync(dir, { force: true, recursive: true });
    for (const f of r.body.files || []) {
      const rel = path.normalize(String(f.path || ''));
      if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) continue;   // only inside the snapshot folder
      const abs = path.join(dir, rel);
      fs.mkdirSync(path.dirname(abs), { recursive: true });
      fs.writeFileSync(abs, String(f.text));
    }
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(done, JSON.stringify({ commit: r.body.commit, base: r.body.base, people: r.body.people || [], empty: !!r.body.empty, at: new Date().toISOString() }));
    // keep the newest few commits of this project
    const olds = fs.readdirSync(top).map(n => ({ n, t: fs.statSync(path.join(top, n)).mtimeMs })).sort((a, b) => b.t - a.t).slice(KEEP);
    for (const o of olds) fs.rmSync(path.join(top, o.n), { recursive: true, force: true });
  }
  const meta = JSON.parse(fs.readFileSync(done, 'utf8'));
  return { ok: !meta.empty, error: meta.empty ? 'empty' : undefined, dir, commit: state.commit, message: state.message || '', readAt: state.lastGood || state.at, branch: g.body.branch, people: meta.people,
    write: g.body.write || 'off', prs: state.prs || [] };
}

// the project's own puzzles in the copy, by their folders (the copy has no program folder, so the usual „shipped by
// Trinity“ test cannot tell; Trinity's own are named trinity-…, templates begin with _)
function contentsOf(dir) {
  const brain = path.join(dir, 'trinity-brain');
  const own = n => n && !n.startsWith('trinity-') && !n.startsWith('_') && !/^(README|REGISTRY|AREA)$/i.test(n);
  const ls = sub => { try { return fs.readdirSync(path.join(brain, sub), { withFileTypes: true }); } catch { return []; } };
  const folders = (sub, file) => ls(sub).filter(e => e.isDirectory() && fs.existsSync(path.join(brain, sub, e.name, file))).map(e => e.name).filter(own);
  const mds = sub => ls(sub).filter(e => e.isFile() && e.name.endsWith('.md')).map(e => e.name.slice(0, -3)).filter(own);
  return { skills: folders('skills', 'SKILL.md'), rules: [...mds('rules'), ...folders('rules', 'RULES.md')], conventions: [...mds('conventions'), ...folders('conventions', 'CONVENTION.md')],
    agents: mds('agents'), hooks: folders('hooks', 'HOOK.md') };
}

/** A project as the internal shows it, drawn from its repo: description and puzzles from the files, people from the history. */
async function profile(root, id, rec) {
  const m = await materialize(root, id).catch(() => null);
  if (!m || !m.ok) return null;
  // only what comes from the files: git in this folder would answer for the workbench's own repo above it
  const r = platform.report(m.dir);
  const named = r.name && r.name !== path.basename(m.dir);
  return { ...rec, ...(named ? { name: r.name } : {}), sentence: r.sentence || rec.sentence, description: r.description || rec.description, contents: contentsOf(m.dir),
    people: (m.people || []).map(p => p.name), from: 'repo', fromRepo: { branch: m.branch, commit: m.commit, message: m.message, at: m.readAt } };
}

// ── the project's documentation, readable in the internal (from the same snapshot) ──
const DOCS = 'trinity-memory/docs';
function titleOf(text, file) {
  const h = /^#\s+(.+)$/m.exec(text);
  if (h) return h[1].trim();
  const n = /^name:\s*["']?(.+?)["']?\s*$/m.exec(text);
  return n ? n[1] : path.basename(file, '.md');
}
async function docs(root, id) {
  const m = await materialize(root, id).catch(e => ({ ok: false, error: e.message }));
  if (!m.ok) return { ok: false, error: m.error };
  const top = path.join(m.dir, DOCS), out = [];
  const walk = d => { let es = []; try { es = fs.readdirSync(d, { withFileTypes: true }); } catch { return; }
    for (const e of es) { const abs = path.join(d, e.name); if (e.isDirectory()) walk(abs); else if (e.name.endsWith('.md')) {
      const rel = path.relative(top, abs).split(path.sep).join('/');
      out.push({ path: rel, title: titleOf(fs.readFileSync(abs, 'utf8'), e.name), group: rel.includes('/') ? rel.split('/')[0] : '', kind: /^(DOCS|AREA)\.md$/.test(e.name) ? 'index' : 'doc' });
    } } };
  walk(top);
  out.sort((a, b) => (a.group || '').localeCompare(b.group || '') || (a.kind === 'index' ? -1 : b.kind === 'index' ? 1 : a.path.localeCompare(b.path)));
  return { ok: true, docs: out, fromRepo: { branch: m.branch, commit: m.commit, at: m.readAt } };
}
async function doc(root, id, rel) {
  const m = await materialize(root, id).catch(e => ({ ok: false, error: e.message }));
  if (!m.ok) return { ok: false, error: m.error };
  const norm = path.normalize(String(rel || ''));
  if (!norm.endsWith('.md') || norm.startsWith('..') || path.isAbsolute(norm)) return { ok: false, error: 'missing' };
  try { return { ok: true, path: norm.split(path.sep).join('/'), text: fs.readFileSync(path.join(m.dir, DOCS, norm), 'utf8') }; } catch { return { ok: false, error: 'missing' }; }
}

// ── step 3: the board changes collected in the browser, written back as ONE commit ──
// The waiting changes are run with the workbench's own task code (platform-work runHere, no commit) on a copy of the
// read snapshot; the files that differ afterwards go to the server, which commits them onto the read commit and pushes
// (direct) or opens a pull request (pr). The branch moved meanwhile: read again and redo it once on the new state.
const TOP = 'trinity-memory';
function filesOf(dir) {
  const out = new Map();
  const walk = rel => { let es = []; try { es = fs.readdirSync(path.join(dir, rel), { withFileTypes: true }); } catch { return; }
    for (const e of es) { const r = rel + '/' + e.name; if (e.isDirectory()) walk(r); else if (e.isFile()) out.set(r, fs.readFileSync(path.join(dir, r), 'utf8')); } };
  walk(TOP);
  return out;
}
async function writeBack(root, id, input = {}) {
  const pid = idOf(root, id);
  if (!pid || !ID.test(pid)) return { ok: false, error: 'missing' };
  const message = String(input.message || '').trim().slice(0, 2000);
  const b = await platform.callAs(root, 'GET', `/projects/${pid}/board`);
  if (b.status !== 200 || !b.body) return err(b);
  if (!b.body.mayChange) return { ok: false, error: 'not-in-team' };
  // take the waiting changes over for the repo (a workbench cannot have them any more)
  const mine = [];
  for (const o of (b.body.ops || []).filter(x => x.state === 'waiting')) {
    const c = await platform.callAs(root, 'POST', `/projects/${pid}/board/ops/${o.id}`, { state: 'running', repo: true });
    if (c.status === 200) mine.push(o);
    else if (c.body && c.body.error === 'write-off') return { ok: false, error: 'write-off' };
  }
  if (!mine.length) return { ok: true, mode: 'none', ran: [] };
  const work = require('./platform-work');
  for (let round = 0; round < 2; round++) {
    const m = await materialize(root, pid);
    if (!m.ok) return { ok: false, error: m.error };
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'trinity-write-'));
    try {
      fs.cpSync(path.join(m.dir, TOP), path.join(tmp, TOP), { recursive: true });
      const before = filesOf(tmp), ran = [];
      for (const o of mine) {
        try { const r = work.runHere(tmp, o, false); ran.push({ id: o.id, state: 'done', ...(r.result ? { result: String(r.result).slice(0, 40) } : {}) }); }
        catch (e) { ran.push({ id: o.id, state: 'failed', error: String(e.message || e).slice(0, 500) }); }
      }
      const after = filesOf(tmp), files = [];
      for (const [p, text] of after) if (before.get(p) !== text) files.push({ path: p, text });
      for (const p of before.keys()) if (!after.has(p)) files.push({ path: p, remove: true });
      const c = await platform.callAs(root, 'POST', `/projects/${pid}/repo/commit`, { base: m.commit, ...(message ? { message } : {}), files, ops: ran });
      if (c.status === 409 && c.body && c.body.error === 'moved' && round === 0) continue;
      if (c.status !== 200) return { ...err(c), ...(c.body && c.body.detail ? { detail: c.body.detail } : {}), ...(c.body && c.body.branch ? { branch: c.body.branch } : {}) };
      return { ok: true, ...c.body, ran };
    } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
  }
  return { ok: false, error: 'moved' };
}

module.exports = { get, save, read, remove, materialize, profile, docs, doc, writeBack };
