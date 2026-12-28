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
/**
 * Monero request fields -> verifyPayment options. The hosted API takes the PAYER's proof only (tx_key or
 * tx_proof): a private view key reveals every incoming payment of a wallet, so it is refused on every chain
 * rather than ignored, and is never read, logged or stored.
 */
export const NO_PROOF_STORAGE = "it would mean storing the payer's payment proof on our servers; verify it with POST /v1/verify (tx_key or tx_proof), or run the library yourself";
export function moneroOptions(chain, b) {
  if (b && (b.view_key != null || b.viewKey != null)) {
    return { error: ["VIEW_KEY_NOT_ACCEPTED", "The hosted API never accepts a Monero view key: it reveals every incoming payment of the wallet. Send the payer's tx_key or tx_proof instead, or use your view key with the open-source library on your own machine (npm install paidonchain)."] };
  }
  if (CHAINS[chain]?.family !== "monero") return { options: {} };
  return { options: { txKey: b.tx_key ?? b.txKey ?? undefined, txProof: b.tx_proof ?? b.txProof ?? undefined, proofMessage: b.proof_message ?? b.proofMessage ?? undefined } };
}
// Canonical transaction key: hex ids are case-insensitive; Solana signatures (base58) are not.
export const normTx = (chain, tx) => CHAINS[chain]?.family === "solana" ? String(tx).trim() : String(tx).trim().toLowerCase();

/** sha256 hex of a request (method, path, body) that a receipt can be bound to; 64 lowercase hex characters. */
export const REQUEST_DIGEST = /^[0-9a-f]{64}$/;

/**
 * Version 2 receipt payload for a verification result (without seq/prev; the account journal adds those).
 * Flat values only: senders is a comma-separated list.
 */
export function receiptPayload(env, origin, { chain, tx, to, minAmount, orderId, r, account = null, requestDigest = null, finality = "confirmed" }) {
  const fam = CHAINS[chain]?.family;
  return {
    iss: String(env.RECEIPT_ISSUER || origin),
    chain, tx: normTx(chain, tx),
    to: fam === "evm" ? String(to).toLowerCase() : String(to), min_amount: String(minAmount), order_id: orderId == null ? null : String(orderId),
    token: r.token ?? "USDC", token_address: r.tokenAddress ?? null, decimals: Number.isSafeInteger(r.decimals) ? r.decimals : null,
    ok: !!r.ok, code: r.ok ? null : r.code ?? null, paid: r.paid ?? null,
    from: r.from ?? null, senders: Array.isArray(r.senders) && r.senders.length ? r.senders.join(",") : null,
    confirmations: Number.isSafeInteger(r.confirmations) ? r.confirmations : null,
    block_number: Number.isSafeInteger(r.blockNumber) ? r.blockNumber : null,
    slot: Number.isSafeInteger(r.slot) ? r.slot : null,
    block_hash: r.blockHash ?? null, block_time: r.blockTime ?? null, log_index: Number.isSafeInteger(r.logIndex) ? r.logIndex : null,
    // Monero only: what opened the payment ("tx_key" | "tx_proof"). The proof itself is never written into a receipt.
    ...(fam === "monero" ? { proof: r.proof ?? null } : {}),
    finality: finality === "finalized" ? "finalized" : "confirmed",
    account: account ?? null, request_digest: requestDigest && REQUEST_DIGEST.test(requestDigest) ? requestDigest : null,
    checked_at: new Date().toISOString(),
  };
}

/** Unchained version 2 receipt (seq and prev null), for deployments without the account journal. */
export async function buildReceipt(env, origin, args) {
  const s = await getSigner(env);
  if (!s) return { receipt: null, receipt_error: "SIGNING_DISABLED" };
  return { receipt: await signReceipt({ payload: { ...receiptPayload(env, origin, args), seq: null, prev: null }, key: s.jwk, kid: s.kid, v: 2 }) };
}

/** Version 1 receipt exactly as issued before receipt v2 (for clients still on paidonchain <= 0.4.0; not journaled). */
export async function buildLegacyReceipt(env, origin, { chain, tx, to, minAmount, orderId, r }) {
  const s = await getSigner(env);
  if (!s) return { receipt: null, receipt_error: "SIGNING_DISABLED" };
  const payload = {
    iss: String(env.RECEIPT_ISSUER || origin), chain, tx: normTx(chain, tx),
    to: CHAINS[chain]?.family === "evm" ? String(to).toLowerCase() : String(to), min_amount: String(minAmount), order_id: orderId, token: r.token ?? "USDC",
    ok: !!r.ok, code: r.ok ? null : r.code, paid: r.paid ?? null,
    confirmations: Number.isSafeInteger(r.confirmations) ? r.confirmations : null, block_number: Number.isSafeInteger(r.blockNumber) ? r.blockNumber : null,
    checked_at: new Date().toISOString(),
  };
  return { receipt: await signReceipt({ payload, key: s.jwk, kid: s.kid, v: 1 }) };
}
