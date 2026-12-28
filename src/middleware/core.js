// Framework-agnostic paywall and receipt check on the Web Request/Response API. Zero dependencies.
// Adapters: paidonchain/hono, paidonchain/express, paidonchain/next.
//
// A request is paid in one of two ways:
//   x-spend-token: pst_...        debit the payer's prepaid meter (no on-chain wait)        mode "meter"
//   x-payment: <chain>:<tx hash>  verify a transfer to `to`, claimed for this request         mode "transfer"
// Otherwise it gets HTTP 402 with the price and how to pay. Each payment is bound to the request by
// request_digest = SHA-256("<METHOD> <path>?<query>"), and the signed receipt comes back to the caller in
// the x-payment-receipt header (base64url JSON). If PaidOnChain can't be reached, the request is NOT served
// (503): a paywall must fail closed.
import { b64urlEncode, b64urlDecode, checkVerifyReceipt } from "../receipts.js";

export const DEFAULT_API = "https://paidonchain.dev";
export const RECEIPT_HEADER = "x-payment-receipt";
const DECIMAL = /^\d{1,30}(\.\d{1,18})?$/;

const hex = buf => [...new Uint8Array(buf)].map(b => b.toString(16).padStart(2, "0")).join("");
export async function sha256Hex(s) { return hex(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s))); }

/** Default binding of a payment to a request: SHA-256 (hex) of "<METHOD> <pathname><search>". */
export async function requestDigest(request) {
  const u = new URL(request.url);
  return sha256Hex(request.method.toUpperCase() + " " + u.pathname + u.search);
}
/** Receipt -> header value (base64url of its JSON). */
export function encodeReceipt(receipt) { return b64urlEncode(new TextEncoder().encode(JSON.stringify(receipt))); }
/** Header value -> receipt object, or null. */
export function decodeReceipt(value) { try { return JSON.parse(new TextDecoder().decode(b64urlDecode(String(value)))); } catch { return null; } }

const jsonResponse = (status, body, headers = {}) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", "cache-control": "no-store", ...headers } });
const uuid = () => (crypto.randomUUID ? crypto.randomUUID() : hex(crypto.getRandomValues(new Uint8Array(16))));

/**
 * Create a paywall check. Returns `async check(request)` resolving to
 *   { paid: true, kind: "meter" | "transfer", receipt, result }   serve the request
 *   { paid: false, response }                                     send `response` (402, or 503 when PaidOnChain is unreachable)
 *
 * options:
 *  - apiKey (required): your PaidOnChain API key, server-side only
 *  - price (required): decimal string per request, in the meter's unit (USD) or the token (transfers)
 *  - mode: "auto" (default: spend token if present, else transfer), "meter" or "transfer"
 *  - to: your receiving address (required for transfers); chain (default "base"); token (default "USDC")
 *  - unit: meter unit, "USD" (default) or "EUR"
 *  - digest: async (request) => 64-hex string, to bind payments to something else than method + path
 *  - api (default https://paidonchain.dev), fetch, timeoutMs (default 10000)
 */
export function createPaywall(options = {}) {
  const { apiKey, price, mode = "auto", to = null, chain = "base", token = "USDC", unit = "USD", digest, api = DEFAULT_API, timeoutMs = 10_000 } = options;
  const doFetch = options.fetch ?? globalThis.fetch;
  if (typeof apiKey !== "string" || !apiKey) throw new Error("paywall: apiKey is required (keep it on the server)");
  if (!DECIMAL.test(String(price ?? ""))) throw new Error("paywall: price must be a decimal string, e.g. \"0.01\"");
  if (!["auto", "meter", "transfer"].includes(mode)) throw new Error("paywall: mode must be auto, meter or transfer");
  if (mode !== "meter" && chain === "monero") throw new Error("paywall: Monero transfers need a payment proof and are not supported here; verify them with verifyPayment({ chain: \"monero\", txKey })");
  if (mode !== "meter" && !to) throw new Error("paywall: `to` (your receiving address) is required for transfers; or use mode \"meter\"");
  const accepts = [];
  if (mode !== "transfer") accepts.push({ kind: "meter", header: "x-spend-token", unit, price: String(price) });
  if (mode !== "meter") accepts.push({ kind: "transfer", header: "x-payment", format: "<chain>:<transaction hash>", chain, token, to, price: String(price) });
  const challenge = (extra = {}, headers = {}) => jsonResponse(402, { error: "payment_required", price: String(price), accepts, ...extra }, headers);

  const call = async (path, body) => {
    const ctrl = typeof AbortController === "function" ? new AbortController() : null;
    const timer = ctrl ? setTimeout(() => ctrl.abort(), timeoutMs) : null;
    try {
      const r = await doFetch(api.replace(/\/$/, "") + path, { method: "POST", signal: ctrl?.signal, headers: { authorization: "Bearer " + apiKey, "content-type": "application/json" }, body: JSON.stringify(body) });
      return { status: r.status, j: await r.json().catch(() => ({})) };
    } finally { if (timer) clearTimeout(timer); }
  };
  const unavailable = () => jsonResponse(503, { error: "payment_check_unavailable", note: "The payment could not be checked; nothing was charged. Retry." }, { "retry-after": "5" });

  return async function check(request) {
    const spendToken = request.headers.get("x-spend-token");
    const payment = request.headers.get("x-payment");
    const d = await (digest ? digest(request) : requestDigest(request));
    try {
      if (spendToken && mode !== "transfer") {
        const { status, j } = await call("/v1/meters/debit", { amount: String(price), unit, spend_token: spendToken, request_digest: d,
          idempotency_key: request.headers.get("idempotency-key") || uuid() });
        if (status === 200 && j.ok) return { paid: true, kind: "meter", receipt: j.receipt ?? null, result: j };
        if (status >= 500 || status === 0) return { paid: false, response: unavailable() };
        if (status === 402) return { paid: false, response: challenge({ reason: j.code, balance: j.balance ?? null, top_up: j.top_up ?? null }) };
        return { paid: false, response: challenge({ reason: j.code || "PAYMENT_REJECTED", detail: j.error ?? null }) };
      }
      if (payment && mode !== "meter") {
        const i = payment.indexOf(":");
        const payChain = i > 0 ? payment.slice(0, i) : "", tx = i > 0 ? payment.slice(i + 1).trim() : "";
        // order_id from (request, tx): a retry of the same request with the same tx is answered again unbilled,
        // while the same tx presented for a different request is ALREADY_CLAIMED
        if (payChain !== chain || !tx) return { paid: false, response: challenge({ reason: "BAD_PAYMENT_HEADER", detail: `send x-payment: ${chain}:<transaction hash>` }) };
        const { status, j } = await call("/v1/verify", { chain, token, tx, to, min_amount: String(price), order_id: "req_" + (await sha256Hex(d + ":" + tx)).slice(0, 40), claim: true, request_digest: d });
        if (status === 200 && j.ok) return { paid: true, kind: "transfer", receipt: j.receipt ?? null, result: j };
        if (status >= 500 || status === 0) return { paid: false, response: unavailable() };
        if (j.code === "PENDING" || j.code === "NOT_FOUND" || j.code === "NOT_FINAL") return { paid: false, response: challenge({ reason: j.code }, { "retry-after": "5" }) };
        return { paid: false, response: challenge({ reason: j.code || "PAYMENT_REJECTED" }) };
      }
    } catch { return { paid: false, response: unavailable() }; }
    return { paid: false, response: challenge() };
  };
}

/**
 * Check a PaidOnChain receipt a caller presents (x-payment-receipt header), offline. For services behind a
 * paywall, or that trust a payment made upstream. Returns `async check(request)` resolving to
 *   { valid: true, payload } or { valid: false, response } (402).
 *
 * options:
 *  - keys: JWKS ({ keys: [...] }) or an array of JWKs; or jwksUrl (fetched once, then cached)
 *  - orderId: (request) => expected order_id; bindDigest: true to require payload.request_digest === requestDigest(request)
 *  - requireOk (default true), maxAgeSeconds, header (default x-payment-receipt), fetch
 */
export function createReceiptCheck(options = {}) {
  const { keys = null, jwksUrl = DEFAULT_API + "/.well-known/paidonchain-keys.json", orderId, bindDigest = false, requireOk = true, maxAgeSeconds, header = RECEIPT_HEADER } = options;
  const doFetch = options.fetch ?? globalThis.fetch;
  let jwks = keys, loading = null;
  const load = async () => {
    if (jwks) return jwks;
    loading ??= doFetch(jwksUrl).then(r => r.json()).then(j => (jwks = j)).finally(() => { loading = null; });
    return loading;
  };
  const reject = reason => ({ valid: false, response: jsonResponse(402, { error: "payment_receipt_required", reason, header }) });
  return async function check(request) {
    const raw = request.headers.get(header);
    if (!raw) return reject("MISSING_RECEIPT");
    const receipt = decodeReceipt(raw);
    if (!receipt) return reject("MALFORMED");
    let k;
    try { k = await load(); } catch { return { valid: false, response: jsonResponse(503, { error: "receipt_keys_unavailable" }, { "retry-after": "5" }) }; }
    const res = await checkVerifyReceipt(receipt, { keys: k, requireOk: requireOk && receipt.payload?.type !== "meter_debit", maxAgeSeconds, ...(orderId ? { orderId: await orderId(request) } : {}) });
    if (!res.valid) return reject(res.reason);
    if (bindDigest && res.payload.request_digest !== await requestDigest(request)) return reject("DIGEST_MISMATCH");
    return { valid: true, payload: res.payload, receipt };
  };
}
