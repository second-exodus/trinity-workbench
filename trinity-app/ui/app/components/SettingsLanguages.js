import { reactive, computed, onMounted } from 'vue';
import { t, I18n } from '../core/i18n.js';
import { api } from '../core/api.js';
import { app, openSettings } from '../core/store.js';
import { look } from '../core/look.js';
import LangAdd from './LangAdd.js';
import StateLine from './StateLine.js';

/**
 * Einstellungen › Sprachen (engine/lib/languages.js, design entwicklung/design/sprachen.html):
 *   App-Sprache        Trinity's menus — only for this person (look.json); „+ Sprache hinzufügen“ lives here
 *   Arbeitssprache     everything in the repository and what the AI writes — the team's (config.json, in git)
 *   Gesprächssprache   how the AI talks to this person — only for them (personal.json, not in git)
 * Exceptions (doc types, task types) are set at the type; here they are only listed.
 * Design standard: one sentence, one box per language with .srow rows; a message stands in the box where one clicked.
 */
export default {
  components: { LangAdd, StateLine },
  setup() {
    const st = reactive({ loading: true, fail: false, work: '', source: '', file: '', chat: '', chatNow: '', check: 'tell', exceptions: [], saving: false, msg: '', bad: false, at: '' });
    const say = (at, m, bad = false) => { st.at = at; st.msg = m; st.bad = bad; };
    async function load() {
      st.loading = true; st.fail = false;
      try {
        const [l, p] = await Promise.all([api.languages(), api.projectLang()]);
        Object.assign(st, { chat: l.chat, chatNow: l.chatNow, check: l.check || 'tell', exceptions: l.exceptions || [], work: p.lang, source: p.source, file: p.file });
      } catch { st.fail = true; } finally { st.loading = false; }
    }
    onMounted(load);
    onMounted(() => I18n.loadAll());   // a language picked here shows at once
    const nameOf = code => (I18n.state.languages.find(l => l.code === code) || {}).name || code;

    function pickApp(code) { look.lang = code; say('app', t('lng.app.saved', { lang: nameOf(code) })); }
    async function pickWork(code) {
      if (code === st.work || st.saving) return;
      st.saving = true; say('work', '');
      try {
        const r = await api.projectLangSet(code);
        if (!r.ok) throw new Error(r.error);
        Object.assign(st, { work: r.lang, source: r.source, file: r.file });
        if (app.server) app.server.config = r.config;
        const l = await api.languages(); st.chatNow = l.chatNow;
        say('work', t(r.committed ? 'lng.work.saved' : 'lng.work.savedLocal', { lang: nameOf(r.lang) }));
      } catch { say('work', t('ea.lng.fail'), true); }
      st.saving = false;
    }
    async function pickChat(code) {
      try {
        const r = await api.languagesSet({ chat: code });
        if (!r.ok) throw new Error(r.error);
        Object.assign(st, { chat: r.chat, chatNow: r.chatNow });
        say('chat', t('lng.chat.saved', { lang: nameOf(r.chatNow) }));
      } catch { say('chat', t('ea.lng.fail'), true); }
    }
    async function pickCheck(mode) {
      if (mode === st.check) return;
      try { const r = await api.languagesSet({ check: mode }); if (!r.ok) throw new Error(); st.check = r.check; say('work', t(mode === 'off' ? 'lng.check.off.saved' : 'lng.check.on.saved')); }
      catch { say('work', t('ea.lng.fail'), true); }
    }
    // Bestand prüfen: what is already in the repo in another language
    const scan = reactive({ busy: false, found: null, task: null });
    async function runScan() {
      scan.busy = true; scan.task = null;
      try { scan.found = (await api.languagesScan()).found || []; } catch { say('work', t('ea.lng.fail'), true); } finally { scan.busy = false; }
    }
    async function toTask() {
      scan.busy = true;
      try { const r = await api.languagesScanTask(); if (!r.ok) throw new Error(r.error); scan.task = r.task; } catch { say('work', t('ea.lng.fail'), true); } finally { scan.busy = false; }
    }
    const chatSame = computed(() => st.chatNow === st.work);
    const goType = e => openSettings(e.kind === 'doc' ? 'projectdocs' : 'tasks');
    return { t, I18n, st, look, nameOf, load, pickApp, pickWork, pickChat, pickCheck, chatSame, goType, scan, runScan, toTask };
  },
  template: `
  <p class="p ea-lead">{{ t('lng.intro') }}</p>
  <StateLine v-if="st.loading" loading framed />
  <div v-else-if="st.fail" class="ea-err">
    <p class="err" role="alert"><b>{{ t('ea.lng.loadFail') }}</b> <span>{{ t('ea.loadFail.do') }}</span></p>
    <button class="btn" type="button" @click="load">{{ t('ea.retry') }}</button>
  </div>
  <template v-else>
    <div class="locks">
      <h4>{{ t('lng.app') }}</h4>
      <div class="srow ea-wide">
        <b>{{ t('ea.lng.app.row') }}<span class="who">{{ t('settings.who.me') }}</span></b>
        <small>{{ t('ea.lng.app.text') }}</small>
        <div class="seg many" role="radiogroup" :aria-label="t('lng.app')">
          <button v-for="l in I18n.state.languages" :key="l.code" type="button" role="radio" :aria-checked="String(look.lang === l.code)" @click="pickApp(l.code)">{{ l.name }}</button>
        </div>
      </div>
      <div class="srow ea-langadd">
        <b>{{ t('ea.lng.new') }}</b>
        <small>{{ t('ea.lng.new.text') }}</small>
        <LangAdd />
      </div>
      <div v-if="st.msg && st.at === 'app'" class="ea-msg"><p v-if="st.bad" class="err" role="alert"><b>{{ st.msg }}</b></p><p v-else class="note" role="status">{{ st.msg }}</p></div>
    </div>

    <div class="locks">
      <h4>{{ t('lng.work') }}</h4>
      <div class="srow ea-wide">
        <b>{{ t('ea.lng.work.row') }}<span class="who">{{ t('settings.who.project') }}</span></b>
        <small>{{ t('lng.work.text') }} {{ t('lng.work.old') }}<template v-if="st.source === 'env' || st.source === 'layout'"> {{ t('as.lang.over.' + st.source) }}</template></small>
        <div class="seg many" role="radiogroup" :aria-label="t('lng.work')">
          <button v-for="l in I18n.state.languages" :key="l.code" type="button" role="radio" :aria-checked="String(st.work === l.code)" :disabled="st.saving" @click="pickWork(l.code)">{{ l.name }}</button>
        </div>
      </div>
      <div class="srow">
        <b>{{ t('lng.ex') }}</b>
        <small v-if="!st.exceptions.length">{{ t('lng.ex.none') }}</small>
        <small v-else class="ea-links">
          <button v-for="e in st.exceptions" :key="e.kind + e.id" type="button" class="link" @click="goType(e)">{{ t('lng.ex.' + e.kind, { name: e.name }) }}: {{ e.language ? nameOf(e.language) : nameOf(st.work) }}<template v-if="e.also.length"> + {{ e.also.map(nameOf).join(', ') }}</template> ›</button>
        </small>
      </div>
      <div class="srow">
        <b>{{ t('lng.check') }}<span class="who">{{ t('settings.who.project') }}</span></b>
        <small>{{ t('lng.check.hint') }}</small>
        <div class="seg" role="radiogroup" :aria-label="t('lng.check')"><button type="button" role="radio" :aria-checked="String(st.check === 'off')" @click="pickCheck('off')">{{ t('lng.check.off') }}</button><button type="button" role="radio" :aria-checked="String(st.check === 'tell')" @click="pickCheck('tell')">{{ t('lng.check.tell') }}</button></div>
      </div>
      <div class="srow">
        <b>{{ t('lng.scan') }}</b>
        <small>{{ t('ea.lng.scan.text') }}</small>
        <span class="ea-ctl"><button type="button" class="btn" :disabled="scan.busy" @click="runScan">{{ scan.busy ? t('ds.loading') : t('lng.scan.go') }}</button></span>
      </div>
      <div v-if="scan.found" class="ea-pad">
        <p v-if="!scan.found.length" class="note">{{ t('lng.scan.none') }}</p>
        <template v-else>
          <p class="note">{{ t('lng.scan.found', { n: scan.found.length }) }}</p>
          <ul class="lng-found"><li v-for="f in scan.found.slice(0, 12)" :key="f.file"><code>{{ f.file }}</code> <small>{{ nameOf(f.got) }} › {{ nameOf(f.want) }}</small></li></ul>
          <p v-if="scan.found.length > 12" class="note">{{ t('ov.use.more', { n: scan.found.length - 12 }) }}</p>
          <div v-if="!scan.task"><button type="button" class="btn primary" :disabled="scan.busy" @click="toTask">{{ t('lng.scan.task') }}</button></div>
          <p v-else class="note">{{ t('lng.scan.made', { id: scan.task.id, step: scan.task.stepName || '–' }) }}</p>
        </template>
      </div>
      <div v-if="st.file" class="srow">
        <b><code>{{ st.file }}</code></b>
        <small>{{ t('ea.lng.file') }}</small>
      </div>
      <div v-if="st.msg && st.at === 'work'" class="ea-msg"><p v-if="st.bad" class="err" role="alert"><b>{{ st.msg }}</b></p><p v-else class="note" role="status">{{ st.msg }}</p></div>
    </div>

    <div class="locks">
      <h4>{{ t('lng.chat') }}</h4>
      <div class="srow ea-wide">
        <b>{{ t('ea.lng.chat.row') }}<span class="who">{{ t('settings.who.me') }}</span></b>
        <small>{{ chatSame ? t('lng.chat.same', { lang: nameOf(st.work) }) : t('lng.chat.text', { chat: nameOf(st.chatNow), work: nameOf(st.work) }) }}</small>
        <div class="seg many" role="radiogroup" :aria-label="t('lng.chat')">
          <button type="button" role="radio" :aria-checked="String(!st.chat)" @click="pickChat('')">{{ t('lng.chat.likeApp') }}</button>
          <button v-for="l in I18n.state.languages" :key="l.code" type="button" role="radio" :aria-checked="String(st.chat === l.code)" @click="pickChat(l.code)">{{ l.name }}</button>
        </div>
      </div>
      <div v-if="st.msg && st.at === 'chat'" class="ea-msg"><p v-if="st.bad" class="err" role="alert"><b>{{ st.msg }}</b></p><p v-else class="note" role="status">{{ st.msg }}</p></div>
    </div>
  </template>`,
};
