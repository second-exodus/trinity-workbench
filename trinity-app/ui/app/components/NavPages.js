import { Icon } from './Icon.js';
import { reactive, computed, onMounted } from 'vue';
import { t } from '../core/i18n.js';
import { api } from '../core/api.js';
import { app } from '../core/store.js';
import { load, store } from '../core/storage.js';
import { onLive } from '../core/live.js';
import { useLayer } from '../core/layers.js';
import { seiten, loadSeiten, changed, tabOf, idOfTab } from '../core/pages.js';
import ConfirmRow from './ConfirmRow.js';

/**
 * The text pages in the sidebar under „Eigene Seiten“ (T-DX9D step 2): a tree, sub-pages indented and foldable like
 * Brain and Memory. „⋯“: Unterseite, Umbenennen, Entfernen — in place, as in NavOwn. A page only on this machine says so.
 * Where a page lives is changed on the page itself (components/PageView.js). Drag a page onto a sibling to put it
 * before that one (one commit for the new order, engine/lib/pages.js reorder); across parents it does not move.
 */
const FOLD_KEY = 'trinity-seiten-fold';

export default {
  name: 'NavPages',
  components: { Icon, ConfirmRow },
  directives: { focus: { mounted: el => el.focus() } },
  emits: ['pick'],
  setup(props, { emit }) {
    const fold = reactive({ ...(load(FOLD_KEY, {}) || {}) });
    const toggle = id => { fold[id] = !fold[id]; store(FOLD_KEY, { ...fold }); };
    // the tree as rows; a folded page hides its sub-pages
    const rows = computed(() => {
      const out = [];
      const walk = (list, depth, parent) => { for (const s of list) { out.push({ s, depth, parent, kids: (s.children || []).length, sibs: list.map(x => x.id) }); if (!fold[s.id]) walk(s.children || [], depth + 1, s.id); } };
      walk(seiten.tree, 0, '');
      return out;
    });
    const open = computed(() => idOfTab(app.homeTab));
    const m = reactive({ id: '', mode: '', name: '', busy: false, msg: '' });
    const close = () => Object.assign(m, { id: '', mode: '', name: '', busy: false, msg: '' });
    function more(id) { Object.assign(m, m.id === id && m.mode === 'menu' ? { id: '', mode: '' } : { id, mode: 'menu', msg: '' }); }
    useLayer(() => m.mode === 'menu', close, { el: () => document.querySelector('.nsv-menu'), outside: true });
    function start(mode, s) { Object.assign(m, { mode, name: mode === 'rename' ? s.title : '' }); }
    async function run(fn) {
      m.busy = true; m.msg = '';
      try { const r = await fn(); if (r && r.ok === false) { m.msg = t('sv.err.' + (r.error || 'x'), { e: r.error || '' }); return null; } return r; }
      catch (e) { m.msg = e.message || '?'; return null; } finally { m.busy = false; }
    }
    async function addSub(s) {
      const title = m.name.trim(); if (!title) return;
      const r = await run(() => api.seiteNew(s.id, title, ''));
      if (r) { fold[s.id] = false; store(FOLD_KEY, { ...fold }); close(); emit('pick', tabOf(r.id)); changed(); }
    }
    async function rename(s) {
      const title = m.name.trim(); if (!title || title === s.title) { close(); return; }
      if (await run(() => api.seiteSave(s.id, title))) { close(); await changed(); }
    }
    async function remove(s) {
      if (await run(() => api.seiteRemove(s.id))) {
        if (open.value === s.id || open.value.startsWith(s.id + '/')) app.homeTab = 'overview';
        close(); await changed();
      }
    }
    // drag and drop among siblings
    const drag = reactive({ id: '', sibs: [], over: '' });
    function dragStart(e, r) { Object.assign(drag, { id: r.s.id, sibs: r.sibs, over: '' }); try { e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', r.s.id); } catch { /* old browsers */ } }
    function dragOver(r) { if (drag.id && drag.id !== r.s.id && drag.sibs.includes(r.s.id)) drag.over = r.s.id; }
    function dragEnd() { Object.assign(drag, { id: '', sibs: [], over: '' }); }
    async function drop(r) {
      const from = drag.id, to = r.s.id, sibs = drag.sibs; dragEnd();
      if (!from || from === to || !sibs.includes(to)) return;
      const ids = sibs.filter(id => id !== from); ids.splice(ids.indexOf(to), 0, from);
      const res = await run(() => api.seiteReorder(ids));
      if (res) changed(); else Object.assign(m, { id: from });
    }
    onMounted(() => { if (!seiten.loaded) loadSeiten(); });
    onLive(() => loadSeiten());
    return { drag, dragStart, dragOver, dragEnd, drop, t, seiten, rows, fold, toggle, open, m, more, close, start, addSub, rename, remove, emit, tabOf };
  },
  template: `
  <template v-for="r in rows" :key="r.s.id">
    <div class="nav-orow nsv-row" :class="{ 'nav-dropline': drag.over === r.s.id, 'nav-ghost': drag.id === r.s.id }" :style="{ '--nsv-depth': r.depth }" draggable="true"
      @dragstart="dragStart($event, r)" @dragend="dragEnd" @dragover.prevent="dragOver(r)" @drop.prevent="drop(r)">
      <button v-if="r.kids" type="button" class="nsv-tw" :aria-expanded="String(!fold[r.s.id])" :aria-label="t(fold[r.s.id] ? 'sv.unfold' : 'sv.fold', { name: r.s.title })" @click="toggle(r.s.id)">{{ fold[r.s.id] ? '▸' : '▾' }}</button>
      <i v-else class="nsv-tw" aria-hidden="true"></i>
      <form v-if="m.id === r.s.id && m.mode === 'rename'" class="nsv-form" @submit.prevent="rename(r.s)">
        <input v-model="m.name" class="inp" :aria-label="t('nav.more.rename')" v-focus @keydown.esc="close" @blur="rename(r.s)">
      </form>
      <a v-else href="#" class="sub nav-own nsv-a" :data-trinity="'nav.seite:' + r.s.id" :class="{ on: open === r.s.id }" @click.prevent="emit('pick', tabOf(r.s.id))"><span class="nsv-iw"><Icon name="pages" class="nsv-ico" /></span><span class="nsv-t">{{ r.s.title }}</span><small v-if="r.s.where === 'local'">{{ t('sv.onlyhere') }}</small><small v-else-if="r.s.where === 'internal'" :class="{ 'nsv-off': r.s.offline }">{{ t(r.s.offline ? 'sv.offline.short' : 'sv.oninternal') }}</small></a>
      <button type="button" class="nav-more" :aria-label="t('nav.more', { name: r.s.title })" :aria-expanded="String(m.id === r.s.id && m.mode === 'menu')" @click="more(r.s.id)">⋯</button>
    </div>
    <div v-if="m.id === r.s.id && m.mode === 'menu'" class="nav-omenu nsv-menu" role="menu">
      <button type="button" role="menuitem" @click="start('sub', r.s)">{{ t('sv.sub.add') }}</button>
      <button type="button" role="menuitem" @click="start('rename', r.s)">{{ t('nav.more.rename') }}</button>
      <hr>
      <button type="button" role="menuitem" class="nav-orm" @click="start('ask', r.s)">{{ t('nav.more.remove') }}</button>
    </div>
    <form v-if="m.id === r.s.id && m.mode === 'sub'" class="nsv-form nsv-subform" :style="{ '--nsv-depth': r.depth + 1 }" @submit.prevent="addSub(r.s)">
      <input v-model="m.name" class="inp" :placeholder="t('sv.sub.name')" :aria-label="t('sv.sub.name')" v-focus @keydown.esc="close">
      <span class="nsv-acts"><button type="button" class="btn sm" @click="close">{{ t('pfs.cancel') }}</button><button type="submit" class="btn sm primary" :disabled="!m.name.trim() || m.busy">{{ t('nav.page.create') }}</button></span>
    </form>
    <ConfirmRow v-if="m.id === r.s.id && m.mode === 'ask'" class="ue-navask" :question="t(r.kids ? 'sv.remove.askKids' : 'sv.remove.ask', { name: r.s.title, n: r.kids })" :busy="m.busy" @yes="remove(r.s)" @no="close" />
    <p v-if="m.id === r.s.id && m.msg" class="err nav-osay" role="alert">{{ m.msg }}</p>
  </template>`,
};
