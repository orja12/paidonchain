// SPDX-License-Identifier: AGPL-3.0-only
// PaidOnChain Cloud: sell POST /v1/verify per call over x402 (version 2, "exact" scheme, USDC).
//
// A request without an Authorization header gets HTTP 402 with the price. The client signs an EIP-3009 transfer
// authorization and retries; a third-party facilitator checks and submits it. PaidOnChain never submits a
// transaction, never holds funds and never sees a payer key: the USDC moves from the payer to payTo.
//
// Order of work for a paid request (worker/app.js drives it):
//   local checks -> begin() -> facilitator verify -> the verification itself -> settling() -> facilitator settle -> settled()
// The answer is only returned once settlement succeeded, and input or RPC errors end before settlement, so they
// are never charged. If the settle answer is lost, the same payment can be sent again: the chain says whether it
// went through (USDC authorizationState), and the stored answer is returned without a second charge.
import { CHAINS } from "../src/index.js";
import { rpcCall } from "../src/core.js";
import { sha256 } from "../worker/core.js";

export const X402_ACCOUNT = "x402";           // Durable Object name; account ids are 64 hex characters, so it can't collide
export const X402_PRICE_UNITS = "1000";       // 0.001 USDC (6 decimals)
export const X402_PRICE = "0.001";
const CDP_URL = "https://api.cdp.coinbase.com/platform/v2/x402";
const MAX_HEADER = 8192, MAX_TIMEOUT_S = 120, MIN_VALIDITY_S = 15;
const VERIFY_TIMEOUT_MS = 10_000, SETTLE_TIMEOUT_MS = 40_000;
const WINDOW_MS = 10 * 60_000, MAX_UNPAID_PER_IP = 20, MAX_UNPAID_PER_PAYER = 20;
const PENDING_TTL_MS = 90_000, RESULT_TTL_MS = 24 * 3600_000, ROW_TTL_MS = 30 * 24 * 3600_000;
const DEFAULT_MONTHLY_CAP = 950;              // stays inside the facilitator's 1,000 free settlements a month

// EIP-712 domain of the USDC contract per network (name and version as the contract reports them).
const NETWORKS = { base: { name: "USD Coin", version: "2" }, "base-sepolia": { name: "USDC", version: "2" } };

const b64 = s => { let bin = ""; for (const x of new TextEncoder().encode(s)) bin += String.fromCharCode(x); return btoa(bin); };
const b64url = bytes => { let bin = ""; for (const x of bytes) bin += String.fromCharCode(x); return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, ""); };
const unb64 = s => Uint8Array.from(atob(String(s).trim().replace(/-/g, "+").replace(/_/g, "/")), c => c.charCodeAt(0));
export const encodeX402 = o => b64(JSON.stringify(o));
const lc = s => String(s ?? "").toLowerCase();

/** Settings, or null when x402 is off or incomplete (keyless requests then get 401, as without x402). */
export function x402Config(env, defaultPayTo) {
  if (!env || String(env.X402_ENABLED) !== "1" || !env.LEDGER) return null;
  const chain = String(env.X402_NETWORK || "base"), domain = NETWORKS[chain];
  const payTo = String(env.X402_PAY_TO || defaultPayTo), url = String(env.X402_FACILITATOR_URL || CDP_URL).replace(/\/+$/, "");
  if (!domain || !/^0x[0-9a-fA-F]{40}$/.test(payTo) || !/^https:\/\//.test(url)) return null;
  const cdp = new URL(url).hostname === "api.cdp.coinbase.com";
  if (cdp && !(env.CDP_API_KEY_ID && env.CDP_API_KEY_SECRET)) return null;
  const cap = Number(env.X402_MONTHLY_CAP ?? DEFAULT_MONTHLY_CAP);
  return { chain, domain, payTo, url, cdp, keyId: env.CDP_API_KEY_ID, keySecret: env.CDP_API_KEY_SECRET, monthlyCap: Number.isInteger(cap) && cap >= 0 ? cap : DEFAULT_MONTHLY_CAP };
}

/** The one PaymentRequirements entry: the 402 answer and /.well-known/x402 both use it. */
export function requirements(cfg) {
  const c = CHAINS[cfg.chain];
  return { scheme: "exact", network: "eip155:" + c.id, amount: X402_PRICE_UNITS, asset: c.tokens.USDC.address, payTo: cfg.payTo, maxTimeoutSeconds: MAX_TIMEOUT_S, extra: { ...cfg.domain } };
}
const resource = origin => ({ url: origin + "/v1/verify", description: "Verify that a crypto transaction paid at least a given amount of a token or native coin to an address (EVM networks, Solana, Tron, Bitcoin; Monero with tx_key or tx_proof).", mimeType: "application/json" });

export const paymentRequired = (cfg, origin, error = "PAYMENT-SIGNATURE header is required") => ({ x402Version: 2, error, resource: resource(origin), accepts: [requirements(cfg)] });

export function manifest(cfg, origin) {
  const r = resource(origin);
  return { x402Version: 2, resources: [{ resource: r.url, method: "POST", description: r.description, mimeType: r.mimeType, accepts: [requirements(cfg)] }] };
}

/**
 * Decode and check a PAYMENT-SIGNATURE header against our own requirements, before any network call.
 * Returns { payment, payer, id, fingerprint, validBefore }, or { error: [code, message, status] }.
 */
export async function readPayment(cfg, header, now = Date.now()) {
  const bad = (m, s = 400) => ({ error: ["BAD_PAYMENT", m, s] });
  if (header.length > MAX_HEADER) return bad("PAYMENT-SIGNATURE is too large");
  let p;
  try { p = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(unb64(header))); } catch { return bad("PAYMENT-SIGNATURE must be base64 JSON"); }
  if (!p || typeof p !== "object" || p.x402Version !== 2) return bad("Only x402 version 2 payments are accepted");
  const want = requirements(cfg), got = p.accepted, a = p.payload?.authorization, sig = p.payload?.signature;
  if (!got || typeof got !== "object" || got.scheme !== want.scheme || got.network !== want.network || String(got.amount) !== want.amount || lc(got.asset) !== lc(want.asset) || lc(got.payTo) !== lc(want.payTo))
    return bad("The accepted payment option does not match the current requirements", 402);
  if (!a || typeof a !== "object" || typeof sig !== "string" || !/^0x([0-9a-fA-F]{2}){65,2048}$/.test(sig)) return bad("payload must carry an EIP-3009 authorization and its signature");
  if (!/^0x[0-9a-fA-F]{40}$/.test(a.from) || !/^0x[0-9a-fA-F]{64}$/.test(a.nonce)) return bad("Malformed authorization");
  if (![a.value, a.validAfter, a.validBefore].every(x => /^\d{1,20}$/.test(String(x)))) return bad("Malformed authorization");
  if (lc(a.to) !== lc(want.payTo) || String(a.value) !== want.amount) return bad("The authorization must pay exactly the required amount to payTo", 402);
  const t = Math.floor(now / 1000), payer = lc(a.from);
  const base = { payer, id: payer + ":" + lc(a.nonce), nonce: lc(a.nonce), validBefore: Number(a.validBefore), fingerprint: await sha256(JSON.stringify([payer, lc(a.nonce), String(a.validAfter), String(a.validBefore), lc(sig)])) };
  // only what we checked is forwarded, with our own requirements
  const payment = { x402Version: 2, resource: undefined, accepted: want, payload: { signature: sig, authorization: { from: a.from, to: a.to, value: String(a.value), validAfter: String(a.validAfter), validBefore: String(a.validBefore), nonce: a.nonce } } };
  return { ...base, payment, notYetValid: Number(a.validAfter) > t, expiring: Number(a.validBefore) < t + MIN_VALIDITY_S };
}

/** Short-lived Ed25519 bearer token for the Coinbase facilitator, bound to one method and path. */
export async function cdpToken(cfg, method, url, now = Date.now()) {
  const raw = unb64(cfg.keySecret);
  if (raw.length !== 64) throw new Error("CDP_API_KEY_SECRET must be the base64 Ed25519 key");
  const key = await crypto.subtle.importKey("jwk", { kty: "OKP", crv: "Ed25519", d: b64url(raw.slice(0, 32)), x: b64url(raw.slice(32)) }, { name: "Ed25519" }, false, ["sign"]);
  const u = new URL(url), t = Math.floor(now / 1000), enc = o => b64url(new TextEncoder().encode(JSON.stringify(o)));
  const nonce = [...crypto.getRandomValues(new Uint8Array(16))].map(x => x.toString(16).padStart(2, "0")).join("");
  const head = enc({ alg: "EdDSA", kid: cfg.keyId, typ: "JWT", nonce }) + "." + enc({ sub: cfg.keyId, iss: "cdp", uris: [`${method} ${u.host}${u.pathname}`], iat: t, nbf: t, exp: t + 120 });
  return head + "." + b64url(new Uint8Array(await crypto.subtle.sign({ name: "Ed25519" }, key, new TextEncoder().encode(head))));
}

async function facilitator(cfg, op, payment, timeoutMs) {
  const url = cfg.url + "/" + op, headers = { "content-type": "application/json" };
  if (cfg.cdp) headers.authorization = "Bearer " + await cdpToken(cfg, "POST", url);
  const ctrl = new AbortController(), timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const r = await fetch(url, { method: "POST", headers, signal: ctrl.signal, body: JSON.stringify({ x402Version: 2, paymentPayload: payment, paymentRequirements: requirements(cfg) }) });
    return { status: r.status, body: await r.json().catch(() => null) };
  } finally { clearTimeout(timer); }
}

const reasonOf = s => /^[\w .:-]{1,120}$/.test(String(s ?? "")) ? String(s) : "payment_rejected";

/** { valid } | { valid: false, reason } | { unavailable: true } */
export async function facilitatorVerify(cfg, pay) {
  let r;
  try { r = await facilitator(cfg, "verify", pay.payment, VERIFY_TIMEOUT_MS); } catch { return { unavailable: true }; }
  if (typeof r.body?.isValid !== "boolean") return { unavailable: true };   // auth, rate-limit or server errors say nothing about the payment
  if (!r.body.isValid) return { valid: false, reason: reasonOf(r.body.invalidReason) };
  if (r.body.payer && lc(r.body.payer) !== pay.payer) return { valid: false, reason: "payer_mismatch" };
  return { valid: true };
}

/** { settled, tx } | { rejected, reason } (nothing was broadcast) | { unknown, tx } (may still go through) */
export async function facilitatorSettle(cfg, pay) {
  let r;
  try { r = await facilitator(cfg, "settle", pay.payment, SETTLE_TIMEOUT_MS); } catch { return { unknown: true, tx: null }; }
  const b = r.body, tx = /^0x[0-9a-fA-F]{64}$/.test(b?.transaction) ? lc(b.transaction) : null;
  if (b?.success === true && tx) return { settled: true, tx };
  // a refusal before broadcast is final; anything else (a transaction exists, a duplicate, no clear answer) is checked on-chain
  if (b?.success === false && !b.transaction && r.status < 500 && !/pending|duplicate|unexpected|unknown|nonce|timeout/i.test(String(b.errorReason))) return { rejected: true, reason: reasonOf(b.errorReason) };
  return { unknown: true, tx };
}

/** Has USDC consumed this authorization? true | false | null (could not be read). */
export async function authorizationUsed(cfg, pay, urls) {
  const c = CHAINS[cfg.chain], data = "0xe94a0102" + pay.payer.slice(2).padStart(64, "0") + pay.nonce.slice(2);   // authorizationState(address,bytes32)
  try {
    const r = await rpcCall(urls ?? c.rpcs, "eth_call", [{ to: c.tokens.USDC.address, data }, "latest"], (u, o) => fetch(u, o), 8000);
    return /^0x[0-9a-fA-F]{64}$/.test(r) ? BigInt(r) === 1n : null;
  } catch { return null; }
}

export const settlementHeader = (cfg, pay, { success, tx, reason }) => encodeX402({ success, ...(success ? {} : { errorReason: reason }), payer: pay.payer, transaction: tx || "", network: requirements(cfg).network, ...(success ? { amount: X402_PRICE_UNITS } : {}) });

/**
 * One row per payment authorization, plus attempt counters and the monthly settlement count, in one Durable
 * Object. Methods are synchronous, so each check-and-write is atomic.
 */
export class X402Gate {
  constructor(ctx) {
    this.sql = ctx.storage.sql;
    this.sql.exec(`CREATE TABLE IF NOT EXISTS x402_payments (id TEXT PRIMARY KEY, fingerprint TEXT NOT NULL, request TEXT NOT NULL, state TEXT NOT NULL,
      created INTEGER NOT NULL, updated INTEGER NOT NULL, valid_before INTEGER NOT NULL, month TEXT, tx TEXT, result TEXT)`);
    this.sql.exec("CREATE TABLE IF NOT EXISTS x402_attempts (k TEXT PRIMARY KEY, since INTEGER NOT NULL, n INTEGER NOT NULL)");
    this.sql.exec("CREATE TABLE IF NOT EXISTS x402_months (month TEXT PRIMARY KEY, n INTEGER NOT NULL)");
  }
  row(id) { return this.sql.exec("SELECT * FROM x402_payments WHERE id = ?", id).toArray()[0] ?? null; }
  settlements(month) { return this.sql.exec("SELECT n FROM x402_months WHERE month = ?", month).toArray()[0]?.n ?? 0; }
  attempts(k, now) { const a = this.sql.exec("SELECT * FROM x402_attempts WHERE k = ?", k).toArray()[0]; return a && now - a.since < WINDOW_MS ? a.n : 0; }
  count(k, now) {
    if (this.attempts(k, now)) this.sql.exec("UPDATE x402_attempts SET n = n + 1 WHERE k = ?", k);
    else this.sql.exec("INSERT INTO x402_attempts (k, since, n) VALUES (?, ?, 1) ON CONFLICT (k) DO UPDATE SET since = excluded.since, n = 1", k, now);
  }
  prune(now) {
    this.sql.exec("DELETE FROM x402_attempts WHERE since < ?", now - WINDOW_MS);
    this.sql.exec("UPDATE x402_payments SET result = NULL WHERE result IS NOT NULL AND updated < ?", now - RESULT_TTL_MS);
    this.sql.exec("DELETE FROM x402_payments WHERE updated < ?", now - ROW_TTL_MS);
  }

  /** Reserve a payment. status: new | settling (needs a chain check) | settled | busy | conflict | limited | capped */
  begin({ id, fingerprint, request, validBefore, ip, cap, now = Date.now() }) {
    this.prune(now);
    const ex = this.row(id);
    if (ex && ex.state !== "pending") {
      if (ex.fingerprint !== fingerprint || ex.request !== request) return { status: "conflict" };
      return { status: ex.state, tx: ex.tx, result: ex.result ? JSON.parse(ex.result) : null, updated: ex.updated };
    }
    if (ex && now - ex.created < PENDING_TTL_MS) return { status: "busy" };
    if (this.attempts("ip:" + ip, now) >= MAX_UNPAID_PER_IP || this.attempts("payer:" + id.split(":")[0], now) >= MAX_UNPAID_PER_PAYER) return { status: "limited" };
    if (this.settlements(new Date(now).toISOString().slice(0, 7)) >= cap) return { status: "capped" };
    this.count("ip:" + ip, now);   // counted up front so a parallel burst is bounded; given back when the call settles
    this.sql.exec("INSERT OR REPLACE INTO x402_payments (id, fingerprint, request, state, created, updated, valid_before) VALUES (?, ?, ?, 'pending', ?, ?, ?)", id, fingerprint, request, now, now, validBefore);
    return { status: "new" };
  }
  /** The attempt ended without a charge. The payer is only counted once the facilitator confirmed the signature. */
  abandon({ id, payerVerified = false, keepCount = false, now = Date.now() }) {
    const r = this.row(id);
    if (!r || r.state === "settled") return { ok: false };
    if (payerVerified) this.count("payer:" + id.split(":")[0], now);
    if (r.state === "settling" && r.month && !keepCount) this.sql.exec("UPDATE x402_months SET n = MAX(n - 1, 0) WHERE month = ?", r.month);
    this.sql.exec("DELETE FROM x402_payments WHERE id = ?", id);
    return { ok: true };
  }
  /** Take one settlement from the monthly cap and store the answer, before the facilitator is asked to settle. */
  settling({ id, result, cap, now = Date.now() }) {
    const month = new Date(now).toISOString().slice(0, 7), r = this.row(id);
    if (!r || r.state !== "pending") return { ok: false, code: "gone" };
    if (this.settlements(month) >= cap) return { ok: false, code: "capped" };
    this.sql.exec("INSERT INTO x402_months (month, n) VALUES (?, 1) ON CONFLICT (month) DO UPDATE SET n = n + 1", month);
    this.sql.exec("UPDATE x402_payments SET state = 'settling', month = ?, result = ?, updated = ? WHERE id = ?", month, JSON.stringify(result), now, id);
    return { ok: true };
  }
  settled({ id, tx = null, ip = null, now = Date.now() }) {
    this.sql.exec("UPDATE x402_payments SET state = 'settled', tx = COALESCE(?, tx), updated = ? WHERE id = ? AND state = 'settling'", tx, now, id);
    if (ip) this.sql.exec("UPDATE x402_attempts SET n = MAX(n - 1, 0) WHERE k = ?", "ip:" + ip);
    return { ok: true };
  }
  noteTx({ id, tx }) { this.sql.exec("UPDATE x402_payments SET tx = ? WHERE id = ? AND state = 'settling'", tx, id); return { ok: true }; }
  stats(now = Date.now()) { const month = new Date(now).toISOString().slice(0, 7); return { month, settlements: this.settlements(month) }; }
}
