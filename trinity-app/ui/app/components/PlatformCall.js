import { computed, onBeforeUnmount, onMounted, reactive, ref, watch, h } from 'vue';
import { t } from '../core/i18n.js';
import { api } from '../core/api.js';
import { platform, photoUrl, inBrowser } from '../core/platform.js';
import { call, leave, dismiss, toggleMic, toggleCam, toggleScreen, toggleHand, react, agree, ringMore, pin, lead, isLead, devices, useDevice, setNoise, setBlur, savePrefs, meter, point, sharing, dropNote, joinNow, cancelPre, addNote } from '../core/call.js';
import { useLayer } from '../core/layers.js';
import { useAnchor } from '../core/anchor.js';
import { useDragBox } from '../core/drag-box.js';
import Avatar from './Avatar.js';
import PlatformError from './PlatformError.js';
import PlatformTabs from './PlatformTabs.js';
import PlatformChat from './PlatformChat.js';
import CallExtTab from './CallExtTab.js';
import CallExtStage from './CallExtStage.js';
import { initials as peopleInitials, tone as peopleTone } from '../core/people.js';

/**
 * A running call (A9; designs entwicklung/design/zusammenarbeit-v1.html, kommunikation-v1.html): by default a slim bar
 * at the bottom of every page, so one keeps working (and shows the workbench); "Groß" opens the full window with the
 * people, the task, the people and the transcript. F (design trinity-internal-rest-v1.html): when someone shares the
 * screen it is the big area for everyone, the faces a strip below, who speaks has a green edge; a click on a face
 * pulls it to the front, "Bildschirm" goes back. Sound plays in both: every other person's
 * stream has its own audio element; the videos are muted.
 *
 * Calls v2 (design entwicklung/design/calls-v2.html, contract 1.31): the look before joining (devices, level, join
 * muted, remember), a menu at mic, camera and screen (devices, speaker, noise filter, push-to-talk; what to share, with
 * sound, sharp or smooth, camera stays), hand and signs, captions from the transcript, the connection at the head and
 * per tile, the sharer's camera small in the shared screen with "Zeigen" and full screen, "Du teilst …", the call's chat
 * (the chat it belongs to), the lead in Personen (mute, camera, hand down, lead, remove, lobby), notes (hand, screen,
 * someone at the door, orders), the face of who speaks while the call is small (also as the browser's picture-in-picture),
 * extensions in their own tab and on the stage (CallExtTab, CallExtStage).
 */

// one video: the stream as srcObject (a template cannot set it); always muted, the sound comes from CallAudio
const CallVideo = {
  props: { stream: { type: Object, default: null }, mirror: { type: Boolean, default: false } },
  setup(props, { expose }) {
    const el = ref(null);
    const set = () => { if (el.value && el.value.srcObject !== props.stream) el.value.srcObject = props.stream || null; };
    onMounted(set);
    watch(() => props.stream, set);
    expose({ el });
    return () => h('video', { ref: el, autoplay: true, playsinline: true, muted: true, class: props.mirror ? 'mirror' : '' });
  },
};
// one voice; the speaker chosen in the device menu (setSinkId, Chrome and Edge)
const CallAudio = {
  props: { stream: { type: Object, default: null } },
  setup(props) {
    const el = ref(null);
    const sink = () => { const a = el.value; if (a && a.setSinkId && (a.sinkId || '') !== (call.prefs.out || '')) a.setSinkId(call.prefs.out || '').catch(() => {}); };
    const set = () => { if (el.value && el.value.srcObject !== props.stream) { el.value.srcObject = props.stream || null; el.value.play().catch(() => {}); } sink(); };
    onMounted(set);
    watch(() => props.stream, set);
    watch(() => call.prefs.out, sink);
    return () => h('audio', { ref: el, autoplay: true });
  },
};

const ICON = {
  mic: '<rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5 11a7 7 0 0 0 14 0M12 18v3"/>',
  micOff: '<rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5 11a7 7 0 0 0 14 0M12 18v3M4 4l16 16"/>',
  cam: '<rect x="3" y="6" width="13" height="12" rx="2"/><path d="M16 10l5-3v10l-5-3"/>',
  camOff: '<rect x="3" y="6" width="13" height="12" rx="2"/><path d="M16 10l5-3v10l-5-3M3 4l18 16"/>',
  screen: '<rect x="3" y="4" width="18" height="12" rx="2"/><path d="M8 20h8M12 16v4"/>',
  hand: '<path d="M8 13V5.5a1.5 1.5 0 0 1 3 0V12M11 11V4.5a1.5 1.5 0 0 1 3 0V12M14 11.5V6a1.5 1.5 0 0 1 3 0v7.5c0 4-2.5 7-6 7s-5-1.6-6.6-4.4L3 13.6a1.5 1.5 0 0 1 2.5-1.6L8 15"/>',
  smile: '<circle cx="12" cy="12" r="9"/><path d="M8.5 14.5a4.5 4.5 0 0 0 7 0M9 9.5h.01M15 9.5h.01"/>',
  cc: '<rect x="3" y="5" width="18" height="14" rx="2"/><path d="M10.5 10.2a2.2 2.2 0 1 0 0 3.6M17 10.2a2.2 2.2 0 1 0 0 3.6"/>',
  ext: '<path d="M9 4h6v3a2 2 0 1 0 4 0V4h1v6h-3a2 2 0 1 0 0 4h3v6h-6v-3a2 2 0 1 0-4 0v3H4v-6h3a2 2 0 1 0 0-4H4V4z"/>',
  more: '<path d="M5 12h.01M12 12h.01M19 12h.01" stroke-width="3" stroke-linecap="round"/>',
  chev: '<path d="M7 14l5-5 5 5"/>',
  pin: '<path d="M4 4l7 17 2.5-7.5L21 11z"/>',
  full: '<path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5"/>',
  speaker: '<path d="M4 9h4l5-4v14l-5-4H4zM16.5 8.5a5 5 0 0 1 0 7M19 6a8.5 8.5 0 0 1 0 12"/>',
  pip: '<rect x="3" y="5" width="18" height="14" rx="2"/><rect x="12" y="11" width="7" height="6" rx="1"/>',
  grip: '<circle cx="9" cy="6" r="1.4"/><circle cx="15" cy="6" r="1.4"/><circle cx="9" cy="12" r="1.4"/><circle cx="15" cy="12" r="1.4"/><circle cx="9" cy="18" r="1.4"/><circle cx="15" cy="18" r="1.4"/>',
};
const Ico = { props: { n: String }, setup: p => () => h('svg', { viewBox: '0 0 24 24', 'aria-hidden': 'true', innerHTML: ICON[p.n] || '' }) };
const Net = {
  props: { n: { type: Number, default: 0 } },
  setup: p => () => h('svg', { viewBox: '0 0 24 24', 'aria-hidden': 'true', class: 'pcv-net-i' },
    [[5, 16], [10, 13], [15, 10], [20, 7]].map(([x, y], i) => h('path', { d: `M${x} 19V${y}`, opacity: i < p.n ? 1 : 0.3 }))),
};
export const SIGNS = ['👍', '❤️', '😂', '🎉', '👀', '✅'];

export default {
  components: { CallVideo, CallAudio, Avatar, PlatformError, PlatformChat, Ico, Net, CallExtTab, CallExtStage, PlatformTabs },
  setup() {
    const side = ref('task');
    const tick = ref(Date.now());
    const timer = setInterval(() => { tick.value = Date.now(); }, 1000);
    onBeforeUnmount(() => clearInterval(timer));
    const time = computed(() => {
      const s = Math.max(0, Math.round((tick.value - call.started) / 1000));
      return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
    });
    const people = computed(() => (call.info ? call.info.people : []));
    const others = computed(() => people.value.filter(p => p.id !== call.me));
    // the faces fill the stage like Teams: 1 big, 2 side by side, 3–4 as 2×2, 5–6 as 3×2, 7–9 as 3×3, more scroll
    const grid = computed(() => {
      const n = others.value.length + ringing.value.length + 1;
      return n > 9 ? 'c3 more' : n > 6 ? 'c3 r3' : n > 4 ? 'c3 r2' : n > 2 ? 'c2 r2' : n === 2 ? 'c2 r1' : 'c1 r1';
    });
    const mine = computed(() => people.value.find(p => p.id === call.me) || null);
    const ringing = computed(() => (call.info && call.info.ringing) || []);
    // Esc makes the big call small (the call goes on), wherever the focus is (core/layers.js); the focus moves to „Klein“
    const smallBtn = ref(null);
    useLayer(() => call.open && call.big && !pop.value, () => { call.big = false; });
    watch(() => call.open && call.big, on => { if (on) setTimeout(() => { if (smallBtn.value) smallBtn.value.focus(); }, 0); }, { immediate: true });
    const initials = peopleInitials;
    const tone = peopleTone;
    // F: who shares (the server says it to everyone; my own share counts at once)
    const sharer = computed(() => (call.screen ? call.me : (call.info && call.info.screen) || ''));
    const nameOf = id => (people.value.find(p => p.id === id) || {}).name || '';
    const pinned = computed(() => (call.pinned && call.pinned !== sharer.value && people.value.some(p => p.id === call.pinned) ? call.pinned : ''));
    const camOf = id => {
      if (id === call.me) return call.local && call.cam && call.local.getVideoTracks().length ? call.local : null;
      const s = call.streams[id];
      const p = people.value.find(x => x.id === id);
      return s && s.getVideoTracks().length && !(p && p.cam === false) ? s : null;
    };
    // the big area: the screen, or the face pulled forward
    const front = computed(() => {
      if (!sharer.value) return null;
      if (pinned.value) {
        const id = pinned.value, me = id === call.me;
        return { face: true, id, stream: camOf(id), mirror: me, name: me ? t('pw.call.me') : nameOf(id) };
      }
      const me = sharer.value === call.me;
      // v2: the screen is its own stream; an older workbench still sends it instead of the camera
      const scr = me ? call.screen : call.screens[sharer.value] || call.streams[sharer.value] || null;
      const cam = me ? camOf(call.me) : (call.screens[sharer.value] ? camOf(sharer.value) : null);
      return { face: false, id: sharer.value, stream: scr, cam, name: me ? t('pw.call.myscreen') : t('plat.stage.of', { name: nameOf(sharer.value) }) };
    });
    const faceStream = p => camOf(p.id);
    const strip = computed(() => [...others.value, ...(mine.value ? [mine.value] : [])]);
    // I: the media server could not be reached (LiveKit, Jitsi)
    const errText = e => (e === 'media-server' ? t('plat.media.err') : t('pw.err.' + e));
    const tr = computed(() => (call.info ? call.info.transcript : 'off'));
    const asked = computed(() => tr.value === 'asked' && mine.value && !mine.value.agreed);
    const title = computed(() => call.name || call.project || t('pw.call.direct'));

    // v2: hands in the order they went up; signs over a tile; the connection
    const hands = computed(() => people.value.filter(p => p.hand).sort((a, b) => a.hand.localeCompare(b.hand)).map(p => p.id));
    const handOf = id => hands.value.indexOf(id) + 1;
    const signsOf = id => call.reacts.filter(r => r.from === id);
    const netOf = id => call.net[id] || 0;
    const myNet = computed(() => call.net[call.me] || 0);
    const muted = p => (p.id === call.me ? !call.mic : p.mic === false);
    const leadOn = computed(() => isLead());

    // menus at the controls: '' | mic | cam | share | react | more | bmic | bcam | breact | person:<id>
    const pop = ref('');
    const share = reactive({ surface: call.prefs.surface, sound: call.prefs.shareSound, sharp: call.prefs.sharp, cam: call.prefs.shareCam });
    function toggle(p) {
      pop.value = pop.value === p ? '' : p;
      if (['mic', 'cam', 'bmic', 'bcam'].includes(pop.value)) devices();
      meter(['mic', 'bmic'].includes(pop.value));
      if (pop.value === 'share') Object.assign(share, { surface: call.prefs.surface, sound: call.prefs.shareSound, sharp: call.prefs.sharp, cam: call.prefs.shareCam });
    }
    const closePop = e => { if (pop.value && !(e.target.closest && e.target.closest('.pcv-pop, .pcv-popbtn'))) { pop.value = ''; meter(false); } };
    onMounted(() => document.addEventListener('click', closePop));
    onBeforeUnmount(() => document.removeEventListener('click', closePop));
    useLayer(() => !!pop.value, () => { pop.value = ''; meter(false); });
    // the bar's menus hang at their button (design standard E), also when the bar was moved
    const barPop = ref(null);
    const barPopPos = reactive({ left: 0, top: 0, maxHeight: 0 });
    const barPopOpen = () => !call.big && ['bmic', 'bcam', 'breact'].includes(pop.value);
    useAnchor(barPopOpen, { anchor: () => document.querySelector('.pw-bar [data-pop="' + pop.value + '"]'), pop: barPop, side: 'above', width: 300,
      set: p => Object.assign(barPopPos, p), close: () => { pop.value = ''; meter(false); } });
    async function doShare() { pop.value = ''; if (call.screen) await toggleScreen(); await toggleScreen({ ...share }); }
    const shareClick = () => (call.screen ? toggleScreen() : toggleScreen({}));
    const nowSharing = computed(() => (call.screen ? sharing() : null));
    const shareWhat = computed(() => {
      const s = nowSharing.value;
      if (!s) return '';
      return s.surface === 'monitor' ? t('pcv.share.monitor') : s.surface === 'browser' ? t('pcv.share.browser') : s.label ? t('pcv.share.named', { name: s.label }) : t('pcv.share.window');
    });
    const canSink = typeof HTMLMediaElement !== 'undefined' && 'setSinkId' in HTMLMediaElement.prototype;
    const sendSign = s => { react(s); pop.value = ''; };

    // "Zeigen": a click on the shared screen puts a dot there for everyone
    const pointing = ref(false);
    const frontEl = ref(null);
    function onFront(e) {
      if (!pointing.value || !frontEl.value) return;
      const r = frontEl.value.getBoundingClientRect();
      point((e.clientX - r.left) / r.width, (e.clientY - r.top) / r.height);
    }
    function full() { const el = frontEl.value; if (el && el.requestFullscreen) el.requestFullscreen().catch(() => {}); }

    // the call is small: the face of who speaks, small at the bottom right (also as picture-in-picture)
    const lastSpeaker = ref('');
    watch(() => call.speaking, s => { const id = Object.keys(s).find(x => x !== call.me); if (id) lastSpeaker.value = id; });
    const miniOff = ref(false);
    const mini = computed(() => {
      if (call.big || !call.id || call.waiting || miniOff.value || !others.value.length) return null;
      const id = others.value.some(p => p.id === lastSpeaker.value) ? lastSpeaker.value : others.value[0].id;
      const s = sharer.value && sharer.value !== call.me && call.screens[sharer.value] ? call.screens[sharer.value] : camOf(id);
      return { id, name: nameOf(id), stream: s, speaks: !!call.speaking[id], screen: !!(s && s === call.screens[sharer.value]) };
    });
    const miniVid = ref(null);
    // the small picture and the bar can be dragged anywhere; where they were put is kept in this browser
    // (the picture used to stick bottom right, the bar in the middle over the chat's input — 2026-11-26)
    const miniBox = ref(null);
    const miniDrag = useDragBox('trinity-call-mini', { el: miniBox, skip: '.pcv-mini-a' });
    const barEl = ref(null);
    const barDrag = useDragBox('trinity-call-bar', { el: barEl, skip: 'button, a, input, select' });
    const barDown = e => { if (pop.value && !(e.target.closest && e.target.closest('button, a, input, select'))) { pop.value = ''; meter(false); } barDrag.down(e); };
    // a drag ends without the click that would make the call big
    function miniClick() { if (miniDrag.dragged()) return; call.big = true; }
    const canPip = typeof document !== 'undefined' && !!document.pictureInPictureEnabled;
    function pip() { const v = miniVid.value && miniVid.value.el; if (v && v.requestPictureInPicture) v.requestPictureInPicture().catch(() => {}); }

    // bring someone in: everyone on the platform except who is in or ringing already
    const add = reactive({ open: false, q: '', all: [], busy: false, msg: '' });
    async function openAdd() {
      add.open = !add.open; add.q = ''; add.msg = '';
      if (add.open && !add.all.length) { try { add.all = (await api.platformPeople()).people || []; } catch { add.all = []; } }
    }
    const candidates = computed(() => {
      const q = add.q.trim().toLowerCase();
      const taken = new Set([...people.value.map(p => p.id), ...ringing.value.map(p => p.id)]);
      return add.all.filter(p => !taken.has(p.id) && (!q || p.name.toLowerCase().includes(q))).slice(0, 8);
    });
    async function bring(p) {
      add.busy = true; add.msg = '';
      const r = await ringMore([p.id]).catch(() => ({ ok: false }));
      add.busy = false;
      add.msg = r.ok ? t('pw.call.ringing', { name: p.name }) : t('pw.err.' + (r.error || 'server'));
    }
    // the lead
    const leadMsg = ref('');
    async function doLead(what, person = '', on) {
      pop.value = '';
      const r = await lead(what, person, on);
      leadMsg.value = r.ok ? '' : t('pw.err.' + (r.error || 'server'));
    }
    const subOf = p => [p.lead ? t('pcv.lead') : '', p.hand ? t('pcv.hand.n', { n: handOf(p.id) }) : '', p.id === sharer.value ? t('plat.stage.shares') : '', p.id === call.me ? t('pw.call.me') : ''].filter(Boolean).join(' · ');
    const chatPeople = computed(() => others.value.map(p => ({ id: p.id, name: p.name })));
    const stageExt = computed(() => (call.info && call.info.stage) || null);
    const noteText = n => t('pcv.note.' + n.kind, { name: n.name, text: n.kind === 'ext' ? t('kn.hook.' + String(n.text).replace(':', '')) : n.text });
    // a task an extension proposed: made in this project's first step, one commit (as „+ Neue Aufgabe“)
    async function makeTask(n) {
      dropNote(n.k);
      try { const r = await api.taskNew(n.text); if (r && r.ok === false) addNote('failed', '', r.error || ''); else addNote('made', (r.task && r.task.id) || '', n.text); }
      catch (e) { addNote('failed', '', e.message); }
    }
    // the transcript is switched off in the company (Datenschutz): known from the settings or from the server's no
    const trOff = computed(() => (platform.privacy && platform.privacy.transcript === false) || call.trError === 'privacy-off');
    // extensions are files of a project on a computer: in the browser there are none (it asked /api/call-ext → 404)
    const sideTabs = inBrowser() ? ['task', 'chat', 'people', 'tr'] : ['task', 'chat', 'people', 'tr', 'ext'];
    const browser = inBrowser();

    return { photoUrl, platform, grid, t, call, smallBtn, side, sideTabs, time, people, others, mine, ringing, initials, tone, sharer, front, pinned, strip, faceStream, camOf, pin, errText, tr, asked, title, add, openAdd, candidates, bring,
      leave, dismiss, toggleMic, toggleCam, toggleScreen, toggleHand, agree, hands, handOf, signsOf, netOf, myNet, muted, leadOn, pop, toggle, share, doShare, shareClick, nowSharing, shareWhat, canSink,
      useDevice, setNoise, setBlur, savePrefs, sendSign, SIGNS, pointing, frontEl, onFront, full, mini, miniOff, miniVid, canPip, pip, doLead, leadMsg, subOf, chatPeople, stageExt, noteText, dropNote, joinNow, cancelPre, nameOf, makeTask, trOff, browser,
      miniBox, miniStyle: miniDrag.style, miniDown: miniDrag.down, miniMove: miniDrag.move, miniUp: miniDrag.up, miniClick,
      barEl, barStyle: barDrag.style, barPlaced: computed(() => !!barDrag.pos.value), barDown, barMove: barDrag.move, barUp: barDrag.up, barPop, barPopPos };
  },
  template: `
  <!-- v2: the look before joining -->
  <div v-if="call.pre && !call.open" class="pw-call pcv-pre" role="dialog" aria-modal="true" :aria-label="t('pcv.pre.title', { name: call.pre.name || t('pw.call.direct') })">
    <div class="pw-stage">
      <div class="pw-st-h"><span><b>{{ t('pw.call.title', { name: call.pre.name || call.pre.project || t('pw.call.direct') }) }}</b><template v-if="call.pre.task"> · {{ t('pw.call.at', { task: call.pre.task }) }}</template></span></div>
      <div class="pcv-pre-b">
        <div class="pw-tile me pcv-pre-cam" :class="'pfx-k' + tone(call.me || 'me')">
          <CallVideo v-if="call.local && call.cam && call.local.getVideoTracks().length" :stream="call.local" mirror />
          <span v-else class="pw-tile-av">{{ initials(t('pw.call.me')) }}</span>
          <span class="nm">{{ t('pcv.pre.seen') }}</span>
          <span class="pcv-pre-tg">
            <button type="button" :class="{ on: call.mic }" :aria-pressed="String(call.mic)" :title="t('pw.call.mic')" :aria-label="t('pw.call.mic')" @click="toggleMic"><Ico :n="call.mic ? 'mic' : 'micOff'" /></button>
            <button type="button" :class="{ on: call.cam }" :aria-pressed="String(call.cam)" :title="t('pw.call.cam')" :aria-label="t('pw.call.cam')" :disabled="!call.local || !call.local.getVideoTracks().length" @click="toggleCam"><Ico :n="call.cam ? 'cam' : 'camOff'" /></button>
          </span>
        </div>
        <div class="pcv-pre-f">
          <PlatformError v-if="call.error" :what="errText(call.error)" todo="-" />
          <label class="pcv-fl"><span>{{ t('pcv.dev.mic') }}</span>
            <select class="inp" :value="call.prefs.mic" @change="useDevice('mic', $event.target.value)"><option value="">{{ t('pcv.dev.default') }}</option><option v-for="d in call.devices.mic" :key="d.id" :value="d.id">{{ d.name || t('pcv.dev.unnamed') }}</option></select>
            <span class="pcv-meter" role="meter" :aria-valuenow="Math.round(call.level * 100)" aria-valuemin="0" aria-valuemax="100" :aria-label="t('pcv.dev.level')"><i v-for="i in 16" :key="i" :class="{ on: call.mic && call.level * 16 >= i }"></i></span></label>
          <label v-if="canSink && call.devices.out.length" class="pcv-fl"><span>{{ t('pcv.dev.out') }}</span>
            <select class="inp" :value="call.prefs.out" @change="useDevice('out', $event.target.value)"><option value="">{{ t('pcv.dev.default') }}</option><option v-for="d in call.devices.out" :key="d.id" :value="d.id">{{ d.name || t('pcv.dev.unnamed') }}</option></select></label>
          <label class="pcv-fl"><span>{{ t('pcv.dev.cam') }}</span>
            <select class="inp" :value="call.prefs.cam" @change="useDevice('cam', $event.target.value)"><option value="">{{ t('pcv.dev.default') }}</option><option v-for="d in call.devices.cam" :key="d.id" :value="d.id">{{ d.name || t('pcv.dev.unnamed') }}</option></select></label>
          <div class="pcv-fl"><span>{{ t('pcv.dev.bg') }}</span>
            <span class="pcv-seg" role="radiogroup" :aria-label="t('pcv.dev.bg')"><button type="button" role="radio" :aria-checked="String(!call.prefs.blur)" :class="{ on: !call.prefs.blur }" @click="setBlur(false)">{{ t('pcv.dev.bgOff') }}</button><button type="button" role="radio" :aria-checked="String(call.prefs.blur)" :class="{ on: call.prefs.blur }" @click="setBlur(true)">{{ t('pcv.dev.bgBlur') }}</button></span>
            <small v-if="call.blurError" class="hint">{{ t('pcv.dev.bgErr') }}</small></div>
          <label class="pcv-chk"><input type="checkbox" :checked="call.prefs.noise" @change="setNoise($event.target.checked)"> {{ t('pcv.dev.noise') }}</label>
          <label class="pcv-chk"><input type="checkbox" :checked="call.prefs.muted" @change="savePrefs({ muted: $event.target.checked }); if ($event.target.checked === call.mic) toggleMic()"> {{ t('pcv.pre.muted') }}</label>
          <label class="pcv-chk"><input type="checkbox" :checked="call.prefs.remember" @change="savePrefs({ remember: $event.target.checked })"> {{ t('pcv.pre.remember') }}</label>
          <small class="hint">{{ t('pcv.pre.rememberHint') }}</small>
          <div class="pcv-row"><button type="button" class="btn primary" v-focus @click="joinNow">{{ t('pcv.pre.join') }}</button><button type="button" class="btn" @click="cancelPre">{{ t('pcv.cancel') }}</button></div>
        </div>
      </div>
    </div>
  </div>

  <template v-if="call.open">
    <!-- the sound of every other person and of a shared screen, in the bar and in the window -->
    <CallAudio v-for="(s, id) in call.streams" :key="'a' + id" :stream="s" />
    <CallAudio v-for="(s, id) in call.screens" :key="'sa' + id" :stream="s" />

    <!-- v2: small notes (hand, screen, someone at the door, orders) -->
    <div v-if="call.notes.length" class="pcv-notes" :class="{ big: call.big }" role="status">
      <div v-for="n in call.notes" :key="n.k" class="pcv-note">
        <Ico :n="n.kind === 'hand' ? 'hand' : n.kind === 'screen' ? 'screen' : n.kind === 'muted' ? 'micOff' : n.kind === 'camera' ? 'camOff' : n.kind === 'ext' || n.kind === 'task' || n.kind === 'made' || n.kind === 'failed' ? 'ext' : 'more'" />
        <span>{{ noteText(n) }}</span>
        <template v-if="n.kind === 'task'"><button type="button" class="btn primary sm" @click="makeTask(n)">{{ t('pcv.task.make') }}</button><button type="button" class="btn sm" @click="dropNote(n.k)">{{ t('pcv.lobby.deny') }}</button></template>
        <template v-else-if="n.kind === 'knock' && leadOn"><button type="button" class="btn primary sm" @click="doLead('admit', (call.info.waiting || []).find(w => w.name === n.name)?.id); dropNote(n.k)">{{ t('pcv.lobby.admit') }}</button></template>
        <button v-else-if="n.kind === 'camera' && call.cam" type="button" class="btn sm" @click="toggleCam(); dropNote(n.k)">{{ t('pcv.note.camOff') }}</button>
        <button v-else-if="n.kind === 'noturn'" type="button" class="btn sm" @click="dropNote(n.k)">{{ t('ui.overlay.close') }}</button>
        <button v-else-if="!call.big && !['muted', 'made', 'failed'].includes(n.kind)" type="button" class="btn sm" @click="call.big = true; dropNote(n.k)">{{ t('pw.call.big') }}</button>
      </div>
    </div>

    <!-- v2: while small, the face of who speaks -->
    <div v-if="mini" ref="miniBox" class="pcv-mini" :class="['pfx-k' + tone(mini.id), { speak: mini.speaks }]" :style="miniStyle" @pointerdown="miniDown" @pointermove="miniMove" @pointerup="miniUp" @pointercancel="miniUp">
      <button type="button" class="pcv-mini-b" :aria-label="t('pcv.mini.big', { name: mini.name })" @click="miniClick">
        <CallVideo v-if="mini.stream" ref="miniVid" :stream="mini.stream" />
        <span v-else class="pw-tile-av"><img v-if="photoUrl(mini.id)" :src="photoUrl(mini.id)" alt=""><template v-else>{{ initials(mini.name) }}</template></span>
      </button>
      <span class="nm">{{ mini.screen ? t('plat.stage.of', { name: mini.name }) : mini.name }}</span>
      <span v-if="mini.speaks" class="pcv-mini-t">{{ t('pcv.mini.speaks') }}</span>
      <span class="pcv-mini-a">
        <button v-if="canPip && mini.stream" type="button" class="pcv-ib" :title="t('pcv.mini.pip')" :aria-label="t('pcv.mini.pip')" @click="pip"><Ico n="pip" /></button>
        <button type="button" class="pcv-ib" :title="t('pw.close')" :aria-label="t('pcv.mini.hide')" @click="miniOff = true">×</button>
      </span>
    </div>

    <div v-if="!call.big" ref="barEl" class="pw-bar" :class="{ placed: barPlaced }" :style="barStyle" role="region" :aria-label="t('pw.call.title', { name: title })" @pointerdown="barDown" @pointermove="barMove" @pointerup="barUp" @pointercancel="barUp">
      <span class="pw-bar-grip" :title="t('pw.call.move')" aria-hidden="true"><Ico n="grip" /></span>
      <span class="pw-bar-live" :class="{ bad: call.error }"></span>
      <b>{{ t('pw.call.title', { name: title }) }}</b><span v-if="!call.waiting" class="pw-bar-t">{{ time }}</span>
      <span v-if="call.error" class="pw-bar-err" role="alert">{{ errText(call.error) }}</span>
      <span v-if="call.waiting" class="pcv-wait" role="status">{{ t('pcv.lobby.waiting') }}</span>
      <span class="pw-faces"><Avatar v-for="p in people" :key="p.id" :name="p.name" :id="p.id" :size="20" /><i v-for="p in ringing" :key="'r' + p.id" class="ring" :title="t('pw.call.ringing', { name: p.name })">{{ initials(p.name) }}</i></span>
      <template v-if="call.id && !call.waiting">
        <span class="pcv-bsplit"><button type="button" class="pw-bar-c" :class="{ on: call.mic }" :aria-pressed="String(call.mic)" :title="t('pcv.key.mic')" :aria-label="t('pw.call.mic')" @click="toggleMic"><Ico :n="call.mic ? 'mic' : 'micOff'" /></button><button type="button" class="pcv-bchev pcv-popbtn" data-pop="bmic" :aria-expanded="String(pop === 'bmic')" :aria-label="t('pcv.dev.micMenu')" @click.stop="toggle('bmic')"><Ico n="chev" /></button></span>
        <span class="pcv-bsplit"><button type="button" class="pw-bar-c" :class="{ on: call.cam }" :aria-pressed="String(call.cam)" :title="t('pcv.key.cam')" :aria-label="t('pw.call.cam')" :disabled="!call.local || !call.local.getVideoTracks().length" @click="toggleCam"><Ico :n="call.cam ? 'cam' : 'camOff'" /></button><button type="button" class="pcv-bchev pcv-popbtn" data-pop="bcam" :aria-expanded="String(pop === 'bcam')" :aria-label="t('pcv.dev.camMenu')" @click.stop="toggle('bcam')"><Ico n="chev" /></button></span>
        <button type="button" class="pw-bar-c" :class="{ on: !!call.screen }" :aria-pressed="String(!!call.screen)" :title="t('pw.call.screen')" :aria-label="t('pw.call.screen')" @click="shareClick"><Ico n="screen" /></button>
        <button type="button" class="pw-bar-c" :class="{ on: call.hand }" :aria-pressed="String(call.hand)" :title="t('pcv.key.hand')" :aria-label="t('pcv.hand')" @click="toggleHand"><Ico n="hand" /></button>
        <button type="button" class="pw-bar-c pcv-popbtn" data-pop="breact" :aria-expanded="String(pop === 'breact')" :title="t('pcv.react')" :aria-label="t('pcv.react')" @click.stop="toggle('breact')"><Ico n="smile" /></button>
        <button type="button" class="btn sm" @click="call.big = true">{{ t('pw.call.big') }}</button>
        <button type="button" class="btn sm" @click="leave">{{ t('pw.call.leave') }}</button>
      </template>
      <button v-else-if="call.waiting" type="button" class="btn sm" @click="dismiss">{{ t('pcv.cancel') }}</button>
      <button v-else type="button" class="btn sm" @click="dismiss">{{ t('pw.close') }}</button>
    </div>
    <!-- the bar's menus sit above it (the bar scrolls sideways) -->
    <div v-if="!call.big && ['bmic', 'bcam', 'breact'].includes(pop)" ref="barPop" class="pcv-pop pcv-pop-bar" :style="{ left: barPopPos.left + 'px', top: barPopPos.top + 'px', maxHeight: barPopPos.maxHeight ? barPopPos.maxHeight + 'px' : null }" role="dialog" :aria-label="t('pcv.dev.title')">
      <template v-if="pop === 'breact'"><div class="pcv-signs"><button v-for="s in SIGNS" :key="s" type="button" @click="sendSign(s)">{{ s }}</button></div></template>
      <template v-else-if="pop === 'bmic'">
        <b>{{ t('pcv.dev.mic') }}</b>
        <button v-for="d in [{ id: '', name: t('pcv.dev.default') }, ...call.devices.mic]" :key="'m' + d.id" type="button" class="pcv-opt" :class="{ on: call.prefs.mic === d.id }" @click="useDevice('mic', d.id)">{{ d.name || t('pcv.dev.unnamed') }}</button>
        <span class="pcv-meter"><i v-for="i in 16" :key="i" :class="{ on: call.mic && call.level * 16 >= i }"></i></span>
        <template v-if="canSink && call.devices.out.length"><b>{{ t('pcv.dev.out') }}</b>
          <button v-for="d in [{ id: '', name: t('pcv.dev.default') }, ...call.devices.out]" :key="'o' + d.id" type="button" class="pcv-opt" :class="{ on: call.prefs.out === d.id }" @click="useDevice('out', d.id)">{{ d.name || t('pcv.dev.unnamed') }}</button></template>
        <b>{{ t('pcv.dev.sound') }}</b>
        <label class="pcv-chk"><input type="checkbox" :checked="call.prefs.noise" @change="setNoise($event.target.checked)"> {{ t('pcv.dev.noise') }}</label>
        <label class="pcv-chk"><input type="checkbox" :checked="call.prefs.ptt" @change="savePrefs({ ptt: $event.target.checked })"> {{ t('pcv.dev.ptt') }}</label>
      </template>
      <template v-else>
        <b>{{ t('pcv.dev.cam') }}</b>
        <button v-for="d in [{ id: '', name: t('pcv.dev.default') }, ...call.devices.cam]" :key="'c' + d.id" type="button" class="pcv-opt" :class="{ on: call.prefs.cam === d.id }" @click="useDevice('cam', d.id)">{{ d.name || t('pcv.dev.unnamed') }}</button>
      </template>
    </div>

    <div v-if="call.big" class="pw-call" role="dialog" aria-modal="true" :aria-label="t('pw.call.title', { name: title })">
      <div class="pw-stage">
        <div class="pw-st-h">
          <span><b>{{ t('pw.call.title', { name: title }) }}</b><template v-if="call.task"> · {{ t('pw.call.at', { task: call.task }) }}</template> · <span class="mono">{{ time }}</span></span>
          <span class="pw-st-r">
            <span v-if="myNet" class="pcv-netpill" :class="{ weak: myNet < 3 }" role="status"><Net :n="myNet" />{{ t('pcv.net.' + (myNet >= 3 ? 'good' : myNet === 2 ? 'weak' : 'bad')) }}</span>
            <span class="pw-rec" :class="{ on: tr === 'on' }"><i></i>{{ t('pw.tr.' + tr) }}<template v-if="tr === 'on' && call.hearing"> · {{ t('pw.tr.hearing') }}</template></span>
            <button ref="smallBtn" type="button" class="btn sm" @click="call.big = false">{{ t('pw.call.small') }}</button></span>
        </div>
        <PlatformError v-if="call.error" class="pw-call-err" :what="errText(call.error)" :todo="call.error === 'media' ? '-' : t('dsp.call.todo')" />
        <div v-if="call.media === 'jitsi'" class="pw-jitsi-slot"><small class="hint">{{ t('plat.media.jitsi.here') }}</small></div>
        <div v-else-if="stageExt" class="pw-stage-big">
          <CallExtStage :name="stageExt.ext" :by="nameOf(stageExt.by)" />
          <div class="pw-strip" role="list" :aria-label="t('plat.stage.faces')">
            <span v-for="p in strip" :key="p.id" role="listitem" class="pw-tile pw-face" :class="['pfx-k' + tone(p.id), { speak: call.speaking[p.id], me: p.id === call.me }]">
              <CallVideo v-if="faceStream(p)" :stream="faceStream(p)" :mirror="p.id === call.me" />
              <span v-else class="pw-tile-av"><img v-if="photoUrl(p.id)" :src="photoUrl(p.id)" alt=""><template v-else>{{ initials(p.name) }}</template></span>
              <span class="nm"><Ico v-if="muted(p)" n="micOff" class="pcv-mic" />{{ p.id === call.me ? t('pw.call.me') : p.name }}</span>
            </span>
          </div>
        </div>
        <div v-else-if="front" class="pw-stage-big">
          <div ref="frontEl" class="pw-tile big pw-front" :class="['pfx-k' + tone(front.id), { speak: front.face && call.speaking[front.id], pointing }]" @click="onFront">
            <CallVideo v-if="front.stream" :stream="front.stream" :mirror="front.mirror" />
            <span v-else class="pw-tile-av"><img v-if="photoUrl(front.id)" :src="photoUrl(front.id)" alt=""><template v-else>{{ initials(front.name) }}</template></span>
            <span v-if="!front.stream && !front.face" class="pw-tile-wait">{{ t('pw.call.connecting') }}</span>
            <span v-if="call.pointer && !front.face" class="pcv-pointer" :class="'pfx-k' + tone(call.pointer.from)" :style="{ left: call.pointer.x * 100 + '%', top: call.pointer.y * 100 + '%' }"><i></i>{{ call.pointer.from === call.me ? t('pw.call.me') : nameOf(call.pointer.from) }}</span>
            <div v-if="!front.face && front.cam" class="pcv-pip" :class="'pfx-k' + tone(front.id)"><CallVideo :stream="front.cam" :mirror="front.id === call.me" /><span>{{ front.id === call.me ? t('pw.call.me') : nameOf(front.id) }}</span></div>
            <span class="nm">{{ front.name }}</span>
            <span v-if="!front.face" class="pcv-shtools">
              <button type="button" class="btn sm" :class="{ on: pointing }" :aria-pressed="String(pointing)" :title="t('pcv.point.hint')" @click.stop="pointing = !pointing"><Ico n="pin" />{{ t('pcv.point') }}</button>
              <button type="button" class="btn sm" @click.stop="full"><Ico n="full" />{{ t('pcv.full') }}</button>
              <span v-if="front.stream && front.stream.getAudioTracks().length && front.id !== call.me" class="pcv-snd"><Ico n="speaker" />{{ t('pcv.share.withSound') }}</span>
            </span>
            <button v-if="front.face" type="button" class="btn sm pw-back" @click.stop="pin('')">{{ t('plat.stage.screen') }}</button>
          </div>
          <div class="pw-strip" role="list" :aria-label="t('plat.stage.faces')">
            <button v-for="p in strip" :key="p.id" type="button" role="listitem" class="pw-tile pw-face" :class="['pfx-k' + tone(p.id), { speak: call.speaking[p.id], on: pinned === p.id, me: p.id === call.me }]"
              :aria-pressed="String(pinned === p.id)" :title="p.id === sharer ? t('plat.stage.screen') : t('plat.stage.front', { name: p.id === call.me ? t('pw.call.me') : p.name })" @click="pin(p.id === sharer ? '' : p.id)">
              <CallVideo v-if="faceStream(p)" :stream="faceStream(p)" :mirror="p.id === call.me" />
              <span v-else class="pw-tile-av"><img v-if="photoUrl(p.id)" :src="photoUrl(p.id)" alt=""><template v-else>{{ initials(p.name) }}</template></span>
              <span v-if="handOf(p.id)" class="pcv-handb"><Ico n="hand" />{{ handOf(p.id) }}</span>
              <span class="nm"><Ico v-if="muted(p)" n="micOff" class="pcv-mic" />{{ p.id === call.me ? t('pw.call.me') : p.name }}<template v-if="p.id === sharer"> · {{ t('plat.stage.shares') }}</template></span>
            </button>
            <span v-for="p in ringing" :key="'r' + p.id" class="pw-tile pw-face ringing" :class="'pfx-k' + tone(p.id)"><span class="pw-tile-av"><img v-if="photoUrl(p.id)" :src="photoUrl(p.id)" alt=""><template v-else>{{ initials(p.name) }}</template></span><span class="nm">{{ t('pw.call.ringing.short') }}</span></span>
          </div>
        </div>
        <div v-else class="pw-tiles pw-grid" :class="grid">
          <div v-for="p in [...others, ...(mine ? [mine] : [])]" :key="p.id" class="pw-tile" :class="['pfx-k' + tone(p.id), { speak: call.speaking[p.id], me: p.id === call.me }]">
            <CallVideo v-if="camOf(p.id)" :stream="camOf(p.id)" :mirror="p.id === call.me" />
            <span v-else class="pw-tile-av"><img v-if="photoUrl(p.id)" :src="photoUrl(p.id)" alt=""><template v-else>{{ initials(p.name) }}</template></span>
            <span v-if="p.id !== call.me && !call.streams[p.id]" class="pw-tile-wait">{{ t('pw.call.connecting') }}</span>
            <span v-if="handOf(p.id)" class="pcv-handb" :title="t('pcv.hand.n', { n: handOf(p.id) })"><Ico n="hand" />{{ handOf(p.id) }}</span>
            <span v-if="p.id !== call.me && netOf(p.id)" class="pcv-netb" :class="{ weak: netOf(p.id) < 3 }" :title="t('pcv.net.' + (netOf(p.id) >= 3 ? 'good' : netOf(p.id) === 2 ? 'weak' : 'bad'))"><Net :n="netOf(p.id)" /></span>
            <span v-for="r in signsOf(p.id)" :key="r.k" class="pcv-float" aria-hidden="true">{{ r.sign }}</span>
            <span class="nm"><Ico v-if="muted(p)" n="micOff" class="pcv-mic" />{{ p.id === call.me ? t('pw.call.me') : p.name }}<template v-if="p.lead"> · {{ t('pcv.lead') }}</template></span>
          </div>
          <div v-for="p in ringing" :key="'r' + p.id" class="pw-tile ringing" :class="'pfx-k' + tone(p.id)">
            <span class="pw-tile-av"><img v-if="photoUrl(p.id)" :src="photoUrl(p.id)" alt=""><template v-else>{{ initials(p.name) }}</template></span><span class="pw-tile-wait">{{ t('pw.call.ringing', { name: p.name }) }}</span><span class="nm">{{ p.name }}</span>
          </div>
        </div>
        <!-- captions from the transcript -->
        <div v-if="call.cc && tr === 'on' && call.lines.length" class="pcv-cc" aria-live="polite">
          <p v-for="l in call.lines" :key="l.k"><b v-if="l.name">{{ l.name }}</b><b v-else>{{ t('pw.call.me') }}</b>{{ l.text }}</p>
        </div>
        <div v-if="nowSharing" class="pcv-sharing" role="status"><i></i>{{ t('pcv.share.now', { what: shareWhat }) }}<template v-if="nowSharing.sound"> · {{ t('pcv.share.withSound') }}</template>
          <button type="button" class="btn sm pcv-popbtn" @click.stop="toggle('share')">{{ t('pcv.share.other') }}</button><button type="button" class="btn sm" @click="toggleScreen()">{{ t('pcv.share.stop') }}</button></div>

        <!-- the menus of the controls -->
        <div v-if="['mic', 'cam', 'share', 'react', 'more'].includes(pop)" class="pcv-pop" :class="'pcv-pop-' + pop" role="dialog" :aria-label="t('pcv.pop.' + pop)">
          <template v-if="pop === 'mic'">
            <b>{{ t('pcv.dev.mic') }}</b>
            <button v-for="d in [{ id: '', name: t('pcv.dev.default') }, ...call.devices.mic]" :key="'m' + d.id" type="button" class="pcv-opt" :class="{ on: call.prefs.mic === d.id }" :aria-pressed="String(call.prefs.mic === d.id)" @click="useDevice('mic', d.id)">{{ d.name || t('pcv.dev.unnamed') }}</button>
            <span class="pcv-meter"><i v-for="i in 16" :key="i" :class="{ on: call.mic && call.level * 16 >= i }"></i></span>
            <template v-if="canSink && call.devices.out.length"><b>{{ t('pcv.dev.out') }}</b>
              <button v-for="d in [{ id: '', name: t('pcv.dev.default') }, ...call.devices.out]" :key="'o' + d.id" type="button" class="pcv-opt" :class="{ on: call.prefs.out === d.id }" :aria-pressed="String(call.prefs.out === d.id)" @click="useDevice('out', d.id)">{{ d.name || t('pcv.dev.unnamed') }}</button></template>
            <b>{{ t('pcv.dev.sound') }}</b>
            <label class="pcv-chk"><input type="checkbox" :checked="call.prefs.noise" @change="setNoise($event.target.checked)"> {{ t('pcv.dev.noise') }}</label>
            <label class="pcv-chk"><input type="checkbox" :checked="call.prefs.ptt" @change="savePrefs({ ptt: $event.target.checked })"> {{ t('pcv.dev.ptt') }}</label>
          </template>
          <template v-else-if="pop === 'cam'">
            <b>{{ t('pcv.dev.cam') }}</b>
            <button v-for="d in [{ id: '', name: t('pcv.dev.default') }, ...call.devices.cam]" :key="'c' + d.id" type="button" class="pcv-opt" :class="{ on: call.prefs.cam === d.id }" :aria-pressed="String(call.prefs.cam === d.id)" @click="useDevice('cam', d.id)">{{ d.name || t('pcv.dev.unnamed') }}</button>
            <b>{{ t('pcv.dev.bg') }}</b>
            <label class="pcv-chk"><input type="checkbox" :checked="call.prefs.blur" @change="setBlur($event.target.checked)"> {{ t('pcv.dev.bgBlur') }}</label>
            <small v-if="call.blurError" class="hint">{{ t('pcv.dev.bgErr') }}</small>
          </template>
          <template v-else-if="pop === 'share'">
            <b>{{ t('pcv.share.what') }}</b>
            <button v-for="s in ['monitor', 'window', 'browser']" :key="s" type="button" class="pcv-opt" :class="{ on: share.surface === s }" :aria-pressed="String(share.surface === s)" @click="share.surface = s">{{ t('pcv.share.' + s) }}</button>
            <label class="pcv-chk"><input v-model="share.sound" type="checkbox"> {{ t('pcv.share.sound') }}</label>
            <b>{{ t('pcv.share.sharp') }}</b>
            <span class="pcv-seg"><button type="button" :class="{ on: share.sharp === 'text' }" @click="share.sharp = 'text'">{{ t('pcv.share.text') }}</button><button type="button" :class="{ on: share.sharp === 'motion' }" @click="share.sharp = 'motion'">{{ t('pcv.share.motion') }}</button></span>
            <label class="pcv-chk"><input v-model="share.cam" type="checkbox"> {{ t('pcv.share.cam') }}</label>
            <small class="hint">{{ t('pcv.share.hint') }}</small>
            <button type="button" class="btn primary sm" @click="doShare">{{ call.screen ? t('pcv.share.other') : t('pcv.share.go') }}</button>
          </template>
          <template v-else-if="pop === 'react'"><div class="pcv-signs"><button v-for="s in SIGNS" :key="s" type="button" @click="sendSign(s)">{{ s }}</button></div></template>
          <template v-else>
            <label class="pcv-chk"><input type="checkbox" :checked="call.cc" @change="call.cc = $event.target.checked; savePrefs({ cc: call.cc })"> {{ t('pcv.cc') }}</label>
            <label class="pcv-chk"><input type="checkbox" :checked="!call.prefs.remember" @change="savePrefs({ remember: !$event.target.checked })"> {{ t('pcv.more.pre') }}</label>
            <label class="pcv-chk"><input type="checkbox" :checked="call.prefs.ptt" @change="savePrefs({ ptt: $event.target.checked })"> {{ t('pcv.dev.ptt') }}</label>
            <b>{{ t('pcv.more.keys') }}</b>
            <dl class="pcv-keys"><dt>Strg + D</dt><dd>{{ t('pw.call.mic') }}</dd><dt>Strg + E</dt><dd>{{ t('pw.call.cam') }}</dd><dt>Strg + Shift + K</dt><dd>{{ t('pcv.hand') }}</dd><dt>{{ t('pcv.more.space') }}</dt><dd>{{ t('pcv.dev.pttShort') }}</dd><dt>Esc</dt><dd>{{ t('pw.call.small') }}</dd></dl>
          </template>
        </div>

        <div class="pw-ctrl pcv-ctrl">
          <span class="pcv-split"><button type="button" :class="{ on: call.mic }" :aria-pressed="String(call.mic)" :title="t('pcv.key.mic')" :aria-label="t('pw.call.mic')" @click="toggleMic"><Ico :n="call.mic ? 'mic' : 'micOff'" /></button><button type="button" class="pcv-chev pcv-popbtn" :aria-expanded="String(pop === 'mic')" :aria-label="t('pcv.dev.micMenu')" @click.stop="toggle('mic')"><Ico n="chev" /></button></span>
          <span class="pcv-split"><button type="button" :class="{ on: call.cam }" :aria-pressed="String(call.cam)" :title="t('pcv.key.cam')" :aria-label="t('pw.call.cam')" :disabled="!call.local || !call.local.getVideoTracks().length" @click="toggleCam"><Ico :n="call.cam ? 'cam' : 'camOff'" /></button><button type="button" class="pcv-chev pcv-popbtn" :aria-expanded="String(pop === 'cam')" :aria-label="t('pcv.dev.camMenu')" @click.stop="toggle('cam')"><Ico n="chev" /></button></span>
          <span class="pcv-split"><button type="button" :class="{ on: !!call.screen }" :aria-pressed="String(!!call.screen)" :title="t('pw.call.screen')" :aria-label="t('pw.call.screen')" @click="shareClick"><Ico n="screen" /></button><button v-if="call.media !== 'jitsi'" type="button" class="pcv-chev pcv-popbtn" :aria-expanded="String(pop === 'share')" :aria-label="t('pcv.share.menu')" @click.stop="toggle('share')"><Ico n="chev" /></button></span>
          <span class="pcv-sep"></span>
          <button type="button" :class="{ on: call.hand }" :aria-pressed="String(call.hand)" :title="t('pcv.key.hand')" :aria-label="t('pcv.hand')" @click="toggleHand"><Ico n="hand" /></button>
          <button type="button" class="pcv-popbtn" :aria-expanded="String(pop === 'react')" :title="t('pcv.react')" :aria-label="t('pcv.react')" @click.stop="toggle('react')"><Ico n="smile" /></button>
          <button type="button" :class="{ on: call.cc && tr === 'on' }" :aria-pressed="String(call.cc)" :title="tr === 'on' ? t('pcv.cc') : t('pcv.cc.off')" :aria-label="t('pcv.cc')" @click="call.cc = !call.cc; savePrefs({ cc: call.cc })"><Ico n="cc" /></button>
          <button v-if="!browser" type="button" :class="{ on: side === 'ext' }" :title="t('pcv.ext')" :aria-label="t('pcv.ext')" @click="side = 'ext'"><Ico n="ext" /></button>
          <button type="button" class="pcv-popbtn" :aria-expanded="String(pop === 'more')" :title="t('pcv.more')" :aria-label="t('pcv.more')" @click.stop="toggle('more')"><Ico n="more" /></button>
          <span class="pcv-sep"></span>
          <button type="button" class="end" @click="leave">{{ t('pw.call.leave') }}</button>
        </div>
      </div>
      <aside class="pw-side">
        <PlatformTabs tabs-class="pcv-tabs">
          <button v-for="s in sideTabs" :key="s" type="button" role="tab" :aria-selected="String(side === s)" :class="{ on: side === s }" @click="side = s">{{ t('pw.side.' + s) }}<small v-if="s === 'people'">{{ people.length }}</small></button>
        </PlatformTabs>
        <div class="pw-side-b" :class="{ 'pcv-side-chat': side === 'chat' }">
          <template v-if="side === 'task'">
            <div v-if="call.task" class="pw-task-on"><span class="k">{{ call.task }}</span><b>{{ t('pw.call.at', { task: call.task }) }}</b></div>
            <p class="hint">{{ call.task ? t('pw.side.taskhint') : t('pw.side.notask') }}</p>
          </template>
          <template v-else-if="side === 'chat'">
            <PlatformChat v-if="call.dm" :key="'d' + call.dm" :dm="call.dm" :people="chatPeople" />
            <PlatformChat v-else-if="call.project" :key="call.project + call.channel" :id="call.project" :name="call.name" :channel="call.channel" />
            <p v-else class="hint">{{ t('pcv.chat.none') }}</p>
          </template>
          <template v-else-if="side === 'people'">
            <div class="pcv-lead-h"><b>{{ t('pcv.people.n', { n: people.length }) }}</b>
              <span class="pcv-row"><button v-if="leadOn && others.length" type="button" class="btn sm" @click="doLead('mute-all')">{{ t('pcv.lead.muteAll') }}</button><button type="button" class="btn sm" :aria-expanded="String(add.open)" @click="openAdd">{{ t('pw.call.add') }}</button></span></div>
            <div v-if="add.open" class="pw-add">
              <input v-model="add.q" class="inp" type="search" :placeholder="t('pw.call.add.ph')" :aria-label="t('pw.call.add.ph')" v-focus>
              <button v-for="p in candidates" :key="p.id" type="button" class="pw-add-p" :disabled="add.busy" @click="bring(p)"><Avatar :name="p.name" :id="p.id" />{{ p.name }}</button>
              <small v-if="!candidates.length" class="hint">{{ t('pw.call.add.none') }}</small>
              <small v-if="add.msg" class="hint" role="status">{{ add.msg }}</small>
            </div>
            <template v-for="p in people" :key="p.id">
              <div class="pcv-pp">
                <Avatar :name="p.name" :id="p.id" />
                <span>{{ p.name }}<small>{{ subOf(p) }}<template v-if="tr !== 'off'"> · {{ p.agreed ? t('pw.tr.agreed') : t('pw.tr.notyet') }}</template></small></span>
                <Ico v-if="muted(p)" n="micOff" class="pcv-mic" :title="t('pw.call.muted')" /><i v-else></i>
                <button v-if="leadOn && p.id !== call.me" type="button" class="pcv-dots pcv-popbtn" :class="{ on: pop === 'person:' + p.id }" :aria-expanded="String(pop === 'person:' + p.id)" :aria-label="t('pcv.lead.menu', { name: p.name })" @click.stop="toggle('person:' + p.id)"><Ico n="more" /></button><i v-else></i>
              </div>
              <div v-if="pop === 'person:' + p.id" class="pcv-menu pcv-pop" role="menu">
                <button v-if="p.mic !== false" type="button" role="menuitem" @click="doLead('mute', p.id)">{{ t('pcv.lead.mute') }}</button>
                <button v-if="p.cam !== false" type="button" role="menuitem" @click="doLead('camera', p.id)">{{ t('pcv.lead.camera') }}</button>
                <button v-if="p.hand" type="button" role="menuitem" @click="doLead('hand-down', p.id)">{{ t('pcv.lead.handDown') }}</button>
                <button v-if="!p.lead" type="button" role="menuitem" @click="doLead('lead', p.id)">{{ t('pcv.lead.give') }}</button>
                <button type="button" role="menuitem" class="bad" @click="doLead('remove', p.id)">{{ t('pcv.lead.remove') }}</button>
              </div>
            </template>
            <div v-for="p in ringing" :key="'r' + p.id" class="pcv-pp"><Avatar :name="p.name" :id="p.id" /><span>{{ p.name }}<small>{{ t('pw.call.ringing.short') }}</small></span><i></i><i></i></div>
            <div v-if="leadOn && call.project" class="pcv-lobby">
              <label class="pcv-chk"><input type="checkbox" :checked="!!(call.info && call.info.lobby)" @change="doLead('lobby', '', $event.target.checked)"> {{ t('pcv.lobby.on') }}</label>
              <div v-for="w in (call.info && call.info.waiting) || []" :key="'w' + w.id" class="pcv-pp"><Avatar :name="w.name" :id="w.id" /><span>{{ w.name }}<small>{{ t('pcv.lobby.waits') }}</small></span>
                <span class="pcv-row"><button type="button" class="btn primary sm" @click="doLead('admit', w.id)">{{ t('pcv.lobby.admit') }}</button><button type="button" class="btn sm" @click="doLead('deny', w.id)">{{ t('pcv.lobby.deny') }}</button></span></div>
            </div>
            <small v-if="leadMsg" class="hint" role="alert">{{ leadMsg }}</small>
            <p class="hint">{{ t('pcv.lead.hint') }}</p>
          </template>
          <template v-else-if="side === 'tr'">
            <p class="hint">{{ t('pw.tr.what') }}</p>
            <p class="hint"><b>{{ t('pw.tr.where.h') }}</b> {{ t('pw.tr.where') }}</p>
            <PlatformError v-if="!call.canHear" :what="t('pw.tr.cannot')" todo="-" />
            <p v-if="trOff || call.trError" class="hint" role="alert">{{ trOff || call.trError === 'privacy-off' ? t('pw.tr.off') : t('pw.tr.failed') }}</p>
            <div v-if="!trOff" class="pw-tr-b">
              <button v-if="tr === 'off' && !(platform.privacy && !platform.privacy.transcript)" type="button" class="btn" @click="agree(true)">{{ t('pw.tr.ask') }}</button>
              <template v-else-if="mine && !mine.agreed"><button type="button" class="btn primary" @click="agree(true)">{{ t('pw.tr.yes') }}</button><button type="button" class="btn" @click="agree(false)">{{ t('pw.tr.no') }}</button></template>
              <button v-else type="button" class="btn" @click="agree(false)">{{ t('pw.tr.stop') }}</button>
            </div>
          </template>
          <CallExtTab v-else />
          <div v-if="asked && side !== 'tr'" class="pw-ask" role="alert">
            <b>{{ t('pw.tr.asked') }}</b><small>{{ t('pw.tr.where') }}</small>
            <span><button type="button" class="btn primary sm" @click="agree(true)">{{ t('pw.tr.yes') }}</button><button type="button" class="btn sm" @click="agree(false)">{{ t('pw.tr.no') }}</button></span>
          </div>
        </div>
      </aside>
    </div>
  </template>
  <!-- the consent question also shows in the bar, as a small card above it -->
  <div v-if="call.open && !call.big && asked" class="pw-ask pw-ask-float" role="alert">
    <b>{{ t('pw.tr.asked') }}</b><small>{{ t('pw.tr.where') }}</small>
    <span><button type="button" class="btn primary sm" @click="agree(true)">{{ t('pw.tr.yes') }}</button><button type="button" class="btn sm" @click="agree(false)">{{ t('pw.tr.no') }}</button></span>
  </div>`,
};
