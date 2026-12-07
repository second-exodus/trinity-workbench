import { reactive, computed, onMounted } from 'vue';
import { t } from '../core/i18n.js';
import { api } from '../core/api.js';
import StateLine from './StateLine.js';

/**
 * What Trinity (the AI) may do in trinity-internal (contract 1.36, design entwicklung/design/internal-trinity-chat.html
 * parts 3 and 4). One table, two places:
 *   project ''    Einstellungen › Admin › Trinity: the company's rule per role (admin, member) and the Team-Topf the
 *                 browser's Trinity uses
 *   project id    Projekteinstellungen › Trinity: per project role (operator, redpill, bluepill), only narrower than
 *                 the company's; greyed where the company's rule for members already says "no"
 * Levels: Ja · Mit Rückfrage · Nein. "Ja" only for reading and for chats (F3); the server enforces all of it
 * (its lib/trinity-rules.js) and answers with the rule as it then applies. Each change is saved at once.
 */
const ABILITIES = ['read', 'say', 'meeting', 'board', 'share', 'admin'];
const MAY_YES = ['read', 'say'];
const TOOL = { read: 'trinity_internal', say: 'trinity_team · say, react, status', meeting: 'trinity_team · meeting, respond, call', board: 'trinity_team · op', share: 'trinity_share', admin: 'trinity_share · settings, people, pool' };
const COMPANY_ROLES = ['admin', 'member'];
const PROJECT_ROLES = ['operator', 'redpill', 'bluepill'];

export default {
  components: { StateLine },
  props: { project: { type: String, default: '' }, name: { type: String, default: '' }, can: { type: Boolean, default: true } },
  setup(props) {
    const st = reactive({ loading: true, error: '', r: null, company: null, pools: [], saved: false, failed: '', busy: false });
    const isProject = computed(() => !!props.project);
    const roles = computed(() => (isProject.value ? PROJECT_ROLES : COMPANY_ROLES));
    // a project shows only what fits there: no admin tasks inside a project
    const abilities = computed(() => (isProject.value ? ABILITIES.filter(a => a !== 'admin') : ABILITIES));
    async function load() {
      try {
        const [r, company, pools] = await Promise.all([
          isProject.value ? api.projectTrinity(props.project) : api.trinityRules(),
          isProject.value ? api.trinityRules().catch(() => null) : null,
          (isProject.value ? api.pools().then(p => (p && p.ok ? p.pools : [])) : api.poolSettings().then(p => (p && p.ok ? p.settings.pools : []))).catch(() => []),
        ]);
        if (!r || !r.ok) st.error = (r && r.error) || 'server'; else { st.r = r; st.error = ''; }
        st.company = company && company.ok ? company : null;
        st.pools = (pools || []).map(p => ({ id: p.id, name: p.name || p.id }));
      } catch { st.error = 'unreachable'; }
      st.loading = false;
    }
    onMounted(load);
    async function save(body) {
      st.busy = true; st.saved = false; st.failed = '';
      try {
        const r = isProject.value ? await api.projectTrinitySave(props.project, body) : await api.trinityRulesSave(body);
        if (r && r.ok) { st.r = r; st.saved = true; } else st.failed = (r && r.error) || 'server';
      } catch { st.failed = 'unreachable'; }
      st.busy = false;
    }
    const levels = a => (MAY_YES.includes(a) ? ['yes', 'ask', 'no'] : ['ask', 'no']);
    const set = (role, a, e) => save({ roles: { [role]: { [a]: e.target.value } } });
    const setPool = e => save({ pool: e.target.value });
    // the company's word for members: where it says "no", a project cannot open it
    const firmNo = a => !!(isProject.value && st.company && st.company.roles.member[a] === 'no');
    const poolName = id => (st.pools.find(p => p.id === id) || { name: id }).name;
    const companyPool = computed(() => (st.company && st.company.pool ? poolName(st.company.pool) : t('trr.pool.none')));
    const err = e => t('pfa.err.' + e) === 'pfa.err.' + e ? t('pfa.err.server') : t('pfa.err.' + e);
    const roleName = r => (isProject.value ? t('pac.role.' + r) : t(r === 'admin' ? 'cn.role.admin' : 'trr.role.member'));
    return { t, st, isProject, roles, abilities, levels, set, setPool, firmNo, poolName, companyPool, err, roleName, TOOL };
  },
  template: `
  <div class="ep-stack trr">
    <StateLine v-if="st.loading" loading />
    <div v-else-if="st.error" class="cn-in"><p class="err" role="alert">{{ err(st.error) }}</p></div>
    <template v-else>
      <div class="locks cn-box">
        <h4>{{ isProject ? t('trr.h.project', { name }) : t('trr.h.company') }}<span>{{ isProject ? t('trr.who.project') : t('trr.who.company') }}</span></h4>
        <div class="cn-in"><small class="hintline">{{ isProject ? t('trr.d.project') : t('trr.d.company') }}</small></div>
        <div class="srow">
          <b>{{ isProject ? t('trr.pool.project') : t('trr.pool.company') }}</b><small>{{ isProject ? t('trr.pool.project.d') : t('trr.pool.company.d') }}</small>
          <span class="ep-ctl"><select class="inp" :value="st.r.pool" :disabled="!can || st.busy" :aria-label="isProject ? t('trr.pool.project') : t('trr.pool.company')" @change="setPool">
            <option value="">{{ isProject ? t('trr.pool.like', { pool: companyPool }) : t('trr.pool.off') }}</option>
            <option v-for="p in st.pools" :key="p.id" :value="p.id">{{ p.name }}</option>
            <option v-if="st.r.pool && !st.pools.some(p => p.id === st.r.pool)" :value="st.r.pool">{{ st.r.pool }}</option>
          </select></span>
        </div>
        <div v-if="!isProject" class="srow"><b>{{ t('trr.wb') }}</b><small>{{ t('trr.wb.d') }}</small></div>
      </div>

      <div class="locks cn-box">
        <h4>{{ isProject ? t('trr.may.project') : t('trr.may.company') }}<span>{{ t('trr.levels') }}</span></h4>
        <div class="trr-wrap"><table class="tl trr-tl">
          <thead><tr><th>{{ t('trr.ability') }}</th><th v-for="r in roles" :key="r">{{ roleName(r) }}</th></tr></thead>
          <tbody>
            <tr v-for="a in abilities" :key="a">
              <td>{{ t('trr.a.' + a) }}<small class="trr-tool mono">{{ TOOL[a] }}</small></td>
              <td v-for="r in roles" :key="r">
                <span v-if="firmNo(a)" class="trr-firm">{{ t('trr.firm', { level: t('trr.l.no') }) }}</span>
                <select v-else class="inp" :value="st.r.roles[r][a]" :disabled="!can || st.busy" :aria-label="t('trr.a.' + a) + ' · ' + roleName(r)" @change="set(r, a, $event)">
                  <option v-for="l in levels(a)" :key="l" :value="l">{{ t('trr.l.' + l) }}</option>
                </select>
              </td>
            </tr>
          </tbody>
        </table></div>
        <div class="cn-in"><small class="hintline">{{ t('trr.f3') }} {{ t('trr.human') }}</small></div>
      </div>
      <p v-if="!can" class="p">{{ t('trr.readonly') }}</p>
      <p v-if="st.saved" class="note" role="status">{{ t('cn.setup.saved') }}</p>
      <p v-if="st.failed" class="err" role="alert">{{ err(st.failed) }}</p>
    </template>
  </div>`,
};
