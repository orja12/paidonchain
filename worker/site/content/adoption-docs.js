// Recipes: pay-per-request agents (HTTP 402), bot paid access, e-commerce. Generated from Markdown; edit with care.
export const ADOPTION_DOCS = [
{ path: "/docs/agents-pay-per-request", title: "Pay-per-request & AI agents (HTTP 402)", desc: "Charge per API call in stablecoins with an HTTP 402 flow: instant keys, one transaction per request with claim: true, and Ed25519 receipts agents can verify offline.", body: `
# Pay-per-request APIs and AI agents (HTTP 402)

Charge per API call in stablecoins, with no accounts, cards or KYC on either side. The pattern is plain HTTP:

1. The client calls your endpoint without paying and gets **HTTP 402 Payment Required** with a price and where to pay.
2. It pays your address (USDC on Base, say) and retries with \`x-payment: <chain>:<tx>\`.
3. Your server verifies the transfer with PaidOnChain using \`claim: true\`, so **one transaction pays for one request**, then serves the response with a signed receipt.

This suits AI agents and scripts: an agent can get an API key with one \`POST /v1/keys\` call (no sign-up form), pay from its own wallet, and keep Ed25519 receipts it can verify offline. Point agent tooling at [/llms.txt](/llms.txt) and [/openapi.json](/openapi.json).

> This is a simple 402 pattern built on PaidOnChain's verification API. It is not an implementation of any particular 402 payment specification. For how it relates to x402, see [below](#paidonchain-and-x402).

## Server: one function for Express, Hono, Workers or Next.js

\`\`\`js
// paywall.js: HTTP 402 pay-per-request with the PaidOnChain hosted API (Node 18+, Workers, Deno, Bun)
const API = "https://paidonchain.dev";

export function paywall({ apiKey, price, to, chain = "base", token = "USDC" }) {
  const challenge = (extra = {}) => new Response(JSON.stringify({
    error: "payment_required", price, token, chain, to, ...extra,
    how: \`Send \${price} \${token} on \${chain} to \${to}, then retry with the header x-payment: \${chain}:<transaction hash>\`,
  }), { status: 402, headers: { "content-type": "application/json", ...(extra.retry_after ? { "retry-after": String(extra.retry_after) } : {}) } });

  // Returns null when the request is paid (and attaches the receipt), or a 402 Response to send back.
  return async function check(request) {
    const header = request.headers.get("x-payment") || "";
    const i = header.indexOf(":");
    if (i < 1) return challenge();
    const [payChain, tx] = [header.slice(0, i), header.slice(i + 1)];
    if (payChain !== chain) return challenge({ reason: \`pay on \${chain}\` });
    const res = await fetch(API + "/v1/verify", {
      method: "POST",
      headers: { authorization: "Bearer " + apiKey, "content-type": "application/json" },
      // a fresh order_id per request + claim: true means a transaction can never pay twice
      body: JSON.stringify({ chain, token, tx, to, min_amount: price, order_id: crypto.randomUUID(), claim: true }),
    });
    const v = await res.json();
    if (v.ok) { request.paymentReceipt = v.receipt; return null; }
    if (v.code === "PENDING" || v.code === "NOT_FOUND") return challenge({ reason: v.code, retry_after: 5 });
    return challenge({ reason: v.code || "INVALID_PAYMENT" });
  };
}
\`\`\`

Use it in a Cloudflare Worker (the same shape works in Hono, Next.js route handlers and Deno):

\`\`\`js
import { paywall } from "./paywall.js";

export default {
  async fetch(request, env) {
    const pay = paywall({ apiKey: env.POC_KEY, price: "0.01", to: env.PAYOUT_ADDRESS });
    const unpaid = await pay(request);
    if (unpaid) return unpaid;
    const receipt = btoa(JSON.stringify(request.paymentReceipt));
    return new Response(JSON.stringify({ answer: 42 }), { headers: { "content-type": "application/json", "x-payment-receipt": receipt } });
  },
};
\`\`\`

In Express, wrap it: \`app.use(async (req, res, next) => { const r = await pay(new Request("http://x" + req.url, { headers: req.headers })); if (!r) return next(); res.status(402).set("retry-after", r.headers.get("retry-after") || "").json(await r.json()); })\`.

## Client (an agent or script)

\`\`\`js
let r = await fetch("https://api.example.com/answer");
if (r.status === 402) {
  const p = await r.json();                      // { price, token, chain, to }
  const tx = await myWallet.send(p.chain, p.token, p.to, p.price);   // your wallet or agent toolkit
  do {
    r = await fetch("https://api.example.com/answer", { headers: { "x-payment": \`\${p.chain}:\${tx}\` } });
    if (r.status === 402) await new Promise(s => setTimeout(s, Number(r.headers.get("retry-after") || 5) * 1000));
  } while (r.status === 402 && (await r.clone().json()).reason === "PENDING");
}
\`\`\`

## Notes

- **Cost:** each paid request is one verification on your PaidOnChain plan; reused transactions are rejected (\`ALREADY_CLAIMED\`) without being billed.
- **Latency:** set \`min_confirmations\` to match the value per call. For tiny amounts, 1 confirmation on an L2 is a reasonable trade-off; use the chain default for larger ones.
- **Bigger purchases:** prepaid balances (pay once, spend over many calls) are easier on the payer than paying per call. Track credit in your own database and use the [watcher](/docs/webhooks) to top it up.
- **Receipts:** keep \`x-payment-receipt\`; anyone can [verify it offline](/docs/receipts).

## Prepaid meters

One on-chain transfer per request is fine for a few expensive calls. For many small ones (agents making thousands of calls), let the payer **top up once and spend per call**. The money goes straight to your wallet. PaidOnChain only keeps the meter: an integer balance in your account object, debited with one write per call, no RPC and no confirmation wait.

1. Tell PaidOnChain where payers top up (shown in every 402 answer):

\`\`\`bash
curl -X POST https://paidonchain.dev/v1/meter-settings -H "authorization: Bearer $POC_KEY" -H "content-type: application/json" \
  -d '{"pay_to":{"base":"0xYourAddress","tron":"TYourAddress"},"tokens":["USDC","USDT"],"min_topup":"5"}'
\`\`\`

2. The payer sends USDC (or USDT, DAI: unit USD; EURC: unit EUR) to your address. Credit it:

\`\`\`bash
curl -X POST https://paidonchain.dev/v1/meters/agent-42/topups -H "authorization: Bearer $POC_KEY" -H "content-type: application/json" \
  -d '{"chain":"base","tx":"0x…"}'
# 201 { "credited": "20", "meter": { "balance": "20", … }, "receipt": { … } }
\`\`\`

The top-up costs one verification and **claims** the transaction, so it can't top up twice or also pay an order. Sending it again answers from the meter, unbilled. If the transfer is reverted later (see [finality](/docs/webhooks#finality)), the credit is taken back (\`meter.topup_reverted\`); the balance can go negative and then blocks debits.

3. Debit on every call. \`idempotency_key\` is required: a retry with the same key returns the first answer and its receipt, never a second debit.

\`\`\`bash
curl -X POST https://paidonchain.dev/v1/meters/agent-42/debit -H "authorization: Bearer $POC_KEY" -H "content-type: application/json" \
  -d '{"amount":"0.01","idempotency_key":"req_8f1c","request_digest":"<sha256 of the request>"}'
# 200 { "debit": { "amount": "-0.01", "balance_after": "19.99" }, "receipt": { "payload": { "type": "meter_debit", … } } }
# 402 { "code": "INSUFFICIENT_BALANCE", "balance": "0.004", "top_up": { "needed": "0.006", "options": [{ "chain": "base", "token": "USDC", "to": "0x…" }] } }
\`\`\`

Each debit returns a signed debit receipt (\`type: "meter_debit"\`, with \`request_digest\`), chained into your [journal](/docs/receipts#journal-and-statements) with the top-ups, so a month of usage can be checked offline.

### Spend tokens

To let an agent present its own credential instead of you mapping it to a payer, create a **spend token** for the payer, with limits:

\`\`\`bash
curl -X POST https://paidonchain.dev/v1/meters/agent-42/tokens -H "authorization: Bearer $POC_KEY" -H "content-type: application/json" \
  -d '{"max_per_call":"0.05","max_per_day":"2","expires_in":86400,"label":"run 2027-01-12"}'
# 201 { "token": "pst_…", "spend_token": { "id": "spt_…", … } }   shown once
\`\`\`

The agent sends it to your API (for example in an \`x-spend-token\` header); your server debits with it: \`POST /v1/meters/debit\` with \`spend_token\` in the body (or the same header), using your API key. The token names the payer and enforces its limits (\`OVER_TOKEN_LIMIT\`), expiry (\`TOKEN_EXPIRED\`) and revocation (\`TOKEN_REVOKED\`, via \`POST /v1/meters/{payer}/tokens/{id}/revoke\`). A spend token can't do anything else: it never sees your API key and can't top up, read or move funds.

Plans: Free 5 metered payers and 10,000 debits a month, Pro 10,000 payers and 1,000,000 debits, Business no debit cap. A prepaid balance is your obligation to your customer, like API credits: your terms decide refunds of unused balance.

## Middleware and MCP

The [middleware](/docs/library#middleware-paywall-and-requirereceipt) (\`paidonchain/hono\`, \`paidonchain/express\`, \`paidonchain/next\`) does all of the above in one line: 402 challenges, transfers verified and claimed per request, spend-token debits, and the receipt in \`x-payment-receipt\`.

For agent frameworks, \`paidonchain-mcp\` is an [MCP](https://modelcontextprotocol.io) server with five tools: \`verify_payment\`, \`check_receipt\`, \`create_checkout\`, \`top_up\` and \`meter_balance\`. Without a key it verifies payments locally against public RPCs and checks receipts offline; with \`POC_API_KEY\` the hosted tools work too. No tool can move money.

\`\`\`json
{ "mcpServers": { "paidonchain": { "command": "npx", "args": ["-y", "-p", "paidonchain", "paidonchain-mcp"], "env": { "POC_API_KEY": "poc_…" } } } }
\`\`\`

## PaidOnChain and x402

[x402](https://www.x402.org/) is an open protocol for payments over HTTP 402, now governed by the x402 Foundation at the Linux Foundation. In x402 V2 the server answers \`402\` with a \`PAYMENT-REQUIRED\` header (base64 JSON listing accepted payment options, networks in CAIP-2 form such as \`eip155:8453\`), the client retries with a \`PAYMENT-SIGNATURE\` header carrying a **signed payment authorization** (for EVM's \`exact\` scheme, an EIP-3009 transfer authorization), a facilitator verifies and settles it on-chain, and the server returns \`PAYMENT-RESPONSE\` with the settlement details. V2 replaced the earlier \`X-PAYMENT\` headers.

The flow on this page works differently: the client **broadcasts the transfer itself** and sends the transaction hash, and your server verifies a transaction that is already on-chain. There is no facilitator and no signed authorization.

| | x402 V2 | PaidOnChain tx-hash 402 |
|---|---|---|
| What the client sends | Signed authorization (\`PAYMENT-SIGNATURE\`) | Hash of a transfer it already made (\`x-payment\`) |
| Who puts it on-chain | Facilitator (settle step) | The payer's own wallet or exchange |
| Payer needs gas | No, on schemes such as EIP-3009 | Yes, as for any transfer |
| Tokens and chains | Those the scheme and facilitator support | Any supported chain: 24 EVM networks, Solana, Tron, Bitcoin, Monero (with a payment proof); USDC, USDT, EURC, DAI, native coins |
| Latency | Settlement within the request | Waits for the confirmations you choose (\`PENDING\` until then) |
| Proof you keep | \`PAYMENT-RESPONSE\` settlement details | Ed25519-signed receipt, verifiable offline; \`claim: true\` makes each tx pay once |

**When to use which**

- **x402** when your callers are agents with x402 clients and you want per-call micropayments settled inside the request, without the payer holding gas.
- **PaidOnChain's flow** when payers use ordinary wallets or exchanges, pay in USDT on Tron, on Bitcoin or on a chain no x402 facilitator covers, pay larger amounts where you want finality rules, or need a signed receipt per order.
- **Both together:** advertise x402 in \`PAYMENT-REQUIRED\` and also accept \`x-payment: <chain>:<tx>\` as a fallback for clients that can only send a plain transfer. You can also pass the settlement transaction hash from \`PAYMENT-RESPONSE\` to \`POST /v1/verify\` with \`claim: true\` to check it independently against the chain, record it once per order and get a signed receipt.

PaidOnChain's own verification endpoint also accepts x402: see [pay per call with x402](/docs/smart-accounts-x402#pay-per-call-with-x402). PaidOnChain is not a facilitator and is not affiliated with the x402 Foundation. Sources: [x402 V2 specification](https://github.com/x402-foundation/x402/blob/main/specs/x402-specification-v2.md), [x402 V2 announcement](https://www.x402.org/writing/x402-v2-launch), [Linux Foundation: x402 Foundation launch](https://www.linuxfoundation.org/press/linux-foundation-announces-operational-launch-of-x402-foundation-to-standardize-internet-native-payments-for-ai-agents-and-applications).
` },
{ path: "/docs/bot-payment-gating", title: "Telegram & Discord paid access", desc: "Sell Telegram group access or Discord roles for stablecoins: a hosted checkout per member, a signed webhook grants access, renewals for monthly memberships.", body: `
# Paid access for Telegram and Discord communities

Sell access to a private Telegram group or a Discord role for stablecoins. The bot creates a [hosted checkout](/docs/checkout) for each member, and a [signed webhook](/docs/webhooks) grants access when it is paid. Renewals give you a monthly membership without storing any payment details.

## 1. Create a checkout when someone asks to join

\`\`\`js
// shared by both bots
const API = "https://paidonchain.dev";
export async function membershipCheckout({ userId, title, price, payTo }) {
  const r = await fetch(API + "/v1/checkouts", {
    method: "POST",
    headers: { authorization: "Bearer " + process.env.POC_KEY, "content-type": "application/json" },
    body: JSON.stringify({
      title, amount: price,
      options: [{ chain: "base", token: "USDC", to: payTo.evm }, { chain: "tron", token: "USDT", to: payTo.tron }],
      customer_ref: String(userId),          // comes back in every webhook
      renew_every_days: 30,                  // drop this line for one-time access
      expires_in: 86400,
    }),
  });
  const j = await r.json();
  if (!j.ok) throw new Error(j.code + ": " + j.error);
  return j.checkout.url;
}
\`\`\`

Telegram: reply with the link (\`sendMessage\` with the URL). Discord: reply to a slash command with the link as an ephemeral message.

## 2. Grant access from the webhook

Register \`https://your-bot.example.com/paidonchain\` with \`POST /v1/webhooks\` and \`"events": ["checkout.paid", "checkout.renewal_due"]\`.

\`\`\`js
import express from "express";
import { verifyWebhook } from "paidonchain";
const app = express();
const jwks = await (await fetch(API + "/.well-known/paidonchain-keys.json")).json();

app.post("/paidonchain", express.text({ type: "*/*" }), async (req, res) => {
  const v = await verifyWebhook({ body: req.body, signature: req.get("paidonchain-signature"), keys: jwks });
  if (!v.valid) return res.status(400).end();
  if (await alreadyHandled(v.event.id)) return res.sendStatus(200);      // deliveries can repeat
  const c = v.event.data.checkout, userId = v.event.data.checkout?.customer_ref ?? v.event.data.customer_ref;
  if (v.event.type === "checkout.paid") await grantAccess(userId);
  if (v.event.type === "checkout.renewal_due") await sendRenewalLink(v.event.data.customer_ref, c.url, v.event.data.due_at);
  await markHandled(v.event.id);
  res.sendStatus(200);
});
\`\`\`

**Discord** (add a role; the bot needs the Manage Roles permission and its role must sit above the paid role):

\`\`\`js
async function grantAccess(userId) {
  await fetch(\`https://discord.com/api/v10/guilds/\${GUILD_ID}/members/\${userId}/roles/\${PAID_ROLE_ID}\`, {
    method: "PUT", headers: { authorization: "Bot " + process.env.DISCORD_TOKEN },
  });
}
\`\`\`

**Telegram** (a single-use invite link to a private group; the bot must be an admin with the invite-users right):

\`\`\`js
async function grantAccess(userId) {
  const api = \`https://api.telegram.org/bot\${process.env.TG_TOKEN}\`;
  const link = await (await fetch(api + "/createChatInviteLink", { method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ chat_id: GROUP_ID, member_limit: 1, expire_date: Math.floor(Date.now() / 1000) + 86400 }) })).json();
  await fetch(api + "/sendMessage", { method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ chat_id: userId, text: "Payment received. Join here: " + link.result.invite_link }) });
}
\`\`\`

## 3. Renewals and expiry

- \`checkout.renewal_due\` arrives a few days before the period ends with a fresh payment link: send it to the member.
- If the renewal is not paid by \`due_at\` (you can check \`GET /v1/checkouts/{id}\`), remove the role or the member. The bot decides; nothing is charged automatically.
- A member who leaves can be stopped with \`POST /v1/checkouts/{id}/stop-renewal\`.

Webhook payloads carry \`customer_ref\` inside \`data.checkout\` (you set it when creating the checkout) for \`checkout.paid\`, and at the top of \`data\` for \`checkout.renewal_due\`.
` },
{ path: "/docs/ecommerce-shopify-woocommerce", title: "Shopify & WooCommerce", desc: "Accept stablecoins in Shopify and WooCommerce stores with a hosted checkout per order and a signed webhook that marks the order paid. Non-custodial.", body: `
# E-commerce stores (Shopify, WooCommerce and others)

Any store that can show a payment link and receive a webhook can accept stablecoins with a [hosted checkout](/docs/checkout): the order gets a PaidOnChain payment page, and a [signed webhook](/docs/webhooks) marks it paid. Funds go straight to your wallet.

## The flow

1. When an order is placed with "Pay with stablecoins", your backend creates a checkout with \`order_id\` set to the store's order number and \`success_url\` set to the order confirmation page.
2. Redirect the buyer to \`checkout.url\` (or show the [embed button](/docs/checkout#create-a-checkout)).
3. On \`checkout.paid\`, verify the signature and mark the order paid in the store.

\`\`\`js
// create the payment page for an order
const r = await fetch("https://paidonchain.dev/v1/checkouts", {
  method: "POST",
  headers: { authorization: "Bearer " + process.env.POC_KEY, "content-type": "application/json" },
  body: JSON.stringify({
    title: \`Order #\${order.number}\`, amount: order.total,           // totals in USD for USDC/USDT
    options: [{ chain: "base", token: "USDC", to: PAYOUT_EVM }, { chain: "ethereum", token: "USDT", to: PAYOUT_EVM }],
    order_id: String(order.id), success_url: order.statusUrl, expires_in: 3600,
  }),
});
const { checkout } = await r.json();
// redirect the buyer to checkout.url
\`\`\`

## Shopify

Shopify only lets approved payment partners appear inside its own checkout, so use a **manual payment method** ("Pay with stablecoins") and a small app or serverless function:

- On the \`orders/create\` webhook for that payment method, create the checkout and send the buyer the link (order status page, or the order confirmation email via a template variable you store in an order note or metafield).
- On \`checkout.paid\`, call the Admin GraphQL mutation \`orderMarkAsPaid\` with the order's GID.

This keeps Shopify's checkout untouched and needs no payment-partner approval.

## WooCommerce

Until a dedicated plugin is available ([roadmap](/roadmap)), WooCommerce stores can use the same flow from a small custom payment gateway class:

- In \`process_payment()\`, create the checkout (server-side, with your API key) and return \`array('result' => 'success', 'redirect' => $checkout_url)\`.
- Register a REST route for the webhook, verify the Ed25519 signature with sodium (\`sodium_crypto_sign_verify_detached\` over \`"paidonchain-webhook-v1\\n" . $t . "\\n" . $raw_body\`, key from \`/.well-known/paidonchain-keys.json\`, base64url-decoded \`x\`), then call \`$order->payment_complete($tx)\`.

## Good to know

- Store totals must be in the token's units: USD for USDC/USDT, EUR for EURC. PaidOnChain does no currency conversion.
- No refunds or chargebacks: refund by sending funds back from your wallet, and release the claim with \`POST /v1/claims/release\` if the order is reused.
- PaidOnChain does not collect buyer data or KYC; your store keeps its own customer records.
` },
{ path: "/docs/plans-billing", title: "Plans & billing", desc: "Free, Pro ($29/month) and Business plans: flat monthly prices with included caps, paid with a non-custodial stablecoin checkout, with renewal links and a 3-day grace period.", body: `
# Plans & billing

PaidOnChain plans are **flat monthly prices with included caps**, never a percentage of your payment volume. You pay for them the same way your customers pay you: with a **non-custodial stablecoin checkout**. You send USDC or USDT straight to PaidOnChain's wallet. Nothing is charged automatically, and no payment details are stored.

| Plan | Price | Included |
|---|---|---|
| Free | $0 | 100 verifications a month, 3 webhook endpoints, 25 active watches, 25 open checkouts, 5 metered payers and 10,000 meter debits a month, 3 watched addresses scanned every 2 minutes, 1 open event stream |
| Pro | $29 / month | 50,000 verifications a month, 10 webhook endpoints, 1,000 active watches, 1,000 open checkouts, 10,000 metered payers and 1,000,000 meter debits a month, 100 watched addresses scanned every 30 seconds, 5 open event streams, longer event history |
| Business | from $149 / month | custom quote for high volume or custom terms; no monthly verification or meter debit cap; 1,000 watched addresses scanned every 15 seconds, 20 open event streams, Xero / QuickBooks / Fiken exports |

Buy Pro from the [console](/console#billing) or with \`POST /v1/billing/upgrade\`; \`GET /v1/billing\` tells you whether buying is open (\`open\`). A deployment that has not enabled billing answers \`BILLING_NOT_OPEN\` and keeps every account on Free. Prepaid credits (\`POST /v1/credits\`) keep working on every plan.

## Upgrade to Pro

\`\`\`bash
curl -X POST https://paidonchain.dev/v1/billing/upgrade \\
  -H "authorization: Bearer poc_…" -H "content-type: application/json" -d '{"plan":"pro"}'
\`\`\`

The response contains a checkout (\`checkout.url\`). Pay it in USDC or USDT on any of the listed networks. Once it confirms, your account is on Pro for 30 days. Your [webhooks](/docs/webhooks) receive \`billing.plan_activated\`. Buying a plan does not use a verification.

You can also upgrade from the [console](/console).

## Renewals and the grace period

- **3 days before the period ends**, a renewal link is created. You receive \`billing.renewal_due\` with its \`url\`, and the console shows it. Pay it whenever you like.
- **Pay before the due date or during the 3-day grace period**, and the next 30 days run from the old due date, so your billing date never drifts.
- **During grace** (\`billing.grace_started\`), everything keeps working with Pro limits.
- **After grace** without payment, the account moves back to Free (\`billing.downgraded\`). Nothing is deleted. Paying the renewal link afterwards (it stays open for 7 days after the due date) starts a new 30-day period from that moment.
- **Cancel** with \`POST /v1/billing/cancel\`: you keep Pro until the end of the period you paid for, then the account moves to Free. No further renewal links are created.

## Business

Business is priced by quote. Email [support@paidonchain.dev](mailto:support@paidonchain.dev?subject=Business%20quote%20request) (or see [Contact](/contact)) with your expected volume and requirements, including your **account reference** (shown in the console under *Overview*, or as \`account_ref\` in \`GET /v1/account\`). We send a checkout link for your quote; paying it activates Business for the agreed period, with renewal links like Pro.

## Endpoints

| Method & path | Purpose |
|---|---|
| \`GET /v1/billing\` | your plan, status (\`free\`, \`active\`, \`grace\`, \`lapsed\`), \`paid_until\`, \`grace_until\`, open payment link, history; plans and prices; whether buying is open |
| \`POST /v1/billing/upgrade\` | \`{ "plan": "pro" }\`: get a checkout for the plan (returns the open one if you already have it) |
| \`POST /v1/billing/cancel\` | stop renewals; the plan stays until \`paid_until\` |

Errors: \`BILLING_NOT_OPEN\` (403), \`BAD_PLAN\` (400), \`ALREADY_SUBSCRIBED\` (409), \`BILLING_UNAVAILABLE\` (501/503), \`BILLING_MISCONFIGURED\` (500).

Events: \`billing.plan_activated\`, \`billing.renewal_due\`, \`billing.grace_started\`, \`billing.downgraded\`, \`billing.cancelled\`.

## Self-hosting

The same flow works on your own deployment, paying your own wallet:

| Setting | Meaning |
|---|---|
| \`BILLING_ENABLED\` | \`true\` opens \`POST /v1/billing/upgrade\` |
| \`BILLING_PAY_TO_EVM\`, \`BILLING_PAY_TO_TRON\`, \`BILLING_PAY_TO_SOLANA\` | your receiving addresses; plans can be paid on the networks you set |
| \`BILLING_TESTNET\` | \`true\`: Base Sepolia test USDC only, for end-to-end testing |
| \`ADMIN_TOKEN\` (secret, 32+ characters) | enables \`POST /admin/billing/quotes\` \`{ account_ref, amount, plan?, period_days?, title? }\` for custom quotes; without it the route does not exist |

Billing needs the account Durable Object binding (\`LEDGER\`). All billing code lives in \`cloud/\` (AGPL-3.0-only).
` },
];
