'use strict';

/**
 * channels.js — what makes a block of the Übersicht react: Hook → Bedingung → Aktion.
 *
 *   Hook       something happened: new commits here (git:commit, also after a pull), or a
 *              Quelle brought new entries (<quelle>:neu). A Quelle asks an MCP connection
 *              regularly (e.g. GitHub list_commits) and remembers what it already knew.
 *   Bedingung  code that decides whether the block reacts at all: an expression over
 *              `event` (the whole event) and `added` (its new entries; before 2026-11-27 `ereignis`, `neu`). Written in the
 *              block's part, or saved once (Einstellungen › Übersicht) and picked in many.
 *   Aktion     per part: Übersichts-Widget → draw again, Detail-Seite → load again,
 *              Modal → a slide in the welcome, written to the block's Kanal.
 *
 * Team files (in git):   trinity-memory/overview/sources.json, conditions.json
 * This machine only:     .cache/channels/state.json (what was known, last visit),
 *                        .cache/channels/<block>.jsonl (the Kanal: one line per reaction)
 * Hooks are local to this machine; what others do arrives through git (pull) or a Quelle.
 */

const fs = require('node:fs');
const path = require('node:path');
const vm = require('vm');
const { execFileSync } = require('node:child_process');
const { paths } = require('./paths.js');

const PARTS = ['widget', 'page', 'modal'];
const ACTIONS = { widget: 'redraw', page: 'load', modal: 'slide' };
const KEEP_KEYS = 2000, KEEP_ITEMS = 200, KEEP_LINES = 300, EVENT_ITEMS = 50;

const tryGit = (root, args) => { try { return execFileSync('git', args, { cwd: root, stdio: ['ignore', 'pipe', 'ignore'], timeout: 20000, maxBuffer: 16 * 1024 * 1024 }).toString(); } catch { return ''; } };
const readJson = (f, d) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return d; } };
const writeJson = (f, v) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, JSON.stringify(v, null, 2) + '\n', 'utf8'); };
const slug = s => String(s || '').toLowerCase().replace(/ß/g, 'ss').replace(/ä/g, 'ae').replace(/ö/g, 'oe').replace(/ü/g, 'ue').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');

const overviewDir = root => path.join(paths(root).memoryDir, 'overview');
const sourcesFile = root => require('./storage-names').sibling(root, overviewDir(root), 'quellen.json', 'sources.json');
const conditionsFile = root => require('./storage-names').sibling(root, overviewDir(root), 'bedingungen.json', 'conditions.json');
const cacheDir = root => require('./storage-location').directory(root, 'channels', path.join(root, '.cache'));
const stateFile = root => path.join(cacheDir(root), 'state.json');
const channelFile = (root, block) => path.join(cacheDir(root), slug(block) + '.jsonl');

const loadState = root => readJson(stateFile(root), {});
const writeState = (root, st) => writeJson(stateFile(root), st);

// ── Quellen and Bedingungen: team files ─────────────────────────────────────

const EVERY = [0, 5, 15, 60];   // minutes; 0 = only when Trinity starts and on "Jetzt holen"

function cleanSource(s) {
  const id = slug(s.id || s.name) || 'quelle';
  return {
    id, name: String(s.name || id).trim().slice(0, 60) || id, on: s.on !== false,
    mcp: String(s.mcp || ''), tool: String(s.tool || ''),
    args: s.args && typeof s.args === 'object' && !Array.isArray(s.args) ? s.args : {},
    every: EVERY.includes(+s.every) ? +s.every : 5,
    key: String(s.key || '').replace(/[^\w.$-]/g, '').slice(0, 40),
    list: String(s.list || '').replace(/[^\w.$-]/g, '').slice(0, 60),
  };
}
function readSources(root) { return (readJson(sourcesFile(root), {}).sources || []).map(cleanSource); }

function cleanCondition(c) {
  const id = slug(c.id || c.name) || 'bedingung';
  return { id, name: String(c.name || id).trim().slice(0, 60) || id, hook: String(c.hook || '').slice(0, 80), code: String(c.code || '').slice(0, 4000) };
}
function readConditions(root) { return (readJson(conditionsFile(root), {}).bedingungen || []).map(cleanCondition); }

function commitTeam(root, file, key, name, commit) {
  if (!commit) return {};
  const flows = require('./flows.js');
  return flows.commitChangedFiles(root, [file], 'trinity: ' + require('./i18n').commitMsg(root, key, { name }), false);
}

/** Save one Quelle (new or changed). was = its id before. */
function saveSource(root, input, { was = null, commit = false } = {}) {
  const s = cleanSource(input);
  if (!s.mcp || !s.tool) throw new Error('Eine Quelle braucht eine Verbindung und ein Werkzeug.');
  const list = readSources(root).filter(x => x.id !== (was || s.id));
  if (list.some(x => x.id === s.id)) throw new Error(`Eine Quelle „${s.id}“ gibt es schon.`);
  list.push(s);
  writeJson(sourcesFile(root), { version: 1, sources: list });
  const r = commitTeam(root, sourcesFile(root), 'overview.source', s.name, commit);
  return { source: s, committed: !!r.committed };
}
function removeSource(root, id, { commit = false } = {}) {
  writeJson(sourcesFile(root), { version: 1, sources: readSources(root).filter(x => x.id !== id) });
  const r = commitTeam(root, sourcesFile(root), 'overview.source.remove', id, commit);
  return { committed: !!r.committed };
}
function saveCondition(root, input, { was = null, commit = false } = {}) {
  const c = cleanCondition(input);
  if (!c.code.trim()) throw new Error('Die Bedingung braucht Code.');
  compile(c.code);
  const list = readConditions(root).filter(x => x.id !== (was || c.id));
  if (list.some(x => x.id === c.id)) throw new Error(`Eine Bedingung „${c.id}“ gibt es schon.`);
  list.push(c);
  writeJson(conditionsFile(root), { version: 1, bedingungen: list });
  const r = commitTeam(root, conditionsFile(root), 'overview.condition', c.name, commit);
  return { condition: c, committed: !!r.committed };
}
function removeCondition(root, id, { commit = false } = {}) {
  writeJson(conditionsFile(root), { version: 1, bedingungen: readConditions(root).filter(x => x.id !== id) });
  const r = commitTeam(root, conditionsFile(root), 'overview.condition.remove', id, commit);
  return { committed: !!r.committed };
}

// ── Hooks: what can be picked in a block ────────────────────────────────────

const FOKUS_HOOKS = [['fokus:fokus-ende', 'fokusende'], ['fokus:pause-beginn', 'pausebeginn'], ['fokus:pause-ende', 'pauseende'], ['fokus:fertig', 'fokusfertig']];
/** Every Hook a part can listen to: built in, and one per Quelle that is on. */
function hooks(root) {
  return [
    { id: 'git:commit', kind: 'git', name: 'Git', what: 'commit', here: true },
    { id: 'open', kind: 'open', name: '', what: 'open', here: true },
    // the Fokus clock (engine/lib/focus.js → hooksOf): a phase is over on this machine
    ...FOKUS_HOOKS.map(([id, kind]) => ({ id, kind, name: 'Fokus', what: id.slice(6), here: true })),
    // Konsolen-Board (engine/lib/tools-pty.js): a console waits for the person, or is done; neu[0] is the console
    { id: 'konsole:wartet', kind: 'konsolewartet', name: 'Konsole', what: 'wartet', here: true },
    { id: 'konsole:fertig', kind: 'konsolefertig', name: 'Konsole', what: 'fertig', here: true },
    // its agent stopped at its usage limit (neu[0].bis: when it is free again, '' when the agent named no time)
    { id: 'konsole:limit', kind: 'konsolelimit', name: 'Konsole', what: 'limit', here: true },
    // Calls (calls v2, engine/lib/call-ext.js): the call's page fires them; neu[0] is the person, ereignis.call the call
    ...[['call:beginnt', 'callbeginnt'], ['call:person', 'callperson'], ['call:hand', 'callhand'], ['call:wartet', 'callwartet'], ['call:endet', 'callendet']]
      .map(([id, kind]) => ({ id, kind, name: 'Call', what: id.slice(5), here: true })),
    ...readSources(root).filter(s => s.on).map(s => ({ id: s.id + ':neu', kind: 'source', name: s.name, what: 'neu', here: false })),
  ];
}

// ── Bedingung: an expression (or a function body with return) over event and added ──
// (the names before 2026-11-27 — ereignis, neu, ereignis.ich — still work: an own condition keeps them)

function compile(code) {
  const body = /\breturn\b/.test(code) ? code : 'return (' + code + '\n);';
  const both = 'if (__e.me === undefined) __e.me = __e.ich; if (__e.ich === undefined) __e.ich = __e.me; if (__e.added === undefined) __e.added = __e.neu || []; if (__e.neu === undefined) __e.neu = __e.added;';
  try { return new vm.Script('var __e = JSON.parse(__src); ' + both + '\n(function (event, added, ereignis, neu) {\n' + body + '\n}).call(null, __e, __e.added, __e, __e.added);'); }
  catch (e) { throw new Error('Der Code der Bedingung lässt sich nicht lesen: ' + e.message); }
}

/**
 * Does the Bedingung hold for this event? → { ok, value } or { ok: false, error }.
 * Runs in its own context with a time limit (1 s); the event comes in as text and is read there,
 * so the code sees only plain data (no require, no files, no process).
 * The code comes from the team's repo, like hook scripts: trusted as much as they are.
 */
function check(code, event) {
  if (!String(code || '').trim()) return { ok: true, value: true };
  try {
    const ctx = vm.createContext({ __src: JSON.stringify(event || {}) });
    const value = compile(code).runInContext(ctx, { timeout: 1000 });
    return { ok: true, value: !!value };
  } catch (e) { return { ok: false, error: String(e && e.message || e) }; }
}

/** The code a part's trigger stands for: its own, or a saved Bedingung. */
function conditionCode(root, trig) {
  const c = trig && trig.condition;
  if (!c) return '';
  if (c.saved) { const x = readConditions(root).find(b => b.id === c.saved); return x ? x.code : 'false'; }
  return String(c.code || '');
}

// ── the Kanal of a block ─────────────────────────────────────────────────────

function append(root, block, entry) {
  const f = channelFile(root, block);
  fs.mkdirSync(path.dirname(f), { recursive: true });
  fs.appendFileSync(f, JSON.stringify(entry) + '\n', 'utf8');
  const lines = fs.readFileSync(f, 'utf8').split('\n').filter(Boolean);
  if (lines.length > KEEP_LINES * 1.5) fs.writeFileSync(f, lines.slice(-KEEP_LINES).join('\n') + '\n', 'utf8');
}
function channel(root, block) {
  try { return fs.readFileSync(channelFile(root, block), 'utf8').split('\n').filter(Boolean).map(l => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean); }
  catch { return []; }
}
/** The last event a part reacted to (trinity.event in its frame), or null. */
function lastEvent(root, block, part) {
  const all = channel(root, block).filter(e => e.part === part);
  return all.length ? all[all.length - 1].event : null;
}

/**
 * A Hook fired: every part listening to it checks its Bedingung; those that hold react.
 * blocks: [{ id, title, triggers }] (overview.listBlocks). → [{ block, part, action }]
 */
function fire(root, event, blocks) {
  const who = event.me || event.ich || me(root), added = (event.added || event.neu || []).slice(0, EVENT_ITEMS);
  const ev = { ...event, at: event.at || new Date().toISOString(), me: who, added, ich: who, neu: added };
  const out = [];
  for (const b of blocks || []) {
    for (const part of PARTS) {
      const trig = b.triggers && b.triggers[part];
      if (!trig || trig.hook !== ev.hook) continue;
      if (part !== 'widget' && !b.has?.[part]) continue;
      const r = check(conditionCode(root, trig), ev);
      append(root, b.id, { at: ev.at, part, hook: ev.hook, ok: r.ok && r.value, ...(r.ok ? {} : { error: r.error }), event: r.ok && r.value ? ev : undefined });
      if (r.ok && r.value) out.push({ block: b.id, part, action: ACTIONS[part] });
    }
  }
  // only the parts whose condition held, in block order
  return out;
}

// ── Hook git:commit: new commits on this machine (own, or arriving with a pull) ──

function gitCommits(root, n = 60) {
  const branch = tryGit(root, ['rev-parse', '--abbrev-ref', 'HEAD']).trim();
  return tryGit(root, ['log', '-' + n, '--format=%H%x1f%P%x1f%an%x1f%ae%x1f%aI%x1f%s']).split('\n').filter(Boolean).map(l => {
    const [hash, parents, author, email, date, subject] = l.split('\x1f');
    return { hash: hash.slice(0, 10), parents: (parents || '').split(' ').filter(Boolean).map(p => p.slice(0, 10)), author, email: (email || '').toLowerCase(), date, subject, branch };
  });
}

/** Compare with what was known: → the event, or null. The first look only remembers. */
function gitNews(root) {
  const st = loadState(root);
  const now = gitCommits(root);
  const known = new Set((st.git && st.git.known) || []);
  const first = !st.git;
  const neu = first ? [] : now.filter(c => !known.has(c.hash));
  st.git = { known: [...new Set([...now.map(c => c.hash), ...known])].slice(0, KEEP_KEYS) };
  writeState(root, st);
  return neu.length ? { hook: 'git:commit', source: 'git', neu } : null;
}

/** Watch .git/logs/HEAD (moves on commit, pull, checkout); onEvent(event) for new commits. */
function watchGit(root, onEvent) {
  const gitDir = tryGit(root, ['rev-parse', '--absolute-git-dir']).trim();
  if (!gitDir) return () => {};
  const log = path.join(gitDir, 'logs', 'HEAD');
  const look = () => { try { const ev = gitNews(root); if (ev) onEvent(ev); } catch { /* next change tries again */ } };
  look();
  fs.watchFile(log, { interval: 1500 }, look);
  return () => fs.unwatchFile(log, look);
}

// ── Quellen: ask an MCP tool, keep what is new ───────────────────────────────

const at = (o, p) => String(p || '').split('.').filter(Boolean).reduce((x, k) => (x == null ? x : x[k]), o);

/** The entries in a tool's answer: structuredContent or the JSON in its text; the list at `list`, else the first list found. */
function items(result, list = '') {
  let data = result && result.structuredContent;
  if (data === undefined) {
    const text = ((result && result.content) || []).filter(c => c.type === 'text').map(c => c.text).join('\n');
    try { data = JSON.parse(text); } catch { data = text ? text.split('\n').filter(Boolean).map(line => ({ text: line })) : []; }
  }
  if (list) data = at(data, list);
  if (!Array.isArray(data) && data && typeof data === 'object') data = Object.values(data).find(Array.isArray) || [data];
  return Array.isArray(data) ? data : [];
}
const keyOf = (x, key) => {
  const v = key ? at(x, key) : (x && (x.sha || x.id || x.hash || x.number || x.url || x.html_url));
  return v != null && v !== '' ? String(v) : JSON.stringify(x).slice(0, 300);
};

/**
 * Fetch one Quelle now: call its tool, find what is new. The very first fetch only remembers.
 * → { ok, count, neu, event } or { ok: false, error }
 */
async function fetchSource(root, id, { call } = {}) {
  const s = readSources(root).find(x => x.id === id);
  if (!s) return { ok: false, error: `Die Quelle „${id}“ gibt es nicht.` };
  const doCall = call || ((srv, tool, args) => require('./mcp-client').call(root, srv, tool, args));
  const r = await doCall(s.mcp, s.tool, s.args);
  const st = loadState(root);
  st.sources = st.sources || {};
  const was = st.sources[s.id];
  if (!r || !r.ok) {
    st.sources[s.id] = { ...(was || {}), at: new Date().toISOString(), error: (r && (r.detail || r.error)) || 'error' };
    writeState(root, st);
    return { ok: false, error: st.sources[s.id].error };
  }
  if (r.result && r.result.isError) {
    const msg = ((r.result.content || []).find(c => c.type === 'text') || {}).text || 'error';
    st.sources[s.id] = { ...(was || {}), at: new Date().toISOString(), error: msg.slice(0, 300) };
    writeState(root, st);
    return { ok: false, error: st.sources[s.id].error };
  }
  const list = items(r.result, s.list);
  const seen = new Set((was && was.seen) || []);
  const neu = was ? list.filter(x => !seen.has(keyOf(x, s.key))) : [];
  st.sources[s.id] = { at: new Date().toISOString(), seen: [...new Set([...list.map(x => keyOf(x, s.key)), ...seen])].slice(0, KEEP_KEYS), items: list.slice(0, KEEP_ITEMS), error: null };
  writeState(root, st);
  return { ok: true, count: list.length, neu: neu.length, event: neu.length ? { hook: s.id + ':neu', source: s.id, neu } : null };
}

/** The Quellen whose time has come (every N minutes; at start all). → [event] */
async function fetchDue(root, { start = false, call } = {}) {
  const st = loadState(root);
  const events = [];
  for (const s of readSources(root).filter(x => x.on)) {
    const last = st.sources && st.sources[s.id] && Date.parse(st.sources[s.id].at);
    if (!start && (!s.every || (last && Date.now() - last < s.every * 60000))) continue;
    try { const r = await fetchSource(root, s.id, { call }); if (r.event) events.push(r.event); } catch { /* the next round tries again */ }
  }
  return events;
}

/** Who works here (git config): ereignis.ich, so a Bedingung can leave out one's own. */
function me(root) { return { name: tryGit(root, ['config', 'user.name']).trim(), email: tryGit(root, ['config', 'user.email']).trim().toLowerCase() }; }

/** An event to try a Bedingung on („Testen“): the last commits, or what the Quelle last brought. */
function sample(root, hook) {
  if (hook === 'git:commit') return { hook, source: 'git', at: new Date().toISOString(), ich: me(root), neu: gitCommits(root, 5) };
  if (String(hook).startsWith('call:')) return { hook, source: 'call', at: new Date().toISOString(), ich: me(root), neu: [{ id: 'p-beispiel', name: 'Mara' }], call: { id: 'c-beispiel', project: 'zahlungsportal', task: 'T-AB12', meeting: '', people: 3, lead: true, title: 'Zahlungsportal' } };
  if (String(hook).startsWith('fokus:')) return { hook, source: 'fokus', at: new Date().toISOString(), ich: me(root), neu: [], fokus: { ended: hook === 'fokus:pause-ende' ? 'short' : 'focus', phase: hook === 'fokus:pause-ende' ? 'focus' : 'short', round: 2, profile: 'klassisch' } };
  const id = String(hook || '').replace(/:neu$/, '');
  const x = (loadState(root).sources || {})[id];
  return { hook, source: id, at: new Date().toISOString(), ich: me(root), neu: x ? (x.items || []).slice(0, 5) : [] };
}

/** Status per Quelle for the settings: when, how many, error. */
function sourceState(root) {
  const st = loadState(root).sources || {};
  return Object.fromEntries(Object.entries(st).map(([id, x]) => [id, { at: x.at || null, count: (x.items || []).length, error: x.error || null }]));
}
/** What a Quelle last brought (trinity.data('quelle:<id>')). */
function sourceItems(root, id) {
  const x = (loadState(root).sources || {})[id];
  if (!x) throw new Error(`Die Quelle „${id}“ hat noch nichts geholt.`);
  return x.items || [];
}

// ── the welcome: Modal slides since the last visit ───────────────────────────

/**
 * Per block one slide: its Modal events since the last visit (newest last).
 * The first visit ever starts the clock: nothing is new yet.
 */
function welcome(root, blocks, { max = 5 } = {}) {
  const st = loadState(root);
  if (!st.seenAt) { st.seenAt = new Date().toISOString(); writeState(root, st); }
  const since = Date.parse(st.seenAt);
  const slides = [];
  for (const b of blocks || []) {
    if (!b.has || !b.has.modal) continue;
    const evs = channel(root, b.id).filter(e => e.part === 'modal' && e.ok && Date.parse(e.at) > since);
    if (evs.length) slides.push({ block: b.id, title: b.title, modal: b.modal, needs: b.needs, page: b.has.page, count: evs.length, at: evs[evs.length - 1].at, events: evs.slice(-10).map(e => e.event) });
  }
  return { seenAt: st.seenAt, on: st.welcome !== false, slides: slides.sort((a, b) => Date.parse(b.at) - Date.parse(a.at)).slice(0, max) };
}
function markSeen(root) { const st = loadState(root); st.seenAt = new Date().toISOString(); writeState(root, st); return { seenAt: st.seenAt }; }
function setWelcome(root, on) { const st = loadState(root); st.welcome = !!on; writeState(root, st); return { on: st.welcome }; }

module.exports = {
  PARTS, ACTIONS, EVERY, hooks, check, compile, conditionCode,
  readSources, saveSource, removeSource, readConditions, saveCondition, removeCondition,
  fire, channel, lastEvent, gitCommits, gitNews, watchGit,
  items, keyOf, sample, fetchSource, fetchDue, sourceState, sourceItems,
  welcome, markSeen, setWelcome, sourcesFile, conditionsFile, cacheDir,
};
