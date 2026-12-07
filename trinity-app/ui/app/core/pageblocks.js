/**
 * A text page as blocks (design entwicklung/design/seiten-mit-ki.html, Fassung 2, points 2 to 7; F3 A): the file stays
 * Markdown, the page shows and edits it block by block like Notion. Pure functions, no Vue (engine/test/pageblocks.test.js).
 *
 *   split(md)          → [src]: top-level chunks between blank lines; a fenced block (```…```, also ```trinity-block)
 *                        stays whole with its blank lines
 *   join(list)         → Markdown: the chunks with one blank line between them, a newline at the end
 *   kindOf(src)        → h1 h2 h3 ul ol todo quote note code table hr fence p (the menu marks what the block is)
 *   fenceOf(src)       → the key/values of a ```trinity-block, or null
 *   move(list, from, to) / insert(list, at, srcs) / replace(list, at, srcs) → a new list
 *   GROUPS             the „/“ menu: groups of block types; ins = Markdown (‸ = where the cursor goes), ask = a small form
 */

const FENCE_OPEN = /^(```|~~~)/;

export function split(md) {
  const rows = String(md || '').replace(/\r\n?/g, '\n').split('\n');
  const out = [];
  let cur = [], fence = '';
  const flush = () => { while (cur.length && !cur[cur.length - 1].trim()) cur.pop(); if (cur.length) out.push(cur.join('\n')); cur = []; };
  for (const line of rows) {
    if (fence) { cur.push(line); if (line.trim().startsWith(fence)) fence = ''; continue; }
    const m = FENCE_OPEN.exec(line.trim());
    if (m) { if (!cur.length || !FENCE_OPEN.test(cur[0].trim())) flush(); cur.push(line); fence = m[1]; continue; }
    if (!line.trim()) { flush(); continue; }
    cur.push(line);
  }
  flush();
  return out;
}

export const join = list => (list.length ? list.map(s => String(s).replace(/\s+$/, '')).filter(Boolean).join('\n\n') + '\n' : '');

export function fenceOf(src) {
  const m = /^```trinity-block[ \t]*\n([\s\S]*?)\n```\s*$/.exec(String(src).replace(/\r\n?/g, '\n').trim());
  if (!m) return null;
  const kv = {};
  for (const l of m[1].split('\n')) { const i = l.indexOf(':'); if (i > 0) kv[l.slice(0, i).trim()] = l.slice(i + 1).trim(); }
  return kv;
}

export function kindOf(src) {
  const s = String(src || '').replace(/^\s+/, '');
  if (fenceOf(s)) return 'fence';
  if (/^```|^~~~/.test(s)) return 'code';
  if (/^### /.test(s)) return 'h3';
  if (/^## /.test(s)) return 'h2';
  if (/^# /.test(s)) return 'h1';
  if (/^> \[!/.test(s)) return 'note';
  if (/^>/.test(s)) return 'quote';
  if (/^[-*] \[[ xX]\] /.test(s)) return 'todo';
  if (/^[-*+] /.test(s)) return 'ul';
  if (/^\d+[.)] /.test(s)) return 'ol';
  if (/^\|.*\|/.test(s)) return 'table';
  if (/^(-{3,}|\*{3,}|_{3,})$/.test(s.trim())) return 'hr';
  return 'p';
}

export function move(list, from, to) {
  const out = list.slice();
  if (from < 0 || from >= out.length || to < 0 || to > out.length || from === to) return out;
  const [x] = out.splice(from, 1);
  out.splice(to > from ? to - 1 : to, 0, x);
  return out;
}
export const insert = (list, at, srcs) => [...list.slice(0, at), ...srcs, ...list.slice(at)];
export const replace = (list, at, srcs) => [...list.slice(0, at), ...srcs, ...list.slice(at + 1)];

/** The „/“ menu in groups (the headings of today are the model). ico: a short sign; neu: new in Fassung 2. */
export const GROUPS = [
  { id: 'text', items: [
    { id: 'p', ico: 'T', ins: '‸', neu: true }, { id: 'h1', ico: 'H1', ins: '# ‸', neu: true }, { id: 'h2', ico: 'H2', ins: '## ‸' }, { id: 'h3', ico: 'H3', ins: '### ‸' },
    { id: 'ul', ico: '•', ins: '- ‸' }, { id: 'ol', ico: '1.', ins: '1. ‸' }, { id: 'todo', ico: '☐', ins: '- [ ] ‸' },
    { id: 'quote', ico: '“', ins: '> ‸' }, { id: 'note', ico: '!', ins: '> [!NOTE]\n> ‸' }, { id: 'code', ico: '{}', ins: '```\n‸\n```' }, { id: 'hr', ico: '—', ins: '---' },
  ] },
  { id: 'media', items: [{ id: 'img', ico: '▣', ask: 'asset', neu: true }, { id: 'video', ico: '▶', ask: 'asset', neu: true }, { id: 'file', ico: '⎙', ask: 'asset', neu: true }] },
  { id: 'pages', items: [{ id: 'sub', ico: '↳', ask: 'sub' }, { id: 'link', ico: '↗', ask: 'link' }] },
  { id: 'trinity', items: [{ id: 'aiw', ico: '✦', ai: 'write', neu: true }, { id: 'aib', ico: '✦', ai: 'block', neu: true }] },
  { id: 'data', items: [
    { id: 'num', ico: '#', ask: 'built', neu: true }, { id: 'chart', ico: '▤', ask: 'built', neu: true }, { id: 'widget', ico: '◫', ask: 'widget', neu: true },
    { id: 'table', ico: '▦', ins: '| ‸ | |\n|---|---|\n| | |' }, { id: 'db', ico: '⊞', ask: 'db' }, { id: 'block', ico: '◧', ask: 'block' }, { id: 'dash', ico: '⧉', ask: 'dash' },
  ] },
];
export const ITEMS = GROUPS.flatMap(g => g.items.map(i => ({ ...i, group: g.id })));

// step 4: a number or a chart of the Baukasten and a widget of the Übersicht, as a ```trinity-block in the text
const BUILT = { src: ['tasks', 'commits', 'runs'], what: ['done', 'new'], by: ['week', 'kind', 'person', 'none'], view: ['bars', 'line', 'hbars', 'number'] };
/** The item of the Übersicht a box stands for, or null: { widget } of lib, or { built: title, src, what, by, view, filter }. */
export function itemOf(kv, lib) {
  if (!kv) return null;
  if (kv.widget) return lib.includes(kv.widget) ? { id: kv.widget, span: 12 } : { missing: kv.widget };
  if (kv.built === undefined) return null;
  const it = { type: 'built', title: kv.built || '', span: 12, filter: kv.filter || '' };
  for (const [k, ok] of Object.entries(BUILT)) it[k] = ok.includes(kv[k]) ? kv[k] : ok[0];
  return it;
}
/** The box for a number or a chart (form values as the Baukasten has them). */
export function builtFence(b) {
  const lines = ['built: ' + String(b.title || '').replace(/\n/g, ' ').trim(), 'src: ' + b.src];
  if (b.src === 'tasks') lines.push('what: ' + (b.what || 'done'));
  lines.push('by: ' + b.by, 'view: ' + b.view);
  if (b.filter) lines.push('filter: ' + b.filter);
  return '```trinity-block\n' + lines.join('\n') + '\n```';
}

/** A block that shows nothing: a table without any text in its cells (it would draw as a tiny empty grid). */
export const emptyBlock = src => kindOf(src) === 'table' && !String(src).replace(/[|\-:\s]/g, '');

/** Markdown for an asset (Memory › Assets): a picture or video shows, any other file is a link. */
export function assetMd(a) {
  const name = String(a.title || a.file.split('/').pop()).replace(/[[\]]/g, '');
  const p = String(a.file).replace(/ /g, '%20');
  return /\.(png|jpe?g|gif|webp|svg|avif|mp4|webm|mov|m4v)$/i.test(a.file) ? `![${name}](${p})` : `[${name}](${p})`;
}
