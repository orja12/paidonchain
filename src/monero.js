// Monero (XMR) verification. Zero dependencies.
//
// Monero hides amounts (RingCT), recipients (one-time stealth addresses) and senders (ring signatures),
// so "read the chain" is not enough: someone has to supply a secret that opens ONE side of the payment.
// Exactly one of these is required:
//
//   txKey    the payer's transaction private key (their wallet shows it as "tx key" / "transaction key")
//   txProof  an OutProofV2 string from the payer's wallet (`get_tx_proof <txid> <address> [message]`)
//   viewKey  the RECIPIENT's private view key. It reveals every incoming payment of that wallet, so it
//            is meant for your own process only. PaidOnChain's hosted API refuses it.
//
// What is checked, in this order:
//   1. The node's raw transaction bytes hash to the txid that was asked for (a node cannot invent contents).
//   2. A payer proof is bound to the transaction's public key (so the recipient's own wallet sees the
//      same outputs), or the view key belongs to the address.
//   3. The one-time output key is the one derived for `to` (standard address, subaddress or integrated).
//   4. The decrypted amount opens the output's Pedersen commitment (a made-up amount is rejected).
//   5. unlock_time is zero, and the transaction has enough confirmations according to the node.
//
// What is NOT checked: who sent it (unknowable), ring signatures and range proofs (the node's job, as
// with every chain), and whether another transaction reuses the same one-time output key (the "burning
// bug": only one of them is spendable). `outputs[].key` is returned so you can store and de-duplicate it.
import { PaidOnChainError, restCall, fromUnits } from "./core.js";
import { keccak256 } from "./keccak.js";
import { G, add, mul, mul8, encode, decode, scReduce, scalar, bytesToInt, intToBytes } from "./ed25519.js";

const te = new TextEncoder();
const HEX = /^[0-9a-fA-F]*$/;
export const hexToBytes = h => { const o = new Uint8Array(h.length / 2); for (let i = 0; i < o.length; i++) o[i] = parseInt(h.substr(i * 2, 2), 16); return o; };
export const bytesToHex = b => { let s = ""; for (const x of b) s += x.toString(16).padStart(2, "0"); return s; };
const cat = (...parts) => { const o = new Uint8Array(parts.reduce((n, p) => n + p.length, 0)); let at = 0; for (const p of parts) { o.set(p, at); at += p.length; } return o; };
const same = (a, b) => a.length === b.length && a.every((x, i) => x === b[i]);
const varint = n => { const o = []; let v = BigInt(n); do { let b = Number(v & 0x7fn); v >>= 7n; if (v > 0n) b |= 0x80; o.push(b); } while (v > 0n); return Uint8Array.from(o); };
const bad = what => new PaidOnChainError("RPC_BAD_RESPONSE", `Malformed ${what} from the Monero node`);

// The second generator of Monero's Pedersen commitments (rct::H): C = mask*G + amount*H.
const H = decode(hexToBytes("8b655970153799af2aeadc9ff1add0ea6c7251d54154cfa92c173a0dd39c1f94"));
const TXPROOF_SEP = keccak256(te.encode("TXPROOF_V2"));
const ZERO32 = new Uint8Array(32);

// ---------------------------------------------------------------- base58 (Monero's 8-byte block variant)
const ALPHABET = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
const B58 = Object.fromEntries([...ALPHABET].map((c, i) => [c, BigInt(i)]));
const BLOCK_BYTES = { 2: 1, 3: 2, 5: 3, 6: 4, 7: 5, 9: 6, 10: 7, 11: 8 };   // encoded block length -> bytes
/** Decode Monero base58 (11 characters per 8-byte block); returns null for invalid input. */
export function moneroBase58Decode(s) {
  if (typeof s !== "string" || !s.length || s.length > 2048) return null;
  const out = [];
  for (let at = 0; at < s.length; at += 11) {
    const block = s.slice(at, at + 11), size = BLOCK_BYTES[block.length];
    if (!size) return null;
    let n = 0n;
    for (const c of block) { const v = B58[c]; if (v === undefined) return null; n = n * 58n + v; }
    if (n >> BigInt(8 * size)) return null;   // overflow: not a canonical block
    for (let i = size - 1; i >= 0; i--) out.push(Number((n >> BigInt(8 * i)) & 0xffn));
  }
  return Uint8Array.from(out);
}

// ---------------------------------------------------------------- addresses
const PREFIXES = {
  mainnet: { 18: "standard", 19: "integrated", 42: "subaddress" },
  stagenet: { 24: "standard", 25: "integrated", 36: "subaddress" },
  testnet: { 53: "standard", 54: "integrated", 63: "subaddress" },
};
/**
 * Parse a Monero address for `network` ("mainnet" by default). Returns
 * { type: "standard" | "subaddress" | "integrated", network, spendKey, viewKey, paymentId } (hex strings;
 * paymentId is null unless integrated), or null when the address is invalid (bad checksum, wrong network).
 */
export function parseMoneroAddress(address, network = "mainnet") {
  const b = moneroBase58Decode(address), kinds = PREFIXES[network];
  if (!b || !kinds || (b.length !== 69 && b.length !== 77)) return null;
  const type = kinds[b[0]];
  if (!type || (type === "integrated") !== (b.length === 77)) return null;
  if (!same(keccak256(b.slice(0, -4)).slice(0, 4), b.slice(-4))) return null;
  const spend = b.slice(1, 33), view = b.slice(33, 65);
  if (!decode(spend) || !decode(view)) return null;
  return { type, network, spendKey: bytesToHex(spend), viewKey: bytesToHex(view), paymentId: type === "integrated" ? bytesToHex(b.slice(65, 73)) : null };
}

// ---------------------------------------------------------------- transaction parsing
class Reader {
  constructor(bytes) { this.b = bytes; this.at = 0; }
  byte() { if (this.at >= this.b.length) throw bad("transaction"); return this.b[this.at++]; }
  take(n) { if (n < 0 || this.at + n > this.b.length) throw bad("transaction"); const s = this.b.subarray(this.at, this.at + n); this.at += n; return s; }
  varint() { let v = 0n, shift = 0n; for (;;) { const x = this.byte(); v |= BigInt(x & 0x7f) << shift; if (!(x & 0x80)) break; shift += 7n; if (shift > 63n) throw bad("transaction"); } return v; }
  count(max) { const n = this.varint(); if (n > BigInt(max)) throw bad("transaction"); return Number(n); }
}
const unsupported = why => new PaidOnChainError("UNSUPPORTED_TX", `This Monero transaction format is not supported (${why}); it was neither accepted nor rejected.`);

/**
 * Parse a Monero transaction blob (full, or pruned = prefix + RingCT base) far enough to verify a payment.
 * Supported: version 2 with RingCT type 4, 5 or 6 (everything a current wallet makes). Anything else
 * throws UNSUPPORTED_TX, so an unknown format is never reported as paid or unpaid.
 */
export function parseMoneroTx(bytes) {
  const r = new Reader(bytes);
  const version = r.varint();
  if (version !== 2n) throw unsupported(`transaction version ${version}`);
  const unlockTime = r.varint();
  const nIn = r.count(4096);
  let coinbase = false;
  for (let i = 0; i < nIn; i++) {
    const tag = r.byte();
    if (tag === 0xff) { r.varint(); coinbase = true; }                      // txin_gen (miner transaction)
    else if (tag === 0x02) { r.varint(); const n = r.count(4096); for (let j = 0; j < n; j++) r.varint(); r.take(32); }   // txin_to_key
    else throw unsupported(`input type 0x${tag.toString(16)}`);
  }
  const nOut = r.count(4096), vout = [];
  for (let i = 0; i < nOut; i++) {
    r.varint();                                                            // clear amount: 0 in RingCT
    const tag = r.byte();
    if (tag === 0x02) vout.push({ key: r.take(32), viewTag: null });
    else if (tag === 0x03) vout.push({ key: r.take(32), viewTag: r.byte() });
    else throw unsupported(`output type 0x${tag.toString(16)}`);
  }
  const extra = r.take(r.count(1 << 20));
  const prefixEnd = r.at;
  const type = r.byte();
  if (coinbase || type === 0) throw unsupported("miner (coinbase) transaction");
  if (type !== 4 && type !== 5 && type !== 6) throw unsupported(`RingCT type ${type}`);
  r.varint();                                                              // fee
  const ecdh = [], commitments = [];
  for (let i = 0; i < nOut; i++) ecdh.push(r.take(8));
  for (let i = 0; i < nOut; i++) commitments.push(r.take(32));
  return { unlockTime, vout, extra, ecdh, commitments, type, prefixEnd, baseEnd: r.at };
}

/** Transaction public key(s), additional public keys and nonces from tx extra (unknown trailing data is ignored). */
export function parseMoneroExtra(extra) {
  const out = { pubkeys: [], additional: [], nonces: [] };
  const r = new Reader(extra);
  try {
    while (r.at < extra.length) {
      const tag = r.byte();
      if (tag === 0x00) break;                                             // padding runs to the end
      else if (tag === 0x01) out.pubkeys.push(r.take(32));
      else if (tag === 0x02) out.nonces.push(r.take(r.count(255)));
      else if (tag === 0x04) { const n = r.count(4096); for (let i = 0; i < n; i++) out.additional.push(r.take(32)); }
      else if (tag === 0x03 || tag === 0xde) r.take(r.count(1 << 20));     // merge-mining tag, MinerGate tag
      else break;
    }
  } catch { /* stop at the first field that does not parse, as Monero's own parser does */ }
  return out;
}

/** Monero transaction id for a v2 transaction: H( H(prefix) || H(RingCT base) || H(prunable) ). */
export function moneroTxid(bytes, tx, prunableHash) {
  const prunable = bytes.length > tx.baseEnd ? keccak256(bytes.subarray(tx.baseEnd)) : prunableHash;
  if (!prunable) throw bad("transaction (no prunable hash)");
  return bytesToHex(keccak256(cat(keccak256(bytes.subarray(0, tx.prefixEnd)), keccak256(bytes.subarray(tx.prefixEnd, tx.baseEnd)), prunable)));
}

// ---------------------------------------------------------------- stealth-address maths
// The four primitives below are Monero's crypto:: functions of the same names (exported for the vector tests).
export const hashToScalar = bytes => scReduce(keccak256(bytes));
/** derivation = 8 * k * P, as 32 bytes. */
const derivationOf = (k, point) => encode(mul8(mul(k, point)));
export const generateKeyDerivation = (pub, k) => { const point = decode(pub); return point ? derivationOf(k, point) : null; };
const derivationToScalar = (D, n) => hashToScalar(cat(D, varint(n)));
/** One-time output key for output n: Hs(D || n)*G + B. */
export const derivePublicKey = (D, n, spendPub) => { const B = decode(spendPub); return B ? encode(add(mul(derivationToScalar(D, n), G), B)) : null; };
export const deriveViewTag = (D, n) => keccak256(cat(te.encode("view_tag"), D, varint(n)))[0];

/** OutProofV2 check for one transaction public key (Monero's crypto::check_tx_proof, version 2). */
function checkTxProof(prefixHash, Rb, Ab, Bb, Db, sig) {
  const R = decode(Rb), A = decode(Ab), B = Bb ? decode(Bb) : null, D = decode(Db);
  const c = scalar(sig.subarray(0, 32)), r = scalar(sig.subarray(32, 64));
  if (!R || !A || (Bb && !B) || !D || c === null || r === null) return false;
  const X = add(mul(c, R), mul(r, B || G));          // c*R + r*G  (or r*B for a subaddress)
  const Y = add(mul(c, D), mul(r, A));               // c*D + r*A
  const c2 = hashToScalar(cat(prefixHash, Db, encode(X), encode(Y), TXPROOF_SEP, Rb, Ab, Bb || ZERO32));
  return c2 === c;
}

function parseOutProof(s) {
  if (typeof s !== "string" || !s.startsWith("OutProofV2") || (s.length - 10) % 132 !== 0 || s.length < 142 || s.length > 10 + 132 * 64) return null;
  const sigs = [];
  for (let at = 10; at < s.length; at += 132) {
    const shared = moneroBase58Decode(s.slice(at, at + 44)), sig = moneroBase58Decode(s.slice(at + 44, at + 132));
    if (!shared || shared.length !== 32 || !sig || sig.length !== 64) return null;
    sigs.push({ shared, sig });
  }
  return sigs;
}

/** Validate the Monero-only options before any network call. Returns { mode, ... } or throws BAD_* / PROOF_REQUIRED. */
export function moneroProof({ to, network = "mainnet", txKey, txProof, proofMessage, viewKey }) {
  const addr = parseMoneroAddress(to, network);
  if (!addr) throw new PaidOnChainError("BAD_TO", `to must be a valid Monero ${network} address`);
  const given = [txKey, txProof, viewKey].filter(v => v != null && v !== "");
  if (given.length !== 1) {
    throw new PaidOnChainError("PROOF_REQUIRED", "Monero hides amounts and recipients, so a payment cannot be read from the chain alone. Pass exactly one of: " +
      "txKey (the payer's transaction key), txProof (an OutProofV2 string from the payer's wallet), or viewKey (your own private view key; local use only).");
  }
  if (proofMessage != null && (typeof proofMessage !== "string" || te.encode(proofMessage).length > 1024)) throw new PaidOnChainError("BAD_TX_PROOF", "proofMessage must be a string of at most 1024 bytes");
  if (proofMessage && txProof == null) throw new PaidOnChainError("BAD_TX_PROOF", "proofMessage only applies to txProof");
  if (txKey != null && txKey !== "") {
    const s = String(txKey).trim();
    if (!HEX.test(s) || s.length % 64 !== 0 || s.length > 64 * 65) throw new PaidOnChainError("BAD_TX_KEY", "txKey must be 64 hex characters (or a multiple of 64 when the wallet returns additional keys)");
    const keys = [];
    for (let i = 0; i < s.length; i += 64) { const k = scalar(hexToBytes(s.slice(i, i + 64))); if (k === null || k === 0n) throw new PaidOnChainError("BAD_TX_KEY", "txKey is not a valid Monero secret key"); keys.push(k); }
    return { mode: "tx_key", addr, keys };
  }
  if (txProof != null && txProof !== "") {
    const sigs = parseOutProof(String(txProof).trim());
    if (!sigs) throw new PaidOnChainError("BAD_TX_PROOF", "txProof must be an OutProofV2 string from the payer's wallet (get_tx_proof)");
    return { mode: "tx_proof", addr, sigs, message: te.encode(proofMessage || "") };
  }
  const v = String(viewKey).trim();
  const a = /^[0-9a-fA-F]{64}$/.test(v) ? scalar(hexToBytes(v)) : null;
  if (a === null || a === 0n) throw new PaidOnChainError("BAD_VIEW_KEY", "viewKey must be a 64-character hex Monero private view key");
  // The view key must be the one behind this address: A = a*G, or C = a*D for a subaddress.
  const base = addr.type === "subaddress" ? decode(hexToBytes(addr.spendKey)) : G;
  if (bytesToHex(encode(mul(a, base))) !== addr.viewKey) throw new PaidOnChainError("BAD_VIEW_KEY", "viewKey does not belong to this address");
  return { mode: "view_key", addr, a };
}

/**
 * Key derivations this proof opens for the transaction: `main` (candidates from the transaction public
 * key) and `additional[i]` (from the per-output key of output i). Returns null when the proof does not
 * match this transaction and address at all.
 */
function derivations(proof, extra, txidBytes) {
  const { addr } = proof;
  const A = decode(hexToBytes(addr.viewKey)), Bb = hexToBytes(addr.spendKey), sub = addr.type === "subaddress";
  const main = [], additional = extra.additional.map(() => null);
  if (proof.mode === "view_key") {
    for (const Rb of extra.pubkeys) { const R = decode(Rb); if (R) main.push(derivationOf(proof.a, R)); }
    extra.additional.forEach((Rb, i) => { const R = decode(Rb); if (R) additional[i] = derivationOf(proof.a, R); });
  } else if (proof.mode === "tx_key") {
    // Bind the key to the transaction: R = r*G, or r*D when paying a subaddress. Monero's check_tx_key
    // skips this; without it a payer could prove outputs that the recipient's wallet will never find.
    const base = sub ? decode(Bb) : G;
    const pub = k => encode(mul(k, base));
    const r0 = pub(proof.keys[0]);
    if (extra.pubkeys.some(Rb => same(Rb, r0))) main.push(derivationOf(proof.keys[0], A));
    extra.additional.forEach((Rb, i) => { const k = proof.keys[i + 1]; if (k !== undefined && same(pub(k), Rb)) additional[i] = derivationOf(k, A); });
  } else {
    if (proof.sigs.length !== extra.additional.length + 1) return null;
    const prefix = keccak256(cat(txidBytes, proof.message)), Ab = hexToBytes(addr.viewKey);
    const ok = (Rb, s) => checkTxProof(prefix, Rb, Ab, sub ? Bb : null, s.shared, s.sig);
    const der = s => { const D = decode(s.shared); return D ? encode(mul8(D)) : null; };
    if (extra.pubkeys.some(Rb => ok(Rb, proof.sigs[0]))) main.push(der(proof.sigs[0]));
    extra.additional.forEach((Rb, i) => { if (ok(Rb, proof.sigs[i + 1])) additional[i] = der(proof.sigs[i + 1]); });
  }
  return main.length || additional.some(Boolean) ? { main: main.filter(Boolean), additional } : null;
}

/** Outputs of `tx` that pay the address behind `proof`, with decrypted, commitment-checked amounts. */
function matchOutputs(tx, extra, proof, der) {
  const B = hexToBytes(proof.addr.spendKey);
  const outputs = []; let badCommitment = 0;
  tx.vout.forEach((o, n) => {
    for (const D of [...der.main, der.additional[n]].filter(Boolean)) {
      if (o.viewTag !== null && deriveViewTag(D, n) !== o.viewTag) continue;
      if (!same(derivePublicKey(D, n, B), o.key)) continue;
      const hsBytes = intToBytes(derivationToScalar(D, n));
      const pad = keccak256(cat(te.encode("amount"), hsBytes));
      const amount = bytesToInt(tx.ecdh[n].map((x, i) => x ^ pad[i]));
      const mask = hashToScalar(cat(te.encode("commitment_mask"), hsBytes));
      if (!same(encode(add(mul(mask, G), mul(amount, H))), tx.commitments[n])) { badCommitment++; return; }
      outputs.push({ index: n, key: bytesToHex(o.key), amount });
      return;
    }
  });
  return { outputs, badCommitment };
}

/** Integrated addresses: the 8-byte payment id in tx extra, decrypted with the main derivation. */
function paymentIdOf(extra, der) {
  const nonce = extra.nonces.find(n => n.length === 9 && n[0] === 0x01);
  if (!nonce || !der.main.length) return null;
  const pad = keccak256(cat(der.main[0], Uint8Array.of(0x8d)));
  return bytesToHex(nonce.subarray(1).map((x, i) => x ^ pad[i]));
}

// ---------------------------------------------------------------- adapter
export async function verifyMonero({ tx, want, dec, minConf, urls, fetchImpl, timeout, base, proof }) {
  const res = await restCall(urls, "/get_transactions", { body: { txs_hashes: [tx], decode_as_json: false, prune: true }, notFound: [] }, fetchImpl, timeout);
  if (!res || typeof res !== "object") throw bad("response");
  if (res.status !== "OK") throw new PaidOnChainError("RPC_ERROR", `Monero node status: ${String(res.status).slice(0, 80)}`);
  const t = Array.isArray(res.txs) ? res.txs[0] : null;
  if (!t) return { ok: false, code: "NOT_FOUND", reason: "Transaction not found (yet). Retry in a few seconds.", ...base };
  if (typeof t !== "object" || (t.tx_hash != null && String(t.tx_hash).toLowerCase() !== tx)) throw new PaidOnChainError("RPC_BAD_RESPONSE", "Node returned a different transaction");
  const blobHex = t.pruned_as_hex || t.as_hex;
  if (typeof blobHex !== "string" || !blobHex.length || blobHex.length % 2 || !HEX.test(blobHex)) throw bad("transaction");
  const prunableHash = typeof t.prunable_hash === "string" && /^[0-9a-fA-F]{64}$/.test(t.prunable_hash) ? hexToBytes(t.prunable_hash) : null;
  const bytes = hexToBytes(blobHex);
  const parsed = parseMoneroTx(bytes);
  // Defend against a buggy or lying node: the bytes we are about to read must hash to the txid we asked for.
  if (moneroTxid(bytes, parsed, prunableHash) !== tx) throw new PaidOnChainError("RPC_BAD_RESPONSE", "Node returned transaction data that does not hash to this transaction id");

  const out = { proof: proof.mode, addressType: proof.addr.type, ...base };
  const extra = parseMoneroExtra(parsed.extra);
  const der = derivations(proof, extra, hexToBytes(tx));
  if (!der) {
    const what = proof.mode === "tx_proof" ? "The payment proof is not valid for this transaction, address and message." : "The transaction key does not belong to this transaction, or the transaction does not pay this address.";
    return { ok: false, code: "PROOF_MISMATCH", reason: what, ...out };
  }
  const { outputs, badCommitment } = matchOutputs(parsed, extra, proof, der);
  if (proof.addr.type === "integrated" && outputs.length) {
    const pid = paymentIdOf(extra, der);
    if (pid !== proof.addr.paymentId) return { ok: false, code: "NO_TRANSFER", reason: "The transaction pays this wallet, but not with this integrated address's payment id.", ...out };
  }
  const paid = outputs.reduce((n, o) => n + o.amount, 0n);
  out.outputs = outputs.map(o => ({ index: o.index, key: o.key, amount: fromUnits(o.amount, dec) }));
  if (paid === 0n) return { ok: false, code: "NO_TRANSFER", reason: badCommitment ? "An output is addressed to the recipient, but its encrypted amount does not match its commitment." : "No output of this transaction pays the recipient.", ...out };
  if (paid < want) return { ok: false, code: "UNDERPAID", reason: `Paid ${fromUnits(paid, dec)}, expected ${fromUnits(want, dec)}`, paid: fromUnits(paid, dec), ...out };
  out.paid = fromUnits(paid, dec);
  if (parsed.unlockTime !== 0n) return { ok: false, code: "TIME_LOCKED", reason: `The transaction sets unlock_time ${parsed.unlockTime}: the recipient cannot spend it until then.`, ...out };

  let confirmations = 0, blockNumber = null;
  if (!t.in_pool) {
    blockNumber = Number(t.block_height);
    if (!Number.isSafeInteger(blockNumber) || blockNumber < 0) throw bad("block height");
    const h = await restCall(urls, "/get_height", { body: {}, notFound: [] }, fetchImpl, timeout);
    const height = Number(h?.height);
    if (!h || h.status !== "OK" || !Number.isSafeInteger(height)) throw bad("chain height");
    confirmations = height > blockNumber ? height - blockNumber : 0;   // height counts blocks, so the tip is height - 1
  }
  if (confirmations < minConf) {
    const reason = `${confirmations}/${minConf} confirmations` + (t.in_pool && t.double_spend_seen ? " (the node has seen a conflicting spend of the same inputs)" : "");
    return { ok: false, code: "PENDING", reason, confirmations, ...out };
  }
  const ts = Number(t.block_timestamp);
  return { ok: true, overpaid: paid > want, from: null, senders: [], confirmations, blockNumber, blockHash: null,
    blockTime: Number.isSafeInteger(ts) && ts > 0 ? new Date(ts * 1000).toISOString() : null, logIndex: null, ...out };
}
