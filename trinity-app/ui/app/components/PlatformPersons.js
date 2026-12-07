import { reactive, computed, onMounted } from 'vue';
import { t } from '../core/i18n.js';
import { api } from '../core/api.js';
import { platform, thumbUrl, photoUrl } from '../core/platform.js';
import PlatformPeople from './PlatformPeople.js';
import Avatar from './Avatar.js';
import PlatformError from './PlatformError.js';
import PlatformTabs from './PlatformTabs.js';
import StateLine from './StateLine.js';
import { initials, tone } from '../core/people.js';

/**
 * trinity-internal › Personen (K5, design entwicklung/design/person-v2.html): like a social platform. On top the
 * faces of who is there (only who made themselves visible, A6), then everyone with their profile switched on as
 * profile cards — colour band, avatar, project, the pictures of what they shared, two numbers. Views: Alle, Betreuen
 * ein Thema, Übergaben (the hand-overs, PlatformPeople). A profile is off until its person switches it on: while
 * one's own is off, a quiet line on top offers it, with the short text about oneself.
 */
// the one tone and the one initials of a person (core/people.js, design standard C); kept under these names for the platform parts
export const toneOf = tone;
export const initialsOf = initials;

export default {
  components: { PlatformPeople, Avatar, PlatformError, StateLine, PlatformTabs },
  props: { connected: { type: Boolean, default: false }, projects: { type: Array, default: () => [] }, q: { type: String, default: '' } },
  setup(props) {
    const st = reactive({ loading: true, error: '', people: [], me: null, here: [], source: '', opening: false, bio: '', busy: false, failed: '' });
    async function load() {
      try {
        const r = await api.platformPeople();
        Object.assign(st, { people: r.people || [], me: r.me || null, source: r.source || '', error: r.error || '' });
      } catch { st.error = 'server'; }
      st.loading = false;
      if (props.connected) api.presence().then(r => { st.here = r.ok ? r.people || [] : []; }).catch(() => {});
    }
    onMounted(load);
    // the search in the head filters here (name, sentence, projects, trades); it stays on this tab
    const hit = p => { const q = props.q.trim().toLowerCase(); return !q || [p.name, p.bio, ...(p.projects || []).map(nameOf), ...(p.projects || []), ...(p.trades || []), ...(p.cares || [])].join(' ').toLowerCase().includes(q); };
    const shown = computed(() => st.people.filter(p => p.visible && hit(p) && (platform.people !== 'cares' || (p.cares || []).length))
      .sort((a, b) => (b.counts ? b.counts.taken : 0) - (a.counts ? a.counts.taken : 0) || a.name.localeCompare(b.name)));
    const caring = computed(() => st.people.filter(p => p.visible && (p.cares || []).length).length);
    const hidden = computed(() => st.people.filter(p => !p.visible).length);
    const meOff = computed(() => st.me && !st.me.visible);
    async function switchOn() {
      st.busy = true; st.failed = '';
      try {
        const r = await api.platformSaveProfile({ visible: true, bio: st.bio });
        if (!r.ok) st.failed = r.error || 'server';
        else { st.opening = false; await load(); platform.person = st.me ? st.me.id : ''; }
      } catch { st.failed = 'server'; }
      st.busy = false;
    }
    const open = id => { platform.from = null; platform.person = id; };
    // project names, not ids (the projects the platform screen has loaded)
    const nameOf = id => { const x = props.projects.find(q => q.id === id); return x ? x.name : id; };
    const where = p => (p.projects || []).slice(0, 2).map(nameOf).join(' · ');
    const cover = c => thumbUrl(c.item, c.version, c);
    return { photoUrl, t, platform, st, shown, caring, hidden, meOff, switchOn, open, where, toneOf, initialsOf, cover };
  },
  template: `
  <div class="ppl">

    <div v-if="st.here.length" class="ppl-here" data-anleitung="personen.here" :aria-label="t('ppl.here')">
      <button v-for="p in st.here" :key="p.id" type="button" class="ppl-face" :title="p.name" @click="open(p.id)">
        <span class="ppl-ring" :class="'is-' + p.state"><span class="ppl-av" :class="'pfx-k' + toneOf(p.id)"><img v-if="photoUrl(p.id)" :src="photoUrl(p.id)" alt=""><template v-else>{{ initialsOf(p.name) }}</template></span></span>
        <span>{{ p.name.split(' ')[0] }}</span><small>{{ p.project || '' }}</small>
      </button>
    </div>

    <div v-if="meOff" class="ppl-optin" data-anleitung="personen.optin">
      <template v-if="!st.opening">
        <Avatar :name="st.me.name" :id="st.me.id" :size="40" />
        <span>{{ t('ppl.off') }}</span>
        <button type="button" class="btn primary" @click="platform.settings = 'profile'">{{ t('mpf.open') }}</button>
      </template>
      <div v-else class="ppl-optin-f">
        <label for="ppl-bio">{{ t('ppl.bio') }} <small>{{ t('ppl.bio.hint') }}</small></label>
        <input id="ppl-bio" v-model="st.bio" class="inp" maxlength="160" :placeholder="t('ppl.bio.ph')">
        <p class="ppl-note">{{ t('ppl.on.what') }}</p>
        <PlatformError v-if="st.failed" :what="t('dsp.fail.profile')" :text="t('ppl.err.' + st.failed)" />
        <div class="ppl-row"><button type="button" class="btn" @click="st.opening = false">{{ t('pst.cancel') }}</button><button type="button" class="btn primary" :disabled="st.busy" @click="switchOn">{{ t('ppl.on') }}</button></div>
      </div>
    </div>

    <PlatformTabs data-anleitung="personen.tabs">
      <button type="button" role="tab" :aria-selected="String(platform.people === 'all')" :class="{ on: platform.people === 'all' }" @click="platform.people = 'all'">{{ t('ppl.all') }}<small>{{ st.people.filter(p => p.visible).length }}</small></button>
      <button v-if="caring" type="button" role="tab" :aria-selected="String(platform.people === 'cares')" :class="{ on: platform.people === 'cares' }" @click="platform.people = 'cares'">{{ t('ppl.cares') }}<small>{{ caring }}</small></button>
      <button type="button" role="tab" :aria-selected="String(platform.people === 'team')" :class="{ on: platform.people === 'team' }" @click="platform.people = 'team'">{{ t('ppl.team') }}</button>
    </PlatformTabs>

    <PlatformPeople v-if="platform.people === 'team'" :connected="connected" />
    <template v-else>
      <StateLine v-if="st.loading" loading />
      <PlatformError v-else-if="st.error" :what="t('dsp.load.people')" :code="st.error" :todo="t('dsp.load.todo')" />
      <StateLine v-else-if="!shown.length" :text="q.trim() ? t('dsp.ppl.none') : t('ppl.none')" framed />
      <div class="ppl-grid">
        <button v-for="p in shown" :key="p.id" type="button" class="ppl-card" :data-anleitung="p === shown[0] ? 'personen.card' : null" :class="'pfx-k' + toneOf(p.id)" @click="open(p.id)">
          <span class="pfx-cover ppl-band"></span>
          <span class="ppl-body">
            <span class="ppl-av"><img v-if="photoUrl(p.id, p.photo && p.photo.hash)" :src="photoUrl(p.id, p.photo && p.photo.hash)" alt=""><span v-else>{{ initialsOf(p.name) }}</span><i v-if="p.state" class="ppl-dot" :class="'is-' + p.state"></i></span>
            <b>{{ p.name }}</b>
            <span class="ppl-where">{{ where(p) || ' ' }}</span>
            <span class="ppl-mini" aria-hidden="true"><template v-for="c in (p.thumbs || [])" :key="c.hash"><img v-if="c.type === 'image' || c.thumb" :src="cover(c)" alt="" loading="lazy"><video v-else :src="cover(c) + '#t=0.1'" muted preload="metadata" tabindex="-1"></video></template></span>
            <span v-if="p.counts" class="ppl-n"><b>{{ p.counts.shared }}</b> {{ t('ppl.shared') }} · <b>{{ p.counts.taken }}×</b> {{ t('ppl.taken') }}</span>
          </span>
        </button>
      </div>
      <p v-if="hidden" class="ppl-note">{{ t(hidden === 1 ? 'ppl.hidden.one' : 'ppl.hidden', { n: hidden }) }}</p>
    </template>
  </div>`,
};
