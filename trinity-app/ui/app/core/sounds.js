import { reactive } from 'vue';

/**
 * Klänge für Momente (design trinity-design/screens/setup/stimme-und-toene.html › „Klänge für weitere Momente“,
 * docs/klaenge.md): five short sounds in the style of Trinity erwacht, quieter than it (sounds/<moment>.mp3, made with
 * ElevenLabs, sounds/LICENSE-sounds.txt). Where each one sounds:
 *   erledigt   a task moves to the last step of its flow (core/tasks.js loadTasks); an Agent-Lauf ends done (core/live.js)
 *   nachricht  a new entry in Mitteilungen of trinity-internal that the person wants „In Trinity“ (core/notify.js);
 *              more unseen notes in trinity-community (core/community.js)
 *   fehler     an Agent-Lauf fails (core/live.js); a command in the chat does not go through (components/AiChat.js)
 *   gesendet   an order to the AI goes out (core/api.js aiChat, core/chat.js sendPlace); a message in a chat of
 *              trinity-internal is sent (components/PlatformChat.js)
 *   zuhoeren   the microphone goes on (core/voice-cloud.js hearing, realtime)
 *
 *   play(moment)   at most one sound at a time, the same moment not again within GAP — in every Trinity page of this
 *                  browser (the first one that notes it sounds); never while the person set „Nicht stören“ or switched
 *                  sounds off (Einstellungen › Trinity › Töne, ~/.trinity/sounds.json, engine/lib/sounds-file.js). A
 *                  browser that does not allow sound yet (no click so far) stays silent.
 *   hear(moment)   the ▶ in the settings: plays even while switched off
 * The wake sound of Trinity erwacht (components/TrinityAwake.js) asks soundsOn(): the switch, not „Nicht stören“.
 */
export const MOMENTS = ['erledigt', 'nachricht', 'fehler', 'gesendet', 'zuhoeren'];
export const GAP = 3000;     // ms: the same moment again only after this
export const LEN = 1500;     // ms: how long one sounds (the files are 1.5 s); another one waits that long
export const VOLUME = .6;    // the files are already quieter than wake.mp3, which plays at .8

export const sounds = reactive({ ready: false, error: false, on: true, dnd: false });

const MARK = 'trinity-moment';   // localStorage: { key, at } of the last sound in any page of this browser
const lastOf = {};               // moment → when it last sounded in this page
let lastAt = 0, current = null, loading = null;

const fileOf = key => new URL('../sounds/' + key + '.mp3', import.meta.url).href;

function readMark() { try { const m = JSON.parse(localStorage.getItem(MARK) || 'null'); return m && typeof m.at === 'number' ? m : null; } catch { return null; } }
function writeMark(key, at) { try { localStorage.setItem(MARK, JSON.stringify({ key, at })); } catch { /* this page only */ } }

/** Would this moment sound now? Nothing changes. */
function allowed(key, now = Date.now()) {
  if (!MOMENTS.includes(key) || !sounds.on || sounds.dnd) return false;
  if (now - lastAt < LEN || now - (lastOf[key] || 0) < GAP) return false;
  const m = readMark();
  if (m && m.at <= now && now - m.at < (m.key === key ? GAP : LEN)) return false;
  return true;
}

function start(key) {
  try {
    if (current) current.pause();
    const a = new Audio(fileOf(key));
    a.volume = VOLUME;
    current = a;
    const p = a.play();
    if (p && p.catch) p.catch(() => {});   // not allowed yet (no click so far): silent
  } catch { /* no sound in this browser */ }
}

/** One moment's sound, if it may (see the top). true when it sounds. */
export function play(key, now = Date.now()) {
  if (!sounds.ready) loadSounds();
  if (!allowed(key, now)) return false;
  lastAt = now; lastOf[key] = now;
  writeMark(key, now);
  start(key);
  return true;
}

/** Listen to a moment (the ▶ in the settings), also while switched off. */
export function hear(key) { if (MOMENTS.includes(key)) start(key); }

/** Sounds on, as the person switched it (the wake sound follows this, not „Nicht stören“). */
export const soundsOn = () => sounds.on;

/** The switch and „Nicht stören“ from the engine; once, again with force. */
export function loadSounds(force = false) {
  if (loading) return loading;
  if (sounds.ready && !force) return Promise.resolve(sounds);
  loading = fetch('/api/sounds').then(r => r.json()).then(r => {
    sounds.on = r.on !== false; sounds.dnd = !!r.dnd; sounds.error = false;
  }).catch(() => { sounds.error = true; }).finally(() => { sounds.ready = true; loading = null; });
  return loading;
}

/** Switch on or off (Einstellungen › Trinity › Töne); saved at once for this person. */
export async function setSoundsOn(on) {
  const was = sounds.on;
  sounds.on = !!on;
  try {
    const r = await (await fetch('/api/sounds', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ on: !!on }) })).json();
    if (!r || !r.ok) throw new Error('save');
    sounds.on = r.on !== false; sounds.dnd = !!r.dnd;
    return { ok: true };
  } catch { sounds.on = was; return { ok: false }; }
}

/** „Nicht stören“ as the status select in trinity-internal just set it (screens/Platform.js). */
export function setDnd(on) { sounds.dnd = !!on; }

/**
 * A change of an Agent-Lauf (live event 'agent-runs' with its status, engine/ui.js): „erledigt“ when it ends done,
 * „fehler“ when it fails — only for a run this page saw unfinished, so a later change of a finished run (a pull
 * request, the report read again) stays quiet.
 */
const runSeen = new Map();   // '<agent>/<run>' → the status seen last
export function runChanged(c, now = Date.now()) {
  if (!c || !c.id || !c.run || !c.status) return '';
  const k = c.id + '/' + c.run, was = runSeen.get(k);
  runSeen.set(k, c.status);
  if (!was || was === c.status || !['running', 'waiting', 'queued'].includes(was)) return '';
  const key = c.status === 'done' ? 'erledigt' : c.status === 'failed' ? 'fehler' : '';
  if (key) play(key, now);
  return key;
}
