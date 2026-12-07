'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { paths } = require('./paths.js');

/**
 * ai-systems — the AI systems as entries, not code (T-C3RC step 1; design entwicklung/design/ki-sync.html).
 *
 * Every AI is an entry: a name and, per puzzle type, where it reads it and in which form. The five Trinity always
 * knew are built in (BUILTIN); a file trinity-brain/ai/<id>/KI.md changes one of them or adds a new AI. TEMPLATES
 * are entries ready to add (Codex, Gemini CLI, Aider).
 *
 *   trinity-brain/ai/<id>/KI.md
 *     ---
 *     name: Codex
 *     short: CX
 *     color: "#10a37f"
 *     ---
 *     # Codex
 *
 *     | Art | Ort | Form | Ebene |
 *     |---|---|---|---|
 *     | anleitung | AGENTS.md | teil | projekt |
 *     | skills | .codex/prompts/{name}.md | befehl | projekt |
 *     | skills | ~/.codex/prompts/{name}.md | befehl | rechner |
 *     | agents | – | anleitung | |
 *
 * Arten (TYPES): anleitung, skills, agents, regelwerke, konventionen, hooks, mcp. Formen (FORMS) per Art:
 *   anleitung   teil (Trinity's parts between markers in one file) · regeln-ordner (a folder of rule files, Cursor)
 *   skills      ordner ({name}/SKILL.md) · prompt ({name}.prompt.md, Copilot) · befehl ({name}.md) · ablauf (Windsurf)
 *   others      datei (one file per puzzle) · abschnitt (a part of a JSON/TOML file) · anleitung (the AI does not know
 *               the type: its knowledge goes into the AI's instruction file)
 * Ebene: projekt (in the repo) · rechner (this machine, ~/…).
 * Own areas (T-JW39): a row „eigen: <name>“ is a folder or a file of this AI that is compared as well (lib/ai-areas.js),
 *   | eigen: Befehle | .claude/commands | datei | projekt |
 * AIs with an area of the same name share its files.
 *
 *   list(root)            every entry: built in, changed by a file, added by a file → [{ id, name, short, color, builtin, file, rows }]
 *   one(root, id)         one entry or null
 *   templates()           the entries one can add
 *   parse(text) · render(entry)   the KI.md format (strict: unknown types, forms, levels are errors)
 *   save(root, id, entry) · remove(root, id)   write / delete trinity-brain/ai/<id>/KI.md (a built-in one goes back to Trinity's)
 *   apply(root)           tell the writers about the entries (lib/skills-place.js SYSTEMS, lib/agent-files.js) — until the
 *                         sync core (step 2) reads the entries itself
 */

const TYPES = ['anleitung', 'skills', 'agents', 'regelwerke', 'konventionen', 'hooks', 'mcp'];
const FORMS = {
  anleitung: ['teil', 'regeln-ordner'],
  skills: ['ordner', 'prompt', 'befehl', 'ablauf', 'anleitung'],
  agents: ['datei', 'anleitung'], regelwerke: ['datei', 'anleitung'], konventionen: ['datei', 'anleitung'],
  hooks: ['datei', 'abschnitt', 'anleitung'], mcp: ['datei', 'abschnitt', 'anleitung'],
};
const LEVELS = ['projekt', 'rechner'];
const OWN = 'eigen';
const ID = /^[a-z0-9][a-z0-9-]{0,40}$/;
// the skills form of an entry ↔ the form names lib/skills-place.js renders
const SKILL_FORM = { ordner: 'dir', prompt: 'prompt', befehl: 'cmd', ablauf: 'flow' };

const row = (type, where, form, level = 'projekt') => ({ type, where, form, level: where ? level : '' });
/** An own area's name and place, cleaned; → { row } or { error, value } */
function ownArea(name, where) {
  const n = String(name || '').replace(/[|\r\n]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 60);
  const w = String(where || '').trim().replace(/\\/g, '/').replace(/^(\.\/)+/, '').replace(/\/+$/, '');
  if (!n || !require('./ai-areas').slug(n)) return { error: 'area.name', value: String(name || '') };
  if (!w || w === '.' || w === '~' || /[|\r\n]/.test(w)) return { error: 'area.where', value: n };
  if (w.split('/').some(x => x === '..' || x === '.git') || /^\/|^[a-z]:/i.test(w) || (w.startsWith('~') && !w.startsWith('~/'))) return { error: 'outside', value: w };
  return { row: { type: OWN, name: n, where: w, form: 'datei', level: w.startsWith('~') ? 'rechner' : 'projekt' } };
}
const BUILTIN = [
  { id: 'claude', name: 'Claude Code', short: 'CC', color: '#d97757', rows: [
    row('anleitung', 'CLAUDE.md', 'teil'), row('skills', '.claude/skills', 'ordner'), row('skills', '~/.claude/skills', 'ordner', 'rechner'),
    row('agents', '.claude/agents/{name}.md', 'datei'), row('regelwerke', '.claude/rules/{name}.md', 'datei'), row('konventionen', '', 'anleitung'),
    row('hooks', '.claude/settings.json', 'abschnitt'), row('mcp', '.mcp.json', 'abschnitt')] },
  { id: 'copilot', name: 'GitHub Copilot', short: 'GH', color: '#6e7681', rows: [
    row('anleitung', '.github/copilot-instructions.md', 'teil'), row('skills', '.github/prompts', 'prompt'), row('skills', '~vscode/prompts', 'prompt', 'rechner'),
    row('agents', '.github/agents/{name}.agent.md', 'datei'), row('regelwerke', '.github/instructions/{name}.instructions.md', 'datei'), row('konventionen', '', 'anleitung'),
    row('hooks', '.github/hooks/trinity.json', 'abschnitt'), row('mcp', '.vscode/mcp.json', 'abschnitt')] },
  { id: 'cursor', name: 'Cursor', short: 'CU', color: '#4b5563', rows: [
    row('anleitung', '.cursor/rules', 'regeln-ordner'), row('skills', '.cursor/commands', 'befehl'),
    row('agents', '', 'anleitung'), row('regelwerke', '.cursor/rules/{name}.mdc', 'datei'), row('konventionen', '', 'anleitung'),
    row('hooks', '.cursor/hooks.json', 'abschnitt'), row('mcp', '.cursor/mcp.json', 'abschnitt')] },
  { id: 'windsurf', name: 'Windsurf', short: 'WS', color: '#0ea5a0', rows: [
    row('anleitung', '.windsurfrules', 'teil'), row('skills', '.windsurf/workflows', 'ablauf'),
    row('agents', '', 'anleitung'), row('regelwerke', '', 'anleitung'), row('konventionen', '', 'anleitung'), row('hooks', '', 'anleitung'), row('mcp', '', 'anleitung')] },
  { id: 'openclaw', name: 'OpenClaw', short: 'OC', color: '#b45309', rows: [
    row('anleitung', 'AGENTS.md', 'teil'), row('skills', '.agents/skills', 'ordner'), row('skills', '~/.openclaw/skills', 'ordner', 'rechner'),
    row('agents', '', 'anleitung'), row('regelwerke', '', 'anleitung'), row('konventionen', '', 'anleitung'), row('hooks', '', 'anleitung'), row('mcp', '', 'anleitung')] },
];
const TEMPLATES = [
  { id: 'codex', name: 'Codex', short: 'CX', color: '#10a37f', rows: [
    row('anleitung', 'AGENTS.md', 'teil'), row('skills', '.codex/prompts', 'befehl'), row('skills', '~/.codex/prompts', 'befehl', 'rechner'),
    row('agents', '', 'anleitung'), row('regelwerke', '', 'anleitung'), row('konventionen', '', 'anleitung'), row('hooks', '', 'anleitung'), row('mcp', '~/.codex/config.toml', 'abschnitt', 'rechner')] },
  { id: 'gemini', name: 'Gemini CLI', short: 'GE', color: '#4285f4', rows: [
    row('anleitung', 'GEMINI.md', 'teil'), row('skills', '.gemini/commands', 'befehl'),
    row('agents', '', 'anleitung'), row('regelwerke', '', 'anleitung'), row('konventionen', '', 'anleitung'), row('hooks', '', 'anleitung'), row('mcp', '.gemini/settings.json', 'abschnitt')] },
  { id: 'aider', name: 'Aider', short: 'AI', color: '#7c3aed', rows: [
    row('anleitung', 'CONVENTIONS.md', 'teil'), row('skills', '', 'anleitung'),
    row('agents', '', 'anleitung'), row('regelwerke', '', 'anleitung'), row('konventionen', '', 'anleitung'), row('hooks', '', 'anleitung'), row('mcp', '', 'anleitung')] },
];

const dirOf = root => path.join(paths(root).brainDir, 'ai');
const fileOf = (root, id) => path.join(dirOf(root), id, 'KI.md');
const clone = x => JSON.parse(JSON.stringify(x));

// ── the KI.md format ──
function parse(text) {
  const t = String(text || '').replace(/\r\n/g, '\n');
  const m = t.match(/^---\n([\s\S]*?)\n---\n/);
  if (!m) return { error: 'frontmatter' };
  const head = {};
  for (const l of m[1].split('\n')) { const k = l.match(/^([a-z]+):\s*(.*)$/); if (k) head[k[1]] = k[2].replace(/^"(.*)"$/, '$1').trim(); }
  if (!String(head.name || '').trim()) return { error: 'name' };
  const rows = [];
  for (const l of t.slice(m[0].length).split('\n')) {
    const c = l.trim();
    if (!c.startsWith('|') || /^\|\s*-/.test(c) || /^\|\s*Art\s*\|/i.test(c)) continue;
    const [type, where, form, level] = c.replace(/^\||\|$/g, '').split('|').map(x => x.trim());
    const own = type.match(/^eigen:\s*(.+)$/);
    if (own) { const a = ownArea(own[1], where); if (a.error) return a; rows.push(a.row); continue; }
    if (!TYPES.includes(type)) return { error: 'type', value: type };
    if (!FORMS[type].includes(form)) return { error: 'form', value: type + ': ' + form };
    const w = where === '–' || where === '-' ? '' : where;
    if (w && !LEVELS.includes(level)) return { error: 'level', value: type + ': ' + level };
    if (form !== 'anleitung' && !w) return { error: 'where', value: type };
    if (w && (/\.\.(\/|\\|$)/.test(w) || (/^[\\/]|^[a-z]:/i.test(w)))) return { error: 'outside', value: w };
    rows.push(row(type, w, form, w ? level : ''));
  }
  return { entry: { name: head.name.trim(), short: String(head.short || head.name).trim().slice(0, 3).toUpperCase(), color: /^#[0-9a-f]{6}$/i.test(head.color || '') ? head.color : '#6e7681', rows } };
}
function render(e) {
  const lines = ['---', `name: ${e.name}`, `short: ${e.short || ''}`, `color: "${e.color || '#6e7681'}"`, '---', `# ${e.name}`, '',
    'Eine KI, die Trinity mit dem Brain abgleicht (Abgleich, oben in der Kopfzeile). Je Puzzle-Art: wo sie liest und in welcher Form.', '',
    '| Art | Ort | Form | Ebene |', '|---|---|---|---|'];
  for (const r of e.rows) lines.push(`| ${r.type === OWN ? OWN + ': ' + r.name : r.type} | ${r.where || '–'} | ${r.form} | ${r.where ? r.level : ''} |`);
  return `${lines.join('\n')}\n`;
}

// ── the entries ──
function list(root) {
  const out = BUILTIN.map(b => ({ ...clone(b), builtin: true, file: '' }));
  let ids = [];
  try { ids = fs.readdirSync(dirOf(root), { withFileTypes: true }).filter(d => d.isDirectory() && ID.test(d.name)).map(d => d.name); } catch { /* no folder yet */ }
  for (const id of ids.sort()) {
    let text; try { text = fs.readFileSync(fileOf(root, id), 'utf8'); } catch { continue; }
    const p = parse(text);
    const file = path.relative(root, fileOf(root, id)).split(path.sep).join('/');
    const at = out.findIndex(x => x.id === id);
    const e = p.entry ? { id, ...p.entry, builtin: at >= 0, file } : { id, name: id, short: id.slice(0, 2).toUpperCase(), color: '#6e7681', rows: [], builtin: at >= 0, file, error: p.error, errorValue: p.value || '' };
    // a built-in AI that only got own areas keeps Trinity's places (also newer ones)
    if (at >= 0) out[at] = { ...out[at], ...e, rows: e.rows.some(r => r.type !== OWN) ? e.rows : [...out[at].rows, ...e.rows] };
    else out.push(e);
  }
  return out;
}
const one = (root, id) => list(root).find(e => e.id === id) || null;
const templates = () => clone(TEMPLATES);

/** The own areas of one AI; every other row of its entry stays. A built-in AI's file then only holds these. */
function saveAreas(root, id, areas, { commit = false } = {}) {
  const e = one(root, id);
  if (!e) return { ok: false, error: 'missing' };
  const standard = BUILTIN.find(b => b.id === id), rows = e.rows.filter(r => r.type !== OWN);
  const same = standard && JSON.stringify(rows) === JSON.stringify(standard.rows);
  const r = save(root, id, { ...e, rows: [...(same ? [] : rows), ...(Array.isArray(areas) ? areas : []).map(a => ({ type: OWN, name: a && a.name, where: a && a.where }))] });
  if (r.ok) require('./flows').saved(root, commit, [path.resolve(root, r.file)], 'trinity: ' + require('./i18n').commitMsg(root, 'ai.add', { name: e.name }), false);
  return r;
}

function save(root, id, input) {
  const aid = String(id || '').trim();
  if (!ID.test(aid)) return { ok: false, error: 'id' };
  const e = { name: String(input && input.name || '').trim(), short: String(input && input.short || '').trim(), color: input && input.color, rows: Array.isArray(input && input.rows) ? input.rows : [] };
  const own = [];
  for (const r of e.rows.filter(x => x && x.type === OWN)) {
    const a = ownArea(r.name, r.where);
    if (a.error) return { ok: false, error: a.error, value: a.value };
    if (own.some(x => x.name.toLowerCase() === a.row.name.toLowerCase())) return { ok: false, error: 'area.twice', value: a.row.name };
    own.push(a.row);
  }
  const p = parse(render({ ...e, rows: e.rows.filter(x => x && x.type !== OWN).map(r => row(String(r.type), String(r.where || ''), String(r.form), String(r.level || 'projekt'))).concat(own) }));
  if (p.error) return { ok: false, error: p.error, value: p.value || '' };
  const f = fileOf(root, aid);
  fs.mkdirSync(path.dirname(f), { recursive: true });
  fs.writeFileSync(f, render({ ...p.entry, short: e.short || p.entry.short }));
  apply(root);
  return { ok: true, id: aid, file: path.relative(root, f).split(path.sep).join('/') };
}
function remove(root, id) {
  const f = fileOf(root, String(id || ''));
  if (!ID.test(String(id || '')) || !fs.existsSync(f)) return { ok: false, error: 'missing' };
  fs.rmSync(path.dirname(f), { recursive: true, force: true });
  apply(root);
  return { ok: true };
}

// ── until step 2: the writers learn the entries ──
const home = () => os.homedir();
const expand = w => (w.startsWith('~/') ? path.join(home(), w.slice(2)) : w);
function apply(root) {
  const entries = list(root);
  const sp = require('./skills-place'), af = require('./agent-files');
  for (const ent of entries) {
    const skillRows = ent.rows.filter(r => r.type === 'skills' && SKILL_FORM[r.form]);
    const proj = skillRows.find(r => r.level === 'projekt'), glob = skillRows.find(r => r.level === 'rechner');
    // the five built in keep their own (they know VS Code's folder and more); added ones are described by their entry
    if (!ent.builtin && proj) sp.SYSTEMS[ent.id] = { form: SKILL_FORM[proj.form], project: proj.where.replace(/\/\{name\}.*$/, ''), global: glob ? () => expand(glob.where.replace(/\/\{name\}.*$/, '')) : null, entry: true };
    const guide = ent.rows.find(r => r.type === 'anleitung' && r.form === 'teil');
    if (!ent.builtin && guide && !af.SYSTEMS.includes(ent.id)) { af.SYSTEMS.push(ent.id); af.DEFAULTS[ent.id] = guide.where; af.NAMES[ent.id] = ent.name; }
    if (af.NAMES[ent.id] !== undefined) af.NAMES[ent.id] = ent.name;
  }
  // T-C3RC step 3: rule sets (lib/rules.js) go to an added AI that reads them as files
  const R = require('./rules');
  for (const ent of entries) {
    if (ent.builtin) continue;
    const r = ent.rows.find(x => x.type === 'regelwerke' && x.form === 'datei' && x.level === 'projekt' && x.where);
    if (r) { const w = r.where.includes('{name}') ? r.where : r.where.replace(/\/?$/, '/{name}.md'); R.TARGETS[ent.id] = id => w.replace('{name}', id); if (!R.SYSTEMS.includes(ent.id)) R.SYSTEMS.push(ent.id); }
  }
  for (let i = R.SYSTEMS.length - 1; i >= 0; i--) {
    const k = R.SYSTEMS[i];
    if (BUILTIN.some(b => b.id === k)) continue;
    const e = entries.find(x => x.id === k);
    if (!e || !e.rows.some(x => x.type === 'regelwerke' && x.form === 'datei' && x.level === 'projekt' && x.where)) { R.SYSTEMS.splice(i, 1); delete R.TARGETS[k]; }
  }
  // an added AI that was removed: out of the writers again
  for (const k of Object.keys(sp.SYSTEMS)) if (sp.SYSTEMS[k].entry && !entries.some(e => e.id === k)) delete sp.SYSTEMS[k];
  for (let i = af.SYSTEMS.length - 1; i >= 0; i--) { const k = af.SYSTEMS[i]; if (!BUILTIN.some(b => b.id === k) && !entries.some(e => e.id === k)) { af.SYSTEMS.splice(i, 1); delete af.DEFAULTS[k]; delete af.NAMES[k]; } }
  return entries;
}

// ── for the page (Brain › Agents › PFC › + KI hinzufügen) ──
const relOf = (root, abs) => path.relative(root, abs).split(path.sep).join('/');
/** Where each puzzle type lies in the brain (the source, the same for every AI), as a pattern with {name}. */
function brainPaths(root) {
  const p = paths(root);
  return {
    anleitung: '', skills: relOf(root, p.skillsDir) + '/{name}/SKILL.md', agents: relOf(root, p.agentsDir) + '/{name}.md',
    regelwerke: relOf(root, p.rulesDir) + '/{name}/RULES.md', konventionen: relOf(root, p.conventionsDir) + '/{name}/CONVENTION.md',
    hooks: relOf(root, p.hooksDir) + '/{name}/HOOK.md', mcp: relOf(root, path.join(p.brainDir, 'mcp')) + '/{name}/MCP.md',
  };
}
/** Some names per type, for „So würde es aussehen“. */
function samples(root) {
  const ids = (dir, file) => { try { return fs.readdirSync(dir, { withFileTypes: true }).filter(d => d.isDirectory() && fs.existsSync(path.join(dir, d.name, file))).map(d => d.name); } catch { return []; } };
  const p = paths(root);
  let skills = [];
  try { skills = require('./skills').list(root).map(s => s.id); } catch { skills = ids(p.skillsDir, 'SKILL.md'); }
  let agents = [];
  try { agents = fs.readdirSync(p.agentsDir).filter(f => f.endsWith('.md') && f !== 'REGISTRY.md').map(f => f.replace(/\.md$/, '')); } catch { /* none */ }
  return { skills, agents, regelwerke: ids(p.rulesDir, 'RULES.md'), konventionen: ids(p.conventionsDir, 'CONVENTION.md'), hooks: ids(p.hooksDir, 'HOOK.md'), mcp: ids(path.join(p.brainDir, 'mcp'), 'MCP.md') };
}
function page(root) {
  const on = require('./skills-place').readSettings(root).systems;
  const primary = require('./skills-place').primary(root);
  return { entries: list(root).map(e => ({ ...e, on: !!on[e.id], primary: e.id === primary })), templates: templates(), brain: brainPaths(root), samples: samples(root), types: TYPES, forms: FORMS, levels: LEVELS };
}
/**
 * „Speichern und abgleichen“: the entry, the AI switched on, its skills placed (lib/skills-place.js) and its instruction
 * file written (lib/agent-files.js) — with one commit each, as those pages do.
 */
function addAndSync(root, id, entry, { commit = true } = {}) {
  const r = save(root, id, entry);
  if (!r.ok) return r;
  const flows = require('./flows'), cm = require('./i18n').commitMsg;
  flows.saved(root, commit, [path.resolve(root, r.file)], 'trinity: ' + cm(root, 'ai.add', { name: String(entry.name || id) }), false);
  return { ok: true, id: r.id, file: r.file, files: turn(root, id, true, { commit }) };
}
/** An AI in or out of the comparison: in = it gets skills and its instruction file; out = copies nobody changed go. */
function turn(root, id, on, { commit = true } = {}) {
  const place = require('./skills-place');
  const d = JSON.parse(JSON.stringify(place.readSettingsDraft(root)));
  if (d.systems && id in d.systems) { d.systems[id] = !!on; place.apply(root, d, { commit }); }
  try { return on ? require('./agent-files').sync(root, { commit }).changed : []; } catch { return []; /* no instruction file for it */ }
}
/** Settings of a known AI: its own areas, and in or out. */
function setUp(root, id, { areas, on } = {}, { commit = true } = {}) {
  if (!one(root, id)) return { ok: false, error: 'missing' };
  if (on === false && require('./skills-place').primary(root) === id) return { ok: false, error: 'primary' };
  if (areas !== undefined) { const r = saveAreas(root, id, areas, { commit }); if (!r.ok) return r; }
  if (on !== undefined) turn(root, id, on, { commit });
  return { ok: true, id };
}

module.exports = { OWN, saveAreas, setUp, TYPES, FORMS, LEVELS, BUILTIN, TEMPLATES, list, one, templates, parse, render, save, remove, apply, fileOf, brainPaths, samples, page, addAndSync };
