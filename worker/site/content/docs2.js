// Library, chains, self-hosting, security, and new recipes.
const API = "https://paidonchain.dev";
const GH = "https://github.com/orja12/paidonchain";

export const MORE_DOCS = [
{ path: "/docs/library", title: "Library (npm)", desc: "The zero-dependency paidonchain package: verifyPayment across EVM chains, Solana, Tron and Bitcoin, signed receipts, payment links and TypeScript types.", body: `
# Library (npm)

\`\`\`bash
npm install paidonchain
\`\`\`

ES module, zero runtime dependencies, MIT. Ships TypeScript declarations. Uses only \`fetch\` and Web Crypto: Node 20+ (Node 18 for EVM-only use), Cloudflare Workers, Deno, Bun and modern browsers.

## verifyPayment(options)

\`\`\`ts
import { verifyPayment, type VerifyResult } from "paidonchain";

const r: VerifyResult = await verifyPayment({
  chain: "ethereum",          // any key from /chains: "base" (default), "solana", "tron", "bitcoin", ...
  token: "USDT",              // "USDC" (default), "USDT", "EURC", "DAI", "native", or a contract/mint address
  tx: "0x…",                  // transaction hash (Solana: signature; Tron/Bitcoin: txid)
  to: "0xYourAddress",        // your receiving address on that chain
  minAmount: "25",            // decimal string; decimals come from the registry
  // minConfirmations: 12,    // default per chain
  // finality: "finalized",   // "latest" | "safe" | "finalized" (Solana: commitment; Tron: solidified)
  // allowBridged: true,      // accept bridged/pegged tokens such as Binance-Peg USDT
  // rpc: ["https://your-provider", "https://fallback"], timeoutMs: 8000,
});
\`\`\`

Resolves to \`{ ok: true, paid, overpaid, from, senders, confirmations, blockNumber | slot, tx, chain, token }\` or \`{ ok: false, code, reason, … }\` with codes \`NOT_FOUND\`, \`PENDING\`, \`NOT_FINAL\`, \`FAILED_TX\`, \`NO_TRANSFER\`, \`UNDERPAID\`. **Throws** \`PaidOnChainError\` with a \`code\` for invalid input (\`BAD_*\`, \`BRIDGED_TOKEN\`) and RPC failures (\`RPC_HTTP\`, \`RPC_ERROR\`, \`RPC_TIMEOUT\`, \`RPC_BAD_RESPONSE\`); retry the RPC ones with backoff.

### What each chain family checks

| Family | Checks |
|---|---|
| EVM | receipt exists and is for this tx, status success, confirmations (and the \`finality\` tag), ERC-20 \`Transfer\` events **emitted by the registry contract** to \`to\`; native coin: the transaction's direct value to \`to\` |
| Solana | signature status (no error) at the requested commitment, then the token-balance change of accounts **owned by \`to\`** for the exact mint; native SOL: lamport change |
| Tron | transaction info (success), confirmations against the head block, solidified block for \`finalized\`, TRC-20 \`Transfer\` logs from the registry contract to \`to\` (base58check-validated) |
| Bitcoin | outputs paying \`to\`, confirmations from the chain tip, two independent Esplora explorers |

Transfers from any other contract or mint are ignored, which defeats look-alike tokens.

### Custom tokens and chains

Pass \`token\` as an address with \`decimals\`. For an EVM chain not in the registry, also pass \`rpc\`. A wrong \`decimals\` would change the price by orders of magnitude, so it is required.

\`\`\`js
await verifyPayment({ chain: "custom", rpc: "https://rpc.example", token: "0xToken…", decimals: 18, tx, to, minAmount: "5" });
\`\`\`

## checkVerifyReceipt(receipt, options)

Verify a [signed receipt](/docs/receipts) offline. Returns \`{ valid: true, payload }\` or \`{ valid: false, reason, payload? }\`; never throws for bad input.

\`\`\`ts
import { checkVerifyReceipt } from "paidonchain";
const res = await checkVerifyReceipt(receipt, { keys: jwks, orderId: "1042", requireOk: true, maxAgeSeconds: 86400 });
\`\`\`

Options: \`keys\` (JWKS object or array) or \`publicKey\` (one JWK), \`orderId\`, \`tx\`, \`chain\`, \`to\`, \`requireOk\`, \`maxAgeSeconds\`, \`now\`, \`clockSkewSeconds\` (default 300).

## verifyWebhook({ body, signature, keys })

Check a [webhook](/docs/webhooks) delivery. Pass the **raw** body string and the \`paidonchain-signature\` header. Returns \`{ valid: true, event }\` or \`{ valid: false, reason }\` (\`MALFORMED\`, \`NO_KEYS\`, \`UNKNOWN_KID\`, \`BAD_SIGNATURE\`, \`TIMESTAMP_OUT_OF_RANGE\`); never throws for bad input. Options: \`keys\` (JWKS or array) or \`publicKey\`, \`toleranceSeconds\` (default 300), \`now\`. \`signWebhook\` is the matching signer for self-hosted deployments. Available from paidonchain 0.4.

## paymentURI({ chain, to, amount, token })

Wallet links: EIP-681 on EVM chains (token transfer, or \`value\` for \`token: "native"\`), Solana Pay on Solana, BIP-21 on Bitcoin. Tron has no widely supported standard, so it throws \`UNSUPPORTED\`: show the address and amount instead.

## Registry helpers

| Export | Purpose |
|---|---|
| \`CHAINS\` / \`REGISTRY\` | every chain: family, id, tokens (address, decimals, kind, issuer), confirmations, RPCs, explorer |
| \`listChains()\` | compact public summary (also served at \`/v1/chains\`) |
| \`resolveToken(chain, token, decimals?, allowBridged?)\` | how a token argument resolves, without calling an RPC |
| \`toUnits(amount, decimals)\` / \`fromUnits(units, decimals)\` | exact decimal ↔ integer conversion (no floats) |
| \`signReceipt\`, \`canonicalize\`, \`receiptSigningBytes\` | receipt internals for self-hosted issuers |
| \`PaidOnChainError\`, \`TRANSFER_TOPIC\` | error class with \`code\`; ERC-20 Transfer topic |

## Testing with the mock chain

\`chain: "mock"\` runs the real EVM verifier against an in-memory chain, so your tests cover confirmations, finality, underpayment, failed and reorganized transactions and look-alike tokens without a testnet or funds. The hosted API never accepts \`mock\`.

\`\`\`js
import { verifyPayment, createMockChain } from "paidonchain";

const chain = createMockChain();                                   // or the shared one: resetMockChain()
const tx = chain.pay({ to: SHOP, amount: "19.5" });                // also: token "native" | "fake", parts: ["10", "9.5"]
await verifyPayment({ chain: "mock", mock: chain, tx, to: SHOP, minAmount: "19.5" });            // ok, 1 confirmation
await verifyPayment({ chain: "mock", mock: chain, tx, to: SHOP, minAmount: "19.5", finality: "finalized" }); // NOT_FINAL
chain.mine(2);                                                      // now finalized (2 blocks behind head)
chain.fail(tx);   // FAILED_TX         chain.drop(tx);   // NOT_FOUND (a reorg)
\`\`\`

## Middleware: paywall and requireReceipt

\`paidonchain/hono\`, \`paidonchain/express\` and \`paidonchain/next\` charge per request, with no dependencies (they work on the Web \`Request\` API). A request is paid with a spend token (\`x-spend-token\`, debiting a [prepaid meter](/docs/agents-pay-per-request#prepaid-meters)) or a transfer (\`x-payment: <chain>:<tx>\`, verified and claimed for that request). Anything else gets HTTP 402 with the price and how to pay; if PaidOnChain can't be reached the request isn't served (503). The signed receipt comes back in \`x-payment-receipt\`.

\`\`\`js
// Hono
import { paywall } from "paidonchain/hono";
app.use("/api/*", paywall({ apiKey: env.POC_KEY, price: "0.01", to: "0xYourAddress" }));   // c.get("payment")

// Express (also Connect and node:http)
import { paywall } from "paidonchain/express";
app.use("/api", paywall({ apiKey: process.env.POC_KEY, price: "0.01", mode: "meter" }));      // req.payment

// Next.js App Router
import { withPaywall } from "paidonchain/next";
export const GET = withPaywall(async (req, ctx, payment) => Response.json({ answer: 42 }), { apiKey: process.env.POC_KEY, price: "0.01", to: "0xYourAddress" });
\`\`\`

Each payment is bound to the request by \`request_digest\` = SHA-256 of \`"<METHOD> <path>?<query>"\` (pass \`digest\` to bind it to something else). A retry of the same request with the same transaction is answered again unbilled; the same transaction for a different request is refused (\`ALREADY_CLAIMED\`). For meters, send an \`idempotency-key\` header so retries never debit twice.

\`requireReceipt\` (and \`withReceipt\` on Next.js) does the other side: it accepts a request only with a valid PaidOnChain receipt in \`x-payment-receipt\`, checked offline against the published keys (\`bindDigest: true\` also requires the receipt to be for this exact request). Useful for services behind a paywall that trust a payment made upstream.

## x402

\`paidonchain/x402\` builds x402 payment requirements and checks a facilitator's settlement on-chain (\`verifyX402Settlement\`). PaidOnChain never settles or relays anything itself. See [smart accounts, CCTP & x402](/docs/smart-accounts-x402#x402).

## Browser usage

The same code is served by the site at \`/lib/paidonchain.js\`, which is what the [Playground](/playground) imports. In production, bundle the npm package instead of loading it from our domain.
` },

{ path: "/docs/chains", title: "Chains & tokens", desc: "Every supported chain and token: issuer contract addresses, decimals, default confirmations, finality rules, public RPCs and bridged-token policy.", body: `
# Chains & tokens

PaidOnChain accepts **only the canonical, Circle-issued native USDC contract** on each supported chain. Transfers emitted by any other contract, including bridged variants such as USDbC or USDC.e and look-alike tokens named "USDC", are ignored and produce \`NO_TRANSFER\`.

| Chain | \`chain\` value | Chain id | USDC contract | Decimals |
|---|---|---|---|---|
| Base | \`base\` | 8453 | \`0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913\` | 6 |
| Arbitrum One | \`arbitrum\` | 42161 | \`0xaf88d065e77c8cC2239327C5EDb3A432268e5831\` | 6 |

These values come straight from \`CHAINS\` in [\`src/index.js\`](${GH}/blob/main/src/index.js), and a test checks that this page matches it.

## Default RPC endpoints

| Chain | Primary | Fallbacks (in order) |
|---|---|---|
| Base | \`https://mainnet.base.org\` | \`https://base-rpc.publicnode.com\` |
| Arbitrum One | \`https://arb1.arbitrum.io/rpc\` | \`https://arbitrum-one-rpc.publicnode.com\`, \`https://arbitrum.drpc.org\` |

Public endpoints are rate-limited and offer no uptime guarantee. For production volume, pass your own provider URL(s) with \`rpc\`, as a list for failover. The next URL is tried only when a call errors (timeout, HTTP error, JSON-RPC error, malformed response). A successful answer is never second-guessed by asking another endpoint.

## Finality on L2s

Base and Arbitrum are rollups. Blocks appear in about 1-2 seconds (Base) or faster (Arbitrum), are \`safe\` once their data is posted to Ethereum, and \`finalized\` once that Ethereum block is finalized, which typically takes tens of minutes. Deep reorgs of sequenced L2 blocks are rare, but not impossible.

| Order value | Suggested setting |
|---|---|
| Low (digital goods, small amounts) | default: \`minConfirmations: 3\`, \`finality: "latest"\` |
| Medium | \`minConfirmations: 10\` or \`finality: "safe"\` |
| High (large amounts, irreversible delivery) | \`finality: "finalized"\` |

## Adding a chain

The library supports any EVM chain through \`rpc\` + \`token\` + \`decimals\`. The hosted API accepts only the chains in the table above. Requests for new chains are welcome in [issues](${GH}/issues); a chain is added only with its issuer token contracts verified from Circle's official documentation.
` },

{ path: "/docs/self-hosting", title: "Self-hosting", desc: "Run your own PaidOnChain Worker on Cloudflare: Wrangler setup, KV, environment variables, optional receipt signing key, RPCs and custom domains.", body: `
# Self-hosting

You don't need the hosted API: the library alone verifies payments. Self-host the Worker if you want the HTTP API, your own signed receipts, or your own billing rules, under your own domain.

## Deploy

\`\`\`bash
git clone ${GH}
cd paidonchain
npm test                                    # no dependencies needed
npx wrangler login
npx wrangler kv namespace create KV         # copy the printed id into wrangler.toml
npx wrangler deploy
\`\`\`

\`wrangler.toml\` binds:

- one KV namespace as \`KV\` (API keys, monthly usage, rate-limit counters, redeemed credit transactions; keys are prefixed \`poc:\`);
- a SQLite-backed Durable Object class \`Ledger\` as \`LEDGER\` for double-claim protection. This works on the Workers Free plan. The class lives in \`cloud/\` (AGPL-3.0-only). Remove the \`[[durable_objects.bindings]]\` and \`[[migrations]]\` blocks to deploy without it; \`claim: true\` then answers \`CLAIMS_UNAVAILABLE\`.

## Configure

The hosted service's billing constants live at the top of \`worker/app.js\`: \`TREASURY\` (the address credits are paid to), \`FREE_PER_MONTH\`, \`CHECKS_PER_USDC\`, \`MIN_PURCHASE_USDC\`. **Change \`TREASURY\` to your own address** (or remove the \`/v1/credits\` route) before you deploy your own copy.

| Variable | Kind | Purpose |
|---|---|---|
| \`RECEIPT_SIGNING_JWK\` | secret | Ed25519 private key (JWK JSON). Unset = receipts disabled |
| \`RECEIPT_KID\` | var | key id written into receipts (default: the JWK's \`kid\`, else derived from the public key) |
| \`RECEIPT_PUBLIC_KEYS\` | var | JSON array of extra **public** JWKs to keep publishing (retired keys) |
| \`RECEIPT_ISSUER\` | var | issuer label in receipts (default: the request origin) |
| \`X402_ENABLED\` | var | \`1\` turns on [pay per call with x402](/docs/smart-accounts-x402#pay-per-call-with-x402). Needs the \`LEDGER\` binding. Off by default |
| \`CDP_API_KEY_ID\`, \`CDP_API_KEY_SECRET\` | secrets | Coinbase Developer Platform API key (Ed25519) for its hosted facilitator. x402 stays off without them |
| \`X402_PAY_TO\` | var | address that receives the payments (default: \`TREASURY\`) |
| \`X402_NETWORK\` | var | \`base\` (default) or \`base-sepolia\` |
| \`X402_FACILITATOR_URL\` | var | another x402 v2 facilitator, for example \`https://x402.org/facilitator\` on testnet |
| \`X402_MONTHLY_CAP\` | var | paid calls per calendar month (UTC), default 950 |

## Signing key

Generate a key locally and send it straight into a Cloudflare secret:

\`\`\`bash
node scripts/generate-receipt-key.mjs poc-2026-12 > receipt-key.jwk.json
npx wrangler secret put RECEIPT_SIGNING_JWK < receipt-key.jwk.json
rm receipt-key.jwk.json                     # do not commit or keep this file around
\`\`\`

The script uses Node's built-in Web Crypto (no packages) and prints a private JWK with your \`kid\`. Check \`GET /v1/health\`: \`receipts.enabled\` should be \`true\`, and \`/.well-known/paidonchain-keys.json\` should list the public key. To rotate, follow [key rotation](/docs/receipts#key-rotation).

> [!WARNING]
> The private key can sign receipts in your name. Keep it only in the Cloudflare secret store. Never put it in \`wrangler.toml\`, a \`.env\` file in the repo, logs or chat.

## RPCs

The defaults are public endpoints. For production, use your own provider, passing a list for failover. In the Worker, set them where \`verifyPayment\` is called (\`rpc: [...]\`), or fork \`CHAINS\` in \`src/index.js\`.

## Custom domain

In the Cloudflare dashboard: Workers & Pages → your Worker → Settings → Domains & Routes → Add custom domain. Then update the canonical URL constant (\`ORIGIN\` in \`worker/site/layout.js\`) if you serve the docs site, and set \`RECEIPT_ISSUER\` to the new origin.

## Keep the docs site, or not

The Worker also serves this documentation site. If you only want the API, you can delete the \`route\` call at the end of \`worker/app.js\`; the API routes don't depend on it.
` },

{ path: "/docs/security", title: "Security, threat model & limits", desc: "What PaidOnChain guarantees and what it doesn't: fake tokens, decimals, reorgs, double claims, RPC trust, key rotation, custody, refunds and taxes.", body: `
# Security, threat model & limits

PaidOnChain gives a narrow guarantee: **given an RPC that tells the truth, it tells you whether a specific transaction moved at least N of the requested token, from its issuer's own contract, to your address and how deeply it is confirmed.** Everything else is your application's job. This page lists the threats and who handles each.

## What PaidOnChain handles

| Threat | Mitigation |
|---|---|
| Fake "USDC" or "USDT" token contracts | only \`Transfer\` events emitted by the issuer's own contract count |
| ERC-721 / non-standard events with the same signature | events must have exactly 3 topics (ERC-20 shape) and a valid amount |
| Reverted transactions | \`status\` must be \`0x1\` |
| Wrong recipient, or transfers to others in the same tx | only transfers to \`to\` are summed |
| Split payments in one tx | all qualifying transfers to \`to\` are summed |
| Decimals mistakes | USDC decimals are fixed per chain; custom tokens must declare \`decimals\` |
| Shallow confirmations / reorgs | \`minConfirmations\` (default 3) and optional \`finality: "safe" \\| "finalized"\` |
| RPC returns a receipt for a different tx | rejected (\`RPC_BAD_RESPONSE\`) |
| RPC outage, slowness or garbage | timeouts, failover across RPC URLs, strict parsing; errors are thrown, never treated as "unpaid" |
| Tampered or forged receipts | Ed25519 signatures over canonical bytes with a domain prefix; \`kid\` bound inside the payload |

## What your application must handle

| Concern | Why PaidOnChain can't | What to do |
|---|---|---|
| **Double claims** (one tx used for two orders) | the chain doesn't know your orders; the hosted API doesn't see them | unique constraint on \`(chain, tx)\` in your DB, in the same transaction that marks the order paid ([recipe](/docs/idempotent-order-fulfillment)) |
| Matching a payment to an order | a transfer carries no order id | ask for the tx hash per order, or use unique amounts ([detect incoming](/docs/detect-incoming-usdc-payments)) |
| Overpayments | you decide whether to refund | \`overpaid: true\` and \`paid\` tell you the amount |
| Underpayments | you decide whether to top up or refund | \`UNDERPAID\` includes \`paid\` |
| Refunds, chargebacks | on-chain transfers are final; there is no chargeback | handle refunds manually from your wallet |
| Taxes, invoices, KYC/AML | out of scope | consult your accountant and local rules |
| Sanctioned or stolen funds | PaidOnChain doesn't screen senders | screen \`from\`/\`senders\` with a provider if your obligations require it |

## Trust assumptions

- **RPC trust:** results are only as true as the RPC's answers. For high-value orders, use your own node or provider, and consider \`finality: "finalized"\`.
- **Hosted API trust:** with the hosted API you also trust our Worker code (open source, MIT) and Cloudflare. Self-host to remove the second dependency.
- **Receipts:** a receipt proves what the issuer answered, not that the answer was true. It is exactly as trustworthy as the issuer and its RPC.
- **Custody:** none. PaidOnChain never holds keys to your funds and cannot move money. Buyers pay your address directly.

## Key management (receipts)

- The signing key lives only in a Cloudflare secret. It is never logged or returned.
- Rotate by adding the old public key to \`RECEIPT_PUBLIC_KEYS\` as retired and installing a new secret ([rotation](/docs/receipts#key-rotation)).
- If a key leaks, stop publishing its public key and rotate; treat receipts signed with it after the leak as untrusted.

## Data & privacy

The hosted API stores API-key hashes, monthly counters, a daily hashed-IP counter for key creation (expires after 48 hours) and redeemed credit transactions. It does not store the bodies of verify requests. Details: [Privacy](/legal/privacy).

## Reporting a vulnerability

Email [support@paidonchain.dev](mailto:support@paidonchain.dev?subject=Security%20report) or open a private [GitHub security advisory](${GH}/security/advisories/new). Please don't put exploit details in public issues.
` },

{ path: "/docs/idempotent-order-fulfillment", title: "Idempotent order fulfillment", desc: "The exact pattern to mark an order paid exactly once: verify, then claim the tx with a unique constraint in the same database transaction, and store the receipt.", body: `
# Idempotent order fulfillment

This is the one pattern every integration needs. Verification tells you a transfer happened. Idempotency makes sure **one transfer pays for at most one order, exactly once**, even with retries, double clicks and concurrent requests.

> [!NOTE]
> Using the hosted API? Send \`"claim": true\` with your \`order_id\` and the API enforces "one transaction, one order" for you, atomically ([double-claim protection](/docs/api#double-claim-protection)). Keeping the database constraint below as well is still recommended.

## The rule

1. Verify the tx (\`ok: true\`, enough confirmations).
2. In **one database transaction**: insert \`(chain, tx)\` into a table with a **unique constraint**, and mark the order paid.
3. If the insert hits the unique constraint, the tx already paid for something: reject.
4. Fulfil (send the file, grant access) **after** the commit, idempotently.

## Schema (SQL)

\`\`\`sql
CREATE TABLE payments (
  chain       TEXT NOT NULL,
  tx          TEXT NOT NULL,          -- lowercase 0x hash
  order_id    TEXT NOT NULL UNIQUE,   -- one payment per order
  paid        TEXT NOT NULL,          -- decimal string from PaidOnChain
  payer       TEXT,
  receipt     TEXT,                   -- signed receipt JSON (optional)
  created_at  TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (chain, tx)             -- one order per payment
);
\`\`\`

## Node (PostgreSQL, \`pg\`)

\`\`\`js
import { verifyPayment } from "paidonchain";

export async function claimPayment(db, { orderId, chain, tx, payTo, price }) {
  tx = tx.toLowerCase();
  const r = await verifyPayment({ chain, tx, to: payTo, minAmount: price });
  if (!r.ok) return { status: r.code === "PENDING" || r.code === "NOT_FOUND" ? "retry" : "rejected", code: r.code };

  const client = await db.connect();
  try {
    await client.query("BEGIN");
    const order = await client.query("SELECT status FROM orders WHERE id = $1 FOR UPDATE", [orderId]);
    if (!order.rowCount) throw new Error("unknown order");
    if (order.rows[0].status === "paid") { await client.query("ROLLBACK"); return { status: "already_paid" }; }
    await client.query(
      "INSERT INTO payments (chain, tx, order_id, paid, payer) VALUES ($1, $2, $3, $4, $5)",
      [chain, tx, orderId, r.paid, r.from]);                       // unique violation => tx reused
    await client.query("UPDATE orders SET status = 'paid' WHERE id = $1", [orderId]);
    await client.query("COMMIT");
    return { status: "paid", paid: r.paid };
  } catch (e) {
    await client.query("ROLLBACK");
    if (e.code === "23505") return { status: "rejected", code: "TX_ALREADY_USED" };   // unique_violation
    throw e;
  } finally { client.release(); }
}
\`\`\`

## With the hosted API and receipts

Send \`order_id\` and store the returned \`receipt\` in the \`payments.receipt\` column in the same transaction. Later, \`checkVerifyReceipt(row.receipt, { keys, orderId: row.order_id, tx: row.tx })\` proves what was verified for that order.

## Common mistakes

- **Check-then-insert without a unique constraint:** two concurrent requests both see "unused" and both succeed. The constraint is what makes it safe.
- **Fulfilling before commit:** if the commit fails, you've delivered for free. Commit first, then deliver.
- **Treating \`RPC_*\` errors as "not paid":** they mean "unknown"; retry later.
- **Case differences:** store tx hashes lowercase so \`0xAB…\` and \`0xab…\` collide.
` },

{ path: "/docs/checkout-link-and-polling", title: "Checkout link + polling", desc: "A buyer-facing checkout: EIP-681 wallet link or QR, the buyer submits the tx hash, and the page polls your backend until the payment is verified.", body: `
# Checkout link + polling

A simple checkout flow without a payment processor:

1. Your backend creates an order (id, price, your address).
2. The page shows the amount, your address and a **wallet link** (EIP-681), also renderable as a QR code.
3. The buyer pays and pastes the transaction hash (or your wallet integration returns it).
4. The page posts the hash to your backend, then **polls** the order status until it's paid.

## Backend: payment link

\`\`\`js
import { paymentURI } from "paidonchain";
const uri = paymentURI({ chain: "base", to: PAY_TO, amount: order.price });
// "ethereum:0x8335…2913@8453/transfer?address=0xYou…&uint256=19000000"
\`\`\`

## Backend: submit + status

\`\`\`js
app.post("/orders/:id/tx", async (req, res) => {
  const tx = String(req.body.tx || "");
  if (!/^0x[0-9a-fA-F]{64}$/.test(tx)) return res.status(400).json({ error: "bad tx" });
  await db.orders.setPendingTx(req.params.id, tx.toLowerCase());   // remember it; don't trust it yet
  res.json({ ok: true });
});

app.get("/orders/:id/status", async (req, res) => {
  const order = await db.orders.get(req.params.id);
  if (order.status === "paid") return res.json({ status: "paid" });
  if (!order.pendingTx) return res.json({ status: "awaiting_payment" });
  const result = await claimPayment(db, { orderId: order.id, chain: "base", tx: order.pendingTx, payTo: PAY_TO, price: order.price });
  res.json(result);   // { status: "paid" | "retry" | "rejected" | "already_paid", code? }
});
\`\`\`

\`claimPayment\` is the function from [idempotent fulfillment](/docs/idempotent-order-fulfillment).

## Frontend: poll with backoff

\`\`\`html
<p>Send <strong>19 USDC on Base</strong> to <code id="addr"></code>. <a id="pay">Open in wallet</a></p>
<form id="f"><input name="tx" placeholder="Paste your transaction hash (0x…)" required> <button>I've paid</button></form>
<p id="status" role="status"></p>
<script type="module">
const orderId = "1042";
document.getElementById("f").addEventListener("submit", async (e) => {
  e.preventDefault();
  await fetch("/orders/" + orderId + "/tx", { method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ tx: new FormData(e.target).get("tx") }) });
  poll(0);
});
async function poll(n) {
  const s = await (await fetch("/orders/" + orderId + "/status")).json();
  const el = document.getElementById("status");
  if (s.status === "paid" || s.status === "already_paid") return el.textContent = "Payment confirmed. Thank you!";
  if (s.status === "rejected") return el.textContent = "Payment not accepted (" + s.code + ").";
  el.textContent = "Waiting for confirmations…";
  setTimeout(() => poll(n + 1), Math.min(3000 * 1.5 ** n, 30000));   // 3s, 4.5s, ... capped at 30s
}
</script>
\`\`\`

## Tips

- Never call the hosted API (with your key) from the browser. The page talks to **your** backend.
- Stop polling after a reasonable time (e.g. 30 minutes) and show support contact details.
- If buyers can't easily get a tx hash, consider [detecting incoming payments](/docs/detect-incoming-usdc-payments) with unique amounts instead.
` },

{ path: "/docs/node-typescript-backend", title: "Node / TypeScript backend", desc: "Verify USDC payments from a typed Node backend with the paidonchain library or the hosted API, including retries for RPC errors.", body: `
# Node / TypeScript backend

## With the library

\`\`\`ts
import { verifyPayment, PaidOnChainError, type VerifyResult } from "paidonchain";

export async function check(tx: string, payTo: string, price: string): Promise<VerifyResult | "retry"> {
  try {
    return await verifyPayment({ chain: "base", tx, to: payTo, minAmount: price, minConfirmations: 3 });
  } catch (e) {
    if (e instanceof PaidOnChainError && e.code.startsWith("RPC_")) return "retry";   // unknown, not unpaid
    throw e;                                                                          // BAD_* = programmer/input error
  }
}
\`\`\`

## With the hosted API

\`\`\`ts
type VerifyResponse =
  | { ok: true; paid: string; overpaid: boolean; from: string; confirmations: number; request_id: string; receipt?: unknown }
  | { ok: false; code: string; reason?: string; error?: string; request_id: string };

export async function verifyHosted(body: { tx: string; to: string; min_amount: string; order_id?: string }) {
  const res = await fetch("${API}/v1/verify", {
    method: "POST",
    headers: { authorization: "Bearer " + process.env.PAIDONCHAIN_KEY, "content-type": "application/json" },
    body: JSON.stringify({ chain: "base", ...body }),
    signal: AbortSignal.timeout(15000),
  });
  const json = (await res.json()) as VerifyResponse;
  if (res.status >= 500) return { retry: true as const, json };      // RPC_* or INTERNAL: retry with backoff
  if (res.status === 402) throw new Error("PaidOnChain quota exceeded");
  if (res.status >= 400) throw new Error(\`PaidOnChain rejected the request: \${"code" in json ? json.code : res.status}\`);
  return { retry: false as const, json };
}
\`\`\`

Then follow [idempotent fulfillment](/docs/idempotent-order-fulfillment) to mark the order paid exactly once.

## Retry policy

| Result | Meaning | Action |
|---|---|---|
| \`ok: true\` | paid | claim the tx, then fulfil |
| \`PENDING\`, \`NOT_FOUND\`, \`NOT_FINAL\` | not yet | retry in seconds to minutes |
| \`UNDERPAID\`, \`NO_TRANSFER\`, \`FAILED_TX\` | won't change | reject, show a clear message |
| thrown \`RPC_*\` / HTTP 502 | unknown | retry with exponential backoff |
` },
];
