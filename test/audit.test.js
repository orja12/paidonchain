// Playground statement & receipt-chain verifier: file parsing, verification against the real library, demo data.
import test from "node:test";
import assert from "node:assert/strict";
import * as lib from "../src/index.js";
import { extractAudit, runAudit, demoAudit, explain, MAX_AUDIT_BYTES } from "../site/src/audit.js";

const demo = () => demoAudit(lib, { n: 5, period: "2026-12" });

test("demo data: 5 chained v2 receipts and a statement that verify with the demo key", async () => {
  const d = await demo();
  assert.equal(d.receipts.length, 5); assert.equal(d.receipts[0].v, 2); assert.equal(d.receipts[1].payload.prev, await lib.receiptHash(d.receipts[0]));
  const r = await runAudit(d, d.keys, lib);
  assert.equal(r.valid, true); assert.equal(r.mode, "statement+receipts"); assert.equal(r.summary.receipts, 5); assert.equal(r.summary.period, "2026-12");
  assert.ok(r.rows.every(x => x.status === "ok")); assert.equal(r.rows[2].order_id, "demo-1043");
});

test("tampering is located: changed amount, removed receipt, wrong key, statement-only checks", async () => {
  const d = await demo();
  const t = structuredClone(d); t.receipts[2].payload.paid = "999.00";
  let r = await runAudit(t, d.keys, lib);
  assert.equal(r.valid, false); assert.equal(r.reason, "BAD_SIGNATURE"); assert.equal(r.failedIndex, 2);
  assert.deepEqual(r.rows.map(x => x.status), ["ok", "ok", "bad", "unchecked", "unchecked"]);
  assert.match(r.explanation, /changed after signing/);
  const gap = { statement: null, receipts: d.receipts.filter((_, i) => i !== 1) };
  r = await runAudit(gap, d.keys, lib);
  assert.equal(r.reason, "SEQ_GAP"); assert.equal(r.failedIndex, 1); assert.equal(r.mode, "chain");
  r = await runAudit({ statement: d.statement, receipts: d.receipts.slice(0, 4) }, d.keys, lib);
  assert.equal(r.reason, "COUNT_MISMATCH"); assert.equal(r.failedIndex, -1); assert.ok(r.rows.every(x => x.status === "ok"), "the receipts themselves are fine");
  const other = await demo();
  r = await runAudit(d, other.keys, lib);
  assert.equal(r.reason, "UNKNOWN_KID"); assert.ok(r.rows.every(x => x.status === "unchecked"));
  r = await runAudit({ statement: d.statement, receipts: [] }, d.keys, lib);
  assert.equal(r.valid, true); assert.equal(r.mode, "statement");
  const s = structuredClone(d.statement); s.payload.count = 6;
  assert.equal((await runAudit({ statement: s, receipts: [] }, d.keys, lib)).reason, "BAD_SIGNATURE");
  assert.equal(explain("NOPE"), "NOPE");
});

test("extractAudit: statement responses, journal responses, arrays, JSON Lines, mixtures, errors", async () => {
  const d = await demo();
  let x = extractAudit(JSON.stringify({ ok: true, statement: d.statement, receipts: d.receipts, request_id: "r" }));
  assert.equal(x.statement.sig, d.statement.sig); assert.equal(x.receipts.length, 5);
  x = extractAudit(JSON.stringify(d.statement)); assert.ok(x.statement); assert.equal(x.receipts.length, 0);
  x = extractAudit(JSON.stringify({ ok: true, receipts: [...d.receipts].reverse(), next_after: 5 }));
  assert.equal(x.statement, null); assert.deepEqual(x.receipts.map(r => r.payload.seq), [1, 2, 3, 4, 5], "sorted by seq");
  x = extractAudit(d.receipts.map(r => JSON.stringify(r)).join("\n")); assert.equal(x.receipts.length, 5);
  x = extractAudit("\uFEFF" + JSON.stringify(d.statement) + "\n" + d.receipts.map(r => JSON.stringify(r)).join("\r\n"));
  assert.ok(x.statement); assert.equal(x.receipts.length, 5);
  x = extractAudit(JSON.stringify({ receipt: d.receipts[0] })); assert.equal(x.receipts.length, 1);
  assert.match(extractAudit("").error, /Paste/);
  assert.match(extractAudit("{nope").error, /valid JSON/);
  assert.match(extractAudit(JSON.stringify({ keys: [] })).error, /No PaidOnChain/);
  assert.match(extractAudit(JSON.stringify([d.statement, d.statement])).error, /2 statements/);
  assert.ok(MAX_AUDIT_BYTES >= 5000 * 1024);
});
