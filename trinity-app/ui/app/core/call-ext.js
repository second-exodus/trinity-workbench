import { reactive, watch } from 'vue';
import { api } from './api.js';
import { call, sendExt, onExtData, addNote, isLead } from './call.js';
import { frameFor, postTo, dropFrame } from './blockframe.js';

/**
 * Erweiterungen im Call (engine/lib/call-ext.js, docs/calls-v2.md): the extensions there are, which ones are open in
 * this call, and the frame of one with its bridge (trinity.call in core/blockframe.js).
 *
 * An extension's data goes to everyone in the call (POST /calls/{c}/ext, live call.ext); with keep the server holds it
 * as the state that who comes later gets. Everyone who has the extension open hears it; who opens it later starts with
 * the kept state (call.ext[name]). One extension can lie on the stage for everyone (call.info.stage).
 */
export const exts = reactive({ list: [], ready: false, error: '', open: [] });
let loading = null;
export function loadExts(force = false) {
  if (loading && !force) return loading;
  loading = api.callExts().then(r => { exts.list = r.exts || []; exts.ready = true; exts.error = r.ok === false ? r.error || '' : ''; return exts.list; })
    .catch(e => { exts.error = e.message; exts.ready = true; return []; });
  return loading;
}
export const setExts = list => { exts.list = list || []; };
export const extOf = name => exts.list.find(x => x.name === name) || null;

/** Open an extension in my side of the call (the tab). */
export function openExt(name) { if (!exts.open.includes(name)) exts.open = [...exts.open, name]; }
export function closeExt(name) { exts.open = exts.open.filter(n => n !== name); }
// a new call starts with nothing open
watch(() => call.id, () => { exts.open = []; });

const peopleFor = x => ((x.may || []).includes('people') && call.info ? call.info.people.map(p => ({ id: p.id, name: p.name, ...(p.lead ? { lead: true } : {}) })) : []);

// every open frame: id → { name, ext }
const live = new Map();
onExtData(n => {
  for (const [id, f] of live) if (f.name === n.ext) postTo(id, { trinity: 'call', kind: 'data', value: n.data, from: n.from });
});
watch(() => (call.info ? call.info.people.map(p => p.id + (p.lead ? '*' : '')).join() : ''), () => {
  for (const [id, f] of live) if ((f.ext.may || []).includes('people')) postTo(id, { trinity: 'call', kind: 'people', value: peopleFor(f.ext) });
});
watch(() => call.lines.length && call.lines[call.lines.length - 1], l => {
  if (!l) return;
  for (const [id, f] of live) if ((f.ext.may || []).includes('transcript')) postTo(id, { trinity: 'call', kind: 'line', value: { name: l.who || '', text: l.text, mine: !!l.mine } });
});

// what an extension knows about the call: its title, the task, the meeting's agenda
const infoOf = () => ({ title: call.name || '', task: call.task || '', meeting: call.meetingInfo ? call.meetingInfo.title : '', agenda: call.meetingInfo ? call.meetingInfo.agenda : '' });

// ── the hooks of a call (Hook → Bedingung → Aktion, engine/lib/call-ext.js → fire) ──
const callOf = () => ({ id: call.id, project: call.project, task: call.task, meeting: call.meeting, title: call.name || '', people: call.info ? call.info.people.length : 0, lead: isLead() });
async function fire(hook, neu = []) {
  if (!call.id && hook !== 'call:endet') return;
  let r;
  try { r = await api.callExtFire(hook, neu, callOf()); } catch { return; }
  for (const d of (r && r.do) || []) {
    if (d.action === 'open') openExt(d.ext);
    else if (d.action === 'stage') { if (isLead() && call.id) sendExt(d.ext, { stage: true }); else openExt(d.ext); }
    else addNote('ext', d.title, hook);
  }
}
let lastCall = '';
watch(() => (call.id && !call.waiting && call.info ? call.id : ''), (id, was) => {
  if (id && id !== lastCall) { lastCall = id; fire('call:beginnt'); }
  if (!id && was) fire('call:endet');
});
watch(() => (call.info ? call.info.people.map(p => p.id + ':' + (p.hand || '')).join() : ''), (now, before) => {
  if (!call.info || !before) return;
  const was = new Map(before.split(',').filter(Boolean).map(x => { const i = x.indexOf(':'); return [x.slice(0, i), x.slice(i + 1)]; }));
  for (const p of call.info.people) {
    if (p.id === call.me) continue;
    if (!was.has(p.id)) fire('call:person', [{ id: p.id, name: p.name }]);
    else if (p.hand && !was.get(p.id)) fire('call:hand', [{ id: p.id, name: p.name }]);
  }
});
watch(() => (call.info && call.info.waiting ? call.info.waiting.map(w => w.id).join() : ''), (now, before) => {
  const old = new Set(String(before || '').split(',').filter(Boolean));
  for (const w of (call.info && call.info.waiting) || []) if (!old.has(w.id)) fire('call:wartet', [{ id: w.id, name: w.name }]);
});

/**
 * The frame of one extension in this call. Returns { id, srcdoc } — made once per opening: what changes afterwards
 * (data, people, lines) is posted into the frame, so it does not start again.
 */
export function extFrame(x, place, { onError } = {}) {
  const id = 'callext-' + place + '-' + x.name;
  const may = x.may || [];
  const srcdoc = frameFor(id, x.html, [], {
    hosts: x.confirmedHosts || [], max: () => 4000,
    call: { me: call.me, info: infoOf(), people: peopleFor(x), state: call.ext[x.name] === undefined ? null : call.ext[x.name], may },
    onError,
    onCall: d => {
      // a task: the person says yes in a note first (may tasks)
      if (d.op === 'task') { if (may.includes('tasks') && String(d.title || '').trim()) addNote('task', x.title, String(d.title).trim(), { stay: true }); else if (onError) onError('tasks'); return; }
      // a question to Trinity (may ai): the answer goes back into the frame
      if (d.op === 'ask') {
        const reply = (error, value) => postTo(id, { trinity: 'call', kind: 'answer', n: d.n, ...(error ? { error } : { value }) });
        if (!may.includes('ai')) { reply('not-allowed'); return; }
        api.callExtAsk(x.name, d.question, d.context).then(r => (r.ok ? reply('', r.text) : reply(r.error || 'ai'))).catch(e => reply(e.message));
        return;
      }
      if (!may.includes('send')) { if (onError) onError('send'); return; }
      if (d.op === 'send') sendExt(x.name, { data: d.data, keep: !!d.keep }).then(r => { if (!r.ok && onError) onError(r.error || 'server'); });
      else if (d.op === 'stage' && (x.place || []).includes('stage')) sendExt(x.name, { stage: !!d.on });
    },
  });
  live.set(id, { name: x.name, ext: x });
  return { id, srcdoc };
}
export function dropExtFrame(id) { live.delete(id); dropFrame(id); }

/** Put an extension on the stage for everyone (or take it down). */
export const stageExt = (name, on = true) => sendExt(name, { stage: on });
