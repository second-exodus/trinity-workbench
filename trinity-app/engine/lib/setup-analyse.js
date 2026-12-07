'use strict';

const fs   = require('node:fs');
const path = require('node:path');

const paths = require('./paths').paths;
const { projectDir, AI_FILES } = require('./setup-detect');
const pm = require('./puzzle-map');

/**
 * Setup v3, Ordner-Analyse mit KI (entwicklung/design/setup-v3.html, „Ordner-Analyse mit KI“).
 *
 * Trinity gathers the files itself (in the scope the person allowed) and sends them to the chosen KI connection
 * (engine/lib/ai.js) — so it works the same with every provider: Anthropic, Copilot, Ollama, a company endpoint.
 * The AI answers in a fixed format, one JSON object per line; every line becomes an event the setup shows live:
 *
 *   { type: 'read', path }                         Trinity sends this file
 *   { type: 'find', kind, path, sure, why }        this file belongs to that puzzle (sure: false = please check)
 *   { type: 'area', id, why }                      the project has this area (setup/areas.json ids)
 *   { type: 'std', id, why }                       this standard is missing (setup/standards.json ids)
 *   { type: 'desc', name, sentence, long }         name, one sentence, a longer description
 *   { type: 'done', counts }  ·  { type: 'error', code, detail? }
 *
 * Never sent: .env*, keys and certificates, anything .gitignore names, build output, binaries.
 * scope 'names' = the tree, Markdown and AI files, manifests · 'code' = also a sample of the code.
 * The result lands in trinity-memory/project/analysis.json (local; the setup reads it, nothing else).
 */

const SKIP = new Set(['.git', 'node_modules', '.cache', 'dist', 'build', 'out', 'coverage', '.venv', 'venv', '__pycache__', 'bin', 'obj', 'target', '.next', '.nuxt', '.idea', '.vs']);
const SECRET = /^\.env(\..*)?$|\.(pem|key|pfx|p12|crt|cer|keystore|jks)$|^id_(rsa|ed25519|ecdsa)|credentials|secrets?\.(json|ya?ml)$/i;
const MANIFEST = /^(package\.json|pyproject\.toml|requirements\.txt|go\.mod|Cargo\.toml|pom\.xml|composer\.json|Gemfile|.*\.csproj|Dockerfile|docker-compose\.ya?ml|azure-pipelines\.ya?ml|openapi\.(ya?ml|json))$/i;
const CODE = /\.(js|mjs|ts|tsx|jsx|vue|svelte|py|cs|java|kt|go|rs|php|rb|swift|ps1)$/i;
const LIMITS = { names: 1500, text: 40, textBytes: 6000, code: 60, codeBytes: 2500, total: 160000 };

const slash = s => s.split(path.sep).join('/');
const isDir = p => { try { return fs.statSync(p).isDirectory(); } catch { return false; } };
const entries = d => { try { return fs.readdirSync(d); } catch { return []; } };
const readJson = f => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return null; } };

/** .gitignore lines as simple tests (name, folder/, *.ext, path/prefix) — enough to keep ignored files out. */
function ignoreTests(host) {
  let lines = [];
  try { lines = fs.readFileSync(path.join(host, '.gitignore'), 'utf8').split(/\r?\n/); } catch { /* none */ }
  return lines.map(l => l.trim()).filter(l => l && !l.startsWith('#') && !l.startsWith('!')).map(l => {
    const pat = l.replace(/^\//, '').replace(/\/$/, '');
    const re = new RegExp('(^|/)' + pat.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*\*/g, '.*').replace(/\*/g, '[^/]*') + '(/|$)', 'i');
    return rel => re.test(rel);
  });
}

/** The files Trinity may send: { names: [rel], texts: [{ rel, text }] } */
function inventory(root, scope = 'names') {
  const host = projectDir(root).dir, trinity = path.resolve(root);
  const ignored = ignoreTests(host), names = [];
  const walk = (dir, rel, depth) => {
    if (names.length >= LIMITS.names || depth > 8) return;
    for (const n of entries(dir).sort()) {
      const f = path.join(dir, n), r = rel ? `${rel}/${n}` : n;
      if (SKIP.has(n) || path.resolve(f) === trinity || SECRET.test(n) || ignored.some(t => t(r))) continue;
      if (isDir(f)) walk(f, r, depth + 1); else names.push(r);
      if (names.length >= LIMITS.names) return;
    }
  };
  walk(host, '', 0);
  const aiRels = new Set(AI_FILES.map(a => a.rel));
  const isAi = r => aiRels.has(r) || AI_FILES.some(a => a.dir && r.startsWith(a.rel + '/'));
  const want = r => isAi(r) || /\.md$/i.test(r) || MANIFEST.test(path.basename(r));
  const texts = [];
  let total = 0;
  const take = (r, max) => {
    try {
      const buf = fs.readFileSync(path.join(host, r));
      if (buf.subarray(0, 4096).includes(0)) return;
      const text = buf.toString('utf8').slice(0, max);
      if (total + text.length > LIMITS.total) return;
      total += text.length; texts.push({ rel: r, text });
    } catch { /* unreadable */ }
  };
  names.filter(want).sort((a, b) => Number(isAi(b)) - Number(isAi(a))).slice(0, LIMITS.text).forEach(r => take(r, LIMITS.textBytes));
  if (scope === 'code') names.filter(r => CODE.test(r)).slice(0, LIMITS.code).forEach(r => take(r, LIMITS.codeBytes));
  return { names, texts, capped: names.length >= LIMITS.names };
}

/** What the AI is told: the format, the ids it may use, and the project. */
function prompt(root, inv, { lang = 'en' } = {}) {
  const areas = require('./setup-areas').own(root).flatMap(g => g.areas.map(a => a.id));
  const stds = require('./basis').all(root).map(s => s.id);
  const kinds = pm.KINDS.filter(k => k.area !== 'own').map(k => `${k.id} (${k.area})`);
  const system = [
    'You analyse a software project so that Trinity (a workbench for working with AI) can be set up.',
    'Answer ONLY with JSON objects, one per line, no other text, no code fences. Kinds of lines:',
    '{"t":"find","kind":"<puzzle kind>","path":"<project path or pattern with *>","sure":true|false,"why":"<short reason>"}  a file that belongs to a puzzle kind',
    '{"t":"area","id":"<area id>","why":"<short reason>"}  an area the project has',
    '{"t":"std","id":"<standard id>","why":"<short reason>"}  a standard the project is missing',
    '{"t":"desc","name":"<project name>","sentence":"<one sentence>","long":"<a few paragraphs, Markdown>"}',
    '{"t":"done"}  last line',
    `Puzzle kinds: ${kinds.join(', ')}. Brain = reusable (rules, skills, agents, workflows, hooks, MCP servers), memory = this project only (docs, tasks, modules, assets).`,
    `Area ids: ${areas.join(', ')}.`, `Standard ids: ${stds.join(', ')}.`,
    'Use only these ids. sure:false when you are not certain; the person checks those. Reasons and descriptions in ' + (lang === 'de' ? 'German' : 'English') + '. Keep reasons under 90 characters.',
  ].join('\n');
  const user = ['Files (paths):', inv.names.join('\n'), '', 'Contents:', ...inv.texts.map(t => `--- ${t.rel} ---\n${t.text}`)].join('\n');
  return { system, user };
}

/** One line of the answer → an event, or null when it is no valid line. */
function parseLine(line, valid) {
  const s = line.trim().replace(/^```(json)?|```$/g, '').trim();
  if (!s.startsWith('{')) return null;
  let o; try { o = JSON.parse(s); } catch { return null; }
  const why = String(o.why || '').slice(0, 160);
  if (o.t === 'find' && valid.kinds.has(o.kind) && typeof o.path === 'string' && o.path && !o.path.split('/').includes('..')) return { type: 'find', kind: o.kind, path: o.path.replace(/^\.\//, ''), sure: o.sure !== false, why };
  if (o.t === 'area' && valid.areas.has(o.id)) return { type: 'area', id: o.id, why };
  if (o.t === 'std' && valid.stds.has(o.id)) return { type: 'std', id: o.id, why };
  if (o.t === 'desc') return { type: 'desc', name: String(o.name || '').slice(0, 80), sentence: String(o.sentence || '').slice(0, 240), long: String(o.long || '').slice(0, 6000) };
  if (o.t === 'done') return { type: 'end' };
  return null;
}

const fileOf = root => path.join(paths(root).projectDir, 'analysis.json');

/**
 * run(root, { connection, model, scope, lang, signal, chat? }, emit) — the live analysis.
 * chat defaults to ai.chat; tests pass their own.
 */
async function run(root, opts, emit) {
  const { connection, scope = 'names', lang = 'en', signal } = opts;
  const chat = opts.chat || require('./ai').chat;
  const inv = inventory(root, scope);
  for (const t of inv.texts) emit({ type: 'read', path: t.rel });
  const { system, user } = prompt(root, inv, { lang });
  const valid = {
    kinds: new Set(pm.KINDS.map(k => k.id)),
    areas: new Set(require('./setup-areas').own(root).flatMap(g => g.areas.map(a => a.id))),
    stds: new Set(require('./basis').all(root).map(s => s.id)),
  };
  const result = { at: new Date().toISOString(), connection, scope, finds: [], areas: [], standards: [], desc: null };
  let buf = '', failed = null;
  const take = line => {
    const e = parseLine(line, valid);
    if (!e || e.type === 'end') return;
    if (e.type === 'find') { if (result.finds.some(f => f.kind === e.kind && f.path === e.path)) return; result.finds.push(e); }
    if (e.type === 'area') { if (result.areas.some(a => a.id === e.id)) return; result.areas.push(e); }
    if (e.type === 'std') { if (result.standards.some(a => a.id === e.id)) return; result.standards.push(e); }
    if (e.type === 'desc') result.desc = e;
    emit(e);
  };
  await chat(root, { id: connection, model: opts.model, system, messages: [{ role: 'user', content: user }], signal }, ev => {
    if (ev.type === 'text') {
      buf += ev.text;
      let i;
      while ((i = buf.indexOf('\n')) >= 0) { take(buf.slice(0, i)); buf = buf.slice(i + 1); }
    } else if (ev.type === 'error') failed = ev;
  });
  if (buf.trim()) take(buf);
  if (failed) { emit({ type: 'error', code: failed.code || 'ai', detail: failed.detail || '' }); return { ok: false, error: failed.code }; }
  const f = fileOf(root);
  fs.mkdirSync(path.dirname(f), { recursive: true });
  fs.writeFileSync(f, JSON.stringify(result, null, 2) + '\n', 'utf8');
  const counts = { read: inv.texts.length, find: result.finds.length, unsure: result.finds.filter(x => !x.sure).length, areas: result.areas.length, standards: result.standards.length };
  emit({ type: 'done', counts });
  return { ok: true, result, counts };
}

/** The saved analysis as a map proposal (puzzle-map shape), so the setup can prefill „Verknüpfen“. */
function asMap(root, result = readJson(fileOf(root))) {
  const kinds = {};
  for (const f of (result && result.finds) || []) {
    const k = kinds[f.kind] || (kinds[f.kind] = { read: [], part: [] });
    const ref = `projekt:${f.path}`;
    if (f.path === 'CLAUDE.md') k.part.push({ ref, mode: 'block' });
    else if (/(^|\/)(settings|mcp)\.json$|^\.mcp\.json$/.test(f.path)) k.part.push({ ref, mode: 'merge' });
    else k.read.push({ ref });
  }
  return pm.fromScan(root, { kinds });
}

// SKIP, SECRET and ignoreTests: the same rules for the realtime voice's tools (voice-tools.js)
module.exports = { inventory, prompt, parseLine, run, asMap, fileOf, SKIP, SECRET, ignoreTests };
