// SPDX-License-Identifier: AGPL-3.0-only
// PaidOnChain Cloud: plan billing through PaidOnChain's own non-custodial checkout.
//
// How it works
// - A "platform billing" account (its own Durable Object) owns the subscription checkouts. They pay
//   the operator's wallet directly (BILLING_PAY_TO_*); nothing is held or routed.
// - When such a checkout is paid, the platform object tells the customer's account object, which
//   activates the plan until paid_until. Renewal links are created RENEW_NOTICE days before the due date
//   (checkout.renewal_due on the platform side, billing.renewal_due on the customer's side).
// - After paid_until the plan stays active for GRACE_DAYS (status "grace"), then the account is back on
//   Free. Paying a renewal during grace extends from the old due date, so billing dates stay aligned;
//   paying later starts a new period. Nothing is ever charged automatically.
// - Buying is closed unless the deployment sets BILLING_ENABLED=true and at least one payout address.
//   BILLING_TESTNET=true limits payment to Base Sepolia test USDC for end-to-end testing.
import { PLANS, PERIOD_DAYS, GRACE_DAYS } from "./plans.js";
import { checkoutSpec } from "./checkout.js";

export const PLATFORM_AID = "platform-billing";
export const RENEW_NOTICE_DAYS = 3;
const DAY = 86400e3;
const iso = ms => (ms == null ? null : new Date(ms).toISOString());

/** Payment options and whether buying is open, from deployment settings. */
export function billingConfig(env = {}) {
  const evm = env.BILLING_PAY_TO_EVM, tron = env.BILLING_PAY_TO_TRON, sol = env.BILLING_PAY_TO_SOLANA;
  const testnet = env.BILLING_TESTNET === "true";
  let options = [];
  if (testnet) { if (evm) options.push({ chain: "base-sepolia", token: "USDC", to: evm }); }
  else {
    if (evm) options.push({ chain: "base", token: "USDC", to: evm }, { chain: "arbitrum", token: "USDC", to: evm }, { chain: "ethereum", token: "USDC", to: evm }, { chain: "ethereum", token: "USDT", to: evm }, { chain: "polygon", token: "USDC", to: evm });
    if (tron) options.push({ chain: "tron", token: "USDT", to: tron });
    if (sol) options.push({ chain: "solana", token: "USDC", to: sol }, { chain: "solana", token: "USDT", to: sol });
  }
  return { open: env.BILLING_ENABLED === "true" && options.length > 0, testnet, options };
}

/** Spec for a subscription checkout owned by the platform billing account. */
export function planCheckoutSpec(env, { aid, plan, amount, periodDays = PERIOD_DAYS, title }) {
  const cfg = billingConfig(env);
  return checkoutSpec({
    title: title || `PaidOnChain ${PLANS[plan].name}, ${periodDays} days`,
    description: cfg.testnet ? "Test mode: Base Sepolia test USDC only." : "Non-custodial: you pay PaidOnChain's wallet directly. Renewal links arrive before the due date; nothing is charged automatically.",
    amount: String(amount), options: cfg.options, customer_ref: aid, expires_in: 2 * 86400,
    renew_every_days: periodDays, renew_notice_days: RENEW_NOTICE_DAYS,
    metadata: { billing: { aid, plan, period_days: periodDays } },
  });
}

const customer = (env, aid) => env.LEDGER.get(env.LEDGER.idFromName("acct:" + aid));
async function tellCustomer(env, aid, path, body) {
  const r = await customer(env, aid).fetch("https://ledger.internal/billing/" + path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  if (!r.ok) throw new Error("billing notify " + r.status);
  return r.json();
}

/** Called in the platform account's object for its checkout events. */
export async function onPlatformEvent(env, type, checkout) {
  const b = checkout && checkout.metadata && checkout.metadata.billing;
  if (!b || !env || !env.LEDGER || !env.KV) return;
  // second, independent check: the checkout must belong to the platform account's own routing handle
  const handle = await env.KV.get("poc:platform-handle");
  if (!handle || checkout.id.slice(4, 16) !== handle) return;
  if (type === "checkout.paid") return tellCustomer(env, b.aid, "activate", { plan: b.plan, period_days: b.period_days, checkout_id: checkout.id, paid_at: checkout.paid_at, renewal_of: checkout.renewal_of ?? null, tx: checkout.tx, chain: checkout.chain });
  if (type === "checkout.renewal_due") await tellCustomer(env, b.aid, "renewal_due", { plan: b.plan, checkout_id: checkout.id, url: checkout.url, expires_at: checkout.expires_at, renewal_of: checkout.renewal_of });
}

/** Customer side: the account's plan, kept in its own Durable Object. */
export class Billing {
  constructor(ctx, hooks) {
    this.ctx = ctx; this.hooks = hooks; this.sql = ctx.storage.sql;
    this.sql.exec(`CREATE TABLE IF NOT EXISTS billing (
      k INTEGER PRIMARY KEY CHECK (k = 1), plan TEXT NOT NULL DEFAULT 'free', paid_until INTEGER, period_days INTEGER,
      renews INTEGER NOT NULL DEFAULT 0, last_checkout TEXT, activated TEXT NOT NULL DEFAULT '[]', pending TEXT,
      grace_notified INTEGER NOT NULL DEFAULT 0, downgrade_notified INTEGER NOT NULL DEFAULT 0, history TEXT NOT NULL DEFAULT '[]')`);
    if (!this.sql.exec("SELECT k FROM billing WHERE k = 1").toArray().length) this.sql.exec("INSERT INTO billing (k) VALUES (1)");
  }
  row() { return this.sql.exec("SELECT * FROM billing WHERE k = 1").toArray()[0]; }

  /** Effective plan and status at `now`. */
  state(now = Date.now()) {
    const r = this.row();
    let status = "free", plan = "free";
    if (r.plan !== "free" && r.paid_until) {
      if (now <= r.paid_until) { status = "active"; plan = r.plan; }
      else if (now <= r.paid_until + GRACE_DAYS * DAY) { status = "grace"; plan = r.plan; }
      else status = "lapsed";
    }
    const pending = r.pending ? JSON.parse(r.pending) : null;
    return {
      plan, status, subscribed_plan: r.plan === "free" ? null : r.plan, paid_until: iso(r.paid_until),
      grace_until: r.paid_until && r.plan !== "free" ? iso(r.paid_until + GRACE_DAYS * DAY) : null,
      renews: !!r.renews && status !== "lapsed", period_days: r.period_days,
      pending_checkout: pending && Date.parse(pending.expires_at) > now ? pending : null,
      history: JSON.parse(r.history).slice(-12),
    };
  }

  setPending(p) { this.sql.exec("UPDATE billing SET pending = ? WHERE k = 1", p ? JSON.stringify(p) : null); return this.state(); }

  /** A plan checkout was paid. Idempotent per checkout. */
  async activate({ plan, period_days, checkout_id, paid_at, renewal_of, tx, chain }) {
    const r = this.row(), now = Date.now();
    const done = JSON.parse(r.activated);
    if (done.includes(checkout_id)) return { state: this.state(), duplicate: true };
    const days = Number(period_days) || PERIOD_DAYS;
    // same plan, paid before the grace period ended: extend from the old due date (dates stay aligned)
    const continuing = r.plan === plan && r.paid_until && now <= r.paid_until + GRACE_DAYS * DAY;
    const until = (continuing ? r.paid_until : now) + days * DAY;
    const history = [...JSON.parse(r.history), { at: iso(now), event: continuing ? "renewed" : "activated", plan, until: iso(until), checkout_id, chain, tx }].slice(-50);
    this.sql.exec("UPDATE billing SET plan = ?, paid_until = ?, period_days = ?, renews = 1, last_checkout = ?, activated = ?, pending = NULL, grace_notified = 0, downgrade_notified = 0, history = ? WHERE k = 1",
      plan, until, days, checkout_id, JSON.stringify([...done, checkout_id].slice(-24)), JSON.stringify(history));
    await this.hooks.emit("billing.plan_activated", { plan, status: "active", paid_until: iso(until), renewed: !!continuing, checkout_id, renewal_of: renewal_of ?? null });
    await this.hooks.schedule();
    return { state: this.state() };
  }

  async renewalDue({ plan, checkout_id, url, expires_at }) {
    const r = this.row();
    if (!r.renews || r.plan !== plan) return { state: this.state(), ignored: true };
    this.setPending({ checkout_id, url, expires_at, plan, kind: "renewal" });
    await this.hooks.emit("billing.renewal_due", { plan, url, due_at: iso(r.paid_until), grace_until: iso(r.paid_until + GRACE_DAYS * DAY), checkout_id });
    return { state: this.state() };
  }

  /** Stop renewals: the plan stays until paid_until, then (after grace) the account is on Free. */
  async cancel() {
    const r = this.row();
    this.sql.exec("UPDATE billing SET renews = 0, pending = NULL, history = ? WHERE k = 1", JSON.stringify([...JSON.parse(r.history), { at: iso(Date.now()), event: "cancelled", plan: r.plan }].slice(-50)));
    await this.hooks.emit("billing.cancelled", { plan: r.plan, paid_until: iso(r.paid_until) });
    return { state: this.state(), last_checkout: r.last_checkout };
  }

  nextDue() {
    const r = this.row();
    if (r.plan === "free" || !r.paid_until) return [];
    const t = [];
    if (!r.grace_notified) t.push(r.paid_until + 1);
    if (!r.downgrade_notified) t.push(r.paid_until + GRACE_DAYS * DAY + 1);
    return t;
  }
  async run(now) {
    const r = this.row();
    if (r.plan === "free" || !r.paid_until) return;
    if (!r.grace_notified && now > r.paid_until && now <= r.paid_until + GRACE_DAYS * DAY) {
      this.sql.exec("UPDATE billing SET grace_notified = 1 WHERE k = 1");
      await this.hooks.emit("billing.grace_started", { plan: r.plan, paid_until: iso(r.paid_until), grace_until: iso(r.paid_until + GRACE_DAYS * DAY), renewal: this.state(now).pending_checkout });
    }
    if (!r.downgrade_notified && now > r.paid_until + GRACE_DAYS * DAY) {
      this.sql.exec("UPDATE billing SET grace_notified = 1, downgrade_notified = 1, history = ? WHERE k = 1",
        JSON.stringify([...JSON.parse(r.history), { at: iso(now), event: "downgraded", plan: "free", from: r.plan }].slice(-50)));
      await this.hooks.emit("billing.downgraded", { from: r.plan, plan: "free", paid_until: iso(r.paid_until) });
    }
  }
}
