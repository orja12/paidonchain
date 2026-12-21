// Comparison and use-case pages. Facts come from each vendor's own pages (linked), checked on CHECKED, or on
// the entry's own `checked` date when a source changed later.
// Pricing changes often: every page says so and links the source. No claims about anyone's quality.
const CHECKED = "14 December 2026";
const ours = {
  model: "Verification API + open-source library; funds go straight to your wallet",
  custody: "Never custodial",
  pricing: "Library and self-hosted Worker: free (MIT). Hosted: 100 free checks/month, then 0.001 USDC per check. Paid plans: Pro $29/month, Business from $149/month (quote), flat prices with included caps. Never a percentage of payment volume.",
  chains: "24 EVM networks, Solana, Tron, Bitcoin",
  receipts: "Ed25519-signed receipts and webhooks, verifiable offline; hosted checkout pages",
  selfHost: "Yes: one Cloudflare Worker (free plan works)",
  signup: "No sign-up to use the library; hosted API keys are instant",
};

export const COMPETITORS = {
  "coinbase-commerce": { name: "Coinbase Commerce / Coinbase Business", them: {
    model: "Hosted checkout and payments platform", custody: "Coinbase Business is custodial (per Coinbase); Commerce was unified into Business with a transition deadline of 31 March 2026",
    pricing: "1% transaction fee for migrating merchants (per Coinbase's transition guide)", chains: "Major EVM networks", receipts: "Webhooks and dashboard records", selfHost: "No", signup: "Business account application; available in the US and Singapore",
  }, sources: [["Coinbase: transitioning from Commerce to Business", "https://help.coinbase.com/transitioning-from-coinbase-commerce-to-coinbase-business"]],
  chooseThem: "you want an all-in-one custodial account with fiat off-ramps, payouts and accounting integrations, and you are in a supported country.",
  chooseUs: "you want payments to land in your own wallet, on more chains, with no percentage fee and no account approval." },
  "btcpay-server": { name: "BTCPay Server", them: {
    model: "Self-hosted Bitcoin payment processor (Lightning, opt-in altcoins)", custody: "Non-custodial", pricing: "No processing fees; you run and pay for the server",
    chains: "Bitcoin and Lightning; altcoins via plugins", receipts: "Invoices in your own instance", selfHost: "Yes (that is the model)", signup: "None for self-hosting",
  }, sources: [["BTCPay Server vs. others", "https://docs.btcpayserver.org/BTCPayVsOthers/"]],
  chooseThem: "you mainly accept Bitcoin and Lightning and want a full invoicing server you operate yourself.",
  chooseUs: "you accept stablecoins, native coins or other tokens across EVM chains, Solana and Tron, and want an API call rather than a server to run. They pair well: BTCPay for Lightning, PaidOnChain for on-chain payments on 27 networks." },
  nowpayments: { name: "NOWPayments", them: {
    model: "Hosted multi-coin payment gateway", custody: "Described differently on its own pages: the help center says non-custodial, a November 2026 article says custodial by default. Confirm with NOWPayments", pricing: "1% service fee for payments without exchange; 1.5% for multi-currency, fixed-rate and fee-paid-by-user payments (per NOWPayments' help center)",
    chains: "350+ coins and tokens on 40+ networks (per NOWPayments)", receipts: "Dashboard and callbacks", selfHost: "No", signup: "Account required",
  }, checked: "21 December 2026", sources: [["NOWPayments: what are your fees", "https://nowpayments.io/help/about-nowpayments/about/what-are-your-fees"], ["NOWPayments support: fees (updated 14 October 2026)", "https://nowpayments.zendesk.com/hc/en-us/articles/18143125295261-Fees"], ["NOWPayments help center: custody", "https://nowpayments.io/help/about-nowpayments/about"], ["NOWPayments: international payments article (coins, networks, custody; modified 11 November 2026)", "https://nowpayments.io/blog/international-payment-processing-services"]],
  chooseThem: "you need hundreds of coins, automatic conversion or mass payouts from one hosted dashboard.",
  chooseUs: "you want a flat price, your own wallet as the destination and cryptographic receipts." },
  coingate: { name: "CoinGate", them: {
    model: "Hosted gateway with fiat settlement", custody: "Hosted settlement (MiCA-licensed per CoinGate)", pricing: "1% payment processing fee, no monthly fees (Standard plan)",
    chains: "10+ cryptocurrencies", receipts: "Dashboard, callbacks", selfHost: "No", signup: "Business account",
  }, sources: [["CoinGate pricing", "https://coingate.com/fees"]],
  chooseThem: "you want euro settlement to a bank account and a licensed provider handling conversion.",
  chooseUs: "you want to keep the crypto you receive in your own wallet and pay a flat amount per verification instead of a percentage." },
  "moonpay-commerce": { name: "MoonPay Commerce (formerly Helio)", them: {
    model: "Pay links, checkout widgets, subscriptions", custody: "States it does not custody funds", pricing: "1% (HelioX) or 2% (standard) per transaction; optional swaps 0.25% and fiat settlement 0.50% (per MoonPay Commerce docs)",
    chains: "Solana, Bitcoin, Ethereum, Base, BNB Chain, Arbitrum, Polygon and more", receipts: "Dashboard, webhooks, CSV export", selfHost: "No", signup: "Account; KYC/AML program",
  }, checked: "21 December 2026", sources: [["MoonPay Commerce fees", "https://dev.commerce.moonpay.com/docs/pricing-fees"], ["MoonPay Commerce FAQs", "https://support.moonpay.com/en/articles/466267-moonpay-commerce-faqs"], ["MoonPay Commerce docs FAQ (custody, checked 14 December 2026)", "https://docs.hel.io/docs/faq"]],
  chooseThem: "you want a polished hosted checkout with subscriptions and card payments out of the box.",
  chooseUs: "you want to build your own checkout on a verification API with signed receipts and no percentage fee." },
  "daimo-pay": { name: "Daimo Pay", them: {
    model: "Cross-chain deposit and checkout SDK (swaps and bridging handled)", custody: "Non-custodial", pricing: "1% per successful payment, $99/month minimum (per Daimo's pricing page)",
    chains: "Many chains and tokens via routing", receipts: "Webhooks", selfHost: "No", signup: "Account",
  }, sources: [["Daimo Pay pricing", "https://pay.daimo.com/pricing"]],
  chooseThem: "you want buyers to pay from any token on any chain and receive one stablecoin on one chain.",
  chooseUs: "your buyers already hold a token you accept on a supported chain and you want verification, receipts and webhooks without a minimum.",
  note: "The trade-off is deliberate. Daimo Pay routes swaps and bridges so a buyer can pay from almost any token. PaidOnChain does not route funds at all: it verifies the transfer the buyer actually made, to your own address, which keeps the core non-custodial and the library free of dependencies. The cost of that choice is that buyers need a supported token on a supported chain." },
  payram: { name: "PayRam", them: {
    model: "Self-hosted crypto payment gateway: software you install and run on your own server", custody: "Non-custodial (runs on your infrastructure)",
    pricing: "Per PayRam's own articles: 0% core processing fee when self-hosted (you pay your server and network fees), with fees only for optional PayFi services such as fund orchestration and automated sweeping. Third-party directory listings show 0.5% per transaction. PayRam's pricing page could not be reached on 15 December 2026, so confirm current terms with PayRam.",
    chains: "USDC and USDT on Ethereum, Base, Polygon and Tron, plus BTC and ETH; customers can also pay from Solana, BNB Chain or Litecoin, settled in USDC on Base (per PayRam)", receipts: "Self-hosted dashboard and webhooks", selfHost: "Yes: required (your server)", signup: "Self-hosted installation",
  }, checked: "21 December 2026", sources: [["PayRam website (chains)", "https://payram.com/"], ["PayRam on GitHub", "https://github.com/payram"], ["PayRam installer scripts (MIT)", "https://github.com/PayRam/payram-scripts"], ["PayRam Docker image", "https://hub.docker.com/r/payramapp/payram"], ["PayRam: what is PayRam (0% core processing fees)", "https://payram.com/blog/what-is-payram"], ["PayRam: self-hosted vs third-party gateways (optional PayFi fees)", "https://www.payram.com/blog/self-hosted-vs-third-party-crypto-payment-gateways"], ["SourceForge listing (third-party, 0.5%)", "https://www.sourceforge.net/software/product/PayRam"]],
  chooseThem: "you want a full gateway on your own server, with its own dashboard and wallet management, and are happy to operate that server.",
  chooseUs: "you want verification, signed webhooks and hosted checkout without running a server, or a zero-dependency library inside the backend you already have.",
  note: "Source availability, checked 15 December 2026: PayRam's installer scripts are published under the MIT license, and the installer pulls a pre-built Docker image (payramapp/payram) that runs the gateway. We did not find the gateway's own source code or a license for it in PayRam's public GitHub repositories, on Docker Hub or on PayRam's site, and PayRam's pages describe the software as free to use rather than open source. If you need to audit or fork the gateway itself, ask PayRam about source access." },
  "request-network": { name: "Request Network", them: {
    model: "Payment-request protocol and API; Request Finance invoicing app", custody: "Non-custodial", pricing: "Protocol fee paid by the payer by default; rate exposed in API responses; capped for large stablecoin payments. Tron payments add a fixed $3.99 fee",
    chains: "Ethereum, Arbitrum One, Optimism, Base, Polygon, BNB Smart Chain and Tron (no batch or recurring payments on Tron)", receipts: "On-chain payment references", selfHost: "Protocol is open", signup: "API key",
  }, checked: "21 December 2026", sources: [["Request Network protocol fees", "https://docs.request.network/api-features/protocol-fees"], ["Request Network supported chains", "https://docs.request.network/resources/supported-chains-and-currencies"]],
  chooseThem: "you need invoicing, payables and accounting workflows for a finance team.",
  chooseUs: "you need to confirm that an ordinary wallet transfer paid an order, without asking the payer to use a special contract." },
  "webhook-providers": { name: "Alchemy, Moralis and Helius webhooks", them: {
    model: "Blockchain data webhooks (address activity, streams)", custody: "Not applicable (data providers)", pricing: "Usage-metered: Alchemy by bandwidth (about 40 CU per typical event); Moralis by records/CU; Helius 1 credit per event",
    chains: "Alchemy/Moralis: many EVM chains (Moralis also Bitcoin, Solana); Helius: Solana", receipts: "Raw events; you decide what counts as paid", selfHost: "No", signup: "Account and API key",
  }, checked: "21 December 2026", sources: [["Alchemy compute unit costs (webhooks)", "https://www.alchemy.com/docs/reference/compute-unit-costs"], ["Moralis Streams pricing", "https://docs.moralis.com/streams/pricing.md"], ["Helius credits", "https://www.helius.dev/docs/billing/credits"]],
  chooseThem: "you need raw on-chain event streams for analytics or many kinds of activity.",
  chooseUs: "you need a payment decision (paid, underpaid, pending, wrong token) with finality rules and a signed receipt, not raw events. You can also point PaidOnChain at your Alchemy or other private RPC." },
};

const ROWS = [["Model", "model"], ["Custody", "custody"], ["Pricing", "pricing"], ["Chains", "chains"], ["Proof of payment", "receipts"], ["Self-hosting", "selfHost"], ["Getting started", "signup"]];

export function comparePage(slug) {
  const c = COMPETITORS[slug];
  if (!c) return null;
  return { title: `PaidOnChain vs ${c.name}`, desc: `How PaidOnChain compares with ${c.name}: custody, pricing, chains, receipts and self-hosting, from public sources.`, body: `
# PaidOnChain vs ${c.name}

A factual side-by-side, from each product's public pages, checked on ${c.checked || CHECKED}. Pricing and features change; follow the source links before deciding.

| | PaidOnChain | ${c.name} |
|---|---|---|
${ROWS.map(([l, k]) => `| ${l} | ${ours[k]} | ${c.them[k]} |`).join("\n")}

## When ${c.name} is the better fit

Choose ${c.name} if ${c.chooseThem}

## When PaidOnChain is the better fit

Choose PaidOnChain if ${c.chooseUs}
${c.note ? `\n## The trade-off\n\n${c.note}\n` : ""}
## Sources

${c.sources.map(([t, u]) => `- [${t}](${u})`).join("\n")}
- PaidOnChain: [pricing](/pricing), [chains](/chains), [security & limits](/docs/security)

Spotted something out of date? [Open an issue](https://github.com/orja12/paidonchain/issues) and we will correct it.
` };
}

export function compareIndex() {
  return { title: "Compare PaidOnChain", desc: "Factual comparisons of PaidOnChain with crypto payment gateways, self-hosted processors and blockchain webhook providers.", body: `
# Compare PaidOnChain

PaidOnChain is a verification layer: it tells you, with a signed receipt, whether a transaction paid your wallet. It never holds funds and never takes a percentage. Here is how that compares with other ways to accept on-chain payments. Facts are from each vendor's public pages; each comparison shows the date it was checked.

| Product | Custody | Headline pricing |
|---|---|---|
| **PaidOnChain** | Never custodial | Free (self-hosted); hosted 100 free/month then 0.001 USDC per check |
${Object.entries(COMPETITORS).map(([s, c]) => `| [${c.name}](/compare/${s}) | ${c.them.custody} | ${c.them.pricing} |`).join("\n")}

See what a flat price means at your volume with the [fee calculator](/pricing#calculator).
` };
}

export const COMPARE_PATHS = ["/compare", ...Object.keys(COMPETITORS).map(s => "/compare/" + s)];

// ---------------------------------------------------------------- Use cases
export const USE_CASES = {
  agents: { title: "Crypto payments for AI agents and pay-per-request APIs", desc: "Let AI agents and scripts pay per API call: HTTP 402 challenge, one transaction per request, instant API keys and signed receipts they can verify offline.", body: `
# Payments for AI agents and pay-per-request APIs

Agents and scripts can't fill in card forms or pass KYC, but they can hold a wallet. PaidOnChain gives them a machine-friendly way to pay for what they use.

- **HTTP 402 flow:** your API answers \`402 Payment Required\` with a price and address; the agent pays and retries with \`x-payment: <chain>:<tx>\`. See the [pay-per-request recipe](/docs/agents-pay-per-request), with server code you can paste, and [how it relates to x402](/docs/agents-pay-per-request#paidonchain-and-x402).
- **One transaction, one request:** \`claim: true\` makes reuse impossible, atomically, without your own database.
- **Instant keys:** \`POST /v1/keys\` returns an API key immediately. No sign-up form, no KYC.
- **Receipts agents can keep:** every paid call can return an Ed25519-signed receipt that anyone can verify offline against the public keys.
- **Machine-readable docs:** [/llms.txt](/llms.txt), [/openapi.json](/openapi.json) and a [Postman collection](/postman.json).
- **Fast, cheap chains:** USDC on Base, Arbitrum, Solana and 20+ other networks; pick confirmations per price point.

PaidOnChain only verifies payments to your own address. It never holds funds or routes payments between parties.
` },
  saas: { title: "Accept crypto payments for SaaS", desc: "Sell SaaS plans for stablecoins, native coins or any token on 27 networks: on-chain verification, signed receipts and idempotent fulfillment.", body: `
# Crypto payments for SaaS

Sell plans, credits or seats for USDC, USDT, EURC, a native coin or another token you choose. Buyers pay your wallet directly on the chain they already use; your backend verifies the transfer and activates the plan once.

## The flow

1. Create an order with a price and your receiving address per chain.
2. Show a wallet link or QR code (\`paymentURI()\`), or a hosted checkout page (listed tokens and native coins).
3. When the buyer submits the transaction (or you detect it), call \`/v1/verify\` with an \`order_id\`.
4. Store the \`(chain, tx)\` with a unique constraint and the signed receipt, then activate the plan.

## Why teams use PaidOnChain for this

- **No percentage fee.** A flat price per verification, or free if you self-host.
- **Your wallet, your funds.** No custody, no withdrawal step.
- **Audit trail.** Each order keeps an Ed25519-signed receipt you can verify later, offline.
- **Many chains.** Accept a token your customer already holds.

## Recipes

- [Idempotent fulfillment](/docs/idempotent-order-fulfillment)
- [Node / TypeScript backend](/docs/node-typescript-backend)
- [Checkout link + polling](/docs/checkout-link-and-polling)
` },
  bots: { title: "Crypto payments for Telegram and Discord bots", desc: "Gate bot features and server roles behind USDC or USDT payments, verified on-chain with no payment processor.", body: `
# Payments for Telegram and Discord bots

Bots often cannot use card processors. With PaidOnChain, a bot quotes a price, the user pays your wallet, and the bot verifies the transaction hash before granting access.

## The flow

1. The bot replies with your address, the amount and a wallet link.
2. The user pays and sends back the transaction hash.
3. The bot calls \`verifyPayment\` (library) or \`/v1/verify\` (hosted) and checks the result.
4. It records the hash so it can never be reused, then grants the role or feature.

## Tips

- Use one chain per price list to keep messages simple, or let users pick.
- Ask for the hash and also store the user id, so support can trace a payment.
- Wait for the chain's default confirmations before granting anything valuable.

Start with the [Telegram bot recipe](/docs/telegram-bot-usdc-payments).
` },
  "digital-goods": { title: "Sell digital downloads for crypto", desc: "Sell files, licenses and access codes for crypto: on-chain verification, expiring download links, replay protection.", body: `
# Sell digital goods for crypto

Ebooks, templates, game keys, license codes: verify the payment, then hand out an expiring download link.

## The flow

1. The buyer pays your wallet and submits the transaction hash.
2. Your Worker or server verifies it with PaidOnChain and claims the hash (once).
3. You issue a signed, expiring download URL and keep the receipt for disputes.

## Why it works well

- **Instant settlement** to your own wallet, no chargebacks.
- **Global buyers** without card acceptance problems.
- **Cheap to run:** the whole flow fits on a Cloudflare Worker free plan.

Start with the [Cloudflare Workers paywall recipe](/docs/cloudflare-workers-usdc-paywall).
` },
};
export const USE_CASE_PATHS = Object.keys(USE_CASES).map(k => "/use-cases/" + k);
