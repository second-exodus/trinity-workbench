'use strict';

const fs   = require('node:fs');
const path = require('node:path');

/**
 * Phasen (design entwicklung/design/spec-aufgaben.html, v2 „leichtes Spec-driven“):
 * the sections of a task type ARE its phases, in their order. Every task keeps where it stands in its own task.md:
 *
 *   phase: plan                         the phase it is in (missing = the first); "fertig" after the last one
 *   pruefung-brainstorm: ok 2026-11-04T09:12
 *   pruefung-plan: offen 1 · A2 Grundpreis kommt nicht vor
 *   pruefung-abschluss: ok 2026-11-04T11:40
 *
 * Each phase can have a Modus: an agent (TYPE.md `part.<x>.agent: planner`). When a phase is reported done
 * („Weiter“, the AI over trinity_phase, `node trinity.js task phase <id> done`), that agent checks silently
 * — through Trinity's own KI connection, no console — whether the phase is really fulfilled (its list
 * „Fertig, wenn …“). Fulfilled: the phase moves on, and the next Modus gets its job. Not fulfilled: the phase
 * stays and the note goes to the working Modus; after MAX_OPEN notes the task waits for the person.
 * After the last phase the type's Abschluss agent (`abschluss: overview`) looks at the whole task.
 *
 * The board, the flows and their steps are not touched: a step says where a task is in the team,
 * the phase how far it is in itself.
 *
 * Hooks (Brain › Hooks, source Trinity): task-phase, task-checked, task-check-open, task-fulfilled.
 */

const MAX_OPEN = 2;           // notes to the working Modus before the task waits for the person
const WAIT = 180000;          // at most three minutes for the check
const DONE = 'fertig';        // the phase after the last one
const MAX_TASK = 40000;       // characters of the task sent to the check

const kinds = () => require('./kinds');
const flows = () => require('./flows');
const slug = s => kinds().taskTypeSlug(s);

function now() {
  const d = new Date(), two = n => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}T${two(d.getHours())}:${two(d.getMinutes())}`;
}
const oneLine = s => String(s || '').replace(/\s+/g, ' ').trim();

/** The phases of a type: [{ id, title, agent, check, about }] — its sections in their order. */
function phasesOf(kind) {
  const k = kind || kinds().STANDARD;
  return (k.parts || []).map(p => ({
    id: slug(p) || p,
    part: p,
    title: kinds().partDisplayTitle(p),
    agent: (k.modes || {})[p] || '',
    check: !(k.check && k.check[p] === false),
    about: (k.about || {})[p] || '',
  }));
}

/** One check result line → { state: 'ok'|'offen', at, n, text } or null. */
function parseCheck(v) {
  const s = oneLine(v);
  if (!s) return null;
  const ok = /^ok\b\s*(.*)$/i.exec(s);
  if (ok) return { state: 'ok', at: ok[1].trim(), n: 0, text: '' };
  const open = /^offen\b\s*(\d+)?\s*(?:·\s*)?(.*)$/i.exec(s);
  if (open) return { state: 'offen', at: '', n: Number(open[1] || 1), text: open[2].trim() };
  if (/^ungeprueft\b/i.test(s)) return { state: 'ungeprueft', at: s.replace(/^ungeprueft\s*/i, ''), n: 0, text: '' };
  return null;
}

/**
 * Where a task stands: { task, kind, phases, at (index, phases.length = done), phase (id or 'fertig'),
 * checks: { <phase id | 'abschluss'>: result }, waits (the person is asked) }.
 */
function state(root, id) {
  const task = flows().lookupTaskById(root, id);
  const kind = kinds().lookupTaskType(root, task.kind || 'standard') || kinds().STANDARD;
  const fm = flows().parseTaskHeader(fs.readFileSync(task.file, 'utf8'));
  const phases = phasesOf(kind);
  const want = slug(fm.phase || '');
  let at = want === DONE ? phases.length : phases.findIndex(p => p.id === want);
  if (at < 0) at = 0;
  const checks = {};
  for (const p of [...phases.map(x => x.id), 'abschluss']) { const c = parseCheck(fm['pruefung-' + p]); if (c) checks[p] = c; }
  const cur = phases[at];
  const open = cur && checks[cur.id] && checks[cur.id].state === 'offen' ? checks[cur.id] : null;
  return {
    task, kind, phases, at,
    phase: at >= phases.length ? DONE : phases[at].id,
    checks,
    waits: !!(open && open.n >= MAX_OPEN),
    abschluss: kind.abschluss || '',
    autoStart: kind.autoStart !== false,
  };
}

/** Write front matter lines of a task (set; null removes). → whether the file changed */
function writeFront(file, values) {
  const text = fs.readFileSync(file, 'utf8');
  const nl = text.includes('\r\n') ? '\r\n' : '\n';
  const m = /^---\r?\n([\s\S]*?)\r?\n-{3}/.exec(text);
  let lines = m ? m[1].split(/\r?\n/) : [];
  for (const [k, v] of Object.entries(values)) {
    const at = lines.findIndex(l => new RegExp('^' + k.replace(/[^\w-]/g, '') + ':').test(l));
    if (v === null) { if (at >= 0) lines.splice(at, 1); continue; }
    const line = `${k}: ${oneLine(v)}`;
    if (at >= 0) lines[at] = line; else lines.push(line);
  }
  const head = `---${nl}${lines.join(nl)}${nl}---`;
  const next = m ? text.replace(m[0], () => head) : head + nl + text;
  if (next === text) return false;
  fs.writeFileSync(file, next, 'utf-8');
  return true;
}

function fire(root, event, vars) { try { require('./hooks').fire(root, event, vars); } catch { /* hooks never break this */ } }
function commit(root, file, msg) {
  try { return flows().commitChangedFiles(root, [file], msg, false) || {}; } catch { return {}; }
}

/**
 * Set the phase by hand (or by the AI): a phase id or title, 'weiter' (next, unchecked), 'zurueck' (one back),
 * 'fertig'. Nothing is checked; the board does not change. → { ok, phase, from }
 */
function setPhase(root, id, to, { commit: doCommit = true, by = 'person' } = {}) {
  const st = state(root, id);
  const ref = slug(to);
  let at;
  if (ref === 'weiter') at = Math.min(st.at + 1, st.phases.length);
  else if (ref === 'zurueck') at = Math.max(st.at - 1, 0);
  else if (ref === DONE) at = st.phases.length;
  else at = st.phases.findIndex(p => p.id === ref || slug(p.title) === ref);
  if (at < 0) return { ok: false, error: 'phase', phases: st.phases.map(p => p.id) };
  const phase = at >= st.phases.length ? DONE : st.phases[at].id;
  const vals = { phase };
  // going back clears what was checked from there on
  if (at < st.at) for (const p of st.phases.slice(at)) vals['pruefung-' + p.id] = null;
  if (at < st.phases.length) vals['pruefung-abschluss'] = null;
  if (ref === 'weiter' && st.phases[st.at] && st.phases[st.at].check) vals['pruefung-' + st.phases[st.at].id] = 'ungeprueft ' + now();
  const changed = writeFront(st.task.file, vals);
  const res = changed && doCommit ? commit(root, st.task.file, `task: phase ${phase} ${st.task.id}`) : {};
  if (changed) fire(root, 'task-phase', { aufgabe: st.task.id, titel: st.task.title || '', phase, von: st.phase, durch: by });
  return { ok: true, phase, from: st.phase, changed, committed: !!res.committed };
}

// ── the silent check ─────────────────────────────────────────────────────────

/** The agent file of a Modus (own agents first, then the ones Trinity brings): { name, file, text, model } or null. */
function agentOf(root, name) {
  if (!name) return null;
  let list = [];
  try { list = require('./workflows').agents(root); } catch { return null; }
  const a = list.find(x => x.name === name);
  if (!a) return null;
  const file = path.isAbsolute(a.file) ? a.file : path.join(root, a.file);
  let text = '';
  try { text = fs.readFileSync(file, 'utf8'); } catch { return null; }
  return { name: a.name, file: path.relative(root, file).split(path.sep).join('/'), text, model: a.model && a.model !== 'inherit' ? a.model : '' };
}

function connectionOf(root) {
  const list = (require('./ai').view(root).connections || []);
  const usable = c => !c.state || !['missing', 'error'].includes(c.state.status);
  return list.find(c => usable(c) && c.state && c.state.status === 'ok') || list.find(usable) || null;
}

function checkPrompt(root, { agent, phase, final, taskText }) {
  const i18n = require('./i18n');
  const code = i18n.forProject(root).lang;
  const lang = ((i18n.LANGUAGES || []).find(l => l.code === code) || {}).name || code;
  const system = [
    `You are the agent "${agent.name}" of a software project. Your own instructions follow below.`,
    final
      ? 'Look at the WHOLE task: was the goal from its first section really reached, and is every planned step done?'
      : `Check silently whether the phase "${phase.title}" of this task is really fulfilled, using your list "Fertig, wenn" (done when). Look at the whole task, not only this section.`,
    'Everything you need is in this message: do not use any tools, do not read or change files.',
    'Answer with exactly one JSON object and nothing else:',
    '{"ok": true | false, "fehlt": "<what is missing, one or two short sentences; empty when ok>"}',
    `Write "fehlt" in ${lang}, concrete, naming the part of the task it is about.`,
    '', '--- Your instructions ---', agent.text.slice(0, 12000),
  ].join('\n');
  const user = [
    final ? 'Whole task:' : `Phase to check: ${phase.title}${phase.about ? ` (what belongs in it: ${phase.about})` : ''}`,
    '', '--- task.md ---', taskText.slice(0, MAX_TASK),
  ].join('\n');
  return { system, user };
}

function parseAnswer(text) {
  const m = /\{[\s\S]*\}/.exec(String(text || '').replace(/```\w*/g, ''));
  if (!m) return null;
  try {
    const o = JSON.parse(m[0]);
    if (typeof o.ok !== 'boolean') return null;
    return { ok: o.ok, fehlt: oneLine(o.fehlt || o.missing || '').slice(0, 400) };
  } catch { return null; }
}

/** Ask the Modus agent; → { ok, fehlt } or { error: 'no-ai' | 'no-answer' | <code> } */
async function ask(root, { agent, phase, final, taskText }, opts = {}) {
  const conn = connectionOf(root);
  if (!conn && !opts.chat) return { error: 'no-ai' };
  const { system, user } = checkPrompt(root, { agent, phase, final, taskText });
  const chat = opts.chat || require('./ai').chat;
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), opts.wait || WAIT);
  let buf = '', failed = null;
  try {
    await chat(root, { id: conn ? conn.id : '', model: agent.model || undefined, system, messages: [{ role: 'user', content: user }], noTools: true, signal: ctl.signal }, ev => {
      if (ev.type === 'text') buf += ev.text;
      else if (ev.type === 'ask') { try { require('./ai-acp').answer(ev.id, null); } catch { /* nothing to answer */ } }
      else if (ev.type === 'error') failed = ev.code || 'error';
    });
  } catch (e) { failed = failed || (ctl.signal.aborted ? 'timeout' : 'error'); }
  finally { clearTimeout(timer); }
  const r = parseAnswer(buf);
  if (r) return r;
  return { error: failed || 'no-answer' };
}

/**
 * The phase is reported done. The Modus agent checks it (unless the phase has no agent or its check is off);
 * fulfilled → the next phase, not fulfilled → note (after MAX_OPEN: the person is asked).
 * → { ok, result: 'weiter'|'offen'|'wartet'|'ungeprueft'|'erfuellt', phase, fehlt?, error?, job? }
 */
async function done(root, id, opts = {}) {
  const st = state(root, id);
  const by = opts.by || 'person';
  const vars = { aufgabe: st.task.id, titel: st.task.title || '' };
  if (st.at >= st.phases.length) return finish(root, st, opts);
  const cur = st.phases[st.at];
  const agent = cur.check ? agentOf(root, cur.agent) : null;
  if (!agent) {
    const r = setPhase(root, id, 'weiter', { commit: opts.commit !== false, by });
    const out = { ok: true, result: 'weiter', checked: false, phase: r.phase, from: cur.id };
    if (r.phase === DONE) return { ...out, ...(await finish(root, state(root, id), opts)) };
    out.job = afterMove(root, id, opts);
    return out;
  }
  const taskText = fs.readFileSync(st.task.file, 'utf8');
  const res = await ask(root, { agent, phase: cur, final: false, taskText }, opts);
  if (res.error) {
    // no KI connection: the working AI checks itself with a sub-agent (less independent, works everywhere)
    return { ok: false, result: 'ungeprueft', error: res.error, phase: cur.id, agent: agent.name, agentFile: agent.file,
      selfCheck: require('./i18n').forProject(root)('phase.selfcheck', { id: st.task.id, phase: cur.title, agent: agent.name, file: agent.file }) };
  }
  if (res.ok) {
    writeFront(st.task.file, { ['pruefung-' + cur.id]: 'ok ' + now() });
    fire(root, 'task-checked', { ...vars, phase: cur.id, ergebnis: 'ok' });
    const r = setPhase(root, id, st.phases[st.at + 1] ? st.phases[st.at + 1].id : DONE, { commit: false, by: agent.name });
    if (opts.commit !== false) commit(root, st.task.file, `task: phase ${r.phase} ${st.task.id} (geprüft: ${cur.id})`);
    const out = { ok: true, result: 'weiter', checked: true, by: agent.name, phase: r.phase, from: cur.id };
    if (r.phase === DONE) return { ...out, ...(await finish(root, state(root, id), opts)) };
    out.job = afterMove(root, id, opts);
    return out;
  }
  const prev = st.checks[cur.id];
  const n = prev && prev.state === 'offen' ? prev.n + 1 : 1;
  writeFront(st.task.file, { ['pruefung-' + cur.id]: `offen ${n} · ${res.fehlt}` });
  if (opts.commit !== false) commit(root, st.task.file, `task: prüfung offen ${cur.id} ${st.task.id}`);
  fire(root, 'task-check-open', { ...vars, phase: cur.id, ergebnis: res.fehlt, versuch: n });
  const waits = n >= MAX_OPEN;
  const out = { ok: true, result: waits ? 'wartet' : 'offen', checked: true, by: agent.name, phase: cur.id, fehlt: res.fehlt, n };
  if (!waits) out.job = afterMove(root, id, opts);
  return out;
}

/** After the last phase: the type's Abschluss agent looks at the whole task. */
async function finish(root, st, opts = {}) {
  const vars = { aufgabe: st.task.id, titel: st.task.title || '' };
  const agent = agentOf(root, st.abschluss);
  if (!agent) { fire(root, 'task-fulfilled', { ...vars, ergebnis: 'ungeprueft' }); return { ok: true, result: 'erfuellt', checked: false, phase: DONE }; }
  const res = await ask(root, { agent, phase: { title: 'Abschluss', about: '' }, final: true, taskText: fs.readFileSync(st.task.file, 'utf8') }, opts);
  if (res.error) return { ok: false, result: 'ungeprueft', error: res.error, phase: DONE, agent: agent.name, agentFile: agent.file,
    selfCheck: require('./i18n').forProject(root)('phase.selfcheck', { id: st.task.id, phase: 'Abschluss', agent: agent.name, file: agent.file }) };
  writeFront(st.task.file, { 'pruefung-abschluss': res.ok ? 'ok ' + now() : `offen 1 · ${res.fehlt}` });
  if (opts.commit !== false) commit(root, st.task.file, `task: abschluss ${res.ok ? 'ok' : 'offen'} ${st.task.id}`);
  if (res.ok) fire(root, 'task-fulfilled', { ...vars, ergebnis: 'ok' });
  else fire(root, 'task-check-open', { ...vars, phase: 'abschluss', ergebnis: res.fehlt, versuch: 1 });
  return { ok: true, result: res.ok ? 'erfuellt' : 'offen', checked: true, by: agent.name, phase: DONE, fehlt: res.ok ? '' : res.fehlt };
}

// ── the job for the Modus ────────────────────────────────────────────────────

/** What the AI gets to work in the task's current phase (also with the open note of a failed check). → text or '' */
function job(root, id) {
  const st = state(root, id);
  const t = require('./i18n').forProject(root);
  const rel = path.relative(root, st.task.file).split(path.sep).join('/');
  if (st.at >= st.phases.length) {
    const c = st.checks.abschluss;
    return c && c.state === 'offen' ? t('phase.job.final', { id: st.task.id, title: st.task.title || '', file: rel, fehlt: c.text }) : '';
  }
  const cur = st.phases[st.at];
  const agent = agentOf(root, cur.agent);
  const open = st.checks[cur.id] && st.checks[cur.id].state === 'offen' ? st.checks[cur.id].text : '';
  return [
    t('phase.job', { id: st.task.id, title: st.task.title || '', phase: cur.title, file: rel }),
    agent ? t('phase.job.agent', { agent: agent.name, file: agent.file }) : t('phase.job.noagent'),
    open ? t('phase.job.open', { fehlt: open }) : '',
    t('phase.job.done', { id: st.task.id }),
  ].filter(Boolean).join(' ');
}

// where the workbench server registers its consoles (engine/ui.js), so a job can be typed into a waiting one
let consoles = null;
/** engine/ui.js: { forTask(id) → console id or '', status(cid), input(cid, text) } */
function useConsoles(c) { consoles = c; }

/** Hand the current Modus its job: into the task's waiting console, else it waits like the Aufträge (lib/jobs.js). */
function startMode(root, id) {
  const text = job(root, id);
  if (!text) return { ok: true, sent: false, job: '' };
  if (consoles) {
    const cid = consoles.forTask(id);
    if (cid && consoles.status(cid) === 'wait') {
      consoles.input(cid, text);
      setTimeout(() => consoles.input(cid, '\r'), 400).unref?.();
      return { ok: true, sent: true, console: cid, job: text };
    }
  }
  try {
    const st = state(root, id);
    require('./jobs').queue(root, { aufgabe: st.task.id, titel: st.task.title || '', schritt: st.phase, workflow: 'phase:' + st.phase, workflowName: st.phase, datei: '', fuer: 'hier', text });
  } catch { /* the board still shows it */ }
  return { ok: true, sent: false, queued: true, job: text };
}

/**
 * After a phase moved on (or a note): the next Modus starts when the type wants it. Reported by the AI itself
 * (by: 'ki'), the job goes back in its answer — typed into its own busy console or queued it would come twice.
 */
function afterMove(root, id, opts = {}) {
  if (opts.start === false || opts.by === 'ki') return job(root, id);
  const st = state(root, id);
  if (!st.autoStart) return job(root, id);
  return startMode(root, id).job;
}

module.exports = { MAX_OPEN, DONE, phasesOf, parseCheck, state, setPhase, done, finish, job, startMode, useConsoles, agentOf, parseAnswer, checkPrompt, writeFront };
