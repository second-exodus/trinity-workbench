import { reactive, computed, watch, onBeforeUnmount } from 'vue';
import { t, I18n } from '../core/i18n.js';
import { api } from '../core/api.js';
import { platform, RUNNER_DOWNLOADS, runnerDownload, packageCommand } from '../core/platform.js';
import DialogShell from './DialogShell.js';
import RunnerCard from './RunnerCard.js';

/**
 * „Runner anmelden“ as a guided dialog in four steps (design trinity-design/runner-seite, version 4; the Runner-Paket,
 * docs/agent-laeufe.md › Runner), like „Get the agent“ in Azure DevOps:
 *   1 Wohin?          a group (one there is, or a new one), the machine's name (optional) and its owner → Code erzeugen
 *   2 Auf dem Rechner per system and chip: download the Runner-Paket, unpack it, config with address, code, name and
 *                     owner in one line (it then asks for the keys and „als Dienst?“), or run in a window
 *   3 Warten          ticks itself while the machine runs the command: code redeemed (a runner of the group, created
 *                     after the code, with the given name) → it says what it can → ready (its first heartbeat)
 *   4 Fertig          the new card, „Zum Runner“ opens its detail
 * Only admins make codes (the page shows the button only to them). Asks the server every 3 s while waiting.
 */
const CODE_DAYS = 7;   // the server's LIMITS.codeDays (trinity-internal lib/runners.js): a code's start = expires − 7 days
const nameOf = s => String(s || '').trim().toLowerCase().replace(/[^a-z0-9-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 63);
const SYSTEMS = [
  { id: 'win', label: 'Windows', chips: [['win-x64', 'x64'], ['win-arm64', 'ARM']] },
  { id: 'mac', label: 'macOS', chips: [['darwin-arm64', 'Apple Silicon'], ['darwin-x64', 'Intel']] },
  { id: 'linux', label: 'Linux', chips: [['linux-x64', 'x64'], ['linux-arm64', 'ARM']] },
];
const guess = () => { const p = String((navigator.userAgentData && navigator.userAgentData.platform) || navigator.platform || '').toLowerCase(); return p.includes('mac') ? 'mac' : p.includes('linux') ? 'linux' : 'win'; };

export default {
  components: { DialogShell, RunnerCard },
  props: { groups: { type: Array, default: () => [] } },
  emits: ['close', 'joined', 'open'],
  setup(props, { emit }) {
    const st = reactive({ step: 1, group: props.groups[0] || '', newGroup: !props.groups.length, groupText: '', name: '', owner: (platform.me && platform.me.name) || '',
      busy: false, err: '', code: null, sys: guess(), chip: '', copied: false, runner: null, timer: 0 });
    const group = computed(() => (st.newGroup ? st.groupText.trim().toLowerCase() : st.group));
    const sys = computed(() => SYSTEMS.find(s => s.id === st.sys));
    const target = computed(() => st.chip && sys.value.chips.some(c => c[0] === st.chip) ? st.chip : sys.value.chips[0][0]);
    const pkg = computed(() => RUNNER_DOWNLOADS.find(d => d.id === target.value));
    const win = computed(() => st.sys === 'win');
    const quote = s => (/[\s"']/.test(s) ? '"' + String(s).replace(/"/g, '') + '"' : s);
    const configLine = computed(() => {
      const base = packageCommand(st.code && st.code.command, win.value);
      if (!base) return '';
      const name = nameOf(st.name), owner = st.owner.trim();
      return (win.value ? 'PS C:\\runner> .\\' : '$ ') + base.replace(/^\.\//, './') + (name ? ' --name ' + name : '') + (owner ? ' --owner ' + quote(owner) : '');
    });
    const plainConfig = computed(() => configLine.value.replace(/^PS C:\\runner> /, '').replace(/^\$ /, ''));
    const unpack = computed(() => (win.value
      ? ['PS C:\\> mkdir runner ; cd runner', `PS C:\\runner> Expand-Archive $HOME\\Downloads\\${pkg.value.file} .`]
      : ['$ mkdir runner && cd runner', `$ tar xzf ~/Downloads/${pkg.value.file}`]));
    const runLine = computed(() => (win.value ? 'PS C:\\runner> .\\run.cmd' : '$ ./run.sh'));
    const until = computed(() => (st.code ? new Date(st.code.expires).toLocaleString(I18n.state.lang || undefined, { dateStyle: 'short', timeStyle: 'short' }) : ''));

    async function makeCode() {
      if (!group.value || st.busy) return;
      st.busy = true; st.err = '';
      const r = await api.platformRunnerCode(group.value).catch(() => ({ ok: false, error: 'unreachable' }));
      st.busy = false;
      if (!r.ok) { st.err = t('rn.err.' + (['not-admin', 'group', 'unreachable'].includes(r.error) ? r.error : 'x')); return; }
      st.code = r; st.step = 2;
    }
    async function copy() { try { await navigator.clipboard.writeText(plainConfig.value); st.copied = true; } catch { st.err = t('rn.err.copy'); } }

    // 3 · waiting: a runner of the group that joined after the code (and has the given name); ready at its first beat
    const since = () => (st.code ? Date.parse(st.code.expires) - CODE_DAYS * 86400000 - 60000 : 0);
    async function look() {
      const r = await api.platformRunners().catch(() => null);
      if (r && r.ok && !r.example) {
        const name = nameOf(st.name);
        const found = (r.runners || []).filter(x => x.group === st.code.group && Date.parse(x.created || 0) >= since() && (!name || x.name === name))
          .sort((a, b) => Date.parse(b.created) - Date.parse(a.created))[0];
        if (found) { const first = !st.runner; st.runner = found; if (first) emit('joined', found); }
      }
      if (st.step === 3) st.timer = setTimeout(look, 3000);
    }
    const ready = computed(() => !!(st.runner && st.runner.state !== 'off' && Date.parse(st.runner.seen || 0) > Date.parse(st.runner.created || 0) + 1000));
    watch(() => st.step, s => { clearTimeout(st.timer); if (s === 3) look(); if (s === 4 && st.runner) emit('joined', st.runner); });
    onBeforeUnmount(() => clearTimeout(st.timer));
    const canList = x => [...(x.can.programs || []).map(p => (p === 'codex' ? 'Codex' : 'Claude Code')), ...(x.can.keys || [])].join(', ');

    return { t, st, group, SYSTEMS, sys, target, pkg, win, configLine, unpack, runLine, until, makeCode, copy, ready, canList, runnerDownload };
  },
  template: `
  <DialogShell :title="t('rn.join')" size="md" @close="$emit('close')">
    <template #head><div class="rj-head"><small class="hintline">{{ t('rn.dlg.step', { n: st.step, title: t('rn.dlg.t' + st.step) }) }}</small><b>{{ t('rn.join') }}</b></div></template>

    <template v-if="st.step === 1">
      <p class="p">{{ t('rn.dlg.what') }}</p>
      <div class="field">
        <label>{{ t('rn.dlg.group') }}</label>
        <span v-if="groups.length" class="seg" role="radiogroup" :aria-label="t('rn.dlg.group')">
          <button v-for="g in groups" :key="g" type="button" role="radio" :aria-checked="String(!st.newGroup && st.group === g)" @click="st.group = g; st.newGroup = false">{{ g }}</button>
          <button type="button" role="radio" :aria-checked="String(st.newGroup)" @click="st.newGroup = true">+ {{ t('rn.dlg.newGroup') }}</button>
        </span>
        <input v-if="st.newGroup" v-model.trim="st.groupText" class="inp" pattern="[a-z0-9]+(?:-[a-z0-9]+)*" maxlength="64" :placeholder="t('rn.join.group')" :aria-label="t('rn.join.group')">
        <small>{{ t('rn.dlg.groupHint') }}</small>
      </div>
      <div class="field"><label>{{ t('rn.dlg.name') }} <small>{{ t('rn.dlg.optional') }}</small></label><input v-model="st.name" class="inp" maxlength="63" :placeholder="t('rn.dlg.namePh')"></div>
      <div class="field"><label>{{ t('rn.dlg.owner') }}</label><input v-model="st.owner" class="inp" maxlength="120"><small>{{ t('rn.dlg.ownerHint') }}</small></div>
      <p v-if="st.err" class="err" role="alert">{{ st.err }}</p>
    </template>

    <template v-else-if="st.step === 2">
      <div class="ptabs" role="tablist">
        <button v-for="s in SYSTEMS" :key="s.id" type="button" role="tab" :aria-selected="String(st.sys === s.id)" @click="st.sys = s.id; st.copied = false">{{ s.label }}</button>
      </div>
      <span class="seg" role="radiogroup" :aria-label="sys.label"><button v-for="c in sys.chips" :key="c[0]" type="button" role="radio" :aria-checked="String(target === c[0])" @click="st.chip = c[0]">{{ c[1] }}</button></span>
      <div class="rj-step"><b>{{ t('rn.dlg.dl') }}</b><span class="rj-dl"><a class="btn primary sm" :href="runnerDownload(pkg.file)" rel="noopener">{{ t('rn.dlg.dlBtn') }}</a><span class="hintline">{{ t('rn.dlg.dlHint', { file: pkg.file }) }}</span></span></div>
      <div class="rj-step"><b>{{ t('rn.dlg.unpack') }}</b><div class="rj-cmd"><span v-for="l in unpack" :key="l">{{ l }}</span></div></div>
      <div class="rj-step"><b>{{ t('rn.dlg.setup') }}</b>
        <div class="rj-cmd"><span>{{ configLine }}</span><button class="btn sm" type="button" @click="copy">{{ st.copied ? t('rn.copied') : t('rn.copy') }}</button></div>
        <span class="hintline">{{ t('rn.dlg.asks') }} {{ t('rn.dlg.codeHint', { code: st.code.code, group: st.code.group, date: until }) }}</span>
      </div>
      <div class="rj-step"><b>{{ t('rn.dlg.run') }}</b><div class="rj-cmd"><span>{{ runLine }}</span></div></div>
      <div class="rj-box"><b>{{ t('rn.dlg.need') }}</b><span>{{ t('rn.dlg.needText') }}</span></div>
      <p v-if="st.err" class="err" role="alert">{{ st.err }}</p>
    </template>

    <template v-else-if="st.step === 3">
      <p class="p">{{ t('rn.dlg.waitText') }}</p>
      <ol class="rj-checks">
        <li :class="st.runner ? 'ok' : 'wait'"><span class="ck">{{ st.runner ? '✓' : '' }}</span><span>{{ t('rn.dlg.c1') }}<small>{{ st.runner ? t('rn.dlg.c1ok', { name: st.runner.name, group: st.runner.group }) : t('rn.dlg.c1wait') }}</small></span></li>
        <li :class="st.runner ? 'ok' : ''"><span class="ck">{{ st.runner ? '✓' : '' }}</span><span>{{ t('rn.dlg.c2') }}<small v-if="st.runner">{{ canList(st.runner) || '—' }}</small></span></li>
        <li :class="ready ? 'ok' : st.runner ? 'wait' : ''"><span class="ck">{{ ready ? '✓' : '' }}</span><span>{{ t('rn.dlg.c3') }}<small v-if="st.runner">{{ ready ? t('rn.dlg.c3ok') : t('rn.dlg.c3wait') }}</small></span></li>
      </ol>
      <div class="rj-why"><b>{{ t('rn.dlg.why') }}</b><ul><li>{{ t('rn.dlg.why1') }}</li><li>{{ t('rn.dlg.why2') }}</li><li>{{ t('rn.dlg.why3') }}</li></ul></div>
    </template>

    <template v-else>
      <p class="p">{{ t('rn.dlg.done', { name: st.runner.name, group: st.runner.group }) }}</p>
      <div class="rj-done"><RunnerCard :runner="st.runner" :runs="[]" static /></div>
    </template>

    <template #foot>
      <button v-if="st.step === 1" class="btn" type="button" @click="$emit('close')">{{ t('rn.cancel') }}</button>
      <button v-if="st.step === 1" class="btn primary" type="button" :disabled="!group || st.busy" @click="makeCode">{{ t('rn.join.make') }}</button>
      <button v-if="st.step === 2 || st.step === 3" class="btn rj-left" type="button" @click="st.step--">{{ t('rn.dlg.back') }}</button>
      <button v-if="st.step === 2" class="btn primary" type="button" @click="st.step = 3">{{ t('rn.dlg.next') }}</button>
      <button v-if="st.step === 3" class="btn primary" type="button" :disabled="!ready" @click="st.step = 4">{{ t('rn.dlg.next') }}</button>
      <button v-if="st.step === 4" class="btn" type="button" @click="$emit('close')">{{ t('rn.dlg.close') }}</button>
      <button v-if="st.step === 4" class="btn primary" type="button" @click="$emit('open', st.runner.id)">{{ t('rn.dlg.toRunner') }}</button>
    </template>
  </DialogShell>`,
};
