import { ref, reactive, computed, onMounted, watch } from 'vue';
import { t, I18n } from '../core/i18n.js';
import { look, resetLook, lookFile, moveLookFile } from '../core/look.js';
import { openHere, areaHere } from '../core/areas.js';
import { companyTheme } from '../core/company-design.js';
import DesignPicker from './DesignPicker.js';
import { ownDesign } from '../core/look.js';
import { themeById } from '../core/theme.js';
import { requestedDesign } from '../core/design-workbench.js';
import ThemeBuild from './ThemeBuild.js';
import SettingsMascot from './SettingsMascot.js';
import MascotBuilder from './MascotBuilder.js';
import { mascotNow } from '../core/mascot.js';
import { inBrowser } from '../core/platform.js';

/**
 * Look controls in two sizes:
 *   quick (brush panel): language, mode, design (short), text size
 *   full  (Einstellungen › Aussehen, design standard): boxes Darstellung (mode, motion, spacing, text size),
 *         Sprache (a link to Sprachen: the app language and „+ Sprache hinzufügen“ have one place), Design
 *         (types, Feinschliff, own themes), Gespeichert in (path with Ändern, Zurücksetzen), and in the workbench's own
 *         settings the section Maskottchen (components/SettingsMascot.js, docs/maskottchen.md)
 * Everything here is personal and never committed (saving a design for the team is the exception).
 */

const SEGS_FULL = [
  { key: 'motion', label: 'look.motion', opts: [['on', 'look.motion.soft'], ['off', 'look.off']] },
  { key: 'space', label: 'look.space', opts: [['0.8', 'look.space.compact'], ['1', 'look.normal'], ['1.25', 'look.space.airy']] },
];
const MODE = { key: 'mode', label: 'look.mode', opts: [['light', 'look.mode.light'], ['dark', 'look.mode.dark'], ['system', 'look.mode.system']] };

export default {
  components: { DesignPicker, ThemeBuild, SettingsMascot, MascotBuilder },
  props: { full: Boolean },
  setup(props) {
    onMounted(() => I18n.loadAll());   // a language picked here shows at once

    // Theme bauen: { id } an own theme, { design, name, focus } a new one (ThemeLibrary, pasted JSON)
    const building = ref(null), editor = ref(null);
    watch(building, start => {
      const pane = editor.value?.$el.closest('.spane-wrap');
      if (start && pane) pane.scrollTop = 0;
    }, { flush: 'post' });
    if (props.full) watch(requestedDesign, start => {
      if (!start) return;
      building.value = start;
      requestedDesign.value = null;
    }, { immediate: true });
    function build(start) {
      if (props.full) building.value = start;
      else { requestedDesign.value = start; openHere('look'); }
    }
    function edit() {
      const def = themeById(look.design?.theme);
      build(def ? { id: def.scope + '/' + def.id } : { design: ownDesign(look.design) });
    }
    // where the look is saved: always visible, and it can be moved
    const mv = reactive({ open: false, to: '', msg: '', bad: false });
    async function move() {
      const r = await moveLookFile(mv.to.trim());
      Object.assign(mv, r.ok ? { open: false, msg: t('look.file.moved'), bad: false } : { msg: t(r.error === 'path' ? 'look.file.bad' : 'look.file.fail'), bad: true });
    }
    // Text size: 85–130 % in steps of 5, as a slider with A− / A+.
    const size = computed({
      get: () => Math.round(parseFloat(look.scale) * 100),
      set: v => { look.scale = String(Math.min(130, Math.max(85, Math.round(v / 5) * 5)) / 100); },
    });
    const langName = computed(() => (I18n.state.languages.find(l => l.code === look.lang) || {}).name || look.lang);
    // 1.49: inside trinity-internal with a company design, the design comes from the company; mode and spacing stay one's own
    const companyHere = computed(() => (areaHere() === 'internal' ? companyTheme() : null));
    const mascotHere = computed(() => areaHere() === 'workbench' && !inBrowser());
    return { mascotNow, mascotHere, t, companyHere, I18n, look, openHere, langName, resetLook, size, MODE, SEGS_FULL, edit, build, building, editor, lookFile, mv, move };
  },
  template: `
  <MascotBuilder v-if="full && mascotHere && mascotNow.builder" class="ea-sub" />
  <ThemeBuild v-else-if="full && building" ref="editor" :key="JSON.stringify(building)" class="ea-sub" :start="building" @close="building = null" />
  <template v-else-if="full">
    <p class="p ea-lead">{{ companyHere ? t('ea.look.lead.company', { name: companyHere.name }) : t('ea.look.lead') }}</p>
    <div class="locks">
      <h4>{{ t('ea.look.show') }}<span>{{ t('settings.who.me') }}</span></h4>
      <div class="srow">
        <b>{{ t(MODE.label) }}</b><small>{{ t('ea.look.mode.text') }}</small>
        <div class="seg" role="radiogroup" :aria-label="t(MODE.label)">
          <button v-for="o in MODE.opts" :key="o[0]" type="button" role="radio" :aria-checked="String(look.mode === o[0])" @click="look.mode = o[0]">{{ t(o[1]) }}</button>
        </div>
      </div>
      <div v-for="s in SEGS_FULL" :key="s.key" class="srow">
        <b>{{ t(s.label) }}</b><small>{{ t('ea.look.' + s.key + '.text') }}</small>
        <div class="seg" role="radiogroup" :aria-label="t(s.label)">
          <button v-for="o in s.opts" :key="o[0]" type="button" role="radio" :aria-checked="String(look[s.key] === o[0])" @click="look[s.key] = o[0]">{{ t(o[1]) }}</button>
        </div>
      </div>
      <div class="srow">
        <b id="size-lbl">{{ t('look.size') }}</b><small>{{ t('ea.look.size.text') }}</small>
        <span class="ea-ctl"><span class="size-row">
          <button class="icon-btn" type="button" :aria-label="t('look.size.smaller')" :title="t('look.size.smaller')" :disabled="size <= 85" @click="size = size - 5">A</button>
          <input type="range" min="85" max="130" step="5" v-model.number="size" aria-labelledby="size-lbl">
          <button class="icon-btn big" type="button" :aria-label="t('look.size.larger')" :title="t('look.size.larger')" :disabled="size >= 130" @click="size = size + 5">A</button>
          <span class="val">{{ size }} %</span>
        </span></span>
      </div>
    </div>
    <div class="locks">
      <h4>{{ t('look.lang') }}</h4>
      <div class="srow">
        <b>{{ t('ea.look.lang') }}</b><small>{{ t('ea.look.lang.text', { lang: langName }) }}</small>
        <span class="ea-ctl"><button class="link" type="button" @click="openHere('languages')">{{ t('settings.nav.languages') }} ›</button></span>
      </div>
    </div>
    <div class="locks">
      <h4>{{ t('dz.title') }}</h4>
      <div class="ea-pad">
        <DesignPicker @tune="edit" @build="build" />
      </div>
    </div>
    <div class="locks">
      <h4>{{ t('look.file') }}<span>{{ t('settings.who.me') }}</span></h4>
      <div class="srow">
        <b><code>{{ lookFile.path || '…' }}</code></b><small>{{ t('look.file.hint') }}</small>
        <span class="ea-ctl"><button v-if="!mv.open" class="link" type="button" @click="mv.open = true; mv.to = lookFile.path; mv.msg = ''">{{ t('look.file.change') }}</button></span>
      </div>
      <div v-if="mv.open" class="q-row">
        <label class="q-l" for="look-file">{{ t('ea.path.new') }}</label>
        <input id="look-file" v-model="mv.to" class="inp mono" spellcheck="false" @keydown.enter="move">
        <div class="row"><button class="btn primary" type="button" :disabled="!mv.to.trim()" @click="move">{{ t('shk.path.save') }}</button><button class="btn" type="button" @click="mv.open = false; mv.msg = ''">{{ t('ds.cancel') }}</button></div>
      </div>
      <div v-if="mv.msg || !lookFile.ok" class="ea-msg">
        <p v-if="mv.bad || !lookFile.ok" class="err" role="alert"><b>{{ mv.msg || t('look.file.fail') }}</b></p>
        <p v-else class="note" role="status">{{ mv.msg }}</p>
      </div>
      <div class="srow">
        <b>{{ t('look.reset') }}</b><small>{{ t('ea.look.reset.text') }}</small>
        <span class="ea-ctl"><button class="btn" type="button" @click="resetLook">{{ t('look.reset') }}</button></span>
      </div>
    </div>
    <!-- Maskottchen: only where it walks, in the workbench (not in the settings of internal or community, not in the browser) -->
    <template v-if="mascotHere">
      <h3 class="ea-sec-h" id="maskottchen">{{ t('settings.nav.mascot') }}</h3>
      <SettingsMascot />
    </template>
  </template>
  <div v-else class="look">
    <div class="grp"><b>{{ t('look.lang') }}</b>
      <div class="seg many" role="radiogroup" :aria-label="t('look.lang')">
        <button v-for="l in I18n.state.languages" :key="l.code" type="button" role="radio" :aria-checked="String(look.lang === l.code)" @click="look.lang = l.code">{{ l.name }}</button>
      </div>
    </div>
    <div class="grp"><b>{{ t(MODE.label) }}</b>
      <div class="seg" role="radiogroup" :aria-label="t(MODE.label)">
        <button v-for="o in MODE.opts" :key="o[0]" type="button" role="radio" :aria-checked="String(look.mode === o[0])" @click="look.mode = o[0]">{{ t(o[1]) }}</button>
      </div>
    </div>
    <div class="grp"><b>{{ t('dz.title') }}</b>
      <DesignPicker compact @tune="edit" @build="build" />
    </div>
    <div class="grp"><b id="size-lbl">{{ t('look.size') }}</b>
      <div class="size-row">
        <button class="icon-btn" type="button" :aria-label="t('look.size.smaller')" :title="t('look.size.smaller')" :disabled="size <= 85" @click="size = size - 5">A</button>
        <input type="range" min="85" max="130" step="5" v-model.number="size" aria-labelledby="size-lbl">
        <button class="icon-btn big" type="button" :aria-label="t('look.size.larger')" :title="t('look.size.larger')" :disabled="size >= 130" @click="size = size + 5">A</button>
        <span class="val">{{ size }} %</span>
      </div>
    </div>
  </div>`,
};
