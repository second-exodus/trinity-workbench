import { computed, reactive, onMounted, watch } from 'vue';
import { t, back } from '../core/i18n.js';
import { api } from '../core/api.js';
import { platform, makeThumb } from '../core/platform.js';
import PlatformCover from './PlatformCover.js';
import PlatformMediaEdit, { localUrl } from './PlatformMediaEdit.js';
import PlatformError from './PlatformError.js';
import StateLine from './StateLine.js';
import { useUnsaved, leaveOk } from '../core/leave.js';
import PuzzleIcon from './PuzzleIcon.js';

/**
 * Teilen (K2, design entwicklung/design/teilen-v3.html): everything this project can share, by area (Brain, Memory,
 * Workbench) and kind, in the cards others will see. Einzeln: tick, submit, each goes on its own. Als Suite: name,
 * description, topic, and the suite card next to them shows live how it will look. Each card says how far it is:
 * not shared yet, shared vN, changed since vN, or not committed yet (only what is committed can be shared).
 * A page needs its widgets: in a suite they come along, shared alone the screen offers the suite.
 * Each card shows its first picture or video and opens "Bilder und Videos" (A1, PlatformMediaEdit): what explains the
 * item travels with its version. The engine is engine/lib/platform-share.js.
 * A suite says which points of the Baseline it fills (contract 1.16, design baseline-suite.html): what Trinity recognises
 * in the chosen parts is ticked, a click takes it out; the other points are marked by hand.
 * Setup-Vorlage (design setup-vorlage.html, engine/lib/setup-template.js): a suite with everything of the project's own
 * ticked (but modules, asset files, PROJECT.md), the setup answers as one more part, „Alle / Keine“ per area, what
 * always stays here; to trinity-internal or as a file (works without a platform: the file is saved by the browser).
 */
const ANSWERS = ['areas', 'map', 'basis', 'kern', 'rules', 'assets', 'language'];
export default {
  components: { PuzzleIcon, PlatformCover, PlatformMediaEdit, PlatformError, StateLine },
  props: { project: { type: Object, required: true } },
  setup(props) {
    const st = reactive({ iconBusy: '', iconMsg: {},
      loading: true, error: '', source: '', groups: [], topics: [], picked: [], title: '', description: '', topic: '',
      sending: false, results: null, failed: '', media: '', standards: [], off: [], marks: [],
      setup: null, answers: [...ANSWERS], target: 'internal', saved: null,
    });
    const mode = computed(() => (['suite', 'template'].includes(platform.share) ? platform.share : 'single'));
    const many = computed(() => mode.value !== 'single');
    const all = computed(() => st.groups.flatMap(g => g.kinds.flatMap(k => k.items)));
    const byId = id => all.value.find(i => i.id === id);
    async function load() {
      st.loading = true;
      try {
        const r = await api.platformShareable();
        Object.assign(st, { source: r.source || '', groups: r.groups || [], standards: r.baseline || [], setup: r.setup || null, error: r.error || '', topic: st.topic || (r.topics || [])[0] || '' });
        try { st.topics = ((await api.platformTopics()).topics || []).flatMap(function flat(n) { return [n.id, ...(n.children || []).flatMap(flat)]; }); } catch { st.topics = []; }
        for (const x of r.topics || []) if (!st.topics.includes(x)) st.topics.push(x);
      } catch { st.error = 'server'; }
      st.loading = false;
    }
    // a template starts with everything of the project's own ticked (engine: setup-template.js picked)
    // without a platform (the preview) a template can only become a file
    const tick = () => { if (mode.value === 'template') { if (st.source === 'mock') st.target = 'file'; st.picked = all.value.filter(i => i.template).map(i => i.id); st.results = null; st.saved = null; } };
    onMounted(async () => {
      const pick = platform.sharePick;
      platform.sharePick = '';
      await load();
      tick();
      const item = byId(pick);
      if (mode.value === 'suite' && item) toggle(item);
    });
    watch(mode, tick);
    const areaIds = g => g.kinds.flatMap(k => k.items).filter(i => !i.uncommitted).map(i => i.id);
    const areaOn = g => areaIds(g).filter(id => st.picked.includes(id)).length;
    function areaAll(g, on) {
      const ids = areaIds(g);
      st.picked = on ? [...new Set([...st.picked, ...ids])] : st.picked.filter(id => !ids.includes(id));
      st.results = null;
    }
    // the setup answers: one row each, what it holds in this project
    const answerRows = computed(() => {
      const s = st.setup || {};
      const has = { areas: s.areas && s.areas.length, map: s.map, basis: s.basis, kern: s.kernOff !== null && s.kernOff !== undefined, rules: s.rules, assets: s.assets, language: s.language };
      const info = {
        areas: s.areas && s.areas.length ? s.areas.join(', ') : t('pfs.tpl.a.none'),
        map: s.map ? t('pfs.tpl.a.map.n', { n: s.map }) : t('pfs.tpl.a.none'),
        basis: s.basis ? t('pfs.tpl.a.basis.n', { n: s.basis }) : t('pfs.tpl.a.none'),
        kern: t('pfs.tpl.a.kern.n', { n: s.kernOff || 0 }),
        rules: s.rules ? t('pfs.tpl.a.rules.n', { n: s.rules }) : t('pfs.tpl.a.rules.std'),
        assets: s.assets ? t('pfs.tpl.a.assets.n', { n: s.assets }) : t('pfs.tpl.a.assets.std'),
        language: s.language || t('pfs.tpl.a.none'),
      };
      return ANSWERS.map(k => ({ key: k, info: info[k], empty: !has[k] }));
    });
    const flipAnswer = k => { st.answers = st.answers.includes(k) ? st.answers.filter(x => x !== k) : [...st.answers, k]; };

    // in a suite, a page takes the widgets it uses along (only those this project has)
    const needed = computed(() => (!many.value ? [] : st.picked.flatMap(id => (byId(id) && byId(id).uses) || [])
      .map(u => `${u.kind}/${u.name}`).filter(id => byId(id) && !st.picked.includes(id))));
    const chosen = computed(() => [...st.picked, ...needed.value]);
    const pagesWithWidgets = computed(() => (mode.value === 'single' ? st.picked.map(byId).filter(i => i && i.uses && i.uses.length) : []));
    function toggle(i) {
      if (i.uncommitted || st.sending) return;
      st.picked = st.picked.includes(i.id) ? st.picked.filter(x => x !== i.id) : [...st.picked, i.id];
      // PROTOTYPE: a taken puzzle goes back into its topic
      if (i.taken && i.taken.topic && !st.topic.trim() && st.picked.includes(i.id)) st.topic = i.taken.topic;
      st.results = null;
    }
    const on = id => chosen.value.includes(id);
    const stateText = i => (i.uncommitted ? t('pfs.state.uncommitted') : i.state === 'taken' ? t('pfs.state.taken', { project: i.taken.projectName, v: i.taken.version }) : i.state === 'shared' ? t('pfs.state.shared', { v: i.version })
      : i.state === 'changed' ? t('pfs.state.changed', { v: i.sharedVersion || i.version }) : t('pfs.state.new'));
    // the suite as others will see it: its name, its text, how many of each kind
    const suiteCounts = computed(() => {
      const n = {};
      for (const id of chosen.value) { const k = id.split('/')[0]; n[k] = (n[k] || 0) + 1; }
      return Object.entries(n).map(([k, c]) => `${c} ${t(c === 1 ? 'pfx.one.' + k : 'pfs.kind.' + k)}`);
    });
    // Baseline: recognised in the chosen parts (minus what was clicked away), plus what was marked by hand
    const autoFills = computed(() => [...new Set(chosen.value.flatMap(id => (byId(id) && byId(id).fills) || []))]);
    const autoOn = computed(() => autoFills.value.filter(id => !st.off.includes(id)));
    const markable = computed(() => st.standards.filter(x => !autoFills.value.includes(x.id)));
    const fills = computed(() => [...new Set([...autoOn.value, ...st.marks.filter(id => !autoFills.value.includes(id))])]);
    const stdName = id => (st.standards.find(x => x.id === id) || { name: id }).name;
    const flip = (list, id) => { st[list] = st[list].includes(id) ? st[list].filter(x => x !== id) : [...st[list], id]; };
    const preview = computed(() => st.source === 'mock');
    const toFile = computed(() => mode.value === 'template' && st.target === 'file');
    // a file needs no platform and no topic
    // the automatic check, on what is chosen right now: a key stops the button, risky commands are a note
    const scan = reactive({ files: 0, findings: [], at: 0 });
    watch(chosen, async list => {
      const n = ++scan.at;
      if (!list.length) { scan.files = 0; scan.findings = []; return; }
      const r = await api.platformShareCheck(list.map(id => { const [kind, name] = id.split('/'); return { kind, name }; })).catch(() => null);
      if (n === scan.at && r && r.ok) { scan.files = r.files; scan.findings = r.findings; }
    }, { immediate: true });
    const secrets = computed(() => scan.findings.some(f => f.level === 'secret'));
    // PROTOTYPE: a taken puzzle that is behind the internal would overwrite the newer version: first fetch it
    const behind = computed(() => chosen.value.map(byId).filter(i => i && i.taken && i.taken.latest > i.taken.version));
    const ready = computed(() => !behind.value.length && !secrets.value && !st.sending && chosen.value.length > 0 && (toFile.value
      ? !!st.title.trim()
      : !preview.value && st.topic.trim() && (mode.value === 'single' || st.title.trim())));

    // Setup-Vorlage as a file: the engine builds it in .cache/vorlagen, the browser saves it
    async function saveFile() {
      const items = chosen.value.map(id => { const [kind, name] = id.split('/'); return { kind, name }; });
      const r = await api.vorlageExport({ title: st.title, description: st.description, topic: st.topic, items, answers: st.answers });
      if (!r.ok) { st.failed = r.error || 'server'; return; }
      st.saved = r;
      const a = document.createElement('a');
      a.href = '/api/setup/template/download?name=' + encodeURIComponent(r.name);
      a.download = r.name;
      document.body.appendChild(a); a.click(); a.remove();
    }

    async function send() {
      if (!ready.value) return;
      st.sending = true; st.results = null; st.failed = ''; st.saved = null;
      if (toFile.value) { try { await saveFile(); } catch { st.failed = 'server'; } st.sending = false; return; }
      const items = chosen.value.map(id => { const [kind, name] = id.split('/'); return { kind, name }; });
      try {
        // 1.19: a small preview of each picture and video goes along, so cards need not load the whole file
        const thumbs = {};
        for (const id of chosen.value) {
          const i = byId(id);
          for (const m of (i && i.media) || []) {
            const th = await makeThumb(localUrl(i.kind, i.name, m), m.type);
            if (th) (thumbs[id] = thumbs[id] || {})[m.name] = th;
          }
        }
        const r = await api.platformShare({ mode: mode.value, items, topic: st.topic, title: st.title, description: st.description, thumbs, ...(many.value ? { baseline: fills.value } : {}), ...(mode.value === 'template' ? { answers: st.answers } : {}) });
        st.failed = r.error || '';
        st.results = r.results || [];
        if (st.results.length && st.results.every(x => x.ok)) { st.picked = []; st.off = []; st.marks = []; }
        await load();
        if (mode.value === 'template' && !st.picked.length) tick();
      } catch { st.failed = 'server'; }
      st.sending = false;
    }
    const resultText = r => (r.ok ? t(r.state === 'open' ? 'pfs.res.open' : 'pfs.res.done', { v: r.version }) : t('pfs.err.' + r.error));
    const titleOf = id => (byId(id) ? byId(id).title : id);
    // a started share says so (design standard D): Zurück and Abbrechen ask before it is thrown away
    const sent = computed(() => !!(st.results && st.results.length && st.results.every(x => x.ok)) || !!st.saved);
    useUnsaved(() => !st.sending && !sent.value && !!(st.title.trim() || st.description.trim() || (mode.value !== 'template' && st.picked.length)));
    async function leave() { if (await leaveOk()) platform.share = ''; }
    // A1: the card whose pictures and videos are open, and the address of its first one here
    const mediaOf = computed(() => (st.media ? byId(st.media) : null));
    const firstUrl = i => (i.media && i.media[0] ? localUrl(i.kind, i.name, i.media[0]) : '');
    const mediaText = i => { const n = (i.media || []).length; return n ? t(n === 1 ? 'pfm.count.one' : 'pfm.count', { n }) : t('pfm.add'); };

    const savedText = computed(() => (st.saved ? t('pfs.tpl.saved', { name: st.saved.name, mb: (st.saved.bytes / 1048576).toFixed(1), n: st.saved.parts }) : ''));
    async function pushIcon(i) {
      st.iconBusy = i.id;
      try {
        const r = await api.puzzleIconPush({ kind: i.kind, name: i.name });
        if (r.ok) { i.iconChanged = false; st.iconMsg[i.id] = t('pic.pushed'); } else st.iconMsg[i.id] = t('pic.push.fail', { error: r.error || '' });
      } catch (e) { st.iconMsg[i.id] = e.message; } finally { st.iconBusy = ''; }
    }
    return { scan, secrets, pushIcon, t, back, platform, st, mode, many, toFile, areaOn, areaAll, areaIds, answerRows, flipAnswer, savedText, ANSWERS, autoFills, autoOn, markable, stdName, flip, on, toggle, stateText, needed, chosen, pagesWithWidgets, suiteCounts, preview, ready, send, resultText, titleOf, leave, mediaOf, firstUrl, mediaText, load };
  },
  template: `
  <div class="pfs">
    <div class="pfs-head">
      <button type="button" class="link back-link" @click="leave"><span aria-hidden="true">{{ back() === '←' ? '‹' : '›' }}</span> {{ project.name }}</button>
      <h2 class="h">{{ t('pfs.title.' + mode) }}</h2>
      <p class="p">{{ t(mode === 'template' ? 'pfs.tpl.lead' : 'pfs.lead') }}</p>
      <div class="seg pfs-mode" role="radiogroup" :aria-label="t('pfs.mode')">
        <button type="button" role="radio" :aria-checked="String(mode === 'single')" @click="platform.share = 'single'">{{ t('pfs.mode.single') }}</button>
        <button type="button" role="radio" :aria-checked="String(mode === 'suite')" @click="platform.share = 'suite'">{{ t('pfs.mode.suite') }}</button>
        <button type="button" role="radio" :aria-checked="String(mode === 'template')" @click="platform.share = 'template'">{{ t('pfs.mode.template') }}</button>
      </div>
    </div>

    <!-- a picture or video laid on „Teile den ersten Inhalt“ (PlatformFirstPost): it goes with the puzzle one picks -->
    <p v-if="platform.shareFiles.length" class="mig pfs-laid" role="status"><span>{{ t('pfs.drop', { name: platform.shareFiles.map(f => f.name).join(', ') }) }}</span> <button type="button" class="link" @click="platform.shareFiles = []">{{ t('pfs.drop.off') }}</button></p>
    <p v-if="preview && !toFile" class="mig pfp-note">{{ t(mode === 'template' ? 'pfs.tpl.preview' : 'pfs.preview') }}</p>
    <PlatformError v-else-if="st.error" :what="t('dsp.load.share')" :text="t('pfs.err.' + st.error)" />

    <div class="pfs-form">
      <div class="pfs-fields">
        <div v-if="mode === 'template'" class="field"><span class="bl-lab">{{ t('pfs.tpl.to') }}</span>
          <div class="seg" role="radiogroup" :aria-label="t('pfs.tpl.to')">
            <button type="button" role="radio" :aria-checked="String(st.target === 'internal')" @click="st.target = 'internal'">trinity-internal</button>
            <button type="button" role="radio" :aria-checked="String(st.target === 'file')" @click="st.target = 'file'">{{ t('pfs.tpl.to.file') }}</button>
          </div>
          <small>{{ t(st.target === 'file' ? 'pfs.tpl.to.file.d' : 'pfs.tpl.to.internal.d') }}</small></div>
        <template v-if="many">
          <div class="field"><label for="pfs-title">{{ t(mode === 'template' ? 'pfs.tpl.f.title' : 'pfs.f.title') }}</label><input id="pfs-title" v-model="st.title" class="inp" :placeholder="t(mode === 'template' ? 'pfs.tpl.f.title.ph' : 'pfs.f.title.ph')"></div>
          <div class="field"><label for="pfs-desc">{{ t('pfs.f.desc') }}</label><input id="pfs-desc" v-model="st.description" class="inp" :placeholder="t(mode === 'template' ? 'pfs.tpl.f.desc.ph' : 'pfs.f.desc.ph')"></div>
        </template>
        <div v-if="!toFile" class="field"><label for="pfs-topic">{{ t('pfs.f.topic') }}</label>
          <input id="pfs-topic" v-model="st.topic" class="inp" list="pfs-topics" :placeholder="t('pfs.f.topic.ph')">
          <datalist id="pfs-topics"><option v-for="x in st.topics" :key="x" :value="x"></option></datalist>
          <small>{{ t(many ? 'pfs.f.topic.suite' : 'pfs.f.topic.single') }}</small></div>
        <p v-if="many" class="pfs-paths">{{ t('pfs.paths') }}</p>
        <div v-if="many && !toFile && st.standards.length" class="field"><span class="bl-lab">{{ t('pfs.bl.h') }}</span>
          <div v-if="autoFills.length" class="bl-chips"><button v-for="id in autoFills" :key="id" type="button" class="bl-chip" :class="{ auto: autoOn.includes(id) }" :aria-pressed="String(autoOn.includes(id))" @click="flip('off', id)">{{ autoOn.includes(id) ? '✓ ' : '' }}{{ stdName(id) }}</button></div>
          <small>{{ t(autoFills.length ? 'pfs.bl.auto' : 'pfs.bl.none') }}</small>
          <details><summary>{{ t('pfs.bl.mark') }}</summary>
            <div class="bl-marks"><label v-for="x in markable" :key="x.id"><input type="checkbox" :id="'pfs-bl-' + x.id" :checked="st.marks.includes(x.id)" @change="flip('marks', x.id)"> {{ x.name }}</label></div></details></div>
      </div>
      <div v-if="many" class="pfs-live">
        <div class="pfx-res-h">{{ t('pfs.live') }}</div>
        <div class="pfx-item pfs-suite"><span class="k">{{ t(mode === 'template' ? 'pfs.tpl.kind' : 'pfx.one.suites') }}<span class="took">{{ t('pfs.state.new') }}</span></span><b>{{ st.title || t(mode === 'template' ? 'pfs.tpl.f.title.ph' : 'pfs.f.title.ph') }}</b><small>{{ st.description || '–' }}</small>
          <small class="pfs-kinds">{{ suiteCounts.join(' · ') || t('pfs.none') }}<template v-if="mode === 'template' && st.answers.length"> · {{ t('pfs.tpl.live.setup', { n: st.answers.length }) }}</template></small></div>
      </div>
    </div>

    <StateLine v-if="st.loading" loading />
    <StateLine v-else-if="!st.groups.length" :text="t('pfs.empty')" framed />
    <section v-for="g in st.groups" :key="g.area" class="pfs-area">
      <h3 class="pfs-area-h" :class="{ 'pfs-tpl-h': mode === 'template' }">{{ t('pfs.area.' + g.area) }}
        <template v-if="mode === 'template'"><small>{{ t('pfs.tpl.of', { n: areaOn(g), of: areaIds(g).length }) }}</small><button type="button" class="link" @click="areaAll(g, true)">{{ t('pfs.tpl.all') }}</button><button type="button" class="link" @click="areaAll(g, false)">{{ t('pfs.tpl.none') }}</button></template></h3>
      <div v-for="k in g.kinds" :key="k.kind" class="pfx-sec">
        <div class="pfx-res-h">{{ t('pfs.kind.' + k.kind) }} <small>{{ k.items.length }}</small></div>
        <div class="pfx-items">
          <div v-for="i in k.items" :key="i.id" class="pfs-slot">
          <button type="button" class="pfx-item pfs-card pic" :class="{ on: on(i.id), off: i.uncommitted }" :aria-pressed="String(on(i.id))" :disabled="i.uncommitted" @click="toggle(i)">
            <PlatformCover :item="i" :local="firstUrl(i)" />
            <span class="k pi-k"><PuzzleIcon only :kind="i.kind" :id="i.name" />{{ t('pfx.one.' + i.kind) }}<span :class="i.state === 'new' || i.uncommitted ? '' : 'took'">{{ stateText(i) }}</span></span>
            <b>{{ i.title }}</b><small v-if="i.description">{{ i.description }}</small>
            <small class="pfs-path mono">{{ i.defaultPath }}</small>
            <small v-if="needed.includes(i.id)" class="pfs-along">{{ t('pfs.along') }}</small>
            <small v-if="i.scope === 'me'" class="pfs-along">{{ t('pfs.me') }}</small>
          </button>
          <!-- PROTOTYPE: what sharing a taken puzzle does -->
          <div v-if="i.taken" class="pfs-taken" :class="{ warn: i.taken.latest > i.taken.version }" role="note">
            <template v-if="i.taken.latest > i.taken.version"><b>{{ t('pfs.taken.newer', { v: i.taken.latest }) }}</b><span>{{ t('pfs.taken.newer.do', { v: i.taken.latest }) }}</span><button type="button" class="btn sm">{{ t('pfs.taken.get', { v: i.taken.latest }) }}</button></template>
            <template v-else><b>{{ t('pfs.taken.next', { v: i.taken.latest + 1, name: i.title }) }}</b><span>{{ t('pfs.taken.who', { topic: i.taken.topic }) }}</span></template>
          </div>
          <button type="button" class="pfs-media" @click="st.media = i.id"><span aria-hidden="true">▣</span> {{ mediaText(i) }}</button><button v-if="i.iconChanged && i.state !== 'new'" type="button" class="btn sm pi-upd" :disabled="st.iconBusy === i.id" @click="pushIcon(i)">{{ t('pic.push') }}</button><small v-if="st.iconMsg[i.id]" class="hintline">{{ st.iconMsg[i.id] }}</small>
          </div>
        </div>
      </div>
    </section>

    <!-- Setup-Vorlage: the setup answers as one more part, and what never goes along -->
    <section v-if="mode === 'template'" class="pfs-area">
      <h3 class="pfs-area-h pfs-tpl-h">{{ t('pfs.tpl.setup') }}<small>{{ t('pfs.tpl.of', { n: st.answers.length, of: ANSWERS.length }) }}</small>
        <button type="button" class="link" @click="st.answers = [...ANSWERS]">{{ t('pfs.tpl.all') }}</button><button type="button" class="link" @click="st.answers = []">{{ t('pfs.tpl.none') }}</button></h3>
      <div class="pfs-tpl-rows">
        <label v-for="r in answerRows" :key="r.key" class="pfs-tpl-row" :class="{ empty: r.empty }">
          <input type="checkbox" :id="'pfs-tpl-' + r.key" :checked="st.answers.includes(r.key)" @change="flipAnswer(r.key)">
          <b>{{ t('pfs.tpl.a.' + r.key) }}</b><span>{{ r.info }}</span><code class="mono">{{ t('pfs.tpl.a.' + r.key + '.file') }}</code>
        </label>
      </div>
      <h3 class="pfs-area-h">{{ t('pfs.tpl.stays', { project: project.name }) }}</h3>
      <ul class="pfs-tpl-stays">
        <li v-for="k in ['tasks', 'results', 'team', 'keys']" :key="k"><b>{{ t('pfs.tpl.stays.' + k) }}</b><span>{{ t('pfs.tpl.stays.' + k + '.d') }}</span></li>
      </ul>
    </section>

    <div v-if="pagesWithWidgets.length" class="mig pfp-note pfs-hint">
      <span>{{ t('pfs.page.uses', { page: pagesWithWidgets[0].title, n: pagesWithWidgets[0].uses.length }) }}</span>
      <button type="button" class="link accent" @click="platform.share = 'suite'">{{ t('pfs.page.suite') }}</button>
    </div>

    <div v-if="st.results || st.failed || st.saved" class="pfs-results" role="status">
      <PlatformError v-if="st.failed" :what="t(toFile ? 'dsp.fail.save' : 'dsp.fail.submit')" :text="t('pfs.err.' + st.failed)" todo="-" />
      <div v-if="st.saved" class="pfs-result"><b>{{ st.title }}</b><span>{{ savedText }}</span></div>
      <div v-for="r in st.results || []" :key="r.id" class="pfs-result" :class="{ bad: !r.ok }"><b>{{ titleOf(r.id) }}</b><span>{{ resultText(r) }}</span></div>
    </div>

    <PlatformMediaEdit v-if="mediaOf" :item="mediaOf" :pending="platform.shareFiles" @took="platform.shareFiles = []" @close="st.media = ''" @changed="load" />

    <div v-if="scan.files" class="locks cn-box">
      <h4>{{ t('pfs.scan.h') }}<span>{{ t('pfs.scan.who') }}</span></h4>
      <div v-for="f in scan.findings" :key="f.file + f.line + f.rule" class="srow">
        <b>{{ f.level === 'secret' ? '✗' : '!' }} {{ t('pfs.scan.r.' + f.rule) }}</b>
        <small>{{ f.file }}, {{ t('pfs.scan.line', { n: f.line }) }} · {{ f.preview }}</small>
      </div>
      <div v-if="!scan.findings.length" class="srow"><b>✓ {{ t('pfs.scan.clean') }}</b><small>{{ t('pfs.scan.files', { n: scan.files }) }}</small></div>
    </div>

    <div class="pfs-foot">
      <span>{{ secrets ? t('pfs.scan.blocked') : t('pfs.picked', { n: chosen.length }) }}</span>
      <button type="button" class="btn" @click="leave">{{ t('pfs.cancel') }}</button>
      <button type="button" class="btn primary" :disabled="!ready" @click="send">{{ st.sending ? t(toFile ? 'pfs.tpl.saving' : 'pfs.sending') : t(toFile ? 'pfs.tpl.save' : 'pfs.submit') }}</button>
    </div>
  </div>`,
};
