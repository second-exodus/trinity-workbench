'use strict';

const fs   = require('node:fs');
const path = require('node:path');

const { forProject: textsFor } = require('./i18n');
const { projectDir } = require('./setup-detect');
const { SKIP, SECRET, ignoreTests } = require('./setup-analyse');

/**
 * The tools of Trinity's realtime voice (voice.js realtime → session.tools; the page runs them through
 * POST /api/voice/tool, core/voice-cloud.js). Reading only: in a spoken conversation nothing can be shown first and
 * allowed, so changes stay with the text chat.
 *
 *   list_files {path}          what lies in a folder of the project
 *   read_file {path}           a text file, cut to READ characters
 *   search {text, path}        where a text appears in the project's text files (file:line: the line)
 *   trinity_list / trinity_read  Trinity's puzzles (trinity-mcp.js): rules, skills, agents, tasks, documents …
 *   start_setup                 the page opens the setup by voice (AiChat → setup3 startVoiceSetup); there she asks
 *                               once for permission before anything changes — so it is no change of its own
 *
 * The same rules as the setup's analysis (setup-analyse.js): never .env*, keys and certificates, nothing .gitignore
 * names, no build output, nothing outside the project folder.
 */

const READ = 12000, LIST = 200, HITS = 40, SCAN = 4000, BIG = 400000;
const slash = s => s.split(path.sep).join('/');

function defs(root) {
  const t = textsFor(root);
  const fn = (name, props, required) => ({ type: 'function', name, description: t('vt.' + name), parameters: { type: 'object', properties: props, required, additionalProperties: false } });
  const mcp = require('./trinity-mcp').tools(root).filter(x => ['trinity_list', 'trinity_read'].includes(x.name));
  return [
    fn('list_files', { path: { type: 'string', description: t('vt.arg.dir') } }, []),
    fn('read_file', { path: { type: 'string', description: t('vt.arg.file') } }, ['path']),
    fn('search', { text: { type: 'string', description: t('vt.arg.text') }, path: { type: 'string', description: t('vt.arg.dir') } }, ['text']),
    ...mcp.map(x => ({ type: 'function', name: x.name, description: x.description, parameters: x.inputSchema })),
    fn('start_setup', {}, []),
  ];
}

/** A path inside the project that may be read, or { error }. */
function resolve(root, rel) {
  const host = projectDir(root).dir;
  const r = slash(String(rel || '').trim()).replace(/^\/+/, '');
  const abs = path.resolve(host, r || '.');
  const inside = slash(path.relative(host, abs));
  if (inside.startsWith('..') || path.isAbsolute(inside)) return { error: 'outside' };
  const parts = inside ? inside.split('/') : [];
  if (parts.some(p => SKIP.has(p) || SECRET.test(p))) return { error: 'hidden' };
  if (inside && ignoreTests(host).some(test => test(inside))) return { error: 'hidden' };
  return { host, abs, rel: inside };
}
const textOf = abs => {
  const st = fs.statSync(abs);
  if (st.size > BIG) return null;
  const buf = fs.readFileSync(abs);
  return buf.subarray(0, 4096).includes(0) ? null : buf.toString('utf8');
};

function listFiles(root, args) {
  const p = resolve(root, args.path);
  if (p.error) return p;
  let names;
  try { names = fs.readdirSync(p.abs, { withFileTypes: true }); } catch { return { error: 'missing' }; }
  const ignored = ignoreTests(p.host);
  const items = names.filter(d => !SKIP.has(d.name) && !SECRET.test(d.name) && !ignored.some(test => test(p.rel ? `${p.rel}/${d.name}` : d.name)))
    .slice(0, LIST).map(d => (d.isDirectory() ? d.name + '/' : d.name));
  return { path: p.rel || '.', items, more: names.length > LIST };
}

function readFile(root, args) {
  const p = resolve(root, args.path);
  if (p.error) return p;
  let text;
  try { text = textOf(p.abs); } catch { return { error: 'missing' }; }
  if (text === null) return { error: 'binary' };
  return { path: p.rel, text: text.slice(0, READ), cut: text.length > READ };
}

function search(root, args) {
  const want = String(args.text || '').trim().toLowerCase();
  if (!want) return { error: 'empty' };
  const p = resolve(root, args.path);
  if (p.error) return p;
  const ignored = ignoreTests(p.host), hits = [];
  let seen = 0;
  const walk = (dir, rel, depth) => {
    if (hits.length >= HITS || seen >= SCAN || depth > 10) return;
    let names = [];
    try { names = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const d of names) {
      const r = rel ? `${rel}/${d.name}` : d.name;
      if (SKIP.has(d.name) || SECRET.test(d.name) || ignored.some(test => test(r))) continue;
      const f = path.join(dir, d.name);
      if (d.isDirectory()) { walk(f, r, depth + 1); continue; }
      seen++;
      let text = null;
      try { text = textOf(f); } catch { /* unreadable */ }
      if (!text) continue;
      text.split(/\r?\n/).forEach((line, i) => { if (hits.length < HITS && line.toLowerCase().includes(want)) hits.push(`${r}:${i + 1}: ${line.trim().slice(0, 200)}`); });
      if (hits.length >= HITS || seen >= SCAN) return;
    }
  };
  if (fs.existsSync(p.abs) && fs.statSync(p.abs).isFile()) walk(path.dirname(p.abs), path.dirname(p.rel), 0);
  else walk(p.abs, p.rel, 0);
  return { text: args.text, hits, more: hits.length >= HITS };
}

/** One call → { result } or { error } (a code the voice can say something about). */
function call(root, name, args = {}) {
  const a = args && typeof args === 'object' ? args : {};
  let r;
  if (name === 'list_files') r = listFiles(root, a);
  else if (name === 'read_file') r = readFile(root, a);
  else if (name === 'search') r = search(root, a);
  else if (name === 'trinity_list' || name === 'trinity_read') return require('./trinity-mcp').call(root, name, a);
  // the page does it (AiChat onTool); asked here, there is no page that could
  else if (name === 'start_setup') return { error: textsFor(root)('vt.err.page') };
  else return { error: 'tool' };
  return r.error ? { error: textsFor(root)('vt.err.' + r.error) } : { result: r };
}

module.exports = { defs, call };
