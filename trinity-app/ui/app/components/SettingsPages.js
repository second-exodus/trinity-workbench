import { reactive, computed, onMounted } from 'vue';
import { t } from '../core/i18n.js';
import { useUnsaved } from '../core/leave.js';
import ConfirmRow from './ConfirmRow.js';
import StateLine from './StateLine.js';
import { app, show } from '../core/store.js';
import { platform, platformOn } from '../core/platform.js';
import { navPages, loadNavPages, navTree, addNavPage, addFolder, setPage, setScope, renameFolder, removeNavPage, removeFolder, movePage, moveFolder } from '../core/navpages.js';

/**
 * Einstellungen › Projekt › Eigene Seiten (design entwicklung/design/eigene-seiten-verwalten.html):
 * every own page and own folder in one list, grouped by folder, like Skills or MCP-Server.
 * Per page: Für · Wo · Blöcke · Herkunft; "Einstellen" unfolds name, Wo, Ordner, Für; "Seite entfernen" asks in the row.
 * Design standard A–D: every folder is a box (.locks > h4, folds with core/fold.js), then „Ohne Ordner“ and the pages of the
 * Übersicht; Entfernen asks in the row (ConfirmRow, a folder with pages: „Mit Inhalt entfernen · Nur Ordner · Abbrechen“).
 * Order by drag and drop at the grip ⠿, also from folder to folder. The blocks change on the page itself ("Anpassen").
 * Same data as the sidebar (core/navpages.js, components/NavOwn.js).
 */
export default {
  name: 'SettingsPages',
  components: { ConfirmRow, StateLine },
  directives: { focus: { mounted: el => el.focus() } },
  setup() {
    const tree = computed(() => navTree());
    // own pages of the Übersicht (not the standard page): they show here too, Wo can move them to the sidebar
    const inOverview = computed(() => [
      ...navPages.team.filter(p => !p.nav && !p.std).map(p => ({ key: 'page:team:' + p.id, scope: 'team', p })),
      ...navPages.me.filter(p => !p.nav).map(p => ({ key: 'page:me:' + p.id, scope: 'me', p })),
    ]);
    const st = reactive({ open: app.pagesOpen || '', form: null, ask: '', fname: '', busy: false, msg: '', bad: false, add: '', name: '', scope: 'team' });
    app.pagesOpen = '';
    // the open form with changes asks before leaving (design standard D)
    let snap = '';
    useUnsaved(() => !!st.form && JSON.stringify(st.form) !== snap);
    // the boxes: own folders, pages without folder, own pages of the Übersicht (only when there are some)
    const sections = computed(() => [
      ...tree.value.folders.map(fo => ({ id: fo.key, fo, list: fo.pages, drop: true })),
      { id: 'loose', list: tree.value.loose, drop: true },
      ...(inOverview.value.length ? [{ id: 'overview', list: inOverview.value, drop: false }] : []),
    ]);
    const askFolder = key => { st.open = ''; st.form = null; st.ask = key; };
    onMounted(async () => { await loadNavPages(); if (st.open.startsWith('page:')) edit(st.open, true); });
    const say = (m, bad = false) => { st.msg = m; st.bad = bad; };
    const done = (r, ok) => { if (r && r.ok === false) { say(r.error || t('nav.page.err'), true); return false; } say(ok || (r && r.committed ? t('kn.saved.commit') : t('kn.saved'))); return true; };

    const allFolders = computed(() => tree.value.folders.map(f => ({ id: f.f.id, name: f.f.name })));
    const folderName = id => (allFolders.value.find(f => f.id === id) || {}).name || '';
    const line = x => [x.scope === 'me' ? t('nav.page.me') : t('nav.page.team'), x.p.nav ? t('nav.page.where.own') : t('nav.page.where.overview'), x.p.items.length === 1 ? t('sp.blocks.one') : x.p.items.length ? t('sp.blocks', { n: x.p.items.length }) : t('sp.blocks.none')].join(' · ');
    const origin = x => { const tk = x.scope === 'team' && navPages.taken[x.p.id]; return tk ? t('sp.from.internal', { v: tk.version }) : t('nav.page.empty'); };
    const itemName = it => it.title || it.block || it.id || '';

    function edit(key, force = false) {
      st.ask = '';
      if (st.open === key && !force) { st.open = ''; st.form = null; return; }
      const [, scope, id] = key.split(':');
      const p = (scope === 'me' ? navPages.me : navPages.team).find(x => x.id === id);
      if (!p) return;
      st.open = key; say('');
      st.form = { name: p.name, nav: !!p.nav, folder: p.folder || '', scope, newFolder: '' };
      snap = JSON.stringify(st.form);
    }
    async function save(x) {
      const f = st.form;
      if (!f || st.busy) return;
      st.busy = true;
      try {
        let folder = f.nav ? f.folder : '';
        if (folder === '+') {
          const r = await addFolder(f.newFolder.trim() || t('nav.new.folder'), x.scope);
          if (!done(r)) return;
          folder = r.key.split(':').slice(2).join(':');
        }
        let key = x.key;
        const r = await setPage(key, { name: f.name, nav: f.nav ? 'own' : '', folder });
        if (!done(r)) return;
        if (f.scope !== x.scope) { const s2 = await setScope(key, f.scope); if (!done(s2)) return; key = s2.key; }
        st.open = ''; st.form = null;
      } catch (e) { say(e.message, true); } finally { st.busy = false; }
    }
    async function remove(x) {
      st.busy = true;
      try { if (done(await removeNavPage(x.key), t('sp.removed', { name: x.p.name }))) { st.ask = ''; st.open = ''; if (app.homeTab === x.key) app.homeTab = 'overview'; } }
      catch (e) { say(e.message, true); } finally { st.busy = false; }
    }
    // folders: rename in place, remove (pages kept or with them)
    function startFolder(fo) { st.ask = ''; st.open = 'rename:' + fo.key; st.fname = fo.f.name; }
    async function saveFolder(fo) { if (st.open !== 'rename:' + fo.key) return; st.open = ''; if (st.fname.trim() && st.fname.trim() !== fo.f.name) done(await renameFolder(fo.key, st.fname)); }
    async function dropFolder(fo, withPages) {
      st.busy = true;
      try { if (done(await removeFolder(fo.key, withPages), t('sp.removed', { name: fo.f.name }))) st.ask = ''; }
      catch (e) { say(e.message, true); } finally { st.busy = false; }
    }

    function open(x) { app.homeTab = x.p.nav ? x.key : 'overview'; show('home'); }
    function adjust(x) { app.pageEdit = x.key; open(x); }

    // drag and drop at the grip: a page before a page or into a folder head ("Ohne Ordner" = none); a folder before a folder
    const drag = reactive({ key: '', over: '' });
    const dragStart = (e, key) => { drag.key = key; e.dataTransfer.effectAllowed = 'move'; try { e.dataTransfer.setData('text/plain', key); } catch { /* old browsers */ } };
    const dragEnd = () => { drag.key = ''; drag.over = ''; };
    function over(target) { if (drag.key && drag.key !== target && (drag.key.startsWith('folder:') === target.startsWith('folder:') || !drag.key.startsWith('folder:'))) drag.over = target; }
    async function drop(target) {
      const key = drag.key; dragEnd();
      if (!key || key === target) return;
      let r;
      if (key.startsWith('folder:')) { if (!target.startsWith('folder:')) return; r = await moveFolder(key, target); }
      else if (target === 'loose') r = await movePage(key, { folder: '' });
      else if (target.startsWith('folder:')) r = await movePage(key, { folder: target.split(':').slice(2).join(':') });
      else { const [, s, id] = target.split(':'); const p = (s === 'me' ? navPages.me : navPages.team).find(y => y.id === id); r = await movePage(key, { folder: (p && p.folder) || '', before: target }); }
      done(r);
    }

    // "+ Neu hinzufügen": Seite (leer) · Aus trinity-internal · Ordner — the same choice as in the sidebar
    function startAdd(kind) { st.add = kind; st.name = ''; st.scope = 'team'; say(''); }
    async function create() {
      const name = st.name.trim();
      if (!name || st.busy) return;
      st.busy = true;
      try {
        const r = st.add === 'folder' ? await addFolder(name, st.scope) : await addNavPage('own', name, st.scope);
        if (done(r)) { st.add = ''; if (r.key.startsWith('page:')) edit(r.key, true); }
      } catch (e) { say(e.message, true); } finally { st.busy = false; }
    }
    function fromInternal() {
      if (!platformOn()) { say(t('nav.page.internal.off'), true); return; }
      Object.assign(platform, { navTo: 'own', kind: 'pages', tab: 'discover', item: '', take: '' });
      show('platform');
    }
    return { sections, askFolder, t, app, navPages, tree, inOverview, st, allFolders, folderName, line, origin, itemName, edit, save, remove, startFolder, saveFolder, dropFolder, open, adjust, drag, dragStart, dragEnd, over, drop, startAdd, create, fromInternal };
  },
  template: `
  <div class="sp ep-stack">
    <p class="ep-lead">{{ t('sp.intro') }}</p>
    <StateLine v-if="!navPages.loaded" loading framed />
    <template v-else>
      <!-- one box per own folder, then „Ohne Ordner“ and the own pages of the Übersicht; boxes fold (core/fold.js) -->
      <div v-for="sec in sections" :key="sec.id" class="locks sp-box" :class="{ 'sp-over': drag.over === sec.id, 'sp-ghost': drag.key === sec.id }"
        @dragover.prevent="sec.drop && over(sec.id)" @drop.prevent="sec.drop && drop(sec.id)">
        <h4 :draggable="sec.fo ? 'true' : 'false'" @dragstart="sec.fo && dragStart($event, sec.id)" @dragend="dragEnd">
          <template v-if="sec.fo">
            <input v-if="st.open === 'rename:' + sec.id" class="inp sp-fren" v-model="st.fname" v-focus :aria-label="t('nav.folder.name')" @keydown.enter.prevent="saveFolder(sec.fo)" @keydown.esc.stop="st.open = ''" @blur="saveFolder(sec.fo)">
            <b v-else class="sp-fname"><i class="sp-grip" :title="t('sp.drag')" aria-hidden="true">⠿</i>{{ sec.fo.f.name }}</b>
            <span>{{ t(sec.list.length === 1 ? 'ep.mx.sp.folder.sum.one' : 'ep.mx.sp.folder.sum', { n: sec.list.length }) }}<template v-if="sec.fo.scope === 'me'"> · {{ t('ov.onlyme') }}</template> · <button class="link" type="button" @click="startFolder(sec.fo)">{{ t('nav.more.rename') }}</button> · <button class="link" type="button" @click="askFolder(sec.id)">{{ t('ds.remove') }}</button></span>
          </template>
          <template v-else>{{ sec.id === 'loose' ? t('sp.loose') : t('nav.page.where.overview') }}</template>
        </h4>
        <ConfirmRow v-if="sec.fo && st.ask === sec.id" :busy="st.busy"
          :question="t('nav.folder.ask', { name: sec.fo.f.name }) + ' ' + (sec.list.length ? t('nav.folder.ask.pages', { n: sec.list.length }) : t('sp.folder.empty'))"
          :yes="sec.list.length ? t('ep.mx.sp.withContent') : t('ds.delete')" :third="sec.list.length ? t('ep.mx.sp.folderOnly') : ''"
          @yes="dropFolder(sec.fo, sec.list.length > 0)" @third="dropFolder(sec.fo, false)" @no="st.ask = ''" />
        <p v-if="!sec.list.length" class="tf-empty">{{ sec.id === 'loose' ? t('ep.mx.sp.loose.none') : t('sp.folder.nopages') }}</p>
        <template v-for="x in sec.list" :key="x.key">
          <div class="sp-row" :class="{ open: st.open === x.key, 'sp-over': drag.over === x.key, 'sp-ghost': drag.key === x.key }" :draggable="String(sec.drop)"
            @dragstart="dragStart($event, x.key)" @dragend="dragEnd" @dragover.prevent.stop="sec.drop && over(x.key)" @drop.prevent.stop="sec.drop && drop(x.key)">
            <span class="sp-grip" :class="{ off: !sec.drop }" :title="sec.drop ? t('sp.drag') : ''" aria-hidden="true">⠿</span>
            <button type="button" class="ag-item sp-open" :title="t('sp.open')" @click="open(x)">
              <span class="ag-nm">{{ x.p.name }}</span>
              <span class="ag-pa">{{ origin(x) }}</span>
              <span class="ag-tx">{{ line(x) }}</span>
            </button>
            <button class="link" type="button" :aria-expanded="String(st.open === x.key)" @click="edit(x.key)">{{ t('kn.set') }}</button>
          </div>
          <div v-if="st.open === x.key && st.form" class="kn-form">
            <label class="kn-q"><span>{{ t('nav.page.name') }}</span><input class="inp" v-model="st.form.name"></label>
            <div class="kn-q"><span>{{ t('nav.page.where') }}</span><span class="seg" role="radiogroup" :aria-label="t('nav.page.where')"><button type="button" role="radio" :aria-checked="String(st.form.nav)" @click="st.form.nav = true">{{ t('nav.page.where.own') }}</button><button type="button" role="radio" :aria-checked="String(!st.form.nav)" @click="st.form.nav = false">{{ t('nav.page.where.overview') }}</button></span></div>
            <label v-if="st.form.nav" class="kn-q"><span>{{ t('sp.folder.field') }}</span><select class="inp" v-model="st.form.folder"><option value="">{{ t('nav.folder.none') }}</option><option v-for="f in allFolders" :key="f.id" :value="f.id">{{ f.name }}</option><option value="+">+ {{ t('sp.folder.new') }}</option></select></label>
            <label v-if="st.form.nav && st.form.folder === '+'" class="kn-q"><span>{{ t('nav.folder.name') }}</span><input class="inp" v-model="st.form.newFolder" v-focus></label>
            <div class="kn-q"><span>{{ t('nav.page.for') }}</span><span class="seg" role="radiogroup" :aria-label="t('nav.page.for')"><button type="button" role="radio" :aria-checked="String(st.form.scope === 'team')" @click="st.form.scope = 'team'">{{ t('nav.page.team') }}</button><button type="button" role="radio" :aria-checked="String(st.form.scope === 'me')" @click="st.form.scope = 'me'">{{ t('nav.page.me') }}</button></span></div>
            <span v-if="st.form.scope !== x.scope" class="hintline sp-hint">{{ st.form.scope === 'me' ? t('sp.scope.tome') : t('sp.scope.toteam') }}</span>
            <div class="kn-q"><span>{{ t('sp.blocks.label') }}</span><span class="sp-blocks"><span v-for="(it, i) in x.p.items" :key="i" class="ag-tag">{{ itemName(it) }}</span><span v-if="!x.p.items.length" class="hintline">{{ t('sp.blocks.none') }}</span><button class="link accent" type="button" @click="adjust(x)">{{ t('sp.adjust') }} ›</button></span></div>
            <span class="hintline">{{ x.scope === 'team' ? t('sp.commit') : t('sp.local') }}</span>
            <div class="kn-btns">
              <button class="btn primary" type="button" :disabled="st.busy || !st.form.name.trim()" @click="save(x)">{{ t('kn.save') }}</button>
              <button class="link" type="button" @click="open(x)">{{ t('sp.open') }} ›</button>
              <span class="kn-fill"></span>
              <button v-if="st.ask !== x.key" class="link" type="button" @click="st.ask = x.key">{{ t('sp.remove') }}</button>
            </div>
          </div>
          <ConfirmRow v-if="st.ask === x.key" :busy="st.busy"
            :question="t('nav.page.ask', { name: x.p.name }) + ' ' + (x.scope === 'team' ? t('sp.ask.team') : t('nav.page.ask.me')) + (x.scope === 'team' && navPages.taken[x.p.id] ? ' ' + t('sp.ask.internal') : '')"
            @yes="remove(x)" @no="st.ask = ''" />
        </template>
      </div>

      <div v-if="st.add === 'page' || st.add === 'folder'" class="locks kn-form kn-new">
        <label class="kn-q"><span>{{ st.add === 'folder' ? t('nav.folder.name') : t('nav.page.name') }}</span><input class="inp" v-model="st.name" v-focus @keydown.enter.prevent="create"></label>
        <div class="kn-q"><span>{{ t('nav.page.for') }}</span><span class="seg" role="radiogroup" :aria-label="t('nav.page.for')"><button type="button" role="radio" :aria-checked="String(st.scope === 'team')" @click="st.scope = 'team'">{{ t('nav.page.team') }}</button><button type="button" role="radio" :aria-checked="String(st.scope === 'me')" @click="st.scope = 'me'">{{ t('nav.page.me') }}</button></span></div>
        <div class="kn-btns"><button class="btn" type="button" @click="st.add = ''">{{ t('ds.cancel') }}</button><button class="btn primary" type="button" :disabled="st.busy || !st.name.trim()" @click="create">{{ t('nav.page.create') }}</button></div>
      </div>
      <div v-else-if="st.add === 'choose' || st.add === 'pick'" class="locks sp-choose" role="group" :aria-label="t('nav.new')">
        <template v-if="st.add === 'choose'">
          <button type="button" @click="st.add = 'pick'"><b>{{ t('nav.new.page') }} ›</b><small>{{ t('nav.new.page.say') }}</small></button>
          <button type="button" @click="startAdd('folder')"><b>{{ t('nav.new.folder') }}</b><small>{{ t('nav.new.folder.say') }}</small></button>
        </template>
        <template v-else>
          <button type="button" @click="startAdd('page')"><b>{{ t('nav.page.empty') }}</b><small>{{ t('nav.page.empty.say') }}</small></button>
          <button type="button" @click="fromInternal"><b>{{ t('nav.page.internal') }}</b><small>{{ t('nav.page.internal.say') }}</small></button>
        </template>
        <button class="link" type="button" @click="st.add = st.add === 'pick' ? 'choose' : ''">{{ st.add === 'pick' ? '‹ ' + t('nav.back') : t('ds.cancel') }}</button>
      </div>
      <div v-else class="locks">
        <div class="srow">
          <b>{{ t('nav.new') }}</b>
          <small>{{ t('sp.new.say') }}</small>
          <span class="ep-ctl"><button class="btn" type="button" @click="startAdd('choose')">+ {{ t('ep.mx.sp.new') }}</button></span>
        </div>
      </div>
      <p v-if="st.msg && st.bad" class="err" role="alert">{{ st.msg }}</p>
      <p v-else-if="st.msg" class="note" role="status">{{ st.msg }}</p>
      <p class="hintline sp-path">{{ t('sp.where') }} <code>{{ navPages.files.team }}</code> ({{ t('nav.page.team') }}) · <code>{{ navPages.files.me }}</code> ({{ t('nav.page.me') }})</p>
    </template>
  </div>`,
};
