import { reactive, computed, onMounted } from 'vue';
import { t } from '../core/i18n.js';
import { api } from '../core/api.js';
import { Theme, specOfTheme, designKey } from '../core/theme.js';
import { Design, versions, defaultColor, parse } from '../core/design.js';
import { platform } from '../core/platform.js';
import { companyDesign, companyTheme, loadCompanyDesign } from '../core/company-design.js';
import DesignPreview from './DesignPreview.js';
import ConfirmRow from './ConfirmRow.js';

/**
 * 1.49: Firmendesign — trinity-internal › Einstellungen › Aussehen, above the person's own look (SettingsAllPage).
 * Everyone sees which design the internal shows; the admin picks it from the same cards as in the workbench (own
 * designs „Für mich“ and „Team“, the templates with their colour) or uploads a design.json, and can remove it.
 * The server keeps it (contract 1.49, /design); the person's own look in the workbench stays as it is.
 */
export default {
  components: { DesignPreview, ConfirmRow },
  setup() {
    const ui = reactive({ busy: '', msg: '', bad: false, sure: false, open: false });
    onMounted(() => { loadCompanyDesign(); });
    // like PlatformSettings: open sign-in makes everyone admin; the server refuses everyone else anyway
    const admin = computed(() => companyDesign.admin || platform.auth === 'open' || !!(platform.me && platform.me.role === 'admin'));
    const current = computed(() => companyTheme());
    const spec = def => ({ ...specOfTheme(def), theme: designKey(def.scope, def.id) });
    const modeOf = def => (Array.isArray(def.modes) && def.modes.length === 1 ? def.modes[0] : Theme.state.resolved);
    // the same cards as Aussehen: own designs (Für mich, Team), then the templates with their first version and colour
    const own = computed(() => Object.values(Theme.state.themes).filter(d => d && !d.builtin && (d.scope === 'me' || d.scope === 'team'))
      .sort((a, b) => a.name.localeCompare(b.name)));
    const templates = computed(() => (Design.state.ready ? Design.state.types.map(x => x.id) : []).map(ty => {
      const v = versions(ty)[0]?.id;
      return { type: ty, version: v, color: defaultColor(ty, v), mode: versions(ty)[0]?.mode || Theme.state.resolved };
    }));
    const when = iso => { try { return new Date(iso).toLocaleDateString(undefined, { day: 'numeric', month: 'long', year: 'numeric' }); } catch { return ''; } };
    function say(m, bad = false) { ui.msg = m; ui.bad = bad; }
    const ERR = { 'not-admin': 'fd.err.admin', big: 'fd.err.big', asset: 'fd.err.asset', 'not-connected': 'fd.err.connect', unreachable: 'fd.err.reach' };
    async function put(key, body, name) {
      ui.busy = key; say('');
      const r = await api.platformCompanyDesignSet(body).catch(() => ({ ok: false, error: 'unreachable' }));
      ui.busy = '';
      if (!r.ok) return say(t(ERR[r.error] || 'fd.err.server'), true);
      await Theme.reload();
      await loadCompanyDesign();
      ui.open = false;
      say(body.remove ? t('fd.removed') : t('fd.set.done', { name }));
    }
    const useOwn = d => put('own:' + d.scope + '/' + d.id, { from: designKey(d.scope, d.id) }, d.name);
    const useTemplate = x => put('tpl:' + x.type, { template: { type: x.type, version: x.version, color: x.color }, name: t('dz.type.' + x.type) }, t('dz.type.' + x.type));
    async function upload(e) {
      const file = e.target.files && e.target.files[0]; e.target.value = '';
      if (!file) return;
      let def = null;
      try { const text = await file.text(); const raw = JSON.parse(text); def = raw && typeof raw === 'object' && (raw.light || raw.dark || raw.design) ? raw : (parse(text) ? { name: raw.name, design: parse(text) } : null); } catch { def = null; }
      if (!def) return say(t('fd.err.json'), true);
      const name = String(def.name || file.name.replace(/\.json$/i, '')).slice(0, 40);
      await put('upload', { def, name }, name);
    }
    const remove = () => { ui.sure = false; return put('remove', { remove: true }); };
    return { t, ui, platform, companyDesign, admin, current, spec, modeOf, own, templates, when, useOwn, useTemplate, upload, remove };
  },
  template: `
  <div class="locks cn-box cn-wrap fd" data-trinity="internal.company-design">
    <h4>{{ t('fd.h') }}<span>{{ t('dp.origin.company') }}</span></h4>
    <div class="cn-in fd-in">
      <p class="fd-lead">{{ t('fd.lead') }}</p>
      <div v-if="current" class="fd-now">
        <div class="fd-prev"><DesignPreview :spec="spec(current)" :mode="modeOf(current)" /></div>
        <div class="fd-now-txt">
          <small class="design-origin">{{ t('fd.now') }}</small>
          <b>{{ current.name }}</b>
          <span v-if="current.updated">{{ t('fd.since', { date: when(current.updated) }) }}</span>
          <div v-if="admin" class="dzp-acts">
            <button class="btn" type="button" data-trinity="internal.company-design.change" :aria-expanded="String(ui.open)" @click="ui.open = !ui.open">{{ t('fd.change') }}</button>
            <button v-if="!ui.sure" class="btn" type="button" :disabled="!!ui.busy" @click="ui.sure = true">{{ t('fd.remove') }}</button>
            <ConfirmRow v-else @yes="remove" @no="ui.sure = false" />
          </div>
        </div>
      </div>
      <p v-else class="fd-none">{{ companyDesign.connected || platform.url ? t('fd.none') : t('fd.err.connect') }}</p>
      <p v-if="!admin && (platform.url || companyDesign.connected)" class="fd-note">{{ t('fd.adminOnly') }}</p>

      <template v-if="admin && (ui.open || !current)">
        <h5 class="fd-h">{{ t('fd.pick') }}</h5>
        <p class="fd-note">{{ t('fd.pick.d') }}</p>
        <div class="dzp-grid fd-grid">
          <article v-for="d in own" :key="d.scope + '/' + d.id" class="dzp-card fd-card" :aria-current="String(!!current && current.name === d.name)">
            <button class="dzp-thumb" type="button" :aria-label="t('fd.use', { name: d.name })" :disabled="!!ui.busy" @click="useOwn(d)"><DesignPreview :spec="spec(d)" :mode="modeOf(d)" /></button>
            <div class="dzp-body">
              <div class="row"><b>{{ d.name }}</b><small class="design-origin">{{ t('dp.origin.' + d.scope) }}</small></div>
              <button class="btn" type="button" :disabled="!!ui.busy" @click="useOwn(d)">{{ ui.busy === 'own:' + d.scope + '/' + d.id ? t('fd.busy') : t('fd.set') }}</button>
            </div>
          </article>
          <article v-for="x in templates" :key="x.type" class="dzp-card fd-card">
            <button class="dzp-thumb" type="button" :aria-label="t('fd.use', { name: t('dz.type.' + x.type) })" :disabled="!!ui.busy" @click="useTemplate(x)"><DesignPreview :spec="{ type: x.type, version: x.version, color: x.color }" :mode="x.mode" /></button>
            <div class="dzp-body">
              <div class="row"><b>{{ t('dz.type.' + x.type) }}</b><small class="design-origin">{{ t('dp.origin.template') }}</small></div>
              <button class="btn" type="button" :disabled="!!ui.busy" @click="useTemplate(x)">{{ ui.busy === 'tpl:' + x.type ? t('fd.busy') : t('fd.set') }}</button>
            </div>
          </article>
        </div>
        <div class="dzp-acts fd-up">
          <label class="btn" :aria-disabled="String(!!ui.busy)">{{ ui.busy === 'upload' ? t('fd.busy') : t('fd.upload') }}<input type="file" accept=".json,application/json" hidden :disabled="!!ui.busy" @change="upload"></label>
          <small class="fd-note">{{ t('fd.upload.d') }}</small>
        </div>
      </template>
      <p v-if="ui.msg && ui.bad" class="err" role="alert"><b>{{ ui.msg }}</b></p>
      <p v-else-if="ui.msg" class="note" role="status">{{ ui.msg }}</p>
    </div>
  </div>`,
};
