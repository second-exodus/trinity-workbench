import { ref } from 'vue';
import { t } from '../core/i18n.js';

/**
 * CommunityBits — the small parts the community dialogs share (S4b, design trinity-community-s4b.html):
 *   <CmKv :rows="[[label, value, mono?]]" />     label and value in two columns
 *   <CmChk :ok="true" :text="…" :sub="…" />      a check line: ✓ or –, a sentence, a small line below
 *   <CmSteps :n="2" />                           Angaben · Pushen · Anmelden, the step one is on (4 = all done)
 *   <CmCmd :text="git push origin main v1" />    a command or an address with „Kopieren“
 */
export const CmKv = {
  props: { rows: { type: Array, default: () => [] } },
  template: `<div class="cmw-kv"><template v-for="(r, i) in rows" :key="i"><span>{{ r[0] }}</span><span :class="{ mono: r[2] }">{{ r[1] }}<small v-if="r[3]" class="hintline"> · {{ r[3] }}</small></span></template></div>`,
};

export const CmChk = {
  props: { ok: Boolean, text: { type: String, default: '' }, sub: { type: String, default: '' } },
  template: `<div class="cmw-chk" :class="{ no: !ok }"><i aria-hidden="true">{{ ok ? '✓' : '–' }}</i><span>{{ text }}<small v-if="sub">{{ sub }}</small></span></div>`,
};

export const CmSteps = {
  props: { n: { type: Number, default: 1 } },
  setup() { return { t, names: ['cmw.step.data', 'cmw.step.push', 'cmw.step.announce', 'cmw.media.title'] }; },
  template: `<div class="cmw-steps"><span v-for="(s, i) in names" :key="s" :class="{ on: i + 1 === n, done: i + 1 < n }" :aria-current="i + 1 === n ? 'step' : null"><i>{{ i + 1 < n ? '✓' : i + 1 }}</i>{{ t(s) }}</span></div>`,
};

export const CmCmd = {
  props: { text: { type: String, default: '' } },
  setup(props) {
    const done = ref(false);
    async function copy() {
      try { await navigator.clipboard.writeText(props.text); done.value = true; setTimeout(() => { done.value = false; }, 1600); } catch { /* the text can still be selected */ }
    }
    return { t, done, copy };
  },
  template: `<div class="cmw-cmd"><code class="mono">{{ text }}</code><button type="button" class="btn sm" @click="copy">{{ done ? t('cmw.copied') : t('cmw.copy') }}</button></div>`,
};
