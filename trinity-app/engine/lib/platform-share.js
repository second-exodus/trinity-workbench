'use strict';

/**
 * platform-share — K2 in the workbench: what this project can share, how far each item is, and sending a version.
 *
 *   shareable(root)            { source, groups: [{ area, kinds: [{ kind, items: [Entry] }] }], topics }
 *                              Entry: { kind, name, title, description, scope, path, defaultPath, uses?, state,
 *                                       version?, uncommitted? } — only what belongs to the project (nothing
 *                                       Trinity ships), state new | shared | changed (since the version shared from here)
 *   submit(root, input)        input { mode: 'single', items: [{ kind, name }], topic }
 *                                    { mode: 'suite', title, description, topic, items: [{ kind, name }] }
 *                                    { mode: 'template', …suite, answers: [keys] }: a Setup-Vorlage (lib/setup-template.js),
 *                                      a suite with the setup answers as part setup/<name> and template: true (1.21)
 *                              → { results: [{ id, ok, state?, version?, error? }] }
 *
 * A version is one git commit holding only the item (a suite: each part in <kind>/<name>/), its parent the latest
 * version on the platform, fetched as a bundle first. Only what is committed in the project goes along (git
 * ls-files), so the origin commit names exactly what was shared. Items kept as entries of a shared file (pages,
 * tools) travel as <name>.json; taking them over (K4) puts the entry back into the file named by the default path.
 * A page names its widgets: sharing it as a suite takes them along (uses).
 *
 * The build happens in <root>/.cache/platform/build-* and is removed after each submission. What was shared from
 * here is remembered in <root>/.cache/platform/shared.json ({ id: { version, hash } }) for "changed since vN".
 */

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const { execFileSync } = require('node:child_process');
const paths = require('./paths').paths;
const platform = require('./platform');

// what can be shared, by area, in the order of the share screen (the puzzle ids, as in the contract 1.7)
const AREAS = [
  ['brain', ['areas', 'blueprints', 'rules', 'rule-templates', 'conventions', 'skills', 'prompts', 'agents', 'agent-roles', 'hooks', 'workflows', 'mcp']],
  ['memory', ['docs', 'modules', 'task-types', 'checklists', 'assets']],
  ['workbench', ['pages', 'widgets', 'themes', 'tools', 'windows', 'call-ext']],
];
const NAME = /^[a-z0-9][a-z0-9-]*$/;
const slug = s => String(s || '').toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '').replace(/ß/g, 'ss').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60);
const home = () => process.env.TRINITY_HOME || path.join(os.homedir(), '.trinity');
const readJson = (f, d = null) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return d; } };

function git(cwd, args, opts = {}) {
  return execFileSync('git', args, { cwd, stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 64 * 1024 * 1024, ...opts }).toString().trim();
}
const tryGit = (cwd, args) => { try { return git(cwd, args); } catch { return ''; } };

// a path below the brain or the memory as {brain}/… or {memory}/…; '' when it is neither
function placeholder(root, abs) {
  const p = paths(root);
  for (const [name, dir] of [['brain', p.brainDir], ['memory', p.memoryDir]]) {
    const rel = path.relative(dir, abs);
    if (rel && !rel.startsWith('..') && !path.isAbsolute(rel)) return `{${name}}/` + rel.split(path.sep).join('/');
  }
  return '';
}

/**
 * One item of a puzzle as something to share: where it lies and where it goes by default, or null when it is not the
 * project's own (shipped by Trinity, from an area, built in) or cannot travel as a folder, file or entry.
 */
function source(root, kind, x) {
  const p = paths(root);
  const appDir = path.resolve(p.appDir);
  const fileAbs = x.file ? path.resolve(root, x.file) : '';
  // origin 'engine' (skills) is no sign: where the delivery is the brain itself every skill says so; what Trinity
  // delivered into the brain is told by .delivered.json instead (deliveredUnchanged below)
  const shipped = (fileAbs && fileAbs.startsWith(appDir + path.sep)) || ['trinity', 'area', 'ref'].includes(x.origin) || x.builtIn || x.builtin || x.ref || ['app', 'default'].includes(x.scope);
  if (shipped) return null;
  // a document is named by its place below docs/ (wissen/glossar.md → wissen-glossar), not by the whole path
  const docsRel = kind === 'docs' ? path.relative(path.join(p.memoryDir, 'docs'), path.resolve(root, String(x.id || ''))) : '';
  const name = docsRel && !docsRel.startsWith('..') && !path.isAbsolute(docsRel)
    ? slug(docsRel.split(path.sep).join('-').replace(/\.(md|markdown|txt)$/i, ''))
    : slug(String(x.id || '').split('/').pop() === x.id ? x.id : String(x.id).replace(/\//g, '-'));
  if (!NAME.test(name)) return null;
  const base = { kind, name, title: x.name || x.title || x.id, description: x.description || '', scope: x.scope === 'me' || x.for === 'me' ? 'me' : 'team' };

  // an extension of calls travels as its folder (ext.json, ext.html); the program's own stay home (contract 1.31)
  if (kind === 'call-ext') {
    if (x.for === 'app') return null;
    const L = require('./call-ext');
    const dir = path.join(base.scope === 'me' ? L.meDir(root) : L.teamDir(root), name);
    return fs.existsSync(dir) ? { ...base, form: 'dir', abs: dir, defaultPath: `{memory}/trinity/call-ext/${name}` } : null;
  }
  if (kind === 'widgets') {
    const dir = x.scope === 'me' ? path.join(root, '.cache', 'overview-blocks', x.id) : path.join(p.memoryDir, 'overview', 'blocks', x.id);
    return fs.existsSync(dir) ? { ...base, form: 'dir', abs: dir, defaultPath: `{memory}/overview/blocks/${name}` } : null;
  }
  if (kind === 'themes') {
    const [scope, id] = String(x.id).includes('/') ? String(x.id).split('/') : [x.scope || 'team', x.id];
    const file = scope === 'me' ? path.join(home(), 'themes', id + '.json') : path.join(p.themesDir || path.join(p.brainDir, 'themes'), id + '.json');
    return fs.existsSync(file) ? { ...base, name: slug(id), scope: scope === 'me' ? 'me' : 'team', form: 'file', abs: file, defaultPath: `{brain}/themes/${slug(id)}.json` } : null;
  }
  if (kind === 'pages') {
    const file = x.scope === 'me' ? path.join(root, '.cache', 'overview-me.json') : path.join(p.memoryDir, 'overview', 'pages.json');
    const page = ((readJson(file, {}) || {}).pages || []).find(pg => pg.id === x.id);
    if (!page) return null;
    const uses = [...new Set((page.items || []).filter(i => i && i.type === 'code' && i.block).map(i => i.block))];
    return { ...base, form: 'entry', abs: file, entry: page, defaultPath: '{memory}/overview/pages.json', uses: uses.map(b => ({ kind: 'widgets', name: slug(b) })) };
  }
  if (kind === 'tools') {
    const cfg = readJson(path.join(p.memoryDir, 'project', 'config.json'), {}) || {};
    const file = base.scope === 'me' ? path.join(home(), 'tools.json') : path.resolve(root, (cfg.tools && cfg.tools.file) || path.join(p.brainDir, 'tools', 'tools.json'));
    const all = readJson(file, []);
    const tool = (Array.isArray(all) ? all : (all && all.tools) || []).find(t => t.id === x.id);
    return tool ? { ...base, form: 'entry', abs: file, entry: tool, defaultPath: '{brain}/tools/tools.json' } : null;
  }
  // a window travels as its file; an own page or widget it shows goes along as a suite part (contract 1.15)
  if (kind === 'windows') {
    if (!fileAbs || !fs.existsSync(fileAbs)) return null;
    const s = x.shows || {};
    return { ...base, form: 'file', abs: fileAbs, defaultPath: `{brain}/windows/${name}.json`, ...((s.kind === 'page' || s.kind === 'widget') && s.id ? { uses: [{ kind: 'widgets', name: slug(s.id) }] } : {}) };
  }
  if (!fileAbs || !fs.existsSync(fileAbs)) return null;
  // an entry file in a folder of its own (SKILL.md, RULES.md, HOOK.md …) travels with its folder, anything else alone
  const dir = path.dirname(fileAbs);
  const ownFolder = (['areas', 'blueprints'].includes(kind) || /^[A-Z][A-Z-]*\.md$/.test(path.basename(fileAbs))) && path.basename(dir) === String(x.id).split('/').pop();
  const abs = ownFolder ? dir : fileAbs;
  const defaultPath = placeholder(root, abs);
  if (!defaultPath || deliveredUnchanged(root, abs)) return null;
  // Thema B: an area takes along what it is made of — its puzzles and its own blueprint (only what this project has)
  if (kind === 'areas') {
    const a = require('./areas').one(root, String(x.id));
    const uses = a ? [...a.puzzles.filter(q => q.exists).map(q => ({ kind: q.kind, name: slug(q.id) })), ...(a.blueprint && a.blueprint.origin === 'own' ? [{ kind: 'blueprints', name: a.blueprint.id }] : [])] : [];
    return { ...base, form: 'dir', abs, defaultPath, ...(uses.length ? { uses } : {}),
      ...(a?.blueprintDraft && !a.localBlueprint ? { draftInBlueprint: true } : {}) };
  }
  return { ...base, form: ownFolder ? 'dir' : 'file', abs, defaultPath };
}

// 1.40: the links of a puzzle travel along: the head key links of its main file (SKILL.md, AGENT.md …, or the file itself)
function linksOfSrc(src) {
  try {
    let file = src.abs;
    if (src.form === 'dir') {
      const names = fs.readdirSync(src.abs);
      const main = src.kind === 'areas' ? ['area.md', 'BEREICH.md'].find(n => names.includes(n))
        : src.kind === 'blueprints' ? ['blueprint.md', 'BLAUPAUSE.md'].find(n => names.includes(n))
          : names.find(n => /^[A-Z][A-Z-]*\.md$/.test(n) && !/^README\.md$/i.test(n));
      if (!main) return [];
      file = path.join(src.abs, main);
    }
    else if (src.form !== 'file' || !/\.md$/i.test(file)) return [];
    return require('./skill-frontmatter').linksOfText(fs.readFileSync(file, 'utf8'));
  } catch { return []; }
}

// Trinity's delivery in the brain (lib/library.js): an item whose files all came that way and are unchanged is
// Trinity's, not the project's; changed here, it is the project's own
function deliveredUnchanged(root, abs) {
  const { delivered } = require('./library');
  const brain = paths(root).brainDir;
  const known = delivered(root);
  const files = [];
  const walk = a => { const st = fs.statSync(a); if (st.isDirectory()) for (const e of fs.readdirSync(a)) walk(path.join(a, e)); else files.push(a); };
  try { walk(abs); } catch { return false; }
  const hash = f => crypto.createHash('sha1').update(fs.readFileSync(f, 'utf8').replace(/\r\n/g, '\n')).digest('hex');
  return files.length > 0 && files.every(f => {
    const rel = path.relative(brain, f).split(path.sep).join('/');
    return known[rel] && known[rel] === hash(f);
  });
}

/** One item of this project by kind and name, the way the share screen lists it; null when it is not shareable. */
function find(root, { kind, name }) {
  const got = require('./puzzles').get(root, kind);
  if (!got.puzzle) return null;
  let list = [];
  try { list = got.puzzle.list(root) || []; } catch { return null; }
  return list.map(x => source(root, kind, x)).find(s => s && s.name === name) || null;
}

// A1: where an item keeps its pictures and videos — media/ in its own folder; next to a single file or a shared file
// (pages, tools) a folder of its own, media/<name>/. In a version they always lie in media/ at the item's root.
const mediaDir = src => (src.form === 'dir' ? path.join(src.abs, 'media') : path.join(path.dirname(src.abs), 'media', src.name));

// the files of an item as committed: [{ rel (inside the item), abs }]; an entry has none of its own (it is written
// out), a single file or an entry brings its media/<name>/ as media/
function trackedFiles(top, src) {
  const listed = rel => tryGit(top, ['ls-files', '-z', '--', rel]).split('\0').filter(Boolean);
  const media = src.form === 'dir' ? [] : (() => {
    const rel = path.relative(top, mediaDir(src)).split(path.sep).join('/');
    return fs.existsSync(mediaDir(src)) ? listed(rel).map(f => ({ rel: 'media/' + path.posix.relative(rel, f), abs: path.join(top, f) })) : [];
  })();
  // previews are made fresh when sharing (thumbsOf): one lying in the project never goes along
  const fresh = f => !THUMB_DIR.test(f.rel) && (src.kind !== 'areas' ||
    (f.rel !== require('./areas').DRAFT && !(src.draftInBlueprint && f.rel === require('./blueprints').FILE)));
  const icon = iconFile(top, src, listed);
  if (src.form === 'entry') return media.concat(icon).filter(fresh);
  const rel = path.relative(top, src.abs).split(path.sep).join('/');
  return listed(rel).map(f => ({ rel: src.form === 'dir' ? path.posix.relative(rel, f) : path.posix.basename(f), abs: path.join(top, f) })).concat(media, icon).filter(f => fresh(f) && !isStrayIcon(f, icon));
}

// the puzzle's small picture when it lies outside the item's media folder (a folder set in Einstellungen, a puzzle Trinity
// may not write beside): it goes into the version as media/icon.<ext> all the same, if it is committed
function iconFile(top, src, listed) {
  const got = require('./puzzle-icon').ofSource(top, src);
  if (!got) return [];
  const inMedia = path.relative(mediaDir(src), got.abs);
  if (!inMedia.startsWith('..') && !path.isAbsolute(inMedia)) return [];
  return listed(path.relative(top, got.abs).split(path.sep).join('/')).length ? [{ rel: `media/icon.${got.ext}`, abs: got.abs }] : [];
}
// an older icon file of another type beside the one that counts must not travel
const isStrayIcon = (f, icon) => icon.length > 0 && /^media\/icon\./.test(f.rel) && f !== icon[0];

// 1.19: the small previews the browser drew when sharing ({ [file name]: { ext, data (base64) } }), checked: only for a
// picture or video the item has, webp or jpeg by its first bytes, at most THUMB_KB. They go into the version as
// media/.thumbs/<file>.<ext> and never into the project.
const THUMB_DIR = /(^|\/)media\/\.thumbs\//;
const THUMB_KB = 300;
const isThumb = (buf, ext) => (ext === 'webp' ? buf.length > 12 && buf.toString('latin1', 0, 4) === 'RIFF' && buf.toString('latin1', 8, 12) === 'WEBP' : buf.length > 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff);
function thumbsOf(root, src, given) {
  if (!given || typeof given !== 'object') return [];
  const names = new Set(require('./platform-media').list(root, src).map(m => m.name));
  const out = [];
  for (const [name, t] of Object.entries(given)) {
    if (!names.has(name) || !t || !['webp', 'jpg'].includes(t.ext) || typeof t.data !== 'string') continue;
    const buf = Buffer.from(t.data, 'base64');
    if (buf.length <= THUMB_KB * 1024 && isThumb(buf, t.ext)) out.push({ rel: `media/.thumbs/${name}.${t.ext}`, buf });
  }
  return out;
}
// changes not yet committed (an entry counts its whole file; pictures and videos count too)
const uncommitted = (top, src) => !!tryGit(top, ['status', '--porcelain', '--', path.relative(top, src.abs)])
  || (src.form !== 'dir' && fs.existsSync(mediaDir(src)) && !!tryGit(top, ['status', '--porcelain', '--', path.relative(top, mediaDir(src))]));

const isChecklistText = (src, f) => src.kind === 'checklists' && f.rel === require('./checklists').FILE;

// a hash of what would be shared, to tell "changed since vN" later
function hashOf(top, src) {
  const h = crypto.createHash('sha1');
  if (src.form === 'entry') h.update(JSON.stringify(src.entry));
  // a tick or a note is no change of what is shared: a Checklist counts as its template
  for (const f of trackedFiles(top, src)) { if (/^media\/icon\./.test(f.rel)) continue; h.update(f.rel); h.update(isChecklistText(src, f) ? require('./checklists').template(fs.readFileSync(f.abs, 'utf8')) : fs.readFileSync(f.abs)); }
  return h.digest('hex');
}

const sharedFile = root => path.join(root, '.cache', 'platform', 'shared.json');

/** Everything the project could share, with its state. */
async function shareable(root) {
  const puzzles = require('./puzzles');
  const top = root;   // git runs in the project folder; paths relative to it (the repo may be above it)
  const me = platform.local(root);
  const id = platform.projectId(me.repo);
  const remote = id ? await platform.items(root, { project: id }) : { items: [], source: '' };
  const onPlatform = new Map((remote.items || []).map(i => [i.id, i]));
  const memo = readJson(sharedFile(root), {}) || {};
  // Baseline (lib/basis.js): what each part fills, and every standard to mark by hand for a suite
  const basis = require('./basis');
  const bl = basis.forShare(root, require('./i18n').resolveLang(root));
  const groups = AREAS.map(([area, kinds]) => ({
    area,
    kinds: kinds.map(kind => {
      const got = puzzles.get(root, kind);
      let list = [];
      try { list = got.puzzle ? got.puzzle.list(root) || [] : []; } catch { list = []; }
      const items = list.map(x => source(root, kind, x)).filter(Boolean).map(src => {
        const itemId = `${kind}/${src.name}`;
        const there = onPlatform.get(itemId);
        const mine = memo[itemId];
        const state = !there ? 'new' : mine && mine.hash !== hashOf(top, src) ? 'changed' : 'shared';
        const { abs, entry, form, ...shown } = src;
        const pics = require('./platform-media').list(root, src);
        const fills = basis.fillsOf({ kind, name: src.name, title: src.title, path: src.defaultPath }, bl.stds).map(f => f.id);
        return { ...shown, id: itemId, state, ...(fills.length ? { fills } : {}), ...(there ? { version: there.latest } : {}), ...(mine && there ? { sharedVersion: mine.version } : {}), uncommitted: uncommitted(top, src), ...(pics.length ? { media: pics } : {}), ...iconState(root, src, there) };
      });
      return { kind, items };
    }).filter(k => k.items.length),
  })).filter(g => g.kinds.length);
  // PROTOTYPE: what this project took from the internal (taken.json) and changed: its place in the internal, so the
  // card can say „aus Kundenportal übernommen, v2“ and what sharing does (the next version of the same puzzle)
  const takenAll = (readJson(path.join(paths(root).memoryDir, 'project', 'taken.json'), {}) || {}).items || {};
  const tk = groups.flatMap(g => g.kinds.flatMap(k => k.items)).filter(i => takenAll[i.id]);
  if (tk.length) {
    let names = {};
    try { const pr = await platform.callAs(root, 'GET', '/projects'); names = Object.fromEntries(((pr.body && (pr.body.projects || pr.body)) || []).map(x => [x.id, x.name])); } catch { /* names stay ids */ }
    for (const i of tk) {
      const g = await raw(root, 'GET', '/items/' + i.id);
      const it = g.status === 200 ? jsonOf(g.buf) || {} : {};
      i.taken = { version: takenAll[i.id].version, latest: it.latest || takenAll[i.id].version, project: it.project || '', projectName: names[it.project] || it.project || '', topic: it.topic || '' };
      i.state = 'taken';
    }
  }
  // a Setup-Vorlage: what the setup answers of this project hold, and what it ticks by default
  const tpl = require('./setup-template');
  for (const g of groups) for (const k of g.kinds) for (const i of k.items) i.template = tpl.picked(i);
  return { source: remote.source, project: id, topics: me.topics || [], groups, baseline: bl.standards, setup: tpl.summary(tpl.answers(root)), error: remote.error };
}

// the small picture of an item here, and whether it differs from the one its card shows on the platform
function iconState(root, src, there) {
  const got = require('./puzzle-icon').ofSource(root, src);
  const hash = got ? crypto.createHash('sha256').update(fs.readFileSync(got.abs)).digest('hex') : '';
  const theirs = (there && there.icon && there.icon.hash) || '';
  return { ...(got ? { icon: { v: got.v, ext: got.ext, path: got.path } } : {}), ...(there && hash !== theirs ? { iconChanged: true } : {}) };
}

/** „Bild aktualisieren“: only the picture of a card, no new version (1.23). */
async function pushIcon(root, { kind, name } = {}) {
  const src = find(root, { kind: String(kind), name: String(name) });
  if (!src) return { ok: false, error: 'missing' };
  const got = require('./puzzle-icon').ofSource(root, src);
  const id = `${src.kind}/${src.name}`;
  if (!got) { const r = await platform.iconDelete(root, id); return r.status === 204 ? { ok: true, removed: true } : { ok: false, error: (r.body && r.body.error) || 'server' }; }
  const r = await platform.iconPut(root, id, require('./puzzle-icon').MIME[got.ext], fs.readFileSync(got.abs).toString('base64'));
  return r.status === 200 ? { ok: true, icon: r.body && r.body.icon } : { ok: false, error: (r.body && r.body.error) || 'server', details: r.body && r.body.details };
}

// ── submitting ──────────────────────────────────────────────────────────────────────────────────────────────────

async function raw(root, method, p, body) {
  const { url } = platform.connection(root);
  const key = require('./sharing').loadPersonalSettings(root).platformKey;
  try {
    const r = await fetch(url + '/api/v1' + p, { method, headers: platform.headers(key), body, signal: AbortSignal.timeout(60000) });
    return { status: r.status, buf: Buffer.from(await r.arrayBuffer()) };
  } catch { return { status: 0, buf: Buffer.alloc(0) }; }
}
const jsonOf = buf => { try { return JSON.parse(buf.toString('utf8')); } catch { return null; } };

// write one item into the build folder, below `at` ('' = the root)
function place(top, src, dir, at) {
  const into = path.join(dir, at);
  fs.mkdirSync(into, { recursive: true });
  if (src.form === 'entry') fs.writeFileSync(path.join(into, src.name + '.json'), JSON.stringify(src.entry, null, 2) + '\n');
  for (const f of trackedFiles(top, src)) {
    fs.mkdirSync(path.dirname(path.join(into, f.rel)), { recursive: true });
    // a Checklist travels as its template: every point open, no task lines, no notes (lib/checklists.js template)
    if (isChecklistText(src, f)) fs.writeFileSync(path.join(into, f.rel), require('./checklists').template(fs.readFileSync(f.abs, 'utf8')));
    else fs.copyFileSync(f.abs, path.join(into, f.rel));
  }
}

/** One version of one item (single or suite) to the platform. */
async function send(root, top, { id, manifest, srcs }) {
  const got = await raw(root, 'GET', '/items/' + id);
  if (got.status !== 200 && got.status !== 404) return { id, ok: false, error: got.status === 0 ? 'unreachable' : got.status === 401 ? 'sign-in' : 'server' };
  const latest = got.status === 200 ? (jsonOf(got.buf) || {}).latest || 0 : 0;
  const build = path.join(root, '.cache', 'platform');
  fs.mkdirSync(build, { recursive: true });
  const dir = fs.mkdtempSync(path.join(build, 'build-'));
  try {
    const g = args => git(dir, args);
    g(['init', '-q', '-b', 'main']);
    g(['config', 'user.name', tryGit(top, ['config', 'user.name']) || 'Trinity']);
    g(['config', 'user.email', tryGit(top, ['config', 'user.email']) || 'trinity@localhost']);
    g(['config', 'core.autocrlf', 'false']);
    if (latest) {
      // the chain so far, so the new version follows the latest one
      const b = await raw(root, 'GET', `/items/${id}/versions/${latest}/bundle`);
      if (b.status !== 200) return { id, ok: false, error: 'server' };
      const bf = path.join(build, path.basename(dir) + '.in.bundle');
      fs.writeFileSync(bf, b.buf);
      try { g(['fetch', '-q', bf, `refs/tags/v${latest}:refs/tags/v${latest}`]); g(['reset', '-q', '--hard', `v${latest}`]); } finally { fs.rmSync(bf, { force: true }); }
      for (const e of fs.readdirSync(dir)) if (e !== '.git') fs.rmSync(path.join(dir, e), { recursive: true, force: true });
    }
    for (const s of srcs) {
      place(top, s.src, dir, s.at);
      for (const th of s.thumbs || []) { const f = path.join(dir, s.at, th.rel); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, th.buf); }
    }
    g(['add', '-A']);
    // a new preview alone is no new version
    if (latest && !tryGit(dir, ['status', '--porcelain', '--', '.', ':(exclude,glob)**/media/.thumbs/**', ':(exclude,glob)**/media/icon.*'])) return { id, ok: false, error: 'unchanged' };
    g(['commit', '-q', '-m', `${id} v${latest + 1}`]);
    const out = path.join(build, path.basename(dir) + '.bundle');
    try {
      g(['bundle', 'create', '-q', out, 'main', ...(latest ? [`^v${latest}`] : [])]);
      const form = new FormData();
      form.append('manifest', JSON.stringify({ ...manifest, parent: latest || null }));
      form.append('bundle', new Blob([fs.readFileSync(out)]), 'version.bundle');
      const r = await raw(root, 'POST', `/items/${id}/versions`, form);
      const body = jsonOf(r.buf) || {};
      if (r.status !== 201) return { id, ok: false, error: !r.status ? 'unreachable' : body.error || 'server' };
      return { id, ok: true, state: body.state, version: body.version };
    } finally { fs.rmSync(out, { force: true }); }
  } finally { fs.rmSync(dir, { recursive: true, force: true, maxRetries: 3 }); }
}

function remember(root, top, id, version, srcs) {
  const f = sharedFile(root);
  const memo = readJson(f, {}) || {};
  memo[id] = { version, hash: srcs.length === 1 ? hashOf(top, srcs[0].src) : '' };
  fs.mkdirSync(path.dirname(f), { recursive: true });
  fs.writeFileSync(f, JSON.stringify(memo, null, 2) + '\n');
}

async function submit(root, input = {}) {
  const { url } = platform.connection(root);
  if (!url) return { results: [], error: 'not-connected' };
  const puzzles = require('./puzzles');
  if (!tryGit(root, ['rev-parse', '--show-toplevel'])) return { results: [], error: 'no-git' };
  const top = root;
  const prefix = tryGit(root, ['rev-parse', '--show-prefix']);   // where the project folder sits in its repo
  const me = platform.local(root);
  const project = platform.projectId(me.repo);
  const commit = tryGit(top, ['rev-parse', '--short=12', 'HEAD']);
  if (!me.repo || !commit) return { results: [], error: 'no-repo' };
  // 1.37: only for single people (Puzzles schicken): no topic of one's own needed, it is not in the catalog
  const people = Array.isArray(input.people) ? [...new Set(input.people.map(String).filter(Boolean))].slice(0, 20) : [];
  const topic = String(input.topic || '').split('/').map(s => s.trim()).filter(Boolean).join('/') || (people.length ? 'direkt' : '');
  if (!topic) return { results: [], error: 'topic' };

  // the chosen items, found again the way the screen listed them
  const chosen = (input.items || []).map(i => ({ want: i, src: find(root, i) }));
  const missing = chosen.filter(c => !c.src);
  if (missing.length) return { results: missing.map(c => ({ id: `${c.want.kind}/${c.want.name}`, ok: false, error: 'missing' })) };
  const dirty = chosen.filter(c => uncommitted(top, c.src));
  if (dirty.length) return { results: dirty.map(c => ({ id: `${c.src.kind}/${c.src.name}`, ok: false, error: 'uncommitted' })) };
  const inRepo = abs => (prefix + path.relative(root, abs).split(path.sep).join('/')).replace(/\/$/, '') || '.';
  const origin = src => ({ repo: me.repo, ...(project ? { project } : {}), commit, path: inRepo(src.abs) });

  if (input.mode === 'suite' || input.mode === 'template') {
    const name = slug(input.title);
    if (!name || !chosen.length) return { results: [], error: 'suite' };
    const id = `suites/${name}`;
    // a template (lib/setup-template.js): the setup answers go along as one more part, written out, never from git
    const template = input.mode === 'template';
    if (template) chosen.push({ want: { kind: 'setup', name }, src: require('./setup-template').setupSource(root, name, input.answers) });
    const manifest = {
      kind: 'suites', name: String(input.title).trim(), topic, ...(input.description ? { description: String(input.description) } : {}),
      ...(template ? { template: true } : {}),
      origin: { repo: me.repo, ...(project ? { project } : {}), commit, path: inRepo(paths(root).brainDir) },
      parts: chosen.map(c => ({ kind: c.src.kind, name: c.src.name, ...(c.src.title !== c.src.name ? { title: String(c.src.title) } : {}), ...(c.src.description ? { description: c.src.description } : {}), path: c.src.defaultPath })),
    };
    // 1.16: the Baseline standards it fills, as ticked when sharing (what Trinity recognised, minus unticks, plus marks)
    if (Array.isArray(input.baseline)) {
      const known = new Set(require('./basis').all(root).map(s => s.id));
      manifest.baseline = [...new Set(input.baseline.map(String).filter(x => known.has(x)))];
    }
    const srcs = chosen.map(c => ({ src: c.src, at: `${c.src.kind}/${c.src.name}`, thumbs: thumbsOf(root, c.src, (input.thumbs || {})[`${c.src.kind}/${c.src.name}`]) }));
    const r = await send(root, top, { id, manifest, srcs });
    if (r.ok) { remember(root, top, id, r.version, srcs); require('./basis').freshSuites(); }
    return { results: [r] };
  }

  const results = [];
  for (const c of chosen) {
    const id = `${c.src.kind}/${c.src.name}`;
    const links = linksOfSrc(c.src);
    const manifest = { kind: c.src.kind, name: String(c.src.title || c.src.name), topic, ...(c.src.description ? { description: c.src.description } : {}), origin: origin(c.src), path: c.src.defaultPath, ...(links.length ? { links } : {}), ...(people.length ? { people } : {}) };
    const srcs = [{ src: c.src, at: '', thumbs: thumbsOf(root, c.src, (input.thumbs || {})[id]) }];
    const r = await send(root, top, { id, manifest, srcs });
    if (r.ok) remember(root, top, id, r.version, srcs);
    results.push(r);
  }
  return { results };
}

/** The check before submitting, on the files of what is chosen. The server runs it again on what arrives. */
function check(root, items) {
  const inhalt = require('../../plattform-vertrag/inhalt-pruefen.js');
  const findings = [];
  const seen = new Set();
  const look = (abs, name) => {
    let st; try { st = fs.statSync(abs); } catch { return; }
    if (st.isDirectory()) { for (const e of fs.readdirSync(abs)) if (e !== 'media' && e !== '.git') look(path.join(abs, e), name + '/' + e); return; }
    if (seen.has(abs) || st.size > inhalt.MAX_BYTES) return;
    seen.add(abs);
    findings.push(...inhalt.scanText(name, inhalt.textOf(fs.readFileSync(abs))));
  };
  let files = 0;
  for (const i of Array.isArray(items) ? items : []) {
    const src = find(root, i);
    if (!src) continue;
    look(src.abs, `${src.kind}/${src.name}`);
  }
  files = seen.size;
  return { ok: true, files, findings: findings.slice(0, 50) };
}

module.exports = { check, shareable, submit, source, find, mediaDir, place, uncommitted, pushIcon, AREAS, slug };
