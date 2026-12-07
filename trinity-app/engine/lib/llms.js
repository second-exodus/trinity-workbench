'use strict';

const fs   = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const paths = require('./paths').paths;
const flows = require('./flows.js');

/**
 * llms.txt (design entwicklung/design/llms-txt.html): the signpost for any AI that sees the project for the first
 * time — title, one sentence, notes, then links. It lies in the project's start folder. Two parts in one file:
 *
 *   # release-security-gate                ← the person's part: title, „> sentence“, notes (any Markdown)
 *   > Eine Pipeline prüft …
 *   Befunde nie selbst freigeben …
 *   <!-- trinity:llms … -->                 ← Trinity's part: rewritten whenever the project's documents change
 *   ## Projekt / ## Dokumentation / ## Für Trinity-Projekte / ## Optional
 *   <!-- /trinity:llms -->
 *
 * Which sections Trinity writes is in the project config (→ "llms": { sections, hash }). hash is the part as Trinity
 * last wrote it: a part that differs was changed by hand, and Trinity does not touch it until the person decides
 * (takeOver: the hand-made part moves into the person's part; regenerate: Trinity writes its part anew).
 * A file without the markers is someone else's: adopt keeps it whole as the person's part and adds Trinity's below.
 *
 *   state(root)                     what the page shows
 *   create(root, own, opts)         a new file (own = { title, summary, notes })
 *   saveOwn(root, own, opts)        the person's part from the form
 *   saveRaw(root, text, opts)       the whole file as typed (Roh)
 *   setSections(root, s, opts)      which sections Trinity writes
 *   adopt / takeOver / regenerate   the three decisions above
 *   refresh(root)                   after a change of the documents: Trinity's part anew (when it is Trinity's) → files
 */
const BEGIN = '<!-- trinity:llms (verwaltet von Trinity, nicht von Hand ändern) -->';
const END = '<!-- /trinity:llms -->';
const SECTIONS = ['project', 'docs', 'trinity', 'optional'];
const DEFAULT_SECTIONS = { project: true, docs: true, trinity: true, optional: false };
const OPTIONAL = ['CHANGELOG.md', 'CONTRIBUTING.md', 'SECURITY.md', 'PRIVACY.md', 'MIGRATIONS.md'];

const slash = s => s.split(path.sep).join('/');
const read = f => { try { return fs.readFileSync(f, 'utf8'); } catch { return null; } };
const hashOf = s => crypto.createHash('sha1').update(String(s).replace(/\r\n/g, '\n').trim()).digest('hex').slice(0, 16);

const file = root => path.join(paths(root).host, 'llms.txt');
const fromHost = (root, abs) => slash(path.relative(paths(root).host, abs));
function cfg(root) { try { return (JSON.parse(fs.readFileSync(paths(root).projectConfigFile, 'utf8')).llms) || {}; } catch { return {}; } }
function setCfg(root, patch) {
  const pd = require('./project-docs');
  let c = {};
  try { c = JSON.parse(fs.readFileSync(paths(root).projectConfigFile, 'utf8')); } catch { /* new */ }
  c.llms = { ...(c.llms || {}), ...patch };
  pd.writeConfig(root, c);
  return paths(root).projectConfigFile;
}
const sectionsOf = root => ({ ...DEFAULT_SECTIONS, ...(cfg(root).sections || {}) });

/** Split a file into the person's part and Trinity's part (null when there are no markers). */
function split(text) {
  const s = String(text || '');
  const a = s.indexOf(BEGIN), b = a < 0 ? -1 : s.indexOf(END, a);
  if (a < 0 || b < 0) return { own: s, part: null };
  return { own: s.slice(0, a).replace(/\s+$/, '') + '\n', part: s.slice(a + BEGIN.length, b).replace(/^\r?\n/, '').replace(/\s+$/, ''), after: s.slice(b + END.length).trim() };
}

/** The person's part as fields: the title, the sentence under it („> …“), the rest. */
function parseOwn(own) {
  const lines = String(own || '').replace(/\r\n/g, '\n').split('\n');
  let title = '', summary = '', i = 0;
  while (i < lines.length && !lines[i].trim()) i++;
  if (/^#\s+/.test(lines[i] || '')) { title = lines[i].replace(/^#\s+/, '').trim(); i++; }
  while (i < lines.length && !lines[i].trim()) i++;
  const quote = [];
  while (i < lines.length && /^>/.test(lines[i])) { quote.push(lines[i].replace(/^>\s?/, '')); i++; }
  summary = quote.join(' ').trim();
  return { title, summary, notes: lines.slice(i).join('\n').trim() };
}
function renderOwn({ title = '', summary = '', notes = '' } = {}) {
  return [`# ${String(title).trim() || 'Projekt'}`, '', ...(String(summary).trim() ? [`> ${String(summary).replace(/\s+/g, ' ').trim()}`, ''] : []), ...(String(notes).trim() ? [String(notes).trim(), ''] : [])].join('\n');
}

/** Trinity's part: links to what the project already knows, in the project's work language. */
function generated(root, sections = sectionsOf(root)) {
  const t = require('./i18n').forProject(root);
  const pd = require('./project-docs');
  const out = [];
  const line = (name, abs, about) => `- [${name}](${fromHost(root, abs)})${about ? ': ' + about : ''}`;
  if (sections.project) {
    const docs = pd.entries(root).filter(d => d.ai).map(d => ({ d, abs: path.resolve(root, d.path) })).filter(x => fs.existsSync(x.abs));
    if (docs.length) out.push(`## ${t('llms.h.project')}`, '', ...docs.map(({ d, abs }) => line(d.name, abs, pd.sentence(read(abs) || '').replace(/\s*…$/, ''))), '');
  }
  if (sections.docs) {
    let types = [];
    try { types = require('./documentation').types(root).filter(x => x.hasFile); } catch { /* no documentation */ }
    if (types.length) out.push(`## ${t('llms.h.docs')}`, '', ...types.map(x => line(x.name, path.resolve(root, x.path, 'DOCS.md'), x.description)), '');
  }
  if (sections.trinity) {
    const reg = path.join(paths(root).memoryDir, 'REGISTRY.md');
    if (fs.existsSync(reg)) out.push(`## ${t('llms.h.trinity')}`, '', line('REGISTRY', reg, t('llms.registry')), '');
  }
  if (sections.optional) {
    const on = new Set(pd.entries(root).map(d => path.resolve(root, d.path)));
    const opt = OPTIONAL.map(n => path.join(paths(root).host, n)).filter(f => fs.existsSync(f) && !on.has(f));
    if (opt.length) out.push(`## ${t('llms.h.optional')}`, '', ...opt.map(f => line(path.basename(f, '.md'), f, '')), '');
  }
  return out.join('\n').trim();
}

const nl = s => (/\r\n/.test(s || '') ? '\r\n' : '\n');
function compose(own, part, eol = '\n') {
  return (String(own).replace(/\s+$/, '') + '\n\n' + BEGIN + '\n' + part + '\n' + END + '\n').replace(/\r?\n/g, eol);
}

function state(root) {
  const f = file(root);
  const text = read(f);
  const sections = sectionsOf(root);
  const preview = generated(root, sections);
  const base = { path: fromHost(root, f), sections, preview };
  if (text === null) {
    let sentence = '', name = '';
    // the whole first field of the description (the list's sentence is cut at 150 characters)
    try { const d = require('./project-docs').one(root, 'description'); sentence = String((d.data && d.data.values && d.data.values.about) || '').replace(/\s+/g, ' ').trim(); } catch { /* none */ }
    try { if (!sentence) sentence = require('./project-docs').projectSentence(root).replace(/\s*…$/, ''); } catch { /* none */ }
    try { name = JSON.parse(fs.readFileSync(paths(root).projectConfigFile, 'utf8')).projectName || ''; } catch { /* none */ }
    return { ...base, exists: false, managed: false, hand: false, own: { title: name || path.basename(paths(root).host), summary: sentence, notes: '' }, text: '' };
  }
  const s = split(text);
  const managed = s.part !== null;
  const hand = managed && !!cfg(root).hash && hashOf(s.part) !== cfg(root).hash;
  return { ...base, exists: true, managed, hand, own: parseOwn(s.own), ownRaw: s.own, part: s.part, text, current: managed && !hand && hashOf(s.part) === hashOf(preview) };
}

function write(root, own, { commit = true, key = 'llms.saved' } = {}) {
  const f = file(root);
  const before = read(f);
  const part = generated(root);
  const after = compose(own, part, nl(before));
  const touched = [];
  if (after !== before) { fs.writeFileSync(f, after, 'utf8'); touched.push(f); }
  touched.push(setCfg(root, { hash: hashOf(part), sections: sectionsOf(root) }));
  const r = commit ? flows.commitChangedFiles(root, touched, 'trinity: ' + require('./i18n').commitMsg(root, key), false) : {};
  return { ok: true, committed: !!r.committed, error: r.error || null, state: state(root) };
}

function create(root, own, opts = {}) {
  if (fs.existsSync(file(root))) return { ok: false, error: 'exists' };
  return write(root, renderOwn(own), { ...opts, key: 'llms.created' });
}
function saveOwn(root, own, opts = {}) {
  const s = state(root);
  if (!s.exists) return create(root, own, opts);
  if (s.hand) return { ok: false, error: 'hand' };
  return write(root, renderOwn(own), opts);
}
/** The whole file as typed. Its Trinity part counts as Trinity's only when it is what Trinity would write. */
function saveRaw(root, text, { commit = true } = {}) {
  const f = file(root);
  fs.writeFileSync(f, String(text), 'utf8');
  const r = commit ? flows.commitChangedFiles(root, [f], 'trinity: ' + require('./i18n').commitMsg(root, 'llms.saved'), false) : {};
  return { ok: true, committed: !!r.committed, error: r.error || null, state: state(root) };
}
function setSections(root, sections, { commit = true } = {}) {
  const next = { ...sectionsOf(root) };
  for (const k of SECTIONS) if (sections && typeof sections[k] === 'boolean') next[k] = sections[k];
  setCfg(root, { sections: next });
  const s = state(root);
  if (!s.exists || !s.managed || s.hand) {
    const r = commit ? flows.commitChangedFiles(root, [paths(root).projectConfigFile], 'trinity: ' + require('./i18n').commitMsg(root, 'llms.saved'), false) : {};
    return { ok: true, committed: !!r.committed, state: state(root) };
  }
  return write(root, s.ownRaw, { commit });
}
function adopt(root, opts = {}) {
  const s = state(root);
  if (!s.exists) return { ok: false, error: 'missing' };
  if (s.managed) return { ok: false, error: 'managed' };
  return write(root, s.text, { ...opts, key: 'llms.adopted' });
}
function takeOver(root, opts = {}) {
  const s = state(root);
  if (!s.hand) return { ok: false, error: 'not-hand' };
  return write(root, s.ownRaw.replace(/\s+$/, '') + '\n\n' + s.part + '\n', opts);
}
function regenerate(root, opts = {}) {
  const s = state(root);
  if (!s.exists || !s.managed) return { ok: false, error: 'missing' };
  return write(root, s.ownRaw, opts);
}

/** After the documents changed: Trinity's part anew, when the file has one and nobody changed it by hand. → files */
function refresh(root) {
  const s = state(root);
  if (!s.exists || !s.managed || s.hand) return [];
  if (hashOf(s.part) === hashOf(s.preview)) return [];
  const f = file(root);
  fs.writeFileSync(f, compose(s.ownRaw, s.preview, nl(s.text)), 'utf8');
  return [f, setCfg(root, { hash: hashOf(s.preview) })];
}

module.exports = { state, create, saveOwn, saveRaw, setSections, adopt, takeOver, regenerate, refresh, generated, split, parseOwn, renderOwn, BEGIN, END, SECTIONS };
