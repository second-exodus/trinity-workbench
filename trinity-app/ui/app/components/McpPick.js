import { reactive, computed } from 'vue';
import { t } from '../core/i18n.js';

/**
 * Picking MCP servers (at an agent or a skill), like HookPick: the chosen servers as rows, each with
 * "alle freigegebenen Werkzeuge" or only the tools ticked below it; a search to add more. The value is
 * a list of picks: "playwright" (the whole server) or "playwright/browser_snapshot" (one tool).
 * `options` come from engine/lib/mcp.js options(): only released tools are offered — a pick can only
 * narrow what Einstellungen › MCP-Server releases, never widen it.
 */
export default {
  props: { modelValue: { type: Array, default: () => [] }, options: { type: Array, default: () => [] }, hint: { type: String, default: '' } },
  emits: ['update:modelValue'],
  setup(props, { emit }) {
    const st = reactive({ q: '', open: {} });
    const serverOf = p => String(p).split('/')[0];
    const toolOf = p => String(p).split('/').slice(1).join('/');
    const byId = id => props.options.find(o => o.id === id);
    const chosen = computed(() => [...new Set(props.modelValue.map(serverOf))]);
    const toolsOf = id => props.modelValue.filter(p => serverOf(p) === id && toolOf(p)).map(toolOf);
    const whole = id => props.modelValue.includes(id) || !toolsOf(id).length;
    const shown = computed(() => {
      const q = st.q.trim().toLowerCase();
      const rest = props.options.filter(o => !chosen.value.includes(o.id));
      return q ? rest.filter(o => [o.name, o.description].join(' ').toLowerCase().includes(q)) : rest;
    });
    const put = list => emit('update:modelValue', list);
    const add = id => put([...props.modelValue, id]);
    const drop = id => put(props.modelValue.filter(p => serverOf(p) !== id));
    function setWhole(id, all) {
      const others = props.modelValue.filter(p => serverOf(p) !== id);
      if (all) return put([...others, id]);
      const o = byId(id);
      const first = o && o.tools && o.tools[0] ? [id + '/' + o.tools[0].name] : [id];
      st.open[id] = true;
      put([...others, ...first]);
    }
    function toggleTool(id, tool) {
      const cur = toolsOf(id);
      const next = cur.includes(tool) ? cur.filter(x => x !== tool) : [...cur, tool];
      const others = props.modelValue.filter(p => serverOf(p) !== id);
      put([...others, ...(next.length ? next.map(x => id + '/' + x) : [id])]);
    }
    const facts = o => [o.tools ? t('mcp.pick.free', { n: o.tools.length }) : t('mcp.line.untested'), o.on ? '' : t('hk.off'), o.missing.length ? t('mcp.keyMissing') : ''].filter(Boolean).join(' · ');
    return { t, st, byId, chosen, toolsOf, whole, shown, add, drop, setWhole, toggleTool, facts };
  },
  template: `
    <div class="mpick mcp-pick">
      <div v-for="id in chosen" :key="id" class="mcp-pk">
        <div class="mcp-pk-h">
          <b>{{ byId(id) ? byId(id).name : id }}</b>
          <small :class="{ 'mcp-miss': !byId(id) || byId(id).missing.length || !byId(id).on }">{{ byId(id) ? facts(byId(id)) : t('ag.cap.missing') }}</small>
          <button type="button" class="link" :aria-label="t('rl.drop')" @click="drop(id)">✕</button>
        </div>
        <div v-if="byId(id)" class="mcp-pk-b">
          <span class="seg"><button type="button" :aria-pressed="String(whole(id))" @click="setWhole(id, true)">{{ t('mcp.pick.all') }}</button><button type="button" :aria-pressed="String(!whole(id))" :disabled="!byId(id).tools || !byId(id).tools.length" @click="setWhole(id, false)">{{ t('mcp.pick.some') }}</button></span>
          <small v-if="!whole(id)" class="hintline">{{ toolsOf(id).join(', ') }}</small>
          <div v-if="!whole(id) && byId(id).tools" class="ag-checks scroll">
            <label v-for="x in byId(id).tools" :key="x.name" class="ag-check"><button class="cb" type="button" role="checkbox" :aria-checked="String(toolsOf(id).includes(x.name))" @click="toggleTool(id, x.name)"></button><span><b><code>{{ x.name }}</code> <span class="mcp-kind" :class="x.kind">{{ t('mcp.kind.' + x.kind) }}</span></b><small>{{ x.description }}</small></span></label>
          </div>
        </div>
      </div>
      <input v-model="st.q" class="inp" type="search" :placeholder="t('mcp.search')" :aria-label="t('mcp.search')" autocomplete="off">
      <div class="ag-checks scroll">
        <button v-for="o in shown" :key="o.id" type="button" class="ag-check mcp-add" @click="add(o.id)">
          <span><b>+ {{ o.name }}</b><small>{{ [o.description, facts(o)].filter(Boolean).join(' · ') }}</small></span>
        </button>
        <p v-if="!shown.length" class="hintline">{{ options.length ? t('cv.pick.none') : t('mcp.pick.empty') }}</p>
      </div>
      <small class="hintline">{{ hint }}</small>
    </div>`,
};
