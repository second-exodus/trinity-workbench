import { Icon } from './Icon.js';
import { computed, nextTick, onBeforeUnmount, reactive, ref, watch } from 'vue';
import { t } from '../core/i18n.js';
import { api } from '../core/api.js';
import { onPlatformLive } from '../core/platform-live.js';
import { platform, thumbUrl, markFrom, inBrowser } from '../core/platform.js';
import Avatar from './Avatar.js';
import PlatformIcon from './PlatformIcon.js';
import PlatformError from './PlatformError.js';
import StateLine from './StateLine.js';
import { enter, call } from '../core/call.js';
import { toneOf } from './PlatformPersons.js';
import { seen } from '../core/unread.js';
import { useLayer } from '../core/layers.js';
import { bells, loadBells, toggleBell } from '../core/notify.js';
import { initials as peopleInitials } from '../core/people.js';
import { play } from '../core/sounds.js';

// Reden A: the six signs at a message
const EMOJI = ['👍', '❤️', '😂', '🎉', '👀', '✅'];

/**
 * One conversation (A3; designs entwicklung/design/zusammenarbeit-v1.html, kommunikation-v1.html,
 * platform-projects-v2.html): a channel of a project (id + channel, "allgemein" when empty) or a direct chat (dm, with
 * its people). Messages live; # names a task, @ a person, a name opens the person's profile. Calls and meetings stand
 * in it as cards, a shared item attached to a message as a small card that opens its page. In "allgemein" what
 * happened in the project (taken over, new version …) runs along as quiet lines. Writing in a project chat: "＋" picks a
 * shared item to attach. The head joins the room of the channel or calls the people of the direct chat, and plans a
 * meeting with them. Shown and visible, the conversation counts as read (core/unread.js, kept on the server since 1.16).
 * The engine is engine/lib/platform-work.js.
 * Reden (design trinity-internal-rest-v1.html, engine/lib/platform-talk.js): six signs at a message (A), per person on
 * and off; typing "@" lists the people of the conversation (B); the bell in the head (B: its messages notify, else
 * they only count); the channel of a topic (C: topic, with "Folge ich" and the new shared content as quiet lines).
 */
export default {
  components: { Icon, Avatar, PlatformError, StateLine, PlatformIcon },
  props: {
    id: { type: String, default: '' },         // project ('local' = this one)
    name: { type: String, default: '' },
    channel: { type: String, default: '' },
    channelName: { type: String, default: '' },
    dm: { type: String, default: '' },
    people: { type: Array, default: () => [] }, // the others in a direct chat: [{ id, name }]
    topic: { type: String, default: '' },       // Reden C: the channel of a topic (testing/e2e)
    tabs: { type: Boolean, default: false },    // T-8945: in Chat, a project channel's head has tabs into the project
  },
  setup(props) {
    const st = reactive({ up: [], menu: false, view: null, toProj: '', drag: false, loading: true, error: '', source: '', pid: '', messages: [], news: [], mayWrite: false, calls: [], setup: null, text: '', busy: false, msg: '', more: true,
      items: {}, item: '', picking: false, q: '', found: [], signs: '', who: [], at: null, atPick: 0, chan: null, taken: {}, mine: '', jump: '' });
    // 1.37: what one has taken over, and this project's own id: the card says Übernehmen, Auf vN or Du hast vN
    if (!inBrowser()) {
      api.platformTaken().then(r => { st.taken = r.taken || {}; }).catch(() => {});
      api.platformProject('local').then(r => { const last = String((r.project && r.project.repo) || '').replace(/\/+$/, '').split('/').pop() || ''; st.mine = last.toLowerCase().replace(/[^a-z0-9-]+/g, '-').replace(/^-+|-+$/g, ''); }).catch(() => {});
    }
    const box = ref(null);
    const down = () => nextTick(() => { if (box.value) box.value.scrollTop = box.value.scrollHeight; });
    const ch = () => (props.channel && props.channel !== 'allgemein' ? props.channel : '');

    // the attached items, for their cards (once each)
    function attachments(msgs) {
      for (const id of [...new Set(msgs.map(m => m.item).filter(Boolean))]) {
        if (st.items[id]) continue;
        st.items = { ...st.items, [id]: { loading: true } };
        api.platformItem(id).then(r => { st.items = { ...st.items, [id]: r.item || { missing: true } }; }).catch(() => {});
      }
    }
    async function load() {
      try {
        if (props.topic) {
          const [c, k] = await Promise.all([api.redenTopicChat(props.topic), api.redenTopic(props.topic).catch(() => ({}))]);
          Object.assign(st, { error: c.error || '', source: c.source || '', messages: c.messages || [], news: c.news || [], mayWrite: !!c.mayWrite, more: (c.messages || []).length >= 50, chan: k.channel || null });
        } else if (props.dm) {
          const c = await api.workDChat(props.dm);
          Object.assign(st, { error: c.error || '', source: c.source || '', messages: c.messages || [], news: [], mayWrite: !c.error, more: (c.messages || []).length >= 50 });
        } else {
          const [c, k] = await Promise.all([api.workChat(props.id, '', ch()), api.workCalls(props.id).catch(() => ({ calls: [] }))]);
          Object.assign(st, { error: c.error || '', source: c.source || '', pid: c.project || k.project || '', messages: c.messages || [], news: c.news || [],
            mayWrite: !!c.mayWrite && c.source === 'server', more: (c.messages || []).length >= 50, calls: k.calls || [], setup: k.setup || null });
        }
        attachments(st.messages);
      } catch { st.error = 'server'; }
      st.loading = false;
      if (!jumpTo()) { platform.jump = ''; down(); }   // not on the first page: the newest, as always
      read();
      if (st.source === 'server') loadBells();
      people();
    }
    // a Mitteilung opened (core/notify.js openEntry): the message it is about, in the middle and marked for a moment
    function jumpTo() {
      const id = platform.jump;
      if (!id || !st.messages.some(m => m.id === id)) return false;
      platform.jump = '';
      st.jump = id;
      nextTick(() => {
        const el = box.value && box.value.querySelector('[data-msg="' + CSS.escape(id) + '"]');
        if (el) el.scrollIntoView({ block: 'center' });
      });
      setTimeout(() => { if (st.jump === id) st.jump = ''; }, 2600);
      return true;
    }
    watch(() => platform.jump, id => { if (id && !st.loading) jumpTo(); });
    // read: what is shown while the window is visible
    const read = () => {
      if (st.error || document.visibilityState !== 'visible') return;
      if (props.dm) seen({ dm: props.dm });
      else if (props.topic) seen({ topic: props.topic });
      else if (st.pid) seen({ id: props.id, pid: st.pid, channel: ch() || 'allgemein' });
    };
    const onVisible = () => { if (document.visibilityState === 'visible') read(); };
    document.addEventListener('visibilitychange', onVisible);
    async function older() {
      const last = st.messages[st.messages.length - 1];
      if (!last) return;
      const c = await (props.topic ? api.redenTopicChat(props.topic, last.at) : props.dm ? api.workDChat(props.dm, last.at) : api.workChat(props.id, last.at, ch())).catch(() => ({ messages: [] }));
      st.messages = [...st.messages, ...(c.messages || []).filter(m => !st.messages.some(x => x.id === m.id))];
      st.news = [...st.news, ...(c.news || []).filter(n => !st.news.some(x => x.id === n.id))];
      st.more = (c.messages || []).length >= 50;
      attachments(c.messages || []);
    }
    watch(() => [props.id, props.channel, props.dm, props.topic].join('|'), () => { Object.assign(st, { loading: true, messages: [], news: [], text: '', item: '', picking: false, signs: '', at: null, chan: null }); load(); }, { immediate: true });
    const reloadCalls = async () => { if (props.dm || props.topic) return; const k = await api.workCalls(props.id).catch(() => null); if (k) st.calls = k.calls || []; };
    const mineMsg = m => (props.topic ? m.topic === props.topic : props.dm ? m.dm === props.dm : st.pid && m.project === st.pid && (m.channel || '') === ch());
    const off = onPlatformLive(n => {
      if (n.live === 'chat' && n.message && mineMsg(n.message) && !st.messages.some(m => m.id === n.message.id)) { st.messages = [n.message, ...st.messages]; attachments([n.message]); down(); read(); }
      if (n.live === 'call' && !props.dm && n.project === st.pid) reloadCalls();
      // Reden A: the signs of a message changed (here or in another window)
      if (n.live === 'reaction') { const m = st.messages.find(x => x.id === n.message); if (m) st.messages = st.messages.map(x => (x.id === n.message ? { ...x, reactions: n.reactions } : x)); }
      if (n.live === 'topics' && props.topic && n.topic === props.topic) api.redenTopic(props.topic).then(k => { if (k.channel) st.chan = k.channel; }).catch(() => {});
    });
    onBeforeUnmount(() => { off(); document.removeEventListener('visibilitychange', onVisible); });

    // messages and the project's news in one line of time, oldest at the top like every chat, a day line where the day changes
    const rows = computed(() => {
      const oldest = st.messages[st.messages.length - 1];
      const all = [...st.messages.map(m => ({ kind: 'msg', at: m.at, m })),
        ...st.news.filter(n => !oldest || !st.more || n.at >= oldest.at).map(n => ({ kind: 'news', at: n.at, n }))]
        .sort((a, b) => a.at.localeCompare(b.at));
      const out = [];
      let day = '';
      for (const r of all) {
        const d = dayOf(r.at);
        if (d !== day) { out.push({ kind: 'day', at: r.at, key: 'd' + d }); day = d; }
        out.push({ ...r, key: r.kind === 'msg' ? r.m.id : 'n' + r.n.id });
      }
      const my = me();
      let prev = null;
      for (const r of out) {
        if (r.kind === 'msg' && r.m.kind === 'text') {
          r.me = !!my && r.m.by.id === my;
          r.cont = !!prev && prev.m.by.id === r.m.by.id && Date.parse(r.at) - Date.parse(prev.at) < 5 * 60000;
          prev = r;
        } else prev = null;
      }
      return out;
    });
    // T-8945: the tabs of a project channel's head open the project on that tab
    const goProject = tab => { Object.assign(platform, { tab: 'projects', project: props.id, projectBack: tab }); };
    // the room of this channel (a meeting's call in it counts too)
    const room = computed(() => st.calls.find(c => (c.channel || '') === ch()) || null);
    const isRunning = id => st.calls.some(c => c.id === id);
    const initials = peopleInitials;
    const clock = iso => { const d = new Date(iso); return isNaN(d) ? '' : d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }); };
    const when = iso => { const d = new Date(iso); return isNaN(d) ? '' : d.toLocaleString([], { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }); };
    function dayOf(iso) { const d = new Date(iso); return isNaN(d) ? '' : d.toLocaleDateString([], { weekday: 'short', day: 'numeric', month: 'short' }); }
    const minutes = s => Math.max(1, Math.round((s || 0) / 60));
    // #T-AB12, @Name and web addresses as their own pieces; everything stays text (no HTML from a message), an address
    // is a link that opens outside (2026-11-26: it stood there as plain text); a closing dot or bracket is not part of it
    const pieces = text => String(text || '').split(/(https?:\/\/[^\s<>"']+|#[A-Z][A-Z0-9-]{1,19}|@[\p{L}][\p{L}.-]*)/u).filter(Boolean).flatMap(p => {
      if (!/^https?:\/\//.test(p)) return [{ p, ref: p[0] === '#', at: p[0] === '@' }];
      const url = p.replace(/[.,;:!?)\]]+$/, '');
      return url.length < p.length ? [{ p: url, url: true }, { p: p.slice(url.length) }] : [{ p, url: true }];
    });
    const title = computed(() => (props.topic ? t('rd.topic.h', { name: props.topic.split('/').join(' › ') }) : props.dm ? props.people.map(p => p.name).join(', ') : t('pw.chat.h', { name: props.name }) + (ch() ? ' › ' + (props.channelName || props.channel) : '')));
    const what = n => t('pst.what.' + (n.type === 'published' && (n.version || 1) > 1 ? 'version' : n.type));
    const cover = it => (it && it.cover ? thumbUrl(it.id, it.cover.version, it.cover) : '');
    const open = id => { platform.item = id; };
    // 1.37: take it over from the card, the same flow as on the item's page
    const cardState = it => {
      if (!it || !it.latest || inBrowser() || (st.mine && it.project === st.mine)) return '';
      const have = st.taken[it.id] ? st.taken[it.id].version : 0;
      return !have ? 'take' : have < it.latest ? 'update' : 'have';
    };
    const takeIt = it => { markFrom(it.name); platform.takeName = it.name; platform.take = it.id; };
    function keyDown(e) {
      atKey(e);
      if (!e.defaultPrevented && e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); send(); }
    }
    // trinity-internal is a social place: a name leads to the person's profile
    // Zurück in the profile leads back into this conversation (design standard B): Chat, or the project it lies in
    const profile = id => { markFrom(platform.tab === 'chat' || !props.name ? t('pf.tab.chat') : props.name); platform.project = ''; platform.tab = 'people'; platform.person = id; };

    // attach a shared item (project chats)
    let timer = null;
    watch(() => st.q, q => {
      clearTimeout(timer);
      timer = setTimeout(async () => { const r = await api.platformItems({ q }).catch(() => ({ items: [] })); st.found = (r.items || []).slice(0, 8); }, 200);
    });
    function pick(i) { st.item = i.id; st.items = { ...st.items, [i.id]: i }; st.picking = false; st.q = ''; }

    async function send() {
      const text = st.text.trim();
      const ids = st.up.filter(u => u.id).map(u => u.id);
      if ((!text && !ids.length) || st.busy || st.up.some(u => u.busy)) return;
      st.busy = true; st.msg = ''; st.what = 'dsp.fail.send';
      const r = await (props.topic ? api.redenTopicSay(props.topic, text, st.item, ids) : props.dm ? api.workDSay(props.dm, text, st.item, ids) : api.workSay(props.id, text, ch(), st.item, ids)).catch(() => ({ ok: false }));
      st.busy = false;
      if (!r.ok) { st.msg = r.error === 'not-visible' ? t('pch.notVisible') : t('pw.err.' + (r.error || 'server')); return; }
      play('gesendet');   // core/sounds.js
      st.text = ''; st.item = ''; st.picking = false; st.at = null; st.up = [];
      if (r.message && !st.messages.some(m => m.id === r.message.id)) { st.messages = [r.message, ...st.messages]; attachments([r.message]); }
      down();
    }
    const startRoom = () => enter({ project: props.id, channel: ch(), name: props.name + (ch() ? ' › ' + (props.channelName || props.channel) : '') });
    const join = c => enter({ id: c.id, name: props.dm ? title.value : props.name });
    const callBack = () => enter({ people: props.people.map(p => p.id), name: title.value });
    const joinMeeting = m => enter({ meeting: m.meeting.id, name: m.meeting.title });
    // plan a meeting with this channel or these people (the calendar opens with the form filled in)
    const plan = () => {
      platform.plan = props.dm ? { attendees: props.people.map(p => p.id) } : { project: st.pid, channel: ch() };
      platform.tab = 'calendar';
    };
    const summary = m => { call.after = m.call.id; call.afterProject = st.pid; };

    // ── T-8945: files in the chat (lib/platform-files.js chatUpload; server /chat-files, contract 1.45) ──
    // a file lies in this conversation's own store; a project channel's goes into the Dateiablage only by „In die Dateiablage“
    const fileConv = () => (props.topic ? 't:' + props.topic : props.dm ? 'd:' + props.dm : 'p:' + (props.id === 'local' ? 'local' : (st.pid || props.id)) + '#' + (ch() || 'allgemein'));
    const fileIn = ref(null);
    const fileUrl = f => '/api/platform/chat-file/' + f.id;
    const isImg = f => /^image\/(png|jpe?g|gif|webp|avif|svg\+xml)$/.test(f.mime);
    const isVid = f => /^video\//.test(f.mime);
    const isAud = f => /^audio\//.test(f.mime);
    const ext = f => (String(f.name).split('.').pop() || '').toUpperCase().slice(0, 5);
    const size = n => (n >= 1048576 ? (n / 1048576).toFixed(1).replace('.', ',') + ' MB' : Math.max(1, Math.round(n / 1024)) + ' KB');
    const fileErr = e => t('pch.err.' + (['not-connected', 'unreachable', 'too-large', 'quota', 'not-in-team', 'not-project'].includes(e) ? e : 'other'));
    let upSeq = 0;
    async function addFiles(list) {
      for (const file of Array.from(list || []).slice(0, 10 - st.up.length)) {
        const u = reactive({ key: 'u' + ++upSeq, name: file.name || 'datei', busy: true, id: '' });
        st.up.push(u);
        const r = await api.chatFileUp(fileConv(), file).catch(() => ({ ok: false }));
        if (r.ok && r.file) Object.assign(u, { busy: false, id: r.file.id, mime: r.file.mime });
        else { st.up = st.up.filter(x => x !== u); st.what = 'pch.up.fail'; st.msg = fileErr(r.error); }
      }
    }
    function pickFiles(e) { addFiles(e.target.files); e.target.value = ''; st.menu = false; }
    function dropFiles(e) { st.drag = false; if (st.mayWrite && e.dataTransfer && e.dataTransfer.files.length) addFiles(e.dataTransfer.files); }
    function pasteFiles(e) { const f = e.clipboardData && e.clipboardData.files; if (f && f.length) { e.preventDefault(); addFiles(f); } }
    const dropUp = u => { st.up = st.up.filter(x => x !== u); };
    const chooseFile = () => { st.menu = false; fileIn.value && fileIn.value.click(); };
    const choosePuzzle = () => { st.menu = false; st.picking = true; };
    // the large view, as in Memory › Assets
    const view = (f, m) => { st.view = { f, m }; st.toProj = ''; };
    const closeView = () => { st.view = null; };
    useLayer(() => !!st.view, closeView);
    const viewList = computed(() => st.messages.filter(m => m.files && m.files.length).slice().reverse().flatMap(m => m.files.map(f => ({ f, m }))));
    function stepView(by) { const l = viewList.value, i = st.view ? l.findIndex(v => v.f.id === st.view.f.id) : -1; if (i >= 0 && l.length) { st.view = l[(i + by + l.length) % l.length]; st.toProj = ''; } }
    async function toProject() {
      if (!st.view) return;
      st.toProj = 'busy';
      const r = await api.chatFileToProject(st.view.f.id).catch(() => ({ ok: false }));
      st.toProj = r.ok ? 'done' : 'fail:' + (r.error || 'server');
    }
    const ready = computed(() => st.up.some(u => u.id) && !st.up.some(u => u.busy));

    // ── Reden A: signs at a message ──
    const me = () => (platform.me && platform.me.id) || '';
    const mayReact = computed(() => st.source === 'server' && (st.mayWrite || !!props.dm));
    const mineSign = r => r.people.some(p => p.id === me());
    const signTitle = r => r.people.map(p => p.name).join(', ');
    async function sign(m, emoji) {
      st.signs = ''; st.what = 'dsp.fail.react';
      const r = await api.redenReact(m.id, emoji).catch(() => ({ ok: false }));
      if (r.ok) st.messages = st.messages.map(x => (x.id === m.id ? { ...x, reactions: r.reactions } : x));
      else st.msg = t('pw.err.' + (r.error || 'server'));
    }

    // ── Reden B: "@" lists the people of the conversation; the bell ──
    async function people() {
      try {
        if (props.dm) st.who = props.people.map(p => ({ id: p.id, name: p.name }));
        else if (props.topic) st.who = ((await api.platformPeople()).people || []).map(p => ({ id: p.id, name: p.name }));
        else st.who = ((await api.platformAccess(props.id)).members || []).filter(m => m.state !== 'requested').map(m => ({ id: m.person, name: m.name }));
      } catch { st.who = []; }
    }
    const atList = computed(() => {
      if (st.at === null) return [];
      const q = st.at.toLowerCase();
      return st.who.filter(p => p.id !== me() && p.name.toLowerCase().split(/\s+/).some(w => w.startsWith(q))).slice(0, 6);
    });
    function typing(e) {
      const el = e.target;
      const before = el.value.slice(0, el.selectionStart || el.value.length);
      const m = before.match(/(^|\s)@([\p{L}.-]*)$/u);
      st.at = m ? m[2] : null; st.atPick = 0;
    }
    function mention(p) {
      const first = p.name.split(/\s+/)[0];
      st.text = st.text.replace(/(^|\s)@([\p{L}.-]*)$/u, (all, sp) => sp + '@' + first + ' ');
      st.at = null;
    }
    function atKey(e) {
      if (!atList.value.length) return;
      if (e.key === 'ArrowDown') { e.preventDefault(); st.atPick = (st.atPick + 1) % atList.value.length; }
      else if (e.key === 'ArrowUp') { e.preventDefault(); st.atPick = (st.atPick - 1 + atList.value.length) % atList.value.length; }
      else if (e.key === 'Enter' || e.key === 'Tab') { e.preventDefault(); mention(atList.value[st.atPick]); }
      else if (e.key === 'Escape') { e.preventDefault(); st.at = null; }
    }
    const conv = computed(() => (props.topic ? '~' + props.topic : props.dm ? '@' + props.dm : st.pid ? st.pid + (ch() ? '#' + ch() : '') : ''));
    const belled = computed(() => !!conv.value && bells.list.includes(conv.value));
    const bell = () => toggleBell(conv.value);
    // ── Reden C: follow the topic ──
    async function followTopic() {
      st.what = 'dsp.fail.follow';
      const r = await api.redenFollow(props.topic, !(st.chan && st.chan.following)).catch(() => ({ ok: false }));
      if (r.ok) st.chan = r.channel; else st.msg = t('pw.err.' + (r.error || 'server'));
    }
    return { fileErr, fileIn, fileUrl, isImg, isVid, isAud, ext, size, pickFiles, dropFiles, pasteFiles, dropUp, chooseFile, choosePuzzle, view, closeView, stepView, viewList, toProject, ready, t, st, box, rows, room, isRunning, initials, clock, when, minutes, pieces, title, what, cover, open, cardState, takeIt, keyDown, profile, toneOf, pick, send, older, startRoom, join, callBack, joinMeeting, plan, summary, call,
      EMOJI, goProject, mayReact, mineSign, signTitle, sign, atList, typing, mention, atKey, bells, belled, bell, conv, followTopic };
  },
  template: `
  <div class="pw-chat" :class="{ drag: st.drag }" @dragover.prevent="st.drag = st.mayWrite" @dragleave.self="st.drag = false" @drop.prevent="dropFiles">
    <div class="pw-chat-h" :data-anleitung="id && !tabs ? 'projekt-chat.kopf' : null">
      <span><b>{{ title }}</b><small>{{ topic ? t('rd.topic.sub') : dm ? t('pw.chat.direct') : (st.mayWrite ? t('pw.chat.sub') : t('pw.chat.read')) }}</small></span>
      <span v-if="tabs && id" class="pw-tabs" role="group" :aria-label="t('pw.chat.tabs')"><b>{{ t('pf.tab.chat') }}</b><button v-for="x in ['files', 'werkraum', 'tasks']" :key="x" type="button" @click="goProject(x)">{{ t('pfx.tab.' + x) }}</button></span>
      <span class="pw-sp"></span>
      <span class="pw-chat-acts">
        <button v-if="topic && st.chan" type="button" class="btn sm" :aria-pressed="String(!!st.chan.following)" @click="followTopic">{{ st.chan.following ? t('rd.topic.following', { n: st.chan.followers }) : t('rd.topic.follow') }}</button>
        <button v-if="st.source === 'server' && bells.ok && conv" type="button" class="pw-ib rd-bell" :aria-pressed="String(belled)" :title="t(belled ? 'rd.bell.on' : 'rd.bell.off')" :aria-label="t(belled ? 'rd.bell.on' : 'rd.bell.off')" @click="bell"><Icon :name="belled ? 'notify' : 'bell-off'" /></button>
        <template v-if="topic"></template>
        <template v-else-if="dm">
          <button v-if="!call.open" type="button" class="btn sm primary" @click="callBack">{{ t('pw.call.call') }}</button>
        </template>
        <template v-else>
          <span v-if="room" class="pw-here">
            <span class="pw-faces"><Avatar v-for="p in room.people" :key="p.id" :name="p.name" :id="p.id" :size="20" /></span>
            {{ t('pw.call.n', { n: room.people.length }) }}
            <button v-if="!call.open && st.source === 'server'" type="button" class="btn sm primary" @click="join(room)">{{ t('pw.call.join') }}</button>
          </span>
          <button v-else-if="st.mayWrite && st.setup && st.setup.adapter !== 'link' && !call.open" type="button" class="pw-ib" :aria-label="t('pw.call.room')" :title="t('pw.call.room')" @click="startRoom"><Icon name="meet" /></button>
          <a v-else-if="st.setup && st.setup.adapter === 'link'" class="pw-ib" :href="st.setup.link" target="_blank" rel="noopener" :aria-label="t('pw.call.link')" :title="t('pw.call.link')"><Icon name="meet" /></a>
        </template>
        <button v-if="st.mayWrite && !topic" type="button" class="pw-ib" :aria-label="t('dsp.cal.plan')" :title="t('dsp.cal.plan')" @click="plan"><Icon name="calendar" /></button>
      </span>
    </div>
    <StateLine v-if="st.loading" class="pw-chat-pad" loading />
    <div v-else-if="st.error" class="pw-chat-pad"><PlatformError :what="t('dsp.load.chat')" :text="t('pw.err.' + st.error)" :todo="t('pw.chat.why')" /></div>
    <div v-else ref="box" class="pw-msgs" :data-anleitung="id && !tabs ? 'projekt-chat.nachrichten' : null" aria-live="polite">
      <button v-if="st.more" type="button" class="link pw-older" @click="older">{{ t('pw.chat.older') }}</button>
      <p v-if="!rows.length" class="tf-empty">{{ t('pw.chat.none') }}</p>
      <template v-for="r in rows" :key="r.key">
        <span v-if="r.kind === 'day'" class="pw-day">{{ r.key.slice(1) }}</span>
        <div v-else-if="r.kind === 'news'" class="pch-ev"><i aria-hidden="true"></i><span><b>{{ what(r.n) }}</b> {{ r.n.name || r.n.projectName || '' }}<template v-if="r.n.version"> v{{ r.n.version }}</template><template v-if="r.n.personName"> · {{ r.n.personName }}</template></span><small>{{ clock(r.at) }}</small></div>
        <div v-else-if="r.m.kind === 'text'" class="pw-msg" :class="{ me: r.me, cont: r.cont, jump: st.jump === r.m.id }" :data-msg="r.m.id">
          <Avatar v-if="!r.me" :name="r.m.by.name" :id="r.m.by.id" />
          <div class="pw-bub">
            <span v-if="mayReact" class="pw-hover" role="group" :aria-label="t('rd.sign.add')"><button v-for="e in EMOJI.slice(0, 5)" :key="e" type="button" :aria-label="t('rd.sign.' + EMOJI.indexOf(e))" :title="t('rd.sign.' + EMOJI.indexOf(e))" @click="sign(r.m, e)">{{ e }}</button></span>
            <div v-if="!r.cont" class="pw-who-l"><button v-if="!r.me" type="button" class="link pch-name" @click="profile(r.m.by.id)">{{ r.m.by.name }}</button><small>{{ clock(r.m.at) }}</small></div>
            <p v-if="r.m.text"><template v-for="(x, j) in pieces(r.m.text)" :key="j"><a v-if="x.url" class="pw-link" :href="x.p" target="_blank" rel="noopener noreferrer">{{ x.p }}</a><span v-else-if="x.ref" class="pw-ref">{{ x.p }}</span><b v-else-if="x.at" class="pw-at">{{ x.p }}</b><template v-else>{{ x.p }}</template></template></p>
            <div v-if="r.m.files && r.m.files.length" class="pch-files-m">
              <template v-for="f in r.m.files" :key="f.id">
                <button v-if="isImg(f)" type="button" class="pch-img" :aria-label="f.name" @click="view(f, r.m)"><img :src="fileUrl(f)" :alt="f.name" loading="lazy"></button>
                <button v-else-if="isVid(f)" type="button" class="pch-img vid" :aria-label="f.name" @click="view(f, r.m)"><video :src="fileUrl(f) + '#t=0.1'" muted preload="metadata" tabindex="-1" aria-hidden="true"></video><i aria-hidden="true">▶</i></button>
                <button v-else type="button" class="pch-doc" @click="view(f, r.m)"><span class="pch-ext">{{ ext(f) }}</span><span><b>{{ f.name }}</b><small>{{ size(f.size) }}</small></span></button>
              </template>
            </div>
            <div v-if="r.m.item" class="pch-attrow"><button type="button" class="pch-att" @click="open(r.m.item)">
              <span class="pch-att-pic" :class="{ ic: !cover(st.items[r.m.item]) }"><img v-if="cover(st.items[r.m.item]) && (st.items[r.m.item].cover.type === 'image' || st.items[r.m.item].cover.thumb)" :src="cover(st.items[r.m.item])" alt="" loading="lazy"><video v-else-if="cover(st.items[r.m.item])" :src="cover(st.items[r.m.item]) + '#t=0.1'" muted preload="metadata" tabindex="-1"></video><PlatformIcon v-else-if="st.items[r.m.item] && st.items[r.m.item].kind" :item="st.items[r.m.item]" /></span>
              <span><em>{{ st.items[r.m.item] && st.items[r.m.item].kind ? t('pfx.one.' + st.items[r.m.item].kind) : '' }}</em><b>{{ (st.items[r.m.item] && st.items[r.m.item].name) || r.m.item }}</b><small v-if="st.items[r.m.item] && st.items[r.m.item].latest">v{{ st.items[r.m.item].latest }}<template v-if="st.items[r.m.item].counts"> · {{ st.items[r.m.item].counts.taken }}× {{ t('ppl.taken') }}</template></small></span>
            </button>
              <button v-if="cardState(st.items[r.m.item]) === 'take'" type="button" class="btn sm primary" @click="takeIt(st.items[r.m.item])">{{ t(st.items[r.m.item].kind === 'suites' ? 'pft.cta.suite' : 'pft.cta') }}</button>
              <button v-else-if="cardState(st.items[r.m.item]) === 'update'" type="button" class="btn sm primary" @click="takeIt(st.items[r.m.item])">{{ t('dsp.update.to', { v: st.items[r.m.item].latest }) }}</button>
              <span v-else-if="cardState(st.items[r.m.item]) === 'have'" class="pch-have">{{ t('pft.cta.have', { v: st.taken[r.m.item].version }) }}</span>
            </div>
            </div>
            <div v-if="r.m.reactions && r.m.reactions.length" class="rd-signs">
              <button v-for="x in (r.m.reactions || [])" :key="x.emoji" type="button" class="rd-sign" :class="{ mine: mineSign(x) }" :aria-pressed="String(mineSign(x))" :title="signTitle(x)" :disabled="!mayReact" @click="sign(r.m, x.emoji)"><span aria-hidden="true">{{ x.emoji }}</span>{{ x.people.length }}</button>
            </div>
        </div>
        <div v-else-if="r.m.kind === 'meeting'" class="pw-callcard pw-meetcard">
          <span class="pw-callic" aria-hidden="true"><Icon name="calendar" /></span>
          <span v-if="r.m.meeting.response"><b>{{ t('plat.rsvp1.note.' + r.m.meeting.response, { name: r.m.by.name, title: r.m.meeting.title }) }}</b><small>{{ when(r.m.meeting.start) }} · {{ r.m.meeting.occurrence ? t('plat.rsvp1.one') : t('plat.rsvp1.all') }}</small><span v-if="r.m.text" class="pw-meetmsg">{{ r.m.text }}</span></span>
          <span v-else><b>{{ t('pw.meet.posted', { name: r.m.by.name, title: r.m.meeting.title }) }}</b><small>{{ when(r.m.meeting.start) }}</small></span>
          <button v-if="!call.open && !r.m.meeting.response" type="button" class="btn sm" @click="joinMeeting(r.m)">{{ t('cal.join') }}</button>
        </div>
        <div v-else class="pw-callcard" :class="{ live: r.m.kind === 'call-started' && isRunning(r.m.call.id), missed: r.m.kind === 'call-missed' }">
          <span class="pw-callic" aria-hidden="true"><Icon name="meet" /></span>
          <span v-if="r.m.kind === 'call-started'"><b>{{ t('pw.call.started', { name: r.m.by.name }) }}</b><small>{{ clock(r.m.at) }}<template v-if="r.m.call.task"> · {{ t('pw.call.at', { task: r.m.call.task }) }}</template></small></span>
          <span v-else-if="r.m.kind === 'call-missed'"><b>{{ t('pw.call.missed', { name: r.m.by.name }) }}</b><small>{{ clock(r.m.at) }}</small></span>
          <span v-else><b>{{ t('pw.call.ended', { min: minutes(r.m.call.seconds) }) }}</b><small>{{ clock(r.m.at) }} · {{ r.m.call.people.join(', ') }}<template v-if="r.m.call.task"> · {{ t('pw.call.at', { task: r.m.call.task }) }}</template></small></span>
          <button v-if="r.m.kind === 'call-started' && isRunning(r.m.call.id) && !call.open && st.source === 'server'" type="button" class="btn sm primary" @click="join({ id: r.m.call.id })">{{ t('pw.call.join') }}</button>
          <button v-else-if="r.m.kind === 'call-missed' && dm && !call.open" type="button" class="btn sm" @click="callBack">{{ t('pw.call.back') }}</button>
          <button v-else-if="r.m.kind === 'call-ended' && r.m.call.transcript && !dm" type="button" class="btn sm" @click="summary(r.m)">{{ t('pw.after.open') }}</button>
        </div>
      </template>
    </div>
    <form v-if="st.mayWrite" class="pch-compose" :data-anleitung="id && !tabs ? 'projekt-chat.schreiben' : null" @submit.prevent="send">
      <div v-if="st.item" class="pch-chip"><span>{{ t('pch.with') }} <b>{{ (st.items[st.item] && st.items[st.item].name) || st.item }}</b></span><button type="button" class="pfm-ic" :aria-label="t('pch.unattach')" @click="st.item = ''">✕</button></div>
      <div v-if="st.picking" class="pch-pick">
        <input v-model="st.q" class="inp" type="search" :placeholder="t('pch.pick.ph')" :aria-label="t('pch.pick')">
        <button v-for="i in st.found" :key="i.id" type="button" class="pch-pick-it" @click="pick(i)"><em>{{ t('pfx.one.' + i.kind) }}</em>{{ i.name }}</button>
      </div>
      <div v-if="atList.length" class="pch-pick rd-at" role="listbox" :aria-label="t('rd.at.h')">
        <button v-for="(p, i) in atList" :key="p.id" type="button" role="option" class="pch-pick-it" :class="{ on: i === st.atPick }" :aria-selected="String(i === st.atPick)" @mousedown.prevent="mention(p)"><em>@</em>{{ p.name }}</button>
      </div>
      <!-- 1.37: the same field as Trinity's chat in the workbench (AiChat.js .aic-comp): the text, below it + and the round send -->
      <div v-if="st.up.length" class="pch-ups"><span v-for="u in st.up" :key="u.key" class="pch-up" :class="{ busy: u.busy }"><span class="pch-ext">{{ u.busy ? '…' : (u.name.split('.').pop() || '').toUpperCase().slice(0, 4) }}</span>{{ u.name }}<button type="button" class="pfm-ic" :aria-label="t('pch.up.remove', { name: u.name })" @click="dropUp(u)">✕</button></span></div>
      <input ref="fileIn" type="file" multiple hidden @change="pickFiles">
      <div class="aic-comp pch-comp pch-line">
        <textarea @paste="pasteFiles" v-model="st.text" rows="1" class="aic-ta" maxlength="4000" :aria-label="t('pw.chat.ph')" :placeholder="topic ? t('rd.topic.ph') : dm ? t('pw.chat.ph.dm') : t('pw.chat.ph')" @input="typing" @keydown="keyDown" @blur="st.at = null"></textarea>
        <div class="aic-row">
          <button class="aic-icon" type="button" :aria-label="t('pch.att.menu')" :title="t('pch.att.menu')" :aria-expanded="String(st.menu)" @click="st.menu = !st.menu"><Icon name="attach" /></button>
          <span v-if="st.menu" class="pch-menu" role="menu"><button type="button" role="menuitem" @click="chooseFile">{{ t('pch.att.file') }}</button><button type="button" role="menuitem" @click="choosePuzzle">{{ t('pch.att.puzzle') }}</button></span>
          <button class="aic-send" type="submit" :aria-label="t('pw.chat.send')" :title="t('pw.chat.send')" :disabled="(!st.text.trim() && !ready) || st.busy || st.up.some(u => u.busy)"><Icon name="arrow-up" /></button>
        </div>
      </div>
    </form>
    <div v-if="st.view" class="asv-full" role="dialog" aria-modal="true" :aria-label="st.view.f.name">
      <div class="asv-full-pv">
        <img v-if="isImg(st.view.f)" :src="fileUrl(st.view.f)" :alt="st.view.f.name">
        <video v-else-if="isVid(st.view.f)" :src="fileUrl(st.view.f)" controls preload="metadata"></video>
        <audio v-else-if="isAud(st.view.f)" :src="fileUrl(st.view.f)" controls preload="metadata"></audio>
        <span v-else class="asv-icon big">{{ ext(st.view.f) }}</span>
        <button v-if="viewList.length > 1" type="button" class="asv-full-nav l" :aria-label="t('pff.prev')" @click="stepView(-1)">‹</button>
        <button v-if="viewList.length > 1" type="button" class="asv-full-nav r" :aria-label="t('pff.next')" @click="stepView(1)">›</button>
      </div>
      <div class="asv-full-info">
        <div class="asv-ph"><b>{{ st.view.f.name }}</b><button type="button" class="icon-btn" :aria-label="t('lv.close')" :title="t('lv.close')" @click="closeView">✕</button></div>
        <dl class="asv-kv">
          <dt>{{ t('asv.f.type') }}</dt><dd>{{ st.view.f.mime }} · {{ size(st.view.f.size) }}</dd>
          <dt>{{ t('pff.f.by') }}</dt><dd>{{ st.view.m.by.name }}, {{ when(st.view.m.at) }}</dd>
        </dl>
        <div class="row pff-acts">
          <a class="btn" :href="fileUrl(st.view.f)" target="_blank" rel="noopener">{{ t('pff.open') }}</a>
          <template v-if="!dm && !topic">
            <span v-if="st.toProj === 'done'" class="hintline">{{ t('pch.v.done') }}</span>
            <button v-else type="button" class="btn" :disabled="st.toProj === 'busy'" :title="t('pch.v.hint')" @click="toProject">{{ t('pch.v.toproj') }}</button>
          </template>
        </div>
        <p v-if="!dm && !topic && st.toProj !== 'done'" class="hintline">{{ t('pch.v.hint') }}</p>
        <p v-if="st.toProj.startsWith('fail:')" class="err" role="alert">{{ fileErr(st.toProj.slice(5)) }}</p>
      </div>
    </div>
    <div v-if="st.msg" class="pw-chat-pad dsp-chat-err"><PlatformError :what="t(st.what || 'dsp.fail.send')" :text="st.msg" :todo="st.what === 'dsp.fail.send' ? t('dsp.send.todo') : '-'" /></div>
  </div>`,
};
