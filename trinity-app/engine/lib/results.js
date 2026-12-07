'use strict';

const fs   = require('node:fs');
const path = require('node:path');

const { paths } = require('./paths.js');

/**
 * Ergebnisse: what a skill says it makes (its results, lib/skills.js) against what the runs
 * really wrote (lib/runs.js, lib/history.js).
 *
 *   forTask(root, 'T-4')  → the task's block „Ergebnisse“: per skill used in its runs every result
 *                           with ✓ (the file a run wrote, its parts checked) or – (missing), all runs
 *                           with the project files they changed, and the files TASK.md links.
 *   atStop(root, session) → at the end of a run: a result with Pflicht that is missing, or a file
 *                           that lacks parts of its template → { block, tell } for the stop hook.
 *
 * A result is only „entstanden“ when a run of this task wrote a file at its place — an old file from
 * another task never counts. A place Trinity cannot check (no path, "per the project's conventions")
 * shows as a line without ✓ or –.
 */

const slash = p => String(p || '').replace(/\\/g, '/');
const esc = s => s.replace(/[.+?^${}()|[\]\\]/g, '\\$&');
const readOr = f => { try { return fs.readFileSync(f, 'utf8'); } catch { return null; } };

/** A place pattern → a regular expression for a path in the project. YYYY-MM-DD, *, <name>, T-XXXX are wildcards. */
function placeRe(pattern) {
  let s = '';
  const p = slash(pattern).replace(/^\.\//, '').replace(/\/+$/, '');
  for (const part of p.split(/(YYYY-MM-DD|T-XXXX|<[^>/]*>|\*\*|\*)/)) {
    if (part === 'YYYY-MM-DD') s += '\\d{4}-\\d{2}-\\d{2}';
    else if (part === 'T-XXXX') s += 'T-[0-9A-Z]{4}';
    else if (part === '**') s += '.*';
    else if (part === '*' || /^<[^>/]*>$/.test(part)) s += '[^/]*';
    else s += esc(part);
  }
  return s;
}

/**
 * Where a result lands here: the project's folder (Einstellungen › Skills) or the skill's own place.
 * → { shown, re } or null when the place is nothing Trinity can check.
 */
function placeOf(skill, o) {
  const skills = require('./skills');
  const loc = slash(o.location).trim();
  if (!loc || /^[—–-]+$/.test(loc) || !/[/.]/.test(loc) || /\s/.test(loc)) return null;
  const last = loc.split('/').pop();
  const isFile = /\.[a-z0-9]+$/i.test(last) || last.includes('*');
  const dir = ((skill.project && skill.project.outputs) || {})[o.name] || skills.defaultDir(loc);
  const shown = isFile ? (dir ? dir + '/' : '') + last : dir.replace(/\/+$/, '') + '/';
  const re = new RegExp('^' + (isFile ? (dir ? placeRe(dir) + '/' : '') + placeRe(last) : placeRe(dir) + '/.+') + '$', 'i');
  return { shown, re };
}

/** The parts of a template a file has: a heading with that text (markdown #… or html <h1-6>). */
function partsIn(text, parts, format) {
  if (!parts || !parts.length || !['md', 'html'].includes(format) || text === null) return [];
  const has = p => {
    const e = esc(p.trim());
    return new RegExp(`^#{1,6}\\s+${e}\\s*#*\\s*$`, 'im').test(text) || new RegExp(`<h[1-6][^>]*>\\s*${e}\\s*</h[1-6]>`, 'i').test(text);
  };
  return parts.map(name => ({ name, ok: has(name) }));
}

/**
 * Each result of these skills against the written files (paths in the project, newest last).
 * → [{ skill, outputs: [{ name, kind, format, weight, what, place, checkable, file, parts, ok }] }]
 */
function judge(root, skillIds, written) {
  const skills = require('./skills');
  const all = Object.fromEntries(skills.list(root).map(s => [s.id, s]));
  const files = [...new Set((written || []).map(slash))];
  const out = [];
  for (const id of skillIds) {
    const s = all[id];
    if (!s || !s.outputs.length) continue;
    out.push({ skill: id, outputs: s.outputs.map(o => {
      const at = placeOf(s, o);
      const hit = at ? [...files].reverse().find(f => at.re.test(f) && fs.existsSync(path.join(root, f))) : null;
      const parts = hit ? partsIn(readOr(path.join(root, hit)), o.parts, o.format) : (o.parts || []).map(name => ({ name, ok: false }));
      return { name: o.name.replace(/s*((run log|state))s*$/i, ''), kind: o.kind, format: o.format, weight: o.weight, what: o.what, place: at ? at.shown : o.location, checkable: !!at,
        file: hit || null, parts, ok: at ? !!hit && parts.every(p => p.ok) : null };
    }) });
  }
  return out;
}

/** Files a markdown text links ([…](…) / ![…](…)) that exist in the project, relative to the project. */
function linkedFiles(root, mdFile) {
  const text = readOr(mdFile);
  if (!text) return [];
  const out = [];
  for (const m of text.matchAll(/\]\(([^)\s]+)\)/g)) {
    let ref = m[1].split('#')[0];
    try { ref = decodeURI(ref); } catch { /* as written */ }
    if (!ref || /^[a-z]+:/i.test(ref) || /\.md$/i.test(ref)) continue;
    const abs = path.resolve(path.dirname(mdFile), ref);
    if (!abs.startsWith(path.resolve(root) + path.sep)) continue;
    try { if (fs.statSync(abs).isFile()) out.push(slash(path.relative(root, abs))); } catch { /* gone */ }
  }
  return Array.from(new Set(out));
}

/** The skills a run used (every agent). */
const skillsOfRun = r => [...new Set((r.agents || []).flatMap(a => (a.genutzt && a.genutzt.skills) || []))];

/** The block „Ergebnisse“ of one task. */
function forTask(root, taskId) {
  const laeufe = require('./runs');
  const runs = laeufe.all(root).filter(r => r.aufgabe === taskId);   // newest first
  const skillIds = [...new Set(runs.flatMap(skillsOfRun))];
  // oldest first, so the newest file of a place wins
  const written = runs.slice().reverse().flatMap(r => r.geschrieben || []);
  const skills = judge(root, skillIds, written);
  const resultFiles = new Set(skills.flatMap(s => s.outputs.map(o => o.file).filter(Boolean)));
  const p = paths(root);
  const inside = (f, dir) => { const d = slash(path.relative(root, dir)); return d && (f === d || f.startsWith(d + '/')); };
  let extra = [];
  try {
    const t = require('./flows').lookupTaskById(root, taskId);
    const mds = fs.existsSync(t.dir) && fs.statSync(t.dir).isDirectory() ? fs.readdirSync(t.dir).filter(n => n.endsWith('.md')).map(n => path.join(t.dir, n)) : [t.file];
    extra = [...new Set(mds.flatMap(f => linkedFiles(root, f)))].filter(f => !resultFiles.has(f));
  } catch { /* task gone */ }
  // what each run brought (lib/effect.js): Ausgang, what was nachgebessert, the Urteil
  let wk = {};
  try { wk = require('./effect').forRuns(root, runs); } catch { wk = {}; }
  const list = runs.map(r => {
    const geschrieben = (r.geschrieben || []).map(slash);
    return {
      file: r.file, ki: r.ki || '', von: r.von || '', bis: r.bis || '', sitzung: r.sitzung || '', wirkung: wk[r.file] || null,
      skills: skillsOfRun(r),
      results: geschrieben.filter(f => resultFiles.has(f)).length,
      // what the run changed in the project itself: not its results, not Trinity's own folders
      changed: geschrieben.filter(f => !resultFiles.has(f) && !inside(f, p.memoryDir) && !inside(f, p.brainDir) && !/^\.(cache|claude|trinity)\//.test(f)),
    };
  });
  const outs = skills.flatMap(s => s.outputs.filter(o => o.checkable));
  return { skills, runs: list, extra, expected: outs.length, made: outs.filter(o => o.ok).length };
}

/**
 * At the end of a run (the main conversation stops): the results of the skills this session called
 * that are missing (Pflicht → block, sollte → tell) or lack parts of their template (tell). Each once.
 */
function atStop(root, sessionId) {
  const verlauf = require('./history');
  const lines = verlauf.lines(root, sessionId);
  if (!lines.length) return { block: '', tell: '' };
  const sess = verlauf.session(root, sessionId);
  const used = [...new Set(sess.agents.flatMap(a => Object.keys(verlauf.used(a).skill || {})))];
  if (!used.length) return { block: '', tell: '' };
  const written = lines.filter(l => l.ev === 'after-write' && l.datei).map(l => slash(l.datei));
  try { written.push(...require('./weights').shellWritten(root, lines)); } catch { /* writes only */ }
  const told = path.join(verlauf.dirOf(root), String(sessionId).replace(/[^\w.-]/g, '') + '.told.json');
  const was = (() => { try { return JSON.parse(fs.readFileSync(told, 'utf8')); } catch { return {}; } })();
  const t = require('./i18n').forProject(root);
  const block = [], tell = [];
  for (const s of judge(root, used, written)) {
    for (const o of s.outputs) {
      if (!o.checkable || o.ok || o.weight === 'may') continue;
      const key = `out|${s.skill}|${o.name}`;
      if (was[key]) continue;
      was[key] = true;
      if (!o.file) (o.weight === 'must' ? block : tell).push(t('er.ai.missing', { skill: s.skill, name: o.name, place: o.place }));
      else tell.push(t('er.ai.parts', { skill: s.skill, name: o.name, file: o.file, parts: o.parts.filter(p => !p.ok).map(p => p.name).join(', ') }));
    }
  }
  if (block.length || tell.length) { try { fs.mkdirSync(path.dirname(told), { recursive: true }); fs.writeFileSync(told, JSON.stringify(was)); } catch { /* said again next time */ } }
  return { block: block.join('\n'), tell: tell.join('\n') };
}

/** Is any result of any skill a Pflicht (then the stop check entries are written)? */
function anyMust(root) {
  try { return require('./skills').list(root).some(s => s.outputs.some(o => o.weight === 'must')); } catch { return false; }
}

module.exports = { forTask, atStop, judge, placeOf, placeRe, partsIn, linkedFiles, anyMust };
