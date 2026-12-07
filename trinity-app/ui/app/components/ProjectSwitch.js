import { ref, reactive, computed, nextTick, onMounted, onBeforeUnmount } from 'vue';
import { t } from '../core/i18n.js';
import { api } from '../core/api.js';
import { projectName } from '../core/store.js';
import { Icon } from './Icon.js';

/**
 * ProjectSwitch — „Lokales Projekt: <name>“ in the head opens the projects on this computer (design
 * entwicklung/design/projekt-wechsel.html, engine/lib/projects.js).
 *   menu     a search, the pinned ones (in their order: drag at the dots, or Alt + ↑/↓), then the others (latest first),
 *            scrolling; „Alle Projekte …“ and „Projekt hinzufügen …“
 *   window   all projects: the running ones (with „Beenden“), the others; a folder can be written down
 * Choosing one starts its workbench when it does not run yet and the page goes there (Strg/⌘-click: a new tab).
 */
export default {
  components: { Icon },
  setup() {
    const st = reactive({ open: false, dlg: false, list: [], q: '', dq: '', sel: 0, busy: '', err: '', addDir: '', adding: false, drag: '', over: '' });
    const el = ref(null), qIn = ref(null), dqIn = ref(null), dirIn = ref(null);
    // the list did not come (e.g. an old api.js still in the browser): say so instead of an empty list
    async function load() { try { const r = await api.projects(); st.list = r.projects || []; } catch { st.err = t('psw.err.x'); } }
    const match = (p, q) => { const s = q.trim().toLowerCase(); return !s || p.title.toLowerCase().includes(s) || p.name.includes(s) || p.where.toLowerCase().includes(s); };
    const shown = computed(() => st.list.filter(p => match(p, st.q)));
    const pinned = computed(() => shown.value.filter(p => p.pinned));
    const others = computed(() => shown.value.filter(p => !p.pinned));
    const dShown = computed(() => st.list.filter(p => match(p, st.dq)));
    const dRunning = computed(() => dShown.value.filter(p => p.running));
    const dOthers = computed(() => dShown.value.filter(p => !p.running));
    const dFlat = computed(() => [...dRunning.value, ...dOthers.value]);

    async function toggle() {
      st.open = !st.open; st.err = '';
      if (st.open) { st.q = ''; await load(); nextTick(() => qIn.value && qIn.value.focus()); }
    }
    const outside = e => { if (st.open && el.value && !el.value.contains(e.target)) st.open = false; };
    const esc = e => { if (e.key !== 'Escape') return; if (st.dlg) st.dlg = false; else if (st.open) st.open = false; };
    onMounted(() => { document.addEventListener('click', outside); document.addEventListener('keydown', esc); });
    onBeforeUnmount(() => { document.removeEventListener('click', outside); document.removeEventListener('keydown', esc); });

    async function go(p, e) {
      if (!p || p.here) { st.open = false; st.dlg = false; return; }
      st.err = ''; st.busy = p.name;
      try {
        const r = await api.projectStart(p.name);
        if (!r.ok) { st.err = t('psw.err.' + (r.error || 'x')); st.busy = ''; return; }
        const url = `${location.protocol}//${location.hostname}:${r.port}/app/`;
        if (e && (e.ctrlKey || e.metaKey)) { window.open(url, '_blank', 'noopener'); st.busy = ''; load(); return; }
        location.href = url;
      } catch { st.err = t('psw.err.x'); st.busy = ''; }
    }
    async function pin(p) { const r = await api.projectPin(p.name, !p.pinned); if (r.projects) st.list = r.projects; }
    async function stop(p) { const r = await api.projectStop(p.name); if (r.projects) st.list = r.projects; }
    async function setOrder(names) { const r = await api.projectOrder(names); if (r.projects) st.list = r.projects; }
    function move(p, by) {
      const names = st.list.filter(x => x.pinned).map(x => x.name), i = names.indexOf(p.name), j = i + by;
      if (i < 0 || j < 0 || j >= names.length) return;
      names.splice(i, 1); names.splice(j, 0, p.name); setOrder(names);
      nextTick(() => { const b = el.value && el.value.querySelector(`[data-pj="${p.name}"]`); if (b) b.focus(); });
    }
    function itemKey(p, e) {
      if (e.altKey && p.pinned && (e.key === 'ArrowUp' || e.key === 'ArrowDown')) { e.preventDefault(); move(p, e.key === 'ArrowUp' ? -1 : 1); return; }
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        const all = [...el.value.querySelectorAll('.pjw-it')], i = all.indexOf(e.currentTarget);
        const n = all[i + (e.key === 'ArrowDown' ? 1 : -1)]; if (n) n.focus(); else if (e.key === 'ArrowUp' && qIn.value) qIn.value.focus();
      }
    }
    function qKey(e) {
      if (e.key === 'ArrowDown') { e.preventDefault(); const f = el.value.querySelector('.pjw-it'); if (f) f.focus(); }
      if (e.key === 'Enter') { e.preventDefault(); const p = shown.value.find(x => !x.here); if (p) go(p, e); }
    }
    // drag the pinned ones at their dots
    function dragStart(p, e) { st.drag = p.name; e.dataTransfer.effectAllowed = 'move'; try { e.dataTransfer.setData('text/plain', p.name); } catch { /* fine */ } }
    function dragOver(p, e) { if (!st.drag || !p.pinned) return; e.preventDefault(); st.over = p.name; }
    function drop(p) {
      if (!st.drag || !p.pinned || st.drag === p.name) { st.drag = st.over = ''; return; }
      const names = st.list.filter(x => x.pinned).map(x => x.name).filter(n => n !== st.drag);
      names.splice(names.indexOf(p.name), 0, st.drag);
      st.drag = st.over = ''; setOrder(names);
    }

    async function openAll(adding = false) {
      st.open = false; st.dlg = true; st.dq = ''; st.sel = 0; st.adding = adding; st.addDir = ''; st.err = '';
      await load();
      nextTick(() => (adding ? dirIn.value : dqIn.value)?.focus());
    }
    function dKey(e) {
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); st.sel = Math.max(0, Math.min(dFlat.value.length - 1, st.sel + (e.key === 'ArrowDown' ? 1 : -1))); }
      if (e.key === 'Enter') { e.preventDefault(); go(dFlat.value[st.sel], e); }
    }
    async function addFolder() {
      if (!st.addDir.trim()) return;
      st.err = '';
      const r = await api.projectAdd(st.addDir.trim());
      if (!r.ok) { st.err = t('psw.err.' + (r.error || 'x')); return; }
      st.list = r.projects || st.list; st.addDir = ''; st.adding = false;
      if (r.wb === false) st.err = t('psw.add.nowb');
    }
    const label = p => (p.here ? t('psw.here') : p.running ? t('psw.on', { port: p.port }) : p.wb ? t('psw.off') : t('psw.nowb'));
    return { t, st, el, qIn, dqIn, dirIn, projectName, pinned, others, dRunning, dOthers, dFlat, toggle, go, pin, stop, itemKey, qKey, dragStart, dragOver, drop, openAll, dKey, addFolder, label };
  },
  template: `
  <span ref="el" class="pjw-dd">
    <button class="here" type="button" data-coach="here" aria-haspopup="menu" :aria-expanded="String(st.open)" :title="t('psw.title')" @click="toggle"><span class="lbl-long">{{ t('bar.localProject') }}</span>&nbsp;<b>{{ projectName() }}</b><i aria-hidden="true">▾</i></button>
    <div v-if="st.open" class="tflt-pop pjw-pop" role="menu" :aria-label="t('psw.title')">
      <label class="search pjw-s"><Icon name="search" /><input ref="qIn" v-model="st.q" :placeholder="t('psw.search')" :aria-label="t('psw.search')" autocomplete="off" spellcheck="false" @keydown="qKey"></label>
      <div class="pjw-scroll">
        <template v-if="pinned.length"><div class="pjw-g">{{ t('psw.pinned') }}</div>
          <div v-for="p in pinned" :key="p.name" class="pjw-it" :class="{ cur: p.here, over: st.over === p.name, lift: st.drag === p.name }" role="menuitemradio" :aria-checked="String(p.here)" tabindex="0" :data-pj="p.name" :title="p.where + (p.pinned ? ' · ' + t('psw.move') : '')"
               @click="go(p, $event)" @keydown.enter.prevent="go(p, $event)" @keydown="itemKey(p, $event)" @dragover="dragOver(p, $event)" @drop.prevent="drop(p)">
            <span class="pjw-grip" draggable="true" :title="t('psw.move')" aria-hidden="true" @click.stop @dragstart="dragStart(p, $event)" @dragend="st.drag = st.over = ''">⋮⋮</span>
            <span class="pjw-dot" :class="{ on: p.running }" aria-hidden="true"></span><span class="pjw-n">{{ p.title }}</span><em>{{ st.busy === p.name ? t('psw.starting') : p.here ? t('psw.here') : p.running ? t('psw.on.s') : t('psw.off') }}</em>
            <button class="pjw-pin on" type="button" :title="t('psw.unpin')" :aria-label="t('psw.unpin') + ': ' + p.title" @click.stop="pin(p)"><Icon name="pin" /></button>
          </div>
        </template>
        <div v-if="others.length" class="pjw-g">{{ pinned.length ? t('psw.others') : t('psw.all') }}</div>
        <div v-for="p in others" :key="p.name" class="pjw-it" :class="{ cur: p.here }" role="menuitemradio" :aria-checked="String(p.here)" tabindex="0" :data-pj="p.name" :title="p.where"
             @click="go(p, $event)" @keydown.enter.prevent="go(p, $event)" @keydown="itemKey(p, $event)">
          <span class="pjw-dot" :class="{ on: p.running }" aria-hidden="true"></span><span class="pjw-n">{{ p.title }}</span><em>{{ st.busy === p.name ? t('psw.starting') : p.here ? t('psw.here') : p.running ? t('psw.on.s') : p.wb ? t('psw.off') : t('psw.nowb') }}</em>
          <button class="pjw-pin" type="button" :title="t('psw.pin')" :aria-label="t('psw.pin') + ': ' + p.title" @click.stop="pin(p)"><Icon name="pin" /></button>
        </div>
        <p v-if="!pinned.length && !others.length" class="pjw-none">{{ t('psw.none') }}</p>
      </div>
      <p v-if="st.err" class="hintline bad pjw-err" role="alert">{{ st.err }}</p>
      <div class="tflt-sep"></div>
      <button class="tflt-opt" type="button" role="menuitem" @click="openAll(false)">{{ t('psw.allwin') }}</button>
      <button class="tflt-opt" type="button" role="menuitem" @click="openAll(true)">{{ t('psw.add') }}</button>
    </div>
    <Teleport to="body">
      <div v-if="st.dlg" class="dlg-scrim" @click.self="st.dlg = false">
        <div class="dlg dlg-md pjw-dlg" role="dialog" aria-modal="true" :aria-label="t('psw.win')">
          <div class="dlg-h"><b>{{ t('psw.win') }}</b><button class="icon-btn" type="button" :aria-label="t('psw.close')" @click="st.dlg = false"><Icon name="close" /></button></div>
          <div class="dlg-b">
            <label class="search"><Icon name="search" /><input ref="dqIn" v-model="st.dq" :placeholder="t('psw.search.long')" :aria-label="t('psw.search')" autocomplete="off" spellcheck="false" @input="st.sel = 0" @keydown="dKey"></label>
            <div class="pjw-list">
              <div v-if="dRunning.length" class="pjw-g">{{ t('psw.running') }}</div>
              <div v-for="p in dRunning" :key="p.name" class="pjw-row" :class="{ cur: p.here, sel: dFlat[st.sel] === p }" @click="go(p, $event)" @mouseenter="st.sel = dFlat.indexOf(p)">
                <span class="pjw-dot on" aria-hidden="true"></span><span><b>{{ p.title }}</b><small>{{ p.where }}</small></span><em class="on">{{ st.busy === p.name ? t('psw.starting') : label(p) }}</em>
                <button v-if="!p.here" class="btn" type="button" @click.stop="stop(p)">{{ t('psw.stop') }}</button><span v-else></span>
              </div>
              <div v-if="dOthers.length" class="pjw-g">{{ t('psw.rest') }}</div>
              <div v-for="p in dOthers" :key="p.name" class="pjw-row" :class="{ sel: dFlat[st.sel] === p, nowb: !p.wb }" @click="p.wb && go(p, $event)" @mouseenter="st.sel = dFlat.indexOf(p)">
                <span class="pjw-dot" aria-hidden="true"></span><span><b>{{ p.title }}</b><small>{{ p.where }}</small></span><em>{{ st.busy === p.name ? t('psw.starting') : label(p) }}</em><span></span>
              </div>
              <p v-if="!dFlat.length" class="pjw-none">{{ t('psw.none') }}</p>
            </div>
            <form v-if="st.adding" class="pjw-add" @submit.prevent="addFolder">
              <input ref="dirIn" v-model="st.addDir" class="inp" :placeholder="t('psw.add.ph')" :aria-label="t('psw.add.ph')" autocomplete="off" spellcheck="false">
              <button class="btn primary" type="submit" :disabled="!st.addDir.trim()">{{ t('psw.add.do') }}</button>
            </form>
            <p v-if="st.err" class="hintline bad" role="alert">{{ st.err }}</p>
            <p class="pjw-hint">{{ t('psw.hint') }}</p>
          </div>
          <div class="dlg-f pjw-f"><button class="btn" type="button" @click="st.adding = !st.adding; st.adding && $nextTick(() => dirIn && dirIn.focus())">{{ t('psw.add.btn') }}</button><button class="btn" type="button" @click="st.dlg = false">{{ t('psw.close') }}</button></div>
        </div>
      </div>
      <div v-if="st.busy" class="pjw-toast" role="status"><span class="pjw-roll" aria-hidden="true"></span>{{ t('psw.toast', { name: (st.list.find(p => p.name === st.busy) || {}).title || st.busy }) }}</div>
    </Teleport>
  </span>`,
};
