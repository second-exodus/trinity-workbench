'use strict';

const fs   = require('node:fs');
const path = require('node:path');

/**
 * Links in a module card's text (MODULE.md). Two ways of pointing live in one card: the head field `docs:` names
 * documents from Trinity's folder (trinity-memory/docs/…, documentation.refOf), a link in the text counts from the
 * card's own folder ([Sync](../../../docs/sync.md)). Moving a card one level down kept `docs:` right and broke every
 * text link, and nothing said so (Mnemorya, 2026-11-24).
 *
 *   links(text)                    the relative links of a Markdown text: [{ target, line, at, len }] — inline links
 *                                  and images, reference definitions ([x]: path); not in code (``` blocks, `spans`),
 *                                  not with a scheme (https:, mailto:), not absolute (/x), not an anchor alone (#x)
 *   broken(root, { ids })          the links that lead nowhere, per card: [{ id, file, broken: [{ target, line, fix }] }];
 *                                  fix: the same link one or more levels up or down when exactly that exists (the card
 *                                  moved), else ''
 *   rewrite(text, fromDir, toDir)  every link that leads somewhere from fromDir leads to the same file from toDir:
 *                                  { text, changed }
 *   repair(root, { ids })          write the fixes broken() found: → [{ id, file, fixed: [{ target, to }] }]
 *   move(root, id, to, { commit }) move a module with its sub-modules to another place (new parent and / or folder
 *                                  name): the links in every .md file of it are rewritten, other cards' „Abhängigkeiten“
 *                                  follow the new id, Trinity's part is renewed, the registries follow. Skills and
 *                                  agents that link the old id are named (refs), not changed.
 *
 * Docs: docs/module.md › Links in einer Karte.
 */

const FILE = 'MODULE.md';
const slash = p => p.split(path.sep).join(path.posix.sep);
const SCHEME = /^[a-z][a-z0-9+.-]*:/i;
const UP = 3;   // how many levels a fix may go up or down

/** Code blocks and code spans as blanks of the same length, so positions stay. */
function blankCode(text) {
  const blank = s => s.replace(/[^\n]/g, ' ');
  return text
    .replace(/^(```|~~~)[^\n]*\n[\s\S]*?^\1[^\n]*$/gm, blank)
    .replace(/`[^`\n]+`/g, blank);
}

/** The part of a link target that names a file: without <>, title, #anchor, ?query; '' when it is no relative file link. */
function fileOf(raw) {
  let t = String(raw || '').trim();
  if (t.startsWith('<')) t = t.slice(1, t.indexOf('>') > 0 ? t.indexOf('>') : undefined);
  else t = t.split(/\s+/)[0];
  if (!t || t.startsWith('#') || t.startsWith('/') || SCHEME.test(t)) return '';
  const file = t.split(/[?#]/)[0];
  try { return decodeURI(file); } catch { return file; }
}

function links(text) {
  const src = String(text || '');
  const code = blankCode(src);
  const out = [];
  const lineAt = i => src.slice(0, i).split('\n').length;
  // [text](target …) and ![alt](target …); the text may hold brackets one level deep
  for (const m of code.matchAll(/!?\[(?:[^\[\]]|\[[^\]]*\])*\]\(([^)\s]+|<[^>]+>)(?:\s+"[^"]*")?\)/g)) {
    const raw = m[1], at = m.index + m[0].lastIndexOf('(' + raw) + 1;
    const target = fileOf(raw);
    if (target) out.push({ target, raw: src.slice(at, at + raw.length), line: lineAt(m.index), at, len: raw.length });
  }
  // [x]: target
  for (const m of code.matchAll(/^ {0,3}\[[^\]]+\]:[ \t]*(\S+)/gm)) {
    const raw = m[1], at = m.index + m[0].length - raw.length;
    const target = fileOf(raw);
    if (target) out.push({ target, raw: src.slice(at, at + raw.length), line: lineAt(m.index), at, len: raw.length });
  }
  return out.sort((a, b) => a.at - b.at);
}

const exists = (dir, target) => { try { return fs.existsSync(path.resolve(dir, target)); } catch { return false; } };

/** A broken link's fix: the same target one or more levels up or down, when exactly one of the nearest exists. */
function fixOf(dir, target) {
  const lead = (target.match(/^(\.\.\/)*/) || [''])[0];
  const rest = target.slice(lead.length);
  const n = lead.length / 3;
  for (let d = 1; d <= UP; d++) {
    const tries = [n + d, n - d].filter(k => k >= 0).map(k => '../'.repeat(k) + rest).filter(t => t && exists(dir, t));
    if (tries.length === 1) return tries[0];
    if (tries.length > 1) return '';
  }
  return '';
}

/** The links of one text that lead nowhere from dir. */
function brokenIn(text, dir) {
  return links(text).filter(l => !exists(dir, l.target)).map(l => ({ target: l.target, line: l.line, fix: fixOf(dir, l.target) }));
}

/** Every module card (or these and their sub-modules) with its broken links. */
function broken(root, { ids = null } = {}) {
  const M = require('./modules');
  const all = [];
  const walk = list => { for (const m of list) { all.push(m.id); walk(m.subs); } };
  walk(M.tree(root));
  const want = ids ? all.filter(id => ids.some(x => id === x || id.startsWith(x + '/'))) : all;
  const out = [];
  for (const id of want) {
    const file = path.join(M.folderOf(root, id), FILE);
    let text;
    try { text = fs.readFileSync(file, 'utf8'); } catch { continue; }
    const b = brokenIn(text, path.dirname(file));
    if (b.length) out.push({ id, file: slash(path.relative(root, file)), broken: b });
  }
  return out;
}

/** Replace links by position: [{ at, len, to }] (from the end, so positions stay). */
function replaceAt(text, edits) {
  let out = text;
  for (const e of [...edits].sort((a, b) => b.at - a.at)) out = out.slice(0, e.at) + e.to + out.slice(e.at + e.len);
  return out;
}

/** The link's raw text with its file part replaced (keeps <>, #anchor and ?query). */
function withFile(raw, file, to) {
  const enc = /\s/.test(to) && !raw.startsWith('<') ? to.replace(/ /g, '%20') : to;
  const i = raw.indexOf(file) >= 0 ? raw.indexOf(file) : raw.indexOf(encodeURI(file));
  if (i < 0) return raw;
  const len = raw.indexOf(file) >= 0 ? file.length : encodeURI(file).length;
  return raw.slice(0, i) + enc + raw.slice(i + len);
}

function rewrite(text, fromDir, toDir) {
  const edits = [];
  for (const l of links(text)) {
    if (!exists(fromDir, l.target)) continue;   // broken before: left as it is (broken() says so)
    const to = slash(path.relative(toDir, path.resolve(fromDir, l.target))) || '.';
    if (to === l.target) continue;
    edits.push({ at: l.at, len: l.len, to: withFile(l.raw, l.target, to) });
  }
  return { text: edits.length ? replaceAt(text, edits) : text, changed: edits.length };
}

/** Write the fixes broken() found (only links with a fix). */
function repair(root, { ids = null } = {}) {
  const out = [];
  for (const card of broken(root, { ids })) {
    const abs = path.join(root, card.file);
    const text = fs.readFileSync(abs, 'utf8');
    const edits = [], fixed = [];
    for (const l of links(text)) {
      const b = card.broken.find(x => x.target === l.target && x.fix);
      if (!b) continue;
      edits.push({ at: l.at, len: l.len, to: withFile(l.raw, l.target, b.fix) });
      fixed.push({ target: l.target, to: b.fix });
    }
    if (!edits.length) continue;
    fs.writeFileSync(abs, replaceAt(text, edits), 'utf8');
    out.push({ id: card.id, file: card.file, fixed });
  }
  return out;
}

/** One line of the card's head ("uses: [...]") with a new value; the rest of the text as it is. */
function headLine(text, key, value) {
  const m = /^---\n([\s\S]*?)\n---/.exec(text);
  if (!m) return text;
  const re = new RegExp('^' + key.replace(/[-]/g, '\\-') + ':.*$', 'm');
  const head = re.test(m[1]) ? m[1].replace(re, `${key}: ${value}`) : m[1] + `\n${key}: ${value}`;
  return text.slice(0, m.index) + '---\n' + head + '\n---' + text.slice(m.index + m[0].length);
}

/** Trinity's part at the end of a card renewed (or taken out when empty); the text before it stays. */
function withUses(text, block) {
  const U = require('./uses');
  const b = text.indexOf(U.BEGIN), e = b >= 0 ? text.indexOf(U.END, b) : -1;
  const before = b >= 0 && e >= 0 ? text.slice(0, b).replace(/\s+$/, '') + '\n' : text.replace(/\s+$/, '') + '\n';
  const after = b >= 0 && e >= 0 ? text.slice(e + U.END.length).replace(/^\n+/, '') : '';
  return before + (block ? '\n' + block : '') + (after ? '\n' + after : '');
}

/** Every .md file below a folder (a card, its sub-modules' cards, notes next to them). */
function mdFiles(dir) {
  const out = [];
  const walk = d => { let es = []; try { es = fs.readdirSync(d, { withFileTypes: true }); } catch { return; } for (const e of es) { const f = path.join(d, e.name); if (e.isDirectory()) walk(f); else if (/\.md$/i.test(e.name) && e.name !== 'REGISTRY.md') out.push(f); } };
  walk(dir);
  return out;
}

/**
 * Move a module (with everything below it) to the id `to` ("mobile-app/lernen" → "mobile-app/lernen-feed" or
 * "lernen"). → { ok, id, files, links, uses, refs } or { ok: false, error } (md.err.<error>: missing, exists, parent,
 * inside, name).
 */
function move(root, id, to, { commit = false } = {}) {
  const M = require('./modules');
  const SEG = /^[^./\\][^/\\]{0,63}$/;
  to = String(to || '').trim().replace(/^\/+|\/+$/g, '');
  const from = M.folderOf(root, id);
  if (!from || !fs.existsSync(path.join(from, FILE))) return { ok: false, error: 'missing' };
  if (!to || !to.split('/').every(s => SEG.test(s))) return { ok: false, error: 'name' };
  if (to === id) return { ok: false, error: 'exists' };
  if (to.startsWith(id + '/')) return { ok: false, error: 'inside' };
  const parent = to.includes('/') ? to.slice(0, to.lastIndexOf('/')) : '';
  if (parent && !(M.folderOf(root, parent) && fs.existsSync(path.join(M.folderOf(root, parent), FILE)))) return { ok: false, error: 'parent' };
  const dest = parent ? path.join(M.folderOf(root, parent), to.slice(to.lastIndexOf('/') + 1)) : path.join(M.dir(root), to);
  if (fs.existsSync(dest)) return { ok: false, error: 'exists' };

  // the ids before, to follow them in other cards
  const before = [];
  const walk = list => { for (const m of list) { before.push(m.id); walk(m.subs); } };
  walk(M.tree(root));
  const moved = before.filter(x => x === id || x.startsWith(id + '/'));
  const newId = x => to + x.slice(id.length);
  const refs = moved.flatMap(x => M.usedBy(root, x).filter(u => u.kind === 'agent' || u.kind === 'skill').map(u => ({ ...u, id: x })));

  // 1. the links in every .md file of the folder, as seen from where it will lie
  let linkCount = 0;
  const texts = mdFiles(from).map(f => {
    const rel = path.relative(from, f);
    const r = rewrite(fs.readFileSync(f, 'utf8'), path.dirname(f), path.dirname(path.join(dest, rel)));
    linkCount += r.changed;
    return { rel, text: r.text, changed: r.changed };
  });
  // 2. the folder
  fs.mkdirSync(path.join(dest, '..'), { recursive: true });
  fs.renameSync(from, dest);
  for (const x of texts) if (x.changed) fs.writeFileSync(path.join(dest, x.rel), x.text, 'utf8');
  // 3. other cards' „Abhängigkeiten“ follow the new ids; then Trinity's part of everything moved and changed. Only
  // those two places of a card are touched (its head line, its part at the end): the rest of its text stays as written.
  const files = new Set(texts.filter(x => x.changed).map(x => path.join(dest, x.rel)));
  const uses = [];
  const after = before.map(x => (moved.includes(x) ? newId(x) : x));
  for (const mid of after) {
    const m = M.read(root, mid);
    if (!m.hasFile) continue;
    const { fields } = M.fieldsFor(root, m);
    let text = m.raw.replace(/\r\n/g, '\n');
    let changed = false;
    for (const f of fields.filter(x => x.kind === 'modules')) {
      const v = (m.values || {})[f.id];
      if (!Array.isArray(v)) continue;
      const next = v.map(u => (moved.includes(u) ? newId(u) : u));
      if (!next.some((u, i) => u !== v[i])) continue;
      m.values[f.id] = next;
      text = headLine(text, f.id, JSON.stringify(next));
      changed = true;
    }
    text = withUses(text, M.usesBlock(root, mid, m));
    if (!changed && text === m.raw.replace(/\r\n/g, '\n')) continue;
    const file = path.join(M.folderOf(root, mid), FILE);
    fs.writeFileSync(file, text, 'utf-8');
    files.add(file);
    if (changed) uses.push(mid);
  }
  const all = [...files, path.join(dest, FILE)];
  const r = require('./flows').saved(root, commit, [...new Set([from, ...all])], 'trinity: ' + require('./i18n').commitMsg(root, 'module', { name: M.read(root, to).name }), false);
  return { ok: true, id: to, from: id, files: [...new Set(all)].map(f => slash(path.relative(root, f))), links: linkCount, uses, refs, committed: !!r.committed, error: r.error || null };
}

module.exports = { links, broken, brokenIn, rewrite, repair, move, fixOf };
