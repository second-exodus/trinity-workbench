import { ref, computed, onMounted } from 'vue';
import { t } from '../core/i18n.js';
import { tasks, activeFlows, loadTasks, moveTask, openTask } from '../core/tasks.js';
import { app, openSettings } from '../core/store.js';
import { Icon } from './Icon.js';
import { fokus, profileOf, prefs, savePrefs, boardPut, boardRemove } from '../core/focus.js';

/**
 * „Heute geschafft“ on the Fokus page: the same board as under Aufgaben, but empty at first — the person drags in
 * what they worked on, so they know afterwards what they did (engine/lib/focus.js → board, a file per day, per start
 * or one for all: Einstellungen › Board).
 * Columns: one per round of the profile, or the steps of a flow like under Aufgaben (switch at the top).
 * Dragging in only notes the task (it stays where it is under Aufgaben), or with „Auch im Ablauf verschieben“ moves it
 * there too: in the rounds to the step set in Einstellungen › Board, in the flow to the column it is dropped in.
 * On a phone a tap on a task in the tray puts it in the running round.
 */
export default {
  components: { Icon },
  setup() {
    onMounted(() => { if (!tasks.data) loadTasks(); });
    const P = computed(() => prefs().board);
    const flow = computed(() => activeFlows().find(f => f.id === P.value.flow) || activeFlows()[0] || null);
    const all = computed(() => tasks.data?.tasks || []);
    const byId = id => all.value.find(x => x.id === id) || null;
    const lastStep = f => f.steps[f.steps.length - 1]?.folder;
    const round = () => (fokus.state.idle ? 1 : fokus.state.round);
    const cols = computed(() => {
      if (P.value.cols === 'ablauf' && flow.value) return flow.value.steps.map(s => ({ key: flow.value.id + '/' + s.folder, name: s.name, n: s.n }));
      const p = profileOf();
      return Array.from({ length: p ? p.rounds : 4 }, (_, i) => ({ key: 'r' + (i + 1), round: i + 1, name: t('fk.board.round', { n: i + 1 }) }));
    });
    // where a noted task stands: its round; in the flow its real step when moving is on, else where it was put
    const colOf = item => {
      if (P.value.cols !== 'ablauf') return 'r' + item.round;
      const x = byId(item.task), real = x && flow.value && x.flow === flow.value.id ? flow.value.id + '/' + x.step : '';
      return P.value.drag === 'move' ? real || item.step : item.step || real;
    };
    const inCol = c => fokus.board.items.filter(i => colOf(i) === c.key);
    const onBoard = computed(() => new Set(fokus.board.items.map(i => i.task)));
    const q = ref(''), err = ref('');
    const tray = computed(() => {
      const needle = q.value.trim().toLowerCase(), last = Object.fromEntries(activeFlows().map(f => [f.id, lastStep(f)]));
      return all.value.filter(x => x.id && !onBoard.value.has(x.id) && x.flow && last[x.flow] && x.step !== last[x.flow])
        .filter(x => !needle || (x.id + ' ' + x.title).toLowerCase().includes(needle)).slice(0, 40);
    });
    const title = id => (byId(id) || {}).title || (fokus.board.items.find(i => i.task === id) || {}).title || id;

    async function put(id, c) {
      const was = fokus.board.items.find(i => i.task === id);
      const item = { task: id, title: title(id), round: c.round || (was ? was.round : round()), step: c.round ? (was ? was.step : '') : c.key };
      const r = await boardPut(item);
      // an old server (before Fokus v2) does not know the board: say so instead of dropping the task silently
      if (!r.ok) { err.value = r.error === 'what' ? t('fk.err.old') : t('fk.err.' + (r.error || 'other')); return; }
      err.value = '';
      if (P.value.drag !== 'move') return;
      const to = c.round ? P.value.to : c.key, x = byId(id);
      if (to && x && x.flow + '/' + x.step !== to) moveTask(id, to);
    }
    const here = () => cols.value.find(c => (P.value.cols === 'ablauf' ? c.key === (P.value.to || cols.value[1]?.key || cols.value[0].key) : c.round === round())) || cols.value[0];
    const drag = ref(''), over = ref('');
    // Firefox drags only with data in it; the id comes from there when the page lost track
    function drop(c, e) { const id = drag.value || (e && e.dataTransfer ? e.dataTransfer.getData('text/plain') : ''); drag.value = ''; over.value = ''; if (id) put(id, c); }
    const setCols = v => savePrefs({ board: { cols: v } });
    const open = id => { const x = byId(id); if (!x) return; app.homeTab = 'tasks'; openTask(x.key); };
    return { openSettings, t, fokus, P, cols, inCol, tray, q, err, title, drag, over, drop, put, here, setCols, boardRemove, open, round };
  },
  template: `
  <div class="fkb" data-trinity="fokus.board">
    <div class="fkb-h">
      <h4 class="fkb-t">{{ t('fk.board.title') }}</h4>
      <span class="ue-fkbacts">
        <span class="seg"><button v-for="v in ['runden', 'ablauf']" :key="v" type="button" :aria-pressed="String(P.cols === v)" @click="setCols(v)">{{ t('fk.board.cols.' + v + '.short') }}</button></span>
        <button class="link" type="button" data-trinity="fokus.settings" @click="openSettings('fokus')">{{ t('fk.set.title') }}</button>
      </span>
    </div>
    <p class="hintline">{{ fokus.board.items.length ? t('fk.board.n', { n: fokus.board.items.length }) : t('fk.board.empty') }} · {{ P.drag === 'move' ? t('fk.board.moves') : t('fk.board.notes') }}</p>
    <p v-if="err" class="err" role="alert"><b>{{ err }}</b></p>
    <div class="tb-row fkb-row">
      <div v-for="c in cols" :key="c.key" class="tb-col fkb-col" :class="{ over: over === c.key, now: c.round && c.round === round() && !fokus.state.idle }"
        @dragover.prevent="over = c.key" @dragleave="over = over === c.key ? '' : over" @drop.prevent="drop(c, $event)">
        <h5><span><span v-if="c.n" class="lay-n">{{ c.n }}</span>{{ c.name }}</span><span>{{ inCol(c).length || '' }}</span></h5>
        <div v-for="i in inCol(c)" :key="i.task" class="tcard fkb-card" draggable="true" @dragstart="drag = i.task; $event.dataTransfer.setData('text/plain', i.task)" @dragend="drag = ''; over = ''">
          <span class="kind"><button class="link uid" type="button" @click="open(i.task)">{{ i.task }}</button><button class="link fkb-x" type="button" :aria-label="t('fk.board.remove')" :title="t('fk.board.remove')" @click="boardRemove(i.task)">✕</button></span>
          <span class="ttl">{{ title(i.task) }}</span>
        </div>
        <div v-if="!inCol(c).length" class="fkb-empty">{{ t('fk.board.drop') }}</div>
      </div>
    </div>
    <div class="fkb-tray">
      <div class="fkb-h"><h5 class="fk-h">{{ t('fk.board.tray') }}</h5><label class="search fkb-q"><Icon name="search" /><input v-model="q" type="search" :placeholder="t('tasks.search')" :aria-label="t('tasks.search')"></label></div>
      <div class="fkb-list">
        <button v-for="x in tray" :key="x.id" class="tcard fkb-card" type="button" draggable="true" :title="t('fk.board.tap')" @dragstart="drag = x.id; $event.dataTransfer.setData('text/plain', x.id)" @dragend="drag = ''; over = ''" @click="put(x.id, here())">
          <span class="kind"><span class="uid">{{ x.id }}</span><span>{{ x.stepName }}</span></span>
          <span class="ttl">{{ x.title }}</span>
        </button>
        <p v-if="!tray.length" class="tf-empty">{{ t('fk.board.tray.none') }}</p>
      </div>
    </div>
  </div>`,
};
