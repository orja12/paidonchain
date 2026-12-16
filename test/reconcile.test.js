// Reconciliation ledger, month close, valuation (no invented rates) and accounting exports.
import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import W from "../worker/index.js";
import { Ledger } from "../cloud/ledger.js";
import { mulDecimal, valuation, parseRates, periodRange, toCsv } from "../cloud/reconcile.js";
import { PLANS } from "../cloud/plans.js";

const fakeSql = () => { const db = new DatabaseSync(":memory:"); return { exec(q, ...b) { const st = db.prepare(q); const rows = /^\s*select/i.test(q) ? st.all(...b) : (st.run(...b), []); return { toArray: () => rows.map(r => ({ ...r })) }; } }; };
const fakeCtx = () => { let alarm = null; return { storage: { sql: fakeSql(), getAlarm: async () => alarm, setAlarm: async t => { alarm = t; }, deleteAlarm: async () => { alarm = null; } } }; };
const { privateKey } = await crypto.subtle.generateKey({ name: "Ed25519" }, true, ["sign", "verify"]);
const ENV = { RECEIPT_SIGNING_JWK: JSON.stringify({ ...(await crypto.subtle.exportKey("jwk", privateKey)), kid: "t-1" }) };
const SHOP = "0x" + "5a".repeat(20), BUYER = "0x" + "b1".repeat(20);
const txh = n => "0x" + n.toString(16).padStart(64, "0");
const T0 = Date.UTC(2026, 10, 3, 12);   // 2026-11-03
const NOW = Date.UTC(2026, 11, 10);

test("helpers: exact decimal math, periods, rates require a source and a time, CSV injection guard", () => {
  assert.equal(mulDecimal("19.5", "10.9731", 8), "213.97545"); assert.equal(mulDecimal("0.000001", "0.5", 6), "0.000001", "half up");
  assert.deepEqual(periodRange("2026-11", NOW), [Date.UTC(2026, 10, 1), Date.UTC(2026, 11, 1)]);
  assert.equal(periodRange("2027-01", NOW), null); assert.equal(periodRange("2026-13", NOW), null);
  const p = new URLSearchParams("rate.ETH=3120.5&rate.usdc=10.95");
  assert.equal(parseRates(p, "USD").error[0], "BAD_RATE", "a rate needs its source");
  p.set("rate_source", "Norges Bank"); assert.equal(parseRates(p, "USD").error[0], "BAD_RATE", "and its time");
  p.set("rate_as_of", "2026-11-30T15:00:00Z");
  assert.deepEqual(parseRates(p, "NOK").rates, { ETH: "3120.5", USDC: "10.95" });
  assert.equal(parseRates(new URLSearchParams("rate.ETH=0"), "USD").error[0], "BAD_RATE");
  assert.deepEqual(valuation("USDC", "19", T0, { currency: "USD" }), { value: "19", value_currency: "USD", price_source: "face_value", price_as_of: new Date(T0).toISOString() });
  assert.equal(valuation("EURC", "19", T0, { currency: "USD" }).value, null, "EURC in USD needs a rate");
  assert.equal(valuation("ETH", "1", T0, { currency: "USD" }).value, null, "native coins are never valued without a rate");
  assert.deepEqual(valuation("ETH", "0.5", T0, { currency: "USD", rates: { ETH: "3120.5" }, source: "Kraken close", as_of: "2026-11-03T00:00:00.000Z" }),
    { value: "1560.25", value_currency: "USD", price_source: "Kraken close", price_as_of: "2026-11-03T00:00:00.000Z" });
  assert.equal(toCsv(["a"], [["=HYPERLINK(1)"], ["x,y"], ['q"']]), 'a\r\n\'=HYPERLINK(1)\r\n"x,y"\r\n"q"""\r\n');
});

function seed(l) {
  const claim = (tx, order, paid, min, { token = "USDC", at = T0, finality = null } = {}) => {
    l.claim({ chain: "base", tx, order_id: order, result: { ok: true, paid, token, decimals: token === "ETH" ? 18 : 6, from: BUYER, senders: [BUYER] }, receipt: { payload: { to: SHOP, min_amount: min, paid, token } } });
    l.sql.exec("UPDATE claims SET claimed_at = ? WHERE tx = ?", at, tx);
    if (finality) l.sql.exec("UPDATE claims SET finality = ? WHERE tx = ?", finality, tx);
  };
  claim(txh(1), "order-1", "19", "19");
  claim(txh(2), "chk_0123456789ab0123456789abcdef", "25.5", "25");          // overpaid by 0.5
  claim(txh(3), "meter:agent-1", "100", "0.000001");                        // meter: no required amount
  claim(txh(4), "order-4", "0.5", "0.5", { token: "ETH" });                 // native: unvalued without a rate
  claim(txh(5), "order-5", "7", "7", { finality: "reverted" });             // reorganized away
  claim(txh(6), "order-6", "9", "9", { at: Date.UTC(2026, 9, 30) });        // previous month
  l.sql.exec(`INSERT INTO watches (id, chain, tx, spec, status, phase, created_at, expires_at, next_check_at, last_result) VALUES ('wat_1', 'base', ?, ?, 'underpaid', 'done', ?, ?, 0, ?)`,
    txh(7), JSON.stringify({ minAmount: "50", orderId: "order-7", to: SHOP }), T0 + 1000, T0 + 2000, JSON.stringify({ ok: false, code: "UNDERPAID", paid: "49.5", token: "USDC", decimals: 6 }));
  l.sql.exec(`INSERT INTO transfers (id, address_id, chain, address, tx, token, amount, decimals, sender, status, reason, detected_at, updated_at, result) VALUES ('trf_00000000000000000001', 'adr_x', 'base', ?, ?, 'USDC', '3.25', 6, ?, 'unmatched', 'NO_MATCH', ?, ?, ?)`,
    SHOP, txh(8), BUYER, T0 + 3000, T0 + 3000, JSON.stringify({ ok: true, paid: "3.25", token: "USDC", decimals: 6, from: BUYER, senders: [BUYER] }));
}

test("month close: matched, overpaid, underpaid, unmatched and reverted, with totals per token", () => {
  const l = new Ledger(fakeCtx(), ENV); seed(l);
  const r = l.reconcile.report("2026-11", { now: NOW });
  assert.equal(r.closed, true);
  assert.deepEqual(r.counts, { matched: 3, overpaid: 1, underpaid: 1, unmatched: 1, reverted: 1 });
  const usdc = r.totals.find(t => t.token === "USDC");
  assert.equal(usdc.received, "197.25"); assert.equal(usdc.matched, "144.5"); assert.equal(usdc.underpaid, "49.5"); assert.equal(usdc.unmatched, "3.25");
  assert.equal(usdc.overpaid_excess, "0.5"); assert.equal(usdc.reverted, "7");
  const by = tx => r.entries.find(e => e.tx === tx);
  assert.equal(by(txh(2)).status, "overpaid"); assert.equal(by(txh(2)).difference, "0.5"); assert.equal(by(txh(2)).kind, "checkout");
  assert.equal(by(txh(3)).kind, "meter"); assert.equal(by(txh(3)).required, null); assert.equal(by(txh(3)).status, "matched");
  assert.equal(by(txh(7)).difference, "-0.5"); assert.equal(by(txh(8)).transfer_id, "trf_00000000000000000001");
  assert.equal(by(txh(4)).value, null); assert.equal(by(txh(1)).price_source, "face_value");
  assert.ok(!by(txh(6)), "other months are excluded");
  assert.equal(l.reconcile.report("2026-12", { now: NOW }).closed, false);
});

test("exports: generic CSV keeps every row; Xero, QuickBooks and Fiken get valued rows only", () => {
  const l = new Ledger(fakeCtx(), ENV); seed(l);
  const g = l.reconcile.exportCsv("2026-11", "csv", { currency: "USD" }, { now: NOW });
  const lines = g.csv.trim().split("\r\n");
  assert.equal(lines.length, 1 + 7); assert.match(lines[0], /^received_at,chain,tx/); assert.equal(g.skipped, 0);
  assert.match(g.csv, /basescan\.org\/tx\/0x0+1/);
  const x = l.reconcile.exportCsv("2026-11", "xero", { currency: "USD" }, { now: NOW });
  assert.equal(x.rows, 5, "USDC rows at face value; ETH (no rate) skipped; reverted excluded"); assert.equal(x.skipped, 1);
  assert.match(x.csv, /^\*Date,\*Amount,Payee,Description,Reference\r\n03\/11\/2026,19\.00,/);
  const q = l.reconcile.exportCsv("2026-11", "quickbooks", { currency: "USD", rates: { ETH: "3000" }, source: "Kraken close", as_of: "2026-11-03T00:00:00Z" }, { now: NOW });
  assert.equal(q.rows, 6); assert.equal(q.skipped, 0); assert.match(q.csv, /11\/03\/2026,[^\r]*,1500\.00/);
  const f = l.reconcile.exportCsv("2026-11", "fiken", { currency: "NOK", rates: { USDC: "10.95" }, source: "Norges Bank", as_of: "2026-11-03T14:00:00Z" }, { now: NOW });
  assert.match(f.csv, /^Dato;Beskrivelse;Beløp\r\n03\.11\.2026;[^;]*;208,05\r\n/, "19 USDC x 10.95 NOK, decimal comma");
  assert.equal(f.skipped, 1, "ETH has no NOK rate");
  assert.equal(l.reconcile.exportCsv("2026-11", "sie", {}, { now: NOW }).error[0], "BAD_FORMAT");
});

test("API: reconciliation, exports (accounting formats on Business), manual match of an unmatched transfer", async () => {
  const inst = new Map(), store = new Map();
  const env = { KV: { get: async k => store.get(k) ?? null, put: async (k, v) => store.set(k, v), delete: async k => store.delete(k) }, ...ENV };
  env.LEDGER = { idFromName: n => n, get: id => { if (!inst.has(id)) inst.set(id, new Ledger(fakeCtx(), env)); const x = inst.get(id); return { fetch: (u, o) => x.fetch(new Request(u, o)) }; } };
  let key;
  const call = async (method, path, body) => { const r = await W.fetch(new Request("https://paidonchain.dev" + path, { method, headers: { "cf-connecting-ip": "6.1.1.1", "content-type": "application/json", ...(key ? { authorization: "Bearer " + key } : {}) }, body: body ? JSON.stringify(body) : undefined }), env); return { s: r.status, h: r.headers, t: await r.text() }; };
  key = JSON.parse((await call("POST", "/v1/keys")).t).api_key;
  await call("GET", "/v1/account");
  const l = [...inst.values()].at(-1);
  seed(l);
  let r = await call("GET", "/v1/reconciliation?period=2026-11");
  let j = JSON.parse(r.t);
  assert.equal(r.s, 200); assert.equal(j.counts.unmatched, 1); assert.equal(j.statement_url, "https://paidonchain.dev/v1/statements/2026-11");
  assert.equal(JSON.parse((await call("GET", "/v1/reconciliation?period=2026-1")).t).code, "BAD_PERIOD");
  assert.equal(JSON.parse((await call("GET", "/v1/reconciliation?period=2026-11&currency=dollars")).t).code, "BAD_CURRENCY");
  assert.equal(JSON.parse((await call("GET", "/v1/reconciliation?period=2026-11&rate.ETH=3000")).t).code, "BAD_RATE");
  r = await call("GET", "/v1/exports?period=2026-11");
  assert.equal(r.s, 200); assert.match(r.h.get("content-type"), /text\/csv/); assert.match(r.h.get("content-disposition"), /paidonchain-2026-11-csv\.csv/); assert.equal(r.h.get("x-export-rows"), "7");
  assert.equal(JSON.parse((await call("GET", "/v1/exports?period=2026-11&format=xero")).t).code, "PLAN_REQUIRED", "Free plan");
  assert.equal(PLANS.business.accountingExports, true);
  l.sql.exec("UPDATE account SET plan = 'business'");   // as Billing would after a paid Business quote
  l.hooks.billing.state = () => ({ plan: "business" });
  r = await call("GET", "/v1/exports?period=2026-11&format=xero");
  assert.equal(r.s, 200); assert.equal(r.h.get("x-export-skipped"), "1");
  assert.equal(JSON.parse((await call("GET", "/v1/exports?period=2026-11&format=pdf")).t).code, "BAD_FORMAT");
  // month close: bind the unmatched transfer to an order
  r = await call("POST", "/v1/transfers/trf_00000000000000000001/match", { order_id: "invoice-88" });
  j = JSON.parse(r.t);
  assert.equal(r.s, 200); assert.deepEqual(j.transfer.match, { kind: "manual", ref: "invoice-88" }); assert.equal(l.get("base", txh(8)).order_id, "invoice-88");
  assert.equal((await call("POST", "/v1/transfers/trf_00000000000000000001/match", { order_id: "x" })).s, 409, "no longer unmatched");
  assert.equal((await call("POST", "/v1/transfers/trf_00000000000000000009/match", { order_id: "x" })).s, 404);
  j = JSON.parse((await call("GET", "/v1/reconciliation?period=2026-12")).t);
  assert.equal(j.counts.matched, 1, "the manual match is a claim made now (December)");
});
