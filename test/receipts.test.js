// Signed receipts: ephemeral keys generated per run. No real keys anywhere.
import test from "node:test";
import assert from "node:assert/strict";
import { signReceipt, checkVerifyReceipt, canonicalize, receiptSigningBytes, publicJwkFrom, RECEIPT_DOMAIN } from "../src/index.js";

async function keypair(kid) {
  const { privateKey } = await crypto.subtle.generateKey({ name: "Ed25519" }, true, ["sign", "verify"]);
  const priv = await crypto.subtle.exportKey("jwk", privateKey);
  return { priv, pub: publicJwkFrom(priv, kid), kid };
}
const NOW = Date.parse("2026-12-14T21:00:00Z");
const payload = { iss: "https://issuer.test", chain: "base", tx: "0x" + "ab".repeat(32), to: "0x" + "22".repeat(20), min_amount: "19", order_id: "1042", ok: true, code: null, paid: "19", confirmations: 12, block_number: 23000000, checked_at: "2026-12-14T21:00:00.000Z" };
const K1 = await keypair("k1"), K2 = await keypair("k2");
const jwks = { keys: [K1.pub] };
const good = await signReceipt({ payload, key: K1.priv, kid: "k1" });
const clone = o => JSON.parse(JSON.stringify(o));

test("canonical form: sorted keys, no whitespace, domain prefix", () => {
  assert.equal(canonicalize({ b: 1, a: "x", c: null, d: true }), '{"a":"x","b":1,"c":null,"d":true}');
  assert.equal(new TextDecoder().decode(receiptSigningBytes({ a: 1 })), RECEIPT_DOMAIN + '{"a":1}');
  assert.throws(() => canonicalize({ a: { nested: 1 } }));
  assert.throws(() => canonicalize({ a: 1.5 }));
  assert.throws(() => canonicalize({ a: 2 ** 60 }));
});
test("valid receipt verifies; kid and v are inside the signed payload", async () => {
  assert.equal(good.alg, "EdDSA"); assert.equal(good.payload.kid, "k1"); assert.equal(good.payload.v, 1);
  const r = await checkVerifyReceipt(good, { keys: jwks, orderId: "1042", tx: payload.tx.toUpperCase().replace("0X", "0x"), chain: "base", to: payload.to, requireOk: true, now: NOW });
  assert.deepEqual(r, { valid: true, payload: good.payload });
  assert.equal((await checkVerifyReceipt(JSON.stringify(good), { publicKey: K1.pub, now: NOW })).valid, true, "string input + single key");
  assert.equal((await checkVerifyReceipt(good, { keys: [K2.pub, K1.pub], orderId: 1042, now: NOW })).valid, true, "array of keys + numeric orderId");
});
test("tampered payload fields fail the signature", async () => {
  for (const [k, v] of [["order_id", "1043"], ["paid", "190"], ["ok", false], ["to", "0x" + "33".repeat(20)], ["checked_at", "2026-12-15T21:00:00.000Z"], ["extra", "x"]]) {
    const t = clone(good); t.payload[k] = v;
    assert.equal((await checkVerifyReceipt(t, { keys: jwks, now: NOW })).reason, "BAD_SIGNATURE", k);
  }
  const t = clone(good); t.sig = t.sig.slice(0, -2) + (t.sig.endsWith("AA") ? "BA" : "AA");
  assert.equal((await checkVerifyReceipt(t, { keys: jwks, now: NOW })).reason, "BAD_SIGNATURE", "sig bytes");
});
test("wrong order_id, tx, chain, to, requireOk", async () => {
  assert.equal((await checkVerifyReceipt(good, { keys: jwks, orderId: "9999", now: NOW })).reason, "ORDER_MISMATCH");
  assert.equal((await checkVerifyReceipt(good, { keys: jwks, tx: "0x" + "cd".repeat(32), now: NOW })).reason, "TX_MISMATCH");
  assert.equal((await checkVerifyReceipt(good, { keys: jwks, chain: "arbitrum", now: NOW })).reason, "CHAIN_MISMATCH");
  assert.equal((await checkVerifyReceipt(good, { keys: jwks, to: "0x" + "44".repeat(20), now: NOW })).reason, "TO_MISMATCH");
  const failed = await signReceipt({ payload: { ...payload, ok: false, code: "UNDERPAID", paid: "5" }, key: K1.priv, kid: "k1" });
  assert.equal((await checkVerifyReceipt(failed, { keys: jwks, now: NOW })).valid, true, "failure receipts are valid statements");
  assert.equal((await checkVerifyReceipt(failed, { keys: jwks, requireOk: true, now: NOW })).reason, "NOT_OK");
});
test("wrong key, unknown kid, kid swap, no keys", async () => {
  assert.equal((await checkVerifyReceipt(good, { keys: [{ ...K2.pub, kid: "k1" }], now: NOW })).reason, "BAD_SIGNATURE", "other key under same kid");
  assert.equal((await checkVerifyReceipt(good, { publicKey: K2.pub, now: NOW })).reason, "UNKNOWN_KID");
  assert.equal((await checkVerifyReceipt(good, { keys: { keys: [K2.pub] }, now: NOW })).reason, "UNKNOWN_KID");
  const swapped = clone(good); swapped.kid = "k2";
  assert.equal((await checkVerifyReceipt(swapped, { keys: { keys: [K1.pub, K2.pub] }, now: NOW })).reason, "KID_MISMATCH");
  assert.equal((await checkVerifyReceipt(good, { now: NOW })).reason, "NO_KEYS");
  assert.equal((await checkVerifyReceipt(good, { keys: [{ kty: "OKP", crv: "Ed25519", x: "bad!", kid: "k1" }], now: NOW })).reason, "BAD_SIGNATURE");
});
test("expiry and future dating", async () => {
  assert.equal((await checkVerifyReceipt(good, { keys: jwks, maxAgeSeconds: 3600, now: NOW + 3599e3 })).valid, true);
  assert.equal((await checkVerifyReceipt(good, { keys: jwks, maxAgeSeconds: 3600, now: NOW + 3601e3 })).reason, "EXPIRED");
  assert.equal((await checkVerifyReceipt(good, { keys: jwks, now: NOW - 301e3 })).reason, "FUTURE_DATED");
  assert.equal((await checkVerifyReceipt(good, { keys: jwks, now: new Date(NOW - 299e3) })).valid, true);
});
test("malformed receipts never throw", async () => {
  for (const bad of [null, 42, "not json", {}, { payload: {}, sig: 1 }, { ...good, v: 2 }, { ...good, alg: "RS256" }, { ...good, payload: { ...good.payload, v: 2 } }]) {
    const r = await checkVerifyReceipt(bad, { keys: jwks, now: NOW });
    assert.equal(r.valid, false);
    assert.ok(["MALFORMED", "UNSUPPORTED_VERSION", "UNSUPPORTED_ALG"].includes(r.reason), r.reason);
  }
});
test("signReceipt validates kid and key", async () => {
  await assert.rejects(signReceipt({ payload, key: K1.priv, kid: "bad kid!" }));
  await assert.rejects(signReceipt({ payload, key: K1.pub, kid: "k1" }), "public key cannot sign");
  const viaString = await signReceipt({ payload, key: JSON.stringify(K1.priv), kid: "k1" });
  assert.equal((await checkVerifyReceipt(viaString, { keys: jwks, now: NOW })).valid, true);
  assert.equal("d" in publicJwkFrom(K1.priv, "k1"), false, "public JWK never carries the private part");
});
