import { reactive, markRaw, watch as follow } from 'vue';
import { api } from './api.js';
import * as server from './call-media.js';
import { onPlatformLive } from './platform-live.js';
import { I18n } from './i18n.js';
import { blurred } from './blur.js';

/**
 * Calls (A9, contract 1.13/1.14; designs entwicklung/design/zusammenarbeit-v1.html, kommunikation-v1.html).
 *
 * Picture and sound go straight from browser to browser (WebRTC, everyone with everyone). The platform server only
 * passes the set-up on, through the workbench: offer, answer, candidates (api.workCall action signal, live "signal").
 * Who sends the offer: the one who joins, to everyone already there; the others answer. A change later on (sharing
 * the screen without a camera) offers again from the side that changed.
 *
 * Kinds of call: a room in a project (and channel), calling people (it rings for them, live "ring"), a meeting's call.
 * The call shows as a slim bar at the bottom by default, so one keeps working; "Groß" opens the full window.
 * The page renews its place every 30 s (join); a person not seen for 90 s counts as gone on the server; after a reload
 * the bar offers to go back in (watch()).
 *
 * Larger calls (I, design trinity-internal-rest-v1.html): when the platform says the call runs through a media server
 * (CallJoined.media, live call.media), core/call-media.js carries picture and sound — LiveKit into the same tiles, Jitsi
 * embedded (.pw-jitsi). "Automatisch" starts direct and moves to LiveKit with the 6th person; the mesh closes once
 * LiveKit carries the call.
 *
 * Calls v2 (contract 1.31, design entwicklung/design/calls-v2.html): a look before joining (devices, level, "join muted",
 * "remember", call.pre), devices switched in the call (the track is swapped, the speaker via setSinkId), noise filter,
 * push-to-talk (hold Space), shortcuts (Ctrl+D mic, Ctrl+E camera, Ctrl+Shift+K hand); sharing keeps the camera (the
 * screen is a second picture: call.screens[person], my own call.screen), with the tab's or system's sound, sharp for text
 * or smooth for motion; mic, camera and hand of everyone at the call (people[].mic/cam/hand); signs (call.reacts); the
 * transcript lines as captions (call.lines); the connection per person from getStats (call.net); the lead (orders:
 * mute, camera, removed; the lobby: call.waiting until admitted); a pointer on the shared screen and extensions in the
 * call over the same way (live call.ext, core/call-ext.js).
 *
 * Transcript: only when everyone agreed. Each browser writes down only what its own person says (the browser's speech
 * recognition, which Chrome and Edge run on their maker's servers — the consent text says so).
 */

export const call = reactive({
  open: false,       // in a call (bar or window)
  big: false,        // the full window instead of the bar
  trError: '',      // why the server did not take my yes or no to the transcript ('privacy-off': the company switched it off)
  id: '',
  project: '',       // the project's id on the platform ('' for a direct call)
  channel: '',
  dm: '',
  meeting: '',
  name: '',          // what the call is about, for the head (project, people, meeting)
  task: '',
  info: null,        // the call as the server says it (people, ringing, transcript …)
  me: '',            // my person id there
  local: null,       // my camera and microphone (MediaStream)
  screen: null,      // my shared screen (MediaStream) while sharing
  streams: {},       // person id → their MediaStream
  mic: true,
  cam: true,
  error: '',
  started: 0,
  hearing: false,    // the speech recognition runs
  canHear: typeof window !== 'undefined' && !!(window.SpeechRecognition || window.webkitSpeechRecognition),
  after: '',         // the call id whose summary page shows (PlatformAfter)
  afterProject: '',
  ring: null,        // a call ringing for me: { call, from, at }
  back: null,        // after a reload: the call I was in ({ id, name })
  offer: null,       // a call Trinity started and shows (trinity_show puzzle call): { id, name, task } until I join
  notices: [],       // invitations and reminders: [{ id, kind, meeting, title, start, from }]
  speaking: {},      // F: person id → true while they speak (green edge); me under call.me
  pinned: '',        // F: a face pulled to the front while someone shares the screen ('' = the screen)
  media: 'direct',   // I: how picture and sound run: direct (mesh) | livekit | jitsi
  // ── v2 ──
  pre: null,         // before joining: the arguments of enter() while the look before shows (PlatformCallPre)
  waiting: false,    // the lobby: waiting at the door until the lead lets me in
  screens: {},       // person id → their shared screen (MediaStream), apart from their camera
  hand: false,       // my hand is raised
  reacts: [],        // signs flying over the tiles: [{ k, from, sign }]
  lines: [],         // the last transcript lines as captions: [{ k, name, text }]
  cc: true,          // show the captions (while the transcript runs)
  net: {},           // person id → 1..4 how well the connection to them runs (4 = good); me under call.me = the worst
  notes: [],         // small notes while the call is small or big: [{ k, kind, name, text }]
  pointer: null,     // a pointer on the shared screen: { x, y, from, k }
  ext: {},           // extension name → its latest data in this call (core/call-ext.js)
  devices: { mic: [], cam: [], out: [] },
  level: 0,          // my microphone level 0..1 (the look before, the device menu)
  talking: false,    // push-to-talk: Space held
  prefs: loadPrefs(),
  meetingInfo: null, // the meeting of this call: { title, agenda } (the Agenda extension reads it)
  blurError: false,  // the blurred background could not start in this browser
});

// ── preferences of this device: devices, noise filter, push-to-talk, the look before ──
function loadPrefs() {
  const d = { mic: '', cam: '', out: '', noise: true, ptt: false, muted: false, remember: false, shareSound: true, shareCam: true, sharp: 'text', surface: 'window', cc: true, blur: false };
  try { return { ...d, ...JSON.parse(localStorage.getItem('trinity.call.prefs') || '{}') }; } catch { return d; }
}
export function savePrefs(p) {
  Object.assign(call.prefs, p);
  try { localStorage.setItem('trinity.call.prefs', JSON.stringify(call.prefs)); } catch { /* not kept then */ }
}
let k = 0;
const key = () => ++k;

const peers = new Map();      // person id → RTCPeerConnection
const mainOf = new Map();     // person id → the id of their first stream (camera and voice)
const shareSenders = new Map();   // person id → the senders of my shared screen (picture, sound)
const waiting = new Map();    // person id → candidates that came before the remote description
let ice = [];
let off = null;
let renew = null;
let rec = null;
let remote = null;      // I: the media server's side (core/call-media.js)
let moving = false;
let jhost = null;       // I: where Jitsi is embedded
follow(() => call.big, b => { if (jhost) jhost.classList.toggle('big', b); });

const others = () => (call.info ? call.info.people.filter(p => p.id !== call.me) : []);

function peer(id) {
  if (peers.has(id)) return peers.get(id);
  const pc = new RTCPeerConnection({ iceServers: ice });
  peers.set(id, pc);
  const tracks = call.local ? call.local.getTracks() : [];
  for (const tr of tracks) pc.addTrack(tr, call.local);
  // without a camera or microphone: still receive the others' picture and sound
  if (!tracks.some(t => t.kind === 'audio')) pc.addTransceiver('audio', { direction: 'recvonly' });
  if (!tracks.some(t => t.kind === 'video')) pc.addTransceiver('video', { direction: 'recvonly' });
  if (call.screen) shareTo(id, pc);
  pc.onicecandidate = e => { if (e.candidate) signal(id, { type: 'candidate', candidate: e.candidate.toJSON() }); };
  // a track without its stream (a picture line used only later, e.g. a screen without a camera) joins the one there is
  pc.ontrack = e => {
    const have = call.streams[id];
    const s0 = e.streams[0];
    // v2: a second stream while the person shares is the screen (the camera stays in the first)
    if (s0 && have && s0.id !== have.id && call.info && call.info.screen === id) { call.screens = { ...call.screens, [id]: markRaw(s0) }; return; }
    if (s0 && !have && call.info && call.info.screen === id && !s0.getAudioTracks().length && mainOf.has(id)) { call.screens = { ...call.screens, [id]: markRaw(s0) }; return; }
    const s = s0 || new MediaStream([...(have ? have.getTracks().filter(x => x.kind !== e.track.kind) : []), e.track]);
    mainOf.set(id, s.id);
    call.streams = { ...call.streams, [id]: markRaw(s) };
  };
  // the internal named no STUN/TURN server: two people in different networks never meet, the camera only lights up
  // (2026-11-24). Say why instead of waiting forever — after 15 s without a connection, or when it failed.
  const lonely = !ice.length;
  const nameOf = () => (((call.info && call.info.people) || []).find(p => p.id === id) || {}).name || '';
  const noTurn = () => {
    if (!lonely || ['connected', 'closed'].includes(pc.connectionState) || call.notes.some(x => x.kind === 'noturn' && x.id === id)) return;
    note('noturn', nameOf(), '', { stay: true, id });
  };
  const waitTurn = lonely ? setTimeout(noTurn, 15000) : null;
  pc.onconnectionstatechange = () => {
    if (pc.connectionState === 'connected') { clearTimeout(waitTurn); call.notes = call.notes.filter(x => !(x.kind === 'noturn' && x.id === id)); }
    if (pc.connectionState === 'failed') noTurn();
    // a short break (network change): try once more from this side, else let the next join set it up again
    if (pc.connectionState === 'failed' && pc.restartIce) { try { pc.restartIce(); offerTo(id).catch(() => drop(id)); } catch { drop(id); } }
    else if (pc.connectionState === 'closed') { clearTimeout(waitTurn); drop(id); }
  };
  return pc;
}

function drop(id) {
  const pc = peers.get(id);
  if (pc) { try { pc.close(); } catch { /* gone */ } }
  peers.delete(id);
  waiting.delete(id);
  mainOf.delete(id); shareSenders.delete(id);
  const s = { ...call.streams }; delete s[id]; call.streams = s;
  const sc = { ...call.screens }; delete sc[id]; call.screens = sc;
  const n = { ...call.net }; delete n[id]; call.net = n;
}

const signal = (to, data) => api.workCall({ action: 'signal', call: call.id, to, data }).catch(() => {});

async function offerTo(id) {
  const pc = peer(id);
  const o = await pc.createOffer();
  await pc.setLocalDescription(o);
  signal(id, { type: 'offer', sdp: o.sdp });
}

async function onSignal(n) {
  if (n.call !== call.id || !n.from || n.from === call.me) return;
  const d = n.data || {};
  try {
    if (d.type === 'offer') {
      const pc = peer(n.from);
      // both offered at the same moment: the one with the smaller id gives way
      if (pc.signalingState === 'have-local-offer') { if (call.me < n.from) return; await pc.setLocalDescription({ type: 'rollback' }); }
      await pc.setRemoteDescription({ type: 'offer', sdp: d.sdp });
      for (const c of waiting.get(n.from) || []) await pc.addIceCandidate(c);
      waiting.delete(n.from);
      const a = await pc.createAnswer();
      await pc.setLocalDescription(a);
      signal(n.from, { type: 'answer', sdp: a.sdp });
      // v2: my shared screen was not in their offer: offer it on top
      if (call.screen) setTimeout(() => offerTo(n.from).catch(() => {}), 300);
    } else if (d.type === 'answer') {
      const pc = peers.get(n.from);
      if (pc && pc.signalingState === 'have-local-offer') {
        await pc.setRemoteDescription({ type: 'answer', sdp: d.sdp });
        for (const c of waiting.get(n.from) || []) await pc.addIceCandidate(c);
        waiting.delete(n.from);
      }
    } else if (d.type === 'candidate' && d.candidate) {
      const pc = peers.get(n.from);
      if (pc && pc.remoteDescription) await pc.addIceCandidate(d.candidate);
      else waiting.set(n.from, [...(waiting.get(n.from) || []), d.candidate]);
    }
  } catch { /* a broken set-up: the next join tries again */ }
}

function onLive(n) {
  if (n.live === 'signal') return call.media === 'direct' ? onSignal(n) : undefined;
  if (n.call === call.id || (n.call && n.call.id === call.id)) {
    if (n.live === 'call.react') return flyReact(n.from, n.sign);
    if (n.live === 'call.line') return caption(n.line);
    if (n.live === 'call.order') return onOrder(n);
    if (n.live === 'call.ext') return onExt(n);
  }
  if (n.live === 'call.order' && call.waiting && n.call === call.id) return onOrder(n);
  if (n.live !== 'call' || !n.call || n.call.id !== call.id) return;
  noticeChanges(call.info, n.call);
  call.info = n.call;
  // the screen ended: its picture goes
  for (const pid of Object.keys(call.screens)) if (n.call.screen !== pid) { const sc = { ...call.screens }; delete sc[pid]; call.screens = sc; }
  if (n.call.media === 'livekit' && call.media === 'direct' && !n.ended) moveToServer();
  if (n.left) drop(n.left);
  if (call.pinned && !n.call.people.some(p => p.id === call.pinned)) call.pinned = '';
  if (n.ended) close(false);
  hear();
}

const audioWant = () => ({ ...(call.prefs.mic ? { deviceId: { exact: call.prefs.mic } } : {}), noiseSuppression: !!call.prefs.noise, echoCancellation: true, autoGainControl: true });
const videoWant = () => (call.prefs.cam ? { deviceId: { exact: call.prefs.cam } } : true);

// ── the blurred background (core/blur.js): the camera's own track stays in rawCam, the stream carries the blurred one ──
let rawCam = null, blurNow = null;
async function camTrack(raw) {
  rawCam = raw;
  if (blurNow) { blurNow.stop(); blurNow = null; }
  if (!call.prefs.blur || !raw) return raw;
  try { blurNow = await blurred(raw); call.blurError = false; return blurNow.track; }
  catch { call.blurError = true; return raw; }
}
async function withBlur(s) {
  const raw = s && s.getVideoTracks()[0];
  if (!raw || !call.prefs.blur) { rawCam = raw || null; return s; }
  const out = await camTrack(raw);
  if (out !== raw) { s.removeTrack(raw); s.addTrack(out); }
  return s;
}
// put another camera track into my stream and every connection (the old one is not stopped here)
function swapCam(next) {
  const local = call.local || new MediaStream();
  const old = local.getVideoTracks()[0];
  if (old === next) return;
  if (old) local.removeTrack(old);
  next.enabled = call.cam;
  local.addTrack(next);
  // a new stream object, so the pictures on the page take the new track (the connections keep their senders)
  call.local = markRaw(new MediaStream(local.getTracks()));
  for (const pc of peers.values()) {
    const sender = pc.getSenders().find(x => x.track === old) || pc.getSenders().find(x => x.track && x.track.kind === 'video' && ![...(shareSenders.values())].flat().includes(x));
    if (sender) sender.replaceTrack(next).catch(() => {});
  }
  if (remote && remote.swap) remote.swap(next).catch(() => {});
}
/** Background blurred on or off, before or during the call. */
export async function setBlur(on) {
  savePrefs({ blur: !!on });
  const raw = rawCam || (call.local && call.local.getVideoTracks()[0]);
  if (!raw) return;
  const out = await camTrack(raw);
  if (on && out === raw) savePrefs({ blur: false });
  swapCam(out);
}

async function media() {
  const s = await mediaRaw();
  return s ? withBlur(s) : s;
}
async function mediaRaw() {
  // a chosen device that is gone (unplugged) falls back to the system's
  const tries = [{ audio: audioWant(), video: videoWant() }, { audio: true, video: true }];
  for (const c of tries) { try { return await navigator.mediaDevices.getUserMedia(c); } catch { /* next */ } }
  try { const s = await navigator.mediaDevices.getUserMedia({ audio: audioWant() }); call.cam = false; return s; }
  catch {
    try { const s = await navigator.mediaDevices.getUserMedia({ audio: true }); call.cam = false; return s; }
    catch { call.error = 'media'; call.cam = false; return null; }
  }
}

/** The devices there are (names only after the first permission). */
export async function devices() {
  try {
    const all = await navigator.mediaDevices.enumerateDevices();
    const of = kind => all.filter(d => d.kind === kind && d.deviceId).map(d => ({ id: d.deviceId, name: d.label || '' }));
    call.devices = { mic: of('audioinput'), cam: of('videoinput'), out: of('audiooutput') };
  } catch { /* none */ }
  return call.devices;
}
try { navigator.mediaDevices.addEventListener('devicechange', () => { devices(); }); } catch { /* not offered */ }

/** Switch a device in the running call (or before it): the new track replaces the old one everywhere. */
export async function useDevice(kind, id) {
  savePrefs({ [kind]: id });
  if (kind === 'out') return;   // the speaker: the audio elements follow call.prefs.out (PlatformCall)
  if (!call.local && !call.pre) return;
  const isMic = kind === 'mic';
  let s;
  try { s = await navigator.mediaDevices.getUserMedia(isMic ? { audio: audioWant() } : { video: videoWant() }); } catch { return; }
  let tr = isMic ? s.getAudioTracks()[0] : s.getVideoTracks()[0];
  if (!tr) return;
  if (!isMic) {
    const oldRaw = rawCam;
    tr = await camTrack(tr);
    if (oldRaw && oldRaw !== rawCam) oldRaw.stop();
  }
  tr.enabled = isMic ? call.mic : call.cam;
  const local = call.local || new MediaStream();
  const old = isMic ? local.getAudioTracks()[0] : local.getVideoTracks()[0];
  if (old) { local.removeTrack(old); old.stop(); }
  local.addTrack(tr);
  call.local = markRaw(local);
  for (const pc of peers.values()) {
    const sender = pc.getSenders().find(x => x.track === old) || pc.getSenders().find(x => x.track && x.track.kind === tr.kind && ![...(shareSenders.values())].flat().includes(x));
    if (sender) sender.replaceTrack(tr).catch(() => {});
  }
  if (remote && remote.swap) remote.swap(tr).catch(() => {});
  metering(true);
}

/** The noise filter: the browser's own noise suppression, switched on the running track. */
export async function setNoise(on) {
  savePrefs({ noise: !!on });
  const tr = call.local && call.local.getAudioTracks()[0];
  if (tr && tr.applyConstraints) tr.applyConstraints({ ...tr.getConstraints(), noiseSuppression: !!on }).catch(() => {});
}

function askNotify() {
  try { if (typeof Notification !== 'undefined' && Notification.permission === 'default') Notification.requestPermission().catch(() => {}); } catch { /* not offered */ }
}

/**
 * Into a call — one of:
 *   { project, channel?, task? }   start the room of a project (channel)
 *   { people: [ids] }              call people (it rings for them)
 *   { meeting }                    a meeting's call
 *   { id }                         join a running call
 * name: what the head shows.
 */
export async function enter(args) {
  if (call.open) return;
  // v2: the look before joining, unless the choice is remembered or it is a quick join (accepting a ring)
  if (!args.quick && !call.prefs.remember) return openPre(args);
  const { project = '', channel = '', task = '', id = '', people = null, meeting = '', name = '' } = args;
  askNotify();
  const pre = call.pre;
  // a call opens big, with the pictures (it used to open as the bar: who started it saw only the bar until someone came)
  Object.assign(call, { open: true, big: true, error: '', project, channel, dm: '', meeting, name, task, id: '', info: null, streams: {}, screens: {}, net: {}, reacts: [], lines: [], notes: [], ext: {}, pointer: null,
    mic: pre ? call.mic : !call.prefs.muted, cam: pre ? call.cam : true, hand: false, waiting: false, pre: null, started: Date.now(), back: null, speaking: {}, pinned: '', cc: call.prefs.cc });
  if (call.ring && call.ring.call.id === id) call.ring = null;
  const s = call.local || await media();
  if (s) {
    call.local = markRaw(s);
    for (const tr of s.getAudioTracks()) tr.enabled = call.mic;
    for (const tr of s.getVideoTracks()) tr.enabled = call.cam;
  }
  if (!s || !s.getVideoTracks().length) call.cam = false;
  const r = await api.workCall(id ? { action: 'join', call: id }
    : people ? { action: 'people', to: people }
      : meeting ? { action: 'meeting', meeting }
        : { action: 'start', id: project, task, channel });
  // the bar stays with the reason; dismiss() closes it
  if (!r.ok) { call.error = r.error || 'server'; stopLocal(); return; }
  // the lobby: wait at the door; the lead's answer comes live (call.order admitted / denied)
  if (r.waiting) {
    Object.assign(call, { waiting: true, id: r.call, me: r.me || '' });
    off = onPlatformLive(onLive);
    return;
  }
  ice = r.ice || [];
  // from here on the ids the platform uses ('local' would not match the page after the call)
  Object.assign(call, { id: r.call.id, info: r.call, project: r.call.project || '', channel: r.call.channel || '', dm: r.call.dm || '', meeting: r.call.meeting || '',
    task: r.call.task || task, started: Date.parse(r.call.at) || Date.now(), me: r.me || '' });
  if (!off) off = onPlatformLive(onLive);
  for (const [n, data] of Object.entries(r.state || {})) call.ext = { ...call.ext, [n]: data };
  // a meeting's call: its title and agenda (the Agenda extension starts from it)
  if (call.meeting) api.workMeeting(call.meeting).then(m => { const x = (m && (m.meeting || m)) || {}; if (x.title || x.agenda) call.meetingInfo = { title: x.title || '', agenda: x.agenda || '' }; }).catch(() => {});
  if (r.media) await useMedia(r.media, name);
  else for (const p of others()) offerTo(p.id).catch(() => {});
  // my state for the others: mic and camera as I come in
  if (!call.mic || !call.cam) tellMe({ mic: call.mic, cam: call.cam });
  keys(true);
  stats(true);
  renew = setInterval(async () => {
    const j = await api.workCall({ action: 'join', call: call.id }).catch(() => null);
    if (j && j.ok) call.info = j.call;
    else if (j && j.error === 'missing') close(false);
  }, 30000);
  hear();
  listen(true);
}

// I: picture and sound through the media server the platform names
async function useMedia(m, name = '') {
  try {
    if (m.adapter === 'livekit') {
      remote = await server.livekit(call, m, { gone: () => { if (call.open && call.media === 'livekit') call.error = 'media-server'; } });
      call.media = 'livekit';
      // the mesh goes once LiveKit carries the call (its streams are replaced as LiveKit's arrive)
      for (const [pid, pc] of [...peers]) { try { pc.close(); } catch { /* gone */ } peers.delete(pid); waiting.delete(pid); }
    } else if (m.adapter === 'jitsi') {
      stopLocal();   // camera and microphone belong to the embedded Jitsi now
      jhost = document.createElement('div');
      jhost.className = 'pw-jitsi' + (call.big ? ' big' : '');
      document.body.appendChild(jhost);
      call.media = 'jitsi';
      remote = await server.jitsi(call, m, jhost, name);
    }
  } catch (e) { call.error = 'media-server'; console.error('Medienserver:', e && e.message); }
}

// auto: the 6th person moved the call to LiveKit; fetch my way in and switch without leaving
async function moveToServer() {
  if (moving) return;
  moving = true;
  const r = await api.workCall({ action: 'media', call: call.id }).catch(() => null);
  if (r && r.ok && call.open) await useMedia(r.media);
  moving = false;
}

function stopLocal() {
  for (const s of [call.local, call.screen]) if (s) for (const tr of s.getTracks()) tr.stop();
  if (blurNow) { blurNow.stop(); blurNow = null; }
  if (rawCam) { rawCam.stop(); rawCam = null; }
  call.local = null; call.screen = null;
}

// ── v2: the look before joining ──
function openPre(args) {
  call.pre = { ...args };
  call.mic = !call.prefs.muted; call.cam = true; call.error = '';
  devices();
  media().then(s => {
    if (!call.pre) { if (s) for (const tr of s.getTracks()) tr.stop(); return; }
    if (s) { call.local = markRaw(s); for (const tr of s.getAudioTracks()) tr.enabled = call.mic; }
    devices();
    metering(true);
  });
}
/** From the look before into the call. */
export function joinNow() {
  if (!call.pre) return;
  const args = { ...call.pre, quick: true };
  if (call.local) for (const tr of call.local.getVideoTracks()) tr.enabled = call.cam;
  metering(false);
  return enter(args);
}
export function cancelPre() {
  call.pre = null;
  metering(false);
  stopLocal();
  call.error = '';
}

// my microphone's level (the look before, the device menu): one analyser on my own track
let lvl = null;
function metering(on) {
  if (lvl) { clearInterval(lvl.t); try { lvl.ctx.close(); } catch { /* closed */ } lvl = null; call.level = 0; }
  const tr = on && call.local && call.local.getAudioTracks()[0];
  if (!tr) return;
  try {
    const ctx = new (window.AudioContext || window.webkitAudioContext)();
    const an = ctx.createAnalyser(); an.fftSize = 512;
    ctx.createMediaStreamSource(new MediaStream([tr])).connect(an);
    const buf = new Float32Array(an.fftSize);
    lvl = { ctx, t: setInterval(() => { an.getFloatTimeDomainData(buf); let sum = 0; for (const v of buf) sum += v * v; call.level = Math.min(1, Math.sqrt(sum / buf.length) * 8); }, 120) };
  } catch { /* no level then */ }
}
export const meter = on => metering(on);

function close(tellServer = true) {
  const id = call.id;
  const kept = call.info && call.info.transcript === 'on';
  if (tellServer && id) api.workCall({ action: 'leave', call: id }).catch(() => {});
  for (const pid of [...peers.keys()]) drop(pid);
  if (off) { off(); off = null; }
  if (renew) { clearInterval(renew); renew = null; }
  stopHearing();
  listen(false);
  keys(false);
  stats(false);
  metering(false);
  mainOf.clear(); shareSenders.clear();
  if (remote) { remote.close(); remote = null; }
  if (jhost) { jhost.remove(); jhost = null; }
  stopLocal();
  // with a transcript: the page after the call (summary, tasks)
  if (kept && id) Object.assign(call, { after: id, afterProject: call.project });
  Object.assign(call, { open: false, big: false, id: '', info: null, streams: {}, screens: {}, error: '', speaking: {}, pinned: '', media: 'direct', waiting: false, hand: false, reacts: [], lines: [], net: {}, notes: [], ext: {}, pointer: null, meetingInfo: null });
}

export const leave = () => close(true);
/** Closes the bar after a failed start (nothing to leave on the server). */
export const dismiss = () => close(false);

// v2: the others see my mic, camera and hand at the call
let meT = null, mePending = {};
function tellMe(b) {
  if (!call.id || call.waiting) return;
  Object.assign(mePending, b);
  clearTimeout(meT);
  meT = setTimeout(() => {
    const body = mePending; mePending = {};
    api.workCall({ action: 'me', call: call.id, ...body }).then(r => { if (r && r.ok) { const { ok, me, ...info } = r; call.info = info; } }).catch(() => {});
  }, 150);
}

function setMic(on) {
  call.mic = !!on;
  if (call.local) for (const tr of call.local.getAudioTracks()) tr.enabled = call.mic;
  if (remote) remote.mic(call.mic);
  hear();
}
export function toggleMic() {
  setMic(!call.mic);
  tellMe({ mic: call.mic });
}
export function toggleCam() {
  call.cam = !call.cam;
  if (call.local) for (const tr of call.local.getVideoTracks()) tr.enabled = call.cam;
  if (rawCam) rawCam.enabled = call.cam;
  if (remote) remote.cam(call.cam);
  if (call.pre) return;
  tellMe({ cam: call.cam });
}
export function toggleHand() {
  call.hand = !call.hand;
  tellMe({ hand: call.hand });
}

/** A sign into the call: everyone sees it fly over my tile. */
export function react(sign) {
  if (!call.id) return;
  flyReact(call.me, sign);
  api.workCall({ action: 'react', call: call.id, sign }).catch(() => {});
}
function flyReact(from, sign) {
  if (from === call.me && call.reacts.some(r => r.from === from && r.sign === sign && r.mine)) return;
  const r = { k: key(), from, sign, mine: from === call.me };
  call.reacts = [...call.reacts, r].slice(-12);
  setTimeout(() => { call.reacts = call.reacts.filter(x => x.k !== r.k); }, 3200);
}

// captions: the transcript lines as they come
function caption(l) {
  if (!l || !l.text) return;
  const c = { k: key(), name: l.person === call.me ? '' : l.name, who: l.name, mine: l.person === call.me, text: l.text };
  call.lines = [...call.lines, c].slice(-2);
  setTimeout(() => { call.lines = call.lines.filter(x => x.k !== c.k); }, 8000);
}

// small notes: a hand goes up, someone starts sharing, someone waits at the door
function note(kind, name, text = '', extra = {}) {
  const n = { k: key(), kind, name, text, ...extra };
  call.notes = [...call.notes, n].slice(-3);
  // a question to the person (a proposed task) stays until answered
  if (!extra.stay) setTimeout(() => { call.notes = call.notes.filter(x => x.k !== n.k); }, 6000);
}
/** A note from outside the call core (extensions: a proposed task, a trigger). */
export const addNote = (kind, name, text = '', extra = {}) => note(kind, name, text, extra);
export const dropNote = k => { call.notes = call.notes.filter(x => x.k !== k); };
function noticeChanges(was, now) {
  if (!was || !now) return;
  const before = new Map(was.people.map(p => [p.id, p]));
  for (const p of now.people) {
    if (p.id === call.me) { call.hand = !!p.hand; continue; }
    const b = before.get(p.id);
    if (p.hand && !(b && b.hand)) note('hand', p.name);
  }
  if (now.screen && now.screen !== was.screen && now.screen !== call.me) note('screen', (now.people.find(p => p.id === now.screen) || {}).name || '');
  const w0 = new Set((was.waiting || []).map(w => w.id));
  for (const w of now.waiting || []) if (!w0.has(w.id) && amLead(now)) note('knock', w.name);
}
const amLead = (info = call.info) => !!(info && info.people.some(p => p.id === call.me && p.lead));
export const isLead = () => amLead();

// the lead's orders to me
function onOrder(n) {
  const by = (n.by && n.by.name) || '';
  if (n.kind === 'mute') { if (call.mic) { setMic(false); tellMe({ mic: false }); } note('muted', by); }
  else if (n.kind === 'camera') note('camera', by);
  else if (n.kind === 'removed') { close(false); call.error = 'removed'; call.open = true; call.id = ''; }
  else if (n.kind === 'denied') { const id = call.id; close(false); if (id) { call.error = 'denied'; call.open = true; } }
  else if (n.kind === 'admitted' && call.waiting) {
    const id = call.id;
    if (off) { off(); off = null; }
    const keep = { name: call.name, project: call.project, channel: call.channel, task: call.task };
    call.open = false; call.waiting = false;
    enter({ ...keep, id, quick: true });
  }
}

/** The lead: mute, camera, hand-down, remove, lead, lobby, admit, deny. */
export async function lead(what, person = '', on) {
  if (!call.id) return { ok: false };
  const r = await api.workCall({ action: 'lead', call: call.id, do: what, ...(person ? { person } : {}), ...(typeof on === 'boolean' ? { on } : {}) }).catch(() => ({ ok: false }));
  if (r.ok) { const { ok, me, ...info } = r; call.info = info; }
  return r;
}

// ── extensions and the pointer: data to everyone in the call (live call.ext) ──
const extListeners = new Set();
export function onExtData(fn) { extListeners.add(fn); return () => extListeners.delete(fn); }
function onExt(n) {
  if (n.ext === 'zeiger') {
    if (n.from === call.me) return;
    const p = { ...(n.data || {}), from: n.from, k: key() };
    call.pointer = p;
    setTimeout(() => { if (call.pointer && call.pointer.k === p.k) call.pointer = null; }, 2500);
    return;
  }
  call.ext = { ...call.ext, [n.ext]: n.data };
  for (const fn of extListeners) { try { fn(n); } catch { /* the listener's own trouble */ } }
}
/** Send an extension's data (keep: the state for who comes later; stage: true/false). */
export async function sendExt(ext, body) {
  if (!call.id) return { ok: false };
  const r = await api.workCall({ action: 'ext', call: call.id, ext, ...body }).catch(() => ({ ok: false }));
  if (r.ok) { const { ok, me, ...info } = r; call.info = info; }
  return r;
}
/** Point at a spot on the shared screen (0..1 each way); everyone sees a dot for a moment. */
export function point(x, y) {
  const p = { x, y, from: call.me, k: key() };
  call.pointer = p;
  setTimeout(() => { if (call.pointer && call.pointer.k === p.k) call.pointer = null; }, 2500);
  sendExt('zeiger', { data: { x: Math.round(x * 1000) / 1000, y: Math.round(y * 1000) / 1000 } });
}

// ── shortcuts and push-to-talk ──
let keyOn = null;
function keys(on) {
  if (keyOn) { window.removeEventListener('keydown', keyOn.d, true); window.removeEventListener('keyup', keyOn.u, true); keyOn = null; }
  if (!on) return;
  const typing = e => { const t = e.target; return t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName)); };
  const d = e => {
    if (!call.open || !call.id) return;
    const ctl = e.ctrlKey || e.metaKey;
    if (ctl && !e.shiftKey && !e.altKey && (e.key === 'd' || e.key === 'D')) { e.preventDefault(); toggleMic(); }
    else if (ctl && !e.shiftKey && !e.altKey && (e.key === 'e' || e.key === 'E')) { e.preventDefault(); toggleCam(); }
    else if (ctl && e.shiftKey && (e.key === 'k' || e.key === 'K')) { e.preventDefault(); toggleHand(); }
    else if (e.code === 'Space' && call.prefs.ptt && !call.mic && !e.repeat && !typing(e)) { e.preventDefault(); call.talking = true; setMic(true); }
  };
  const u = e => { if (e.code === 'Space' && call.talking) { e.preventDefault(); call.talking = false; setMic(false); } };
  window.addEventListener('keydown', d, true);
  window.addEventListener('keyup', u, true);
  keyOn = { d, u };
}

// ── the connection per person: round trip and lost packets from getStats every 2 s ──
let statT = null;
const lastStat = new Map();
function stats(on) {
  if (statT) { clearInterval(statT); statT = null; }
  lastStat.clear();
  if (!on) return;
  statT = setInterval(async () => {
    if (call.media !== 'direct') return;   // LiveKit says it itself (call-media.js)
    const next = {};
    for (const [id, pc] of peers) {
      try {
        const rep = await pc.getStats();
        let rtt = 0, lost = 0, got = 0;
        rep.forEach(s => {
          if (s.type === 'candidate-pair' && s.nominated && s.currentRoundTripTime) rtt = s.currentRoundTripTime;
          if (s.type === 'inbound-rtp') { lost += s.packetsLost || 0; got += s.packetsReceived || 0; }
        });
        const was = lastStat.get(id) || { lost, got };
        lastStat.set(id, { lost, got });
        const dl = lost - was.lost, dg = got - was.got;
        const loss = dl + dg > 0 ? dl / (dl + dg) : 0;
        next[id] = loss > 0.08 || rtt > 0.6 ? 1 : loss > 0.03 || rtt > 0.3 ? 2 : loss > 0.01 || rtt > 0.15 ? 3 : 4;
      } catch { /* closed */ }
    }
    const vals = Object.values(next);
    if (call.me) next[call.me] = vals.length ? Math.min(...vals) : 4;
    call.net = next;
  }, 2000);
}
export const setNet = n => { call.net = n; };

// F: the server tells everyone who shares (call.info.screen); it becomes their big area
async function tellScreen(on) {
  if (!call.id) return;
  const r = await api.workCall({ action: 'screen', call: call.id, on }).catch(() => null);
  if (r && r.ok) { const { ok, me, ...info } = r; call.info = info; }
}

// v2: my screen goes as its own stream next to my camera (picture, and the sound of the tab or system when chosen)
function shareTo(id, pc) {
  if (!call.screen || shareSenders.has(id)) return;
  shareSenders.set(id, call.screen.getTracks().map(tr => pc.addTrack(tr, call.screen)));
}
function unshareFrom(id, pc) {
  for (const s of shareSenders.get(id) || []) { try { pc.removeTrack(s); } catch { /* gone */ } }
  shareSenders.delete(id);
}

let camBefore = null;
/** Share or stop. opts (the share menu): { surface: monitor|window|browser, sound, sharp: text|motion, cam } */
export async function toggleScreen(opts = {}) {
  if (call.media === 'jitsi') { if (remote) remote.screen(); return; }   // Jitsi shares itself
  if (call.screen) return stopScreen();
  const o = { surface: call.prefs.surface, sound: call.prefs.shareSound, sharp: call.prefs.sharp, cam: call.prefs.shareCam, ...opts };
  savePrefs({ surface: o.surface, shareSound: !!o.sound, sharp: o.sharp, shareCam: !!o.cam });
  let s;
  try {
    s = await navigator.mediaDevices.getDisplayMedia({
      video: { displaySurface: o.surface, frameRate: o.sharp === 'motion' ? 30 : 15 },
      audio: o.sound ? { suppressLocalAudioPlayback: false } : false,
      ...(o.sound ? { systemAudio: 'include' } : {}), selfBrowserSurface: 'exclude', surfaceSwitching: 'include',
    });
  } catch { return; }   // the person said no
  const tr = s.getVideoTracks()[0];
  try { tr.contentHint = o.sharp === 'motion' ? 'motion' : 'detail'; } catch { /* not offered */ }
  call.screen = markRaw(s);
  tr.onended = () => { if (call.screen === s) stopScreen(); };
  call.pinned = '';
  // the others learn first that I share, so the second stream is taken as the screen
  await tellScreen(true);
  if (!o.cam && call.cam) { camBefore = true; toggleCam(); } else camBefore = null;
  for (const [id, pc] of peers) { shareTo(id, pc); offerTo(id).catch(() => {}); }
  if (remote) await remote.screen(s).catch(() => {});
}
async function stopScreen() {
  const s = call.screen;
  if (!s) return;
  for (const tr of s.getTracks()) tr.stop();
  call.screen = null;
  for (const [id, pc] of peers) { unshareFrom(id, pc); offerTo(id).catch(() => {}); }
  if (remote) remote.screen(null).catch(() => {});
  if (camBefore && !call.cam) toggleCam();
  camBefore = null;
  tellScreen(false);
}
/** What I share now, for the strip "Du teilst …" */
export const sharing = () => {
  const tr = call.screen && call.screen.getVideoTracks()[0];
  if (!tr) return null;
  const st = tr.getSettings ? tr.getSettings() : {};
  return { surface: st.displaySurface || '', label: tr.label || '', sound: call.screen.getAudioTracks().length > 0 };
};

/** F: pull a face to the front while someone shares ('' = back to the screen). */
export const pin = id => { call.pinned = id || ''; };

// ── F: who speaks (a green edge): the level of every voice, from the sound itself, no server ──
let actx = null;
const meters = new Map();   // person id → { stream, src, an, buf, until }
let meterTimer = null;
const SPEAK = 0.02, HOLD = 700;

function listen(on) {
  if (!on) {
    if (meterTimer) { clearInterval(meterTimer); meterTimer = null; }
    for (const m of meters.values()) { try { m.src.disconnect(); } catch { /* gone */ } }
    meters.clear();
    if (actx) { try { actx.close(); } catch { /* closed */ } actx = null; }
    return;
  }
  if (meterTimer) return;
  try { actx = new (window.AudioContext || window.webkitAudioContext)(); } catch { return; }
  meterTimer = setInterval(measure, 150);
}

function measure() {
  if (!actx) return;
  if (actx.state === 'suspended') actx.resume().catch(() => {});
  const want = { ...call.streams, ...(call.local && call.me ? { [call.me]: call.local } : {}) };
  for (const [id, m] of meters) if (want[id] !== m.stream) { try { m.src.disconnect(); } catch { /* gone */ } meters.delete(id); }
  for (const [id, s] of Object.entries(want)) {
    if (meters.has(id) || !s || !s.getAudioTracks().length) continue;
    try {
      const src = actx.createMediaStreamSource(s), an = actx.createAnalyser();
      an.fftSize = 512; src.connect(an);
      meters.set(id, { stream: s, src, an, buf: new Float32Array(an.fftSize), until: 0 });
    } catch { /* no sound to measure */ }
  }
  const now = Date.now(), next = {};
  for (const [id, m] of meters) {
    m.an.getFloatTimeDomainData(m.buf);
    let sum = 0; for (const v of m.buf) sum += v * v;
    const loud = Math.sqrt(sum / m.buf.length) > SPEAK && !(id === call.me && !call.mic);
    if (loud) m.until = now + HOLD;
    if (m.until > now) next[id] = true;
  }
  if (Object.keys(next).join() !== Object.keys(call.speaking).join()) call.speaking = next;
}

/** Bring more people into this call: it rings for them. */
export async function ringMore(ids) {
  if (!call.id || !ids.length) return { ok: false };
  const r = await api.workCall({ action: 'ring', call: call.id, to: ids });
  if (r.ok) { const { ok, me, ...info } = r; call.info = info; }
  return r;
}

/** Transcript: I want it / I agree (true), or no (false: off for everyone). */
export async function agree(yes) {
  const r = await api.workCall({ action: 'agree', call: call.id, agree: !!yes }).catch(e => ({ ok: false, error: e.message }));
  if (r.ok) { const { ok, me, ...info } = r; call.info = info; call.trError = ''; }
  // the server said no (e.g. the company switched the transcript off): say so instead of a button that does nothing
  else call.trError = r.error || 'failed';
  hear();
}

// the browser writes down what I say, while everyone agreed and my microphone is on
function hear() {
  const want = call.open && call.info && call.info.transcript === 'on' && call.mic && call.canHear;
  if (want && !rec) {
    const R = window.SpeechRecognition || window.webkitSpeechRecognition;
    rec = new R();
    rec.lang = I18n.state.work || I18n.state.lang || 'en';   // what people speak in the project: its work language
    rec.continuous = true;
    rec.interimResults = false;
    rec.onresult = e => {
      for (let i = e.resultIndex; i < e.results.length; i++) {
        const text = e.results[i].isFinal ? e.results[i][0].transcript.trim() : '';
        if (text) api.workCall({ action: 'line', call: call.id, text }).catch(() => {});
      }
    };
    // it stops by itself after a pause: start again while still wanted
    rec.onend = () => { const r = rec; rec = null; call.hearing = false; if (r && !r.stopped) hear(); };
    try { rec.start(); call.hearing = true; } catch { rec = null; }
  } else if (!want && rec) stopHearing();
}

function stopHearing() {
  if (rec) { rec.stopped = true; try { rec.stop(); } catch { /* stopped */ } }
  rec = null;
  call.hearing = false;
}

// ── ringing, invitations, reminders: for the whole page (PlatformRing) ──────

let watching = null;
let myId = '';   // who I am on the platform (for the ringing)
let tone = null;
const RING_MS = 30000;

// a soft two-note ring, repeated while it rings (no file needed)
function ringTone(on) {
  if (!on) { if (tone) { clearInterval(tone.t); try { tone.ctx.close(); } catch { /* closed */ } tone = null; } return; }
  if (tone) return;
  try {
    const ctx = new (window.AudioContext || window.webkitAudioContext)();
    const beep = () => {
      for (const [f, at] of [[660, 0], [880, 0.18]]) {
        const o = ctx.createOscillator(), g = ctx.createGain();
        o.frequency.value = f; g.gain.setValueAtTime(0.0001, ctx.currentTime + at);
        g.gain.exponentialRampToValueAtTime(0.12, ctx.currentTime + at + 0.02);
        g.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + at + 0.16);
        o.connect(g).connect(ctx.destination); o.start(ctx.currentTime + at); o.stop(ctx.currentTime + at + 0.18);
      }
    };
    beep();
    tone = { ctx, t: setInterval(beep, 1600) };
  } catch { /* no sound then */ }
}

function systemNote(title, body) {
  try { if (document.hidden && typeof Notification !== 'undefined' && Notification.permission === 'granted') new Notification(title, { body, tag: 'trinity-call' }); } catch { /* not offered */ }
}

export function setRing(r) {
  call.ring = r;
  ringTone(!!r && !call.open);
  if (r) setTimeout(() => { if (call.ring === r) setRing(null); }, RING_MS);
}

export async function accept() {
  const r = call.ring;
  if (!r) return;
  setRing(null);
  // answering stays one click: the remembered choice applies
  await enter({ id: r.call.id, name: r.from.name, quick: true });
}
export async function decline() {
  const r = call.ring;
  if (!r) return;
  setRing(null);
  await api.workCall({ action: 'decline', call: r.call.id }).catch(() => {});
}

const notice = n => { if (!call.notices.some(x => x.id === n.id)) call.notices = [...call.notices, n].slice(-4); };
export const dropNotice = id => { call.notices = call.notices.filter(n => n.id !== id); };

/**
 * trinity_show puzzle call (core/live.js 'show'): Trinity started a call (trinity_team call start) and shows it. The
 * page offers it with „Beitreten“ (components/PlatformRing.js); joining is the person's click and goes the usual way
 * (enter: the look before, or straight in when the choice is remembered). Nothing starts mic or camera here.
 */
export async function offer(id) {
  if (!/^c-[a-f0-9]{12}$/.test(String(id || ''))) return;
  if (call.open) { if (call.id === id) call.big = true; return; }
  const r = await api.workMyCalls().catch(() => null);
  const c = ((r && r.calls) || []).find(x => x.id === id);
  const name = c ? (c.project || (c.people || []).filter(p => p.id !== (r && r.me)).concat(c.ringing || []).map(p => p.name).join(', ')) : '';
  call.offer = { id, name, task: (c && c.task) || '' };
}
export function takeOffer() {
  const o = call.offer;
  if (!o) return;
  call.offer = null;
  return enter({ id: o.id, name: o.name, task: o.task });
}

/** Listen for ringing and invitations, remind of meetings, and offer to go back into a call after a reload. */
export function watch(t) {
  if (watching) return watching;
  const offLive = onPlatformLive(n => {
    if (n.live === 'ring' && n.call && !call.open) {
      setRing({ call: n.call, from: n.from, at: Date.now() });
      systemNote(t('pw.ring.title', { name: n.from.name }), n.call.task || '');
    }
    // the call Trinity offered ended before I joined
    if (n.live === 'call' && n.ended && call.offer && n.call && n.call.id === call.offer.id) call.offer = null;
    // it stopped ringing for me (answered elsewhere, declined, ended)
    if (n.live === 'call' && call.ring && n.call && n.call.id === call.ring.call.id && (n.ended || !(n.call.ringing || []).some(x => x.id === myId))) setRing(null);
    if (n.live === 'meeting' && n.kind !== 'response') {
      notice({ id: n.meeting + ':' + n.kind + ':' + n.start, kind: n.kind, meeting: n.meeting, title: n.title, start: n.start, from: n.from ? n.from.name : '' });
      if (n.kind === 'invite') systemNote(t('pw.inv.title', { name: n.from ? n.from.name : '' }), n.title);
    }
  });
  // reminders: five minutes before a meeting I did not decline
  const reminded = new Set();
  const remind = async () => {
    const now = Date.now();
    const r = await api.workMeetings(new Date(now).toISOString(), new Date(now + 3600000).toISOString()).catch(() => null);
    for (const m of (r && r.meetings) || []) {
      const s = Date.parse(m.start), key = m.id + ':' + m.start;
      if (m.mine === 'declined' || reminded.has(key) || s - now > 5 * 60000 || Date.parse(m.end) < now) continue;
      reminded.add(key);
      notice({ id: key, kind: 'soon', meeting: m.id, title: m.title, start: m.start, from: '' });
      systemNote(t('pw.soon.title'), m.title);
    }
  };
  remind();
  const timer = setInterval(remind, 60000);
  // after a reload: a call I am still in (the server keeps me 90 s), or one ringing for me
  api.workMyCalls().then(r => {
    myId = (r && r.me) || '';
    for (const c of (r && r.calls) || []) {
      if (c.people.some(p => p.id === r.me) && !call.open) call.back = { id: c.id, name: c.people.map(p => p.name).join(', ') };
      else if ((c.ringing || []).some(p => p.id === r.me) && !call.open) setRing({ call: c, from: c.by, at: Date.now() });
    }
  }).catch(() => {});
  watching = () => { offLive(); clearInterval(timer); watching = null; };
  return watching;
}
