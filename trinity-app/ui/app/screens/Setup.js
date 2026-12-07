import { ref, computed, watch, onMounted, onUnmounted } from 'vue';
import { t } from '../core/i18n.js';
import { app, setup, loadCatalogue, useKey } from '../core/store.js';
import { warmFace } from '../core/face.js';
import {
  s3, way, naturalWay, choiceList, pickWay, steps, stepKey, voiceOn, openSetup, choose, move, next, back, enter, chosenAreas,
  addConnection, loadAi, startWork, workToManual, editLink, looseTo, loadDetect, forceWay, kernRow,
  chooseTemplate, fromTemplate, COMMUNITY, ownGit, firmaWay, stimmeReady,
} from '../core/setup3.js';

const conKinds = COMMUNITY ? ['internal', 'community'] : ['internal'];
import { folder, look, checklist, projectArt, explainArt } from '../components/setup/art.js';
import SetupIntro from '../components/setup/SetupIntro.js';
import VoiceStage from '../components/setup/VoiceStage.js';
import SettingsAi from '../components/SettingsAi.js';
import BaselineStocktake from '../components/BaselineStocktake.js';
import PuzzleRules from '../components/PuzzleRules.js';
import { voiceStore, loadVoice } from '../core/voice-cloud.js';
import { speak as sayBrowser, stopSpeaking, canSpeak } from '../core/voice.js';
import VoiceEleven from '../components/VoiceEleven.js';
import { Icon } from '../components/Icon.js';
import DialogShell from '../components/DialogShell.js';

/**
 * Setup v3 (design entwicklung/design/setup-v3.html, flow setup-ablauf.html): the intro, then slides like the
 * explanation — text with what to do on the left, a picture or a list on the right (on narrow screens below).
 * The way comes from the detection (core/setup3.js): set up a project, start a new one, join, update, repair.
 * Back / Next live in the footer (components/FlowFooter.js).
 */
const KIND_NAME = k => t('s3.kind.' + k);
const BRAIN = ['rules', 'rule-templates', 'conventions', 'skills', 'agents', 'agent-roles', 'workflows', 'hooks', 'mcp', 'task-types'];
const MEMORY = ['docs', 'tasks', 'modules', 'assets'];
const OWN = ['look', 'tools', 'pages', 'fokus', 'face'];
const WAYS = ['map', 'make', 'suite', 'no', 'later'];

export default {
  components: { SetupIntro, VoiceStage, SettingsAi, Icon, BaselineStocktake, PuzzleRules, DialogShell, VoiceEleven },
  setup() {
    const key = computed(stepKey);
    const running = computed(() => s3.run.active || s3.run.items.length > 0);
    const d = computed(() => s3.detect);
    const state = computed(() => d.value?.state || '');
    // a way chosen by hand (s3.force, e.g. „Setup noch einmal durchlaufen“ on a set-up project) counts too: the intro plays
    const setupWay = computed(() => ['existing', 'new', 'choose'].includes(way()) && (!!s3.force || !['neu', 'alt', 'kaputt', 'drin'].includes(state.value)));
    // the intro: on opening for a setup — also on a set-up project („drin“: opened on purpose, to run it again);
    // not for join, update, repair. Once it shows it plays to the end: the detection answers after ~1 s and
    // must not cut it off
    const introFits = computed(() => setupWay.value || way() === 'done');
    const introSeen = ref(false);
    const showIntro = computed(() => s3.intro && !running.value && (introSeen.value || introFits.value));
    watch(showIntro, v => { if (v) introSeen.value = true; s3.introOn = v; }, { immediate: true });
    onUnmounted(() => { s3.introOn = false; });
    onMounted(openSetup);
    // Trinity erwacht right after the first setup (TrinityAwake): her face is fetched now, so it starts without a wait
    onMounted(() => { if (!app.tourAsked) warmFace(); });
    watch(key, k => enter(k));

    // ── texts per step ──
    // the first slide's eyebrow says where one is in the whole; the others name their step
    const eb = k => (k === 'detect' ? t('abl.phase.detect') : t('s3.' + k + '.eb')), h = k => t('s3.' + k + '.h');
    const text = computed(() => {
      const k = key.value;
      if (k === 'detect') return t(setupWay.value ? 's3.detect.p.setup' : 's3.detect.p.other');
      return t('s3.' + k + '.p');
    });

    // ── detection ──
    const rowLabel = r => r.id === 'ai' ? (r.info || t('s3.row.ai.none')) : t('s3.row.' + r.id);
    const rowInfo = r => {
      if (r.id === 'ai') return r.count ? t('s3.row.ai.count', { n: r.count }) : '';
      if (r.id.startsWith('asst.')) return t('s3.row.asst.' + r.state, { how: r.info === 'vscode' ? 'VS Code' : 'CLI' });
      if (r.id === 'code') return r.state === 'ok' ? t('s3.row.code.ok', { n: r.info }) : t('s3.row.code.no');
      if (r.id === 'git' && r.state === 'warn') return t('s3.row.git.above', { dir: r.info });
      if (r.id === 'gitUser') return r.info || t('s3.row.gitUser.none');
      if (r.id === 'team') return r.state === 'no' ? t('s3.row.team.none') : t('s3.row.team.' + r.state, { n: r.info });
      if (r.id === 'layout' || r.id === 'above') return r.info;
      return t('s3.row.state.' + r.state);
    };
    const MARK = { ok: '✓', no: '–', warn: '!' };
    const firstChecks = computed(() => (d.value?.checks || []).filter(g => !setupWay.value || ['trinity', 'user', 'assistants'].includes(g.group)));
    const folderChecks = computed(() => (d.value?.checks || []).filter(g => ['aiFiles', 'project'].includes(g.group)));
    const choices = computed(choiceList);
    const altWays = computed(() => ['existing', 'new', 'join'].filter(w => w !== naturalWay()));

    // ── pictures ──
    const art = computed(() => {
      const k = key.value, f = d.value?.facts || {};
      if (k === 'mode') return s3.mode === 'ki' ? checklist(t('s3.mode.art.ki'), [t('s3.art.desc'), t('s3.art.link'), t('s3.art.areas'), t('s3.art.std')])
        : look(d.value?.hostName || '', (f.aiFiles || []).slice(0, 4).map(a => [a.dir ? 'folder' : 'file', a.rel, t('s3.art.found'), 1]));
      if (k === 'scope') return folder(d.value?.hostName || '', [['folder', 'docs', t('s3.scope.read'), { acc: true, cls: 'a-slide', d: .2 }], ['file', 'CLAUDE.md', t('s3.scope.read'), { acc: true, cls: 'a-slide', d: .4 }], ['folder', 'src', s3.scope === 'code' ? t('s3.scope.read') : t('s3.scope.names'), { acc: s3.scope === 'code', cls: 'a-slide', d: .6 }], ['file', '.env', t('s3.scope.never'), { cls: 's3-dim' }], ['folder', 'node_modules', t('s3.scope.never'), { cls: 's3-dim' }]]);
      if (k === 'project') return projectArt(s3.name, s3.desc);
      if (k === 'explain') {
        const files = way() === 'new' ? [] : explainFiles(f.aiFiles || []);
        return explainArt({ files, slots: ['rules', 'skills', 'agents', 'mcp', 'docs', 'project', 'tasks'].map(x => x === 'project' ? t('s3.explain.project') : KIND_NAME(x)), brain: 'Brain', memory: 'Memory', brainNote: t('s3.explain.brainNote'), memoryNote: t('s3.explain.memoryNote'), linked: t('s3.link.linked'), missing: t('s3.link.missing'), created: t('s3.link.created'), stay: t('s3.explain.stay'), yours: way() === 'new' ? t('s3.explain.empty') : t('s3.explain.yours'), empty: way() === 'new' });
      }
      if (k === 'git') return folder(d.value?.hostName || '', s3.git ? [['folder', '.git', t('s3.art.new'), { acc: true, cls: 'a-slide', d: .3 }]] : [['folder', t('s3.git.none'), '', { cls: 's3-dim' }]]);
      // the two catalogues: connected in the accent, not connected faint — the state's words are on the left
      if (k === 'connect') return folder(t('s3.connect.eb'), conKinds.map((x, i) => ['folder', x === 'internal' ? 'trinity-internal' : 'trinity-community', '', { acc: conOf(x).status === 'ok', cls: conOf(x).status === 'ok' ? 'a-slide' : 'a-slide s3-dim', d: .2 + i * .2 }]));
      if (k === 'sum') return folder(d.value?.hostName || '', [['folder', 'trinity-workbench', t('s3.art.new'), { acc: true, cls: 'a-slide', d: .3 }], ['file', 'map.json', t('s3.sum.map'), { acc: true, cls: 'a-slide', d: .6 }], ...kernWrites.value.slice(0, 7).map((w, i) => [w.path.endsWith('/') ? 'folder' : 'file', w.path.replace(/[/]$/, ''), t('s3.sum.w.' + w.how), { cls: 'a-slide', d: .9 + i * .15 }]), ['folder', t('s3.sum.std'), String(Object.values(s3.way).filter(w => w === 'make').length), { acc: true, cls: 'a-slide', d: 1.2 }], ...(way() === 'new' && s3.git && !ownGit() ? [['folder', '.git', t('s3.art.new'), { acc: true, cls: 'a-slide', d: 1.5 }]] : [])], { y: 14 });
      if (k === 'overview') return checklist(app.server?.config?.projectName || d.value?.hostName || '', [t('s3.overview.team', { n: f.teamSize || 0 }), t('s3.overview.areas', { n: (app.server?.config?.areas || []).length }), t('s3.overview.asst', { n: (f.assistants || []).filter(a => a.found).length })]);
      if (k === 'me') return look('trinity-memory/team', [['file', slug(s3.me.name || s3.me.email) + '.md', t('s3.art.new'), 1]]);
      if (k === 'mine') return checklist('~/.trinity', [t('s3.mine.look'), t('s3.mine.lang'), t('s3.mine.ai')]);
      if (k === 'update') return checklist(t('s3.update.eb'), [t('s3.update.a1'), t('s3.update.a2'), t('s3.update.a3')]);
      if (k === 'repair') return folder(d.value?.hostName || '', [['file', 'trinity.config.json', t('s3.art.new'), { acc: true, cls: 'a-slide', d: .3 }], ['file', 'config.json', t('s3.art.new'), { acc: true, cls: 'a-slide', d: .6 }], ['folder', 'trinity-brain', t('s3.repair.keep')], ['folder', 'trinity-memory', t('s3.repair.keep')]]);
      return null;
    });
    const slug = s => String(s || 'ich').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'ich';
    // what is linked: from the map the next slide („Verknüpfen“) shows, so both slides say the same; without a map
    // yet (the KI way before its analysis) from the detection's AI files
    function explainFiles(ai) {
      const slot = { rules: 0, skills: 1, agents: 2, mcp: 3, docs: 4, tasks: 6 };
      const m = s3.map && s3.map.puzzles;
      if (m) {
        const label = r => { const p = String(r).replace(/^projekt:/, ''); const i = p.indexOf('*'); return i < 0 ? p : p.slice(0, i) || p; };
        return Object.entries(slot).flatMap(([k, i]) => {
          const e = m[k]; if (!e) return [];
          const refs = [...(e.part || []).map(x => x.file), ...(e.read || [])].filter(r => String(r).startsWith('projekt:'));
          return refs.length ? [[label(refs[0]), i]] : [];
        }).slice(0, 5);
      }
      return ai.filter(a => slot[a.kind] !== undefined).slice(0, 5).map(a => [a.rel, slot[a.kind]]);
    }
    // the detection's rows of a group; rows with the same state and the same answer become one line
    // („Konfiguration, trinity-brain, … · vorhanden“), so the list fits a laptop without scrolling
    function ckRows(g) {
      const out = [];
      for (const r of g.rows) {
        const label = rowLabel(r), info = rowInfo(r), same = out.find(o => o.state === r.state && o.info === info && r.state !== 'warn');
        if (same) same.label += ', ' + label; else out.push({ state: r.state, label, info });
      }
      return out;
    }
    const panelKeys = ['detect', 'vorlage', 'kiconf', 'work', 'folder', 'link', 'areas', 'internal', 'community', 'basis', 'pack', 'kern', 'rules', 'stimme'];
    // Setup-Vorlage: what the setup takes from it, row by row (aus Vorlage · fragt neu)
    const tplRows = computed(() => {
      const L = s3.tpl.loaded;
      if (!L) return [];
      const s = L.summary || {}, k = L.item.kinds || {};
      const kinds = Object.entries(k).map(([kind, n]) => `${n} ${t('pfs.kind.' + kind)}`).join(', ');
      const rows = [
        ['name', '', false], ['desc', '', false],
        ['areas', s.areas && s.areas.length ? s.areas.join(', ') : '', !!(s.areas && s.areas.length)],
        ['map', s.map ? t('pfs.tpl.a.map.n', { n: s.map }) : '', !!s.map],
        ['parts', kinds, !!kinds],
        ['basis', s.basis ? t('pfs.tpl.a.basis.n', { n: s.basis }) : '', !!s.basis],
        ['kern', s.kernOff !== null && s.kernOff !== undefined ? t('pfs.tpl.a.kern.n', { n: s.kernOff }) : '', s.kernOff !== null && s.kernOff !== undefined],
        ['rules', s.rules ? t('pfs.tpl.a.rules.n', { n: s.rules }) : '', !!s.rules],
        ['assets', s.assets ? t('pfs.tpl.a.assets.n', { n: s.assets }) : '', !!s.assets],
        ['language', s.language || '', !!s.language],
        ['ai', '', false],
      ];
      return rows.map(([id, info, from]) => ({ id, info: info || t('s3.vorlage.r.' + id + '.d'), from }));
    });
    const tplFile = e => { const f = e.target.files && e.target.files[0]; if (f) chooseTemplate({ file: f }); e.target.value = ''; };
    // trinity-core: what goes into the project's own files (engine/lib/core.js writes), counted for the slide and the summary
    const kernWrites = computed(() => (s3.kern && s3.kern.writes) || []);
    const kernCount = how => kernWrites.value.filter(w => w.how === how).length;
    // the connect step: a failed connection shows what went wrong where the picture is (the left side stays short)
    const hasPanel = computed(() => panelKeys.includes(key.value) || (key.value === 'connect' && conOf(conTab.value).status === 'fail'));

    // ── KI-Konfiguration ──
    const conns = computed(() => s3.ai?.connections || []);
    // OpenAI is always in the list and chosen: its Realtime model is the voice (setup/ai/voice.json realtime.model);
    // without a connection yet the row is there all the same and opens the editor for the key
    const openaiTpl = computed(() => (s3.ai?.templates || []).find(tp => tp.template === 'openai') || null);
    const openaiConn = computed(() => openaiTpl.value && conns.value.find(c => c.via === openaiTpl.value.via && (c.url || '') === (openaiTpl.value.url || '')) || null);
    const rtModel = computed(() => (voiceStore.settings.realtime || {}).model || ((voiceStore.choices || {}).realtimeModels || [])[0] || '');
    watch(openaiConn, c => { if (c && s3.conns[c.id] === undefined) s3.conns[c.id] = true; }, { immediate: true });
    onMounted(() => { if (!voiceStore.ready) loadVoice(); });
    const addable = computed(() => {
      const have = new Set(conns.value.map(c => c.via + '|' + (c.url || '') + '|' + (c.command || '')));
      const found = new Set((s3.ai?.assistants || []).filter(a => a.found).map(a => a.id));
      return (s3.ai?.templates || []).filter(tp => tp.template !== 'openai' && !have.has(tp.via + '|' + (tp.url || '') + '|' + (tp.command || ''))).map(tp => ({ ...tp, found: ['copilot', 'claude', 'ollama'].includes(tp.template) ? found.has(tp.template) : false }));
    });
    // a connection is added or changed in the editor of Einstellungen › KI (key, model, the chat's models)
    const aiEdit = ref(null);
    const aiEditTitle = computed(() => {
      const e = aiEdit.value;
      if (!e) return '';
      const c = e.id && conns.value.find(x => x.id === e.id);
      if (c) return c.name;
      const tp = e.template && (s3.ai?.templates || []).find(x => x.template === e.template);
      return tp && tp.name ? t('ai.add.named', { name: tp.name }) : t('ai.add');
    });
    async function aiSaved(id) {
      if (id) { s3.conns[id] = true; if (!s3.analyst) s3.analyst = id; }
      s3.ai = null;
      await loadAi();
      // a new OpenAI connection can speak: the step „Trinity eine Stimme geben“ sees it
      await loadVoice();
    }

    // ── Trinity eine Stimme geben ──
    const STIMME = ['browser', 'openai', 'elevenlabs'];
    // OpenAI: the connection that speaks (the chosen one, else the first that can) and its voice
    const openaiSpeaker = computed(() => {
      const a = voiceStore.audio || [], sp = voiceStore.settings.speak || {};
      const id = a.includes(sp.via) ? sp.via : a[0];
      return id ? { name: (voiceStore.conns.find(c => c.id === id) || {}).name || id, voice: sp.voice || '' } : null;
    });
    const pickStimme = p => { if (p.model) s3.stimme.model = p.model; else Object.assign(s3.stimme, { voice: p.voice, name: p.name || '' }); };
    // the browser's voice, to listen to: free, on this computer
    const browserTrying = ref(false);
    function tryBrowser() {
      if (browserTrying.value) { stopSpeaking(); browserTrying.value = false; return; }
      browserTrying.value = true;
      sayBrowser(t('vo.sample'), { onEnd: () => { browserTrying.value = false; } });
    }
    watch(() => s3.stimme.way, () => { if (browserTrying.value) { stopSpeaking(); browserTrying.value = false; } });
    onUnmounted(() => { if (browserTrying.value) stopSpeaking(); });
    const cliOnly = computed(() => (s3.ai?.assistants || []).filter(a => a.found && ['claude', 'codex', 'gemini'].includes(a.id)));

    // ── the live analysis ──
    const counts = computed(() => {
      const n = k => s3.work.lines.filter(l => l.type === k).length;
      return { read: n('read'), find: n('find'), unsure: s3.work.lines.filter(l => l.type === 'find' && !l.sure).length, area: n('area'), std: n('std') };
    });
    const logEl = ref(null);
    watch(() => s3.work.lines.length, () => requestAnimationFrame(() => { if (logEl.value) logEl.value.scrollTop = logEl.value.scrollHeight; }));
    const lineText = l => l.type === 'read' ? l.path : l.type === 'find' ? KIND_NAME(l.kind) : l.type === 'area' ? areaName(l.id) : l.type === 'std' ? stdName(l.id) : l.type === 'desc' ? l.name : '';
    const lineDetail = l => l.type === 'find' ? `← ${l.path}${l.why ? ' · ' + l.why : ''}` : l.why || (l.type === 'desc' ? l.sentence : '');

    // ── link ──
    const kindRow = id => {
      const e = s3.map?.puzzles?.[id] || {};
      const links = [...(e.read || []), ...(e.part || []).map(p => p.file)].map(r => r.replace(/^(projekt|trinity):/, ''));
      const unsure = s3.mode === 'ki' && (s3.analysis?.finds || []).some(f => f.kind === id && !f.sure);
      const why = s3.mode === 'ki' ? ((s3.analysis?.finds || []).find(f => f.kind === id && !f.sure) || {}).why : '';
      return { id, links, state: unsure ? 'chk' : links.length ? 'ok' : 'miss', write: (e.write || '').replace(/^(projekt|trinity):/, ''), why };
    };
    const linkCounts = computed(() => {
      const rows = [...BRAIN, ...MEMORY].map(kindRow);
      return { ok: rows.filter(r => r.state === 'ok').length, chk: rows.filter(r => r.state === 'chk').length, miss: rows.filter(r => r.state === 'miss').length };
    });
    const editAdd = ref(''), editWrite = ref('');
    const openEdit = id => { s3.editing = s3.editing === id ? '' : id; editAdd.value = ''; editWrite.value = kindRow(id).write; };
    const saveEdit = id => { editLink(id, { add: editAdd.value, write: editWrite.value !== kindRow(id).write ? editWrite.value : '' }); s3.editing = ''; };
    const ownAdd = ref('look'), ownShown = ref([]);
    const addOwn = () => { if (!ownShown.value.includes(ownAdd.value)) ownShown.value.push(ownAdd.value); openEdit(ownAdd.value); };
    const looseKind = ref({});

    // ── areas ──
    const q = ref('');
    const groups = computed(() => {
      const f = q.value.trim().toLowerCase();
      return (s3.areaList?.groups || []).map(g => ({ ...g, areas: g.areas.filter(a => !f || (g.name + ' ' + a.name + ' ' + a.id).toLowerCase().includes(f)) })).filter(g => g.areas.length);
    });
    // the groups under their domains (software, media, …); a catalogue's own group under its own heading
    const domainGroups = computed(() => {
      const ds = [...(s3.areaList?.domains || []), { id: 'catalogue', name: 'trinity-internal' }];
      return ds.map(d => ({ ...d, groups: groups.value.filter(g => (g.domain || 'software') === d.id) })).filter(d => d.groups.length);
    });
    const chosenIn = g => g.areas.filter(a => s3.areas[a.id]).length;
    // „Entdecken“: the community catalogue's areas (once one is connected), searched with the same field
    const discover = ref(false);
    const communityAreas = computed(() => { const f = q.value.trim().toLowerCase(); return (s3.areaList?.community || []).filter(a => !f || (a.name + ' ' + a.id).toLowerCase().includes(f)); });
    function toConnect() { discover.value = false; conTab.value = 'community'; app.slideDir = '-18px'; s3.step = steps().indexOf('connect'); }
    const areaName = id => { for (const g of [...(s3.areaList?.groups || []), { areas: s3.areaList?.community || [] }]) { const a = g.areas.find(x => x.id === id); if (a) return a.name; } return id; };
    const areaWhy = id => s3.mode === 'ki' ? ((s3.analysis?.areas || []).find(a => a.id === id) || {}).why || s3.hints[id] : s3.hints[id];

    // ── offers, standards ──
    const offerGroups = src => (s3.offers[src]?.groups || []);
    const offerCount = src => offerGroups(src).reduce((n, g) => n + g.offers.length, 0);
    const picked = src => offerGroups(src).reduce((n, g) => n + g.offers.filter(o => s3.pick[o.id]).length, 0);
    // „Passt zu deinen Bereichen“: per chosen area what fits it, then what fits only its theme (engine/lib/setup-puzzles.js)
    const groupNameOf = id => { const g = (s3.areaList?.groups || []).find(x => (x.areas || []).some(a => a.id === id)); return g ? g.name : ''; };
    const puzItems = src => s3.puzzles?.[src]?.items || [];
    const puzGroups = src => {
      const out = [];
      for (const o of puzItems(src)) {
        const key = o.fit === 'area' ? 'a:' + o.area : 'g:' + (groupNameOf(o.area) || o.why);
        let g = out.find(x => x.key === key);
        if (!g) out.push(g = { key, title: o.fit === 'area' ? areaName(o.area) : t('s3.puz.group', { name: groupNameOf(o.area) || o.why }), items: [] });
        g.items.push(o);
      }
      return out;
    };
    const puzKind = k => (k === 'suites' ? t('s3.puz.suite') : t('pic.kind.' + k));
    // the company's projects: the address without https:// reads shorter
    const repoShort = r => String(r || '').replace(/^https?:\/\//, '');
    const stdName = id => ((s3.basis || []).find(s => s.id === id) || {}).name || id;
    const gaps = computed(() => (s3.basis || []).filter(s => s.state === 'missing'));
    const wayCount = w => gaps.value.filter(s => s3.way[s.id] === w).length;
    const catalogOn = computed(() => !!s3.offers.internal?.connected || setup.catalog.status === 'ok');
    const waysFor = s => WAYS.filter(w => (w !== 'map' || s.status === 'else') && (w !== 'no' || s.level !== 'must') && (w !== 'make' || s.canMake) && (w !== 'suite' || (s3.suites[s.id] || []).length > 0));
    // Aus Suite: the first suite is the one chosen until another is picked
    const setWay = (s, w) => { s3.way[s.id] = w; if (w === 'suite' && !s3.suitePick[s.id]) s3.suitePick[s.id] = s3.suites[s.id][0].id; };
    // Baseline: per cent now and after the chosen ways (the same count as the card in the Übersicht)
    const blBase = computed(() => (s3.basis || []).filter(s => s.status !== 'no' && s3.way[s.id] !== 'no'));
    const blPct = after => { const b = blBase.value; if (!b.length) return 100; const ok = b.filter(s => s.status === 'ok' || (after && (s3.way[s.id] === 'map' || (s3.way[s.id] === 'make' && s.makes === 'ok')))).length; return Math.round(100 * ok / b.length); };
    const blW = computed(() => { const b = blBase.value, n = Math.max(1, b.length); const c = k => b.filter(s => k.includes(s.status)).length; return { ok: 100 * c(['ok']) / n, thin: 100 * c(['thin', 'else']) / n, miss: 100 * c(['missing']) / n }; });
    const allLater = () => { for (const s of gaps.value) s3.way[s.id] = 'later'; };

    // ── connect (the company catalogue, as before) ──
    const editUrl = ref(false), key2 = ref(''), signingIn = ref(false);
    async function signIn() { signingIn.value = true; await loadCatalogue({ refresh: true }); signingIn.value = false; s3.areaList = null; }
    async function applyUrl() { editUrl.value = false; await loadCatalogue({ repo: setup.platform, refresh: true }); s3.areaList = null; }
    // the connect step: Firmenkatalog or Community, the form below follows the choice; the address is the project's own
    const conTab = ref('internal');
    const conOf = k => (k === 'internal' ? setup.catalog : setup.commCat);
    const conUrl = computed({ get: () => (conTab.value === 'internal' ? setup.platform : setup.community) || '', set: v => { if (conTab.value === 'internal') setup.platform = v; else setup.community = v; } });
    const conState = k => { const c = conOf(k); return c.status === 'ok' ? t('s3.connect.on') : c.status === 'loading' ? t('s3.loading') : c.status === 'fail' ? t('s3.connect.failed') : t('s3.connect.off'); };
    async function connect(k) {
      const url = (k === 'internal' ? setup.platform : setup.community) || '';
      if (!url.trim()) return;
      await loadCatalogue({ repo: url.trim(), refresh: true, kind: k });
      s3.areaList = null; s3.offers = { internal: null, community: null };
    }
    async function sendKey() { if (key2.value.trim().length > 8) { await useKey(key2.value.trim()); key2.value = ''; s3.areaList = null; } }

    // ── the run's end ──
    const runTitle = computed(() => (s3.run.done ? t('abl.done.' + s3.run.kind + '.h') : t('s3.run.h')));
    const doneText = computed(() => {
      const name = s3.name.trim() || app.server?.config?.projectName || d.value?.hostName || '';
      const base = t('abl.done.' + s3.run.kind + '.p', { name });
      if (s3.run.kind !== 'setup' || !s3.kern) return base;
      const on = (s3.kern.groups || []).reduce((n, g) => n + (g.on || 0), 0);
      return base + ' ' + t('abl.done.kern', { on, add: kernCount('new'), mod: kernCount('change') });
    });

    // ── voice ──
    const voiceLive = computed(() => {
      if (key.value !== 'work') return null;
      const lines = s3.work.lines, last = lines[lines.length - 1];
      const said = [...lines].reverse().find(l => l.type === 'find' && !l.sure);
      return { state: s3.work.done ? 'done' : 'work', said: said ? t('s3.voice.unsure', { file: said.path, kind: KIND_NAME(said.kind) }) : t('s3.v.work'), heard: '', doing: last && last.type === 'read' ? t('s3.work.reads', { file: last.path }) : '' };
    });
    // ── the voice setup's autopilot: one „Darf ich?“ (on the scope step), then Trinity goes through the steps herself.
    // She says what she has done, asks only where she is unsure (files) and once at the end before setting up.
    //   null: the step's own question · '': passed in silence · a text: said, then on (STATEMENT) or a question
    // her voice needs the screen (a key, samples): passed by voice she keeps the one she has
    const SILENT = ['explain', 'connect', 'internal', 'community', 'basis', 'stimme'];
    const STATEMENT = ['project', 'areas'];
    const unsure = computed(() => (s3.analysis?.finds || []).filter(f => !f.sure));
    const autoQuestion = computed(() => {
      const k = key.value;
      if (k === 'scope' && s3.voice) return t('s3.auto.permit', { dir: d.value?.hostName || '' });
      if (!s3.auto) return null;
      if (SILENT.includes(k)) return '';
      if (k === 'project') return s3.name.trim() && s3.desc.trim() ? t('s3.auto.project', { name: s3.name.trim(), desc: s3.desc.trim() }) : null;
      if (k === 'link') return unsure.value.length ? t('s3.auto.unsure', { n: unsure.value.length, list: unsure.value.slice(0, 3).map(f => t('s3.auto.item', { file: f.path, kind: KIND_NAME(f.kind) })).join(', ') }) : t('s3.auto.linked');
      if (k === 'areas') return t('s3.auto.areas', { n: chosenAreas().length });
      if (k === 'sum') return t('s3.auto.sum');
      return null;
    });
    const voiceQuestion = computed(() => autoQuestion.value ?? t('s3.v.' + key.value));
    // on once per step: a text that changes while she speaks (the areas once loaded) must not skip a step
    let wentFrom = '';
    const goOn = () => {
      const k = key.value;
      if (wentFrom === k) return;
      wentFrom = k;
      setTimeout(() => { if (s3.auto && voiceOn() && key.value === k) next(); }, 400);
    };
    // a silent step: on at once
    watch(key, k => { wentFrom = ''; if (s3.auto && SILENT.includes(k)) goOn(); });
    function onSpoken() {
      const k = key.value;
      if (!s3.auto) return;
      if (STATEMENT.includes(k) && autoQuestion.value) goOn();
      if (k === 'link' && !unsure.value.length) goOn();
    }
    // the analysis is done: on to what it found
    watch(() => s3.work.done, done => { if (done && s3.auto && key.value === 'work') setTimeout(() => { if (s3.auto && key.value === 'work') next(); }, 1500); });

    function onAnswer({ text: said, action }) {
      const k = key.value;
      // the permission: yes → she reads names and AI files (never secrets) and goes on by herself; no → the screen
      if (k === 'scope' && s3.voice) {
        if (action === 'next') { s3.scope = 'names'; s3.auto = true; return next(); }
        if (action === 'later') { s3.voice = false; return; }
      }
      // unsure files: yes keeps her guess, later leaves them to be checked — either way on
      if (k === 'link' && s3.auto && (action === 'next' || action === 'later')) return next();
      if (k === 'project' && !action) { if (!s3.desc.trim()) s3.desc = said; else s3.long = (s3.long ? s3.long + '\n' : '') + said; return; }
      if (k === 'me' && !action) { s3.me.name = said; return; }
      if (action === 'back') return back();
      if (k === 'basis' && action === 'later') { allLater(); return next(); }
      if (action === 'next' || action === 'later') return next();
    }

    return {
      app, setup, s3, t, key, running, d, state, setupWay, showIntro, ckRows, eb, h, text, rowLabel, rowInfo, MARK, firstChecks, folderChecks, choices, altWays, choose, forceWay, pickWay, runTitle, doneText, aiEditTitle,
      art, hasPanel, conns, addable, cliOnly, addConnection, aiEdit, aiSaved, openaiTpl, openaiConn, rtModel, counts, logEl, lineText, lineDetail, startWork, workToManual,
      BRAIN, MEMORY, OWN, kindRow, linkCounts, editAdd, editWrite, openEdit, saveEdit, ownAdd, ownShown, addOwn, KIND_NAME, looseKind, looseTo,
      q, groups, domainGroups, chosenIn, discover, communityAreas, toConnect, areaName, areaWhy, chosenAreas, offerGroups, offerCount, picked, puzItems, puzGroups, puzKind, repoShort, firmaWay, gaps, wayCount, waysFor, setWay, allLater, blPct, blW, catalogOn,
      kernRow, kernWrites, kernCount, tplRows, tplFile, chooseTemplate, fromTemplate,
      STIMME, stimmeReady, openaiSpeaker, pickStimme, browserTrying, tryBrowser, browserSpeaks: canSpeak(), voiceStore,
      editUrl, key2, signingIn, signIn, applyUrl, sendKey, COMMUNITY, conKinds, conTab, conOf, conUrl, conState, connect, voiceOn, voiceLive, onAnswer, onSpoken, voiceQuestion, move, loadDetect, steps, way,
    };
  },
  template: `
  <section class="screen s3">
    <SetupIntro v-if="showIntro" @close="s3.intro = false" />
    <DialogShell v-if="aiEdit" :title="aiEditTitle" size="md" @close="aiEdit = null">
      <SettingsAi :start="aiEdit" @close="aiEdit = null" @saved="aiSaved" />
    </DialogShell>

    <VoiceStage v-if="voiceOn()" :step="key" :eyebrow="eb(key)" :title="h(key)" :question="voiceQuestion" :live="voiceLive" @answer="onAnswer" @spoken="onSpoken" @screen="s3.voice = false" />

    <div v-else class="frame concept s3-frame" :style="{ '--dir': app.slideDir }">
      <div v-if="running" class="working stack enter">
        <div class="eyebrow">{{ t('s3.run.eb') }}</div>
        <h3 class="slide-h">{{ runTitle }}</h3>
        <p v-if="s3.run.done" class="slide-p abl-done">{{ doneText }}</p>
        <ul><li v-for="i in s3.run.items" :key="i.id" :class="i.status">{{ t(i.key) }}</li></ul>
        <div v-if="s3.run.error" class="err" role="alert"><b>{{ s3.run.error.cause || t('setup.run.error') }}</b><span v-if="s3.run.error.fix || s3.run.log">{{ s3.run.error.fix || t('abl.run.fix') }}</span></div>
        <details v-if="s3.run.error && s3.run.log" class="more"><summary>{{ t('setup.run.log') }}</summary><pre class="log">{{ s3.run.log }}</pre></details>
      </div>

      <Transition v-else name="sl" mode="out-in">
      <div class="slide" :key="key + s3.mode">
        <div class="ill-wrap" :class="{ 's3-panelwrap': hasPanel }">

          <!-- Erkennung: what Trinity checked, without AI -->
          <div v-if="key === 'detect'" class="s3-panel">
            <p v-if="!d && s3.detectBusy" class="tf-empty">{{ t('ds.loading') }}</p>
            <div v-else-if="!d && s3.detectError" class="err" role="alert"><b>{{ t('abl.detect.fail') }}</b><span>{{ t('abl.detect.fix') }}</span></div>
            <!-- Firma fragen: the company has this project (pull), or projects to fetch into this folder (clone) -->
            <div v-if="firmaWay()" class="s3-ck-g">
              <b>{{ t('s3.firma.group') }}</b>
              <div v-if="firmaWay() === 'pull'" class="s3-ck ok"><span class="s3-ck-m">✓</span><span class="s3-ck-l">{{ s3.firma.match.name }}</span><span class="s3-ck-d">{{ repoShort(s3.firma.match.repo) }}</span></div>
              <template v-else-if="s3.choice === 'holen'">
                <div v-for="p in s3.firma.projects" :key="p.id" class="s3-of">
                  <button class="chip" type="button" role="radio" :aria-checked="String(s3.firmaPick === p.id)" @click="s3.firmaPick = p.id"><span class="cb-s"></span>{{ p.name }}</button>
                  <span class="s3-of-d">{{ p.sentence || repoShort(p.repo) }}</span>
                  <span class="s3-lvl">{{ p.host }}</span>
                </div>
              </template>
              <div v-else class="s3-ck ok"><span class="s3-ck-m">✓</span><span class="s3-ck-l">trinity-internal</span><span class="s3-ck-d">{{ t('s3.firma.count', { n: s3.firma.projects.length }) }}</span></div>
            </div>
            <template v-if="!(firmaWay() === 'clone' && s3.choice === 'holen')">
            <div v-for="g in firstChecks" :key="g.group" class="s3-ck-g">
              <b>{{ t('s3.group.' + g.group) }}</b>
              <div v-for="(r, i) in ckRows(g)" :key="g.group + i" class="s3-ck" :class="r.state"><span class="s3-ck-m" :aria-label="t('s3.row.state.' + r.state)">{{ MARK[r.state] }}</span><span class="s3-ck-l">{{ r.label }}</span><span class="s3-ck-d">{{ r.info }}</span></div>
            </div>
            </template>
          </div>

          <!-- Ordner-Analyse ohne KI: the file rules -->
          <div v-else-if="key === 'folder'" class="s3-panel">
            <div v-for="g in folderChecks" :key="g.group" class="s3-ck-g">
              <b>{{ t('s3.group.' + g.group) }}</b>
              <div v-for="(r, i) in g.rows" :key="g.group + i" class="s3-ck" :class="r.state"><span class="s3-ck-m">{{ MARK[r.state] }}</span><span class="s3-ck-l">{{ rowLabel(r) }}</span><span class="s3-ck-d">{{ rowInfo(r) }}</span></div>
            </div>
          </div>

          <!-- KI-Konfiguration: every assistant, not only one -->
          <div v-else-if="key === 'connect'" class="s3-panel">
            <div class="s3-top"><b>{{ t(conTab === 'internal' ? 's3.connect.cat' : 's3.connect.com') }}</b><span class="hintline">{{ conState(conTab) }}</span></div>
            <div v-if="conOf(conTab).error" class="err" role="alert"><b>{{ conOf(conTab).error.cause }}</b><span v-if="conOf(conTab).error.fix">{{ conOf(conTab).error.fix }}</span></div>
            <pre v-if="conOf(conTab).error?.tail" class="log s3-conlog">{{ conOf(conTab).error.tail }}</pre>
          </div>

          <div v-else-if="key === 'kiconf'" class="s3-panel">
            <div class="s3-top"><b>{{ t('s3.kiconf.list') }}</b><span class="hintline">{{ t('s3.kiconf.chosen', { n: Object.values(s3.conns).filter(Boolean).length }) }}</span></div>
            <div v-if="!s3.ai" class="hintline">{{ t('s3.loading') }}</div>
            <div v-if="openaiTpl && !openaiConn" class="s3-row">
              <div class="s3-row-h">
                <button class="chip" type="button" role="checkbox" aria-checked="true" @click="aiEdit = { template: 'openai' }"><span class="cb-s"></span>{{ openaiTpl.name }}</button>
                <span class="badge chk">{{ t('s3.kiconf.keyMissing') }}</span>
              </div>
              <div class="hintline">{{ t('s3.kiconf.rt', { model: rtModel }) }} · <button class="link" type="button" @click="aiEdit = { template: 'openai' }">{{ t('s3.kiconf.keyPut') }}</button></div>
            </div>
            <div v-for="c in conns" :key="c.id" class="s3-row">
              <div class="s3-row-h">
                <button class="chip" type="button" role="checkbox" :aria-checked="String(!!s3.conns[c.id])" @click="s3.conns[c.id] = !s3.conns[c.id]"><span class="cb-s"></span>{{ c.name }}</button>
                <!-- model and „Bearbeiten“ on the same line: the list fits a laptop -->
                <span class="hintline s3-row-m">{{ c.model || c.via }}<template v-if="openaiConn && c.id === openaiConn.id"> · {{ t('s3.kiconf.rt', { model: rtModel }) }}</template> · <button class="link" type="button" @click="aiEdit = { id: c.id }">{{ t('s3.kiconf.edit') }}</button></span>
                <span class="badge" :class="['missing', 'error'].includes(c.state?.status) ? 'chk' : 'ok'">{{ t('s3.kiconf.state.' + (['missing', 'error'].includes(c.state?.status) ? 'off' : 'on')) }}</span>
              </div>
            </div>
            <!-- more connections: one row of small buttons (each opens the editor), so the list fits a laptop -->
            <div class="s3-row">
              <div class="s3-row-h"><b>{{ t('s3.kiconf.more') }}</b></div>
              <div class="s3-adds">
                <button v-for="tp in addable" :key="tp.template" class="chip" type="button" :title="t('s3.kiconf.tpl.' + (tp.access || 'endpoint'))" @click="aiEdit = { template: tp.template }">+ {{ tp.name || t('ai.tpl.' + tp.template) }}<small v-if="tp.found" class="s3-found">{{ t('s3.kiconf.found') }}</small></button>
                <button class="chip" type="button" :title="t('s3.kiconf.other.d')" @click="aiEdit = { template: '' }">+ {{ t('s3.kiconf.other') }}</button>
              </div>
            </div>
            <div v-if="cliOnly.length" class="s3-row"><div class="hintline"><b>{{ cliOnly.map(a => t('s3.asst.' + a.id)).join(', ') }}</b> · {{ t('s3.kiconf.found') }} · {{ t('s3.kiconf.cliOnly') }}</div></div>
            <div v-if="conns.some(c => s3.conns[c.id])" class="s3-row">
              <div class="s3-row-h"><b>{{ t('s3.kiconf.analyst') }}</b></div>
              <span class="seg s3-mini" role="radiogroup" :aria-label="t('s3.kiconf.analyst')"><button v-for="c in conns.filter(c => s3.conns[c.id])" :key="c.id" type="button" role="radio" :aria-checked="String(s3.analyst === c.id)" @click="s3.analyst = c.id">{{ c.name }}</button></span>
            </div>
          </div>

          <!-- the AI at work, line by line -->
          <div v-else-if="key === 'work'" class="s3-panel">
            <div class="s3-top"><b><span class="s3-live" :class="{ end: !s3.work.running }"></span>{{ s3.work.error ? t('s3.work.failed') : s3.work.done ? t('s3.work.done') : t('s3.work.busy') }} · {{ (conns.find(c => c.id === s3.analyst) || {}).name || '' }}</b></div>
            <div class="s3-kbar"><i :style="{ width: s3.work.done || s3.work.error ? '100%' : Math.min(95, s3.work.lines.length * 3) + '%' }"></i></div>
            <div class="s3-kcount"><span><b>{{ counts.read }}</b> {{ t('s3.work.c.read') }}</span><span><b>{{ counts.find }}</b> {{ t('s3.work.c.find') }}</span><span><b>{{ counts.unsure }}</b> {{ t('s3.work.c.unsure') }}</span><span><b>{{ counts.area }}</b> {{ t('s3.work.c.area') }}</span><span><b>{{ counts.std }}</b> {{ t('s3.work.c.std') }}</span></div>
            <div ref="logEl" class="s3-klog">
              <div v-for="(l, i) in s3.work.lines" :key="i" class="s3-kl" :class="'k-' + (l.type === 'find' && !l.sure ? 'ask' : l.type)"><span class="s3-kk">{{ t('s3.work.k.' + (l.type === 'find' && !l.sure ? 'ask' : l.type)) }}</span><span class="s3-kw">{{ lineText(l) }}</span><span class="s3-kd">{{ lineDetail(l) }}</span></div>
              <div v-if="s3.work.running" class="s3-kl k-wait"><span class="s3-kk">…</span></div>
            </div>
          </div>

          <!-- linking: a line per puzzle that has files, the missing ones together -->
          <div v-else-if="key === 'link'" class="s3-panel">
            <div v-if="!s3.map" class="hintline">{{ t('s3.loading') }}</div>
            <template v-else>
              <div v-for="grp in [['Brain', 's3.link.brainNote', BRAIN], ['Memory', 's3.link.memoryNote', MEMORY], ...(ownShown.length ? [[t('s3.link.own'), 's3.link.ownNote', ownShown]] : [])]" :key="grp[0]" class="s3-lk-g">
                <div class="s3-lk-h"><b>{{ grp[0] }}</b><span>{{ t(grp[1]) }}</span></div>
                <!-- a row for what was found or is unsure (and for the one being changed); what is missing is one line of chips -->
                <div v-for="r in grp[2].map(kindRow).filter(r => r.state === 'ok' || r.state === 'chk' || s3.editing === r.id)" :key="r.id" class="s3-lk" :class="r.state">
                  <span class="s3-lk-dot" aria-hidden="true"></span>
                  <span class="s3-lk-n"><b>{{ KIND_NAME(r.id) }}</b><small>{{ t('s3.link.' + (r.state === 'chk' ? 'check' : r.state === 'ok' ? 'linked' : (way() === 'new' ? 'created' : 'missing'))) }}</small></span>
                  <span class="s3-lk-f"><span v-for="l in r.links" :key="l" class="s3-path">{{ l }}</span><span v-if="r.why" class="s3-lk-why">{{ r.why }}</span></span>
                  <button class="link" type="button" @click="openEdit(r.id)">{{ s3.editing === r.id ? t('s3.link.done') : t('s3.link.edit') }}</button>
                  <div v-if="s3.editing === r.id" class="s3-lk-edit">
                    <label :for="'add-' + r.id">{{ t('s3.link.addFile') }}</label><input :id="'add-' + r.id" v-model="editAdd" :placeholder="t('s3.link.addPh')" spellcheck="false">
                    <label :for="'w-' + r.id">{{ t('s3.link.newIn') }}</label><input :id="'w-' + r.id" v-model="editWrite" spellcheck="false">
                    <button class="btn" type="button" @click="saveEdit(r.id)">{{ t('s3.link.apply') }}</button>
                  </div>
                </div>
                <div v-if="grp[2].map(kindRow).some(r => r.state !== 'ok' && r.state !== 'chk' && s3.editing !== r.id)" class="s3-lk-miss">
                  <span class="s3-lk-dot" aria-hidden="true"></span>
                  <small>{{ t('s3.link.' + (way() === 'new' ? 'created' : 'missing')) }}</small>
                  <button v-for="r in grp[2].map(kindRow).filter(r => r.state !== 'ok' && r.state !== 'chk' && s3.editing !== r.id)" :key="r.id" class="chip" type="button" :title="t('s3.link.edit')" @click="openEdit(r.id)">{{ KIND_NAME(r.id) }}</button>
                </div>
              </div>
              <div class="s3-add"><label class="hintline" for="own-add">{{ t('s3.link.more') }}</label><select id="own-add" v-model="ownAdd"><option v-for="o in OWN.filter(o => !ownShown.includes(o))" :key="o" :value="o">{{ KIND_NAME(o) }}</option></select><button class="btn" type="button" @click="addOwn">{{ t('s3.link.addKind') }}</button></div>
              <div v-if="s3.loose.length" class="s3-loose"><span class="eyebrow">{{ t('s3.link.loose') }}</span>
                <div v-for="f in s3.loose" :key="f" class="s3-loose-r"><span class="s3-path">{{ f }}</span>
                  <select v-model="looseKind[f]" :aria-label="t('s3.link.to')"><option value="">{{ t('s3.link.to') }}</option><option v-for="k in [...BRAIN, ...MEMORY]" :key="k" :value="k">{{ KIND_NAME(k) }}</option></select>
                  <button class="link" type="button" :disabled="!looseKind[f]" @click="looseTo(f, looseKind[f])">{{ t('s3.link.assign') }}</button><button class="link" type="button" @click="looseTo(f, 'ignore')">{{ t('s3.link.ignore') }}</button></div>
              </div>
            </template>
          </div>

          <!-- areas: Trinity's list, the catalogue's on top -->
          <!-- the areas: under their domain (software, media, …) each group a list that is open; „Entdecken“ shows the community's -->
          <div v-else-if="key === 'areas'" class="s3-panel">
            <div class="s3-areas-top">
              <div class="field"><label for="s3-q">{{ t('s3.areas.search') }}</label><input id="s3-q" v-model="q" type="search" autocomplete="off" :placeholder="t('s3.areas.searchPh')"></div>
              <button v-if="COMMUNITY" class="btn" type="button" :aria-pressed="String(discover)" @click="discover = !discover">{{ discover ? t('s3.areas.list') : t('s3.areas.discover') }}</button>
            </div>
            <template v-if="discover">
              <div class="s3-top"><b>{{ t('s3.areas.discover.h') }}</b><span class="hintline">trinity-community</span></div>
              <template v-if="s3.areaList?.community">
                <div v-if="communityAreas.length" class="chips"><button v-for="a in communityAreas" :key="a.id" class="chip" type="button" role="checkbox" :aria-checked="String(!!s3.areas[a.id])" @click="s3.areas[a.id] = !s3.areas[a.id]"><span class="cb-s"></span>{{ a.name }}</button></div>
                <p v-else class="hintline">{{ t('s3.areas.discover.none') }}</p>
              </template>
              <template v-else>
                <p class="hintline">{{ t('s3.areas.discover.off') }}</p>
                <div><button class="btn" type="button" @click="toConnect">{{ t('s3.areas.discover.connect') }}</button></div>
              </template>
            </template>
            <template v-else>
              <div v-if="!s3.areaList" class="hintline">{{ t('s3.loading') }}</div>
              <section v-for="d in domainGroups" :key="d.id" class="s3-dom">
                <h4 class="s3-dom-h">{{ d.name }}</h4>
                <details v-for="g in d.groups" :key="g.id" class="s3-ag" open>
                  <summary><span>{{ g.name }}</span><span v-if="chosenIn(g)" class="s3-ag-n">{{ t('s3.areas.n', { n: chosenIn(g) }) }}</span></summary>
                  <div class="chips"><button v-for="a in g.areas" :key="a.id" class="chip" type="button" role="checkbox" :aria-checked="String(!!s3.areas[a.id])" @click="s3.areas[a.id] = !s3.areas[a.id]"><span class="cb-s"></span>{{ a.name }}<small v-if="s3.areas[a.id] && areaWhy(a.id)" class="hintline">{{ areaWhy(a.id) }}</small></button></div>
                </details>
              </section>
            </template>
          </div>

          <!-- packages for the chosen areas -->
          <div v-else-if="key === 'internal' || key === 'community'" class="s3-panel">
            <template v-if="s3.offers[key]?.connected">
              <div class="s3-top"><b>{{ key === 'internal' ? 'trinity-internal' : 'trinity-community' }}</b><span class="hintline">{{ t('s3.offers.count', { n: offerCount(key) }) }}</span></div>
              <div v-for="g in offerGroups(key)" :key="g.area" class="s3-lk-g"><div class="s3-lk-h"><b>{{ g.area === '*' ? t('s3.offers.always') : areaName(g.area) }}</b></div>
                <div v-for="o in g.offers" :key="o.id" class="s3-of">
                  <button class="chip" type="button" role="checkbox" :aria-checked="String(!!s3.pick[o.id])" :aria-disabled="o.level === 'must' ? 'true' : null" :title="o.level === 'must' ? t('s3.offers.mustTip') : ''" @click="o.level !== 'must' && (s3.pick[o.id] = !s3.pick[o.id])"><span class="cb-s"></span>{{ o.name }}</button>
                  <span class="s3-of-d">{{ o.description || t('s3.offers.skills', { n: o.skills }) }}</span>
                  <span class="s3-lvl" :class="{ must: o.level === 'must' }">{{ t('s3.level.' + o.level) }}</span>
                </div>
              </div>
            </template>
            <template v-else-if="!(key === 'internal' && s3.puzzles?.internal.connected)">
              <div class="s3-top"><b>{{ key === 'internal' ? 'trinity-internal' : 'trinity-community' }}</b><span class="hintline">{{ t('s3.offers.off') }}</span></div>
              <p class="hintline">{{ t(key === 'internal' ? 's3.offers.intOff' : 's3.offers.comOff') }}</p>
            </template>
            <!-- Passt zu deinen Bereichen: what the company (and the community) shared for the chosen areas -->
            <template v-if="key === 'internal' && s3.puzzles">
              <template v-for="src in ['internal', 'community']" :key="src">
                <div v-if="s3.puzzles[src].connected" class="s3-puz">
                  <div class="s3-top"><b>{{ t('s3.puz.' + src) }}</b><span class="hintline">{{ t('s3.puz.count', { n: puzItems(src).length }) }}</span></div>
                  <p v-if="!puzItems(src).length" class="hintline">{{ t('s3.puz.none.' + src) }}</p>
                  <!-- nothing straight from the community (AGENTS.md): shown, never ticked; the company approves it first -->
                  <p v-else-if="src === 'community'" class="hintline">{{ t('s3.puz.community.note') }}</p>
                  <div v-for="g in puzGroups(src)" :key="g.key" class="s3-lk-g"><div class="s3-lk-h"><b>{{ g.title }}</b></div>
                    <div v-for="o in g.items" :key="o.id" class="s3-of">
                      <button v-if="src === 'internal'" class="chip" type="button" role="checkbox" :aria-checked="String(!!s3.puzPick[o.id])" @click="s3.puzPick[o.id] = !s3.puzPick[o.id]"><span class="cb-s"></span>{{ o.name }}</button>
                      <b v-else class="s3-of-n">{{ o.name }}</b>
                      <span class="s3-of-d">{{ o.description || o.topic }}<template v-if="o.by"> · {{ t('s3.puz.by', { name: o.by }) }}</template></span>
                      <span class="s3-lvl">{{ puzKind(o.kind) }}</span>
                    </div>
                  </div>
                </div>
              </template>
            </template>
          </div>

          <!-- standards: per gap, what happens -->
          <div v-else-if="key === 'basis'" class="s3-panel s3-bl">
            <div v-if="!s3.basis" class="hintline">{{ t('s3.loading') }}</div>
            <template v-else>
              <div class="bl-sum"><div class="bl-big">{{ blPct(false) }}<small>{{ t('s3.basis.now', { after: blPct(true) }) }}</small></div>
                <div class="bl-strip" aria-hidden="true"><i class="s-ok" :style="{ width: blW.ok + '%' }"></i><i class="s-thin" :style="{ width: blW.thin + '%' }"></i><i class="s-miss" :style="{ width: blW.miss + '%' }"></i></div></div>
              <div class="s3-top"><b>{{ t('s3.basis.list') }}</b><span class="hintline">{{ t(s3.mode === 'ki' ? 's3.basis.byAi' : 's3.basis.byYou') }}</span></div>
              <div v-for="s in gaps" :key="s.id" class="s3-blrow">
                <span class="bl-st" :class="s.status">{{ t('bl.s.' + s.status) }}</span>
                <span class="bl-t"><b :title="s.why">{{ s.name }}<span class="lvl">{{ t('s3.level.' + s.level) }}</span></b><code>{{ s.status === 'else' ? s.at + ' → ' + (s.to || s.check[0] || '') : (s.to || s.check[0] || '') }}</code></span>
                <span class="seg s3-mini" role="radiogroup" :aria-label="s.name"><button v-for="w in waysFor(s)" :key="w" type="button" role="radio" :aria-checked="String(s3.way[s.id] === w)" @click="setWay(s, w)">{{ t('s3.way.' + w) }}<template v-if="w === 'suite'"> ({{ s3.suites[s.id].length }})</template></button></span>
                <div v-if="s3.way[s.id] === 'suite' && (s3.suites[s.id] || []).length" class="s3-sxpick" role="radiogroup" :aria-label="t('s3.suite.pick')">
                  <label v-for="x in s3.suites[s.id]" :key="x.id"><input type="radio" :name="'s3-sx-' + s.id" :id="'s3-sx-' + s.id + '-' + x.id" :checked="s3.suitePick[s.id] === x.id" @change="s3.suitePick[s.id] = x.id"> <span>{{ x.name }} <small>· {{ x.topic || t('s3.suite.any') }}</small></span></label>
                  <small class="hintline">{{ t('s3.suite.note') }}</small></div>
              </div>
              <p v-if="!gaps.length" class="hintline">{{ t('s3.basis.none') }}</p>
              <!-- a full project: the Bestandsaufnahme adds its groups; ticks and picks go into the setup run -->
              <BaselineStocktake setup :take="s3.bestandTake" :picks="s3.bestandPicks" />
            </template>
          </div>

          <!-- trinity-core: what Trinity brings, every row on or off (engine/lib/core.js) -->
          <div v-else-if="key === 'kern'" class="s3-panel ks-panel">
            <div v-if="!s3.kern" class="hintline">{{ t('s3.loading') }}</div>
            <template v-else>
              <div v-for="g in s3.kern.groups" :key="g.group" class="ks-grp">
                <div class="ks-gh"><b>{{ t('ks.g.' + g.group) }}</b><span class="hintline">{{ g.group === 'project' ? t('ks.g.project.d') : t('ks.of', { n: g.on, of: g.of }) }}</span></div>
                <div v-for="r in g.rows" :key="r.row" class="ks-row abl-ksrow" :class="{ off: !r.on }">
                  <button class="cb" type="button" role="checkbox" :aria-checked="String(!!(r.fixed || r.on))" :aria-disabled="r.fixed ? 'true' : null" :aria-label="t('ks.row.' + r.row)" @click="!r.fixed && kernRow(r, !r.on)"></button>
                  <span class="ks-t"><b>{{ t('ks.row.' + r.row) }}<span v-if="r.fixed" class="ks-tag">{{ t('ks.fixed') }}</span></b><small>{{ t('ks.row.' + r.row + '.d') }}</small></span>
                </div>
              </div>
              <div class="ks-grp"><div class="ks-gh"><b>{{ t('ks.writes') }}</b><span class="hintline">{{ t('ks.writes.d') }}</span></div>
                <div v-for="w in kernWrites" :key="w.path" class="ks-row"><span class="ks-t"><b><code>{{ w.path }}</code><span class="ks-tag" :class="w.how">{{ t('s3.sum.w.' + w.how) }}</span></b><small>{{ t('ks.why.' + w.why) }}</small></span></div>
              </div>
            </template>
          </div>

          <!-- Setup-Vorlage: what the setup takes from the template, row by row (engine/lib/setup-template.js) -->
          <div v-else-if="key === 'vorlage'" class="s3-panel">
            <template v-if="s3.tpl.loaded">
              <div class="s3-top"><b>{{ s3.tpl.loaded.item.name }} v{{ s3.tpl.loaded.item.latest }}</b><span class="hintline">{{ t('s3.vorlage.from.' + s3.tpl.loaded.from, { topic: s3.tpl.loaded.item.topic }) }}</span></div>
              <p v-if="s3.tpl.loaded.item.description" class="hintline">{{ s3.tpl.loaded.item.description }}</p>
              <div v-for="r in tplRows" :key="r.id" class="s3-of">
                <b>{{ t('s3.vorlage.r.' + r.id) }}</b><span class="s3-of-d">{{ r.info }}</span>
                <span class="s3-tpl-tag" :class="{ neu: !r.from }">{{ t(r.from ? 's3.vorlage.tag.from' : 's3.vorlage.tag.ask') }}</span>
              </div>
              <small class="hintline">{{ t('s3.vorlage.nothing') }}</small>
            </template>
            <template v-else>
              <div class="s3-top"><b>trinity-internal</b><span class="hintline">{{ s3.tpl.list && s3.tpl.list.connected ? t('s3.vorlage.count', { n: s3.tpl.list.items.length }) : t('s3.offers.off') }}</span></div>
              <p v-if="s3.tpl.list && s3.tpl.list.connected && !s3.tpl.list.items.length" class="hintline">{{ t('s3.vorlage.none') }}</p>
              <p v-if="s3.tpl.list && !s3.tpl.list.connected" class="hintline">{{ t('s3.vorlage.off') }}</p>
            </template>
          </div>

          <!-- her voice: ElevenLabs' voices (the same list as Einstellungen › Trinity › Stimme), OpenAI, or the browser's -->
          <div v-else-if="key === 'stimme'" class="s3-panel">
            <VoiceEleven v-if="s3.stimme.way === 'elevenlabs'" :voice="s3.stimme.voice" :model="s3.stimme.model" @pick="pickStimme" />
            <template v-else-if="s3.stimme.way === 'openai'">
              <div class="s3-top"><b>{{ t('s3.stimme.openai') }}</b><span class="hintline">{{ openaiSpeaker ? t('s3.kiconf.state.on') : t('s3.kiconf.keyMissing') }}</span></div>
              <p class="hintline">{{ openaiSpeaker ? t('s3.stimme.openai.how', { name: openaiSpeaker.name, voice: openaiSpeaker.voice }) : t('s3.stimme.openai.need') }}</p>
              <div v-if="!openaiSpeaker" class="row"><button class="btn primary" type="button" @click="aiEdit = { template: 'openai' }">{{ t('vo.addopenai') }}</button></div>
            </template>
            <template v-else>
              <div class="s3-top"><b>{{ t('s3.stimme.browser') }}</b></div>
              <p class="hintline">{{ browserSpeaks ? t('vo.browser.speak.hint') : t('vo.browser.speak.none') }}</p>
              <div v-if="browserSpeaks" class="row"><button class="btn" type="button" @click="tryBrowser">{{ browserTrying ? t('vo.try.stop') : t('vo.try') }}</button></div>
            </template>
            <div v-if="s3.stimme.error" class="err" role="alert"><b>{{ t('vo.err.other', { code: s3.stimme.error }) }}</b><span>{{ t('s3.stimme.err.fix') }}</span></div>
          </div>

          <!-- Puzzle-Regeln: how puzzles look; the important rules, the small ones under „Mehr“ (engine/lib/puzzle-rules.js) -->
          <div v-else-if="key === 'rules'" class="s3-panel ks-panel"><PuzzleRules setup /></div>

          <!-- the start package of a new project -->
          <div v-else-if="key === 'pack'" class="s3-panel">
            <div class="s3-top"><b>{{ t('s3.pack.list') }}</b><span class="hintline">{{ t('s3.pack.note') }}</span></div>
            <div v-for="s in gaps.filter(x => x.canMake)" :key="s.id" class="s3-of">
              <button class="chip" type="button" role="checkbox" :aria-checked="String(s3.way[s.id] === 'make')" @click="s3.way[s.id] = s3.way[s.id] === 'make' ? 'later' : 'make'"><span class="cb-s"></span>{{ s.name }}</button>
              <span class="s3-of-d">{{ s.to }}</span><span class="s3-lvl" :class="{ must: s.level === 'must' }">{{ t('s3.level.' + s.level) }}</span>
            </div>
          </div>

          <svg v-else-if="art" class="ill art" :viewBox="art.viewBox" role="img" :aria-label="h(key)" v-html="art.html"></svg>
        </div>

        <div class="slide-text">
          <div class="eyebrow">{{ eb(key) }}</div>
          <h3 class="slide-h">{{ key === 'detect' && state === 'neu' ? t('s3.detect.h.neu', { name: s3.me.name || '' }) : h(key) }}</h3>
          <p class="slide-p">{{ text }}</p>
          <small v-if="fromTemplate(key)" class="s3-tpl-tag s3-tpl-pre">{{ t('s3.vorlage.pre', { name: s3.tpl.loaded.item.name }) }}</small>

          <div class="go s3-go">
            <template v-if="key === 'detect' && d">
              <span class="s3-verdict" :class="d.status"><i></i>{{ t('s3.status.' + d.status + (state === 'oben' ? '.above' : ['alt', 'kaputt', 'halb'].includes(state) ? '.' + state : '')) }}</span>
              <div class="s3-rows"><div><b>{{ t('s3.result') }}</b><span>{{ firmaWay() ? t('s3.firma.res.' + firmaWay(), { name: s3.firma.match?.name || '', n: s3.firma.projects.length }) : t('s3.res.' + state, { n: (d.facts.aiFiles || []).length, a: (d.facts.assistants || []).filter(a => a.found).length }) }}</span></div><div><b>{{ t('s3.nextStep') }}</b><span>{{ firmaWay() ? t('s3.firma.nxt') : t('s3.nxt.' + state) }}</span></div></div>
              <p v-if="s3.aboveHint" class="hintline">{{ t('s3.choice.above.how', { dir: d.facts.above }) }}</p>
              <div v-if="choices.length" class="choices" role="radiogroup" :aria-label="t('s3.nextStep')"><button v-for="(c, i) in choices" :key="c[0]" class="choice" type="button" role="radio" :aria-checked="String(s3.picked === c[0])" @click="choose(c[0])"><span class="ic">{{ i + 1 }}</span><b>{{ t(c[1]) }}</b><span class="d">{{ t(c[1] + '.d', { dir: d.facts.above || d.facts.gitTop || '' }) }}</span></button></div>
              <template v-if="firmaWay()">
                <button class="link" type="button" @click="s3.alts = !s3.alts">{{ s3.alts ? t('abl.alts.hide') : t('s3.alts.open') }}</button>
                <div v-if="s3.alts" class="alts" role="radiogroup" :aria-label="t('s3.alts.open')"><button v-for="(w, i) in altWays" :key="w" class="choice" type="button" role="radio" :aria-checked="String(s3.force === w)" @click="pickWay(w); s3.picked = ''; s3.choice = ''"><span class="ic">{{ i + 1 }}</span><b>{{ t('s3.alt.' + w) }}</b></button></div>
              </template>
              <!-- set up already: no setup needed, but it can always be run again (nothing is deleted) -->
              <template v-else-if="state === 'drin'">
                <button class="btn" type="button" @click="forceWay('existing')">{{ t('s3.again') }}</button>
                <small class="hintline">{{ t('s3.again.d') }}</small>
              </template>
              <template v-else>
                <button class="link" type="button" @click="s3.alts = !s3.alts">{{ s3.alts ? t('abl.alts.hide') : t('s3.alts.open') }}</button>
                <div v-if="s3.alts" class="alts" role="radiogroup" :aria-label="t('s3.alts.open')"><button v-for="(w, i) in altWays" :key="w" class="choice" type="button" role="radio" :aria-checked="String(s3.force === w)" @click="pickWay(w)"><span class="ic">{{ i + 1 }}</span><b>{{ t('s3.alt.' + w) }}</b></button></div>
              </template>
            </template>

            <div v-else-if="key === 'mode'" class="choices" role="radiogroup" :aria-label="eb('mode')">
              <button class="choice" type="button" role="radio" :aria-checked="String(s3.mode === 'man')" @click="s3.mode = 'man'"><span class="ic">M</span><b>{{ t('s3.mode.man') }}</b><span class="d">{{ t('s3.mode.man.d') }}</span></button>
              <button class="choice" type="button" role="radio" :aria-checked="String(s3.mode === 'ki')" @click="s3.mode = 'ki'"><span class="ic">KI</span><b>{{ t('s3.mode.ki') }}<span class="tagv">{{ t('s3.mode.found', { n: (d?.facts?.assistants || []).filter(a => a.found).length }) }}</span></b><span class="d">{{ t('s3.mode.ki.d') }}</span></button>
              <button class="choice" type="button" role="radio" :aria-checked="String(s3.mode === 'tpl')" @click="s3.mode = 'tpl'"><span class="ic">V</span><b>{{ t('s3.mode.tpl') }}</b><span class="d">{{ t('s3.mode.tpl.d') }}</span></button>
            </div>

            <!-- Setup-Vorlage: one from trinity-internal, or a file -->
            <template v-else-if="key === 'vorlage'">
              <div v-if="s3.tpl.list && s3.tpl.list.items.length" class="choices" role="radiogroup" :aria-label="eb('vorlage')">
                <button v-for="v in s3.tpl.list.items" :key="v.id" class="choice" type="button" role="radio" :aria-checked="String(s3.tpl.loaded?.item.id === v.id && s3.tpl.loaded?.from === 'internal')" :disabled="s3.tpl.busy" @click="chooseTemplate({ id: v.id })">
                  <span class="ic">V</span><b>{{ v.name }} <span class="tagv">v{{ v.latest }}</span></b><span class="d">{{ v.description || v.topic }}</span></button>
              </div>
              <label class="btn s3-tpl-file" :class="{ primary: !(s3.tpl.list && s3.tpl.list.items.length) }">{{ t('s3.vorlage.file') }}<input type="file" accept=".trinity-template,.trinity-vorlage" class="sr-only" @change="tplFile"></label>
              <small v-if="s3.tpl.loaded?.from === 'file'" class="hintline">{{ t('s3.vorlage.file.got', { name: s3.tpl.loaded.item.name }) }}</small>
              <small v-if="s3.tpl.busy" class="hintline">{{ t('s3.loading') }}</small>
              <div v-if="s3.tpl.error" class="err" role="alert"><b>{{ t('s3.vorlage.err.' + s3.tpl.error) }}</b><span>{{ t('abl.tpl.fix') }}</span></div>
            </template>

            <template v-else-if="key === 'kiconf'">
              <span class="seg" role="radiogroup" :aria-label="t('s3.kiconf.use')"><button type="button" role="radio" :aria-checked="String(!s3.voice)" @click="s3.voice = false">{{ t('s3.kiconf.screen') }}</button><button type="button" role="radio" :aria-checked="String(s3.voice)" @click="s3.voice = true">{{ t('s3.kiconf.voice') }}</button></span>
              <small class="hintline">{{ t(s3.voice ? 's3.kiconf.voice.on' : 's3.kiconf.voice.off') }}</small>
              <small v-if="!s3.analyst" class="hintline">{{ t('s3.kiconf.need') }}</small>
            </template>

            <div v-else-if="key === 'scope'" class="choices" role="radiogroup">
              <button class="choice" type="button" role="radio" :aria-checked="String(s3.scope === 'names')" @click="s3.scope = 'names'"><span class="ic">N</span><b>{{ t('s3.scope.names.h') }}</b><span class="d">{{ t('s3.scope.names.d') }}</span></button>
              <button class="choice" type="button" role="radio" :aria-checked="String(s3.scope === 'code')" @click="s3.scope = 'code'"><span class="ic">C</span><b>{{ t('s3.scope.code.h') }}</b><span class="d">{{ t('s3.scope.code.d') }}</span></button>
            </div>

            <template v-else-if="key === 'work'">
              <div v-if="s3.work.error" class="err" role="alert"><b>{{ t('s3.work.failed') }}</b><span>{{ t('s3.work.err', { code: s3.work.error.code }) }} {{ t('abl.work.fix') }}</span></div>
              <div v-if="s3.work.error" class="row"><button class="btn" type="button" @click="startWork">{{ t('abl.again') }}</button><button class="link" type="button" @click="workToManual">{{ t('s3.work.manual') }}</button></div>
              <small v-else class="hintline">{{ t('s3.work.hint') }}</small>
            </template>

            <div v-else-if="key === 'folder'" class="s3-rows"><div><b>{{ t('s3.folder.ai', { n: (d?.facts?.aiFiles || []).length }) }}</b><span>{{ t('s3.folder.ai.d') }}</span></div><div><b>{{ t('s3.folder.loose', { n: s3.loose.length }) }}</b><span>{{ t('s3.folder.loose.d') }}</span></div></div>

            <template v-else-if="key === 'project'">
              <div class="field"><label for="s3-name">{{ t('s3.project.name') }}<span v-if="s3.mode === 'ki' && s3.analysis?.desc" class="s3-src"> · {{ t('s3.project.fromAi') }}</span></label><input id="s3-name" v-model="s3.name" type="text" autocomplete="off"></div>
              <div class="field"><label for="s3-desc">{{ t('s3.project.desc') }}</label><input id="s3-desc" v-model="s3.desc" type="text" autocomplete="off" required :placeholder="t('s3.project.descPh')"></div>
              <details class="s3-more"><summary>{{ t('s3.project.long') }} <span>{{ s3.long ? t('s3.project.longSet') : t('s3.project.optional') }}</span></summary>
                <div class="field"><label for="s3-long" class="sr-only">{{ t('s3.project.long') }}</label><textarea id="s3-long" v-model="s3.long" rows="6" :placeholder="t('s3.project.longPh')"></textarea><small>{{ t('s3.project.longHint') }}</small></div>
              </details>
            </template>

            <div v-else-if="key === 'explain'" class="s3-rows"><div><b>Brain</b><span>{{ t('s3.explain.brain') }}</span></div><div><b>Memory</b><span>{{ t('s3.explain.memory') }}</span></div></div>

            <template v-else-if="key === 'link'">
              <div class="s3-rows"><div><b>{{ t('s3.link.cOk', { n: linkCounts.ok }) }}</b><span>{{ t('s3.link.cOk.d') }}</span></div><div v-if="linkCounts.chk"><b>{{ t('s3.link.cChk', { n: linkCounts.chk }) }}</b><span>{{ t('s3.link.cChk.d') }}</span></div><div><b>{{ t('s3.link.cMiss', { n: linkCounts.miss }) }}</b><span>{{ t('s3.link.cMiss.d') }}</span></div></div>
            </template>

            <!-- the two connections: choose one, its form below — address, Verbinden, what went wrong -->
            <template v-else-if="key === 'connect'">
              <div class="choices s3-con" role="tablist" :aria-label="eb('connect')">
                <button v-for="k in conKinds" :key="k" class="choice" type="button" role="tab" :aria-selected="String(conTab === k)" :aria-checked="String(conTab === k)" :aria-label="t(k === 'internal' ? 's3.connect.cat' : 's3.connect.com') + ' · ' + conState(k)" :title="conState(k)" @click="conTab = k">
                  <i class="s3-con-dot" :class="'st-' + conOf(k).status" aria-hidden="true"></i><b>{{ t(k === 'internal' ? 's3.connect.cat' : 's3.connect.com') }}</b><small v-if="conOf(k).status === 'ok'" class="s3-con-on">{{ conState(k) }}</small>
                </button>
              </div>
              <div class="stack s3-conform" style="gap:10px">
                <div class="field"><label for="s3-url">{{ t('s3.connect.addr.' + conTab) }}</label>
                  <div class="url-row"><input id="s3-url" v-model="conUrl" type="text" autocomplete="off" spellcheck="false" :placeholder="t('s3.connect.ph')" @keydown.enter="connect(conTab)">
                    <button class="btn primary" type="button" :disabled="!conUrl.trim() || conOf(conTab).status === 'loading'" @click="connect(conTab)">{{ conOf(conTab).status === 'ok' ? t('s3.connect.again') : t('s3.connect.go') }}</button></div></div>
                <details class="more"><summary>{{ t('setup.access.or') }}</summary><div class="field" style="margin-top:10px"><label for="s3-key">{{ t('setup.access.key') }}</label><div class="url-row"><input id="s3-key" v-model="key2" type="password" autocomplete="off" @keydown.enter="sendKey"><button class="btn" type="button" @click="sendKey">{{ t('setup.connect.save') }}</button></div><small>{{ t('setup.access.keyhint') }}</small></div></details>
              </div>
            </template>

            <template v-else-if="key === 'areas'">
              <small class="hintline">{{ t('s3.areas.count', { n: chosenAreas().length }) }} {{ t(s3.mode === 'ki' ? 's3.areas.byAi' : 's3.areas.byFiles') }}</small>
              <small class="hintline">{{ s3.areaList?.catalogue ? t('s3.areas.src.both') : t('s3.areas.src.own') }}</small>
            </template>

            <template v-else-if="key === 'internal' || key === 'community'">
              <div v-if="s3.offers[key]?.connected" class="s3-rows"><div><b>{{ t('s3.offers.n', { n: offerCount(key) }) }}</b><span>{{ t('s3.offers.forAreas', { n: chosenAreas().length }) }}</span></div><div><b>{{ t('s3.offers.picked', { n: picked(key) }) }}</b><span>{{ t('s3.offers.taken') }}</span></div></div>
              <small v-if="s3.offers[key]?.connected" class="hintline">{{ t('s3.offers.fill') }}</small>
            </template>

            <template v-else-if="key === 'kern' && s3.kern">
              <div class="s3-rows"><div><b>{{ t('ks.cOn', { n: s3.kern.on, of: s3.kern.of }) }}</b><span>{{ t('ks.cOn.d', { v: s3.kern.version }) }}</span></div><div><b>{{ t('ks.cWrite', { change: kernCount('change'), add: kernCount('new') }) }}</b><span>{{ t('ks.cWrite.d') }}</span></div></div>
              <small class="hintline">{{ t('ks.later') }}</small>
            </template>

            <template v-else-if="key === 'rules' && s3.pr">
              <div class="s3-rows"><div><b>{{ t('pr.cRules', { n: s3.pr.rules.filter(r => r.tier === 'setup').length, more: s3.pr.rules.filter(r => r.tier === 'more').length }) }}</b><span>{{ t('pr.cRules.d') }}</span></div><div><b>{{ t('pr.cPuzzles', { n: s3.pr.puzzles, dev: s3.pr.deviating }) }}</b><span>{{ t('pr.cPuzzles.d') }}</span></div></div>
              <small class="hintline">{{ t('pr.later') }}</small>
            </template>

            <template v-else-if="key === 'basis'">
              <div class="s3-rows"><div><b>{{ t('s3.basis.cGaps', { n: gaps.length }) }}</b><span>{{ t('s3.basis.cGaps.d') }}</span></div><div><b>{{ t('s3.basis.cMake', { n: wayCount('make') }) }}</b><span>{{ t('s3.basis.cMake.d') }}</span></div><div v-if="wayCount('suite')"><b>{{ t('s3.basis.cSuite', { n: wayCount('suite') }) }}</b><span>{{ t('s3.basis.cSuite.d') }}</span></div><div><b>{{ t('s3.basis.cLater', { n: wayCount('later') }) }}</b><span>{{ t('s3.basis.cLater.d') }}</span></div></div>
              <button class="link" type="button" @click="allLater">{{ t('s3.basis.allLater') }}</button>
            </template>

            <span v-else-if="key === 'git'" class="seg" role="radiogroup" :aria-label="h('git')"><button type="button" role="radio" :aria-checked="String(s3.git)" @click="s3.git = true">{{ t('s3.git.yes') }}</button><button type="button" role="radio" :aria-checked="String(!s3.git)" @click="s3.git = false">{{ t('s3.git.no') }}</button></span>

            <template v-else-if="key === 'sum' || key === 'mine'">
              <span class="seg" role="radiogroup" :aria-label="t('s3.team.aria')"><button type="button" role="radio" :aria-checked="String(s3.team)" @click="s3.team = true">{{ t('s3.team.yes') }}</button><button type="button" role="radio" :aria-checked="String(!s3.team)" @click="s3.team = false">{{ t('s3.team.no') }}</button></span>
              <small class="hintline">{{ t(s3.team ? (key === 'mine' ? 's3.team.yes.d' : 's3.team.yes.sum') : 's3.team.no.d') }}</small>
            </template>

            <template v-else-if="key === 'stimme'">
              <div class="choices" role="radiogroup" :aria-label="t('s3.stimme.ways')">
                <button v-for="(w, i) in STIMME" :key="w" class="choice" type="button" role="radio" :aria-checked="String(s3.stimme.way === w)" @click="s3.stimme.way = w">
                  <span class="ic">{{ i + 1 }}</span><b>{{ t('s3.stimme.' + w) }}<span class="tagv" :class="{ quiet: w !== 'elevenlabs' }">{{ t('s3.stimme.' + w + '.tag') }}</span></b><span class="d">{{ t('s3.stimme.' + w + '.d') }}</span>
                </button>
              </div>
              <small v-if="s3.stimme.way === 'elevenlabs'" class="hintline">{{ t('s3.stimme.cost') }}</small>
              <small v-if="s3.stimme.way && !stimmeReady()" class="hintline">{{ t('s3.stimme.need.' + s3.stimme.way) }}</small>
            </template>

            <template v-else-if="key === 'me'">
              <div class="field"><label for="s3-me">{{ t('s3.me.name') }}</label><input id="s3-me" v-model="s3.me.name" type="text" autocomplete="off"></div>
              <div class="field"><label for="s3-mail">{{ t('s3.me.email') }}</label><input id="s3-mail" v-model="s3.me.email" type="text" autocomplete="off"><small>{{ t('s3.me.emailHint') }}</small></div>
              <div class="field"><label for="s3-role">{{ t('s3.me.role') }}</label><input id="s3-role" v-model="s3.me.role" type="text" autocomplete="off" :placeholder="t('s3.me.rolePh')"></div>
            </template>
          </div>
        </div>
      </div>
      </Transition>
    </div>
  </section>`,
};
