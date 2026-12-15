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
    if (url.startsWith("https://paidonchain.alrudaini-omar.workers.dev")) return W.fetch(new Request(url, { ...o, headers: { ...(o.headers || {}), "cf-connecting-ip": "3.3.3.3" } }), env);
    const b = JSON.parse(o.body);
    const rc = { transactionHash: TX, status: "0x1", blockNumber: "0x64", logs: [{ address: CHAINS.base.usdc, topics: [TRANSFER_TOPIC, pad("0x" + "11".repeat(20)), pad(TO)], data: "0x" + (10000).toString(16).padStart(64, "0") }] };
    return new Response(JSON.stringify({ jsonrpc: "2.0", id: 1, result: b.method === "eth_blockNumber" ? "0x" + head.toString(16) : rc }));
  };
  const apiKey = (await (await fetch("https://paidonchain.alrudaini-omar.workers.dev/v1/keys", { method: "POST" })).json()).api_key;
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
