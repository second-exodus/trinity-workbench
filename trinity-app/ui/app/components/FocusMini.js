import { ref, computed, onMounted, onBeforeUnmount } from 'vue';
import { t } from '../core/i18n.js';
import { app, show } from '../core/store.js';
import { fokus, loadFokus, leftNow, fmt, total, startMusic, setVolume, profileOf, phaseSongs } from '../core/focus.js';

/**
 * The small Fokus player at the bottom right (App.js): ring, time and the song — while a timer runs or is paused,
 * only where the Fokus block of the navigation (FocusNav.js) is not in sight: on other screens (Einstellungen, Live)
 * and on a phone, where the navigation is folded away. A click opens the timer; if the browser still holds the sound
 * back, the first click lets it play. While music plays, its volume sits beside it (the same as on the Fokus page).
 */
export default {
  setup() {
    const phone = matchMedia('(max-width: 760px)'), narrow = ref(phone.matches);
    const follow = e => { narrow.value = e.matches; };
    onMounted(() => { if (!fokus.ready) loadFokus(); phone.addEventListener('change', follow); });
    onBeforeUnmount(() => phone.removeEventListener('change', follow));
    const shown = computed(() => fokus.ready && !fokus.state.idle && !(app.screen === 'home' && (app.homeTab === 'fokus' || !narrow.value)));
    const frac = computed(() => { void fokus.tick; return 1 - leftNow() / total(); });
    const time = computed(() => { void fokus.tick; return fmt(leftNow()); });
    function open() {
      if (fokus.music.blocked) { startMusic(); return; }
      app.homeTab = 'fokus'; if (app.screen !== 'home') show('home');
    }
    const C = 2 * Math.PI * 15;
    // the volume shows while music is on, wherever it plays (this page or the Fokus window, core/focus.js → here)
    const withMusic = computed(() => fokus.music.on && phaseSongs(profileOf(), fokus.state.phase || 'focus').length > 0);
    return { t, fokus, shown, frac, time, open, C, setVolume, withMusic };
  },
  template: `
  <div v-if="shown" class="fk-mini" :class="{ paused: !fokus.state.running }">
  <button type="button" class="fk-mini-open" data-trinity="fokus.mini" :aria-label="fokus.music.blocked ? t('fk.music.tap') : t('fk.open')" @click="open">
    <svg class="fk-ring" viewBox="0 0 36 36" aria-hidden="true"><circle class="bg" cx="18" cy="18" r="15"/><circle class="fg" cx="18" cy="18" r="15" :stroke-dasharray="C" :stroke-dashoffset="C * (1 - frac)"/></svg>
    <span class="fk-mini-t">
      <b>{{ time }}</b>
      <span v-if="fokus.music.blocked">♪ {{ t('fk.music.tap') }}</span>
      <span v-else-if="fokus.music.song"><span class="fk-eq" aria-hidden="true"><i></i><i></i><i></i></span>{{ fokus.music.song }}</span>
      <span v-else>{{ t('fk.ph.' + fokus.state.phase) }}</span>
    </span>
  </button>
  <label v-if="withMusic" class="fk-vol fk-mini-vol"><span class="sr-only">{{ t('fk.music.volume') }}</span><input id="fk-mini-vol" type="range" min="0" max="1" step="0.05" :value="fokus.music.volume" @input="setVolume(+$event.target.value)"></label>
  </div>`,
};
