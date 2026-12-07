'use strict';

const flows = require('./flows.js');
const uses = require('./uses');
const { RESERVED } = require('./field-templates');

/**
 * A document made of fields (a module's MODULE.md, the project description's PROJECT.md):
 *
 *   ---
 *   name: "Engine"
 *   description: "…"
 *   template: "standard"
 *   status: "aktiv"            ← choice, paths, modules and file fields: one JSON value per line
 *   local: [ …own fields… ]
 *   ---
 *
 *   # Engine
 *
 *   …description…
 *
 *   …intro (optional): more text before the first section…
 *
 *   ## Technik                   ← text and section fields; list fields as tables
 *
 * Sections no field knows are kept as they are ("extra"). doc(templates) binds the functions
 * to a template store (engine/lib/field-templates.js).
 *
 * Nothing is dropped when the text is read: render(parse(text)) gives every line of it back.
 *   intro          text between the title (and the description under it) and the first "##" → data.intro
 *   notes          text above or below a list field's table ("Quelle: …" under it) → data.notes[id] = { above, below }
 *   cols           table columns the template does not know → data.cols[id] (their headers), written after its own;
 *                  a header that names a column of the template is read by name (another order, a column left out),
 *                  any other by its place (a renamed column keeps its values)
 *   head lines     a line in the head no field knows stays in data.values and is written back in the head
 *   a section twice, a section no field knows → data.extra, as it is
 * A list field's column the template marks optional (field.optional: [column names], e.g. "Quelle" in Entscheidungen)
 * is left out of the table while no row has a value in it — an older table without it stays as it was.
 *
 * Fields are written in their template's order, own fields after them. A field with `after: "<field id>"` (an own
 * field, or one of a template) stands right after that field instead (ordered below).
 *
 * name (NAME_MAX) and description (DESC_MAX) are one line each. A longer one is kept whole, never cut: parse() then
 * sets data.tooLong = [{ field, max, was }], and the callers (module save, project-docs save, the puzzles' plan for the
 * AI) pass it on as a warning — cards, lists and the platform show only the start.
 */
const DESC_MAX = 1000;
const NAME_MAX = 80;

const line = s => String(s ?? '').replace(/\s+/g, ' ').trim();
const has = v => (Array.isArray(v) ? v.length > 0 : v !== undefined && v !== null && String(v).trim() !== '');
const norm = s => line(s).toLowerCase();
const SEP = /^:?-{2,}:?$/;

/**
 * The fields in the order they are written: the given order (the template's, then the own ones), a field with
 * `after: "<field id>"` right behind that field; several after the same one keep their order among themselves.
 */
function ordered(fields) {
  const ids = new Set(fields.map(f => f.id));
  const moved = f => !!f.after && f.after !== f.id && ids.has(f.after);
  const seen = new Set(), out = [];
  const place = f => {
    seen.add(f.id); out.push(f);
    for (const g of fields) if (moved(g) && g.after === f.id && !seen.has(g.id)) place(g);
  };
  for (const f of fields) if (!moved(f) && !seen.has(f.id)) place(f);
  // a ring (a after b, b after a) has no start: its fields stay in their order, at the end
  for (const f of fields) if (!seen.has(f.id)) place(f);
  return out;
}

function doc(templates) {
  const cell = s => String(s ?? '').replace(/\r?\n/g, ' ').replace(/\|/g, '\\|').trim();
  const uncell = s => s.replace(/\\\|/g, '|').trim();
  const splitRow = l => l.trim().replace(/^\|/, '').replace(/\|$/, '').split(/(?<!\\)\|/).map(uncell);

  /** The fields of a module: its template's, then its own. */
  function fieldsFor(root, data) {
    const t = templates.get(root, data.template);
    const own = templates.clean({ groups: [{ fields: data.local || [] }] }).groups[0].fields;
    const ids = new Set(templates.fieldsOf(t).map(x => x.id));
    return { template: t, fields: [...templates.fieldsOf(t), ...own.filter(x => !ids.has(x.id))], local: own };
  }

  /** A list field's section → its rows (in the template's columns), the text around the table, unknown columns. */
  function readTable(fld, text) {
    const ls = text.split('\n');
    const isRow = l => /^\s*\|/.test(l);
    const first = ls.findIndex(isRow);
    if (first < 0) return { rows: [], above: text.trim(), below: '', extra: [] };
    const table = [], rest = [];
    for (const l of ls.slice(first)) (isRow(l) ? table : rest).push(l);
    const cells = table.map(splitRow);
    const header = cells[0];
    const body = cells.slice(1).filter(r => !r.every(c => SEP.test(c)));
    const cols = fld.columns || [];
    const optional = new Set((fld.optional || []).map(norm));
    const width = Math.max(header.length, ...body.map(r => r.length));
    const map = [], extra = [], claimed = new Set();
    // a header that names a column of the template: that column, wherever it stands
    header.forEach((h, i) => { const k = cols.findIndex(c => norm(c) === norm(h)); if (k >= 0 && !claimed.has(k)) { map[i] = k; claimed.add(k); } });
    for (let i = 0; i < width; i++) {
      if (map[i] !== undefined) continue;
      // any other keeps its place (a renamed column keeps its values) unless another header names that column; an
      // unknown header never takes an optional column ("Geprüft" is no "Quelle"), a cell without a header may
      const named = i < header.length && line(header[i]) !== '';
      if (i < cols.length && !claimed.has(i) && !(named && optional.has(norm(cols[i])))) { map[i] = i; claimed.add(i); }
      else { map[i] = cols.length + extra.length; extra.push(i < header.length ? header[i] : ''); }
    }
    const rows = body.map(r => { const o = []; r.forEach((c, i) => { o[map[i]] = c; }); return Array.from(o, c => c ?? ''); });
    return { rows, above: ls.slice(0, first).join('\n').trim(), below: rest.join('\n').trim(), extra };
  }

  /** Text → what a module holds. */
  function parse(root, raw) {
    const src = uses.strip(String(raw || '').replace(/\r\n/g, '\n'));
    const head = {};
    const m = src.match(/^---\n([\s\S]*?)\n---\n?/);
    if (m) for (const l of m[1].split('\n')) {
      const kv = l.match(/^([\w-]+):\s*(.*)$/);
      if (kv) { try { head[kv[1]] = JSON.parse(kv[2]); } catch { head[kv[1]] = kv[2]; } }
    }
    const data = {
      name: line(head.name), description: line(head.description),
      template: typeof head.template === 'string' ? head.template : '',
      local: Array.isArray(head.local) ? head.local : [],
      rules: Array.isArray(head.rules) ? head.rules.filter(x => typeof x === 'string') : [],
      docs: Array.isArray(head.docs) ? head.docs.filter(x => typeof x === 'string') : [],
      conventions: Array.isArray(head.conventions) ? head.conventions.filter(x => typeof x === 'string') : [],
      values: {}, extra: '',
    };
    const { fields } = fieldsFor(root, data);
    for (const [k, v] of Object.entries(head)) if (!RESERVED.includes(k)) data.values[k] = v;
    // the body: sections by their heading
    const body = m ? src.slice(m[0].length) : src;
    const parts = body.split(/^(?=## )/m);
    const notes = {}, cols = {}, seen = new Set();
    for (const p of parts.slice(1)) {
      const h = p.match(/^## (.+)\n?/);
      const title = h[1].trim();
      const text = p.slice(h[0].length).replace(/\s+$/, '');
      const fld = fields.find(x => x.name.toLowerCase() === title.toLowerCase()) || fields.find(x => x.id === flows.toTaskSlug(title));
      // a section no field knows, or a field's second section: kept as it is
      if (!fld || !['section', 'text', 'list'].includes(fld.kind) || seen.has(fld.id)) { data.extra += p.replace(/\s+$/, '') + '\n\n'; continue; }
      seen.add(fld.id);
      if (fld.kind === 'list') {
        const t = readTable(fld, text);
        data.values[fld.id] = t.rows;
        if (t.above || t.below) notes[fld.id] = { ...(t.above ? { above: t.above } : {}), ...(t.below ? { below: t.below } : {}) };
        if (t.extra.length) cols[fld.id] = t.extra;
      } else data.values[fld.id] = text.trim();
    }
    // before the first section: the title, the description under it, then the intro
    let pre = (parts[0] || '').trim();
    const title = pre.match(/^# (.+)(\n|$)/);
    if (title) { if (!data.name) data.name = line(title[1]); pre = pre.slice(title[0].length).trim(); }
    if (pre && data.description) {
      const para = pre.split(/\n[ \t]*\n/)[0];
      if (line(para) === data.description) pre = pre.slice(para.length).trim();
    }
    if (pre) data.intro = pre;
    if (!data.name) { const t = body.match(/^# (.+)$/m); if (t) data.name = line(t[1]); }
    if (Object.keys(notes).length) data.notes = notes;
    if (Object.keys(cols).length) data.cols = cols;
    data.extra = data.extra.trim();
    const long = [];
    if (data.name.length > NAME_MAX) long.push({ field: 'name', max: NAME_MAX, was: data.name.length });
    if (data.description.length > DESC_MAX) long.push({ field: 'description', max: DESC_MAX, was: data.description.length });
    if (long.length) data.tooLong = long;
    return data;
  }

  /** A list field's table with the text around it, or '' when there is nothing to write. */
  function table(x, val, note, extraCols) {
    const rows = (Array.isArray(val) ? val : []).filter(r => Array.isArray(r) && r.some(c => String(c || '').trim()));
    const all = [...(x.columns || []), ...extraCols];
    const optional = new Set((x.optional || []).map(norm));
    // an optional column of the template stays out while no row has a value in it: an older table stays as it was
    const idx = all.map((_, i) => i).filter(i => i >= (x.columns || []).length || !optional.has(norm(all[i])) || rows.some(r => line(r[i])));
    const out = [];
    if (note.above) out.push(String(note.above).trim());
    if (rows.length) out.push(`| ${idx.map(i => cell(all[i])).join(' | ')} |\n| ${idx.map(() => '---').join(' | ')} |\n`
      + rows.map(r => `| ${idx.map(i => cell(r[i])).join(' | ')} |`).join('\n'));
    if (note.below) out.push(String(note.below).trim());
    return out.join('\n\n');
  }

  /** What a module holds → its text (without Trinity's part). */
  function render(root, data) {
    const { template, fields, local } = fieldsFor(root, data);
    const v = data.values || {};
    const notes = data.notes || {}, cols = data.cols || {};
    const head = [`name: ${JSON.stringify(line(data.name))}`, `description: ${JSON.stringify(line(data.description))}`, `template: ${JSON.stringify(template.id)}`];
    for (const x of fields) {
      const val = v[x.id];
      if (!has(val)) continue;
      if (x.kind === 'choice' || x.kind === 'file') head.push(`${x.id}: ${JSON.stringify(line(val))}`);
      if (x.kind === 'paths') head.push(`${x.id}: ${JSON.stringify((Array.isArray(val) ? val : String(val).split('\n')).map(line).filter(Boolean))}`);
      if (x.kind === 'modules') head.push(`${x.id}: ${JSON.stringify((Array.isArray(val) ? val : []).filter(Boolean))}`);
    }
    // a line of the head no field knows (a field taken out of the template, written by hand) stays
    const known = new Set([...fields.map(x => x.id), ...RESERVED]);
    for (const [k, val] of Object.entries(v)) if (!known.has(k) && /^[\w-]+$/.test(k) && val !== undefined && val !== null) head.push(`${k}: ${JSON.stringify(val)}`);
    if ((data.rules || []).length) head.push(`rules: ${JSON.stringify(data.rules)}`);
    if ((data.docs || []).length) head.push(`docs: ${JSON.stringify(data.docs)}`);
    if ((data.conventions || []).length) head.push(`conventions: ${JSON.stringify(data.conventions)}`);
    if (local.length) head.push(`local: ${JSON.stringify(local)}`);
    // the description under the title, unless a text field says the very same (the setup's sentence is both)
    const said = fields.some(x => ['text', 'section'].includes(x.kind) && line(v[x.id]) === line(data.description));
    const desc = line(data.description) && !said;
    let body = `\n# ${line(data.name)}\n\n${desc ? line(data.description) + '\n' : ''}`;
    if (String(data.intro || '').trim()) body += `${desc ? '\n' : ''}${String(data.intro).trim()}\n`;
    for (const x of ordered(fields)) {
      const val = v[x.id];
      if (x.kind === 'section' || x.kind === 'text') { if (has(val)) body += `\n## ${x.name}\n\n${String(val).trim()}\n`; continue; }
      if (x.kind !== 'list') continue;
      const text = table(x, val, notes[x.id] || {}, Array.isArray(cols[x.id]) ? cols[x.id] : []);
      if (text) body += `\n## ${x.name}\n\n${text}\n`;
    }
    if (data.extra) body += `\n${data.extra.trim()}\n`;
    return `---\n${head.join('\n')}\n---\n${body}`;
  }

  return { fieldsFor, parse, render, has };
}

module.exports = { doc, has, ordered, DESC_MAX, NAME_MAX };
