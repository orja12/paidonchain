// SPDX-License-Identifier: AGPL-3.0-only
// PaidOnChain Cloud: server-side address watching.
//
// The merchant registers their OWN receiving addresses. On a schedule, this module looks for incoming
// transfers of the issuer tokens (and, where it can do so cheaply, the native coin) and runs each one
// through the same verification as /v1/verify. A verified transfer is then matched:
//   1. to an open checkout that asks for exactly that amount on that chain, token and address
//      (unique amounts make this unambiguous): the checkout is submitted as if the buyer had pasted the hash;
//   2. to a prepaid meter, when the sender has topped up exactly one payer before (learned from claims);
//   3. otherwise it is recorded as unmatched and payment.unmatched is emitted.
// Nothing here moves money: PaidOnChain only reads public chain data about addresses the merchant owns.
//
// Cost control: one scan per chain covers every address on that chain (EVM: one eth_getLogs with all
// addresses in topics[2]); the cadence follows the plan; at most a few verifications run per alarm.
import { CHAINS, TRANSFER_TOPIC, verifyPayment, resolveToken, toUnits, fromUnits } from "../src/index.js";
import { rpcCall, restCall } from "../src/core.js";
import { rpcFor, normTx } from "../worker/core.js";
import { UNITS } from "./meters.js";

const MAX_CHAINS_PER_RUN = 4, MAX_VERIFY_PER_RUN = 12, MAX_LOGS = 500;
const EVM_RANGE = 200, EVM_MIN_RANGE = 5, NATIVE_BLOCKS_PER_RUN = 10;
const PENDING_TTL_MS = 24 * 3600e3, MAX_BACKOFF_S = 1800;
const hex = n => [...crypto.getRandomValues(new Uint8Array(n))].map(b => b.toString(16).padStart(2, "0")).join("");
const iso = ms => (ms == null ? null : new Date(ms).toISOString());
const pad = a => "0x" + String(a).toLowerCase().slice(2).padStart(64, "0");
const hx = n => "0x" + BigInt(n).toString(16);
export const ADDRESS_ID = /^adr_[0-9a-f]{20}$/;
export const TRANSFER_ID = /^trf_[0-9a-f]{20}$/;

/** Compare addresses the way the chain does: EVM case-insensitively, others exactly. */
export const sameAddress = (chain, a, b) => CHAINS[chain]?.family === "evm" ? String(a).toLowerCase() === String(b).toLowerCase() : String(a) === String(b);

/** A per-account RPC URL: https, a host name (not an IP literal or localhost), no credentials in userinfo. */
export function validRpcUrl(u) {
  try {
    const x = new URL(u);
    if (x.protocol !== "https:" || x.username || x.password) return false;
    const h = x.hostname.toLowerCase();
    if (!h.includes(".") || h === "localhost" || h.endsWith(".localhost") || h.endsWith(".internal") || h.endsWith(".local")) return false;
    if (/^[\d.]+$/.test(h) || h.includes(":") || h.startsWith("[")) return false;
    return String(u).length <= 300;
  } catch { return false; }
}
/** Show a URL without its path or query (which often carry an API key). */
export const maskRpc = u => { try { const x = new URL(u); return `${x.protocol}//${x.host}/…`; } catch { return null; } };

/** Validate an address registration. Returns { spec } or { error }. */
export function addressSpec(b, { hasAccountRpc = () => false } = {}) {
  const c = CHAINS[b.chain];
  if (!c) return { error: ["BAD_CHAIN", `Unsupported chain "${b.chain}"`] };
  if (c.family === "monero") return { error: ["UNSUPPORTED", "Monero addresses cannot be watched: incoming payments are only visible with the wallet's private view key, which the hosted service never accepts. Verify each payment with the payer's tx_key or tx_proof instead."] };
  const address = typeof b.address === "string" ? b.address.trim() : "";
  if (!validAddress(c, address)) return { error: ["BAD_TO", `address is not a valid ${c.name} address`] };
  let tokens = b.tokens == null ? defaultTokens(c) : b.tokens;
  if (!Array.isArray(tokens) || !tokens.length || tokens.length > 8) return { error: ["BAD_TOKEN", "tokens must list 1-8 token symbols or \"native\""] };
  const out = [];
  for (const t of tokens) {
    let tok;
    try { tok = resolveToken(c, String(t)); } catch (e) { return { error: [e.code || "BAD_TOKEN", e.message] }; }
    if (tok.address && tok.kind !== "native") return { error: ["BAD_TOKEN", `${tok.symbol} on ${c.name} is not issuer-native; watching covers issuer tokens and the native coin`] };
    const key = tok.address ? tok.symbol : "native";
    if (!out.includes(key)) out.push(key);
  }
  if (c.family === "evm" && out.includes("native") && !hasAccountRpc(b.chain)) return { error: ["RPC_REQUIRED", `Watching native ${c.native?.symbol || "coin"} transfers on ${c.name} scans every block; set your own RPC for ${b.chain} first (POST /v1/address-settings)`] };
  if (c.family === "tron" && !c.rpcs.some(u => /trongrid\.io/.test(u))) return { error: ["UNSUPPORTED", "No account-history endpoint is configured for Tron"] };
  if (b.label != null && !(typeof b.label === "string" && b.label.length <= 80)) return { error: ["BAD_LABEL", "label must be at most 80 characters"] };
  const match = b.match == null ? ["checkouts", "meters"] : b.match;
  if (!Array.isArray(match) || match.some(m => !["checkouts", "meters"].includes(m))) return { error: ["BAD_MATCH", "match may list \"checkouts\" and \"meters\" (or be empty: record and report only)"] };
  return { spec: { chain: b.chain, address: c.family === "evm" ? address.toLowerCase() : address, tokens: out, label: b.label ?? null, match: [...new Set(match)] } };
}
function defaultTokens(c) {
  const issuer = Object.entries(c.tokens || {}).filter(([, t]) => t.kind === "native").map(([s]) => s);
  if (c.family === "bitcoin") return ["native"];
  if (c.family === "solana" || c.family === "tron") return issuer.length ? issuer : ["native"];
  return issuer.length ? issuer : ["native"];
}
function validAddress(c, a) {
  if (!a) return false;
  if (c.family === "evm") return /^0x[0-9a-fA-F]{40}$/.test(a);
  if (c.family === "tron") return /^T[1-9A-HJ-NP-Za-km-z]{33}$/.test(a);
  if (c.family === "bitcoin") return /^(bc1[02-9ac-hj-np-z]{11,71}|[13][1-9A-HJ-NP-Za-km-z]{25,34})$/i.test(a);
  if (c.family === "solana") return /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(a);
  return false;
}

export class Addresses {
  /** @param ledger the account's Ledger (claims, hooks, usage, meters) */
  constructor(ctx, env, ledger) {
    this.ctx = ctx; this.env = env; this.ledger = ledger; this.sql = ctx.storage.sql;
    this.sql.exec(`CREATE TABLE IF NOT EXISTS watched_addresses (
      id TEXT PRIMARY KEY, chain TEXT NOT NULL, address TEXT NOT NULL, tokens TEXT NOT NULL, label TEXT, match TEXT NOT NULL,
      status TEXT NOT NULL, issuer TEXT NOT NULL, account TEXT, cursor TEXT, baseline INTEGER NOT NULL DEFAULT 0,
      created_at INTEGER NOT NULL, last_scan_at INTEGER, last_error TEXT, UNIQUE (chain, address))`);
    this.sql.exec(`CREATE TABLE IF NOT EXISTS address_scans (
      chain TEXT PRIMARY KEY, cursor INTEGER, native_cursor INTEGER, range INTEGER NOT NULL DEFAULT ${EVM_RANGE},
      next_scan_at INTEGER NOT NULL DEFAULT 0, errors INTEGER NOT NULL DEFAULT 0, last_error TEXT, last_scan_at INTEGER)`);
    this.sql.exec(`CREATE TABLE IF NOT EXISTS transfers (
      id TEXT PRIMARY KEY, address_id TEXT NOT NULL, chain TEXT NOT NULL, address TEXT NOT NULL, tx TEXT NOT NULL, token TEXT NOT NULL,
      amount TEXT, decimals INTEGER, sender TEXT, status TEXT NOT NULL, reason TEXT, match_kind TEXT, match_ref TEXT,
      block_time TEXT, result TEXT, detected_at INTEGER NOT NULL, updated_at INTEGER NOT NULL, next_try_at INTEGER, attempts INTEGER NOT NULL DEFAULT 0,
      UNIQUE (chain, tx, address, token))`);
    this.sql.exec("CREATE INDEX IF NOT EXISTS transfers_status ON transfers (status, next_try_at)");
    this.sql.exec("CREATE INDEX IF NOT EXISTS transfers_time ON transfers (detected_at DESC)");
  }
  rows(q, ...b) { return this.sql.exec(q, ...b).toArray(); }
  one(q, ...b) { return this.rows(q, ...b)[0] || null; }

  // ---------- settings: the account's own RPC per chain ----------
  settings() { const r = this.one("SELECT v FROM meta WHERE k = 'address_settings'"); return r ? JSON.parse(r.v) : { rpc: {} }; }
  settingsOut() { const s = this.settings(); return { rpc: Object.fromEntries(Object.entries(s.rpc || {}).map(([k, v]) => [k, v.map(maskRpc)])) }; }
  setSettings(s) { this.sql.exec("INSERT OR REPLACE INTO meta (k, v) VALUES ('address_settings', ?)", JSON.stringify(s)); return this.settingsOut(); }
  accountRpc(chain) { return (this.settings().rpc || {})[chain] || []; }
  urls(chain) { const own = this.accountRpc(chain); return [...own, ...(rpcFor(this.env, chain) || CHAINS[chain].rpcs)].filter((u, i, a) => a.indexOf(u) === i); }

  limits() { return this.ledger.usage ? this.ledger.usage.limits() : { watchedAddresses: 3, scanIntervalS: 120 }; }
  interval() { return (this.limits().scanIntervalS ?? 120) * 1000; }

  out(a) {
    if (!a) return null;
    return { id: a.id, chain: a.chain, address: a.address, tokens: JSON.parse(a.tokens), label: a.label, match: JSON.parse(a.match), status: a.status,
      created_at: iso(a.created_at), last_scan_at: iso(a.last_scan_at), last_error: a.last_error };
  }
  transferOut(t) {
    return t && { id: t.id, address_id: t.address_id, chain: t.chain, address: t.address, tx: t.tx, token: t.token, amount: t.amount, from: t.sender,
      status: t.status, reason: t.reason, match: t.match_kind ? { kind: t.match_kind, ref: t.match_ref } : null, block_time: t.block_time,
      detected_at: iso(t.detected_at), updated_at: iso(t.updated_at), attempts: t.attempts };
  }

  async add(spec, { issuer, account = null }) {
    const ex = this.one("SELECT * FROM watched_addresses WHERE chain = ? AND address = ?", spec.chain, spec.address);
    if (ex) {
      this.sql.exec("UPDATE watched_addresses SET tokens = ?, label = ?, match = ?, status = 'active' WHERE id = ?", JSON.stringify(spec.tokens), spec.label ?? ex.label, JSON.stringify(spec.match), ex.id);
      await this.ledger.hooks.schedule();
      return { address: this.out(this.one("SELECT * FROM watched_addresses WHERE id = ?", ex.id)), existing: true };
    }
    const max = this.limits().watchedAddresses ?? 3;
    if (this.one("SELECT COUNT(*) AS n FROM watched_addresses WHERE status = 'active'").n >= max) return { error: ["LIMIT_REACHED", `Your plan allows ${max} watched addresses.`] };
    const id = "adr_" + hex(10), now = Date.now();
    this.sql.exec("INSERT INTO watched_addresses (id, chain, address, tokens, label, match, status, issuer, account, created_at) VALUES (?, ?, ?, ?, ?, ?, 'active', ?, ?, ?)",
      id, spec.chain, spec.address, JSON.stringify(spec.tokens), spec.label, JSON.stringify(spec.match), issuer, account, now);
    this.sql.exec("INSERT OR IGNORE INTO address_scans (chain) VALUES (?)", spec.chain);
    this.sql.exec("UPDATE address_scans SET next_scan_at = 0 WHERE chain = ?", spec.chain);   // start (and set the baseline) at the next alarm
    await this.ledger.hooks.schedule();
    return { address: this.out(this.one("SELECT * FROM watched_addresses WHERE id = ?", id)) };
  }
  list() { return this.rows("SELECT * FROM watched_addresses ORDER BY created_at DESC").map(a => this.out(a)); }
  get(id) {
    const a = this.one("SELECT * FROM watched_addresses WHERE id = ?", id);
    if (!a) return { error: ["NOT_FOUND", "No such watched address"] };
    return { address: this.out(a), transfers: this.rows("SELECT * FROM transfers WHERE address_id = ? ORDER BY detected_at DESC LIMIT 50", id).map(t => this.transferOut(t)) };
  }
  async remove(id) {
    const a = this.one("SELECT * FROM watched_addresses WHERE id = ?", id);
    if (!a) return { error: ["NOT_FOUND", "No such watched address"] };
    this.sql.exec("DELETE FROM watched_addresses WHERE id = ?", id);
    this.sql.exec("UPDATE transfers SET status = 'ignored', reason = 'ADDRESS_REMOVED', next_try_at = NULL WHERE address_id = ? AND status = 'pending'", id);
    if (!this.one("SELECT 1 AS x FROM watched_addresses WHERE chain = ?", a.chain)) this.sql.exec("DELETE FROM address_scans WHERE chain = ?", a.chain);
    await this.ledger.hooks.schedule();
    return { deleted: true };
  }
  transfers({ status = null, address_id = null, limit = 50 } = {}) {
    const n = Math.min(Number(limit) || 50, 200), w = [], b = [];
    if (status) { w.push("status = ?"); b.push(status); }
    if (address_id) { w.push("address_id = ?"); b.push(address_id); }
    return this.rows(`SELECT * FROM transfers ${w.length ? "WHERE " + w.join(" AND ") : ""} ORDER BY detected_at DESC LIMIT ?`, ...b, n).map(t => this.transferOut(t));
  }

  /** Month close: bind an unmatched transfer to an order by hand. Claims (chain, tx) from the stored verification. */
  async manualMatch(id, orderId) {
    const t = this.one("SELECT * FROM transfers WHERE id = ?", id);
    if (!t) return { error: ["NOT_FOUND", "No such transfer"] };
    if (t.status !== "unmatched") return { error: ["BAD_STATE", `Only unmatched transfers can be matched by hand (this one is ${t.status})`] };
    const c = this.ledger.claim({ chain: t.chain, tx: t.tx, order_id: orderId, result: JSON.parse(t.result || "{}"), receipt: null });
    if (c.status === "conflict") { await this.ledger.risk?.reusedTx({ chain: t.chain, tx: t.tx, attempted: orderId, existing: c.claim, via: "manual_match" }); return { error: ["ALREADY_CLAIMED", `This transaction was already claimed by order_id "${c.claim.order_id}"`] }; }
    this.done(t, "matched", { kind: "manual", ref: orderId });
    return { transfer: this.transferOut(this.one("SELECT * FROM transfers WHERE id = ?", id)), claim: c.claim };
  }

  nextDue() {
    const a = this.one("SELECT MIN(s.next_scan_at) AS t FROM address_scans s WHERE EXISTS (SELECT 1 FROM watched_addresses w WHERE w.chain = s.chain AND w.status = 'active')")?.t;
    const b = this.one("SELECT MIN(next_try_at) AS t FROM transfers WHERE status = 'pending'")?.t;
    return [a, b].filter(x => x != null);
  }

  // ---------- scanning ----------
  async run(now = Date.now()) {
    const due = this.rows("SELECT s.* FROM address_scans s WHERE s.next_scan_at <= ? AND EXISTS (SELECT 1 FROM watched_addresses w WHERE w.chain = s.chain AND w.status = 'active') ORDER BY s.next_scan_at LIMIT ?", now, MAX_CHAINS_PER_RUN);
    for (const s of due) {
      const addrs = this.rows("SELECT * FROM watched_addresses WHERE chain = ? AND status = 'active'", s.chain);
      try {
        await this.scanChain(s, addrs, now);
        this.sql.exec("UPDATE address_scans SET errors = 0, last_error = NULL, last_scan_at = ?, next_scan_at = ? WHERE chain = ?", now, now + this.interval(), s.chain);
        this.sql.exec("UPDATE watched_addresses SET last_scan_at = ?, last_error = NULL WHERE chain = ? AND status = 'active'", now, s.chain);
      } catch (e) {
        const errors = s.errors + 1, msg = `${e?.code || "ERROR"}: ${String(e?.message || e).slice(0, 160)}`;
        const backoff = Math.min(this.interval() * 2 ** Math.min(errors, 6), MAX_BACKOFF_S * 1000);
        this.sql.exec("UPDATE address_scans SET errors = ?, last_error = ?, last_scan_at = ?, next_scan_at = ? WHERE chain = ?", errors, msg, now, now + backoff, s.chain);
        this.sql.exec("UPDATE watched_addresses SET last_scan_at = ?, last_error = ? WHERE chain = ? AND status = 'active'", now, msg, s.chain);
      }
    }
    await this.processPending(now);
    if (this.ledger.risk && due.length) { try { await this.ledger.risk.checkSpikes(now); } catch { /* best effort */ } }
  }

  /** Insert a candidate transfer once; `baseline` marks history from before the address was watched. */
  candidate(a, tx, token, { baseline = false, now = Date.now() } = {}) {
    const key = normTx(a.chain, tx);
    if (this.one("SELECT 1 AS x FROM transfers WHERE chain = ? AND tx = ? AND address = ? AND token = ?", a.chain, key, a.address, token)) return false;
    this.sql.exec(`INSERT INTO transfers (id, address_id, chain, address, tx, token, status, reason, detected_at, updated_at, next_try_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      "trf_" + hex(10), a.id, a.chain, a.address, key, token, baseline ? "ignored" : "pending", baseline ? "BEFORE_WATCH" : null, now, now, baseline ? null : now);
    return true;
  }

  async scanChain(s, addrs, now) {
    const c = CHAINS[s.chain], urls = this.urls(s.chain);
    if (c.family === "evm") return this.scanEvm(s, addrs, c, urls, now);
    for (const a of addrs) {
      const tokens = JSON.parse(a.tokens), cur = a.cursor ? JSON.parse(a.cursor) : {}, baseline = !a.baseline;
      if (c.family === "bitcoin") await this.scanBitcoin(a, urls, baseline, now);
      else if (c.family === "solana") await this.scanSolana(a, c, tokens, cur, urls, baseline, now);
      else if (c.family === "tron") await this.scanTron(a, c, tokens, cur, baseline, now);
      this.sql.exec("UPDATE watched_addresses SET cursor = ?, baseline = 1 WHERE id = ?", JSON.stringify(cur), a.id);
    }
  }

  async scanEvm(s, addrs, c, urls, now) {
    const head = BigInt(await rpcCall(urls, "eth_blockNumber", [], fetch, 8000));
    if (s.cursor == null) {   // first scan: start at the current block (no history before the address was watched)
      this.sql.exec("UPDATE address_scans SET cursor = ?, native_cursor = ? WHERE chain = ?", Number(head), Number(head), s.chain);
      return;
    }
    const issuers = new Map(Object.entries(c.tokens || {}).filter(([, t]) => t.kind === "native").map(([sym, t]) => [t.address.toLowerCase(), sym]));
    const byAddr = new Map(addrs.map(a => [a.address, a]));
    const known = new Set(Object.values(c.tokens || {}).map(t => String(t.address).toLowerCase()));
    const risk = this.ledger.risk, ctx = {};
    risk?.startScan();
    const from = BigInt(s.cursor) + 1n;
    if (from <= head) {
      const to = head < from + BigInt(s.range) - 1n ? head : from + BigInt(s.range) - 1n;
      let logs;
      try {
        logs = await rpcCall(urls, "eth_getLogs", [{ fromBlock: hx(from), toBlock: hx(to), topics: [TRANSFER_TOPIC, null, [...byAddr.keys()].map(pad)] }], fetch, 12000);
      } catch (e) {   // most often a block-range or result-size limit: halve the range and retry next time
        this.sql.exec("UPDATE address_scans SET range = ? WHERE chain = ?", Math.max(EVM_MIN_RANGE, Math.floor(s.range / 2)), s.chain);
        throw e;
      }
      if (!Array.isArray(logs)) throw Object.assign(new Error("eth_getLogs returned no array"), { code: "RPC_BAD_RESPONSE" });
      if (logs.length > MAX_LOGS && s.range > EVM_MIN_RANGE) {   // too busy: look again with a smaller window
        this.sql.exec("UPDATE address_scans SET range = ? WHERE chain = ?", Math.max(EVM_MIN_RANGE, Math.floor(s.range / 4)), s.chain);
        return;
      }
      for (const l of logs) {
        if (!l || !Array.isArray(l.topics) || l.topics.length !== 3 || l.topics[0] !== TRANSFER_TOPIC) continue;
        const a = byAddr.get("0x" + String(l.topics[2]).slice(26).toLowerCase());
        if (!a) continue;
        const sym = issuers.get(String(l.address).toLowerCase());
        if (sym && JSON.parse(a.tokens).includes(sym)) this.candidate(a, l.transactionHash, sym, { now });
        if (risk) {   // risk signals never block or change matching
          ctx.counterparties ??= risk.counterparties(s.chain);
          try { await risk.onTransferLog(a, l, { issuerSymbol: sym ?? null, urls, issuers, known, counterparties: ctx.counterparties }); } catch { /* best effort */ }
        }
      }
      this.sql.exec("UPDATE address_scans SET cursor = ?, range = ? WHERE chain = ?", Number(to), Math.min(EVM_RANGE, s.range * 2), s.chain);
    }
    // native coin: only with the account's own RPC (scans whole blocks), a few blocks per run
    const natives = addrs.filter(a => JSON.parse(a.tokens).includes("native"));
    if (natives.length && this.accountRpc(s.chain).length) {
      let n = BigInt(s.native_cursor ?? Number(head));
      const set = new Map(natives.map(a => [a.address, a]));
      for (let i = 0; i < NATIVE_BLOCKS_PER_RUN && n < head; i++) {
        const b = await rpcCall(urls, "eth_getBlockByNumber", [hx(n + 1n), true], fetch, 12000);
        for (const t of b?.transactions || []) {
          const a = t && t.to && set.get(String(t.to).toLowerCase());
          if (a && /^0x[0-9a-f]+$/i.test(t.value || "") && BigInt(t.value) > 0n) this.candidate(a, t.hash, "native", { now });
        }
        n += 1n;
      }
      this.sql.exec("UPDATE address_scans SET native_cursor = ? WHERE chain = ?", Number(n), s.chain);
    }
  }

  async scanBitcoin(a, urls, baseline, now) {
    const txs = await restCall(urls, `/address/${a.address}/txs`, {}, fetch, 8000);
    if (!Array.isArray(txs)) throw Object.assign(new Error("Esplora returned no array"), { code: "RPC_BAD_RESPONSE" });
    for (const t of txs.slice(0, 50)) {
      if (!t || typeof t.txid !== "string") continue;
      const toUs = (t.vout || []).some(o => o && o.scriptpubkey_address === a.address && o.value > 0);
      if (toUs) this.candidate(a, t.txid, "native", { baseline, now });
    }
  }

  async scanSolana(a, c, tokens, cur, urls, baseline, now) {
    const targets = [];
    if (tokens.includes("native")) targets.push({ account: a.address, token: "native" });
    for (const sym of tokens.filter(t => t !== "native")) {
      const mint = c.tokens[sym].address, k = "acct:" + sym;
      if (!cur[k] || !cur[k].length || (cur[k + ":at"] ?? 0) < now - 6 * 3600e3) {   // token accounts of the owner, refreshed every 6 h
        const r = await rpcCall(urls, "getTokenAccountsByOwner", [a.address, { mint }, { encoding: "jsonParsed", commitment: "confirmed" }], fetch, 8000);
        cur[k] = (r?.value || []).map(v => v.pubkey).filter(p => typeof p === "string").slice(0, 5);
        cur[k + ":at"] = now;
      }
      for (const acct of cur[k]) targets.push({ account: acct, token: sym });
    }
    for (const t of targets) {
      const ck = "sig:" + t.account, opts = { limit: 25, commitment: "confirmed" };
      if (cur[ck]) opts.until = cur[ck];
      const sigs = await rpcCall(urls, "getSignaturesForAddress", [t.account, opts], fetch, 8000);
      if (!Array.isArray(sigs)) throw Object.assign(new Error("getSignaturesForAddress returned no array"), { code: "RPC_BAD_RESPONSE" });
      if (sigs[0]?.signature) cur[ck] = sigs[0].signature;
      for (const sg of sigs) if (sg && !sg.err && typeof sg.signature === "string") this.candidate(a, sg.signature, t.token, { baseline: baseline && !opts.until, now });
    }
  }

  async scanTron(a, c, tokens, cur, baseline, now) {
    const base = c.rpcs.filter(u => /trongrid\.io/.test(u));
    const since = cur.since ?? now - 60e3;
    let newest = since;
    for (const sym of tokens) {
      const path = sym === "native"
        ? `/v1/accounts/${a.address}/transactions?only_to=true&only_confirmed=false&limit=50&min_timestamp=${since}`
        : `/v1/accounts/${a.address}/transactions/trc20?only_to=true&limit=50&min_timestamp=${since}&contract_address=${c.tokens[sym].address}`;
      const r = await restCall(base, path, {}, fetch, 8000);
      if (!r || !Array.isArray(r.data)) throw Object.assign(new Error("TronGrid returned no data array"), { code: "RPC_BAD_RESPONSE" });
      for (const t of r.data) {
        const id = t.transaction_id || t.txID, ts = Number(t.block_timestamp) || 0;
        if (typeof id !== "string") continue;
        if (sym === "native" && t.raw_data?.contract?.[0]?.type !== "TransferContract") continue;
        if (ts > newest) newest = ts;
        this.candidate(a, id, sym, { baseline, now });
      }
    }
    cur.since = Math.max(since, newest - 5 * 60e3);   // re-read a 5-minute overlap; duplicates are ignored
  }

  // ---------- verification and matching ----------
  async processPending(now = Date.now()) {
    const due = this.rows("SELECT * FROM transfers WHERE status = 'pending' AND next_try_at <= ? ORDER BY next_try_at LIMIT ?", now, MAX_VERIFY_PER_RUN);
    for (const t of due) {
      const a = this.one("SELECT * FROM watched_addresses WHERE id = ?", t.address_id);
      if (!a) { this.sql.exec("UPDATE transfers SET status = 'ignored', reason = 'ADDRESS_REMOVED', next_try_at = NULL WHERE id = ?", t.id); continue; }
      const c = CHAINS[t.chain], tok = resolveToken(c, t.token);
      let r;
      try {
        r = await verifyPayment({ chain: t.chain, tx: t.tx, to: a.address, minAmount: fromUnits(1n, tok.decimals), token: t.token, rpc: this.urls(t.chain), details: true });
      } catch (e) { this.retry(t, now, e?.code || "RPC_ERROR"); continue; }
      if (!r.ok) {
        if (["PENDING", "NOT_FOUND", "NOT_FINAL"].includes(r.code)) this.retry(t, now, r.code);
        else this.sql.exec("UPDATE transfers SET status = 'ignored', reason = ?, updated_at = ?, next_try_at = NULL, result = ? WHERE id = ?", r.code, now, JSON.stringify(r), t.id);
        continue;
      }
      this.sql.exec("UPDATE transfers SET amount = ?, decimals = ?, sender = ?, block_time = ?, result = ?, updated_at = ? WHERE id = ?", r.paid, r.decimals, r.from ?? null, r.blockTime ?? null, JSON.stringify(r), now, t.id);
      await this.match(this.one("SELECT * FROM transfers WHERE id = ?", t.id), a, r, now);
    }
  }
  retry(t, now, code) {
    if (now - t.detected_at > PENDING_TTL_MS) { this.sql.exec("UPDATE transfers SET status = 'ignored', reason = ?, updated_at = ?, next_try_at = NULL WHERE id = ?", "UNRESOLVED_" + code, now, t.id); return; }
    const wait = Math.min(30e3 * 2 ** Math.min(t.attempts, 6), MAX_BACKOFF_S * 1000);
    this.sql.exec("UPDATE transfers SET attempts = attempts + 1, reason = ?, updated_at = ?, next_try_at = ? WHERE id = ?", code, now, now + wait, t.id);
  }
  done(t, status, { reason = null, kind = null, ref = null } = {}) {
    this.sql.exec("UPDATE transfers SET status = ?, reason = ?, match_kind = ?, match_ref = ?, updated_at = ?, next_try_at = NULL WHERE id = ?", status, reason, kind, ref, Date.now(), t.id);
  }

  async match(t, a, r, now) {
    const match = JSON.parse(a.match), L = this.ledger;
    // already handled through another path (pasted on a checkout page, /v1/verify with claim, a watch)
    const claimed = L.get(t.chain, t.tx);
    if (claimed) return this.done(t, "matched", { kind: "claim", ref: claimed.order_id });
    const busy = this.one("SELECT id FROM watches WHERE chain = ? AND tx = ? AND status = 'watching'", t.chain, t.tx);
    if (busy) return this.done(t, "matched", { kind: "watch", ref: busy.id });

    const tokenAddr = r.tokenAddress ? String(r.tokenAddress).toLowerCase() : null;
    const paid = toUnits(r.paid, r.decimals);
    if (match.includes("checkouts")) {
      const hits = [];
      for (const ck of this.rows("SELECT id, spec, expires_at FROM checkouts WHERE status = 'open' AND expires_at > ?", now)) {
        const s = JSON.parse(ck.spec);
        s.options.forEach((o, i) => {
          if (o.chain !== t.chain || !sameAddress(t.chain, o.to, a.address)) return;
          if ((o.token_address ? String(o.token_address).toLowerCase() : null) !== tokenAddr) return;
          let want; try { want = toUnits(o.amount, r.decimals); } catch { return; }
          if (want === paid) hits.push({ id: ck.id, option: i });
        });
      }
      if (hits.length > 1) return this.unmatched(t, a, r, "AMBIGUOUS", { candidates: hits.map(h => h.id).slice(0, 10) });
      if (hits.length === 1) {
        const bill = this.consume();
        if (!bill) return this.unmatched(t, a, r, "QUOTA_EXCEEDED", { checkout_id: hits[0].id });
        const res = await L.hooks.checkouts.submit(hits[0].id, { option: hits[0].option, tx: t.tx }, this.limits().activeWatches ?? 25);
        if (res.error || res.billable === false) this.refund(bill);
        if (res.error) return this.unmatched(t, a, r, res.error[0], { checkout_id: hits[0].id });
        return this.done(t, "matched", { kind: "checkout", ref: hits[0].id });
      }
    }
    if (match.includes("meters") && UNITS[r.token] && r.from) {
      const payers = new Set();
      for (const c of this.rows("SELECT order_id, result FROM claims WHERE chain = ? AND order_id LIKE 'meter:%' ORDER BY claimed_at DESC LIMIT 1000", t.chain)) {
        try { if ((JSON.parse(c.result).senders || []).some(x => sameAddress(t.chain, x, r.from))) payers.add(c.order_id.slice(6)); } catch { /* skip */ }
      }
      if (payers.size > 1) return this.unmatched(t, a, r, "AMBIGUOUS", { payers: [...payers].slice(0, 10) });
      if (payers.size === 1) {
        const payer = [...payers][0];
        const bill = this.consume();
        if (!bill) return this.unmatched(t, a, r, "QUOTA_EXCEEDED", { payer_id: payer });
        const res = await L.meters.topup({ payer, chain: t.chain, tx: t.tx, to: a.address, minAmount: r.paid, token: r.token, r, issuer: a.issuer, account: a.account, maxPayers: this.limits().meterPayers });
        if (res.error || res.existing) this.refund(bill);
        if (res.error) return this.unmatched(t, a, r, res.error[0], { payer_id: payer });
        return this.done(t, "matched", { kind: "meter", ref: payer });
      }
    }
    return this.unmatched(t, a, r, "NO_MATCH");
  }
  consume() { if (!this.ledger.usage) return "none"; const s = this.ledger.usage.consume(null).spent; return s; }
  refund(spent) { if (spent && spent !== "none") this.ledger.usage.refund(spent); }

  async unmatched(t, a, r, reason, extra = {}) {
    this.done(t, "unmatched", { reason });
    await this.ledger.hooks.emit("payment.unmatched", {
      transfer_id: t.id, address_id: a.id, label: a.label, chain: t.chain, address: a.address, tx: t.tx, token: r.token, token_address: r.tokenAddress ?? null,
      amount: r.paid, from: r.from ?? null, senders: r.senders ?? [], block_time: r.blockTime ?? null, confirmations: r.confirmations ?? null, reason, ...extra,
    });
  }
}
