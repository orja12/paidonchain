// Guide: verify a USDT TRC-20 payment on Tron from Node. The first js block runs in test/recipes.test.js.
export const TRC20_DOC = { path: "/docs/verify-usdt-trc20-payment", title: "Verify a USDT TRC-20 payment in Node.js", desc: "Check a USDT TRC-20 payment by txid in Node.js: right contract, exact amount, solidified block, and one transaction per order. Tested code, zero dependencies.", body: `
# Verify a USDT TRC-20 payment in Node.js

A buyer sends USDT on Tron and gives you a transaction id. Before you deliver, your server has to know that the transfer succeeded, that it was the real USDT, that it reached **your** address with the right amount, that it can't be undone, and that nobody has used it for another order.

This page does all of that with the free library and a SQLite table. No API key is needed, and you never hand over a private key: everything here only reads the chain.

## The short version

\`\`\`bash
npm install paidonchain
\`\`\`

\`\`\`ts
import { verifyPayment } from "paidonchain";

const r = await verifyPayment({
  chain: "tron",
  token: "USDT",
  tx: txid,                  // 64 hex characters, with or without 0x
  to: "TYourAddress",
  minAmount: "19",
  finality: "finalized",     // wait until the block is solidified
});
if (r.ok) console.log(r.paid, r.confirmations, r.blockTime);
else console.log(r.code, r.reason);
\`\`\`

That answers "did this transaction pay me at least 19 USDT?". A shop also needs to tie the transaction to one order, which is the next part.

## Claim a payment for an order

Save as \`trc20-payments.mjs\`. It uses Node's built-in SQLite (Node 22.13 or newer); the same two tables work in PostgreSQL or MySQL.

\`\`\`js
import { DatabaseSync } from "node:sqlite";
import { verifyPayment, toUnits, tronHexToAddress } from "paidonchain";

export function openStore(file = "payments.db") {
  const db = new DatabaseSync(file);
  db.exec(\`
    CREATE TABLE IF NOT EXISTS orders (
      id TEXT PRIMARY KEY, amount TEXT NOT NULL, created_at INTEGER NOT NULL, status TEXT NOT NULL DEFAULT 'open');
    CREATE TABLE IF NOT EXISTS payments (
      tx TEXT PRIMARY KEY,              -- one order per transaction
      order_id TEXT NOT NULL UNIQUE,    -- one transaction per order
      paid TEXT NOT NULL, payer TEXT);\`);
  return db;
}

const RETRY = new Set(["NOT_FOUND", "PENDING", "NOT_FINAL"]);

// Resolves to { status: "paid" | "already_paid" | "retry" | "review" | "rejected", code?, ... }
export async function claimTrc20Payment(db, { orderId, txid, payTo, token = "USDT", decimals, ...options }) {
  const order = db.prepare("SELECT * FROM orders WHERE id = ?").get(orderId);
  if (!order) return { status: "rejected", code: "UNKNOWN_ORDER" };
  if (order.status === "paid") return { status: "already_paid" };

  let r;
  try {
    r = await verifyPayment({ chain: "tron", token, decimals, tx: txid, to: payTo, minAmount: order.amount, finality: "finalized", ...options });
  } catch (e) {
    if (String(e.code).startsWith("RPC_")) return { status: "retry", code: e.code };   // unknown, not "unpaid"
    if (e.code === "BAD_TX") return { status: "rejected", code: e.code };              // not a txid
    throw e;                                                                           // a mistake in your configuration
  }
  if (!r.ok) return { status: RETRY.has(r.code) ? "retry" : "rejected", code: r.code, paid: r.paid };

  // Transfers are public, so tie this one to this order: the exact amount, and not older than the order.
  if (toUnits(r.paid, r.decimals) !== toUnits(order.amount, r.decimals)) return { status: "review", code: "AMOUNT_MISMATCH", paid: r.paid };
  if (!r.blockTime || Date.parse(r.blockTime) < order.created_at - 60_000) return { status: "review", code: "OLDER_THAN_ORDER", paid: r.paid };

  const payer = r.from && await tronHexToAddress(r.from);   // the library returns Tron senders in hex
  db.exec("BEGIN IMMEDIATE");
  try {
    db.prepare("INSERT INTO payments (tx, order_id, paid, payer) VALUES (?, ?, ?, ?)").run(r.tx, orderId, r.paid, payer);
    db.prepare("UPDATE orders SET status = 'paid' WHERE id = ?").run(orderId);
    db.exec("COMMIT");
  } catch (e) {
    db.exec("ROLLBACK");
    if (/UNIQUE constraint failed: payments\\.tx/.test(e.message)) return { status: "rejected", code: "TX_ALREADY_USED" };
    if (/UNIQUE constraint failed: payments\\.order_id/.test(e.message)) return { status: "already_paid" };
    throw e;
  }
  return { status: "paid", paid: r.paid, payer, tx: r.tx };
}
\`\`\`

Create the order first, then claim it when the buyer submits the txid:

\`\`\`ts
import { openStore, claimTrc20Payment } from "./trc20-payments.mjs";

const db = openStore();
db.prepare("INSERT INTO orders (id, amount, created_at) VALUES (?, ?, ?)").run("1042", "19.0037", Date.now());

const result = await claimTrc20Payment(db, { orderId: "1042", txid, payTo: process.env.TRON_ADDRESS });
if (result.status === "paid") await deliver("1042");
\`\`\`

## What each answer means

| Status | Code | What happened | What to do |
|---|---|---|---|
| \`retry\` | \`NOT_FOUND\`, \`PENDING\`, \`NOT_FINAL\` | not visible yet, or the block isn't solidified | ask again in a few seconds |
| \`retry\` | \`RPC_*\` | the node didn't answer properly | ask again; never treat it as unpaid |
| \`rejected\` | \`FAILED_TX\` | the transaction failed, for example out of energy | no USDT moved; the buyer has to send again |
| \`rejected\` | \`NO_TRANSFER\` | no transfer of this token to your address | wrong recipient, wrong token or a look-alike |
| \`rejected\` | \`UNDERPAID\` | less than the order amount arrived | ask for the difference or refund |
| \`rejected\` | \`TX_ALREADY_USED\` | the transaction already paid another order | refuse it |
| \`review\` | \`AMOUNT_MISMATCH\`, \`OLDER_THAN_ORDER\` | a real payment to you, but not clearly for this order | check by hand |

## Tron details that catch people out

- **A txid is not proof of success.** A transaction that ran out of energy still gets an id and a place in a block. The library reads the execution result and answers \`FAILED_TX\`.
- **Check the contract, not the name.** Anyone can deploy a TRC-20 called "USDT". Only \`TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6t\` is Tether's contract on Tron, and it is the one \`token: "USDT"\` checks.
- **Anyone can read your incoming transfers.** A stranger can copy a txid from a block explorer and submit it as theirs. That is why the code asks for the exact amount and a block time after the order was created. Give each open order its own amount, such as 19.0037 ([how to generate one](/docs/detect-incoming-usdc-payments#matching-a-payment-to-an-order)).
- **Solidified means final.** A Tron block is solidified once at least 19 of the 27 active super representatives have built on it, normally after about a minute ([Tron documentation](https://developers.tron.network/docs/concensus)). The library waits for 19 confirmations by default; \`finality: "finalized"\` also asks the node for its solidified height.
- **There is no standard payment link.** \`paymentURI()\` throws \`UNSUPPORTED\` for Tron, so show the address and the amount, or a QR code of the address.
- **Native TRX is not supported.** Use a TRC-20 token.

## Other TRC-20 tokens

Pass the token's contract address and its decimals. Decimals are required, because a wrong value would change the price by orders of magnitude:

\`\`\`ts
await claimTrc20Payment(db, { orderId: "1043", txid, payTo, token: "TTokenContractAddress", decimals: 18 });
\`\`\`

## Use your own TronGrid key

The library calls public nodes by default, which are rate-limited. TronGrid reads its key from a \`TRON-PRO-API-KEY\` header ([rate limits](https://developers.tron.network/reference/rate-limits)), so wrap \`fetch\` and name TronGrid as the only node, which keeps your key away from the fallback:

\`\`\`js
const tronGrid = key => ({
  rpc: "https://api.trongrid.io",
  fetch: (url, init) => fetch(url, { ...init, headers: { ...init.headers, "TRON-PRO-API-KEY": key } }),
});
\`\`\`

Then pass it along: \`claimTrc20Payment(db, { orderId, txid, payTo, ...tronGrid(process.env.TRONGRID_KEY) })\`.

## Or let the hosted API do it

One call checks the transfer, claims the transaction for the order and returns a [signed receipt](/docs/receipts):

\`\`\`bash
curl -X POST https://paidonchain.dev/v1/verify \\
  -H "authorization: Bearer poc_…" -H "content-type: application/json" \\
  -d '{"chain":"tron","token":"USDT","tx":"082d16…","to":"TYourAddress","min_amount":"19.0037","finality":"finalized","order_id":"1042","claim":true}'
\`\`\`

A second order with the same transaction gets HTTP 409 \`ALREADY_CLAIMED\`. \`min_amount\` is a minimum, so compare \`paid\` with the order amount yourself if you use unique amounts.

## How this page is tested

The two \`js\` blocks above run in the project's test suite against simulated node responses, modelled on a real USDT transfer on Tron: paid, reused, underpaid, wrong amount, older than the order, not yet solidified, failed, look-alike token, node outage, and a custom token with 18 decimals.

## Next

- [Verify payments on Tron](/chains/tron): addresses, confirmations and nodes
- [Idempotent fulfillment](/docs/idempotent-order-fulfillment): the same pattern in PostgreSQL
- [Webhooks & watches](/docs/webhooks): get told when a payment is final instead of polling
` };
