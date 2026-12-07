'use strict';

const fs = require('node:fs');
const mkdirp = dir => fs.mkdirSync(dir, { recursive: true });
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const { paths } = require('./paths.js');

/**
 * ai-sync — the sync core (T-C3RC step 2; design entwicklung/design/ki-sync.html, docs/ki-sync.md).
 *
 * The difference is worked out by code; what stays is decided by an AI. Per file at an AI there are three states:
 *   brain   what Trinity would write now (the brain's puzzle in the AI's form)
 *   ki      what lies there
 *   base    what Trinity wrote last (its hash in the manifests; the text, when seen, in .cache/ai-sync/base/)
 * and from them one state per row:
 *   same     ki = brain                                   nothing to do
 *   missing  no file yet                                  Trinity writes it
 *   brain    ki = base, the brain changed                 Trinity writes it
 *   ki       ki ≠ base, brain = base (changed at the AI)  an AI merges
 *   both     ki ≠ base, brain ≠ base                      an AI merges
 *   foreign  no base, a file Trinity did not write        an AI merges
 *
 * Rules per puzzle type in trinity-brain/ai/abgleich.json ({ "regeln": { "skills": "ki" }, "ki": "<connection>" }):
 *   ki         an AI merges brain and AI version; the result goes into the brain and to every AI (default)
 *   vorschlag  an AI merges; the result waits as a proposal until a person takes or drops it
 *   brain      the brain wins, no AI
 *   aus        the type is not synced
 * Which AI merges: abgleich.json → ki (a connection from Einstellungen › KI, lib/ai.js), else the first one.
 *
 * Types with a translator: skills (lib/skills-place.js). Step 3 adds the others (TRANSLATORS).
 *
 *   status(root)                     → { rules, rows: [{ id, ai, type, puzzle, level, state, proposal? }], counts }
 *   one(root, id)                    → the row with the texts (brain, ki, base) and a proposal if there is one
 *   merge(root, id, { chat })        → an AI merges one row → { ok, text, why }
 *   sync(root, { chat, commit })     → write what is plain, merge the rest by rule, place everything
 *   decide(root, id, choice)         → take (the proposal, or the AI's version as it is) · brain (overwrite) · drop (forget the proposal)
 */

const TYPES = require('./ai-systems').TYPES;
const RULES = ['ki', 'vorschlag', 'brain', 'aus'];
// when an AI merges on its own: on start, after something in the brain was saved, every n minutes, only by the button
const WANN = ['start', 'speichern', 'minuten', 'knopf'];
const DEFAULT_RULE = 'ki';

const readJson = (f, d) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return d; } };
const writeJson = (f, v) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, JSON.stringify(v, null, 2) + '\n', 'utf8'); };
const readOr = f => { try { return fs.readFileSync(f, 'utf8'); } catch { return null; } };
const hash = s => crypto.createHash('sha1').update(s).digest('hex').slice(0, 16);
const slash = s => s.split(path.sep).join('/');
const label = (root, f, level) => (level === 'global' ? (f.startsWith(os.homedir()) ? '~' + slash(f.slice(os.homedir().length)) : slash(f)) : slash(path.relative(root, f)));

// ── settings ──
const settingsFile = root => path.join(paths(root).brainDir, 'ai', 'abgleich.json');
const baseDir = root => path.join(root, '.cache', 'ai-sync', 'base');
const proposalsFile = root => require('./storage-names').sibling(root, path.join(root, '.cache', 'ai-sync'), 'vorschlaege.json', 'proposals.json');

function settings(root) {
  const s = readJson(settingsFile(root), {});
  const regeln = {};
  for (const t of TYPES) regeln[t] = RULES.includes(s.regeln && s.regeln[t]) ? s.regeln[t] : DEFAULT_RULE;
  const w = s.wann && typeof s.wann === 'object' ? s.wann : {};
  const wann = { grund: WANN.includes(w.grund) ? w.grund : 'knopf', minuten: Number.isInteger(w.minuten) && w.minuten >= 1 && w.minuten <= 1440 ? w.minuten : 5,
    ausnahmen: (Array.isArray(w.ausnahmen) ? w.ausnahmen : []).filter(a => a && WANN.includes(a.wann) && (!a.type || TYPES.includes(a.type)) && (!a.ai || typeof a.ai === 'string')).map(a => ({ ai: a.ai || '', type: a.type || '', wann: a.wann })) };
  return { regeln, ki: typeof s.ki === 'string' ? s.ki : '', wann, repo: s.repo !== false };
}
function saveSettings(root, input, { commit = false } = {}) {
  const cur = readJson(settingsFile(root), {});
  const next = { ...cur, regeln: { ...(cur.regeln || {}) } };
  if (input && input.regeln) for (const [t, r] of Object.entries(input.regeln)) {
    if (!TYPES.includes(t)) return { ok: false, error: 'type', value: t };
    if (!RULES.includes(r)) return { ok: false, error: 'rule', value: String(r) };
    next.regeln[t] = r;
  }
  if (input && 'ki' in input) {
    const id = String(input.ki || '');
    if (id && !require('./ai').find(root, id)) return { ok: false, error: 'connection', value: id };
    if (id) next.ki = id; else delete next.ki;
  }
  if (input && input.wann !== undefined) {
    const w = input.wann || {};
    if (w.grund !== undefined && !WANN.includes(w.grund)) return { ok: false, error: 'wann', value: String(w.grund) };
    if (w.minuten !== undefined && !(Number.isInteger(w.minuten) && w.minuten >= 1 && w.minuten <= 1440)) return { ok: false, error: 'minuten', value: String(w.minuten) };
    for (const a of Array.isArray(w.ausnahmen) ? w.ausnahmen : []) {
      if (!a || !WANN.includes(a.wann)) return { ok: false, error: 'wann', value: String(a && a.wann) };
      if (a.type && !TYPES.includes(a.type)) return { ok: false, error: 'type', value: a.type };
    }
    next.wann = { ...(cur.wann || {}), ...w };
  }
  const touched = [settingsFile(root)];
  if (input && input.repo !== undefined) { next.repo = !!input.repo; if (next.repo) delete next.repo; }
  writeJson(settingsFile(root), next);
  if (input && input.repo !== undefined) touched.push(...repoSwitch(root, !!input.repo));
  const r = commit ? require('./flows').saved(root, true, touched, 'trinity: ' + require('./i18n').commitMsg(root, 'aisync.rules'), false) : {};
  return { ok: true, settings: settings(root), committed: !!r.committed };
}
const ruleOf = (root, type) => settings(root).regeln[type] || DEFAULT_RULE;

/** Keep a text Trinity wrote, so a later merge knows the common base. */
function seen(root, text) {
  const f = path.join(baseDir(root), hash(text));
  if (!fs.existsSync(f)) { try { fs.mkdirSync(baseDir(root), { recursive: true }); fs.writeFileSync(f, text, 'utf8'); } catch { /* only a help */ } }
}
const baseText = (root, h) => (h ? readOr(path.join(baseDir(root), h)) : null);

// ── the base of the types without a manifest of their own (all but skills): what Trinity wrote last, per file ──
// project files in trinity-memory/project/ai-sync-base.json (the team's), files on this machine in .cache/
const baseProject = root => path.join(paths(root).projectDir, 'ai-sync-base.json');
const baseHere = root => path.join(root, '.cache', 'ai-sync', 'base-here.json');
const inProject = (root, f) => isInside(root, path.resolve(f));
function baseMap(root) {
  return { ...readJson(baseProject(root), {}), ...Object.fromEntries(Object.entries(readJson(baseHere(root), {})).map(([f, v]) => [path.resolve(f), v])) };
}
/** A writer wrote (or found unchanged) a copy at an AI: that is the base of the next sync. */
function wrote(root, file, text, { here = false } = {}) {
  const local = !here && inProject(root, file);
  const store = local ? baseProject(root) : baseHere(root);
  const key = local ? slash(path.relative(root, path.resolve(file))) : path.resolve(file);
  const had = readJson(store, {});
  const h = hash(text);
  seen(root, text);
  if (had[key] && had[key].hash === h) return;
  had[key] = { hash: h };
  writeJson(store, had);
}
/** Must a writer leave this copy? Yes when the AI changed it since Trinity wrote it — unless the rule says the brain wins. */
function hold(root, type, file, text) {
  if (ruleOf(root, type) === 'brain') return false;
  const cur = readOr(file);
  if (cur === null || cur === text) return false;
  const k = keptOf(root)[label(root, path.resolve(file), inProject(root, file) ? 'project' : 'global')];
  if (k && k === hash(cur)) return true;
  const m = baseMap(root);
  const prev = m[slash(path.relative(root, path.resolve(file)))] || m[path.resolve(file)];
  return !!prev && hash(cur) !== prev.hash;
}
const baseFiles = root => [baseProject(root), keepFile(root)].filter(f => fs.existsSync(f));
/**
 * A copy Trinity took away (a rule set renamed or deleted): its base goes too. → the base files when one changed, else []
 * Whoever writes or takes away copies commits baseFiles(root) with them: wrote() changes ai-sync-base.json before the
 * commit, and left out it stayed open in the project (2026-11-26, Thomas, after renaming a rule set).
 */
function forgetBase(root, file) {
  const local = inProject(root, file);
  const store = local ? baseProject(root) : baseHere(root);
  const key = local ? slash(path.relative(root, path.resolve(file))) : path.resolve(file);
  const had = readJson(store, {});
  if (!had[key]) return [];
  delete had[key];
  writeJson(store, had);
  return local ? [store] : [];
}
// „nur bei dieser KI so lassen“: a copy that may differ from the brain (the team's: in the project)
const keepFile = root => path.join(paths(root).projectDir, 'ai-sync-keep.json');
const keptOf = root => readJson(keepFile(root), {});

const RULES_FORM = 'RULES.md (frontmatter: name, description, when, applies, tags, send as JSON values; then # name, the description, and the sections in the project language — Muss / Darf nicht / So schreiben / So kommentieren as "- rule" lines with an indented "Warum: …", Beispiel gut and Beispiel schlecht as code blocks). Keep the frontmatter keys of the brain file.';

// ── translators: per type, what Trinity wants at the AIs and how a merged text goes back ──
const TRANSLATORS = {
  skills: {
    /** abs path → { text, level, ai, puzzle, source } */
    want(root) {
      const place = require('./skills-place');
      const { st } = place.effective(root, place.readSettingsDraft(root));
      const out = {};
      const src = Object.fromEntries(require('./skills').list(root).map(s => [s.id, s.file]));
      for (const [f, w] of Object.entries(place.desired(root, st))) out[f] = { text: w.text, level: w.level, ai: w.system, puzzle: w.skill, source: src[w.skill] };
      // Claude Code's copies (.claude/skills, written by sync-skills.js)
      if (st.systems.claude) for (const [id, text] of Object.entries(claudeSkills(root))) {
        out[claudeSkillFile(root, id)] = { text, level: 'project', ai: 'claude', puzzle: id, source: src[id], mirror: true };
      }
      return out;
    },
    base(root) { return { ...baseMap(root), ...require('./skills-place').manifests(root) }; },
    /** after a merge: the new source, then this file in the AI's form, remembered */
    write(root, file, row, merged) {
      const place = require('./skills-place');
      if (!row.source || !isInside(paths(root).skillsDir, row.source)) return { ok: false, error: 'readonly' };
      fs.writeFileSync(row.source, merged.endsWith('\n') ? merged : merged + '\n', 'utf8');
      return { ok: true, touched: [row.source], place: place.apply };
    },
    /** overwrite the AI's file with the brain's version and remember it */
    overwrite(root, file, row) {
      mkdirp(path.dirname(file));
      fs.writeFileSync(file, row.text, 'utf8');
      if (file === claudeSkillFile(root, row.puzzle)) { wrote(root, file, row.text, { here: true }); return { ok: true, touched: [] }; }
      require('./skills-place').remember(root, file, { hash: hash(row.text), system: row.ai, skill: row.puzzle, level: row.level });
      seen(root, row.text);
      return { ok: true, touched: row.level === 'project' ? [file] : [] };
    },
    form: 'SKILL.md (frontmatter with name and description, then the instructions in Markdown)',
  },

  // rule sets (lib/rules.js): <rules>/<id>/RULES.md → .claude/rules, .github/instructions, .cursor/rules, an added AI's place
  regelwerke: {
    generic: true,
    want(root) {
      const R = require('./rules');
      const out = {};
      for (const rs of R.list(root)) for (const sys of R.SYSTEMS) {
        if (!rs.send[sys] || !rs.send[sys].on || !R.live(root, rs)) continue;   // a draft goes to no AI
        // no row where no copy is written: the project's own file in the start folder blocks it (lib/rules.js hostOwn),
        // or a file the rule set adopts is not replaced yet (save and placeAll do that, not a merge)
        const f = path.join(root, R.targetPath(rs, sys));
        if (R.hostOwn(root, rs, sys) || ((rs.adopt || []).includes(sys) && fs.existsSync(f) && !R.ours(f))) continue;
        out[path.join(root, R.targetPath(rs, sys))] = { text: R.targetText(root, sys, rs), level: 'project', ai: sys, puzzle: rs.id, source: R.fileOf(root, rs.id) };
      }
      return out;
    },
    base: baseMap,
    /** the merged RULES.md, read and written again in Trinity's form (normalized) */
    write(root, file, row, merged) {
      const R = require('./rules');
      if (!/^---\r?\n[\s\S]*?\r?\n---/.test(merged)) return { ok: false, error: 'answer' };
      // without the lines a kern rule set's need adds to the copy (lib/rules.js forAi): those stay out of RULES.md;
      // where the merged file leaves out send or draft, the rule set keeps its own (an AI never sends it anywhere new)
      const rs = R.fromAi(root, R.parse(root, row.puzzle, merged, { base: R.list(root).find(x => x.id === row.puzzle) || null }));
      fs.writeFileSync(row.source, R.render(root, rs), 'utf8');
      return { ok: true, touched: [row.source] };
    },
    overwrite(root, file, row) {
      mkdirp(path.dirname(file));
      fs.writeFileSync(file, row.text, 'utf8');
      wrote(root, file, row.text);
      return { ok: true, touched: [file, baseProject(root)] };
    },
    form: RULES_FORM,
  },

  // agents (lib/agents.js): <brain>/agents/<name>.md → .claude/agents (sync-skills.js writes those), .github/agents
  // and an added AI's place (placed here, placeAgents)
  agents: {
    generic: true,
    want(root) {
      const A = require('./agents'), kern = require('./core');
      const types = require('./skill-frontmatter').loadActiveTestTypes(root);
      const all = Object.values(A.loadAllAgents(paths(root).agentsDir, types)).filter(a => kern.agentAllowed(root, a.name) && !require('./skill-frontmatter').isDraftMeta(a.meta));
      const on = require('./skills-place').readSettings(root).systems;
      const out = {};
      const added = require('./ai-systems').list(root).filter(e => !e.builtin && on[e.id]);
      for (const a of all) {
        const add = (ai, file, text) => { if (file) out[file] = { text, level: 'project', ai, puzzle: a.name, source: a.file }; };
        if (on.claude) add('claude', A.agentOutputPath(root, 'claude-code', a.name), require('./hooks').agentText(root, a.name, A.buildAgentFile(a, 'claude-code')));
        if (on.copilot) add('copilot', A.agentOutputPath(root, 'copilot', a.name), A.buildAgentFile(a, 'copilot'));
        for (const e of added) {
          const r = e.rows.find(x => x.type === 'agents' && x.form === 'datei' && x.level === 'projekt' && x.where);
          if (r) add(e.id, path.join(root, r.where.includes('{name}') ? r.where.replace('{name}', a.name) : r.where.replace(/\/?$/, '/' + a.name + '.md')), A.buildAgentFile(a, 'claude-code'));
        }
      }
      return out;
    },
    base: baseMap,
    write(root, file, row, merged) {
      if (!row.source || !isInside(paths(root).agentsDir, row.source)) return { ok: false, error: 'readonly' };
      if (!/^---\r?\n[\s\S]*?\r?\n---/.test(merged)) return { ok: false, error: 'answer' };
      fs.writeFileSync(row.source, merged, 'utf8');
      return { ok: true, touched: [row.source] };
    },
    overwrite(root, file, row) {
      mkdirp(path.dirname(file));
      fs.writeFileSync(file, row.text, 'utf8');
      wrote(root, file, row.text);
      return { ok: true, touched: [file, baseProject(root)] };
    },
    form: 'an agent file: frontmatter (name, description, tools as neutral names, model, uses-skills …) and the prompt in Markdown',
  },

  // own areas (lib/ai-areas.js): files as they are, the originals in trinity-brain/ai/_areas/<name>/
  eigen: {
    generic: true,
    want(root) { return require('./ai-areas').want(root); },
    base: baseMap,
    write(root, file, row, merged) {
      if (!row.source || !isInside(require('./ai-areas').dirOf(root), row.source)) return { ok: false, error: 'readonly' };
      fs.writeFileSync(row.source, merged, 'utf8');
      return { ok: true, touched: [row.source] };
    },
    overwrite(root, file, row) {
      mkdirp(path.dirname(file));
      fs.writeFileSync(file, row.text, 'utf8');
      wrote(root, file, row.text);
      return { ok: true, touched: row.level === 'project' ? [file, baseProject(root)] : [] };
    },
    form: 'the file as it is',
  },
};
const claudeSkillFile = (root, id) => path.join(root, '.claude', 'skills', id, 'SKILL.md');
/** id → the SKILL.md sync-skills.js writes for Claude Code (skills that are on, no drafts). */
function claudeSkills(root) {
  const S = require('./skills'), F = require('./skill-frontmatter'), kern = require('./core'), out = {};
  const types = F.loadActiveTestTypes(root), cfg = S.readConfig(root).skills || {};
  for (const s of S.list(root)) {
    const meta = F.parseSkillFrontmatter(path.dirname(s.file));
    if (!kern.skillAllowed(root, s.id) || F.isDraftMeta(meta) || !F.skillMatchesTestTypes(meta, types)) continue;
    out[s.id] = claudeSkillText(root, s.id, fs.readFileSync(s.file, 'utf8'), cfg[s.id]);
  }
  return out;
}
/** The skill's text with its „Nutzt“ part and hook notes, as Claude Code gets it. */
function claudeSkillText(root, id, text, picks = {}) {
  const uses = Object.fromEntries(['rules', 'modules', 'docs', 'conventions', 'mcp'].map(k => [k, picks[k] || []]));
  if (!(picks.hooks || []).length && !Object.values(uses).some(l => l.length)) return text;
  return require('./hooks').skillText(root, id, require('./skills').copyText2(root, text, uses));
}
const isInside = (dir, f) => { const r = path.relative(dir, f); return !!r && !r.startsWith('..') && !path.isAbsolute(r); };

function stateOf(cur, want, prev) {
  if (cur === null) return 'missing';
  if (cur === want) return 'same';
  if (!prev) return 'foreign';
  const kiChanged = hash(cur) !== prev.hash;
  if (!kiChanged) return 'brain';
  return hash(want) === prev.hash ? 'ki' : 'both';
}

/** Every row: one file at one AI. */
function rows(root, { withText = false } = {}) {
  const rules = settings(root).regeln;
  const props = readJson(proposalsFile(root), {});
  const out = [], taken = new Set();
  for (const [type, tr] of Object.entries(TRANSLATORS)) {
    if (rules[type] === 'aus') continue;
    const want = tr.want(root), had = tr.base(root);
    for (const [f, w] of Object.entries(want)) {
      const id = label(root, f, w.level);
      if (taken.has(f)) continue;   // an own area on top of a folder Trinity already compares
      taken.add(f);
      const prev = had[slash(path.relative(root, f))] || had[f] || null;
      const cur = readOr(f);
      const kept = keptOf(root)[id];
      const state = kept && cur !== null && kept === hash(cur) && cur !== w.text ? 'kept'
        // Claude's skills were always overwritten: without a base the copy is only old
        : w.mirror && !prev && cur !== null && cur !== w.text ? 'brain' : stateOf(cur, w.text, prev);
      if (state === 'same') { if (w.mirror) wrote(root, f, w.text, { here: true }); else if (tr.generic) wrote(root, f, w.text); else seen(root, w.text); }
      const row = { id, file: f, ai: w.ai, type, puzzle: w.puzzle, level: w.level, state, source: w.source, rule: rules[type] || 'vorschlag', ...(w.area ? { area: w.area } : {}) };
      if (props[id] && props[id].ki === (cur === null ? '' : hash(cur)) && (!props[id].src || props[id].src === hash((w.source && readOr(w.source)) || ''))) row.proposal = props[id];
      if (withText) Object.assign(row, { text: w.text, cur, base: prev ? baseText(root, prev.hash) : null });
      out.push(row);
    }
  }
  out.push(...foundRows(root, rules, withText), ...foundFiles(root, rules, taken));
  return out;
}

/**
 * MCP servers in an AI's file that Trinity did not write (lib/mcp.js found): the AI's entries are only pointers to
 * Trinity's runner, so nothing is merged there; a server someone put in by hand can come into the brain (mcp.adopt)
 * and so to every AI. It starts a program on every machine: always a proposal a person decides, whatever the rule.
 */
const dismissedFile = root => path.join(root, '.cache', 'ai-sync', 'dismissed.json');
function foundRows(root, rules, withText) {
  if (rules.mcp === 'aus' || rules.mcp === 'brain') return [];
  let found = [];
  try { found = require('./mcp').found(root); } catch { return []; }
  const gone = readJson(dismissedFile(root), {});
  return found.filter(x => !gone['mcp:' + x.name]).map(x => ({
    id: x.file + '#' + x.name, file: path.join(paths(root).host, x.file), ai: x.target, type: 'mcp', puzzle: x.name, level: 'project', state: 'foreign', rule: rules.mcp,
    found: true, proposal: { why: x.url || x.command, at: '' }, ...(withText ? { text: null, cur: JSON.stringify(x, null, 2), base: null } : {}),
  }));
}
/** Files an AI has and Trinity does not: skills made there, files in an own area. Only a person makes them an original. */
function foundFiles(root, rules, taken) {
  const gone = readJson(dismissedFile(root), {}), out = [];
  const add = r => { if (!taken.has(r.file) && gone[r.id] !== hash(r.cur)) { taken.add(r.file); out.push({ state: 'foreign', rule: 'vorschlag', found: true, text: null, base: null, proposal: { why: '', at: '' }, ...r }); } };
  if (rules.skills !== 'aus' && rules.skills !== 'brain') {
    const place = require('./skills-place');
    for (const x of place.found(root)) {
      // a person's own skills on this machine stay theirs
      const file = path.resolve(root, x.path), cur = x.level === 'project' ? readOr(file) : null;
      if (cur !== null) add({ id: x.path, file, ai: x.system, type: 'skills', puzzle: x.id, level: 'project', cur });
    }
  }
  const A = require('./ai-areas');
  for (const x of A.found(root)) add({ id: label(root, x.file, x.level), file: x.file, ai: x.ai, type: 'eigen', area: x.area, puzzle: x.puzzle, level: x.level, cur: x.text, slug: x.slug });
  return out;
}
/** A found skill or file becomes an original. → { ok, touched } */
function adoptFile(root, r) {
  if (r.type === 'eigen') return require('./ai-areas').adopt(root, { slug: r.slug, puzzle: r.puzzle, text: r.cur });
  const dest = path.join(paths(root).skillsDir, r.puzzle);
  if (!/^[a-z0-9][a-z0-9-]*$/.test(r.puzzle)) return { ok: false, error: 'name' };
  if (fs.existsSync(dest)) return { ok: false, error: 'exists' };
  const touched = [];
  if (path.basename(r.file) === 'SKILL.md') {
    const walk = (from, to) => { for (const e of fs.readdirSync(from, { withFileTypes: true })) {
      const a = path.join(from, e.name), b = path.join(to, e.name);
      if (e.isDirectory()) walk(a, b); else if (e.isFile()) { mkdirp(to); fs.copyFileSync(a, b); touched.push(b); }
    } };
    walk(path.dirname(r.file), dest);
  } else {
    const first = (r.cur.split('\n').find(l => l.trim() && !/^[#<-]/.test(l.trim())) || r.puzzle).trim().slice(0, 200);
    const text = /^---\r?\n[\s\S]*?\r?\n---/.test(r.cur) ? r.cur : `---\nname: ${r.puzzle}\ndescription: ${JSON.stringify(first)}\n---\n\n${r.cur}`;
    mkdirp(dest);
    fs.writeFileSync(path.join(dest, 'SKILL.md'), text, 'utf8');
    touched.push(path.join(dest, 'SKILL.md'));
  }
  return { ok: true, touched };
}
const pub = r => ({ id: r.id, ai: r.ai, type: r.type, puzzle: r.puzzle, level: r.level, state: r.state, rule: r.rule, ...(r.proposal ? { proposal: { why: r.proposal.why, at: r.proposal.at } } : {}) });

function status(root) {
  const all = rows(root);
  const counts = {};
  for (const r of all) { const c = counts[r.ai] || (counts[r.ai] = {}); c[r.state] = (c[r.state] || 0) + 1; }
  const set = settings(root);
  const last = readJson(lastFile(root), {});
  const waiting = all.filter(r => ['ki', 'both', 'foreign'].includes(r.state)).length;
  let connections = [];
  try { connections = require('./ai').all(root).map(c => ({ id: c.id, name: c.name || c.id })); } catch { /* none */ }
  return { rules: set.regeln, ki: set.ki, wann: set.wann, repo: set.repo, outputs: outputs(root), connections, types: TYPES, ruleValues: RULES, wannValues: WANN,
    last: last.at || '', lastResult: last.result || null, waiting, rows: all.map(pub), counts, matrix: matrix(root, all) };
}

/**
 * For the page: per puzzle type (row) and AI (column) the most pressing state of its files, and whether the AI knows
 * the type at all (its entry has a place for it, not only „in the instructions“).
 */
const ORDER = ['both', 'ki', 'foreign', 'brain', 'missing', 'kept', 'same'];
function matrix(root, all) {
  const on = require('./skills-place').readSettings(root).systems;
  const ais = require('./ai-systems').list(root).filter(e => on[e.id]).map(e => ({ id: e.id, name: e.name, short: e.short, color: e.color, builtin: !!e.builtin,
    knows: Object.fromEntries(TYPES.map(t => [t, e.rows.some(r => r.type === t && r.where && r.form !== 'anleitung')])) }));
  const cells = {};
  for (const t of TYPES) {
    cells[t] = {};
    for (const a of ais) {
      const mine = all.filter(r => r.type === t && r.ai === a.id);
      const worst = mine.reduce((w, r) => (ORDER.indexOf(r.state) < ORDER.indexOf(w) ? r.state : w), 'same');
      cells[t][a.id] = { state: !mine.length ? (a.knows[t] ? 'empty' : 'none') : worst, n: mine.length, open: mine.filter(r => r.state !== 'same').map(r => ({ id: r.id, puzzle: r.puzzle, state: r.state, proposal: !!r.proposal })) };
    }
  }
  return { types: TYPES, ais, cells };
}
function one(root, id) {
  const r = rows(root, { withText: true }).find(x => x.id === id);
  if (!r) return null;
  const sourceText = r.source ? readOr(r.source) : null;
  return { ...pub(r), brain: r.text, ki: r.cur, base: r.base, source: r.source ? slash(path.relative(root, r.source)) : '', sourceText, ...(r.proposal ? { proposal: r.proposal } : {}) };
}

// ── the AI that merges ──
function connectionOf(root, id) {
  const ai = require('./ai');
  const want = id || settings(root).ki;
  const all = ai.all(root);
  return (want && all.find(c => c.id === want)) || all[0] || null;
}
function prompt(root, r, sourceText, note = '', others = []) {
  const tr = TRANSLATORS[r.type];
  const system = [
    'You merge two versions of one puzzle of a project brain. The brain is the one source; every AI system gets a copy in its own form.',
    'Someone changed the copy at one AI (or both sides changed). Decide what to keep: keep every real improvement from either side,',
    'drop what is only form (markers, the AI\'s own frontmatter, headings Trinity adds), never invent content.',
    `Answer with the merged brain file, in the brain's format (${tr.form}), between a line <<<MERGED and a line MERGED>>>,`,
    'then one line starting with WHY: that says in one sentence, in the language of the puzzle, what you kept from where.',
  ].join(' ');
  const user = [
    `Puzzle type: ${r.type} · puzzle: ${r.puzzle} · AI: ${r.ai} · state: ${r.state}`,
    '', `The brain file now (${r.source ? slash(path.relative(root, r.source)) : '?'}):`, '<<<BRAIN', sourceText || '', 'BRAIN>>>',
    '', `The copy at the AI now (${r.id}):`, '<<<AI', r.cur || '', 'AI>>>',
    ...(r.base ? ['', 'What Trinity wrote there last time (the common base):', '<<<BASE', r.base, 'BASE>>>'] : []),
    ...others.flatMap(o => ['', `The copy at another AI, changed as well (${o.ai}, ${o.id}). Bring both together:`, '<<<OTHER', o.cur || '', 'OTHER>>>']),
    ...(note ? ['', 'What the person wants. This decides over everything above:', '<<<PERSON', note, 'PERSON>>>'] : []),
  ].join('\n');
  return { system, user };
}
function parseAnswer(text) {
  const m = /<<<MERGED\r?\n([\s\S]*?)\r?\nMERGED>>>/.exec(text || '');
  if (!m || !m[1].trim()) return null;
  const why = (/^WHY:\s*(.+)$/m.exec(text.slice(m.index + m[0].length)) || [])[1] || '';
  return { text: m[1].replace(/\s+$/, '') + '\n', why: why.trim().slice(0, 300) };
}
async function merge(root, id, opts = {}) {
  const all = rows(root, { withText: true }), r = all.find(x => x.id === id);
  if (!r) return { ok: false, error: 'missing' };
  const others = (Array.isArray(opts.with) ? opts.with : []).map(o => all.find(x => x.id === o)).filter(x => x && x !== r && !x.found && x.source === r.source);
  if (!['ki', 'both', 'foreign'].includes(r.state)) return { ok: false, error: 'nothing' };
  const sourceText = r.source ? readOr(r.source) : null;
  const chat = opts.chat || require('./ai').chat;
  const conn = opts.chat ? { id: opts.connection || 'test' } : connectionOf(root, opts.connection);
  if (!conn) return { ok: false, error: 'connection' };
  const { system, user } = prompt(root, r, sourceText, String(opts.note || '').slice(0, 4000), others);
  let buf = '', failed = null;
  await chat(root, { id: conn.id, model: opts.model, system, noTools: true, messages: [{ role: 'user', content: user }], signal: opts.signal }, ev => {
    if (ev.type === 'text') buf += ev.text; else if (ev.type === 'error') failed = ev;
  });
  if (failed) return { ok: false, error: 'ai', detail: failed.detail || failed.code || '' };
  const a = parseAnswer(buf);
  if (!a) return { ok: false, error: 'answer' };
  return { ok: true, text: a.text, why: a.why, row: r, with: others.map(o => ({ id: o.id, ki: hash(o.cur || '') })) };
}

// ── take, overwrite, propose ──
function propose(root, r, a, note = '') {
  const all = readJson(proposalsFile(root), {});
  all[r.id] = { text: a.text, why: a.why, at: new Date().toISOString(), ki: r.cur === null ? '' : hash(r.cur), puzzle: r.puzzle, type: r.type, ...(note ? { note } : {}), ...(a.with && a.with.length ? { with: a.with } : {}),
    // the original it was made from: once that changed, the proposal is old
    src: hash((r.source && readOr(r.source)) || '') };
  writeJson(proposalsFile(root), all);
}
function forget(root, id) {
  const all = readJson(proposalsFile(root), {});
  if (!(id in all)) return false;
  delete all[id]; writeJson(proposalsFile(root), all);
  return true;
}
/** The merged text into the brain; then this AI's file in its form (so its change counts as taken). */
function take(root, r, text) {
  const tr = TRANSLATORS[r.type];
  const w = tr.write(root, r.file, r, text);
  if (!w.ok) return w;
  const fresh = tr.want(root)[r.file];
  const o = fresh ? tr.overwrite(root, r.file, { ...r, text: fresh.text }) : { touched: [] };
  forget(root, r.id);
  return { ok: true, touched: [...new Set([...w.touched, ...o.touched])] };
}

/**
 * decide(root, id, choice): take — the waiting proposal (or, without one, the AI's copy as it is: only for the type's
 * own form, so only when no AI is needed) · brain — overwrite the AI's copy with the brain · drop — forget the proposal.
 */
function decide(root, id, choice, { commit = false } = {}) {
  const r = rows(root, { withText: true }).find(x => x.id === id);
  if (!r) return { ok: false, error: 'missing' };
  if (r.found && r.type !== 'mcp') {
    let touched = [];
    if (choice === 'take') {
      const a = adoptFile(root, r);
      if (!a.ok) return a;
      // the file the person took is the base from now on: it gets Trinity's form, the other AIs get a copy
      const now = TRANSLATORS[r.type].want(root)[r.file];
      const o = now ? TRANSLATORS[r.type].overwrite(root, r.file, { ...r, text: now.text }) : { touched: [] };
      touched = [...a.touched, ...o.touched, ...place(root, { commit }).touched];
    } else if (choice === 'drop' || choice === 'keep') { const g = readJson(dismissedFile(root), {}); g[r.id] = hash(r.cur); writeJson(dismissedFile(root), g); }
    else return { ok: false, error: 'choice' };
    const c = commit && touched.length ? require('./flows').saved(root, true, [...new Set(touched)], 'trinity: ' + require('./i18n').commitMsg(root, 'aisync.decide', { puzzle: r.puzzle }), false) : {};
    return { ok: true, id, choice, committed: !!c.committed };
  }
  if (r.found) {
    if (choice === 'take') { const a = require('./mcp').adopt(root, r.puzzle, { commit }); return a.ok ? { ok: true, id, choice, committed: !!a.committed } : { ok: false, error: a.error || 'adopt' }; }
    if (choice === 'drop') { const g = readJson(dismissedFile(root), {}); g['mcp:' + r.puzzle] = new Date().toISOString(); writeJson(dismissedFile(root), g); return { ok: true, id, choice, committed: false }; }
    return { ok: false, error: 'choice' };
  }
  let res;
  if (choice === 'take') {
    if (!r.proposal) return { ok: false, error: 'proposal' };
    const p = readJson(proposalsFile(root), {})[id];
    res = take(root, r, p.text);
    // copies of other AIs that went into it and did not change since: they get the merged original
    if (res.ok) for (const o of p.with || []) {
      const x = rows(root, { withText: true }).find(y => y.id === o.id);
      if (x && x.text !== null && hash(x.cur || '') === o.ki) res.touched.push(...TRANSLATORS[x.type].overwrite(root, x.file, x).touched);
    }
  } else if (choice === 'brain') { forget(root, id); res = TRANSLATORS[r.type].overwrite(root, r.file, r); }
  else if (choice === 'drop') { forget(root, id); res = { ok: true, touched: [] }; }
  else if (choice === 'keep') {
    // „nur bei dieser KI so lassen“: this copy may differ; the writers leave it until it changes again
    if (r.cur === null) return { ok: false, error: 'missing' };
    forget(root, id);
    const k = keptOf(root); k[id] = hash(r.cur); writeJson(keepFile(root), k);
    res = { ok: true, touched: [keepFile(root)] };
  } else if (choice === 'unkeep') {
    const k = keptOf(root); delete k[id]; writeJson(keepFile(root), k);
    res = { ok: true, touched: [keepFile(root)] };
  }
  else return { ok: false, error: 'choice' };
  if (!res.ok) return res;
  const placed = choice === 'take' ? place(root, { commit }) : null;
  const all = [...res.touched, ...(placed ? placed.touched : [])];
  const c = commit && all.length ? require('./flows').saved(root, true, [...new Set(all)], 'trinity: ' + require('./i18n').commitMsg(root, 'aisync.decide', { puzzle: r.puzzle }), false) : {};
  return { ok: true, id, choice, committed: !!((placed && placed.committed) || c.committed) };
}
/**
 * Agents for every AI but Claude Code (sync-skills.js writes those) and the files of own areas: new ones, and ours
 * where the AI changed nothing.
 */
function placeAgents(root, type = 'agents') {
  const touched = [], held = [];
  const m = baseMap(root);
  for (const [f, w] of Object.entries(TRANSLATORS[type].want(root))) {
    if (type === 'agents' && w.ai === 'claude') continue;
    const cur = readOr(f);
    if (cur === w.text) { wrote(root, f, w.text); continue; }
    const prev = m[slash(path.relative(root, f))] || m[f];
    if (cur !== null && (!prev || hold(root, type, f, w.text))) { held.push(slash(path.relative(root, f))); continue; }
    mkdirp(path.dirname(f));
    fs.writeFileSync(f, w.text, 'utf8');
    wrote(root, f, w.text);
    if (w.level !== 'global') touched.push(f);
  }
  return { touched, held };
}
/** Every type's own writer, so all AIs get the brain's state (lib/skills-place.js keeps what waits for a decision). */
function place(root, { commit = false } = {}) {
  const r = require('./skills-place').apply(root, require('./skills-place').readSettingsDraft(root), { commit });
  // the other types' writers (lib/rules.js …): what they wrote goes into the sync's own commit
  const rl = require('./rules').placeAll(root);
  const ag = placeAgents(root), ow = placeAgents(root, 'eigen');
  const touched = [...rl.touched, ...ag.touched, ...ow.touched];
  return { committed: !!r.committed, kept: r.kept || [], held: [...(r.held || []), ...rl.held, ...ag.held, ...ow.held], touched: [...touched, ...(touched.length ? baseFiles(root) : [])] };
}

/**
 * sync(root, { chat, connection, commit }) — „Abgleichen“: rows an AI changed are merged by an AI (rule ki: taken;
 * vorschlag: kept as a proposal; brain: overwritten), then every writer places the brain's state.
 */
async function sync(root, opts = {}) {
  const out = { taken: [], proposed: [], overwritten: [], failed: [], waiting: [] };
  const touched = [];
  for (const r of rows(root, { withText: true })) {
    if (!['ki', 'both', 'foreign'].includes(r.state)) continue;
    if (opts.only && !opts.only(r)) continue;
    if (r.found) { out.waiting.push(r.id); continue; }
    if (r.rule === 'brain') { touched.push(...TRANSLATORS[r.type].overwrite(root, r.file, r).touched); out.overwritten.push(r.id); continue; }
    if (r.proposal) { out.waiting.push(r.id); continue; }
    const a = await merge(root, r.id, opts);
    if (!a.ok) { out.failed.push({ id: r.id, error: a.error, detail: a.detail || '' }); continue; }
    if (r.rule === 'ki') { const t = take(root, a.row, a.text); if (t.ok) { out.taken.push({ id: r.id, why: a.why }); touched.push(...t.touched); } else out.failed.push({ id: r.id, error: t.error }); }
    else { propose(root, a.row, a); out.proposed.push({ id: r.id, why: a.why }); }
  }
  const p = place(root, { commit: opts.commit });
  // what the AI merged into the brain (and the copies it came from): one more commit
  touched.push(...p.touched);
  const c = opts.commit && touched.length ? require('./flows').saved(root, true, [...new Set(touched)], 'trinity: ' + require('./i18n').commitMsg(root, 'aisync.take', { n: out.taken.length + out.overwritten.length }), false) : {};
  const result = { ok: true, ...out, held: p.held, committed: !!(p.committed || c.committed) };
  writeJson(lastFile(root), { at: new Date().toISOString(), why: opts.why || 'knopf', sig: brainSig(root),
    result: { taken: out.taken.length, proposed: out.proposed.length, overwritten: out.overwritten.length, failed: out.failed.length, waiting: out.waiting.length,
      // what the AI decided and why — shown on the page, since under rule ki nobody was asked
      items: [...out.taken.map(x => ({ id: x.id, why: x.why, how: 'taken' })), ...out.proposed.map(x => ({ id: x.id, why: x.why, how: 'proposed' })), ...out.failed.map(x => ({ id: x.id, why: x.detail || x.error, how: 'failed' }))].slice(0, 30) } });
  return result;
}

/** „Von einer KI zusammenführen lassen“ on one field: the AI's merge waits as a proposal for the person who asked. */
async function mergeOne(root, id, opts = {}) {
  const a = await merge(root, id, opts);
  if (!a.ok) return a;
  propose(root, a.row, a, String(opts.note || '').slice(0, 4000));
  return { ok: true, id, why: a.why, text: a.text };
}

// ── when (step 5): a base rule and exceptions per AI, per type, or both ──
const lastFile = root => path.join(root, '.cache', 'ai-sync', 'last.json');
/** A fingerprint of the brain's puzzles: it changes when something there is saved. */
function brainSig(root) {
  const p = paths(root), h = crypto.createHash('sha1');
  const walk = d => {
    let es = []; try { es = fs.readdirSync(d, { withFileTypes: true }); } catch { return; }
    for (const e of es) { const f = path.join(d, e.name); if (e.isDirectory()) walk(f); else { try { h.update(f + fs.statSync(f).mtimeMs); } catch { /* gone */ } } }
  };
  let rulesDir = null; try { rulesDir = require('./rules').dir(root); } catch { /* default */ }
  for (const d of [p.skillsDir, p.agentsDir, rulesDir, p.conventionsDir]) if (d) walk(d);
  return h.digest('hex').slice(0, 16);
}
/** When a field merges on its own: the most specific exception (AI and type, then AI, then type), else the base rule. */
function wannOf(set, ai, type) {
  const x = set.ausnahmen;
  const hit = x.find(a => a.ai === ai && a.type === type) || x.find(a => a.ai === ai && !a.type) || x.find(a => !a.ai && a.type === type);
  return hit ? hit.wann : set.grund;
}
/**
 * tick(root, why): the workbench calls it at start (why „start“) and every minute (why „tick“). It syncs the fields
 * whose time it is; when no field differs, nothing runs and no AI is asked.
 */
let running = false;
async function tick(root, why = 'tick', opts = {}) {
  if (running) return { ok: true, ran: false, skipped: 'running' };
  const set = settings(root).wann, last = readJson(lastFile(root), {});
  const now = opts.now || Date.now(), sig = brainSig(root);
  const due = w => (w === 'start' ? why === 'start'
    : w === 'speichern' ? (why === 'start' || sig !== last.sig)
    : w === 'minuten' ? (why === 'start' || !last.at || now - Date.parse(last.at) >= set.minuten * 60000) : false);
  const waiting = rows(root).filter(r => ['ki', 'both', 'foreign'].includes(r.state) && !r.found && !r.proposal && due(wannOf(set, r.ai, r.type)));
  if (!waiting.length) { if (sig !== last.sig) writeJson(lastFile(root), { ...last, sig }); return { ok: true, ran: false }; }
  const ids = new Set(waiting.map(r => r.id));
  running = true;
  try { return { ...(await sync(root, { ...opts, why, commit: opts.commit !== false, only: r => ids.has(r.id) })), ran: true }; } finally { running = false; }
}

// ── KI-Ausgänge ins Repo (question 2: yes, switchable) ──
const GI_BEGIN = '# trinity:ki-ausgaenge — Einstellungen › PFC › Abgleich: nicht ins Repo';
const GI_END = '# /trinity:ki-ausgaenge';
/** The folders Trinity writes for the AIs that are on (skills, agents, rule sets); instruction files stay, they hold own text. */
function outputs(root) {
  const on = require('./skills-place').readSettings(root).systems, out = new Set();
  for (const e of require('./ai-systems').list(root)) {
    if (!on[e.id]) continue;
    for (const r of e.rows) {
      if (!['skills', 'agents', 'regelwerke'].includes(r.type) || r.level !== 'projekt' || !r.where || r.form === 'anleitung') continue;
      const w = r.where.split('\\').join('/');
      const d = (w.includes('{name}') ? w.slice(0, w.indexOf('{name}')) : w).replace(/\/+$/, '');
      if (d && !d.startsWith('~') && !d.split('/').includes('..')) out.add(d + '/');
    }
  }
  return [...out].sort();
}
function repoSwitch(root, inRepo) {
  const host = paths(root).host, gi = path.join(host, '.gitignore');
  let text = readOr(gi) || '';
  const a = text.indexOf(GI_BEGIN), b = text.indexOf(GI_END);
  if (a >= 0 && b > a) text = text.slice(0, a).replace(/\n+$/, '\n') + text.slice(b + GI_END.length).replace(/^\n+/, '');
  const dirs = outputs(root);
  if (!inRepo && dirs.length) {
    text = (text.trim() ? text.replace(/\s*$/, '\n\n') : '') + [GI_BEGIN, ...dirs, GI_END].join('\n') + '\n';
    for (const d of dirs) { try { require('node:child_process').execFileSync('git', ['rm', '-r', '-q', '--cached', '--ignore-unmatch', '--', d], { cwd: host, stdio: 'ignore' }); } catch { /* not tracked */ } }
  }
  fs.writeFileSync(gi, text, 'utf8');
  return [gi];
}

module.exports = { rows, place, hash, keptOf, keepFile, lastFile, dismissedFile, claudeSkillText, claudeSkillFile, WANN, tick, wannOf, mergeOne, outputs, repoSwitch, brainSig, matrix, TYPES, RULES, TRANSLATORS, settings, saveSettings, ruleOf, settingsFile, seen, wrote, forgetBase, baseFiles, hold, baseMap, stateOf, status, one, merge, sync, decide, connectionOf, parseAnswer };
