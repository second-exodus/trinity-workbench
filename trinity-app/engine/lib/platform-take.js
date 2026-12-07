'use strict';

/**
 * platform-take — K4 in the workbench: taking a shared item (or a suite) into this project, and updating it later.
 *
 *   plan(root, id)            { item, latest, taken?, parts: [Part] } — Part: { key, kind, name, title, description,
 *                             defaultPath, target (path in this project), form dir|file|entry, state free|exists|taken,
 *                             action add|replace|merge|skip|update (the suggestion) }
 *   take(root, id, choice)    choice { parts: { [key]: { target, action } }, files?: { [key]: { [rel]: choice } } }
 *                             (files: G, per file of an update, see platform-take-files.js) → { ok, commit?, parts: [{ key, action,
 *                             files, kept, conflicts }], conflicts?, counted (the platform has the event), error? }
 *   flushEvents(root)         sends the events that did not arrive before (.cache/platform/events.json)
 *
 * plan and take take opts { source: { item, bundle, from: internal|file } }: the version as a bundle already here (a
 * Setup-Vorlage, lib/setup-template.js), not fetched; from a file nothing is counted. opts.setup (the setup run):
 * targets may hold the setup's own new files, and without git the files are written and nothing is committed.
 *
 * The version comes as a bundle (the chain up to the latest version). A single item lies at the root of its commit,
 * a part of a suite in <kind>/<name>/. Actions:
 *   add       nothing there yet: the files go in
 *   replace   what is there goes, the shared version takes its place
 *   merge     what is there stays; files it does not have yet come in (taken over the first time, no common base)
 *   update    taken before: a three-way merge per file (base = the version taken then, ours = here, theirs = the new
 *             one), so changes made here stay; a file both sides changed gets conflict markers
 *   skip      nothing happens to this part
 * Pages and tools are entries of a shared file: the entry goes in by its id (merge keeps the local one).
 *
 * What was taken is noted in <memory>/project/taken.json ({ items: { id: { version, at, parts: { key: target } } } }),
 * committed with the parts, so the whole team sees which version the project has. One commit, only these paths,
 * message "trinity: <name> v<N> aus trinity-internal übernommen". With conflicts nothing is committed: the files show
 * the markers, the person resolves them and commits. The platform hears about it (POST /events) for its counters.
 */

const fs = require('node:fs');
const path = require('node:path');
const { execFileSync, spawnSync } = require('node:child_process');
const paths = require('./paths').paths;
const platform = require('./platform');

// the id form as the contract names it (kind/name)
const ITEM_ID = new RegExp(JSON.parse(fs.readFileSync(path.join(__dirname, '..', '..', 'plattform-vertrag', 'openapi.json'), 'utf8')).components.schemas.ItemId.pattern);
const ENTRY_KINDS = ['pages', 'tools'];
const FILE_KINDS = ['agents', 'rule-templates', 'themes', 'setup', 'workflows', 'windows', 'assets'];
const readJson = (f, d = null) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return d; } };
const writeJson = (f, v) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, JSON.stringify(v, null, 2) + '\n'); };
const git = (cwd, args) => execFileSync('git', args, { cwd, stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 64 * 1024 * 1024 }).toString().trim();
const tryGit = (cwd, args) => { try { return git(cwd, args); } catch { return ''; } };
const slash = s => s.split(path.sep).join('/');
const takenFile = root => path.join(paths(root).memoryDir, 'project', 'taken.json');
const takenAll = root => (readJson(takenFile(root), {}) || {}).items || {};
// where a single file or an entry keeps its pictures and videos: media/<name>/ in the folder of the file
const mediaTarget = (target, name) => path.posix.join(path.posix.dirname(slash(target)), 'media', name);

// {brain}/skills/x → the path in this project, relative to its folder
function resolve(root, defaultPath) {
  const p = paths(root);
  const m = /^\{(brain|memory|workbench)\}\/(.+)$/.exec(String(defaultPath || ''));
  if (!m) return '';
  const base = m[1] === 'brain' ? p.brainDir : m[1] === 'memory' ? p.memoryDir : root;
  return slash(path.relative(root, path.join(base, ...m[2].split('/'))));
}
// a target typed by a person: inside this project, no way out
function safeTarget(root, rel) {
  const abs = path.resolve(root, String(rel || ''));
  const r = path.relative(root, abs);
  return r && !r.startsWith('..') && !path.isAbsolute(r) ? abs : '';
}
// anything whose path ends in a text file comes as one file (a document, a hook file); a folder, like most kinds, as its folder
const formOf = (kind, at = '') => (ENTRY_KINDS.includes(kind) ? 'entry' : FILE_KINDS.includes(kind) || /\.(md|markdown|txt)$/i.test(String(at)) ? 'file' : 'dir');
const entriesOf = (file, kind) => { const d = readJson(file, null); return Array.isArray(d) ? d : (d && d[kind === 'tools' ? 'tools' : 'pages']) || []; };

async function raw(root, method, p, body) {
  const { url } = platform.connection(root);
  const key = require('./sharing').loadPersonalSettings(root).platformKey;
  try {
    const r = await fetch(url + '/api/v1' + p, { method, headers: platform.headers(key, body ? { 'content-type': 'application/json' } : {}), body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(60000) });
    return { status: r.status, buf: Buffer.from(await r.arrayBuffer()) };
  } catch { return { status: 0, buf: Buffer.alloc(0) }; }
}
const jsonOf = buf => { try { return JSON.parse(buf.toString('utf8')); } catch { return null; } };
const why = s => (s === 0 ? 'unreachable' : s === 401 ? 'sign-in' : s === 404 ? 'missing' : 'server');

// is something of this part there already?
function present(root, part) {
  const abs = safeTarget(root, part.target);
  if (!abs) return false;
  if (part.form === 'entry') return entriesOf(abs, part.kind).some(e => e && e.id === part.name);
  return fs.existsSync(abs);
}

// ── the counters (POST /events) ──────────────────────────────────────────────────────────────────────────────────
//
// An event that does not arrive (platform unreachable, a connection reset, signed out, a server error) waits in
// .cache/platform/events.json and goes with the next plan or take; an answer that refuses it for good (400, 404) drops
// it. Before, a lost event was swallowed and the item kept its old count.
const pendingFile = root => path.join(root, '.cache', 'platform', 'events.json');
const retry = status => status === 0 || status === 401 || status === 403 || status === 408 || status === 429 || status >= 500;

async function send(root, ev) {
  const r = await raw(root, 'POST', '/events', ev);
  return r.status === 202 ? 'ok' : retry(r.status) ? 'later' : 'never';
}

/** Report one event; true when the platform counted it, else it waits for the next try. */
async function count(root, ev) {
  await flushEvents(root);
  const said = await send(root, ev);
  if (said === 'later') writeJson(pendingFile(root), [...(readJson(pendingFile(root), []) || []), { ...ev, at: new Date().toISOString() }].slice(-200));
  return said === 'ok';
}

/** Send what waits, oldest first; keeps what still cannot go. { sent, waiting } */
async function flushEvents(root) {
  const list = readJson(pendingFile(root), null);
  if (!Array.isArray(list) || !list.length || !platform.connection(root).url) return { sent: 0, waiting: Array.isArray(list) ? list.length : 0 };
  const keep = [];
  let sent = 0;
  for (const e of list) {
    if (keep.length) { keep.push(e); continue; }   // unreachable: the rest waits too, in its order
    const { at, ...ev } = e;
    const said = await send(root, ev);
    if (said === 'later') keep.push(e); else if (said === 'ok') sent++;
  }
  if (keep.length) writeJson(pendingFile(root), keep); else fs.rmSync(pendingFile(root), { force: true });
  return { sent, waiting: keep.length };
}

/** What taking this item over would do, part by part. */
async function plan(root, id, opts = {}) {
  if (!ITEM_ID.test(String(id))) return { error: 'missing' };
  let item = opts.source && opts.source.item;
  if (!item) {
    if (!platform.connection(root).url) return { error: 'not-connected' };
    await flushEvents(root);
    const got = await raw(root, 'GET', '/items/' + id);
    if (got.status !== 200) return { error: why(got.status) };
    item = jsonOf(got.buf);
  }
  const before = takenAll(root)[id] || null;
  const shapes = item.kind === 'suites' ? item.parts || [] : [{ kind: item.kind, name: id.split('/')[1], title: item.name, description: item.description, path: item.path }];
  const parts = shapes.map(s => {
    const key = `${s.kind}/${s.name}`;
    const target = (before && before.parts && before.parts[key]) || resolve(root, s.path);
    const part = { key, kind: s.kind, name: s.name, title: s.title || s.name, description: s.description || '', defaultPath: s.path, target, form: formOf(s.kind, s.path) };
    const there = present(root, part);
    const state = before && before.parts && before.parts[key] && there ? 'taken' : there ? 'exists' : 'free';
    return { ...part, state, action: state === 'taken' ? 'update' : state === 'exists' ? 'merge' : 'add' };
  });
  return { item: { id, kind: item.kind, name: item.name, description: item.description || '', topic: item.topic, ...(item.template ? { template: true } : {}) }, latest: item.latest, ...(before ? { taken: before.version } : {}), parts };
}

// ── applying ─────────────────────────────────────────────────────────────────────────────────────────────────────

// the files of a part in the clone at a tag: [{ rel, text: Buffer }]
function filesAt(clone, tag, src) {
  const out = tryGit(clone, ['ls-tree', '-r', '--name-only', '-z', tag, ...(src ? ['--', src + '/'] : [])]);
  return out.split('\0').filter(Boolean).map(f => ({ rel: src ? f.slice(src.length + 1) : f, text: execFileSync('git', ['show', `${tag}:${f}`], { cwd: clone, maxBuffer: 64 * 1024 * 1024 }) }));
}

// three-way merge of one file with git merge-file: { text, conflicts }
function merge3(tmp, ours, base, theirs) {
  const f = n => path.join(tmp, n);
  fs.writeFileSync(f('ours'), ours); fs.writeFileSync(f('base'), base); fs.writeFileSync(f('theirs'), theirs);
  const r = spawnSync('git', ['merge-file', '-p', '-L', 'hier', '-L', 'vorher', '-L', 'neu', f('ours'), f('base'), f('theirs')], { maxBuffer: 64 * 1024 * 1024 });
  return { text: r.stdout, conflicts: r.status > 0 ? r.status : 0 };
}

// pick(rel): what the person chose for one file of an update (G, platform-take-files.js): mine | theirs | remove |
// keep | { text } (merged with the AI); nothing chosen = as before
function applyFiles(root, abs, part, action, now, then, tmp, pick = () => undefined) {
  const res = { files: 0, kept: 0, conflicts: [] };
  const into = rel => (part.form === 'file' ? abs : path.join(abs, rel));
  const write = (rel, buf) => { fs.mkdirSync(path.dirname(into(rel)), { recursive: true }); fs.writeFileSync(into(rel), buf); res.files++; };
  if (action === 'replace' && fs.existsSync(abs)) fs.rmSync(abs, { recursive: true, force: true });
  for (const f of now) {
    const here = fs.existsSync(into(f.rel)) ? fs.readFileSync(into(f.rel)) : null;
    if (action === 'add' || action === 'replace' || here === null) { if (!here || !here.equals(f.text)) write(f.rel, f.text); continue; }
    if (here.equals(f.text)) continue;
    if (action === 'merge') { res.kept++; continue; }
    // update: base is the file as it was taken then
    const base = (then.find(b => b.rel === f.rel) || {}).text || Buffer.alloc(0);
    if (here.equals(base)) { write(f.rel, f.text); continue; }
    const d = pick(f.rel);
    if (d === 'mine') { res.kept++; continue; }
    if (d === 'theirs') { write(f.rel, f.text); continue; }
    if (d && typeof d.text === 'string') { write(f.rel, Buffer.from(d.text)); continue; }
    const m = merge3(tmp, here, base, f.text);
    write(f.rel, m.text);
    if (m.conflicts) res.conflicts.push(slash(path.relative(root, into(f.rel))));
  }
  // update: what the new version dropped goes, unless it was changed here (or the person chose: remove | keep)
  if (action === 'update') {
    for (const b of then) {
      if (now.some(f => f.rel === b.rel) || !fs.existsSync(into(b.rel))) continue;
      const d = pick(b.rel);
      if (d !== 'keep' && (d === 'remove' || fs.readFileSync(into(b.rel)).equals(b.text))) { fs.rmSync(into(b.rel)); res.files++; } else res.kept++;
    }
  }
  return res;
}

function applyEntry(abs, part, action, now, then, nav) {
  const res = { files: 0, kept: 0, conflicts: [] };
  const entry = jsonOf((now.find(f => f.rel.endsWith(part.name + '.json')) || { text: Buffer.from('null') }).text);
  if (!entry) return res;
  // a page: where it shows ("Wo": own = in the sidebar under "Eigene Seiten", '' = among the Übersicht's pages).
  // Nothing chosen: a page taken before keeps its place and name here.
  const placed = (here, e) => {
    if (part.kind !== 'pages') return e;
    const out = { ...e };
    delete out.nav;
    const where = nav === undefined ? (here || {}).nav : nav;
    if (here && here.name && nav === undefined) out.name = here.name;
    return ['own', 'brain', 'memory'].includes(where) ? { ...out, nav: 'own' } : out;
  };
  const data = readJson(abs, null);
  const listKey = part.kind === 'tools' ? 'tools' : 'pages';
  const list = Array.isArray(data) ? data : (data && data[listKey]) || [];
  const at = list.findIndex(e => e && e.id === part.name);
  if (at >= 0) {
    // place and name of a page are this project's own: moving or renaming it is no change to the content
    const own = e => { if (part.kind !== 'pages' || !e) return e; const { nav: _n, name: _m, ...rest } = e; return rest; };
    const here = JSON.stringify(own(list[at]));
    const base = then.find(f => f.rel.endsWith(part.name + '.json'));
    const unchanged = base && JSON.stringify(own(jsonOf(base.text))) === here;
    if (action === 'merge' || (action === 'update' && !unchanged)) { res.kept++; return res; }
    list[at] = placed(list[at], entry);
  } else list.push(placed(null, entry));
  writeJson(abs, Array.isArray(data) ? list : { ...(data || (part.kind === 'pages' ? { version: 1 } : {})), [listKey]: list });
  res.files++;
  return res;
}

/** Take the item over as chosen; one commit with exactly these paths. */
async function take(root, id, choice = {}, opts = {}) {
  const pl = await plan(root, id, opts);
  if (pl.error) return { ok: false, error: pl.error };
  const hasGit = !!tryGit(root, ['rev-parse', '--show-toplevel']);
  if (!hasGit && !opts.setup) return { ok: false, error: 'no-git' };
  const picked = pl.parts.map(p => {
    const c = (choice.parts || {})[p.key] || {};
    const target = c.target ? slash(String(c.target)) : p.target;
    const action = ['add', 'replace', 'merge', 'skip', 'update'].includes(c.action) ? c.action : p.action;
    return { ...p, target, action };
  });
  if (picked.every(p => p.action === 'skip')) return { ok: false, error: 'nothing' };
  for (const p of picked) if (p.action !== 'skip' && !safeTarget(root, p.target)) return { ok: false, error: 'target', part: p.key };
  if (picked.some(p => p.action === 'update') && !pl.taken) return { ok: false, error: 'invalid' };
  // a prompt is called with /name: a name that a skill, a command or another prompt has cannot come in (lib/prompts.js)
  for (const p of picked.filter(x => x.kind === 'prompts' && x.action !== 'skip' && x.state === 'free')) {
    const P = require('./prompts');
    const by = P.takenBy(root, p.name) || (P.has(root, p.name) ? 'prompt' : '');
    if (by) return { ok: false, error: 'prompt-name', part: p.key, by };
  }
  // only clean targets: this commit must not take someone's unfinished work along
  // (a single file or an entry keeps its pictures and videos beside it, in media/<name>/: a target of its own)
  for (const p of picked) if (p.form !== 'dir') p.mediaTarget = mediaTarget(p.target, p.name);
  const touched = picked.filter(p => p.action !== 'skip').flatMap(p => [p.target, ...(p.mediaTarget ? [p.mediaTarget] : [])]);
  // the setup run itself has just written some of these (pages.json, the brain's folders): they go along
  const dirty = opts.setup ? [] : touched.filter(t => tryGit(root, ['status', '--porcelain', '--', t]));
  if (dirty.length) return { ok: false, error: 'uncommitted', paths: dirty };

  const build = path.join(root, '.cache', 'platform');
  fs.mkdirSync(build, { recursive: true });
  const tmp = fs.mkdtempSync(path.join(build, 'take-'));
  try {
    const b = opts.source && opts.source.bundle ? { status: 200, buf: opts.source.bundle } : await raw(root, 'GET', `/items/${id}/versions/${pl.latest}/bundle`);
    if (b.status !== 200) return { ok: false, error: why(b.status) };
    const bf = path.join(tmp, 'v.bundle');
    fs.writeFileSync(bf, b.buf);
    const clone = path.join(tmp, 'chain');
    git(tmp, ['clone', '-q', '--bare', bf, clone]);
    const suite = pl.item.kind === 'suites';
    const parts = [];
    for (const p of picked) {
      if (p.action === 'skip') { parts.push({ key: p.key, action: 'skip', files: 0, kept: 0, conflicts: [] }); continue; }
      const src = suite ? p.key : '';
      // A1: pictures and videos (media/) come along inside a folder; a single file or an entry brings them into
      // media/<name>/ beside itself (where sharing took them from, platform-share.js mediaDir)
      const pic = f => f.rel.startsWith('media/');
      const own = f => p.form === 'dir' || !pic(f);
      // the previews of a version (media/.thumbs/, 1.19) are for the cards on the platform, not for the project
      const noThumb = f => !/(^|\/)media\/\.thumbs\//.test(f.rel);
      const allNow = filesAt(clone, `v${pl.latest}`, src).filter(noThumb);
      // the chain is a straight line and the bundle names only its last tag: the version taken then is v<latest>~n
      const allThen = p.action === 'update' && pl.taken ? filesAt(clone, `v${pl.latest}~${pl.latest - pl.taken}`, src).filter(noThumb) : [];
      const now = allNow.filter(own), then = allThen.filter(own);
      const abs = safeTarget(root, p.target);
      const r = p.form === 'entry' ? applyEntry(abs, p, p.action, now, then, choice.nav === undefined ? undefined : String(choice.nav)) : applyFiles(root, abs, p, p.action, now, then, tmp, rel => ((choice.files || {})[p.key] || {})[rel]);
      if (p.mediaTarget) {
        const strip = f => ({ ...f, rel: f.rel.slice('media/'.length) });
        const picsNow = allNow.filter(pic).map(strip), picsThen = allThen.filter(pic).map(strip);
        const into = safeTarget(root, p.mediaTarget);
        if (into && (picsNow.length || picsThen.length)) {
          const m = applyFiles(root, into, { ...p, form: 'dir' }, p.action, picsNow, picsThen, tmp);
          r.files += m.files; r.kept += m.kept; r.conflicts.push(...m.conflicts);
        }
      }
      parts.push({ key: p.key, action: p.action, ...r });
    }
    // the project's note of what it has taken over, with the targets chosen
    const all = readJson(takenFile(root), { version: 1, items: {} }) || { version: 1, items: {} };
    all.items = all.items || {};
    const before = all.items[id];
    all.items[id] = { version: pl.latest, at: new Date().toISOString(), parts: Object.fromEntries(picked.filter(p => p.action !== 'skip').map(p => [p.key, p.target])) };
    writeJson(takenFile(root), all);
    const conflicts = parts.flatMap(p => p.conflicts);
    // a prompt that came in gets its files for Claude and Copilot, so every AI finds it (lib/prompts.js)
    if (!conflicts.length && picked.some(p => p.kind === 'prompts' && p.action !== 'skip')) {
      try { const r = require('./prompts').sync(root); touched.push(...[...r.written, ...r.removed].map(f => slash(path.relative(root, f)))); } catch { /* the next sync writes them */ }
    }
    // a picture goes where this project keeps pictures of that kind (lib/puzzle-icon.js)
    if (!conflicts.length) touched.push(...require('./puzzle-icon').adopt(root));
    const memo = slash(path.relative(root, takenFile(root)));
    let commit = '';
    if (!conflicts.length && hasGit) {
      // a media folder only when there is one (here or in git): git refuses a path that matches nothing
      const along = touched.filter(t => fs.existsSync(path.join(root, t)) || tryGit(root, ['ls-files', '--', t]));
      git(root, ['add', '-A', '--', ...along, memo]);
      const n = picked.filter(p => p.action !== 'skip').length;
      const from = opts.source && opts.source.from === 'file' ? 'aus Datei' : 'aus trinity-internal';
      const msg = `trinity: ${pl.item.name} v${pl.latest} ${from} ${before ? 'aktualisiert' : 'übernommen'}${suite ? ` (${n} Teile)` : ''}`;
      if (tryGit(root, ['diff', '--cached', '--name-only', '--', ...along, memo])) {
        git(root, ['commit', '-q', '-m', require('./puzzle-rules').ownCommit(root, msg), '--', ...along, memo]);
        commit = tryGit(root, ['rev-parse', '--short', 'HEAD']);
      }
    }
    // the platform counts it (what git cannot know); a failure here changes nothing in the project, the event waits
    const project = platform.projectId(platform.local(root).repo);
    const counted = project && !(opts.source && opts.source.from === 'file') ? await count(root, { type: before ? 'updated' : 'taken', item: id, version: pl.latest, project }) : false;
    return { ok: true, version: pl.latest, commit, parts, counted, ...(conflicts.length ? { conflicts } : {}) };
  } finally { fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 3 }); }
}

/** What this project has taken over, for "Update auf vN" on the cards. */
const taken = root => takenAll(root);

/**
 * The text files of each part of the latest version, for reading (Übernehmen mit KI): { [key]: [{ rel, text }] }.
 * Binary files are left out, each file is cut at `max` characters. The clone is removed again.
 */
async function contents(root, id, latest, { max = 6000 } = {}) {
  const build = path.join(root, '.cache', 'platform');
  fs.mkdirSync(build, { recursive: true });
  const tmp = fs.mkdtempSync(path.join(build, 'read-'));
  try {
    const b = await raw(root, 'GET', `/items/${id}/versions/${latest}/bundle`);
    if (b.status !== 200) return { error: why(b.status) };
    fs.writeFileSync(path.join(tmp, 'v.bundle'), b.buf);
    const clone = path.join(tmp, 'chain');
    git(tmp, ['clone', '-q', '--bare', path.join(tmp, 'v.bundle'), clone]);
    const kind = id.split('/')[0];
    const item = jsonOf((await raw(root, 'GET', '/items/' + id)).buf) || {};
    const keys = kind === 'suites' ? (item.parts || []).map(p => `${p.kind}/${p.name}`) : [id];
    const out = {};
    for (const key of keys) {
      out[key] = filesAt(clone, `v${latest}`, kind === 'suites' ? key : '')
        .filter(f => !f.text.includes(0) && !f.rel.startsWith('media/'))
        .map(f => ({ rel: f.rel, text: f.text.toString('utf8').slice(0, max) }));
    }
    return { files: out };
  } finally { fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 3 }); }
}

module.exports = { plan, take, taken, resolve, contents, safeTarget, applyEntry, flushEvents, raw, why, filesAt, merge3, ACTIONS: { free: ['add', 'skip'], exists: ['merge', 'replace', 'skip'], taken: ['update', 'replace', 'skip'] } };
