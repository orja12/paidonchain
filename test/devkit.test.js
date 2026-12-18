// Developer kit: paywall middleware (core, Hono, Express, Next.js) and receipt checks against the real Worker,
// and the MCP server (in process and over stdio).
import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { spawn } from "node:child_process";
import W from "../worker/index.js";
import { Ledger } from "../cloud/ledger.js";
import { createPaywall, createReceiptCheck, requestDigest, encodeReceipt, decodeReceipt } from "../src/middleware/core.js";
import * as hono from "../src/middleware/hono.js";
import * as express from "../src/middleware/express.js";
import * as next from "../src/middleware/next.js";
import { createMcpServer } from "../src/mcp/server.js";
import { CHAINS, TRANSFER_TOPIC, publicJwkFrom } from "../src/index.js";

const fakeSql = () => { const db = new DatabaseSync(":memory:"); return { exec(q, ...b) { const st = db.prepare(q); const rows = /^\s*select/i.test(q) ? st.all(...b) : (st.run(...b), []); return { toArray: () => rows.map(r => ({ ...r })) }; } }; };
const fakeCtx = () => ({ storage: { sql: fakeSql(), getAlarm: async () => null, setAlarm: async () => {}, deleteAlarm: async () => {} } });
const { privateKey } = await crypto.subtle.generateKey({ name: "Ed25519" }, true, ["sign", "verify"]);
const JWK = { ...(await crypto.subtle.exportKey("jwk", privateKey)), kid: "t-1" };
const KEYS = { keys: [publicJwkFrom(JWK, "t-1")] };

const pad = a => "0x" + a.toLowerCase().slice(2).padStart(64, "0");
const SHOP = "0x" + "22".repeat(20);
const rpcFetch = async (u, o) => {
  const b = JSON.parse(o.body);
  const rc = { transactionHash: b.params?.[0], status: "0x1", blockNumber: "0x64", blockHash: "0x" + "5d".repeat(32), logs: [{ address: CHAINS.base.usdc, logIndex: "0x0", topics: [TRANSFER_TOPIC, pad("0x" + "11".repeat(20)), pad(SHOP)], data: "0x" + (1e6).toString(16).padStart(64, "0") }] };
  const result = b.method === "eth_blockNumber" ? "0x70" : b.method === "eth_getTransactionReceipt" ? rc : b.method === "eth_getBlockByNumber" ? { number: "0x6e" } : null;
  return new Response(JSON.stringify({ jsonrpc: "2.0", id: 1, result }));
};
globalThis.fetch = rpcFetch;   // the Worker's RPC calls
const tx = i => "0x" + i.toString(16).padStart(64, "0");

async function api() {
  const inst = new Map(), store = new Map();
  const env = { KV: { get: async k => store.get(k) ?? null, put: async (k, v) => store.set(k, v), delete: async k => store.delete(k) }, RECEIPT_SIGNING_JWK: JSON.stringify(JWK) };
  env.LEDGER = { idFromName: n => n, get: id => { if (!inst.has(id)) inst.set(id, new Ledger(fakeCtx(), env)); const l = inst.get(id); return { fetch: (u, o) => l.fetch(new Request(u, o)) }; } };
  const fetch = (url, init) => W.fetch(new Request(url, { ...init, headers: { ...(init?.headers || {}), "cf-connecting-ip": "4.4.4.4" } }), env);
  const key = (await (await fetch("https://paidonchain.test/v1/keys", { method: "POST" })).json()).api_key;
  return { fetch, key, api: "https://paidonchain.test" };
}

test("createPaywall validates its options", () => {
  assert.throws(() => createPaywall({ price: "1", to: SHOP }), /apiKey/);
  assert.throws(() => createPaywall({ apiKey: "k", price: "1,5", to: SHOP }), /price/);
  assert.throws(() => createPaywall({ apiKey: "k", price: "1" }), /`to`/);
  assert.doesNotThrow(() => createPaywall({ apiKey: "k", price: "1", mode: "meter" }));
  assert.throws(() => createPaywall({ apiKey: "k", price: "1", to: SHOP, mode: "x" }), /mode/);
});

test("transfer paywall: 402 challenge, paid with x-payment, receipt bound to the request, retries and reuse", async () => {
  const { fetch, key, api: base } = await api();
  const check = createPaywall({ apiKey: key, price: "1", to: SHOP, api: base, fetch });
  const unpaid = await check(new Request("https://shop.test/answer"));
  assert.equal(unpaid.paid, false); assert.equal(unpaid.response.status, 402);
  const body = await unpaid.response.json();
  assert.equal(body.error, "payment_required"); assert.deepEqual(body.accepts.map(a => a.kind), ["meter", "transfer"]); assert.equal(body.accepts[1].to, SHOP);
  const req = new Request("https://shop.test/answer?q=1", { headers: { "x-payment": "base:" + tx(1) } });
  const paid = await check(req);
  assert.equal(paid.paid, true); assert.equal(paid.kind, "transfer");
  assert.equal(paid.receipt.payload.request_digest, await requestDigest(req));
  const retry = await check(new Request("https://shop.test/answer?q=1", { headers: { "x-payment": "base:" + tx(1) } }));
  assert.equal(retry.paid, true, "the same request with the same tx is answered again (unbilled)"); assert.equal(retry.result.billed, "none");
  const reuse = await check(new Request("https://shop.test/other", { headers: { "x-payment": "base:" + tx(1) } }));
  assert.equal(reuse.paid, false); assert.equal((await reuse.response.json()).reason, "ALREADY_CLAIMED");
  const wrong = await check(new Request("https://shop.test/answer", { headers: { "x-payment": "tron:" + tx(2) } }));
  assert.equal((await wrong.response.json()).reason, "BAD_PAYMENT_HEADER");
});

test("meter paywall: spend tokens debit per call, idempotency-key retries, 402 with top-up info; fail closed", async () => {
  const { fetch, key, api: base } = await api();
  const call = async (path, body) => (await fetch(base + path, { method: "POST", headers: { authorization: "Bearer " + key, "content-type": "application/json" }, body: JSON.stringify(body) })).json();
  await call("/v1/meters/agent/topups", { chain: "base", tx: tx(3), to: SHOP });   // 1 USD
  const { token } = await call("/v1/meters/agent/tokens", { max_per_call: "0.5" });
  const check = createPaywall({ apiKey: key, price: "0.4", mode: "meter", api: base, fetch });
  const r1 = await check(new Request("https://shop.test/tool", { headers: { "x-spend-token": token, "idempotency-key": "call-1" } }));
  assert.equal(r1.paid, true); assert.equal(r1.kind, "meter"); assert.equal(r1.receipt.payload.type, "meter_debit"); assert.equal(r1.result.meter.balance, "0.6");
  const r1b = await check(new Request("https://shop.test/tool", { headers: { "x-spend-token": token, "idempotency-key": "call-1" } }));
  assert.equal(r1b.result.idempotent, true); assert.equal(r1b.result.meter.balance, "0.6");
  assert.equal((await check(new Request("https://shop.test/tool", { headers: { "x-spend-token": token } }))).paid, true);   // 0.2 left
  const broke = await check(new Request("https://shop.test/tool", { headers: { "x-spend-token": token } }));
  assert.equal(broke.response.status, 402);
  const b = await broke.response.json(); assert.equal(b.reason, "INSUFFICIENT_BALANCE"); assert.equal(b.balance, "0.2"); assert.ok(b.top_up);
  const bad = await check(new Request("https://shop.test/tool", { headers: { "x-spend-token": "pst_" + "0".repeat(40) } }));
  assert.equal((await bad.response.json()).reason, "BAD_SPEND_TOKEN");
  const down = createPaywall({ apiKey: key, price: "0.1", mode: "meter", api: base, fetch: async () => { throw new Error("network down"); } });
  const d = await down(new Request("https://shop.test/tool", { headers: { "x-spend-token": token } }));
  assert.equal(d.paid, false); assert.equal(d.response.status, 503, "a paywall fails closed");
  const err500 = createPaywall({ apiKey: key, price: "0.1", mode: "meter", api: base, fetch: async () => new Response("{}", { status: 503 }) });
  assert.equal((await err500(new Request("https://shop.test/t", { headers: { "x-spend-token": token } }))).response.status, 503);
});

test("adapters: Hono, Express (node:http style) and Next.js route handlers", async () => {
  const { fetch, key, api: base } = await api();
  const opts = { apiKey: key, price: "1", to: SHOP, api: base, fetch };
  // Hono
  const store = {}, headers = {};
  const c = (req) => ({ req: { raw: req }, set: (k, v) => { store[k] = v; }, header: (k, v) => { headers[k] = v; } });
  let ran = false;
  const hmw = hono.paywall(opts);
  const blocked = await hmw(c(new Request("https://shop.test/h")), async () => { ran = true; });
  assert.equal(blocked.status, 402); assert.equal(ran, false);
  await hmw(c(new Request("https://shop.test/h", { headers: { "x-payment": "base:" + tx(10) } })), async () => { ran = true; });
  assert.equal(ran, true); assert.equal(store.payment.kind, "transfer"); assert.equal(decodeReceipt(headers["x-payment-receipt"]).payload.order_id.slice(0, 4), "req_");
  // Express
  const res = () => { const r = { statusCode: 200, headers: {}, body: null, setHeader(k, v) { this.headers[k.toLowerCase()] = v; }, end(b) { this.body = b; } }; return r; };
  const emw = express.paywall(opts);
  const r1 = res(); let nextCalled = false;
  await new Promise(done => { emw({ method: "GET", url: "/e", headers: { host: "shop.test" } }, Object.assign(r1, { end(b) { this.body = b; done(); } }), () => { nextCalled = true; done(); }); });
  assert.equal(r1.statusCode, 402); assert.equal(JSON.parse(r1.body).error, "payment_required"); assert.equal(nextCalled, false);
  const req2 = { method: "GET", originalUrl: "/e?x=1", headers: { host: "shop.test", "x-payment": "base:" + tx(11) } }, r2 = res();
  await new Promise(done => emw(req2, r2, done));
  assert.equal(req2.payment.kind, "transfer"); assert.ok(r2.headers["x-payment-receipt"]);
  assert.equal(express.toWebRequest(req2).url, "http://shop.test/e?x=1");
  // Next.js
  const handler = next.withPaywall(async (req, ctx, payment) => Response.json({ answer: 42, kind: payment.kind }), opts);
  assert.equal((await handler(new Request("https://shop.test/n"))).status, 402);
  const ok = await handler(new Request("https://shop.test/n", { headers: { "x-payment": "base:" + tx(12) } }));
  assert.equal(ok.status, 200); assert.equal((await ok.json()).kind, "transfer"); assert.ok(ok.headers.get("x-payment-receipt"));
  assert.equal((await next.paywall(opts)(new Request("https://shop.test/n"))).paid, false);
});

test("requireReceipt: accepts a valid receipt, rejects tampering, missing receipts and a digest mismatch", async () => {
  const { fetch, key, api: base } = await api();
  const pay = await createPaywall({ apiKey: key, price: "1", to: SHOP, api: base, fetch })(new Request("https://shop.test/r", { headers: { "x-payment": "base:" + tx(20) } }));
  const header = encodeReceipt(pay.receipt);
  const check = createReceiptCheck({ jwksUrl: base + "/.well-known/paidonchain-keys.json", fetch, bindDigest: true });
  const good = await check(new Request("https://shop.test/r", { headers: { "x-payment-receipt": header } }));
  assert.equal(good.valid, true); assert.equal(good.payload.paid, "1");
  assert.equal((await (await check(new Request("https://shop.test/r"))).response.json()).reason, "MISSING_RECEIPT");
  assert.equal((await (await check(new Request("https://shop.test/other", { headers: { "x-payment-receipt": header } }))).response.json()).reason, "DIGEST_MISMATCH");
  const tampered = structuredClone(pay.receipt); tampered.payload.paid = "100";
  assert.equal((await (await check(new Request("https://shop.test/r", { headers: { "x-payment-receipt": encodeReceipt(tampered) } }))).response.json()).reason, "BAD_SIGNATURE");
  assert.equal((await (await check(new Request("https://shop.test/r", { headers: { "x-payment-receipt": "!!" } }))).response.json()).reason, "MALFORMED");
  // Next.js and Hono wrappers
  const h = next.withReceipt(async (req, ctx, payload) => Response.json({ order: payload.order_id }), { keys: KEYS });
  assert.equal((await h(new Request("https://shop.test/r", { headers: { "x-payment-receipt": header } }))).status, 200);
  assert.equal((await h(new Request("https://shop.test/r"))).status, 402);
  const set = {}; let ran = false;
  await hono.requireReceipt({ keys: KEYS })({ req: { raw: new Request("https://shop.test/r", { headers: { "x-payment-receipt": header } }) }, set: (k, v) => { set[k] = v; } }, async () => { ran = true; });
  assert.equal(ran, true); assert.equal(set.paymentReceipt.paid, "1");
});

test("MCP server: protocol handshake, tools, local verification without a key, hosted tools with a key", async () => {
  const s = createMcpServer({ fetch: rpcFetch, version: "9.9.9" });
  const init = await s.handle({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "t", version: "1" } } });
  assert.equal(init.result.protocolVersion, "2025-06-18"); assert.equal(init.result.serverInfo.version, "9.9.9"); assert.ok(init.result.capabilities.tools);
  assert.equal((await s.handle({ jsonrpc: "2.0", id: 2, method: "initialize", params: { protocolVersion: "1999-01-01" } })).result.protocolVersion, "2025-11-25");
  assert.equal(await s.handle({ jsonrpc: "2.0", method: "notifications/initialized" }), null);
  const list = await s.handle({ jsonrpc: "2.0", id: 3, method: "tools/list" });
  assert.deepEqual(list.result.tools.map(t => t.name), ["verify_payment", "check_receipt", "create_checkout", "top_up", "meter_balance"]);
  assert.ok(list.result.tools.every(t => t.inputSchema.type === "object" && t.description.length > 40));
  const v = await s.handle({ jsonrpc: "2.0", id: 4, method: "tools/call", params: { name: "verify_payment", arguments: { chain: "base", tx: tx(30), to: SHOP, min_amount: "1" } } });
  assert.equal(v.result.isError, false); assert.equal(v.result.structuredContent.ok, true); assert.equal(v.result.structuredContent.paid, "1");
  const needKey = await s.handle({ jsonrpc: "2.0", id: 5, method: "tools/call", params: { name: "meter_balance", arguments: { payer_id: "x" } } });
  assert.equal(needKey.result.isError, true); assert.match(needKey.result.content[0].text, /POC_API_KEY/);
  assert.equal((await s.handle({ jsonrpc: "2.0", id: 6, method: "tools/call", params: { name: "nope" } })).error.code, -32602);
  assert.equal((await s.handle({ jsonrpc: "2.0", id: 7, method: "resources/list" })).error.code, -32601);
  assert.equal((await s.handle({ id: 8 })).error.code, -32600);
  assert.equal((await s.handle({ jsonrpc: "2.0", id: 9, method: "ping" })).result && true, true);

  const { fetch, key, api: base } = await api();
  const h = createMcpServer({ apiKey: key, api: base, fetch });
  const co = await h.handle({ jsonrpc: "2.0", id: 10, method: "tools/call", params: { name: "create_checkout", arguments: { title: "Report", amount: "5", options: [{ chain: "base", to: SHOP }] } } });
  assert.equal(co.result.isError, false, co.result.content[0].text); assert.match(co.result.structuredContent.url, /\/pay\/chk_/);
  const top = await h.handle({ jsonrpc: "2.0", id: 11, method: "tools/call", params: { name: "top_up", arguments: { payer_id: "agent-1", tx: tx(31), to: SHOP } } });
  assert.equal(top.result.structuredContent.credited, "1");
  const bal = await h.handle({ jsonrpc: "2.0", id: 12, method: "tools/call", params: { name: "meter_balance", arguments: { payer_id: "agent-1" } } });
  assert.equal(bal.result.structuredContent.meters[0].balance, "1");
  const hv = await h.handle({ jsonrpc: "2.0", id: 13, method: "tools/call", params: { name: "verify_payment", arguments: { tx: tx(32), to: SHOP, min_amount: "1", order_id: "m-1" } } });
  const receipt = hv.result.structuredContent.receipt;
  const chk = await h.handle({ jsonrpc: "2.0", id: 14, method: "tools/call", params: { name: "check_receipt", arguments: { receipt: JSON.stringify(receipt), order_id: "m-1" } } });
  assert.equal(chk.result.structuredContent.valid, true);
  const bad = await h.handle({ jsonrpc: "2.0", id: 15, method: "tools/call", params: { name: "check_receipt", arguments: { receipt, order_id: "other" } } });
  assert.equal(bad.result.structuredContent.reason, "ORDER_MISMATCH");
});

test("MCP over stdio: the bin answers initialize and tools/list line by line", async () => {
  const p = spawn(process.execPath, [new URL("../bin/paidonchain-mcp.js", import.meta.url).pathname], { env: { ...process.env, POC_API_KEY: "" }, stdio: ["pipe", "pipe", "inherit"] });
  const lines = [];
  const got = new Promise(done => { let buf = ""; p.stdout.on("data", d => { buf += d; const parts = buf.split("\n"); buf = parts.pop(); lines.push(...parts.filter(Boolean)); if (lines.length >= 3) done(); }); });
  p.stdin.write(JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-06-18" } }) + "\n");
  p.stdin.write(JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" }) + "\n");
  p.stdin.write(JSON.stringify({ jsonrpc: "2.0", id: 2, method: "tools/list" }) + "\n");
  p.stdin.write("not json\n");
  await Promise.race([got, new Promise((_, rej) => setTimeout(() => rej(new Error("timeout")), 5000))]);
  p.kill();
  const [a, b, c] = lines.map(l => JSON.parse(l));
  assert.equal(a.id, 1); assert.equal(a.result.serverInfo.name, "paidonchain");
  assert.equal(b.id, 2); assert.equal(b.result.tools.length, 5);
  assert.equal(c.error.code, -32700);
});

test("MCP verify_payment: any token by contract address works with decimals, locally and through the hosted API", async () => {
  const TOKEN = "0x" + "ab".repeat(20);
  const custom = async (u, o) => {
    const b = JSON.parse(o.body);
    const rc = { transactionHash: b.params?.[0], status: "0x1", blockNumber: "0x64", blockHash: "0x" + "5d".repeat(32), logs: [{ address: TOKEN, logIndex: "0x0", topics: [TRANSFER_TOPIC, pad("0x" + "11".repeat(20)), pad(SHOP)], data: "0x" + (25n * 10n ** 17n).toString(16).padStart(64, "0") }] };
    const result = b.method === "eth_blockNumber" ? "0x70" : b.method === "eth_getTransactionReceipt" ? rc : b.method === "eth_getBlockByNumber" ? { number: "0x6e" } : null;
    return new Response(JSON.stringify({ jsonrpc: "2.0", id: 1, result }));
  };
  const s = createMcpServer({ fetch: custom });
  const schema = (await s.handle({ jsonrpc: "2.0", id: 1, method: "tools/list" })).result.tools[0].inputSchema.properties;
  assert.equal(schema.decimals.type, "integer");
  const call = args => s.handle({ jsonrpc: "2.0", id: 2, method: "tools/call", params: { name: "verify_payment", arguments: { chain: "base", tx: tx(40), to: SHOP, min_amount: "2.5", token: TOKEN, ...args } } });
  const missing = await call({});
  assert.equal(missing.result.isError, true); assert.match(missing.result.content[0].text, /BAD_DECIMALS/);
  const good = await call({ decimals: 18 });
  assert.equal(good.result.isError, false); assert.equal(good.result.structuredContent.ok, true); assert.equal(good.result.structuredContent.paid, "2.5");
  let sent = null;
  const hosted = createMcpServer({ apiKey: "poc_" + "1".repeat(40), api: "https://api.test", fetch: async (u, o) => { sent = JSON.parse(o.body); return Response.json({ ok: true, paid: "2.5" }); } });
  await hosted.handle({ jsonrpc: "2.0", id: 3, method: "tools/call", params: { name: "verify_payment", arguments: { tx: tx(41), to: SHOP, min_amount: "2.5", token: TOKEN, decimals: 18 } } });
  assert.equal(sent.decimals, 18); assert.equal(sent.token, TOKEN);
});
