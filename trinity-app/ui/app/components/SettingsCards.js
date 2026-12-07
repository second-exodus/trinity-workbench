import { Icon } from './Icon.js';
import { reactive, computed, onMounted, watch } from 'vue';
import { t } from '../core/i18n.js';
import { api } from '../core/api.js';
import { cards, loadCards, setCards, cardFrame, checkInput, embedOf } from '../core/cards.js';
import { look, dropFrame } from '../core/blockframe.js';
import BlockChat from './BlockChat.js';
import PageHead from './PageHead.js';
import ConfirmRow from './ConfirmRow.js';
import { useUnsaved } from '../core/leave.js';

/**
 * Einstellungen › Trinity › Karten im Chat (design entwicklung/design/chat-karten.html v1.2, T-CK7K; engine/lib/cards.js).
 *   list  every card: on/off, the yes to its addresses (a card that loads from outside stays dark until then),
 *         „Bearbeiten ›“, and below, set apart, „+ Neue Karte“ and „Aus einer Datei …“
 *   edit  the build view of Block bauen with one part: preview with the example values, name, short name, sentence for
 *         Trinity, inputs, addresses, what it may, for whom, the code (card.html), and the chat that builds it with you
 *         (components/BlockChat.js, part 'card')
 */
const blank = () => ({ name: '', scope: 'team', title: '', sentence: '', inputs: [], example: {}, hosts: [], may: [], html: '' });
const clone = x => JSON.parse(JSON.stringify(x));

export default {
  components: { Icon, BlockChat, PageHead, ConfirmRow },
  setup() {
    const st = reactive({ page: 'list', msg: '', bad: false, busy: {}, cur: null, was: '', isNew: false, saving: false, sure: false, leave: false,
      exampleText: '{}', exampleBad: '', hostAdd: '', frameErr: '', embed: null, rules: '', talk: { log: [], session: '' }, git: false, types: [], may: [] });
    const say = (m, bad = false) => { st.msg = m; st.bad = bad; };
    const icon = c => ['youtube', 'model-3d', 'music'].includes(c.name) ? c.name : 'card';
    async function reload() {
      try { const r = await api.cards(true); setCards(r.cards); st.rules = r.rules || ''; st.git = !!r.git; st.types = r.types || []; st.may = r.may || []; } catch (e) { say(e.message, true); }
    }
    onMounted(reload);

    // the area: „Nur für dich / Projekt“ as a badge (design standard C); „mitgeliefert“ stays for Trinity's own
    const scopeWord = s => (s === 'app' ? t('cards.scope.app') : t(s === 'team' ? 'settings.who.project' : 'settings.who.me'));
    const scopeText = c => scopeWord(c.scope) + (c.author && c.scope !== 'app' ? ' · ' + c.author : '');
    const hostText = c => (c.hosts.length ? t('cards.loads', { hosts: c.hosts.join(', ') }) : t('cards.loads.none'));
    async function setOn(c, on, yes = false) {
      st.busy[c.name] = true;
      try { const r = await api.cardState(c.name, { on, ...(yes ? { yes: true } : {}) }); if (!r.ok) say(r.error, true); else { setCards(r.cards); say(''); } }
      catch (e) { say(e.message, true); } finally { st.busy[c.name] = false; }
    }
    const summary = computed(() => {
      const on = cards.list.filter(c => c.status === 'on').length, off = cards.list.length - on;
      return t('cards.summary', { on, off });
    });

    // ── edit ────────────────────────────────────────────────────────────────
    function open(c) {
      st.cur = c ? clone({ name: c.name, scope: c.scope === 'app' ? 'team' : c.scope, title: c.title, sentence: c.sentence, inputs: c.inputs, example: c.example, hosts: c.hosts, may: c.may, html: c.html }) : blank();
      st.isNew = !c; st.fromApp = !!c && c.scope === 'app';
      st.was = JSON.stringify(st.cur); st.exampleText = JSON.stringify(st.cur.example || {}, null, 2); st.exampleBad = '';
      st.talk = { log: [], session: '' }; st.sure = false; st.leave = false; st.frameErr = ''; st.page = 'edit'; say('');
    }
    const dirty = computed(() => !!st.cur && JSON.stringify(st.cur) !== st.was);
    // leaving through the navigation asks too (core/leave.js); Zurück asks in the page as before
    useUnsaved(() => st.page === 'edit' && dirty.value && !st.leave);
    const saved = computed(() => (st.cur && !st.isNew ? cards.list.find(c => c.name === st.cur.name) : null));
    function back(force = false) {
      if (dirty.value && !force) { st.leave = true; return; }
      if (st.cur) dropFrame('card-edit');
      st.page = 'list'; st.cur = null; st.leave = false; say('');
    }
    watch(() => st.exampleText, v => {
      if (!st.cur) return;
      try { const x = JSON.parse(v || '{}'); if (!x || typeof x !== 'object' || Array.isArray(x)) throw new Error('{ }'); st.cur.example = x; st.exampleBad = ''; }
      catch (e) { st.exampleBad = t('cards.err.json'); }
    });
    // the preview: the card with its example values; addresses load only after the person's yes (as in the chat)
    const preview = computed(() => {
      void look.tick;
      if (!st.cur || !st.cur.html.trim()) return null;
      const s = saved.value, confirmed = s ? s.confirmed || [] : [];
      const card = { ...st.cur, status: 'on', hosts: st.cur.hosts.filter(h => confirmed.includes(h)) };
      const r = checkInput(card, st.cur.example || {});
      st.frameErr = r.ok ? '' : r.error; st.embed = null;
      return cardFrame(card, r.ok ? r.value : {}, { id: 'card-edit', max: 520, onError: m => { st.frameErr = t('cards.err.frame', { msg: m }); },
        onEmbed: (url, ratio) => { const e = embedOf({ ...card, confirmed }, url, ratio); if (e.error) st.frameErr = e.error; else st.embed = e; } });
    });
    const waiting = computed(() => { const s = saved.value, c = s ? s.confirmed || [] : []; return st.cur ? st.cur.hosts.filter(h => !c.includes(h)) : []; });
    function addInput() { st.cur.inputs.push({ key: 'wert' + (st.cur.inputs.length + 1), type: 'text' }); }
    function addHost() {
      const h = st.hostAdd.trim().toLowerCase().replace(/^https?:\/\//, '').replace(/[/?#:].*$/, '');
      if (!/^([a-z0-9-]+\.)+[a-z]{2,}$/.test(h)) { say(t('cards.host.bad'), true); return; }
      if (!st.cur.hosts.includes(h)) st.cur.hosts.push(h);
      st.hostAdd = ''; say('');
    }
    const toggleMay = m => { const i = st.cur.may.indexOf(m); if (i >= 0) st.cur.may.splice(i, 1); else st.cur.may.push(m); };
    async function save() {
      if (st.exampleBad) { say(st.exampleBad, true); return; }
      st.saving = true;
      try {
        const r = await api.cardSave(st.cur, st.cur.scope === 'team');
        if (!r.ok) { say(r.error, true); return; }
        setCards(r.cards);
        st.cur.name = r.card.name; st.isNew = false; st.fromApp = false; st.was = JSON.stringify(st.cur);
        say(r.card.status === 'ask' ? t('cards.saved.ask', { hosts: r.card.missing.join(', ') }) : t('cards.saved'));
      } catch (e) { say(e.message, true); } finally { st.saving = false; }
    }
    async function remove() {
      try { const r = await api.cardRemove(st.cur.name, st.cur.scope); if (!r.ok) { say(r.error, true); return; } setCards(r.cards); back(true); say(t('cards.removed')); }
      catch (e) { say(e.message, true); }
    }
    // what the chat changed: the code and card.json
    function apply({ code, meta }) {
      if (code && code.card !== undefined) st.cur.html = code.card;
      if (!meta) return;
      for (const k of ['title', 'sentence', 'inputs', 'hosts', 'may']) if (meta[k] !== undefined) st.cur[k] = Array.isArray(st.cur[k]) ? clone(meta[k] || []) : String(meta[k] || '');
      if (!st.cur.name && meta.title) st.cur.name = String(meta.title).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40);
      if (meta.example && typeof meta.example === 'object') st.exampleText = JSON.stringify(meta.example, null, 2);
    }
    const live = e => { if (e && e.code && e.code.card !== undefined) st.cur.html = e.code.card; };
    const ctx = computed(() => ({ title: st.cur ? st.cur.title : '', code: { card: st.cur ? st.cur.html : '' }, triggers: {}, meta: st.cur ? { title: st.cur.title, sentence: st.cur.sentence, inputs: st.cur.inputs, example: st.cur.example, hosts: st.cur.hosts, may: st.cur.may } : null }));
    const chatId = computed(() => (st.cur && st.cur.name && !st.isNew ? ('karte-' + st.cur.scope + '-' + st.cur.name).slice(0, 64) : ''));

    // a card from a file: { title, name, …, html } as JSON
    async function fromFile(e) {
      const f = e.target.files && e.target.files[0];
      e.target.value = '';
      if (!f) return;
      try { const x = JSON.parse(await f.text()); open(null); Object.assign(st.cur, blank(), x, { scope: 'team' }); st.exampleText = JSON.stringify(st.cur.example || {}, null, 2); st.was = ''; }
      catch { say(t('cards.file.bad'), true); }
    }

    return { st, t, cards, icon, scopeWord, scopeText, hostText, setOn, summary, open, dirty, saved, back, preview, waiting, addInput, addHost, toggleMay, save, remove, apply, live, ctx, chatId, fromFile };
  },
  template: `
  <div class="sck" data-trinity="settings.cards">
    <p v-if="st.msg && st.bad" class="err" role="alert"><b>{{ st.msg }}</b></p>
    <p v-else-if="st.msg" class="note" role="status">{{ st.msg }}</p>

    <template v-if="st.page === 'list'">
      <div class="locks">
        <h4><b>{{ t('cards.list') }}</b><span>{{ t('cards.list.hint') }}</span></h4>
        <div v-for="c in cards.list" :key="c.name" :class="{ 'sck-pend': c.status === 'ask' }">
          <div class="sck-row" :class="{ off: c.status === 'off' }">
            <span class="sck-ic"><Icon :name="icon(c)" /></span>
            <span class="sck-tx"><b>{{ c.title }} <code>{{ c.name }}</code></b><small><span v-if="c.scope !== 'app'" class="who">{{ scopeWord(c.scope) }}</span><template v-else>{{ scopeWord(c.scope) }}</template><template v-if="c.author && c.scope !== 'app'"> · {{ c.author }}</template> · {{ hostText(c) }}</small></span>
            <span class="sck-ac">
              <button class="link" type="button" @click="open(c)">{{ t('tf.edit') }} ›</button>
              <button class="sw" type="button" role="switch" :aria-checked="String(c.on)" :aria-label="t(c.on ? 'cards.sw.on' : 'cards.sw.off', { name: c.title })" :disabled="st.busy[c.name]" @click="setOn(c, !c.on)"></button>
            </span>
          </div>
          <div v-if="c.status === 'ask'" class="sck-ask" role="group">
            <span>{{ t('cards.ask', { name: c.title, hosts: c.missing.join(', ') }) }}</span>
            <span class="row"><button class="btn primary" type="button" :disabled="st.busy[c.name]" @click="setOn(c, true, true)">{{ t('cards.ask.yes') }}</button><button class="link" type="button" @click="setOn(c, false)">{{ t('cards.ask.off') }}</button></span>
          </div>
        </div>
        <div v-if="cards.ready && !cards.list.length" class="tf-empty">{{ t('cards.none') }}</div>
      </div>
      <div class="sck-add">
        <button class="btn primary" type="button" @click="open(null)">+ {{ t('cards.new') }}</button>
        <label class="link sck-file">{{ t('cards.file') }}<input type="file" accept=".json,application/json" @change="fromFile"></label>
        <span class="hintline">{{ t('cards.new.hint') }}</span>
      </div>
    </template>

    <template v-if="st.page === 'edit' && st.cur">
      <PageHead class="ea-cardedit" :title="st.cur.title || t('cards.new')" :back="t('ea.cards.back')" @back="back()">
        <p class="p"><code>{{ st.cur.name || '…' }}</code> · {{ st.fromApp ? t('cards.fromapp') : saved ? scopeText(saved) : t('cards.notsaved') }}</p>
        <template #actions>
          <span v-if="dirty" class="hintline">{{ t('bb.unsaved') }}</span>
          <button class="btn primary" type="button" :disabled="st.saving || !st.cur.html.trim()" @click="save">{{ st.saving ? t('cards.saving') : t('bb.save') }}</button>
        </template>
      </PageHead>
      <p v-if="st.leave" class="sck-ask" role="group"><span>{{ t('bb.unsaved.leave') }}</span><span class="row"><button class="btn" type="button" @click="back(true)">{{ t('bb.unsaved.drop') }}</button><button class="link" type="button" @click="st.leave = false">{{ t('cards.keep') }}</button></span></p>
      <div class="sck-build">
        <div class="sck-pv">
          <div class="mdc mdc-card">
            <div class="mdc-head"><b>{{ t('cards.preview') }}</b><span class="mdc-name">card.html · {{ st.cur.html ? st.cur.html.split('\\n').length : 0 }} {{ t('cards.lines') }}</span></div>
            <div class="mdc-body">
              <iframe v-if="preview" :key="preview.srcdoc" class="mdc-frame" sandbox="allow-scripts" data-frame="card-edit" :allow="preview.allow || null" :title="st.cur.title" :srcdoc="preview.srcdoc"></iframe>
              <iframe v-if="preview && st.embed" class="mdc-embed" sandbox="allow-scripts allow-same-origin allow-presentation allow-popups allow-popups-to-escape-sandbox" referrerpolicy="strict-origin-when-cross-origin" :allow="st.embed.allow" :allowfullscreen="st.embed.fullscreen || null" :style="{ aspectRatio: st.embed.ratio }" :title="st.cur.title" :src="st.embed.src"></iframe>
              <div v-if="!preview" class="mdc-off"><span>{{ t('cards.empty') }}</span></div>
            </div>
          </div>
          <p v-if="st.frameErr" class="hintline mcp-miss">{{ st.frameErr }}</p>
          <p v-if="waiting.length" class="hintline">{{ t('cards.pv.hosts', { hosts: waiting.join(', ') }) }}</p>
          <label class="hintline" for="sck-ex">{{ t('cards.f.example') }}</label>
          <textarea id="sck-ex" v-model="st.exampleText" class="inp mono" rows="4" spellcheck="false"></textarea>
          <small v-if="st.exampleBad" class="hintline mcp-miss">{{ st.exampleBad }}</small>
        </div>
        <div class="sck-form">
          <div class="sck-fr"><label for="sck-title">{{ t('cards.f.title') }}</label><input id="sck-title" v-model="st.cur.title" class="inp" autocomplete="off"></div>
          <div class="sck-fr"><label for="sck-name">{{ t('cards.f.name') }}</label><input id="sck-name" v-model="st.cur.name" class="inp mono" spellcheck="false" :disabled="!st.isNew && !st.fromApp" :placeholder="t('cards.f.name.ph')"></div>
          <div class="sck-fr"><label for="sck-sent">{{ t('cards.f.sentence') }}</label><input id="sck-sent" v-model="st.cur.sentence" class="inp" :placeholder="t('cards.f.sentence.ph')"></div>
          <div class="sck-fr"><span>{{ t('cards.f.inputs') }}</span>
            <span class="sck-ins">
              <span v-for="(i, k) in st.cur.inputs" :key="k" class="sck-in">
                <input v-model="i.key" class="inp mono" spellcheck="false" :aria-label="t('cards.f.key')">
                <select v-model="i.type" class="inp" :aria-label="t('cards.f.type')"><option v-for="ty in st.types" :key="ty" :value="ty">{{ t('cards.type.' + ty) }}</option></select>
                <label class="sck-req"><input type="checkbox" v-model="i.required"> {{ t('cards.f.required') }}</label>
                <button class="link" type="button" :aria-label="t('cards.f.drop', { key: i.key })" @click="st.cur.inputs.splice(k, 1)">✕</button>
              </span>
              <button class="link" type="button" @click="addInput">+ {{ t('cards.f.input') }}</button>
            </span>
          </div>
          <div class="sck-fr"><span>{{ t('cards.f.hosts') }}</span>
            <span class="sck-chips">
              <span v-for="(h, k) in st.cur.hosts" :key="h" class="sck-chip"><code>{{ h }}</code><small v-if="!waiting.includes(h)">✓ {{ t('cards.host.yes') }}</small><button class="link" type="button" :aria-label="t('cards.f.drop', { key: h })" @click="st.cur.hosts.splice(k, 1)">✕</button></span>
              <span class="sck-hadd"><input v-model="st.hostAdd" class="inp mono" spellcheck="false" :placeholder="t('cards.host.ph')" @keydown.enter.prevent="addHost"><button class="link" type="button" @click="addHost">+ {{ t('cards.f.host') }}</button></span>
            </span>
          </div>
          <div class="sck-fr"><span>{{ t('cards.f.may') }}</span>
            <span class="sck-chips"><button v-for="m in st.may" :key="m" class="bc-chip" type="button" :aria-pressed="String(st.cur.may.includes(m))" @click="toggleMay(m)">{{ t('cards.may.' + m) }}</button></span>
          </div>
        </div>
      </div>
      <div class="locks">
        <h4>{{ t('ea.cards.scope') }}</h4>
        <div class="srow">
          <b>{{ t('thb.for') }}</b>
          <small>{{ t('ea.cards.scope.text') }}</small>
          <span class="seg" role="radiogroup" :aria-label="t('cards.f.scope')"><button v-for="s in ['me', 'team']" :key="s" type="button" role="radio" :aria-checked="String(st.cur.scope === s)" :disabled="!st.isNew && !st.fromApp" @click="st.cur.scope = s">{{ scopeWord(s) }}</button></span>
        </div>
      </div>
      <details class="sck-code"><summary>{{ t('cards.code') }} <code>card.html</code></summary><textarea v-model="st.cur.html" class="inp mono" rows="14" spellcheck="false"></textarea></details>
      <BlockChat part="card" :ctx="ctx" :rules="st.rules" :talk="st.talk" :chat-id="chatId" :block-key="chatId" :unsaved="dirty" @apply="apply" @live="live" @save="save" />
      <div v-if="saved && saved.scope !== 'app'" class="sck-rm">
        <button v-if="!st.sure" class="btn" type="button" @click="st.sure = true">{{ t('cards.remove') }}</button>
        <ConfirmRow v-else :question="t('ea.cards.remove.ask', { name: st.cur.title || st.cur.name })" @yes="remove" @no="st.sure = false" />
      </div>
    </template>
  </div>`,
};
