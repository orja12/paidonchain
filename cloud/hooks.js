// SPDX-License-Identifier: AGPL-3.0-only
// PaidOnChain Cloud: confirmation watcher, events and signed webhook delivery.
//
// Runs inside the account's Durable Object (cloud/ledger.js). One alarm drives everything: it checks
// the watches that are due, delivers the webhooks that are due, then schedules itself for the next
// due item, or not at all when nothing is pending. Intervals back off, every watch expires, retries
// are bounded, and endpoints that keep failing are disabled. That keeps Durable Object requests and
// RPC calls low on the Workers Free plan.
import { verifyPayment, signWebhook, CHAINS } from "../src/index.js";
import { rpcFor, getSigner, receiptPayload } from "../worker/core.js";
import { Checkouts } from "./checkout.js";
import { Billing } from "./billing.js";
import { Finality } from "./finality.js";

export const EVENT_TYPES = ["payment.detected", "payment.confirmed", "payment.finalized", "payment.reverted", "payment.finality_unresolved", "payment.overpaid", "payment.underpaid", "payment.failed", "payment.expired",
  "checkout.paid", "checkout.expired", "checkout.reverted", "checkout.renewal_due",
  "meter.topped_up", "meter.topup_reverted", "webhook.endpoint_failing", "webhook.endpoint_disabled", "payment.unmatched",
  "risk.spoofed_token", "risk.address_poisoning", "risk.spike", "risk.reused_tx",
  "billing.plan_activated", "billing.renewal_due", "billing.grace_started", "billing.downgraded", "billing.cancelled", "ping"];
export const EVENT_API_VERSION = "2026-12-15";
const RETRY_DELAYS_S = [10, 60, 300, 1800, 7200, 21600];   // 7 attempts over about 8.6 hours
const DISABLE_AFTER_FAILURES = 15;                           // consecutive failed attempts
const WARN_AFTER_FAILURES = 5;                               // webhook.endpoint_failing goes out once at this count
const STREAM_MAX_MS = 5 * 60_000, STREAM_HEARTBEAT_MS = 15_000, STREAM_BACKLOG = 500;
const MAX_WATCHES_PER_RUN = 6, MAX_DELIVERIES_PER_RUN = 10;   // keeps each alarm well under subrequest limits
const LEASE_MS = 60_000;
const DELIVERY_TIMEOUT_MS = 10_000;
const MAX_WATCH_S = 86_400, DEFAULT_WATCH_S = 3_600;

const rid = p => p + "_" + [...crypto.getRandomValues(new Uint8Array(10))].map(b => b.toString(16).padStart(2, "0")).join("");
const iso = ms => new Date(ms).toISOString();

/** Poll interval for a watch: starts near the chain's block time and backs off to at most 10 minutes. */
export function pollDelayS(chain, checks) {
  const c = CHAINS[chain];
  const base = c?.family === "bitcoin" ? 120 : chain === "ethereum" ? 24 : 10;
  return Math.min(base * 2 ** Math.floor(checks / 4), 600);
}

/** https only, no credentials, no IP literals or local names. Returns an error string or null. */
export function webhookUrlError(u) {
  let url;
  try { url = new URL(u); } catch { return "url must be a valid absolute URL"; }
  if (String(u).length > 512) return "url must be at most 512 characters";
  if (url.protocol !== "https:") return "url must use https";
  if (url.username || url.password) return "url must not contain credentials";
  const h = url.hostname.toLowerCase();
  if (/^[\d.]+$/.test(h) || h.includes(":") || h.startsWith("[")) return "url must use a host name, not an IP address";
  if (h === "localhost" || h.endsWith(".localhost") || h.endsWith(".local") || h.endsWith(".internal") || !h.includes(".")) return "url must be a public host name";
  return null;
}

export class Hooks {
  constructor(ctx, env, ledger) {
    this.ctx = ctx; this.env = env; this.ledger = ledger; this.sql = ctx.storage.sql;
    this.sql.exec(`CREATE TABLE IF NOT EXISTS endpoints (
      id TEXT PRIMARY KEY, url TEXT NOT NULL, events TEXT NOT NULL, status TEXT NOT NULL, created_at INTEGER NOT NULL,
      failures INTEGER NOT NULL DEFAULT 0, last_success_at INTEGER, last_failure_at INTEGER, disabled_reason TEXT)`);
    this.sql.exec(`CREATE TABLE IF NOT EXISTS watches (
      id TEXT PRIMARY KEY, chain TEXT NOT NULL, tx TEXT NOT NULL, spec TEXT NOT NULL, status TEXT NOT NULL, phase TEXT NOT NULL,
      checks INTEGER NOT NULL DEFAULT 0, detected INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL, expires_at INTEGER NOT NULL,
      next_check_at INTEGER NOT NULL, last_result TEXT, last_error TEXT)`);
    this.sql.exec("CREATE INDEX IF NOT EXISTS watches_due ON watches (status, next_check_at)");
    this.sql.exec("CREATE TABLE IF NOT EXISTS events (id TEXT PRIMARY KEY, type TEXT NOT NULL, created_at INTEGER NOT NULL, body TEXT NOT NULL)");
    this.sql.exec("CREATE INDEX IF NOT EXISTS events_time ON events (created_at DESC)");
    // per-account event sequence: a cursor for GET /v1/events?after= and the stream
    try { this.sql.exec("ALTER TABLE events ADD COLUMN seq INTEGER"); } catch { /* column exists */ }
    this.sql.exec("CREATE INDEX IF NOT EXISTS events_seq ON events (seq)");
    this.sql.exec("CREATE TABLE IF NOT EXISTS hook_meta (k TEXT PRIMARY KEY, v INTEGER NOT NULL)");
    this.streams = new Set();
    this.sql.exec(`CREATE TABLE IF NOT EXISTS deliveries (
      id TEXT PRIMARY KEY, event_id TEXT NOT NULL, endpoint_id TEXT NOT NULL, attempt INTEGER NOT NULL DEFAULT 0, status TEXT NOT NULL,
      next_at INTEGER NOT NULL, last_code INTEGER, last_error TEXT, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL)`);
    this.sql.exec("CREATE INDEX IF NOT EXISTS deliveries_due ON deliveries (status, next_at)");
    this.checkouts = new Checkouts(ctx, env, this);
    this.billing = new Billing(ctx, this);
    this.finality = new Finality(ctx, env, this);
  }

  rows(q, ...b) { return this.sql.exec(q, ...b).toArray(); }
  one(q, ...b) { return this.rows(q, ...b)[0] || null; }

  // ---------- endpoints ----------
  endpointOut(e) {
    return e && { id: e.id, url: e.url, events: JSON.parse(e.events), status: e.status, created_at: iso(e.created_at), consecutive_failures: e.failures,
      last_success_at: e.last_success_at ? iso(e.last_success_at) : null, last_failure_at: e.last_failure_at ? iso(e.last_failure_at) : null, disabled_reason: e.disabled_reason };
  }
  addEndpoint({ url, events, limit }) {
    const bad = webhookUrlError(url);
    if (bad) return { error: ["BAD_URL", bad] };
    const ev = events == null ? ["*"] : events;
    if (!Array.isArray(ev) || !ev.length || ev.some(e => e !== "*" && !EVENT_TYPES.includes(e))) return { error: ["BAD_EVENTS", "events must be a non-empty list of: *, " + EVENT_TYPES.join(", ")] };
    if (this.one("SELECT COUNT(*) AS n FROM endpoints").n >= limit) return { error: ["LIMIT_REACHED", `Your plan allows ${limit} webhook endpoints.`] };
    const id = rid("whe");
    this.sql.exec("INSERT INTO endpoints (id, url, events, status, created_at) VALUES (?, ?, ?, 'active', ?)", id, url, JSON.stringify(ev), Date.now());
    return { endpoint: this.endpointOut(this.one("SELECT * FROM endpoints WHERE id = ?", id)) };
  }
  listEndpoints() { return this.rows("SELECT * FROM endpoints ORDER BY created_at").map(e => this.endpointOut(e)); }
  deleteEndpoint(id) {
    const e = this.one("SELECT * FROM endpoints WHERE id = ?", id);
    if (!e) return { deleted: false };
    this.sql.exec("DELETE FROM endpoints WHERE id = ?", id);
    this.sql.exec("UPDATE deliveries SET status = 'skipped', updated_at = ? WHERE endpoint_id = ? AND status = 'pending'", Date.now(), id);
    return { deleted: true };
  }
  enableEndpoint(id) {
    const e = this.one("SELECT * FROM endpoints WHERE id = ?", id);
    if (!e) return { error: ["NOT_FOUND", "No such webhook endpoint"] };
    this.sql.exec("UPDATE endpoints SET status = 'active', failures = 0, disabled_reason = NULL WHERE id = ?", id);
    return { endpoint: this.endpointOut(this.one("SELECT * FROM endpoints WHERE id = ?", id)) };
  }
  deliveriesFor(endpointId, limit = 50) {
    return this.rows("SELECT d.*, e.type FROM deliveries d LEFT JOIN events e ON e.id = d.event_id WHERE d.endpoint_id = ? ORDER BY d.created_at DESC LIMIT ?", endpointId, Math.min(Number(limit) || 50, 200))
      .map(d => ({ id: d.id, event_id: d.event_id, event_type: d.type, status: d.status, attempts: d.attempt, last_status_code: d.last_code, last_error: d.last_error,
        next_attempt_at: d.status === "pending" ? iso(d.next_at) : null, created_at: iso(d.created_at), updated_at: iso(d.updated_at) }));
  }

  // ---------- events ----------
  nextSeq() {
    const cur = this.one("SELECT v FROM hook_meta WHERE k = 'event_seq'")?.v ?? (this.one("SELECT MAX(seq) AS m FROM events")?.m ?? 0);
    this.sql.exec("INSERT OR REPLACE INTO hook_meta (k, v) VALUES ('event_seq', ?)", cur + 1);
    return cur + 1;
  }
  async emit(type, data, { onlyEndpoint = null, retention = 500, excludeEndpoint = null } = {}) {
    const now = Date.now(), id = rid("evt"), seq = this.nextSeq();
    const event = { id, seq, type, created_at: iso(now), api_version: EVENT_API_VERSION, data };
    this.sql.exec("INSERT INTO events (id, type, created_at, body, seq) VALUES (?, ?, ?, ?, ?)", id, type, now, JSON.stringify(event), seq);
    this.broadcast(event);
    this.queue(event, onlyEndpoint, excludeEndpoint);
    // retention: keep the newest events and their delivery log
    // by seq, not by time: events emitted in the same millisecond must not be cut together
    const cut = this.one("SELECT seq, created_at FROM events WHERE seq IS NOT NULL ORDER BY seq DESC LIMIT 1 OFFSET ?", retention);
    if (cut) {
      const old = "(seq <= ? OR (seq IS NULL AND created_at <= ?))";
      this.sql.exec(`DELETE FROM deliveries WHERE event_id IN (SELECT id FROM events WHERE ${old}) AND status != 'pending'`, cut.seq, cut.created_at);
      this.sql.exec(`DELETE FROM events WHERE ${old} AND id NOT IN (SELECT event_id FROM deliveries WHERE status = 'pending')`, cut.seq, cut.created_at);
    }
    if (data && data.checkout_id) await this.checkouts.onEvent(type, data);
    await this.schedule();
    return event;
  }
  queue(event, onlyEndpoint, excludeEndpoint = null) {
    const now = Date.now();
    const eps = onlyEndpoint ? this.rows("SELECT * FROM endpoints WHERE id = ? AND status = 'active'", onlyEndpoint) : this.rows("SELECT * FROM endpoints WHERE status = 'active'");
    let n = 0;
    for (const e of eps) {
      const ev = JSON.parse(e.events);
      if (!onlyEndpoint && !ev.includes("*") && !ev.includes(event.type)) continue;
      if (e.id === excludeEndpoint) continue;
      this.sql.exec("INSERT INTO deliveries (id, event_id, endpoint_id, status, next_at, created_at, updated_at) VALUES (?, ?, ?, 'pending', ?, ?, ?)", rid("dlv"), event.id, e.id, now, now, now);
      n++;
    }
    return n;
  }
  /** Events in order after a cursor (seq). `gap` is true when older events were already dropped by retention. */
  eventsAfter(after = 0, limit = 100, type = null) {
    const n = Math.min(Math.max(Number(limit) || 100, 1), STREAM_BACKLOG), a = Math.max(Number(after) || 0, 0);
    const rows = type ? this.rows("SELECT body FROM events WHERE seq > ? AND type = ? ORDER BY seq LIMIT ?", a, type, n) : this.rows("SELECT body FROM events WHERE seq > ? ORDER BY seq LIMIT ?", a, n);
    const events = rows.map(x => JSON.parse(x.body));
    const oldest = this.one("SELECT MIN(seq) AS m FROM events")?.m;
    const latest = this.one("SELECT v FROM hook_meta WHERE k = 'event_seq'")?.v ?? 0;
    return { events, next_after: events.length ? events[events.length - 1].seq : Math.max(a, 0), latest_seq: latest, gap: oldest != null && a > 0 && a + 1 < oldest };
  }

  // ---------- live stream (server-sent events) ----------
  /** Open an SSE stream: the backlog after `after`, then every new event as it happens. Closed after 5 minutes (reconnect with Last-Event-ID). */
  stream(after, maxStreams = 1) {
    if (this.streams.size >= maxStreams) return new Response(JSON.stringify({ ok: false, code: "LIMIT_REACHED", error: `Your plan allows ${maxStreams} open streams.` }), { status: 429, headers: { "content-type": "application/json" } });
    const { readable, writable } = new TransformStream();
    const w = writable.getWriter(), enc = new TextEncoder();
    const client = { send: s => w.write(enc.encode(s)).catch(() => close()) };
    let closed = false;
    const close = () => { if (closed) return; closed = true; clearInterval(beat); clearTimeout(end); this.streams.delete(client); w.close().catch(() => {}); };
    const beat = setInterval(() => client.send(": keep-alive\n\n"), STREAM_HEARTBEAT_MS);
    const end = setTimeout(close, STREAM_MAX_MS);
    beat.unref?.(); end.unref?.();
    this.streams.add(client);
    client.send("retry: 3000\n\n");
    const { events, gap } = this.eventsAfter(after, STREAM_BACKLOG);
    if (gap) client.send("event: gap\ndata: {\"note\":\"older events were dropped by retention; resync with GET /v1/events\"}\n\n");
    for (const e of events) client.send(`id: ${e.seq}\nevent: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`);
    return new Response(readable, { headers: { "content-type": "text/event-stream; charset=utf-8", "cache-control": "no-store", "x-accel-buffering": "no" } });
  }
  broadcast(event) { for (const c of this.streams) c.send(`id: ${event.seq}\nevent: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`); }

  listEvents(limit = 50, type = null) {
    const n = Math.min(Number(limit) || 50, 200);
    const r = type ? this.rows("SELECT body FROM events WHERE type = ? ORDER BY created_at DESC, rowid DESC LIMIT ?", type, n) : this.rows("SELECT body FROM events ORDER BY created_at DESC, rowid DESC LIMIT ?", n);
    return r.map(x => JSON.parse(x.body));
  }
  async replay(eventId, endpointId = null) {
    const e = this.one("SELECT body FROM events WHERE id = ?", eventId);
    if (!e) return { error: ["NOT_FOUND", "No such event (events are kept for a limited time)"] };
    const queued = this.queue(JSON.parse(e.body), endpointId);
    await this.schedule();
    return { queued };
  }

  // ---------- watches ----------
  watchOut(w) {
    if (!w) return null;
    const s = JSON.parse(w.spec);
    return { id: w.id, status: w.status, chain: w.chain, tx: w.tx, to: s.to, token: s.token ?? null, min_amount: s.minAmount, order_id: s.orderId ?? null, claim: !!s.claim,
      until: s.until, checks: w.checks, created_at: iso(w.created_at), expires_at: iso(w.expires_at),
      next_check_at: ["watching"].includes(w.status) ? iso(w.next_check_at) : null, last_result: w.last_result ? JSON.parse(w.last_result) : null, last_error: w.last_error };
  }
  async addWatch(spec, limit) {
    const active = this.one("SELECT * FROM watches WHERE chain = ? AND tx = ? AND status = 'watching'", spec.chain, spec.tx);
    if (active) return { watch: this.watchOut(active), existing: true };
    if (this.one("SELECT COUNT(*) AS n FROM watches WHERE status = 'watching'").n >= limit) return { error: ["LIMIT_REACHED", `Your plan allows ${limit} active watches.`] };
    const now = Date.now(), id = rid("wat");
    const ttl = Math.min(Math.max(Number(spec.expiresIn) || DEFAULT_WATCH_S, 60), MAX_WATCH_S);
    this.sql.exec("INSERT INTO watches (id, chain, tx, spec, status, phase, created_at, expires_at, next_check_at) VALUES (?, ?, ?, ?, 'watching', 'confirm', ?, ?, ?)",
      id, spec.chain, spec.tx, JSON.stringify(spec), now, now + ttl * 1000, now);
    await this.schedule();
    return { watch: this.watchOut(this.one("SELECT * FROM watches WHERE id = ?", id)) };
  }
  getWatch(id) { return this.watchOut(this.one("SELECT * FROM watches WHERE id = ?", id)); }
  listWatches(limit = 50, status = null) {
    const n = Math.min(Number(limit) || 50, 200);
    return (status ? this.rows("SELECT * FROM watches WHERE status = ? ORDER BY created_at DESC LIMIT ?", status, n) : this.rows("SELECT * FROM watches ORDER BY created_at DESC LIMIT ?", n)).map(w => this.watchOut(w));
  }
  async cancelWatch(id) {
    const w = this.one("SELECT * FROM watches WHERE id = ?", id);
    if (!w) return { error: ["NOT_FOUND", "No such watch"] };
    if (w.status === "watching") this.sql.exec("UPDATE watches SET status = 'cancelled' WHERE id = ?", id);
    await this.schedule();
    return { watch: this.getWatch(id) };
  }

  eventData(w, s, result, extra = {}) {
    return { watch_id: w.id, chain: w.chain, tx: w.tx, to: s.to, token: result?.token ?? s.token ?? null, min_amount: s.minAmount, order_id: s.orderId ?? null, ...(s.checkoutId ? { checkout_id: s.checkoutId } : {}), result, ...extra };
  }

  async checkWatch(w) {
    const now = Date.now(), s = JSON.parse(w.spec);
    // lease: if this run is interrupted, the watch is retried after the lease instead of being lost or doubled
    this.sql.exec("UPDATE watches SET next_check_at = ? WHERE id = ?", now + LEASE_MS, w.id);
    const finalPhase = w.phase === "finalize";
    let r;
    try {
      r = await verifyPayment({ chain: w.chain, tx: w.tx, to: s.to, minAmount: s.minAmount, token: s.token, decimals: s.decimals, allowBridged: !!s.allowBridged,
        minConfirmations: s.minConfirmations, finality: finalPhase ? "finalized" : s.finality, rpc: rpcFor(this.env, w.chain), details: s.orderId != null });
    } catch (e) {
      const transient = e && typeof e.code === "string" && e.code.startsWith("RPC");
      if (!transient) {   // the request itself is invalid; nothing will change by retrying
        this.sql.exec("UPDATE watches SET status = 'failed', checks = checks + 1, last_error = ? WHERE id = ?", String(e?.code || "ERROR") + ": " + String(e?.message || e).slice(0, 200), w.id);
        await this.emit("payment.failed", this.eventData(w, s, null, { code: e?.code || "ERROR", reason: String(e?.message || e).slice(0, 200) }));
        return;
      }
      return this.reschedule(w, now, { last_error: e.code });
    }
    const checks = w.checks + 1;
    this.sql.exec("UPDATE watches SET checks = ?, last_result = ?, last_error = NULL WHERE id = ?", checks, JSON.stringify(r), w.id);

    if (r.ok) {
      if (!finalPhase) {
        let receipt = null, claim = null;
        const finalizedAlready = s.finality === "finalized" || (CHAINS[w.chain]?.family === "solana" && (s.finality ?? CHAINS[w.chain].finality) === "finalized");
        if (s.orderId != null) {
          const payload = receiptPayload(this.env, s.issuer, { chain: w.chain, tx: w.tx, to: s.to, minAmount: s.minAmount, orderId: s.orderId, r, account: s.account ?? null, finality: finalizedAlready ? "finalized" : "confirmed" });
          receipt = (await this.ledger.journal.sign(payload, { kind: s.checkoutId ? "checkout" : "watch", ref: s.orderId, account: s.account ?? null }).catch(() => ({ receipt: null }))).receipt;
        }
        if (s.claim && s.orderId != null) {
          const c = this.ledger.claim({ chain: w.chain, tx: w.tx, order_id: s.orderId, result: r, receipt });
          if (c.status === "conflict") {
            this.sql.exec("UPDATE watches SET status = 'failed', last_error = 'ALREADY_CLAIMED' WHERE id = ?", w.id);
            await this.emit("payment.failed", this.eventData(w, s, r, { code: "ALREADY_CLAIMED", claimed_by_order_id: c.claim.order_id, receipt: c.claim.receipt }));
            return;
          }
          claim = { status: c.status, claimed_at: c.claim.claimed_at };
        }
        if (finalizedAlready && claim) this.ledger.setClaimFinality(w.chain, w.tx, "finalized", now);
        this.sql.exec("UPDATE watches SET status = ? WHERE id = ?", finalizedAlready && s.until === "finalized" ? "finalized" : "confirmed", w.id);
        await this.emit("payment.confirmed", this.eventData(w, s, r, { receipt, claim, finality: finalizedAlready ? "finalized" : "confirmed" }));
        if (r.overpaid) await this.emit("payment.overpaid", this.eventData(w, s, r, { receipt }));
        if (finalizedAlready) {   // checked at final depth already: nothing left to re-check
          if (s.until === "finalized") await this.emit("payment.finalized", this.eventData(w, s, r, { receipt, finality: "finalized" }));
          return;
        }
        // finality guardrail: re-check at the chain's finality horizon -> payment.finalized or payment.reverted
        await this.finality.schedule({ chain: w.chain, tx: w.tx, to: s.to, minAmount: s.minAmount, token: s.token, decimals: s.decimals, allowBridged: !!s.allowBridged,
          orderId: s.orderId ?? null, claimed: !!claim, watchId: w.id, checkoutId: s.checkoutId ?? null, issuer: s.issuer }, { original: r, receipt });
        return;
      }
      // watches created before finality re-checks existed may still be in this phase
      this.sql.exec("UPDATE watches SET status = 'finalized' WHERE id = ?", w.id);
      this.ledger.setClaimFinality(w.chain, w.tx, "finalized", now);
      await this.emit("payment.finalized", this.eventData(w, s, r, { finality: "finalized" }));
      return;
    }
    if (r.code === "UNDERPAID") {
      this.sql.exec("UPDATE watches SET status = 'underpaid' WHERE id = ?", w.id);
      await this.emit("payment.underpaid", this.eventData(w, s, r));
      return;
    }
    if (r.code === "FAILED_TX" || r.code === "NO_TRANSFER") {
      this.sql.exec("UPDATE watches SET status = 'failed' WHERE id = ?", w.id);
      await this.emit("payment.failed", this.eventData(w, s, r, { code: r.code, reason: r.reason }));
      return;
    }
    // NOT_FOUND, PENDING, NOT_FINAL: keep watching
    if (!w.detected && r.code !== "NOT_FOUND") {
      this.sql.exec("UPDATE watches SET detected = 1 WHERE id = ?", w.id);
      await this.emit("payment.detected", this.eventData(w, s, r));
    }
    return this.reschedule({ ...w, checks }, now, {});
  }

  async reschedule(w, now, { last_error = null }) {
    if (now >= w.expires_at) {
      this.sql.exec("UPDATE watches SET status = 'expired', last_error = COALESCE(?, last_error) WHERE id = ?", last_error, w.id);
      const s = JSON.parse(w.spec), last = this.one("SELECT last_result FROM watches WHERE id = ?", w.id)?.last_result;
      await this.emit("payment.expired", this.eventData(w, s, last ? JSON.parse(last) : null));
      return;
    }
    const next = Math.min(now + pollDelayS(w.chain, w.checks) * 1000, w.expires_at);
    this.sql.exec("UPDATE watches SET next_check_at = ?, last_error = COALESCE(?, last_error) WHERE id = ?", next, last_error, w.id);
  }

  // ---------- delivery ----------
  async deliver(d) {
    const now = Date.now();
    this.sql.exec("UPDATE deliveries SET next_at = ? WHERE id = ?", now + LEASE_MS, d.id);   // lease
    const ep = this.one("SELECT * FROM endpoints WHERE id = ?", d.endpoint_id);
    const ev = this.one("SELECT body FROM events WHERE id = ?", d.event_id);
    if (!ep || ep.status !== "active" || !ev) { this.sql.exec("UPDATE deliveries SET status = 'skipped', updated_at = ? WHERE id = ?", now, d.id); return; }
    const attempt = d.attempt + 1;
    let code = null, error = null;
    try {
      const signer = await getSigner(this.env);
      if (!signer) throw new Error("signing key not configured");
      const sig = await signWebhook({ body: ev.body, key: signer.jwk, kid: signer.kid });
      const ctrl = new AbortController(), timer = setTimeout(() => ctrl.abort(), DELIVERY_TIMEOUT_MS);
      const event = JSON.parse(ev.body);
      try {
        const res = await fetch(ep.url, { method: "POST", redirect: "manual", signal: ctrl.signal, headers: {
          "content-type": "application/json", "user-agent": "PaidOnChain-Webhooks/1", "paidonchain-signature": sig,
          "paidonchain-event": event.type, "paidonchain-event-id": event.id, "paidonchain-delivery": d.id,
          ...(event.seq != null ? { "paidonchain-event-seq": String(event.seq) } : {}), "idempotency-key": event.id }, body: ev.body });
        code = res.status;
        if (res.status < 200 || res.status >= 300) error = "HTTP " + res.status;
      } finally { clearTimeout(timer); }
    } catch (e) { error = e?.name === "AbortError" ? "timeout after 10 s" : String(e?.message || e).slice(0, 200); }

    if (!error) {
      this.sql.exec("UPDATE deliveries SET status = 'delivered', attempt = ?, last_code = ?, last_error = NULL, updated_at = ? WHERE id = ?", attempt, code, now, d.id);
      this.sql.exec("UPDATE endpoints SET failures = 0, last_success_at = ? WHERE id = ?", now, ep.id);
      return;
    }
    const failures = ep.failures + 1;
    this.sql.exec("UPDATE endpoints SET failures = ?, last_failure_at = ? WHERE id = ?", failures, now, ep.id);
    if (attempt > RETRY_DELAYS_S.length) this.sql.exec("UPDATE deliveries SET status = 'failed', attempt = ?, last_code = ?, last_error = ?, updated_at = ? WHERE id = ?", attempt, code, error, now, d.id);
    else this.sql.exec("UPDATE deliveries SET attempt = ?, last_code = ?, last_error = ?, next_at = ?, updated_at = ? WHERE id = ?", attempt, code, error, now + RETRY_DELAYS_S[attempt - 1] * 1000, now, d.id);
    if (failures >= DISABLE_AFTER_FAILURES) {
      this.sql.exec("UPDATE endpoints SET status = 'disabled', disabled_reason = ? WHERE id = ?", `${failures} consecutive failed deliveries; re-enable it once the endpoint works`, ep.id);
      this.sql.exec("UPDATE deliveries SET status = 'skipped', updated_at = ? WHERE endpoint_id = ? AND status = 'pending'", now, ep.id);
      await this.emit("webhook.endpoint_disabled", { endpoint_id: ep.id, url: ep.url, consecutive_failures: failures, last_error: error, last_status_code: code });
    } else if (failures === WARN_AFTER_FAILURES) {
      // tell the other endpoints (and the stream / events cursor), not the one that is failing
      await this.emit("webhook.endpoint_failing", { endpoint_id: ep.id, url: ep.url, consecutive_failures: failures, disables_after: DISABLE_AFTER_FAILURES, last_error: error, last_status_code: code }, { excludeEndpoint: ep.id });
    }
  }

  // ---------- scheduling ----------
  nextDue() {
    const a = this.one("SELECT MIN(next_check_at) AS t FROM watches WHERE status = 'watching'")?.t;
    const b = this.one("SELECT MIN(next_at) AS t FROM deliveries WHERE status = 'pending'")?.t;
    const ts = [a, b, ...this.checkouts.nextDue(), ...this.billing.nextDue(), ...this.finality.nextDue(), ...(this.addresses?.nextDue() ?? [])].filter(x => x != null);
    return ts.length ? Math.min(...ts) : null;
  }
  async schedule() {
    const t = this.nextDue();
    if (t == null) { await this.ctx.storage.deleteAlarm(); return; }
    const cur = await this.ctx.storage.getAlarm();
    const want = Math.max(t, Date.now() + 1000);
    if (cur == null || cur > want) await this.ctx.storage.setAlarm(want);
  }
  async alarm() {
    const now = Date.now();
    for (const d of this.rows("SELECT * FROM deliveries WHERE status = 'pending' AND next_at <= ? ORDER BY next_at LIMIT ?", now, MAX_DELIVERIES_PER_RUN)) await this.deliver(d);
    if (this.addresses) await this.addresses.run(now);   // may submit checkouts, which add watches checked below
    for (const w of this.rows("SELECT * FROM watches WHERE status = 'watching' AND next_check_at <= ? ORDER BY next_check_at LIMIT ?", Date.now(), MAX_WATCHES_PER_RUN)) await this.checkWatch(w);
    await this.finality.run(now);
    await this.checkouts.run(now);
    await this.billing.run(now);
    // events created during this run are delivered now (first attempt), not on the next alarm
    const sent = new Set();
    for (const d of this.rows("SELECT * FROM deliveries WHERE status = 'pending' AND attempt = 0 AND next_at <= ? ORDER BY next_at LIMIT ?", Date.now(), MAX_DELIVERIES_PER_RUN)) { if (!sent.has(d.id)) { sent.add(d.id); await this.deliver(d); } }
    await this.ctx.storage.deleteAlarm();
    await this.schedule();
  }
}
