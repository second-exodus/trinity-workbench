import { Icon } from './Icon.js';
import { computed, onMounted, reactive } from 'vue';
import { t } from '../core/i18n.js';
import { api } from '../core/api.js';
import { call } from '../core/call.js';
import { exts, loadExts, setExts, openExt, closeExt, stageExt } from '../core/call-ext.js';
import { app, openSettings } from '../core/store.js';
import CallExtFrame from './CallExtFrame.js';

/**
 * Call › Erweiterungen (design entwicklung/design/calls-v2.html, 14): the extensions there are, the ones open in this
 * call with their page, „Auf die Bühne“ for everyone. Under each what it may. A team extension whose rights the person
 * has not said yes to asks first (the same yes as in Einstellungen › Trinity › Erweiterungen im Call).
 */
export default {
  components: { Icon, CallExtFrame },
  setup() {
    const st = reactive({ busy: '', msg: '' });
    onMounted(() => loadExts());
    const stage = computed(() => (call.info && call.info.stage) || null);
    const kept = computed(() => (call.info && call.info.exts) || []);
    const opened = computed(() => exts.open.map(n => exts.list.find(x => x.name === n)).filter(Boolean));
    const rows = computed(() => exts.list.filter(x => x.status !== 'off'));
    const mayText = x => (x.may.length ? x.may.map(m => t('pcx.may.' + m)).join(' · ') : t('pcx.may.none')) + (x.hosts.length ? ' · ' + t('pcx.hosts', { hosts: x.hosts.join(', ') }) : '');
    const stateOf = x => (stage.value && stage.value.ext === x.name ? t('pcx.st.stage') : exts.open.includes(x.name) ? t('pcx.st.open') : kept.value.includes(x.name) ? t('pcx.st.kept') : '');
    async function yes(x) {
      st.busy = x.name; st.msg = '';
      try { const r = await api.callExtState(x.name, { on: true, yes: true }); if (r.ok) { setExts(r.exts); openExt(x.name); } else st.msg = r.error; }
      catch (e) { st.msg = e.message; } finally { st.busy = ''; }
    }
    const canStage = x => (x.place || []).includes('stage') && (x.may || []).includes('send') && call.media !== 'jitsi';
    const toStage = (x, on) => stageExt(x.name, on);
    const settings = () => { app.aiTopic = 'callext'; openSettings('ai'); };
    return { t, exts, st, stage, opened, rows, mayText, stateOf, yes, openExt, closeExt, canStage, toStage, settings };
  },
  template: `<div class="pcx-tab">
    <div v-for="x in opened" :key="'o' + x.name" class="pcx-open">
      <div class="pcx-open-h"><b>{{ x.title }}</b>
        <span class="pcv-row">
          <button v-if="canStage(x)" type="button" class="btn sm" @click="toStage(x, !(stage && stage.ext === x.name))">{{ stage && stage.ext === x.name ? t('pcx.unstage') : t('pcx.stage') }}</button>
          <button type="button" class="btn sm" @click="closeExt(x.name)">{{ t('pcx.close') }}</button></span></div>
      <CallExtFrame :ext="x" place="side" />
    </div>
    <p v-if="!exts.ready" class="hint">{{ t('pcx.loading') }}</p>
    <p v-else-if="exts.error" class="hint" role="alert">{{ exts.error }}</p>
    <div v-for="x in rows" :key="x.name" class="pcx-ex" :class="{ on: stateOf(x) }">
      <span class="pcx-ex-i" aria-hidden="true"><Icon name="extension" /></span>
      <div><b>{{ x.title }}</b><small>{{ stateOf(x) || x.sentence }}</small><small class="pcx-may">{{ mayText(x) }}</small></div>
      <button v-if="x.status === 'ask'" type="button" class="btn sm" :disabled="st.busy === x.name" :title="t('pcx.yes.hint')" @click="yes(x)">{{ t('pcx.yes') }}</button>
      <button v-else-if="exts.open.includes(x.name)" type="button" class="btn sm" @click="closeExt(x.name)">{{ t('pcx.close') }}</button>
      <button v-else type="button" class="btn sm" @click="openExt(x.name)">{{ t('pcx.start') }}</button>
    </div>
    <small v-if="st.msg" class="hint" role="alert">{{ st.msg }}</small>
    <p class="hint">{{ t('pcx.more') }} <button type="button" class="link" @click="settings">{{ t('pcx.settings') }}</button></p>
    <p class="hint">{{ t('pcx.more.share') }}</p>
  </div>`,
};
