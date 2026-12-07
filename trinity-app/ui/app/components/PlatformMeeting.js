import { computed, reactive, watch } from 'vue';
import { t } from '../core/i18n.js';
import { api } from '../core/api.js';
import Avatar from './Avatar.js';
import PlatformError from './PlatformError.js';
import { useUnsaved } from '../core/leave.js';

/**
 * A new meeting or a change to one (A10; design entwicklung/design/kommunikation-v1.html "Termine", like a Teams
 * meeting): title, who (required or optional, with their free and busy times that day), when, how it repeats, in which
 * project and channel, about which task, the agenda. "Einladen" sends it; the invited get it live and in their calendar.
 */
const pad = n => String(n).padStart(2, '0');
const dateOf = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const timeOf = d => `${pad(d.getHours())}:${pad(d.getMinutes())}`;
const at = (date, time) => new Date(`${date}T${time}:00`);

export default {
  components: { Avatar, PlatformError },
  props: {
    meeting: { type: Object, default: null },     // to change; null = new
    start: { type: Object, default: null },       // a Date to start at (a click in the calendar)
    plan: { type: Object, default: null },        // { project, channel } or { attendees: [ids] }
    projects: { type: Array, default: () => [] }, // [{ id, pid, name }] the projects one is in
    me: { type: String, default: '' },
  },
  emits: ['done', 'close'],
  setup(props, { emit }) {
    const m = props.meeting;
    // a new one: the next half hour, late in the evening tomorrow at nine
    const s0 = m ? new Date(m.start) : (props.start || (() => { const d = new Date(); d.setMinutes(d.getMinutes() < 30 ? 30 : 60, 0, 0); if (d.getHours() >= 22 || d.getHours() < 7) { if (d.getHours() >= 22) d.setDate(d.getDate() + 1); d.setHours(9, 0, 0, 0); } return d; })());
    const e0 = m ? new Date(m.end) : new Date(s0.getTime() + 30 * 60000);
    const f = reactive({
      title: m ? m.title : '', date: dateOf(s0), from: timeOf(s0), to: timeOf(e0),
      every: m ? m.recurrence.every : 'none', until: m && m.recurrence.until ? m.recurrence.until : '',
      people: m ? m.attendees.map(a => ({ id: a.id, name: a.name, required: a.required })) : [],
      project: m ? (m.project || '') : (props.plan && props.plan.project) || '', channel: m ? (m.channel || '') : (props.plan && props.plan.channel) || '',
      task: m ? (m.task || '') : '', agenda: m ? (m.agenda || '') : '', post: !m,
      q: '', all: [], channels: [], busy: {}, saving: false, msg: '',
    });
    // a changed form says so (design standard D): leaving the calendar asks first; Abbrechen discards on purpose
    const snap = () => JSON.stringify([f.title, f.date, f.from, f.to, f.every, f.until, f.task, f.agenda, f.project, m ? f.people.map(p => p.id + p.required) : []]);
    const first = snap();
    useUnsaved(() => !f.saving && snap() !== first);
    api.platformPeople().then(r => {
      f.all = r.people || [];
      if (props.plan && props.plan.attendees) for (const id of props.plan.attendees) { const p = f.all.find(x => x.id === id); if (p && !f.people.some(x => x.id === id)) f.people.push({ id, name: p.name, required: true }); }
    }).catch(() => {});
    const proj = computed(() => props.projects.find(p => p.pid === f.project) || null);
    watch(() => f.project, async () => {
      f.channels = [];
      if (!proj.value) { f.channel = ''; return; }
      const r = await api.workChannels(proj.value.id).catch(() => ({ channels: [] }));
      f.channels = r.channels || [];
      if (f.channel && !f.channels.some(c => c.id === f.channel)) f.channel = '';
    }, { immediate: true });
    const candidates = computed(() => {
      const q = f.q.trim().toLowerCase();
      return f.all.filter(p => p.id !== props.me && !f.people.some(x => x.id === p.id) && (!q || p.name.toLowerCase().includes(q))).slice(0, 6);
    });
    // free and busy of everyone that day, 7 to 20 o'clock
    const DAY0 = 7, DAY1 = 20;
    async function loadBusy() {
      const ids = [props.me, ...f.people.map(p => p.id)].filter(Boolean);
      if (!ids.length || !f.date) return;
      const from = at(f.date, '00:00'), to = new Date(from.getTime() + 86400000);
      const r = await api.workFreeBusy(ids.join(','), from.toISOString(), to.toISOString()).catch(() => ({ people: [] }));
      f.busy = Object.fromEntries((r.people || []).map(p => [p.id, p.busy.filter(b => !m || !(b.start === m.start && b.end === m.end))]));
    }
    watch(() => [f.date, f.people.map(p => p.id).join()].join('|'), loadBusy, { immediate: true });
    const span = (s, e) => {
      const day = at(f.date, '00:00').getTime();
      const a = Math.max(DAY0 * 60, (Date.parse(s) - day) / 60000), b = Math.min(DAY1 * 60, (Date.parse(e) - day) / 60000);
      return b > a ? { left: ((a - DAY0 * 60) / ((DAY1 - DAY0) * 60) * 100) + '%', width: ((b - a) / ((DAY1 - DAY0) * 60) * 100) + '%' } : null;
    };
    const slot = computed(() => span(at(f.date, f.from).toISOString(), at(f.date, f.to).toISOString()));
    const rows = computed(() => [{ id: props.me, name: t('cal.me') }, ...f.people].filter(p => p.id).map(p => ({ ...p, blocks: (f.busy[p.id] || []).map(b => ({ ...span(b.start, b.end), tentative: b.tentative })).filter(b => b.left) })));
    const clash = computed(() => {
      const s = at(f.date, f.from).getTime(), e = at(f.date, f.to).getTime();
      return rows.value.filter(p => (f.busy[p.id] || []).some(b => Date.parse(b.start) < e && Date.parse(b.end) > s)).map(p => p.name);
    });

    // a series runs in a time zone (1.16): this computer's for a new one, an old one keeps its own (none = UTC)
    const zone = () => { if (m) return m.tz || ''; try { return Intl.DateTimeFormat().resolvedOptions().timeZone || ''; } catch { return ''; } };
    const single = m ? Object.keys(m.exceptions || {}).length : 0;
    async function save() {
      f.msg = '';
      const s = at(f.date, f.from), e = at(f.date, f.to);
      if (!f.title.trim()) { f.msg = t('cal.err.title'); return; }
      if (!(e > s)) { f.msg = t('pw.err.invalid-time'); return; }
      f.saving = true;
      const body = { title: f.title.trim(), start: s.toISOString(), end: e.toISOString(), ...(zone() ? { tz: zone() } : {}), recurrence: { every: f.every, ...(f.every !== 'none' && f.until ? { until: f.until } : {}) },
        attendees: f.people.map(p => ({ id: p.id, required: p.required })), ...(proj.value ? { project: proj.value.id, channel: f.channel || '', post: f.post } : {}),
        task: f.task.trim().toUpperCase(), agenda: f.agenda, ...(m ? { id: m.id } : {}) };
      const r = await api.workSaveMeeting(body).catch(() => ({ ok: false }));
      f.saving = false;
      if (!r.ok) { f.msg = t('pw.err.' + (r.error || 'server')); return; }
      emit('done', r.meeting);
    }
    return { t, f, m, single, candidates, rows, slot, clash, save, DAY0, DAY1, emit };
  },
  template: `
  <div class="cal-form" role="dialog" :aria-label="m ? t('cal.edit') : t('dsp.cal.new')">
    <div class="cal-form-main">
      <input v-model="f.title" class="inp cal-title" maxlength="200" :placeholder="t('cal.f.title')" :aria-label="t('cal.f.title')" v-focus>
      <label class="cal-l">{{ t('cal.f.people') }}
        <span class="cal-people">
          <span v-for="p in f.people" :key="p.id" class="cal-chip" :class="{ opt: !p.required }"><Avatar :name="p.name" :id="p.id" :size="20" />{{ p.name }}
            <button type="button" class="link" :title="t('cal.f.req.toggle')" @click="p.required = !p.required">{{ p.required ? t('cal.f.req') : t('cal.f.opt') }}</button>
            <button type="button" class="link" :aria-label="t('pw.dm.remove', { name: p.name })" @click="f.people = f.people.filter(x => x.id !== p.id)">✕</button></span>
          <input v-model="f.q" class="cal-q" type="search" :placeholder="t('cal.f.add')" :aria-label="t('cal.f.add')">
        </span>
        <span v-if="f.q && candidates.length" class="cal-cands"><button v-for="p in candidates" :key="p.id" type="button" class="pw-add-p" @click="f.people.push({ id: p.id, name: p.name, required: true }); f.q = ''"><Avatar :name="p.name" :id="p.id" />{{ p.name }}</button></span>
      </label>
      <div class="cal-when">
        <label class="cal-l">{{ t('cal.f.date') }}<input v-model="f.date" class="inp" type="date"></label>
        <label class="cal-l">{{ t('cal.f.from') }}<input v-model="f.from" class="inp" type="time" step="900"></label>
        <label class="cal-l">{{ t('cal.f.to') }}<input v-model="f.to" class="inp" type="time" step="900"></label>
        <label class="cal-l">{{ t('cal.f.every') }}<select v-model="f.every" class="inp"><option v-for="e in ['none', 'day', 'weekday', 'week', 'twoweeks', 'month']" :key="e" :value="e">{{ t('cal.every.' + e) }}</option></select></label>
        <label v-if="f.every !== 'none'" class="cal-l">{{ t('cal.f.until') }}<input v-model="f.until" class="inp" type="date"></label>
      </div>
      <div class="cal-fb" :aria-label="t('cal.f.busy')">
        <div class="cal-fb-h"><span></span><span class="cal-fb-scale"><i v-for="h in (DAY1 - DAY0)" :key="h">{{ DAY0 + h - 1 }}</i></span></div>
        <div v-for="p in rows" :key="p.id" class="cal-fb-r"><span class="nm">{{ p.name }}</span>
          <span class="cal-fb-bar"><i v-for="(b, i) in p.blocks" :key="i" :class="{ tent: b.tentative }" :style="{ left: b.left, width: b.width }"></i><u v-if="slot" :style="{ left: slot.left, width: slot.width }"></u></span></div>
        <small v-if="clash.length" class="cal-clash">{{ t('cal.f.clash', { names: clash.join(', ') }) }}</small>
      </div>
      <label class="cal-l">{{ t('cal.f.agenda') }}<textarea v-model="f.agenda" class="inp" rows="3" maxlength="4000"></textarea></label>
    </div>
    <aside class="cal-form-side">
      <label class="cal-l">{{ t('cal.f.project') }}<select v-model="f.project" class="inp"><option value="">{{ t('cal.f.noproject') }}</option><option v-for="p in projects" :key="p.pid" :value="p.pid">{{ p.name }}</option></select></label>
      <label v-if="f.project" class="cal-l">{{ t('cal.f.channel') }}<select v-model="f.channel" class="inp"><option value="">allgemein</option><option v-for="c in f.channels.filter(c => c.id !== 'allgemein')" :key="c.id" :value="c.id">{{ c.name }}</option></select></label>
      <label v-if="f.project" class="cal-l">{{ t('cal.f.task') }}<input v-model="f.task" class="inp" maxlength="20" placeholder="T-1234"></label>
      <label v-if="f.project && !m" class="cal-tog"><input v-model="f.post" type="checkbox"> {{ t('cal.f.post') }}</label>
      <p class="hint">{{ t('cal.f.how') }}</p>
      <p v-if="single" class="hint">{{ t('cal.f.single', { n: single }) }}</p>
      <PlatformError v-if="f.msg" :what="t(m ? 'dsp.fail.save' : 'dsp.fail.invite')" :text="f.msg" todo="-" />
      <span class="cal-row dsp-acts"><button type="button" class="btn" @click="emit('close')">{{ t('ds.cancel') }}</button><button type="button" class="btn primary" :disabled="f.saving" @click="save">{{ m ? t('cal.f.save') : t('cal.f.send') }}</button></span>
    </aside>
  </div>`,
};
