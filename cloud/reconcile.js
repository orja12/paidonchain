// SPDX-License-Identifier: AGPL-3.0-only
// PaidOnChain Cloud: reconciliation ledger, month close and accounting exports.
//
// Built from what the account object already records, never from guesses:
//   matched     claims (a verified transfer bound to an order_id, a checkout, a meter top-up or x402)
//   underpaid   watched payments that arrived short (the watch ended UNDERPAID)
//   unmatched   transfers found by address watching that matched nothing
//   reverted    claims whose payment was reorganized away later (finality guardrail); never counted as received
// "overpaid" is a matched entry whose amount exceeds what was required.
//
// Valuation is explicit. A stablecoin is valued at face value only in its own unit (USDC, USDT, DAI in USD;
// EURC in EUR), and the row says so (price_source "face_value"). Anything else (native coins, or a stablecoin
// in another currency) is valued only with a rate the merchant supplies together with its source and time;
// otherwise the value is left empty. PaidOnChain never fetches or invents exchange rates.
import { CHAINS, toUnits, fromUnits } from "../src/index.js";
import { UNITS } from "./meters.js";

export const EXPORT_FORMATS = ["csv", "xero", "quickbooks", "fiken"];
export const PERIOD = /^\d{4}-(0[1-9]|1[0-2])$/;
const MAX_ENTRIES = 5000;
const iso = ms => (ms == null ? null : new Date(ms).toISOString());

/** Period "YYYY-MM" -> [startMs, endMs) in UTC, or null when malformed or in the future. */
export function periodRange(p, now = Date.now()) {
  if (!PERIOD.test(String(p))) return null;
  const [y, m] = p.split("-").map(Number);
  const start = Date.UTC(y, m - 1, 1), end = Date.UTC(y, m, 1);
  return start > now ? null : [start, end];
}

/** Multiply two non-negative decimal strings exactly; round half up to `dp` decimals. */
export function mulDecimal(a, b, dp = 8) {
  const parse = s => { const [w, f = ""] = String(s).split("."); return [BigInt(w + f), f.length]; };
  const [x, xs] = parse(a), [y, ys] = parse(b), scale = xs + ys;
  let n = x * y;
  if (scale > dp) { const d = 10n ** BigInt(scale - dp); n = (n + d / 2n) / d; return fromUnits(n, dp); }
  return fromUnits(n * 10n ** BigInt(dp - scale), dp);
}
const round2 = v => mulDecimal(v, "1", 2);
const fixed2 = v => { const [w, f = ""] = round2(v).split("."); return w + "." + f.padEnd(2, "0"); };

/** Rates the merchant supplies: { rates: { SYMBOL: "decimal" }, source, as_of }. Returns { rates } or { error }. */
export function parseRates(params, currency) {
  const rates = {};
  for (const [k, v] of params) {
    const m = /^rate\.([A-Za-z0-9.]{1,16})$/.exec(k);
    if (!m) continue;
    if (!/^\d{1,15}(\.\d{1,12})?$/.test(v) || /^0+(\.0+)?$/.test(v)) return { error: ["BAD_RATE", `rate.${m[1]} must be a positive decimal`] };
    rates[m[1].toUpperCase()] = v;
  }
  const source = params.get("rate_source"), asOf = params.get("rate_as_of");
  if (Object.keys(rates).length) {
    if (!source || source.length > 120 || /[\r\n]/.test(source)) return { error: ["BAD_RATE", "rate_source is required with rates (who published the rate, at most 120 characters)"] };
    if (!asOf || Number.isNaN(Date.parse(asOf))) return { error: ["BAD_RATE", "rate_as_of is required with rates (an ISO 8601 time)"] };
  }
  return { rates, source: source ?? null, as_of: asOf ? new Date(asOf).toISOString() : null, currency };
}

/** Value an amount of a token in `currency`. Never invents a rate. */
export function valuation(token, amount, at, { currency = "USD", rates = {}, source = null, as_of = null } = {}) {
  if (amount == null) return { value: null, value_currency: currency, price_source: null, price_as_of: null };
  const sym = String(token || "").toUpperCase();
  if (UNITS[sym] && UNITS[sym] === currency) return { value: amount, value_currency: currency, price_source: "face_value", price_as_of: iso(at) };
  if (rates[sym]) return { value: mulDecimal(amount, rates[sym], 8), value_currency: currency, price_source: source, price_as_of: as_of };
  return { value: null, value_currency: currency, price_source: null, price_as_of: null };
}

const csvCell = (v, sep) => {
  let s = v == null ? "" : String(v);
  if (/^[=+\-@\t\r]/.test(s)) s = "'" + s;                 // spreadsheet formula injection
  return s.includes(sep) || /["\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};
export const toCsv = (header, rows, sep = ",") => [header, ...rows].map(r => r.map(c => csvCell(c, sep)).join(sep)).join("\r\n") + "\r\n";

export class Reconcile {
  constructor(ctx, env, ledger) { this.ctx = ctx; this.env = env; this.ledger = ledger; this.sql = ctx.storage.sql; }
  rows(q, ...b) { return this.sql.exec(q, ...b).toArray(); }
  table(name) { return !!this.rows("SELECT name FROM sqlite_master WHERE type = 'table' AND name = ?", name).length; }

  /** Every reconciliation entry received in [start, end), oldest first. */
  entries(start, end) {
    const out = [];
    for (const c of this.rows("SELECT * FROM claims WHERE claimed_at >= ? AND claimed_at < ? ORDER BY claimed_at LIMIT ?", start, end, MAX_ENTRIES + 1)) {
      let r = {}, p = {};
      try { r = JSON.parse(c.result) || {}; } catch { /* keep empty */ }
      try { p = (c.receipt && JSON.parse(c.receipt).payload) || {}; } catch { /* keep empty */ }
      const kind = c.order_id.startsWith("meter:") ? "meter" : c.order_id.startsWith("x402:") ? "x402" : c.order_id.startsWith("chk_") ? "checkout" : "order";
      const paid = r.paid ?? p.paid ?? null, required = kind === "meter" ? null : (p.min_amount ?? null);
      const decimals = Number.isSafeInteger(r.decimals) ? r.decimals : Number.isSafeInteger(p.decimals) ? p.decimals : 18;
      let status = c.finality === "reverted" ? "reverted" : "matched", difference = null;
      if (status === "matched" && paid != null && required != null) {
        try { const d = toUnits(paid, decimals) - toUnits(required, decimals); if (d > 0n) { status = "overpaid"; difference = fromUnits(d, decimals); } } catch { /* unknown scale */ }
      }
      out.push({ received_at: iso(c.claimed_at), at: c.claimed_at, chain: c.chain, tx: c.tx, token: r.token ?? p.token ?? null, token_address: r.tokenAddress ?? p.token_address ?? null,
        amount: paid, decimals, required, difference, status, kind, order_id: c.order_id, from: r.from ?? p.from ?? null, to: p.to ?? null, block_time: r.blockTime ?? p.block_time ?? null,
        finality: c.finality ?? "confirmed", receipt: !!c.receipt });
    }
    if (this.table("watches")) for (const w of this.rows("SELECT * FROM watches WHERE status = 'underpaid' AND created_at >= ? AND created_at < ? LIMIT ?", start, end, MAX_ENTRIES)) {
      let s = {}, r = {};
      try { s = JSON.parse(w.spec); r = JSON.parse(w.last_result || "{}"); } catch { /* keep empty */ }
      const dec = Number.isSafeInteger(r.decimals) ? r.decimals : 18;
      let diff = null; try { if (r.paid != null && s.minAmount != null) diff = fromUnits(toUnits(s.minAmount, dec) - toUnits(r.paid, dec), dec); } catch { /* unknown */ }
      out.push({ received_at: iso(w.created_at), at: w.created_at, chain: w.chain, tx: w.tx, token: r.token ?? s.token ?? null, token_address: r.tokenAddress ?? null,
        amount: r.paid ?? null, decimals: dec, required: s.minAmount ?? null, difference: diff == null ? null : "-" + diff, status: "underpaid", kind: s.checkoutId ? "checkout" : "watch",
        order_id: s.orderId ?? s.checkoutId ?? null, from: r.from ?? null, to: s.to ?? null, block_time: r.blockTime ?? null, finality: null, receipt: false });
    }
    if (this.table("transfers")) for (const t of this.rows("SELECT * FROM transfers WHERE status = 'unmatched' AND detected_at >= ? AND detected_at < ? LIMIT ?", start, end, MAX_ENTRIES)) {
      out.push({ received_at: iso(t.detected_at), at: t.detected_at, chain: t.chain, tx: t.tx, token: t.token === "native" ? (CHAINS[t.chain]?.native?.symbol ?? "native") : t.token, token_address: null,
        amount: t.amount, decimals: t.decimals ?? null, required: null, difference: null, status: "unmatched", kind: "transfer", order_id: null, from: t.sender, to: t.address, block_time: t.block_time,
        finality: null, receipt: false, transfer_id: t.id, reason: t.reason });
    }
    out.sort((a, b) => a.at - b.at || (a.tx < b.tx ? -1 : a.tx > b.tx ? 1 : 0));   // stable order for exports
    return out;
  }

  /** Month-close report: counts and totals per token, and the entries. */
  report(period, { now = Date.now(), valuationOpts = null } = {}) {
    const range = periodRange(period, now);
    if (!range) return { error: ["BAD_PERIOD", "period must be YYYY-MM and not in the future"] };
    const entries = this.entries(...range);
    if (entries.length > MAX_ENTRIES) return { error: ["TOO_LARGE", `More than ${MAX_ENTRIES} entries in ${period}; use exports by chain or contact support`] };
    const counts = { matched: 0, overpaid: 0, underpaid: 0, unmatched: 0, reverted: 0 };
    const totals = {};
    for (const e of entries) {
      counts[e.status]++;
      if (e.amount == null) continue;
      const k = `${e.chain}:${e.token}`;
      const t = totals[k] ??= { chain: e.chain, token: e.token, received: 0n, matched: 0n, unmatched: 0n, underpaid: 0n, overpaid_excess: 0n, reverted: 0n, dec: e.decimals ?? 18 };
      let a; try { a = toUnits(e.amount, t.dec); } catch { continue; }
      if (e.status === "reverted") { t.reverted += a; continue; }
      t.received += a;
      if (e.status === "unmatched") t.unmatched += a;
      else if (e.status === "underpaid") t.underpaid += a;
      else t.matched += a;
      if (e.status === "overpaid" && e.difference) { try { t.overpaid_excess += toUnits(e.difference, t.dec); } catch { /* skip */ } }
    }
    const tot = Object.values(totals).map(t => Object.fromEntries(Object.entries(t).filter(([k]) => k !== "dec").map(([k, v]) => [k, typeof v === "bigint" ? fromUnits(v, t.dec) : v])));
    const val = valuationOpts ?? { currency: "USD" };
    return { period, closed: range[1] <= now, from: iso(range[0]), to: iso(range[1]), generated_at: iso(now), counts, totals: tot,
      entries: entries.map(({ at, ...e }) => ({ ...e, ...valuation(e.token, e.amount, at, val) })) };
  }

  /** Export a period: generic CSV, or a bank-statement CSV for Xero, QuickBooks Online or Fiken. */
  exportCsv(period, format, valuationOpts, { now = Date.now() } = {}) {
    const rep = this.report(period, { now, valuationOpts });
    if (rep.error) return rep;
    const received = rep.entries.filter(e => e.status !== "reverted");
    const ex = e => (CHAINS[e.chain]?.explorer ? CHAINS[e.chain].explorer + e.tx : "");
    const desc = e => [e.kind === "transfer" ? "Unmatched transfer" : e.status === "underpaid" ? "Underpaid" : "Payment", e.token, e.chain, e.order_id ? "order " + e.order_id : null].filter(Boolean).join(" ");
    const d = e => e.received_at.slice(0, 10).split("-");
    if (format === "csv") {
      const header = ["received_at", "chain", "tx", "token", "token_address", "amount", "required", "difference", "status", "kind", "order_id", "from", "to", "block_time", "finality",
        "value", "value_currency", "price_source", "price_as_of", "explorer_url"];
      return { csv: toCsv(header, rep.entries.map(e => [e.received_at, e.chain, e.tx, e.token, e.token_address, e.amount, e.required, e.difference, e.status, e.kind, e.order_id, e.from, e.to,
        e.block_time, e.finality, e.value, e.value_currency, e.price_source, e.price_as_of, ex(e)])), rows: rep.entries.length, skipped: 0, report: rep };
    }
    const valued = received.filter(e => e.value != null), skipped = received.length - valued.length;
    let csv;
    if (format === "xero") {   // Xero bank statement import (precoded CSV template): *Date, *Amount, Payee, Description, Reference
      csv = toCsv(["*Date", "*Amount", "Payee", "Description", "Reference"], valued.map(e => { const [y, m, dd] = d(e); return [`${dd}/${m}/${y}`, fixed2(e.value), e.from ?? "", desc(e), e.tx]; }));
    } else if (format === "quickbooks") {   // QuickBooks Online bank upload, 3-column layout: Date, Description, Amount
      csv = toCsv(["Date", "Description", "Amount"], valued.map(e => { const [y, m, dd] = d(e); return [`${m}/${dd}/${y}`, `${desc(e)} ${e.tx}`, fixed2(e.value)]; }));
    } else if (format === "fiken") {   // Fiken bank statement import: semicolon-separated, DD.MM.YYYY, decimal comma
      csv = toCsv(["Dato", "Beskrivelse", "Beløp"], valued.map(e => { const [y, m, dd] = d(e); return [`${dd}.${m}.${y}`, `${desc(e)} ${e.tx}`, fixed2(e.value).replace(".", ",")]; }), ";");
    } else return { error: ["BAD_FORMAT", `format must be one of ${EXPORT_FORMATS.join(", ")}`] };
    return { csv, rows: valued.length, skipped, report: rep };
  }
}
