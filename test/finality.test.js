// Finality guardrails (cloud/finality.js): re-check at the finality horizon, reorg reversal, strikes,
// depth fallback, the closing window, checkout fulfill_at, and /v1/verify claims being re-checked.
import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import W from "../worker/index.js";
import { Ledger } from "../cloud/ledger.js";
import { checkoutSpec } from "../cloud/checkout.js";
import { finalityPlan, finalityDelayS, NOT_FOUND_STRIKES, FINALITY_WINDOW_MS } from "../cloud/finality.js";
import { CHAINS, TRANSFER_TOPIC, checkVerifyReceipt, publicJwkFrom } from "../src/index.js";

const fakeSql = () => { const db = new DatabaseSync(":memory:"); return { exec(q, ...b) { const st = db.prepare(q); const rows = /^\s*select/i.test(q) ? st.all(...b) : (st.run(...b), []); return { toArray: () => rows.map(r => ({ ...r })) }; } }; };
const fakeCtx = () => { let alarm = null; return { storage: { sql: fakeSql(), getAlarm: async () => alarm, setAlarm: async t => { alarm = t; }, deleteAlarm: async () => { alarm = null; } }, get alarm() { return alarm; } }; };
const { privateKey } = await crypto.subtle.generateKey({ name: "Ed25519" }, true, ["sign", "verify"]);
const JWK = { ...(await crypto.subtle.exportKey("jwk", privateKey)), kid: "t-1" };
const PUB = publicJwkFrom(JWK, "t-1");

// ---- mocked EVM chain: block 0x64 holds the payment; the finalized head and failures are adjustable ----
const pad = a => "0x" + a.toLowerCase().slice(2).padStart(64, "0");
const SELLER = "0x2222222222222222222222222222222222222222";
const TX = "0x" + "ab".repeat(32);
const chain = {};
const reset = () => Object.assign(chain, { head: 0x70, finalized: 0x6e, mined: true, status: "0x1", paid: 19e6, rejectTag: false });
globalThis.fetch = async (u, o) => {
  const b = JSON.parse(o.body);
  if (b.method === "eth_getBlockByNumber" && chain.rejectTag) return new Response(JSON.stringify({ jsonrpc: "2.0", id: 1, error: { code: -32602, message: "invalid block tag finalized" } }));
  const rc = { transactionHash: b.params?.[0] ?? TX, status: chain.status, blockNumber: "0x64", logs: [{ address: CHAINS.base.usdc, topics: [TRANSFER_TOPIC, pad("0x" + "11".repeat(20)), pad(SELLER)], data: "0x" + BigInt(chain.paid).toString(16).padStart(64, "0") }] };
  const result = b.method === "eth_blockNumber" ? "0x" + chain.head.toString(16) : b.method === "eth_getTransactionReceipt" ? (chain.mined ? rc : null)
    : b.method === "eth_getBlockByNumber" ? { number: "0x" + chain.finalized.toString(16) } : null;
  return new Response(JSON.stringify({ jsonrpc: "2.0", id: 1, result }));
};
const run = async l => {
  l.sql.exec("UPDATE watches SET next_check_at = 0 WHERE status = 'watching'"); l.sql.exec("UPDATE deliveries SET next_at = 0 WHERE status = 'pending'");
  l.sql.exec("UPDATE rechecks SET due_at = 0 WHERE status = 'pending'"); await l.alarm();
};
const types = l => l.hooks.listEvents(100).map(e => e.type).reverse();
const spec = (o = {}) => ({ chain: "base", tx: TX, to: SELLER, minAmount: "19", until: "confirmed", issuer: "https://api.test", ...o });
const newLedger = () => { const ctx = fakeCtx(); return { ctx, l: new Ledger(ctx, { RECEIPT_SIGNING_JWK: JSON.stringify(JWK) }) }; };

test("finality plans per chain family and back-off", () => {
  assert.deepEqual(finalityPlan("bitcoin"), { finality: "latest", minConfirmations: 6, firstS: 3600, everyS: 600 });
  assert.equal(finalityPlan("solana").finality, "finalized");
  assert.equal(finalityPlan("tron").finality, "finalized");
  assert.equal(finalityPlan("ethereum").firstS, 960);
  assert.equal(finalityPlan("base").firstS, 1200, "OP Stack L2 waits for Ethereum finality");
  assert.equal(finalityPlan("sonic").firstS, 60, "BFT chains finalize fast");
  assert.equal(finalityPlan("polygon").fallbackConfirmations, 64);
  assert.equal(finalityPlan("base").fallbackConfirmations, 12);
  assert.equal(finalityPlan("nope"), null);
  assert.equal(finalityDelayS("base", 0), 600); assert.equal(finalityDelayS("base", 12), 1800); assert.equal(finalityDelayS("solana", 6), 60);
  assert.equal(FINALITY_WINDOW_MS, 48 * 3600e3);
});

test("confirmed claim -> finalized: claim and watch are marked, the receipt rides along, then the account goes idle", async () => {
  reset();
  const { ctx, l } = newLedger();
  const { watch } = await l.hooks.addWatch(spec({ orderId: "A-1", claim: true }), 25);
  await run(l);
  assert.deepEqual(types(l), ["payment.confirmed"]);
  assert.equal(l.hooks.listEvents(1)[0].data.finality, "confirmed");
  assert.equal(l.get("base", TX).finality, "confirmed");
  const rc = l.hooks.finality.forTx("base", TX);
  assert.equal(rc.status, "pending"); assert.equal(rc.order_id, "A-1"); assert.equal(rc.watch_id, watch.id);
  assert.ok(Date.parse(rc.next_check_at) - Date.now() > 1100e3, "first re-check waits for the L2 finality horizon");
  chain.finalized = 0x60; await run(l);                      // block 0x64 not final yet
  assert.deepEqual(types(l), ["payment.confirmed"]);
  chain.finalized = 0x6e; await run(l);
  assert.deepEqual(types(l), ["payment.confirmed", "payment.finalized"]);
  const fin = l.hooks.listEvents(1)[0];
  assert.equal(fin.data.order_id, "A-1"); assert.equal(fin.data.finality, "finalized");
  assert.equal((await checkVerifyReceipt(fin.data.receipt, { keys: [PUB], orderId: "A-1", requireOk: true })).valid, true);
  assert.equal(l.get("base", TX).finality, "finalized"); assert.ok(l.get("base", TX).finality_at);
  assert.equal(l.hooks.getWatch(watch.id).status, "finalized");
  assert.equal(l.hooks.finality.forTx("base", TX).status, "finalized");
  await run(l);
  assert.equal(ctx.alarm, null, "nothing pending -> no alarm");
});

test("reorg: a transaction gone for three checks in a row is reverted; one miss followed by a sighting is not", async () => {
  reset();
  const { l } = newLedger();
  const { watch } = await l.hooks.addWatch(spec({ orderId: "A-2", claim: true }), 25);
  await run(l);
  chain.mined = false;
  for (let i = 1; i < NOT_FOUND_STRIKES; i++) { await run(l); assert.deepEqual(types(l), ["payment.confirmed"], "strike " + i + " is not a reversal yet"); }
  assert.ok(Date.parse(l.hooks.finality.forTx("base", TX).next_check_at) - Date.now() <= 61e3, "strikes are re-checked quickly");
  await run(l);
  assert.deepEqual(types(l), ["payment.confirmed", "payment.reverted"]);
  const ev = l.hooks.listEvents(1)[0];
  assert.equal(ev.data.reason, "NOT_FOUND"); assert.equal(ev.data.claim.status, "reverted"); assert.equal(ev.data.claim.order_id, "A-2");
  assert.equal(ev.data.original_result.ok, true);
  assert.equal((await checkVerifyReceipt(ev.data.receipt, { keys: [PUB], orderId: "A-2" })).valid, true, "the original receipt is included");
  const c = l.get("base", TX); assert.equal(c.finality, "reverted"); assert.equal(c.order_id, "A-2", "the claim stays, so no other order can take the tx");
  assert.equal(l.hooks.getWatch(watch.id).status, "reverted");

  // a miss, then the tx is back (re-included after a reorg): strikes reset, it finalizes
  reset();
  const { l: l2 } = newLedger();
  await l2.hooks.addWatch(spec({ orderId: "A-3", claim: true }), 25); await run(l2);
  chain.mined = false; await run(l2); await run(l2);
  chain.mined = true; chain.finalized = 0x60; await run(l2);   // seen again, not final yet
  chain.mined = false; await run(l2); await run(l2);           // two new misses: still under the strike limit
  assert.deepEqual(types(l2), ["payment.confirmed"]);
  chain.mined = true; chain.finalized = 0x6e; await run(l2);
  assert.deepEqual(types(l2), ["payment.confirmed", "payment.finalized"]);
});

test("a definitive change (now reverted on-chain, or no longer paying) reverts at once", async () => {
  for (const [change, code] of [[{ status: "0x0" }, "FAILED_TX"], [{ paid: 5e6 }, "UNDERPAID"]]) {
    reset();
    const { l } = newLedger();
    await l.hooks.addWatch(spec({ orderId: "B-" + code, claim: true }), 25); await run(l);
    Object.assign(chain, change); await run(l);
    assert.deepEqual(types(l), ["payment.confirmed", "payment.reverted"], code);
    assert.equal(l.hooks.listEvents(1)[0].data.reason, code);
  }
});

test("RPCs that reject the finalized tag fall back to a depth check; transport errors just retry", async () => {
  reset();
  const { l } = newLedger();
  await l.hooks.addWatch(spec(), 25); await run(l);
  chain.rejectTag = true;
  await run(l); assert.equal(l.hooks.finality.forTx("base", TX).mode, "finality-tag");
  await run(l); assert.equal(l.hooks.finality.forTx("base", TX).mode, "depth", "second RPC_ERROR switches to depth");
  chain.head = 0x64 + 10; await run(l);                          // 11 confirmations < 12
  assert.deepEqual(types(l), ["payment.confirmed"]);
  chain.head = 0x64 + 11; await run(l);                          // 12 confirmations
  assert.deepEqual(types(l), ["payment.confirmed", "payment.finalized"]);
});

test("still not final when the window closes -> payment.finality_unresolved", async () => {
  reset();
  const { l } = newLedger();
  await l.hooks.addWatch(spec(), 25); await run(l);
  chain.finalized = 0x10;
  l.sql.exec("UPDATE rechecks SET deadline = 0"); await run(l);
  assert.deepEqual(types(l), ["payment.confirmed", "payment.finality_unresolved"]);
  assert.equal(l.hooks.finality.forTx("base", TX).status, "unresolved");
});

test("already final at confirmation (finality: finalized): no re-check, claim marked finalized", async () => {
  reset();
  const { l } = newLedger();
  await l.hooks.addWatch(spec({ orderId: "C-1", claim: true, finality: "finalized" }), 25); await run(l);
  assert.deepEqual(types(l), ["payment.confirmed"]);
  assert.equal(l.hooks.listEvents(1)[0].data.finality, "finalized");
  assert.equal(l.get("base", TX).finality, "finalized");
  assert.equal(l.hooks.finality.forTx("base", TX), null);
});

test("checkouts: fulfill_at finalized pays only once final; a reverted payment reopens or reverts the checkout", async () => {
  assert.equal(checkoutSpec({ title: "x", amount: "19", options: [{ chain: "base", to: SELLER }], fulfill_at: "soon" }).error[0], "BAD_FULFILL_AT");
  const mk = async (l, o) => {
    const { spec: s } = checkoutSpec({ title: "Licence", amount: "19", options: [{ chain: "base", token: "USDC", to: SELLER }], unique_amount: false, ...o });
    const { checkout } = await l.hooks.checkouts.create(s, { origin: "https://api.test", limit: 25, handle: "a1b2c3d4e5f6" });
    await l.hooks.checkouts.submit(checkout.id, { option: 0, tx: TX }, 25);
    return checkout.id;
  };
  // waits for finality
  reset();
  let { l } = newLedger();
  let id = await mk(l, { fulfill_at: "finalized" });
  assert.equal(l.hooks.checkouts.get(id).fulfill_at, "finalized");
  await run(l);
  assert.equal(l.hooks.checkouts.get(id).status, "pending", "confirmed is not enough");
  assert.ok(!types(l).includes("checkout.paid"));
  await run(l);
  assert.equal(l.hooks.checkouts.get(id).status, "paid");
  assert.ok(types(l).includes("checkout.paid"));
  assert.equal((await checkVerifyReceipt(l.hooks.checkouts.get(id).receipt, { keys: [PUB], requireOk: true })).valid, true);

  // reverted while waiting: reopened for another payment
  reset();
  ({ l } = newLedger());
  id = await mk(l, { fulfill_at: "finalized" });
  await run(l); chain.status = "0x0"; await run(l);
  const c = l.hooks.checkouts.get(id);
  assert.equal(c.status, "open"); assert.equal(c.last_error, "REVERTED");
  assert.ok(!types(l).includes("checkout.paid"));

  // default fulfill_at (confirmed): paid at once, then reverted -> checkout.reverted
  reset();
  ({ l } = newLedger());
  id = await mk(l, {});
  await run(l);
  assert.equal(l.hooks.checkouts.get(id).status, "paid");
  chain.status = "0x0"; await run(l);
  assert.equal(l.hooks.checkouts.get(id).status, "reverted");
  const ev = l.hooks.listEvents(5).find(e => e.type === "checkout.reverted");
  assert.equal(ev.data.reason, "FAILED_TX"); assert.equal(ev.data.checkout.id, id);
});

test("POST /v1/verify with claim: true schedules a re-check; finality: finalized claims do not need one", async () => {
  reset();
  const inst = new Map();
  const LEDGER = { idFromName: n => n, get: id => { if (!inst.has(id)) inst.set(id, new Ledger(fakeCtx(), env)); const l = inst.get(id); return { fetch: (u, o) => l.fetch(new Request(u, o)) }; } };
  const store = new Map();
  const env = { KV: { get: async k => store.get(k) ?? null, put: async (k, v) => store.set(k, v), delete: async k => store.delete(k) }, LEDGER, RECEIPT_SIGNING_JWK: JSON.stringify(JWK) };
  const call = async (path, body, key) => { const r = await W.fetch(new Request("https://api.test" + path, { method: "POST", headers: { "content-type": "application/json", "cf-connecting-ip": "7.7.7.7", ...(key ? { authorization: "Bearer " + key } : {}) }, body: JSON.stringify(body ?? {}) }), env); return { s: r.status, j: await r.json() }; };
  const key = (await call("/v1/keys")).j.api_key;
  const r = await call("/v1/verify", { chain: "base", tx: TX, to: SELLER, min_amount: "19", order_id: "V-1", claim: true }, key);
  assert.equal(r.s, 200, JSON.stringify(r.j)); assert.equal(r.j.claim?.status, "new", JSON.stringify(r.j)); assert.equal(r.j.claim.finality, "confirmed");
  const l = [...inst.values()].find(x => x.hooks.finality.forTx("base", TX));
  assert.ok(l, "a re-check was scheduled in the account object");
  assert.equal(l.hooks.finality.forTx("base", TX).order_id, "V-1");
  await run(l);
  assert.equal(l.get("base", TX).finality, "finalized");
  assert.equal(l.hooks.listEvents(1)[0].type, "payment.finalized");
  const claims = await (await W.fetch(new Request("https://api.test/v1/claims", { headers: { authorization: "Bearer " + key } }), env)).json();
  assert.equal(claims.claims[0].finality, "finalized");

  const TX2 = "0x" + "cd".repeat(32);
  const r2 = await call("/v1/verify", { chain: "base", tx: TX2, to: SELLER, min_amount: "19", order_id: "V-2", claim: true, finality: "finalized" }, key);
  assert.equal(r2.j.claim.finality, "finalized");
  assert.equal(l.hooks.finality.forTx("base", TX2), null);
});
