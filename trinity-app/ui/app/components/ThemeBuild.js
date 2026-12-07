import DesignParts from './DesignParts.js';
import { reactive, computed, onMounted } from 'vue';
import { t } from '../core/i18n.js';
import { api } from '../core/api.js';
import { Theme, designKey, themeById, specOfTheme } from '../core/theme.js';
import { look, useTheme, ownDesign } from '../core/look.js';
import { Design, versions, defaultColor, parse, stringify } from '../core/design.js';
import DesignPreview from './DesignPreview.js';
import { startDesignWorkbench } from '../core/design-workbench.js';
import { newDesignId, saveDesign } from '../core/design-save.js';
import DesignTune from './DesignTune.js';
import ThemeChat from './ThemeChat.js';
import ConfirmRow from './ConfirmRow.js';
import { useUnsaved } from '../core/leave.js';

/**
 * Theme bauen (design entwicklung/design/theme-bauen.html): an own theme, built like a block. Above the screens of the
 * workbench as tiles (Hell, Dunkel) with − +, in the middle the configurator (DesignTune on the draft: Farbe,
 * Hintergrund, Material, Form, Bewegung, the 14 elements) and the JSON, below the chat with Trinity. The workbench
 * itself does not change until "Anwenden". "Speichern" writes the theme file (engine/lib/themes.js): me =
 * ~/.trinity/themes, team = the project's themes folder, committed. With the design the file keeps the colours worked
 * out for Hell and Dunkel, so it still looks the same if a design type is gone after an update.
 *
 * start: { id } an own theme · { design, name } a new one (from the look, a type, Trinity or JSON) · focus: 'type' | 'chat'
 */
const clone = o => JSON.parse(JSON.stringify(o));
const MODES = [['both', ['light', 'dark']], ['light', ['light']], ['dark', ['dark']]];

export default {
  components: { ConfirmRow, DesignPreview, DesignTune, ThemeChat, DesignParts },
  props: { start: { type: Object, required: true } },
  emits: ['close'],
  setup(props, { emit }) {
    const own = props.start.id ? themeById(props.start.id) : null;
    const first = clone(props.start.design || (own ? specOfTheme(own) : null) || { type: 'calm', version: 'trinity', changes: {} });
    // the draft: what the configurator, the JSON and the chat change ({ design } like the look, so DesignTune can work on it)
    const draft = reactive({ design: { changes: {}, ...ownDesign(first) }, name: props.start.name ?? own?.name ?? '' });
    const st = reactive({
      id: own ? own.id : '', scope: props.start.scope || own?.scope || 'me', modes: props.start.modes || (own?.modes ? [...own.modes] : ['light', 'dark']),
      json: '', jsonOpen: false, jsonMsg: '', msg: '', bad: false, saving: false, leave: false, sure: false,
      talk: { log: [], session: '' }, savedAs: '', previewMode: Theme.state.resolved, uploading: false, uploadError: '',
    });
    const original = reactive(own ? { id: own.id, scope: own.scope } : {});
    const temporaryId = 'design-' + crypto.randomUUID();
    const startRef = draft.design.assetRef || (own ? designKey(own.scope, own.id) : '');
    const [startScope, startId] = startRef.split('/');
    const uploadTarget = startId ? { scope: startScope, id: startId } : { scope: 'me', id: temporaryId };
    if (startRef) draft.design.assetRef = startRef;
    async function upload({ kind, field, file }) {
      if (st.uploading || st.saving) return;
      st.uploading = true;
      st.uploadError = '';
      try {
        const video = /[.](mp4|webm)$/i.test(file.name);
        if (file.size > (kind === 'fonts' ? 4 : video ? 25 : 10) * 1024 ** 2) throw new Error('size');
        const data = await new Promise((resolve, reject) => {
          const reader = new FileReader();
          reader.onload = () => resolve(String(reader.result).split(',')[1]);
          reader.onerror = reject;
          reader.readAsDataURL(file);
        });
        const req = await fetch('/api/designs/upload', { method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ ...uploadTarget, kind, name: file.name, data }) });
        const r = await req.json();
        if (!r.ok) throw new Error(r.error);
        const section = kind === 'fonts' ? 'font' : 'images';
        draft.design[section] = { ...draft.design[section], [field]: r.name };
        draft.design.assetRef = designKey(uploadTarget.scope, uploadTarget.id);
      } catch { st.uploadError = t('dp.uploadFail'); }
      finally { st.uploading = false; }
    }
    const snap = () => JSON.stringify({ d: draft.design, n: draft.name.trim(), s: st.scope, m: st.modes });
    st.savedAs = props.start.savedAs ?? (own ? snap() : '');
    const dirty = computed(() => snap() !== st.savedAs);
    const modeKey = computed(() => (st.modes.length === 2 ? 'both' : st.modes[0]));
    const types = computed(() => [...Design.state.types.map(x => x.id), ...(draft.design.type === 'own' ? ['own'] : [])]);
    const verName = (type, v) => v.name || t('dz.ver.' + type + '.' + v.id);
    const chatId = computed(() => (st.id ? ('bau-theme-' + st.scope + '-' + st.id).slice(0, 64) : ''));

    onMounted(async () => {
      // started from „Aus einem Design-Typ“ or „Beschreiben“: there first
      const f = props.start.focus === 'type' ? '#tb-base' : props.start.focus === 'chat' ? '[data-trinity="theme.chat"]' : '';
      if (f) setTimeout(() => { const el = document.querySelector(f); if (el) { el.scrollIntoView({ block: 'center' }); el.focus(); } }, 60);
      if (!st.id) return;
      try { const r = await api.aiChatOne(chatId.value); if (r && r.ok && r.chat) Object.assign(st.talk, { log: r.chat.messages.map(m => ({ ...m, done: true })), session: r.chat.session || '' }); } catch { /* a new conversation */ }
    });

    function setBase(type, version) {
      const v = version || versions(type)[0]?.id;
      draft.design = { ...draft.design, type, version: v, color: defaultColor(type, v) };
    }
    function setModes(k) { st.modes = MODES.find(m => m[0] === k)[1].slice(); }
    function openJson() { st.jsonOpen = !st.jsonOpen; st.json = stringify(draft.design, draft.name); st.jsonMsg = ''; }
    function takeJson() {
      const d = parse(st.json.trim());
      if (!d || d.type !== 'own' && !Design.state.types.some(x => x.id === d.type)) { st.jsonMsg = t('dz.paste.bad'); return; }
      draft.design = { ...d, changes: d.changes || {}, assetRef: draft.design.assetRef }; st.jsonMsg = t('thb.json.ok');
    }
    function fromChat({ design, name }) { draft.design = { ...design, assetRef: draft.design.assetRef }; if (name && !draft.name.trim()) draft.name = name; }

    // the colours worked out for each mode, kept in the file (themes.js keeps the plain colour values)
    async function save() {
      if (st.saving || st.uploading) return;
      const name = draft.name.trim() || t('thb.noname');
      draft.name = name;
      const id = st.id || newDesignId(name);
      st.saving = true; st.msg = '';
      try {
        const key = designKey(st.scope, id);
        if (Theme.state.themes[key] && (original.id !== id || original.scope !== st.scope)) throw new Error('exists');
        const r = await saveDesign({ id, own, name, modes: st.modes, design: draft.design, scope: st.scope, source: uploadTarget });
        if (r && r.ok === false) throw new Error(r.error || 'save');
        const was = st.id;
        if (uploadTarget.id === temporaryId) {
          await fetch('/api/designs/remove', { method: 'POST', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(uploadTarget) }).catch(() => {});
        }
        st.id = id;
        Object.assign(original, { id, scope: st.scope });
        Object.assign(uploadTarget, original);
        draft.design.assetRef = key;
        st.savedAs = snap();
        st.msg = t(st.scope === 'team' ? 'ea.thb.saved.project' : 'thb.saved.me', { name }); st.bad = false;
        useTheme(key);
        if (r.error) { st.msg = t('ea.saveFail'); st.bad = true; }
        if (!was) keepChat();
      } catch { st.msg = t('ea.saveFail'); st.bad = true; }
      st.saving = false;
      return !st.bad;
    }
    function styleWorkbench() {
      const back = { ...props.start, id: st.id && designKey(original.scope, st.id), name: draft.name,
        design: clone(draft.design), scope: st.scope, modes: [...st.modes], savedAs: st.savedAs };
      startDesignWorkbench({ ...back, back, async finish(design, scope) {
        draft.design = clone(design);
        st.scope = scope;
        if (!await save()) throw new Error(st.msg);
        return { id: designKey(st.scope, st.id) };
      } });
    }
    // a conversation from before the first save goes with the theme once it has an id
    function keepChat() {
      const messages = st.talk.log.filter(m => m.content && (m.role === 'user' || m.done)).map(m => ({ role: m.role, content: m.content, ...(m.error ? { error: m.error } : {}) }));
      if (messages.length) api.aiChatSave({ id: chatId.value, block: 'theme:' + chatId.value, title: draft.name + ' · ' + t('thb.h'), session: st.talk.session || '', messages }).catch(() => {});
    }
    // on the real workbench: the saved theme follows its file, an unsaved draft is only a look
    function applyIt() {
      if (st.id && !dirty.value) useTheme(designKey(original.scope, st.id));
      else { look.design = clone(draft.design); if (st.modes.length === 1) look.mode = st.modes[0]; }
      st.msg = t('thb.applied'); st.bad = false;
    }
    async function remove() {
      if (!st.id) return;
      const r = await Theme.remove(designKey(original.scope, st.id)).catch(() => ({ ok: false }));
      if (r && r.ok === false) { st.sure = false; st.msg = t('ea.thb.removeFail'); st.bad = true; return; }
      if (look.design && look.design.theme === designKey(original.scope, st.id)) look.design = ownDesign(look.design);
      emit('close');
    }
    function leave() { if (dirty.value) st.leave = true; else emit('close'); }
    // leaving through the navigation or ✕ asks too (core/leave.js); Zurück asks in the head as before
    useUnsaved(() => dirty.value && !st.leave);
    const where = computed(() => t(st.scope === 'team' ? 'thb.where.team' : 'thb.where.me'));
    return { t, st, draft, dirty, types, versions, verName, modeKey, MODES, chatId, where, setBase, setModes, openJson, takeJson, fromChat, save, styleWorkbench, applyIt, remove, leave, emit, Design, upload, titleKey: props.start.focus === 'chat' ? 'thb.h' : 'dp.edit' };
  },
  template: `
  <div class="bb tb" data-trinity="theme.build">
    <div class="bb-head">
      <button class="link" type="button" @click="leave">‹ {{ t('thb.back') }}</button>
      <div class="bb-title">
        <div class="eyebrow">{{ t(titleKey) }}</div>
        <h3 class="h">{{ draft.name.trim() || t('thb.title.new') }}<small v-if="st.id" class="bb-file">{{ where }} · {{ st.id }}/design.json</small></h3>
      </div>
      <div class="bb-act">
        <button class="btn" type="button" :disabled="st.saving || st.uploading" @click="styleWorkbench">{{ t('dz.live.start') }}</button>
        <span v-if="st.leave" class="bb-sure">{{ t('bb.unsaved.leave') }} <button class="btn" type="button" @click="emit('close')">{{ t('bb.unsaved.drop') }}</button><button class="link" type="button" @click="st.leave = false">{{ t('bb.remove.no') }}</button></span>
        <span v-else-if="dirty && !st.msg" class="hintline">{{ t('bb.unsaved') }}</span>
        <span v-if="st.msg && !st.bad" class="share-msg" aria-live="polite">{{ st.msg }}</span>
        <button v-if="st.id" class="link" type="button" :aria-expanded="String(st.sure)" @click="st.sure = true">{{ t('ds.delete') }}</button>
        <button class="btn" type="button" @click="applyIt">{{ t('thb.apply') }}</button>
        <button class="btn primary" type="button" :disabled="st.saving || st.uploading" @click="save">{{ t('thb.save') }} · {{ t(st.scope === 'team' ? 'dp.team' : 'dp.me') }}</button>
      </div>
    </div>

    <div v-if="(st.msg && st.bad) || st.sure" class="ea-stack">
      <p v-if="st.msg && st.bad" class="err" role="alert"><b>{{ st.msg }}</b> <span>{{ t('ea.saveFail.do') }}</span></p>
      <ConfirmRow v-if="st.sure" :question="t('ea.thb.remove.ask', { name: draft.name.trim() || st.id })" @yes="remove" @no="st.sure = false" />
    </div>
    <div class="design-editor">
      <div class="design-controls">
    <div class="bb-meta locks tb-meta">
      <label class="bb-name">{{ t('tpl.name') }}<input class="inp b" v-model="draft.name" :placeholder="t('thb.name.ph')" data-trinity="theme.name"></label>
      <label>{{ t('thb.for') }}<span class="seg" role="radiogroup" :aria-label="t('thb.for')"><button type="button" role="radio" :aria-checked="String(st.scope === 'me')" @click="st.scope = 'me'">{{ t('dp.me') }}</button><button type="button" role="radio" :aria-checked="String(st.scope === 'team')" @click="st.scope = 'team'">{{ t('dp.team') }}</button></span></label>
      <label>{{ t('thb.base') }}<select id="tb-base" class="inp" :value="draft.design.type + '/' + draft.design.version" @change="setBase(...$event.target.value.split('/'))" data-trinity="theme.base">
        <optgroup v-for="ty in types" :key="ty" :label="t('dz.type.' + ty)"><option v-for="v in versions(ty)" :key="v.id" :value="ty + '/' + v.id">{{ t('dz.type.' + ty) }} · {{ verName(ty, v) }}</option></optgroup>
      </select></label>
      <label>{{ t('thb.modes') }}<select class="inp" :value="modeKey" @change="setModes($event.target.value)"><option v-for="m in MODES" :key="m[0]" :value="m[0]">{{ t('thb.modes.' + m[0]) }}</option></select></label>
    </div>

        <DesignParts :spec="draft.design" section="font" :busy="st.uploading" @upload="upload" />
        <DesignParts :spec="draft.design" section="layout" />
        <div class="locks tb-parts">
          <h4>{{ t('dz.color') }}</h4>
          <DesignTune :holder="draft" embedded />
        </div>
        <DesignParts :spec="draft.design" section="images" :busy="st.uploading" @upload="upload" />
        <p v-if="st.uploadError" class="err" role="alert">{{ st.uploadError }}</p>
      </div>
      <section class="design-editor-preview">
        <div class="seg" :aria-label="t('dz.preview')">
          <button v-for="mode in ['light', 'dark']" :key="mode" type="button" :aria-pressed="String(st.previewMode === mode)" @click="st.previewMode = mode">{{ t('look.mode.' + mode) }}</button>
        </div>
        <DesignPreview :spec="draft.design" :mode="st.previewMode" big />
      </section>
    </div>
    <div class="locks tb-parts">
      <div class="tb-json">
        <button class="link" type="button" :aria-expanded="String(st.jsonOpen)" @click="openJson">JSON {{ st.jsonOpen ? '▾' : '▸' }}</button>
        <template v-if="st.jsonOpen">
          <textarea v-model="st.json" class="tpl-json" spellcheck="false" :aria-label="t('thb.json')"></textarea>
          <div class="dzp-acts"><button class="btn" type="button" @click="takeJson">{{ t('thb.json.take') }}</button><span class="note" role="status">{{ st.jsonMsg }}</span></div>
        </template>
      </div>
    </div>

    <ThemeChat :draft="draft" :talk="st.talk" :chat-id="chatId" :unsaved="dirty" @apply="fromChat" @save="save" />
  </div>`,
};
