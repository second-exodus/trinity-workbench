'use strict';

/**
 * env-file.js — the project's .env as seen by the setup wizard's form.
 *
 * Direction of travel: values are typed into forms and flow into the file.
 * The only way back out is Einstellungen › Schlüssel (engine/lib/tools-http.js,
 * local machine, current server key), when the person asks for it, and for the
 * AI only once they have flipped its switch. The setup form itself never reads
 * a value: `fields()` reports which variables exist and whether they hold
 * something, but never the content — the server has no way to know which ones
 * are harmless.
 *
 * The list of variables is the project's business, not Trinity's: every key
 * named in `.env.example` (live `KEY=` lines as well as `# KEY=` placeholders)
 * plus anything `.env` already defines.
 *
 * Writes are surgical. A live line for the key is overwritten where it stands,
 * a commented placeholder is activated, otherwise the line goes at the end.
 * When `.env` does not exist yet it is seeded from `.env.example`, just like the
 * documented `cp .env.example .env`.
 */

const fs = require('node:fs');
const path = require('node:path');

const NAME_RE        = /^[A-Za-z_][A-Za-z0-9_]*$/;
const LIVE_LINE_RE   = /^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=(.*)$/;
const PARKED_LINE_RE = /^\s*#\s*([A-Za-z_][A-Za-z0-9_]*)\s*=(.*)$/;
const LOOKS_SECRET   = /PASS|SECRET|TOKEN|KEY|PWD|CREDENTIAL|TOTP/i;
const SAFE_BARE      = /^[A-Za-z0-9_./:@+,-]*$/;

function files(root) {
  return { env: path.join(root, '.env'), example: path.join(root, '.env.example') };
}

/** File text without BOM, or null when the file is absent. */
function slurp(file) {
  if (!fs.existsSync(file)) return null;
  const text = fs.readFileSync(file, 'utf8');
  return text.charCodeAt(0) === 0xFEFF ? text.slice(1) : text;
}

const splitLines = (text) => (text || '').split(/\r?\n/);
const lineBreakOf = (text) => (text.includes('\r\n') ? '\r\n' : '\n');
const liveName = (line) => { const m = LIVE_LINE_RE.exec(line); return m ? m[1] : null; };
const parkedName = (line) => { const m = PARKED_LINE_RE.exec(line); return m ? m[1] : null; };

/** Drop an unquoted trailing `# comment` and surrounding blanks. */
const stripInlineComment = (raw) => raw.replace(/(^|\s+)#.*$/, '').trim();

/**
 * List the variables declared in .env-style text.
 * Each item is { name, active, hint }, where `hint` is the comment line
 * directly above the declaration (decorative rulers do not count).
 */
function parseKeys(source) {
  const keys = [];
  let pending = '';
  for (const line of splitLines(source)) {
    const live = LIVE_LINE_RE.exec(line);
    const parked = live ? null : PARKED_LINE_RE.exec(line);
    if (live || parked) {
      keys.push({ name: (live || parked)[1], active: Boolean(live), hint: pending });
      pending = '';
      continue;
    }
    if (/^\s*#/.test(line)) {
      const words = line.replace(/^\s*#+\s*/, '').trim();
      const isRuler = /^[─━=\-_*\s]*$/.test(words);
      if (!isRuler) pending = words;
    } else if (line.trim() === '') {
      pending = '';
    }
  }
  return keys;
}

/** Whether the right-hand side of a live line actually carries a value. */
function carriesValue(raw) {
  const v = raw.trim();
  const wrapped = /^(['"]).*\1$/.test(v);
  if (wrapped) return v.length > 2;
  return stripInlineComment(v) !== '';
}

/**
 * Describe the form: { exists, hasExample, fields: [{ name, suggested, hint, set, secret }] }.
 * No value ever appears in the result. `suggested` is true for keys the
 * example declares live (or that only .env knows); placeholders are optional.
 */
function fields(root) {
  const where = files(root);
  const envText = slurp(where.env);
  const exampleText = slurp(where.example);

  const filled = new Map();
  for (const line of splitLines(envText)) {
    const m = LIVE_LINE_RE.exec(line);
    if (m) filled.set(m[1], carriesValue(m[2]));
  }

  const listed = new Map();
  const offer = (name, suggested, hint) => {
    if (!listed.has(name)) listed.set(name, { name, suggested, hint });
  };
  for (const k of parseKeys(exampleText)) offer(k.name, k.active, k.hint);
  for (const name of filled.keys()) offer(name, true, '');

  const out = [];
  for (const entry of listed.values()) {
    out.push(Object.assign({}, entry, {
      set: filled.get(entry.name) === true,
      secret: LOOKS_SECRET.test(entry.name),
    }));
  }
  return { exists: envText !== null, hasExample: exampleText !== null, fields: out };
}

/** Render a value so that a dotenv parser yields exactly the same string. */
function quote(value) {
  if (SAFE_BARE.test(value)) return value;
  const escaped = value.replace(/[\\"]/g, (ch) => `\\${ch}`);
  return `"${escaped}"`;
}

/**
 * Merge { NAME: value } into .env and return the names that were written.
 * Blank values are ignored (a blank form field means "leave as is").
 * An invalid name or a value containing a line break raises before anything
 * is touched, since a newline could sneak in a second assignment.
 */
function write(root, updates) {
  const pairs = [];
  for (const [name, raw] of Object.entries(updates || {})) {
    if (raw === null || raw === undefined || String(raw) === '') continue;
    pairs.push([name, String(raw)]);
  }
  for (const [name, val] of pairs) {
    if (!NAME_RE.test(name)) throw new Error(`invalid variable name: ${name}`);
    if (/[\r\n\0]/.test(val)) throw new Error(`line break in value of ${name}`);
  }
  if (pairs.length === 0) return [];

  const where = files(root);
  const original = slurp(where.env) ?? slurp(where.example) ?? '';
  const nl = lineBreakOf(original);
  const rows = original.split(/\r?\n/);
  if (rows.length > 0 && rows[rows.length - 1] === '') rows.pop();

  for (const [name, val] of pairs) {
    const fresh = `${name}=${quote(val)}`;
    let slot = rows.findIndex((row) => liveName(row) === name);
    if (slot < 0) slot = rows.findIndex((row) => parkedName(row) === name);
    if (slot < 0) rows.push(fresh);
    else rows[slot] = fresh;
  }

  fs.writeFileSync(where.env, rows.join(nl) + nl, { encoding: 'utf8', mode: 0o600 });
  return pairs.map(([name]) => name);
}

/** Undo quote(): strip surrounding quotes and, for double quotes, the escapes. */
function unwrap(raw) {
  const trimmed = raw.trim();
  const m = /^(['"])(.*)\1$/.exec(trimmed);
  if (!m) return stripInlineComment(trimmed);
  if (m[1] === "'") return m[2];
  return m[2].replace(/\\"/g, '"').replace(/\\\\/g, '\\');
}

/**
 * Look up the given variables in .env for launching a child process (the MCP
 * runner). Stays inside the engine; names without a non-empty value are omitted.
 */
function values(root, names) {
  const wanted = new Set(names || []);
  const found = {};
  for (const line of splitLines(slurp(files(root).env))) {
    const m = LIVE_LINE_RE.exec(line);
    if (!m || !wanted.has(m[1])) continue;
    const val = unwrap(m[2]);
    if (val) found[m[1]] = val;
  }
  return found;
}

/**
 * Delete a variable's live line from .env (Einstellungen › Schlüssel), leaving
 * everything else in place. Reports whether a line was dropped.
 */
function remove(root, name) {
  if (!NAME_RE.test(String(name || ''))) return false;
  const target = files(root).env;
  const text = slurp(target);
  if (text === null) return false;
  const rows = text.split(/\r?\n/);
  const remaining = rows.filter((row) => liveName(row) !== name);
  if (remaining.length === rows.length) return false;
  fs.writeFileSync(target, remaining.join(lineBreakOf(text)), { encoding: 'utf8', mode: 0o600 });
  return true;
}

/**
 * Declare a variable in .env.example (optionally preceded by a one-line
 * comment) so teammates know it is needed. Leaves the file alone if the name
 * is already there; returns true only when the file was modified.
 */
function ensureExample(root, name, hint) {
  if (!NAME_RE.test(name)) return false;
  const target = files(root).example;
  const text = slurp(target) || '';
  if (parseKeys(text).some((k) => k.name === name)) return false;

  const nl = lineBreakOf(text);
  let head = text;
  if (head && !/\r?\n$/.test(head)) head += nl;
  if (head.trim()) head += nl;
  const note = hint ? `# ${String(hint).replace(/[\r\n]+/g, ' ').trim()}${nl}` : '';
  fs.writeFileSync(target, `${head}${note}${name}=${nl}`, 'utf8');
  return true;
}

module.exports = { fields, write, values, remove, ensureExample, parseKeys, quote, files };
