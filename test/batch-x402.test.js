// Smart-account / ERC-4337 / Safe / CCTP fixtures, POST /v1/verify/batch, and the x402 settlement adapter
// (library and hosted route).
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import W from "../worker/index.js";
import { Ledger } from "../cloud/ledger.js";
import { verifyPayment } from "../src/index.js";
import { chainForNetwork, x402Requirements, x402Challenge, verifyX402Settlement, encodeSettlementHeader, encodePaymentHeader, decodeSettlementHeader } from "../src/middleware/x402.js";

const FX = JSON.parse(readFileSync(new URL("./fixtures/evm-patterns.json", import.meta.url), "utf8"));
const byTx = new Map(FX.cases.map(c => [c.tx, c.receipt]));
globalThis.fetch = async (u, o) => {
  const b = JSON.parse(o.body), ok = result => new Response(JSON.stringify({ jsonrpc: "2.0", id: 1, result }));
  if (b.method === "eth_blockNumber") return ok(FX.head);
  if (b.method === "eth_getTransactionReceipt") return ok(byTx.get(b.params[0]) ?? null);
  if (b.method === "eth_getBlockByNumber") return ok({ number: FX.head, timestamp: "0x67000000" });
  return ok(null);
};

test("fixtures: ERC-4337 bundles, Safe, CCTP mints, split payments, spoofed tokens and userOp hashes", async () => {
  for (const c of FX.cases) {
    const r = await verifyPayment({ chain: FX.chain, tx: c.tx, to: FX.merchant, minAmount: c.min, token: "USDC" });
    assert.equal(r.ok, c.expect.ok, c.name);
    if (c.expect.code) assert.equal(r.code, c.expect.code, c.name);
    if (c.expect.paid) assert.equal(r.paid, c.expect.paid, c.name);
    if (c.expect.from) assert.equal(r.from, c.expect.from, c.name + ": the token sender, not the transaction sender");
  }
});

test("x402 helpers: networks, requirements and challenge", () => {
  assert.equal(chainForNetwork("base"), "base"); assert.equal(chainForNetwork("eip155:8453"), "base"); assert.equal(chainForNetwork("eip155:137"), "polygon");
  assert.equal(chainForNetwork("base-sepolia"), "base-sepolia"); assert.equal(chainForNetwork("eip155:84532"), "base-sepolia", "x402's usual testnet works");
  assert.equal(chainForNetwork("eip155:999999"), null); assert.equal(chainForNetwork("iotex"), null); assert.equal(chainForNetwork("bsc"), "bnb");
  const req = x402Requirements({ chain: "base", payTo: FX.merchant, amount: "0.25", resource: "https://api.example.com/report" });
  assert.equal(req.maxAmountRequired, "250000"); assert.equal(req.asset.toLowerCase(), FX.usdc); assert.equal(req.scheme, "exact"); assert.equal(req.network, "base");
  assert.deepEqual(x402Challenge(req).accepts, [req]); assert.equal(x402Challenge(req).x402Version, 1);
  assert.throws(() => x402Requirements({ chain: "base", payTo: FX.merchant, amount: "1", token: "native", resource: "x" }), /token/);
  assert.equal(decodeSettlementHeader(encodeSettlementHeader({ success: true, transaction: "0xab" })).transaction, "0xab");
  assert.equal(decodeSettlementHeader("not base64 json"), null);
});

test("verifyX402Settlement: on-chain check, payer and authorization cross-checks, failures before any RPC", async () => {
  const c = FX.cases.find(x => x.name === "erc4337_bundle");
  const requirements = x402Requirements({ chain: "base", payTo: FX.merchant, amount: "12.5", resource: "https://api.example.com/r" });
  const settlement = { success: true, transaction: c.tx, network: "base", payer: c.expect.from };
  let r = await verifyX402Settlement({ requirements, settlement: encodeSettlementHeader(settlement) });
  assert.equal(r.ok, true); assert.equal(r.payer, c.expect.from); assert.equal(r.result.paid, "12.5");
  r = await verifyX402Settlement({ requirements, settlement: { ...settlement, payer: "0x" + "99".repeat(20) } });
  assert.equal(r.code, "PAYER_MISMATCH");
  r = await verifyX402Settlement({ requirements: { ...requirements, maxAmountRequired: "13000000" }, settlement });
  assert.equal(r.code, "UNDERPAID");
  let calls = 0; const spy = async () => { calls++; return { ok: true }; };
  for (const [opts, code] of [
    [{ settlement: { ...settlement, success: false, errorReason: "insufficient_funds" } }, "SETTLEMENT_FAILED"],
    [{ settlement: { ...settlement, network: "polygon" } }, "NETWORK_MISMATCH"],
    [{ requirements: { ...requirements, network: "eip155:999999" }, settlement: { ...settlement, network: "eip155:999999" } }, "UNSUPPORTED_NETWORK"],
    [{ requirements: { ...requirements, scheme: "upto" } }, "UNSUPPORTED_SCHEME"],
    [{ payment: encodePaymentHeader({ x402Version: 1, scheme: "exact", network: "base", payload: { authorization: { from: c.expect.from, to: "0x" + "12".repeat(20), value: "12500000" } } }) }, "RECIPIENT_MISMATCH"],
    [{ payment: { payload: { authorization: { from: c.expect.from, to: FX.merchant, value: "1" } } } }, "UNDERPAID"],
    [{ settlement: { success: true } }, "BAD_SETTLEMENT"],
  ]) assert.equal((await verifyX402Settlement({ requirements, settlement, verify: spy, ...opts })).code, code, code);
  assert.equal(calls, 0, "rejected without an on-chain lookup");
});

const fakeSql = () => { const db = new DatabaseSync(":memory:"); return { exec(q, ...b) { const st = db.prepare(q); const rows = /^\s*select/i.test(q) ? st.all(...b) : (st.run(...b), []); return { toArray: () => rows.map(r => ({ ...r })) }; } }; };
const fakeCtx = () => { let alarm = null; return { storage: { sql: fakeSql(), getAlarm: async () => alarm, setAlarm: async t => { alarm = t; }, deleteAlarm: async () => { alarm = null; } } }; };
const { privateKey } = await crypto.subtle.generateKey({ name: "Ed25519" }, true, ["sign", "verify"]);
async function api() {
  const inst = new Map(), store = new Map();
  const env = { KV: { get: async k => store.get(k) ?? null, put: async (k, v) => store.set(k, v), delete: async k => store.delete(k) }, RECEIPT_SIGNING_JWK: JSON.stringify({ ...(await crypto.subtle.exportKey("jwk", privateKey)), kid: "t-1" }) };
  env.LEDGER = { idFromName: n => n, get: id => { if (!inst.has(id)) inst.set(id, new Ledger(fakeCtx(), env)); const x = inst.get(id); return { fetch: (u, o) => x.fetch(new Request(u, o)) }; } };
  let key = null;
  const call = async (method, path, body, raw) => { const r = await W.fetch(new Request("https://paidonchain.dev" + path, { method, headers: { "cf-connecting-ip": "5.5.5." + Math.floor(Math.random() * 200), "content-type": "application/json", ...(key ? { authorization: "Bearer " + key } : {}) }, body: raw ?? (body ? JSON.stringify(body) : undefined) }), env); return { s: r.status, j: await r.json() }; };
  key = (await call("POST", "/v1/keys")).j.api_key;
  return { call, inst, setKey: k => { key = k; } };
}

test("POST /v1/verify/batch: per-item results in order, billed per item, claims respected, limits", async () => {
  const { call, setKey } = await api();
  const items = FX.cases.map(c => ({ chain: "base", tx: c.tx, to: FX.merchant, min_amount: c.min }));
  items.push({ chain: "base", tx: "0x12", to: FX.merchant, min_amount: "1" });   // invalid: not billed
  items.push({ chain: "base", tx: FX.cases[0].tx, to: FX.merchant, min_amount: "12.5", order_id: "o-1", claim: true });
  const r = await call("POST", "/v1/verify/batch", { items });
  assert.equal(r.s, 200); assert.equal(r.j.count, items.length);
  assert.deepEqual(r.j.results.map(x => x.index), items.map((_, i) => i));
  FX.cases.forEach((c, i) => assert.equal(r.j.results[i].ok, c.expect.ok, c.name));
  assert.equal(r.j.results[FX.cases.length].code, "BAD_TX"); assert.equal(r.j.results[FX.cases.length].status, 400);
  assert.equal(r.j.results.at(-1).claim.status, "new"); assert.ok(r.j.results.at(-1).receipt);
  assert.equal(r.j.paid, FX.cases.filter(c => c.expect.ok).length + 1);
  assert.equal(r.j.billed, FX.cases.length + 1, "verifications are billed per item (including not-paid results); invalid input is not");
  assert.equal(r.j.usage.free_used, FX.cases.length + 1);
  // the same claim for another order inside a later batch: refused per item
  const r2 = await call("POST", "/v1/verify/batch", { items: [{ chain: "base", tx: FX.cases[0].tx, to: FX.merchant, min_amount: "1", order_id: "o-2", claim: true }] });
  assert.equal(r2.j.results[0].code, "ALREADY_CLAIMED"); assert.equal(r2.j.results[0].status, 409); assert.equal(r2.j.billed, 0);
  assert.equal((await call("POST", "/v1/verify/batch", { items: [] })).j.code, "BAD_BATCH");
  assert.equal((await call("POST", "/v1/verify/batch", { items: Array(101).fill(items[0]) })).j.code, "BAD_BATCH");
  assert.equal((await call("POST", "/v1/verify/batch", { items: [[1]] })).j.code, "BAD_BATCH");
  assert.equal((await call("POST", "/v1/verify/batch", null, "{")).j.code, "BAD_REQUEST");
  assert.equal((await call("GET", "/v1/verify/batch")).s, 405);
  setKey("poc_" + "0".repeat(40));
  assert.equal((await call("POST", "/v1/verify/batch", { items: [items[0]] })).s, 401);
});

test("POST /v1/x402/verify: verifies the settlement, optional claim, releases the claim on a payer mismatch", async () => {
  const { call, inst } = await api();
  const c = FX.cases.find(x => x.name === "safe_exec");
  const requirements = x402Requirements({ chain: "base", payTo: FX.merchant, amount: "100", resource: "https://api.example.com/r" });
  let r = await call("POST", "/v1/x402/verify", { requirements, settlement: encodeSettlementHeader({ success: true, transaction: c.tx, network: "base", payer: c.expect.from }), claim: true });
  assert.equal(r.s, 200); assert.equal(r.j.ok, true); assert.equal(r.j.paid, "100"); assert.equal(r.j.claim.status, "new"); assert.ok(r.j.receipt); assert.equal(r.j.billed, "free");
  const l = [...inst.values()].at(-1);
  assert.equal(l.get("base", c.tx).order_id, "x402:" + c.tx);
  const m = FX.cases.find(x => x.name === "cctp_mint");
  r = await call("POST", "/v1/x402/verify", { requirements: { ...requirements, maxAmountRequired: "250000000" }, settlement: { success: true, transaction: m.tx, network: "eip155:8453", payer: "0x" + "99".repeat(20) }, claim: true });
  assert.equal(r.j.ok, false); assert.equal(r.j.code, "PAYER_MISMATCH"); assert.equal(r.j.claim, null);
  assert.equal(l.get("base", m.tx), null, "the claim made during verification was released");
  r = await call("POST", "/v1/x402/verify", { requirements, settlement: { success: false, transaction: c.tx } });
  assert.equal(r.s, 400); assert.equal(r.j.code, "SETTLEMENT_FAILED");
  r = await call("POST", "/v1/x402/verify", { requirements: { ...requirements, network: "eip155:999999" }, settlement: { success: true, transaction: c.tx } });
  assert.equal(r.j.code, "UNSUPPORTED_NETWORK");
});
