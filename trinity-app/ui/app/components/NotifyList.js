import { reactive, computed, watch } from 'vue';
import { t, I18n } from '../core/i18n.js';
import { inbox, openEntry, answerEntry, callBackEntry, takeEntry, moreInbox, meetingOf } from '../core/notify.js';
import { inBrowser } from '../core/platform.js';
import { Icon } from './Icon.js';
import Avatar from './Avatar.js';
import StateLine from './StateLine.js';

/**
 * NotifyList — the list of Mitteilungen (design trinity-design/screens/internal/mitteilungen.html), the same in the
 * bell's popover (components/NotifyBell.js, the newest few) and on the page Ich › Mitteilungen (PlatformNotes.js,
 * all, older ones on demand). Filters as chips with their count (Alle and Ungelesen always, a kind only while it has
 * entries), day groups Heute / Gestern / Diese Woche / Älter, a dot for what is unread, read ones paler.
 * A click on an entry opens what it is about and counts it read; the buttons do it right there (F4): Zusagen /
 * Vielleicht / Absagen, Zurückrufen, Antworten, Ansehen, Übernehmen and Was ist neu. Emits "went" when the person
 * is taken somewhere (the popover closes then).
 */
const FILTERS = [['all'], ['unread'], ['invite', ['invite']], ['missed', ['missed']], ['message', ['mention', 'direct', 'channel']], ['update', ['update']], ['review', ['review']]];
const BOLD = new Set(['name', 'what', 'where']);
const DAY = 864e5;

export default {
  components: { Icon, Avatar, StateLine },
  props: {
    limit: { type: Number, default: 0 },    // 0: all that are loaded, with „Ältere laden“
    label: { type: String, default: '' },   // the list's name for screen readers
  },
  emits: ['went'],
  setup(props, { emit }) {
    const st = reactive({ filter: 'all', busy: '' });
    const groupOf = f => FILTERS.find(x => x[0] === f);
    const fits = (x, f) => f === 'all' || (f === 'unread' ? !x.read : groupOf(f)[1].includes(x.event));
    const count = f => inbox.items.filter(x => fits(x, f)).length;
    const chips = computed(() => FILTERS.map(([f]) => ({ f, n: count(f) })).filter(c => c.f === 'all' || c.f === 'unread' || c.n || st.filter === c.f));
    const shown = computed(() => {
      const all = inbox.items.filter(x => fits(x, st.filter));
      return props.limit ? all.slice(0, props.limit) : all;
    });
    // day groups by the local calendar day: Heute, Gestern, the last seven days, older
    const dayOf = at => {
      const d = new Date(at), now = new Date();
      const start = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
      const ms = d.getTime();
      return ms >= start ? 'today' : ms >= start - DAY ? 'yesterday' : ms >= start - 6 * DAY ? 'week' : 'older';
    };
    // the invitations shown: their meetings' times, fetched once each (not while drawing)
    watch(shown, xs => { for (const x of xs) if (x.event === 'invite' && x.kind !== 'cancelled' && x.ref) meetingOf(x.ref.meeting); }, { immediate: true });
    const groups = computed(() => {
      const out = [];
      for (const x of shown.value) {
        const day = dayOf(x.at);
        if (!out.length || out[out.length - 1].day !== day) out.push({ day, items: [] });
        out[out.length - 1].items.push(x);
      }
      return out;
    });
    // a text with its names in bold: the placeholders are cut out and come back as their own pieces
    function pieces(key, vars) {
      const marks = Object.fromEntries(Object.keys(vars).map(k => [k, '\u0001' + k + '\u0001']));
      return t(key, marks).split('\u0001').map((p, i) => (i % 2 ? { text: String(vars[p] ?? ''), b: BOLD.has(p) } : { text: p, b: false })).filter(p => p.text);
    }
    const who = x => (x.by && x.by.name) || t('nt.someone');
    function line1(x) {
      const name = who(x), what = x.text || '', where = x.where || '';
      if (x.event === 'invite') return x.kind === 'changed' || x.kind === 'cancelled' ? pieces('nt.l.' + x.kind, { what }) : pieces('nt.l.invite', { name, what });
      if (x.event === 'update') return pieces('nt.l.update', { what, v: (x.ref && x.ref.version) || '' });
      if (x.event === 'review') return pieces('nt.l.review', { what });
      // a run of this workbench (local, agentRun) or of Internal (ref.agent, ref.results; where is the project)
      if (x.event === 'results') { const n = x.agentRun ? x.agentRun.total : Number((x.ref && x.ref.results) || 0); const agent = x.agentRun ? where : (x.ref && x.ref.agent) || where; return pieces(n ? (n === 1 ? 'nt.l.results.one' : 'nt.l.results') : 'nt.l.ran', { what: agent, n }); }
      if (x.event === 'mention' || x.event === 'channel') return pieces('nt.l.' + x.event, { name, where });
      // T-QBSY: an agent run asks, or failed (where is the agent)
      if (x.event === 'run-ask' || x.event === 'run-failed') return pieces('nt.l.' + x.event, { what: where });
      return pieces('nt.l.' + x.event, { name });
    }
    // the meeting's time (for one of a series: that one, its original start), then where and who
    function meetTime(x) {
      const ref = x.ref || {};
      const m = x.kind === 'cancelled' ? null : inbox.meetings[ref.meeting];
      if (!m) return '';
      const lang = I18n.state.lang, len = Date.parse(m.end) - Date.parse(m.start);
      const s = ref.occurrence && !isNaN(Date.parse(ref.occurrence)) && x.kind !== 'changed' ? new Date(ref.occurrence) : new Date(m.start);
      const e = new Date(s.getTime() + (len > 0 ? len : 0));
      if (isNaN(s)) return '';
      const clock = d => d.toLocaleTimeString(lang, { hour: '2-digit', minute: '2-digit' });
      return t('nt.meet.when', { day: s.toLocaleDateString(lang, { weekday: 'short', day: 'numeric', month: 'numeric' }), from: clock(s), to: clock(e) });
    }
    function line2(x) {
      const name = who(x);
      if (x.event === 'invite') return [meetTime(x), x.where, (x.kind === 'changed' || x.kind === 'cancelled') && x.by && t('nt.by', { name })].filter(Boolean).join(' · ');
      if (x.event === 'mention' || x.event === 'direct' || x.event === 'channel') return x.text ? t('nt.quote', { text: x.text }) : '';
      if (x.event === 'review') return [x.by && t(x.ref && x.ref.stewardAsk ? 'nt.by' : 'nt.l2.review', { name }), x.where].filter(Boolean).join(' · ');
      if (x.event === 'results') return [x.text, x.agentRun ? '' : x.where].filter(Boolean).join(' · ');   // the run's title, in Internal its project
      if (x.event === 'run-ask' || x.event === 'run-failed') return x.text || '';
      if (x.event === 'update' && x.local && x.community) return t('nt.l2.community', { kind: t('cmw.kind.' + x.community.kind), have: x.community.have });
      return x.where || '';
    }
    // when: „vor 12 Minuten“ in the first hour, the time today, „Gestern, 18:20“, else the day
    function when(at) {
      const d = new Date(at);
      if (isNaN(d)) return '';
      const lang = I18n.state.lang, mins = Math.round((Date.now() - d.getTime()) / 60000);
      const time = d.toLocaleTimeString(lang, { hour: '2-digit', minute: '2-digit' });
      if (mins < 60 && mins >= 0) { try { return new Intl.RelativeTimeFormat(lang, { numeric: 'auto' }).format(-mins, 'minute'); } catch { return time; } }
      const day = dayOf(at);
      if (day === 'today') return time;
      if (day === 'yesterday') return t('nt.yesterday', { time });
      return d.toLocaleDateString(lang, { weekday: 'short', day: 'numeric', month: 'numeric', ...(d.getFullYear() !== new Date().getFullYear() ? { year: 'numeric' } : {}) });
    }
    const icon = x => (x.event === 'invite' ? 'calendar' : x.event === 'missed' ? 'meet' : x.event === 'review' ? 'check' : x.event === 'update' ? 'puzzle' : x.event === 'results' || x.event === 'run-ask' || x.event === 'run-failed' ? 'nav-agents' : 'chat');
    const face = x => ['mention', 'direct', 'channel'].includes(x.event) && x.by && (x.by.id || x.by.name);
    const bad = x => x.event === 'missed' || x.event === 'run-failed' || (x.event === 'invite' && x.kind === 'cancelled');
    const asks = x => x.event === 'invite' && (!x.kind || x.kind === 'invite') && x.ref && x.ref.meeting;
    async function open(x) { if (await openEntry(x)) emit('went'); }
    async function answer(x, r) { st.busy = x.id; await answerEntry(x, r); st.busy = ''; }
    function callBack(x) { callBackEntry(x); emit('went'); }
    async function take(x) { await takeEntry(x); emit('went'); }
    const browser = inBrowser();
    // the platform did not answer (an older server without the list answers 404: then simply nothing is there)
    const down = computed(() => inbox.connected && ['unreachable', 'server'].includes(inbox.error));
    async function older() { st.busy = 'more'; await moreInbox(); st.busy = ''; }
    return { t, st, inbox, chips, groups, shown, line1, line2, when, icon, face, bad, asks, open, answer, callBack, take, browser, older, down };
  },
  template: `
  <div class="nt-list">
    <div class="nt-chips" role="group" :data-anleitung="label ? 'mitteilungen.filter' : null" :aria-label="t('nt.filter')">
      <button v-for="c in chips" :key="c.f" type="button" class="nt-chip" :aria-pressed="String(st.filter === c.f)" @click="st.filter = c.f">{{ t('nt.f.' + c.f) }}<small>{{ c.n }}</small></button>
    </div>
    <div class="nt-scroll" :data-anleitung="label ? 'mitteilungen.list' : null" :aria-label="label || null" :role="label ? 'region' : null" :aria-busy="inbox.loading ? 'true' : null">
      <StateLine v-if="!inbox.loaded" loading />
      <p v-else-if="!inbox.items.length" class="nt-empty">{{ down ? t('nt.err') : inbox.connected ? t('nt.empty.all') : t('nt.empty.off') }}</p>
      <p v-else-if="!shown.length" class="nt-empty">{{ t('nt.empty') }}</p>
      <section v-for="g in groups" :key="g.day" class="nt-group">
        <h3 class="nt-day">{{ t('nt.day.' + g.day) }}</h3>
        <ul class="nt-items">
          <li v-for="x in g.items" :key="x.id" class="nt-it" :class="{ new: !x.read }">
            <span class="nt-ic" :class="{ bad: bad(x) }" aria-hidden="true">
              <Avatar v-if="face(x)" :name="x.by.name || ''" :id="x.by.id || ''" :size="40" />
              <Icon v-else :name="icon(x)" />
            </span>
            <div class="nt-tx">
              <button type="button" class="nt-open" @click="open(x)">
                <span v-if="!x.read" class="nt-sr">{{ t('nt.unread') }}: </span>
                <span class="nt-l1"><template v-for="(p, i) in line1(x)" :key="i"><b v-if="p.b">{{ p.text }}</b><template v-else>{{ p.text }}</template></template></span>
                <span v-if="line2(x)" class="nt-l2">{{ line2(x) }}</span>
                <span class="nt-l3">{{ when(x.at) }}</span>
              </button>
              <div v-if="inbox.done[x.id]" class="nt-acts"><span class="nt-done" role="status">{{ t(inbox.done[x.id]) }}</span></div>
              <div v-else-if="asks(x)" class="nt-acts">
                <button type="button" class="btn sm primary" :disabled="st.busy === x.id" @click="answer(x, 'accepted')">{{ t('cal.rsvp.accepted') }}</button>
                <button type="button" class="btn sm" :disabled="st.busy === x.id" @click="answer(x, 'tentative')">{{ t('cal.rsvp.tentative') }}</button>
                <button type="button" class="btn sm" :disabled="st.busy === x.id" @click="answer(x, 'declined')">{{ t('cal.rsvp.declined') }}</button>
                <span v-if="inbox.failed[x.id]" class="nt-fail" role="alert">{{ t('nt.err.act') }}</span>
              </div>
              <div v-else-if="x.event === 'missed' && x.by && x.by.id" class="nt-acts"><button type="button" class="btn sm primary" @click="callBack(x)">{{ t('nt.a.call') }}</button></div>
              <div v-else-if="['mention', 'direct', 'channel'].includes(x.event)" class="nt-acts"><button type="button" class="btn sm" @click="open(x)">{{ t('nt.a.reply') }}</button></div>
              <div v-else-if="x.event === 'review'" class="nt-acts"><button type="button" class="btn sm" @click="open(x)">{{ t('pw.note.open') }}</button></div>
              <div v-else-if="x.event === 'results'" class="nt-acts"><button type="button" class="btn sm" :class="{ primary: (x.agentRun && x.agentRun.open) || (!x.agentRun && !x.read) }" @click="open(x)">{{ t('pw.note.open') }}</button></div>
              <div v-else-if="x.event === 'update'" class="nt-acts">
                <button v-if="browser && !x.local" type="button" class="btn sm primary" disabled :title="t('pfb.wbonly.take')">{{ t('nt.a.take') }}</button>
                <button v-else type="button" class="btn sm primary" @click="take(x)">{{ t('nt.a.take') }}</button>
                <button type="button" class="btn sm" @click="open(x)">{{ t('nt.a.new') }}</button>
              </div>
            </div>
          </li>
        </ul>
      </section>
      <div v-if="!limit && inbox.more && inbox.loaded" class="nt-older"><button type="button" class="link" :disabled="st.busy === 'more'" @click="older">{{ t('nt.more') }}</button></div>
    </div>
  </div>`,
};
