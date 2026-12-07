import { reactive, onMounted } from 'vue';
import { t } from '../core/i18n.js';
import { api } from '../core/api.js';
import { takeLook } from '../core/rough-paint.js';

/**
 * Einstellungen › Trinity › Zeichenbrett: where the drawing board (DrawBoard.js) saves a drawing by default —
 * the folder, the file name, the shapes as .json next to it, close after saving; how the board draws (Strich: Skizze or
 * Sauber, core/rough-paint.js) and Trinity's colour on it. The person's own
 * (~/.trinity/draw.json, engine/lib/draw-file.js); the board's path field starts with it and can be changed each time.
 */
export default {
  setup() {
    // edit: the path field that is open ('folder' | 'name'), its value in val (design standard C: Pfad-Feld)
    const st = reactive({ ready: false, fail: false, s: {}, d: {}, where: '', file: '', msg: '', bad: false, edit: '', val: '' });
    function take(r) { takeLook(r.settings); st.s = { ...r.settings }; st.d = r.defaults || {}; st.where = r.where || ''; st.file = r.file || ''; st.ready = true; }
    async function load() { st.fail = false; try { take(await api.draw()); } catch { st.fail = true; } }
    onMounted(load);
    async function save(part) {
      try { take(await api.drawSave({ ...st.s, ...part })); st.bad = false; st.msg = t('drs.saved'); return true; }
      catch { st.bad = true; st.msg = t('drs.err'); return false; }
    }
    function openPath(k) { st.edit = k; st.val = st.s[k] || ''; st.msg = ''; }
    async function applyPath() { if (await save({ [st.edit]: st.val.trim() || st.d[st.edit] })) st.edit = ''; }
    const reset = k => save({ [k]: st.d[k] });
    const COLORS = ['accent', 'text', 'wire-1', 'wire-2', 'wire-3', 'wire-4', 'wire-5'];
    const colorLabel = (c, i) => (c === 'accent' ? t('drs.color.accent') : c === 'text' ? t('draw.color.text') : t('draw.color.n', { n: i - 1 }));
    return { t, st, load, save, reset, openPath, applyPath, COLORS, colorLabel };
  },
  template: `
  <div v-if="st.ready" class="locks" data-trinity="settings.draw">
    <h4>{{ t('ea.drs.box') }}<span>{{ t('settings.who.me') }}</span></h4>
    <template v-for="k in ['folder', 'name']" :key="k">
      <div class="srow">
        <b><code>{{ st.s[k] }}</code></b>
        <small>{{ t('drs.' + k) }}<template v-if="k === 'folder'"> · {{ t('ea.drs.now', { where: st.where }) }}</template></small>
        <span class="ea-ctl"><button v-if="st.edit !== k" class="link" type="button" @click="openPath(k)">{{ t('shk.path.change') }}</button></span>
      </div>
      <div v-if="st.edit === k" class="q-row">
        <label class="q-l" :for="'drs-' + k">{{ t('drs.' + k) }}</label>
        <input :id="'drs-' + k" v-model="st.val" class="inp mono" spellcheck="false" :placeholder="st.d[k]" @keydown.enter="applyPath">
        <small class="hintline">{{ k === 'folder' ? t('drs.folder.hint', { where: st.where }) : t('drs.name.hint') }}</small>
        <div class="row">
          <button class="btn primary" type="button" @click="applyPath">{{ t('shk.path.save') }}</button>
          <button class="btn" type="button" @click="st.edit = ''">{{ t('ds.cancel') }}</button>
          <button v-if="st.val !== st.d[k]" class="link" type="button" @click="st.val = st.d[k]">{{ t('drs.reset') }}</button>
        </div>
      </div>
    </template>
    <div class="srow">
      <b>{{ t('drs.stroke') }}</b><small>{{ t('drs.stroke.hint') }}</small>
      <span class="seg" role="radiogroup" :aria-label="t('drs.stroke')"><button v-for="k in ['sketch', 'clean']" :key="k" type="button" role="radio" :aria-checked="String(st.s.stroke === k)" @click="save({ stroke: k })">{{ t('drs.stroke.' + k) }}</button></span>
    </div>
    <div class="srow">
      <b>{{ t('drs.color') }}</b><small>{{ t('drs.color.hint') }}</small>
      <span class="ea-ctl"><span class="drw-colors" role="radiogroup" :aria-label="t('drs.color')"><button v-for="(c, i) in COLORS" :key="c" class="drw-dot" type="button" role="radio" :aria-checked="String(st.s.color === c)" :aria-label="colorLabel(c, i)" :title="colorLabel(c, i)" :style="{ '--dot': 'var(--' + c + ')' }" @click="save({ color: c })"></button></span></span>
    </div>
    <div class="srow">
      <b>{{ t('drs.json') }}</b><small>{{ t('drs.json.hint') }}</small>
      <button class="sw" type="button" role="switch" :aria-checked="String(!!st.s.json)" :aria-label="t('drs.json')" @click="save({ json: !st.s.json })"></button>
    </div>
    <div class="srow">
      <b>{{ t('drs.close') }}</b><small></small>
      <button class="sw" type="button" role="switch" :aria-checked="String(!!st.s.close)" :aria-label="t('drs.close')" @click="save({ close: !st.s.close })"></button>
    </div>
    <div class="srow">
      <b><code>{{ st.file }}</code></b><small>{{ t('ea.drs.file') }}</small>
    </div>
    <div v-if="st.msg" class="ea-msg"><p v-if="st.bad" class="err" role="alert"><b>{{ st.msg }}</b></p><p v-else class="note" role="status">{{ st.msg }}</p></div>
  </div>
  <div v-else-if="st.fail" class="ea-err">
    <p class="err" role="alert"><b>{{ t('drs.err') }}</b> <span>{{ t('ea.loadFail.do') }}</span></p>
    <button class="btn" type="button" @click="load">{{ t('ea.retry') }}</button>
  </div>
  <p v-else class="tf-empty" role="status" aria-busy="true">{{ t('ds.loading') }}</p>`,
};
