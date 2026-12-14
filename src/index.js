// paidonchain: verify stablecoin payments on-chain. Zero dependencies. MIT.
export { signReceipt, checkVerifyReceipt, canonicalize, receiptSigningBytes, publicJwkFrom, b64urlEncode, b64urlDecode, RECEIPT_VERSION, RECEIPT_DOMAIN } from "./receipts.js";

export const TRANSFER_TOPIC = "0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef";

/**
 * Supported chains. `usdc` is the canonical (Circle-issued, native) USDC contract on each chain;
 * transfers from any other contract are ignored. `rpcs` are public endpoints tried in order.
 * `rpc` / `usdc` are kept as plain strings for backward compatibility.
 */
export const CHAINS = {
  base: {
    id: 8453, name: "Base",
    rpc: "https://mainnet.base.org",
    rpcs: ["https://mainnet.base.org", "https://base-rpc.publicnode.com"],
    usdc: "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913", usdcDecimals: 6,
    explorer: "https://basescan.org/tx/",
  },
  arbitrum: {
    id: 42161, name: "Arbitrum One",
    rpc: "https://arb1.arbitrum.io/rpc",
    rpcs: ["https://arb1.arbitrum.io/rpc", "https://arbitrum-one-rpc.publicnode.com", "https://arbitrum.drpc.org"],
    usdc: "0xaf88d065e77c8cC2239327C5EDb3A432268e5831", usdcDecimals: 6,
    explorer: "https://arbiscan.io/tx/",
  },
};

const ADDR = /^0x[0-9a-fA-F]{40}$/;
const TXH = /^0x[0-9a-fA-F]{64}$/;
const HEXQ = /^0x[0-9a-fA-F]+$/;
const FINALITY = ["latest", "safe", "finalized"];
const pad = a => "0x" + a.toLowerCase().slice(2).padStart(64, "0");

export class PaidOnChainError extends Error {
  constructor(code, message) { super(message); this.name = "PaidOnChainError"; this.code = code; }
}

/** Convert a decimal string/number ("19.5") to integer base units. */
export function toUnits(amount, decimals = 6) {
  if (!Number.isInteger(decimals) || decimals < 0 || decimals > 36) throw new PaidOnChainError("BAD_DECIMALS", "decimals must be an integer from 0 to 36");
  const s = String(amount ?? "").trim();
  if (!/^\d{1,30}(\.\d+)?$/.test(s)) throw new PaidOnChainError("BAD_AMOUNT", `Invalid amount: ${amount}`);
  const [w, f = ""] = s.split(".");
  if (f.length > decimals) throw new PaidOnChainError("BAD_AMOUNT", `Too many decimals (max ${decimals})`);
  return BigInt(w + f.padEnd(decimals, "0"));
}

/** Format integer base units as a decimal string without trailing zeros. */
export function fromUnits(units, decimals = 6) {
  const u = BigInt(units);
  if (decimals === 0) return u.toString();
  const s = u.toString().padStart(decimals + 1, "0");
  return (s.slice(0, -decimals) + "." + s.slice(-decimals)).replace(/\.?0+$/, "") || "0";
}

const hexToBigInt = (h, what) => {
  if (typeof h !== "string" || !HEXQ.test(h)) throw new PaidOnChainError("RPC_BAD_RESPONSE", `Malformed ${what} from RPC`);
  return BigInt(h);
};

async function rpcCallOne(url, method, params, fetchImpl, timeoutMs) {
  const ctrl = typeof AbortController === "function" ? new AbortController() : null;
  const timer = ctrl ? setTimeout(() => ctrl.abort(), timeoutMs) : null;
  let r;
  try {
    r = await fetchImpl(url, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
      signal: ctrl?.signal,
    });
  } catch (e) {
    if (e?.name === "AbortError") throw new PaidOnChainError("RPC_TIMEOUT", `RPC timed out after ${timeoutMs} ms`);
    throw new PaidOnChainError("RPC_HTTP", `RPC request failed: ${e?.message || e}`);
  } finally { if (timer) clearTimeout(timer); }
  if (!r.ok) throw new PaidOnChainError("RPC_HTTP", `RPC HTTP ${r.status}`);
  let j;
  try { j = await r.json(); } catch { throw new PaidOnChainError("RPC_BAD_RESPONSE", "RPC returned invalid JSON"); }
  if (!j || typeof j !== "object") throw new PaidOnChainError("RPC_BAD_RESPONSE", "RPC returned an unexpected payload");
  if (j.error) throw new PaidOnChainError("RPC_ERROR", String(j.error.message || "RPC error").slice(0, 200));
  if (!("result" in j)) throw new PaidOnChainError("RPC_BAD_RESPONSE", "RPC response has no result");
  return j.result;
}

/** Try each RPC URL in order; any error (transport, HTTP, JSON-RPC, malformed) falls through to the next URL. */
async function rpcCall(urls, method, params, fetchImpl, timeoutMs) {
  let last;
  for (const url of urls) {
    try { return await rpcCallOne(url, method, params, fetchImpl, timeoutMs); }
    catch (e) { last = e; }
  }
  throw last;
}

/**
 * Verify that transaction `tx` on `chain` paid at least `minAmount` of the chain's canonical USDC to `to`.
 *
 * Resolves to { ok: true, paid, confirmations, from, blockNumber, overpaid, tx, chain }
 *         or { ok: false, code, reason, ... }   (NOT_FOUND | FAILED_TX | PENDING | NOT_FINAL | NO_TRANSFER | UNDERPAID)
 * Throws PaidOnChainError for invalid inputs (BAD_*) or RPC failures (RPC_*); callers should retry RPC failures.
 *
 * Options:
 *  - minConfirmations (default 3)
 *  - finality: "latest" (default) | "safe" | "finalized"; also require the block to be at or below that tagged block
 *  - rpc: a URL or an array of URLs (failover in order); defaults to the chain's public RPCs
 *  - token + decimals: custom token (decimals is REQUIRED for non-canonical tokens)
 *  - timeoutMs: per-RPC-request timeout (default 8000)
 */
export async function verifyPayment({
  chain = "base", tx, to, minAmount, minConfirmations = 3, finality = "latest",
  token, decimals, rpc, timeoutMs = 8000, fetch: fetchImpl = globalThis.fetch,
} = {}) {
  const c = CHAINS[chain];
  if (!c && !(rpc && token)) throw new PaidOnChainError("BAD_CHAIN", `Unknown chain "${chain}". Pass rpc + token + decimals for custom chains.`);
  if (!TXH.test(String(tx || ""))) throw new PaidOnChainError("BAD_TX", "tx must be 0x + 64 hex characters");
  if (!ADDR.test(String(to || ""))) throw new PaidOnChainError("BAD_TO", "to must be a 0x address");
  if (token != null && !ADDR.test(String(token))) throw new PaidOnChainError("BAD_TOKEN", "token must be a 0x address");
  if (!FINALITY.includes(finality)) throw new PaidOnChainError("BAD_FINALITY", `finality must be one of ${FINALITY.join(", ")}`);
  const minConf = Number(minConfirmations);
  if (!Number.isInteger(minConf) || minConf < 1 || minConf > 10000) throw new PaidOnChainError("BAD_CONFIRMATIONS", "minConfirmations must be an integer from 1 to 10000");
  if (typeof fetchImpl !== "function") throw new PaidOnChainError("NO_FETCH", "No fetch implementation available; pass { fetch }");

  const tokenAddr = (token || c.usdc).toLowerCase();
  const isCanonical = !!c && tokenAddr === c.usdc.toLowerCase();
  // A wrong decimals value silently changes the price by orders of magnitude, so custom tokens must state it.
  if (!isCanonical && decimals == null) throw new PaidOnChainError("BAD_DECIMALS", "decimals is required when verifying a non-canonical token");
  const dec = isCanonical ? c.usdcDecimals : Number(decimals);
  if (isCanonical && decimals != null && Number(decimals) !== c.usdcDecimals) throw new PaidOnChainError("BAD_DECIMALS", `USDC on ${c.name} has ${c.usdcDecimals} decimals`);
  const want = toUnits(minAmount, dec);
  if (want <= 0n) throw new PaidOnChainError("BAD_AMOUNT", "minAmount must be greater than zero");

  const urls = rpc ? (Array.isArray(rpc) ? rpc : [rpc]) : c.rpcs;
  if (!urls.length || urls.some(u => !/^https?:\/\//.test(String(u)))) throw new PaidOnChainError("BAD_RPC", "rpc must be an http(s) URL or a list of them");
  const timeout = Math.min(Math.max(Number(timeoutMs) || 8000, 500), 60000);
  const base = { tx: tx.toLowerCase(), chain };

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
  if (!Array.isArray(rc.logs)) throw new PaidOnChainError("RPC_BAD_RESPONSE", "Receipt has no logs array");

  const toTopic = pad(to);
  let paid = 0n, from = null;
  const senders = new Set();
  for (const l of rc.logs) {
    if (!l || String(l.address).toLowerCase() !== tokenAddr) continue;            // must be the REAL token contract
    if (!Array.isArray(l.topics) || l.topics[0] !== TRANSFER_TOPIC || l.topics.length !== 3) continue; // ERC-20 Transfer (ERC-721 has 4 topics)
    if (String(l.topics[2]).toLowerCase() !== toTopic) continue;
    if (typeof l.data !== "string" || !/^0x[0-9a-fA-F]{1,64}$/.test(l.data)) continue;
    paid += BigInt(l.data);
    const s = "0x" + String(l.topics[1]).slice(26).toLowerCase();
    senders.add(s); from = from || s;
  }
  const extra = { confirmations, blockNumber: Number(blockNumber), ...base };
  if (paid === 0n) return { ok: false, code: "NO_TRANSFER", reason: "No matching token transfer to the recipient in this transaction.", ...extra };
  if (paid < want) return { ok: false, code: "UNDERPAID", reason: `Paid ${fromUnits(paid, dec)}, expected ${fromUnits(want, dec)}`, paid: fromUnits(paid, dec), ...extra };
  return { ok: true, paid: fromUnits(paid, dec), overpaid: paid > want, from, senders: [...senders], ...extra };
}

/** EIP-681 payment link for wallets (USDC transfer). */
export function paymentURI({ chain = "base", to, amount }) {
  const c = CHAINS[chain];
  if (!c) throw new PaidOnChainError("BAD_CHAIN", `Unknown chain "${chain}"`);
  if (!ADDR.test(String(to || ""))) throw new PaidOnChainError("BAD_TO", "to must be a 0x address");
  return `ethereum:${c.usdc}@${c.id}/transfer?address=${to}` + (amount != null ? `&uint256=${toUnits(amount, c.usdcDecimals)}` : "");
}
