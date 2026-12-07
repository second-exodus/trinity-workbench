'use strict';

const fs   = require('node:fs');
const path = require('node:path');

const { paths } = require('./paths.js');
const { forProject: textsFor } = require('./i18n');

/**
 * Module cards suggested from the code: a first split of the project for a person to correct (Memory › Module, list
 * empty: „Aus dem Code vorschlagen“; `node trinity.js modules draft [--apply]`; GET/POST /api/modules/draft).
 * Reads the project's files only. Writes nothing but new MODULE.md files with `status: draft` — never over a card,
 * never for a folder a card already holds. Since 2026-11-24 (Mnemorya: all 43 cards were derived by hand from code
 * and docs).
 *
 * Where it looks (all from the start folder):
 *   workspaces       pnpm-workspace.yaml (packages:), package.json "workspaces" (npm, yarn): every folder they match
 *                    is a module. Its package.json gives the description, the kind (Art: App, Dienst, Bibliothek,
 *                    Werkzeug/Skript), „Bauen, starten, testen“ (its scripts with the package manager's call),
 *                    „Technik“ (known frameworks with their versions) and „Abhängigkeiten“ (the other workspaces it
 *                    depends on: imports, the field's one meaning). A folder without package.json counts too (a
 *                    Python service with requirements.txt). No workspaces: the start folder's package.json is one.
 *   inside an app    (the workspace's src/, else its folder) a folder name that recurs in two or more layers
 *                    (screens/duel, components/duel, services/duel) is a feature; so is one big folder in one layer
 *                    (BIG code files) and a folder of its own next to the layers (database/, navigation/) → sub-modules.
 *   rule files       .claude/rules/*.md (paths:), .github/instructions/*.instructions.md (applyTo:),
 *                    .cursor/rules/*.mdc (globs:): the part of a rule inside one module that names less than whole
 *                    layers is a sub-module (named after the rule), or joins the feature it meets. A rule only over
 *                    whole layers (screens/**, components/**) runs across features and is no boundary.
 *   supabase         supabase/config.toml: a module „Backend (Supabase)“; migrations, seed, tests → a sub-module for
 *                    the database; functions/* grouped by the first word of their name (duel-invite, duel-state →
 *                    duel), groups of two or more → sub-modules. Functions with verify_jwt = false are named under
 *                    „Schnittstellen“.
 *   tools, scripts   tools/ with sub-folders: a module, and a sub-folder with enough code (or a package.json / README
 *                    and code) a sub-module of it. scripts/ with code: a module.
 *
 * A suggestion whose files a card already owns (module-findings ownership rule) is left out („gibt es schon“); one
 * whose files only an existing parent card holds is put below that card instead.
 *
 *   plan(root) → { drafts: [{ id, name, description, values, from, source }], skipped: [{ id, as }], hints: [text] }
 *   apply(root, plan, { ids, commit }) → { ok, files, ids, committed }
 */

const ROLE = new Set(['screens', 'screen', 'components', 'component', 'services', 'service', 'hooks', 'stores', 'store', 'utils',
  'util', 'helpers', 'lib', 'libs', 'types', 'typings', 'config', 'constants', 'models', 'views', 'pages', 'routes', 'app',
  'assets', 'styles', 'theme', 'api', 'features', 'modules', 'containers', 'layouts', 'contexts', 'context', 'providers']);
const STOP = new Set(['__tests__', '__mocks__', '__snapshots__', 'test', 'tests', 'common', 'shared', 'ui', 'utils', 'helpers',
  'types', 'index', 'misc', 'base', 'core', 'internal']);
const BIG = 40;          // code files that make one folder in one layer a feature of its own
const FEATURE = 6;       // code files a feature over two or more layers needs at least (fewer stay with the app)
const OWN = 5;           // code files that make a folder next to the layers a sub-module
const TOOL = 5;          // code files that make a tools/ sub-folder a sub-module (or a package.json / README and code)
const RUN_MAX = 12;      // scripts listed under „Bauen, starten, testen“
const TECH = [['next', 'Next.js'], ['react', 'React'], ['react-native', 'React Native'], ['expo', 'Expo'], ['vue', 'Vue'],
  ['nuxt', 'Nuxt'], ['svelte', 'Svelte'], ['@sveltejs/kit', 'SvelteKit'], ['@angular/core', 'Angular'], ['astro', 'Astro'],
  ['electron', 'Electron'], ['vite', 'Vite'], ['express', 'Express'], ['fastify', 'Fastify'], ['hono', 'Hono'], ['koa', 'Koa'],
  ['@nestjs/core', 'NestJS'], ['typescript', 'TypeScript'], ['tailwindcss', 'Tailwind CSS'], ['nativewind', 'NativeWind'],
  ['zustand', 'Zustand'], ['redux', 'Redux'], ['@reduxjs/toolkit', 'Redux Toolkit'], ['@supabase/supabase-js', 'Supabase JS'],
  ['@prisma/client', 'Prisma'], ['drizzle-orm', 'Drizzle'], ['@nozbe/watermelondb', 'WatermelonDB'], ['i18next', 'i18next'],
  ['three', 'three.js'], ['@shopify/react-native-skia', 'Skia'], ['jest', 'Jest'], ['vitest', 'Vitest'],
  ['@playwright/test', 'Playwright'], ['esbuild', 'esbuild'], ['webpack', 'webpack']];
const APP = ['next', 'expo', 'react-native', 'nuxt', '@sveltejs/kit', '@angular/core', 'electron', 'astro', 'gatsby', '@remix-run/react'];
const SERVER = ['express', 'fastify', 'koa', 'hono', '@nestjs/core', '@hapi/hapi'];
const RUN_ORDER = ['dev', 'start', 'build', 'test', 'lint', 'check', 'typecheck', 'preview', 'serve'];

const slash = p => p.split(path.sep).join(path.posix.sep);
const readJson = f => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return null; } };
const readText = f => { try { return fs.readFileSync(f, 'utf8'); } catch { return ''; } };
const isDir = f => { try { return fs.statSync(f).isDirectory(); } catch { return false; } };
const kids = d => { try { return fs.readdirSync(d, { withFileTypes: true }).filter(e => e.isDirectory() && !e.name.startsWith('.')).map(e => e.name).sort(); } catch { return []; } };
const human = s => String(s).split(/[-_]+/).filter(Boolean).map(w => w[0].toUpperCase() + w.slice(1)).join('-');
const version = v => String(v || '').replace(/^[\^~>=<\s]+/, '').split(/\s/)[0];

/** The project as the draft needs it: start folder, its files (from Trinity's folder) and which are code. */
function project(root) {
  const F = require('./module-findings');
  const host = paths(root).host;
  const files = F.projectFiles(root);
  const back = slash(path.relative(root, host));
  const fromHost = rel => (back ? back + '/' + rel : rel);
  const code = new Set(files.filter(f => F.CODE.has(path.extname(f).slice(1).toLowerCase())));
  const under = (rel, onlyCode = true) => { const p = fromHost(rel).replace(/\/+$/, '') + '/'; return files.filter(f => f.startsWith(p) && (!onlyCode || code.has(f))); };
  return { host, files, code, back, fromHost, under, abs: rel => path.join(host, rel) };
}

// ── workspaces ──

function workspaceGlobs(P) {
  const out = [];
  const yaml = readText(P.abs('pnpm-workspace.yaml'));
  if (yaml) {
    let inPk = false;
    for (const l of yaml.split(/\r?\n/)) {
      if (/^packages\s*:/.test(l)) { inPk = true; continue; }
      if (inPk && /^\S/.test(l)) inPk = false;
      const m = inPk && /^\s*-\s*['"]?([^'"#]+?)['"]?\s*(#.*)?$/.exec(l);
      if (m) out.push(m[1].trim());
    }
  }
  const pkg = readJson(P.abs('package.json')) || {};
  const ws = Array.isArray(pkg.workspaces) ? pkg.workspaces : (pkg.workspaces && Array.isArray(pkg.workspaces.packages) ? pkg.workspaces.packages : []);
  out.push(...ws.filter(x => typeof x === 'string'));
  return Array.from(new Set(out));
}

/** The folders the workspace globs match (start-folder paths), each once. */
function workspaceFolders(P) {
  const R = require('./registry');
  const globs = workspaceGlobs(P);
  const take = globs.filter(g => !g.startsWith('!')), drop = globs.filter(g => g.startsWith('!')).map(g => R.globRe(g.slice(1).replace(/\/+$/, '')));
  const out = new Set();
  for (const g0 of take) {
    const g = g0.replace(/^\.\//, '').replace(/\/+$/, '');
    if (!/[*?]/.test(g)) { if (isDir(P.abs(g))) out.add(g); continue; }
    const stem = R.stemOf(g), re = R.globRe(g);
    const deep = g.includes('**');
    const walk = (rel, depth) => { for (const k of kids(P.abs(rel || '.'))) {
      if (R.IGNORE.has(k)) continue;
      const r = rel ? rel + '/' + k : k;
      if (re.test(r) && (!deep || fs.existsSync(P.abs(r + '/package.json')))) out.add(r);
      if (depth < (deep ? 4 : g.split('/').length)) walk(r, depth + 1);
    } };
    walk(stem, stem ? stem.split('/').length : 0);
  }
  return [...out].filter(f => !drop.some(re => re.test(f)) && P.under(f, false).length).sort();
}

function packageManager(P) {
  const pkg = readJson(P.abs('package.json')) || {};
  const pm = String(pkg.packageManager || '');
  if (pm.startsWith('pnpm') || fs.existsSync(P.abs('pnpm-lock.yaml')) || fs.existsSync(P.abs('pnpm-workspace.yaml'))) return 'pnpm';
  if (pm.startsWith('yarn') || fs.existsSync(P.abs('yarn.lock'))) return 'yarn';
  if (pm.startsWith('bun') || fs.existsSync(P.abs('bun.lockb'))) return 'bun';
  return 'npm';
}

/** „Bauen, starten, testen“ from scripts: "- `pnpm --filter web dev` — next dev". */
function runOf(t, P, folder, pkg, pm, isRoot) {
  const scripts = Object.entries((pkg && pkg.scripts) || {});
  const call = name => {
    if (isRoot) return pm === 'npm' ? `npm run ${name}` : `${pm} ${name}`;
    if (pm === 'pnpm') return `pnpm --filter ${pkg.name || './' + folder} ${name}`;
    if (pm === 'yarn') return `yarn workspace ${pkg.name} ${name}`;
    if (pm === 'bun') return `cd ${folder} && bun run ${name}`;
    return `npm run ${name} -w ${folder}`;
  };
  const rank = n => { const i = RUN_ORDER.findIndex(x => n === x || n.startsWith(x + ':')); return i < 0 ? RUN_ORDER.length : i; };
  const sorted = scripts.sort((a, b) => rank(a[0]) - rank(b[0]) || a[0].localeCompare(b[0]));
  const lines = sorted.slice(0, RUN_MAX).map(([n, c]) => `- \`${call(n)}\` — \`${String(c).replace(/`/g, "'").slice(0, 120)}\``);
  if (sorted.length > RUN_MAX) lines.push('- ' + t('mdd.run.more', { n: sorted.length - RUN_MAX, file: (folder ? folder + '/' : '') + 'package.json' }));
  // a folder without scripts: what its files say
  if (!lines.length) {
    if (fs.existsSync(P.abs(path.join(folder, 'requirements.txt')))) lines.push(`- \`pip install -r ${folder ? folder + '/' : ''}requirements.txt\``);
    if (fs.existsSync(P.abs(path.join(folder, 'docker-compose.yml'))) || fs.existsSync(P.abs(path.join(folder, 'compose.yml')))) lines.push(`- \`docker compose -f ${folder ? folder + '/' : ''}docker-compose.yml up\``);
    else if (fs.existsSync(P.abs(path.join(folder, 'Dockerfile')))) lines.push(`- \`docker build ${folder || '.'}\``);
  }
  return lines.join('\n');
}

function techOf(pkg, P, folder) {
  const deps = { ...((pkg && pkg.dependencies) || {}), ...((pkg && pkg.devDependencies) || {}) };
  const out = TECH.filter(([id]) => deps[id]).map(([id, name]) => `${name} ${version(deps[id])}`.trim());
  if (!pkg) {
    const req = readText(P.abs(path.join(folder, 'requirements.txt')));
    if (req) out.push('Python: ' + req.split(/\r?\n/).map(l => l.trim()).filter(l => l && !l.startsWith('#')).slice(0, 8).join(', '));
    if (fs.existsSync(P.abs(path.join(folder, 'Dockerfile')))) out.push('Docker');
  }
  return out.join(' · ');
}

/** Art as a value of the project's template (in its work language): App, Dienst, Bibliothek, Modul, Feature, Werkzeug/Skript. */
function artValue(root, kind) {
  const T = require('./module-templates');
  const B = require('./builtins');
  const IDX = { app: 0, service: 1, library: 2, module: 3, feature: 4, tool: 5 };
  const field = T.fieldsOf(T.get(root, 'standard')).find(f => f.id === 'art');
  if (!field || !field.values) return '';
  const local = (T.fieldsOf(B.template(T.STANDARD || {}, B.langOf(root), 'tpl.module.standard')).find(f => f.id === 'art') || {}).values || [];
  const want = [local[IDX[kind]], ['App', 'Dienst', 'Bibliothek', 'Modul', 'Feature', 'Werkzeug/Skript'][IDX[kind]]].filter(Boolean);
  return want.find(v => field.values.includes(v)) || '';
}

function kindOf(P, folder, pkg) {
  const deps = { ...((pkg && pkg.dependencies) || {}), ...((pkg && pkg.devDependencies) || {}) };
  const top = folder.split('/')[0];
  if (APP.some(d => deps[d])) return 'app';
  const docker = fs.existsSync(P.abs(path.join(folder, 'Dockerfile')));
  if (SERVER.some(d => deps[d]) || (docker && (/^services?$/.test(top) || !pkg))) return 'service';
  if (pkg && pkg.bin) return 'tool';
  if (/^(tools|scripts|bin)$/.test(top)) return 'tool';
  if ((pkg && (pkg.main || pkg.module || pkg.exports || pkg.types)) || /^(packages|libs?)$/.test(top)) return 'library';
  return 'module';
}

// ── inside an app: features, folders of their own ──

function insideApp(t, P, ws) {
  const base = isDir(P.abs(ws.folder + '/src')) ? ws.folder + '/src' : ws.folder;
  const layers = kids(P.abs(base)).filter(k => !k.startsWith('_'));
  const roleLayers = layers.filter(l => ROLE.has(l.toLowerCase()));
  const where = new Map();   // feature name → [layer]
  for (const l of roleLayers) for (const k of kids(P.abs(base + '/' + l))) {
    // route folders of a framework ([locale], (auth)) are no features
    if (STOP.has(k.toLowerCase()) || /^[_[(.]/.test(k)) continue;
    if (!where.has(k)) where.set(k, []);
    where.get(k).push(l);
  }
  const subs = [];
  for (const [name, ls] of [...where.entries()].sort()) {
    const n = ls.reduce((s, l) => s + P.under(base + '/' + l + '/' + name).length, 0);
    if (n < FEATURE || (ls.length < 2 && n < BIG)) continue;
    // files named like it right in the layers: screens/DuelScreen.tsx
    const cap = name[0].toUpperCase() + name.slice(1);
    const loose = roleLayers.filter(l => P.files.some(f => f.startsWith(P.fromHost(base + '/' + l + '/' + cap)) && !f.slice(P.fromHost(base + '/' + l + '/').length).includes('/')));
    const pathsList = [...ls.map(l => P.fromHost(`${base}/${l}/${name}`)), ...loose.map(l => P.fromHost(`${base}/${l}/${cap}*`))];
    subs.push({ slug: SLUG(name), name: human(name.replace(/([a-z0-9])([A-Z])/g, '$1-$2')), kind: 'feature', paths: [...new Set(pathsList)], layers: ls,
      description: t('mdd.desc.feature', { parent: ws.name, name, layers: ls.join(', ') }), from: ls.map(l => `${base}/${l}/${name}`).join(', ') });
  }
  // folders of their own next to the layers: database/, navigation/
  for (const k of layers.filter(l => !ROLE.has(l.toLowerCase()) && !STOP.has(l.toLowerCase()) && !/^[_[(.]/.test(l))) {
    if (P.under(base + '/' + k).length < OWN) continue;
    subs.push({ slug: SLUG(k), name: human(k), kind: 'module', paths: [P.fromHost(base + '/' + k)], own: base + '/' + k,
      description: t('mdd.desc.folderPart', { parent: ws.name, folder: base + '/' + k }), from: base + '/' + k });
  }
  return { base, layers, roleLayers, subs };
}

// ── rule files: hints for boundaries ──

function ruleFiles(P) {
  const out = [];
  const list = (dir, re) => { try { return fs.readdirSync(P.abs(dir)).filter(f => re.test(f)).sort().map(f => dir + '/' + f); } catch { return []; } };
  const head = text => { const m = /^---\r?\n([\s\S]*?)\r?\n---/.exec(text); return m ? m[1] : ''; };
  const field = (h, key) => {
    const lines = h.split(/\r?\n/);
    const i = lines.findIndex(l => new RegExp('^' + key + '\\s*:').test(l));
    if (i < 0) return [];
    const rest = lines[i].replace(new RegExp('^' + key + '\\s*:\\s*'), '').trim();
    if (rest.startsWith('[')) { try { return JSON.parse(rest.replace(/'/g, '"')); } catch { return rest.slice(1, -1).split(',').map(x => x.trim().replace(/^["']|["']$/g, '')); } }
    if (rest) return rest.replace(/^["']|["']$/g, '').split(',').map(x => x.trim()).filter(Boolean);
    const items = [];
    for (let j = i + 1; j < lines.length && /^\s+-\s/.test(lines[j]); j++) items.push(lines[j].replace(/^\s+-\s*/, '').trim().replace(/^["']|["']$/g, ''));
    return items;
  };
  for (const f of list('.claude/rules', /\.md$/i)) out.push({ name: path.basename(f, '.md'), file: f, globs: field(head(readText(P.abs(f))), 'paths') });
  for (const f of list('.github/instructions', /\.instructions\.md$/i)) out.push({ name: path.basename(f).replace(/\.instructions\.md$/i, ''), file: f, globs: field(head(readText(P.abs(f))), 'applyTo') });
  for (const f of list('.cursor/rules', /\.mdc$/i)) out.push({ name: path.basename(f, '.mdc'), file: f, globs: field(head(readText(P.abs(f))), 'globs') });
  return out.filter(r => r.globs.length);
}

// ── supabase ──

function supabase(t, P) {
  const dir = ['supabase'].find(d => fs.existsSync(P.abs(d + '/config.toml')));
  if (!dir) return null;
  const toml = readText(P.abs(dir + '/config.toml'));
  const noJwt = [];
  let cur = '';
  for (const l of toml.split(/\r?\n/)) {
    const s = /^\[functions\.([^\]]+)\]/.exec(l.trim());
    if (s) { cur = s[1]; continue; }
    if (/^\[/.test(l.trim())) cur = '';
    if (cur && /^verify_jwt\s*=\s*false/.test(l.trim())) noJwt.push(cur);
  }
  const fnDir = dir + '/functions';
  const fns = kids(P.abs(fnDir)).filter(f => !f.startsWith('_'));
  const word = f => f.split(/[-_]/)[0];
  const words = new Set(fns.map(word));
  const key = f => { const w = word(f); return w.endsWith('s') && words.has(w.slice(0, -1)) ? w.slice(0, -1) : w; };
  const groups = new Map();
  for (const f of fns) { if (!groups.has(key(f))) groups.set(key(f), []); groups.get(key(f)).push(f); }
  const subs = [];
  const dbParts = ['migrations', 'seed', 'seed.sql', 'tests', 'snippets', 'schemas'].filter(x => fs.existsSync(P.abs(dir + '/' + x)));
  if (dbParts.length) subs.push({ slug: 'database', name: t('mdd.name.db'), kind: 'module', paths: dbParts.map(x => P.fromHost(dir + '/' + x)),
    description: t('mdd.desc.db'), from: dbParts.map(x => dir + '/' + x).join(', ') });
  const single = [];
  for (const [w, list] of [...groups.entries()].sort()) {
    if (list.length < 2) { single.push(...list); continue; }
    const nj = list.filter(f => noJwt.includes(f));
    subs.push({ slug: 'functions-' + w, name: t('mdd.name.functions', { word: w }), kind: 'service', paths: list.map(f => P.fromHost(fnDir + '/' + f)),
      description: t('mdd.desc.functions', { word: w, list: list.join(', ') }), api: nj.length ? t('mdd.api.nojwt', { list: nj.join(', ') }) : '',
      run: list.map(f => `- \`supabase functions serve ${f}\``).slice(0, RUN_MAX).join('\n'), from: `${fnDir}/${w}*` });
  }
  const nj = single.filter(f => noJwt.includes(f));
  return {
    folder: dir, slug: 'supabase', name: t('mdd.name.backend'), kind: 'service', paths: [P.fromHost(dir)],
    description: t('mdd.desc.backend', { folder: dir, n: fns.length }), tech: 'Supabase · Postgres · Deno (Edge Functions)',
    run: ['- `supabase start`', fns.length ? '- `supabase functions serve`' : '', dbParts.includes('migrations') ? '- `supabase db push`' : ''].filter(Boolean).join('\n'),
    api: [single.length ? t('mdd.api.functions', { list: single.join(', ') }) : '', nj.length ? t('mdd.api.nojwt', { list: nj.join(', ') }) : ''].filter(Boolean).join('\n\n'),
    subs, from: `${dir}/config.toml, ${fnDir}/*`,
  };
}

// ── tools and scripts ──

function tools(t, P, taken) {
  const out = [];
  for (const dir of ['tools']) {
    if (!isDir(P.abs(dir)) || taken.has(dir)) continue;
    const subs = [];
    for (const k of kids(P.abs(dir))) {
      if (taken.has(dir + '/' + k)) continue;
      const n = P.under(dir + '/' + k).length;
      const marked = fs.existsSync(P.abs(`${dir}/${k}/package.json`)) || fs.existsSync(P.abs(`${dir}/${k}/README.md`));
      if (n >= TOOL || (marked && n >= 1)) {
        const pkg = readJson(P.abs(`${dir}/${k}/package.json`));
        subs.push({ slug: SLUG(k), name: human(k), kind: 'tool', paths: [P.fromHost(dir + '/' + k)], pkg,
          description: (pkg && pkg.description) || t('mdd.desc.tool', { folder: dir + '/' + k }), from: dir + '/' + k, folder: dir + '/' + k });
      }
    }
    if (!P.under(dir).length) continue;
    out.push({ folder: dir, slug: dir, name: t('mdd.name.tools'), kind: 'tool', paths: [P.fromHost(dir)], description: t('mdd.desc.tools', { folder: dir }), subs, from: dir });
  }
  if (isDir(P.abs('scripts')) && !taken.has('scripts') && P.under('scripts').length) {
    out.push({ folder: 'scripts', slug: 'scripts', name: t('mdd.name.scripts'), kind: 'tool', paths: [P.fromHost('scripts')], description: t('mdd.desc.tools', { folder: 'scripts' }), subs: [], from: 'scripts' });
  }
  return out;
}

// ── the plan ──

// learningPath → learning-path, [locale] → locale
const SLUG = s => require('./flows').toTaskSlug(String(s).replace(/([a-z0-9])([A-Z])/g, '$1-$2')).slice(0, 40);

function plan(root) {
  const t = textsFor(root);
  const P = project(root);
  const pm = packageManager(P);
  const hints = [];
  const tops = [];
  const folders = workspaceFolders(P);
  const rootPkg = readJson(P.abs('package.json'));
  const pkgName = new Map();
  // workspaces (or the start folder's own package)
  const wsList = folders.length ? folders : (rootPkg ? [''] : []);
  const slugs = new Map();
  for (const folder of wsList) {
    const base = folder ? path.basename(folder) : (rootPkg.name || path.basename(P.host));
    let slug = SLUG(base);
    if (slugs.has(slug)) slug = SLUG(folder.replace(/\//g, '-'));
    slugs.set(slug, folder);
    const pkg = readJson(P.abs(path.join(folder, 'package.json')));
    if (pkg && pkg.name) pkgName.set(pkg.name, slug);
    tops.push({ folder, slug, name: human(base.replace(/^@[^/]+\//, '')), kind: kindOf(P, folder, pkg), pkg,
      paths: [P.fromHost(folder || '.')].map(p => p || '.'),
      description: (pkg && pkg.description) || (pkg && pkg.name ? t('mdd.desc.package', { pkg: pkg.name, folder: folder || '.' }) : t('mdd.desc.folder', { folder: folder || '.' })),
      tech: techOf(pkg, P, folder), run: runOf(t, P, folder, pkg, pm, !folder),
      from: folder ? `${folder}/package.json (${t('mdd.from.workspace')})` : 'package.json', subs: [] });
  }
  // what each workspace imports from the others: its „Abhängigkeiten“
  for (const m of tops) {
    const deps = { ...((m.pkg && m.pkg.dependencies) || {}), ...((m.pkg && m.pkg.devDependencies) || {}), ...((m.pkg && m.pkg.peerDependencies) || {}) };
    m.uses = Object.keys(deps).map(d => pkgName.get(d)).filter(s => s && s !== m.slug);
  }
  // inside the apps
  for (const m of tops.filter(x => x.kind === 'app' && x.folder)) { const a = insideApp(t, P, m); m.subs.push(...a.subs); m.app = a; }
  // rule files: a part of a module that names less than whole layers
  for (const r of ruleFiles(P)) {
    const R = require('./registry');
    const globs = r.globs.map(g => g.replace(/^\.\//, ''));
    const homes = new Map();
    for (const g of globs) {
      const stem = R.stemOf(g) || '';
      const home = tops.find(m => m.folder && (stem === m.folder || stem.startsWith(m.folder + '/')));
      if (!home) continue;
      if (!homes.has(home)) homes.set(home, []);
      homes.get(home).push(g);
    }
    if (!homes.size) continue;
    for (const [home, gs] of homes) {
      const base = home.app ? home.app.base : home.folder;
      // a glob over a whole layer (screens/**) or the whole app is no boundary; a folder named like the rule is
      const nameOf = g => R.stemOf(g).slice(base.length + 1).split('/')[0];
      const parts = gs.filter(g => {
        const stem = R.stemOf(g);
        if (stem === base || stem === home.folder || !stem.startsWith(base + '/')) return false;
        const rest = stem.slice(base.length + 1);
        const whole = !rest.includes('/') && (g === stem || /^\/?\*\*(\/\*)?$/.test(g.slice(stem.length).replace(/^\//, '/')) || g.endsWith('/**/*') || g.endsWith('/**'));
        return !(whole && ROLE.has(rest.toLowerCase()) && rest.toLowerCase() !== r.name.toLowerCase());
      });
      if (!parts.length) continue;
      const own = parts.filter(g => SLUG(nameOf(g)) === SLUG(r.name));
      // joins the feature or own folder it meets most, else a sub-module of its own
      const hit = home.subs.map(s => ({ s, n: parts.filter(g => s.paths.some(p => { const h = require('./host-paths').fromRoot(root, p) || p; return R.stemOf(g).startsWith(R.stemOf(h)) || R.stemOf(h).startsWith(R.stemOf(g)); })).length }))
        .filter(x => x.n).sort((a, b) => b.n - a.n)[0];
      if (hit && hit.n * 2 >= parts.length && !own.length) { hit.s.rules = [...(hit.s.rules || []), r.file]; continue; }
      if (own.length && home.subs.some(s => s.slug === SLUG(r.name))) { home.subs.find(s => s.slug === SLUG(r.name)).rules = [r.file]; continue; }
      home.subs.push({ slug: SLUG(r.name), name: human(r.name), kind: 'module', paths: [...new Set(parts.map(g => require('./host-paths').rootGlob(root, g.replace(/\/\*\*(\/\*)?$/, ''))))],
        description: t('mdd.desc.rule', { parent: home.name, rule: r.name, paths: parts.slice(0, 4).join(', ') }), from: r.file, rules: [r.file] });
    }
    if (homes.size > 1) hints.push(t('mdd.hint.spans', { rule: r.file, modules: [...homes.keys()].map(m => m.slug).join(', ') }));
  }
  // supabase, tools, scripts
  const sb = supabase(t, P);
  if (sb && !tops.some(m => m.folder === sb.folder)) tops.push(sb);
  tops.push(...tools(t, P, new Set(tops.map(m => m.folder))));

  // as cards: ids, values; then against what already exists
  const drafts = [];
  const date = new Date().toISOString().substring(0, 10);
  const card = (m, id, parentName) => ({
    id, name: m.name, description: m.description, from: m.from,
    values: { art: artValue(root, m.kind), status: 'draft', paths: m.paths, ...(m.tech ? { tech: m.tech } : {}), ...(m.run ? { run: m.run } : {}), ...(m.api ? { api: m.api } : {}) },
    uses: m.uses || [], parentName,
    source: t('mdd.source.text', { date, from: [m.from, ...(m.rules || []).filter(x => x !== m.from)].filter(Boolean).join(', ') }),
  });
  for (const m of tops) {
    drafts.push(card(m, m.slug));
    for (const s of m.subs || []) {
      const d = card(s, m.slug + '/' + s.slug, m.name);
      if (s.folder && s.pkg) { d.values.tech = techOf(s.pkg, P, s.folder); d.values.run = runOf(t, P, s.folder, s.pkg, pm, false); }
      drafts.push(d);
    }
  }
  for (const d of drafts) d.uses = d.uses.filter(u => drafts.some(x => x.id === u));
  return against(root, P, { drafts, skipped: [], hints });
}

/**
 * Leave out what a card already holds; put a suggestion below an existing card that holds its parent's files.
 * A draft's files: the code its paths name. Its owner: the card owning most of them (module-findings ownership rule).
 */
function against(root, P, out) {
  const F = require('./module-findings');
  const M = require('./modules');
  const existing = F.moduleList(root);
  if (!existing.length) return out;
  const hits = F.membership(root, existing, P.files.filter(f => P.code.has(f)));
  // who owns most of these paths' code files: a top-level suggestion is compared with top-level cards (its files may
  // lie in their sub-modules), a sub-module with the card itself
  const ownerOfFiles = (paths, top) => {
    const files = F.membership(root, [{ id: 'x', paths }], P.files.filter(f => P.code.has(f)));
    const count = new Map();
    for (const f of files.keys()) {
      const got = hits.get(f);
      const o = got ? F.ownerOf(got, false) : null;
      const k = o && o.owners.length === 1 ? (top ? o.owners[0].split('/')[0] : o.owners[0]) : '';
      count.set(k, (count.get(k) || 0) + 1);
    }
    const n = files.size, owned = n - (count.get('') || 0);
    const [best, c] = [...count.entries()].filter(([k]) => k).sort((a, b) => b[1] - a[1])[0] || ['', 0];
    // share: of all its files; held: a card owns most of the ones that have an owner, and those are a fair part
    return { n, best, share: n ? c / n : 0, held: owned >= n / 4 && owned ? c / owned >= 0.5 : false };
  };
  const has = id => !!id && fs.existsSync(path.join(M.folderOf(root, id) || '', M.FILE));
  const moved = new Map();   // a suggested top-level id → the card that holds it already
  const keep = [];
  for (const d of out.drafts) {
    const top = d.id.split('/')[0];
    if (!d.id.includes('/')) {
      if (has(d.id)) { out.skipped.push({ id: d.id, as: d.id }); moved.set(top, d.id); continue; }
      const o = ownerOfFiles(d.values.paths, true);
      // a card holds most of it (tools/ half unowned, the rest in „Werkzeuge“): that card it is, its parts go below it
      if (o.n && o.best && (o.share >= 0.5 || o.held)) { out.skipped.push({ id: d.id, as: o.best }); moved.set(top, o.best); continue; }
      keep.push(d);
      continue;
    }
    // a sub-module goes below the card that took over its parent
    const id = moved.has(top) ? moved.get(top) + d.id.slice(top.length) : d.id;
    const parent = id.slice(0, id.lastIndexOf('/'));
    if (has(id)) { out.skipped.push({ id: d.id, as: id }); continue; }
    const o = ownerOfFiles(d.values.paths, false);
    // a card owns most of its files: there already; only the parent holds them (no sub-module takes them): new below it
    if (o.n && o.best && o.share >= 0.5 && o.best !== parent) { out.skipped.push({ id: d.id, as: o.best }); continue; }
    // below a card a person wrote: its description names that card, not the suggested parent
    const pname = id !== d.id && has(parent) ? M.read(root, parent).name : '';
    keep.push({ ...d, id, ...(pname && d.parentName ? { description: d.description.replace(d.parentName, pname), parentName: pname } : {}) });
  }
  // a sub-module whose parent was left out and not taken over by a card has nowhere to go
  out.drafts = keep.filter(d => !d.id.includes('/') || keep.some(x => x.id === d.id.slice(0, d.id.lastIndexOf('/'))) || fs.existsSync(path.join(M.folderOf(root, d.id.slice(0, d.id.lastIndexOf('/'))) || '', M.FILE)));
  for (const d of out.drafts) d.uses = d.uses.map(u => (moved.has(u) ? moved.get(u) : u));
  return out;
}

/** Write the drafts (all, or these ids): parents first, then Trinity's part of each, the registries once. */
function apply(root, p = plan(root), { ids = null, commit = false } = {}) {
  const M = require('./modules');
  const t = textsFor(root);
  const tpl = require('./module-templates').get(root, 'standard').id;
  const list = p.drafts.filter(d => !ids || ids.includes(d.id)).sort((a, b) => a.id.split('/').length - b.id.split('/').length || a.id.localeCompare(b.id));
  const written = [];
  for (const d of list) {
    const parent = d.id.includes('/') ? d.id.slice(0, d.id.lastIndexOf('/')) : '';
    if (parent && !fs.existsSync(path.join(M.folderOf(root, parent), M.FILE))) continue;
    const folder = parent ? path.join(M.folderOf(root, parent), d.id.slice(d.id.lastIndexOf('/') + 1)) : path.join(M.dir(root), d.id);
    if (fs.existsSync(path.join(folder, M.FILE))) continue;   // never over a card
    fs.mkdirSync(folder, { recursive: true });
    const values = { ...d.values, ...(d.uses.length ? { uses: d.uses } : {}) };
    const data = { name: d.name, description: d.description, template: tpl, values, rules: [], docs: [], conventions: [], local: [],
      extra: `## ${t('mdd.source.title')}\n\n${d.source}` };
    fs.writeFileSync(path.join(folder, M.FILE), M.render(root, data), 'utf8');
    written.push(d.id);
  }
  // Trinity's part once all exist (a draft may depend on one written after it)
  const files = written.map(id => path.join(M.folderOf(root, id), M.FILE));
  for (const id of written) {
    const f = path.join(M.folderOf(root, id), M.FILE);
    const m = M.read(root, id);
    fs.writeFileSync(f, M.full(root, id, m), 'utf8');
  }
  const r = written.length ? require('./flows').saved(root, commit, files, 'trinity: ' + require('./i18n').commitMsg(root, 'module.drafts', { n: written.length }), false) : {};
  return { ok: true, ids: written, files: files.map(f => slash(path.relative(root, f))), committed: !!r.committed, error: r.error || null };
}

module.exports = { plan, apply, workspaceFolders, ruleFiles };
