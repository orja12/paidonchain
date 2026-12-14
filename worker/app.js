// PaidOnChain hosted API + docs site: request handling, billing constants and helpers.
// The Worker entry point is worker/index.js. Billing runs on PaidOnChain itself.
import { verifyPayment, paymentURI, PaidOnChainError, CHAINS, signReceipt, publicJwkFrom, listChains, NOT_SUPPORTED } from "../src/index.js";
import { route as siteRoute, notFound, PAGE_PATHS, DOC_PAGES } from "./site/index.js";
import { openapi, postman, llmsTxt } from "./openapi.js";
import { LIB_SOURCES } from "./lib-sources.js";
import { ledgerFor } from "../cloud/ledger.js";

export const TREASURY = "0xB1a65c3a55Cb23B230b3e11C1Ea08504a3099c8e"; // receives credit purchases
export const FREE_PER_MONTH = 100;
export const CHECKS_PER_USDC = 1000;     // 0.001 USDC per check
export const MIN_PURCHASE_USDC = "5";
export const API_VERSION = "2026-12-15";
export const CREDIT_CHAINS = ["base", "arbitrum"]; // credits are bought with native USDC on these chains
const KEYS_PER_IP_PER_DAY = 3;
const MAX_BODY_BYTES = 16 * 1024;
const P = "poc:"; // KV key prefix
// Public IndexNow ownership key (not a secret: search engines fetch it from /<key>.txt)
const INDEXNOW_KEY = "782ff3c97f920dcafa173369221aed48";
const ORDER_ID = /^[\x20-\x7E]{1,128}$/; // printable ASCII, 1-128 chars

const CORS = { "access-control-allow-origin": "*", "access-control-expose-headers": "x-request-id, x-paidonchain-api-version" };
const json = (o, s = 200, rid = "") => new Response(JSON.stringify(o, null, 2), {
  status: s,
  headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", "x-request-id": rid, "x-paidonchain-api-version": API_VERSION, "x-content-type-options": "nosniff", ...CORS },
});
const err = (code, message, s, rid) => json({ ok: false, code, error: message, request_id: rid }, s, rid);
const month = () => new Date().toISOString().slice(0, 7);
const day = () => new Date().toISOString().slice(0, 10);

async function sha256(s) {
  const d = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s));
  return [...new Uint8Array(d)].map(b => b.toString(16).padStart(2, "0")).join("");
}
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
  return raw ? { id, ...JSON.parse(raw) } : null;
}
const saveAccount = (env, a) => { const { id, ...rest } = a; return env.KV.put(P + "acct:" + id, JSON.stringify(rest)); };

// Spend one check: monthly free allowance first, then prepaid credits.
export function consume(acct) {
  const m = month();
  if (acct.month !== m) { acct.month = m; acct.freeUsed = 0; }
  if (acct.freeUsed < FREE_PER_MONTH) { acct.freeUsed++; return "free"; }
  if (acct.credits > 0) { acct.credits--; return "credit"; }
  return null;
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

// ---- receipt signing (optional; configured with secrets/vars) ----
// RECEIPT_SIGNING_JWK  (secret) Ed25519 private JWK as JSON. Unset = signing disabled.
// RECEIPT_KID          (var, optional) key id; defaults to the JWK's kid, else derived from the public key.
// RECEIPT_PUBLIC_KEYS  (var, optional) JSON array of extra PUBLIC JWKs to keep publishing (e.g. retired keys).
// RECEIPT_ISSUER       (var, optional) issuer label written into receipts; defaults to the request origin.
const signerCache = new WeakMap();
async function getSigner(env) {
  if (!env || !env.RECEIPT_SIGNING_JWK) return null;
  if (signerCache.has(env)) return signerCache.get(env);
  const jwk = JSON.parse(env.RECEIPT_SIGNING_JWK);
  const kid = env.RECEIPT_KID || jwk.kid || "poc-" + (await sha256(jwk.x)).slice(0, 12);
  const s = { jwk, kid, publicJwk: publicJwkFrom(jwk, kid) };
  signerCache.set(env, s);
  return s;
}
async function publishedKeys(env) {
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

async function buildReceipt(env, origin, { chain, tx, to, minAmount, orderId, r }) {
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

export default {
  async fetch(req, env) {
    const url = new URL(req.url), path = url.pathname;
    const rid = newRequestId();
    if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: { ...CORS, "access-control-allow-headers": "authorization, content-type", "access-control-allow-methods": "GET, POST, OPTIONS", "access-control-max-age": "86400" } });

    // ---- static/meta ----
    if (req.method === "GET" && path === "/" + INDEXNOW_KEY + ".txt") return new Response(INDEXNOW_KEY, { headers: { "content-type": "text/plain" } });
    if (req.method === "GET" && path === "/robots.txt") return new Response(`User-agent: *\nAllow: /\nSitemap: ${url.origin}/sitemap.xml\n`, { headers: { "content-type": "text/plain" } });
    if (req.method === "GET" && path === "/sitemap.xml") {
      const u = PAGE_PATHS.map(p => url.origin + p);
      return new Response(`<?xml version="1.0" encoding="UTF-8"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${u.map(x => `<url><loc>${x}</loc></url>`).join("")}</urlset>`, { headers: { "content-type": "application/xml" } });
    }
    if (req.method === "GET" && LIB_SOURCES[path]) return new Response(LIB_SOURCES[path], { headers: { "content-type": "text/javascript; charset=utf-8", "cache-control": "public, max-age=300", ...CORS } });
    if (req.method === "GET" && (path === "/openapi.json" || path === "/postman.json")) {
      const spec = openapi({ origin: url.origin, API_VERSION, FREE_PER_MONTH, CHECKS_PER_USDC, MIN_PURCHASE_USDC, TREASURY, CREDIT_CHAINS });
      return new Response(JSON.stringify(path === "/openapi.json" ? spec : postman(spec), null, 2), { headers: { "content-type": "application/json; charset=utf-8", "cache-control": "public, max-age=300", ...CORS } });
    }
    if (req.method === "GET" && path === "/llms.txt") return new Response(llmsTxt({ origin: url.origin, docs: DOC_PAGES, FREE_PER_MONTH }), { headers: { "content-type": "text/plain; charset=utf-8", "cache-control": "public, max-age=300", ...CORS } });
    if (req.method === "GET" && path === "/.well-known/paidonchain-keys.json") {
      return json({ issuer: String(env?.RECEIPT_ISSUER || url.origin), keys: await publishedKeys(env) }, 200, rid);
    }

    // ---- API ----
    if (req.method === "GET" && path === "/v1/chains") {
      return json({ ok: true, api_version: API_VERSION, chains: listChains(), not_supported: NOT_SUPPORTED, request_id: rid }, 200, rid);
    }
    if (req.method === "GET" && path === "/v1/health") {
      const s = await getSigner(env).catch(() => null);
      return json({ ok: true, api_version: API_VERSION, chains: Object.keys(CHAINS), treasury: TREASURY, receipts: { enabled: !!s, kid: s?.kid ?? null }, claims: { enabled: !!env?.LEDGER } }, 200, rid);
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

    if (path.startsWith("/v1/")) {
      const acct = await getAccount(env, req);
      if (!acct) return err("UNAUTHORIZED", "Missing or invalid API key. Create one with POST /v1/keys.", 401, rid);

      if (req.method === "GET" && path === "/v1/usage") { consumeMonthRollover(acct); return json({ ok: true, ...usage(acct), request_id: rid }, 200, rid); }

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
        // Optional double-claim protection: one (chain, tx) per order_id, checked before billing.
        const wantClaim = b.claim === true, chain0 = b.chain ?? "base";
        let ledger = null, txKey = null;
        if (b.claim != null && typeof b.claim !== "boolean") return err("BAD_CLAIM", "claim must be true or false (not billed)", 400, rid);
        if (wantClaim) {
          if (orderId == null) return err("BAD_CLAIM", "claim: true requires order_id (not billed)", 400, rid);
          if (!CHAINS[chain0]) return err("BAD_CHAIN", `Unsupported chain "${chain0}" (not billed)`, 400, rid);
          if (typeof b.tx !== "string" || !b.tx.trim()) return err("BAD_TX", "tx is required (not billed)", 400, rid);
          ledger = ledgerFor(env, acct.id);
          if (!ledger) return err("CLAIMS_UNAVAILABLE", "Double-claim protection is not enabled on this deployment (not billed).", 501, rid);
          txKey = normTx(chain0, b.tx);
          let ex;
          try { ex = await ledger.get(chain0, txKey); } catch { return err("CLAIMS_UNAVAILABLE", "Claims ledger unavailable; not billed. Retry.", 503, rid); }
          if (ex && ex.order_id !== orderId) return json({ ok: false, code: "ALREADY_CLAIMED", error: `This transaction was already claimed by order_id "${ex.order_id}" (not billed).`, order_id: ex.order_id, claimed_at: ex.claimed_at, receipt: ex.receipt, billed: "none", request_id: rid }, 409, rid);
          if (ex) return json({ ...ex.result, billed: "none", usage: usage(acct), request_id: rid, order_id: orderId, receipt: ex.receipt, claim: { status: "existing", claimed_at: ex.claimed_at } }, 200, rid);
        }
        const spent = consume(acct);
        if (!spent) return err("QUOTA_EXCEEDED", `Free allowance used up. Buy credits: send >= ${MIN_PURCHASE_USDC} USDC to ${TREASURY} and POST /v1/credits.`, 402, rid);
        const chain = b.chain ?? "base", minAmount = b.min_amount ?? b.minAmount;
        try {
          if (!CHAINS[chain]) throw new PaidOnChainError("BAD_CHAIN", `Unsupported chain "${chain}". Supported: ${Object.keys(CHAINS).join(", ")}`);
          const r = await verifyPayment({
            chain, tx: b.tx, to: b.to, minAmount, token: b.token ?? undefined, decimals: b.decimals ?? undefined, allowBridged: b.allow_bridged === true,
            minConfirmations: minConf == null ? undefined : Math.min(Math.max(Number(minConf), CHAINS[chain].family === "solana" ? 0 : 1), 64),
            finality: b.finality ?? undefined, rpc: rpcFor(env, chain),
          });
          const out = { ...r, billed: spent, request_id: rid };
          if (orderId != null) Object.assign(out, { order_id: orderId }, await buildReceipt(env, url.origin, { chain, tx: b.tx, to: b.to, minAmount, orderId, r }).catch(() => ({ receipt: null, receipt_error: "SIGNING_ERROR" })));
          if (wantClaim && r.ok) {
            let c;
            try { c = await ledger.claim({ chain, tx: txKey, order_id: orderId, result: r, receipt: out.receipt ?? null }); }
            catch { refund(acct, spent); await saveAccount(env, acct); return err("CLAIMS_UNAVAILABLE", "Claims ledger unavailable; not billed. Retry.", 503, rid); }
            if (c.status === "conflict") {   // lost a race with a concurrent request for another order
              refund(acct, spent); await saveAccount(env, acct);
              return json({ ok: false, code: "ALREADY_CLAIMED", error: `This transaction was already claimed by order_id "${c.claim.order_id}" (not billed).`, order_id: c.claim.order_id, claimed_at: c.claim.claimed_at, receipt: c.claim.receipt, billed: "none", request_id: rid }, 409, rid);
            }
            out.claim = { status: c.status, claimed_at: c.claim.claimed_at };
          }
          acct.total = (acct.total || 0) + 1; await saveAccount(env, acct);
          out.usage = usage(acct);
          return json(out, 200, rid);
        } catch (e) {
          refund(acct, spent); await saveAccount(env, acct);   // inputs/RPC errors are not billed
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
        acct.credits = (acct.credits || 0) + add; await saveAccount(env, acct);
        return json({ ok: true, paid_usdc: r.paid, credits_added: add, usage: usage(acct), request_id: rid }, 200, rid);
      }

      if (path === "/v1/claims" || path === "/v1/claims/release") {
        const ledger = ledgerFor(env, acct.id);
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

      if (req.method === "GET" && path === "/v1/payment-uri") {
        try { return json({ ok: true, uri: paymentURI({ chain: url.searchParams.get("chain") || "base", to: url.searchParams.get("to"), amount: url.searchParams.get("amount") || undefined, token: url.searchParams.get("token") || undefined, allowBridged: url.searchParams.get("allow_bridged") === "true" }), request_id: rid }, 200, rid); }
        catch (e) { return err(e.code || "BAD_REQUEST", e.message, 400, rid); }
      }
      return err("NOT_FOUND", "No such API route. See /docs/api", 404, rid);
    }

    // ---- site ----
    if (req.method === "GET" || req.method === "HEAD") {
      const page = siteRoute(path, { TREASURY, FREE_PER_MONTH, CHECKS_PER_USDC, MIN_PURCHASE_USDC, API_VERSION });
      if (page) return html(page.html, page.status, req.method === "HEAD");
      if ((req.headers.get("accept") || "").includes("text/html")) return html(notFound(path), 404, req.method === "HEAD");
    }
    return err("NOT_FOUND", "Not found. See /docs", 404, rid);
  },
};
function consumeMonthRollover(a) { const m = month(); if (a.month !== m) { a.month = m; a.freeUsed = 0; } }
function refund(a, spent) { if (spent === "free") a.freeUsed--; else if (spent === "credit") a.credits++; }
const SECURITY_HEADERS = {
  "x-content-type-options": "nosniff",
  "referrer-policy": "strict-origin-when-cross-origin",
  "permissions-policy": "camera=(), microphone=(), geolocation=()",
  "content-security-policy": "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; font-src 'self'; connect-src 'self' https:; worker-src 'self' blob:; object-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
};
function html(s, status = 200, head = false) {
  return new Response(head ? null : s, { status, headers: { "content-type": "text/html; charset=utf-8", "cache-control": status === 200 ? "public, max-age=300" : "no-store", ...SECURITY_HEADERS } });
}
