// Monero (XMR) verification.
//
// Two independent sources of truth, neither produced by our own code:
//   1. test/fixtures/monero-crypto-vectors.txt: Monero's own crypto test vectors (tests/crypto/tests.txt).
//   2. test/fixtures/monero-regtest.json: real transactions, transaction keys and OutProofV2 signatures made
//      by monerod + monero-wallet-rpc on a private regtest chain (scripts/monero-regtest-fixtures.mjs),
//      with the node's answers captured verbatim and the wallet's own check_tx_key result as the expectation.
// The tests replay the node's answers through a mocked fetch, so they run offline.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { verifyPayment, paymentURI, listChains, parseMoneroAddress, CHAINS, fromUnits } from "../src/index.js";
import { keccak256 } from "../src/keccak.js";
import { G, L, mul, add, encode, decode, scalar, bytesToInt, intToBytes } from "../src/ed25519.js";
import { hexToBytes, bytesToHex, hashToScalar, generateKeyDerivation, derivePublicKey, deriveViewTag, moneroBase58Decode, parseMoneroTx, moneroTxid } from "../src/monero.js";

const F = JSON.parse(readFileSync(new URL("./fixtures/monero-regtest.json", import.meta.url), "utf8"));
const VECTORS = readFileSync(process.env.MONERO_VECTORS || new URL("./fixtures/monero-crypto-vectors.txt", import.meta.url), "utf8");
const TX = Object.fromEntries(F.txs.map(t => [t.name, t]));
const te = new TextEncoder();
const code = async (p, c) => { await assert.rejects(p, e => { assert.equal(e.code, c, e.message); return true; }); };

/** A Monero node that answers with a captured snapshot. `calls` records what was asked. */
const node = (snap, calls = []) => async (url, init) => {
  const path = new URL(url).pathname;
  calls.push({ url, path, body: JSON.parse(init.body) });
  return new Response(JSON.stringify(path === "/get_height" ? snap.get_height : snap.get_transactions), { headers: { "content-type": "application/json" } });
};
const check = (t, opts, snap = t.mined_10) => verifyPayment({ chain: "monero", tx: t.txid, to: t.to, minAmount: t.amount, fetch: node(snap), ...opts });
const proofFor = (t, address = t.to, message = "order-1001") => t.proofs.find(p => p.address === address && p.message === message).signature;
const methods = t => ({ tx_key: { txKey: t.tx_key }, tx_proof: { txProof: proofFor(t), proofMessage: "order-1001" }, view_key: { viewKey: F.merchant.view_key } });

// ------------------------------------------------------------------ primitives
test("keccak256 is original Keccak, not SHA3", () => {
  assert.equal(bytesToHex(keccak256(new Uint8Array(0))), "c5d2460186f7233c927e7db2dcc703c0e500b653ca82273b7bfad8045d85a470");
  assert.equal(bytesToHex(keccak256(te.encode("abc"))), "4e03657aea45a94fc7d47ba826c8d667c0d1e6e33a64a036ec44f58fa12d6c45");
  const long = new Uint8Array(300).map((_, i) => i & 0xff);   // more than two 136-byte blocks
  assert.equal(bytesToHex(keccak256(long)).length, 64);
  assert.notEqual(bytesToHex(keccak256(long)), bytesToHex(keccak256(long.subarray(0, 299))));
});

test("Monero's own crypto vectors: keys, scalars, hash_to_scalar, derivations, output keys, view tags", () => {
  const seen = {};
  for (const line of VECTORS.split("\n")) {
    if (!line || line.startsWith("#")) continue;
    const [op, ...a] = line.trim().split(/\s+/);
    const yes = v => v === "true";
    if (op === "check_key") assert.equal(!!decode(hexToBytes(a[0])), yes(a[1]), line);
    else if (op === "check_scalar") assert.equal(scalar(hexToBytes(a[0])) !== null, yes(a[1]), line);
    else if (op === "hash_to_scalar") assert.equal(bytesToHex(intToBytes(hashToScalar(hexToBytes(a[0] === "x" ? "" : a[0])))), a[1], line);
    else if (op === "secret_key_to_public_key") {
      const k = scalar(hexToBytes(a[0]));
      assert.equal(k !== null, yes(a[1]), line);
      if (k !== null) assert.equal(bytesToHex(encode(mul(k, G))), a[2], line);
    } else if (op === "generate_key_derivation") {
      const d = generateKeyDerivation(hexToBytes(a[0]), bytesToInt(hexToBytes(a[1])));
      assert.equal(!!d, yes(a[2]), line);
      if (d) assert.equal(bytesToHex(d), a[3], line);
    } else if (op === "derive_public_key") {
      const p = derivePublicKey(hexToBytes(a[0]), Number(a[1]), hexToBytes(a[2]));
      assert.equal(!!p, yes(a[3]), line);
      if (p) assert.equal(bytesToHex(p), a[4], line);
    } else if (op === "derive_view_tag") assert.equal(deriveViewTag(hexToBytes(a[0]), Number(a[1])), parseInt(a[2], 16), line);
    else continue;
    seen[op] = (seen[op] || 0) + 1;
  }
  for (const op of ["check_key", "check_scalar", "hash_to_scalar", "secret_key_to_public_key", "generate_key_derivation", "derive_public_key", "derive_view_tag"]) assert.ok(seen[op] >= 60, `${op}: ${seen[op]} vectors`);
});

test("addresses: standard, subaddress, integrated; checksum and network are enforced", () => {
  const std = parseMoneroAddress(F.merchant.address), sub = parseMoneroAddress(F.merchant.subaddresses[0]), int = parseMoneroAddress(F.merchant.integrated.address);
  assert.equal(std.type, "standard"); assert.equal(sub.type, "subaddress"); assert.equal(int.type, "integrated");
  assert.equal(int.paymentId, F.merchant.integrated.payment_id);
  assert.equal(int.spendKey, std.spendKey, "an integrated address is the standard address plus a payment id");
  assert.equal(std.paymentId, null);
  // the fixture's view key is the private key behind the standard address's public view key
  assert.equal(bytesToHex(encode(mul(bytesToInt(hexToBytes(F.merchant.view_key)), G))), std.viewKey);
  const a = F.merchant.address;
  assert.equal(parseMoneroAddress(a.slice(0, -1) + (a.endsWith("8") ? "9" : "8")), null, "bad checksum");
  assert.equal(parseMoneroAddress(a, "stagenet"), null, "mainnet address on stagenet");
  assert.equal(parseMoneroAddress(a.slice(0, 50)), null);
  assert.equal(parseMoneroAddress("0x1111111111111111111111111111111111111111"), null);
  assert.equal(parseMoneroAddress(""), null);
  assert.equal(moneroBase58Decode("zzzzzzzzzzz"), null, "block overflow");
  assert.equal(moneroBase58Decode("1111"), null, "impossible block length");
});

// ------------------------------------------------------------------ real transactions
test("fixtures come from real Monero software and cover every address type", () => {
  assert.match(F.monero_version, /^0\.18\./);
  assert.deepEqual(Object.keys(TX), ["standard", "subaddress", "integrated", "multi", "two-outputs", "locked"]);
  assert.equal(TX.multi.tx_key.length, 64 * 5, "multi-destination payment has additional transaction keys");
});

for (const name of ["standard", "subaddress", "integrated", "multi", "two-outputs"]) {
  test(`${name}: tx key, OutProofV2 and view key all agree with Monero's own wallet`, async () => {
    const t = TX[name];
    for (const [mode, opts] of Object.entries(methods(t))) {
      const r = await check(t, opts);
      assert.equal(r.ok, true, `${mode}: ${r.code} ${r.reason}`);
      assert.equal(r.paid, fromUnits(t.wallet_check_tx_key.received, 12), mode);
      assert.equal(r.paid, t.amount, mode);
      assert.equal(r.confirmations, t.wallet_check_tx_key.confirmations, mode);
      assert.equal(r.proof, mode);
      assert.equal(r.token, "XMR"); assert.equal(r.decimals, 12); assert.equal(r.tokenAddress, null);
      assert.equal(r.from, null, "Monero never reveals the sender"); assert.deepEqual(r.senders, []);
      assert.equal(r.overpaid, false);
      assert.equal(r.addressType, parseMoneroAddress(t.to).type);
      assert.ok(Number.isSafeInteger(r.blockNumber) && /^\d{4}-/.test(r.blockTime));
      assert.equal(r.outputs.length, name === "two-outputs" ? 2 : 1);
      for (const o of r.outputs) assert.match(o.key, /^[0-9a-f]{64}$/);
    }
  });
}

test("the node is asked only for the transaction and the height; secrets never leave the process", async () => {
  const t = TX.standard, calls = [];
  await verifyPayment({ chain: "monero", tx: t.txid, to: t.to, minAmount: t.amount, viewKey: F.merchant.view_key, fetch: node(t.mined_10, calls) });
  assert.deepEqual(calls.map(c => c.path), ["/get_transactions", "/get_height"]);
  assert.deepEqual(calls[0].body, { txs_hashes: [t.txid], decode_as_json: false, prune: true });
  assert.deepEqual(calls[1].body, {});
  const sent = JSON.stringify(calls);
  for (const secret of [F.merchant.view_key, t.tx_key, t.to]) assert.ok(!sent.includes(secret));
});

test("confirmations: mempool and shallow blocks are PENDING, and say what was seen", async () => {
  const t = TX.standard, k = { txKey: t.tx_key };
  const pool = await check(t, k, t.pool);
  assert.equal(pool.code, "PENDING"); assert.equal(pool.confirmations, 0); assert.equal(pool.reason, "0/10 confirmations"); assert.equal(pool.paid, "1.5");
  const one = await check(t, k, t.mined_1);
  assert.equal(one.code, "PENDING"); assert.equal(one.confirmations, 1);
  assert.equal((await check(t, { ...k, minConfirmations: 1 }, t.mined_1)).ok, true);
  assert.equal((await check(t, { ...k, minConfirmations: 11 })).code, "PENDING");
  // a pool transaction whose inputs the node has also seen spent elsewhere
  const ds = structuredClone(t.pool); ds.get_transactions.txs[0].double_spend_seen = true;
  assert.match((await check(t, k, ds)).reason, /conflicting spend/);
  // the tip is never trusted from the transaction entry itself
  const lie = structuredClone(t.mined_1); lie.get_transactions.txs[0].confirmations = 9999;
  assert.equal((await check(t, k, lie)).code, "PENDING");
});

test("full (unpruned) and pruned node answers verify identically", async () => {
  const t = TX.standard;
  assert.equal(t.mined_1_full.get_transactions.txs[0].pruned_as_hex, "");
  const a = await check(t, { txKey: t.tx_key, minConfirmations: 1 }, t.mined_1_full), b = await check(t, { txKey: t.tx_key, minConfirmations: 1 }, t.mined_1);
  assert.equal(a.ok, true); assert.deepEqual(a, b);
});

test("amounts: underpaid, overpaid, 12 decimals", async () => {
  const t = TX.standard, k = { txKey: t.tx_key };
  const u = await check(t, { ...k, minAmount: "1.500000000001" });
  assert.equal(u.code, "UNDERPAID"); assert.equal(u.paid, "1.5");
  assert.equal((await check(t, { ...k, minAmount: "1.2" })).overpaid, true);
  await code(check(t, { ...k, minAmount: "0.0000000000001" }), "BAD_AMOUNT");
  await code(check(t, { ...k, minAmount: "0" }), "BAD_AMOUNT");
});

test("a multi-destination transaction pays each recipient exactly its own outputs", async () => {
  const t = TX.multi;
  const main = await check(t, { txKey: t.tx_key, to: F.merchant.address, minAmount: "0.1" });
  assert.equal(main.ok, true); assert.equal(main.paid, "0.1");
  const other = await check(t, { txKey: t.tx_key, to: F.other.address, minAmount: "0.3" });
  assert.equal(other.ok, true); assert.equal(other.paid, "0.3");
  // the other recipient's own view key sees only its 0.3, never the merchant's outputs
  const own = await check(t, { viewKey: F.other.view_key, to: F.other.address, minAmount: "0.3" });
  assert.equal(own.paid, "0.3");
  assert.equal((await check(t, { txProof: proofFor(t, F.other.address, ""), to: F.other.address, minAmount: "0.3" })).paid, "0.3");
  assert.equal((await check(t, { txKey: t.tx_key, minAmount: "0.5" })).code, "UNDERPAID", "0.4 went to this subaddress, not 0.5");
  // only the main key (no additional keys): the subaddress output can no longer be opened
  assert.equal((await check(t, { txKey: t.tx_key.slice(0, 64) })).code, "PROOF_MISMATCH");
});

test("integrated addresses bind the payment id", async () => {
  const i = TX.integrated, s = TX.standard;
  // paid to the integrated address: the underlying standard address was paid too
  assert.equal((await check(i, { txKey: i.tx_key, to: F.merchant.address })).ok, true);
  // paid to the plain standard address: NOT a payment to the integrated address (different payment id)
  for (const opts of [{ txKey: s.tx_key }, { viewKey: F.merchant.view_key }, { txProof: proofFor(s, s.to, "") }]) {
    const r = await check(s, { ...opts, to: F.merchant.integrated.address });
    assert.equal(r.code, "NO_TRANSFER"); assert.match(r.reason, /payment id/);
  }
});

test("a proof for the wrong transaction, address or message proves nothing", async () => {
  const s = TX.standard, sub = TX.subaddress;
  // someone else's transaction key
  assert.equal((await check(s, { txKey: sub.tx_key })).code, "PROOF_MISMATCH");
  // the right key, but an address this transaction does not pay
  const wrongTo = await check(s, { txKey: s.tx_key, to: F.other.address });
  assert.equal(wrongTo.code, "NO_TRANSFER"); assert.deepEqual(wrongTo.outputs, []);
  assert.equal((await check(s, { txKey: s.tx_key, to: F.merchant.subaddresses[0] })).code, "PROOF_MISMATCH");
  assert.equal((await check(sub, { txKey: sub.tx_key, to: F.merchant.address })).code, "PROOF_MISMATCH");
  assert.equal((await check(sub, { txKey: sub.tx_key, to: F.merchant.subaddresses[1] })).code, "PROOF_MISMATCH", "a different subaddress of the same wallet");
  // OutProofV2: bound to the message, the address and the transaction
  assert.equal((await check(s, { txProof: proofFor(s), proofMessage: "order-1002" })).code, "PROOF_MISMATCH");
  assert.equal((await check(s, { txProof: proofFor(s) })).code, "PROOF_MISMATCH", "message omitted");
  assert.equal((await check(s, { txProof: proofFor(s, s.to, "") })).ok, true, "a proof made without a message");
  assert.equal((await check(s, { txProof: proofFor(s), proofMessage: "order-1001", to: F.other.address })).code, "PROOF_MISMATCH");
  assert.equal((await check(s, { txProof: proofFor(TX.integrated, TX.integrated.to), proofMessage: "order-1001" })).code, "PROOF_MISMATCH", "another transaction's proof");
  assert.equal((await check(TX.multi, { txProof: proofFor(s), proofMessage: "order-1001" })).code, "PROOF_MISMATCH", "wrong number of signatures");
  // a view key of another wallet is refused before any network call
  await code(check(s, { viewKey: F.other.view_key }), "BAD_VIEW_KEY");
  await code(check(sub, { viewKey: F.other.view_key }), "BAD_VIEW_KEY");
});

test("unlock_time: a time-locked payment is not accepted", async () => {
  const t = TX.locked;
  for (const opts of Object.values(methods(t))) {
    const r = await check(t, opts);
    assert.equal(r.ok, false); assert.equal(r.code, "TIME_LOCKED"); assert.equal(r.paid, "0.6"); assert.match(r.reason, /100000/);
  }
});

// ------------------------------------------------------------------ hostile inputs
/** Rebuild a captured transaction with edited fields and the transaction id those bytes really hash to. */
function forge(t, edit) {
  const snap = structuredClone(t.mined_10), e = snap.get_transactions.txs[0];
  const bytes = hexToBytes(e.pruned_as_hex), tx = parseMoneroTx(bytes);
  edit(bytes, tx);   // tx.vout[n].key, tx.ecdh[n] and tx.commitments[n] are views into `bytes`
  const txid = moneroTxid(bytes, tx, hexToBytes(e.prunable_hash));
  e.pruned_as_hex = bytesToHex(bytes); e.tx_hash = txid;
  return { snap, txid, tx };
}
const viewTagIndex = (bytes, out) => out.key.byteOffset - bytes.byteOffset + 32;

test("a node cannot invent transaction contents: the bytes must hash to the txid", async () => {
  const t = TX.standard, k = { txKey: t.tx_key };
  const tamper = structuredClone(t.mined_10), e = tamper.get_transactions.txs[0];
  const i = e.pruned_as_hex.length - 70;   // inside the last output commitment
  e.pruned_as_hex = e.pruned_as_hex.slice(0, i) + (e.pruned_as_hex[i] === "0" ? "1" : "0") + e.pruned_as_hex.slice(i + 1);
  await code(check(t, k, tamper), "RPC_BAD_RESPONSE");
  const swapped = structuredClone(TX.subaddress.mined_10);   // a real transaction, but not the one asked for
  await code(check(t, k, swapped), "RPC_BAD_RESPONSE");
  swapped.get_transactions.txs[0].tx_hash = t.txid;
  await code(check(t, k, swapped), "RPC_BAD_RESPONSE");
  const noHash = structuredClone(t.mined_10); delete noHash.get_transactions.txs[0].prunable_hash;
  await code(check(t, k, noHash), "RPC_BAD_RESPONSE");
  const cut = structuredClone(t.mined_10); cut.get_transactions.txs[0].pruned_as_hex = e.pruned_as_hex.slice(0, 200);
  await code(check(t, k, cut), "RPC_BAD_RESPONSE");
  for (const hex of ["", "zz", "abc"]) { const b = structuredClone(t.mined_10); b.get_transactions.txs[0].pruned_as_hex = hex; b.get_transactions.txs[0].as_hex = ""; await code(check(t, k, b), "RPC_BAD_RESPONSE"); }
});

test("a forged amount is rejected: the decrypted amount must open the commitment", async () => {
  const t = TX.standard;
  // The payer re-encrypts a larger amount for the merchant's output but cannot change the commitment to match.
  const { snap, txid } = forge(t, (bytes, tx) => { const n = tx.vout.length - 1; tx.ecdh[n][0] ^= 0xff; tx.ecdh[0][0] ^= 0xff; });
  for (const opts of [{ txKey: t.tx_key }, { viewKey: F.merchant.view_key }]) {
    const r = await check(t, { ...opts, tx: txid }, snap);
    assert.equal(r.code, "NO_TRANSFER"); assert.match(r.reason, /does not match its commitment/); assert.equal(r.paid, undefined);
  }
});

test("a transaction key must be bound to the transaction (stricter than Monero's check_tx_key)", async () => {
  // Attack: the payer picks a key r' unrelated to the transaction's public key R and builds an output from it.
  // Monero's check_tx_key (which never compares r'*G with R) would report it as paid, but the merchant's
  // wallet scans with R and would never see the output. We refuse the proof.
  const t = TX.standard, addr = parseMoneroAddress(t.to), amount = 1500000000000n;
  const rPrime = 0x1234567890abcdef1234567890abcdef1234567890abcdefn % L;
  const D = generateKeyDerivation(hexToBytes(addr.viewKey), rPrime);
  const { snap, txid } = forge(t, (bytes, tx) => {
    const n = 0, out = tx.vout[n], cat = (...p) => Uint8Array.from(p.flatMap(x => [...x]));
    const hs = intToBytes(hashToScalar(cat(D, [n])));
    out.key.set(derivePublicKey(D, n, hexToBytes(addr.spendKey)));
    if (out.viewTag !== null) bytes[viewTagIndex(bytes, out)] = deriveViewTag(D, n);
    const pad = keccak256(cat(te.encode("amount"), hs));
    tx.ecdh[n].set(intToBytes(amount, 8).map((x, i) => x ^ pad[i]));
    const mask = hashToScalar(cat(te.encode("commitment_mask"), hs));
    const H = decode(hexToBytes("8b655970153799af2aeadc9ff1add0ea6c7251d54154cfa92c173a0dd39c1f94"));
    tx.commitments[n].set(encode(add(mul(mask, G), mul(amount, H))));
  });
  const forgedKey = bytesToHex(intToBytes(rPrime));
  const r = await check(t, { tx: txid, txKey: forgedKey }, snap);
  assert.equal(r.ok, false); assert.equal(r.code, "PROOF_MISMATCH");
  // and the merchant's view key agrees: the forged output is not a payment its wallet can see
  assert.equal((await check(t, { tx: txid, viewKey: F.merchant.view_key, minAmount: "2" }, snap)).code, "UNDERPAID", "only the genuine 1.5 output counts");
});

test("unknown transaction formats fail closed with UNSUPPORTED_TX", async () => {
  const t = TX.standard, e = t.mined_10.get_transactions.txs[0], k = { txKey: t.tx_key };
  const tx = parseMoneroTx(hexToBytes(e.pruned_as_hex));
  assert.equal(tx.type, 6, "current wallets make RingCT type 6 (Bulletproofs+)");
  const edit = f => { const s = structuredClone(t.mined_10), b = hexToBytes(e.pruned_as_hex); f(b); s.get_transactions.txs[0].pruned_as_hex = bytesToHex(b); return s; };
  await code(check(t, k, edit(b => { b[tx.prefixEnd] = 7; })), "UNSUPPORTED_TX");    // a future RingCT type
  await code(check(t, k, edit(b => { b[tx.prefixEnd] = 0; })), "UNSUPPORTED_TX");    // miner transaction
  await code(check(t, k, edit(b => { b[tx.prefixEnd] = 2; })), "UNSUPPORTED_TX");    // pre-2019 amount encoding
  await code(check(t, k, edit(b => { b[0] = 1; })), "UNSUPPORTED_TX");               // version 1
  await code(check(t, k, edit(b => { b[0] = 3; })), "UNSUPPORTED_TX");               // a future version
});

test("node failures are RPC errors, never a verdict; failover tries the next node", async () => {
  const t = TX.standard, k = { txKey: t.tx_key };
  assert.equal((await verifyPayment({ chain: "monero", tx: F.not_found.txid, to: t.to, minAmount: "1", ...k, fetch: node(F.not_found) })).code, "NOT_FOUND");
  assert.equal((await check(t, k, { get_transactions: { status: "OK", txs: [] }, get_height: t.mined_10.get_height })).code, "NOT_FOUND");
  await code(check(t, k, { get_transactions: { status: "BUSY" }, get_height: t.mined_10.get_height }), "RPC_ERROR");
  await code(check(t, k, { get_transactions: t.mined_10.get_transactions, get_height: { status: "BUSY" } }), "RPC_BAD_RESPONSE");
  await code(check(t, k, { get_transactions: t.mined_10.get_transactions, get_height: { status: "OK", height: "x" } }), "RPC_BAD_RESPONSE");
  const noHeight = structuredClone(t.mined_10); delete noHeight.get_transactions.txs[0].block_height;
  await code(check(t, k, noHeight), "RPC_BAD_RESPONSE");
  await code(check(t, { ...k, fetch: async () => new Response("nope", { status: 500 }) }), "RPC_HTTP");
  await code(check(t, { ...k, fetch: async () => new Response("<html>") }), "RPC_BAD_RESPONSE");
  const good = node(t.mined_10), seen = [];
  const r = await check(t, { ...k, rpc: ["https://down.example", "https://up.example:18081"], fetch: (u, i) => { seen.push(new URL(u).host); return u.startsWith("https://down") ? Promise.reject(new Error("refused")) : good(u, i); } });
  assert.equal(r.ok, true); assert.deepEqual(seen, ["down.example", "up.example:18081", "down.example", "up.example:18081"]);
});

test("input validation happens before any network call", async () => {
  const t = TX.standard, never = async () => { throw new Error("network must not be reached"); };
  const v = o => verifyPayment({ chain: "monero", tx: t.txid, to: t.to, minAmount: "1", fetch: never, ...o });
  await code(v({}), "PROOF_REQUIRED");
  await code(v({ txKey: t.tx_key, viewKey: F.merchant.view_key }), "PROOF_REQUIRED");
  await code(v({ txKey: t.tx_key, txProof: proofFor(t) }), "PROOF_REQUIRED");
  for (const txKey of ["abc", "zz".repeat(32), t.tx_key + "ab", "00".repeat(32), "ff".repeat(32)]) await code(v({ txKey }), "BAD_TX_KEY");
  for (const txProof of ["hello", "OutProofV1" + proofFor(t).slice(10), proofFor(t).slice(0, -1), "InProofV2" + proofFor(t).slice(9), proofFor(t).slice(0, 20) + "0" + proofFor(t).slice(21)]) await code(v({ txProof }), "BAD_TX_PROOF");
  await code(v({ txKey: t.tx_key, proofMessage: "order-1" }), "BAD_TX_PROOF");
  await code(v({ txProof: proofFor(t), proofMessage: "x".repeat(1025) }), "BAD_TX_PROOF");
  for (const viewKey of ["abc", "ff".repeat(32), "00".repeat(32), t.tx_key]) await code(v({ viewKey }), "BAD_VIEW_KEY");
  await code(v({ txKey: t.tx_key, to: "0x1111111111111111111111111111111111111111" }), "BAD_TO");
  await code(v({ txKey: t.tx_key, to: t.to.slice(0, -2) + "zz" }), "BAD_TO");
  await code(v({ txKey: t.tx_key, tx: "0x" + t.txid }), "BAD_TX");
  await code(v({ txKey: t.tx_key, tx: t.txid.slice(2) }), "BAD_TX");
  await code(v({ txKey: t.tx_key, finality: "finalized" }), "BAD_FINALITY");
  await code(v({ txKey: t.tx_key, token: "USDC" }), "BAD_TOKEN");
  await code(v({ txKey: t.tx_key, minConfirmations: 0 }), "BAD_CONFIRMATIONS");
  assert.equal((await verifyPayment({ chain: "monero", tx: t.txid.toUpperCase(), to: t.to, minAmount: "1", token: "native", txKey: t.tx_key.toUpperCase(), fetch: node(t.mined_10) })).tx, t.txid, "hex is case-insensitive");
});

test("registry, chain list and payment URI", () => {
  const c = CHAINS.monero;
  assert.equal(c.family, "monero"); assert.deepEqual(c.native, { symbol: "XMR", decimals: 12 }); assert.equal(c.confirmations, 10); assert.equal(c.defaultToken, "native");
  assert.deepEqual(c.tokens, {});
  const listed = listChains().find(x => x.key === "monero");
  assert.deepEqual(listed.proof, ["txKey", "txProof", "viewKey"]); assert.equal(listed.testnet, false); assert.equal(listed.confirmations, 10);
  assert.ok(listChains().filter(x => x.key !== "monero").every(x => x.proof === null), "no other chain needs a proof");
  assert.equal(paymentURI({ chain: "monero", to: F.merchant.address, amount: "0.25" }), `monero:${F.merchant.address}?tx_amount=0.25`);
  assert.equal(paymentURI({ chain: "monero", to: F.merchant.subaddresses[0] }), `monero:${F.merchant.subaddresses[0]}`);
  assert.throws(() => paymentURI({ chain: "monero", to: "bc1qar0srrr7xfkvy5l643lydnw9re59gtzzwf5mdq" }), e => e.code === "BAD_TO");
  assert.throws(() => paymentURI({ chain: "monero", to: F.merchant.address, amount: "0.0000000000001" }), e => e.code === "BAD_AMOUNT");
});

test("the Monero options do nothing on the 27 public-ledger networks", async () => {
  const others = Object.values(CHAINS).filter(c => !c.testnet && c.family !== "monero");
  assert.equal(others.length, 27);
  assert.deepEqual(Object.fromEntries(["evm", "solana", "tron", "bitcoin"].map(f => [f, others.filter(c => c.family === f).length])), { evm: 24, solana: 1, tron: 1, bitcoin: 1 });
  const r = await verifyPayment({ chain: "mock", tx: "0x" + "ab".repeat(32), to: "0x1111111111111111111111111111111111111111", minAmount: "1", viewKey: "junk", txKey: "junk", txProof: "junk" });
  assert.equal(r.code, "NOT_FOUND");
});
