/**
 * Trinity's face: the Punktgesicht study (artifact Qi2uFyKE8NXCoS873rijoh) as a module (package K3).
 * A hidden 3D face with ARKit blendshapes decides where a field of points gathers; when it speaks,
 * the mouth follows the text. WebGL 2, no library.
 *
 *   const face = createFace(canvas, settings)   settings as in setup/face/defaults.json (0..100 sliders)
 *   face.set(settings)        change any value live
 *   face.model(data)          a face model (ui/app/face/models/*.json, the study's FACE_DATA layout)
 *   face.state(phase)         idle | listen | wait | think | work | speak | ask | done | error
 *   face.say(text, {append, hold})  the mouth follows the text (append: pieces of a streaming answer; hold: it keeps
 *                             talking from the start again until hush() — while a voice still speaks it)
 *   face.hush()               stop talking
 *   face.place(x, y, scale, {ball, hold})  where the face stands (0..1 of the canvas, y up). It glides there; with
 *                             ball: true it first gathers into a ball, the ball flies, the face builds up again;
 *                             hold: true keeps the ball even when it has arrived (while something is dragged),
 *                             until a place() without hold lets it build up; pull: how tightly it follows
 *                             (the spring, default 4.2; lower trails further behind); calm: 'dreieck' | 'acht' makes a held
 *                             ball a swarm on one flight path in place — Trinity's triangle (which the points so form) or a figure eight
 *   face.landed()             true when the last flight is over (it reached its place, even as a held ball)
 *   face.shift(dx, dy)       her canvas moved by (dx, dy) of its size: she and her points stay where they were on the
 *                             screen and fly after it (never further than its edge)
 *   face.lookAt({x, y}|null)  a point it looks at (same space); while flying it looks where it flies
 *   face.hover(rect|null)     {x0, y0, x1, y1}: the free points gather around this (an element under the pointer)
 *   face.fire({eyes, burn, to})  her eyes burn with white fire (eyes 0..1) and her face flies into her small triangle
 *                             (burn 0..1): her points light up from the outside in and each flies in a slight bow onto
 *                             the triangle's outline (at to {x, y}, default where she stands); the fire in an eye goes
 *                             out as the points around it leave. Off by default; costs nothing until first used
 *   face.clock()              seconds she has been drawn (to time a scene by what is on screen)
 *   face.destroy()
 *
 * Colours come from the theme: the points take --text by default; on a light page they are ink on
 * paper, on a dark page they glow. A chosen colour or one of the study's colour effects overrides it.
 */

const VW = 128;                                   // width of the vertex texture
const sstep = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
const LIGHT = (() => { const v = [-.35, .45, .82], l = Math.hypot(...v); return v.map(x => x / l); })();

// ── her face flies into her triangle (Trinity erwacht, face.fire({ burn }); design trinity-design/screens/setup/
// erwachen-aufloesen.html, variant A) ──
// Her small triangle, as her calm 'dreieck' stands at the end: corners in face units around where it stands, in the
// order of its path (top, left, right).
export const SIGN = [[0, .042], [-.04, -.027], [.04, -.027]];
// When a point sets off, in burn units (0..1): GO[0] + order · GO[1] + a little chance (GO[2]); it flies DUR[0] + a
// little chance (DUR[1]). The first ones glow from the start, the last ones land just before 1.
const GO = [.09, .55, .036], DUR = [.25, .06];
const glsl = v => (Number.isInteger(v) ? v + '.' : String(v));

/**
 * For every point of her face: when it sets off and where on her triangle's outline it lands. xy: the points' places
 * (x, y pairs, y up, the same scale on both axes) around where the triangle stands; tri: its corners in path order.
 *   order  0 … 1, the rank in which they set off: from the outside in, along an uneven edge like flames (waves around
 *          her face and some chance), not a circle. Ranks, so as many set off at every moment: no burst.
 *   along  0 … 1 along the outline (top → left → right → top): each point lands on the side of the triangle that faces
 *          it, in about the direction it came from (on average some 10° off: every side is filled evenly, so that the
 *          line at the end is clean).
 * Pure (no GL), so it can be tested; the same input gives the same answer.
 */
export function dissolvePlan(xy, tri = SIGN) {
  const n = Math.floor(xy.length / 2), order = new Float32Array(n), along = new Float32Array(n);
  if (!n) return { order, along };
  // her face as an ellipse: its middle and reach (a few strays at the rim do not count)
  const xs = new Float32Array(n), ys = new Float32Array(n);
  for (let i = 0; i < n; i++) { xs[i] = xy[2 * i]; ys[i] = xy[2 * i + 1]; }
  xs.sort(); ys.sort();
  const at = (a, f) => a[Math.min(n - 1, Math.floor(f * n))];
  const mx = (at(xs, .02) + at(xs, .98)) / 2, my = (at(ys, .02) + at(ys, .98)) / 2;
  const rx = Math.max(1e-6, (at(xs, .98) - at(xs, .02)) / 2), ry = Math.max(1e-6, (at(ys, .98) - at(ys, .02)) / 2);
  let s = 20261126;
  const rnd = () => (s = (s * 1664525 + 1013904223) >>> 0) / 4294967296;
  const key = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const ex = (xy[2 * i] - mx) / rx, ey = (xy[2 * i + 1] - my) / ry, a = Math.atan2(ey, ex);
    key[i] = Math.min(1, Math.hypot(ex, ey)) + .14 * Math.sin(3 * a + 1.3) + .09 * Math.sin(7 * a + .4) + .22 * rnd();
  }
  const byKey = Uint32Array.from({ length: n }, (_, i) => i).sort((a, b) => key[b] - key[a]);
  byKey.forEach((i, r) => { order[i] = n > 1 ? r / (n - 1) : 0; });
  // the side that faces it: the corners' directions cut the round into three; within each, its points are spread evenly
  // along that side in the order of their direction
  const TAU = Math.PI * 2, wrap = a => ((a % TAU) + TAU) % TAU;
  const a0 = Math.atan2(tri[0][1], tri[0][0]), b1 = wrap(Math.atan2(tri[1][1], tri[1][0]) - a0), b2 = wrap(Math.atan2(tri[2][1], tri[2][0]) - a0);
  const turn = new Float32Array(n), side = [[], [], []];
  for (let i = 0; i < n; i++) { turn[i] = wrap(Math.atan2(xy[2 * i + 1], xy[2 * i]) - a0); side[turn[i] < b1 ? 0 : turn[i] < b2 ? 1 : 2].push(i); }
  side.forEach((ids, k) => { ids.sort((a, b) => turn[a] - turn[b]); ids.forEach((i, r) => { along[i] = (k + (r + .5) / ids.length) / 3; }); });
  return { order, along };
}

// ── fire eyes (Trinity erwacht, face.fire()): GLSL of the fire layer, compiled only when first used ──
const FIRE_GLSL = `
float fHash3(vec3 p){ p = fract(p * .1031); p += dot(p, p.zyx + 31.32); return fract((p.x + p.y) * p.z); }
float fNoise(vec3 p){
  vec3 i = floor(p), f = fract(p), u = f * f * f * (f * (f * 6. - 15.) + 10.);
  return mix(mix(mix(fHash3(i), fHash3(i + vec3(1., 0., 0.)), u.x), mix(fHash3(i + vec3(0., 1., 0.)), fHash3(i + vec3(1., 1., 0.)), u.x), u.y),
             mix(mix(fHash3(i + vec3(0., 0., 1.)), fHash3(i + vec3(1., 0., 1.)), u.x), mix(fHash3(i + vec3(0., 1., 1.)), fHash3(i + vec3(1., 1., 1.)), u.x), u.y), u.z);
}
float fFbm(vec3 p){
  float s = 0., a = .5;
  for (int i = 0; i < 4; i++) { s += a * fNoise(p); p = p * 2.03 + vec3(11.7, 5.3, 8.1); a *= .5; }
  return s / .9375;
}
// hu, hl: height of the eye above and below its middle; t: time; k: strength 0..1; o: (fineness of the pattern, length of the flame)
vec3 fireEye(vec2 p, float hu, float hl, float t, float k, vec2 o){
  hu = max(hu, .3); hl = max(hl, .22);
  // the almond with slightly round corners: computed a little smaller and set outward by RD
  const float RD = .08, W = 1. - RD;
  float au = hu - RD, al = hl - RD;
  float Ru = (W * W + au * au) / (2. * au), Rl = (W * W + al * al) / (2. * al);
  vec2 pu = p - vec2(0., au - Ru), pl = p - vec2(0., Rl - al);
  float du = length(pu) - Ru, dl = length(pl) - Rl;
  float d = max(du, dl);   // Mandel: < 0 innen
  if (d > 0. && abs(p.x) > W && abs(p.y) < abs(p.x) - W + .02) d = max(d, length(p - vec2(sign(p.x) * W, 0.)) * .9);
  d -= RD;

  // The whole eye burns, and the wind carries everything towards the temple. The hull of the fire is a drop: above and
  // below the whole lid a layer of flames (thin towards the nose), behind the outer corner a tail that narrows.
  float len = o.y * 3.6 * (.2 + .8 * k);
  float s = clamp((p.x - .5) / (len + .5), 0., 1.);   // way along the tail: 0 at the eye, 1 at its tip
  float y = p.y - (fNoise(vec3(p.x * .8 - t * .3, p.y * .7, t * .09)) - .5) * .45 * s;   // the tail sways, more so further out
  float ay = abs(y), cx = min(abs(p.x), W);
  float lid = (y > 0. ? sqrt(Ru * Ru - cx * cx) - (Ru - au) : sqrt(Rl * Rl - cx * cx) - (Rl - al)) + RD;
  lid *= 1. - smoothstep(.72, 1.1, abs(p.x));   // height of the eye at this place
  float taper = pow(1. - s, .6);
  float xs = p.x - 1.25 * max(ay - .5 * lid, 0.);   // slanted: what stands higher is already further out, so the tongues lean outward
  float lift = mix(.34, .58, smoothstep(.1, 1.2, p.x)) * (.35 + .65 * k) * smoothstep(-1.25, .2, p.x) * taper * (y > 0. ? 1. : mix(.65, 1., smoothstep(.4, 1.3, p.x)));
  lift *= (.45 + 1.05 * fNoise(vec3((xs * 2.3 - t * 1.2) * o.x, y > 0. ? 2.3 : 7.9, t * .12))) / (o.x * o.x);   // tongues that wander outward along the lid; seen small (coarse pattern) a little higher
  float a = clamp((ay - lid) / max(lift, .015), 0., 1.6);   // height within the flame: 0 at the eye, 1 at the rim of the hull
  // in the tail every lane has its own length: single tongues with tips that calmly grow and shrink
  float reach = .7 + .45 * smoothstep(.3, .7, fNoise(vec3(y * 8.5 * o.x + 3., (p.x * .22 - t * .2) * o.x, t * .1)));
  float along = min(s / reach, 1.);
  float fuel = a > 1. ? 1. - a : (1. - a) * (1. - along);
  fuel = mix(-1., fuel, smoothstep(-1.3, -.85, p.x));   // vor dem inneren Augenwinkel brennt nichts

  // noise, stretched lengthwise, that wanders outward
  vec3 c = vec3((xs * 1.05 - t * .85) * o.x, y * 3.4 * o.x, t * .07);
  float n = fFbm(c);
  float det = fFbm(vec3(c.x * 1.6, c.y * 2.4, c.z) + 4.2);
  float q = clamp(1. - abs(2. * fNoise(vec3(c.x * .9, c.y * 4.5, c.z) + 9.) - 1.) * 3., 0., 1.);
  det += .16 * q * q;   // single bright threads

  // closed near the eye; further out the noise eats gaps into it: tongues that end in veils
  float hot = clamp(fuel, 0., 1.);
  float e = fuel + (n - .5) * mix(1.8, .5, hot) - .2;
  float flame = smoothstep(-.02, .3, e) * (.08 + .8 * hot) * mix(.25 + 1.3 * det, .9, smoothstep(.82, 1., hot)) * (1. - smoothstep(.88, 1., s));

  // the eye itself: all white, equally bright everywhere, with a narrow calm rim of light
  float temp = max(flame, 1.2 * smoothstep(.02, -.02, d));
  temp = max(temp, .5 * exp(-max(d, 0.) / .05)) * smoothstep(0., .3, k);

  vec3 col = mix(vec3(0.), vec3(.34, .36, .40), smoothstep(0., .3, temp));
  col = mix(col, vec3(.76, .78, .83), smoothstep(.24, .6, temp));
  col = mix(col, vec3(1.), smoothstep(.58, 1.1, temp));
  return col;
}
`;
const FIRE_FACE_MAIN = `
uniform vec4 uEye[2];
uniform float uEyeLo[2];
uniform float uAsp, uTime, uFire, uInk;
uniform vec3 uTint;
uniform vec2 uRes;
uniform int uWhich;
out vec4 o;
void main(){
  vec4 E = uWhich == 0 ? uEye[0] : uEye[1];
  float lo = uWhich == 0 ? uEyeLo[0] : uEyeLo[1];
  float w = max(E.z * uAsp, 1e-4);
  float side = E.x > .5 * (uEye[0].x + uEye[1].x) ? 1. : -1.;
  vec2 p = (gl_FragCoord.xy / uRes - E.xy) * vec2(uAsp, 1.) / w;
  p.x *= side;
  vec3 c = fireEye(p, E.w / w, lo / w, uTime + float(uWhich) * 7.3, uFire, vec2(.85, 1.1));
  float m = max(c.r, max(c.g, c.b));
  o = uInk > .5 ? vec4(uTint * m * 1.5, m * 1.5) : vec4(c / sqrt(max(m, 1e-5)), 0.);
}`;

// ── face data: base64 Float32 / Uint16 as written by the study and entwicklung/face/face-from-glb.js ──
const buf = s => { const b = atob(s), u = new Uint8Array(b.length); for (let i = 0; i < b.length; i++) u[i] = b.charCodeAt(i); return u.buffer; };
const F32 = s => new Float32Array(buf(s)), U16 = s => new Uint16Array(buf(s));
export function decodeModel(D) {
  return { name: D.name || '', builtin: !!D.builtin, targets: D.targets, eyeLoops: D.eyeLoops || [],
    head: { P: F32(D.head.P), N: F32(D.head.N), I: U16(D.head.I), F: F32(D.head.F), T: F32(D.head.T) },
    eyes: [D.eyeLeft, D.eyeRight].filter(Boolean).map(e => ({ P: F32(e.P), N: F32(e.N), I: U16(e.I), piv: e.piv })) };
}

// ── visemes, expressions (the study's) ──
const sym = (n, v) => ({ [n + '_L']: v, [n + '_R']: v });
const VIS = {
  A: { jawOpen: .5, ...sym('mouthLowerDown', .35), ...sym('mouthUpperUp', .15) },
  E: { jawOpen: .28, ...sym('mouthStretch', .4), ...sym('mouthSmile', .2), ...sym('mouthLowerDown', .25) },
  I: { jawOpen: .13, ...sym('mouthSmile', .45), ...sym('mouthStretch', .35) },
  O: { jawOpen: .36, mouthFunnel: .6, mouthPucker: .25 },
  U: { jawOpen: .14, mouthPucker: .75, mouthFunnel: .35 },
  M: { jawOpen: .04, ...sym('mouthPress', .55), mouthRollLower: .2, mouthRollUpper: .12 },
  F: { jawOpen: .07, mouthRollLower: .55, ...sym('mouthUpperUp', .3) },
  S: { jawOpen: .07, ...sym('mouthStretch', .3), ...sym('mouthSmile', .18) },
  SCH: { jawOpen: .12, mouthFunnel: .5, mouthPucker: .35, mouthShrugUpper: .2 },
  L: { jawOpen: .24, ...sym('mouthLowerDown', .15) },
  K: { jawOpen: .2 },
  R: {},
};
export const EXPRESSIONS = {
  neutral: { w: {}, pose: [0, 0, 0], gaze: [0, 0] },
  freundlich: { w: { ...sym('mouthSmile', .55), ...sym('cheekSquint', .4), ...sym('eyeSquint', .3), ...sym('mouthDimple', .25), browInnerUp: .1 }, pose: [0, -.02, .03], gaze: [0, 0] },
  neugierig: { w: { browInnerUp: .55, ...sym('browOuterUp', .5), ...sym('eyeWide', .35), ...sym('mouthSmile', .12) }, pose: [.03, .03, -.06], gaze: [.04, .02] },
  nachdenklich: { w: { ...sym('browDown', .3), browInnerUp: .3, ...sym('mouthPress', .35), mouthRollLower: .15, mouthLeft: .25, ...sym('eyeSquint', .15) }, pose: [-.05, .04, .04], gaze: [-.13, .07] },
  skeptisch: { w: { browDown_L: .5, browOuterUp_R: .55, eyeSquint_L: .35, mouthPress_L: .25, mouthSmile_R: .2, mouthRight: .15 }, pose: [.05, -.02, .03], gaze: [.03, 0] },
  ueberrascht: { w: { browInnerUp: .85, ...sym('browOuterUp', .8), ...sym('eyeWide', .7), jawOpen: .22, mouthFunnel: .25 }, pose: [0, .05, 0], gaze: [0, .02] },
  // asleep: eyes shut, head down (Trinity erwacht after the first setup, as in the promo film); not among the moods to pick
  schlaf: { w: { eyeBlink_L: 1, eyeBlink_R: 1, eyeLookDown_L: .8, eyeLookDown_R: .8 }, pose: [0, -.55, .02], gaze: [0, -.4] },
};
const AUTO = [['neutral', 30], ['freundlich', 26], ['neugierig', 16], ['nachdenklich', 14], ['skeptisch', 9], ['ueberrascht', 5]];

/** Text → visemes with timing (German letters, the study's rules). */
export function phonemes(text) {
  const s = String(text).toLowerCase(), out = []; let t = 0, i = 0, word = true;
  const push = (v, d) => { out.push({ v, t0: t, d, ci: i, ws: word && v !== 'R' }); if (v !== 'R') word = false; t += d; };
  while (i < s.length) {
    const c = s[i], two = s.slice(i, i + 2), three = s.slice(i, i + 3);
    if (three === 'sch') { push('SCH', .11); i += 3; continue; }
    if (two === 'ei' || two === 'ai') { push('A', .1); push('I', .09); i += 2; continue; }
    if (two === 'au') { push('A', .1); push('U', .09); i += 2; continue; }
    if (two === 'eu' || two === 'äu') { push('O', .1); push('I', .09); i += 2; continue; }
    if (two === 'ie') { push('I', .15); i += 2; continue; }
    if (two === 'ch') { push('K', .08); i += 2; continue; }
    if (/[.!?;:]/.test(c)) { push('R', .3); word = true; i++; continue; }
    if (c === ',') { push('R', .17); word = true; i++; continue; }
    if (/\s/.test(c)) { push('R', .05); word = true; i++; continue; }
    const v = 'aA äE eE iI yI oO öO uU üU'.split(' ').find(p => p[0] === c);
    if (v) { push(v[1], s[i + 1] === c || s[i + 1] === 'h' ? .16 : .11); i++; continue; }
    if ('mbp'.includes(c)) push('M', .085);
    else if ('fvw'.includes(c)) push('F', .08);
    else if ('szßcx'.includes(c)) push('S', .08);
    else if (c === 'j') push('I', .06);
    else if ('lndt'.includes(c)) push('L', .065);
    else if ('kghrq'.includes(c)) push('K', .065);
    i++;
  }
  return { list: out, total: t };
}

/** A CSS colour (any form the browser understands) → [r, g, b] in 0..1, resolved by the browser itself. */
function cssColor(value, el) {
  const probe = document.createElement('span');
  probe.style.color = value; probe.style.display = 'none';
  (el || document.body).appendChild(probe);
  const n = (getComputedStyle(probe).color.match(/[\d.]+/g) || ['0', '0', '0']).slice(0, 3).map(Number);
  probe.remove();
  return n.map(v => v / 255);
}
const lum = c => .2126 * c[0] + .7152 * c[1] + .0722 * c[2];

// at this height (css px) and above, the face shows all its points; smaller, it thins out instead of filling up
const FACE_PX = 320;

export function createFace(canvas, settings = {}) {
  const gl = canvas.getContext('webgl2', { antialias: false, alpha: true, premultipliedAlpha: false });
  if (!gl || !gl.getExtension('EXT_color_buffer_float')) return null;

  // particle count fits the size the face is drawn at
  const cssW = canvas.clientWidth || 200;
  const [PW, PH] = cssW < 140 ? [128, 96] : cssW < 360 ? [192, 128] : cssW < 700 ? [256, 160] : [320, 256];
  const N = PW * PH;
  let seed = 1337; const rnd = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296);
  const bindA = new Float32Array(N * 4), bindB = new Float32Array(N * 4), homes = new Float32Array(N * 4);
  for (let p = 0; p < N; p++) { bindB[4 * p + 2] = rnd(); bindB[4 * p + 3] = rnd(); const g = Math.sqrt(-2 * Math.log(1 - rnd() * .999)) * Math.cos(rnd() * Math.PI * 2);
    // free points start a little outside the face and thin out towards the outside: none piled up on the face, and
    // no dense ring hugging it like the back of a head
    const r = Math.min(3, .42 + .7 * Math.abs(g)), w = rnd() * Math.PI * 2; homes[4 * p] = r * Math.cos(w); homes[4 * p + 1] = r * Math.sin(w); }

  const cfg = { pres: 85, surf: 55, eyes: 65, mouth: 60, nose: 40, flow: 50, size: 100, color: 'tint', tint: '', expression: 'auto', field: true, wire: false, offsetY: 8 };
  const ctl = {};
  const reduce = matchMedia('(prefers-reduced-motion: reduce)');

  function triTable(P, I, wt, off) {
    const nt = I.length / 3, cum = new Float64Array(nt); let s = 0;
    for (let t = 0; t < nt; t++) {
      const a = I[3 * t], b = I[3 * t + 1], c = I[3 * t + 2];
      const area = Math.abs((P[3 * b] - P[3 * a]) * (P[3 * c + 1] - P[3 * a + 1]) - (P[3 * c] - P[3 * a]) * (P[3 * b + 1] - P[3 * a + 1])) / 2;
      s += area * wt(a, b, c); cum[t] = s;
    }
    return { cum, sum: s, I, off };
  }
  function pick(tab) {
    const r = rnd() * tab.sum; let lo = 0, hi = tab.cum.length - 1;
    while (lo < hi) { const m = (lo + hi) >> 1; if (tab.cum[m] < r) lo = m + 1; else hi = m; }
    return lo;
  }
  const mean = arr => (a, b, c) => (arr[a] + arr[b] + arr[c]) / 3;

  // model-dependent state, filled by prepare()
  let model = null, head, eyes, eyeLoops, eyeOff, TN, NT = 0, HV, VCOUNT, VH, TI = {}, vbuf, morphed, E, V, TE, TV, W;
  const ti = n => TI[n];

  function prepare(m) {
    model = m; head = m.head; eyes = m.eyes || []; eyeLoops = m.eyeLoops || [];
    TN = m.targets; NT = TN.length; HV = head.P.length / 3;
    eyeOff = []; let o = HV; for (const e of eyes) { eyeOff.push(o); o += e.P.length / 3; }
    VCOUNT = o; VH = Math.ceil(VCOUNT / VW);
    TI = Object.fromEntries(TN.map((n, i) => [n, i]));
    E = new Float32Array(NT); V = new Float32Array(NT); TE = new Float32Array(NT); TV = new Float32Array(NT); W = new Float32Array(NT);
    morphed = new Float32Array(HV * 3); vbuf = new Float32Array(VW * VH * 2);
    for (const e of eyes) {
      const n = e.P.length / 3, d = [];
      for (let i = 0; i < n; i++) d.push([Math.hypot(e.P[3 * i] - e.piv[0], e.P[3 * i + 1] - e.piv[1], e.P[3 * i + 2] - e.piv[2]), i]);
      d.sort((a, b) => b[0] - a[0]);
      const f = [0, 0, 0], k = Math.max(4, Math.floor(n * .05));
      for (let j = 0; j < k; j++) { const i = d[j][1]; f[0] += e.P[3 * i] - e.piv[0]; f[1] += e.P[3 * i + 1] - e.piv[1]; f[2] += e.P[3 * i + 2] - e.piv[2]; }
      const l = Math.hypot(...f) || 1; e.fwd = f.map(v => v / l);
      if (!m.builtin && e.fwd[2] < .8) e.fwd = [0, 0, 1];
    }
    const w = { surf: new Float32Array(HV), eye: new Float32Array(HV), lip: new Float32Array(HV), brow: new Float32Array(HV), nose: new Float32Array(HV) };
    for (let i = 0; i < HV; i++) {
      const x = head.P[3 * i], y = head.P[3 * i + 1];
      const nx = head.N[3 * i], ny = head.N[3 * i + 1], nz = head.N[3 * i + 2];
      const fade = sstep(-.95, -.62, y) * (1 - sstep(.95, 1.25, y)) * (1 - sstep(.6, .86, Math.abs(x)));
      const facing = Math.max(0, nz), shade = Math.max(0, nx * LIGHT[0] + ny * LIGHT[1] + nz * LIGHT[2]);
      // the front of the head only: at the temples the side of the head up to just before the ear (in a model facing
      // +z the ear sits near z -.6), lower down only to the edge of the jaw, so neither the jaw's angle nor the root
      // of the neck stays; below the jaw only the front of the neck — turned, those parts would crowd together and
      // show more of her back than her face
      const z = head.P[3 * i + 2];
      const cut = -.5 + .45 * (1 - sstep(-.3, .2, y));   // how far back: -.5 at the temples, -.05 from the mouth down
      const neck = 1 - (1 - sstep(-.75, -.5, y)) * (1 - sstep(-.25, .1, z));
      const mask = sstep(cut - .2, cut + .1, z) * neck * (1 - sstep(.85, 1.1, y));
      w.surf[i] = fade * mask * Math.pow(facing, 1.2) * (.08 + Math.pow(shade, 2.5));
      const front = nz > -.05 ? 1 : 0;
      w.eye[i] = fade * front * Math.pow(head.F[4 * i], 1.5);
      w.lip[i] = fade * front * Math.pow(head.F[4 * i + 1], 1.5);
      w.brow[i] = fade * front * Math.pow(sstep(.3, .9, head.F[4 * i + 2]), 2);
      w.nose[i] = fade * front * Math.pow(head.F[4 * i + 3], 1.2) * (.25 + shade);
    }
    const tabs = { 1: triTable(head.P, head.I, mean(w.surf), 0), 2: triTable(head.P, head.I, mean(w.eye), 0), 3: triTable(head.P, head.I, mean(w.lip), 0),
      4: triTable(head.P, head.I, mean(w.brow), 0), 7: triTable(head.P, head.I, mean(w.nose), 0) };
    eyes.slice(0, 2).forEach((e, k) => {
      if (!m.builtin) {
        let R = 0; for (let i = 0; i < e.P.length; i += 3) R = Math.max(R, Math.hypot(e.P[i] - e.piv[0], e.P[i + 1] - e.piv[1], e.P[i + 2] - e.piv[2]));
        tabs[5 + k] = triTable(e.P, e.I, (a, b, c) => {
          const cx = (e.P[3 * a] + e.P[3 * b] + e.P[3 * c]) / 3 - e.piv[0], cy = (e.P[3 * a + 1] + e.P[3 * b + 1] + e.P[3 * c + 1]) / 3 - e.piv[1], cz = (e.P[3 * a + 2] + e.P[3 * b + 2] + e.P[3 * c + 2]) / 3 - e.piv[2];
          const along = cx * e.fwd[0] + cy * e.fwd[1] + cz * e.fwd[2]; if (along <= 0) return 0;
          const rp = Math.sqrt(Math.max(0, cx * cx + cy * cy + cz * cz - along * along)) / (R || 1);
          return rp < .17 ? 0 : rp < .42 ? 1 : rp < .7 ? .1 : 0;
        }, eyeOff[k]);
        return;
      }
      tabs[5 + k] = triTable(e.P, e.I, (a, b, c) => {
        const cx = (e.P[3 * a] + e.P[3 * b] + e.P[3 * c]) / 3 - e.piv[0], cy = (e.P[3 * a + 1] + e.P[3 * b + 1] + e.P[3 * c + 1]) / 3 - e.piv[1], cz = (e.P[3 * a + 2] + e.P[3 * b + 2] + e.P[3 * c + 2]) / 3 - e.piv[2];
        const cs = (cx * e.fwd[0] + cy * e.fwd[1] + cz * e.fwd[2]) / (Math.hypot(cx, cy, cz) || 1);
        if (cs > .985) return 0;
        if (cs > .91) return 1;
        if (cs > .7) return .12;
        return 0;
      }, eyeOff[k]);
    });
    const share = [.42, .38, .035, .055, .025, .02, .02, .045];
    for (let k = 2; k < 8; k++) if (!tabs[k] || !(tabs[k].sum > 0)) { share[1] += share[k]; share[k] = 0; }
    const bounds = []; let acc = 0; for (const s of share) { acc += s; bounds.push(acc); }
    seed = 1337;
    for (let p = 0; p < N; p++) {
      const r = (p + .5) / N; let kind = bounds.findIndex(b => r < b); if (kind < 0) kind = 0;
      if (kind === 0) { bindA.fill(0, 4 * p, 4 * p + 4); continue; }
      const tab = tabs[kind], t = pick(tab);
      const r1 = Math.sqrt(rnd()), r2 = rnd();
      bindA.set([tab.I[3 * t] + tab.off, tab.I[3 * t + 1] + tab.off, tab.I[3 * t + 2] + tab.off, kind], 4 * p);
      bindB[4 * p] = 1 - r1; bindB[4 * p + 1] = r1 * (1 - r2);
    }
  }

  // ── GL ──
  function sh(type, src) { const s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s); if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw Error(gl.getShaderInfoLog(s)); return s; }
  function prog(vs, fs) { const p = gl.createProgram(); gl.attachShader(p, sh(gl.VERTEX_SHADER, vs)); gl.attachShader(p, sh(gl.FRAGMENT_SHADER, fs)); gl.linkProgram(p); if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw Error(gl.getProgramInfoLog(p)); const u = {}; const n = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS); for (let i = 0; i < n; i++) { const a = gl.getActiveUniform(p, i); u[a.name.replace('[0]', '')] = gl.getUniformLocation(p, a.name); } return { p, u }; }
  function tex(ifmt, fmt, w, h, data) { const t = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, t); gl.texImage2D(gl.TEXTURE_2D, 0, ifmt, w, h, 0, fmt, gl.FLOAT, data); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE); return t; }

  const HEAD = `#version 300 es
precision highp float; precision highp int; precision highp sampler2D;`;
  const COMMON = `
uniform float uAmt[8];
uniform float uSince;
float joinAt(float k, float sd){
  if (k < 1.5) return 1.1 + sd * 1.9;
  if (k > 4.5 && k < 6.5) return 3.3 + sd * .8;
  if (k > 1.5 && k < 2.5) return 2.8 + sd * 1.;
  return 2.2 + sd * 1.3;
}
float bindAmt(float kind, float rank){ return kind < .5 ? 0. : (rank < uAmt[int(kind + .5)] ? 1. : 0.); }
`;
  const SIM_VS = HEAD + `void main(){ vec2 p = vec2((gl_VertexID<<1)&2, gl_VertexID&2); gl_Position = vec4(p*2.-1., 0., 1.); }`;
  const FLOW = `
vec2 curl(vec2 p, float t){
  vec2 g = vec2(0.);
  vec2 k1=vec2(1.7,2.3), k2=vec2(-2.9,1.4), k3=vec2(3.7,-3.1), k4=vec2(-1.2,-4.4);
  g += 1.00*cos(dot(k1,p)+t*.21)*k1;
  g += 0.70*cos(dot(k2,p)-t*.17)*k2;
  g += 0.45*cos(dot(k3,p)+t*.29)*k3;
  g += 0.35*cos(dot(k4,p)-t*.13)*k4;
  return vec2(g.y, -g.x) * .25;
}`;
  const SIM_FS = HEAD + COMMON + FLOW + `
uniform sampler2D uState, uA, uB, uH, uV;
uniform float uT, uDt, uAsp, uFlow, uChase, uSpread, uBall, uBallR, uCalm, uCurve;
uniform vec2 uCenter, uShift, uVel;
uniform vec4 uHover;
out vec4 o;
vec2 vtx(float i){ int n = int(i + .5); return texelFetch(uV, ivec2(n % ${VW}, n / ${VW}), 0).xy; }
void main(){
  ivec2 c = ivec2(gl_FragCoord.xy);
  vec4 s = texelFetch(uState, c, 0), A = texelFetch(uA, c, 0), B = texelFetch(uB, c, 0);
  vec2 home = texelFetch(uH, c, 0).xy;
  float kind = A.w, sd = B.z, rank = B.w;
  float joined = uSince - joinAt(kind, sd);
  bool bound = bindAmt(kind, rank) > .5 && joined > 0.;
  vec2 S = vec2(uAsp, 1.);
  vec2 P = (s.xy + uShift) * S, V = s.zw * S;   // uShift: the canvas moved, the points stay where they were on screen
  if (bound) {
    vec2 t = vtx(A.x) * B.x + vtx(A.y) * B.y + vtx(A.z) * (1. - B.x - B.y);
    vec2 T = t * S + curl(t * S * 11. + sd * 7., uT * 1.6) * uFlow * (kind < 1.5 ? .006 : .0022);
    if (uBall > .001) {
      // the face's points as a swarm: each one circles the middle on its own orbit, speed and bob,
      // denser inside, loose at the rim — like bees, not a disc
      float u1 = fract(sd * 37.13), u2 = fract(sd * 91.7), u3 = fract(sd * 13.37);
      float rad = uBallR * (.15 + .85 * pow(u1, .6)) * (1. + .18 * sin(uT * (1.3 + 2.1 * u2) + sd * 40.));
      float ph = sd * 6.2832 + uT * (u3 > .5 ? 1. : -1.) * (.9 + 2.4 * u2);
      vec2 Tb = uCenter * S + vec2(cos(ph), sin(ph) * (.55 + .45 * u3)) * rad
              + vec2(sin(uT * 2.7 + sd * 17.), cos(uT * 3.1 + sd * 23.)) * uBallR * .12;
      if (uCalm > .001) {
        // a swarm on one flight path: all points follow the same curve, each a little behind the one in front
        // (lag), spread a little to both sides — a band that flies in place. uCurve 0: a figure eight, 1: Trinity's
        // triangle, which the points draw and so form
        // the triangle: the points spread evenly all the way round, closed; the eight: half of it, a band that flies
        float lag = uCurve < .5 ? u1 * .5 : u1, q = fract(uT * .02 - lag);
        vec2 c;
        if (uCurve < .5) { float w = q * 6.2832; c = vec2(sin(w) * 1.25, sin(w) * cos(w) * 1.15); }
        else {
          // the triangle's corners (point up), the path around them, corners a little rounded by the band's spread
          // equilateral like the logo (ui Trinity mark), its middle on the centre
          vec2 A = vec2(0., 1.04), B = vec2(-.9, -.52), C = vec2(.9, -.52);
          float e = q * 3.; c = e < 1. ? mix(A, B, e) : e < 2. ? mix(B, C, e - 1.) : mix(C, A, e - 2.);
        }
        // each point its own place in the band (anywhere across it, denser in the middle) and its own quick little
        // flight around it: every point lives on its own while the swarm flows along the path together
        float ang = fract(sd * 71.3) * 6.2832, off = sqrt(fract(sd * 19.7)) * .13;
        vec2 own = vec2(cos(ang), sin(ang)) * off
                 + vec2(sin(uT * (1.4 + 2.6 * u2) + sd * 17.), cos(uT * (1.2 + 2.4 * u3) + sd * 23.)) * .045
                 + vec2(sin(uT * (.5 + .7 * u3) + sd * 41.), cos(uT * (.45 + .6 * u2) + sd * 29.)) * .03;
        vec2 Tc = uCenter * S + (c + own) * uBallR;
        Tb = mix(Tb, Tc, uCalm);
      }
      T = mix(T, Tb, uBall);
    }
    vec2 d = T - P; float l = length(d);
    float cap = mix(.7, 4., smoothstep(0., 1.6, joined)) * (1. - .72 * uChase);   // flying: the points trail behind
    vec2 acc = d * 70.; float m = length(acc); if (m > cap) acc *= cap / m;
    acc += curl(P * 1.6, uT) * uFlow * min(l * 10., 1.) * 1.4;
    V += (acc - V * 11.) * uDt;
  } else {
    // while she moves the free points are no fixed ring around her (a donut): each one falls in closer on its own
    // radius, trails behind by its own amount and swirls more; standing, they go back to their places
    float q1 = fract(sd * 53.71), q2 = fract(sd * 17.29);
    vec2 vv = uVel; float vl = length(vv); if (vl > .8) vv *= .8 / vl;
    vec2 hm = home * mix(1., .1 + .9 * q1, uChase);
    vec2 T = uCenter * S + hm * uSpread - vv * S * uChase * (.05 + .45 * q2)
           + curl(home * 2.3 + sd * 5., uT * .8) * (.004 + uFlow * .022 + uChase * .05);
    if (uHover.z > uHover.x) {
      // the element under the pointer pulls the free points close around itself
      vec2 near = clamp(P, uHover.xy * S, uHover.zw * S);
      float pull = 1. - smoothstep(.03, .2, length(P - near));
      T = mix(T, near + (P - near) * .3, pull * .85);
    }
    float k = mix(6., 2.5 + 9. * q2, uChase);   // moving: some follow tightly, some loosely
    vec2 acc = (T - P) * k; float m = length(acc), mc = mix(1.2, 3., uChase); if (m > mc) acc *= mc / m;
    V += (acc - V * 3.) * uDt;
  }
  P += V * uDt;
  o = vec4(P / S, V / S);
}`;
  const PT_VS = HEAD + COMMON + `
uniform sampler2D uState, uA, uB, uO;
uniform float uDpr, uAlpha[8], uPt, uDim, uKeep, uFree, uThin;
uniform vec4 uEye[2];
uniform float uEyeLo[2];
uniform float uCol[4];
uniform vec3 uTint;
uniform float uLevel;
uniform float uAsh, uAspect, uFireOn, uFaceK;
uniform vec2 uTri;
uniform vec3 uHot;
out float vGlow;
out vec3 vStreak;
float rand(float n) { return fract(sin(n * 12.9898 + 7.13) * 43758.5453); }
const vec2 SA = vec2(${glsl(SIGN[0][0])}, ${glsl(SIGN[0][1])}), SB = vec2(${glsl(SIGN[1][0])}, ${glsl(SIGN[1][1])}), SC = vec2(${glsl(SIGN[2][0])}, ${glsl(SIGN[2][1])});
out float vA; out vec3 vC;
const vec3 ROLE[8] = vec3[8](vec3(.42,.56,.74), vec3(.95,.86,.78), vec3(.86,.78,.9), vec3(1.,.36,.42),
                             vec3(1.,.68,.32), vec3(.3,.74,1.), vec3(.3,.74,1.), vec3(1.,.74,.62));
void main(){
  ivec2 c = ivec2(gl_VertexID % ${PW}, gl_VertexID / ${PW});
  vec4 s = texelFetch(uState, c, 0), A = texelFetch(uA, c, 0), B = texelFetch(uB, c, 0);
  float kind = A.w, sd = B.z, rank = B.w;
  float joined = uSince - joinAt(kind, sd);
  float a = uAlpha[0];
  if (bindAmt(kind, rank) > .5) {
    float ka = uAlpha[int(kind + .5)];
    if (kind > 4.5 && kind < 6.5) {
      int e = kind < 5.5 ? 0 : 1; vec4 E = uEye[e];
      vec2 d = s.xy - E.xy;
      float dy = d.y > 0. ? d.y / max(E.w, 1e-4) : -d.y / max(uEyeLo[e], 1e-4);
      float dx = d.x / max(E.z, 1e-4);
      ka *= 1. - smoothstep(.72, 1., dx * dx + dy * dy);
    }
    a = mix(a, ka, smoothstep(0., 1.4, joined));
  }
  a *= smoothstep(0., 1.6, uSince - sd * .9);
  int ki = int(kind + .5);
  float jb = bindAmt(kind, rank) * smoothstep(0., 1.4, joined);
  a *= mix(1., uDim, jb);                          // a small face holds the same points: fainter, not a white blot
  if (fract(sd * 29.31) > uThin) a *= 1. - jb;     // and fewer of them: as many per pixel at any size, never a filled head
  if (bindAmt(kind, rank) < .5) a *= (1. - smoothstep(uKeep - .08, uKeep, fract(sd * 13.7))) * uFree;   // fewer free points once the face stands; none while she moves
  vec3 cRole = mix(ROLE[0], ROLE[ki], jb);
  float m = smoothstep(.012, .16, length(s.zw));
  vec3 cMove = mix(mix(vec3(.38,.6,.95), vec3(1.,.9,.74), min(1., m * 2.)), vec3(1.,.42,.18), max(0., m * 2. - 1.));
  float lw = uLevel * mix(.18, ki == 3 ? 1. : .55, jb);
  vec3 cSnd = mix(vec3(.6,.74,.96), vec3(1.,.38,.6), lw);
  a *= 1. + uCol[2] * m * 1.6;
  vC = uTint * uCol[0] + cRole * uCol[1] + cMove * uCol[2] + cSnd * uCol[3];
  vA = a * (.7 + .6 * fract(sd * 91.7));
  vec2 aspect = vec2(uAspect, 1.);
  vec2 p = s.xy;
  float size = (1.05 + sd * .95) * uPt;
  vGlow = -1.;
  vStreak = vec3(0.);
  // in the fire her face steps back a little; the points of the iris give way to the fire
  float eyeOff = 1. - smoothstep(0., .3, uFireOn);
  vA *= kind > 4.5 && kind < 6.5 ? eyeOff : kind > 1.5 && kind < 2.5 ? .12 + .88 * eyeOff : kind > 2.5 && kind < 3.5 ? 1. - .7 * uFireOn : 1. - .3 * uFireOn * jb;

  if (uAsh > 0.) {
    // Her face flies into her triangle (face.fire({ burn })). Her points light up from the outside in, along an uneven
    // edge like flames, and each flies in a slight bow, all bowing the same way round, onto the triangle's outline on
    // the side that faces it. Nothing stays behind and no hole opens. When and where: dissolvePlan() (uO).
    if (jb < .5) {
      // the free points around her drift out a little and go out quietly
      float f = smoothstep(0., .55, uAsh);
      p += (p - uTri) * .08 * f;
      vA *= 1. - f;
    } else {
      vec2 O = texelFetch(uO, c, 0).xy;   // x: when it sets off (0 first … 1 last), y: where on the outline it lands
      bool line = rand(sd * 791. + rank * 169.) > .93;   // about one in fourteen stays on the outline: the clean line
      float go = ${glsl(GO[0])} + O.x * ${glsl(GO[1])} + rand(sd * 37.1 + rank * 5.3) * ${glsl(GO[2])};
      float k = clamp((uAsh - go) / (${glsl(DUR[0])} + rand(sd * 53.7 + rank * 2.9) * ${glsl(DUR[1])}), 0., 1.);
      float m = k < .5 ? 4. * k * k * k : 1. - 4. * pow(1. - k, 3.);   // eases in and out
      // hot: it glows a little just before it sets off and cools as it lands
      float heat = smoothstep(go - .09, go + .015, uAsh) * (1. - smoothstep(.75, 1.2, k));
      float e = O.y * 3.;
      vec2 on = e < 1. ? mix(SA, SB, e) : e < 2. ? mix(SB, SC, e - 1.) : mix(SC, SA, e - 2.);
      on += vec2(rand(rank * 89.) - .5, rand(sd * 119.) - .5) * (line ? .0023 : .006);
      vec2 P0 = p * aspect, G = uTri * aspect + on * uFaceK, w = G - P0;
      vec2 bow = (P0 + G) * .5 + vec2(-w.y, w.x) * (.22 + .12 * rand(sd * 71.9 + rank * 8.1));
      float n = 1. - m;
      p = (n * n * P0 + 2. * n * m * bow + m * m * G) / aspect;
      vec2 dir = normalize(n * (bow - P0) + m * (G - bow) + vec2(1e-5, 0.));
      // hot: a little brighter and whiter; in flight fainter, and fainter still the closer together they are towards
      // the end, so where they gather it never turns into a white blot
      vA *= (1. + .4 * heat) * mix(1., .6, smoothstep(0., .3, k)) * (1. - .45 * smoothstep(.45, .85, uAsh));
      vC = mix(vC, uHot, heat);
      size *= 1. + .2 * heat;
      // a short trail while it is fast: drawn longer, as much light as the point
      float trail = heat * sin(3.14159 * k) * .6;
      if (trail > .01) { vStreak = vec3(dir.x, -dir.y, trail); size *= 1. + 4. * trail; vA /= 1. + 2. * trail; }
      if (line) {
        // landed, it becomes part of her sign, which glows briefly when the last ones arrive and then stands calm
        float land = smoothstep(.7, 1., k), flash = exp(-pow((uAsh - .93) * 17., 2.));
        vA = mix(vA, .6 + .5 * flash, land);
        size = mix(size, (2.1 + .6 * sd + flash) * max(uPt, .85), land);
        vC = mix(vC, uHot * vec3(.95, .97, 1.), land);
        if (land > 0.) vGlow = land * (.3 + flash * .5);
      } else vA *= 1. - smoothstep(.35, .92, k);   // the others go into the line as they reach it
    }
  }
  gl_Position = vec4(p * 2. - 1., 0., 1.);
  gl_PointSize = size * uDpr;
}`;
  const PT_FS = HEAD + `
in float vA; in vec3 vC; in float vGlow; in vec3 vStreak; out vec4 o;
void main(){ float d = length(gl_PointCoord - .5); float profile = vGlow < 0. ? 1. - smoothstep(.25,.55,d) : 1. - smoothstep(.09,.41,d) + vGlow * .38 * (1. - smoothstep(0.,.5,d)); if (vStreak.z > .01) { vec2 c = gl_PointCoord - .5; float k = 1. + 4. * vStreak.z, al = dot(c, vStreak.xy), ac = dot(c, vec2(-vStreak.y, vStreak.x)); profile = exp(-9. * (al * al + ac * ac * k * k)) * (1. - smoothstep(.38, .5, d)); } float a = vA * profile; o = vec4(vC * a, a); }`;
  // dark page: points add up and glow; light page: the same points as ink on paper (no glow)
  const COMP_FS = HEAD + `
uniform sampler2D uHdr; uniform float uInk, uEdge; out vec4 o;
void main(){
  vec4 h = texelFetch(uHdr, ivec2(gl_FragCoord.xy), 0);
  // the points fade out towards the edge of their frame, so the face never sits in a hard square
  vec2 q = gl_FragCoord.xy / vec2(textureSize(uHdr, 0)) * 2. - 1.;
  float edge = 1. - smoothstep(.72, 1., length(q));
  h *= mix(1., edge, uEdge);
  if (uInk > .5) {
    float cov = 1. - exp(-h.a * 1.6);
    vec3 ink = h.rgb / max(h.a, 1e-4);
    o = vec4(ink, cov);
  } else {
    vec3 c = h.rgb;
    float m = max(c.r, max(c.g, c.b));
    vec3 v = c / max(1., m);
    v = mix(v, vec3(1.), smoothstep(1.2, 4., m) * .3);
    o = vec4(v, clamp(m, 0., 1.));
  }
}`;
  const WIRE_VS = HEAD + `in vec2 aP; void main(){ gl_Position = vec4(aP * 2. - 1., 0., 1.); }`;
  const WIRE_FS = HEAD + `uniform vec3 uTint; out vec4 o; void main(){ o = vec4(uTint * .16, .16); }`;

  let simP, ptP, wireP, compP;
  try { simP = prog(SIM_VS, SIM_FS); ptP = prog(PT_VS, PT_FS); wireP = prog(WIRE_VS, WIRE_FS); compP = prog(SIM_VS, COMP_FS); }
  catch (e) { console.warn('face:', e.message); return null; }
  // the fire layer of her eyes (face.fire()): compiled when first asked for, so a face that never burns pays nothing
  let fireP = null, fireFailed = false;
  function firePrograms() {
    if (fireP || fireFailed) return !!fireP;
    try { fireP = prog(SIM_VS, HEAD + FIRE_GLSL + FIRE_FACE_MAIN); }
    catch (e) { fireFailed = true; console.warn('face fire:', e.message); }
    return !!fireP;
  }

  const texA = tex(gl.RGBA32F, gl.RGBA, PW, PH, null), texB = tex(gl.RGBA32F, gl.RGBA, PW, PH, null), texH = tex(gl.RGBA32F, gl.RGBA, PW, PH, homes);
  let texV = null;
  const state = [0, 1].map(() => tex(gl.RGBA32F, gl.RGBA, PW, PH, null));
  const fbo = state.map(t => { const f = gl.createFramebuffer(); gl.bindFramebuffer(gl.FRAMEBUFFER, f); gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, t, 0); return f; });
  gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  let cur = 0, since = 0;
  function intro(skip) {
    const s = new Float32Array(N * 4);
    const asp = canvas.width / canvas.height || 1, sp = spread() * 1.6;
    for (let i = 0; i < N; i++) { s[4 * i] = place.x + homes[4 * i] * sp / asp; s[4 * i + 1] = place.y + homes[4 * i + 1] * sp; }
    gl.bindTexture(gl.TEXTURE_2D, state[cur]); gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, PW, PH, gl.RGBA, gl.FLOAT, s);
    since = skip ? 4.5 : 0;
  }
  const emptyVao = gl.createVertexArray();
  const wireVao = gl.createVertexArray(), wireBuf = gl.createBuffer(), eBuf = gl.createBuffer();
  gl.bindVertexArray(wireVao);
  gl.bindBuffer(gl.ARRAY_BUFFER, wireBuf);
  const loc = gl.getAttribLocation(wireP.p, 'aP'); gl.enableVertexAttribArray(loc); gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);
  gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, eBuf);
  gl.bindVertexArray(null);
  let edgeCount = 0;

  function upload() {
    gl.bindTexture(gl.TEXTURE_2D, texA); gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, PW, PH, gl.RGBA, gl.FLOAT, bindA);
    gl.bindTexture(gl.TEXTURE_2D, texB); gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, PW, PH, gl.RGBA, gl.FLOAT, bindB);
    if (texV) gl.deleteTexture(texV);
    texV = tex(gl.RG32F, gl.RG, VW, VH, vbuf);
    const seen = new Set(), out = [];
    const add = (I, off) => { for (let t = 0; t < I.length; t += 3) for (let k = 0; k < 3; k++) { const a = I[t + k] + off, b = I[t + (k + 1) % 3] + off; const key = a < b ? a * 4194304 + b : b * 4194304 + a; if (!seen.has(key)) { seen.add(key); out.push(a, b); } } };
    add(head.I, 0); eyes.forEach((e, k) => add(e.I, eyeOff[k]));
    const edges = new Uint32Array(out); edgeCount = edges.length;
    gl.bindVertexArray(wireVao);
    gl.bindBuffer(gl.ARRAY_BUFFER, wireBuf); gl.bufferData(gl.ARRAY_BUFFER, vbuf.byteLength, gl.DYNAMIC_DRAW);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, eBuf); gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, edges, gl.STATIC_DRAW);
    gl.bindVertexArray(null);
  }

  // ── where the face stands (a damped spring: it flies), what it looks at, what the pointer is on ──
  const place = { x: .5, y: .54, s: 1, tx: .5, ty: .54, ts: 1, vx: 0, vy: 0, vs: 0, chase: 0, ball: 0, ballT: 0, keep: 1, pull: 0, calm: 0, calmT: 0, curve: 1 };
  let move = null;                 // a flight as a ball: { x, y, s, stage: gather | go, t, hold }
  /** How far the face reaches on the canvas (in its own units, y up): the free points gather inside this. */
  const spread = () => Math.min(.6, 1.05 * (canvas.width / canvas.height || 1)) * (ctl.size || 1) * place.s * 1.1 * (ctl.room || 1);
  let look = null;
  const shiftU = new Float32Array(2);   // how far the canvas moved since the last step (its own units)
  const hoverU = new Float32Array(4);
  function fly(dt) {
    if (move) {
      move.t += dt;
      if (move.stage === 'gather') { place.ballT = 1; if (move.t > .7) { move.stage = 'go'; place.tx = move.x; place.ty = move.y; place.ts = move.s; } }
      else if (!move.hold && Math.hypot(place.tx - place.x, place.ty - place.y) < .01 && Math.hypot(place.vx, place.vy) < .04) { place.ballT = 0; move = null; }
    }
    place.ball += (place.ballT - place.ball) * (1 - Math.exp(-dt * 4));
    place.calm += (place.calmT - place.calm) * (1 - Math.exp(-dt * 1.5));
    // once the face stands, few free points stay — the smaller the face, the fewer
    place.keep += ((since > 4.6 ? .15 + .55 * Math.min(1, place.s * place.s) : 1) - place.keep) * (1 - Math.exp(-dt * 1.2));
    const w = place.pull || 4.2;
    for (const k of ['x', 'y', 's']) {
      const v = 'v' + k, a = w * w * (place['t' + k] - place[k]) - 2 * w * place[v];
      place[v] += a * dt; place[k] += place[v] * dt;
    }
    const speed = Math.hypot(place.vx, place.vy) + Math.abs(place.vs) * .5;
    place.chase += (Math.min(1, speed * 3.5) - place.chase) * (1 - Math.exp(-dt * 6));
  }

  // ── animation: expression layer (slow) and speech layer (fast) ──
  const put = (arr, o, k = 1) => { for (const n in o) { const i = TI[n]; if (i !== undefined) arr[i] = Math.max(arr[i], o[n] * k); } };
  const expr = { mode: 'auto', cur: 'neutral', k: 1, next: 2.5, pose: [0, 0, 0], gaze: [0, 0] };
  function chooseAuto() {
    const tot = AUTO.reduce((s, a) => s + a[1], 0); let r = Math.random() * tot;
    for (const [n, w] of AUTO) { if ((r -= w) < 0) { if (n === expr.cur && n !== 'neutral') return chooseAuto(); expr.cur = n; break; } }
    expr.k = .55 + Math.random() * .45; expr.next = expr.cur === 'neutral' ? 2 + Math.random() * 3 : 3 + Math.random() * 4;
  }
  // rate: how fast the mouth runs through the text; lag: at most this many seconds behind the text (it speeds up, then skips)
  const speech = { on: false, t: 0, seq: null, idx: 0, emph: 1, hold: false, rate: 1, lag: 0 };
  const idxAt = t => { const Ls = speech.seq.list; let i = 0; while (i < Ls.length - 1 && t > Ls[i].t0 + Ls[i].d) i++; return i; };
  const anim = { ly: 0, lp: 0, lg: 0, blink: 0, nextBlink: 1.5, blinkT: -1, gaze: [0, 0], gazeT: [0, 0], nextGaze: 1, t: 0, talk: 0, pulse: 0 };
  function animate(dt) {
    anim.t += dt; TE.fill(0); TV.fill(0);
    if (expr.mode === 'auto' && (expr.next -= dt) < 0) chooseAuto();
    const ex = EXPRESSIONS[expr.cur] || EXPRESSIONS.neutral, ek = expr.mode === 'auto' ? expr.k : 1;
    put(TE, ex.w, ek * (speech.on ? .7 : 1));
    put(TE, sym('mouthSmile', .06));
    put(TE, { browInnerUp: .05 + .04 * Math.sin(anim.t * .7) });
    anim.pulse = Math.max(0, anim.pulse - dt * 2.2);
    put(TE, { browInnerUp: anim.pulse * .45, ...sym('browOuterUp', anim.pulse * .35) });
    for (let k = 0; k < 3; k++) expr.pose[k] += (ex.pose[k] * ek - expr.pose[k]) * (1 - Math.exp(-dt * 2.5));
    for (let k = 0; k < 2; k++) expr.gaze[k] += (ex.gaze[k] * ek - expr.gaze[k]) * (1 - Math.exp(-dt * 4));
    let talk = 0;
    if (speech.on) {
      if (speech.lag > 0) {
        const behind = speech.seq.total - speech.t;
        speech.rate = behind > speech.lag ? Math.min(2, behind / speech.lag) : 1;
        if (behind > 2 * speech.lag) { speech.t = speech.seq.total - 2 * speech.lag; speech.idx = idxAt(speech.t); }
      }
      speech.t += dt * speech.rate;
      const Ls = speech.seq.list, prev = speech.idx;
      while (speech.idx < Ls.length - 1 && speech.t > Ls[speech.idx].t0 + Ls[speech.idx].d) speech.idx++;
      if (speech.t > speech.seq.total + .25) { if (speech.hold) { speech.t = 0; speech.idx = 0; } else speech.on = false; }
      else {
        const ph = Ls[speech.idx]; put(TV, VIS[ph.v], speech.emph); talk = ph.v === 'R' ? 0 : 1;
        if (speech.idx !== prev && ph.ws && Math.random() < .3) anim.pulse = .7 + Math.random() * .3;
        if (ph.v === 'R' && ph.d > .2) speech.emph = .85 + Math.random() * .3;
      }
    }
    anim.talk += (talk - anim.talk) * (1 - Math.exp(-dt * 8));
    if ((anim.nextGaze -= dt) < 0) { anim.nextGaze = 1.2 + Math.random() * 3; const r = talk ? .4 : 1; anim.gazeT = [(Math.random() - .5) * .2 * r, (Math.random() - .5) * .09 * r]; }
    let ly = 0, lp = 0;
    const asp = canvas.width / canvas.height || 1;
    if (Math.hypot(place.vx, place.vy) > .03) { ly = Math.max(-.6, Math.min(.6, place.vx * asp * 2.2)); lp = Math.max(-.3, Math.min(.3, -place.vy * 1.4)); }
    else if (look) { ly = Math.max(-.6, Math.min(.6, (look.x - place.x) * asp * 1.1)); lp = Math.max(-.3, Math.min(.3, -(look.y - place.y) * .9)); }
    // flying: the head turns quickly into the direction; looking at something: slowly, eyes first
    const flying = Math.hypot(place.vx, place.vy) > .03, kl = 1 - Math.exp(-dt * (flying ? 3 : 1.1));
    anim.ly += (ly - anim.ly) * kl; anim.lp += (lp - anim.lp) * kl; anim.lg += (ly * .5 - anim.lg) * (1 - Math.exp(-dt * (flying ? 8 : 2.5)));
    for (let k = 0; k < 2; k++) anim.gaze[k] += (anim.gazeT[k] + expr.gaze[k] + (k ? -anim.lp * .4 : anim.lg) - anim.gaze[k]) * (1 - Math.exp(-dt * 22));
    if (anim.gaze[1] > 0) put(TE, sym('eyeLookUp', anim.gaze[1] * 3)); else put(TE, sym('eyeLookDown', -anim.gaze[1] * 3));
    const ke = 1 - Math.exp(-dt * 3.2), kv = 1 - Math.exp(-dt * 20);
    for (let i = 0; i < NT; i++) { E[i] += (TE[i] - E[i]) * ke; V[i] += (TV[i] - V[i]) * kv; W[i] = Math.min(1, Math.max(E[i], V[i])); }
    const j = ti('jawOpen'); if (j !== undefined) W[j] = Math.min(1, E[j] + V[j]);
    if ((anim.nextBlink -= dt) < 0 && anim.blinkT < 0) { anim.blinkT = 0; anim.nextBlink = 2.2 + Math.random() * 4; }
    let b = 0; if (anim.blinkT >= 0) { anim.blinkT += dt; const d = .17; b = anim.blinkT > d ? 0 : Math.sin(Math.PI * anim.blinkT / d); if (anim.blinkT > d) anim.blinkT = -1; }
    anim.blink = b;
    for (const n of ['eyeBlink_L', 'eyeBlink_R']) { const i = ti(n); if (i !== undefined) W[i] = Math.max(W[i], b); }
  }

  // ── morph + project on the CPU ──
  const eyeU = new Float32Array(8), eyeLo = new Float32Array(2);
  function project(asp, size) {
    morphed.set(head.P);
    const T = head.T;
    for (let k = 0; k < NT; k++) { const w = W[k]; if (w < .002) continue; const o = k * HV * 3; for (let i = 0; i < HV * 3; i++) morphed[i] += w * T[o + i]; }
    const t = anim.t, talk = anim.talk;
    const yaw = .05 * Math.sin(t * .31) + .03 * Math.sin(t * .73) + expr.pose[0] + anim.ly;
    const pitch = .03 * Math.sin(t * .41) + .018 * talk + expr.pose[1] + anim.lp;
    const roll = .015 * Math.sin(t * .23) + expr.pose[2];
    const cy = Math.cos(yaw), sy = Math.sin(yaw), cp = Math.cos(pitch), sp = Math.sin(pitch), cr = Math.cos(roll), sr = Math.sin(roll);
    const C = [0, .06, .1];
    const s = Math.min(.6, 1.05 * asp) * size * place.s, sx = s / asp, syy = s;
    const putV = (j, x, y, z) => {
      x -= C[0]; y -= C[1]; z -= C[2];
      const X = cy * x + sy * z; let Z = -sy * x + cy * z;
      const Y = cp * y - sp * Z; Z = sp * y + cp * Z;
      const X2 = cr * X - sr * Y, Y2 = sr * X + cr * Y;
      vbuf[2 * j] = place.x + .5 * X2 * sx; vbuf[2 * j + 1] = place.y + .5 * Y2 * syy;
    };
    for (let i = 0; i < HV; i++) putV(i, morphed[3 * i], morphed[3 * i + 1], morphed[3 * i + 2]);
    const gx = anim.gaze[0], gy = anim.gaze[1], cgx = Math.cos(gx), sgx = Math.sin(gx), cgy = Math.cos(gy), sgy = Math.sin(gy);
    eyes.forEach((e, k) => {
      const off = eyeOff[k], p = e.piv, n = e.P.length / 3;
      let x0 = 9, x1 = -9, y0 = 9, y1 = -9;
      for (let i = 0; i < n; i++) {
        const x = e.P[3 * i] - p[0], y = e.P[3 * i + 1] - p[1], z0 = e.P[3 * i + 2] - p[2];
        const X = cgx * x + sgx * z0, Z = -sgx * x + cgx * z0;
        const Y = cgy * y + sgy * Z, Z2 = -sgy * y + cgy * Z;
        putV(off + i, X + p[0], Y + p[1], Z2 + p[2]);
        const u = vbuf[2 * (off + i)], w = vbuf[2 * (off + i) + 1]; x0 = Math.min(x0, u); x1 = Math.max(x1, u); y0 = Math.min(y0, w); y1 = Math.max(y1, w);
      }
      if (k > 1) return;
      const Lp = eyeLoops[k];
      if (Lp && Lp.length) {
        let mx = 0, my = 0; x0 = 9; x1 = -9; y0 = 9; y1 = -9;
        for (const v of Lp) { const u = vbuf[2 * v], w = vbuf[2 * v + 1]; mx += u; my += w; x0 = Math.min(x0, u); x1 = Math.max(x1, u); y0 = Math.min(y0, w); y1 = Math.max(y1, w); }
        mx /= Lp.length; my /= Lp.length;
        eyeU.set([mx, my, (x1 - x0) / 2, Math.max(1e-4, y1 - my)], 4 * k); eyeLo[k] = Math.max(1e-4, my - y0);
      } else {
        const mx = (x0 + x1) / 2, my = (y0 + y1) / 2, open = 1 - .97 * anim.blink;
        eyeU.set([mx, my, (x1 - x0) * .42, Math.max(1e-4, (y1 - y0) * .34 * open)], 4 * k); eyeLo[k] = Math.max(1e-4, (y1 - y0) * .34 * open);
      }
    });
  }

  // ── colours from the theme ──
  let bg = [0, 0, 0], ink = false;   // ink: light page, points drawn as ink instead of light
  const colW = new Float32Array([1, 0, 0, 0]), tint = new Float32Array(3), tintTo = new Float32Array(3);
  const MODES = ['tint', 'roles', 'move', 'sound'];
  function readTheme() {
    bg = cssColor('var(--bg)', canvas.parentElement);
    ink = lum(bg) > .5;
    tintTo.set(cssColor(cfg.tint || 'var(--text)', canvas.parentElement));
  }

  // ── settings ──
  function set(next = {}) {
    Object.assign(cfg, next);
    const p = v => Math.min(100, Math.max(0, +v || 0)) / 100;
    ctl.pres = p(cfg.pres); ctl.surf = p(cfg.surf); ctl.eyes = p(cfg.eyes); ctl.mouth = p(cfg.mouth); ctl.nose = p(cfg.nose);
    ctl.flow = p(cfg.flow) * (reduce.matches ? .3 : 1);
    ctl.size = Math.min(140, Math.max(50, +cfg.size || 100)) / 100;
    ctl.offsetY = (+cfg.offsetY || 0) / 100;
    ctl.room = Math.min(2, Math.max(.5, +cfg.room || 1));   // how far the free points reach around her (1: as always)
    ctl.edge = cfg.edge !== false;
    if (!placed) { place.y = place.ty = .5 + .5 * ctl.offsetY; }
    ctl.field = cfg.field !== false;
    ctl.colMode = Math.max(0, MODES.indexOf(cfg.color));
    if (next.expression !== undefined && !phaseNow) mood(cfg.expression);
    readTheme();
  }
  function mood(name) {
    if (!name || name === 'auto') { if (expr.mode !== 'auto') { expr.mode = 'auto'; expr.next = 0; } }
    else if (EXPRESSIONS[name]) { expr.mode = 'fixed'; expr.cur = name; expr.k = 1; }
  }
  let phaseNow = '', placed = false, triTo = false;

  // ── loop ──
  let dpr = 1, last = performance.now(), Tt = 0, hdr = null, raf = 0, alive = true, visible = true, resting = false;
  const hdrFbo = gl.createFramebuffer();
  function resize() {
    dpr = Math.min(devicePixelRatio || 1, 2);
    const w = Math.max(1, Math.round(canvas.clientWidth * dpr)), h = Math.max(1, Math.round(canvas.clientHeight * dpr));
    if (w === canvas.width && h === canvas.height && hdr) return;
    canvas.width = w; canvas.height = h;
    if (hdr) gl.deleteTexture(hdr);
    hdr = tex(gl.RGBA16F, gl.RGBA, w, h, null);
    gl.bindFramebuffer(gl.FRAMEBUFFER, hdrFbo); gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, hdr, 0);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  }
  const ro = new ResizeObserver(resize); ro.observe(canvas);
  const io = new IntersectionObserver(es => { visible = es.some(e => e.isIntersecting); if (visible && alive && !raf) { last = performance.now(); raf = requestAnimationFrame(frame); } }); io.observe(canvas);
  const amt = new Float32Array(8), alpha = new Float32Array(8);
  const bindT = (u, t, unit) => { gl.activeTexture(gl.TEXTURE0 + unit); gl.bindTexture(gl.TEXTURE_2D, t); gl.uniform1i(u, unit); };
  let level = 0, fire = 0, ash = 0;   // fire: her eyes burn (0..1); ash: how far her face has flown into her triangle (0..1)
  const triU = new Float32Array([.5, .5]), hotU = new Float32Array(3);

  // Her face flying into her triangle (fire({ burn })): when each point sets off and where it lands (dissolvePlan(), made
  // on the first fire() for this model from where her points stand on screen), and per eye from when to when the points
  // around it set off (in burn units): the fire in that eye goes out with them.
  let texO = null, planned = null;
  const eyeOut = new Float32Array([2, 2, 2, 2]);
  function plan() {
    if (!model || planned === model || !(Tt > 0)) return;
    planned = model;
    const asp = canvas.width / canvas.height || 1, cx = triTo ? triU[0] : place.x, cy = triTo ? triU[1] : place.y;
    const ids = [], xy = [];
    for (let i = 0; i < N; i++) {
      const kind = Math.round(bindA[4 * i + 3]);
      if (!kind || !(bindB[4 * i + 3] < amt[kind])) continue;   // only the points her face shows (bindAmt in the shaders)
      const a = bindA[4 * i], b = bindA[4 * i + 1], c = bindA[4 * i + 2], u = bindB[4 * i], v = bindB[4 * i + 1], w = 1 - u - v;
      ids.push(i);
      xy.push((vbuf[2 * a] * u + vbuf[2 * b] * v + vbuf[2 * c] * w - cx) * asp, vbuf[2 * a + 1] * u + vbuf[2 * b + 1] * v + vbuf[2 * c + 1] * w - cy);
    }
    const { order, along } = dissolvePlan(xy);
    const data = new Float32Array(N * 2);
    ids.forEach((i, k) => { data[2 * i] = order[k]; data[2 * i + 1] = along[k]; });
    if (texO) gl.deleteTexture(texO);
    texO = tex(gl.RG32F, gl.RG, PW, PH, data);
    for (let e = 0; e < 2; e++) {
      const ex = (eyeU[4 * e] - cx) * asp, ey = eyeU[4 * e + 1] - cy, r = 1.6 * eyeU[4 * e + 2] * asp, go = [];
      for (let k = 0; k < ids.length; k++) if (Math.hypot(xy[2 * k] - ex, xy[2 * k + 1] - ey) < r) go.push(GO[0] + order[k] * GO[1]);
      go.sort((a, b) => a - b);
      eyeOut[2 * e] = go.length ? go[Math.floor(go.length * .1)] : 0;
      eyeOut[2 * e + 1] = go.length ? go[Math.floor(go.length * .7)] + .05 : .3;
    }
  }

  // runs only while the face is on screen and the tab is visible
  function frame(now) {
    raf = 0;
    if (!alive || !visible || resting) return;
    if (document.hidden) { document.addEventListener('visibilitychange', wake, { once: true }); return; }
    raf = requestAnimationFrame(frame);
    const dt = Math.min(1 / 30, Math.max(0, (now - last) / 1000)) || 1 / 30; last = now;
    // timeScale > 1 only for testing in a throttled tab: several steps per frame
    if (model) for (let i = 0, n = Math.max(1, Math.min(30, Math.round(+cfg.timeScale || 1))); i < n; i++) step(dt);
  }
  function wake() { if (alive && !raf) { last = performance.now(); raf = requestAnimationFrame(frame); } }
  function step(dt) {
    Tt += dt; since += dt;
    fly(dt);
    animate(dt);
    const asp = canvas.width / canvas.height;
    project(asp, ctl.size);
    gl.bindTexture(gl.TEXTURE_2D, texV); gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, VW, VH, gl.RG, gl.FLOAT, vbuf);
    const p = ctl.pres, fa = s => .5 + .5 * s;
    amt.set([0, ctl.surf * p, ctl.eyes * p, ctl.mouth * p, ctl.eyes * p, ctl.eyes * p, ctl.eyes * p, ctl.nose * p]);
    alpha.set([ctl.field ? .26 : 0, .36, .34 * fa(ctl.eyes), .34 * fa(ctl.mouth), .3 * fa(ctl.eyes), .55 * fa(ctl.eyes), .55 * fa(ctl.eyes), .3 * fa(ctl.nose)]);

    gl.disable(gl.BLEND);
    gl.bindFramebuffer(gl.FRAMEBUFFER, fbo[1 - cur]); gl.viewport(0, 0, PW, PH);
    gl.useProgram(simP.p); gl.bindVertexArray(emptyVao);
    bindT(simP.u.uState, state[cur], 0); bindT(simP.u.uA, texA, 1); bindT(simP.u.uB, texB, 2); bindT(simP.u.uV, texV, 3); bindT(simP.u.uH, texH, 4);
    gl.uniform1f(simP.u.uT, Tt); gl.uniform1f(simP.u.uDt, dt); gl.uniform1f(simP.u.uAsp, asp);
    gl.uniform1f(simP.u.uFlow, ctl.flow); gl.uniform1f(simP.u.uSince, since); gl.uniform1fv(simP.u.uAmt, amt);
    gl.uniform1f(simP.u.uChase, place.chase); gl.uniform4fv(simP.u.uHover, hoverU); gl.uniform2fv(simP.u.uShift, shiftU); shiftU.fill(0); gl.uniform2f(simP.u.uVel, place.vx, place.vy);
    gl.uniform2f(simP.u.uCenter, place.x, place.y + .1 * spread()); gl.uniform1f(simP.u.uSpread, spread());
    gl.uniform1f(simP.u.uBall, place.ball); gl.uniform1f(simP.u.uBallR, spread() * .42); gl.uniform1f(simP.u.uCalm, place.calm); gl.uniform1f(simP.u.uCurve, place.curve);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    cur = 1 - cur;

    gl.bindFramebuffer(gl.FRAMEBUFFER, hdrFbo); gl.viewport(0, 0, canvas.width, canvas.height);
    gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT);
    gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE);
    const kc = 1 - Math.exp(-dt * 4);
    for (let i = 0; i < 4; i++) colW[i] += ((i === ctl.colMode ? 1 : 0) - colW[i]) * kc;
    for (let i = 0; i < 3; i++) tint[i] += (tintTo[i] - tint[i]) * kc;
    if (cfg.wire) {
      gl.useProgram(wireP.p); gl.bindVertexArray(wireVao); gl.uniform3fv(wireP.u.uTint, tint);
      gl.bindBuffer(gl.ARRAY_BUFFER, wireBuf); gl.bufferSubData(gl.ARRAY_BUFFER, 0, vbuf);
      gl.drawElements(gl.LINES, edgeCount, gl.UNSIGNED_INT, 0);
    }
    const jw = ti('jawOpen');
    level += (Math.min(1, jw !== undefined ? W[jw] * 2.2 : anim.talk * .6) - level) * (1 - Math.exp(-dt * 12));
    gl.useProgram(ptP.p); gl.bindVertexArray(emptyVao);
    bindT(ptP.u.uState, state[cur], 0); bindT(ptP.u.uA, texA, 1); bindT(ptP.u.uB, texB, 2); bindT(ptP.u.uO, texO || texB, 3);
    gl.uniform1f(ptP.u.uDpr, dpr); gl.uniform1f(ptP.u.uSince, since);
    gl.uniform1f(ptP.u.uPt, Math.max(.7, Math.min(1.4, canvas.clientWidth / 520)));
    // the face's height on screen (css px): below FACE_PX only part of its points are drawn
    const facePx = 1.35 * Math.min(.6, 1.05 * (canvas.width / canvas.height || 1)) * ctl.size * place.s * canvas.clientHeight;
    gl.uniform1f(ptP.u.uThin, Math.max(.06, Math.min(1, (facePx / FACE_PX) ** 2)));
    gl.uniform1f(ptP.u.uDim, Math.min(1, .5 + .5 * place.s * place.s)); gl.uniform1f(ptP.u.uKeep, place.keep); gl.uniform1f(ptP.u.uFree, 1 - .35 * place.ball);   // while she flies as a cloud, a few fewer free points; they swirl after her
    gl.uniform1fv(ptP.u.uAmt, amt); gl.uniform1fv(ptP.u.uAlpha, alpha);
    gl.uniform4fv(ptP.u.uEye, eyeU); gl.uniform1fv(ptP.u.uEyeLo, eyeLo);
    gl.uniform1fv(ptP.u.uCol, colW); gl.uniform3fv(ptP.u.uTint, tint); gl.uniform1f(ptP.u.uLevel, level);
    const faceK = Math.min(.6, 1.05 * asp) * ctl.size * place.s / (.6 * .88);
    gl.uniform1f(ptP.u.uFaceK, faceK);
    gl.uniform1f(ptP.u.uAsh, ash);
    gl.uniform1f(ptP.u.uFireOn, ash > 0 ? 1 : fire);   // while her points dissolve, the eye points and the mouth stay taken back too
    gl.uniform1f(ptP.u.uAspect, asp);
    if (!triTo) { triU[0] = place.x; triU[1] = place.y; }
    gl.uniform2fv(ptP.u.uTri, triU);
    for (let i = 0; i < 3; i++) hotU[i] = ink ? tint[i] : 1;   // the fire's colour: white light on a dark page, ink on a light one
    gl.uniform3fv(ptP.u.uHot, hotU);
    gl.drawArrays(gl.POINTS, 0, N);
    if (fire > .001 && fireP) {
      gl.useProgram(fireP.p);
      gl.uniform1f(fireP.u.uInk, ink ? 1 : 0); gl.uniform3fv(fireP.u.uTint, tint);
      gl.uniform4fv(fireP.u.uEye, eyeU); gl.uniform1fv(fireP.u.uEyeLo, eyeLo);
      gl.uniform1f(fireP.u.uAsp, asp); gl.uniform1f(fireP.u.uTime, Tt);
      gl.uniform2f(fireP.u.uRes, canvas.width, canvas.height);
      gl.enable(gl.SCISSOR_TEST);
      for (let e = 0; e < 2; e++) {
        // while her face flies into her triangle, the fire in an eye goes out as the points around it set off
        const k = fire * (ash > 0 ? 1 - sstep(eyeOut[2 * e], eyeOut[2 * e + 1], ash) : 1);
        if (k <= .001) continue;
        const w = eyeU[4 * e + 2] * canvas.width, cx = eyeU[4 * e] * canvas.width, cy = eyeU[4 * e + 1] * canvas.height;
        gl.scissor(Math.floor(cx - 5 * w), Math.floor(cy - 1.7 * w), Math.ceil(10 * w), Math.ceil(3.4 * w));
        gl.uniform1i(fireP.u.uWhich, e); gl.uniform1f(fireP.u.uFire, k);
        gl.drawArrays(gl.TRIANGLES, 0, 3);
      }
      gl.disable(gl.SCISSOR_TEST);
    }

    gl.disable(gl.BLEND);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT);
    gl.useProgram(compP.p); gl.bindVertexArray(emptyVao);
    bindT(compP.u.uHdr, hdr, 0); gl.uniform1f(compP.u.uInk, ink ? 1 : 0); gl.uniform1f(compP.u.uEdge, ctl.edge ? 1 : 0);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }

  // the theme can change while the face is on screen (Aussehen, light/dark)
  const mo = new MutationObserver(readTheme);
  mo.observe(document.documentElement, { attributes: true, attributeFilter: ['class', 'style', 'data-theme', 'data-mode'] });
  const mq = matchMedia('(prefers-color-scheme: dark)'); mq.addEventListener('change', readTheme);

  set(settings);
  resize();
  raf = requestAnimationFrame(frame);

  return {
    set,
    /**
     * Her eyes burn with white fire, and her face can fly into her small triangle (Trinity erwacht). eyes 0..1: how
     * strongly the eyes burn; burn 0..1: how far her face has gone — her points light up from the outside in, along an
     * uneven edge like flames, and each flies in a slight bow onto the triangle's outline on the side that faces it; at 1
     * only the clean triangle stands. While it goes, the fire in each eye goes out as the points around that eye leave.
     * to {x, y}: where the triangle stands (default: where she stands). Both 0 (the default) draws her exactly as
     * without it. Not with reduced motion. Returns false when it was asked to burn and cannot.
     */
    fire({ eyes = 0, burn = 0, to = null } = {}) {
      const on = !reduce.matches && (eyes > 0 || burn > 0) && firePrograms();
      fire = on ? Math.min(1, Math.max(0, +eyes || 0)) : 0;
      ash = on ? Math.min(1, Math.max(0, +burn || 0)) : 0;
      triTo = !!(to && Number.isFinite(to.x) && Number.isFinite(to.y));
      if (triTo) { triU[0] = to.x; triU[1] = to.y; }
      if (on) plan();
      if (fire > 0) anim.nextBlink = Math.max(anim.nextBlink, 1.5);   // burning eyes do not blink
      return !!on || !(eyes > 0 || burn > 0);   // false: asked to burn, but this device cannot draw the fire
    },
    /** Her own clock (seconds she has been drawn): a scene timed by it stays in step with what is on screen. */
    clock: () => Tt,
    /** Covered (the Werkzeuge dock fills the chat): no drawing until she is shown again. */
    rest(on) { resting = !!on; if (!resting) wake(); },
    model(data) { const m = data && data.head && data.head.P instanceof Float32Array ? data : decodeModel(data); prepare(m); upload(); intro(cfg.intro === false || reduce.matches); },
    state(phase, moods = {}) { phaseNow = phase; mood(phase === 'idle' || !phase ? cfg.expression : (moods[phase] || cfg.expression)); },
    say(text, { append = false, hold = false, duration = 0, lag = 0 } = {}) {
      const seq = phonemes(text);
      // duration: the real sound lasts this long (an mp3) — the words are spread over it
      if (duration > 0 && seq.total > 0) { const k = duration / seq.total; for (const p of seq.list) { p.t0 *= k; p.d *= k; } seq.total = duration; }
      speech.hold = hold; speech.lag = lag;
      if (!append) speech.rate = 1;
      if (append && speech.on && speech.seq) {
        const base = speech.seq.total;
        speech.seq.list.push(...seq.list.map(p => ({ ...p, t0: p.t0 + base })));
        speech.seq.total += seq.total;
      } else { speech.seq = seq; speech.on = true; speech.t = 0; speech.idx = 0; speech.emph = 1; }
    },
    /** The voice is at this character of the text said last (a word boundary of the browser's voice): the mouth catches up or waits. */
    seek(ci) {
      if (!speech.on || !speech.seq) return;
      const p = speech.seq.list.find(x => x.ci >= ci);
      if (!p) return;
      const diff = p.t0 - speech.t;
      if (Math.abs(diff) > .35) { speech.t = p.t0; speech.idx = idxAt(p.t0); speech.rate = 1; }
      else speech.rate = Math.max(.6, Math.min(1.6, 1 + diff * 2));
    },
    /** End talking soon: at most `rest` seconds of the queued speech remain. */
    hush(rest = 0) { speech.hold = false; if (!speech.on) return; if (rest <= 0) { speech.on = false; return; } speech.seq.total = Math.min(speech.seq.total, speech.t + rest); },
    intro: () => intro(false),
    place(x, y, scale = 1, { instant = false, ball = false, hold = false, pull = 0, calm = false } = {}) {
      placed = true;
      place.calmT = calm ? 1 : 0;
      if (calm) place.curve = calm === 'acht' ? 0 : 1;
      place.pull = pull > 0 ? pull : 0;
      if (ball && !instant && !reduce.matches) { move = { x, y, s: scale, stage: move ? move.stage : 'gather', t: move ? move.t : 0, hold }; if (move.stage === 'go') { place.tx = x; place.ty = y; place.ts = scale; } return; }
      if (move && move.hold) move.hold = false;   // let go: it flies the rest of the way and builds up
      if (move) { move.x = x; move.y = y; move.s = scale; if (move.stage === 'gather') return; }
      place.tx = x; place.ty = y; place.ts = scale;
      if (instant) { place.x = x; place.y = y; place.s = scale; place.vx = place.vy = place.vs = 0; }
    },
    shift(dx, dy) {
      // she stays where she was on screen, but never beyond the canvas's edge: there she is pulled along
      const asp = canvas.width / canvas.height || 1, r = spread() * .5, mx = Math.min(.5, r / asp), my = Math.min(.5, r);
      const x = Math.max(mx, Math.min(1 - mx, place.x + dx)), y = Math.max(my, Math.min(1 - my, place.y + dy));
      shiftU[0] += x - place.x; shiftU[1] += y - place.y; place.x = x; place.y = y;
    },
    /** The last flight is over: no flight under way, or it has reached its place and stands still (a held ball too). */
    landed() { return !move || (move.stage === 'go' && Math.hypot(place.tx - place.x, place.ty - place.y) < .01 && Math.hypot(place.vx, place.vy) < .04); },
    lookAt(p) { look = p && Number.isFinite(p.x) ? { x: p.x, y: p.y } : null; },
    hover(r) { if (r) hoverU.set([r.x0, r.y0, r.x1, r.y1]); else hoverU.fill(0); },
    destroy() {
      alive = false; if (raf) cancelAnimationFrame(raf); ro.disconnect(); io.disconnect(); mo.disconnect(); mq.removeEventListener('change', readTheme);
      const lose = gl.getExtension('WEBGL_lose_context'); if (lose) lose.loseContext();
    },
  };
}
