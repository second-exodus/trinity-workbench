/**
 * Mit Trinity bearbeiten (design entwicklung/design/seiten-mit-ki.html, Fassung 2, points 8 to 11): what the page's
 * AI modal (components/PageAi.js) needs besides the chat — pure functions, no Vue, tested in engine/test/pageai.test.js.
 *
 *   fromAnswer(text, name, now)   what an answer says about the page file (seite.md or seite.json): a whole file in
 *                                 ```markdown seite.md … ``` / ```json seite.json … ```, or changes in ```change seite.md
 *                                 with <<<<<<< ALT / ======= / >>>>>>> NEU → { text } | { miss } | null (nothing in it)
 *   lineDiff(a, b)                the lines of two texts: [{ op: '=' | '+' | '-', line }], with folds of unchanged lines
 *   cleanItems(list, catalog)     a block list as Trinity wrote it, kept to what the page can show → { items, dropped }
 *   blockDiff(before, after, name) what changes on a block page: [{ op: '+' | '-' | '~', name, detail }]
 */

// the page's own file in the answer: an opening line ```lang seite.md (three or more backticks or tildes) and a closing
// line of the same marker. A page has ``` fences itself, so Trinity is asked for four; with three, a whole file runs
// to the last closing line, and changes are read by their ALT/NEU marks, which do not depend on the fences
const OPEN = /^(`{3,}|~{3,})([\w-]*)[ \t]+(seite\.(?:md|json))[^\n]*$/gm;
const EDIT = /<<<<<<< ALT\n([\s\S]*?)\n?=======\n([\s\S]*?)\n?>>>>>>> NEU/g;

/** The files of an answer: [{ lang, file, body, from, to }] — from/to: where the whole block stands in the answer. */
function filesOf(answer) {
  const out = [], text = String(answer || '');
  for (const m of text.matchAll(OPEN)) {
    const mark = m[1], start = m.index + m[0].length + 1, lang = m[2];
    const rest = text.slice(start);
    const closes = [...rest.matchAll(new RegExp('^' + mark.replace(/[~`]/g, x => '\\' + x) + '[ \\t]*$', 'gm'))];
    // changes: up to the first closing line after the last NEU mark; a whole file: up to the last closing line
    let end = -1;
    if (/^change$/i.test(lang)) { const last = rest.lastIndexOf('>>>>>>> NEU'); const after = closes.find(x => x.index > last); end = after ? after.index : -1; }
    else end = closes.length ? closes[closes.length - 1].index : -1;
    if (end < 0) continue;
    out.push({ lang, file: m[3], body: rest.slice(0, end).replace(/\n$/, ''), from: m.index, to: start + end + mark.length });
  }
  return out;
}

/** Changes into a text: each old text must be there; all or nothing. → { text } or { miss } */
export function applyEdits(text, list) {
  let out = String(text || '');
  for (const c of list) {
    const i = c.old ? out.indexOf(c.old) : -1;
    if (i < 0) return { miss: String(c.old || '').split('\n')[0].slice(0, 60) };
    out = out.slice(0, i) + c.neu + out.slice(i + c.old.length);
  }
  return { text: out };
}

export function fromAnswer(text, name, now) {
  let whole = null; const edits = [];
  for (const x of filesOf(text)) {
    if (x.file !== name) continue;
    if (/^change$/i.test(x.lang)) edits.push(...[...x.body.matchAll(EDIT)].map(e => ({ old: e[1], neu: e[2] })));
    else whole = x.body.replace(/\s+$/, '') + '\n';
  }
  if (whole !== null) return { text: whole };
  if (edits.length) return applyEdits(now, edits);
  return null;
}

/** The answer without the file: what Trinity says about it (while she writes, the open block becomes …). */
export function saidIn(text, done = true) {
  let t = String(text || '');
  for (const x of filesOf(t).reverse()) t = t.slice(0, x.from) + t.slice(x.to);
  const open = /^(`{3,}|~{3,})[\w-]*[ \t]+seite\.(?:md|json)[\s\S]*$/m.exec(t);
  if (open) t = t.slice(0, open.index) + (done ? '' : '…');
  return t.trim();
}

/** Line diff (longest common subsequence); unchanged runs longer than 2 · ctx become one fold { op: '…', n }. */
export function lineDiff(a, b, ctx = 1) {
  const x = String(a || '').replace(/\s+$/, '').split('\n'), y = String(b || '').replace(/\s+$/, '').split('\n');
  const n = x.length, m = y.length;
  const L = Array.from({ length: n + 1 }, () => new Uint32Array(m + 1));
  for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) L[i][j] = x[i] === y[j] ? L[i + 1][j + 1] + 1 : Math.max(L[i + 1][j], L[i][j + 1]);
  const out = [];
  let i = 0, j = 0;
  while (i < n && j < m) {
    if (x[i] === y[j]) { out.push({ op: '=', line: x[i] }); i++; j++; }
    else if (L[i + 1][j] >= L[i][j + 1]) out.push({ op: '-', line: x[i++] });
    else out.push({ op: '+', line: y[j++] });
  }
  while (i < n) out.push({ op: '-', line: x[i++] });
  while (j < m) out.push({ op: '+', line: y[j++] });
  // fold what did not change, keep ctx lines around each change
  const keep = out.map((d, k) => d.op !== '=' || out.slice(Math.max(0, k - ctx), k + ctx + 1).some(e => e.op !== '='));
  const folded = [];
  for (let k = 0; k < out.length; k++) {
    if (keep[k]) { folded.push(out[k]); continue; }
    const last = folded[folded.length - 1];
    if (last && last.op === '…') last.n++; else folded.push({ op: '…', n: 1 });
  }
  return folded;
}
export const changed = diff => diff.some(d => d.op === '+' || d.op === '-');

// a block page: what an item may be (components/OverviewView.js)
const SPANS = [3, 4, 6, 8, 9, 12];
const BUILT = { src: ['tasks', 'commits', 'runs'], what: ['done', 'new'], by: ['week', 'kind', 'person', 'none'], view: ['bars', 'line', 'hbars', 'number'] };

/** catalog: { lib: [ids], code: [block ids] }. Unknown blocks are left out (dropped names them). */
export function cleanItems(list, catalog) {
  const items = [], dropped = [];
  if (!Array.isArray(list)) return { items, dropped: ['(keine Liste)'] };
  for (const raw of list) {
    if (!raw || typeof raw !== 'object') continue;
    const span = SPANS.includes(+raw.span) ? { span: +raw.span } : {};
    if (raw.type === 'code') { if (catalog.code.includes(raw.block)) items.push({ type: 'code', block: raw.block, ...(raw.part === 'page' ? { part: 'page' } : {}), ...span }); else dropped.push(String(raw.block || '?')); continue; }
    if (raw.type === 'built') {
      const b = { type: 'built', title: String(raw.title || '').slice(0, 80) || '…' };
      for (const [k, ok] of Object.entries(BUILT)) b[k] = ok.includes(raw[k]) ? raw[k] : ok[0];
      b.filter = typeof raw.filter === 'string' ? raw.filter.slice(0, 40) : '';
      items.push({ ...b, ...span });
      continue;
    }
    if (catalog.lib.includes(raw.id)) items.push({ id: raw.id, ...span }); else dropped.push(String(raw.id || raw.title || '?'));
  }
  return { items, dropped };
}

const keyOf = it => (it.type === 'code' ? 'code:' + it.block : it.type === 'built' ? 'built:' + it.title : 'lib:' + it.id);
const WIDTH = { 3: '¼', 4: '⅓', 6: '½', 8: '⅔', 9: '¾', 12: '1' };
/** name(item) → the name the page shows. A new order of the blocks that stay is one more line ({ order: true }). */
export function blockDiff(before, after, name) {
  const a = before.map(keyOf), b = after.map(keyOf), out = [];
  for (const [k, it] of after.map((x, i) => [b[i], x])) {
    const i = a.indexOf(k);
    if (i < 0) { out.push({ op: '+', name: name(it), detail: '', item: it, span: WIDTH[it.span] || '' }); continue; }
    const was = before[i];
    const diff = Object.keys({ ...was, ...it }).filter(f => JSON.stringify(was[f]) !== JSON.stringify(it[f]));
    if (diff.length) out.push({ op: '~', name: name(it), detail: diff.map(f => f + ': ' + (f === 'span' ? (WIDTH[was[f]] || '–') + ' → ' + (WIDTH[it[f]] || '–') : JSON.stringify(it[f]))).join(' · ') });
  }
  for (const [k, it] of before.map((x, i) => [a[i], x])) if (!b.includes(k)) out.push({ op: '-', name: name(it), detail: '' });
  const kept = b.filter(k => a.includes(k));
  if (kept.join() !== a.filter(k => b.includes(k)).join()) out.push({ op: '~', name: '', detail: '', order: true });
  return out;
}
