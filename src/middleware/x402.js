// x402 interoperability: describe a price as x402 payment requirements, and independently verify on-chain
// that an x402 payment was actually settled. Zero dependencies. MIT.
//
// In x402, a resource server answers HTTP 402 with `accepts: [PaymentRequirements]`; the client signs a payment
// (for EVM stablecoins, an EIP-3009 transferWithAuthorization) and sends it in the X-PAYMENT header; a
// facilitator chosen by the resource server submits it on-chain and returns a settlement (transaction hash,
// network, payer), which goes back to the client in X-PAYMENT-RESPONSE.
//
// PaidOnChain is not a facilitator and never submits, relays or pays for transactions. This module checks the
// result: that the settled transaction really moved at least `maxAmountRequired` of `asset` to `payTo` on
// `network`, from the payer named in the payment, using the same verification as verifyPayment().
import { verifyPayment, CHAINS, resolveToken } from "../index.js";
import { fromUnits, toUnits, PaidOnChainError } from "../core.js";

export const X402_VERSION = 1;
export const X402_PAYMENT_HEADER = "x-payment";
export const X402_RESPONSE_HEADER = "x-payment-response";

const b64decode = s => {
  const t = String(s).trim().replace(/-/g, "+").replace(/_/g, "/");
  const bin = atob(t + "=".repeat((4 - (t.length % 4)) % 4));
  return new TextDecoder().decode(Uint8Array.from(bin, c => c.charCodeAt(0)));
};
const b64encode = s => { const b = new TextEncoder().encode(s); let bin = ""; for (const x of b) bin += String.fromCharCode(x); return btoa(bin); };

/**
 * Map an x402 network name ("base", "polygon", "solana") or CAIP-2 id ("eip155:8453") to a PaidOnChain chain id.
 * Test networks in the registry ("base-sepolia", "eip155:84532") map too; unknown networks return null.
 */
export function chainForNetwork(network) {
  const n = String(network ?? "").trim().toLowerCase();
  if (!n) return null;
  if (CHAINS[n]) return n;
  const m = /^eip155:(\d+)$/.exec(n);
  if (m) return Object.values(CHAINS).find(c => c.family === "evm" && c.id === Number(m[1]))?.key ?? null;
  if (n.startsWith("solana:5eykt4usfv8p8njdtrepy1vzqkqzkvdp")) return "solana";
  const alias = { "avalanche-c": "avalanche", "bsc": "bnb", "binance": "bnb", "arbitrum-one": "arbitrum", "op": "optimism", "zksync-era": "zksync", "world-chain": "worldchain" };
  return alias[n] && CHAINS[alias[n]] ? alias[n] : null;
}

/** x402 PaymentRequirements for a price (amounts are decimal strings, as everywhere in PaidOnChain). */
export function x402Requirements({ chain = "base", payTo, amount, token = "USDC", resource, description = "", mimeType = "application/json", maxTimeoutSeconds = 60, extra } = {}) {
  const c = CHAINS[chain];
  if (!c) throw new PaidOnChainError("BAD_CHAIN", `Unknown chain "${chain}"`);
  const tok = resolveToken(c, token);
  if (!tok.address) throw new PaidOnChainError("BAD_TOKEN", "x402 'exact' payments are token transfers; pick a token, not the native coin");
  if (!payTo) throw new PaidOnChainError("BAD_TO", "payTo is required");
  if (!resource) throw new PaidOnChainError("BAD_REQUEST", "resource (the URL being sold) is required");
  return { scheme: "exact", network: chain, maxAmountRequired: toUnits(amount, tok.decimals).toString(), resource: String(resource), description: String(description),
    mimeType, payTo: String(payTo), maxTimeoutSeconds, asset: tok.address, ...(extra ? { extra } : {}) };
}

/** The 402 body: { x402Version, accepts, error }. */
export function x402Challenge(accepts, error = "X-PAYMENT header is required") {
  return { x402Version: X402_VERSION, accepts: Array.isArray(accepts) ? accepts : [accepts], error };
}

/** Decode an X-PAYMENT header (base64 JSON PaymentPayload). Returns null when it isn't one. */
export function decodePaymentHeader(value) {
  try { const p = JSON.parse(b64decode(value)); return p && typeof p === "object" && p.payload ? p : null; } catch { return null; }
}
/** Decode an X-PAYMENT-RESPONSE header (base64 JSON settlement). Returns null when it isn't one. */
export function decodeSettlementHeader(value) {
  try { const s = JSON.parse(b64decode(value)); return s && typeof s === "object" && typeof s.transaction === "string" ? s : null; } catch { return null; }
}
/** Encode a settlement for the X-PAYMENT-RESPONSE header (useful in tests). */
export function encodeSettlementHeader(s) { return b64encode(JSON.stringify(s)); }
export function encodePaymentHeader(p) { return b64encode(JSON.stringify(p)); }

/**
 * Verify on-chain that an x402 payment was settled as required.
 * @param requirements  the PaymentRequirements the client paid against (from your 402 answer)
 * @param settlement    the facilitator's settlement { success, transaction, network, payer } (or the X-PAYMENT-RESPONSE header value)
 * @param payment       optional: the client's PaymentPayload (or the X-PAYMENT header value), to cross-check payer, recipient and value
 * Returns { ok, code?, reason?, chain, tx, payer, result } where result is the verifyPayment() result.
 */
export async function verifyX402Settlement({ requirements, settlement, payment = null, rpc, fetch: fetchImpl, minConfirmations, finality, verify = verifyPayment } = {}) {
  const fail = (code, reason, extra = {}) => ({ ok: false, code, reason, ...extra });
  const s = typeof settlement === "string" ? decodeSettlementHeader(settlement) : settlement;
  const p = typeof payment === "string" ? decodePaymentHeader(payment) : payment;
  const r = requirements;
  if (!r || typeof r !== "object" || !r.payTo || !r.asset || !/^\d+$/.test(String(r.maxAmountRequired ?? ""))) return fail("BAD_REQUIREMENTS", "requirements must include payTo, asset and maxAmountRequired (base units)");
  if (r.scheme && r.scheme !== "exact") return fail("UNSUPPORTED_SCHEME", `Only the "exact" scheme is verified, not "${r.scheme}"`);
  if (!s || typeof s.transaction !== "string" || !s.transaction) return fail("BAD_SETTLEMENT", "settlement must include the transaction hash");
  if (s.success === false) return fail("SETTLEMENT_FAILED", String(s.errorReason || "The facilitator reported a failed settlement"), { tx: s.transaction });
  if (s.network && r.network && String(s.network).toLowerCase() !== String(r.network).toLowerCase() && chainForNetwork(s.network) !== chainForNetwork(r.network)) return fail("NETWORK_MISMATCH", `Settled on ${s.network}, required ${r.network}`);
  const chain = chainForNetwork(r.network);
  if (!chain) return fail("UNSUPPORTED_NETWORK", `Network "${r.network}" is not supported`);
  const c = CHAINS[chain];
  let tok;
  try { tok = resolveToken(c, r.asset); } catch (e) { return fail(e.code || "BAD_TOKEN", e.message); }
  const auth = p?.payload?.authorization;
  if (auth) {
    const same = (a, b) => c.family === "evm" ? String(a).toLowerCase() === String(b).toLowerCase() : String(a) === String(b);
    if (auth.to && !same(auth.to, r.payTo)) return fail("RECIPIENT_MISMATCH", "The signed authorization pays a different address than payTo");
    if (auth.value != null && /^\d+$/.test(String(auth.value)) && BigInt(auth.value) < BigInt(r.maxAmountRequired)) return fail("UNDERPAID", "The signed authorization is for less than maxAmountRequired");
  }
  const payer = s.payer || auth?.from || null;
  const result = await verify({ chain, tx: s.transaction, to: r.payTo, minAmount: fromUnits(BigInt(r.maxAmountRequired), tok.decimals), token: tok.address,
    rpc, ...(fetchImpl ? { fetch: fetchImpl } : {}), ...(minConfirmations != null ? { minConfirmations } : {}), ...(finality ? { finality } : {}) });
  const base = { chain, tx: result.tx ?? s.transaction, payer, result };
  if (!result.ok) return { ...base, ok: false, code: result.code, reason: result.reason };
  if (payer && c.family === "evm" && !(result.senders || []).some(x => String(x).toLowerCase() === String(payer).toLowerCase())) {
    return { ...base, ok: false, code: "PAYER_MISMATCH", reason: `The transfer to payTo did not come from ${payer}` };
  }
  return { ...base, ok: true };
}
