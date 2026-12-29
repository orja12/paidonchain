// Pay per call over x402 v2 (cloud/x402.js + POST /v1/verify without a key), with a mocked facilitator and chain.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import W from "../worker/index.js";
import { Ledger } from "../cloud/ledger.js";
import { X402Gate, cdpToken, requirements, x402Config } from "../cloud/x402.js";
import { TREASURY } from "../worker/app.js";
import { CHAINS, TRANSFER_TOPIC } from "../src/index.js";

const fakeSql = () => { const db = new DatabaseSync(":memory:"); return { exec(q, ...b) { const st = db.prepare(q); const rows = /^\s*select/i.test(q) ? st.all(...b) : (st.run(...b), []); return { toArray: () => rows.map(r => ({ ...r })) }; } }; };
const ctx = () => ({ storage: { sql: fakeSql(), getAlarm: async () => null, setAlarm: async () => {}, deleteAlarm: async () => {} } });
const pad = a => "0x" + a.toLowerCase().slice(2).padStart(64, "0"), hex = (n, b) => "0x" + n.toString(16).padStart(b * 2, "0");
const SELLER = "0x2222222222222222222222222222222222222222", PAYER = "0x" + "aB".repeat(20), TX = "0x" + "ab".repeat(32), SETTLE_TX = "0x" + "cd".repeat(32);
const body = { chain: "base", tx: TX, to: SELLER, min_amount: "19" };
const dec = h => JSON.parse(atob(h)), enc = o => btoa(JSON.stringify(o));

const { privateKey, publicKey } = await crypto.subtle.generateKey({ name: "Ed25519" }, true, ["sign", "verify"]);
const jwk = await crypto.subtle.exportKey("jwk", privateKey);
const SECRET = Buffer.concat([Buffer.from(jwk.d, "base64url"), Buffer.from(jwk.x, "base64url")]).toString("base64");

let fac, chain;   // per-test behaviour
const reset = () => {
  fac = { calls: [], verify: () => ({ isValid: true, payer: PAYER }), settle: () => ({ success: true, transaction: SETTLE_TX, network: "eip155:8453", payer: PAYER }) };
  chain = { used: false, down: false, reads: 0 };
};
globalThis.fetch = async (u, o) => {
  u = String(u); const b = JSON.parse(o.body);
  if (u.includes("/x402/")) {
    const op = u.split("/").pop(); fac.calls.push({ op, b, auth: o.headers.authorization, u });
    const r = await fac[op](b); if (r instanceof Error) throw r;
    return new Response(JSON.stringify(r.json ?? r), { status: r.status ?? 200 });
  }
  if (chain.down) return new Response("x", { status: 500 });
  if (b.method === "eth_call") return new Response(JSON.stringify({ jsonrpc: "2.0", id: 1, result: hex(chain.used ? 1 : 0, 32) }));
  chain.reads++;
  const rc = { status: "0x1", blockNumber: "0x64", logs: [{ address: CHAINS.base.usdc, topics: [TRANSFER_TOPIC, pad("0x" + "11".repeat(20)), pad(SELLER)], data: hex(19e6, 32) }] };
  return new Response(JSON.stringify({ jsonrpc: "2.0", id: 1, result: b.method === "eth_blockNumber" ? "0x70" : b.method === "eth_getBlockByNumber" ? { number: "0x64", timestamp: "0x6765a000" } : rc }));
};
function mkEnv(extra = {}) {
  reset();
  const store = new Map(), inst = new Map();
  const env = { X402_ENABLED: "1", CDP_API_KEY_ID: "key-1", CDP_API_KEY_SECRET: SECRET, KV: { get: async k => store.get(k) ?? null, put: async (k, v) => { store.set(k, v); }, delete: async k => { store.delete(k); } }, ...extra };
  env.LEDGER = { idFromName: n => n, get: id => { if (!inst.has(id)) inst.set(id, new Ledger(ctx(), env)); const l = inst.get(id); return { fetch: (u, o) => l.fetch(new Request(u, o)) }; } };
  env.gate = () => inst.get("acct:x402").x402;
  return env;
}
async function call(env, { method = "POST", path = "/v1/verify", b = body, headers = {}, ip = "9.9.9.9" } = {}) {
  const r = await W.fetch(new Request("https://api.test" + path, { method, headers: { "cf-connecting-ip": ip, ...headers }, body: method === "POST" && b != null ? JSON.stringify(b) : undefined }), env);
  return { s: r.status, h: r.headers, j: await r.json() };
}
let n = 0;
function payment(over = {}, top = {}) {
  const now = Math.floor(Date.now() / 1000);
  const accepted = requirements(x402Config(mk0, TREASURY));
  return { "payment-signature": enc({ x402Version: 2, accepted, payload: { signature: "0x" + "1b".repeat(65), authorization: { from: PAYER, to: TREASURY, value: "1000", validAfter: String(now - 600), validBefore: String(now + 120), nonce: hex(++n, 32), ...over } }, ...top }) };
}
const mk0 = { X402_ENABLED: "1", LEDGER: {}, CDP_API_KEY_ID: "k", CDP_API_KEY_SECRET: "s" };
const ops = () => fac.calls.map(c => c.op).join(",");

test("off or incompletely configured: 401 as before, no manifest", async () => {
  for (const extra of [{ X402_ENABLED: undefined }, { CDP_API_KEY_SECRET: undefined }, { X402_NETWORK: "ethereum" }, { X402_PAY_TO: "nope" }]) {
    const env = mkEnv(extra);
    assert.equal((await call(env)).s, 401); assert.equal((await call(env, { headers: payment() })).s, 401);
    assert.equal((await call(env, { method: "GET", path: "/.well-known/x402" })).s, 404);
    assert.equal((await call(env, { method: "GET", path: "/v1/health" })).j.x402.enabled, false);
  }
});

test("no Authorization: 402 before any input check, same terms as the manifest; a bad key is still 401", async () => {
  const env = mkEnv();
  for (const o of [{}, { b: null }, { b: { junk: 1 } }, { method: "GET" }]) {
    const r = await call(env, o); assert.equal(r.s, 402); assert.equal(r.j.code, "PAYMENT_REQUIRED");
    const pr = dec(r.h.get("payment-required"));
    assert.equal(pr.x402Version, 2); assert.equal(pr.resource.url, "https://api.test/v1/verify");
    assert.deepEqual(pr.accepts, [{ scheme: "exact", network: "eip155:8453", amount: "1000", asset: CHAINS.base.tokens.USDC.address, payTo: TREASURY, maxTimeoutSeconds: 120, extra: { name: "USD Coin", version: "2" } }]);
    assert.deepEqual(r.j.accepts, pr.accepts);
    const m = await call(env, { method: "GET", path: "/.well-known/x402" });
    assert.equal(m.s, 200); assert.deepEqual(m.j.resources[0].accepts, pr.accepts); assert.equal(m.j.resources[0].resource, pr.resource.url);
  }
  const bad = await call(env, { headers: { authorization: "Bearer poc_" + "0".repeat(48), ...payment() } });
  assert.equal(bad.s, 401); assert.equal(bad.j.code, "UNAUTHORIZED");
  assert.equal((await call(env, { path: "/v1/usage", method: "GET" })).s, 401, "other routes keep 401");
  assert.equal(fac.calls.length, 0);
  const key = (await call(env, { path: "/v1/keys" })).j.api_key;
  assert.equal((await call(env, { headers: { authorization: "Bearer " + key } })).j.billed, "free", "keys work as before");
});

test("paid call: verify, run, settle, answer; the facilitator gets our own requirements and a bound token", async () => {
  const env = mkEnv(), headers = payment();
  const r = await call(env, { headers });
  assert.equal(r.s, 200); assert.equal(r.j.ok, true); assert.equal(r.j.paid, "19"); assert.equal(r.j.billed, "x402");
  assert.equal(r.j.payment.tx, SETTLE_TX); assert.equal(r.j.payment.payer, PAYER.toLowerCase()); assert.equal(r.j.usage, undefined);
  assert.deepEqual(dec(r.h.get("payment-response")), { success: true, payer: PAYER.toLowerCase(), transaction: SETTLE_TX, network: "eip155:8453", amount: "1000" });
  assert.equal(ops(), "verify,settle");
  assert.equal(fac.calls[0].u, "https://api.cdp.coinbase.com/platform/v2/x402/verify");
  assert.deepEqual(fac.calls[1].b.paymentRequirements, requirements(x402Config(env, TREASURY)));
  const [h, p, s] = fac.calls[1].auth.slice(7).split(".");
  assert.ok(await crypto.subtle.verify({ name: "Ed25519" }, publicKey, Buffer.from(s, "base64url"), new TextEncoder().encode(h + "." + p)));
  const c = JSON.parse(Buffer.from(p, "base64url")); assert.deepEqual(c.uris, ["POST api.cdp.coinbase.com/platform/v2/x402/settle"]); assert.equal(c.sub, "key-1"); assert.ok(c.exp - c.iat <= 120);
  // the same payment again: the stored answer, nothing charged or re-run
  const reads = chain.reads, again = await call(env, { headers });
  assert.equal(again.s, 200); assert.equal(again.j.paid, "19"); assert.equal(again.j.payment.tx, SETTLE_TX); assert.equal(ops(), "verify,settle"); assert.equal(chain.reads, reads);
  assert.equal(env.gate().stats().settlements, 1);
  const other = await call(env, { headers, b: { ...body, min_amount: "1" } });
  assert.equal(other.s, 409); assert.equal(other.j.code, "PAYMENT_REUSED");
  assert.equal(env.gate().attempts("ip:" + "x", Date.now()), 0);
});

test("payments that don't match are refused before any network call", async () => {
  const env = mkEnv(), acc = requirements(x402Config(env, TREASURY)), now = Math.floor(Date.now() / 1000);
  const cases = [
    [{ "payment-signature": "%%%" }, 400], [{ "payment-signature": enc({ x402Version: 1 }) }, 400], [{ "payment-signature": "A".repeat(9000) }, 400],
    [payment({}, { payload: {} }), 400], [payment({ nonce: "0x12" }), 400], [payment({ value: "-1" }), 400],
    [payment({ to: SELLER }), 402], [payment({ value: "999" }), 402], [payment({ value: "1001" }), 402],
    [payment({}, { accepted: { ...acc, amount: "1" } }), 402], [payment({}, { accepted: { ...acc, network: "eip155:84532" } }), 402], [payment({}, { accepted: { ...acc, payTo: SELLER } }), 402], [payment({}, { accepted: { ...acc, asset: SELLER } }), 402],
    [payment({ validBefore: String(now + 3) }), 402], [payment({ validAfter: String(now + 60) }), 402],
  ];
  for (const [headers, s] of cases) { const r = await call(env, { headers }); assert.equal(r.s, s, JSON.stringify(r.j)); if (s === 402) assert.ok(r.h.get("payment-required")); }
  assert.equal((await call(env, { headers: { "x-payment": "e30=" } })).j.error, "x402 version 2 is required: send PAYMENT-SIGNATURE");
  assert.equal(fac.calls.length, 0);
});

test("nothing is settled for invalid input, RPC failures or refused payments", async () => {
  const env = mkEnv();
  for (const b of [{ ...body, chain: "nope" }, { ...body, chain: "constructor" }, { ...body, claim: true, order_id: "1" }, { ...body, order_id: "é" }, { ...body, tx: "zz" }, { ...body, min_amount: "x" }]) {
    const r = await call(env, { headers: payment(), b }); assert.equal(r.s, 400, JSON.stringify(b)); assert.match(r.j.error, /not charged/);
  }
  chain.down = true; assert.equal((await call(env, { headers: payment() })).s, 502); chain.down = false;
  fac.verify = () => ({ isValid: false, invalidReason: "insufficient_funds" });
  const f = await call(env, { headers: payment() }); assert.equal(f.s, 402); assert.equal(dec(f.h.get("payment-response")).errorReason, "insufficient_funds"); assert.equal(f.j.paid, undefined);
  fac.verify = () => ({ isValid: true, payer: SELLER }); assert.equal((await call(env, { headers: payment() })).s, 402);
  for (const v of [() => new Error("down"), () => ({ status: 401, json: { message: "no" } })]) { fac.verify = v; const r = await call(env, { headers: payment() }); assert.equal(r.s, 503); assert.equal(r.j.code, "X402_UNAVAILABLE"); }
  assert.ok(!ops().includes("settle")); assert.equal(env.gate().stats().settlements, 0);
});

test("a rejected settlement returns no result, frees the payment and gives the cap back", async () => {
  const env = mkEnv(), headers = payment();
  fac.settle = () => ({ status: 400, json: { success: false, errorReason: "insufficient_funds", transaction: "" } });
  const r = await call(env, { headers });
  assert.equal(r.s, 402); assert.equal(r.j.code, "PAYMENT_FAILED"); assert.equal(r.j.paid, undefined); assert.equal(dec(r.h.get("payment-response")).success, false);
  assert.equal(env.gate().stats().settlements, 0);
  reset(); assert.equal((await call(env, { headers })).s, 200, "can be retried");
});

test("a lost settle answer: decided on-chain, never charged twice", async () => {
  let env = mkEnv(), headers = payment();
  fac.settle = () => new Error("timeout");
  let r = await call(env, { headers }); assert.equal(r.s, 503); assert.equal(r.j.code, "SETTLEMENT_PENDING"); assert.equal(r.j.paid, undefined);
  chain.used = true; const calls = fac.calls.length;
  r = await call(env, { headers }); assert.equal(r.s, 200); assert.equal(r.j.paid, "19"); assert.equal(fac.calls.length, calls, "no second settle");
  // not used on-chain: the same authorization is settled again
  env = mkEnv(); headers = payment(); fac.settle = () => ({ status: 200, json: { success: false, errorReason: "settlement_pending", transaction: SETTLE_TX } });
  assert.equal((await call(env, { headers })).s, 503);
  fac.settle = () => ({ success: true, transaction: SETTLE_TX }); r = await call(env, { headers }); assert.equal(r.s, 200); assert.equal(r.j.payment.tx, SETTLE_TX);
  assert.equal(env.gate().stats().settlements, 1);
  // settled although the answer said otherwise
  env = mkEnv(); chain.used = true; fac.settle = () => ({ status: 400, json: { success: false, errorReason: "duplicate_settlement", transaction: "" } });
  assert.equal((await call(env, { headers: payment() })).s, 200);
  // chain unreadable: still no result
  env = mkEnv(); headers = payment(); fac.settle = () => { chain.down = true; return new Error("x"); };
  assert.equal((await call(env, { headers })).s, 503); assert.equal((await call(env, { headers })).s, 503);
});

test("limits: unpaid attempts per network, concurrent use of one payment, monthly cap", async () => {
  let env = mkEnv(); fac.verify = () => ({ isValid: false, invalidReason: "invalid_signature" });
  for (let i = 0; i < 20; i++) assert.equal((await call(env, { headers: payment() })).s, 402);
  const l = await call(env, { headers: payment() }); assert.equal(l.s, 429); assert.equal(fac.calls.length, 20);
  assert.equal((await call(env)).s, 402, "the challenge itself is never limited");
  reset(); assert.equal((await call(env, { headers: payment(), ip: "8.8.8.8" })).s, 200, "a forged payer address does not lock out the real payer");

  env = mkEnv(); const headers = payment();
  const rs = await Promise.all([1, 2, 3].map(() => call(env, { headers })));
  assert.deepEqual(rs.map(r => r.s).sort(), [200, 409, 409]); assert.equal(ops(), "verify,settle");

  env = mkEnv({ X402_MONTHLY_CAP: "2" });
  assert.deepEqual([(await call(env, { headers: payment() })).s, (await call(env, { headers: payment() })).s], [200, 200]);
  const c = await call(env, { headers: payment() }); assert.equal(c.s, 503); assert.equal(c.j.code, "X402_LIMIT_REACHED"); assert.equal(ops(), "verify,settle,verify,settle");
});

test("paid calls are not held against the network: 30 in a row from one address", async () => {
  const env = mkEnv(); for (let i = 0; i < 30; i++) assert.equal((await call(env, { headers: payment() })).s, 200);
});

test("an unsuccessful verification is an answer and is charged; order_id adds an unchained receipt", async () => {
  const env = mkEnv({ RECEIPT_SIGNING_JWK: JSON.stringify(jwk) });
  const r = await call(env, { headers: payment(), b: { ...body, min_amount: "20", order_id: 7 } });
  assert.equal(r.s, 200); assert.equal(r.j.ok, false); assert.equal(r.j.code, "UNDERPAID"); assert.equal(r.j.order_id, "7");
  assert.equal(r.j.receipt.payload.seq, null); assert.equal(r.j.payment.tx, SETTLE_TX);
});

test("gate: expired pending rows can be taken over, answers and rows are pruned", () => {
  const g = new X402Gate(ctx()), a = { id: "0xp:0x1", fingerprint: "f", request: "r", validBefore: 1, ip: "i", cap: 5 }, t = Date.UTC(2026, 11, 24);
  assert.equal(g.begin({ ...a, now: t }).status, "new"); assert.equal(g.begin({ ...a, now: t + 1000 }).status, "busy"); assert.equal(g.begin({ ...a, now: t + 91_000 }).status, "new");
  assert.equal(g.settling({ id: a.id, result: { ok: true }, cap: 5, now: t + 92_000 }).ok, true); g.settled({ id: a.id, tx: "0xt", ip: "i", now: t + 93_000 });
  assert.deepEqual(g.begin({ ...a, now: t + 94_000 }).result, { ok: true });
  assert.equal(g.begin({ ...a, now: t + 25 * 3600e3 }).result, null); assert.equal(g.begin({ ...a, now: t + 25 * 3600e3 }).status, "settled");
  assert.equal(g.abandon({ id: a.id }).ok, false, "a settled payment is never released");
  assert.equal(g.begin({ ...a, now: t + 40 * 86400e3 }).status, "new");
});

test("facilitator token: rejects a key in the wrong format", async () => {
  await assert.rejects(cdpToken({ keyId: "k", keySecret: btoa("short") }, "POST", "https://api.cdp.coinbase.com/platform/v2/x402/verify"), /Ed25519/);
});

test("the x402 test page is unlisted, strict, and only asks for the server's own terms", async () => {
  const r = await W.fetch(new Request("https://api.test/x402-test", { headers: { accept: "text/html" } }), mkEnv()), t = await r.text();
  assert.equal(r.status, 200); assert.match(t, /content="noindex, nofollow"/); assert.equal(r.headers.get("x-robots-tag"), "noindex, nofollow"); assert.match(r.headers.get("content-security-policy"), /script-src 'self';/);
  const map = await (await W.fetch(new Request("https://api.test/sitemap.xml"), mkEnv())).text(); assert.ok(!map.includes("x402-test"));
  const src = readFileSync(new URL("../site/src/x402test.js", import.meta.url), "utf8");
  for (const [c, chain] of [["base", "base"], ["base-sepolia", "base-sepolia"]]) {
    const q = requirements(x402Config({ ...mk0, X402_NETWORK: chain }, TREASURY));
    assert.ok(src.includes(`"${q.network}"`) && src.toLowerCase().includes(q.asset.toLowerCase()) && src.includes(`domain: "${q.extra.name}"`) && src.includes(`AMOUNT = "${q.amount}"`), c);
  }
});
