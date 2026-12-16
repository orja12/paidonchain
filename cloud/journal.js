// SPDX-License-Identifier: AGPL-3.0-only
// PaidOnChain Cloud: tamper-evident receipt journal.
//
// Every receipt an account is issued (verifications, watches, checkouts, meter debits) is signed here,
// inside the account's Durable Object, as a version 2 receipt with a monotonic `seq` and `prev`, the hash
// of the account's previous receipt. Signing is serialized with a promise chain, because awaiting the
// signature would otherwise let two requests read the same head. Statements sign a period's range
// (count, first/last seq, the chain's anchor and head, and a Merkle root) so a whole month can be checked
// offline with checkStatement().
import { signReceipt, signStatement, receiptHash, merkleRoot } from "../src/index.js";
import { getSigner } from "../worker/core.js";

export const JOURNAL_RETENTION_MS = 400 * 86400e3;   // 13 months: a full year of statements plus a margin
export const MAX_STATEMENT_RECEIPTS = 5000;
const PRUNE_BATCH = 200;
const iso = ms => new Date(ms).toISOString();
export const periodOf = ms => new Date(ms).toISOString().slice(0, 7);
export const PERIOD = /^\d{4}-(0[1-9]|1[0-2])$/;

export class Journal {
  constructor(ctx, env) {
    this.ctx = ctx; this.env = env; this.sql = ctx.storage.sql;
    this.sql.exec(`CREATE TABLE IF NOT EXISTS journal (
      seq INTEGER PRIMARY KEY, hash TEXT NOT NULL, kind TEXT NOT NULL, ref TEXT, period TEXT NOT NULL, created_at INTEGER NOT NULL, receipt TEXT NOT NULL)`);
    this.sql.exec("CREATE INDEX IF NOT EXISTS journal_period ON journal (period, seq)");
    this.sql.exec("CREATE TABLE IF NOT EXISTS meta (k TEXT PRIMARY KEY, v TEXT NOT NULL)");
    this.lock = Promise.resolve();
  }

  one(q, ...b) { return this.sql.exec(q, ...b).toArray()[0] || null; }
  account() { return this.one("SELECT v FROM meta WHERE k = 'account'")?.v ?? null; }
  setAccount(handle) {
    if (typeof handle === "string" && /^[0-9a-f]{12}$/.test(handle) && !this.account()) this.sql.exec("INSERT OR REPLACE INTO meta (k, v) VALUES ('account', ?)", handle);
  }
  head() { const r = this.one("SELECT seq, hash FROM journal ORDER BY seq DESC LIMIT 1"); return r ? { seq: r.seq, hash: r.hash } : { seq: 0, hash: null }; }

  /**
   * Sign a receipt payload into the journal. Returns { receipt } or { receipt: null, receipt_error }.
   * kind: verify | watch | checkout | meter_topup | meter_debit; ref: order id, payer, etc.
   */
  sign(payload, { kind = "verify", ref = null, account = null } = {}) {
    const run = this.lock.then(() => this.signNow(payload, { kind, ref, account }));
    this.lock = run.catch(() => {});
    return run;
  }
  async signNow(payload, { kind, ref, account }) {
    const s = await getSigner(this.env).catch(() => null);
    if (!s) return { receipt: null, receipt_error: "SIGNING_DISABLED" };
    if (account) this.setAccount(account);
    const head = this.head(), now = Date.now();
    const p = { ...payload, account: payload.account ?? this.account(), seq: head.seq + 1, prev: head.hash };
    const receipt = await signReceipt({ payload: p, key: s.jwk, kid: s.kid, v: 2 });
    const hash = await receiptHash(receipt);
    this.sql.exec("INSERT INTO journal (seq, hash, kind, ref, period, created_at, receipt) VALUES (?, ?, ?, ?, ?, ?, ?)",
      p.seq, hash, kind, ref == null ? null : String(ref).slice(0, 128), periodOf(now), now, JSON.stringify(receipt));
    if (p.seq % 100 === 0) this.prune(now);
    return { receipt };
  }

  /** Drop entries older than the retention window (signed statements stay verifiable with the receipts you exported). */
  prune(now = Date.now()) {
    this.sql.exec("DELETE FROM journal WHERE seq IN (SELECT seq FROM journal WHERE created_at < ? ORDER BY seq LIMIT ?)", now - JOURNAL_RETENTION_MS, PRUNE_BATCH);
  }

  entry(r) { return { seq: r.seq, hash: r.hash, kind: r.kind, ref: r.ref, created_at: iso(r.created_at), receipt: JSON.parse(r.receipt) }; }
  list(after = 0, limit = 100) {
    const n = Math.min(Math.max(Number(limit) || 100, 1), 500);
    return this.sql.exec("SELECT * FROM journal WHERE seq > ? ORDER BY seq LIMIT ?", Number(after) || 0, n).toArray().map(r => this.entry(r));
  }

  /** Sign a statement for a calendar month (UTC). Returns { statement, receipts? } or { error }. */
  async statement(period, { iss, withReceipts = false } = {}) {
    if (!PERIOD.test(period || "")) return { error: ["BAD_PERIOD", "period must be YYYY-MM"] };
    if (period > periodOf(Date.now())) return { error: ["BAD_PERIOD", "period is in the future"] };
    const s = await getSigner(this.env).catch(() => null);
    if (!s) return { error: ["SIGNING_DISABLED", "Statements need a receipt signing key on this deployment."] };
    const rows = this.sql.exec("SELECT * FROM journal WHERE period = ? ORDER BY seq", period).toArray();
    if (rows.length > MAX_STATEMENT_RECEIPTS) return { error: ["TOO_LARGE", `More than ${MAX_STATEMENT_RECEIPTS} receipts in ${period}; contact support for a split statement.`] };
    const first = rows[0], last = rows[rows.length - 1];
    // anchor: the hash just before the period (from the journal, or from the first receipt's own prev)
    const before = first ? JSON.parse(first.receipt).payload.prev ?? null
      : this.one("SELECT hash FROM journal WHERE period < ? ORDER BY seq DESC LIMIT 1", period)?.hash ?? null;
    const payload = {
      iss: String(this.env.RECEIPT_ISSUER || iss || ""), account: this.account(), period,
      count: rows.length, from_seq: first ? first.seq : null, to_seq: last ? last.seq : null,
      prev: before, head: last ? last.hash : before, merkle_root: await merkleRoot(rows.map(r => r.hash)),
      complete: period < periodOf(Date.now()), issued_at: iso(Date.now()),
    };
    const statement = await signStatement({ payload, key: s.jwk, kid: s.kid });
    return { statement, ...(withReceipts ? { receipts: rows.map(r => JSON.parse(r.receipt)) } : {}) };
  }
}
