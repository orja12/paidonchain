// Docs: hosted checkout, embeddable button and renewals.
export const CHECKOUT_DOC = { path: "/docs/checkout", title: "Hosted checkout", desc: "Non-custodial hosted payment pages: create a checkout, share the link or embed a button, get signed webhooks and a printable receipt; renewal links for subscriptions.", body: `
# Hosted checkout

A hosted, **non-custodial** payment page for one order, invoice or subscription period. Buyers pay **your own addresses** directly; PaidOnChain verifies the payment on chain, claims the transaction for this checkout only, sends [signed webhooks](/docs/webhooks) and shows a printable receipt. Status: beta, included with every hosted key. Try it without code in the [checkout builder](/checkout/builder).

## Create a checkout

\`\`\`bash
curl -X POST https://paidonchain.dev/v1/checkouts \\
  -H "authorization: Bearer poc_…" -H "content-type: application/json" \\
  -d '{
    "title": "Pro plan, 1 month",
    "amount": "29",
    "options": [
      { "chain": "base", "token": "USDC", "to": "0xYourAddress" },
      { "chain": "tron", "token": "USDT", "to": "TYourTronAddress" },
      { "chain": "solana", "token": "USDC", "to": "YourSolanaWallet" }
    ],
    "order_id": "inv-1042",
    "success_url": "https://example.com/thanks",
    "expires_in": 86400
  }'
\`\`\`

The response contains \`checkout.url\` (\`/pay/chk_…\`). Send it to the buyer, or embed a button:

\`\`\`html
<script src="https://paidonchain.dev/widget.js" data-checkout="chk_…" async></script>
\`\`\`

The button opens the payment page in a new window: no iframe, cookies or tracking, and it works under strict Content Security Policies.

| Field | Notes |
|---|---|
| \`title\` | required, up to 120 characters; \`description\` up to 500 |
| \`amount\` | decimal string in the token's units (USD for stablecoins, BTC for Bitcoin) |
| \`options\` | 1-8 \`{ chain, token, to, allow_bridged? }\`: networks the buyer can choose from, each with your receiving address |
| \`order_id\` | used for the claim and the signed receipt (defaults to the checkout id) |
| \`success_url\`, \`cancel_url\` | https links shown after payment / as a cancel button |
| \`expires_in\` | 300-604800 seconds (default 3600) |
| \`until\` | \`confirmed\` (default) or \`finalized\` |
| \`fulfill_at\` | \`confirmed\` (default) or \`finalized\`: with \`finalized\`, the checkout stays \`pending\` until the payment is final, then \`checkout.paid\` fires ([finality](/docs/webhooks#finality)) |
| \`unique_amount\` | default \`true\`: adds 1-999 tiny units (under $0.001 for stablecoins) so the page can detect the payment automatically |
| \`renew_every_days\`, \`renew_notice_days\` | subscriptions: see [renewals](#renewals) |
| \`customer_ref\`, \`metadata\` | your references, returned in webhooks (metadata up to 1 KB) |

## What the buyer sees

- Amount, network choice, your address, a QR code and an **Open in wallet** link (EIP-681 on EVM chains, Solana Pay, BIP-21 for Bitcoin; Tron has no standard link, so the address is shown).
- **Automatic detection** on EVM chains and Tron: the page looks for a transfer of the exact amount to your address and submits it. On Solana and Bitcoin, and for native coins, the buyer pastes the transaction id.
- A countdown, then the confirmation status, a **Continue** button (\`success_url\`) and a link to the **receipt**.

## After payment

- \`checkout.paid\` is sent to your webhooks with the checkout, the verification result and the signed receipt. The underlying \`payment.*\` events are sent too.
- The transaction is claimed for this checkout: it cannot pay for another checkout or \`claim: true\` verification under your key.
- The receipt page (\`/pay/chk_…/receipt\`) is printable (or save as PDF), shows the transaction with an explorer link, checks the Ed25519 signature in the browser and offers the signed JSON as a download.

Each submitted transaction costs **one verification** from your plan. A checkout accepts at most 10 submissions, so a public page cannot run up your usage.

## Renewals

For non-custodial subscriptions, set \`renew_every_days\` (and optionally \`renew_notice_days\`, default 3). When a checkout is paid, PaidOnChain creates the next checkout \`renew_every_days - renew_notice_days\` days later and sends \`checkout.renewal_due\` with its \`url\`, \`due_at\` and your \`customer_ref\`. Email or message that link to your customer: nothing is charged automatically, so there are no stored payment authorizations to manage. Stop future renewals with \`POST /v1/checkouts/{id}/stop-renewal\`.

## Endpoints

| Method & path | Auth | Purpose |
|---|---|---|
| \`POST /v1/checkouts\` | key | create a checkout |
| \`GET /v1/checkouts?status=\` | key | list checkouts (\`open\`, \`pending\`, \`paid\`, \`expired\`, \`cancelled\`) |
| \`GET /v1/checkouts/{id}\` | key | one checkout, including \`order_id\`, \`metadata\` and the verification result |
| \`POST /v1/checkouts/{id}/cancel\` | key | cancel an open checkout |
| \`POST /v1/checkouts/{id}/stop-renewal\` | key | stop renewals of a paid checkout |
| \`GET /pay/{id}\` | public | the payment page |
| \`GET /pay/{id}/data\` | public | what the payment page shows (no order id, metadata or customer reference) |
| \`POST /pay/{id}/submit\` | public | \`{ option, tx }\`: submit a transaction |
| \`GET /pay/{id}/receipt\` | public | printable receipt |

Errors: \`BAD_TITLE\`, \`BAD_DESCRIPTION\`, \`BAD_AMOUNT\`, \`BAD_OPTIONS\`, \`BAD_CHAIN\`, \`BAD_TOKEN\`, \`BAD_TO\`, \`BAD_URL\`, \`BAD_ORDER_ID\`, \`BAD_CUSTOMER_REF\`, \`BAD_EXPIRES\`, \`BAD_UNTIL\`, \`BAD_RENEWAL\`, \`BAD_METADATA\`, \`BRIDGED_TOKEN\` (400), \`LIMIT_REACHED\` (403), \`NOT_FOUND\` (404), \`BAD_STATE\` (409), \`CHECKOUTS_UNAVAILABLE\` (501/503). Public submit: \`BAD_OPTION\`, \`BAD_TX\` (400), \`CHECKOUT_UNAVAILABLE\` (402/503: the merchant's plan has no verifications left, or retry), \`PENDING\`, \`ALREADY_CLAIMED\` (409), \`EXPIRED\` (410), \`TOO_MANY_ATTEMPTS\` (429).

## Limits

Free plan: 25 open checkouts at a time. Checkout data is kept in your account's storage; payment pages and receipts stay reachable as long as the checkout exists.
` };
