// SPDX-License-Identifier: AGPL-3.0-only
// PaidOnChain Cloud: prepaid meters for agents and pay-per-request APIs.
//
// A payer (an agent, a script, a customer) tops up once with an ordinary stablecoin transfer to the
// MERCHANT'S OWN address. PaidOnChain verifies it, claims the transaction (so it can't top up twice or
// pay an order as well) and credits a balance kept here, in the merchant's account object. Each API call
// then debits that balance: one synchronous SQL update, no RPC, no confirmation wait. PaidOnChain never
// holds the money; a meter is the merchant's record of prepaid service, like API credits.
//
// Amounts are integer micro-units (6 decimals) of the meter's unit: USD for USDC, USDT and DAI (at face
// value), EUR for EURC. Native coins can't top up a meter (their value moves).
import { receiptPayload, sha256 } from "../worker/core.js";

export const UNITS = { USDC: "USD", USDT: "USD", DAI: "USD", EURC: "EUR" };
export const PAYER_ID = /^[A-Za-z0-9._:@-]{1,128}$/;
export const IDEMPOTENCY_KEY = /^[\x21-\x7E]{1,128}$/;
const MICRO = 6;
const rid = p => p + "_" + [...crypto.getRandomValues(new Uint8Array(10))].map(b => b.toString(16).padStart(2, "0")).join("");
const iso = ms => (ms == null ? null : new Date(ms).toISOString());
const month = () => new Date().toISOString().slice(0, 7);
const day = () => new Date().toISOString().slice(0, 10);

/** Decimal string -> integer micro-units (at most 6 decimals). Returns null for anything else. */
export function toMicro(amount) {
  const s = String(amount ?? "").trim();
  if (!/^\d{1,15}(\.\d{1,6})?$/.test(s)) return null;
  const [w, f = ""] = s.split(".");
  return Number(BigInt(w + f.padEnd(MICRO, "0")));
}
export function fromMicro(n) {
  const neg = n < 0, a = String(Math.abs(n)).padStart(MICRO + 1, "0");
  return (neg ? "-" : "") + ((a.slice(0, -MICRO) + "." + a.slice(-MICRO)).replace(/\.?0+$/, "") || "0");
}
/** Token base units (string from a verification) -> micro-units, rounding down below 1e-6. */
export function unitsToMicro(paid, decimals) {
  const [w, f = ""] = String(paid).split(".");
  const units = BigInt(w + f.padEnd(decimals, "0").slice(0, decimals));
  const n = decimals >= MICRO ? units / 10n ** BigInt(decimals - MICRO) : units * 10n ** BigInt(MICRO - decimals);
  return Number(n);
}

export class Meters {
  constructor(ctx, env, ledger) {
    this.ctx = ctx; this.env = env; this.ledger = ledger; this.sql = ctx.storage.sql;
    this.sql.exec(`CREATE TABLE IF NOT EXISTS meters (
      payer_id TEXT NOT NULL, unit TEXT NOT NULL, balance INTEGER NOT NULL DEFAULT 0, spent INTEGER NOT NULL DEFAULT 0,
      topped_up INTEGER NOT NULL DEFAULT 0, top_ups INTEGER NOT NULL DEFAULT 0, debits INTEGER NOT NULL DEFAULT 0,
      created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL, PRIMARY KEY (payer_id, unit))`);
    this.sql.exec(`CREATE TABLE IF NOT EXISTS meter_entries (
      id TEXT PRIMARY KEY, payer_id TEXT NOT NULL, unit TEXT NOT NULL, kind TEXT NOT NULL, amount INTEGER NOT NULL, balance_after INTEGER NOT NULL,
      ref TEXT, idempotency_key TEXT, request_digest TEXT, token_id TEXT, receipt TEXT, created_at INTEGER NOT NULL)`);
    this.sql.exec("CREATE INDEX IF NOT EXISTS meter_entries_payer ON meter_entries (payer_id, created_at DESC)");
    this.sql.exec("CREATE UNIQUE INDEX IF NOT EXISTS meter_entries_idem ON meter_entries (payer_id, idempotency_key) WHERE idempotency_key IS NOT NULL");
    this.sql.exec(`CREATE TABLE IF NOT EXISTS spend_tokens (
      id TEXT PRIMARY KEY, hash TEXT NOT NULL UNIQUE, payer_id TEXT NOT NULL, unit TEXT NOT NULL, max_per_call INTEGER, max_per_day INTEGER,
      expires_at INTEGER, revoked_at INTEGER, created_at INTEGER NOT NULL, day TEXT, spent_day INTEGER NOT NULL DEFAULT 0, last_used_at INTEGER, label TEXT)`);
    this.sql.exec("CREATE TABLE IF NOT EXISTS meter_usage (month TEXT PRIMARY KEY, debits INTEGER NOT NULL DEFAULT 0)");
  }

  rows(q, ...b) { return this.sql.exec(q, ...b).toArray(); }
  one(q, ...b) { return this.rows(q, ...b)[0] || null; }

  meterOut(m) {
    return m && { payer_id: m.payer_id, unit: m.unit, balance: fromMicro(m.balance), spent: fromMicro(m.spent), topped_up: fromMicro(m.topped_up),
      top_ups: m.top_ups, debits: m.debits, created_at: iso(m.created_at), updated_at: iso(m.updated_at) };
  }
  entryOut(e) {
    return e && { id: e.id, payer_id: e.payer_id, unit: e.unit, kind: e.kind, amount: fromMicro(e.amount), balance_after: fromMicro(e.balance_after),
      ref: e.ref, idempotency_key: e.idempotency_key, request_digest: e.request_digest, token_id: e.token_id, created_at: iso(e.created_at),
      receipt: e.receipt ? JSON.parse(e.receipt) : null };
  }
  tokenOut(t) {
    return t && { id: t.id, payer_id: t.payer_id, unit: t.unit, max_per_call: t.max_per_call == null ? null : fromMicro(t.max_per_call),
      max_per_day: t.max_per_day == null ? null : fromMicro(t.max_per_day), expires_at: iso(t.expires_at), revoked_at: iso(t.revoked_at),
      created_at: iso(t.created_at), last_used_at: iso(t.last_used_at), label: t.label, status: t.revoked_at ? "revoked" : t.expires_at && t.expires_at <= Date.now() ? "expired" : "active" };
  }

  // ---------- settings: where payers top up (shown in 402 answers) ----------
  settings() { const r = this.one("SELECT v FROM meta WHERE k = 'meter_settings'"); return r ? JSON.parse(r.v) : { pay_to: {}, tokens: ["USDC"], min_topup: null }; }
  setSettings(s) { this.sql.exec("INSERT OR REPLACE INTO meta (k, v) VALUES ('meter_settings', ?)", JSON.stringify(s)); return this.settings(); }

  get(payer, unit = "USD") { return this.one("SELECT * FROM meters WHERE payer_id = ? AND unit = ?", payer, unit); }
  ensure(payer, unit, maxPayers) {
    const m = this.get(payer, unit);
    if (m) return { meter: m };
    const n = this.one("SELECT COUNT(DISTINCT payer_id) AS n FROM meters").n;
    if (maxPayers != null && n >= maxPayers && !this.one("SELECT 1 AS x FROM meters WHERE payer_id = ?", payer)) return { error: ["LIMIT_REACHED", `Your plan allows ${maxPayers} metered payers.`] };
    const now = Date.now();
    this.sql.exec("INSERT INTO meters (payer_id, unit, created_at, updated_at) VALUES (?, ?, ?, ?)", payer, unit, now, now);
    return { meter: this.get(payer, unit) };
  }
  list(limit = 100) { return this.rows("SELECT * FROM meters ORDER BY updated_at DESC LIMIT ?", Math.min(Number(limit) || 100, 500)).map(m => this.meterOut(m)); }
  detail(payer, limit = 50) {
    const meters = this.rows("SELECT * FROM meters WHERE payer_id = ? ORDER BY unit", payer).map(m => this.meterOut(m));
    if (!meters.length) return { error: ["NOT_FOUND", "No meter for this payer"] };
    return { meters, entries: this.rows("SELECT * FROM meter_entries WHERE payer_id = ? ORDER BY created_at DESC, rowid DESC LIMIT ?", payer, Math.min(Number(limit) || 50, 200)).map(e => this.entryOut(e)),
      tokens: this.rows("SELECT * FROM spend_tokens WHERE payer_id = ? ORDER BY created_at DESC", payer).map(t => this.tokenOut(t)) };
  }

  /**
   * Credit a verified top-up. The Worker has already verified the transfer (r.ok) and billed one verification.
   * Claims (chain, tx) for "meter:<payer>" first, so a transaction tops up once and can't also pay an order.
   */
  async topup({ payer, chain, tx, to, minAmount, token, r, issuer, account, maxPayers }) {
    const unit = UNITS[r.token];
    if (!unit) return { error: ["BAD_TOKEN", "Meters are topped up with USDC, USDT, DAI (USD) or EURC (EUR)"] };
    const credit = unitsToMicro(r.paid, r.decimals);
    if (!(credit > 0)) return { error: ["BAD_AMOUNT", "The top-up is smaller than 0.000001"] };
    const order = "meter:" + payer;
    const existing = this.ledger.get(chain, tx);
    if (existing && existing.order_id !== order) {
      await this.ledger.risk?.reusedTx({ chain, tx, attempted: order, existing, via: "meter" });
      return { error: ["ALREADY_CLAIMED", `This transaction was already claimed by order_id "${existing.order_id}"`], claim: existing };
    }
    if (existing) {   // the same top-up again: idempotent
      const e = this.one("SELECT * FROM meter_entries WHERE payer_id = ? AND kind = 'topup' AND ref = ?", payer, chain + ":" + tx);
      return { meter: this.meterOut(this.get(payer, unit)), credited: e ? fromMicro(e.amount) : null, receipt: e?.receipt ? JSON.parse(e.receipt) : null, existing: true };
    }
    const m = this.ensure(payer, unit, maxPayers);
    if (m.error) return m;
    // synchronous: claim + credit can't interleave with another request
    const c = this.ledger.claim({ chain, tx, order_id: order, result: r, receipt: null });
    if (c.status === "conflict") return { error: ["ALREADY_CLAIMED", `This transaction was already claimed by order_id "${c.claim.order_id}"`], claim: c.claim };
    const now = Date.now(), id = rid("mte");
    this.sql.exec("UPDATE meters SET balance = balance + ?, topped_up = topped_up + ?, top_ups = top_ups + 1, updated_at = ? WHERE payer_id = ? AND unit = ?", credit, credit, now, payer, unit);
    const after = this.get(payer, unit).balance;
    this.sql.exec("INSERT INTO meter_entries (id, payer_id, unit, kind, amount, balance_after, ref, created_at) VALUES (?, ?, ?, 'topup', ?, ?, ?, ?)", id, payer, unit, credit, after, chain + ":" + tx, now);
    const payload = { ...receiptPayload(this.env, issuer, { chain, tx, to, minAmount, orderId: order, r, account }), meter_payer: payer, meter_unit: unit, meter_credit: fromMicro(credit), meter_balance: fromMicro(after) };
    const { receipt } = await this.ledger.journal.sign(payload, { kind: "meter_topup", ref: payer, account }).catch(() => ({ receipt: null }));
    if (receipt) { this.sql.exec("UPDATE meter_entries SET receipt = ? WHERE id = ?", JSON.stringify(receipt), id); this.sql.exec("UPDATE claims SET receipt = ? WHERE chain = ? AND tx = ?", JSON.stringify(receipt), chain, tx); }
    // finality guardrail: a top-up that is reverted later is taken back off the balance
    await this.ledger.hooks.finality.schedule({ chain, tx, to, minAmount, token, orderId: order, claimed: true, issuer, meter: { payer, unit, credit } }, { original: r, receipt });
    await this.ledger.hooks.emit("meter.topped_up", { payer_id: payer, unit, credited: fromMicro(credit), balance: fromMicro(after), chain, tx, receipt });
    return { meter: this.meterOut(this.get(payer, unit)), credited: fromMicro(credit), receipt };
  }

  /** A top-up's payment was reverted after it was credited: take the credit back (the balance may go negative). */
  async onReverted(meter, chain, tx, reason) {
    const { payer, unit, credit } = meter;
    if (!this.get(payer, unit)) return;
    const now = Date.now();
    this.sql.exec("UPDATE meters SET balance = balance - ?, topped_up = topped_up - ?, updated_at = ? WHERE payer_id = ? AND unit = ?", credit, credit, now, payer, unit);
    const after = this.get(payer, unit).balance;
    this.sql.exec("INSERT INTO meter_entries (id, payer_id, unit, kind, amount, balance_after, ref, created_at) VALUES (?, ?, ?, 'reversal', ?, ?, ?, ?)", rid("mte"), payer, unit, -credit, after, chain + ":" + tx, now);
    await this.ledger.hooks.emit("meter.topup_reverted", { payer_id: payer, unit, reversed: fromMicro(credit), balance: fromMicro(after), chain, tx, reason });
  }

  // ---------- spend tokens ----------
  async createToken({ payer, unit = "USD", max_per_call = null, max_per_day = null, expires_in = null, label = null, maxPayers }) {
    if (!Object.values(UNITS).includes(unit)) return { error: ["BAD_UNIT", "unit must be USD or EUR"] };
    const perCall = max_per_call == null ? null : toMicro(max_per_call), perDay = max_per_day == null ? null : toMicro(max_per_day);
    if ((max_per_call != null && !(perCall > 0)) || (max_per_day != null && !(perDay > 0))) return { error: ["BAD_LIMIT", "max_per_call and max_per_day must be positive decimal strings (at most 6 decimals)"] };
    if (expires_in != null && !(Number.isInteger(expires_in) && expires_in >= 60 && expires_in <= 366 * 86400)) return { error: ["BAD_EXPIRES", "expires_in must be 60 seconds to 366 days"] };
    if (label != null && !(typeof label === "string" && label.length <= 64)) return { error: ["BAD_LABEL", "label must be at most 64 characters"] };
    const m = this.ensure(payer, unit, maxPayers);
    if (m.error) return m;
    const secret = "pst_" + [...crypto.getRandomValues(new Uint8Array(20))].map(b => b.toString(16).padStart(2, "0")).join("");
    const id = rid("spt"), now = Date.now();
    this.sql.exec("INSERT INTO spend_tokens (id, hash, payer_id, unit, max_per_call, max_per_day, expires_at, created_at, label) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
      id, await sha256(secret), payer, unit, perCall, perDay, expires_in == null ? null : now + expires_in * 1000, now, label);
    return { token: secret, spend_token: this.tokenOut(this.one("SELECT * FROM spend_tokens WHERE id = ?", id)) };
  }
  listTokens(payer) { return this.rows("SELECT * FROM spend_tokens WHERE payer_id = ? ORDER BY created_at DESC", payer).map(t => this.tokenOut(t)); }
  revokeToken(payer, id) {
    const t = this.one("SELECT * FROM spend_tokens WHERE id = ? AND payer_id = ?", id, payer);
    if (!t) return { error: ["NOT_FOUND", "No such spend token"] };
    if (!t.revoked_at) this.sql.exec("UPDATE spend_tokens SET revoked_at = ? WHERE id = ?", Date.now(), id);
    return { spend_token: this.tokenOut(this.one("SELECT * FROM spend_tokens WHERE id = ?", id)) };
  }

  /** 402 body: how the payer can top up (from the merchant's meter settings). */
  topUpInfo(payer, unit, needed) {
    const s = this.settings();
    const options = Object.entries(s.pay_to || {}).flatMap(([chain, to]) => (s.tokens || ["USDC"]).filter(t => UNITS[t] === unit).map(token => ({ chain, token, to })));
    return { payer_id: payer, unit, needed: needed == null ? null : fromMicro(needed), min_amount: s.min_topup ?? null, options };
  }

  /**
   * Debit a payer's balance. Synchronous up to the write, so concurrent debits can never overspend.
   * Returns { ok, debit, meter, receipt } | { ok: false, code, status, ... }.
   */
  async debit({ payer, tokenHash = null, unit = "USD", amount, idempotency_key, request_digest = null, debitsPerMonth, issuer, account }) {
    const amt = toMicro(amount);
    if (!(amt > 0)) return { ok: false, status: 400, code: "BAD_AMOUNT", error: "amount must be a positive decimal string with at most 6 decimals" };
    if (!IDEMPOTENCY_KEY.test(idempotency_key || "")) return { ok: false, status: 400, code: "BAD_IDEMPOTENCY_KEY", error: "idempotency_key is required: 1-128 printable characters, unique per debit" };
    let tok = null;
    if (tokenHash) {
      tok = this.one("SELECT * FROM spend_tokens WHERE hash = ?", tokenHash);
      if (!tok) return { ok: false, status: 401, code: "BAD_SPEND_TOKEN", error: "Unknown spend token" };
      if (payer != null && tok.payer_id !== payer) return { ok: false, status: 403, code: "TOKEN_PAYER_MISMATCH", error: "This spend token belongs to another payer" };
      payer = tok.payer_id; unit = tok.unit;
    }
    if (!PAYER_ID.test(payer || "")) return { ok: false, status: 400, code: "BAD_PAYER", error: "payer_id must be 1-128 characters [A-Za-z0-9._:@-]" };
    // idempotent retry: same key -> same answer (the original receipt), never a second debit
    const prior = this.one("SELECT * FROM meter_entries WHERE payer_id = ? AND idempotency_key = ?", payer, idempotency_key);
    if (prior) {
      if (prior.amount !== -amt || (prior.request_digest ?? null) !== (request_digest ?? null)) return { ok: false, status: 409, code: "IDEMPOTENCY_CONFLICT", error: "This idempotency_key was used for a different debit" };
      return { ok: true, idempotent: true, debit: this.entryOut(prior), meter: this.meterOut(this.get(payer, prior.unit)), receipt: prior.receipt ? JSON.parse(prior.receipt) : null };
    }
    const now = Date.now();
    if (tok) {
      if (tok.revoked_at) return { ok: false, status: 403, code: "TOKEN_REVOKED", error: "This spend token was revoked" };
      if (tok.expires_at && tok.expires_at <= now) return { ok: false, status: 403, code: "TOKEN_EXPIRED", error: "This spend token has expired" };
      if (tok.max_per_call != null && amt > tok.max_per_call) return { ok: false, status: 403, code: "OVER_TOKEN_LIMIT", error: `Over this token's limit of ${fromMicro(tok.max_per_call)} per call` };
      const spentToday = tok.day === day() ? tok.spent_day : 0;
      if (tok.max_per_day != null && spentToday + amt > tok.max_per_day) return { ok: false, status: 403, code: "OVER_TOKEN_LIMIT", error: `Over this token's daily limit of ${fromMicro(tok.max_per_day)}` };
    }
    const used = this.one("SELECT debits FROM meter_usage WHERE month = ?", month())?.debits ?? 0;
    if (debitsPerMonth != null && used >= debitsPerMonth) return { ok: false, status: 403, code: "LIMIT_REACHED", error: `Your plan allows ${debitsPerMonth} debits a month.` };
    const m = this.get(payer, unit);
    if (!m || m.balance < amt) return { ok: false, status: 402, code: "INSUFFICIENT_BALANCE", error: "Not enough prepaid balance; top up and retry",
      balance: fromMicro(m ? m.balance : 0), top_up: this.topUpInfo(payer, unit, amt - (m ? Math.max(m.balance, 0) : 0)) };
    // write: balance, entry, token day spend, month counter (no await before this point)
    const id = rid("dbt");
    this.sql.exec("UPDATE meters SET balance = balance - ?, spent = spent + ?, debits = debits + 1, updated_at = ? WHERE payer_id = ? AND unit = ?", amt, amt, now, payer, unit);
    const after = m.balance - amt;
    this.sql.exec("INSERT INTO meter_entries (id, payer_id, unit, kind, amount, balance_after, ref, idempotency_key, request_digest, token_id, created_at) VALUES (?, ?, ?, 'debit', ?, ?, NULL, ?, ?, ?, ?)",
      id, payer, unit, -amt, after, idempotency_key, request_digest, tok?.id ?? null, now);
    if (tok) this.sql.exec("UPDATE spend_tokens SET day = ?, spent_day = ?, last_used_at = ? WHERE id = ?", day(), (tok.day === day() ? tok.spent_day : 0) + amt, now, tok.id);
    this.sql.exec("INSERT INTO meter_usage (month, debits) VALUES (?, 1) ON CONFLICT(month) DO UPDATE SET debits = debits + 1", month());
    const payload = { iss: String(this.env.RECEIPT_ISSUER || issuer), account: account ?? null, type: "meter_debit", debit_id: id, payer_id: payer, unit,
      amount: fromMicro(amt), balance_after: fromMicro(after), request_digest, idempotency_key, token_id: tok?.id ?? null, checked_at: iso(now) };
    const { receipt } = await this.ledger.journal.sign(payload, { kind: "meter_debit", ref: payer, account }).catch(() => ({ receipt: null }));
    if (receipt) this.sql.exec("UPDATE meter_entries SET receipt = ? WHERE id = ?", JSON.stringify(receipt), id);
    return { ok: true, debit: this.entryOut(this.one("SELECT * FROM meter_entries WHERE id = ?", id)), meter: this.meterOut(this.get(payer, unit)), receipt };
  }

  usage() { return { month: month(), debits: this.one("SELECT debits FROM meter_usage WHERE month = ?", month())?.debits ?? 0 }; }
}
