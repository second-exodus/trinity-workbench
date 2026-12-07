import { Icon } from './Icon.js';
import { reactive, computed, onMounted } from 'vue';
import { t } from '../core/i18n.js';
import { api } from '../core/api.js';
import { exts, setExts } from '../core/call-ext.js';
import { look, frameFor, postTo, dropFrame } from '../core/blockframe.js';
import BlockChat from './BlockChat.js';
import PageHead from './PageHead.js';
import ConfirmRow from './ConfirmRow.js';
import { useUnsaved } from '../core/leave.js';

/**
 * Einstellungen › Trinity › Erweiterungen im Call (design entwicklung/design/calls-v2.html, engine/lib/call-ext.js), the
 * same page as Karten im Chat (components/SettingsCards.js):
 *   list  every extension: on/off, the yes to a team extension's rights and addresses, „Bearbeiten ›“, „+ Neue Erweiterung“
 *   edit  preview in a made-up call (you and three others; what it sends comes back as from everyone), name, short name,
 *         sentence, places (Seitenleiste, Bühne), rights, addresses, for whom, the code (ext.html) and the chat that
 *         builds it with you (components/BlockChat.js, part 'ext')
 */
const blank = () => ({ name: '', scope: 'team', title: '', sentence: '', place: ['side'], may: ['people', 'send'], hosts: [], triggers: [], html: '' });
const clone = x => JSON.parse(JSON.stringify(x));
const FAKE = [{ id: 'du', name: 'Du' }, { id: 'p-mara', name: 'Mara' }, { id: 'p-tobi', name: 'Tobi' }, { id: 'p-ilka', name: 'Ilka' }];

export default {
  components: { Icon, BlockChat, PageHead, ConfirmRow },
  setup() {
    const st = reactive({ page: 'list', msg: '', bad: false, busy: {}, cur: null, was: '', isNew: false, fromApp: false, saving: false, sure: false, leave: false,
      hostAdd: '', frameErr: '', rules: '', talk: { log: [], session: '' }, git: false, places: [], may: [], hooks: [], actions: [], pvN: 0 });
    let pvState = null;   // what the preview kept (not reactive: the frame keeps running)
    const say = (m, bad = false) => { st.msg = m; st.bad = bad; };
    async function reload() {
      try { const r = await api.callExts(true); setExts(r.exts); st.rules = r.rules || ''; st.git = !!r.git; st.places = r.places || []; st.may = r.may || []; st.hooks = r.hooks || []; st.actions = r.actions || []; } catch (e) { say(e.message, true); }
    }
    onMounted(reload);
    const scopeWord = s => (s === 'app' ? t('cards.scope.app') : t(s === 'team' ? 'settings.who.project' : 'settings.who.me'));
    const mayText = x => (x.may.length ? x.may.map(m => t('pcx.may.' + m)).join(' · ') : t('pcx.may.none')) + (x.hosts.length ? ' · ' + t('pcx.hosts', { hosts: x.hosts.join(', ') }) : '');
    const placeText = x => x.place.map(p => t('pcx.place.' + p)).join(' · ');
    const askText = x => [...x.missing.may.map(m => t('pcx.may.' + m)), ...x.missing.hosts].join(', ');
    async function setOn(x, on, yes = false) {
      st.busy[x.name] = true;
      try { const r = await api.callExtState(x.name, { on, ...(yes ? { yes: true } : {}) }); if (!r.ok) say(r.error, true); else { setExts(r.exts); say(''); } }
      catch (e) { say(e.message, true); } finally { st.busy[x.name] = false; }
    }
    const summary = computed(() => { const on = exts.list.filter(x => x.status === 'on').length; return t('pcx.summary', { on, off: exts.list.length - on }); });

    function open(x) {
      st.cur = x ? clone({ name: x.name, scope: x.scope === 'app' ? 'team' : x.scope, title: x.title, sentence: x.sentence, place: x.place, may: x.may, hosts: x.hosts, triggers: x.triggers || [], html: x.html }) : blank();
      st.isNew = !x; st.fromApp = !!x && x.scope === 'app';
      st.was = JSON.stringify(st.cur); st.talk = { log: [], session: '' }; st.sure = false; st.leave = false; st.frameErr = ''; pvState = null; st.page = 'edit'; say('');
    }
    const dirty = computed(() => !!st.cur && JSON.stringify(st.cur) !== st.was);
    useUnsaved(() => st.page === 'edit' && dirty.value && !st.leave);
    const saved = computed(() => (st.cur && !st.isNew ? exts.list.find(x => x.name === st.cur.name) : null));
    function back(force = false) {
      if (dirty.value && !force) { st.leave = true; return; }
      dropFrame('callext-edit');
      st.page = 'list'; st.cur = null; st.leave = false; say('');
    }
    // the preview: a made-up call; what the page sends comes back to it as from everyone
    const preview = computed(() => {
      void look.tick; void st.pvN;
      if (!st.cur || !st.cur.html.trim()) return null;
      st.frameErr = '';
      const may = st.cur.may;
      return frameFor('callext-edit', st.cur.html, [], {
        hosts: [], max: 560,
        call: { me: 'du', people: may.includes('people') ? FAKE : [], state: pvState, may },
        onError: m => { st.frameErr = t('pcx.err.frame', { msg: m }); },
        onCall: d => {
          if (!may.includes('send')) { st.frameErr = t('pcx.err.send'); return; }
          if (d.op === 'send') { if (d.keep) pvState = d.data; setTimeout(() => postTo('callext-edit', { trinity: 'call', kind: 'data', value: d.data, from: 'du' }), 0); }
          if (d.op === 'stage') say(d.on ? t('pcx.pv.stage') : t('pcx.pv.unstage'));
        },
      });
    });
    const restart = () => { pvState = null; st.pvN++; };
    function addHost() {
      const h = st.hostAdd.trim().toLowerCase().replace(/^https?:\/\//, '').replace(/[/?#:].*$/, '');
      if (!/^([a-z0-9-]+\.)+[a-z]{2,}$/.test(h)) { say(t('cards.host.bad'), true); return; }
      if (!st.cur.hosts.includes(h)) st.cur.hosts.push(h);
      st.hostAdd = ''; say('');
    }
    const toggleIn = (list, v) => { const i = list.indexOf(v); if (i >= 0) list.splice(i, 1); else list.push(v); };
    async function save() {
      st.saving = true;
      try {
        const r = await api.callExtSave(st.cur, st.cur.scope === 'team');
        if (!r.ok) { say(r.error, true); return; }
        setExts(r.exts);
        st.cur.name = r.ext.name; st.isNew = false; st.fromApp = false; st.was = JSON.stringify(st.cur);
        say(r.ext.status === 'ask' ? t('pcx.saved.ask') : t('pcx.saved'));
      } catch (e) { say(e.message, true); } finally { st.saving = false; }
    }
    async function remove() {
      try { const r = await api.callExtRemove(st.cur.name, st.cur.scope); if (!r.ok) { say(r.error, true); return; } setExts(r.exts); back(true); say(t('pcx.removed')); }
      catch (e) { say(e.message, true); }
    }
    function apply({ code, meta }) {
      if (code && code.ext !== undefined) st.cur.html = code.ext;
      if (!meta) return;
      for (const k of ['title', 'sentence', 'place', 'may', 'hosts', 'triggers']) if (meta[k] !== undefined) st.cur[k] = Array.isArray(st.cur[k]) ? clone(meta[k] || []) : String(meta[k] || '');
      if (!st.cur.name && meta.title) st.cur.name = String(meta.title).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40);
    }
    const live = e => { if (e && e.code && e.code.ext !== undefined) st.cur.html = e.code.ext; };
    const ctx = computed(() => ({ title: st.cur ? st.cur.title : '', code: { ext: st.cur ? st.cur.html : '' }, triggers: {}, meta: st.cur ? { title: st.cur.title, sentence: st.cur.sentence, place: st.cur.place, may: st.cur.may, hosts: st.cur.hosts, triggers: st.cur.triggers } : null }));
    const addTrigger = () => { st.cur.triggers.push({ hook: st.hooks[0] || 'call:beginnt', condition: '', action: 'open' }); };
    const chatId = computed(() => (st.cur && st.cur.name && !st.isNew ? ('callext-' + st.cur.scope + '-' + st.cur.name).slice(0, 64) : ''));
    return { st, t, exts, addTrigger, scopeWord, mayText, placeText, askText, setOn, summary, open, dirty, saved, back, preview, restart, addHost, toggleIn, save, remove, apply, live, ctx, chatId };
  },
  template: `
  <div class="sck" data-trinity="settings.callext">
    <p v-if="st.msg && st.bad" class="err" role="alert"><b>{{ st.msg }}</b></p>
    <p v-else-if="st.msg" class="note" role="status">{{ st.msg }}</p>

    <template v-if="st.page === 'list'">
      <div class="locks">
        <h4><b>{{ t('pcx.list') }}</b><span>{{ t('pcx.list.hint') }}</span></h4>
        <div v-for="x in exts.list" :key="x.name" :class="{ 'sck-pend': x.status === 'ask' }">
          <div class="sck-row" :class="{ off: x.status === 'off' }">
            <span class="sck-ic"><Icon name="extension" /></span>
            <span class="sck-tx"><b>{{ x.title }} <code>{{ x.name }}</code></b><small><span v-if="x.scope !== 'app'" class="who">{{ scopeWord(x.scope) }}</span><template v-else>{{ scopeWord(x.scope) }}</template><template v-if="x.author && x.scope !== 'app'"> · {{ x.author }}</template> · {{ placeText(x) }} · {{ mayText(x) }}</small></span>
            <span class="sck-ac">
              <button class="link" type="button" @click="open(x)">{{ t('tf.edit') }} ›</button>
              <button class="sw" type="button" role="switch" :aria-checked="String(x.on)" :aria-label="t(x.on ? 'pcx.sw.on' : 'pcx.sw.off', { name: x.title })" :disabled="st.busy[x.name]" @click="setOn(x, !x.on)"></button>
            </span>
          </div>
          <div v-if="x.status === 'ask'" class="sck-ask" role="group">
            <span>{{ t('pcx.ask', { name: x.title, what: askText(x) }) }}</span>
            <span class="row"><button class="btn primary" type="button" :disabled="st.busy[x.name]" @click="setOn(x, true, true)">{{ t('pcx.yes') }}</button><button class="link" type="button" @click="setOn(x, false)">{{ t('cards.ask.off') }}</button></span>
          </div>
        </div>
        <div v-if="exts.ready && !exts.list.length" class="tf-empty">{{ t('pcx.none') }}</div>
      </div>
      <div class="sck-add">
        <button class="btn primary" type="button" @click="open(null)">+ {{ t('pcx.new') }}</button>
        <span class="hintline">{{ t('pcx.new.hint') }}</span>
      </div>
    </template>

    <template v-if="st.page === 'edit' && st.cur">
      <PageHead class="ea-cardedit" :title="st.cur.title || t('pcx.new')" :back="t('pcx.back')" @back="back()">
        <p class="p"><code>{{ st.cur.name || '…' }}</code> · {{ st.fromApp ? t('cards.fromapp') : saved ? scopeWord(saved.scope) : t('cards.notsaved') }}</p>
        <template #actions>
          <span v-if="dirty" class="hintline">{{ t('bb.unsaved') }}</span>
          <button class="btn primary" type="button" :disabled="st.saving || !st.cur.html.trim()" @click="save">{{ st.saving ? t('cards.saving') : t('bb.save') }}</button>
        </template>
      </PageHead>
      <p v-if="st.leave" class="sck-ask" role="group"><span>{{ t('bb.unsaved.leave') }}</span><span class="row"><button class="btn" type="button" @click="back(true)">{{ t('bb.unsaved.drop') }}</button><button class="link" type="button" @click="st.leave = false">{{ t('cards.keep') }}</button></span></p>
      <div class="sck-build">
        <div class="sck-pv">
          <div class="mdc mdc-card">
            <div class="mdc-head"><b>{{ t('pcx.pv') }}</b><span class="mdc-name">ext.html · {{ st.cur.html ? st.cur.html.split('\\n').length : 0 }} {{ t('cards.lines') }}</span></div>
            <div class="mdc-body">
              <iframe v-if="preview" :key="preview" class="mdc-frame" sandbox="allow-scripts" data-frame="callext-edit" :title="st.cur.title" :srcdoc="preview"></iframe>
              <div v-else class="mdc-off"><span>{{ t('pcx.pv.empty') }}</span></div>
            </div>
          </div>
          <p v-if="st.frameErr" class="hintline mcp-miss">{{ st.frameErr }}</p>
          <p class="hintline">{{ t('pcx.pv.hint') }} <button class="link" type="button" @click="restart">{{ t('pcx.pv.restart') }}</button></p>
        </div>
        <div class="sck-form">
          <div class="sck-fr"><label for="scx-title">{{ t('cards.f.title') }}</label><input id="scx-title" v-model="st.cur.title" class="inp" autocomplete="off"></div>
          <div class="sck-fr"><label for="scx-name">{{ t('cards.f.name') }}</label><input id="scx-name" v-model="st.cur.name" class="inp mono" spellcheck="false" :disabled="!st.isNew && !st.fromApp" :placeholder="t('cards.f.name.ph')"></div>
          <div class="sck-fr"><label for="scx-sent">{{ t('pcx.f.sentence') }}</label><input id="scx-sent" v-model="st.cur.sentence" class="inp"></div>
          <div class="sck-fr"><span>{{ t('pcx.f.place') }}</span>
            <span class="sck-chips"><button v-for="p in st.places" :key="p" class="bc-chip" type="button" :aria-pressed="String(st.cur.place.includes(p))" @click="toggleIn(st.cur.place, p)">{{ t('pcx.place.' + p) }}</button></span></div>
          <div class="sck-fr"><span>{{ t('cards.f.may') }}</span>
            <span class="sck-chips"><button v-for="m in st.may" :key="m" class="bc-chip" type="button" :aria-pressed="String(st.cur.may.includes(m))" @click="toggleIn(st.cur.may, m)">{{ t('pcx.may.' + m) }}</button></span></div>
          <div class="sck-fr"><span>{{ t('pcx.f.triggers') }}</span>
            <span class="sck-ins">
              <span v-for="(tr, k) in st.cur.triggers" :key="k" class="sck-in pcx-trig">
                <select v-model="tr.hook" class="inp" :aria-label="t('pcx.trig.hook')"><option v-for="h in st.hooks" :key="h" :value="h">{{ t('kn.hook.' + h.replace(':', '')) }}</option></select>
                <input v-model="tr.condition" class="inp mono" spellcheck="false" :placeholder="t('pcx.trig.cond.ph')" :aria-label="t('pcx.trig.cond')">
                <select v-model="tr.action" class="inp" :aria-label="t('pcx.trig.action')"><option v-for="a in st.actions" :key="a" :value="a">{{ t('pcx.act.' + a) }}</option></select>
                <button class="link" type="button" :aria-label="t('cards.f.drop', { key: tr.hook })" @click="st.cur.triggers.splice(k, 1)">✕</button>
              </span>
              <button class="link" type="button" @click="addTrigger">+ {{ t('pcx.trig.add') }}</button>
              <small class="hintline">{{ t('pcx.trig.hint') }}</small>
            </span>
          </div>
          <div class="sck-fr"><span>{{ t('cards.f.hosts') }}</span>
            <span class="sck-chips">
              <span v-for="(h, k) in st.cur.hosts" :key="h" class="sck-chip"><code>{{ h }}</code><button class="link" type="button" :aria-label="t('cards.f.drop', { key: h })" @click="st.cur.hosts.splice(k, 1)">✕</button></span>
              <span class="sck-hadd"><input v-model="st.hostAdd" class="inp mono" spellcheck="false" :placeholder="t('cards.host.ph')" @keydown.enter.prevent="addHost"><button class="link" type="button" @click="addHost">+ {{ t('cards.f.host') }}</button></span>
            </span>
          </div>
        </div>
      </div>
      <div class="locks">
        <h4>{{ t('ea.cards.scope') }}</h4>
        <div class="srow">
          <b>{{ t('thb.for') }}</b>
          <small>{{ t('pcx.scope.text') }}</small>
          <span class="seg" role="radiogroup" :aria-label="t('cards.f.scope')"><button v-for="s in ['me', 'team']" :key="s" type="button" role="radio" :aria-checked="String(st.cur.scope === s)" :disabled="!st.isNew && !st.fromApp" @click="st.cur.scope = s">{{ scopeWord(s) }}</button></span>
        </div>
      </div>
      <details class="sck-code"><summary>{{ t('cards.code') }} <code>ext.html</code></summary><textarea v-model="st.cur.html" class="inp mono" rows="14" spellcheck="false"></textarea></details>
      <BlockChat part="ext" :ctx="ctx" :rules="st.rules" :talk="st.talk" :chat-id="chatId" :block-key="chatId" :unsaved="dirty" @apply="apply" @live="live" @save="save" />
      <div v-if="saved && saved.scope !== 'app'" class="sck-rm">
        <button v-if="!st.sure" class="btn" type="button" @click="st.sure = true">{{ t('pcx.remove') }}</button>
        <ConfirmRow v-else :question="t('pcx.remove.ask', { name: st.cur.title || st.cur.name })" @yes="remove" @no="st.sure = false" />
      </div>
    </template>
  </div>`,
};
