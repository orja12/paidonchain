// SPDX-License-Identifier: AGPL-3.0-only
// PaidOnChain Cloud: finality guardrails.
//
// A payment that was accepted at "confirmed" is checked again once the chain should consider it final
// (finalized on EVM chains, solidified on Tron, finalized on Solana, 6 blocks on Bitcoin). The outcome
// is one of:
//   finalized   the same transfer is still there at final depth            -> payment.finalized
//   reverted    the transaction failed, no longer pays, or is gone         -> payment.reverted
//               (gone = not found on NOT_FOUND_STRIKES checks in a row, so one lagging RPC node
//               cannot fake a reorg)
//   unresolved  still not final when the window closes                     -> payment.finality_unresolved
// Runs inside the account's Durable Object, driven by the same alarm as watches and webhooks.
import { verifyPayment, CHAINS } from "../src/index.js";
import { rpcFor } from "../worker/core.js";

export const FINALITY_WINDOW_MS = 48 * 3600e3;   // zk rollups can take many hours to finalize
export const NOT_FOUND_STRIKES = 3;
const MAX_PER_RUN = 6;
const LEASE_MS = 60_000;
const STRIKE_RETRY_S = 60;
const MAX_DELAY_S = 1800;

const rid = () => "fin_" + [...crypto.getRandomValues(new Uint8Array(10))].map(b => b.toString(16).padStart(2, "0")).join("");
const iso = ms => (ms == null ? null : new Date(ms).toISOString());

/**
 * How to check a chain at its finality horizon. EVM chains use the `finalized` block tag; chains whose
 * RPC rejects it fall back to a depth check (`fallbackConfirmations`).
 */
export function finalityPlan(chain) {
  const c = CHAINS[chain];
  if (!c) return null;
  if (c.family === "monero") return null;   // a re-check needs the payer's proof, which is never stored
  if (c.family === "bitcoin") return { finality: "latest", minConfirmations: 6, firstS: 3600, everyS: 600 };
  if (c.family === "solana") return { finality: "finalized", firstS: 30, everyS: 30 };
  if (c.family === "tron") return { finality: "finalized", firstS: 90, everyS: 60 };
  const rollup = /\bL2\b|rollup/i.test(c.finalityNote || "");
  return { finality: "finalized", firstS: chain === "ethereum" ? 960 : rollup ? 1200 : 60, everyS: rollup ? 600 : 120,
    fallbackConfirmations: Math.max(2 * (c.confirmations ?? 3), 12) };
}

/** Delay before the next check: the chain's cadence, doubling every 6 checks, at most 30 minutes. */
export function finalityDelayS(chain, checks) {
  const p = finalityPlan(chain);
  return Math.min((p?.everyS ?? 120) * 2 ** Math.floor(checks / 6), MAX_DELAY_S);
}

const DEFINITIVE = new Set(["FAILED_TX", "NO_TRANSFER", "UNDERPAID"]);
const WAITING = new Set(["PENDING", "NOT_FINAL"]);

export class Finality {
  constructor(ctx, env, hooks) {
    this.ctx = ctx; this.env = env; this.hooks = hooks; this.sql = ctx.storage.sql;
    this.sql.exec(`CREATE TABLE IF NOT EXISTS rechecks (
      id TEXT PRIMARY KEY, chain TEXT NOT NULL, tx TEXT NOT NULL, spec TEXT NOT NULL, status TEXT NOT NULL,
      due_at INTEGER NOT NULL, checks INTEGER NOT NULL DEFAULT 0, strikes INTEGER NOT NULL DEFAULT 0,
      rpc_errors INTEGER NOT NULL DEFAULT 0, fallback INTEGER NOT NULL DEFAULT 0,
      created_at INTEGER NOT NULL, deadline INTEGER NOT NULL, resolved_at INTEGER,
      original TEXT, receipt TEXT, last_result TEXT, last_error TEXT)`);
    this.sql.exec("CREATE INDEX IF NOT EXISTS rechecks_due ON rechecks (status, due_at)");
    this.sql.exec("CREATE INDEX IF NOT EXISTS rechecks_tx ON rechecks (chain, tx)");
  }

  rows(q, ...b) { return this.sql.exec(q, ...b).toArray(); }
  one(q, ...b) { return this.rows(q, ...b)[0] || null; }

  out(r) {
    if (!r) return null;
    const s = JSON.parse(r.spec);
    return { id: r.id, status: r.status, chain: r.chain, tx: r.tx, order_id: s.orderId ?? null, watch_id: s.watchId ?? null, checkout_id: s.checkoutId ?? null,
      checks: r.checks, mode: r.fallback ? "depth" : "finality-tag", created_at: iso(r.created_at), next_check_at: r.status === "pending" ? iso(r.due_at) : null,
      deadline: iso(r.deadline), resolved_at: iso(r.resolved_at), last_error: r.last_error };
  }

  /**
   * Schedule a finality re-check for an accepted payment. One pending re-check per (chain, tx): a second
   * request for the same transaction adds its links (watch, checkout, order) to the existing one.
   * spec: { chain, tx, to, minAmount, token?, decimals?, allowBridged?, orderId?, claimed?, watchId?, checkoutId?, issuer? }
   */
  async schedule(spec, { original = null, receipt = null } = {}) {
    const plan = finalityPlan(spec.chain);
    if (!plan) return { recheck: null };
    const existing = this.one("SELECT * FROM rechecks WHERE chain = ? AND tx = ? AND status = 'pending'", spec.chain, spec.tx);
    if (existing) {
      const s = JSON.parse(existing.spec);
      for (const k of ["orderId", "watchId", "checkoutId", "claimed"]) if (s[k] == null && spec[k] != null) s[k] = spec[k];
      this.sql.exec("UPDATE rechecks SET spec = ?, receipt = COALESCE(receipt, ?) WHERE id = ?", JSON.stringify(s), receipt ? JSON.stringify(receipt) : null, existing.id);
      return { recheck: this.out(this.one("SELECT * FROM rechecks WHERE id = ?", existing.id)), existing: true };
    }
    const now = Date.now(), id = rid();
    this.sql.exec("INSERT INTO rechecks (id, chain, tx, spec, status, due_at, created_at, deadline, original, receipt) VALUES (?, ?, ?, ?, 'pending', ?, ?, ?, ?, ?)",
      id, spec.chain, spec.tx, JSON.stringify(spec), now + plan.firstS * 1000, now, now + FINALITY_WINDOW_MS,
      original ? JSON.stringify(original) : null, receipt ? JSON.stringify(receipt) : null);
    await this.hooks.schedule();
    return { recheck: this.out(this.one("SELECT * FROM rechecks WHERE id = ?", id)) };
  }

  list(limit = 50, status = null) {
    const n = Math.min(Number(limit) || 50, 200);
    return (status ? this.rows("SELECT * FROM rechecks WHERE status = ? ORDER BY created_at DESC LIMIT ?", status, n) : this.rows("SELECT * FROM rechecks ORDER BY created_at DESC LIMIT ?", n)).map(r => this.out(r));
  }
  forTx(chain, tx) { return this.out(this.one("SELECT * FROM rechecks WHERE chain = ? AND tx = ? ORDER BY created_at DESC LIMIT 1", chain, tx)); }

  nextDue() {
    const t = this.one("SELECT MIN(due_at) AS t FROM rechecks WHERE status = 'pending'")?.t;
    return t == null ? [] : [t];
  }
  async run(now) {
    for (const r of this.rows("SELECT * FROM rechecks WHERE status = 'pending' AND due_at <= ? ORDER BY due_at LIMIT ?", now, MAX_PER_RUN)) await this.check(r);
  }

  eventData(row, s, result, extra = {}) {
    return { chain: row.chain, tx: row.tx, to: s.to, token: result?.token ?? s.token ?? null, min_amount: s.minAmount, order_id: s.orderId ?? null,
      ...(s.watchId ? { watch_id: s.watchId } : {}), ...(s.checkoutId ? { checkout_id: s.checkoutId } : {}), recheck_id: row.id, result, ...extra };
  }

  async check(row) {
    const now = Date.now(), s = JSON.parse(row.spec), plan = finalityPlan(row.chain);
    this.sql.exec("UPDATE rechecks SET due_at = ? WHERE id = ?", now + LEASE_MS, row.id);   // lease against an interrupted run
    const depth = !!row.fallback;
    let r;
    try {
      r = await verifyPayment({ chain: row.chain, tx: row.tx, to: s.to, minAmount: s.minAmount, token: s.token, decimals: s.decimals, allowBridged: !!s.allowBridged,
        finality: depth ? "latest" : plan.finality, minConfirmations: depth ? plan.fallbackConfirmations : plan.minConfirmations, rpc: rpcFor(this.env, row.chain) });
    } catch (e) {
      const code = String(e?.code || "ERROR");
      if (!code.startsWith("RPC")) {   // the stored request is invalid; retrying cannot help
        this.sql.exec("UPDATE rechecks SET status = 'unresolved', resolved_at = ?, last_error = ? WHERE id = ?", now, code + ": " + String(e?.message || e).slice(0, 200), row.id);
        await this.hooks.emit("payment.finality_unresolved", this.eventData(row, s, null, { reason: code, receipt: this.receiptOf(row) }));
        return;
      }
      // an RPC that rejects the `finalized` tag (RPC_ERROR, not a transport failure) twice -> depth check instead
      const rpcErrors = row.rpc_errors + (code === "RPC_ERROR" ? 1 : 0);
      const fallback = !depth && plan.fallbackConfirmations && rpcErrors >= 2 ? 1 : row.fallback;
      this.sql.exec("UPDATE rechecks SET rpc_errors = ?, fallback = ?, last_error = ? WHERE id = ?", rpcErrors, fallback, code, row.id);
      return this.reschedule(row, s, now, fallback !== row.fallback ? 0 : null);
    }
    const checks = row.checks + 1;
    this.sql.exec("UPDATE rechecks SET checks = ?, last_result = ?, last_error = NULL WHERE id = ?", checks, JSON.stringify(r), row.id);
    if (r.ok) return this.finalize(row, s, r, now);
    if (DEFINITIVE.has(r.code)) return this.revert(row, s, r, now);
    if (r.code === "NOT_FOUND") {
      const strikes = row.strikes + 1;
      this.sql.exec("UPDATE rechecks SET strikes = ? WHERE id = ?", strikes, row.id);
      if (strikes >= NOT_FOUND_STRIKES) return this.revert(row, s, r, now);
      return this.reschedule({ ...row, checks }, s, now, STRIKE_RETRY_S);
    }
    if (WAITING.has(r.code)) this.sql.exec("UPDATE rechecks SET strikes = 0 WHERE id = ?", row.id);   // seen again: a reorg re-included it
    return this.reschedule({ ...row, checks }, s, now, null);
  }

  receiptOf(row) { return row.receipt ? JSON.parse(row.receipt) : null; }

  async finalize(row, s, r, now) {
    this.sql.exec("UPDATE rechecks SET status = 'finalized', resolved_at = ? WHERE id = ?", now, row.id);
    this.hooks.ledger.setClaimFinality(row.chain, row.tx, "finalized", now);
    if (s.watchId) this.sql.exec("UPDATE watches SET status = 'finalized' WHERE id = ? AND status = 'confirmed'", s.watchId);
    await this.hooks.emit("payment.finalized", this.eventData(row, s, r, { finality: "finalized", receipt: this.receiptOf(row) }));
  }

  async revert(row, s, r, now) {
    this.sql.exec("UPDATE rechecks SET status = 'reverted', resolved_at = ? WHERE id = ?", now, row.id);
    const claim = this.hooks.ledger.setClaimFinality(row.chain, row.tx, "reverted", now);
    if (s.watchId) this.sql.exec("UPDATE watches SET status = 'reverted' WHERE id = ?", s.watchId);
    if (s.meter && this.hooks.ledger.meters) await this.hooks.ledger.meters.onReverted(s.meter, row.chain, row.tx, r.code);
    await this.hooks.emit("payment.reverted", this.eventData(row, s, r, {
      reason: r.code, original_result: row.original ? JSON.parse(row.original) : null, receipt: this.receiptOf(row),
      claim: claim ? { status: "reverted", order_id: claim.order_id, claimed_at: claim.claimed_at } : null }));
  }

  async reschedule(row, s, now, overrideS) {
    if (now >= row.deadline) {
      this.sql.exec("UPDATE rechecks SET status = 'unresolved', resolved_at = ? WHERE id = ?", now, row.id);
      const last = this.one("SELECT last_result FROM rechecks WHERE id = ?", row.id)?.last_result;
      await this.hooks.emit("payment.finality_unresolved", this.eventData(row, s, last ? JSON.parse(last) : null, { reason: "WINDOW_CLOSED", receipt: this.receiptOf(row) }));
      return;
    }
    const delay = overrideS ?? finalityDelayS(row.chain, row.checks);
    this.sql.exec("UPDATE rechecks SET due_at = ? WHERE id = ?", Math.min(now + delay * 1000, row.deadline), row.id);
  }
}
