// Monero on the hosted API: POST /v1/verify takes the PAYER's proof (tx_key or tx_proof), signs receipts and
// claims like every other chain, and refuses a view key. Features that would need a stored proof or a view
// key answer UNSUPPORTED. Node answers are the real regtest captures from test/fixtures/monero-regtest.json.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import W from "../worker/index.js";
import { Ledger } from "../cloud/ledger.js";
import { checkVerifyReceipt } from "../src/index.js";

const F = JSON.parse(readFileSync(new URL("./fixtures/monero-regtest.json", import.meta.url), "utf8"));
const TX = Object.fromEntries(F.txs.map(t => [t.name, t]));
const fakeSql = () => { const db = new DatabaseSync(":memory:"); return { exec(q, ...b) { const st = db.prepare(q); const rows = /^\s*(select|pragma)/i.test(q) ? st.all(...b) : (st.run(...b), []); return { toArray: () => rows.map(r => ({ ...r })) }; } }; };
const fakeNs = getEnv => { const inst = new Map(); return { idFromName: n => n, get: id => { if (!inst.has(id)) inst.set(id, new Ledger({ storage: { sql: fakeSql(), getAlarm: async () => null, setAlarm: async () => {}, deleteAlarm: async () => {} } }, getEnv())); const l = inst.get(id); return { fetch: (u, o) => l.fetch(new Request(u, o)) }; } }; };

// The Monero node: answers by txid from the captured snapshots; everything it is asked is recorded.
const asked = [];
let depth = "mined_10", last = null;
globalThis.fetch = async (url, init) => {
  const u = new URL(url), body = JSON.parse(init.body);
  asked.push({ host: u.host, path: u.pathname, body: init.body });
  if (u.pathname === "/get_height") return new Response(JSON.stringify((last || F.txs[0])[depth].get_height));   // the chain as it was for that capture
  const t = last = F.txs.find(x => x.txid === body.txs_hashes?.[0]);
  return new Response(JSON.stringify(t ? t[depth].get_transactions : F.not_found.get_transactions));
};

const { privateKey } = await crypto.subtle.generateKey({ name: "Ed25519" }, true, ["sign", "verify"]);
const JWK = await crypto.subtle.exportKey("jwk", privateKey);
const mkEnv = () => { const store = new Map(); const env = { KV: { get: async k => store.get(k) ?? null, put: async (k, v) => store.set(k, v) }, RECEIPT_SIGNING_JWK: JSON.stringify({ ...JWK, kid: "t-1" }) }; env.LEDGER = fakeNs(() => env); env.store = store; return env; };
async function call(env, method, path, { body, key } = {}) {
  const h = { "content-type": "application/json", "cf-connecting-ip": "9.9.8." + Math.floor(Math.random() * 250) }; if (key) h.authorization = "Bearer " + key;
  const r = await W.fetch(new Request("https://api.test" + path, { method, headers: h, body: body ? JSON.stringify(body) : undefined }), env);
  return { s: r.status, j: await r.json() };
}
const keyFor = async env => (await call(env, "POST", "/v1/keys")).j.api_key;
const usage = async (env, key) => (await call(env, "GET", "/v1/usage", { key })).j.free_used;
const v = (t, o = {}) => ({ chain: "monero", tx: t.txid, to: t.to, min_amount: t.amount, tx_key: t.tx_key, ...o });
const proofFor = (t, message = "order-1001") => t.proofs.find(p => p.address === t.to && p.message === message).signature;

test("/v1/chains lists Monero with the proof it needs", async () => {
  const env = mkEnv();
  const { j } = await call(env, "GET", "/v1/chains");
  const m = j.chains.find(c => c.key === "monero");
  assert.equal(m.family, "monero"); assert.deepEqual(m.native, { symbol: "XMR", decimals: 12 }); assert.equal(m.confirmations, 10);
  assert.deepEqual(m.proof, ["txKey", "txProof", "viewKey"]);
  assert.equal(j.chains.filter(c => !c.testnet).length, 28);
});

test("/v1/verify with the payer's tx_key: verified, billed once, signed receipt without the key", async () => {
  const env = mkEnv(), key = await keyFor(env), t = TX.subaddress;
  const { s, j } = await call(env, "POST", "/v1/verify", { key, body: v(t, { order_id: "order-1001" }) });
  assert.equal(s, 200); assert.equal(j.ok, true); assert.equal(j.paid, "0.25"); assert.equal(j.token, "XMR"); assert.equal(j.confirmations, 10);
  assert.equal(j.proof, "tx_key"); assert.equal(j.from, null); assert.equal(j.billed, "free");
  const p = j.receipt.payload;
  assert.equal(p.chain, "monero"); assert.equal(p.tx, t.txid); assert.equal(p.to, t.to); assert.equal(p.paid, "0.25"); assert.equal(p.token, "XMR"); assert.equal(p.decimals, 12);
  assert.equal(p.proof, "tx_key"); assert.equal(p.from, null); assert.equal(p.senders, null); assert.equal(p.order_id, "order-1001");
  assert.ok(!JSON.stringify(j).includes(t.tx_key), "the payer's key is never echoed or written into the receipt");
  const keys = (await call(env, "GET", "/.well-known/paidonchain-keys.json")).j;
  assert.equal((await checkVerifyReceipt(j.receipt, { keys, orderId: "order-1001" })).valid, true);
  assert.equal(await usage(env, key), 1);
});

test("/v1/verify with an OutProofV2 bound to the order id", async () => {
  const env = mkEnv(), key = await keyFor(env), t = TX.standard;
  const body = { chain: "monero", tx: t.txid, to: t.to, min_amount: t.amount, tx_proof: proofFor(t), proof_message: "order-1001", order_id: "order-1001" };
  const ok = await call(env, "POST", "/v1/verify", { key, body });
  assert.equal(ok.j.ok, true); assert.equal(ok.j.proof, "tx_proof"); assert.equal(ok.j.receipt.payload.proof, "tx_proof");
  const other = await call(env, "POST", "/v1/verify", { key, body: { ...body, proof_message: "order-2002", order_id: "order-2002" } });
  assert.equal(other.s, 200); assert.equal(other.j.ok, false); assert.equal(other.j.code, "PROOF_MISMATCH", "a proof made for one order does not verify for another");
  assert.equal(other.j.receipt.payload.ok, false);
});

test("a view key is refused on every chain, before billing and before any node is contacted", async () => {
  const env = mkEnv(), key = await keyFor(env), t = TX.standard;
  asked.length = 0;
  for (const body of [
    { chain: "monero", tx: t.txid, to: t.to, min_amount: t.amount, view_key: F.merchant.view_key },
    v(t, { view_key: F.merchant.view_key }),
    v(t, { viewKey: F.merchant.view_key }),
    { chain: "base", tx: "0x" + "ab".repeat(32), to: "0x" + "22".repeat(20), min_amount: "1", view_key: F.merchant.view_key },
    v(t, { view_key: F.merchant.view_key, claim: true, order_id: "A" }),
  ]) {
    const { s, j } = await call(env, "POST", "/v1/verify", { key, body });
    assert.equal(s, 400); assert.equal(j.code, "VIEW_KEY_NOT_ACCEPTED"); assert.match(j.error, /never accepts a Monero view key/); assert.match(j.error, /not billed/);
    assert.ok(!JSON.stringify(j).includes(F.merchant.view_key));
  }
  assert.equal(asked.length, 0); assert.equal(await usage(env, key), 0);
  assert.ok(![...env.store.values()].some(x => String(x).includes(F.merchant.view_key)), "nothing about the key is stored");
});

test("missing or malformed proofs are input errors and are not billed", async () => {
  const env = mkEnv(), key = await keyFor(env), t = TX.standard;
  const bad = async (o, code) => { const { s, j } = await call(env, "POST", "/v1/verify", { key, body: v(t, o) }); assert.equal(s, 400, code); assert.equal(j.code, code); assert.match(j.error, /not billed/); };
  await bad({ tx_key: undefined }, "PROOF_REQUIRED");
  await bad({ tx_proof: proofFor(t) }, "PROOF_REQUIRED");
  await bad({ tx_key: "abc" }, "BAD_TX_KEY");
  await bad({ tx_key: undefined, tx_proof: "OutProofV1abc" }, "BAD_TX_PROOF");
  await bad({ to: "0x" + "22".repeat(20) }, "BAD_TO");
  await bad({ finality: "finalized" }, "BAD_FINALITY");
  await bad({ token: "USDC" }, "BAD_TOKEN");
  assert.equal(await usage(env, key), 0);
});

test("verdicts are answers: wrong key, pending, time-locked, not found", async () => {
  const env = mkEnv(), key = await keyFor(env), t = TX.standard;
  const ask = async o => (await call(env, "POST", "/v1/verify", { key, body: v(t, o) })).j;
  assert.equal((await ask({ tx_key: TX.subaddress.tx_key })).code, "PROOF_MISMATCH");
  assert.equal((await ask({ min_amount: "2" })).code, "UNDERPAID");
  assert.equal((await ask({ tx: TX.locked.txid, tx_key: TX.locked.tx_key, min_amount: "0.6" })).code, "TIME_LOCKED");
  assert.equal((await ask({ tx: "ef".repeat(32) })).code, "NOT_FOUND");
  depth = "mined_1";
  try {
    const p = await ask({});
    assert.equal(p.code, "PENDING"); assert.equal(p.reason, "1/10 confirmations"); assert.equal(p.paid, "1.5");
    assert.equal((await ask({ min_confirmations: 1 })).ok, true);
  } finally { depth = "mined_10"; }
  assert.equal(await usage(env, key), 6);
});

test("claims work for Monero and no finality re-check is scheduled (it would need the stored proof)", async () => {
  const env = mkEnv(), key = await keyFor(env), t = TX.standard;
  const a = await call(env, "POST", "/v1/verify", { key, body: v(t, { order_id: "A-1", claim: true }) });
  assert.equal(a.j.ok, true); assert.equal(a.j.claim.status, "new");
  asked.length = 0;
  const again = await call(env, "POST", "/v1/verify", { key, body: v(t, { order_id: "A-1", claim: true }) });
  assert.equal(again.j.claim.status, "existing"); assert.equal(again.j.billed, "none"); assert.equal(asked.length, 0);
  const other = await call(env, "POST", "/v1/verify", { key, body: v(t, { order_id: "A-2", claim: true }) });
  assert.equal(other.s, 409); assert.equal(other.j.code, "ALREADY_CLAIMED");
  const fin = await call(env, "GET", "/v1/finality", { key });
  if (fin.s === 200) assert.equal((fin.j.rechecks || []).length, 0);
  assert.ok(![...env.store.values()].some(x => String(x).includes(t.tx_key)), "the payer's key is not kept in account storage");
});

test("watching, address watching and hosted checkout say plainly that Monero is not supported there", async () => {
  const env = mkEnv(), key = await keyFor(env), t = TX.standard;
  const watch = await call(env, "POST", "/v1/watches", { key, body: { chain: "monero", tx: t.txid, to: t.to, min_amount: t.amount, tx_key: t.tx_key } });
  const addr = await call(env, "POST", "/v1/addresses", { key, body: { chain: "monero", address: t.to } });
  const pay = await call(env, "POST", "/v1/checkouts", { key, body: { title: "Shirt", amount: "0.25", options: [{ chain: "monero", to: t.to }] } });
  for (const [name, r] of Object.entries({ watch, addr, pay })) {
    assert.ok(r.s >= 400 && r.s < 500, `${name}: ${r.s} ${JSON.stringify(r.j)}`);
    assert.equal(r.j.code, "UNSUPPORTED", `${name}: ${JSON.stringify(r.j)}`);
  }
  assert.match(addr.j.error, /view key/);
});
