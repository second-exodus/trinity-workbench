'use strict';

/**
 * Drawing a company mascot with Trinity (docs/maskottchen.md, step 4; the builder ui/app/components/MascotBuilder.js).
 *
 * Trinity draws through a KI-Verbindung that makes pictures: an OpenAI connection with a key (provider openai,
 * via openai-compatible), or any openai-compatible connection marked "images": true. It speaks the images API of
 * that address: POST <url>/images/generations without a picture, POST <url>/images/edits with pictures to follow
 * (the front view for the other poses, the picture itself for a change, an attached logo or sketch for the first
 * front view). The model is the connection's "imageModel", else gpt-image-1. One call draws one picture.
 *
 *   drawers(root)        the connections that can draw [{ id, name }]
 *   promptOf(kind, o)    the prompt for one picture (English: the base of the project, models follow it best)
 *   draw(root, body)     { conn, kind, describe, wish, refs: [{ mime, data }], source } → { ok, png } | { ok: false, error }
 *
 * The pictures come back as PNG (1024 × 1024, transparent); the browser makes them one size before they go to
 * trinity-internal (ui/app/core/mascot-pictures.js).
 */

const ai = require('./ai');
const via = require('./ai-via');

const KINDS = ['front', 'walk-1', 'walk-2', 'walk-3', 'wave'];
const STYLE = 'A 2D cartoon mascot, drawn in a clean flat style with clear dark outlines and simple shapes. Full body, '
  + 'nothing cut off. The figure fills about 80 % of the picture height, centred, its feet standing at about 93 % of the '
  + 'height. No text, no frame, no floor, no shadow. Transparent background.';
const POSE = {
  front: 'Seen from the front, standing upright, arms relaxed, friendly, looking at the viewer.',
  'walk-2': 'Seen exactly from the side (profile), facing right, mid-step with both feet under the body.',
  'walk-1': 'Seen exactly from the side (profile), facing right, walking: the front leg reaches forward, the back leg pushes off, the arms swing opposite.',
  'walk-3': 'Seen exactly from the side (profile), facing right, walking: the other leg is in front now and the arms swing the other way.',
  wave: 'Seen from the front, standing, waving happily with one raised hand.',
};
const SAME = 'Draw exactly the same character as in the given picture(s): the same colours, proportions, face and details. Only the pose changes.';
const SOURCE = 'Use the given picture (a logo, a sketch or a photo) as the starting point for the character.';
const REF_MIME = ['image/png', 'image/webp', 'image/jpeg'];
const MAX_REF = 8 * 1024 * 1024;

/** The connections that can draw pictures. */
function drawers(root) {
  return ai.all(root)
    .filter(c => c.via === 'openai-compatible' && c.url && (c.provider === 'openai' || c.images === true))
    .map(c => ({ id: c.id, name: c.name || c.id }));
}

function promptOf(kind, { describe = '', wish = '', refs = 0, source = false } = {}) {
  const d = String(describe || '').trim().slice(0, 2000), w = String(wish || '').trim().slice(0, 2000);
  return [STYLE, d ? 'The character: ' + d : '', refs ? (source ? SOURCE : SAME) : '', POSE[kind], w ? 'Change asked for: ' + w : '']
    .filter(Boolean).join('\n');
}

async function draw(root, body = {}) {
  const kind = String(body.kind || '');
  if (!KINDS.includes(kind)) return { ok: false, error: 'kind' };
  const c = ai.find(root, String(body.conn || ''));
  if (!c || !drawers(root).some(d => d.id === c.id)) return { ok: false, error: 'conn' };
  const vals = via.secrets(root, c), key = c.key ? vals[c.key] : '';
  if (c.key && !key) return { ok: false, error: 'key' };
  const refs = (Array.isArray(body.refs) ? body.refs : []).slice(0, 4)
    .filter(r => r && REF_MIME.includes(r.mime) && typeof r.data === 'string')
    .map(r => ({ mime: r.mime, buf: Buffer.from(r.data, 'base64') }))
    .filter(r => r.buf.length && r.buf.length <= MAX_REF);
  const prompt = promptOf(kind, { describe: body.describe, wish: body.wish, refs: refs.length, source: !!body.source });
  const base = String(c.url).replace(/\/+$/, ''), model = c.imageModel || 'gpt-image-1';
  const auth = key ? { authorization: 'Bearer ' + key } : {};
  const common = { model, prompt, size: '1024x1024', background: 'transparent', output_format: 'png', quality: 'medium', n: 1 };
  let res;
  try {
    if (!refs.length) {
      res = await fetch(base + '/images/generations', { method: 'POST', headers: { ...auth, 'content-type': 'application/json' }, body: JSON.stringify(common), signal: AbortSignal.timeout(240000) });
    } else {
      const form = new FormData();
      for (const [k, v] of Object.entries(common)) form.append(k, String(v));
      refs.forEach((r, i) => form.append(refs.length > 1 ? 'image[]' : 'image', new Blob([r.buf], { type: r.mime }), 'ref-' + i + (r.mime === 'image/png' ? '.png' : r.mime === 'image/webp' ? '.webp' : '.jpg')));
      res = await fetch(base + '/images/edits', { method: 'POST', headers: auth, body: form, signal: AbortSignal.timeout(240000) });
    }
  } catch (e) { return { ok: false, error: e && e.name === 'TimeoutError' ? 'timeout' : 'unreachable' }; }
  const out = await res.json().catch(() => null);
  if (res.status === 401 || res.status === 403) return { ok: false, error: 'key' };
  if (res.status !== 200) return { ok: false, error: 'refused', detail: via.redact((out && out.error && (out.error.message || out.error)) || ('HTTP ' + res.status), vals) };
  const png = out && Array.isArray(out.data) && out.data[0] && out.data[0].b64_json;
  return png ? { ok: true, png } : { ok: false, error: 'empty' };
}

module.exports = { drawers, promptOf, draw, KINDS };
