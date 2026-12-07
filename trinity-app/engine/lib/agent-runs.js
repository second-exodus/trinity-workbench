'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { paths } = require('./paths.js');

/**
 * Agent-Läufe (task T-AL6J, design entwicklung/design/agent-laeufe.html, docs/agent-laeufe.md): agents that run on
 * their own — by hand, on a schedule or on an event — each run in its own worktree, with a report and artifacts.
 *
 *   a background agent   <agentsDir>/background/<id>.md        (team, committed; config.json → agentRuns.defs)
 *     ---                                                        frontmatter, flat "key: value" lines any AI reads:
 *     agent: test-healer          the agent in Brain whose role it plays
 *     ai: claude | codex          who runs it (Copilot has no mode without a person)
 *     model: sonnet               '' = the AI's default
 *     on: true
 *     trigger: manual | schedule | event
 *     schedule: weekdays 07:00    daily HH:MM · weekdays HH:MM · every <minutes> · once <ISO time> · cron <m h dom mon dow>
 *     event: test-red 2           a Trinity event (Brain › Hooks, source Trinity) and, optional, how often (vars.count)
 *     read: on  write: on  commands: ask  network: off      on | ask | off (one line each)
 *     minutes: 30   usd: 1.5   loop-guard: on   memory: on
 *     always: Bash npx playwright test; Bash npm test        what the person allowed for good
 *     ---
 *     <the order: what the agent does on every run>
 *
 *   a run                <memoryDir>/runs/agents/<id>/<YYYY-MM-DD-HHMM>/   (config.json → agentRuns.runs)
 *     run.json            status, trigger, times, tokens, costs, branch, approvals, loop guard
 *     report.md           the final report the AI writes
 *     artifacts/           what it made for the person (screenshots, data, diff.patch …)
 *     timeline.jsonl         the run's steps, in the lines Live reads (lib/history.js)
 *     approvals/<n>.json   questions to the person; messages.jsonl  messages to the running agent
 *   memory               <memoryDir>/runs/agents/<id>/notes.md  — what earlier runs noted, given to the next
 *
 *   this machine         ~/.trinity/agent-runs/<project>.json  (TRINITY_HOME): last check of the schedule, missed runs,
 *                        how far the event lines were read; <root>/.cache/agent-events.jsonl  Trinity events to react to
 *
 * Starting a run (a process) is lib/agent-run-start.js; this file only reads, writes and plans.
 */

const ID = /^[a-z0-9][a-z0-9-]{0,63}$/;
const VALUES = ['on', 'ask', 'off'];
const AIS = ['claude', 'codex'];
const TRIGGERS = ['manual', 'schedule', 'event'];
const readJson = (f, d = null) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return d; } };
const slash = p => String(p).split(path.sep).join('/');
const home = () => process.env.TRINITY_HOME || path.join(os.homedir(), '.trinity');

function cfg(root) {
  const c = readJson(paths(root).projectConfigFile, {}) || {};
  return (c && c.agentRuns) || {};
}
const defsDir = root => path.resolve(root, cfg(root).defs || path.join(paths(root).agentsDir, 'background'));
const runsRoot = root => path.resolve(root, cfg(root).runs || require('./storage-location').directory(root, 'agents', require('./storage-location').directory(root, 'runs', paths(root).memoryDir)));
const defFile = (root, id) => path.join(defsDir(root), id + '.md');
const { migrate } = require('./storage-names');
const F = require('./agent-run-files');
function notesFile(root, id) {
  const dir = path.join(runsRoot(root), id);
  const [name, old] = F.candidates(F.names.notes);
  return migrate(root, path.join(dir, old), path.join(dir, name));
}
const approvalsDir = (root, dir) => require('./storage-location').directory(root, 'approvals', dir);
const runDirOf = (root, id, run) => {
  const dir = path.join(runsRoot(root), id, run);
  for (const [old, name] of Object.entries(F.legacy)) {
    if (name !== F.names.notes && name !== F.names.approvals) migrate(root, path.join(dir, old), path.join(dir, name));
  }
  approvalsDir(root, dir);
  return dir;
};

// ── a background agent: file ⇄ object ──

const DEFAULTS = { agent: '', ai: 'claude', model: '', on: true, trigger: 'manual', schedule: '', event: '',
  may: { read: 'on', write: 'on', commands: 'ask', network: 'off' }, minutes: 30, usd: 1.5, loopGuard: true, memory: true, always: [], task: '',
  triggers: [], mcp: [], mcpMay: {}, skills: [], keys: [], deliver: ['branch'], artifacts: [], perDay: 0,
  runsOn: { where: 'here', group: '', runner: '', pool: '' }, store: [], notifyOn: 'results' };
const NOTIFY_ON = ['results', 'always', 'never'];

const bool = (v, d) => (v === undefined || v === '' ? d : !/^(false|off|no|nein|0)$/i.test(String(v).trim()));
const num = (v, d, min, max) => { const n = Number(String(v ?? '').replace(',', '.')); return Number.isFinite(n) && n >= min ? Math.min(n, max) : d; };
const line1 = s => String(s ?? '').replace(/\s+/g, ' ').trim();
const listOf = v => (Array.isArray(v) ? v : String(v || '').split(/[,;]/)).map(line1).filter(Boolean);
const NAME = /^[A-Za-z0-9][A-Za-z0-9._-]{0,79}$/;

/**
 * When it starts (several at once): { kind, spec, when }
 *   schedule  spec = daily 07:00 · weekdays 07:00 · every 60 · once … · cron …
 *   event     spec = a Trinity event and how often: "test-red 2", "task-fulfilled"
 *   source    spec = what a Quelle of the Übersicht brought: "<quelle>:neu" (also git:commit) — when = a Bedingung (JS over
 *             ereignis and neu, as in Einstellungen › Übersicht)
 *   webhook, message  coming with the internal (task T-AL6J S7); kept, not started here yet
 * In the file one line each: "trigger: source support-postfach:neu | neu.some(m => /Fehler/.test(m.betreff))"
 */
const TRIGGER_KINDS = ['schedule', 'event', 'source', 'webhook', 'message'];
function cleanTrigger(t) {
  if (!t) return null;
  if (typeof t === 'string') {
    const [head, ...rest] = t.split('|');
    const m = /^\s*(\w+)\s*(.*)$/.exec(head);
    if (!m) return null;
    t = { kind: m[1], spec: m[2], when: rest.join('|') };
  }
  const kind = TRIGGER_KINDS.includes(t.kind) ? t.kind : '';
  if (!kind) return null;
  return { kind, spec: line1(t.spec).slice(0, 120), when: line1(t.when).slice(0, 2000) };
}

/**
 * What every run publishes (like a pipeline's artifacts): { name, kind, how, format, text, required }
 *   name     a file below artifacts/, with placeholders: fehler-<nummer>.md, anhaenge/*
 *   kind     markdown | html | pdf | csv | json | image | files
 *   how      format (format = the id of a shared format, lib/agent-formats.js) · own (text = in own words) · asis
 * In the file: "artifact: tag.csv | csv | own Eine Zeile je Mail … | required"
 */
const ART_HOW = ['format', 'own', 'asis'];
function cleanArtifact(a) {
  if (!a) return null;
  if (typeof a === 'string') {
    const p = a.split('|').map(s => s.trim());
    const how = /^(format|own|asis)\b\s*(.*)$/.exec(p[2] || '') || [];
    a = { name: p[0], kind: p[1], how: how[1], format: how[1] === 'format' ? how[2] : '', text: how[1] === 'own' ? how[2] : '', required: /^(required|pflicht|yes|ja)$/i.test(p[3] || '') };
  }
  const name = line1(a.name).replace(/\\/g, '/').replace(/^\/+/, '').slice(0, 120);
  if (!name || name.split('/').includes('..')) return null;
  const kinds = require('./agent-formats').KINDS;
  const how = ART_HOW.includes(a.how) ? a.how : 'own';
  return { name, kind: kinds.includes(a.kind) || require('./agent-formats').EXT.test(String(a.kind || '')) ? String(a.kind) : 'markdown', how, format: how === 'format' ? line1(a.format).slice(0, 64) : '', text: how === 'own' ? line1(a.text).slice(0, 2000) : '', required: !!a.required };
}

/**
 * Where it runs (task T-AL6J S7, design entwicklung/design/agent-runner.html): here (this workbench) · github (the
 * Workspaces, lib/workspaces.js) · runner (a Runner of the internal: a group, or one runner "@name"; lib/agent-runner-remote.js).
 * pool = the Team-Topf for the AI on a runner (empty: the runner's own access). In the file: "runs-on: runner support",
 * "runs-on: runner @team-rechner-01", "pool: team-a".
 * github · azure: GitHub Actions / Azure Pipelines (lib/agent-cloud.js). access = the secret that opens the place (a
 * name from Memory › Secrets, "access: GH_TOKEN"); pool = the Team-Topf by OIDC (GitHub only), empty: its own key.
 */
const WHERE = ['here', 'github', 'azure', 'runner'];
const CLOUD = ['github', 'azure'];
function cleanRunsOn(v, pool, access) {
  let o = v && typeof v === 'object' ? v : null;
  if (!o) { const p = line1(v).split(' '); o = { where: p[0], group: p[1] && !p[1].startsWith('@') ? p[1] : '', runner: p[1] && p[1].startsWith('@') ? p[1].slice(1) : '' }; }
  const where = WHERE.includes(o.where) ? o.where : 'here';
  const id = x => (/^[a-z0-9][a-z0-9-]{0,63}$/.test(line1(x)) ? line1(x) : '');
  const r = { where, group: where === 'runner' ? id(o.group) : '', runner: where === 'runner' ? id(o.runner) : '', pool: where === 'runner' || where === 'github' ? id(o.pool ?? pool) : '' };
  if (CLOUD.includes(where)) { const a = line1(o.access ?? access); r.access = /^[A-Za-z_][A-Za-z0-9_]{0,79}$/.test(a) ? a : ''; }
  if (r.runner) r.group = '';
  return r;
}

/** Where the result goes, besides the run's folder: task:<type> · reply (to the source, as a draft) · branch · channel · notify */
const DELIVER = ['task', 'reply', 'branch', 'channel', 'notify'];
const cleanDeliver = v => [...new Set(listOf(v).map(s => s.replace(/\s+/g, '')).filter(s => DELIVER.includes(s.split(':')[0])))];

/** The triggers of a definition written the old way (trigger/schedule/event in one line each). */
function legacyTriggers(i) {
  if (i.trigger === 'schedule' && i.schedule) return [{ kind: 'schedule', spec: i.schedule, when: '' }];
  if (i.trigger === 'event' && i.event) return [{ kind: 'event', spec: i.event, when: '' }];
  return [];
}

/** Only known fields with allowed values survive. */
function clean(input) {
  const i = input || {};
  const may = { ...DEFAULTS.may };
  for (const k of Object.keys(may)) { const v = (i.may || {})[k] ?? i[k]; if (VALUES.includes(v)) may[k] = v; }
  const always = (Array.isArray(i.always) ? i.always : String(i.always || '').split(/[;\n]/)).map(s => String(s).replace(/\s+/g, ' ').trim()).filter(Boolean).slice(0, 50);
  const rawTriggers = Array.isArray(i.triggers) ? i.triggers : [].concat(i['trigger*'] || []);
  const triggers = (rawTriggers.length ? rawTriggers : legacyTriggers(i)).map(cleanTrigger).filter(Boolean).slice(0, 20);
  const mcpMay = {};
  const mm = i.mcpMay && typeof i.mcpMay === 'object' ? Object.entries(i.mcpMay) : listOf(i['mcp-may']).map(s => s.split(/\s+/));
  for (const [s, v] of mm) if (NAME.test(String(s || '')) && VALUES.includes(v)) mcpMay[s] = v;
  const first = triggers[0];
  return {
    id: String(i.id || ''),
    agent: String(i.agent || '').trim().slice(0, 80),
    // T-QBSY: a job may start an agent team instead of one agent (agents/workflows/<id>.md, lib/agent-team-run.js)
    team: ID.test(String(i.team || '')) ? String(i.team) : '',
    ai: AIS.includes(i.ai) ? i.ai : DEFAULTS.ai,
    model: String(i.model || '').trim().slice(0, 80),
    on: bool(i.on, true),
    triggers,
    // the first trigger in the old words, for readers that know only one
    trigger: first && (first.kind === 'schedule' || first.kind === 'event') ? first.kind : first ? first.kind : 'manual',
    schedule: (triggers.find(t => t.kind === 'schedule') || {}).spec || '',
    event: (triggers.find(t => t.kind === 'event') || {}).spec || '',
    mcp: listOf(i.mcp).filter(s => NAME.test(s)).slice(0, 30),
    mcpMay,
    skills: listOf(i.skills).filter(s => NAME.test(s)).slice(0, 100),
    keys: listOf(i.keys).filter(s => /^[A-Za-z_][A-Za-z0-9_]{0,79}$/.test(s)).slice(0, 50),
    deliver: i.deliver === undefined ? [...DEFAULTS.deliver] : cleanDeliver(i.deliver),
    artifacts: (Array.isArray(i.artifacts) ? i.artifacts : [].concat(i['artifact*'] || [])).map(cleanArtifact).filter(Boolean).slice(0, 30),
    perDay: num(i.perDay ?? i['per-day'], 0, 0, 1000),
    notifyOn: NOTIFY_ON.includes(String(i.notifyOn ?? i['notify-on'] ?? '')) ? String(i.notifyOn ?? i['notify-on']) : DEFAULTS.notifyOn,
    runsOn: cleanRunsOn(i.runsOn ?? i['runs-on'], i.pool, i.access),
    // where the result lies (lib/agent-storages.js); empty: written before the storages, it keeps what it did
    store: [...new Set(listOf(i.store).filter(x => ID.test(x)))].slice(0, 10),
    may,
    minutes: num(i.minutes, DEFAULTS.minutes, 1, 600),
    usd: num(i.usd, DEFAULTS.usd, 0.01, 1000),
    loopGuard: bool(i.loopGuard ?? i['loop-guard'], true),
    memory: bool(i.memory, true),
    always: [...new Set(always)],
    task: String(i.task || '').replace(/\r\n/g, '\n').trim(),
  };
}

// keys that may come more than once in the file
const REPEAT = new Set(['trigger', 'artifact']);
function parse(text, id = '') {
  const src = String(text || '').replace(/^﻿/, '').replace(/\r\n/g, '\n');
  const m = src.match(/^---\n([\s\S]*?)\n---[ \t]*(?:\n|$)/);
  const meta = {};
  if (m) {
    for (const line of m[1].split('\n')) {
      const kv = line.match(/^([\w-]+)\s*:\s*(.*)$/);
      if (!kv) continue;
      meta[kv[1]] = kv[2].trim();
      if (REPEAT.has(kv[1])) (meta[kv[1] + '*'] = meta[kv[1] + '*'] || []).push(kv[2].trim());
    }
  }
  // "trigger: manual|schedule|event" alone is the old way of writing; the lines with a spec are the new one (webhook and
  // message need no spec: alone they are new)
  const trig = (meta['trigger*'] || []).filter(t => /^\s*\w+\s+\S/.test(t) || /^\s*(webhook|message)\s*$/.test(t));
  meta['trigger*'] = trig;
  return clean({ ...meta, id, task: m ? src.slice(m[0].length) : src });
}

function render(def) {
  const d = clean(def);
  const lines = ['---', ...(d.team ? [`team: ${d.team}`] : [`agent: ${d.agent}`]), `ai: ${d.ai}`, `model: ${d.model}`, `on: ${d.on}`];
  for (const t of d.triggers) lines.push(`trigger: ${t.kind} ${t.spec}${t.when ? ' | ' + t.when : ''}`);
  if (d.mcp.length) lines.push(`mcp: ${d.mcp.join(', ')}`);
  if (Object.keys(d.mcpMay).length) lines.push(`mcp-may: ${Object.entries(d.mcpMay).map(([s, v]) => s + ' ' + v).join(', ')}`);
  if (d.skills.length) lines.push(`skills: ${d.skills.join(', ')}`);
  if (d.keys.length) lines.push(`keys: ${d.keys.join(', ')}`);
  lines.push(`deliver: ${d.deliver.join(', ')}`);
  for (const a of d.artifacts) lines.push(`artifact: ${a.name} | ${a.kind} | ${a.how}${a.how === 'format' ? ' ' + a.format : a.how === 'own' ? ' ' + a.text : ''} | ${a.required ? 'required' : 'optional'}`);
  for (const k of Object.keys(d.may)) lines.push(`${k}: ${d.may[k]}`);
  lines.push(`minutes: ${d.minutes}`, `usd: ${d.usd}`);
  if (d.perDay) lines.push(`per-day: ${d.perDay}`);
  if (d.notifyOn !== DEFAULTS.notifyOn) lines.push(`notify-on: ${d.notifyOn}`);
  if (d.runsOn.where !== 'here') lines.push(`runs-on: ${d.runsOn.where}${d.runsOn.runner ? ' @' + d.runsOn.runner : d.runsOn.group ? ' ' + d.runsOn.group : ''}`);
  if (d.runsOn.pool) lines.push(`pool: ${d.runsOn.pool}`);
  if (d.runsOn.access) lines.push(`access: ${d.runsOn.access}`);
  if (d.store.length) lines.push(`store: ${d.store.join(', ')}`);
  lines.push(`loop-guard: ${d.loopGuard ? 'on' : 'off'}`, `memory: ${d.memory ? 'on' : 'off'}`);
  if (d.always.length) lines.push(`always: ${d.always.join('; ')}`);
  lines.push('---', '', d.task, '');
  return lines.join('\n');
}

function list(root) {
  let files = [];
  try { files = fs.readdirSync(defsDir(root)).filter(f => f.endsWith('.md') && f !== 'REGISTRY.md' && ID.test(f.slice(0, -3))); } catch { /* none yet */ }
  return files.sort().map(f => { const id = f.slice(0, -3); return { ...parse(fs.readFileSync(path.join(defsDir(root), f), 'utf8'), id), file: slash(path.relative(root, path.join(defsDir(root), f))) }; });
}
const read = (root, id) => list(root).find(d => d.id === id) || null;

function save(root, input, { was = null } = {}) {
  const d = clean(input);
  if (!ID.test(d.id)) return { ok: false, error: 'id' };
  if (!d.agent && !d.team) return { ok: false, error: 'agent' };
  // a team job: the team exists, and it runs here (its roles run one after the other in this workbench)
  if (d.team && !require('./workflows').list(root).some(w => w.id === d.team)) return { ok: false, error: 'team' };
  if (d.team && d.runsOn.where !== 'here') return { ok: false, error: 'team-here' };
  // the old way (one trigger from the page of S1): it becomes a trigger line
  const raw = input || {};
  if (!Array.isArray(raw.triggers) && raw.trigger === 'schedule' && !scheduleOk(raw.schedule)) return { ok: false, error: 'schedule' };
  if (!Array.isArray(raw.triggers) && raw.trigger === 'event' && !String(raw.event || '').trim()) return { ok: false, error: 'event' };
  for (const t of d.triggers) {
    if (t.kind === 'schedule' && !scheduleOk(t.spec)) return { ok: false, error: 'schedule' };
    if ((t.kind === 'event' || t.kind === 'source') && !t.spec) return { ok: false, error: 'event' };
    if (t.when) { try { require('./channels').compile(t.when); } catch { return { ok: false, error: 'when' }; } }
  }
  if (d.runsOn.where === 'runner' && !d.runsOn.group && !d.runsOn.runner) return { ok: false, error: 'runs-on' };
  if (d.store.length) { const known = new Set(require('./agent-storages').list(root).map(x => x.id)); if (d.store.some(x => !known.has(x))) return { ok: false, error: 'store' }; }
  for (const a of d.artifacts) if (a.how === 'format' && !require('./agent-formats').read(root, a.format)) return { ok: false, error: 'format' };
  const f = defFile(root, d.id);
  if (was !== d.id && fs.existsSync(f)) return { ok: false, error: 'exists' };
  fs.mkdirSync(path.dirname(f), { recursive: true });
  fs.writeFileSync(f, render(d));
  if (was && was !== d.id) { try { fs.unlinkSync(defFile(root, was)); } catch { /* gone */ } }
  return { ok: true, id: d.id, file: slash(path.relative(root, f)) };
}

function remove(root, id) {
  if (!ID.test(String(id || ''))) return { ok: false, error: 'id' };
  try { fs.unlinkSync(defFile(root, id)); return { ok: true }; } catch { return { ok: false, error: 'missing' }; }
}

/** "Allowed for good" from an answer: the tool and the command (or file) it asked about. */
function addAlways(root, id, entry) {
  const d = read(root, id);
  if (!d) return { ok: false, error: 'missing' };
  if (!d.always.includes(entry)) d.always.push(entry);
  return save(root, d, { was: id });
}

// ── the schedule ──

const HM = /^([01]?\d|2[0-3]):([0-5]\d)$/;
function cronField(s, min, max) {
  const out = new Set();
  for (const part of String(s).split(',')) {
    const m = part.match(/^(\*|\d+(?:-\d+)?)(?:\/(\d+))?$/);
    if (!m) return null;
    let [a, b] = m[1] === '*' ? [min, max] : m[1].split('-').map(Number);
    if (b === undefined) b = m[2] ? max : a;
    const step = Number(m[2] || 1);
    if (a < min || b > max || a > b || step < 1) return null;
    for (let v = a; v <= b; v += step) out.add(v);
  }
  return out;
}
function cronOf(expr) {
  const f = String(expr).trim().split(/\s+/);
  if (f.length !== 5) return null;
  const [mi, h, dom, mon, dow] = [cronField(f[0], 0, 59), cronField(f[1], 0, 23), cronField(f[2], 1, 31), cronField(f[3], 1, 12), cronField(f[4].replace(/\b7\b/g, '0'), 0, 6)];
  return mi && h && dom && mon && dow ? { mi, h, dom, mon, dow, anyDom: f[2] === '*', anyDow: f[4] === '*' } : null;
}

/** The schedule as { kind, … } or null: daily 07:00 · weekdays 07:00 · every 60 · once 2026-11-21T07:00 · cron 0 7 * * 1-5 */
function scheduleOf(spec) {
  const s = String(spec || '').trim();
  let m;
  if ((m = s.match(/^(daily|weekdays)\s+(\S+)$/)) && HM.test(m[2])) { const [, hh, mm] = m[2].match(HM); return { kind: m[1], h: +hh, m: +mm }; }
  if ((m = s.match(/^every\s+(\d+)$/)) && +m[1] >= 5 && +m[1] <= 10080) return { kind: 'every', minutes: +m[1] };
  if ((m = s.match(/^once\s+(\S+)$/)) && !Number.isNaN(Date.parse(m[1]))) return { kind: 'once', at: Date.parse(m[1]) };
  if ((m = s.match(/^cron\s+(.+)$/)) && cronOf(m[1])) return { kind: 'cron', cron: cronOf(m[1]) };
  return null;
}
const scheduleOk = spec => !!scheduleOf(spec);

function matchesMinute(sc, d) {
  if (sc.kind === 'daily') return d.getHours() === sc.h && d.getMinutes() === sc.m;
  if (sc.kind === 'weekdays') return d.getDay() >= 1 && d.getDay() <= 5 && d.getHours() === sc.h && d.getMinutes() === sc.m;
  if (sc.kind === 'cron') {
    const c = sc.cron;
    if (!c.mi.has(d.getMinutes()) || !c.h.has(d.getHours()) || !c.mon.has(d.getMonth() + 1)) return false;
    const domOk = c.dom.has(d.getDate()), dowOk = c.dow.has(d.getDay());
    return c.anyDom && c.anyDow ? true : c.anyDom ? dowOk : c.anyDow ? domOk : domOk || dowOk;
  }
  return false;
}

/** The times the schedule falls on in (from, to] (ms, local time), at most `max`. `last` = the last run, for "every". */
function dueBetween(spec, from, to, { last = 0, max = 50 } = {}) {
  const sc = scheduleOf(spec);
  if (!sc || to <= from) return [];
  if (sc.kind === 'once') return sc.at > from && sc.at <= to ? [sc.at] : [];
  if (sc.kind === 'every') {
    const step = sc.minutes * 60000;
    const out = [];
    let t = last ? last + step : from + step;
    while (t <= from) t += step;
    for (; t <= to && out.length < max; t += step) out.push(t);
    return out;
  }
  const out = [];
  const start = new Date(from); start.setSeconds(0, 0);
  let t = start.getTime() + 60000;
  const end = Math.min(to, from + 8 * 86400000);
  for (; t <= end && out.length < max; t += 60000) if (matchesMinute(sc, new Date(t))) out.push(t);
  return out;
}

/** The next time after `from` (ms) or 0. */
function nextDue(spec, from = Date.now(), { last = 0 } = {}) {
  const d = dueBetween(spec, from, from + 8 * 86400000, { last, max: 1 });
  return d[0] || 0;
}

// ── this machine's state ──

const projectKey = root => slash(path.resolve(root)).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(-120);
const stateFile = root => path.join(home(), 'agent-runs', projectKey(root) + '.json');
function state(root) {
  const s = readJson(stateFile(root), {}) || {};
  // seen: the failed runs this person has looked at ("<id>/<run>", lib/agent-run-needs.js) — kept through every tick
  return { lastCheck: Number(s.lastCheck) || 0, missed: s.missed && typeof s.missed === 'object' ? s.missed : {}, lastFire: s.lastFire || {}, eventsAt: Number(s.eventsAt) || 0, seen: Array.isArray(s.seen) ? s.seen.filter(x => typeof x === 'string') : [] };
}
function setState(root, s) {
  const f = stateFile(root);
  try { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, JSON.stringify(s, null, 2) + '\n'); } catch { /* next tick */ }
}

/**
 * One step of the schedule (the workbench calls it every half minute): which agents are due now, and — when the
 * last check is long ago (the workbench was closed) — which runs were missed. Missed runs are not started; the
 * person catches up or skips them (catchUp / skip). → { due: [{ id, at, trigger }], missed: { id: [times] } }
 */
const GAP = 3 * 60000;
function tick(root, now = Date.now()) {
  const s = state(root);
  const from = s.lastCheck || now - 60000;
  const due = [];
  const defs = list(root).filter(d => d.on);
  // the schedules of an agent on a Runner fire on the internal (lib/agent-runner-remote.js), not here
  for (const d of defs.filter(x => x.runsOn.where === 'here')) {
    for (const t of d.triggers.filter(x => x.kind === 'schedule')) {
      const times = dueBetween(t.spec, from, now, { last: Number(s.lastFire[d.id]) || 0 });
      if (!times.length) continue;
      const late = times.filter(x => now - x > GAP);
      const fresh = times.filter(x => now - x <= GAP);
      if (late.length) s.missed[d.id] = [...new Set([...(s.missed[d.id] || []), ...late])].sort().slice(-20);
      if (fresh.length && !due.some(x => x.id === d.id)) { due.push({ id: d.id, at: fresh[fresh.length - 1], trigger: 'schedule' }); s.lastFire[d.id] = now; }
    }
  }
  // events written by Trinity (lib/hooks.js fire, feedback-loop.js) and by the Quellen (engine/ui.js) since the last look
  for (const e of eventsSince(root, s.eventsAt)) {
    s.eventsAt = Math.max(s.eventsAt, e.at);
    for (const d of defs) {
      const t = d.triggers.find(x => (x.kind === 'event' && eventMatches(x.spec, e)) || (x.kind === 'source' && sourceMatches(x, e)));
      if (t) due.push({ id: d.id, at: e.at, trigger: t.kind, event: e });
    }
  }
  s.lastCheck = now;
  setState(root, s);
  return { due, missed: s.missed };
}

function missed(root) {
  const s = state(root), defs = list(root);
  return Object.entries(s.missed).filter(([id, t]) => t.length && defs.some(d => d.id === id)).map(([id, times]) => ({ id, times }));
}
/** The person decided: the missed runs of these agents (all when none named) are dropped; the caller starts the ones to catch up. */
function clearMissed(root, ids) {
  const s = state(root);
  for (const id of ids && ids.length ? ids : Object.keys(s.missed)) delete s.missed[id];
  setState(root, s);
}

// ── events ──

const eventsFile = root => path.join(root, '.cache', 'agent-events.jsonl');
/** A Trinity event an agent may react to (called where Trinity fires its own hooks). Never throws. */
function noteEvent(root, event, vars = {}) {
  try {
    if (!list(root).some(d => d.on && d.triggers.some(t => (t.kind === 'event' || t.kind === 'source') && t.spec.split(' ')[0] === event))) return false;
    fs.mkdirSync(path.dirname(eventsFile(root)), { recursive: true });
    fs.appendFileSync(eventsFile(root), JSON.stringify({ at: Date.now(), event, vars }) + '\n');
    return true;
  } catch { return false }
}
function eventsSince(root, at) {
  let text = '';
  try { text = fs.readFileSync(eventsFile(root), 'utf8'); } catch { return []; }
  const out = [];
  for (const l of text.split('\n')) { if (!l) continue; try { const e = JSON.parse(l); if (e.at > at) out.push(e); } catch { /* skip */ } }
  if (text.length > 200000) { try { fs.writeFileSync(eventsFile(root), out.map(e => JSON.stringify(e)).join('\n') + (out.length ? '\n' : '')); } catch { /* later */ } }
  return out;
}
/** "test-red 2": the event test-red, and vars.count (or anzahl) at least 2. */
/**
 * A Quelle brought something (an event of lib/channels.js: { hook: "<quelle>:neu", neu: [...] }, noted with its vars):
 * the trigger's spec is the hook, its "when" a Bedingung over ereignis and neu, as in Einstellungen › Übersicht.
 */
function sourceMatches(t, e) {
  if (t.spec.split(' ')[0] !== e.event) return false;
  if (!t.when) return true;
  const ev = { ...(e.vars || {}), hook: e.event, neu: (e.vars && e.vars.neu) || [] };
  const r = require('./channels').check(t.when, ev);
  return r.ok && r.value;
}

function eventMatches(spec, e) {
  const [id, n] = String(spec || '').trim().split(/\s+/);
  if (!id || id !== e.event) return false;
  if (!n) return true;
  const c = Number((e.vars || {}).count ?? (e.vars || {}).anzahl);
  return Number.isFinite(c) ? c >= Number(n) : true;
}

// ── runs: reading ──

const RUN = /^\d{4}-\d{2}-\d{2}-\d{4}(-\d{2})?$/;
function runsOf(root, id, { limit = 50 } = {}) {
  let names = [];
  try { names = fs.readdirSync(path.join(runsRoot(root), id)).filter(n => RUN.test(n)); } catch { return []; }
  return names.sort().reverse().slice(0, limit).map(run => summary(root, id, run)).filter(Boolean);
}
function allRuns(root, { limit = 30 } = {}) {
  return list(root).flatMap(d => runsOf(root, d.id, { limit })).sort((a, b) => String(b.start).localeCompare(String(a.start))).slice(0, limit);
}

function artifactsOf(dir) {
  const a = path.join(dir, 'artifacts');
  const out = [];
  const walk = (d, pre) => {
    let es = [];
    try { es = fs.readdirSync(d, { withFileTypes: true }); } catch { return; }
    for (const e of es) {
      const rel = pre ? pre + '/' + e.name : e.name;
      if (e.isDirectory()) { if (out.length < 200) walk(path.join(d, e.name), rel); continue; }
      let st = null; try { st = fs.statSync(path.join(d, e.name)); } catch { continue; }
      out.push({ name: rel, kind: kindOfFile(e.name), size: st.size, at: st.mtime.toISOString() });
    }
  };
  walk(a, '');
  if (fs.existsSync(path.join(dir, 'report.md'))) out.unshift({ name: 'report.md', kind: 'report', size: fs.statSync(path.join(dir, 'report.md')).size, at: fs.statSync(path.join(dir, 'report.md')).mtime.toISOString(), top: true });
  return out;
}
function kindOfFile(name) {
  const e = path.extname(name).toLowerCase();
  if (['.png', '.jpg', '.jpeg', '.gif', '.webp', '.svg'].includes(e)) return 'image';
  if (['.mp4', '.webm', '.mov'].includes(e)) return 'video';
  if (['.patch', '.diff'].includes(e)) return 'diff';
  if (['.md', '.txt', '.html', '.pdf'].includes(e)) return 'doc';
  if (['.json', '.csv', '.xml', '.yaml', '.yml', '.log'].includes(e)) return 'data';
  if (e === '.url') return 'link';
  return 'file';
}

/** First heading of the report → title; first paragraph → the line the list shows. */
function reportHead(text) {
  const t = String(text || '').replace(/\r\n/g, '\n');
  const title = (t.match(/^#\s+(.+)$/m) || [])[1] || '';
  // the first lines of text that are no heading and no list (also without a blank line under the title)
  const lines = t.split('\n').map(s => s.trim());
  const at = lines.findIndex(s => s && !/^#/.test(s) && !/^([-*]|\d+\.)\s/.test(s));
  let para = '';
  for (let i = at; at >= 0 && i < lines.length && lines[i] && !/^#/.test(lines[i]) && !/^([-*]|\d+\.)\s/.test(lines[i]); i++) para += ' ' + lines[i];
  para = para.replace(/`([^`]*)`/g, '$1').replace(/\*\*([^*]+)\*\*/g, '$1').replace(/\[([^\]]+)\]\([^)]*\)/g, '$1').replace(/\s+/g, ' ').trim();
  return { title: title.trim().slice(0, 160), line: para.slice(0, 300) };
}

function summary(root, id, run) {
  const dir = runDirOf(root, id, run);
  const l = readJson(F.readPath(dir, F.names.run));
  if (!l) return null;
  let report = '';
  try { report = fs.readFileSync(F.readPath(dir, F.names.report), 'utf8'); } catch { /* not yet */ }
  const head = reportHead(report);
  const open = openApprovals(dir, root);
  const res = require('./agent-results').read(root, id, run);
  return { ...l, id, run, status: open.length && l.status === 'running' ? 'waiting' : l.status, title: head.title, line: head.line, artifacts: artifactsOf(dir), approvals: open, results: { total: res.items.length, open: res.open } };
}

/** Only the run's status from its run.json (running, done, failed …), '' when there is none; for the live event. */
function statusOf(root, id, run) {
  if (!ID.test(String(id || '')) || !RUN.test(String(run || ''))) return '';
  const l = readJson(F.readPath(path.join(runsRoot(root), id, run), F.names.run));
  return l && typeof l.status === 'string' ? l.status : '';
}

/** T-QBSY: every question of a run, also the answered ones (state yes / no / gone, how: yes · always · no), oldest first. */
function allApprovals(dir, root = dir) {
  const approvals = approvalsDir(root, dir);
  let fs_ = [];
  try { fs_ = fs.readdirSync(approvals).filter(f => f.endsWith('.json')); } catch { return []; }
  return fs_.map(f => readJson(path.join(approvals, f))).filter(a => a && a.id).sort((a, b) => String(a.t || '').localeCompare(String(b.t || '')));
}

function openApprovals(dir, root = dir) {
  const approvals = approvalsDir(root, dir);
  let fs_ = [];
  try { fs_ = fs.readdirSync(approvals).filter(f => f.endsWith('.json')); } catch { return []; }
  return fs_.map(f => readJson(path.join(approvals, f))).filter(a => a && a.state === 'open');
}

/** One run in full: the summary, the report, the steps (the Live tree of lib/history.js) and the messages. */
function runOne(root, id, run) {
  if (!ID.test(String(id || '')) || !RUN.test(String(run || ''))) return null;
  const s = summary(root, id, run);
  if (!s) return null;
  const dir = runDirOf(root, id, run);
  let report = '';
  try { report = fs.readFileSync(F.readPath(dir, F.names.report), 'utf8'); } catch { /* not yet */ }
  const verlauf = require('./history');
  const lines = ablaufLines(root, s);
  const ablauf = lines.length ? { id: s.session || run, ...verlauf.build(root, lines) } : null;
  // the playbook lines this run proposed, as they stand now (the Bericht tab asks yes or no for the open ones)
  let playbook = null;
  if (s.playbook && s.agent) {
    const pb = require('./agent-playbook').view(root, s.agent);
    playbook = { ...s.playbook, file: pb.file, entries: pb.entries.filter(e => (s.playbook.proposed || []).includes(e.id)) };
  }
  // T-QBSY: the task the run got (def.json in its folder), its job ('' for a run by hand) and the job's file — the
  // Trinity page shows the task as the first message, and where „Immer für diesen Agent“ writes
  const def = readJson(path.join(dir, 'def.json')) || {};
  const job = s.job === null ? '' : typeof s.job === 'string' ? s.job : (fs.existsSync(defFile(root, id)) ? id : '');
  return { ...s, report, ablauf, playbook, messages: messages(dir), dir: slash(path.relative(root, dir)), resultItems: require('./agent-results').read(root, id, run).items,
    asked: allApprovals(dir, root).map(a => ({ id: a.id, t: a.t || '', tool: a.tool || '', what: String(a.what || '').slice(0, 2000), state: a.state, how: a.how || '', by: a.by || '', remote: !!a.remote })),
    task: String(def.task || ''), job, jobFile: job ? slash(path.relative(root, defFile(root, job))) : '', store: Array.isArray(def.store) ? def.store : [] };
}

const parseLines = text => String(text || '').split('\n').filter(Boolean).map(l => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean);
/**
 * The run's steps in Live's lines: when it is over, its timeline.jsonl; while it runs, the recording Trinity's hooks
 * make in the worktree (Claude) together with the run's own lines (steps.jsonl: Codex's steps, questions, Loop-Guard).
 */
function ablaufLines(root, s) {
  const dir = runDirOf(root, s.id, s.run);
  try { return parseLines(fs.readFileSync(F.readPath(dir, F.names.timeline), 'utf8')); } catch { /* still running */ }
  let own = [], live = [];
  try { own = parseLines(fs.readFileSync(F.readPath(dir, F.names.steps), 'utf8')); } catch { /* none */ }
  if (s.verlauf) { try { live = parseLines(fs.readFileSync(s.verlauf, 'utf8')); } catch { /* not there */ } }
  if (!live.length) { try { live = parseLines(fs.readFileSync(path.join(dir, 'stream.jsonl'), 'utf8')); } catch { /* none */ } }
  return mergeLines(live, own);
}
const mergeLines = (a, b) => [...a, ...b].sort((x, y) => String(x.t).localeCompare(String(y.t)));

function messages(dir) {
  try { return fs.readFileSync(path.join(dir, 'messages.jsonl'), 'utf8').split('\n').filter(Boolean).map(l => JSON.parse(l)); } catch { return []; }
}
function addMessage(root, id, run, text, by = '') {
  const dir = runDirOf(root, id, run);
  const t = String(text || '').trim().slice(0, 4000);
  if (!t || !fs.existsSync(path.join(dir, 'run.json'))) return { ok: false, error: t ? 'missing' : 'empty' };
  fs.appendFileSync(path.join(dir, 'messages.jsonl'), JSON.stringify({ t: new Date().toISOString(), by: String(by || '').slice(0, 80), text: t, delivered: false }) + '\n');
  return { ok: true };
}

/** The person answers a question of a running agent: yes, no, or always (then the definition remembers it). */
function answer(root, id, run, approval, how, by = '') {
  const dir = runDirOf(root, id, run);
  const f = path.join(approvalsDir(root, dir), String(approval || '').replace(/[^A-Za-z0-9-]/g, '') + '.json');
  const a = readJson(f);
  if (!a) return { ok: false, error: 'missing' };
  if (a.state !== 'open') return { ok: false, error: 'answered' };
  if (!['yes', 'no', 'always'].includes(how)) return { ok: false, error: 'answer' };
  a.state = how === 'no' ? 'no' : 'yes'; a.how = how; a.by = String(by || '').slice(0, 80); a.answeredAt = new Date().toISOString();
  fs.writeFileSync(f, JSON.stringify(a, null, 2));
  if (how === 'always') addAlways(root, id, a.tool + (a.what ? ' ' + a.what : ''));
  return { ok: true };
}

/** A file of a run for the browser: only below its folder. */
function fileOf(root, id, run, name) {
  if (!ID.test(String(id || '')) || !RUN.test(String(run || ''))) return null;
  const dir = runDirOf(root, id, run);
  const n = String(name || '');
  const isReport = F.canonical(n) === F.names.report;
  const base = isReport ? dir : path.join(dir, 'artifacts');
  const f = isReport ? F.readPath(dir, n) : path.resolve(base, n);
  const r = path.relative(base, f);
  if (!n || r.startsWith('..') || path.isAbsolute(r) || !fs.existsSync(f) || !fs.statSync(f).isFile()) return null;
  return f;
}

/** What the agent noted in earlier runs, the newest last (memory). */
function notes(root, id, { max = 5 } = {}) {
  const current = notesFile(root, id);
  const old = path.join(path.dirname(current), F.candidates(F.names.notes)[1]);
  const entries = [old, current].flatMap(file => {
    try { return fs.readFileSync(file, 'utf8').split(/\n(?=## )/); } catch { return []; }
  });
  return [...new Set(entries.map(s => s.trim()).filter(s => s.startsWith('## ')))].slice(-max);
}

module.exports = {
  ID, AIS, TRIGGERS, VALUES, DEFAULTS, NOTIFY_ON,
  notesFile, approvalsDir, cfg, defsDir, runsRoot, defFile, runDirOf,
  clean, parse, render, list, read, save, remove, addAlways,
  scheduleOf, scheduleOk, dueBetween, nextDue, tick, missed, clearMissed, state, setState, stateFile,
  noteEvent, eventsSince, eventMatches, eventsFile,
  runsOf, allRuns, summary, statusOf, runOne, artifactsOf, reportHead, openApprovals, messages, addMessage, answer, fileOf, notes, kindOfFile, RUN,
  parseLines, mergeLines, readJson, sourceMatches, cleanTrigger, cleanArtifact, DELIVER, TRIGGER_KINDS,
};
