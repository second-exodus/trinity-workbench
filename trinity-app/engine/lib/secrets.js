'use strict';

const fs = require('node:fs');
const path = require('node:path');

/**
 * The project's secrets store (task T-AL6J, design entwicklung/design/secrets.html v3, user 2026-11-23: „in den agents
 * einfach nur die secrets auswählen“). ONE list of what the project needs, for the whole team — names, kind, what for,
 * in which Tresor the value lies (lib/secret-vaults.js), who may use it — never a value. Two entrances show it:
 * Memory › Secrets (the team's view) and Einstellungen › Secrets (this machine: is the value here?). Agents, storages,
 * places only pick names from it; a run gets the values from their Tresor (values()).
 *
 * The list is a file <memoryDir>/project/secrets.md (config.json → secretsStore.file), one section per secret:
 *   ## MAIL_TOKEN
 *   - kind: token
 *   - for: Postfach support@
 *   - vault: team
 *   - ref: support/mail        (optional: its name in the Tresor, if not the same)
 *   - allow: team, runner:support, github
 *   - renew: 2027-03-31
 *
 * A name that is not in the store but in the .env of this machine still works (written before the store).
 *
 *   list(root) · read(root, name) · save(root, input, { was }) · remove(root, name) · moveVault(root, from, to)
 *   status(root)               per secret: is its value reachable here, where it lies, who uses it
 *   values(root, names)        { name: value } for a run — never to the UI or the AI
 *   setValue(root, name, value)   the value into its Tresor (only in)
 */

const V = require('./secret-vaults');
const NAME = /^[A-Za-z_][A-Za-z0-9_]{0,79}$/;
const KINDS = ['api-key', 'token', 'password', 'access-key', 'certificate', 'secret'];
const line1 = s => String(s ?? '').replace(/\s+/g, ' ').trim();
const slash = p => String(p).split(path.sep).join('/');
function conf(root) { const c = require('./agent-runs').readJson(require('./paths').paths(root).projectConfigFile, {}) || {}; return c.secretsStore || {}; }
const fileOf = root => path.resolve(root, conf(root).file || path.join(require('./paths').paths(root).memoryDir, 'project', 'secrets.md'));

function clean(input) {
  const i = input || {};
  const allow = (Array.isArray(i.allow) ? i.allow : String(i.allow || '').split(/[,;]/)).map(line1).filter(x => /^(team|me|github|azure|runner:[a-z0-9-]+)$/.test(x));
  const renew = /^\d{4}-\d{2}-\d{2}$/.test(line1(i.renew)) ? line1(i.renew) : '';
  return { name: line1(i.name), kind: KINDS.includes(i.kind) ? i.kind : 'secret', for: line1(i.for).slice(0, 160), vault: V.ID.test(line1(i.vault)) ? line1(i.vault) : '',
    ref: line1(i.ref).slice(0, 200), allow: [...new Set(allow.length ? allow : ['team'])], renew };
}
function parse(text) {
  const out = [];
  let cur = null;
  for (const raw of String(text || '').replace(/\r\n/g, '\n').split('\n')) {
    const h = raw.match(/^##\s+([A-Za-z_][A-Za-z0-9_]*)\s*$/);
    if (h) { cur = { name: h[1] }; out.push(cur); continue; }
    const kv = cur && raw.match(/^-\s*([\w-]+)\s*:\s*(.*)$/);
    if (kv) cur[kv[1]] = kv[2].trim();
  }
  return out.map(clean);
}
function render(list) {
  const lines = ['# Secrets', '', 'What this project needs (Memory › Secrets). Only names and where the values lie — never a value.', ''];
  for (const s of list.map(clean)) {
    lines.push(`## ${s.name}`, `- kind: ${s.kind}`);
    if (s.for) lines.push(`- for: ${s.for}`);
    lines.push(`- vault: ${s.vault}`);
    if (s.ref) lines.push(`- ref: ${s.ref}`);
    lines.push(`- allow: ${s.allow.join(', ')}`);
    if (s.renew) lines.push(`- renew: ${s.renew}`);
    lines.push('');
  }
  return lines.join('\n');
}
function list(root) { try { return parse(fs.readFileSync(fileOf(root), 'utf8')); } catch { return []; } }
const read = (root, name) => list(root).find(s => s.name === name) || null;
function write(root, all) { const f = fileOf(root); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, render(all.sort((a, b) => a.name.localeCompare(b.name)))); return slash(path.relative(root, f)); }

function save(root, input, { was = null } = {}) {
  const s = clean(input);
  if (!NAME.test(s.name)) return { ok: false, error: 'secret-name' };
  if (!s.vault) s.vault = V.defaultOf(root);
  if (!V.read(root, s.vault)) return { ok: false, error: 'vault-missing' };
  const all = list(root);
  if (s.name !== was && all.some(x => x.name === s.name)) return { ok: false, error: 'secret-exists' };
  const next = all.filter(x => x.name !== (was || s.name)).concat(s);
  return { ok: true, name: s.name, file: write(root, next) };
}
function remove(root, name) {
  const all = list(root);
  if (!all.some(x => x.name === name)) return { ok: false, error: 'secret-missing' };
  const users = usersOf(root, name);
  if (users.length) return { ok: false, error: 'in-use', users };
  write(root, all.filter(x => x.name !== name));
  return { ok: true };
}
/**
 * One secret's value into another Tresor (e.g. „In den Team-Tresor legen“): the value moves there, the entry says so,
 * and a copy in this machine's .env goes — one place for the value. Afterwards a run here still gets it (values()).
 */
async function moveTo(root, name, to = 'team') {
  const value = (await values(root, [name]))[name];
  if (!value) return { ok: false, error: 'value-missing' };
  const before = read(root, name);
  const was = before ? before.vault : 'rechner';
  const saved = before ? save(root, { ...before, vault: to }, { was: name }) : save(root, { name, kind: 'token', vault: to, allow: ['team'] });
  if (!saved.ok) return saved;
  const r = await setValue(root, name, value);
  if (!r.ok) { if (before) save(root, before, { was: name }); return r; }
  if (was === 'rechner') { try { require('./env-file').remove(root, name); } catch { /* stays */ } }
  return { ok: true, name, vault: to };
}
function moveVault(root, from, to) {
  const all = list(root);
  if (!all.some(x => x.vault === from)) return;
  write(root, all.map(x => (x.vault === from ? { ...x, vault: to } : x)));
}

/** Who uses a secret: agents (keys), storages (access), Tresore (their access). */
function usersOf(root, name) {
  const out = [];
  try { for (const d of require('./agent-runs').list(root)) if ((d.keys || []).includes(name)) out.push('agent:' + d.id); } catch { /* none */ }
  try { const S = require('./agent-storages'); for (const st of S.list(root)) if (S.keyNames(st).includes(name)) out.push('storage:' + st.id); } catch { /* none */ }
  for (const v of V.list(root)) if (Object.values(v.keys || {}).includes(name)) out.push('vault:' + v.id);
  return out;
}

/** Per secret: where it lies, is its value reachable from here, who uses it. Also the names only in this .env. */
async function status(root) {
  const all = list(root);
  const byVault = {};
  for (const s of all) (byVault[s.vault] = byVault[s.vault] || []).push(s);
  const here = {};
  for (const [vid, items] of Object.entries(byVault)) {
    const ad = V.adapter(root, V.read(root, vid));
    let has = {};
    try { has = ad ? await ad.has(items.map(s => s.ref || s.name)) : {}; } catch { has = {}; }
    for (const s of items) here[s.name] = !!has[s.ref || s.name];
  }
  const known = new Set(all.map(s => s.name));
  const envOnly = require('./env-file').fields(root).fields.filter(f => f.set && !known.has(f.name)).map(f => ({ name: f.name, set: true }));
  const soon = d => { if (!d) return ''; const days = (Date.parse(d) - Date.now()) / 86400000; return days < 0 ? 'over' : days < 14 ? 'soon' : ''; };
  return { secrets: all.map(s => ({ ...s, here: here[s.name], users: usersOf(root, s.name), renewState: soon(s.renew) })), envOnly };
}

/** The values for a run: each from its Tresor; a name not in the store from the .env of this machine. */
async function values(root, names) {
  const out = {};
  const want = [...new Set((names || []).filter(n => NAME.test(n)))];
  const all = list(root);
  const rest = [];
  for (const n of want) {
    const s = all.find(x => x.name === n);
    if (!s) { rest.push(n); continue; }
    const ad = V.adapter(root, V.read(root, s.vault));
    try { const v = ad ? await ad.get(s.ref || s.name) : ''; if (v) out[n] = v; } catch { /* stays missing */ }
  }
  Object.assign(out, require('./env-file').values(root, rest));
  return out;
}
async function setValue(root, name, value) {
  const s = read(root, name);
  if (!s) return { ok: false, error: 'secret-missing' };
  if (!value || /[\r\n\0]/.test(String(value))) return { ok: false, error: 'value' };
  const ad = V.adapter(root, V.read(root, s.vault));
  if (!ad) return { ok: false, error: 'vault-missing' };
  return ad.set(s.ref || s.name, String(value));
}
/** Names to pick from: the store's, then those only in this .env. */
function names(root) {
  const all = list(root);
  const known = new Set(all.map(s => s.name));
  let env = [];
  try { env = require('./env-file').fields(root).fields.filter(f => f.set).map(f => f.name).filter(k => !known.has(k)); } catch { /* none */ }
  return { store: all.map(s => ({ name: s.name, kind: s.kind, for: s.for, vault: s.vault })), envOnly: env };
}

module.exports = { NAME, KINDS, clean, parse, render, list, read, save, remove, moveTo, moveVault, usersOf, status, values, setValue, names, fileOf };
