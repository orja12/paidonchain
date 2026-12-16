// Playground audit helpers without DOM: find a statement and/or a receipt chain in a file, verify them with
// the library, and build demo data. The library functions are passed in, so this runs in Node tests too.

export const MAX_AUDIT_BYTES = 12 * 1024 * 1024;   // a statement covers at most 5,000 receipts
const isSigned = x => !!x && typeof x === "object" && !Array.isArray(x) && typeof x.sig === "string" && x.payload && typeof x.payload === "object";
const isStatement = x => isSigned(x) && x.payload.type === "statement";
const isReceipt = x => isSigned(x) && x.payload.type !== "statement";

/**
 * Finds what to audit in pasted or dropped text. Accepts:
 * - GET /v1/statements/YYYY-MM?receipts=1 responses ({ statement, receipts }) or a bare statement
 * - GET /v1/journal responses ({ receipts: [...] }), a JSON array of receipts, or one receipt per line (JSON Lines)
 * - a statement file and the receipts pasted together (any mix of the above, one JSON value per line)
 * @returns {{ statement: object|null, receipts: object[] } | { error: string }}
 */
export function extractAudit(text) {
  const src = String(text ?? "").replace(/^\uFEFF/, "").trim();
  if (!src) return { error: "Paste a statement or receipts, or drop a .json / .jsonl file." };
  if (src.length > MAX_AUDIT_BYTES) return { error: `That's more than ${Math.round(MAX_AUDIT_BYTES / 1048576)} MB.` };
  let values;
  try { values = [JSON.parse(src)]; }
  catch {
    try { values = src.split(/\r?\n/).map(l => l.trim()).filter(Boolean).map(l => JSON.parse(l)); }
    catch { return { error: "That isn't valid JSON or JSON Lines (one receipt per line)." }; }
  }
  const statements = [], receipts = [];
  const visit = x => {
    if (isStatement(x)) return statements.push(x);
    if (isReceipt(x)) return receipts.push(x);
    if (!x || typeof x !== "object") return;
    if (Array.isArray(x)) return x.forEach(visit);
    if (isStatement(x.statement)) statements.push(x.statement);
    if (Array.isArray(x.receipts)) x.receipts.forEach(visit);
    else if (isReceipt(x.receipt)) receipts.push(x.receipt);
  };
  values.forEach(visit);
  if (statements.length > 1) return { error: `Found ${statements.length} statements. Check one month at a time.` };
  if (!statements.length && !receipts.length) return { error: "No PaidOnChain statement or receipts found (they need \"payload\" and \"sig\")." };
  receipts.sort((a, b) => (a.payload.seq ?? 0) - (b.payload.seq ?? 0));
  return { statement: statements[0] ?? null, receipts };
}

const REASONS = {
  BAD_SIGNATURE: "a signature doesn't match its contents: the receipt or statement was changed after signing",
  UNKNOWN_KID: "it was signed with a key that isn't among the keys used",
  NO_KEYS: "no public key to check against",
  NOT_CHAINED: "a receipt has no chain position (version 1 receipts are not chained)",
  SEQ_GAP: "a receipt is missing from the sequence",
  PREV_MISMATCH: "a receipt doesn't point at the one before it",
  COUNT_MISMATCH: "the number of receipts differs from the statement",
  RANGE_MISMATCH: "the receipts cover a different range than the statement",
  HEAD_MISMATCH: "the last receipt isn't the one the statement names",
  ROOT_MISMATCH: "the receipts don't produce the statement's Merkle root",
  MALFORMED: "it isn't a well-formed PaidOnChain document",
  UNSUPPORTED_VERSION: "it uses a version this verifier doesn't know",
  UNSUPPORTED_ALG: "it isn't signed with EdDSA",
  KID_MISMATCH: "its key id is inconsistent",
};
export const explain = reason => REASONS[reason] || reason;

/**
 * Verify a statement (optionally against its receipts) or a bare receipt chain.
 * @param lib { checkStatement, verifyReceiptChain, checkVerifyReceipt }
 * @returns { valid, mode, reason?, explanation?, failedIndex, rows: [{ seq, status, order_id, chain, paid, token, tx }], summary }
 */
export async function runAudit({ statement, receipts }, keyOpt, lib) {
  const rows = receipts.map(r => ({ seq: r.payload.seq ?? null, status: "ok", order_id: r.payload.order_id ?? null, chain: r.payload.chain ?? null,
    paid: r.payload.paid ?? null, token: r.payload.token ?? null, tx: r.payload.tx ?? null, type: r.payload.type ?? "verify" }));
  let res, mode;
  if (statement) {
    mode = receipts.length ? "statement+receipts" : "statement";
    res = await lib.checkStatement(statement, { ...keyOpt, ...(receipts.length ? { receipts } : {}) });
  } else {
    mode = "chain";
    res = await lib.verifyReceiptChain(receipts, keyOpt);
  }
  // locate the first receipt that breaks the chain (the library stops at it)
  let failedIndex = -1;
  if (!res.valid && receipts.length && !["UNKNOWN_KID", "NO_KEYS"].includes(res.reason)) {
    const c = statement ? await lib.verifyReceiptChain(receipts, { ...keyOpt, prev: statement.payload.prev ?? null }) : res;
    if (!c.valid && c.index >= 0) failedIndex = c.index;
  }
  if (failedIndex >= 0) rows.forEach((r, i) => { r.status = i < failedIndex ? "ok" : i === failedIndex ? "bad" : "unchecked"; });
  else if (!res.valid && ["UNKNOWN_KID", "NO_KEYS", "MALFORMED"].includes(res.reason)) rows.forEach(r => { r.status = "unchecked"; });
  const p = statement?.payload;
  const summary = p
    ? { period: p.period, account: p.account, receipts: p.count, from_seq: p.from_seq, to_seq: p.to_seq, merkle_root: p.merkle_root, head: p.head, issued_at: p.issued_at, kid: statement.kid }
    : { receipts: receipts.length, first_seq: res.first_seq ?? rows[0]?.seq ?? null, last_seq: res.last_seq ?? rows.at(-1)?.seq ?? null, head: res.head ?? null };
  return { valid: !!res.valid, mode, reason: res.valid ? null : res.reason, explanation: res.valid ? null : explain(res.reason), failedIndex, rows, summary };
}

/** Demo data signed with a throwaway key in the browser: n chained v2 receipts and their monthly statement. */
export async function demoAudit(lib, { n = 5, period = new Date().toISOString().slice(0, 7) } = {}) {
  const { privateKey } = await crypto.subtle.generateKey({ name: "Ed25519" }, true, ["sign", "verify"]);
  const priv = await crypto.subtle.exportKey("jwk", privateKey), kid = "demo-" + Math.random().toString(36).slice(2, 8);
  const receipts = [];
  let prev = null;
  const t0 = Date.parse(period + "-03T10:00:00Z");
  for (let i = 1; i <= n; i++) {
    const payload = { ok: true, chain: "base", tx: "0x" + i.toString(16).padStart(64, "0"), to: "0x" + "5a".repeat(20), token: "USDC", paid: (9 + i * 2.5).toFixed(2),
      min_amount: (9 + i * 2.5).toFixed(2), order_id: "demo-" + (1040 + i), account: "demo00000000", seq: i, prev, iss: globalThis.location?.origin || "https://paidonchain.dev",
      checked_at: new Date(Math.min(t0 + i * 3600e3, Date.now())).toISOString() };
    const r = await lib.signReceipt({ payload, key: priv, kid, v: 2 });
    receipts.push(r); prev = await lib.receiptHash(r);
  }
  const root = await lib.merkleRoot(await Promise.all(receipts.map(r => lib.receiptHash(r))));
  const statement = await lib.signStatement({ key: priv, kid, payload: { account: "demo00000000", period, from_seq: 1, to_seq: n, count: n, prev: null, head: prev,
    merkle_root: root, iss: globalThis.location?.origin || "https://paidonchain.dev", issued_at: new Date().toISOString() } });
  return { statement, receipts, keys: { keys: [lib.publicJwkFrom(priv, kid)] } };
}
