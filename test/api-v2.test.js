// /v1 API additions: backward compatibility, order_id receipts (ephemeral key), keys endpoint, new error codes.
import test from "node:test";
import assert from "node:assert/strict";
import W from "../worker/index.js";
import { CHAINS, TRANSFER_TOPIC, checkVerifyReceipt } from "../src/index.js";

const pad = a => "0x" + a.toLowerCase().slice(2).padStart(64, "0");
const amt = n => "0x" + BigInt(n).toString(16).padStart(64, "0");
const SELLER = "0x2222222222222222222222222222222222222222";
const TX = "0x" + "aa".repeat(32), TX_LOW = "0x" + "dd".repeat(32);
const rc = (units) => ({ status: "0x1", blockNumber: "0x64", logs: [{ address: CHAINS.base.usdc, topics: [TRANSFER_TOPIC, pad("0x" + "11".repeat(20)), pad(SELLER)], data: amt(units) }] });
const receipts = { [TX]: rc(19e6), [TX_LOW]: rc(5e6) };
globalThis.fetch = async (_u, o) => { const b = JSON.parse(o.body); return new Response(JSON.stringify({ result: b.method === "eth_blockNumber" ? "0x70" : receipts[b.params[0]] ?? null })); };

const { privateKey } = await crypto.subtle.generateKey({ name: "Ed25519" }, true, ["sign", "verify"]);
const TEST_JWK = await crypto.subtle.exportKey("jwk", privateKey);   // ephemeral, in memory only
const RETIRED = { kty: "OKP", crv: "Ed25519", x: "11qYAYKxCrfVS_7TyWQHOg7hcvPapiMlrwIaaPcHURo", kid: "old-1" };
const mkEnv = (extra = {}) => { const store = new Map(); return { KV: { get: async k => store.get(k) ?? null, put: async (k, v) => store.set(k, v) }, ...extra }; };
const signing = mkEnv({ RECEIPT_SIGNING_JWK: JSON.stringify({ ...TEST_JWK, kid: "test-1" }), RECEIPT_PUBLIC_KEYS: JSON.stringify([RETIRED, { ...RETIRED, kid: "leak", d: "x" }]), RECEIPT_ISSUER: "https://issuer.test" });
const plain = mkEnv();

async function call(env, method, path, { body, raw, key, headers = {} } = {}) {
  const h = { "content-type": "application/json", "cf-connecting-ip": "5.6.7." + Math.floor(Math.random() * 250), ...headers }; if (key) h.authorization = "Bearer " + key;
  const r = await W.fetch(new Request("https://api.test" + path, { method, headers: h, body: raw ?? (body ? JSON.stringify(body) : undefined) }), env);
  const t = await r.text(); let j; try { j = JSON.parse(t); } catch { j = t; } return { s: r.status, j, h: r.headers };
}
const newKey = async env => (await call(env, "POST", "/v1/keys")).j.api_key;
const body = { chain: "base", tx: TX, to: SELLER, min_amount: "19" };

test("backward compatible: no order_id means no receipt fields, same result fields", async () => {
  const key = await newKey(signing);
  const { s, j, h } = await call(signing, "POST", "/v1/verify", { body, key });
  assert.equal(s, 200); assert.equal(j.ok, true); assert.equal(j.paid, "19"); assert.equal(j.confirmations, 13); assert.equal(j.billed, "free");
  assert.equal(j.from, "0x" + "11".repeat(20));
  assert.ok(!("receipt" in j) && !("order_id" in j) && !("receipt_error" in j));
  assert.match(j.request_id, /^req_[0-9a-f]{16}$/); assert.equal(h.get("x-request-id"), j.request_id);
  assert.ok(h.get("x-paidonchain-api-version")); assert.equal(h.get("access-control-allow-origin"), "*");
  assert.match(h.get("access-control-expose-headers") || "", /x-request-id/i);
  const legacy = await call(signing, "POST", "/v1/verify", { body: { tx: TX, to: SELLER, minAmount: "19" }, key });   // default chain + camelCase still work
  assert.equal(legacy.j.ok, true);
});
test("order_id returns a receipt that verifies against the published JWKS", async () => {
  const key = await newKey(signing);
  const { s, j } = await call(signing, "POST", "/v1/verify", { body: { ...body, order_id: "order-1042" }, key });
  assert.equal(s, 200); assert.equal(j.ok, true); assert.equal(j.order_id, "order-1042");
  const p = j.receipt.payload;
  assert.equal(j.receipt.kid, "test-1"); assert.equal(p.iss, "https://issuer.test"); assert.equal(p.tx, TX); assert.equal(p.to, SELLER);
  assert.equal(p.order_id, "order-1042"); assert.equal(p.ok, true); assert.equal(p.code, null); assert.equal(p.paid, "19"); assert.equal(p.min_amount, "19");
  assert.equal(p.confirmations, 13); assert.equal(p.block_number, 100); assert.ok(Math.abs(Date.parse(p.checked_at) - Date.now()) < 60e3);
  const jwks = (await call(signing, "GET", "/.well-known/paidonchain-keys.json")).j;
  assert.equal(jwks.issuer, "https://issuer.test");
  assert.deepEqual(jwks.keys.map(k => [k.kid, k.status]), [["test-1", "active"], ["old-1", "retired"]], "private-key entries in RECEIPT_PUBLIC_KEYS are dropped");
  for (const k of jwks.keys) assert.ok(!("d" in k), "no private material published");
  assert.deepEqual(await checkVerifyReceipt(j.receipt, { keys: jwks, orderId: "order-1042", tx: TX, requireOk: true }), { valid: true, payload: p });
  assert.equal((await checkVerifyReceipt(j.receipt, { keys: jwks, orderId: "order-1043" })).reason, "ORDER_MISMATCH");
  const numeric = await call(signing, "POST", "/v1/verify", { body: { ...body, order_id: 1042 }, key });
  assert.equal(numeric.j.order_id, "1042"); assert.equal(numeric.j.receipt.payload.order_id, "1042");
});
test("failed checks are signed too", async () => {
  const key = await newKey(signing);
  const { j } = await call(signing, "POST", "/v1/verify", { body: { ...body, tx: TX_LOW, order_id: "o-low" }, key });
  assert.equal(j.ok, false); assert.equal(j.code, "UNDERPAID");
  assert.equal(j.receipt.payload.ok, false); assert.equal(j.receipt.payload.code, "UNDERPAID"); assert.equal(j.receipt.payload.paid, "5");
  const missing = await call(signing, "POST", "/v1/verify", { body: { ...body, tx: "0x" + "ee".repeat(32), order_id: "o-missing" }, key });
  assert.equal(missing.j.code, "NOT_FOUND"); assert.equal(missing.j.receipt.payload.paid, null); assert.equal(missing.j.receipt.payload.confirmations, null);
});
test("signing disabled: receipt null with SIGNING_DISABLED; health and keys reflect it", async () => {
  const key = await newKey(plain);
  const { s, j } = await call(plain, "POST", "/v1/verify", { body: { ...body, order_id: "x1" }, key });
  assert.equal(s, 200); assert.equal(j.ok, true); assert.equal(j.receipt, null); assert.equal(j.receipt_error, "SIGNING_DISABLED");
  assert.deepEqual((await call(plain, "GET", "/v1/health")).j.receipts, { enabled: false, kid: null });
  assert.deepEqual((await call(plain, "GET", "/.well-known/paidonchain-keys.json")).j.keys, []);
  assert.deepEqual((await call(signing, "GET", "/v1/health")).j.receipts, { enabled: true, kid: "test-1" });
});
test("broken signing config degrades to SIGNING_ERROR, result still returned", async () => {
  const broken = mkEnv({ RECEIPT_SIGNING_JWK: "{not json" });
  const key = await newKey(broken);
  const { s, j } = await call(broken, "POST", "/v1/verify", { body: { ...body, order_id: "x2" }, key });
  assert.equal(s, 200); assert.equal(j.ok, true); assert.equal(j.receipt, null); assert.equal(j.receipt_error, "SIGNING_ERROR");
});
test("validation errors are structured and not billed", async () => {
  const key = await newKey(plain);
  const cases = [
    [{ ...body, order_id: "" }, 400, "BAD_ORDER_ID"], [{ ...body, order_id: "x".repeat(129) }, 400, "BAD_ORDER_ID"],
    [{ ...body, order_id: "tab\there" }, 400, "BAD_ORDER_ID"], [{ ...body, order_id: { a: 1 } }, 400, "BAD_ORDER_ID"],
    [{ ...body, min_confirmations: "abc" }, 400, "BAD_CONFIRMATIONS"], [{ ...body, finality: "now" }, 400, "BAD_FINALITY"],
    [{ ...body, chain: "dogecoin" }, 400, "BAD_CHAIN"], [{ ...body, tx: "0x12" }, 400, "BAD_TX"], [{ ...body, min_amount: "-1" }, 400, "BAD_AMOUNT"],
  ];
  for (const [b, st, c] of cases) { const r = await call(plain, "POST", "/v1/verify", { body: b, key }); assert.equal(r.s, st, c); assert.equal(r.j.code, c); assert.equal(r.j.ok, false); assert.match(r.j.request_id, /^req_/); }
  assert.equal((await call(plain, "POST", "/v1/verify", { raw: "[1,2]", key })).j.code, "BAD_REQUEST");
  assert.equal((await call(plain, "POST", "/v1/verify", { raw: "{oops", key })).j.code, "BAD_REQUEST");
  const big = await call(plain, "POST", "/v1/verify", { raw: JSON.stringify({ ...body, pad: "x".repeat(17000) }), key });
  assert.equal(big.s, 413); assert.equal(big.j.code, "BODY_TOO_LARGE");
  assert.equal((await call(plain, "GET", "/v1/usage", { key })).j.free_used, 0, "nothing billed");
});
test("min_confirmations is clamped and finality is passed through", async () => {
  const key = await newKey(plain);
  assert.equal((await call(plain, "POST", "/v1/verify", { body: { ...body, min_confirmations: 999 }, key })).j.code, "PENDING");
  assert.equal((await call(plain, "POST", "/v1/verify", { body: { ...body, min_confirmations: 0 }, key })).j.ok, true);
});
test("routing: unknown API route is JSON 404, OPTIONS is 204, HTML 404 for browsers", async () => {
  const key = await newKey(plain);
  const r = await call(plain, "GET", "/v1/nope", { key }); assert.equal(r.s, 404); assert.equal(r.j.code, "NOT_FOUND");
  const o = await W.fetch(new Request("https://api.test/v1/verify", { method: "OPTIONS" }), plain); assert.equal(o.status, 204);
  const h = await W.fetch(new Request("https://api.test/nope", { headers: { accept: "text/html" } }), plain);
  assert.equal(h.status, 404); assert.match(await h.text(), /Page not found/); assert.match(h.headers.get("content-security-policy"), /frame-ancestors 'none'/);
  const unauth = await call(plain, "POST", "/v1/verify", { body }); assert.equal(unauth.s, 401); assert.equal(unauth.j.code, "UNAUTHORIZED");
});

test("v0.3: /v1/chains lists the registry; token, bridged and RPC_<CHAIN> handling on /v1/verify", async () => {
  const c = await call(plain, "GET", "/v1/chains");
  assert.equal(c.s, 200); assert.equal(c.j.ok, true);
  const keys = c.j.chains.map(x => x.key);
  for (const k of ["ethereum", "base", "arbitrum", "solana", "tron", "bitcoin", "base-sepolia"]) assert.ok(keys.includes(k), k);
  assert.ok(Array.isArray(c.j.not_supported));
  const key = await newKey(plain);
  const br = await call(plain, "POST", "/v1/verify", { body: { chain: "bnb", token: "USDT", tx: TX, to: SELLER, min_amount: "1" }, key });
  assert.equal(br.s, 400); assert.equal(br.j.code, "BRIDGED_TOKEN");
  const bt = await call(plain, "POST", "/v1/verify", { body: { chain: "base", token: "NOPE", tx: TX, to: SELLER, min_amount: "1" }, key });
  assert.equal(bt.s, 400); assert.equal(bt.j.code, "BAD_TOKEN");
  // RPC_BASE override is tried first
  const seen = []; const prev = globalThis.fetch;
  globalThis.fetch = async (u, o) => { seen.push(String(u)); return prev(u, o); };
  try {
    const env = { ...mkEnv(), RPC_BASE: "https://private.example/rpc" };
    const k2 = await newKey(env);
    const ok = await call(env, "POST", "/v1/verify", { body: { ...body, token: "USDC" }, key: k2 });
    assert.equal(ok.j.ok, true); assert.equal(ok.j.token, "USDC");
    assert.equal(seen[0], "https://private.example/rpc");
  } finally { globalThis.fetch = prev; }
});
