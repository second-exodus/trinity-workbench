'use strict';

/**
 * skills-place.js — every skill as a /command in every AI system the team uses.
 *
 * Each system reads commands from its own folder, in its own form:
 *   Claude Code     .claude/skills/<id>/SKILL.md     (project: the normal sync delivers these)
 *   GitHub Copilot  .github/prompts/<id>.prompt.md
 *   Cursor          .cursor/commands/<id>.md
 *   Windsurf        .windsurf/workflows/<id>.md
 *   OpenClaw        .agents/skills/<id>/SKILL.md     (the project agent skills of an OpenClaw workspace)
 * Two levels: in the project (in git, for the team) and on this machine (for all of one's
 * projects, never in git). The files are copies of the skill's source with a marker line;
 * Trinity renews them when it saves and only ever removes files it wrote itself (recorded in
 * a manifest: project files in trinity-memory/project/skills-placed.json, machine files in
 * .cache/skills-placed-here.json). .cursor/rules and the single instruction files stay with
 * apply-workspaces — this layer never writes there.
 *
 * Settings: in trinity-memory/project/skills.json (systems, project folders, which skill
 * where, the free wishes for the AI); the folders on this machine in .cache/skills-here.json.
 */

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const paths = require('./paths').paths;
const { parseFrontmatterText } = require('./skill-frontmatter');
const skills = require('./skills');
const flows = require('./flows.js');

const MARK = 'trinity: Kopie des Skills';
const home = () => os.homedir();
const vscodeUser = () => (process.platform === 'win32' ? path.join(process.env.APPDATA || path.join(home(), 'AppData', 'Roaming'), 'Code', 'User')
  : process.platform === 'darwin' ? path.join(home(), 'Library', 'Application Support', 'Code', 'User') : path.join(home(), '.config', 'Code', 'User'));

const SYSTEMS = {
  claude: { form: 'dir', project: '.claude/skills', global: () => path.join(home(), '.claude', 'skills'), synced: true },
  copilot: { form: 'prompt', project: '.github/prompts', global: () => path.join(vscodeUser(), 'prompts') },
  cursor: { form: 'cmd', project: '.cursor/commands', global: null },
  windsurf: { form: 'flow', project: '.windsurf/workflows', global: null },
  openclaw: { form: 'dir', project: '.agents/skills', global: () => path.join(home(), '.openclaw', 'skills') },
};
const ASSISTANT = { 'claude-code': 'claude', copilot: 'copilot', cursor: 'cursor', windsurf: 'windsurf', openclaw: 'openclaw' };
const PLACES = ['p', 'g', 'pg', ''];

const cfgFile = root => skills.configFile(root);
const hereFile = root => path.join(root, '.cache', 'skills-here.json');
const manifestProject = root => path.join(paths(root).projectDir, 'skills-placed.json');
const manifestHere = root => path.join(root, '.cache', 'skills-placed-here.json');
const readJson = (f, d) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return d; } };
const hash = s => crypto.createHash('sha1').update(s).digest('hex').slice(0, 16);
const rel = (root, f) => path.relative(root, f).replace(/\\/g, '/');
const tilde = f => (f.startsWith(home()) ? '~' + f.slice(home().length).replace(/\\/g, '/') : f.replace(/\\/g, '/'));

function primary(root) {
  let a = 'claude-code';
  try { a = JSON.parse(fs.readFileSync(paths(root).projectConfigFile, 'utf8')).aiAssistant || a; } catch { /* default */ }
  return ASSISTANT[a] || null;
}

/** The settings: what the project says, plus this machine's folders. Defaults filled in. */
function readSettings(root) {
  require('./ai-systems').apply(root);   // T-C3RC: AIs added as entries get the skills in their own form and folder
  const c = readJson(cfgFile(root), {});
  const h = readJson(hereFile(root), {});
  const prim = primary(root);
  const out = { primary: prim, systems: {}, dirs: {}, place: c.place || {}, every: c.every || {}, wish: c.wish || '' };
  for (const k of Object.keys(SYSTEMS)) {
    out.systems[k] = k === prim || !!(c.systems && c.systems[k]);
    const extra = (c.dirs && c.dirs[k] && c.dirs[k].project) || [];
    const glob = h.dirs && h.dirs[k] && Array.isArray(h.dirs[k].global) ? h.dirs[k].global : (SYSTEMS[k].global ? [SYSTEMS[k].global()] : []);
    out.dirs[k] = { project: [SYSTEMS[k].project, ...extra.filter(d => d && d !== SYSTEMS[k].project)], global: glob };
  }
  return out;
}

/** Clean a draft: known systems and places only, folders inside the project, no ../ */
function normalize(root, d) {
  const ids = new Set(skills.list(root).map(s => s.id));
  const prim = primary(root);
  const out = { systems: {}, dirs: {}, place: {}, every: {}, wish: String(d.wish || '').trim(), globalDirs: {} };
  for (const k of Object.keys(SYSTEMS)) {
    if (k !== prim && d.systems && d.systems[k]) out.systems[k] = true;
    const proj = ((d.dirs && d.dirs[k] && d.dirs[k].project) || []).map(x => String(x || '').trim().replace(/\\/g, '/').replace(/\/+$/, '')).filter(Boolean);
    for (const x of proj) if (/(^|\/)\.\.(\/|$)/.test(x) || path.isAbsolute(x)) throw new Error(`„${x}“: nur Ordner im Projekt, ohne ../`);
    const extra = [...new Set(proj.filter(x => x !== SYSTEMS[k].project))];
    if (extra.length) out.dirs[k] = { project: extra };
    const glob = ((d.dirs && d.dirs[k] && d.dirs[k].global) || []).map(x => String(x || '').trim()).filter(Boolean);
    out.globalDirs[k] = glob.map(g => (g.startsWith('~') ? path.join(home(), g.slice(1)) : g));
  }
  for (const [id, v] of Object.entries(d.place || {})) {
    if (!ids.has(id)) continue;
    for (const [k, p] of Object.entries(v || {})) if (SYSTEMS[k] && PLACES.includes(p)) (out.place[id] = out.place[id] || {})[k] = p;
  }
  for (const [id, v] of Object.entries(d.every || {})) if (ids.has(id) && v === false) out.every[id] = false;
  return out;
}

/** Where a skill goes for one system and level: 'p' project, 'g' this machine. */
function placeOf(st, id, k) {
  const v = st.place[id] && st.place[id][k] !== undefined ? st.place[id][k] : '';
  if (v) return v;
  return st.every[id] === false ? '' : 'p';
}

/** The text of one placed file, in the system's form; a marker says who wrote it. */
function render(s, form) {
  const text = fs.readFileSync(s.file, 'utf8');
  const { body } = parseFrontmatterText(text);
  const mark = `<!-- ${MARK} „${s.id}“ (${s.provider.path || s.file}). Trinity erneuert sie, nicht von Hand ändern. -->`;
  const desc = String(s.description || s.id).replace(/\r?\n/g, ' ');
  if (form === 'dir') return text.replace(/^(---\r?\n[\s\S]*?\r?\n---\r?\n?)/, `$1${mark}\n`);
  if (form === 'prompt') return ['---', `description: ${desc}`, 'mode: agent', '---', mark, '', body.trim(), ''].join('\n');
  if (form === 'flow') return ['---', `description: ${desc}`, '---', mark, '', body.trim(), ''].join('\n');
  return [mark, '', `# ${s.id}`, '', desc, '', body.trim(), ''].join('\n');
}
function fileFor(form, dir, id) {
  return form === 'dir' ? path.join(dir, id, 'SKILL.md') : path.join(dir, form === 'prompt' ? `${id}.prompt.md` : `${id}.md`);
}

/** Every file this layer should write for a settings state: abs path → { text, level, system, skill }. */
function desired(root, st) {
  const targets = {};
  const core = require('./core');
  const all = skills.list(root).filter(s => core.skillAllowed(root, s.id));   // trinity-core: skills switched off or not yet set up stay out
  for (const k of Object.keys(SYSTEMS)) {
    if (!st.systems[k]) continue;
    const sys = SYSTEMS[k];
    for (const s of all) {
      const where = placeOf(st, s.id, k);
      if (where.includes('p')) {
        for (const d of st.dirs[k].project) {
          if (sys.synced && d === sys.project) continue;              // the normal sync delivers these
          targets[path.resolve(root, d === sys.project ? sys.project : d, fileFor(sys.form, '', s.id))] = { text: render(s, sys.form), level: 'project', system: k, skill: s.id };
        }
      }
      if (where.includes('g')) for (const d of st.dirs[k].global) targets[path.resolve(fileFor(sys.form, d, s.id))] = { text: render(s, sys.form), level: 'global', system: k, skill: s.id };
    }
  }
  return targets;
}

/** The settings as the plan/apply functions use them (dirs merged). */
function effective(root, draft) {
  const n = normalize(root, draft);
  const prim = primary(root);
  const st = { primary: prim, systems: {}, dirs: {}, place: n.place, every: n.every, wish: n.wish };
  for (const k of Object.keys(SYSTEMS)) {
    st.systems[k] = k === prim || !!n.systems[k];
    st.dirs[k] = { project: [SYSTEMS[k].project, ...((n.dirs[k] && n.dirs[k].project) || [])], global: n.globalDirs[k] || [] };
  }
  return { st, n };
}

function manifests(root) {
  return { ...readJson(manifestProject(root), {}), ...Object.fromEntries(Object.entries(readJson(manifestHere(root), {})).map(([f, v]) => [path.resolve(f), v])) };
}

/** What saving would change, nothing written. Rows grouped by system and level. */
function plan(root, draft) {
  const { st, n } = effective(root, draft);
  const want = desired(root, st);
  const had = manifests(root);
  const rows = [];
  const label = (f, w) => (w.level === 'global' ? tilde(f) : rel(root, f));
  for (const [f, w] of Object.entries(want)) {
    const prev = had[rel(root, f)] || had[f];
    const exists = fs.existsSync(f);
    if (!exists) rows.push({ kind: 'add', path: label(f, w), group: w.system + '|' + w.level });
    else if (!prev || prev.hash !== hash(w.text) || readOr(f) !== w.text) rows.push({ kind: 'mod', path: label(f, w), group: w.system + '|' + w.level, foreign: !prev && !String(readOr(f)).includes(MARK) });
  }
  for (const [key, v] of Object.entries(had)) {
    const f = path.isAbsolute(key) ? key : path.resolve(root, key);
    if (!want[f] && fs.existsSync(f)) rows.push({ kind: 'del', path: v.level === 'global' ? tilde(f) : rel(root, f), group: v.system + '|' + v.level, kept: readOr(f) !== null && hash(readOr(f)) !== v.hash });
  }
  const saved = readJson(cfgFile(root), {});
  const cfgNext = JSON.stringify({ systems: n.systems, dirs: n.dirs, place: n.place, every: n.every, wish: n.wish });
  const cfgNow = JSON.stringify({ systems: saved.systems || {}, dirs: saved.dirs || {}, place: saved.place || {}, every: saved.every || {}, wish: saved.wish || '' });
  if (cfgNext !== cfgNow) rows.unshift({ kind: fs.existsSync(cfgFile(root)) ? 'mod' : 'add', path: rel(root, cfgFile(root)), group: 'project' });
  if ((saved.wish || '') !== n.wish) for (const f of skills.instructionFiles(root)) rows.splice(1, 0, { kind: 'mod', path: rel(root, f) + ' › Skills', group: 'ai' });
  const files = rows.filter(r => r.group !== 'project' && r.group !== 'ai').length;
  return { rows, commit: rows.length ? 'trinity: ' + require('./i18n').commitMsg(root, 'place.files', { n: files }) : '' };
}
const readOr = f => { try { return fs.readFileSync(f, 'utf8'); } catch { return null; } };

/** T-C3RC: one file Trinity wrote, into its manifest (lib/ai-sync.js after a decision). */
function remember(root, file, entry) {
  const m = entry.level === 'global' ? manifestHere(root) : manifestProject(root);
  const had = readJson(m, {});
  had[entry.level === 'global' ? path.resolve(file) : rel(root, file)] = entry;
  fs.mkdirSync(path.dirname(m), { recursive: true });
  fs.writeFileSync(m, JSON.stringify(had, null, 2) + '\n', 'utf8');
}

/** A skill was deleted: its copies in the other systems' folders go (only what Trinity wrote and nobody changed). → project files touched */
function dropSkill(root, id) {
  const touched = [];
  const drop = (file, abs) => {
    const had = readJson(file, null);
    if (!had) return;
    let changed = false;
    for (const [key, v] of Object.entries(had)) {
      if (v.skill !== id) continue;
      const f = abs(key), cur = readOr(f);
      if (cur !== null && hash(cur) === v.hash) {
        fs.rmSync(f);
        if (SYSTEMS[v.system] && SYSTEMS[v.system].form === 'dir') { try { fs.rmdirSync(path.dirname(f)); } catch { /* not empty */ } }
        if (v.level === 'project') touched.push(f);
      }
      delete had[key]; changed = true;
    }
    if (changed) { fs.writeFileSync(file, JSON.stringify(had, null, 2) + '\n', 'utf8'); if (file === manifestProject(root)) touched.push(file); }
  };
  drop(manifestProject(root), k => (path.isAbsolute(k) ? k : path.resolve(root, k)));
  drop(manifestHere(root), k => path.resolve(k));
  return touched;
}

/** What lies in the systems' folders that Trinity did not write ("Gefunden, nicht von Trinity"). */
function found(root, draft) {
  const { st } = effective(root, draft || readSettingsDraft(root));
  const had = manifests(root);
  const ours = new Set(skills.list(root).map(s => s.id));
  const foreign = [];
  for (const k of Object.keys(SYSTEMS)) {
    for (const level of ['project', 'global']) for (const d of st.dirs[k][level]) {
      const dir = level === 'project' ? path.resolve(root, d) : d;
      let names = [];
      try { names = fs.readdirSync(dir, { withFileTypes: true }); } catch { continue; }
      for (const e of names) {
        const id = e.name.replace(/\.prompt\.md$|\.md$/, '');
        const f = SYSTEMS[k].form === 'dir' ? path.join(dir, e.name, 'SKILL.md') : path.join(dir, e.name);
        if (ours.has(id) || had[rel(root, f)] || had[f] || !fs.existsSync(f) || (SYSTEMS[k].form === 'dir') !== e.isDirectory()) continue;
        const text = String(readOr(f));
        if (text.includes(MARK)) continue;
        // prompts (texts called with /) belong to Brain › Prompts (lib/prompts.js), not to this page
        if (SYSTEMS[k].form === 'prompt' || text.includes(require('./prompts').MARK)) continue;
        foreign.push({ system: k, level, id, path: level === 'project' ? rel(root, f) : tilde(f) });
      }
    }
  }
  return foreign;
}

/** The settings as a draft for the page (what normalize takes back). */
function readSettingsDraft(root) {
  const s = readSettings(root);
  return { systems: s.systems, dirs: Object.fromEntries(Object.entries(s.dirs).map(([k, v]) => [k, { project: v.project, global: v.global.map(tilde) }])), place: s.place, every: s.every, wish: s.wish };
}

/**
 * Save: settings (project + this machine), write the wanted files, remove the ones Trinity
 * wrote earlier and that are no longer wanted (only if nobody changed them), renew the AI
 * section, one commit of the project files. Never pushes.
 */
function apply(root, draft, { commit = false } = {}) {
  const { st, n } = effective(root, draft);
  const want = desired(root, st);
  const had = manifests(root);
  const kept = [];
  const touched = [];
  const removed = [];
  for (const [key, v] of Object.entries(had)) {
    const f = path.isAbsolute(key) ? key : path.resolve(root, key);
    if (want[f]) continue;
    const cur = readOr(f);
    if (cur === null) continue;
    if (hash(cur) !== v.hash) { kept.push(v.level === 'global' ? tilde(f) : rel(root, f)); continue; }
    fs.rmSync(f);
    if (SYSTEMS[v.system] && SYSTEMS[v.system].form === 'dir') { try { fs.rmdirSync(path.dirname(f)); } catch { /* not empty */ } }
    if (v.level === 'project') { touched.push(f); removed.push(f); }
  }
  const mProject = {}, mHere = {};
  // T-C3RC: a copy changed at the AI (or there before Trinity) waits for the sync core (lib/ai-sync.js): an AI merges
  // it, unless the rule for skills is „brain“
  const sync = require('./ai-sync');
  const brainWins = sync.ruleOf(root, 'skills') === 'brain';
  const held = [];
  for (const [f, w] of Object.entries(want)) {
    const cur = readOr(f), prev = had[rel(root, f)] || had[f];
    if (!brainWins && cur !== null && cur !== w.text && (prev ? hash(cur) !== prev.hash : !cur.includes(MARK))) {
      held.push(w.level === 'global' ? tilde(f) : rel(root, f));
      if (prev) { if (w.level === 'project') mProject[rel(root, f)] = prev; else mHere[f] = prev; }
      continue;
    }
    if (cur !== w.text) { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, w.text, 'utf8'); }
    sync.seen(root, w.text);
    const entry = { hash: hash(w.text), system: w.system, skill: w.skill, level: w.level };
    if (w.level === 'project') { mProject[rel(root, f)] = entry; touched.push(f); } else mHere[f] = entry;
  }
  const cfg = { ...readJson(cfgFile(root), { version: 1, skills: {} }), systems: n.systems, dirs: n.dirs, place: n.place, every: n.every, wish: n.wish };
  for (const k of ['systems', 'dirs', 'place', 'every']) if (!Object.keys(cfg[k]).length) delete cfg[k];
  if (!cfg.wish) delete cfg.wish;
  fs.mkdirSync(path.dirname(cfgFile(root)), { recursive: true });
  fs.writeFileSync(cfgFile(root), JSON.stringify(cfg, null, 2) + '\n', 'utf8');
  fs.writeFileSync(manifestProject(root), JSON.stringify(mProject, null, 2) + '\n', 'utf8');
  fs.mkdirSync(path.dirname(hereFile(root)), { recursive: true });
  fs.writeFileSync(hereFile(root), JSON.stringify({ dirs: Object.fromEntries(Object.entries(n.globalDirs).map(([k, v]) => [k, { global: v }])) }, null, 2) + '\n', 'utf8');
  fs.writeFileSync(manifestHere(root), JSON.stringify(mHere, null, 2) + '\n', 'utf8');
  const ai = skills.syncInstructions(root);
  let r = {};
  if (commit) {
    const ignored = f => { try { require('node:child_process').execFileSync('git', ['check-ignore', '-q', f], { cwd: root, stdio: 'ignore' }); return true; } catch { return false; } };
    // removed files: stage the deletion here (commitPaths only adds what still exists)
    for (const f of removed) { try { require('node:child_process').execFileSync('git', ['rm', '-q', '--cached', '--ignore-unmatch', '--', rel(root, f)], { cwd: root, stdio: 'ignore' }); } catch { /* not tracked */ } }
    const list = [cfgFile(root), manifestProject(root), ...ai, ...touched].filter(f => !ignored(f));
    r = flows.commitChangedFiles(root, [...new Set(list)], 'trinity: ' + require('./i18n').commitMsg(root, 'place'), false);
  }
  return { committed: !!r.committed, error: r.error || null, detail: r.detail || '', kept, held };
}

module.exports = { manifests, remember, hash, dropSkill, SYSTEMS, MARK, primary, readSettings, readSettingsDraft, normalize, effective, desired, plan, apply, found, render, tilde };
