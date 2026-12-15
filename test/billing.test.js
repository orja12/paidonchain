// Plan billing lifecycle (cloud/billing.js) end to end through the Worker, with a controllable clock:
// closed flag, upgrade, pay, Pro limits, renewal link, grace, aligned renewal, downgrade, re-subscribe, cancel,
// forged metadata, Business quotes.
import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import W from "../worker/index.js";
import { Ledger } from "../cloud/ledger.js";
import { billingConfig } from "../cloud/billing.js";
import { CHAINS, TRANSFER_TOPIC, toUnits } from "../src/index.js";

const realNow = Date.now; let offset = 0; Date.now = () => realNow() + offset;
const DAY = 86400e3;
const fakeSql = () => { const db = new DatabaseSync(":memory:"); return { exec(q, ...b) { const st = db.prepare(q); const rows = /^\s*select/i.test(q) ? st.all(...b) : (st.run(...b), []); return { toArray: () => rows.map(r => ({ ...r })) }; } }; };
const pad = a => "0x" + a.toLowerCase().slice(2).padStart(64, "0");
const PAYOUT = "0x" + "be".repeat(20);
const USDC_SEPOLIA = CHAINS["base-sepolia"].tokens.USDC.address;
const chainTx = new Map();   // tx -> { to, units, token }
globalThis.fetch = async (_u, o) => {
  const b = JSON.parse(o.body), t = chainTx.get(b.params?.[0]);
  const rc = t && { transactionHash: b.params[0], status: "0x1", blockNumber: "0x64", logs: [{ address: t.token, topics: [TRANSFER_TOPIC, pad("0x" + "11".repeat(20)), pad(t.to)], data: "0x" + t.units.toString(16).padStart(64, "0") }] };
  return new Response(JSON.stringify({ jsonrpc: "2.0", id: 1, result: b.method === "eth_blockNumber" ? "0x80" : b.method === "eth_getTransactionReceipt" ? (rc || null) : null }));
};
let txn = 0;
const pay = (to, amount, token = USDC_SEPOLIA) => { const tx = "0x" + (++txn).toString(16).padStart(64, "0"); chainTx.set(tx, { to, units: toUnits(amount, 6), token }); return tx; };

function mkEnv(extra = {}) {
  const store = new Map(), inst = new Map();
  const env = { KV: { get: async k => store.get(k) ?? null, put: async (k, v) => store.set(k, v), delete: async k => store.delete(k) }, ...extra };
  env.LEDGER = { idFromName: n => n, get: id => { if (!inst.has(id)) inst.set(id, new Ledger({ storage: { sql: fakeSql(), getAlarm: async () => null, setAlarm: async () => {}, deleteAlarm: async () => {} } }, env)); const l = inst.get(id); return { fetch: (u, op) => l.fetch(new Request(u, op)), _l: l }; } };
  env.alarms = async () => { for (let i = 0; i < 3; i++) for (const l of inst.values()) await l.alarm(); };
  return env;
}
async function call(env, method, path, { body, key, headers = {} } = {}) {
  const h = { "content-type": "application/json", "cf-connecting-ip": "7.1.1." + Math.floor(Math.random() * 250), ...headers }; if (key) h.authorization = "Bearer " + key;
  const r = await W.fetch(new Request("https://api.test" + path, { method, headers: h, body: body ? JSON.stringify(body) : undefined }), env);
  return { s: r.status, j: await r.json().catch(() => null) };
}
const OPEN = { BILLING_ENABLED: "true", BILLING_TESTNET: "true", BILLING_PAY_TO_EVM: PAYOUT };
async function payCheckout(env, ck) {
  const o = ck.options[0]; const tx = pay(o.to, o.amount, o.token_address);
  const r = await call(env, "POST", `/pay/${ck.id}/submit`, { body: { option: 0, tx } });
  assert.equal(r.s, 200, JSON.stringify(r.j)); await env.alarms();
  return tx;
}
const events = async (env, key, type) => (await call(env, "GET", "/v1/events?limit=200" + (type ? "&type=" + type : ""), { key })).j.events;

test("billingConfig: closed without flag and address; testnet uses Base Sepolia only", () => {
  assert.equal(billingConfig({}).open, false);
  assert.equal(billingConfig({ BILLING_ENABLED: "true" }).open, false, "no payout address -> closed");
  assert.deepEqual(billingConfig(OPEN).options, [{ chain: "base-sepolia", token: "USDC", to: PAYOUT }]);
  const live = billingConfig({ BILLING_ENABLED: "true", BILLING_PAY_TO_EVM: PAYOUT, BILLING_PAY_TO_TRON: "TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6t" });
  assert.ok(live.open && live.options.some(o => o.chain === "base" && o.token === "USDC") && live.options.some(o => o.chain === "tron" && o.token === "USDT"));
});

test("Pro lifecycle: upgrade, pay, limits, renewal link, grace, aligned renewal, downgrade, re-subscribe, cancel", async () => {
  offset = 0;
  const closed = mkEnv();
  const k0 = (await call(closed, "POST", "/v1/keys")).j.api_key;
  assert.equal((await call(closed, "POST", "/v1/billing/upgrade", { body: { plan: "pro" }, key: k0 })).j.code, "BILLING_NOT_OPEN");
  assert.equal((await call(closed, "GET", "/v1/billing", { key: k0 })).j.open, false);

  const env = mkEnv(OPEN);
  const key = (await call(env, "POST", "/v1/keys")).j.api_key;
  const b0 = (await call(env, "GET", "/v1/billing", { key })).j;
  assert.equal(b0.billing.plan, "free"); assert.equal(b0.plans.find(p => p.id === "pro").price_monthly, "29"); assert.equal(b0.plans.find(p => p.id === "pro").purchasable, true);
  assert.equal((await call(env, "POST", "/v1/billing/upgrade", { body: { plan: "business" }, key })).j.code, "BAD_PLAN");

  const up = await call(env, "POST", "/v1/billing/upgrade", { body: { plan: "pro" }, key });
  assert.equal(up.s, 201); const ck = up.j.checkout;
  assert.equal(ck.options.length, 1); assert.equal(ck.options[0].chain, "base-sepolia"); assert.equal(ck.options[0].to, PAYOUT);
  assert.ok(Number(ck.options[0].amount) >= 29 && Number(ck.options[0].amount) < 29.001);
  assert.equal((await call(env, "POST", "/v1/billing/upgrade", { body: {}, key })).j.checkout.id, ck.id, "repeat upgrade returns the open checkout");
  assert.equal((await call(env, "GET", "/v1/billing", { key })).j.billing.pending_checkout.checkout_id, ck.id);

  await payCheckout(env, ck);
  let b = (await call(env, "GET", "/v1/billing", { key })).j.billing;
  assert.equal(b.plan, "pro"); assert.equal(b.status, "active"); assert.equal(b.renews, true); assert.equal(b.pending_checkout, null);
  const paidUntil = Date.parse(b.paid_until);
  assert.ok(Math.abs(paidUntil - (Date.now() + 30 * DAY)) < 60e3);
  assert.equal((await call(env, "GET", "/v1/account", { key })).j.plan.limits.webhook_endpoints, 10, "Pro limits apply");
  assert.equal((await call(env, "GET", "/v1/usage", { key })).j.free_limit, 50000);
  assert.equal((await call(env, "GET", "/v1/usage", { key })).j.free_used, 0, "buying a plan costs no verification");
  assert.equal((await call(env, "POST", "/v1/billing/upgrade", { body: { plan: "pro" }, key })).j.code, "ALREADY_SUBSCRIBED");
  assert.deepEqual((await events(env, key, "billing.plan_activated")).map(e => e.data.plan), ["pro"]);

  // day 27: renewal link
  offset = 27 * DAY + 60e3; await env.alarms();
  const due = (await events(env, key, "billing.renewal_due"))[0];
  assert.ok(due, "renewal_due sent"); assert.match(due.data.url, /\/pay\/chk_/); assert.equal(due.data.due_at, new Date(paidUntil).toISOString());
  b = (await call(env, "GET", "/v1/billing", { key })).j.billing;
  assert.equal(b.pending_checkout.kind, "renewal");

  // day 30 + 1h: grace starts; still Pro
  offset = 30 * DAY + 3600e3; await env.alarms();
  b = (await call(env, "GET", "/v1/billing", { key })).j.billing;
  assert.equal(b.status, "grace"); assert.equal(b.plan, "pro");
  assert.equal((await events(env, key, "billing.grace_started")).length, 1);

  // pay the renewal during grace: the next period runs from the old due date
  const renewal = (await call(env, "GET", `/pay/${b.pending_checkout.checkout_id}/data`)).j.checkout;
  await payCheckout(env, renewal);
  b = (await call(env, "GET", "/v1/billing", { key })).j.billing;
  assert.equal(b.status, "active"); assert.equal(Date.parse(b.paid_until), paidUntil + 30 * DAY, "aligned to the original due date");
  assert.equal((await events(env, key, "billing.plan_activated"))[0].data.renewed, true);

  // the next renewal link arrives 3 days before the new due date (day 57), even though the last one was paid on day 30+
  offset = 57 * DAY + 60e3; await env.alarms();
  const dues = await events(env, key, "billing.renewal_due");
  assert.equal(dues.length, 2, "renewal link scheduled from the customer's due date, not the payment time");
  assert.equal(dues[0].data.due_at, new Date(paidUntil + 30 * DAY).toISOString());
  // not paid: grace at day 60, Free after day 63
  offset = 63 * DAY + 3600e3; await env.alarms();
  b = (await call(env, "GET", "/v1/billing", { key })).j.billing;
  assert.equal(b.status, "lapsed"); assert.equal(b.plan, "free");
  assert.equal((await events(env, key, "billing.downgraded")).length, 1);
  assert.equal((await call(env, "GET", "/v1/account", { key })).j.plan.limits.webhook_endpoints, 3, "back to Free limits");

  // paying the still-open renewal link after the downgrade starts a new 30-day period
  const late = (await call(env, "GET", `/pay/${b.pending_checkout.checkout_id}/data`)).j.checkout;
  assert.equal(late.status, "open");
  await payCheckout(env, late);
  b = (await call(env, "GET", "/v1/billing", { key })).j.billing;
  assert.equal(b.status, "active"); assert.ok(Math.abs(Date.parse(b.paid_until) - (Date.now() + 30 * DAY)) < 60e3, "new period from now");

  // cancel: stays Pro until paid_until, no more renewal links, then Free
  const c = await call(env, "POST", "/v1/billing/cancel", { key });
  assert.equal(c.j.billing.renews, false); assert.equal(c.j.billing.plan, "pro");
  // resume during the paid period: a new checkout extends from the current end date and turns renewals back on
  const endBefore = Date.parse(c.j.billing.paid_until);
  const resume = await call(env, "POST", "/v1/billing/upgrade", { body: { plan: "pro" }, key });
  assert.equal(resume.s, 201, "a cancelled plan can be resumed");
  await payCheckout(env, resume.j.checkout);
  let rb = (await call(env, "GET", "/v1/billing", { key })).j.billing;
  assert.equal(Date.parse(rb.paid_until), endBefore + 30 * DAY, "resume adds 30 days to the current end, no days lost"); assert.equal(rb.renews, true);
  // and cancel again for the rest of the test
  await call(env, "POST", "/v1/billing/cancel", { key });
  const before = (await events(env, key, "billing.renewal_due")).length;
  offset += 80 * DAY; await env.alarms();
  assert.equal((await events(env, key, "billing.renewal_due")).length, before, "no renewal after cancel");
  assert.equal((await call(env, "GET", "/v1/billing", { key })).j.billing.plan, "free");
  offset = 0;
});

test("a merchant cannot grant itself a plan with checkout metadata", async () => {
  offset = 0;
  const env = mkEnv(OPEN);
  const key = (await call(env, "POST", "/v1/keys")).j.api_key;
  // worst case: the merchant knows its own internal account id (the SHA-256 of its first key)
  const aid = [...new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(key)))].map(b => b.toString(16).padStart(2, "0")).join("");
  assert.ok(env.LEDGER.get("acct:" + aid)._l, "the id is right");
  const ck = (await call(env, "POST", "/v1/checkouts", { key, body: { title: "x", amount: "1", options: [{ chain: "base-sepolia", token: "USDC", to: PAYOUT }], metadata: { billing: { aid, plan: "business", period_days: 366 } }, renew_every_days: 30 } })).j.checkout;
  await payCheckout(env, ck);
  assert.equal((await call(env, "GET", `/v1/checkouts/${ck.id}`, { key })).j.checkout.status, "paid");
  assert.equal((await call(env, "GET", "/v1/billing", { key })).j.billing.plan, "free");
});

test("Business quotes: operator-only, provisioned by account reference", async () => {
  offset = 0;
  const env = mkEnv({ ...OPEN, ADMIN_TOKEN: "t".repeat(40) });
  const key = (await call(env, "POST", "/v1/keys")).j.api_key;
  const ref = (await call(env, "GET", "/v1/account", { key })).j.account_ref;
  assert.match(ref, /^[0-9a-f]{12}$/);
  assert.equal((await call(mkEnv(OPEN), "POST", "/admin/billing/quotes", { body: {} })).s, 404, "disabled without ADMIN_TOKEN");
  assert.equal((await call(env, "POST", "/admin/billing/quotes", { body: {}, headers: { authorization: "Bearer wrong" } })).s, 401);
  const adm = { authorization: "Bearer " + "t".repeat(40) };
  assert.equal((await call(env, "POST", "/admin/billing/quotes", { body: { account_ref: "000000000000", amount: "149" }, headers: adm })).j.code, "BAD_ACCOUNT");
  const q = await call(env, "POST", "/admin/billing/quotes", { body: { account_ref: ref, amount: "249", title: "PaidOnChain Business (quote 7)" }, headers: adm });
  assert.equal(q.s, 201); assert.match(q.j.checkout.title, /quote 7/);
  assert.equal((await call(env, "GET", "/v1/billing", { key })).j.billing.pending_checkout.kind, "quote");
  await payCheckout(env, q.j.checkout);
  const b = (await call(env, "GET", "/v1/billing", { key })).j.billing;
  assert.equal(b.plan, "business"); assert.equal(b.status, "active");
  const acc = (await call(env, "GET", "/v1/account", { key })).j;
  assert.equal(acc.plan.limits.webhook_endpoints, 50); assert.equal(acc.plan.limits.verifications_per_month, null, "no monthly cap");
});
