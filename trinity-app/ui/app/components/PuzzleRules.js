import { reactive, computed, onMounted } from 'vue';
import { t, I18n } from '../core/i18n.js';
import { api } from '../core/api.js';
import { onLive } from '../core/live.js';
import { openSettings } from '../core/store.js';
import { s3 } from '../core/setup3.js';
import StateLine from './StateLine.js';

/**
 * Puzzle-Regeln (engine/lib/puzzle-rules.js; design entwicklung/design/puzzle-regeln.html): how skills, agents,
 * rule sets, conventions and templates look in this project.
 *
 *   <PuzzleRules />          Einstellungen › Puzzle-Regeln: every rule by group, each click saved and committed;
 *                            the puzzles that deviate, and „normalisieren“ as a task (Bestandsaufnahme, lib/stocktake.js)
 *   <PuzzleRules setup />    Setup › Puzzle-Regeln: the important rules, the small ones folded under „Mehr“;
 *                            the choices stay in s3.prPick until the setup run (step „rules“)
 * Namen with a prefix: a field under the row for the prefix itself (puzzleRules.prefix); empty = the project's name.
 * In the setup it starts with the name typed on the first slide and stays in s3.prPick.prefix until the setup run.
 * In the settings every group is a box (.locks > h4, it folds), every rule a row (.srow) with its choice on the right
 * (.seg role=radiogroup); „Gespeichert“ shows at the row (design standard D1), errors in the error role.
 * The setup keeps its own compact look.
 */

export default {
  components: { StateLine },
  props: { setup: { type: Boolean, default: false } },
  setup(props) {
    const st = reactive({ data: null, error: '', busy: '', msg: '', bad: false, at: '', more: false, open: {}, prefix: null });
    async function load() {
      st.error = '';
      try {
        const r = props.setup ? (s3.pr || await api.setupPuzzleRules()) : await api.puzzleRules();
        if (r.ok === false) { st.error = r.error || ''; return; }
        st.data = r;
      } catch (e) { st.error = e.message; }
    }
    onMounted(load);
    onLive(() => { if (!props.setup && !st.busy) load(); });

    const valueOf = r => (props.setup && !r.fixed ? s3.prPick[r.id] || r.value : r.value);
    const byTier = tier => (st.data ? st.data.rules.filter(r => r.tier === tier) : []);
    const groups = computed(() => (st.data ? st.data.groups.map(g => ({ g, rules: st.data.rules.filter(r => r.group === g) })).filter(x => x.rules.length) : []));
    const deviating = computed(() => (st.data ? st.data.rules.reduce((n, r) => n + r.deviations.length, 0) : 0));
    // the prefix as Trinity writes it (lib/puzzle-rules.js cleanPrefix): kebab-case, no umlauts, no dash at the end
    const kebab = v => String(v || '').toLowerCase().replace(/ä/g, 'ae').replace(/ö/g, 'oe').replace(/ü/g, 'ue').replace(/ß/g, 'ss').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40).replace(/-+$/, '');
    // the project's name: in the setup the one typed on the first slide, else the saved one
    const projectPrefix = () => (props.setup && kebab(s3.name)) || (st.data && st.data.prefixProject) || '';
    const prefixText = () => (props.setup ? (s3.prPick.prefix !== undefined ? s3.prPick.prefix : projectPrefix()) : (st.prefix !== null ? st.prefix : st.data.prefixOwn || projectPrefix()));
    const prefixNow = () => kebab(prefixText()) || projectPrefix();
    const opt = (r, o) => (r.id === 'names' && o === 'project' && prefixNow() ? t('pr.o.names.prefix', { prefix: prefixNow() + '-' }) : t('pr.o.' + r.id + '.' + o));
    const typePrefix = v => { if (props.setup) s3.prPick.prefix = v; else st.prefix = v; };
    /** Einstellungen: the typed prefix is saved when the field is left (or Enter); empty = the project's name again. */
    async function savePrefix() {
      if (props.setup || st.prefix === null) return;
      const v = kebab(st.prefix);
      if (v === (st.data.prefixOwn || '') || (v === st.data.prefixProject && !st.data.prefixOwn)) { st.prefix = null; return; }
      st.busy = 'prefix'; st.at = 'names';
      try {
        const x = await api.puzzleRuleSet('prefix', v === st.data.prefixProject ? '' : v);
        if (x.ok === false) { st.msg = x.error; st.bad = true; return; }
        st.data = x; st.prefix = null; st.msg = t(x.committed ? 'pr.m.saved' : 'pr.m.savedLocal'); st.bad = false;
      } catch (e) { st.msg = e.message; st.bad = true; } finally { st.busy = ''; }
    }

    async function pick(r, o) {
      if (props.setup) { s3.prPick[r.id] = o; return; }
      if (r.value === o) return;
      st.busy = r.id; st.at = r.id;
      try {
        const x = await api.puzzleRuleSet(r.id, o);
        if (x.ok === false) { st.msg = x.error; st.bad = true; return; }
        st.data = x; st.msg = t(x.committed ? 'pr.m.saved' : 'pr.m.savedLocal'); st.bad = false;
      } catch (e) { st.msg = e.message; st.bad = true; } finally { st.busy = ''; }
    }
    /** „normalisieren“: the Bestandsaufnahme turns the deviations into one task for the AI (flow „Einzug“). */
    async function normalize() {
      st.busy = 'norm'; st.at = 'norm';
      try {
        await api.bestandDo('run');
        const r = await api.bestandDo('tasks', { ids: ['rules:normalize'] });
        const made = (r.done && r.done.made) || [];
        st.msg = made.length ? t('pr.m.task', { id: made[0].task }) : t('pr.m.noTask'); st.bad = false;
      } catch (e) { st.msg = e.message; st.bad = true; } finally { st.busy = ''; }
    }
    const langs = () => I18n.state.languages || [];
    const rulesN = n => (n === 1 ? t('ep.ag.rules.one') : t('ep.ag.rules.n', { n }));
    return { load, rulesN, st, t, I18n, langs, s3, valueOf, byTier, groups, deviating, opt, pick, normalize, openSettings, prefixText, prefixNow, projectPrefix, typePrefix, savePrefix };
  },
  template: `
  <div v-if="!setup" class="ep-stack ep-pr">
    <p class="p ep-lead">{{ t('pr.sub') }}</p>
    <div v-if="st.error" class="ep-err"><p class="err" role="alert">{{ t('ep.loadfail', { msg: st.error }) }}</p><button class="btn sm" type="button" @click="load">{{ t('ep.reload') }}</button></div>
    <StateLine v-else-if="!st.data" loading framed />
    <template v-else>
      <div v-for="part in groups" :key="part.g" class="locks">
        <h4>{{ t('pr.g.' + part.g) }}<span>{{ rulesN(part.rules.length) }}</span></h4>
        <div v-for="r in part.rules" :key="r.id" class="srow ep-pr-row">
          <b class="ep-pr-title"><span>{{ t('pr.r.' + r.id) }}</span><span v-for="k in r.applies" :key="k" class="ag-tag">{{ t('pr.k.' + k) }}</span></b>
          <small>{{ t('pr.r.' + r.id + '.d') }}<template v-if="r.id === 'people'"> · <button class="link" type="button" @click="openSettings('languages')">{{ t('ep.ag.langs') }} ›</button></template><template v-if="r.deviations.length"> · <button class="link" type="button" :aria-expanded="String(!!st.open[r.id])" @click="st.open[r.id] = !st.open[r.id]">{{ t(r.deviations.length === 1 ? 'pr.dev1' : 'pr.dev', { n: r.deviations.length }) }}</button></template></small>
          <span class="ep-ctl">
            <span v-if="st.msg && st.at === r.id" :class="st.bad ? 'note bad' : 'ep-saved'" :role="st.bad ? 'alert' : 'status'">{{ st.bad ? st.msg : t('ep.saved') }}</span>
            <span v-if="r.fixed" class="ag-tag">{{ t('pr.f.' + r.fixed) }}</span>
            <span v-else class="seg" role="radiogroup" :aria-label="t('pr.r.' + r.id)"><button v-for="o in r.options" :key="o" type="button" role="radio" :disabled="st.busy === r.id" :aria-checked="String(valueOf(r) === o)" @click="pick(r, o)">{{ opt(r, o) }}</button></span>
          </span>
          <div v-if="st.open[r.id]" class="pr-list"><div v-for="d in r.deviations" :key="d.path"><code>{{ d.path }}</code><span>{{ t('pr.w.' + d.rule + '.' + d.why, { why: d.why, n: d.n || '' }) }}</span></div></div>
          <label v-if="r.id === 'names' && valueOf(r) === 'project'" class="pr-prefix"><span>{{ t('pr.prefix') }}</span>
            <input class="inp" type="text" maxlength="40" spellcheck="false" autocomplete="off" :value="prefixText()" :placeholder="projectPrefix()" :disabled="st.busy === 'prefix'"
              @input="typePrefix($event.target.value)" @change="savePrefix" @keydown.enter.prevent="savePrefix">
            <small>{{ t('pr.prefix.d', { prefix: prefixNow() + '-' }) }}</small></label>
        </div>
      </div>
      <div v-if="deviating" class="locks">
        <h4>{{ t('ep.ag.dev.h') }}</h4>
        <div class="srow">
          <b>{{ st.data.deviating === 1 ? t('ep.ag.dev.one') : t('ep.ag.dev.n', { n: st.data.deviating }) }}</b>
          <small>{{ t('ep.ag.dev.d') }}</small>
          <span class="ep-ctl"><button class="btn" type="button" :disabled="!!st.busy" @click="normalize">{{ t('pr.normBtn') }}</button></span>
        </div>
        <p v-if="st.msg && st.at === 'norm'" class="hk-pad" :class="st.bad ? 'note bad' : 'note'" :role="st.bad ? 'alert' : 'status'">{{ st.msg }}</p>
      </div>
    </template>
  </div>
  <div v-else class="pr">
    <p v-if="!setup" class="p">{{ t('pr.sub') }}</p>
    <div v-if="st.error" class="hintline">{{ st.error }}</div>
    <div v-else-if="!st.data" class="hintline">{{ t('s3.loading') }}</div>
    <template v-else>
      <template v-for="part in (setup ? [{ g: 'setup', rules: byTier('setup') }, { g: 'more', rules: byTier('more') }] : groups)" :key="part.g">
        <button v-if="setup && part.g === 'more'" class="pr-more" type="button" :aria-expanded="String(st.more)" @click="st.more = !st.more"><span><b>{{ t('pr.more') }}</b> · {{ t('pr.more.d', { n: part.rules.length }) }}</span><span aria-hidden="true">{{ st.more ? '▾' : '›' }}</span></button>
        <div v-if="!setup || part.g === 'setup' || st.more" class="ks-grp">
          <div class="ks-gh"><b>{{ setup ? t('pr.tier.' + part.g) : t('pr.g.' + part.g) }}</b><span class="hintline">{{ setup ? t('pr.tier.' + part.g + '.d') : '' }}</span></div>
          <div v-for="r in part.rules" :key="r.id" class="ks-row pr-row">
            <span class="ks-t"><b>{{ t('pr.r.' + r.id) }}</b><small>{{ t('pr.r.' + r.id + '.d') }}<template v-if="r.id === 'people'"> · <button class="link" type="button" @click="openSettings('languages')">{{ t('pr.langs') }}</button></template></small>
              <span v-if="!setup && r.applies.length" class="pr-applies"><span v-for="k in r.applies" :key="k">{{ t('pr.k.' + k) }}</span></span></span>
            <span class="pr-r">
              <button v-if="r.deviations.length" class="pr-dev" type="button" :aria-expanded="String(!!st.open[r.id])" @click="st.open[r.id] = !st.open[r.id]">{{ t(r.deviations.length === 1 ? 'pr.dev1' : 'pr.dev', { n: r.deviations.length }) }}</button>
              <span v-if="r.fixed" class="pr-fixed">{{ t('pr.f.' + r.fixed) }}</span>
              <span v-else class="seg s3-mini" role="radiogroup" :aria-label="t('pr.r.' + r.id)"><button v-for="o in r.options" :key="o" type="button" role="radio" :disabled="st.busy === r.id" :aria-checked="String(valueOf(r) === o)" @click="pick(r, o)">{{ opt(r, o) }}</button></span>
            </span>
            <div v-if="st.open[r.id]" class="pr-list"><div v-for="d in r.deviations" :key="d.path"><code>{{ d.path }}</code><span>{{ t('pr.w.' + d.rule + '.' + d.why, { why: d.why, n: d.n || '' }) }}</span></div></div>
            <label v-if="r.id === 'names' && valueOf(r) === 'project'" class="pr-prefix"><span>{{ t('pr.prefix') }}</span>
              <input class="inp" type="text" maxlength="40" spellcheck="false" autocomplete="off" :value="prefixText()" :placeholder="projectPrefix()" :disabled="st.busy === 'prefix'"
                @input="typePrefix($event.target.value)" @change="savePrefix" @keydown.enter.prevent="savePrefix">
              <small>{{ t('pr.prefix.d', { prefix: prefixNow() + '-' }) }}</small></label>
          </div>
          <!-- under „Mehr“: the work language, before anything is written in it (tasks, commits, reports) -->
          <div v-if="setup && part.g === 'more'" class="ks-row pr-row">
            <span class="ks-t"><b>{{ t('pr.r.work') }}</b><small>{{ t('pr.r.work.d') }}</small></span>
            <span class="pr-r"><select class="pr-sel" :aria-label="t('pr.r.work')" :value="s3.workLang || I18n.state.lang" @change="s3.workLang = $event.target.value"><option v-for="l in langs()" :key="l.code" :value="l.code">{{ l.name }}</option></select></span>
          </div>
        </div>
      </template>
      <div v-if="!setup && deviating" class="pr-norm"><span>{{ t('pr.norm', { n: st.data.deviating }) }}</span><button class="btn" type="button" :disabled="!!st.busy" @click="normalize">{{ t('pr.normBtn') }}</button></div>
      <span v-if="st.msg" class="hintline" :class="{ bad: st.bad }" role="status">{{ st.msg }}</span>
    </template>
  </div>`,
};
