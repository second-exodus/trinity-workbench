// Copy of trinity-community web/keys.js (same owner, Second-Exodus; see LICENSE). The workbench's AI device for
// Nachrichten (engine/lib/community-dm.js) encrypts exactly like the community's page. Change it there, then copy it
// here. Under Node only the crypto part is used; the device storage at the end (IndexedDB) is never called.
/**
 * keys — S8b: the cryptography of Nachrichten, only with the browser's own Web Crypto (no own primitives).
 * The same file runs in Node (globalThis.crypto.subtle) for the tests; it touches no page and no storage except in the
 * part „Speicher des Geräts“ at the end (IndexedDB, only in the browser).
 *
 * Per device: one key pair for exchange (ECDH P-256) and one for signatures (ECDSA P-256), made in the browser, the
 * private halves not extractable, kept in IndexedDB. Per conversation and epoch: one AES-GCM key (256 bit), wrapped for
 * every device and backup that may read it: an ephemeral ECDH P-256 key with the recipient's public key → HKDF-SHA-256
 * (random salt, info naming conversation, epoch and recipient) → AES-GCM over the raw key. The wrapping device signs.
 * A message: AES-GCM with the conversation key, additional data naming conversation, epoch, device and id; the device
 * signs the plaintext (checked by the server only when someone reports it, with a random nonce inside so nobody can
 * test guesses) and the ciphertext (checked on every write). The backup (E8 A): a further ECDH key pair per account;
 * conversation keys are wrapped for its public half too; its private half is sealed with a key from the backup code
 * (24 characters, ~120 bit) via PBKDF2-SHA-256 with 600 000 rounds.
 *
 * Why P-256 and not X25519: the same curve in every browser and in Node 20, for exchange and signatures alike.
 * Known limits (docs/nachrichten.md): no forward secrecy per message like Signal; the page that encrypts comes from the
 * server; the public keys come from the server too („Schlüssel prüfen“ compares them on another way).
 */

const subtle = globalThis.crypto.subtle;
const enc = new TextEncoder();
const dec = new TextDecoder();
const ECDH = { name: 'ECDH', namedCurve: 'P-256' };
const ECDSA = { name: 'ECDSA', namedCurve: 'P-256' };
export const PBKDF2_ROUNDS = 600000;

// ── base64url ─────────────────────────────────────────────────────────────────────────────────────────────────────
export function b64(buf) {
  const bytes = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
export function unb64(s) {
  const bin = atob(String(s).replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((String(s).length + 3) % 4));
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}
export const random = n => globalThis.crypto.getRandomValues(new Uint8Array(n));
export const newId = prefix => prefix + '-' + b64(random(12));
const pubJwk = async k => { const j = await subtle.exportKey('jwk', k); return { kty: 'EC', crv: 'P-256', x: j.x, y: j.y }; };

// ── the bytes that are signed: the same as lib/dm.js builds ──────────────────────────────────────────────────────
export const BYTES = {
  msg: ({ conv, id, epoch, device, v, plain }) => `tc-dm-msg-v1\n${conv}\n${id}\n${epoch}\n${device}\n${v}\n${plain}`,
  ct: ({ conv, id, epoch, device, v, iv, body }) => `tc-dm-ct-v1\n${conv}\n${id}\n${epoch}\n${device}\n${v}\n${iv}\n${body}`,
  react: ({ message, epoch, device, iv, body }) => `tc-dm-react-v1\n${message}\n${epoch}\n${device}\n${iv}\n${body}`,
  wrap: ({ conv, epoch, recipient, c }) => `tc-dm-wrap-v1\n${conv}\n${epoch}\n${recipient}\n${c}`,
  approve: ({ account, device, pubX, pubS }) => `tc-dm-approve-v1\n${account}\n${device}\n${pubX.x}.${pubX.y}\n${pubS.x}.${pubS.y}`,
  backup: ({ account, pub }) => `tc-dm-backup-v1\n${account}\n${pub.x}.${pub.y}`,
  name: ({ conv, epoch, iv, body }) => `tc-dm-name-v1\n${conv}\n${epoch}\n${iv}\n${body}`,
};

export async function sign(privS, text) { return b64(await subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, privS, enc.encode(text))); }
export async function verify(pubSJwk, text, sig) {
  try {
    const k = await subtle.importKey('jwk', pubSJwk, ECDSA, false, ['verify']);
    return await subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, k, unb64(sig), enc.encode(text));
  } catch { return false; }   // a broken key or signature counts as not signed
}

// ── devices ───────────────────────────────────────────────────────────────────────────────────────────────────────
/** A new device: two key pairs whose private halves never leave Web Crypto (not extractable). */
export async function newDevice() {
  const x = await subtle.generateKey(ECDH, false, ['deriveBits']);
  const s = await subtle.generateKey(ECDSA, false, ['sign', 'verify']);
  return { x, s, pubX: await pubJwk(x.publicKey), pubS: await pubJwk(s.publicKey) };
}
const pubText = (pubX, pubS) => `${pubX.x}.${pubX.y}|${pubS.x}.${pubS.y}`;
/** The four digits both devices show when one approves the other (design 6). */
export async function deviceCode(pubX, pubS) {
  const h = new Uint8Array(await subtle.digest('SHA-256', enc.encode('tc-dm-code-v1|' + pubText(pubX, pubS))));
  return String(((h[0] << 24 >>> 0) + (h[1] << 16) + (h[2] << 8) + h[3]) % 10000).padStart(4, '0');
}
/**
 * „Schlüssel prüfen“ (E9 A): twelve groups of five digits over all devices of the people in a conversation. Both sides
 * see the same digits when the server gave both the same keys.
 */
export async function safetyNumber(devices) {
  const list = devices.map(d => pubText(d.pubX, d.pubS)).sort().join('\n');
  const h = new Uint8Array(await subtle.digest('SHA-512', enc.encode('tc-dm-safety-v1\n' + list)));
  const out = [];
  for (let i = 0; i < 12; i++) {
    const o = i * 5;
    const n = (((h[o] * 256 + h[o + 1]) * 256 + h[o + 2]) * 256 + h[o + 3]) * 256 + h[o + 4];
    out.push(String(n % 100000).padStart(5, '0'));
  }
  return out;
}

// ── conversation keys ─────────────────────────────────────────────────────────────────────────────────────────────
/** A new conversation key. Extractable, because it is wrapped for the other devices; it lives only in memory. */
export const newConvKey = () => subtle.generateKey({ name: 'AES-GCM', length: 256 }, true, ['encrypt', 'decrypt']);
const wrapInfo = (conv, epoch, recipient) => `tc-dm-wrap-v1|${conv}|${epoch}|${recipient}`;

async function wrapKeyFrom(bits, salt, info, usage) {
  const hk = await subtle.importKey('raw', bits, 'HKDF', false, ['deriveKey']);
  return subtle.deriveKey({ name: 'HKDF', hash: 'SHA-256', salt, info: enc.encode(info) }, hk, { name: 'AES-GCM', length: 256 }, false, [usage]);
}
/** The conversation key wrapped for one recipient (a device or a backup), signed by the wrapping device. */
export async function wrapFor(convKey, recipientPubX, { conv, epoch, recipient, device, privS }) {
  const eph = await subtle.generateKey(ECDH, true, ['deriveBits']);
  const pub = await subtle.importKey('jwk', recipientPubX, ECDH, false, []);
  const bits = await subtle.deriveBits({ name: 'ECDH', public: pub }, eph.privateKey, 256);
  const salt = random(16), iv = random(12);
  const info = wrapInfo(conv, epoch, recipient);
  const wk = await wrapKeyFrom(bits, salt, info, 'encrypt');
  const raw = await subtle.exportKey('raw', convKey);
  const c = b64(await subtle.encrypt({ name: 'AES-GCM', iv, additionalData: enc.encode(info) }, wk, raw));
  return { e: await pubJwk(eph.publicKey), s: b64(salt), i: b64(iv), c, by: device, sig: await sign(privS, BYTES.wrap({ conv, epoch, recipient, c })) };
}
/** The conversation key from a wrap, with my private exchange key (a device's or the backup's). */
export async function unwrapWith(wrap, myPrivX, { conv, epoch, recipient }) {
  const pub = await subtle.importKey('jwk', wrap.e, ECDH, false, []);
  const bits = await subtle.deriveBits({ name: 'ECDH', public: pub }, myPrivX, 256);
  const info = wrapInfo(conv, epoch, recipient);
  const wk = await wrapKeyFrom(bits, unb64(wrap.s), info, 'decrypt');
  const raw = await subtle.decrypt({ name: 'AES-GCM', iv: unb64(wrap.i), additionalData: enc.encode(info) }, wk, unb64(wrap.c));
  return subtle.importKey('raw', raw, { name: 'AES-GCM' }, true, ['encrypt', 'decrypt']);
}
/** Does a wrap carry the signature of the device it names? devices: [{ id, pubS }] of the people in the conversation. */
export async function wrapSigned(wrap, devices, { conv, epoch, recipient }) {
  const d = devices.find(x => x.id === wrap.by);
  return !!d && verify(d.pubS, BYTES.wrap({ conv, epoch, recipient, c: wrap.c }), wrap.sig);
}

// ── messages, names, reactions ────────────────────────────────────────────────────────────────────────────────────
const aad = (...parts) => enc.encode(parts.join('|'));
export async function seal(key, obj, ad) {
  const iv = random(12);
  return { iv: b64(iv), body: b64(await subtle.encrypt({ name: 'AES-GCM', iv, additionalData: aad(...ad) }, key, enc.encode(JSON.stringify(obj)))) };
}
export async function open(key, iv, body, ad) {
  return JSON.parse(dec.decode(await subtle.decrypt({ name: 'AES-GCM', iv: unb64(iv), additionalData: aad(...ad) }, key, unb64(body))));
}

/**
 * A message ready to send: { id, epoch, iv, body, sig, csig, plain }. content: { t: text, ref, img }. plain is the
 * JSON the plaintext signature covers (with a random nonce), kept by the browser for reporting.
 */
export async function sealMessage(key, content, { conv, epoch, device, privS, id = newId('m'), v = 1 }) {
  const obj = { v: 1, n: b64(random(16)), t: String(content.t || ''), ref: content.ref || null, img: content.img || null };
  const plain = JSON.stringify(obj);
  const iv = random(12);
  const body = b64(await subtle.encrypt({ name: 'AES-GCM', iv, additionalData: aad(conv, epoch, device, id) }, key, enc.encode(plain)));
  const ivs = b64(iv);
  return {
    id, epoch, v, iv: ivs, body, plain,
    sig: await sign(privS, BYTES.msg({ conv, id, epoch, device, v, plain })),
    csig: await sign(privS, BYTES.ct({ conv, id, epoch, device, v, iv: ivs, body })),
  };
}
/** A message as it comes: its content and the plaintext; the plaintext signature is checked against the device. */
export async function openMessage(key, m, { conv, devices = null }) {
  const plain = dec.decode(await subtle.decrypt({ name: 'AES-GCM', iv: unb64(m.iv), additionalData: aad(conv, m.epoch, m.device, m.id) }, key, unb64(m.body)));
  const content = JSON.parse(plain);
  let signed = null;
  if (devices) {
    const d = devices.find(x => x.id === m.device);
    signed = !!d && await verify(d.pubS, BYTES.msg({ conv, id: m.id, epoch: m.epoch, device: m.device, v: m.v || 1, plain }), m.sig);
  }
  return { content, plain, signed };
}
export async function sealName(key, name, { conv, epoch, privS }) {
  const x = await seal(key, { name: String(name) }, [conv, epoch, 'name']);
  return { ...x, epoch, sig: await sign(privS, BYTES.name({ conv, epoch, iv: x.iv, body: x.body })) };
}
export async function openName(key, n, conv) { return (await open(key, n.iv, n.body, [conv, n.epoch, 'name'])).name; }
export async function sealReaction(key, sign0, { conv, epoch, message, device, privS }) {
  const x = await seal(key, { s: sign0 }, [conv, epoch, message, 'reaction']);
  return { ...x, epoch, csig: await sign(privS, BYTES.react({ message, epoch, device, iv: x.iv, body: x.body })) };
}
export async function openReaction(key, r, { conv, message }) { return (await open(key, r.iv, r.body, [conv, r.epoch, message, 'reaction'])).s; }

// ── pictures (E1 B): bytes encrypted with a key of their own, the key travels inside the message ──────────────────
export async function sealBytes(bytes, fileAd = 'img') {
  const key = await subtle.generateKey({ name: 'AES-GCM', length: 256 }, true, ['encrypt', 'decrypt']);
  const iv = random(12);
  const ct = new Uint8Array(await subtle.encrypt({ name: 'AES-GCM', iv, additionalData: enc.encode(fileAd) }, key, bytes));
  return { ct, k: b64(await subtle.exportKey('raw', key)), iv: b64(iv) };
}
export async function openBytes(ct, k, iv, fileAd = 'img') {
  const key = await subtle.importKey('raw', unb64(k), { name: 'AES-GCM' }, false, ['decrypt']);
  return new Uint8Array(await subtle.decrypt({ name: 'AES-GCM', iv: unb64(iv), additionalData: enc.encode(fileAd) }, key, ct));
}

// ── the backup (E8 A) ─────────────────────────────────────────────────────────────────────────────────────────────
const CODE_CHARS = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';   // 32 characters without 0, O, 1, I: 5 bit each
/** 24 characters in six groups of four, about 120 bit; only the browser ever sees it. */
export function newBackupCode() {
  const r = random(24);
  let s = '';
  for (let i = 0; i < 24; i++) s += CODE_CHARS[r[i] & 31];
  return s.match(/.{4}/g).join('-');
}
export const normalizeCode = s => String(s || '').toUpperCase().replace(/[^0-9A-Z]/g, '').replace(/O/g, '0').replace(/[IL]/g, '1');
const codeOk = s => normalizeCode(s).length === 24;
async function fromCode(code, salt, rounds) {
  const base = await subtle.importKey('raw', enc.encode('tc-dm-backup-v1|' + normalizeCode(code)), 'PBKDF2', false, ['deriveBits']);
  const bits = new Uint8Array(await subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations: rounds }, base, 512));
  const seal0 = await subtle.importKey('raw', bits.slice(0, 32), { name: 'AES-GCM' }, false, ['encrypt', 'decrypt']);
  // a second value from the same code proves to the server that someone knows it (it keeps only a hash)
  const auth = b64(new Uint8Array(await subtle.digest('SHA-256', bits.slice(32))));
  return { seal: seal0, auth };
}
/**
 * A new backup for an account: its key pair, the private half sealed with the code. → { pub, sealed, auth, priv }.
 * priv (not extractable) stays in memory only for wrapping right now; the sealed form goes to the server.
 */
export async function newBackup(code, { rounds = PBKDF2_ROUNDS } = {}) {
  if (!codeOk(code)) throw new Error('code');
  const pair = await subtle.generateKey(ECDH, true, ['deriveBits']);
  const salt = random(16), iv = random(12);
  const k = await fromCode(code, salt, rounds);
  const pkcs8 = await subtle.exportKey('pkcs8', pair.privateKey);
  const ct = await subtle.encrypt({ name: 'AES-GCM', iv, additionalData: enc.encode('tc-dm-backup-v1') }, k.seal, pkcs8);
  return { pub: await pubJwk(pair.publicKey), sealed: { salt: b64(salt), iv: b64(iv), ct: b64(ct), iter: rounds }, auth: k.auth };
}
/** Opens a backup with the code: its private key (not extractable) and the proof for the server; throws on a wrong code. */
export async function openBackup(code, sealed) {
  if (!codeOk(code)) throw new Error('code');
  const k = await fromCode(code, unb64(sealed.salt), sealed.iter);
  const pkcs8 = await subtle.decrypt({ name: 'AES-GCM', iv: unb64(sealed.iv), additionalData: enc.encode('tc-dm-backup-v1') }, k.seal, unb64(sealed.ct));
  return { priv: await subtle.importKey('pkcs8', pkcs8, ECDH, false, ['deriveBits']), auth: k.auth };
}

// ── Speicher des Geräts (browser only): the device's key pairs in IndexedDB, one record per account ───────────────
const DB = 'trinity-community-nachrichten';
function db() {
  return new Promise((settle, fail) => {
    const r = indexedDB.open(DB, 1);
    const timer = setTimeout(() => fail(new Error('storage')), 8000);   // blocked storage never answers
    r.onupgradeneeded = () => r.result.createObjectStore('devices');
    r.onsuccess = () => { clearTimeout(timer); settle(r.result); };
    r.onerror = () => { clearTimeout(timer); fail(r.error); };
    r.onblocked = () => { clearTimeout(timer); fail(new Error('storage')); };
  });
}
async function tx(mode, fn) {
  const d = await db();
  return new Promise((settle, fail) => {
    const t = d.transaction('devices', mode);
    const out = fn(t.objectStore('devices'));
    t.oncomplete = () => { d.close(); settle(out && 'result' in out ? out.result : undefined); };
    t.onerror = () => { d.close(); fail(t.error); };
  });
}
/** The device of this browser for an account: { id, x, s, pubX, pubS } (CryptoKeys stay not extractable), or null. */
export async function loadDevice(account) { return (await tx('readonly', s => s.get(account))) || null; }
export const saveDevice = (account, d) => tx('readwrite', s => s.put({ id: d.id, x: d.x, s: d.s, pubX: d.pubX, pubS: d.pubS, createdAt: d.createdAt || new Date().toISOString() }, account));
export const forgetDevice = account => tx('readwrite', s => s.delete(account));
