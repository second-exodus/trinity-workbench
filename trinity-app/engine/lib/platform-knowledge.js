'use strict';

/**
 * 1.50: Wissen je Projekt (internal v2 Schritt 4, docs/wissen.md). A project shares the documents of chosen Doku-Typen
 * with the company; everyone who sees the project lists, reads and searches them — in the internal or from their own
 * AI by MCP (trinity_internal knowledge-*), without cloning the repo. Off until the project shares.
 *
 * The server keeps what was shared (contract /projects/{id}/knowledge, /knowledge, /knowledge/search); which Doku-Typen
 * are shared is part of that, so every workbench of the team sees it and can bring it up to date. Here: collect the
 * text files of the chosen types (lib/documentation.js), send them, and read what others share. id 'local' is this
 * project. Without a server the example data answers: nothing shared, sharing not possible.
 *
 * 1.59: how much the server takes (files, KB per file, MB together) it names in GET /about (limits.knowledge); collect
 * follows that, a server that names nothing gets the limits up to 1.58 (MAX). What does not fit stays out and is said:
 * skipped (every path), left (per Doku-Typ: how many of how many, and which limit), limits.
 */

const fs = require('node:fs');
const path = require('node:path');
const docs = require('./documentation');
const mock = require('./platform-mock');

const lib = () => require('./platform');
const TEXT = /\.(md|txt)$/i;
// the limits up to contract 1.58, fixed on both sides then; since 1.59 the server names its own (limitsOf)
const MAX = { files: 400, fileKb: 256, totalMb: 8 };
const whole = v => Number.isInteger(v) && v > 0;
/** The limits from an answer of GET /about: limits.knowledge when the server names all three, else MAX (an older server). */
function limitsOf(about) {
  const k = about && about.limits && about.limits.knowledge;
  return k && whole(k.files) && whole(k.fileKb) && whole(k.totalMb) ? { files: k.files, fileKb: k.fileKb, totalMb: k.totalMb } : { ...MAX };
}
/** What this project's server takes (GET /about needs no key); without a connection or an answer MAX. */
async function limits(root) {
  const { url } = lib().connection(root);
  if (!url) return { ...MAX };
  const r = await lib().callAs(root, 'GET', '/about');
  return limitsOf(r.status === 200 ? r.body : null);
}
const idOf = (root, id) => (!id || id === 'local' ? lib().projectId(lib().local(root).repo) : String(id));
const q = s => encodeURIComponent(s);

async function get(root, p) {
  const { url } = lib().connection(root);
  const r = url ? await lib().callAs(root, 'GET', p) : mock.request('GET', p.split('?')[0], { query: Object.fromEntries(new URLSearchParams(p.split('?')[1] || '')) });
  return { ...r, example: !url };
}
const fail = r => ({ ok: false, error: !r.status ? 'unreachable' : (r.body && r.body.error) || 'server' });

/** The Doku-Typen of this project that can be shared: their folder name (the path prefix on the server), name, count. */
function localTypes(root) {
  // count as the Doku page counts: documents, without the type's own DOCS.md (it goes along when shared)
  return docs.types(root).filter(t => !t.ref || t.refLocal).map(t => ({ id: path.basename(t.path), path: t.path, name: t.name, count: t.count || 0 }));
}

/**
 * The text files of the chosen types: [{ path: '<type>/<rel>', text }], DOCS.md included, within max (the server's
 * limits, else MAX). Sizes count as the server counts them: UTF-8 with LF line ends. In order of the types and their
 * paths; what does not fit stays out: skipped (the paths) and left [{ type, name, files, of, why: ['files' | 'fileKb' |
 * 'totalMb'] }] — per Doku-Typ how many of its files are missing and which limit kept them out.
 */
function collect(root, types, max = MAX) {
  const files = [], skipped = [], left = [];
  let total = 0;
  for (const t of docs.types(root)) {
    const id = path.basename(t.path);
    if (!types.includes(id)) continue;
    const out = { type: id, name: t.name || id, files: 0, of: 0, why: [] };
    const leave = (rel, why) => { skipped.push(rel); out.files++; if (!out.why.includes(why)) out.why.push(why); };
    const one = docs.typeOne(root, t.id);
    const base = one.ref ? (one.refLocal ? path.resolve(root, one.path, one.source) : null) : path.resolve(root, one.path);
    if (!base) continue;
    const walk = (dir, depth) => {
      let items = [];
      try { items = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
      for (const e of items.sort((a, b) => a.name.localeCompare(b.name))) {
        if (e.name.startsWith('.') || e.name === 'node_modules') continue;
        const full = path.join(dir, `${e.name}`);
        if (e.isDirectory() && depth < 12) walk(full, depth + 1);
        else if (e.isFile() && TEXT.test(e.name)) {
          const rel = id + '/' + path.relative(base, full).split(path.sep).join('/');
          out.of++;
          if (files.length >= max.files) { leave(rel, 'files'); continue; }
          // read what may fit (CRLF counts as LF on the server, so a file may be larger here); the rest by its size
          const raw = fs.statSync(full).size;
          const text = raw <= max.fileKb * 1024 * 2 ? fs.readFileSync(full, 'utf8') : null;
          const size = text === null ? raw : Buffer.byteLength(text.replace(/\r\n/g, '\n'));
          if (size > max.fileKb * 1024) { leave(rel, 'fileKb'); continue; }
          if (total + size > max.totalMb * 1024 * 1024) { leave(rel, 'totalMb'); continue; }
          total += size;
          files.push({ path: rel, text });
        }
      }
    };
    walk(base, 0);
    if (out.files) left.push(out);
  }
  return { files, skipped, left, limits: { ...max } };
}

/**
 * For the share box (this project): the types here, what is shared on the server, and whether the files here differ
 * from it (so the team sees „Aktualisieren“).
 */
async function state(root) {
  const { url } = lib().connection(root);
  const types = localTypes(root);
  const id = idOf(root, 'local');
  const autoOn = require('./sharing').loadPersonalSettings(root).knowledgeAuto !== false;
  if (!url || !id) return { ok: true, connected: !!url, project: id, types, shared: null, auto: autoOn };
  const [r, max] = await Promise.all([get(root, `/projects/${q(id)}/knowledge`), limits(root)]);
  if (r.status === 404 && r.body && r.body.error === 'not-shared') return { ok: true, connected: true, project: id, types, shared: null, auto: autoOn, limits: max };
  if (r.status !== 200) return { ...fail(r), connected: true, project: id, types, shared: null, auto: autoOn };
  const k = r.body.knowledge;
  // compared within the server's limits: what never fits does not count as changed (left says what stays out)
  const c = collect(root, k.types, max);
  const here = c.files.map(f => f.path + ':' + Buffer.byteLength(f.text.replace(/\r\n/g, '\n'))).sort().join('|');
  const there = k.list.map(f => f.path + ':' + f.size).sort().join('|');
  return { ok: true, connected: true, project: id, types, shared: k, changed: here !== there, auto: autoOn, limits: max, ...(c.left.length ? { left: c.left } : {}) };
}

/** Share these Doku-Typen of this project (or bring them up to date): { types }. Empty types or remove: true ends it. */
async function share(root, body = {}) {
  const pe = require('./sharing').loadPersonalSettings(root);
  if (!pe.platformUrl) return { ok: false, error: 'not-connected' };
  const id = idOf(root, 'local');
  if (!id) return { ok: false, error: 'no-repo' };
  let types = Array.isArray(body.types) ? body.types.map(String) : null;
  if (!types && !body.remove) {   // refresh: the types the server has
    const now = await get(root, `/projects/${q(id)}/knowledge`);
    types = now.status === 200 ? now.body.knowledge.types : [];
  }
  const known = localTypes(root).map(t => t.id);
  types = (types || []).filter(t => known.includes(t));
  if (body.remove || !types.length) {
    const r = await lib().callAs(root, 'DELETE', `/projects/${q(id)}/knowledge`);
    return r.status === 204 ? { ok: true, shared: null } : fail(r);
  }
  // 1.59: within what this server takes (GET /about), else the limits up to 1.58
  const max = await limits(root);
  const { files, skipped, left } = collect(root, types, max);
  const out = { skipped, ...(left.length ? { left } : {}), limits: max };
  try {
    // two minutes, and two seconds more for every MB (a server with higher limits takes more)
    const payload = JSON.stringify({ types, files });
    const wait = 120000 + Math.ceil(Buffer.byteLength(payload) / 1048576) * 2000;
    const r = await fetch(`${pe.platformUrl}/api/v1/projects/${q(id)}/knowledge`, { method: 'PUT', headers: lib().headers(pe.platformKey, { 'content-type': 'application/json' }), body: payload, signal: AbortSignal.timeout(wait) });
    const b = await r.json().catch(() => ({}));
    return r.status === 200 ? { ok: true, shared: b.knowledge, ...out } : { ok: false, error: r.status === 413 ? 'big' : b.error || 'server', ...(b.path ? { path: b.path } : {}), limits: max };
  } catch { return { ok: false, error: 'unreachable' }; }
}

/**
 * Von selbst aktualisieren (personal switch knowledgeAuto, on by default): after commits that touch text files of the
 * documentation (engine/ui.js watches .git/logs/HEAD like the Übersicht's Kanäle; commits: [{ hash }]) and once at the
 * start of the workbench. Only when this project shares and the files here differ from the server; never pushes.
 * Without a connection or with the switch off it does nothing and says why ({ ok, skipped } or the share result).
 */
async function auto(root, { commits } = {}) {
  const pe = require('./sharing').loadPersonalSettings(root);
  if (pe.knowledgeAuto === false) return { ok: true, skipped: 'off' };
  if (!pe.platformUrl) return { ok: true, skipped: 'not-connected' };
  if (Array.isArray(commits) && commits.length) {
    // the folders of the Doku-Typen here (docs and the extra ones), relative to the project like git's paths below
    const dirs = localTypes(root).map(t => String(t.path).split(path.sep).join('/').replace(/\/+$/, ''));
    const touched = commits.flatMap(c => gitFiles(root, c.hash));
    if (!touched.some(x => TEXT.test(x) && dirs.some(d => x.startsWith(d + '/')))) return { ok: true, skipped: 'no-docs' };
  }
  const s = await state(root);
  if (!s.ok) return { ok: true, skipped: s.error };
  if (!s.shared) return { ok: true, skipped: 'not-shared' };
  if (!s.changed) return { ok: true, skipped: 'same' };
  return share(root, {});
}
const gitFiles = (root, hash) => {
  try { return require('node:child_process').execFileSync('git', ['diff-tree', '--no-commit-id', '--name-only', '-r', '--root', '--relative', String(hash)], { cwd: root, stdio: ['ignore', 'pipe', 'ignore'], timeout: 10000 }).toString().split(/\r?\n/).filter(Boolean); } catch { return []; }
};
/** The switch „Automatisch aktualisieren“ in the share box (this person, this project). */
function setAuto(root, on) { return { ok: true, auto: require('./sharing').storePersonalSettings(root, { knowledgeAuto: on !== false }).knowledgeAuto !== false }; }

/** The projects that share knowledge (everyone the person sees). */
async function all(root) {
  const r = await get(root, '/knowledge');
  return r.status === 200 ? { ok: true, example: r.example, projects: r.body.projects } : fail(r);
}
/** What one project shares: its file list. */
async function list(root, id) {
  const r = await get(root, `/projects/${q(idOf(root, id))}/knowledge`);
  return r.status === 200 ? { ok: true, knowledge: r.body.knowledge } : fail(r);
}
/** One shared file as text. */
async function read(root, id, file) {
  const r = await get(root, `/projects/${q(idOf(root, id))}/knowledge/file?path=${q(String(file || ''))}`);
  return r.status === 200 ? { ok: true, ...r.body } : fail(r);
}
/** Search the shared knowledge of every project one sees, or of one ({ q, project, limit }). */
async function search(root, { q: words, project, limit } = {}) {
  const params = new URLSearchParams({ q: String(words || '') });
  if (project) params.set('project', idOf(root, project));
  if (limit) params.set('limit', String(limit));
  const r = await get(root, '/knowledge/search?' + params);
  return r.status === 200 ? { ok: true, hits: r.body.hits } : fail(r);
}

module.exports = { state, share, auto, setAuto, all, list, read, search, collect, localTypes, limits, limitsOf, MAX };
