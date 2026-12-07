import { reactive, computed, onMounted } from 'vue';
import { useUnsaved } from '../core/leave.js';
import ConfirmRow from './ConfirmRow.js';
import StateLine from './StateLine.js';
import { t } from '../core/i18n.js';
import { api } from '../core/api.js';
import { openSettings } from '../core/store.js';

/**
 * Einstellungen › Übersicht: what blocks of the Übersicht can react to.
 *   Begrüßung    show, when the workbench opens, what happened since the last visit
 *   Quellen      where data comes from: Git (built in) and MCP connections asked regularly;
 *                each one that is on can be picked as a Hook in every block
 *   Bedingungen  hang at a Hook: even when the Hook fires, the block reacts only if the
 *                Bedingung holds; saved once, picked in any block
 * Per entry only: what it does, which blocks use it, on or off. Tool names stay in the form.
 */
const EVERY = [5, 15, 60, 0];
const blank = () => ({ name: '', mcp: '', tool: '', args: '{}', every: 5, key: '', list: '', on: true });

export default {
  components: { ConfirmRow, StateLine },
  setup() {
    const st = reactive({ kn: null, loadErr: '', welcome: true, open: '', form: null, cond: null, msg: '', bad: false, busy: '', test: null, fetched: {}, snap: '', ask: '', welcomeSaved: false });
    // an open form with changes asks before leaving (design standard D)
    useUnsaved(() => !!st.open && JSON.stringify(st.form || st.cond) !== st.snap);
    async function load() {
      st.loadErr = '';
      try { st.kn = await api.kanaele(); } catch (e) { st.loadErr = e.message; }
      try { st.welcome = (await api.kanaeleWelcome()).on; } catch { /* stays on */ }
    }
    onMounted(load);
    const say = (m, bad = false) => { st.msg = m; st.bad = bad; };
    const server = id => (st.kn ? st.kn.servers.find(s => s.id === id) : null);
    const tools = computed(() => { const s = st.form && server(st.form.mcp); return s ? s.tools : null; });
    const hookName = id => { const h = st.kn && st.kn.hooks.find(x => x.id === id); return !h ? id : h.kind === 'source' ? t('kn.hook.source', { name: h.name }) : t('kn.hook.' + h.kind); };
    const partName = p => t('bb.part.' + p);
    // which blocks use it: a part listening to the Hook, or reading what the Quelle brought
    function usedBy(test) {
      const out = [];
      for (const b of (st.kn ? st.kn.blocks : [])) for (const [p, tr] of Object.entries(b.triggers || {})) if (test(tr, b)) out.push(b.title + ' (' + partName(p) + ')');
      return out;
    }
    const sourceUsed = s => usedBy(tr => tr.hook === s.id + ':neu');
    const condUsed = c => usedBy(tr => tr.condition && tr.condition.saved === c.id);
    const gitUsed = () => usedBy(tr => tr.hook === 'git:commit');
    const ago = at => { if (!at) return ''; const m = Math.round((Date.now() - Date.parse(at)) / 60000); return m < 60 ? t('ov.ago.now') : m < 1440 ? t('ov.ago.h', { n: Math.round(m / 60) }) : t('ov.ago.d', { n: Math.round(m / 1440) }); };

    // a value saved at once says so briefly (design standard D1)
    async function setWelcome(on) {
      st.welcome = on; st.welcomeSaved = false;
      try { await api.kanaeleWelcomeOn(on); st.welcomeSaved = true; setTimeout(() => { st.welcomeSaved = false; }, 1600); } catch (e) { st.welcome = !on; say(e.message, true); }
    }

    // ── Quellen ──
    function editSource(s) {
      if (st.open === 's:' + (s ? s.id : '')) { st.open = ''; return; }
      st.open = 's:' + (s ? s.id : ''); st.cond = null; say('');
      st.form = s ? { ...s, args: JSON.stringify(s.args || {}, null, 2), was: s.id } : { ...blank(), mcp: (st.kn.servers.find(x => x.on) || {}).id || '' };
      st.snap = JSON.stringify(st.form); st.ask = '';
    }
    async function saveSource(src = st.form) {
      let args;
      try { args = typeof src.args === 'string' ? JSON.parse(src.args || '{}') : src.args; } catch { return say(t('kn.src.args.bad'), true); }
      st.busy = 'save';
      try {
        const r = await api.kanaeleSource({ ...src, args }, src.was || null);
        if (!r.ok) return say(r.error === 'mcp' ? t('kn.src.err.mcp') : r.error === 'tool' ? t('kn.src.err.tool') : r.error, true);
        st.kn = r; st.open = ''; say(r.committed ? t('kn.saved.commit') : t('kn.saved'));
      } catch (e) { say(e.message, true); } finally { st.busy = ''; }
    }
    const toggleSource = s => saveSource({ ...s, on: !s.on, was: s.id });
    async function fetchNow(id) {
      st.busy = 'fetch:' + id; say('');
      try {
        const r = await api.kanaeleSourceFetch(id);
        st.kn = { ...st.kn, ...r };
        st.fetched[id] = r.ok ? t('kn.src.fetched', { n: r.count, neu: r.neu }) : '';
        if (!r.ok) say(r.error, true);
      } catch (e) { say(e.message, true); } finally { st.busy = ''; }
    }
    // Entfernen asks first in the row and names who uses it (design standard D); only „Entfernen“ there removes
    async function removeSource(id) { st.ask = ''; try { const r = await api.kanaeleSourceRemove(id); st.kn = r; st.open = ''; } catch (e) { say(e.message, true); } }

    // ── Bedingungen ──
    function editCond(c) {
      if (st.open === 'c:' + (c ? c.id : '')) { st.open = ''; return; }
      st.open = 'c:' + (c ? c.id : ''); st.form = null; st.test = null; say('');
      st.cond = c ? { ...c, was: c.id } : { name: '', hook: 'git:commit', code: 'neu.some(c => c.author === "Patric")' };
      st.snap = JSON.stringify(st.cond); st.ask = '';
    }
    async function testCond() {
      try { const r = await api.kanaeleTest(st.cond.code, st.cond.hook); st.test = { ...r.result, n: (r.event.neu || []).length }; } catch (e) { st.test = { ok: false, error: e.message }; }
    }
    async function saveCond() {
      st.busy = 'cond';
      try {
        const r = await api.kanaeleCondition(st.cond, st.cond.was || null);
        if (!r.ok) return say(r.error, true);
        st.kn = r; st.open = ''; say(r.committed ? t('kn.saved.commit') : t('kn.saved'));
      } catch (e) { say(e.message, true); } finally { st.busy = ''; }
    }
    async function removeCond(id) { st.ask = ''; try { const r = await api.kanaeleConditionRemove(id); st.kn = r; st.open = ''; } catch (e) { say(e.message, true); } }
    const askSource = x => { const u = sourceUsed(x); return t('ep.mx.ov.src.ask', { name: x.name }) + ' ' + (u.length ? t('ep.mx.ov.ask.used', { list: u.join(', ') }) : t('kn.used.none') + '.'); };
    const askCond = x => { const u = condUsed(x); return t('ep.mx.ov.cond.ask', { name: x.name }) + ' ' + (u.length ? t('ep.mx.ov.ask.used', { list: u.join(', ') }) : t('kn.used.none') + '.'); };
    function tab(e) { const ta = e.target, s = ta.selectionStart; ta.value = ta.value.slice(0, s) + '  ' + ta.value.slice(ta.selectionEnd); ta.selectionStart = ta.selectionEnd = s + 2; ta.dispatchEvent(new Event('input')); }

    return { load, askSource, askCond, st, t, EVERY, server, tools, hookName, sourceUsed, condUsed, gitUsed, ago, setWelcome, editSource, saveSource, toggleSource, fetchNow, removeSource, editCond, testCond, saveCond, removeCond, tab, openSettings };
  },
  template: `
  <div class="kn ep-stack">
    <p class="ep-lead">{{ t('ep.mx.ov.lead') }}</p>
    <div v-if="st.loadErr" class="ep-err"><p class="err" role="alert">{{ t('ep.loadfail', { msg: st.loadErr }) }}</p><button class="btn sm" type="button" @click="load">{{ t('ep.reload') }}</button></div>
    <StateLine v-else-if="!st.kn" loading framed />
    <template v-else>
      <div class="locks">
        <h4>{{ t('ep.mx.ov.welcome.h') }}</h4>
        <div class="srow">
          <b>{{ t('kn.welcome') }}<span class="who">{{ t('settings.who.me') }}</span></b>
          <small>{{ t('kn.welcome.desc') }}</small>
          <span class="ep-ctl"><span v-if="st.welcomeSaved" class="ep-saved" role="status">{{ t('ep.saved') }}</span><button class="sw" type="button" role="switch" :aria-checked="String(st.welcome)" :aria-label="t('kn.welcome')" @click="setWelcome(!st.welcome)"></button></span>
        </div>
      </div>

      <div class="locks kn-box">
        <h4>{{ t('ep.mx.ov.src.h') }}<span>{{ t('kn.src.intro') }}</span></h4>
        <div class="srow">
          <b>Git<span class="ag-tag">{{ t('kn.builtin') }}</span></b>
          <small>{{ t('kn.src.git') }} · {{ gitUsed().length ? t('kn.used', { list: gitUsed().join(', ') }) : t('kn.used.none') }}</small>
          <span class="ep-ctl"><span class="hintline">{{ t('ep.mx.ov.always') }}</span></span>
        </div>
        <template v-for="s in st.kn.sources" :key="s.id">
          <div class="srow" :class="{ 'kn-open': st.open === 's:' + s.id }">
            <b>{{ s.name }}</b>
            <small>{{ t('kn.src.line', { server: (server(s.mcp) || { name: s.mcp }).name, every: s.every ? t('kn.every.' + s.every) : t('kn.every.0') }) }} · {{ sourceUsed(s).length ? t('kn.used', { list: sourceUsed(s).join(', ') }) : t('kn.used.none') }}</small>
            <small v-if="st.kn.state[s.id] && st.kn.state[s.id].error" class="kn-bad">{{ t('kn.src.error', { error: st.kn.state[s.id].error }) }}</small>
            <small v-else-if="st.kn.state[s.id]" class="kn-state">{{ t('kn.src.state', { when: ago(st.kn.state[s.id].at), n: st.kn.state[s.id].count }) }}</small>
            <span class="ep-ctl">
              <button class="sw" type="button" role="switch" :aria-checked="String(s.on)" :aria-label="s.name" @click="toggleSource(s)"></button>
              <button class="link" type="button" :aria-expanded="String(st.open === 's:' + s.id)" @click="editSource(s)">{{ t('kn.set') }}</button>
            </span>
          </div>
          <div v-if="st.open === 's:' + s.id && st.form" class="kn-form">
            <label class="kn-q"><span>{{ t('kn.src.name') }}</span><input class="inp" v-model="st.form.name"></label>
            <label class="kn-q"><span>{{ t('kn.src.mcp') }}</span><select class="inp" v-model="st.form.mcp"><option v-for="x in st.kn.servers" :key="x.id" :value="x.id">{{ x.name }}{{ x.on ? '' : ' · ' + t('kn.off') }}</option></select></label>
            <label class="kn-q"><span>{{ t('kn.src.tool') }}</span>
              <select v-if="tools" class="inp" v-model="st.form.tool"><option v-for="x in tools" :key="x.name" :value="x.name">{{ x.name }}</option></select>
              <span v-else class="hintline">{{ t('kn.src.notools') }} <button class="link accent" type="button" @click="openSettings('mcp')">{{ t('settings.nav.mcp') }} ›</button></span></label>
            <label class="kn-q"><span>{{ t('kn.src.args') }}</span><textarea class="inp mono kn-args" v-model="st.form.args" spellcheck="false" @keydown.tab.prevent="tab"></textarea></label>
            <label class="kn-q"><span>{{ t('kn.src.every') }}</span><select class="inp" v-model.number="st.form.every"><option v-for="e in EVERY" :key="e" :value="e">{{ t('kn.every.' + e) }}</option></select></label>
            <label class="kn-q"><span>{{ t('kn.src.key') }}</span><input class="inp mono" v-model="st.form.key" placeholder="sha"></label>
            <label class="kn-q"><span>{{ t('kn.src.list') }}</span><input class="inp mono" v-model="st.form.list" placeholder="items"></label>
            <span class="hintline">{{ t('kn.src.via', { name: (server(st.form.mcp) || { name: st.form.mcp }).name }) }}</span>
            <div class="kn-btns">
              <button class="btn primary" type="button" :disabled="st.busy === 'save' || !st.form.tool" @click="saveSource()">{{ t('kn.save') }}</button>
              <button v-if="st.form.was" class="btn" type="button" :disabled="st.busy.startsWith('fetch')" @click="fetchNow(st.form.was)">{{ st.busy === 'fetch:' + st.form.was ? t('kn.src.fetching') : t('kn.src.fetch') }}</button>
              <span class="note">{{ st.fetched[st.form.was] }}</span>
              <span class="kn-fill"></span>
              <button v-if="st.form.was && st.ask !== 's:' + s.id" class="link" type="button" @click="st.ask = 's:' + s.id">{{ t('kn.remove') }}</button>
            </div>
            <ConfirmRow v-if="st.ask === 's:' + s.id" :question="askSource(s)" @yes="removeSource(s.id)" @no="st.ask = ''" />
          </div>
        </template>
        <div v-if="st.open === 's:' && st.form" class="kn-form kn-new">
          <label class="kn-q"><span>{{ t('kn.src.name') }}</span><input class="inp" v-model="st.form.name" :placeholder="t('kn.src.name.ph')"></label>
          <label class="kn-q"><span>{{ t('kn.src.mcp') }}</span><select class="inp" v-model="st.form.mcp"><option v-for="x in st.kn.servers" :key="x.id" :value="x.id">{{ x.name }}{{ x.on ? '' : ' · ' + t('kn.off') }}</option></select></label>
          <label class="kn-q"><span>{{ t('kn.src.tool') }}</span>
            <select v-if="tools" class="inp" v-model="st.form.tool"><option v-for="x in tools" :key="x.name" :value="x.name">{{ x.name }}</option></select>
            <span v-else class="hintline">{{ t('kn.src.notools') }} <button class="link accent" type="button" @click="openSettings('mcp')">{{ t('settings.nav.mcp') }} ›</button></span></label>
          <label class="kn-q"><span>{{ t('kn.src.args') }}</span><textarea class="inp mono kn-args" v-model="st.form.args" spellcheck="false" @keydown.tab.prevent="tab"></textarea></label>
          <label class="kn-q"><span>{{ t('kn.src.every') }}</span><select class="inp" v-model.number="st.form.every"><option v-for="e in EVERY" :key="e" :value="e">{{ t('kn.every.' + e) }}</option></select></label>
          <span class="hintline">{{ t('kn.src.first') }}</span>
          <div class="kn-btns"><button class="btn" type="button" @click="st.open = ''">{{ t('ds.cancel') }}</button><button class="btn primary" type="button" :disabled="st.busy === 'save' || !st.form.tool || !st.form.name.trim()" @click="saveSource()">{{ t('kn.src.add.go') }}</button></div>
        </div>
        <div v-else class="srow">
          <b>{{ t('ep.mx.ov.src.new') }}</b>
          <small>{{ st.kn.servers.length ? t('kn.src.add.sub') : t('kn.src.add.none') }}</small>
          <span class="ep-ctl"><button class="btn" type="button" :disabled="!st.kn.servers.length" @click="editSource(null)">+ {{ t('ep.mx.ov.src.new') }}</button></span>
        </div>
      </div>

      <div class="locks kn-box">
        <h4>{{ t('kn.cond.h') }}<span>{{ t('kn.cond.intro') }}</span></h4>
        <p class="kn-example"><b>{{ t('kn.cond.ex.lead') }}</b> {{ t('kn.cond.ex') }}</p>
        <template v-for="c in st.kn.conditions" :key="c.id">
          <div class="srow" :class="{ 'kn-open': st.open === 'c:' + c.id }">
            <b>{{ c.name }}</b>
            <small>{{ t('kn.cond.at', { hook: hookName(c.hook) }) }} · {{ condUsed(c).length ? t('kn.used', { list: condUsed(c).join(', ') }) : t('kn.used.none') }}</small>
            <span class="ep-ctl"><button class="link" type="button" :aria-expanded="String(st.open === 'c:' + c.id)" @click="editCond(c)">{{ t('kn.set') }}</button></span>
          </div>
          <div v-if="st.open === 'c:' + c.id && st.cond" class="kn-form">
            <label class="kn-q"><span>{{ t('kn.cond.name') }}</span><input class="inp" v-model="st.cond.name"></label>
            <label class="kn-q"><span>{{ t('kn.cond.hook') }}</span><select class="inp" v-model="st.cond.hook"><option v-for="h in st.kn.hooks.filter(x => x.kind !== 'open')" :key="h.id" :value="h.id">{{ hookName(h.id) }}</option></select></label>
            <label class="kn-q"><span>{{ t('kn.cond.code') }}</span><textarea class="inp mono kn-args" v-model="st.cond.code" spellcheck="false" @keydown.tab.prevent="tab"></textarea></label>
            <div class="kn-btns">
              <button class="btn primary" type="button" :disabled="st.busy === 'cond'" @click="saveCond">{{ t('kn.save') }}</button>
              <button class="btn" type="button" @click="testCond">{{ t('bb.test') }}</button>
              <span v-if="st.test" class="note" :class="{ bad: !st.test.ok }">{{ !st.test.ok ? st.test.error : st.test.value ? t('bb.test.yes', { n: st.test.n }) : t('bb.test.no', { n: st.test.n }) }}</span>
              <span class="kn-fill"></span>
              <button v-if="st.ask !== 'c:' + c.id" class="link" type="button" @click="st.ask = 'c:' + c.id">{{ t('kn.remove') }}</button>
            </div>
            <ConfirmRow v-if="st.ask === 'c:' + c.id" :question="askCond(c)" @yes="removeCond(c.id)" @no="st.ask = ''" />
          </div>
        </template>
        <div v-if="st.open === 'c:' && st.cond" class="kn-form kn-new">
          <label class="kn-q"><span>{{ t('kn.cond.name') }}</span><input class="inp" v-model="st.cond.name" :placeholder="t('kn.cond.name.ph')"></label>
          <label class="kn-q"><span>{{ t('kn.cond.hook') }}</span><select class="inp" v-model="st.cond.hook"><option v-for="h in st.kn.hooks.filter(x => x.kind !== 'open')" :key="h.id" :value="h.id">{{ hookName(h.id) }}</option></select></label>
          <label class="kn-q"><span>{{ t('kn.cond.code') }}</span><textarea class="inp mono kn-args" v-model="st.cond.code" spellcheck="false" @keydown.tab.prevent="tab"></textarea></label>
          <span class="hintline">{{ t('kn.cond.code.hint') }}</span>
          <div class="kn-btns">
            <button class="btn" type="button" @click="testCond">{{ t('bb.test') }}</button>
            <span v-if="st.test" class="note" :class="{ bad: !st.test.ok }">{{ !st.test.ok ? st.test.error : st.test.value ? t('bb.test.yes', { n: st.test.n }) : t('bb.test.no', { n: st.test.n }) }}</span>
            <span class="kn-fill"></span>
            <button class="btn" type="button" @click="st.open = ''">{{ t('ds.cancel') }}</button>
            <button class="btn primary" type="button" :disabled="st.busy === 'cond' || !st.cond.name.trim()" @click="saveCond">{{ t('kn.cond.add.go') }}</button>
          </div>
        </div>
        <div v-else class="srow">
          <b>{{ t('ep.mx.ov.cond.new') }}</b>
          <small>{{ t('kn.cond.add.sub') }}</small>
          <span class="ep-ctl"><button class="btn" type="button" @click="editCond(null)">+ {{ t('ep.mx.ov.cond.new') }}</button></span>
        </div>
      </div>
      <p v-if="st.msg && st.bad" class="err" role="alert">{{ st.msg }}</p>
      <p v-else-if="st.msg" class="note" role="status">{{ st.msg }}</p>
    </template>
  </div>`,
};
