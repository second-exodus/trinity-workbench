'use strict';

/**
 * sealed-box — libsodium's crypto_box_seal, which GitHub wants for the secrets of a repo (PUT
 * /repos/{owner}/{repo}/actions/secrets/{name}: the value sealed with the repo's public key, base64).
 *
 *   seal(message, publicKey)  → Buffer   ephemeral pk (32) ‖ box(message, nonce, publicKey, ephemeral sk)
 *   open(sealed, publicKey, secretKey) → Buffer | null   (for the tests: the way back)
 *   blake2b(data, outLen)     → Buffer   BLAKE2b after RFC 7693, unkeyed, any output length 1–64
 *
 * nonce = BLAKE2b-192(ephemeral pk ‖ recipient pk), as libsodium does. The box itself is tweetnacl's (x25519,
 * xsalsa20-poly1305; the package tweetnacl 1.0.3, Unlicense). Node has no BLAKE2b with 24 bytes (blake2b512 only),
 * so it is here, checked against Python's hashlib.blake2b in engine/test/sealed-box.test.js.
 */

const nacl = require('tweetnacl');

// ── BLAKE2b (RFC 7693), on BigInt words — small inputs only (keys, nonces), speed does not matter here ──
const M64 = (1n << 64n) - 1n;
const IV = [0x6a09e667f3bcc908n, 0xbb67ae8584caa73bn, 0x3c6ef372fe94f82bn, 0xa54ff53a5f1d36f1n,
  0x510e527fade682d1n, 0x9b05688c2b3e6c1fn, 0x1f83d9abfb41bd6bn, 0x5be0cd19137e2179n];
const SIGMA = [
  [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15], [14, 10, 4, 8, 9, 15, 13, 6, 1, 12, 0, 2, 11, 7, 5, 3],
  [11, 8, 12, 0, 5, 2, 15, 13, 10, 14, 3, 6, 7, 1, 9, 4], [7, 9, 3, 1, 13, 12, 11, 14, 2, 6, 5, 10, 4, 0, 15, 8],
  [9, 0, 5, 7, 2, 4, 10, 15, 14, 1, 11, 12, 6, 8, 3, 13], [2, 12, 6, 10, 0, 11, 8, 3, 4, 13, 7, 5, 15, 14, 1, 9],
  [12, 5, 1, 15, 14, 13, 4, 10, 0, 7, 6, 3, 9, 2, 8, 11], [13, 11, 7, 14, 12, 1, 3, 9, 5, 0, 15, 4, 8, 6, 2, 10],
  [6, 15, 14, 9, 11, 3, 0, 8, 12, 2, 13, 7, 1, 4, 10, 5], [10, 2, 8, 4, 7, 6, 1, 5, 15, 11, 9, 14, 3, 12, 13, 0],
];
const rotr = (x, n) => ((x >> BigInt(n)) | (x << BigInt(64 - n))) & M64;

function compress(h, block, t, last) {
  const m = []; for (let i = 0; i < 16; i++) m.push(block.readBigUInt64LE(i * 8));
  const v = [...h, ...IV];
  v[12] ^= t & M64; v[13] ^= (t >> 64n) & M64;
  if (last) v[14] ^= M64;
  const G = (a, b, c, d, x, y) => {
    v[a] = (v[a] + v[b] + x) & M64; v[d] = rotr(v[d] ^ v[a], 32);
    v[c] = (v[c] + v[d]) & M64; v[b] = rotr(v[b] ^ v[c], 24);
    v[a] = (v[a] + v[b] + y) & M64; v[d] = rotr(v[d] ^ v[a], 16);
    v[c] = (v[c] + v[d]) & M64; v[b] = rotr(v[b] ^ v[c], 63);
  };
  for (let r = 0; r < 12; r++) {
    const s = SIGMA[r % 10];
    G(0, 4, 8, 12, m[s[0]], m[s[1]]); G(1, 5, 9, 13, m[s[2]], m[s[3]]); G(2, 6, 10, 14, m[s[4]], m[s[5]]); G(3, 7, 11, 15, m[s[6]], m[s[7]]);
    G(0, 5, 10, 15, m[s[8]], m[s[9]]); G(1, 6, 11, 12, m[s[10]], m[s[11]]); G(2, 7, 8, 13, m[s[12]], m[s[13]]); G(3, 4, 9, 14, m[s[14]], m[s[15]]);
  }
  for (let i = 0; i < 8; i++) h[i] ^= v[i] ^ v[i + 8];
}

function blake2b(data, outLen = 64) {
  if (!Number.isInteger(outLen) || outLen < 1 || outLen > 64) throw new RangeError('outLen 1–64');
  const input = Buffer.from(data);
  const h = [...IV];
  h[0] ^= 0x01010000n ^ BigInt(outLen);   // no key, fanout 1, depth 1
  let t = 0n, i = 0;
  while (input.length - i > 128) { t += 128n; compress(h, input.subarray(i, i + 128), t, false); i += 128; }
  const rest = Buffer.alloc(128); input.copy(rest, 0, i);
  t += BigInt(input.length - i);
  compress(h, rest, t, true);
  const out = Buffer.alloc(64); h.forEach((w, k) => out.writeBigUInt64LE(w, k * 8));
  return out.subarray(0, outLen);
}

const nonceOf = (epk, pk) => blake2b(Buffer.concat([Buffer.from(epk), Buffer.from(pk)]), nacl.box.nonceLength);

function seal(message, publicKey) {
  const pk = Uint8Array.from(Buffer.from(publicKey));
  if (pk.length !== nacl.box.publicKeyLength) throw new RangeError('public key: 32 bytes');
  const e = nacl.box.keyPair();
  const box = nacl.box(Uint8Array.from(Buffer.from(message)), Uint8Array.from(nonceOf(e.publicKey, pk)), pk, e.secretKey);
  e.secretKey.fill(0);
  return Buffer.concat([Buffer.from(e.publicKey), Buffer.from(box)]);
}

function open(sealed, publicKey, secretKey) {
  const s = Buffer.from(sealed);
  if (s.length < nacl.box.publicKeyLength + nacl.box.overheadLength) return null;
  const epk = s.subarray(0, 32);
  const m = nacl.box.open(Uint8Array.from(s.subarray(32)), Uint8Array.from(nonceOf(epk, publicKey)), Uint8Array.from(epk), Uint8Array.from(Buffer.from(secretKey)));
  return m ? Buffer.from(m) : null;
}

module.exports = { seal, open, blake2b };
