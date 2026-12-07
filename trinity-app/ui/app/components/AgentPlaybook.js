// The playbook of a role (task T-QBSY, plan step 5): what runs of this agent learned, on the agent's own page
// (Brain › Agents › Agents), because it holds for every job that plays the role. Proposed lines first (Ja / Nein), then
// the accepted ones with how often they helped or harmed; an accepted line can be taken out after a question.
// Before T-QBSY this was a tab of each job (AgentRunsView). API: GET/POST /api/agent-runs/playbook (lib/agent-playbook.js).
//
//   props   agent (the role's name)
import { computed, onMounted, reactive, watch } from 'vue';
import { t } from '../core/i18n.js';
import { onAgentRuns } from '../core/live.js';
import { arText as tr, arRequest } from '../core/agent-runs.js';
import { PlaybookAnswers, num, playbookDate } from './agent-run-bits.js';

export default {
  name: 'AgentPlaybook',
  components: { PlaybookAnswers },
  props: { agent: { type: String, required: true } },
  setup(props) {
    const st = reactive({ pb: null, busy: false, error: '', removing: '' });
    const entries = computed(() => {
      const e = st.pb?.entries || [];
      return [...e.filter(x => x.state === 'proposed'), ...e.filter(x => x.state === 'accepted')];
    });
    async function load() {
      try { st.pb = await arRequest('/playbook', { query: { agent: props.agent } }); st.error = ''; }
      catch (e) { st.error = e.message; }
    }
    async function answer(entry, how) {
      st.busy = true;
      try { await arRequest('/playbook', { body: { agent: props.agent, entry, answer: how } }); st.removing = ''; await load(); }
      catch (e) { st.error = e.message; }
      st.busy = false;
    }
    watch(() => props.agent, load);
    onAgentRuns(load);
    onMounted(load);
    return { st, t, tr, entries, answer, num, playbookDate };
  },
  template: `
  <section class="locks ac-card ag-playbook">
    <h4>{{ tr('pb.title') }}<span v-if="st.pb && st.pb.file" class="hintline">{{ st.pb.file }}</span></h4>
    <p class="hintline">{{ tr('pb.intro') }}</p>
    <p v-if="st.error" class="err" role="alert">{{ st.error }}</p>
    <div v-if="entries.length" class="ar-box">
      <div v-for="entry in entries" :key="entry.id" class="ar-pb-row" :class="{ 'ar-pb-proposed': entry.state === 'proposed', 'ar-pb-weak': entry.weak }">
        <span v-if="entry.state === 'proposed'" class="ag-tag acc">{{ tr('pb.proposal') }}</span>
        <span v-else class="ar-pb-count"><b class="ar-pb-helpful">+{{ num(entry.helpful) }}</b> <b class="ar-pb-harmful">−{{ num(entry.harmful) }}</b></span>
        <span class="ar-pb-text">{{ entry.text }}</span>
        <template v-if="entry.state === 'proposed'">
          <span class="hintline">{{ tr(entry.runs.length === 1 ? 'pb.fromRuns.one' : 'pb.fromRuns', { n: num(entry.runs.length) }) }}</span>
          <PlaybookAnswers :busy="st.busy" @answer="answer(entry.id, $event)" />
        </template>
        <template v-else>
          <span class="hintline">{{ entry.weak ? tr('pb.weak') : tr('pb.since', { date: playbookDate(entry.since) }) }}</span>
          <button v-if="st.removing !== entry.id" class="btn sm" type="button" :aria-label="tr('pb.remove')" :title="tr('pb.remove')" :disabled="st.busy" @click="st.removing = entry.id">{{ entry.weak ? tr('pb.remove') : '⋯' }}</button>
          <div v-else class="ar-pb-confirm" role="group" :aria-label="tr('pb.removeQuestion')">
            <span>{{ tr('pb.removeQuestion') }}</span>
            <span class="ar-actions">
              <button class="btn sm" type="button" :disabled="st.busy" @click="st.removing = ''">{{ tr('pb.cancel') }}</button>
              <button class="btn sm" type="button" :disabled="st.busy" @click="answer(entry.id, 'remove')">{{ tr('pb.remove') }}</button>
            </span>
          </div>
        </template>
      </div>
    </div>
    <p v-else-if="st.pb" class="hintline">{{ tr('pb.empty') }}</p>
    <p v-else-if="!st.error" class="hintline" role="status">{{ t('ds.loading') }}</p>
  </section>`,
};
