# PaidOnChain

[![npm](https://img.shields.io/npm/v/paidonchain)](https://www.npmjs.com/package/paidonchain)

**Verify on-chain stablecoin payments in one call, on any major chain, without a heavy gateway.** Zero runtime dependencies, MIT, non-custodial: buyers pay your address directly, and PaidOnChain only *reads* the chain. Optional Ed25519-signed receipts give you a verifiable record per order.

Docs, API reference and a browser playground: **https://paidonchain.alrudaini-omar.workers.dev**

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
// { ok: true, paid: "19", overpaid: false, from: "0x…", senders: [...], confirmations: 7, blockNumber: … }
// or { ok: false, code: "NOT_FOUND" | "PENDING" | "NOT_FINAL" | "FAILED_TX" | "NO_TRANSFER" | "UNDERPAID", reason }
```

## What it checks

- The transaction exists on that chain and did not revert or fail.
- Only transfers of the **issuer's own contract or mint** count (Circle, Tether, Sky), so look-alike tokens are ignored. Bridged/pegged versions (Binance-Peg USDT, USDC.e, USDT0) are rejected with `BRIDGED_TOKEN` unless you pass `allowBridged: true`.
- Transfers to your address in the tx are summed and compared against `minAmount`, with exact integer math.
- Confirmation depth (per-chain default: 3 on Base/Arbitrum, 12 on Ethereum, 19 on Tron, 2 on Bitcoin), optional `safe` / `finalized` status (Solana commitment, Tron solidified blocks).
- RPC timeouts, failover across endpoints and strict response parsing. RPC problems throw typed `RPC_*` errors and are never reported as "paid" or "unpaid".

Supported: **24 EVM networks** (Ethereum, Base, Arbitrum One, OP Mainnet, Polygon PoS, Avalanche, BNB Smart Chain, Celo, Linea, ZKsync Era, Unichain, World Chain, Ink, Sonic, Sei, HyperEVM, Monad, Plasma, Cronos, Kaia, XDC, X Layer, Plume, Morph), **Solana**, **Tron** and **Bitcoin**, plus Ethereum/Base/Arbitrum Sepolia. Tokens: USDC, USDT, EURC, DAI and native coins where the issuer deploys them; every address is listed with its source in the [chain directory](https://paidonchain.alrudaini-omar.workers.dev/chains). Any other token works with its address and `decimals`. Runs on Node 20+ (Node 18 for EVM-only use without receipts), Cloudflare Workers, Deno, Bun and browsers.

## Hosted API

Don't want to manage RPCs? Get 100 free verifications per month, then 0.001 USDC per check, prepaid in USDC, or a flat plan: **Pro $29 / month** (50,000 verifications included) or **Business from $149 / month** by quote, paid with a non-custodial stablecoin checkout and never auto-debited ([plans](https://paidonchain.alrudaini-omar.workers.dev/docs/plans-billing)). Invalid requests and RPC failures are never billed. Best effort, no SLA.

```bash
curl -X POST https://paidonchain.alrudaini-omar.workers.dev/v1/keys
curl -X POST https://paidonchain.alrudaini-omar.workers.dev/v1/verify \
  -H "authorization: Bearer poc_…" -H "content-type: application/json" \
  -d '{"chain":"base","tx":"0x…","to":"0xYourAddress","min_amount":"19","order_id":"1042","claim":true}'
```

`claim: true` (beta) makes a transaction usable by one order only: reuse by another `order_id` returns HTTP 409 `ALREADY_CLAIMED` with the original order and receipt, unbilled. Machine-readable API: [`/openapi.json`](https://paidonchain.alrudaini-omar.workers.dev/openapi.json) · [`/postman.json`](https://paidonchain.alrudaini-omar.workers.dev/postman.json) · [`/llms.txt`](https://paidonchain.alrudaini-omar.workers.dev/llms.txt) · [status](https://paidonchain.alrudaini-omar.workers.dev/status).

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

Pass the **raw** body string exactly as received. See [Webhooks](https://paidonchain.alrudaini-omar.workers.dev/docs/webhooks).

A receipt is evidence of what was verified. It is **not** a lock: your app must still refuse a transaction it has already accepted (unique `(chain, tx)` in your database). See [Signed receipts](https://paidonchain.alrudaini-omar.workers.dev/docs/receipts) and [Idempotent fulfillment](https://paidonchain.alrudaini-omar.workers.dev/docs/idempotent-order-fulfillment).

Signed receipts were proposed by Giovanny Amador (Nirium) in [#1](https://github.com/orja12/paidonchain/issues/1).

## Self-hosting

Deploy the same Worker to your own Cloudflare account. Receipt signing is off until you set a key:

```bash
node scripts/generate-receipt-key.mjs my-key-1 > receipt-key.jwk.json
npx wrangler secret put RECEIPT_SIGNING_JWK < receipt-key.jwk.json && rm receipt-key.jwk.json
```

Full guide: [Self-hosting](https://paidonchain.alrudaini-omar.workers.dev/docs/self-hosting).

## Docs and recipes

[Quickstart](https://paidonchain.alrudaini-omar.workers.dev/docs/quickstart) · [API reference](https://paidonchain.alrudaini-omar.workers.dev/docs/api) · [Library](https://paidonchain.alrudaini-omar.workers.dev/docs/library) · [Chains & tokens](https://paidonchain.alrudaini-omar.workers.dev/docs/chains) · [Security & limits](https://paidonchain.alrudaini-omar.workers.dev/docs/security) · [Playground](https://paidonchain.alrudaini-omar.workers.dev/playground)

Recipes: checkout link + polling, Node/TypeScript, Python (FastAPI), Next.js, Cloudflare Workers paywall, Telegram bot, detecting incoming payments. Also: [starter templates](https://github.com/paidonchain/examples) and a [GitHub Action](https://github.com/paidonchain/verify-payment-action).

## Development

```bash
npm test             # node:test, no dependencies
npm run build:lib    # after editing src/: regenerates worker/lib-sources.js (served to the playground)
```

Layout: `src/` library + types · `worker/` hosted API and docs site (Cloudflare Worker; `main` auto-deploys) · `cloud/` managed-service features · `scripts/` build and key tools · `test/` suites.

## License

The library (`src/`, everything published to npm) and most of this repository are **MIT**. The managed-service features in `cloud/` are **AGPL-3.0-only**. See [LICENSING.md](./LICENSING.md).

## Honest limits

- Your app decides which order a payment belongs to. Use `claim: true` on the hosted API, or a unique `(chain, tx)` in your database, so a transaction can't pay twice.
- Results are only as truthful as the RPC. Use your own provider and `finality: "finalized"` for high-value orders.
- Hosted usage, credits and claims are kept in per-account Durable Objects and are strongly consistent. Webhooks, checkout and the console are beta.
- You can delete your hosted account and all its data at any time (`DELETE /v1/account` or the [console](https://paidonchain.alrudaini-omar.workers.dev/console)).
- No custody, refunds, chargebacks, KYC or tax handling. Those are yours.
- Maintained by an independent open-source maintainer. Not financial, legal or tax advice.

Security reports: please use a [GitHub security advisory](https://github.com/orja12/paidonchain/security/advisories/new). Questions: [issues](https://github.com/orja12/paidonchain/issues).
