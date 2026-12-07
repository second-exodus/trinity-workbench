/**
 * The Trinity mark: an equilateral triangle whose three sides carry three colours.
 * Left side = accent (the local system), right = logo-mid, bottom = logo-base.
 * Used by the top bar (small) and the start animation (around the word).
 *
 * triangle(side, baseY, width) returns one entry per side, in drawing order
 * left → bottom → right, each a mitered strip (`points`) plus the centre line a
 * mask stroke follows to draw it (`drawPath`, `drawWidth`).
 */

const sub = (p, q) => [p[0] - q[0], p[1] - q[1]];
const add = (p, q) => [p[0] + q[0], p[1] + q[1]];
const mul = (p, s) => [p[0] * s, p[1] * s];
const unit = v => { const l = Math.hypot(v[0], v[1]); return [v[0] / l, v[1] / l]; };
const pts = arr => arr.map(p => p.map(n => +n.toFixed(2)).join(',')).join(' ');

export function triangle(side, baseY, width, cx = 128) {
  const h = side * Math.sqrt(3) / 2, r = side / (2 * Math.sqrt(3));
  const A = [cx, baseY - h], B = [cx - side / 2, baseY], C = [cx + side / 2, baseY], G = [cx, baseY - r];
  const k = (r - width) / r;
  const inner = p => [G[0] + (p[0] - G[0]) * k, G[1] + (p[1] - G[1]) * k];
  const a = inner(A), b = inner(B), c = inner(C);
  return {
    sides: [
      { part: 'left', P: A, Q: B, p: a, q: b },
      { part: 'base', P: B, Q: C, p: b, q: c },
      { part: 'right', P: C, Q: A, p: c, q: a },
    ].map(s => {
      const d = unit(sub(s.Q, s.P));
      const from = sub(mul(add(s.P, s.p), .5), mul(d, width));
      const to = add(mul(add(s.Q, s.q), .5), mul(d, width));
      return {
        part: s.part,
        points: pts([s.P, s.Q, s.q, s.p]),
        drawPath: `M${pts([from])} L${pts([to])}`,
        drawWidth: +(width * 2.6).toFixed(2),
      };
    }),
  };
}
