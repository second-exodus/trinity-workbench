'use strict';

const fs   = require('node:fs');
const path = require('node:path');

/**
 * Graph: Brain and Memory as points and lines, like the graph view in Obsidian (entwicklung/design/graph-ansicht.html).
 * Every file is a point, every link between two files is a line. Nothing new is stored: the lines are read
 * from what the files already say —
 *
 *   agent    → skill, rule set, module, doc, convention, hook, MCP server   (uses-* and tools: mcp:… in its head)
 *   skill    → rule set, module, doc, convention, hook, MCP server          (skills.json, Einstellungen › Skills)
 *   rule set → convention, doc                                               (its own fields)
 *   module   → sub-module, module, rule set, doc, convention                 (folders and MODULE.md fields)
 *   workflow → agent                                                         (its steps)
 *   task     → module                                                        (a field naming a module; open tasks only)
 *   skill    → Ergebnis (output)                                             (its "## Outputs" table; the folder from skills.json wins)
 *   Lauf (run) → task, agent, what it used                                   (the newest 30 of lib/runs.js; only runs that touch the graph)
 *   any text → asset                                                         (![…](file) / […](file) to an existing file in the project)
 *   any text → any point                                                     ([[name]] in the text: kind "mention")
 *   entry → list → what it lists                                             (the REGISTRY.md files: kind "list")
 *   Bereich (area) → its puzzles                                             (area.md „## Puzzles“, Brain › Bereiche: rel "holds")
 *
 * A link to something that does not exist becomes a "gap": a point without a file.
 * Shown as the card „Graph“ in Übersicht (OverviewView.js → GraphMap.js); the AI reads it through trinity_graph.
 *
 *   build(root) → { nodes: [{ id, kind, name, area, file, gap }], edges: [{ from, to, rel }] }
 *   around(graph, id, depth) → the same, only the points up to `depth` steps from id
 */

const KINDS = ['entry', 'list', 'area', 'agent', 'skill', 'rule', 'conv', 'hook', 'mcp', 'workflow', 'module', 'doc', 'task', 'output', 'run', 'asset'];
const AREA = { entry: 'memory', list: 'brain', area: 'brain', agent: 'brain', skill: 'brain', rule: 'brain', conv: 'brain', hook: 'brain', mcp: 'brain', workflow: 'brain', module: 'memory', doc: 'memory', task: 'memory', output: 'memory', run: 'memory', asset: 'memory' };

const slash = p => String(p || '').split(path.sep).join('/');
const relOf = (root, f) => (f ? slash(path.isAbsolute(f) ? path.relative(root, f) : f) : '');
const quiet = (fn, d) => { try { return fn(); } catch { return d; } };

/** The head of a Markdown file (--- key: value ---), values as JSON where they are. */
function headOf(file) {
  const head = {};
  let src = '';
  try { src = fs.readFileSync(file, 'utf8').replace(/\r\n/g, '\n'); } catch { return head; }
  const m = src.match(/^---\n([\s\S]*?)\n---/);
  if (m) for (const l of m[1].split('\n')) { const kv = l.match(/^([\w-]+):\s*(.*)$/); if (kv) { try { head[kv[1]] = JSON.parse(kv[2]); } catch { head[kv[1]] = kv[2]; } } }
  return head;
}

/** A head value as a list: [a, b], "[a, b]", "a, b" or "a". */
function arr(v) {
  if (Array.isArray(v)) return v.map(x => String(x).trim().replace(/^["']|["']$/g, '')).filter(Boolean);
  if (typeof v === 'string' && v.trim()) return v.replace(/^\[|\]$/g, '').split(',').map(x => x.trim().replace(/^["']|["']$/g, '')).filter(Boolean);
  return [];
}

function build(root) {
  const nodes = new Map();
  const edges = [];
  const seen = new Set();
  const key = (kind, id) => kind + ':' + id;
  const add = (kind, id, name, file, extra = {}) => {
    const k = key(kind, id);
    if (!nodes.has(k)) nodes.set(k, { id: k, kind, name: name || id, area: AREA[kind], file: file || '', gap: false, ...extra });
    return k;
  };
  // a line to a point of a kind; the point appears as a gap when nothing of that id was found
  const pending = [];
  const link = (from, kind, id, rel) => { if (id) pending.push({ from, kind, id: String(id), rel }); };

  // ── Brain ──
  const agentsLib = quiet(() => require('./agents'), null);
  const agents = quiet(() => require('./workflows').agents(root).filter(a => a.origin === 'own'), []);
  const agentMeta = {};
  for (const a of agents) {
    const k = add('agent', a.name, a.name, a.file);
    agentMeta[k] = quiet(() => agentsLib.loadAgentFile(path.join(root, a.file)).meta, {});
  }

  // skills: the folders with a SKILL.md, only their head (skills.list also asks git for authors — seconds on a cold start)
  const skillDirs = quiet(() => { const p = require('./paths').paths(root); return [p.skillsDir, ...require('./puzzle-map').readDirs(root, 'skills')]; }, []);
  const skillIn = d => { try { return fs.readdirSync(d, { withFileTypes: true }).filter(e => e.isDirectory() && fs.existsSync(path.join(d, e.name, 'SKILL.md'))).map(e => path.join(d, e.name, 'SKILL.md')); } catch { return []; } };
  for (const file of skillDirs.flatMap(skillIn)) {
    const h = headOf(file), id = String(h.name || path.basename(path.dirname(file)));
    add('skill', id, id, relOf(root, file));
  }
  // a skill of a work area (.cache/sources/<area>/skills): only when something uses it
  const areaSkill = id => { try { for (const src of fs.readdirSync(path.join(root, '.cache', 'sources'))) { const f = path.join(root, '.cache', 'sources', src, 'skills', id, 'SKILL.md'); if (fs.existsSync(f)) return f; } } catch { /* none */ } return ''; };
  const rulesLib = quiet(() => require('./rules'), null);
  const rules = quiet(() => rulesLib.list(root), []);
  for (const r of rules) add('rule', r.id, r.name || r.id, quiet(() => relOf(root, rulesLib.fileOf(root, r.id)), ''));
  for (const c of quiet(() => require('./conventions').list(root), [])) add('conv', c.id, c.name || c.id, c.file);
  const hooks = quiet(() => require('./hooks').list(root), []);
  for (const h of hooks) if (h.origin !== 'trinity') add('hook', h.id, h.name || h.id, h.file);
  const mcpLib = quiet(() => require('./mcp'), null);
  const servers = quiet(() => mcpLib.all(root), []);
  for (const s of servers) if (s.origin !== 'trinity') add('mcp', s.id, s.name || s.id, relOf(root, s.file || (s.dir ? path.join(s.dir, 'MCP.md') : '')));

  const wfLib = quiet(() => require('./workflows'), null);
  for (const wf of quiet(() => wfLib.list(root), [])) {
    const k = add('workflow', wf.id, wf.name || wf.id, quiet(() => relOf(root, path.join(wfLib.dir(root), wf.id + '.md')), ''));
    const steps = (wf.nodes || []).slice().sort((a, b) => (a.x - b.x) || (a.y - b.y));
    for (const n of steps) link(k, 'agent', n.agent, 'step');
  }

  // the Bereiche (lib/areas.js): each area holds its puzzles (Brain › Bereiche)
  const areasLib = quiet(() => require('./areas'), null);
  const AKIND = { hooks: 'hook', skills: 'skill', agents: 'agent', rules: 'rule', conventions: 'conv', workflows: 'workflow', mcp: 'mcp' };
  for (const a of quiet(() => areasLib.list(root), [])) {
    if (a.virtual) continue;
    const one = quiet(() => areasLib.read(root, a.id), null);
    const k = add('area', a.id, a.name || a.id, a.file);
    for (const p of (one && one.puzzles) || []) if (AKIND[p.kind]) link(k, AKIND[p.kind], p.id, 'holds');
  }

  // what agents use
  for (const [k, meta] of Object.entries(agentMeta)) {
    for (const id of arr(meta['uses-skills'])) link(k, 'skill', id, 'uses');
    for (const id of arr(meta['uses-rules'])) link(k, 'rule', id, 'uses');
    for (const id of arr(meta['uses-modules'])) link(k, 'module', id, 'uses');
    for (const id of arr(meta['uses-docs'])) link(k, 'doc', id, 'uses');
    for (const id of arr(meta['uses-conventions'])) link(k, 'conv', id, 'uses');
    for (const id of arr(meta['uses-hooks'])) link(k, 'hook', id, 'uses');
    for (const t of arr(meta.tools)) { const m = /^mcp:([^/]+)/.exec(t); if (m) link(k, 'mcp', m[1], 'uses'); }
  }
  // what skills use (Einstellungen › Skills)
  const split = p => quiet(() => mcpLib.splitPick(p).server, String(p).split('/')[0]);
  for (const [sid, v] of Object.entries(quiet(() => require('./skills').readConfig(root).skills, {}) || {})) {
    if (!nodes.has(key('skill', sid))) { const f = areaSkill(sid); if (!f) continue; add('skill', sid, sid, relOf(root, f)); }
    const k = key('skill', sid);
    for (const id of arr(v && v.rules)) link(k, 'rule', id, 'uses');
    for (const id of arr(v && v.modules)) link(k, 'module', id, 'uses');
    for (const id of arr(v && v.docs)) link(k, 'doc', id, 'uses');
    for (const id of arr(v && v.conventions)) link(k, 'conv', id, 'uses');
    for (const id of arr(v && v.hooks)) link(k, 'hook', id, 'uses');
    for (const p of arr(v && v.mcp)) link(k, 'mcp', split(p), 'uses');
  }
  for (const r of rules) {
    const k = key('rule', r.id);
    for (const id of arr(r.conventions)) link(k, 'conv', id, 'uses');
    for (const id of arr(r.docs)) link(k, 'doc', id, 'uses');
  }

  // ── Memory ──
  // modules: the folders and the head of each MODULE.md, read directly (modules.tree/read load the templates per module — slow)
  const modLib = quiet(() => require('./modules'), null);
  const MFILE = (modLib && modLib.FILE) || 'MODULE.md';
  const SEG = /^[^./\\][^/\\]{0,63}$/;
  const mods = [];
  const walk = (base, rel, top) => {
    let entries = [];
    try { entries = fs.readdirSync(rel ? path.join(base, rel) : base, { withFileTypes: true }); } catch { return; }
    for (const ent of entries) {
      if (!ent.isDirectory() || !SEG.test(ent.name)) continue;
      const id = rel ? rel + '/' + ent.name : ent.name;
      if (mods.some(m => m.id === id)) continue;
      const file = path.join(base, id, MFILE);
      const has = fs.existsSync(file);
      if (!has && !top) continue;
      mods.push({ id, head: has ? headOf(file) : {}, file: has ? relOf(root, file) : '', parent: rel });
      walk(base, id, false);
    }
  };
  for (const base of quiet(() => [modLib.dir(root), ...require('./puzzle-map').readDirs(root, 'modules')], [])) walk(base, '', true);
  const modIds = new Set(mods.map(m => m.id));
  for (const m of mods) add('module', m.id, String(m.head.name || m.id.split('/').pop()), m.file);
  const RESERVED = ['name', 'description', 'template', 'local', 'rules', 'docs', 'conventions'];
  for (const m of mods) {
    const k = key('module', m.id);
    if (m.parent && modIds.has(m.parent)) link(key('module', m.parent), 'module', m.id, 'sub');
    for (const id of arr(m.head.rules)) link(k, 'rule', id, 'uses');
    for (const id of arr(m.head.docs)) link(k, 'doc', id, 'uses');
    for (const id of arr(m.head.conventions)) link(k, 'conv', id, 'uses');
    for (const [hk, v] of Object.entries(m.head)) {
      if (RESERVED.includes(hk)) continue;
      for (const x of Array.isArray(v) ? v : []) if (modIds.has(String(x)) && String(x) !== m.id) link(k, 'module', String(x), 'uses');
    }
  }

  // open tasks and the modules they name
  const flows = quiet(() => require('./flows'), null);
  const cfg = quiet(() => flows.loadWorkflowConfig(root), { flows: [] });
  const last = {};
  for (const f of cfg.flows || []) { const st = (f.steps || []).slice().sort((a, b) => a.n - b.n); if (st.length) last[f.id] = flows.stepFolderName(st[st.length - 1]); }
  for (const tk of quiet(() => flows.scanAllTasks(root, cfg), [])) {
    if (!tk.id) continue;
    if (tk.legacy ? /done|erledigt/i.test(tk.step || '') : last[tk.flow] && tk.step === last[tk.flow]) continue;
    const k = add('task', tk.id, tk.id + ' ' + (tk.title || ''), tk.rel);
    for (const v of Object.values(tk.fields || {})) {
      for (const x of Array.isArray(v) ? v : typeof v === 'string' ? v.split(',') : []) { const id = String(x).trim(); if (modIds.has(id)) link(k, 'module', id, 'uses'); }
    }
  }

  // ── the lines; a missing target becomes a gap ──
  const docLib = quiet(() => require('./documentation'), null);
  for (const p of pending) {
    let to = key(p.kind, p.id);
    if (p.kind === 'doc' && !nodes.has(to)) {
      const ref = quiet(() => docLib.refOf(root, p.id), null);
      if (ref) to = add('doc', ref.path, ref.name || path.basename(ref.path), ref.file || ref.path);
      else to = key('doc', p.id);
    }
    if (!nodes.has(to)) {
      // Trinity's own hooks and MCP servers are there, only not listed until something uses them
      const builtin = p.kind === 'hook' ? hooks.find(h => h.id === p.id) : p.kind === 'mcp' ? servers.find(s => s.id === p.id) : p.kind === 'skill' ? (f => (f ? { name: p.id, file: relOf(root, f) } : null))(areaSkill(p.id)) : null;
      if (builtin) add(p.kind, p.id, builtin.name || p.id, builtin.file || '');
      else nodes.set(to, { id: to, kind: p.kind, name: p.id, area: AREA[p.kind], file: '', gap: true });
    }
    const e = p.from + '>' + to + '>' + p.rel;
    if (p.from !== to && !seen.has(e)) { seen.add(e); edges.push({ from: p.from, to, rel: p.rel }); }
  }

  // ── Ergebnisse, Verlauf: only lines to points that are there (they never make a gap) ──
  const direct = (from, to, rel) => { const e = from + '>' + to + '>' + rel; if (from !== to && nodes.has(to) && !seen.has(e)) { seen.add(e); edges.push({ from, to, rel }); } };
  // what a skill makes: its "## Outputs" table; a folder set in Einstellungen › Skills wins
  const skillCfg = quiet(() => require('./skills').readConfig(root).skills, {}) || {};
  const outputsOf = quiet(() => require('./skills').outputsOf, null);
  for (const n of [...nodes.values()].filter(x => x.kind === 'skill' && !x.gap && x.file)) {
    let body = '';
    try { body = fs.readFileSync(path.join(root, n.file), 'utf8'); } catch { continue; }
    const sid = n.id.slice(6);
    for (const o of quiet(() => outputsOf(body), []) || []) {
      const where = ((skillCfg[sid] || {}).outputs || {})[o.name] || o.location || '';
      direct(n.id, add('output', sid + '/' + o.name, o.name, String(where)), 'makes');
    }
  }
  // the newest runs (lib/runs.js): which task, which agents, and what they used
  const RUNS = 30;
  for (const r of quiet(() => require('./runs').all(root), []).slice(0, RUNS)) {
    const at = String(r.von || '').replace('T', ' ').slice(0, 16);
    const targets = [];
    if (r.aufgabe) targets.push([key('task', r.aufgabe), 'used']);
    for (const a of r.agents || []) {
      targets.push([key('agent', a.name), 'used']);
      const g = a.genutzt || {};
      for (const id of arr(g.skills)) targets.push([key('skill', id), 'used']);
      for (const id of arr(g.konventionen)) targets.push([key('conv', id), 'used']);
      for (const id of Object.keys(g.mcp || {})) targets.push([key('mcp', id), 'used']);
      for (const id of Object.keys(g.hooks || {})) targets.push([key('hook', id), 'used']);
      for (const id of arr(g.regelwerke)) targets.push([key('rule', id), 'used']);
    }
    if (!targets.some(([t]) => nodes.has(t))) continue;   // a run that touched nothing in the graph stays out
    const k = add('run', String(r.sitzung || r.file), at || String(r.file), r.file);
    for (const [t, rel] of targets) direct(k, t, rel);
  }

  // ── assets: a file a text in the graph shows or links (![…](…) / […](…)) ──
  const ASSET = /\.(png|jpe?g|gif|svg|webp|avif|pdf|mp4|webm|mov|mp3|m4a|wav|ogg|zip)$/i;
  for (const n of [...nodes.values()]) {
    if (n.gap || !n.file || !/\.md$/i.test(n.file)) continue;
    let text = '';
    try { const f = path.join(root, n.file); if (fs.statSync(f).size < 400000) text = fs.readFileSync(f, 'utf8'); } catch { continue; }
    for (const m of text.matchAll(/\]\(([^)\s]+)\)/g)) {
      let ref = m[1].split('#')[0];
      try { ref = decodeURI(ref); } catch { /* keep it as written */ }
      if (/^[a-z]+:/i.test(ref) || !ASSET.test(ref)) continue;
      const abs = path.resolve(path.dirname(path.join(root, n.file)), ref);
      if (!abs.startsWith(path.resolve(root) + path.sep) || !fs.existsSync(abs)) continue;
      const r = relOf(root, abs);
      direct(n.id, add('asset', r, path.basename(r), r), 'shows');
    }
  }

  // ── [[name]] in the texts ──
  const byName = new Map();   // lower-case name or id → node id
  for (const n of nodes.values()) if (!n.gap && !['run', 'asset', 'output'].includes(n.kind)) for (const s of [n.name, n.id.slice(n.kind.length + 1)]) byName.set(String(s).toLowerCase(), n.id);
  for (const n of [...nodes.values()]) {
    if (n.gap || !n.file || !/\.md$/i.test(n.file)) continue;
    let text = '';
    try { const f = path.join(root, n.file); if (fs.statSync(f).size < 400000) text = fs.readFileSync(f, 'utf8'); } catch { continue; }
    for (const m of text.matchAll(/\[\[([^\]|#\n]{1,80})(?:[|#][^\]\n]*)?\]\]/g)) {
      const to = byName.get(m[1].trim().toLowerCase());
      const e = n.id + '>' + to;
      if (!to || to === n.id || edges.some(x => (x.from === n.id && x.to === to) || (x.from === to && x.to === n.id)) || seen.has(e)) continue;
      seen.add(e); edges.push({ from: n.id, to, rel: 'mention' });
    }
  }

  // ── the lists for the AI (REGISTRY.md, lib/registry.js): the entry file → each list → what it lists ──
  // only the files that are there; a point lists what lies in that list's folder (cheap: no registry is built here)
  const reg = quiet(() => require('./registry'), null);
  const P = quiet(() => require('./paths').paths(root), null);
  if (reg && P) {
    const FILE = reg.FILE;
    const dirOf = f => quiet(f, '');
    const lists = [
      ['skills', P.skillsDir, ['skill']], ['agents', P.agentsDir, ['agent']], ['workflows', dirOf(() => wfLib.dir(root)), ['workflow']],
      ['rules', dirOf(() => rulesLib.dir(root)), ['rule']], ['conventions', dirOf(() => require('./conventions').dir(root)), ['conv']],
      ['mcp', dirOf(() => mcpLib.dir(root)), ['mcp']], ['hooks', dirOf(() => require('./hooks').ownDir(root)), ['hook']],
      ['templates', P.templatesDir, []], ['modules', dirOf(() => modLib.dir(root)), ['module']], ['areas', dirOf(() => areasLib.dirOf(root)), ['area']],
    ].filter(([, d]) => d && fs.existsSync(path.join(d, FILE)));
    if (lists.length) {
      const tr = require('./i18n').forProject(root);
      const top = quiet(() => reg.settings(root).file, '');
      const e = top && fs.existsSync(top) ? add('entry', 'registry', path.basename(top), relOf(root, top)) : '';
      const inDir = (d, f) => { const r = path.relative(d, path.resolve(root, f)); return !!r && !r.startsWith('..') && !path.isAbsolute(r); };
      for (const [id, d, kinds] of lists) {
        const k = add('list', id, quiet(() => tr(id === 'areas' ? 'ar.title' : 'reg.' + id + '.title'), id), relOf(root, path.join(d, FILE)), { area: inDir(P.memoryDir, path.join(d, FILE)) ? 'memory' : 'brain' });
        if (e) direct(e, k, 'list');
        for (const n of [...nodes.values()]) if (kinds.includes(n.kind) && !n.gap && n.file && inDir(d, n.file)) direct(k, n.id, 'list');
      }
    }
  }

  // ── the project's documents, the llms.txt and the links between texts (design projekt-dokumente.html D, llms-txt.html) ──
  // the documents on the Projekt tab are points; the llms.txt is an entry → what it links to; a Markdown link from one
  // document to another is a line (rel "link"). Files outside Trinity's folder (../docs/…) count: they are the project's.
  const pdLib = quiet(() => require('./project-docs'), null);
  const docFile = new Map();   // file (relative to root) → node id
  for (const n of nodes.values()) if (n.file) docFile.set(n.file, n.id);
  const docNode = (file, name) => docFile.get(file) || (docFile.set(file, add('doc', file, name || path.basename(file, path.extname(file)), file)), docFile.get(file));
  for (const d of quiet(() => pdLib.entries(root), [])) if (fs.existsSync(path.resolve(root, d.path))) docNode(slash(d.path), d.name);
  const llmsFile = quiet(() => path.join(require('./paths').paths(root).host, 'llms.txt'), '');
  const linkLib = quiet(() => require('./doc-links'), null);
  const textOf = f => { try { return fs.statSync(f).size < 400000 ? fs.readFileSync(f, 'utf8') : ''; } catch { return ''; } };
  const titleOf = f => (/^#\s+(.+)$/m.exec(textOf(f)) || [])[1] || '';
  if (llmsFile && fs.existsSync(llmsFile) && linkLib) {
    const k = add('entry', 'llms', 'llms.txt', relOf(root, llmsFile));
    for (const { abs } of linkLib.linksOf(root, llmsFile, textOf(llmsFile))) {
      if (!fs.existsSync(abs) || !/\.(md|markdown|txt)$/i.test(abs)) continue;
      const r = relOf(root, abs);
      direct(k, docFile.get(r) || docNode(r, titleOf(abs).trim()), 'list');
    }
  }
  if (linkLib) {
    for (const n of [...nodes.values()]) {
      if (n.gap || n.kind !== 'doc' || !n.file || !/\.(md|markdown|txt)$/i.test(n.file)) continue;
      const f = path.resolve(root, n.file);
      for (const { abs } of linkLib.linksOf(root, f, textOf(f))) {
        if (abs === f || !fs.existsSync(abs) || !/\.(md|markdown|txt)$/i.test(abs)) continue;
        const r = relOf(root, abs);
        const to = docFile.get(r) || docNode(r, titleOf(abs).trim());
        if (to !== n.id) direct(n.id, to, 'link');
      }
    }
  }

  return { nodes: [...nodes.values()].sort((a, b) => KINDS.indexOf(a.kind) - KINDS.indexOf(b.kind) || a.name.localeCompare(b.name)), edges };
}

/** Only the points up to `depth` steps from `id` (and the lines between them). Unknown id → empty. */
function around(graph, id, depth = 1) {
  const has = graph.nodes.find(n => n.id === id || n.id.endsWith(':' + id) || n.name === id);
  if (!has) return { nodes: [], edges: [] };
  const keep = new Set([has.id]);
  for (let i = 0; i < Math.max(1, Math.min(4, +depth || 1)); i++) {
    const was = new Set(keep);   // one step per round: only from the points of the round before
    for (const e of graph.edges) { if (was.has(e.from)) keep.add(e.to); if (was.has(e.to)) keep.add(e.from); }
  }
  return { center: has.id, nodes: graph.nodes.filter(n => keep.has(n.id)), edges: graph.edges.filter(e => keep.has(e.from) && keep.has(e.to)) };
}

module.exports = { build, around, arr, KINDS };
