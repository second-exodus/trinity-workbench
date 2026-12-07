'use strict';

const fs   = require('node:fs');
const path = require('node:path');

/**
 * Was die KI bekommt: for every AI system switched on, what Trinity hands it at the start and how.
 * Read by the Übersicht block „Was die KI bekommt“ (setup/overview-blocks/ki) as trinity.data('ki').
 *
 *   [{ id, name,
 *      file: { path, exists, chars, limit },
 *      parts: [{ id, ref, state }],                      Trinity's parts in the file (as in PFC): ok | old | missing | none
 *      rules: [{ name, how, applies, path, chars }],
 *      conventions: [{ name, path, scope, applies, draft, by: ['agent x', …] }],
 *      skills: { n, path, list: [{ name, description }] } | null,
 *      agents: { n, path, list: [{ name, description, model, tools }] } | null,
 *      hooks:  { n, path, there, list: [{ name, when, label: [de, en] }] } | null,   there: the file is written
 *      mcp:    { n, path, list: [name] } | null,
 *      tokens }]
 *
 * how of a rule set: 'full' = its own file, always read; 'files' = its own file, read only at matching
 * files (applies); 'copied' = copied into the instruction file (systems without a rules folder).
 * Conventions reach the AI as a pointer: in the part `trinity:conventions` of the instruction file when they apply by
 * themselves (scope 'everywhere', or 'files' with their applies, conventions.instructions), and in the "Nutzt" part of
 * what uses them (by); neither = the AI does not get it. A draft (status: draft) goes nowhere: scope '' and draft true.
 * Skills and agents are read from the folders the system reads, so the list is what is really there.
 * null = Trinity writes nothing of that kind for this system.
 * tokens: a rough guess for the start (characters ÷ 4): the instruction file, the rule sets always read,
 * and the names and descriptions of skills and agents where the system lists them at the start.
 * What the AI tool brings itself (its own system text, the MCP servers' tool lists) Trinity cannot see.
 */

const LISTS_SKILLS = ['claude', 'openclaw'];
const LISTS_AGENTS = ['claude', 'copilot'];
// how each system keeps agents: file test in its agents folder
const AGENT_FILE = { claude: n => n.endsWith('.md'), copilot: n => n.endsWith('.agent.md'), cursor: n => /^agent-.+\.mdc$/.test(n) };

const line = s => String(s ?? '').replace(/\s+/g, ' ').trim();
const readOr = f => { try { return fs.readFileSync(f, 'utf8'); } catch { return null; } };
const entries = d => { try { return fs.readdirSync(d, { withFileTypes: true }); } catch { return []; } };
const list = v => (Array.isArray(v) ? v : v ? String(v).split(',').map(x => x.trim()).filter(Boolean) : []);

/** Front matter of a text, or {} — plus the first plain line of the body as a fallback description. */
function head(text) {
  const { parseFrontmatterText } = require('./skill-frontmatter');
  let meta = {}, body = text || '';
  try { const r = parseFrontmatterText(body); meta = r.meta || {}; body = r.body || ''; } catch { /* plain text */ }
  const first = body.split('\n').map(s => s.trim()).find(s => s && !s.startsWith('#') && !s.startsWith('<!--')) || '';
  return { meta, first };
}

/** The skills really in a system's folder: a folder with SKILL.md, or one file per skill. */
function skillsIn(root, sys, rel) {
  const form = (require('./skills-place').SYSTEMS[sys] || {}).form;
  const dir = path.join(root, rel);
  return entries(dir).flatMap(e => {
    const f = form === 'dir' ? (e.isDirectory() ? path.join(dir, e.name, 'SKILL.md') : null) : (e.isFile() && e.name.endsWith('.md') ? path.join(dir, e.name) : null);
    const text = f && readOr(f);
    if (text === null || !f) return [];
    const { meta, first } = head(text);
    return [{ name: line(meta.name) || e.name.replace(/(\.prompt)?\.md$/, ''), description: line(meta.description || first).slice(0, 300) }];
  }).sort((a, b) => a.name.localeCompare(b.name));
}

/** The agents really in a system's folder, with what their file says. */
function agentsIn(root, sys, rel) {
  const test = AGENT_FILE[sys];
  if (!test) return [];
  const dir = path.join(root, rel);
  return entries(dir).filter(e => e.isFile() && test(e.name)).map(e => {
    const { meta } = head(readOr(path.join(dir, e.name)));
    return { name: line(meta.name) || e.name.replace(/(\.agent)?\.mdc?$/, ''), description: line(meta.description).slice(0, 300), model: line(meta.model), tools: list(meta.tools) };
  }).sort((a, b) => a.name.localeCompare(b.name));
}

function aiGets(root) {
  const af = require('./agent-files');
  const rules = require('./rules');
  const status = af.status(root);
  const rows = status.rows.filter(r => r.kind === 'system');
  // what really goes to the AI: a kern rule set that is off or still waits for its need is not there
  const sets = rules.list(root).filter(x => rules.toAi(root, x.id));
  const chosen = new Set(af.read(root).rules || sets.map(r => r.id));
  let hooks = [];
  try { hooks = require('./hooks').list(root).filter(h => h.on); } catch { /* none */ }
  const SHARED = (() => { try { return require('./hook-sources').SHARED; } catch { return {}; } })();
  let conventions = [];
  try {
    const cv = require('./conventions');
    conventions = cv.list(root).map(c => ({ name: c.name, path: path.relative(root, cv.fileOf(root, c.id)).split(path.sep).join('/'),
      scope: cv.isDraft(c) ? '' : cv.scopeOf(c), applies: c.applies, draft: cv.isDraft(c), by: cv.usedBy(root, c.id).map(u => `${u.kind} ${u.name}`) }));
  } catch { /* none */ }
  const len = rs => { try { return rules.body(root, rules.forAi(root, rs)).length; } catch { return 0; } };
  const chars = xs => xs.reduce((n, x) => n + x.name.length + x.description.length + 4, 0);

  return rows.map(r => {
    const sys = r.system;
    const own = rules.SYSTEMS.includes(sys);
    const rs = sets.flatMap(x => {
      if (own) {
        const t = rules.targets(root, x).find(y => y.system === sys);
        return t && t.on ? [{ name: x.name, how: x.applies.length ? 'files' : 'full', applies: x.applies, path: t.path, chars: len(x) }] : [];
      }
      return chosen.has(x.id) ? [{ name: x.name, how: 'copied', applies: x.applies, path: r.path, chars: len(x) }] : [];
    });
    const ex = r.extras || {};
    const sk = ex.skills ? skillsIn(root, sys, ex.skills.path) : null;
    const ag = ex.agents ? agentsIn(root, sys, ex.agents.path) : null;
    const hk = ex.hooks ? hooks.filter(h => (h.sources || []).includes(sys)).map(h => ({ name: h.name, when: h.when || '', label: (SHARED[h.when] || {}).label || [h.when || '', h.when || ''] })) : null;
    let mc = null;
    if (ex.mcp) {
      try {
        const key = require('./mcp').TARGETS[sys].key;
        const j = JSON.parse(readOr(path.join(root, ex.mcp.path)) || '{}');
        mc = Object.keys(key.reduce((o, k) => (o && o[k]) || null, j) || {}).sort();
      } catch { mc = []; }
    }
    const always = rs.filter(x => x.how === 'full').reduce((n, x) => n + x.chars, 0);
    const listed = (LISTS_SKILLS.includes(sys) && sk ? chars(sk) : 0) + (LISTS_AGENTS.includes(sys) && ag ? chars(ag) : 0);
    return {
      id: sys, name: r.name,
      file: { path: r.path, exists: r.exists, chars: r.chars, limit: r.limit || 0 },
      parts: status.parts.map(p => ({ id: p.id, ref: p.ref, state: r.cells[p.id] })),
      rules: rs, conventions,
      skills: sk && { n: sk.length, path: ex.skills.path, list: sk },
      agents: ag && { n: ag.length, path: ex.agents.path, list: ag },
      hooks: hk && { n: hk.length, path: ex.hooks.path, there: !!ex.hooks.there, list: hk },
      mcp: mc && { n: mc.length, path: ex.mcp.path, list: mc },
      tokens: Math.round((r.chars + always + listed) / 4),
    };
  });
}

module.exports = { aiGets };
