import { reactive, computed, watch, ref, nextTick, onMounted, onBeforeUnmount } from 'vue';
import { t, I18n } from '../core/i18n.js';
import { api } from '../core/api.js';
import { platform, mediaUrl, markFrom, nameOfPerson, inBrowser, repoFolder } from '../core/platform.js';
import { mdToHtml } from '../core/tasks.js';
import { tone as peopleTone } from '../core/people.js';
import PlatformError from './PlatformError.js';
import PlatformTabs from './PlatformTabs.js';
import PlatformIcon from './PlatformIcon.js';
import ShareButton from './ShareButton.js';
import { onPlatformLive } from '../core/platform-live.js';

/**
 * trinity-internal: one shared item as its own page in the main column (design entwicklung/design/skill-seite-v1.html).
 * The head reads like a project's: where it comes from, the numbers, Übernehmen or Update. Three tabs:
 *   Übersicht  a picture or video that explains it comes first, then its main text (SKILL.md and the like) or a suite's
 *              parts as cards; beside them the feedback („Hilft mir“, „Hat Probleme“), topic, target, Baseline, Ausmustern
 *   Inhalt     every file of the version: the folder on the left, the file on the right, read or as plain text;
 *              a suite's files by part; files are only ever shown, nothing runs
 *   Versionen  picking an older version shows the whole page as it was
 * It opens from every place that shows an item by setting platform.item; the place stays as it was behind it
 * (screens/Platform.js), and Zurück leads there. ← → go through the pictures on the overview.
 */

// Without a front matter for reading; pictures become their text: a shared file must not reach into this project's
// files, and web pictures stay out as everywhere in the workbench
const readable = src => String(src).replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n?/, '').replace(/!\[([^\]]*)\]\(/g, '[$1](');
const isMd = p => /\.(md|markdown)$/i.test(String(p));
const base = p => String(p).split('/').pop();
const dirOf = p => (String(p).includes('/') ? String(p).slice(0, String(p).lastIndexOf('/')) : '');
const MAIN = /^(skill|readme|agent|rules|convention|hook)\.md$/i;
function mainOf(files) {
  const names = files.map(f => f.path);
  return names.find(p => /^skill\.md$/i.test(p)) || names.find(p => MAIN.test(p)) || names.find(p => !p.includes('/') && isMd(p)) || names.find(p => !p.includes('/')) || names[0] || '';
}

export default {
  components: { PlatformError, PlatformIcon, ShareButton, PlatformTabs },
  props: { projects: { type: Array, default: () => [] } },
  setup(props) {
    const blank = { item: null, error: '', at: 0, version: 0, fills: [], votes: null, why: null, vmsg: '', tab: 'over', files: null, filesErr: '', open: '', doc: null, docErr: '', mode: 'read', main: null, readme: null, about: 'readme' };
    const st = reactive({ ...blank, taken: {}, mine: '', retire: '', successor: '', retireErr: '', retireBusy: false });
    // this project's id on the platform: what it shared itself is not taken over, it is its own
    // (the id it reports under: the last part of its repo address, as engine/lib/platform.js projectId)
    api.platformProject('local').then(r => {
      const last = String((r.project && r.project.repo) || '').replace(/\/+$/, '').split('/').pop() || '';
      st.mine = last.toLowerCase().replace(/[^a-z0-9-]+/g, '-').replace(/^-+|-+$/g, '');
    }).catch(() => {});
    const backBtn = ref(null), stage = ref(null);
    let before = null, wantedPart = null;
    watch(() => platform.item, async id => {
      Object.assign(st, blank);
      wantedPart = null;
      if (!id) return;
      loadVotes(id);
      try {
        const r = await api.platformItem(id);
        if (platform.item !== id) return;
        st.item = r.item || null; st.error = r.item ? '' : r.error || 'missing';
        st.version = st.item ? st.item.latest : 0;
      } catch { st.error = 'server'; }
      api.platformTaken().then(r => { st.taken = r.taken || {}; }).catch(() => {});
      if (st.item && st.item.kind === 'suites') baselineOf(id);
      if (st.item) loadFiles();
    }, { immediate: true });

    // 1.28: what this version holds; the main text stands on the overview
    const cached = new Map();
    function fileOf(id, version, p) {
      const k = `${id}|${version}|${p}`;
      if (!cached.has(k)) cached.set(k, api.platformFile(id, version, p).catch(() => ({ error: 'server' })).then(r => { if (r.error) cached.delete(k); return r; }));
      return cached.get(k);
    }
    async function loadFiles() {
      const id = platform.item, v = st.version;
      st.files = null; st.filesErr = ''; st.main = null; st.readme = null;
      const r = await api.platformFiles(id, v).catch(() => ({ files: [], error: 'server' }));
      if (platform.item !== id || st.version !== v) return;
      st.files = r.files || []; st.filesErr = r.error || '';
      const main = st.item.kind === 'suites' ? '' : mainOf(st.files);
      if (main) fileOf(id, v, main).then(x => { if (platform.item === id && st.version === v && x.file && x.file.text !== undefined) st.main = x.file; });
      // the long description for people (design puzzles-beschreibung, S1): a README.md at the top of the puzzle; the overview
      // shows it first and switches to the text for the AI (the SKILL.md …)
      const readme = st.files.map(f => f.path).find(p => /^readme\.md$/i.test(p));
      if (readme && readme !== main) fileOf(id, v, readme).then(x => { if (platform.item === id && st.version === v && x.file && x.file.text !== undefined) st.readme = x.file; });
      if (wantedPart) { const p = wantedPart; wantedPart = null; openPart(p); }
      else if (st.tab === 'files') openFile(st.files.some(f => f.path === st.open) ? st.open : firstFile());
    }
    const firstFile = () => (st.item.kind === 'suites' ? (st.files[0] ? st.files[0].path : '') : mainOf(st.files));
    async function openFile(p) {
      st.open = p; st.doc = null; st.docErr = '';
      if (!p || mediaAt(p)) return;
      const id = platform.item, v = st.version;
      const r = await fileOf(id, v, p);
      if (platform.item !== id || st.version !== v || st.open !== p) return;
      if (r.file) st.doc = r.file; else st.docErr = r.error || 'server';
    }
    function showTab(tab) {
      st.tab = tab;
      if (tab === 'files' && st.files && !st.open) openFile(firstFile());
    }

    // Baseline: the points this suite fills, measured against this project (lib/basis.js suites)
    async function baselineOf(id) {
      try {
        const [b, s] = await Promise.all([api.baseline(I18n.state.lang), api.baselineSuites()]);
        if (platform.item !== id) return;
        const map = (s && s.suites) || {};
        st.fills = ((b && b.items) || []).filter(i => (map[i.id] || []).some(x => x.id === id))
          .map(i => ({ id: i.id, name: i.name, need: ['thin', 'else', 'missing'].includes(i.status) }))
          .sort((a, c) => Number(c.need) - Number(a.need));
      } catch { st.fills = []; }
    }
    // Reden A: the votes (with a server)
    async function loadVotes(id) {
      if (!platform.url) return;
      const r = await api.redenVotes(id).catch(() => ({ ok: false }));
      if (platform.item === id) st.votes = r.ok ? r : null;
    }
    const offLive = onPlatformLive(n => { if (n.live === 'votes' && n.item === platform.item) loadVotes(n.item); });
    onBeforeUnmount(offLive);
    const myVote = computed(() => (st.votes && st.votes.mine ? st.votes.mine.vote : ''));
    async function vote(kind, text = '') {
      st.vmsg = '';
      const id = platform.item;
      const r = await api.redenVote(id, myVote.value === kind && kind === 'helps' ? '' : kind, text).catch(() => ({ ok: false }));
      if (!r.ok) { st.vmsg = r.error || 'server'; return; }
      if (platform.item === id) { st.votes = r; st.why = null; }
    }
    function problems() {
      if (myVote.value === 'problems') return api.redenVote(platform.item, '').then(r => { if (r.ok) st.votes = r; }).catch(() => {});
      st.why = st.why === null ? '' : null;
    }
    const version = computed(() => (st.item && (st.item.versions || []).find(v => v.version === st.version)) || null);
    const media = computed(() => (version.value && version.value.media) || []);
    const cur = computed(() => media.value[st.at] || null);
    const mediaAt = p => media.value.find(m => m.file === p) || null;
    const src = m => mediaUrl(st.item.id, st.version, m);
    const have = computed(() => (st.item && st.taken[st.item.id] ? st.taken[st.item.id].version : 0));
    // the overview's text: the README first when there is one (a suite has only that), else the main file
    const shownDoc = computed(() => (st.readme && (st.about === 'readme' || !st.main) ? st.readme : st.main));
    const latest = computed(() => (st.item ? (st.item.versions || [])[st.item.versions.length - 1] : null));
    const go = d => { if (media.value.length) st.at = (st.at + d + media.value.length) % media.value.length; };
    const pick = v => { if (v === st.version) return; st.version = v; st.at = 0; loadFiles(); };
    const partName = key => { const p = ((st.item && st.item.parts) || []).find(x => `${x.kind}/${x.name}` === key); return p ? (p.title || p.name) : key; };

    const own = computed(() => !!st.mine && !!st.item && st.item.project === st.mine);
    // S2: the folder of the version shown in its repo, and the links it came with (contract 1.40)
    const repoAt = computed(() => { const v = version.value || latest.value; return v && v.origin ? repoFolder(v.origin) : ''; });
    const links = computed(() => { const v = version.value || latest.value; return (v && Array.isArray(v.links) ? v.links : []).filter(l => /^https?:\/\//i.test(String(l.url || ''))); });
    const shownVersion = computed(() => (st.item && version.value && st.version !== st.item.latest ? version.value : null));
    const target = computed(() => (st.item && st.item.kind !== 'suites' ? String(st.item.path || `{brain}/${st.item.id}`).replace('{brain}', 'trinity-brain') : ''));
    const partPrefix = p => `${p.kind}/${p.name}/`;
    const filesOfPart = p => (st.files || []).filter(f => f.path.startsWith(partPrefix(p)));
    // the folder on the left: a suite by part, anything else by directory
    const tree = computed(() => {
      const files = st.files || [];
      if (st.item && st.item.parts) {
        const groups = st.item.parts.map(p => ({ key: partPrefix(p), label: `${t('pfx.one.' + p.kind)} · ${p.title || p.name}`, part: true, rows: filesOfPart(p).map(f => ({ ...f, name: f.path.slice(partPrefix(p).length) })) }));
        const rest = files.filter(f => !st.item.parts.some(p => f.path.startsWith(partPrefix(p))));
        if (rest.length) groups.push({ key: 'rest', label: t('pfp.files.rest'), part: true, rows: rest.map(f => ({ ...f, name: f.path })) });
        return groups.filter(g => g.rows.length);
      }
      const dirs = [...new Set(files.map(f => dirOf(f.path)))].sort((a, b) => (a === '' ? -1 : b === '' ? 1 : a.localeCompare(b)));
      return dirs.map(d => ({ key: d || 'root', label: d, part: false, rows: files.filter(f => dirOf(f.path) === d).map(f => ({ ...f, name: base(f.path) })) }));
    });
    function openPart(p) {
      st.tab = 'files';
      if (!st.files) { wantedPart = p; return; }   // clicked before the list came: loadFiles opens it
      const inPart = filesOfPart(p).map(f => ({ ...f, path: f.path.slice(partPrefix(p).length) }));
      const main = mainOf(inPart);
      openFile(main ? partPrefix(p) + main : st.files[0] ? st.files[0].path : '');
    }
    const sizeText = n => (n < 1024 ? `${n} B` : n < 1048576 ? `${(n / 1024).toFixed(1)} KB` : `${(n / 1048576).toFixed(1)} MB`);
    const lines = text => String(text).replace(/\r\n/g, '\n').replace(/\n$/, '').split('\n');
    // a file of a shared item reads like on GitHub: paragraphs, tables, lists, alerts, links (core/markdown.js doc)
    const html = text => mdToHtml(readable(text), { doc: true });
    const canRead = computed(() => !!st.doc && st.doc.text !== undefined && isMd(st.doc.path));

    // where Zurück leads: the place the page opened over
    const backName = computed(() => {
      if (platform.itemSettings) return t('settings.title');
      if (platform.tab === 'projects' && platform.project) return projectName(platform.project);
      if (platform.tab === 'people' && platform.person) return nameOfPerson(platform.person) || t('pf.tab.people');
      return t('pf.tab.' + platform.tab);
    });
    function close() {
      if (platform.itemSettings) { platform.settings = platform.itemSettings; platform.itemSettings = ''; }
      platform.item = '';
    }
    function onKey(e) {
      if (!platform.item || platform.take || st.tab !== 'over') return;
      const inField = e.target && /^(INPUT|TEXTAREA|SELECT|VIDEO)$/.test(e.target.tagName);
      if (!inField && e.key === 'ArrowRight') { e.preventDefault(); go(1); }
      if (!inField && e.key === 'ArrowLeft') { e.preventDefault(); go(-1); }
    }
    function full() { const el = stage.value; if (!el) return; if (document.fullscreenElement) document.exitFullscreen(); else if (el.requestFullscreen) el.requestFullscreen().catch(() => {}); }
    // focus moves to Zurück when the page opens and back to where it was when it closes
    watch(() => !!platform.item && !platform.take, async open => {
      if (open) { before = document.activeElement; await nextTick(); if (backBtn.value) backBtn.value.focus({ preventScroll: true }); }
      else if (before && before.focus && document.contains(before)) { before.focus({ preventScroll: true }); before = null; }
    }, { immediate: true });
    onMounted(() => window.addEventListener('keydown', onKey));
    onBeforeUnmount(() => window.removeEventListener('keydown', onKey));

    const projectName = id => { const x = props.projects.find(p => (id === 'local' ? p.local : p.id === id)); return x ? x.name : id; };
    // the profile's Zurück and Übernehmen's Zurück lead back to this page (design standard B)
    const openProject = id => { markFrom(st.item ? st.item.name : ''); platform.item = ''; platform.tab = 'projects'; platform.project = id; platform.person = ''; };
    const take = () => { markFrom(st.item.name); platform.takeName = st.item.name; platform.take = st.item.id; };
    const topicText = topic => String(topic || '').split('/').join(' › ');
    const day = iso => { const d = new Date(iso); return isNaN(d) ? '' : d.toLocaleDateString([], { day: 'numeric', month: 'short', year: 'numeric' }); };
    const many = (key, n) => t(n === 1 ? key + '.one' : key, { n });
    const initial = name => String(name || '?').charAt(0);
    const toneOf = id => peopleTone(id || '');
    // 1.25: mark as outdated, withdraw, or set active again; what is at the projects stays there
    async function setState(state) {
      st.retireBusy = true; st.retireErr = '';
      try {
        const r = await api.platformItemState(st.item.id, state, state === 'deprecated' ? st.successor : '');
        if (!r.ok) { st.retireErr = r.error; return; }
        for (const k of ['state', 'successor', 'retiredAt', 'retiredBy']) delete st.item[k];
        if (r.state !== 'active') Object.assign(st.item, r);
        delete st.item.ok;
        st.retire = ''; st.successor = '';
      } catch { st.retireErr = 'unreachable'; }
      finally { st.retireBusy = false; }
    }
    return { repoAt, links, shownDoc, inBrowser, setState, t, platform, st, take, projectName, backBtn, stage, version, media, cur, src, have, latest, go, pick, partName, close, full, openProject, topicText, day, many, myVote, vote, problems, own, shownVersion, target, tree, filesOfPart, openPart, openFile, showTab, mediaAt, sizeText, lines, html, canRead, backName, isMd, initial, toneOf };
  },
  template: `
  <div v-if="platform.item" class="pfx ipg" :class="'pfx-k' + toneOf(platform.item)">
    <div class="pfx-cover pfx-hero ipg-hero"><button ref="backBtn" type="button" class="pfx-back" @click="close"><span aria-hidden="true">‹</span> {{ backName }}</button></div>

    <div v-if="st.error" class="pfi-msg"><PlatformError :what="t(st.error === 'missing' ? 'pf.item.missing' : 'pf.error')" :todo="st.error === 'missing' ? '-' : ''" /></div>
    <p v-else-if="!st.item" class="p pfi-msg">{{ t('pf.loading') }}</p>
    <template v-else>
      <div class="pfx-head">
        <span class="pfx-logo" aria-hidden="true"><PlatformIcon v-if="st.item.icon" :item="st.item" /><template v-else>{{ initial(st.item.name) }}</template></span>
        <div class="pfx-t">
          <div class="eyebrow">{{ t('pfx.one.' + st.item.kind) }} · v{{ st.version }}</div>
          <h2>{{ st.item.name }}</h2>
          <div v-if="version" class="pfx-meta">
            <button v-if="st.item.project" type="button" class="link" @click="openProject(st.item.project)">{{ t('pf.item.from', { project: projectName(st.item.project) }) }}</button>
            <span v-if="version.by">{{ version.by }}</span><span>{{ day(version.at) }}</span>
          </div>
        </div>
        <div class="pfx-acts">
          <span v-if="own" class="pft-have">{{ t('pfi.own') }}</span>
          <!-- P4: taking needs the project on a computer; in the browser the button stays, off, and says why -->
          <button v-else-if="inBrowser()" type="button" class="btn primary" disabled :title="t('pfb.wbonly.take')">{{ t(st.item.kind === 'suites' ? 'pft.cta.suite' : 'pft.cta') }}</button>
          <button v-else-if="st.item.state === 'withdrawn' && !have" type="button" class="btn primary" disabled>{{ t('pfa.item.gone') }}</button>
          <button v-else-if="!have" type="button" class="btn primary" @click="take">{{ t(st.item.kind === 'suites' ? 'pft.cta.suite' : 'pft.cta') }}</button>
          <button v-else-if="have < st.item.latest" type="button" class="btn primary" @click="take">{{ t('dsp.update.to', { v: st.item.latest }) }}</button>
          <span v-else class="pft-have">{{ t('pft.cta.have', { v: have }) }}</span>
          <span v-if="inBrowser() && !own" class="wb-only">{{ t('pfb.wbonly.take') }}</span>
          <a v-if="repoAt" class="btn" :href="repoAt" target="_blank" rel="noopener">{{ t('pfi.repo') }}</a>
          <!-- Teilen: link, a message (the send dialog), the system's share sheet — as in trinity-community -->
          <ShareButton v-if="st.item.state !== 'withdrawn'" kind="item" :id="st.item.id" :item-kind="st.item.kind" :name="st.item.name" />
        </div>
      </div>
      <p v-if="st.item.state" class="err ipg-state" role="status"><b>{{ t('pfa.item.' + st.item.state, { date: day(st.item.retiredAt) }) }}</b> <span v-if="st.item.successor">{{ t('pfa.retired.next', { name: st.item.successor }) }}</span></p>
      <div class="ipg-lead">
        <p class="pfx-sentence">{{ st.item.description }}</p>
        <div class="pfx-stats">
          <div><b>{{ st.item.counts.taken }}</b><small>{{ t('pf.item.taken') }}</small></div>
          <div><b>{{ st.item.counts.updated }}</b><small>{{ t('pf.item.updated') }}</small></div>
          <div><b>{{ st.item.counts.removed }}</b><small>{{ t('pf.item.removed') }}</small></div>
          <div v-if="st.files && st.files.length"><b>{{ st.files.length }}</b><small>{{ t('pfp.stat.files') }}</small></div>
          <div><b>{{ (st.item.versions || []).length }}</b><small>{{ t('pf.item.versions') }}</small></div>
        </div>
      </div>
      <PlatformTabs class="ipg-tabs">
        <button type="button" role="tab" :aria-selected="String(st.tab === 'over')" :class="{ on: st.tab === 'over' }" @click="showTab('over')">{{ t('pfx.tab.over') }}</button>
        <button type="button" role="tab" :aria-selected="String(st.tab === 'files')" :class="{ on: st.tab === 'files' }" @click="showTab('files')">{{ t('pfp.tab.files') }}<small v-if="st.files && st.files.length">{{ st.files.length }}</small></button>
        <button type="button" role="tab" :aria-selected="String(st.tab === 'vers')" :class="{ on: st.tab === 'vers' }" @click="showTab('vers')">{{ t('pf.item.versions') }}<small>{{ (st.item.versions || []).length }}</small></button>
      </PlatformTabs>
      <div v-if="shownVersion" class="ipg-oldv" role="status"><span>{{ t('pfp.old', { v: st.version, date: day(shownVersion.at) }) }}</span><button type="button" class="link" @click="pick(st.item.latest)">{{ t('pfp.old.back') }}</button></div>

      <div v-if="st.tab === 'over'" class="pfx-body">
        <div class="pfx-col">
          <section v-if="media.length" ref="stage" class="pfi-stage" :aria-label="t('pfi.media')">
            <div class="pfi-shot">
              <img v-if="cur.type === 'image'" :key="'i' + st.version + cur.file" :src="src(cur)" :alt="cur.caption || st.item.name">
              <video v-else :key="'v' + st.version + cur.file" :src="src(cur)" controls playsinline preload="metadata" :aria-label="cur.caption || st.item.name"></video>
              <template v-if="media.length > 1">
                <button type="button" class="pfi-nav prev" :aria-label="t('pfi.prev')" @click="go(-1)">‹</button>
                <button type="button" class="pfi-nav next" :aria-label="t('pfi.next')" @click="go(1)">›</button>
              </template>
              <button v-if="cur.type === 'image'" type="button" class="pfi-full" :aria-label="t('pfi.full')" :title="t('pfi.full')" @click="full">⤢</button>
            </div>
            <div class="pfi-cap">
              <span>{{ cur.caption }}<small v-if="cur.part"> · {{ partName(cur.part) }}</small></span>
              <small class="mono">{{ st.at + 1 }} / {{ media.length }}</small>
            </div>
            <div v-if="media.length > 1" class="pfi-strip" role="tablist" :aria-label="t('pfi.media')">
              <button v-for="(m, i) in media" :key="m.file" type="button" role="tab" :aria-selected="String(i === st.at)" :class="{ on: i === st.at }" :title="m.caption" @click="st.at = i">
                <img v-if="m.type === 'image'" :src="src(m)" alt="" loading="lazy">
                <video v-else :src="src(m) + '#t=0.1'" muted preload="metadata" tabindex="-1"></video>
                <i v-if="m.type === 'video'" aria-hidden="true">▶</i>
              </button>
            </div>
          </section>
          <div v-else class="ipg-nomedia">
            <b>{{ (st.item.versions || []).some(v => v.media && v.media.length) ? t('pfi.none.version') : t('pfp.nomedia') }}</b>
            <span>{{ t(own ? 'pfp.nomedia.own' : 'pfp.nomedia.other') }}</span>
          </div>

          <div v-if="shownDoc" class="ipg-doc"><div class="ipg-doc-h">
              <span v-if="st.readme && st.main" class="seg" role="radiogroup" :aria-label="t('pbd.which')"><button type="button" role="radio" :aria-checked="String(st.about === 'readme')" @click="st.about = 'readme'">{{ t('pbd.about') }}</button><button type="button" role="radio" :aria-checked="String(st.about === 'main')" @click="st.about = 'main'">{{ t('pbd.forAi') }} · {{ st.main.path }}</button></span>
              <span v-else class="mono">{{ shownDoc.path }}</span><small>{{ sizeText(shownDoc.size) }}</small></div>
            <div v-if="isMd(shownDoc.path)" class="sk-md ipg-md" v-html="html(shownDoc.text)"></div>
            <pre v-else class="ipg-code"><span v-for="(l, i) in lines(shownDoc.text)" :key="i">{{ l || ' ' }}</span></pre>
          </div>
          <div v-if="st.item.parts" class="pfx-sec"><h3>{{ t('pf.item.parts') }}</h3>
            <div class="pfx-items"><button v-for="p in st.item.parts" :key="p.kind + '/' + p.name" type="button" class="pfx-item" @click="openPart(p)">
              <span class="k pi-k">{{ t('pfx.one.' + p.kind) }}<span v-if="st.files" class="took">{{ many('pfp.parts.files', filesOfPart(p).length) }}</span></span><b>{{ p.title || p.name }}</b><small>{{ t('pfp.parts.open') }}</small>
            </button></div>
          </div>
        </div>

        <div class="pfx-col ipg-side">
          <div v-if="st.votes" class="pfx-sec"><h3>{{ t('pfp.feedback') }}</h3>
            <div class="rd-votes">
              <div class="rd-votes-row">
                <button type="button" class="btn sm" :aria-pressed="String(myVote === 'helps')" @click="vote('helps')"><span aria-hidden="true">♥</span> {{ t('rd.vote.helps') }} · {{ st.votes.helps }}</button>
                <button v-if="st.votes.mayProblem" type="button" class="btn sm" :aria-pressed="String(myVote === 'problems')" :aria-expanded="String(st.why !== null)" @click="problems"><span aria-hidden="true">⚑</span> {{ t('rd.vote.problems') }} · {{ st.votes.problems }}</button>
                <span v-else-if="st.votes.problems" class="rd-votes-n"><span aria-hidden="true">⚑</span> {{ t('rd.vote.problems') }} · {{ st.votes.problems }}</span>
              </div>
              <form v-if="st.why !== null" class="pst-why" @submit.prevent="st.why.trim() && vote('problems', st.why)">
                <label :for="'rd-why'">{{ t('rd.vote.why') }} <small>{{ t('rd.vote.why.sub') }}</small></label>
                <textarea id="rd-why" v-model="st.why" class="inp" rows="2" maxlength="300" v-focus></textarea>
                <div class="pst-row"><button type="button" class="btn sm" @click="st.why = null">{{ t('pst.cancel') }}</button><button type="submit" class="btn sm primary" :disabled="!st.why.trim()">{{ t('rd.vote.send') }}</button></div>
              </form>
              <small v-if="!st.votes.mayProblem" class="hintline">{{ t('rd.vote.only') }}</small>
              <PlatformError v-if="st.vmsg === 'not-taken'" :what="t('dsp.vote.only')" :text="t('dsp.vote.only.todo')" todo="-" />
              <PlatformError v-else-if="st.vmsg" :what="t('dsp.vote.fail')" :text="t('pw.err.' + st.vmsg)" />
            </div>
            <ul v-if="st.votes.problemList.length" class="rd-probs"><li v-for="x in st.votes.problemList" :key="x.person.id"><span>{{ x.text }}</span><small>{{ x.person.name }} · {{ day(x.at) }}</small></li></ul>
          </div>
          <div class="pfx-sec"><h3>{{ t('pfi.topic') }}</h3><span class="pf-tags"><span>{{ topicText(st.item.topic) }}</span></span></div>
          <!-- S2: links — the folder in the repo first (from where it was shared), then the puzzle's own -->
          <div v-if="repoAt || links.length" class="pfx-sec"><h3>{{ t('pbl.h') }}</h3>
            <ul class="pbl-list">
              <li v-if="repoAt"><a :href="repoAt" target="_blank" rel="noopener">{{ t('pbl.repo') }} ↗</a></li>
              <li v-for="(l, i) in links" :key="i"><a :href="l.url" target="_blank" rel="noopener noreferrer" :title="l.url">{{ l.name }} ↗</a></li>
            </ul>
          </div>
          <div v-if="target" class="pfx-sec"><h3>{{ t('pfp.target') }}</h3><p class="mono ipg-path">{{ target }}</p></div>
          <div v-if="st.fills.length" class="pfx-sec"><h3>{{ t('pfi.bl.h') }}</h3>
            <div class="bl-chips"><span v-for="f in st.fills" :key="f.id" class="bl-chip" :class="{ need: f.need }">{{ f.name }} · {{ t(f.need ? 'pfi.bl.need' : 'pfi.bl.have') }}</span></div></div>
          <div v-if="st.item.mayRetire" class="pfx-sec"><h3>{{ t('pfp.manage') }}</h3>
            <div class="ipg-row">
              <button v-if="st.item.state" type="button" class="btn sm" :disabled="st.retireBusy" @click="setState('active')">{{ t('pfa.item.active') }}</button>
              <button v-if="st.item.state !== 'deprecated'" type="button" class="btn sm" :disabled="st.retireBusy" @click="st.retire = st.retire === 'deprecated' ? '' : 'deprecated'">{{ t('pfa.item.deprecate') }}</button>
              <button v-if="st.item.state !== 'withdrawn'" type="button" class="btn sm" :disabled="st.retireBusy" @click="st.retire = st.retire === 'withdrawn' ? '' : 'withdrawn'">{{ t('pfa.item.withdraw') }}</button>
            </div>
            <form v-if="st.retire === 'deprecated'" class="cn-form" @submit.prevent="setState('deprecated')">
              <label class="cn-field">{{ t('pfa.item.successor') }}<input v-model="st.successor" class="inp" type="text" spellcheck="false" :placeholder="t('pfa.item.successor.ph')"></label>
              <button type="submit" class="btn primary" :disabled="st.retireBusy">{{ t('pfa.item.deprecate') }}</button>
            </form>
            <div v-if="st.retire === 'withdrawn'" class="cn-row"><small class="hintline">{{ t('pfa.item.withdraw.ask') }}</small><button type="button" class="btn primary" :disabled="st.retireBusy" @click="setState('withdrawn')">{{ t('pfa.item.withdraw.yes') }}</button></div>
            <p v-if="st.retireErr" class="err" role="alert">{{ t('pfa.item.err.' + st.retireErr) }}</p>
          </div>
        </div>
      </div>

      <div v-else-if="st.tab === 'files'" class="ipg-body">
        <p v-if="!st.files" class="p">{{ t('pf.loading') }}</p>
        <PlatformError v-else-if="st.filesErr" :what="t(st.filesErr === 'withdrawn' ? 'pfp.files.err.withdrawn' : 'pfp.files.err')" :todo="st.filesErr === 'withdrawn' ? '-' : ''" />
        <p v-else-if="!st.files.length" class="p">{{ t('pfp.files.empty') }}</p>
        <div v-else class="ipg-files">
          <nav class="ipg-tree" :aria-label="t('pfp.stat.files')">
            <template v-for="g in tree" :key="g.key">
              <div v-if="g.label" :class="g.part ? 'ipg-part' : 'ipg-dir'">{{ g.label }}</div>
              <button v-for="f in g.rows" :key="f.path" type="button" class="ipg-f" :class="{ on: st.open === f.path }" :aria-current="st.open === f.path ? 'true' : null" @click="openFile(f.path)"><span>{{ f.name }}</span><small>{{ sizeText(f.size) }}</small></button>
            </template>
          </nav>
          <div class="ipg-view">
            <div class="ipg-tools">
              <label class="ipg-v">{{ t('pfp.version') }}
                <select class="inp" :value="st.version" @change="pick(Number($event.target.value))"><option v-for="v in (st.item.versions || []).slice().reverse()" :key="v.version" :value="v.version">v{{ v.version }}{{ v.version === st.item.latest ? ' · ' + t('pfp.version.latest') : '' }}</option></select>
              </label>
              <span v-if="canRead" class="seg ipg-seg"><button type="button" :aria-pressed="String(st.mode === 'read')" @click="st.mode = 'read'">{{ t('pfp.read') }}</button><button type="button" :aria-pressed="String(st.mode === 'text')" @click="st.mode = 'text'">{{ t('pfp.text') }}</button></span>
            </div>
            <div class="ipg-doc">
              <div class="ipg-doc-h"><span class="mono">{{ st.open }}</span><small v-if="st.doc">{{ sizeText(st.doc.size) }}</small></div>
              <div v-if="mediaAt(st.open)" class="ipg-pic">
                <img v-if="mediaAt(st.open).type === 'image'" :src="src(mediaAt(st.open))" :alt="mediaAt(st.open).caption || st.open">
                <video v-else :src="src(mediaAt(st.open))" controls playsinline preload="metadata" :aria-label="mediaAt(st.open).caption || st.open"></video>
              </div>
              <div v-else-if="st.docErr" class="ipg-note"><PlatformError :what="t(st.docErr === 'withdrawn' ? 'pfp.files.err.withdrawn' : 'pfp.files.err')" :todo="st.docErr === 'withdrawn' ? '-' : ''" /></div>
              <p v-else-if="!st.doc" class="p ipg-note">{{ t('pf.loading') }}</p>
              <p v-else-if="st.doc.binary" class="p ipg-note">{{ t('pfp.files.binary') }}</p>
              <template v-else>
                <div v-if="canRead && st.mode === 'read'" class="sk-md ipg-md" v-html="html(st.doc.text)"></div>
                <pre v-else class="ipg-code"><span v-for="(l, i) in lines(st.doc.text)" :key="i">{{ l || ' ' }}</span></pre>
                <p v-if="st.doc.truncated" class="p ipg-note">{{ t('pfp.files.truncated') }}</p>
              </template>
            </div>
          </div>
        </div>
      </div>

      <div v-else class="ipg-body ipg-vers">
        <ol class="pfi-vers">
          <li v-for="v in (st.item.versions || []).slice().reverse()" :key="v.version">
            <button type="button" :class="{ on: v.version === st.version }" :aria-pressed="String(v.version === st.version)" @click="pick(v.version)">
              <b>v{{ v.version }}</b>
              <span>{{ day(v.at) }}<template v-if="v.by"> · {{ v.by }}</template><template v-if="v.origin && v.origin.project"> · {{ projectName(v.origin.project) }}</template></span>
              <small v-if="v.media && v.media.length">{{ many('pfi.count', v.media.length) }}</small>
            </button>
          </li>
        </ol>
      </div>
    </template>
  </div>`,
};
