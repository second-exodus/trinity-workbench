import { ref, computed, watch, onMounted, onBeforeUnmount, nextTick } from 'vue';
import { t } from '../core/i18n.js';
import { fokus, loadFokus, leftNow, fmt, total, profileOf, nextSong, phaseSongs, control, setMusic, setVolume, startMusic, prefs, audioOf, fokusWindow } from '../core/focus.js';
import { createRing } from '../face/ring.js';
import FocusBoard from './FocusBoard.js';
import FocusSongPick from './FocusSongPick.js';

/**
 * The Fokus timer in its own window (page #fokus; engine/ui.js → fokusWindow opens it with engine/lib/roam.js,
 * found by its title, kept on top). Small: the ring, the time, the buttons and the volume. Pulled large (or maximised)
 * it shows what the Fokus page shows (FocusView.js): the phases, all buttons, what plays with its volume and
 * „Musik aus“, and the board „Heute geschafft“ beside it (FocusBoard.js).
 * With Fokus › Einstellungen › Anzeige „In einem eigenen Fenster“ this window plays the music and the tones and does
 * the break actions (core/focus.js → here). When it opens, Trinity's points fly in from the side. Esc closes it.
 */
const WIDE = [720, 440];   // from this size on (CSS px) the window shows the whole Fokus page

export default {
  components: { FocusBoard, FocusSongPick },
  setup() {
    const cv = ref(null), anchor = ref(null);
    let ring = null;
    const wide = ref(false);
    const measure = () => { wide.value = innerWidth >= WIDE[0] && innerHeight >= WIDE[1]; };
    const frac = computed(() => { void fokus.tick; return fokus.state.idle ? 0 : 1 - leftNow() / total(); });
    const time = computed(() => { void fokus.tick; return fmt(leftNow()); });
    const p = computed(() => profileOf());
    const pickId = 'fkw-song-pick';
    const withMusic = computed(() => fokus.music.on && phaseSongs(profileOf(), fokus.state.phase || 'focus').length > 0);
    const key = e => { if (e.key === 'Escape') fokusWindow('close'); };
    // the ring sits on its anchor; when the layout changes, it is set up again there (without flying in again)
    async function mountRing(fly) {
      if (ring) { ring.destroy(); ring = null; }
      await nextTick();
      if (!cv.value || !anchor.value) return;
      ring = createRing(cv.value, { anchor: anchor.value, settings: () => prefs().kreis, audio: audioOf, progress: () => frac.value, phase: () => (fokus.state.phase === 'focus' ? 'focus' : 'pause') });
      if (fly && prefs().anzeige.fly !== false) ring.flyIn(ring.geo.cx - 1.6, ring.geo.cy + .3);
    }
    watch(wide, () => mountRing(false));
    onMounted(async () => {
      document.title = 'Trinity Fokus';
      document.addEventListener('keydown', key);
      measure(); addEventListener('resize', measure);
      if (!fokus.ready) await loadFokus();
      // this window's browser may play without a click (engine/lib/roam.js): the music starts by itself; an older
      // window without that permission keeps „Antippen für Musik“
      startMusic();
      mountRing(true);
    });
    onBeforeUnmount(() => { document.removeEventListener('keydown', key); removeEventListener('resize', measure); if (ring) ring.destroy(); });
    const go = () => (fokus.state.idle ? control('start', fokus.active) : control(fokus.state.running ? 'pause' : 'resume'));
    return { t, fokus, cv, anchor, time, p, go, control, startMusic, setMusic, setVolume, fokusWindow, wide, pickId, nextSong, withMusic };
  },
  template: `
  <main v-if="fokus.ready && p" class="fkw" :class="{ wide }">
    <canvas ref="cv" class="fk-fly" aria-hidden="true"></canvas>
    <section class="fkw-main">
      <div v-if="wide" class="fk-phases">
        <span v-for="ph in ['focus', 'short', 'long']" :key="ph" :class="{ on: !fokus.state.idle && fokus.state.phase === ph }">{{ t('fk.ph.' + ph) }} {{ ph === 'focus' ? p.focus : ph === 'short' ? p.short : p.long }}</span>
      </div>
      <div ref="anchor" class="fkw-ring">
        <div class="fk-big-c" role="timer" :aria-label="time"><b>{{ time }}</b><span>{{ fokus.state.idle ? p.name : t('fk.ph.' + fokus.state.phase) + ' · ' + t('fk.round', { n: fokus.state.round, of: p.rounds }) }}</span></div>
      </div>
      <div class="fk-ctl">
        <button v-if="wide" class="fk-c" type="button" :disabled="fokus.state.idle" :aria-label="t('fk.reset')" :title="t('fk.reset')" @click="control('reset')">↺</button>
        <button class="fk-c main" type="button" :aria-label="fokus.state.running ? t('fk.pause') : t('fk.start')" @click="go">{{ fokus.state.running ? '❚❚' : '▶' }}</button>
        <button class="fk-c" type="button" :disabled="fokus.state.idle" :aria-label="t('fk.skip')" :title="t('fk.skip')" @click="control('skip')">⏭</button>
        <button v-if="wide" class="fk-c" type="button" :disabled="fokus.state.idle" :aria-label="t('fk.stop')" :title="t('fk.stop')" @click="control('stop')">■</button>
      </div>
      <div v-if="wide" class="fk-np">
        <span class="fk-cov" aria-hidden="true"></span>
        <FocusSongPick :id="pickId" />
        <button class="fk-hear" type="button" :disabled="fokus.state.idle" :aria-label="t('fk.song.next')" :title="t('fk.song.next')" @click="nextSong">⏭</button>
        <label class="fk-vol"><span class="sr-only">{{ t('fk.music.volume') }}</span><input id="fkw-vol" type="range" min="0" max="1" step="0.05" :value="fokus.music.volume" @input="setVolume(+$event.target.value)"></label>
        <button class="fk-hear fk-mute" :class="{ off: !fokus.music.on }" type="button" :aria-pressed="String(fokus.music.on)" :aria-label="fokus.music.on ? t('fk.music.off') : t('fk.music.on')" :title="fokus.music.on ? t('fk.music.off') : t('fk.music.on')" @click="setMusic(!fokus.music.on)">♪</button>
      </div>
      <label v-else-if="withMusic" class="fk-vol fkw-vol"><span class="sr-only">{{ t('fk.music.volume') }}</span><input id="fkw-vol" type="range" min="0" max="1" step="0.05" :value="fokus.music.volume" @input="setVolume(+$event.target.value)"></label>
      <p v-if="fokus.music.blocked" class="hintline"><button class="link" type="button" @click="startMusic">♪ {{ t('fk.music.tap') }}</button></p>
      <p v-if="fokus.say" class="fk-say" role="status">{{ fokus.say }}</p>
    </section>
    <section v-if="wide" class="fkw-board fk-right"><FocusBoard /></section>
  </main>`,
};
