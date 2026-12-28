// SPDX-License-Identifier: AGPL-3.0-only
// PaidOnChain Cloud: hosted, non-custodial checkouts and renewal links.
//
// A checkout asks the buyer to pay the merchant's own address. When the buyer submits a transaction
// (pasted, or found by the payment page's auto-detection), a watch with claim: true verifies it, so a
// transaction can pay for one checkout only. Checkouts expire, and paid ones can schedule a renewal:
// the next checkout is created a few days before it is due and announced with checkout.renewal_due.
import { CHAINS, paymentURI, resolveToken, toUnits, fromUnits } from "../src/index.js";
import { normTx } from "../worker/core.js";
import { onPlatformEvent } from "./billing.js";

const MAX_SUBMITS = 10;              // per checkout, so a public page cannot burn the merchant's quota
const DEFAULT_TTL_S = 3600, MAX_TTL_S = 7 * 86400;
const iso = ms => (ms == null ? null : new Date(ms).toISOString());
// chk_ + 12-hex account handle (routes public pages to the right account) + 16 random hex
const hex = n => [...crypto.getRandomValues(new Uint8Array(n))].map(b => b.toString(16).padStart(2, "0")).join("");
const rid = handle => "chk_" + handle + hex(8);
export const CHECKOUT_ID = /^chk_([0-9a-f]{12})[0-9a-f]{16}$/;

/** Auto-detection needs an exact, unique amount: add 1-999 tiny units (under $0.001 for stablecoins). */
export function uniqueAmount(amount, decimals, family, isNative, k) {
  if (family === "bitcoin" || family === "solana") return null;           // detection not offered: buyer pastes the hash
  const step = isNative ? (decimals >= 9 ? 10n ** BigInt(decimals - 9) : null) : (decimals >= 6 ? 10n ** BigInt(decimals - 6) : null);
  if (step == null) return null;
  return fromUnits(toUnits(amount, decimals) + BigInt(k) * step, decimals);
}

/** Validate and normalize a checkout request. Returns { spec } or { error: [code, message] }. */
export function checkoutSpec(b) {
  const title = typeof b.title === "string" ? b.title.trim() : "";
  if (!title || title.length > 120) return { error: ["BAD_TITLE", "title is required (1-120 characters)"] };
  if (b.description != null && (typeof b.description !== "string" || b.description.length > 500)) return { error: ["BAD_DESCRIPTION", "description must be at most 500 characters"] };
  const amount = String(b.amount ?? "");
  if (!/^\d+(\.\d+)?$/.test(amount) || /^0+(\.0+)?$/.test(amount)) return { error: ["BAD_AMOUNT", "amount must be a positive decimal string"] };
  if (!Array.isArray(b.options) || !b.options.length || b.options.length > 8) return { error: ["BAD_OPTIONS", "options must list 1-8 { chain, token, to } payment options"] };
  const unique = b.unique_amount !== false;
  const k = 1 + (crypto.getRandomValues(new Uint16Array(1))[0] % 999);
  const options = [];
  for (const o of b.options) {
    if (!o || typeof o !== "object") return { error: ["BAD_OPTIONS", "each option must be an object"] };
    const c = CHAINS[o.chain];
    if (!c) return { error: ["BAD_CHAIN", `Unsupported chain "${o.chain}"`] };
    if (c.family === "monero") return { error: ["UNSUPPORTED", "Hosted checkout pages do not take Monero yet: the buyer has to hand over a payment proof (tx_key or tx_proof). Verify it with POST /v1/verify."] };
    if (options.some(x => x.chain === o.chain && x.token === (o.token ?? null))) return { error: ["BAD_OPTIONS", "duplicate chain/token option"] };
    let tok;
    try { tok = resolveToken(c, o.token ?? undefined, undefined, o.allow_bridged === true); toUnits(amount, tok.decimals); }
    catch (e) { return { error: [e.code || "BAD_TOKEN", e.message] }; }
    try { paymentURI({ chain: o.chain, to: o.to, token: o.token ?? undefined, allowBridged: o.allow_bridged === true }); }
    catch (e) { if (e.code !== "UNSUPPORTED") return { error: [e.code || "BAD_TO", e.message] }; }
    const pay = unique ? uniqueAmount(amount, tok.decimals, c.family, !tok.address, k) : null;
    options.push({ chain: o.chain, token: o.token ?? null, symbol: tok.symbol, decimals: tok.decimals, to: String(o.to), allow_bridged: o.allow_bridged === true,
      token_address: tok.address, amount: pay ?? amount, detect: !!pay && !!tok.address && (c.family === "evm" || c.family === "tron") });
  }
  for (const [f, v] of [["success_url", b.success_url], ["cancel_url", b.cancel_url]]) {
    if (v == null) continue;
    try { const u = new URL(v); if (u.protocol !== "https:") throw 0; } catch { return { error: ["BAD_URL", `${f} must be an https URL`] }; }
  }
  if (b.order_id != null && !(typeof b.order_id === "string" && /^[\x20-\x7E]{1,128}$/.test(b.order_id))) return { error: ["BAD_ORDER_ID", "order_id must be 1-128 printable ASCII characters"] };
  if (b.customer_ref != null && !(typeof b.customer_ref === "string" && b.customer_ref.length <= 128)) return { error: ["BAD_CUSTOMER_REF", "customer_ref must be at most 128 characters"] };
  if (b.expires_in != null && !(Number.isInteger(b.expires_in) && b.expires_in >= 300 && b.expires_in <= MAX_TTL_S)) return { error: ["BAD_EXPIRES", `expires_in must be 300-${MAX_TTL_S} seconds`] };
  if (b.until != null && !["confirmed", "finalized"].includes(b.until)) return { error: ["BAD_UNTIL", "until must be confirmed or finalized"] };
  if (b.fulfill_at != null && !["confirmed", "finalized"].includes(b.fulfill_at)) return { error: ["BAD_FULFILL_AT", "fulfill_at must be confirmed or finalized"] };
  if (b.renew_every_days != null && !(Number.isInteger(b.renew_every_days) && b.renew_every_days >= 1 && b.renew_every_days <= 366)) return { error: ["BAD_RENEWAL", "renew_every_days must be 1-366"] };
  if (b.renew_notice_days != null && !(Number.isInteger(b.renew_notice_days) && b.renew_notice_days >= 0 && b.renew_notice_days <= 30)) return { error: ["BAD_RENEWAL", "renew_notice_days must be 0-30"] };
  if (b.metadata != null && (typeof b.metadata !== "object" || Array.isArray(b.metadata) || JSON.stringify(b.metadata).length > 1024)) return { error: ["BAD_METADATA", "metadata must be an object of at most 1 KB"] };
  return { spec: {
    title, description: b.description ?? null, amount, options, order_id: b.order_id ?? null, customer_ref: b.customer_ref ?? null,
    success_url: b.success_url ?? null, cancel_url: b.cancel_url ?? null, until: b.until ?? "confirmed", expires_in: b.expires_in ?? DEFAULT_TTL_S,
    renew_every_days: b.renew_every_days ?? null, renew_notice_days: b.renew_notice_days ?? 3, metadata: b.metadata ?? null, unique_amount: unique,
    fulfill_at: b.fulfill_at ?? "confirmed",
  } };
}

export class Checkouts {
  constructor(ctx, env, hooks) {
    this.ctx = ctx; this.env = env; this.hooks = hooks; this.sql = ctx.storage.sql;
    this.sql.exec(`CREATE TABLE IF NOT EXISTS checkouts (
      id TEXT PRIMARY KEY, spec TEXT NOT NULL, status TEXT NOT NULL, created_at INTEGER NOT NULL, expires_at INTEGER NOT NULL,
      submits INTEGER NOT NULL DEFAULT 0, watch_id TEXT, chain TEXT, tx TEXT, paid_at INTEGER, last_error TEXT,
      receipt TEXT, result TEXT, renewal_of TEXT, renew_at INTEGER, renewed_by TEXT, origin TEXT NOT NULL)`);
    this.sql.exec("CREATE INDEX IF NOT EXISTS checkouts_status ON checkouts (status, expires_at)");
  }
  one(q, ...b) { return this.sql.exec(q, ...b).toArray()[0] || null; }

  out(c, { pub = false } = {}) {
    if (!c) return null;
    const s = JSON.parse(c.spec);
    const o = {
      id: c.id, url: `${c.origin}/pay/${c.id}`, status: c.status, title: s.title, description: s.description, amount: s.amount,
      options: s.options.map((x, i) => ({ index: i, chain: x.chain, chain_name: CHAINS[x.chain]?.name, family: CHAINS[x.chain]?.family, token: x.symbol, decimals: x.decimals,
        to: x.to, amount: x.amount, auto_detect: x.detect, explorer: CHAINS[x.chain]?.explorer,
        payment_uri: (() => { try { return paymentURI({ chain: x.chain, to: x.to, amount: x.amount, token: x.token ?? undefined, allowBridged: x.allow_bridged }); } catch { return null; } })(),
        token_address: x.token_address ?? null })),
      created_at: iso(c.created_at), expires_at: iso(c.expires_at), paid_at: iso(c.paid_at), chain: c.chain, tx: c.tx,
      success_url: s.success_url, cancel_url: s.cancel_url, last_error: c.last_error, receipt_url: c.status === "paid" ? `${c.origin}/pay/${c.id}/receipt` : null,
    };
    if (c.status === "paid") o.receipt = c.receipt ? JSON.parse(c.receipt) : null;
    if (!pub) Object.assign(o, { order_id: s.order_id, customer_ref: s.customer_ref, metadata: s.metadata, until: s.until, fulfill_at: s.fulfill_at ?? "confirmed", watch_id: c.watch_id, submits: c.submits,
      renew_every_days: s.renew_every_days, renew_at: iso(c.renew_at), renewal_of: c.renewal_of, renewed_by: c.renewed_by, result: c.result ? JSON.parse(c.result) : null });
    return o;
  }

  async create(spec, { origin, limit, handle, renewalOf = null }) {
    if (this.one("SELECT COUNT(*) AS n FROM checkouts WHERE status IN ('open', 'pending')").n >= limit) return { error: ["LIMIT_REACHED", `Your plan allows ${limit} open checkouts.`] };
    if (!/^[0-9a-f]{12}$/.test(handle || "")) return { error: ["INTERNAL", "missing account handle"] };
    const id = rid(handle), now = Date.now();
    this.sql.exec("INSERT INTO checkouts (id, spec, status, created_at, expires_at, origin, renewal_of) VALUES (?, ?, 'open', ?, ?, ?, ?)", id, JSON.stringify(spec), now, now + spec.expires_in * 1000, origin, renewalOf);
    await this.hooks.schedule();
    return { checkout: this.out(this.one("SELECT * FROM checkouts WHERE id = ?", id)) };
  }
  get(id, opts) { return this.out(this.one("SELECT * FROM checkouts WHERE id = ?", id), opts); }
  list(limit = 50, status = null) {
    const n = Math.min(Number(limit) || 50, 200);
    const rows = status ? this.sql.exec("SELECT * FROM checkouts WHERE status = ? ORDER BY created_at DESC LIMIT ?", status, n).toArray() : this.sql.exec("SELECT * FROM checkouts ORDER BY created_at DESC LIMIT ?", n).toArray();
    return rows.map(c => this.out(c));
  }
  async cancel(id) {
    const c = this.one("SELECT * FROM checkouts WHERE id = ?", id);
    if (!c) return { error: ["NOT_FOUND", "No such checkout"] };
    if (c.status === "open") this.sql.exec("UPDATE checkouts SET status = 'cancelled' WHERE id = ?", id);
    else if (c.status !== "cancelled") return { error: ["BAD_STATE", `A ${c.status} checkout cannot be cancelled`] };
    if (c.renew_at) this.sql.exec("UPDATE checkouts SET renew_at = NULL WHERE id = ?", id);
    await this.hooks.schedule();
    return { checkout: this.get(id) };
  }
  /** Stop future renewals of a paid checkout (the customer cancelled the subscription). */
  async stopRenewal(id) {
    const c = this.one("SELECT * FROM checkouts WHERE id = ?", id);
    if (!c) return { error: ["NOT_FOUND", "No such checkout"] };
    this.sql.exec("UPDATE checkouts SET renew_at = NULL WHERE id = ?", id);
    await this.hooks.schedule();
    return { checkout: this.get(id) };
  }

  /** Buyer submits a transaction for one payment option. Returns { checkout } or { error }. */
  async submit(id, { option, tx }, watchLimit) {
    const c = this.one("SELECT * FROM checkouts WHERE id = ?", id);
    if (!c) return { error: ["NOT_FOUND", "No such checkout"] };
    if (c.status === "paid") return { checkout: this.get(id, { pub: true }) };
    if (c.status === "pending") return { error: ["PENDING", "A payment for this checkout is already being confirmed"] };
    if (c.status !== "open" || Date.now() > c.expires_at) return { error: ["EXPIRED", "This checkout is no longer open"] };
    if (c.submits >= MAX_SUBMITS) return { error: ["TOO_MANY_ATTEMPTS", "Too many attempts for this checkout"] };
    this.sql.exec("UPDATE checkouts SET submits = submits + 1 WHERE id = ?", id);   // every attempt counts
    const s = JSON.parse(c.spec), o = s.options[Number(option)];
    if (!o) return { error: ["BAD_OPTION", "Unknown payment option"] };
    if (typeof tx !== "string" || !tx.trim() || tx.length > 128) return { error: ["BAD_TX", "Transaction hash is required"] };
    const txKey = normTx(o.chain, tx);
    // a transaction pays for one checkout only: refuse one that is claimed or being confirmed elsewhere
    const claimed = this.hooks.ledger.get(o.chain, txKey);
    if (claimed && claimed.order_id !== (s.order_id ?? id)) {
      await this.hooks.ledger.risk?.reusedTx({ chain: o.chain, tx: txKey, attempted: s.order_id ?? id, existing: claimed, via: "checkout" });
      return { error: ["ALREADY_CLAIMED", "This transaction has already been used for another payment"] };
    }
    const busy = this.sql.exec("SELECT spec FROM watches WHERE chain = ? AND tx = ? AND status = 'watching'", o.chain, txKey).toArray()[0];
    if (busy && JSON.parse(busy.spec).checkoutId !== id) return { error: ["ALREADY_CLAIMED", "This transaction is already being confirmed for another payment"] };
    const w = await this.hooks.addWatch({ chain: o.chain, tx: txKey, to: o.to, minAmount: o.amount, token: o.token ?? undefined, allowBridged: o.allow_bridged,
      until: s.until, expiresIn: Math.min(Math.max(Math.ceil((c.expires_at - Date.now()) / 1000) + 1800, 900), 86400),
      orderId: s.order_id ?? id, claim: true, issuer: c.origin, checkoutId: id, account: id.slice(4, 16) }, watchLimit);
    if (w.error) return w;
    this.sql.exec("UPDATE checkouts SET status = 'pending', watch_id = ?, chain = ?, tx = ?, last_error = NULL WHERE id = ?", w.watch.id, o.chain, txKey, id);
    return { checkout: this.get(id, { pub: true }), billable: !w.existing };
  }

  /** Called by the watcher for events on a checkout's watch. */
  async onEvent(type, data) {
    const c = this.one("SELECT * FROM checkouts WHERE id = ?", data.checkout_id);
    if (!c || c.watch_id !== data.watch_id) return;
    const s = JSON.parse(c.spec);
    // fulfill_at "finalized": the checkout is paid only once the payment is final (finality guardrail)
    const waitForFinal = s.fulfill_at === "finalized" && s.platform_billing !== true;
    if (type === "payment.confirmed" && waitForFinal && data.finality !== "finalized") {
      this.sql.exec("UPDATE checkouts SET receipt = ?, result = ? WHERE id = ?", data.receipt ? JSON.stringify(data.receipt) : null, JSON.stringify(data.result), c.id);
      return;
    }
    if (type === "payment.finalized" && !(waitForFinal && c.status === "pending")) return;
    if (type === "payment.reverted") return this.onReverted(c, s, data);
    if (type === "payment.confirmed" || type === "payment.finalized") {
      if (type === "payment.finalized" && !data.receipt && c.receipt) data = { ...data, receipt: JSON.parse(c.receipt) };
      const now = Date.now();
      const renewAt = s.renew_every_days ? now + (s.renew_every_days - Math.min(s.renew_notice_days, s.renew_every_days - 1)) * 86400e3 : null;
      this.sql.exec("UPDATE checkouts SET status = 'paid', paid_at = ?, receipt = ?, result = ?, renew_at = ? WHERE id = ?", now, data.receipt ? JSON.stringify(data.receipt) : null, JSON.stringify(data.result), renewAt, c.id);
      await this.hooks.emit("checkout.paid", { checkout: this.get(c.id) });
      // plan checkouts: only ever set by the server (never by checkoutSpec), so a merchant cannot grant plans
      if (s.platform_billing === true) {
        const res = await onPlatformEvent(this.env, "checkout.paid", this.get(c.id));
        // schedule the next renewal from the customer's real due date (a renewal paid early or in grace
        // extends from the old due date), not from when this checkout happened to be paid
        const until = res && res.state && Date.parse(res.state.paid_until);
        if (until && s.renew_every_days) this.sql.exec("UPDATE checkouts SET renew_at = ? WHERE id = ?", until - Math.min(s.renew_notice_days, s.renew_every_days - 1) * 86400e3, c.id);
        await this.hooks.schedule();
      }
      return;
    }
    if (["payment.failed", "payment.underpaid", "payment.expired"].includes(type) && c.status === "pending") {
      const reason = data.code || data.result?.code || type.split(".")[1].toUpperCase();
      const reopened = Date.now() < c.expires_at;
      this.sql.exec("UPDATE checkouts SET status = ?, last_error = ?, watch_id = NULL WHERE id = ?", reopened ? "open" : "expired", reason, c.id);
      if (!reopened) await this.hooks.emit("checkout.expired", { checkout: this.get(c.id) });
    }
  }

  /** The payment behind this checkout was reorganized away or changed after it was accepted. */
  async onReverted(c, s, data) {
    if (c.status === "pending") {   // still waiting for finality (fulfill_at: finalized): reopen, like a failed payment
      const reopened = Date.now() < c.expires_at;
      this.sql.exec("UPDATE checkouts SET status = ?, last_error = 'REVERTED', watch_id = NULL WHERE id = ?", reopened ? "open" : "expired", c.id);
      if (!reopened) await this.hooks.emit("checkout.expired", { checkout: this.get(c.id) });
      return;
    }
    if (c.status !== "paid") return;
    // plan checkouts are never changed here (plans follow billing rules); the payment.reverted event is the signal
    if (s.platform_billing === true) return;
    this.sql.exec("UPDATE checkouts SET status = 'reverted', last_error = ?, renew_at = NULL WHERE id = ?", "REVERTED: " + String(data.reason || ""), c.id);
    await this.hooks.emit("checkout.reverted", { checkout: this.get(c.id), reason: data.reason ?? null, receipt: data.receipt ?? null });
  }

  nextDue() {
    const a = this.one("SELECT MIN(expires_at) AS t FROM checkouts WHERE status = 'open'")?.t;
    const b = this.one("SELECT MIN(renew_at) AS t FROM checkouts WHERE status = 'paid' AND renew_at IS NOT NULL")?.t;
    return [a, b].filter(x => x != null);
  }
  async run(now, limit) {
    for (const c of this.sql.exec("SELECT * FROM checkouts WHERE status = 'open' AND expires_at <= ? LIMIT 20", now).toArray()) {
      this.sql.exec("UPDATE checkouts SET status = 'expired' WHERE id = ?", c.id);
      await this.hooks.emit("checkout.expired", { checkout: this.get(c.id) });
    }
    for (const c of this.sql.exec("SELECT * FROM checkouts WHERE status = 'paid' AND renew_at IS NOT NULL AND renew_at <= ? LIMIT 10", now).toArray()) {
      const s = JSON.parse(c.spec);
      const dueAt = c.renew_at + Math.min(s.renew_notice_days, s.renew_every_days - 1) * 86400e3;   // = paid_at + period, or the customer's due date for plans
      // the renewal stays open until a week after it is due, so the customer has time to pay
      const spec = { ...s, expires_in: Math.min(Math.max(Math.ceil((dueAt + 7 * 86400e3 - now) / 1000), 3600), 7 * 86400) };
      const r = await this.create(spec, { origin: c.origin, limit: limit ?? 1e9, handle: c.id.slice(4, 16), renewalOf: c.id });
      this.sql.exec("UPDATE checkouts SET renew_at = NULL, renewed_by = ? WHERE id = ?", r.checkout?.id ?? null, c.id);
      if (r.checkout) await this.hooks.emit("checkout.renewal_due", { checkout: this.get(r.checkout.id), previous_checkout_id: c.id, due_at: iso(dueAt), customer_ref: s.customer_ref });
      if (r.checkout && s.platform_billing === true) await onPlatformEvent(this.env, "checkout.renewal_due", this.get(r.checkout.id));
    }
  }
}
