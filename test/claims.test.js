// Double-claim ledger (cloud/ledger.js) and its /v1 integration, with node:sqlite standing in for Durable Object storage.
import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import W from "../worker/index.js";
import { Ledger } from "../cloud/ledger.js";
import { CHAINS, TRANSFER_TOPIC, checkVerifyReceipt } from "../src/index.js";

// Minimal ctx.storage.sql compatible with the Durable Object API used by Ledger (exec(...).toArray()).
const fakeSql = () => { const db = new DatabaseSync(":memory:"); return { exec(q, ...b) { const st = db.prepare(q); const rows = /^\s*(select|pragma)/i.test(q) ? st.all(...b) : (st.run(...b), []); return { toArray: () => rows.map(r => ({ ...r })) }; } }; };
// Fake namespace: one Ledger instance per name, called through fetch like a real stub.
// the Durable Object gets the Worker's env (bindings and secrets), as in production
const fakeNs = getEnv => { const inst = new Map(); return { idFromName: n => n, get: id => { if (!inst.has(id)) inst.set(id, new Ledger({ storage: { sql: fakeSql(), getAlarm: async () => null, setAlarm: async () => {}, deleteAlarm: async () => {} } }, getEnv())); const l = inst.get(id); return { fetch: (u, o) => l.fetch(new Request(u, o)) }; } }; };

const pad = a => "0x" + a.toLowerCase().slice(2).padStart(64, "0");
const SELLER = "0x2222222222222222222222222222222222222222";
const TX = "0x" + "ab".repeat(32), TX2 = "0x" + "cd".repeat(32);
let rpcCalls = 0;
globalThis.fetch = async (_u, o) => { rpcCalls++; const b = JSON.parse(o.body);
  const rc = { status: "0x1", blockNumber: "0x64", logs: [{ address: CHAINS.base.usdc, topics: [TRANSFER_TOPIC, pad("0x" + "11".repeat(20)), pad(SELLER)], data: "0x" + (19e6).toString(16).padStart(64, "0") }] };
  return new Response(JSON.stringify({ jsonrpc: "2.0", id: 1, result: b.method === "eth_blockNumber" ? "0x70" : rc })); };

const { privateKey } = await crypto.subtle.generateKey({ name: "Ed25519" }, true, ["sign", "verify"]);
const JWK = await crypto.subtle.exportKey("jwk", privateKey);
const mkEnv = (extra = {}) => { const store = new Map(); const env = { KV: { get: async k => store.get(k) ?? null, put: async (k, v) => store.set(k, v) }, RECEIPT_SIGNING_JWK: JSON.stringify({ ...JWK, kid: "t-1" }) }; env.LEDGER = fakeNs(() => env); return Object.assign(env, extra); };
async function call(env, method, path, { body, key } = {}) {
  const h = { "content-type": "application/json", "cf-connecting-ip": "9.9.9." + Math.floor(Math.random() * 250) }; if (key) h.authorization = "Bearer " + key;
  const r = await W.fetch(new Request("https://api.test" + path, { method, headers: h, body: body ? JSON.stringify(body) : undefined }), env);
  return { s: r.status, j: await r.json() };
}
const keyFor = async env => (await call(env, "POST", "/v1/keys")).j.api_key;
const v = (o = {}) => ({ chain: "base", tx: TX, to: SELLER, min_amount: "19", order_id: "A-1", claim: true, ...o });

test("Ledger class: first claim wins, same order is idempotent, other order conflicts", () => {
  const l = new Ledger({ storage: { sql: fakeSql() } }, {});
  const a = l.claim({ chain: "base", tx: "0xaa", order_id: "1", result: { ok: true }, receipt: null });
  assert.equal(a.status, "new"); assert.equal(a.claim.order_id, "1");
  assert.equal(l.claim({ chain: "base", tx: "0xaa", order_id: "1", result: { ok: true } }).status, "existing");
  const c = l.claim({ chain: "base", tx: "0xaa", order_id: "2", result: { ok: true } });
  assert.equal(c.status, "conflict"); assert.equal(c.claim.order_id, "1");
  assert.equal(l.claim({ chain: "arbitrum", tx: "0xaa", order_id: "2", result: { ok: true } }).status, "new", "same hash on another chain is independent");
  assert.equal(l.count(), 2); assert.equal(l.list(10).length, 2);
  assert.equal(l.release("base", "0xaa").order_id, "1"); assert.equal(l.get("base", "0xaa"), null);
  assert.equal(l.claim({ chain: "base", tx: "0xaa", order_id: "2", result: { ok: true } }).status, "new", "released tx can be claimed again");
});

test("/v1/verify claim: new, idempotent retry unbilled, reuse by another order -> ALREADY_CLAIMED with original receipt", async () => {
  const env = mkEnv(), key = await keyFor(env);
  const first = await call(env, "POST", "/v1/verify", { body: v(), key });
  assert.equal(first.s, 200); assert.equal(first.j.ok, true); assert.equal(first.j.claim.status, "new"); assert.equal(first.j.billed, "free");
  assert.ok(first.j.receipt);
  const n = rpcCalls;
  const again = await call(env, "POST", "/v1/verify", { body: v({ tx: TX.toUpperCase().replace("0X", "0x") }), key });   // case-insensitive tx
  assert.equal(again.s, 200); assert.equal(again.j.claim.status, "existing"); assert.equal(again.j.billed, "none");
  assert.deepEqual(again.j.receipt, first.j.receipt);
  const reuse = await call(env, "POST", "/v1/verify", { body: v({ order_id: "B-2" }), key });
  assert.equal(reuse.s, 409); assert.equal(reuse.j.code, "ALREADY_CLAIMED"); assert.equal(reuse.j.order_id, "A-1"); assert.equal(reuse.j.billed, "none");
  assert.deepEqual(reuse.j.receipt, first.j.receipt);
  assert.equal(rpcCalls, n, "claimed txs never reach the RPC");
  const usage = await call(env, "GET", "/v1/usage", { key });
  assert.equal(usage.j.free_used, 1, "only the first verification is billed");
  // the stored receipt still verifies against the published key
  const jwks = await (await W.fetch(new Request("https://api.test/.well-known/paidonchain-keys.json"), env)).json();
  assert.equal((await checkVerifyReceipt(reuse.j.receipt, { keys: jwks, orderId: "A-1", requireOk: true })).valid, true);
});

test("claims are per account, failed verifications are not claimed, and concurrent claims have one winner", async () => {
  const env = mkEnv(), k1 = await keyFor(env), k2 = await keyFor(env);
  await call(env, "POST", "/v1/verify", { body: v(), key: k1 });
  assert.equal((await call(env, "POST", "/v1/verify", { body: v({ order_id: "other-merchant" }), key: k2 })).j.claim.status, "new", "another account is a different merchant");
  const under = await call(env, "POST", "/v1/verify", { body: v({ tx: TX2, min_amount: "50", order_id: "C-3" }), key: k1 });
  assert.equal(under.j.code, "UNDERPAID"); assert.equal(under.j.claim, undefined);
  assert.equal((await call(env, "GET", `/v1/claims?chain=base&tx=${TX2}`, { key: k1 })).j.claimed, false);
  const race = await Promise.all(["R-1", "R-2", "R-3"].map(o => call(env, "POST", "/v1/verify", { body: v({ tx: TX2, order_id: o }), key: k1 })));
  assert.equal(race.filter(r => r.s === 200).length, 1); assert.equal(race.filter(r => r.j.code === "ALREADY_CLAIMED").length, 2);
  const winner = race.find(r => r.s === 200).j.order_id;
  assert.ok(race.filter(r => r.s === 409).every(r => r.j.order_id === winner));
});

test("claims endpoints: lookup, list, release; input validation is never billed", async () => {
  const env = mkEnv(), key = await keyFor(env);
  await call(env, "POST", "/v1/verify", { body: v(), key });
  const look = await call(env, "GET", `/v1/claims?chain=base&tx=${TX}`, { key });
  assert.equal(look.j.claimed, true); assert.equal(look.j.claim.order_id, "A-1");
  const list = await call(env, "GET", "/v1/claims?limit=10", { key });
  assert.equal(list.j.total, 1); assert.equal(list.j.claims[0].tx, TX);
  const rel = await call(env, "POST", "/v1/claims/release", { body: { chain: "base", tx: TX }, key });
  assert.equal(rel.j.released, true); assert.equal(rel.j.previous.order_id, "A-1");
  assert.equal((await call(env, "POST", "/v1/verify", { body: v({ order_id: "B-2" }), key })).j.claim.status, "new");
  for (const [body, code] of [[v({ order_id: undefined }), "BAD_CLAIM"], [v({ claim: "yes" }), "BAD_CLAIM"], [v({ chain: "nope" }), "BAD_CHAIN"], [v({ tx: 5 }), "BAD_TX"]]) {
    const r = await call(env, "POST", "/v1/verify", { body, key });
    assert.equal(r.s, 400); assert.equal(r.j.code, code);
  }
  assert.equal((await call(env, "GET", "/v1/usage", { key })).j.free_used, 2);
  const unauth = await call(env, "GET", "/v1/claims");
  assert.equal(unauth.s, 401);
});

test("deployments without the LEDGER binding answer CLAIMS_UNAVAILABLE and keep plain verify working", async () => {
  const env = mkEnv({ LEDGER: undefined }), key = await keyFor(env);
  const r = await call(env, "POST", "/v1/verify", { body: v(), key });
  assert.equal(r.s, 501); assert.equal(r.j.code, "CLAIMS_UNAVAILABLE");
  assert.equal((await call(env, "POST", "/v1/verify", { body: v({ claim: undefined }), key })).j.ok, true);
  assert.equal((await call(env, "GET", "/v1/claims", { key })).j.code, "CLAIMS_UNAVAILABLE");
});
