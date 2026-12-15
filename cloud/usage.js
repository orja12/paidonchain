// SPDX-License-Identifier: AGPL-3.0-only
// PaidOnChain Cloud: per-account usage, credits and plan, kept in the account's SQLite Durable Object.
//
// Why here and not in Workers KV: KV on the Free plan allows 1,000 writes a day, and counting every
// verification there would cap the whole service at about that many billed calls per day. SQLite in a
// Durable Object allows 100,000 row writes a day, and every update is atomic, so concurrent requests
// can never double-spend a credit or skip a count.
import { PLANS } from "./plans.js";

const month = () => new Date().toISOString().slice(0, 7);

export class Usage {
  constructor(ctx) {
    this.sql = ctx.storage.sql;
    this.sql.exec(`CREATE TABLE IF NOT EXISTS account (
      k INTEGER PRIMARY KEY CHECK (k = 1), imported INTEGER NOT NULL DEFAULT 0, plan TEXT NOT NULL DEFAULT 'free',
      month TEXT NOT NULL, free_used INTEGER NOT NULL DEFAULT 0, credits INTEGER NOT NULL DEFAULT 0, total INTEGER NOT NULL DEFAULT 0)`);
    this.sql.exec("CREATE TABLE IF NOT EXISTS usage_days (day TEXT PRIMARY KEY, n INTEGER NOT NULL DEFAULT 0)");
  }
  row() {
    let r = this.sql.exec("SELECT * FROM account WHERE k = 1").toArray()[0];
    if (!r) { this.sql.exec("INSERT INTO account (k, month) VALUES (1, ?)", month()); r = this.sql.exec("SELECT * FROM account WHERE k = 1").toArray()[0]; }
    if (r.month !== month()) { this.sql.exec("UPDATE account SET month = ?, free_used = 0 WHERE k = 1", month()); r = { ...r, month: month(), free_used: 0 }; }
    return r;
  }
  /** One-time import of balances that older versions kept in KV. */
  sync(snapshot) {
    const r = this.row();
    if (!r.imported && snapshot) {
      const sameMonth = snapshot.month === month();
      this.sql.exec("UPDATE account SET imported = 1, free_used = ?, credits = ?, total = ? WHERE k = 1",
        sameMonth ? Number(snapshot.freeUsed) || 0 : 0, Number(snapshot.credits) || 0, Number(snapshot.total) || 0);
    } else if (!r.imported) this.sql.exec("UPDATE account SET imported = 1 WHERE k = 1");
    if (snapshot && snapshot.plan && PLANS[snapshot.plan]) this.sql.exec("UPDATE account SET plan = ? WHERE k = 1", snapshot.plan);
    return this.out();
  }
  limits() { const p = PLANS[this.row().plan]; return p && p.available ? p : PLANS.free; }
  out() {
    const r = this.row(), l = this.limits();
    return { month: r.month, free_used: r.free_used, free_limit: l.verificationsPerMonth ?? PLANS.free.verificationsPerMonth, credits: r.credits, total_verifications: r.total, plan: r.plan in PLANS && PLANS[r.plan].available ? r.plan : "free" };
  }
  /** Spend one verification: monthly allowance first, then credits. Returns { spent: "free" | "credit" | null, usage }. */
  consume(snapshot) {
    this.sync(snapshot);
    const r = this.row(), allowance = this.limits().verificationsPerMonth ?? Infinity;
    let spent = null;
    if (r.free_used < allowance) { this.sql.exec("UPDATE account SET free_used = free_used + 1, total = total + 1 WHERE k = 1"); spent = "free"; }
    else if (r.credits > 0) { this.sql.exec("UPDATE account SET credits = credits - 1, total = total + 1 WHERE k = 1"); spent = "credit"; }
    if (spent) this.sql.exec("INSERT INTO usage_days (day, n) VALUES (?, 1) ON CONFLICT (day) DO UPDATE SET n = n + 1", new Date().toISOString().slice(0, 10));
    return { spent, usage: this.out() };
  }
  refund(spent) {
    if (spent === "free") this.sql.exec("UPDATE account SET free_used = MAX(free_used - 1, 0), total = MAX(total - 1, 0) WHERE k = 1");
    else if (spent === "credit") this.sql.exec("UPDATE account SET credits = credits + 1, total = MAX(total - 1, 0) WHERE k = 1");
    if (spent === "free" || spent === "credit") this.sql.exec("UPDATE usage_days SET n = MAX(n - 1, 0) WHERE day = ?", new Date().toISOString().slice(0, 10));
    return { usage: this.out() };
  }
  addCredits(n) {
    this.row();
    this.sql.exec("UPDATE account SET credits = credits + ? WHERE k = 1", Math.max(0, Math.floor(Number(n) || 0)));
    return { usage: this.out() };
  }
  /** Billed verifications per day for the last `days` days (for the console chart). */
  daily(days = 30) {
    const since = new Date(Date.now() - (Math.min(Number(days) || 30, 90) - 1) * 86400e3).toISOString().slice(0, 10);
    return this.sql.exec("SELECT day, n FROM usage_days WHERE day >= ? ORDER BY day", since).toArray().map(r => ({ day: r.day, verifications: r.n }));
  }
}
