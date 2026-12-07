import { computed, onMounted, reactive } from 'vue';
import { t } from '../core/i18n.js';
import { arText as tr, arRequest } from '../core/agent-runs.js';
import { onAgentRuns } from '../core/live.js';
import { openConnection } from '../core/areas.js';

/**
 * Brain › Agents › Runner (task T-AL6J S7, design entwicklung/design/agent-runner-tab.html, user's yes 2026-11-21).
 * Where this project's background agents can run: this machine and the Runners of the internal by group — who is
 * free, what each can, which agents use it; the project's default for new agents; this machine signed in as a Runner
 * from here (code, name, what it offers, open or Autostart). Engine: lib/agent-runner-local.js, agent-runner-remote.js.
 */
const words = list => list.join(', ');
const progName = p => (p === 'codex' ? 'Codex' : 'Claude');

export default {
  props: { overview: { type: Object, required: true } },
  setup(props) {
    const st = reactive({ info: null, loading: true, error: '', notice: '', busy: false, open: '', leaving: false,
      form: { code: '', name: '', mcp: [], keys: [], mode: 'open' }, edit: null });
    async function load() {
      try {
        st.info = await arRequest('/runners');
        st.error = '';
        if (!st.form.name) st.form.name = st.info.here.name;
        if (st.info.here.joined && !st.edit) st.edit = { mcp: [...st.info.here.offered.mcp], keys: [...st.info.here.offered.keys], mode: st.info.here.mode };
      } catch (e) { st.error = e.message; }
      finally { st.loading = false; }
    }
    onMounted(load);
    onAgentRuns(load);
    const defs = computed(() => props.overview.data.defs || []);
    const runs = computed(() => props.overview.data.runs || []);
    const here = computed(() => st.info?.here || {});
    const groups = computed(() => (st.info?.groups || []).map(g => ({ ...g, list: st.info.runners.filter(r => r.group === g.id) })));
    const def = computed(() => st.info?.default || { where: 'here' });
    const defaultValue = computed(() => (def.value.where !== 'runner' ? 'here' : def.value.runner ? '@' + def.value.runner : def.value.group));
    const isDefault = g => def.value.where === 'runner' && !def.value.runner && def.value.group === g;
    const usedBy = (where, runner) => defs.value.filter(d => (where === 'here' ? (d.runsOn?.where || 'here') === 'here'
      : d.runsOn?.where === 'runner' && (d.runsOn.runner ? d.runsOn.runner === runner.name : d.runsOn.group === runner.group))).map(d => d.id);
    const can = c => [...c.programs.map(progName), ...c.mcp, ...c.keys];
    // what an agent of this project that runs there needs and the runner has not
    function missing(runner) {
      return usedBy('runner', runner).map(id => defs.value.find(d => d.id === id)).filter(Boolean).flatMap(d => [
        ...(runner.can.programs.includes(d.ai) ? [] : [progName(d.ai)]),
        ...d.mcp.filter(m => m !== 'trinity' && !runner.can.mcp.includes(m)),
        ...d.keys.filter(k => !runner.can.keys.includes(k)),
      ]).filter((x, i, a) => a.indexOf(x) === i);
    }
    const runsOn = name => runs.value.filter(r => r.remote?.ranOn === name).slice(0, 5);
    function stateText(r) {
      if (r.state === 'off') return tr('rt.off', { time: new Date(r.seen).toLocaleString(undefined, { dateStyle: 'short', timeStyle: 'short' }) });
      return r.run ? tr('rt.working') : '';
    }

    async function act(route, body, done) {
      st.busy = true; st.error = ''; st.notice = '';
      try { const r = await arRequest(route, { body }); if (done) done(r); await load(); await props.overview.refresh(); }
      catch (e) { st.error = e.message; }
      finally { st.busy = false; }
    }
    function setDefault(value) {
      const runsOnValue = value === 'here' ? { where: 'here' } : value.startsWith('@') ? { where: 'runner', runner: value.slice(1) } : { where: 'runner', group: value };
      return act('/default', { runsOn: runsOnValue }, () => { st.notice = tr('rt.defaultSaved'); });
    }
    function toggle(list, x) { const i = list.indexOf(x); if (i < 0) list.push(x); else list.splice(i, 1); }
    const join = () => act('/this-runner', { do: 'join', ...st.form }, r => { st.edit = null; st.notice = r.warning ? t('arl.err.' + r.warning) : tr('rt.joined', { name: r.name, group: r.group }); });
    const update = () => act('/this-runner', { do: 'update', ...st.edit }, () => { st.notice = tr('rt.updated'); });
    const leave = () => act('/this-runner', { do: 'leave' }, () => { st.leaving = false; st.edit = null; st.notice = tr('rt.left'); });

    return { st, t, tr, here, groups, def, defaultValue, isDefault, usedBy, can, missing, runsOn, stateText, words, progName,
      setDefault, toggle, join, update, leave, openConnection };
  },
  template: `
  <section class="ar-view rt-view">
    <p v-if="st.error" class="err" role="alert">{{ st.error }}</p>
    <p v-if="st.notice" class="hintline" role="status">{{ st.notice }}</p>
    <p v-if="st.loading" class="hintline" role="status">{{ t('ds.loading') }}</p>
    <template v-else-if="st.info">
      <div class="ar-heading">
        <h4>{{ tr('rt.where') }}</h4>
        <label class="rt-default"><span class="hintline">{{ tr('rt.default') }}</span>
          <select class="ar-input" :value="defaultValue" :disabled="st.busy" @change="setDefault($event.target.value)">
            <option value="here">{{ tr('where.here') }}</option>
            <optgroup v-if="groups.length" :label="tr('where.groups')"><option v-for="g in groups" :key="g.id" :value="g.id">{{ tr('rt.group', { id: g.id }) }}</option></optgroup>
            <optgroup v-if="st.info.runners.length" :label="tr('where.oneRunner')"><option v-for="r in st.info.runners" :key="r.id" :value="'@' + r.name">{{ r.name }}</option></optgroup>
          </select>
        </label>
      </div>

      <section class="rt-box">
        <header><b>{{ tr('where.here') }}</b><span v-if="def.where !== 'runner'" class="ag-tag acc">{{ tr('rt.isDefault') }}</span><span class="hintline">{{ tr('rt.hereHint') }}</span></header>
        <div class="rt-row">
          <span class="ar-status ar-status-done"><i></i>{{ tr('rt.ready') }}</span>
          <span class="rt-main"><b>{{ here.name }}</b><small>{{ here.joined ? tr('rt.alsoRunner', { group: here.group }) : tr('rt.thisWorkbench') }}</small></span>
          <span class="rt-can"><span v-for="c in [...here.offers.programs.map(progName), ...here.offers.mcp, ...here.offers.keys]" :key="c" class="chip rt-chip">{{ c }}</span></span>
          <span class="rt-right"><span class="hintline">{{ usedBy('here').length ? tr('rt.usedBy', { list: words(usedBy('here')) }) : '' }}</span></span>
        </div>
      </section>

      <p v-if="!st.info.connected" class="hintline">{{ tr('where.notConnected') }} <button type="button" class="link" @click="openConnection('internal')">{{ tr('rt.connect') }}</button></p>
      <p v-else-if="!groups.length" class="hintline">{{ tr('where.noRunner') }}</p>
      <section v-for="g in groups" :key="g.id" class="rt-box">
        <header><b>{{ tr('rt.group', { id: g.id }) }}</b><span v-if="isDefault(g.id)" class="ag-tag acc">{{ tr('rt.isDefault') }}</span>
          <span class="hintline">{{ tr(g.list.length === 1 ? 'rt.count.one' : 'rt.count', { n: g.list.length }) }}</span>
          <button v-if="!isDefault(g.id)" class="btn sm rt-hdr-btn" type="button" :disabled="st.busy" @click="setDefault(g.id)">{{ tr('rt.makeDefault') }}</button></header>
        <template v-for="r in g.list" :key="r.id">
          <button type="button" class="rt-row rt-click" :aria-expanded="st.open === r.id" @click="st.open = st.open === r.id ? '' : r.id">
            <span class="ar-status" :class="'ar-status-' + (r.state === 'free' ? 'done' : r.state === 'busy' ? 'running' : 'stopped')"><i></i>{{ tr('runnerState.' + r.state) }}</span>
            <span class="rt-main"><b>{{ r.name }}</b><small>{{ r.owner || '—' }}</small></span>
            <span class="rt-can"><span v-for="c in can(r.can)" :key="c" class="chip rt-chip">{{ c }}</span></span>
            <span class="rt-right"><span class="hintline">{{ [stateText(r), usedBy('runner', r).length ? tr('rt.usedBy', { list: words(usedBy('runner', r)) }) : ''].filter(Boolean).join(' · ') }}</span></span>
          </button>
          <div v-if="st.open === r.id" class="rt-detail">
            <div class="ar-column">
              <span class="hintline">{{ tr('rt.can', { list: words(can(r.can)) || '—' }) }}</span>
              <span v-if="missing(r).length" class="hintline rt-miss">{{ tr('rt.missing', { list: words(missing(r)) }) }}</span>
              <span class="hintline">{{ runsOn(r.name).length ? tr('rt.runs', { list: runsOn(r.name).map(x => x.id + ' · ' + tr('status.' + x.status)).join(' — ') }) : tr('rt.noRuns') }}</span>
            </div>
          </div>
        </template>
      </section>

      <div class="ar-heading"><h4>{{ tr('rt.join') }}</h4></div>
      <form v-if="!here.joined" class="ar-config-section" @submit.prevent="join">
        <header><h4>{{ tr('where.runner') }}</h4><span class="hintline">{{ tr('rt.notJoined') }}</span></header>
        <fieldset class="rt-fields" :disabled="st.busy || !st.info.connected">
          <div class="ar-field"><label for="rt-code">{{ tr('rt.code') }}</label><div class="ar-column"><input id="rt-code" v-model.trim="st.form.code" class="ar-input" required placeholder="7KQ-2MX" maxlength="20"><span class="hintline">{{ tr('rt.codeHint') }}</span></div></div>
          <div class="ar-field"><label for="rt-name">{{ tr('rt.name') }}</label><div class="ar-column"><input id="rt-name" v-model.trim="st.form.name" class="ar-input" pattern="[a-z0-9]+(?:-[a-z0-9]+)*" maxlength="63" required></div></div>
          <div class="ar-field"><b>{{ tr('rt.offers') }}</b><div class="ar-column">
            <span class="rt-can"><span v-for="p in here.offers.programs" :key="p" class="chip rt-chip">✓ {{ progName(p) }}</span><span class="hintline">{{ tr('rt.found') }}</span></span>
            <span class="rt-can"><button v-for="m in here.offers.mcp" :key="m" type="button" class="chip" :aria-pressed="st.form.mcp.includes(m)" @click="toggle(st.form.mcp, m)">{{ st.form.mcp.includes(m) ? '✓ ' : '' }}{{ m }}</button><span class="hintline">{{ here.offers.mcp.length ? tr('rt.mcpHint') : tr('rt.noMcp') }}</span></span>
            <span class="rt-can"><button v-for="k in here.offers.keys" :key="k" type="button" class="chip" :aria-pressed="st.form.keys.includes(k)" @click="toggle(st.form.keys, k)">{{ st.form.keys.includes(k) ? '✓ ' : '' }}{{ k }}</button><span class="hintline">{{ here.offers.keys.length ? tr('rt.keysHint') : tr('rt.noKeys') }}</span></span>
          </div></div>
          <div class="ar-field"><b>{{ tr('rt.when') }}</b><div class="ar-column">
            <label class="rt-check"><input v-model="st.form.mode" type="radio" value="open"> {{ tr('rt.modeOpen') }}</label>
            <label class="rt-check"><input v-model="st.form.mode" type="radio" value="always" :disabled="here.platform !== 'win32'"> {{ tr('rt.modeAlways') }}</label>
            <span class="hintline">{{ here.platform === 'win32' ? tr('rt.alwaysHint') : tr('rt.alwaysOther') }}</span>
          </div></div>
          <div class="ar-config-section-body ar-actions"><button class="btn primary sm" type="submit">{{ tr('rt.doJoin') }}</button><span class="hintline">{{ tr('rt.insteadOf') }}</span></div>
        </fieldset>
      </form>
      <form v-else class="ar-config-section" @submit.prevent="update">
        <header><h4>{{ tr('where.runner') }}</h4><span class="hintline">{{ tr('rt.joinedAs', { name: here.name, group: here.group }) }}</span></header>
        <fieldset v-if="st.edit" class="rt-fields" :disabled="st.busy">
          <div class="ar-field"><b>{{ tr('rt.state') }}</b><div class="ar-column"><span>{{ tr('rt.serving.' + (here.serving || 'none')) }}</span></div></div>
          <div class="ar-field"><b>{{ tr('rt.offers') }}</b><div class="ar-column">
            <span class="rt-can"><span v-for="p in here.offered.programs" :key="p" class="chip rt-chip">✓ {{ progName(p) }}</span></span>
            <span class="rt-can"><button v-for="m in here.offers.mcp" :key="m" type="button" class="chip" :aria-pressed="st.edit.mcp.includes(m)" @click="toggle(st.edit.mcp, m)">{{ st.edit.mcp.includes(m) ? '✓ ' : '' }}{{ m }}</button></span>
            <span class="rt-can"><button v-for="k in [...new Set([...here.offers.keys, ...here.offered.keys])]" :key="k" type="button" class="chip" :aria-pressed="st.edit.keys.includes(k)" @click="toggle(st.edit.keys, k)">{{ st.edit.keys.includes(k) ? '✓ ' : '' }}{{ k }}</button><span class="hintline">{{ tr('rt.keysHint') }}</span></span>
          </div></div>
          <div class="ar-field"><b>{{ tr('rt.when') }}</b><div class="ar-column">
            <label class="rt-check"><input v-model="st.edit.mode" type="radio" value="open"> {{ tr('rt.modeOpen') }}</label>
            <label class="rt-check"><input v-model="st.edit.mode" type="radio" value="always" :disabled="here.platform !== 'win32'"> {{ tr('rt.modeAlways') }}</label>
          </div></div>
          <div class="ar-config-section-body ar-actions">
            <button class="btn primary sm" type="submit">{{ tr('rt.apply') }}</button>
            <button v-if="!st.leaving" class="btn sm" type="button" @click="st.leaving = true">{{ tr('rt.leave') }}</button>
            <span v-else class="rt-confirm" role="group"><span>{{ tr('rt.leaveQ') }}</span><button class="btn sm" type="button" @click="st.leaving = false">{{ tr('rt.cancel') }}</button><button class="btn sm" type="button" @click="leave">{{ tr('rt.leave') }}</button></span>
          </div>
        </fieldset>
      </form>
    </template>
  </section>`,
};
