// Hosted checkout (cloud/checkout.js): validation, unique amounts, submit -> watch -> paid, reuse, expiry, renewals, public pages.
import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import W from "../worker/index.js";
import { Ledger } from "../cloud/ledger.js";
import { checkoutSpec, uniqueAmount } from "../cloud/checkout.js";
import { CHAINS, TRANSFER_TOPIC, checkVerifyReceipt, publicJwkFrom, toUnits } from "../src/index.js";

const fakeSql = () => { const db = new DatabaseSync(":memory:"); return { exec(q, ...b) { const st = db.prepare(q); const rows = /^\s*select/i.test(q) ? st.all(...b) : (st.run(...b), []); return { toArray: () => rows.map(r => ({ ...r })) }; } }; };
const fakeCtx = () => { let alarm = null; return { storage: { sql: fakeSql(), getAlarm: async () => alarm, setAlarm: async t => { alarm = t; }, deleteAlarm: async () => { alarm = null; } } }; };
const { privateKey } = await crypto.subtle.generateKey({ name: "Ed25519" }, true, ["sign", "verify"]);
const JWK = { ...(await crypto.subtle.exportKey("jwk", privateKey)), kid: "t-1" };
const PUB = publicJwkFrom(JWK, "t-1");

const pad = a => "0x" + a.toLowerCase().slice(2).padStart(64, "0");
const SELLER = "0x2222222222222222222222222222222222222222";
const TX = "0x" + "ab".repeat(32), TX2 = "0x" + "cd".repeat(32);
let paidUnits = 0n;
globalThis.fetch = async (u, o) => {
  const b = JSON.parse(o.body);
  const rc = { transactionHash: b.params?.[0], status: "0x1", blockNumber: "0x64", logs: [{ address: CHAINS.base.usdc, topics: [TRANSFER_TOPIC, pad("0x" + "11".repeat(20)), pad(SELLER)], data: "0x" + paidUnits.toString(16).padStart(64, "0") }] };
  return new Response(JSON.stringify({ jsonrpc: "2.0", id: 1, result: b.method === "eth_blockNumber" ? "0x70" : b.method === "eth_getTransactionReceipt" ? rc : null }));
};
const run = async l => { l.sql.exec("UPDATE watches SET next_check_at = 0 WHERE status = 'watching'"); l.sql.exec("UPDATE deliveries SET next_at = 0 WHERE status = 'pending'"); await l.alarm(); };
const base = (o = {}) => ({ title: "Pro plan", amount: "29", options: [{ chain: "base", token: "USDC", to: SELLER }], ...o });
const HANDLE = "a1b2c3d4e5f6";

test("checkoutSpec validation and unique amounts", () => {
  for (const [b, code] of [[{ ...base(), title: "" }, "BAD_TITLE"], [{ ...base(), amount: "0" }, "BAD_AMOUNT"], [{ ...base(), options: [] }, "BAD_OPTIONS"],
    [{ ...base(), options: [{ chain: "nope", to: SELLER }] }, "BAD_CHAIN"], [{ ...base(), options: [{ chain: "base", to: "x" }] }, "BAD_TO"],
    [{ ...base(), options: [{ chain: "bnb", token: "USDT", to: SELLER }] }, "BRIDGED_TOKEN"], [{ ...base(), success_url: "http://x.com" }, "BAD_URL"],
    [{ ...base(), renew_every_days: 0 }, "BAD_RENEWAL"], [{ ...base(), metadata: { x: "y".repeat(2000) } }, "BAD_METADATA"], [{ ...base(), amount: "1.0000001" }, "BAD_AMOUNT"]]) {
    assert.equal(checkoutSpec(b).error?.[0], code, code);
  }
  const s = checkoutSpec(base({ options: [{ chain: "base", token: "USDC", to: SELLER }, { chain: "solana", token: "USDC", to: "89TxiSrr9x71DhxyBNPbtuUc59tL1gotBYcGSopA1uc1" }, { chain: "bitcoin", to: "bc1qar0srrr7xfkvy5l643lydnw9re59gtzzwf5mdq" }] })).spec;
  const [b, sol, btc] = s.options;
  assert.ok(Number(b.amount) > 29 && Number(b.amount) < 29.001, b.amount); assert.match(b.amount, /^29\.\d{1,6}$/); assert.equal(b.detect, true);
  assert.equal(sol.amount, "29"); assert.equal(sol.detect, false);
  assert.equal(btc.amount, "29"); assert.equal(btc.detect, false);
  assert.equal(checkoutSpec(base({ unique_amount: false })).spec.options[0].amount, "29");
  assert.equal(uniqueAmount("10", 18, "evm", false, 7), "10.000007");          // DAI: micro-units
  assert.equal(uniqueAmount("1", 18, "evm", true, 5), "1.000000005");          // native coin: nano-units
});

test("submit -> watch -> paid: claim, signed receipt, checkout.paid; reuse refused; submit cap", async () => {
  const l = new Ledger(fakeCtx(), { RECEIPT_SIGNING_JWK: JSON.stringify(JWK) });
  const C = l.hooks.checkouts;
  const { checkout } = await C.create(checkoutSpec(base({ order_id: "inv-1" })).spec, { origin: "https://api.test", limit: 25, handle: HANDLE });
  assert.match(checkout.id, /^chk_a1b2c3d4e5f6[0-9a-f]{16}$/); assert.equal(checkout.url, `https://api.test/pay/${checkout.id}`);
  const amt = checkout.options[0].amount; paidUnits = toUnits(amt, 6);
  assert.equal((await C.submit(checkout.id, { option: 9, tx: TX }, 25)).error[0], "BAD_OPTION");
  const s = await C.submit(checkout.id, { option: 0, tx: TX.toUpperCase().replace("0X", "0x") }, 25);
  assert.equal(s.checkout.status, "pending"); assert.equal(s.billable, true);
  assert.equal((await C.submit(checkout.id, { option: 0, tx: TX2 }, 25)).error[0], "PENDING");
  await run(l);
  const paid = C.get(checkout.id);
  assert.equal(paid.status, "paid"); assert.equal(paid.tx, TX); assert.ok(paid.receipt_url.endsWith("/receipt"));
  assert.equal((await checkVerifyReceipt(paid.receipt, { keys: [PUB], orderId: "inv-1", requireOk: true })).valid, true);
  assert.equal(l.get("base", TX).order_id, "inv-1");
  assert.deepEqual(l.hooks.listEvents(10).map(e => e.type).reverse(), ["payment.confirmed", "checkout.paid"]);
  // the same transaction cannot pay another checkout
  const other = (await C.create(checkoutSpec(base({ unique_amount: false })).spec, { origin: "https://api.test", limit: 25, handle: HANDLE })).checkout;
  assert.equal((await C.submit(other.id, { option: 0, tx: TX }, 25)).error[0], "ALREADY_CLAIMED");
  // an underpayment reopens the checkout so the buyer can pay again
  paidUnits = 1n;
  await C.submit(other.id, { option: 0, tx: TX2 }, 25); await run(l);
  const re = C.get(other.id); assert.equal(re.status, "open"); assert.equal(re.last_error, "UNDERPAID");
  // at most 10 submissions per checkout
  for (let i = 0; i < 12; i++) await C.submit(other.id, { option: 9, tx: TX2 }, 25);
  assert.equal((await C.submit(other.id, { option: 0, tx: TX2 }, 25)).error[0], "TOO_MANY_ATTEMPTS");
  // public view hides private fields
  const pub = C.get(other.id, { pub: true }); assert.ok(!("order_id" in pub) && !("metadata" in pub) && !("submits" in pub));
});

test("expiry and renewals via the alarm", async () => {
  const l = new Ledger(fakeCtx(), { RECEIPT_SIGNING_JWK: JSON.stringify(JWK) });
  const C = l.hooks.checkouts;
  const e = (await C.create(checkoutSpec(base()).spec, { origin: "https://api.test", limit: 25, handle: HANDLE })).checkout;
  l.sql.exec("UPDATE checkouts SET expires_at = 0 WHERE id = ?", e.id); await run(l);
  assert.equal(C.get(e.id).status, "expired"); assert.equal(l.hooks.listEvents(1)[0].type, "checkout.expired");

  const r = (await C.create(checkoutSpec(base({ renew_every_days: 30, customer_ref: "cust-9", unique_amount: false })).spec, { origin: "https://api.test", limit: 25, handle: HANDLE })).checkout;
  paidUnits = 29_000000n; await C.submit(r.id, { option: 0, tx: "0x" + "ef".repeat(32) }, 25); await run(l);
  const p = C.get(r.id); assert.equal(p.status, "paid");
  assert.ok(Math.abs(Date.parse(p.renew_at) - (Date.now() + 27 * 86400e3)) < 60e3, "renewal created 3 days before due");
  l.sql.exec("UPDATE checkouts SET renew_at = 0 WHERE id = ?", r.id); await run(l);
  const due = l.hooks.listEvents(5).find(x => x.type === "checkout.renewal_due");
  assert.equal(due.data.previous_checkout_id, r.id); assert.equal(due.data.customer_ref, "cust-9");
  const next = C.get(due.data.checkout.id); assert.equal(next.status, "open"); assert.equal(next.renewal_of, r.id); assert.ok(next.id.startsWith("chk_" + HANDLE));
  assert.equal(C.get(r.id).renewed_by, next.id);
  const s2 = await C.stopRenewal(r.id); assert.equal(s2.checkout.renew_at, null);
});

// ---- API and public pages ----
const fakeNs = env => { const inst = new Map(); return { idFromName: n => n, get: id => { if (!inst.has(id)) inst.set(id, new Ledger(fakeCtx(), env)); const l = inst.get(id); return { fetch: (u, o) => l.fetch(new Request(u, o)), _l: l }; } }; };
async function call(env, method, path, { body, key } = {}) {
  const h = { "content-type": "application/json", "cf-connecting-ip": "4.4.4." + Math.floor(Math.random() * 250), accept: "application/json" }; if (key) h.authorization = "Bearer " + key;
  const r = await W.fetch(new Request("https://api.test" + path, { method, headers: h, body: body ? JSON.stringify(body) : undefined }), env);
  const t = await r.text(); let j; try { j = JSON.parse(t); } catch { j = t; } return { s: r.status, j, h: r.headers };
}

test("API: create, public page/data/submit/receipt, billing once, widget, private fields hidden", async () => {
  const store = new Map(); const env = { KV: { get: async k => store.get(k) ?? null, put: async (k, v) => store.set(k, v) }, RECEIPT_SIGNING_JWK: JSON.stringify(JWK) }; env.LEDGER = fakeNs(env);
  const key = (await call(env, "POST", "/v1/keys")).j.api_key;
  assert.equal((await call(env, "POST", "/v1/checkouts", { body: { title: "x" }, key })).j.code, "BAD_AMOUNT");
  const c = await call(env, "POST", "/v1/checkouts", { body: base({ order_id: "inv-7", metadata: { plan: "pro" } }), key });
  assert.equal(c.s, 201); const id = c.j.checkout.id;
  assert.equal(c.j.checkout.order_id, "inv-7");
  const page = await call(env, "GET", `/pay/${id}`);
  assert.equal(page.s, 200); assert.match(page.j, /noindex/); assert.match(page.h.get("content-security-policy"), /script-src 'self';/);
  const data = await call(env, "GET", `/pay/${id}/data`);
  assert.equal(data.j.checkout.title, "Pro plan"); assert.ok(!("order_id" in data.j.checkout) && !("metadata" in data.j.checkout));
  assert.equal(data.j.checkout.options[0].payment_uri.startsWith("ethereum:"), true);
  assert.equal((await call(env, "GET", `/pay/chk_${"0".repeat(28)}/data`)).s, 404);
  assert.equal((await call(env, "GET", `/pay/${id}/receipt`)).s, 200);
  paidUnits = toUnits(data.j.checkout.options[0].amount, 6);
  const sub = await call(env, "POST", `/pay/${id}/submit`, { body: { option: 0, tx: TX } });
  assert.equal(sub.s, 200); assert.equal(sub.j.checkout.status, "pending");
  assert.equal((await call(env, "POST", `/pay/${id}/submit`, { body: { option: 0, tx: TX } })).j.code, "PENDING");
  assert.equal((await call(env, "GET", "/v1/usage", { key })).j.free_used, 1, "one verification per accepted submission");
  // drive the merchant's Durable Object alarm, then the checkout is paid
  const acctId = await env.KV.get("poc:handle:" + id.slice(4, 16));
  await run(env.LEDGER.get("acct:" + acctId)._l);
  const after = await call(env, "GET", `/v1/checkouts/${id}`, { key });
  assert.equal(after.j.checkout.status, "paid");
  const rc = await call(env, "GET", `/pay/${id}/receipt`);
  assert.match(rc.j, /Payment receipt/); assert.match(rc.j, new RegExp(TX)); assert.equal(rc.h.get("cache-control"), "no-store");
  assert.equal((await call(env, "GET", "/v1/checkouts?status=paid", { key })).j.checkouts.length, 1);
  assert.equal((await call(env, "POST", `/v1/checkouts/${id}/cancel`, { key })).j.code, "BAD_STATE");
  const w = await call(env, "GET", "/widget.js"); assert.equal(w.s, 302); assert.match(w.h.get("location"), /^\/assets\/widget\.[0-9a-f]{10}\.js$/);
  assert.equal((await call(env, "GET", "/v1/checkouts")).s, 401);
});
