/**
 * Lines between boxes, the same everywhere: the workflow drawing (AgentsView.js), the drawing board
 * (DrawBoard.js) and a sketch on the stage (StageModal.js). Pure geometry, no DOM: every box has a
 * circle on each side (t r b l), a line leaves its first circle straight out and arrives at the second;
 * curved, straight, angled (right angles only) or free through own bend points. The result is SVG path
 * text; a canvas draws it with Path2D.
 */

export const SIDES = ['t', 'r', 'b', 'l'];
export const NORM = { t: [0, -1], r: [1, 0], b: [0, 1], l: [-1, 0] };
export const ROUTES = ['curve', 'straight', 'step', 'custom'];
export const ARW = 9, GAP = 6, OUT = 22;   // arrow length, room before the circle, how far an angled line first goes out

const f1 = v => Math.round(v * 10) / 10;
const pf = p => `${f1(p[0])},${f1(p[1])}`;
export const len = (p, q) => Math.hypot(q[0] - p[0], q[1] - p[1]);

/** The circle on side s of a box [left, top, right, bottom]. */
export const portOf = (b, s) => [(b[0] + b[2]) / 2 + NORM[s][0] * (b[2] - b[0]) / 2, (b[1] + b[3]) / 2 + NORM[s][1] * (b[3] - b[1]) / 2];

/** The side of box b whose circle is nearest to point p. */
export const nearestSide = (b, p) => SIDES.reduce((a, s) => (len(portOf(b, s), p) < len(portOf(b, a), p) ? s : a), 't');

// a polyline with softly rounded corners
export function rounded(pts, r = 10) {
  const P = pts.filter((p, i) => i === 0 || len(pts[i - 1], p) > 0.5);
  let d = `M${pf(P[0])}`;
  for (let i = 1; i < P.length - 1; i++) {
    const [p, q, n] = [P[i - 1], P[i], P[i + 1]], l1 = len(p, q), l2 = len(q, n), rr = Math.min(r, l1 / 2, l2 / 2);
    d += ` L${pf([q[0] - (q[0] - p[0]) / l1 * rr, q[1] - (q[1] - p[1]) / l1 * rr])} Q${pf(q)} ${pf([q[0] + (n[0] - q[0]) / l2 * rr, q[1] + (n[1] - q[1]) / l2 * rr])}`;
  }
  return d + ` L${pf(P[P.length - 1])}`;
}

// right angles only: out of the first circle, across, into the second
export function orth(p1, s1, p2, s2) {
  const n1 = NORM[s1], n2 = NORM[s2], a = [p1[0] + n1[0] * OUT, p1[1] + n1[1] * OUT], z = [p2[0] + n2[0] * OUT, p2[1] + n2[1] * OUT];
  const h1 = s1 === 'l' || s1 === 'r', h2 = s2 === 'l' || s2 === 'r';
  const mid = h1 && h2 ? [[(a[0] + z[0]) / 2, a[1]], [(a[0] + z[0]) / 2, z[1]]]
    : !h1 && !h2 ? [[a[0], (a[1] + z[1]) / 2], [z[0], (a[1] + z[1]) / 2]]
      : h1 ? [[z[0], a[1]]] : [[a[0], z[1]]];
  return [p1, a, ...mid, z, p2];
}

/**
 * One line: its path `d`, its arrow head `ar`, where its bend points can be grabbed (`mids`), where its
 * relation's name sits (`at`) and the line as points (`pts`, a curve sampled) for hit tests and drawing
 * it bit by bit. Without the arrow (`arrow: false`) the line runs right up to the second circle.
 */
export function route(p1, s1, p2, s2, kind = 'curve', bends = [], { arrow = true } = {}) {
  const n1 = NORM[s1], n2 = NORM[s2], gap = arrow ? GAP : 0, arw = arrow ? ARW : 0;
  let d, dir, tip, mids, at, pts;
  if (kind === 'curve') {
    // symmetric: both ends leave their circle straight out, as far as the other end is away
    dir = [-n2[0], -n2[1]]; tip = [p2[0] + n2[0] * gap, p2[1] + n2[1] * gap];
    const end = [tip[0] - dir[0] * arw, tip[1] - dir[1] * arw], k = Math.max(36, Math.min(170, len(p1, end) * 0.45));
    const c1 = [p1[0] + n1[0] * k, p1[1] + n1[1] * k], c2 = [end[0] + n2[0] * k, end[1] + n2[1] * k];
    d = `M${pf(p1)} C${pf(c1)} ${pf(c2)} ${pf(end)}`;
    mids = [[(p1[0] + 3 * c1[0] + 3 * c2[0] + end[0]) / 8, (p1[1] + 3 * c1[1] + 3 * c2[1] + end[1]) / 8]];
    at = mids[0];
    pts = Array.from({ length: 25 }, (_, i) => { const u = i / 24, v = 1 - u; return [v * v * v * p1[0] + 3 * v * v * u * c1[0] + 3 * v * u * u * c2[0] + u * u * u * end[0], v * v * v * p1[1] + 3 * v * v * u * c1[1] + 3 * v * u * u * c2[1] + u * u * u * end[1]]; });
  } else {
    const P = kind === 'step' ? orth(p1, s1, p2, s2) : kind === 'custom' ? [p1, ...bends, p2] : [p1, p2];
    const prev = P[P.length - 2], l = len(prev, p2) || 1;
    dir = kind === 'step' ? [-n2[0], -n2[1]] : [(p2[0] - prev[0]) / l, (p2[1] - prev[1]) / l];
    tip = [p2[0] - dir[0] * gap, p2[1] - dir[1] * gap];
    const end = [tip[0] - dir[0] * arw, tip[1] - dir[1] * arw];
    pts = [...P.slice(0, -1), end];
    d = rounded(pts, kind === 'custom' ? 14 : 10);
    const S = kind === 'custom' ? [p1, ...bends, p2] : [p1, p2];
    mids = S.slice(1).map((q, i) => [(S[i][0] + q[0]) / 2, (S[i][1] + q[1]) / 2]);
    if (kind === 'step') { const m = Math.floor((P.length - 1) / 2); mids = [[(P[m][0] + P[m + 1][0]) / 2, (P[m][1] + P[m + 1][1]) / 2]]; }
    // the relation's label: halfway along the line
    let half = P.slice(1).reduce((a, q, i) => a + len(P[i], q), 0) / 2;
    at = P[P.length - 1];
    for (let i = 1; i < P.length; i++) {
      const l2 = len(P[i - 1], P[i]);
      if (half <= l2) { const k = l2 ? half / l2 : 0; at = [P[i - 1][0] + (P[i][0] - P[i - 1][0]) * k, P[i - 1][1] + (P[i][1] - P[i - 1][1]) * k]; break; }
      half -= l2;
    }
  }
  let ar = '';
  if (arrow) {
    const base = [tip[0] - dir[0] * ARW, tip[1] - dir[1] * ARW], w = [-dir[1] * 4.5, dir[0] * 4.5];
    ar = `M${pf(tip)} L${pf([base[0] + w[0], base[1] + w[1]])} L${pf([base[0] - w[0], base[1] - w[1]])} Z`;
  }
  return { d, ar, mids, at, pts };
}
