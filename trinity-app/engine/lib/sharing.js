'use strict';

/**
 * sharing.js — deciding what travels through git to the team and what stays
 * on this computer (Einstellungen › Teilen in the workbench).
 *
 * Three tiers:
 *   team      Project memory. Committed by default; any item can be switched
 *             to "nur lokal", which lists its paths in a .gitignore block that
 *             only Trinity manages. Lines outside that block — including the
 *             installer's own block — are left exactly as they are.
 *   personal  Per-person preferences (how to treat new areas and skill updates,
 *             areas to skip, platform/community sign-in …), stored in
 *             <memory>/project/personal.json, which is always ignored.
 *   never     Fixed exclusions: secrets, machine-specific run state, generated
 *             skill files.
 *
 * The Verlauf (activity history) is derived from git log — no extra store.
 */

const fs = require('node:fs');
const { tmpdir, homedir } = require('node:os');
const path = require('node:path');
const cp = require('node:child_process');
const pathsLib = require('./paths');

const paths = (dir) => pathsLib.paths(dir);
const execFileSync = (...args) => cp.execFileSync(...args);

// The marker texts are a file format: existing .gitignore files and the UI rely on them verbatim.
const MARK = '# ---';
const BEGIN = `${MARK} Trinity: nur lokal (Einstellungen › Teilen) ${MARK.slice(2)}`;
const END = `${MARK} /Trinity: nur lokal ${MARK.slice(2)}`;
const BLOCK_NOTE = '# Wird von der Workbench geschrieben. Ändern unter Einstellungen › Teilen.';

/*
 * Defaults for personal.json (key order = order in the written file):
 *   newAreas / updates   'auto' | 'ask' | 'never'
 *   feed                 show the team feed
 *   skipAreas            areas this person does not want installed
 *   lastSeen             last time the feed was read
 *   chat                 language the AI uses with this person (lib/languages.js)
 *   platform*            internal platform address, device key and identity
 *                        (lib/platform.js; the key goes nowhere but that server)
 *   teamPool             { pool, until } — team AI pool used here until a time (A5)
 *   presence             appear in the team list (A6; off until switched on)
 *   presenceStatus       'here' | 'busy' | 'dnd' (1.14)
 *   knowledgeAuto        on by default
 *   community*           trinity-community address, device key, the address that key belongs to
 *                        (communityKeyUrl, see lib/community.js personal), signed-in person (S4)
 *   gitAddresses         own git e-mail addresses (Personen › Profil › Meine Git-Adressen, J);
 *                        only hashes are sent to the platform
 *   platformUrlSet       true once this project picked (or dropped) its server itself; before that it
 *                        follows the single server this computer is signed in to (see sign-ins below)
 */
const PERSONAL_DEFAULTS = {
  newAreas: 'ask',
  updates: 'auto',
  feed: true,
  skipAreas: [],
  lastSeen: null,
  chat: '',
  platformUrl: '',
  platformKey: '',
  platformPerson: null,
  teamPool: null,
  presence: false,
  presenceStatus: 'here',
  knowledgeAuto: true,
  communityUrl: '',
  communityKey: '',
  communityKeyUrl: '',
  communityPerson: null,
  gitAddresses: [],
  platformUrlSet: false,
};

const ALLOWED = { newAreas: ['auto', 'ask', 'never'], updates: ['auto', 'ask', 'never'] };

const toPosix = (p) => p.split(path.sep).join('/');
const lastLine = (err) => String(err.stderr || err.message).trim().split('\n').pop();

function memoryPrefix(workspace) {
  return toPosix(paths(workspace).config.memoryDir).replace(/\/+$/, '');
}

/** Switchable team items and their repo-relative paths (posix, as .gitignore expects). */
function sharedTeamItems(workspace) {
  const mem = memoryPrefix(workspace);
  const project = `${mem}/project`;
  const modulesRel = toPosix(path.relative(workspace, require('./modules').dir(workspace)));
  return [
    { id: 'tasks', paths: [`${project}/tasks/`] },
    { id: 'knowledge', paths: [`${modulesRel}/`, `${project}/product.md`, `${project}/architecture.md`, `${project}/system-design.md`] },
    { id: 'areas', paths: [`${project}/workbench.json`] },
    { id: 'config', paths: [`${project}/config.json`] },
  ];
}

/** Items that are never shared — listed for transparency only, not switchable. */
function alwaysPrivateItems(workspace) {
  const project = `${memoryPrefix(workspace)}/project`;
  return [
    { id: 'env', paths: ['.env'] }, // secrets
    { id: 'setupState', paths: [`${project}/setup-state.json`] },
    { id: 'skills', paths: ['.claude/skills/'] }, // generated
    { id: 'personal', paths: [`${project}/personal.json`] },
    { id: 'look', paths: [] }, // appearance: per machine, no file to list
  ];
}

function personalSettingsPath(workspace) {
  return `${memoryPrefix(workspace)}/project/personal.json`;
}

const gitignorePath = (workspace) => path.join(workspace, '.gitignore');

function loadGitignoreText(workspace) {
  try { return fs.readFileSync(gitignorePath(workspace), 'utf8'); } catch { return ''; }
}

function runGitIn(workspace, args) {
  const out = execFileSync('git', args, { cwd: workspace, stdio: ['ignore', 'pipe', 'pipe'] });
  return out.toString();
}

function isGitWorkspace(workspace) {
  let answer = '';
  try { answer = runGitIn(workspace, ['rev-parse', '--is-inside-work-tree']); } catch { return false; }
  return answer.trim() === 'true';
}

/* ─── the managed .gitignore block ──────────────────────────────────────── */

/** Locate our block: { start, end } (end = index after END, or text length if unterminated), or null. */
function findBlock(text) {
  const start = text.indexOf(BEGIN);
  if (start === -1) return null;
  const endMarker = text.indexOf(END, start);
  return { start, end: endMarker === -1 ? -1 : endMarker + END.length, innerEnd: endMarker === -1 ? text.length : endMarker };
}

/** The pattern lines inside our block (markers and comments dropped); [] without a block. */
function parseIgnoreBlock(content) {
  const where = findBlock(content);
  if (!where) return [];
  return content
    .slice(where.start + BEGIN.length, where.innerEnd)
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line !== '' && line[0] !== '#');
}

/**
 * Compose the block: personal.json always, the paths of items switched to
 * local, and a `!path` re-include for every shared path some other rule
 * would ignore. Because the block is placed last, those re-includes override
 * the project's own patterns.
 */
function createIgnoreBlock(workspace, localIds, exceptions = []) {
  const out = [BEGIN, BLOCK_NOTE, personalSettingsPath(workspace)];
  for (const item of sharedTeamItems(workspace)) {
    if (localIds.includes(item.id)) out.push(...item.paths);
  }
  for (const ex of exceptions) {
    out.push(`# geteilt, obwohl ${ex.source}:${ex.line} "${ex.pattern}" es ausschließt`);
    out.push(`!${ex.path}`);
  }
  out.push(END);
  return out.join('\n');
}

/** The .gitignore content minus our block, i.e. only what the project itself declares. */
function withoutBlock(text) {
  const where = findBlock(text);
  if (!where) return text;
  const before = text.slice(0, where.start);
  if (where.end === -1) return before;
  return before + text.slice(where.end).replace(/^\r?\n/, '');
}

/**
 * Put `block` at the very end of `text`, replacing any earlier copy. In a
 * .gitignore the last matching pattern wins, so only the final position lets
 * our re-includes beat the project's rules; lines that sat below an old block
 * end up above the new one. The file's line-ending style is preserved.
 */
function replaceIgnoreBlock(content, block) {
  const nl = content.includes('\r\n') ? '\r\n' : '\n';
  const kept = withoutBlock(content).trimEnd();
  const lead = kept === '' ? '' : kept + nl + nl;
  return lead + block.split('\n').join(nl) + nl;
}

/* ─── asking git what it ignores ─────────────────────────────────────────── */

/**
 * Run `git check-ignore -v` for a list of paths in `cwd`. Git accounts for
 * every source (this file, nested and parent .gitignore files,
 * .git/info/exclude, the global excludes file).
 * Result: { path: { source, line, pattern } | null }; negated matches count as not ignored.
 */
function gitCheckIgnored(folder, list) {
  let report;
  try {
    report = execFileSync('git', ['check-ignore', '-v', '-n', '--no-index', '--stdin'], {
      cwd: folder, input: `${list.join('\n')}\n`, stdio: ['pipe', 'pipe', 'pipe'],
    }).toString();
  } catch (err) {
    // Exit status 1 just means "nothing ignored"; stdout is still complete.
    report = String(err.stdout || '');
  }
  const verdict = {};
  for (const p of list) verdict[p] = null;
  for (const row of report.split(/\r?\n/)) {
    const tab = row.lastIndexOf('\t'); // the path follows the last tab
    if (tab === -1) continue;
    const target = row.slice(tab + 1);
    const where = /^(.*):(\d+):(.*)$/.exec(row.slice(0, tab));
    if (!where || !(target in verdict) || where[3].startsWith('!')) continue;
    verdict[target] = { source: where[1].replace(/\\/g, '/'), line: Number(where[2]), pattern: where[3] };
  }
  return verdict;
}

/** Every directory (relative to the repo top) whose .gitignore could affect `list`. */
function relevantDirs(prefix, list) {
  const dirs = new Set();
  const prefixParts = prefix.split('/').filter(Boolean);
  for (let depth = 0; depth < prefixParts.length; depth++) dirs.add(prefixParts.slice(0, depth).join('/'));
  for (const p of list) {
    const segments = p.replace(/\/$/, '').split('/');
    for (let depth = 1; depth < segments.length; depth++) dirs.add(path.posix.join(prefix, segments.slice(0, depth).join('/')));
  }
  return dirs;
}

/**
 * Answer checkIgnore() for a hypothetical .gitignore without touching the
 * project: a throwaway repository is set up with the same folder layout, the
 * relevant ignore files (and info/exclude) are copied in, the candidate text
 * becomes the .gitignore at Trinity's position, and git itself is asked.
 */
function simulateGitignore(workspace, gitignoreText, list) {
  const top = runGitIn(workspace, ['rev-parse', '--show-toplevel']).trim();
  const prefix = runGitIn(workspace, ['rev-parse', '--show-prefix']).trim(); // '' or e.g. 'e2e-tests/'
  const excludeFile = path.resolve(workspace, runGitIn(workspace, ['rev-parse', '--git-path', 'info/exclude']).trim());
  const sandbox = fs.mkdtempSync(path.join(tmpdir(), 'trinity-ignore-'));
  try {
    execFileSync('git', ['init', '-q'], { cwd: sandbox, stdio: 'ignore' });
    try { fs.copyFileSync(excludeFile, path.join(sandbox, '.git', 'info', 'exclude')); } catch { /* no exclude file */ }
    for (const dir of relevantDirs(prefix, list)) {
      const original = path.join(top, dir, '.gitignore');
      if (!fs.existsSync(original)) continue;
      fs.mkdirSync(path.join(sandbox, dir), { recursive: true });
      fs.copyFileSync(original, path.join(sandbox, dir, '.gitignore'));
    }
    const here = path.join(sandbox, prefix);
    fs.mkdirSync(here, { recursive: true });
    // Normalise to LF: with mixed endings git would treat a stray "\r" as a pattern.
    fs.writeFileSync(path.join(here, '.gitignore'), gitignoreText.replace(/\r\n/g, '\n'));
    return gitCheckIgnored(here, list);
  } finally {
    fs.rmSync(sandbox, { recursive: true, force: true });
  }
}

/* ─── sign-ins at a platform, shared by every project on this computer ──────────
 *
 * Since 2026-11-24 a platform sign-in (trinity-internal) belongs to the person at this computer rather
 * than to a single project: one key per person, computer and server, stored in
 * <TRINITY_HOME>/anmeldungen.json (default ~/.trinity) and used by every project here. One sign-in
 * covers all projects; the server decides from the person what may be seen and done, whichever project
 * asks. A project itself only records who is signed in (platformPerson, no secret); a project that has
 * nobody yet uses whoever signed in last. Several people on one computer keep separate keys.
 * Folders without trinity.config.json are not project workbenches (the trinity-internal browser bridge
 * keeps one such folder per person on its server) and keep their key in personal.json as before.
 * A key an older workbench left in a project's personal.json still works and is copied over once, so
 * the other projects see it as well.
 *
 *   anmeldungen.json  { servers: { <url>: { last: <person id>, people: { <person id>: { key, person, at } } } } }
 */
const SIGNIN_KEYS = ['platformKey', 'platformPerson'];
const homeDir = () => process.env.TRINITY_HOME || path.join(homedir(), '.trinity');
const signinStore = () => path.join(homeDir(), 'anmeldungen.json');
const cleanUrl = (u) => String(u || '').trim().replace(/\/+$/, '');
const hasProjectConfig = (workspace) => fs.existsSync(path.join(workspace, 'trinity.config.json'));
const personId = (person) => (person && typeof person.id === 'string' && person.id ? person.id : '_');
const isPlainObject = (v) => Boolean(v) && typeof v === 'object' && !Array.isArray(v);

function loadSignins() {
  let data = null;
  try { data = JSON.parse(fs.readFileSync(signinStore(), 'utf8')); } catch { /* nothing stored yet */ }
  if (!data || !isPlainObject(data.servers)) return { servers: {} };
  // a server entry without a usable people map is dropped
  for (const url of Object.keys(data.servers)) {
    const entry = data.servers[url];
    if (!entry || !entry.people || typeof entry.people !== 'object') delete data.servers[url];
  }
  return data;
}

function saveSignins(data) {
  fs.mkdirSync(homeDir(), { recursive: true });
  const target = signinStore();
  const temp = target + '.' + process.pid + '.tmp';
  fs.writeFileSync(temp, `${JSON.stringify(data, null, 2)}\n`, { encoding: 'utf8', mode: 0o600 });
  fs.renameSync(temp, target);   // atomic swap, never a half-written file
}

/** Every sign-in on this computer as [{ url, person, at }] — keys are never handed out. */
function signins() {
  const list = [];
  for (const [url, server] of Object.entries(loadSignins().servers)) {
    for (const entry of Object.values(server.people)) {
      if (entry && entry.key) list.push({ url, person: entry.person || null, at: entry.at || null });
    }
  }
  return list;
}

/** The sign-in a project uses at `url`: its known person's, or — knowing nobody — the most recent one there. */
function signinAt(url, person) {
  const server = loadSignins().servers[url];
  if (!server) return null;
  const entry = server.people[person ? personId(person) : server.last];
  return entry && entry.key ? entry : null;
}

/** Store (key set) or forget (key empty) the sign-in of `person` at `url`. */
function rememberSignin(url, key, person) {
  const data = loadSignins();
  const server = data.servers[url] || { last: '', people: {} };
  const id = personId(person);
  if (key) {
    server.people[id] = { key, person: person || null, at: new Date().toISOString() };
    server.last = id;
  } else {
    delete server.people[id];
    if (server.last === id) {
      // the most recent remaining sign-in takes over
      const byNewest = Object.keys(server.people).sort((a, b) => String(server.people[b].at).localeCompare(String(server.people[a].at)));
      server.last = byNewest[0] || '';
    }
  }
  if (Object.keys(server.people).length > 0) data.servers[url] = server;
  else delete data.servers[url];
  saveSignins(data);
}

/** readPersonal for a project: server, key and person come from the computer-wide sign-ins. */
function withSignin(merged) {
  const servers = loadSignins().servers;
  // no server chosen by the project yet: exactly one signed-in server on this computer is taken
  if (!cleanUrl(merged.platformUrl) && merged.platformUrlSet !== true) {
    const known = Object.keys(servers);
    if (known.length === 1) merged.platformUrl = known[0];
  }
  const url = cleanUrl(merged.platformUrl);
  // a key left in the project by an older workbench moves into the shared store once
  if (url && merged.platformKey && !signinAt(url, merged.platformPerson)) {
    try { rememberSignin(url, merged.platformKey, merged.platformPerson); } catch { /* then it stays in the project */ }
  }
  const own = url ? signinAt(url, merged.platformPerson) : null;
  merged.platformKey = own ? own.key : '';
  if (own) merged.platformPerson = own.person || null;
  else if (merged.platformPerson && url) merged.platformPerson = null;
}

/* ─── personal settings ─────────────────────────────────────────────────── */

function loadPersonalSettings(workspace) {
  let stored = {};
  try { stored = JSON.parse(fs.readFileSync(path.join(workspace, personalSettingsPath(workspace)), 'utf8')); } catch { /* use defaults */ }
  const merged = Object.assign({}, PERSONAL_DEFAULTS, stored);
  for (const key of Object.keys(ALLOWED)) {
    if (!ALLOWED[key].includes(merged[key])) merged[key] = PERSONAL_DEFAULTS[key];
  }
  if (hasProjectConfig(workspace)) withSignin(merged);
  merged.feed = merged.feed !== false;
  merged.skipAreas = Array.isArray(merged.skipAreas) ? merged.skipAreas.filter((a) => typeof a === 'string') : [];
  return merged;
}

/** Guarantee personal.json is ignored before it is first written. */
function ensureIgnoreBlock(workspace) {
  const current = loadGitignoreText(workspace);
  if (current.indexOf(BEGIN) !== -1) return;
  // If git already ignores it (e.g. via the install block), .gitignore stays untouched.
  try {
    execFileSync('git', ['check-ignore', '-q', personalSettingsPath(workspace)], { cwd: workspace, stdio: 'ignore' });
    return;
  } catch { /* not ignored, or not a repository */ }
  fs.writeFileSync(gitignorePath(workspace), replaceIgnoreBlock(current, createIgnoreBlock(workspace, [])), 'utf8');
}

/** Update known personal keys from `patch` (unknown keys are dropped) and return the result. */
function storePersonalSettings(workspace, patch) {
  ensureIgnoreBlock(workspace);
  const changes = patch || {};
  const next = loadPersonalSettings(workspace);
  for (const key of Object.keys(PERSONAL_DEFAULTS)) {
    if (key in changes) next[key] = changes[key];
  }
  const urlGiven = 'platformUrl' in changes;
  if (urlGiven) next.platformUrlSet = true;
  if (hasProjectConfig(workspace)) {
    // the key goes to this computer's sign-ins; switching servers only forgets it for this project (connect)
    const url = cleanUrl(next.platformUrl);
    const touchesSignin = SIGNIN_KEYS.some((k) => k in changes);
    if (url && touchesSignin && !(urlGiven && changes.platformKey === '')) {
      // signing out ends the key of the person this project knows — for all of that person's projects here
      const previous = loadPersonalSettings(workspace).platformPerson;
      rememberSignin(url, next.platformKey, next.platformKey ? next.platformPerson : previous);
      // after signing out the project still knows whose it was, so it will not pick up someone else's sign-in
      if (!next.platformKey && !urlGiven && previous) next.platformPerson = { id: personId(previous), name: previous.name || '' };
    }
    // the project file records who is signed in (not secret), never the key itself
    next.platformKey = '';
    if (!next.platformUrl) next.platformPerson = null;
  }
  const target = path.join(workspace, personalSettingsPath(workspace));
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, `${JSON.stringify(next, null, 2)}\n`, 'utf8');
  return loadPersonalSettings(workspace);
}

/* ─── state, plan, apply ─────────────────────────────────────────────────── */

/** For a repo: what git ignores now, what the project alone ignores, and which of those a re-include fixes. */
function ignoreAnalysis(workspace, text, allPaths) {
  // A scratch copy instead of check-ignore in place: `check-ignore -v` stumbles
  // over blank CRLF lines (git status does not), the copy is pure LF.
  const current = simulateGitignore(workspace, text, allPaths);
  const projectOnly = withoutBlock(text);
  const foreign = simulateGitignore(workspace, projectOnly, allPaths);
  const blocked = allPaths.filter((p) => foreign[p]);
  const fixable = {};
  if (blocked.length > 0) {
    const reincludes = blocked.map((p) => `!${p}`).join('\n');
    const trial = simulateGitignore(workspace, `${projectOnly.trimEnd()}\n${reincludes}\n`, blocked);
    for (const p of blocked) fixable[p] = !trial[p];
  }
  return { current, foreign, fixable };
}

/**
 * Everything the settings page shows. For each team item:
 *   shared    git would take it (nothing ignores it, or our re-includes undo the project rules)
 *   local     switched to "nur lokal" here (listed in our block)
 *   foreign   project rules outside our block that ignore its paths:
 *             { path, source, line, pattern, fixable }; `fixable` is git's own
 *             verdict on whether a re-include would work (it cannot when a
 *             whole parent folder is excluded)
 *   excepted  all its foreign rules are already undone by our block
 *   canShare  every foreign rule is fixable
 */
function sharingStatus(workspace) {
  const text = loadGitignoreText(workspace);
  const items = sharedTeamItems(workspace);
  const repo = isGitWorkspace(workspace);
  const ours = parseIgnoreBlock(text);
  const localPatterns = new Set(ours.filter((line) => !line.startsWith('!')));

  let analysis = null;
  if (repo) analysis = ignoreAnalysis(workspace, text, items.flatMap((i) => i.paths));

  const team = items.map((item) => {
    const local = item.paths.some((p) => localPatterns.has(p));
    const rules = [];
    if (analysis) {
      for (const p of item.paths) {
        const hit = analysis.foreign[p];
        if (hit) rules.push(Object.assign({ path: p }, hit, { fixable: Boolean(analysis.fixable[p]) }));
      }
    }
    const excepted = rules.length > 0 && rules.every((r) => r.fixable && ours.includes(`!${r.path}`));
    const shared = analysis ? item.paths.every((p) => !analysis.current[p]) : !local;
    return Object.assign({}, item, { local, foreign: rules, excepted, canShare: rules.every((r) => r.fixable), shared });
  });

  const localIds = team.filter((i) => i.local).map((i) => i.id);
  const exceptions = team.filter((i) => i.excepted).flatMap((i) => i.foreign);
  return {
    team,
    never: alwaysPrivateItems(workspace),
    personal: loadPersonalSettings(workspace),
    block: createIgnoreBlock(workspace, localIds, exceptions),
    git: repo,
  };
}

/** Work out the git commands for a change, so the page can show them beforehand. */
function buildSharingPlan(workspace, shared) {
  const current = sharingStatus(workspace).team;
  const wanted = (item) => (typeof shared[item.id] === 'boolean' ? shared[item.id] : item.shared);

  const toLocal = current.filter((i) => i.shared && !wanted(i));
  const toShared = current.filter((i) => !i.shared && wanted(i));
  const blocked = toShared.filter((i) => !i.canShare);

  const cmds = toLocal.map((i) => ['rm', '-r', '--cached', '--ignore-unmatch', '-q', '--', ...i.paths]);
  const addable = [];
  for (const item of toShared) {
    for (const p of item.paths) if (fs.existsSync(path.join(workspace, p))) addable.push(p);
  }
  if (addable.length > 0) cmds.push(['add', '--', ...addable]);

  // Only paths we switch off ourselves go into the block; whatever the
  // project already ignores on its own remains the project's concern.
  const localIds = current.filter((i) => !wanted(i) && (i.local || i.shared)).map((i) => i.id);
  const exceptions = [];
  for (const item of current) {
    if (wanted(item)) exceptions.push(...item.foreign.filter((r) => r.fixable));
  }
  return {
    toLocal: toLocal.map((i) => i.id),
    toShared: toShared.map((i) => i.id),
    blocked,
    cmds,
    localIds,
    exceptions,
  };
}

/** Stage .gitignore, commit and push; fills in `result`. */
function commitAndPush(workspace, message, ran, result) {
  runGitIn(workspace, ['add', '--', '.gitignore']);
  ran.push(['git', 'add', '.gitignore'].join(' '));
  if (runGitIn(workspace, ['diff', '--cached', '--name-only']).trim() === '') {
    result.error = 'nothing';
    return;
  }
  runGitIn(workspace, ['commit', '-q', '-m', message]);
  ran.push(['git', 'commit', '-m', `"${message}"`].join(' '));
  result.committed = true;
  try {
    runGitIn(workspace, ['push', '-q']);
    ran.push(['git', 'push'].join(' '));
    result.pushed = true;
  } catch (err) {
    result.error = 'push';
    result.detail = lastLine(err);
  }
}

/**
 * Rewrite the "nur lokal" block and update the index to match (working files
 * stay on disk). With `commit`, only .gitignore and the affected paths are
 * committed, then pushed.
 */
function applySharingPlan(workspace, shared, { commit = false, message = '' } = {}) {
  const msg = message || 'trinity: ' + require('./i18n').commitMsg(workspace, 'sharing');
  const change = buildSharingPlan(workspace, shared || {});
  const ran = [];
  const result = { ok: true, ran, error: null, committed: false, pushed: false };
  const fail = (error, extra) => Object.assign({}, result, { ok: false, error }, extra || {});
  const repo = isGitWorkspace(workspace);

  if (commit && !repo) return fail('no-git');
  if (change.blocked.length > 0) {
    const rule = change.blocked[0].foreign.find((f) => !f.fixable);
    return fail('blocked', { detail: `${rule.source}:${rule.line} ${rule.pattern}` });
  }
  // Committing takes the whole index, so refuse while anything else is staged.
  if (commit && runGitIn(workspace, ['diff', '--cached', '--name-only']).trim() !== '') return fail('staged');

  const block = createIgnoreBlock(workspace, change.localIds, change.exceptions);
  fs.writeFileSync(gitignorePath(workspace), replaceIgnoreBlock(loadGitignoreText(workspace), block), 'utf8');
  if (repo === false) return result;

  try {
    for (const args of change.cmds) {
      runGitIn(workspace, args);
      ran.push(`git ${args.join(' ')}`);
    }
    if (commit) {
      commitAndPush(workspace, msg, ran, result);
      if (result.error === 'nothing') return Object.assign({}, result);
    }
  } catch (err) {
    result.ok = false;
    result.error = 'git';
    result.detail = lastLine(err);
  }
  return result;
}

/* ─── Verlauf (history) ─────────────────────────────────────────────────── */

/** Map a slugged verb back to a flow step's display name ("in-arbeit" → "In Arbeit"); else the verb. */
function stepDisplayName(workspace, verb) {
  try {
    const flowApi = require('./flows');
    for (const flow of flowApi.loadWorkflowConfig(workspace).flows) {
      const hit = flow.steps.find((s) => flowApi.toTaskSlug(s.name) === verb);
      if (hit) return hit.name;
    }
  } catch { /* no workflow */ }
  return verb;
}

function firstHeading(file) {
  try {
    const m = /^# (.+)$/m.exec(fs.readFileSync(file, 'utf8'));
    return m ? m[1].trim() : null;
  } catch {
    return null; // unreadable or missing
  }
}

/** Title for a task id from the old folder layout (doing/planned/done). */
function legacyTitle(workspace, id) {
  const tasksDir = paths(workspace).tasksDir;
  for (const bucket of ['doing', 'planned', 'done']) {
    const folder = path.join(tasksDir, bucket);
    const direct = firstHeading(path.join(folder, id, 'spec.md')) || firstHeading(path.join(folder, `${id}.md`));
    if (direct) return direct;
    let flat = null;
    try { flat = fs.readdirSync(folder).find((n) => n.endsWith(`_${id}.md`)); } catch { /* missing folder */ }
    if (flat) {
      const title = firstHeading(path.join(folder, flat));
      if (title) return title;
    }
  }
  return null; // not found in any bucket
}

function lookupTaskTitle(workspace, id, cache = {}) {
  const scanned = () => {
    if (!cache.tasks) cache.tasks = require('./flows').scanAllTasks(workspace);
    return cache.tasks;
  };
  // Numbered tasks can sit anywhere below tasks/; the flows scanner finds them.
  const numbered = /^T-[0-9A-Z]{4}$/i.test(id);
  if (numbered) {
    try {
      const task = scanned().find((t) => t.id === id.toUpperCase());
      return task ? task.title : id;
    } catch {
      return id;
    }
  }
  // A task migrated into a flow keeps its old id as legacyId.
  try {
    const migrated = scanned().find((t) => t.fields && t.fields.legacyId === id);
    if (migrated) return migrated.title;
  } catch { /* try the old layout */ }
  return legacyTitle(workspace, id) || id;
}

/** Active areas (name → ref) in workbench.json at a revision; {} if unreadable. */
function areasAtRevision(workspace, rev, rel) {
  let wb;
  try { wb = JSON.parse(runGitIn(workspace, ['show', `${rev}:${rel}`])); } catch { return {}; }
  const out = {};
  for (const area of wb.workAreas || []) {
    if (area.status !== 'disabled') out[area.name] = area.ref;
  }
  return out;
}

const TASK_SUBJECT = /^task:\s*(\S+)\s+(\S+)/;
const PLAIN_TASK_VERBS = new Set(['start', 'done', 'new']);

/** Team and personal events taken from git, newest first. */
function sharingHistory(workspace, { limit = 60 } = {}) {
  if (!isGitWorkspace(workspace)) return [];
  const p = paths(workspace);
  const tasksRel = toPosix(path.relative(workspace, p.tasksDir));
  const wbRel = toPosix(path.relative(workspace, p.workbenchFile));

  let myEmail = '';
  try { myEmail = runGitIn(workspace, ['config', 'user.email']).trim().toLowerCase(); } catch { /* not configured */ }

  // the log answer only changes with the next commit, so it is cached per HEAD (lib/git-head.js)
  const logArgs = ['log', '-n', String(limit * 2), '--name-only', '--format=%x1e%H%x1f%an%x1f%ae%x1f%aI%x1f%s', '--', tasksRel, wbRel];
  let log;
  try {
    log = require('./git-head').sameCommit(workspace, 'history:' + logArgs.join('\0'), () => runGitIn(workspace, logArgs));
  } catch {
    return [];
  }

  const events = [];
  const counted = new Set();
  const cache = {};
  for (const chunk of log.split('\x1e')) {
    const [header, ...changed] = chunk.trim().split(/\r?\n/);
    const [hash, name, email, at, subject] = (header || '').split('\x1f');
    if (!hash) continue;
    const short = hash.slice(0, 7);
    const author = { name, me: Boolean(myEmail) && (email || '').toLowerCase() === myEmail };

    // Subjects: "task: start|done|new <id>" and, with flows, "task: <step> <id>".
    const task = TASK_SUBJECT.exec(subject || '');
    if (task) {
      const [, rawVerb, id] = task;
      const dedupe = `${rawVerb}:${id}`;
      if (counted.has(dedupe)) continue; // the same transition recorded twice shows once
      counted.add(dedupe);
      const verb = rawVerb.toLowerCase();
      const kind = PLAIN_TASK_VERBS.has(verb) ? `task-${verb}` : 'task-step';
      events.push(Object.assign({
        kind, id, title: lookupTaskTitle(workspace, id, cache),
        step: kind === 'task-step' ? stepDisplayName(workspace, verb) : '',
        at, hash: short,
      }, author));
      continue;
    }

    if (!changed.some((f) => f.trim() === wbRel)) continue;
    const after = areasAtRevision(workspace, hash, wbRel);
    const before = areasAtRevision(workspace, `${hash}^`, wbRel);
    for (const [area, ref] of Object.entries(after)) {
      if (!(area in before)) events.push(Object.assign({ kind: 'area-added', area, ref, at, hash: short }, author));
      else if (before[area] !== ref) events.push(Object.assign({ kind: 'area-updated', area, ref, at, hash: short }, author));
    }
    for (const area of Object.keys(before)) {
      if (!(area in after)) events.push(Object.assign({ kind: 'area-removed', area, at, hash: short }, author));
    }
  }
  return Array.prototype.slice.call(events, 0, limit);
}

/* ─── areas known to the project but not installed on this machine ───────── */

function installedAreasPath(workspace) {
  return path.join(workspace, '.cache', 'installed-areas.json');
}

/** Called by apply-workspaces with what it installed, so a pulled-in area becomes visible. */
function markAreasInstalled(workspace, areas) {
  const target = installedAreasPath(workspace);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, `${JSON.stringify({ areas }, null, 2)}\n`, 'utf8');
}

/** Areas to offer: 'new' (never installed here) or 'update' (installed at another ref). */
function areasNotInstalled(workspace) {
  let installed;
  try {
    installed = {};
    for (const a of JSON.parse(fs.readFileSync(installedAreasPath(workspace), 'utf8')).areas || []) installed[a.name] = a.ref;
  } catch {
    return []; // nothing recorded yet → make no claims
  }
  let wb;
  try { wb = JSON.parse(fs.readFileSync(paths(workspace).workbenchFile, 'utf8')); } catch { return []; }
  const skipped = loadPersonalSettings(workspace).skipAreas;
  const pending = [];
  for (const area of wb.workAreas || []) {
    if (area.status === 'disabled' || skipped.includes(area.name)) continue;
    if (installed[area.name] === area.ref) continue;
    pending.push({ area: area.name, ref: area.ref, kind: area.name in installed ? 'update' : 'new' });
  }
  return pending;
}

module.exports = {
  BEGIN,
  END,
  PERSONAL_DEFAULTS,
  sharedTeamItems,
  alwaysPrivateItems,
  sharingStatus,
  buildSharingPlan,
  applySharingPlan,
  parseIgnoreBlock,
  createIgnoreBlock,
  replaceIgnoreBlock,
  loadPersonalSettings,
  storePersonalSettings,
  signins,
  sharingHistory,
  areasNotInstalled,
  markAreasInstalled,
};
