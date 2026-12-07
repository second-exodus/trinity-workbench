/**
 * The Fokus ring: Trinity's points form the circle and swing to the music (design entwicklung/design/fokus-v2.html,
 * the values agreed there are setup/focus/defaults.json → prefs.kreis).
 *
 *   const ring = createRing(canvas, { anchor, settings, audio, progress, phase })
 *     canvas    covers a whole area (CSS .fk-fly); the points may fly over all of it
 *     anchor    the element the ring sits on; every length is in units of its width
 *     settings  () → prefs.kreis { stil: wolke|kranz|strahlen|atem, punkte, ausschlag, glaette, groesse, drehung,
 *               feder, fluss, umgebung (0…100), fortschritt: punkte|bogen|aus, farbe: tinte|akzent|ausschlag, pause: atem|gleich }
 *     audio     () → { an, freq, live } — the analyser all Fokus sound plays through (core/focus.js)
 *     progress  () → 0…1 of the phase, phase () → 'focus' | 'pause'
 *   ring.flyIn(x, y)   gather at (x, y) — this ring's units, e.g. ring.at(element) — and fly in
 *   ring.at(el)        an element's middle in this ring's units
 *   ring.destroy()
 *
 * The points are drawn like hers (face/face.js): a soft disc each with its own size and brightness; on a dark page
 * light adds up and glows, on a light page they are ink on paper. A free field of points lies around the ring.
 * A flight works like hers: the points gather into a swarm (each one on its own orbit, like bees), the swarm flies on
 * a damped spring, the points trail behind (their speed is capped, more while it is fast), and once it has arrived
 * each point finds its place in the ring on its own, one after the other.
 */

const LAYERS = 4;
const BALL = .34;          // swarm radius (face.js: spread · .42)
const SPD = 2.6;           // face.js measures speeds in canvas heights; the ring is about 1/2.6 of that
const KS = [[1.7, 2.3, 1, .21], [-2.9, 1.4, .7, -.17], [3.7, -3.1, .45, .29], [-1.2, -4.4, .35, -.13]];
/** The curl noise of face.js (FLOW): the points swirl instead of moving in straight lines. */
function curl(x, y, t) { let gx = 0, gy = 0; for (const [kx, ky, w, s] of KS) { const c = w * Math.cos(kx * x + ky * y + t * s); gx += c * kx; gy += c * ky; } return [gy * .25, -gx * .25]; }
const smooth = x => { const t = Math.min(1, Math.max(0, x)); return t * t * (3 - 2 * t); };

/** A CSS colour → [r, g, b] 0…255, resolved by the browser (same as face.js). */
export function cssColor(value) {
  const probe = document.createElement('span');
  probe.style.color = value; probe.style.display = 'none';
  document.body.appendChild(probe);
  const n = (getComputedStyle(probe).color.match(/[\d.]+/g) || ['0', '0', '0']).slice(0, 3).map(Number);
  probe.remove();
  return n;
}
/** One soft disc in a colour: the face's point shader, smoothstep(.55, .25, d). */
export function disc([r, g, b]) {
  const c = document.createElement('canvas'); c.width = c.height = 48;
  const x = c.getContext('2d'), gr = x.createRadialGradient(24, 24, 0, 24, 24, 26.4);
  for (let i = 0; i <= 10; i++) { const t = Math.min(1, Math.max(0, (.55 - i / 10 * .55) / .3)); gr.addColorStop(i / 10, 'rgba(' + [r, g, b, t * t * (3 - 2 * t)].join(',') + ')'); }
  x.fillStyle = gr; x.fillRect(0, 0, 48, 48);
  return c;
}

export function createRing(canvas, opts = {}) {
  const g = canvas.getContext('2d'), anchor = opts.anchor;
  const S = () => (opts.settings && opts.settings()) || {};
  const reduce = matchMedia('(prefers-reduced-motion: reduce)');
  let W = 1, H = 1, dpr = 1, P = [], F = [], amp = [], built = 0, alive = true, raf = 0;
  let col = null;
  function colours() {
    const cs = getComputedStyle(document.documentElement), bg = cssColor(cs.getPropertyValue('--bg').trim() || 'white');
    col = { dark: bg[0] * .3 + bg[1] * .59 + bg[2] * .11 < 110, text: disc(cssColor('var(--text)')), accent: disc(cssColor('var(--accent)')) };
  }
  const mo = new MutationObserver(() => { col = null; });
  mo.observe(document.documentElement, { attributes: true, attributeFilter: ['class', 'style', 'data-mode', 'data-theme'] });
  function size() { dpr = Math.min(2, window.devicePixelRatio || 1); const r = canvas.getBoundingClientRect(); W = Math.max(1, Math.round(r.width * dpr)); H = Math.max(1, Math.round(r.height * dpr)); canvas.width = W; canvas.height = H; }
  const ro = new ResizeObserver(size); ro.observe(canvas); size();
  const geo = { U: 1, cx: .5, cy: .5 };
  function measure() { const c = canvas.getBoundingClientRect(), a = anchor.getBoundingClientRect(); geo.U = Math.max(1, a.width); geo.cx = (a.left + a.width / 2 - c.left) / geo.U; geo.cy = (a.top + a.height / 2 - c.top) / geo.U; }
  measure();
  const mk = (x, y, free) => { const sd = Math.random(); return { x, y, vx: 0, vy: 0, a: 0, sd, sz: 1.05 + sd * .95, al: .7 + .6 * Math.random(), u1: Math.random(), u2: Math.random(), u3: Math.random(), jd: (free ? .5 : 0) + sd * 1.9, ha: Math.random() * 6.283, hr: .36 * (.45 + Math.pow(Math.random(), .7) * 1.3) }; };
  function build() {
    const n = (S().punkte || 120) * LAYERS; built = S().punkte || 120;
    while (P.length < n) P.push(mk(geo.cx + (Math.random() - .5) * .8, geo.cy + (Math.random() - .5) * .8, false));
    P.length = n;
    const nf = Math.round(built * 1.3);
    while (F.length < nf) F.push(mk(geo.cx + (Math.random() - .5), geo.cy + (Math.random() - .5), true));
    F.length = nf;
    amp = new Array(built).fill(0);
  }
  build();
  // the swarm's middle (a damped spring, w 4.2 as in face.js), how much the points are a swarm, how fast it flies
  const pl = { x: geo.cx, y: geo.cy, vx: 0, vy: 0, ball: 0, ballT: 0, chase: 0 };
  let move = null, since = 99, rot = 0, last = performance.now();
  let N = 0, energy = 0, stil = 'wolke', pause = false, k = 0, flow = 0;

  function flyIn(fx, fy) {
    measure(); build();
    if (reduce.matches) { since = 99; move = null; for (const p of P.concat(F)) { p.x = geo.cx; p.y = geo.cy; } return; }
    pl.x = fx; pl.y = fy; pl.vx = pl.vy = 0; pl.ball = pl.ballT = 1; pl.chase = 0;
    move = { stage: 'gather', t: 0 }; since = -1;
    for (const p of P.concat(F)) { const a = Math.random() * 6.283, d = Math.random() * BALL * 1.6; p.x = fx + Math.cos(a) * d; p.y = fy + Math.sin(a) * d; p.vx = p.vy = 0; p.a = 0; }
  }
  function at(el) { const c = canvas.getBoundingClientRect(), e = el.getBoundingClientRect(); return [(e.left + e.width / 2 - c.left) / geo.U, (e.top + e.height / 2 - c.top) / geo.U]; }

  // once per frame: the phase, the form and how loud each angle is (low notes at the top, high ones at the bottom)
  function listen(t) {
    const s = S(); N = built;
    pause = opts.phase ? opts.phase() === 'pause' : false;
    stil = pause && s.pause === 'atem' ? 'atem' : (s.stil || 'wolke');
    k = (s.ausschlag ?? 60) / 100; flow = (s.fluss ?? 50) / 100;
    const sm = 1 - Math.pow((s.glaette ?? 65) / 100, .5) * .92;
    const au = opts.audio ? opts.audio() : null, on = !!(au && au.an && au.live());
    if (on) au.an.getByteFrequencyData(au.freq);
    let total = 0;
    for (let i = 0; i < N; i++) {
      const m = i / N < .5 ? (i / N) * 2 : (1 - i / N) * 2;
      let v;
      if (on) v = Math.pow(au.freq[Math.floor(2 + m * m * 150)] / 255, 1.6);
      else if (pause && stil === 'atem') v = .25 * (Math.sin(t * Math.PI / 4) * .5 + .5);   // breathe: 4 s in, 4 s out
      else v = .05 + .04 * Math.sin(t * 1.1 + i * .35) * Math.sin(t * .7 + i * .11);
      amp[i] += (v - amp[i]) * sm; total += amp[i];
    }
    energy = total / Math.max(1, N);
  }

  function sim(t, dt) {
    const s = S(), cx = geo.cx, cy = geo.cy, R = .36;
    rot += dt * ((s.drehung ?? 12) / 100) * .35;
    if (move) {
      move.t += dt;
      if (move.stage === 'gather') { if (move.t > .55) move.stage = 'go'; }
      else if (Math.hypot(cx - pl.x, cy - pl.y) < .03 && Math.hypot(pl.vx, pl.vy) < .12) { move = null; pl.ballT = 0; since = 0; }
    }
    if (move && move.stage === 'go') { const w = 4.2; pl.vx += (w * w * (cx - pl.x) - 2 * w * pl.vx) * dt; pl.vy += (w * w * (cy - pl.y) - 2 * w * pl.vy) * dt; pl.x += pl.vx * dt; pl.y += pl.vy * dt; }
    else if (!move) { pl.x = cx; pl.y = cy; pl.vx = pl.vy = 0; }
    pl.ball += (pl.ballT - pl.ball) * (1 - Math.exp(-dt * 4));
    pl.chase += (Math.min(1, Math.hypot(pl.vx, pl.vy) / SPD * 3.5) - pl.chase) * (1 - Math.exp(-dt * 6));
    if (since >= 0) since += dt;

    const gain = 70 * (.45 + (s.feder ?? 55) / 100 * 1.1);
    const swarmAt = (p, loose) => {
      const rad = BALL * (loose ? 1.25 : 1) * (.15 + .85 * Math.pow(p.u1, .6)) * (1 + .18 * Math.sin(t * (1.3 + 2.1 * p.u2) + p.sd * 40));
      const ph = p.sd * 6.2832 + t * (p.u3 > .5 ? 1 : -1) * (.9 + 2.4 * p.u2);
      return [pl.x + Math.cos(ph) * rad + Math.sin(t * 2.7 + p.sd * 17) * BALL * .12, pl.y + Math.sin(ph) * rad * (.55 + .45 * p.u3) + Math.cos(t * 3.1 + p.sd * 23) * BALL * .12];
    };
    const step = (p, tx, ty, visT) => {
      const j = since < 0 ? -1 : since - p.jd;          // how long this point has been part of the ring
      if (j < 0) { [tx, ty] = swarmAt(p, !move); visT = .55; }
      else if (pl.ball > .002) { const [sx, sy] = swarmAt(p, false); tx += (sx - tx) * pl.ball; ty += (sy - ty) * pl.ball; }
      // in the swarm the points may be fast (face.js: 4, less while it flies, so they trail); joining the ring they slow into place
      const cap = SPD * (j < 0 ? 4 : 1.6 + 2.4 * smooth(j / 1.6)) * (1 - .72 * pl.chase);
      const dx = tx - p.x, dy = ty - p.y, l = Math.hypot(dx, dy);
      let ax = dx * gain, ay = dy * gain; const m = Math.hypot(ax, ay); if (m > cap) { ax *= cap / m; ay *= cap / m; }
      const [qx, qy] = curl(p.x * 1.6, p.y * 1.6, t), f = SPD * (.25 + flow) * Math.min(l * 10, 1) * 1.4; ax += qx * f; ay += qy * f;
      p.vx += (ax - p.vx * 11) * dt; p.vy += (ay - p.vy * 11) * dt;
      p.x += p.vx * dt; p.y += p.vy * dt;
      p.a += (visT - p.a) * Math.min(1, dt * 3);
    };
    for (const p of F) {
      const ang = p.ha + t * .03 * (p.u3 > .5 ? 1 : -1), r = p.hr * (1 + energy * k * .25);
      step(p, cx + Math.cos(ang) * r + Math.sin(t * .6 + p.sd * 9) * .02 * flow, cy + Math.sin(ang) * r + Math.cos(t * .5 + p.sd * 7) * .02 * flow, (s.umgebung ?? 35) / 100);
    }
    for (let jl = 0; jl < LAYERS; jl++) for (let i = 0; i < N; i++) {
      const p = P[jl * N + i]; if (!p) continue;
      const ang = (i / N) * 6.283 + rot - 1.5708, a = amp[i];
      let r = R, vis = jl === 0 ? 1 : 0;
      if (stil === 'kranz') r = R * (1 + a * k * .5);
      else if (stil === 'strahlen') { r = R * (.92 + jl * .075); vis = jl === 0 ? 1 : Math.max(0, Math.min(1, a * k * 4.2 - (jl - 1))); }
      else if (stil === 'wolke') {
        // three paths: the bass inside, the middle, the high notes outside
        if (jl < 3) { const band = jl === 0 ? amp[Math.floor(i * .3) % N] : jl === 1 ? a : amp[(N - 1 - i + N) % N]; r = R * (.8 + jl * .17) * (1 + band * k * .32) + Math.sin(t * 2.1 + i * 1.7 + jl) * .012 * (1 + band * 4); vis = jl === 0 ? 1 : .7 - jl * .15; }
      }
      else if (stil === 'atem') r = R * (1 + energy * k * .55 + (pause ? .06 * Math.sin(t * Math.PI / 4) : 0)) + Math.sin(ang * 6 - t * 1.6) * a * k * .05;
      step(p, cx + Math.cos(ang) * r, cy + Math.sin(ang) * r, vis);
    }
  }

  function draw() {
    const s = S(), cx = geo.cx, cy = geo.cy, R = .36;
    if (!col) colours();
    g.clearRect(0, 0, W, H);
    g.globalCompositeOperation = col.dark ? 'lighter' : 'source-over';
    const U = geo.U * dpr;
    const frac = opts.progress ? opts.progress() : 0, ringOn = since > 1.5 && !move;
    if (s.fortschritt === 'bogen' && frac > 0 && ringOn) {
      g.globalAlpha = .8; g.strokeStyle = getComputedStyle(document.documentElement).getPropertyValue('--accent'); g.lineWidth = 1.5 * dpr; g.lineCap = 'round';
      g.beginPath(); g.arc(cx * U, cy * U, R * .84 * U, -1.5708, -1.5708 + frac * 6.283); g.stroke();
    }
    const pt = (1.2 + (s.groesse ?? 45) / 100 * 3.2) * dpr * Math.pow(geo.U / 300, .35);
    const lvl = col.dark ? .5 : .62, swarm = pl.ball > .3 || !!move;
    const dot = (p, spr, alpha, grow = 1) => {
      if (alpha < .01) return;
      const d = p.sz * pt * grow * 1.6;
      g.globalAlpha = Math.min(1, alpha); g.drawImage(spr, p.x * U - d / 2, p.y * U - d / 2, d, d);
    };
    for (const p of F) dot(p, col.text, p.a * p.al * lvl * (swarm ? .7 : .55));
    for (let jl = 0; jl < LAYERS; jl++) for (let i = 0; i < N; i++) {
      const p = P[jl * N + i]; if (!p || p.a < .02) continue;
      const a = amp[i], deg = (Math.atan2(p.x - cx, -(p.y - cy)) / 6.283 + 1) % 1;
      let spr = col.text, al = 1;
      if (s.farbe === 'akzent' || (s.farbe === 'ausschlag' && a * k > .22)) spr = col.accent;
      // the progress colours only points that have their place in the ring (not the ones still flying in)
      if (s.fortschritt !== 'bogen' && s.fortschritt !== 'aus' && frac > 0 && !move && since - p.jd > .8) { if (deg <= frac) spr = s.farbe === 'akzent' ? col.text : col.accent; else al = .55; }
      dot(p, spr, p.a * p.al * lvl * al * (jl ? .85 : 1) * (swarm ? .75 : 1), 1 + a * .9);
    }
    g.globalAlpha = 1; g.globalCompositeOperation = 'source-over';
  }

  function frame(now) {
    if (!alive) return;
    raf = requestAnimationFrame(frame);
    const real = Math.min(.25, (now - last) / 1000); last = now;
    if (!canvas.offsetParent && getComputedStyle(canvas).position !== 'fixed') return;   // hidden
    measure();
    if (built !== (S().punkte || 120)) build();
    listen(now / 1000);
    // real time in small steps: a slow frame does not turn the flight into slow motion
    const steps = Math.max(1, Math.ceil(real / .02)), dt = real / steps;
    for (let n = 0; n < steps; n++) sim(now / 1000 - (steps - 1 - n) * dt, dt);
    draw();
  }
  raf = requestAnimationFrame(frame);
  return {
    flyIn, at, geo,
    destroy() { alive = false; cancelAnimationFrame(raf); ro.disconnect(); mo.disconnect(); },
  };
}
