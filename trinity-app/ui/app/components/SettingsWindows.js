import { reactive, computed, onMounted } from 'vue';
import { t } from '../core/i18n.js';
import { api } from '../core/api.js';
import { tools, loadTools } from '../core/tools.js';
import { windows, loadWindows, saveWindow, removeWindow, openWindow, exportWindow, importWindow } from '../core/windows.js';
import PageHead from './PageHead.js';
import ConfirmRow from './ConfirmRow.js';
import { useUnsaved } from '../core/leave.js';

/**
 * Einstellungen › Fenster (design entwicklung/design/fenster-vollbild.html; server engine/lib/windows.js): every window
 * in one list — open, change, remove; a new one from what Trinity has; import a window file, give one as a file.
 * Sharing to trinity-internal is Einstellungen › Teilen (kind „windows“).
 * Design standard: the area as badge „Nur für dich / Projekt“, start and top as tags, removing asks in the row (and in
 * the editor), the editor is a sub-page; its on/off values are a draft until „Speichern“ (.cb, not .sw).
 */
const KINDS = ['tool', 'board', 'widget', 'page', 'chat', 'workbench'];
const ICON = { tool: '>_', board: '▦', widget: '◧', page: '▤', chat: '◌', workbench: '▲' };
const blank = () => ({ name: '', shows: { kind: 'board', id: '' }, size: { w: 1100, h: 760 }, place: 'last', pos: null, start: false, top: false });

export default {
  components: { PageHead, ConfirmRow },
  setup() {
    const st = reactive({ page: 'hub', cur: null, was: '', wasScope: '', scope: 'me', msg: '', bad: false, sure: '', blocks: [], importing: null, needsPage: '', file: null, orig: '' });
    const snap = () => JSON.stringify([st.cur, st.scope]);
    const dirty = computed(() => st.page === 'edit' && !!st.cur && snap() !== st.orig);
    useUnsaved(() => dirty.value);
    const scopeWord = s => t(s === 'team' ? 'settings.who.project' : 'settings.who.me');
    onMounted(async () => {
      loadWindows(); if (!tools.ready) loadTools();
      try { st.blocks = (await api.overview(30, false)).blocks || []; } catch { st.blocks = []; }
    });
    const say = (ok, key, vars = {}) => { st.bad = !ok; st.msg = t(key, vars); };
    const fail = r => say(false, 'win.err.' + ((r && r.error) || 'other'), { page: (r && r.page) || '' });

    // what a window may show, by kind (the names the person knows)
    const choices = computed(() => ({
      tool: tools.list.filter(x => x.kind !== 'board' && x.kind !== 'extern').map(x => ({ id: x.id, name: x.name })),
      board: tools.list.filter(x => x.kind === 'board').map(x => ({ id: x.id, name: x.name })),
      widget: st.blocks.map(b => ({ id: b.id, name: b.title })),
      page: st.blocks.filter(b => b.has && b.has.page).map(b => ({ id: b.id, name: b.title })),
    }));
    const needsId = k => !['chat', 'workbench'].includes(k);
    function nameOf(s) {
      if (!needsId(s.kind)) return t('win.kind.' + s.kind);
      const c = (choices.value[s.kind] || []).find(x => x.id === s.id);
      return c ? c.name : s.id;
    }
    function setKind(k) {
      st.cur.shows = { kind: k, id: needsId(k) ? ((choices.value[k] || [])[0] || {}).id || '' : '' };
      if (!st.cur.name || st.autoName) { st.cur.name = nameOf(st.cur.shows); st.autoName = true; }
    }
    function setId(id) { st.cur.shows = { ...st.cur.shows, id }; if (!st.cur.name || st.autoName) { st.cur.name = nameOf(st.cur.shows); st.autoName = true; } }

    function openNew() { st.cur = blank(); st.was = ''; st.wasScope = ''; st.scope = 'me'; st.autoName = true; setKind('board'); st.page = 'edit'; st.msg = ''; st.sure = ''; st.orig = snap(); }
    function openEdit(w) {
      st.cur = JSON.parse(JSON.stringify({ ...blank(), ...w })); delete st.cur.scope;
      st.cur.pos = w.pos || null; st.was = w.id; st.scope = w.scope; st.wasScope = w.scope; st.autoName = false; st.page = 'edit'; st.msg = ''; st.sure = '';
      st.orig = snap();
    }
    const goBack = () => { st.page = 'hub'; st.cur = null; st.file = null; };
    const canSave = computed(() => st.cur && st.cur.name.trim() && (!needsId(st.cur.shows.kind) || st.cur.shows.id));
    async function save() {
      if (!canSave.value) return;
      const w = { ...st.cur, id: st.was || undefined };
      if (!w.pos || (!Number.isFinite(+w.pos.x) && !Number.isFinite(+w.pos.y))) delete w.pos;
      // moved between me and team: the old file goes
      const moved = st.was && st.wasScope && st.wasScope !== st.scope;
      const r = await saveWindow(w, st.scope, moved ? '' : st.was).catch(() => null);
      if (r && r.ok && moved) await removeWindow(st.was, st.wasScope).catch(() => null);
      if (r && r.ok) { say(true, 'win.saved'); st.orig = snap(); goBack(); } else fail(r);
    }
    // asks first (ConfirmRow), then removes
    async function remove(w) {
      st.sure = '';
      const r = await removeWindow(w.id, w.scope).catch(() => null);
      if (r && r.ok) say(true, 'win.removed'); else fail(r);
      if (r && r.ok && st.page === 'edit') { st.orig = snap(); goBack(); }
    }
    async function open(w) {
      const r = await openWindow(w.id).catch(() => null);
      if (r && r.ok) say(true, 'win.opened', { name: w.name }); else fail(r);
    }
    // give a window as its file (copy it and pass it on); import one back
    async function asFile(w) {
      const r = await exportWindow(w.id).catch(() => null);
      if (r && r.ok) { st.file = { id: w.id, text: JSON.stringify(r.file, null, 2) }; st.msg = ''; } else fail(r);
    }
    async function copyFile() {
      try { await navigator.clipboard.writeText(st.file.text); say(true, 'win.copied'); } catch { say(false, 'win.err.other'); }
    }
    async function doImport(addPage = false) {
      const r = await importWindow(st.importing || '', st.scope, addPage).catch(() => null);
      if (r && r.ok) { say(true, 'win.imported', { name: r.window.name }); st.importing = null; st.needsPage = ''; return; }
      if (r && r.error === 'page') { st.needsPage = r.page; }
      fail(r);
    }
    const where = w => w.shows.kind === 'chat' || w.shows.kind === 'workbench' ? t('win.kind.' + w.shows.kind) : t('win.kind.' + w.shows.kind) + ' › ' + nameOf(w.shows);
    const sizeText = w => w.place === 'full' ? t('win.place.full') : `${w.size.w} × ${w.size.h}` + (w.place === 'fixed' ? ' · ' + t('win.place.fixed') : '');
    return { t, tools, windows, st, KINDS, dirty, scopeWord, ICON, choices, needsId, setKind, setId, openNew, openEdit, goBack, canSave, save, remove, open, asFile, copyFile, doImport, where, sizeText };
  },
  template: `
  <template v-if="st.page === 'hub'">
    <p class="p ea-lead">{{ t('win.intro') }}</p>
    <div class="locks">
      <h4>{{ t('ea.win.list') }}</h4>
      <p v-if="!windows.ready" class="tf-empty" role="status" aria-busy="true">{{ t('ds.loading') }}</p>
      <template v-for="w in windows.list" :key="w.scope + w.id">
        <div class="tf-row">
          <span class="tl-ic" aria-hidden="true">{{ ICON[w.shows.kind] }}</span>
          <span class="tf-t"><b>{{ w.name }} <span class="who">{{ scopeWord(w.scope) }}</span> <span v-if="w.start" class="ag-tag">{{ t('ea.win.start') }}</span> <span v-if="w.top" class="ag-tag">{{ t('win.f.top') }}</span></b><small>{{ where(w) }} · {{ sizeText(w) }}</small></span>
          <span class="sai-acts">
            <button class="link" type="button" @click="open(w)">{{ t('win.open') }}</button>
            <button class="link" type="button" @click="asFile(w)">{{ t('win.export') }}</button>
            <button class="link" type="button" @click="openEdit(w)">{{ t('win.edit') }} ›</button>
            <button class="link" type="button" :aria-expanded="String(st.sure === w.scope + w.id)" @click="st.sure = w.scope + w.id">{{ t('win.remove') }}</button>
          </span>
        </div>
        <ConfirmRow v-if="st.sure === w.scope + w.id" :question="t('ea.win.remove.ask', { name: w.name })" @yes="remove(w)" @no="st.sure = ''" />
      </template>
      <p v-if="windows.ready && !windows.list.length" class="tf-empty">{{ t('win.none') }}</p>
      <div v-if="st.file" class="q-row">
        <small class="hintline">{{ t('win.file.hint') }}</small>
        <textarea class="inp mono win-file" readonly rows="8" :value="st.file.text" :aria-label="t('win.export')"></textarea>
        <div class="row"><button class="btn" type="button" @click="copyFile">{{ t('win.copy') }}</button><button class="btn" type="button" @click="st.file = null">{{ t('ds.close') }}</button></div>
      </div>
      <div class="q-row">
        <div class="row">
          <button class="btn primary" type="button" @click="openNew">+ {{ t('win.new') }}</button>
          <button class="btn" type="button" :aria-expanded="String(st.importing !== null)" @click="st.importing = st.importing === null ? '' : null; st.needsPage = ''">{{ t('win.import') }}</button>
        </div>
        <template v-if="st.importing !== null">
          <textarea v-model="st.importing" class="inp mono win-file" rows="8" spellcheck="false" :placeholder="t('win.import.ph')" :aria-label="t('win.import.ph')"></textarea>
          <span class="seg" role="radiogroup" :aria-label="t('win.f.for')"><button v-for="s in ['me', 'team']" :key="s" type="button" role="radio" :aria-checked="String(st.scope === s)" @click="st.scope = s">{{ scopeWord(s) }}</button></span>
          <div class="row">
            <button v-if="st.needsPage" class="btn primary" type="button" @click="doImport(true)">{{ t('win.import.page', { page: st.needsPage }) }}</button>
            <button v-else class="btn primary" type="button" :disabled="!st.importing.trim()" @click="doImport(false)">{{ t('win.import') }}</button>
            <button class="btn" type="button" @click="st.importing = null; st.needsPage = ''">{{ t('ds.cancel') }}</button>
          </div>
        </template>
      </div>
      <div v-if="st.msg" class="ea-msg"><p v-if="st.bad" class="err" role="alert"><b>{{ st.msg }}</b></p><p v-else class="note" role="status">{{ st.msg }}</p></div>
      <p class="hintline hk-pad">{{ t('win.share.hint') }}</p>
    </div>
    <div class="locks">
      <h4>{{ t('tl.where') }}<span>{{ t('ea.dev.where.hint') }}</span></h4>
      <div class="srow"><b>{{ t('settings.who.project') }}</b><small><code>{{ windows.dirs.team }}</code></small></div>
      <div class="srow"><b>{{ t('settings.who.me') }}</b><small><code>{{ windows.dirs.me }}</code></small></div>
    </div>
  </template>

  <div v-if="st.page === 'edit' && st.cur" class="ea-sub">
    <PageHead :title="st.was ? st.cur.name : t('win.new')" :text="st.was ? where(st.cur) + ' · ' + sizeText(st.cur) : ''" :back="t('settings.nav.windows')" @back="goBack" />
    <div class="locks">
      <h4>{{ t('settings.nav.windows') }}</h4>
      <div class="q-row"><span class="q-l">{{ t('win.f.shows') }}</span>
        <span class="seg win-kinds" role="radiogroup" :aria-label="t('win.f.shows')"><button v-for="k in KINDS" :key="k" type="button" role="radio" :aria-checked="String(st.cur.shows.kind === k)" @click="setKind(k)">{{ t('win.kind.' + k) }}</button></span></div>
      <div v-if="needsId(st.cur.shows.kind)" class="q-row"><label class="q-l" for="win-id">{{ t('win.f.what') }}</label>
        <select id="win-id" class="inp" :value="st.cur.shows.id" @change="setId($event.target.value)">
          <option v-for="c in choices[st.cur.shows.kind]" :key="c.id" :value="c.id">{{ c.name }}</option>
        </select></div>
      <div class="q-row"><label class="q-l" for="win-name">{{ t('win.f.name') }}</label><input id="win-name" v-model="st.cur.name" class="inp" autocomplete="off" @input="st.autoName = false"></div>
      <div class="q-row"><span class="q-l">{{ t('win.f.place') }}</span>
        <span class="seg" role="radiogroup" :aria-label="t('win.f.place')"><button v-for="p in ['last', 'fixed', 'full']" :key="p" type="button" role="radio" :aria-checked="String(st.cur.place === p)" @click="st.cur.place = p">{{ t('win.place.' + p) }}</button></span>
        <small class="hintline">{{ t('win.place.hint') }}</small></div>
      <div v-if="st.cur.place !== 'full'" class="q-row"><span class="q-l">{{ t('win.f.size') }}</span>
        <span class="row win-nums"><input v-model.number="st.cur.size.w" class="inp mono" type="number" min="200" :aria-label="t('win.f.size')"> × <input v-model.number="st.cur.size.h" class="inp mono" type="number" min="150" :aria-label="t('win.f.size')"></span></div>
      <div v-if="st.cur.place === 'fixed'" class="q-row"><span class="q-l">{{ t('win.f.pos') }}</span>
        <span class="row win-nums"><input class="inp mono" type="number" :value="st.cur.pos ? st.cur.pos.x : ''" aria-label="x" @input="st.cur.pos = { ...(st.cur.pos || { x: 0, y: 0 }), x: +$event.target.value }"> , <input class="inp mono" type="number" :value="st.cur.pos ? st.cur.pos.y : ''" aria-label="y" @input="st.cur.pos = { ...(st.cur.pos || { x: 0, y: 0 }), y: +$event.target.value }"></span></div>
      <div class="srow">
        <b>{{ t('win.f.start') }}</b><small></small>
        <button class="cb" type="button" role="checkbox" :aria-checked="String(!!st.cur.start)" :aria-label="t('win.f.start')" @click="st.cur.start = !st.cur.start"></button>
      </div>
      <div class="srow">
        <b>{{ t('win.f.top') }}</b><small>{{ t('win.f.top.hint') }}</small>
        <button class="cb" type="button" role="checkbox" :aria-checked="String(!!st.cur.top)" :aria-label="t('win.f.top')" @click="st.cur.top = !st.cur.top"></button>
      </div>
      <div class="q-row"><span class="q-l">{{ t('win.f.for') }}</span>
        <span class="seg" role="radiogroup" :aria-label="t('win.f.for')"><button v-for="s in ['me', 'team']" :key="s" type="button" role="radio" :aria-checked="String(st.scope === s)" @click="st.scope = s">{{ scopeWord(s) }}</button></span>
        <small class="hintline">{{ t('tl.f.for.' + st.scope) }}</small></div>
    </div>
    <div class="row">
      <button class="btn primary" type="button" :disabled="!canSave" @click="save">{{ t('win.save') }}</button>
      <button class="btn" type="button" @click="goBack">{{ t('ds.cancel') }}</button>
      <button v-if="st.was" class="btn" type="button" @click="open(st.cur.id ? st.cur : { id: st.was, name: st.cur.name })">{{ t('win.open') }}</button>
      <button v-if="st.was && st.sure !== 'edit'" class="link" type="button" @click="st.sure = 'edit'">{{ t('win.remove') }}</button>
    </div>
    <ConfirmRow v-if="st.was && st.sure === 'edit'" :question="t('ea.win.remove.ask', { name: st.cur.name })" @yes="remove({ id: st.was, scope: st.wasScope })" @no="st.sure = ''" />
    <p v-if="st.msg && st.bad" class="err" role="alert"><b>{{ st.msg }}</b></p>
  </div>`,
};
