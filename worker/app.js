// PaidOnChain hosted API + docs site: request handling, billing constants and helpers.
// The Worker entry point is worker/index.js. Billing runs on PaidOnChain itself.
import { verifyPayment, paymentURI, PaidOnChainError, CHAINS, listChains, NOT_SUPPORTED } from "../src/index.js";
import { route as siteRoute, notFound, PAGE_PATHS, DOC_PAGES } from "./site/index.js";
import { layout } from "./site/layout.js";
import { x402TestBody } from "./site/content/x402test.js";
import { payPage as payBody, receiptPage as receiptBody } from "./site/content/pay.js";
import { ASSETS } from "./site/assets.js";
import { openapi, postman, llmsTxt } from "./openapi.js";
import { LIB_SOURCES } from "./lib-sources.js";
import { ledgerFor } from "../cloud/ledger.js";
import { limitsFor, PLANS, GRACE_DAYS, PERIOD_DAYS } from "../cloud/plans.js";
import { billingConfig, planCheckoutSpec, PLATFORM_AID } from "../cloud/billing.js";
import { checkoutSpec, CHECKOUT_ID } from "../cloud/checkout.js";
import { sha256, getSigner, publishedKeys, rpcFor, normTx, buildReceipt, buildLegacyReceipt, receiptPayload, REQUEST_DIGEST, moneroOptions, NO_PROOF_STORAGE } from "./core.js";
import { UNITS as METER_UNITS, PAYER_ID } from "../cloud/meters.js";
import { validRpcUrl } from "../cloud/addresses.js";
import { parseRates, EXPORT_FORMATS } from "../cloud/reconcile.js";
import { verifyX402Settlement, decodeSettlementHeader, decodePaymentHeader } from "../src/middleware/x402.js";
import { X402_ACCOUNT, X402_PRICE, x402Config, paymentRequired, manifest, encodeX402, readPayment, facilitatorVerify, facilitatorSettle, authorizationUsed, settlementHeader, requirements } from "../cloud/x402.js";
export { rpcFor, normTx } from "./core.js";

export const TREASURY = "0xB1a65c3a55Cb23B230b3e11C1Ea08504a3099c8e"; // receives credit purchases
export const FREE_PER_MONTH = 100;
export const CHECKS_PER_USDC = 1000;     // 0.001 USDC per check
export const MIN_PURCHASE_USDC = "5";
export const API_VERSION = "2026-12-24";
export const CREDIT_CHAINS = ["base", "arbitrum"]; // credits are bought with native USDC on these chains
const KEYS_PER_IP_PER_DAY = 3;
const MAX_BODY_BYTES = 16 * 1024;
const MAX_BATCH_ITEMS = 100, MAX_BATCH_BYTES = 256 * 1024, BATCH_CONCURRENCY = 6;
const P = "poc:"; // KV key prefix
// Public IndexNow ownership key (not a secret: search engines fetch it from /<key>.txt)
const INDEXNOW_KEY = "782ff3c97f920dcafa173369221aed48";
const ORDER_ID = /^[\x20-\x7E]{1,128}$/; // printable ASCII, 1-128 chars

const CORS = { "access-control-allow-origin": "*", "access-control-expose-headers": "x-request-id, x-paidonchain-api-version, payment-required, payment-response" };
const json = (o, s = 200, rid = "") => new Response(JSON.stringify(o, null, 2), {
  status: s,
  headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", "x-request-id": rid, "x-paidonchain-api-version": API_VERSION, "x-content-type-options": "nosniff", ...CORS },
});
const err = (code, message, s, rid) => json({ ok: false, code, error: message, request_id: rid }, s, rid);
const month = () => new Date().toISOString().slice(0, 7);
const day = () => new Date().toISOString().slice(0, 10);

function newKey() {
  const b = crypto.getRandomValues(new Uint8Array(24));
  return "poc_" + [...b].map(x => x.toString(16).padStart(2, "0")).join("");
}
const newRequestId = () => "req_" + [...crypto.getRandomValues(new Uint8Array(8))].map(x => x.toString(16).padStart(2, "0")).join("");

async function getAccount(env, req) {
  const m = (req.headers.get("authorization") || "").match(/^Bearer\s+(poc_[0-9a-f]{48})$/);
  if (!m) return null;
  const id = await sha256(m[1]);
  const raw = await env.KV.get(P + "acct:" + id);
  if (!raw) return null;
  const { usageNow, ...stored } = JSON.parse(raw);   // usageNow is a per-request cache; never trust a stored copy
  return { id, ...stored };
}
// usageNow (this request's usage, read from the account object) is never persisted: a stale copy would be served later
const saveAccount = (env, a) => { const { id, usageNow, ...rest } = a; return env.KV.put(P + "acct:" + id, JSON.stringify(rest)); };

// Spend one check: monthly free allowance first, then prepaid credits.
export function consume(acct) {
  const m = month();
  if (acct.month !== m) { acct.month = m; acct.freeUsed = 0; }
  if (acct.freeUsed < FREE_PER_MONTH) { acct.freeUsed++; return "free"; }
  if (acct.credits > 0) { acct.credits--; return "credit"; }
  return null;
}
// The platform billing account's public routing handle (for /pay links of plan checkouts).
async function platformHandle(env) {
  let h = await env.KV.get(P + "platform-handle");
  if (!h) {
    h = [...crypto.getRandomValues(new Uint8Array(6))].map(x => x.toString(16).padStart(2, "0")).join("");
    await env.KV.put(P + "handle:" + h, PLATFORM_AID); await env.KV.put(P + "platform-handle", h);
  }
  return h;
}
async function timingSafeEqual(a, b) {
  const [x, y] = await Promise.all([sha256(String(a)), sha256(String(b))]);
  let d = 0; for (let i = 0; i < x.length; i++) d |= x.charCodeAt(i) ^ y.charCodeAt(i);
  return d === 0;
}

// ---- billing: usage and credits live in the account's Durable Object when it is bound (atomic, and
// clear of the KV Free-plan write limit); self-hosted deploys without it fall back to the KV record.
export const aidOf = a => a.aid ?? a.id;   // stable account id; survives key rotation
const snap = a => ({ month: a.month, freeUsed: a.freeUsed, credits: a.credits, total: a.total, plan: a.plan });
async function bill(env, acct) {
  const l = ledgerFor(env, aidOf(acct));
  if (!l) { const s = consume(acct); if (s) { acct.total = (acct.total || 0) + 1; await saveAccount(env, acct); } return s; }
  const r = await l.usage("consume", { snapshot: snap(acct) }); acct.usageNow = r.usage; return r.spent;
}
async function unbill(env, acct, spent) {
  if (!spent) return;
  const l = ledgerFor(env, aidOf(acct));
  if (!l) { refund(acct, spent); acct.total = Math.max((acct.total || 0) - 1, 0); await saveAccount(env, acct); return; }
  const r = await l.usage("refund", { spent }); acct.usageNow = r.usage;
}
async function usageOf(env, acct) {
  const l = ledgerFor(env, aidOf(acct));
  if (!l) { consumeMonthRollover(acct); return usage(acct); }
  if (acct.usageNow) return acct.usageNow;
  return (await l.usage("sync", { snapshot: snap(acct) })).usage;
}
const usage = a => ({ month: a.month, free_used: a.freeUsed, free_limit: FREE_PER_MONTH, credits: a.credits, total_verifications: a.total || 0 });

/** Parse a JSON object body with a size cap. Returns { body } or { error: [code, message, status] }. */
async function readJson(req) {
  const len = Number(req.headers.get("content-length") || 0);
  if (len > MAX_BODY_BYTES) return { error: ["BODY_TOO_LARGE", `Body must be at most ${MAX_BODY_BYTES} bytes`, 413] };
  let text;
  try { text = await req.text(); } catch { return { error: ["BAD_REQUEST", "Could not read body", 400] }; }
  if (text.length > MAX_BODY_BYTES) return { error: ["BODY_TOO_LARGE", `Body must be at most ${MAX_BODY_BYTES} bytes`, 413] };
  let b;
  try { b = JSON.parse(text); } catch { return { error: ["BAD_REQUEST", "JSON body required", 400] }; }
  if (!b || typeof b !== "object" || Array.isArray(b)) return { error: ["BAD_REQUEST", "JSON object body required", 400] };
  return { body: b };
}

// ---- pay per call without an account: POST /v1/verify over x402 (cloud/x402.js, AGPL-3.0-only) ----
const withHeaders = (res, h) => { for (const [k, v] of Object.entries(h)) res.headers.set(k, v); return res; };
const within = (promise, ms) => { let t; return Promise.race([promise, new Promise((_, no) => { t = setTimeout(() => no(new PaidOnChainError("RPC_TIMEOUT", "Verification timed out")), ms); })]).finally(() => clearTimeout(t)); };

async function payPerCall(req, env, cfg, origin, rid) {
  const challenge = (error, code = "PAYMENT_REQUIRED", extra = {}) => {
    const pr = paymentRequired(cfg, origin, error);
    return withHeaders(json({ ...pr, ok: false, code, note: `Pay ${X402_PRICE} USDC per call over x402, or create a free API key with POST /v1/keys.`, request_id: rid }, 402, rid), { "payment-required": encodeX402(pr), ...extra });
  };
  const header = req.headers.get("payment-signature");
  if (!header) return challenge(req.headers.get("x-payment") ? "x402 version 2 is required: send PAYMENT-SIGNATURE" : undefined);
  if (req.method !== "POST") return err("METHOD_NOT_ALLOWED", "Use POST (not charged)", 405, rid);

  const pay = await readPayment(cfg, header);
  if (pay.error) return pay.error[2] === 402 ? challenge(pay.error[1], pay.error[0]) : err(pay.error[0], pay.error[1] + " (not charged)", pay.error[2], rid);
  const { body: b, error } = await readJson(req);
  if (error) return err(error[0], error[1] + " (not charged)", error[2], rid);
  const chain = b.chain ?? "base", minConf = b.min_confirmations;
  const orderId = typeof b.order_id === "number" && Number.isSafeInteger(b.order_id) ? String(b.order_id) : b.order_id ?? null;
  if (orderId != null && !(typeof orderId === "string" && ORDER_ID.test(orderId))) return err("BAD_ORDER_ID", "order_id must be 1-128 printable ASCII characters (not charged)", 400, rid);
  if (typeof chain !== "string" || !Object.hasOwn(CHAINS, chain)) return err("BAD_CHAIN", `Unsupported chain. Supported: ${Object.keys(CHAINS).join(", ")} (not charged)`, 400, rid);
  if (minConf != null && !Number.isInteger(Number(minConf))) return err("BAD_CONFIRMATIONS", "min_confirmations must be an integer (not charged)", 400, rid);
  if (b.request_digest != null && !(typeof b.request_digest === "string" && REQUEST_DIGEST.test(b.request_digest))) return err("BAD_REQUEST_DIGEST", "request_digest must be 64 lowercase hex characters (not charged)", 400, rid);
  if (b.claim != null && b.claim !== false) return err("BAD_CLAIM", "claim needs an account: use an API key from POST /v1/keys (not charged)", 400, rid);
  if (b.receipt_version != null && b.receipt_version !== 2) return err("BAD_RECEIPT_VERSION", "Pay-per-call receipts are version 2 (not charged)", 400, rid);
  const xmr = moneroOptions(chain, b);
  if (xmr.error) return err(xmr.error[0], xmr.error[1] + " (not charged)", 400, rid);

  const gate = ledgerFor(env, X402_ACCOUNT), ip = await sha256(req.headers.get("cf-connecting-ip") || "unknown"), id = pay.id, cap = cfg.monthlyCap;
  const down = () => err("X402_UNAVAILABLE", "Payments are temporarily unavailable; not charged. Retry, or use an API key.", 503, rid);
  const abandon = o => gate.x402("abandon", { id, ...o }).catch(() => null);
  const refused = reason => challenge(reason, "PAYMENT_FAILED", { "payment-response": settlementHeader(cfg, pay, { success: false, reason }) });
  const paid = (result, tx) => withHeaders(json({ ...result, billed: "x402", payment: { protocol: "x402", amount: X402_PRICE, token: "USDC", network: requirements(cfg).network, payer: pay.payer, tx: tx ?? null }, request_id: rid }, 200, rid),
    { "payment-response": settlementHeader(cfg, pay, { success: true, tx }) });
  const unsure = () => withHeaders(err("SETTLEMENT_PENDING", "The payment may still settle. Send the same request with the same PAYMENT-SIGNATURE again: you will not be charged twice.", 503, rid), { "retry-after": "5" });

  let st;
  try { st = await gate.x402("begin", { id, fingerprint: pay.fingerprint, request: await sha256(JSON.stringify(b)), validBefore: pay.validBefore, ip, cap }); } catch { return down(); }
  if (st.status === "conflict") return err("PAYMENT_REUSED", "This payment authorization was already used for a different request. Sign a new one.", 409, rid);
  if (st.status === "busy") return withHeaders(err("PAYMENT_IN_PROGRESS", "This payment is already being processed. Retry shortly.", 409, rid), { "retry-after": "5" });
  if (st.status === "limited") return withHeaders(err("RATE_LIMITED", "Too many unpaid attempts. Not charged; retry in a few minutes.", 429, rid), { "retry-after": "600" });
  if (st.status === "capped") return err("X402_LIMIT_REACHED", "Pay-per-call is at its monthly limit; not charged. Create a free API key with POST /v1/keys.", 503, rid);
  if (st.status === "settled") return st.result ? paid(st.result, st.tx) : err("PAYMENT_REUSED", "This payment was already used and its answer has expired. Sign a new one.", 409, rid);

  const settle = async (result) => {
    const s = await facilitatorSettle(cfg, pay);
    if (s.rejected) { await abandon({ payerVerified: true }); return refused(s.reason); }
    if (!s.settled) {   // no clear answer: ask the token contract whether the authorization was used
      if (s.tx) await gate.x402("noteTx", { id, tx: s.tx }).catch(() => null);
      if (await authorizationUsed(cfg, pay, rpcFor(env, cfg.chain)) !== true) return unsure();
    }
    await gate.x402("settled", { id, tx: s.tx, ip }).catch(() => null);   // if this write is lost, a retry finds the authorization used
    return paid(result, s.tx);
  };

  if (st.status === "settling") {   // a retry after a lost settle answer
    const used = await authorizationUsed(cfg, pay, rpcFor(env, cfg.chain));
    if (used === true) {
      if (!st.result) return err("PAYMENT_REUSED", "This payment was already used and its answer has expired. Sign a new one.", 409, rid);
      await gate.x402("settled", { id, ip }).catch(() => null);
      return paid(st.result, st.tx);
    }
    if (used === null) return unsure();
    if (pay.validBefore * 1000 < Date.now() - 60_000) { await abandon({ keepCount: true }); return refused("authorization_expired"); }   // can no longer settle
    if (pay.validBefore * 1000 < Date.now()) return unsure();
    return settle(st.result);
  }

  if (pay.notYetValid || pay.expiring) { await abandon(); return refused(pay.expiring ? "authorization_expires_too_soon" : "authorization_not_yet_valid"); }
  const v = await facilitatorVerify(cfg, pay);
  if (v.unavailable) { await abandon(); return down(); }
  if (!v.valid) { await abandon(); return refused(v.reason); }

  let result;
  try {
    const minAmount = b.min_amount ?? b.minAmount;
    const r = await within(verifyPayment({
      chain, tx: b.tx, to: b.to, minAmount, token: b.token ?? undefined, decimals: b.decimals ?? undefined, allowBridged: b.allow_bridged === true,
      minConfirmations: minConf == null ? undefined : Math.min(Math.max(Number(minConf), CHAINS[chain].family === "solana" ? 0 : 1), 64),
      finality: b.finality ?? undefined, rpc: rpcFor(env, chain), details: orderId != null, ...xmr.options,
    }), 30_000);
    result = { ...r };
    if (orderId != null) {   // signed, but not chained: there is no account journal to chain it in
      const atFinal = (b.finality ?? CHAINS[chain].finality) === "finalized";
      Object.assign(result, { order_id: orderId }, await buildReceipt(env, origin, { chain, tx: b.tx, to: b.to, minAmount, orderId, r, requestDigest: b.request_digest ?? null, finality: atFinal && r.ok ? "finalized" : "confirmed" })
        .catch(() => ({ receipt: null, receipt_error: "SIGNING_ERROR" })));
    }
  } catch (e) {
    await abandon({ payerVerified: true });
    if (e instanceof PaidOnChainError && e.code.startsWith("RPC")) return err(e.code, "Upstream RPC failed; not charged. Retry.", 502, rid);
    if (e instanceof PaidOnChainError) return err(e.code, e.message + " (not charged)", 400, rid);
    return err("INTERNAL", "Unexpected error; not charged.", 500, rid);
  }
  if (pay.validBefore * 1000 < Date.now() + 6000) { await abandon({ payerVerified: true }); return refused("authorization_expires_too_soon"); }
  let go;
  try { go = await gate.x402("settling", { id, result, cap }); } catch { return down(); }
  if (!go.ok) { if (go.code === "capped") await abandon(); return go.code === "capped" ? err("X402_LIMIT_REACHED", "Pay-per-call is at its monthly limit; not charged. Create a free API key with POST /v1/keys.", 503, rid) : down(); }
  return settle(result);
}

const APP = {
  async fetch(req, env) {
    const url = new URL(req.url), path = url.pathname;
    const rid = newRequestId();
    if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: { ...CORS, "access-control-allow-headers": "authorization, content-type, payment-signature", "access-control-allow-methods": "GET, POST, DELETE, OPTIONS", "access-control-max-age": "86400" } });

    // ---- static/meta ----
    if (req.method === "GET" && path === "/" + INDEXNOW_KEY + ".txt") return new Response(INDEXNOW_KEY, { headers: { "content-type": "text/plain" } });
    if (req.method === "GET" && path === "/robots.txt") return new Response(`User-agent: *\nAllow: /\nSitemap: ${url.origin}/sitemap.xml\n`, { headers: { "content-type": "text/plain" } });
    if (req.method === "GET" && path === "/sitemap.xml") {
      const u = PAGE_PATHS.map(p => url.origin + p);
      return new Response(`<?xml version="1.0" encoding="UTF-8"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${u.map(x => `<url><loc>${x}</loc></url>`).join("")}</urlset>`, { headers: { "content-type": "application/xml" } });
    }
    if (req.method === "GET" && LIB_SOURCES[path]) {
      // The modules import each other without version tags, so every load revalidates (cheap 304s);
      // a browser never mixes files from two deployments.
      const etag = '"' + (await sha256(LIB_SOURCES[path])).slice(0, 32) + '"';
      const h = { "content-type": "text/javascript; charset=utf-8", "cache-control": "no-cache", etag, ...CORS };
      if (req.headers.get("if-none-match") === etag) return new Response(null, { status: 304, headers: h });
      return new Response(LIB_SOURCES[path], { headers: h });
    }
    if (req.method === "GET" && (path === "/openapi.json" || path === "/postman.json")) {
      const spec = openapi({ origin: url.origin, API_VERSION, FREE_PER_MONTH, CHECKS_PER_USDC, MIN_PURCHASE_USDC, TREASURY, CREDIT_CHAINS });
      return new Response(JSON.stringify(path === "/openapi.json" ? spec : postman(spec), null, 2), { headers: { "content-type": "application/json; charset=utf-8", "cache-control": "public, max-age=300", ...CORS } });
    }
    if (req.method === "GET" && path === "/widget.js") return new Response(null, { status: 302, headers: { location: ASSETS.widget, "cache-control": "public, max-age=300", ...CORS } });
    if (req.method === "GET" && path === "/llms.txt") return new Response(llmsTxt({ origin: url.origin, docs: DOC_PAGES, FREE_PER_MONTH }), { headers: { "content-type": "text/plain; charset=utf-8", "cache-control": "public, max-age=300", ...CORS } });
    if (req.method === "GET" && path === "/.well-known/paidonchain-keys.json") {
      return json({ issuer: String(env?.RECEIPT_ISSUER || url.origin), keys: await publishedKeys(env) }, 200, rid);
    }

    const x402 = x402Config(env, TREASURY);
    if (req.method === "GET" && path === "/.well-known/x402" && x402) {
      return new Response(JSON.stringify(manifest(x402, url.origin), null, 2), { headers: { "content-type": "application/json; charset=utf-8", "cache-control": "public, max-age=300", ...CORS } });
    }

    // ---- API ----
    if (req.method === "GET" && path === "/v1/chains") {
      return json({ ok: true, api_version: API_VERSION, chains: listChains(), not_supported: NOT_SUPPORTED, request_id: rid }, 200, rid);
    }
    if (req.method === "GET" && path === "/v1/health") {
      const s = await getSigner(env).catch(() => null);
      return json({ ok: true, api_version: API_VERSION, chains: Object.keys(CHAINS), treasury: TREASURY, receipts: { enabled: !!s, kid: s?.kid ?? null }, claims: { enabled: !!env?.LEDGER }, x402: { enabled: !!x402Config(env, TREASURY) } }, 200, rid);
    }

    if (req.method === "POST" && path === "/v1/keys") {
      const ip = req.headers.get("cf-connecting-ip") || "unknown";
      const ipKey = P + "ip:" + day() + ":" + await sha256(ip);
      const n = Number(await env.KV.get(ipKey) || 0);
      if (n >= KEYS_PER_IP_PER_DAY) return err("RATE_LIMITED", "Too many keys created from this network today.", 429, rid);
      const key = newKey(), id = await sha256(key);
      await env.KV.put(P + "acct:" + id, JSON.stringify({ created: Date.now(), month: month(), freeUsed: 0, credits: 0, total: 0 }));
      await env.KV.put(ipKey, String(n + 1), { expirationTtl: 172800 });
      return json({ ok: true, api_key: key, note: "Store this key now. It cannot be shown again.", free_per_month: FREE_PER_MONTH, request_id: rid }, 200, rid);
    }

    // ---- public checkout pages and their JSON (cloud/, AGPL-3.0-only) ----
    const pm = path.match(/^\/pay\/(chk_[0-9a-f]{28})(?:\/(data|submit|receipt))?$/);
    if (pm) {
      const [, cid, action] = pm;
      const acctId = await env.KV.get(P + "handle:" + CHECKOUT_ID.exec(cid)[1]);
      const ledger = acctId ? ledgerFor(env, acctId) : null;
      if (!action && (req.method === "GET" || req.method === "HEAD")) return html(payPage(cid), 200, req.method === "HEAD");
      if (!ledger) return action === "receipt" ? html(notFound(path), 404) : err("NOT_FOUND", "No such checkout", 404, rid);
      try {
        if (action === "data" && req.method === "GET") {
          const r = await ledger.checkouts(`get?id=${cid}&public=1`);
          return r.checkout ? json({ ok: true, checkout: r.checkout, request_id: rid }, 200, rid) : err("NOT_FOUND", "No such checkout", 404, rid);
        }
        if (action === "receipt" && req.method === "GET") {
          const r = await ledger.checkouts(`get?id=${cid}&public=1`);
          return r.checkout ? html(receiptPage(r.checkout), 200, false, "no-store") : html(notFound(path), 404);
        }
        if (action === "submit" && req.method === "POST") {
          const { body: b, error } = await readJson(req);
          if (error) return err(error[0], error[1], error[2], rid);
          const acct = { id: acctId, aid: acctId };   // the merchant's usage lives in their Durable Object
          let spent;
          if (acctId === PLATFORM_AID) spent = "none";   // PaidOnChain's own plan checkouts
          else try { spent = await bill(env, acct); } catch { return err("CHECKOUT_UNAVAILABLE", "Temporarily unavailable. Retry.", 503, rid); }
          if (!spent) return err("CHECKOUT_UNAVAILABLE", "This merchant cannot accept payments right now. Please contact them.", 402, rid);
          let r;
          try { r = await ledger.checkouts("submit", { id: cid, option: b.option, tx: b.tx, watchLimit: limitsFor({ plan: acct.usageNow?.plan }).activeWatches }); }
          catch { await unbill(env, acct, spent); return err("CHECKOUT_UNAVAILABLE", "Temporarily unavailable. Retry.", 503, rid); }
          if ((r.error || !r.billable) && spent !== "none") await unbill(env, acct, spent);
          if (r.error) return err(r.error[0], r.error[1], { NOT_FOUND: 404, EXPIRED: 410, PENDING: 409, ALREADY_CLAIMED: 409, TOO_MANY_ATTEMPTS: 429, LIMIT_REACHED: 429 }[r.error[0]] || 400, rid);
          return json({ ok: true, checkout: r.checkout, request_id: rid }, 200, rid);
        }
      } catch { return err("CHECKOUT_UNAVAILABLE", "Temporarily unavailable. Retry.", 503, rid); }
      return err("METHOD_NOT_ALLOWED", "Unsupported method", 405, rid);
    }

    // ---- operator-only: Business quotes. Disabled (404) unless an ADMIN_TOKEN secret is set. ----
    if (path === "/admin/billing/quotes") {
      const tok = env.ADMIN_TOKEN, given = (req.headers.get("authorization") || "").replace(/^Bearer\s+/i, "");
      if (!tok || tok.length < 32) return err("NOT_FOUND", "No such API route", 404, rid);
      if (req.method !== "POST" || !(await timingSafeEqual(given, tok))) return err("UNAUTHORIZED", "Unauthorized", 401, rid);
      const { body: b, error } = await readJson(req);
      if (error) return err(error[0], error[1], error[2], rid);
      const platform = ledgerFor(env, PLATFORM_AID);
      if (!platform) return err("BILLING_UNAVAILABLE", "Plans are not available on this deployment.", 501, rid);
      if (!/^[0-9a-f]{12}$/.test(b.account_ref || "")) return err("BAD_ACCOUNT", "account_ref must be the 12-character reference shown in the customer's console", 400, rid);
      const aid = await env.KV.get(P + "handle:" + b.account_ref);
      if (!aid || aid === PLATFORM_AID) return err("BAD_ACCOUNT", "Unknown account_ref", 400, rid);
      const plan = b.plan ?? "business";
      if (!PLANS[plan] || plan === "free") return err("BAD_PLAN", "plan must be pro or business", 400, rid);
      if (!/^\d+(\.\d+)?$/.test(String(b.amount ?? "")) || Number(b.amount) <= 0) return err("BAD_AMOUNT", "amount must be a positive decimal string", 400, rid);
      const days = b.period_days ?? PERIOD_DAYS;
      if (!(Number.isInteger(days) && days >= 1 && days <= 366)) return err("BAD_PERIOD", "period_days must be 1-366", 400, rid);
      const v = planCheckoutSpec(env, { aid, plan, amount: String(b.amount), periodDays: days, title: b.title });
      if (v.error) return err(v.error[0], v.error[1], 400, rid);
      const c = await platform.checkouts("create", { spec: { ...v.spec, platform_billing: true }, origin: url.origin, limit: 1e9, handle: await platformHandle(env) });
      if (c.error) return err(c.error[0], c.error[1], 500, rid);
      await ledgerFor(env, aid).billing("pending", { pending: { checkout_id: c.checkout.id, url: c.checkout.url, expires_at: c.checkout.expires_at, plan, kind: "quote" } });
      return json({ ok: true, checkout: c.checkout, request_id: rid }, 201, rid);
    }

    if (x402 && path === "/v1/verify" && !req.headers.get("authorization")) return payPerCall(req, env, x402, url.origin, rid);

    if (path.startsWith("/v1/")) {
      const acct = await getAccount(env, req);
      if (!acct) return err("UNAUTHORIZED", "Missing or invalid API key. Create one with POST /v1/keys.", 401, rid);

      // ---- plans and billing (cloud/billing.js, AGPL-3.0-only) ----
      if (path === "/v1/billing" || path === "/v1/billing/upgrade" || path === "/v1/billing/cancel") {
        const ledger = ledgerFor(env, aidOf(acct)), platform = ledgerFor(env, PLATFORM_AID);
        if (!ledger || !platform) return err("BILLING_UNAVAILABLE", "Plans are not available on this deployment.", 501, rid);
        const cfg = billingConfig(env);
        try {
          await usageOf(env, acct);   // make sure the account object exists and balances are imported
          if (req.method === "GET" && path === "/v1/billing") {
            const { billing } = await ledger.billing("state");
            return json({ ok: true, billing, open: cfg.open, testnet: cfg.testnet, grace_days: GRACE_DAYS, period_days: PERIOD_DAYS,
              plans: Object.entries(PLANS).map(([id, p]) => ({ id, name: p.name, price_monthly: p.priceMonthly ?? null, price_from: p.priceFrom ?? null, purchasable: p.purchasable && cfg.open,
                limits: { verifications_per_month: p.verificationsPerMonth, webhook_endpoints: p.webhookEndpoints, active_watches: p.activeWatches, active_checkouts: p.activeCheckouts, event_retention: p.eventRetention } })),
              request_id: rid }, 200, rid);
          }
          if (req.method === "POST" && path === "/v1/billing/upgrade") {
            if (!cfg.open) return err("BILLING_NOT_OPEN", "Paid plans are not open yet. Your account stays on Free.", 403, rid);
            const { body: b, error } = await readJson(req);
            if (error) return err(error[0], error[1], error[2], rid);
            const plan = b.plan ?? "pro";
            if (!PLANS[plan] || !PLANS[plan].purchasable) return err("BAD_PLAN", plan === "business" ? "Business is priced by quote: contact us and we send a checkout link." : "Unknown plan", 400, rid);
            const { billing } = await ledger.billing("state");
            if (billing.pending_checkout && billing.pending_checkout.plan === plan) {
              const cur = await platform.checkouts(`get?id=${billing.pending_checkout.checkout_id}&public=1`);
              if (cur.checkout && ["open", "pending"].includes(cur.checkout.status)) return json({ ok: true, checkout: cur.checkout, existing: true, request_id: rid }, 200, rid);
            }
            if (billing.subscribed_plan === plan && billing.renews && ["active", "grace"].includes(billing.status))
              return err("ALREADY_SUBSCRIBED", `You are on ${PLANS[plan].name} until ${billing.paid_until}; a renewal link arrives ${3} days before it is due.`, 409, rid);
            const v = planCheckoutSpec(env, { aid: aidOf(acct), plan, amount: PLANS[plan].priceMonthly });
            if (v.error) return err("BILLING_MISCONFIGURED", "Billing settings are invalid: " + v.error[1], 500, rid);
            const c = await platform.checkouts("create", { spec: { ...v.spec, platform_billing: true }, origin: url.origin, limit: 1e9, handle: await platformHandle(env) });
            if (c.error) return err(c.error[0], c.error[1], 500, rid);
            await ledger.billing("pending", { pending: { checkout_id: c.checkout.id, url: c.checkout.url, expires_at: c.checkout.expires_at, plan, kind: "upgrade" } });
            return json({ ok: true, checkout: c.checkout, request_id: rid }, 201, rid);
          }
          if (req.method === "POST" && path === "/v1/billing/cancel") {
            const r = await ledger.billing("cancel");
            if (r.last_checkout) {
              await platform.checkouts("stop-renewal", { id: r.last_checkout }).catch(() => null);
              const last = await platform.checkouts(`get?id=${r.last_checkout}`).catch(() => ({}));
              if (last.checkout?.renewed_by) await platform.checkouts("cancel", { id: last.checkout.renewed_by }).catch(() => null);   // an open renewal link
            }
            return json({ ok: true, billing: r.state, request_id: rid }, 200, rid);
          }
        } catch { return err("BILLING_UNAVAILABLE", "Billing is temporarily unavailable. Retry.", 503, rid); }
        return err("METHOD_NOT_ALLOWED", "Use GET /v1/billing, POST /v1/billing/upgrade or POST /v1/billing/cancel", 405, rid);
      }

      if (req.method === "POST" && path === "/v1/keys/rotate") {
        // Replace this key with a new one for the same account; the old key is removed. Data, usage,
        // checkouts and webhooks stay with the account (aid), not the key.
        const key = newKey(), id = await sha256(key);
        const { id: oldId, usageNow, ...rest } = acct;
        await env.KV.put(P + "acct:" + id, JSON.stringify({ ...rest, aid: aidOf(acct), rotated_at: Date.now() }));
        await env.KV.delete(P + "acct:" + oldId);
        return json({ ok: true, api_key: key, note: "Store this key now; it cannot be shown again. The previous key stops working within about a minute.", request_id: rid }, 200, rid);
      }
      if (req.method === "DELETE" && path === "/v1/account") {
        // Self-service deletion: everything the account stored, then the key itself. Irreversible.
        const { body: b, error } = await readJson(req);
        if (error) return err(error[0], error[1], error[2], rid);
        if (b.confirm !== "DELETE") return err("CONFIRM_REQUIRED", 'Send {"confirm":"DELETE"} to delete this account, its data and its key. This cannot be undone; unused credits are lost.', 400, rid);
        const ledger = ledgerFor(env, aidOf(acct)), platform = ledgerFor(env, PLATFORM_AID);
        try {
          if (ledger) {
            const st = await ledger.billing("state");
            if (st.billing && st.billing.subscribed_plan) {   // stop plan renewals first, so no new payment links are created
              const r = await ledger.billing("cancel");
              if (platform && r.last_checkout) {
                await platform.checkouts("stop-renewal", { id: r.last_checkout }).catch(() => null);
                const last = await platform.checkouts(`get?id=${r.last_checkout}`).catch(() => ({}));
                if (last.checkout?.renewed_by) await platform.checkouts("cancel", { id: last.checkout.renewed_by }).catch(() => null);
              }
            }
            await ledger.deleteAll();
          }
          if (acct.handle) await env.KV.delete(P + "handle:" + acct.handle);
          await env.KV.delete(P + "acct:" + acct.id);
        } catch { return err("DELETE_FAILED", "Deletion did not complete. Retry; nothing that was already removed comes back.", 503, rid); }
        return json({ ok: true, deleted: true, note: "Account data and key deleted. The key stops working within about a minute.", request_id: rid }, 200, rid);
      }
      if (req.method === "GET" && path === "/v1/account") {
        let u;
        try { u = await usageOf(env, acct); } catch { return err("BILLING_UNAVAILABLE", "Account data is temporarily unavailable. Retry.", 503, rid); }
        const plan = limitsFor({ plan: u.plan });
        let daily = [];
        const l = ledgerFor(env, aidOf(acct));
        if (l) try { daily = (await l.usage("daily?days=" + encodeURIComponent(url.searchParams.get("days") || 30))).days; } catch { /* chart optional */ }
        await ensureHandle(env, acct);   // public account reference (also routes checkout pages)
        return json({ ok: true, account_ref: acct.handle ?? null, plan: { id: u.plan || "free", name: plan.name, limits: { verifications_per_month: plan.verificationsPerMonth, webhook_endpoints: plan.webhookEndpoints, active_watches: plan.activeWatches, active_checkouts: plan.activeCheckouts, event_retention: plan.eventRetention } },
          usage: u, daily, created_at: acct.created ? new Date(acct.created).toISOString() : null, features: { claims: !!l, webhooks: !!l && !!(await getSigner(env).catch(() => null)), checkout: !!l }, request_id: rid }, 200, rid);
      }
      if (req.method === "GET" && path === "/v1/usage") {
        try { return json({ ok: true, ...(await usageOf(env, acct)), request_id: rid }, 200, rid); }
        catch { return err("BILLING_UNAVAILABLE", "Usage is temporarily unavailable. Retry.", 503, rid); }
      }

      // ---- batch: each item runs through POST /v1/verify (same validation, billing, claims and receipts) ----
      if (path === "/v1/verify/batch") {
        if (req.method !== "POST") return err("METHOD_NOT_ALLOWED", "Use POST", 405, rid);
        const len = Number(req.headers.get("content-length") || 0);
        if (len > MAX_BATCH_BYTES) return err("BODY_TOO_LARGE", `Body must be at most ${MAX_BATCH_BYTES} bytes`, 413, rid);
        let b;
        try { const t = await req.text(); if (t.length > MAX_BATCH_BYTES) return err("BODY_TOO_LARGE", `Body must be at most ${MAX_BATCH_BYTES} bytes`, 413, rid); b = JSON.parse(t); }
        catch { return err("BAD_REQUEST", "JSON body required", 400, rid); }
        const items = b && b.items;
        if (!Array.isArray(items) || !items.length || items.length > MAX_BATCH_ITEMS) return err("BAD_BATCH", `items must be an array of 1-${MAX_BATCH_ITEMS} verification requests`, 400, rid);
        if (items.some(x => !x || typeof x !== "object" || Array.isArray(x) || JSON.stringify(x).length > MAX_BODY_BYTES)) return err("BAD_BATCH", `each item must be a JSON object of at most ${MAX_BODY_BYTES} bytes`, 400, rid);
        const results = new Array(items.length);
        let next = 0;
        const worker = async () => {
          while (next < items.length) {
            const i = next++;
            const r = await APP.fetch(new Request(url.origin + "/v1/verify", { method: "POST", body: JSON.stringify(items[i]),
              headers: { "content-type": "application/json", authorization: req.headers.get("authorization") || "", "cf-connecting-ip": req.headers.get("cf-connecting-ip") || "" } }), env);
            const j = await r.json().catch(() => ({ ok: false, code: "INTERNAL", error: "Unreadable item result" }));
            delete j.usage;
            results[i] = { index: i, status: r.status, ...j };
          }
        };
        await Promise.all(Array.from({ length: Math.min(BATCH_CONCURRENCY, items.length) }, worker));
        if (results.every(x => x.status === 401)) return err("UNAUTHORIZED", "Missing or unknown API key", 401, rid);
        let u = null; try { u = await usageOf(env, acct); } catch { /* optional */ }
        const billed = results.filter(x => x.billed && x.billed !== "none").length;
        return json({ ok: true, count: results.length, paid: results.filter(x => x.ok === true).length, billed, results, usage: u, request_id: rid }, 200, rid);
      }

      // ---- x402: verify that a facilitator's settlement really paid the requirements (never settles anything) ----
      if (path === "/v1/x402/verify") {
        if (req.method !== "POST") return err("METHOD_NOT_ALLOWED", "Use POST", 405, rid);
        const { body: b, error } = await readJson(req);
        if (error) return err(error[0], error[1], error[2], rid);
        const settlement = typeof b.settlement === "string" ? decodeSettlementHeader(b.settlement) : b.settlement;
        const payment = typeof b.payment === "string" ? decodePaymentHeader(b.payment) : (b.payment ?? null);
        if (b.order_id != null && !(typeof b.order_id === "string" && /^[\x20-\x7E]{1,128}$/.test(b.order_id))) return err("BAD_ORDER_ID", "order_id must be 1-128 printable ASCII characters", 400, rid);
        let verifyRes = null;
        // the on-chain check is one ordinary /v1/verify call (same billing, receipts and, with claim, double-claim protection)
        const viaApi = async ({ chain, tx, to, minAmount, token }) => {
          const r = await APP.fetch(new Request(url.origin + "/v1/verify", { method: "POST", headers: { "content-type": "application/json", authorization: req.headers.get("authorization") || "", "cf-connecting-ip": req.headers.get("cf-connecting-ip") || "" },
            body: JSON.stringify({ chain, tx, to, min_amount: minAmount, token, ...(b.claim === true ? { claim: true, order_id: b.order_id ?? "x402:" + normTx(chain, tx) } : {}) }) }), env);
          verifyRes = { status: r.status, body: await r.json() };
          return verifyRes.body.ok === true || verifyRes.body.code ? verifyRes.body : { ok: false, code: "INTERNAL", reason: "verification failed" };
        };
        let out;
        try { out = await verifyX402Settlement({ requirements: b.requirements, settlement, payment, verify: viaApi }); }
        catch (e) { return err(e.code || "BAD_REQUEST", String(e.message || e), 400, rid); }
        if (!verifyRes) return err(out.code, out.reason + " (not billed)", 400, rid);   // rejected before any on-chain check
        if (verifyRes.status !== 200) return json({ ...verifyRes.body, request_id: rid }, verifyRes.status, rid);
        if (!out.ok && out.code === "PAYER_MISMATCH" && b.claim === true && verifyRes.body.claim?.status === "new") {
          const l = ledgerFor(env, aidOf(acct)); if (l) await l.release(out.chain, normTx(out.chain, out.tx)).catch(() => {});   // don't keep a claim for a payment we reject
        }
        const v = verifyRes.body;
        return json({ ok: out.ok, ...(out.ok ? {} : { code: out.code, reason: out.reason }), chain: out.chain, tx: out.tx, payer: out.payer,
          paid: v.paid ?? null, token: v.token ?? null, from: v.from ?? null, senders: v.senders ?? [], confirmations: v.confirmations ?? null,
          receipt: v.receipt ?? null, claim: out.ok ? (v.claim ?? null) : null, billed: v.billed ?? "none", result: v, request_id: rid }, 200, rid);
      }

      if (req.method === "POST" && path === "/v1/verify") {
        const { body: b, error } = await readJson(req);
        if (error) return err(error[0], error[1], error[2], rid);
        let orderId = null;
        if (b.order_id != null) {
          orderId = typeof b.order_id === "number" && Number.isSafeInteger(b.order_id) ? String(b.order_id) : b.order_id;
          if (typeof orderId !== "string" || !ORDER_ID.test(orderId)) return err("BAD_ORDER_ID", "order_id must be 1-128 printable ASCII characters (not billed)", 400, rid);
        }
        const minConf = b.min_confirmations;
        if (minConf != null && !Number.isInteger(Number(minConf))) return err("BAD_CONFIRMATIONS", "min_confirmations must be an integer (not billed)", 400, rid);
        if (b.receipt_version != null && ![1, 2].includes(b.receipt_version)) return err("BAD_RECEIPT_VERSION", "receipt_version must be 1 or 2 (not billed)", 400, rid);
        if (b.request_digest != null && !(typeof b.request_digest === "string" && REQUEST_DIGEST.test(b.request_digest))) return err("BAD_REQUEST_DIGEST", "request_digest must be 64 lowercase hex characters (SHA-256 of the request; not billed)", 400, rid);
        const xmr = moneroOptions(b.chain ?? "base", b);
        if (xmr.error) return err(xmr.error[0], xmr.error[1] + " (not billed)", 400, rid);
        // Optional double-claim protection: one (chain, tx) per order_id, checked before billing.
        const wantClaim = b.claim === true, chain0 = b.chain ?? "base";
        let ledger = null, txKey = null;
        if (b.claim != null && typeof b.claim !== "boolean") return err("BAD_CLAIM", "claim must be true or false (not billed)", 400, rid);
        if (wantClaim) {
          if (orderId == null) return err("BAD_CLAIM", "claim: true requires order_id (not billed)", 400, rid);
          if (!CHAINS[chain0]) return err("BAD_CHAIN", `Unsupported chain "${chain0}" (not billed)`, 400, rid);
          if (typeof b.tx !== "string" || !b.tx.trim()) return err("BAD_TX", "tx is required (not billed)", 400, rid);
          ledger = ledgerFor(env, aidOf(acct));
          if (!ledger) return err("CLAIMS_UNAVAILABLE", "Double-claim protection is not enabled on this deployment (not billed).", 501, rid);
          txKey = normTx(chain0, b.tx);
          let ex;
          try { ex = await ledger.get(chain0, txKey); } catch { return err("CLAIMS_UNAVAILABLE", "Claims ledger unavailable; not billed. Retry.", 503, rid); }
          if (ex && ex.order_id !== orderId) await ledger.risk("reused", { chain: chain0, tx: txKey, attempted: orderId, existing: ex, via: "verify" }).catch(() => {});
          if (ex && ex.order_id !== orderId) return json({ ok: false, code: "ALREADY_CLAIMED", error: `This transaction was already claimed by order_id "${ex.order_id}" (not billed).`, order_id: ex.order_id, claimed_at: ex.claimed_at, receipt: ex.receipt, billed: "none", request_id: rid }, 409, rid);
          if (ex) return json({ ...ex.result, billed: "none", usage: await usageOf(env, acct), request_id: rid, order_id: orderId, receipt: ex.receipt, claim: { status: "existing", claimed_at: ex.claimed_at } }, 200, rid);
        }
        if (!CHAINS[b.chain ?? "base"]) return err("BAD_CHAIN", `Unsupported chain "${b.chain}". Supported: ${Object.keys(CHAINS).join(", ")} (not billed)`, 400, rid);
        let spent;
        try { spent = await bill(env, acct); } catch { return err("BILLING_UNAVAILABLE", "Billing is temporarily unavailable; not billed. Retry.", 503, rid); }
        if (!spent) return err("QUOTA_EXCEEDED", `Free allowance used up. Buy credits: send >= ${MIN_PURCHASE_USDC} USDC to ${TREASURY} and POST /v1/credits.`, 402, rid);
        const chain = b.chain ?? "base", minAmount = b.min_amount ?? b.minAmount;
        try {
          if (!CHAINS[chain]) throw new PaidOnChainError("BAD_CHAIN", `Unsupported chain "${chain}". Supported: ${Object.keys(CHAINS).join(", ")}`);
          const r = await verifyPayment({
            chain, tx: b.tx, to: b.to, minAmount, token: b.token ?? undefined, decimals: b.decimals ?? undefined, allowBridged: b.allow_bridged === true,
            minConfirmations: minConf == null ? undefined : Math.min(Math.max(Number(minConf), CHAINS[chain].family === "solana" ? 0 : 1), 64),
            finality: b.finality ?? undefined, rpc: rpcFor(env, chain), details: orderId != null, ...xmr.options,
          });
          const out = { ...r, billed: spent, request_id: rid };
          const atFinal = (b.finality ?? CHAINS[chain].finality) === "finalized";
          if (orderId != null) {
            // version 2 receipt, chained in the account's journal (unchained where the journal isn't available)
            const jl = ledgerFor(env, aidOf(acct)), handle = jl ? await ensureHandle(env, acct).catch(() => null) : null;
            const args = { chain, tx: b.tx, to: b.to, minAmount, orderId, r, account: handle, requestDigest: b.request_digest ?? null, finality: atFinal && r.ok ? "finalized" : "confirmed" };
            const rec = b.receipt_version === 1 ? await buildLegacyReceipt(env, url.origin, args).catch(() => ({ receipt: null, receipt_error: "SIGNING_ERROR" }))
              : jl ? await jl.journal("sign", { payload: receiptPayload(env, url.origin, args), kind: "verify", ref: orderId, account: handle }).catch(() => ({ receipt: null, receipt_error: "SIGNING_ERROR" }))
              : await buildReceipt(env, url.origin, args).catch(() => ({ receipt: null, receipt_error: "SIGNING_ERROR" }));
            Object.assign(out, { order_id: orderId }, rec);
          }
          if (wantClaim && r.ok) {
            let c;
            try { c = await ledger.claim({ chain, tx: txKey, order_id: orderId, result: r, receipt: out.receipt ?? null, finality: atFinal ? "finalized" : null }); }
            catch { await unbill(env, acct, spent); return err("CLAIMS_UNAVAILABLE", "Claims ledger unavailable; not billed. Retry.", 503, rid); }
            if (c.status === "conflict") {   // lost a race with a concurrent request for another order
              await unbill(env, acct, spent);
              return json({ ok: false, code: "ALREADY_CLAIMED", error: `This transaction was already claimed by order_id "${c.claim.order_id}" (not billed).`, order_id: c.claim.order_id, claimed_at: c.claim.claimed_at, receipt: c.claim.receipt, billed: "none", request_id: rid }, 409, rid);
            }
            out.claim = { status: c.status, claimed_at: c.claim.claimed_at, finality: c.claim.finality };
            // finality guardrail: a claim accepted before final depth is re-checked later (payment.finalized / payment.reverted)
            // (not for Monero: a later re-check would need the payer's proof, which is never stored)
            if (c.status === "new" && !atFinal && CHAINS[chain].family !== "monero") {
              try {
                await ledger.finality("schedule", { spec: { chain, tx: txKey, to: String(b.to), minAmount: String(minAmount), token: b.token ?? undefined, decimals: b.decimals ?? undefined,
                  allowBridged: b.allow_bridged === true, orderId, claimed: true, issuer: url.origin }, original: r, receipt: out.receipt ?? null });
              } catch { /* best effort: the claim stands; GET /v1/claims shows finality "confirmed" */ }
            }
          }
          out.usage = await usageOf(env, acct);
          return json(out, 200, rid);
        } catch (e) {
          await unbill(env, acct, spent);   // inputs/RPC errors are not billed
          if (e instanceof PaidOnChainError && e.code.startsWith("RPC")) return err(e.code, "Upstream RPC failed; not billed. Retry.", 502, rid);
          if (e instanceof PaidOnChainError) return err(e.code, e.message + " (not billed)", 400, rid);
          return err("INTERNAL", "Unexpected error; not billed.", 500, rid);
        }
      }

      if (req.method === "POST" && path === "/v1/credits") {
        const { body: b, error } = await readJson(req);
        if (error) return err(error[0], error[1], error[2], rid);
        const chain = String(b.chain || "base"), tx = String(b.tx || "").toLowerCase();
        if (!CREDIT_CHAINS.includes(chain)) return err("BAD_CHAIN", `Credits are bought with USDC on ${CREDIT_CHAINS.join(" or ")}.`, 400, rid);
        const lock = P + "credit-tx:" + chain + ":" + tx;
        if (await env.KV.get(lock)) return err("TX_USED", "This transaction was already redeemed for credits.", 409, rid);
        let r;
        try { r = await verifyPayment({ chain, tx, to: TREASURY, minAmount: MIN_PURCHASE_USDC, token: "USDC", rpc: rpcFor(env, chain) }); }
        catch (e) { return err(e.code || "INTERNAL", e.message, e.code?.startsWith("RPC") ? 502 : 400, rid); }
        if (!r.ok) return json({ ...r, hint: r.code === "UNDERPAID" ? `Minimum purchase is ${MIN_PURCHASE_USDC} USDC.` : undefined, request_id: rid }, 402, rid);
        const add = Math.floor(Number(r.paid) * CHECKS_PER_USDC);
        await env.KV.put(lock, JSON.stringify({ acct: acct.id, paid: r.paid, at: Date.now() }));
        const cl = ledgerFor(env, aidOf(acct));
        if (cl) {
          try { acct.usageNow = (await cl.usage("credit", { snapshot: snap(acct), n: add })).usage; }
          catch { await env.KV.delete(lock); return err("BILLING_UNAVAILABLE", "Could not add credits; the transaction was not redeemed. Retry.", 503, rid); }
        }
        else { acct.credits = (acct.credits || 0) + add; await saveAccount(env, acct); }
        return json({ ok: true, paid_usdc: r.paid, credits_added: add, usage: await usageOf(env, acct), request_id: rid }, 200, rid);
      }

      if (path === "/v1/claims" || path === "/v1/claims/release") {
        const ledger = ledgerFor(env, aidOf(acct));
        if (!ledger) return err("CLAIMS_UNAVAILABLE", "Double-claim protection is not enabled on this deployment.", 501, rid);
        try {
          if (req.method === "GET" && path === "/v1/claims") {
            const chain = url.searchParams.get("chain"), tx = url.searchParams.get("tx");
            if (tx) {
              if (!CHAINS[chain]) return err("BAD_CHAIN", "chain is required with tx", 400, rid);
              const c = await ledger.get(chain, normTx(chain, tx));
              return json({ ok: true, claimed: !!c, claim: c, request_id: rid }, 200, rid);
            }
            const before = url.searchParams.get("before");
            const l = await ledger.list(url.searchParams.get("limit") || 50, before ? Date.parse(before) : null);
            return json({ ok: true, total: l.total, claims: l.claims, request_id: rid }, 200, rid);
          }
          if (req.method === "POST" && path === "/v1/claims/release") {
            const { body: b, error } = await readJson(req);
            if (error) return err(error[0], error[1], error[2], rid);
            if (!CHAINS[b.chain]) return err("BAD_CHAIN", "chain is required", 400, rid);
            if (typeof b.tx !== "string" || !b.tx.trim()) return err("BAD_TX", "tx is required", 400, rid);
            const r = await ledger.release(b.chain, normTx(b.chain, b.tx));
            return json({ ok: true, released: !!r, previous: r, request_id: rid }, 200, rid);
          }
        } catch { return err("CLAIMS_UNAVAILABLE", "Claims ledger unavailable. Retry.", 503, rid); }
        return err("METHOD_NOT_ALLOWED", "Use GET /v1/claims or POST /v1/claims/release", 405, rid);
      }

      // ---- server-side watching of the merchant's own addresses (cloud/addresses.js, AGPL-3.0-only) ----
      const am = path.match(/^\/v1\/addresses(?:\/(adr_[0-9a-f]{20}))?$/);
      if (am || path === "/v1/transfers" || path === "/v1/address-settings") {
        const ledger = ledgerFor(env, aidOf(acct));
        if (!ledger) return err("ADDRESSES_UNAVAILABLE", "Address watching is not enabled on this deployment.", 501, rid);
        try {
          if (path === "/v1/address-settings") {
            if (req.method === "GET") return json({ ok: true, ...(await ledger.addresses("settings/get")), request_id: rid }, 200, rid);
            if (req.method !== "POST") return err("METHOD_NOT_ALLOWED", "Use GET or POST", 405, rid);
            const { body: b, error } = await readJson(req);
            if (error) return err(error[0], error[1], error[2], rid);
            const v = addressSettings(b);
            if (v.error) return err(v.error[0], v.error[1], 400, rid);
            return json({ ok: true, ...(await ledger.addresses("settings/set", { settings: v.settings })), request_id: rid }, 200, rid);
          }
          if (path === "/v1/transfers") {
            if (req.method !== "GET") return err("METHOD_NOT_ALLOWED", "Use GET", 405, rid);
            const st = url.searchParams.get("status"), ai = url.searchParams.get("address_id");
            if (st != null && !["pending", "matched", "unmatched", "ignored"].includes(st)) return err("BAD_STATUS", "status must be pending, matched, unmatched or ignored", 400, rid);
            if (ai != null && !/^adr_[0-9a-f]{20}$/.test(ai)) return err("BAD_ADDRESS_ID", "address_id must be an adr_ id", 400, rid);
            const qs = new URLSearchParams({ limit: url.searchParams.get("limit") || "50", ...(st ? { status: st } : {}), ...(ai ? { address_id: ai } : {}) });
            return json({ ok: true, ...(await ledger.addresses("transfers?" + qs)), request_id: rid }, 200, rid);
          }
          const id = am[1];
          if (!id && req.method === "GET") return json({ ok: true, ...(await ledger.addresses("list")), request_id: rid }, 200, rid);
          if (!id && req.method === "POST") {
            const { body: b, error } = await readJson(req);
            if (error) return err(error[0], error[1], error[2], rid);
            const handle = await ensureHandle(env, acct);
            const r = await ledger.addresses("add", { spec: b, issuer: url.origin, account: handle });
            if (r.error) return err(r.error[0], r.error[1], r.error[0] === "LIMIT_REACHED" ? 403 : 400, rid);
            return json({ ok: true, ...r, request_id: rid }, r.existing ? 200 : 201, rid);
          }
          if (id && req.method === "GET") { const r = await ledger.addresses("get?id=" + id); return r.error ? err(r.error[0], r.error[1], 404, rid) : json({ ok: true, ...r, request_id: rid }, 200, rid); }
          if (id && req.method === "DELETE") { const r = await ledger.addresses("delete", { id }); return r.error ? err(r.error[0], r.error[1], 404, rid) : json({ ok: true, ...r, request_id: rid }, 200, rid); }
          return err("METHOD_NOT_ALLOWED", "Use GET, POST or DELETE", 405, rid);
        } catch { return err("ADDRESSES_UNAVAILABLE", "Address watching is temporarily unavailable. Retry.", 503, rid); }
      }

      // ---- reconciliation, month close and accounting exports (cloud/reconcile.js, AGPL-3.0-only) ----
      const tm = path.match(/^\/v1\/transfers\/(trf_[0-9a-f]{20})\/match$/);
      if (path === "/v1/reconciliation" || path === "/v1/exports" || tm) {
        const ledger = ledgerFor(env, aidOf(acct));
        if (!ledger) return err("RECONCILIATION_UNAVAILABLE", "Reconciliation is not enabled on this deployment.", 501, rid);
        try {
          if (tm) {
            if (req.method !== "POST") return err("METHOD_NOT_ALLOWED", "Use POST", 405, rid);
            const { body: b, error } = await readJson(req);
            if (error) return err(error[0], error[1], error[2], rid);
            if (!(typeof b.order_id === "string" && /^[\x20-\x7E]{1,128}$/.test(b.order_id))) return err("BAD_ORDER_ID", "order_id must be 1-128 printable ASCII characters", 400, rid);
            const r = await ledger.addresses("match", { id: tm[1], order_id: b.order_id });
            if (r.error) return err(r.error[0], r.error[1], { NOT_FOUND: 404, ALREADY_CLAIMED: 409, BAD_STATE: 409 }[r.error[0]] || 400, rid);
            return json({ ok: true, ...r, request_id: rid }, 200, rid);
          }
          if (req.method !== "GET") return err("METHOD_NOT_ALLOWED", "Use GET", 405, rid);
          const period = url.searchParams.get("period") || new Date().toISOString().slice(0, 7);
          const currency = (url.searchParams.get("currency") || "USD").toUpperCase();
          if (!/^[A-Z]{3}$/.test(currency)) return err("BAD_CURRENCY", "currency must be a 3-letter code (ISO 4217)", 400, rid);
          const v = parseRates(url.searchParams, currency);
          if (v.error) return err(v.error[0], v.error[1], 400, rid);
          if (path === "/v1/reconciliation") {
            const r = await ledger.reconcile("report", { period, valuation: v });
            if (r.error) return err(r.error[0], r.error[1], r.error[0] === "TOO_LARGE" ? 413 : 400, rid);
            return json({ ok: true, ...r, statement_url: `${url.origin}/v1/statements/${period}`, request_id: rid }, 200, rid);
          }
          const format = url.searchParams.get("format") || "csv";
          if (!EXPORT_FORMATS.includes(format)) return err("BAD_FORMAT", `format must be one of ${EXPORT_FORMATS.join(", ")}`, 400, rid);
          if (format !== "csv") {
            let limits; try { limits = limitsFor(await usageOf(env, acct)); } catch { return err("RECONCILIATION_UNAVAILABLE", "Account data unavailable. Retry.", 503, rid); }
            if (!limits.accountingExports) return err("PLAN_REQUIRED", "Xero, QuickBooks and Fiken exports are part of the Business plan; the generic CSV (format=csv) and /v1/reconciliation are on every plan.", 403, rid);
          }
          const r = await ledger.reconcile("export", { period, format, valuation: v });
          if (r.error) return err(r.error[0], r.error[1], r.error[0] === "TOO_LARGE" ? 413 : 400, rid);
          return new Response(r.csv, { status: 200, headers: { "content-type": "text/csv; charset=utf-8", "content-disposition": `attachment; filename="paidonchain-${period}-${format}.csv"`,
            "cache-control": "no-store", "x-request-id": rid, "x-export-rows": String(r.rows), "x-export-skipped": String(r.skipped), "access-control-allow-origin": "*", "access-control-expose-headers": "x-export-rows, x-export-skipped, x-request-id" } });
        } catch { return err("RECONCILIATION_UNAVAILABLE", "Reconciliation is temporarily unavailable. Retry.", 503, rid); }
      }

      // ---- live event stream (server-sent events from the account object) ----
      if (path === "/v1/stream") {
        if (req.method !== "GET") return err("METHOD_NOT_ALLOWED", "Use GET", 405, rid);
        const ledger = ledgerFor(env, aidOf(acct));
        if (!ledger) return err("WEBHOOKS_UNAVAILABLE", "Events are not enabled on this deployment.", 501, rid);
        const after = req.headers.get("last-event-id") ?? url.searchParams.get("after") ?? "0";
        if (!/^\d{1,15}$/.test(after)) return err("BAD_CURSOR", "after / Last-Event-ID must be an event seq", 400, rid);
        let limits;
        try { limits = limitsFor(await usageOf(env, acct)); } catch { return err("WEBHOOKS_UNAVAILABLE", "Account data unavailable. Retry.", 503, rid); }
        try {
          const r = await ledger.raw(`/hooks/stream?after=${after}&max=${limits.streams ?? 1}`);
          if (r.status === 429) { const j = await r.json(); return err(j.code, j.error, 429, rid); }
          return new Response(r.body, { status: 200, headers: { "content-type": "text/event-stream; charset=utf-8", "cache-control": "no-store", "x-request-id": rid, "access-control-allow-origin": "*" } });
        } catch { return err("WEBHOOKS_UNAVAILABLE", "Stream unavailable. Retry.", 503, rid); }
      }

      // ---- prepaid meters for agents (cloud/meters.js, AGPL-3.0-only) ----
      const mm = path.match(/^\/v1\/meters(?:\/([^/]+))?(?:\/(topups|debit|tokens))?(?:\/(spt_[0-9a-f]{20}))?(?:\/(revoke))?$/);
      if (mm || path === "/v1/meter-settings") {
        const ledger = ledgerFor(env, aidOf(acct));
        if (!ledger) return err("METERS_UNAVAILABLE", "Meters are not enabled on this deployment.", 501, rid);
        let limits;
        try { limits = limitsFor(await usageOf(env, acct)); } catch { return err("METERS_UNAVAILABLE", "Account data unavailable. Retry.", 503, rid); }
        try {
          if (path === "/v1/meter-settings") {
            if (req.method === "GET") return json({ ok: true, ...(await ledger.meters("settings/get")), request_id: rid }, 200, rid);
            if (req.method !== "POST") return err("METHOD_NOT_ALLOWED", "Use GET or POST", 405, rid);
            const { body: b, error } = await readJson(req);
            if (error) return err(error[0], error[1], error[2], rid);
            const v = meterSettings(b);
            if (v.error) return err(v.error[0], v.error[1], 400, rid);
            return json({ ok: true, ...(await ledger.meters("settings/set", { settings: v.settings })), request_id: rid }, 200, rid);
          }
          const [, seg, action, tokenId, revoke] = mm;
          let payer = null;
          if (seg != null) { try { payer = decodeURIComponent(seg); } catch { payer = ""; } }
          const tokenDebit = payer === "debit" && !action;   // POST /v1/meters/debit: the spend token names the payer
          if (payer != null && !tokenDebit && (!PAYER_ID.test(payer) || payer === "debit")) return err("BAD_PAYER", "payer_id must be 1-128 characters [A-Za-z0-9._:@-] (and not \"debit\")", 400, rid);
          if (payer == null && req.method === "GET") return json({ ok: true, ...(await ledger.meters(`list?limit=${encodeURIComponent(url.searchParams.get("limit") || 100)}`)), request_id: rid }, 200, rid);
          if (payer != null && !tokenDebit && !action && req.method === "GET") {
            const r = await ledger.meters(`get?payer=${encodeURIComponent(payer)}&limit=${encodeURIComponent(url.searchParams.get("limit") || 50)}`);
            return r.error ? err(r.error[0], r.error[1], 404, rid) : json({ ok: true, ...r, request_id: rid }, 200, rid);
          }
          if ((action === "debit" || tokenDebit) && req.method === "POST") {
            const { body: b, error } = await readJson(req);
            if (error) return err(error[0], error[1], error[2], rid);
            const token = b.spend_token ?? req.headers.get("x-spend-token");
            if (tokenDebit && !token) return err("SPEND_TOKEN_REQUIRED", "POST /v1/meters/debit needs a spend_token (or use /v1/meters/{payer_id}/debit)", 400, rid);
            if (token != null && !/^pst_[0-9a-f]{40}$/.test(String(token))) return err("BAD_SPEND_TOKEN", "Malformed spend token", 401, rid);
            if (b.request_digest != null && !(typeof b.request_digest === "string" && REQUEST_DIGEST.test(b.request_digest))) return err("BAD_REQUEST_DIGEST", "request_digest must be 64 lowercase hex characters", 400, rid);
            if (b.unit != null && !Object.values(METER_UNITS).includes(b.unit)) return err("BAD_UNIT", "unit must be USD or EUR", 400, rid);
            const r = await ledger.meters("debit", { payer: tokenDebit ? null : payer, tokenHash: token ? await sha256(String(token)) : null, unit: b.unit ?? "USD", amount: b.amount,
              idempotency_key: b.idempotency_key, request_digest: b.request_digest ?? null, debitsPerMonth: limits.debitsPerMonth, issuer: url.origin, account: await ensureHandle(env, acct) });
            const { status, ...body } = r;
            return json({ ...body, request_id: rid }, r.ok ? 200 : status, rid);
          }
          if (action === "topups" && req.method === "POST") {
            const { body: b, error } = await readJson(req);
            if (error) return err(error[0], error[1], error[2], rid);
            const chain = b.chain ?? "base", token = b.token ?? "USDC";
            if (!CHAINS[chain]) return err("BAD_CHAIN", `Unsupported chain "${chain}" (not billed)`, 400, rid);
            if (!METER_UNITS[token]) return err("BAD_TOKEN", "Meters are topped up with USDC, USDT, DAI or EURC (not billed)", 400, rid);
            if (typeof b.tx !== "string" || !b.tx.trim() || b.tx.length > 128) return err("BAD_TX", "tx is required (not billed)", 400, rid);
            if (b.finality != null && !["latest", "safe", "finalized"].includes(b.finality)) return err("BAD_FINALITY", "finality must be latest, safe or finalized (not billed)", 400, rid);
            const to = b.to ?? (await ledger.meters("settings/get")).settings.pay_to?.[chain];
            if (!to) return err("BAD_TO", `to is required (or set pay_to.${chain} with POST /v1/meter-settings) (not billed)`, 400, rid);
            const txKey = normTx(chain, b.tx), ex = await ledger.get(chain, txKey);
            const handle = await ensureHandle(env, acct);
            if (ex && ex.order_id !== "meter:" + payer) await ledger.risk("reused", { chain, tx: txKey, attempted: "meter:" + payer, existing: ex, via: "meter" }).catch(() => {});
            if (ex && ex.order_id !== "meter:" + payer) return json({ ok: false, code: "ALREADY_CLAIMED", error: `This transaction was already claimed by order_id "${ex.order_id}" (not billed).`, order_id: ex.order_id, billed: "none", request_id: rid }, 409, rid);
            if (ex) {   // the same top-up again: answered from the meter, not billed
              const r = await ledger.meters("topup", { payer, chain, tx: txKey, to, minAmount: "0.000001", token, r: ex.result, issuer: url.origin, account: handle, maxPayers: limits.meterPayers });
              return json({ ok: true, ...r, billed: "none", request_id: rid }, 200, rid);
            }
            const minAmount = b.min_amount ?? "0.000001";
            if (!/^\d{1,30}(\.\d{1,36})?$/.test(String(minAmount))) return err("BAD_AMOUNT", "min_amount must be a decimal string (not billed)", 400, rid);
            let spent;
            try { spent = await bill(env, acct); } catch { return err("BILLING_UNAVAILABLE", "Billing is temporarily unavailable; not billed. Retry.", 503, rid); }
            if (!spent) return err("QUOTA_EXCEEDED", `Free allowance used up. Buy credits: send >= ${MIN_PURCHASE_USDC} USDC to ${TREASURY} and POST /v1/credits.`, 402, rid);
            let r;
            try { r = await verifyPayment({ chain, tx: b.tx, to, minAmount, token, finality: b.finality ?? undefined, rpc: rpcFor(env, chain), details: true }); }
            catch (e) {
              await unbill(env, acct, spent);
              if (e instanceof PaidOnChainError && e.code.startsWith("RPC")) return err(e.code, "Upstream RPC failed; not billed. Retry.", 502, rid);
              if (e instanceof PaidOnChainError) return err(e.code, e.message + " (not billed)", 400, rid);
              return err("INTERNAL", "Unexpected error; not billed.", 500, rid);
            }
            if (!r.ok) return json({ ...r, credited: null, billed: spent, usage: await usageOf(env, acct), request_id: rid }, 200, rid);
            const t = await ledger.meters("topup", { payer, chain, tx: txKey, to, minAmount, token, r, issuer: url.origin, account: handle, maxPayers: limits.meterPayers });
            if (t.error) { await unbill(env, acct, spent); return err(t.error[0], t.error[1] + " (not billed)", t.error[0] === "ALREADY_CLAIMED" ? 409 : t.error[0] === "LIMIT_REACHED" ? 403 : 400, rid); }
            return json({ ok: true, ...t, result: r, billed: spent, usage: await usageOf(env, acct), request_id: rid }, 201, rid);
          }
          if (action === "tokens") {
            if (!tokenId && req.method === "GET") return json({ ok: true, ...(await ledger.meters(`tokens/list?payer=${encodeURIComponent(payer)}`)), request_id: rid }, 200, rid);
            if (!tokenId && req.method === "POST") {
              const { body: b, error } = await readJson(req);
              if (error) return err(error[0], error[1], error[2], rid);
              const r = await ledger.meters("tokens/create", { payer, unit: b.unit ?? "USD", max_per_call: b.max_per_call ?? null, max_per_day: b.max_per_day ?? null, expires_in: b.expires_in ?? null, label: b.label ?? null, maxPayers: limits.meterPayers });
              if (r.error) return err(r.error[0], r.error[1], r.error[0] === "LIMIT_REACHED" ? 403 : 400, rid);
              return json({ ok: true, ...r, note: "Give this token to the payer; it can't be shown again.", request_id: rid }, 201, rid);
            }
            if (tokenId && ((revoke && req.method === "POST") || (!revoke && req.method === "DELETE"))) {
              const r = await ledger.meters("tokens/revoke", { payer, id: tokenId });
              return r.error ? err(r.error[0], r.error[1], 404, rid) : json({ ok: true, ...r, request_id: rid }, 200, rid);
            }
          }
        } catch { return err("METERS_UNAVAILABLE", "Meters are temporarily unavailable; not billed. Retry.", 503, rid); }
        return err("METHOD_NOT_ALLOWED", "Unsupported method for this route. See /docs/agents-pay-per-request#prepaid-meters", 405, rid);
      }

      // ---- receipt journal and statements (cloud/journal.js, AGPL-3.0-only) ----
      const sm = path.match(/^\/v1\/statements\/([^/]+)$/);   // the period is validated in the journal (BAD_PERIOD)
      if (path === "/v1/journal" || sm) {
        const ledger = ledgerFor(env, aidOf(acct));
        if (!ledger) return err("JOURNAL_UNAVAILABLE", "The receipt journal is not enabled on this deployment.", 501, rid);
        if (req.method !== "GET") return err("METHOD_NOT_ALLOWED", "Use GET", 405, rid);
        try {
          if (!sm) {
            const r = await ledger.journal(`list?after=${encodeURIComponent(url.searchParams.get("after") || 0)}&limit=${encodeURIComponent(url.searchParams.get("limit") || 100)}`);
            return json({ ok: true, ...r, request_id: rid }, 200, rid);
          }
          const r = await ledger.journal(`statement?period=${encodeURIComponent(sm[1])}&iss=${encodeURIComponent(url.origin)}` + (url.searchParams.get("receipts") === "1" ? "&receipts=1" : ""));
          if (r.error) return err(r.error[0], r.error[1], r.error[0] === "SIGNING_DISABLED" ? 501 : r.error[0] === "TOO_LARGE" ? 413 : 400, rid);
          return json({ ok: true, ...r, request_id: rid }, 200, rid);
        } catch { return err("JOURNAL_UNAVAILABLE", "The receipt journal is temporarily unavailable. Retry.", 503, rid); }
      }

      // ---- checkouts (cloud/, AGPL-3.0-only) ----
      const cm = path.match(/^\/v1\/checkouts(?:\/(chk_[0-9a-f]{28}))?(?:\/(cancel|stop-renewal))?$/);
      if (cm) {
        const [, cid, action] = cm;
        const ledger = ledgerFor(env, aidOf(acct));
        if (!ledger) return err("CHECKOUTS_UNAVAILABLE", "Checkouts are not enabled on this deployment.", 501, rid);
        const out = (o, okStatus = 200) => o && o.error ? err(o.error[0], o.error[1], { NOT_FOUND: 404, LIMIT_REACHED: 403, BAD_STATE: 409 }[o.error[0]] || 400, rid) : json({ ok: true, ...o, request_id: rid }, okStatus, rid);
        try {
          if (!cid && req.method === "POST") {
            const { body: b, error } = await readJson(req);
            if (error) return err(error[0], error[1], error[2], rid);
            const v = checkoutSpec(b);
            if (v.error) return err(v.error[0], v.error[1], 400, rid);
            await ensureHandle(env, acct);   // public routing handle for /pay pages; never derived from the API key
            await usageOf(env, acct);   // make sure balances are in the Durable Object before buyers can submit
            return out(await ledger.checkouts("create", { spec: v.spec, origin: url.origin, limit: limitsFor(await usageOf(env, acct)).activeCheckouts, handle: acct.handle }), 201);
          }
          if (!cid && req.method === "GET") return out(await ledger.checkouts(`?limit=${encodeURIComponent(url.searchParams.get("limit") || 50)}` + (url.searchParams.get("status") ? `&status=${encodeURIComponent(url.searchParams.get("status"))}` : "")));
          if (cid && !action && req.method === "GET") { const r = await ledger.checkouts(`get?id=${cid}`); return r.checkout ? out(r) : err("NOT_FOUND", "No such checkout", 404, rid); }
          if (cid && action === "cancel" && req.method === "POST") return out(await ledger.checkouts("cancel", { id: cid }));
          if (cid && action === "stop-renewal" && req.method === "POST") return out(await ledger.checkouts("stop-renewal", { id: cid }));
        } catch { return err("CHECKOUTS_UNAVAILABLE", "Checkout service unavailable. Retry.", 503, rid); }
        return err("METHOD_NOT_ALLOWED", "Unsupported method for this route. See /docs/checkout", 405, rid);
      }

      // ---- webhooks, events and watches (cloud/, AGPL-3.0-only) ----
      const hm = path.match(/^\/v1\/(webhooks|events|watches)(?:\/([a-z]{3}_[0-9a-f]{20}))?(?:\/(enable|test|deliveries|replay|cancel))?$/);
      if (hm) {
        const [, kind, id, action] = hm;
        const ledger = ledgerFor(env, aidOf(acct));
        if (!ledger) return err("WEBHOOKS_UNAVAILABLE", "Webhooks and watches are not enabled on this deployment.", 501, rid);
        let limits;
        try { limits = limitsFor(await usageOf(env, acct)); } catch { return err("WEBHOOKS_UNAVAILABLE", "Account data unavailable. Retry.", 503, rid); }
        const out = (o, okStatus = 200) => o && o.error ? err(o.error[0], o.error[1], o.error[0] === "NOT_FOUND" ? 404 : o.error[0] === "LIMIT_REACHED" ? 403 : 400, rid) : json({ ok: true, ...o, request_id: rid }, okStatus, rid);
        try {
          if (kind === "webhooks") {
            if (!id && req.method === "GET") return out(await ledger.hooks("endpoints"));
            if (!id && req.method === "POST") {
              if (!(await getSigner(env).catch(() => null))) return err("WEBHOOKS_UNAVAILABLE", "Webhook signing needs a receipt signing key on this deployment.", 501, rid);
              const { body: b, error } = await readJson(req);
              if (error) return err(error[0], error[1], error[2], rid);
              return out(await ledger.hooks("endpoints/add", { url: b.url, events: b.events, limit: limits.webhookEndpoints }), 201);
            }
            if (id && !action && req.method === "DELETE") return out(await ledger.hooks("endpoints/delete", { id }));
            if (id && action === "enable" && req.method === "POST") return out(await ledger.hooks("endpoints/enable", { id }));
            if (id && action === "test" && req.method === "POST") return out(await ledger.hooks("endpoints/test", { id }));
            if (id && action === "deliveries" && req.method === "GET") return out(await ledger.hooks(`endpoints/deliveries?id=${id}&limit=${encodeURIComponent(url.searchParams.get("limit") || 50)}`));
          }
          if (kind === "events") {
            const after = url.searchParams.get("after");
            if (after != null && !/^\d{1,15}$/.test(after)) return err("BAD_CURSOR", "after must be an event seq (a non-negative integer)", 400, rid);
            if (!id && req.method === "GET") return out(await ledger.hooks(`events?limit=${encodeURIComponent(url.searchParams.get("limit") || 50)}` + (url.searchParams.get("type") ? `&type=${encodeURIComponent(url.searchParams.get("type"))}` : "") + (after != null ? `&after=${after}` : "")));
            if (id && action === "replay" && req.method === "POST") {
              const { body: b, error } = await readJson(req);
              if (error) return err(error[0], error[1], error[2], rid);
              return out(await ledger.hooks("events/replay", { id, endpoint_id: b.endpoint_id ?? null }));
            }
          }
          if (kind === "watches") {
            if (!id && req.method === "GET") return out(await ledger.hooks(`watches?limit=${encodeURIComponent(url.searchParams.get("limit") || 50)}` + (url.searchParams.get("status") ? `&status=${encodeURIComponent(url.searchParams.get("status"))}` : "")));
            if (id && !action && req.method === "GET") { const r = await ledger.hooks(`watches/get?id=${id}`); return r.watch ? out(r) : err("NOT_FOUND", "No such watch", 404, rid); }
            if (id && action === "cancel" && req.method === "POST") return out(await ledger.hooks("watches/cancel", { id }));
            if (!id && req.method === "POST") {
              const { body: b, error } = await readJson(req);
              if (error) return err(error[0], error[1], error[2], rid);
              const spec = await watchSpec(b, url.origin);
              if (spec.error) return err(spec.error[0], spec.error[1] + " (not billed)", 400, rid);
              if (spec.orderId != null) spec.account = await ensureHandle(env, acct).catch(() => null);
              const spent = await bill(env, acct);   // errors fall through to WEBHOOKS_UNAVAILABLE (503), nothing billed
              if (!spent) return err("QUOTA_EXCEEDED", `Free allowance used up. Buy credits: send >= ${MIN_PURCHASE_USDC} USDC to ${TREASURY} and POST /v1/credits.`, 402, rid);
              let r;
              try { r = await ledger.hooks("watches/add", { spec, limit: limits.activeWatches }); }
              catch (e) { await unbill(env, acct, spent); throw e; }
              if (r.error || r.existing) await unbill(env, acct, spent);
              if (r.error) return out(r);
              return json({ ok: true, watch: r.watch, existing: !!r.existing, billed: r.existing ? "none" : spent, usage: await usageOf(env, acct), request_id: rid }, r.existing ? 200 : 201, rid);
            }
          }
        } catch { return err("WEBHOOKS_UNAVAILABLE", "Webhook service unavailable; not billed. Retry.", 503, rid); }
        return err("METHOD_NOT_ALLOWED", "Unsupported method for this route. See /docs/webhooks", 405, rid);
      }

      if (req.method === "GET" && path === "/v1/payment-uri") {
        try { return json({ ok: true, uri: paymentURI({ chain: url.searchParams.get("chain") || "base", to: url.searchParams.get("to"), amount: url.searchParams.get("amount") || undefined, token: url.searchParams.get("token") || undefined, allowBridged: url.searchParams.get("allow_bridged") === "true" }), request_id: rid }, 200, rid); }
        catch (e) { return err(e.code || "BAD_REQUEST", e.message, 400, rid); }
      }
      return err("NOT_FOUND", "No such API route. See /docs/api", 404, rid);
    }

    // ---- site ----
    if (req.method === "GET" || req.method === "HEAD") {
      if (path === "/x402-test") {   // temporary: remove after the first live payment and the Agent402 listing
        const r = html(x402TestPage(), 200, req.method === "HEAD", "no-store");
        r.headers.set("x-robots-tag", "noindex, nofollow");
        return r;
      }
      const page = siteRoute(path, { TREASURY, FREE_PER_MONTH, CHECKS_PER_USDC, MIN_PURCHASE_USDC, API_VERSION, billingOpen: billingConfig(env).open && !!ledgerFor(env, PLATFORM_AID) });
      if (page) return html(page.html, page.status, req.method === "HEAD", null, page.status === 200 && !NO_COUNTER.has(path.replace(/\/+$/, "")));
      if ((req.headers.get("accept") || "").includes("text/html")) return html(notFound(path), 404, req.method === "HEAD");
    }
    return err("NOT_FOUND", "Not found. See /docs", 404, rid);
  },
};
export default APP;
// Validate a watch request up front, so bad input is rejected before billing and before any RPC call.
/** Validate meter settings: where payers top up. */
function meterSettings(b) {
  const pay_to = b.pay_to ?? {};
  if (typeof pay_to !== "object" || Array.isArray(pay_to) || Object.keys(pay_to).length > 30) return { error: ["BAD_PAY_TO", "pay_to must be an object of chain: address (at most 30)"] };
  for (const [chain, to] of Object.entries(pay_to)) {
    if (!CHAINS[chain]) return { error: ["BAD_CHAIN", `Unsupported chain "${chain}"`] };
    if (CHAINS[chain].family === "monero") return { error: ["UNSUPPORTED", "Meters are topped up in stablecoins; Monero is not supported here"] };
    try { paymentURI({ chain, to, token: CHAINS[chain].family === "bitcoin" ? undefined : "USDC" }); }
    catch (e) { if (e.code !== "UNSUPPORTED" && e.code !== "BAD_TOKEN") return { error: ["BAD_PAY_TO", `pay_to.${chain}: ${e.message}`] }; }
  }
  const tokens = b.tokens ?? ["USDC"];
  if (!Array.isArray(tokens) || !tokens.length || tokens.some(t => !METER_UNITS[t])) return { error: ["BAD_TOKEN", "tokens must list USDC, USDT, DAI or EURC"] };
  if (b.min_topup != null && !/^\d{1,15}(\.\d{1,6})?$/.test(String(b.min_topup))) return { error: ["BAD_AMOUNT", "min_topup must be a decimal string"] };
  return { settings: { pay_to, tokens: [...new Set(tokens)], min_topup: b.min_topup == null ? null : String(b.min_topup) } };
}

/** The account's public reference (12 hex): routes checkout pages and is written into receipts. Created on first use. */
/** POST /v1/address-settings: { rpc: { <chain>: "https://…" | ["https://…", …] | null } }. */
function addressSettings(b) {
  if (!b || typeof b !== "object" || Array.isArray(b)) return { error: ["BAD_REQUEST", "body must be a JSON object"] };
  const rpc = {};
  if (b.rpc != null) {
    if (typeof b.rpc !== "object" || Array.isArray(b.rpc)) return { error: ["BAD_RPC", "rpc must map chain ids to https URLs"] };
    for (const [chain, v] of Object.entries(b.rpc)) {
      if (!CHAINS[chain]) return { error: ["BAD_CHAIN", `Unsupported chain "${chain}"`] };
      if (v == null) continue;
      const list = Array.isArray(v) ? v : [v];
      if (!list.length || list.length > 3 || !list.every(u => typeof u === "string" && validRpcUrl(u))) return { error: ["BAD_RPC", `rpc.${chain} must be 1-3 https URLs with a host name (no IP addresses, no user:password)`] };
      rpc[chain] = list;
    }
  }
  return { settings: { rpc } };
}

async function ensureHandle(env, acct) {
  if (!acct.handle && ledgerFor(env, aidOf(acct))) {
    acct.handle = [...crypto.getRandomValues(new Uint8Array(6))].map(x => x.toString(16).padStart(2, "0")).join("");
    await env.KV.put(P + "handle:" + acct.handle, aidOf(acct)); await saveAccount(env, acct);
  }
  return acct.handle ?? null;
}

async function watchSpec(b, origin) {
  const chain = b.chain ?? "base";
  if (!CHAINS[chain]) return { error: ["BAD_CHAIN", `Unsupported chain "${chain}"`] };
  if (CHAINS[chain].family === "monero") return { error: ["UNSUPPORTED", "Watching a Monero transaction is not supported: " + NO_PROOF_STORAGE] };
  if (typeof b.tx !== "string" || !b.tx.trim() || b.tx.length > 128) return { error: ["BAD_TX", "tx is required"] };
  const minAmount = b.min_amount ?? b.minAmount;
  if (minAmount == null || !/^\d+(\.\d+)?$/.test(String(minAmount))) return { error: ["BAD_AMOUNT", "min_amount must be a decimal string"] };
  let orderId = null;
  if (b.order_id != null) { orderId = typeof b.order_id === "number" && Number.isSafeInteger(b.order_id) ? String(b.order_id) : b.order_id; if (typeof orderId !== "string" || !ORDER_ID.test(orderId)) return { error: ["BAD_ORDER_ID", "order_id must be 1-128 printable ASCII characters"] }; }
  if (b.claim != null && typeof b.claim !== "boolean") return { error: ["BAD_CLAIM", "claim must be true or false"] };
  if (b.claim === true && orderId == null) return { error: ["BAD_CLAIM", "claim: true requires order_id"] };
  if (b.until != null && !["confirmed", "finalized"].includes(b.until)) return { error: ["BAD_UNTIL", "until must be confirmed or finalized"] };
  if (b.fulfill_at != null && !["confirmed", "finalized"].includes(b.fulfill_at)) return { error: ["BAD_FULFILL_AT", "fulfill_at must be confirmed or finalized"] };
  if (b.until != null && b.fulfill_at != null && b.until !== b.fulfill_at) return { error: ["BAD_FULFILL_AT", "until and fulfill_at must match when both are given"] };
  if (b.finality != null && !["latest", "safe", "finalized"].includes(b.finality)) return { error: ["BAD_FINALITY", "finality must be latest, safe or finalized"] };
  if (b.expires_in != null && !(Number.isInteger(b.expires_in) && b.expires_in >= 60 && b.expires_in <= 86400)) return { error: ["BAD_EXPIRES", "expires_in must be 60-86400 seconds"] };
  const minConf = b.min_confirmations;
  if (minConf != null && !Number.isInteger(Number(minConf))) return { error: ["BAD_CONFIRMATIONS", "min_confirmations must be an integer"] };
  try { paymentURI({ chain, to: b.to, token: b.token ?? undefined, allowBridged: b.allow_bridged === true }); }
  catch (e) { if (e.code !== "UNSUPPORTED") return { error: [e.code || "BAD_REQUEST", e.message] }; }
  if (b.decimals != null && !(Number.isInteger(b.decimals) && b.decimals >= 0 && b.decimals <= 36)) return { error: ["BAD_DECIMALS", "decimals must be an integer 0-36"] };
  return { chain, tx: normTx(chain, b.tx), to: String(b.to), minAmount: String(minAmount), token: b.token ?? undefined, decimals: b.decimals ?? undefined,
    allowBridged: b.allow_bridged === true, finality: b.finality ?? undefined, until: b.until ?? b.fulfill_at ?? "confirmed", expiresIn: b.expires_in ?? undefined,
    minConfirmations: minConf == null ? undefined : Math.min(Math.max(Number(minConf), CHAINS[chain].family === "solana" ? 0 : 1), 64),
    orderId, claim: b.claim === true, issuer: String(origin) };
}

function consumeMonthRollover(a) { const m = month(); if (a.month !== m) { a.month = m; a.freeUsed = 0; } }
function refund(a, spent) { if (spent === "free") a.freeUsed--; else if (spent === "credit") a.credits++; }
const SECURITY_HEADERS = {
  "x-content-type-options": "nosniff",
  "referrer-policy": "strict-origin-when-cross-origin",
  "permissions-policy": "camera=(), microphone=(), geolocation=()",
  "content-security-policy": "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; font-src 'self'; connect-src 'self' https:; worker-src 'self' blob:; object-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
};
// Cloudflare adds its visitor counter to HTML pages. It may run only where no API key or payment is handled.
const NO_COUNTER = new Set(["/account", "/console", "/checkout/builder"]);
const COUNTER_CSP = SECURITY_HEADERS["content-security-policy"].replace("script-src 'self'", "script-src 'self' https://static.cloudflareinsights.com");
const x402TestPage = () => layout({ title: "Test payment", desc: "One small x402 test payment.", path: "/x402-test", body: x402TestBody(), noindex: true, bare: true }).replace('content="noindex"', 'content="noindex, nofollow"');
const payPage = () => layout({ title: "Checkout", desc: "Pay with stablecoins directly to the merchant.", path: "/pay", body: payBody(), noindex: true, bare: true });
const receiptPage = c => layout({ title: "Receipt", desc: "Payment receipt", path: "/pay", body: receiptBody(c), noindex: true, bare: true });

function html(s, status = 200, head = false, cache = null, counter = false) {
  return new Response(head ? null : s, { status, headers: { "content-type": "text/html; charset=utf-8", "cache-control": cache || (status === 200 ? "public, max-age=300" : "no-store"), ...SECURITY_HEADERS, ...(counter && { "content-security-policy": COUNTER_CSP }) } });
}
