'use strict';

/**
 * sync-hunks — the single changes between two texts, and putting one of them into a third text (lib/ai-compare.js).
 *
 *   hunks(a, b)        every place where b differs from a → [{ key, at, del, add, before, after }]
 *   put(text, hunk)    the text with this change, or null when its place is not clear (then an AI decides)
 *   view(a, b, hunk)   the lines to show: [{ s: ' ' | '-' | '+', o, n, t }]
 * The place is found by the lines around it, not by its number: the same change fits the copy of another AI or the
 * original in Trinity, where other lines stand above it.
 */
const crypto = require('node:crypto');
const CELLS = 4e6;   // more than that: one change from the first to the last different line

const linesOf = s => String(s || '').replace(/\r\n/g, '\n').replace(/\s+$/, '').split('\n');
const full = l => !!l.trim();
const before = (lines, i) => { for (let k = i - 1; k >= 0; k--) if (full(lines[k])) return lines[k]; return '^'; };
const after = (lines, i) => { for (let k = i; k < lines.length; k++) if (full(lines[k])) return lines[k]; return '$'; };

function hunks(a, b) {
  const x = linesOf(a), y = linesOf(b);
  let top = 0, ex = x.length, ey = y.length;
  while (top < ex && top < ey && x[top] === y[top]) top++;
  while (ex > top && ey > top && x[ex - 1] === y[ey - 1]) { ex--; ey--; }
  const raw = [];
  const n = ex - top, m = ey - top;
  if (!n && !m) return [];
  if (n * m > CELLS || !n || !m) raw.push({ at: top, to: top, del: x.slice(top, ex), add: y.slice(top, ey) });
  else {
    const L = Array.from({ length: n + 1 }, () => new Uint32Array(m + 1));
    for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) L[i][j] = x[top + i] === y[top + j] ? L[i + 1][j + 1] + 1 : Math.max(L[i + 1][j], L[i][j + 1]);
    let i = 0, j = 0, cur = null;
    while (i < n || j < m) {
      if (i < n && j < m && x[top + i] === y[top + j]) { cur = null; i++; j++; continue; }
      if (!cur) { cur = { at: top + i, to: top + j, del: [], add: [] }; raw.push(cur); }
      if (j < m && (i >= n || L[i][j + 1] >= L[i + 1][j])) cur.add.push(y[top + j++]);
      else cur.del.push(x[top + i++]);
    }
  }
  return raw.filter(h => [...h.del, ...h.add].some(full)).map(h => {
    const out = { ...h, before: before(x, h.at), after: after(x, h.at + h.del.length) };
    out.key = crypto.createHash('sha1').update(JSON.stringify([out.before, out.del, out.add])).digest('hex').slice(0, 10);
    return out;
  });
}

const matches = (lines, i, part) => part.every((l, k) => lines[i + k] === l);
/** The one place with the best surroundings; null when there is none or two are equally good. */
function place(lines, h, part) {
  let best = [], top = 0;
  for (let i = 0; i + part.length <= lines.length; i++) {
    if (part.length && !matches(lines, i, part)) continue;
    const b = before(lines, i) === h.before, a = after(lines, i + part.length) === h.after;
    if (!part.length && !(b && h.before !== '^') && !(a && h.after !== '$')) continue;
    const score = 1 + (b ? 2 : 0) + (a ? 2 : 0);
    if (score > top) { top = score; best = [i]; } else if (score === top) best.push(i);
  }
  if (!best.length) return null;
  // several blank lines between the same two lines are one place
  const gaps = new Set(best.map(i => before(lines, i) + '\n' + after(lines, i + part.length) + '\n' + lines.slice(0, i).filter(full).length));
  return gaps.size === 1 ? best[0] : null;
}
function put(text, h) {
  const lines = linesOf(text);
  const write = l => l.join('\n').replace(/\s+$/, '') + '\n';
  // already there (another AI made the same change, or it was taken before)
  if (h.add.some(full)) {
    const i = place(lines, h, h.add);
    if (i !== null && before(lines, i) === h.before && (!h.del.length || place(lines, h, h.del) === null)) return write(lines);
  }
  if (!h.del.some(full)) {
    const i = place(lines, h, []);
    return i === null ? null : write([...lines.slice(0, i), ...h.add, ...lines.slice(i)]);
  }
  const i = place(lines, h, h.del);
  return i === null ? null : write([...lines.slice(0, i), ...h.add, ...lines.slice(i + h.del.length)]);
}

function view(a, h, around = 2) {
  const x = linesOf(a), out = [], shift = h.to - h.at;
  for (let i = Math.max(0, h.at - around); i < h.at; i++) out.push({ s: ' ', o: i + 1, n: i + 1 + shift, t: x[i] });
  h.del.forEach((t, k) => out.push({ s: '-', o: h.at + k + 1, n: '', t }));
  h.add.forEach((t, k) => out.push({ s: '+', o: '', n: h.to + k + 1, t }));
  const end = h.at + h.del.length;
  for (let i = end; i < Math.min(x.length, end + around); i++) out.push({ s: ' ', o: i + 1, n: i + 1 + h.to + h.add.length - end, t: x[i] });
  return out;
}

module.exports = { hunks, put, view, linesOf };
