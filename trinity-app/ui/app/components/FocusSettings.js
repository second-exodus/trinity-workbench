import { ref, reactive, computed, watch, onMounted, onBeforeUnmount, nextTick } from 'vue';
import { t } from '../core/i18n.js';
import { openSettings } from '../core/store.js';
import { loadFokus, audioOf, probeMusic, previewSong, phaseMusic, savePlaylist, removePlaylist, RANDOM } from '../core/focus.js';
import { createRing } from '../face/ring.js';
import { tasks, activeFlows, loadTasks } from '../core/tasks.js';
import { tools, loadTools } from '../core/tools.js';
import { fokus, profileOf, saveProfile, removeProfile, setActive, saveSong, removeSong, generate, savePrefs, prefs, tone } from '../core/focus.js';
import ConfirmRow from './ConfirmRow.js';
import { useUnsaved, leaveOk } from '../core/leave.js';

/**
 * Einstellungen › Fokus (screens/Settings.js; „Einstellungen“ at the bottom left of the Fokus page opens it, „Zurück zur
 * Workbench“ goes back to the timer; design entwicklung/design/fokus-v2.html, fokus-liederwahl.html). Seven tabs:
 *   Profile  name, three phases, rounds, what plays in each phase (a playlist, Zufall, Stille), how loud the breaks play
 *   Musik    the playlists (a name, songs as marks, „+ Lied“ opens the list with ▶ to listen); own songs (a file, ElevenLabs)
 *   Töne     the tone when a phase is over, per phase, with „Hören“
 *   Pausen   what happens when a break begins and when it ends; the Hooks fokus:* for own blocks
 *   Board    columns per round or like Aufgaben, what dragging in does, when the board starts empty
 *   Anzeige  where the timer runs, what happens when a phase is over, more
 *   Kreis    the form and the fine values of Trinity's ring
 * Profiles save with „Speichern“; every other change is saved at once (engine/lib/focus.js → savePrefs).
 * Design standard: forms in boxes (.locks > h4), removing asks in the row (ConfirmRow), a message stands where one
 * acted (at: 'profile' | 'pl' | 'songs' | 'tab'), on/off as .sw, named choices as .seg; „Lädt …“ and a load error.
 */
const TONES = ['focus', 'short', 'long', 'done'];
const RING = [['punkte', 36, 180, 6], ['ausschlag', 0, 100, 1], ['glaette', 0, 100, 1], ['groesse', 0, 100, 1], ['drehung', 0, 100, 1], ['feder', 0, 100, 1], ['fluss', 0, 100, 1], ['umgebung', 0, 100, 1]];

export default {
  components: { ConfirmRow },
  setup() {
    const tab = ref('profile');
    const P = computed(() => prefs());
    const msg = ref(''), bad = ref(false), busy = ref(false), at = ref('tab'), sure = ref('');
    const say = (text, isBad = false, where = 'tab') => { msg.value = text; bad.value = isBad; at.value = where; };
    async function pickTab(x) { if (x !== tab.value && await leaveOk()) { tab.value = x; say(''); sure.value = ''; } }
    const retry = () => loadFokus();
    onMounted(() => { if (!fokus.ready) loadFokus(); if (!tasks.data) loadTasks(); if (!tools.list.length) loadTools(); });
    /** Save one part of the settings: only what changes. */
    async function put(part, value) {
      const r = await savePrefs({ [part]: value });
      // an old server (before Fokus v2) does not know the settings: say so
      if (!r.ok) say(r.error === 'what' ? t('fk.err.old') : t('fk.err.' + (r.error || 'other')), true);
    }
    // the open forms (profile, playlist) say when something is not saved yet (core/leave.js)
    const formWas = ref(''), plWas = ref('');
    const formNow = () => JSON.stringify(form), plNow = () => JSON.stringify(plForm);

    // ── Profile (was on the page itself) ──
    const editing = ref('');
    const PH = ['focus', 'short', 'long'];
    const form = reactive({ name: '', focus: 25, short: 5, long: 15, rounds: 4, music: { focus: '', short: '', long: '' }, pause: 'quiet' });
    function edit(p) {
      editing.value = p ? p.id : 'new';
      Object.assign(form, p ? { name: p.name, focus: p.focus, short: p.short, long: p.long, rounds: p.rounds, music: Object.fromEntries(PH.map(k => [k, phaseMusic(p, k)])), pause: p.pause === 'same' ? 'same' : 'quiet' }
        : { name: '', focus: 25, short: 5, long: 15, rounds: 4, music: { focus: (fokus.playlists[0] || {}).id || RANDOM, short: '', long: '' }, pause: 'quiet' });
      say(''); sure.value = ''; formWas.value = formNow();
    }
    edit(profileOf());
    // opened straight in Einstellungen: the profiles arrive a moment later
    watch(() => fokus.ready, ok => { if (ok && editing.value === 'new' && !form.name) edit(profileOf()); });
    async function save() {
      const r = await saveProfile({ ...form, music: { ...form.music }, id: editing.value === 'new' ? undefined : editing.value }, editing.value === 'new' ? '' : editing.value);
      if (r.ok) { editing.value = r.id; formWas.value = formNow(); say(t('fk.saved'), false, 'profile'); } else say(t('fk.err.' + (r.error || 'other')), true, 'profile');
    }
    async function remove() {
      sure.value = '';
      if (editing.value === 'new') return edit(profileOf());
      const r = await removeProfile(editing.value);
      if (r.ok) { edit(profileOf()); say(t('fk.removed'), false, 'profile'); } else say(t('fk.err.' + (r.error || 'other')), true, 'profile');
    }

    // ── Musik: the playlists ──
    const plEditing = ref(''), plAdd = ref(false);
    const plForm = reactive({ name: '', songs: [] });
    function editPl(l) { plEditing.value = l ? l.id : 'new'; Object.assign(plForm, { name: l ? l.name : '', songs: l ? [...l.songs] : [] }); plAdd.value = !l; say(''); sure.value = ''; plWas.value = plNow(); }
    useUnsaved(() => (tab.value === 'profile' && !!editing.value && formNow() !== formWas.value) || (tab.value === 'musik' && !!plEditing.value && plNow() !== plWas.value));
    const togglePlSong = id => { const i = plForm.songs.indexOf(id); if (i >= 0) plForm.songs.splice(i, 1); else plForm.songs.push(id); };
    const songName = id => (fokus.songs.find(s => s.id === id) || {}).name || id;
    // which profiles play the playlist, to say before it goes
    const usedBy = computed(() => fokus.profiles.filter(p => plEditing.value && Object.values(p.music || {}).includes(plEditing.value)).map(p => p.name).join(', '));
    async function savePl() {
      const was = plEditing.value === 'new' ? '' : plEditing.value;
      const r = await savePlaylist({ name: plForm.name, songs: [...plForm.songs], ...(was ? { id: was } : {}) }, was);
      if (r.ok) { plEditing.value = r.id; plAdd.value = false; plWas.value = plNow(); say(t('fk.pl.saved'), false, 'pl'); } else say(t('fk.err.' + (r.error || 'other')), true, 'pl');
    }
    async function removePl() {
      sure.value = '';
      if (plEditing.value === 'new') { plEditing.value = ''; return; }
      const r = await removePlaylist(plEditing.value);
      if (r.ok) { plEditing.value = ''; say(t('fk.pl.removed'), false, 'songs'); } else say(t('fk.err.' + (r.error || 'other')), true, 'pl');
    }
    async function dropSong(id) {
      sure.value = '';
      const r = await removeSong(id);
      if (r && r.ok === false) say(t('fk.err.' + (r.error || 'other')), true, 'songs');
    }
    const choose = async p => { await setActive(p.id); edit(p); };
    const addFile = reactive({ open: false, name: '', path: '' });
    async function saveFile() {
      const r = await saveSong({ kind: 'file', name: addFile.name || addFile.path.split(/[\\/]/).pop(), path: addFile.path.trim() });
      if (r.ok) { addFile.open = false; addFile.name = addFile.path = ''; say(t('fk.song.added'), false, 'songs'); } else say(t('fk.err.' + (r.error || 'other')), true, 'songs');
    }
    const gen = reactive({ open: false, name: '', prompt: '', seconds: 120 });
    async function make() {
      busy.value = true; say(t('fk.gen.busy'), false, 'songs');
      const r = await generate({ name: gen.name, prompt: gen.prompt, seconds: gen.seconds });
      busy.value = false;
      if (r.ok) { gen.open = false; say(t('fk.gen.done', { name: r.name }), false, 'songs'); if (plEditing.value) plForm.songs.push(r.id); }
      else say(r.error === 'key' ? t('fk.gen.nokey', { key: r.key || 'ELEVENLABS_API_KEY' }) : t('fk.err.' + (r.error || 'other')) + (r.detail ? ' (' + r.detail + ')' : ''), true, 'songs');
    }
    const kindOf = s => t('fk.kind.' + s.kind);

    // ── Töne ──
    const setTone = (k, field, v) => put('toene', { [k]: { [field]: v } });
    const hear = k => { const x = P.value.toene[k] || {}; tone(x.sound || 'schale', x.volume ?? .7, k); };

    // ── Pausen ──
    const copy = list => (list || []).map(a => ({ ...a }));
    // an action without its value (an empty address, an empty sentence) is not kept by the server; it stays here until filled
    const complete = a => (a.do === 'seite' ? /^https?:\/\/\S+$/i.test(a.url || '') : a.do === 'sagt' ? !!String(a.text || '').trim() : a.do === 'musik' ? !!a.song : a.do === 'werkzeug' ? !!a.tool : true);
    const acts = reactive({ start: copy(P.value.pausen.start), end: copy(P.value.pausen.end) });
    watch(() => fokus.prefs && fokus.prefs.pausen, v => { if (v) for (const w of ['start', 'end']) acts[w] = [...copy(v[w]), ...acts[w].filter(a => !complete(a))]; });
    const firstOf = d => (d === 'musik' ? (fokus.songs[0] || {}).id || '' : d === 'werkzeug' ? (tools.list.find(x => !x.locked) || {}).id || '' : '');
    function addAct(which) { acts[which].push({ do: 'sagt', text: '' }); }
    function kind(which, i, d) { acts[which][i] = { do: d, ...(d === 'musik' ? { song: firstOf(d) } : d === 'werkzeug' ? { tool: firstOf(d) } : d === 'seite' ? { url: '' } : d === 'sagt' ? { text: '' } : {}) }; keepActs(); }
    function dropAct(which, i) { sure.value = ''; acts[which].splice(i, 1); keepActs(); }
    const keepActs = () => put('pausen', { start: acts.start.filter(complete), end: acts.end.filter(complete) });

    // ── Board ──
    const flows = computed(() => activeFlows());
    const boardFlow = computed(() => flows.value.find(f => f.id === P.value.board.flow) || flows.value[0] || null);

    // ── Kreis: the ring answers at once, saving waits until the slider rests ──
    let ringTimer = null;
    function ring(k, v) {
      if (fokus.prefs) fokus.prefs.kreis[k] = v;
      clearTimeout(ringTimer);
      ringTimer = setTimeout(() => put('kreis', { [k]: v }), 350);
    }
    // ── Kreis: a live picture of the ring at the top of the tab (face/ring.js with these very settings) ──
    const prevCv = ref(null), prevA = ref(null), prev = reactive({ phase: 'focus', music: false });
    let ringPrev = null;
    async function mountPrev() {
      if (ringPrev) { ringPrev.destroy(); ringPrev = null; }
      if (tab.value !== 'kreis') { prev.music = probeMusic(false); return; }
      await nextTick();
      if (!prevCv.value || !prevA.value) return;
      ringPrev = createRing(prevCv.value, { anchor: prevA.value, settings: () => P.value.kreis, audio: audioOf, progress: () => .35, phase: () => prev.phase });
      ringPrev.flyIn(ringPrev.geo.cx - 1.6, ringPrev.geo.cy + .4);
    }
    watch(tab, mountPrev);
    onBeforeUnmount(() => { if (ringPrev) ringPrev.destroy(); probeMusic(false); });
    const flyAgain = () => { if (ringPrev) ringPrev.flyIn(ringPrev.geo.cx + [-1.6, 1.6, 0][Math.floor(Math.random() * 3)], ringPrev.geo.cy + .4); };
    const toggleProbe = () => { prev.music = probeMusic(!prev.music); };
    return { at, sure, pickTab, retry, dropSong, PH, RANDOM, previewSong, plEditing, plAdd, plForm, editPl, togglePlSong, songName, usedBy, savePl, removePl, prevCv, prevA, prev, flyAgain, toggleProbe, t, tab, P, msg, bad, busy, fokus, editing, form, edit, save, remove, choose, addFile, saveFile, gen, make, kindOf, removeSong,
      TONES, setTone, hear, acts, addAct, kind, dropAct, keepActs, tools, flows, boardFlow, put, RING, ring, openSettings };
  },
  template: `
  <div v-if="fokus.ready && fokus.error && !fokus.profiles.length" class="ea-err">
    <p class="err" role="alert"><b>{{ t('ea.fk.loadFail') }}</b> <span>{{ t('ea.loadFail.do') }}</span></p>
    <button class="btn" type="button" @click="retry">{{ t('ea.retry') }}</button>
  </div>
  <div v-else-if="fokus.ready" class="fks" data-trinity="fokus.settings.page">
    <div class="vtabs fks-tabs" role="tablist">
      <button v-for="x in ['profile', 'musik', 'toene', 'pausen', 'board', 'anzeige', 'kreis']" :key="x" class="vt" role="tab" type="button" :aria-selected="String(tab === x)" @click="pickTab(x)">{{ t('fk.set.' + x) }}</button>
    </div>
    <div v-if="msg && at === 'tab'" class="ea-msg"><p v-if="bad" class="err" role="alert"><b>{{ msg }}</b> <span>{{ t('ea.loadFail.do') }}</span></p><p v-else class="note" role="status">{{ msg }}</p></div>

    <div v-if="tab === 'profile'" class="fks-p">
      <div class="fk-profs">
        <button v-for="p in fokus.profiles" :key="p.id" type="button" :class="{ on: p.id === fokus.active }" @click="choose(p)"><b>{{ p.name }}</b><small>{{ p.focus }} · {{ p.short }} · {{ p.long }} · {{ t('fk.rounds.n', { n: p.rounds }) }}</small></button>
        <button type="button" class="add" @click="edit(null)">+ {{ t('fk.profile.new') }}</button>
      </div>
      <form class="locks" @submit.prevent="save">
        <h4>{{ editing === 'new' ? t('fk.profile.new') : t('fk.profile.edit', { name: form.name }) }}<span>{{ t('settings.who.me') }}</span></h4>
        <div class="q-row"><label class="q-l" for="fk-p-name">{{ t('fk.f.name') }}</label><input id="fk-p-name" v-model="form.name" class="inp" required maxlength="60"></div>
        <div class="q-row">
          <label v-for="k in ['focus', 'short', 'long']" :key="k" class="fk-fr"><span>{{ t('fk.ph.' + k) }}</span><input v-model.number="form[k]" type="range" :min="(fokus.limits[k] || [1])[0]" :max="(fokus.limits[k] || [1, 90])[1]"><output>{{ form[k] }} min</output></label>
          <label class="fk-fr"><span>{{ t('fk.f.rounds') }}</span><input v-model.number="form.rounds" type="range" :min="(fokus.limits.rounds || [1])[0]" :max="(fokus.limits.rounds || [1, 12])[1]"><output>{{ form.rounds }}</output></label>
        </div>
        <div class="q-row">
          <span class="q-l">{{ t('fk.f.music') }}</span>
          <label v-for="ph in PH" :key="ph" class="fk-fr"><span>{{ t('fk.ph.' + ph) }}</span>
            <select :id="'fk-m-' + ph" v-model="form.music[ph]" class="inp">
              <option value="">{{ t('fk.pause.off') }}</option>
              <option :value="RANDOM">{{ t('fk.list.random') }}</option>
              <option v-for="l in fokus.playlists" :key="l.id" :value="l.id">{{ l.name }} · {{ t('fk.song.n', { n: l.songs.length }) }}</option>
            </select>
          </label>
          <small class="hintline"><button class="link" type="button" @click="pickTab('musik')">{{ t('fk.pl.manage') }}</button></small>
        </div>
        <div class="q-row"><label class="q-l" for="fk-p-pause">{{ t('fk.f.pause') }}</label><select id="fk-p-pause" v-model="form.pause" class="inp"><option v-for="x in ['quiet', 'same']" :key="x" :value="x">{{ t('fk.pause.' + x) }}</option></select></div>
        <div class="q-row">
          <div class="row">
            <button class="btn primary" type="submit">{{ t('fk.save') }}</button>
            <button v-if="editing === 'new'" class="btn" type="button" @click="remove">{{ t('ds.cancel') }}</button>
            <button v-else-if="sure !== 'profile'" class="link" type="button" @click="sure = 'profile'">{{ t('ds.delete') }}</button>
          </div>
          <ConfirmRow v-if="sure === 'profile'" :question="t('ea.fk.profile.ask', { name: form.name })" @yes="remove" @no="sure = ''" />
        </div>
        <div v-if="msg && at === 'profile'" class="ea-msg"><p v-if="bad" class="err" role="alert"><b>{{ msg }}</b> <span>{{ t('ea.loadFail.do') }}</span></p><p v-else class="note" role="status">{{ msg }}</p></div>
      </form>
      <div class="locks">
        <h4>{{ t('look.file') }}</h4>
        <div class="srow"><b><code>{{ fokus.file }}</code><span class="who">{{ t('settings.who.me') }}</span></b><small>{{ t('ea.fk.where') }}</small></div>
      </div>
    </div>

    <div v-else-if="tab === 'musik'" class="fks-p">
      <div class="fk-profs">
        <button v-for="l in fokus.playlists" :key="l.id" type="button" :class="{ on: l.id === plEditing }" @click="editPl(l)"><b>{{ l.name }}</b><small>{{ t('fk.song.n', { n: l.songs.length }) }}</small></button>
        <button type="button" class="add" @click="editPl(null)">+ {{ t('fk.pl.new') }}</button>
      </div>
      <form v-if="plEditing" class="locks" @submit.prevent="savePl">
        <h4>{{ plEditing === 'new' ? t('fk.pl.new') : t('fk.profile.edit', { name: plForm.name }) }}</h4>
        <div class="q-row"><label class="q-l" for="fk-pl-name">{{ t('fk.f.name') }}</label><input id="fk-pl-name" v-model="plForm.name" class="inp" required maxlength="60"></div>
        <div class="q-row"><span class="q-l">{{ t('fk.pl.songs') }}</span>
          <span class="ea-chips">
            <span v-if="!plForm.songs.length" class="fk-quiet">{{ t('fk.pl.empty') }}</span>
            <span v-for="id in plForm.songs" :key="id" class="ag-tag ssk-chip">{{ songName(id) }} <button class="link" type="button" :aria-label="t('ea.fk.song.drop', { name: songName(id) })" :title="t('ds.remove')" @click="togglePlSong(id)">✕</button></span>
            <button type="button" class="link" :aria-expanded="String(plAdd)" @click="plAdd = !plAdd">+ {{ t('fk.pl.add') }}</button>
          </span>
          <div v-if="plAdd" class="fk-pl-pick">
            <label v-for="s in fokus.songs" :key="s.id" class="fk-song">
              <input :id="'fk-pl-' + s.id" type="checkbox" :checked="plForm.songs.includes(s.id)" @change="togglePlSong(s.id)">
              <span>{{ s.name }} <small>{{ kindOf(s) }}</small></span>
              <button type="button" class="fk-hear" :class="{ on: fokus.music.preview === s.id }" :aria-label="(fokus.music.preview === s.id ? t('fk.song.stop') : t('fk.song.hear')) + ': ' + s.name" :title="fokus.music.preview === s.id ? t('fk.song.stop') : t('fk.song.hear')" @click.prevent="previewSong(s.id)">{{ fokus.music.preview === s.id ? '■' : '▶' }}</button>
            </label>
          </div>
          <small v-if="usedBy" class="hintline">{{ t('fk.pl.used', { profiles: usedBy }) }}</small>
        </div>
        <div class="q-row">
          <div class="row">
            <button class="btn primary" type="submit">{{ t('fk.save') }}</button>
            <button v-if="plEditing === 'new'" class="btn" type="button" @click="removePl">{{ t('ds.cancel') }}</button>
            <button v-else-if="sure !== 'pl'" class="link" type="button" @click="sure = 'pl'">{{ t('ds.delete') }}</button>
          </div>
          <ConfirmRow v-if="sure === 'pl'" :question="usedBy ? t('ea.fk.pl.askUsed', { name: plForm.name, profiles: usedBy }) : t('ea.fk.pl.ask', { name: plForm.name })" @yes="removePl" @no="sure = ''" />
        </div>
        <div v-if="msg && at === 'pl'" class="ea-msg"><p v-if="bad" class="err" role="alert"><b>{{ msg }}</b> <span>{{ t('ea.loadFail.do') }}</span></p><p v-else class="note" role="status">{{ msg }}</p></div>
      </form>
      <div class="locks">
        <h4>{{ t('fk.songs.more') }}<span>{{ t('settings.who.me') }}</span></h4>
        <template v-for="s in fokus.songs.filter(x => x.own)" :key="s.id">
          <div class="srow"><b>{{ s.name }}</b><small>{{ kindOf(s) }}</small>
            <span class="ea-ctl"><button v-if="sure !== 'song:' + s.id" type="button" class="link" @click="sure = 'song:' + s.id">{{ t('ds.delete') }}</button></span></div>
          <ConfirmRow v-if="sure === 'song:' + s.id" :question="t('ea.fk.song.ask', { name: s.name })" @yes="dropSong(s.id)" @no="sure = ''" />
        </template>
        <div class="q-row">
          <div class="row">
            <button class="btn" type="button" :aria-expanded="String(addFile.open)" @click="addFile.open = !addFile.open; gen.open = false">+ {{ t('fk.song.file') }}</button>
            <button class="btn" type="button" :aria-expanded="String(gen.open)" @click="gen.open = !gen.open; addFile.open = false">+ {{ t('fk.gen') }}</button>
          </div>
        </div>
        <form v-if="addFile.open" @submit.prevent="saveFile">
          <div class="q-row"><label class="q-l" for="fk-f-path">{{ t('fk.f.path') }}</label><input id="fk-f-path" v-model="addFile.path" class="inp mono" required placeholder="C:/Musik/fokus.mp3" spellcheck="false"></div>
          <div class="q-row"><label class="q-l" for="fk-f-name">{{ t('fk.f.name') }}</label><input id="fk-f-name" v-model="addFile.name" class="inp"></div>
          <div class="q-row"><div class="row"><button class="btn primary" type="submit">{{ t('fk.save') }}</button><button class="btn" type="button" @click="addFile.open = false">{{ t('ds.cancel') }}</button></div></div>
        </form>
        <form v-if="gen.open" @submit.prevent="make">
          <div class="q-row"><label class="q-l" for="fk-g-name">{{ t('fk.f.name') }}</label><input id="fk-g-name" v-model="gen.name" class="inp" :placeholder="t('fk.gen.name')"></div>
          <div class="q-row"><label class="q-l" for="fk-g-prompt">{{ t('fk.f.prompt') }}</label><textarea id="fk-g-prompt" v-model="gen.prompt" class="inp" rows="3" :placeholder="t('fk.gen.prompt')"></textarea></div>
          <div class="q-row"><label class="fk-fr"><span>{{ t('fk.f.seconds') }}</span><input v-model.number="gen.seconds" type="range" min="30" max="300" step="10"><output>{{ gen.seconds }} s</output></label></div>
          <div class="q-row">
            <div class="row"><button class="btn primary" type="submit" :disabled="busy">{{ t('fk.gen.do') }}</button><button class="btn" type="button" @click="gen.open = false">{{ t('ds.cancel') }}</button></div>
            <small class="hintline">{{ t('fk.gen.hint', { key: fokus.elevenlabs.key || 'ELEVENLABS_API_KEY' }) }}</small>
          </div>
        </form>
        <div v-if="msg && at === 'songs'" class="ea-msg"><p v-if="bad" class="err" role="alert"><b>{{ msg }}</b> <span>{{ t('ea.loadFail.do') }}</span></p><p v-else class="note" role="status">{{ msg }}</p></div>
      </div>
      <div class="locks">
        <h4>{{ t('look.file') }}</h4>
        <div class="srow"><b><code>{{ fokus.file }}</code><span class="who">{{ t('settings.who.me') }}</span></b><small>{{ t('ea.fk.where') }}</small></div>
      </div>
    </div>

    <div v-else-if="tab === 'toene'" class="fks-p">
      <p class="hintline">{{ t('fk.tone.hint') }}</p>
      <div v-for="k in TONES" :key="k" class="fks-tone">
        <span>{{ t('fk.tone.' + k) }}</span>
        <select class="inp" :value="(P.toene[k] || {}).sound" :aria-label="t('fk.tone.' + k)" @change="setTone(k, 'sound', $event.target.value)"><option v-for="s in fokus.sounds" :key="s" :value="s">{{ t('fk.sound.' + s) }}</option></select>
        <input type="range" min="0" max="1" step="0.05" :value="(P.toene[k] || {}).volume" :aria-label="t('fk.music.volume')" @change="setTone(k, 'volume', +$event.target.value)">
        <button class="btn" type="button" @click="hear(k)">▶ {{ t('fk.tone.hear') }}</button>
        <input v-if="(P.toene[k] || {}).sound === 'datei'" class="inp mono fks-path" :value="(P.toene[k] || {}).path || ''" placeholder="C:/Musik/gong.mp3" spellcheck="false" :aria-label="t('fk.f.path')" @change="setTone(k, 'path', $event.target.value.trim())">
      </div>
    </div>

    <div v-else-if="tab === 'pausen'" class="fks-p">
      <label class="fk-fr"><span>{{ t('fk.act.for') }}</span><select class="inp" :value="P.pausen.profile" @change="put('pausen', { profile: $event.target.value })"><option value="">{{ t('fk.act.all') }}</option><option v-for="p in fokus.profiles" :key="p.id" :value="p.id">{{ p.name }}</option></select></label>
      <div v-for="w in ['start', 'end']" :key="w" class="locks">
        <h4>{{ t('fk.act.' + w) }}</h4>
        <p v-if="!acts[w].length" class="tf-empty">{{ t('fk.act.none') }}</p>
        <template v-for="(a, i) in acts[w]" :key="i">
          <div class="fks-act ea-act">
            <select class="inp" :value="a.do" :aria-label="t('fk.act.what')" @change="kind(w, i, $event.target.value)"><option v-for="d in fokus.actions" :key="d" :value="d">{{ t('fk.act.' + d) }}</option></select>
            <input v-if="a.do === 'seite'" v-model="a.url" class="inp mono" placeholder="https://www.youtube.com/…" spellcheck="false" :aria-label="t('fk.act.url')" @change="keepActs">
            <select v-else-if="a.do === 'musik'" v-model="a.song" class="inp" :aria-label="t('fk.pl.add')" @change="keepActs"><option v-for="s in fokus.songs" :key="s.id" :value="s.id">{{ s.name }}</option></select>
            <select v-else-if="a.do === 'werkzeug'" v-model="a.tool" class="inp" :aria-label="t('fk.act.werkzeug')" @change="keepActs"><option v-for="x in tools.list.filter(x => !x.locked)" :key="x.id" :value="x.id">{{ x.name }}</option></select>
            <input v-else-if="a.do === 'sagt'" v-model="a.text" class="inp" maxlength="400" :placeholder="t('fk.act.sagt.ph')" :aria-label="t('fk.act.sagt')" @change="keepActs">
            <span v-else class="hintline">{{ t('fk.act.plain') }}</span>
            <button v-if="sure !== 'act:' + w + i" class="link" type="button" @click="sure = 'act:' + w + i">{{ t('ds.remove') }}</button>
          </div>
          <ConfirmRow v-if="sure === 'act:' + w + i" :question="t('ds.remove.ask')" :yes="t('ds.remove')" @yes="dropAct(w, i)" @no="sure = ''" />
        </template>
        <div class="q-row"><div class="row"><button class="btn" type="button" @click="addAct(w)">+ {{ t('fk.act.add') }}</button></div></div>
      </div>
      <div class="locks">
        <h4>{{ t('fk.act.hooks') }}</h4>
        <div class="ea-pad">
          <p class="hintline">{{ t('fk.act.hooks.hint') }} <button class="link" type="button" @click="openSettings('overview')">{{ t('fk.act.hooks.go') }}</button></p>
          <div class="fks-hooks"><code v-for="h in ['fokus:fokus-ende', 'fokus:pause-beginn', 'fokus:pause-ende', 'fokus:fertig']" :key="h">{{ h }}</code></div>
        </div>
      </div>
    </div>

    <div v-else-if="tab === 'board'" class="fks-p">
      <div class="locks">
        <h4>{{ t('fk.set.board') }}</h4>
        <div class="srow ea-wide">
          <b>{{ t('fk.board.cols') }}<span class="who">{{ t('settings.who.me') }}</span></b>
          <small>{{ t('fk.board.cols.' + P.board.cols + '.hint') }}</small>
          <span class="seg" role="radiogroup" :aria-label="t('fk.board.cols')"><button v-for="v in ['runden', 'ablauf']" :key="v" type="button" role="radio" :aria-checked="String(P.board.cols === v)" @click="put('board', { cols: v })">{{ t('fk.board.cols.' + v) }}</button></span>
        </div>
        <div v-if="P.board.cols === 'ablauf'" class="q-row"><label class="q-l" for="fk-b-flow">{{ t('fk.board.flow') }}</label><select id="fk-b-flow" class="inp" :value="boardFlow ? boardFlow.id : ''" @change="put('board', { flow: $event.target.value })"><option v-for="f in flows" :key="f.id" :value="f.id">{{ f.name }}</option></select></div>
        <div class="srow ea-wide">
          <b>{{ t('fk.board.drag') }}<span class="who">{{ t('settings.who.me') }}</span></b>
          <small>{{ t('fk.board.drag.' + P.board.drag + '.hint') }}</small>
          <span class="seg" role="radiogroup" :aria-label="t('fk.board.drag')"><button v-for="v in ['note', 'move']" :key="v" type="button" role="radio" :aria-checked="String(P.board.drag === v)" @click="put('board', { drag: v })">{{ t('fk.board.drag.' + v) }}</button></span>
        </div>
        <div v-if="P.board.drag === 'move' && P.board.cols === 'runden'" class="q-row"><label class="q-l" for="fk-b-to">{{ t('fk.board.to') }}</label>
          <select id="fk-b-to" class="inp" :value="P.board.to" @change="put('board', { to: $event.target.value })"><option value="">{{ t('fk.board.to.none') }}</option><template v-for="f in flows" :key="f.id"><option v-for="s in f.steps" :key="f.id + s.folder" :value="f.id + '/' + s.folder">{{ f.name }} · {{ s.name }}</option></template></select></div>
        <div class="q-row"><label class="q-l" for="fk-b-clear">{{ t('fk.board.clear.label') }}</label><select id="fk-b-clear" class="inp" :value="P.board.clear" @change="put('board', { clear: $event.target.value })"><option v-for="v in ['day', 'start', 'never']" :key="v" :value="v">{{ t('fk.board.clear.' + v) }}</option></select>
          <small class="hintline">{{ t('fk.board.clear.hint') }}</small></div>
      </div>
    </div>

    <div v-else-if="tab === 'anzeige'" class="fks-p">
      <div class="locks">
        <h4>{{ t('ea.fk.timer') }}</h4>
        <div class="srow ea-wide">
          <b>{{ t('fk.view.where') }}<span class="who">{{ t('settings.who.me') }}</span></b>
          <small>{{ t('fk.view.where.' + P.anzeige.where + '.hint') }}</small>
          <span class="seg" role="radiogroup" :aria-label="t('fk.view.where')"><button v-for="v in ['app', 'win']" :key="v" type="button" role="radio" :aria-checked="String(P.anzeige.where === v)" @click="put('anzeige', { where: v })">{{ t('fk.view.where.' + v) }}</button></span>
        </div>
        <div class="srow ea-wide">
          <b>{{ t('fk.view.end') }}<span class="who">{{ t('settings.who.me') }}</span></b>
          <small>{{ t('fk.view.end.' + P.anzeige.end + '.hint') }}</small>
          <span class="seg" role="radiogroup" :aria-label="t('fk.view.end')"><button v-for="v in ['ton', 'modal', 'win']" :key="v" type="button" role="radio" :aria-checked="String(P.anzeige.end === v)" @click="put('anzeige', { end: v })">{{ t('fk.view.end.' + v) }}</button></span>
        </div>
      </div>
      <div class="locks">
        <h4>{{ t('fk.view.more') }}</h4>
        <div v-for="v in ['wait', 'more', 'warn', 'fly']" :key="v" class="srow">
          <b>{{ t('fk.view.' + v) }}</b><small>{{ t('fk.view.' + v + '.hint') }}</small>
          <button class="sw" type="button" role="switch" :aria-checked="String(!!P.anzeige[v])" :aria-label="t('fk.view.' + v)" @click="put('anzeige', { [v]: !P.anzeige[v] })"></button>
        </div>
      </div>
    </div>

    <div v-else class="fks-p">
      <div class="fks-prev" data-trinity="fokus.ring.preview">
        <canvas ref="prevCv" aria-hidden="true"></canvas>
        <div ref="prevA" class="fks-prev-a"><b>16:40</b></div>
        <div class="fks-prev-b">
          <span class="seg"><button type="button" :aria-pressed="String(prev.phase === 'focus')" @click="prev.phase = 'focus'">{{ t('fk.ph.focus') }}</button><button type="button" :aria-pressed="String(prev.phase === 'pause')" @click="prev.phase = 'pause'">{{ t('fk.ph.short') }}</button></span>
          <button class="btn" type="button" :aria-pressed="String(prev.music)" @click="toggleProbe">{{ prev.music ? t('fk.ring.prev.stop') : t('fk.ring.prev.music') }}</button>
          <button class="btn" type="button" @click="flyAgain">{{ t('fk.ring.prev.fly') }}</button>
        </div>
      </div>
      <div class="fks-styles">
        <button v-for="s in ['wolke', 'kranz', 'strahlen', 'atem']" :key="s" type="button" :aria-pressed="String(P.kreis.stil === s)" @click="put('kreis', { stil: s })"><b>{{ t('fk.ring.' + s) }}</b><small>{{ t('fk.ring.' + s + '.hint') }}</small></button>
      </div>
      <label v-for="[k, lo, hi, st] in RING" :key="k" class="fk-fr"><span>{{ t('fk.ring.' + k) }}</span><input type="range" :min="lo" :max="hi" :step="st" :value="P.kreis[k]" @input="ring(k, +$event.target.value)"><output>{{ P.kreis[k] }}</output></label>
      <label v-for="[k, vals] in [['fortschritt', ['punkte', 'bogen', 'aus']], ['farbe', ['tinte', 'akzent', 'ausschlag']], ['pause', ['atem', 'gleich']]]" :key="k" class="fk-fr"><span>{{ t('fk.ring.' + k) }}</span><select class="inp" :value="P.kreis[k]" @change="put('kreis', { [k]: $event.target.value })"><option v-for="v in vals" :key="v" :value="v">{{ t('fk.ring.' + k + '.' + v) }}</option></select></label>
      <p class="hintline">{{ t('fk.ring.hint') }}</p>
    </div>

  </div>
  <p v-else class="tf-empty framed" role="status" aria-busy="true">{{ t('ds.loading') }}</p>`,
};
