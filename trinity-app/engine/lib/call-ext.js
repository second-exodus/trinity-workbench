'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { paths } = require('./paths.js');
const cards = require('./cards');

/**
 * Erweiterungen im Call (calls v2, design entwicklung/design/calls-v2.html, docs/calls-v2.md): small pages that run in a
 * call, in their own tab of the call's side or on the stage for everyone. They are built like the Karten im Chat
 * (engine/lib/cards.js): a folder, a page in the sealed frame (ui/app/core/blockframe.js), a small bridge (trinity.call.*)
 * and rights the person says yes to.
 *
 *   setup/call-ext/<name>/              what the program brings (agenda, poll, drawing-board, estimate)   scope 'app'
 *   {memory}/trinity/call-ext/<name>/   the team's, in git                                                   scope 'team'
 *   .cache/call-ext/<name>/             mine, this machine                                                   scope 'me'
 *     ext.json  { title, sentence, place: [side, stage], may: [people, send, transcript], hosts, author }
 *     ext.html  the page
 *   ~/.trinity/call-ext.json            per person: { exts: { <name>: { on, may, hosts } } } — on/off and what the
 *                                       person said yes to (TRINITY_HOME overrides ~/.trinity)
 *
 * State: 'off' (switched off), 'ask' (a team extension whose rights or addresses the person has not said yes to — it
 * does not start until they do; the app's and one's own need no yes), 'on'. An own one with a program's name wins.
 * Rights: people (who is in the call, who comes and goes), send (data to everyone in the call, a kept state, the stage),
 * transcript (the transcript lines as they come, only while everyone agreed to the transcript), tasks (propose a task;
 * the person says yes before it is made), ai (ask Trinity through this workbench's AI connection).
 *
 * Triggers (Hook → Bedingung → Aktion, as in the blocks of the Übersicht, engine/lib/channels.js): ext.json triggers
 * [{ hook: call:beginnt | call:person | call:hand | call:wartet | call:endet, condition: code over ereignis and neu,
 * action: open | stage | note }]. The call's page fires the hooks (POST /api/call-ext/fire); the engine checks every
 * extension that is on and answers what to do. The same hooks reach the blocks of the Übersicht.
 */
const home = () => process.env.TRINITY_HOME || path.join(os.homedir(), '.trinity');
const stateFile = () => path.join(home(), 'call-ext.json');
const teamDir = root => path.join(paths(root).memoryDir, 'trinity', 'call-ext');
const meDir = root => path.join(root, '.cache', 'call-ext');
const appDir = root => [path.join(paths(root).setupDir, 'call-ext'), path.join(__dirname, '..', '..', 'setup', 'call-ext')].find(d => fs.existsSync(d)) || '';

const PLACES = ['side', 'stage'];
const MAY = ['people', 'send', 'transcript', 'tasks', 'ai'];
const HOOKS = ['call:beginnt', 'call:person', 'call:hand', 'call:wartet', 'call:endet'];
const ACTIONS = ['open', 'stage', 'note'];
const cleanTriggers = list => (Array.isArray(list) ? list : []).filter(x => x && HOOKS.includes(x.hook)).slice(0, 10)
  .map(x => ({ hook: x.hook, condition: String((x.condition && x.condition.code !== undefined ? x.condition.code : x.condition) || '').slice(0, 2000), action: ACTIONS.includes(x.action) ? x.action : 'open' }));
const MAX_HTML = 200000;
const readJson = (f, d) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return d; } };
const uniq = a => [...new Set(a)];
const slug = cards.slug, cleanHost = cards.cleanHost;

function cleanMeta(m, name) {
  const place = uniq((Array.isArray(m.place) ? m.place : []).filter(x => PLACES.includes(x)));
  return {
    title: String(m.title || name).slice(0, 60),
    sentence: String(m.sentence || '').replace(/\s+/g, ' ').trim().slice(0, 240),
    place: place.length ? place : ['side'],
    may: uniq((Array.isArray(m.may) ? m.may : []).filter(x => MAY.includes(x))),
    hosts: uniq((Array.isArray(m.hosts) ? m.hosts : []).map(cleanHost).filter(Boolean)).slice(0, 10),
    triggers: cleanTriggers(m.triggers),
    ...(m.author ? { author: String(m.author).slice(0, 80) } : {}),
  };
}

function readOne(dir, name, scope) {
  const html = (() => { try { return fs.readFileSync(path.join(dir, name, 'ext.html'), 'utf8'); } catch { return ''; } })();
  if (!html.trim()) return null;
  return { name, scope, ...cleanMeta(readJson(path.join(dir, name, 'ext.json'), {}), name), html };
}
function readDir(dir, scope) {
  if (!dir) return [];
  let names = [];
  try { names = fs.readdirSync(dir, { withFileTypes: true }).filter(e => e.isDirectory()).map(e => e.name); } catch { return []; }
  return names.filter(n => slug(n) === n).map(n => readOne(dir, n, scope)).filter(Boolean);
}

function readState() { const s = readJson(stateFile(), {}); return { exts: s && typeof s.exts === 'object' && s.exts ? s.exts : {} }; }
function writeState(s) { fs.mkdirSync(home(), { recursive: true }); fs.writeFileSync(stateFile(), JSON.stringify(s, null, 2) + '\n', 'utf8'); }

/** The state of one extension for this person: { on, status, missing: { may, hosts } }. */
function stateOf(x, st = readState()) {
  const s = st.exts[x.name] || {};
  const on = s.on !== false;
  // the program's own and one's own need no yes; a team's needs one for its rights and addresses as they are now
  const need = x.scope === 'team';
  const yesMay = Array.isArray(s.may) ? s.may : [], yesHosts = Array.isArray(s.hosts) ? s.hosts : [];
  const missing = need ? { may: x.may.filter(m => !yesMay.includes(m)), hosts: x.hosts.filter(h => !yesHosts.includes(h)) } : { may: [], hosts: x.scope === 'app' ? [] : x.hosts.filter(h => !yesHosts.includes(h)) };
  const ask = missing.may.length + missing.hosts.length > 0;
  return { on, status: !on ? 'off' : ask ? 'ask' : 'on', missing, confirmedHosts: x.hosts.filter(h => x.scope === 'app' || yesHosts.includes(h)) };
}

/** Every extension (own ones before the program's of the same name), each with its state. */
function list(root) {
  const st = readState();
  const team = readDir(teamDir(root), 'team');
  const own = [...team, ...readDir(meDir(root), 'me').filter(c => !team.some(t => t.name === c.name))];
  const all = [...own, ...readDir(appDir(root), 'app').filter(a => !own.some(o => o.name === a.name))];
  return all.map(c => ({ ...c, ...stateOf(c, st) })).sort((a, b) => (a.scope === 'app' ? 0 : 1) - (b.scope === 'app' ? 0 : 1) || a.title.localeCompare(b.title));
}
function get(root, name) { return list(root).find(c => c.name === slug(name)) || null; }

/** On or off; yes = the person said yes to its rights and addresses as they are now (only the person, never Trinity). */
function setState(root, name, { on, yes = false, by = 'person' } = {}) {
  const c = get(root, name);
  if (!c) throw new Error(`Die Erweiterung „${name}“ gibt es nicht.`);
  const st = readState(), s = { ...(st.exts[c.name] || {}) };
  if (on !== undefined) s.on = !!on;
  if (yes) {
    if (by !== 'person') throw new Error('Das Ja zu Rechten und Adressen gibt nur die Person, in Einstellungen › Trinity › Erweiterungen im Call.');
    s.may = c.may.slice(); s.hosts = c.hosts.slice();
  }
  st.exts[c.name] = s;
  writeState(st);
  return { ...c, ...stateOf(c, st) };
}

/** What saving would write; throws with a sentence when it cannot. */
function plan(root, c) {
  const overview = require('./overview');
  const scope = c.scope === 'me' ? 'me' : 'team';
  const name = slug(c.name || c.title);
  if (!name) throw new Error('Die Erweiterung braucht einen Kurznamen (a-z, 0-9, -).');
  if (name === 'zeiger') throw new Error('„zeiger“ ist schon vergeben (der Zeiger auf dem geteilten Bildschirm).');
  const html = String(c.html || '');
  if (!html.trim()) throw new Error('Die Erweiterung hat noch keine Seite (ext.html).');
  if (html.length > MAX_HTML) throw new Error('ext.html ist zu groß (höchstens 200 KB).');
  const nav = overview.navLiteral(html);
  if (nav) throw new Error(`ext.html, Zeile ${nav.line}: „${nav.text}“ kann die Erweiterung auf eine andere Seite führen. Sie bleibt in ihrem Rahmen: keine Links, Formulare, location oder window.open.`);
  const bad = overview.colorLiteral(html);
  if (bad) throw new Error(`ext.html, Zeile ${bad.line}: Farben nur über Tokens wie var(--accent), nicht als „${bad.text}“.`);
  const dir = path.join(scope === 'me' ? meDir(root) : teamDir(root), name);
  const before = readJson(path.join(dir, 'ext.json'), {});
  const meta = cleanMeta({ ...c, author: before.author || c.author || overview.whoAmI(root).name }, name);
  return { name, scope, dir, isNew: !fs.existsSync(dir), meta, html };
}

function save(root, c, { commit = false } = {}) {
  const p = plan(root, c);
  fs.mkdirSync(p.dir, { recursive: true });
  fs.writeFileSync(path.join(p.dir, 'ext.json'), JSON.stringify(p.meta, null, 2) + '\n', 'utf8');
  fs.writeFileSync(path.join(p.dir, 'ext.html'), p.html, 'utf8');
  let r = {};
  if (commit && p.scope === 'team') r = require('./flows').commitChangedFiles(root, [p.dir], 'trinity: ' + require('./i18n').commitMsg(root, p.isNew ? 'callext.new' : 'callext.save', { name: p.meta.title }), false);
  return { ext: get(root, p.name), isNew: p.isNew, committed: !!r.committed, error: r.error || null };
}

function remove(root, name, scope, { commit = false } = {}) {
  if (scope === 'app') throw new Error('Diese Erweiterung bringt Trinity mit; sie lässt sich nur ausschalten.');
  const dir = path.join(scope === 'me' ? meDir(root) : teamDir(root), slug(name));
  if (!slug(name) || !fs.existsSync(dir)) throw new Error(`Die Erweiterung „${name}“ gibt es nicht.`);
  fs.rmSync(dir, { force: true, recursive: true });
  const r = commit && scope !== 'me' ? require('./flows').commitChangedFiles(root, [dir], 'trinity: ' + require('./i18n').commitMsg(root, 'callext.remove', { name }), false) : {};
  return { committed: !!r.committed };
}

/**
 * A call hook fired on the call's page: every extension that is on and has a trigger for it checks its Bedingung
 * (kanaele.check: its own context, 1 s); those that hold answer with their action. → [{ ext, action, title }]
 */
function fire(root, event) {
  const kanaele = require('./channels');
  const ev = { ...event, at: event.at || new Date().toISOString(), neu: Array.isArray(event.neu) ? event.neu.slice(0, 20) : [] };
  const due = [];
  for (const x of list(root)) {
    if (x.status !== 'on') continue;
    for (const tr of x.triggers || []) {
      if (tr.hook !== ev.hook) continue;
      const r = kanaele.check(tr.condition, ev);
      if (r.ok && r.value) due.push({ ext: x.name, action: tr.action, title: x.title });
    }
  }
  return due;
}

/**
 * Ask Trinity from an extension (may ai): one question with what the extension sends along (e.g. the last transcript
 * lines), through this workbench's AI connection. → { ok, text } or { ok: false, error }
 */
async function ask(root, { ext, question, context = '' }, opts = {}) {
  const x = get(root, ext);
  if (!x || x.status !== 'on' || !x.may.includes('ai')) return { ok: false, error: 'not-allowed' };
  const q = String(question || '').trim().slice(0, 2000);
  if (!q) return { ok: false, error: 'invalid' };
  const conn = require('./platform-take-ai').connectionOf(root, opts.connection);
  if (!conn) return { ok: false, error: 'no-ai' };
  const t = require('./i18n').forProject(root);
  const system = t('callext.ask.system');
  const user = (context ? String(context).slice(0, 12000) + '\n\n' : '') + q;
  const chatFn = opts.chat || require('./ai').chat;
  let text = '', bad = null;
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), opts.wait || 90000);
  try {
    await chatFn(root, { id: conn.id, model: opts.model, system, messages: [{ role: 'user', content: user }], signal: ctl.signal }, ev => {
      if (ev.type === 'text') text += ev.text;
      else if (ev.type === 'ask') { try { require('./ai-acp').answer(ev.id, null); } catch { /* nothing to answer */ } }
      else if (ev.type === 'error') bad = ev;
    });
  } finally { clearTimeout(timer); }
  if (bad) return { ok: false, error: 'ai', detail: bad.detail || '' };
  if (!text.trim()) return { ok: false, error: ctl.signal.aborted ? 'timeout' : 'ai' };
  return { ok: true, text: text.trim().slice(0, 4000) };
}

module.exports = { list, get, setState, plan, save, remove, fire, ask, rulesText: cards.rulesText, PLACES, MAY, HOOKS, ACTIONS, teamDir, meDir, appDir, stateFile };
