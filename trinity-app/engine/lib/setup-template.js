'use strict';

/**
 * setup-vorlage — a whole setup as one template, to build a project again (design entwicklung/design/setup-vorlage.html,
 * docs/setup-vorlage.md).
 *
 *   answers(root, keys?)          the setup answers of this project: { format, version, projectAreas, map, basis, kern,
 *                                 puzzleRules, assets, language } (keys pick which: ANSWERS); never name, team, analysis
 *   summary(answers)              what they hold, counted, for the screens: { areas, map, basis, kernOff, rules, assets, language }
 *   picked(item)                  is a shareable item ticked by default in a template? (modules, assets and the project
 *                                 description describe the old project: they are offered, not ticked)
 *   setupSource(root, name, keys) the setup part as a share source (platform-share.js: an entry setup/<name>/<name>.json)
 *   exportFile(root, input)       { title, description, items: [{ kind, name }], answers: [keys] } → { ok, file, name, bytes }
 *                                 a .trinity-template file: a git bundle (tag v1) with the parts in <kind>/<name>/ and
 *                                 template.json (the item) at its root, the same shape as a version on trinity-internal
 *   templates(root)               the templates on trinity-internal (suites with template: true, contract 1.21)
 *   load(root, { id } | { data }) a template from trinity-internal or a file (base64) into .cache/templates
 *                                 → { ok, token, from, item, answers, summary }
 *   take(root, token)             its parts into this project (platform-take with the bundle as source; the setup run)
 *
 * Only what is committed goes along, as with every share. Keys, .env files and AI connections never travel: they are
 * not puzzles and not answers.
 */

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const { execFileSync } = require('node:child_process');
const { paths } = require('./paths.js');

const FORMAT = 'trinity-setup-vorlage';
const ANSWERS = ['areas', 'map', 'basis', 'kern', 'rules', 'assets', 'language'];
const EXT = '.trinity-template';
const TOKEN = /^[a-f0-9]{16}$/;
const MAX_MB = 200;

const readJson = (f, d = null) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return d; } };
const git = (cwd, args, opts = {}) => execFileSync('git', args, { cwd, stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 256 * 1024 * 1024, ...opts }).toString().trim();
const tryGit = (cwd, args) => { try { return git(cwd, args); } catch { return ''; } };
const cacheDir = root => require('./storage-location').directory(root, 'templates', path.join(root, '.cache'));

// ── the answers ─────────────────────────────────────────────────────────────────────────────────────────────────

function answers(root, keys = ANSWERS) {
  const want = new Set((Array.isArray(keys) ? keys : ANSWERS).filter(k => ANSWERS.includes(k)));
  const p = paths(root);
  const cfg = readJson(p.projectConfigFile, {}) || {};
  const out = { format: FORMAT, version: 1 };
  if (want.has('areas')) out.projectAreas = Array.isArray(cfg.areas) ? cfg.areas.filter(a => typeof a === 'string') : [];
  if (want.has('map')) { const m = require('./puzzle-map').read(root); if (m) out.map = m; }
  if (want.has('basis')) {
    const b = readJson(path.join(p.projectDir, 'basis.json'), {}) || {};
    const choices = { ...(b.choices || {}) };
    // „Aus Suite“ travels the way the setup slide sends it: suite:<suites/name>
    for (const [id, s] of Object.entries(b.suites || {})) if (choices[id] === 'suite') choices[id] = 'suite:' + s;
    out.basis = choices;
  }
  if (want.has('kern')) {
    const k = require('./core');
    out.kern = Object.fromEntries(k.suite().parts.filter(x => !x.fixed).map(x => [x.key, k.isOn(root, x.key)]));
  }
  if (want.has('rules')) out.puzzleRules = { ...require('./puzzle-rules').chosen(root) };
  // the asset rules of the team (types, rules, hosts …); a person's own rules stay with the person
  if (want.has('assets') && cfg.assets && typeof cfg.assets === 'object') out.assets = cfg.assets;
  if (want.has('language') && typeof cfg.language === 'string' && cfg.language) out.language = cfg.language;
  return out;
}

/** What the answers hold, counted (null where a key is not in them). */
function summary(a = {}) {
  const k = a.kern || {};
  return {
    areas: Array.isArray(a.projectAreas) ? a.projectAreas : null,
    map: a.map && a.map.puzzles ? Object.keys(a.map.puzzles).length : null,
    basis: a.basis ? Object.keys(a.basis).length : null,
    kernOff: a.kern ? Object.values(k).filter(v => !v).length : null,
    rules: a.puzzleRules ? Object.keys(a.puzzleRules).length : null,
    assets: a.assets ? ((a.assets.rules || []).length + Object.keys(a.assets.types || {}).length + (a.assets.hosts || []).length) : null,
    language: a.language || null,
  };
}

/** Ticked by default in a template: everything but what describes the old project (Module, Asset-Dateien, PROJECT.md). */
function picked(item) {
  if (!item || item.uncommitted) return false;
  if (item.kind === 'modules' || item.kind === 'assets') return false;
  if (item.kind === 'docs' && /^project-project$/.test(item.name)) return false;
  return true;
}

/** The setup part of a template as a source for platform-share.js: an entry, written as setup/<name>/<name>.json. */
function setupSource(root, name, keys) {
  return {
    kind: 'setup', name, title: 'Setup', description: '', scope: 'team', form: 'entry',
    // no file of its own: the entry is written out; the media folder next to it never exists
    abs: path.join(root, '.cache', 'platform', 'setup-part', name + '.json'),
    entry: answers(root, keys), defaultPath: '{memory}/project/setup-template.json',
  };
}

// ── as a file ───────────────────────────────────────────────────────────────────────────────────────────────────

/** The template as a file: a git bundle with tag v1, the parts in <kind>/<name>/, template.json at the root. */
async function exportFile(root, input = {}) {
  const share = require('./platform-share');
  const name = share.slug(input.title);
  if (!name) return { ok: false, error: 'suite' };
  if (!tryGit(root, ['rev-parse', '--show-toplevel'])) return { ok: false, error: 'no-git' };
  const chosen = (input.items || []).map(i => ({ want: i, src: share.find(root, i) }));
  const missing = chosen.filter(c => !c.src);
  if (missing.length) return { ok: false, error: 'missing', items: missing.map(c => `${c.want.kind}/${c.want.name}`) };
  const dirty = chosen.filter(c => share.uncommitted(root, c.src));
  if (dirty.length) return { ok: false, error: 'uncommitted', items: dirty.map(c => `${c.src.kind}/${c.src.name}`) };
  const setup = setupSource(root, name, input.answers);
  const all = [...chosen.map(c => c.src), setup];
  const item = {
    id: `suites/${name}`, kind: 'suites', name: String(input.title).trim(), template: true, latest: 1,
    ...(input.description ? { description: String(input.description) } : {}),
    ...(input.topic ? { topic: String(input.topic) } : {}),
    parts: all.map(s => ({ kind: s.kind, name: s.name, ...(s.title && s.title !== s.name ? { title: String(s.title) } : {}), ...(s.description ? { description: s.description } : {}), path: s.defaultPath })),
    origin: { project: path.basename(paths(root).host), commit: tryGit(root, ['rev-parse', '--short=12', 'HEAD']), at: new Date().toISOString() },
  };
  fs.mkdirSync(cacheDir(root), { recursive: true });
  const dir = fs.mkdtempSync(path.join(cacheDir(root), 'build-'));
  try {
    const g = args => git(dir, args);
    g(['init', '-q', '-b', 'main']);
    g(['config', 'user.name', tryGit(root, ['config', 'user.name']) || 'Trinity']);
    g(['config', 'user.email', tryGit(root, ['config', 'user.email']) || 'trinity@localhost']);
    g(['config', 'core.autocrlf', 'false']);
    for (const s of all) share.place(root, s, dir, `${s.kind}/${s.name}`);
    fs.writeFileSync(path.join(dir, 'template.json'), JSON.stringify({ format: FORMAT, version: 1, item }, null, 2) + '\n');
    g(['add', '-A']);
    g(['commit', '-q', '-m', `${item.id} v1`]);
    g(['tag', 'v1']);
    const out = path.join(cacheDir(root), name + EXT);
    g(['bundle', 'create', '-q', out, 'main', 'v1']);
    return { ok: true, file: out, name: name + EXT, bytes: fs.statSync(out).size, parts: all.length };
  } finally { fs.rmSync(dir, { recursive: true, force: true, maxRetries: 3 }); }
}

// ── reading one ─────────────────────────────────────────────────────────────────────────────────────────────────

/** The templates on trinity-internal: suites marked template (1.21). Without a connection: none. */
async function templates(root) {
  const platform = require('./platform');
  if (!platform.connection(root).url) return { connected: false, items: [] };
  const r = await platform.items(root, { kind: 'suites' });
  return { connected: !r.error, items: (r.items || []).filter(i => i.template), ...(r.error ? { error: r.error } : {}) };
}

// clone a bundle and read: the item (from template.json, or given), the newest tag, the setup answers
function readBundle(buf, given) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'trinity-template-'));
  try {
    const bf = path.join(tmp, 'v.bundle');
    fs.writeFileSync(bf, buf);
    if (!tryGit(tmp, ['bundle', 'list-heads', bf])) return { error: 'invalid' };
    const clone = path.join(tmp, 'chain');
    git(tmp, ['clone', '-q', '--bare', bf, clone]);
    const tags = tryGit(clone, ['tag', '--list', 'v*']).split(/\r?\n/).map(t => Number(t.slice(1))).filter(n => n > 0);
    const latest = given ? given.latest : Math.max(0, ...tags);
    if (!latest || !tags.includes(latest)) return { error: 'invalid' };
    let item = given;
    if (!item) {
      const doc = (() => { try { return JSON.parse(tryGit(clone, ['show', `v${latest}:template.json`]) || git(clone, ['show', `v${latest}:vorlage.json`])); } catch { return null; } })();
      if (!doc || doc.format !== FORMAT || !doc.item) return { error: 'invalid' };
      item = doc.item;
    }
    const part = (item.parts || []).find(x => x.kind === 'setup');
    if (!part) return { error: 'no-setup' };
    let a = null;
    try { a = JSON.parse(git(clone, ['show', `v${latest}:setup/${part.name}/${part.name}.json`])); } catch { a = null; }
    if (!a || a.format !== FORMAT) return { error: 'invalid' };
    return { item: { ...item, latest }, answers: a };
  } finally { fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 3 }); }
}

/** A template from trinity-internal ({ id }) or a file ({ data: base64 }) — kept in .cache/templates/<token>. */
async function load(root, input = {}) {
  let buf, given = null, from;
  if (input.data) {
    from = 'file';
    buf = Buffer.from(String(input.data), 'base64');
    if (!buf.length) return { ok: false, error: 'invalid' };
    if (buf.length > MAX_MB * 1024 * 1024) return { ok: false, error: 'too-large' };
  } else {
    from = 'internal';
    const platform = require('./platform');
    const take = require('./platform-take');
    if (!platform.connection(root).url) return { ok: false, error: 'not-connected' };
    const got = await platform.item(root, String(input.id || ''));
    if (!got.item) return { ok: false, error: got.error || 'missing' };
    if (!got.item.template) return { ok: false, error: 'no-setup' };
    const b = await take.raw(root, 'GET', `/items/${got.item.id}/versions/${got.item.latest}/bundle`);
    if (b.status !== 200) return { ok: false, error: take.why(b.status) };
    buf = b.buf;
    given = got.item;
  }
  const r = readBundle(buf, given);
  if (r.error) return { ok: false, error: r.error };
  const token = crypto.createHash('sha1').update(buf).digest('hex').slice(0, 16);
  fs.mkdirSync(cacheDir(root), { recursive: true });
  fs.writeFileSync(path.join(cacheDir(root), token + '.bundle'), buf);
  fs.writeFileSync(path.join(cacheDir(root), token + '.json'), JSON.stringify({ from, item: r.item, answers: r.answers }, null, 2) + '\n');
  return { ok: true, token, from, item: shown(r.item), answers: r.answers, summary: summary(r.answers) };
}

// what the screens show of an item: its name, text, parts by kind
function shown(item) {
  const kinds = {};
  for (const p of item.parts || []) if (p.kind !== 'setup') kinds[p.kind] = (kinds[p.kind] || 0) + 1;
  return { id: item.id, name: item.name, description: item.description || '', topic: item.topic || '', latest: item.latest, kinds, parts: (item.parts || []).length };
}

function loaded(root, token) {
  if (!TOKEN.test(String(token || ''))) return null;
  const meta = readJson(path.join(cacheDir(root), token + '.json'));
  const bf = path.join(cacheDir(root), token + '.bundle');
  return meta && fs.existsSync(bf) ? { ...meta, bundle: fs.readFileSync(bf) } : null;
}

/** The setup run: every part of the template into this project (free → add, there already → merge). */
async function take(root, token) {
  const got = loaded(root, token);
  if (!got) return { ok: false, error: 'missing' };
  const source = { item: got.item, bundle: got.bundle, from: got.from };
  return require('./platform-take').take(root, got.item.id, {}, { source, setup: true });
}

module.exports = { cacheDir, answers, summary, picked, setupSource, exportFile, templates, load, loaded, take, readBundle, ANSWERS, FORMAT, EXT };
