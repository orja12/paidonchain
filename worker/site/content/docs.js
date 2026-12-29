// Core documentation pages. Facts here must match src/ and worker/ exactly (tests check key ones).
const API = "https://paidonchain.dev";

import { WEBHOOKS_DOC } from "./webhooks-doc.js";
import { WATCHING_DOC } from "./watching-doc.js";
import { PATTERNS_DOC } from "./patterns-doc.js";
import { RECONCILE_DOC } from "./reconcile-doc.js";
import { CHECKOUT_DOC } from "./checkout-doc.js";
import { ADOPTION_DOCS } from "./adoption-docs.js";
export const CORE_DOCS = [
{ path: "/docs/quickstart", title: "Quickstart", desc: "Verify a crypto payment on any major chain in one call, with the free MIT library or the hosted API.", body: `
# Quickstart

PaidOnChain answers one question: **did this transaction really pay this address at least this much?** It works for USDC, USDT, EURC, DAI, native coins and any token by contract address and decimals, on 24 EVM networks, Solana, Tron and Bitcoin, reads the chain and never touches funds. [Monero](/docs/monero) is supported too, with a payment proof from the payer, because its chain hides amounts and recipients. Use the free library, or the hosted API if you don't want to run RPC calls yourself.

## 1. Library (free, MIT, zero dependencies)

\`\`\`bash
npm install paidonchain
\`\`\`

\`\`\`js
import { verifyPayment } from "paidonchain";

const r = await verifyPayment({ chain: "base", tx: "0x…", to: "0xYourAddress", minAmount: "19" });   // USDC on Base (default)
// other chains and tokens: { chain: "ethereum", token: "USDT" }, { chain: "solana" }, { chain: "tron", token: "USDT" }, { chain: "bitcoin" }, { chain: "monero", txKey: "…" }
if (r.ok) fulfil(order);                 // r.paid, r.from, r.confirmations
else console.log(r.code, r.reason);      // PENDING, NOT_FOUND, UNDERPAID, NO_TRANSFER, FAILED_TX, NOT_FINAL
\`\`\`

Runs on Node 20+ (Node 18 for EVM-only use without receipts), Cloudflare Workers, Deno, Bun and modern browsers. Every chain, token address and default is listed in the [chain directory](/chains).

## 2. Hosted API

\`\`\`bash
# get a key (100 free verifications per month)
curl -X POST ${API}/v1/keys

# verify
curl -X POST ${API}/v1/verify \\
  -H "authorization: Bearer poc_…" -H "content-type: application/json" \\
  -d '{"chain":"base","tx":"0x…","to":"0xYourAddress","min_amount":"19"}'
\`\`\`

The response is the library result plus \`billed\`, \`usage\` and \`request_id\`. Bad input and upstream RPC failures are never billed. Add \`"order_id"\` to also get a [signed receipt](/docs/receipts).

## 3. Make fulfillment idempotent

The chain proves a transfer happened. It cannot know which of your orders it was for, so the same transaction must never pay for two orders. You have two complementary guards:

- **Hosted API:** send \`"claim": true\` with your \`order_id\`. The API keeps an atomic ledger per account: a reused transaction returns HTTP 409 \`ALREADY_CLAIMED\` with the original order and its receipt, unbilled. See [double-claim protection](/docs/api#double-claim-protection).
- **Your database:** a unique constraint on \`(chain, tx)\` before you mark an order paid. This is required when you use the library alone, and still a good second line of defence with the hosted API. See [idempotent fulfillment](/docs/idempotent-order-fulfillment).

\`\`\`bash
curl -X POST ${API}/v1/verify \\
  -H "authorization: Bearer poc_…" -H "content-type: application/json" \\
  -d '{"chain":"base","tx":"0x…","to":"0xYourAddress","min_amount":"19","order_id":"1042","claim":true}'
\`\`\`

## Next steps

- [API reference](/docs/api): every field, error code and limit
- [Signed receipts](/docs/receipts): keep a verifiable record next to each order
- [Webhooks & watches](/docs/webhooks) and [Hosted checkout](/docs/checkout): let PaidOnChain follow the payment for you
- [Playground](/playground): try a verification in your browser
- [Security & limits](/docs/security): what PaidOnChain does and does not guarantee
` },

{ path: "/docs/api", title: "API reference", desc: "PaidOnChain hosted API: /v1/verify request and response schemas, optional order_id receipts, error codes, limits and versioning.", body: `
# API reference

Base URL: \`${API}\`. All requests and responses are JSON. CORS is open (\`*\`), so you can call the API from a browser, but **never ship your API key to a browser**: verify from your backend.

## Authentication

Send your key as a bearer token: \`authorization: Bearer poc_…\`. Create a key with \`POST /v1/keys\` (no sign-up). Keys are shown once; only their SHA-256 hash is stored.

## POST /v1/verify

Verify that a transaction paid at least \`min_amount\` of \`token\` to \`to\`.

| Field | Type | Required | Notes |
|---|---|---|---|
| \`chain\` | string | no | any key from [the chain directory](/chains), e.g. \`base\` (default), \`ethereum\`, \`solana\`, \`tron\`, \`bitcoin\`, \`monero\`, \`base-sepolia\` |
| \`token\` | string | no | \`USDC\` (default; BTC on Bitcoin, XMR on Monero), \`USDT\`, \`EURC\`, \`DAI\`, \`native\`, or a contract/mint address |
| \`allow_bridged\` | boolean | no | accept bridged/pegged tokens (e.g. Binance-Peg USDT, USDC.e). Default \`false\` |
| \`decimals\` | integer | no | required only for custom token addresses |
| \`tx\` | string | yes | transaction hash (EVM: \`0x\` + 64 hex), Solana signature, or Tron/Bitcoin/Monero txid |
| \`tx_key\` | string | Monero | the payer's transaction key (64 hex characters, or a multiple of 64). Monero needs \`tx_key\` or \`tx_proof\`; see [Monero](/docs/monero) |
| \`tx_proof\` | string | Monero | instead of \`tx_key\`: an \`OutProofV2…\` string from the payer's wallet, with \`proof_message\` if it was made with a message |
| \`view_key\` | - | never | refused with \`VIEW_KEY_NOT_ACCEPTED\`: the hosted API does not take Monero view keys |
| \`to\` | string | yes | your receiving address |
| \`min_amount\` | string | yes | decimal amount in the token's units, up to its decimals, e.g. \`"19.5"\` (\`minAmount\` also accepted) |
| \`min_confirmations\` | integer | no | default per chain (3 on Base/Arbitrum, 12 on Ethereum; see [chains](/docs/chains)); values outside 1-64 are clamped |
| \`finality\` | string | no | \`latest\` (default), \`safe\` or \`finalized\`: also require the block to be at or below the chain's tagged block |
| \`order_id\` | string | no | 1-128 printable ASCII characters. When present, the response includes a signed receipt |
| \`claim\` | boolean | no | \`true\` reserves this \`(chain, tx)\` for \`order_id\` once it is paid; see [double-claim protection](#double-claim-protection). Requires \`order_id\` |
| \`receipt_version\` | 1 or 2 | no | Default 2 (chained, with audit fields). \`1\` returns the version 1 receipt that \`paidonchain\` 0.4.0 and older can check; it isn't added to the journal |
| \`request_digest\` | string | no | SHA-256 (64 lowercase hex) of the request this payment buys. Written into the receipt, so it proves which request was paid for |

### Response (HTTP 200)

A verification that ran always returns HTTP 200, whether or not the payment is valid. Check \`ok\`.

\`\`\`json
{
  "ok": true,
  "paid": "19",
  "overpaid": false,
  "from": "0x1111…",
  "senders": ["0x1111…"],
  "confirmations": 12,
  "blockNumber": 23000000,
  "tx": "0xab…",
  "chain": "base",
  "billed": "free",
  "usage": { "month": "2026-12", "free_used": 1, "free_limit": 100, "credits": 0, "total_verifications": 1 },
  "request_id": "req_3f2a…"
}
\`\`\`

When \`ok\` is \`false\`, \`code\` and \`reason\` explain why:

| code | Meaning | What to do |
|---|---|---|
| \`NOT_FOUND\` | no receipt for this tx on this chain (yet) | retry in a few seconds; check the chain |
| \`PENDING\` | fewer confirmations than requested | retry later |
| \`NOT_FINAL\` | block not yet \`safe\`/\`finalized\` (only with \`finality\`) | retry later |
| \`PROOF_MISMATCH\` | Monero: the key or proof does not belong to this transaction, address and message | ask the payer for the right one |
| \`TIME_LOCKED\` | Monero: the transaction sets \`unlock_time\`, so you could not spend it yet | do not fulfil |
| \`FAILED_TX\` | the transaction reverted | not a payment |
| \`NO_TRANSFER\` | no transfer of the requested token (from its issuer's contract) to \`to\` in this tx | not a payment to you (fake tokens land here) |
| \`UNDERPAID\` | transfers to \`to\` sum to less than \`min_amount\`; \`paid\` shows the amount | ask for the difference or refund manually |

### With order_id: signed receipt

\`\`\`json
{
  "ok": true, "paid": "19", "…": "…",
  "order_id": "1042",
  "receipt": {
    "v": 1, "alg": "EdDSA", "kid": "poc-2026-12-v2",
    "payload": { "iss": "…", "chain": "base", "tx": "0xab…", "to": "0x22…", "min_amount": "19", "order_id": "1042",
                 "ok": true, "code": null, "paid": "19", "confirmations": 12, "block_number": 23000000,
                 "checked_at": "2026-12-14T21:00:00.000Z", "kid": "poc-2026-12-v2", "v": 1 },
    "sig": "base64url…"
  }
}
\`\`\`

Receipts are issued for failed checks too (\`ok: false\` with a \`code\`), so you can prove what the verifier answered. If the server has no signing key configured, the response contains \`"receipt": null\` and \`"receipt_error": "SIGNING_DISABLED"\`; check \`GET /v1/health\` → \`receipts.enabled\`. If signing fails unexpectedly, you get \`"receipt_error": "SIGNING_ERROR"\`; the verification result itself is still valid and billed normally. See [Signed receipts](/docs/receipts).

## Double-claim protection

A buyer can paste the same transaction into two orders. Pass \`"claim": true\` with an \`order_id\` and the API keeps an atomic ledger per API key: a paid \`(chain, tx)\` belongs to exactly one \`order_id\`.

\`\`\`bash
curl -X POST https://paidonchain.dev/v1/verify \\
  -H "authorization: Bearer poc_…" -H "content-type: application/json" \\
  -d '{"chain":"base","tx":"0x…","to":"0xYou","min_amount":"19","order_id":"1042","claim":true}'
\`\`\`

| Situation | Response | Billed |
|---|---|---|
| First successful verification | HTTP 200, \`"claim": { "status": "new", "claimed_at": "…" }\` | yes |
| Same \`order_id\` again (retries, webhooks) | HTTP 200 with the stored result and receipt, \`"claim": { "status": "existing" }\` | no |
| Different \`order_id\` | HTTP 409 \`ALREADY_CLAIMED\` with the original \`order_id\`, \`claimed_at\` and signed \`receipt\` | no |
| Not paid (\`UNDERPAID\`, \`PENDING\`, …) | the normal result; nothing is claimed, so the buyer can retry | yes |

- Claimed transactions are answered from the ledger without calling an RPC.
- Concurrent requests for the same transaction cannot both win: the claim is a single atomic step.
- Claims are per API key. Two merchants with different keys never see each other's claims.
- Hex transaction ids are matched case-insensitively; Solana signatures exactly.
- To undo a claim (a refund, a test), call \`POST /v1/claims/release\`.
- Status: beta, included with every key while it is in beta. Your own database constraint is still a good second line of defence (see [idempotent fulfillment](/docs/idempotent-order-fulfillment)).

## Errors (HTTP 4xx/5xx)

Errors have the shape \`{ "ok": false, "code": "…", "error": "…", "request_id": "…" }\`. None of these are billed.

| HTTP | code | When |
|---|---|---|
| 400 | \`BAD_REQUEST\` | body is not a JSON object |
| 400 | \`BAD_TX\`, \`BAD_TO\`, \`BAD_AMOUNT\`, \`BAD_CHAIN\`, \`BAD_TOKEN\`, \`BAD_DECIMALS\`, \`BAD_FINALITY\`, \`BAD_CONFIRMATIONS\`, \`BAD_ORDER_ID\`, \`UNSUPPORTED\` | invalid field |
| 400 | \`BAD_CLAIM\` | \`claim\` is not a boolean, or \`claim: true\` without \`order_id\` |
| 400 | \`BRIDGED_TOKEN\` | the token is a bridged/pegged representation; pass \`allow_bridged: true\` to accept it |
| 400 | \`PROOF_REQUIRED\` | Monero: send exactly one of \`tx_key\` or \`tx_proof\` |
| 400 | \`BAD_TX_KEY\`, \`BAD_TX_PROOF\` | Monero: the key or proof is malformed |
| 400 | \`VIEW_KEY_NOT_ACCEPTED\` | the request contained a Monero view key; the hosted API never accepts one |
| 400 | \`UNSUPPORTED_TX\` | Monero: a transaction format the verifier does not know; neither accepted nor rejected |
| 401 | \`UNAUTHORIZED\` | missing or unknown API key |
| 400-503 | \`PAYMENT_REQUIRED\`, \`BAD_PAYMENT\`, \`PAYMENT_FAILED\`, \`PAYMENT_REUSED\`, \`PAYMENT_IN_PROGRESS\`, \`SETTLEMENT_PENDING\`, \`X402_UNAVAILABLE\`, \`X402_LIMIT_REACHED\` | \`POST /v1/verify\` without an API key: see [pay per call with x402](/docs/smart-accounts-x402#pay-per-call-with-x402) |
| 402 | \`QUOTA_EXCEEDED\` | free allowance used and no credits left |
| 400 | \`BAD_URL\`, \`BAD_EVENTS\`, \`BAD_UNTIL\`, \`BAD_EXPIRES\`, \`BAD_CURSOR\` | [webhooks and watches](/docs/webhooks) input (\`BAD_CURSOR\`: \`after\` / \`Last-Event-ID\` is not an event seq) |
| 429 | \`LIMIT_REACHED\` | \`GET /v1/stream\`: too many open streams for the plan |
| 400-503 | \`BAD_MATCH\`, \`BAD_RPC\`, \`BAD_STATUS\`, \`BAD_ADDRESS_ID\`, \`RPC_REQUIRED\`, \`ADDRESSES_UNAVAILABLE\` | [address watching](/docs/address-watching#endpoints) |
| 403 | \`LIMIT_REACHED\` | plan limit for endpoints or active watches |
| 404 | \`NOT_FOUND\` | unknown route |
| 405 | \`METHOD_NOT_ALLOWED\` | wrong HTTP method for a claims route |
| 409 | \`TX_USED\` | \`/v1/credits\`: this transaction was already redeemed |
| 409 | \`ALREADY_CLAIMED\` | \`claim: true\`: the transaction belongs to another \`order_id\` (the response includes it and its receipt) |
| 413 | \`BODY_TOO_LARGE\` | body over 16 KB |
| 429 | \`RATE_LIMITED\` | more than 3 keys created from one network in a day, or more than 20 unpaid x402 attempts in 10 minutes |
| 502 | \`RPC_HTTP\`, \`RPC_ERROR\`, \`RPC_TIMEOUT\`, \`RPC_BAD_RESPONSE\` | the upstream RPC failed; retry with backoff |
| 400-503 | \`BAD_TITLE\`, \`BAD_OPTIONS\`, \`BAD_STATE\`, \`CHECKOUTS_UNAVAILABLE\`, \`CHECKOUT_UNAVAILABLE\` and others | [hosted checkout](/docs/checkout#endpoints) |
| 501 / 503 | \`WEBHOOKS_UNAVAILABLE\` | webhooks need the Durable Object binding and a signing key; 503: retry |
| 501 | \`CLAIMS_UNAVAILABLE\` | this deployment has no claims ledger (self-hosted without the Durable Object binding) |
| 503 | \`CLAIMS_UNAVAILABLE\` | the claims ledger did not answer; retry |
| 400-503 | \`BILLING_NOT_OPEN\`, \`BAD_PLAN\`, \`ALREADY_SUBSCRIBED\`, \`BILLING_MISCONFIGURED\`, \`BAD_ACCOUNT\`, \`BAD_PERIOD\` | [plans and billing](/docs/plans-billing#endpoints) |
| 400 | \`BAD_PAYER\`, \`BAD_UNIT\`, \`BAD_PAY_TO\`, \`BAD_IDEMPOTENCY_KEY\`, \`BAD_LIMIT\`, \`BAD_LABEL\` | meters: invalid payer id (1-128 of \`A-Za-z0-9._:@-\`), unit (USD or EUR), pay-to address, idempotency key, token limit or label |
| 400 / 401 | \`SPEND_TOKEN_REQUIRED\`, \`BAD_SPEND_TOKEN\` | \`POST /v1/meters/debit\` without a spend token / an unknown or malformed one |
| 402 | \`INSUFFICIENT_BALANCE\` | the payer's balance is below \`amount\`; \`top_up\` lists where to pay and how much is needed |
| 403 | \`OVER_TOKEN_LIMIT\`, \`TOKEN_REVOKED\`, \`TOKEN_EXPIRED\`, \`TOKEN_PAYER_MISMATCH\` | spend token limits, revocation, expiry, or a token used for another payer |
| 409 | \`IDEMPOTENCY_CONFLICT\` | the \`idempotency_key\` was already used for a different debit |
| 501 / 503 | \`METERS_UNAVAILABLE\` | meters are not enabled on this deployment / not reachable (retry) |
| 400-503 | \`BAD_CURRENCY\`, \`BAD_RATE\`, \`BAD_FORMAT\`, \`PLAN_REQUIRED\`, \`RECONCILIATION_UNAVAILABLE\` | [reconciliation and exports](/docs/reconciliation#endpoints) |
| 400 | \`BAD_BATCH\` | \`POST /v1/verify/batch\`: \`items\` is not an array of 1-100 objects of at most 16 KB (see [batches](/docs/smart-accounts-x402#batch-verification)) |
| 400 / 200 | \`BAD_REQUIREMENTS\`, \`BAD_SETTLEMENT\`, \`UNSUPPORTED_SCHEME\`, \`UNSUPPORTED_NETWORK\`, \`SETTLEMENT_FAILED\`, \`NETWORK_MISMATCH\`, \`RECIPIENT_MISMATCH\`, \`PAYER_MISMATCH\` | \`POST /v1/x402/verify\` (see [x402](/docs/smart-accounts-x402#x402)) |
| 400 | \`BAD_RECEIPT_VERSION\` | \`receipt_version\` is not 1 or 2 |
| 400 | \`BAD_REQUEST_DIGEST\` | \`request_digest\` is not 64 lowercase hex characters |
| 400 | \`BAD_FULFILL_AT\` | \`fulfill_at\` is not \`confirmed\` or \`finalized\` (watches, checkouts) |
| 400 / 413 / 501 / 503 | \`BAD_PERIOD\`, \`TOO_LARGE\`, \`JOURNAL_UNAVAILABLE\` | statements: the period is not \`YYYY-MM\` or is in the future / more than 5,000 receipts in the month / the journal is not enabled or not reachable (retry) |
| 400 / 503 | \`CONFIRM_REQUIRED\`, \`DELETE_FAILED\` | \`DELETE /v1/account\` without the confirmation body / deletion did not complete (retry) |
| 503 | \`BILLING_UNAVAILABLE\` | usage could not be read or updated; nothing was billed, retry |
| 500 | \`INTERNAL\` | unexpected error; please report the \`request_id\` |

## Other endpoints

| Method & path | Auth | Purpose |
|---|---|---|
| \`GET /v1/health\` | no | status, supported chains, receipt signing status and key id |
| \`GET /v1/chains\` | no | every chain and token with addresses, decimals, defaults and status |
| \`POST /v1/keys\` | no | create an API key (3 per network per day) |
| \`GET /v1/usage\` | key | this month's usage and credits |
| \`GET /v1/account\` | key | plan, limits, usage and billed verifications per day (last 30 days) |
| \`GET /v1/billing\`, \`POST /v1/billing/upgrade\`, \`POST /v1/billing/cancel\` | key | plan, renewals and upgrades: see [Plans & billing](/docs/plans-billing) |
| \`DELETE /v1/account\` | key | \`{ "confirm": "DELETE" }\`: delete everything the account stored (claims, watches, events, webhooks, checkouts, usage, plan) and the key. Stops plan renewals first. Irreversible; unused credits are lost |
| \`POST /v1/keys/rotate\` | key | replace your key; the old one stops working within about a minute, and usage, claims, webhooks and checkouts stay with the account |
| \`POST /v1/credits\` | key | redeem a USDC payment to the treasury for credits (see [Pricing](/pricing)) |
| \`GET /v1/payment-uri?to=…&amount=…&chain=…&token=…\` | key | wallet link: EIP-681 (EVM), Solana Pay, BIP-21 (Bitcoin), \`monero:\` URI |
| \`POST /v1/meter-settings\` | key | where payers top up: \`pay_to\` per chain, \`tokens\`, \`min_topup\` ([prepaid meters](/docs/agents-pay-per-request#prepaid-meters)) |
| \`POST /v1/meters/{payer}/topups\` | key | verify a stablecoin transfer to you and credit it to the payer (one verification; claims the tx) |
| \`POST /v1/meters/{payer}/debit\` | key | debit \`amount\` with an \`idempotency_key\`; 402 \`INSUFFICIENT_BALANCE\` with top-up options |
| \`POST /v1/meters/debit\` | key + spend token | debit the payer a \`spend_token\` names, within its limits |
| \`GET /v1/meters\`, \`GET /v1/meters/{payer}\` | key | balances, entries (top-ups, debits, reversals) and tokens |
| \`POST\`/\`GET /v1/meters/{payer}/tokens\`, \`POST …/tokens/{id}/revoke\` | key | create (shown once), list and revoke spend tokens |
| \`GET /v1/journal?after=…&limit=…\` | key | your receipts in order, each with \`seq\` and its hash ([journal](/docs/receipts#journal-and-statements)) |
| \`GET /v1/statements/YYYY-MM\` | key | signed statement for a month; \`?receipts=1\` also returns its receipts ([statements](/docs/receipts#journal-and-statements)) |
| \`GET /v1/claims?chain=…&tx=…\` | key | is this transaction claimed, and by which \`order_id\` |
| \`GET /v1/claims?limit=50&before=…\` | key | your most recent claims, newest first (\`before\`: ISO time for paging) |
| \`POST /v1/claims/release\` | key | \`{ "chain", "tx" }\`: remove a claim (refunds, tests) |
| \`/v1/checkouts\`, \`/pay/{id}\` | key / public | hosted, non-custodial checkout: see [Hosted checkout](/docs/checkout) |
| \`/v1/webhooks\`, \`/v1/events\`, \`/v1/watches\` | key | signed webhooks and the confirmation watcher: see [Webhooks & watches](/docs/webhooks) |
| \`GET /v1/reconciliation\`, \`GET /v1/exports\` | key | month close and CSV exports (Xero, QuickBooks, Fiken on Business): see [Reconciliation](/docs/reconciliation) |
| \`POST /v1/verify/batch\` | key | up to 100 verifications in one request, billed per item: see [batches](/docs/smart-accounts-x402#batch-verification) |
| \`POST /v1/x402/verify\` | key | check an x402 settlement on-chain: see [x402](/docs/smart-accounts-x402#x402) |
| \`/v1/addresses\`, \`/v1/transfers\`, \`/v1/address-settings\` | key | watch your own receiving addresses; transfers are matched to checkouts and meters: see [Address watching](/docs/address-watching) |
| \`GET /v1/events?after=<seq>\`, \`GET /v1/stream\` | key | ordered event cursor and server-sent events stream: see [ordered events](/docs/webhooks#ordered-events-cursor-and-live-stream) |
| \`GET /.well-known/paidonchain-keys.json\` | no | public keys (JWKS) for verifying receipts |
| \`GET /.well-known/x402\` | no | what can be [paid per call with x402](/docs/smart-accounts-x402#pay-per-call-with-x402), and the price (404 where x402 is off) |

## Limits

- **Monthly quota:** 100 free verifications per account per month, then prepaid credits. Watches and checkout submissions count as one verification each.
- **Free plan limits:** 3 webhook endpoints, 25 active watches, 25 open checkouts, the latest 500 events. See them live in the [console](/console) or via \`GET /v1/account\`.
- **Key creation:** 3 keys per network per day.
- **Request size:** 16 KB.
- **No per-second rate limit is enforced today.** Please stay under about 5 requests per second per key; bursts can hit limits of the public RPCs behind the API and return \`RPC_*\` errors (not billed).

## Versioning

The API is versioned in the path (\`/v1\`). Within \`v1\`, changes are additive only: new optional request fields and new response fields. Every response carries \`x-paidonchain-api-version\` (currently a date) and \`x-request-id\`. Ignore unknown response fields.
` },

{ path: "/docs/receipts", title: "Signed receipts", desc: "Optional Ed25519-signed verification receipts bound to (chain, tx, order_id, result, time): format, key discovery, verification and key rotation.", body: `
# Signed receipts

Pass an \`order_id\` to \`/v1/verify\` and the response also contains a **receipt**: a signed statement of what the verifier answered for that \`(chain, tx, order_id)\` at a given time. Store it next to the order. Anyone with the issuer's public key can check it later, offline, without calling the API.

> [!WARNING]
> A receipt is evidence, not a lock. It records what was answered. It does **not** stop the same transaction being claimed for a second order. Your app must still refuse a tx it has already accepted ([idempotent fulfillment](/docs/idempotent-order-fulfillment)).

Signed receipts were proposed by Giovanny Amador (Nirium) in [#1](https://github.com/orja12/paidonchain/issues/1).

## What it's good for

- **Audits and disputes:** "on 2026-12-14 at 21:00 UTC, the verifier confirmed tx 0xab… paid 19 USDC to us for order 1042."
- **Spotting double claims:** a second order presenting a receipt for the same \`tx\` is easy to detect.
- **Handing proof to another system** (accounting, support tools) without sharing an API key.

## Format (version 2)

Receipts issued by the hosted API are version 2. Each one also carries \`seq\` and \`prev\`: the account's receipts form a hash chain, so a missing, reordered or edited receipt shows up when the journal is checked (see [Journal and statements](#journal-and-statements)).

\`\`\`json
{
  "v": 2,
  "alg": "EdDSA",
  "kid": "poc-2026-12-v2",
  "payload": {
    "iss": "https://paidonchain.dev",
    "account": "a1b2c3d4e5f6",
    "seq": 42,
    "prev": "9f2c…64 hex",
    "chain": "base",
    "tx": "0xab…",
    "to": "0x22…",
    "min_amount": "19",
    "order_id": "1042",
    "token": "USDC",
    "token_address": "0x833589fcd6edb6e08f4c7c32d4f71b54bda02913",
    "decimals": 6,
    "ok": true,
    "code": null,
    "paid": "19",
    "from": "0x11…",
    "senders": "0x11…",
    "confirmations": 12,
    "block_number": 23000000,
    "slot": null,
    "block_hash": "0x5d…",
    "block_time": "2026-12-14T20:59:47.000Z",
    "log_index": 3,
    "finality": "confirmed",
    "request_digest": null,
    "checked_at": "2026-12-14T21:00:00.000Z",
    "kid": "poc-2026-12-v2",
    "v": 2
  },
  "sig": "base64url Ed25519 signature"
}
\`\`\`

The payload is flat: only strings, booleans, safe integers and \`null\`. \`kid\` and \`v\` appear inside the signed payload too, so they can't be swapped. \`tx\`, \`to\` and EVM addresses are lowercase. \`senders\` is a comma-separated list. Fields the chain doesn't provide are \`null\` (Solana has \`slot\` instead of \`block_number\` and no block hash; Tron has no block hash in its receipts). \`finality\` says whether the payment was already final when the receipt was signed; later changes arrive as [\`payment.finalized\` or \`payment.reverted\`](/docs/webhooks#finality). \`request_digest\` is set when you pass one to \`/v1/verify\` (the SHA-256 of the request a payment buys, for pay-per-request APIs).

Version 1 receipts (no \`seq\`, \`prev\` or audit fields) are still accepted by \`checkVerifyReceipt\`. Checking version 2 receipts needs \`paidonchain\` 0.5.0 or newer; until you upgrade, send \`"receipt_version": 1\` to \`/v1/verify\` to get version 1 receipts. A deployment without the account journal issues version 2 receipts with \`seq\` and \`prev\` set to \`null\`.

### What exactly is signed

The signature is Ed25519 over these bytes:

\`\`\`text
UTF-8( "paidonchain-receipt-v2\n" + canonical_json(payload) )      version 2
UTF-8( "paidonchain-receipt-v1\n" + canonical_json(payload) )      version 1
\`\`\`

\`canonical_json\` sorts keys by code point and uses no whitespace, with standard JSON string escaping. The fixed prefix, different for each version, makes sure a PaidOnChain signature can never be reused as a signature over some other kind of message, or over the other version.

## Public keys

Keys are published as a standard JWKS at:

\`\`\`text
GET ${API}/.well-known/paidonchain-keys.json
\`\`\`

\`\`\`json
{ "issuer": "${API}",
  "keys": [ { "kty": "OKP", "crv": "Ed25519", "x": "…", "kid": "poc-2026-12-v2", "alg": "EdDSA", "use": "sig", "status": "active" } ] }
\`\`\`

Fetch it once and pin it in your config; you don't need to fetch it on every check. Retired keys stay listed (\`"status": "retired"\`) so old receipts remain verifiable. One exception: the first key, \`poc-2026-12\`, was replaced in a routine rotation in December 2026 and is not on the list; to check a receipt signed with it, use the copy of the public key you saved. Self-hosted deployments publish their own keys at the same path.

> [!NOTE]
> Hosted signing is live. The active key id is \`poc-2026-12-v2\`, and \`GET /v1/health\` shows \`"receipts": { "enabled": true, "kid": "poc-2026-12-v2" }\`. A self-hosted deployment without a key returns \`"receipt": null, "receipt_error": "SIGNING_DISABLED"\`.

## Verify a receipt (library)

\`\`\`js
import { checkVerifyReceipt } from "paidonchain";

const jwks = await (await fetch("${API}/.well-known/paidonchain-keys.json")).json(); // or pinned config

const res = await checkVerifyReceipt(order.receipt, {
  keys: jwks,
  orderId: order.id,      // must match exactly
  tx: order.txHash,       // optional extra bindings
  to: PAY_TO,
  requireOk: true,        // only accept successful verifications
  maxAgeSeconds: 3600,    // optional freshness window
});
if (!res.valid) throw new Error("receipt rejected: " + res.reason);
\`\`\`

\`checkVerifyReceipt\` never throws for a bad receipt. It returns \`{ valid: false, reason }\` with one of: \`MALFORMED\`, \`UNSUPPORTED_VERSION\`, \`UNSUPPORTED_ALG\`, \`KID_MISMATCH\`, \`NO_KEYS\`, \`UNKNOWN_KID\`, \`BAD_SIGNATURE\`, \`ORDER_MISMATCH\`, \`TX_MISMATCH\`, \`CHAIN_MISMATCH\`, \`TO_MISMATCH\`, \`NOT_OK\`, \`FUTURE_DATED\`, \`EXPIRED\`.

## Journal and statements

Check a month without writing code: drop the \`GET /v1/statements/YYYY-MM?receipts=1\` response into the [playground's statement & receipt-chain verifier](/playground#audit). It runs in your browser and shows the first receipt where the chain breaks.

Every receipt your account is issued (verifications with an \`order_id\`, watches, checkouts) is kept in order in your **journal**: \`seq\` counts up from 1 and \`prev\` is the hash of the receipt before it. A receipt's hash is SHA-256 over its signing bytes, a newline and its \`sig\` (\`receiptHash()\` in the library).

\`\`\`bash
curl "https://paidonchain.dev/v1/journal?after=0&limit=100" -H "authorization: Bearer poc_…"
curl "https://paidonchain.dev/v1/statements/2027-01?receipts=1" -H "authorization: Bearer poc_…"
\`\`\`

A **statement** is a signed summary of one calendar month (UTC): how many receipts, the first and last \`seq\`, \`prev\` (the hash just before the month), \`head\` (the hash of its last receipt) and a Merkle root over the receipts' hashes. \`complete\` is \`false\` while the month is still running. Give your accountant the statement and the month's receipts; they check everything offline:

\`\`\`js
import { checkStatement, verifyReceiptChain } from "paidonchain";

const res = await checkStatement(statement, { keys: jwks, receipts });   // signature, count, seq range, unbroken chain, Merkle root
if (!res.valid) throw new Error("statement rejected: " + res.reason);

const run = await verifyReceiptChain(receipts, { keys: jwks });          // just the chain: { valid, count, first_seq, last_seq, head }
\`\`\`

\`checkStatement\` adds these reasons to the ones above: \`COUNT_MISMATCH\`, \`RANGE_MISMATCH\`, \`HEAD_MISMATCH\`, \`ROOT_MISMATCH\`, and from the chain check \`NOT_CHAINED\`, \`SEQ_GAP\`, \`PREV_MISMATCH\`. The Merkle tree follows RFC 6962: each leaf is SHA-256 of \`0x00\` and the receipt hash, each node SHA-256 of \`0x01\` and its two children, and an odd node is carried up unchanged.

Journal entries are kept for 400 days. Export your statements and receipts monthly if you need them longer; a statement stays verifiable with the receipts you exported.

You can also verify receipts in the browser: [Playground → Receipt verifier](/playground#receipt) uses the published keys automatically, or checks fully offline with a key you paste.

## Key rotation

1. Generate a new key and give it a new \`kid\` (see [Self-hosting](/docs/self-hosting#signing-key)).
2. Add the **old public key** to \`RECEIPT_PUBLIC_KEYS\` with \`"status": "retired"\`, so it stays published.
3. Replace the \`RECEIPT_SIGNING_JWK\` secret with the new private key.
4. New receipts use the new \`kid\`; old receipts keep verifying against the retired key.

If a private key leaks, remove its public key from the published list (receipts signed with it should no longer be trusted) and rotate immediately.

## Design notes

- **Why Ed25519:** small keys and signatures, deterministic, and available in Web Crypto on Workers, Node 20+, Deno, Bun and current browsers, so verification needs no dependencies.
- **Why the receipt includes failures:** an \`UNDERPAID\` receipt is as useful in a dispute as an \`ok\` one.
- **Receipts don't block reuse on their own:** a receipt proves what was verified. To stop one transaction paying for two orders, send \`claim: true\` (hosted API, [double-claim protection](/docs/api#double-claim-protection)), which uses a strongly consistent Durable Object ledger, or keep a unique \`(chain, tx)\` constraint in your own database. Doing both is the most robust.
` },
WEBHOOKS_DOC,
WATCHING_DOC,
PATTERNS_DOC,
RECONCILE_DOC,
CHECKOUT_DOC,
...ADOPTION_DOCS,
];
