// The published recipe code runs as documented: the HTTP 402 paywall, against the real Worker with a mocked chain.
import test from "node:test";
import assert from "node:assert/strict";
import { writeFileSync, mkdtempSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { pathToFileURL } from "node:url";
import { DatabaseSync } from "node:sqlite";
import W from "../worker/index.js";
import { Ledger } from "../cloud/ledger.js";
import { ADOPTION_DOCS } from "../worker/site/content/adoption-docs.js";
import { CHAINS, TRANSFER_TOPIC } from "../src/index.js";

const fakeSql = () => { const db = new DatabaseSync(":memory:"); return { exec(q, ...b) { const st = db.prepare(q); const rows = /^\s*select/i.test(q) ? st.all(...b) : (st.run(...b), []); return { toArray: () => rows.map(r => ({ ...r })) }; } }; };
const pad = a => "0x" + a.toLowerCase().slice(2).padStart(64, "0");
const TO = "0x" + "77".repeat(20), TX = "0x" + "9a".repeat(32);
let head = 0x70;

test("HTTP 402 paywall recipe: challenge, pending, paid with receipt, reuse refused", async () => {
  const doc = ADOPTION_DOCS.find(d => d.path === "/docs/agents-pay-per-request").body;
  const code = doc.split("```js")[1].split("```")[0];
  assert.match(code, /export function paywall/);
  const dir = mkdtempSync(join(tmpdir(), "poc-"));
  writeFileSync(join(dir, "paywall.mjs"), code);
  const { paywall } = await import(pathToFileURL(join(dir, "paywall.mjs")).href);

  const store = new Map();
  const { privateKey } = await crypto.subtle.generateKey({ name: "Ed25519" }, true, ["sign", "verify"]);
  const env = { KV: { get: async k => store.get(k) ?? null, put: async (k, v) => store.set(k, v) }, RECEIPT_SIGNING_JWK: JSON.stringify({ ...(await crypto.subtle.exportKey("jwk", privateKey)), kid: "t" }) };
  const inst = new Map();
  env.LEDGER = { idFromName: n => n, get: id => { if (!inst.has(id)) inst.set(id, new Ledger({ storage: { sql: fakeSql(), getAlarm: async () => null, setAlarm: async () => {}, deleteAlarm: async () => {} } }, env)); const l = inst.get(id); return { fetch: (u, o) => l.fetch(new Request(u, o)) }; } };
  // route the recipe's calls to the real Worker; route RPC calls to a mocked chain
  globalThis.fetch = async (u, o = {}) => {
    const url = String(u);
    if (url.startsWith("https://paidonchain.dev")) return W.fetch(new Request(url, { ...o, headers: { ...(o.headers || {}), "cf-connecting-ip": "3.3.3.3" } }), env);
    const b = JSON.parse(o.body);
    const rc = { transactionHash: TX, status: "0x1", blockNumber: "0x64", logs: [{ address: CHAINS.base.usdc, topics: [TRANSFER_TOPIC, pad("0x" + "11".repeat(20)), pad(TO)], data: "0x" + (10000).toString(16).padStart(64, "0") }] };
    return new Response(JSON.stringify({ jsonrpc: "2.0", id: 1, result: b.method === "eth_blockNumber" ? "0x" + head.toString(16) : rc }));
  };
  const apiKey = (await (await fetch("https://paidonchain.dev/v1/keys", { method: "POST" })).json()).api_key;
  const pay = paywall({ apiKey, price: "0.01", to: TO });

  const none = await pay(new Request("https://api.example.com/answer"));
  assert.equal(none.status, 402); const ch = await none.json();
  assert.equal(ch.price, "0.01"); assert.equal(ch.to, TO); assert.match(ch.how, /x-payment: base:/);

  head = 0x65;   // 2 confirmations of 3
  const pending = await pay(new Request("https://api.example.com/answer", { headers: { "x-payment": "base:" + TX } }));
  assert.equal(pending.status, 402); assert.equal((await pending.json()).reason, "PENDING"); assert.equal(pending.headers.get("retry-after"), "5");

  head = 0x70;
  const req = new Request("https://api.example.com/answer", { headers: { "x-payment": "base:" + TX } });
  assert.equal(await pay(req), null, "paid request passes");
  assert.equal(req.paymentReceipt.payload.ok, true);

  const again = await pay(new Request("https://api.example.com/answer", { headers: { "x-payment": "base:" + TX } }));
  assert.equal(again.status, 402); assert.equal((await again.json()).reason, "ALREADY_CLAIMED", "one transaction pays for one request");
  assert.equal((await pay(new Request("https://x", { headers: { "x-payment": "solana:abc" } }))).status, 402);
});

test("USDT TRC-20 guide: the published code pays an order once, from the right transfer only", async () => {
  const { TRC20_DOC } = await import("../worker/site/content/trc20-doc.js");
  const { tronHexToAddress } = await import("../src/index.js");
  const [main, grid] = TRC20_DOC.body.split("```js\n").slice(1).map(s => s.split("```")[0]);
  const lib = new URL("../src/index.js", import.meta.url).href;
  const dir = mkdtempSync(join(tmpdir(), "poc-"));
  writeFileSync(join(dir, "trc20.mjs"), main.replace('from "paidonchain"', `from ${JSON.stringify(lib)}`) + "\n" + grid + "\nexport { tronGrid };\n");
  const { openStore, claimTrc20Payment, tronGrid } = await import(pathToFileURL(join(dir, "trc20.mjs")).href);

  // txid, block, recipient and amount of a real USDT transfer (see multichain.test.js); sender and time are made up
  const TXID = "082d1660c6ce836bbadbdde1d4d829b17b306bec99bd643b50b15cabd8bea4c0", BLOCK = 88871458, SENT = 1765700000000;
  const me = "29228e5d382b7a2c2a0dbc05e6d6507f4dbb3bbe", payTo = await tronHexToAddress(me), from = "33".repeat(20);
  const log = (address, units) => ({ address, data: units.toString(16).padStart(64, "0"), topics: [TRANSFER_TOPIC.slice(2), from.padStart(64, "0"), me.padStart(64, "0")] });
  const USDT_HEX = "a614f803b6fd780986a42c78ec9c7f77e6ded13c";
  const info = (over = {}) => ({ id: TXID, blockNumber: BLOCK, blockTimeStamp: SENT, receipt: { result: "SUCCESS" }, log: [log(USDT_HEX, 3202511n)], ...over });
  const node = (i, { head = BLOCK + 30, solid = BLOCK + 5, seen } = {}) => async (url, init) => {
    seen?.push([String(url), init.headers]);
    const block = n => ({ block_header: { raw_data: { number: n } } });
    return Response.json(String(url).endsWith("/gettransactioninfobyid") ? i : String(url).includes("walletsolidity") ? block(solid) : block(head));
  };
  const db = openStore(":memory:");
  const order = (id, amount, created = SENT - 5000) => db.prepare("INSERT INTO orders (id, amount, created_at) VALUES (?, ?, ?)").run(id, amount, created);
  const claim = (orderId, fetch, extra = {}) => claimTrc20Payment(db, { orderId, txid: TXID, payTo, fetch, ...extra });
  for (const [id, amount, created] of [["a", "3.202511"], ["b", "3.202511"], ["low", "3.21"], ["over", "3"], ["old", "3.202511", SENT + 3600e3], ["race1", "7"], ["race2", "7"], ["custom", "5"]]) order(id, amount, created);

  assert.deepEqual(await claim("nope", node(info())), { status: "rejected", code: "UNKNOWN_ORDER" });
  assert.equal((await claim("a", node({}))).code, "NOT_FOUND");
  assert.deepEqual([(await claim("a", node(info(), { head: BLOCK + 3 }))).status, (await claim("a", node(info(), { head: BLOCK + 3 }))).code], ["retry", "PENDING"]);
  assert.equal((await claim("a", node(info(), { solid: BLOCK - 1 }))).code, "NOT_FINAL");
  assert.equal((await claim("a", node(info({ result: "FAILED", receipt: { result: "OUT_OF_ENERGY" }, log: [] })))).code, "FAILED_TX");
  assert.equal((await claim("a", node(info({ log: [log("11".repeat(20), 3202511n)] })))).code, "NO_TRANSFER", "look-alike token");
  const down = await claim("a", async () => new Response("busy", { status: 503 }));
  assert.equal(down.status, "retry"); assert.match(down.code, /^RPC_/);
  assert.equal((await claim("a", node(info()), { txid: "hello" })).code, "BAD_TX");
  assert.deepEqual([(await claim("low", node(info()))).code, (await claim("over", node(info()))).code, (await claim("old", node(info()))).code], ["UNDERPAID", "AMOUNT_MISMATCH", "OLDER_THAN_ORDER"]);

  const paid = await claim("a", node(info()), { txid: "0x" + TXID.toUpperCase() });
  assert.deepEqual(paid, { status: "paid", paid: "3.202511", payer: await tronHexToAddress(from), tx: TXID });
  assert.equal((await claim("a", node(info()))).status, "already_paid");
  assert.deepEqual(await claim("b", node(info())), { status: "rejected", code: "TX_ALREADY_USED" });
  assert.equal(db.prepare("SELECT status FROM orders WHERE id = 'b'").get().status, "open");

  const T2 = "ab".repeat(32), two = node(info({ id: T2, log: [log(USDT_HEX, 7000000n)] }));
  const race = await Promise.all(["race1", "race2"].map(o => claim(o, two, { txid: T2 })));
  assert.deepEqual(race.map(r => r.status).sort(), ["paid", "rejected"], "concurrent claims: one winner");

  const T3 = "cd".repeat(32), tok = "44".repeat(20), seen = [];
  const custom = await claim("custom", undefined, { txid: T3, token: await tronHexToAddress(tok), decimals: 18, fetch: node(info({ id: T3, log: [log(tok, 5n * 10n ** 18n)] })) });
  assert.equal(custom.status, "paid");
  globalThis.fetch = node({}, { seen });
  await claim("b", undefined, tronGrid("test-key"));
  assert.ok(seen.length && seen.every(([u, h]) => u.startsWith("https://api.trongrid.io/") && h["TRON-PRO-API-KEY"] === "test-key" && h["content-type"] === "application/json"));
});
