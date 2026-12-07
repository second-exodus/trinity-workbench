'use strict';

/**
 * platform-work — Zusammenarbeit im Projekt in the workbench (A8 Aufgaben, A3 Chat, A9 Calls; contract 1.13;
 * design entwicklung/design/zusammenarbeit-v1.html).
 *
 * Aufgaben: the tasks stay in the repo. This project's board is read here (flows, steps, cards); with a platform
 * and a project that shows, sync() reports it whenever it changed and runs what waits for a workbench of the team
 * (a card moved or a task made on the platform): claim, do it here like on the own board (folder, file, commit),
 * say how it went. Another project's board comes from the server.
 *
 *   snapshot(root)                  BoardInput of this project
 *   board(root, id)                 { source, board } — "local": this project (with what waits on the server)
 *   op(root, id, body)              move | new: here at once for "local", else it waits on the server
 *   sync(root)                      send changes, fetch others', report when newest, run what waits; { reported, sent, ran: [op] }
 *   boardTouched(root)              sync, but only when the files changed the board
 *
 * Chat and calls go through the server (they need one):
 *   chat(root, id, before) · say(root, id, text, channel, item) — the channel "allgemein" also brings the project's
 *   news (taken over, new version …) to show between the messages; a message may carry a shared item
 *   calls(root, id) · call(root, body)         body.action: start | join | leave | signal | agree | line
 *   after(root, callId, opts)       the transcript, summed up by Trinity: { points, proposals } (writes nothing)
 *   keep(root, body)                the summary as a file in Memory (results/calls/), the chosen tasks made,
 *                                   optionally a copy in the task's folder; one commit
 *
 * Mitteilungen (1.60): notifications(root, q) · readNotifications(root, body, q) — the person's list on the server
 * plus the newer versions of what this project took from trinity-community (see the section below).
 */

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const platform = require('./platform');

const PID = /^[a-z0-9][a-z0-9-]*$/;
const CID = /^c-[a-f0-9]{12}$/;
const OWNER = ['owner', 'assignee', 'wer', 'zuständig', 'zustaendig', 'verantwortlich'];
const failed = r => (r.status === 0 ? 'unreachable' : r.status === 401 ? 'sign-in' : r.status === 403 ? ((r.body && r.body.error) || 'not-in-team')
  : r.status === 404 ? 'missing' : r.status === 409 ? ((r.body && r.body.error) || 'conflict') : r.status === 400 ? 'invalid' : 'server');
const localId = root => platform.projectId(platform.localBrief(root).repo);
const idOf = (root, id) => (id === 'local' ? localId(root) : String(id || ''));
const cut = (s, n) => String(s == null ? '' : s).slice(0, n);

// ── Aufgaben ────────────────────────────────────────────────────────────────

/** The board of this project as the platform shows it: active flows, their steps, every card in them. */
function snapshot(root) {
  const flows = require('./flows.js');
  const kinds = require('./kinds.js');
  const cfg = flows.loadWorkflowConfig(root);
  const on = cfg.flows.filter(x => x.on);
  const kindList = kinds.loadAllTaskTypes(root);
  const byKind = Object.fromEntries(kindList.map(k => [k.id, k]));
  const ids = new Set(on.map(f => f.id));
  const tasks = [];
  const H = require('./hierarchy');
  for (const t of flows.scanAllTasks(root, cfg)) {
    if (!ids.has(t.flow)) continue;
    const k = byKind[t.kind];
    const fields = {};
    for (const c of (k && k.card) || []) {
      const v = (t.fields || {})[c];
      if (v !== undefined && v !== null && String(v) !== '') fields[cut(c, 60)] = cut(v, 200);
    }
    // who is on it: a field of type person, else the usual names
    const personField = k && (k.fields || []).find(f => f.type === 'person' && (t.fields || {})[f.id]);
    const owner = personField ? t.fields[personField.id] : OWNER.map(n => (t.fields || {})[n]).find(Boolean);
    // where it stands in the tree (lib/hierarchy.js, contract 1.32)
    const f = t.fields || {};
    const parent = /^T-[0-9A-Z]{4}$/.test(String(f.parent || '').toUpperCase()) ? String(f.parent).toUpperCase() : '';
    const links = H.idList(f.links).filter(x => /^T-[0-9A-Z]{4}$/.test(x)).slice(0, 50);
    tasks.push({ key: cut(t.key, 300), ...(t.id ? { id: t.id } : {}), title: cut(t.title, 300), ...(t.kind ? { kind: cut(t.kind, 80) } : {}),
      flow: t.flow, step: t.step, ...(owner ? { owner: cut(owner, 120) } : {}), ...(Object.keys(fields).length ? { fields } : {}),
      ...(parent ? { parent } : {}), ...(f.iteration ? { iteration: cut(H.toValue('iteration', f.iteration), 80) } : {}), ...(links.length ? { links } : {}) });
  }
  const its = H.readIterations(root);
  return {
    flows: on.map(f => ({ id: f.id, name: cut(f.name, 120), ...(f.info ? { info: cut(f.info, 1000) } : {}),
      steps: f.steps.map(s => ({ key: cut(s.key, 80), n: s.n, name: cut(s.name, 120), folder: flows.stepFolderName(s),
        ...(s.what ? { what: cut(s.what, 400) } : {}), ...(s.row === 2 ? { row: 2 } : {}), ...(['s', 'm', 'l'].includes(s.w) ? { w: s.w } : {}) })) })),
    kinds: kindList.map(k => ({ id: cut(k.id, 80), name: cut(k.name, 120), ...((k.contains || []).length ? { contains: k.contains.slice(0, 20).map(c => cut(c, 80)) } : {}) })),
    tasks: tasks.slice(0, 2000),
    ...(its.releases.length ? { iterations: its.releases.slice(0, 50).map(r => ({ name: cut(r.name, 120), sprints: r.sprints.slice(0, 100).map(s => ({ id: cut(s.id, 80), name: cut(s.name, 120), ...(s.start ? { start: s.start } : {}), ...(s.end ? { end: s.end } : {}), ...(s.closed ? { closed: true } : {}) })) })) } : {}),
  };
}

async function board(root, id) {
  if (id === 'local') {
    const b = { project: 'local', ...snapshot(root), ops: [], mayChange: true };
    const pid = localId(root);
    // what waits for this project on the platform, and who reported last
    if (platform.connection(root).url && pid) {
      const r = await platform.callAs(root, 'GET', `/projects/${pid}/board`);
      if (r.status === 200 && r.body) Object.assign(b, { ops: r.body.ops, ...(r.body.reportedBy ? { reportedBy: r.body.reportedBy, at: r.body.at } : {}) });
    }
    return { source: 'local', board: b };
  }
  if (!PID.test(String(id))) return { error: 'missing' };
  const r = await platform.ask(root, `/projects/${id}/board`);
  // F step 2: a project whose repo the internal reads: the board from the repo (the same reader as the own board);
  // the waiting changes and who may change still come from the server until step 3 writes them back as a commit
  if (r.source === 'server') {
    const m = await require('./platform-repo').materialize(root, id).catch(() => null);
    if (m && m.ok) {
      const server = r.status === 200 && r.body ? r.body : {};
      return { source: 'repo', board: { project: id, ...snapshot(m.dir), ops: server.ops || [], mayChange: !!server.mayChange,
        fromRepo: { branch: m.branch, commit: m.commit, message: m.message, at: m.readAt, write: m.write, prs: m.prs } } };
    }
  }
  return r.status === 200 && r.body ? { source: r.source, board: r.body } : { source: r.source, error: failed(r) };
}

// one change here, like the own board does it (engine/ui.js /api/tasks/move and /new); commit false: only the files
// (F step 3 runs it on a copy of the repo's snapshot, engine/lib/platform-repo.js writeBack)
function runHere(root, o, commit = require('./flows').isGitRepository(root)) {
  const flows = require('./flows.js');
  if (o.op === 'move') {
    const t = flows.moveTaskToStep(root, o.task, o.step, { commit, push: false, queue: true });
    return { result: t.id || '' };
  }
  // 1.32: parent, iteration, links of a task (given ones only; '' takes one away) — checked like in the workbench
  if (o.op === 'set') {
    const given = Object.fromEntries(HIER.filter(k => o[k] !== undefined).map(k => [k, o[k]]));
    const t = flows.setTaskFields(root, o.task, given, { commit, push: false });
    return { result: t.task.id || '' };
  }
  // 1.32: Sprint abschließen — the open tasks of iteration go to `to`
  if (o.op === 'sprint') {
    const H = require('./hierarchy');
    const r = H.closeSprint(root, o.iteration, o.to || '', { commit, push: false });
    if (!r.ok) throw new Error(H.message(root, { code: r.error, id: r.id, known: r.known }));
    return { result: String(r.moved) };
  }
  const t = flows.addNewTask(root, { title: o.title, kind: o.kind || '', flow: o.flow || '', parent: o.parent || '', iteration: o.iteration || '', ...(o.body ? { body: String(o.body) } : {}), commit, push: false });
  return { result: t.id || '' };
}

const HIER = ['parent', 'iteration', 'links'];
const OPS = ['move', 'new', 'set', 'sprint'];

async function op(root, id, body = {}) {
  const o = { op: OPS.includes(body.op) ? body.op : 'move', task: cut(body.task, 300), step: cut(body.step, 160), title: cut(String(body.title || '').trim(), 300), kind: cut(body.kind, 80), flow: cut(body.flow, 80) };
  // parent/iteration/links: only the ones given (an empty one takes it away); to: the sprint the open ones go to
  for (const k of HIER) if (body[k] !== undefined && body[k] !== null) o[k] = cut(String(body[k]).trim(), k === 'links' ? 600 : 80);
  if (body.to !== undefined) o.to = cut(String(body.to || '').trim(), 80);
  // 1.62: a new task with its text (a result of an agent)
  if (o.op === 'new' && body.body) o.body = cut(String(body.body).trim(), 8000);
  if (o.op === 'move' && (!o.task || !o.step)) return { ok: false, error: 'invalid' };
  if (o.op === 'new' && !o.title) return { ok: false, error: 'invalid' };
  if (o.op === 'set' && (!o.task || !HIER.some(k => o[k] !== undefined))) return { ok: false, error: 'invalid' };
  if (o.op === 'sprint' && !o.iteration) return { ok: false, error: 'invalid' };
  if (id === 'local') {
    try { const r = runHere(root, o); sync(root).catch(() => {}); return { ok: true, here: true, ...r }; }
    catch (e) { return { ok: false, error: 'task', detail: e.message }; }
  }
  if (!platform.connection(root).url) return { ok: false, error: 'not-connected' };
  if (!PID.test(String(id))) return { ok: false, error: 'missing' };
  const send = { op: o.op };
  for (const k of ['task', 'step', 'title', 'kind', 'flow', 'body']) if (o[k]) send[k] = o[k];
  // set: an empty value goes too (it takes the line away); new: only when given
  for (const k of [...HIER, 'to']) if (o[k] !== undefined && (o[k] || o.op === 'set' || (k === 'to' && o.op === 'sprint'))) send[k] = o[k];
  const r = await platform.callAs(root, 'POST', `/projects/${id}/board/ops`, send);
  return r.status === 201 ? { ok: true, op: r.body } : { ok: false, error: failed(r) };
}

/**
 * A board change that failed on the way (the task was moved meanwhile …): again — it waits for a workbench of the team
 * once more (this one, for the own project, tries at once) — or discard it (1.19). Only a failed one; when it is no
 * longer failed (someone else was quicker) that is fine too: the board shows how it is now.
 */
async function opAgain(root, id, opId, how) {
  if (!platform.connection(root).url) return { ok: false, error: 'not-connected' };
  const pid = id === 'local' ? localId(root) : String(id);
  if (!PID.test(String(pid || '')) || !/^[A-Za-z0-9_-]{1,80}$/.test(String(opId || ''))) return { ok: false, error: 'missing' };
  const at = `/projects/${pid}/board/ops/${opId}`;
  const r = how === 'discard' ? await platform.callAs(root, 'DELETE', at) : await platform.callAs(root, 'POST', at, { state: 'waiting' });
  if (r.status === 409) return { ok: true, changed: true };
  if (r.status !== (how === 'discard' ? 204 : 200)) return { ok: false, error: failed(r) };
  if (how !== 'discard' && id === 'local') sync(root).catch(() => {});
  return { ok: true };
}

let lastSent = '';
let lastSeen = '';
let syncing = null;
let again = false;

/**
 * Send what changed on this project's board, fetch what others changed, report the whole board when this copy is the
 * newest, then run what waits for a workbench of the team (engine/lib/platform-board-abo.js).
 */
function sync(root) {
  if (syncing) { again = true; return syncing; }
  syncing = doSync(root).finally(() => {
    syncing = null;
    if (again) { again = false; sync(root).catch(() => {}); }
  });
  return syncing;
}

/** The files of the project changed: only when that touched the board does anything go over the network. */
function boardTouched(root) {
  if (!require('./sharing').loadPersonalSettings(root).platformUrl) return Promise.resolve(null);
  const seen = crypto.createHash('sha1').update(JSON.stringify(snapshot(root))).digest('hex');
  if (seen === lastSeen) return Promise.resolve(null);
  lastSeen = seen;
  return sync(root);
}

// the whole board, with what others changed and this copy does not have yet: a report must not undo that
async function reportWhole(root, pid, st, snap, board, out) {
  const abo = require('./platform-board-abo');
  const head = abo.headOf(root);
  if (!abo.mayReport(root, board, head)) return true;
  const body = abo.withLayer(snap, st);
  const hash = crypto.createHash('sha1').update(pid + JSON.stringify(body)).digest('hex');
  if (hash === lastSent) return true;
  const r = await platform.callAs(root, 'PUT', `/projects/${pid}/board`, { ...body, ...(head ? { head } : {}), ...(Number.isInteger(st.last) ? { seen: st.last } : {}) });
  if (r.status !== 204) return false;
  lastSent = hash;
  out.reported = true;
  return true;
}

async function doSync(root) {
  const abo = require('./platform-board-abo');
  const out = { reported: false, ran: [], layerChanged: false };
  const pe = require('./sharing').loadPersonalSettings(root);
  if (!pe.platformUrl) return out;
  const me = platform.localBrief(root);
  const pid = localId(root);
  if (!me.shown || !pid) { abo.forget(root); return out; }
  let snap = snapshot(root);
  const st = abo.load(root, pe.platformUrl, pid);
  const layerBefore = JSON.stringify(st.layer);
  // F step 4: the internal reads this project's repo (board.repo): no picture and no single changes go out any more;
  // only the changes that wait are still run here while writing back is off (the server hands them out then)
  const repoBoard = await platform.callAs(root, 'GET', `/projects/${pid}/board`);
  const viaRepo = repoBoard.status === 200 && repoBoard.body && repoBoard.body.repo;
  if (viaRepo) out.repo = true;
  else {
    const pushed = await abo.push(root, pid, st, snap);
    abo.save(root, st);
    out.sent = pushed.sent;
  }
  const b = viaRepo ? repoBoard : await platform.callAs(root, 'GET', `/projects/${pid}/board`);
  if (b.status !== 200 || !b.body) return { ...out, error: failed(b) };
  if (!viaRepo) {
    await abo.catchUp(root, pid, st, snap, b.body);
    out.layerChanged = JSON.stringify(st.layer) !== layerBefore;
    abo.save(root, st);
    if (!(await reportWhole(root, pid, st, snap, b.body, out))) return { ...out, error: 'not-in-team' };
  }
  if (!b.body.mayChange) return out;
  for (const o of b.body.ops.filter(x => x.state === 'waiting' || x.state === 'running')) {
    const claim = await platform.callAs(root, 'POST', `/projects/${pid}/board/ops/${o.id}`, { state: 'running' });
    if (claim.status !== 200) continue;   // another workbench has it
    let done;
    try { done = { state: 'done', ...runHere(root, o) }; }
    catch (e) { done = { state: 'failed', error: cut(e.message, 500) }; }
    if (!done.result) delete done.result;
    await platform.callAs(root, 'POST', `/projects/${pid}/board/ops/${o.id}`, done);
    out.ran.push({ id: o.id, state: done.state });
  }
  // what ran changed the board: everyone hears it at once
  if (out.ran.length && !viaRepo) {
    snap = snapshot(root);
    await abo.push(root, pid, st, snap);
    abo.save(root, st);
    await reportWhole(root, pid, st, snap, b.body, out);
  }
  return out;
}

// ── Chat: project channels, direct chats (1.14) ────────────────────────────

const CH = /^[a-z0-9][a-z0-9-]{0,39}$/;
const DM = /^d-[a-f0-9]{14}$/;
const PERSON = /^[A-Za-z0-9_-]{1,80}$/;
const chatPath = (pid, channel) => (channel && channel !== 'allgemein' ? `/projects/${pid}/channels/${channel}/chat` : `/projects/${pid}/chat`);

async function chat(root, id, before = '', channel = '') {
  const pid = idOf(root, id);
  if (!PID.test(pid) || (channel && !CH.test(channel))) return { messages: [], error: 'missing' };
  if (before && Number.isNaN(Date.parse(before))) return { messages: [], error: 'invalid' };
  const q = { limit: '50', ...(before ? { before: new Date(before).toISOString() } : {}) };
  const [r, n] = await Promise.all([platform.ask(root, chatPath(pid, channel), q), channel && channel !== 'allgemein' ? null : platform.ask(root, '/news', { project: pid, ...q })]);
  if (r.status !== 200 || !r.body) return { source: r.source, messages: [], error: failed(r) };
  return { source: r.source, project: pid, ...r.body, news: n && n.status === 200 && n.body ? n.body.news : [] };
}

// 1.45 (T-8945): the ids of files from the conversation's store (lib/platform-files.js chatUpload); with them text may be empty
const fileIds = f => (Array.isArray(f) ? f.map(String).filter(x => /^f-[0-9a-f]{12}$/.test(x)).slice(0, 10) : []);
async function say(root, id, text, channel = '', item = '', files = []) {
  const pid = idOf(root, id);
  if (!platform.connection(root).url) return { ok: false, error: 'not-connected' };
  if (!PID.test(pid) || (channel && !CH.test(channel))) return { ok: false, error: 'missing' };
  const t = String(text || '').trim(), f = fileIds(files);
  if (!t && !f.length) return { ok: false, error: 'invalid' };
  const r = await platform.callAs(root, 'POST', chatPath(pid, channel), { text: t.slice(0, 4000), ...(item ? { item: String(item) } : {}), ...(f.length ? { files: f } : {}) });
  return r.status === 201 ? { ok: true, message: r.body } : { ok: false, error: failed(r) };
}

async function channels(root, id) {
  const pid = idOf(root, id);
  if (!PID.test(pid)) return { channels: [], error: 'missing' };
  if (!platform.connection(root).url) return { source: 'mock', project: pid, channels: [{ id: 'allgemein', name: 'allgemein' }], mayCreate: false };
  const r = await platform.callAs(root, 'GET', `/projects/${pid}/channels`);
  return r.status === 200 && r.body ? { source: 'server', project: pid, ...r.body } : { channels: [{ id: 'allgemein', name: 'allgemein' }], error: failed(r) };
}

async function createChannel(root, id, name, about = '') {
  const pid = idOf(root, id);
  if (!platform.connection(root).url) return { ok: false, error: 'not-connected' };
  if (!PID.test(pid) || !String(name || '').trim()) return { ok: false, error: 'invalid' };
  const r = await platform.callAs(root, 'POST', `/projects/${pid}/channels`, { name: cut(String(name).trim(), 60), ...(String(about || '').trim() ? { about: cut(String(about).trim(), 300) } : {}) });
  return r.status === 201 ? { ok: true, channel: r.body } : { ok: false, error: failed(r) };
}

async function direct(root) {
  if (!platform.connection(root).url) return { chats: [], error: 'not-connected' };
  const r = await platform.callAs(root, 'GET', '/direct');
  const me = (platform.connection(root).person || {}).id || '';
  return r.status === 200 && r.body ? { me, ...r.body } : { chats: [], error: failed(r) };
}

async function openDirect(root, people) {
  if (!platform.connection(root).url) return { ok: false, error: 'not-connected' };
  const ids = (Array.isArray(people) ? people : []).map(String).filter(x => PERSON.test(x)).slice(0, 20);
  if (!ids.length) return { ok: false, error: 'invalid' };
  const r = await platform.callAs(root, 'POST', '/direct', { people: ids });
  return r.status === 200 ? { ok: true, chat: r.body } : { ok: false, error: failed(r) };
}

async function directChat(root, dm, before = '') {
  if (!platform.connection(root).url) return { messages: [], error: 'not-connected' };
  if (!DM.test(String(dm)) || (before && Number.isNaN(Date.parse(before)))) return { messages: [], error: 'missing' };
  const qs = new URLSearchParams({ limit: '50', ...(before ? { before: new Date(before).toISOString() } : {}) }).toString();
  const r = await platform.callAs(root, 'GET', `/direct/${dm}/chat?${qs}`);
  return r.status === 200 && r.body ? { source: 'server', dm, ...r.body } : { messages: [], error: failed(r) };
}

async function sayDirect(root, dm, text, item = '', files = []) {
  if (!platform.connection(root).url) return { ok: false, error: 'not-connected' };
  const t = String(text || '').trim(), f = fileIds(files);
  if (!DM.test(String(dm)) || (!t && !f.length)) return { ok: false, error: 'invalid' };
  // 1.37: a card here too; who in the chat does not see it comes back (not-visible, people)
  const r = await platform.callAs(root, 'POST', `/direct/${dm}/chat`, { text: t.slice(0, 4000), ...(item ? { item: String(item) } : {}), ...(f.length ? { files: f } : {}) });
  if (r.status === 400 && r.body && r.body.error === 'not-visible') return { ok: false, error: 'not-visible', people: r.body.people || [] };
  return r.status === 201 ? { ok: true, message: r.body } : { ok: false, error: failed(r) };
}

// ── Puzzles schicken (1.37, design entwicklung/design/puzzles-senden.html) ──
const ITEM = /^[a-z]+\/[^/\s]+$/;
/**
 * An item to people (their direct chat), project chats ("local": this project) and topic channels, with a line of
 * text: { ok, sent: [{ ok, person|project|topic, error? }] }. A puzzle of this project that is not on the server yet
 * answers { ok: false, error: 'not-shared' } — with upload: true it goes up first, only for the people it is sent to
 * (grant people), never into the catalog. Who does not see it is in sent with error not-visible: give(…) adds them.
 */
async function sendItem(root, input = {}) {
  if (!platform.connection(root).url) return { ok: false, error: 'not-connected' };
  const id = String(input.id || (input.kind && input.name ? input.kind + '/' + input.name : ''));
  if (!ITEM.test(id)) return { ok: false, error: 'invalid' };
  const to = (Array.isArray(input.to) ? input.to : []).slice(0, 20).map(t => {
    const o = t && typeof t === 'object' ? t : {};
    if (o.person) return { person: String(o.person) };
    if (o.project) return { project: idOf(root, String(o.project)), ...(o.channel ? { channel: String(o.channel) } : {}) };
    if (o.topic) return { topic: String(o.topic) };
    return null;
  }).filter(Boolean);
  if (!to.length) return { ok: false, error: 'invalid' };
  const text = String(input.text || '').trim().slice(0, 4000);
  const go = () => platform.callAs(root, 'POST', `/items/${id}/send`, { to, ...(text ? { text } : {}) });
  let r = await go();
  if (r.status === 404) {
    // not on the server: one of this project's puzzles?
    const [kind, name] = id.split('/');
    const share = require('./platform-share');
    if (!share.find(root, { kind, name })) return { ok: false, error: 'missing' };
    if (input.upload !== true) return { ok: false, error: 'not-shared', id };
    const people = to.filter(t => t.person).map(t => t.person);
    if (!people.length) return { ok: false, error: 'only-people', id };
    const up = await share.submit(root, { items: [{ kind, name }], people });
    const one = (up.results || [])[0];
    if (!one || !one.ok) return { ok: false, error: (one && one.error) || up.error || 'server', id };
    r = await go();
  }
  return r.status === 200 && r.body ? { ok: r.body.sent.every(s => s.ok), id, sent: r.body.sent } : { ok: false, id, error: failed(r) };
}
/** Give an item to single people besides its grant (operators, admins; with grant people the people in it). */
async function give(root, id, people) {
  if (!platform.connection(root).url) return { ok: false, error: 'not-connected' };
  const ids = (Array.isArray(people) ? people : [people]).map(String).filter(x => PERSON.test(x)).slice(0, 20);
  if (!ITEM.test(String(id)) || !ids.length) return { ok: false, error: 'invalid' };
  const r = await platform.callAs(root, 'POST', `/items/${id}/people`, { people: ids });
  return r.status === 200 ? { ok: true, item: r.body } : { ok: false, error: r.status === 403 ? 'not-operator' : failed(r) };
}

// ── Lesestand (1.16): what is unread, kept per person on the server ──
const TZ = /^(UTC|[A-Za-z_]+(\/[A-Za-z0-9_+-]+){1,2})$/;
/** A conversation as the server names it: <project>, <project>#<channel>, @<dm>. */
function convOf(root, c = {}) {
  if (c.dm) return DM.test(String(c.dm)) ? '@' + c.dm : '';
  // Reden C: the channel of a topic
  if (c.topic) return /^[^/#@~]{1,80}(\/[^/#@~]{1,80}){0,9}$/.test(String(c.topic)) ? '~' + c.topic : '';
  const pid = idOf(root, String(c.id || ''));
  if (!PID.test(pid) || (c.channel && !CH.test(String(c.channel)))) return '';
  return c.channel && c.channel !== 'allgemein' ? pid + '#' + c.channel : pid;
}
async function unread(root) {
  if (!platform.connection(root).url) return { unread: [], total: 0, error: 'not-connected' };
  const r = await platform.callAs(root, 'GET', '/unread');
  return r.status === 200 && r.body ? r.body : { unread: [], total: 0, error: failed(r) };
}
async function markRead(root, c = {}) {
  if (!platform.connection(root).url) return { ok: false, error: 'not-connected' };
  const conv = convOf(root, c);
  if (!conv) return { ok: false, error: 'invalid' };
  const r = await platform.callAs(root, 'PUT', '/read', { conv, ...(c.at && !Number.isNaN(Date.parse(c.at)) ? { at: new Date(c.at).toISOString() } : {}) });
  return r.status === 204 ? { ok: true, conv } : { ok: false, error: failed(r) };
}

// ── Mitteilungen (1.60, design trinity-design/screens/internal/mitteilungen.html) ──
//
// What concerns the person, kept 30 days on the server with its read state (the same number on every computer and in
// the browser): GET /me/notifications/list, POST /me/notifications/read. The workbench adds what it knows itself —
// newer versions of puzzles this project took from trinity-community (event "update", local: true) — on the first
// page only, with their read state here (.cache/platform/notes-read.json). Without a connected internal only those.
//
//   notifications(root, { limit, before, local })  { ok, items, unread, server, local, more, connected, error? }
//   readNotifications(root, { ids, all }, { local }) { ok, unread, server (null: not asked), local }
const NOTE_ID = /^n-[0-9a-f]{12}$/;
const LOCAL_NOTE = /^l-[0-9a-f]{12}$/;
const NOTE_EVENTS = ['invite', 'missed', 'mention', 'direct', 'review', 'channel', 'update', 'results'];   // results: 1.62
const NOTE_KEEP = 30 * 864e5;
const LOCAL_TTL = 10 * 60000;          // the community is asked at most every 10 minutes
const localSeen = new Map();           // root → { at, ups }
const notesFile = root => path.join(root, '.cache', 'platform', 'notes-read.json');
function notesState(root) {
  try { const s = JSON.parse(fs.readFileSync(notesFile(root), 'utf8')); return { read: s.read || {}, seen: s.seen || {} }; } catch { return { read: {}, seen: {} }; }
}
function keepNotes(root, s, current) {
  const now = Date.now(), live = new Set(current.map(x => x.id));
  const fresh = m => Object.fromEntries(Object.entries(m).filter(([id, at]) => live.has(id) || now - Date.parse(at) < NOTE_KEEP).slice(-500));
  try {
    fs.mkdirSync(path.dirname(notesFile(root)), { recursive: true });
    fs.writeFileSync(notesFile(root), JSON.stringify({ read: fresh(s.read), seen: fresh(s.seen) }, null, 2) + '\n');
  } catch { /* the list still answers; the read state is kept next time */ }
}
/** What the workbench knows itself: community updates and the agents' results (event "results"). */
async function localNotes(root) {
  return [...await communityNotes(root), ...runNotes(root), ...needNotes(root)];
}
/**
 * Ergebnisse von Agents (lib/agent-results.js): a run of this project with results tells the person, as the agent
 * wants it (notifyOn: results — when it brought results, always — after every run, never). Read once its results are
 * all decided on. The runs of the last 14 days, at most 20 entries.
 */
function runNotes(root) {
  const A = require('./agent-runs');
  const s = notesState(root);
  const since = Date.now() - 14 * 864e5;
  const items = [];
  let changed = false;
  for (const d of A.list(root)) {
    if (d.notifyOn === 'never') continue;
    for (const r of A.runsOf(root, d.id, { limit: 10 })) {
      if (['running', 'waiting', 'queued'].includes(r.status) || r.test) continue;
      const at = r.end || r.start;
      if (!at || Number.isNaN(Date.parse(at)) || Date.parse(at) < since) continue;
      const res = r.results || { total: 0, open: 0 };
      if (d.notifyOn !== 'always' && !res.total) continue;
      const id = 'l-' + crypto.createHash('sha1').update('run:' + d.id + '/' + r.run).digest('hex').slice(0, 12);
      if (!s.seen[id]) { s.seen[id] = new Date().toISOString(); changed = true; }
      items.push({ id, event: 'results', at: new Date(at).toISOString(), text: cut(r.title || '', 300), where: d.id, read: !!s.read[id] || (res.total > 0 && !res.open), local: true,
        agentRun: { id: d.id, run: r.run, open: res.open, total: res.total, status: r.status } });
    }
  }
  if (changed) keepNotes(root, s, items);
  return items.sort((a, b) => Date.parse(b.at) - Date.parse(a.at)).slice(0, 20);
}
/**
 * T-QBSY: what of the agent runs waits for the person („Braucht dich“, lib/agent-run-needs.js) and belongs in the bell:
 * a question of a running run (run-ask) and a failed run not looked at yet (run-failed). Unread while it waits; gone
 * once answered or looked at. Results and missed runs have their own ways (runNotes, the page).
 */
function needNotes(root) {
  let items = [];
  try { items = require('./agent-run-needs').needs(root).items; } catch { return []; }
  return items.filter(n => n.kind === 'approval' || n.kind === 'failed').map(n => {
    const key = n.kind === 'approval' ? 'ask:' + n.id + '/' + n.run + '/' + n.approval : 'failed:' + n.id + '/' + n.run;
    const id = 'l-' + crypto.createHash('sha1').update(key).digest('hex').slice(0, 12);
    return { id, event: n.kind === 'approval' ? 'run-ask' : 'run-failed', at: new Date(Date.parse(n.at) || Date.now()).toISOString(),
      text: cut(n.kind === 'approval' ? n.what : '', 300), where: n.agent || n.id, read: false, local: true, agentRun: { id: n.id, run: n.run, status: n.status || 'waiting' } };
  });
}
/** Newer versions of what this project took from trinity-community, as entries of the list. */
async function communityNotes(root) {
  const cm = require('./community');
  if (!cm.connection(root).url) return [];
  const c = localSeen.get(root);
  let ups = c && Date.now() - c.at < LOCAL_TTL ? c.ups : null;
  if (!ups) {
    try { ups = (await cm.updates(root)).updates || []; } catch { ups = c ? c.ups : []; }
    localSeen.set(root, { at: Date.now(), ups });
  }
  const s = notesState(root);
  let changed = false;
  const items = ups.map(u => {
    const id = 'l-' + crypto.createHash('sha1').update('community:' + u.id).digest('hex').slice(0, 12);
    if (!s.seen[id]) { s.seen[id] = new Date().toISOString(); changed = true; }
    const at = u.sharedAt && !Number.isNaN(Date.parse(u.sharedAt)) ? new Date(u.sharedAt).toISOString() : s.seen[id];
    return { id, event: 'update', at, text: cut(u.folder || u.name, 300), where: 'trinity-community', ref: { version: u.latestV }, read: !!s.read[id], local: true,
      community: { id: String(u.id), url: String(u.url || ''), kind: String(u.kind || ''), have: u.haveV || 0, latest: u.latestV || 0, by: String(u.by || '') } };
  });
  if (changed) keepNotes(root, s, items);
  return items;
}
const noteOk = x => x && typeof x === 'object' && NOTE_ID.test(String(x.id)) && NOTE_EVENTS.includes(x.event) && !Number.isNaN(Date.parse(x.at));
async function notifications(root, q = {}) {
  const limit = Math.min(100, Math.max(1, parseInt(q.limit, 10) || 50));
  const before = q.before && !Number.isNaN(Date.parse(q.before)) ? new Date(q.before).toISOString() : '';
  const connected = !!platform.connection(root).url;
  let list = { items: [], unread: 0, more: false }, error = '';
  if (connected) {
    const r = await platform.callAs(root, 'GET', '/me/notifications/list?' + new URLSearchParams({ limit: String(limit), ...(before ? { before } : {}) }).toString());
    if (r.status === 200 && r.body && Array.isArray(r.body.items)) list = { items: r.body.items.filter(noteOk), unread: Math.max(0, Number(r.body.unread) || 0), more: !!r.body.more };
    else error = failed(r);
  }
  const mine = q.local === false || before ? [] : await localNotes(root);
  const local = mine.filter(x => !x.read).length;
  const items = [...list.items, ...mine].sort((a, b) => Date.parse(b.at) - Date.parse(a.at));
  return { ok: !error, items, unread: list.unread + local, server: list.unread, local, more: list.more, connected, ...(error ? { error } : {}) };
}
async function readNotifications(root, body = {}, q = {}) {
  const all = body.all === true;
  const ids = Array.isArray(body.ids) ? [...new Set(body.ids.map(String))].slice(0, 200) : [];
  if (!all && !ids.length) return { ok: false, error: 'invalid' };
  let local = 0;
  if (q.local !== false) {
    const current = await localNotes(root);
    const s = notesState(root), now = new Date().toISOString();
    for (const x of current) if ((all || ids.includes(x.id)) && !s.read[x.id]) s.read[x.id] = now;
    keepNotes(root, s, current);
    local = current.filter(x => !s.read[x.id]).length;
  }
  const theirs = ids.filter(x => NOTE_ID.test(x));
  let server = null, error = '';
  if (platform.connection(root).url && (all || theirs.length)) {
    const r = await platform.callAs(root, 'POST', '/me/notifications/read', all ? { all: true } : { ids: theirs });
    if (r.status === 200 && r.body) server = Math.max(0, Number(r.body.unread) || 0); else error = failed(r);
  }
  return { ok: !error, server, local, ...(server === null ? {} : { unread: server + local }), ...(error ? { error } : {}) };
}

/** Da, beschäftigt, nicht stören: kept per person, sent with the next heartbeat (and at once). */
async function setStatus(root, status) {
  const s = ['here', 'busy', 'dnd'].includes(status) ? status : 'here';
  require('./sharing').storePersonalSettings(root, { presenceStatus: s });
  await platform.presenceBeat(root).catch(() => {});
  return { ok: true, status: s };
}

// ── Calls ───────────────────────────────────────────────────────────────────

async function calls(root, id) {
  const pid = idOf(root, id);
  if (!PID.test(pid)) return { calls: [], error: 'missing' };
  const r = await platform.ask(root, `/projects/${pid}/calls`);
  const me = (platform.connection(root).person || {}).id || '';
  return r.status === 200 && r.body ? { source: r.source, project: pid, me, ...r.body } : { source: r.source, calls: [], error: failed(r) };
}

/** Calls I am in or that ring for me (after a reload: show the ringing again, rejoin). */
async function myCalls(root) {
  if (!platform.connection(root).url) return { calls: [] };
  const r = await platform.callAs(root, 'GET', '/calls');
  const me = (platform.connection(root).person || {}).id || '';
  return r.status === 200 && r.body ? { me, ...r.body } : { calls: [], error: failed(r) };
}

const SIGNS = ['👍', '❤️', '😂', '🎉', '👀', '✅'];
const LEADS = ['mute', 'mute-all', 'camera', 'hand-down', 'remove', 'lead', 'lobby', 'admit', 'deny'];
const EXT = /^[a-z0-9][a-z0-9-]{0,39}$/;

async function call(root, body = {}) {
  if (!platform.connection(root).url) return { ok: false, error: 'not-connected' };
  const a = String(body.action || '');
  const c = String(body.call || '');
  const done = (r, okStatus) => (r.status === okStatus ? { ok: true, ...(r.body && typeof r.body === 'object' ? r.body : {}), me: (platform.connection(root).person || {}).id || '' } : { ok: false, error: failed(r) });
  const people = () => (Array.isArray(body.to) ? body.to : []).map(String).filter(x => PERSON.test(x)).slice(0, 11);
  if (a === 'start') {
    const pid = idOf(root, body.id);
    if (!PID.test(pid)) return { ok: false, error: 'missing' };
    const task = /^[A-Z][A-Z0-9-]{1,19}$/.test(String(body.task || '')) ? String(body.task) : '';
    const channel = CH.test(String(body.channel || '')) && body.channel !== 'allgemein' ? String(body.channel) : '';
    return done(await platform.callAs(root, 'POST', `/projects/${pid}/calls`, { ...(task ? { task } : {}), ...(channel ? { channel } : {}) }), 201);
  }
  // call people: it rings for them
  if (a === 'people') {
    const to = people();
    if (!to.length) return { ok: false, error: 'invalid' };
    return done(await platform.callAs(root, 'POST', '/calls', { to }), 201);
  }
  if (a === 'meeting') {
    if (!/^m-[a-f0-9]{12}$/.test(String(body.meeting || ''))) return { ok: false, error: 'missing' };
    return done(await platform.callAs(root, 'POST', `/meetings/${body.meeting}/join`), 200);
  }
  if (!CID.test(c)) return { ok: false, error: 'missing' };
  if (a === 'join') {
    const r = await platform.callAs(root, 'POST', `/calls/${c}/join`);
    // 1.31: the lobby is on and I am not in the team: wait at the door
    if (r.status === 202) return { ok: true, waiting: true, call: c, me: (platform.connection(root).person || {}).id || '' };
    return done(r, 200);
  }
  if (a === 'leave') return done(await platform.callAs(root, 'POST', `/calls/${c}/leave`), 204);
  if (a === 'decline') return done(await platform.callAs(root, 'POST', `/calls/${c}/decline`), 204);
  if (a === 'ring') {
    const to = people();
    if (!to.length) return { ok: false, error: 'invalid' };
    return done(await platform.callAs(root, 'POST', `/calls/${c}/ring`, { to }), 200);
  }
  if (a === 'signal') {
    const d = body.data || {};
    if (!['offer', 'answer', 'candidate'].includes(d.type)) return { ok: false, error: 'invalid' };
    const data = { type: d.type, ...(d.sdp ? { sdp: cut(d.sdp, 20000) } : {}), ...(d.candidate && typeof d.candidate === 'object' ? { candidate: d.candidate } : {}) };
    return done(await platform.callAs(root, 'POST', `/calls/${c}/signal`, { to: cut(body.to, 80), data }), 204);
  }
  // F: I share my screen or stop; it becomes the big area for everyone
  // I: my way into the call's media server (LiveKit token, Jitsi room) after the call moved there
  if (a === 'media') { const r = await platform.callAs(root, 'POST', `/calls/${c}/media`); return r.status === 200 && r.body ? { ok: true, media: r.body } : { ok: false, error: failed(r) }; }
  if (a === 'screen') return done(await platform.callAs(root, 'POST', `/calls/${c}/screen`, { on: !!body.on }), 200);
  // calls v2 (1.31): my mic, camera, hand; a sign; the lead; an extension's data, kept state, stage
  if (a === 'me') {
    const b = {};
    for (const k of ['mic', 'cam', 'hand']) if (typeof body[k] === 'boolean') b[k] = body[k];
    return done(await platform.callAs(root, 'POST', `/calls/${c}/me`, b), 200);
  }
  if (a === 'react') {
    if (!SIGNS.includes(body.sign)) return { ok: false, error: 'invalid' };
    return done(await platform.callAs(root, 'POST', `/calls/${c}/react`, { sign: body.sign }), 204);
  }
  if (a === 'lead') {
    if (!LEADS.includes(body.do)) return { ok: false, error: 'invalid' };
    const who = PERSON.test(String(body.person || '')) ? String(body.person) : '';
    return done(await platform.callAs(root, 'POST', `/calls/${c}/lead`, { action: body.do, ...(who ? { person: who } : {}), ...(typeof body.on === 'boolean' ? { on: body.on } : {}) }), 200);
  }
  if (a === 'ext') {
    if (!EXT.test(String(body.ext || ''))) return { ok: false, error: 'invalid' };
    const b = { ext: body.ext };
    if ('data' in body) b.data = body.data;
    if (typeof body.keep === 'boolean') b.keep = body.keep;
    if (typeof body.stage === 'boolean') b.stage = body.stage;
    return done(await platform.callAs(root, 'POST', `/calls/${c}/ext`, b), 200);
  }
  if (a === 'agree') return done(await platform.callAs(root, 'PUT', `/calls/${c}/transcript`, { agree: !!body.agree }), 200);
  if (a === 'line') {
    const text = String(body.text || '').trim();
    if (!text) return { ok: false, error: 'invalid' };
    return done(await platform.callAs(root, 'POST', `/calls/${c}/transcript`, { at: new Date().toISOString(), text: text.slice(0, 2000) }), 204);
  }
  return { ok: false, error: 'invalid' };
}

// ── Kalender (A10) ──────────────────────────────────────────────────────────

const MID = /^m-[a-f0-9]{12}$/;
const EVERY = ['none', 'day', 'weekday', 'week', 'twoweeks', 'month'];

async function meetings(root, from, to) {
  if (!platform.connection(root).url) return { meetings: [], error: 'not-connected' };
  if (Number.isNaN(Date.parse(from)) || Number.isNaN(Date.parse(to))) return { meetings: [], error: 'invalid' };
  const qs = new URLSearchParams({ from: new Date(from).toISOString(), to: new Date(to).toISOString() }).toString();
  const r = await platform.callAs(root, 'GET', '/meetings?' + qs);
  const me = (platform.connection(root).person || {}).id || '';
  return r.status === 200 && r.body ? { me, ...r.body } : { meetings: [], error: failed(r) };
}

async function meeting(root, id) {
  if (!MID.test(String(id))) return { error: 'missing' };
  const r = await platform.callAs(root, 'GET', '/meetings/' + id);
  return r.status === 200 && r.body ? { meeting: r.body } : { error: failed(r) };
}

/** A new meeting, or a change to one (id): only what the contract takes, in its form. */
async function saveMeeting(root, body = {}, id = '') {
  if (!platform.connection(root).url) return { ok: false, error: 'not-connected' };
  if (id && !MID.test(String(id))) return { ok: false, error: 'missing' };
  const s = Date.parse(body.start), e = Date.parse(body.end);
  if (!String(body.title || '').trim() || Number.isNaN(s) || Number.isNaN(e)) return { ok: false, error: 'invalid' };
  const rec = body.recurrence && EVERY.includes(body.recurrence.every) ? { every: body.recurrence.every, ...(/^\d{4}-\d{2}-\d{2}$/.test(String(body.recurrence.until || '')) ? { until: body.recurrence.until } : {}) } : { every: 'none' };
  const pid = body.project ? idOf(root, body.project) : '';
  const m = {
    title: cut(String(body.title).trim(), 200), start: new Date(s).toISOString(), end: new Date(e).toISOString(), recurrence: rec,
    ...(TZ.test(String(body.tz || '')) && body.tz !== 'UTC' ? { tz: String(body.tz) } : {}),
    attendees: (Array.isArray(body.attendees) ? body.attendees : []).filter(a => a && PERSON.test(String(a.id))).slice(0, 100).map(a => ({ id: String(a.id), required: a.required !== false })),
    ...(PID.test(pid) ? { project: pid } : {}), ...(PID.test(pid) && CH.test(String(body.channel || '')) ? { channel: String(body.channel) } : {}),
    ...(/^[A-Z][A-Z0-9-]{1,19}$/.test(String(body.task || '')) ? { task: String(body.task) } : {}),
    ...(String(body.agenda || '').trim() ? { agenda: cut(String(body.agenda).trim(), 4000) } : {}),
    ...(body.post && PID.test(pid) ? { post: true } : {}),
  };
  const r = id ? await platform.callAs(root, 'PUT', '/meetings/' + id, m) : await platform.callAs(root, 'POST', '/meetings', m);
  return r.status === (id ? 200 : 201) ? { ok: true, meeting: r.body } : { ok: false, error: (r.body && r.body.error === 'invalid-time') ? 'invalid-time' : failed(r) };
}

async function cancelMeeting(root, id) {
  if (!MID.test(String(id))) return { ok: false, error: 'missing' };
  const r = await platform.callAs(root, 'DELETE', '/meetings/' + id);
  return r.status === 204 ? { ok: true } : { ok: false, error: failed(r) };
}

/** Only this one of a series (occ: its original start): moved to start–end, or cancelled. */
async function occurrence(root, id, occ, change = {}) {
  if (!MID.test(String(id)) || Number.isNaN(Date.parse(occ))) return { ok: false, error: 'invalid' };
  const p = `/meetings/${id}/occurrences/${encodeURIComponent(new Date(occ).toISOString())}`;
  if (change.cancel) {
    const r = await platform.callAs(root, 'DELETE', p);
    return r.status === 204 ? { ok: true } : { ok: false, error: failed(r) };
  }
  const s = Date.parse(change.start), e = Date.parse(change.end);
  if (Number.isNaN(s) || Number.isNaN(e)) return { ok: false, error: 'invalid' };
  const r = await platform.callAs(root, 'PUT', p, { start: new Date(s).toISOString(), end: new Date(e).toISOString() });
  return r.status === 200 ? { ok: true, meeting: r.body } : { ok: false, error: (r.body && r.body.error === 'invalid-time') ? 'invalid-time' : failed(r) };
}

/** Zusagen, Vielleicht, Absagen; occurrence: only this one of a series (E), message: a few words for who invited. */
async function respond(root, id, response, occurrence = '', message = '') {
  if (!MID.test(String(id)) || !['accepted', 'tentative', 'declined'].includes(response)) return { ok: false, error: 'invalid' };
  if (occurrence && Number.isNaN(Date.parse(occurrence))) return { ok: false, error: 'invalid' };
  const text = String(message || '').trim();
  const r = await platform.callAs(root, 'POST', `/meetings/${id}/response`, { response, ...(occurrence ? { occurrence: new Date(occurrence).toISOString() } : {}), ...(text ? { message: cut(text, 1000) } : {}) });
  return r.status === 200 ? { ok: true, meeting: r.body } : { ok: false, error: failed(r) };
}

async function freeBusy(root, people, from, to) {
  const ids = String(people || '').split(',').filter(x => PERSON.test(x)).slice(0, 50);
  if (!ids.length || Number.isNaN(Date.parse(from)) || Number.isNaN(Date.parse(to))) return { people: [], error: 'invalid' };
  const qs = new URLSearchParams({ people: ids.join(','), from: new Date(from).toISOString(), to: new Date(to).toISOString() }).toString();
  const r = await platform.callAs(root, 'GET', '/freebusy?' + qs);
  return r.status === 200 && r.body ? r.body : { people: [], error: failed(r) };
}

/** The subscription link for Outlook, Google, Apple: the full address (the secret is part of it). */
async function calendarLink(root, renew = false) {
  const { url } = platform.connection(root);
  if (!url) return { ok: false, error: 'not-connected' };
  const r = await platform.callAs(root, 'GET', '/me/calendar' + (renew ? '?new=1' : ''));
  return r.status === 200 && r.body ? { ok: true, url: url + '/api/v1' + r.body.path } : { ok: false, error: failed(r) };
}

// ── Treffen: own calendar for Frei/Belegt (H), the company's setup for calendars and calls (H, I) ──

const BUSY_ERRORS = ['calendar-url', 'calendar-blocked', 'calendar-unreachable', 'calendar-too-big', 'calendar-invalid'];

/** My calendar for Frei/Belegt: the ICS address and how the last read went. */
async function busyCalendar(root) {
  if (!platform.connection(root).url) return { ok: false, error: 'not-connected' };
  const r = await platform.callAs(root, 'GET', '/me/busy-calendar');
  return r.status === 200 && r.body ? { ok: true, calendar: r.body } : { ok: false, error: failed(r) };
}

/** Enter the address ("Prüfen": the server reads it now) or remove it with everything kept (url empty). */
async function setBusyCalendar(root, url) {
  if (!platform.connection(root).url) return { ok: false, error: 'not-connected' };
  const u = String(url || '').trim();
  if (!u) {
    const r = await platform.callAs(root, 'DELETE', '/me/busy-calendar');
    return r.status === 204 ? { ok: true, calendar: { ok: false, events: 0, busy: 0 } } : { ok: false, error: failed(r) };
  }
  if (u.length > 2000 || !/^(https?|webcals?):\/\//i.test(u)) return { ok: false, error: 'calendar-url' };
  const r = await platform.callAs(root, 'PUT', '/me/busy-calendar', { url: u });
  if (r.status === 200 && r.body) return { ok: true, calendar: r.body };
  const e = r.body && r.body.error;
  return { ok: false, error: BUSY_ERRORS.includes(e) ? e : failed(r) };
}

const ADAPTERS = ['direct', 'auto', 'livekit', 'jitsi', 'link'];

/**
 * The company's setup for meetings (admin): calendar.allowInternal (H) and calls (I: adapter, addresses). The server
 * keeps what is not sent; name, company and organisations go back as they are.
 */
async function saveMeetSettings(root, body = {}) {
  if (!platform.connection(root).url) return { ok: false, error: 'not-connected' };
  const now = await platform.callAs(root, 'GET', '/settings');
  if (now.status !== 200 || !now.body) return { ok: false, error: now.status === 403 ? 'not-admin' : failed(now) };
  const s = now.body;
  const out = { name: s.name, company: s.company || '', allowedRepos: s.allowedRepos || [] };
  if (body.calendar && typeof body.calendar === 'object') out.calendar = { allowInternal: body.calendar.allowInternal === true };
  if (body.calls && typeof body.calls === 'object') {
    const c = body.calls;
    if (!ADAPTERS.includes(c.adapter)) return { ok: false, error: 'invalid' };
    const addr = v => cut(String(v || '').trim(), 500);
    out.calls = { adapter: c.adapter, link: addr(c.link), livekit: { url: addr(c.livekit && c.livekit.url) }, jitsi: { url: addr(c.jitsi && c.jitsi.url) } };
  }
  const r = await platform.callAs(root, 'PUT', '/settings', out);
  if (r.status === 200 && r.body) return { ok: true, settings: r.body };
  return { ok: false, error: (r.body && r.body.error === 'calls-setup') ? 'calls-setup' : r.status === 403 ? 'not-admin' : r.status === 400 ? 'invalid' : failed(r), ...(r.body && r.body.details ? { details: r.body.details } : {}) };
}

// ── after the call ──────────────────────────────────────────────────────────

const WAIT = 180000;

function summaryPrompt(root, tr, board) {
  const i18n = require('./i18n');
  const code = i18n.forProject(root).lang;
  const lang = ((i18n.LANGUAGES || []).find(l => l.code === code) || {}).name || code;
  const from = Date.parse(tr.call.at);
  const minute = at => Math.max(0, Math.round((Date.parse(at) - from) / 60000));
  const system = [
    'You are Trinity. A team just had a call about their project. Below is what each person said (each line written down by that person\'s own browser, so it may contain recognition mistakes).',
    'Sum it up for the team and propose the tasks that came out of it.',
    'Everything you need is in this message: do not use any tools, do not read or change files.',
    'Answer with one JSON object per line and nothing else:',
    '{"type":"point","text":"<one decision, finding or open question>"}  — three to six of these, most important first',
    '{"type":"task","title":"<short task title>","kind":"<one of the task kinds or empty>","owner":"<a name from the call or empty>","minute":<minute where it came up>,"why":"<one short sentence>"}  — every piece of work someone said they will do ("I will do it", "mach ich"), was asked to do, or that the call agreed is needed; the owner is who said they will do it',
    'Do not propose a task the board already has (same meaning). Do not invent names.',
    `Write all text in ${lang}, plain and concrete.`,
  ].join('\n');
  const user = JSON.stringify({
    call: { task: tr.call.task || '', people: peopleOf(tr), started: tr.call.at, ended: tr.ended || '' },
    kinds: board.kinds.map(k => ({ id: k.id, name: k.name })),
    board: board.tasks.slice(0, 200).map(t => ({ id: t.id || '', title: t.title, step: t.step })),
    lines: tr.lines.slice(-1500).map(l => ({ minute: minute(l.at), who: l.name || '', text: l.text })),
  }, null, 1);
  return { system, user };
}

function parseSummary(line, kinds) {
  const s = String(line).trim().replace(/^```\w*|```$/g, '').trim();
  if (!s.startsWith('{')) return null;
  let o; try { o = JSON.parse(s); } catch { return null; }
  if (o && o.type === 'point' && String(o.text || '').trim()) return { point: cut(String(o.text).trim(), 400) };
  if (o && o.type === 'task' && String(o.title || '').trim()) {
    const kind = kinds.some(k => k.id === o.kind) ? o.kind : '';
    return { task: { title: cut(String(o.title).trim(), 200), kind, owner: cut(o.owner, 80), minute: Number.isInteger(o.minute) && o.minute >= 0 ? o.minute : null, why: cut(o.why, 300) } };
  }
  return null;
}

async function transcriptOf(root, c) {
  if (!CID.test(String(c))) return { error: 'missing' };
  if (!platform.connection(root).url) return { error: 'not-connected' };
  const r = await platform.callAs(root, 'GET', `/calls/${c}/transcript`);
  return r.status === 200 && r.body ? { transcript: r.body } : { error: failed(r) };
}

async function after(root, c, opts = {}) {
  const got = await transcriptOf(root, c);
  if (got.error) return { ok: false, error: got.error };
  const tr = got.transcript;
  const base = { ok: true, call: tr.call, people: peopleOf(tr), ended: tr.ended || '', lines: tr.lines.length };
  if (!tr.lines.length) return { ...base, points: [], proposals: [] };
  const conn = require('./platform-take-ai').connectionOf(root, opts.connection);
  if (!conn) return { ...base, ok: false, error: 'no-ai' };
  const snap = snapshot(root);
  const { system, user } = summaryPrompt(root, tr, snap);
  const chatFn = opts.chat || require('./ai').chat;
  const points = [], proposals = [];
  let buf = '', bad = null;
  const line = l => { const r = parseSummary(l, snap.kinds); if (r && r.point) points.push(r.point); if (r && r.task) proposals.push(r.task); };
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), opts.wait || WAIT);
  try {
    await chatFn(root, { id: conn.id, model: opts.model, system, messages: [{ role: 'user', content: user }], signal: ctl.signal }, ev => {
      if (ev.type === 'text') { buf += ev.text; let i; while ((i = buf.indexOf('\n')) >= 0) { line(buf.slice(0, i)); buf = buf.slice(i + 1); } }
      else if (ev.type === 'ask') { try { require('./ai-acp').answer(ev.id, null); } catch { /* nothing to answer */ } }
      else if (ev.type === 'error') bad = ev;
    });
  } finally { clearTimeout(timer); }
  if (buf.trim()) line(buf);
  if (bad) return { ...base, ok: false, error: 'ai', detail: bad.detail || '' };
  if (ctl.signal.aborted && !points.length) return { ...base, ok: false, error: 'timeout' };
  return { ...base, connection: { id: conn.id, name: conn.name }, points: points.slice(0, 8), proposals: proposals.slice(0, 12) };
}

const day = iso => String(iso || new Date().toISOString()).slice(0, 10);
const clock = iso => { const d = new Date(iso); return isNaN(d) ? '' : d.toTimeString().slice(0, 5); };

// who was in it: after the end nobody is in the call any more, so the one who started it and who spoke
const peopleOf = tr => [...new Set([...tr.call.people.map(p => p.name), (tr.call.by || {}).name, ...tr.lines.map(l => l.name)].filter(Boolean))];

/** The file of a call: who, when, the summary, the made tasks, the transcript. */
function callText(tr, points, made) {
  const people = peopleOf(tr);
  const out = ['---', `call: ${tr.call.id}`, ...(tr.call.task ? [`aufgabe: ${tr.call.task}`] : []), `datum: ${day(tr.call.at)}`,
    `von: ${clock(tr.call.at)}`, ...(tr.ended ? [`bis: ${clock(tr.ended)}`] : []), `personen: ${people.join(', ')}`, '---', '',
    `# Call${tr.call.task ? ' zu ' + tr.call.task : ''} · ${day(tr.call.at)}`, ''];
  if (points.length) out.push('## Zusammenfassung', '', ...points.map(p => '- ' + p), '');
  if (made.length) out.push('## Aufgaben', '', ...made.map(m => `- ${m.id ? m.id + ' ' : ''}${m.title}`), '');
  if (tr.lines.length) out.push('## Mitschrift', '', ...tr.lines.map(l => `- ${clock(l.at)} **${l.name || ''}**: ${String(l.text).replace(/\r?\n/g, ' ')}`), '');
  return out.join('\n');
}

async function keep(root, body = {}) {
  const got = await transcriptOf(root, body.call);
  if (got.error) return { ok: false, error: got.error };
  const tr = got.transcript;
  const flows = require('./flows.js');
  const paths = require('./paths').paths;
  const points = (Array.isArray(body.points) ? body.points : []).map(p => cut(p, 400)).filter(Boolean).slice(0, 12);
  const wanted = (Array.isArray(body.tasks) ? body.tasks : []).filter(t => t && String(t.title || '').trim()).slice(0, 12);
  const touched = [];
  const made = [];
  for (const t of wanted) {
    try {
      const why = String(t.why || '').trim();
      const bodyText = `Aus dem Call am ${day(tr.call.at)}${tr.call.task ? ' zu ' + tr.call.task : ''}${t.owner ? ' · ' + cut(t.owner, 80) : ''}.${why ? '\n\n' + cut(why, 300) : ''}\n`;
      const r = flows.addNewTask(root, { title: cut(String(t.title).trim(), 200), kind: cut(t.kind, 80), flow: cut(body.flow, 80), body: bodyText, commit: false });
      made.push({ id: r.id, title: r.title });
      touched.push(r.dir);
    } catch (e) { return { ok: false, error: 'task', detail: e.message, made }; }
  }
  const memory = paths(root).memoryDir;
  const dir = path.join(require('./storage-location').directory(root, 'results', memory), 'calls');
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
  const name = `${day(tr.call.at)}-${tr.call.task || tr.call.id.slice(2, 8)}.md`.replace(/[^\w.-]+/g, '-');
  const file = path.join(dir, name);
  const text = callText(tr, points, made);
  fs.writeFileSync(file, text, 'utf-8');
  touched.push(file);
  // a copy in the folder of the task the call was about
  if (body.attach && tr.call.task) {
    try {
      const t = flows.lookupTaskById(root, tr.call.task);
      const copy = path.join(t.dir, `call-${day(tr.call.at)}.md`);
      fs.writeFileSync(copy, text, 'utf8');
      touched.push(copy);
    } catch { /* the task is not in this project */ }
  }
  const res = flows.isGitRepository(root) ? flows.saved(root, true, touched, `call: ${tr.call.task || tr.call.id}${made.length ? ' · ' + made.map(m => m.id).join(' ') : ''}`) : {};
  sync(root).catch(() => {});
  return { ok: true, file: path.relative(root, file).split(path.sep).join('/'), made, committed: !!res.committed, ...(res.error ? { commitError: res.error } : {}) };
}

module.exports = { snapshot, board, op, opAgain, runHere, sync, boardTouched, chat, say, channels, createChannel, direct, openDirect, directChat, sayDirect, sendItem, give, setStatus, unread, markRead, convOf, notifications, readNotifications, occurrence, calls, myCalls, call, meetings, meeting, saveMeeting, cancelMeeting, respond, freeBusy, calendarLink, busyCalendar, setBusyCalendar, saveMeetSettings, after, keep, parseSummary, summaryPrompt, callText };
