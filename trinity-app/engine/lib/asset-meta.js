'use strict';

const fs   = require('node:fs');
const mkdirp = dir => fs.mkdirSync(dir, { recursive: true });
const path = require('node:path');

const i18n = require('./i18n');

/**
 * What Trinity knows about the assets of one folder (design entwicklung/design/asset-container.html):
 * an ASSETS.md next to them, in git even when the files are not. People and every AI read it.
 *
 *   ---
 *   name: "Kundenfeedback"                  a container: a folder you made, with a sentence what goes in
 *   about: "Screenshots, die Kunden schicken …"
 *   after: ["asset-sharepoint"]             hooks (event "asset abgelegt") that run for what lands here
 *   describe: "agent"                       none | me | agent: who writes the sentence per asset
 *   keep: 0                                 days the local copy stays after an upload (before the type's), "always"
 *   ---
 *   # Kundenfeedback
 *
 *   Screenshots, die Kunden schicken …
 *
 *   <!-- trinity:assets -->
 *   | Asset | Typ | Beschreibung | Aufgabe | Sitzung | Datum |
 *   |---|---|---|---|---|---|
 *   | [login.png](login.png) | image | Feld rot, Meldung fehlt | T-0012 | 7f3a12 | 2026-10-21 14:32 |
 *   | [Logo 2026](https://firma.sharepoint.com/…) | image | … | | | 2026-10-20 |
 *   <!-- /trinity:assets -->
 *
 * A seventh column "Ticket" (the link of the ticket the asset was attached to, by a ticket hook)
 * appears once a row has one; tables without it are read as before. Two more after it, each written
 * once a row has one (the columns before them then come along, empty where nothing is known):
 *
 *   Original   where the asset comes from, a web address (a copy of a claude.ai artifact: its link)
 *   Stufe      a free word for its standing (A, Entwurf, gilt …), up to 40 characters
 *   Tags       words to group assets across folders (website, social …), comma-separated, lower case
 *
 *   | [plan.html](plan.html) | page | … | | | 2026-11-03 | | [claude.ai](https://claude.ai/artifact/Hw…) | B |
 *
 * A row's target is the file (relative to the folder) or a URL: an asset that lies elsewhere.
 * Folders without a name (a task's material/) only keep rows. Not REGISTRY.md: those are written
 * by lib/registry.js from the files alone and nobody edits them; descriptions here are edited.
 */

const FILE = 'ASSETS.md';
const BEGIN = '<!-- trinity:assets -->';
const END = '<!-- /trinity:assets -->';
const DESCRIBE = ['none', 'me', 'agent'];

const line = s => String(s ?? '').replace(/\s+/g, ' ').trim();
const cell = s => line(s).replace(/\|/g, '\\|');
const isUrl = s => /^https?:\/\//i.test(String(s || ''));
// tags: lower-case words joined by "-", no commas or brackets, each once, at most 20 of up to 40 characters
const tagsOf = v => [...new Set((Array.isArray(v) ? v : String(v ?? '').split(','))
  .map(x => line(x).toLowerCase().replace(/^#/, '').replace(/[[\]|,#]/g, '').replace(/\s+/g, '-').slice(0, 40)).filter(Boolean))].slice(0, 20);

// days (0 = at once), "always", or "" (as the type says)
const keepOf = v => { if (v === 'always') return 'always'; if (v === '' || v === null || v === undefined) return ''; const n = Math.floor(+v); return Number.isFinite(n) && n >= 0 ? n : ''; };
function cleanHead(h = {}) {
  return {
    name: line(h.name).slice(0, 80),
    about: line(h.about).slice(0, 600),
    after: (Array.isArray(h.after) ? h.after : []).map(line).filter(x => /^[a-z0-9][a-z0-9-]{0,63}$/.test(x)),
    describe: DESCRIBE.includes(h.describe) ? h.describe : 'none',
    keep: keepOf(h.keep),
  };
}
function cleanRow(r = {}) {
  return {
    target: String(r.target || '').trim(), title: line(r.title), type: line(r.type).toLowerCase(),
    description: line(r.description).slice(0, 600), task: line(r.task), session: line(r.session).slice(0, 12), date: line(r.date),
    ticket: /^https?:\/\/\S+$/i.test(line(r.ticket)) ? line(r.ticket) : '',
    ticketName: line(r.ticketName).replace(/[[\]|]/g, '').slice(0, 40),   // what people call it (#4411); else from the link
    source: /^https?:\/\/\S+$/i.test(line(r.source)) ? line(r.source) : '',   // the original (a web address only)
    level: line(r.level).replace(/[[\]|]/g, '').slice(0, 40),
    tags: tagsOf(r.tags),
  };
}

// the host of an original's address, as its label in the table ("claude.ai")
const hostOf = u => { try { return new URL(u).hostname.replace(/^www\./, '') || 'Original'; } catch { return 'Original'; } };
// "#4411" for a ticket link: the last number in it
const ticketLabel = u => { const m = /(\d+)\D*$/.exec(String(u)); return m ? '#' + m[1] : 'Ticket'; };
const splitRow = l => l.replace(/^\s*\|/, '').replace(/\|\s*$/, '').split(/(?<!\\)\|/).map(c => c.trim().replace(/\\\|/g, '|'));

/** → { head, rows, notes (what a person wrote outside Trinity's part), exists } */
function parse(src) {
  const text = String(src || '').replace(/^﻿/, '').replace(/\r\n/g, '\n');
  const m = /^---\n([\s\S]*?)\n---\n?/.exec(text);
  const head = {};
  if (m) for (const l of m[1].split('\n')) {
    const kv = /^([\w-]+):\s*(.*)$/.exec(l);
    if (kv) { try { head[kv[1]] = JSON.parse(kv[2]); } catch { head[kv[1]] = kv[2]; } }
  }
  const rest = m ? text.slice(m[0].length) : text;
  const b = rest.indexOf(BEGIN), e = rest.indexOf(END);
  const rows = [];
  if (b >= 0 && e > b) {
    for (const l of rest.slice(b + BEGIN.length, e).split('\n')) {
      if (!/^\s*\|/.test(l) || /^\s*\|\s*-/.test(l)) continue;
      const c = splitRow(l);
      const lm = /^\[([^\]]*)\]\(([^)\s]+)\)$/.exec(c[0] || '');
      if (!lm) continue;   // the header row
      const tk = /^\[([^\]]*)\]\((https?:\/\/[^)\s]+)\)$/.exec(c[6] || '');
      // the original: [label](url), <url> or the bare address
      const src = /^\[[^\]]*\]\((https?:\/\/[^)\s]+)\)$/.exec(c[7] || '') || /^<?(https?:\/\/[^>\s]+)>?$/.exec(c[7] || '');
      rows.push(cleanRow({ title: lm[1], target: decodeURI(lm[2]), type: c[1], description: c[2], task: c[3], session: c[4], date: c[5], ticket: tk ? tk[2] : c[6], ticketName: tk ? tk[1] : '',
        source: src ? src[1] : '', level: c[8], tags: c[9] }));
    }
  }
  // a person's notes: what follows Trinity's part (the heading and the sentence are Trinity's)
  const notes = e >= 0 ? rest.slice(e + END.length).trim() : '';
  return { head: cleanHead(head), rows, notes };
}

function render(root, { head, rows, notes }) {
  const t = i18n.forProject(root), h = cleanHead(head);
  const out = [];
  if (h.name || h.about || h.after.length || h.describe !== 'none' || h.keep !== '') {
    out.push('---');
    for (const k of ['name', 'about', 'after', 'describe']) out.push(`${k}: ${JSON.stringify(h[k])}`);
    if (h.keep !== '') out.push(`keep: ${JSON.stringify(h.keep)}`);
    out.push('---', '');
  }
  out.push(`# ${h.name || t('am.title')}`, '');
  if (h.about) out.push(h.about, '');
  out.push(t('am.intro'), '', BEGIN);
  const all = rows.map(cleanRow).filter(x => x.target);
  // the optional columns in their order; each one that a row needs brings the ones before it
  const extra = all.some(r => r.tags.length) ? 4 : all.some(r => r.level) ? 3 : all.some(r => r.source) ? 2 : all.some(r => r.ticket) ? 1 : 0;
  const heads = ['am.col.ticket', 'am.col.source', 'am.col.level', 'am.col.tags'].slice(0, extra).map(k => ` ${t(k)} |`).join('');
  out.push(`| ${t('am.col.asset')} | ${t('am.col.type')} | ${t('am.col.desc')} | ${t('am.col.task')} | ${t('am.col.session')} | ${t('am.col.date')} |${heads}`, '|---|---|---|---|---|---|' + '---|'.repeat(extra));
  for (const r of all) {
    const target = isUrl(r.target) ? r.target : encodeURI(r.target);
    const cells = [r.ticket ? `[${r.ticketName || ticketLabel(r.ticket)}](${r.ticket})` : '', r.source ? `[${hostOf(r.source)}](${r.source})` : '', cell(r.level), cell(r.tags.join(', '))]
      .slice(0, extra).map(c => ` ${c} |`).join('');
    out.push(`| [${(r.title || path.basename(r.target)).replace(/[[\]|]/g, ' ').trim()}](${target}) | ${cell(r.type)} | ${cell(r.description)} | ${cell(r.task)} | ${cell(r.session)} | ${cell(r.date)} |${cells}`);
  }
  out.push(END, '');
  if (notes && notes.trim()) out.push(notes.trim(), '');
  return out.join('\n');
}

const fileIn = dir => path.join(dir, FILE);
/** The folder's ASSETS.md, read (empty when there is none). */
function read(dir) {
  try { return { ...parse(fs.readFileSync(fileIn(dir), 'utf8')), exists: true }; }
  catch { return { head: cleanHead(), rows: [], notes: '', exists: false }; }
}
function write(root, dir, data) {
  mkdirp(dir);
  const f = fileIn(dir), text = render(root, data);
  let cur = null; try { cur = fs.readFileSync(f, 'utf8'); } catch { /* new */ }
  if (cur !== text) fs.writeFileSync(f, text, 'utf8');
  return f;
}

/** Add or change one row (by its target); the head stays. → the file */
function upsert(root, dir, row) {
  const d = read(dir), r = cleanRow(row);
  const i = d.rows.findIndex(x => x.target === r.target);
  // an empty value keeps what the row says; tags change only when the row brings some (setTags replaces them)
  if (i >= 0) d.rows[i] = { ...d.rows[i], ...Object.fromEntries(Object.entries(r).filter(([, v]) => v !== '' && !(Array.isArray(v) && !v.length))) };
  else d.rows.push(r);
  return write(root, dir, d);
}
/** Set the tags of one row (by its target), all at once; [] takes them away. → the file, or null when there is no such row */
function setTags(root, dir, target, tags) {
  const d = read(dir);
  const i = d.rows.findIndex(x => x.target === target);
  if (i < 0) return null;
  d.rows[i] = { ...d.rows[i], tags: tagsOf(tags) };
  return write(root, dir, d);
}
/** Take a row out (by its target). → { file, row } (row null when there was none) */
function take(root, dir, target) {
  const d = read(dir);
  const i = d.rows.findIndex(x => x.target === target);
  if (i < 0) return { file: null, row: null };
  const [row] = d.rows.splice(i, 1);
  const empty = !d.rows.length && !d.head.name && !d.notes;
  if (empty) { try { fs.unlinkSync(fileIn(dir)); } catch { /* gone */ } return { file: fileIn(dir), row }; }
  return { file: write(root, dir, d), row };
}
function setHead(root, dir, head) {
  const d = read(dir);
  d.head = cleanHead({ ...d.head, ...head });
  return write(root, dir, d);
}

module.exports = { FILE, BEGIN, END, DESCRIBE, parse, render, read, write, upsert, setTags, take, setHead, isUrl, cleanHead, tagsOf };
