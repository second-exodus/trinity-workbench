import { ref, computed, onMounted, onBeforeUnmount } from 'vue';
import { t } from '../core/i18n.js';
import { fokus, profileOf, phaseSongs, phaseMusic, playlistOf, songNow, chooseSong, RANDOM } from '../core/focus.js';

/**
 * What plays now (Fokus page and the Fokus window, in the „what plays“ row): the song's name and where it comes from
 * (the phase's playlist, Zufall, Stille). A tap on it opens a small list: the songs of the phase first, then every
 * other song. The pick holds until the phase changes (core/focus.js → chooseSong) and reaches every page and the
 * Fokus window.
 */
export default {
  props: { id: { type: String, default: 'fk-song-pick' } },
  setup(props) {
    const open = ref(false), up = ref(false), box = ref(null);
    const phase = computed(() => fokus.state.phase || 'focus');
    const source = computed(() => phaseMusic(profileOf(), phase.value));
    const mine = computed(() => phaseSongs(profileOf(), phase.value).map(id => fokus.songs.find(s => s.id === id)).filter(Boolean));
    const others = computed(() => fokus.songs.filter(s => !mine.value.includes(s)));
    const now = computed(() => { void fokus.state.song; void fokus.music.choice; return songNow(); });
    const from = computed(() => {
      const v = source.value;
      if (v === RANDOM) return t('fk.list.random');
      const l = playlistOf(v);
      if (!l) return t('fk.pause.off');
      const i = now.value ? l.songs.indexOf(now.value.id) : -1;
      return i >= 0 ? t('fk.list.at', { name: l.name, n: i + 1, of: l.songs.length }) : l.name;
    });
    const group = computed(() => (source.value === RANDOM ? t('fk.list.random') : (playlistOf(source.value) || {}).name || ''));
    // opens upward when there is less room below than above (the row sits at the bottom of the Fokus window)
    const toggle = () => {
      if (!open.value && box.value) { const b = box.value.getBoundingClientRect(); up.value = innerHeight - b.bottom < 240 && b.top > innerHeight - b.bottom; }
      open.value = !open.value;
    };
    const pick = id => { chooseSong(id); open.value = false; };
    const away = e => { if (open.value && box.value && !box.value.contains(e.target)) open.value = false; };
    const esc = e => { if (e.key === 'Escape') open.value = false; };
    onMounted(() => { document.addEventListener('pointerdown', away); document.addEventListener('keydown', esc); });
    onBeforeUnmount(() => { document.removeEventListener('pointerdown', away); document.removeEventListener('keydown', esc); });
    return { t, props, open, up, toggle, box, mine, others, now, from, group, pick, source, RANDOM };
  },
  template: `
  <div ref="box" class="fk-np-s">
    <button :id="id" type="button" class="fk-np-b" aria-haspopup="listbox" :aria-expanded="String(open)" :title="t('fk.song.pick')" @click="toggle">
      <b>{{ now ? now.name : t('fk.music.none') }}</b><small>{{ from }}</small>
    </button>
    <div v-if="open" :class="['fk-pop', { up }]" role="listbox" :aria-label="t('fk.song.pick')">
      <template v-if="mine.length && source !== RANDOM">
        <span class="fk-pop-h">{{ group }}</span>
        <button v-for="s in mine" :key="s.id" type="button" role="option" :aria-selected="String(!!now && now.id === s.id)" :class="{ on: now && now.id === s.id }" @click="pick(s.id)">{{ s.name }}</button>
      </template>
      <span class="fk-pop-h">{{ source === RANDOM ? t('fk.list.all') : t('fk.song.more') }}</span>
      <button v-for="s in (source === RANDOM ? mine : others)" :key="s.id" type="button" role="option" :aria-selected="String(!!now && now.id === s.id)" :class="{ on: now && now.id === s.id }" @click="pick(s.id)">{{ s.name }}</button>
    </div>
  </div>`,
};
