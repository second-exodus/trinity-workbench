import { reactive, computed, watch } from 'vue';
import { t } from '../core/i18n.js';
import { weights, weightOf, saveWeight, CHOICES, VERIFY, choiceOf, fromChoice } from '../core/weights.js';
import { onWeights } from '../core/live.js';

/**
 * Einstellungen der Gewichtung in einem Editor (engine/lib/weights.js). For one item (`item`,
 * "rule:security"): how important it is, when it is checked and for whom — saved at once, one commit.
 *   Wie wichtig?   Optional · Empfohlen · Pflicht, erinnern · Pflicht, blockieren
 *   Wann prüfen?   vor dem ersten Schreiben · bevor die KI fertig meldet
 *   Gilt für       wer es verknüpft · jeden Agent
 *   Prüfen durch   nichts · Skript (aus <brain>/hooks/scripts/) · Prüf-Agent — once per run, on the changed files
 * Whether it was read comes from the Verlauf; read is not the same as followed.
 *
 * The buttons never wait: the engine writes the weight at once and runs the check entries and the commit
 * in the background, at most 20 s (engine/lib/weights-commit.js). The line under the choice says how far
 * it is — speichert, dauert lange, gespeichert, fehlgeschlagen — from the live event „weights“.
 */
export default {
  props: { item: { type: String, required: true } },
  setup(props) {
    // state: '' | saving | slow | done | local | fail; job: the last save of this item, older events are ignored
    const st = reactive({ state: '', job: '', seconds: 0, why: '', pickScript: false });
    const w = computed(() => weightOf(props.item));
    const choice = computed(() => choiceOf(w.value));
    watch(() => props.item, () => { st.state = ''; st.job = ''; });
    async function save(change) {
      st.state = 'saving'; st.why = ''; st.job = '';
      const cur = w.value || { check: 'before-write', for: 'linked' };
      const keep = { check: cur.check, for: cur.for, ...(cur.verify ? { verify: cur.verify, script: cur.script } : {}) };
      const next = change.choice !== undefined ? fromChoice(change.choice, keep) : { ...cur, ...change };
      const r = await saveWeight(props.item, next);
      if (!r.ok) { st.state = 'fail'; st.why = 'save'; return; }
      st.job = r.job || '';
      if (!st.job) st.state = 'local';
    }
    onWeights(e => {
      if (!e || !st.job || e.state === 'running') return;
      // a save that waits behind an earlier one of this item: that one taking long is ours too
      if (e.job !== st.job) { if (e.key === props.item && e.state === 'slow' && st.state === 'saving') { st.state = 'slow'; st.seconds = e.seconds || 0; } return; }
      st.state = e.state; st.seconds = e.seconds || 0; st.why = e.error || '';
    });
    const retry = () => save({});
    const line = computed(() => {
      if (st.state === 'saving') return t('wt.saving');
      if (st.state === 'slow') return t('wt.slow', { s: st.seconds });
      if (st.state === 'done') return t('wt.saved');
      if (st.state === 'local') return t('wt.savedLocal');
      if (st.state === 'fail') return st.why === 'save' ? t('wt.fail') : st.why === 'timeout' ? t('wt.timeout', { s: 20 }) : t('wt.commitFail', { why: st.why });
      return '';
    });
    // "Skript" needs a script first: the choice opens the list, picking one saves
    const verifyOf = computed(() => (st.pickScript ? 'script' : (w.value && w.value.verify) || 'none'));
    function pickVerify(x) {
      if (x === 'script') { st.pickScript = true; return; }
      st.pickScript = false;
      save({ verify: x, script: '' });
    }
    async function pickScript(name) { if (!name) return; await save({ verify: 'script', script: name }); st.pickScript = false; }
    watch(() => props.item, () => { st.pickScript = false; });
    return { t, st, w, choice, save, retry, line, CHOICES, VERIFY, verifyOf, pickVerify, pickScript, weights };
  },
  template: `
  <div class="locks wt-pick">
    <h4><b>{{ t('wt.title') }}</b><span>{{ t('wt.hint') }}</span></h4>
    <div class="q-row"><span class="q-l">{{ t('wt.level') }}</span>
      <span class="seg" role="radiogroup" :aria-label="t('wt.level')"><button v-for="c in CHOICES" :key="c" type="button" role="radio" :aria-checked="String(choice === c)" @click="save({ choice: c })">{{ t('wt.c.' + c) }}</button></span>
      <small class="hintline">{{ t('wt.c.' + choice + '.text') }}</small></div>
    <p class="note hk-pad wt-state" :class="{ bad: st.state === 'fail', busy: st.state === 'saving' || st.state === 'slow' }" role="status" aria-live="polite"><template v-if="line">{{ line }}<button v-if="st.state === 'fail' && st.why !== 'save'" class="link" type="button" @click="retry">{{ t('wt.retry') }}</button></template></p>
    <template v-if="w">
      <div class="q-row"><span class="q-l">{{ t('wt.check') }}</span>
        <span class="seg" role="radiogroup" :aria-label="t('wt.check')"><button v-for="x in ['before-write', 'stop']" :key="x" type="button" role="radio" :aria-checked="String(w.check === x)" @click="save({ check: x })">{{ t('wt.check.' + x) }}</button></span></div>
      <div class="q-row"><span class="q-l">{{ t('wt.for') }}</span>
        <span class="seg" role="radiogroup" :aria-label="t('wt.for')"><button v-for="x in ['linked', 'always']" :key="x" type="button" role="radio" :aria-checked="String(w.for === x)" @click="save({ for: x })">{{ t('wt.for.' + x) }}</button></span>
        <small class="hintline">{{ t('wt.for.' + w.for + '.text') }}</small></div>
      <div class="q-row"><span class="q-l">{{ t('wt.verify') }}</span>
        <span class="seg" role="radiogroup" :aria-label="t('wt.verify')"><button v-for="x in VERIFY" :key="x" type="button" role="radio" :aria-checked="String(verifyOf === x)" @click="pickVerify(x)">{{ t('wt.verify.' + x) }}</button></span>
        <select v-if="verifyOf === 'script' && weights.scripts.length" class="inp" :value="w.script || ''" :aria-label="t('wt.verify.pick')" @change="pickScript($event.target.value)">
          <option value="">{{ t('wt.verify.pick') }}</option>
          <option v-for="s in weights.scripts" :key="s" :value="s">{{ s }}</option>
        </select>
        <small class="hintline">{{ verifyOf === 'script' && !weights.scripts.length ? t('wt.verify.noScripts') : t('wt.verify.' + verifyOf + '.text') }}</small></div>
    </template>
  </div>`,
};
