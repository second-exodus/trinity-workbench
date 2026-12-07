'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { parseFrontmatterText } = require('./skill-frontmatter');

/**
 * Anleitungen: "Du willst … → so machst du es", one Markdown file per guide. The same file is the text in the
 * app, the page on the website, the answer over MCP and the script of the video (the app is replayed: the
 * pointer moves, clicks and types; labels come from the app's locales, so the video runs in every language).
 *
 *   trinity-app/docs/anleitungen/
 *   ├── aufgabe-anlegen.md        ← source, German
 *   └── aufgabe-anlegen.en.md     ← translation: same steps and actions, only the text differs
 *
 *   ---
 *   frage: Du willst etwas festhalten, das erledigt werden soll
 *   bereich: memory/aufgaben
 *   oeffentlich: ja
 *   ---
 *   1. Links unter Memory auf „Aufgaben“. {klick: nav.tasks}
 *   2. Eintragen, was gemacht werden soll.
 *      {tippe: tasks.new.title "Login-Fehler auf dem Handy beheben"}
 *
 *   ## Was dann passiert
 *   …
 *
 * Actions (language independent, except the text of tippe):
 *   {klick: ziel}            pointer moves there and clicks
 *   {tippe: ziel "text"}     pointer clicks into the field and types
 *   {waehle: ziel "wert"}    picks a value (the id, not the label, so it is the same in every language)
 *   {zeige: ziel}            pointer rests there
 *   {warte: 800}             pause in ms
 * "ziel" names a place in the app (data-anleitung="…" on the element).
 */

const DIR = path.resolve(__dirname, '..', '..', 'docs', 'anleitungen');
const SOURCE_LANG = 'de';
const ACTIONS = ['klick', 'tippe', 'waehle', 'zeige', 'warte'];
const ACTION = /\{(\w+):\s*([^}]*)\}/g;
const ID = /^[a-z0-9][a-z0-9-]*$/;

function parseAction(kind, arg) {
  if (!ACTIONS.includes(kind)) return { error: `unbekannte Aktion „${kind}“` };
  if (kind === 'warte') {
    const ms = Number(arg.trim());
    return Number.isFinite(ms) && ms >= 0 ? { art: kind, ms } : { error: `warte braucht Millisekunden, nicht „${arg.trim()}“` };
  }
  const m = arg.trim().match(/^([\w.-]+)(?:\s+"([^"]*)")?$/);
  if (!m) return { error: `„{${kind}: ${arg.trim()}}“ ist kein Ziel` };
  if ((kind === 'tippe' || kind === 'waehle') && m[2] === undefined) return { error: `${kind} braucht einen Text in Anführungszeichen` };
  if ((kind === 'klick' || kind === 'zeige') && m[2] !== undefined) return { error: `${kind} nimmt keinen Text` };
  return m[2] === undefined ? { art: kind, ziel: m[1] } : { art: kind, ziel: m[1], text: m[2] };
}

/** Text of one guide → { meta, schritte: [{ text, aktionen }], danach: { titel, text }, fehler: [] }. */
function parse(text) {
  const { meta, body } = parseFrontmatterText(String(text || ''));
  const fehler = [];
  const schritte = [];
  let danach = null;
  let cur = null;
  for (const raw of body.split(/\r?\n/)) {
    const head = raw.match(/^##\s+(.+)$/);
    if (head) { danach = { titel: head[1].trim(), text: '' }; cur = null; continue; }
    if (danach) { danach.text += raw + '\n'; continue; }
    const num = raw.match(/^\s*(\d+)\.\s+(.*)$/);
    if (num) { cur = { lines: [num[2]] }; schritte.push(cur); continue; }
    if (cur && /^\s+\S/.test(raw)) { cur.lines.push(raw.trim()); continue; }
    if (raw.trim()) cur = null;
  }
  const out = schritte.map((s, i) => {
    const all = s.lines.join(' ');
    const aktionen = [];
    for (const m of all.matchAll(ACTION)) {
      const a = parseAction(m[1], m[2]);
      if (a.error) fehler.push(`Schritt ${i + 1}: ${a.error}`); else aktionen.push(a);
    }
    return { text: all.replace(ACTION, '').replace(/\s+/g, ' ').trim(), aktionen };
  });
  if (danach) danach.text = danach.text.trim();
  if (!meta.frage) fehler.push('frage fehlt');
  if (!meta.bereich) fehler.push('bereich fehlt');
  if (!out.length) fehler.push('keine Schritte (1. …)');
  out.forEach((s, i) => { if (!s.text) fehler.push(`Schritt ${i + 1}: Text fehlt`); });
  return { meta, schritte: out, danach, fehler };
}

function files(dir) {
  try { return fs.readdirSync(dir).filter(f => f.endsWith('.md') && f !== 'README.md' && f !== 'REGISTRY.md'); } catch { return []; }
}
function split(file) {
  const m = file.match(/^(.+?)(?:\.([a-z]{2}))?\.md$/);
  return { id: m[1], lang: m[2] || SOURCE_LANG };
}
function read(dir, id, lang) {
  const file = path.join(dir, lang === SOURCE_LANG ? `${id}.md` : `${id}.${lang}.md`);
  try { return fs.readFileSync(file, 'utf8'); } catch { return null; }
}

function shape(id, lang, p) {
  return {
    id, sprache: lang, frage: p.meta.frage || '', bereich: p.meta.bereich || '',
    oeffentlich: /^(ja|yes|true)$/i.test(String(p.meta.oeffentlich || '')),
    // "video: aus": no recording (e.g. while the real way needs an AI the recording cannot call); the steps stay
    video: !/^(aus|nein|off|no|false)$/i.test(String(p.meta.video || '')),
    schritte: p.schritte, danach: p.danach
  };
}

/** One guide in a language; falls back to the German source when the translation is missing. */
function get(id, { dir = DIR, lang = SOURCE_LANG } = {}) {
  if (!ID.test(String(id || ''))) return null;
  let text = read(dir, id, lang), used = lang;
  if (text == null) { text = read(dir, id, SOURCE_LANG); used = SOURCE_LANG; }
  if (text == null) return null;
  return shape(id, used, parse(text));
}

/** All guides (summary), in the asked language where a translation exists. onlyPublic: only oeffentlich: ja. */
function list({ dir = DIR, lang = SOURCE_LANG, onlyPublic = false } = {}) {
  const ids = [...new Set(files(dir).map(f => split(f).id))].sort();
  return ids.map(id => get(id, { dir, lang })).filter(Boolean)
    .filter(g => !onlyPublic || g.oeffentlich)
    .map(g => ({ id: g.id, sprache: g.sprache, frage: g.frage, bereich: g.bereich, oeffentlich: g.oeffentlich, video: g.video, schritte: g.schritte.length }));
}

/** Guides that match the words of a question, best first. */
function search(q, opts = {}) {
  const words = String(q || '').toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(w => w.length > 2);
  if (!words.length) return [];
  return list(opts).map(s => {
    const g = get(s.id, opts);
    const head = `${g.frage} ${g.bereich}`.toLowerCase();
    const body = g.schritte.map(x => x.text).join(' ').toLowerCase();
    const score = words.reduce((n, w) => n + (head.includes(w) ? 3 : 0) + (body.includes(w) ? 1 : 0), 0);
    return { ...s, score };
  }).filter(s => s.score > 0).sort((a, b) => b.score - a.score || a.id.localeCompare(b.id));
}

/** The actions without the typed text, so source and translation can be compared. */
function skeleton(p) {
  return p.schritte.map(s => s.aktionen.map(a => a.art === 'tippe' ? `tippe:${a.ziel}` : a.art === 'warte' ? 'warte' : `${a.art}:${a.ziel}${a.text != null ? '=' + a.text : ''}`).join(' '));
}

/** Problems in the folder: parse errors, and translations whose steps or actions differ from the source. */
function check({ dir = DIR } = {}) {
  const problems = [];
  const all = files(dir).map(split);
  for (const { id, lang } of all) {
    const where = lang === SOURCE_LANG ? `${id}.md` : `${id}.${lang}.md`;
    if (!ID.test(id)) { problems.push(`${where}: Name nur aus kleinen Buchstaben, Ziffern und Bindestrichen`); continue; }
    const p = parse(read(dir, id, lang));
    p.fehler.forEach(f => problems.push(`${where}: ${f}`));
    if (lang === SOURCE_LANG) continue;
    const srcText = read(dir, id, SOURCE_LANG);
    if (srcText == null) { problems.push(`${where}: Übersetzung ohne ${id}.md`); continue; }
    const src = parse(srcText);
    if (src.schritte.length !== p.schritte.length) { problems.push(`${where}: ${p.schritte.length} Schritte, ${id}.md hat ${src.schritte.length}`); continue; }
    const a = skeleton(src), b = skeleton(p);
    a.forEach((x, i) => { if (x !== b[i]) problems.push(`${where}: Schritt ${i + 1} hat andere Aktionen als ${id}.md`); });
    for (const k of ['bereich', 'oeffentlich', 'video']) if ((src.meta[k] || '') !== (p.meta[k] || '')) problems.push(`${where}: ${k} weicht von ${id}.md ab`);
  }
  return problems;
}

module.exports = { DIR, SOURCE_LANG, ACTIONS, ACTION, parseAction, parse, get, list, search, check };
