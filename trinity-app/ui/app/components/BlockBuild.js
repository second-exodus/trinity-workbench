import { reactive, computed, watch, onBeforeUnmount } from 'vue';
import { t, back } from '../core/i18n.js';
import { api } from '../core/api.js';
import { frameFor, dropFrame, PARTS } from '../core/blockframe.js';
import BlockChat from './BlockChat.js';
import { Theme } from '../core/theme.js';
import { load, store } from '../core/storage.js';
import BackLink from './BackLink.js';
import ConfirmRow from './ConfirmRow.js';
import ChangePanel from './ChangePanel.js';
import { useUnsaved, leaveOk } from '../core/leave.js';

/**
 * Block bauen (design entwicklung/design/block-bauen.html v2): a block of the Übersicht has three parts —
 * Übersichts-Widget, Detail-Seite, Modal. On top the three as tiles, each the part live in its real frame
 * (a tile in the grid, a page under the "← Übersicht" head, a slide in the welcome), − + makes a tile
 * smaller or bigger (kept per part in the browser). Below the chat (BlockChat.js): Widget | Detail-Seite | Modal to
 * tick, Trinity writes only those, the tiles follow while she writes. A click on a tile's head opens that part on
 * its own screen: big preview or its code (Vorschau | Code), its trigger (Hook → Bedingung → Aktion), its own chat.
 * "Für Seite" (a new block): the page it goes on when saved, or only the library.
 * Design standard: Zurück above the head names where it was opened from (backTo), the title is the block's name,
 * Entfernen asks in the row, the ChangePanel below the tiles lists the files saving writes; leaving with unsaved
 * changes asks first (core/leave.js).
 */

const SPANS = [[3, '¼'], [4, '⅓'], [6, '½'], [8, '⅔'], [9, '¾'], [12, 'ganz']];
const NEEDS = ['tasks', 'commits', 'graph', 'skills', 'ki', 'pipelines', 'pipeline-runs'];
const FILE = { widget: 'widget.html', page: 'page.html', modal: 'modal.html' };
// a part starts from these: the kit's classes and texts through trinity.text (setup/ui-kit/KIT.md)
const START = {
  widget: "<div class=\"t-num t-in\" id=\"n\">…</div>\n<div class=\"t-sub\" id=\"what\"></div>\n<script>\n  // texts in the app's language (KIT.md): trinity.text picks it, else English\n  var T = { what: { de: 'Commits in den letzten 7 Tagen', en: 'Commits in the last 7 days' } };\n  document.getElementById('what').textContent = trinity.text(T.what);\n  trinity.data('commits').then(function (list) {\n    var week = list.filter(function (c) { return Date.now() - new Date(c.date) < 7 * 86400000; });\n    document.getElementById('n').textContent = trinity.number(week.length);\n  }).catch(function (e) { document.getElementById('n').textContent = e.message; });\n</script>\n",
  page: "<div class=\"t-list\" id=\"list\"></div>\n<script>\n  var T = { none: { de: 'Noch keine Commits.', en: 'No commits yet.' } };\n  var box = document.getElementById('list');\n  trinity.data('commits').then(function (list) {\n    if (!list.length) { box.className = 't-empty'; box.textContent = trinity.text(T.none); return; }\n    list.slice(0, 20).forEach(function (c) {\n      var r = document.createElement('div'); r.className = 't-row';\n      var m = document.createElement('span'); m.textContent = c.subject;\n      var a = document.createElement('span'); a.className = 't-hint'; a.textContent = c.author + ' · ' + trinity.ago(c.date);\n      r.appendChild(m); r.appendChild(a); box.appendChild(r);\n    });\n  }).catch(function (e) { box.textContent = e.message; });\n</script>\n",
  modal: "<h2 id=\"t\"></h2>\n<p class=\"t-sub\" id=\"s\"></p>\n<script>\n  var T = { title: { de: '{n} neue Einträge', en: '{n} new entries' } };\n  var ev = trinity.event || { neu: [] };\n  document.getElementById('t').textContent = trinity.text(T.title).replace('{n}', trinity.number(ev.neu.length));\n  document.getElementById('s').textContent = ev.neu.map(function (x) { return x.author || x.title || ''; }).filter(Boolean).join(', ');\n</script>\n",
};
const clone = x => JSON.parse(JSON.stringify(x));
const ZOOM = 'trinity-bb-zoom';
const trigOf = x => ({ hook: (x && x.hook) || '', mode: x && x.condition ? (x.condition.saved ? 'saved' : 'code') : 'none', saved: (x && x.condition && x.condition.saved) || '', code: (x && x.condition && x.condition.code) || '' });

export default {
  // pages: where a new block can go [{ key: 'team:0', scope, name, own }], current: the page one came from
  // backTo: the page it was opened from (Zurück), files: where blocks live (api.overview files)
  props: { block: { type: Object, default: null }, scope: { type: String, default: 'team' }, pages: { type: Array, default: () => [] }, current: { type: String, default: '' }, backTo: { type: String, default: '' }, files: { type: Object, default: null },
    // 'none': the block goes on no page of the Übersicht (a text page puts it into its text, PageView.js)
    place: { type: String, default: '' } },
  components: { BlockChat, BackLink, ConfirmRow, ChangePanel },
  emits: ['back', 'saved', 'remove'],
  setup(props, { emit }) {
    const b = props.block;
    const st = reactive({
      view: 'all', saving: false, msg: '', bad: false, kn: null, sure: false, more: false, codeView: false,
      // the tiles' sizes (1 klein, 2 normal, 4 groß, 6 ganze Breite) and what Trinity is writing right now
      zoom: { widget: 2, page: 2, modal: 2, ...(load(ZOOM, {}) || {}) }, writing: { widget: false, page: false, modal: false },
      // a block Trinity brings (scope 'app') becomes the project's own copy when saved
      id: b ? b.id : '', kind: b ? b.kind || '' : '', app: !!b && b.scope === 'app', title: b ? b.title : '', tpl: false, chats: Object.fromEntries(['block', ...PARTS].map(k => [k, { log: [], session: '' }])), span: b ? b.span : 6, who: b && b.scope !== 'app' ? b.scope : props.scope,
      needs: b ? [...b.needs] : ['commits'],
      // what the block may change after the person confirms (block.json → writes); kept as it is when saving here
      writes: b ? [...(b.writes || [])] : [],
      code: { widget: b ? b.html : START.widget, page: b ? b.page || '' : '', modal: b ? b.modal || '' : '' },
      trig: Object.fromEntries(PARTS.map(p => [p, trigOf(b && b.triggers[p])])),
      shown: { widget: '', page: '', modal: '' }, errors: { widget: '', page: '', modal: '' }, ok: { widget: false, page: false, modal: false },
      test: { widget: null, page: null, modal: null }, event: { widget: null, page: null, modal: null },
      // what the chat may change: a new block widget + page, a block from the library the parts that have code
      pick: b ? PARTS.filter(p => (p === 'widget' ? b.html : b[p]) && String(p === 'widget' ? b.html : b[p]).trim()) : ['widget', 'page'],
      target: props.place,
    });
    // Für Seite: the page one came from, if the block may go there (only for me: never a team page)
    const targets = computed(() => props.pages.filter(p => st.who === 'team' || p.scope === 'me'));
    function fitTarget() { if (st.target === 'none' || targets.value.some(p => p.key === st.target)) return; st.target = (targets.value.find(p => p.key === props.current) || targets.value[0] || { key: st.who === 'me' ? 'new:me' : 'none' }).key; }
    fitTarget();
    watch(() => st.who, fitTarget);
    const targetName = computed(() => { const p = props.pages.find(x => x.key === st.target); return p ? p.name : st.target === 'new:me' ? t('ov.page.mine') : ''; });
    for (const p of PARTS) st.shown[p] = st.code[p];
    // unsaved: something changed since opening or since the last "Speichern" (the chat's files count too)
    const snap = () => JSON.stringify([st.title, st.span, st.who, st.needs, st.code, st.trig]);
    const savedSnap = reactive({ v: snap(), had: { widget: !!(b && String(b.html || '').trim()), page: !!(b && String(b.page || '').trim()), modal: !!(b && String(b.modal || '').trim()) } });
    const dirty = computed(() => snap() !== savedSnap.v);
    useUnsaved(() => dirty.value);
    // the files saving writes (the ChangePanel): block.json and each part, new, changed or gone
    const slugOf = x => String(x || '').toLowerCase().replace(/ä/g, 'ae').replace(/ö/g, 'oe').replace(/ü/g, 'ue').replace(/ß/g, 'ss').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
    const changeFiles = computed(() => {
      const f = props.files || {};
      const base = (st.who === 'me' ? f.blocksMe || '.cache/overview-blocks' : f.blocksTeam || 'trinity-memory/overview/blocks') + '/' + (st.id && !st.app ? st.id : slugOf(st.title) || 'block');
      const isNew = !st.id || st.app;
      const out = [{ path: base + '/block.json', kind: isNew ? 'add' : 'mod' }];
      for (const p of PARTS) {
        const has = !!st.code[p].trim(), had = !isNew && savedSnap.had[p];
        if (has || had) out.push({ path: base + '/' + FILE[p], kind: has ? (had ? 'mod' : 'add') : 'del' });
      }
      return out;
    });
    // Abbrechen in the panel: back to what was saved last
    let savedState = JSON.parse(JSON.stringify({ title: st.title, span: st.span, who: st.who, needs: st.needs, code: st.code, trig: st.trig }));
    function revert() {
      const x = JSON.parse(JSON.stringify(savedState));
      Object.assign(st, { title: x.title, span: x.span, who: x.who, needs: x.needs, code: x.code, trig: x.trig });
      for (const p of PARTS) st.shown[p] = st.code[p];
      say('');
    }
    // the chats stay on this PC with the block (BlockChat.js keep); a block from the library brings them back
    const chatId = k => (st.id ? ('bau-' + st.who + '-' + st.id + '-' + k).toLowerCase().replace(/[^a-z0-9-]+/g, '-').slice(0, 64) : '');
    const blockKey = k => (st.id ? st.who + ':' + st.id + ':' + k : '');
    async function loadChats() {
      for (const k of ['block', ...PARTS]) {
        const id = chatId(k);
        if (!id) continue;
        try {
          const r = await api.aiChatOne(id);
          if (!r.ok || st.chats[k].log.length) continue;
          st.chats[k].session = r.chat.session || '';
          st.chats[k].log.push(...r.chat.messages.map(m => ({ role: m.role, content: m.content, done: true, error: m.error || '', files: [] })));
        } catch { /* none yet */ }
      }
    }
    if (b && b.scope !== 'app') loadChats();
    async function leave() { if (await leaveOk()) emit('back'); }
    api.kanaele().then(r => { st.kn = r; }).catch(() => { st.kn = { hooks: [], conditions: [], templates: [], sources: [] }; });

    // the preview follows the code, a moment after typing stops
    let timer = null;
    watch(() => [st.code.widget, st.code.page, st.code.modal], () => {
      clearTimeout(timer);
      timer = setTimeout(() => { for (const p of PARTS) { if (st.shown[p] !== st.code[p]) { st.shown[p] = st.code[p]; st.errors[p] = ''; st.ok[p] = false; } } }, 450);
    });
    // Hell / Dunkel in the preview: the whole app switches for a moment, so the part is seen as it really is; back on leaving
    const modeBefore = Theme.state.mode;
    const mode = computed(() => Theme.state.resolved);
    function setMode(m) { Theme.set({ mode: m }); }
    onBeforeUnmount(() => { clearTimeout(timer); for (const p of PARTS) dropFrame('bb-' + p); if (Theme.state.mode !== modeBefore) Theme.set({ mode: modeBefore }); });

    // a half-written file can fail: its error waits until she is done
    const frame = p => frameFor('bb-' + p, st.shown[p], st.needs, { event: st.event[p], max: st.view === 'all' ? (p === 'widget' ? 420 : 520) : p === 'widget' ? 520 : 2000, onError: m => { if (!st.writing[p]) st.errors[p] = m; }, onOk: () => { st.ok[p] = true; } });
    const sources = computed(() => (st.kn ? st.kn.sources.filter(s => s.on) : []));
    const hookName = id => { const h = st.kn && st.kn.hooks.find(x => x.id === id); return !h ? id : h.kind === 'source' ? t('kn.hook.source', { name: h.name }) : t('kn.hook.' + h.kind); };
    const condName = tr => (tr.mode === 'saved' ? ((st.kn && st.kn.conditions.find(c => c.id === tr.saved)) || { name: tr.saved }).name : tr.mode === 'code' ? t('bb.cond.own') : t('bb.cond.none'));
    const lines = s => (s.trim() ? s.trim().split('\n').length : 0);
    // what the chat knows: the block's name, what it may read, all three files and their triggers
    const trigText = p => { const tr = st.trig[p]; return tr.hook ? hookName(tr.hook) + ' · ' + condName(tr) + (tr.mode === 'code' && tr.code ? ' (' + tr.code + ')' : '') : ''; };
    const ctx = computed(() => ({ title: st.title, needs: st.needs, code: st.code, triggers: Object.fromEntries(PARTS.map(p => [p, trigText(p)])) }));
    // while she writes: the coming file into its tile, not into the editor yet
    function fromLive({ code, writing, done }) {
      for (const p of PARTS) st.writing[p] = !done && writing.includes(p);
      for (const [p, v] of Object.entries(code || {})) { st.shown[p] = v; st.errors[p] = ''; }
      if (done) for (const p of PARTS) st.shown[p] = st.code[p];
    }
    function zoomBy(p, d) { const steps = [1, 2, 4, 6]; const i = Math.max(0, Math.min(steps.length - 1, steps.indexOf(st.zoom[p]) + d)); st.zoom[p] = steps[i]; store(ZOOM, { ...st.zoom }); }
    function fromChat({ code, meta }) {
      say('');
      for (const [p, v] of Object.entries(code || {})) { st.code[p] = v; st.shown[p] = v; st.errors[p] = ''; }
      if (meta && typeof meta.title === 'string' && meta.title.trim()) st.title = meta.title.trim().slice(0, 80);
      if (meta && Array.isArray(meta.needs)) st.needs = meta.needs.filter(k => NEEDS.includes(k) || /^quelle:[a-z0-9-]+$/.test(k));
    }

    // what the editor sees at once: colors outside the tokens, data the block may not read
    function hints(p) {
      const out = [], c = st.code[p];
      if (/#[0-9a-fA-F]{3,8}(?![\w-])|\b(?:rgba?|hsla?)\(\s*\d/.test(c)) out.push(t('bb.rule.color'));
      for (const m of c.matchAll(/trinity\.data\(\s*["']([^"']+)["']/g)) if (!st.needs.includes(m[1])) out.push(t('bb.rule.need', { key: m[1] }));
      if (p === 'modal' && c.trim() && !/<h2[\s>]/.test(c)) out.push(t('bb.rule.h2'));
      if (p === 'page' && /zurück|back/i.test(c) && /<button|<a\s/i.test(c)) out.push(t('bb.rule.back'));
      // visible text written straight into the HTML does not follow the app's language
      const visible = c.replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>|<!--[\s\S]*?-->|<[^>]*>|&[a-z]+;|…/gi, ' ');
      if (/\p{L}{2,}/u.test(visible)) out.push(t('bb.rule.text'));
      return Array.from(new Set(out));
    }
    function toggleNeed(k) { const i = st.needs.indexOf(k); if (i < 0) st.needs.push(k); else st.needs.splice(i, 1); }
    function open(p) { if (!st.code[p].trim()) { st.code[p] = START[p]; st.shown[p] = st.code[p]; } st.view = p; st.codeView = false; if (st.trig[p].hook) test(p); }
    function fromTemplate(tp) {
      st.title = tp.title; st.span = tp.span; st.needs = [...tp.needs]; st.kind = tp.kind || '';
      st.code = { widget: tp.html, page: tp.page, modal: tp.modal };
      for (const p of PARTS) { st.shown[p] = st.code[p]; st.trig[p] = trigOf(tp.triggers[p]); }
      st.tpl = false;
      say(t('bb.template.done', { title: tp.title }));
    }
    function say(m, bad = false) { st.msg = m; st.bad = bad; }
    function tab(e) {
      const ta = e.target, s = ta.selectionStart;
      ta.value = ta.value.slice(0, s) + '  ' + ta.value.slice(ta.selectionEnd);
      ta.selectionStart = ta.selectionEnd = s + 2;
      ta.dispatchEvent(new Event('input'));
    }

    // Testen: the Bedingung against an example of its Hook (the last commits, what the Quelle last brought)
    async function test(p) {
      const tr = st.trig[p];
      if (!tr.hook) { st.test[p] = null; return; }
      const code = tr.mode === 'code' ? tr.code : tr.mode === 'saved' ? ((st.kn && st.kn.conditions.find(c => c.id === tr.saved)) || {}).code || '' : '';
      try {
        const r = await api.kanaeleTest(code, tr.hook);
        st.test[p] = r.result; st.event[p] = r.event;
      } catch (e) { st.test[p] = { ok: false, error: e.message }; }
    }

    async function save(commit = true) {
      if (!st.title.trim()) { st.view = 'all'; return say(t('bb.title.need'), true); }
      st.saving = true; say('');
      const triggers = {};
      for (const p of PARTS) {
        const tr = st.trig[p];
        if (!tr.hook) continue;
        triggers[p] = { hook: tr.hook, condition: tr.mode === 'saved' && tr.saved ? { saved: tr.saved } : tr.mode === 'code' && tr.code.trim() ? { code: tr.code } : null };
      }
      try {
        const r = await api.overviewBlock({ id: st.id, kind: st.kind, title: st.title, span: st.span, needs: st.needs, writes: st.writes, html: st.code.widget, page: st.code.page, modal: st.code.modal, scope: st.who, triggers }, st.who === 'team' && commit !== false);
        if (!r.ok) return say(r.error, true);
        // new: saved for the first time (a second "Speichern" does not put it on a page again)
        const isNew = !st.id || st.app;
        st.id = r.block.id;
        savedSnap.v = snap(); savedSnap.had = { widget: !!st.code.widget.trim(), page: !!st.code.page.trim(), modal: !!st.code.modal.trim() };
        savedState = JSON.parse(JSON.stringify({ title: st.title, span: st.span, who: st.who, needs: st.needs, code: st.code, trig: st.trig }));
        emit('saved', { block: r.block, blocks: r.blocks, isNew: isNew && !b, target: st.target });
        st.app = false;
        const on = isNew && !b ? (st.target === 'none' ? '' : targetName.value) : '';
        say(isNew && !b && st.target === 'none' ? t('bb.saved.lib') : on ? t(r.block.committed ? 'bb.saved.commit.on' : 'bb.saved.on', { page: on }) : r.block.committed ? t('bb.saved.commit') : t('bb.saved'));
        // the chats so far stay with the block from now on
        for (const k of ['block', ...PARTS]) keepChat(k);
        return true;
      } catch (e) { say(e.message, true); } finally { st.saving = false; }
    }

    // after the first Speichern the chats so far go with the block (later answers: BlockChat.js keep)
    function keepChat(k) {
      const messages = st.chats[k].log.filter(m => m.content && (m.role === 'user' || m.done)).map(m => ({ role: m.role, content: m.content, ...(m.error ? { error: m.error } : {}) }));
      if (!messages.length || !chatId(k)) return;
      api.aiChatSave({ id: chatId(k), block: blockKey(k), title: st.title + ' · ' + (k === 'block' ? t('bc.h.block') : t('bb.part.' + k)), session: st.chats[k].session || '', messages }).catch(() => {});
    }
    const trigLine = p => (st.trig[p].hook ? hookName(st.trig[p].hook) + ' · ' + condName(st.trig[p]) : t('bb.trig.none'));
    return { changeFiles, revert, dirty, leave, targets, targetName, chatId, blockKey, fromLive, zoomBy, trigLine, mode, setMode, ctx, fromChat, st, t, back, SPANS, NEEDS, FILE, PARTS, frame, sources, hookName, condName, lines, hints, toggleNeed, open, fromTemplate, tab, test, save, emit };
  },
  template: `
  <div class="bb">
    <div class="page-head ue-bbhead">
      <BackLink v-if="st.view === 'all'" :name="backTo || t('bb.back.overview')" @back="emit('back')" />
      <button v-else class="link back-link" type="button" @click="st.view = 'all'"><span aria-hidden="true">{{ back() === '←' ? '‹' : '›' }}</span> {{ t('bb.back.build') }}</button>
      <div class="pd-top">
        <div class="ag-head">
          <h3 class="h">{{ st.view === 'all' ? (st.title || t('bb.title.new')) : t('bb.part.' + st.view) }}<small v-if="st.view !== 'all'" class="bb-file">{{ FILE[st.view] }}</small></h3>
          <span class="hintline">{{ st.view === 'all' ? t('ue.bb.kind') : t('bb.of', { title: st.title || t('bb.noname') }) }}<template v-if="dirty"> · {{ t('bb.unsaved') }}</template></span>
          <span v-if="st.view !== 'all'" class="seg bb-parts" role="group" :aria-label="t('bb.parts')">
            <button v-for="p in PARTS" :key="p" type="button" :aria-pressed="String(st.view === p)" @click="open(p)">{{ t('bb.part.' + p) }}</button>
          </span>
        </div>
        <span class="pd-acts">
          <button v-if="st.id && !st.app && st.view === 'all'" class="link" type="button" :aria-expanded="String(st.sure)" @click="st.sure = !st.sure">{{ t('ds.delete') }}</button>
          <span v-if="st.view !== 'all'" class="seg" role="group" :aria-label="t('bb.view')">
            <button type="button" :aria-pressed="String(!st.codeView)" @click="st.codeView = false">{{ t('bb.view.preview') }}</button>
            <button type="button" :aria-pressed="String(st.codeView)" @click="st.codeView = true">{{ t('bb.view.code') }}</button>
          </span>
          <button class="btn primary" type="button" :disabled="st.saving" @click="save()">{{ t('bb.save') }}</button>
        </span>
      </div>
    </div>
    <ConfirmRow v-if="st.sure && st.id && !st.app" :question="t('ue.bb.ask', { title: st.title || t('bb.noname') })" @yes="emit('remove', { id: st.id, scope: st.who })" @no="st.sure = false" />
    <p v-if="st.msg && st.bad" class="err" role="alert"><b>{{ st.msg }}</b></p>
    <p v-else-if="st.msg" class="share-msg ue-bbmsg" aria-live="polite">{{ st.msg }}</p>

    <!-- the whole block: the three parts as tiles, the chat below -->
    <template v-if="st.view === 'all'">
      <div class="bb-meta locks">
        <label class="bb-name">{{ t('bb.name') }}<input class="inp b" v-model="st.title" :placeholder="t('bb.name.ph')"></label>
        <label>{{ t('ov.width') }}<select class="inp" v-model.number="st.span"><option v-for="s in SPANS" :key="s[0]" :value="s[0]">{{ s[1] === 'ganz' ? t('ov.full') : s[1] }}</option></select></label>
        <label>{{ t('ov.applies') }}<select class="inp" v-model="st.who" :disabled="!!st.id && !st.app"><option value="team">{{ t('ov.applies.team') }}</option><option value="me">{{ t('ov.applies.me') }}</option></select></label>
        <label v-if="!st.id || st.app">{{ t('bb.target') }}<select class="inp" v-model="st.target" data-trinity="block.target">
          <option v-for="p in targets" :key="p.key" :value="p.key">{{ p.name }}{{ p.own ? " · " + t("bb.target.own") : "" }}{{ p.scope === "me" ? " · " + t("ov.applies.me") : "" }}</option>
          <option v-if="st.who === 'me' && !targets.length" value="new:me">{{ t('ov.page.mine') }}</option>
          <option value="none">{{ t('bb.target.none') }}</option>
        </select></label>
        <div class="bb-tpl">
          <button class="link" type="button" :aria-expanded="String(st.more)" @click="st.more = !st.more">{{ t('ov.c.may') }} {{ st.more ? '▾' : '▸' }}</button>
          <span class="hintline">{{ st.needs.map(k => k.startsWith('quelle:') ? k.slice(7) : t('ov.c.need.' + k)).join(' · ') || '–' }}</span>
          <template v-if="!st.id && st.kn && st.kn.templates.length">
            <button class="link" type="button" :aria-expanded="String(st.tpl)" @click="st.tpl = !st.tpl">{{ t('bb.template') }} {{ st.tpl ? '▾' : '▸' }}</button>
            <template v-if="st.tpl"><button v-for="tp in st.kn.templates" :key="tp.id" class="link accent" type="button" @click="fromTemplate(tp)">{{ tp.title }}</button></template>
          </template>
        </div>
        <div v-if="st.more" class="bb-needs bb-wide">
          <span v-for="k in NEEDS" :key="k" class="ue-need"><button class="cb" type="button" role="checkbox" :aria-checked="String(st.needs.includes(k))" :aria-label="t('ov.c.need.' + k)" @click="toggleNeed(k)"></button> {{ t('ov.c.need.' + k) }} <code>trinity.data('{{ k }}')</code></span>
          <span v-for="s in sources" :key="s.id" class="ue-need"><button class="cb" type="button" role="checkbox" :aria-checked="String(st.needs.includes('quelle:' + s.id))" :aria-label="t('bb.need.source', { name: s.name })" @click="toggleNeed('quelle:' + s.id)"></button> {{ t('bb.need.source', { name: s.name }) }} <code>trinity.data('quelle:{{ s.id }}')</code></span>
          <p class="hintline">{{ t('ov.c.nothingelse') }}</p>
        </div>
      </div>

      <div class="bb-tiles" data-trinity="block.tiles">
        <section v-for="p in PARTS" :key="p" class="bb-tile locks" :class="{ on: st.writing[p], empty: !st.code[p].trim() }" :style="{ gridColumn: 'span ' + st.zoom[p] }" :data-trinity="'block.tile.' + p">
          <div class="bb-th">
            <button class="bb-tn" type="button" :title="t('bb.open')" @click="open(p)">
              <b>{{ t('bb.part.' + p) }} <span v-if="st.writing[p]" class="bb-writing"><i aria-hidden="true"></i>{{ t('bc.writing') }}</span></b>
              <small><code>{{ FILE[p] }}</code> · {{ st.code[p].trim() ? t('bb.lines', { n: lines(st.code[p]) }) : (p === 'widget' ? t('bb.required') : t('bb.notyet')) }} · {{ t('bb.where.' + p) }}</small>
            </button>
            <span class="bb-zoom" role="group" :aria-label="t('bb.zoom')">
              <button type="button" :aria-label="t('bb.zoom.out')" :title="t('bb.zoom.out')" :disabled="st.zoom[p] <= 1" @click="zoomBy(p, -1)">−</button>
              <button type="button" :aria-label="t('bb.zoom.in')" :title="t('bb.zoom.in')" :disabled="st.zoom[p] >= 6" @click="zoomBy(p, 1)">+</button>
            </span>
          </div>
          <div class="bb-tv">
            <template v-if="st.shown[p].trim()">
              <div v-if="p === 'widget'" class="bb-grid">
                <div class="locks ov-card" :style="{ gridColumn: 'span ' + (st.zoom[p] >= 4 ? st.span : 12) }">
                  <div class="ov-ch"><span class="ov-t"><b>{{ st.title || t('bb.noname') }}</b></span></div>
                  <iframe class="ov-frame" sandbox="allow-scripts" data-frame="bb-widget" :title="st.title" :srcdoc="frame('widget')"></iframe>
                </div>
              </div>
              <div v-else-if="p === 'page'" class="locks bb-pagefr">
                <div class="bp-head"><span class="link">{{ back() === '←' ? '‹' : '›' }} {{ backTo || t('bb.back.overview') }}</span><b>{{ st.title || t('bb.noname') }}</b></div>
                <iframe class="ov-frame" sandbox="allow-scripts" data-frame="bb-page" :title="st.title" :srcdoc="frame('page')"></iframe>
              </div>
              <div v-else class="bb-modalfr">
                <div class="nw-box">
                  <div class="nw-top"><div class="nw-seg"><i class="on"></i><i></i><i></i></div></div>
                  <iframe class="ov-frame" sandbox="allow-scripts" data-frame="bb-modal" :title="st.title" :srcdoc="frame('modal')"></iframe>
                </div>
              </div>
              <p v-if="st.errors[p]" class="err bb-err" role="alert"><b>{{ st.errors[p] }}</b></p>
            </template>
            <div v-else class="bb-tempty"><span>{{ t('bb.empty.part', { part: t('bb.part.' + p) }) }}</span></div>
          </div>
          <div class="bb-tf"><span>{{ trigLine(p) }}</span><button class="link accent" type="button" @click="open(p)">{{ st.code[p].trim() ? t('bb.open') : t('bb.create') }} ›</button></div>
        </section>
      </div>

      <BlockChat part="block" :ctx="ctx" :rules="st.kn ? st.kn.rules || '' : ''" :talk="st.chats.block" :pick="st.pick" :chat-id="chatId('block')" :block-key="blockKey('block')"
        :unsaved="dirty" :place="st.id && !st.app ? '' : targetName" @pick="v => { st.pick = v; }" @live="fromLive" @apply="fromChat" />

      <!-- what saving writes (design standard D.2); the special build view stays, only saving looks like everywhere -->
      <ChangePanel v-if="dirty" class="ue-chg" :input="st.code" :files="changeFiles" dirty only :commit="st.who === 'team'" :saving="st.saving" @save="save(true)" @save-only="save(false)" @cancel="revert" />
    </template>

    <!-- one part on its own screen: big preview or its code, its trigger, its own chat -->
    <template v-else>
      <div v-if="st.codeView" class="bb-code">
        <textarea class="inp mono" v-model="st.code[st.view]" spellcheck="false" :aria-label="FILE[st.view]" @keydown.tab.prevent="tab"></textarea>
        <ul v-if="hints(st.view).length" class="bb-hints"><li v-for="h in hints(st.view)" :key="h">{{ h }}</li></ul>
      </div>
      <div v-else class="bb-prev bb-big">
        <div class="bb-prevh"><span class="hintline">{{ t('bb.preview.' + st.view) }} <span v-if="st.writing[st.view]" class="bb-writing"><i aria-hidden="true"></i>{{ t('bc.writing') }}</span></span>
          <span class="seg" role="group" :aria-label="t('bb.mode')"><button v-for="m in ['light', 'dark']" :key="m" type="button" :aria-pressed="String(mode === m)" @click="setMode(m)">{{ t('bb.mode.' + m) }}</button></span></div>
        <div v-if="st.view === 'widget'" class="bb-grid">
          <div class="locks ov-card" :style="{ gridColumn: 'span ' + st.span }">
            <div class="ov-ch"><span class="ov-t"><b>{{ st.title || t('bb.noname') }}</b></span></div>
            <iframe class="ov-frame" sandbox="allow-scripts" data-frame="bb-widget" :title="st.title" :srcdoc="frame('widget')"></iframe>
          </div>
          <i v-if="st.span < 12" class="bb-ghost" :style="{ gridColumn: 'span ' + (12 - st.span) }"></i>
        </div>
        <div v-else-if="st.view === 'page'" class="locks bb-pagefr">
          <div class="bp-head"><span class="link">{{ back() === '←' ? '‹' : '›' }} {{ backTo || t('bb.back.overview') }}</span><b>{{ st.title || t('bb.noname') }}</b></div>
          <iframe class="ov-frame" sandbox="allow-scripts" data-frame="bb-page" :title="st.title" :srcdoc="frame('page')"></iframe>
        </div>
        <div v-else class="bb-modalfr">
          <div class="nw-box">
            <div class="nw-top"><div class="nw-seg"><i class="on"></i><i></i><i></i></div><div class="nw-meta"><span>{{ t('nw.since') }}</span><span>1 / 3</span></div></div>
            <iframe class="ov-frame" sandbox="allow-scripts" data-frame="bb-modal" :title="st.title" :srcdoc="frame('modal')"></iframe>
            <div class="nw-foot"><span class="link">{{ t('nw.page') }}</span><span class="btn primary">{{ t('nw.next') }}</span></div>
          </div>
        </div>
        <p v-if="st.errors[st.view]" class="err bb-err" role="alert"><b>{{ st.errors[st.view] }}</b></p>
      </div>

      <details class="locks bb-trig" :open="!!st.trig[st.view].hook">
        <summary><h4>{{ t('bb.trig.h') }}<span>{{ trigLine(st.view) }}</span></h4></summary>
        <div class="bb-row">
          <span class="bb-k">{{ t('bb.hook') }}<small>{{ t('bb.hook.q') }}</small></span>
          <select class="inp" v-model="st.trig[st.view].hook" :aria-label="t('bb.hook')" @change="test(st.view)">
            <option value="">{{ t('bb.hook.none') }}</option>
            <option v-for="h in (st.kn ? st.kn.hooks : [])" :key="h.id" :value="h.id">{{ hookName(h.id) }}</option>
          </select>
        </div>
        <template v-if="st.trig[st.view].hook">
          <div class="bb-row">
            <span class="bb-k">{{ t('bb.cond') }}<small>{{ t('bb.cond.q') }}</small></span>
            <div class="bb-cond">
              <select class="inp" :value="st.trig[st.view].mode === 'saved' ? 'saved:' + st.trig[st.view].saved : st.trig[st.view].mode" :aria-label="t('bb.cond')"
                @change="e => { const v = e.target.value; if (v.startsWith('saved:')) { st.trig[st.view].mode = 'saved'; st.trig[st.view].saved = v.slice(6); } else st.trig[st.view].mode = v; test(st.view); }">
                <option value="none">{{ t('bb.cond.none') }}</option>
                <option v-for="c in (st.kn ? st.kn.conditions : [])" :key="c.id" :value="'saved:' + c.id">{{ t('bb.cond.saved', { name: c.name }) }}</option>
                <option value="code">{{ t('bb.cond.own') }}</option>
              </select>
              <textarea v-if="st.trig[st.view].mode === 'code'" class="inp mono bb-condcode" v-model="st.trig[st.view].code" spellcheck="false" :placeholder="t('bb.cond.ph')" @keydown.tab.prevent="tab"></textarea>
              <div class="bb-test">
                <button class="btn" type="button" @click="test(st.view)">{{ t('bb.test') }}</button>
                <p v-if="st.test[st.view] && !st.test[st.view].ok" class="err" role="alert"><b>{{ st.test[st.view].error }}</b></p>
                <span v-else-if="st.test[st.view]" class="share-msg">{{ st.test[st.view].value ? t('bb.test.yes', { n: (st.event[st.view] && st.event[st.view].neu || []).length }) : t('bb.test.no', { n: (st.event[st.view] && st.event[st.view].neu || []).length }) }}</span>
              </div>
            </div>
          </div>
          <div class="bb-row">
            <span class="bb-k">{{ t('bb.action') }}<small>{{ t('bb.action.q') }}</small></span>
            <span class="bb-av"><b>{{ t('bb.action.' + st.view) }}</b> <span class="hintline">{{ t('bb.action.' + st.view + '.else') }}</span></span>
          </div>
        </template>
        <p v-else class="hintline bb-pad">{{ t('bb.nohook.' + st.view) }}</p>
      </details>

      <BlockChat :key="st.view" :part="st.view" :ctx="ctx" :rules="st.kn ? st.kn.rules || '' : ''" :talk="st.chats[st.view]" :chat-id="chatId(st.view)" :block-key="blockKey(st.view)"
        :unsaved="dirty" :place="st.id && !st.app ? '' : targetName" @live="fromLive" @apply="fromChat" />
    </template>
  </div>`,
};
