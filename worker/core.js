// Shared helpers for the Worker and the managed features in cloud/: receipt signer, receipt builder,
// per-chain RPC overrides and canonical transaction keys. MIT.
import { CHAINS, signReceipt, publicJwkFrom } from "../src/index.js";

export async function sha256(s) {
  const d = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s));
  return [...new Uint8Array(d)].map(b => b.toString(16).padStart(2, "0")).join("");
}

// ---- receipt signing (optional; configured with secrets/vars) ----
// RECEIPT_SIGNING_JWK  (secret) Ed25519 private JWK as JSON. Unset = signing disabled.
// RECEIPT_KID          (var, optional) key id; defaults to the JWK's kid, else derived from the public key.
// RECEIPT_PUBLIC_KEYS  (var, optional) JSON array of extra PUBLIC JWKs to keep publishing (e.g. retired keys).
// RECEIPT_ISSUER       (var, optional) issuer label written into receipts; defaults to the request origin.
const signerCache = new WeakMap();
export async function getSigner(env) {
  if (!env || !env.RECEIPT_SIGNING_JWK) return null;
  if (signerCache.has(env)) return signerCache.get(env);
  const jwk = JSON.parse(env.RECEIPT_SIGNING_JWK);
  const kid = env.RECEIPT_KID || jwk.kid || "poc-" + (await sha256(jwk.x)).slice(0, 12);
  const s = { jwk, kid, publicJwk: publicJwkFrom(jwk, kid) };
  signerCache.set(env, s);
  return s;
}
export async function publishedKeys(env) {
  const keys = [];
  const s = await getSigner(env).catch(() => null);
  if (s) keys.push({ ...s.publicJwk, status: "active" });
  if (env?.RECEIPT_PUBLIC_KEYS) {
    try { for (const k of JSON.parse(env.RECEIPT_PUBLIC_KEYS)) if (k && k.kty === "OKP" && k.crv === "Ed25519" && k.x && k.kid && !k.d) keys.push({ kty: "OKP", crv: "Ed25519", x: k.x, kid: k.kid, alg: "EdDSA", use: "sig", status: k.status || "retired" }); }
    catch { /* ignore malformed config */ }
  }
  return keys;
}
/** Optional private RPCs per chain: env RPC_BASE="https://a,https://b" (tried before the public defaults). */
export function rpcFor(env, chain) {
  const own = String(env?.["RPC_" + String(chain).toUpperCase().replace(/[^A-Z0-9]/g, "_")] || "").split(",").map(s => s.trim()).filter(u => /^https:\/\//.test(u));
  return own.length ? [...own, ...CHAINS[chain].rpcs] : undefined;
}
// Canonical transaction key: hex ids are case-insensitive; Solana signatures (base58) are not.
export const normTx = (chain, tx) => CHAINS[chain]?.family === "solana" ? String(tx).trim() : String(tx).trim().toLowerCase();

export async function buildReceipt(env, origin, { chain, tx, to, minAmount, orderId, r }) {
  const s = await getSigner(env);
  if (!s) return { receipt: null, receipt_error: "SIGNING_DISABLED" };
  const payload = {
    iss: String(env.RECEIPT_ISSUER || origin),
    chain, tx: normTx(chain, tx),
    to: CHAINS[chain]?.family === "evm" ? String(to).toLowerCase() : String(to), min_amount: String(minAmount), order_id: orderId, token: r.token ?? "USDC",
    ok: !!r.ok, code: r.ok ? null : r.code, paid: r.paid ?? null,
    confirmations: Number.isSafeInteger(r.confirmations) ? r.confirmations : null,
    block_number: Number.isSafeInteger(r.blockNumber) ? r.blockNumber : null,
    checked_at: new Date().toISOString(),
  };
  return { receipt: await signReceipt({ payload, key: s.jwk, kid: s.kid }) };
}
