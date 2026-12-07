import { computed, nextTick, onBeforeUnmount, reactive, ref, watch } from 'vue';
import { t } from '../core/i18n.js';
import { api } from '../core/api.js';
import { platform } from '../core/platform.js';
import { onPlatformLive } from '../core/platform-live.js';
import { enter, call } from '../core/call.js';
import PlatformMeeting from './PlatformMeeting.js';
import Avatar from './Avatar.js';
import PlatformError from './PlatformError.js';
import StateLine from './StateLine.js';

/**
 * trinity-internal › Termine (A10; like the Teams calendar): Tag, Arbeitswoche, Woche, Monat. Meetings as blocks in the
 * hours of their day (tentative and not yet answered ones hatched), a line at now. A click on a free hour starts a new
 * meeting there; a click on a meeting shows it: who comes, the agenda, Zusagen / Vielleicht / Absagen, Beitreten from
 * ten minutes before, and for the one who invited: Bearbeiten, Absagen. "Abo-Link" brings the calendar into Outlook,
 * Google or Apple (read only there).
 */
const HOUR = 44;   // px per hour in the grid
const MIN_BLOCK = 22;   // px: the lowest a meeting is drawn (one line)
const TWO_LINES = 34;   // px: from here title and time stand below each other
const DAY = 86400000;
const startOfDay = d => { const x = new Date(d); x.setHours(0, 0, 0, 0); return x; };
const monday = d => { const x = startOfDay(d); x.setDate(x.getDate() - ((x.getDay() + 6) % 7)); return x; };
const addDays = (d, n) => { const x = new Date(d); x.setDate(x.getDate() + n); return x; };

export default {
  components: { PlatformMeeting, Avatar, PlatformError, StateLine },
  props: { projects: { type: Array, default: () => [] } },
  setup(props) {
    const st = reactive({ view: 'workweek', anchor: startOfDay(new Date()), meetings: [], me: '', error: '', loading: true, open: null, only: '', occ: null, rsvp: null, form: null, link: null, linkMsg: '', now: Date.now() });
    const mine = computed(() => props.projects.filter(p => p.here || (p.local && p.report && p.report.ok) || ['operator', 'redpill', 'bluepill'].includes(p.myRole))
      .map(p => ({ id: p.local ? 'local' : p.id, pid: p.local ? p.report.id : p.id, name: p.name })));
    const range = computed(() => {
      const a = st.anchor;
      if (st.view === 'day') return [startOfDay(a), addDays(startOfDay(a), 1), 1];
      if (st.view === 'workweek') return [monday(a), addDays(monday(a), 5), 5];
      if (st.view === 'week') return [monday(a), addDays(monday(a), 7), 7];
      const first = new Date(a.getFullYear(), a.getMonth(), 1);
      return [monday(first), addDays(monday(first), 42), 42];
    });
    const days = computed(() => Array.from({ length: range.value[2] }, (_, i) => addDays(range.value[0], i)));
    async function load() {
      const [from, to] = range.value;
      const r = await api.workMeetings(from.toISOString(), to.toISOString()).catch(() => ({ meetings: [], error: 'server' }));
      Object.assign(st, { meetings: r.meetings || [], me: r.me || st.me, error: r.error || '', loading: false });
    }
    watch(() => st.view + range.value[0].getTime(), load, { immediate: true });
    const off = onPlatformLive(n => { if (n.live === 'meeting') load(); });
    const tick = setInterval(() => { st.now = Date.now(); }, 60000);
    onBeforeUnmount(() => { off(); clearInterval(tick); });

    // a meeting asked for from outside: a notice ("Ansehen"), a chat ("Besprechung"), a profile ("Termin")
    async function openFromOutside() {
      if (platform.meeting) {
        const id = platform.meeting; platform.meeting = '';
        const r = await api.workMeeting(id).catch(() => ({}));
        if (r.meeting) { st.anchor = startOfDay(new Date(r.meeting.start)); st.open = r.meeting; }
      }
      if (platform.plan) { st.form = { meeting: null, start: null, plan: platform.plan }; platform.plan = null; }
    }
    watch(() => [platform.meeting, platform.plan], openFromOutside, { immediate: true });

    const label = computed(() => {
      const [a, b] = range.value;
      if (st.view === 'month') return st.anchor.toLocaleDateString([], { month: 'long', year: 'numeric' });
      if (st.view === 'day') return a.toLocaleDateString([], { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
      return `${a.toLocaleDateString([], { day: 'numeric', month: 'short' })} – ${addDays(b, -1).toLocaleDateString([], { day: 'numeric', month: 'short', year: 'numeric' })}`;
    });
    const step = dir => {
      const n = st.view === 'day' ? 1 : st.view === 'month' ? 0 : 7;
      if (st.view === 'month') st.anchor = new Date(st.anchor.getFullYear(), st.anchor.getMonth() + dir, 1);
      else st.anchor = addDays(st.anchor, dir * n);
    };
    const today = () => { st.anchor = startOfDay(new Date()); };
    const isToday = d => startOfDay(d).getTime() === startOfDay(new Date()).getTime();

    // the meetings of one day as blocks; overlapping ones side by side
    function blocks(d) {
      const d0 = startOfDay(d).getTime(), d1 = d0 + DAY;
      const list = st.meetings.filter(m => Date.parse(m.start) < d1 && Date.parse(m.end) > d0).sort((a, b) => a.start.localeCompare(b.start));
      const lanes = [];
      const out = list.map(m => {
        const s = Math.max(Date.parse(m.start), d0), e = Math.min(Date.parse(m.end), d1);
        // a short meeting is drawn at least MIN_BLOCK high; lanes go by what is drawn, so blocks never cover each other
        const real = (e - s) / 3600000 * HOUR - 2, shown = Math.max(MIN_BLOCK, real);
        const end = s + (shown + 2) / HOUR * 3600000;
        let lane = lanes.findIndex(x => x <= s);
        if (lane < 0) { lane = lanes.length; lanes.push(end); } else lanes[lane] = end;
        // too low for title and time below each other (they were cut in half): one line, title then time
        return { m, lane, short: real < TWO_LINES, top: (s - d0) / 3600000 * HOUR, height: shown };
      });
      const n = Math.max(1, lanes.length);
      return out.map(b => ({ ...b, style: { top: b.top + 'px', height: b.height + 'px', left: `calc(${b.lane / n * 100}% + 2px)`, width: `calc(${100 / n}% - 4px)` } }));
    }
    const monthDay = d => st.meetings.filter(m => startOfDay(new Date(m.start)).getTime() === startOfDay(d).getTime());
    const nowTop = computed(() => { const d = new Date(st.now); return (d.getHours() + d.getMinutes() / 60) * HOUR; });
    const hours = Array.from({ length: 24 }, (_, i) => i);
    const grid = ref(null);
    watch(() => [st.view, st.loading], () => nextTick(() => { if (grid.value) grid.value.scrollTop = 7 * HOUR; }), { immediate: true });
    const clock = iso => new Date(iso).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    const whenLong = m => `${new Date(m.start).toLocaleDateString([], { weekday: 'long', day: 'numeric', month: 'long' })} · ${clock(m.start)}–${clock(m.end)}`;
    const tone = m => 1 + [...String(m.project || m.organizer.id)].reduce((n, c) => (n * 31 + c.charCodeAt(0)) >>> 0, 7) % 6;
    const canJoin = m => Date.parse(m.start) - 10 * 60000 <= st.now && Date.parse(m.end) > st.now;
    const projName = id => (props.projects.find(p => p.id === id || (p.report && p.report.id === id)) || {}).name || id;

    function newAt(d, hour) { const s = new Date(d); s.setHours(hour, 0, 0, 0); st.form = { meeting: null, start: s, plan: null }; st.open = null; }
    const openMeeting = m => { st.open = m; st.only = ''; st.occ = null; st.rsvp = null; };
    // a series: change or cancel only this one (1.16) or the whole series; one asks first, like Teams
    const series = m => m && m.recurrence && m.recurrence.every !== 'none' && !!m.occurrence;
    const pad = n => String(n).padStart(2, '0');
    const hm = d => pad(d.getHours()) + ':' + pad(d.getMinutes());
    const ymd = d => d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
    function editOne(m) { const s0 = new Date(m.start), e0 = new Date(m.end); st.occ = { date: ymd(s0), from: hm(s0), to: hm(e0), msg: '', busy: false }; st.only = ''; }
    async function saveOne(m) {
      const o = st.occ, s1 = new Date(o.date + 'T' + o.from + ':00'), e1 = new Date(o.date + 'T' + o.to + ':00');
      if (!(e1 > s1)) { o.msg = t('pw.err.invalid-time'); return; }
      o.busy = true;
      const r = await api.workOccurrence(m.id, m.occurrence, { start: s1.toISOString(), end: e1.toISOString() }).catch(() => ({ ok: false }));
      o.busy = false;
      if (!r.ok) { o.msg = t('pw.err.' + (r.error || 'server')); return; }
      st.occ = null; st.open = r.meeting; load();
    }
    async function cancelOne(m) {
      const r = await api.workOccurrence(m.id, m.occurrence, { cancel: true }).catch(() => ({ ok: false }));
      if (r.ok) { st.open = null; st.only = ''; load(); }
    }
    // Zusagen / Vielleicht / Absagen (E): at a series first "Nur diesen Termin" or "Ganze Serie", and a message for who invited
    const ask = (m, response) => { st.rsvp = { response, scope: series(m) ? 'one' : 'all', text: '', busy: false, msg: '' }; st.only = ''; };
    const seriesAnswer = m => ((m.attendees || []).find(a => a.id === st.me) || {}).response || 'none';
    async function respond(m) {
      const v = st.rsvp;
      v.busy = true; v.msg = '';
      const r = await api.workRespond(m.id, v.response, v.scope === 'one' ? m.occurrence : '', v.text.trim()).catch(() => ({ ok: false }));
      v.busy = false;
      if (!r.ok) { v.msg = t('pw.err.' + (r.error || 'server')); return; }
      st.rsvp = null;
      st.open = v.scope === 'one' ? r.meeting : { ...m, ...r.meeting, start: m.start, end: m.end, occurrence: m.occurrence, mine: v.response, attendees: m.attendees.map(a => (a.id === st.me ? { id: a.id, name: a.name, required: a.required, response: v.response } : a)) };
      load();
    }
    async function cancel(m) {
      const r = await api.workCancelMeeting(m.id).catch(() => ({ ok: false }));
      if (r.ok) { st.open = null; load(); }
    }
    const edit = async m => { const r = await api.workMeeting(m.id).catch(() => ({})); st.form = { meeting: r.meeting || m, start: null, plan: null }; st.open = null; };
    const join = m => enter({ meeting: m.id, name: m.title });
    const done = m => { st.form = null; st.anchor = startOfDay(new Date(m.start)); load(); };
    async function showLink(renew = false) {
      const r = await api.workCalendarLink(renew).catch(() => ({ ok: false }));
      st.link = r.ok ? r.url : null; st.linkMsg = r.ok ? '' : t('pw.err.' + (r.error || 'server'));
      if (!r.ok) st.link = '';
    }
    async function copyLink() { try { await navigator.clipboard.writeText(st.link); st.linkMsg = t('cal.link.copied'); } catch { st.linkMsg = t('copy.fail'); } }
    return { t, st, series, ask, seriesAnswer, editOne, saveOne, cancelOne, mine, days, label, step, today, isToday, blocks, monthDay, nowTop, hours, grid, HOUR, clock, whenLong, tone, canJoin, projName, newAt, openMeeting, respond, cancel, edit, join, done, showLink, copyLink, call };
  },
  template: `
  <section class="cal">
    <div class="cal-bar">
      <span class="cal-nav"><button type="button" class="btn sm" data-anleitung="termine.today" @click="today">{{ t('cal.today') }}</button>
        <button type="button" class="btn sm" :aria-label="t('cal.prev')" @click="step(-1)">‹</button><button type="button" class="btn sm" :aria-label="t('cal.next')" @click="step(1)">›</button>
        <b>{{ label }}</b></span>
      <span class="cal-right">
        <span class="seg" role="radiogroup" data-anleitung="termine.view" :aria-label="t('dsp.cal.view')"><button v-for="v in ['day', 'workweek', 'week', 'month']" :key="v" type="button" role="radio" :aria-checked="String(st.view === v)" @click="st.view = v">{{ t('cal.view.' + v) }}</button></span>
        <button type="button" class="btn sm" data-anleitung="termine.link" @click="st.link === null ? showLink() : (st.link = null)">{{ t('cal.link') }}</button>
        <button type="button" class="btn primary sm" data-anleitung="termine.new" @click="st.form = { meeting: null, start: null, plan: null }; st.open = null">+ {{ t('dsp.cal.new') }}</button>
      </span>
    </div>
    <div v-if="st.link !== null" class="cal-link">
      <span><b>{{ t('cal.link.h') }}</b><small>{{ t('cal.link.how') }}</small></span>
      <code v-if="st.link" class="cal-url">{{ st.link }}</code>
      <span class="cal-row"><button v-if="st.link" type="button" class="btn sm" @click="copyLink">{{ t('cal.link.copy') }}</button><button type="button" class="link" @click="showLink(true)">{{ t('cal.link.renew') }}</button></span>
      <PlatformError v-if="st.linkMsg" :what="t('dsp.fail.link')" :text="st.linkMsg" />
    </div>
    <PlatformError v-if="st.error" :what="t('dsp.load.cal')" :text="t('pw.err.' + st.error)" :todo="t('cal.why')" />

    <PlatformMeeting v-if="st.form" :key="st.form.meeting ? st.form.meeting.id : 'new'" :meeting="st.form.meeting" :start="st.form.start" :plan="st.form.plan" :projects="mine" :me="st.me" @done="done" @close="st.form = null" />

    <div v-if="st.open" class="cal-open" role="dialog" :aria-label="st.open.title">
      <div class="cal-open-h"><span class="cal-dot" :class="'pfx-k' + tone(st.open)"></span><span><b>{{ st.open.title }}</b><small>{{ whenLong(st.open) }}<template v-if="st.open.recurrence.every !== 'none'"> · {{ t('cal.every.' + st.open.recurrence.every) }}</template><template v-if="st.open.moved"> · {{ t('cal.moved') }}</template></small></span>
        <button type="button" class="link" @click="st.open = null">{{ t('pw.close') }}</button></div>
      <div class="cal-open-b">
        <div class="cal-who">
          <span class="cal-att org"><Avatar :name="st.open.organizer.name" :id="st.open.organizer.id" :size="20" />{{ st.open.organizer.name }}<small>{{ t('cal.organizer') }}</small></span>
          <span v-for="a in st.open.attendees" :key="a.id" class="cal-att" :class="a.answer || a.response"><Avatar :name="a.name" :id="a.id" :size="20" />{{ a.name }}<small>{{ t('cal.resp.' + (a.answer || a.response)) }}<template v-if="a.answer"> · {{ t('plat.rsvp1.one') }}</template>{{ a.required ? '' : ' · ' + t('cal.f.opt') }}</small></span>
        </div>
        <p v-if="st.open.project" class="hint">{{ projName(st.open.project) }}<template v-if="st.open.channel"> › {{ st.open.channel }}</template><template v-if="st.open.task"> · {{ st.open.task }}</template></p>
        <p v-if="st.open.agenda" class="cal-agenda">{{ st.open.agenda }}</p>
      </div>
      <div class="cal-row">
        <button v-if="canJoin(st.open) && !call.open" type="button" class="btn primary" @click="join(st.open)">{{ t('cal.join') }}</button>
        <template v-if="st.open.mine !== 'organizer'">
          <button v-for="r in ['accepted', 'tentative', 'declined']" :key="r" type="button" class="btn" :aria-pressed="String(st.rsvp ? st.rsvp.response === r : st.open.mine === r)" :class="{ on: st.rsvp ? st.rsvp.response === r : st.open.mine === r }" @click="ask(st.open, r)">{{ t('cal.rsvp.' + r) }}</button>
        </template>
        <template v-else-if="st.only"><span class="hint">{{ t(st.only === 'edit' ? 'cal.only.edit' : 'cal.only.cancel') }}</span>
          <button type="button" class="btn" @click="st.only === 'edit' ? editOne(st.open) : cancelOne(st.open)">{{ t('cal.only.one') }}</button>
          <button type="button" class="btn" @click="st.only === 'edit' ? edit(st.open) : cancel(st.open)">{{ t('cal.only.all') }}</button>
          <button type="button" class="link" @click="st.only = ''">{{ t('tf.remove.no') }}</button></template>
        <template v-else-if="!st.occ"><button type="button" class="btn" @click="series(st.open) ? st.only = 'edit' : edit(st.open)">{{ t('cal.edit') }}</button><button type="button" class="btn" @click="series(st.open) ? st.only = 'cancel' : cancel(st.open)">{{ t('cal.cancel') }}</button></template>
      </div>
      <form v-if="st.rsvp && st.open.mine !== 'organizer'" class="cal-rsvp" @submit.prevent="respond(st.open)">
        <template v-if="series(st.open)">
          <label class="cal-tog"><input v-model="st.rsvp.scope" type="radio" value="one"> {{ t('cal.only.one') }}<small v-if="seriesAnswer(st.open) !== 'none'" class="hint">{{ t('plat.rsvp1.keeps.' + seriesAnswer(st.open)) }}</small></label>
          <label class="cal-tog"><input v-model="st.rsvp.scope" type="radio" value="all"> {{ t('cal.only.all') }}</label>
        </template>
        <label class="cal-l">{{ t('plat.rsvp1.msg', { name: st.open.organizer.name }) }}<input v-model="st.rsvp.text" class="inp" type="text" maxlength="1000"></label>
        <PlatformError v-if="st.rsvp.msg" :what="t('dsp.fail.rsvp')" :text="st.rsvp.msg" />
        <span class="cal-row dsp-acts"><button type="button" class="btn" @click="st.rsvp = null">{{ t('ds.cancel') }}</button><button type="submit" class="btn primary" :disabled="st.rsvp.busy">{{ t('plat.rsvp1.send') }}</button></span>
      </form>
      <form v-if="st.occ" class="cal-when" @submit.prevent="saveOne(st.open)">
        <label class="cal-l">{{ t('cal.f.date') }}<input v-model="st.occ.date" class="inp" type="date" required></label>
        <label class="cal-l">{{ t('cal.f.from') }}<input v-model="st.occ.from" class="inp" type="time" step="900" required></label>
        <label class="cal-l">{{ t('cal.f.to') }}<input v-model="st.occ.to" class="inp" type="time" step="900" required></label>
        <PlatformError v-if="st.occ.msg" :what="t('dsp.fail.move.meeting')" :text="st.occ.msg" />
        <span class="cal-row dsp-acts"><button type="button" class="btn" @click="st.occ = null">{{ t('ds.cancel') }}</button><button type="submit" class="btn primary" :disabled="st.occ.busy">{{ t('cal.f.save') }}</button></span>
      </form>
    </div>

    <StateLine v-if="st.loading" loading />
    <div v-else-if="st.view !== 'month'" ref="grid" class="cal-grid" data-anleitung="termine.grid" :style="{ '--n': days.length }">
      <div class="cal-head"><span></span><span v-for="d in days" :key="d.getTime()" class="cal-dh" :class="{ today: isToday(d) }"><b>{{ d.getDate() }}</b>{{ d.toLocaleDateString([], { weekday: 'short' }) }}</span></div>
      <div class="cal-body" :style="{ height: 24 * HOUR + 'px' }">
        <div class="cal-hours"><span v-for="h in hours" :key="h" :style="{ top: h * HOUR + 'px' }">{{ String(h).padStart(2, '0') }}:00</span></div>
        <div v-for="d in days" :key="'c' + d.getTime()" class="cal-col" :class="{ today: isToday(d) }">
          <button v-for="h in hours" :key="h" type="button" class="cal-slot" :style="{ top: h * HOUR + 'px', height: HOUR + 'px' }" :aria-label="t('dsp.cal.new.at', { time: String(h).padStart(2, '0') + ':00' })" @click="newAt(d, h)"></button>
          <button v-for="b in blocks(d)" :key="b.m.id + b.m.start" type="button" class="cal-bk" :class="['pfx-k' + tone(b.m), { short: b.short, tent: b.m.mine === 'tentative' || b.m.mine === 'none', declined: b.m.mine === 'declined', on: st.open && st.open.id === b.m.id && st.open.start === b.m.start }]" :style="b.style" @click.stop="openMeeting(b.m)">
            <b>{{ b.m.title }}</b><small>{{ clock(b.m.start) }}–{{ clock(b.m.end) }}<template v-if="b.m.project"> · {{ projName(b.m.project) }}</template></small>
            <span v-if="canJoin(b.m) && !call.open" class="cal-join" @click.stop="join(b.m)">{{ t('cal.join') }}</span>
          </button>
          <span v-if="isToday(d)" class="cal-now" :style="{ top: nowTop + 'px' }"></span>
        </div>
      </div>
    </div>
    <div v-else class="cal-month" data-anleitung="termine.grid">
      <span v-for="w in ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun']" :key="w" class="cal-mh">{{ t('cal.wd.' + w) }}</span>
      <div v-for="d in days" :key="d.getTime()" class="cal-md" :class="{ today: isToday(d), other: d.getMonth() !== st.anchor.getMonth() }" @click="st.view = 'day'; st.anchor = d">
        <b>{{ d.getDate() }}</b>
        <button v-for="m in monthDay(d).slice(0, 3)" :key="m.id + m.start" type="button" class="cal-mm" :class="['pfx-k' + tone(m), { declined: m.mine === 'declined' }]" @click.stop="openMeeting(m)">{{ clock(m.start) }} {{ m.title }}</button>
        <small v-if="monthDay(d).length > 3">{{ t('cal.more', { n: monthDay(d).length - 3 }) }}</small>
      </div>
    </div>
  </section>`,
};
