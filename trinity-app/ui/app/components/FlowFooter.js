import { computed } from 'vue';
import { t } from '../core/i18n.js';
import { app, setup, show, closeFlow, conceptGo, CONCEPT_SLIDES, isSetUp } from '../core/store.js';
import { s3, steps, stepKey, canNext, next, later, back, way, resetRun, againRun, doneRun, choiceList } from '../core/setup3.js';

/**
 * The footer bar of every flow (design standard F): Back left (invisible on the first step), progress in the middle,
 * Next right. Always at the bottom, at every width, so the buttons never move. The setup (Setup v3) moves through
 * core/setup3.js; its Next button says what happens on the last step of each way.
 */
export default {
  setup() {
    const running = computed(() => s3.run.active || s3.run.items.length > 0);
    // what Next says: on the first slide the way, on the last one what it does
    const nextLabel = computed(() => {
      const k = stepKey(), w = way(), last = s3.step === steps().length - 1;
      if (k === 'detect') {
        if (s3.detectError && !s3.detect) return t('abl.again');
        const c = s3.choice && choiceList().find(x => x[0] === s3.picked);
        return c ? t(c[1]) : t('s3.next.' + w);
      }
      if (k === 'scope') return t('s3.next.analyse');
      if (last) return t('s3.next.last.' + w);
      return t('nav.next');
    });
    // optional steps can be left out (the link says so, not a sentence on the slide)
    // her voice: „Später“ keeps the one she has (it can be chosen any time in Einstellungen › Trinity › Stimme)
    const skippable = computed(() => { const k = stepKey(); return k === 'connect' || k === 'stimme' || ((k === 'internal' || k === 'community') && !s3.offers[k]?.connected); });
    const skipLabel = computed(() => (stepKey() === 'stimme' ? t('s3.stimme.later') : t('nav.skip')));
    // the end of the explanation: set up already there is only the way into the workbench
    function startSetup() { setup.step = 0; setup.run = { active: false, items: [], error: null, done: false }; show('setup'); }
    const backToSlides = () => { show('concept'); app.conceptIndex = CONCEPT_SLIDES - 1; };
    return { app, s3, t, show, closeFlow, conceptGo, CONCEPT_SLIDES, steps, canNext, next, back, resetRun, againRun, doneRun, running, nextLabel, way, skippable, skipLabel, later, startSetup, backToSlides, isSetUp, bench, benchNext, benchSkip, benchFinish, benchOpen, STEPS };
  },
  template: `
  <footer class="flowbar">
    <div class="flowbar-in" :class="'for-' + app.screen">
      <template v-if="app.screen === 'concept'">
        <button class="btn" type="button" :style="{ visibility: app.conceptIndex === 0 ? 'hidden' : 'visible' }" @click="conceptGo(-1)">{{ t('nav.back') }}</button>
        <div class="dots" aria-hidden="true"><i v-for="n in CONCEPT_SLIDES" :key="n" :class="{ on: n - 1 === app.conceptIndex }"></i></div>
        <div class="row">
          <button class="link" type="button" @click="show('bridge')">{{ t('nav.skip') }}</button>
          <button class="btn primary" type="button" @click="conceptGo(1)">{{ app.conceptIndex === CONCEPT_SLIDES - 1 ? t('nav.done') : t('nav.next') }}</button>
        </div>
      </template>

      <template v-else-if="app.screen === 'bridge'">
        <button class="btn" type="button" @click="backToSlides">{{ t('nav.back') }}</button>
        <div class="dots" aria-hidden="true"><i v-for="n in CONCEPT_SLIDES + 1" :key="n" :class="{ on: n === CONCEPT_SLIDES + 1 }"></i></div>
        <button v-if="isSetUp()" class="btn primary" type="button" @click="closeFlow">{{ t('bridge.done.go') }}</button>
        <div v-else class="row">
          <button class="btn" type="button" @click="closeFlow">{{ t('abl.bridge.later') }}</button>
          <button class="btn primary" type="button" @click="startSetup">{{ t('bridge.start') }}</button>
        </div>
      </template>

      <!-- the setup's intro is on screen: it has its own „Setup starten“; Next here would move the steps unseen behind it -->
      <template v-else-if="app.screen === 'setup' && s3.introOn && !running"><span></span></template>

      <template v-else-if="app.screen === 'setup' && !running">
        <button class="btn" type="button" :style="{ visibility: s3.step === 0 ? 'hidden' : 'visible' }" @click="back">{{ t('nav.back') }}</button>
        <div class="dots" aria-hidden="true"><i v-for="(k, i) in steps()" :key="k" :class="{ on: i === s3.step }"></i></div>
        <!-- set up already: „Workbench öffnen“ is the quiet way out, not the call — the slide offers running it again -->
        <div class="row">
          <button v-if="skippable" class="link" type="button" @click="later">{{ skipLabel }}</button>
          <button class="btn" :class="{ primary: way() !== 'done' }" type="button" :disabled="!canNext()" @click="next">{{ nextLabel }}</button>
        </div>
      </template>

      <template v-else-if="app.screen === 'setup' && s3.run.error">
        <button class="btn" type="button" @click="resetRun">{{ t('nav.back') }}</button>
        <span class="mid">{{ t('step.run') }}</span>
        <button class="btn primary" type="button" @click="againRun">{{ t('abl.again') }}</button>
      </template>

      <template v-else-if="app.screen === 'setup' && s3.run.done">
        <span></span>
        <div class="dots" aria-hidden="true"><i v-for="n in s3.run.total" :key="n" :class="{ on: n === s3.run.total }"></i></div>
        <button class="btn primary" type="button" @click="doneRun">{{ t('nav.done') }}</button>
      </template>

      <template v-else>
        <span></span><span class="mid">{{ t('step.run') }}</span><span></span>
      </template>
    </div>
  </footer>`,
};
