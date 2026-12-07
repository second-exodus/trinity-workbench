import { Icon } from './Icon.js';
import { computed, reactive, ref, watch } from 'vue';
import { t, back } from '../core/i18n.js';
import { api } from '../core/api.js';
import { openText } from '../core/agent-runs.js';
import { platform, backFrom, idOf, projectCoverUrl, thumbUrl } from '../core/platform.js';
import Avatar from './Avatar.js';
import PlatformError from './PlatformError.js';
import PlatformTabs from './PlatformTabs.js';
import StateLine from './StateLine.js';
import PlatformShare from './PlatformShare.js';
import PlatformCover from './PlatformCover.js';
import PlatformAccess from './PlatformAccess.js';
import PlatformTrinity from './PlatformTrinity.js';
import ShareButton from './ShareButton.js';
import PlatformTasks from './PlatformTasks.js';
import PlatformWorkroom from './PlatformWorkroom.js';
import PlatformRepo from './PlatformRepo.js';
import PlatformAgentRuns from './PlatformAgentRuns.js';
import PlatformDocs from './PlatformDocs.js';
import PlatformPages from './PlatformPages.js';
import PlatformPuzzles from './PlatformPuzzles.js';
import PlatformFiles from './PlatformFiles.js';
import TestingMark from './TestingMark.js';
import { glances, glance } from '../core/workroom-glance.js';
import PlatformChat from './PlatformChat.js';
import { enter, call } from '../core/call.js';
import { tone as peopleTone, initials as peopleInitials } from '../core/people.js';
import PlatformIcon from './PlatformIcon.js';
import PlatformOverview from './PlatformOverview.js';
import PlatformForAi from './PlatformForAi.js';
import PlatformProjectEdit from './PlatformProjectEdit.js';

/**
 * trinity-internal › Projekte (K1): every project that shows on the platform, this one first.
 * A project is only a reference — what it says comes from its own Trinity files: the
 * description, the repo, the people in its history, what its Brain holds. Filter by
 * Gewerk (the first part of a topic) and the search in the head. A card opens the project.
 *
 * An open project is a profile (design entwicklung/design/platform-projects-v2.html, teilen-v3.html), the same for
 * every project and for this one: cover, logo, name and repo, numbers, tabs Übersicht · Ressourcen · Aufgaben · Werkraum · Chat · Team
 * (Aufgaben, Chat and calls: A8 A3 A9, design entwicklung/design/zusammenarbeit-v1.html). Its
 * resources are what it shared (K3, ?project=), as the cards Entdecken and Teilen show; this project also shows what
 * only lies in its Brain (dashed, behind "auch was nur im Projekt liegt"). A card shows its cover (A1) and opens the item
 * on its own page (PlatformItem).
 * Übersicht (design bereiche-v5-entwurf.html part 4): below „Worum es geht“ what the project set up in its workbench
 * (PlatformOverview: Bereiche, Agents, Im Projekt — each opens Puzzles at its place), at the side „Für deine KI“
 * (PlatformForAi); this project has „Bearbeiten“ in its head for name, sentence, „Worum es geht“ and picture
 * (PlatformProjectEdit).
 */

const KINDS = ['skills', 'rules', 'conventions', 'agents', 'hooks'];

export default {
  components: { Icon, TestingMark, ShareButton, PlatformOverview, PlatformForAi, PlatformProjectEdit, PlatformTrinity, PlatformIcon, PlatformShare, PlatformCover, PlatformAccess, PlatformTasks, PlatformChat, PlatformWorkroom, PlatformRepo, PlatformDocs, PlatformPages, PlatformPuzzles, PlatformFiles, Avatar, PlatformError, StateLine, PlatformTabs, PlatformAgentRuns },
  emits: ['reload'],
  props: { projects: { type: Array, default: () => [] }, q: { type: String, default: '' }, locked: { type: Array, default: () => [] } },
  setup(props, { emit }) {
    const st = reactive({ trade: '', tab: 'over', pz: '', items: [], kind: '', local: false, all: [], edit: false, conn: false });
    // 1.29: the picture of a project: its own, else the one of what it shared that was taken most, else its colour
    api.platformItems({}).then(r => { st.all = r.items || []; }).catch(() => {});
    function picOf(p) {
      if (p.cover) return { video: p.cover.mime.startsWith('video/'), src: projectCoverUrl(p) };
      const pid = p.local ? (p.report && p.report.id) : p.id;
      const it = st.all.filter(i => i.project === pid && i.cover).sort((a, b) => b.counts.taken - a.counts.taken)[0];
      if (!it) return null;
      const c = it.cover, video = c.type === 'video';
      return { video: video && !c.thumb, src: video && c.thumb ? thumbUrl(it.id, c.version, c) : thumbUrl(it.id, c.version, c), still: true };
    }
    // the picture is set in „Bearbeiten“ (PlatformProjectEdit), with name, sentence and „Worum es geht“
    // topics arrive as paths (testing/e2e-tests); the Gewerk is the first part, shown as testing › e2e-tests
    const tradeOf = topic => String(topic).split('/')[0];
    const topicText = topic => String(topic).split('/').join(' › ');
    const trades = computed(() => [...new Set(props.projects.flatMap(p => (p.topics || []).map(tradeOf)))].sort());
    const hit = p => {
      const q = props.q.trim().toLowerCase();
      if (st.trade && !(p.topics || []).some(x => tradeOf(x) === st.trade)) return false;
      if (!q) return true;
      return [p.name, p.sentence, p.description, p.repo, ...(p.topics || []), ...(p.people || []), ...KINDS.flatMap(k => (p.contents || {})[k] || [])]
        .join(' ').toLowerCase().includes(q);
    };
    const shown = computed(() => props.projects.filter(hit));
    // 'local' (links to „this project“: the rail, Werkraum, Neuigkeiten …) is the project this workbench has open — as it is on Internal once reported
    const base = computed(() => props.projects.find(p => p.id === platform.project) || (platform.project === 'local' ? props.projects.find(p => p.here) : null) || null);
    // F step 2: a project whose repo the internal reads is shown from the repo (description, puzzles, people);
    // the list shows the reported record, the open project is asked once more (engine/lib/platform-repo.js profile)
    const fromRepo = ref(null);
    watch(() => base.value && !base.value.local ? base.value.id : '', async id => {
      fromRepo.value = null;
      if (!id) return;
      try { const r = await api.platformProject(id); if (r && r.project && r.project.id === id && (r.project.from === 'repo' || r.project.from === 'report')) fromRepo.value = r.project; } catch { /* the reported record stays */ }
    }, { immediate: true });
    const cur = computed(() => (base.value && fromRepo.value && fromRepo.value.id === base.value.id ? { ...base.value, ...fromRepo.value } : base.value));
    const ago = iso => { const m = Math.round((Date.now() - Date.parse(iso)) / 60000); return !iso || isNaN(m) ? '' : m < 1 ? t('rpx.now') : m < 60 ? t('rpx.min', { n: m }) : m < 1440 ? t('rpx.h', { n: Math.round(m / 60) }) : t('rpx.d', { n: Math.round(m / 1440) }); };
    // the profile: what this project shared, loaded when it opens (this project: under the id it reports with)
    const sharedId = p => (p ? (p.local ? (p.report && p.report.ok ? p.report.id : '') : p.id) : '');
    watch(() => sharedId(cur.value), async id => {
      Object.assign(st, { tab: (cur.value && platform.projectBack) || 'over', items: [], kind: '', local: false });
      if (cur.value) platform.projectBack = '';
      // another project closes the share screen; this one keeps what was asked for (Neuigkeiten › „Puzzle teilen“,
      // „Erneut teilen“ set it before the project had loaded)
      platform.share = cur.value?.local || cur.value?.here ? (platform.sharePick ? 'suite' : platform.share) : '';
      if (!id) return;
      try { st.items = (await api.platformItems({ project: id })).items || []; } catch { st.items = []; }
    }, { immediate: true });
    watch(() => st.tab, v => { platform.projectTab = v; }, { immediate: true });   // Zurück into this project opens this tab (core/platform.js)
    const isSuite = i => i.kind === 'suites';
    const suites = computed(() => st.items.filter(isSuite));
    const singles = computed(() => st.items.filter(i => !isSuite(i)));
    // what only lies in this project's Brain: its own names per kind that are not shared under the same name
    const localOnly = computed(() => {
      const p = cur.value; if (!p || !p.local) return [];
      const shared = new Set(singles.value.map(i => i.kind + '/' + i.name.toLowerCase()));
      return KINDS.flatMap(k => ((p.contents || {})[k] || []).filter(n => !shared.has(k + '/' + String(n).toLowerCase())).map(n => ({ kind: k, name: n })));
    });
    const kindsHere = computed(() => KINDS.filter(k => singles.value.some(i => i.kind === k) || (st.local && localOnly.value.some(x => x.kind === k))));
    const shownSingles = computed(() => singles.value.filter(i => !st.kind || i.kind === st.kind));
    const shownLocal = computed(() => (st.local ? localOnly.value.filter(x => !st.kind || x.kind === st.kind) : []));
    const taken = computed(() => st.items.reduce((n, i) => n + (i.counts ? i.counts.taken : 0), 0));
    // the same project keeps the same cover colour: six tones from the theme, picked by its id
    const tone = p => peopleTone(p.id);
    const initials = peopleInitials;
    const openItem = id => { platform.item = id; };
    // Teilen ▾ on this project: single items or a suite (components/PlatformShare.js)
    const menu = reactive({ open: false });
    const openShare = how => { menu.open = false; platform.share = how; };
    // "3 Skills · 2 Regelwerke": only the kinds a project has
    const many = (key, n) => t(n === 1 ? key + '.one' : key, { n });
    const counts = p => KINDS.filter(k => p.counts && p.counts[k]).map(k => many('pf.kind.' + k, p.counts[k])).join(' · ') || t('pf.kind.none');
    const day = iso => { const d = new Date(iso); return isNaN(d) ? '' : d.toLocaleDateString([], { day: 'numeric', month: 'short', year: 'numeric' }); };
    const host = p => (p.host ? t('pf.host.' + p.host) : '');
    // A7 Zugang und Freigabe: the summary on the button, joining or knocking, the dialog
    const access = reactive({ open: false, busy: false, msg: '', bad: false });
    const summary = p => (p.access ? t('pac.sum.' + p.access.visibility) + ' · ' + t('pac.sum.' + p.access.join) : t('pac.h'));
    const lockedShown = computed(() => props.locked.filter(p => !props.q.trim() || [p.name, p.sentence].join(' ').toLowerCase().includes(props.q.trim().toLowerCase())));
    async function knock(id) {
      access.busy = true; access.msg = ''; access.bad = false;
      try {
        const r = await api.platformAccessChange({ id, action: 'join' });
        access.msg = r.ok ? t(r.state === 'member' ? 'pac.joined' : 'pac.knocked') : t('pac.err.' + (r.error || 'server'));
        access.bad = !r.ok;
        if (r.ok) emit('reload');
      } catch { access.msg = t('pac.err.server'); access.bad = true; }
      access.busy = false;
    }
    // A9: a call in this project, from its head (the call window covers the page: PlatformCall)
    const startCall = p => enter({ project: p.local ? 'local' : p.id, name: p.name });
    // the channels of this project for the Chat tab (1.14); new channels are made in the Chat tab of the platform
    const chs = reactive({ list: [], cur: 'allgemein' });
    watch(() => [cur.value && cur.value.id, st.tab].join('|'), async () => {
      if (!cur.value || st.tab !== 'chat') return;
      chs.cur = 'allgemein';
      try { chs.list = (await api.workChannels(cur.value.local ? 'local' : cur.value.id)).channels || []; } catch { chs.list = []; }
    });
    const chName = id => ((chs.list.find(c => c.id === id) || {}).name || id);
    // Zurück on the cover: to where the profile was opened (Start, the rail, an item, the chat …), else the list
    const backName = computed(() => (platform.from ? platform.from.label : t('pf.tab.projects')));
    const goBack = () => backFrom(() => { platform.project = ''; });
    // the Werkraum at a glance on the cards and the tab (design werkraum-sichtbar)
    const wrOf = p => glances[p.local ? 'local' : p.id] || null;
    watch(() => (shown.value || []).map(p => (p.local ? 'local' : p.id)).join(','), ids => { for (const id of ids.split(',').filter(Boolean).slice(0, 40)) glance(id); }, { immediate: true });
    watch(() => cur.value && (cur.value.local ? 'local' : cur.value.id), id => { if (id) glance(id); }, { immediate: true });
    // the header chip asks for a tab while the project is already open (components/WorkroomChip.js)
    watch(() => platform.projectBack, v => { if (v && cur.value) { st.tab = v; platform.projectBack = ''; } });
    // Puzzles and Repo are one tab „Repo“ (design trinity-design screens/agents/repo-reiter.html, 2026-11-26): the old names lead there
    // 'agents:runs' (the bell: a run's results) opens the tab Repo at Brain › Agents › Läufe
    watch(() => st.tab, v => { if (String(v).startsWith('agents')) { st.pz = v; st.conn = false; st.tab = 'repo'; return; } if (['tasks', 'docs', 'pages', 'files', 'puzzles'].includes(v)) { if (v !== 'puzzles') st.pz = v === 'pages' ? '' : v === 'files' ? 'assets' : v; st.conn = false; st.tab = 'repo'; } }, { immediate: true });
    // Übersicht › „In Puzzles öffnen“, „Läufe“, a kind: the tab Puzzles at that place ('' as it opens; PlatformPuzzles start)
    const openPz = where => { st.pz = where; st.conn = false; st.tab = 'repo'; };
    // the tab Repo shows the repo's content once Internal reads it; before that (and on „Verbindung“) the connection
    const repoOn = p => !!(p && (p.local || (p.from === 'repo' && p.fromRepo)));
    const openConn = () => { st.conn = true; st.tab = 'repo'; };
    // „Für deine KI“: the id other workbenches read this project by — this one once it is on the internal
    const aiId = p => (p.local ? (p.report && p.report.ok ? p.report.id : '') : p.id);
    return { openText, repoOn, openConn, wrOf, ago, picOf, openPz, aiId, emit, idOf, backName, goBack, call, startCall, chs, chName, access, summary, lockedShown, knock, t, back, platform, st, trades, shown, cur, counts, many, day, host, topicText, KINDS, menu, openShare, suites, singles, localOnly, kindsHere, shownSingles, shownLocal, taken, tone, initials, openItem };
  },
  template: `
  <PlatformShare v-if="cur && (cur.local || cur.here) && platform.share" :project="cur" />
  <div v-else-if="cur" class="pfx" :class="'pfx-k' + tone(cur)">
    <div class="pfx-cover pfx-hero" :class="{ pic: picOf(cur) }"><template v-if="picOf(cur)"><video v-if="picOf(cur).video" class="pfx-pic" :src="picOf(cur).src + '#t=0.1'" muted preload="metadata" tabindex="-1"></video><img v-else class="pfx-pic" :src="picOf(cur).src" alt=""></template><button type="button" class="pfx-back" @click="goBack"><span aria-hidden="true">{{ back() === '←' ? '‹' : '›' }}</span> {{ backName }}</button></div>
    <div class="pfx-head" data-anleitung="projekt-uebersicht.kopf">
      <span class="pfx-logo" aria-hidden="true">{{ initials(cur.name) }}</span>
      <div class="pfx-t">
        <div class="eyebrow">{{ cur.local || cur.here ? t('pf.local') : t('pf.project') }}</div>
        <h2>{{ cur.name }}</h2>
        <div class="pfx-meta">
          <a v-if="cur.repo" :href="cur.repo" target="_blank" rel="noopener">{{ host(cur) }} · {{ cur.repo.replace(/^https?:\\/\\//, '') }}</a><span v-else>{{ t('pf.repo.none') }}</span>
          <span v-if="cur.branch" class="mono">{{ cur.branch }}</span>
          <span v-if="cur.addedAt">{{ t('pfx.since', { date: day(cur.addedAt) }) }}</span>
        </div>
      </div>
      <div class="pfx-acts">
        <button type="button" class="btn pac-btn" data-anleitung="projekt-team.zugang" :title="t('pac.h')" @click="access.open = true"><Icon name="languages" />{{ summary(cur) }}</button>
        <button v-if="!cur.local && !cur.myRole && cur.access && cur.access.join !== 'invite'" type="button" class="btn" :disabled="access.busy" @click="knock(cur.id)">{{ t(cur.access.join === 'open' ? 'pac.joinbtn' : 'pac.ask') }}</button>
        <span v-else-if="cur.myRole === 'requested'" class="pac-rolechip">{{ t('pac.asked') }}</span>
        <button v-if="platform.url && !call.open" type="button" class="btn pw-callbtn" @click="startCall(cur)"><Icon name="meet" />{{ t('pw.call.start') }}</button>
        <a v-if="cur.repo" class="btn" :href="cur.repo" target="_blank" rel="noopener">{{ t('pfi.repo') }}</a>
        <ShareButton v-if="cur.id && cur.id !== 'local'" kind="project" :id="cur.id" :name="cur.name" />
        <button v-if="cur.local || cur.here" type="button" class="btn pfo-editbtn" data-trinity="project.edit" @click="st.edit = true"><Icon name="edit" />{{ t('pfx.ov.edit') }}</button>
        <div v-if="cur.local || cur.here" class="pfs-menu" @keydown.esc="menu.open = false">
          <button type="button" class="btn primary" aria-haspopup="menu" :aria-expanded="String(menu.open)" @click="menu.open = !menu.open">{{ t('pfs.btn') }} ▾</button>
          <div v-if="menu.open" class="pfs-drop" role="menu">
            <button type="button" role="menuitem" @click="openShare('single')"><b>{{ t('pfs.title.single') }}</b><small>{{ t('pfs.menu.single') }}</small></button>
            <button type="button" role="menuitem" @click="openShare('suite')"><b>{{ t('pfs.title.suite') }}</b><small>{{ t('pfs.menu.suite') }}</small></button>
            <button type="button" role="menuitem" @click="openShare('template')"><b>{{ t('pfs.title.template') }}</b><small>{{ t('pfs.menu.template') }}</small></button>
          </div>
        </div></div>
    </div>
    <PlatformProjectEdit v-if="st.edit && (cur.local || cur.here)" :project="cur" @close="st.edit = false" @changed="emit('reload')" />
    <div v-if="access.msg && access.bad" class="pfx-sentence"><PlatformError :what="t('dsp.fail.join')" :text="access.msg" /></div>
    <p v-else-if="access.msg" class="pfx-sentence pac-msg" role="status">{{ access.msg }}</p>
    <PlatformAccess v-if="access.open" :id="cur.local ? 'local' : cur.id" :name="cur.name" @close="access.open = false" @changed="emit('reload')" />
    <p v-if="cur.sentence" class="pfx-sentence">{{ cur.sentence }}</p>
    <p v-if="cur.from === 'repo' && cur.fromRepo" class="pfx-sentence pfx-src" data-trinity="project.source"><i></i><span>{{ t('pfx.src.repo', { branch: cur.fromRepo.branch, commit: String(cur.fromRepo.commit).slice(0, 7), when: ago(cur.fromRepo.at) }) }} · <a href="#" class="link" @click.prevent="openConn">{{ t('pfx.src.conn') }}</a></span></p>
    <p v-else-if="cur.from === 'report'" class="pfx-sentence pfx-src off" data-trinity="project.source"><i></i>{{ t('pfx.src.report') }}</p>
    <div v-if="cur.local" class="mig pfp-note" style="margin: 14px 28px 0">
      <span v-if="cur.shown && cur.report && cur.report.ok">{{ t('pf.local.reported') }}</span>
      <span v-else-if="cur.shown && cur.report" class="pf-state bad">{{ t('pf.report.' + cur.report.error) }}</span>
      <span v-else-if="cur.shown">{{ t('pf.local.shown') }}</span>
      <span v-else>{{ t('pf.local.hidden') }} <code>"platform": { "show": true }</code></span>
    </div>
    <div class="pfx-stats">
      <div><b>{{ taken }}</b><small>{{ t('pfx.stat.taken') }}</small></div>
      <div><b>{{ singles.length }}</b><small>{{ t('pfx.stat.shared') }}</small></div>
      <div><b>{{ suites.length }}</b><small>{{ t('pfx.stat.suites') }}</small></div>
      <div><b>{{ (cur.people || []).length }}</b><small>{{ t('pfx.stat.people') }}</small></div>
      <div><b>{{ cur.state ? cur.state.openTasks : 0 }}</b><small>{{ t('pfx.stat.tasks') }}</small></div>
    </div>
    <PlatformTabs class="pfx-tabs">
      <button v-for="tb in ['over', 'werkraum', 'res', 'repo', 'chat', 'team', ...(platform.me ? ['trinity'] : [])]" :key="tb" type="button" role="tab" :data-anleitung="'internal.projekt.tab.' + tb" :aria-selected="String(st.tab === tb)" :class="{ on: st.tab === tb }" @click="st.conn = false; st.tab = tb">{{ t('pfx.tab.' + tb) }}<TestingMark where="project" :tab="tb" :label="t('pfx.tab.' + tb)" /><span v-if="tb === 'werkraum' && wrOf(cur) && wrOf(cur).agents" class="wr-tabdot" :title="t('wr.chip.title', { n: wrOf(cur).agents, z: wrOf(cur).zones })"><i></i>{{ wrOf(cur).agents }}</span><small v-if="tb === 'res'">{{ st.items.length }}</small><small v-if="tb === 'team'">{{ (cur.people || []).length }}</small><b v-if="tb === 'repo' && cur.agentResults" class="nav-count pfx-tabcount" :aria-label="openText(cur.agentResults)">{{ cur.agentResults }}</b></button>
    </PlatformTabs>
    <!-- T5: Trinity with this project as its place (design internal-trinity-chat, part 2) -->
    <div v-if="st.tab === 'trinity'" class="pfx-wide"><PlatformTrinity :scope="cur.local ? 'local' : cur.id" /></div>
    <!-- T-DX9D: Brain and Memory as in the workbench, one tab instead of Aufgaben, Doku and Seiten (components/PlatformPuzzles.js) -->
    <div v-else-if="st.tab === 'repo' && repoOn(cur) && !st.conn" class="pfx-wide"><PlatformPuzzles :key="cur.id" :id="cur.local ? 'local' : cur.id" :local="!!cur.local" :name="cur.name" :start="st.pz" :open="cur.agentResults || 0" :source="cur.local ? null : { url: cur.repo || '', ...cur.fromRepo }" @connection="openConn" /></div>
    <div v-else-if="st.tab === 'docs'" class="pfx-wide"><PlatformDocs :id="cur.id" /></div>
    <!-- T-DX9D 4c: the project's pages, from the repo and from the internal (components/PlatformPages.js) -->
    <div v-else-if="st.tab === 'pages'" class="pfx-wide"><PlatformPages :id="cur.local ? 'local' : cur.id" :local="!!cur.local" /></div>
    <div v-else-if="st.tab === 'files'" class="pfx-wide"><PlatformFiles :id="cur.local ? 'local' : cur.id" /></div>
    <div v-else-if="st.tab === 'repo'" class="pfx-wide"><PlatformRepo :id="cur.local ? 'local' : cur.id" :repo="cur.repo || ''" :back="repoOn(cur)" @back="st.conn = false" @changed="emit('reload')" />
      <!-- the runs of the agents are on the server, not in the repo: reachable before the repo is connected too -->
      <section v-if="!repoOn(cur) && !cur.local" class="pfx-runs"><h3>{{ t('pfx.runs.h') }}</h3><PlatformAgentRuns :id="cur.id" /></section></div>
    <div v-else-if="st.tab === 'werkraum'" class="pfx-wide"><PlatformWorkroom :id="cur.local ? 'local' : cur.id" :name="cur.name" /></div>
    <div v-else-if="st.tab === 'chat'" class="pfx-wide pw">
      <div v-if="chs.list.length > 1 || (wrOf(cur) && wrOf(cur).open)" class="pf-filter" data-anleitung="projekt-chat.kanaele" role="group" :aria-label="t('pw.ch.h')"><button v-if="!chs.list.length" type="button" class="chip" :aria-pressed="String(chs.cur === 'allgemein')" @click="chs.cur = 'allgemein'"># {{ chName('allgemein') }}</button><button v-for="c in chs.list" :key="c.id" type="button" class="chip" :aria-pressed="String(chs.cur === c.id)" @click="chs.cur = c.id"># {{ c.name }}</button><button v-if="wrOf(cur) && wrOf(cur).open" type="button" class="chip" :aria-pressed="String(chs.cur === '~werkraum')" @click="chs.cur = '~werkraum'"># {{ t('pfx.tab.werkraum') }}</button></div>
      <!-- the Absprache of the Werkraum as a channel (design werkraum-sichtbar, question 1) -->
      <PlatformWorkroom v-if="chs.cur === '~werkraum'" talk-only :id="cur.local ? 'local' : cur.id" :name="cur.name" />
      <PlatformChat v-else :key="chs.cur" :id="cur.local ? 'local' : cur.id" :name="cur.name" :channel="chs.cur" :channel-name="chName(chs.cur)" />
    </div>
    <div v-else class="pfx-body">
      <div class="pfx-col">
        <div v-if="st.tab === 'over'" class="pfx-sec" data-anleitung="projekt-uebersicht.worum"><h3>{{ t('pfx.about') }}</h3><p>{{ cur.description || (cur.local ? t('pf.desc.local') : t('pf.desc.none')) }}</p></div>
        <PlatformOverview v-if="st.tab === 'over'" :id="cur.local ? 'local' : cur.id" :tasks="cur.state ? cur.state.openTasks : 0" @open="openPz" />

        <div v-if="st.tab === 'over' || st.tab === 'res'" class="pfx-sec" data-anleitung="projekt-uebersicht.ressourcen">
          <h3>{{ t('pfx.res') }}<label v-if="cur.local && localOnly.length" class="pfx-only"><input type="checkbox" v-model="st.local"> {{ t('pfx.only') }}</label></h3>
          <template v-if="suites.length">
            <div class="pfx-res-h" data-anleitung="projekt-ressourcen.suiten">{{ t('pfx.suites') }} <small>{{ t('pfx.suites.sub') }}</small></div>
            <div class="pfx-items">
              <button v-for="i in suites" :key="i.id" type="button" class="pfx-item pic" @click="openItem(i.id)"><PlatformCover :item="i" /><span class="k pi-k"><PlatformIcon :item="i" />{{ t('pfx.one.suites') }}<span class="took">{{ many('pf.disc.taken', i.counts.taken) }}</span></span><b>{{ i.name }}</b><small>{{ i.description }}</small></button>
            </div>
          </template>
          <div class="pfx-res-h" data-anleitung="projekt-ressourcen.einzeln">{{ t('pfx.single') }} <small>{{ t('pfx.single.sub') }}</small></div>
          <div v-if="kindsHere.length > 1" class="pf-filter" data-anleitung="projekt-ressourcen.filter" role="group" :aria-label="t('pf.disc.kinds')">
            <button type="button" class="chip" :aria-pressed="String(!st.kind)" @click="st.kind = ''">{{ t('pf.filter.all') }}</button>
            <button v-for="k in kindsHere" :key="k" type="button" class="chip" :aria-pressed="String(st.kind === k)" @click="st.kind = st.kind === k ? '' : k">{{ t('pf.kindh.' + k) }}</button>
          </div>
          <p v-if="!shownSingles.length && !shownLocal.length" class="tf-empty framed">{{ t('pfx.res.none') }}</p>
          <div class="pfx-items">
            <button v-for="i in (st.tab === 'over' ? shownSingles.slice(0, 4) : shownSingles)" :key="i.id" type="button" class="pfx-item pic" :data-anleitung="i === shownSingles[0] ? 'projekt-ressourcen.karte' : null" @click="openItem(i.id)"><PlatformCover :item="i" /><span class="k pi-k"><PlatformIcon :item="i" />{{ t('pfx.one.' + i.kind) }}<span class="took">{{ many('pf.disc.taken', i.counts.taken) }}</span></span><b>{{ i.name }}</b><small>{{ i.description }}</small></button>
            <div v-for="x in shownLocal" :key="x.kind + x.name" class="pfx-item local"><span class="k">{{ t('pfx.one.' + x.kind) }}<span>{{ t('pfx.local') }}</span></span><b>{{ x.name }}</b></div>
          </div>
          <button v-if="st.tab === 'over' && shownSingles.length > 4" type="button" class="link" style="justify-self:start" @click="st.tab = 'res'">{{ t('pfx.res.all', { n: shownSingles.length }) }}</button>
        </div>

        <div v-if="st.tab === 'team'" class="pfx-sec" data-anleitung="projekt-team.liste"><h3>{{ t('pfx.tab.team') }}</h3>
          <div v-if="cur.people && cur.people.length" class="pfx-people"><span v-for="x in cur.people" :key="x"><Avatar :name="x" :id="idOf(x)" />{{ x }}</span></div>
          <p v-else class="p">–</p>
        </div>
      </div>
      <aside class="pfx-side">
        <div v-if="st.tab !== 'team' && cur.people && cur.people.length" class="pfx-box"><h4>{{ t('pfx.tab.team') }}</h4><div class="pfx-people"><span v-for="x in cur.people.slice(0, 5)" :key="x"><Avatar :name="x" :id="idOf(x)" />{{ x }}</span></div></div>
        <PlatformForAi v-if="st.tab === 'over' && aiId(cur)" :name="cur.name" :id="aiId(cur)" />
        <div class="pfx-box" data-anleitung="projekt-team.stand"><h4>{{ t('pf.sec.state') }}</h4>
          <dl class="pfp-dl">
            <dt>{{ t('pf.state.last') }}</dt><dd>{{ cur.state && cur.state.lastActivity ? day(cur.state.lastActivity) : '–' }}</dd>
            <dt>{{ t('pf.state.tasks') }}</dt><dd>{{ cur.state ? cur.state.openTasks : 0 }}</dd>
            <template v-if="cur.addedAt"><dt>{{ t('pf.state.added') }}</dt><dd>{{ day(cur.addedAt) }}</dd></template>
          </dl></div>
        <div class="pfx-box"><h4>{{ t('pf.sec.topics') }}</h4>
          <div v-if="cur.topics && cur.topics.length" class="pf-tags"><span v-for="x in cur.topics" :key="x">{{ topicText(x) }}</span></div><p v-else class="p">{{ t('pf.topics.none') }}</p></div>
      </aside>
    </div>
  </div>

  <div v-else class="pfp">
    <div v-if="trades.length" class="pf-filter" data-anleitung="projekte.filter" role="group" :aria-label="t('pf.filter')">
      <button type="button" class="chip" :aria-pressed="String(!st.trade)" @click="st.trade = ''">{{ t('pf.filter.all') }}</button>
      <button v-for="x in trades" :key="x" type="button" class="chip" :aria-pressed="String(st.trade === x)" @click="st.trade = st.trade === x ? '' : x">{{ x }}</button>
    </div>
    <StateLine v-if="!shown.length" :text="t('pf.projects.none')" framed />
    <div class="pf-cards">
      <button v-for="p in shown" :key="p.id" type="button" class="pf-card" :class="{ mine: p.local || p.here }" :data-anleitung="p === shown[0] ? 'projekte.karte' : null" @click="platform.from = null; platform.project = p.id">
        <span class="pf-pic" :class="'pfx-k' + tone(p)"><template v-if="picOf(p)"><video v-if="picOf(p).video" :src="picOf(p).src + '#t=0.1'" muted preload="metadata" tabindex="-1"></video><img v-else :src="picOf(p).src" alt="" loading="lazy"></template><span v-else class="pfx-cover pf-pic-band"></span><span v-if="p.agentResults" class="pf-res-badge" :title="openText(p.agentResults)"><i><Icon name="nav-agents" /></i>{{ openText(p.agentResults) }}</span></span>
        <span class="pf-card-top"><b>{{ p.name }}</b><small v-if="p.here" class="pf-flag" data-anleitung="projekte.dieses">{{ t('pf.local.flag.shown') }}</small><small v-else-if="p.local" class="pf-flag" data-anleitung="projekte.dieses">{{ p.shown ? t('pf.local.flag.shown') : t('pf.local.flag.hidden') }}</small></span>
        <span class="pf-card-text">{{ p.sentence || (p.local ? t('pf.desc.local') : '') }}</span>
        <span class="pf-card-foot" :data-anleitung="p === shown[0] ? 'projekte.inhalt' : null"><span>{{ counts(p) }}</span><span>{{ host(p) }}<template v-if="p.people && p.people.length"> · {{ many('pf.people.n', p.people.length) }}</template></span></span>
        <span v-if="wrOf(p) && wrOf(p).agents" class="wr-cardline"><i></i>{{ t('wr.card', { n: wrOf(p).agents }) }}<span v-if="wrOf(p).zones" class="dz">· {{ t('wr.card.dz', { n: wrOf(p).zones }) }}</span></span>
      </button>
      <div v-for="p in lockedShown" :key="'l' + p.id" class="pf-card pac-locked">
        <span class="pf-pic" :class="'pfx-k' + tone(p)"><span class="pfx-cover pf-pic-band"></span></span>
        <span class="pf-card-top"><b>{{ p.name }}</b><small class="pf-flag"><Icon name="lock" />{{ t('pac.lockedflag') }}</small></span>
        <span class="pf-card-text">{{ p.sentence || '' }}</span>
        <span class="pf-card-foot"><span>{{ t(p.join === 'open' ? 'pac.locked.open' : 'pac.locked.request') }}</span>
          <span v-if="p.requested">{{ t('pac.asked') }}</span>
          <button v-else type="button" class="btn sm" :disabled="access.busy" @click="knock(p.id)">{{ t(p.join === 'open' ? 'pac.joinbtn' : 'pac.ask') }}</button></span>
      </div>
    </div>
    <PlatformError v-if="access.msg && access.bad && !cur" :what="t('dsp.fail.join')" :text="access.msg" />
    <p v-else-if="access.msg && !cur" class="pac-msg" role="status">{{ access.msg }}</p>
  </div>`,
};
