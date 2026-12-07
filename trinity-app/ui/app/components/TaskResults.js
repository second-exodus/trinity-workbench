import { reactive, computed } from 'vue';
import { t } from '../core/i18n.js';
import { api } from '../core/api.js';
import { show, app } from '../core/store.js';
import { mdToHtml } from '../core/tasks.js';

/**
 * The block „Ergebnisse“ in a task (Memory › Aufgaben › one task), from engine/lib/results.js:
 * per skill used in the task's runs each result it promises — ✓ made (with its parts), – missing
 * (Pflicht: „Nachholen“ copies the job for the AI), · a place Trinity cannot check — then the files
 * TASK.md links, then every run with the project files it changed. „Öffnen“ shows a result here in
 * its format: text as a page, a page in a closed frame, a picture, data and diagrams as source.
 */
export default {
  props: { data: { type: Object, required: true }, taskId: { type: String, required: true } },
  setup(props) {
    const st = reactive({ open: '', view: null, copied: '', satz: {}, msg: {} });
    const when = iso => { const d = new Date(iso); return isNaN(d) ? '' : d.toLocaleString(undefined, { dateStyle: 'short', timeStyle: 'short' }); };
    const mins = r => { const a = Date.parse(r.von), b = Date.parse(r.bis); return isNaN(a) || isNaN(b) ? '' : t('er.run.min', { n: Math.max(1, Math.round((b - a) / 60000)) }); };
    const kiName = k => ({ claude: 'Claude', copilot: 'Copilot', cursor: 'Cursor' }[String(k).toLowerCase()] || k || '–');
    const fmtOf = p => (/\.(png|jpe?g|gif|svg|webp|avif)$/i.test(p) ? 'image' : /\.html?$/i.test(p) ? 'html' : /\.json$/i.test(p) ? 'json' : /\.(md|markdown|txt)$/i.test(p) ? 'md' : 'source');
    const rows = computed(() => props.data.skills || []);
    async function open(path, format) {
      if (st.open === path) { st.open = ''; st.view = null; return; }
      st.open = path; st.view = { loading: true };
      // the file's ending says how to show it; the result's format only when the ending says nothing (a diagram's source)
      const f = fmtOf(path) !== 'source' ? fmtOf(path) : format === 'image' ? 'image' : 'source';
      if (f === 'image') { st.view = { kind: 'image', url: api.taskResultUrl(props.taskId, path) }; return; }
      try {
        const r = await api.taskResult(props.taskId, path);
        if (!r.ok) { st.view = { kind: 'gone' }; return; }
        if (r.big) { st.view = { kind: 'big' }; return; }
        if (f === 'json') { let x = r.text; try { x = JSON.stringify(JSON.parse(r.text), null, 2); } catch { /* as written */ } st.view = { kind: 'source', text: x }; return; }
        st.view = f === 'html' ? { kind: 'html', text: r.text } : f === 'md' ? { kind: 'md', html: mdToHtml(r.text) } : { kind: 'source', text: r.text };
      } catch { st.view = { kind: 'gone' }; }
    }
    async function redo(skill, o) {
      const text = t('er.redo.text', { task: props.taskId, skill, name: o.name, place: o.place, parts: (o.parts || []).map(p => p.name).join(', ') || '–' });
      try { await navigator.clipboard.writeText(text); st.copied = skill + '|' + o.name; setTimeout(() => { st.copied = ''; }, 2500); } catch { /* the browser said no */ }
    }
    // what the run brought (lib/effect.js): Ausgang, nachgebessert, the Urteil — and the person sets the Urteil
    const chips = r => { const w = r.wirkung; if (!w) return []; return [
      w.ausgang ? { k: w.ausgang === 'offen' ? 'warn' : 'good', text: t('wk.r.a.' + w.ausgang) } : null,
      w.nach.length ? { k: 'warn', text: t('wk.r.nach', { file: w.nach[0].path.split('/').pop() }) } : { k: '', text: t('wk.r.clean') },
      w.urteil ? { k: w.urteil.wert === 'passt' ? 'good' : 'bad', text: t('wk.r.u.' + w.urteil.wert) + (w.urteil.von === 'chat' ? ' · ' + t('wk.r.u.chat') : '') } : { k: '', text: t('wk.r.u.none') },
    ].filter(Boolean); };
    const nachOf = (r, f) => (r.wirkung ? r.wirkung.nach.find(n => n.path === f || n.path.endsWith('/' + f) || f.endsWith('/' + n.path)) : null);
    async function judge(r, wert) {
      if (!r.wirkung) return;
      try {
        const res = await api.wirkungDo('urteil', { file: r.wirkung.file, wert: r.wirkung.urteil && r.wirkung.urteil.wert === wert ? '' : wert, satz: st.satz[r.file] || '' });
        if (res.ok === false) { st.msg[r.file] = t('wk.err'); return; }
        r.wirkung.urteil = res.urteil; r.wirkung.state = res.urteil ? (res.urteil.wert === 'passt-nicht' ? 'bad' : 'good') : r.wirkung.state;
        st.msg[r.file] = t('wk.j.saved');
      } catch { st.msg[r.file] = t('wk.err'); }
    }
    function toAssets() { app.homeTab = 'assets'; show('home'); }
    function toVerlauf() { app.liveTab = 'all'; show('live'); }
    return { t, st, rows, when, mins, kiName, open, redo, toAssets, toVerlauf, chips, nachOf, judge };
  },
  template: `
    <div class="locks er-block">
      <h4>{{ t('er.title') }}<span>{{ t('er.count', { made: data.made, expected: data.expected, runs: data.runs.length }) }}</span></h4>
      <p v-if="!rows.length && !data.extra.length && !data.runs.length" class="tf-empty">{{ t('er.none') }}</p>

      <template v-for="s in rows" :key="s.skill">
        <div class="er-sub">{{ s.skill }}</div>
        <template v-for="o in s.outputs" :key="s.skill + o.name">
          <div class="er-file" :class="{ 'er-miss-must': o.checkable && !o.file && o.weight === 'must' }">
            <span v-if="!o.checkable" class="er-no" :title="t('er.uncheckable')">·</span>
            <span v-else-if="o.ok" class="er-ok" :title="t('er.ok')">✓</span>
            <span v-else-if="o.file" class="er-no er-half" :title="t('er.partsMissing')">!</span>
            <span v-else class="er-no" :title="t('er.missing')">–</span>
            <span><b>{{ o.name }}</b> <span class="er-kind">{{ t('er.format.' + (o.format || 'md')) }}</span> <span v-if="o.weight !== 'should'" class="er-w" :class="{ must: o.weight === 'must' }">{{ t('er.weight.' + o.weight) }}</span></span>
            <button v-if="o.file" class="link" type="button" :aria-expanded="String(st.open === o.file)" @click="open(o.file, o.format)">{{ st.open === o.file ? t('er.close') : t('er.open') }}</button>
            <button v-else-if="o.checkable && o.weight === 'must'" class="link accent" type="button" @click="redo(s.skill, o)">{{ st.copied === s.skill + '|' + o.name ? t('er.redo.copied') : t('er.redo') }}</button>
            <span v-else class="hintline">{{ o.checkable ? t('er.notMade') : '' }}</span>
            <small>
              <template v-if="o.file"><code>{{ o.file }}</code></template>
              <template v-else-if="o.checkable">{{ t('er.expectedIn') }} <code>{{ o.place }}</code></template>
              <template v-else>{{ t('er.uncheckable') }}<template v-if="o.place"> · {{ o.place }}</template></template>
              <template v-if="o.file && o.parts.length"> · <span v-for="(p, i) in o.parts" :key="p.name">{{ i ? ' · ' : '' }}{{ p.name }} {{ p.ok ? '✓' : '–' }}</span></template>
            </small>
          </div>
          <div v-if="o.file && st.open === o.file && st.view" class="er-view">
            <p v-if="st.view.loading" class="hintline">{{ t('tasks.loading') }}</p>
            <p v-else-if="st.view.kind === 'gone'" class="hintline">{{ t('er.view.gone') }}</p>
            <p v-else-if="st.view.kind === 'big'" class="hintline">{{ t('er.view.big') }}</p>
            <img v-else-if="st.view.kind === 'image'" :src="st.view.url" :alt="o.name">
            <iframe v-else-if="st.view.kind === 'html'" :srcdoc="st.view.text" sandbox="" :title="o.name"></iframe>
            <div v-else-if="st.view.kind === 'md'" class="sk-md" v-html="st.view.html"></div>
            <pre v-else class="td-raw">{{ st.view.text }}</pre>
          </div>
        </template>
      </template>

      <template v-if="data.extra.length">
        <div class="er-sub">{{ t('er.extra') }}</div>
        <template v-for="f in data.extra" :key="f">
          <div class="er-file"><span class="er-kind">{{ f.split('.').pop() }}</span><code>{{ f }}</code><button class="link" type="button" @click="open(f)">{{ st.open === f ? t('er.close') : t('er.open') }}</button>
            <small>{{ t('er.linked') }}</small></div>
          <div v-if="st.open === f && st.view" class="er-view">
            <p v-if="st.view.loading" class="hintline">{{ t('tasks.loading') }}</p>
            <p v-else-if="st.view.kind === 'gone' || st.view.kind === 'big'" class="hintline">{{ t('er.view.' + st.view.kind) }}</p>
            <img v-else-if="st.view.kind === 'image'" :src="st.view.url" :alt="f">
            <iframe v-else-if="st.view.kind === 'html'" :srcdoc="st.view.text" sandbox="" :title="f"></iframe>
            <div v-else-if="st.view.kind === 'md'" class="sk-md" v-html="st.view.html"></div>
            <pre v-else class="td-raw">{{ st.view.text }}</pre>
          </div>
        </template>
      </template>

      <template v-if="data.runs.length">
        <div class="er-sub">{{ t('er.runs') }}</div>
        <details v-for="r in data.runs" :key="r.file" class="er-run er-det">
          <summary><i class="er-st done"></i><span><span class="er-who">{{ kiName(r.ki) }}</span> · {{ when(r.von) }}<template v-if="mins(r)"> · {{ mins(r) }}</template></span><span class="hintline">{{ r.changed.length ? '▾' : '' }}</span>
            <small>{{ r.skills.length ? t('er.run.used', { list: r.skills.join(', ') }) : t('er.run.noskill') }} · {{ t('er.run.results', { n: r.results }) }} · {{ t('er.run.changed', { n: r.changed.length }) }}</small></summary>
          <div v-if="chips(r).length" class="wk-chips"><span v-for="(c, k) in chips(r)" :key="k" class="wk-tag" :class="c.k">{{ c.text }}</span></div>
          <ul v-if="r.changed.length" class="er-chg"><li v-for="f in r.changed" :key="f"><code>{{ f }}</code><template v-if="nachOf(r, f)"> · {{ t('wk.r.nach.d', { mins: nachOf(r, f).mins, n: nachOf(r, f).add + nachOf(r, f).del }) }}</template></li></ul>
          <div v-if="r.wirkung" class="wk-judge"><b>{{ t('wk.j.q') }}</b>
            <span class="seg" role="radiogroup" :aria-label="t('wk.j.q')"><button type="button" role="radio" :aria-checked="String(!!(r.wirkung.urteil && r.wirkung.urteil.wert === 'passt'))" @click="judge(r, 'passt')">{{ t('wk.j.passt') }}</button><button type="button" role="radio" :aria-checked="String(!!(r.wirkung.urteil && r.wirkung.urteil.wert === 'passt-nicht'))" @click="judge(r, 'passt-nicht')">{{ t('wk.j.nicht') }}</button></span>
            <input v-model="st.satz[r.file]" :placeholder="(r.wirkung.urteil && r.wirkung.urteil.satz) || t('wk.j.why')" :aria-label="t('wk.j.why')">
            <span v-if="st.msg[r.file]" class="hintline" role="status">{{ st.msg[r.file] }}</span></div>
        </details>
      </template>

      <div class="er-foot"><button class="link" type="button" @click="toVerlauf">{{ t('er.toLive') }} ›</button><button class="link" type="button" @click="toAssets">{{ t('er.toAssets') }} ›</button></div>
    </div>`,
};
