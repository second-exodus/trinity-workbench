import { reactive, computed, onBeforeUnmount } from 'vue';
import { t, I18n } from '../core/i18n.js';
import { api } from '../core/api.js';
import { platform } from '../core/platform.js';
import { mascotNow, mascotPics, loadCompanyMascot } from '../core/mascot.js';
import { readPicture, makeReady, templatePng, TYPES } from '../core/mascot-pictures.js';
import ConfirmRow from './ConfirmRow.js';

/**
 * 1.66: Firmen-Maskottchen — Einstellungen › Maskottchen of the workbench, above the person's own setting, only for an
 * admin of the connected trinity-internal (docs/maskottchen.md, draft „Eigenes Maskottchen“ JrxxJjCkphMtR5C79yjytK).
 * None yet: everyone sees Mnemo, the admin uploads five pictures on the template (core/mascot-pictures.js makes them one
 * size, feet on the lower edge) and gives a name; „Für alle in der Firma übernehmen“ sets it on the server
 * (engine/lib/platform-mascot.js). Set: its pictures, since when, Ändern (upload anew) and Entfernen (Mnemo again).
 * „Mit Trinity bauen“ opens the builder with the chat (components/MascotBuilder.js, step 4) over the page; Ändern offers
 * both ways again.
 */
const NAMES = ['walk-1', 'walk-2', 'walk-3', 'front', 'wave'];
const NEEDED = NAMES.slice(0, 4);
const KEY = { 'walk-1': 'w1', 'walk-2': 'w2', 'walk-3': 'w3', front: 'front', wave: 'wave' };
const ERR = { 'not-admin': 'fm.err.admin', big: 'fm.err.big', 'not-connected': 'fm.err.reach', unreachable: 'fm.err.reach' };

export default {
  components: { ConfirmRow },
  setup() {
    const ui = reactive({ mode: '', busy: '', msg: '', bad: false, sure: false, name: '', pics: {} });
    // like the company design: open sign-in makes everyone admin; the server refuses everyone else anyway
    const admin = computed(() => !!platform.url && (mascotNow.admin || platform.auth === 'open' || !!(platform.me && platform.me.role === 'admin')));
    const current = computed(() => mascotNow.company);
    const now = computed(() => mascotPics());
    const when = iso => { try { return new Date(iso).toLocaleDateString(I18n.state.lang, { day: 'numeric', month: 'numeric', year: 'numeric' }); } catch { return ''; } };
    const say = (m, bad = false) => { ui.msg = m; ui.bad = bad; };
    const free = () => { for (const p of Object.values(ui.pics)) if (p && p.url) URL.revokeObjectURL(p.url); ui.pics = {}; };
    onBeforeUnmount(free);
    function upload() { free(); ui.name = current.value ? current.value.name : ''; ui.mode = 'up'; say(''); }
    function build() { free(); ui.mode = ''; say(''); mascotNow.notice = ''; mascotNow.builder = true; }
    // what the builder said when it set the mascot, shown here once
    if (mascotNow.notice) { say(mascotNow.notice); mascotNow.notice = ''; }
    function cancel() { free(); ui.mode = ''; say(''); }
    async function pick(n, e) {
      const file = e.target.files && e.target.files[0]; e.target.value = '';
      if (!file) return;
      const old = ui.pics[n];
      try {
        const p = await readPicture(file);
        if (old && old.url) URL.revokeObjectURL(old.url);
        ui.pics = { ...ui.pics, [n]: { ...p, bad: p.opaque ? 'opaque' : '' } };
        if (!ui.name) ui.name = file.name.replace(/\.[^.]+$/, '').replace(/[-_ ]*(walk|gehen|front|stehen|wave|winken)[-_ ]*\d*$/i, '').slice(0, 40);
      } catch { ui.pics = { ...ui.pics, [n]: { bad: 'read' } }; }
    }
    const state = n => { const p = ui.pics[n]; return !p ? '' : p.bad ? 'bad' : 'ok'; };
    const missing = computed(() => NEEDED.filter(n => state(n) !== 'ok'));
    const ready = computed(() => !missing.value.length && !NAMES.some(n => state(n) === 'bad') && !!ui.name.trim());
    async function template() {
      const blob = await templatePng();
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob); a.download = 'maskottchen-vorlage-720.png';
      document.body.append(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(a.href), 4000);
    }
    async function setForAll() {
      if (!ui.name.trim()) return say(t('fm.err.name'), true);
      if (missing.value.length) return say(t('fm.err.files'), true);
      ui.busy = 'set'; say('');
      let r;
      try {
        const files = await makeReady(Object.fromEntries(NAMES.filter(n => state(n) === 'ok').map(n => [n, ui.pics[n]])));
        r = await api.platformCompanyMascotSet({ name: ui.name.trim(), files }).catch(() => ({ ok: false, error: 'unreachable' }));
      } catch { r = { ok: false, error: 'read' }; }
      ui.busy = '';
      if (!r.ok) {
        const d = (r.details || [])[0];
        if (d === 'same-size') return say(t('fm.err.size'), true);
        if (d === 'files') return say(t('fm.err.files'), true);
        if (d === 'name') return say(t('fm.err.name'), true);
        if (NAMES.includes(d)) return say(t('fm.err.pic', { pic: t('fm.pic.' + d) }), true);
        return say(t(ERR[r.error] || 'fm.err.server'), true);
      }
      const name = ui.name.trim();
      free(); ui.mode = '';
      await loadCompanyMascot();
      say(t('fm.done', { name }));
    }
    async function remove() {
      ui.sure = false; ui.busy = 'remove'; say('');
      const r = await api.platformCompanyMascotSet({ remove: true }).catch(() => ({ ok: false, error: 'unreachable' }));
      ui.busy = '';
      if (!r.ok) return say(t(ERR[r.error] || 'fm.err.server'), true);
      await loadCompanyMascot();
      say(t('fm.removed'));
    }
    return { t, ui, admin, current, now, when, NAMES, KEY, TYPES, upload, build, cancel, pick, state, ready, template, setForAll, remove };
  },
  template: `
  <div v-if="admin" class="locks cn-box cn-wrap fm" data-trinity="workbench.company-mascot">
    <h4>{{ t('fm.h') }}<span>{{ t('fm.h.hint') }}</span></h4>
    <div class="cn-in fm-in">
      <template v-if="ui.mode === 'up'">
        <div class="fm-row"><b>{{ t('fm.up') }}</b><span class="fm-note">{{ t('fm.up.fmt') }}</span></div>
        <div class="fm-tiles">
          <label v-for="n in NAMES" :key="n" class="fm-tile" :class="state(n)">
            <span class="fm-fr">
              <img v-if="ui.pics[n] && ui.pics[n].url" :src="ui.pics[n].url" alt="">
              <span v-else class="fm-plus" aria-hidden="true">+</span>
            </span>
            <b>{{ t('fm.pic.' + n) }}</b>
            <span class="fm-st">{{ state(n) === 'bad' ? t('fm.bad.' + ui.pics[n].bad) : (state(n) === 'ok' ? '✓ ' : '') + t(n === 'front' || n === 'wave' ? 'fm.front' : 'fm.side') }}</span>
            <input type="file" :accept="TYPES.join(',')" hidden :aria-label="t('fm.pick', { pic: t('fm.pic.' + n) })" :disabled="!!ui.busy" @change="pick(n, $event)">
          </label>
        </div>
        <p class="fm-note">{{ t('fm.up.note') }}</p>
        <div class="fm-row">
          <label class="fm-name">{{ t('fm.name') }}<input class="inp" v-model="ui.name" maxlength="40" :placeholder="t('fm.name.ph')"></label>
          <button class="btn primary" type="button" :disabled="!ready || !!ui.busy" @click="setForAll">{{ ui.busy === 'set' ? t('fm.busy') : t('fm.set') }}</button>
          <button class="btn" type="button" @click="template">{{ t('fm.tpl') }}</button>
          <button class="link" type="button" :disabled="!!ui.busy" @click="cancel">{{ t('fm.cancel') }}</button>
        </div>
      </template>
      <template v-else-if="current && ui.mode !== 'choose'">
        <div class="fm-now">
          <div class="fm-pics"><img v-for="n in NAMES" :key="n" :src="now[KEY[n]]" alt=""></div>
          <div class="fm-now-txt">
            <small class="design-origin">{{ t('fm.now') }}</small>
            <b>{{ current.name }}</b>
            <span v-if="current.updated">{{ t('fm.since', { date: when(current.updated) }) }}</span>
          </div>
        </div>
        <div class="dzp-acts">
          <button class="btn" type="button" :disabled="!!ui.busy" @click="ui.mode = 'choose'">{{ t('fm.change') }}</button>
          <button v-if="!ui.sure" class="btn" type="button" :disabled="!!ui.busy" @click="ui.sure = true">{{ t('fm.remove') }}</button>
          <ConfirmRow v-else :question="t('fm.remove.ask')" :yes="t('fm.remove')" @yes="remove" @no="ui.sure = false" />
        </div>
      </template>
      <template v-else>
        <p v-if="!current" class="fm-lead">{{ t('fm.none') }}</p>
        <div class="fm-ways">
          <div class="fm-way">
            <b>{{ t('fm.way.ai') }}</b><small>{{ t('fm.way.ai.d') }}</small>
            <span class="dzp-acts"><button class="btn primary" type="button" @click="build">{{ t('fm.way.ai') }}</button></span>
          </div>
          <div class="fm-way">
            <b>{{ t('fm.up') }}</b><small>{{ t('fm.up.d') }}</small>
            <span class="dzp-acts"><button class="btn" type="button" @click="upload">{{ t('fm.up.go') }}</button><button class="btn" type="button" @click="template">{{ t('fm.tpl') }}</button></span>
          </div>
        </div>
        <button v-if="current" class="link fm-back" type="button" @click="ui.mode = ''">{{ t('fm.cancel') }}</button>
      </template>
      <p v-if="ui.msg && ui.bad" class="err" role="alert"><b>{{ ui.msg }}</b></p>
      <p v-else-if="ui.msg" class="note" role="status">{{ ui.msg }}</p>
    </div>
  </div>`,
};
