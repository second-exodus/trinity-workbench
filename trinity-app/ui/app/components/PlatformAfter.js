import { reactive, watch, computed } from 'vue';
import { t } from '../core/i18n.js';
import { api } from '../core/api.js';
import { call } from '../core/call.js';
import DialogShell from './DialogShell.js';
import PlatformError from './PlatformError.js';
import StateLine from './StateLine.js';

/**
 * After a call with transcript (A9; design entwicklung/design/zusammenarbeit-v1.html "Nach dem Call"): Trinity sums
 * it up and proposes tasks. The person ticks what is right, picks who does it, and keeps it: the summary goes as a
 * file into Memory (ergebnisse/calls/), the ticked tasks into the first step, optionally a copy at the task the
 * call was about — one commit. Keeping writes into this project, so it works only in the project of the call.
 * The shell is DialogShell (md, design standard E): ✕, Esc wherever the focus is, a click beside it; „Ablegen“ in the
 * foot on the right.
 */
export default {
  components: { DialogShell, PlatformError, StateLine },
  setup() {
    const st = reactive({ loading: false, error: '', data: null, points: [], rows: [], attach: true, here: false, busy: false, done: null, msg: '' });

    async function load(id) {
      Object.assign(st, { loading: true, error: '', data: null, points: [], rows: [], done: null, msg: '' });
      try {
        const [r, mine] = await Promise.all([api.workAfter(id), api.workCalls('local').catch(() => ({}))]);
        st.here = !!mine.project && mine.project === call.afterProject;
        st.data = r;
        if (!r.ok) st.error = r.error || 'server';
        st.points = (r.points || []).slice();
        st.rows = (r.proposals || []).map(p => ({ ...p, on: true }));
      } catch { st.error = 'server'; }
      st.loading = false;
    }
    watch(() => call.after, id => { if (id) load(id); }, { immediate: true });

    const close = () => { call.after = ''; call.afterProject = ''; };
    const people = () => (st.data && st.data.people) || [];
    const clock = iso => { const d = new Date(iso); return isNaN(d) ? '' : d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }); };
    const title = computed(() => (st.data && st.data.call ? (st.data.call.task ? t('pw.after.title.task', { task: st.data.call.task }) : t('pw.after.title')) : t('pw.after.h')));
    // „Ablegen und 1 Aufgabe anlegen“ / „… 2 Aufgaben …“ (one key for one, design standard: the number reads right)
    const ticked = computed(() => st.rows.filter(r => r.on).length);
    const keepText = computed(() => (ticked.value === 0 ? t('pw.after.keep') : ticked.value === 1 ? t('pw.after.keep.n.one') : t('pw.after.keep.n', { n: ticked.value })));
    async function keep() {
      st.busy = true; st.msg = '';
      const tasks = st.rows.filter(r => r.on).map(r => ({ title: r.title, kind: r.kind, owner: r.owner, why: r.why }));
      const r = await api.workKeep({ call: call.after, points: st.points, tasks, attach: st.attach }).catch(() => ({ ok: false }));
      st.busy = false;
      if (!r.ok) { st.msg = t('pw.err.' + (r.error || 'server')); return; }
      st.done = r;
    }
    return { t, call, st, close, people, clock, keep, title, keepText };
  },
  template: `
  <DialogShell v-if="call.after" :title="title" size="md" @close="close">
    <div class="pw-after pw-after-in">
      <StateLine v-if="st.loading" :text="t('pw.after.loading')" loading />
      <template v-else-if="st.data && st.data.call">
        <div class="pw-meta"><span>{{ clock(st.data.call.at) }}<template v-if="st.data.ended">–{{ clock(st.data.ended) }}</template></span><span>{{ people().join(', ') }}</span><span>{{ t('pw.after.lines', { n: st.data.lines }) }}</span></div>
        <p v-if="st.error === 'no-ai'" class="mig"><span>{{ t('pw.after.noai') }}</span></p>
        <PlatformError v-else-if="st.error" :what="t('dsp.after.load')" :text="t('pw.err.' + st.error)" />
        <template v-if="st.points.length">
          <h4>{{ t('pw.after.sum') }}<small v-if="st.data.connection"> · {{ st.data.connection.name }}</small></h4>
          <ul class="pw-points"><li v-for="(p, i) in st.points" :key="i">{{ p }}</li></ul>
        </template>
        <template v-if="st.rows.length">
          <h4>{{ t('pw.after.props') }}</h4>
          <div class="pw-props">
            <label v-for="(r, i) in st.rows" :key="i"><input v-model="r.on" type="checkbox">
              <span><b>{{ r.title }}</b><small>{{ r.why }}<template v-if="r.minute !== null"> · {{ t('pw.after.minute', { n: r.minute }) }}</template></small></span>
              <input v-model="r.owner" class="inp pw-owner" :aria-label="t('pw.after.owner')" :placeholder="t('pw.after.owner')"></label>
          </div>
        </template>
        <p v-else-if="!st.error && st.data.ok" class="tf-empty">{{ t('pw.after.noprops') }}</p>
        <div v-if="st.done" class="pw-kept" role="status">
          <b>{{ t('pw.after.kept') }}</b>
          <small><span class="mono">{{ st.done.file }}</span><template v-if="st.done.made.length"> · {{ st.done.made.map(m => m.id).join(', ') }}</template> · {{ st.done.committed ? t('pw.after.committed') : t('pw.after.notcommitted') }}</small>
        </div>
        <label v-else-if="st.here && st.data.call.task" class="pw-attach"><input v-model="st.attach" type="checkbox"> {{ t('pw.after.attach', { task: st.data.call.task }) }}</label>
        <p v-else-if="!st.here" class="hint">{{ t('pw.after.elsewhere') }}</p>
        <PlatformError v-if="st.msg" :what="t('dsp.after.keep')" :text="st.msg" />
      </template>
      <PlatformError v-else-if="st.error" :what="t('dsp.after.load')" :text="t('pw.err.' + st.error)" />
    </div>
    <template v-if="!st.loading && st.data && st.data.call && st.here && !st.done" #foot>
      <span class="hintline dsp-foot-note">{{ t('pw.after.where') }}</span>
      <button type="button" class="btn primary" :disabled="st.busy" @click="keep">{{ keepText }}</button>
    </template>
  </DialogShell>`,
};
