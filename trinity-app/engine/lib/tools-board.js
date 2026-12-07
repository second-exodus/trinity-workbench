'use strict';

const fs = require('node:fs'), path = require('node:path'), os = require('node:os');

/**
 * The Konsolen-Board's own state, per person and project (entwicklung/design/konsolen-board.html):
 * where each console's card lies, its group, its Arbeitsstand (worktree) and task — the groups, and the Verbindungen
 * between consoles (lib/tools-links.js: a line, or an Übergabe that types one's result into the next).
 *   ~/.trinity/tools-board.json   { "<project root>": { cards: { <console name>: { … } }, groups: [ { id, name } ],
 *                                   links: [ { id, a, b, kind: line | hand, label, what, text, send } ] } }
 * Consoles end with the server; a card's folder and branch stay, so a console started again under the same
 * name opens in its Arbeitsstand again.
 */

const home = () => process.env.TRINITY_HOME || path.join(os.homedir(), '.trinity');
const file = () => path.join(home(), 'tools-board.json');
const isObj = v => !!v && typeof v === 'object' && !Array.isArray(v);
const NAME = /^[a-z0-9][a-z0-9-]{0,63}(?:~[0-9]{1,2})?$/;
const GID = /^[a-z0-9][a-z0-9-]{0,40}$/;
const BID = /^[a-z0-9][a-z0-9-]{0,63}$/;   // the board tool the card lies on (a tool id, kind board); none: the first board

function all() { try { const d = JSON.parse(fs.readFileSync(file(), 'utf8')); return isObj(d) ? d : {}; } catch { return {}; } }
function write(d) { fs.mkdirSync(home(), { recursive: true }); fs.writeFileSync(file(), JSON.stringify(d, null, 2) + '\n'); }
const keyOf = root => path.resolve(root);

const num = (v, lo, hi) => { const n = Math.round(+v); return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : undefined; };
const str = (v, n) => typeof v === 'string' && v.trim() ? v.trim().slice(0, n) : undefined;

function cleanCard(c) {
  if (!isObj(c)) return null;
  const o = { x: num(c.x, -20000, 20000), y: num(c.y, -20000, 20000), w: num(c.w, 220, 2000), h: num(c.h, 140, 1600),
    grp: typeof c.grp === 'string' && GID.test(c.grp) ? c.grp : undefined,
    board: typeof c.board === 'string' && BID.test(c.board) ? c.board : undefined,
    dir: str(c.dir, 500), branch: str(c.branch, 120), task: str(c.task, 40), title: str(c.title, 120),
    // a Server-Workspace (Werkraum): its id and project on the platform — the card's console is its terminal there
    ws: typeof c.ws === 'string' && /^ws-[a-f0-9]{10}$/.test(c.ws) ? c.ws : undefined,
    wsProject: typeof c.wsProject === 'string' && /^[a-z0-9][a-z0-9-]{0,80}$/.test(c.wsProject) ? c.wsProject : undefined,
    // another person's agent to read along (Mitverfolgen): its id in the Werkraum
    live: typeof c.live === 'string' && /^[A-Za-z0-9_~-]{1,120}$/.test(c.live) ? c.live : undefined,
    // a role of a workflow switched on as a group (lib/workflow-start.js): the workflow's id and the role's node
    wf: typeof c.wf === 'string' && BID.test(c.wf) ? c.wf : undefined,
    // a delegate's console (lib/delegates.js): the agent that handed it work; role is then the delegate
    dlg: typeof c.dlg === 'string' && BID.test(c.dlg) ? c.dlg : undefined,
    resumeSession: (c.wf || c.dlg) && (typeof c.resumeSession === 'boolean' || (typeof c.resumeSession === 'string' && /^[A-Za-z0-9_-]{8,100}$/.test(c.resumeSession))) ? c.resumeSession : undefined,
    role: typeof c.role === 'string' && /^[A-Za-z0-9_-]{1,64}$/.test(c.role) ? c.role : undefined,
    // the consoles this one leads (a workflow's „leitet“): it may send them work, read their state, hears when one hands off
    leads: Array.isArray(c.leads) && c.leads.length ? [...new Set(c.leads.filter(n => typeof n === 'string' && NAME.test(n)))].slice(0, 20) : undefined };
  for (const k of Object.keys(o)) if (o[k] === undefined) delete o[k];
  return o;
}
const cleanGroups = gs => (Array.isArray(gs) ? gs : []).filter(g => isObj(g) && GID.test(String(g.id)) && str(g.name, 60))
  .slice(0, 40).map(g => ({ id: String(g.id), name: str(g.name, 60) }));

// a link: two consoles, line (only shown) or hand (Übergabe); no link to itself, none twice, no Übergabe in a circle
const KINDS = ['line', 'hand'], WHATS = ['answer', 'files', 'both', 'text'], SENDS = ['type', 'enter'];
// when an Übergabe passes: each (every time the source is done, as before) · handoff (only when it hands off: MCP handoff or a HANDOFF: line)
const WHENS = ['each', 'handoff'];
function cleanLink(l) {
  if (!isObj(l) || !NAME.test(String(l.a)) || !NAME.test(String(l.b)) || l.a === l.b) return null;
  const kind = KINDS.includes(l.kind) ? l.kind : 'line';
  const o = { id: GID.test(String(l.id || '')) ? String(l.id) : '', a: String(l.a), b: String(l.b), kind, label: str(l.label, 60) };
  if (kind === 'hand') { o.what = WHATS.includes(l.what) ? l.what : 'answer'; o.send = SENDS.includes(l.send) ? l.send : 'type'; o.when = WHENS.includes(l.when) ? l.when : 'each'; if (o.what === 'text') o.text = str(l.text, 2000) || '{antwort}'; }
  if (!o.label) delete o.label;
  return o;
}
// would an Übergabe a → b close a circle among the hands already there?
function circles(hands, a, b) {
  const seen = new Set(), todo = [b];
  while (todo.length) { const x = todo.pop(); if (x === a) return true; if (seen.has(x)) continue; seen.add(x); for (const h of hands) if (h.a === x) todo.push(h.b); }
  return false;
}
function cleanLinks(ls) {
  const out = [];
  for (const l of (Array.isArray(ls) ? ls : []).slice(0, 80)) {
    const c = cleanLink(l); if (!c) continue;
    if (out.some(o => o.a === c.a && o.b === c.b)) continue;
    if (c.kind === 'hand' && circles(out.filter(o => o.kind === 'hand'), c.a, c.b)) continue;
    let id = c.id || ('l-' + c.a + '-' + c.b).replace(/[^a-z0-9-]/g, '-').slice(0, 40);
    for (let n = 2; out.some(o => o.id === id); n++) id = id.slice(0, 36) + '-' + n;
    out.push({ ...c, id });
  }
  return out;
}

/** The board of this project: { cards, groups, links } */
function read(root) {
  const b = all()[keyOf(root)] || {};
  const cards = {};
  for (const [k, v] of Object.entries(isObj(b.cards) ? b.cards : {})) { const c = cleanCard(v); if (NAME.test(k) && c) cards[k] = c; }
  return { cards, groups: cleanGroups(b.groups), links: cleanLinks(b.links) };
}

/**
 * What the page sends: the layout (x, y, w, h, grp, board) of its cards and the groups. Folder, branch and task of a card
 * are set by the server only (start, close) — the page cannot point a console at another folder.
 */
function saveLayout(root, { cards = {}, groups, links } = {}) {
  const d = all(), k = keyOf(root), b = read(root);
  if (Array.isArray(groups)) b.groups = cleanGroups(groups);
  if (Array.isArray(links)) b.links = cleanLinks(links);
  const known = new Set(b.groups.map(g => g.id));
  for (const [name, v] of Object.entries(isObj(cards) ? cards : {})) {
    if (!NAME.test(name)) continue;
    const c = cleanCard(v); if (!c) continue;
    const was = b.cards[name] || {};
    b.cards[name] = { ...was, x: c.x ?? was.x, y: c.y ?? was.y, w: c.w ?? was.w, h: c.h ?? was.h };
    if ('board' in v) { if (c.board) b.cards[name].board = c.board; else delete b.cards[name].board; }
    if ('grp' in v) { if (c.grp && known.has(c.grp)) b.cards[name].grp = c.grp; else delete b.cards[name].grp; }
  }
  d[k] = b; write(d);
  return { ok: true, ...b };
}

/** Set fields of one card (the server's own: dir, branch, task, title, grp). */
function set(root, name, patch) {
  if (!NAME.test(name)) return null;
  const d = all(), k = keyOf(root), b = read(root);
  const c = { ...(b.cards[name] || {}) };
  for (const [f, v] of Object.entries(patch || {})) { if (v === undefined || v === null || v === '') delete c[f]; else c[f] = v; }
  b.cards[name] = cleanCard(c) || {};
  d[k] = b; write(d);
  return b.cards[name];
}

/** One more group (or the one with this name): its id. */
function group(root, name) {
  name = str(name, 60);
  if (!name) return '';
  const d = all(), k = keyOf(root), b = read(root);
  const was = b.groups.find(g => g.name.toLowerCase() === name.toLowerCase());
  if (was) return was.id;
  const base = name.toLowerCase().replace(/ä/g, 'ae').replace(/ö/g, 'oe').replace(/ü/g, 'ue').replace(/ß/g, 'ss').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 30) || 'gruppe';
  let id = base;
  for (let n = 2; b.groups.some(g => g.id === id); n++) id = base + '-' + n;
  b.groups.push({ id, name });
  d[k] = b; write(d);
  return id;
}

function drop(root, name) {
  const d = all(), k = keyOf(root), b = read(root);
  if (!b.cards[name] && !b.links.some(l => l.a === name || l.b === name)) return;
  delete b.cards[name];
  // its Verbindungen end with it
  b.links = b.links.filter(l => l.a !== name && l.b !== name);
  d[k] = b; write(d);
}

const card = (root, name) => read(root).cards[name] || null;

/** One more link (or the same pair changed): { ok, link } — refused when it would close a circle of Übergaben. */
function link(root, l) {
  const c = cleanLink(l);
  if (!c) return { ok: false, error: 'link' };
  const d = all(), k = keyOf(root), b = read(root);
  const others = b.links.filter(o => !(o.a === c.a && o.b === c.b));
  if (c.kind === 'hand' && circles(others.filter(o => o.kind === 'hand'), c.a, c.b)) return { ok: false, error: 'circle' };
  b.links = cleanLinks([...others, c]);
  d[k] = b; write(d);
  return { ok: true, link: b.links.find(o => o.a === c.a && o.b === c.b), links: b.links };
}
function unlink(root, id) {
  const d = all(), k = keyOf(root), b = read(root);
  const n = b.links.length;
  b.links = b.links.filter(l => l.id !== id);
  if (b.links.length === n) return { ok: false, error: 'missing' };
  d[k] = b; write(d);
  return { ok: true, links: b.links };
}

module.exports = { read, saveLayout, set, group, drop, card, file, link, unlink, cleanLinks };
