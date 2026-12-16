// The mock chain (src/mock.js): the real EVM verifier against an in-memory chain, for merchants' own tests.
import test from "node:test";
import assert from "node:assert/strict";
import { verifyPayment, createMockChain, resetMockChain, MOCK_USDC, CHAINS } from "../src/index.js";

const SHOP = "0x" + "22".repeat(20);

test("pay, confirm, finalize; underpaid, overpaid, split transfers", async () => {
  const m = createMockChain();
  const tx = m.pay({ to: SHOP, amount: "19.5" });
  const ok = await verifyPayment({ chain: "mock", mock: m, tx, to: SHOP, minAmount: "19.5" });
  assert.equal(ok.ok, true); assert.equal(ok.paid, "19.5"); assert.equal(ok.tokenAddress, MOCK_USDC); assert.equal(ok.confirmations, 1);
  assert.equal((await verifyPayment({ chain: "mock", mock: m, tx, to: SHOP, minAmount: "19.5", finality: "finalized" })).code, "NOT_FINAL");
  m.mine(2);
  const fin = await verifyPayment({ chain: "mock", mock: m, tx, to: SHOP, minAmount: "19.5", finality: "finalized", details: true });
  assert.equal(fin.ok, true); assert.match(fin.blockTime, /^\d{4}-/); assert.match(fin.blockHash, /^0x[0-9a-f]{64}$/);
  assert.equal((await verifyPayment({ chain: "mock", mock: m, tx, to: SHOP, minAmount: "20" })).code, "UNDERPAID");
  assert.equal((await verifyPayment({ chain: "mock", mock: m, tx, to: SHOP, minAmount: "10" })).overpaid, true);
  const split = m.pay({ to: SHOP, parts: ["10", "9"] });
  assert.equal((await verifyPayment({ chain: "mock", mock: m, tx: split, to: SHOP, minAmount: "19" })).paid, "19");
  assert.equal((await verifyPayment({ chain: "mock", mock: m, tx, to: SHOP, minAmount: "1", minConfirmations: 10 })).code, "PENDING");
});

test("fake tokens, failed and dropped transactions, native coin, wrong recipient", async () => {
  const m = createMockChain();
  const fake = m.pay({ to: SHOP, amount: "100", token: "fake" });
  assert.equal((await verifyPayment({ chain: "mock", mock: m, tx: fake, to: SHOP, minAmount: "1" })).code, "NO_TRANSFER");
  const tx = m.pay({ to: SHOP, amount: "5" });
  m.fail(tx);
  assert.equal((await verifyPayment({ chain: "mock", mock: m, tx, to: SHOP, minAmount: "5" })).code, "FAILED_TX");
  const gone = m.pay({ to: SHOP, amount: "5" });
  m.drop(gone);
  assert.equal((await verifyPayment({ chain: "mock", mock: m, tx: gone, to: SHOP, minAmount: "5" })).code, "NOT_FOUND");
  const eth = m.pay({ to: SHOP, amount: "0.5", token: "native" });
  assert.equal((await verifyPayment({ chain: "mock", mock: m, tx: eth, to: SHOP, minAmount: "0.5", token: "native" })).ok, true);
  const other = m.pay({ to: "0x" + "33".repeat(20), amount: "5" });
  assert.equal((await verifyPayment({ chain: "mock", mock: m, tx: other, to: SHOP, minAmount: "5" })).code, "NO_TRANSFER");
  assert.throws(() => m.pay({ to: "nope", amount: "1" }), /to must be/);
});

test("the shared mock chain, and mock never enters the real chain registry", async () => {
  const m = resetMockChain();
  const tx = m.pay({ to: SHOP, amount: "1" });
  assert.equal((await verifyPayment({ chain: "mock", tx, to: SHOP, minAmount: "1" })).ok, true);
  assert.equal(CHAINS.mock, undefined, "the hosted API checks CHAINS, so it can never accept mock payments");
  // a real chain never reaches the mock, even with the mock option set
  await assert.rejects(verifyPayment({ chain: "base", mock: m, tx, to: SHOP, minAmount: "1", fetch: async () => { throw new Error("network"); } }), e => e.code === "RPC_HTTP");
});

test("the hosted API refuses chain mock before billing", async () => {
  const W = (await import("../worker/index.js")).default;
  const store = new Map();
  const env = { KV: { get: async k => store.get(k) ?? null, put: async (k, v) => store.set(k, v) } };
  const key = (await (await W.fetch(new Request("https://api.test/v1/keys", { method: "POST", headers: { "cf-connecting-ip": "3.1.4.1" } }), env)).json()).api_key;
  const r = await W.fetch(new Request("https://api.test/v1/verify", { method: "POST", headers: { authorization: "Bearer " + key, "content-type": "application/json" }, body: JSON.stringify({ chain: "mock", tx: "0x" + "00".repeat(32), to: SHOP, min_amount: "1" }) }), env);
  const j = await r.json();
  assert.equal(r.status, 400); assert.equal(j.code, "BAD_CHAIN");
  const u = await (await W.fetch(new Request("https://api.test/v1/usage", { headers: { authorization: "Bearer " + key } }), env)).json();
  assert.equal(u.free_used, 0, "not billed");
});
