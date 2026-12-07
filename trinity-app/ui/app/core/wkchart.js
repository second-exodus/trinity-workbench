/**
 * Small SVG charts for Übersicht › Nutzung (Wirkung; design entwicklung/design/wirkung.html), drawn as strings for v-html.
 * Only numbers and the app's own labels go in (escaped). Marks follow the dataviz rules: columns ≤ 24 px with a 4 px
 * rounded top, 2 px gaps between stacked parts, hairline grid, status colors with a legend beside, a <title> per mark
 * as the tooltip, and the numbers also as a table on the page.
 */
const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
// the states of a run, bottom to top
export const STATES = ['good', 'none', 'warn', 'bad'];
export const COLOR = { good: 'var(--accent)', none: '#6b665e', warn: 'var(--wire-5)', bad: 'var(--wire-4)' };

/** Columns per week, stacked by state. weeks: [{ from, n, good, none, warn, bad }], label(k) → text, dateOf(iso) → text */
export function stacked(weeks, { label, dateOf, w = 1100, h = 200, mark = -1, markText = '' } = {}) {
  const padL = 30, padB = 26, padT = 20, iw = w - padL - 8, ih = h - padB - padT;
  const max = Math.max(1, ...weeks.map(x => x.n));
  const step = max > 40 ? 20 : max > 20 ? 10 : max > 8 ? 5 : max > 4 ? 2 : 1, top = Math.ceil(max / step) * step;
  const y = v => padT + ih - (v / top) * ih;
  const band = iw / weeks.length, bw = Math.min(24, band * 0.5);
  let g = '';
  for (let t = 0; t <= top; t += step) g += `<line x1="${padL}" x2="${w - 8}" y1="${y(t)}" y2="${y(t)}" stroke="var(--line)" stroke-width="1"/><text x="${padL - 6}" y="${y(t) + 4}" text-anchor="end" font-size="10" fill="var(--text-3)">${t}</text>`;
  weeks.forEach((wk, i) => {
    const x = padL + band * i + (band - bw) / 2;
    const segs = STATES.map(k => ({ k, v: wk[k] || 0 })).filter(s => s.v > 0);
    let acc = 0;
    segs.forEach((s, j) => {
      const y1 = y(acc + s.v), y0 = y(acc); acc += s.v;
      const hh = Math.max(0, y0 - y1 - (j ? 2 : 0));
      const d = j === segs.length - 1 && hh > 4
        ? `M${x},${y1 + hh} L${x},${y1 + 4} Q${x},${y1} ${x + 4},${y1} L${x + bw - 4},${y1} Q${x + bw},${y1} ${x + bw},${y1 + 4} L${x + bw},${y1 + hh} Z`
        : `M${x},${y1 + hh} L${x},${y1} L${x + bw},${y1} L${x + bw},${y1 + hh} Z`;
      g += `<path d="${d}" fill="${COLOR[s.k]}"><title>${esc(dateOf(wk.from))} · ${esc(label(s.k))}: ${s.v} / ${wk.n}</title></path>`;
    });
    if (i % 2 === 1 || i === weeks.length - 1) g += `<text x="${padL + band * i + band / 2}" y="${h - 8}" text-anchor="middle" font-size="10" fill="var(--text-3)">${esc(dateOf(wk.from))}</text>`;
  });
  if (mark >= 0) { const mx = padL + band * mark; g += `<line x1="${mx}" x2="${mx}" y1="${padT - 6}" y2="${padT + ih}" stroke="var(--text-3)" stroke-width="1"/><text x="${mx + 4}" y="${padT - 8}" font-size="10" fill="var(--text-2)">${esc(markText)}</text>`; }
  return `<svg viewBox="0 0 ${w} ${h}" width="100%" role="img" style="display:block">${g}</svg>`;
}

/** A sparkline: the de-emphasis gray, the last point in the accent. */
export function spark(vals, { w = 120, h = 28 } = {}) {
  const v = (vals || []).map(n => Number(n) || 0);
  if (v.length < 2 || v.every(n => n === 0)) return '';
  const mx = Math.max(...v), mn = Math.min(...v), x = i => 2 + i * (w - 6) / (v.length - 1), y = n => h - 4 - ((n - mn) / ((mx - mn) || 1)) * (h - 8);
  const d = v.map((n, i) => (i ? 'L' : 'M') + x(i).toFixed(1) + ',' + y(n).toFixed(1)).join(' ');
  return `<svg viewBox="0 0 ${w} ${h}" width="${w}" height="${h}" aria-hidden="true"><path d="${d}" fill="none" stroke="var(--text-3)" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"/><circle cx="${x(v.length - 1)}" cy="${y(v[v.length - 1])}" r="4" fill="var(--accent)" stroke="var(--surface)" stroke-width="2"/></svg>`;
}

/** One horizontal bar (a share of the max), rounded end. */
export function hbar(v, max, { em = false, w = 300 } = {}) {
  const k = max ? Math.max(0.02, v / max) : 0, x = k * w;
  return `<svg viewBox="0 0 ${w} 14" width="100%" height="14" aria-hidden="true"><path d="M0,1 L${Math.max(0, x - 4)},1 Q${x},1 ${x},5 L${x},9 Q${x},13 ${Math.max(0, x - 4)},13 L0,13 Z" fill="${em ? 'var(--accent)' : '#6b665e'}"/></svg>`;
}
