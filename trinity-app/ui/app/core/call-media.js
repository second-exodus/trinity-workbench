import { markRaw } from 'vue';

/**
 * Larger calls through a media server (design entwicklung/design/trinity-internal-rest-v1.html "I"). core/call.js uses
 * one of these instead of the browser-to-browser mesh when the platform says so (call.media, CallJoined.media); the
 * call's surface stays the same (tiles, bar, transcript consent).
 *
 *   livekit(call, media, { gone })   LiveKit: the livekit-client SDK (vendor/livekit, Apache-2.0, loaded only here);
 *                                     the platform hands out the room and a token. Every person's picture and sound
 *                                     land in call.streams[person id] like in the mesh; a shared screen replaces the
 *                                     camera picture there (as in the mesh).
 *   jitsi(call, media, host, name)   the company's own Jitsi server: its external_api.js from that server, the
 *                                     meeting embedded in host (Jitsi shows picture and sound itself).
 *
 * Both answer { mic(on), cam(on), screen(track | null), close() }.
 */

let sdk = null;
const load = async () => (sdk = sdk || await import('../vendor/livekit/livekit-client.esm.js'));

export async function livekit(call, media, { gone = () => {} } = {}) {
  const L = await load();
  // our own video elements show the tracks (not track.attach), so no adaptive pausing of pictures
  const room = new L.Room({ adaptiveStream: false, dynacast: true });
  const parts = new Map();   // person id → { audio, cam, screen, screenAudio } (MediaStreamTracks)
  // v2: the camera stays in call.streams, the screen (with its sound) goes to call.screens
  const show = id => {
    const p = parts.get(id) || {};
    const tracks = [p.audio, p.cam].filter(Boolean);
    const s = { ...call.streams };
    if (tracks.length) s[id] = markRaw(new MediaStream(tracks)); else delete s[id];
    call.streams = s;
    const sc = { ...call.screens };
    const st = [p.screen, p.screenAudio].filter(Boolean);
    if (p.screen) sc[id] = markRaw(new MediaStream(st)); else delete sc[id];
    call.screens = sc;
  };
  const slot = (track, pub) => {
    const src = pub && pub.source;
    if (src === L.Track.Source.ScreenShareAudio) return 'screenAudio';
    if (src === L.Track.Source.ScreenShare) return 'screen';
    return track.kind === 'audio' ? 'audio' : 'cam';
  };
  const QUAL = { excellent: 4, good: 3, poor: 2, lost: 1 };
  room.on(L.RoomEvent.ConnectionQualityChanged, (q, who) => {
    const n = { ...call.net, [who.identity]: QUAL[q] || 3 };
    call.net = n;
  });
  room.on(L.RoomEvent.TrackSubscribed, (track, pub, who) => {
    const p = parts.get(who.identity) || {};
    p[slot(track, pub)] = track.mediaStreamTrack;
    parts.set(who.identity, p);
    show(who.identity);
  });
  room.on(L.RoomEvent.TrackUnsubscribed, (track, pub, who) => {
    const p = parts.get(who.identity);
    if (!p) return;
    delete p[slot(track, pub)];
    show(who.identity);
  });
  room.on(L.RoomEvent.ParticipantDisconnected, who => { parts.delete(who.identity); show(who.identity); });
  room.on(L.RoomEvent.Disconnected, () => gone());
  await room.connect(media.url, media.token);
  const lp = room.localParticipant;
  const pubs = new Map();   // kind → the published LocalTrack of my mic or camera
  for (const tr of call.local ? call.local.getTracks() : []) {
    const pub = await lp.publishTrack(tr, { source: tr.kind === 'audio' ? L.Track.Source.Microphone : L.Track.Source.Camera });
    if (pub && pub.track) pubs.set(tr.kind, pub.track);
  }
  let shared = [];
  // the screen: its picture and, when chosen, its sound (a MediaStream; null stops)
  async function screen(stream) {
    for (const t of shared) { try { await lp.unpublishTrack(t, false); } catch { /* gone */ } }
    shared = [];
    if (!stream) return;
    const v = stream.getVideoTracks ? stream.getVideoTracks()[0] : stream;
    const a = stream.getAudioTracks ? stream.getAudioTracks()[0] : null;
    if (v) { await lp.publishTrack(v, { source: L.Track.Source.ScreenShare }); shared.push(v); }
    if (a) { await lp.publishTrack(a, { source: L.Track.Source.ScreenShareAudio }); shared.push(a); }
  }
  if (call.screen) await screen(call.screen);
  room.on(L.RoomEvent.ConnectionQualityChanged, (q, who) => { if (who.identity === lp.identity) call.net = { ...call.net, [call.me]: QUAL[q] || 3 }; });
  return {
    // v2: another device: the published track takes the new one
    async swap(track) { const t = pubs.get(track.kind); if (t && t.replaceTrack) await t.replaceTrack(track); },
    // the published tracks are the page's own: switching them off sends silence or black, as in the mesh
    mic(on) { if (call.local) for (const tr of call.local.getAudioTracks()) tr.enabled = on; },
    cam(on) { if (call.local) for (const tr of call.local.getVideoTracks()) tr.enabled = on; },
    screen,
    close() { try { room.disconnect(); } catch { /* gone */ } parts.clear(); },
  };
}

function script(src) {
  return new Promise((ok, fail) => {
    if (window.JitsiMeetExternalAPI) return ok();
    const s = document.createElement('script');
    s.src = src; s.async = true;
    s.onload = () => ok(); s.onerror = () => fail(new Error('jitsi'));
    document.head.appendChild(s);
  });
}

export async function jitsi(call, media, host, name) {
  // external_api.js comes from the company's own Jitsi server, not from a CDN
  await script(media.url + '/external_api.js');
  const u = new URL(media.url);
  const api = new window.JitsiMeetExternalAPI(u.host + u.pathname.replace(/\/+$/, ''), {
    roomName: media.room, parentNode: host, width: '100%', height: '100%', ...(media.token ? { jwt: media.token } : {}),
    userInfo: { displayName: name || '' },
    configOverwrite: { prejoinPageEnabled: false, prejoinConfig: { enabled: false }, startWithAudioMuted: !call.mic, startWithVideoMuted: !call.cam },
  });
  let mic = call.mic, cam = call.cam;
  return {
    mic(on) { if (on !== mic) { api.executeCommand('toggleAudio'); mic = on; } },
    cam(on) { if (on !== cam) { api.executeCommand('toggleVideo'); cam = on; } },
    screen() { api.executeCommand('toggleShareScreen'); },
    close() { try { api.dispose(); } catch { /* gone */ } },
  };
}
