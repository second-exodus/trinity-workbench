import { reactive, onMounted } from 'vue';
import { t } from '../core/i18n.js';
import { api } from '../core/api.js';
import { app, show } from '../core/store.js';
import { platform, inBrowser } from '../core/platform.js';
import Avatar from './Avatar.js';

/**
 * An empty Neuigkeiten (internal v2 Schritt 2, design entwicklung/design/internal-community-v2.html, point 4):
 * „Teile den ersten Inhalt“ — a picture or video laid here (or chosen) opens the share screen of this project and goes
 * with the puzzle one picks as its picture (platform.shareFiles → PlatformShare → PlatformMediaEdit, A1); „Puzzle
 * teilen“ opens the share screen as it is. Other files belong in the project's file store, which fills from
 * Memory › Assets (Thema D), so the page says so and opens Assets. Below, three posts of the made-up example company,
 * each marked „Beispiel“; the parent leaves all of it out with the first real post. In the browser (no project here)
 * only the words and the examples show.
 */
const MEDIA = /^(image|video)\//;

export default {
  components: { Avatar },
  emits: ['share'],
  setup(props, { emit }) {
    const st = reactive({ over: false, other: '', posts: [] });
    onMounted(async () => { const r = await api.platformExamples().catch(() => null); st.posts = r && r.ok ? r.posts : []; });
    function take(list) {
      const files = [...(list || [])];
      if (!files.length) return;
      const media = files.filter(f => MEDIA.test(f.type));
      st.other = files.filter(f => !MEDIA.test(f.type)).map(f => f.name).join(', ');
      if (!media.length) return;
      platform.shareFiles = media;
      emit('share');
    }
    function pick(e) { take(e.target.files); e.target.value = ''; }
    function drop(e) { st.over = false; take(e.dataTransfer && e.dataTransfer.files); }
    function assets() { app.homeTab = 'assets'; show('home'); }
    const topicText = topic => String(topic || '').split('/').join(' › ');
    return { t, st, pick, drop, assets, emit, topicText, inBrowser };
  },
  template: `
  <section class="pfp1" :aria-label="t('pfp1.h')">
    <label v-if="!inBrowser()" class="pfp1-drop" :class="{ over: st.over }" @dragover.prevent="st.over = true" @dragleave="st.over = false" @drop.prevent="drop">
      <b>{{ t('pfp1.h') }}</b>
      <span>{{ t('pfp1.say') }}</span>
      <span class="pfp1-kinds" aria-hidden="true"><i>{{ t('pfp1.k.media') }}</i><i>{{ t('pfx.one.skills') }}</i><i>{{ t('pfx.one.workflows') }}</i><i>{{ t('pfp1.k.file') }}</i></span>
      <input type="file" multiple @change="pick">
    </label>
    <div v-else class="pfp1-drop off"><b>{{ t('pfp1.h') }}</b><span>{{ t('pfp1.browser') }}</span></div>
    <div v-if="!inBrowser()" class="pfp1-acts">
      <button type="button" class="btn primary" @click="emit('share')">{{ t('pfp1.puzzle') }}</button>
      <small class="hintline">{{ t('pfp1.hint') }}</small>
    </div>
    <p v-if="st.other" class="pfp1-other" role="status">{{ t('pfp1.other', { name: st.other }) }} <button type="button" class="link" @click="assets">{{ t('pfp1.assets') }} ›</button></p>

    <article v-for="p in st.posts" :key="p.id" class="nfd-post pfp1-ex">
      <header class="nfd-who">
        <Avatar :name="p.person || p.project" :id="'ex-' + (p.person || p.project)" />
        <p><b>{{ p.person || p.project }}</b> {{ t('pfn.shared') }} <span class="pfp1-mark">{{ t('pfp1.example') }}</span><small v-if="p.project">{{ t('pf.item.from', { project: p.project }) }}</small></p>
      </header>
      <div class="nfd-body">
        <div class="eyebrow">{{ t('pfx.one.' + p.kind) }}</div>
        <h3>{{ p.name }}</h3>
        <p v-if="p.description">{{ p.description }}</p>
        <div v-if="p.topic" class="nfd-tags"><span class="pf-tags"><span>{{ topicText(p.topic) }}</span></span></div>
      </div>
    </article>
  </section>`,
};
