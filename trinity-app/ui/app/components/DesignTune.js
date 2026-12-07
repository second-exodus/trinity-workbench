import { reactive, computed } from 'vue';
import { t } from '../core/i18n.js';
import { Theme } from '../core/theme.js';
import { look, ownDesign } from '../core/look.js';
import { ROLES, SCALES, STEPS, ELEMENTS, MATERIALS, HOVERS, RADII, SHADOW_KINDS, BG_KINDS, HARMONIES, MOTION, MODES, Design, resolve, template, versions, colour, paletteOf, inMode } from '../core/design.js';
import DesignPreview from './DesignPreview.js';
import PageHead from './PageHead.js';
import { ELEMENT_FONT_OPTIONS, ELEMENT_FONTS } from '../data/design-targets.js';

/**
 * Feinschliff: everything of the chosen design, starting from its version. Left what to set
 * (Grundlage, then the 14 element types), in the middle its properties, on the right a workbench
 * to click into. Every change goes to H.design.changes, and a value equal to the version's
 * is taken out again, so the JSON stays short. The real workbench changes along — it is the
 * preview too. Saving writes a theme file with the design (me: this machine, team: committed).
 */

const clone = o => JSON.parse(JSON.stringify(o));
const BASICS = [['_color', ['color', 'harm', 'recipe', 'roles']], ['_bg', ['bg']], ['_mat', ['mats']], ['_form', ['look']], ['_motion', ['motion']]];
const MAT_KNOBS = [['blur', 0, 40, 'px'], ['op', 5, 95, '%'], ['sat', 100, 220, '%'], ['edge', 0, 100, '%'], ['grain', 0, 100, '%'], ['tint', 0, 60, '%']];
const slug = s => String(s).toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'design';

export default {
  components: { DesignPreview, PageHead },
  // holder: whose design is tuned ({ design }); without one the person's look. embedded: inside Theme bauen (no head, preview
  // or save of its own, the page around it has those)
  props: { holder: { type: Object, default: null }, embedded: Boolean, element: String, write: Function },
  emits: ['close'],
  setup(props) {
    const H = props.holder || look;
    // a change by hand to the look: it is no longer the own theme it came from
    const put = d => { if (props.write) props.write(d); else H.design = H === look ? ownDesign(d) : d; };
    const ui = reactive({ sel: props.element || '_color', open: null, mat: 'frost', mode: Theme.state.resolved, name: '', scope: 'me', msg: '', bad: false });
    const cfg = computed(() => resolve(H.design));
    const tpl = computed(() => template(H.design));
    const sc = computed(() => paletteOf(cfg.value));
    const changes = () => H.design.changes || {};
    const get = (o, path) => path.reduce((x, k) => (x == null ? x : x[k]), o);
    const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
    const changed = path => get(H.design.changes || {}, path) !== undefined;
    const anyChanged = keys => keys.some(k => k === 'color' ? false : changed([k]));

    /** Set a value; equal to the version's → removed, so only real changes are kept. */
    function set(path, v) {
      const ch = clone(changes());
      if (same(get(tpl.value, path), v)) {
        const stack = [ch]; let o = ch;
        for (const k of path.slice(0, -1)) { o = o?.[k]; stack.push(o); }
        if (o) delete o[path.at(-1)];
        for (let i = path.length - 2; i >= 0; i--) { const parent = stack[i], child = parent?.[path[i]]; if (child && typeof child === 'object' && !Object.keys(child).length) delete parent[path[i]]; }
      } else {
        let o = ch; for (const k of path.slice(0, -1)) o = o[k] = (o[k] && typeof o[k] === 'object') ? o[k] : {};
        o[path.at(-1)] = v;
      }
      put({ ...H.design, changes: ch });
    }
    function reset(keys) { const ch = clone(changes()); for (const k of keys) delete ch[k]; put({ ...H.design, changes: ch }); ui.open = null; }
    function resetEl(id) { const ch = clone(changes()); if (ch.el) { delete ch.el[id]; if (!Object.keys(ch.el).length) delete ch.el; } put({ ...H.design, changes: ch }); ui.open = null; }
    const elChanged = id => changed(['el', id]);
    // a colour the element has for one mode only (el.<type>.light / .dark) is shown and changed in the mode one sees:
    // the preview's, or the workbench's own when tuning inside it (embedded)
    const seenMode = () => (props.embedded ? Theme.state.resolved : ui.mode);
    const elementProps = computed(() => {
      const properties = inMode(cfg.value.el[ui.sel], seenMode());
      return ELEMENT_FONTS.includes(ui.sel) ? { ...properties, font: properties.font || 'inherit' } : properties;
    });
    const ownInMode = p => typeof cfg.value.el[ui.sel]?.[seenMode()]?.[p] === 'string';
    const elPath = p => ownInMode(p) ? ['el', ui.sel, seenMode(), p] : ['el', ui.sel, p];
    const pick = (p, v) => set(elPath(p), v);

    const verName = () => { const v = versions(H.design.type).find(x => x.id === H.design.version); return v ? (v.name || t('dz.ver.' + H.design.type + '.' + v.id)) : H.design.version; };
    const swatch = w => colour(w, ui.mode === Theme.state.resolved ? ui.mode : ui.mode, cfg.value, sc.value);
    const words = w => (w === 'none' ? t('dz.none') : ROLES.includes(w) ? t('dz.role.' + w) : /^(accent|tint|second|gray)./.test(w) ? t('dz.scale.' + w.split('.')[0]) + ' ' + w.split('.')[1] : w);
    const used = pred => { const out = []; for (const [, id] of ELEMENTS) for (const m of MODES) for (const [p, v] of Object.entries(inMode(cfg.value.el[id], m))) if (pred(p, v)) out.push(t('dz.el.' + id)); return [...new Set(out)]; };
    const toggle = key => { ui.open = ui.open === key ? null : key; };

    // „Nur für dich“ = this machine; „Projekt“ = in the repo, one commit (design standard C: the area as .seg)
    async function save(scope = ui.scope) {
      const name = ui.name.trim() || `${t('dz.type.' + H.design.type)} · ${verName()}`;
      let id = slug(name), n = 2;
      while (Theme.state.themes[id] && !Theme.state.themes[id].design) id = slug(name) + '-' + n++;
      try {
        const r = await Theme.save(id, { name, design: clone(H.design) }, scope);
        if (r && r.ok === false) throw new Error(r.error);
        ui.msg = t(scope === 'team' ? 'ea.dz.saved.project' : 'ea.dz.saved.me', { name }); ui.bad = false;
      } catch { ui.msg = t('ea.saveFail'); ui.bad = true; }
    }

    return { t, ui, look, cfg, tpl, sc, BASICS, ELEMENTS, ROLES, SCALES, STEPS, MATERIALS, HOVERS, RADII, SHADOW_KINDS, BG_KINDS, HARMONIES, MOTION, MAT_KNOBS,
      get, changed, anyChanged, set, reset, resetEl, elChanged, verName, swatch, words, used, toggle, save, Design, Theme, H, put, elementProps, elPath, pick, ELEMENT_FONT_OPTIONS };
  },
  template: `
  <div class="dzt" :class="{ emb: embedded, 'dzt-inline': element }">
    <PageHead v-if="!embedded" :title="t('dz.tune') + ' · ' + t('dz.type.' + H.design.type) + ' · ' + verName()" :text="t('dz.tune.hint')" :back="t('settings.nav.look')" @back="$emit('close')">
      <template #actions><button class="btn" type="button" :disabled="!Object.keys(H.design.changes || {}).length" @click="put({ ...H.design, changes: {} })">{{ t('dz.resetAll') }}</button></template>
    </PageHead>

    <div class="dzt-grid">
      <nav v-if="!element" class="dzt-list" :aria-label="t('dz.tune')">
        <span class="gh">{{ t('dz.grp.basics') }}</span>
        <button v-for="b in BASICS" :key="b[0]" type="button" :aria-current="String(ui.sel === b[0])" @click="ui.sel = b[0]; ui.open = null">{{ t('dz.basic.' + b[0].slice(1)) }}<i v-if="anyChanged(b[1])" class="dzt-dot"></i></button>
        <template v-for="(e, i) in ELEMENTS" :key="e[1]">
          <span v-if="i === 0 || ELEMENTS[i - 1][0] !== e[0]" class="gh">{{ t('dz.grp.' + e[0]) }}</span>
          <button type="button" :aria-current="String(ui.sel === e[1])" @click="ui.sel = e[1]; ui.open = null">{{ t('dz.el.' + e[1]) }}<i v-if="elChanged(e[1])" class="dzt-dot"></i></button>
        </template>
      </nav>

      <div class="dzt-props" aria-live="polite">
        <!-- Farbe & Rollen -->
        <template v-if="ui.sel === '_color'">
          <div class="dzt-ph"><div class="row"><b>{{ t('dz.basic.color') }}</b><button v-if="anyChanged(['harm', 'recipe', 'roles'])" class="linkbtn" type="button" @click="reset(['harm', 'recipe', 'roles'])">{{ t('dz.resetPart') }}</button></div><span class="note">{{ cfg.theme ? t('dz.color.fromTheme') : t('dz.color.hint') }}</span></div>
          <div class="dzt-row"><div class="dzt-rh"><span>{{ t('dz.color') }}</span><input type="color" :value="cfg.color" @input="put({ ...H.design, color: $event.target.value })"></div></div>
          <div class="dzt-row"><div class="dzt-rh"><span>{{ t('dz.harm') }}<i v-if="changed(['harm'])" class="dzt-dot"></i></span>
            <select :value="cfg.harm" @change="set(['harm'], $event.target.value)"><option v-for="h in HARMONIES" :key="h" :value="h">{{ t('dz.harm.' + h) }}</option></select></div></div>
          <div v-if="!cfg.theme" class="dzt-row"><div class="dzt-rh"><span>{{ t('dz.tint') }}<i v-if="changed(['recipe', 'tint'])" class="dzt-dot"></i></span>
            <span class="dzt-rng"><input type="range" min="0" max="200" step="5" :value="Math.round(cfg.recipe.tint * 100)" @input="set(['recipe', 'tint'], +$event.target.value / 100)"><output>{{ Math.round(cfg.recipe.tint * 100) }} %</output></span></div></div>
          <div v-for="r in ROLES" :key="r" class="dzt-row">
            <div class="dzt-rh"><span>{{ t('dz.role.' + r) }}<i v-if="changed(['roles', r])" class="dzt-dot"></i></span>
              <button class="cval" type="button" :aria-expanded="String(ui.open === 'r:' + r)" @click="toggle('r:' + r)"><s :style="{ background: 'var(--' + r + ')' }"></s><span>{{ cfg.roles[r] ? words(cfg.roles[r]) : t('dz.computed') }}</span></button></div>
            <small class="note">{{ used((p, v) => v === r).join(', ') || t('dz.unused') }}</small>
            <div v-if="ui.open === 'r:' + r" class="dzt-pick">
              <span class="lbl">{{ t('dz.palette') }}</span>
              <div class="dzt-steps"><div v-for="s in SCALES" :key="s"><span>{{ t('dz.scale.' + s) }}</span><button v-for="(st, i) in STEPS" :key="st" type="button" :aria-label="t('dz.scale.' + s) + ' ' + st" :aria-pressed="String(cfg.roles[r] === s + '.' + st)" :style="{ background: sc[s][i] }" @click="set(['roles', r], s + '.' + st); ui.open = null"></button></div></div>
              <label class="dzt-own">{{ t('dz.own') }} <input type="color" :value="/^#/.test(cfg.roles[r] || '') ? cfg.roles[r] : sc.gray[5]" @input="set(['roles', r], $event.target.value)"></label>
              <button v-if="cfg.roles[r]" class="linkbtn" type="button" @click="set(['roles', r], undefined); ui.open = null">{{ t('dz.computedBack') }}</button>
            </div>
          </div>
        </template>

        <!-- Hintergrund -->
        <template v-else-if="ui.sel === '_bg'">
          <div class="dzt-ph"><div class="row"><b>{{ t('dz.basic.bg') }}</b><button v-if="anyChanged(['bg'])" class="linkbtn" type="button" @click="reset(['bg'])">{{ t('dz.resetPart') }}</button></div><span class="note">{{ t('dz.bg.hint') }}</span></div>
          <div class="dzt-row"><div class="dzt-rh"><span>{{ t('dz.bg.kind') }}<i v-if="changed(['bg', 'kind'])" class="dzt-dot"></i></span><select :value="cfg.bg.kind" @change="set(['bg', 'kind'], $event.target.value)"><option v-for="k in BG_KINDS" :key="k" :value="k">{{ t('dz.bg.' + k) }}</option></select></div></div>
          <div v-if="['dots', 'grid', 'lines'].includes(cfg.bg.kind)" class="dzt-row"><div class="dzt-rh"><span>{{ t('dz.bg.size') }}</span><span class="dzt-rng"><input type="range" min="8" max="48" :value="cfg.bg.size" @input="set(['bg', 'size'], +$event.target.value)"><output>{{ cfg.bg.size }} px</output></span></div></div>
          <div v-if="cfg.bg.kind !== 'none'" class="dzt-row"><div class="dzt-rh"><span>{{ t('dz.bg.str') }}</span><span class="dzt-rng"><input type="range" min="4" max="90" :value="cfg.bg.str" @input="set(['bg', 'str'], +$event.target.value)"><output>{{ cfg.bg.str }} %</output></span></div></div>
          <div v-if="['dots', 'grid', 'lines'].includes(cfg.bg.kind)" class="dzt-row"><div class="dzt-rh"><span>{{ t('dz.bg.color') }}</span><select :value="cfg.bg.color" @change="set(['bg', 'color'], $event.target.value)"><option v-for="c in ['text', 'accent', 'lead']" :key="c" :value="c">{{ t('dz.role.' + c) }}</option></select></div></div>
          <div class="dzt-row"><div class="dzt-rh"><span>{{ t('dz.bg.grainOver') }}<i v-if="changed(['bg', 'grain'])" class="dzt-dot"></i></span><span class="dzt-rng"><input type="range" min="0" max="60" :value="cfg.bg.grain || 0" @input="set(['bg', 'grain'], +$event.target.value)"><output>{{ cfg.bg.grain || 0 }} %</output></span></div></div>
          <div v-if="cfg.bg.kind === 'aurora'" class="dzt-row"><div class="dzt-rh"><span>{{ t('dz.bg.anim') }}</span><button class="sw" type="button" role="switch" :aria-checked="String(!!cfg.bg.anim)" :aria-label="t('dz.bg.anim')" @click="set(['bg', 'anim'], !cfg.bg.anim)"></button></div></div>
        </template>

        <!-- Material -->
        <template v-else-if="ui.sel === '_mat'">
          <div class="dzt-ph"><div class="row"><b>{{ t('dz.basic.mat') }}</b><button v-if="anyChanged(['mats'])" class="linkbtn" type="button" @click="reset(['mats'])">{{ t('dz.resetPart') }}</button></div><span class="note">{{ t('dz.mat.hint') }}</span></div>
          <div class="dzt-row"><div class="dzt-rh"><span>{{ t('dz.mat.edit') }}</span><select v-model="ui.mat"><option v-for="m in MATERIALS.slice(1)" :key="m" :value="m">{{ t('dz.mat.' + m) }}</option></select></div>
            <small class="note">{{ used((p, v) => p === 'material' && v === ui.mat).join(', ') || t('dz.mat.unused') }}</small></div>
          <div v-for="k in MAT_KNOBS" :key="k[0]" class="dzt-row"><div class="dzt-rh"><span>{{ t('dz.mat.' + k[0]) }}<i v-if="changed(['mats', ui.mat, k[0]])" class="dzt-dot"></i></span>
            <span class="dzt-rng"><input type="range" :min="k[1]" :max="k[2]" :value="cfg.mats[ui.mat][k[0]]" @input="set(['mats', ui.mat, k[0]], +$event.target.value)"><output>{{ cfg.mats[ui.mat][k[0]] }} {{ k[3] }}</output></span></div></div>
        </template>

        <!-- Form & Schatten -->
        <template v-else-if="ui.sel === '_form'">
          <div class="dzt-ph"><div class="row"><b>{{ t('dz.basic.form') }}</b><button v-if="anyChanged(['look'])" class="linkbtn" type="button" @click="reset(['look'])">{{ t('dz.resetPart') }}</button></div><span class="note">{{ t('dz.form.hint') }}</span></div>
          <div class="dzt-row"><div class="dzt-rh"><span>{{ t('dz.form.rad') }}<i v-if="changed(['look', 'rad'])" class="dzt-dot"></i></span><span class="dzt-rng"><input type="range" min="0" max="24" :value="cfg.look.rad" @input="set(['look', 'rad'], +$event.target.value)"><output>{{ cfg.look.rad }} px</output></span></div></div>
          <div class="dzt-row"><div class="dzt-rh"><span>{{ t('dz.form.bw') }}<i v-if="changed(['look', 'bw'])" class="dzt-dot"></i></span><span class="dzt-rng"><input type="range" min="0" max="3" step="0.5" :value="cfg.look.bw" @input="set(['look', 'bw'], +$event.target.value)"><output>{{ cfg.look.bw }} px</output></span></div></div>
          <div class="dzt-row"><div class="dzt-rh"><span>{{ t('dz.form.sh') }}<i v-if="changed(['look', 'sh'])" class="dzt-dot"></i></span><select :value="cfg.look.sh" @change="set(['look', 'sh'], $event.target.value)"><option v-for="k in SHADOW_KINDS" :key="k" :value="k">{{ t('dz.sh.' + k) }}</option></select></div></div>
          <div class="dzt-row"><div class="dzt-rh"><span>{{ t('dz.form.font') }}<i v-if="changed(['look', 'font'])" class="dzt-dot"></i></span><select :value="cfg.look.font" @change="set(['look', 'font'], $event.target.value)"><option v-for="f in Object.keys(Design.state.fonts)" :key="f" :value="f">{{ t('dz.font.' + f) }}</option></select></div></div>
        </template>

        <!-- Bewegung -->
        <template v-else-if="ui.sel === '_motion'">
          <div class="dzt-ph"><div class="row"><b>{{ t('dz.basic.motion') }}</b><button v-if="anyChanged(['motion'])" class="linkbtn" type="button" @click="reset(['motion'])">{{ t('dz.resetPart') }}</button></div><span class="note">{{ t('dz.motion.hint') }}</span></div>
          <div v-for="k in ['level', 'curve', 'page']" :key="k" class="dzt-row"><div class="dzt-rh"><span>{{ t('dz.motion.' + k) }}<i v-if="changed(['motion', k])" class="dzt-dot"></i></span><select :value="cfg.motion[k]" @change="set(['motion', k], $event.target.value)"><option v-for="o in MOTION[k]" :key="o" :value="o">{{ t('dz.motion.' + k + '.' + o) }}</option></select></div></div>
          <div v-for="k in ['stagger', 'follow']" :key="k" class="dzt-row"><div class="dzt-rh"><span>{{ t('dz.motion.' + k) }}<i v-if="changed(['motion', k])" class="dzt-dot"></i></span><button class="sw" type="button" role="switch" :aria-checked="String(!!cfg.motion[k])" :aria-label="t('dz.motion.' + k)" @click="set(['motion', k], !cfg.motion[k])"></button></div></div>
        </template>

        <!-- one element type -->
        <template v-else>
          <div class="dzt-ph"><div class="row"><b>{{ t('dz.el.' + ui.sel) }}</b><button v-if="elChanged(ui.sel)" class="linkbtn" type="button" @click="resetEl(ui.sel)">{{ t('dz.resetPart') }}</button></div><span class="note">{{ element ? t('dz.live.all.' + element) : t('dz.el.hint') }}</span></div>
          <div v-for="(v, p) in elementProps" :key="p" class="dzt-row">
            <div class="dzt-rh"><span>{{ t(p === 'font' ? 'dz.form.font' : 'dz.p.' + p) }}<i v-if="changed(elPath(p))" class="dzt-dot"></i></span>
              <select v-if="p === 'radius'" :value="v" @change="set(['el', ui.sel, p], $event.target.value)"><option v-for="o in RADII" :key="o" :value="o">{{ t('dz.rad.' + o) }}</option></select>
              <select v-else-if="p === 'shadow'" :value="v" @change="set(['el', ui.sel, p], +$event.target.value)"><option v-for="n in 6" :key="n" :value="n - 1">{{ t('dz.shadow.' + (n - 1)) }}</option></select>
              <select v-else-if="p === 'material'" :value="v" @change="set(['el', ui.sel, p], $event.target.value)"><option v-for="o in MATERIALS" :key="o" :value="o">{{ t('dz.mat.' + o) }}</option></select>
              <select v-else-if="p === 'hover'" :value="v" @change="set(['el', ui.sel, p], $event.target.value)"><option v-for="o in HOVERS" :key="o" :value="o">{{ t('dz.hover.' + o) }}</option></select>
              <select v-else-if="p === 'font'" :value="v" @change="set(['el', ui.sel, p], $event.target.value === 'inherit' ? undefined : $event.target.value)"><option v-for="o in ELEMENT_FONT_OPTIONS" :key="o" :value="o">{{ t('dz.live.font.' + o) }}</option></select>
              <button v-else class="cval" type="button" :aria-expanded="String(ui.open === p)" @click="toggle(p)"><s :class="{ none: v === 'none' }" :style="v === 'none' ? {} : { background: swatch(v) }"></s><span>{{ words(v) }}</span></button>
            </div>
            <small v-if="p === 'material' && v !== 'none' && cfg.bg.kind === 'none'" class="note">{{ t('dz.mat.needsBg') }}</small>
            <div v-if="ui.open === p" class="dzt-pick">
              <span class="lbl">{{ t('dz.roles') }}</span>
              <div class="dzt-roles">
                <button v-for="r in ROLES" :key="r" type="button" :aria-pressed="String(v === r)" @click="pick(p, r); ui.open = null"><s :style="{ background: 'var(--' + r + ')' }"></s><span>{{ t('dz.role.' + r) }}</span></button>
                <button type="button" :aria-pressed="String(v === 'none')" @click="pick(p, 'none'); ui.open = null"><s class="none"></s><span>{{ t('dz.none') }}</span></button>
              </div>
              <span class="lbl">{{ t('dz.palette') }}</span>
              <div class="dzt-steps"><div v-for="s in SCALES" :key="s"><span>{{ t('dz.scale.' + s) }}</span><button v-for="(st, i) in STEPS" :key="st" type="button" :aria-label="t('dz.scale.' + s) + ' ' + st" :aria-pressed="String(v === s + '.' + st)" :style="{ background: sc[s][i] }" @click="pick(p, s + '.' + st); ui.open = null"></button></div></div>
              <label class="dzt-own">{{ t('dz.own') }} <input type="color" :value="/^#/.test(v) ? v : sc.gray[5]" @input="pick(p, $event.target.value)"> <span>{{ t('dz.own.hint') }}</span></label>
            </div>
          </div>
        </template>
      </div>

      <div v-if="!embedded" class="dzt-pv">
        <div class="dzp-acts"><span class="seg" role="group" :aria-label="t('dz.preview')"><button type="button" :aria-pressed="String(ui.mode === 'light')" @click="ui.mode = 'light'">{{ t('look.mode.light') }}</button><button type="button" :aria-pressed="String(ui.mode === 'dark')" @click="ui.mode = 'dark'">{{ t('look.mode.dark') }}</button></span><span class="note">{{ t('dz.preview.hint') }}</span></div>
        <DesignPreview pickable :spec="H.design" :mode="ui.mode" big :sel="ui.sel" @pick="id => { ui.sel = id; ui.open = null }" />
      </div>
    </div>

    <div v-if="!embedded" class="locks">
      <h4>{{ t('ea.dz.saveAs') }}<span>{{ t('ea.dz.saveAs.hint') }}</span></h4>
      <div class="q-row"><label class="q-l" for="dz-name">{{ t('dz.save.name') }}</label>
        <input id="dz-name" v-model="ui.name" class="inp" type="text" autocomplete="off" :placeholder="t('dz.type.' + H.design.type) + ' · ' + verName()"></div>
      <div class="srow">
        <b>{{ t('thb.for') }}</b>
        <small>{{ t('ea.scope.text') }}</small>
        <div class="seg" role="radiogroup" :aria-label="t('thb.for')">
          <button type="button" role="radio" :aria-checked="String(ui.scope === 'me')" @click="ui.scope = 'me'">{{ t('settings.who.me') }}</button>
          <button type="button" role="radio" :aria-checked="String(ui.scope === 'team')" @click="ui.scope = 'team'">{{ t('settings.who.project') }}</button>
        </div>
      </div>
      <div class="q-row">
        <div class="row"><button class="btn primary" type="button" @click="save()">{{ t('dz.save') }}</button></div>
        <p v-if="ui.msg && ui.bad" class="err" role="alert"><b>{{ ui.msg }}</b> <span>{{ t('ea.saveFail.do') }}</span></p>
        <p v-else-if="ui.msg" class="note" role="status">{{ ui.msg }}</p>
      </div>
    </div>
  </div>`,
};
