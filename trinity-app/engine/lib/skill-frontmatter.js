'use strict';

/**
 * skill-frontmatter.js
 *
 * Reads the YAML-like head of skill and agent files and decides which engine skills a project
 * gets. sync-skills.js (Claude's .claude/ copy) and apply-workspaces.js (every other assistant)
 * both go through here, so they always agree on what a skill says about itself.
 *
 * The head reader is deliberately small: flat `key: value` pairs, block texts (`>` / `|`),
 * list-valued keys, quoted strings. Nested maps are ignored. Windows line endings and a
 * leading byte-order mark are accepted.
 */

const fs = require('node:fs');
const path = require('node:path');

const BOM = '﻿';

// Keys that always come back as an array of strings.
const ARRAY_KEYS = new Set([
  'test-types', 'tools', 'skills', 'delegates',
  'uses-skills', 'uses-rules', 'uses-modules', 'uses-docs', 'uses-conventions', 'uses-hooks',
]);

const HEAD_RE      = /^---\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/;
const PAIR_RE      = /^([\w-]+)\s*:\s*(.+)$/;
const BLOCK_MARK   = /^[>|][-+]?$/;
const STARTS_SOLID = /^\S/;

const stripBom = s => (s.startsWith(BOM) ? s.slice(BOM.length) : s);

/** `[a, b]`, `["a", "b"]`, `a` → string array. Strict JSON is tried first, then a forgiving split. */
function toStringArray(raw) {
  let parsed;
  let isJson = true;
  try { parsed = JSON.parse(raw); } catch { isJson = false; }
  if (isJson) return Array.isArray(parsed) ? parsed.map(x => String(x)) : [String(parsed)];

  let inner = raw;
  if (inner.startsWith('[')) inner = inner.slice(1);
  if (inner.endsWith(']')) inner = inner.slice(0, -1);
  const items = [];
  for (const piece of inner.split(',')) {
    const item = piece.trim().replace(/^['"]/, '').replace(/['"]$/, '');
    if (item) items.push(item);
  }
  return items;
}

/** Strip YAML quotes: "…" is read with JSON escapes, '…' doubles a single quote to escape it. */
function dequote(raw) {
  if (raw.length < 2) return raw;
  const first = raw[0];
  const last = raw[raw.length - 1];
  if (first === '"' && last === '"') {
    try { return String(JSON.parse(raw)); } catch { return raw.slice(1, -1); }
  }
  if (first === "'" && last === "'") return raw.slice(1, -1).split("''").join("'");
  return raw;
}

/**
 * Gather the indented continuation lines of a block text starting after `start`.
 * Returns the joined text and the index of the last line it consumed.
 */
function readBlockText(lines, start, style) {
  const collected = [];
  let last = start;
  while (last + 1 < lines.length && !STARTS_SOLID.test(lines[last + 1])) {
    last += 1;
    collected.push(lines[last].trim());
  }
  const folded = style === '>';
  const text = folded ? collected.filter(l => l !== '').join(' ') : collected.join('\n');
  return { text: text.trim(), last };
}

/** Turn the lines between the two `---` fences into a key → value object. */
function readHeadLines(lines) {
  const meta = {};
  let i = 0;
  while (i < lines.length) {
    const pair = PAIR_RE.exec(lines[i]);
    if (pair) {
      const key = pair[1].trim();
      let value = pair[2].trim();
      const wantsArray = ARRAY_KEYS.has(key);
      if (BLOCK_MARK.test(value)) {
        const block = readBlockText(lines, i, value[0]);
        value = block.text;
        i = block.last;
      } else if (!wantsArray) {
        value = dequote(value);
      }
      meta[key] = wantsArray ? toStringArray(value) : value;
    }
    i += 1;
  }
  return meta;
}

/** Markdown text → { meta, body }. Without a head, meta is empty and body is the whole text. */
function parseFrontmatterText(raw) {
  const source = stripBom(raw);
  const head = HEAD_RE.exec(source);
  if (head === null) return { meta: {}, body: source };
  return {
    meta: readHeadLines(head[1].split(/\r?\n/)),
    body: source.slice(head[0].length),
  };
}

/** The head of <skillDir>/SKILL.md, or {} when the folder holds no SKILL.md. */
function parseSkillFrontmatter(folder) {
  const file = path.join(folder, 'SKILL.md');
  if (!fs.existsSync(file)) return {};
  return parseFrontmatterText(fs.readFileSync(file, 'utf8')).meta;
}

/**
 * Does a skill fit the project? A skill without `test-types` fits everywhere (older skills carry
 * none); a `*` on either side fits everything; otherwise one shared type is enough.
 */
function skillMatchesTestTypes(meta, activeTypes) {
  const wanted = meta['test-types'];
  if (!wanted) return true;
  if (wanted.includes('*') || activeTypes.includes('*')) return true;
  return wanted.some(type => activeTypes.includes(type));
}

const projectPaths = root => require('./paths').paths(root);

/** testTypes from the project config (trinity-memory/project/config.json); ['*'] when unset or unreadable. */
function loadActiveTestTypes(projectRoot) {
  let config;
  try { config = JSON.parse(fs.readFileSync(projectPaths(projectRoot).projectConfigFile, 'utf8')); }
  catch { return ['*']; }
  try { return config.testTypes ?? ['*']; } catch { return ['*']; }
}

/** Where the brain keeps its skills (brainDir from trinity.config.json, by default trinity-brain/skills). */
function resolveBrainSkillsDir(projectRoot) {
  return projectPaths(projectRoot).skillsDir;
}

/**
 * All folders skills are read from, highest priority first:
 *   1. the folder new skills are saved to (folders.skills),
 *   2. the extra folders listed under „Gelesen aus“ (map.json),
 *   3. the brain's own skills folder — where Trinity's updates land even if the project picked
 *      another folder in (1).
 * Folders that do not exist are dropped, and each folder appears once.
 */
function skillDirs(root) {
  const p = projectPaths(root);
  const candidates = [
    p.skillsDir,
    ...require('./puzzle-map').readDirs(root, 'skills'),
    path.join(p.brainDir, 'skills'),
  ];
  const caseFold = process.platform === 'win32';
  const already = new Set();
  const result = [];
  for (const dir of candidates) {
    const resolved = path.resolve(dir);
    const id = caseFold ? resolved.toLowerCase() : resolved;
    if (already.has(id) || !fs.existsSync(dir)) continue;
    already.add(id);
    result.push(dir);
  }
  return result;
}

/**
 * Is this head a draft? A new or changed puzzle stays a draft until a person agrees (Puzzle-Regel). The head says so
 * with `status: draft`, older files with `draft: true`. Draft skills and agents live in the brain only; no AI gets them.
 */
function isDraftMeta(meta) {
  if (!meta) return false;
  if (meta.draft === true || String(meta.draft) === 'true') return true;
  const status = String(meta.status || '').trim().replace(/^["']|["']$/g, '');
  return status.toLowerCase() === 'draft';
}

/**
 * Engine skills that fit the active test types, as { name: '<dir>/<name>/SKILL.md' } — the same
 * shape apply-workspaces.js builds for work-area skills, so both can be merged. Accepts one folder
 * or several; when a name exists in more than one, the earlier folder keeps it.
 */
function collectEngineSkills(brainSkillsDirs, activeTypes) {
  const found = {};
  const dirs = Array.isArray(brainSkillsDirs) ? brainSkillsDirs : [brainSkillsDirs];
  for (const dir of dirs) {
    if (fs.existsSync(dir) === false) continue;
    const folders = fs.readdirSync(dir, { withFileTypes: true }).filter(d => d.isDirectory());
    for (const folder of folders) {
      if (found[folder.name]) continue;
      const home = path.join(dir, folder.name);
      const file = path.join(home, 'SKILL.md');
      if (fs.existsSync(file) === false) continue;
      const head = parseSkillFrontmatter(home);
      if (!isDraftMeta(head) && skillMatchesTestTypes(head, activeTypes)) found[folder.name] = file;
    }
  }
  return found;
}

/* ── Links in the head ────────────────────────────────────────────────────────────────────────
 * A puzzle may point at outside pages (design puzzles-beschreibung, S2; contract 1.40 PuzzleLink).
 * They live in the head as a single JSON line, which is valid YAML as well:
 *   links: [{"name": "Doku", "url": "https://…"}]
 * Only http/https targets are kept, no more than 20, and a name is cut to 80 characters. The
 * puzzle's own repository folder is never stored here; it is known from where it was shared.
 */
const MAX_LINKS    = 20;
const MAX_NAME     = 80;
const MAX_URL      = 500;
const WEB_ADDRESS  = /^https?:\/\/\S+$/i;
const SCHEME       = /^https?:\/\//i;

function tidyLink(entry) {
  if (!entry || typeof entry !== 'object') return null;
  const url = String(entry.url || '').trim();
  if (url.length > MAX_URL || !WEB_ADDRESS.test(url)) return null;
  const label = String(entry.name || '').replace(/\s+/g, ' ').trim().slice(0, MAX_NAME);
  return { name: label || url.replace(SCHEME, '').slice(0, MAX_NAME), url };
}

/** Keep only well-formed links, capped at MAX_LINKS. Anything that is not an array gives []. */
function cleanLinks(list) {
  if (!Array.isArray(list)) return [];
  const kept = [];
  for (const entry of list) {
    if (kept.length >= MAX_LINKS) break;
    const link = tidyLink(entry);
    if (link) kept.push(link);
  }
  return kept;
}

/** The links of a parsed head (the value may already be an array, or still the JSON text). */
function linksOf(meta) {
  const value = meta ? meta.links : undefined;
  if (Array.isArray(value)) return cleanLinks(value);
  let parsed;
  try { parsed = JSON.parse(String(value || '[]')); } catch { return []; }
  return cleanLinks(parsed);
}

const linksOfText = text => linksOf(parseFrontmatterText(String(text || '')).meta);

/**
 * Rewrite the `links:` key of a markdown text. An empty list drops the key; a text without a head
 * gets one only when there is something to write. Line endings come back as \n.
 */
function setLinksText(raw, links) {
  const text = stripBom(String(raw || '').replace(/\r\n/g, '\n'));
  const tidy = cleanLinks(links);
  const newLine = tidy.length > 0 ? `links: ${JSON.stringify(tidy)}` : null;

  const head = /^---\n([\s\S]*?)\n---[ \t]*(\n|$)/.exec(text);
  if (!head) return newLine === null ? text : `---\n${newLine}\n---\n${text}`;

  const headLines = head[1].split('\n');
  const at = headLines.findIndex(line => /^links\s*:/.test(line));
  if (at === -1) {
    if (newLine !== null) headLines.push(newLine);
  } else {
    let end = at + 1;
    while (end < headLines.length && /^\s/.test(headLines[end])) end += 1;
    headLines.splice(at, end - at);
    if (newLine !== null) headLines.splice(at, 0, newLine);
  }
  return '---\n' + headLines.join('\n') + '\n---' + head[2] + text.slice(head[0].length);
}

module.exports = {
  // reading the head of a skill
  parseFrontmatterText, parseSkillFrontmatter,
  // which skills fit and where they live
  loadActiveTestTypes, skillMatchesTestTypes, resolveBrainSkillsDir,
  // puzzle links
  linksOf, linksOfText, setLinksText, cleanLinks,
  skillDirs,
  collectEngineSkills,
  isDraftMeta,
};
