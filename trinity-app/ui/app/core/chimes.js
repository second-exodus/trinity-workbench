/**
 * The Fokus tones (Fokus › Einstellungen › Töne), made in the browser like the lofi songs (core/lofi.js):
 *   schale   a singing bowl: inharmonic partials, long ring
 *   holz     two short wooden knocks
 *   glocke   a bell, struck twice
 *   auf      four notes going up
 *   aus      nothing
 *   datei    the person's own file (/api/focus/tone?key=…, engine/lib/focus.js → toneFile)
 * chime(ctx, dest, sound, { volume, key }) plays one into dest (the ring's analyser, so the points answer it too).
 */
export function chime(ctx, dest, sound, { volume = .7, key = '' } = {}) {
  if (!ctx || sound === 'aus') return;
  if (sound === 'datei') {
    const a = new Audio('/api/focus/tone?key=' + encodeURIComponent(key));
    a.volume = Math.max(0, Math.min(1, volume));
    try { ctx.createMediaElementSource(a).connect(dest || ctx.destination); } catch { /* plays straight to the speakers */ }
    a.play().catch(() => {});
    return;
  }
  const t0 = ctx.currentTime + .02, out = ctx.createGain();
  out.gain.value = Math.max(0, Math.min(1, volume));
  out.connect(dest || ctx.destination);
  const part = (f, len, lvl, at = t0, type = 'sine') => {
    const o = ctx.createOscillator(), g = ctx.createGain();
    o.type = type; o.frequency.value = f;
    g.gain.setValueAtTime(0, at); g.gain.linearRampToValueAtTime(lvl, at + .01); g.gain.exponentialRampToValueAtTime(.0005, at + len);
    o.connect(g); g.connect(out); o.start(at); o.stop(at + len + .05);
  };
  if (sound === 'glocke') { for (const [f, l] of [[880, 1], [1760, .4], [2640, .2], [1318, .25]]) part(f, 2.4, .18 * l); part(880, 2.4, .18, t0 + .5); }
  else if (sound === 'holz') { for (const d of [0, .18]) { part(1250, .12, .3, t0 + d, 'triangle'); part(620, .09, .2, t0 + d); } }
  else if (sound === 'auf') { [523, 659, 784, 1047].forEach((f, i) => part(f, 1.2, .14, t0 + i * .16)); }
  else { for (const [f, l] of [[262, 1], [262 * 2.71, .45], [262 * 5.1, .2], [265, .8]]) part(f, 6, .16 * l); }   // schale
  setTimeout(() => { try { out.disconnect(); } catch { /* gone */ } }, 7000);
}
