import { reactive, computed, watch } from 'vue';
import { t, back } from '../core/i18n.js';
import { api } from '../core/api.js';
import { platform, thumbUrl, markFrom, backFrom, photoUrl } from '../core/platform.js';
import Avatar from './Avatar.js';
import PlatformError from './PlatformError.js';
import PlatformTabs from './PlatformTabs.js';
import StateLine from './StateLine.js';
import { useUnsaved, leaveOk } from '../core/leave.js';
import { toneOf, initialsOf } from './PlatformPersons.js';
import { enter, call } from '../core/call.js';

/**
 * trinity-internal › one person's profile (K5, design entwicklung/design/person-v2.html): cover in the person's
 * colour, a large avatar with their status (da, beschäftigt — Teams-like, from the presence they switched on), name,
 * what they work on, their short text (Instagram-like), one line of numbers, the topics they look after; tabs
 * Geteilt (a picture grid; hovering shows how often it was taken and which versions are theirs; a click opens the
 * item's page), Projekte, Aktivität. One's own profile can be edited and switched off here; for someone who is
 * there, "Aufgabe übergeben" opens the hand-over for them.
 * D: the Gewerke (top level of the topic tree) stand under the name; one picks one's own while editing (several
 * possible). They count for Zugang und Freigabe also while the profile is off, but then show nowhere.
 * J: "Meine Git-Adressen" while editing: one or more addresses; the platform gets only their hashes and finds the
 * person's projects by them in the git history (without any: by the name). They are kept on this machine only.
 * 1.33: the picture, @handle under the name and "Über mich" (about); one's own profile is edited in
 * Einstellungen › Mein Profil (SettingsPlatformProfile.js), "Bearbeiten" opens it.
 */
export default {
  components: { Avatar, PlatformError, StateLine, PlatformTabs },
  setup() {
    const st = reactive({ loading: true, error: '', p: null, tab: 'shared', projects: [], editing: false, bio: '', busy: false, failed: '', me: '', trades: [], mine: [], addrs: '', addrsDirty: false, addrsElsewhere: 0 });
    // D: the Gewerke there are (for their names and to pick one's own)
    api.platformTrades().then(r => { st.trades = r.trades || []; }).catch(() => {});
    watch(() => platform.person, async id => {
      Object.assign(st, { loading: true, error: '', p: null, tab: 'shared', editing: false, failed: '' });
      if (!id) return;
      try {
        const [r, all, people] = await Promise.all([api.platformPerson(id), api.platformProjects().catch(() => ({ projects: [] })), api.platformPeople().catch(() => ({}))]);
        if (platform.person !== id) return;
        st.p = r.person || null; st.error = r.person ? '' : r.error || 'missing';
        st.projects = all.projects || [];
        st.me = people.me ? people.me.id : '';
        st.mine = people.me && Array.isArray(people.me.trades) ? [...people.me.trades] : [];
        // J: the addresses kept here; hashes on the server without addresses here come from another machine
        const mails = people.me && Array.isArray(people.me.gitAddresses) ? people.me.gitAddresses : [];
        st.addrs = mails.join('\n'); st.addrsDirty = false;
        st.addrsElsewhere = mails.length ? 0 : ((people.me && people.me.gitHashes) || []).length;
      } catch { st.error = 'server'; }
      st.loading = false;
    }, { immediate: true });

    const own = computed(() => !!(st.p && st.me && st.p.id === st.me));
    const projectsOf = computed(() => (st.p ? (st.p.projects || []).map(id => st.projects.find(x => x.id === id) || { id, name: id }) : []));
    const pic = s => (s.item.cover ? thumbUrl(s.item.id, s.item.cover.version, s.item.cover) : '');
    const theirs = s => t(s.versions.length === 1 ? 'ppl.v.one' : 'ppl.v', { v: s.versions.map(v => 'v' + v).join(', ') });
    const openItem = id => { platform.item = id; };
    const openProject = id => { markFrom(st.p ? st.p.name : t('pf.tab.people')); platform.person = ''; platform.tab = 'projects'; platform.project = id; };
    // Zurück on the cover: to where the profile was opened (the chat, the feed …), else the list (design standard B)
    const backName = computed(() => (platform.from ? platform.from.label : t('pf.tab.people')));
    const goBack = async () => { if (await leaveOk()) backFrom(() => { platform.person = ''; }); };
    useUnsaved(() => !!(st.editing && st.p && (st.bio !== (st.p.bio || '') || st.addrsDirty)));
    const handOver = () => { platform.handTo = st.p.id; platform.person = ''; platform.people = 'team'; };
    // reach this person (1.14): call (it rings), write (the direct chat in the Chat tab), plan a meeting
    const ring = () => enter({ people: [st.p.id], name: st.p.name });
    async function write() {
      const r = await api.workDOpen([st.p.id]).catch(() => ({ ok: false }));
      if (r.ok) { platform.conv = { dm: r.chat.id }; platform.person = ''; platform.tab = 'chat'; }
    }
    const plan = () => { platform.plan = { attendees: [st.p.id] }; platform.person = ''; platform.tab = 'calendar'; };
    async function save(body) {
      st.busy = true; st.failed = '';
      try {
        const r = await api.platformSaveProfile(body);
        if (!r.ok) st.failed = r.error || 'server';
        else {
          st.editing = false;
          if (body.visible === false) { platform.person = ''; return; }
          if (r.profile && Array.isArray(r.profile.trades)) st.mine = [...r.profile.trades];
          if (r.profile && Array.isArray(r.profile.gitAddresses)) { st.addrs = r.profile.gitAddresses.join('\n'); st.addrsDirty = false; st.addrsElsewhere = 0; }
          const again = await api.platformPerson(st.p.id); if (again.person) st.p = again.person;
        }
      } catch { st.failed = 'server'; }
      st.busy = false;
    }
    const tradeName = id => (st.trades.find(x => x.id === id) || { name: id }).name;
    const shownTrades = computed(() => (st.p && st.p.trades) || (own.value && st.p && st.p.visible ? st.mine : []));
    // J: only what was typed goes out — an untouched field keeps what the server has (also from another machine)
    const addrList = () => st.addrs.split(/[\s,;]+/).map(x => x.trim()).filter(Boolean);
    const withAddrs = body => (st.addrsDirty ? { ...body, gitAddresses: addrList() } : body);
    const toggleTrade = id => { st.mine = st.mine.includes(id) ? st.mine.filter(x => x !== id) : [...st.mine, id]; };
    const topicText = topic => String(topic || '').split('/').join(' › ');
    const day = iso => { const d = new Date(iso); return isNaN(d) ? '' : d.toLocaleDateString([], { day: 'numeric', month: 'short', year: 'numeric' }); };
    const what = n => t('pst.what.' + (n.type === 'published' && (n.version || 1) > 1 ? 'version' : n.type));
    const editOwn = () => { platform.settings = 'profile'; };
    return { photoUrl, editOwn, backName, goBack, withAddrs, tradeName, shownTrades, toggleTrade, call, ring, write, plan, t, back, platform, st, own, projectsOf, pic, theirs, openItem, openProject, handOver, save, topicText, day, what, toneOf, initialsOf };
  },
  template: `
  <div class="ppr" :class="st.p ? 'pfx-k' + toneOf(st.p.id) : ''">
    <div class="pfx-cover ppr-hero"><button type="button" class="pfx-back" @click="goBack"><span aria-hidden="true">{{ back() === '←' ? '‹' : '›' }}</span> {{ backName }}</button></div>
    <StateLine v-if="st.loading" class="ppr-msg" loading />
    <div v-else-if="st.error" class="ppr-msg"><PlatformError :what="t(st.error === 'missing' ? 'ppl.missing' : 'dsp.load.person')" :code="st.error === 'missing' ? '' : st.error" :todo="st.error === 'missing' ? '-' : ''" /></div>
    <template v-else>
      <div class="ppr-head">
        <span class="ppl-av ppr-av"><img v-if="photoUrl(st.p.id, st.p.photo && st.p.photo.hash)" :src="photoUrl(st.p.id, st.p.photo && st.p.photo.hash)" alt=""><span v-else>{{ initialsOf(st.p.name) }}</span><i v-if="st.p.state" class="ppl-dot" :class="'is-' + st.p.state"></i></span>
        <div class="ppr-t">
          <h2>{{ st.p.name }}</h2>
          <div v-if="st.p.handle" class="ppr-handle mono">@{{ st.p.handle }}</div>
          <div class="ppr-sub">
            <span v-if="st.p.state" class="ppr-live" :class="st.p.state"><i></i>{{ t('ppl.state.' + st.p.state) }}</span>
            <span v-if="st.p.working">{{ t('ppl.working', { project: st.p.working }) }}</span>
            <span v-if="st.p.role === 'admin'">{{ t('ppl.admin') }}</span>
            <span v-if="!st.p.state && st.p.since">{{ t('ppl.since', { date: day(st.p.since) }) }}</span>
          </div>
          <div v-if="shownTrades.length" class="ppr-trades"><span v-for="g in shownTrades" :key="g">{{ tradeName(g) }}</span></div>
          <p v-if="st.p.bio" class="ppr-bio">{{ st.p.bio }}</p>
          <p v-if="st.p.about" class="ppr-about">{{ st.p.about }}</p>
        </div>
        <div class="ppr-acts">
          <button v-if="own" type="button" class="btn" @click="editOwn">{{ t('ppl.edit') }}</button>
          <template v-else-if="platform.url">
            <button type="button" class="btn primary" :disabled="call.open" @click="ring">{{ t('pw.call.call') }}</button>
            <button type="button" class="btn" @click="write">{{ t('pw.dm.write') }}</button>
            <button type="button" class="btn" @click="plan">{{ t('dsp.cal.plan') }}</button>
          </template>
          <button v-if="!own && st.p.state" type="button" class="btn" @click="handOver">{{ t('ho.give') }}</button>
        </div>
      </div>
      <div v-if="own && st.editing" class="ppl-optin ppr-edit">
        <div class="ppl-optin-f">
          <label for="ppr-bio">{{ t('ppl.bio') }} <small>{{ t('ppl.bio.hint') }}</small></label>
          <input id="ppr-bio" v-model="st.bio" class="inp" maxlength="160" :placeholder="t('ppl.bio.ph')">
          <template v-if="st.trades.length">
            <span class="ppr-flabel">{{ t('plat.gewerk.mine') }} <small>{{ t('plat.gewerk.several') }}</small></span>
            <div class="pac-groups" role="group" :aria-label="t('plat.gewerk.mine')"><button v-for="g in st.trades" :key="g.id" type="button" class="chip" :aria-pressed="String(st.mine.includes(g.id))" @click="toggleTrade(g.id)">{{ g.name }}</button></div>
            <p class="ppl-note">{{ t('plat.gewerk.note') }}</p>
          </template>
          <label class="ppr-flabel" for="ppr-git">{{ t('plat.gitaddr.mine') }} <small>{{ t('plat.gitaddr.hint') }}</small></label>
          <textarea id="ppr-git" v-model="st.addrs" class="inp mono ppr-git" rows="2" spellcheck="false" :placeholder="t('plat.gitaddr.ph')" @input="st.addrsDirty = true"></textarea>
          <p class="ppl-note">{{ st.addrsElsewhere ? t('plat.gitaddr.elsewhere', { n: st.addrsElsewhere }) : t('plat.gitaddr.note') }}</p>
          <p v-if="!st.p.visible" class="ppl-note">{{ t('ppl.on.what') }}</p>
          <PlatformError v-if="st.failed" :what="t('dsp.fail.save')" :text="t(st.failed === 'git-invalid' ? 'plat.gitaddr.invalid' : 'ppl.err.' + st.failed)" todo="-" />
          <div class="ppl-row">
            <button v-if="st.p.visible" type="button" class="link" :disabled="st.busy" @click="save({ visible: false })">{{ t('ppl.offbtn') }}</button>
            <span style="flex:1"></span>
            <button type="button" class="btn" @click="st.editing = false">{{ t('pst.cancel') }}</button>
            <button v-if="!st.p.visible && st.trades.length" type="button" class="btn" :disabled="st.busy" @click="save(withAddrs({ trades: st.mine }))">{{ t('plat.gewerk.saveonly') }}</button>
            <button type="button" class="btn primary" :disabled="st.busy" @click="save(withAddrs({ bio: st.bio, visible: true, trades: st.mine }))">{{ t(st.p.visible ? 'ppl.save' : 'ppl.on') }}</button>
          </div>
        </div>
      </div>
      <p v-if="own && !st.p.visible && !st.editing" class="ppl-note ppr-pad">{{ t('ppl.own.off') }}</p>

      <div v-if="st.p.counts" class="ppr-counts">
        <span><b>{{ st.p.counts.shared }}</b>{{ t('ppl.shared') }}</span>
        <span><b>{{ st.p.counts.taken }}×</b>{{ t('ppl.taken') }}</span>
        <span><b>{{ st.p.counts.versions }}</b>{{ t('ppl.versions') }}</span>
      </div>
      <div v-if="st.p.cares && st.p.cares.length" class="ppr-cares">{{ t('ppl.caresfor') }} <span v-for="c in st.p.cares" :key="c">{{ topicText(c) }}</span></div>

      <PlatformTabs class="ppr-tabs">
        <button type="button" role="tab" :aria-selected="String(st.tab === 'shared')" :class="{ on: st.tab === 'shared' }" @click="st.tab = 'shared'">{{ t('ppl.tab.shared') }}<small>{{ (st.p.shared || []).length }}</small></button>
        <button type="button" role="tab" :aria-selected="String(st.tab === 'projects')" :class="{ on: st.tab === 'projects' }" @click="st.tab = 'projects'">{{ t('ppl.tab.projects') }}<small>{{ projectsOf.length }}</small></button>
        <button type="button" role="tab" :aria-selected="String(st.tab === 'news')" :class="{ on: st.tab === 'news' }" @click="st.tab = 'news'">{{ t('ppl.tab.news') }}</button>
      </PlatformTabs>

      <div class="ppr-body">
        <template v-if="st.tab === 'shared'">
          <p v-if="!(st.p.shared || []).length" class="p">{{ t('ppl.nothing') }}</p>
          <div class="ppr-works">
            <button v-for="s in st.p.shared" :key="s.item.id" type="button" class="ppr-work" @click="openItem(s.item.id)">
              <span class="ppr-pic" :class="{ none: !pic(s) }">
                <img v-if="pic(s) && (s.item.cover.type === 'image' || s.item.cover.thumb)" :src="pic(s)" alt="" loading="lazy">
                <video v-else-if="pic(s)" :src="pic(s) + '#t=0.1'" muted preload="metadata" tabindex="-1"></video>
                <span v-else aria-hidden="true">{{ s.item.name.slice(0, 1).toUpperCase() }}</span>
                <i v-if="pic(s) && s.item.cover.type === 'video'" class="ppr-play" aria-hidden="true">▶</i>
                <span class="ppr-ov">{{ t('ppl.ov', { n: s.item.counts.taken }) }} · {{ theirs(s) }}</span>
              </span>
              <span class="ppr-row"><b>{{ s.item.name }}</b><span class="ppr-took">{{ s.item.counts.taken }}×</span></span>
              <small>{{ t('pfx.one.' + s.item.kind) }} · v{{ s.item.latest }}</small>
            </button>
          </div>
        </template>
        <template v-else-if="st.tab === 'projects'">
          <p v-if="!projectsOf.length" class="p">{{ t('ppl.noprojects') }}</p>
          <div class="ppr-projects">
            <button v-for="x in projectsOf" :key="x.id" type="button" class="ppr-proj" @click="openProject(x.id)">
              <Avatar :name="x.name" :id="x.id" project /><span><b>{{ x.name }}</b><small v-if="x.sentence">{{ x.sentence }}</small></span>
            </button>
          </div>
          <p class="ppl-note">{{ t('plat.gitaddr.how') }}</p>
        </template>
        <template v-else>
          <p v-if="!(st.p.news || []).length" class="p">{{ t('ppl.nonews') }}</p>
          <ol class="pst-feed">
            <li v-for="n in st.p.news" :key="n.id"><Avatar :name="st.p.name" :id="st.p.id" />
              <p><span class="pst-what">{{ what(n) }}</span><button v-if="n.item" type="button" class="link pst-name" @click="openItem(n.item)">{{ n.name || n.item }}</button><button v-else-if="n.type === 'viewed'" type="button" class="link pst-name" @click="openProject(n.project)">{{ n.projectName || n.project }}</button><template v-if="n.version"> v{{ n.version }}</template></p>
              <small>{{ day(n.at) }}</small></li>
          </ol>
        </template>
      </div>
    </template>
  </div>`,
};
