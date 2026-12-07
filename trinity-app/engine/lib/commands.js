'use strict';

/**
 * commands.js — Befehle im Chat (design entwicklung/design/chat-befehle.html, docs/chat-befehle.md).
 *
 * Typing / in Trinity's chat lists everything that can be started: Trinity's own commands, every skill and agent,
 * the Eigene Seiten and the person's or the team's own commands. A command answers at once without the AI (a card
 * in the chat), or hands a text to Trinity, or does something in the page (open the board, start Fokus).
 * Commands that change something (/neu, /fokus, closing a sprint) answer with a card to confirm first.
 *
 *   list(root)                       every command: { id, name, group, args, desc, changes, hidden, pinned, shortcut, own?, file? }
 *   run(root, text, { confirm })     „stats 30“ → { ok, id, name, args, card?, text, ask?, client?, confirm? }
 *   prefs / savePrefs(root, prefs)   per person (~/.trinity/commands.json): order, hidden, pinned, shortcuts
 *   planOwn / saveOwn / removeOwn    own commands: trinity-brain/commands/<name>.md (team) or ~/.trinity/commands/ (me)
 *
 * An own command:
 *   ---
 *   name: standup
 *   description: Was ich gestern gemacht habe, was heute ansteht
 *   action: ask            (ask: the text to Trinity · block: a block of the Übersicht · skill · page · tool)
 *   target:                (block id, skill, page id or tool name; ask needs none)
 *   args: [frei]           (what it takes, shown in the menu)
 *   shortcut: Ctrl+Alt+S
 *   ---
 *   Fass zusammen, was ich seit {zeit} … {argument}
 * {argument} is what follows the command; {zeit}, {sprint}, {ich}, {projekt} Trinity fills in.
 */

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { paths } = require('./paths.js');

const ACTIONS = ['ask', 'block', 'skill', 'page', 'tool'];
const BUILTIN = [
  { id: 'stats', args: '[7|30|90]' },
  { id: 'aufgaben', args: '[sprint|ich|#typ|text]' },
  { id: 'sprint', args: '' },
  { id: 'aufgabe', args: '<T-XXXX>' },
  { id: 'neu', args: '<titel>', changes: true },
  { id: 'fokus', args: '', changes: true },
  { id: 'board', args: '' },
];
const NAME = /^[a-z0-9][a-z0-9-]{0,40}$/;
const home = () => process.env.TRINITY_HOME || path.join(os.homedir(), '.trinity');
const prefsFile = () => path.join(home(), 'commands.json');
const teamDir = root => path.join(paths(root).brainDir, 'commands');
const meDir = () => path.join(home(), 'commands');
const slug = s => String(s || '').toLowerCase().replace(/ä/g, 'ae').replace(/ö/g, 'oe').replace(/ü/g, 'ue').replace(/ß/g, 'ss').replace(/[^a-z0-9-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 41);
const one = s => String(s == null ? '' : s).replace(/\r?\n/g, ' ').trim();

// ── own commands ─────────────────────────────────────────────────────────────

function parse(text, scope, file) {
  const m = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n)?([\s\S]*)$/.exec(text);
  const fm = {};
  if (m) for (const l of m[1].split(/\r?\n/)) { const kv = /^([\w-]+):\s*(.*)$/.exec(l); if (kv) fm[kv[1]] = kv[2].trim(); }
  const name = slug(fm.name || path.basename(file, '.md'));
  return { name, description: one(fm.description), action: ACTIONS.includes(fm.action) ? fm.action : 'ask', target: one(fm.target), args: one(fm.args), shortcut: one(fm.shortcut), body: (m ? m[2] : text).trim(), scope, file };
}
function serialize(c) {
  return ['---', `name: ${c.name}`, `description: ${one(c.description)}`, `action: ${c.action}`, ...(c.target ? [`target: ${one(c.target)}`] : []), ...(c.args ? [`args: ${one(c.args)}`] : []), ...(c.shortcut ? [`shortcut: ${one(c.shortcut)}`] : []), '---', '', String(c.body || '').trim(), ''].join('\n');
}
function ownList(root) {
  const out = [];
  for (const [scope, dir] of [['team', teamDir(root)], ['me', meDir()]]) {
    let names = [];
    try { names = fs.readdirSync(dir).filter(n => n.endsWith('.md')).sort(); } catch { continue; }
    for (const n of names) { try { out.push(parse(fs.readFileSync(path.join(dir, n), 'utf8'), scope, path.join(dir, n))); } catch { /* unreadable */ } }
  }
  // a command of the person's own wins over the team's with the same name
  return out.filter((c, i) => c.name && !out.some((d, j) => j !== i && d.name === c.name && d.scope === 'me' && c.scope === 'team'));
}

/** What saving an own command would write: { name, file, text, problems } — problems: [{ code }]. */
function planOwn(root, input, { previous = '' } = {}) {
  const x = input || {};
  const name = slug(String(x.name || '').replace(/^\//, ''));
  const problems = [];
  if (!NAME.test(name)) problems.push({ code: 'name' });
  if (BUILTIN.some(b => b.id === name)) problems.push({ code: 'builtin' });
  const action = ACTIONS.includes(x.action) ? x.action : 'ask';
  if (action === 'ask' && !String(x.body || '').trim()) problems.push({ code: 'body' });
  if (action !== 'ask' && !one(x.target)) problems.push({ code: 'target' });
  const scope = x.for === 'team' || x.scope === 'team' ? 'team' : 'me';
  const file = path.join(scope === 'team' ? teamDir(root) : meDir(), name + '.md');
  const clean = { name, description: one(x.description).slice(0, 200), action, target: one(x.target).slice(0, 120), args: one(x.args).slice(0, 60), shortcut: one(x.shortcut).slice(0, 40), body: String(x.body || '').slice(0, 4000) };
  const prev = previous ? ownList(root).find(c => c.name === slug(previous)) : null;
  if (!prev && fs.existsSync(file)) problems.push({ code: 'exists' });
  // a name is one thing in the / menu: a prompt of that name (Brain › Prompts) keeps it
  else if (!prev && require('./prompts').has(root, name)) problems.push({ code: 'exists' });
  return { name, scope, file, text: serialize(clean), problems, previous: prev };
}
function saveOwn(root, input, { previous = '' } = {}) {
  const p = planOwn(root, input, { previous });
  if (p.problems.length) return { ok: false, problems: p.problems };
  if (p.previous && p.previous.file !== p.file) { try { fs.unlinkSync(p.previous.file); } catch { /* gone */ } }
  fs.mkdirSync(path.dirname(p.file), { recursive: true });
  fs.writeFileSync(p.file, p.text, 'utf8');
  return { ok: true, name: p.name, scope: p.scope, file: p.file };
}
function removeOwn(root, name) {
  const c = ownList(root).find(x => x.name === slug(name));
  if (!c) return { ok: false, error: 'missing' };
  fs.unlinkSync(c.file);
  return { ok: true, file: c.file, scope: c.scope };
}

// ── per person: order, hidden, pinned, shortcuts ──────────────────────────────

function prefs() {
  let p = {};
  try { p = JSON.parse(fs.readFileSync(prefsFile(), 'utf8')); } catch { /* none yet */ }
  const ids = a => (Array.isArray(a) ? a.map(String).filter(Boolean).slice(0, 500) : []);
  const keys = {};
  for (const [k, v] of Object.entries(p.shortcuts || {})) if (one(v)) keys[String(k)] = one(v).slice(0, 40);
  return { order: ids(p.order), hidden: ids(p.hidden), pinned: ids(p.pinned), shortcuts: keys };
}
function savePrefs(next) {
  const cur = prefs();
  const merged = { ...cur, ...(next || {}) };
  fs.mkdirSync(home(), { recursive: true });
  fs.writeFileSync(prefsFile(), JSON.stringify(merged, null, 2) + '\n', 'utf8');
  return prefs();
}

// ── the list ─────────────────────────────────────────────────────────────────

function list(root) {
  const out = [];
  const add = c => { if (!out.some(x => x.name === c.name)) out.push(c); };
  // Brain › Prompts (lib/prompts.js): the gaps are what a prompt takes; own commands that only sent a text have moved there
  try { for (const p of require('./prompts').list(root)) add({ id: 'prompt:' + p.name, name: p.name, group: 'prompts', args: p.gaps.length ? p.gaps.map(g => g.name).join(' · ') : p.args, desc: p.description, gaps: p.gaps, scope: p.scope, file: rel(root, p.file), shortcut: p.shortcut, changes: false }); } catch { /* no prompts */ }
  for (const c of ownList(root)) add({ id: 'own:' + c.name, name: c.name, group: 'own', args: c.args, desc: c.description, action: c.action, target: c.target, body: c.body, own: c.scope, file: rel(root, c.file), shortcut: c.shortcut, changes: false });
  for (const b of BUILTIN) add({ id: b.id, name: b.id, group: 'trinity', args: b.args, desc: '', changes: !!b.changes });
  try { for (const s of require('./skills').list(root)) add({ id: 'skill:' + s.id, name: s.id, group: 'skills', args: '…', desc: one(s.description).slice(0, 160) }); } catch { /* no skills */ }
  try { for (const a of require('./workflows').agents(root).filter(x => !x.off)) add({ id: 'agent:' + a.name, name: a.name, group: 'agents', args: '…', desc: one(a.description || a.when).slice(0, 160) }); } catch { /* no agents */ }
  try {
    const o = require('./overview');
    // the Eigene Seiten: pages in the sidebar (nav), opened as the tab page:<scope>:<id> (ui/app/core/navpages.js)
    const pages = o.readPages(root);
    for (const scope of ['me', 'team']) for (const p of (pages[scope] || []).filter(x => x.nav)) add({ id: 'page:' + scope + ':' + p.id, name: slug(p.name || p.id) || p.id, group: 'pages', args: '', desc: p.name || p.id, target: scope + ':' + p.id });
  } catch { /* no pages */ }
  const pf = prefs();
  const pos = id => { const i = pf.order.indexOf(id); return i < 0 ? 1e6 + out.findIndex(x => x.id === id) : i; };
  return out.map(c => ({ ...c, hidden: pf.hidden.includes(c.id), pinned: pf.pinned.includes(c.id), shortcut: pf.shortcuts[c.id] || c.shortcut || '' }))
    .sort((a, b) => pos(a.id) - pos(b.id));
}
const rel = (root, f) => { const r = path.relative(root, f); return r.startsWith('..') ? f.replace(os.homedir(), '~').split(path.sep).join('/') : r.split(path.sep).join('/'); };

// ── running one ──────────────────────────────────────────────────────────────

function fill(root, text, argument) {
  const H = require('./hierarchy'), flows = require('./flows');
  const sprint = (() => { try { return (H.current(root) || {}).name || ''; } catch { return ''; } })();
  const y = new Date(Date.now() - 864e5);
  const values = { argument, zeit: y.toISOString().slice(0, 10), sprint, ich: (() => { try { return flows.me(root); } catch { return ''; } })(), projekt: path.basename(paths(root).host || root) };
  return String(text).replace(/\{(argument|zeit|sprint|ich|projekt)\}/g, (m, k) => values[k] || '').trim();
}

function taskRow(t, cfg) {
  const H = require('./hierarchy');
  return { id: t.id, title: t.title, kind: t.kind, step: t.stepName, done: H.isDone(t, cfg), iteration: (t.fields || {}).iteration || '' };
}

/** text: „stats 30“ (the slash may stay). confirm: run what changes. */
function run(root, text, { confirm = false } = {}) {
  const t = require('./i18n').forProject(root);
  const s = String(text || '').trim().replace(/^\//, '');
  const name = s.split(/\s+/)[0].toLowerCase(), args = s.slice(name.length).trim();
  const c = list(root).find(x => x.name === name || x.id === name);
  if (!c) return { ok: false, error: 'unknown', name };
  const flows = require('./flows'), H = require('./hierarchy');
  const base = { ok: true, id: c.id, name: c.name, args };

  if (c.id === 'stats') {
    const range = [7, 30, 90].includes(Number(args)) ? Number(args) : 30;
    const st = require('./overview').stats(root, { range });
    const k = st.kpis;
    return { ...base, card: { type: 'kpis', range, kpis: k, doneBefore: k.doneBefore }, text: t('cmd.sum.stats', { range, done: k.done, created: k.created, open: k.open, lead: k.leadDays == null ? '–' : k.leadDays }) };
  }
  if (c.id === 'aufgaben' || c.id === 'sprint') {
    const cfg = flows.loadWorkflowConfig(root), all = flows.scanAllTasks(root, cfg);
    const tf = require('./task-filter'), kinds = require('./kinds').loadAllTaskTypes(root);
    // the sprint of today; between two sprints (or before the first) the next one that is still to come
    const today = new Date().toISOString().slice(0, 10);   // YYYY-MM-DD, compared as text
    const cur = H.current(root) || H.sprints(root).find(x => !x.closed && x.start && x.start > today) || null;
    const filter = { q: '', person: [], kind: [], fields: {}, iteration: '' };
    for (const w of (c.id === 'sprint' ? ['sprint'] : args.split(/\s+/).filter(Boolean))) {
      if (w === 'sprint') filter.iteration = cur ? cur.id : '#keiner';
      else if (w === 'ich') filter.person.push('ich');
      else if (w.startsWith('#')) filter.kind.push(slug(w.slice(1)));
      else filter.q = (filter.q + ' ' + w).trim();
    }
    const me = filter.person.length ? flows.me(root) : '';
    const hit = all.filter(x => x.id && tf.match(x, filter, { kinds, me }));
    const open = hit.filter(x => !H.isDone(x, cfg));
    const card = { type: c.id === 'sprint' ? 'sprint' : 'tasks', filter: args, total: hit.length, open: open.length, rows: open.slice(0, 12).map(x => taskRow(x, cfg)),
      ...(filter.iteration && cur ? { sprint: { id: cur.id, name: cur.name, start: cur.start || '', end: cur.end || '', release: cur.release || '' } } : {}) };
    return { ...base, card, text: t(c.id === 'sprint' ? 'cmd.sum.sprint' : 'cmd.sum.tasks', { n: open.length, m: hit.length, sprint: cur ? cur.name : '–', list: card.rows.slice(0, 8).map(r => `${r.id} ${r.title}`).join('; ') || '–' }) };
  }
  if (c.id === 'aufgabe') {
    const cfg = flows.loadWorkflowConfig(root);
    let x;
    try { x = flows.lookupTaskById(root, args.split(/\s+/)[0] || ''); } catch { return { ok: false, error: 'task', name: c.name, args }; }
    const h = H.about(root, x.id) || {};
    return { ...base, card: { type: 'task', task: taskRow(x, cfg), parents: h.parents || [], children: h.children || [], allDone: !!h.allDone },
      text: t('cmd.sum.task', { id: x.id, title: x.title, step: x.stepName || '–', kids: (h.children || []).length, done: h.done || 0 }) };
  }
  if (c.id === 'neu') {
    if (!args) return { ok: false, error: 'args', name: c.name };
    if (!confirm) return { ...base, confirm: { what: 'neu', title: args }, text: '' };
    const r = flows.addNewTask(root, { title: args, commit: flows.isGitRepository(root) });
    const cfg = flows.loadWorkflowConfig(root);
    return { ...base, card: { type: 'task', task: taskRow(r, cfg), parents: [], children: [], made: true }, text: t('cmd.sum.new', { id: r.id, title: r.title }) };
  }
  if (c.id === 'fokus') {
    // the active Fokus profile starts (its own lengths, Einstellungen › Fokus)
    if (!confirm) return { ...base, confirm: { what: 'fokus' }, text: '' };
    return { ...base, client: { do: 'fokus' }, text: t('cmd.sum.fokus') };
  }
  if (c.id === 'board') return { ...base, client: { do: 'board' }, text: '' };
  if (c.group === 'prompts') {
    // gaps named in the text (a=1) or the rest into the first open one; what is still open is asked for, never guessed
    const P = require('./prompts'), p = P.get(root, c.name);
    if (!p) return { ok: false, error: 'unknown', name };
    const a = P.fromArgs(p, args), f = P.fill(root, p.name, a.values, a.rest);
    if (f.missing.length) return { ok: false, error: 'gaps', name: c.name, gaps: f.missing };
    return { ...base, ask: f.text };
  }
  if (c.group === 'skills') return { ...base, ask: t('cmd.ask.skill', { skill: c.name, text: args }).trim() };
  if (c.group === 'agents') return { ...base, ask: t('cmd.ask.agent', { agent: c.name, text: args }).trim() };
  if (c.group === 'pages') return { ...base, client: { do: 'page', id: c.target }, text: '' };
  // own commands
  const own = ownList(root).find(x => x.name === c.name);
  if (!own) return { ok: false, error: 'unknown', name };
  if (own.action === 'ask') return { ...base, ask: fill(root, own.body, args) };
  if (own.action === 'skill') return { ...base, ask: t('cmd.ask.skill', { skill: own.target, text: fill(root, own.body || '', args) }).trim() };
  if (own.action === 'block') return run(root, own.target + (args ? ' ' + args : ''), { confirm });
  if (own.action === 'page') {
    // the target as written (a page's id or name, scope optional): the page of the sidebar it means
    const want = own.target.replace(/^(me|team):/, '');
    const p = list(root).find(x => x.group === 'pages' && (x.target.endsWith(':' + want) || x.name === slug(want)));
    return { ...base, client: { do: 'page', id: p ? p.target : own.target }, text: '' };
  }
  return { ...base, client: { do: 'tool', id: own.target }, text: '' };
}

module.exports = { ACTIONS, BUILTIN, list, run, prefs, savePrefs, planOwn, saveOwn, removeOwn, ownList, teamDir, meDir, prefsFile, fill };
