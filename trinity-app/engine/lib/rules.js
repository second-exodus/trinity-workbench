'use strict';

const fs   = require('node:fs');
const path = require('node:path');

const paths = require('./paths').paths;
const { forProject: textsFor, TEXTS } = require('./i18n');
// Rule sets are puzzles, so their headings follow the language puzzle files are written in (not the work language).
const puzzleT = root => {
  try { return require('./puzzle-rules').translator(root); } catch { return textsFor(root); }
};
const place = require('./skills-place');
const flows = require('./flows.js');

/**
 * Regelwerke (rule sets): what the AI must do, must not do, how it writes and comments,
 * with good and bad examples, and which files they apply to. docs/regelwerke.md.
 *
 * One folder per rule set: <rules>/<id>/RULES.md. <rules> defaults to <brain>/rules and can be
 * moved in the project config (trinity-memory/project/config.json → "folders": { "rules": … }).
 *
 *   ---
 *   name: "UI-Tests"
 *   description: "Regeln für Playwright-UI-Tests."
 *   applies: ["uitests/**"]               (empty = everywhere)
 *   tags: ["Tests", "Frontend"]           free words to find and filter rule sets by
 *   send: {"claude":true,"copilot":false,"cursor":false}
 *   aiSources: true                       the AI copy keeps the rules' sources (default: it leaves them out)
 *   status: draft                         a draft, like every puzzle: no AI gets it until a person says yes (approve)
 *   adopt: ["claude"]                     the copy for Claude IS an existing file of the project (send.claude.path):
 *                                         Trinity replaces it once the rule set goes out, and keeps it from then on
 *   origin: "…"                           a key no field knows stays as it is (more)
 *   ---
 *   # UI-Tests
 *   Regeln für Playwright-UI-Tests.
 *   ## Must
 *   - Anmelden immer über loginUI().
 *     Why: Die Anmeldung ändert sich oft.
 *     Source: docs/tests.md:12            where the rule comes from: kept here, left out of the AI copy (aiSources)
 *   - [ ] Nie warten.                     an open rule of a draft: no AI gets it until decide() says yes
 *   ## Must not … ## How to write … ## How to comment …
 *   ## Good example   ```…```             one plain code block is the field good; anything more stays a section
 *   ## Bad example    ```…```
 *   ## Checks                             a section no field knows: kept as it is, at its place, sent to the AI too
 *   | Command | When | …
 *
 * A rule section that holds more than rules (a table, a sub-heading, a nested list) stays a section as it is too, and
 * so does text before the first section that is not the description: nothing in the file is lost when Trinity reads it
 * and writes it again (sections remember the part they follow: after). Nothing is cut either: validate() names every
 * field longer than MAX and every pattern that does not work, save() refuses them.
 *
 * Headings are written in the language of puzzle files (Puzzle-Regel „Sprache“, lib/puzzle-rules.js puzzleLang:
 * English unless the project keeps its work language) and read in any shipped language.
 * A draft (status: draft — the old tag "draft" and draft: true are read as it and written as it — or a rule "- [ ] …")
 * goes to no AI, also not into the part own-rules of lib/agent-files.js;
 * Brain › Regelwerke shows it with ja / nein (approve, decide). send missing in the file: a kern rule set goes where
 * the systems switched on in Einstellungen › Skills are, any other to none — a file nobody sent anywhere is never
 * sent by a timer (lib/ai-sync.js tick → placeAll). save() without send (a new rule set) takes the switched-on ones.
 * On save the rule set goes to every AI system its send names:
 *   Claude Code  .claude/rules/<id>.md                      paths:
 *   Copilot      .github/instructions/<id>.instructions.md  applyTo:
 *   Cursor       .cursor/rules/<id>.mdc                      globs:
 * Those files carry a marker; only files with the marker are ever overwritten or removed — and a file a rule set adopts
 * (adopt): a rule set taken over from .claude/rules/x.md names that file as its copy instead of writing a second one.
 * When Trinity sits in its own folder (hostDir ".."), send.<sys>.path may also lie in the start folder above
 * ("../.claude/rules/x.md"), and a copy inside Trinity's folder is not written while the start folder has the project's
 * own file at the same place: Claude would read both, lib/pointers.js could not point there (targets() names it: host).
 *
 * The kern's own rule sets (setup/core/SUITE.json, kind rules) go there only while their kern part is on, and one
 * with a need (secret-store: the project names where its keys live) only once the need is met; the AI copy then
 * carries the lines the need gives (forAi below, lib/core.js needLines). RULES.md itself never gets them.
 */

const ID = /^[a-z0-9][a-z0-9-]{0,63}$/;
const KINDS = ['must', 'mustNot', 'write', 'comment'];
// the known parts in the order they are written; a section follows one of them ('' = at the top, 'end' = after all)
const BLOCKS = [...KINDS, 'good', 'bad'];
const ANCHORS = ['', ...BLOCKS, 'end'];
const MARK = 'trinity:rules';
const GLOB = /^[\w.*?/{}[\],!@+-]{1,200}$/;
/** How long a field may be. Nothing is ever cut: validate() names what is longer, save() refuses it. */
const MAX = { name: 120, author: 120, when: 500, tag: 40, text: 2000, why: 2000, source: 300, description: 50000, example: 50000, title: 300, section: 50000 };
// the front matter Trinity reads into fields; any other key stays in the file as it is (more)
const FRONT = ['name', 'description', 'when', 'applies', 'tags', 'docs', 'conventions', 'version', 'author', 'status', 'send', 'aiSources', 'draft', 'adopt'];

const line = s => String(s ?? '').replace(/\s+/g, ' ').trim();
// a block of lines: without blank lines around it, inside as it is
const lines0 = s => String(s ?? '').replace(/\r\n/g, '\n').replace(/^(?:[ \t]*\n)+/, '').replace(/\s+$/, '');
// the description's first line: where only one line fits (a list, Cursor's front matter)
const brief = s => line(String(s ?? '').trim().split('\n')[0]).slice(0, 300);
const slash = s => s.split(path.sep).join('/');
const readJson = f => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return {}; } };

function dir(root) {
  const set = (readJson(paths(root).projectConfigFile).folders || {}).rules;
  return typeof set === 'string' && set.trim() ? path.resolve(root, set.trim()) : paths(root).rulesDir;
}

/** Heading text → kind, for every shipped language (docs and conventions: the parts Trinity writes from the front matter). */
function headingKinds() {
  const map = {};
  for (const dict of Object.values(TEXTS)) {
    for (const k of [...BLOCKS, 'docs', 'conventions']) { const h = dict[`rl.h.${k}`]; if (h) map[h.toLowerCase()] = k; }
  }
  return map;
}
/** The words of a rule's own lines ("Why:", "Source:") → field, for every shipped language. */
function partWords() {
  const map = {};
  for (const dict of Object.values(TEXTS)) for (const [k, f] of [['rl.why', 'why'], ['rl.source', 'source']]) if (dict[k]) map[dict[k].toLowerCase()] = f;
  return map;
}

// ── the AI systems: all three always listed; each rule set says per system on/off and where ──
const TARGETS = {
  claude:  id => `.claude/rules/${id}.md`,
  copilot: id => `.github/instructions/${id}.instructions.md`,
  cursor:  id => `.cursor/rules/${id}.mdc`,
};
const SYSTEMS = Object.keys(TARGETS);
const VERSION = /^[\w.-]{1,20}$/;

/** Systems switched on in Einstellungen › Skills: the default for a new rule set. */
function enabled(root) {
  let on = {};
  try { on = place.readSettings(root).systems || {}; } catch { on = { claude: true }; }
  return SYSTEMS.filter(k => on[k]);
}

/** A target path of an AI copy: inside the workbench, or inside the start folder above it (hostDir) → relative to root, or null. */
const targetRel = (root, rel) => {
  const want = slash(String(rel || '').trim()).replace(/^\.\//, '');
  if (!want) return '';
  const abs = path.resolve(root, want), host = paths(root).host;
  const inHost = path.relative(host, abs), inRoot = path.relative(root, abs);
  const ok = r => r && !r.startsWith('..') && !path.isAbsolute(r);
  return ok(inRoot) || ok(inHost) ? slash(inRoot) : null;
};
const safeRel = (root, rel) => {
  const want = slash(String(rel || '').trim()).replace(/^\.\//, '');
  if (!want) return '';
  const back = path.relative(root, path.resolve(root, want));
  return !back || back.startsWith('..') || path.isAbsolute(back) ? null : slash(back);
};

function cleanRule(r) {
  const out = { text: line(r?.text), why: line(r?.why) };
  const source = line(r?.source);
  if (source) out.source = source;
  if (r?.draft === true) out.draft = true;   // open: no AI gets it until decide() says yes
  return out;
}

/** Only well-formed content survives — the form is made right, nothing is cut (validate() names what is too long). */
function clean(rs, root = null) {
  const tags = [...new Set((Array.isArray(rs?.tags) ? rs.tags : String(rs?.tags || '').split(',')).map(x => line(x)).filter(Boolean))];
  // a draft written the old way (draft: true, or the tag "draft") becomes status: draft — the tag goes
  const legacy = rs?.draft === true || tags.some(g => g.toLowerCase() === 'draft');
  const rules = {};
  for (const k of KINDS) rules[k] = (Array.isArray(rs?.rules?.[k]) ? rs.rules[k] : []).map(cleanRule).filter(r => r.text);
  const applies = (Array.isArray(rs?.applies) ? rs.applies : String(rs?.applies || '').split(/[\n,]/)).map(g => line(g)).filter(Boolean);
  const id = String(rs?.id || '');
  const send = {};
  for (const k of SYSTEMS) {
    const v = rs?.send?.[k];
    const on = v === undefined ? (root ? enabled(root).includes(k) : k === 'claude') : !!(v && v.on !== false && (v.on || v.path || v === true));
    const p = typeof v?.path === 'string' && v.path.trim() ? slash(v.path.trim()) : '';
    send[k] = { on, path: p };
  }
  // sections no field knows: as they are; one without a heading can only stand at the top (it would run into the part above)
  const sections = (Array.isArray(rs?.sections) ? rs.sections : []).map(x => {
    const title = line(x?.title);
    return { title, text: lines0(x?.text), after: title ? (ANCHORS.includes(x?.after) ? x.after : 'end') : '' };
  }).filter(x => x.title || x.text);
  const more = {};
  if (rs?.more && typeof rs.more === 'object' && !Array.isArray(rs.more)) {
    for (const [k, v] of Object.entries(rs.more)) if (/^[A-Za-z][\w-]{0,40}$/.test(k) && !FRONT.includes(k) && v !== undefined && v !== null) more[k] = v;
  }
  return {
    id,
    name: line(rs?.name) || 'Regelwerk',
    // free text, also several paragraphs (e.g. what CLAUDE.md said about the project)
    description: String(rs?.description || '').replace(/\r\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim(),
    when: line(rs?.when),
    version: VERSION.test(line(rs?.version)) ? line(rs.version) : '1.0',
    author: line(rs?.author),
    applies: [...new Set(applies)],
    tags: tags.filter(g => g.toLowerCase() !== 'draft'),
    docs: require('./documentation').cleanRefs(rs?.docs),   // documentation that explains these rules further
    conventions: [...new Set((Array.isArray(rs?.conventions) ? rs.conventions : []).map(x => line(x)).filter(x => ID.test(x)))],   // to be kept along with these rules
    send,
    aiSources: rs?.aiSources === true,
    // the puzzle's state: 'draft' until a person says yes (status: draft, as for every puzzle)
    status: legacy ? 'draft' : line(rs?.status),
    // the systems whose copy is an existing file of the project (send.<sys>.path): replaced once the rule set goes out
    adopt: [...new Set((Array.isArray(rs?.adopt) ? rs.adopt : []).filter(k => SYSTEMS.includes(k)))],
    rules,
    good: String(rs?.good || '').replace(/\r\n/g, '\n').replace(/```/g, "'''").trimEnd(),
    bad: String(rs?.bad || '').replace(/\r\n/g, '\n').replace(/```/g, "'''").trimEnd(),
    sections,
    more,
  };
}

/**
 * What clean() keeps but a save refuses: fields longer than MAX → [{ field, kind?, n?, title?, len, max }]
 * (field: name author when description tag text why source good bad title section; n counts from 1).
 */
function tooLong(rs) {
  const out = [];
  const over = (len, max, what) => { if (len > max) out.push({ ...what, len, max }); };
  for (const f of ['name', 'author', 'when', 'description']) over(rs[f].length, MAX[f], { field: f });
  for (const g of rs.tags) over(g.length, MAX.tag, { field: 'tag', title: g.slice(0, 40) });
  for (const k of KINDS) rs.rules[k].forEach((r, i) => { for (const f of ['text', 'why', 'source']) over((r[f] || '').length, MAX[f], { field: f, kind: k, n: i + 1 }); });
  for (const f of ['good', 'bad']) over(rs[f].length, MAX.example, { field: f });
  for (const x of rs.sections) { over(x.title.length, MAX.title, { field: 'title', title: x.title.slice(0, 40) }); over(x.text.length, MAX.section, { field: 'section', title: x.title.slice(0, 40) }); }
  return out;
}

/** A refused save in words (lib/puzzles.js plan, the MCP): what is too long, which pattern does not work. */
function problem(t, v) {
  if (v.error === 'glob') return t('rl.err.glob', { globs: (v.globs || []).join(', ') });
  if (v.error === 'title') return t('rl.err.title', { title: v.title || '' });
  if (v.error !== 'long') return t('rl.err.' + v.error);
  const what = x => (x.kind ? `${t('rl.h.' + x.kind)} ${x.n}${x.field === 'text' ? '' : ' · ' + t('rl.' + x.field)}`
    : { name: t('ag.f.name'), author: t('rl.author'), when: t('rl.when'), description: t('ag.f.desc'), good: t('rl.h.good'), bad: t('rl.h.bad') }[x.field]
      || `${t(x.field === 'tag' ? 'rl.tags' : 'rl.section')} „${x.title}“`);
  return t('rl.err.long', { list: (v.long || []).map(x => t('rl.long.item', { what: what(x), len: x.len, max: x.max })).join(' · ') });
}

/** The body: the sections in the language of puzzle files (also the text every AI system gets, see forAi). */
function body(root, rs) {
  const t = puzzleT(root);
  // free sections the person added, each kept behind the block it was written after ('' = before the first one)
  const sectionsAfter = anchor => (rs.sections || []).filter(s => s.after === anchor)
    .map(s => `${s.title ? `## ${s.title}\n\n` : ''}${s.text ? `${s.text}\n\n` : ''}`).join('');
  let out = sectionsAfter('');
  for (const k of BLOCKS) {
    const items = KINDS.includes(k) ? rs.rules[k] : [];
    if (items.length) {
      out += `## ${t(`rl.h.${k}`)}\n\n`;
      for (const r of items) {
        const why = r.why ? `  ${t('rl.why')}: ${r.why}\n` : '';
        const src = r.source ? `  ${t('rl.source')}: ${r.source}\n` : '';
        out += `- ${r.draft ? '[ ] ' : ''}${r.text}\n${why}${src}`;
      }
      out += '\n';
    }
    if (['good', 'bad'].includes(k) && rs[k]) out += `## ${t(`rl.h.${k}`)}\n\n\`\`\`\n${rs[k]}\n\`\`\`\n\n`;
    out += sectionsAfter(k);
  }
  out += sectionsAfter('end');
  if ((rs.docs || []).length) {
    const docs = require('./uses').targets(root, { docs: rs.docs }).docs;
    if (docs.length) out += `## ${t('rl.h.docs')}\n\n` + require('./uses').docsPart(t, docs).split('\n').slice(1).join('\n') + '\n';
  }
  if ((rs.conventions || []).length) {
    const convs = require('./uses').targets(root, { conventions: rs.conventions }).conventions;
    if (convs.length) out += `## ${t('rl.h.conventions')}\n\n` + convs.map(c => `- ${c.name}: ${c.file}`).join('\n') + '\n\n';
  }
  return out;
}

function render(root, rs) {
  const send = Object.fromEntries(SYSTEMS.map(k => [k, rs.send[k].on ? (rs.send[k].path || true) : false]));
  const fm = ['---', `name: ${JSON.stringify(rs.name)}`, `description: ${JSON.stringify(rs.description)}`, `when: ${JSON.stringify(rs.when)}`,
    `applies: [${rs.applies.map(g => JSON.stringify(g)).join(', ')}]`, ...(rs.tags.length ? [`tags: ${JSON.stringify(rs.tags)}`] : []), ...(rs.docs.length ? [`docs: ${JSON.stringify(rs.docs)}`] : []), ...(rs.conventions.length ? [`conventions: ${JSON.stringify(rs.conventions)}`] : []), `version: ${JSON.stringify(rs.version)}`, `author: ${JSON.stringify(rs.author)}`,
    ...(rs.status ? [`status: ${/^[\w-]+$/.test(rs.status) ? rs.status : JSON.stringify(rs.status)}`] : []), `send: ${JSON.stringify(send)}`,
    ...(rs.aiSources ? ['aiSources: true'] : []), ...(rs.adopt.length ? [`adopt: ${JSON.stringify(rs.adopt)}`] : []),
    ...Object.entries(rs.more || {}).map(([k, v]) => `${k}: ${JSON.stringify(v)}`), '---', ''].join('\n');
  return `${fm}\n# ${rs.name}\n\n${rs.description ? rs.description + '\n\n' : ''}${body(root, rs)}`;
}

const unquote = v => { const m = /^(["'])(.*)\1$/.exec(v); return m ? m[2] : v; };
/** The front matter: JSON values as Trinity writes them; a plain value, [a, b] or a YAML list typed by hand count too. */
function frontMatter(src) {
  const m = /^---\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/.exec(src);
  if (!m) return { fm: {}, rest: src };
  const entries = [];
  for (const l of m[1].split(/\r?\n/)) {
    const kv = /^([A-Za-z][\w-]*):(?:[ \t]+(.*)|[ \t]*)$/.exec(l);
    if (kv) entries.push({ key: kv[1], value: (kv[2] || '').trim(), next: [] });
    else if (entries.length && l.trim()) entries[entries.length - 1].next.push(l);
  }
  const fm = {};
  for (const ent of entries) {
    if (ent.next.length) {
      fm[ent.key] = !ent.value && ent.next.every(l => /^[ \t]+-[ \t]/.test(l)) ? ent.next.map(l => unquote(l.replace(/^[ \t]+-[ \t]+/, '').trim()))
        : [ent.value, ...ent.next].join('\n');   // something else (a map typed by hand): kept as its text
      continue;
    }
    try { fm[ent.key] = JSON.parse(ent.value); }
    catch { fm[ent.key] = /^\[.*\]$/.test(ent.value) ? ent.value.slice(1, -1).split(',').map(x => unquote(x.trim())).filter(Boolean) : unquote(ent.value); }
  }
  return { fm, rest: src.slice(m[0].length) };
}

/** The body in parts: the text before the first "## " heading, then one part per heading (headings in code blocks are text). */
function chunks(rest) {
  const parts = [{ head: null, lines: [] }];
  let fence = '';
  for (const raw of rest.split(/\r?\n/)) {
    if (!fence) {
      const h = /^##[ \t]+(.+?)[ \t]*$/.exec(raw);
      if (h) { parts.push({ head: h[1].replace(/[ \t]+#+$/, ''), lines: [] }); continue; }
    }
    const f = /^[ \t]{0,3}(`{3,}|~{3,})(.*)$/.exec(raw);
    if (f) {
      if (!fence) fence = f[1];
      else if (f[1][0] === fence[0] && f[1].length >= fence.length && !f[2].trim()) fence = '';
    }
    parts[parts.length - 1].lines.push(raw);
  }
  return parts;
}

/**
 * A rule section → [{ text, why, source }], or null when it holds more than rules (a table, a sub-heading, a nested
 * list …): then it stays a section as it is. A wrapped line right below goes on with the line above.
 */
function readRules(lines, words) {
  const out = [];
  let last = null, field = '', blank = false;
  for (const l of lines) {
    if (!l.trim()) { blank = true; continue; }
    const item = /^[-*][ \t]+(\[ \][ \t]+)?(.+)$/.exec(l);
    if (item) { last = { text: item[2].trim(), why: '' }; if (item[1]) last.draft = true; out.push(last); field = 'text'; blank = false; continue; }
    const own = /^[ \t]+([^:\s][^:]{0,30}):(?:[ \t]+(.*)|[ \t]*)$/.exec(l);
    const f = own && words[own[1].trim().toLowerCase()];
    if (last && f && !blank && !last[f]) { last[f] = (own[2] || '').trim(); field = f; continue; }
    if (last && !own && !blank && /^[ \t]{2,}\S/.test(l) && !/^[ \t]+([-*+]|\d+[.)])[ \t]/.test(l)) { last[field] = `${last[field]} ${l.trim()}`; continue; }
    return null;
  }
  return out;
}

/** An example section → its code, when it is one plain code block (as Trinity writes it); else null (a section as it is). */
function readExample(lines) {
  const m = /^```[ \t]*\n([\s\S]*?)\n?```$/.exec(lines0(lines.join('\n')));
  if (!m || m[1].includes('```') || m[1].split('\n').some(l => /^[ \t]{0,3}~{3,}/.test(l))) return null;
  return m[1];
}

/**
 * A RULES.md → the rule set. base: the rule set as it was (lib/ai-sync.js, a copy merged by an AI) — where the file
 * leaves out send or status, base keeps them.
 */
function parse(root, id, src, { base = null } = {}) {
  const { fm, rest } = frontMatter(String(src ?? ''));
  const heads = headingKinds(), words = partWords();
  const rules = Object.fromEntries(KINDS.map(k => [k, []]));
  const sections = [];
  const ex = { good: '', bad: '' };
  let description = typeof fm.description === 'string' ? fm.description : '';
  const parts = chunks(rest);
  // before the first section: the title (# name, the name when the front matter has none) and the description;
  // anything else there stays at the top
  const pre = parts[0].lines.slice();
  const first = pre.findIndex(l => l.trim());
  const h1 = first >= 0 ? /^#[ \t]+(.+?)[ \t]*$/.exec(pre[first]) : null;
  if (h1) pre.splice(first, 1);
  const p = lines0(pre.join('\n')), d = description.trim();
  if (p && !d) description = p;
  else if (p && p.replace(/\s+/g, ' ') !== d.replace(/\s+/g, ' ')) {
    const extra = p.startsWith(d) ? lines0(p.slice(d.length)) : p;
    if (extra) sections.push({ title: '', text: extra, after: '' });
  }
  let last = '';
  const keep = c => sections.push({ title: c.head, text: lines0(c.lines.join('\n')), after: last });
  for (const c of parts.slice(1)) {
    const kind = heads[c.head.toLowerCase()];
    if (kind === 'docs' || kind === 'conventions') continue;   // written from the front matter
    if (KINDS.includes(kind)) {
      const list = readRules(c.lines, words);
      if (list) rules[kind].push(...list); else keep(c);
      last = kind;
    } else if (kind === 'good' || kind === 'bad') {
      const code = readExample(c.lines);
      if (code !== null && !ex[kind]) ex[kind] = code; else keep(c);
      last = kind;
    } else keep(c);
  }
  // no send in the file: a kern rule set goes where Trinity's own go (the systems switched on), any other to none — what
  // nobody sent anywhere is never sent by a timer (lib/ai-sync.js tick → placeAll)
  let send;
  if (fm.send && typeof fm.send === 'object') {
    send = {};
    for (const k of SYSTEMS.filter(k => fm.send[k] !== undefined)) send[k] = fm.send[k] === false ? { on: false, path: '' } : { on: !!fm.send[k], path: typeof fm.send[k] === 'string' ? fm.send[k] : '' };
  } else if (base) send = base.send;
  else if (!kernPart(id)) send = Object.fromEntries(SYSTEMS.map(k => [k, { on: false, path: '' }]));
  const status = fm.status !== undefined ? String(fm.status ?? '') : fm.draft === true ? 'draft' : base ? base.status : '';
  const more = Object.fromEntries(Object.entries(fm).filter(([k]) => !FRONT.includes(k)));
  return clean({ id, name: fm.name || (h1 ? h1[1] : ''), description, when: fm.when, version: String(fm.version ?? ''), author: fm.author, applies: fm.applies, tags: fm.tags, docs: fm.docs, conventions: fm.conventions,
    send, aiSources: fm.aiSources === true, status, adopt: fm.adopt, rules, good: ex.good, bad: ex.bad, sections, more }, root);
}

// ── where a rule set's own file lives: <rules>/<id>/RULES.md, or a path set in the project config ──
const cfgFile = root => paths(root).projectConfigFile;
const customPaths = root => { const p = readJson(cfgFile(root)).rulePaths; return p && typeof p === 'object' ? p : {}; };
const defaultFile = (root, id) => path.join(dir(root), id, 'RULES.md');
const fileOf = (root, id) => (customPaths(root)[id] ? path.resolve(root, customPaths(root)[id]) : defaultFile(root, id));

function setCustomPath(root, id, rel) {
  const cfg = readJson(cfgFile(root));
  const p = { ...(cfg.rulePaths || {}) };
  if (!rel || path.resolve(root, rel) === defaultFile(root, id)) delete p[id]; else p[id] = rel;
  if (Object.keys(p).length) cfg.rulePaths = p; else delete cfg.rulePaths;
  fs.mkdirSync(path.dirname(cfgFile(root)), { recursive: true });
  fs.writeFileSync(cfgFile(root), JSON.stringify(cfg, null, 2) + '\n', 'utf8');
  return cfgFile(root);
}

function list(root) {
  let ids = [];
  try { ids = fs.readdirSync(dir(root), { withFileTypes: true }).filter(e => e.isDirectory() && ID.test(e.name)).map(e => e.name); } catch { /* none */ }
  ids = [...new Set([...ids, ...Object.keys(customPaths(root)).filter(id => ID.test(id))])];
  return ids.map(id => { try { return parse(root, id, fs.readFileSync(fileOf(root, id), 'utf8')); } catch { return null; } })
    .filter(Boolean).sort((a, b) => a.name.localeCompare(b.name));
}

/** A kern rule set's part in SUITE.json, or null (the project's own rule sets have none). */
function kernPart(id) {
  try { return require('./core').suite().parts.find(p => p.kind === 'rules' && p.name === id) || null; } catch { return null; }
}

/**
 * The rule set as the AI gets it: without its open rules, without the rules' sources (unless aiSources: they say where a rule comes from, the
 * AI needs the rule), and a kern rule set with a need also carries what the need says about this project.
 */
function forAi(root, rs) {
  const have = new Set(rs.rules.must.map(r => r.text));
  const extra = require('./core').needLines(root, kernPart(rs.id)).filter(text => !have.has(text));
  const bare = r => { if (rs.aiSources || !r.source) return r; const { source, ...rest } = r; return rest; };
  // an open rule of a draft goes to no AI
  const rules = Object.fromEntries(KINDS.map(k => [k, rs.rules[k].filter(r => !r.draft).map(bare)]));
  if (extra.length) rules.must = [...rules.must, ...extra.map(text => ({ text, why: '' }))];
  return { ...rs, rules };
}

/**
 * R8: the patterns of an AI copy, as seen from the folder the copy lies in. applies are written from the start folder
 * (a pattern written from Trinity's folder, "../apps/**", is read as it means, lib/host-paths.js). A copy inside
 * Trinity's own folder (hostDir "..") gets them from there ("../apps/**"), so an AI started in that folder finds the
 * code; a copy in the start folder gets them as they are. The pointer in the start folder (lib/pointers.js) takes them
 * back with hostFront(). Patterns outside the start folder are left out.
 */
function copyGlobs(root, rs, inRoot = true) {
  const H = require('./host-paths');
  const host = [...new Set((rs.applies || []).map(g => H.hostGlob(root, g)).filter(Boolean))];
  return (inRoot && paths(root).inFolder ? host.map(g => H.rootGlob(root, g)) : host).filter(g => GLOB.test(g));
}

/**
 * The front matter of a rule set's copy inside Trinity's folder, for its pointer in the start folder: every pattern
 * (Claude paths:, Copilot applyTo:, Cursor globs:) as seen from the start folder again ("../apps/**" → "apps/**").
 */
function hostFront(root, front) {
  if (!paths(root).inFolder) return front;
  const H = require('./host-paths');
  const back = list => [...new Set(list.map(g => H.hostGlob(root, g)).filter(Boolean))];
  const unq = s => { try { return JSON.parse(s); } catch { return s.replace(/^["']|["']$/g, ''); } };
  let inPaths = false;
  const out = [];
  for (const l of String(front).split('\n')) {
    const item = /^(\s+-\s+)(.+)$/.exec(l);
    if (inPaths && item) { const g = back([unq(item[2].trim())])[0]; if (g) out.push(item[1] + JSON.stringify(g)); continue; }
    inPaths = /^paths:\s*$/.test(l);
    const ap = /^applyTo:\s*(.+)$/.exec(l), gl = /^globs:\s*(.*)$/.exec(l);
    // a list that would come out empty stays as it was: an empty one would mean "everywhere"
    const was = ap ? String(unq(ap[1].trim())).split(',').map(x => x.trim()).filter(Boolean) : gl ? gl[1].split(',').map(x => x.trim()).filter(Boolean) : [];
    const now = back(was);
    if (ap && now.length) out.push(`applyTo: ${JSON.stringify(now.join(','))}`);
    else if (gl && now.length) out.push(`globs: ${now.join(',')}`);
    else out.push(l);
  }
  return out.join('\n');
}

function targetText(root, sys, rs0) {
  const rs = forAi(root, rs0);
  // a copy in the start folder above Trinity's (adopt) names the source from there
  const inRoot = !path.relative(root, path.resolve(root, targetPath(rs, sys))).startsWith('..');
  const from = slash(path.relative(inRoot ? root : paths(root).host, fileOf(root, rs.id)));
  const text = `<!-- ${MARK} ${rs.id} — written by Trinity from ${from}; edit it there -->\n\n# ${rs.name}\n\n${rs.description ? rs.description + '\n\n' : ''}${body(root, rs)}`;
  // only patterns that work go into an AI's front matter (validate() refuses the others on save), seen from the copy's folder
  const globs = copyGlobs(root, rs, inRoot);
  if (sys === 'claude') return (globs.length ? `---\npaths:\n${globs.map(g => `  - ${JSON.stringify(g)}`).join('\n')}\n---\n` : '') + text;
  if (sys === 'copilot') return `---\napplyTo: ${JSON.stringify(globs.length ? globs.join(',') : '**')}\n---\n` + text;
  if (sys !== 'cursor') return text;   // T-C3RC: an AI added as an entry
  return `---\ndescription: ${JSON.stringify(brief(rs.description) || rs.name)}\nglobs: ${globs.join(',')}\nalwaysApply: ${globs.length ? 'false' : 'true'}\n---\n` + text;
}

const ours = f => { try { return fs.readFileSync(f, 'utf8').includes(`<!-- ${MARK} `); } catch { return false; } };
const targetPath = (rs, sys) => rs.send[sys].path || TARGETS[sys](rs.id);
const pointer = f => { try { return fs.readFileSync(f, 'utf8').includes('<!-- trinity:zeiger'); } catch { return false; } };
/** May the copy for sys be written to file? A new file, one of ours, a pointer of lib/pointers.js, or the file it adopts. */
const mayWrite = (rs, sys, file) => !fs.existsSync(file) || ours(file) || pointer(file) || (rs.adopt || []).includes(sys);

/**
 * Trinity in its own folder: the project's own file in the start folder at the place a copy inside Trinity's folder
 * would be mirrored to (not a pointer, not ours) → its path relative to root ('../.claude/rules/x.md'), else ''.
 * Such a copy is not written: Claude would read the project's file and the copy, lib/pointers.js could not point there.
 */
function hostOwn(root, rs, sys) {
  const p = paths(root);
  if (!p.inFolder) return '';
  const rel = path.relative(root, path.resolve(root, targetPath(rs, sys)));
  if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) return '';
  const f = path.join(p.host, rel);
  return fs.existsSync(f) && !ours(f) && !pointer(f) ? slash(path.relative(root, f)) : '';
}

/** Is the rule set there? The project's own always; a kern one while its part is on (lib/areas.js counts it so). */
function kernAllowed(root, id) {
  const K = require('./core');
  return !kernPart(id) || (K.ready(root) && K.isOn(root, 'rules:' + id));
}

/** Does it go to the AI? As kernAllowed, and a kern rule set with a need only once the need is met. */
function toAi(root, id) {
  return kernAllowed(root, id) && require('./core').needsMet(root, kernPart(id));
}

/** A draft: status draft (clean() turns the old tag "draft" and draft: true into it; the tag is checked for raw input too). */
const isDraft = rs => rs.status === 'draft' || (rs.tags || []).some(g => g.toLowerCase() === 'draft');

/** Does the rule set go out at all? Not a draft, and toAi. Each system then as its send says (sends). */
function live(root, rs) {
  return !isDraft(rs) && toAi(root, rs.id);
}
const sends = (root, rs, sys) => rs.send[sys].on && live(root, rs);

/** A copy that comes back from an AI (lib/ai-sync.js): without the lines its need added, so RULES.md never keeps them. */
function fromAi(root, rs) {
  const extra = new Set(require('./core').needLines(root, kernPart(rs.id)));
  return extra.size ? { ...rs, rules: { ...rs.rules, must: rs.rules.must.filter(r => !extra.has(r.text)) } } : rs;
}

/** Deploy core rules like saved rules; preserve unowned files. */
function syncKern(root, { dry = false } = {}) {
  const changed = [];
  const core = new Set(require('./core').suite().parts.filter(p => p.kind === 'rules').map(p => p.name));
  for (const rs of list(root).filter(r => core.has(r.id))) for (const sys of SYSTEMS) {
    const file = path.join(root, targetPath(rs, sys));
    const want = sends(root, rs, sys);
    if (!want) { if (ours(file)) { if (!dry) { fs.unlinkSync(file); require('./ai-sync').forgetBase(root, file); } changed.push(file); } continue; }
    if (!mayWrite(rs, sys, file) || hostOwn(root, rs, sys)) continue;
    const text = targetText(root, sys, rs);
    if (fs.existsSync(file) && fs.readFileSync(file, 'utf8') === text) continue;
    if (!dry && !writeTarget(root, file, text)) continue;
    changed.push(file);
  }
  // the base of the copies (ai-sync-base.json) changed with them and goes into the same commit
  if (!dry && changed.length) changed.push(...require('./ai-sync').baseFiles(root));
  return changed;
}

/**
 * T-C3RC: one copy at an AI. Not when the AI changed it since Trinity wrote it (lib/ai-sync.js merges it with an AI);
 * what is written is remembered as the base of the next sync. → written (or already so)
 */
function writeTarget(root, file, text) {
  const sync = require('./ai-sync');
  if (sync.hold(root, 'regelwerke', file, text)) return false;
  let cur = null; try { cur = fs.readFileSync(file, 'utf8'); } catch { /* new */ }
  if (cur !== text) { fs.mkdirSync(path.join(file, '..'), { recursive: true }); fs.writeFileSync(file, text, 'utf-8'); }
  sync.wrote(root, file, text);
  return true;
}

/**
 * Trinity in its own folder: the pointers in the start folder above follow the copies (lib/pointers.js), a renamed rule
 * set gets its pointer and the old one goes. → the files touched (the pointers and .zeiger.json), [] otherwise.
 * 2026-11-26, Thomas: after renaming a rule set the start folder kept the old pointer and had none for the new name.
 */
function pointersAbove(root) {
  try {
    if (!paths(root).inFolder || !require('./core').ready(root)) return [];
    return [...(require('./pointers').apply(root).touched || []), path.join(root, '.zeiger.json')];
  } catch { return []; }
}

/** T-C3RC: every rule set to every AI it goes to (an AI switched on, an AI added) → { touched, held } */
function placeAll(root) {
  const touched = [], held = [];
  for (const rs of list(root)) for (const sys of SYSTEMS) {
    if (!sends(root, rs, sys)) continue;
    const f = path.join(root, targetPath(rs, sys)), text = targetText(root, sys, rs);
    if (!mayWrite(rs, sys, f) || hostOwn(root, rs, sys)) continue;
    let cur = null; try { cur = fs.readFileSync(f, 'utf8'); } catch { /* new */ }
    if (cur === text) { require('./ai-sync').wrote(root, f, text); continue; }
    if (writeTarget(root, f, text)) touched.push(f); else held.push(slash(path.relative(root, f)));
  }
  if (touched.length) touched.push(...require('./ai-sync').baseFiles(root));
  return { touched, held };
}

/** Every system: on or off for this rule set, its path, the default path, whether it adopts its file, a blocking host file. */
function targets(root, rs) {
  // host: the project's own file in the start folder that keeps a copy inside Trinity's folder from being written (adopt it)
  return SYSTEMS.map(sys => ({ system: sys, on: rs.send[sys].on, path: targetPath(rs, sys), standard: TARGETS[sys](rs.id || 'name'), enabled: enabled(root).includes(sys), live: !isDraft(rs),
    adopt: (rs.adopt || []).includes(sys), host: rs.id ? hostOwn(root, rs, sys) : '' }));
}

/** Who uses a rule set: agents (uses-rules), skills (project skill settings) and modules. */
function usedBy(root, id) {
  const out = [];
  try {
    const { loadAgentFile } = require('./agents');
    for (const a of require('./workflows').agents(root)) {
      const meta = loadAgentFile(path.join(root, a.file)).meta;
      if ((Array.isArray(meta['uses-rules']) ? meta['uses-rules'] : []).includes(id)) out.push({ kind: 'agent', name: a.name });
    }
  } catch { /* none */ }
  try {
    const cfg = require('./skills').readConfig(root);
    for (const [sid, v] of Object.entries(cfg.skills || {})) if ((v.rules || []).includes(id)) out.push({ kind: 'skill', name: sid });
  } catch { /* none */ }
  try {
    for (const mid of require('./modules').usingRule(root, id)) out.push({ kind: 'module', name: mid });
  } catch { /* none */ }
  try { out.push(...require('./references').extra(root, 'rule', id)); } catch { /* none */ }
  return out;
}

function one(root, id) {
  const rs = list(root).find(r => r.id === id);
  if (!rs) return { ok: false, error: 'missing' };
  return { ok: true, ...rs, file: slash(path.relative(root, fileOf(root, id))), abs: slash(fileOf(root, id)), standardFile: slash(path.relative(root, defaultFile(root, id))),
    targets: targets(root, rs), usedBy: usedBy(root, id), text: render(root, rs), open: openRules(rs), live: live(root, rs) };
}

function gitUser(root) {
  try { return require('node:child_process').execFileSync('git', ['config', 'user.name'], { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim(); } catch { return ''; }
}

/**
 * Can this (cleaned) rule set be saved? { error } (rl.err.<error>; long: + long [what tooLong() names], glob: + globs,
 * title: + title — problem() says it in words) or { custom, file }: its own path ('' = the standard place) and the
 * file it is written to. save() asks the same.
 */
function validate(root, rs, input, was = null) {
  if (!ID.test(rs.id)) return { error: 'id' };
  if (was !== rs.id && list(root).some(r => r.id === rs.id)) return { error: 'exists' };
  const long = tooLong(rs);
  if (long.length) return { error: 'long', long };
  const globs = rs.applies.filter(g => !GLOB.test(g));
  if (globs.length) return { error: 'glob', globs };
  // a section named like a part Trinity writes from the front matter would be taken for it when read again
  const heads = headingKinds();
  const taken = rs.sections.find(x => ['docs', 'conventions'].includes(heads[x.title.toLowerCase()]));
  if (taken) return { error: 'title', title: taken.title };
  const custom = input?.file !== undefined ? safeRel(root, input.file) : (customPaths(root)[was || rs.id] || '');   // '' = the standard place
  if (custom === null) return { error: 'outside' };
  if (custom && !/\.md$/i.test(custom)) return { error: 'type' };
  for (const k of SYSTEMS) if (rs.send[k].path && targetRel(root, rs.send[k].path) === null) return { error: 'outside' };
  return { custom, file: custom ? path.resolve(root, custom) : defaultFile(root, rs.id) };
}

function save(root, input, { commit = false, was = null, message = '' } = {}) {
  const rs = clean(input, root);
  const v = validate(root, rs, input, was);
  if (v.error) return { ok: false, ...v };
  const custom = v.custom;
  const before = was ? list(root).find(r => r.id === was) : null;
  if (!rs.author) rs.author = before?.author || gitUser(root);
  const touched = [];

  // the old file goes when the rule set moved or got another name
  const oldFile = was ? fileOf(root, was) : null;
  const newFile = v.file;
  if (oldFile && path.resolve(oldFile) !== path.resolve(newFile) && fs.existsSync(oldFile)) {
    if (path.resolve(path.dirname(oldFile)) === path.resolve(path.join(dir(root), was))) fs.rmSync(path.dirname(oldFile), { recursive: true, force: true });
    else fs.unlinkSync(oldFile);
    touched.push(oldFile);
  }
  if (was && was !== rs.id) touched.push(setCustomPath(root, was, ''));
  touched.push(setCustomPath(root, rs.id, custom));
  fs.mkdirSync(path.dirname(newFile), { recursive: true });
  fs.writeFileSync(newFile, render(root, rs), 'utf8');
  touched.push(newFile);

  // the AI systems: write where on, take ours away where off or moved
  const skipped = [];
  for (const sys of SYSTEMS) {
    const now = path.join(root, targetPath(rs, sys));
    const old = before ? path.join(root, targetPath(before, sys)) : null;
    if (old && (path.resolve(old) !== path.resolve(now) || !sends(root, rs, sys)) && ours(old)) { fs.unlinkSync(old); require('./ai-sync').forgetBase(root, old); touched.push(old); }
    if (!sends(root, rs, sys)) continue;
    if (!mayWrite(rs, sys, now)) { skipped.push(slash(path.relative(root, now))); continue; }   // someone's own file
    const own = hostOwn(root, rs, sys);
    if (own) { skipped.push(own); continue; }   // the project's own file in the start folder: no second copy
    if (!writeTarget(root, now, targetText(root, sys, rs))) { skipped.push(slash(path.relative(root, now))); continue; }
    touched.push(now);
  }
  // the copy in the files without a rules folder (Windsurf, AGENTS.md …)
  try { touched.push(...require('./agent-files').syncRules(root)); } catch { /* none */ }
  // writeTarget remembered what it wrote in ai-sync-base.json: that goes into the same commit, or it stays open
  touched.push(...require('./ai-sync').baseFiles(root), ...pointersAbove(root));
  const r = flows.saved(root, commit, touched.filter((x, i, a) => a.indexOf(x) === i), 'trinity: ' + (message || require('./i18n').commitMsg(root, 'rule', { name: rs.name })), false);
  return { ok: true, rules: one(root, rs.id), skipped, touched: [...new Set(touched)], committed: !!r.committed, error: r.error || null };
}

function remove(root, id, { commit = false, message = '' } = {}) {
  if (!ID.test(String(id || ''))) return { ok: false, error: 'id' };
  const rs = list(root).find(r => r.id === id);
  const touched = [];
  const file = fileOf(root, id);
  if (fs.existsSync(file)) {
    if (path.resolve(path.dirname(file)) === path.resolve(path.join(dir(root), id))) fs.rmSync(path.dirname(file), { recursive: true, force: true });
    else fs.unlinkSync(file);
    touched.push(file);
  }
  if (customPaths(root)[id]) touched.push(setCustomPath(root, id, ''));
  for (const sys of SYSTEMS) {
    const f = path.join(root, rs ? targetPath(rs, sys) : TARGETS[sys](id));
    if (ours(f)) { fs.unlinkSync(f); touched.push(f, ...require('./ai-sync').forgetBase(root, f)); }
  }
  try { touched.push(...require('./agent-files').syncRules(root)); } catch { /* none */ }
  if (touched.length) touched.push(...pointersAbove(root));
  // out of the pick lists of agents, skills, roles and modules
  try { if (touched.length) touched.push(...require('./references').unlink(root, 'rule', id)); } catch { /* the deletion stands */ }
  const r = touched.length ? flows.saved(root, commit, touched, 'trinity: ' + (message || require('./i18n').commitMsg(root, 'rule.removed', { id })), false) : {};
  return { ok: true, removed: touched.length > 0, committed: !!r.committed, error: r.error || null };
}

// ── a draft: the whole rule set (approve) or its open rules (decide), ja / nein in Brain › Regelwerke ──

/** The open rules ("- [ ] …") in file order: [{ n, kind, i, text, source }]. */
function openRules(rs) {
  const out = [];
  for (const k of KINDS) rs.rules[k].forEach((r, i) => { if (r.draft) out.push({ n: out.length, kind: k, i, text: r.text, source: r.source || '' }); });
  return out;
}

/** One open rule decided (n as openRules counts): yes → it is a rule and goes to the AIs, no → it goes. all: every open one. */
function decide(root, id, n, yes, { commit = false, all = false } = {}) {
  const rs = list(root).find(r => r.id === id);
  if (!rs) return { ok: false, error: 'missing' };
  let k = -1, hit = 0;
  const rules = {};
  for (const kind of KINDS) {
    rules[kind] = rs.rules[kind].flatMap(r => {
      if (!r.draft) return [r];
      k++;
      if (!all && k !== Number(n)) return [r];
      hit++;
      if (!yes) return [];
      const { draft, ...rule } = r;
      return [rule];
    });
  }
  if (!hit) return { ok: false, error: 'open' };
  const next = { ...rs, rules };
  const left = openRules(next).length;
  const r = save(root, next, { was: id, commit, message: require('./i18n').commitMsg(root, 'rule.decide', { name: rs.name, n: left }) });
  return r.ok ? { ...r, open: left } : r;
}

/** A draft rule set decided: yes → it applies and goes to the AIs its send names, no → it is deleted (git keeps it). */
function approve(root, id, yes, { commit = false } = {}) {
  const rs = list(root).find(r => r.id === id);
  if (!rs) return { ok: false, error: 'missing' };
  if (!isDraft(rs)) return { ok: false, error: 'draft' };
  const name = rs.name;
  if (!yes) return { ...remove(root, id, { commit, message: require('./i18n').commitMsg(root, 'rule.dropped', { name }) }), dropped: true };
  // yes: the line status: draft goes
  return save(root, { ...rs, status: '' }, { was: id, commit, message: require('./i18n').commitMsg(root, 'rule.approved', { name }) });
}

// ── Vorlagen: a rule set to start from — name, description, where it applies, rules per kind ──

/** Offered until the project saves a template of the same id (other languages: builtins.ruleTemplate). */
const BUILT_IN = [{ id: 'code-stil', name: 'Code style', description: 'What code looks like here and how it is commented.', applies: [],
  rules: {
    must: [{ text: 'A function does one thing and is named after what it does.', why: '' }],
    mustNot: [{ text: 'Do not commit commented-out code.', why: 'Git knows the old version.' }],
    write: [{ text: 'Telling names, abbreviations only if everyone here knows them.', why: '' }],
    comment: [{ text: 'Comments explain the why, not the what.', why: '' }],
  } }];
const templatesDir = root => path.join(paths(root).templatesDir, 'rules');

function templates(root) {
  let files = [];
  try { files = fs.readdirSync(templatesDir(root)).filter(f => f.endsWith('.md') && ID.test(f.slice(0, -3))); } catch { /* none yet */ }
  const own = files.map(f => ({ ...parse(root, f.slice(0, -3), fs.readFileSync(path.join(templatesDir(root), f), 'utf8')), file: slash(path.relative(root, path.join(templatesDir(root), f))) }));
  const b = require('./builtins');
  const builtIn = BUILT_IN.map(x => clean(b.ruleTemplate(x, b.langOf(root)), root)).filter(x => !own.some(o => o.id === x.id)).map(x => ({ ...x, builtIn: true, file: '' }));
  return [...own, ...builtIn].sort((a, c) => a.name.localeCompare(c.name));
}

function saveTemplate(root, input, { commit = false, was = null } = {}) {
  if (!line(input?.name)) return { ok: false, error: 'name' };
  const id = was || flows.toTaskSlug(line(input.name)).slice(0, 60);
  if (!ID.test(id)) return { ok: false, error: 'id' };
  const file = path.join(templatesDir(root), id + '.md');
  if (!was && fs.existsSync(file)) return { ok: false, error: 'exists' };
  const rs = clean({ ...input, id, author: '', docs: [], conventions: [] }, root);
  const long = tooLong(rs);
  if (long.length) return { ok: false, error: 'long', long };
  fs.mkdirSync(path.join(file, '..'), { recursive: true });
  fs.writeFileSync(file, render(root, rs), 'utf8');
  const r = flows.saved(root, commit, [file], 'trinity: ' + require('./i18n').commitMsg(root, 'rule.tpl', { name: rs.name }), false);
  return { ok: true, template: templates(root).find(x => x.id === id), committed: !!r.committed, error: r.error || null };
}

function removeTemplate(root, id, { commit = false } = {}) {
  const file = path.join(templatesDir(root), id + '.md');
  if (!ID.test(String(id || '')) || !fs.existsSync(file)) return { ok: false, error: 'missing' };
  fs.rmSync(file, { force: true });
  const r = flows.saved(root, commit, [file], 'trinity: ' + require('./i18n').commitMsg(root, 'rule.tpl.removed', { name: id }), false);
  return { ok: true, committed: !!r.committed, error: r.error || null };
}

// ── the folder: moved with its rule sets (git mv), the project config remembers it ──

/** Where the folder would go and what would move — '' error or why not (outside, exists). setDir() asks the same. */
function planDir(root, want) {
  const relWant = String(want || '').trim().replace(/\\/g, '/').replace(/\/+$/, '');
  const to = relWant ? path.resolve(root, relWant) : path.join(paths(root).brainDir, 'rules');
  const back = path.relative(root, to), inHost = path.relative(paths(root).host, to);
  if (!back || !inHost || inHost.startsWith('..') || path.isAbsolute(inHost)) return { error: 'outside' };
  const from = dir(root);
  const custom = customPaths(root);
  let ids = [];
  if (path.resolve(from) !== path.resolve(to)) {
    try { ids = fs.readdirSync(from, { withFileTypes: true }).filter(e => e.isDirectory() && ID.test(e.name) && !custom[e.name]).map(e => e.name); } catch { /* nothing yet */ }
    if (ids.some(id => fs.existsSync(path.join(to, id)))) return { error: 'exists' };
  }
  return { error: '', from, to, dir: slash(back), ids };
}

function setDir(root, want, { commit = false } = {}) {
  const p = planDir(root, want);
  if (p.error) return { ok: false, error: p.error };
  const touched = [];
  const { execFileSync } = require('node:child_process');
  for (const id of p.ids) {
    const a = path.join(p.from, id), b = path.join(p.to, id);
    fs.mkdirSync(path.dirname(b), { recursive: true });
    try { execFileSync('git', ['mv', slash(path.relative(root, a)), slash(path.relative(root, b))], { cwd: root, stdio: 'ignore' }); } catch { fs.renameSync(a, b); }
    touched.push(a, b);
  }
  try { if (p.ids.length && !fs.readdirSync(p.from).length) fs.rmdirSync(p.from); } catch { /* keep */ }
  const cfg = readJson(cfgFile(root));
  const folders = { ...(cfg.folders || {}) };
  if (path.resolve(p.to) === path.resolve(paths(root).brainDir, 'rules')) delete folders.rules; else folders.rules = p.dir;
  if (Object.keys(folders).length) cfg.folders = folders; else delete cfg.folders;
  fs.mkdirSync(path.dirname(cfgFile(root)), { recursive: true });
  fs.writeFileSync(cfgFile(root), JSON.stringify(cfg, null, 2) + '\n', 'utf8');
  touched.push(cfgFile(root));
  // the AI systems' copies name the file they come from: the moved ones are written again
  for (const rs of list(root).filter(x => p.ids.includes(x.id))) {
    for (const sys of SYSTEMS) {
      const f = path.join(root, targetPath(rs, sys));
      if (sends(root, rs, sys) && ours(f) && writeTarget(root, f, targetText(root, sys, rs))) touched.push(f);
    }
  }
  // every "Nutzt" part names the paths: the modules that keep one follow
  try { touched.push(...require('./modules').refreshUses(root, require('./modules').tree(root).map(m => m.id))); } catch { /* no modules */ }
  touched.push(...require('./ai-sync').baseFiles(root));
  const r = flows.saved(root, commit, [...new Set(touched)], 'trinity: ' + require('./i18n').commitMsg(root, 'rule.dir', { dir: p.dir }), false);
  return { ok: true, dir: p.dir, moved: p.ids, committed: !!r.committed, error: r.error || null };
}

module.exports = { hostOwn, TARGETS, MARK, MAX, copyGlobs, hostFront, targetText, targetPath, ours, placeAll, forAi, fromAi, list, one, setCustomPath, validate, tooLong, problem, save, remove, clean, parse, render, body, targets, usedBy, dir, fileOf, templates, saveTemplate, removeTemplate, planDir, setDir, openRules, decide, approve, live, isDraft, enabled, KINDS, BLOCKS, SYSTEMS, kernAllowed, toAi, syncKern };
