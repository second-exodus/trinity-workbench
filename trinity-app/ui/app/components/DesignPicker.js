import { FONTS, FONT_LABELS, NAV } from '../core/design-parts.js';
import { reactive, computed } from 'vue';
import { t } from '../core/i18n.js';
import { Theme } from '../core/theme.js';
import { look } from '../core/look.js';
import { Design, versions, defaultColor, resolve, stringify } from '../core/design.js';
import DesignPreview from './DesignPreview.js';
import ThemeLibrary from './ThemeLibrary.js';
import { ownDesign } from '../core/look.js';

/**
 * Design-Typen: one card per type with a live preview, its versions and a colour. Clicking takes
 * it at once — the whole workbench is the preview. "Eigene" holds saved designs and the colour
 * templates from before. Below: Feinschliff and the design as JSON to copy; pasting JSON lives under
 * „+ Neues Theme“ (ThemeLibrary), one way only (design standard).
 * `compact` is the short form for the brush panel.
 */

export default {
  components: { DesignPreview, ThemeLibrary },
  props: { compact: Boolean },
  emits: ['tune', 'build'],
  setup(props, { emit }) {
    // copyText: copying failed, the JSON stands read-only to mark by hand (never the paste field: that one builds a theme)
    const ui = reactive({ copyText: '', msg: '', bad: false });
    const types = computed(() => Design.state.types.map(x => x.id));
    const fontName = key => FONT_LABELS[key] || t('dp.' + key);
    function quick(section, key, value) { look.design = ownDesign({ ...cur(), [section]: { ...cur()[section], [key]: value } }); }
    const cur = () => look.design || {};
    const verName = (type, v) => v.name || t('dz.ver.' + type + '.' + v.id);
    // a template marked "new" in themes/design/types.json shows „Neu“ on its card until that day ("new": "2026-12-31")
    const isNew = ty => { const x = Design.state.types.find(d => d.id === ty); return !!(x && x.new && Date.now() < Date.parse(x.new + 'T23:59:59')); };
    const verOf = type => (cur().type === type ? cur().version : null) || versions(type)[0]?.id;
    const colorOf = type => (cur().type === type && cur().color) || defaultColor(type, verOf(type));
    const modeOf = (type, ver) => versions(type).find(v => v.id === ver)?.mode || Theme.state.resolved;
    const specOf = type => (cur().type === type ? cur() : { type, version: verOf(type), color: colorOf(type) });

    function take(type, version, color) {
      const v = versions(type).find(x => x.id === version);
      look.design = { type, version, color: color || (cur().type === type && cur().version === version ? cur().color : undefined) || defaultColor(type, version), changes: {} };
      if (v?.mode) look.mode = v.mode;
    }
    function setColor(type, c) { if (cur().type === type) look.design = ownDesign({ ...cur(), color: c }); else take(type, verOf(type), c); }

    async function copy() {
      const text = stringify(cur(), resolveName());
      try { await navigator.clipboard.writeText(text); say(t('dz.copied')); }
      catch { ui.copyText = text; say(t('ea.dz.copyFail'), true); }
    }
    function resolveName() { const c = cur(); const v = versions(c.type).find(x => x.id === c.version); return `${t('dz.type.' + c.type)} · ${v ? verName(c.type, v) : c.version}`; }
    function say(m, bad = false) { ui.msg = m; ui.bad = bad; }

    /** The colours offered under a type: its own list (Sand: earth tones), else the general one. */
    const sugg = ty => Design.state.types.find(x => x.id === ty)?.suggest || Design.state.suggest;
    return { t, ui, say, look, types, sugg, versions, verName, isNew, verOf, colorOf, modeOf, specOf, take, setColor, copy, Design, cur, resolve, FONTS, NAV, fontName, quick };
  },
  template: `
  <div v-if="Design.state.ready" class="dzp">
    <ThemeLibrary :compact="compact" @build="x => $emit('build', x)" />
    <h4 class="design-template-title">{{ t('dp.templates') }}</h4>
    <template v-if="compact">
      <div class="tpls" role="radiogroup" :aria-label="t('dz.title')">
        <button v-for="ty in types" :key="ty" type="button" class="tpl dzp-tile" role="radio" :aria-checked="String(cur().type === ty)" @click="cur().type === ty && !cur().theme || take(ty, verOf(ty))">
          <DesignPreview :spec="specOf(ty)" :mode="modeOf(ty, verOf(ty))" />
          <span>{{ t('dz.type.' + ty) }}</span><small class="design-origin">{{ t('dp.origin.template') }}</small></button>
      </div>
      <div class="dzp-vers" role="group" :aria-label="t('dz.version')">
        <button v-for="v in versions(cur().type)" :key="v.id" type="button" :aria-pressed="String(cur().version === v.id)" @click="take(cur().type, v.id)">{{ verName(cur().type, v) }}</button>
      </div>
      <!-- Schnellwahl: je Zeile Bezeichnung links, Bedienelement rechts, alle gleich breit -->
      <div class="design-quick">
        <label class="dq-row"><span>{{ t('dz.color') }}</span><input type="color" :value="colorOf(cur().type)" @input="setColor(cur().type, $event.target.value)"></label>
        <label class="dq-row"><span>{{ t('dz.live.font.display') }}</span><select class="inp" :value="cur().font?.display || ''" @change="quick('font', 'display', $event.target.value)">
          <option value="">{{ t('dp.default') }}</option><option v-for="(_, k) in FONTS" :key="k" :value="k">{{ fontName(k) }}</option>
        </select></label>
        <label class="dq-row"><span>{{ t('dp.nav') }}</span><select class="inp" :value="cur().layout?.nav || 'left'" @change="quick('layout', 'nav', $event.target.value)">
          <option v-for="nav in NAV" :key="nav" :value="nav">{{ t('dp.' + nav) }}</option>
        </select></label>
      </div>
    </template>

    <template v-else>
      <div class="dzp-grid">
        <article v-for="ty in types" :key="ty" class="dzp-card" :aria-current="String(cur().type === ty)">
          <button class="dzp-thumb" type="button" :aria-label="t('dz.take', { name: t('dz.type.' + ty) })" @click="take(ty, verOf(ty), colorOf(ty))">
            <DesignPreview :spec="specOf(ty)" :mode="modeOf(ty, verOf(ty))" />
            <span v-if="isNew(ty)" class="dzp-new">{{ t('dz.new') }}</span>
          </button>
          <div class="dzp-body">
            <div class="row"><b>{{ t('dz.type.' + ty) }}</b></div>
            <p>{{ t('dz.type.' + ty + '.d') }}</p>
            <div class="dzp-vers" role="group" :aria-label="t('dz.version')">
              <button v-for="v in versions(ty)" :key="v.id" type="button" :aria-pressed="String(cur().type === ty && cur().version === v.id)" @click="take(ty, v.id)">{{ verName(ty, v) }}</button>
            </div>
            <div class="dzp-colors">
              <input type="color" :value="colorOf(ty)" :aria-label="t('dz.colorFor', { name: t('dz.type.' + ty) })" @input="setColor(ty, $event.target.value)">
              <button v-for="c in sugg(ty)" :key="c" class="dzp-dot" type="button" :style="{ background: c }" :aria-label="c" :aria-pressed="String(cur().type === ty && cur().color === c)" @click="setColor(ty, c)"></button>
            </div>
          </div>
          <small class="design-origin">{{ t('dp.origin.template') }}</small>
        </article>
      </div>
      <div class="dzp-acts">
        <button class="btn primary" type="button" @click="$emit('tune')">{{ t('dz.tune') }} ›</button>
        <button class="btn" type="button" @click="copy">{{ t('dz.copy') }}</button>
        <span v-if="ui.msg && !ui.bad" class="note" role="status">{{ ui.msg }}</span>
      </div>
      <p v-if="ui.msg && ui.bad" class="err" role="alert"><b>{{ ui.msg }}</b> <span>{{ t('ea.dz.copyFail.do') }}</span></p>
      <div v-if="ui.copyText" class="dzp-paste">
        <label class="lbl" for="dz-copy">{{ t('ea.dz.copyText') }}</label>
        <textarea id="dz-copy" class="tpl-json" readonly spellcheck="false" :value="ui.copyText" @focus="$event.target.select()"></textarea>
        <div class="dzp-acts"><button class="btn" type="button" @click="ui.copyText = ''; say('')">{{ t('ds.close') }}</button></div>
      </div>

    </template>
  </div>`,
};
