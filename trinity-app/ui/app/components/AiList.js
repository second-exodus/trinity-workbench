import { reactive, computed, onMounted } from 'vue';
import { t } from '../core/i18n.js';
import { api } from '../core/api.js';
import AiEntryForm from './AiEntryForm.js';
import OwnAreas from './OwnAreas.js';
import ConfirmRow from './ConfirmRow.js';

/**
 * Einstellungen › PFC › KIs im Abgleich (T-JW39): the AIs that are compared, their own areas, and „KI hinzufügen“.
 * A known AI (switched off so far) only needs its name; a new one brings its places (AiEntryForm).
 */
export default {
  components: { AiEntryForm, OwnAreas, ConfirmRow },
  emits: ['changed'],
  setup(props, { emit }) {
    const st = reactive({ data: null, open: '', areas: [], add: false, pick: '', busy: false, msg: '', bad: false, off: '' });
    async function load() { try { st.data = await api.aiSystems(); } catch (e) { st.msg = e.message; st.bad = true; } }
    onMounted(load);
    const on = computed(() => (st.data ? st.data.entries.filter(e => e.on) : []));
    const more = computed(() => (st.data ? [...st.data.entries.filter(e => !e.on).map(e => ({ id: 'has:' + e.id, name: e.name })),
      ...st.data.templates.filter(x => !st.data.entries.some(e => e.id === x.id)).map(x => ({ id: 'new:' + x.id, name: x.name })), { id: 'new:own', name: t('aie.own') }] : []));
    const own = e => e.rows.filter(r => r.type === 'eigen').map(r => ({ name: r.name, where: r.where }));
    const std = e => e.rows.filter(r => r.type !== 'eigen' && r.where);
    function edit(e) { st.open = st.open === e.id ? '' : e.id; st.areas = own(e); st.off = ''; st.msg = ''; }
    function startAdd() { st.add = !st.add; st.pick = more.value[0] ? more.value[0].id : ''; st.areas = []; st.open = ''; st.msg = ''; }
    async function set(id, body, name) {
      st.busy = true; st.msg = '';
      try {
        const r = await api.aiSystemSetup(id, body);
        st.bad = !r.ok;
        st.msg = r.ok ? t('aiss.saved') : t('aie.err.' + (['area.name', 'area.where', 'area.twice', 'outside'].includes(r.error) ? r.error : 'other'), { value: r.value || '' });
        if (r.ok) { st.open = ''; st.add = false; await load(); emit('changed'); }
      } catch (e) { st.msg = e.message; st.bad = true; }
      st.busy = false;
    }
    async function saved(x) { st.add = false; await load(); st.msg = t('aie.added', { name: x.name }); st.bad = false; emit('changed'); }
    return { t, st, on, more, own, std, edit, startAdd, set, saved };
  },
  template: `
  <div v-if="st.data" class="locks aie-list">
    <h4>{{ t('aie.ais') }}</h4>
    <template v-for="e in on" :key="e.id">
      <div class="aie-ai"><span class="aisv-ai" :style="{ '--c': e.color }">{{ e.short }}</span><b>{{ e.name }}</b>
        <small class="hintline">{{ own(e).map(a => a.name).join(', ') }}</small>
        <button class="btn sm" type="button" :aria-expanded="String(st.open === e.id)" @click="edit(e)">{{ t('abg.change') }}</button></div>
      <div v-if="st.open === e.id" class="aie-edit">
        <div v-for="(r, i) in std(e)" :key="i" class="q-row aie-place"><span>{{ t('aie.t.' + r.type) }}</span><code>{{ r.where }}</code></div>
        <OwnAreas :areas="st.areas" />
        <ConfirmRow v-if="st.off === e.id" :question="t('aie.off.ask', { name: e.name })" :yes="t('aie.off')" :busy="st.busy" @yes="set(e.id, { on: false })" @no="st.off = ''" />
        <div v-else class="aie-foot"><button v-if="!e.primary" class="link" type="button" @click="st.off = e.id">{{ t('aie.off') }}</button><span class="sp"></span>
          <button class="btn primary" type="button" :disabled="st.busy" @click="set(e.id, { areas: st.areas })">{{ t('aiss.save') }}</button></div>
      </div>
    </template>
    <p v-if="st.msg" class="aie-msg" :class="st.bad ? 'err' : 'note'" role="status">{{ st.msg }}</p>
    <div class="aie-foot"><button class="btn" type="button" :aria-expanded="String(st.add)" @click="startAdd">{{ t('aie.add') }}</button></div>
    <div v-if="st.add" class="aie-edit">
      <div class="q-row"><span class="q-l">{{ t('aie.which') }}</span><select v-model="st.pick" class="inp" :aria-label="t('aie.which')"><option v-for="m in more" :key="m.id" :value="m.id">{{ m.name }}</option></select></div>
      <template v-if="st.pick.startsWith('has:')"><OwnAreas :areas="st.areas" />
        <div class="aie-foot"><span class="sp"></span><button class="btn" type="button" @click="st.add = false">{{ t('aie.cancel') }}</button>
          <button class="btn primary" type="button" :disabled="st.busy" @click="set(st.pick.slice(4), { areas: st.areas, on: true })">{{ t('aie.save') }}</button></div></template>
      <AiEntryForm v-else-if="st.pick" :key="st.pick" :data="st.data" :template="st.pick.slice(4)" @saved="saved" @cancel="st.add = false" />
    </div>
  </div>`,
};
