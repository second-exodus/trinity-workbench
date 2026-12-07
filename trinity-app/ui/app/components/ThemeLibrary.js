import { reactive, computed, ref, watch, nextTick, onMounted, onBeforeUnmount } from 'vue';
import { t } from '../core/i18n.js';
import { Theme, themeById, specOfTheme, designKey } from '../core/theme.js';
import { look, useTheme, ownDesign } from '../core/look.js';
import { Design, parse, stringify } from '../core/design.js';
import DesignPreview from './DesignPreview.js';
import ConfirmRow from './ConfirmRow.js';
import { useLayer } from '../core/layers.js';

/**
 * Eigene Themes (design entwicklung/design/theme-bauen.html, part 1), below the design types in Einstellungen › Aussehen:
 * one card per own theme (a theme file with a design: ~/.trinity/themes or the project's, engine/lib/themes.js), a click
 * takes it; ⋯ opens Bearbeiten, Duplizieren, Ins Projekt / Nur für dich, JSON kopieren, Entfernen (asks in the menu). „+ Neues Theme“ asks
 * what it starts from: my look now, a design type, a description for Trinity, or pasted JSON — then Theme bauen opens
 * (emit 'build' with { id } or { design, name, focus }).
 * `compact`: the brush panel, only the names to take.
 */
const clone = o => JSON.parse(JSON.stringify(o));
const slug = s => String(s).toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'theme';

export default {
  components: { DesignPreview, ConfirmRow },
  props: { compact: Boolean },
  emits: ['build'],
  setup(props, { emit }) {
    const ui = reactive({ menu: '', add: false, paste: false, text: '', msg: '', bad: false, sure: '' });
    const list = computed(() => Object.entries(Theme.state.themes).filter(([, d]) => !d.builtin)
      .map(([id, d]) => ({ id, name: d.name, scope: d.scope || 'me', design: { ...specOfTheme(d), theme: id }, modes: d.modes || ['light', 'dark'] }))
      .sort((a, b) => a.name.localeCompare(b.name)));
    const inUse = id => look.design && designKey(themeById(look.design.theme)?.scope, themeById(look.design.theme)?.id) === id;
    const active = computed(() => list.value.find(x => inUse(x.id)));
    const from = x => t('thb.from', { type: t('dz.type.' + x.design.type) });
    const modesText = x => t('thb.modes.' + (x.modes.length === 2 ? 'both' : x.modes[0]));
    const modeOf = x => (x.modes.length === 1 ? x.modes[0] : Theme.state.resolved);
    function say(m, bad = false) { ui.msg = m; ui.bad = bad; }
    function close() { ui.menu = ''; ui.add = false; ui.sure = ''; }
    const outside = e => { if (!e.target.closest || !e.target.closest('.thl-pop, .thl-more, .thl-addc')) close(); };
    onMounted(() => document.addEventListener('click', outside, true));
    onBeforeUnmount(() => document.removeEventListener('click', outside, true));
    // Esc closes the open menu (core/layers.js; the click beside it stays the handler above)
    useLayer(() => !!(ui.menu || ui.add), close);
    // an open menu may hang below the page end: scroll it into sight (the .locks box lets it out, app.css)
    const root = ref(null);
    watch(() => ui.menu || ui.add, on => on && nextTick(() => {
      const pop = root.value && root.value.querySelector('.thl-pop');
      if (pop && pop.scrollIntoView) pop.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    }));

    function take(x) { useTheme(x.id); say(''); }
    // the four beginnings
    function start(how) {
      close();
      if (how === 'look') emit('build', { design: { type: 'calm', version: 'trinity', changes: {} }, name: '' });
      else if (how === 'type') emit('build', { design: { type: 'calm', version: 'trinity', changes: {} }, name: '', focus: 'type' });
      else if (how === 'chat') emit('build', { design: ownDesign(clone(look.design)), name: '', focus: 'chat' });
      else { ui.paste = true; ui.text = ''; say(''); }
    }
    function pasted() {
      let name = '';
      try { name = String(JSON.parse(ui.text).name || ''); } catch { /* parse says it */ }
      const d = parse(ui.text.trim());
      if (!d) return say(t('dz.paste.bad'), true);
      if (d.type !== 'own' && !Design.state.types.some(x => x.id === d.type)) return say(t('dz.paste.unknown', { type: d.type }), true);
      ui.paste = false;
      emit('build', { design: { ...d, changes: d.changes || {} }, name: name.slice(0, 40) });
    }
    // ⋯
    async function duplicate(x) {
      close();
      const name = t('thb.copy', { name: x.name }).slice(0, 40);
      let id = slug(name), n = 2; while (themeById(id)) id = slug(name) + '-' + n++;
      const def = clone(Theme.state.themes[x.id]); delete def.id; delete def.scope;
      const r = await Theme.save(id, { ...def, name }, x.scope, Theme.state.themes[x.id]).catch(() => ({ ok: false }));
      say(r && r.ok === false ? t('dz.saved.fail') : t('thb.copied.done', { name }), r && r.ok === false);
    }
    async function share(x) { await move(x, true); }
    // 1.49: the company design (scope company) is read only here; Übernehmen makes it an own design „Für mich“ to change
    async function takeOver(x) {
      close();
      const def = clone(Theme.state.themes[x.id]); delete def.id; delete def.scope; delete def.hash; delete def.updated;
      let id = slug(x.name), n = 2; while (themeById('me/' + id)) id = slug(x.name) + '-' + n++;
      const r = await Theme.save(id, { ...def, name: x.name }, 'me', Theme.state.themes[x.id]).catch(() => ({ ok: false }));
      if (r && r.ok) useTheme(designKey('me', id));
      say(r && r.ok === false ? t('dz.saved.fail') : t('fd.taken', { name: x.name }), r && r.ok === false);
    }
    async function move(x, keep = false) {
      close();
      const to = x.scope === 'team' ? 'me' : 'team', def = clone(Theme.state.themes[x.id]); delete def.id; delete def.scope;
      const current = Theme.state.themes[x.id];
      if (Theme.state.themes[designKey(to, current.id)]) return say(t('dz.saved.fail'), true);
      const r = await Theme.save(current.id, def, to, current).catch(() => ({ ok: false }));
      const active = inUse(x.id);
      if (r.ok && !r.error && !keep) await Theme.remove(x.id);
      if (r.ok && active) useTheme(designKey(to, current.id));
      say(r && r.ok === false ? t('dz.saved.fail') : t(to === 'team' ? 'ea.thb.moved.project' : 'thb.moved.me', { name: x.name }), r && r.ok === false);
    }
    async function copy(x) {
      close();
      try { await navigator.clipboard.writeText(stringify(x.design, x.name)); say(t('dz.copied')); } catch { say(t('dz.copyFail'), true); }
    }
    async function remove(x) {
      close();
      const active = inUse(x.id);
      const r = await Theme.remove(x.id).catch(() => ({ ok: false }));
      if (r && r.ok === false) return say(t('ea.thb.removeFail'), true);
      if (active) look.design = { type: 'calm', version: 'trinity', changes: {} };
      say(t('ea.thb.removed', { name: x.name }));
    }
    return { t, ui, root, list, active, inUse, modeOf, from, modesText, take, start, pasted, duplicate, move, share, takeOver, copy, remove, close, emit };
  },
  template: `
  <div v-if="compact" class="thl">
    <div class="thl-head"><b>{{ t('thb.lib') }}</b></div>
    <div v-if="list.length" class="tpls" role="radiogroup" :aria-label="t('thb.lib')">
      <button v-for="x in list" :key="x.id" type="button" class="tpl dzp-tile" role="radio" :aria-checked="String(inUse(x.id))" @click="take(x)">
        <DesignPreview :spec="x.design" :mode="modeOf(x)" />
        <span class="design-name" :title="x.name">{{ x.name }}</span><small class="design-origin">{{ t('dp.origin.' + x.scope) }}</small>
      </button>
    </div>
    <button class="btn" type="button" @click="start('look')">+ {{ t('dp.ownNew') }}</button>
  </div>
  <div v-else ref="root" class="thl" data-trinity="theme.library">
    <div class="thl-head"><b>{{ t('thb.lib') }}</b></div>
    <div class="thl-grid">
      <article v-for="x in list" :key="x.id" class="dzp-card thl-card" :aria-current="String(inUse(x.id))">
        <button class="dzp-thumb" type="button" :aria-label="t('dz.take', { name: x.name })" @click="take(x)"><DesignPreview :spec="x.design" :mode="modeOf(x)" /></button>
        <div class="thl-body">
          <div class="row"><b>{{ x.name }}</b><button class="thl-more" type="button" :aria-label="t('thb.more', { name: x.name })" :aria-expanded="String(ui.menu === x.id)" @click="ui.menu = ui.menu === x.id ? '' : x.id; ui.add = false; ui.sure = ''">⋯</button></div>
          <div class="row"><small>{{ from(x) }} · {{ modesText(x) }}</small><small class="design-origin">{{ t('dp.origin.' + x.scope) }}</small></div>
        </div>
        <div v-if="ui.menu === x.id && x.scope === 'company'" class="thl-pop" role="menu" :aria-label="t('thb.more', { name: x.name })">
          <button type="button" role="menuitem" data-trinity="theme.company.take" @click="takeOver(x)">{{ t('fd.take') }}<small>{{ t('fd.take.d') }}</small></button>
          <button type="button" role="menuitem" @click="copy(x)">{{ t('thb.m.json') }}<small>{{ t('thb.m.json.d') }}</small></button>
        </div>
        <div v-else-if="ui.menu === x.id" class="thl-pop" role="menu" :aria-label="t('thb.more', { name: x.name })">
          <button type="button" role="menuitem" @click="close(); emit('build', { id: x.id })">{{ t('thb.m.edit') }}<small>{{ t('thb.m.edit.d') }}</small></button>
          <button type="button" role="menuitem" @click="duplicate(x)">{{ t('thb.m.dup') }}<small>{{ t('thb.m.dup.d', { name: t('thb.copy', { name: x.name }) }) }}</small></button>
          <button type="button" role="menuitem" @click="move(x)">{{ t(x.scope === 'team' ? 'ea.thb.toMe' : 'ea.thb.toProject') }}<small>{{ t(x.scope === 'team' ? 'thb.m.toMe.d' : 'thb.m.toTeam.d') }}</small></button>
          <button type="button" role="menuitem" @click="copy(x)">{{ t('thb.m.json') }}<small>{{ t('thb.m.json.d') }}</small></button>
          <button v-if="ui.sure !== x.id" type="button" role="menuitem" @click="ui.sure = x.id">{{ t('ds.delete') }}<small>{{ t('thb.m.del.d') }}</small></button>
          <ConfirmRow v-else @yes="remove(x)" @no="ui.sure = ''" />
        </div>
      </article>
      <div class="thl-addw">
        <button class="thl-addc" type="button" :aria-expanded="String(ui.add)" @click="ui.add = !ui.add; ui.menu = ''" data-trinity="theme.new"><b>+ {{ t('thb.new') }}</b><span>{{ t('thb.new.d') }}</span></button>
        <div v-if="ui.add" class="thl-pop" role="menu" :aria-label="t('thb.new')">
          <span class="thl-cap">{{ t('thb.new.q') }}</span>
          <button type="button" role="menuitem" @click="start('look')">{{ t('dp.blank') }}</button>
          <button type="button" role="menuitem" @click="start('type')">{{ t('thb.n.type') }}<small>{{ t('thb.n.type.d') }}</small></button>
          <button type="button" role="menuitem" @click="start('chat')">{{ t('thb.n.chat') }}<small>{{ t('thb.n.chat.d') }}</small></button>
          <button type="button" role="menuitem" @click="start('json')">{{ t('thb.n.json') }}<small>{{ t('thb.n.json.d') }}</small></button>
        </div>
      </div>
    </div>
    <div v-if="active && active.scope === 'company'" class="dzp-acts">
      <button class="btn primary" type="button" @click="takeOver(active)">{{ t('fd.take') }}</button>
      <button class="btn" type="button" @click="copy(active)">{{ t('dz.copy') }}</button>
    </div>
    <div v-else-if="active" class="dzp-acts">
      <button class="btn primary" type="button" @click="emit('build', { id: active.id })">{{ t('dz.tune') }} ›</button>
      <button v-if="active.scope === 'me'" class="btn" type="button" @click="share(active)">{{ t('dp.share') }}</button>
      <button class="btn" type="button" @click="copy(active)">{{ t('dz.copy') }}</button>
    </div>
    <div v-if="ui.paste" class="dzp-paste">
      <label class="lbl" for="thl-paste">{{ t('thb.paste.label') }}</label>
      <textarea id="thl-paste" v-model="ui.text" class="tpl-json" spellcheck="false" :placeholder="t('dz.paste.ph')"></textarea>
      <div class="dzp-acts"><button class="btn primary" type="button" :disabled="!ui.text.trim()" @click="pasted">{{ t('thb.paste.go') }}</button><button class="btn" type="button" @click="ui.paste = false">{{ t('tpl.cancel') }}</button></div>
    </div>
    <p v-if="ui.msg && ui.bad" class="err" role="alert"><b>{{ ui.msg }}</b></p>
    <p v-else class="note" role="status">{{ ui.msg }}</p>
  </div>`,
};
