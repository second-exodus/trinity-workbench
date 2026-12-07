import { reactive, ref, onMounted, onBeforeUnmount, watch, nextTick } from 'vue';
import { t } from '../core/i18n.js';
import { api } from '../core/api.js';
import { tools, provide, toolOf } from '../core/tools.js';
import { mdToHtml } from '../core/tasks.js';
import { codemirror, modeFor } from '../core/vendor.js';
import { screen } from '../core/screen.js';

/**
 * The editor in the dock (kind editor): the tool's folder on the left, one file on the right (CodeMirror 5,
 * vendored). Strg+S saves; a file changed on disk meanwhile is not overwritten (engine/lib/tools.js).
 * „+ Neue Datei“ above the tree: a name (folders with /), in the folder of the open file; it is made and opened.
 * tools.edit (core/tools.js openInEditor, a file card in the chat, Trinity's trinity_tool open): that file is shown.
 * A Markdown file opens as it reads (Ansehen); „Bearbeiten“ shows its text, „Ansehen“ the page again, unsaved changes too.
 * What is open is what Trinity reads along (core/tools.js → provide).
 */
export default {
  props: { id: { type: String, required: true }, visible: { type: Boolean, default: true } },
  setup(props) {
    const host = ref(null);
    const st = reactive({ dirs: { '': null }, open: { '': true }, file: '', mtime: 0, dirty: false, msg: '', bad: false, saving: false, view: 'edit', html: '', scope: '', ver: 0 });
    // scope: the console whose Arbeitsstand is shown (the „2 Versionen“ of Mitarbeiten), empty: the tool's folder
    const sc = () => (st.scope ? { console: st.scope } : {});
    const isMd = p => /\.(md|markdown|mdx)$/i.test(String(p || ''));
    // pictures and links in the page resolve against the file's folder in the project (the editor may sit in a subfolder)
    function render() {
      const sub = String((toolOf(props.id) || {}).dir || '{project}').replace(/\\/g, '/').replace(/^\{project\}\/?/, '').replace(/\/+$/, '');
      const folder = st.file.includes('/') ? st.file.slice(0, st.file.lastIndexOf('/')) : '';
      st.html = mdToHtml(cm ? cm.getValue() : '', { base: [sub, folder].filter(Boolean).join('/') });
    }
    function view(v) {
      st.view = v;
      if (v === 'read') render();
      else nextTick(() => { if (cm) { cm.refresh(); cm.focus(); } });
    }
    let cm = null, alive = true;

    async function loadDir(p) {
      try { const r = await api.toolGet('fs/list', { id: props.id, path: p, ...sc() }, tools.key); st.dirs[p] = r.ok ? r.items : []; if (!r.ok) say(r.error); }
      catch { st.dirs[p] = []; say('net'); }
    }
    function toggle(item) {
      if (!item.dir) return openFile(item.path);
      st.open[item.path] = !st.open[item.path];
      if (st.open[item.path] && !st.dirs[item.path]) loadDir(item.path);
    }
    // the tree flattened: what is open shows its children, indented
    function rows(p = '', depth = 0, out = []) {
      for (const it of st.dirs[p] || []) { out.push({ ...it, depth }); if (it.dir && st.open[it.path]) rows(it.path, depth + 1, out); }
      return out;
    }
    function say(code, ok) { st.bad = !ok; st.msg = ok ? code : t('tl.err.' + (code || 'other'), { cmd: '' }); }

    async function openFile(p) {
      if (st.dirty && st.file !== p) { confirmLeave.value = p; return; }
      confirmLeave.value = '';
      try {
        const r = await api.toolGet('fs/read', { id: props.id, path: p, ...sc() }, tools.key);
        if (!r.ok) return say(r.error);
        st.file = r.path; st.mtime = r.mtime; st.msg = '';
        if (cm) { cm.setOption('mode', modeFor(r.path)); cm.setValue(r.text); cm.clearHistory(); }
        st.dirty = false;
        view(isMd(r.path) ? 'read' : 'edit');
        await showVersions();
      } catch { say('net'); }
    }

    // ── Mitarbeiten: the places that differ, under their line, each decided on its own ──
    let widgets = [];
    const node = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text !== undefined) e.textContent = text; return e; };
    async function showVersions() {
      for (const w of widgets) w.clear();
      widgets = []; st.ver = 0;
      if (!st.scope || !cm || !st.file) return;
      let r; try { r = await api.werkraumVersions(); } catch { return; }
      const v = (((r && r.versions) || {})[st.scope] || []).find(x => x.path === st.file);
      if (!v) return;
      st.ver = v.hunks.length;
      for (const h of v.hunks) {
        const box = node('div', 'tl-ver'), two = node('div', 'tl-ver2'), acts = node('div', 'kb-askb');
        box.append(node('b', '', t('tl.ver.title', { line: h.line })));
        for (const [label, text] of [[t('tl.ver.mine'), h.mine], [t('tl.ver.theirs', { name: v.by }), h.theirs]]) { const c = node('div'); c.append(node('small', '', label), node('pre', '', text)); two.append(c); }
        for (const [label, keep, cls] of [[t('tl.ver.keep'), 'mine', 'btn sm'], [t('tl.ver.take', { name: v.by }), 'theirs', 'btn sm'], [t('tl.ver.ai'), 'ai', 'btn primary sm']]) {
          const b = node('button', cls, label); b.type = 'button'; b.onclick = () => decide(h.i, keep); acts.append(b);
        }
        box.append(two, acts);
        widgets.push(cm.addLineWidget(Math.max(0, h.line - 1), box, { coverGutter: false, noHScroll: true }));
      }
    }
    async function decide(hunk, keep) {
      if (st.dirty) return say('dirty');
      const r = await api.werkraumPost('version', { console: st.scope, path: st.file, hunk, keep }).catch(() => ({ ok: false }));
      if (!r.ok) return say(r.error);
      await openFile(st.file);
    }
    async function scopeTo(c) {
      if (c === st.scope) return;
      st.scope = c; st.dirs = { '': null }; st.open = { '': true };
      await loadDir('');
    }
    async function leaveScope() {
      await scopeTo('');
      st.file = ''; st.ver = 0; st.dirty = false;
      for (const w of widgets) w.clear();
      widgets = [];
      if (cm) cm.setValue('');
      st.dirty = false;
    }
    const confirmLeave = ref('');

    // a new file: where the open file is, else at the top
    const fresh = reactive({ on: false, name: '' }), freshIn = ref(null);
    const here = () => (st.file.includes('/') ? st.file.slice(0, st.file.lastIndexOf('/') + 1) : '');
    function startNew() { fresh.on = true; fresh.name = here(); nextTick(() => { const el = freshIn.value; if (el) { el.focus(); el.setSelectionRange(el.value.length, el.value.length); } }); }
    // a file shown: the folders on the way open (their lists read again when asked: something new is in them)
    async function reveal(p, fresh = false) {
      const parts = String(p).split('/'); let dir = '';
      if (fresh) await loadDir('');
      for (const part of parts.slice(0, -1)) { dir = dir ? dir + '/' + part : part; st.open[dir] = true; if (fresh || !st.dirs[dir]) await loadDir(dir); }
      await openFile(p);
      await nextTick();
      const on = host.value && host.value.closest('.tl-ed')?.querySelector('.tl-file.on');
      if (on) on.scrollIntoView({ block: 'nearest' });
    }
    async function makeNew() {
      const p = fresh.name.trim().replace(/\\/g, '/').replace(/^\/+/, '');
      if (!p || p.endsWith('/')) return say('name');
      if (st.dirty) { confirmLeave.value = ''; say('dirty'); return; }
      try {
        const r = await api.toolPost('fs/write', { id: props.id, path: p, text: '', create: true, ...sc() }, tools.key);
        if (!r.ok) return say(r.error);
        fresh.on = false; fresh.name = '';
        await reveal(r.path, true);
      } catch { say('net'); }
    }

    async function save() {
      if (!st.file || st.saving || !cm) return;
      st.saving = true;
      try {
        const r = await api.toolPost('fs/write', { id: props.id, path: st.file, text: cm.getValue(), mtime: st.mtime, ...sc() }, tools.key);
        if (r.ok) { st.mtime = r.mtime; st.dirty = false; say(t('tl.ed.saved'), true); } else say(r.error);
      } catch { say('net'); }
      st.saving = false;
    }

    onMounted(async () => {
      loadDir('');
      let CM;
      try { CM = await codemirror(); } catch { say('vendor'); return; }
      if (!alive) return;
      cm = CM(host.value, { lineNumbers: true, indentUnit: 2, tabSize: 2, lineWrapping: false, value: '', extraKeys: { 'Ctrl-S': save, 'Cmd-S': save } });
      cm.on('change', () => { st.dirty = true; });
      provide(props.id, () => ({ path: st.file, text: cm ? cm.getValue() : '' }));
      await nextTick(); cm.refresh();
      ask();
      // measured again once the mono font is there (measured with the fallback, the cursor sits beside the text)
      if (document.fonts) document.fonts.ready.then(() => { if (alive && cm) cm.refresh(); });
    });
    watch(() => screen.zoom, () => { if (cm) nextTick(() => cm.refresh()); });
    watch(() => props.visible, v => { if (v && cm) nextTick(() => cm.refresh()); });
    // asked from outside to show a file (it may come before CodeMirror is there: then right after it is)
    let shown = 0;
    const ask = async () => { const e = tools.edit; if (!e || e.id !== props.id || e.n === shown || !cm) return; shown = e.n; await scopeTo(e.console || ''); await reveal(e.path); };
    watch(() => tools.edit, ask);
    onBeforeUnmount(() => { alive = false; provide(props.id, null); });
    return { leaveScope, t, host, st, rows, toggle, save, confirmLeave, openFile, fresh, freshIn, startNew, makeNew, isMd, view };
  },
  template: `
  <div class="tl-ed">
    <nav class="tl-files" :aria-label="t('tl.ed.files')">
      <button v-if="!fresh.on" type="button" class="tl-file tl-new" @click="startNew">+ {{ t('tl.ed.new') }}</button>
      <form v-else class="tl-newf" @submit.prevent="makeNew">
        <input ref="freshIn" v-model="fresh.name" class="inp mono" spellcheck="false" :placeholder="t('tl.ed.new.ph')" :aria-label="t('tl.ed.new')" @keydown.esc.prevent="fresh.on = false">
      </form>
      <button v-for="it in rows()" :key="it.path" type="button" class="tl-file" :class="{ on: it.path === st.file, dir: it.dir }"
        :style="{ paddingInlineStart: (8 + it.depth * 12) + 'px' }" :title="it.path" @click="toggle(it)">
        <span aria-hidden="true">{{ it.dir ? (st.open[it.path] ? '▾' : '▸') : '' }}</span>{{ it.name }}
      </button>
    </nav>
    <div class="tl-edmain">
      <div class="tl-edbar">
        <code class="tl-path">{{ st.file || t('tl.ed.pick') }}</code>
        <span v-if="st.ver" class="kb-wt">{{ t('tb.ver') }}</span>
        <button v-if="st.scope" class="link" type="button" @click="leaveScope">{{ t('tl.ver.back') }}</button>
        <span v-if="st.dirty" class="tl-dirty">{{ t('tl.ed.dirty') }}</span>
        <span v-if="st.msg" class="hintline" :class="{ 'mcp-miss': st.bad }" role="status">{{ st.msg }}</span>
        <span class="aic-sp"></span>
        <template v-if="confirmLeave">
          <span class="hintline">{{ t('tl.ed.leave') }}</span>
          <button class="link" type="button" @click="st.dirty = false; openFile(confirmLeave)">{{ t('tl.ed.discard') }}</button>
          <button class="link" type="button" @click="confirmLeave = ''">{{ t('ssk.cancel') }}</button>
        </template>
        <span v-if="isMd(st.file)" class="seg"><button type="button" :aria-pressed="String(st.view === 'read')" @click="view('read')">{{ t('tl.ed.read') }}</button><button type="button" :aria-pressed="String(st.view === 'edit')" @click="view('edit')">{{ t('tl.ed.edit') }}</button></span>
        <button class="btn" type="button" :disabled="!st.file || !st.dirty || st.saving" @click="save">{{ t('tl.ed.save') }}</button>
      </div>
      <div class="tl-edbody">
        <div ref="host" class="tl-cm"></div>
        <div v-if="isMd(st.file) && st.view === 'read'" class="tl-prev"><div class="td-doc" v-html="st.html"></div></div>
      </div>
    </div>
  </div>`,
};
