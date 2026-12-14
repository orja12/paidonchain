// Library hardening: decimals, finality, RPC timeouts/failover/malformed responses, log shape checks.
import test from "node:test";
import assert from "node:assert/strict";
import { verifyPayment, toUnits, fromUnits, CHAINS, TRANSFER_TOPIC, PaidOnChainError } from "../src/index.js";

const ME = "0xB1a65c3a55Cb23B230b3e11C1Ea08504a3099c8e";
const TX = "0x" + "ab".repeat(32);
const pad = a => "0x" + a.toLowerCase().slice(2).padStart(64, "0");
const amt = n => "0x" + BigInt(n).toString(16).padStart(64, "0");
const log = (o = {}) => ({ address: CHAINS.base.usdc, topics: [TRANSFER_TOPIC, pad("0x" + "11".repeat(20)), pad(ME)], data: amt(19_000_000), ...o });
const okReceipt = (o = {}) => ({ transactionHash: TX, status: "0x1", blockNumber: "0x64", logs: [log()], ...o });
const base = { chain: "base", tx: TX, to: ME, minAmount: "19" };
// Programmable RPC: handler(method, params, url) returns a result, or a Response to send as-is.
const rpcMock = handler => async (url, opts) => {
  const b = JSON.parse(opts.body);
  const r = await handler(b.method, b.params, url, opts);
  return r instanceof Response ? r : new Response(JSON.stringify({ jsonrpc: "2.0", id: 1, result: r }));
};
const std = (rc = okReceipt(), head = "0x70", tagged = "0x6a") => rpcMock(m => m === "eth_blockNumber" ? head : m === "eth_getBlockByNumber" ? { number: tagged } : rc);
const code = async (p, c) => { try { await p; assert.fail("expected throw " + c); } catch (e) { assert.ok(e instanceof PaidOnChainError, String(e)); assert.equal(e.code, c); } };

test("unit conversion is exact", () => {
  assert.equal(toUnits("19.000001", 6), 19000001n); assert.equal(toUnits("0.1", 18), 10n ** 17n);
  assert.equal(fromUnits(19000001n, 6), "19.000001"); assert.equal(fromUnits(19000000n, 6), "19"); assert.equal(fromUnits(5n, 6), "0.000005"); assert.equal(fromUnits(0n, 6), "0");
  assert.throws(() => toUnits("1.1234567", 6), /Too many decimals/); assert.throws(() => toUnits("1e5", 6)); assert.throws(() => toUnits("-1", 6));
  assert.throws(() => toUnits("1", 37), e => e.code === "BAD_DECIMALS"); assert.throws(() => toUnits("1" + "0".repeat(31), 6), e => e.code === "BAD_AMOUNT");
});
test("input validation codes", async () => {
  await code(verifyPayment({ ...base, chain: "dogecoin", fetch: std() }), "BAD_CHAIN");
  await code(verifyPayment({ ...base, to: "0x12", fetch: std() }), "BAD_TO");
  await code(verifyPayment({ ...base, minAmount: "0", fetch: std() }), "BAD_AMOUNT");
  await code(verifyPayment({ ...base, finality: "instant", fetch: std() }), "BAD_FINALITY");
  await code(verifyPayment({ ...base, minConfirmations: 0, fetch: std() }), "BAD_CONFIRMATIONS");
  await code(verifyPayment({ ...base, token: "nope", fetch: std() }), "BAD_TOKEN");
  await code(verifyPayment({ ...base, rpc: "ftp://x", fetch: std() }), "BAD_RPC");
  await code(verifyPayment({ ...base, fetch: null }), "NO_FETCH");
});
test("decimals: required for custom tokens, fixed for canonical USDC", async () => {
  const TOKEN = "0x" + "77".repeat(20);
  await code(verifyPayment({ ...base, token: TOKEN, fetch: std() }), "BAD_DECIMALS");
  await code(verifyPayment({ ...base, decimals: 18, fetch: std() }), "BAD_DECIMALS");
  assert.equal((await verifyPayment({ ...base, decimals: 6, fetch: std() })).ok, true);
  // 18-decimal token: 19 USDC-style raw units must NOT satisfy "19" (the old silent-6-decimals bug).
  const rc = okReceipt({ logs: [log({ address: TOKEN, data: amt(19_000_000) })] });
  const r = await verifyPayment({ ...base, token: TOKEN, decimals: 18, fetch: std(rc) });
  assert.equal(r.code, "UNDERPAID"); assert.equal(r.paid, "0.000000000019");
  const ok = await verifyPayment({ ...base, token: TOKEN, decimals: 18, fetch: std(okReceipt({ logs: [log({ address: TOKEN, data: amt(19n * 10n ** 18n) })] })) });
  assert.equal(ok.ok, true); assert.equal(ok.paid, "19");
});
test("custom chain via rpc + token + decimals", async () => {
  const TOKEN = "0x" + "77".repeat(20);
  const r = await verifyPayment({ chain: "custom", rpc: "https://rpc.example", token: TOKEN, decimals: 6, tx: TX, to: ME, minAmount: "19", fetch: std(okReceipt({ logs: [log({ address: TOKEN })] })) });
  assert.equal(r.ok, true);
});
test("success result shape: overpaid, senders, blockNumber", async () => {
  const two = okReceipt({ logs: [log({ data: amt(15e6) }), log({ topics: [TRANSFER_TOPIC, pad("0x" + "33".repeat(20)), pad(ME)], data: amt(5e6) })] });
  const r = await verifyPayment({ ...base, fetch: std(two) });
  assert.equal(r.ok, true); assert.equal(r.paid, "20"); assert.equal(r.overpaid, true);
  assert.deepEqual(r.senders, ["0x" + "11".repeat(20), "0x" + "33".repeat(20)]); assert.equal(r.blockNumber, 100); assert.equal(r.tx, TX); assert.equal(r.chain, "base");
  assert.equal((await verifyPayment({ ...base, fetch: std() })).overpaid, false);
});
test("ERC-721-shaped Transfer logs (4 topics) and bad data are ignored", async () => {
  const nft = okReceipt({ logs: [log({ topics: [TRANSFER_TOPIC, pad("0x11"), pad(ME), amt(19e6)], data: "0x" })] });
  assert.equal((await verifyPayment({ ...base, fetch: std(nft) })).code, "NO_TRANSFER");
  const junk = okReceipt({ logs: [log({ data: "0xzz" }), log({ data: null }), null, log({ topics: "x" })] });
  assert.equal((await verifyPayment({ ...base, fetch: std(junk) })).code, "NO_TRANSFER");
});
test("finality: NOT_FINAL until the tagged block passes the tx block", async () => {
  const seen = [];
  const f = (tag) => rpcMock((m, p) => { if (m === "eth_getBlockByNumber") { seen.push(p[0]); return { number: tag }; } return m === "eth_blockNumber" ? "0x70" : okReceipt(); });
  const r = await verifyPayment({ ...base, finality: "finalized", fetch: f("0x60") });
  assert.equal(r.code, "NOT_FINAL"); assert.equal(r.confirmations, 13);
  assert.equal((await verifyPayment({ ...base, finality: "safe", fetch: f("0x64") })).ok, true);
  assert.deepEqual(seen, ["finalized", "safe"]);
  await code(verifyPayment({ ...base, finality: "safe", fetch: rpcMock(m => m === "eth_getBlockByNumber" ? null : m === "eth_blockNumber" ? "0x70" : okReceipt()) }), "RPC_BAD_RESPONSE");
});
test("RPC returning a receipt for another tx is rejected", async () => {
  await code(verifyPayment({ ...base, fetch: std(okReceipt({ transactionHash: "0x" + "cd".repeat(32) })) }), "RPC_BAD_RESPONSE");
});
test("malformed RPC responses throw, never 'paid' or 'unpaid'", async () => {
  await code(verifyPayment({ ...base, fetch: async () => new Response("<html>oops</html>") }), "RPC_BAD_RESPONSE");
  await code(verifyPayment({ ...base, fetch: async () => new Response(JSON.stringify({ jsonrpc: "2.0", id: 1 })) }), "RPC_BAD_RESPONSE");
  await code(verifyPayment({ ...base, fetch: std(okReceipt({ blockNumber: "pending" })) }), "RPC_BAD_RESPONSE");
  await code(verifyPayment({ ...base, fetch: std(okReceipt(), "garbage") }), "RPC_BAD_RESPONSE");
  await code(verifyPayment({ ...base, fetch: std(okReceipt({ logs: undefined })) }), "RPC_BAD_RESPONSE");
  await code(verifyPayment({ ...base, fetch: std("a string") }), "RPC_BAD_RESPONSE");
  await code(verifyPayment({ ...base, fetch: async () => new Response(JSON.stringify({ error: { message: "x".repeat(500) } })) }), "RPC_ERROR");
  await code(verifyPayment({ ...base, fetch: async () => new Response("busy", { status: 429 }) }), "RPC_HTTP");
  await code(verifyPayment({ ...base, fetch: async () => { throw new TypeError("network down"); } }), "RPC_HTTP");
});
test("RPC timeout aborts the request", async () => {
  const hang = async (_u, o) => new Promise((_, rej) => o.signal.addEventListener("abort", () => rej(Object.assign(new Error("aborted"), { name: "AbortError" }))));
  const t0 = Date.now();
  await code(verifyPayment({ ...base, timeoutMs: 600, fetch: hang }), "RPC_TIMEOUT");
  assert.ok(Date.now() - t0 < 3000);
});
test("failover: next RPC is tried on error; first good answer wins", async () => {
  const calls = [];
  const f = rpcMock((m, _p, url) => { calls.push(url); if (url.includes("down")) return new Response("x", { status: 503 }); return m === "eth_blockNumber" ? "0x70" : okReceipt(); });
  const r = await verifyPayment({ ...base, rpc: ["https://down.example", "https://up.example"], fetch: f });
  assert.equal(r.ok, true); assert.deepEqual(calls, ["https://down.example", "https://up.example", "https://down.example", "https://up.example"]);
  await code(verifyPayment({ ...base, rpc: ["https://down.example", "https://down2.example"], fetch: f }), "RPC_HTTP");
  const defaults = [];
  await verifyPayment({ ...base, fetch: rpcMock((m, _p, url) => { defaults.push(url); if (url === CHAINS.base.rpcs[0]) return new Response("x", { status: 500 }); return m === "eth_blockNumber" ? "0x70" : okReceipt(); }) });
  assert.equal(defaults[1], CHAINS.base.rpcs[1], "built-in fallback RPC used");
});
test("chains: canonical USDC contracts and ids are unchanged", () => {
  assert.equal(CHAINS.base.id, 8453); assert.equal(CHAINS.base.usdc, "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913");
  assert.equal(CHAINS.arbitrum.id, 42161); assert.equal(CHAINS.arbitrum.usdc, "0xaf88d065e77c8cC2239327C5EDb3A432268e5831");
  for (const c of Object.values(CHAINS)) { assert.equal(c.rpc, c.rpcs[0]); if (c.usdc) assert.equal(c.usdcDecimals, 6); }
});
