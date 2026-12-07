/**
 * Small SVG charts for the Übersicht — one scale per chart, ticks at 0, half and max, labels
 * thinned out when there are many buckets. They return markup; colours come from CSS classes
 * (.chart .ax / .tk / .b-new / .b-done / .ln / .ar / .pt), so they follow the theme.
 */
const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

export function niceMax(v) {
  for (const s of [2, 4, 5, 10, 20, 25, 50, 100, 200, 250, 500]) if (v <= s) return s;
  return Math.ceil(v / 500) * 500;
}
// the drawing area follows the block width (12 columns), so wide blocks do not grow tall
export const widthOf = span => Math.max(300, Math.round(span * 92));

function frame(max, y, W, L) {
  return [0, max / 2, max].map(t => `<line class="ax" x1="${L}" x2="${W}" y1="${y(t)}" y2="${y(t)}"/><text class="tk" x="${L - 6}" y="${y(t) + 3}" text-anchor="end">${t}</text>`).join('');
}
const showLabel = (n, i) => n <= 7 || i % 2 === 0 || i === n - 1;

/** Bars: one or two series side by side ({ v: [...], c: 'b-new' | 'b-done', name }). */
export function bars(sets, labels, W = 560) {
  const H = 180, L = 28, B = 22, T = 8, n = labels.length;
  const max = niceMax(Math.max(1, ...sets.flatMap(s => s.v)));
  const gw = (W - L) / Math.max(1, n), bw = Math.min(16, gw * (sets.length > 1 ? 0.32 : 0.5));
  const y = v => T + (H - T - B) * (1 - v / max);
  let s = `<svg viewBox="0 0 ${W} ${H}" role="img">${frame(max, y, W, L)}`;
  labels.forEach((lab, i) => {
    const cx = L + gw * i + gw / 2;
    sets.forEach((st, j) => {
      const x = sets.length > 1 ? (j === 0 ? cx - bw - 1 : cx + 1) : cx - bw / 2;
      s += `<rect class="${st.c}" x="${x}" y="${y(st.v[i] || 0)}" width="${bw}" height="${y(0) - y(st.v[i] || 0)}" rx="2"><title>${esc(lab)}: ${st.v[i] || 0}${st.name ? ' ' + esc(st.name) : ''}</title></rect>`;
    });
    if (showLabel(n, i)) s += `<text class="tk" x="${cx}" y="${H - 6}" text-anchor="middle">${esc(lab)}</text>`;
  });
  return s + '</svg>';
}

/** Line with a soft area below. */
export function line(v, labels, W = 560, name = '') {
  const H = 180, L = 28, B = 22, T = 8, n = labels.length;
  const max = niceMax(Math.max(1, ...v));
  const x = i => L + (W - L - 10) * (n === 1 ? 0.5 : i / (n - 1));
  const y = t => T + (H - T - B) * (1 - t / max);
  const pts = v.map((t, i) => `${x(i)},${y(t)}`).join(' ');
  let s = `<svg viewBox="0 0 ${W} ${H}" role="img">${frame(max, y, W, L)}<polygon class="ar" points="${x(0)},${y(0)} ${pts} ${x(n - 1)},${y(0)}"/><polyline class="ln" points="${pts}"/>`;
  v.forEach((t, i) => {
    s += `<circle class="pt" cx="${x(i)}" cy="${y(t)}" r="2.6"><title>${esc(labels[i])}: ${t}${name ? ' ' + esc(name) : ''}</title></circle>`;
    if (showLabel(n, i)) s += `<text class="tk" x="${x(i)}" y="${H - 6}" text-anchor="middle">${esc(labels[i])}</text>`;
  });
  return s + '</svg>';
}
