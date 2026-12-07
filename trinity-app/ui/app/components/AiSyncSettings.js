import { reactive, computed, onMounted } from 'vue';
import { t } from '../core/i18n.js';
import { api } from '../core/api.js';

/**
 * Einstellungen › PFC › Abgleich (T-C3RC steps 2 and 5; engine/lib/ai-sync.js, trinity-brain/ai/abgleich.json):
 *   Wer zusammenführt   the AI connection (Einstellungen › KI) that merges a copy an AI changed; empty = the first
 *   Je Puzzle-Art       ki (an AI merges, taken) · vorschlag (an AI merges, a person confirms) · brain · aus
 *   Wann                the base rule (start, after saving, every n minutes, only the button) and exceptions per AI,
 *                       per type or both
 *   KI-Ausgänge im Repo the folders Trinity writes for the AIs in Git or not (.gitignore block, out of the index)
 * Its own Speichern (the settings file is committed); the rest of the page keeps its ChangePanel.
 */
const clone = x => JSON.parse(JSON.stringify(x));

export default {
  setup() {
    const st = reactive({ data: null, draft: null, base: '', busy: false, msg: '', bad: false });
    async function load() {
      try {
        const d = await api.aiSync();
        st.data = d;
        st.draft = { ki: d.ki, regeln: clone(d.rules), wann: clone(d.wann), repo: d.repo };
        st.base = JSON.stringify(st.draft);
      } catch (e) { st.msg = e.message; st.bad = true; }
    }
    onMounted(load);
    const dirty = computed(() => !!st.draft && JSON.stringify(st.draft) !== st.base);
    const ais = computed(() => (st.data ? st.data.matrix.ais : []));
    function addException() { st.draft.wann.ausnahmen.push({ ai: '', type: '', wann: 'knopf' }); }
    async function save() {
      st.busy = true; st.msg = '';
      const before = JSON.parse(st.base);
      const body = { ki: st.draft.ki, regeln: st.draft.regeln, wann: { ...st.draft.wann, minuten: Number(st.draft.wann.minuten) || 5 }, ...(before.repo !== st.draft.repo ? { repo: st.draft.repo } : {}) };
      try {
        const r = await api.aiSyncSettings(body);
        if (r.ok === false) { st.msg = t('aiss.err', { value: r.value || r.error || '' }); st.bad = true; }
        else { st.msg = t('aiss.saved'); st.bad = false; await load(); }
      } catch (e) { st.msg = e.message; st.bad = true; }
      st.busy = false;
    }
    function reset() { st.draft = JSON.parse(st.base); st.msg = ''; }
    return { t, st, dirty, ais, addException, save, reset };
  },
  template: `
  <div v-if="st.draft" class="locks aiss">
    <h4>{{ t('aiss.title') }}<span>{{ t('aiss.sub') }}</span></h4>

    <div class="q-row"><span class="q-l">{{ t('aiss.who') }}</span>
      <select v-model="st.draft.ki" class="inp" :aria-label="t('aiss.who')">
        <option value="">{{ st.data.connections.length ? t('aiss.who.first', { name: st.data.connections[0].name }) : t('aiss.who.none') }}</option>
        <option v-for="c in st.data.connections" :key="c.id" :value="c.id">{{ c.name }}</option>
      </select><small class="hintline">{{ t('aiss.who.hint') }}</small></div>

    <div class="q-row aiss-top"><span class="q-l">{{ t('aiss.rules') }}</span>
      <div class="aiss-grid">
        <template v-for="ty in st.data.types" :key="ty">
          <span>{{ t('aie.t.' + ty) }}</span>
          <select v-model="st.draft.regeln[ty]" class="inp" :aria-label="t('aiss.rules') + ': ' + t('aie.t.' + ty)">
            <option v-for="r in st.data.ruleValues" :key="r" :value="r">{{ t('aiss.r.' + r) }}</option>
          </select>
        </template>
      </div><small class="hintline">{{ t('aiss.rules.hint') }}</small></div>

    <div class="q-row"><span class="q-l">{{ t('aiss.when') }}</span>
      <span class="aiss-when">
        <select v-model="st.draft.wann.grund" class="inp" :aria-label="t('aiss.when')"><option v-for="w in st.data.wannValues" :key="w" :value="w">{{ t('aiss.w.' + w) }}</option></select>
        <label v-if="st.draft.wann.grund === 'minuten' || st.draft.wann.ausnahmen.some(a => a.wann === 'minuten')" class="aiss-min">{{ t('aiss.every') }}
          <input v-model.number="st.draft.wann.minuten" class="inp" type="number" min="1" max="1440" :aria-label="t('aiss.every')"> {{ t('aiss.minutes') }}</label>
      </span><small class="hintline">{{ t('aiss.when.hint') }}</small></div>

    <div class="q-row aiss-top"><span class="q-l">{{ t('aiss.except') }}</span>
      <div class="aiss-ex">
        <div v-for="(a, i) in st.draft.wann.ausnahmen" :key="i" class="aiss-exrow">
          <select v-model="a.ai" class="inp" :aria-label="t('aiss.ex.ai')"><option value="">{{ t('aiss.ex.allai') }}</option><option v-for="x in ais" :key="x.id" :value="x.id">{{ x.name }}</option></select>
          <select v-model="a.type" class="inp" :aria-label="t('aiss.ex.type')"><option value="">{{ t('aiss.ex.alltype') }}</option><option v-for="ty in st.data.types" :key="ty" :value="ty">{{ t('aie.t.' + ty) }}</option></select>
          <select v-model="a.wann" class="inp" :aria-label="t('aiss.when')"><option v-for="w in st.data.wannValues" :key="w" :value="w">{{ t('aiss.w.' + w) }}</option></select>
          <button class="link" type="button" :aria-label="t('aiss.ex.remove')" @click="st.draft.wann.ausnahmen.splice(i, 1)">✕</button>
        </div>
        <button class="link" type="button" @click="addException">{{ t('aiss.ex.add') }}</button>
      </div></div>

    <div class="q-row aiss-top"><span class="q-l">{{ t('aiss.repo') }}</span>
      <div class="aiss-repo"><label class="aiss-chk"><input v-model="st.draft.repo" type="checkbox"> {{ t('aiss.repo.on') }}</label>
        <small class="hintline">{{ st.draft.repo ? t('aiss.repo.yes') : t('aiss.repo.no') }}</small>
        <div v-if="st.data.outputs.length" class="aiss-out"><code v-for="o in st.data.outputs" :key="o">{{ o }}</code></div></div></div>

    <p v-if="st.msg" :class="st.bad ? 'err' : 'note'" role="status">{{ st.msg }}</p>
    <div class="row"><span class="sp"></span>
      <button class="btn" type="button" :disabled="!dirty || st.busy" @click="reset">{{ t('aie.cancel') }}</button>
      <button class="btn primary" type="button" :disabled="!dirty || st.busy" @click="save">{{ t('aiss.save') }}</button></div>
  </div>`,
};
