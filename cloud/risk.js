// SPDX-License-Identifier: AGPL-3.0-only
// PaidOnChain Cloud: risk signals. Non-blocking and evidence-backed: each signal is an event that carries
// what was observed (transactions, contracts, addresses, counts). Nothing is refused, frozen or scored, and
// no compliance or identity verdict is made; the merchant decides what to do.
//
//   risk.spoofed_token     a Transfer to a watched address from a contract that is NOT the issuer's, whose
//                          symbol imitates a stablecoin (e.g. "USDC" from a look-alike contract)
//   risk.address_poisoning a zero or dust transfer to a watched address from a sender that looks like one of
//                          your counterparties (same first and last 4 hex characters, different address)
//   risk.spike             far more incoming transfers to an address in the last hour than its usual rate
//   risk.reused_tx         a transaction that is already claimed was submitted for another order
import { REGISTRY } from "../src/index.js";
import { rpcCall } from "../src/core.js";

const STABLE_SYMBOLS = new Set(Object.values(REGISTRY).flatMap(c => Object.keys(c.tokens || {})).map(s => s.toUpperCase()));
for (const s of ["USDC", "USDT", "EURC", "DAI", "PYUSD", "USDE", "FDUSD", "TUSD", "USDP", "USDS"]) STABLE_SYMBOLS.add(s);
const SYMBOL_LOOKUPS_PER_SCAN = 5;
const SPIKE_MIN = 20, SPIKE_FACTOR = 5, SPIKE_COOLDOWN_MS = 6 * 3600e3;
const SEEN_TTL_MS = 30 * 86400e3;

/** Normalize a token symbol for comparison: letters and digits only, upper case, common look-alikes folded. */
export function normSymbol(s) {
  const fold = { "\u0410": "A", "\u0412": "B", "\u0415": "E", "\u041E": "O", "\u0405": "S", "\u0421": "C", "\u0422": "T", "\u0423": "Y", "\u0425": "X", "\u0406": "I" };   // Cyrillic look-alikes
  return [...String(s ?? "").normalize("NFKC").toUpperCase()].map(ch => fold[ch] ?? ch).join("").replace(/[^A-Z0-9]/g, "");
}
/** Does this symbol imitate a stablecoin we know? ("USDC", "USDC.e", "UЅDC", "USDT0", "US D C", ...) */
export function imitatesStable(symbol) {
  const n = normSymbol(symbol);
  if (!n) return false;
  const f = n.replace(/0/g, "O");
  return STABLE_SYMBOLS.has(n) || ["USDC", "USDT", "EURC", "PYUSD"].some(x => n.includes(x) || f.includes(x.replace(/0/g, "O")));
}
/** First and last 4 hex characters equal, address different: what wallets show, and what poisoning copies. */
export function looksLike(a, b) {
  const x = String(a).toLowerCase(), y = String(b).toLowerCase();
  if (!/^0x[0-9a-f]{40}$/.test(x) || !/^0x[0-9a-f]{40}$/.test(y) || x === y) return false;
  return x.slice(2, 6) === y.slice(2, 6) && x.slice(-4) === y.slice(-4);
}
/** Decode an ERC-20 symbol() result: ABI string or bytes32. */
export function decodeSymbol(hex) {
  const h = String(hex || "").replace(/^0x/, "");
  if (!/^[0-9a-fA-F]*$/.test(h) || h.length < 64) return null;
  const bytes = s => new TextDecoder().decode(Uint8Array.from(s.match(/../g) || [], b => parseInt(b, 16))).replace(/\0+$/, "");
  if (h.length >= 192) {
    const off = parseInt(h.slice(0, 64), 16) * 2, len = parseInt(h.slice(off, off + 64), 16);
    if (Number.isFinite(len) && len <= 64 && off + 64 + len * 2 <= h.length) return bytes(h.slice(off + 64, off + 64 + len * 2)) || null;
  }
  return bytes(h.slice(0, 64)) || null;
}

export class Risk {
  constructor(ctx, env, ledger) {
    this.ctx = ctx; this.env = env; this.ledger = ledger; this.sql = ctx.storage.sql;
    this.sql.exec("CREATE TABLE IF NOT EXISTS risk_tokens (chain TEXT NOT NULL, contract TEXT NOT NULL, symbol TEXT, checked_at INTEGER NOT NULL, PRIMARY KEY (chain, contract))");
    this.sql.exec("CREATE TABLE IF NOT EXISTS risk_seen (k TEXT PRIMARY KEY, at INTEGER NOT NULL)");
    this.lookups = 0;
  }
  rows(q, ...b) { return this.sql.exec(q, ...b).toArray(); }
  one(q, ...b) { return this.rows(q, ...b)[0] || null; }

  /** Emit once per key (30 days). */
  async signal(type, key, data) {
    const now = Date.now();
    if (this.one("SELECT at FROM risk_seen WHERE k = ? AND at > ?", key, now - SEEN_TTL_MS)) return false;
    this.sql.exec("INSERT OR REPLACE INTO risk_seen (k, at) VALUES (?, ?)", key, now);
    if (Math.random() < 0.05) this.sql.exec("DELETE FROM risk_seen WHERE at <= ?", now - SEEN_TTL_MS);
    await this.ledger.hooks.emit(type, { ...data, non_blocking: true });
    return true;
  }

  startScan() { this.lookups = 0; }

  /** Counterparties of this account on a chain: senders of claimed payments and your other watched addresses. */
  counterparties(chain) {
    const set = new Set(this.rows("SELECT address FROM watched_addresses WHERE chain = ?", chain).map(r => r.address.toLowerCase()));
    for (const c of this.rows("SELECT result FROM claims WHERE chain = ? ORDER BY claimed_at DESC LIMIT 500", chain)) {
      try { for (const s of JSON.parse(c.result).senders || []) set.add(String(s).toLowerCase()); } catch { /* skip */ }
    }
    return set;
  }

  async tokenSymbol(chain, contract, urls) {
    const c = String(contract).toLowerCase();
    const row = this.one("SELECT symbol FROM risk_tokens WHERE chain = ? AND contract = ?", chain, c);
    if (row) return row.symbol;
    if (this.lookups >= SYMBOL_LOOKUPS_PER_SCAN) return undefined;   // look it up on a later scan
    this.lookups++;
    let sym = null;
    try { sym = decodeSymbol(await rpcCall(urls, "eth_call", [{ to: c, data: "0x95d89b41" }, "latest"], fetch, 6000)); } catch { sym = null; }
    this.sql.exec("INSERT OR REPLACE INTO risk_tokens (chain, contract, symbol, checked_at) VALUES (?, ?, ?, ?)", chain, c, sym, Date.now());
    return sym;
  }

  /**
   * Every ERC-20 Transfer log to a watched address (issuer token or not), from the address scanner.
   * `issuerSymbol` is set when the contract is the issuer's.
   */
  async onTransferLog(a, l, { issuerSymbol, urls, counterparties, issuers, known }) {
    const from = "0x" + String(l.topics[1]).slice(26).toLowerCase(), contract = String(l.address).toLowerCase();
    let value = 0n; try { value = BigInt(l.data === "0x" ? 0 : l.data); } catch { /* malformed: treat as 0 */ }
    const base = { chain: a.chain, address: a.address, address_id: a.id, tx: l.transactionHash, block: l.blockNumber != null ? Number(BigInt(l.blockNumber)) : null, from, contract, raw_amount: value.toString() };
    if (!issuerSymbol && !known.has(contract)) {   // registry tokens (issuer or listed bridged) are never "spoofed"
      const sym = await this.tokenSymbol(a.chain, contract, urls);
      if (sym && imitatesStable(sym)) {
        const real = [...issuers.entries()].filter(([, s]) => normSymbol(s) === normSymbol(sym)).map(([addr]) => addr);
        await this.signal("risk.spoofed_token", `spoof:${a.chain}:${l.transactionHash}:${contract}`, { ...base, symbol: sym,
          issuer_contracts: real, evidence: `Transfer from contract ${contract} with symbol "${sym}", which is not the issuer contract for ${a.chain}` });
      }
    }
    // poisoning: zero value, or dust (below 0.01 of a 6-decimal stablecoin; any value of an unknown token counts as dust)
    const dust = value === 0n || (issuerSymbol ? value < 10000n : true);
    if (dust) {
      const like = [...counterparties].find(cp => looksLike(cp, from));
      if (like) await this.signal("risk.address_poisoning", `poison:${a.chain}:${l.transactionHash}:${from}`, { ...base, token: issuerSymbol ?? null, looks_like: like,
        evidence: `${value === 0n ? "Zero-value" : "Dust"} transfer from ${from}, which shares its first and last 4 characters with your counterparty ${like}` });
    }
  }

  /** After a scan: compare the last hour of incoming transfers per address with its usual hourly rate. */
  async checkSpikes(now = Date.now()) {
    for (const a of this.rows("SELECT id, chain, address, label FROM watched_addresses WHERE status = 'active'")) {
      const hour = this.one("SELECT COUNT(*) AS n FROM transfers WHERE address_id = ? AND detected_at > ? AND (reason IS NULL OR reason != 'BEFORE_WATCH')", a.id, now - 3600e3).n;
      if (hour < SPIKE_MIN) continue;
      const week = this.one("SELECT COUNT(*) AS n FROM transfers WHERE address_id = ? AND detected_at > ? AND detected_at <= ? AND (reason IS NULL OR reason != 'BEFORE_WATCH')", a.id, now - 7 * 86400e3, now - 3600e3).n;
      const usual = Math.max(week / (7 * 24 - 1), 1);
      if (hour < usual * SPIKE_FACTOR) continue;
      const k = `spike:${a.id}`, last = this.one("SELECT at FROM risk_seen WHERE k = ?", k);
      if (last && last.at > now - SPIKE_COOLDOWN_MS) continue;
      this.sql.exec("DELETE FROM risk_seen WHERE k = ?", k);
      await this.signal("risk.spike", k, { address_id: a.id, chain: a.chain, address: a.address, label: a.label, last_hour: hour, usual_per_hour: Math.round(usual * 100) / 100,
        evidence: `${hour} incoming transfers in the last hour, about ${Math.round(hour / usual)}x the usual rate over the past 7 days` });
    }
  }

  /** A claimed transaction submitted again for a different order (via /v1/verify, a checkout, a meter top-up). */
  async reusedTx({ chain, tx, attempted, existing, via }) {
    if (!existing) return;
    await this.signal("risk.reused_tx", `reuse:${chain}:${tx}:${attempted ?? ""}`, { chain, tx, attempted_order_id: attempted ?? null, claimed_order_id: existing.order_id,
      claimed_at: existing.claimed_at ?? null, via, evidence: `Transaction already claimed by order "${existing.order_id}" was submitted for ${attempted ? `"${attempted}"` : "another payment"}` });
  }
}
