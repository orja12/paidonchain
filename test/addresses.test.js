// Server-side address watching: scanning (EVM logs, Bitcoin, Solana, Tron), verification of every candidate,
// matching to checkouts and meters, payment.unmatched, baselines, RPC range back-off, settings and API.
import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import W from "../worker/index.js";
import { Ledger } from "../cloud/ledger.js";
import { checkoutSpec } from "../cloud/checkout.js";
import { addressSpec, validRpcUrl, maskRpc } from "../cloud/addresses.js";
import { CHAINS, TRANSFER_TOPIC, toUnits } from "../src/index.js";

const fakeSql = () => { const db = new DatabaseSync(":memory:"); return { exec(q, ...b) { const st = db.prepare(q); const rows = /^\s*select/i.test(q) ? st.all(...b) : (st.run(...b), []); return { toArray: () => rows.map(r => ({ ...r })) }; } }; };
const fakeCtx = () => { let alarm = null; return { storage: { sql: fakeSql(), getAlarm: async () => alarm, setAlarm: async t => { alarm = t; }, deleteAlarm: async () => { alarm = null; } } }; };
const { privateKey } = await crypto.subtle.generateKey({ name: "Ed25519" }, true, ["sign", "verify"]);
const ENV = { RECEIPT_SIGNING_JWK: JSON.stringify({ ...(await crypto.subtle.exportKey("jwk", privateKey)), kid: "t-1" }) };
const pad = a => "0x" + a.toLowerCase().slice(2).padStart(64, "0");
const hex = n => "0x" + n.toString(16);
const USDC = CHAINS.base.usdc.toLowerCase();
const SHOP = "0x" + "5a".repeat(20), BUYER = "0x" + "b1".repeat(20), AGENT = "0x" + "a9".repeat(20);
const txh = n => "0x" + n.toString(16).padStart(64, "0");

// ---- a tiny fake EVM chain (JSON-RPC) ----
const chain = { head: 1000, transfers: [], getLogsFails: 0, calls: [] };
function addTransfer({ tx, from = BUYER, to = SHOP, amount, token = USDC, block = chain.head }) {
  chain.transfers.push({ tx, from, to, amount: toUnits(amount, 6), token, block });
}
const rc = tx => {
  const ts = chain.transfers.filter(t => t.tx === tx);
  if (!ts.length) return null;
  return { transactionHash: tx, status: "0x1", blockNumber: hex(ts[0].block), blockHash: "0x" + "cd".repeat(32),
    logs: ts.map((t, i) => ({ address: t.token, topics: [TRANSFER_TOPIC, pad(t.from), pad(t.to)], data: "0x" + t.amount.toString(16).padStart(64, "0"), logIndex: hex(i) })) };
};
const hooksSeen = [];
globalThis.fetch = async (u, o) => {
  const url = String(u);
  if (url.startsWith("https://hooks.example.com")) { hooksSeen.push(JSON.parse(o.body)); return new Response("ok"); }
  const b = JSON.parse(o.body), m = b.method;
  chain.calls.push(m);
  const ok = result => new Response(JSON.stringify({ jsonrpc: "2.0", id: 1, result }));
  if (m === "eth_blockNumber") return ok(hex(chain.head));
  if (m === "eth_getLogs") {
    if (chain.getLogsFails > 0) { chain.getLogsFails--; return new Response(JSON.stringify({ jsonrpc: "2.0", id: 1, error: { message: "block range too large" } })); }
    const f = b.params[0], from = Number(f.fromBlock), to = Number(f.toBlock), want = new Set(f.topics[2]);
    chain.lastRange = [from, to];
    return ok(chain.transfers.filter(t => t.block >= from && t.block <= to && want.has(pad(t.to))).map(t => ({ address: t.token, transactionHash: t.tx, blockNumber: hex(t.block), topics: [TRANSFER_TOPIC, pad(t.from), pad(t.to)], data: "0x" + t.amount.toString(16) })));
  }
  if (m === "eth_getTransactionReceipt") return ok(rc(b.params[0]));
  if (m === "eth_getBlockByNumber") return ok({ number: hex(chain.head), timestamp: "0x6700" });
  return ok(null);
};
const reset = () => { chain.head = 1000; chain.transfers = []; chain.getLogsFails = 0; chain.calls = []; hooksSeen.length = 0; };
const tick = async (l, blocks = 0) => {
  chain.head += blocks;
  l.sql.exec("UPDATE address_scans SET next_scan_at = 0"); l.sql.exec("UPDATE transfers SET next_try_at = 0 WHERE status = 'pending'");
  l.sql.exec("UPDATE watches SET next_check_at = 0 WHERE status = 'watching'"); l.sql.exec("UPDATE deliveries SET next_at = 0 WHERE status = 'pending'");
  await l.alarm();
};
const newLedger = async () => {
  const l = new Ledger(fakeCtx(), ENV);
  const r = await l.addresses.add(addressSpec({ chain: "base", address: SHOP }).spec, { issuer: "https://paidonchain.dev", account: "0123456789ab" });
  assert.ok(r.address.id.startsWith("adr_"));
  await tick(l);   // first scan: sets the starting block, reads no history
  return l;
};

test("addressSpec validates chain, address, tokens, native EVM needing an own RPC, label and match", () => {
  assert.deepEqual(addressSpec({ chain: "base", address: SHOP }).spec.tokens, Object.entries(CHAINS.base.tokens).filter(([, t]) => t.kind === "native").map(([s]) => s));
  assert.equal(addressSpec({ chain: "nope", address: SHOP }).error[0], "BAD_CHAIN");
  assert.equal(addressSpec({ chain: "base", address: "0x12" }).error[0], "BAD_TO");
  assert.equal(addressSpec({ chain: "base", address: SHOP, tokens: ["NOPE"] }).error[0], "BAD_TOKEN");
  assert.equal(addressSpec({ chain: "base", address: SHOP, tokens: ["native"] }).error[0], "RPC_REQUIRED");
  assert.deepEqual(addressSpec({ chain: "base", address: SHOP, tokens: ["native"] }, { hasAccountRpc: () => true }).spec.tokens, ["native"]);
  assert.deepEqual(addressSpec({ chain: "bitcoin", address: "bc1qar0srrr7xfkvy5l643lydnw9re59gtzzwf5mdq" }).spec.tokens, ["native"]);
  assert.equal(addressSpec({ chain: "base", address: SHOP, match: ["refunds"] }).error[0], "BAD_MATCH");
  assert.equal(addressSpec({ chain: "base", address: SHOP.toUpperCase().replace("0X", "0x") }).spec.address, SHOP, "EVM addresses are stored lowercase");
  assert.equal(validRpcUrl("https://base-mainnet.example.com/v2/KEY"), true);
  for (const bad of ["http://x.example.com", "https://127.0.0.1/", "https://localhost/", "https://u:p@x.example.com/", "https://[::1]/", "https://intranet/"]) assert.equal(validRpcUrl(bad), false, bad);
  assert.equal(maskRpc("https://base.example.com/v2/SECRETKEY?x=1"), "https://base.example.com/…");
});

test("EVM: one eth_getLogs per chain; a unique-amount transfer pays the open checkout (claimed, receipt, events)", async () => {
  reset();
  const l = await newLedger();
  assert.equal(chain.calls.filter(m => m === "eth_getLogs").length, 0, "the first scan only reads the head");
  const { checkout } = await l.hooks.checkouts.create(checkoutSpec({ title: "Plan", amount: "10", options: [{ chain: "base", token: "USDC", to: SHOP }] }).spec, { origin: "https://paidonchain.dev", limit: 25, handle: "0123456789ab" });
  const pay = checkout.options[0].amount;
  assert.notEqual(pay, "10", "a unique amount");
  addTransfer({ tx: txh(1), amount: pay, block: 1003 });
  await tick(l, 5);
  assert.deepEqual(chain.lastRange, [1001, 1005]);
  const t = l.addresses.transfers()[0];
  assert.equal(t.status, "matched"); assert.deepEqual(t.match, { kind: "checkout", ref: checkout.id }); assert.equal(t.amount, pay); assert.equal(t.from, BUYER);
  await tick(l, 3);   // the checkout's watch confirms
  const ck = l.hooks.checkouts.get(checkout.id);
  assert.equal(ck.status, "paid"); assert.equal(ck.tx, txh(1));
  assert.ok(l.get("base", txh(1)), "claimed for the checkout");
  assert.ok(l.hooks.listEvents(50).some(e => e.type === "checkout.paid"));
  assert.equal(l.usage.out().free_used, 1, "one verification billed for the match");
  // the same transaction seen again (overlapping scan) is not processed twice
  l.sql.exec("UPDATE address_scans SET cursor = 1000");
  await tick(l);
  assert.equal(l.addresses.transfers().length, 1);
});

test("unmatched, ambiguous and other-token transfers; already-claimed transactions are not reported", async () => {
  reset();
  const l = await newLedger();
  addTransfer({ tx: txh(2), amount: "3.5", block: 1001 });                                   // no checkout asks for 3.5
  addTransfer({ tx: txh(3), amount: "1", block: 1001, token: "0x" + "ee".repeat(20) });      // not the issuer contract: not a candidate
  await tick(l, 4);
  let ts = l.addresses.transfers();
  assert.equal(ts.length, 1); assert.equal(ts[0].status, "unmatched"); assert.equal(ts[0].reason, "NO_MATCH");
  const ev = l.hooks.listEvents(10).find(e => e.type === "payment.unmatched");
  assert.equal(ev.data.tx, txh(2)); assert.equal(ev.data.amount, "3.5"); assert.equal(ev.data.from, BUYER); assert.equal(ev.data.reason, "NO_MATCH");
  assert.equal(l.usage.out().free_used, 0, "unmatched detections are not billed");
  // two open checkouts asking for the same amount: ambiguous, nothing is paid
  for (let i = 0; i < 2; i++) await l.hooks.checkouts.create(checkoutSpec({ title: "x", amount: "7", unique_amount: false, options: [{ chain: "base", token: "USDC", to: SHOP }] }).spec, { origin: "https://paidonchain.dev", limit: 25, handle: "0123456789ab" });
  addTransfer({ tx: txh(4), amount: "7", block: 1005 });
  // a transaction already claimed through /v1/verify: recorded as matched to that claim, no event
  addTransfer({ tx: txh(5), amount: "9", block: 1005 });
  l.claim({ chain: "base", tx: txh(5), order_id: "order-9", result: { ok: true } });
  await tick(l, 3);
  ts = l.addresses.transfers();
  assert.equal(ts.find(t => t.tx === txh(4)).reason, "AMBIGUOUS");
  assert.equal(l.hooks.listEvents(10).find(e => e.type === "payment.unmatched" && e.data.tx === txh(4)).data.candidates.length, 2);
  assert.deepEqual(ts.find(t => t.tx === txh(5)).match, { kind: "claim", ref: "order-9" });
  assert.ok(!l.hooks.listEvents(20).some(e => e.type === "payment.unmatched" && e.data.tx === txh(5)));
});

test("meters: a sender who topped up one payer before is credited automatically", async () => {
  reset();
  const l = await newLedger();
  // first top-up through the API path: the claim records the agent's sender address
  addTransfer({ tx: txh(10), from: AGENT, amount: "5", block: 990 });
  const r0 = { ok: true, paid: "5", token: "USDC", decimals: 6, from: AGENT, senders: [AGENT], tokenAddress: USDC, confirmations: 10 };
  assert.ok((await l.meters.topup({ payer: "agent-7", chain: "base", tx: txh(10), to: SHOP, minAmount: "5", token: "USDC", r: r0, issuer: "https://paidonchain.dev", account: "0123456789ab", maxPayers: 5 })).credited);
  addTransfer({ tx: txh(11), from: AGENT, amount: "2.25", block: 1002 });
  await tick(l, 4);
  const t = l.addresses.transfers().find(x => x.tx === txh(11));
  assert.deepEqual(t.match, { kind: "meter", ref: "agent-7" });
  assert.equal(l.meters.detail("agent-7").meters[0].balance, "7.25");
  assert.ok(l.hooks.listEvents(20).some(e => e.type === "meter.topped_up" && e.data.tx === txh(11)));
  // match: [] records and reports only
  const r = await l.addresses.add(addressSpec({ chain: "base", address: SHOP, match: [] }).spec, { issuer: "https://paidonchain.dev" });
  assert.equal(r.existing, true);
  addTransfer({ tx: txh(12), from: AGENT, amount: "1", block: 1005 });
  await tick(l, 4);
  assert.equal(l.addresses.transfers().find(x => x.tx === txh(12)).status, "unmatched");
});

test("RPC errors back off and halve the block range; pending transfers are retried, never dropped silently", async () => {
  reset();
  const l = await newLedger();
  chain.getLogsFails = CHAINS.base.rpcs.length;   // every RPC in the failover list refuses the range
  await tick(l, 400);
  const s = l.sql.exec("SELECT * FROM address_scans").toArray()[0];
  assert.equal(s.errors, 1); assert.equal(s.range, 100); assert.equal(s.cursor, 1000, "the cursor does not move past unread blocks");
  assert.match(l.addresses.list()[0].last_error, /RPC_ERROR/);
  await tick(l);
  const s2 = l.sql.exec("SELECT * FROM address_scans").toArray()[0];
  assert.equal(s2.errors, 0); assert.equal(s2.cursor, 1100, "resumes with the smaller range");
  // a candidate whose receipt is not available yet stays pending and is retried
  addTransfer({ tx: txh(20), amount: "1", block: 1101 });
  chain.head = 1110;
  const saved = chain.transfers.splice(0);
  l.addresses.candidate(l.sql.exec("SELECT * FROM watched_addresses").toArray()[0], txh(20), "USDC");
  await l.addresses.processPending(Date.now());
  const p = l.addresses.transfers()[0];
  assert.equal(p.status, "pending"); assert.equal(p.reason, "NOT_FOUND"); assert.equal(p.attempts, 1);
  chain.transfers.push(...saved);
  await tick(l);
  assert.equal(l.addresses.transfers().find(x => x.tx === txh(20)).status, "unmatched");
});

test("Bitcoin, Solana and Tron: history before watching is a baseline; new transactions become candidates", async () => {
  const BTC = "bc1qar0srrr7xfkvy5l643lydnw9re59gtzzwf5mdq";
  const SOL = "9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM";
  const TRX = "TLa2f6VPqDgRE67v1736s7bJ8Ray5wYjU7";
  const state = { btc: [{ txid: "aa".repeat(32), vout: [{ scriptpubkey_address: BTC, value: 5000 }] }], sigs: [{ signature: "5".repeat(88) }], tron: [{ transaction_id: "cc".repeat(32), block_timestamp: Date.now() - 1000 }] };
  const prev = globalThis.fetch;
  globalThis.fetch = async (u, o) => {
    const url = String(u);
    if (url.includes(`/address/${BTC}/txs`)) return new Response(JSON.stringify(state.btc));
    if (url.includes("trongrid.io/v1/accounts/")) return new Response(JSON.stringify({ data: state.tron, success: true }));
    if (o?.body) {
      const b = JSON.parse(o.body);
      if (b.method === "getTokenAccountsByOwner") return new Response(JSON.stringify({ jsonrpc: "2.0", id: 1, result: { value: [{ pubkey: "Ata" + "1".repeat(40) }] } }));
      if (b.method === "getSignaturesForAddress") return new Response(JSON.stringify({ jsonrpc: "2.0", id: 1, result: b.params[1].until ? state.sigs.filter(s => s.signature !== b.params[1].until).slice(0, state.sigs.findIndex(s => s.signature === b.params[1].until)) : state.sigs }));
    }
    return new Response(JSON.stringify({ jsonrpc: "2.0", id: 1, result: null }));
  };
  try {
    const l = new Ledger(fakeCtx(), ENV);
    for (const [c, a, tokens] of [["bitcoin", BTC], ["solana", SOL, ["USDC"]], ["tron", TRX, ["USDT"]]]) {
      const v = addressSpec({ chain: c, address: a, tokens });
      assert.ok(v.spec, c + ": " + JSON.stringify(v.error));
      await l.addresses.add(v.spec, { issuer: "https://paidonchain.dev" });
    }
    l.sql.exec("UPDATE address_scans SET next_scan_at = 0");
    await l.addresses.run(Date.now());
    const first = l.addresses.transfers();
    assert.ok(first.filter(t => t.chain !== "tron").every(t => t.status === "ignored" && t.reason === "BEFORE_WATCH"), JSON.stringify(first));
    // new activity after the baseline
    state.btc.unshift({ txid: "bb".repeat(32), vout: [{ scriptpubkey_address: BTC, value: 7000 }] });
    state.btc.unshift({ txid: "dd".repeat(32), vout: [{ scriptpubkey_address: "bc1qother", value: 7000 }] });   // not to us
    state.sigs.unshift({ signature: "6".repeat(88) });
    l.sql.exec("UPDATE address_scans SET next_scan_at = 0");
    await l.addresses.run(Date.now());
    const pending = l.addresses.transfers({ status: "pending" }).map(t => t.chain + ":" + t.tx).sort();
    assert.ok(pending.includes("bitcoin:" + "bb".repeat(32)), JSON.stringify(pending));
    assert.ok(pending.includes("solana:" + "6".repeat(88)));
    assert.ok(!pending.some(p => p.includes("dd".repeat(32))));
  } finally { globalThis.fetch = prev; }
});

test("API: register, list (settings masked), transfers, limits, delete; per-account RPC settings", async () => {
  reset();
  const inst = new Map(), store = new Map();
  const env = { KV: { get: async k => store.get(k) ?? null, put: async (k, v) => store.set(k, v), delete: async k => store.delete(k) }, ...ENV };
  env.LEDGER = { idFromName: n => n, get: id => { if (!inst.has(id)) inst.set(id, new Ledger(fakeCtx(), env)); const l = inst.get(id); return { fetch: (u, o) => l.fetch(new Request(u, o)) }; } };
  const call = async (method, path, body) => { const r = await W.fetch(new Request("https://paidonchain.dev" + path, { method, headers: { "cf-connecting-ip": "3.3.3.3", "content-type": "application/json", ...(key ? { authorization: "Bearer " + key } : {}) }, body: body ? JSON.stringify(body) : undefined }), env); return { s: r.status, j: await r.json() }; };
  let key = null; key = (await call("POST", "/v1/keys")).j.api_key;
  let r = await call("POST", "/v1/addresses", { chain: "base", address: SHOP, label: "Shop" });
  assert.equal(r.s, 201); const id = r.j.address.id;
  assert.equal((await call("POST", "/v1/addresses", { chain: "base", address: SHOP })).s, 200, "registering again updates it");
  assert.equal((await call("POST", "/v1/addresses", { chain: "base", address: "0x1" })).j.code, "BAD_TO");
  assert.equal((await call("POST", "/v1/addresses", { chain: "base", address: SHOP, tokens: ["native"] })).j.code, "RPC_REQUIRED");
  assert.equal((await call("POST", "/v1/address-settings", { rpc: { base: "http://insecure.example.com" } })).j.code, "BAD_RPC");
  assert.equal((await call("POST", "/v1/address-settings", { rpc: { nope: "https://x.example.com" } })).j.code, "BAD_CHAIN");
  r = await call("POST", "/v1/address-settings", { rpc: { base: "https://base.example.com/v2/SECRET" } });
  assert.deepEqual(r.j.settings.rpc.base, ["https://base.example.com/…"], "the key in the URL is never echoed");
  assert.equal((await call("POST", "/v1/addresses", { chain: "base", address: SHOP, tokens: ["USDC", "native"] })).s, 200);
  const list = await call("GET", "/v1/addresses");
  assert.equal(list.j.addresses.length, 1); assert.deepEqual(list.j.addresses[0].tokens, ["USDC", "native"]); assert.ok(!JSON.stringify(list.j).includes("SECRET"));
  for (let i = 0; i < 2; i++) assert.equal((await call("POST", "/v1/addresses", { chain: "base", address: "0x" + String(i + 1).repeat(40) })).s, 201);
  assert.equal((await call("POST", "/v1/addresses", { chain: "base", address: "0x" + "9".repeat(40) })).j.code, "LIMIT_REACHED", "Free: 3 addresses");
  assert.equal((await call("GET", "/v1/transfers?status=bogus")).j.code, "BAD_STATUS");
  assert.equal((await call("GET", "/v1/transfers?address_id=" + id)).j.transfers.length, 0);
  assert.equal((await call("GET", "/v1/addresses/" + id)).j.address.label, "Shop");
  assert.equal((await call("DELETE", "/v1/addresses/" + id)).j.deleted, true);
  assert.equal((await call("GET", "/v1/addresses/" + id)).s, 404);
});
