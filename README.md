# PaidOnChain

[![npm](https://img.shields.io/npm/v/paidonchain)](https://www.npmjs.com/package/paidonchain) [![orja12/paidonchain MCP server](https://glama.ai/mcp/servers/orja12/paidonchain/badges/score.svg)](https://glama.ai/mcp/servers/orja12/paidonchain)

**Verify on-chain crypto payments in one call — stablecoins, native coins, any token, 28 networks — without a heavy gateway.** Zero runtime dependencies, MIT, non-custodial: buyers pay your address directly, and PaidOnChain only *reads* the chain. Optional Ed25519-signed receipts give you a verifiable record per order.

Docs, API reference and a browser playground: **https://paidonchain.dev**

```bash
npm install paidonchain
```

```js
import { verifyPayment } from "paidonchain";

const r = await verifyPayment({ chain: "base", tx: "0x…", to: "0xYourAddress", minAmount: "19" }); // USDC on Base (default)
await verifyPayment({ chain: "ethereum", token: "USDT", tx: "0x…", to: "0xYou", minAmount: "250" });
await verifyPayment({ chain: "solana", token: "USDC", tx: "5h…", to: "YourWallet…", minAmount: "19" });
await verifyPayment({ chain: "tron", token: "USDT", tx: "082d…", to: "TYou…", minAmount: "19" });
await verifyPayment({ chain: "bitcoin", tx: "…", to: "bc1q…", minAmount: "0.0005" });
await verifyPayment({ chain: "monero", tx: "…", to: "8…", minAmount: "0.25", txKey: "payer's transaction key" });
// { ok: true, paid: "19", overpaid: false, from: "0x…", senders: [...], confirmations: 7, blockNumber: … }
// or { ok: false, code: "NOT_FOUND" | "PENDING" | "NOT_FINAL" | "FAILED_TX" | "NO_TRANSFER" | "UNDERPAID", reason }
```

## What it checks

- The transaction exists on that chain and did not revert or fail.
- Only transfers of the **issuer's own contract or mint** count (Circle, Tether, Sky), so look-alike tokens are ignored. Bridged/pegged versions (Binance-Peg USDT, USDC.e, USDT0) are rejected with `BRIDGED_TOKEN` unless you pass `allowBridged: true`.
- Transfers to your address in the tx are summed and compared against `minAmount`, with exact integer math.
- Confirmation depth (per-chain default: 3 on Base/Arbitrum, 12 on Ethereum, 19 on Tron, 2 on Bitcoin), optional `safe` / `finalized` status (Solana commitment, Tron solidified blocks).
- **Monero** hides amounts and recipients, so each check also needs the payer's transaction key (`txKey`) or payment proof (`txProof`), or your own view key (`viewKey`) when you run the library yourself. The hosted API never accepts a view key. The decrypted amount is checked against the on-chain commitment. [Details and limits](https://paidonchain.dev/docs/monero).
- RPC timeouts, failover across endpoints and strict response parsing. RPC problems throw typed `RPC_*` errors and are never reported as "paid" or "unpaid".

Supported: **24 EVM networks** (Ethereum, Base, Arbitrum One, OP Mainnet, Polygon PoS, Avalanche, BNB Smart Chain, Celo, Linea, ZKsync Era, Unichain, World Chain, Ink, Sonic, Sei, HyperEVM, Monad, Plasma, Cronos, Kaia, XDC, X Layer, Plume, Morph), **Solana**, **Tron**, **Bitcoin** and **Monero** (with a payment proof), plus Ethereum/Base/Arbitrum Sepolia. Tokens: USDC, USDT, EURC, DAI and native coins where the issuer deploys them; every address is listed with its source in the [chain directory](https://paidonchain.dev/chains). Any other token works with its address and `decimals`. Runs on Node 20+ (Node 18 for EVM-only use without receipts), Cloudflare Workers, Deno, Bun and browsers.

## Hosted API

Don't want to manage RPCs? Get 100 free verifications per month, then 0.001 USDC per check, prepaid in USDC, or a flat plan: **Pro $29 / month** (50,000 verifications included) or **Business from $149 / month** by quote, paid with a non-custodial stablecoin checkout and never auto-debited ([plans](https://paidonchain.dev/docs/plans-billing)). Invalid requests and RPC failures are never billed. Best effort, no SLA.

```bash
curl -X POST https://paidonchain.dev/v1/keys
curl -X POST https://paidonchain.dev/v1/verify \
  -H "authorization: Bearer poc_…" -H "content-type: application/json" \
  -d '{"chain":"base","tx":"0x…","to":"0xYourAddress","min_amount":"19","order_id":"1042","claim":true}'
```

`claim: true` (beta) makes a transaction usable by one order only: reuse by another `order_id` returns HTTP 409 `ALREADY_CLAIMED` with the original order and receipt, unbilled. Machine-readable API: [`/openapi.json`](https://paidonchain.dev/openapi.json) · [`/postman.json`](https://paidonchain.dev/postman.json) · [`/llms.txt`](https://paidonchain.dev/llms.txt) · [status](https://paidonchain.dev/status).

## Signed receipts (optional)

Add `order_id` and the response includes a receipt: an Ed25519 signature over `(iss, chain, tx, to, min_amount, order_id, ok, code, paid, confirmations, block_number, checked_at, kid)`. Public keys are served at `/.well-known/paidonchain-keys.json`. Anyone can verify a receipt offline:

```js
import { checkVerifyReceipt } from "paidonchain";
const res = await checkVerifyReceipt(receipt, { keys: jwks, orderId: "1042", requireOk: true });
// { valid: true, payload } or { valid: false, reason: "BAD_SIGNATURE" | "ORDER_MISMATCH" | "UNKNOWN_KID" | "EXPIRED" | … }
```

Webhook deliveries from the hosted API are signed with the same key, so there is no shared secret to store. Since 0.4.0 the library checks them for you:

```js
import { verifyWebhook } from "paidonchain";
const v = await verifyWebhook({ body: rawBody, signature: req.headers["paidonchain-signature"], keys: jwks });
// { valid: true, event } or { valid: false, reason: "MALFORMED" | "NO_KEYS" | "UNKNOWN_KID" | "BAD_SIGNATURE" | "TIMESTAMP_OUT_OF_RANGE" }
```

Pass the **raw** body string exactly as received. See [Webhooks](https://paidonchain.dev/docs/webhooks).

A receipt is evidence of what was verified. It is **not** a lock: your app must still refuse a transaction it has already accepted (unique `(chain, tx)` in your database). See [Signed receipts](https://paidonchain.dev/docs/receipts) and [Idempotent fulfillment](https://paidonchain.dev/docs/idempotent-order-fulfillment).

Signed receipts were proposed by Giovanny Amador (Nirium) in [#1](https://github.com/orja12/paidonchain/issues/1).

## Self-hosting

Deploy the same Worker to your own Cloudflare account. Receipt signing is off until you set a key:

```bash
node scripts/generate-receipt-key.mjs my-key-1 > receipt-key.jwk.json
npx wrangler secret put RECEIPT_SIGNING_JWK < receipt-key.jwk.json && rm receipt-key.jwk.json
```

Full guide: [Self-hosting](https://paidonchain.dev/docs/self-hosting).

## Docs and recipes

[Quickstart](https://paidonchain.dev/docs/quickstart) · [API reference](https://paidonchain.dev/docs/api) · [Library](https://paidonchain.dev/docs/library) · [Chains & tokens](https://paidonchain.dev/docs/chains) · [Security & limits](https://paidonchain.dev/docs/security) · [Playground](https://paidonchain.dev/playground)

Recipes: checkout link + polling, Node/TypeScript, Python (FastAPI), Next.js, Cloudflare Workers paywall, Telegram bot, detecting incoming payments. Also: [starter templates](https://github.com/paidonchain/examples) and a [GitHub Action](https://github.com/paidonchain/verify-payment-action).

## Development

```bash
npm test             # node:test, no dependencies
npm run build:lib    # after editing src/: regenerates worker/lib-sources.js (served to the playground)
```

Layout: `src/` library + types · `worker/` hosted API and docs site (Cloudflare Worker; `main` auto-deploys) · `cloud/` managed-service features · `scripts/` build and key tools · `test/` suites.

## License

The library (`src/`, everything published to npm) and most of this repository are **MIT**. The managed-service features in `cloud/` are **AGPL-3.0-only**. See [LICENSING.md](./LICENSING.md).

## Middleware, MCP and tests

```js
import { paywall } from "paidonchain/hono";            // also paidonchain/express and paidonchain/next
app.use("/api/*", paywall({ apiKey: env.POC_KEY, price: "0.01", to: "0xYourAddress" }));   // 402 until paid
```

- **Agents:** prepaid meters (top up once, debit per call with spend tokens) and an MCP server: `npx -y -p paidonchain paidonchain-mcp` ([guide](https://paidonchain.dev/docs/agents-pay-per-request)).
- **MCP Registry:** listed in the official registry as `io.github.orja12/paidonchain` (metadata in `server.json`); any MCP client can start the server with `npx -y paidonchain`.
- **Monero:** [Listed on XMRList](https://xmrlist.com), a directory of Monero services ([docs](https://paidonchain.dev/docs/monero)).
- **Pay per call with x402:** the hosted `POST /v1/verify` also takes 0.001 USDC on Base per call, without an API key ([docs](https://paidonchain.dev/docs/smart-accounts-x402#pay-per-call-with-x402)).
- **x402 settlements:** `paidonchain/x402` builds x402 payment requirements and verifies a facilitator's settlement on-chain; PaidOnChain never settles or relays ([docs](https://paidonchain.dev/docs/smart-accounts-x402#x402)).
- **Tests:** `verifyPayment({ chain: "mock", mock: createMockChain(), ... })` runs the real verifier against an in-memory chain ([docs](https://paidonchain.dev/docs/library#testing-with-the-mock-chain)).
- **Audits:** version 2 receipts are hash-chained per account; `checkStatement()` verifies a signed month offline ([receipts](https://paidonchain.dev/docs/receipts#journal-and-statements)).

## Honest limits

- Your app decides which order a payment belongs to. Use `claim: true` on the hosted API, or a unique `(chain, tx)` in your database, so a transaction can't pay twice.
- Results are only as truthful as the RPC. Use your own provider and `finality: "finalized"` for high-value orders.
- Hosted usage, credits and claims are kept in per-account Durable Objects and are strongly consistent. Webhooks, checkout and the console are beta.
- You can delete your hosted account and all its data at any time (`DELETE /v1/account` or the [console](https://paidonchain.dev/console)).
- No custody, refunds, chargebacks, KYC or tax handling. Those are yours.
- Maintained by an independent open-source maintainer. Not financial, legal or tax advice.

Security reports: email support@paidonchain.dev or use a [GitHub security advisory](https://github.com/orja12/paidonchain/security/advisories/new). Billing, Business quotes and private questions: support@paidonchain.dev. Public questions: [issues](https://github.com/orja12/paidonchain/issues).
