'use strict';

const fs     = require('node:fs');
const os     = require('node:os');
const path   = require('node:path');
const crypto = require('node:crypto');

/**
 * A session's transcript, whatever AI system wrote it, as one list (lib/assets-ai.js collects
 * pasted pictures and named links from it). Checked against real files on 2026-10-22:
 *
 *   claude    Claude Code, <project>.jsonl: { type: user|assistant, uuid, message.content[] } — a
 *             pasted picture is a content part { type: image, source: { type: base64, media_type, data } }
 *   copilot   Copilot CLI, ~/.copilot/session-state/<id>/events.jsonl: { type: user.message,
 *             data.content, data.attachments[] } — a picture is an attachment with mimeType image/*,
 *             its bytes in session.binary_asset (same assetId; older sessions only the path); assistant.message
 *   vscode    Copilot in VS Code, workspaceStorage/<ws>/chatSessions/<id>.json (one state) or
 *             .jsonl (the state, then changes): a request's variableData.variables[] with kind
 *             "image", the bytes as { "0": 137, … }, isPasted; message.text; response[].value
 *   any       anything else (Cursor's transcript is not documented): content parts in the
 *             Anthropic or OpenAI form, attachments with an image file_path
 *
 * Every entry: { id (stable, for "only once"), role: user|assistant, said, images: [{ key, ext,
 * data (Buffer) | from (a path) }], at (ISO or '') }.
 */

const EXT = { 'image/png': '.png', 'image/jpeg': '.jpg', 'image/jpg': '.jpg', 'image/gif': '.gif', 'image/webp': '.webp' };
const IMG = /\.(png|jpe?g|gif|webp)$/i;
const sha = s => crypto.createHash('sha1').update(String(s)).digest('hex').slice(0, 16);
const jsonLines = text => text.split(/\r?\n/).map(l => { try { return l.trim() ? JSON.parse(l) : null; } catch { return null; } }).filter(Boolean);
const extOf = (mime, file) => EXT[String(mime || '').toLowerCase()] || ((IMG.exec(String(file || '')) || [])[0] || '').toLowerCase().replace('.jpeg', '.jpg');

// ── the formats ──

function claude(lines) {
  return lines.filter(o => (o.type === 'user' || o.type === 'assistant') && o.message).map(o => {
    const content = Array.isArray(o.message.content) ? o.message.content : [{ type: 'text', text: String(o.message.content || '') }];
    return {
      id: o.uuid || sha(JSON.stringify(o)), role: o.type, at: o.timestamp || '',
      said: content.filter(c => c.type === 'text').map(c => c.text).join(o.type === 'user' ? ' ' : '\n'),
      images: content.filter(c => c.type === 'image' && c.source && c.source.type === 'base64' && EXT[c.source.media_type])
        .map((c, i) => ({ key: sha(c.source.data.slice(0, 2000)) + i, ext: EXT[c.source.media_type], data: Buffer.from(c.source.data, 'base64') })),
    };
  });
}

function copilot(lines) {
  const out = [];
  // the bytes of an attached picture: session.binary_asset { assetId, mimeType, data (base64) }, else the file
  const bytes = new Map(lines.filter(o => o.type === 'session.binary_asset' && o.data && o.data.assetId && o.data.data).map(o => [o.data.assetId, o.data.data]));
  for (const o of lines) {
    const d = o.data || {};
    if (o.type === 'user.message') {
      out.push({ id: o.id || sha(JSON.stringify(o)), role: 'user', at: o.timestamp || '', said: String(d.content || ''),
        images: (d.attachments || []).filter(a => a && a.path && (/^image\//.test(a.mimeType || '') || IMG.test(a.path)))
          .map(a => ({ key: a.assetId || a.path, ext: extOf(a.mimeType, a.path), ...(bytes.has(a.assetId) ? { data: Buffer.from(bytes.get(a.assetId), 'base64') } : { from: a.path }) })) });
    } else if (o.type === 'assistant.message') {
      out.push({ id: o.id || sha(JSON.stringify(o)), role: 'assistant', at: o.timestamp || '', said: String(d.content || ''), images: [] });
    }
  }
  return out;
}

/** The bytes VS Code keeps for a picture: { "0": 137, … }, an array, base64, or the file it points to. */
function vscodeBytes(v) {
  let x = v.value;
  if (typeof x === 'string') { const s = x.trim(); if (s.startsWith('{') || s.startsWith('[')) { try { x = JSON.parse(s); } catch { /* base64 */ } } }
  if (x && typeof x === 'object') { const arr = Array.isArray(x) ? x : Array.isArray(x.data) ? x.data : Object.keys(x).sort((a, b) => a - b).map(k => x[k]); if (arr.length && arr.every(n => Number.isInteger(n))) return { data: Buffer.from(arr) }; }
  if (typeof x === 'string' && /^[A-Za-z0-9+/=\s]{100,}$/.test(x)) return { data: Buffer.from(x, 'base64') };
  let refs = v.references;
  if (typeof refs === 'string') { try { refs = JSON.parse(refs); } catch { refs = []; } }
  const file = (Array.isArray(refs) ? refs : []).map(r => r && r.reference && r.reference.fsPath).find(Boolean);
  return file ? { from: file } : null;
}
function vscodeRequest(r) {
  const out = [];
  const vars = (r.variableData && Array.isArray(r.variableData.variables)) ? r.variableData.variables : [];
  const images = vars.filter(v => v && v.kind === 'image').map(v => { const b = vscodeBytes(v); return b && { key: v.id || sha(JSON.stringify(v).slice(0, 4000)), ext: extOf(v.mimeType, v.name) || '.png', ...b }; }).filter(Boolean);
  const said = String((r.message && (r.message.text || r.message.value)) || '');
  const id = r.requestId || sha(said + images.map(i => i.key).join());
  if (said || images.length) out.push({ id, role: 'user', at: r.timestamp ? new Date(r.timestamp).toISOString() : '', said, images });
  const text = responseText(r.response);
  if (text) out.push({ id: id + ':answer', role: 'assistant', at: '', said: text, images: [] });
  return out;
}
// what the answer says: its markdown parts (no kind, or markdownContent), not thinking, tools or progress
const responseText = parts => (Array.isArray(parts) ? parts : []).filter(p => p && (!p.kind || p.kind === 'markdownContent'))
  .map(p => (typeof p.value === 'string' ? p.value : p.content && typeof p.content.value === 'string' ? p.content.value : '')).filter(Boolean).join('');
function vscode(objects, jsonl) {
  const out = [];
  if (!jsonl) { for (const o of objects) for (const r of o.requests || []) out.push(...vscodeRequest(r)); return out; }
  // .jsonl: kind 0 = the state, then changes { kind, k: [path], v }; requests come whole, answers in pieces
  const answers = new Map();
  let count = 0;   // the index the next pushed request gets
  const add = r => { out.push(...vscodeRequest(r).filter(e => e.role === 'user')); answers.set(count++, responseText(r.response)); };
  for (const o of objects) {
    const v = o.v, k = Array.isArray(o.k) ? o.k : [];
    if (o.kind === 0 && v) { count = 0; answers.clear(); for (const r of v.requests || []) add(r); continue; }
    if (k[0] === 'requests' && k.length === 1) { for (const r of [].concat(v || [])) if (r && typeof r === 'object') add(r); continue; }
    if (k[0] === 'requests' && k[2] === 'response') { const t = responseText([].concat(v || [])); if (t) answers.set(k[1], (o.kind === 2 ? (answers.get(k[1]) || '') : '') + t); }
  }
  for (const [i, t] of answers) if (t) out.push({ id: 'answer:' + i + ':' + sha(t), role: 'assistant', at: '', said: t, images: [] });
  return out;
}

// anything else: pictures in the Anthropic or OpenAI form, or an attachment with an image file, and the words around them
function any(objects) {
  const out = [];
  const walk = (o, role, found) => {
    if (!o || typeof o !== 'object') return;
    if (Array.isArray(o)) { for (const x of o) walk(x, role, found); return; }
    const r = o.role === 'user' || o.role === 'assistant' ? o.role : role;
    if (o.type === 'image' && o.source && o.source.type === 'base64' && EXT[o.source.media_type]) found.images.push({ key: sha(o.source.data.slice(0, 2000)), ext: EXT[o.source.media_type], data: Buffer.from(o.source.data, 'base64') });
    else if (o.type === 'image_url' && o.image_url && /^data:image\//.test(o.image_url.url || '')) { const m = /^data:(image\/[a-z]+);base64,(.*)$/.exec(o.image_url.url); if (m && EXT[m[1]]) found.images.push({ key: sha(m[2].slice(0, 2000)), ext: EXT[m[1]], data: Buffer.from(m[2], 'base64') }); }
    else if ((o.file_path || o.filePath) && IMG.test(o.file_path || o.filePath)) { const f = o.file_path || o.filePath; found.images.push({ key: f, ext: extOf('', f), from: f }); }
    if (typeof o.text === 'string' && (o.type === 'text' || !o.type)) found.text.push(o.text);
    if (r) found.role = r;
    for (const [key, v] of Object.entries(o)) if (v && typeof v === 'object' && key !== 'source' && key !== 'image_url') walk(v, r, found);
  };
  for (const o of objects) {
    const found = { images: [], text: [], role: '' };
    walk(o, '', found);
    if (found.images.length || found.text.length) out.push({ id: o.id || o.uuid || sha(JSON.stringify(o).slice(0, 20000)), role: found.role || (found.images.length ? 'user' : 'assistant'), at: o.timestamp || '', said: found.text.join(' '), images: found.images });
  }
  return out;
}

/** The format of a transcript, from its content. */
function formatOf(objects, jsonl) {
  const first = objects.slice(0, 50);
  if (first.some(o => o && o.type === 'session.start' && o.data) || first.some(o => o && /^(user|assistant)\.message$/.test(o.type || ''))) return 'copilot';
  if (first.some(o => o && (o.type === 'user' || o.type === 'assistant') && o.message)) return 'claude';
  if (first.some(o => o && (Array.isArray(o.requests) || (o.kind === 0 && o.v && Array.isArray(o.v.requests))))) return 'vscode';
  return jsonl ? 'any' : 'any';
}

/** Read a transcript file. → { format, entries } (empty when it cannot be read) */
function read(file) {
  let text = '';
  try { text = fs.readFileSync(file, 'utf8'); } catch { return { format: '', entries: [] }; }
  let objects, jsonl = true;
  try { const one = JSON.parse(text); objects = [one]; jsonl = false; } catch { objects = jsonLines(text); }
  const format = formatOf(objects, jsonl);
  const entries = format === 'claude' ? claude(objects) : format === 'copilot' ? copilot(objects) : format === 'vscode' ? vscode(objects, jsonl) : any(objects);
  return { format, entries };
}

/**
 * Where the transcript is: the path the hook gave, else found by the session's id (Copilot CLI's
 * session-state, a VS Code chat session). home/vscode are for tests.
 */
function find(payload = {}, { home = os.homedir(), vscode: vsDir = process.env.APPDATA ? path.join(process.env.APPDATA, 'Code', 'User', 'workspaceStorage') : path.join(home, '.config', 'Code', 'User', 'workspaceStorage') } = {}) {
  const given = payload.transcript_path || payload.transcriptPath || '';
  if (given && fs.existsSync(given)) return given;
  const sid = String(payload.session_id || payload.sessionId || payload.conversation_id || '').replace(/[^\w.-]/g, '');
  if (!sid) return '';
  const cli = path.join(home, '.copilot', 'session-state', sid, 'events.jsonl');
  if (fs.existsSync(cli)) return cli;
  let spaces = [];
  try { spaces = fs.readdirSync(vsDir); } catch { return ''; }
  for (const w of spaces) for (const ext of ['.jsonl', '.json']) {
    const f = path.join(vsDir, w, 'chatSessions', sid + ext);
    if (fs.existsSync(f)) return f;
  }
  return '';
}

module.exports = { read, find, formatOf, EXT };
