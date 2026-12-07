import { arText as tr } from '../core/agent-runs.js';

/**
 * Ergebnisse von Agents (Entwurf trinity-design screens/agents/ergebnisse.html v3): a run's results as cards with buttons,
 * on top of its Artifacts — the same in the workbench (AgentRunsView, local runs) and in Internal (PlatformAgentRun, runs
 * on the server). The page around it does the work: it gets „decide“ (item, how) and „open-task“ (item).
 *
 *   items    results with state (lib/agent-results.js read, lib/platform-agent-runs.js resultItemsOf)
 *   fileUrl  name → address of a file of the run (a picture, a file, an own button's file)
 *   busy     a decision is on its way
 */
export default {
  name: 'AgentResults',
  props: { items: { type: Array, required: true }, fileUrl: { type: Function, required: true }, busy: Boolean },
  emits: ['decide', 'open-task'],
  setup() {
    const buttonOrder = item => ['task', 'done', 'reject'].filter(how => item.buttons.includes(how));
    function stateText(item) {
      if (item.state !== 'task') return tr('res.state.' + item.state);
      if (!item.taskId) return tr('res.state.ordered', { project: item.taskProject || '' });
      return item.taskProject ? tr('res.state.taskIn', { task: item.taskId, project: item.taskProject }) : tr('res.state.task', { task: item.taskId });
    }
    return { tr, buttonOrder, stateText };
  },
  template: `
  <ul class="ar-box ar-results">
    <li v-for="(item, n) in items" :key="item.id" class="ar-result" :class="{ closed: item.state !== 'open' }">
      <div class="ar-result-main">
        <b class="ar-result-title">{{ item.title }} <span v-if="item.tag" class="ar-result-tag" :class="{ acc: item.tone === 'accent' }">{{ item.tag }}</span></b>
        <span v-if="item.from" class="hintline">{{ item.from }}</span>
        <p v-if="item.text" class="ar-result-text">{{ item.text }}</p>
        <span v-if="item.images.length" class="ar-result-pics">
          <a v-for="name in item.images" :key="name" :href="fileUrl(name)" target="_blank" rel="noopener"><img :src="fileUrl(name)" :alt="name" loading="lazy"></a>
        </span>
        <span v-if="item.state !== 'open'" class="ar-status ar-result-state" :class="{ 'ar-status-done': item.state !== 'rejected' && !(item.state === 'task' && !item.taskId), 'ar-status-waiting': item.state === 'task' && !item.taskId }"><i></i>{{ stateText(item) }}</span>
        <span v-else-if="item.suggest" class="hintline">{{ tr('res.suggest', { text: item.suggest }) }}</span>
      </div>
      <div class="ar-actions ar-result-acts">
        <template v-if="item.state === 'open'">
          <a v-for="(own, i) in item.actions" :key="'a' + i" class="btn sm" :class="{ primary: i === 0 }" :href="own.url || fileUrl(own.file)" target="_blank" rel="noopener">{{ own.label }}</a>
          <a v-if="item.file" class="btn sm" :href="fileUrl(item.file)" target="_blank" rel="noopener">{{ tr('res.open') }}</a>
          <button v-for="(how, i) in buttonOrder(item)" :key="how" class="btn sm" :class="{ primary: i === 0 && !item.actions.length }" type="button" :data-anleitung="n === 0 ? 'result.first.' + how : null" :disabled="busy" @click="$emit('decide', item, how)">{{ tr('res.' + how) }}</button>
        </template>
        <template v-else-if="item.state === 'task' && (item.taskId || item.pr)">
          <a v-if="item.pr" class="btn sm" :href="item.pr" target="_blank" rel="noopener">{{ tr('res.pr') }}</a>
          <button v-if="item.taskId" class="btn sm" type="button" @click="$emit('open-task', item)">{{ tr('res.open') }}</button>
        </template>
        <button v-else-if="item.state !== 'task'" class="btn sm" type="button" :disabled="busy" @click="$emit('decide', item, 'reopen')">{{ tr('res.reopen') }}</button>
      </div>
    </li>
  </ul>`,
};
