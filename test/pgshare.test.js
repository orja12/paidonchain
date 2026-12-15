import test from "node:test";
import assert from "node:assert/strict";
import { extractReceipt, parsePlaygroundParams, shareQuery, withoutSecrets, MAX_RECEIPT_BYTES } from "../site/src/pgshare.js";
import { REGISTRY } from "../src/registry.js";

const R = { v: 1, alg: "EdDSA", kid: "poc-2026-12", payload: { ok: true, order_id: "1042" }, sig: "abc" };

test("receipt files: bare receipt, API response, checkout, one-item list, BOM", () => {
  assert.deepEqual(extractReceipt(JSON.stringify(R)).receipt, R);
  assert.deepEqual(extractReceipt(JSON.stringify({ ok: true, receipt: R, request_id: "x" })).receipt, R);
  assert.deepEqual(extractReceipt(JSON.stringify({ checkout: { id: "chk_1", receipt: R } })).receipt, R);
  assert.deepEqual(extractReceipt(JSON.stringify([{ order_id: "1042", receipt: R }])).receipt, R);
  assert.deepEqual(extractReceipt("﻿" + JSON.stringify(R)).receipt, R);
  assert.ok(MAX_RECEIPT_BYTES >= 64 * 1024);
});

test("receipt files: bad JSON, nothing found, several receipts", () => {
  assert.match(extractReceipt("{not json").error, /valid JSON/);
  assert.match(extractReceipt(JSON.stringify({ keys: [] })).error, /No PaidOnChain receipt/);
  assert.match(extractReceipt(JSON.stringify({ payload: {}, sig: 5 })).error, /No PaidOnChain receipt/);
  assert.match(extractReceipt(JSON.stringify([R, R])).error, /2 receipts/);
});

test("link parameters: valid values pre-fill, advanced only when an advanced value is set", () => {
  const p = parsePlaygroundParams("?chain=base&token=USDC&tx=0xab&to=0x22&min=19.5", REGISTRY);
  assert.deepEqual(p.values, { chain: "base", token: "USDC", tx: "0xab", to: "0x22", min: "19.5" });
  assert.equal(p.advanced, false); assert.equal(p.any, true); assert.deepEqual(p.ignored, []);
  assert.equal(parsePlaygroundParams("?chain=bnb&bridged=1", REGISTRY).advanced, true);
  assert.equal(parsePlaygroundParams("?confirmations=12", REGISTRY).values.confirmations, "12");
  assert.equal(parsePlaygroundParams("?confirmations=12", REGISTRY).advanced, true);
  assert.equal(parsePlaygroundParams("?finality=finalized", REGISTRY).advanced, true);
  assert.equal(parsePlaygroundParams("?finality=latest&bridged=0", REGISTRY).advanced, false, "defaults don't open the panel");
  assert.equal(parsePlaygroundParams("?min_amount=5", REGISTRY).values.min, "5");
  assert.equal(parsePlaygroundParams("", REGISTRY).any, false);
});

test("link parameters: invalid values are ignored and reported, never applied", () => {
  const p = parsePlaygroundParams("?chain=nope&token=%3Cscript%3E&to=%22onmouseover%3D&min=1e9&confirmations=99&finality=soon&bridged=maybe", REGISTRY);
  assert.deepEqual(p.values, {});
  assert.deepEqual(p.ignored.sort(), ["bridged", "chain", "confirmations", "finality", "min", "to", "token"]);
  assert.equal(parsePlaygroundParams("?chain=__proto__", REGISTRY).values.chain, undefined);
  assert.equal(parsePlaygroundParams("?tx=" + "a".repeat(400), REGISTRY).values.tx, undefined);
});

test("API keys are never read from links and never written to them", () => {
  const p = parsePlaygroundParams("?chain=base&key=poc_secret&api_key=poc_secret", REGISTRY);
  assert.equal(p.hadSecret, true);
  assert.ok(!JSON.stringify(p.values).includes("poc_secret"));
  assert.equal(withoutSecrets("?chain=base&key=poc_secret&api_key=x&min=1"), "?chain=base&min=1");
  assert.equal(withoutSecrets("?key=x"), "");
  const q = shareQuery({ chain: "base", token: "USDC", tx: "0xab", to: "0x22", min: "19.5", bridged: false, confirmations: "", finality: "latest", key: "poc_secret", order: "o", claim: true });
  assert.equal(q, "chain=base&token=USDC&tx=0xab&to=0x22&min=19.5");
  assert.equal(shareQuery({ chain: "bnb", bridged: true, confirmations: "5", finality: "safe" }), "chain=bnb&bridged=1&confirmations=5&finality=safe");
});

test("a shared link round-trips to the same values", () => {
  const v = { chain: "tron", token: "USDT", tx: "cd".repeat(32), to: "TXYZ1234", min: "7.25", bridged: true, confirmations: "20", finality: "finalized" };
  assert.deepEqual(parsePlaygroundParams("?" + shareQuery(v), REGISTRY).values, v);
});
