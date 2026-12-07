import { computed, reactive, nextTick, watch, ref } from 'vue';
import { t } from '../core/i18n.js';
import { api } from '../core/api.js';
import Avatar from './Avatar.js';

/**
 * The Absprache of a Werkraum (design entwicklung/design/werkraum-sichtbar.html, contract A11 1.45; docs/werkraum.md):
 * one list, oldest on top, of what agents and people say to all (talk: plan when an agent signs in, say), the Verlauf
 * as small lines, and every Danger-Zone as a block with its thread and Annehmen / Ablehnen. People write below.
 * Agents write with trinity_workroom sagen (any AI over Trinity's MCP). The parent (components/PlatformWorkroom.js)
 * keeps the full thread of a zone (proposal, assign): „Klären ›“ opens it.
 */
export default {
  components: { Avatar },
  props: {
    s: { type: Object, required: true },        // the WerkraumState (with me, mine)
    pid: { type: String, required: true },      // the project ("local" = this one)
    line: { type: Function, required: true },   // an event in words (the parent's)
    who: { type: Function, required: true },
    mayAct: { type: Function, required: true },
    voted: { type: Function, required: true },
  },
  emits: ['zone', 'decide', 'said'],
  setup(props, { emit }) {
    const st = reactive({ show: 'all', text: '', busy: false, err: '' });
    const box = ref(null);
    const agentOf = id => props.s.agents.find(a => a.id === id);
    const when = iso => { const d = new Date(iso); return isNaN(d) ? '' : d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }); };
    const openZones = computed(() => props.s.zones.filter(z => z.state === 'open'));
    // one list in time order: talk, the Verlauf (a zone's event becomes its block), the zones
    const items = computed(() => {
      const zones = new Map(props.s.zones.map(z => [z.id, z]));
      const out = [];
      for (const x of props.s.talk || []) out.push({ id: x.id, at: x.at, type: 'talk', x });
      for (const e of props.s.events || []) {
        if (e.kind === 'zone' && zones.has(e.zone)) { out.push({ id: e.id, at: e.at, type: 'zone', z: zones.get(e.zone) }); zones.delete(e.zone); }
        else if (e.kind !== 'zone') out.push({ id: e.id, at: e.at, type: 'ev', e });
      }
      for (const z of zones.values()) out.push({ id: z.id, at: z.at, type: 'zone', z });
      const all = out.sort((a, b) => String(a.at).localeCompare(String(b.at)));
      return (st.show === 'zones' ? all.filter(i => i.type === 'zone') : all).slice(-120);
    });
    const speaker = x => { const a = x.agent && agentOf(x.agent); return a ? a.name : x.agent ? t('wr.gone') : x.by.name; };
    const forWhom = x => (x.agent ? x.by.name : '');
    const zoneSays = m => { const a = m.agent && agentOf(m.agent); return a ? a.name : m.by.name; };
    // keep the newest in view
    const toEnd = () => nextTick(() => { const b = box.value; if (b) b.scrollTop = b.scrollHeight; });
    watch(() => items.value.length, toEnd, { immediate: true });
    async function send() {
      const text = st.text.trim();
      if (!text || props.s.example) return;
      st.busy = true; st.err = '';
      const r = await api.werkraumPost('talk', { id: props.pid, text }).catch(() => ({ ok: false }));
      st.busy = false;
      if (!r.ok) { st.err = t('wr.err.' + (r.error || 'server')); return; }
      st.text = ''; emit('said');
    }
    return { t, st, box, items, openZones, when, speaker, forWhom, zoneSays, send };
  },
  template: `
  <div class="wrt">
    <span class="seg wrt-seg" role="radiogroup" :aria-label="t('wr.talk.filter')">
      <button type="button" role="radio" :aria-checked="String(st.show === 'all')" @click="st.show = 'all'">{{ t('wr.talk.all') }}</button>
      <button type="button" role="radio" :aria-checked="String(st.show === 'zones')" @click="st.show = 'zones'">{{ t('wr.dz.many') }}<small v-if="openZones.length"> {{ openZones.length }}</small></button>
    </span>
    <div ref="box" class="wrt-list" role="log" aria-live="polite">
      <p v-if="!items.length" class="tf-empty">{{ st.show === 'zones' ? t('wr.talk.nozone') : t('wr.talk.none') }}</p>
      <template v-for="i in items" :key="i.id">
        <div v-if="i.type === 'ev'" class="wrt-sys">{{ line(i.e) }} · {{ when(i.at) }}</div>
        <div v-else-if="i.type === 'talk'" class="wrt-m" :class="{ plan: i.x.kind === 'plan' }">
          <span class="wrt-mh"><Avatar class="wr-av s" :size="20" :name="i.x.by.name" :id="i.x.by.id" /><b>{{ speaker(i.x) }}</b><small v-if="forWhom(i.x)">{{ t('wr.for', { name: forWhom(i.x) }) }}</small><small>{{ when(i.at) }}</small><span v-if="i.x.kind === 'plan'" class="wrt-tag">{{ t('wr.talk.plan') }}</span></span>
          <span class="wrt-mb">{{ i.x.text }}</span>
        </div>
        <div v-else class="wrt-zone" :class="{ soft: i.z.mode === 'weich', done: i.z.state !== 'open' }">
          <span class="wrt-mh"><span class="wrt-tag dz">{{ t('wr.dz') }} · {{ t('wr.dz.' + i.z.mode) }}</span><code>{{ i.z.area }}</code><small>{{ i.z.agents.map(who).join(' · ') }}</small></span>
          <div v-for="m in i.z.messages.slice(-4)" :key="m.id" class="wrt-m" :class="m.kind">
            <span class="wrt-mh"><b>{{ zoneSays(m) }}</b><small v-if="m.agent">{{ t('wr.for', { name: m.by.name }) }}</small><small>{{ when(m.at) }}</small></span>
            <span class="wrt-mb">{{ m.text }}</span>
          </div>
          <div class="wrt-acts">
            <small v-if="i.z.state !== 'open'" class="hintline">{{ t('wr.res.' + i.z.resolution.how) }}</small>
            <small v-else class="hintline">{{ i.z.mode === 'hart' ? t('wr.votes.hart') : t('wr.votes.weich') }}</small>
            <span class="wr-sp"></span>
            <template v-if="i.z.state === 'open' && i.z.proposal && mayAct(i.z) && !voted(i.z) && !s.example">
              <button class="btn primary sm" type="button" @click="$emit('decide', i.z, 'accept')">{{ t('wr.accept') }}</button>
              <button class="link" type="button" @click="$emit('decide', i.z, 'reject')">{{ t('wr.reject') }}</button>
            </template>
            <button v-if="i.z.state === 'open' && !s.example" class="link" type="button" @click="$emit('zone', i.z)">{{ t('wr.clarify') }} ›</button>
          </div>
        </div>
      </template>
    </div>
    <p v-if="st.err" class="err" role="alert">{{ st.err }}</p>
    <form class="wrt-say" @submit.prevent="send">
      <input v-model="st.text" class="inp" :placeholder="t('wr.talk.ph')" :aria-label="t('wr.talk.ph')" maxlength="4000" :disabled="s.example">
      <button class="btn" type="submit" :disabled="st.busy || !st.text.trim() || s.example">{{ t('wr.say') }}</button>
    </form>
  </div>`,
};
