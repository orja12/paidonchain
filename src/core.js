// Shared primitives: errors, exact decimal math, and RPC/REST transport with timeouts and failover.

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
  const neg = u < 0n, a = neg ? -u : u;
  const s = a.toString().padStart(decimals + 1, "0");
  return (neg ? "-" : "") + ((s.slice(0, -decimals) + "." + s.slice(-decimals)).replace(/\.?0+$/, "") || "0");
}

export const clampTimeout = ms => Math.min(Math.max(Number(ms) || 8000, 500), 60000);

async function fetchWithTimeout(fetchImpl, url, init, timeoutMs) {
  const ctrl = typeof AbortController === "function" ? new AbortController() : null;
  const timer = ctrl ? setTimeout(() => ctrl.abort(), timeoutMs) : null;
  try { return await fetchImpl(url, { ...init, signal: ctrl?.signal }); }
  catch (e) {
    if (e?.name === "AbortError") throw new PaidOnChainError("RPC_TIMEOUT", `RPC timed out after ${timeoutMs} ms`);
    throw new PaidOnChainError("RPC_HTTP", `RPC request failed: ${e?.message || e}`);
  } finally { if (timer) clearTimeout(timer); }
}

async function readJson(r) {
  let j;
  try { j = await r.json(); } catch { throw new PaidOnChainError("RPC_BAD_RESPONSE", "RPC returned invalid JSON"); }
  return j;
}

/** One JSON-RPC 2.0 call against one URL. */
export async function rpcCallOne(url, method, params, fetchImpl, timeoutMs) {
  const r = await fetchWithTimeout(fetchImpl, url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }) }, timeoutMs);
  if (!r.ok) throw new PaidOnChainError("RPC_HTTP", `RPC HTTP ${r.status}`);
  const j = await readJson(r);
  if (!j || typeof j !== "object") throw new PaidOnChainError("RPC_BAD_RESPONSE", "RPC returned an unexpected payload");
  if (j.error) throw new PaidOnChainError("RPC_ERROR", String(j.error.message || "RPC error").slice(0, 200));
  if (!("result" in j)) throw new PaidOnChainError("RPC_BAD_RESPONSE", "RPC response has no result");
  return j.result;
}

/** Try each URL in order; any error (transport, HTTP, JSON-RPC, malformed) falls through to the next URL. */
export async function rpcCall(urls, method, params, fetchImpl, timeoutMs) {
  let last;
  for (const url of urls) {
    try { return await rpcCallOne(url, method, params, fetchImpl, timeoutMs); }
    catch (e) { last = e; }
  }
  throw last;
}

/**
 * REST call with failover (Esplora, TronGrid). `notFound` statuses resolve to null instead of failing over,
 * because they are an answer ("no such transaction"), not an endpoint failure.
 */
export async function restCall(bases, path, { method = "GET", body, notFound = [404], text = false } = {}, fetchImpl, timeoutMs) {
  let last;
  for (const base of bases) {
    try {
      const init = body !== undefined ? { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) } : { method };
      const r = await fetchWithTimeout(fetchImpl, base + path, init, timeoutMs);
      if (notFound.includes(r.status)) return null;
      if (!r.ok) throw new PaidOnChainError("RPC_HTTP", `HTTP ${r.status}`);
      if (text) return await r.text();
      return await readJson(r);
    } catch (e) { last = e; }
  }
  throw last;
}

export const hexToBigInt = (h, what) => {
  if (typeof h !== "string" || !/^0x[0-9a-fA-F]+$/.test(h)) throw new PaidOnChainError("RPC_BAD_RESPONSE", `Malformed ${what} from RPC`);
  return BigInt(h);
};
