// Usage, credits and key rotation with the account Durable Object (cloud/usage.js): atomic, one-time KV import,
// no KV write per verification (Free-plan KV allows 1,000 writes a day).
import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import W from "../worker/index.js";
import { Ledger } from "../cloud/ledger.js";
import { Usage } from "../cloud/usage.js";
import { CHAINS, TRANSFER_TOPIC } from "../src/index.js";

const fakeSql = () => { const db = new DatabaseSync(":memory:"); return { exec(q, ...b) { const st = db.prepare(q); const rows = /^\s*select/i.test(q) ? st.all(...b) : (st.run(...b), []); return { toArray: () => rows.map(r => ({ ...r })) }; } }; };
const ctx = () => ({ storage: { sql: fakeSql(), getAlarm: async () => null, setAlarm: async () => {}, deleteAlarm: async () => {} } });
const pad = a => "0x" + a.toLowerCase().slice(2).padStart(64, "0");
const SELLER = "0x2222222222222222222222222222222222222222", TX = "0x" + "ab".repeat(32);
globalThis.fetch = async (_u, o) => { const b = JSON.parse(o.body);
  const rc = { status: "0x1", blockNumber: "0x64", logs: [{ address: CHAINS.base.usdc, topics: [TRANSFER_TOPIC, pad("0x" + "11".repeat(20)), pad(SELLER)], data: "0x" + (19e6).toString(16).padStart(64, "0") }] };
  return new Response(JSON.stringify({ jsonrpc: "2.0", id: 1, result: b.method === "eth_blockNumber" ? "0x70" : rc })); };

function mkEnv() {
  const store = new Map(), counts = { put: 0, del: 0 };
  const env = { KV: { get: async k => store.get(k) ?? null, put: async (k, v) => { counts.put++; store.set(k, v); }, delete: async k => { counts.del++; store.delete(k); } } };
  const inst = new Map();
  env.LEDGER = { idFromName: n => n, get: id => { if (!inst.has(id)) inst.set(id, new Ledger(ctx(), env)); const l = inst.get(id); return { fetch: (u, o) => l.fetch(new Request(u, o)) }; } };
  return { env, store, counts };
}
async function call(env, method, path, { body, key } = {}) {
  const h = { "content-type": "application/json", "cf-connecting-ip": "5.5.5." + Math.floor(Math.random() * 250) }; if (key) h.authorization = "Bearer " + key;
  const r = await W.fetch(new Request("https://api.test" + path, { method, headers: h, body: body ? JSON.stringify(body) : undefined }), env);
  return { s: r.status, j: await r.json() };
}
const verify = { chain: "base", tx: TX, to: SELLER, min_amount: "19" };

test("Usage: monthly allowance then credits, refunds, one-time import, daily counts", () => {
  const u = new Usage(ctx());
  const m = new Date().toISOString().slice(0, 7);
  assert.equal(u.sync({ month: m, freeUsed: 98, credits: 2, total: 500 }).free_used, 98);
  assert.equal(u.sync({ month: m, freeUsed: 0, credits: 999 }).credits, 2, "import happens once");
  assert.deepEqual([u.consume().spent, u.consume().spent, u.consume().spent, u.consume().spent, u.consume().spent], ["free", "free", "credit", "credit", null]);
  u.refund("credit"); assert.equal(u.out().credits, 1);
  assert.equal(u.addCredits(5000).usage.credits, 5001);
  assert.equal(u.out().total_verifications, 503);
  assert.equal(u.daily(7).at(-1).verifications, 3);
  const old = new Usage(ctx()); assert.equal(old.sync({ month: "2020-01", freeUsed: 100, credits: 7 }).free_used, 0, "an old month's count does not carry over");
});

test("with the Durable Object, verifications write nothing to KV; balances migrate from KV once", async () => {
  const { env, store, counts } = mkEnv();
  const key = (await call(env, "POST", "/v1/keys")).j.api_key;
  // an older account record with balances kept in KV
  const k = [...store.keys()].find(x => x.startsWith("poc:acct:"));
  store.set(k, JSON.stringify({ ...JSON.parse(store.get(k)), freeUsed: 100, credits: 3, total: 100 }));
  const before = counts.put;
  for (let i = 0; i < 5; i++) await call(env, "POST", "/v1/verify", { body: verify, key });
  assert.equal(counts.put, before, "no KV writes for billed verifications");
  const u = (await call(env, "GET", "/v1/usage", { key })).j;
  assert.equal(u.free_used, 100); assert.equal(u.credits, 0); assert.equal(u.total_verifications, 103);
  const q = await call(env, "POST", "/v1/verify", { body: verify, key });
  assert.equal(q.s, 402); assert.equal(q.j.code, "QUOTA_EXCEEDED");
  // invalid requests are refunded atomically
  assert.equal((await call(env, "POST", "/v1/verify", { body: { ...verify, chain: "nope" }, key })).s, 400);
});

test("concurrent verifications never overspend credits", async () => {
  const { env, store } = mkEnv();
  const key = (await call(env, "POST", "/v1/keys")).j.api_key;
  const k = [...store.keys()].find(x => x.startsWith("poc:acct:"));
  store.set(k, JSON.stringify({ ...JSON.parse(store.get(k)), freeUsed: 100, credits: 4 }));
  const rs = await Promise.all(Array.from({ length: 10 }, () => call(env, "POST", "/v1/verify", { body: verify, key })));
  assert.equal(rs.filter(r => r.j.billed === "credit").length, 4); assert.equal(rs.filter(r => r.s === 402).length, 6);
  assert.equal((await call(env, "GET", "/v1/usage", { key })).j.credits, 0);
});

test("key rotation keeps the account (usage, claims, webhooks); the old key stops working; /v1/account", async () => {
  const { env } = mkEnv();
  const key = (await call(env, "POST", "/v1/keys")).j.api_key;
  await call(env, "POST", "/v1/verify", { body: { ...verify, order_id: "A", claim: true }, key });
  const acc = (await call(env, "GET", "/v1/account", { key })).j;
  assert.equal(acc.plan.id, "free"); assert.equal(acc.plan.limits.webhook_endpoints, 3); assert.equal(acc.usage.free_used, 1);
  assert.equal(acc.daily.at(-1).verifications, 1); assert.equal(acc.features.claims, true);
  const rot = await call(env, "POST", "/v1/keys/rotate", { key });
  assert.equal(rot.s, 200); assert.match(rot.j.api_key, /^poc_[0-9a-f]{48}$/); assert.notEqual(rot.j.api_key, key);
  assert.equal((await call(env, "GET", "/v1/usage", { key })).s, 401, "old key revoked");
  const k2 = rot.j.api_key;
  assert.equal((await call(env, "GET", "/v1/usage", { key: k2 })).j.free_used, 1, "usage kept");
  assert.equal((await call(env, "GET", `/v1/claims?chain=base&tx=${TX}`, { key: k2 })).j.claim.order_id, "A", "claims kept");
  const again = await call(env, "POST", "/v1/keys/rotate", { key: k2 });
  assert.equal((await call(env, "GET", "/v1/usage", { key: again.j.api_key })).j.free_used, 1, "rotating twice keeps the same account");
});

test("DELETE /v1/account: needs confirmation, wipes the account object and the key, stops plan renewals", async () => {
  const { env, store } = mkEnv();
  const key = (await call(env, "POST", "/v1/keys")).j.api_key;
  await call(env, "POST", "/v1/verify", { body: { ...verify, order_id: "A", claim: true }, key });
  const ref = (await call(env, "GET", "/v1/account", { key })).j.account_ref;
  assert.equal((await call(env, "DELETE", "/v1/account", { key, body: {} })).j.code, "CONFIRM_REQUIRED");
  assert.equal((await call(env, "GET", "/v1/claims", { key })).j.total, 1, "nothing deleted without confirmation");
  const d = await call(env, "DELETE", "/v1/account", { key, body: { confirm: "DELETE" } });
  assert.equal(d.s, 200); assert.equal(d.j.deleted, true);
  assert.equal((await call(env, "GET", "/v1/usage", { key })).s, 401, "key removed");
  assert.equal(store.get("poc:handle:" + ref), undefined, "public handle removed");
  assert.ok(![...store.keys()].some(k => k.startsWith("poc:acct:")), "no account record left");
  // the object is empty: a fresh account on the same id would start from nothing
  const aid = [...new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(key)))].map(b => b.toString(16).padStart(2, "0")).join("");
  const l = env.LEDGER.get("acct:" + aid);
  assert.equal((await (await l.fetch("https://ledger.internal/list")).json()).total, 0);
  assert.equal((await (await l.fetch("https://ledger.internal/billing/state")).json()).billing.plan, "free");
});

test("a per-request usage cache is never persisted with the account record", async () => {
  // regression: saving the account (for example when its public reference is created) after billing
  // used to store usageNow, and later requests then served that stale usage
  const store = new Map();
  const env = { KV: { get: async k => store.get(k) ?? null, put: async (k, v) => store.set(k, v), delete: async k => store.delete(k) } };
  const W = (await import("../worker/index.js")).default;
  const r = await W.fetch(new Request("https://api.test/v1/keys", { method: "POST", headers: { "cf-connecting-ip": "6.6.6.6" } }), env);
  const key = (await r.json()).api_key;
  const id = [...store.keys()].find(k => k.startsWith("poc:acct:"));
  store.set(id, JSON.stringify({ ...JSON.parse(store.get(id)), usageNow: { free_used: 999 } }));   // an old, polluted record
  const u = await (await W.fetch(new Request("https://api.test/v1/usage", { headers: { authorization: "Bearer " + key } }), env)).json();
  assert.notEqual(u.free_used, 999);
});
