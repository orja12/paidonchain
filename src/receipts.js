// Signed verification receipts for PaidOnChain. Zero dependencies: Ed25519 via the Web Crypto API
// (Node 20+, Cloudflare Workers, Deno, Bun and current browsers).
//
// A receipt is a signed statement of what a PaidOnChain verifier answered for (chain, tx, order_id)
// at a point in time. It does NOT stop the same tx being claimed for a second order on its own:
// your app must still store accepted tx hashes (see the docs).
//
// Receipt shape (version 1):
// {
//   "v": 1, "alg": "EdDSA", "kid": "<key id>",
//   "payload": { flat object: strings, booleans, integers or null },
//   "sig": "<base64url Ed25519 signature over receiptSigningBytes(payload)>"
// }

export const RECEIPT_VERSION = 1;
export const RECEIPT_DOMAIN = "paidonchain-receipt-v1\n";
const ED = { name: "Ed25519" };

const subtle = () => {
  const s = globalThis.crypto?.subtle;
  if (!s) throw new Error("Web Crypto (crypto.subtle) is not available in this runtime");
  return s;
};

export function b64urlEncode(bytes) {
  let s = ""; for (const b of new Uint8Array(bytes)) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}
export function b64urlDecode(str) {
  if (typeof str !== "string" || !/^[A-Za-z0-9_-]*$/.test(str)) throw new Error("invalid base64url");
  const b = atob(str.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((str.length + 3) % 4));
  return Uint8Array.from(b, c => c.charCodeAt(0));
}

/**
 * Canonical JSON for a FLAT payload: keys sorted by code point, no whitespace.
 * Values must be strings, booleans, null or safe integers (no floats, objects or arrays),
 * so every implementation produces identical bytes.
 */
export function canonicalize(payload) {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) throw new Error("payload must be a plain object");
  const keys = Object.keys(payload).sort();
  return "{" + keys.map(k => {
    const v = payload[k];
    const ok = v === null || typeof v === "string" || typeof v === "boolean" || (typeof v === "number" && Number.isSafeInteger(v));
    if (!ok) throw new Error(`payload field "${k}" must be a string, boolean, null or safe integer`);
    return JSON.stringify(k) + ":" + JSON.stringify(v);
  }).join(",") + "}";
}

/** The exact bytes that are signed: a fixed domain-separation prefix + canonical payload. */
export function receiptSigningBytes(payload) {
  return new TextEncoder().encode(RECEIPT_DOMAIN + canonicalize(payload));
}

export async function importPrivate(key) {
  if (key && typeof key === "object" && key.type === "private") return key; // CryptoKey
  const jwk = typeof key === "string" ? JSON.parse(key) : key;
  if (!jwk || jwk.kty !== "OKP" || jwk.crv !== "Ed25519" || !jwk.d || !jwk.x) throw new Error("signing key must be an Ed25519 private JWK (kty OKP, crv Ed25519, d, x)");
  return subtle().importKey("jwk", { kty: "OKP", crv: "Ed25519", d: jwk.d, x: jwk.x }, ED, false, ["sign"]);
}
export async function importPublic(jwk) {
  if (!jwk || jwk.kty !== "OKP" || jwk.crv !== "Ed25519" || typeof jwk.x !== "string") throw new Error("public key must be an Ed25519 JWK (kty OKP, crv Ed25519, x)");
  return subtle().importKey("jwk", { kty: "OKP", crv: "Ed25519", x: jwk.x }, ED, false, ["verify"]);
}

/**
 * Sign a payload. `key` is an Ed25519 private JWK (object or JSON string) or a private CryptoKey.
 * The key id is written into both the envelope and the signed payload, so it cannot be swapped.
 */
export async function signReceipt({ payload, key, kid }) {
  if (typeof kid !== "string" || !/^[A-Za-z0-9._:-]{1,64}$/.test(kid)) throw new Error("kid must be 1-64 characters [A-Za-z0-9._:-]");
  const p = { ...payload, kid, v: RECEIPT_VERSION };
  const priv = await importPrivate(key);
  const sig = await subtle().sign(ED, priv, receiptSigningBytes(p));
  return { v: RECEIPT_VERSION, alg: "EdDSA", kid, payload: p, sig: b64urlEncode(sig) };
}

const fail = (reason, payload) => ({ valid: false, reason, ...(payload ? { payload } : {}) });

/**
 * Verify a receipt offline. Never throws for bad receipts; returns { valid, reason?, payload? }.
 *
 * options:
 *  - keys: a JWKS object ({ keys: [...] }, e.g. the issuer's /.well-known/paidonchain-keys.json) or an array of JWKs
 *  - publicKey: a single Ed25519 public JWK (alternative to `keys`; its kid must match if it has one)
 *  - orderId / tx / chain / to: expected values (compared exactly; tx and to case-insensitively)
 *  - requireOk: also require payload.ok === true
 *  - maxAgeSeconds: reject receipts whose checked_at is older than this
 *  - now: Date or ms timestamp used for age checks (default: current time)
 *  - clockSkewSeconds: tolerated future skew for checked_at (default 300)
 */
export async function checkVerifyReceipt(receipt, options = {}) {
  const { keys, publicKey, orderId, tx, chain, to, requireOk = false, maxAgeSeconds, now = Date.now(), clockSkewSeconds = 300 } = options;
  let r = receipt;
  if (typeof r === "string") { try { r = JSON.parse(r); } catch { return fail("MALFORMED"); } }
  if (!r || typeof r !== "object" || !r.payload || typeof r.payload !== "object" || typeof r.sig !== "string") return fail("MALFORMED");
  if (r.v !== RECEIPT_VERSION || r.payload.v !== RECEIPT_VERSION) return fail("UNSUPPORTED_VERSION");
  if (r.alg !== "EdDSA") return fail("UNSUPPORTED_ALG");
  if (typeof r.kid !== "string" || r.kid !== r.payload.kid) return fail("KID_MISMATCH");

  let candidates = [];
  if (publicKey) candidates = [publicKey];
  else if (Array.isArray(keys)) candidates = keys;
  else if (keys && Array.isArray(keys.keys)) candidates = keys.keys;
  else return fail("NO_KEYS");
  const jwk = candidates.find(k => k && (k.kid === r.kid || (publicKey && k.kid == null)));
  if (!jwk) return fail("UNKNOWN_KID");

  let ok = false;
  try {
    const pub = await importPublic(jwk);
    ok = await subtle().verify(ED, pub, b64urlDecode(r.sig), receiptSigningBytes(r.payload));
  } catch { return fail("BAD_SIGNATURE"); }
  if (!ok) return fail("BAD_SIGNATURE");

  const p = r.payload;
  if (orderId != null && p.order_id !== String(orderId)) return fail("ORDER_MISMATCH", p);
  if (tx != null && String(p.tx).toLowerCase() !== String(tx).toLowerCase()) return fail("TX_MISMATCH", p);
  if (chain != null && p.chain !== chain) return fail("CHAIN_MISMATCH", p);
  if (to != null && String(p.to).toLowerCase() !== String(to).toLowerCase()) return fail("TO_MISMATCH", p);
  if (requireOk && p.ok !== true) return fail("NOT_OK", p);
  const nowMs = now instanceof Date ? now.getTime() : Number(now);
  const checked = Date.parse(p.checked_at);
  if (Number.isNaN(checked)) return fail("MALFORMED", p);
  if (checked - nowMs > clockSkewSeconds * 1000) return fail("FUTURE_DATED", p);
  if (maxAgeSeconds != null && nowMs - checked > maxAgeSeconds * 1000) return fail("EXPIRED", p);
  return { valid: true, payload: p };
}

/** Public JWK (no private part) for a private Ed25519 JWK, labelled with kid. */
export function publicJwkFrom(privateJwk, kid) {
  const j = typeof privateJwk === "string" ? JSON.parse(privateJwk) : privateJwk;
  if (!j || j.kty !== "OKP" || j.crv !== "Ed25519" || !j.x) throw new Error("not an Ed25519 JWK");
  return { kty: "OKP", crv: "Ed25519", x: j.x, kid, alg: "EdDSA", use: "sig" };
}
