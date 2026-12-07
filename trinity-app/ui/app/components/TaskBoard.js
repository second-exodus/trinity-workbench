import { computed, ref } from 'vue';
import { t, I18n } from '../core/i18n.js';
import { tasks, setWidth } from '../core/tasks.js';
import PuzzleIcon from './PuzzleIcon.js';
import SubTasks from './SubTasks.js';
import Avatar from './Avatar.js';

/**
 * TaskBoard — the board of one flow: its steps as columns (two rows when the flow says so), the cards in them.
 * The same board in Aufgaben (TasksView) and on a project of trinity-internal (PlatformTasks): what differs is where
 * the cards come from and what a move does, so both come from outside.
 *
 *   flow        { id, steps: [{ key, n, name, folder, what?, row?, w? }], info? }
 *   cards       the cards of this flow: { key, id?, title, kind?, step (folder) … }
 *   fields      card → [{ id, type, v?, on? }] what shows on the card
 *   kindName    card → the name of its type
 *   movable     cards can be dragged into another step
 *   busy        the id of a card that is being moved
 *   allCards    with a filter on: every card of this flow, so a column says „2 von 5“ (null = no filter)
 *   up          card → { id, title } of the task above it, or null (lib/hierarchy.js; shown as ↑ on the card)
 *   card.ol     a change of others Git has not brought here yet (core/tasks.js withOthers): dashed, with the name
 *   kids        card → its sub-tasks [{ id, title, kind, step, done }] (shown in the card, closed until opened)
 *   @open(card) · @move(card, step) · @open-id(id) a sub-task · @sub(card) „+ Unteraufgabe“ on a card
 *   slot card   more on a card ({ x }), slot after the cards of a step ({ step })
 *
 * The grip between two columns makes them wider or narrower — per person, per flow (kept in the browser).
 */
const W = { s: 1, m: 1.6, l: 2.4 };

export default {
  components: { PuzzleIcon, SubTasks, Avatar },
  props: {
    up: { type: Function, default: null },
    kids: { type: Function, default: null },
    flow: { type: Object, required: true },
    cards: { type: Array, default: () => [] },
    fields: { type: Function, default: () => [] },
    kindName: { type: Function, default: x => x.kind },
    movable: { type: Boolean, default: true },
    busy: { type: String, default: '' },
    allCards: { type: Array, default: null },
  },
  emits: ['open', 'move', 'open-id', 'sub'],
  setup(props, { emit }) {
    const rows = computed(() => {
      const r = { 1: [], 2: [] };
      for (const s of props.flow.steps) r[s.row === 2 ? 2 : 1].push(s);
      return [r[1], r[2]].filter(x => x.length);
    });
    const inStep = s => props.cards.filter(x => x.step === s.folder);
    const allInStep = s => (props.allCards || []).filter(x => x.step === s.folder).length;
    const colFlex = s => tasks.widths[props.flow.id + ':' + s.key] || W[s.w] || W.m;

    // drag a card into another step
    const dragKey = ref(null);
    const overStep = ref(null);
    function drop(s) {
      const x = props.cards.find(y => y.key === dragKey.value);
      dragKey.value = null; overStep.value = null;
      if (x && x.step !== s.folder) emit('move', x, s);
    }
    function grip(e, a, b) {
      const colA = e.target.closest('.tb-col'), colB = colA.nextElementSibling;
      const x0 = e.clientX, wa = colA.getBoundingClientRect().width, wb = colB.getBoundingClientRect().width, sign = I18n.dir() === 'rtl' ? -1 : 1;   // in RTL the grip is on the left
      const fa = colFlex(a), fb = colFlex(b), total = fa + fb;
      e.target.setPointerCapture(e.pointerId);
      const mv = ev => {
        const na = Math.max(90, Math.min(wa + wb - 90, wa + sign * (ev.clientX - x0)));
        const nfa = total * na / (wa + wb);
        setWidth(props.flow.id + ':' + a.key, nfa);
        setWidth(props.flow.id + ':' + b.key, total - nfa);
      };
      const up = () => { e.target.removeEventListener('pointermove', mv); e.target.removeEventListener('pointerup', up); };
      e.target.addEventListener('pointermove', mv);
      e.target.addEventListener('pointerup', up);
    }
    // a card others made has no file here yet: nothing to open or drag until Git brings it
    const isNew = x => !!(x.ol && x.ol.type === 'added');
    const open = x => { if (!isNew(x)) emit('open', x); };
    return { t, rows, inStep, allInStep, colFlex, dragKey, overStep, drop, grip, isNew, open };
  },
  template: `
  <div class="tb">
    <div v-for="(row, ri) in rows" :key="ri" class="tb-row">
      <div v-for="(s, si) in row" :key="s.key" class="tb-col" :class="{ over: overStep === s.key }" :style="{ flex: colFlex(s) }"
        @dragover.prevent="movable && (overStep = s.key)" @dragleave="overStep = overStep === s.key ? null : overStep" @drop.prevent="movable && drop(s)">
        <h5><span><span class="lay-n">{{ s.n }}</span>{{ s.name }}</span><span v-if="allCards" class="tflt-of">{{ t('tflt.of', { n: inStep(s).length, m: allInStep(s) }) }}</span><span v-else>{{ inStep(s).length }}</span></h5>
        <small v-if="s.what" class="tb-what">{{ s.what }}</small>
        <!-- a div, not a button: the sub-tasks inside are buttons themselves -->
        <div v-for="x in inStep(s)" :key="x.key" class="tcard" role="button" tabindex="0" :draggable="movable && !isNew(x) ? 'true' : 'false'" :class="{ busy: busy && busy === x.id, ol: x.ol, gone: x.ol && x.ol.type === 'removed' }"
          :title="isNew(x) ? t('ol.nofile') : null"
          @dragstart="dragKey = x.key" @dragend="dragKey = null; overStep = null" @click="open(x)" @keydown.enter.self.prevent="open(x)" @keydown.space.self.prevent="open(x)">
          <span class="kind"><span class="uid">{{ x.id }}</span><span v-if="x.kind">{{ kindName(x) }}</span></span>
          <span v-if="up && up(x)" class="hi-up" :title="up(x).id">↑ {{ up(x).title }}</span>
          <span class="pi-tc"><PuzzleIcon only kind="tasks" :id="x.id || ''" /><span class="ttl">{{ x.title }}</span></span>
          <span v-if="fields(x).length" class="tcard-f"><template v-for="c in fields(x)" :key="c.id"><span v-if="c.type === 'check'" class="tcf-check"><span class="cb" aria-hidden="true" aria-checked="true"></span>{{ c.id }}</span><span v-else-if="c.type === 'choice'" class="chip">{{ c.v }}</span><span v-else><b>{{ c.id }}</b> {{ c.v }}</span></template></span>
          <template v-if="x.ol"><span class="tcard-f"><span class="pw-who"><Avatar :name="x.ol.by.name || ''" :id="x.ol.by.id || ''" :size="20" />{{ x.ol.by.name }}</span></span><span class="pw-wait">{{ t('ol.' + x.ol.type) }} · {{ t('ol.wait') }}</span></template>
          <SubTasks v-if="kids && kids(x).length" mini :kids="kids(x)" :kind-name="kindName" :can-add="movable" @open="id => $emit('open-id', id)" @ask-add="$emit('sub', x)" />
          <slot name="card" :x="x"></slot>
        </div>
        <p v-if="!inStep(s).length && !(allCards && allInStep(s))" class="tf-empty">{{ t('me.tasks.empty') }}</p>
        <div v-if="allCards && allInStep(s) > inStep(s).length" class="tflt-hidden">{{ t('tflt.hidden', { n: allInStep(s) - inStep(s).length }) }}</div>
        <slot name="after" :step="s"></slot>
        <span v-if="si < row.length - 1" class="grip" :title="t('tasks.grip')" @pointerdown.prevent="grip($event, s, row[si + 1])"></span>
      </div>
    </div>
    <p v-if="flow.info" class="p" style="font-size:.9em"><b>{{ t('tasks.info') }}</b> {{ flow.info }}</p>
  </div>`,
};
