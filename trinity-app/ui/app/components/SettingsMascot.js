import { ref, computed, onMounted } from 'vue';
import { t } from '../core/i18n.js';
import { look, motionOn } from '../core/look.js';
import { walkMascot, mascotNow, mascotPics, loadCompanyMascot } from '../core/mascot.js';
import { platform } from '../core/platform.js';
import SettingsCompanyMascot from './SettingsCompanyMascot.js';

/**
 * Maskottchen, the section at the end of Einstellungen › Aussehen in the workbench (components/LookSettings.js; docs/maskottchen.md): the figure (Mnemo, or the company's own mascot when
 * the admin of trinity-internal set one, 1.66), how often it walks once through the top bar (look.mascot, only for this
 * person) and a button that lets it walk now.
 */
const OFTEN = ['rare', 'very-rare', 'never'];
const PICS = ['w1', 'w2', 'w3', 'front', 'wave'];

export default {
  components: { SettingsCompanyMascot },
  setup() {
    const company = computed(() => mascotNow.company);
    const pics = computed(() => mascotPics());
    const name = computed(() => (company.value && company.value.name) || 'Mnemo');
    // the hint at „Figur“: where it comes from; with an internal but none of its own, until the company sets one
    const hint = computed(() => (company.value ? t('msc.who.company') : platform.url ? t('msc.who.until') : t('msc.who.hint')));
    const about = computed(() => (company.value ? t('msc.company', { company: platform.title || platform.organization || 'trinity-internal' }) : t('msc.mnemo')));
    onMounted(() => { loadCompanyMascot(); });
    const busy = ref(false);
    async function walk() { busy.value = true; try { await walkMascot(); } finally { busy.value = false; } }
    return { t, look, motionOn, OFTEN, PICS, pics, name, hint, about, busy, walk };
  },
  template: `
  <div class="msc">
    <SettingsCompanyMascot />
    <p class="p ea-lead">{{ t('msc.lead') }}</p>
    <div class="locks foldable">
      <h4 tabindex="0" role="button" aria-expanded="true">{{ t('msc.who') }}<span>{{ hint }}</span></h4>
      <div class="msc-who">
        <div class="msc-pics"><img v-for="n in PICS" :key="n" :src="pics[n]" alt=""></div>
        <div><b>{{ name }}</b><small>{{ about }}</small></div>
      </div>
    </div>
    <div class="locks foldable">
      <h4 tabindex="0" role="button" aria-expanded="true">{{ t('msc.often') }}<span>{{ t('msc.often.hint') }}</span></h4>
      <div class="srow">
        <b>{{ t('msc.often.label') }}</b><small>{{ t('msc.often.when') }}</small>
        <div class="seg" role="radiogroup" :aria-label="t('msc.often.label')">
          <button v-for="o in OFTEN" :key="o" type="button" role="radio" :aria-checked="String(look.mascot === o)" @click="look.mascot = o">{{ t('msc.often.' + o) }}</button>
        </div>
      </div>
      <div class="srow">
        <b>{{ t('msc.try') }}</b><small>{{ motionOn() ? t('msc.try.hint', { name }) : t('msc.try.still') }}</small>
        <span class="ea-ctl"><button class="btn" type="button" :disabled="busy || !motionOn()" @click="walk">{{ t('msc.try.go') }}</button></span>
      </div>
    </div>
  </div>`,
};
