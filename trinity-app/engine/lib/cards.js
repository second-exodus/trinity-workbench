'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { paths } = require('./paths.js');

/**
 * Karten im Chat (T-CK7K, docs/chat-karten.md): small pages Trinity shows in her answers, filled with values from a code
 * block ```karte <name> {json}```. A card runs in the sealed frame of the overview blocks (ui/app/core/blockframe.js).
 *
 *   setup/cards/<name>/                 what the program brings (youtube, model-3d, music)          scope 'app'
 *   {memory}/trinity/cards/<name>/      the team's, in git                                            scope 'team'
 *   .cache/chat-cards/<name>/           mine, this machine                                            scope 'me'
 *     card.json  { title, sentence, inputs: [{ key, type, required }], example, hosts, may }
 *     card.html  the page
 *   ~/.trinity/cards.json               per person: { cards: { <name>: { on, hosts } } } — on/off and the addresses the
 *                                       person said yes to (TRINITY_HOME overrides ~/.trinity)
 *
 * An own card with the same name as one the program brings wins. State of a card: 'off' (switched off), 'ask' (on, but it
 * loads from addresses the person has not said yes to — it stays dark until they do), 'on'.
 */
const home = () => process.env.TRINITY_HOME || path.join(os.homedir(), '.trinity');
const stateFile = () => path.join(home(), 'cards.json');
const teamDir = root => path.join(paths(root).memoryDir, 'trinity', 'cards');
const meDir = root => path.join(root, '.cache', 'chat-cards');
const appDir = root => [path.join(paths(root).setupDir, 'cards'), path.join(__dirname, '..', '..', 'setup', 'cards')].find(d => fs.existsSync(d)) || '';

const TYPES = ['text', 'number', 'bool', 'file', 'files', 'list'];
const MAY = ['fullscreen', 'sound', 'files', 'reply'];
const MAX_HTML = 200000;
const slug = s => String(s || '').toLowerCase().replace(/ä/g, 'ae').replace(/ö/g, 'oe').replace(/ü/g, 'ue').replace(/ß/g, 'ss').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40);
const readJson = (f, d) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return d; } };
// an address a card may load from: a host name only (no scheme, path or port), e.g. youtube-nocookie.com
const cleanHost = h => { const x = String(h || '').trim().toLowerCase().replace(/^https?:\/\//, '').replace(/[/?#:].*$/, ''); return /^([a-z0-9-]+\.)+[a-z]{2,}$/.test(x) && x.length <= 120 ? x : ''; };
const uniq = a => [...new Set(a)];

function cleanInputs(list) {
  const out = [];
  for (const x of Array.isArray(list) ? list : []) {
    const key = String(x && x.key || '').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 30);
    if (!key || out.some(o => o.key === key)) continue;
    out.push({ key, type: TYPES.includes(x.type) ? x.type : 'text', ...(x.required ? { required: true } : {}), ...(x.hint ? { hint: String(x.hint).slice(0, 160) } : {}) });
  }
  return out.slice(0, 20);
}

function cleanMeta(m, name) {
  return {
    title: String(m.title || name).slice(0, 60),
    sentence: String(m.sentence || '').replace(/\s+/g, ' ').trim().slice(0, 240),
    inputs: cleanInputs(m.inputs),
    example: m.example && typeof m.example === 'object' && !Array.isArray(m.example) ? m.example : {},
    hosts: uniq((Array.isArray(m.hosts) ? m.hosts : []).map(cleanHost).filter(Boolean)).slice(0, 10),
    may: uniq((Array.isArray(m.may) ? m.may : []).filter(x => MAY.includes(x))),
    ...(m.author ? { author: String(m.author).slice(0, 80) } : {}),
  };
}

function readCard(dir, name, scope) {
  const html = (() => { try { return fs.readFileSync(path.join(dir, name, 'card.html'), 'utf8'); } catch { return ''; } })();
  if (!html.trim()) return null;
  return { name, scope, ...cleanMeta(readJson(path.join(dir, name, 'card.json'), {}), name), html };
}

function readDir(dir, scope) {
  if (!dir) return [];
  let names = [];
  try { names = fs.readdirSync(dir, { withFileTypes: true }).filter(e => e.isDirectory()).map(e => e.name); } catch { return []; }
  return names.filter(n => slug(n) === n).map(n => readCard(dir, n, scope)).filter(Boolean);
}

function readState() { const s = readJson(stateFile(), {}); return { cards: s && typeof s.cards === 'object' && s.cards ? s.cards : {} }; }
function writeState(s) { fs.mkdirSync(home(), { recursive: true }); fs.writeFileSync(stateFile(), JSON.stringify(s, null, 2) + '\n', 'utf8'); }

/** The state of one card for this person: { on, status: 'off' | 'ask' | 'on', confirmed, missing }. */
function stateOf(card, st = readState()) {
  const s = st.cards[card.name] || {};
  const on = s.on !== false;
  const confirmed = (Array.isArray(s.hosts) ? s.hosts : []).map(cleanHost).filter(Boolean);
  const missing = card.hosts.filter(h => !confirmed.includes(h));
  return { on, status: !on ? 'off' : missing.length ? 'ask' : 'on', confirmed, missing };
}

/** Every card (own ones before the program's of the same name), each with its state. */
function list(root) {
  const st = readState();
  const own = [...readDir(teamDir(root), 'team'), ...readDir(meDir(root), 'me').filter(c => !readDir(teamDir(root), 'team').some(t => t.name === c.name))];
  const all = [...own, ...readDir(appDir(root), 'app').filter(a => !own.some(o => o.name === a.name))];
  return all.map(c => ({ ...c, ...stateOf(c, st) })).sort((a, b) => (a.scope === 'app' ? 0 : 1) - (b.scope === 'app' ? 0 : 1) || a.title.localeCompare(b.title));
}

function get(root, name) { return list(root).find(c => c.name === slug(name)) || null; }

/**
 * Switch a card on or off; yes = the person said yes to its addresses (they are kept as they are now: a new address
 * later asks again). Trinity (MCP) may switch on only a card that loads nothing from outside (F2).
 */
function setState(root, name, { on, yes = false, by = 'person' } = {}) {
  const c = get(root, name);
  if (!c) throw new Error(`Die Karte „${name}“ gibt es nicht.`);
  const st = readState(), s = { ...(st.cards[c.name] || {}) };
  if (on !== undefined) s.on = !!on;
  if (yes) {
    if (by !== 'person') throw new Error('Das Ja zu Adressen gibt nur die Person, in Einstellungen › Trinity › Karten im Chat.');
    s.hosts = c.hosts.slice();
  }
  st.cards[c.name] = s;
  writeState(st);
  return { ...c, ...stateOf(c, st) };
}

/** Check the values Trinity wrote against the card's inputs: { ok, value } or { ok: false, error }. */
function check(card, input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return { ok: false, error: 'Die Werte sind kein JSON-Objekt.' };
  const out = {};
  for (const i of card.inputs) {
    const v = input[i.key];
    if (v === undefined || v === null || v === '') { if (i.required) return { ok: false, error: `„${i.key}“ fehlt.` }; continue; }
    const str = x => typeof x === 'string' || typeof x === 'number' ? String(x).slice(0, 2000) : null;
    const rel = x => { const s = str(x); return s && !s.split(/[\\/]/).includes('..') ? s : null; };
    let ok;
    if (i.type === 'number') ok = Number.isFinite(+v) ? +v : null;
    else if (i.type === 'bool') ok = typeof v === 'boolean' ? v : null;
    else if (i.type === 'file') ok = rel(v);
    else if (i.type === 'files' || i.type === 'list') ok = Array.isArray(v) ? v.slice(0, 50).map(i.type === 'files' ? rel : str) : null;
    else ok = str(v);
    if (ok === null || (Array.isArray(ok) && ok.some(x => x === null))) return { ok: false, error: `„${i.key}“ passt nicht (${i.type}).` };
    out[i.key] = ok;
  }
  return { ok: true, value: out };
}

/** What saving a card would write; throws with a sentence when it cannot. */
function plan(root, c) {
  const overview = require('./overview');
  const scope = c.scope === 'me' ? 'me' : 'team';
  const name = slug(c.name || c.title);
  if (!name) throw new Error('Die Karte braucht einen Kurznamen (a-z, 0-9, -).');
  const html = String(c.html || '');
  if (!html.trim()) throw new Error('Die Karte hat noch keine Seite (card.html).');
  if (html.length > MAX_HTML) throw new Error('card.html ist zu groß (höchstens 200 KB).');
  const nav = overview.navLiteral(html);
  if (nav) throw new Error(`card.html, Zeile ${nav.line}: „${nav.text}“ kann die Karte auf eine andere Seite führen. Karten bleiben in ihrem Rahmen: keine Links, Formulare, location oder window.open.`);
  const bad = overview.colorLiteral(html);
  if (bad) throw new Error(`card.html, Zeile ${bad.line}: Farben nur über Tokens wie var(--accent), nicht als „${bad.text}“.`);
  const dir = path.join(scope === 'me' ? meDir(root) : teamDir(root), name);
  const before = readJson(path.join(dir, 'card.json'), {});
  const meta = cleanMeta({ ...c, author: before.author || c.author || overview.whoAmI(root).name }, name);
  return { name, scope, dir, isNew: !fs.existsSync(dir), meta, html };
}

function save(root, c, { commit = false } = {}) {
  const p = plan(root, c);
  fs.mkdirSync(p.dir, { recursive: true });
  fs.writeFileSync(path.join(p.dir, 'card.json'), JSON.stringify(p.meta, null, 2) + '\n', 'utf8');
  fs.writeFileSync(path.join(p.dir, 'card.html'), p.html, 'utf8');
  let r = {};
  if (commit && p.scope === 'team') r = require('./flows').commitChangedFiles(root, [p.dir], 'trinity: ' + require('./i18n').commitMsg(root, p.isNew ? 'cards.new' : 'cards.save', { name: p.meta.title }), false);
  return { card: get(root, p.name), isNew: p.isNew, committed: !!r.committed, error: r.error || null };
}

function remove(root, name, scope, { commit = false } = {}) {
  if (scope === 'app') throw new Error('Diese Karte bringt Trinity mit; sie lässt sich nur ausschalten.');
  const dir = path.join(scope === 'me' ? meDir(root) : teamDir(root), slug(name));
  if (!slug(name) || !fs.existsSync(dir)) throw new Error(`Die Karte „${name}“ gibt es nicht.`);
  fs.rmSync(dir, { force: true, recursive: true });
  const r = commit && scope !== 'me' ? require('./flows').commitChangedFiles(root, [dir], 'trinity: ' + require('./i18n').commitMsg(root, 'cards.remove', { name }), false) : {};
  return { committed: !!r.committed };
}

/** For Trinity's system text (ai-know.js): the cards that are on (or wait for a yes), one line each. */
function knowledge(root, t) {
  const on = list(root).filter(c => c.status !== 'off');
  if (!on.length) return '';
  const line = c => `- \`${c.name}\` (${c.title}): ${c.sentence || ''} ${t('cards.know.inputs')}: ${c.inputs.map(i => `${i.key} (${i.type}${i.required ? ', ' + t('cards.know.required') : ''})`).join(', ') || '–'}`;
  return [t('cards.know.head'), ...on.map(line)].join('\n');
}

/** The kit for own code in a frame (setup/ui-kit/KIT.md): context for the chat that builds a card. */
function rulesText(root) {
  for (const f of [path.join(paths(root).setupDir, 'ui-kit', 'KIT.md'), path.join(__dirname, '..', '..', 'setup', 'ui-kit', 'KIT.md')]) { try { return fs.readFileSync(f, 'utf8'); } catch { /* next */ } }
  return '';
}

module.exports = { rulesText, list, get, setState, check, plan, save, remove, knowledge, slug, cleanHost, TYPES, MAY, teamDir, meDir, appDir, stateFile };
