'use strict';

const fs   = require('node:fs');
const path = require('node:path');

const paths = require('./paths').paths;
const { loadAllAgents } = require('./agents');
const { forProject: textsFor } = require('./i18n');
const flows = require('./flows.js');
const uses = require('./uses');

/**
 * Agent workflows: which agents work in which order, and who leads whom.
 *
 * One file per workflow in <brain>/agents/workflows/<id>.md:
 *
 *   ---
 *   name: Tests für eine Spec
 *   description: Aus einer Spec werden geprüfte Tests.
 *   when: Wenn eine Spec neu ist.
 *   agents: [test-analyst, test-writer]
 *   ---
 *   <!-- trinity:flow {"nodes":[…],"edges":[…]} -->
 *
 *   # Tests für eine Spec
 *   … the text the AI follows, written from the drawing …
 *
 * The drawing has two kinds of connection: 'next' (order; one pointing back is a loop)
 * and 'lead' (an agent watches and directs others). More relations can be added per
 * workflow ({ id: 'r-…', name: 'prüft', dashed }); they are written as "A prüft B".
 * The text below is written here from the drawing, so file and workbench cannot drift
 * apart; only the own text between the trinity:notes markers is written by hand.
 */

const ID = /^[a-z0-9][a-z0-9-]{0,63}$/;
const TYPES = ['next', 'lead'];
const FLOW = /<!-- trinity:flow (\{[\s\S]*?\}) -->/;

const dir = root => path.join(paths(root).agentsDir, 'workflows');
const fileOf = (root, id) => path.join(dir(root), id + '.md');
const line = s => String(s ?? '').replace(/\s+/g, ' ').trim();

// an agent's Delegierte (lib/delegates.js): to whom it may hand work, and the session of each (missing = new)
const dlgOf = a => { const d = require('./delegates').fromMeta(a.meta, a.name); return { delegates: d.delegates, delegateSessions: d.sessions }; };

/** The agents a workflow can use: own ones in the brain, and the ones the areas bring. */
function agents(root) {
  const p = paths(root);
  const out = [];
  // the agents folder, then the folders under „Gelesen aus“ (Einstellungen › Agents › Ordner); the first of a name wins
  for (const a of [p.agentsDir, ...require('./puzzle-map').readDirs(root, 'agents')].flatMap(d => Object.values(loadAllAgents(d)))) {
    if (out.some(x => x.name === a.name)) continue;
    out.push({ name: a.name, description: line(a.meta.description), when: line(a.meta.when), model: line(a.meta.model) || 'inherit', origin: 'own', area: '', file: path.relative(root, a.file).split(path.sep).join('/'), ...dlgOf(a) });
  }
  const shipped = path.join(p.setupDir, 'agents');
  let areas = [];
  try { areas = fs.readdirSync(shipped, { withFileTypes: true }).filter(e => e.isDirectory()).map(e => e.name); } catch { /* none */ }
  for (const area of areas) {
    for (const a of Object.values(loadAllAgents(path.join(shipped, area)))) {
      // an own agent of the same name wins; it is then the project's copy of Trinity's (overrides: the shipped group)
      const own = out.find(x => x.name === a.name);
      if (own) { if (own.origin === 'own') own.overrides = area; continue; }
      out.push({ name: a.name, description: line(a.meta.description), when: line(a.meta.when), model: line(a.meta.model) || 'inherit', origin: 'area', area, file: path.relative(root, a.file).split(path.sep).join('/'), off: require('./agent-roles').isOff(root, a.name), ...dlgOf(a) });
    }
  }
  return out.sort((a, b) => a.name.localeCompare(b.name));
}

const REL = /^r-[a-z0-9-]{1,40}$/;
const SIDES = ['t', 'r', 'b', 'l'];
const ROUTES = ['curve', 'straight', 'step', 'custom'];
const NOTES = /<!-- trinity:notes -->\r?\n?([\s\S]*?)\r?\n?<!-- \/trinity:notes -->/;

/**
 * Only well-formed nodes and edges survive; edges must join two existing nodes.
 * An edge may also carry how it is drawn: the sides it leaves and enters (t r b l), its
 * route (curve is the default; straight, step, or custom through bend points) and a color
 * (one of the theme's wire-1 … wire-6).
 */
function clean(wf) {
  const nodes = (Array.isArray(wf?.nodes) ? wf.nodes : []).filter(n => n && typeof n.id === 'string' && typeof n.agent === 'string')
    .map(n => {
      const out = { id: n.id.slice(0, 40), agent: line(n.agent).slice(0, 64), x: Math.round(+n.x || 0), y: Math.round(+n.y || 0) };
      // exceptions to the Gewichtung for this agent in this workflow only (engine/lib/weights.js)
      const w = n.weights && typeof n.weights === 'object' ? require('./weights').cleanMap(n.weights) : {};
      if (Object.keys(w).length) out.weights = w;
      return out;
    });
  const ids = new Set(nodes.map(n => n.id));
  const relations = [];
  for (const r of Array.isArray(wf?.relations) ? wf.relations : []) {
    const name = line(r?.name).slice(0, 40);
    if (!REL.test(String(r?.id || '')) || !name || relations.some(x => x.id === r.id) || relations.length >= 20) continue;
    relations.push(r.dashed ? { id: r.id, name, dashed: true } : { id: r.id, name });
  }
  const types = [...TYPES, ...relations.map(r => r.id)];
  const seen = new Set();
  const edges = (Array.isArray(wf?.edges) ? wf.edges : []).filter(e => e && ids.has(e.from) && ids.has(e.to) && e.from !== e.to && types.includes(e.type))
    .map(e => {
      const out = { from: e.from, to: e.to, type: e.type };
      if (SIDES.includes(e.fromSide)) out.fromSide = e.fromSide;
      if (SIDES.includes(e.toSide)) out.toSide = e.toSide;
      if (ROUTES.includes(e.route) && e.route !== 'curve') out.route = e.route;
      if (/^wire-[1-6]$/.test(e.color || '')) out.color = e.color;   // a theme token, so it fits light and dark
      const pts = (Array.isArray(e.pts) ? e.pts : []).filter(p => Array.isArray(p) && p.length === 2 && p.every(v => Number.isFinite(+v)))
        .slice(0, 24).map(p => [Math.round(+p[0]), Math.round(+p[1])]);
      if (out.route === 'custom' && pts.length) out.pts = pts;
      return out;
    })
    .filter(e => { const k = `${e.from}>${e.to}>${e.type}`; if (seen.has(k)) return false; seen.add(k); return true; });
  return {
    id: String(wf?.id || ''),
    name: line(wf?.name).slice(0, 80) || 'Workflow',
    description: line(wf?.description).slice(0, 300),
    when: line(wf?.when).slice(0, 300),
    // the own text, written by hand under the head; Trinity's markers never get in
    notes: String(wf?.notes ?? '').replace(/\r\n/g, '\n').replace(/<!-- \/?trinity:[^>]*-->/g, '').trim().slice(0, 20000),
    relations, nodes, edges,
    // how its roles start as a group on the Konsolen-Board (lib/workflow-start.js); null: not set
    start: require('./workflow-start').cleanStart(wf?.start, nodes),
  };
}

/** Steps along 'next' (several agents in one step work at the same time) and the loops. */
function plan(wf) {
  const nexts = wf.edges.filter(e => e.type === 'next');
  const leaders = new Set(wf.edges.filter(e => e.type === 'lead').map(e => e.from));
  // everyone works in the flow, except a leader that only leads
  const inFlow = wf.nodes.filter(n => !leaders.has(n.id) || nexts.some(e => e.from === n.id || e.to === n.id))
    .sort((a, b) => a.x - b.x || a.y - b.y).map(n => n.id);
  const level = {}, loops = [];
  const queue = inFlow.filter(id => !nexts.some(e => e.to === id));
  if (!queue.length && inFlow.length) queue.push(inFlow[0]);
  queue.forEach(id => { level[id] = 0; });
  for (let i = 0; i < queue.length; i++) {
    const id = queue[i];
    for (const e of nexts.filter(x => x.from === id)) {
      if (level[e.to] !== undefined) { if (level[e.to] <= level[id]) loops.push(e); continue; }
      level[e.to] = level[id] + 1;
      queue.push(e.to);
    }
  }
  inFlow.forEach(id => { if (level[id] === undefined) level[id] = 0; });
  const steps = [];
  for (const id of inFlow) (steps[level[id]] ||= []).push(id);
  return { steps: steps.filter(Boolean), loops, level };
}

/**
 * The text the AI follows, in the project's language, in three parts: the head (name,
 * description, when), the own text written by hand, and the flow written from the drawing.
 */
function parts(root, wf, known = agents(root)) {
  const t = textsFor(root);
  const role = name => known.find(a => a.name === name)?.description || '';
  const nm = id => wf.nodes.find(n => n.id === id)?.agent || '?';
  const and = list => (list.length < 2 ? list.join('') : `${list.slice(0, -1).join(', ')} ${t('wf.text.and')} ${list[list.length - 1]}`);
  const used = [...new Set(wf.nodes.map(n => n.agent))];
  const { steps, loops } = plan(wf);

  let head = `# ${wf.name}\n\n`;
  if (wf.description) head += `${wf.description}\n\n`;
  if (wf.when) head += `**${t('wf.text.when')}:** ${wf.when}\n\n`;
  let out = '';
  if (steps.length) {
    out += `## ${t('wf.text.flow')}\n\n`;
    steps.forEach((ids, i) => {
      const names = ids.map(nm);
      out += names.length > 1
        ? `${i + 1}. ${t('wf.text.together')}: ${names.map(n => `**${n}**${role(n) ? ` (${role(n)})` : ''}`).join(', ')}\n`
        : `${i + 1}. **${names[0]}**${role(names[0]) ? `: ${role(names[0])}` : ''}\n`;
    });
    for (const e of loops) out += `\n${t('wf.text.loop', { from: `**${nm(e.from)}**`, to: `**${nm(e.to)}**` })}\n`;
    out += '\n';
  }
  const leads = {};
  for (const e of wf.edges.filter(x => x.type === 'lead')) (leads[nm(e.from)] ||= new Set()).add(nm(e.to));
  if (Object.keys(leads).length) {
    out += `## ${t('wf.text.leads')}\n\n`;
    for (const [lead, set] of Object.entries(leads)) out += `- ${t('wf.text.lead', { lead: `**${lead}**`, them: and([...set]) })}\n`;
    out += '\n';
  }
  const rels = wf.edges.filter(e => !TYPES.includes(e.type));
  if (rels.length) {
    out += `## ${t('wf.text.rels')}\n\n`;
    for (const e of rels) out += `- **${nm(e.from)}** ${wf.relations.find(r => r.id === e.type)?.name || e.type} **${nm(e.to)}**\n`;
    out += '\n';
  }
  if (used.length) {
    out += `## ${t('wf.text.agents')}\n\n`;
    for (const a of used) out += `- ${a}${known.find(k => k.name === a) ? `: ${known.find(k => k.name === a).file}` : ''}\n`;
  }
  return { head, notes: wf.notes || '', flow: out };
}

function text(root, wf, known = agents(root)) {
  const p = parts(root, wf, known);
  return p.head + (p.notes ? p.notes + '\n\n' : '') + p.flow;
}

function render(root, wf, known) {
  const fm = ['---', `name: ${JSON.stringify(wf.name)}`, `description: ${JSON.stringify(wf.description)}`, `when: ${JSON.stringify(wf.when)}`,
    `agents: [${[...new Set(wf.nodes.map(n => n.agent))].map(a => JSON.stringify(a)).join(', ')}]`,
    ...(wf.start ? [`start: ${JSON.stringify(wf.start)}`] : []), '---'].join('\n');
  const p = parts(root, wf, known);
  // the own text sits between markers, so it is read back exactly as written
  const notes = p.notes ? `<!-- trinity:notes -->\n${p.notes}\n<!-- /trinity:notes -->\n\n` : '';
  return `${fm}\n<!-- trinity:flow ${JSON.stringify({ relations: wf.relations, nodes: wf.nodes, edges: wf.edges })} -->\n\n${p.head}${notes}${p.flow}`;
}

function parse(id, src) {
  const fm = {};
  const m = src.match(/^---\r?\n([\s\S]*?)\r?\n---/);
  if (m) for (const l of m[1].split(/\r?\n/)) {
    const kv = l.match(/^(\w+):\s*(.*)$/);
    if (!kv) continue;
    try { fm[kv[1]] = JSON.parse(kv[2]); } catch { fm[kv[1]] = kv[2]; }
  }
  let drawing = { nodes: [], edges: [] };
  const f = src.match(FLOW);
  if (f) { try { drawing = JSON.parse(f[1]); } catch { /* an empty drawing then */ } }
  const notes = src.match(NOTES);
  return clean({ id, name: fm.name, description: fm.description, when: fm.when, start: fm.start, notes: notes ? notes[1] : '', ...drawing });
}

function list(root) {
  let names = [];
  try { names = fs.readdirSync(dir(root)).filter(n => n.endsWith('.md')); } catch { return []; }
  return names.map(n => {
    const id = n.slice(0, -3);
    if (!ID.test(id)) return null;
    try { return parse(id, fs.readFileSync(fileOf(root, id), 'utf8')); } catch { return null; }
  }).filter(Boolean).sort((a, b) => a.name.localeCompare(b.name));
}

/** Write every workflow file again from its drawing, e.g. in a new project language. Returns the files that changed. */
function rewriteAll(root) {
  const known = agents(root);
  const changed = [];
  for (const wf of list(root)) {
    const file = fileOf(root, wf.id), next = render(root, wf, known);
    if (fs.readFileSync(file, 'utf8') !== next) { fs.writeFileSync(file, next, 'utf8'); changed.push(file); }
  }
  return changed;
}

/** Save one workflow (a new id renames: the old file goes). One commit, no push. */
function save(root, input, { commit = false, was = null } = {}) {
  const wf = clean(input);
  if (!ID.test(wf.id)) return { ok: false, error: 'id' };
  const file = fileOf(root, wf.id);
  const touched = [file];
  fs.mkdirSync(dir(root), { recursive: true });
  fs.writeFileSync(file, render(root, wf), 'utf8');
  if (was && was !== wf.id && ID.test(was) && fs.existsSync(fileOf(root, was))) { fs.unlinkSync(fileOf(root, was)); touched.push(fileOf(root, was)); }
  const r = flows.saved(root, commit, touched, 'trinity: ' + require('./i18n').commitMsg(root, 'wf', { name: wf.name }), false);
  return { ok: true, workflow: wf, committed: !!r.committed, error: r.error || null };
}

function remove(root, id, { commit = false } = {}) {
  if (!ID.test(String(id || ''))) return { ok: false, error: 'id' };
  const file = fileOf(root, id);
  if (!fs.existsSync(file)) return { ok: true, removed: false };
  fs.unlinkSync(file);
  const r = flows.saved(root, commit, [file], 'trinity: ' + require('./i18n').commitMsg(root, 'wf.removed', { id }), false);
  return { ok: true, removed: true, committed: !!r.committed, error: r.error || null };
}

/**
 * A new own agent, right from the workflow editor: <brain>/agents/<name>.md with name,
 * description and a first prompt line; the rest (tools, skills) is filled in later.
 */
function createAgent(root, { name, description, role }, { commit = false } = {}) {
  const id = line(name).toLowerCase();
  if (!ID.test(id)) return { ok: false, error: 'name' };
  if (agents(root).some(a => a.name === id)) return { ok: false, error: 'exists' };
  const desc = line(description).slice(0, 300);
  const file = path.join(paths(root).agentsDir, id + '.md');
  fs.mkdirSync(path.join(file, '..'), { recursive: true });
  const roles = require('./agent-roles');
  const ro = role ? roles.role(root, role) : null;
  if (ro) {
    // everything the role has, then its own name; the role is remembered, later changes to it do not reach here
    const text = roles.render({ ...ro, description: desc || ro.description }).replace(/^---\nname: [^\n]*\n/, `---\nname: ${id}\nrole: ${ro.id}\n`);
    fs.writeFileSync(file, text, 'utf-8');
  } else {
    const d = roles.settings(root).defaults;
    fs.writeFileSync(file, `---\nname: ${id}\ndescription: ${desc}\n${d.tools.length ? `tools: [${d.tools.join(', ')}]\n` : ''}model: ${d.model}\n---\nYou are **${id}**. ${desc}\n`, 'utf8');
  }
  const r = flows.saved(root, commit, [file], 'trinity: ' + require('./i18n').commitMsg(root, 'agent', { id }), false);
  return { ok: true, agent: agents(root).find(a => a.name === id), committed: !!r.committed, error: r.error || null };
}

/** One agent in full: its fields, the prompt and where it comes from. */
function agentOne(root, name) {
  const a = agents(root).find(x => x.name === name);
  if (!a) return { ok: false, error: 'missing' };
  const { loadAgentFile } = require('./agents');
  const full = loadAgentFile(path.join(root, a.file));
  const list = v => (Array.isArray(v) ? v : v ? [v] : []);
  const skills = list(full.meta['uses-skills']), rules = list(full.meta['uses-rules']), modules = list(full.meta['uses-modules']), docs = list(full.meta['uses-docs']), conventions = list(full.meta['uses-conventions']), hooks = list(full.meta['uses-hooks']);
  return { ok: true, ...a, deletable: require('./puzzle-delete').agentOrigin(root, a) === 'own', abs: path.resolve(root, a.file).split(path.sep).join('/'), when: line(full.meta.when), skills, rules, modules, docs, conventions, hooks, tools: list(full.meta.tools),
    model: line(full.meta.model), role: line(full.meta.role), weights: require('./weights').fromHead(fs.readFileSync(path.join(root, a.file), 'utf8')), body: uses.strip(full.body.replace(/^\r?\n/, '')), uses: uses.block(root, { skills, rules, modules, docs, conventions, mcp: mcpOf(list(full.meta.tools)) }) };
}

/**
 * Save name, description and "when" of an agent. An own agent is changed in place (a new
 * name renames its file); an agent from an area gets an own copy in the brain, which then
 * wins over the shipped one — updates of the area never overwrite it.
 */
// What an agent can be given: the project's skills, neutral tools, its MCP servers, a model.
const TOOLS = ['read', 'edit', 'bash', 'search', 'web', 'agent', 'skill'];
const MODELS = ['inherit', 'sonnet', 'opus', 'haiku'];
const NAME = /^[a-z0-9][\w.-]{0,63}$/i;
// a module: its folder path below the modules folder, e.g. engine/skills
const MODULE_ID = /^[a-z0-9][\w.-]{0,63}(\/[a-z0-9][\w.-]{0,63}){0,15}$/i;

function agentOptions(root) {
  let skills = [];
  try { skills = require('./skills').list(root).map(s => ({ id: s.id, description: line(s.description).slice(0, 160) })); } catch { /* none */ }
  let rules = [];
  try { rules = require('./rules').list(root).map(r => ({ id: r.id, name: r.name, applies: r.applies, tags: r.tags || [], description: r.description })); } catch { /* none */ }
  let modules = [];
  try { modules = require('./modules').options(root).map(m => ({ id: m.id, name: m.name, way: m.way, depth: m.depth, description: line(m.description).slice(0, 160), choices: m.choices })); } catch { /* none */ }
  let docs = [];
  try { docs = require('./documentation').options(root); } catch { /* none */ }
  let mcp = [];
  try { mcp = Object.keys(JSON.parse(fs.readFileSync(path.join(paths(root).host, '.mcp.json'), 'utf8')).mcpServers || {}); } catch { /* none */ }
  // and the servers Trinity manages (Einstellungen › MCP-Server), whatever file they land in
  try { mcp = [...new Set([...mcp, ...require('./mcp').list(root).filter(s => s.on).map(s => s.id)])]; } catch { /* none */ }
  let conventions = [];
  try { conventions = require('./conventions').list(root).map(c => ({ id: c.id, name: c.name, description: c.description, tags: c.tags })); } catch { /* none */ }
  let hooks = [];
  try { hooks = require('./hooks').list(root).map(h => ({ id: h.id, name: h.name, description: h.description, sources: h.sources, scope: h.scope })); } catch { /* none */ }
  let mcpServers = [];
  try { mcpServers = require('./mcp').options(root); } catch { /* none */ }
  return { skills, rules, modules, docs, conventions, hooks, tools: TOOLS, mcp, mcpServers, models: MODELS };
}

/** Can an agent be saved under this name? '' or why not (name, exists, missing). saveAgent() asks the same. */
function validateAgent(root, { name, was } = {}) {
  const id = line(name).toLowerCase();
  if (!ID.test(id)) return 'name';
  const known = agents(root);
  if (id !== was && known.some(a => a.name === id)) return 'exists';
  if (was && !known.some(a => a.name === was)) return 'missing';
  return '';
}

function saveAgent(root, { was, name, description, when, skills, rules, modules, docs, conventions, hooks, tools, model, body, weights, role, delegates, delegateSessions }, { commit = false } = {}) {
  const id = line(name).toLowerCase();
  const bad = validateAgent(root, { name, was });
  // an agent that is gone is saved as a new one, as before
  if (bad && bad !== 'missing') return { ok: false, error: bad };
  const known = agents(root);
  const before = was ? known.find(a => a.name === was) : null;
  if (!before) {
    const r = createAgent(root, { name: id, description, role }, { commit: false });
    if (!r.ok) return r;
  }
  const ownDir = paths(root).agentsDir;
  const target = path.join(ownDir, id + '.md');
  let src = before ? fs.readFileSync(path.join(root, before.file), 'utf8') : fs.readFileSync(target, 'utf8');
  const set = (key, value) => {
    const m = src.match(/^---\r?\n([\s\S]*?)\r?\n---/);
    if (!m) { src = `---\n${key}: ${value}\n---\n` + src; return; }
    const lines = m[1].split(/\r?\n/);
    const i = lines.findIndex(l => l.startsWith(key + ':'));
    if (!value && ['when', 'delegates', 'delegate-sessions', 'uses-skills', 'uses-modules', 'uses-docs', 'uses-rules', 'uses-conventions', 'uses-hooks', 'tools', 'model'].includes(key)) { if (i >= 0) lines.splice(i, 1); }
    else if (i >= 0) lines[i] = `${key}: ${value}`;
    else lines.splice(key === 'name' ? 0 : Math.max(1, lines.findIndex(l => l.startsWith('description:')) + 1), 0, `${key}: ${value}`);
    src = src.replace(m[0], `---\n${lines.join('\n')}\n---`);
  };
  set('name', id);
  set('description', line(description).slice(0, 300));
  set('when', line(when).slice(0, 300));
  const listOf = (arr, ok) => (Array.isArray(arr) ? [...new Set(arr.map(x => line(x)).filter(ok))] : null);
  const sk = listOf(skills, x => NAME.test(x));
  if (sk) set('uses-skills', sk.length ? `[${sk.join(', ')}]` : '');
  const md = listOf(modules, x => MODULE_ID.test(x));
  if (md) set('uses-modules', md.length ? `[${md.join(', ')}]` : '');
  const dc = Array.isArray(docs) ? require('./documentation').cleanRefs(docs) : null;
  if (dc) set('uses-docs', dc.length ? `[${dc.join(', ')}]` : '');
  const rl = listOf(rules, x => ID.test(x));
  if (rl) set('uses-rules', rl.length ? `[${rl.join(', ')}]` : '');
  const cv = listOf(conventions, x => ID.test(x));
  if (cv) set('uses-conventions', cv.length ? `[${cv.join(', ')}]` : '');
  const hk = listOf(hooks, x => ID.test(x));
  if (hk) set('uses-hooks', hk.length ? `[${hk.join(', ')}]` : '');
  const tl = listOf(tools, x => TOOLS.includes(x) || /^mcp:[\w.-]+(\/[\w.:-]+)?$/.test(x));
  if (tl) set('tools', tl.length ? `[${tl.join(', ')}]` : '');
  // Delegierte: to whom it may hand work and in which session (lib/delegates.js); the session ids stay on this machine
  if (delegates !== undefined) {
    const h = require('./delegates').headValues(require('./delegates').clean(delegates, delegateSessions || {}, id));
    // each new line goes right below description: sessions first, so delegates stands above them
    set('delegate-sessions', h.sessions);
    set('delegates', h.delegates);
  }
  // any model name the AI system knows (not only Claude); MODELS are just suggestions
  if (model !== undefined) { const m = line(model); set('model', /^[\w.:/@-]{1,80}$/.test(m) ? m : ''); }
  // the prompt, then Trinity's "Nutzt" part, renewed from what is ticked now
  {
    const m = src.match(/^---\r?\n[\s\S]*?\r?\n---\r?\n?/);
    const head = m ? m[0].replace(/\r?\n?$/, '\n') : '';
    const prompt = typeof body === 'string' ? body.replace(/\r\n/g, '\n') : src.slice(head.length);
    const metaList = key => {
      const hit = head.split(/\r?\n/).find(l => l.startsWith(key + ':'));
      const inner = hit ? hit.slice(key.length + 1).trim().replace(/^\[|\]$/g, '') : '';
      return inner.split(',').map(v => v.trim().replace(/^["']|["']$/g, '')).filter(Boolean);
    };
    src = head + uses.apply(root, prompt, { skills: metaList('uses-skills'), rules: metaList('uses-rules'), modules: metaList('uses-modules'), docs: metaList('uses-docs'), conventions: metaList('uses-conventions'), mcp: mcpOf(metaList('tools')) });
    // Gewichtung only for this agent (lib/weights.js): "weights: {…}" in its head
    if (weights !== undefined) src = require('./weights').toHead(src, weights);
  }
  fs.mkdirSync(ownDir, { recursive: true });
  fs.writeFileSync(target, src, 'utf8');
  const touched = [target];
  if (before && before.origin === 'own' && was !== id) { fs.unlinkSync(path.join(root, before.file)); touched.push(path.join(root, before.file)); }
  // its copy in .claude/agents gets the hooks it picks (Claude Code runs them while it works)
  try { require('./hooks').apply(root); require('./hooks').fire(root, 'saved', { art: 'agent', element: id, datei: path.relative(root, target).split(path.sep).join('/') }); } catch { /* hooks never break saving */ }
  const r = flows.saved(root, commit, touched, 'trinity: ' + require('./i18n').commitMsg(root, 'agent', { id }), false);
  return { ok: true, agent: agentOne(root, id), copied: !!before && before.origin !== 'own', committed: !!r.committed, error: r.error || null };
}

/** Trinity's "Nutzt" part for a choice not saved yet (the editor shows it live). */
function usesPreview(root, { skills = [], rules = [], modules = [], docs = [], conventions = [], mcp = [] }) { return uses.block(root, { skills, rules, modules, docs, conventions, mcp }); }
/** The MCP picks among an agent's tools: "mcp:playwright/browser_snapshot" → "playwright/browser_snapshot". */
function mcpOf(tools) { return (tools || []).filter(t => String(t).startsWith('mcp:')).map(t => String(t).slice(4)); }

module.exports = { agents, agentOne, agentOptions, usesPreview, saveAgent, validateAgent, createAgent, list, save, remove, rewriteAll, clean, plan, parts, text, render, parse, dir };
