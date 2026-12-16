// Chain-family adapters. Each returns { ok:true, ... } or { ok:false, code, reason, ... } and throws
// PaidOnChainError for RPC failures (RPC_*), so an unknown state is never reported as paid or unpaid.
import { PaidOnChainError, rpcCall, restCall, hexToBigInt, fromUnits } from "./core.js";
import { tronAddressToHex } from "./base58.js";

export const TRANSFER_TOPIC = "0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef";
const pad = a => "0x" + a.toLowerCase().slice(2).padStart(64, "0");

const verdict = (paid, want, dec, extra, senders) => {
  if (paid === 0n) return { ok: false, code: "NO_TRANSFER", reason: "No matching transfer to the recipient in this transaction.", ...extra };
  if (paid < want) return { ok: false, code: "UNDERPAID", reason: `Paid ${fromUnits(paid, dec)}, expected ${fromUnits(want, dec)}`, paid: fromUnits(paid, dec), ...extra };
  return { ok: true, paid: fromUnits(paid, dec), overpaid: paid > want, from: senders[0] || null, senders: [...new Set(senders)], ...extra };
};

// ---------------------------------------------------------------- EVM
const isoFromSeconds = n => (Number.isSafeInteger(n) && n > 0 ? new Date(n * 1000).toISOString() : null);
const hexNum = h => (typeof h === "string" && /^0x[0-9a-fA-F]+$/.test(h) ? Number(BigInt(h)) : null);

export async function verifyEvm({ tx, to, want, dec, tokenAddr, minConf, finality, urls, fetchImpl, timeout, base, details }) {
  const rc = await rpcCall(urls, "eth_getTransactionReceipt", [tx], fetchImpl, timeout);
  if (rc == null) return { ok: false, code: "NOT_FOUND", reason: "Transaction not found (yet). Retry in a few seconds.", ...base };
  if (typeof rc !== "object") throw new PaidOnChainError("RPC_BAD_RESPONSE", "Malformed receipt from RPC");
  // Defend against a buggy or lying RPC: the receipt must be for the transaction we asked about.
  if (rc.transactionHash != null && String(rc.transactionHash).toLowerCase() !== base.tx) throw new PaidOnChainError("RPC_BAD_RESPONSE", "RPC returned a receipt for a different transaction");
  if (rc.status !== "0x1") return { ok: false, code: "FAILED_TX", reason: "Transaction reverted on-chain.", ...base };
  const blockNumber = hexToBigInt(rc.blockNumber, "blockNumber");
  const head = hexToBigInt(await rpcCall(urls, "eth_blockNumber", [], fetchImpl, timeout), "block number");
  const confirmations = head >= blockNumber ? Number(head - blockNumber + 1n) : 0;
  if (confirmations < minConf) return { ok: false, code: "PENDING", reason: `${confirmations}/${minConf} confirmations`, confirmations, ...base };
  if (finality !== "latest") {
    const fb = await rpcCall(urls, "eth_getBlockByNumber", [finality, false], fetchImpl, timeout);
    const fNum = hexToBigInt(fb?.number, `${finality} block`);
    if (blockNumber > fNum) return { ok: false, code: "NOT_FINAL", reason: `Block ${blockNumber} is not ${finality} yet (${finality} head ${fNum}).`, confirmations, ...base };
  }
  const blockHash = typeof rc.blockHash === "string" && /^0x[0-9a-fA-F]{64}$/.test(rc.blockHash) ? rc.blockHash.toLowerCase() : null;
  const extra = { confirmations, blockNumber: Number(blockNumber), blockHash, blockTime: null, logIndex: null, ...base };
  // block time: free when the RPC puts blockTimestamp on logs; otherwise one header lookup, only when asked for
  const withTime = async r => {
    if (!r.ok || r.blockTime || !details) return r;
    try { const b = await rpcCall(urls, "eth_getBlockByNumber", [rc.blockNumber, false], fetchImpl, timeout); r.blockTime = isoFromSeconds(hexNum(b?.timestamp)); } catch { /* optional */ }
    return r;
  };

  if (!tokenAddr) { // native coin: a direct transfer in the transaction value (internal transfers are not counted)
    const t = await rpcCall(urls, "eth_getTransactionByHash", [tx], fetchImpl, timeout);
    if (!t || typeof t !== "object") throw new PaidOnChainError("RPC_BAD_RESPONSE", "Malformed transaction from RPC");
    if (String(t.hash).toLowerCase() !== base.tx) throw new PaidOnChainError("RPC_BAD_RESPONSE", "RPC returned a different transaction");
    const value = hexToBigInt(t.value, "value");
    const paid = t.to && String(t.to).toLowerCase() === to.toLowerCase() ? value : 0n;
    return withTime(verdict(paid, want, dec, extra, t.from ? [String(t.from).toLowerCase()] : []));
  }

  if (!Array.isArray(rc.logs)) throw new PaidOnChainError("RPC_BAD_RESPONSE", "Receipt has no logs array");
  const toTopic = pad(to);
  let paid = 0n; const senders = [];
  for (const l of rc.logs) {
    if (!l || String(l.address).toLowerCase() !== tokenAddr) continue;                       // must be the REAL token contract
    if (!Array.isArray(l.topics) || l.topics[0] !== TRANSFER_TOPIC || l.topics.length !== 3) continue; // ERC-20 Transfer (ERC-721 has 4 topics)
    if (String(l.topics[2]).toLowerCase() !== toTopic) continue;
    if (typeof l.data !== "string" || !/^0x[0-9a-fA-F]{1,64}$/.test(l.data)) continue;
    paid += BigInt(l.data);
    senders.push("0x" + String(l.topics[1]).slice(26).toLowerCase());
    if (extra.logIndex == null) extra.logIndex = hexNum(l.logIndex);
    if (extra.blockTime == null && l.blockTimestamp) extra.blockTime = isoFromSeconds(hexNum(l.blockTimestamp));
  }
  return withTime(verdict(paid, want, dec, extra, senders));
}

// ---------------------------------------------------------------- Solana
const SOL_LEVEL = { processed: 0, confirmed: 1, finalized: 2 };
export async function verifySolana({ tx, to, want, dec, mint, finality, minConf, urls, fetchImpl, timeout, base }) {
  const need = finality === "finalized" ? "finalized" : "confirmed";
  const st = await rpcCall(urls, "getSignatureStatuses", [[tx], { searchTransactionHistory: true }], fetchImpl, timeout);
  if (!st || !Array.isArray(st.value)) throw new PaidOnChainError("RPC_BAD_RESPONSE", "Malformed signature status from RPC");
  const s = st.value[0];
  if (!s) return { ok: false, code: "NOT_FOUND", reason: "Transaction not found (yet). Retry in a few seconds.", ...base };
  if (s.err) return { ok: false, code: "FAILED_TX", reason: "Transaction failed on-chain.", ...base };
  const level = SOL_LEVEL[s.confirmationStatus] ?? 0;
  const confirmations = s.confirmationStatus === "finalized" ? null : (Number.isInteger(s.confirmations) ? s.confirmations : 0);
  if (level < SOL_LEVEL[need]) return { ok: false, code: need === "finalized" ? "NOT_FINAL" : "PENDING", reason: `Status is ${s.confirmationStatus || "processed"}; waiting for ${need}.`, confirmations, ...base };
  if (minConf && confirmations !== null && confirmations < minConf) return { ok: false, code: "PENDING", reason: `${confirmations}/${minConf} confirmations`, confirmations, ...base };
  // Ask for the newest transaction format; fall back for RPC nodes that don't know version 1 yet.
  const getTx = v => rpcCall(urls, "getTransaction", [tx, { encoding: "jsonParsed", maxSupportedTransactionVersion: v, commitment: need }], fetchImpl, timeout);
  let t;
  try { t = await getTx(1); } catch (e) {
    if (e && e.code === "RPC_ERROR" && /version|maxSupportedTransactionVersion|invalid param/i.test(e.message)) t = await getTx(0); else throw e;
  }
  if (t == null) return { ok: false, code: "PENDING", reason: `Transaction not yet available at ${need} commitment.`, confirmations, ...base };
  const m = t.meta;
  if (!m || typeof m !== "object") throw new PaidOnChainError("RPC_BAD_RESPONSE", "Transaction has no meta");
  if (m.err) return { ok: false, code: "FAILED_TX", reason: "Transaction failed on-chain.", ...base };
  if (Array.isArray(t.transaction?.signatures) && t.transaction.signatures[0] !== tx) throw new PaidOnChainError("RPC_BAD_RESPONSE", "RPC returned a different transaction");
  const extra = { confirmations, slot: Number(t.slot), blockHash: null, blockTime: isoFromSeconds(Number(t.blockTime)), logIndex: null, ...base };
  if (!mint) { // native SOL: lamport balance change of the recipient account
    const keys = (t.transaction?.message?.accountKeys || []).map(k => typeof k === "string" ? k : k.pubkey);
    const i = keys.indexOf(to);
    const delta = i < 0 ? 0n : BigInt(m.postBalances?.[i] ?? 0) - BigInt(m.preBalances?.[i] ?? 0);
    const senders = keys.filter((k, j) => BigInt(m.postBalances?.[j] ?? 0) < BigInt(m.preBalances?.[j] ?? 0));
    return verdict(delta > 0n ? delta : 0n, want, dec, extra, senders);
  }
  const pre = Array.isArray(m.preTokenBalances) ? m.preTokenBalances : [], post = Array.isArray(m.postTokenBalances) ? m.postTokenBalances : [];
  const amt = b => { const a = b?.uiTokenAmount?.amount; if (typeof a !== "string" || !/^\d+$/.test(a)) return 0n; return BigInt(a); };
  let paid = 0n; const senders = [];
  const idx = new Set([...pre, ...post].filter(b => b && b.mint === mint).map(b => b.accountIndex));
  for (const i of idx) {
    const a = pre.find(b => b.accountIndex === i && b.mint === mint), b = post.find(x => x.accountIndex === i && x.mint === mint);
    const owner = (b || a)?.owner, delta = amt(b) - amt(a);
    if (owner === to && delta > 0n) paid += delta;
    else if (delta < 0n && owner) senders.push(owner);
  }
  return verdict(paid, want, dec, extra, senders);
}

// ---------------------------------------------------------------- Tron
export async function verifyTron({ tx, to, want, dec, tokenAddr, minConf, finality, urls, fetchImpl, timeout, base }) {
  const toHex = await tronAddressToHex(to);
  if (!toHex) throw new PaidOnChainError("BAD_TO", "to must be a valid Tron address (T...)");
  const tokenHex = tokenAddr ? await tronAddressToHex(tokenAddr) : null;
  const info = await restCall(urls, "/wallet/gettransactioninfobyid", { body: { value: tx } }, fetchImpl, timeout);
  if (!info || typeof info !== "object" || !info.id) return { ok: false, code: "NOT_FOUND", reason: "Transaction not found (yet). Retry in a few seconds.", ...base };
  if (String(info.id).toLowerCase() !== base.tx) throw new PaidOnChainError("RPC_BAD_RESPONSE", "Node returned a different transaction");
  if (info.result === "FAILED" || (info.receipt && info.receipt.result && info.receipt.result !== "SUCCESS")) return { ok: false, code: "FAILED_TX", reason: "Transaction failed on-chain.", ...base };
  const blockNumber = Number(info.blockNumber);
  if (!Number.isSafeInteger(blockNumber)) throw new PaidOnChainError("RPC_BAD_RESPONSE", "Malformed block number from node");
  const now = await restCall(urls, "/wallet/getnowblock", { body: {} }, fetchImpl, timeout);
  const head = Number(now?.block_header?.raw_data?.number);
  if (!Number.isSafeInteger(head)) throw new PaidOnChainError("RPC_BAD_RESPONSE", "Malformed head block from node");
  const confirmations = head >= blockNumber ? head - blockNumber + 1 : 0;
  if (confirmations < minConf) return { ok: false, code: "PENDING", reason: `${confirmations}/${minConf} confirmations`, confirmations, ...base };
  if (finality !== "latest") {
    const solid = await restCall(urls, "/walletsolidity/getnowblock", { body: {} }, fetchImpl, timeout);
    const sNum = Number(solid?.block_header?.raw_data?.number);
    if (!Number.isSafeInteger(sNum)) throw new PaidOnChainError("RPC_BAD_RESPONSE", "Malformed solidified block from node");
    if (blockNumber > sNum) return { ok: false, code: "NOT_FINAL", reason: `Block ${blockNumber} is not solidified yet (solid head ${sNum}).`, confirmations, ...base };
  }
  const ts = Number(info.blockTimeStamp);
  const extra = { confirmations, blockNumber, blockHash: null, blockTime: Number.isSafeInteger(ts) && ts > 0 ? new Date(ts).toISOString() : null, logIndex: null, ...base };
  if (!tokenHex) throw new PaidOnChainError("BAD_TOKEN", "Native TRX payments are not supported; use a TRC-20 token");
  const topic = TRANSFER_TOPIC.slice(2), toTopic = toHex.padStart(64, "0");
  let paid = 0n; const senders = [];
  const logs = Array.isArray(info.log) ? info.log : [];
  for (const [li, l] of logs.entries()) {
    if (!l || String(l.address).toLowerCase() !== tokenHex) continue;
    if (!Array.isArray(l.topics) || l.topics.length !== 3 || String(l.topics[0]).toLowerCase() !== topic) continue;
    if (String(l.topics[2]).toLowerCase() !== toTopic) continue;
    if (typeof l.data !== "string" || !/^[0-9a-fA-F]{1,64}$/.test(l.data)) continue;
    paid += BigInt("0x" + l.data);
    senders.push("41" + String(l.topics[1]).slice(24).toLowerCase());
    if (extra.logIndex == null) extra.logIndex = li;
  }
  return verdict(paid, want, dec, extra, senders);
}

// ---------------------------------------------------------------- Bitcoin (Esplora API)
export async function verifyBitcoin({ tx, to, want, dec, minConf, urls, fetchImpl, timeout, base }) {
  const t = await restCall(urls, `/tx/${tx}`, { notFound: [404, 400] }, fetchImpl, timeout);
  if (t == null) return { ok: false, code: "NOT_FOUND", reason: "Transaction not found (yet).", ...base };
  if (typeof t !== "object" || String(t.txid).toLowerCase() !== base.tx) throw new PaidOnChainError("RPC_BAD_RESPONSE", "Explorer returned a different transaction");
  const confirmedAt = t.status?.confirmed ? Number(t.status.block_height) : null;
  let confirmations = 0;
  if (confirmedAt !== null) {
    const tip = Number(await restCall(urls, "/blocks/tip/height", { text: true }, fetchImpl, timeout));
    if (!Number.isSafeInteger(tip)) throw new PaidOnChainError("RPC_BAD_RESPONSE", "Malformed tip height");
    confirmations = tip >= confirmedAt ? tip - confirmedAt + 1 : 0;
  }
  if (confirmations < minConf) return { ok: false, code: "PENDING", reason: `${confirmations}/${minConf} confirmations`, confirmations, ...base };
  const norm = a => /^(bc1|tb1)/i.test(a) ? a.toLowerCase() : a;
  let paid = 0n;
  for (const o of Array.isArray(t.vout) ? t.vout : []) if (o && o.scriptpubkey_address && norm(o.scriptpubkey_address) === norm(to) && Number.isSafeInteger(o.value)) paid += BigInt(o.value);
  const senders = (Array.isArray(t.vin) ? t.vin : []).map(i => i?.prevout?.scriptpubkey_address).filter(Boolean);
  const blockHash = typeof t.status?.block_hash === "string" && /^[0-9a-f]{64}$/i.test(t.status.block_hash) ? t.status.block_hash.toLowerCase() : null;
  return verdict(paid, want, dec, { confirmations, blockNumber: confirmedAt, blockHash, blockTime: isoFromSeconds(Number(t.status?.block_time)), logIndex: null, ...base }, senders);
}
