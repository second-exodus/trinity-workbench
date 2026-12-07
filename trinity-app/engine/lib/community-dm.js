'use strict';

/**
 * community-dm — Nachrichten of trinity-community for the AI (S8b, MCP parity). Messages are end-to-end encrypted in
 * the community (its docs/nachrichten.md); a key only ever reaches a device the person approved. So the AI gets no key
 * on the side: the engine signs in to the messages as a device of its own, „Workbench · KI“, and that device needs the
 * normal approval on another device of the person (the four digits), like every new device. The people the person
 * writes with see it as a new device. Only after that can the AI read and write conversations.
 *
 *   state(root)          { allowed, device: { id, state: pending|active|removed|missing, code } | null }
 *   allow(root)          the person's switch in Einstellungen › Konto › Nachrichten (not in the MCP): makes the
 *                        device's keys, registers it as pending (name „Workbench · KI“), keeps the keys
 *   forbid(root)         switch off: the device is removed in the community (it gets a new key there) and forgotten here
 *   list(root)           metadata only, always: the conversations (who, unread, when) and the counts
 *   read(root, conv)     the messages, decrypted (only with an approved device)
 *   send(root, conv, t, ref)   a message into a conversation (only with an approved device); Teilen: ref, a card for a
 *                        person, project, puzzle, version, comparison, comment, line, post, tag or search (community.js
 *                        link), the text may be empty then
 *   start(root, to, t, ref)    a new conversation with one person (only with an approved device)
 *
 * The device's private keys live only in ~/.trinity/community/ (TRINITY_HOME), file mode 600, never in the project,
 * never in a log, never in an answer. Off by default.
 */

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const { pathToFileURL } = require('node:url');
const sharing = require('./sharing');

const NAME = 'Workbench · KI';
const READERS = { direct: ['in', 'request', 'declined'], group: ['in'] };
const subtle = globalThis.crypto.subtle;
const ECDH = { name: 'ECDH', namedCurve: 'P-256' };
const ECDSA = { name: 'ECDSA', namedCurve: 'P-256' };

let K = null;
const keys = async () => (K = K || await import(pathToFileURL(path.join(__dirname, 'community-keys.mjs')).href));

const home = () => process.env.TRINITY_HOME || path.join(os.homedir(), '.trinity');
/** One file per community address and account: the switch and the device's keys. */
function fileOf(root) {
  const p = require('./community').personal(root);
  if (!p.communityUrl || !p.communityPerson) return '';
  const id = crypto.createHash('sha256').update(p.communityUrl + '|' + p.communityPerson.handle).digest('hex').slice(0, 20);
  return path.join(home(), 'community', `ki-${id}.json`);
}
function readState(root) { const f = fileOf(root); if (!f) return null; try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return null; } }
function writeState(root, s) {
  const f = fileOf(root);
  fs.mkdirSync(path.dirname(f), { recursive: true, mode: 0o700 });
  fs.writeFileSync(f, JSON.stringify(s, null, 2), { mode: 0o600 });
  try { fs.chmodSync(f, 0o600); } catch { /* windows */ }
}

/** The device's CryptoKeys from the stored JWKs (private halves not extractable once imported). */
async function deviceOf(s) {
  const d = s.device;
  return {
    id: d.id, pubX: d.pubX, pubS: d.pubS,
    x: { privateKey: await subtle.importKey('jwk', d.privX, ECDH, false, ['deriveBits']) },
    s: { privateKey: await subtle.importKey('jwk', d.privS, ECDSA, false, ['sign']) },
  };
}

function create(call, fail) {
  const ok = r => r.status >= 200 && r.status < 300;

  async function serverDevice(root, id) {
    const r = await call(root, 'GET', '/me/dm/devices');
    if (!ok(r)) return { error: fail(r) };
    return { device: (r.body.devices || []).find(d => d.id === id) || null };
  }

  async function state(root) {
    const s = readState(root);
    if (!s || !s.on || !s.device) return { ok: true, allowed: false, device: null, name: NAME };
    const k = await keys();
    const code = await k.deviceCode(s.device.pubX, s.device.pubS);
    const sd = await serverDevice(root, s.device.id);
    if (sd.error) return { ok: true, allowed: true, device: { id: s.device.id, state: 'unknown', code }, name: NAME, error: sd.error.error };
    return { ok: true, allowed: true, device: { id: s.device.id, state: sd.device ? sd.device.state : 'missing', code }, name: NAME };
  }

  async function allow(root) {
    if (!fileOf(root)) return { ok: false, error: 'signed-out' };
    const had = readState(root);
    if (had && had.on && had.device) {
      const sd = await serverDevice(root, had.device.id);
      if (sd.device && sd.device.state !== 'removed') return state(root);
    }
    const x = await subtle.generateKey(ECDH, true, ['deriveBits']);
    const sg = await subtle.generateKey(ECDSA, true, ['sign', 'verify']);
    const pub = async k => { const j = await subtle.exportKey('jwk', k); return { kty: 'EC', crv: 'P-256', x: j.x, y: j.y }; };
    const pubX = await pub(x.publicKey), pubS = await pub(sg.publicKey);
    const r = await call(root, 'POST', '/me/dm/devices', { pubX, pubS, mode: 'pending', name: NAME, kind: 'workbench' });
    if (r.status !== 201) return fail(r);
    writeState(root, { on: true, at: new Date().toISOString(), device: { id: r.body.id, pubX, pubS, privX: await subtle.exportKey('jwk', x.privateKey), privS: await subtle.exportKey('jwk', sg.privateKey) } });
    return state(root);
  }

  async function forbid(root) {
    const s = readState(root);
    if (s && s.device) await call(root, 'DELETE', `/me/dm/devices/${encodeURIComponent(s.device.id)}`).catch(() => null);
    const f = fileOf(root);
    if (f) fs.rmSync(f, { force: true });
    return { ok: true, allowed: false, device: null, name: NAME };
  }

  /** Metadata only: who, how many unread, when. Nothing of the content (the server has none in clear either). */
  async function list(root) {
    const [chats, reqs] = await Promise.all([call(root, 'GET', '/me/dm/conversations'), call(root, 'GET', '/me/dm/conversations?box=requests')]);
    if (!ok(chats)) return fail(chats);
    const row = c => ({ id: c.id, kind: c.kind, with: (c.members || c.people || []).map(m => m.handle).filter(Boolean), unread: c.unread || 0, lastAt: c.lastAt, state: c.state || c.me && c.me.state || undefined });
    return { ok: true, conversations: chats.body.conversations.map(row), requests: ok(reqs) ? reqs.body.conversations.map(row) : [], counts: chats.body.counts };
  }

  /** The device, when the person allowed it and approved it in the community; else why not, with the metadata. */
  async function gate(root) {
    const st = await state(root);
    if (st.allowed && st.device && st.device.state === 'active') return { dev: await deviceOf(readState(root)) };
    const meta = await list(root);
    return {
      stop: {
        ok: false, error: !st.allowed ? 'ki-not-allowed' : 'ki-waiting', device: st.device, ...(meta.ok ? { conversations: meta.conversations, requests: meta.requests, counts: meta.counts } : {}),
        show: { puzzle: 'settings', id: 'community/messages' },
        hint: !st.allowed ? 'The person allows it in Einstellungen › Konto › Nachrichten (trinity_show { puzzle: "settings", id: "community/messages" }).' : `The person approves the device „${NAME}“ on another device with the digits ${st.device.code}.`,
      },
    };
  }

  const detailOf = async (root, dev, conv) => { const r = await call(root, 'GET', `/me/dm/conversations/${encodeURIComponent(conv)}?device=${encodeURIComponent(dev.id)}`); return ok(r) ? r.body : null; };
  async function keyOf(dev, conv, epoch, d, cache) {
    const k = await keys();
    const id = conv + '|' + epoch;
    if (cache.has(id)) return cache.get(id);
    const w = (d.keys || []).find(x => x.epoch === epoch);
    if (!w) return null;
    if (!await k.wrapSigned(w.wrap, d.devices, { conv, epoch, recipient: dev.id })) throw new Error('wrap not signed');
    const ck = await k.unwrapWith(w.wrap, dev.x.privateKey, { conv, epoch, recipient: dev.id });
    cache.set(id, ck);
    return ck;
  }

  async function read(root, conv, { limit = 50 } = {}) {
    const g = await gate(root);
    if (g.stop) return g.stop;
    const d = await detailOf(root, g.dev, conv);
    if (!d) return { ok: false, error: 'not-found' };
    const k = await keys();
    const r = await call(root, 'GET', `/me/dm/conversations/${encodeURIComponent(conv)}/messages?limit=${Math.min(Math.max(Number(limit) || 50, 1), 200)}`);
    if (!ok(r)) return fail(r);
    const cache = new Map(), out = [];
    for (const m of r.body.messages.slice().reverse()) {
      const by = m.by && m.by.handle;
      if (m.state !== 'ok') { out.push({ id: m.id, by, at: m.at, state: m.state, text: null }); continue; }
      const ck = await keyOf(g.dev, conv, m.epoch, d, cache).catch(() => null);
      if (!ck) { out.push({ id: m.id, by, at: m.at, state: 'locked', text: null }); continue; }
      try {
        const o = await k.openMessage(ck, m, { conv, devices: d.devices });
        out.push({ id: m.id, by, at: m.at, state: 'ok', text: o.content.t || '', ref: o.content.ref || null, picture: !!o.content.img, signed: o.signed, edited: !!m.editedAt });
      } catch { out.push({ id: m.id, by, at: m.at, state: 'unreadable', text: null }); }
    }
    return { ok: true, id: conv, kind: d.kind, with: (d.members || []).map(x => x.handle), messages: out, note: 'Messages before this device was approved stay locked unless an approving device shared their keys.' };
  }

  const msgBody = (dev, s) => ({ id: s.id, device: dev.id, epoch: s.epoch, iv: s.iv, body: s.body, sig: s.sig, csig: s.csig, files: [] });
  const wrapAll = async (dev, ck, conv, epoch, recips) => { const k = await keys(); return Promise.all(recips.map(async x => ({ device: x.id, wrap: await k.wrapFor(ck, x.pubX, { conv, epoch, recipient: x.id, device: dev.id, privS: dev.s.privateKey }) }))); };

  /** A new key for everyone who reads the conversation (the server asks for it after members or devices changed). */
  async function rotate(root, dev, conv) {
    const k = await keys();
    const d = await detailOf(root, dev, conv);
    const readers = new Set(d.members.filter(m => READERS[d.kind].includes(m.state)).map(m => m.handle));
    const recips = d.devices.filter(x => x.state === 'active' && readers.has(x.handle)).map(x => ({ id: x.id, pubX: x.pubX }));
    for (const b of d.backups || []) if (readers.has(b.handle)) recips.push({ id: b.id, pubX: b.pub });
    const epoch = d.epoch + 1;
    const ck = await k.newConvKey();
    const body = { epoch, rotate: true, device: dev.id, keys: await wrapAll(dev, ck, conv, epoch, recips) };
    if (d.kind === 'group' && d.name) {
      const old = await keyOf(dev, conv, d.name.epoch, d, new Map()).catch(() => null);
      const name = old ? await k.openName(old, d.name, conv).catch(() => '') : '';
      const nm = await k.sealName(ck, name || 'Gruppe', { conv, epoch, privS: dev.s.privateKey });
      body.name = { iv: nm.iv, body: nm.body, sig: nm.sig };
    }
    return call(root, 'PUT', `/me/dm/conversations/${encodeURIComponent(conv)}/keys`, body);
  }

  async function send(root, conv, text, ref) {
    // Teilen: a reference (community.js refOf) may stand alone, as on the page
    if (ref === null) return { ok: false, error: 'ref', hint: 'ref: the ref that link gave.' };
    if (!String(text || '').trim() && !ref) return { ok: false, error: 'text' };
    const g = await gate(root);
    if (g.stop) return g.stop;
    const k = await keys();
    for (let tries = 0; tries < 2; tries++) {
      let d = await detailOf(root, g.dev, conv);
      if (!d) return { ok: false, error: 'not-found' };
      if (d.needsRotate) { await rotate(root, g.dev, conv); d = await detailOf(root, g.dev, conv); }
      const ck = await keyOf(g.dev, conv, d.epoch, d, new Map()).catch(() => null);
      if (!ck) return { ok: false, error: 'locked', hint: 'This device holds no key for the current state of the conversation yet; an open page of a member fills it in.' };
      const s = await k.sealMessage(ck, { t: String(text || ''), ...(ref ? { ref } : {}) }, { conv, epoch: d.epoch, device: g.dev.id, privS: g.dev.s.privateKey });
      const r = await call(root, 'POST', `/me/dm/conversations/${encodeURIComponent(conv)}/messages`, msgBody(g.dev, s));
      if (ok(r)) return { ok: true, id: s.id, conversation: conv };
      if (!(r.status === 409 && r.body && ['rotate', 'epoch'].includes(r.body.error))) return fail(r);
      await rotate(root, g.dev, conv);
    }
    return { ok: false, error: 'rotate' };
  }

  async function start(root, to, text, ref) {
    const handle = String(to || '').replace(/^@/, '');
    if (ref === null) return { ok: false, error: 'ref', hint: 'ref: the ref that link gave.' };
    if (!handle || (!String(text || '').trim() && !ref)) return { ok: false, error: !handle ? 'to' : 'text' };
    const g = await gate(root);
    if (g.stop) return g.stop;
    const k = await keys();
    const p = await call(root, 'GET', `/people/${encodeURIComponent(handle)}/dm`);
    if (!ok(p)) return fail(p);
    if (p.body.mode === 'no') return { ok: false, error: 'not-allowed', why: p.body.why };
    if (p.body.conversation) return send(root, p.body.conversation, text, ref);
    const recips = [];
    const mine = await call(root, 'GET', '/me/dm/devices');
    for (const d of (mine.body.devices || []).filter(x => x.state === 'active')) recips.push({ id: d.id, pubX: d.pubX });
    const back = await call(root, 'GET', '/me/dm/backup');
    if (back.status === 200) recips.push({ id: back.body.id, pubX: back.body.pub });
    for (const d of p.body.devices || []) recips.push({ id: d.id, pubX: d.pubX });
    if (p.body.backup) recips.push({ id: p.body.backup.id, pubX: p.body.backup.pub });
    const conv = k.newId('g');
    const ck = await k.newConvKey();
    const s = await k.sealMessage(ck, { t: String(text || ''), ...(ref ? { ref } : {}) }, { conv, epoch: 1, device: g.dev.id, privS: g.dev.s.privateKey });
    const r = await call(root, 'POST', '/me/dm/conversations', { id: conv, kind: 'direct', to: handle, device: g.dev.id, keys: await wrapAll(g.dev, ck, conv, 1, recips), message: msgBody(g.dev, s) });
    return r.status === 201 ? { ok: true, conversation: conv, request: p.body.mode === 'request' } : fail(r);
  }

  return { state, allow, forbid, list, read, send, start, NAME };
}

module.exports = { create, NAME };
