import { reactive, onMounted } from 'vue';
import { t } from '../core/i18n.js';
import { api } from '../core/api.js';
import StateLine from './StateLine.js';

/**
 * Einstellungen › Start (engine/lib/autostart.js): start this workbench when its folder is opened — in Explorer, VS
 * Code or any other program. Off, only this workbench, or every workbench below a folder. A small Wächter
 * (engine/watcher.js) does it; it starts with Windows and goes away when nothing is switched on any more.
 * Only for the person on this machine: ~/.trinity/start.json, never committed.
 * Design standard (A Einstellungsseite, C .srow/.sw/Pfad-Feld, D Laden/Fehler): one box per topic, the message in the
 * box where one clicked (errors as p.err).
 */
const MODES = ['off', 'this', 'sub'];

export default {
  components: { StateLine },
  setup() {
    // msg/bad/at: the last message and the box it belongs to (mode, found, w)
    const st = reactive({ loaded: false, fail: false, data: null, edit: false, path: '', depth: 3, saving: false, msg: '', bad: false, at: '' });
    const take = r => { st.data = r; st.loaded = true; st.fail = false; };
    const say = (at, msg, bad = false) => { st.at = at; st.msg = msg; st.bad = bad; };
    async function load() { st.fail = false; try { take(await api.start()); } catch { st.fail = true; } }
    onMounted(load);
    async function save(change, at, okKey = 'ast.saved') {
      if (st.saving) return false;
      st.saving = true; say(at, '');
      let ok = false;
      try {
        const r = await api.startSet(change);
        if (r.ok === false) say(at, t('ast.err.' + (r.error || 'other')), true);
        else { take(r); say(at, t(okKey)); ok = true; }
      } catch { say(at, t('ast.fail'), true); }
      st.saving = false;
      return ok;
    }
    function openPath() { st.path = st.data.path; st.depth = st.data.depth; st.edit = true; say('mode', ''); }
    function closePath() { st.edit = false; say('mode', ''); }
    async function applyPath() { if (await save({ path: st.path, depth: st.depth }, 'mode')) st.edit = false; }
    async function waechter(on) {
      say('w', '');
      try { const r = await api.startWaechter(on); if (r.ok === false) throw new Error(); take(r); say('w', t(on ? 'ast.w.started' : 'ast.w.stopped')); }
      catch { say('w', t('ast.fail'), true); }
    }
    const isExcluded = p => (st.data.found.find(f => f.project === p) || {}).excluded;
    function toggleExclude(p) {
      const list = st.data.found.filter(f => f.excluded).map(f => f.project);
      save({ exclude: isExcluded(p) ? list.filter(x => x !== p) : [...list, p] }, 'found');
    }
    const since = iso => { try { return new Date(iso).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }); } catch { return ''; } };
    const url = port => `http://localhost:${port}/app/`;
    return { t, st, MODES, load, save, openPath, closePath, applyPath, waechter, toggleExclude, since, url };
  },
  template: `
  <p class="p ea-lead">{{ t('ea.start.lead') }}</p>
  <StateLine v-if="!st.loaded && !st.fail" loading framed />
  <div v-else-if="st.fail" class="ea-err">
    <p class="err" role="alert"><b>{{ t('ast.fail') }}</b></p>
    <button class="btn" type="button" @click="load">{{ t('ea.retry') }}</button>
  </div>
  <p v-else-if="!st.data.supported" class="err" role="alert"><b>{{ t('ast.err.platform') }}</b></p>
  <template v-else>
    <div class="locks">
      <h4>{{ t('ast.mode') }}</h4>
      <div class="srow">
        <b>{{ t('ea.start.mode') }}<span class="who">{{ t('settings.who.me') }}</span></b>
        <small>{{ t('ast.mode.text') }}</small>
        <div class="seg settings-options" role="radiogroup" :aria-label="t('ast.mode')">
          <button v-for="m in MODES" :key="m" type="button" role="radio" :aria-checked="String(st.data.mode === m)" :disabled="st.saving" @click="save({ mode: m }, 'mode')">{{ t('ast.mode.' + m) }}</button>
        </div>
      </div>
      <div v-if="st.data.mode === 'sub'" class="srow">
        <b><code>{{ st.data.path }}</code> · {{ t('ea.start.depthN', { n: st.data.depth }) }}</b>
        <small>{{ t('ast.folder.text') }}</small>
        <span class="ea-ctl"><button v-if="!st.edit" class="link" type="button" @click="openPath">{{ t('shk.path.change') }}</button></span>
      </div>
      <div v-if="st.data.mode === 'sub' && st.edit" class="q-row">
        <label class="q-l" for="st-path">{{ t('ast.folder') }}</label>
        <input id="st-path" v-model.trim="st.path" class="inp mono" spellcheck="false" @keydown.enter="applyPath">
        <label class="q-l" for="st-depth">{{ t('ast.depth') }}</label>
        <input id="st-depth" v-model.number="st.depth" type="number" min="1" max="6" class="inp ea-num">
        <div class="row">
          <button class="btn primary" type="button" :disabled="st.saving || !st.path" @click="applyPath">{{ t('ast.apply') }}</button>
          <button class="btn" type="button" @click="closePath">{{ t('ds.cancel') }}</button>
        </div>
      </div>
      <template v-if="st.data.mode !== 'off'">
        <div class="srow">
          <b>{{ t('ast.stop', { n: st.data.stopAfterMin || 10 }) }}<span class="who">{{ t('settings.who.me') }}</span></b>
          <small>{{ t('ast.stop.text') }}</small>
          <button class="sw" type="button" role="switch" :aria-checked="String(st.data.stopAfterMin > 0)" :aria-label="t('ast.stop', { n: st.data.stopAfterMin || 10 })" :disabled="st.saving" @click="save({ stopAfterMin: st.data.stopAfterMin > 0 ? 0 : 10 }, 'mode')"></button>
        </div>
        <div v-if="st.data.mode === 'sub'" class="srow">
          <b>{{ t('ast.drop') }}<span class="who">{{ t('settings.who.me') }}</span></b>
          <small>{{ t('ast.drop.text') }}</small>
          <button class="sw" type="button" role="switch" :aria-checked="String(!!st.data.dropIn)" :aria-label="t('ast.drop')" :disabled="st.saving" @click="save({ dropIn: !st.data.dropIn }, 'mode')"></button>
        </div>
      </template>
      <div v-if="st.msg && st.at === 'mode'" class="ea-msg"><p v-if="st.bad" class="err" role="alert"><b>{{ st.msg }}</b></p><p v-else class="note" role="status">{{ st.msg }}</p></div>
    </div>

    <div v-if="st.data.mode !== 'off'" class="locks">
      <h4>{{ t('ast.found') }}</h4>
      <div class="stt-list">
        <div v-for="f in st.data.found" :key="f.project" class="stt-row" :class="{ on: f.running, ex: f.excluded }">
          <span class="stt-dot" aria-hidden="true"></span>
          <code class="stt-p">{{ f.project }}</code>
          <small>{{ f.excluded ? t('ast.row.excluded') : f.running ? t('ast.row.running', { port: f.port }) : t('ast.row.off') }}</small>
          <a v-if="f.running && !f.excluded" class="link" :href="url(f.port)" target="_blank" rel="noopener">{{ t('ast.row.open') }}</a>
          <button v-else-if="st.data.mode === 'sub' && !f.self" class="link" type="button" @click="toggleExclude(f.project)">{{ f.excluded ? t('ast.row.include') : t('ast.row.exclude') }}</button>
          <span v-else></span>
        </div>
        <p v-if="!st.data.found.length" class="tf-empty">{{ t('ast.found.none') }}</p>
        <p v-if="st.data.more" class="note">{{ t('ast.found.more', { n: st.data.more }) }}</p>
      </div>
      <div v-if="st.msg && st.at === 'found'" class="ea-msg"><p v-if="st.bad" class="err" role="alert"><b>{{ st.msg }}</b></p><p v-else class="note" role="status">{{ st.msg }}</p></div>
    </div>

    <div class="locks">
      <h4>{{ t('ast.w') }}</h4>
      <div class="srow">
        <b><template v-if="st.data.waechter.running">✓ {{ t('ast.w.running', { time: since(st.data.waechter.since) }) }}</template><template v-else>– {{ t('ast.w.off') }}</template>
          · {{ st.data.waechter.autostart ? t('ast.w.autostart') : t('ast.w.noAutostart') }}</b>
        <small><code>{{ st.data.file }}</code></small>
        <span class="ea-ctl">
          <template v-if="st.data.mode !== 'off' || st.data.waechter.running">
            <button v-if="st.data.waechter.running" class="btn" type="button" @click="waechter(false)">{{ t('ast.w.stop') }}</button>
            <button v-else class="btn" type="button" @click="waechter(true)">{{ t('ast.w.start') }}</button>
          </template>
        </span>
      </div>
      <div v-if="st.msg && st.at === 'w'" class="ea-msg"><p v-if="st.bad" class="err" role="alert"><b>{{ st.msg }}</b></p><p v-else class="note" role="status">{{ st.msg }}</p></div>
    </div>
  </template>`,
};
