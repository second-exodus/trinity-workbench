'use strict';

/**
 * effect.js — what the runs brought: per run the Ausgang, what was nachgebessert (git) and the person's Urteil;
 * per skill a Befund (läuft gut · braucht Pflege · wird übersehen · passt nicht · lohnt sich nicht? · zu wenig Läufe);
 * for the project the Befund in one sentence, the Kennzahlen with their meaning, the weeks by Ausgang and
 * „Was auffällt“ — each with its evidence and one next step (a task for the AI, or a place in the app).
 * Design: entwicklung/design/wirkung.html (trinity-core step 5). Doc: trinity-app/docs/wirkung.md.
 *
 *   analyze(root, { days, now })     the whole picture (Übersicht › Nutzung, trinity_stats part wirkung)
 *   judge(root, file, wert, satz)    the Urteil of one run (passt | passt-nicht), written into the run file, committed
 *   act(root, insightId)             the next step of one insight: a task in the default flow, committed
 *   dismiss(root, insightId)         „Lassen“: hidden on this machine until its numbers change
 *
 * Rules (decided 2026-11-05):
 *   nachgebessert  the next commit that changes a file of the run comes from no run and lies within 24 h
 *   Urteil         from the person; the AI writes one only when the person said it in the chat (von: chat)
 *   Befund         läuft gut ≥ 75 % ohne Nacharbeit · braucht Pflege ≥ 50 % or a correction that repeats ·
 *                  passt nicht < 50 % or 2× „passt nicht“ · übersehen in ≥ 1 of 5 fitting runs · no figure under 5 runs
 */

const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { paths } = require('./paths.js');

const DAY = 86400000, H = 3600000;
const GOOD = 75, CARE = 50, MIN_RUNS = 5, MISSED = 0.2, WEEKS = 8;
const readJson = f => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return null; } };
const slash = p => String(p || '').split(path.sep).join('/').replace(/\\/g, '/');

// real paths on both sides: Windows may name the same folder short (JEAN-N~1) and long (git's answer)
const real = p => { try { return fs.realpathSync.native(p); } catch { return path.resolve(p); } };
function gitTop(root) { try { return real(execFileSync('git', ['-C', root, 'rev-parse', '--show-toplevel'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim()); } catch { return ''; } }
function git(top, args) { try { return execFileSync('git', ['-C', top, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], maxBuffer: 32 * 1024 * 1024 }); } catch { return ''; } }

/** A path a run wrote → relative to the git top ('' when outside). */
function relTop(root, top, p) {
  const abs = path.isAbsolute(p) ? p : path.resolve(real(paths(root).host), p);
  const r = slash(path.relative(top, abs));
  return r && !r.startsWith('..') ? r : '';
}
const skillsOf = r => [...new Set((r.agents || []).flatMap(a => (a.genutzt && a.genutzt.skills) || []))];
const isOwnCommit = s => /^(lauf|trinity|task):/.test(s);

/** Ausgang of a run with a task: weiter (moved to a later step), fertig (moved to the last), offen (not moved). */
function ausgangOf(root, r, cache) {
  if (!r.aufgabe) return '';
  const moves = (r.agents || []).flatMap(a => a.verschoben || []).filter(m => m.aufgabe === r.aufgabe);
  if (!moves.length) return 'offen';
  try {
    const cfg = cache.cfg || (cache.cfg = require('./flows').loadWorkflowConfig(root));
    const t = cache.tasks.find(x => x.id === r.aufgabe);
    const flow = t && cfg.flows.find(f => f.id === t.flow);
    const last = flow ? flow.steps[flow.steps.length - 1].name : '';
    if (last && moves.some(m => String(m.nach || '') === last || String(m.nach || '').toLowerCase().includes(String(last).toLowerCase()))) return 'fertig';
  } catch { /* weiter */ }
  return 'weiter';
}

/** The first hand commit within 24 h after the run on each file it wrote. → [{ path, at, mins, add, del, hash, lines }] */
function nachOf(root, top, r, windows) {
  if (!top || !r.bis) return [];
  const bis = Date.parse(r.bis), out = [];
  for (const p of (r.geschrieben || []).slice(0, 20)) {
    const rel = relTop(root, top, p);
    if (!rel) continue;
    const log = git(top, ['log', '--reverse', `--since=${new Date(bis).toISOString()}`, `--until=${new Date(bis + 24 * H).toISOString()}`, '--format=%x1e%H%x09%aI%x09%s', '--numstat', '--', rel]);
    for (const chunk of log.split('\x1e').filter(Boolean)) {
      const [head, ...stat] = chunk.trim().split('\n');
      const [hash, at, ...s] = head.split('\t');
      const t = Date.parse(at);
      if (isOwnCommit(s.join('\t')) || t <= bis) continue;
      if (windows.some(([a, z]) => t >= a && t <= z)) continue;   // inside another run: the AI, not a hand
      const ns = (stat.find(l => l.trim()) || '0\t0').split('\t');
      const diff = git(top, ['show', '-U0', '--format=', hash, '--', rel]).split('\n').filter(l => /^[-+]/.test(l) && !/^(---|\+\+\+)/.test(l)).slice(0, 40);
      out.push({ path: rel, at, mins: Math.round((t - bis) / 60000), add: Number(ns[0]) || 0, del: Number(ns[1]) || 0, hash: hash.slice(0, 10), lines: diff });
      break;
    }
  }
  // files nobody touched by hand in that day are simply absent
  return out;
}

/** One run with what it brought. */
function enrich(root, top, r, windows, cache) {
  const nach = nachOf(root, top, r, windows);
  const u = r.urteil && ['passt', 'passt-nicht'].includes(r.urteil.wert) ? r.urteil : null;
  const state = u && u.wert === 'passt-nicht' ? 'bad' : nach.length ? 'warn' : u ? 'good' : 'none';
  const mins = r.von && r.bis ? Math.max(0, Math.round((Date.parse(r.bis) - Date.parse(r.von)) / 60000)) : 0;
  return { file: r.file ? slash(path.isAbsolute(r.file) ? path.relative(root, r.file) : r.file) : '', von: r.von, bis: r.bis, ki: r.ki || '', aufgabe: r.aufgabe || '', skills: skillsOf(r),
    ausgang: ausgangOf(root, r, cache), nach, urteil: u, state, clean: state === 'good' || state === 'none', mins, written: (r.geschrieben || []).map(p => relTop(root, top, p)).filter(Boolean) };
}

/** Paths a skill names in its text (`migrations/`, `docs/api/`): what its work looks like. */
function skillPaths(text) {
  const out = new Set();
  for (const m of String(text || '').matchAll(/`([A-Za-z0-9_.-]+\/[A-Za-z0-9_./*-]*)`/g)) {
    const p = m[1].replace(/\*.*$/, '');
    if (!p || /^(trinity|\.claude|\.github|https?:)/.test(p) || p.includes('..')) continue;
    out.add(p.endsWith('/') ? p : p.replace(/[^/]*$/, '') || p);
  }
  return [...out].filter(Boolean);
}

/** The same correction after two runs of a skill: the del/add lines both commits share. */
function repeated(runs) {
  const by = new Map();
  for (const r of runs) for (const n of r.nach) {
    const key = n.path;
    if (!by.has(key)) by.set(key, []);
    by.get(key).push({ run: r, n });
  }
  for (const [file, list] of by) {
    if (list.length < 2) continue;
    const sets = list.map(x => new Set(x.n.lines.map(l => l.trim())));
    const common = [...sets[0]].filter(l => sets.slice(1).every(s => s.has(l)));
    const both = common.some(l => l.startsWith('-')) && common.some(l => l.startsWith('+'));
    if (both) return { file, runs: list.length, of: runs.length, lines: list[0].n.lines.filter(l => common.includes(l.trim())).slice(0, 12), mins: list.map(x => x.n.mins) };
  }
  return null;
}

function befundOf(s) {
  if (s.n === 0) return s.missed >= 2 ? 'missed' : 'idle';
  if (s.missed >= 2 && s.missed / (s.missed + s.n) >= MISSED) return 'missed';
  if (s.n >= MIN_RUNS && (s.clean < CARE || s.bad >= 2)) return 'bad';
  if (s.repeat || (s.n >= MIN_RUNS && s.clean < GOOD)) return 'care';
  if (s.n >= MIN_RUNS) return 'good';
  return s.bad >= 2 ? 'bad' : 'few';
}
const median = a => { const v = [...a].sort((x, y) => x - y); return v.length ? v[Math.floor(v.length / 2)] : 0; };
const pct = (a, b) => (b ? Math.round(100 * a / b) : 0);

function dismissFile(root) { return path.join(root, '.cache', 'wirkung-lassen.json'); }

/** The whole picture. */
function analyze(root, { days = 30, now = Date.now() } = {}) {
  const laeufe = require('./runs');
  const top = gitTop(root);
  const all = laeufe.all(root);
  const windows = all.map(r => [Date.parse(r.von), Date.parse(r.bis || r.von) + 15 * 60000]);
  const cache = { tasks: [] };
  try { cache.tasks = require('./flows').scanAllTasks(root); } catch { cache.tasks = []; }
  const from = now - Math.max(days || 0, WEEKS * 7) * DAY;
  const runs = all.filter(r => Date.parse(r.von) >= from).map(r => enrich(root, top, r, windows.filter(w => w[0] !== Date.parse(r.von)), cache));
  const inDays = (r, a, z) => { const t = Date.parse(r.von); return t >= now - a * DAY && t < now - z * DAY; };
  const cur = runs.filter(r => inDays(r, days || 3650, 0)), prev = runs.filter(r => inDays(r, 2 * (days || 30), days || 30));

  // per skill
  let texts = [];
  try { texts = require('./usage').report(root, { days, now }).arts.skill.map(x => x.id); } catch { texts = []; }
  const skillText = {};
  try { for (const s of require('./skills').list(root)) { try { skillText[s.id] = fs.readFileSync(s.file ? path.resolve(root, s.file) : path.join(paths(root).skillsDir, s.id, 'SKILL.md'), 'utf8'); } catch { /* none */ } } } catch { /* none */ }
  const ids = [...new Set([...Object.keys(skillText), ...texts, ...cur.flatMap(r => r.skills)])];
  const skills = {};
  for (const id of ids) {
    const mine = cur.filter(r => r.skills.includes(id));
    const ps = skillPaths(skillText[id]);
    const missedRuns = ps.length ? cur.filter(r => !r.skills.includes(id) && r.written.some(w => ps.some(p => w.startsWith(p)))) : [];
    const s = { id, n: mine.length, clean: pct(mine.filter(r => r.clean).length, mine.length), bad: mine.filter(r => r.state === 'bad').length,
      missed: missedRuns.length, missedHow: missedRuns.slice(0, 3).map(r => r.aufgabe || r.von), paths: ps, repeat: repeated(mine),
      last: mine.length ? mine.map(r => r.bis || r.von).sort().pop() : '', kis: [...new Set(mine.map(r => r.ki).filter(Boolean))],
      weeks: weeksOf(mine, now), runs: mine.slice(0, 20), sentences: mine.filter(r => r.urteil && r.urteil.satz).map(r => ({ wert: r.urteil.wert, satz: r.urteil.satz, am: r.urteil.am })).slice(0, 5) };
    // time with and without it, tasks of the same kind (only from 5 each)
    const kind = t => (cache.tasks.find(x => x.id === t) || {}).kind || 'standard';
    const kinds = new Set(mine.filter(r => r.aufgabe).map(r => kind(r.aufgabe)));
    const w = mine.filter(r => r.aufgabe && r.ausgang !== 'offen').map(r => r.mins), wo = cur.filter(r => r.aufgabe && !r.skills.includes(id) && kinds.has(kind(r.aufgabe)) && r.ausgang !== 'offen').map(r => r.mins);
    s.zeit = w.length >= MIN_RUNS && wo.length >= MIN_RUNS ? { mit: median(w), ohne: median(wo), n: w.length, m: wo.length } : null;
    s.befund = befundOf(s);
    skills[id] = s;
  }

  // Kennzahlen (with 8 weekly points each)
  const clean = pct(cur.filter(r => r.clean).length, cur.length), cleanPrev = prev.length ? pct(prev.filter(r => r.clean).length, prev.length) : null;
  const tasked = cur.filter(r => r.aufgabe), withSkill = new Set(tasked.filter(r => r.skills.length).map(r => r.aufgabe)), allTasks = new Set(tasked.map(r => r.aufgabe));
  const ptasked = prev.filter(r => r.aufgabe), pWith = new Set(ptasked.filter(r => r.skills.length).map(r => r.aufgabe)), pAll = new Set(ptasked.map(r => r.aufgabe));
  const corr = cur.flatMap(r => r.nach), reps = Object.values(skills).filter(s => s.repeat).length;
  const weeks = weeksOf(runs, now);
  const kpi = {
    clean: { value: clean, prev: cleanPrev, band: cur.length < MIN_RUNS ? 'few' : clean >= GOOD ? 'good' : clean >= CARE ? 'care' : 'bad', every: clean < 100 && clean > 0 ? Math.max(2, Math.round(100 / (100 - clean))) : 0, spark: weeks.map(w => pct(w.good + w.none, w.n)) },
    runs: { value: cur.length, tasked: tasked.length, spark: weeks.map(w => w.n) },
    tasks: { value: pct(withSkill.size, allTasks.size), prev: pAll.size ? pct(pWith.size, pAll.size) : null, n: allTasks.size },
    corrected: { files: new Set(corr.map(n => n.path)).size, runs: cur.filter(r => r.nach.length).length, repeated: reps },
  };

  // the Befund of the project
  const list = Object.values(skills);
  const counts = { good: 0, care: 0, missed: 0, bad: 0, few: 0, idle: 0 };
  for (const s of list) counts[s.befund]++;

  // Was auffällt: evidence + one next step; the most useful first, at most five
  const out = [];
  for (const s of list.filter(x => x.repeat)) out.push({ id: 'rule:' + s.id, kind: 'rule', skill: s.id, score: 100 + s.repeat.runs, repeat: s.repeat });
  for (const s of list.filter(x => x.befund === 'bad')) out.push({ id: 'rework:' + s.id, kind: 'rework', skill: s.id, score: 90, clean: s.clean, n: s.n, sentences: s.sentences });
  for (const s of list.filter(x => x.befund === 'missed' || (x.missed >= 2 && x.befund !== 'missed'))) out.push({ id: 'trigger:' + s.id, kind: 'trigger', skill: s.id, score: 80 + s.missed, missed: s.missed, n: s.n, paths: s.paths });
  // a Pflicht that is not read: the „fehlt“ of the runs
  const fehlt = {};
  for (const r of all.filter(x => Date.parse(x.von) >= now - (days || 3650) * DAY)) for (const a of r.agents || []) for (const k of a.fehlt || []) { fehlt[k] = fehlt[k] || { n: 0, skills: {} }; fehlt[k].n++; for (const sk of skillsOf(r)) fehlt[k].skills[sk] = (fehlt[k].skills[sk] || 0) + 1; }
  for (const [k, f] of Object.entries(fehlt)) if (f.n >= 3 && f.n >= cur.length / 2) {
    const sk = Object.entries(f.skills).sort((a, b) => b[1] - a[1])[0];
    out.push({ id: 'link:' + k, kind: 'link', item: k, skill: sk ? sk[0] : '', score: 70, n: f.n, of: cur.length });
  }
  try { const c = require('./usage').report(root, { days, now }).commands.find(x => x.candidate && !x.in.length); if (c) out.push({ id: 'skill:' + c.cmd, kind: 'skill', cmd: c.cmd, score: 60, n: c.n, sessions: c.sessions }); } catch { /* none */ }
  const idle = list.filter(s => s.befund === 'idle').map(s => s.id);
  if (idle.length && cur.length >= MIN_RUNS) out.push({ id: 'off:' + idle.length, kind: 'off', skills: idle, score: 10, n: idle.length });
  const sig = x => [x.id, x.n || 0, x.missed || 0, (x.repeat && x.repeat.runs) || 0].join('|');
  const gone = readJson(dismissFile(root)) || {};
  const insights = out.filter(x => gone[x.id] !== sig(x)).sort((a, b) => b.score - a.score).slice(0, 5).map(x => ({ ...x, sig: sig(x) }));

  return { ok: true, days, runs: cur.length, kpi, weeks, skills, counts, insights, top: insights[0] || null, recording: require('./recording').status(root, { now, runs: all }), min: MIN_RUNS, bands: { good: GOOD, care: CARE } };
}

/** 8 weeks back from now: runs by state. */
function weeksOf(runs, now) {
  const out = [];
  for (let i = WEEKS - 1; i >= 0; i--) {
    const a = now - (i + 1) * 7 * DAY, z = now - i * 7 * DAY;
    const w = runs.filter(r => { const t = Date.parse(r.von); return t >= a && t < z; });
    out.push({ from: new Date(a).toISOString(), n: w.length, good: w.filter(r => r.state === 'good').length, none: w.filter(r => r.state === 'none').length, warn: w.filter(r => r.state === 'warn').length, bad: w.filter(r => r.state === 'bad').length });
  }
  return out;
}

/** Ausgang, nachgebessert and Urteil for some runs (the task block „Ergebnisse“). → { <file>: { ausgang, nach, urteil, state } } */
function forRuns(root, runs) {
  const top = gitTop(root), all = require('./runs').all(root);
  const windows = all.map(r => [Date.parse(r.von), Date.parse(r.bis || r.von) + 15 * 60000]);
  const cache = { tasks: [] };
  try { cache.tasks = require('./flows').scanAllTasks(root); } catch { cache.tasks = []; }
  const out = {};
  for (const r of runs) { const e = enrich(root, top, r, windows.filter(w => w[0] !== Date.parse(r.von)), cache); out[r.file] = { file: e.file, ausgang: e.ausgang, nach: e.nach.map(({ lines, ...n }) => n), urteil: e.urteil, state: e.state }; }
  return out;
}

/** The Urteil of one run, into its file, committed. von: person (the page) or chat (the AI, when the person said so). */
function judge(root, file, wert, satz = '', { von = 'person', commit = true } = {}) {
  if (!['passt', 'passt-nicht', ''].includes(wert)) return { ok: false, error: 'wert' };
  const abs = path.resolve(root, String(file || ''));
  if (!require('./runs').all(root).some(r => path.resolve(root, r.file) === abs)) return { ok: false, error: 'file' };
  const j = readJson(abs);
  if (!j) return { ok: false, error: 'file' };
  if (wert) j.urteil = { wert, ...(String(satz || '').trim() ? { satz: String(satz).trim().slice(0, 300) } : {}), von: von === 'chat' ? 'chat' : 'person', am: new Date().toISOString() };
  else delete j.urteil;
  fs.writeFileSync(abs, JSON.stringify(j, null, 2) + '\n', 'utf8');
  let c = {};
  if (commit && !path.relative(root, abs).startsWith('..') && !path.isAbsolute(path.relative(root, abs))) { try { c = require('./flows').commitChangedFiles(root, [abs], 'lauf: ' + require('./i18n').commitMsg(root, wert ? 'wk.urteil' : 'wk.urteil.weg', { wert, aufgabe: j.aufgabe || '' }), false); } catch { c = {}; } }
  return { ok: true, urteil: j.urteil || null, committed: !!c.committed };
}

/** The next step of an insight: a task for the AI (work language), committed. → { ok, task } */
function act(root, id, { now = Date.now() } = {}) {
  const v = analyze(root, { now });
  const x = v.insights.find(i => i.id === id);
  if (!x) return { ok: false, error: 'insight' };
  if (x.kind === 'off') return { ok: true, open: 'skills' };
  const t = require('./i18n').forProject(root);
  const diff = x.repeat ? ['', '', '```diff', ...x.repeat.lines, '```'].join('\n') : '';
  const vars = { skill: x.skill || '', file: x.repeat ? x.repeat.file : '', n: x.n || 0, runs: x.repeat ? x.repeat.runs : 0, missed: x.missed || 0, paths: (x.paths || []).join(', '), item: x.item || '', cmd: x.cmd || '', clean: x.clean || 0, sentences: (x.sentences || []).map(s => '- „' + s.satz + '“').join('\n') };
  const title = t('wk.t.' + x.kind, vars);
  const body = [t('wk.j.' + x.kind, vars) + diff, '', t('wk.j.review')].join('\n');
  const flows = require('./flows.js');
  const task = flows.addNewTask(root, { title, body });
  try { flows.commitChangedFiles(root, [task.dir, path.join(paths(root).projectDir, 'workflow.json')].filter(p => fs.existsSync(p)), 'task: ' + require('./i18n').commitMsg(root, 'wk.act', { task: task.id, title }), false); } catch { /* left for the next commit */ }
  dismiss(root, id, x.sig);
  return { ok: true, task: task.id };
}

/** „Lassen“: hidden on this machine until its numbers change. */
function dismiss(root, id, sig = '') {
  const f = dismissFile(root), j = readJson(f) || {};
  if (!sig) { const x = analyze(root).insights.find(i => i.id === id); if (!x) return { ok: false, error: 'insight' }; sig = x.sig; }
  j[id] = sig;
  fs.mkdirSync(path.dirname(f), { recursive: true });
  fs.writeFileSync(f, JSON.stringify(j, null, 2) + '\n', 'utf8');
  return { ok: true };
}

module.exports = { analyze, forRuns, judge, act, dismiss, befundOf, skillPaths, repeated, weeksOf, GOOD, CARE, MIN_RUNS };
