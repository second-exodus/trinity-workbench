import { reactive, computed, onMounted } from 'vue';
import { t } from '../core/i18n.js';
import { api } from '../core/api.js';
import { useUnsaved } from '../core/leave.js';
import ChangePanel from './ChangePanel.js';
import StateLine from './StateLine.js';

/**
 * Einstellungen › Assets (engine/lib/assets.js): where things are kept for all types, what an asset
 * is and what holds for it (types), where the library looks (folders), which links are material,
 * where something new goes (rules, mine first, then the team's; the first that fits wins). Each
 * theme is a dropdown with a line saying what holds. One draft, saved together: the team's part
 * into config.json with one commit, my rules into my own file; the part for the AI follows.
 * Design standard A/D2: every part is a box (.locks > h4, the summary in the head, folds with core/fold.js); types and rules
 * open one by one; on the right the ChangePanel with the files saving writes („Speichern und committen · Nur speichern · Abbrechen“).
 */
const clone = x => JSON.parse(JSON.stringify(x));
// days the copy stays after an upload: a number, "always" (shown ∞), "" (as the level above)
const keepText = v => (v === 'always' ? '∞' : v === '' || v === undefined || v === null ? '' : String(v));
const keepValue = s => { const v = String(s || '').trim(); if (!v) return ''; if (v === '∞' || /^(always|immer)$/i.test(v)) return 'always'; const n = Math.floor(+v); return Number.isFinite(n) && n >= 0 ? n : ''; };

export default {
  components: { ChangePanel, StateLine },
  setup() {
    // skipped: folder lines the library does not follow (they leave the workbench and are not {host}/…)
    const st = reactive({ file: '', loading: true, error: '', d: null, base: '', vias: [], hooks: [], lfs: null, me: '', open: -1, msg: '', bad: false, saving: false, skipped: [],
      fold: { all: false, types: false, show: false, hosts: false, rules: false }, tfold: {} });
    function take(r) {
      st.d = { local: r.local || '', keep: keepText(r.keep), askAbove: r.askAbove || '', types: clone(r.types).map(x => ({ ...x, keep: keepText(x.keep) })), show: (r.show || []).join('\n'), rules: clone(r.rules), hosts: (r.hosts || []).join('\n') };
      st.base = JSON.stringify(st.d); st.vias = r.vias || []; st.me = r.me || ''; st.file = r.file || ''; st.skipped = r.showSkipped || [];
      if (r.assetHooks) st.hooks = r.assetHooks;
      if (r.lfs) st.lfs = r.lfs;
    }
    async function load() { st.loading = true; st.error = ''; try { take(await api.assets()); } catch (e) { st.error = e.message; } finally { st.loading = false; } }
    onMounted(load);
    const dirty = computed(() => st.d && JSON.stringify(st.d) !== st.base);
    useUnsaved(() => !!dirty.value);
    // the files saving writes: the team's config.json, and my own file when my rules changed
    const mineOf = d => JSON.stringify(d.rules.filter(r => r.for === 'me'));
    const files = computed(() => {
      if (!st.d) return [];
      const out = [{ path: st.file || 'config.json', kind: 'mod' }];
      if (st.me && mineOf(st.d) !== mineOf(JSON.parse(st.base))) out.push({ path: st.me, kind: 'mod' });
      return out;
    });
    function cancel() { if (st.base) { st.d = JSON.parse(st.base); st.open = -1; st.tfold = {}; st.msg = ''; } }
    const typeName = ty => ty.name || t('as.type.' + ty.id);
    const extText = ty => ty.ext.join(', ');
    function setExt(ty, v) { ty.ext = v.split(/[,\s]+/).map(x => x.trim().toLowerCase()).filter(Boolean).map(x => (x.startsWith('.') ? x : '.' + x)); }
    function addType() {
      st.d.types.push({ id: 'typ' + (st.d.types.length + 1), name: t('sas.t.newname'), ext: [], names: [], preview: 'file', max: 0, store: 'git', over: '', with: [], local: '', keep: '', show: null, builtin: false });
      st.tfold[st.d.types.length - 1] = true;
    }
    const removeType = i => st.d.types.splice(i, 1);
    const typeLabel = id => (id === '*' ? t('sas.r.any') : typeName(st.d.types.find(x => x.id === id) || { id }));
    const hookName = id => (st.hooks.find(h => h.id === id) || {}).name || id;
    function toggleWith(ty, id) { const i = ty.with.indexOf(id); if (i >= 0) ty.with.splice(i, 1); else ty.with.push(id); }
    const keepWords = v => { const k = keepValue(v); return k === 'always' ? t('sas.keep.always') : k === 0 ? t('sas.keep.now') : t('sas.keep.days', { n: k }); };
    // the line under a closed dropdown: what holds
    const allSum = computed(() => t('sas.all.sum', { local: st.d.local || '.cache/assets', keep: keepWords(st.d.keep === '' ? 30 : st.d.keep) }));
    function typeSum(ty) {
      const out = [];
      if (ty.preview !== 'link' && ty.ext.length) out.push(ty.ext.slice(0, 3).join(' ') + (ty.ext.length > 3 ? ' …' : ''));
      if (ty.preview !== 'link') {
        out.push(t('sas.store.' + ty.store) + (ty.store === 'upload' && ty.with.length ? ' · ' + ty.with.map(hookName).join(', ') : ''));
        if (ty.max && ty.over && ty.over !== ty.store) out.push(t('sas.t.sum.over', { max: ty.max, over: t('sas.store.' + ty.over) }));
        if (ty.local) out.push(ty.local);
        if (ty.keep !== '') out.push(t('sas.t.sum.keep', { keep: keepWords(ty.keep) }));
        if (ty.preview === 'page') out.push(t('sas.scripts.' + (ty.scripts === 'on' ? 'on' : 'off')));
      }
      return out.join(' · ');
    }
    const lines = s => s.split(/\r?\n/).map(x => x.trim()).filter(Boolean);
    const mine = computed(() => st.d.rules.filter(r => r.for === 'me').length);
    function sentence(r) {
      return `${typeLabel(r.type)} · ${t('sas.via.' + r.via)}${r.if === 'task' ? ' · ' + t('sas.if.task') : ''}`;
    }
    // "as the type" names what the type says, so the rule's line tells where it really goes
    function storeWord(r) {
      if (r.store !== 'type') return t('sas.store.' + r.store);
      const ty = st.d.types.find(x => x.id === r.type);
      return ty ? t('sas.store.type') + ' (' + t('sas.store.' + ty.store) + ')' : t('sas.store.type');
    }
    function addRule() { st.d.rules.push({ type: 'image', via: 'pasted', if: '', to: '{memory}/assets/inbox', name: '{name}', store: 'type', elsewhere: 'tell', for: 'team' }); st.open = st.d.rules.length - 1; st.fold.rules = true; }
    function move(i, by) { const j = i + by; if (j < 0 || j >= st.d.rules.length) return; const r = st.d.rules.splice(i, 1)[0]; st.d.rules.splice(j, 0, r); st.open = j; }
    function removeRule(i) { st.d.rules.splice(i, 1); st.open = -1; }
    async function save(commit = true) {
      st.saving = true; st.msg = ''; st.bad = false;
      try {
        const r = await api.assetsConfig({ local: st.d.local, keep: keepValue(st.d.keep), askAbove: st.d.askAbove === '' ? 20 : st.d.askAbove, types: st.d.types.map(x => ({ ...x, keep: keepValue(x.keep) })),
          show: lines(st.d.show), rules: st.d.rules, hosts: lines(st.d.hosts), commit });
        if (!r.ok) throw new Error(r.error);
        take(r); st.msg = t(r.committed ? 'sas.saved' : 'sas.savedLocal');
      } catch (e) { st.msg = t('ep.failed', { msg: e.message || t('as.lang.fail') }); st.bad = true; } finally { st.saving = false; }
    }
    return { load, files, cancel, t, st, dirty, typeName, extText, setExt, addType, removeType, typeLabel, hookName, toggleWith, allSum, typeSum, lines, mine, sentence, storeWord, addRule, move, removeRule, save };
  },
  template: `
  <div class="ep-stack">
    <p class="ep-lead">{{ t('sas.intro') }}</p>
    <StateLine v-if="st.loading" loading framed />
    <div v-else-if="st.error" class="ep-err"><p class="err" role="alert">{{ t('ep.loadfail', { msg: st.error }) }}</p><button class="btn sm" type="button" @click="load">{{ t('ep.reload') }}</button></div>
    <div v-else class="ep-ed">
      <div class="ep-stack">
        <div class="locks">
          <h4>{{ t('sas.all') }}<span>{{ allSum }}</span></h4>
          <div class="q-row"><label class="q-l" for="sas-all-local">{{ t('sas.local') }}</label><input id="sas-all-local" v-model="st.d.local" class="inp mono" placeholder=".cache/assets" spellcheck="false"></div>
          <div class="q-row"><label class="q-l" for="sas-all-keep">{{ t('sas.keep') }}</label><input id="sas-all-keep" v-model="st.d.keep" class="inp sas-short" placeholder="30"><small class="hintline">{{ t('sas.all.hint') }}</small></div>
          <div class="q-row"><label class="q-l" for="sas-all-ask">{{ t('sas.ask') }}</label><input id="sas-all-ask" v-model.number="st.d.askAbove" class="inp sas-short" type="number" min="1" step="1" placeholder="20"><small class="hintline">{{ t('sas.ask.hint') }}</small></div>
        </div>

        <div class="locks">
          <h4>{{ t('sas.types') }}<span>{{ t('sas.types.sum', { n: st.d.types.length, list: st.d.types.map(typeName).join(', ') }) }}</span></h4>
          <p class="sas-hint hintline">{{ t('sas.types.hint') }}</p>
          <template v-for="(ty, i) in st.d.types" :key="i">
            <div class="srow" :class="{ 'sas-on': !!st.tfold[i] }">
              <b>{{ typeName(ty) }}</b>
              <small>{{ typeSum(ty) }}</small>
              <span class="ep-ctl"><button class="link" type="button" :aria-expanded="String(!!st.tfold[i])" @click="st.tfold[i] = !st.tfold[i]">{{ t('kn.set') }}</button></span>
            </div>
            <div v-if="st.tfold[i]" class="sas-pad sas-open">
              <div class="sas-fields">
                <label v-if="!ty.builtin" class="sas-f">{{ t('sas.t.name') }}<input :id="'sas-tn-' + i" v-model="ty.name" class="inp"></label>
                <label v-if="ty.preview !== 'link'" class="sas-f">{{ t('sas.t.ext') }}<input :id="'sas-te-' + i" class="inp mono" :value="extText(ty)" @change="setExt(ty, $event.target.value)"></label>
                <span v-else class="hintline">{{ t('sas.t.link') }}</span>
                <template v-if="ty.preview !== 'link'">
                  <label class="sas-f">{{ t('sas.t.store') }}<select :id="'sas-ts-' + i" v-model="ty.store" class="inp"><option value="git">{{ t('sas.store.git') }}</option><option value="lfs">{{ t('sas.store.lfs') }}</option><option value="local">{{ t('sas.store.local') }}</option><option value="upload">{{ t('sas.store.upload') }}</option><option value="internal">{{ t('sas.store.internal') }}</option></select></label>
                  <label class="sas-f sas-num">{{ t('sas.t.max') }}<input :id="'sas-tm-' + i" v-model.number="ty.max" class="inp" type="number" min="0" step="1"></label>
                  <label class="sas-f">{{ t('sas.t.over') }}<select :id="'sas-to-' + i" v-model="ty.over" class="inp"><option value="">{{ t('sas.over.same') }}</option><option value="git">{{ t('sas.over.git') }}</option><option value="lfs">{{ t('sas.store.lfs') }}</option><option value="local">{{ t('sas.over.local') }}</option><option value="upload">{{ t('sas.store.upload') }}</option><option value="internal">{{ t('sas.store.internal') }}</option></select></label>
                </template>
              </div>
              <div v-if="ty.preview === 'page'" class="sas-fields">
                <label class="sas-f">{{ t('sas.t.scripts') }}<select :id="'sas-tj-' + i" v-model="ty.scripts" class="inp"><option value="on">{{ t('sas.scripts.on') }}</option><option value="off">{{ t('sas.scripts.off') }}</option></select></label>
                <small class="hintline sas-wide">{{ t('sas.t.page') }}</small>
              </div>
              <p v-if="(ty.store === 'lfs' || ty.over === 'lfs') && st.lfs && !st.lfs.ok" class="err" role="alert">{{ t('sas.lfs.' + st.lfs.why) }}</p>
              <div v-if="ty.store === 'upload' || ty.over === 'upload'" class="sas-f sas-with"><span>{{ t('sas.t.with') }}</span>
                <span v-if="!st.hooks.length" class="hintline">{{ t('asv.box.after.none') }}</span>
                <div v-else class="sas-chips"><span v-for="h in st.hooks" :key="h.id" class="sas-cb"><button :id="'sas-tw-' + i + '-' + h.id" class="cb" type="button" role="checkbox" :aria-checked="String(ty.with.includes(h.id))" :aria-label="h.name" @click="toggleWith(ty, h.id)"></button>{{ h.name }}</span></div>
              </div>
              <div v-if="ty.preview !== 'link'" class="sas-fields">
                <label class="sas-f">{{ t('sas.local') }}<input :id="'sas-tl-' + i" v-model="ty.local" class="inp mono" :placeholder="st.d.local || '.cache/assets'" spellcheck="false"></label>
                <label class="sas-f sas-num">{{ t('sas.keep') }}<input :id="'sas-tk-' + i" v-model="ty.keep" class="inp" :placeholder="st.d.keep || '30'"></label>
              </div>
              <small v-if="ty.preview !== 'link'" class="hintline">{{ t('sas.t.inherit') }}</small>
              <div v-if="!ty.builtin" class="row"><span class="kn-fill"></span><button type="button" class="link" @click="removeType(i)">{{ t('sas.t.remove') }}</button></div>
            </div>
          </template>
          <div class="srow"><b></b><small></small><span class="ep-ctl"><button type="button" class="link" @click="addType">{{ t('sas.t.add') }}</button></span></div>
        </div>

        <div class="locks">
          <h4>{{ t('sas.rules') }}<span>{{ t('sas.rules.sum', { n: st.d.rules.length, me: mine }) }}</span></h4>
          <p class="sas-hint hintline">{{ t('sas.rules.hint') }}</p>
          <template v-for="(r, i) in st.d.rules" :key="i">
            <div class="srow" :class="{ 'sas-on': st.open === i }">
              <b>{{ i + 1 }} · {{ sentence(r) }}</b>
              <small><code>{{ r.to }}/{{ r.name }}</code></small>
              <span class="ep-ctl"><span v-if="r.for === 'me'" class="who">{{ t('sas.for.me') }}</span><span class="ag-tag">{{ storeWord(r) }}</span><button class="link" type="button" :aria-expanded="String(st.open === i)" @click="st.open = st.open === i ? -1 : i">{{ t('kn.set') }}</button></span>
            </div>
            <div v-if="st.open === i" class="sas-edit sas-open">
              <label class="sas-f">{{ t('sas.r.type') }}<select :id="'sas-rt-' + i" v-model="r.type" class="inp"><option value="*">{{ t('sas.r.any') }}</option><option v-for="ty in st.d.types" :key="ty.id" :value="ty.id">{{ typeName(ty) }}</option></select></label>
              <label class="sas-f">{{ t('sas.r.via') }}<select :id="'sas-rv-' + i" v-model="r.via" class="inp"><option v-for="v in st.vias" :key="v" :value="v">{{ t('sas.via.' + v) }}</option></select></label>
              <label class="sas-f">{{ t('sas.r.if') }}<select :id="'sas-ri-' + i" v-model="r.if" class="inp"><option value="">{{ t('sas.if.always') }}</option><option value="task">{{ t('sas.if.task') }}</option></select></label>
              <label class="sas-f sas-wide">{{ t('sas.r.to') }}<input :id="'sas-ro-' + i" v-model="r.to" class="inp mono" spellcheck="false"></label>
              <label class="sas-f">{{ t('sas.r.name') }}<input :id="'sas-rn-' + i" v-model="r.name" class="inp mono" spellcheck="false"></label>
              <label class="sas-f">{{ t('sas.r.store') }}<select :id="'sas-rs-' + i" v-model="r.store" class="inp"><option value="type">{{ t('sas.store.type') }}</option><option value="git">{{ t('sas.store.git') }}</option><option value="lfs">{{ t('sas.store.lfs') }}</option><option value="local">{{ t('sas.store.local') }}</option><option value="upload">{{ t('sas.store.upload') }}</option><option value="internal">{{ t('sas.store.internal') }}</option></select></label>
              <label class="sas-f">{{ t('sas.r.for') }}<select :id="'sas-rf-' + i" v-model="r.for" class="inp"><option value="team">{{ t('sas.for.team') }}</option><option value="me">{{ t('sas.for.me') }}</option></select></label>
              <label v-if="r.via === 'written' || r.via === 'any'" class="sas-f">{{ t('sas.r.else') }}<select :id="'sas-re-' + i" v-model="r.elsewhere" class="inp"><option value="move">{{ t('sas.else.move') }}</option><option value="tell">{{ t('sas.else.tell') }}</option><option value="nothing">{{ t('sas.else.nothing') }}</option></select></label>
              <small v-if="r.for === 'me'" class="hintline sas-wide">{{ t('sas.me.file', { file: st.me }) }}</small>
              <small class="hintline sas-wide">{{ t('sas.ph') }}</small>
              <div class="row sas-wide"><button type="button" class="link" :disabled="i === 0" @click="move(i, -1)">↑ {{ t('sas.r.up') }}</button><button type="button" class="link" :disabled="i === st.d.rules.length - 1" @click="move(i, 1)">↓ {{ t('sas.r.down') }}</button><span class="kn-fill"></span><button type="button" class="link" @click="removeRule(i)">{{ t('sas.r.remove') }}</button></div>
            </div>
          </template>
          <div class="srow"><b></b><small></small><span class="ep-ctl"><button type="button" class="link" @click="addRule">{{ t('sas.r.add') }}</button></span></div>
        </div>

        <div class="locks">
          <h4>{{ t('sas.show') }}<span>{{ lines(st.d.show).join(', ') }}</span></h4>
          <div class="q-row"><small class="hintline">{{ t('sas.show.hint') }}</small><textarea id="sas-show" v-model="st.d.show" class="inp mono" rows="4" spellcheck="false" :aria-label="t('sas.show')"></textarea></div>
          <p v-if="st.skipped.length" class="err" role="alert">{{ t('sas.show.skipped', { list: st.skipped.join(', ') }) }}</p>
        </div>

        <div class="locks">
          <h4>{{ t('sas.hosts') }}<span>{{ t('sas.hosts.sum', { n: lines(st.d.hosts).length, list: lines(st.d.hosts).slice(0, 3).join(', ') }) }}</span></h4>
          <div class="q-row"><small class="hintline">{{ t('sas.hosts.hint') }}</small><textarea id="sas-hosts" v-model="st.d.hosts" class="inp mono" rows="5" spellcheck="false" :aria-label="t('sas.hosts')"></textarea></div>
        </div>
        <p v-if="st.msg && st.bad" class="err" role="alert">{{ st.msg }}</p>
        <p v-else-if="st.msg" class="note" role="status">{{ st.msg }}</p>
      </div>
      <ChangePanel :input="st.d" :files="files" :dirty="!!dirty" :saving="st.saving" :commit="true" only @save="save(true)" @save-only="save(false)" @cancel="cancel" />
    </div>
  </div>`,
};
