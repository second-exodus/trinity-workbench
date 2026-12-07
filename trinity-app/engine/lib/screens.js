'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { parseFrontmatterText } = require('./skill-frontmatter');
const anleitungen = require('./guides');

/**
 * Bildschirme: one page per screen or tab of Workbench, Internal and Community — what you see there and what you can
 * do there. The same file is the page on the website (Docs › Workbench › Agents), the help in the app and the
 * answer over MCP; its actions are the script of the screen's video (the app is replayed, like the guides).
 * A task that has a guide links to it: the guide's steps are the "Schritt für Schritt" and its video the clip.
 *
 *   trinity-app/docs/bildschirme/
 *   └── workbench/
 *       ├── agents.md           ← source, German
 *       └── agents.en.md        ← translation: same items, actions and links, only the text differs
 *
 *   ---
 *   name: Agents
 *   gruppe: brain                 workbench: oben, brain, memory · internal: firma, projekt, ich, admin ·
 *                                 community: finden, mitmachen, ich
 *   reihe: 6                      order inside the group, as in the app
 *   oeffnen: nav.agents           where the screen opens (picture and video)
 *   oeffentlich: ja
 *   ---
 *   One or two sentences: what the screen is for.
 *
 *   ## Was du hier siehst                       (required) numbered, a picture with the same numbers
 *   1. **Läufe**: Was im Hintergrund läuft. {zeige: agents.tab.runs}
 *
 *   ## Was du hier machen kannst                (required) one item per task, → a guide when there is one
 *   - **Einen Agent anlegen**: Das Plus neben der Suche. → agent-anlegen
 *
 *   ## Gut zu wissen                            (optional) items
 *   ## Wenn es nicht klappt                     (optional) table: Du siehst | Was es heißt | Was du tust
 *   ## Weiter                                   (optional) related pages: workbench/skills, internal/runner …
 *
 * The headings are written in the file's language (HEADS); actions are those of the guides (guides.js).
 */

const DIR = path.resolve(__dirname, '..', '..', 'docs', 'bildschirme');
const SOURCE_LANG = 'de';
const GRUPPEN = {
  workbench: ['oben', 'brain', 'memory'],
  internal: ['firma', 'projekt', 'ich', 'admin'],
  community: ['finden', 'mitmachen', 'ich'],
};
const PRODUKTE = Object.keys(GRUPPEN);
const HEADS = {
  sehen: ['Was du hier siehst', 'What you see here'],
  tun: ['Was du hier machen kannst', 'What you can do here'],
  wissen: ['Gut zu wissen', 'Good to know'],
  fehler: ['Wenn es nicht klappt', 'When it does not work'],
  weiter: ['Weiter', 'Next'],
};
const ID = /^[a-z0-9][a-z0-9-]*$/;
const REF = /^([a-z]+)\/([a-z0-9][a-z0-9-]*)$/;

const sectionOf = title => Object.keys(HEADS).find(k => HEADS[k].some(h => h.toLowerCase() === title.toLowerCase())) || null;

function actionsOf(text, where, fehler) {
  const aktionen = [];
  for (const m of String(text).matchAll(anleitungen.ACTION)) {
    const a = anleitungen.parseAction(m[1], m[2]);
    if (a.error) fehler.push(`${where}: ${a.error}`); else aktionen.push(a);
  }
  return { text: String(text).replace(anleitungen.ACTION, '').replace(/\s+/g, ' ').trim(), aktionen };
}
// "**Name**: text" → { name, text }
function named(line) {
  const m = line.match(/^\*\*(.+?)\*\*\s*[:：]?\s*(.*)$/);
  return m ? { name: m[1].trim(), text: m[2].trim() } : { name: '', text: line.trim() };
}

/** Text of one page → { meta, satz, sehen, tun, wissen, fehlerTabelle, weiter, fehler: [] }. */
function parse(text) {
  const { meta, body } = parseFrontmatterText(String(text || ''));
  const fehler = [];
  const parts = { intro: [] };
  let cur = 'intro';
  for (const raw of body.split(/\r?\n/)) {
    const head = raw.match(/^##\s+(.+)$/);
    if (head) {
      cur = sectionOf(head[1].trim());
      if (!cur) { fehler.push(`unbekannte Überschrift „${head[1].trim()}“`); cur = '_'; }
      else if (parts[cur]) fehler.push(`„${head[1].trim()}“ steht zweimal`);
      parts[cur] = parts[cur] || [];
      continue;
    }
    (parts[cur] = parts[cur] || []).push(raw);
  }
  // items: a line starting with "1." or "-", continued by indented lines
  const items = (lines, numbered) => {
    const out = [];
    let it = null;
    for (const raw of lines || []) {
      const m = numbered ? raw.match(/^\s*\d+\.\s+(.*)$/) : raw.match(/^\s*[-*]\s+(.*)$/);
      if (m) { it = [m[1]]; out.push(it); continue; }
      if (it && /^\s+\S/.test(raw)) { it.push(raw.trim()); continue; }
      if (raw.trim()) it = null;
    }
    return out.map(l => l.join(' '));
  };
  const satz = (parts.intro || []).join('\n').trim().replace(/\s*\n\s*/g, ' ');
  const sehen = items(parts.sehen, true).map((line, i) => {
    const n = named(line);
    const a = actionsOf(n.text, `Was du hier siehst ${i + 1}`, fehler);
    if (!n.name) fehler.push(`Was du hier siehst ${i + 1}: Name fehlt (**Name**: …)`);
    if (!a.text) fehler.push(`Was du hier siehst ${i + 1}: Text fehlt`);
    return { name: n.name, text: a.text, aktionen: a.aktionen };
  });
  const tun = items(parts.tun, false).map((line, i) => {
    const arrow = line.match(/^(.*?)\s*→\s*([a-z0-9][a-z0-9-]*)\s*$/);
    const n = named(arrow ? arrow[1] : line);
    if (!n.name) fehler.push(`Was du hier machen kannst ${i + 1}: Titel fehlt (**Titel**: …)`);
    if (!n.text) fehler.push(`Was du hier machen kannst ${i + 1}: Text fehlt`);
    return { titel: n.name, text: n.text, anleitung: arrow ? arrow[2] : null };
  });
  const wissen = items(parts.wissen, false);
  const fehlerTabelle = (parts.fehler || []).filter(l => /^\s*\|/.test(l)).map(l => l.trim().replace(/^\||\|$/g, '').split('|').map(c => c.trim()))
    .filter(c => !c.every(x => /^:?-{3,}:?$/.test(x))).slice(1)
    .map((c, i) => {
      if (c.length !== 3) fehler.push(`Wenn es nicht klappt, Zeile ${i + 1}: drei Spalten (Du siehst | Was es heißt | Was du tust)`);
      return { siehst: c[0] || '', heisst: c[1] || '', tust: c[2] || '' };
    });
  const weiter = (parts.weiter || []).join(' ').split(/[,\s]+/).map(s => s.replace(/^[-*]$/, '').trim()).filter(Boolean);
  weiter.forEach(r => { if (!REF.test(r)) fehler.push(`Weiter: „${r}“ ist kein Verweis (produkt/name)`); });
  if (!meta.name) fehler.push('name fehlt');
  if (!meta.gruppe) fehler.push('gruppe fehlt');
  if (!meta.oeffnen) fehler.push('oeffnen fehlt');
  if (!satz) fehler.push('der Satz oben fehlt, wofür der Bildschirm da ist');
  if (!parts.sehen) fehler.push('„Was du hier siehst“ fehlt');
  else if (!sehen.length) fehler.push('„Was du hier siehst“ hat keine Punkte (1. …)');
  if (!parts.tun) fehler.push('„Was du hier machen kannst“ fehlt');
  else if (!tun.length) fehler.push('„Was du hier machen kannst“ hat keine Punkte (- …)');
  return { meta, satz, sehen, tun, wissen, fehlerTabelle, weiter, fehler };
}

function pages(dir) {
  return PRODUKTE.flatMap(produkt => {
    let names;
    try { names = fs.readdirSync(path.join(dir, produkt)); } catch { return []; }
    return names.flatMap(f => {
      const m = f.match(/^(.+?)(?:\.([a-z]{2}))?\.md$/);
      return m && f !== 'README.md' ? [{ produkt, id: m[1], lang: m[2] || SOURCE_LANG, file: f }] : [];
    });
  });
}
function read(dir, produkt, id, lang) {
  const file = path.join(dir, produkt, lang === SOURCE_LANG ? `${id}.md` : `${id}.${lang}.md`);
  try { return fs.readFileSync(file, 'utf8'); } catch { return null; }
}
const splitRef = ref => { const m = String(ref || '').match(REF); return m && PRODUKTE.includes(m[1]) ? { produkt: m[1], id: m[2] } : null; };

function shape(produkt, id, lang, p) {
  return {
    ref: `${produkt}/${id}`, produkt, id, sprache: lang, name: p.meta.name || '', gruppe: p.meta.gruppe || '',
    reihe: Number(p.meta.reihe) || 0, oeffnen: p.meta.oeffnen || '',
    oeffentlich: /^(ja|yes|true)$/i.test(String(p.meta.oeffentlich || '')),
    satz: p.satz, sehen: p.sehen, tun: p.tun, wissen: p.wissen, fehler: p.fehlerTabelle, weiter: p.weiter,
  };
}

/** One page ("workbench/agents") in a language; the first of `fallback` that exists stands in for a missing one. */
function get(ref, { dir = DIR, lang = SOURCE_LANG, fallback = [SOURCE_LANG] } = {}) {
  const r = splitRef(ref);
  if (!r) return null;
  for (const l of [lang, ...fallback]) {
    const text = read(dir, r.produkt, r.id, l);
    if (text != null) return shape(r.produkt, r.id, l, parse(text));
  }
  return null;
}

const order = p => [PRODUKTE.indexOf(p.produkt), (GRUPPEN[p.produkt] || []).indexOf(p.gruppe), p.reihe, p.id];
function cmp(a, b) { const x = order(a), y = order(b); for (let i = 0; i < x.length; i++) { if (x[i] < y[i]) return -1; if (x[i] > y[i]) return 1; } return 0; }

/** All pages (summary), in the order of the app: product, group, row. */
function list({ dir = DIR, lang = SOURCE_LANG, fallback, onlyPublic = false, produkt } = {}) {
  const refs = [...new Set(pages(dir).filter(x => !produkt || x.produkt === produkt).map(x => `${x.produkt}/${x.id}`))];
  return refs.map(ref => get(ref, { dir, lang, fallback })).filter(Boolean)
    .filter(g => !onlyPublic || g.oeffentlich).sort(cmp)
    .map(g => ({ ref: g.ref, produkt: g.produkt, id: g.id, sprache: g.sprache, name: g.name, gruppe: g.gruppe, reihe: g.reihe, satz: g.satz, oeffentlich: g.oeffentlich }));
}

/** Pages that match the words of a question, best first; the name, the sentence and the error table weigh most. */
function search(q, opts = {}) {
  const words = String(q || '').toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(w => w.length > 2);
  if (!words.length) return [];
  return list(opts).map(s => {
    const g = get(s.ref, opts);
    const head = `${g.name} ${g.satz} ${g.fehler.map(f => f.siehst).join(' ')}`.toLowerCase();
    const body = [...g.sehen.map(x => `${x.name} ${x.text}`), ...g.tun.map(x => `${x.titel} ${x.text}`), ...g.wissen, ...g.fehler.map(f => `${f.heisst} ${f.tust}`)].join(' ').toLowerCase();
    const score = words.reduce((n, w) => n + (head.includes(w) ? 3 : 0) + (body.includes(w) ? 1 : 0), 0);
    return { ...s, score };
  }).filter(s => s.score > 0).sort((a, b) => b.score - a.score || a.ref.localeCompare(b.ref));
}

// what a translation must keep from its source
function skeleton(p) {
  return {
    sehen: p.sehen.map(s => s.aktionen.map(a => `${a.art}:${a.ziel || a.ms}`).join(' ')),
    tun: p.tun.map(t => t.anleitung || ''),
    wissen: p.wissen.length, fehler: p.fehlerTabelle.length, weiter: p.weiter.join(','),
  };
}

/** Problems in the folder: format errors, wrong groups, and translations that differ from their source. */
function check({ dir = DIR } = {}) {
  const problems = [];
  for (const { produkt, id, lang, file } of pages(dir)) {
    const where = `${produkt}/${file}`;
    if (!ID.test(id)) { problems.push(`${where}: Name nur aus kleinen Buchstaben, Ziffern und Bindestrichen`); continue; }
    const p = parse(read(dir, produkt, id, lang));
    p.fehler.forEach(f => problems.push(`${where}: ${f}`));
    if (p.meta.gruppe && !GRUPPEN[produkt].includes(p.meta.gruppe)) problems.push(`${where}: gruppe „${p.meta.gruppe}“ gibt es bei ${produkt} nicht (${GRUPPEN[produkt].join(', ')})`);
    if (lang === SOURCE_LANG) continue;
    const srcText = read(dir, produkt, id, SOURCE_LANG);
    if (srcText == null) { problems.push(`${where}: Übersetzung ohne ${id}.md`); continue; }
    const src = parse(srcText);
    const a = skeleton(src), b = skeleton(p);
    if (a.sehen.length !== b.sehen.length) problems.push(`${where}: „Was du hier siehst“ hat ${b.sehen.length} Punkte, ${id}.md ${a.sehen.length}`);
    else a.sehen.forEach((x, i) => { if (x !== b.sehen[i]) problems.push(`${where}: Punkt ${i + 1} unter „Was du hier siehst“ hat andere Aktionen als ${id}.md`); });
    if (a.tun.join('|') !== b.tun.join('|')) problems.push(`${where}: „Was du hier machen kannst“ hat andere Punkte oder Anleitungen als ${id}.md`);
    for (const k of ['wissen', 'fehler', 'weiter']) if (a[k] !== b[k]) problems.push(`${where}: ${k} weicht von ${id}.md ab`);
    for (const k of ['gruppe', 'reihe', 'oeffnen', 'oeffentlich']) if (String(src.meta[k] || '') !== String(p.meta[k] || '')) problems.push(`${where}: ${k} weicht von ${id}.md ab`);
  }
  return problems;
}

/** What is still missing (no error, a to-do): tasks without a guide, links to guides or pages that do not exist yet. */
function luecken({ dir = DIR, anleitungenDir = anleitungen.DIR } = {}) {
  const known = new Set(pages(dir).filter(x => x.lang === SOURCE_LANG).map(x => `${x.produkt}/${x.id}`));
  const guides = new Set(anleitungen.list({ dir: anleitungenDir }).map(g => g.id));
  const out = [];
  for (const ref of [...known].sort()) {
    const g = get(ref, { dir });
    g.tun.forEach(t => {
      if (!t.anleitung) out.push(`${ref}: „${t.titel}“ hat noch keine Anleitung`);
      else if (!guides.has(t.anleitung)) out.push(`${ref}: Anleitung „${t.anleitung}“ gibt es noch nicht`);
    });
    g.weiter.forEach(w => { if (!known.has(w)) out.push(`${ref}: Weiter „${w}“ gibt es noch nicht`); });
  }
  return out;
}

module.exports = { DIR, SOURCE_LANG, PRODUKTE, GRUPPEN, HEADS, parse, get, list, search, check, luecken };
