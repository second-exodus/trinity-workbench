'use strict';

const fs   = require('node:fs');
const os   = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const { execFileSync } = require('node:child_process');

const { paths, readTrinityConfig } = require('./paths');
const ledger = require('./ledger');

/**
 * Setup v3, step 1: what lies in this folder? (entwicklung/design/setup-ablauf.html, part 1)
 *
 * Checked without AI and without the network, only from files. The answer is exactly one state:
 *
 *   oben       a Trinity sits in a folder above the project (monorepo, started in a sub folder)
 *   alt        Trinity in an old layout (program inside the brain)
 *   kaputt     Trinity's folders are there, its configuration is missing or unreadable
 *   halb       a setup was started and not finished
 *   drin       set up, and you are in the team (or there is no team list yet)
 *   neu        set up, the team list does not know your git address
 *   unklar     not set up, and the git repository starts further up than the project folder
 *   bestehend  not set up, the project holds code (or code and AI files)
 *   nurki      not set up, no code but AI files (CLAUDE.md, .claude/ …)
 *   leer       not set up, nothing but .git / README / .gitignore
 *
 * The order above is the priority: the first that fits wins. The result also carries the check
 * list the setup shows (groups trinity · user · assistants · project · aiFiles) as ids and states;
 * the UI turns them into words (locales: sd.*).
 *
 * Trinity is always one closed folder (trinity-workbench/) inside the project: when nothing is set
 * yet, the project is the folder above Trinity's own (hostDir '..'), unless Trinity was spread
 * over a project by an older install (its folder then holds the project's code itself).
 */

const CODE_MARKS = ['package.json', 'src', 'pom.xml', 'pyproject.toml', 'go.mod', 'Cargo.toml', 'composer.json', 'Gemfile',
  'requirements.txt', 'setup.py', 'build.gradle', 'build.gradle.kts', 'Makefile', 'CMakeLists.txt', 'app', 'lib'];
const CODE_EXT = /\.(js|mjs|cjs|ts|tsx|jsx|vue|svelte|py|cs|csproj|sln|java|kt|go|rs|php|rb|swift|ps1|psm1|c|cc|cpp|h|hpp|scala|dart)$/i;
// files and folders an AI assistant reads (relative to the project folder); kind = which puzzle they mostly feed
const AI_FILES = [
  { rel: 'CLAUDE.md', kind: 'rules' }, { rel: 'AGENTS.md', kind: 'rules' }, { rel: 'GEMINI.md', kind: 'rules' },
  { rel: '.github/copilot-instructions.md', kind: 'rules' }, { rel: '.github/instructions', kind: 'rules', dir: true },
  { rel: '.cursorrules', kind: 'rules' }, { rel: '.cursor/rules', kind: 'rules', dir: true }, { rel: '.windsurfrules', kind: 'rules' }, { rel: 'SOUL.md', kind: 'rules' },
  { rel: '.claude/skills', kind: 'skills', dir: true }, { rel: '.claude/commands', kind: 'skills', dir: true }, { rel: '.github/prompts', kind: 'skills', dir: true }, { rel: '.agents/skills', kind: 'skills', dir: true },
  { rel: '.claude/agents', kind: 'agents', dir: true }, { rel: '.github/agents', kind: 'agents', dir: true }, { rel: '.github/chatmodes', kind: 'agents', dir: true },
  { rel: '.claude/settings.json', kind: 'hooks' }, { rel: '.mcp.json', kind: 'mcp' }, { rel: '.vscode/mcp.json', kind: 'mcp' },
];
// what may lie in an "empty" folder
const EMPTY_OK = new Set(['.git', 'README.md', 'readme.md', '.gitignore', '.gitattributes', 'LICENSE', '.DS_Store', 'Thumbs.db']);
const SKIP = new Set(['.git', 'node_modules', '.cache', 'dist', 'build', 'out', '.venv', 'venv', '__pycache__', 'bin', 'obj', 'target', '.next', '.nuxt']);
const TRINITY_NAMES = ['trinity-workbench', 'trinity-app', 'trinity-brain', 'trinity-memory', 'trinity.config.json', 'trinity.js'];
// what the drop-in leaves next to the project (launchers, Trinity.exe, an unpacked zip), and names that only ever hold
// AI files — those count through aiFiles(), not as other content of the project
const NOT_CONTENT = /^(trinity-setup\.(cmd|sh)|trinity.*\.exe|trinity-dropin.*|claude\.md|agents\.md|gemini\.md|soul\.md|\.cursorrules|\.windsurfrules|\.claude|\.cursor|\.agents|\.mcp\.json)$/i;

const readJson = f => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return undefined; } };
const exists = f => { try { fs.accessSync(f); return true; } catch { return false; } };
const isDir = p => { try { return fs.statSync(p).isDirectory(); } catch { return false; } };
const entries = d => { try { return fs.readdirSync(d); } catch { return []; } };
const slash = s => s.split(path.sep).join('/');
const real = p => { try { return fs.realpathSync(p); } catch { return path.resolve(p); } };

function git(args, cwd) {
  try { return execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: 4000 }).trim(); } catch { return ''; }
}

/** The project folder: the saved answer, else the folder above Trinity's own, else (old spread install) Trinity's folder. */
function projectDir(root) {
  const raw = readJson(path.join(root, 'trinity.config.json'));
  if (raw && typeof raw.hostDir === 'string' && raw.hostDir.trim()) return { dir: path.resolve(root, raw.hostDir.trim()), set: true };
  const own = entries(root).filter(n => !TRINITY_NAMES.includes(n) && !n.startsWith('.') && !['node_modules', 'notizen'].includes(n));
  const spread = own.some(n => CODE_MARKS.includes(n)) || exists(path.join(root, '.git'));
  return { dir: spread ? path.resolve(root) : path.resolve(root, '..'), set: false };
}

/** Counts files below dir (without Trinity's folder and build output), up to `cap`; also whether code is among them. */
function scan(dir, trinityDir, cap = 5000) {
  let files = 0, code = false;
  // paths below the real start folder are real themselves, so only a link needs realpath (it was one per entry: ~1 s)
  const same = process.platform === 'win32' ? (a, b) => a.toLowerCase() === b.toLowerCase() : (a, b) => a === b;
  const walk = (d, depth) => {
    if (files >= cap || depth > 6) return;
    let list = [];
    try { list = fs.readdirSync(d, { withFileTypes: true }); } catch { return; }
    for (const e of list) {
      if (files >= cap) return;
      const n = e.name, f = path.join(d, n);
      if (SKIP.has(n) || TRINITY_NAMES.includes(n)) continue;
      const link = e.isSymbolicLink();
      if (same(link ? real(f) : f, trinityDir)) continue;
      if (link ? isDir(f) : e.isDirectory()) walk(f, depth + 1);
      else { files++; if (!code && CODE_EXT.test(n)) code = true; }
    }
  };
  walk(real(dir), 0);
  return { files, capped: files >= cap, code };
}

/**
 * What Trinity itself put into the start folder, so it does not count as the project's own AI files: the pointers
 * and files lib/pointers.js records in <root>/.zeiger.json (a block it created counts, one it added to a file of the
 * project does not), and hook and MCP files whose every entry calls trinity.js.
 */
function ownFiles(host, root) {
  const z = (root && readJson(path.join(root, '.zeiger.json'))) || {};
  const files = Object.keys(z.files || {}).map(f => f.replace(/\\/g, '/'));
  const created = Object.entries(z.blocks || {}).filter(([, how]) => how === 'created').map(([f]) => f.replace(/\\/g, '/'));
  const onlyTrinity = rel => {
    const j = readJson(path.join(host, rel));
    if (!j || typeof j !== 'object') return false;
    const parts = [...Object.values(j.hooks || {}).flat(), ...Object.values(j.mcpServers || {}), ...Object.values(j.servers || {})];
    const keysOk = Object.keys(j).every(k => ['hooks', 'mcpServers', 'servers', '$schema'].includes(k));
    return keysOk && parts.length > 0 && parts.every(p => /trinity\.js/.test(JSON.stringify(p)));
  };
  return {
    // a file is Trinity's when it was created as a pointer, or is a hook/MCP file with only Trinity's entries
    file: rel => created.includes(rel) || (/(^|\/)(settings\.json|\.mcp\.json|mcp\.json)$/.test(rel) && onlyTrinity(rel)),
    // an entry of a folder is Trinity's when every recorded file below it is a pointer
    entry: (dirRel, name) => files.some(f => f === `${dirRel}/${name}` || f.startsWith(`${dirRel}/${name}/`)),
  };
}

/** AI files in the project folder, with what they hold (a count for folders); Trinity's own pointers left out. */
function aiFiles(host, root) {
  const own = ownFiles(host, root);
  const out = [];
  for (const a of AI_FILES) {
    const f = path.join(host, a.rel);
    if (a.dir ? !isDir(f) : !exists(f) || isDir(f)) continue;
    if (!a.dir && own.file(a.rel)) continue;
    const count = a.dir ? entries(f).filter(n => !n.startsWith('.') && !own.entry(a.rel, n)).length : 0;
    if (a.dir && !count) continue;
    out.push({ rel: a.rel, kind: a.kind, dir: !!a.dir, count });
  }
  return out;
}

// ── who you are, and the team list (trinity-memory/team/<name>.md, frontmatter "emailHash:") ──
// The list is committed, so it keeps only a hash of the git address, never the address itself.
// Older entries with a readable "email:" still match.

function teamDir(root) { return path.join(paths(root).memoryDir, 'team'); }

function emailHash(email) {
  email = String(email || '').trim().toLowerCase();
  return email ? 'sha256:' + crypto.createHash('sha256').update(email).digest('hex') : '';
}

function readTeam(root) {
  const dir = teamDir(root);
  if (!isDir(dir)) return null;
  return entries(dir).filter(n => n.endsWith('.md') && n !== 'REGISTRY.md').map(n => {
    const text = fs.readFileSync(path.join(dir, n), 'utf8');
    const fm = /^---\r?\n([\s\S]*?)\r?\n---/.exec(text);
    const field = k => { const m = fm && new RegExp('^' + k + ':\\s*(.*)$', 'mi').exec(fm[1]); return m ? m[1].trim().replace(/^["']|["']$/g, '') : ''; };
    return { file: slash(path.relative(root, path.join(dir, n))), name: field('name') || n.replace(/\.md$/, ''), emailHash: field('emailHash').toLowerCase() || emailHash(field('email')) };
  });
}

function whoAmI(host) {
  const email = git(['config', 'user.email'], host).toLowerCase();
  // a pipeline or bot identity is no person (as engine/ui.js displayName)
  const gitName = git(['config', 'user.name'], host);
  const name = (gitName && !/\b(bot|pipeline|build|ci|service)\b/i.test(gitName) ? gitName : '') || (() => { try { return os.userInfo().username; } catch { return ''; } })();
  return { email, name };
}

// ── KI-Assistenten on this machine (a command on PATH, or the editor extension) ──

const ASSISTANT_BINS = [
  { id: 'claude', bin: 'claude' }, { id: 'copilot', bin: 'copilot' }, { id: 'codex', bin: 'codex' },
  { id: 'gemini', bin: 'gemini' }, { id: 'ollama', bin: 'ollama' }, { id: 'openclaw', bin: 'openclaw' },
];
let assistantCache = null;
function onPath(bin) {
  try { execFileSync(process.platform === 'win32' ? 'where' : 'which', [bin], { stdio: 'ignore', timeout: 3000 }); return true; } catch { return false; }
}
function vsExtension(prefix) {
  const dir = path.join(os.homedir(), '.vscode', 'extensions');
  return entries(dir).some(n => n.toLowerCase().startsWith(prefix));
}
function assistants({ fresh = false } = {}) {
  if (assistantCache && !fresh) return assistantCache;
  assistantCache = ASSISTANT_BINS.map(a => {
    const cli = onPath(a.bin);
    const ext = a.id === 'copilot' && !cli && vsExtension('github.copilot');
    return { id: a.id, found: cli || ext, how: cli ? 'cli' : ext ? 'vscode' : '' };
  });
  return assistantCache;
}

// ── the layout checks ──

/** A Trinity in a folder above the project? (started in a sub folder of a project that has one) */
function trinityAbove(host, root) {
  let d = path.dirname(host);
  for (let i = 0; i < 6 && d !== path.dirname(d); i++, d = path.dirname(d)) {
    for (const f of [path.join(d, 'trinity.config.json'), path.join(d, 'trinity-workbench', 'trinity.config.json')]) {
      if (exists(f) && real(path.dirname(f)) !== real(root)) return slash(path.relative(host, path.dirname(f))) || '.';
    }
  }
  return '';
}

/** Old Trinity layouts: the program still lives inside the brain. */
function oldLayout(root, host) {
  const { brainDir, appDir } = readTrinityConfig(root);
  if (!exists(path.join(root, appDir, 'engine')) && exists(path.join(root, brainDir, 'engine'))) return 'brain-engine';
  return '';
}

function configState(root) {
  const layout = path.join(root, 'trinity.config.json');
  const layoutOk = !exists(layout) || readJson(layout) !== undefined;
  const p = paths(root);
  const project = readJson(p.projectConfigFile);
  return { layout: exists(layout) ? (layoutOk ? 'ok' : 'broken') : 'none', project: project === undefined ? (exists(p.projectConfigFile) ? 'broken' : 'none') : 'ok', projectConfig: project || null };
}

/** Set up by v3 (config.setup.done) or by an older setup whose steps are all proven. */
function isSetUp(root, cfg) {
  if (cfg && cfg.setup && cfg.setup.done) return true;
  // an older setup: a project name and the task folder are there (the catalogue steps were optional in practice)
  if (cfg && cfg.projectName && isDir(paths(root).tasksDir)) return true;
  try { return ledger.setupProgress(root, ledger.ledgerSelectedAreas(root)).complete; } catch { return false; }
}

/**
 * detect(root, { assistants?, who? }) → { state, project, status, host, checks, facts }
 * assistants / who can be passed in (tests, or a cached answer).
 */
function detect(root, opts = {}) {
  root = path.resolve(root);
  const p = paths(root);
  const pd = projectDir(root);
  const host = pd.dir;
  const conf = configState(root);
  const cfg = conf.projectConfig;
  const brainThere = isDir(p.brainDir) && entries(p.brainDir).length > 0;
  const memoryThere = isDir(p.memoryDir) && entries(p.memoryDir).length > 0;
  const started = Object.keys(ledger.loadLedger(root).steps || {}).length > 0;
  const setUp = conf.project === 'ok' && isSetUp(root, cfg);
  const who = opts.who || whoAmI(host);
  const team = readTeam(root);
  const inTeam = !!(team && who.email && team.some(m => m.emailHash === emailHash(who.email)));
  const above = trinityAbove(host, root);
  const old = oldLayout(root, host);
  const top = git(['rev-parse', '--show-toplevel'], host);
  const gitHere = exists(path.join(host, '.git'));
  // the repository starts above the project folder: which folder is the project?
  const gitAbove = !!top && real(top) !== real(host);
  const ai = aiFiles(host, root);
  const sc = scan(host, real(root));
  const marks = entries(host).filter(n => CODE_MARKS.includes(n));
  const others = entries(host).filter(n => !EMPTY_OK.has(n) && !TRINITY_NAMES.includes(n) && !NOT_CONTENT.test(n) && real(path.join(host, n)) !== real(root));
  const asst = opts.assistants || assistants();

  let state;
  if (above && !setUp) state = 'oben';
  else if (old) state = 'alt';
  // a fresh Trinity brings its brain along: only an unreadable configuration, or project work without one, is kaputt
  else if ((conf.layout === 'broken' || conf.project === 'broken' || (!cfg && !started && setUpFiles(p))) && !setUp) state = 'kaputt';
  else if (setUp) state = !team || inTeam ? 'drin' : 'neu';
  else if (started) state = 'halb';
  else if (gitAbove && !pd.set) state = 'unklar';
  else if (marks.length || sc.code) state = 'bestehend';
  else if (ai.length) state = 'nurki';
  else if (others.length) state = 'bestehend';
  else state = 'leer';

  const project = ['alt', 'kaputt', 'halb', 'drin', 'neu'].includes(state);
  const status = state === 'drin' || state === 'neu' ? 'yes' : project || state === 'oben' ? 'warn' : 'no';

  // the check list, as the setup shows it
  const row = (id, state, info = {}) => ({ id, state, ...info });
  const checks = [
    { group: 'trinity', rows: [
      row('config', conf.project === 'ok' ? 'ok' : conf.project === 'broken' || conf.layout === 'broken' ? 'warn' : 'no'),
      row('brain', brainThere ? 'ok' : 'no'),
      row('memory', memoryThere ? 'ok' : 'no'),
      row('setup', setUp ? 'ok' : started ? 'warn' : 'no'),
      ...(old ? [row('layout', 'warn', { info: old })] : []),
      ...(above ? [row('above', 'warn', { info: above })] : []),
    ] },
    ...(project ? [{ group: 'user', rows: [
      row('gitUser', who.email ? 'ok' : 'warn', { info: who.email }),
      row('team', !team ? 'no' : inTeam ? 'ok' : 'warn', { info: team ? String(team.length) : '' }),
    ] }] : []),
    { group: 'assistants', rows: asst.map(a => row('asst.' + a.id, a.found ? 'ok' : 'no', { info: a.how })) },
    { group: 'project', rows: [
      row('git', gitHere ? 'ok' : top ? 'warn' : 'no', { info: top && !gitHere ? slash(path.relative(host, top)) : '' }),
      row('code', marks.length || sc.code ? 'ok' : 'no', { info: String(sc.files) + (sc.capped ? '+' : ''), marks }),
    ] },
    { group: 'aiFiles', rows: ai.length ? ai.map(a => row('ai', 'ok', { info: a.rel, count: a.count, kind: a.kind })) : [row('ai', 'no', { info: '' })] },
  ];

  return {
    state, project, status,
    host: slash(path.relative(root, host)) || '.',
    hostName: path.basename(host),
    checks,
    facts: {
      email: who.email, name: who.name, inTeam, teamSize: team ? team.length : 0, hasTeam: !!team,
      files: sc.files, code: !!(marks.length || sc.code), git: gitHere, gitTop: top ? slash(path.relative(host, top)) || '.' : '',
      aiFiles: ai, assistants: asst, above, old, started, setUp,
    },
  };
}

// a memory or brain that holds more than an empty skeleton
function setUpFiles(p) { return isDir(p.tasksDir) || exists(path.join(p.projectDir, 'PROJECT.md')); }

// ── what the setup writes about you ──

const slug = s => String(s || '').toLowerCase().replace(/ä/g, 'ae').replace(/ö/g, 'oe').replace(/ü/g, 'ue').replace(/ß/g, 'ss').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'ich';

/** Write (or update) your entry in the team list. Returns the file relative to root. */
function joinTeam(root, { name, email, role = '', areas = [] } = {}) {
  const dir = teamDir(root);
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
  email = String(email || '').trim().toLowerCase();
  const hash = emailHash(email);
  const team = readTeam(root) || [];
  const mine = team.find(m => hash && m.emailHash === hash);
  const file = mine ? path.join(root, mine.file) : path.join(dir, slug(name || email.split('@')[0]) + '.md');
  const q = s => JSON.stringify(String(s || ''));
  const body = `---\nname: ${q(name)}\nemailHash: ${q(hash)}\nrole: ${q(role)}\nareas: [${areas.map(q).join(', ')}]\njoined: ${new Date().toISOString().slice(0, 10)}\n---\n\n`;
  fs.writeFileSync(file, body, 'utf-8');
  return slash(path.relative(root, file));
}

/** Mark the setup as done (config.json → setup: { done, version, at }); merge-safe. */
function markDone(root, extra = {}) {
  const p = paths(root);
  const cfg = readJson(p.projectConfigFile) || {};
  cfg.setup = { ...(cfg.setup || {}), done: true, version: 3, at: new Date().toISOString(), ...extra };
  fs.mkdirSync(path.dirname(p.projectConfigFile), { recursive: true });
  fs.writeFileSync(p.projectConfigFile, JSON.stringify(cfg, null, 2) + '\n', 'utf8');
  return cfg.setup;
}

/** Kaputt → write the configuration again from what is there (unreadable files are kept as *.broken). */
function repair(root) {
  const p = paths(root), done = [];
  const layout = path.join(root, 'trinity.config.json');
  if (exists(layout) && readJson(layout) === undefined) {
    fs.renameSync(layout, layout + '.broken');
    done.push('trinity.config.json');
  }
  if (!exists(layout)) {
    const cfg = { appDir: 'trinity-app', brainDir: 'trinity-brain', memoryDir: 'trinity-memory', hostDir: path.basename(root) === 'trinity-workbench' ? '..' : '.' };
    fs.writeFileSync(layout, JSON.stringify(cfg, null, 2) + '\n', 'utf8');
    if (!done.includes('trinity.config.json')) done.push('trinity.config.json');
  }
  const pc = paths(root).projectConfigFile;
  if (exists(pc) && readJson(pc) === undefined) fs.renameSync(pc, pc + '.broken');
  if (!exists(pc)) {
    fs.mkdirSync(path.dirname(pc), { recursive: true });
    fs.writeFileSync(pc, JSON.stringify({ projectName: path.basename(projectDir(root).dir) }, null, 2) + '\n', 'utf8');
    done.push(slash(path.relative(root, pc)));
  }
  return { ok: true, written: done, kept: p.brainDir ? [slash(path.relative(root, p.brainDir)), slash(path.relative(root, p.memoryDir))] : [] };
}

module.exports = { detect, isSetUp, projectDir, aiFiles, readTeam, joinTeam, whoAmI, emailHash, assistants, markDone, repair, AI_FILES, CODE_MARKS };
