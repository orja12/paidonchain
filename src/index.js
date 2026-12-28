// paidonchain: verify crypto payments on-chain — stablecoins, native coins, any token, 28 networks.
// Zero dependencies. MIT.
export { signReceipt, checkVerifyReceipt, canonicalize, receiptSigningBytes, publicJwkFrom, b64urlEncode, b64urlDecode, RECEIPT_VERSION, RECEIPT_VERSIONS, RECEIPT_DOMAIN, RECEIPT_DOMAIN_V2, STATEMENT_DOMAIN,
  receiptHash, merkleRoot, verifyReceiptChain, signStatement, checkStatement } from "./receipts.js";
export { PaidOnChainError, toUnits, fromUnits } from "./core.js";
export { REGISTRY, NOT_SUPPORTED } from "./registry.js";
export { TRANSFER_TOPIC } from "./adapters.js";
export { tronAddressToHex, tronHexToAddress } from "./base58.js";
export { parseMoneroAddress } from "./monero.js";
export { signWebhook, verifyWebhook, parseSignatureHeader, webhookSigningBytes, WEBHOOK_DOMAIN } from "./webhooks.js";
export { createMockChain, resetMockChain, defaultMockChain, MOCK_CHAIN, MOCK_USDC, MOCK_FAKE_USDC } from "./mock.js";
import { PaidOnChainError, toUnits, clampTimeout } from "./core.js";
import { REGISTRY } from "./registry.js";
import { isSolanaAddress, base58Decode } from "./base58.js";
import { verifyEvm, verifySolana, verifyTron, verifyBitcoin } from "./adapters.js";
import { verifyMonero, moneroProof, parseMoneroAddress } from "./monero.js";
import { MOCK_CHAIN, MOCK_CHAIN_INFO, defaultMockChain } from "./mock.js";

/**
 * Supported chains, keyed by id ("base", "ethereum", "solana", ...). Each entry has `family`, `name`,
 * `rpcs` (public endpoints tried in order), `tokens` and defaults. For backward compatibility, `rpc` is the
 * first RPC, and chains with issuer-native USDC also expose `usdc` / `usdcDecimals`.
 */
export const CHAINS = Object.fromEntries(Object.entries(REGISTRY).map(([key, c]) => {
  const out = { key, ...c, rpc: c.rpcs[0] };
  if (c.tokens.USDC && c.tokens.USDC.kind === "native") { out.usdc = c.tokens.USDC.address; out.usdcDecimals = c.tokens.USDC.decimals; }
  return [key, out];
}));

const ADDR = /^0x[0-9a-fA-F]{40}$/;
const TXH = /^0x[0-9a-fA-F]{64}$/;
const HEX64 = /^(0x)?[0-9a-fA-F]{64}$/;
const TRON_ADDR = /^T[1-9A-HJ-NP-Za-km-z]{33}$/;
const BTC_ADDR = /^(bc1[02-9ac-hj-np-z]{11,71}|[13][1-9A-HJ-NP-Za-km-z]{25,34})$/i;
const FINALITY = ["latest", "safe", "finalized"];

function validTx(family, tx) {
  const s = String(tx || "");
  if (family === "evm") return TXH.test(s) ? s.toLowerCase() : null;
  if (family === "solana") { const b = base58Decode(s); return b && b.length === 64 ? s : null; }
  if (family === "tron" || family === "bitcoin") return HEX64.test(s) ? s.replace(/^0x/, "").toLowerCase() : null;
  if (family === "monero") return /^[0-9a-fA-F]{64}$/.test(s) ? s.toLowerCase() : null;
  return null;
}
function validTo(family, to, c) {
  const s = String(to || "");
  if (family === "monero") return !!parseMoneroAddress(s, c?.network);
  if (family === "evm") return ADDR.test(s);
  if (family === "solana") return isSolanaAddress(s);
  if (family === "tron") return TRON_ADDR.test(s);
  if (family === "bitcoin") return BTC_ADDR.test(s);
  return false;
}

/**
 * Resolve `token` on chain `c` to { symbol, address (null = native coin), decimals, kind, issuer }.
 * Accepts a symbol ("USDC", case-insensitive), "native", or a contract/mint address.
 */
export function resolveToken(c, token, decimals, allowBridged = false) {
  const fam = c.family || "evm";
  const t = token == null ? (c.defaultToken || "USDC") : String(token);
  const entries = Object.entries(c.tokens || {});
  let found = null;
  if (t.toLowerCase() === "native") {
    found = ["native", { address: null, decimals: c.native?.decimals ?? 18, kind: "native", issuer: "protocol", symbol: c.native?.symbol }];
    if (fam === "tron") throw new PaidOnChainError("BAD_TOKEN", "Native TRX payments are not supported; use a TRC-20 token");
  } else if ((fam === "evm" && ADDR.test(t)) || (fam === "solana" && isSolanaAddress(t)) || (fam === "tron" && TRON_ADDR.test(t))) {
    const hit = entries.find(([, v]) => v.address.toLowerCase() === t.toLowerCase());
    if (hit) found = hit;
    else {
      if (decimals == null) throw new PaidOnChainError("BAD_DECIMALS", "decimals is required when verifying a non-canonical token");
      return { symbol: "custom", address: fam === "evm" ? t.toLowerCase() : t, decimals: Number(decimals), kind: "custom", issuer: null };
    }
  } else {
    found = entries.find(([k]) => k.toLowerCase() === t.toLowerCase()) || null;
    if (!found) {
      if (fam === "evm" && /^0x/i.test(t)) throw new PaidOnChainError("BAD_TOKEN", "token must be a 0x address or a symbol");
      throw new PaidOnChainError("BAD_TOKEN", `Token "${t}" is not supported on ${c.name}. Available: ${[...entries.map(([k]) => k), "native"].join(", ") || "native"}`);
    }
  }
  const [sym, v] = found;
  if (v.kind === "bridged" && !allowBridged) throw new PaidOnChainError("BRIDGED_TOKEN", `${sym} on ${c.name} is a bridged/pegged token (${v.note || v.issuer}). Pass allowBridged: true to accept it.`);
  if (decimals != null && Number(decimals) !== v.decimals) throw new PaidOnChainError("BAD_DECIMALS", `${sym === "native" ? v.symbol : sym} on ${c.name} has ${v.decimals} decimals`);
  return { symbol: sym === "native" ? v.symbol : sym, address: v.address ? (fam === "evm" ? v.address.toLowerCase() : v.address) : null, decimals: v.decimals, kind: v.kind, issuer: v.issuer };
}

/**
 * Verify that transaction `tx` on `chain` paid at least `minAmount` of `token` to `to`.
 *
 * Resolves to { ok: true, paid, overpaid, from, senders, confirmations, blockNumber|slot, tx, chain, token }
 *         or { ok: false, code, reason, ... }   (NOT_FOUND | FAILED_TX | PENDING | NOT_FINAL | NO_TRANSFER | UNDERPAID;
 *                                               Monero also PROOF_MISMATCH | TIME_LOCKED)
 * Throws PaidOnChainError for invalid inputs (BAD_*, BRIDGED_TOKEN, PROOF_REQUIRED, UNSUPPORTED_TX) or RPC failures (RPC_*); retry RPC failures.
 *
 * Options:
 *  - chain: a key of CHAINS (default "base"), or any string together with rpc + token + decimals for a custom EVM chain
 *  - token: "USDC" (default), "USDT", "EURC", "DAI", "native", or a contract/mint address (custom tokens need decimals)
 *  - allowBridged: accept bridged/pegged tokens (e.g. Binance-Peg USDT, USDC.e). Off by default.
 *  - minConfirmations: default per chain (3 on Base/Arbitrum); finality: "latest" | "safe" | "finalized"
 *  - rpc: a URL or list of URLs (failover in order); timeoutMs: per-request timeout (default 8000); fetch
 *  - details: also look up the block time on EVM chains when the RPC doesn't put it on logs (one extra call)
 *  - Monero only (required, exactly one): txKey (the payer's transaction key), txProof (+ proofMessage; an OutProofV2
 *    string from the payer's wallet) or viewKey (the recipient's private view key; keep it in your own process).
 *    Monero results add proof, addressType and outputs [{ index, key, amount }]; from is always null.
 *  - chain "mock" (tests only): an in-memory chain; pass `mock: createMockChain()` or use the shared one
 *
 * Results also carry tokenAddress, decimals, blockHash, blockTime (ISO), logIndex where the chain provides them (else null).
 */
export async function verifyPayment({
  chain = "base", tx, to, minAmount, minConfirmations, finality, token, decimals, allowBridged = false,
  rpc, timeoutMs = 8000, fetch: fetchImpl = globalThis.fetch, details = false, mock,
  txKey, txProof, proofMessage, viewKey,
} = {}) {
  let c = CHAINS[chain];
  if (chain === MOCK_CHAIN) {   // tests only: an in-memory chain (src/mock.js); never a real payment
    c = MOCK_CHAIN_INFO; fetchImpl = (mock ?? defaultMockChain()).fetch; rpc = undefined;
  } else if (!c) {
    if (!(rpc && token)) throw new PaidOnChainError("BAD_CHAIN", `Unknown chain "${chain}". Pass rpc + token + decimals for custom chains.`);
    c = { key: chain, family: "evm", name: chain, rpcs: [], tokens: {}, confirmations: 3 };
  }
  const fam = c.family;
  const txn = validTx(fam, tx);
  if (!txn) throw new PaidOnChainError("BAD_TX", fam === "evm" ? "tx must be 0x + 64 hex characters" : `tx is not a valid ${c.name} transaction id`);
  if (!validTo(fam, to, c)) throw new PaidOnChainError("BAD_TO", fam === "evm" ? "to must be a 0x address" : `to must be a valid ${c.name} address`);
  if (fam === "evm" && token != null && /^0x/i.test(String(token)) && !ADDR.test(String(token))) throw new PaidOnChainError("BAD_TOKEN", "token must be a 0x address");
  const fin = finality ?? c.finality ?? "latest";
  if (!FINALITY.includes(fin)) throw new PaidOnChainError("BAD_FINALITY", `finality must be one of ${FINALITY.join(", ")}`);
  if (fam === "monero" && fin !== "latest") throw new PaidOnChainError("BAD_FINALITY", "Monero has no safe/finalized block tag; use minConfirmations (default 10)");
  const defConf = fam === "solana" ? 0 : (c.confirmations ?? 3);
  const minConf = Number(minConfirmations ?? defConf);
  if (!Number.isInteger(minConf) || minConf < (fam === "solana" ? 0 : 1) || minConf > 10000) throw new PaidOnChainError("BAD_CONFIRMATIONS", "minConfirmations must be an integer from 1 to 10000");
  if (typeof fetchImpl !== "function") throw new PaidOnChainError("NO_FETCH", "No fetch implementation available; pass { fetch }");

  const tok = resolveToken(c, token, decimals, allowBridged);
  const want = toUnits(minAmount, tok.decimals);
  if (want <= 0n) throw new PaidOnChainError("BAD_AMOUNT", "minAmount must be greater than zero");
  // Monero: the chain alone cannot answer; exactly one of txKey / txProof / viewKey opens the payment.
  const proof = fam === "monero" ? moneroProof({ to: String(to), network: c.network, txKey, txProof, proofMessage, viewKey }) : null;

  const urls = rpc ? (Array.isArray(rpc) ? rpc : [rpc]) : c.rpcs;
  if (!urls.length || urls.some(u => !/^https?:\/\//.test(String(u)))) throw new PaidOnChainError("BAD_RPC", "rpc must be an http(s) URL or a list of them");
  const timeout = clampTimeout(timeoutMs);
  const base = { tx: txn, chain };
  const args = { tx: txn, to: String(to), want, dec: tok.decimals, tokenAddr: tok.address, mint: tok.address, minConf, finality: fin, urls, fetchImpl, timeout, base, details: !!details };

  let r;
  if (fam === "evm") r = await verifyEvm(args);
  else if (fam === "solana") r = await verifySolana(args);
  else if (fam === "tron") r = await verifyTron(args);
  else if (fam === "bitcoin") r = await verifyBitcoin(args);
  else if (fam === "monero") r = await verifyMonero({ ...args, proof });
  else throw new PaidOnChainError("BAD_CHAIN", `Unsupported chain family ${fam}`);
  return { ...r, token: tok.symbol, tokenAddress: tok.address ?? null, decimals: tok.decimals };
}

/**
 * Wallet payment link: EIP-681 for EVM chains, Solana Pay for Solana, BIP-21 for Bitcoin, monero: URI for Monero.
 * Tron has no widely supported URI standard; show the address and amount instead.
 */
export function paymentURI({ chain = "base", to, amount, token, allowBridged = false }) {
  const c = CHAINS[chain];
  if (!c) throw new PaidOnChainError("BAD_CHAIN", `Unknown chain "${chain}"`);
  if (!validTo(c.family, to, c)) throw new PaidOnChainError("BAD_TO", c.family === "evm" ? "to must be a 0x address" : `to must be a valid ${c.name} address`);
  const tok = resolveToken(c, token, undefined, allowBridged);
  if (c.family === "evm") {
    if (!tok.address) return `ethereum:${to}@${c.id}` + (amount != null ? `?value=${toUnits(amount, tok.decimals)}` : "");
    const addr = Object.values(c.tokens).find(v => v.address.toLowerCase() === tok.address)?.address || tok.address;
    return `ethereum:${addr}@${c.id}/transfer?address=${to}` + (amount != null ? `&uint256=${toUnits(amount, tok.decimals)}` : "");
  }
  if (c.family === "solana") {
    const p = [];
    if (amount != null) { toUnits(amount, tok.decimals); p.push(`amount=${amount}`); }
    if (tok.address) p.push(`spl-token=${tok.address}`);
    return `solana:${to}` + (p.length ? "?" + p.join("&") : "");
  }
  if (c.family === "bitcoin") { if (amount != null) toUnits(amount, 8); return `bitcoin:${to}` + (amount != null ? `?amount=${amount}` : ""); }
  if (c.family === "monero") { if (amount != null) toUnits(amount, 12); return `monero:${to}` + (amount != null ? `?tx_amount=${amount}` : ""); }
  throw new PaidOnChainError("UNSUPPORTED", `${c.name} has no standard payment URI; display the address and amount`);
}

/** Compact public summary of supported chains and tokens (used by the API and docs). */
export function listChains() {
  return Object.values(CHAINS).map(c => ({
    key: c.key, name: c.name, family: c.family, chainId: c.id ?? null, testnet: !!c.testnet,
    confirmations: c.family === "solana" ? null : c.confirmations, finality: c.finality || "latest", finalityNote: c.finalityNote || null,
    native: c.native, explorer: c.explorer, proof: c.proof || null,
    tokens: Object.entries(c.tokens).map(([symbol, t]) => ({ symbol, address: t.address, decimals: t.decimals, kind: t.kind, issuer: t.issuer, note: t.note || null })),
  }));
}
