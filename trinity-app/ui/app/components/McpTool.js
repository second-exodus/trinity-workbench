import { reactive, computed, watch } from 'vue';
import { t, back } from '../core/i18n.js';
import { api } from '../core/api.js';
import { toolKind, fields, argsFrom, resultParts } from '../core/mcp.js';
import ConfirmRow from './ConfirmRow.js';

/**
 * One tool of an MCP server on its own page (Einstellungen › MCP-Server › <server> › <tool>):
 * what it does, what it takes, and „Ausprobieren“ — a form made from its JSON schema, the answer
 * as text, JSON or picture. A tool that changes or deletes something asks once more before it runs.
 * Released or not is ticked here too (the list in MCP.md) — a draft until „Speichern“ in the panel of the
 * server page, so a checkbox (design standard C). Head: „‹ Server“ above the tool's name (it replaces the
 * settings title), the release on the right; the question before a changing tool sits in the row (ConfirmRow).
 * Errors in --bad (p.err). Zurück is a plain event (no BackLink, which would ask): going back to the server keeps the unsaved releases (they belong to the server).
 */
export default {
  components: { ConfirmRow },
  props: { server: { type: Object, required: true }, tool: { type: Object, required: true }, allowed: Boolean, backName: { type: String, default: '' } },
  emits: ['allow', 'back'],
  setup(props, { emit }) {
    const st = reactive({ values: {}, running: false, confirm: false, res: null, err: '', raw: false });
    const kind = computed(() => toolKind(props.tool));
    const list = computed(() => fields(props.tool.inputSchema));
    // a new tool: empty form, its defaults filled in
    watch(() => props.tool.name, () => {
      st.values = {}; st.res = null; st.err = ''; st.confirm = false;
      for (const f of list.value) if (f.default !== undefined) st.values[f.name] = typeof f.default === 'object' ? JSON.stringify(f.default) : String(f.default);
    }, { immediate: true });
    const missing = computed(() => list.value.filter(f => f.required && (st.values[f.name] === undefined || st.values[f.name] === '')).map(f => f.name));

    async function run(sure = false) {
      st.err = ''; st.res = null;
      const { args, bad } = argsFrom(list.value, st.values);
      if (bad) { st.err = t('mcp.try.bad', { name: bad }); return; }
      if (kind.value !== 'read' && !sure) { st.confirm = true; return; }
      st.confirm = false; st.running = true;
      try {
        const r = await api.mcpCall(props.server.id, props.tool.name, args);
        if (!r.ok) st.err = t('mcp.try.fail', { why: r.detail || r.error || '' }) + (r.stderr ? '\n' + r.stderr : '');
        else st.res = { ms: r.ms, error: !!(r.result && r.result.isError), parts: resultParts(r.result), json: JSON.stringify(r.result, null, 2) };
      } catch (e) { st.err = e.message; } finally { st.running = false; }
    }
    const aiView = computed(() => JSON.stringify({ name: props.tool.name, description: props.tool.description, inputSchema: props.tool.inputSchema }, null, 2));
    const arrow = () => (back() === '←' ? '‹' : '›');
    return { t, st, kind, list, missing, run, aiView, emit, arrow };
  },
  template: `
  <div class="mcp-tool ep-stack">
    <div class="page-head">
      <button class="link back-link" type="button" @click="emit('back')"><span aria-hidden="true">{{ arrow() }}</span> {{ backName || server.name }}</button>
      <div class="pd-top">
        <div class="ag-head"><h3 class="h"><code>{{ tool.name }}</code><span class="mcp-kind" :class="kind">{{ t('mcp.kind.' + kind) }}</span></h3></div>
        <span class="pd-acts"><span class="ep-hk-cb"><button class="cb" type="button" role="checkbox" :aria-checked="String(allowed)" :aria-label="t('mcp.tool.allow')" @click="emit('allow', !allowed)"></button>{{ allowed ? t('mcp.tool.on') : t('mcp.tool.off') }}</span></span>
      </div>
    </div>
    <p v-if="tool.title" class="p"><b>{{ tool.title }}</b></p>
    <p class="p mcp-desc">{{ tool.description || t('mcp.tool.nodesc') }}</p>

    <div class="locks">
      <h4>{{ t('mcp.tool.inputs') }}<span>{{ list.length ? t('mcp.tool.inputs.n', { n: list.length }) : t('mcp.tool.inputs.none') }}</span></h4>
      <div v-for="f in list" :key="f.name" class="q-row mcp-field">
        <span class="q-l"><code>{{ f.name }}</code><small>{{ f.type }}{{ f.required ? ' · ' + t('mcp.tool.required') : '' }}</small></span>
        <select v-if="f.enum" :id="'mcp-in-' + f.name" v-model="st.values[f.name]" class="inp"><option value="">–</option><option v-for="o in f.enum" :key="String(o)" :value="String(o)">{{ o }}</option></select>
        <select v-else-if="f.type === 'boolean'" :id="'mcp-in-' + f.name" v-model="st.values[f.name]" class="inp"><option value="">–</option><option value="true">true</option><option value="false">false</option></select>
        <textarea v-else-if="f.type === 'array' || f.type === 'object'" :id="'mcp-in-' + f.name" v-model="st.values[f.name]" class="ag-body mono" rows="3" spellcheck="false" :placeholder="f.type === 'array' ? '[ … ]' : '{ … }'"></textarea>
        <input v-else :id="'mcp-in-' + f.name" v-model="st.values[f.name]" class="inp" :class="{ mono: f.type !== 'string' }" :type="f.type === 'number' || f.type === 'integer' ? 'number' : 'text'" autocomplete="off" spellcheck="false">
        <small v-if="f.description" class="hintline">{{ f.description }}</small>
      </div>
      <div class="row mcp-try">
        <button class="btn primary" type="button" :disabled="st.running || missing.length > 0" @click="run(false)">{{ st.running ? t('mcp.try.running') : t('mcp.try') }}</button>
        <small v-if="missing.length" class="hintline">{{ t('mcp.try.missing', { names: missing.join(', ') }) }}</small>
        <small v-else class="hintline">{{ t('mcp.try.hint.' + kind) }}</small>
      </div>
      <ConfirmRow v-if="st.confirm" :question="t('mcp.try.sure.' + kind)" :yes="t('mcp.try.yes')" :danger="kind === 'delete'" @yes="run(true)" @no="st.confirm = false" />
    </div>

    <p v-if="st.err" class="err" role="alert"><b class="ds-br-prewrap">{{ st.err }}</b></p>
    <div v-if="st.res" class="locks">
      <h4>{{ t('mcp.res') }}<span>{{ t('mcp.res.ms', { ms: st.res.ms }) }}{{ st.res.error ? ' · ' + t('mcp.res.error') : '' }}</span></h4>
      <div class="q-row"><span class="seg" role="radiogroup" :aria-label="t('mcp.res')"><button type="button" role="radio" :aria-checked="String(!st.raw)" @click="st.raw = false">{{ t('mcp.res.read') }}</button><button type="button" role="radio" :aria-checked="String(st.raw)" @click="st.raw = true">JSON</button></span></div>
      <template v-if="!st.raw">
        <div v-for="(p, i) in st.res.parts" :key="i" class="q-row">
          <img v-if="p.kind === 'image'" :src="p.src" class="mcp-img" :alt="t('mcp.res.image')">
          <pre v-else class="ag-uses mcp-pre" :class="{ json: p.kind === 'json' }">{{ p.text }}</pre>
        </div>
        <p v-if="!st.res.parts.length" class="hintline hk-pad">{{ t('mcp.res.empty') }}</p>
      </template>
      <div v-else class="q-row"><pre class="ag-uses mcp-pre json">{{ st.res.json }}</pre></div>
    </div>

    <div class="locks mcp-ai">
      <h4>{{ t('mcp.tool.ai') }}</h4>
      <div class="q-row"><pre class="ag-uses mcp-pre json">{{ aiView }}</pre></div>
    </div>
  </div>`,
};
