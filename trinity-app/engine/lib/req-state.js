'use strict';

/**
 * The state of a requirement: the value in the state column of a list field (template „Standard“ › Anforderungen,
 * column „erfüllt“). One place for the registry (lib/registry.js), the module page and the checks (lib/modules.js).
 *
 *   column(field)       the index of the field's state column (named erfüllt, fulfilled, done or erledigt), else -1
 *   state(value)        'done'  ja, yes, x, ✓, ✔, true, done, erledigt, erfüllt, fulfilled, 1
 *                       'part'  teilweise, teils, zum Teil, partial, partially, partly, halb, ½, ~
 *                       'open'  nein, no, offen, open, nicht erfüllt, not fulfilled, false, 0, -, ✗, or empty
 *                       null    any other value (modules.check names it)
 *   count(field, rows)  { n, done, part } over the rows that hold anything — null when the field has no state column
 */

const COLUMN = /erfüllt|fulfil|done|erledigt/i;
const DONE = /^(ja|yes|x|✓|✔|true|done|erledigt|erfüllt|fulfilled|1)$/i;
const PART = /^(teilweise|teils|zum teil|partial|partially|partly|halb|½|~)$/i;
const OPEN = /^(nein|no|offen|open|nicht erfüllt|not fulfilled|false|0|-|–|—|✗|✘|)$/i;

const line = s => String(s ?? '').replace(/\s+/g, ' ').trim();

const column = field => (field && field.kind === 'list' ? (field.columns || []).findIndex(c => COLUMN.test(c)) : -1);

function state(value) {
  const v = line(value);
  if (DONE.test(v)) return 'done';
  if (PART.test(v)) return 'part';
  if (OPEN.test(v)) return 'open';
  return null;
}

function count(field, rows) {
  const col = column(field);
  if (col < 0) return null;
  const list = (Array.isArray(rows) ? rows : []).filter(r => Array.isArray(r) && r.some(c => line(c)));
  const states = list.map(r => state(r[col]));
  return { n: list.length, done: states.filter(s => s === 'done').length, part: states.filter(s => s === 'part').length };
}

module.exports = { column, state, count, DONE, PART, OPEN };
