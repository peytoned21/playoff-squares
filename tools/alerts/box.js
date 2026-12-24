// Sealed sign-ups and the sealed store. The phone encrypts its sign-up to our public key (src/app.js does the same steps),
// so the mailbox it travels through, and this public repo, only ever hold unreadable text.
const { webcrypto: { subtle }, createHash, randomBytes, createCipheriv, createDecipheriv } = require('crypto');
const b = x => Buffer.from(x, 'base64url'), EC = { name: 'ECDH', namedCurve: 'P-256' };
async function open(jwk, text) {
  const { e, i, c } = JSON.parse(text), prv = await subtle.importKey('jwk', jwk, EC, false, ['deriveBits']);
  const bits = await subtle.deriveBits({ name: 'ECDH', public: await subtle.importKey('raw', b(e), EC, false, []) }, prv, 256);
  const k = await subtle.importKey('raw', await subtle.digest('SHA-256', bits), 'AES-GCM', false, ['decrypt']);
  return JSON.parse(Buffer.from(await subtle.decrypt({ name: 'AES-GCM', iv: b(i) }, k, b(c))).toString());
}
const key = jwk => createHash('sha256').update('store:' + jwk.d).digest();
function lock(jwk, obj) { const iv = randomBytes(12), c = createCipheriv('aes-256-gcm', key(jwk), iv), d = Buffer.concat([c.update(JSON.stringify(obj)), c.final()]); return Buffer.concat([iv, c.getAuthTag(), d]).toString('base64') + '\n'; }
function unlock(jwk, text) { const r = Buffer.from(text, 'base64'), c = createDecipheriv('aes-256-gcm', key(jwk), r.subarray(0, 12)); c.setAuthTag(r.subarray(12, 28)); return JSON.parse(Buffer.concat([c.update(r.subarray(28)), c.final()]).toString()); }
module.exports = { open, lock, unlock };
