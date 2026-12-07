import { Icon } from './Icon.js';
import { computed, onBeforeUnmount, reactive, watch } from 'vue';
import { t } from '../core/i18n.js';
import { api } from '../core/api.js';
import { platform } from '../core/platform.js';
import { onPlatformLive } from '../core/platform-live.js';
import { enter, call } from '../core/call.js';
import PlatformChat from './PlatformChat.js';
import Avatar from './Avatar.js';
import PlatformError from './PlatformError.js';
import { unread, watchUnread } from '../core/unread.js';
import { initials as peopleInitials, tone as peopleTone } from '../core/people.js';

/**
 * trinity-internal › Chat: every conversation in one place (design entwicklung/design/kommunikation-v1.html "Ein Ort
 * für alle Gespräche"). Left the projects one belongs to with their channels (a running room shows as "n im Raum"),
 * then the direct chats; right the open conversation. New: a channel (team), a direct chat with people.
 * Unread counts come from the server (core/unread.js, 1.16): the same after a reload and in every window; "@" when a
 * message names me.
 * Reden C: between them the topics one follows ("Themen"), each with its channel (Thema folgen in Entdecken).
 * T-8945 (design entwicklung/design/chat-teams.html): the list looks like a chat app's — per conversation a picture,
 * the name, the time and its last message as a line; unread in bold with a number. Filters (Alle, Ungelesen, Kanäle,
 * Direkt) and „Angeheftet“ on top (pinned per person in this browser); then the newest direct chats and topics, then
 * each project with its channels.
 */
const PINS = 'trinity-chat-pins-v1';
const loadPins = () => { try { const v = JSON.parse(localStorage.getItem(PINS) || '[]'); return Array.isArray(v) ? v : []; } catch { return []; } };
const savePins = v => { try { localStorage.setItem(PINS, JSON.stringify(v)); } catch { /* no storage */ } };
export default {
  components: { Icon, PlatformChat, Avatar, PlatformError },
  props: { projects: { type: Array, default: () => [] }, q: { type: String, default: '' } },
  setup(props) {
    watchUnread();
    const st = reactive({ channels: {}, calls: {}, direct: [], me: '', error: '', mayCreate: {}, topics: [],
      newCh: { project: '', name: '', busy: false, msg: '' }, newDm: { open: false, q: '', all: [], picked: [], msg: '' }, show: 'all', pins: loadPins() });
    // the projects one is in: this one (as it reports itself) and those with a place in the team
    const mine = computed(() => props.projects.filter(p => p.here || (p.local && p.report && p.report.ok) || ['operator', 'redpill', 'bluepill'].includes(p.myRole))
      .map(p => ({ id: p.local ? 'local' : p.id, pid: p.local ? p.report.id : p.id, name: p.name })));
    async function load() {
      for (const p of mine.value) {
        api.workChannels(p.id).then(r => { st.channels = { ...st.channels, [p.pid]: r.channels || [] }; st.mayCreate = { ...st.mayCreate, [p.pid]: !!r.mayCreate }; }).catch(() => {});
        api.workCalls(p.id).then(r => { st.calls = { ...st.calls, [p.pid]: r.calls || [] }; }).catch(() => {});
      }
      loadTopics();
      const d = await api.workDirect().catch(() => ({ chats: [] }));
      Object.assign(st, { direct: d.chats || [], me: d.me || '', error: d.error || '' });
      if (!platform.conv && mine.value[0]) platform.conv = { id: mine.value[0].id, pid: mine.value[0].pid, channel: 'allgemein' };
    }
    watch(() => mine.value.map(p => p.pid).join(), load, { immediate: true });
    async function loadTopics() { const r = await api.redenTopics().catch(() => ({ channels: [] })); st.topics = r.channels || []; }
    const keyOf = c => (c.dm ? 'd:' + c.dm : c.topic ? 't:' + c.topic : 'p:' + c.pid + '#' + (c.channel || 'allgemein'));
    const isOpen = c => platform.conv && keyOf(platform.conv) === keyOf(c);
    const off = onPlatformLive(n => {
      if (n.live === 'chat' && n.message) {
        if (n.message.dm) {
          const d = st.direct.find(x => x.id === n.message.dm);
          if (d) { d.last = n.message; d.at = n.message.at; st.direct = [...st.direct].sort((a, b) => String(b.at).localeCompare(String(a.at))); }
          else api.workDirect().then(r => { st.direct = r.chats || []; }).catch(() => {});
        }
      }
      if (n.live === 'topics') loadTopics();
      if (n.live === 'chat' && n.message && n.message.topic && !st.topics.some(x => x.topic === n.message.topic)) loadTopics();
      if (n.live === 'channels') { const p = mine.value.find(x => x.pid === n.project); if (p) api.workChannels(p.id).then(r => { st.channels = { ...st.channels, [p.pid]: r.channels || [] }; }); }
      if (n.live === 'call' && n.project) { const p = mine.value.find(x => x.pid === n.project); if (p) api.workCalls(p.id).then(r => { st.calls = { ...st.calls, [p.pid]: r.calls || [] }; }); }
    });
    onBeforeUnmount(off);

    const open = c => { platform.conv = c; };
    const un = k => unread.by[k] || null;
    const inRoom = (pid, ch) => ((st.calls[pid] || []).find(c => (c.channel || 'allgemein') === ch) || { people: [] }).people.length;
    const others = d => d.people.filter(p => p.id !== st.me);
    const dmName = d => others(d).map(p => p.name).join(', ') || t('pw.dm.self');
    const initials = peopleInitials;
    const tone = peopleTone;
    const cur = computed(() => {
      const c = platform.conv;
      if (!c) return null;
      if (c.dm) { const d = st.direct.find(x => x.id === c.dm); return d ? { dm: d.id, people: others(d) } : null; }
      if (c.topic) return { topic: c.topic };
      const p = mine.value.find(x => x.pid === c.pid || x.id === c.id);
      if (!p) return null;
      const chs = st.channels[p.pid] || [];
      const chn = chs.find(x => x.id === (c.channel || 'allgemein'));
      return { id: p.id, name: p.name, channel: c.channel || 'allgemein', channelName: chn ? chn.name : c.channel };
    });

    // a new channel in a project
    async function addChannel(p) {
      const n = st.newCh;
      if (n.project !== p.pid) { Object.assign(n, { project: p.pid, name: '', msg: '' }); return; }
      if (!n.name.trim()) return;
      n.busy = true; n.msg = '';
      const r = await api.workChannel(p.id, n.name.trim()).catch(() => ({ ok: false }));
      n.busy = false;
      if (!r.ok) { n.msg = t('pw.err.' + (r.error || 'server')); return; }
      st.channels = { ...st.channels, [p.pid]: [...(st.channels[p.pid] || []), r.channel] };
      Object.assign(n, { project: '', name: '' });
      open({ id: p.id, pid: p.pid, channel: r.channel.id });
    }
    // a new direct chat: pick people
    async function newDirect() {
      const n = st.newDm;
      n.open = !n.open; n.q = ''; n.picked = []; n.msg = '';
      if (n.open && !n.all.length) { try { n.all = (await api.platformPeople()).people || []; } catch { n.all = []; } }
    }
    const candidates = computed(() => {
      const q = st.newDm.q.trim().toLowerCase();
      return st.newDm.all.filter(p => p.id !== st.me && !st.newDm.picked.some(x => x.id === p.id) && (!q || p.name.toLowerCase().includes(q))).slice(0, 8);
    });
    async function startDirect(callToo = false) {
      const n = st.newDm;
      if (!n.picked.length) return;
      const r = await api.workDOpen(n.picked.map(p => p.id)).catch(() => ({ ok: false }));
      if (!r.ok) { n.msg = t('pw.err.' + (r.error || 'server')); return; }
      if (!st.direct.some(x => x.id === r.chat.id)) st.direct = [r.chat, ...st.direct];
      const names = n.picked.map(p => p.name).join(', ');
      const ids = n.picked.map(p => p.id);
      Object.assign(n, { open: false, picked: [], q: '' });
      open({ dm: r.chat.id });
      if (callToo && !call.open) enter({ people: ids, name: names });
    }
    const topicName = x => String(x).split('/').join(' › ');
    // the search in the head filters the list on the left (projects, channels, topics, direct chats); the tab stays
    const qq = computed(() => props.q.trim().toLowerCase());
    const has = (...xs) => !qq.value || xs.join(' ').toLowerCase().includes(qq.value);
    const chansOf = p => (st.channels[p.pid] || [{ id: 'allgemein', name: 'allgemein' }]).filter(c => has(p.name, c.name));
    const shownMine = computed(() => mine.value.filter(p => chansOf(p).length));
    const shownTopics = computed(() => st.topics.filter(c => has(topicName(c.topic))));
    const shownDirect = computed(() => st.direct.filter(d => has(dmName(d))));
    // a direct chat with one person shows that person's face, a group its own
    const dmFace = d => { const o = others(d); return o.length === 1 ? o[0].id : d.id; };
    // ── the list (T-8945) ──
    const lastText = m => (!m ? '' : m.kind === 'text' ? (m.text || (m.item ? t('pw.inbox.card', { name: String(m.item).split('/')[1] || m.item }) : '')) : t('pw.inbox.kind.' + m.kind));
    const preview = (m, group) => { const x = lastText(m); if (!m || !x) return ''; return m.by && m.by.id === st.me ? t('pw.inbox.you', { text: x }) : group && m.by ? m.by.name + ': ' + x : x; };
    const when = iso => {
      const d = new Date(iso); if (!iso || isNaN(d)) return '';
      const now = new Date();
      if (d.toDateString() === now.toDateString()) return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
      return now - d < 6 * 864e5 ? d.toLocaleDateString([], { weekday: 'short' }) : d.toLocaleDateString([], { day: '2-digit', month: '2-digit' });
    };
    const rowsDm = computed(() => shownDirect.value.map(d => ({ key: 'd:' + d.id, conv: { dm: d.id }, name: dmName(d), face: dmFace(d), last: d.last, at: (d.last && d.last.at) || d.at, line: preview(d.last, others(d).length > 1) })));
    const rowsTopic = computed(() => shownTopics.value.map(c => ({ key: 't:' + c.topic, conv: { topic: c.topic }, name: topicName(c.topic), face: c.topic, last: c.last, at: (c.last && c.last.at) || c.at || '', line: preview(c.last, true) })));
    const rowsChan = computed(() => shownMine.value.flatMap(p => chansOf(p).map(c => ({ key: 'p:' + p.pid + '#' + c.id, conv: { id: p.id, pid: p.pid, channel: c.id }, name: p.name + ' › # ' + c.name, short: c.name, project: p, face: p.pid, isProject: true, last: c.last, at: (c.last && c.last.at) || '', line: preview(c.last, true), room: inRoom(p.pid, c.id) }))));
    const byTime = list => [...list].sort((a, b) => String(b.at || '').localeCompare(String(a.at || '')));
    const all = computed(() => [...rowsDm.value, ...rowsTopic.value, ...rowsChan.value]);
    const pinned = computed(() => st.pins.map(k => all.value.find(r => r.key === k)).filter(Boolean));
    const recent = computed(() => byTime([...rowsDm.value, ...rowsTopic.value]).filter(r => !st.pins.includes(r.key)));
    const flat = computed(() => byTime(st.show === 'unread' ? all.value.filter(r => un(r.key)) : st.show === 'direct' ? rowsDm.value : [...rowsTopic.value, ...rowsChan.value]));
    const unreadN = computed(() => all.value.filter(r => un(r.key)).length);
    const pin = r => { st.pins = st.pins.includes(r.key) ? st.pins.filter(k => k !== r.key) : [r.key, ...st.pins]; savePins(st.pins); };
    const pinnedKey = k => st.pins.includes(k);
    return { lastText, preview, when, rowsDm, rowsTopic, rowsChan, pinned, recent, flat, unreadN, pin, pinnedKey, t, st, platform, mine, chansOf, shownMine, shownTopics, shownDirect, dmFace, open, un, isOpen, inRoom, others, dmName, initials, tone, cur, addChannel, newDirect, candidates, startDirect, keyOf, call, topicName };
  },
  template: `
  <section class="pw-inbox">
    <nav class="pw-list tc-side" :aria-label="t('pf.tab.chat')">
      <div class="tc-top"><button type="button" class="tc-ib" data-anleitung="chat.newdm" :aria-expanded="String(st.newDm.open)" :aria-label="t('dsp.dm.new')" :title="t('dsp.dm.new')" @click="newDirect"><Icon name="edit" /></button></div>
      <div class="me-chips tc-chips"><span class="me-chipset" role="group" data-anleitung="chat.filter" :aria-label="t('pw.inbox.filter')">
        <button v-for="k in ['all', 'unread', 'channels', 'direct']" :key="k" class="chip" type="button" :aria-pressed="String(st.show === k)" @click="st.show = k">{{ t('pw.inbox.f.' + k) }}<i v-if="k === 'unread' && unreadN"> {{ unreadN }}</i></button>
      </span></div>
      <div v-if="st.newDm.open" class="pw-add pw-pad">
        <span v-if="st.newDm.picked.length" class="pw-picked"><span v-for="p in st.newDm.picked" :key="p.id">{{ p.name }} <button type="button" class="link" :aria-label="t('pw.dm.remove', { name: p.name })" @click="st.newDm.picked = st.newDm.picked.filter(x => x.id !== p.id)">✕</button></span></span>
        <input v-model="st.newDm.q" class="inp" type="search" :placeholder="t('pw.call.add.ph')" :aria-label="t('pw.call.add.ph')" v-focus>
        <button v-for="p in candidates" :key="p.id" type="button" class="pw-add-p" @click="st.newDm.picked.push(p); st.newDm.q = ''"><Avatar :name="p.name" :id="p.id" />{{ p.name }}</button>
        <span class="pw-row"><button type="button" class="btn sm primary" :disabled="!st.newDm.picked.length" @click="startDirect(false)">{{ t('pw.dm.write') }}</button><button type="button" class="btn sm" :disabled="!st.newDm.picked.length || call.open" @click="startDirect(true)">{{ t('pw.call.call') }}</button></span>
        <PlatformError v-if="st.newDm.msg" :what="t('dsp.fail.dm')" :text="st.newDm.msg" todo="-" />
      </div>
      <div v-if="st.error && !st.newDm.open" class="pw-pad"><PlatformError :what="t('dsp.load.direct')" :text="t('pw.err.' + st.error)" :todo="st.error === 'not-connected' ? '-' : ''" /></div>
      <div class="tc-list">
        <template v-if="st.show === 'all'">
          <template v-if="pinned.length"><div class="tc-sec">{{ t('pw.inbox.pinned') }}</div>
            <template v-for="r in pinned" :key="'pin' + r.key"><div class="tc-rowwrap"><button type="button" class="tc-row" :class="{ on: isOpen(r.conv), unread: un(r.key) }" @click="open(r.conv)">
          <span class="tc-av"><Avatar :name="r.name" :id="r.face" :project="!!r.isProject" /></span>
          <span class="tc-nm">{{ r.name }}</span><span class="tc-tm">{{ when(r.at) }}</span>
          <span class="tc-pv">{{ r.room ? t('pw.inbox.inroom', { n: r.room }) : r.line }}</span>
          <span v-if="un(r.key)" class="tc-n" :class="{ at: un(r.key).mention }">{{ un(r.key).mention ? '@ ' : '' }}{{ un(r.key).count }}</span>
        </button><button type="button" class="tc-pin" :class="{ on: pinnedKey(r.key) }" :aria-pressed="String(pinnedKey(r.key))" :aria-label="t(pinnedKey(r.key) ? 'pw.inbox.unpin' : 'pw.inbox.pin', { name: r.name })" :title="t(pinnedKey(r.key) ? 'pw.inbox.unpin' : 'pw.inbox.pin', { name: r.name })" @click="pin(r)"><Icon name="pin" /></button></div></template></template>
          <div class="tc-sec" data-anleitung="chat.recent">{{ t('pw.inbox.recent') }}</div>
          <p v-if="!recent.length" class="hint pw-pad">{{ t('pw.inbox.nodirect') }}</p>
          <template v-for="r in recent" :key="r.key"><div class="tc-rowwrap"><button type="button" class="tc-row" :class="{ on: isOpen(r.conv), unread: un(r.key) }" @click="open(r.conv)">
          <span class="tc-av"><Avatar :name="r.name" :id="r.face" :project="!!r.isProject" /></span>
          <span class="tc-nm">{{ r.name }}</span><span class="tc-tm">{{ when(r.at) }}</span>
          <span class="tc-pv">{{ r.room ? t('pw.inbox.inroom', { n: r.room }) : r.line }}</span>
          <span v-if="un(r.key)" class="tc-n" :class="{ at: un(r.key).mention }">{{ un(r.key).mention ? '@ ' : '' }}{{ un(r.key).count }}</span>
        </button><button type="button" class="tc-pin" :class="{ on: pinnedKey(r.key) }" :aria-pressed="String(pinnedKey(r.key))" :aria-label="t(pinnedKey(r.key) ? 'pw.inbox.unpin' : 'pw.inbox.pin', { name: r.name })" :title="t(pinnedKey(r.key) ? 'pw.inbox.unpin' : 'pw.inbox.pin', { name: r.name })" @click="pin(r)"><Icon name="pin" /></button></div></template>
          <div class="tc-sec" data-anleitung="chat.projects">{{ t('pw.inbox.projects') }}</div>
          <p v-if="!mine.length" class="hint pw-pad">{{ t('pw.inbox.noprojects') }}</p>
          <template v-for="p in shownMine" :key="p.pid">
            <div class="tc-proj"><Avatar :name="p.name" :id="p.pid" project /><b>{{ p.name }}</b></div>
            <template v-for="r in rowsChan.filter(x => x.project.pid === p.pid && !pinnedKey(x.key))" :key="r.key">
              <div class="tc-rowwrap"><button type="button" class="tc-ch" :class="{ on: isOpen(r.conv), unread: un(r.key) }" @click="open(r.conv)"><span class="h">#</span><span class="nm">{{ r.short }}</span>
                <span v-if="r.room" class="pw-room"><i></i>{{ t('pw.inbox.inroom', { n: r.room }) }}</span>
                <span v-else-if="un(r.key)" class="tc-n" :class="{ at: un(r.key).mention }">{{ un(r.key).mention ? '@ ' : '' }}{{ un(r.key).count }}</span></button><button type="button" class="tc-pin" aria-pressed="false" :aria-label="t('pw.inbox.pin', { name: r.name })" :title="t('pw.inbox.pin', { name: r.name })" @click="pin(r)"><Icon name="pin" /></button></div>
            </template>
            <form v-if="st.newCh.project === p.pid" class="pw-newch" @submit.prevent="addChannel(p)">
              <input v-model="st.newCh.name" class="inp" maxlength="60" :placeholder="t('pw.ch.ph')" :aria-label="t('pw.ch.ph')" v-focus>
              <button class="btn sm primary" type="submit" :disabled="!st.newCh.name.trim() || st.newCh.busy">{{ t('pw.ch.add') }}</button>
              <PlatformError v-if="st.newCh.msg" :what="t('dsp.fail.channel')" :text="st.newCh.msg" todo="-" />
            </form>
            <button v-else-if="st.mayCreate[p.pid]" type="button" class="tc-ch add" @click="addChannel(p)"><span class="h">+</span><span class="nm">{{ t('pw.ch.new') }}</span></button>
          </template>
        </template>
        <template v-else>
          <p v-if="!flat.length" class="hint pw-pad">{{ t('pw.inbox.none.' + st.show) }}</p>
          <template v-for="r in flat" :key="r.key"><div class="tc-rowwrap"><button type="button" class="tc-row" :class="{ on: isOpen(r.conv), unread: un(r.key) }" @click="open(r.conv)">
          <span class="tc-av"><Avatar :name="r.name" :id="r.face" :project="!!r.isProject" /></span>
          <span class="tc-nm">{{ r.name }}</span><span class="tc-tm">{{ when(r.at) }}</span>
          <span class="tc-pv">{{ r.room ? t('pw.inbox.inroom', { n: r.room }) : r.line }}</span>
          <span v-if="un(r.key)" class="tc-n" :class="{ at: un(r.key).mention }">{{ un(r.key).mention ? '@ ' : '' }}{{ un(r.key).count }}</span>
        </button><button type="button" class="tc-pin" :class="{ on: pinnedKey(r.key) }" :aria-pressed="String(pinnedKey(r.key))" :aria-label="t(pinnedKey(r.key) ? 'pw.inbox.unpin' : 'pw.inbox.pin', { name: r.name })" :title="t(pinnedKey(r.key) ? 'pw.inbox.unpin' : 'pw.inbox.pin', { name: r.name })" @click="pin(r)"><Icon name="pin" /></button></div></template>
        </template>
      </div>
    </nav>
    <div class="pw-pane" data-anleitung="chat.conversation">
      <PlatformChat v-if="cur && cur.dm" :key="'d' + cur.dm" :dm="cur.dm" :people="cur.people" />
      <PlatformChat v-else-if="cur && cur.topic" :key="'t' + cur.topic" :topic="cur.topic" />
      <PlatformChat v-else-if="cur" :key="cur.id + cur.channel" tabs :id="cur.id" :name="cur.name" :channel="cur.channel" :channel-name="cur.channelName" />
      <p v-else class="p pw-pad">{{ t('pw.inbox.pick') }}</p>
    </div>
  </section>`,
};
