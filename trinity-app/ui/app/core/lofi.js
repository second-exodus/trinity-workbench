/**
 * Soothing lo-fi, made in the browser (Web Audio, no files, no key) for the Fokus timer (core/focus.js).
 * A song's recipe (setup/focus/defaults.json → songs[].gen):
 *   bpm, root (MIDI note), chords (four chords of intervals above the root, one per bar),
 *   drums 0…1, rain 0…1, crackle 0…1, warmth (low-pass in Hz: lower = softer)
 * Electric-piano chords with a slow tremolo, a round bass, laid-back drums with swing, rain and vinyl crackle.
 * Notes are planned a little ahead (a look-ahead scheduler), so the tab may be busy without the beat stumbling.
 */

const hz = m => 440 * Math.pow(2, (m - 69) / 12);

export function lofi(ctx, recipe, { volume = 0.6, dest = null } = {}) {
  const r = { bpm: 72, root: 57, chords: [[0, 4, 7, 11]], drums: .5, rain: .2, crackle: .2, warmth: 1000, ...recipe };
  const out = ctx.createGain(); out.gain.value = 0;
  const tone = ctx.createBiquadFilter(); tone.type = 'lowpass'; tone.frequency.value = r.warmth; tone.Q.value = .5;
  const comp = ctx.createDynamicsCompressor(); comp.threshold.value = -18; comp.ratio.value = 3;
  tone.connect(comp); comp.connect(out); out.connect(dest || ctx.destination);   // dest: the Fokus ring's analyser
  out.gain.setTargetAtTime(volume, ctx.currentTime, .8);

  // a second of white noise, reused for drums, rain and crackle
  const noise = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate);
  { const d = noise.getChannelData(0); for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1; }
  const noiseSrc = () => { const s = ctx.createBufferSource(); s.buffer = noise; s.loop = true; return s; };

  // slow tremolo for the keys
  const trem = ctx.createGain(); trem.gain.value = .85;
  const lfo = ctx.createOscillator(); lfo.frequency.value = 4.2;
  const lfoAmt = ctx.createGain(); lfoAmt.gain.value = .12; lfo.connect(lfoAmt); lfoAmt.connect(trem.gain); lfo.start();
  trem.connect(tone);

  // rain: filtered noise that breathes
  const keep = [lfo];
  if (r.rain > 0) {
    const n = noiseSrc(), hp = ctx.createBiquadFilter(), lp = ctx.createBiquadFilter(), g = ctx.createGain();
    hp.type = 'highpass'; hp.frequency.value = 400; lp.type = 'lowpass'; lp.frequency.value = 2600; g.gain.value = r.rain * .07;
    n.connect(hp); hp.connect(lp); lp.connect(g); g.connect(out); n.start(); keep.push(n);
  }

  function key(m, at, len) {
    const g = ctx.createGain(); g.gain.setValueAtTime(0, at);
    g.gain.linearRampToValueAtTime(.09, at + .04); g.gain.exponentialRampToValueAtTime(.045, at + .6); g.gain.exponentialRampToValueAtTime(.0008, at + len);
    for (const [type, det, lvl] of [['sine', 0, 1], ['triangle', 7, .35]]) {
      const o = ctx.createOscillator(), v = ctx.createGain(); o.type = type; o.frequency.value = hz(m); o.detune.value = det; v.gain.value = lvl;
      o.connect(v); v.connect(g); o.start(at); o.stop(at + len + .1);
    }
    g.connect(trem);
  }
  function bass(m, at, len) {
    const o = ctx.createOscillator(), g = ctx.createGain(); o.type = 'sine'; o.frequency.value = hz(m);
    g.gain.setValueAtTime(0, at); g.gain.linearRampToValueAtTime(.16, at + .02); g.gain.exponentialRampToValueAtTime(.001, at + len);
    o.connect(g); g.connect(tone); o.start(at); o.stop(at + len + .05);
  }
  function kick(at) {
    const o = ctx.createOscillator(), g = ctx.createGain(); o.frequency.setValueAtTime(110, at); o.frequency.exponentialRampToValueAtTime(42, at + .18);
    g.gain.setValueAtTime(.5 * r.drums, at); g.gain.exponentialRampToValueAtTime(.001, at + .32);
    o.connect(g); g.connect(comp); o.start(at); o.stop(at + .35);
  }
  function hit(at, freq, len, lvl, type = 'bandpass') {
    const n = noiseSrc(), f = ctx.createBiquadFilter(), g = ctx.createGain(); f.type = type; f.frequency.value = freq; f.Q.value = .8;
    g.gain.setValueAtTime(lvl * r.drums, at); g.gain.exponentialRampToValueAtTime(.001, at + len);
    n.connect(f); f.connect(g); g.connect(tone); n.start(at, Math.random() * .5); n.stop(at + len + .02);
  }
  function crackle(at, span) {
    const n = Math.round(span * 6 * r.crackle);
    for (let i = 0; i < n; i++) hit(at + Math.random() * span, 2500 + Math.random() * 3000, .012, .25 / Math.max(.2, r.drums), 'highpass');
  }

  const beat = 60 / r.bpm, eighth = beat / 2, swing = eighth * .16;
  let next = ctx.currentTime + .1, step = 0, bar = 0, stopped = false;
  function plan() {
    while (next < ctx.currentTime + .4) {
      const s = step % 8, at = next + (s % 2 ? swing : 0);
      if (s === 0) {
        const ch = r.chords[bar % r.chords.length];
        ch.forEach((iv, i) => key(r.root + iv, at + i * .012, beat * 4.2));
        bass(r.root + ch[0] - 12, at, beat * 1.8);
      }
      if (s === 4) bass(r.root + r.chords[bar % r.chords.length][0] - 12, at, beat * 1.6);
      if (r.drums > 0) {
        if (s === 0 || s === 5) kick(at);
        if (s === 2 || s === 6) hit(at, 1800, .16, .22);
        hit(at, 7000, .03, s % 2 ? .05 : .08, 'highpass');
      }
      if (r.crackle > 0 && s % 2 === 0) crackle(at, eighth * 2);
      next += eighth; step++;
      if (step % 8 === 0) bar++;
    }
  }
  plan();
  const timer = setInterval(() => { if (!stopped) plan(); }, 100);

  return {
    volume(v) { out.gain.setTargetAtTime(Math.max(0, Math.min(1, v)), ctx.currentTime, .4); },
    stop() {
      if (stopped) return; stopped = true; clearInterval(timer);
      out.gain.setTargetAtTime(0, ctx.currentTime, .5);
      setTimeout(() => { for (const n of keep) { try { n.stop(); } catch { /* done */ } } out.disconnect(); }, 2500);
    },
  };
}
