'use strict';

const fs   = require('node:fs');
const mkdirp = dir => fs.mkdirSync(dir, { recursive: true });
const path = require('node:path');

const { paths } = require('./paths.js');
const meta = require('./asset-meta');

/**
 * Assets (Memory › Assets, designs entwicklung/design/asset-bibliothek.html and asset-container.html):
 * what comes about while working with the AI — screenshots you paste, sketches, diagrams, links to
 * designs and artifacts, videos, documents, API specs, the skills' reports. Three parts:
 *
 *   types    what an asset is: recognised by extension (or file name), its preview; where it is
 *            kept (git | local: never into git | upload: local, then hooks give back a link), a
 *            size limit and what happens above it, its local folder, the days the copy stays
 *            after an upload (both "" = as for all types: assets.local, assets.keep)
 *   show     the folders the library shows ({memory} = the memory folder); a type's own show adds to them
 *   rules    where a new asset goes: the first rule (mine first, from ME_FILE, then the team's)
 *            whose type, way (pasted / written / linked / uploaded / chat) and condition (a task
 *            or not) fit; folder and name with placeholders
 *            {task} {memory} {local} {date} {time} {title} {name} {session} {agent} {type};
 *            kept as the type says unless the rule says otherwise
 *
 * Per folder an ASSETS.md (lib/asset-meta.js) keeps a sentence per asset, the task, the session —
 * and assets that lie elsewhere (SharePoint, a blob store, Confluence) as a row with their URL.
 * A folder with a name there is a container: a sentence what goes in, hooks that run for what
 * lands in it (event "asset-placed": upload and give back the link, …), who writes descriptions.
 * Whether a folder is in git says git (lib/asset-git.js).
 *
 * Trinity's defaults are here; config.json → assets { types: { <id>: {…} }, rules: [ … ], show, hosts } changes them.
 * Links the AI names land in a links.md (one line each), links you add in the folder's ASSETS.md.
 */

const MB = 1024 * 1024;
const TYPES = [
  { id: 'image', ext: ['.png', '.jpg', '.jpeg', '.webp', '.gif', '.svg'], preview: 'image', max: 10 },
  { id: 'diagram', ext: ['.drawio.svg', '.excalidraw', '.drawio', '.mmd', '.puml'], preview: 'file', max: 10 },
  { id: 'link', ext: [], preview: 'link' },
  { id: 'video', ext: ['.mp4', '.webm', '.mov'], preview: 'video', max: 10, store: 'local' },
  { id: 'audio', ext: ['.mp3', '.m4a', '.wav', '.ogg'], preview: 'audio', max: 25 },
  { id: 'document', ext: ['.pdf', '.docx', '.pptx', '.xlsx'], preview: 'file', max: 25 },
  // a 3D model (the card model-3d in the chat shows it, docs/chat-karten.md)
  { id: 'model', ext: ['.glb', '.gltf', '.obj', '.stl'], preview: 'file', max: 50 },
  { id: 'api', ext: [], names: ['openapi.yaml', 'openapi.yml', 'openapi.json', '*.openapi.yaml', '*.openapi.json'], preview: 'file' },
  // a page an AI made (what Claude calls an artifact): an HTML file shown in a closed frame, any AI can write one;
  // `scripts` = whether its own script runs there (never with network either way)
  { id: 'page', ext: ['.html', '.htm'], preview: 'page', max: 5, scripts: 'on', show: ['{memory}/skill-output'] },
  // text artifacts: Markdown read as a page, JSON shown tidy; never in the docs or the tasks (TEXT_PREVIEWS)
  { id: 'report', ext: ['.md'], preview: 'text', max: 5, show: ['{memory}/skill-output'] },
  { id: 'data', ext: ['.json'], preview: 'data', max: 5, show: ['{memory}/skill-output'] },
  // anything else that is put in on purpose (a file attached in the chat, uploaded here); never used to sort the library
  { id: 'file', ext: [], preview: 'file', max: 25, over: 'local' },
];
// the folders the library shows for every type; a type's own `show` adds folders to these
const SHOW = ['{memory}/assets', '{memory}/project/tasks', '{memory}/docs', 'design'];
// Markdown and JSON are the docs' and the tasks' own files there; in every other folder shown they are artifacts
const TEXT_PREVIEWS = ['text', 'data'];
const PREVIEWS = ['image', 'video', 'audio', 'link', 'page', 'text', 'data', 'file'];
const RULES = [
  { type: 'image', via: 'pasted', if: 'task', to: '{task}/material', name: '{date}-{time}-{title}', store: 'type' },
  { type: 'image', via: 'pasted', if: '', to: '{memory}/assets/inbox/{date}', name: '{time}-{title}', store: 'type' },
  { type: 'link', via: 'linked', if: 'task', to: '{task}/material', name: 'links', store: 'type' },
  { type: 'link', via: 'linked', if: '', to: '{memory}/assets/inbox', name: 'links', store: 'type' },
  { type: 'video', via: 'any', if: '', to: '{local}/{date}', name: '{time}-{name}', store: 'type' },
  { type: '*', via: 'written', if: 'task', to: '{task}/material', name: '{name}', store: 'type', elsewhere: 'nothing' },
  { type: 'page', via: 'written', if: '', to: '{memory}/assets/pages/{date}', name: '{name}', store: 'type', elsewhere: 'nothing' },
  { type: '*', via: 'written', if: '', to: '{memory}/assets/inbox/{date}', name: '{name}', store: 'type', elsewhere: 'nothing' },
  { type: '*', via: 'chat', if: '', to: '{memory}/assets/chat/{date}', name: '{time}-{name}', store: 'type' },
  { type: '*', via: 'uploaded', if: 'task', to: '{task}/material', name: '{name}', store: 'type' },
  { type: '*', via: 'uploaded', if: '', to: '{memory}/assets/inbox/{date}', name: '{name}', store: 'type' },
];
// links the AI names that are material, not documentation: artifacts, designs, boards, recordings;
// a firm adds its own places (SharePoint, Confluence, its asset store) in Einstellungen › Assets
const HOSTS = ['claude.ai/artifact/', 'claude.ai/public/artifacts/', 'figma.com/', 'excalidraw.com/', 'miro.com/app/', 'lucid.app/', 'app.diagrams.net/', 'loom.com/share/', 'chatgpt.com/canvas/', 'v0.dev/', 'bolt.new/'];
const VIA = ['pasted', 'written', 'linked', 'uploaded', 'chat', 'any'];
// how long the Eingang keeps what nobody kept or used (days; config.json → assets.inboxKeep, or "always")
const INBOX_KEEP = 30;
// what came in before the Eingang existed gets its days from this day on, not from when it came
const INBOX_START = '2026-11-16';
// where an asset is kept: in git, in git as an LFS pointer (lib/asset-lfs.js), only on this machine
// (the local folder), or uploaded by hooks (first local, then the type's or the container's hooks
// of "asset-placed" give back a link)
// internal (D step 3): into the project's file store on trinity-internal (lib/platform-files.js), the repo keeps the link
const STORE = ['git', 'lfs', 'local', 'upload', 'internal'];
const RULE_STORE = ['type', ...STORE];   // a rule says "as the type" unless it wants something else
const FOR = ['team', 'me'];              // a rule for the team (config.json) or only for me (ME_FILE, never in git)
const ELSEWHERE = ['move', 'tell', 'nothing'];
const ID = /^[a-z][a-z0-9-]{0,31}$/;
const HOOK_ID = /^[a-z0-9][a-z0-9-]{0,63}$/;
// Trinity's defaults, each one a setting: config.json → assets.local / assets.keep, per type, per
// container (keep); `keep` = days the local copy stays after an upload, 0 = gone at once, "always" = stays
const LOCAL = '.cache/assets';
const KEEP = 30;
// MB: files brought in together above this ask first where they go (git, LFS, only here); config.json → assets.askAbove
const ASK_ABOVE = 20;
// what git keeps well as text (diffs, versions); with LFS chosen for an import, the rest goes through it
const TEXT_EXT = new Set(['.html', '.htm', '.md', '.json', '.css', '.js', '.mjs', '.cjs', '.svg', '.txt', '.csv', '.yaml', '.yml', '.xml', '.mmd', '.puml', '.drawio', '.excalidraw']);
const ME_FILE = '.cache/assets-me.json';
const UPLOADED = 'hochgeladen';   // inside the local folder: the copies after an upload

const readJson = f => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return null; } };
const slash = p => String(p || '').split(path.sep).join('/');
const rel = (root, p) => slash(path.relative(root, p));
const line = s => String(s ?? '').replace(/\s+/g, ' ').trim();
// at most 48 characters, cut at a word: "…-mit-dem-roten-fehlerbal" says less than "…-mit-dem-roten"
const slug = s => {
  const full = String(s || '').toLowerCase().replace(/ä/g, 'ae').replace(/ö/g, 'oe').replace(/ü/g, 'ue').replace(/ß/g, 'ss').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
  if (full.length <= 48) return full;
  const cut = full.slice(0, 49), i = cut.lastIndexOf('-');
  return i > 15 ? cut.slice(0, i) : cut.slice(0, 48);
};
const pad = n => String(n).padStart(2, '0');
const stamp = (d = new Date()) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
const inside = (root, abs) => { const r = path.relative(root, abs); return !!r && !r.startsWith('..') && !path.isAbsolute(r); };

// ── settings ──

function cleanType(t, base = {}) {
  const ext = Array.isArray(t.ext) ? t.ext : base.ext || [];
  return {
    id: t.id, name: line(t.name || base.name || ''),
    ext: [...new Set(ext.map(e => String(e).trim().toLowerCase()).filter(e => /^\.[a-z0-9.]{1,15}$/.test(e)))],
    names: (Array.isArray(t.names) ? t.names : base.names || []).map(String).filter(Boolean),
    preview: PREVIEWS.includes(t.preview) ? t.preview : base.preview || 'file',
    // a page's own script: on (in the closed frame, no network) or off
    scripts: ['on', 'off'].includes(t.scripts) ? t.scripts : base.scripts || 'off',
    max: Number.isFinite(+t.max) && +t.max > 0 ? +t.max : base.max || 0,
    // Speichern; above the size limit `over` ("" = as Speichern); `with` = the hooks that upload
    store: STORE.includes(t.store) ? t.store : STORE.includes(base.store) ? base.store : 'git',
    over: t.over === '' || STORE.includes(t.over) ? t.over : STORE.includes(base.over) ? base.over : '',
    with: (Array.isArray(t.with) ? t.with : base.with || []).map(line).filter(x => HOOK_ID.test(x)),
    // "" = as for all types
    local: t.local === undefined ? base.local || '' : cleanDir(t.local),
    keep: t.keep === undefined ? (base.keep ?? '') : cleanKeep(t.keep),
    show: Array.isArray(t.show) ? t.show.map(cleanShow).filter(Boolean) : base.show || null,
    builtin: !!base.id,
  };
}
// a folder inside the project, written with /; "" when it leaves the project or is empty
const cleanDir = d => { const s = line(d).replace(/\\/g, '/').replace(/^\.\/+/, '').replace(/\/+$/, ''); return !s || s.startsWith('/') || /^[a-z]:/i.test(s) || s.split('/').includes('..') ? '' : s; };
/**
 * A folder the library shows: `{memory}/…`, a folder inside the workbench, or `{host}/…` — a folder of the project
 * beside a hosted workbench (hostDir ".."; the library only reads there). "" for anything else: a written `../`,
 * an absolute path, `{host}` alone (the whole project). A trailing `/**` stays (it means the same as the folder).
 */
function cleanShow(v) {
  const s = line(v).replace(/\\/g, '/').replace(/\/+$/, '');
  const glob = /\/\*\*$/.test(s) ? '/**' : '';
  const body = glob ? s.slice(0, -3) : s;
  const m = /^\{(memory|host)\}(?:\/(.+))?$/.exec(body);
  if (m) {
    if (!m[2]) return m[1] === 'memory' ? body + glob : '';
    const d = cleanDir(m[2]);
    return d ? `{${m[1]}}/${d}${glob}` : '';
  }
  const d = /[{}]/.test(body) ? '' : cleanDir(body);
  return d ? d + glob : '';
}
/** As cleanShow, but a written `../x` that lies in the project beside the workbench becomes `{host}/x` (Einstellungen). */
function cleanShowLine(root, v) {
  const s = line(v).replace(/\\/g, '/');
  if (s.startsWith('../')) {
    const p = paths(root), abs = path.resolve(root, s.replace(/\/?\*\*$/, ''));
    if (p.inFolder && inside(p.host, abs) && !inside(root, abs) && abs !== path.resolve(root)) return cleanShow('{host}/' + rel(p.host, abs) + (/\/\*\*$/.test(s) ? '/**' : ''));
  }
  return cleanShow(s);
}
// days (0 = at once), "always", or "" (as the level above)
const cleanKeep = v => { if (v === 'always' || v === '∞') return 'always'; if (v === '' || v === null || v === undefined) return ''; const n = Math.floor(+v); return Number.isFinite(n) && n >= 0 ? n : ''; };
function cleanRule(r) {
  return {
    type: r.type === '*' || ID.test(String(r.type || '')) ? r.type : '*', via: VIA.includes(r.via) ? r.via : 'any',
    if: r.if === 'task' ? 'task' : '', to: line(r.to).replace(/\\/g, '/').replace(/^(\{memory\}\/assets\/)(eingang|seiten)(?=\/|$)/, (_, prefix, name) => prefix + (name === 'eingang' ? 'inbox' : 'pages')).replace(/\/+$/, ''), name: line(r.name).replace(/[\\/]/g, '-') || '{name}',
    store: RULE_STORE.includes(r.store) ? r.store : 'type', elsewhere: ELSEWHERE.includes(r.elsewhere) ? r.elsewhere : 'tell',
    for: r.for === 'me' ? 'me' : 'team',
  };
}
const cleanHost = h => line(h).replace(/^https?:\/\//i, '').replace(/^www\./i, '').replace(/^\*\./, '').toLowerCase();

/**
 * Workbenches only looked at (a sibling repo's library, lib/siblings.js): nothing of Trinity writes there while fn runs.
 * config() then takes the inbox's and the pages' folder by name instead of moving an older one to it.
 */
const LOOK = new Set();
function look(root, fn) {
  const k = path.resolve(root), had = LOOK.has(k);
  LOOK.add(k);
  try { return fn(); } finally { if (!had) LOOK.delete(k); }
}

/** My rules' file (only on this machine): config.json → assets.me changes the path. */
const meFile = (root, own) => path.join(root, cleanDir(own && own.me) || ME_FILE);

/**
 * Types (defaults with the project's changes, plus own ones), the folders shown, the rules (mine
 * first, then the team's), the material hosts, the local folder and the days for all types.
 */
function config(root) {
  const storage = require('./storage-location');
  const parent = path.join(paths(root).memoryDir, 'assets');
  // looked at (a sibling repo's library, lib/siblings.js): the folder's name only, never moving an old one there
  const quiet = LOOK.has(path.resolve(root));
  const dirOf = kind => (quiet ? path.join(parent, storage.folder(root, kind)) : storage.directory(root, kind, parent));
  const inbox = dirOf('inbox');
  const assetPages = dirOf('assetPages');
  const pathsFor = (values) => (Array.isArray(values) ? values : []).flatMap(value => {
    const stored = String(value);
    if (meta.isUrl(stored)) return [stored];
    const absolute = path.resolve(root, stored);
    for (const [old, dest] of [['eingang', inbox], ['inbox', inbox], ['seiten', assetPages], ['pages', assetPages]]) {
      const previous = path.join(parent, old);
      if (inside(previous, absolute)) return [stored, rel(root, path.join(dest, path.relative(previous, absolute)))];
    }
    return [stored];
  });
  const assetRule = r => ({ ...r, to: r.to.replace(/^(\{memory\}\/assets\/)(inbox|pages)(?=\/|$)/, (_, prefix, name) => prefix + path.basename(name === 'inbox' ? inbox : assetPages)) });
  const own = (readJson(paths(root).projectConfigFile) || {}).assets || {};
  const ot = own.types && typeof own.types === 'object' ? own.types : {};
  const types = TYPES.map(t => cleanType({ ...t, ...(ot[t.id] || {}) }, t));
  for (const [id, t] of Object.entries(ot)) if (ID.test(id) && !TYPES.some(x => x.id === id)) types.push(cleanType({ ...t, id }));
  const asked = Array.isArray(own.show) ? own.show.map(line).filter(Boolean) : SHOW;
  // a line that leaves the workbench and is not {host}/… is not followed, and said (showSkipped), never silently
  const show = asked.map(cleanShow).filter(Boolean), showSkipped = asked.filter(x => !cleanShow(x));
  const p = paths(root);
  const mine = ((readJson(meFile(root, own)) || {}).rules || []).map(r => cleanRule({ ...r, for: 'me' })).filter(r => r.to);
  const team = (Array.isArray(own.rules) ? own.rules : RULES).map(r => cleanRule({ ...r, for: 'team' })).filter(r => r.to);
  const hosts = Array.isArray(own.hosts) ? own.hosts.map(cleanHost).filter(Boolean) : HOSTS;
  const keep = cleanKeep(own.keep);
  const askAbove = Number.isFinite(+own.askAbove) && +own.askAbove > 0 ? +own.askAbove : ASK_ABOVE;
  // D step 1, the inbox: what Trinity collected by itself counts as Eingang until it is kept, used or gone
  const inboxKeep = own.inboxKeep === 'always' ? 'always' : Number.isInteger(own.inboxKeep) && own.inboxKeep >= 1 ? own.inboxKeep : INBOX_KEEP;
  // beside: the project around a hosted workbench, for `{host}/…` ({ back: '..', name }); null when Trinity is spread over it
  return { types, show, showSkipped, beside: p.inFolder ? { back: rel(root, p.host), name: path.basename(p.host) } : null, rules: [...mine, ...team].map(assetRule), inbox, hosts, kept: pathsFor(own.kept), inboxKeep, hidden: pathsFor(own.hidden), local: cleanDir(own.local) || LOCAL, keep: keep === '' ? KEEP : keep, askAbove,
    me: slash(path.relative(root, meFile(root, own))), file: slash(path.relative(root, paths(root).projectConfigFile)),
    custom: { types: Object.keys(ot).length > 0, show: Array.isArray(own.show), rules: Array.isArray(own.rules), hosts: Array.isArray(own.hosts), local: !!cleanDir(own.local), keep: keep !== '', askAbove: askAbove !== ASK_ABOVE } };
}

/** The local folder of a type (its own, else the one for all types). */
const localOf = (cfg, type) => (type && type.local) || cfg.local;
/** How long the local copy stays after an upload: the container's, else the type's, else for all types. → days | "always" */
function keepOf(cfg, type, box) {
  for (const v of [box && box.keep, type && type.keep]) if (v !== '' && v !== undefined && v !== null) return v;
  return cfg.keep;
}
/** Where an asset of this size goes by this rule: git | local | upload. */
function storeOf(rule, type, size = 0) {
  const s = !rule || rule.store === 'type' ? type.store : rule.store;
  return type.max && size > type.max * MB ? (type.over || s) : s;
}

/**
 * Save types / folders / rules / hosts / local folder / days into config.json (only what differs
 * from Trinity's defaults is kept); rules "only for me" go into my own file. → the file
 */
function save(root, { types, show, rules, hosts, local, keep, askAbove } = {}) {
  const file = paths(root).projectConfigFile;
  const cfg = readJson(file) || {};
  const a = { ...(cfg.assets || {}) };
  if (local !== undefined) { const d = cleanDir(local); if (d && d !== LOCAL) a.local = d; else delete a.local; }
  if (keep !== undefined) { const k = cleanKeep(keep); if (k !== '' && k !== KEEP) a.keep = k; else delete a.keep; }
  if (askAbove !== undefined) { const n = +askAbove; if (Number.isFinite(n) && n > 0 && n !== ASK_ABOVE) a.askAbove = n; else delete a.askAbove; }
  if (Array.isArray(types)) {
    const out = {};
    for (const t of types) {
      if (!ID.test(String(t.id || ''))) continue;
      const base = TYPES.find(x => x.id === t.id);
      const c = cleanType(t, base || {});
      const diff = {};
      for (const k of ['name', 'ext', 'names', 'preview', 'scripts', 'max', 'store', 'over', 'with', 'local', 'keep', 'show']) {
        const dv = base ? cleanType(base, base)[k] : undefined;
        if (JSON.stringify(c[k]) !== JSON.stringify(dv)) diff[k] = c[k];
      }
      if (!base || Object.keys(diff).length) out[t.id] = diff;
    }
    if (Object.keys(out).length) a.types = out; else delete a.types;
  }
  if (Array.isArray(show)) { const s = [...new Set(show.map(x => cleanShowLine(root, x)).filter(Boolean))]; if (JSON.stringify(s) !== JSON.stringify(SHOW)) a.show = s; else delete a.show; }
  if (Array.isArray(rules)) {
    const all = rules.map(cleanRule).filter(x => x.to);
    const strip = ({ for: _f, ...r }) => r;
    const team = all.filter(r => r.for === 'team').map(strip), mine = all.filter(r => r.for === 'me').map(strip);
    if (JSON.stringify(team) !== JSON.stringify(RULES.map(cleanRule).map(strip))) a.rules = team; else delete a.rules;
    const mf = meFile(root, a);
    if (mine.length) { mkdirp(path.dirname(mf)); fs.writeFileSync(mf, JSON.stringify({ rules: mine }, null, 2) + '\n', 'utf8'); }
    else { try { fs.unlinkSync(mf); } catch { /* none */ } }
  }
  if (Array.isArray(hosts)) { const h = [...new Set(hosts.map(cleanHost).filter(Boolean))]; if (JSON.stringify(h) !== JSON.stringify(HOSTS)) a.hosts = h; else delete a.hosts; }
  if (Object.keys(a).length) cfg.assets = a; else delete cfg.assets;
  mkdirp(path.dirname(file));
  fs.writeFileSync(file, JSON.stringify(cfg, null, 2) + '\n', 'utf8');
  return file;
}

/** Is this link material? A host of the list ("figma.com/" also covers www. and sub-domains); a path in it must match the start. */
function isMaterial(cfg, url) {
  let u; try { u = new URL(url); } catch { return false; }
  if (!/^https?:$/.test(u.protocol)) return false;
  const host = u.hostname.toLowerCase(), rest = u.pathname + u.search;
  return (cfg.hosts || HOSTS).some(h => {
    const i = h.indexOf('/'), hh = i < 0 ? h : h.slice(0, i), hp = i < 0 ? '' : h.slice(i);
    return (host === hh || host.endsWith('.' + hh)) && (!hp || hp === '/' || rest.startsWith(hp));
  });
}

// ── what a file is ──

const glob = (pat, name) => new RegExp('^' + pat.toLowerCase().replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*') + '$').test(name.toLowerCase());
/** The type of a file name, or null. Longer extensions first (".drawio.svg" before ".svg"); names before extensions. */
function typeOf(cfg, file) {
  const name = path.basename(String(file || '').split(/[?#]/)[0]).toLowerCase();
  for (const t of cfg.types) if (t.names.some(n => glob(n, name))) return t;
  let best = null, len = 0;
  for (const t of cfg.types) for (const e of t.ext) if (name.endsWith(e) && e.length > len) { best = t; len = e.length; }
  return best;
}

// a shown folder as a path from the workbench: {memory} → its folder, {host}/x → ../x (or x when Trinity is spread)
const expand = (root, p) => {
  const s = p.replace('{memory}', rel(root, paths(root).memoryDir)).replace(/\/?\*\*.*$/, '');
  if (!s.startsWith('{host}/')) return s;
  return [rel(root, paths(root).host), s.slice('{host}/'.length)].filter(Boolean).join('/');
};
/** The library's folders (relative), each once. */
function roots(root) {
  const cfg = config(root), out = new Set();
  for (const t of cfg.types) for (const f of shownFor(cfg, t)) out.add(expand(root, f));
  return [...out];
}
/** The folders a type shows in: the library's, then its own. */
const shownFor = (cfg, t) => [...cfg.show, ...(t.show || [])];
/** Folders whose Markdown and JSON belong to another part of Trinity (Dokumentation, Aufgaben): absolute. */
function textHomes(root) {
  const out = [paths(root).tasksDir];
  try { out.push(require('./documentation').dir(root)); } catch { /* no docs */ }
  return out;
}

// ── the library ──

/**
 * Every asset in the folders shown: [{ file, folder, type, size, mtime, changed, task, url?, title?, description?,
 * session?, external?, over?, max? }], newest first. Rows of an ASSETS.md add to a file; a row with a URL is an
 * asset of its own that lies elsewhere (file is then the ASSETS.md it is listed in).
 *
 * mtime is the asset's date: the one in its ASSETS.md row when there is one (after a `git clone` every file carries
 * the day of the clone), else the file's; dayOnly when the row names a day without a time. changed is always the
 * file's own time (the browser's cache key). over: the file is bigger than its type's limit (max, in MB).
 */
function list(root) {
  const cfg = config(root), out = [], seen = new Set();
  const runs = require('./storage-location').folder(root, 'runs');
  const folders = new Map();   // folder → types shown there
  const addFolder = (f, t) => { const k = expand(root, f); if (!folders.has(k)) folders.set(k, new Set()); folders.get(k).add(t); };
  for (const t of cfg.types) for (const f of shownFor(cfg, t)) addFolder(f, t.id);
  const metaSeen = new Set(), homes = textHomes(root), top = path.resolve(root);
  for (const [folder, ids] of folders) {
    const walk = dir => {
      let entries = [];
      try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
      // a folder of the project beside a hosted workbench ({host}/…): the library only reads there (host: true)
      const beside = !inside(root, dir) && dir !== top, ro = beside ? { host: true } : {};
      const m = meta.read(dir), byTarget = new Map(m.rows.map(r => [r.target, r]));
      const fr = rel(root, dir);
      if (m.exists && !metaSeen.has(dir)) {
        metaSeen.add(dir);
        for (const r of m.rows.filter(x => meta.isUrl(x.target))) {
          const ty = cfg.types.find(x => x.id === r.type) || cfg.types.find(x => x.preview === 'link');
          out.push({ file: rel(root, path.join(dir, meta.FILE)), folder: fr, type: ty.id, title: r.title, url: r.target, external: true,
            description: r.description, session: r.session, task: r.task || taskOf(fr + '/'), mtime: dateIso(r.date), ...(r.ticket ? { ticket: r.ticket, ticketName: r.ticketName } : {}), ...rowSays(r), ...ro });
        }
      }
      for (const ent of entries) {
        const abs = path.join(dir, ent.name);
        // beside the workbench: nothing hidden (dot folders and files), never the workbench itself (its folders show it)
        if (beside && (ent.name.startsWith('.') || abs === top)) continue;
        // _blob: the pictures a page copied from claude.ai loads (its /_blob/ addresses); parts of that page, not artifacts
        if (ent.isDirectory()) { if (ent.name !== runs && !/^(\.git|node_modules|runs|laeufe|_blob)$/.test(ent.name)) walk(abs); continue; }
        if (seen.has(abs) || ent.name === meta.FILE || ent.name === '.gitignore') continue;
        const r = rel(root, abs);
        if (/(^|\/)links\.md$/i.test(r)) { seen.add(abs); out.push(...linksIn(root, abs).map(x => ({ ...x, folder: fr, ...ro }))); continue; }
        const t = typeOf(cfg, ent.name);
        if (!t || !ids.has(t.id) || t.preview === 'link') continue;
        // Markdown and JSON in the docs or a task are those parts' own files, not artifacts
        if (TEXT_PREVIEWS.includes(t.preview) && homes.some(h => inside(h, abs))) continue;
        seen.add(abs);
        let st = null; try { st = fs.statSync(abs); } catch { continue; }
        const row = byTarget.get(ent.name) || {};
        const said = dateIso(row.date);
        out.push({ file: r, folder: fr, type: t.id, size: st.size, mtime: said || st.mtime.toISOString(), changed: st.mtime.toISOString(), task: taskOf(r),
          ...(said && !/\d{2}:\d{2}/.test(row.date) ? { dayOnly: true } : {}), ...(t.max && st.size > t.max * MB ? { over: true, max: t.max } : {}),
          ...(row.title ? { title: row.title } : {}), description: row.description || '', session: row.session || '', ...(row.ticket ? { ticket: row.ticket, ticketName: row.ticketName } : {}), ...rowSays(row), ...ro });
      }
    };
    walk(path.resolve(root, folder));
  }
  // „Nur entfernen“: the file stays where it is and does not come back (config.json → assets.hidden)
  const hidden = new Set(cfg.hidden);
  // the Eingang: what lies in the inbox folder, and links the AI named by itself ("AI · …"), until kept
  const inboxDir = slash(path.relative(root, cfg.inbox)) + '/', kept = new Set(cfg.kept);
  for (const a of out) {
    // a link: only one the AI named by itself („AI · …“); a person's link in the inbox folder is the project's
    const auto = a.url ? /^AI\b/.test(String(a.note || '')) : String(a.file).startsWith(inboxDir);
    if (auto && !kept.has(a.url || a.file)) { a.inbox = true; if (cfg.inboxKeep !== 'always' && a.mtime) a.inboxUntil = new Date(Math.max(Date.parse(a.mtime), Date.parse(INBOX_START)) + cfg.inboxKeep * 864e5).toISOString().slice(0, 10); }
  }
  return out.filter(a => a.url || !hidden.has(a.file)).sort((a, b) => String(b.mtime).localeCompare(String(a.mtime)));
}

/** Keep something from the Eingang (or put it back): it then counts as the project's asset. → { ok, touched } */
function keepInbox(root, { file, url, keep = true } = {}) {
  const key = url || file;
  if (!key) return { ok: false, error: 'missing' };
  const cfgFile = paths(root).projectConfigFile, cfg = readJson(cfgFile) || {};
  const set = new Set((cfg.assets || {}).kept || []);
  if (keep) set.add(String(key)); else set.delete(String(key));
  cfg.assets = { ...(cfg.assets || {}), kept: [...set] };
  if (!cfg.assets.kept.length) delete cfg.assets.kept;
  mkdirp(path.dirname(cfgFile));
  fs.writeFileSync(cfgFile, JSON.stringify(cfg, null, 2) + '\n', 'utf8');
  return { ok: true, touched: [cfgFile] };
}

/**
 * The Eingang tidies itself: what nobody kept or used goes after inboxKeep days (default 30), the same way
 * „Löschen“ does it. used: (assets) → the ones used somewhere (lib usedIn), so they stay. → { removed: [names], touched }
 */
function sweepInbox(root, now = Date.now()) {
  const cfg = config(root);
  if (cfg.inboxKeep === 'always') return { removed: [], touched: [] };
  const all = list(root);
  const used = usedIn(root, all.filter(a => a.inbox));
  const old = all.filter(a => a.inbox && a.inboxUntil && now > Date.parse(a.inboxUntil + 'T23:59:59') && !((used[a.url || a.file] || []).length));
  const removed = [], touched = [];
  for (const a of old) { const r = remove(root, a.url ? { url: a.url } : { file: a.file }); if (r.ok) { removed.push(r.name); touched.push(...r.touched); } }
  return { removed, touched: [...new Set(touched)] };
}
const taskOf = r => ((/(?:^|\/)(T-[0-9A-Z]{4})(?:\/|$)/.exec(r) || [])[1] || '');
// what a row says beyond the sentence: the original (a web address) and the level, when it names them
const rowSays = r => ({ ...(r && r.source ? { source: r.source } : {}), ...(r && r.level ? { level: r.level } : {}), ...(r && r.tags && r.tags.length ? { tags: r.tags } : {}) });
const dateIso = d => { const m = /^(\d{4}-\d{2}-\d{2})(?:[ T](\d{2}):(\d{2}))?/.exec(String(d || '')); return m ? new Date(`${m[1]}T${m[2] || '00'}:${m[3] || '00'}:00`).toISOString() : ''; };

/** The links in a links.md: "- [title](url)" plus an optional second line "  <small>…</small>" with who and when. */
function linksIn(root, file) {
  let text = '';
  try { text = fs.readFileSync(file, 'utf8'); } catch { return []; }
  const r = rel(root, file), out = [];
  const lines = text.split(/\r?\n/);
  lines.forEach((l, i) => {
    const m = /^\s*[-*]\s+\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)/.exec(l);
    if (!m) return;
    const note = (lines[i + 1] && /^\s{2,}\S/.test(lines[i + 1])) ? line(lines[i + 1]).replace(/<[^>]+>/g, '') : '';
    const at = (/(\d{4}-\d{2}-\d{2})/.exec(note) || [])[1] || '';
    out.push({ file: r, type: 'link', title: line(m[1]), url: m[2], note, mtime: at ? at + 'T00:00:00.000Z' : '', task: taskOf(r) });
  });
  return out;
}

/** The containers: folders with a name in their ASSETS.md. → [{ folder, name, about, after, describe }] */
function containers(root) {
  const out = [];
  const runs = require('./storage-location').folder(root, 'runs');
  const walk = (dir, depth) => {
    if (depth > 6) return;
    const m = meta.read(dir);
    if (m.head.name) out.push({ folder: rel(root, dir), ...m.head });
    let entries = [];
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const e of entries) if (e.isDirectory() && e.name !== runs && !/^(\.git|node_modules|runs|laeufe|\.cache)$/.test(e.name)) walk(path.join(dir, e.name), depth + 1);
  };
  for (const f of roots(root)) walk(path.resolve(root, f), 0);
  return out.sort((a, b) => a.folder.localeCompare(b.folder));
}
/** The container a folder belongs to: the nearest folder upwards with a name, inside the project. */
function containerOf(root, folder) {
  let dir = path.resolve(root, folder);
  while (inside(root, dir)) {
    const m = meta.read(dir);
    if (m.head.name) return { folder: rel(root, dir), ...m.head };
    dir = path.dirname(dir);
  }
  return null;
}

/**
 * Make a container (or change one): a folder under one of the library's folders, with a name, a
 * sentence what goes in, hooks for what lands in it and who describes. → { ok, folder, file } | { ok: false, error }
 */
function saveContainer(root, { folder, parent, name, about, after, describe, keep } = {}) {
  const n = line(name);
  if (!n) return { ok: false, error: 'name' };
  let dir;
  if (folder) dir = path.resolve(root, folder);
  else {
    const base = line(parent) || expand(root, '{memory}/assets');
    if (!roots(root).some(r => base === r || base.startsWith(r + '/'))) return { ok: false, error: 'outside' };
    dir = path.resolve(root, base, slug(n) || 'ordner');
    if (fs.existsSync(path.join(dir, meta.FILE)) && meta.read(dir).head.name) return { ok: false, error: 'exists' };
  }
  if (!inside(root, dir)) return { ok: false, error: 'outside' };
  const file = meta.setHead(root, dir, { name: n, about, after: Array.isArray(after) ? after : [], describe, ...(keep !== undefined ? { keep } : {}) });
  return { ok: true, folder: rel(root, dir), file };
}

/** Where each asset is used: Markdown files in the brain and the memory that name its file (or its link). → { key: [rel] } */
function usedIn(root, assets) {
  const texts = mdFiles(root);
  const out = {};
  for (const a of assets) {
    const key = a.url || a.file, needle = a.url || path.basename(a.file);
    out[key] = texts.filter(([r, t]) => r !== a.file && !r.endsWith('/' + meta.FILE) && t.includes(needle)).map(([r]) => r);
  }
  return out;
}
function mdFiles(root) {
  const p = paths(root), texts = [];
  const walk = dir => {
    let entries = [];
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const ent of entries) {
      const abs = path.join(dir, ent.name);
      if (ent.isDirectory()) { if (!/^(\.git|node_modules|\.cache)$/.test(ent.name)) walk(abs); continue; }
      if (/\.md$/i.test(ent.name) && !/^links\.md$/i.test(ent.name)) { try { texts.push([rel(root, abs), fs.readFileSync(abs, 'utf8')]); } catch { /* skip */ } }
    }
  };
  walk(p.brainDir); walk(p.memoryDir);
  for (const f of ['CLAUDE.md', 'README.md']) { try { texts.push([f, fs.readFileSync(path.join(root, f), 'utf8')]); } catch { /* none */ } }
  return texts;
}

/**
 * Point every Markdown link to a file at its new place (a moved file, or the URL a hook gave back).
 * Links are relative to the file they stand in (or to the project). → [abs] of changed files
 */
function rewriteRefs(root, fromAbs, to) {
  const changed = [];
  for (const [r, text] of mdFiles(root)) {
    if (r.endsWith('/' + meta.FILE)) continue;
    const abs = path.join(root, r), dir = path.dirname(abs);
    let hit = false;
    const next = text.replace(/(\]\()([^)\s]+)(\))/g, (all, a, target, b) => {
      if (/^[a-z]+:/i.test(target) || target.startsWith('#')) return all;
      const clean = decodeURI(target.split('#')[0]);
      const resolved = [path.resolve(dir, clean), path.resolve(root, clean)];
      if (!resolved.some(x => path.relative(x, fromAbs) === '')) return all;
      hit = true;
      return a + (/^https?:\/\//i.test(to) ? to : encodeURI(slash(path.relative(dir, to)))) + b;
    });
    if (hit && next !== text) { fs.writeFileSync(abs, next, 'utf8'); changed.push(abs); }
  }
  return changed;
}

// ── putting a new asset in its place ──

/** The first rule that fits: type (or *), way (or any), condition. */
function ruleFor(cfg, type, via, ctx = {}) {
  return cfg.rules.find(r => (r.type === '*' || r.type === type) && (r.via === 'any' || r.via === via) && (!r.if || (r.if === 'task' && ctx.task))) || null;
}
/** Fill a rule's folder and name. ctx: { task, title, name, session, agent, now, local (the type's local folder) } */
function fill(root, pattern, ctx, type) {
  const now = ctx.now || new Date();
  let taskDir = '';
  if (ctx.task) { try { taskDir = rel(root, require('./flows').lookupTaskById(root, ctx.task).dir); } catch { taskDir = ''; } }
  return pattern
    .replace(/\{task\}/g, taskDir || 'no-task')
    .replace(/\{memory\}/g, rel(root, paths(root).memoryDir))
    .replace(/\{local\}/g, ctx.local || LOCAL)
    .replace(/\{date\}/g, `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`)
    .replace(/\{time\}/g, `${pad(now.getHours())}${pad(now.getMinutes())}`)
    .replace(/\{title\}/g, slug(ctx.title) || 'screenshot')
    .replace(/\{name\}/g, slug(ctx.name) || 'asset')
    .replace(/\{session\}/g, String(ctx.session || '').replace(/[^A-Za-z0-9]/g, '').slice(-6) || 'session')
    .replace(/\{agent\}/g, slug(ctx.agent) || 'director')
    .replace(/\{type\}/g, type);
}
const shortSession = s => String(s || '').replace(/[^A-Za-z0-9]/g, '').slice(0, 6);

/**
 * Put a new asset where its rule says (or into `folder`, one the library shows). input: { via, name
 * (original file name), data (Buffer) | from (a path), title, description, task, session, agent,
 * url (for links), folder, source (its original, a web address), level, store (git | lfs | local: chosen by a
 * person), ask (above the type's limit on the way into git: { ok: false, error: 'big', size, max, lfs } instead) }.
 * → { ok, file, rule, local, type, touched: [abs] } or { ok: false, error }
 * After a file is in its place, the hooks of the event "asset-placed" run (in the background).
 */
/**
 * Where an asset would go, before anything is written: { ok, type, ext, ctx, now, own, rule, local, dir, file }
 * or { ok: false, error } (type, outside, rule). place() asks the same.
 */
function planPlace(root, input) {
  const cfg = config(root);
  const ext = input.url ? '' : (() => { const n = String(input.name || input.from || '').toLowerCase(); const t = typeOf(cfg, n); const e = t && t.ext.filter(x => n.endsWith(x)).sort((a, b) => b.length - a.length)[0]; return e || path.extname(n); })();
  const type = input.url ? (input.type && cfg.types.find(t => t.id === input.type)) || cfg.types.find(t => t.preview === 'link')
    : typeOf(cfg, input.name || input.from || '') || (['chat', 'uploaded'].includes(input.via) ? cfg.types.find(t => t.id === 'file') : null);
  if (!type) return { ok: false, error: 'type' };
  const ctx = { ...input, name: path.basename(String(input.name || input.from || ''), ext), local: localOf(cfg, type) };
  const now = ctx.now || new Date();
  const own = input.folder ? line(input.folder).replace(/\\/g, '/').replace(/\/+$/, '') : '';
  if (own && !roots(root).some(r => own === r || own.startsWith(r + '/'))) return { ok: false, error: 'outside' };
  const rule = own ? { to: own, name: input.url ? 'links' : '{name}', store: 'git' } : ruleFor(cfg, type.id, input.via, ctx);
  if (!rule) return { ok: false, error: 'rule' };
  // git, lfs, local or upload: the rule's, else the type's; above its size limit what the type says;
  // local and upload land in the type's local folder (never in git), upload then runs the hooks
  const size = input.data ? input.data.length : (() => { try { return fs.statSync(input.from).size; } catch { return 0; } })();
  let folder = own || fill(root, rule.to, ctx, type.id);
  // a person who was asked chose where it goes (git | lfs | local); else the rule's or the type's way
  const chosen = ['git', 'lfs', 'local'].includes(input.store) ? input.store : '';
  const store = input.url ? 'git' : chosen || storeOf(rule, type, size);
  // above its type's limit and on its way into git: big (place() asks when input.ask, A8)
  const big = !input.url && !chosen && store === 'git' && !!type.max && size > type.max * MB;
  const local = store === 'local' || store === 'upload' || store === 'internal';
  // where the rule meant it: an uploaded file's reference goes there (ASSETS.md in git), not into the local folder
  const home = folder;
  if (local && folder !== ctx.local && !folder.startsWith(ctx.local + '/')) folder = ctx.local + '/' + folder.replace(/^\.?\/*/, '');
  const dir = path.resolve(root, folder);
  if (!inside(root, dir)) return { ok: false, error: 'outside' };
  // the file it lands in: the folder's ASSETS.md for a link you add, a links file for one the AI names, else its own name
  let file;
  if (input.url) file = own ? path.join(dir, meta.FILE) : path.join(dir, (fill(root, rule.name, ctx, type.id) || 'links').replace(/\.md$/i, '') + '.md');
  else {
    let base = fill(root, rule.name, ctx, type.id) + ext, n = 2;
    file = path.join(dir, base);
    while (fs.existsSync(file)) { base = fill(root, rule.name, ctx, type.id) + '-' + n++ + ext; file = path.join(dir, base); }
  }
  return { ok: true, type, ext, ctx, now, own, rule, store, local, dir, file, home: path.resolve(root, home), size, big };
}

function place(root, input) {
  const p = planPlace(root, input);
  if (!p.ok) return p;
  // asked to ask (the library's upload): above the limit nothing goes into git without a person's word
  if (input.ask && p.big) return { ok: false, error: 'big', name: path.basename(String(input.name || input.from || '')), size: p.size, max: p.type.max, type: p.type.id, lfs: require('./asset-lfs').ready(root) };
  const { type, ctx, now, own, rule, store, local, dir, home } = p;
  mkdirp(dir);
  if (input.url) {
    // you added it (a folder chosen): a row in that folder's ASSETS.md, with its type and sentence
    if (own) {
      const d = meta.read(dir);
      if (d.rows.some(r => r.target === input.url)) return { ok: true, file: rel(root, path.join(dir, meta.FILE)), rule, local: false, existed: true, touched: [] };
      const f = meta.upsert(root, dir, { target: input.url, title: input.title || input.url, type: type.id, description: input.description, task: input.task, session: shortSession(input.session), date: stamp(now), source: input.source, level: input.level });
      return { ok: true, file: rel(root, f), rule, local: false, type: type.id, touched: [f] };
    }
    const file = p.file;
    let text = ''; try { text = fs.readFileSync(file, 'utf8'); } catch { text = ''; }
    if (text.includes(`](${input.url})`)) return { ok: true, file: rel(root, file), rule, local, existed: true, touched: [] };
    const head = text.trim() ? '' : `# ${line(input.heading || 'Links')}\n\n`;
    const who = [input.who, stamp(now)].filter(Boolean).join(' · ');
    fs.writeFileSync(file, (text.trimEnd() ? text.trimEnd() + '\n' : head) + `- [${line(input.title || input.url).replace(/[[\]]/g, '')}](${input.url})\n  ${who}\n`, 'utf8');
    return { ok: true, file: rel(root, file), rule, local: false, touched: [file] };
  }
  const file = p.file, base = path.basename(file);
  // in git LFS: the folder and ending go into .gitattributes before the file is there, so its
  // first commit is a pointer already; without LFS on this machine it goes into git as it is
  const lfsFiles = [];
  let lfs = '';
  if (store === 'lfs') {
    const L = require('./asset-lfs'), r = L.ready(root);
    if (r.ok) { const ga = L.track(root, rel(root, dir), p.ext); if (ga) lfsFiles.push(ga); lfs = 'on'; } else lfs = r.why;
  }
  if (input.data) fs.writeFileSync(file, input.data);
  else if (input.move) fs.renameSync(input.from, file);
  else fs.copyFileSync(input.from, file);
  const touched = [...lfsFiles, file];
  const box = containerOf(root, rel(root, dir));
  // what Trinity knows about it, next to it: the sentence, the task, the session; where the agent
  // describes, it writes the sentence itself (it saw the picture), so yours is only the title
  const description = box && box.describe === 'agent' ? '' : input.description;
  if (!local || input.title || description) {
    touched.push(meta.upsert(root, dir, { target: base, title: line(input.title), type: type.id, description, task: input.task, session: shortSession(input.session), date: stamp(now), source: input.source, level: input.level }));
  }
  afterPlaced(root, { datei: rel(root, file), typ: type.id, ordner: rel(root, dir), container: box ? box.folder : '', aufgabe: input.task || '', sitzung: String(input.session || ''), titel: line(input.title),
    beschreibung: line(input.description), ticket: ticketOf(root, input) }, box, store === 'upload' ? type.with : []);
  // internal: it waits for the upload (lib/platform-files.js); afterwards it is a link like an uploaded one
  const queued = store === 'internal' ? require('./platform-files').enqueue(root, rel(root, file), rel(root, home)) : false;
  return { ok: true, file: rel(root, file), rule, store, local, ...(lfs ? { lfs } : {}), ...(queued ? { queued: true } : {}), type: type.id, touched, container: box ? box.folder : '' };
}

/**
 * The ticket an asset belongs to, for the ticket hooks (Azure DevOps, Zammad): the field "ticket" of
 * its task (a number, AB#4411 or the ticket's link), else a ticket link or number in its title or
 * sentence (#4411, AB#4411). '' when there is none: the hooks then do nothing.
 */
function ticketOf(root, input = {}) {
  if (input.task) {
    try {
      const text = fs.readFileSync(require('./flows').lookupTaskById(root, input.task).file, 'utf8');
      const m = /^ticket:\s*["']?([^"'\r\n]+?)["']?\s*$/m.exec(text.split(/\r?\n---\r?\n/)[0] || '');
      if (m && m[1].trim()) return m[1].trim();
    } catch { /* no task file */ }
  }
  const said = [input.title, input.description].filter(Boolean).join(' ');
  const url = /https?:\/\/\S*(?:_workitems\/edit\/\d+|#ticket\/zoom\/\d+)/.exec(said);
  if (url) return url[0];
  const n = /(?:^|[\s(])((?:AB)?#\d{1,9})\b/.exec(said);
  return n ? n[1] : '';
}

/** The hooks of "asset-placed": every hook that is always on, the ones the container picks and, for an upload, the type's. Never fails. */
function afterPlaced(root, vars, box, upload = []) {
  if (process.env.TRINITY_NO_ASSET_HOOKS) return;
  try {
    const hooks = require('./hooks');
    hooks.fire(root, 'asset-placed', vars);
    const ids = [...new Set([...(box ? box.after : []), ...upload])];
    if (ids.length) hooks.fireIds(root, ids, 'asset-placed', vars);
  } catch { /* hooks never break the placing */ }
}

const DATE = /^(\d{4}-\d{2}-\d{2})(?:[ T](\d{2}:\d{2}))?/;
// a date for a row: "2026-11-03" or "2026-11-03 14:32" (an ISO time is cut to that); '' for none, null when unreadable
const rowDate = v => { if (v === undefined || v === null || v === '') return ''; const m = DATE.exec(String(v).trim()); return m ? (m[2] ? `${m[1]} ${m[2]}` : m[1]) : null; };
const sameFile = (a, b) => { try { const x = fs.statSync(a), y = fs.statSync(b); return x.size === y.size && fs.readFileSync(a).equals(fs.readFileSync(b)); } catch { return false; } };

/**
 * Bring files that already exist into the library as they are (A4: what the helpers scripted by hand on 2026-11-24).
 *   files  paths (relative to the workbench, or absolute) or { from, name, title, date, description, source, level };
 *          a folder brings everything in it (nothing hidden, no node_modules) into <folder>/<its name>/…, folders kept
 *   opts   { folder (one the library shows, inside the workbench; {memory}/… allowed), keepName (default true:
 *          the name stays, so links between sub-pages like x--y.html keep working; false: a slug like place(), only
 *          for single files), title, date, description, source, level (for every file, an entry's own win), move
 *          (rename instead of copy), store ('git' | 'lfs' | 'local'), dry (only the plan) }
 * A file that already lies there is only registered (its row); the same name with other content is refused
 * ('exists'), never renamed. Each file of a known type gets its row in its folder's ASSETS.md with the date given,
 * else the file's own time (a copy keeps its time too).
 * Big (A8): when a file is above its type's limit or all together above assets.askAbove (MB) and no store is given,
 * nothing is written: → { ok: false, error: 'ask', total, files, over: [{ file, size, max }], askAbove, choices, lfs }.
 *   git    as they are; lfs  through git LFS: what is above its limit and every file that is not text (TEXT_EXT);
 *   local  the folder keeps its files out of git (its own .gitignore, like a folder set to „nicht in git“: the rows
 *          stay in git), only into a folder git has no files in yet.
 * → { ok, files: [rel] copied, registered: [rel], touched: [abs], store, total } | { ok: false, error, … }
 */
function importExisting(root, files, opts = {}) {
  const cfg = config(root);
  let folder = line(opts.folder).replace(/\\/g, '/').replace(/\/+$/, '');
  if (folder.startsWith('{memory}')) folder = expand(root, folder);
  if (!folder) return { ok: false, error: 'folder' };
  const toDir = path.resolve(root, folder);
  folder = rel(root, toDir);
  if (!inside(root, toDir) || !roots(root).some(r => folder === r || folder.startsWith(r + '/'))) return { ok: false, error: 'outside', folder };
  for (const d of [opts.date, ...(Array.isArray(files) ? files : [files]).map(e => e && e.date)]) if (rowDate(d) === null) return { ok: false, error: 'date', date: String(d) };
  const keepName = opts.keepName !== false;
  const named = n => { const t = typeOf(cfg, n), e = (t && t.ext.filter(x => n.toLowerCase().endsWith(x)).sort((a, b) => b.length - a.length)[0]) || path.extname(n); return (slug(path.basename(n).slice(0, -e.length || undefined)) || 'asset') + e.toLowerCase(); };
  const items = [];
  for (const entry of Array.isArray(files) ? files : [files]) {
    const e = typeof entry === 'string' ? { from: entry } : { ...(entry || {}) };
    const from = path.resolve(root, String(e.from || ''));
    let st; try { st = fs.statSync(from); } catch { return { ok: false, error: 'missing', file: String(e.from || '') }; }
    if (st.isDirectory()) {
      const walk = (dir, sub) => {
        for (const d of fs.readdirSync(dir, { withFileTypes: true })) {
          if (d.name.startsWith('.') || d.name === 'node_modules') continue;
          const abs = path.join(dir, d.name);
          if (d.isDirectory()) walk(abs, sub + '/' + d.name); else if (d.isFile()) items.push({ ...e, title: '', from: abs, to: sub + '/' + d.name });
        }
      };
      walk(from, path.basename(from));
    } else if (st.isFile()) {
      const name = path.basename(String(e.name || from));
      items.push({ ...e, from, to: keepName ? name : named(name) });
    }
  }
  if (!items.length) return { ok: false, error: 'empty' };
  const plan = [], clash = [];
  for (const it of items) {
    const dest = path.join(toDir, it.to);
    if (!inside(toDir, dest)) return { ok: false, error: 'outside', file: it.to };
    const size = fs.statSync(it.from).size, type = typeOf(cfg, dest);
    let action = 'copy';
    if (path.resolve(it.from) === dest || (fs.existsSync(dest) && sameFile(it.from, dest))) action = 'register';
    else if (fs.existsSync(dest)) clash.push(rel(root, dest));
    plan.push({ ...it, dest, size, type, action, over: !!(type && type.max && size > type.max * MB) });
  }
  if (clash.length) return { ok: false, error: 'exists', files: clash };
  const copy = plan.filter(x => x.action === 'copy');
  const total = copy.reduce((n, x) => n + x.size, 0);
  const over = copy.filter(x => x.over).map(x => ({ file: rel(root, x.dest), size: x.size, max: x.type.max }));
  const store = ['git', 'lfs', 'local'].includes(opts.store) ? opts.store : '';
  const L = require('./asset-lfs');
  if (!store && (over.length || total > cfg.askAbove * MB))
    return { ok: false, error: 'ask', total, files: plan.length, over, askAbove: cfg.askAbove, choices: ['git', 'lfs', 'local'], lfs: L.ready(root) };
  const planOut = plan.map(x => ({ from: x.from, file: rel(root, x.dest), size: x.size, type: x.type ? x.type.id : '', action: x.action, ...(x.over ? { over: true } : {}) }));
  if (opts.dry) return { ok: true, dry: true, plan: planOut, total, over, store: store || 'git' };
  const touched = [];
  if (store === 'lfs') {
    const r = L.ready(root);
    if (!r.ok) return { ok: false, error: 'lfs', why: r.why };
    for (const x of copy) if (x.over || !TEXT_EXT.has(path.extname(x.dest).toLowerCase())) {
      const ga = L.track(root, rel(root, path.dirname(x.dest)), path.extname(x.dest));
      if (ga && !touched.includes(ga)) touched.push(ga);
    }
  }
  if (store === 'local') {
    const G = require('./asset-git');
    if (G.tracked(root, folder).length) return { ok: false, error: 'local', why: 'tracked', folder };
    const g = G.set(root, folder, 'team');
    if (!g.ok && g.error !== 'repo') return { ok: false, error: 'local', why: g.error, folder };
    if (g.ok) touched.push(...g.written);
  }
  const host = paths(root).host, copied = [], registered = [];
  for (const x of plan) {
    const before = fs.statSync(x.from);
    if (x.action === 'copy') {
      mkdirp(path.dirname(x.dest));
      if (opts.move) { fs.renameSync(x.from, x.dest); if (inside(host, x.from)) touched.push(x.from); }
      else { fs.copyFileSync(x.from, x.dest); try { fs.utimesSync(x.dest, before.atime, before.mtime); } catch { /* the time is only a hint */ } }
      touched.push(x.dest); copied.push(rel(root, x.dest));
    } else registered.push(rel(root, x.dest));
    // the row: only for a file of a known type (a page's styles and scripts come along without one)
    if (!x.type || x.type.preview === 'link') continue;
    const dir = path.dirname(x.dest), name = path.basename(x.dest);
    const has = meta.read(dir).rows.find(r => r.target === name);
    const date = rowDate(x.date) || rowDate(opts.date) || (has && has.date ? '' : stamp(before.mtime));
    touched.push(meta.upsert(root, dir, { target: name, title: line(x.title || (x.to.includes('/') ? '' : opts.title) || ''), type: x.type.id,
      description: x.description ?? opts.description, date, source: x.source || opts.source, level: x.level || opts.level }));
    if (x.action === 'copy') {
      const box = containerOf(root, rel(root, dir));
      afterPlaced(root, { datei: rel(root, x.dest), typ: x.type.id, ordner: rel(root, dir), container: box ? box.folder : '', aufgabe: '', sitzung: '', titel: line(x.title || ''), beschreibung: line(x.description ?? opts.description ?? ''), ticket: '' }, box);
    }
  }
  return { ok: true, files: copied, registered, touched: [...new Set(touched)], store: store || 'git', total };
}

/** Change the sentence of an asset (a file, or a URL with the ASSETS.md it is listed in). → the ASSETS.md */
function describe(root, { file, url, text }) {
  if (url) {
    const dir = path.dirname(path.resolve(root, file));
    if (!inside(root, dir)) return null;
    return meta.upsert(root, dir, { target: url, description: text });
  }
  const abs = path.resolve(root, String(file || ''));
  if (!inside(root, abs) || !fs.existsSync(abs)) return null;
  return meta.upsert(root, path.dirname(abs), { target: path.basename(abs), description: text });
}

/**
 * Set the tags of an asset (a file, or a URL with the ASSETS.md it is listed in), all at once. A file without
 * a row gets one. → the ASSETS.md, or null
 */
function tag(root, { file, url, tags }) {
  if (url) {
    const dir = path.dirname(path.resolve(root, file));
    if (!inside(root, dir)) return null;
    return meta.setTags(root, dir, url, tags);
  }
  const abs = path.resolve(root, String(file || ''));
  if (!inside(root, abs) || !fs.existsSync(abs)) return null;
  const dir = path.dirname(abs), name = path.basename(abs);
  return meta.setTags(root, dir, name, tags) || meta.upsert(root, dir, { target: name, tags });
}

/**
 * Move an asset to another folder of the library; its row goes along, links to it are set to the
 * new place. → { ok, file, touched: [abs] } | { ok: false, error }
 */
function move(root, { file, url, to }) {
  const toDir = path.resolve(root, String(to || ''));
  const toRel = rel(root, toDir);
  if (!inside(root, toDir) || !roots(root).some(r => toRel === r || toRel.startsWith(r + '/'))) return { ok: false, error: 'outside' };
  mkdirp(toDir);
  if (url) {
    const fromDir = path.dirname(path.resolve(root, file));
    const t = meta.take(root, fromDir, url);
    if (!t.row) return { ok: false, error: 'missing' };
    const f = meta.upsert(root, toDir, t.row);
    return { ok: true, file: rel(root, f), touched: [t.file, f] };
  }
  const abs = path.resolve(root, String(file || ''));
  if (!inside(root, abs) || !fs.existsSync(abs)) return { ok: false, error: 'missing' };
  let name = path.basename(abs), dest = path.join(toDir, name), n = 2;
  const ext = path.extname(name), stem = name.slice(0, name.length - ext.length);
  while (fs.existsSync(dest)) { name = `${stem}-${n++}${ext}`; dest = path.join(toDir, name); }
  fs.renameSync(abs, dest);
  const t = meta.take(root, path.dirname(abs), path.basename(abs));
  const touched = [abs, dest];
  if (t.file) touched.push(t.file);
  if (t.row) touched.push(meta.upsert(root, toDir, { ...t.row, target: name }));
  touched.push(...rewriteRefs(root, abs, dest));
  return { ok: true, file: rel(root, dest), touched };
}

/**
 * Delete an asset, or (keep: true) only take it off the tab: the file stays and stays hidden. An asset that is only
 * a link has nothing to delete: its row goes. The line in ASSETS.md goes in every case. → { ok, touched }
 */
function remove(root, { file, url, keep = false } = {}) {
  const a = list(root).find(x => (url ? x.url === url : !x.url && x.file === file));
  if (!a) return { ok: false, error: 'missing' };
  const abs = path.resolve(root, a.file);
  if (!inside(root, abs)) return { ok: false, error: 'outside' };
  const touched = [];
  if (a.url) {
    if (path.basename(abs) === meta.FILE) { const t = meta.take(root, path.dirname(abs), a.url); if (!t.row) return { ok: false, error: 'missing' }; touched.push(t.file); }
    else {
      // a links.md: the line and its second line with who and when
      const lines = fs.readFileSync(abs, 'utf8').split(/\r?\n/);
      const i = lines.findIndex(l => l.includes('](' + a.url + ')'));
      if (i < 0) return { ok: false, error: 'missing' };
      lines.splice(i, lines[i + 1] && /^\s{2,}\S/.test(lines[i + 1]) ? 2 : 1);
      fs.writeFileSync(abs, lines.join('\n'), 'utf8');
      touched.push(abs);
    }
    return { ok: true, touched, name: a.title || a.url };
  }
  const t = meta.take(root, path.dirname(abs), path.basename(abs));
  if (t.file) touched.push(t.file);
  if (keep) {
    const cfgFile = paths(root).projectConfigFile;
    const cfg = readJson(cfgFile) || {};
    cfg.assets = { ...(cfg.assets || {}), hidden: [...new Set([...((cfg.assets || {}).hidden || []), a.file])] };
    mkdirp(path.dirname(cfgFile));
    fs.writeFileSync(cfgFile, JSON.stringify(cfg, null, 2) + '\n', 'utf8');
    touched.push(cfgFile);
  } else {
    fs.rmSync(abs, { force: true });
    touched.push(abs);
  }
  return { ok: true, touched, name: a.title || path.basename(a.file) };
}

/**
 * A hook uploaded a file and gave back its link: the row points to the link, links in docs and
 * tasks too. The file goes to <local folder>/hochgeladen/bis-<date> for as many days as the
 * container, the type or all types say (0 = removed at once, "always" = …/immer). → { ok, touched }
 */
function uploaded(root, file, url, home = '') {
  const abs = path.resolve(root, String(file || ''));
  if (!inside(root, abs) || !/^https?:\/\//i.test(String(url || ''))) return { ok: false, error: 'input' };
  const dir = path.dirname(abs), name = path.basename(abs), cfg = config(root);
  const d = meta.read(dir);
  const old = d.rows.find(r => r.target === name) || {};
  const ty = typeOf(cfg, name);
  meta.take(root, dir, name);
  // the reference: where the rule meant the file (home, e.g. a task's material in git), else next to the file
  const to = home && inside(root, path.resolve(root, home)) ? path.resolve(root, home) : dir;
  mkdirp(to);
  const touched = [meta.upsert(root, to, { ...old, target: url, title: old.title || name, type: old.type || (ty ? ty.id : 'link') })];
  touched.push(...rewriteRefs(root, abs, url));
  if (fs.existsSync(abs)) {
    const box = containerOf(root, rel(root, dir));
    const days = keepOf(cfg, ty, box);
    if (days === 0) fs.rmSync(abs, { force: true });
    else {
      const until = days === 'always' ? 'immer' : 'bis-' + stamp(new Date(Date.now() + days * 864e5)).slice(0, 10);
      const keep = path.join(root, localOf(cfg, ty), UPLOADED, until);
      mkdirp(keep);
      let dest = path.join(keep, name), n = 2;
      while (fs.existsSync(dest)) dest = path.join(keep, `${n++}-${name}`);
      fs.renameSync(abs, dest);
    }
    touched.push(abs);
  }
  sweep(root);
  return { ok: true, touched };
}
/**
 * Local copies of uploaded files whose day has passed go: folders bis-<date> in every local folder
 * (all types' and each type's own); an older plain <date> folder by the days for all types.
 */
function sweep(root, now = Date.now()) {
  const cfg = config(root);
  for (const local of new Set([cfg.local, ...cfg.types.map(t => t.local).filter(Boolean)])) {
    const base = path.join(root, local, UPLOADED);
    let dirs = [];
    try { dirs = fs.readdirSync(base); } catch { continue; }
    for (const d of dirs) {
      const until = /^bis-(\d{4}-\d{2}-\d{2})$/.exec(d), old = /^\d{4}-\d{2}-\d{2}$/.test(d);
      const end = until ? Date.parse(until[1] + 'T23:59:59') : old && cfg.keep !== 'always' ? Date.parse(d + 'T00:00:00') + cfg.keep * 864e5 : NaN;
      if (Number.isFinite(end) && now > end) { try { fs.rmSync(path.join(base, d), { recursive: true, force: true }); } catch { /* next time */ } }
    }
  }
}

/**
 * A file beside a hosted workbench that the library may show: inside the project's start folder (its real path too,
 * so a link cannot lead out), in a folder the library shows there ({host}/…), nothing hidden (dot folders, files)
 * and no node_modules. Read only: describe, move and remove stay inside the workbench.
 */
function besideOk(root, abs, shown = true) {
  const p = paths(root);
  if (!p.inFolder || inside(root, abs) || !inside(p.host, abs)) return false;
  if (rel(p.host, abs).split('/').some(x => x.startsWith('.') || x === 'node_modules')) return false;
  if (shown && !roots(root).some(r => inside(path.resolve(root, r), abs) && !inside(root, path.resolve(root, r)))) return false;
  try { return inside(fs.realpathSync(p.host), fs.realpathSync(abs)); } catch { return false; }
}

/**
 * A page, or a part it loads (`parts`: the endings a page may load), by its path from the project's start folder:
 * a hosted workbench's pages and the folders beside it are one tree in /api/assets/page/, so a page's `../` reaches
 * what lies next to it in the project (a docs page's pictures). Inside the workbench as before (no dot folders,
 * no node_modules); beside it only read, never outside the project. → { abs, base, file } (git: run in base, file
 * from there) or null.
 */
function pagePart(root, relPath, parts) {
  const p = paths(root), r = String(relPath || '').replace(/\\/g, '/');
  if (!r || r.split('/').includes('..')) return null;
  const abs = path.resolve(p.host, r);
  if (!parts.has(path.extname(abs).toLowerCase())) return null;
  if (inside(root, abs)) {
    if (rel(root, abs).split('/').some(x => x.startsWith('.') || x === 'node_modules')) return null;
    return { abs, base: root, file: rel(root, abs) };
  }
  if (!fs.existsSync(abs) || !besideOk(root, abs, false)) return null;
  return { abs, base: p.host, file: rel(p.host, abs) };
}

/** The file to show for a path the library listed: inside the project and of a known type, else null. */
function fileFor(root, relPath) {
  const cfg = config(root);
  let abs = path.resolve(root, String(relPath || ''));
  const parent = path.join(paths(root).memoryDir, 'assets');
  if (!fs.existsSync(abs)) {
    for (const [old, key] of [['eingang', 'inbox'], ['inbox', 'inbox'], ['seiten', 'assetPages'], ['pages', 'assetPages']]) {
      const previous = path.join(parent, old);
      if (inside(previous, abs)) { const S = require('./storage-location'); abs = path.join(LOOK.has(path.resolve(root)) ? path.join(parent, S.folder(root, key)) : S.directory(root, key, parent), path.relative(previous, abs)); break; }
    }
  }
  if (!(inside(root, abs) || besideOk(root, abs)) || !fs.existsSync(abs) || !fs.statSync(abs).isFile()) return null;
  return typeOf(cfg, abs) ? abs : null;
}
/** Where git knows a listed file: the workbench for its own, the start folder for one beside it. → { base, file } */
function gitPlace(root, abs) {
  const base = inside(root, abs) ? root : paths(root).host;
  return { base, file: rel(base, abs) };
}

module.exports = { keepInbox, sweepInbox, INBOX_KEEP, remove, TYPES, RULES, SHOW, TEXT_PREVIEWS, HOSTS, VIA, STORE, RULE_STORE, FOR, ELSEWHERE, UPLOADED, LOCAL, KEEP, ME_FILE, localOf, keepOf, storeOf, cleanKeep, config, save, isMaterial, typeOf, roots, list, linksIn, containers, containerOf, saveContainer,
  usedIn, rewriteRefs, ruleFor, fill, planPlace, place, importExisting, ASK_ABOVE, TEXT_EXT, ticketOf, describe, tag, move, uploaded, sweep, fileFor, pagePart, gitPlace, cleanShow, cleanShowLine, look, slug };
