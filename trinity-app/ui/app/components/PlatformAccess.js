import { reactive, computed, onMounted } from 'vue';
import { t } from '../core/i18n.js';
import { api } from '../core/api.js';
import DialogShell from './DialogShell.js';
import ConfirmRow from './ConfirmRow.js';
import Avatar from './Avatar.js';
import PlatformError from './PlatformError.js';
import PlatformTabs from './PlatformTabs.js';
import StateLine from './StateLine.js';
import TrinityRules from './TrinityRules.js';
import { initials as peopleInitials } from '../core/people.js';

/**
 * Zugang und Freigabe of one project (A7, design entwicklung/design/teilen-v3.html, platform-projects-v2.html):
 *   Wer das Projekt sieht   ganze Firma · bestimmte Gruppen (the Gewerke — top level of the topic tree — and the own
 *                           groups of the setup, each with how many people belong; D) · nur das Team
 *   Wer beitreten darf      jede Person, die es sieht · auf Anfrage · nur mit Einladung
 *   Team                    each person with their role (Operator, Redpill, Bluepill — the setup may rename them),
 *                           requests to accept or decline, someone from the platform to take in, leaving oneself
 *   Wer welche Inhalte bekommt   per shared item: ganze Firma · die Gruppen · nur das Team
 * Who is not an operator (or admin) sees it all and changes nothing. Every change applies at once; taking someone out
 * of the team (and leaving it) asks first in the row (design standard D). The shell is DialogShell (md, Esc, scrim).
 * The engine is engine/lib/platform-access.js.
 */
const ROLES = ['operator', 'redpill', 'bluepill'];
const VIS = ['company', 'groups', 'team'];
const JOIN = ['open', 'request', 'invite'];
const MODES = ['now', 'operator', 'team'];

export default {
  components: { DialogShell, ConfirmRow, Avatar, PlatformError, StateLine, TrinityRules, PlatformTabs },
  props: { id: { type: String, required: true }, name: { type: String, default: '' } },
  emits: ['close', 'changed'],
  setup(props, { emit }) {
    const st = reactive({ loading: true, error: '', a: null, busy: false, failed: '', people: [], me: '', add: '', addRole: 'redpill', ask: '', part: 'access' });
    async function load() {
      try {
        const [r, p] = await Promise.all([api.platformAccess(props.id), api.platformPeople().catch(() => ({}))]);
        if (r.error) st.error = r.error; else { st.a = r; st.error = ''; }
        st.people = p.people || []; st.me = p.me ? p.me.id : '';
      } catch { st.error = 'server'; }
      st.loading = false;
    }
    onMounted(load);
    // ✕ in a row: the question first, „Entfernen“ then takes the person out (design standard D)
    async function out(person) { st.ask = ''; await act({ action: 'remove', person }); }

    async function act(body) {
      st.busy = true; st.failed = '';
      try {
        const r = await api.platformAccessChange({ id: props.id, ...body });
        if (!r.ok) st.failed = r.error || 'server';
        else { await load(); emit('changed'); }
      } catch { st.failed = 'server'; }
      st.busy = false;
    }
    const can = computed(() => !!(st.a && st.a.mayChange));
    const roleName = r => (st.a && st.a.roleNames && st.a.roleNames[r]) || t('pac.role.' + r);
    const setVis = v => act({ action: 'access', access: { ...st.a.access, visibility: v } });
    const setJoin = j => act({ action: 'access', access: { ...st.a.access, join: j } });
    const toggleGroup = g => {
      const groups = st.a.access.groups.includes(g) ? st.a.access.groups.filter(x => x !== g) : [...st.a.access.groups, g];
      return act({ action: 'access', access: { ...st.a.access, groups } });
    };
    const members = computed(() => (st.a ? st.a.members.filter(m => m.state === 'member') : []));
    const requests = computed(() => (st.a ? st.a.members.filter(m => m.state === 'requested') : []));
    const others = computed(() => st.people.filter(p => !(st.a && st.a.members.some(m => m.person === p.id))));
    // leaving: not as the only operator (the project needs one)
    const canLeave = computed(() => !!(st.a && st.a.myRole && st.a.myRole !== 'requested' && !(st.a.myRole === 'operator' && members.value.filter(m => m.role === 'operator').length < 2)));
    const itemName = id => String(id).split('/')[1];
    const kindOf = id => String(id).split('/')[0];
    const initials = peopleInitials;
    // 1.57: the project's rule — one part changes, the rest stays; who publishes under it; four eyes needs a second one
    const setRelease = part => act({ action: 'release', release: { ...st.a.release, ...part } });
    const frees = r => !!(st.a && st.a.release && (st.a.release.mode === 'operator' ? r === 'operator' : st.a.release.mode === 'team' && ['operator', 'redpill'].includes(r)));
    const opNames = computed(() => members.value.filter(m => m.role === 'operator').map(m => m.name).join(', ') || '–');
    const secondOne = computed(() => members.value.filter(m => frees(m.role)).length > 1);
    return { t, props, st, out, can, canLeave, roleName, setVis, setJoin, toggleGroup, act, members, requests, others, itemName, kindOf, initials, ROLES, VIS, JOIN, MODES, emit, setRelease, frees, opNames, secondOne };
  },
  template: `
  <DialogShell :title="t('trr.ptitle', { name })" :size="st.part === 'trinity' ? 'lg' : 'md'" @close="emit('close')">
    <PlatformTabs>
      <button type="button" role="tab" :aria-selected="String(st.part === 'access')" @click="st.part = 'access'">{{ t('pac.h') }}</button>
      <button type="button" role="tab" :aria-selected="String(st.part === 'trinity')" @click="st.part = 'trinity'">{{ t('trr.nav') }}</button>
    </PlatformTabs>
    <TrinityRules v-if="st.part === 'trinity'" :project="st.a ? st.a.id : id" :name="name" :can="!!(st.a && st.a.mayChange)" />
    <div v-else class="pac pac-in">
      <p v-if="st.a && !can" class="p">{{ t('pac.readonly') }}</p>
      <StateLine v-if="st.loading" loading />
      <PlatformError v-else-if="st.error" :what="t('dsp.load.access')" :text="t('pac.err.' + st.error)" />
      <template v-else>
        <PlatformError v-if="st.failed" :what="t('dsp.fail.access')" :text="t('pac.err.' + st.failed)" />

        <section class="pac-sec">
          <h4>{{ t('pac.vis') }}</h4>
          <label v-for="v in VIS" :key="v" class="pac-opt" :class="{ on: st.a.access.visibility === v }">
            <input type="radio" name="pac-vis" :checked="st.a.access.visibility === v" :disabled="!can || st.busy" @change="setVis(v)">
            <span><b>{{ t('pac.vis.' + v) }}</b><small>{{ t('pac.vis.' + v + '.d') }}</small>
              <span v-if="v === 'groups' && st.a.access.visibility === 'groups'" class="pac-glist" role="group" :aria-label="t('pac.vis.groups')">
                <button v-for="g in st.a.groups" :key="g.id" type="button" class="pac-grow" :aria-pressed="String(st.a.access.groups.includes(g.id))" :disabled="!can || st.busy" @click.prevent="toggleGroup(g.id)">
                  <i class="pac-gbox" aria-hidden="true"></i><b>{{ g.name }}</b>
                  <small v-if="g.people !== undefined">{{ t(g.people === 1 ? 'plat.gewerk.people.one' : 'plat.gewerk.people', { n: g.people }) }}</small>
                  <em>{{ t(g.kind === 'trade' ? 'plat.gewerk.kind.trade' : 'plat.gewerk.kind.group') }}</em></button>
                <small v-if="!st.a.groups.length">{{ t('pac.groups.none') }}</small>
              </span></span>
          </label>
        </section>

        <section class="pac-sec">
          <h4>{{ t('pac.join') }}</h4>
          <label v-for="j in JOIN" :key="j" class="pac-opt" :class="{ on: st.a.access.join === j }">
            <input type="radio" name="pac-join" :checked="st.a.access.join === j" :disabled="!can || st.busy" @change="setJoin(j)">
            <span><b>{{ t('pac.join.' + j) }}</b><small v-if="j === 'request' && requests.length">{{ t(requests.length === 1 ? 'pac.waits.one' : 'pac.waits', { n: requests.length }) }}</small></span>
          </label>
        </section>

        <!-- 1.57 Freigabe im Team (design freigabe.html): who publishes what the project shares; four eyes -->
        <section v-if="st.a.release" class="pac-sec">
          <h4>{{ t('pac.rel') }}</h4>
          <label v-for="r in MODES" :key="r" class="pac-opt" :class="{ on: st.a.release.mode === r }">
            <input type="radio" name="pac-rel" :checked="st.a.release.mode === r" :disabled="!can || st.busy" @change="setRelease({ mode: r })">
            <span><b>{{ t('pac.rel.' + r) }}</b><small>{{ t('pac.rel.' + r + '.d', { ops: opNames }) }}</small></span>
          </label>
          <label class="pac-opt" :class="{ on: st.a.release.fourEyes }">
            <input type="checkbox" :checked="st.a.release.fourEyes" :disabled="!can || st.busy" @change="setRelease({ fourEyes: $event.target.checked })">
            <span><b>{{ t('pac.rel.four') }}</b><small>{{ t(st.a.release.fourEyes && !secondOne ? 'pac.rel.four.alone' : 'pac.rel.four.d') }}</small></span>
          </label>
          <p class="pac-note">{{ t('pac.rel.also') }}</p>
        </section>

        <section class="pac-sec">
          <h4>{{ t('pac.team') }} <small>{{ members.length }}</small></h4>
          <div class="pac-mem" v-for="m in requests" :key="'r' + m.person">
            <Avatar :name="m.name" :id="m.person" />
            <span><b>{{ m.name }}</b><small>{{ t('pac.wants') }}</small></span>
            <span v-if="can" class="pac-acts"><button type="button" class="btn sm" :disabled="st.busy" @click="act({ action: 'remove', person: m.person })">{{ t('pst.decline') }}</button><button type="button" class="btn sm primary" :disabled="st.busy" @click="act({ action: 'member', person: m.person, role: 'redpill' })">{{ t('pst.accept') }}</button></span>
          </div>
          <template v-for="m in members" :key="m.person"><div class="pac-mem">
            <Avatar :name="m.name" :id="m.person" />
            <span><b>{{ m.name }}<small v-if="m.person === st.me" class="pac-you">{{ t('pp.you') }}</small></b><small>{{ t('pac.role.' + m.role + '.d') }}<template v-if="frees(m.role)">{{ t('pac.rel.frees') }}</template></small></span>
            <span class="pac-acts">
              <select v-if="can" class="inp pac-role" :value="m.role" :disabled="st.busy" :aria-label="t('pac.roleof', { name: m.name })" @change="act({ action: 'member', person: m.person, role: $event.target.value })">
                <option v-for="r in ROLES" :key="r" :value="r">{{ roleName(r) }}</option>
              </select>
              <span v-else class="pac-rolechip">{{ roleName(m.role) }}</span>
              <button v-if="can && m.person !== st.me" type="button" class="pac-x" :disabled="st.busy" :aria-label="t('pac.out', { name: m.name })" :title="t('pac.out', { name: m.name })" @click="st.ask = m.person">✕</button>
            </span>
          </div>
          <ConfirmRow v-if="st.ask === m.person" :question="t('dsp.out.ask', { name: m.name })" :busy="st.busy" @yes="out(m.person)" @no="st.ask = ''" /></template>
          <div v-if="can && others.length" class="pac-add">
            <select v-model="st.add" class="inp" :aria-label="t('pac.add')"><option value="">{{ t('pac.add') }}</option><option v-for="p in others" :key="p.id" :value="p.id">{{ p.name }}</option></select>
            <select v-model="st.addRole" class="inp" :aria-label="t('pac.role')"><option v-for="r in ROLES" :key="r" :value="r">{{ roleName(r) }}</option></select>
            <button type="button" class="btn" :disabled="!st.add || st.busy" @click="act({ action: 'member', person: st.add, role: st.addRole }); st.add = ''">{{ t('pac.addbtn') }}</button>
          </div>
          <dl class="pac-roles">
            <template v-for="r in ROLES" :key="r"><dt>{{ roleName(r) }}</dt><dd>{{ t('pac.role.' + r + '.d') }}<template v-if="frees(r)">{{ t('pac.rel.frees') }}</template></dd></template>
            <dt>{{ roleName('architect') }}</dt><dd>{{ t('pac.role.architect.d') }}</dd>
          </dl>
          <ConfirmRow v-if="canLeave && st.ask === ':me'" :question="t('dsp.leave.ask')" :yes="t('pac.leave')" :busy="st.busy" @yes="out(st.me)" @no="st.ask = ''" />
          <button v-else-if="canLeave" type="button" class="link pac-leave" :disabled="st.busy" @click="st.ask = ':me'">{{ t('pac.leave') }}</button>
        </section>

        <section v-if="st.a.grants && st.a.grants.length" class="pac-sec">
          <h4>{{ t('pac.grants') }}</h4>
          <div v-for="g in st.a.grants" :key="g.item" class="pac-grant">
            <span><em>{{ t('pfx.one.' + kindOf(g.item)) }}</em>{{ itemName(g.item) }}</span>
            <select v-if="can" class="inp" :value="g.grant" :disabled="st.busy" :aria-label="t('pac.grantof', { name: itemName(g.item) })" @change="act({ action: 'grant', item: g.item, grant: $event.target.value })">
              <option v-for="v in VIS" :key="v" :value="v">{{ t('pac.grant.' + v) }}</option>
            </select>
            <span v-else class="pac-rolechip">{{ t('pac.grant.' + g.grant) }}</span>
          </div>
          <p class="pac-note">{{ t('pac.grants.d') }}</p>
        </section>
      </template>
    </div>
  </DialogShell>`,
};
