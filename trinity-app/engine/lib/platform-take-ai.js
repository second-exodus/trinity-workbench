'use strict';

/**
 * platform-take-ai — Übernehmen mit KI (K4, design entwicklung/design/teilen-v3.html, „Suite übernehmen“ › Mit KI).
 *
 *   suggest(root, id, { connection?, model?, signal?, chat? })
 *     → { ok, connection, parts: { [key]: { action, target, why, kept? } } } | { ok: false, error }
 *
 * Trinity reads the shared version (the text of each part), this project's Brain (what of the same kinds is there,
 * with name, description and path, and the text at a target that is taken already) and asks the chosen KI connection
 * (engine/lib/ai.js) where each part belongs. The AI answers one JSON object per line:
 *
 *   {"key":"skills/e2e-review","action":"add|replace|merge|update|skip","target":"trinity-brain/skills/…","why":"…"}
 *
 * Every answer is checked: the action must be one the part's state allows (platform-take ACTIONS), the target must
 * lie inside the project. What does not hold keeps the plan's own suggestion (kept: true). Nothing is written: the
 * person sees the suggestions on the cards, changes any of them, and only "Übernehmen" changes the project.
 */

const path = require('node:path');
const take = require('./platform-take');
const paths = require('./paths').paths;
const { forProject } = require('./i18n');

const MAX_PART = 6000, MAX_LOCAL = 3000;
const WAIT = 180000;   // at most three minutes for the answer, then Trinity says so
// kinds whose items may lie in sub-folders; every other kind lies directly in its folder (Trinity finds it only there)
const NESTED = ['conventions', 'modules', 'docs', 'assets'];
const ENTRIES = ['pages', 'tools'];

// the connection to use: the one asked for, else the first one that works (the order of Einstellungen › KI)
function connectionOf(root, wanted) {
  const ai = require('./ai');
  const list = ai.view(root).connections || [];
  // usable: not missing a key, a program or an address (a connection nobody checked yet counts); checked ok first
  const usable = c => !c.state || !['missing', 'error'].includes(c.state.status);
  return (wanted && list.find(c => c.id === wanted && usable(c))) || list.find(c => usable(c) && c.state && c.state.status === 'ok') || list.find(usable) || null;
}

// what this project has of the kinds in question, as the AI should see it
function brainOf(root, kinds) {
  const puzzles = require('./puzzles');
  const out = {};
  for (const kind of kinds) {
    const got = puzzles.get(root, kind);
    let list = [];
    try { list = got.puzzle ? got.puzzle.list(root) || [] : []; } catch { list = []; }
    out[kind] = list.slice(0, 60).map(x => ({ id: x.id, name: x.name || x.title || x.id, description: String(x.description || '').slice(0, 160), file: x.file || '', origin: x.origin || x.scope || '' }));
  }
  return out;
}

function prompt(root, pl, files, brain) {
  // the work language by its own name (locales/languages.json), so "why" reads like the rest of the project
  const i18n = require('./i18n');
  const code = forProject(root).lang;
  const lang = ((i18n.LANGUAGES || []).find(l => l.code === code) || {}).name || code;
  const p = paths(root);
  const rel = d => path.relative(root, d).split(path.sep).join('/');
  const system = [
    'You are Trinity. A person wants to take a shared item from the company platform into their project.',
    'For every part decide where it belongs in THIS project and what to do, based on what the project already has.',
    'Everything you need is in this message: do not use any tools, do not read or change files.',
    'Answer with one JSON object per line and nothing else, one line per part:',
    '{"key":"<kind>/<name>","action":"<action>","target":"<path inside the project>","why":"<one short sentence>"}',
    'Allowed actions per state: free → add | skip · exists → merge | replace | skip · taken → update | replace | skip.',
    'merge keeps the project\'s files and adds what is missing; replace removes what is there; update keeps local changes.',
    'Keep each kind where Trinity looks for it: skills, agents, hooks, mcp, rules, agent roles, task types, widgets and themes lie directly in their folder (no sub-folders; a new name is fine). Conventions, modules, docs and assets may go into a sub-folder next to related items. Pages and tools stay in their file.',
    'Prefer the folders the project already uses for that kind.',
    'Skip a part only when the project clearly has the same thing already or it does not fit at all.',
    `Write "why" in ${lang}, plain and concrete, naming the project's own items when they matter.`,
  ].join('\n');
  const parts = pl.parts.map(pt => ({
    key: pt.key, kind: pt.kind, title: pt.title, description: pt.description, state: pt.state,
    defaultPath: pt.defaultPath, suggestedTarget: pt.target,
    files: (files[pt.key] || []).map(f => ({ path: f.rel, text: f.text.slice(0, MAX_PART) })),
    ...(pt.state !== 'free' ? { atTarget: localText(root, pt.target) } : {}),
  }));
  const user = JSON.stringify({
    item: pl.item, version: pl.latest, ...(pl.taken ? { takenBefore: pl.taken } : {}),
    project: { brainDir: rel(p.brainDir), memoryDir: rel(p.memoryDir), has: brain },
    parts,
  }, null, 1);
  return { system, user };
}

// the text at a target that exists already (the first text files, cut), so the AI can judge merge or replace
function localText(root, target) {
  const fs = require('node:fs');
  const abs = take.safeTarget(root, target);
  if (!abs || !fs.existsSync(abs)) return '';
  const st = fs.statSync(abs);
  const list = st.isDirectory() ? fs.readdirSync(abs).filter(f => /\.(md|json|txt|html|js)$/i.test(f)).slice(0, 3).map(f => path.join(abs, f)) : [abs];
  return list.map(f => `--- ${path.basename(f)}\n` + fs.readFileSync(f, 'utf8').slice(0, MAX_LOCAL)).join('\n');
}

// a target where Trinity will find the part again: entries stay in their file, flat kinds stay in their folder
function fits(pt, target) {
  if (ENTRIES.includes(pt.kind)) return target === pt.target;
  if (NESTED.includes(pt.kind)) return true;
  return path.posix.dirname(target) === path.posix.dirname(pt.target);
}

/** One line of the answer → a checked suggestion, or null. */
function parseLine(root, line, byKey) {
  const s = String(line).trim().replace(/^```\w*|```$/g, '').trim();
  if (!s.startsWith('{')) return null;
  let o; try { o = JSON.parse(s); } catch { return null; }
  const pt = o && byKey.get(o.key);
  if (!pt) return null;
  const allowed = take.ACTIONS[pt.state] || [];
  const target = String(o.target || pt.target).replace(/\\/g, '/').replace(/^\.\//, '').replace(/\/+$/, '');
  const why = String(o.why || '').slice(0, 300);
  if (!allowed.includes(o.action) || !take.safeTarget(root, target) || !fits(pt, target)) return { key: pt.key, action: pt.action, target: pt.target, why, kept: true };
  return { key: pt.key, action: o.action, target, why };
}

async function suggest(root, id, opts = {}) {
  const pl = await take.plan(root, id);
  if (pl.error) return { ok: false, error: pl.error };
  const conn = connectionOf(root, opts.connection);
  if (!conn) return { ok: false, error: 'no-ai' };
  const got = await take.contents(root, id, pl.latest);
  if (got.error) return { ok: false, error: got.error };
  const brain = brainOf(root, [...new Set(pl.parts.map(p => p.kind))]);
  const { system, user } = prompt(root, pl, got.files, brain);
  const chat = opts.chat || require('./ai').chat;
  const byKey = new Map(pl.parts.map(p => [p.key, p]));
  const parts = {};
  let buf = '', failed = null;
  const line = l => { const r = parseLine(root, l, byKey); if (r) { const { key, ...rest } = r; parts[key] = rest; } };
  // a suggestion never changes anything: a tool the AI asks for is declined at once (there is no chat to answer
  // it), and after WAIT the question ends
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), opts.wait || WAIT);
  if (opts.signal) opts.signal.addEventListener('abort', () => ctl.abort(), { once: true });
  try {
    await chat(root, { id: conn.id, model: opts.model, system, messages: [{ role: 'user', content: user }], signal: ctl.signal }, ev => {
      if (ev.type === 'text') { buf += ev.text; let i; while ((i = buf.indexOf('\n')) >= 0) { line(buf.slice(0, i)); buf = buf.slice(i + 1); } }
      else if (ev.type === 'ask') { try { require('./ai-acp').answer(ev.id, null); } catch { /* nothing to answer */ } }
      else if (ev.type === 'error') failed = ev;
    });
  } finally { clearTimeout(timer); }
  if (buf.trim()) line(buf);
  if (ctl.signal.aborted && !failed && !Object.keys(parts).length) return { ok: false, error: 'timeout' };
  if (failed) return { ok: false, error: 'ai', code: failed.code || '', detail: failed.detail || '' };
  // a part the AI said nothing about keeps the plan's own suggestion
  for (const p of pl.parts) if (!parts[p.key]) parts[p.key] = { action: p.action, target: p.target, why: '', kept: true };
  return { ok: true, connection: { id: conn.id, name: conn.name }, parts };
}

module.exports = { suggest, parseLine, prompt, connectionOf, fits };
