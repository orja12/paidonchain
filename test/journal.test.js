// Receipt v2, the per-account journal (cloud/journal.js) and signed statements: library helpers, tamper and gap
// detection, concurrent signing, and the /v1/journal + /v1/statements endpoints end to end.
import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import W from "../worker/index.js";
import { Ledger } from "../cloud/ledger.js";
import { Journal, periodOf } from "../cloud/journal.js";
import { CHAINS, TRANSFER_TOPIC, signReceipt, checkVerifyReceipt, publicJwkFrom, receiptHash, merkleRoot, verifyReceiptChain, signStatement, checkStatement } from "../src/index.js";

const fakeSql = () => { const db = new DatabaseSync(":memory:"); return { exec(q, ...b) { const st = db.prepare(q); const rows = /^\s*select/i.test(q) ? st.all(...b) : (st.run(...b), []); return { toArray: () => rows.map(r => ({ ...r })) }; } }; };
const fakeCtx = () => ({ storage: { sql: fakeSql(), getAlarm: async () => null, setAlarm: async () => {}, deleteAlarm: async () => {} } });
const { privateKey } = await crypto.subtle.generateKey({ name: "Ed25519" }, true, ["sign", "verify"]);
const JWK = { ...(await crypto.subtle.exportKey("jwk", privateKey)), kid: "t-1" };
const PUB = publicJwkFrom(JWK, "t-1"), KEYS = { keys: [PUB] };
const ENV = { RECEIPT_SIGNING_JWK: JSON.stringify(JWK) };

const pad = a => "0x" + a.toLowerCase().slice(2).padStart(64, "0");
const SELLER = "0x2222222222222222222222222222222222222222", PAYER = "0x" + "11".repeat(20);
const BLOCK_HASH = "0x" + "5d".repeat(32);
globalThis.fetch = async (u, o) => {
  const b = JSON.parse(o.body);
  const rc = { transactionHash: b.params?.[0], status: "0x1", blockNumber: "0x64", blockHash: BLOCK_HASH,
    logs: [{ address: CHAINS.base.usdc, logIndex: "0x3", topics: [TRANSFER_TOPIC, pad(PAYER), pad(SELLER)], data: "0x" + (19e6).toString(16).padStart(64, "0") }] };
  const result = b.method === "eth_blockNumber" ? "0x70" : b.method === "eth_getTransactionReceipt" ? rc : b.method === "eth_getBlockByNumber" ? { number: "0x6e", timestamp: "0x6763b2c0" } : null;
  return new Response(JSON.stringify({ jsonrpc: "2.0", id: 1, result }));
};
const tx = i => "0x" + i.toString(16).padStart(64, "0");

test("library: v2 receipts verify, v1 receipts still verify, and versions can't be swapped", async () => {
  const v1 = await signReceipt({ payload: { order_id: "1", ok: true, checked_at: new Date().toISOString() }, key: JWK, kid: "t-1" });
  const v2 = await signReceipt({ payload: { order_id: "1", ok: true, seq: 1, prev: null, checked_at: new Date().toISOString() }, key: JWK, kid: "t-1", v: 2 });
  assert.equal(v1.v, 1); assert.equal(v2.v, 2); assert.equal(v2.payload.v, 2);
  assert.equal((await checkVerifyReceipt(v1, { keys: KEYS, orderId: "1" })).valid, true);
  assert.equal((await checkVerifyReceipt(v2, { keys: KEYS, orderId: "1" })).valid, true);
  const relabelled = { ...v1, v: 2, payload: { ...v1.payload, v: 2 } };   // a v1 signature presented as v2
  assert.equal((await checkVerifyReceipt(relabelled, { keys: KEYS })).reason, "BAD_SIGNATURE");
  assert.equal((await checkVerifyReceipt({ ...v2, v: 3, payload: { ...v2.payload, v: 3 } }, { keys: KEYS })).reason, "UNSUPPORTED_VERSION");
  await assert.rejects(signReceipt({ payload: {}, key: JWK, kid: "t-1", v: 9 }), /v must be 1 or 2/);
});

test("library: hash chain catches edits, gaps, reordering and a wrong anchor; Merkle root is RFC 6962 style", async () => {
  const rs = [];
  let prev = null;
  for (let i = 1; i <= 5; i++) {
    const r = await signReceipt({ payload: { order_id: "o" + i, ok: true, seq: i, prev, checked_at: new Date().toISOString() }, key: JWK, kid: "t-1", v: 2 });
    rs.push(r); prev = await receiptHash(r);
  }
  const ok = await verifyReceiptChain(rs, { keys: KEYS });
  assert.deepEqual(ok, { valid: true, count: 5, first_seq: 1, last_seq: 5, head: prev });
  assert.equal((await verifyReceiptChain([rs[0], rs[1], rs[3]], { keys: KEYS })).reason, "SEQ_GAP");
  assert.equal((await verifyReceiptChain([rs[1], rs[0]], { keys: KEYS })).reason, "SEQ_GAP");
  const edited = structuredClone(rs); edited[2].payload.order_id = "evil";
  assert.deepEqual(await verifyReceiptChain(edited, { keys: KEYS }), { valid: false, reason: "BAD_SIGNATURE", index: 2 });
  assert.equal((await verifyReceiptChain(rs.slice(2), { keys: KEYS, prev: "00".repeat(32) })).reason, "PREV_MISMATCH");
  assert.equal((await verifyReceiptChain(rs.slice(2), { keys: KEYS, prev: await receiptHash(rs[1]) })).valid, true);
  const v1 = await signReceipt({ payload: { ok: true, checked_at: new Date().toISOString() }, key: JWK, kid: "t-1" });
  assert.equal((await verifyReceiptChain([v1], { keys: KEYS })).reason, "NOT_CHAINED");
  assert.equal((await verifyReceiptChain(rs, {})).reason, "NO_KEYS");
  // Merkle: one leaf = SHA-256(0x00 || h); order matters; empty list has a defined root
  const h = await receiptHash(rs[0]);
  const leaf = [...new Uint8Array(await crypto.subtle.digest("SHA-256", Uint8Array.from([0, ...h.match(/../g).map(x => parseInt(x, 16))])))].map(b => b.toString(16).padStart(2, "0")).join("");
  assert.equal(await merkleRoot([h]), leaf);
  const hs = await Promise.all(rs.map(receiptHash));
  assert.notEqual(await merkleRoot(hs), await merkleRoot([...hs].reverse()));
  assert.equal((await merkleRoot([])).length, 64);
});

test("journal: concurrent signing still yields one unbroken chain", async () => {
  const j = new Journal(fakeCtx(), ENV);
  j.setAccount("a1b2c3d4e5f6");
  const out = await Promise.all(Array.from({ length: 25 }, (_, i) => j.sign({ order_id: "c" + i, ok: true, checked_at: new Date().toISOString() }, { kind: "verify", ref: "c" + i })));
  const receipts = out.map(o => o.receipt).sort((a, b) => a.payload.seq - b.payload.seq);
  assert.deepEqual(receipts.map(r => r.payload.seq), Array.from({ length: 25 }, (_, i) => i + 1));
  assert.ok(receipts.every(r => r.payload.account === "a1b2c3d4e5f6"));
  const chk = await verifyReceiptChain(receipts, { keys: KEYS, prev: null });
  assert.equal(chk.valid, true); assert.equal(chk.head, j.head().hash);
  assert.equal(j.list(20, 10).length, 5);
  assert.equal((await new Journal(fakeCtx(), {}).sign({ ok: true })).receipt_error, "SIGNING_DISABLED");
});

test("statements: sign, verify offline with the receipts, and detect a dropped or edited receipt", async () => {
  const j = new Journal(fakeCtx(), ENV);
  for (let i = 0; i < 7; i++) await j.sign({ order_id: "s" + i, ok: true, checked_at: new Date().toISOString() });
  const period = periodOf(Date.now());
  const { statement, receipts } = await j.statement(period, { iss: "https://api.test", withReceipts: true });
  assert.equal(statement.payload.count, 7); assert.equal(statement.payload.from_seq, 1); assert.equal(statement.payload.to_seq, 7);
  assert.equal(statement.payload.complete, false, "the current month is still running");
  assert.equal(statement.payload.head, j.head().hash);
  assert.deepEqual(await checkStatement(statement, { keys: KEYS, receipts }), { valid: true, payload: statement.payload });
  assert.equal((await checkStatement(statement, { keys: KEYS, receipts: receipts.slice(0, 6) })).reason, "COUNT_MISMATCH");
  const edited = structuredClone(receipts); edited[3].payload.paid = "1000";
  assert.equal((await checkStatement(statement, { keys: KEYS, receipts: edited })).reason, "BAD_SIGNATURE");
  const forged = structuredClone(statement); forged.payload.count = 6;
  assert.equal((await checkStatement(forged, { keys: KEYS })).reason, "BAD_SIGNATURE");
  // a statement over an empty month still signs, anchored to the last hash before it
  const empty = await j.statement("2020-01", {});
  assert.equal(empty.statement.payload.count, 0); assert.equal(empty.statement.payload.complete, true);
  assert.equal((await checkStatement(empty.statement, { keys: KEYS, receipts: [] })).valid, true);
  assert.equal((await j.statement("2999-01", {})).error[0], "BAD_PERIOD");
  assert.equal((await j.statement("2026-13", {})).error[0], "BAD_PERIOD");
  // receipts and statements use different signing prefixes: one can't pass as the other
  const asReceipt = { ...statement, v: 2, payload: { ...statement.payload, v: 2 } };
  assert.equal((await checkVerifyReceipt(asReceipt, { keys: KEYS })).reason, "BAD_SIGNATURE");
  const fake = await signStatement({ payload: statement.payload, key: JWK, kid: "t-1" });
  assert.equal((await checkStatement({ ...fake, payload: { ...fake.payload, type: "receipt" } }, { keys: KEYS })).reason, "MALFORMED");
});

test("API: /v1/verify issues chained v2 receipts with audit fields; journal and statement endpoints work end to end", async () => {
  const inst = new Map(), store = new Map();
  const env = { KV: { get: async k => store.get(k) ?? null, put: async (k, v) => store.set(k, v), delete: async k => store.delete(k) }, ...ENV };
  env.LEDGER = { idFromName: n => n, get: id => { if (!inst.has(id)) inst.set(id, new Ledger(fakeCtx(), env)); const l = inst.get(id); return { fetch: (u, o) => l.fetch(new Request(u, o)) }; } };
  const call = async (method, path, body, key) => { const r = await W.fetch(new Request("https://api.test" + path, { method, headers: { "content-type": "application/json", "cf-connecting-ip": "8.8.4.4", ...(key ? { authorization: "Bearer " + key } : {}) }, body: body ? JSON.stringify(body) : undefined }), env); return { s: r.status, j: await r.json() }; };
  const key = (await call("POST", "/v1/keys")).j.api_key;
  const digest = "ab".repeat(32);
  const bad = await call("POST", "/v1/verify", { chain: "base", tx: tx(1), to: SELLER, min_amount: "19", order_id: "x", request_digest: "nope" }, key);
  assert.equal(bad.s, 400); assert.equal(bad.j.code, "BAD_REQUEST_DIGEST");
  const first = await call("POST", "/v1/verify", { chain: "base", tx: tx(1), to: SELLER, min_amount: "19", order_id: "J-1", request_digest: digest }, key);
  assert.equal(first.s, 200);
  const p = first.j.receipt.payload;
  assert.equal(first.j.receipt.v, 2); assert.equal(p.seq, 1); assert.equal(p.prev, null);
  assert.match(p.account, /^[0-9a-f]{12}$/);
  assert.equal(p.from, PAYER); assert.equal(p.senders, PAYER); assert.equal(p.token_address, CHAINS.base.usdc.toLowerCase()); assert.equal(p.decimals, 6);
  assert.equal(p.block_hash, BLOCK_HASH); assert.equal(p.log_index, 3); assert.equal(p.block_time, new Date(0x6763b2c0 * 1000).toISOString());
  assert.equal(p.finality, "confirmed"); assert.equal(p.request_digest, digest);
  assert.equal(first.j.blockHash, BLOCK_HASH, "the verification result carries the block hash too");
  for (let i = 2; i <= 4; i++) await call("POST", "/v1/verify", { chain: "base", tx: tx(i), to: SELLER, min_amount: "19", order_id: "J-" + i }, key);
  await call("POST", "/v1/verify", { chain: "base", tx: tx(9), to: SELLER, min_amount: "19" }, key);   // no order_id: no receipt, no journal entry
  const jr = await call("GET", "/v1/journal?after=0&limit=10", null, key);
  assert.equal(jr.j.entries.length, 4); assert.equal(jr.j.head.seq, 4); assert.equal(jr.j.account, p.account);
  assert.deepEqual(jr.j.entries.map(e => e.ref), ["J-1", "J-2", "J-3", "J-4"]);
  const jwks = await (await W.fetch(new Request("https://api.test/.well-known/paidonchain-keys.json"), env)).json();
  assert.equal((await verifyReceiptChain(jr.j.entries.map(e => e.receipt), { keys: jwks, prev: null })).head, jr.j.head.hash);
  assert.equal((await call("GET", "/v1/journal?after=2", null, key)).j.entries[0].seq, 3);
  const st = await call("GET", `/v1/statements/${periodOf(Date.now())}?receipts=1`, null, key);
  assert.equal(st.s, 200); assert.equal(st.j.statement.payload.count, 4); assert.equal(st.j.statement.payload.iss, "https://api.test");
  assert.equal((await checkStatement(st.j.statement, { keys: jwks, receipts: st.j.receipts })).valid, true);
  assert.equal((await call("GET", "/v1/statements/2026-99", null, key)).j.code, "BAD_PERIOD");
  assert.equal((await call("GET", "/v1/statements/nope", null, key)).j.code, "BAD_PERIOD");
  assert.equal((await call("GET", "/v1/journal")).s, 401);
  // deployments without the LEDGER binding: unchained v2 receipts, no journal endpoint
  const env2 = { KV: env.KV, ...ENV };
  const r2 = await W.fetch(new Request("https://api.test/v1/verify", { method: "POST", headers: { "content-type": "application/json", authorization: "Bearer " + key }, body: JSON.stringify({ chain: "base", tx: tx(5), to: SELLER, min_amount: "19", order_id: "solo" }) }), env2);
  const solo = await r2.json();
  assert.equal(solo.receipt.v, 2); assert.equal(solo.receipt.payload.seq, null);
  assert.equal((await checkVerifyReceipt(solo.receipt, { keys: jwks, orderId: "solo" })).valid, true);
});

test("receipt_version: 1 returns the legacy unchained receipt that older libraries accept", async () => {
  const store = new Map(), inst = new Map();
  const env = { KV: { get: async k => store.get(k) ?? null, put: async (k, v) => store.set(k, v), delete: async k => store.delete(k) }, ...ENV };
  env.LEDGER = { idFromName: n => n, get: id => { if (!inst.has(id)) inst.set(id, new Ledger(fakeCtx(), env)); const l = inst.get(id); return { fetch: (u, o) => l.fetch(new Request(u, o)) }; } };
  const call = async (path, body, key) => { const r = await W.fetch(new Request("https://api.test" + path, { method: "POST", headers: { "content-type": "application/json", "cf-connecting-ip": "8.8.8.4", ...(key ? { authorization: "Bearer " + key } : {}) }, body: JSON.stringify(body ?? {}) }), env); return { s: r.status, j: await r.json() }; };
  const key = (await call("/v1/keys")).j.api_key;
  const r = await call("/v1/verify", { chain: "base", tx: tx(7), to: SELLER, min_amount: "19", order_id: "L-1", receipt_version: 1 }, key);
  assert.equal(r.j.receipt.v, 1); assert.equal(r.j.receipt.payload.seq, undefined); assert.equal(r.j.receipt.payload.from, undefined);
  assert.equal((await checkVerifyReceipt(r.j.receipt, { keys: KEYS, orderId: "L-1", requireOk: true })).valid, true);
  const bad = await call("/v1/verify", { chain: "base", tx: tx(7), to: SELLER, min_amount: "19", order_id: "L-1", receipt_version: 3 }, key);
  assert.equal(bad.s, 400); assert.equal(bad.j.code, "BAD_RECEIPT_VERSION");
});
