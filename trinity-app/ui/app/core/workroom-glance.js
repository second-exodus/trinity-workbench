import { reactive } from 'vue';
import { t } from './i18n.js';
import { api } from './api.js';
import { platform, inBrowser } from './platform.js';
import { onPlatformLive } from './platform-live.js';

/**
 * The Werkraum at a glance (design entwicklung/design/werkraum-sichtbar.html, docs/werkraum.md „Sichtbar“): how many
 * agents work in a project's Werkraum and how many Danger-Zones are open — for the header (components/WorkroomChip.js),
 * the project cards and the tab (components/PlatformProjects.js). Fetched once per project, again after 20 s or when the
 * platform says the Werkraum changed. In the preview (no server) the local project shows the example Werkraum
 * (example()), the same one components/PlatformWorkroom.js shows.
 */
const TTL = 20000;
export const glances = reactive({});   // id → { open, agents, zones, at }
const busy = new Set();

const sum = s => (s && s.werkraum ? { open: true, agents: s.agents.length, zones: s.zones.filter(z => z.state === 'open').length } : { open: false, agents: 0, zones: 0 });

export async function glance(id, force = false) {
  const key = id || 'local';
  // in the browser there is no project of one's own (docs/internal-im-browser.md)
  if (key === 'local' && inBrowser()) return null;
  const g = glances[key];
  if (!force && g && Date.now() - g.at < TTL) return g;
  if (busy.has(key)) return g || null;
  busy.add(key);
  try {
    const r = await api.werkraum(key);
    if (r.ok) glances[key] = { ...sum(r), at: Date.now() };
    else if (platform.preview && key === 'local') glances[key] = { ...sum(example()), at: Date.now(), example: true };
    else glances[key] = { open: false, agents: 0, zones: 0, at: Date.now() };
  } catch { glances[key] = { open: false, agents: 0, zones: 0, at: Date.now() }; }
  busy.delete(key);
  return glances[key];
}
// the platform says a Werkraum changed: fetch that one again (and the local one, its id may be the reported one)
onPlatformLive(n => { if (n.live === 'werkraum') { for (const k of Object.keys(glances)) glances[k].at = 0; glance('local', true); } });

/**
 * The example Werkraum of the preview: three invented people, one Danger-Zone, an Absprache. Shaped like the server's
 * WerkraumState (contract A11, 1.45), read-only (mine is empty, nothing can be done in it).
 */
export function example() {
  const day = new Date(); const at = (h, m) => { const d = new Date(day); d.setHours(h, m, 0, 0); return d.toISOString(); };
  const P = { m: { id: 'ex-mara', name: 'Mara' }, j: { id: 'ex-jonas', name: 'Jonas' }, s: { id: 'ex-selin', name: 'Selin' } };
  const A = { m: 'ex-mara_claude', j: 'ex-jonas_copilot', s: 'ex-selin_claude' };
  const agent = (id, person, name, tool, task, areas, status, where, branch) => ({ id, name, tool, task, person, where, areas, changed: [], status, seen: at(9, 50), since: at(9, 10), ...(branch ? { branch } : {}) });
  return {
    ok: true, example: true, project: 'example', me: '', mine: [], local: true, mayStart: false, mayClose: false,
    werkraum: { id: 'ex', project: 'example', name: t('wr.ex.name'), base: 'main', by: P.m, at: at(9, 12), rules: { dangerZone: 'hart', area: 'datei', where: 'beide', ttlMin: 2, humansResolve: true, live: true } },
    agents: [
      agent(A.m, P.m, 'Claude', 'claude', 'T-40', ['src/suche/tickets.js'], 'work', 'lokal', 't-40-tickets'),
      agent(A.j, P.j, 'Copilot', 'copilot', 'T-38', ['src/suche/ranking.js'], 'work', 'lokal', 't-38-ranking'),
      agent(A.s, P.s, 'Claude', 'claude', 'T-44', ['test/suche/**'], 'wait', 'server'),
    ],
    zones: [{ id: 'ex-z', area: 'src/suche/ranking.js', agents: [A.m, A.j], state: 'open', mode: 'hart', at: at(9, 40), resolution: null,
      messages: [
        { id: 'ex-m1', at: at(9, 41), kind: 'text', by: P.m, agent: A.m, text: t('wr.ex.z1') },
        { id: 'ex-m2', at: at(9, 42), kind: 'text', by: P.j, agent: A.j, text: t('wr.ex.z2') },
      ],
      proposal: { parts: [{ agent: A.m, areas: ['src/suche/ranking.js#quelle'] }, { agent: A.j, areas: ['src/suche/ranking.js'] }], votes: [], by: P.j, at: at(9, 42) } }],
    agreements: [], overlaps: [],
    events: [
      { id: 'ex-e3', at: at(9, 40), kind: 'zone', zone: 'ex-z', path: 'src/suche/ranking.js', agents: [A.m, A.j] },
      { id: 'ex-e2', at: at(9, 31), kind: 'join', agent: A.s, person: P.s, areas: [], text: 'Claude · T-44' },
      { id: 'ex-e1', at: at(9, 12), kind: 'start', person: P.m, text: t('wr.ex.name') },
    ],
    talk: [
      { id: 'ex-t2', at: at(9, 20), kind: 'plan', by: P.j, agent: A.j, text: t('wr.ex.plan2') },
      { id: 'ex-t1', at: at(9, 14), kind: 'plan', by: P.m, agent: A.m, text: t('wr.ex.plan1') },
    ],
    workspaces: { on: false, adapter: 'off', limits: { cpus: 2, memoryMb: 4096, hours: 8, perPerson: 2 } },
  };
}
