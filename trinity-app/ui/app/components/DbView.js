import { Icon } from './Icon.js';
import { reactive, computed, watch, onMounted, nextTick } from 'vue';
import { t } from '../core/i18n.js';
import { api } from '../core/api.js';
import { mdToHtml } from '../core/markdown.js';
import { onLive } from '../core/live.js';
import TaskField from './TaskField.js';
import ConfirmRow from './ConfirmRow.js';

/**
 * A database of a text page (T-DX9D step 3, design entwicklung/design/seiten-speicherort.html, screen 2): its entries in
 * views — Tabelle, Brett (columns by a choice field, the look of the task board, drag a card to another column),
 * Liste — a search, „+ Neuer Eintrag“, an entry opened beside the list (title, fields in their type with the same
 * inputs as a task, text) and „Felder“ to change fields and views. Storage and commits: engine/lib/databases.js.
 * The task board itself is not this: it stays as it is.
 *   embed  shown inside another text page („/Datenbank“): one view, no field editor, „Öffnen ›“ to the page
 *   view   the view to start with (id), e.g. from the fence in the text
 */
const FTYPES = ['text', 'longtext', 'number', 'date', 'check', 'choice', 'multi', 'link', 'person'];
const slug = s => String(s).toLowerCase().replace(/ä/g, 'ae').replace(/ö/g, 'oe').replace(/ü/g, 'ue').replace(/ß/g, 'ss').normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');

export default {
  name: 'DbView',
  components: { Icon, TaskField, ConfirmRow },
  props: { id: { type: String, required: true }, embed: Boolean, view: { type: String, default: '' } },
  emits: ['pick'],
  directives: { focus: { mounted: el => el.focus() } },
  setup(props, { emit }) {
    const st = reactive({ loading: true, error: '', fields: [], views: [], entries: [], cur: props.view, q: '', newTitle: '', busy: false, msg: '', bad: false,
      open: null, edit: { title: '', body: '', bodyOn: false }, ask: false, schema: null, drag: '', over: '' });
    async function load() {
      st.error = '';
      try {
        const r = await api.db(props.id);
        if (r.ok === false) throw new Error(t('sv.err.' + (r.error || 'x'), { e: r.error || '' }));
        Object.assign(st, { fields: r.schema.fields || [], views: r.schema.views || [], entries: r.entries || [] });
        if (!st.views.some(v => v.id === st.cur)) st.cur = (st.views[0] || {}).id || '';
      } catch (e) { st.error = e.message || '?'; } finally { st.loading = false; }
    }
    onMounted(load);
    onLive(() => { if (!st.busy) load(); });
    const say = (m, bad = false) => { st.msg = m; st.bad = bad; };
    const fail = r => say(r && r.error === 'value' ? t('db.err.value', { field: nameOf(r.field) }) : t('sv.err.' + ((r && r.error) || 'x'), { e: (r && r.error) || '' }), true);
    const view = computed(() => st.views.find(v => v.id === st.cur) || { type: 'table' });
    const fieldOf = id => st.fields.find(f => f.id === id) || null;
    const nameOf = id => { const f = fieldOf(id); return f ? f.name || f.id : id; };
    const shown = computed(() => st.fields.filter(f => !(view.value.hide || []).includes(f.id)));
    const rows = computed(() => {
      const q = st.q.trim().toLowerCase();
      let list = st.entries.filter(e => !q || (e.title + ' ' + Object.values(e.fields || {}).join(' ')).toLowerCase().includes(q));
      const s = view.value.sort;
      if (s && s.field) {
        const k = e => (s.field === 'title' ? e.title : (e.fields || {})[s.field] || '');
        list = [...list].sort((a, b) => String(k(a)).localeCompare(String(k(b)), undefined, { numeric: true }) * (s.dir === 'desc' ? -1 : 1));
      }
      return list;
    });
    // the board: one column per value of the group field, „ohne“ for entries without one
    const group = computed(() => fieldOf(view.value.group) || st.fields.find(f => f.type === 'choice') || null);
    const columns = computed(() => {
      const g = group.value; if (!g) return [];
      const vals = [...(g.values || [])];
      for (const e of rows.value) { const v = (e.fields || {})[g.id] || ''; if (v && !vals.includes(v)) vals.push(v); }
      return [...vals.map(v => ({ key: v, name: v })), { key: '', name: t('db.none') }]
        .map(c => ({ ...c, cards: rows.value.filter(e => ((e.fields || {})[g.id] || '') === c.key) }))
        .filter(c => c.key || c.cards.length);
    });
    const shortDate = v => (/^\d{4}-\d{2}-\d{2}/.test(v) ? v.slice(8, 10) + '.' + v.slice(5, 7) + '.' + v.slice(0, 4) : v);
    const cell = (e, f) => { const v = (e.fields || {})[f.id] || ''; return f.type === 'date' ? shortDate(v) : f.type === 'check' ? (/^(true|ja|yes|1)$/i.test(v) ? '✓' : '') : v; };

    async function add() {
      const title = st.newTitle.trim(); if (!title || st.busy) return;
      st.busy = true; say('');
      try {
        const g = view.value.type === 'board' && group.value ? group.value : null;
        // on the board a new entry starts in the first column
        const r = await api.dbAdd(props.id, title, g && (g.values || [])[0] ? { [g.id]: g.values[0] } : {}, '');
        if (!r || r.ok === false) { fail(r); return; }
        st.newTitle = '';
        await load();
        if (!g) openEntry(r.eid);
      } catch (e) { say(t('ep.failed', { msg: e.message || '' }), true); } finally { st.busy = false; }
    }
    async function openEntry(eid) {
      if (props.embed) return;
      try {
        const r = await api.dbEntry(props.id, eid);
        if (r.ok === false) { fail(r); return; }
        st.open = r; Object.assign(st.edit, { title: r.title, body: r.body || '', bodyOn: false }); st.ask = false;
      } catch (e) { say(t('ep.failed', { msg: e.message || '' }), true); }
    }
    async function setField(f, v) {
      if (!st.open) return;
      st.busy = true; say('');
      try {
        const r = await api.dbUpdate(props.id, st.open.id, undefined, { [f.id]: v });
        if (!r || r.ok === false) { fail(r); return; }
        st.open.fields = { ...(st.open.fields || {}), [f.id]: v };
        // in the internal: someone changed the same field just before (F1) — the last change wins, say so
        if (r.overwrote && r.overwrote.length) say(t('db.overwrote', { fields: r.overwrote.map(nameOf).join(', ') }));
        await load();
      } catch (e) { say(t('ep.failed', { msg: e.message || '' }), true); } finally { st.busy = false; }
    }
    async function saveText() {
      if (!st.open) return;
      const title = st.edit.title.trim() || st.open.title;
      if (title === st.open.title && st.edit.body === (st.open.body || '')) { st.edit.bodyOn = false; return; }
      st.busy = true; say('');
      try {
        const r = await api.dbUpdate(props.id, st.open.id, title, undefined, st.edit.body);
        if (!r || r.ok === false) { fail(r); return; }
        Object.assign(st.open, { title, body: st.edit.body }); st.edit.bodyOn = false;
        say(r.committed ? t('kn.saved.commit') : t('kn.saved'));
        await load();
      } catch (e) { say(t('ep.failed', { msg: e.message || '' }), true); } finally { st.busy = false; }
    }
    async function removeEntry() {
      if (!st.open) return;
      st.busy = true;
      try { const r = await api.dbRemove(props.id, st.open.id); if (!r || r.ok === false) { fail(r); return; } st.open = null; st.ask = false; await load(); }
      catch (e) { say(t('ep.failed', { msg: e.message || '' }), true); } finally { st.busy = false; }
    }
    // the board: a card dropped on another column takes that value
    async function drop(col) {
      const eid = st.drag; st.drag = ''; st.over = '';
      const g = group.value; if (!eid || !g) return;
      const e = st.entries.find(x => x.id === eid); if (!e || ((e.fields || {})[g.id] || '') === col.key) return;
      e.fields = { ...(e.fields || {}), [g.id]: col.key };   // shown at once, saved behind
      st.busy = true;
      try { const r = await api.dbUpdate(props.id, eid, undefined, { [g.id]: col.key }); if (!r || r.ok === false) fail(r); await load(); }
      catch (err) { say(t('ep.failed', { msg: err.message || '' }), true); } finally { st.busy = false; }
    }
    // „Felder“: fields and views as a draft; values of a choice as „a | b | c“
    function openSchema() {
      st.schema = { fields: st.fields.map(f => ({ ...f, valuesText: (f.values || []).join(' | ') })), views: st.views.map(v => ({ ...v })) };
      st.open = null;
    }
    const addField = () => st.schema.fields.push({ id: '', name: '', type: 'text', valuesText: '', fresh: true });
    async function saveSchema() {
      const fields = st.schema.fields.filter(f => (f.name || f.id).trim()).map(f => {
        const id = f.fresh ? slug(f.name || f.id) : f.id;
        const out = { id, name: (f.name || id).trim(), type: f.type };
        if (['choice', 'multi'].includes(f.type)) out.values = f.valuesText.split('|').map(s => s.trim()).filter(Boolean);
        if (f.required) out.required = true;
        return out;
      }).filter(f => f.id && f.id !== 'title');   // „title“ is the entry's own title
      // a view keeps only what still exists: the engine refuses a group, sort or hidden field that is gone
      const ids = new Set(fields.map(f => f.id)), choice = new Set(fields.filter(f => f.type === 'choice').map(f => f.id));
      const views = st.schema.views.map(v => {
        const o = { id: v.id, name: (v.name || '').trim() || t('db.view.' + v.type), type: v.type };
        if (v.type === 'board') { const g = choice.has(v.group) ? v.group : [...choice][0]; if (g) o.group = g; }
        if (v.sort && ids.has(v.sort.field)) o.sort = v.sort;
        const hide = (v.hide || []).filter(id => ids.has(id)); if (hide.length) o.hide = hide;
        return o;
      });
      st.busy = true; say('');
      try {
        const r = await api.dbSchema(props.id, fields, views);
        if (!r || r.ok === false) { say(t('db.err.schema', { e: (r && (r.message || r.error)) || '' }), true); return; }
        st.schema = null; say(r.committed ? t('kn.saved.commit') : t('kn.saved')); await load();
      } catch (e) { say(t('ep.failed', { msg: e.message || '' }), true); } finally { st.busy = false; }
    }
    const choiceFields = computed(() => (st.schema ? st.schema.fields : st.fields).filter(f => f.type === 'choice'));
    const bodyHtml = computed(() => (st.open && st.open.body ? mdToHtml(st.open.body, { doc: true }) : ''));
    watch(() => props.id, () => { st.open = null; st.schema = null; load(); });
    return { st, t, view, shown, rows, columns, group, cell, nameOf, add, openEntry, setField, saveText, removeEntry, drop, openSchema, addField, saveSchema, choiceFields, bodyHtml, FTYPES, emit, nextTick };
  },
  template: `
  <section class="db" :class="{ 'db-embed': embed }">
    <p v-if="st.loading" class="tf-empty framed" role="status">{{ t('ds.loading') }}</p>
    <div v-else-if="st.error" class="ep-err"><p class="err" role="alert">{{ st.error }}</p></div>
    <template v-else>
      <div class="db-bar">
        <div class="vtabs" role="tablist">
          <button v-for="v in st.views" :key="v.id" class="vt" type="button" role="tab" :aria-selected="String(st.cur === v.id)" @click="st.cur = v.id">{{ v.name || t('db.view.' + v.type) }}<small v-if="st.cur === v.id && v.type !== 'board'">{{ rows.length }}</small></button>
        </div>
        <span class="db-acts">
          <label class="search db-q"><Icon name="search" /><input v-model="st.q" type="search" :placeholder="t('db.search')" :aria-label="t('db.search')" autocomplete="off"></label>
          <button v-if="!embed" type="button" class="link" @click="st.schema ? (st.schema = null) : openSchema()">{{ t('db.fields') }}</button>
          <button v-else type="button" class="link" @click="emit('pick', 'seite:' + id)">{{ t('db.open') }} ›</button>
        </span>
      </div>

      <!-- Felder und Ansichten -->
      <div v-if="st.schema" class="locks db-schema">
        <h4>{{ t('db.fields') }}<span>{{ t('db.fields.say') }}</span></h4>
        <div class="db-frows">
          <div v-for="(f, i) in st.schema.fields" :key="i" class="db-frow">
            <input v-model="f.name" class="inp" :placeholder="t('db.field.name')" :aria-label="t('db.field.name')">
            <select v-model="f.type" class="inp" :aria-label="t('tf.k.type')"><option v-for="ty in FTYPES" :key="ty" :value="ty">{{ t('ftype.' + ty) }}</option></select>
            <input v-if="f.type === 'choice' || f.type === 'multi'" v-model="f.valuesText" class="inp" :placeholder="t('db.field.values')" :aria-label="t('db.field.values')">
            <span v-else class="db-fpad"></span>
            <button type="button" class="link db-frm" @click="st.schema.fields.splice(i, 1)">{{ t('tf.k.field.remove') }}</button>
          </div>
          <button type="button" class="link" @click="addField">+ {{ t('tf.k.field.add') }}</button>
        </div>
        <h4>{{ t('db.views') }}<span>{{ t('db.views.say') }}</span></h4>
        <div class="db-frows">
          <div v-for="v in st.schema.views" :key="v.id" class="db-frow">
            <input v-model="v.name" class="inp" :placeholder="t('db.view.' + v.type)" :aria-label="t('db.view.name')">
            <span class="db-vt">{{ t('db.view.' + v.type) }}</span>
            <select v-if="v.type === 'board'" v-model="v.group" class="inp" :aria-label="t('db.view.group')"><option v-for="f in choiceFields" :key="f.id || f.name" :value="f.id">{{ t('db.view.group') }}: {{ f.name || f.id }}</option></select>
            <span v-else class="db-fpad"></span>
            <span class="db-fpad"></span>
          </div>
        </div>
        <p class="hintline db-pad">{{ t('db.fields.keep') }}</p>
        <div class="db-sacts"><button type="button" class="btn" @click="st.schema = null">{{ t('pfs.cancel') }}</button><button type="button" class="btn primary" :disabled="st.busy" @click="saveSchema">{{ st.busy ? t('sv.saving') : t('sv.save') }}</button></div>
      </div>

      <div class="db-main" :class="{ 'with-open': st.open }">
        <div class="db-views">
          <form v-if="!embed || view.type !== 'board'" class="db-new" @submit.prevent="add">
            <input v-model="st.newTitle" class="inp" :placeholder="t('db.new')" :aria-label="t('db.new')" :disabled="st.busy">
            <button type="submit" class="btn" :disabled="!st.newTitle.trim() || st.busy">{{ st.busy ? t('sv.saving') : '+ ' + t('db.add') }}</button>
          </form>

          <!-- Tabelle -->
          <div v-if="view.type === 'table'" class="lw">
            <table class="tl db-tl">
              <thead><tr><th>{{ t('sv.title') }}</th><th v-for="f in shown" :key="f.id">{{ f.name || f.id }}</th></tr></thead>
              <tbody>
                <tr v-for="e in rows" :key="e.id" :class="{ on: st.open && st.open.id === e.id }" tabindex="0" @click="openEntry(e.id)" @keydown.enter="openEntry(e.id)">
                  <td><b>{{ e.title }}</b></td>
                  <td v-for="f in shown" :key="f.id"><span v-if="(f.type === 'choice') && cell(e, f)" class="chip">{{ cell(e, f) }}</span><span v-else :class="{ mono: f.type === 'date' || f.type === 'number' }">{{ cell(e, f) }}</span></td>
                </tr>
              </tbody>
            </table>
            <p v-if="!rows.length" class="tf-empty">{{ st.q ? t('db.nohit') : t('db.empty') }}</p>
          </div>

          <!-- Brett: the look of the task board -->
          <div v-else-if="view.type === 'board'" class="tb db-tb">
            <p v-if="!group" class="tf-empty framed">{{ t('db.board.nogroup') }}</p>
            <div v-else class="tb-row">
              <div v-for="c in columns" :key="c.key" class="tb-col" :class="{ over: st.over === c.key }" @dragover.prevent="st.over = c.key" @dragleave="st.over = st.over === c.key ? '' : st.over" @drop.prevent="drop(c)">
                <h5><span>{{ c.name }}</span><span>{{ c.cards.length }}</span></h5>
                <div v-for="e in c.cards" :key="e.id" class="tcard" role="button" tabindex="0" :draggable="embed ? 'false' : 'true'" @dragstart="st.drag = e.id" @dragend="st.drag = ''; st.over = ''" @click="openEntry(e.id)" @keydown.enter.self.prevent="openEntry(e.id)">
                  <span class="ttl">{{ e.title }}</span>
                  <span class="tcard-f"><template v-for="f in shown" :key="f.id"><template v-if="f.id !== group.id && cell(e, f)"><span v-if="f.type === 'choice'" class="chip">{{ cell(e, f) }}</span><span v-else><b>{{ f.name || f.id }}</b> {{ cell(e, f) }}</span></template></template></span>
                </div>
              </div>
            </div>
          </div>

          <!-- Liste -->
          <ul v-else class="db-list">
            <li v-for="e in rows" :key="e.id"><button type="button" :class="{ on: st.open && st.open.id === e.id }" @click="openEntry(e.id)"><b>{{ e.title }}</b><span class="db-lf"><template v-for="f in shown" :key="f.id"><span v-if="cell(e, f)" :class="{ chip: f.type === 'choice' }">{{ cell(e, f) }}</span></template></span></button></li>
            <li v-if="!rows.length" class="tf-empty">{{ st.q ? t('db.nohit') : t('db.empty') }}</li>
          </ul>
        </div>

        <!-- ein Eintrag, neben der Liste -->
        <aside v-if="st.open" class="locks db-entry" :aria-label="st.open.title">
          <div class="db-ehead">
            <input v-model="st.edit.title" class="inp db-etitle" :aria-label="t('sv.title')" @blur="saveText" @keydown.enter.prevent="$event.target.blur()">
            <button type="button" class="link" :aria-label="t('db.close')" @click="st.open = null">✕</button>
          </div>
          <div class="db-fields">
            <div v-for="f in st.fields" :key="f.id" class="db-field">
              <span class="db-fname">{{ f.name || f.id }}</span>
              <TaskField :field="f" :value="(st.open.fields || {})[f.id] || ''" :busy="st.busy" @set="v => setField(f, v)" />
            </div>
          </div>
          <div class="db-body">
            <template v-if="st.edit.bodyOn">
              <textarea v-model="st.edit.body" class="inp mono db-ta" :aria-label="t('sv.body')" v-focus></textarea>
              <div class="db-sacts"><button type="button" class="btn" @click="st.edit.bodyOn = false; st.edit.body = st.open.body || ''">{{ t('pfs.cancel') }}</button><button type="button" class="btn primary" :disabled="st.busy" @click="saveText">{{ st.busy ? t('sv.saving') : t('sv.save') }}</button></div>
            </template>
            <div v-else-if="bodyHtml" class="sv-md" v-html="bodyHtml" @dblclick="st.edit.bodyOn = true"></div>
            <button v-if="!st.edit.bodyOn" type="button" class="link" @click="st.edit.bodyOn = true">{{ st.open.body ? t('sv.edit') : t('db.body.add') }}</button>
          </div>
          <p class="sv-path">{{ st.open.file }}</p>
          <ConfirmRow v-if="st.ask" :question="t('db.remove.ask', { name: st.open.title })" :busy="st.busy" @yes="removeEntry" @no="st.ask = false" />
          <button v-else type="button" class="link db-erm" @click="st.ask = true">{{ t('db.remove') }}</button>
        </aside>
      </div>
      <p v-if="st.msg && st.bad" class="err" role="alert">{{ st.msg }}</p>
      <p v-else-if="st.msg" class="note" role="status">{{ st.msg }}</p>
    </template>
  </section>`,
};
