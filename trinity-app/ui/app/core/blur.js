/**
 * Hintergrund unscharf (calls v2, design entwicklung/design/calls-v2.html, F3): the camera picture with the person sharp
 * and the background blurred, in the browser. MediaPipe Selfie Segmentation (vendor/mediapipe, Apache-2.0, SIMD build,
 * landscape model) finds the person in each frame; a canvas draws the person over the blurred picture and becomes the
 * new camera track (captureStream). Nothing leaves this computer.
 *
 *   blurred(track) → Promise<{ track, stop() }>   the blurred track for a camera track (the original keeps running)
 *   blurReady()    → Promise<boolean>             whether this browser can do it (loads the model once)
 */
const BASE = new URL('../vendor/mediapipe/', import.meta.url).href;
let seg = null, loading = null, busy = false, current = null;

function script(src) {
  return new Promise((ok, fail) => {
    if (window.SelfieSegmentation) return ok();
    const s = document.createElement('script');
    s.src = src; s.async = true;
    s.onload = () => ok(); s.onerror = () => fail(new Error('blur'));
    document.head.appendChild(s);
  });
}

async function load() {
  if (seg) return seg;
  if (!loading) {
    loading = (async () => {
      await script(BASE + 'selfie_segmentation.js');
      const s = new window.SelfieSegmentation({ locateFile: f => BASE + f });
      s.setOptions({ modelSelection: 1, selfieMode: false });
      s.onResults(r => { if (current) current(r); });
      await s.initialize();
      seg = s;
      return s;
    })().catch(e => { loading = null; throw e; });
  }
  return loading;
}

export async function blurReady() {
  try { await load(); return true; } catch { return false; }
}

export async function blurred(track) {
  const s = await load();
  const st = track.getSettings ? track.getSettings() : {};
  const w = st.width || 640, h = st.height || 480;
  const video = document.createElement('video');
  video.muted = true; video.playsInline = true;
  video.srcObject = new MediaStream([track]);
  await video.play().catch(() => {});
  const canvas = document.createElement('canvas');
  canvas.width = w; canvas.height = h;
  const ctx = canvas.getContext('2d');
  // one frame: the mask, the person inside it, the blurred picture behind
  const draw = r => {
    ctx.save();
    ctx.clearRect(0, 0, w, h);
    ctx.drawImage(r.segmentationMask, 0, 0, w, h);
    ctx.globalCompositeOperation = 'source-in';
    ctx.drawImage(r.image, 0, 0, w, h);
    ctx.globalCompositeOperation = 'destination-over';
    ctx.filter = 'blur(14px)';
    ctx.drawImage(r.image, 0, 0, w, h);
    ctx.restore();
  };
  current = draw;
  // a timer, not requestAnimationFrame: the picture keeps going while the call runs in a tab behind
  let stopped = false;
  const timer = setInterval(async () => {
    if (stopped || busy || video.readyState < 2) return;
    busy = true;
    try { current = draw; await s.send({ image: video }); } catch { /* the next frame tries again */ }
    busy = false;
  }, 1000 / 20);
  const out = canvas.captureStream(20).getVideoTracks()[0];
  return {
    track: out,
    stop() { stopped = true; clearInterval(timer); if (current === draw) current = null; try { out.stop(); } catch { /* gone */ } video.srcObject = null; },
  };
}
