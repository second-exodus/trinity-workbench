import { ref, computed, watch, nextTick, onBeforeUnmount } from 'vue';
import { t } from '../core/i18n.js';
import { fokus, profileOf, leftNow, fmt, total, control, closeModal, prefs, audioOf } from '../core/focus.js';
import { createRing } from '../face/ring.js';
import { useLayer } from '../core/layers.js';
import { Icon } from './Icon.js';

/**
 * „Fokus geschafft“ / „Pause vorbei“ (App.js, over every screen): opens when a phase is over and Fokus ›
 * Einstellungen › Anzeige says „Fenster ploppt in der App auf“ (core/focus.js → onFokusEnd). Trinity's points fly in
 * from above and form the ring; below what lay on the board in the round that just ended.
 * With „Nächste Phase erst nach Klick“ the clock waits and the first button starts it; „Noch 5 Minuten“ goes back
 * into the phase that just ended.
 * The app's dialog shell (design standard E, the .dlg classes of DialogShell.js): head with ✕, the ring in the body,
 * the buttons on the right with the main one last. Esc (core/layers.js) and a click beside it close it.
 */
export default {
  components: { Icon },
  setup() {
    const cv = ref(null), anchor = ref(null);
    let ring = null;
    const ev = computed(() => fokus.modal);
    const frac = computed(() => { void fokus.tick; return fokus.state.idle ? 0 : 1 - leftNow() / total(); });
    const time = computed(() => { void fokus.tick; return fmt(leftNow()); });
    const focusDone = computed(() => ev.value && ev.value.ended === 'focus');
    const did = computed(() => (ev.value ? fokus.board.items.filter(i => i.round === ev.value.endedRound) : []));
    const waiting = computed(() => !fokus.state.idle && !fokus.state.running);
    watch(ev, async v => {
      if (ring) { ring.destroy(); ring = null; }
      if (!v) return;
      await nextTick();
      if (!cv.value || !anchor.value) return;
      ring = createRing(cv.value, { anchor: anchor.value, settings: () => prefs().kreis, audio: audioOf, progress: () => frac.value, phase: () => (fokus.state.phase === 'focus' ? 'focus' : 'pause') });
      if (prefs().anzeige.fly !== false) ring.flyIn(ring.geo.cx, ring.geo.cy - 2.2);
    });
    onBeforeUnmount(() => { if (ring) ring.destroy(); });
    useLayer(() => !!fokus.modal, closeModal);
    async function go() { if (waiting.value) await control('resume'); closeModal(); }
    async function more() { await control('more', '', { minutes: 5 }); closeModal(); }
    const p = computed(() => profileOf());
    return { t, fokus, ev, cv, anchor, time, focusDone, did, waiting, go, more, closeModal, prefs, p };
  },
  template: `
  <div v-if="ev" class="fkm-scrim" @click.self="closeModal">
    <canvas ref="cv" class="fk-fly" aria-hidden="true"></canvas>
    <div class="dlg dlg-sm fkm" role="dialog" aria-modal="true" aria-labelledby="fkm-h" data-trinity="fokus.modal">
      <div class="dlg-h">
        <b id="fkm-h">{{ focusDone ? (ev.last ? t('fk.modal.done') : t('fk.modal.focus')) : t('fk.modal.pause') }}</b>
        <button class="icon-btn" type="button" :aria-label="t('ds.close')" :title="t('ds.close')" @click="closeModal"><Icon name="close" /></button>
      </div>
      <div class="dlg-b fkm-body">
        <div ref="anchor" class="fkm-ring"><b class="fkm-time">{{ time }}</b></div>
        <p class="hintline">{{ focusDone ? t('fk.modal.next', { n: ev.endedRound, of: p ? p.rounds : ev.endedRound, phase: t('fk.ph.' + ev.phase) }) : t('fk.modal.back', { n: ev.round }) }}</p>
        <div v-if="focusDone" class="fkm-did">
          <span v-for="i in did" :key="i.task">{{ i.title || i.task }}</span>
          <span v-if="!did.length" class="fkm-none">{{ t('fk.modal.none') }}</span>
        </div>
        <p v-if="fokus.say" class="fk-say" role="status">{{ fokus.say }}</p>
      </div>
      <div class="dlg-f">
        <button v-if="prefs().anzeige.more && fokus.state.more" class="btn" type="button" @click="more">{{ t('fk.modal.more') }}</button>
        <button class="btn primary" type="button" @click="go">{{ waiting ? t('fk.modal.start', { phase: t('fk.ph.' + fokus.state.phase) }) : t('fk.modal.ok') }}</button>
      </div>
    </div>
  </div>`,
};
