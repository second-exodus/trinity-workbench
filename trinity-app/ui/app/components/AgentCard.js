import { computed, reactive } from 'vue';
import { t } from '../core/i18n.js';
import AiMark from './AiMark.js';

/**
 * The card of an agent (T-AT7D, design entwicklung/design/agents-in-die-app.html v2): what it may do, what it knows,
 * whom it hands work to and how it works, each a line. In the workbench a line opens the agent's Einstellungen with that part unfolded (emit 'edit')
 * and the hand-over list changes right here (emit 'change' with the fields that change); in the internal the same card
 * is only read (readonly).
 *   agent    { name, description, model, tools, skills, rules, modules, docs, conventions, hooks, delegates,
 *              delegateSessions, body }
 *   agents   all agents of the project [{ name, description, model }] — names, descriptions, „Agent hinzufügen“
 *   ruleName id → shown name of a rule set (optional)
 *   on       the line the chat is about (marked)
 */
export const LINES = ['may', 'skills', 'rules', 'model', 'more'];
const MODES = ['new', 'last', 'fixed'];
const KNOWN_MODELS = ['inherit', 'sonnet', 'opus', 'haiku'];
const asList = v => (Array.isArray(v) ? v : []);
const join = l => (l.length ? l.join(' · ') : '–');
// a tool without its own text keeps its name (Read, Grep … in a file written by hand)
const tool = v => { const k = 'ag.tool.' + v, s = t(k); return s === k ? v : s; };
const model = m => (KNOWN_MODELS.includes(m || 'inherit') ? t('ag.model.' + (m || 'inherit')) : m);
/** What a line says (also the head of its part in the agent's Einstellungen, AgentsView). */
export function cardValue(x, key, ruleName = id => id) {
  x = x || {};
  if (key === 'may') { const l = asList(x.tools).filter(v => !v.startsWith('mcp:')); return l.length ? join(l.map(tool)) : t('agc.mayAll'); }
  if (key === 'skills') return join(asList(x.skills));
  if (key === 'rules') return join(asList(x.rules).map(ruleName));
  if (key === 'model') return model(x.model);
  const parts = [['ag.cap.modules', x.modules], ['dp.title', x.docs], ['md.conv', x.conventions], ['hk.title', x.hooks],
    ['mcp.title', asList(x.tools).filter(v => v.startsWith('mcp:')).map(v => v.slice(4))]].filter(([, l]) => asList(l).length);
  return parts.length ? parts.map(([k, l]) => t(k) + ': ' + asList(l).join(', ')).join(' · ') : t('agc.more.none');
}

export default {
  name: 'AgentCard',
  components: { AiMark },
  props: {
    agent: { type: Object, required: true },
    agents: { type: Array, default: () => [] },
    ruleName: { type: Function, default: id => id },
    readonly: Boolean,
    on: { type: String, default: '' },
  },
  emits: ['edit', 'change'],
  setup(props, { emit }) {
    const st = reactive({ open: false });
    const a = computed(() => props.agent || {});
    const list = v => (Array.isArray(v) ? v : []);
    const value = key => cardValue(a.value, key, props.ruleName);
    const quiet = key => value(key) === '–' || value(key) === t('agc.more.none') || value(key) === t('agc.mayAll');
    const of = name => props.agents.find(x => x.name === name) || { name, description: '', model: '' };
    const delegates = computed(() => list(a.value.delegates).map(of));
    const modeOf = name => (a.value.delegateSessions || {})[name] || 'new';
    const others = computed(() => props.agents.filter(x => x.name !== a.value.name && !list(a.value.delegates).includes(x.name)));
    function setMode(name, mode) { emit('change', { delegateSessions: { ...(a.value.delegateSessions || {}), [name]: mode } }); }
    function drop(name) {
      const s = { ...(a.value.delegateSessions || {}) }; delete s[name];
      emit('change', { delegates: list(a.value.delegates).filter(x => x !== name), delegateSessions: s });
    }
    function add(e) {
      const name = e.target.value; e.target.value = '';
      if (name) emit('change', { delegates: [...list(a.value.delegates), name] });
    }
    const modelPick = computed(() => { const m = a.value.model || 'inherit'; return KNOWN_MODELS.includes(m) ? m : 'other'; });
    function pickModel(v) { if (v === '__other') { emit('edit', 'model'); return; } if (v !== 'other' && v !== (a.value.model || 'inherit')) emit('change', { model: v }); }
    return { st, t, a, LINES, MODES, KNOWN_MODELS, modelPick, pickModel, value, quiet, delegates, modeOf, others, setMode, drop, add, emit };
  },
  template: `
  <div class="locks ac-card" :class="{ 'ac-ro': readonly }">
    <h4>{{ t('agc.h') }}<span>{{ readonly ? t('agc.ro') : t('agc.hint') }}</span></h4>
    <div class="ac-who">
      <AiMark :model="a.model || ''" />
      <div><b>{{ a.name || t('ag.a.new') }}</b><p v-if="a.description">{{ a.description }}</p></div>
    </div>
    <template v-for="k in LINES" :key="k">
      <!-- the model is picked right here (the person asked for it on the page); „anderes …“ opens the field for any name -->
      <div v-if="k === 'model' && !readonly" class="ac-line ac-model" :class="{ 'ac-on': on === k }">
        <span>{{ t('agc.l.model') }}</span>
        <select class="inp ac-msel" :value="modelPick" :aria-label="t('agc.l.model')" @change="pickModel($event.target.value)">
          <option v-for="m in KNOWN_MODELS" :key="m" :value="m">{{ t('ag.model.' + m) }}</option>
          <option v-if="modelPick === 'other'" value="other">{{ a.model }}</option>
          <option value="__other">{{ t('sag.model.other') }}</option>
        </select>
        <button type="button" class="ac-more" :title="t('agc.ask', { what: t('agc.l.model') })" :aria-label="t('agc.ask', { what: t('agc.l.model') })" @click="emit('edit', 'model')">›</button>
      </div>
      <button v-else type="button" class="ac-line" :class="{ 'ac-quiet': quiet(k), 'ac-on': on === k }" :disabled="readonly"
        :title="readonly ? null : t('agc.ask', { what: t('agc.l.' + k) })" @click="emit('edit', k)">
        <span>{{ t('agc.l.' + k) }}</span><span>{{ value(k) }}</span><i aria-hidden="true">{{ readonly ? '' : '›' }}</i>
      </button>
    </template>
    <div class="ac-sub"><span>{{ t('agc.to') }}</span><small>{{ t('agc.toHint') }}</small></div>
    <div class="ac-list">
      <div v-for="d in delegates" :key="d.name" class="ac-to">
        <AiMark :model="d.model || ''" size="chip" />
        <span class="ac-to-n"><b>{{ d.name }}</b><small>{{ d.description }}</small></span>
        <span v-if="readonly" class="ac-mem">{{ t('agc.mem.' + modeOf(d.name)) }}</span>
        <select v-else class="ac-sel" :value="modeOf(d.name)" :aria-label="t('agc.memOf', { name: d.name })" @change="setMode(d.name, $event.target.value)">
          <option v-for="m in MODES" :key="m" :value="m">{{ t('agc.mem.' + m) }}</option>
        </select>
        <button v-if="!readonly" class="ac-x" type="button" :aria-label="t('agc.drop', { name: d.name })" @click="drop(d.name)">×</button>
      </div>
      <p v-if="!delegates.length" class="hintline" style="margin:8px 0">{{ t('agc.toNone') }}</p>
    </div>
    <div v-if="!readonly" class="ac-add">
      <select class="ac-addbtn" :aria-label="t('agc.add')" :disabled="!others.length" @change="add">
        <option value="">+ {{ t('agc.add') }}</option>
        <option v-for="o in others" :key="o.name" :value="o.name">{{ o.name }}{{ o.description ? ' · ' + (o.description.length > 48 ? o.description.slice(0, 47) + '…' : o.description) : '' }}</option>
      </select>
    </div>
    <div class="ac-sub"><span>{{ t('agc.how') }}</span><button v-if="a.body" class="link" type="button" style="padding:0" :aria-expanded="String(st.open)" @click="st.open = !st.open">{{ st.open ? t('agc.fold') : t('agc.unfold') }}</button></div>
    <div class="ac-how" :class="{ 'ac-open': st.open }"><p>{{ a.body || t('agc.howNone') }}</p></div>
  </div>`,
};
