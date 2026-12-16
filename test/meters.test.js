// Prepaid meters (cloud/meters.js): top-ups claimed once, idempotent debits, spend-token limits, 402 top-up
// instructions, concurrency, plan quotas, reversal of a reverted top-up, and chained receipts.
import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import W from "../worker/index.js";
import { Ledger } from "../cloud/ledger.js";
import { toMicro, fromMicro, unitsToMicro } from "../cloud/meters.js";
import { CHAINS, TRANSFER_TOPIC, checkVerifyReceipt, publicJwkFrom, verifyReceiptChain } from "../src/index.js";

const fakeSql = () => { const db = new DatabaseSync(":memory:"); return { exec(q, ...b) { const st = db.prepare(q); const rows = /^\s*select/i.test(q) ? st.all(...b) : (st.run(...b), []); return { toArray: () => rows.map(r => ({ ...r })) }; } }; };
const fakeCtx = () => ({ storage: { sql: fakeSql(), getAlarm: async () => null, setAlarm: async () => {}, deleteAlarm: async () => {} } });
const { privateKey } = await crypto.subtle.generateKey({ name: "Ed25519" }, true, ["sign", "verify"]);
const JWK = { ...(await crypto.subtle.exportKey("jwk", privateKey)), kid: "t-1" };
const KEYS = { keys: [publicJwkFrom(JWK, "t-1")] };

const pad = a => "0x" + a.toLowerCase().slice(2).padStart(64, "0");
const SELLER = "0x2222222222222222222222222222222222222222";
const chain = { paid: 5e6, status: "0x1", mined: true };
globalThis.fetch = async (u, o) => {
  const b = JSON.parse(o.body);
  const rc = { transactionHash: b.params?.[0], status: chain.status, blockNumber: "0x64", blockHash: "0x" + "5d".repeat(32),
    logs: [{ address: CHAINS.base.usdc, logIndex: "0x0", topics: [TRANSFER_TOPIC, pad("0x" + "11".repeat(20)), pad(SELLER)], data: "0x" + BigInt(chain.paid).toString(16).padStart(64, "0") }] };
  const result = b.method === "eth_blockNumber" ? "0x70" : b.method === "eth_getTransactionReceipt" ? (chain.mined ? rc : null) : b.method === "eth_getBlockByNumber" ? { number: "0x6e" } : null;
  return new Response(JSON.stringify({ jsonrpc: "2.0", id: 1, result }));
};
const tx = i => "0x" + i.toString(16).padStart(64, "0");

function setup() {
  const inst = new Map(), store = new Map();
  const env = { KV: { get: async k => store.get(k) ?? null, put: async (k, v) => store.set(k, v), delete: async k => store.delete(k) }, RECEIPT_SIGNING_JWK: JSON.stringify(JWK) };
  env.LEDGER = { idFromName: n => n, get: id => { if (!inst.has(id)) inst.set(id, new Ledger(fakeCtx(), env)); const l = inst.get(id); return { fetch: (u, o) => l.fetch(new Request(u, o)) }; } };
  const call = async (method, path, body, key, headers = {}) => {
    const r = await W.fetch(new Request("https://api.test" + path, { method, headers: { "content-type": "application/json", "cf-connecting-ip": "5.5.5." + Math.floor(Math.random() * 250), ...(key ? { authorization: "Bearer " + key } : {}), ...headers }, body: body ? JSON.stringify(body) : undefined }), env);
    return { s: r.status, j: await r.json() };
  };
  const ledgerOf = () => [...inst.values()].find(l => l.meters.list().length || l.journal.head().seq) ?? [...inst.values()].at(-1);
  return { env, call, inst, ledgerOf };
}

test("units: decimal strings, micro-units and token decimals", () => {
  assert.equal(toMicro("1.5"), 1500000); assert.equal(toMicro("0.000001"), 1); assert.equal(toMicro("0.0000001"), null); assert.equal(toMicro("-1"), null); assert.equal(toMicro("1e3"), null);
  assert.equal(fromMicro(1500000), "1.5"); assert.equal(fromMicro(1), "0.000001"); assert.equal(fromMicro(-2500000), "-2.5"); assert.equal(fromMicro(0), "0");
  assert.equal(unitsToMicro("19.5", 6), 19500000);
  assert.equal(unitsToMicro("1.000000999999999999", 18), 1000000, "DAI rounds down below a micro-unit");
  assert.equal(unitsToMicro("2", 2), 2000000);
});

test("top up once, debit per call: idempotent, receipted, 402 with top-up instructions when empty", async () => {
  chain.paid = 5e6; chain.status = "0x1";
  const { call } = setup();
  const key = (await call("POST", "/v1/keys")).j.api_key;
  assert.equal((await call("POST", "/v1/meter-settings", { pay_to: { base: SELLER, ethereum: SELLER }, tokens: ["USDC", "USDT"], min_topup: "1" }, key)).s, 200);
  assert.equal((await call("POST", "/v1/meter-settings", { pay_to: { nope: SELLER } }, key)).j.code, "BAD_CHAIN");
  assert.equal((await call("POST", "/v1/meter-settings", { tokens: ["ETH"] }, key)).j.code, "BAD_TOKEN");

  const top = await call("POST", "/v1/meters/agent-7/topups", { chain: "base", tx: tx(1) }, key);   // `to` from the settings
  assert.equal(top.s, 201, JSON.stringify(top.j)); assert.equal(top.j.credited, "5"); assert.equal(top.j.meter.balance, "5"); assert.equal(top.j.billed, "free");
  assert.equal(top.j.receipt.v, 2); assert.equal(top.j.receipt.payload.meter_payer, "agent-7"); assert.equal(top.j.receipt.payload.meter_credit, "5");
  const again = await call("POST", "/v1/meters/agent-7/topups", { chain: "base", tx: tx(1) }, key);
  assert.equal(again.s, 200); assert.equal(again.j.existing, true); assert.equal(again.j.billed, "none"); assert.equal(again.j.meter.balance, "5", "not credited twice");
  const other = await call("POST", "/v1/meters/agent-8/topups", { chain: "base", tx: tx(1) }, key);
  assert.equal(other.s, 409); assert.equal(other.j.code, "ALREADY_CLAIMED");
  const asOrder = await call("POST", "/v1/verify", { chain: "base", tx: tx(1), to: SELLER, min_amount: "1", order_id: "o-1", claim: true }, key);
  assert.equal(asOrder.s, 409, "a top-up transaction can't also pay an order");

  const digest = "cd".repeat(32);
  const d1 = await call("POST", "/v1/meters/agent-7/debit", { amount: "0.01", idempotency_key: "req-1", request_digest: digest }, key);
  assert.equal(d1.s, 200, JSON.stringify(d1.j)); assert.equal(d1.j.meter.balance, "4.99"); assert.equal(d1.j.debit.amount, "-0.01");
  const p = d1.j.receipt.payload;
  assert.equal(p.type, "meter_debit"); assert.equal(p.amount, "0.01"); assert.equal(p.balance_after, "4.99"); assert.equal(p.request_digest, digest); assert.equal(p.idempotency_key, "req-1");
  assert.equal((await checkVerifyReceipt(d1.j.receipt, { keys: KEYS })).valid, true);
  const d1b = await call("POST", "/v1/meters/agent-7/debit", { amount: "0.01", idempotency_key: "req-1", request_digest: digest }, key);
  assert.equal(d1b.j.idempotent, true); assert.deepEqual(d1b.j.receipt, d1.j.receipt); assert.equal(d1b.j.meter.balance, "4.99", "retry never debits twice");
  assert.equal((await call("POST", "/v1/meters/agent-7/debit", { amount: "0.02", idempotency_key: "req-1", request_digest: digest }, key)).j.code, "IDEMPOTENCY_CONFLICT");
  for (const [body, code] of [[{ amount: "0", idempotency_key: "k" }, "BAD_AMOUNT"], [{ amount: "0.1" }, "BAD_IDEMPOTENCY_KEY"], [{ amount: "0.1", idempotency_key: "k", request_digest: "x" }, "BAD_REQUEST_DIGEST"], [{ amount: "0.1", idempotency_key: "k", unit: "BTC" }, "BAD_UNIT"]])
    assert.equal((await call("POST", "/v1/meters/agent-7/debit", body, key)).j.code, code, code);

  const broke = await call("POST", "/v1/meters/agent-7/debit", { amount: "10", idempotency_key: "req-big" }, key);
  assert.equal(broke.s, 402); assert.equal(broke.j.code, "INSUFFICIENT_BALANCE"); assert.equal(broke.j.balance, "4.99");
  assert.equal(broke.j.top_up.needed, "5.01"); assert.equal(broke.j.top_up.min_amount, "1");
  assert.deepEqual(broke.j.top_up.options.map(o => o.chain + ":" + o.token).sort(), ["base:USDC", "base:USDT", "ethereum:USDC", "ethereum:USDT"]);
  assert.equal((await call("POST", "/v1/meters/nobody/debit", { amount: "1", idempotency_key: "x" }, key)).s, 402);

  const detail = await call("GET", "/v1/meters/agent-7", null, key);
  assert.deepEqual(detail.j.entries.map(e => e.kind), ["debit", "topup"]);
  assert.equal((await call("GET", "/v1/meters", null, key)).j.usage.debits, 1);
  // top-up and debit receipts are in the same unbroken journal
  const jr = await call("GET", "/v1/journal", null, key);
  assert.deepEqual(jr.j.entries.map(e => e.kind), ["meter_topup", "meter_debit"]);
  assert.equal((await verifyReceiptChain(jr.j.entries.map(e => e.receipt), { keys: KEYS, prev: null })).valid, true);
});

test("spend tokens: per-call and per-day limits, payer binding, revocation and expiry", async () => {
  chain.paid = 5e6; chain.status = "0x1";
  const { call, ledgerOf } = setup();
  const key = (await call("POST", "/v1/keys")).j.api_key;
  await call("POST", "/v1/meters/bot/topups", { chain: "base", tx: tx(2), to: SELLER }, key);
  const t = await call("POST", "/v1/meters/bot/tokens", { max_per_call: "0.05", max_per_day: "0.1", expires_in: 3600, label: "agent run 1" }, key);
  assert.equal(t.s, 201); assert.match(t.j.token, /^pst_[0-9a-f]{40}$/); assert.equal(t.j.spend_token.max_per_call, "0.05"); assert.equal(t.j.spend_token.status, "active");
  const tok = t.j.token, debit = (body, hdr) => call("POST", "/v1/meters/debit", body, key, hdr);
  assert.equal((await debit({ amount: "0.04", idempotency_key: "a" }, { "x-spend-token": tok })).s, 200);
  assert.equal((await debit({ amount: "0.06", idempotency_key: "b", spend_token: tok })).j.code, "OVER_TOKEN_LIMIT", "per call");
  assert.equal((await debit({ amount: "0.05", idempotency_key: "c", spend_token: tok })).s, 200);
  assert.equal((await debit({ amount: "0.02", idempotency_key: "d", spend_token: tok })).j.code, "OVER_TOKEN_LIMIT", "per day: 0.04 + 0.05 + 0.02 > 0.1");
  assert.equal((await debit({ amount: "0.01", idempotency_key: "e", spend_token: tok })).s, 200, "0.1 exactly is allowed");
  assert.equal((await debit({ amount: "0.01", idempotency_key: "f" })).j.code, "SPEND_TOKEN_REQUIRED");
  assert.equal((await debit({ amount: "0.01", idempotency_key: "g", spend_token: "pst_" + "0".repeat(40) })).j.code, "BAD_SPEND_TOKEN");
  assert.equal((await debit({ amount: "0.01", idempotency_key: "h", spend_token: "nope" })).s, 401);
  // a token for "bot" can't spend another payer's balance
  await call("POST", "/v1/meters/other/topups", { chain: "base", tx: tx(3), to: SELLER }, key);
  assert.equal((await call("POST", "/v1/meters/other/debit", { amount: "0.01", idempotency_key: "i", spend_token: tok }, key)).j.code, "TOKEN_PAYER_MISMATCH");
  const tokens = await call("GET", "/v1/meters/bot/tokens", null, key);
  assert.equal(tokens.j.tokens.length, 1); assert.ok(!JSON.stringify(tokens.j).includes(tok), "the secret is never listed");
  assert.equal((await call("POST", `/v1/meters/bot/tokens/${t.j.spend_token.id}/revoke`, {}, key)).j.spend_token.status, "revoked");
  assert.equal((await debit({ amount: "0.01", idempotency_key: "j", spend_token: tok })).j.code, "TOKEN_REVOKED");
  const t2 = (await call("POST", "/v1/meters/bot/tokens", { expires_in: 60 }, key)).j;
  ledgerOf().sql.exec("UPDATE spend_tokens SET expires_at = 1 WHERE id = ?", t2.spend_token.id);
  assert.equal((await debit({ amount: "0.01", idempotency_key: "k", spend_token: t2.token })).j.code, "TOKEN_EXPIRED");
  assert.equal((await call("POST", "/v1/meters/bot/tokens", { max_per_call: "-1" }, key)).j.code, "BAD_LIMIT");
  assert.equal((await call("POST", "/v1/meters/bot/tokens", { expires_in: 5 }, key)).j.code, "BAD_EXPIRES");
});

test("concurrent debits never overspend; plan limits on payers and debits", async () => {
  chain.paid = 1e6; chain.status = "0x1";
  const { call, ledgerOf } = setup();
  const key = (await call("POST", "/v1/keys")).j.api_key;
  await call("POST", "/v1/meters/race/topups", { chain: "base", tx: tx(4), to: SELLER }, key);   // 1 USD
  const results = await Promise.all(Array.from({ length: 30 }, (_, i) => call("POST", "/v1/meters/race/debit", { amount: "0.1", idempotency_key: "r" + i }, key)));
  assert.equal(results.filter(r => r.s === 200).length, 10); assert.equal(results.filter(r => r.s === 402).length, 20);
  assert.equal((await call("GET", "/v1/meters/race", null, key)).j.meters[0].balance, "0");
  // Free plan: 5 payers, 10,000 debits a month
  for (let i = 0; i < 4; i++) assert.equal((await call("POST", `/v1/meters/p${i}/tokens`, {}, key)).s, 201);
  const sixth = await call("POST", "/v1/meters/p9/tokens", {}, key);
  assert.equal(sixth.s, 403); assert.equal(sixth.j.code, "LIMIT_REACHED");
  ledgerOf().sql.exec("UPDATE meter_usage SET debits = 10000");
  chain.paid = 2e6; await call("POST", "/v1/meters/race/topups", { chain: "base", tx: tx(5), to: SELLER }, key);
  const capped = await call("POST", "/v1/meters/race/debit", { amount: "0.1", idempotency_key: "over" }, key);
  assert.equal(capped.s, 403); assert.equal(capped.j.code, "LIMIT_REACHED");
});

test("top-up rules: stablecoins only, `to` required, failed transfers credit nothing", async () => {
  chain.paid = 5e6; chain.status = "0x1";
  const { call } = setup();
  const key = (await call("POST", "/v1/keys")).j.api_key;
  assert.equal((await call("POST", "/v1/meters/a/topups", { chain: "base", tx: tx(6), to: SELLER, token: "native" }, key)).j.code, "BAD_TOKEN");
  assert.equal((await call("POST", "/v1/meters/a/topups", { chain: "base", tx: tx(6) }, key)).j.code, "BAD_TO");
  assert.equal((await call("POST", "/v1/meters/a/topups", { chain: "nope", tx: tx(6), to: SELLER }, key)).j.code, "BAD_CHAIN");
  assert.equal((await call("POST", "/v1/meters/bad%20payer/topups", { chain: "base", tx: tx(6), to: SELLER }, key)).j.code, "BAD_PAYER");
  chain.status = "0x0";
  const failed = await call("POST", "/v1/meters/a/topups", { chain: "base", tx: tx(6), to: SELLER }, key);
  assert.equal(failed.s, 200); assert.equal(failed.j.ok, false); assert.equal(failed.j.code, "FAILED_TX"); assert.equal(failed.j.credited, null);
  assert.equal((await call("GET", "/v1/meters/a", null, key)).s, 404);
});

test("a top-up reverted after crediting is taken back off the balance (which can go negative and blocks debits)", async () => {
  chain.paid = 5e6; chain.status = "0x1"; chain.mined = true;
  const { call, ledgerOf } = setup();
  const key = (await call("POST", "/v1/keys")).j.api_key;
  await call("POST", "/v1/meters/r/topups", { chain: "base", tx: tx(8), to: SELLER }, key);
  await call("POST", "/v1/meters/r/debit", { amount: "4", idempotency_key: "spend" }, key);
  const l = ledgerOf();
  chain.status = "0x0";   // the top-up transaction is now reported as failed (reorged into a revert)
  l.sql.exec("UPDATE rechecks SET due_at = 0"); await l.alarm();
  const m = (await call("GET", "/v1/meters/r", null, key)).j;
  assert.equal(m.meters[0].balance, "-4"); assert.equal(m.entries[0].kind, "reversal"); assert.equal(m.entries[0].amount, "-5");
  const ev = l.hooks.listEvents(10).map(e => e.type);
  assert.ok(ev.includes("meter.topup_reverted")); assert.ok(ev.includes("payment.reverted"));
  assert.equal((await call("POST", "/v1/meters/r/debit", { amount: "0.01", idempotency_key: "after" }, key)).s, 402);
  chain.status = "0x1";
});
