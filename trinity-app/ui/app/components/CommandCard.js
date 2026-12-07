import { computed } from 'vue';
import { t } from '../core/i18n.js';

/**
 * CommandCard — what a command answered in the chat (engine/lib/commands.js; design chat-befehle.html, Szene 2):
 * the numbers of the Übersicht (kpis), a list of tasks, the sprint, one task, or the question before something
 * changes (confirm). The same blocks as the Übersicht and Aufgaben, so it reads the same.
 *
 *   card    { type: kpis | tasks | sprint | task | confirm, cmd, args, … }
 *   busy    being answered again
 *   @again   Aktualisieren · @yes / @no  the confirm card · @open(where) In der Übersicht / in Aufgaben / eine Aufgabe
 */
export default {
  props: { card: { type: Object, required: true }, busy: { type: Boolean, default: false } },
  emits: ['again', 'yes', 'no', 'open'],
  setup(props) {
    const c = computed(() => props.card);
    const lead = d => (d == null ? '–' : d < 1 ? t('cmd.lead.h', { n: Math.max(1, Math.round(d * 24)) }) : t('cmd.lead.d', { n: Math.round(d * 10) / 10 }));
    const delta = computed(() => { const k = c.value.kpis; if (!k || !k.doneBefore) return null; return Math.round(100 * (k.done - k.doneBefore) / k.doneBefore); });
    const day = d => { const m = /^\d{4}-(\d{2})-(\d{2})$/.exec(d || ''); return m ? `${+m[2]}.${+m[1]}.` : ''; };
    const title = computed(() => {
      const x = c.value;
      if (x.type === 'kpis') return t('cmd.card.stats', { n: x.range });
      if (x.type === 'sprint') return x.sprint ? x.sprint.name : t('cmd.card.nosprint');
      if (x.type === 'tasks') return x.filter ? t('cmd.card.tasksOf', { f: x.filter }) : t('cmd.card.tasks');
      if (x.type === 'task') return x.task ? x.task.id + ' · ' + x.task.title : '';
      return '';
    });
    return { t, c, lead, delta, day, title };
  },
  template: `
  <div class="cc" :class="'cc-' + c.type">
    <p v-if="c.type === 'note'" class="cc-note">{{ c.text }}</p>
    <template v-else-if="c.type === 'confirm'">
      <b class="cc-q">{{ c.confirm.what === 'neu' ? t('cmd.confirm.neu', { title: c.confirm.title }) : t('cmd.confirm.fokus') }}</b>
      <span class="cc-yes"><button type="button" class="btn primary sm" :disabled="busy" @click="$emit('yes')">{{ t('cmd.yes') }}</button><button type="button" class="link" :disabled="busy" @click="$emit('no')">{{ t('cmd.no') }}</button></span>
    </template>
    <template v-else>
      <div class="cc-h"><b>{{ title }}</b>
        <span v-if="c.type === 'sprint' && c.sprint" class="hintline">{{ day(c.sprint.start) }}{{ c.sprint.end ? ' – ' + day(c.sprint.end) : '' }}{{ c.sprint.release ? ' · ' + c.sprint.release : '' }}</span>
        <span v-else-if="c.type === 'tasks' || c.type === 'sprint'" class="hintline">{{ t('cmd.card.open', { n: c.open, m: c.total }) }}</span>
        <span class="cc-acts">
          <button v-if="c.type === 'kpis'" type="button" class="link" @click="$emit('open', 'overview')">{{ t('cmd.open.overview') }} ›</button>
          <button v-else-if="c.type === 'tasks' || c.type === 'sprint'" type="button" class="link" @click="$emit('open', 'tasks')">{{ t('cmd.open.tasks') }} ›</button>
          <button v-else-if="c.type === 'task' && c.task" type="button" class="link" @click="$emit('open', c.task.id)">{{ t('cmd.open.task') }} ›</button>
          <button type="button" class="link" :disabled="busy" @click="$emit('again')">{{ t('cmd.again') }}</button>
        </span>
      </div>
      <div v-if="c.type === 'kpis'" class="ov-kpis">
        <div class="ov-kpi"><small>{{ t('ov.k.done') }}</small><b>{{ c.kpis.done }}</b><span v-if="delta !== null"><i :class="delta >= 0 ? 'up' : 'down'">{{ (delta >= 0 ? '+' : '') + delta }} %</i> {{ t('ov.k.before') }}</span><span v-else>{{ t('ov.k.nobefore') }}</span></div>
        <div class="ov-kpi"><small>{{ t('ov.k.created') }}</small><b>{{ c.kpis.created }}</b><span>{{ c.kpis.created > c.kpis.done ? t('ov.k.morenew') : t('ov.k.moredone') }}</span></div>
        <div class="ov-kpi"><small>{{ t('ov.k.open') }}</small><b>{{ c.kpis.open }}</b><span>{{ t('ov.k.inprogress', { n: c.kpis.inProgress }) }}</span></div>
        <div class="ov-kpi"><small>{{ t('ov.k.lead') }}</small><b>{{ lead(c.kpis.leadDays) }}</b><span>{{ t('ov.k.lead.sub') }}</span></div>
      </div>
      <div v-else-if="c.type === 'tasks' || c.type === 'sprint'" class="cc-rows">
        <button v-for="r in c.rows" :key="r.id" type="button" class="ov-row cc-row" @click="$emit('open', r.id)"><span class="ov-id">{{ r.id }}</span><span>{{ r.title }}<small class="hintline"> · {{ r.kind || '–' }}</small></span><span class="stt" :class="{ done: r.done }">{{ r.step || '–' }}</span></button>
        <p v-if="!c.rows.length" class="tf-empty">{{ t('cmd.card.none') }}</p>
        <small v-if="c.open > c.rows.length" class="hintline">{{ t('cmd.card.more', { n: c.open - c.rows.length }) }}</small>
      </div>
      <div v-else-if="c.type === 'task' && c.task" class="cc-task">
        <span v-if="c.parents && c.parents.length" class="hintline">{{ [...c.parents].reverse().map(p => p.title || p.id).join(' › ') }}</span>
        <span class="hintline">{{ c.task.kind || '–' }} · {{ c.task.step || '–' }}{{ c.task.iteration ? ' · ' + c.task.iteration : '' }}{{ c.made ? ' · ' + t('cmd.card.made') : '' }}</span>
        <div v-if="c.children && c.children.length" class="cc-rows">
          <button v-for="k in c.children" :key="k.id" type="button" class="ov-row cc-row" @click="$emit('open', k.id)"><span class="ov-id">{{ k.id }}</span><span>{{ k.title }}</span><span class="stt" :class="{ done: k.done }">{{ k.step || '–' }}</span></button>
        </div>
      </div>
    </template>
  </div>`,
};
