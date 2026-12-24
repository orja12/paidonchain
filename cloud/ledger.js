// SPDX-License-Identifier: AGPL-3.0-only
// PaidOnChain Cloud: double-claim ledger.
//
// One SQLite-backed Durable Object per API account. A (chain, tx) pair can be claimed by exactly one
// order_id. Durable Objects process one request at a time and SQL calls are synchronous, so the
// check-and-insert in claim() is atomic: two concurrent requests for the same tx cannot both win.
// Runs on the Workers Free plan (SQLite storage backend, declared with new_sqlite_classes).

import { Hooks } from "./hooks.js";
import { Usage } from "./usage.js";
import { Journal } from "./journal.js";
import { Meters } from "./meters.js";
import { Addresses, addressSpec } from "./addresses.js";
import { Risk } from "./risk.js";
import { Reconcile } from "./reconcile.js";
import { X402Gate } from "./x402.js";

const MAX_LIST = 100;

export class Ledger {
  constructor(ctx, env) {
    this.ctx = ctx;
    this.env = env;
    this.init();
  }

  init() {
    this.sql = this.ctx.storage.sql;
    this.sql.exec(`CREATE TABLE IF NOT EXISTS claims (
      chain TEXT NOT NULL,
      tx TEXT NOT NULL,
      order_id TEXT NOT NULL,
      claimed_at INTEGER NOT NULL,
      result TEXT NOT NULL,
      receipt TEXT,
      PRIMARY KEY (chain, tx)
    )`);
    this.sql.exec("CREATE INDEX IF NOT EXISTS claims_by_time ON claims (claimed_at DESC)");
    // finality of the claimed payment: confirmed (default) -> finalized | reverted (cloud/finality.js)
    for (const col of ["finality TEXT", "finality_at INTEGER"]) { try { this.sql.exec("ALTER TABLE claims ADD COLUMN " + col); } catch { /* column exists */ } }
    this.journal = new Journal(this.ctx, this.env);       // version 2 receipts, chained per account
    this.hooks = new Hooks(this.ctx, this.env, this);   // watcher, events and webhooks for the same account
    this.usage = new Usage(this.ctx, this.hooks.billing);   // allowance and credits; limits follow the billing state
    this.meters = new Meters(this.ctx, this.env, this);       // prepaid balances for agents (top up once, debit per call)
    this.risk = new Risk(this.ctx, this.env, this);             // non-blocking, evidence-backed risk signals
    this.addresses = new Addresses(this.ctx, this.env, this);
    this.reconcile = new Reconcile(this.ctx, this.env, this);   // reconciliation ledger, month close, exports   // server-side watching of the merchant's own addresses
    this.hooks.addresses = this.addresses;
    this.x402 = null;   // pay-per-call payments: created on first use, only in the x402 object
  }

  /** Delete everything this account stored (claims, watches, events, webhooks, checkouts, usage, billing). */
  async wipe() {
    await this.ctx.storage.deleteAlarm();
    if (typeof this.ctx.storage.deleteAll === "function") await this.ctx.storage.deleteAll();
    else for (const t of this.sql.exec("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'").toArray()) this.sql.exec(`DROP TABLE IF EXISTS "${t.name}"`);
    this.init();   // empty tables again, in case the object keeps serving requests
  }

  async alarm() { return this.hooks.alarm(); }

  row(r) {
    return r ? { chain: r.chain, tx: r.tx, order_id: r.order_id, claimed_at: new Date(r.claimed_at).toISOString(), result: JSON.parse(r.result), receipt: r.receipt ? JSON.parse(r.receipt) : null,
      finality: r.finality || "confirmed", finality_at: r.finality_at ? new Date(r.finality_at).toISOString() : null } : null;
  }

  get(chain, tx) {
    return this.row(this.sql.exec("SELECT * FROM claims WHERE chain = ? AND tx = ?", chain, tx).toArray()[0]);
  }

  /** Atomically claim (chain, tx) for order_id. Returns { status: "new" | "existing" | "conflict", claim }. */
  claim({ chain, tx, order_id, result, receipt, finality = null }) {
    // No await between the lookup and the insert: inside a Durable Object this block cannot interleave.
    const existing = this.get(chain, tx);
    if (existing) return { status: existing.order_id === order_id ? "existing" : "conflict", claim: existing };
    const now = Date.now();
    this.sql.exec("INSERT INTO claims (chain, tx, order_id, claimed_at, result, receipt, finality, finality_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
      chain, tx, order_id, now, JSON.stringify(result), receipt ? JSON.stringify(receipt) : null, finality === "finalized" ? "finalized" : "confirmed", finality === "finalized" ? now : null);
    return { status: "new", claim: this.get(chain, tx) };
  }

  /** Record the finality outcome of a claimed payment. Returns the claim, or null when the tx was not claimed. */
  setClaimFinality(chain, tx, finality, at = Date.now()) {
    this.sql.exec("UPDATE claims SET finality = ?, finality_at = ? WHERE chain = ? AND tx = ?", finality, at, chain, tx);
    return this.get(chain, tx);
  }

  release(chain, tx) {
    const before = this.get(chain, tx);
    if (before) this.sql.exec("DELETE FROM claims WHERE chain = ? AND tx = ?", chain, tx);
    return before;
  }

  list(limit = 50, before = null) {
    const n = Math.min(Math.max(1, Number(limit) || 50), MAX_LIST);
    const rows = before == null
      ? this.sql.exec("SELECT * FROM claims ORDER BY claimed_at DESC LIMIT ?", n).toArray()
      : this.sql.exec("SELECT * FROM claims WHERE claimed_at < ? ORDER BY claimed_at DESC LIMIT ?", Number(before), n).toArray();
    return rows.map(r => this.row(r));
  }

  count() {
    return this.sql.exec("SELECT COUNT(*) AS n FROM claims").toArray()[0].n;
  }

  // Internal fetch interface used by the Worker (the Durable Object is never exposed publicly).
  async fetch(req) {
    const url = new URL(req.url);
    const body = req.method === "POST" ? await req.json() : null;
    const q = url.searchParams;
    let out;
    switch (url.pathname) {
      case "/get": out = { claim: this.get(q.get("chain"), q.get("tx")) }; break;
      case "/claim": out = this.claim(body); if (out.status === "conflict") await this.risk.reusedTx({ chain: body.chain, tx: body.tx, attempted: body.order_id, existing: out.claim, via: "verify" }); break;
      case "/risk/reused": await this.risk.reusedTx(body); out = { ok: true }; break;
      case "/release": out = { released: this.release(body.chain, body.tx) }; break;
      case "/list": out = { claims: this.list(q.get("limit"), q.get("before")), total: this.count() }; break;
      case "/hooks/endpoints/add": out = this.hooks.addEndpoint(body); break;
      case "/hooks/endpoints": out = { endpoints: this.hooks.listEndpoints() }; break;
      case "/hooks/endpoints/delete": out = this.hooks.deleteEndpoint(body.id); break;
      case "/hooks/endpoints/enable": out = this.hooks.enableEndpoint(body.id); break;
      case "/hooks/endpoints/deliveries": out = { deliveries: this.hooks.deliveriesFor(q.get("id"), q.get("limit")) }; break;
      case "/hooks/endpoints/test": out = this.hooks.listEndpoints().some(e => e.id === body.id) ? { event: await this.hooks.emit("ping", { message: "Test delivery from PaidOnChain" }, { onlyEndpoint: body.id }) } : { error: ["NOT_FOUND", "No such webhook endpoint"] }; break;
      case "/hooks/events": out = q.get("after") != null ? this.hooks.eventsAfter(q.get("after"), q.get("limit"), q.get("type")) : { events: this.hooks.listEvents(q.get("limit"), q.get("type")) }; break;
      case "/hooks/stream": return this.hooks.stream(q.get("after"), Number(q.get("max")) || 1);
      case "/hooks/events/replay": out = await this.hooks.replay(body.id, body.endpoint_id ?? null); break;
      case "/hooks/watches/add": out = await this.hooks.addWatch(body.spec, body.limit); break;
      case "/hooks/watches": out = { watches: this.hooks.listWatches(q.get("limit"), q.get("status")) }; break;
      case "/hooks/watches/get": out = { watch: this.hooks.getWatch(q.get("id")) }; break;
      case "/hooks/watches/cancel": out = await this.hooks.cancelWatch(body.id); break;
      case "/journal/sign": out = await this.journal.sign(body.payload, { kind: body.kind, ref: body.ref, account: body.account }); break;
      case "/journal/list": out = { entries: this.journal.list(q.get("after"), q.get("limit")), head: this.journal.head(), account: this.journal.account() }; break;
      case "/journal/statement": out = await this.journal.statement(q.get("period"), { iss: q.get("iss"), withReceipts: q.get("receipts") === "1" }); break;
      case "/meters/topup": out = await this.meters.topup(body); break;
      case "/meters/debit": out = await this.meters.debit(body); break;
      case "/meters/list": out = { meters: this.meters.list(q.get("limit")), usage: this.meters.usage() }; break;
      case "/meters/get": out = this.meters.detail(q.get("payer"), q.get("limit")); break;
      case "/meters/tokens/create": out = await this.meters.createToken(body); break;
      case "/meters/tokens/list": out = { tokens: this.meters.listTokens(q.get("payer")) }; break;
      case "/meters/tokens/revoke": out = this.meters.revokeToken(body.payer, body.id); break;
      case "/meters/settings/get": out = { settings: this.meters.settings() }; break;
      case "/meters/settings/set": out = { settings: this.meters.setSettings(body.settings) }; break;
      case "/finality/schedule": out = await this.hooks.finality.schedule(body.spec, { original: body.original ?? null, receipt: body.receipt ?? null }); break;
      case "/finality/list": out = { rechecks: this.hooks.finality.list(q.get("limit"), q.get("status")) }; break;
      case "/finality/get": out = { recheck: this.hooks.finality.forTx(q.get("chain"), q.get("tx")) }; break;
      case "/addresses/add": { const v = addressSpec(body.spec || {}, { hasAccountRpc: ch => this.addresses.accountRpc(ch).length > 0 }); out = v.error ? v : await this.addresses.add(v.spec, { issuer: body.issuer, account: body.account ?? null }); break; }
      case "/addresses/list": out = { addresses: this.addresses.list(), settings: this.addresses.settingsOut() }; break;
      case "/addresses/get": out = this.addresses.get(q.get("id")); break;
      case "/addresses/delete": out = await this.addresses.remove(body.id); break;
      case "/addresses/transfers": out = { transfers: this.addresses.transfers({ status: q.get("status"), address_id: q.get("address_id"), limit: q.get("limit") }) }; break;
      case "/addresses/match": out = await this.addresses.manualMatch(body.id, body.order_id); break;
      case "/reconcile/report": out = this.reconcile.report(body.period, { valuationOpts: body.valuation }); break;
      case "/reconcile/export": out = this.reconcile.exportCsv(body.period, body.format, body.valuation); if (out.report) delete out.report; break;
      case "/addresses/settings/get": out = { settings: this.addresses.settingsOut() }; break;
      case "/addresses/settings/set": out = { settings: this.addresses.setSettings(body.settings) }; break;
      case "/x402/begin": case "/x402/abandon": case "/x402/settling": case "/x402/settled": case "/x402/noteTx": case "/x402/stats":
        this.x402 ??= new X402Gate(this.ctx); out = this.x402[url.pathname.slice(6)](body ?? undefined); break;
      case "/account/delete": await this.wipe(); out = { deleted: true }; break;
      case "/billing/state": out = { billing: this.hooks.billing.state() }; break;
      case "/billing/activate": out = await this.hooks.billing.activate(body); break;
      case "/billing/renewal_due": out = await this.hooks.billing.renewalDue(body); break;
      case "/billing/pending": out = { billing: this.hooks.billing.setPending(body.pending) }; break;
      case "/billing/cancel": out = await this.hooks.billing.cancel(); break;
      case "/usage/sync": out = { usage: this.usage.sync(body.snapshot) }; break;
      case "/usage/consume": out = this.usage.consume(body.snapshot); break;
      case "/usage/refund": out = this.usage.refund(body.spent); break;
      case "/usage/credit": this.usage.sync(body.snapshot); out = this.usage.addCredits(body.n); break;
      case "/usage/daily": out = { days: this.usage.daily(q.get("days")) }; break;
      case "/usage/get": out = { usage: this.usage.out() }; break;
      case "/checkouts/create": out = await this.hooks.checkouts.create(body.spec, { origin: body.origin, limit: body.limit, handle: body.handle }); break;
      case "/checkouts": out = { checkouts: this.hooks.checkouts.list(q.get("limit"), q.get("status")) }; break;
      case "/checkouts/get": out = { checkout: this.hooks.checkouts.get(q.get("id"), { pub: q.get("public") === "1" }) }; break;
      case "/checkouts/cancel": out = await this.hooks.checkouts.cancel(body.id); break;
      case "/checkouts/stop-renewal": out = await this.hooks.checkouts.stopRenewal(body.id); break;
      case "/checkouts/submit": out = await this.hooks.checkouts.submit(body.id, body, body.watchLimit); break;
      default: return new Response("not found", { status: 404 });
    }
    return Response.json(out);
  }
}

/** Client used by the Worker. Returns null when the LEDGER binding is not configured (e.g. a self-hosted deploy without it). */
export function ledgerFor(env, accountId) {
  const ns = env && env.LEDGER;
  if (!ns) return null;
  const stub = ns.get(ns.idFromName("acct:" + accountId));
  const call = async (path, body) => {
    const r = await stub.fetch("https://ledger.internal" + path, body ? { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) } : undefined);
    if (!r.ok) throw new Error("ledger " + r.status);
    return r.json();
  };
  return {
    get: (chain, tx) => call(`/get?chain=${encodeURIComponent(chain)}&tx=${encodeURIComponent(tx)}`).then(x => x.claim),
    claim: rec => call("/claim", rec),
    release: (chain, tx) => call("/release", { chain, tx }).then(x => x.released),
    hooks: (path, body) => call("/hooks/" + path, body),
    finality: (path, body) => call("/finality/" + path, body),
    journal: (path, body) => call("/journal/" + path, body),
    meters: (path, body) => call("/meters/" + path, body),
    addresses: (path, body) => call("/addresses/" + path, body),
    risk: (path, body) => call("/risk/" + path, body),
    reconcile: (path, body) => call("/reconcile/" + path, body),
    usage: (path, body) => call("/usage/" + path, body),
    billing: (path, body) => call("/billing/" + path, body),
    x402: (path, body) => call("/x402/" + path, body),
    deleteAll: () => call("/account/delete", {}),
    /** The raw response (for streams). */
    raw: path => stub.fetch("https://ledger.internal" + path),
    checkouts: (path, body) => call("/checkouts" + (!path ? "" : path.startsWith("?") ? path : "/" + path), body),
    list: (limit, before) => call(`/list?limit=${encodeURIComponent(limit ?? 50)}` + (before != null ? `&before=${encodeURIComponent(before)}` : "")),
  };
}
