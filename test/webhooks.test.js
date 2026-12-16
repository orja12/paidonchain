// Signed webhooks + confirmation watcher (cloud/hooks.js) and the library's verifyWebhook.
import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import W from "../worker/index.js";
import { Ledger } from "../cloud/ledger.js";
import { pollDelayS, webhookUrlError } from "../cloud/hooks.js";
import { CHAINS, TRANSFER_TOPIC, signWebhook, verifyWebhook, publicJwkFrom, checkVerifyReceipt } from "../src/index.js";

const fakeSql = () => { const db = new DatabaseSync(":memory:"); return { exec(q, ...b) { const st = db.prepare(q); const rows = /^\s*select/i.test(q) ? st.all(...b) : (st.run(...b), []); return { toArray: () => rows.map(r => ({ ...r })) }; } }; };
const fakeCtx = () => { let alarm = null; return { storage: { sql: fakeSql(), getAlarm: async () => alarm, setAlarm: async t => { alarm = t; }, deleteAlarm: async () => { alarm = null; } }, get alarm() { return alarm; } }; };

const { privateKey } = await crypto.subtle.generateKey({ name: "Ed25519" }, true, ["sign", "verify"]);
const JWK = { ...(await crypto.subtle.exportKey("jwk", privateKey)), kid: "t-1" };
const PUB = publicJwkFrom(JWK, "t-1");

// ---- mocked chain + webhook receiver ----
const pad = a => "0x" + a.toLowerCase().slice(2).padStart(64, "0");
const SELLER = "0x2222222222222222222222222222222222222222";
const TX = "0x" + "ab".repeat(32);
const chain = { head: 0x64, mined: true, paid: 19e6 };
const received = [];
let hookStatus = 200;
globalThis.fetch = async (u, o) => {
  if (String(u).startsWith("https://hooks.example.com")) { received.push({ url: String(u), headers: o.headers, body: o.body }); return new Response("ok", { status: hookStatus }); }
  const b = JSON.parse(o.body);
  const rc = { transactionHash: TX, status: "0x1", blockNumber: "0x64", logs: [{ address: CHAINS.base.usdc, topics: [TRANSFER_TOPIC, pad("0x" + "11".repeat(20)), pad(SELLER)], data: "0x" + BigInt(chain.paid).toString(16).padStart(64, "0") }] };
  const result = b.method === "eth_blockNumber" ? "0x" + chain.head.toString(16) : b.method === "eth_getTransactionReceipt" ? (chain.mined ? rc : null) : b.method === "eth_getBlockByNumber" ? { number: "0x" + (chain.head - 2).toString(16) } : null;
  return new Response(JSON.stringify({ jsonrpc: "2.0", id: 1, result }));
};
const due = l => { l.sql.exec("UPDATE watches SET next_check_at = 0 WHERE status = 'watching'"); l.sql.exec("UPDATE deliveries SET next_at = 0 WHERE status = 'pending'"); l.sql.exec("UPDATE rechecks SET due_at = 0 WHERE status = 'pending'"); };
const run = async l => { due(l); await l.alarm(); };
const types = l => l.hooks.listEvents(100).map(e => e.type).reverse();
const spec = (o = {}) => ({ chain: "base", tx: TX, to: SELLER, minAmount: "19", until: "confirmed", issuer: "https://api.test", ...o });

test("library: signWebhook / verifyWebhook round trip, tampering, unknown key, stale timestamp", async () => {
  const body = JSON.stringify({ id: "evt_1", type: "ping" });
  const sig = await signWebhook({ body, key: JWK, kid: "t-1" });
  assert.match(sig, /^t=\d+,kid=t-1,v1=[A-Za-z0-9_-]+$/);
  const ok = await verifyWebhook({ body, signature: sig, keys: { keys: [PUB] } });
  assert.equal(ok.valid, true); assert.equal(ok.event.type, "ping");
  assert.equal((await verifyWebhook({ body: body.replace("ping", "pong"), signature: sig, keys: [PUB] })).reason, "BAD_SIGNATURE");
  assert.equal((await verifyWebhook({ body, signature: sig.replace("kid=t-1", "kid=x"), keys: [PUB] })).reason, "UNKNOWN_KID");
  assert.equal((await verifyWebhook({ body, signature: sig, keys: [PUB], now: Date.now() + 3600e3 })).reason, "TIMESTAMP_OUT_OF_RANGE");
  assert.equal((await verifyWebhook({ body, signature: "garbage", keys: [PUB] })).reason, "MALFORMED");
  assert.equal((await verifyWebhook({ body, signature: sig })).reason, "NO_KEYS");
});

test("URL rules and polling back-off", () => {
  assert.equal(webhookUrlError("https://hooks.example.com/x"), null);
  for (const u of ["http://hooks.example.com", "https://127.0.0.1/x", "https://localhost/x", "https://user:pw@hooks.example.com", "https://[::1]/", "https://intranet/x", "nope"]) assert.ok(webhookUrlError(u), u);
  assert.equal(pollDelayS("base", 0), 10); assert.equal(pollDelayS("base", 4), 20); assert.equal(pollDelayS("base", 40), 600);
  assert.equal(pollDelayS("bitcoin", 0), 120); assert.equal(pollDelayS("ethereum", 0), 24);
});

test("watcher: detected -> confirmed with signed receipt and claim, signed deliveries, then idle (no alarm)", async () => {
  received.length = 0; hookStatus = 200; Object.assign(chain, { head: 0x64, mined: false });
  const ctx = fakeCtx(), l = new Ledger(ctx, { RECEIPT_SIGNING_JWK: JSON.stringify(JWK) });
  l.hooks.addEndpoint({ url: "https://hooks.example.com/a", events: ["*"], limit: 3 });
  l.hooks.addEndpoint({ url: "https://hooks.example.com/only-confirmed", events: ["payment.confirmed"], limit: 3 });
  const { watch } = await l.hooks.addWatch(spec({ orderId: "A-1", claim: true }), 25);
  assert.equal(watch.status, "watching"); assert.ok(ctx.alarm, "alarm scheduled");
  await run(l);                                   // not mined yet
  assert.deepEqual(types(l), []);
  chain.mined = true; await run(l);               // mined, 1 confirmation of 3
  assert.deepEqual(types(l), ["payment.detected"]);
  chain.head = 0x70; await run(l);                // 13 confirmations
  assert.deepEqual(types(l), ["payment.detected", "payment.confirmed"]);
  assert.equal(l.hooks.getWatch(watch.id).status, "confirmed");
  assert.equal(l.get("base", TX).finality, "confirmed");
  await run(l);                                   // finality re-check: block 0x64 is below the finalized head (0x6e) -> finalized
  assert.deepEqual(types(l), ["payment.detected", "payment.confirmed", "payment.finalized"]);
  await run(l);                                   // flush deliveries
  const w = l.hooks.getWatch(watch.id); assert.equal(w.status, "finalized");
  assert.equal(l.get("base", TX).finality, "finalized");
  const confirmed = l.hooks.listEvents(10, "payment.confirmed")[0];
  assert.equal(confirmed.data.claim.status, "new"); assert.equal(l.get("base", TX).order_id, "A-1");
  assert.equal((await checkVerifyReceipt(confirmed.data.receipt, { keys: [PUB], orderId: "A-1", requireOk: true })).valid, true);
  // deliveries: endpoint A got both events, the filtered one only the confirmation; every body is signed
  assert.equal(received.filter(r => r.url.endsWith("/a")).length, 3);
  assert.deepEqual(received.filter(r => r.url.endsWith("/only-confirmed")).map(r => r.headers["paidonchain-event"]), ["payment.confirmed"]);
  for (const r of received) assert.equal((await verifyWebhook({ body: r.body, signature: r.headers["paidonchain-signature"], keys: [PUB] })).valid, true);
  assert.equal(ctx.alarm, null, "nothing pending -> no alarm, no quota used");
});

test("watcher: until finalized, underpaid, already claimed, expiry", async () => {
  received.length = 0; hookStatus = 200; Object.assign(chain, { head: 0x70, mined: true, paid: 19e6 });
  const l = new Ledger(fakeCtx(), { RECEIPT_SIGNING_JWK: JSON.stringify(JWK) });
  const { watch } = await l.hooks.addWatch(spec({ until: "finalized" }), 25);
  await run(l);   // confirmed; the finality re-check finalizes it on the next run (finalized head 0x6e is above block 0x64)
  assert.equal(l.hooks.getWatch(watch.id).status, "confirmed");
  await run(l);
  assert.equal(l.hooks.getWatch(watch.id).status, "finalized");
  assert.deepEqual(types(l), ["payment.confirmed", "payment.finalized"]);

  const l2 = new Ledger(fakeCtx(), {}); chain.paid = 5e6;
  await l2.hooks.addWatch(spec(), 25); await run(l2);
  assert.deepEqual(types(l2), ["payment.underpaid"]);
  chain.paid = 19e6;

  const l3 = new Ledger(fakeCtx(), {});
  l3.claim({ chain: "base", tx: TX, order_id: "other", result: { ok: true } });
  await l3.hooks.addWatch(spec({ orderId: "mine", claim: true }), 25); await run(l3);
  const f = l3.hooks.listEvents(5)[0]; assert.equal(f.type, "payment.failed"); assert.equal(f.data.code, "ALREADY_CLAIMED"); assert.equal(f.data.claimed_by_order_id, "other");

  const l4 = new Ledger(fakeCtx(), {}); chain.mined = false;
  const w4 = (await l4.hooks.addWatch(spec({ expiresIn: 60 }), 25)).watch;
  l4.sql.exec("UPDATE watches SET expires_at = 0"); await run(l4);
  assert.equal(l4.hooks.getWatch(w4.id).status, "expired"); assert.deepEqual(types(l4), ["payment.expired"]);
  chain.mined = true;
});

test("deliveries: bounded retries, auto-disable after repeated failures, re-enable and replay", async () => {
  received.length = 0; hookStatus = 500;
  const l = new Ledger(fakeCtx(), { RECEIPT_SIGNING_JWK: JSON.stringify(JWK) });
  const ep = l.hooks.addEndpoint({ url: "https://hooks.example.com/down", limit: 3 }).endpoint;
  const ev = await l.hooks.emit("ping", { n: 1 });
  for (let i = 0; i < 10; i++) await run(l);
  const log = l.hooks.deliveriesFor(ep.id);
  assert.equal(log[0].status, "failed"); assert.equal(log[0].attempts, 7, "1 try + 6 retries, then stop");
  assert.equal(log[0].last_status_code, 500);
  // keep failing across more events until the endpoint is disabled
  for (let i = 0; i < 2; i++) { await l.hooks.emit("ping", { n: i }); for (let j = 0; j < 10; j++) await run(l); }
  assert.equal(l.hooks.listEndpoints()[0].status, "disabled");
  const before = received.length; await l.hooks.emit("ping", {}); await run(l);
  assert.equal(received.length, before, "disabled endpoints receive nothing");
  hookStatus = 200; l.hooks.enableEndpoint(ep.id);
  assert.equal((await l.hooks.replay(ev.id)).queued, 1); await run(l);
  assert.equal(l.hooks.deliveriesFor(ep.id)[0].status, "delivered");
  assert.equal(l.hooks.listEndpoints()[0].consecutive_failures, 0);
  assert.equal(l.hooks.addEndpoint({ url: "https://hooks.example.com/b", limit: 1 }).error[0], "LIMIT_REACHED");
});

// ---- API routes ----
const fakeNs = env => { const inst = new Map(); return { idFromName: n => n, get: id => { if (!inst.has(id)) inst.set(id, new Ledger(fakeCtx(), env)); const l = inst.get(id); return { fetch: (u, o) => l.fetch(new Request(u, o)) }; } }; };
const mkEnv = () => { const store = new Map(); const env = { KV: { get: async k => store.get(k) ?? null, put: async (k, v) => store.set(k, v) }, RECEIPT_SIGNING_JWK: JSON.stringify(JWK) }; env.LEDGER = fakeNs(env); return env; };
async function call(env, method, path, { body, key } = {}) {
  const h = { "content-type": "application/json", "cf-connecting-ip": "8.8.4." + Math.floor(Math.random() * 250) }; if (key) h.authorization = "Bearer " + key;
  const r = await W.fetch(new Request("https://api.test" + path, { method, headers: h, body: body ? JSON.stringify(body) : undefined }), env);
  return { s: r.status, j: await r.json() };
}

test("API: webhooks CRUD, test ping, events, watches billed once, validation never billed", async () => {
  hookStatus = 200;
  const env = mkEnv(), key = (await call(env, "POST", "/v1/keys")).j.api_key;
  assert.equal((await call(env, "POST", "/v1/webhooks", { body: { url: "http://hooks.example.com" }, key })).j.code, "BAD_URL");
  assert.equal((await call(env, "POST", "/v1/webhooks", { body: { url: "https://hooks.example.com/x", events: ["nope"] }, key })).j.code, "BAD_EVENTS");
  const c = await call(env, "POST", "/v1/webhooks", { body: { url: "https://hooks.example.com/x" }, key });
  assert.equal(c.s, 201); const id = c.j.endpoint.id; assert.match(id, /^whe_[0-9a-f]{20}$/);
  for (let i = 0; i < 2; i++) await call(env, "POST", "/v1/webhooks", { body: { url: "https://hooks.example.com/y" + i }, key });
  const lim = await call(env, "POST", "/v1/webhooks", { body: { url: "https://hooks.example.com/z" }, key });
  assert.equal(lim.s, 403); assert.equal(lim.j.code, "LIMIT_REACHED");
  assert.equal((await call(env, "GET", "/v1/webhooks", { key })).j.endpoints.length, 3);
  const t = await call(env, "POST", `/v1/webhooks/${id}/test`, { key }); assert.equal(t.j.event.type, "ping");
  assert.equal((await call(env, "GET", "/v1/events?type=ping", { key })).j.events.length, 1);
  assert.equal((await call(env, "POST", `/v1/events/${t.j.event.id}/replay`, { body: {}, key })).j.queued, 3);
  assert.equal((await call(env, "GET", `/v1/webhooks/${id}/deliveries`, { key })).j.deliveries.length, 2);
  assert.equal((await call(env, "DELETE", `/v1/webhooks/${id}`, { key })).j.deleted, true);
  assert.equal((await call(env, "POST", `/v1/webhooks/whe_${"0".repeat(20)}/enable`, { key })).s, 404);

  for (const [b, code] of [[{ chain: "nope", tx: TX, to: SELLER, min_amount: "1" }, "BAD_CHAIN"], [{ tx: TX, to: "x", min_amount: "1" }, "BAD_TO"], [{ tx: TX, to: SELLER, min_amount: "abc" }, "BAD_AMOUNT"], [{ tx: TX, to: SELLER, min_amount: "1", claim: true }, "BAD_CLAIM"], [{ tx: TX, to: SELLER, min_amount: "1", until: "soon" }, "BAD_UNTIL"], [{ tx: TX, to: SELLER, min_amount: "1", chain: "bnb", token: "USDT" }, "BRIDGED_TOKEN"]]) {
    const r = await call(env, "POST", "/v1/watches", { body: b, key }); assert.equal(r.s, 400, code); assert.equal(r.j.code, code);
  }
  const w = await call(env, "POST", "/v1/watches", { body: { tx: TX, to: SELLER, min_amount: "19", order_id: "W-1", claim: true }, key });
  assert.equal(w.s, 201); assert.equal(w.j.billed, "free"); assert.equal(w.j.watch.status, "watching");
  const again = await call(env, "POST", "/v1/watches", { body: { tx: TX, to: SELLER, min_amount: "19" }, key });
  assert.equal(again.j.existing, true); assert.equal(again.j.billed, "none");
  assert.equal((await call(env, "GET", `/v1/watches/${w.j.watch.id}`, { key })).j.watch.order_id, "W-1");
  assert.equal((await call(env, "GET", "/v1/watches?status=watching", { key })).j.watches.length, 1);
  assert.equal((await call(env, "POST", `/v1/watches/${w.j.watch.id}/cancel`, { key })).j.watch.status, "cancelled");
  assert.equal((await call(env, "GET", "/v1/usage", { key })).j.free_used, 1, "one watch = one verification");
  assert.equal((await call(env, "GET", "/v1/webhooks")).s, 401);
  assert.equal((await call(env, "PUT", "/v1/webhooks", { key })).s, 405);
});
