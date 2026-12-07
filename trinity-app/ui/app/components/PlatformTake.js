import { computed, reactive, watch } from 'vue';
import { t, back } from '../core/i18n.js';
import { api } from '../core/api.js';
import { platform, backFrom } from '../core/platform.js';
import PlatformError from './PlatformError.js';
import StateLine from './StateLine.js';
import { loadNavPages } from '../core/navpages.js';
import { loadUpdates } from './PlatformUpdateHint.js';

/**
 * Übernehmen (K4, design entwicklung/design/teilen-v3.html, "Suite übernehmen"): every part of the item with its
 * default path and where it goes here; when something lies there already: replace, merge or skip; taken before: an
 * update that keeps the changes made here. Below the commit that comes of it; only "Übernehmen" changes anything.
 * Selbst or Mit KI: with KI, Trinity reads this project's Brain and writes under every card what she suggests and why
 * (engine/lib/platform-take-ai.js); the suggestion only fills the cards, each stays changeable.
 * The engine is engine/lib/platform-take.js.
 * G (design trinity-internal-rest-v1.html): an update shows its files — neu (kommt dazu), geändert, entfällt (Entfernen
 * or Behalten, Entfernen first). Where both sides changed the same lines: Meins, Neu or Mischen (KI): the AI merges both
 * versions (engine/lib/platform-take-files.js, the connection „Mit KI“ uses), a preview shows green what comes from the
 * new version and blue the own change kept; „So übernehmen“ or „Selbst bearbeiten“. Own files that never belonged to
 * the package stay. Nothing chosen on a clash: the file gets the markers, as before.
 */
const ACTIONS = { free: ['add', 'skip'], exists: ['merge', 'replace', 'skip'], taken: ['update', 'replace', 'skip'] };

export default {
  components: { PlatformError, StateLine },
  setup() {
    // nav: where a page goes in the sidebar ("Wo"): brain | memory | overview; null = an update keeps its place
    const st = reactive({ nav: null, loading: true, error: '', plan: null, parts: {}, sending: false, result: null, project: '', mode: 'self', ai: { busy: false, error: '', conn: null, why: {} } });
    // G: the files of an update and what the person chose for each ({ [key]: { [rel]: mine | theirs | ai | remove | keep } });
    // mx: the open Mischen (KI) preview of one file
    const fx = reactive({ files: {}, pick: {}, merged: {}, error: '', mx: null });
    // the name of this project, for the title ("… in Kasse übernehmen")
    api.platformProject('local').then(r => { st.project = (r.project && r.project.name) || ''; }).catch(() => {});
    watch(() => platform.take, async id => {
      Object.assign(st, { loading: true, error: '', plan: null, parts: {}, result: null, mode: 'self', ai: { busy: false, error: '', conn: null, why: {} } });
      Object.assign(fx, { files: {}, pick: {}, merged: {}, error: '', mx: null });
      if (!id) return;
      try {
        const r = await api.platformTakePlan(id);
        if (r.error) st.error = r.error;
        else {
          st.plan = r;
          st.nav = platform.navTo || (r.taken ? null : 'overview');
          st.parts = Object.fromEntries(r.parts.map(p => [p.key, { target: p.target, action: p.action }]));
          if (r.taken) loadFiles(id);
        }
      } catch { st.error = 'server'; }
      st.loading = false;
    }, { immediate: true });

    async function loadFiles(id) {
      try {
        const r = await api.platformTakeFiles(id);
        if (platform.take !== id) return;
        if (r.error) { fx.error = r.error; return; }
        fx.files = r.parts || {};
        // entfällt: Entfernen first
        fx.pick = Object.fromEntries(Object.entries(fx.files).map(([k, list]) => [k, Object.fromEntries(list.filter(f => f.state === 'gone').map(f => [f.rel, 'remove']))]));
      } catch { fx.error = 'server'; }
    }
    const filesOf = key => (st.parts[key] && st.parts[key].action === 'update' ? fx.files[key] || [] : []);
    const choose = (key, rel, c) => { fx.pick[key] = { ...(fx.pick[key] || {}), [rel]: c }; };
    const chosen = (key, rel) => (fx.pick[key] || {})[rel] || '';
    // Mischen (KI): ask, then show the preview; „So übernehmen“ keeps the text for this file
    async function mix(key, rel) {
      fx.mx = { key, rel, busy: true, error: '', lines: [], text: '', editing: false, conn: null };
      try {
        const r = await api.platformTakeMerge(platform.take, key, rel);
        if (!fx.mx || fx.mx.rel !== rel || fx.mx.key !== key) return;
        if (!r.ok) fx.mx.error = r.error || 'ai';
        else Object.assign(fx.mx, { lines: r.lines, text: r.text, conn: r.connection });
      } catch { if (fx.mx) fx.mx.error = 'server'; }
      if (fx.mx) fx.mx.busy = false;
    }
    function useMix() {
      const m = fx.mx;
      fx.merged[m.key + '\n' + m.rel] = m.text;
      choose(m.key, m.rel, 'ai');
      fx.mx = null;
    }
    const isMixing = (key, rel) => !!(fx.mx && fx.mx.key === key && fx.mx.rel === rel);
    // what goes to take(): per file the choice; a merged file goes with its text
    function filesChoice() {
      const out = {};
      for (const [key, picks] of Object.entries(fx.pick)) {
        if (!st.parts[key] || st.parts[key].action !== 'update') continue;
        out[key] = {};
        for (const [rel, c] of Object.entries(picks)) {
          if (c === 'ai') { const text = fx.merged[key + '\n' + rel]; if (typeof text === 'string') out[key][rel] = { text }; }
          else if (c) out[key][rel] = c;
        }
      }
      return out;
    }
    const update = computed(() => !!(st.plan && st.plan.taken));
    const active = computed(() => (st.plan ? st.plan.parts.filter(p => st.parts[p.key].action !== 'skip') : []));
    const message = computed(() => {
      if (!st.plan) return '';
      const p = st.plan, suite = p.item.kind === 'suites';
      return `trinity: ${p.item.name} v${p.latest} aus trinity-internal ${update.value ? 'aktualisiert' : 'übernommen'}${suite ? ` (${active.value.length} Teile)` : ''}`;
    });
    const stateText = p => (p.state === 'taken' ? t('pft.state.taken', { from: st.plan.taken, to: st.plan.latest }) : t('pft.state.' + p.state));
    async function go() {
      if (!active.value.length || st.sending) return;
      st.sending = true; st.result = null;
      const nav = st.nav === null ? {} : { nav: st.nav === 'overview' ? '' : st.nav };
      try { st.result = await api.platformTake({ id: platform.take, parts: st.parts, files: filesChoice(), ...nav }); } catch { st.result = { ok: false, error: 'server' }; }
      if (st.result && st.result.ok) { loadNavPages(); loadUpdates(true); }
      st.sending = false;
    }
    // Mit KI: Trinity's suggestion fills the cards (action, target) and says why; Selbst: back to the plan's own
    let own = null;
    async function useAi() {
      if (st.mode === 'ai' || !st.plan || st.ai.busy) return;
      st.mode = 'ai'; st.ai.error = ''; st.ai.busy = true;
      own = JSON.parse(JSON.stringify(st.parts));
      try {
        const r = await api.platformTakeSuggest(platform.take);
        if (!r.ok) st.ai.error = r.error || 'ai';
        else {
          st.ai.conn = r.connection;
          for (const [key, sgg] of Object.entries(r.parts)) {
            if (!st.parts[key]) continue;
            st.parts[key] = { target: sgg.target, action: sgg.action };
            st.ai.why[key] = sgg.why || '';
          }
        }
      } catch { st.ai.error = 'server'; }
      st.ai.busy = false;
    }
    function useSelf() {
      if (st.mode === 'self') return;
      st.mode = 'self'; st.ai.why = {};
      if (own) st.parts = own;
    }
    // Zurück and Abbrechen lead to where Übernehmen was opened (design standard B): Suiten, Start, the item page …
    const leave = () => { platform.navTo = ''; backFrom(() => { platform.take = ''; platform.takeName = ''; }); };
    const backName = computed(() => (platform.from ? platform.from.label : st.plan ? st.plan.item.name : platform.takeName || t('pf.tab.discover')));
    const takeTitle = computed(() => (st.plan ? t(update.value ? 'pft.title.update' : 'pft.title', { name: st.plan.item.name, project: st.project, v: st.plan.latest }) : platform.takeName ? (st.project ? t('pft.title', { name: platform.takeName, project: st.project }) : platform.takeName) : ''));
    const aiTodo = code => (['ai', 'timeout'].includes(code) ? '-' : t('dsp.take.ai.todo'));
    return { t, back, platform, st, update, active, message, stateText, go, leave, backName, takeTitle, aiTodo, useAi, useSelf, ACTIONS, fx, filesOf, choose, chosen, mix, useMix, isMixing };
  },
  template: `
  <div class="pfs pft">
    <div class="pfs-head">
      <button type="button" class="link back-link" @click="leave"><span aria-hidden="true">{{ back() === '←' ? '‹' : '›' }}</span> {{ backName }}</button>
      <h2 v-if="takeTitle" class="h">{{ takeTitle }}</h2>
      <p v-if="st.plan" class="p">{{ t(update ? 'pft.lead.update' : 'pft.lead') }}</p>
      <StateLine v-if="st.loading" loading />
      <div v-if="st.plan" class="seg pfs-mode" role="radiogroup" :aria-label="t('pft.mode')">
        <button type="button" role="radio" :aria-checked="String(st.mode === 'self')" @click="useSelf">{{ t('pft.mode.self') }}</button>
        <button type="button" role="radio" :aria-checked="String(st.mode === 'ai')" @click="useAi">{{ t('pft.mode.ai') }}</button>
      </div>
      <p v-if="st.mode === 'ai' && st.ai.busy" class="pft-ai">{{ t('pft.ai.busy') }}</p>
      <PlatformError v-else-if="st.mode === 'ai' && st.ai.error" :what="t('dsp.take.ai')" :text="t('pft.ai.err.' + st.ai.error)" :todo="aiTodo(st.ai.error)" />
      <p v-else-if="st.mode === 'ai' && st.ai.conn" class="pft-ai">{{ t('pft.ai.done', { ai: st.ai.conn.name }) }}</p>
    </div>
    <PlatformError v-if="st.error" :what="t('dsp.take.load')" :text="t('pft.err.' + st.error)" />

    <div v-if="st.plan" class="pfx-items pft-parts">
      <div v-for="p in st.plan.parts" :key="p.key" class="pfx-item pft-part" :class="{ off: st.parts[p.key].action === 'skip' }">
        <span class="k">{{ t('pfx.one.' + p.kind) }} · v{{ st.plan.latest }}<span :class="p.state === 'free' ? 'took' : ''">{{ stateText(p) }}</span></span>
        <b>{{ p.title }}</b><small v-if="p.description">{{ p.description }}</small>
        <small class="pfs-path mono">{{ t('pft.default') }} {{ p.defaultPath }}</small>
        <div class="seg pft-act" role="radiogroup" :aria-label="t('pft.action')">
          <button v-for="a in ACTIONS[p.state]" :key="a" type="button" role="radio" :aria-checked="String(st.parts[p.key].action === a)" @click="st.parts[p.key].action = a">{{ t('pft.a.' + a) }}</button>
        </div>
        <small v-if="st.mode === 'ai' && st.ai.why[p.key]" class="pft-trinity"><b>{{ t('pft.ai.says') }}</b> {{ st.ai.why[p.key] }}</small>
        <small class="pft-why">{{ t('pft.why.' + st.parts[p.key].action) }}</small>
        <div v-if="p.kind === 'pages' && st.parts[p.key].action !== 'skip'" class="field pft-nav"><span>{{ t('nav.page.where') }}</span>
          <span class="seg" role="radiogroup" :aria-label="t('nav.page.where') + ' ' + p.title">
            <button v-for="w in ['own', 'overview']" :key="w" type="button" role="radio" :aria-checked="String(st.nav === w)" @click="st.nav = w">{{ t('nav.page.where.' + w) }}</button>
          </span>
          <small v-if="st.nav === null" class="pft-why">{{ t('nav.page.where.keep') }}</small>
        </div>
        <label v-if="st.parts[p.key].action !== 'skip'" class="field pft-target"><span>{{ t('pft.target') }}</span>
          <input v-model="st.parts[p.key].target" class="inp mono" :aria-label="t('pft.target') + ' ' + p.title"></label>
        <div v-if="filesOf(p.key).length" class="pft-files">
          <div class="pft-fh"><b>{{ t('plat.update.head', { name: p.title, from: st.plan.taken, to: st.plan.latest }) }}</b><small>{{ t(filesOf(p.key).length === 1 ? 'plat.update.files.one' : 'plat.update.files', { n: filesOf(p.key).length }) }}</small></div>
          <template v-for="f in filesOf(p.key)" :key="f.rel">
            <div class="pft-f" :class="f.state">
              <span class="pft-fs">{{ t('plat.update.state.' + f.state) }}</span>
              <span class="pft-fn mono">{{ f.rel }}</span>
              <span v-if="f.state === 'conflict'" class="seg" role="radiogroup" :aria-label="f.rel">
                <button v-for="c in ['mine', 'theirs', 'ai']" :key="c" type="button" role="radio" :aria-checked="String(chosen(p.key, f.rel) === c)" @click="c === 'ai' ? mix(p.key, f.rel) : choose(p.key, f.rel, c)">{{ t('plat.update.' + c) }}</button>
              </span>
              <span v-else-if="f.state === 'gone'" class="seg" role="radiogroup" :aria-label="f.rel">
                <button v-for="c in ['remove', 'keep']" :key="c" type="button" role="radio" :aria-checked="String(chosen(p.key, f.rel) === c)" @click="choose(p.key, f.rel, c)">{{ t('plat.update.' + c) }}</button>
              </span>
              <small v-else class="pft-fd">{{ t('plat.update.d.' + f.state) }}</small>
              <small v-if="f.state === 'conflict' && !chosen(p.key, f.rel)" class="pft-fd pft-fw">{{ t('plat.update.markers') }}</small>
              <small v-if="f.state === 'gone' && f.mine" class="pft-fd pft-fw">{{ t('plat.update.d.gone.mine') }}</small>
            </div>
            <div v-if="isMixing(p.key, f.rel)" class="pft-mx" role="region" :aria-label="t('plat.update.preview', { file: f.rel })">
              <div class="pft-mxh"><b>{{ t('plat.update.preview', { file: f.rel }) }}</b><span class="ag-tag">{{ t('plat.update.preview.tag') }}</span></div>
              <p v-if="fx.mx.busy" class="pft-ai">{{ t('plat.update.busy') }}</p>
              <PlatformError v-else-if="fx.mx.error" :what="t('dsp.take.mix')" :text="t('plat.update.err.' + (['no-ai', 'timeout', 'binary', 'too-large'].includes(fx.mx.error) ? fx.mx.error : 'ai'))" todo="-" />
              <template v-else>
                <small class="pft-legend"><i class="new"></i>{{ t('plat.update.legend.new', { v: st.plan.latest }) }} · <i class="mine"></i>{{ t('plat.update.legend.mine') }}</small>
                <textarea v-if="fx.mx.editing" v-model="fx.mx.text" class="inp mono pft-mxe" rows="12" spellcheck="false" :aria-label="f.rel"></textarea>
                <pre v-else class="pft-diff"><span v-for="(l, i) in fx.mx.lines" :key="i" :class="l.from"><i aria-hidden="true">{{ l.from ? '+' : ' ' }}</i>{{ l.text || ' ' }}</span></pre>
                <div class="pft-mxf">
                  <button type="button" class="btn sm" @click="fx.mx = null">{{ t('pfs.cancel') }}</button>
                  <button v-if="!fx.mx.editing" type="button" class="btn sm" @click="fx.mx.editing = true">{{ t('plat.update.edit') }}</button>
                  <button type="button" class="btn sm primary" @click="useMix">{{ t('plat.update.use') }}</button>
                </div>
              </template>
              <small class="pft-fd">{{ t('plat.update.via') }}</small>
            </div>
          </template>
          <small class="pft-fd">{{ t('plat.update.own') }}</small>
        </div>
        <p v-else-if="update && st.parts[p.key].action === 'update' && fx.error" class="pft-fd">{{ t('plat.update.err.files') }}</p>
      </div>
    </div>

    <div v-if="st.result" class="pfs-results" role="status">
      <template v-if="st.result.ok && !st.result.conflicts">
        <p class="pft-ok">{{ st.result.commit ? t('pft.done', { commit: st.result.commit }) : t('pft.done.same') }}</p>
        <div v-for="r in st.result.parts" :key="r.key" class="pfs-result"><b>{{ r.key }}</b><span>{{ t('pft.r.' + r.action) }}<template v-if="r.kept"> · {{ t('pft.r.kept', { n: r.kept }) }}</template></span></div>
      </template>
      <template v-else-if="st.result.ok">
        <PlatformError :what="t('dsp.take.conflicts')" :text="t('pft.conflicts')" todo="-" />
        <ul class="pft-list"><li v-for="c in st.result.conflicts" :key="c" class="mono">{{ c }}</li></ul>
      </template>
      <template v-else>
        <PlatformError :what="t('dsp.take.fail')" :text="t('pft.err.' + st.result.error)" todo="-" />
        <ul v-if="st.result.paths" class="pft-list"><li v-for="c in st.result.paths" :key="c" class="mono">{{ c }}</li></ul>
      </template>
    </div>

    <div v-if="st.plan" class="pfs-foot">
      <span class="mono pft-msg">{{ message }}</span>
      <button type="button" class="btn" @click="leave">{{ t('pfs.cancel') }}</button>
      <button type="button" class="btn primary" :disabled="!active.length || st.sending || (st.result && st.result.ok)" @click="go">{{ st.sending ? t('pft.sending') : t(update ? 'pft.go.update' : 'pft.go') }}</button>
    </div>
  </div>`,
};
