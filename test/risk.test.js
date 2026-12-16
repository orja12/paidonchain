// Risk signals: spoofed tokens, address poisoning, spikes and reused transactions. All are events with
// evidence; none blocks or changes a payment.
import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import W from "../worker/index.js";
import { Ledger } from "../cloud/ledger.js";
import { addressSpec } from "../cloud/addresses.js";
import { normSymbol, imitatesStable, looksLike, decodeSymbol } from "../cloud/risk.js";
import { CHAINS, TRANSFER_TOPIC, toUnits } from "../src/index.js";

const fakeSql = () => { const db = new DatabaseSync(":memory:"); return { exec(q, ...b) { const st = db.prepare(q); const rows = /^\s*select/i.test(q) ? st.all(...b) : (st.run(...b), []); return { toArray: () => rows.map(r => ({ ...r })) }; } }; };
const fakeCtx = () => { let alarm = null; return { storage: { sql: fakeSql(), getAlarm: async () => alarm, setAlarm: async t => { alarm = t; }, deleteAlarm: async () => { alarm = null; } } }; };
const { privateKey } = await crypto.subtle.generateKey({ name: "Ed25519" }, true, ["sign", "verify"]);
const ENV = { RECEIPT_SIGNING_JWK: JSON.stringify({ ...(await crypto.subtle.exportKey("jwk", privateKey)), kid: "t-1" }) };
const pad = a => "0x" + a.toLowerCase().slice(2).padStart(64, "0");
const hex = n => "0x" + n.toString(16);
const abiString = s => { const b = Buffer.from(s); return "0x" + (32).toString(16).padStart(64, "0") + b.length.toString(16).padStart(64, "0") + b.toString("hex").padEnd(64, "0"); };
const USDC = CHAINS.base.usdc.toLowerCase(), FAKE = "0x" + "fa".repeat(20), BRIDGED = Object.values(CHAINS.base.tokens).find(t => t.kind === "bridged")?.address?.toLowerCase();
const SHOP = "0x" + "5a".repeat(20);
const CUSTOMER = "0x1234" + "77".repeat(16) + "abcd", LOOKALIKE = "0x1234" + "00".repeat(16) + "abcd";
const txh = n => "0x" + n.toString(16).padStart(64, "0");

const chain = { head: 1000, logs: [], symbols: { [FAKE]: abiString("USDC"), ...(BRIDGED ? { [BRIDGED]: abiString("USDC.e") } : {}) }, symbolCalls: 0 };
globalThis.fetch = async (u, o) => {
  const b = JSON.parse(o.body), ok = result => new Response(JSON.stringify({ jsonrpc: "2.0", id: 1, result }));
  if (b.method === "eth_blockNumber") return ok(hex(chain.head));
  if (b.method === "eth_getLogs") { const f = b.params[0]; return ok(chain.logs.filter(l => l.block >= Number(f.fromBlock) && l.block <= Number(f.toBlock)).map(l => ({ address: l.token, transactionHash: l.tx, blockNumber: hex(l.block), topics: [TRANSFER_TOPIC, pad(l.from), pad(SHOP)], data: "0x" + l.value.toString(16) }))); }
  if (b.method === "eth_call") { chain.symbolCalls++; return ok(chain.symbols[b.params[0].to] ?? "0x"); }
  if (b.method === "eth_getTransactionReceipt") {
    const ls = chain.logs.filter(l => l.tx === b.params[0]);
    return ok(ls.length ? { transactionHash: b.params[0], status: "0x1", blockNumber: hex(ls[0].block), logs: ls.map(l => ({ address: l.token, topics: [TRANSFER_TOPIC, pad(l.from), pad(SHOP)], data: "0x" + l.value.toString(16).padStart(64, "0") })) } : null);
  }
  if (b.method === "eth_getBlockByNumber") return ok({ number: hex(chain.head), timestamp: "0x1" });
  return ok(null);
};
const tick = async (l, n = 5) => { chain.head += n; l.sql.exec("UPDATE address_scans SET next_scan_at = 0"); l.sql.exec("UPDATE transfers SET next_try_at = 0 WHERE status = 'pending'"); await l.alarm(); };
const events = (l, type) => l.hooks.listEvents(200).filter(e => e.type === type);

test("helpers: symbol normalization, look-alikes, ABI decoding", () => {
  assert.equal(normSymbol("usdc.e"), "USDCE"); assert.equal(normSymbol("UЅDC"), "USDC", "Cyrillic DZE folds to S");
  for (const s of ["USDC", "USDC.e", "U S D C", "USDT0", "UЅDT", "PYUSD", "EURC"]) assert.equal(imitatesStable(s), true, s);
  for (const s of ["WETH", "UNI", "", null, "AAVE"]) assert.equal(imitatesStable(s), false, String(s));
  assert.equal(looksLike(CUSTOMER, LOOKALIKE), true); assert.equal(looksLike(CUSTOMER, CUSTOMER), false); assert.equal(looksLike(CUSTOMER, "0x" + "12".repeat(20)), false);
  assert.equal(decodeSymbol(abiString("USDC")), "USDC");
  assert.equal(decodeSymbol("0x" + Buffer.from("MKR").toString("hex").padEnd(64, "0")), "MKR", "bytes32 symbols");
  assert.equal(decodeSymbol("0x"), null);
});

test("spoofed token and address poisoning are reported with evidence; neither becomes a payment", async () => {
  const l = new Ledger(fakeCtx(), ENV);
  await l.addresses.add(addressSpec({ chain: "base", address: SHOP }).spec, { issuer: "https://paidonchain.dev" });
  await tick(l, 0);
  // a real customer paid before (their address is a counterparty now)
  l.claim({ chain: "base", tx: txh(1), order_id: "o-1", result: { ok: true, senders: [CUSTOMER] } });
  chain.logs.push({ tx: txh(2), token: FAKE, from: "0x" + "99".repeat(20), value: toUnits("500", 6), block: 1002 });   // fake "USDC"
  chain.logs.push({ tx: txh(3), token: USDC, from: LOOKALIKE, value: 0n, block: 1003 });                             // zero-value look-alike
  if (BRIDGED) chain.logs.push({ tx: txh(4), token: BRIDGED, from: "0x" + "98".repeat(20), value: 5n, block: 1003 });   // a listed bridged token: not spoofed
  await tick(l);
  const spoof = events(l, "risk.spoofed_token");
  assert.equal(spoof.length, 1); assert.equal(spoof[0].data.contract, FAKE); assert.equal(spoof[0].data.symbol, "USDC");
  assert.deepEqual(spoof[0].data.issuer_contracts, [USDC]); assert.equal(spoof[0].data.non_blocking, true); assert.match(spoof[0].data.evidence, /not the issuer contract/);
  const poison = events(l, "risk.address_poisoning");
  assert.equal(poison.length, 1); assert.equal(poison[0].data.from, LOOKALIKE); assert.equal(poison[0].data.looks_like, CUSTOMER); assert.equal(poison[0].data.raw_amount, "0");
  assert.ok(!l.addresses.transfers().some(t => t.tx === txh(2)), "the fake token is never a payment candidate");
  assert.equal(l.addresses.transfers().find(t => t.tx === txh(3)).status, "ignored", "zero value: NO_TRANSFER");
  // the symbol is looked up once per contract, and each signal is sent once
  const calls = chain.symbolCalls;
  l.sql.exec("UPDATE address_scans SET cursor = 1000"); await tick(l, 0);
  assert.equal(chain.symbolCalls, calls); assert.equal(events(l, "risk.spoofed_token").length, 1); assert.equal(events(l, "risk.address_poisoning").length, 1);
});

test("risk.spike: far more transfers in the last hour than usual, at most once per cooldown", async () => {
  const l = new Ledger(fakeCtx(), ENV);
  const { address } = await l.addresses.add(addressSpec({ chain: "base", address: SHOP }).spec, { issuer: "https://paidonchain.dev" });
  const now = Date.now();
  for (let i = 0; i < 19; i++) l.addresses.candidate({ ...l.sql.exec("SELECT * FROM watched_addresses").toArray()[0] }, txh(100 + i), "USDC", { now: now - 60e3 });
  await l.risk.checkSpikes(now);
  assert.equal(events(l, "risk.spike").length, 0, "below the minimum");
  l.addresses.candidate(l.sql.exec("SELECT * FROM watched_addresses").toArray()[0], txh(200), "USDC", { now: now - 60e3 });
  await l.risk.checkSpikes(now);
  const sp = events(l, "risk.spike");
  assert.equal(sp.length, 1); assert.equal(sp[0].data.address_id, address.id); assert.equal(sp[0].data.last_hour, 20);
  await l.risk.checkSpikes(now + 60e3);
  assert.equal(events(l, "risk.spike").length, 1, "cooldown");
  // a busy address with a high usual rate is not a spike
  const l2 = new Ledger(fakeCtx(), ENV);
  await l2.addresses.add(addressSpec({ chain: "base", address: SHOP }).spec, { issuer: "https://paidonchain.dev" });
  const a2 = l2.sql.exec("SELECT * FROM watched_addresses").toArray()[0];
  for (let i = 0; i < 25; i++) l2.addresses.candidate(a2, txh(300 + i), "USDC", { now: now - 60e3 });
  for (let i = 0; i < 167 * 6; i++) l2.addresses.candidate(a2, txh(1000 + i), "USDC", { now: now - 2 * 3600e3 - i * 60e3 });
  await l2.risk.checkSpikes(now);
  assert.equal(events(l2, "risk.spike").length, 0);
});

test("risk.reused_tx from /v1/verify, checkout submissions and meter top-ups; the request itself is unchanged", async () => {
  const inst = new Map(), store = new Map();
  const env = { KV: { get: async k => store.get(k) ?? null, put: async (k, v) => store.set(k, v), delete: async k => store.delete(k) }, ...ENV };
  env.LEDGER = { idFromName: n => n, get: id => { if (!inst.has(id)) inst.set(id, new Ledger(fakeCtx(), env)); const x = inst.get(id); return { fetch: (u, o) => x.fetch(new Request(u, o)) }; } };
  let key;
  const call = async (method, path, body) => { const r = await W.fetch(new Request("https://paidonchain.dev" + path, { method, headers: { "cf-connecting-ip": "4.4.4.4", "content-type": "application/json", ...(key ? { authorization: "Bearer " + key } : {}) }, body: body ? JSON.stringify(body) : undefined }), env); return { s: r.status, j: await r.json() }; };
  key = (await call("POST", "/v1/keys")).j.api_key;
  await call("GET", "/v1/account");
  const l = [...inst.values()].at(-1);
  l.claim({ chain: "base", tx: txh(7), order_id: "order-A", result: { ok: true } });
  const r = await call("POST", "/v1/verify", { chain: "base", tx: txh(7), to: SHOP, min_amount: "1", order_id: "order-B", claim: true });
  assert.equal(r.s, 409); assert.equal(r.j.code, "ALREADY_CLAIMED");
  let ev = events(l, "risk.reused_tx");
  assert.equal(ev.length, 1); assert.equal(ev[0].data.claimed_order_id, "order-A"); assert.equal(ev[0].data.attempted_order_id, "order-B"); assert.equal(ev[0].data.via, "verify");
  await call("POST", "/v1/verify", { chain: "base", tx: txh(7), to: SHOP, min_amount: "1", order_id: "order-B", claim: true });
  assert.equal(events(l, "risk.reused_tx").length, 1, "one signal per transaction and order");
  const t = await call("POST", "/v1/meters/agent-1/topups", { chain: "base", tx: txh(7), to: SHOP });
  assert.equal(t.j.code, "ALREADY_CLAIMED");
  ev = events(l, "risk.reused_tx");
  assert.equal(ev.length, 2); assert.equal(ev[0].data.via, "meter");
});
