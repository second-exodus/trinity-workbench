// Brain › Agents › Läufe › Aufträge (task T-QBSY, plan step 5): what starts agents by itself — every job
// (<agentsDir>/background/<id>.md) with its agent, trigger, where it runs, where it stores, the next run and on/off.
// „+ Auftrag“ sits in the head; a click opens the job's form (AgentRunsView). Missed runs show as a hint on the row;
// catching up happens on the Trinity page („Braucht dich“) or with the buttons above the list.
//
//   props   defs (the overview's), missed ({ id, times }[]), busy, triggerLabel (the page's label of a trigger), readOnly (the
//           internal: the list its workbench sent — no „+ Auftrag“, no Start, on/off as text)
//   emits   open (def), new, start (def), toggle (def)
import { computed, reactive } from 'vue';
import { arText as tr } from '../core/agent-runs.js';
import { when, statusText, isRunning } from './agent-run-bits.js';

export default {
  name: 'JobList',
  props: { defs: { type: Array, required: true }, missed: { type: Array, default: () => [] }, busy: Boolean, triggerLabel: { type: Function, required: true }, readOnly: { type: Boolean, default: false } },
  emits: ['open', 'new', 'start', 'toggle'],
  setup(props) {
    const st = reactive({ q: '', agent: '', trigger: '', on: '' });
    const agents = computed(() => [...new Set(props.defs.map(d => d.team || d.agent).filter(Boolean))].sort());
    const shown = computed(() => {
      const q = st.q.trim().toLowerCase().split(/\s+/).filter(Boolean);
      return props.defs.filter(d => (!st.agent || d.agent === st.agent || d.team === st.agent) && (!st.trigger || d.trigger === st.trigger)
        && (!st.on || (st.on === 'on') === !!d.on) && q.every(w => [d.id, d.agent, d.task].join(' ').toLowerCase().includes(w)));
    });
    const missedOf = id => (props.missed.find(m => m.id === id)?.times || []).length;
    const whereOf = d => {
      const on = d.runsOn || {};
      if (on.where === 'runner') return tr('runnerTag', { name: on.runner || on.group || '' });
      return on.where && on.where !== 'here' ? tr('where.' + on.where) : tr('where.here');
    };
    const storeOf = d => (d.store || []).map(id => ['projekt', 'team'].includes(id) ? tr('sp.builtIn.' + id) : id).join(', ') || '—';
    const stateOf = d => isRunning(d) ? statusText(d.status) : '';
    return { st, tr, agents, shown, missedOf, whereOf, storeOf, stateOf, when };
  },
  template: `
  <div class="jl-view">
    <div class="ar-heading jl-head">
      <span class="hintline">{{ tr('jobs.intro') }}</span>
      <button v-if="!readOnly" class="btn primary sm" type="button" data-anleitung="runs.new" @click="$emit('new')">{{ tr('jobs.new') }}</button>
    </div>
    <div class="rt-filters">
      <input v-model="st.q" class="ar-input rt-search" type="search" :placeholder="tr('jobs.search')" :aria-label="tr('jobs.search')">
      <label class="rt-f"><span>{{ tr('tbl.f.agent') }}</span><select v-model="st.agent" class="ar-input"><option value="">{{ tr('tbl.all') }}</option><option v-for="a in agents" :key="a" :value="a">{{ a }}</option></select></label>
      <label class="rt-f"><span>{{ tr('tbl.f.trigger') }}</span><select v-model="st.trigger" class="ar-input"><option value="">{{ tr('tbl.all') }}</option><option v-for="x in ['manual', 'schedule', 'event']" :key="x" :value="x">{{ tr('trigger.' + x) }}</option></select></label>
      <label class="rt-f"><span>{{ tr('jobs.f.on') }}</span><select v-model="st.on" class="ar-input"><option value="">{{ tr('tbl.all') }}</option><option value="on">{{ tr('jobs.on') }}</option><option value="off">{{ tr('jobs.off') }}</option></select></label>
    </div>
    <div class="ar-box rt-table jl-table" role="table">
      <div class="rt-tr jl-tr rt-th" role="row">
        <span role="columnheader">{{ tr('jobs.job') }}</span><span role="columnheader">{{ tr('tbl.f.agent') }}</span><span role="columnheader">{{ tr('tbl.trigger') }}</span>
        <span role="columnheader">{{ tr('tbl.where') }}</span><span role="columnheader">{{ tr('jobs.store') }}</span><span role="columnheader">{{ tr('jobs.next') }}</span><span role="columnheader">{{ tr('jobs.f.on') }}</span>
      </div>
      <div v-for="d in shown" :key="d.id" class="rt-tr jl-tr" role="row" :class="{ off: !d.on }">
        <span v-if="readOnly" class="jl-open" role="cell"><b>{{ d.id }}</b><small v-if="d.task" class="hintline">{{ d.task }}</small></span>
        <button v-else type="button" class="link jl-open" role="cell" @click="$emit('open', d)"><b>{{ d.id }}</b><small v-if="stateOf(d)" class="ar-status" :class="'ar-status-' + d.status"><i></i>{{ stateOf(d) }}</small></button>
        <span role="cell">{{ d.team ? '◇ ' + d.team : d.agent }}</span>
        <span role="cell">{{ triggerLabel(d.triggers?.[0] || d) }}</span>
        <span role="cell">{{ whereOf(d) }}</span>
        <span role="cell">{{ storeOf(d) }}</span>
        <span role="cell" class="jl-next">
          <span class="ar-mono">{{ d.next ? when(d.next) : '—' }}</span>
          <small v-if="missedOf(d.id)" class="jl-missed">{{ tr(missedOf(d.id) === 1 ? 'missed.one' : 'missed', { n: missedOf(d.id) }) }}</small>
          <button v-if="!readOnly && d.on && !stateOf(d)" class="btn sm" type="button" :disabled="busy" @click="$emit('start', d)">{{ tr('start') }}</button>
        </span>
        <span v-if="readOnly" role="cell" class="hintline">{{ d.on ? tr('jobs.on') : tr('jobs.off') }}</span>
        <span v-else role="cell"><button class="sw" type="button" role="switch" :aria-label="tr('jobs.toggle', { id: d.id })" :aria-checked="String(!!d.on)" :disabled="busy" @click="$emit('toggle', d)"></button></span>
      </div>
      <p v-if="!shown.length" class="hintline rt-empty">{{ defs.length ? tr('tbl.empty') : tr('empty') }}</p>
    </div>
  </div>`,
};
