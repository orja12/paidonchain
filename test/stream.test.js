// Ordered events (seq), the GET /v1/events?after= cursor, webhook idempotency headers, same-run first delivery,
// endpoint warning/disable events, and the server-sent events stream.
import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import W from "../worker/index.js";
import { Ledger } from "../cloud/ledger.js";
import { CHAINS, TRANSFER_TOPIC } from "../src/index.js";

const fakeSql = () => { const db = new DatabaseSync(":memory:"); return { exec(q, ...b) { const st = db.prepare(q); const rows = /^\s*select/i.test(q) ? st.all(...b) : (st.run(...b), []); return { toArray: () => rows.map(r => ({ ...r })) }; } }; };
const fakeCtx = () => { let alarm = null; return { storage: { sql: fakeSql(), getAlarm: async () => alarm, setAlarm: async t => { alarm = t; }, deleteAlarm: async () => { alarm = null; } } }; };
const { privateKey } = await crypto.subtle.generateKey({ name: "Ed25519" }, true, ["sign", "verify"]);
const JWK = { ...(await crypto.subtle.exportKey("jwk", privateKey)), kid: "t-1" };
const ENV = { RECEIPT_SIGNING_JWK: JSON.stringify(JWK) };
const pad = a => "0x" + a.toLowerCase().slice(2).padStart(64, "0");
const SELLER = "0x" + "22".repeat(20), TX = "0x" + "ab".repeat(32);
const received = [];
let status = { "https://hooks.example.com/ok": 200, "https://hooks.example.com/down": 500 };
globalThis.fetch = async (u, o) => {
  if (String(u).startsWith("https://hooks.example.com")) { received.push({ url: String(u), headers: o.headers, body: JSON.parse(o.body) }); return new Response("x", { status: status[String(u)] ?? 200 }); }
  const b = JSON.parse(o.body);
  const rc = { transactionHash: TX, status: "0x1", blockNumber: "0x64", logs: [{ address: CHAINS.base.usdc, topics: [TRANSFER_TOPIC, pad("0x" + "11".repeat(20)), pad(SELLER)], data: "0x" + (19e6).toString(16).padStart(64, "0") }] };
  return new Response(JSON.stringify({ jsonrpc: "2.0", id: 1, result: b.method === "eth_blockNumber" ? "0x70" : b.method === "eth_getTransactionReceipt" ? rc : { number: "0x60" } }));
};
const run = async l => { l.sql.exec("UPDATE watches SET next_check_at = 0 WHERE status = 'watching'"); l.sql.exec("UPDATE deliveries SET next_at = 0 WHERE status = 'pending'"); await l.alarm(); };

test("events are numbered per account; the cursor returns them in order and flags a gap after retention", async () => {
  const l = new Ledger(fakeCtx(), ENV);
  for (let i = 1; i <= 5; i++) await l.hooks.emit("ping", { n: i }, { retention: 3 });
  const all = l.hooks.eventsAfter(0, 10);
  assert.deepEqual(all.events.map(e => e.seq), [3, 4, 5], "retention kept the newest three");
  assert.equal(all.latest_seq, 5); assert.equal(all.next_after, 5); assert.equal(all.gap, false, "after=0 starts from the oldest kept");
  assert.equal(l.hooks.eventsAfter(1, 10).gap, true, "events 2 were dropped: the consumer must resync");
  assert.deepEqual(l.hooks.eventsAfter(3, 1).events.map(e => e.seq), [4]);
  assert.deepEqual(l.hooks.eventsAfter(5, 10), { events: [], next_after: 5, latest_seq: 5, gap: false });
  assert.equal(l.hooks.listEvents(1)[0].seq, 5, "every envelope carries its seq");
});

test("webhooks carry seq and Idempotency-Key, and a new event's first attempt goes out in the same alarm run", async () => {
  received.length = 0;
  const l = new Ledger(fakeCtx(), ENV);
  l.hooks.addEndpoint({ url: "https://hooks.example.com/ok", limit: 5 });
  await l.hooks.addWatch({ chain: "base", tx: TX, to: SELLER, minAmount: "19", until: "confirmed", issuer: "https://api.test" }, 25);
  await run(l);   // the watch confirms during this run; its event is delivered in the same run
  const d = received.find(r => r.body.type === "payment.confirmed");
  assert.ok(d, "delivered without waiting for the next alarm");
  assert.equal(d.headers["idempotency-key"], d.body.id); assert.equal(d.headers["paidonchain-event-seq"], String(d.body.seq));
});

test("a failing endpoint triggers webhook.endpoint_failing (to the other endpoints) and later webhook.endpoint_disabled", async () => {
  received.length = 0;
  const l = new Ledger(fakeCtx(), ENV);
  const ok = l.hooks.addEndpoint({ url: "https://hooks.example.com/ok", limit: 5 }).endpoint;
  const down = l.hooks.addEndpoint({ url: "https://hooks.example.com/down", events: ["ping"], limit: 5 }).endpoint;
  for (let i = 0; i < 15; i++) { await l.hooks.emit("ping", { i }); await run(l); }
  const types = l.hooks.listEvents(100).map(e => e.type);
  assert.equal(types.filter(t => t === "webhook.endpoint_failing").length, 1);
  assert.equal(types.filter(t => t === "webhook.endpoint_disabled").length, 1);
  assert.equal(l.hooks.listEndpoints().find(e => e.id === down.id).status, "disabled");
  const warn = received.filter(r => r.body.type === "webhook.endpoint_failing");
  assert.ok(warn.length >= 1 && warn.every(r => r.url.endsWith("/ok")), "the warning reaches the healthy endpoint, not the failing one");
  assert.equal(warn[0].body.data.endpoint_id, down.id); assert.equal(warn[0].body.data.consecutive_failures, 5);
  assert.ok(ok);
});

async function readUntil(reader, pred, ms = 2000) {
  let text = ""; const dec = new TextDecoder(); const end = Date.now() + ms;
  while (Date.now() < end) {
    const r = await Promise.race([reader.read(), new Promise(res => setTimeout(() => res({ timeout: true }), 50))]);
    if (r.value) text += dec.decode(r.value);
    if (pred(text) || r.done) return text;
  }
  return text;
}

test("SSE stream: backlog after a cursor, live events, stream limit, and cleanup when the client goes away", async () => {
  const l = new Ledger(fakeCtx(), ENV);
  await l.hooks.emit("ping", { n: 1 }); await l.hooks.emit("ping", { n: 2 }); await l.hooks.emit("ping", { n: 3 });
  const res = l.hooks.stream(1, 1);
  assert.match(res.headers.get("content-type"), /text\/event-stream/);
  const reader = res.body.getReader();
  let text = await readUntil(reader, t => t.includes("id: 3"));
  assert.ok(!text.includes("id: 1\n"), "only events after the cursor"); assert.match(text, /id: 2\nevent: ping\ndata: \{/);
  await l.hooks.emit("checkout.paid", { live: true });
  text = await readUntil(reader, t => t.includes("id: 4"));
  assert.match(text, /id: 4\nevent: checkout\.paid/);
  assert.equal(l.hooks.stream(0, 1).status, 429, "plan limit on open streams");
  await reader.cancel();
  await l.hooks.emit("ping", {});   // the write to the closed stream fails and frees the slot
  await new Promise(r => setTimeout(r, 20));
  assert.equal(l.hooks.streams.size, 0);
  const again = l.hooks.stream(4, 1);
  assert.equal(again.status, 200); await again.body.cancel();
});

test("API: GET /v1/events?after= cursor, BAD_CURSOR, and GET /v1/stream with Last-Event-ID", async () => {
  const inst = new Map(), store = new Map();
  const env = { KV: { get: async k => store.get(k) ?? null, put: async (k, v) => store.set(k, v), delete: async k => store.delete(k) }, ...ENV };
  env.LEDGER = { idFromName: n => n, get: id => { if (!inst.has(id)) inst.set(id, new Ledger(fakeCtx(), env)); const l = inst.get(id); return { fetch: (u, o) => l.fetch(new Request(u, o)) }; } };
  const call = async (path, init = {}) => W.fetch(new Request("https://api.test" + path, { ...init, headers: { "cf-connecting-ip": "2.2.2.2", ...(init.headers || {}) } }), env);
  const key = (await (await call("/v1/keys", { method: "POST" })).json()).api_key;
  const auth = { authorization: "Bearer " + key };
  await (await call("/v1/account", { headers: auth })).json();
  const l = [...inst.values()].at(-1);
  for (let i = 0; i < 4; i++) await l.hooks.emit("ping", { i });
  const page = await (await call("/v1/events?after=1&limit=2", { headers: auth })).json();
  assert.deepEqual(page.events.map(e => e.seq), [2, 3]); assert.equal(page.next_after, 3); assert.equal(page.latest_seq, 4);
  assert.equal((await (await call("/v1/events?after=-1", { headers: auth })).json()).code, "BAD_CURSOR");
  assert.deepEqual((await (await call("/v1/events?limit=2", { headers: auth })).json()).events.map(e => e.seq), [4, 3], "without a cursor: newest first, as before");
  const s = await call("/v1/stream", { headers: { ...auth, "last-event-id": "3" } });
  assert.equal(s.status, 200); assert.match(s.headers.get("content-type"), /text\/event-stream/);
  const reader = s.body.getReader();
  const text = await readUntil(reader, t => t.includes("id: 4"));
  assert.match(text, /id: 4\n/); assert.ok(!text.includes("id: 3\n"));
  assert.equal((await call("/v1/stream", { headers: auth })).status, 429, "Free plan: one open stream");
  await reader.cancel();
  assert.equal((await call("/v1/stream", { headers: { ...auth, "last-event-id": "x" } })).status, 400);
});
