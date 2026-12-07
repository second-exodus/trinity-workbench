import { Icon } from './Icon.js';
import { reactive, computed, nextTick } from 'vue';
import { t } from '../core/i18n.js';
import { app, show, openSettings } from '../core/store.js';
import { load, store } from '../core/storage.js';
import { platform, platformOn } from '../core/platform.js';
import { navPages, navTree, addNavPage, addFolder, setPage, renameFolder, removeNavPage, removeFolder, movePage, moveFolder } from '../core/navpages.js';
import { useLayer } from '../core/layers.js';
import { useAnchor } from '../core/anchor.js';
import ConfirmRow from './ConfirmRow.js';
import NavPages from './NavPages.js';
import { api } from '../core/api.js';
import { changed as seitenChanged, tabOf as seiteTab } from '../core/pages.js';

/**
 * Sidebar section "Eigene Seiten" below Memory (design entwicklung/design/eigene-seiten-verwalten.html):
 * a small line, the plain word, own folders that fold like Brain and Memory, the pages, "+ Neu hinzufügen".
 * Everything happens in place: "⋯" opens a menu right below the entry (rename in place, Anpassen, move into a folder,
 * Einstellungen › Eigene Seiten, remove with a question below the entry); pages and folders move by drag and drop.
 * Brain and Memory stay untouched (Home.js).
 */
const FOLD_KEY = 'trinity-nav-fold-own';

export default {
  name: 'NavOwn',
  components: { ConfirmRow, NavPages, Icon },
  emits: ['pick'],
  directives: { focus: { mounted: el => { el.focus(); if (el.select) el.select(); } } },
  setup(props, { emit }) {
    const tree = computed(() => navTree());
    const fold = reactive({ ...(load(FOLD_KEY, {}) || {}) });
    function toggle(key) { fold[key] = !fold[key]; store(FOLD_KEY, { ...fold }); }
    const say = reactive({ key: '', msg: '' });
    const fail = (key, r) => { say.key = key; say.msg = (r && r.error) || t('nav.page.err'); };

    // "⋯": one menu open at a time; mode: menu | folders (In Ordner verschieben) | rename | ask (Entfernen)
    const more = reactive({ key: '', mode: '', name: '', busy: false });
    function openMore(key) { Object.assign(more, more.key === key && more.mode === 'menu' ? { key: '', mode: '' } : { key, mode: 'menu' }); say.key = ''; }
    const close = () => Object.assign(more, { key: '', mode: '', busy: false });
    // Esc and a click beside close the menu (core/layers.js); the focus goes back to its „⋯“
    const moreBtn = () => document.querySelector('.nav-more[aria-expanded="true"]');
    function closeMenu() { const b = moreBtn(); close(); if (b) nextTick(() => b.focus()); }
    useLayer(() => !!more.key && ['menu', 'folders'].includes(more.mode), closeMenu, { el: () => document.querySelector('.nav-omenu'), keep: [moreBtn], outside: true });
    function startRename(key, name) { Object.assign(more, { key, mode: 'rename', name }); }
    async function rename(key) {
      if (more.mode !== 'rename' || more.key !== key) return;
      const name = more.name.trim();
      close();
      if (!name) return;
      const r = key.startsWith('folder:') ? await renameFolder(key, name) : await setPage(key, { name });
      if (!r.ok) fail(key, r);
    }
    async function run(key, fn) {
      more.busy = true;
      try { const r = await fn(); if (r && r.ok === false) fail(key, r); else close(); } catch (e) { fail(key, { error: e.message }); } finally { more.busy = false; }
    }
    function adjust(key) { close(); app.pageEdit = key; emit('pick', key); }
    function inSettings(key) { close(); app.pagesOpen = key; openSettings('pages'); }
    const intoFolder = (key, folder) => run(key, () => movePage(key, { folder }));
    async function remove(key, withPages) {
      await run(key, () => (key.startsWith('folder:') ? removeFolder(key, withPages) : removeNavPage(key)));
      if (app.homeTab.startsWith('page:') && !tree.value.folders.some(f => f.pages.some(x => x.key === app.homeTab)) && !tree.value.loose.some(x => x.key === app.homeTab)) app.homeTab = 'overview';
    }

    // drag and drop: a page before another page or into a folder (its head) or out of every folder (the word "Eigene Seiten");
    // a folder before another folder
    const drag = reactive({ key: '', over: '', into: '' });
    function dragStart(e, key) { drag.key = key; e.dataTransfer.effectAllowed = 'move'; try { e.dataTransfer.setData('text/plain', key); } catch { /* old browsers */ } }
    function dragEnd() { Object.assign(drag, { key: '', over: '', into: '' }); }
    const isFolder = k => k.startsWith('folder:');
    function overPage(key) { if (!drag.key || drag.key === key || isFolder(drag.key)) return; drag.over = key; drag.into = ''; }
    function overFolder(key) {
      if (!drag.key || drag.key === key) return;
      if (isFolder(drag.key)) { drag.over = key; drag.into = ''; } else { drag.into = key; drag.over = ''; }
    }
    function overLoose() { if (drag.key && !isFolder(drag.key)) { drag.into = 'loose'; drag.over = ''; } }
    async function drop(target, kind) {
      const key = drag.key;
      dragEnd();
      if (!key || key === target) return;
      let r;
      if (isFolder(key)) { if (kind !== 'folder') return; r = await moveFolder(key, target); }
      else if (kind === 'folder') r = await movePage(key, { folder: target.split(':').slice(2).join(':') });
      else if (kind === 'loose') r = await movePage(key, { folder: '' });
      else { const tgt = [...tree.value.loose, ...tree.value.folders.flatMap(f => f.pages)].find(x => x.key === target); r = await movePage(key, { folder: (tgt && tgt.p.folder) || '', before: target }); }
      if (r && !r.ok) fail(key, r);
    }

    // "+ Neu hinzufügen": first Seite › or Ordner; Seite › then Mit Trinity bauen, Textseite, Datenbank, Blockseite or Aus trinity-internal.
    // The menu sits next to the sidebar (fixed: the list of the sidebar scrolls and would cut it off), at the height of
    // its button and along with it when the list scrolls (core/anchor.js); on a phone it lies in the list (app.css).
    const add = reactive({ open: false, step: 'choose', name: '', wish: '', scope: 'team', folder: '', busy: false, msg: '', top: 0, left: 0 });
    let addBtn = null;
    function openAdd(e, folder = '') {
      addBtn = (e && e.currentTarget) || null;
      Object.assign(add, { open: !add.open || !!folder, step: folder ? 'page' : 'choose', name: '', wish: '', scope: 'team', folder, msg: '' });
    }
    const beside = (el, r) => { const a = el && el.closest ? el.closest('aside') : null, s = a ? a.getBoundingClientRect() : r; return { left: s.left, right: s.right - 2, top: r.top - 4, bottom: r.bottom }; };
    useAnchor(() => add.open, { anchor: () => addBtn || { left: 0, right: 260, top: 120, bottom: 120 }, pop: () => document.querySelector('.nav-addmenu'), side: 'beside', width: 270, rect: beside,
      set: p => Object.assign(add, { top: p.top, left: p.left }), close: () => { add.open = false; } });
    function openAddIn(key) {
      close();
      const f = key.split(':');
      const btn = document.querySelector('[data-trinity="nav.add"]');
      openAdd(btn ? { currentTarget: btn } : null, f.slice(2).join(':'));
      add.scope = f[1];
    }
    async function create() {
      const name = add.name.trim();
      if (!name || add.busy) return;
      add.busy = true; add.msg = '';
      try {
        // a text page (T-DX9D): Team = in the project (git), Nur ich = only on this machine
        // Mit Trinity bauen (Seiten mit KI): a text page, opened with the AI modal and the wish already sent
        if (add.step === 'ai') {
          const s = await api.seiteNew('', name, add.scope === 'me' ? 'local' : 'git');
          if (s && s.ok === false) { add.msg = t('sv.err.' + (s.error || 'x'), { e: s.error || '' }); return; }
          app.pageAiWish = { id: s.id, wish: add.wish.trim() };
          add.open = false; emit('pick', seiteTab(s.id)); seitenChanged(); return;
        }
        if (add.step === 'text' || add.step === 'db') {
          const where = add.scope === 'me' ? 'local' : 'git';
          const s = add.step === 'db' ? await api.dbNew('', name, where) : await api.seiteNew('', name, where);
          if (s && s.ok === false) { add.msg = t('sv.err.' + (s.error || 'x'), { e: s.error || '' }); return; }
          add.open = false; emit('pick', seiteTab(s.id)); seitenChanged(); return;   // open first, the tree follows
        }
        const r = add.step === 'folder' ? await addFolder(name, add.scope) : await addNavPage('own', name, add.scope, add.folder);
        if (!r.ok) add.msg = r.error || t('nav.page.err');
        else { add.open = false; if (r.key.startsWith('page:')) emit('pick', r.key); }
      } catch (e) { add.msg = e.message; } finally { add.busy = false; }
    }
    function fromInternal() {
      if (!platformOn()) { add.msg = t('nav.page.internal.off'); return; }
      Object.assign(platform, { navTo: 'own', kind: 'pages', tab: 'discover', item: '', take: '' });
      add.open = false;
      show('platform');
    }
    useLayer(() => add.open, () => { add.open = false; }, { el: () => document.querySelector('.nav-addmenu'), keep: [() => document.querySelector('[data-trinity="nav.add"]')], outside: true });
    const folderName = id => { for (const s of ['team', 'me']) { const f = (navPages.folders[s] || []).find(x => x.id === id); if (f) return f.name; } return ''; };
    return { t, app, tree, fold, toggle, say, more, openMore, close, startRename, rename, adjust, inSettings, intoFolder, remove, drag, dragStart, dragEnd, overPage, overFolder, overLoose, drop, add, openAdd, openAddIn, create, fromInternal, folderName, emit };
  },
  template: `
  <div class="nav-line" aria-hidden="true"></div>
  <span class="nav-ownlbl" :title="t('nav.page.own')" :class="{ 'nav-target': drag.into === 'loose' }" @dragover.prevent="overLoose" @drop.prevent="drop('', 'loose')"><span class="design-nav-label">{{ t('nav.page.own') }}</span></span>

  <template v-for="x in tree.loose" :key="x.key">
    <div class="nav-orow" :class="{ 'nav-dropline': drag.over === x.key, 'nav-ghost': drag.key === x.key }" draggable="true" @dragstart="dragStart($event, x.key)" @dragend="dragEnd" @dragover.prevent="overPage(x.key)" @drop.prevent="drop(x.key, 'page')">
      <div v-if="more.key === x.key && more.mode === 'rename'" class="nav-oren sub"><input class="inp" v-model="more.name" v-focus :aria-label="t('nav.page.name')" @keydown.enter.prevent="rename(x.key)" @keydown.esc="close" @blur="rename(x.key)"></div>
      <a v-else href="#" class="sub nav-own" :data-trinity="'nav.' + x.key" :class="{ on: app.homeTab === x.key }" :title="x.p.name" @click.prevent="emit('pick', x.key)"><Icon class="design-nav-icon" name="nav-pages" /><span class="design-nav-label">{{ x.p.name }}</span><small v-if="x.scope === 'me'">{{ t('ov.onlyme') }}</small></a>
      <button type="button" class="nav-more" :aria-label="t('nav.more', { name: x.p.name })" :aria-expanded="String(more.key === x.key && more.mode !== 'rename')" @click="openMore(x.key)">⋯</button>
    </div>
    <div v-if="more.key === x.key && ['menu', 'folders'].includes(more.mode)" class="nav-omenu" role="menu">
      <template v-if="more.mode === 'menu'">
        <button type="button" role="menuitem" @click="startRename(x.key, x.p.name)">{{ t('nav.more.rename') }}</button>
        <button type="button" role="menuitem" @click="adjust(x.key)">{{ t('ov.edit') }}</button>
        <button v-if="tree.folders.length" type="button" role="menuitem" @click="more.mode = 'folders'">{{ t('nav.more.folder') }} ›</button>
        <button type="button" role="menuitem" @click="inSettings(x.key)">{{ t('nav.more.settings') }} ›</button>
        <hr>
        <button type="button" role="menuitem" class="nav-orm" @click="more.mode = 'ask'">{{ t('nav.more.remove') }}</button>
      </template>
      <template v-else-if="more.mode === 'folders'">
        <button type="button" role="menuitem" @click="more.mode = 'menu'">‹ {{ t('nav.back') }}</button>
        <hr>
        <button v-for="f in tree.folders" :key="f.key" type="button" role="menuitem" :disabled="more.busy" @click="intoFolder(x.key, f.f.id)">{{ f.f.name }}</button>
        <button type="button" role="menuitem" disabled>{{ t('nav.folder.none') }} ✓</button>
      </template>
    </div>
    <ConfirmRow v-if="more.key === x.key && more.mode === 'ask'" class="ue-navask" :question="t('nav.page.ask', { name: x.p.name }) + ' ' + (x.scope === 'team' ? t('nav.page.ask.team') : t('nav.page.ask.me'))" :busy="more.busy" @yes="remove(x.key)" @no="close" />
    <p v-if="say.key === x.key" class="err nav-osay" role="alert">{{ say.msg }}</p>
  </template>

  <!-- text pages with sub-pages (T-DX9D, components/NavPages.js) -->
  <NavPages @pick="emit('pick', $event)" />

  <template v-for="fo in tree.folders" :key="fo.key">
    <div class="nav-orow" :class="{ 'nav-dropline': drag.over === fo.key, 'nav-target': drag.into === fo.key, 'nav-ghost': drag.key === fo.key }"
      draggable="true" @dragstart="dragStart($event, fo.key)" @dragend="dragEnd" @dragover.prevent="overFolder(fo.key)" @drop.prevent="drop(fo.key, 'folder')">
      <div v-if="more.key === fo.key && more.mode === 'rename'" class="nav-oren"><input class="inp" v-model="more.name" v-focus :aria-label="t('nav.folder.name')" @keydown.enter.prevent="rename(fo.key)" @keydown.esc="close" @blur="rename(fo.key)"></div>
      <button v-else type="button" class="nav-grp nav-ofold" :data-trinity="'nav.' + fo.key" :aria-expanded="String(!fold[fo.key])" :title="fo.f.name" @click="toggle(fo.key)"><i aria-hidden="true">{{ fold[fo.key] ? '▸' : '▾' }}</i><Icon class="design-nav-icon" name="projects" /><span class="design-nav-label">{{ fo.f.name }}</span><small v-if="fo.scope === 'me'">{{ t('ov.onlyme') }}</small></button>
      <button type="button" class="nav-more" :aria-label="t('nav.more', { name: fo.f.name })" :aria-expanded="String(more.key === fo.key && more.mode === 'menu')" @click="openMore(fo.key)">⋯</button>
    </div>
    <div v-if="more.key === fo.key && more.mode === 'menu'" class="nav-omenu" role="menu">
      <button type="button" role="menuitem" @click="startRename(fo.key, fo.f.name)">{{ t('nav.more.rename') }}</button>
      <button type="button" role="menuitem" @click="openAddIn(fo.key)">{{ t('nav.folder.addhere') }}</button>
      <button type="button" role="menuitem" @click="inSettings(fo.key)">{{ t('nav.more.settings') }} ›</button>
      <hr>
      <button type="button" role="menuitem" class="nav-orm" @click="more.mode = 'ask'">{{ t('nav.more.remove') }}</button>
    </div>
    <ConfirmRow v-if="more.key === fo.key && more.mode === 'ask'" class="ue-navask" :question="t('nav.folder.ask', { name: fo.f.name }) + (fo.pages.length ? ' ' + t('nav.folder.ask.pages', { n: fo.pages.length }) : '')" :busy="more.busy"
      :yes="fo.pages.length ? t('nav.folder.with') : ''" :third="fo.pages.length ? t('nav.folder.keep') : ''" @yes="remove(fo.key, !!fo.pages.length)" @third="remove(fo.key, false)" @no="close" />
    <p v-if="say.key === fo.key" class="err nav-osay" role="alert">{{ say.msg }}</p>
    <template v-if="!fold[fo.key]">
      <small v-if="!fo.pages.length" class="nav-oempty" @dragover.prevent="overFolder(fo.key)" @drop.prevent="drop(fo.key, 'folder')">{{ t('nav.folder.empty') }}</small>
      <template v-for="x in fo.pages" :key="x.key">
        <div class="nav-orow" :class="{ 'nav-dropline': drag.over === x.key, 'nav-ghost': drag.key === x.key }" draggable="true" @dragstart="dragStart($event, x.key)" @dragend="dragEnd" @dragover.prevent="overPage(x.key)" @drop.prevent="drop(x.key, 'page')">
          <div v-if="more.key === x.key && more.mode === 'rename'" class="nav-oren sub"><input class="inp" v-model="more.name" v-focus :aria-label="t('nav.page.name')" @keydown.enter.prevent="rename(x.key)" @keydown.esc="close" @blur="rename(x.key)"></div>
          <a v-else href="#" class="sub nav-own" :data-trinity="'nav.' + x.key" :class="{ on: app.homeTab === x.key }" :title="x.p.name" @click.prevent="emit('pick', x.key)"><Icon class="design-nav-icon" name="nav-pages" /><span class="design-nav-label">{{ x.p.name }}</span><small v-if="x.scope === 'me'">{{ t('ov.onlyme') }}</small></a>
          <button type="button" class="nav-more" :aria-label="t('nav.more', { name: x.p.name })" :aria-expanded="String(more.key === x.key && more.mode !== 'rename')" @click="openMore(x.key)">⋯</button>
        </div>
        <div v-if="more.key === x.key && ['menu', 'folders'].includes(more.mode)" class="nav-omenu" role="menu">
          <template v-if="more.mode === 'menu'">
            <button type="button" role="menuitem" @click="startRename(x.key, x.p.name)">{{ t('nav.more.rename') }}</button>
            <button type="button" role="menuitem" @click="adjust(x.key)">{{ t('ov.edit') }}</button>
            <button type="button" role="menuitem" @click="more.mode = 'folders'">{{ t('nav.more.folder') }} ›</button>
            <button type="button" role="menuitem" @click="inSettings(x.key)">{{ t('nav.more.settings') }} ›</button>
            <hr>
            <button type="button" role="menuitem" class="nav-orm" @click="more.mode = 'ask'">{{ t('nav.more.remove') }}</button>
          </template>
          <template v-else-if="more.mode === 'folders'">
            <button type="button" role="menuitem" @click="more.mode = 'menu'">‹ {{ t('nav.back') }}</button>
            <hr>
            <button v-for="f in tree.folders" :key="f.key" type="button" role="menuitem" :disabled="more.busy" @click="intoFolder(x.key, f.f.id)">{{ f.f.name }}{{ x.p.folder === f.f.id ? ' ✓' : '' }}</button>
            <button type="button" role="menuitem" :disabled="more.busy" @click="intoFolder(x.key, '')">{{ t('nav.folder.none') }}{{ !x.p.folder ? ' ✓' : '' }}</button>
          </template>
        </div>
        <ConfirmRow v-if="more.key === x.key && more.mode === 'ask'" class="ue-navask" :question="t('nav.page.ask', { name: x.p.name }) + ' ' + (x.scope === 'team' ? t('nav.page.ask.team') : t('nav.page.ask.me'))" :busy="more.busy" @yes="remove(x.key)" @no="close" />
        <p v-if="say.key === x.key" class="err nav-osay" role="alert">{{ say.msg }}</p>
      </template>
    </template>
  </template>

  <div class="nav-addwrap">
    <button type="button" class="nav-add" data-trinity="nav.add" :aria-expanded="String(add.open)" :title="t('nav.new')" @click="openAdd($event)"><Icon class="design-nav-icon" name="add" /><span class="design-nav-label">{{ t('nav.new') }}</span></button>
    <div v-if="add.open" class="nav-addmenu" :style="{ top: add.top + 'px', left: add.left + 'px' }" role="group" :aria-label="t('nav.new')">
      <template v-if="add.step === 'choose'">
        <button type="button" @click="add.step = 'page'"><b>{{ t('nav.new.page') }} ›</b><small>{{ t('nav.new.page.say') }}</small></button>
        <button type="button" @click="add.step = 'folder'"><b>{{ t('nav.new.folder') }}</b><small>{{ t('nav.new.folder.say') }}</small></button>
      </template>
      <template v-else-if="add.step === 'page'">
        <button v-if="!add.folder" type="button" class="nav-addback" @click="add.step = 'choose'">‹ {{ t('nav.back') }}</button>
        <small v-else class="nav-addin">{{ t('nav.folder.in', { name: folderName(add.folder) }) }}</small>
        <button v-if="!add.folder" type="button" data-trinity="nav.add.ai" @click="add.step = 'ai'"><b>✦ {{ t('nav.page.ai') }}</b><small>{{ t('nav.page.ai.say') }}</small></button>
        <button v-if="!add.folder" type="button" @click="add.step = 'text'"><b>{{ t('sv.new') }}</b><small>{{ t('sv.new.say') }}</small></button>
        <button v-if="!add.folder" type="button" @click="add.step = 'db'"><b>{{ t('db.newpage') }}</b><small>{{ t('db.newpage.say') }}</small></button>
        <button type="button" @click="add.step = 'empty'"><b>{{ t('nav.page.empty') }}</b><small>{{ t('nav.page.empty.say') }}</small></button>
        <button v-if="!add.folder" type="button" @click="fromInternal"><b>{{ t('nav.page.internal') }}</b><small>{{ t('nav.page.internal.say') }}</small></button>
      </template>
      <form v-else class="nav-addform" @submit.prevent="create">
        <label class="field"><span>{{ add.step === 'folder' ? t('nav.folder.name') : t('nav.page.name') }}</span><input v-model="add.name" class="inp" v-focus></label>
        <label v-if="add.step === 'ai'" class="field"><span>{{ t('nav.page.wish') }}</span><textarea v-model="add.wish" class="inp nav-wish" rows="4" :placeholder="t('nav.page.wish.ph')" @keydown.ctrl.enter.prevent="create"></textarea></label>
        <span class="seg" role="radiogroup" :aria-label="t('nav.page.for')"><button type="button" role="radio" :aria-checked="String(add.scope === 'team')" @click="add.scope = 'team'">{{ t('ue.scope.team') }}</button><button type="button" role="radio" :aria-checked="String(add.scope === 'me')" @click="add.scope = 'me'">{{ t('ue.scope.me') }}</button></span>
        <span class="nav-addacts"><button type="button" class="btn" @click="add.open = false">{{ t('pfs.cancel') }}</button><button type="submit" class="btn primary" :disabled="!add.name.trim() || add.busy">{{ add.step === 'ai' ? t('nav.page.ai.go') : t('nav.page.create') }}</button></span>
      </form>
      <p v-if="add.msg" class="err" role="alert">{{ add.msg }}</p>
    </div>
  </div>`,
};
