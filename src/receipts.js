// Signed verification receipts for PaidOnChain. Zero dependencies: Ed25519 via the Web Crypto API
// (Node 20+, Cloudflare Workers, Deno, Bun and current browsers).
//
// A receipt is a signed statement of what a PaidOnChain verifier answered for (chain, tx, order_id)
// at a point in time. It does NOT stop the same tx being claimed for a second order on its own:
// your app must still store accepted tx hashes (see the docs).
//
// Receipt shape:
// {
//   "v": 1 | 2, "alg": "EdDSA", "kid": "<key id>",
//   "payload": { flat object: strings, booleans, integers or null },
//   "sig": "<base64url Ed25519 signature over receiptSigningBytes(payload)>"
// }
// Version 2 is signed under its own domain prefix (so v1 and v2 bytes can never be confused) and adds
// audit fields (from, senders, token_address, decimals, block_hash, block_time, log_index, finality,
// account, request_digest) plus `seq` and `prev`: each receipt of an account names the hash of the one
// before it, so a gap, a reordering or an edited receipt in an exported journal is detectable.
// Version 1 receipts keep verifying.

export const RECEIPT_VERSION = 1;
export const RECEIPT_VERSIONS = [1, 2];
export const RECEIPT_DOMAIN = "paidonchain-receipt-v1\n";
export const RECEIPT_DOMAIN_V2 = "paidonchain-receipt-v2\n";
export const STATEMENT_DOMAIN = "paidonchain-statement-v1\n";
const DOMAINS = { 1: RECEIPT_DOMAIN, 2: RECEIPT_DOMAIN_V2 };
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

/** The exact bytes that are signed: a fixed domain-separation prefix (per version) + canonical payload. */
export function receiptSigningBytes(payload) {
  const v = payload && payload.v === 2 ? 2 : 1;
  return new TextEncoder().encode(DOMAINS[v] + canonicalize(payload));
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
export async function signReceipt({ payload, key, kid, v = RECEIPT_VERSION }) {
  if (typeof kid !== "string" || !/^[A-Za-z0-9._:-]{1,64}$/.test(kid)) throw new Error("kid must be 1-64 characters [A-Za-z0-9._:-]");
  if (!RECEIPT_VERSIONS.includes(v)) throw new Error("v must be 1 or 2");
  const p = { ...payload, kid, v };
  const priv = await importPrivate(key);
  const sig = await subtle().sign(ED, priv, receiptSigningBytes(p));
  return { v, alg: "EdDSA", kid, payload: p, sig: b64urlEncode(sig) };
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
  if (!RECEIPT_VERSIONS.includes(r.v) || r.payload.v !== r.v) return fail("UNSUPPORTED_VERSION");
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

// ---------------------------------------------------------------- journal and statements

const hex = buf => [...new Uint8Array(buf)].map(b => b.toString(16).padStart(2, "0")).join("");
const sha256 = async bytes => hex(await subtle().digest("SHA-256", bytes));
const concat = (...parts) => { const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0)); let o = 0; for (const p of parts) { out.set(p, o); o += p.length; } return out; };
const fromHex = h => Uint8Array.from(h.match(/../g).map(b => parseInt(b, 16)));

/** Hash that links receipts in a journal: SHA-256 (hex) of the receipt's signing bytes followed by its signature. */
export async function receiptHash(receipt) {
  const r = typeof receipt === "string" ? JSON.parse(receipt) : receipt;
  return sha256(concat(receiptSigningBytes(r.payload), new TextEncoder().encode("\n" + r.sig)));
}

/**
 * Merkle root (hex) over receipt hashes, RFC 6962 style: leaf = SHA-256(0x00 || hash), node = SHA-256(0x01 || left || right),
 * an odd node is carried up unchanged. The root of an empty list is SHA-256 of nothing.
 */
export async function merkleRoot(hashes) {
  if (!hashes.length) return sha256(new Uint8Array(0));
  let level = await Promise.all(hashes.map(h => sha256(concat(Uint8Array.of(0), fromHex(h)))));
  while (level.length > 1) {
    const next = [];
    for (let i = 0; i < level.length; i += 2) next.push(i + 1 < level.length ? await sha256(concat(Uint8Array.of(1), fromHex(level[i]), fromHex(level[i + 1]))) : level[i]);
    level = next;
  }
  return level[0];
}

const candidatesFrom = ({ keys, publicKey }) => publicKey ? [publicKey] : Array.isArray(keys) ? keys : keys && Array.isArray(keys.keys) ? keys.keys : null;

/**
 * Verify a run of journal receipts offline: every signature, consecutive `seq`, and each `prev` equal to the hash of
 * the receipt before it. Pass `prev` (the hash before the first receipt) to anchor the run, e.g. from a statement.
 * Never throws for bad input; returns { valid, count, first_seq, last_seq, head } or { valid: false, reason, index }.
 */
export async function verifyReceiptChain(receipts, options = {}) {
  if (!Array.isArray(receipts)) return { valid: false, reason: "MALFORMED", index: -1 };
  if (!candidatesFrom(options)) return { valid: false, reason: "NO_KEYS", index: -1 };
  let prevHash = options.prev ?? undefined, lastSeq = null;
  for (const [i, r0] of receipts.entries()) {
    let r = r0;
    if (typeof r === "string") { try { r = JSON.parse(r); } catch { return { valid: false, reason: "MALFORMED", index: i }; } }
    const c = await checkVerifyReceipt(r, { keys: options.keys, publicKey: options.publicKey, clockSkewSeconds: Infinity });
    if (!c.valid) return { valid: false, reason: c.reason, index: i };
    const p = r.payload;
    if (r.v !== 2 || !Number.isSafeInteger(p.seq) || p.seq < 1) return { valid: false, reason: "NOT_CHAINED", index: i };
    if (lastSeq != null && p.seq !== lastSeq + 1) return { valid: false, reason: "SEQ_GAP", index: i };
    if (prevHash !== undefined && (p.prev ?? null) !== prevHash) return { valid: false, reason: "PREV_MISMATCH", index: i };
    lastSeq = p.seq; prevHash = await receiptHash(r);
  }
  return { valid: true, count: receipts.length, first_seq: receipts.length ? (typeof receipts[0] === "string" ? JSON.parse(receipts[0]) : receipts[0]).payload.seq : null, last_seq: lastSeq, head: prevHash ?? null };
}

/** Sign a period statement (issuers only). payload: { account, period, from_seq, to_seq, count, prev, head, merkle_root, iss, issued_at }. */
export async function signStatement({ payload, key, kid }) {
  if (typeof kid !== "string" || !/^[A-Za-z0-9._:-]{1,64}$/.test(kid)) throw new Error("kid must be 1-64 characters [A-Za-z0-9._:-]");
  const p = { ...payload, type: "statement", kid, v: 1 };
  const sig = await subtle().sign(ED, await importPrivate(key), new TextEncoder().encode(STATEMENT_DOMAIN + canonicalize(p)));
  return { v: 1, alg: "EdDSA", kid, payload: p, sig: b64urlEncode(sig) };
}

/**
 * Verify a signed period statement offline and, when `receipts` is given, that they are exactly the receipts it covers:
 * same count and seq range, an unbroken chain from `prev` to `head`, and the same Merkle root.
 * Returns { valid, payload } or { valid: false, reason }.
 */
export async function checkStatement(statement, options = {}) {
  let st = statement;
  if (typeof st === "string") { try { st = JSON.parse(st); } catch { return fail("MALFORMED"); } }
  if (!st || typeof st !== "object" || !st.payload || typeof st.sig !== "string" || st.payload.type !== "statement") return fail("MALFORMED");
  if (st.v !== 1 || st.payload.v !== 1) return fail("UNSUPPORTED_VERSION");
  if (st.alg !== "EdDSA") return fail("UNSUPPORTED_ALG");
  if (st.kid !== st.payload.kid) return fail("KID_MISMATCH");
  const cands = candidatesFrom(options);
  if (!cands) return fail("NO_KEYS");
  const jwk = cands.find(k => k && (k.kid === st.kid || (options.publicKey && k.kid == null)));
  if (!jwk) return fail("UNKNOWN_KID");
  let ok = false;
  try { ok = await subtle().verify(ED, await importPublic(jwk), b64urlDecode(st.sig), new TextEncoder().encode(STATEMENT_DOMAIN + canonicalize(st.payload))); } catch { return fail("BAD_SIGNATURE"); }
  if (!ok) return fail("BAD_SIGNATURE");
  const p = st.payload;
  if (options.receipts) {
    const rs = options.receipts.map(r => (typeof r === "string" ? JSON.parse(r) : r));
    if (rs.length !== p.count) return fail("COUNT_MISMATCH", p);
    if (rs.length && (rs[0].payload.seq !== p.from_seq || rs[rs.length - 1].payload.seq !== p.to_seq)) return fail("RANGE_MISMATCH", p);
    const chain = await verifyReceiptChain(rs, { keys: options.keys, publicKey: options.publicKey, prev: p.prev ?? null });
    if (!chain.valid) return fail(chain.reason, p);
    if ((chain.head ?? p.prev ?? null) !== (p.head ?? null)) return fail("HEAD_MISMATCH", p);
    if (await merkleRoot(await Promise.all(rs.map(r => receiptHash(r)))) !== p.merkle_root) return fail("ROOT_MISMATCH", p);
  }
  return { valid: true, payload: p };
}

/** Public JWK (no private part) for a private Ed25519 JWK, labelled with kid. */
export function publicJwkFrom(privateJwk, kid) {
  const j = typeof privateJwk === "string" ? JSON.parse(privateJwk) : privateJwk;
  if (!j || j.kty !== "OKP" || j.crv !== "Ed25519" || !j.x) throw new Error("not an Ed25519 JWK");
  return { kty: "OKP", crv: "Ed25519", x: j.x, kid, alg: "EdDSA", use: "sig" };
}
