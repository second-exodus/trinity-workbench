'use strict';

const fs   = require('node:fs');
const path = require('node:path');

const { paths } = require('./paths.js');
const flows = require('./flows.js');
const via = require('./ai-via');

/**
 * KI-Verbindungen (Einstellungen › KI; design entwicklung/design/settings-plugins.html v5, package K1).
 * A connection is provider × access × interface ("via", engine/lib/ai-via.js). One file for the team:
 *
 *   <brain>/ai/connections.json        (changeable: config.json → ai.file)
 *   [{ "id": "copilot-abo", "name": "Copilot", "provider": "copilot", "access": "subscription",
 *      "via": "cli-copilot", "command": "copilot", "model": "auto" },
 *    { "id": "claude", "name": "Claude", "provider": "claude", "access": "subscription",
 *      "via": "cli-claude", "command": "claude", "model": "claude-sonnet-5-5" },
 *    { "id": "anthropic-api", "name": "Anthropic", "provider": "claude", "access": "key",
 *      "via": "anthropic", "url": "https://api.anthropic.com", "key": "ANTHROPIC_API_KEY", "model": "…",
 *      "chat": ["…", "…"] }]                 (the models the chat offers; without it only "model")
 *
 * Only the NAME of a .env variable goes in, never a value. The order is the order of the list;
 * the first ready one is the default. What „Prüfen“ found (state, models) is kept per machine in
 * .cache/ai/<id>.json, not next to the file. New connections start from the program's templates
 * (setup/ai/templates.json), so no provider, address or command is fixed in code.
 */

const ID = /^[a-z0-9][a-z0-9-]{0,63}$/;
const ENV = /^[A-Za-z_][A-Za-z0-9_]*$/;
const ACCESS = ['subscription', 'key', 'endpoint'];

const slash = s => s.split(path.sep).join('/');
const readJson = f => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return null; } };
const writeJson = (f, v) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, JSON.stringify(v, null, 2) + '\n', 'utf8'); };
const isObj = v => v && typeof v === 'object' && !Array.isArray(v);
const line = s => String(s ?? '').replace(/\s+/g, ' ').trim();
const slug = s => String(s || '').toLowerCase().replace(/ä/g, 'ae').replace(/ö/g, 'oe').replace(/ü/g, 'ue').replace(/ß/g, 'ss').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60) || 'verbindung';

// ── where ──

const cfgOf = root => (readJson(paths(root).projectConfigFile) || {}).ai || {};
const okRel = f => typeof f === 'string' && f && !path.isAbsolute(f) && !f.split(/[\\/]/).includes('..');

/** The connections file: config.json → ai.file (relative to the project), else <brain>/ai/connections.json. */
function file(root) {
  const f = cfgOf(root).file;
  return okRel(f) ? path.join(root, f) : path.join(paths(root).brainDir, 'ai', 'connections.json');
}
const cacheFile = (root, id) => path.join(root, '.cache', 'ai', id + '.json');
const templatesFile = root => path.join(paths(root).setupDir, 'ai', 'templates.json');

function setFile(root, f, { commit = false } = {}) {
  f = String(f || '').trim().replace(/\\/g, '/');
  if (!okRel(f) || !/\.json$/i.test(f)) return { ok: false, error: 'file' };
  const from = file(root), to = path.join(root, f);
  if (from !== to && fs.existsSync(from) && !fs.existsSync(to)) { fs.mkdirSync(path.dirname(to), { recursive: true }); fs.renameSync(from, to); }
  const cfgFile = paths(root).projectConfigFile;
  const cfg = readJson(cfgFile) || {};
  cfg.ai = { ...(cfg.ai || {}), file: f };
  writeJson(cfgFile, cfg);
  return finish(root, [cfgFile, from, to], commit, 'ai.file', { file: f });
}

// ── the list ──

function clean(c) {
  if (!isObj(c)) return null;
  const out = { id: String(c.id || ''), name: line(c.name), provider: line(c.provider), access: ACCESS.includes(c.access) ? c.access : 'key', via: String(c.via || '') };
  for (const k of ['url', 'command', 'model']) if (c[k] !== undefined && line(c[k])) out[k] = line(c[k]);
  if (c.key !== undefined && ENV.test(String(c.key || '').trim())) out.key = String(c.key).trim();
  if (Number.isInteger(c.maxTokens) && c.maxTokens > 0) out.maxTokens = c.maxTokens;
  if (Number.isInteger(c.keepAlive) && c.keepAlive > 0) out.keepAlive = c.keepAlive;   // minutes an open CLI session stays (ai-acp.js)
  // the models the chat offers (Einstellungen › KI, or „+ Modell“ in the chat); none: only the connection's model
  if (Array.isArray(c.chat)) { const ids = [...new Set(c.chat.map(line).filter(x => x && x.length <= 120))].slice(0, 50); if (ids.length) out.chat = ids; }
  return out;
}

/** The connections as written, in their order. */
function all(root) {
  const raw = readJson(file(root));
  const arr = Array.isArray(raw) ? raw : (isObj(raw) && Array.isArray(raw.connections) ? raw.connections : []);
  return arr.map(clean).filter(c => c && ID.test(c.id));
}
const find = (root, id) => all(root).find(c => c.id === id) || null;

/** What „Prüfen“ found last time on this machine. */
const cached = (root, id) => readJson(cacheFile(root, id));

/** For the page: each connection with its state (no network) and the models found last time. */
function view(root) {
  const conns = all(root).map(c => {
    const light = via.state(root, c);
    const last = cached(root, c.id);
    const st = light.status === 'missing' || light.status === 'error' || light.note === 'pool' ? light :(last && last.status ? { status: last.status, note: last.note || '' } : light);
    return { ...c, kind: (via.VIAS[c.via] || {}).kind || '', canLogin: !!(via.VIAS[c.via] || {}).login, state: st, models: (last && last.models) || [], checkedAt: (last && last.at) || null };
  });
  return { file: slash(path.relative(root, file(root))), connections: conns, templates: templates(root), vias: Object.keys(via.VIAS) };
}

function templates(root) {
  const t = readJson(templatesFile(root));
  return (Array.isArray(t) ? t : []).filter(isObj);
}

function validate(c) {
  if (!c.name) return 'name';
  if (!via.VIAS[c.via]) return 'via';
  const needs = via.VIAS[c.via].needs;
  if (needs.includes('url') && !/^https?:\/\/\S+$/i.test(c.url || '')) return 'url';
  if (needs.includes('key') && !c.key) return 'key';
  if (needs.includes('command') && !c.command) return 'command';
  return null;
}

function save(root, input, { commit = false, was = null } = {}) {
  const list = all(root);
  const c = clean({ ...input, id: was || input.id || slug(input.name) });
  if (!c) return { ok: false, error: 'input' };
  const bad = validate(c);
  if (bad) return { ok: false, error: bad };
  if (!was) { let id = c.id, n = 2; while (list.some(x => x.id === id)) id = `${c.id}-${n++}`; c.id = id; }
  if (!ID.test(c.id)) return { ok: false, error: 'id' };
  const i = list.findIndex(x => x.id === (was || c.id));
  if (was && i < 0) return { ok: false, error: 'notfound' };
  if (i >= 0) list[i] = c; else list.push(c);
  writeJson(file(root), list);
  return finish(root, [file(root)], commit, 'ai', { name: c.name }, { connection: c });
}

function remove(root, id, { commit = false } = {}) {
  const list = all(root);
  const c = list.find(x => x.id === id);
  if (!c) return { ok: false, error: 'notfound' };
  writeJson(file(root), list.filter(x => x.id !== id));
  try { fs.unlinkSync(cacheFile(root, id)); } catch { /* never checked */ }
  return finish(root, [file(root)], commit, 'ai.removed', { name: c.name });
}

/** New order: the ids as the page shows them; unknown ids are ignored, missing ones keep their place at the end. */
function arrange(root, ids, { commit = false } = {}) {
  const list = all(root);
  const want = (Array.isArray(ids) ? ids : []).map(String);
  const next = [...want.map(id => list.find(c => c.id === id)).filter(Boolean), ...list.filter(c => !want.includes(c.id))];
  writeJson(file(root), next);
  return finish(root, [file(root)], commit, 'ai.order', {});
}

// ── talking ──

/** „Prüfen“: ask the provider / the CLI; keeps state and models in .cache/ai/<id>.json. */
async function check(root, id) {
  const c = find(root, id);
  if (!c) return { ok: false, error: 'notfound' };
  const t0 = Date.now();
  const r = await via.check(root, c);
  const rec = { status: r.status, note: r.note || '', detail: r.detail || '', models: r.models || (cached(root, id) || {}).models || [], current: r.current || '', ms: Date.now() - t0, at: new Date().toISOString() };
  writeJson(cacheFile(root, id), rec);
  return { ok: true, id, ...rec };
}

const MIME = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp', '.pdf': 'application/pdf' };
const LIMIT = { image: 5 * 1024 * 1024, pdf: 10 * 1024 * 1024, text: 200 * 1024 };
/**
 * The files attached to the question (paths in the project, stored by /api/ai/attach), read for the AI:
 *   image  png/jpg/gif/webp up to 5 MB, as data · pdf up to 10 MB, as data · text up to 200 KB, as text
 *   other  only its name and where it lies (the AI cannot open it from the chat)
 */
function readAttachments(root, list) {
  const files = [];
  for (const a of (Array.isArray(list) ? list : []).slice(0, 20)) {
    const rel = String((a && a.file) || '');
    const abs = path.resolve(root, rel);
    const r = path.relative(root, abs);
    if (!rel || r.startsWith('..') || path.isAbsolute(r) || !fs.existsSync(abs)) continue;
    const name = path.basename(abs), ext = path.extname(name).toLowerCase(), size = fs.statSync(abs).size;
    const mime = MIME[ext] || '';
    const item = { name, file: slash(r), abs, size, mime };
    if (mime.startsWith('image/') && size <= LIMIT.image) files.push({ ...item, kind: 'image', data: fs.readFileSync(abs).toString('base64') });
    else if (mime === 'application/pdf' && size <= LIMIT.pdf) files.push({ ...item, kind: 'pdf', data: fs.readFileSync(abs).toString('base64') });
    else if (size <= LIMIT.text) {
      const buf = fs.readFileSync(abs);
      if (!buf.subarray(0, 8192).includes(0)) files.push({ ...item, kind: 'text', mime: 'text/plain', text: buf.toString('utf8') });
      else files.push({ ...item, kind: 'other' });
    } else files.push({ ...item, kind: 'other' });
  }
  return files;
}

/**
 * One answer, as events (ai-via.js). The model: the one asked for, else the connection's, else the CLI's own choice.
 * images: pictures that are not files in the project ([{ mime, data (base64), name }], the drawing board's snapshot);
 * noTools: no tools for this answer (the API interfaces; a CLI keeps its own).
 */
async function chat(root, { id, model, messages, session, system, attachments, images, noTools, signal }, emit) {
  const c = find(root, id);
  if (!c) return emit({ type: 'error', code: 'notfound' });
  const msgs = (Array.isArray(messages) ? messages : []).filter(m => isObj(m) && ['user', 'assistant'].includes(m.role) && typeof m.content === 'string' && m.content.trim());
  if (!msgs.length || msgs[msgs.length - 1].role !== 'user') return emit({ type: 'error', code: 'empty' });
  const m = String(model || c.model || '').trim();
  if (!m && via.VIAS[c.via].kind === 'api') return emit({ type: 'error', code: 'model' });
  // without a system text of its own: who she is and what she knows of the project, what she can do, and how she
  // shows pictures and files in the chat (ai-know.js, in the work language)
  const sys = system ? String(system) : require('./ai-know').knowledge(root, via.VIAS[c.via].kind === 'cli' ? { tools: true } : { toolsKey: 'ai.know.looktools' });
  return via.chat(root, c, { model: m, messages: msgs, session: session ? String(session) : '', system: sys, signal, models: (cached(root, c.id) || {}).models || [], attachments: [...readAttachments(root, attachments), ...inlineImages(images)], noTools: noTools === true }, emit);
}

const IMAGE = /^image\/(png|jpeg|gif|webp)$/;
function inlineImages(list) {
  return (Array.isArray(list) ? list : []).slice(0, 4).filter(a => isObj(a) && IMAGE.test(String(a.mime)) && typeof a.data === 'string' && a.data.length < LIMIT.image * 1.4)
    .map((a, i) => ({ kind: 'image', mime: a.mime, data: a.data.replace(/^data:[^,]*,/, ''), name: String(a.name || 'bild-' + (i + 1) + '.png').slice(0, 80), size: Math.round(a.data.length * 0.75), file: '' }));
}

async function login(root, id) {
  const c = find(root, id);
  if (!c) return { ok: false, error: 'notfound' };
  return via.login(root, c);
}
/** The code the sign-in page shows when this computer has no browser (the Installer on a server). */
async function loginCode(root, id, code) {
  const c = find(root, id);
  if (!c) return { ok: false, error: 'notfound' };
  return via.loginCode(root, c, code);
}
/** Every subscription signs out on this computer (the Installer when it ends, F2); one whose CLI cannot says ok: false. */
async function logoutAll(root) {
  const out = [];
  for (const c of all(root)) if (c.access === 'subscription') { const r = await via.logout(root, c).catch(() => ({ ok: false })); out.push({ id: c.id, name: c.name, ok: !!r.ok }); }
  return out;
}

// ── commit ──

function finish(root, touched, commit, msgKey, vars, extra = {}) {
  const inside = f => { const r = path.relative(root, f); return !r.startsWith('..') && !path.isAbsolute(r); };
  const files = [...new Set(touched)].filter(inside);
  const message = 'trinity: ' + require('./i18n').commitMsg(root, msgKey, vars);
  const r = commit ? flows.commitChangedFiles(root, files, message, false) : {};
  return { ok: true, written: files.filter(f => fs.existsSync(f)).map(f => slash(path.relative(root, f))), committed: !!r.committed, error: r.error || null, ...extra };
}

module.exports = { file, setFile, all, find, view, templates, save, remove, arrange, check, chat, login, loginCode, logoutAll, cached, clean, readAttachments, ID };
