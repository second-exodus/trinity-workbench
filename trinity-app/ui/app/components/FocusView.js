import { ref, computed, onMounted, onBeforeUnmount, nextTick } from 'vue';
import { t, back } from '../core/i18n.js';
import { openSettings } from '../core/store.js';
import { fokus, loadFokus, leftNow, fmt, total, profileOf, nextSong, control, setMusic, setVolume, startMusic, prefs, audioOf, fokusWindow, leaveFokus } from '../core/focus.js';
import { createRing } from '../face/ring.js';
import FocusBoard from './FocusBoard.js';
import FocusSongPick from './FocusSongPick.js';
import { byKey } from '../core/navpages.js';

/**
 * The Fokus page (Home tab "fokus"; design entwicklung/design/fokus-v2.html): on the left the ring of Trinity's
 * points (face/ring.js) with the time, start, pause, next phase, back to the start and what plays; on the right the
 * board „Heute geschafft“ (FocusBoard.js). Everything that can be set — profiles, tones, breaks, board, display,
 * ring — is behind „Einstellungen“ at the bottom left: Einstellungen › Fokus (FocusSettings.js), like every other
 * setting; „Zurück zur Workbench“ there comes back to the timer.
 * „‹ Ziel“ at the top left goes back where the person was before and names it (core/focus.js → leaveFokus); below it the
 * narrow head „Fokus“ (design standard A, Sonderseite). „Einstellungen“ sits in the board's head, as on Live.
 * When the page opens, the points gather where the Fokus button in the navigation is and fly in.
 */
export default {
  components: { FocusBoard, FocusSongPick },
  setup() {
    const cv = ref(null), anchor = ref(null);
    let ring = null;
    const shown = computed(() => profileOf());
    const frac = computed(() => { void fokus.tick; return fokus.state.idle ? 0 : 1 - leftNow() / total(); });
    const time = computed(() => { void fokus.tick; return fmt(leftNow()); });
    /** The ring on the timer page; the swarm starts at `from` (an element), else beside the ring. */
    async function mountRing(from) {
      if (ring) { ring.destroy(); ring = null; }
      await nextTick();
      if (!cv.value || !anchor.value) return;
      ring = createRing(cv.value, { anchor: anchor.value, settings: () => prefs().kreis, audio: audioOf, progress: () => frac.value, phase: () => (fokus.state.phase === 'focus' ? 'focus' : 'pause') });
      if (prefs().anzeige.fly === false) return;
      const [x, y] = from ? ring.at(from) : [ring.geo.cx - 1.4, ring.geo.cy + 1];
      ring.flyIn(x, y);
    }
    onMounted(async () => {
      if (!fokus.ready) await loadFokus();
      mountRing(document.querySelector('[data-trinity="fokus.nav"]'));
    });
    onBeforeUnmount(() => { if (ring) ring.destroy(); ring = null; });

    async function go() {
      if (fokus.state.idle) { await control('start', fokus.active); if (prefs().anzeige.where === 'win') fokusWindow('open'); return; }
      control(fokus.state.running ? 'pause' : 'resume');
    }
    const pickId = 'fk-song-pick';
    // Zurück names where it goes: the tab (or own page) the Fokus page was opened from
    const fromName = computed(() => {
      const f = fokus.from;
      if (f && f.screen && f.screen !== 'home') return t('fk.back');
      const tab = f && f.tab && f.tab !== 'fokus' ? f.tab : 'overview';
      if (tab.startsWith('page:')) { const p = byKey(tab); return p && p.p ? p.p.name : t('home.nav.overview'); }
      const k = 'home.nav.' + tab, v = t(k);
      return v === k ? t('fk.back') : v;
    });
    return { fromName, t, back, fokus, shown, cv, anchor, time, go, control, pickId, nextSong, setMusic, setVolume, startMusic, prefs, fokusWindow, leaveFokus, openSettings };
  },
  template: `
  <div v-if="fokus.ready && shown" class="fk">
    <canvas ref="cv" class="fk-fly" aria-hidden="true"></canvas>
    <section class="fk-left">
      <div class="ue-fkhead">
        <button class="link back-link" type="button" data-trinity="fokus.back" @click="leaveFokus"><span aria-hidden="true">{{ back() === '←' ? '‹' : '›' }}</span> {{ fromName }}</button>
        <h3 class="h">{{ t('home.nav.fokus') }}</h3>
      </div>
      <div class="fk-phases">
        <span v-for="ph in ['focus', 'short', 'long']" :key="ph" :class="{ on: !fokus.state.idle && fokus.state.phase === ph }">{{ t('fk.ph.' + ph) }} {{ ph === 'focus' ? shown.focus : ph === 'short' ? shown.short : shown.long }}</span>
      </div>
      <div ref="anchor" class="fk-ring-a" data-trinity="fokus.ring">
        <div class="fk-big-c" role="timer" :aria-label="time"><b>{{ time }}</b><span>{{ fokus.state.idle ? shown.name : t('fk.ph.' + fokus.state.phase) + ' · ' + t('fk.round', { n: fokus.state.round, of: shown.rounds }) }}</span></div>
      </div>
      <div class="fk-ctl">
        <button class="fk-c" type="button" :disabled="fokus.state.idle" :aria-label="t('fk.reset')" :title="t('fk.reset')" @click="control('reset')">↺</button>
        <button class="fk-c main" type="button" data-trinity="fokus.start" :aria-label="fokus.state.running ? t('fk.pause') : t('fk.start')" @click="go">{{ fokus.state.running ? '❚❚' : '▶' }}</button>
        <button class="fk-c" type="button" :disabled="fokus.state.idle" :aria-label="t('fk.skip')" :title="t('fk.skip')" @click="control('skip')">⏭</button>
        <button class="fk-c" type="button" :disabled="fokus.state.idle" :aria-label="t('fk.stop')" :title="t('fk.stop')" @click="control('stop')">■</button>
      </div>
      <div class="fk-np">
        <span class="fk-cov" aria-hidden="true"></span>
        <FocusSongPick :id="pickId" />
        <button class="fk-hear" type="button" :disabled="fokus.state.idle" :aria-label="t('fk.song.next')" :title="t('fk.song.next')" @click="nextSong">⏭</button>
        <label class="fk-vol"><span class="sr-only">{{ t('fk.music.volume') }}</span><input type="range" min="0" max="1" step="0.05" :value="fokus.music.volume" @input="setVolume(+$event.target.value)"></label>
        <button class="fk-hear fk-mute" :class="{ off: !fokus.music.on }" type="button" :aria-pressed="String(fokus.music.on)" :aria-label="fokus.music.on ? t('fk.music.off') : t('fk.music.on')" :title="fokus.music.on ? t('fk.music.off') : t('fk.music.on')" @click="setMusic(!fokus.music.on)">♪</button>
      </div>
      <p v-if="fokus.music.blocked" class="hintline"><button class="link" type="button" @click="startMusic">♪ {{ t('fk.music.tap') }}</button></p>
      <p v-if="prefs().anzeige.where === 'win'" class="hintline">{{ t('fk.win.here') }} <button class="link" type="button" @click="fokusWindow('open')">{{ t('fk.win.open') }}</button></p>
      <p v-if="fokus.say" class="fk-say" role="status">{{ fokus.say }}</p>
    </section>
    <section class="fk-right"><FocusBoard /></section>
  </div>`,
};
