// Non-docs pages: home, docs index, pricing, roadmap, changelog, FAQ, legal, contact.
// Everything here must stay factual: no invented users, logos, metrics or testimonials.
import { esc } from "../md.js";
import { GITHUB, NPM } from "../layout.js";
import { POSTER, PIPELINE, ILLUSTRATIONS as IL } from "./art.js";
import { ASSETS } from "../assets.js";
import { highlight } from "../md.js";

const ISSUES = GITHUB + "/issues";

const codeBox = (label, lang, src) => `<div class="code"><div class="code-bar"><span>${label}</span><button class="cp" type="button" aria-label="Copy code">Copy</button></div><pre><code>${highlight(src, lang)}</code></pre></div>`;

const STORY = [
  { kicker: "01 · On-chain transfer", title: "The buyer pays your address. Directly.", body: "Any wallet, on Ethereum, Base, Solana, Tron and 20+ other networks. No processor sits in the middle and nothing is held in custody: USDC moves from the buyer to you, and the chain records an ERC-20 <code>Transfer</code> event.", points: ["Canonical USDC contracts only", "Works with any wallet or exchange withdrawal", "EIP-681 links and QR codes via <code>paymentURI()</code>"],
    tab: "transfer log", lang: "json", code: `{
  "address": "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913",
  "topics": [
    "0xddf252ad…3b3ef",
    "0x…buyer",
    "0x…your-address"
  ],
  "data": "0x…121eac0"
}
// canonical USDC on Base · 19000000 units = 19 USDC` },
  { kicker: "02 · /v1/verify", title: "One call checks what actually matters.", body: "Your backend sends the transaction hash, your address and the price. PaidOnChain reads the receipt and confirms the transfer, the token contract, the recipient, the amount and the confirmation depth, with RPC failover if an endpoint misbehaves.", points: ["Fake tokens and reverted txs are rejected", "<code>safe</code> / <code>finalized</code> finality on L2s", "Invalid input and RPC failures are never billed"],
    tab: "POST /v1/verify", lang: "js", code: `const res = await fetch(API + "/v1/verify", {
  method: "POST",
  headers: { authorization: "Bearer " + KEY },
  body: JSON.stringify({
    chain: "base", tx, to: PAY_TO,
    min_amount: "19", order_id: "1042",
  }),
});
// → { ok: true, paid: "19", confirmations: 12, … }` },
  { kicker: "03 · Signed receipt", title: "A receipt you can check years later.", body: "Add an <code>order_id</code> and the answer comes back signed with Ed25519, bound to the chain, the transaction, the order and the time. Public keys are published as JWKS with a <code>kid</code> for rotation.", points: ["Signed bytes carry a domain prefix", "Failed checks are signed too, useful in disputes", "Self-hosters bring their own key"],
    tab: "receipt", lang: "json", code: `{
  "v": 1, "alg": "EdDSA", "kid": "poc-2026-12",
  "payload": {
    "chain": "base", "tx": "0xab…", "to": "0x22…",
    "order_id": "1042", "ok": true, "paid": "19",
    "confirmations": 12,
    "checked_at": "2026-12-14T21:47:21Z"
  },
  "sig": "base64url…"
}` },
  { kicker: "04 · Offline check & fulfilment", title: "Verify offline. Fulfil exactly once.", body: "Anyone holding the public key can verify the receipt with zero dependencies. Your database enforces one payment per order with a unique <code>(chain, tx)</code>, then you deliver.", points: ["<code>checkVerifyReceipt()</code> runs in Node, Workers and browsers", "Receipts are evidence, not a lock", "The idempotent-fulfilment recipe covers the rest"],
    tab: "fulfil.js", lang: "js", code: `import { checkVerifyReceipt } from "paidonchain";

const r = await checkVerifyReceipt(receipt, {
  keys: jwks, orderId: "1042", requireOk: true,
});
if (!r.valid) throw new Error(r.reason);

await db.tx(async q => {          // one tx pays one order
  await q.insert("payments", { chain, tx, order_id });
  await q.update("orders", { id: "1042", paid: true });
});` },
];

const FEATURES = [
  ["zero", "Zero-dependency core", "One small ES module built on <code>fetch</code> and Web Crypto. Nothing to audit but our own code, and it runs everywhere JavaScript does."],
  ["failover", "RPC failover", "Per-request timeouts, ordered fallbacks and strict response parsing. A failing RPC is an error, never \"paid\" or \"unpaid\"."],
  ["replay", "Replay protection, done right", "A unique <code>(chain, tx)</code> in your database makes one transaction pay one order. The recipe shows the exact pattern."],
  ["canonical", "Canonical USDC only", "Only the Circle-issued contract on each chain counts. Look-alike tokens named \"USDC\" produce <code>NO_TRANSFER</code>."],
  ["receipts", "Ed25519 receipts", "Optional signed receipts bound to <code>order_id</code>, with JWKS key discovery and rotation through <code>kid</code>."],
  ["selfhost", "Self-host in minutes", "Deploy the same Worker to your Cloudflare account, with your own domain, signing key and RPCs. MIT licensed."],
];

export function home() {
  return `<section class="hero" aria-labelledby="hero-h">
<div class="hero-bg" aria-hidden="true"></div>
<div class="hero-stage" data-src="${ASSETS.hero}">
${POSTER}
<canvas aria-label="Animated illustration: stablecoin transfers from many chains flow into a verifier that stamps an Ed25519 receipt" role="img"></canvas>
<span class="hero-label" data-p="[-3.55,3.25,-1.2]"><i class="lb-b"></i>24 EVM chains</span>
<span class="hero-label" data-p="[-3.55,-3.25,-0.9]"><i class="lb-a"></i>Solana · Tron · Bitcoin</span>
<span class="hero-label" data-p="[0,1.95,0]">/v1/verify</span>
<span class="hero-label" data-p="[4.35,-1.5,0.2]">Ed25519 receipt</span>
</div>
<div class="hero-fade" aria-hidden="true"></div>
<div class="wrap"><div class="copy">
<span class="eyebrow"><span class="pill live">v0.3 · MIT</span> USDC · USDT · EURC on 24 EVM chains, Solana, Tron &amp; Bitcoin</span>
<h1 id="hero-h">Verify on-chain payments <span class="grad">without a heavy gateway.</span></h1>
<p class="sub">One call tells you whether a transaction really paid your address at least the amount you asked, in canonical USDC, with enough confirmations. Optional Ed25519-signed receipts give you a verifiable record per order. PaidOnChain never holds funds.</p>
<div class="ctas"><a class="btn primary" href="/playground">Try the verifier <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" aria-hidden="true"><path d="M5 12h14M13 6l6 6-6 6"/></svg></a><a class="btn" href="/docs">Read the docs</a><a class="btn ghost" href="/docs/self-hosting">Self-host</a></div>
<div class="install"><span><b>$</b> npm install paidonchain</span></div>
</div></div>
<a class="scroll-cue" href="#how">How it works</a>
</section>

<section class="band" id="how" aria-labelledby="how-h"><div class="wrap">
<div class="sec-head reveal"><span class="kicker">The pipeline</span><h2 id="how-h">From transfer to fulfilled order, in four honest steps.</h2><p>Each step is something you can inspect: a public log, one HTTPS call, a signature, and a database constraint you own.</p></div>
<div class="story">
<div class="story-steps">
${STORY.map((s, i) => `<div class="sstep${i === 0 ? " on" : ""}"><div class="n">${s.kicker}</div><h3>${s.title}</h3><p>${s.body}</p><ul>${s.points.map(p => `<li>${p}</li>`).join("")}</ul><div class="mini">${codeBox(s.tab, s.lang, s.code)}</div></div>`).join("\n")}
</div>
<div class="story-visual" aria-hidden="true"><div class="sv-frame">
<div class="sv-diagram">${PIPELINE}</div>
<div class="sv-code"><div class="code-bar"><div class="sv-tabs">${STORY.map((s, i) => `<span${i === 0 ? ' class="on"' : ""}>${s.tab}</span>`).join("")}</div></div>
${STORY.map((s, i) => `<div class="sv-panel${i === 0 ? " on" : ""}"><pre><code>${highlight(s.code, s.lang)}</code></pre></div>`).join("")}
</div></div></div>
</div>
</div></section>

<section class="band" aria-labelledby="feat-h"><div class="wrap">
<div class="sec-head reveal"><span class="kicker">Built for developers</span><h2 id="feat-h">Small surface. Careful edges.</h2><p>Everything here is in the open-source code, with tests. Nothing is a promise we can't show you.</p></div>
<div class="feat">
${FEATURES.map(([k, t, d], i) => `<article class="fcard reveal"><div class="art">${IL[k]}</div><div class="body"><h3>${t}</h3><p>${d}</p></div></article>`).join("\n")}
</div>
</div></section>

<section class="band" aria-labelledby="g-h"><div class="wrap">
<div class="sec-head reveal"><span class="kicker">Honest scope</span><h2 id="g-h">What it guarantees, and what it doesn't.</h2><p>A narrow tool, stated plainly. Details in <a href="/docs/security">Security &amp; limits</a>.</p></div>
<div class="two">
<div class="card reveal"><h3>Checked for you</h3><ul class="check">
<li>The transaction exists on the chain you named and did not revert</li>
<li>Only the canonical USDC contract counts, so fake "USDC" tokens are ignored</li>
<li>Transfers to your address in the tx are summed against your minimum</li>
<li>Confirmation depth, and optionally L2 <code>safe</code>/<code>finalized</code> status</li>
<li>RPC timeouts, failover and malformed responses are errors, never "paid"</li>
</ul></div>
<div class="card reveal"><h3>Your application's job</h3><ul class="cross">
<li>Refusing a tx that already paid another order (unique key in your DB)</li>
<li>Matching a payment to an order (ask for the tx hash, or use unique amounts)</li>
<li>Refunds, under- and over-payments: on-chain transfers have no chargebacks</li>
<li>Tax, invoicing, sanctions screening and KYC where your obligations require them</li>
<li>Trusting the RPC: use your own provider for high-value orders</li>
</ul></div>
</div>
</div></section>

<section class="band" aria-labelledby="use-h"><div class="wrap">
<div class="sec-head reveal"><span class="kicker">Three ways in</span><h2 id="use-h">Library, hosted API, or your own Worker.</h2></div>
<div class="cards">
<a class="card reveal" href="/docs/library"><span class="arrow" aria-hidden="true">→</span><h3>Library <span class="pill live">free</span></h3><p>Zero-dependency npm package. Runs in Node, Workers, Deno, Bun and the browser against public or your own RPCs.</p></a>
<a class="card reveal" href="/docs/api"><span class="arrow" aria-hidden="true">→</span><h3>Hosted API <span class="pill live">100 free/month</span></h3><p>One HTTPS call, no RPC management, signed receipts. Prepaid USDC credits after the free allowance.</p></a>
<a class="card reveal" href="/docs/self-hosting"><span class="arrow" aria-hidden="true">→</span><h3>Self-hosted Worker <span class="pill live">MIT</span></h3><p>Deploy the same API to your own Cloudflare account, with your own signing key and domain.</p></a>
</div>
</div></section>

<section class="band"><div class="wrap">
<div class="cta-band reveal">
<h2>Early, open and small enough to read.</h2>
<p>PaidOnChain is new (first release November 2026) and maintained by an independent developer. There are no production case studies yet, and the hosted API comes with no SLA. Please review the code and open an issue with anything you find.</p>
<div class="ctas"><a class="btn primary" href="/docs/quickstart">Start with the quickstart</a><a class="btn" href="${GITHUB}" rel="noopener">View on GitHub</a><a class="btn ghost" href="/roadmap">Roadmap</a></div>
</div>
</div></section>
<script type="module" src="${ASSETS.home}"></script>`;
}

export function docsIndex() {
  return `
# Documentation

PaidOnChain verifies that an on-chain transaction paid your address at least a given amount of an issuer-native stablecoin (or native coin) on EVM chains, Solana, Tron or Bitcoin. Start with the quickstart, then read the idempotent fulfillment recipe before you go live.

## Start here

- [Quickstart](/docs/quickstart): library or hosted API in two minutes
- [Playground](/playground): verify a real transaction and check a signed receipt in your browser
- [Idempotent fulfillment](/docs/idempotent-order-fulfillment): the one pattern every integration needs

## Reference

- [API reference](/docs/api): \`/v1/verify\`, \`order_id\`, error codes, limits, versioning
- [Signed receipts](/docs/receipts): format, key discovery, verification, rotation
- [Library](/docs/library): \`verifyPayment\`, \`checkVerifyReceipt\`, TypeScript types
- [Chains & tokens](/docs/chains): canonical USDC contracts, RPCs, finality

## Operate

- [Self-hosting](/docs/self-hosting): Cloudflare Workers, environment, signing keys, custom domain
- [Security, threat model & limits](/docs/security): what is and isn't guaranteed

## Recipes

| Recipe | Stack |
|---|---|
| [Checkout link + polling](/docs/checkout-link-and-polling) | any backend + plain JS frontend |
| [Node / TypeScript backend](/docs/node-typescript-backend) | Node, TypeScript |
| [Verify USDC payments in Python](/docs/verify-usdc-payment-python) | Python, FastAPI, standard library |
| [Accept USDC in Next.js on Base](/docs/accept-usdc-nextjs-base) | Next.js |
| [USDC paywall for digital downloads](/docs/cloudflare-workers-usdc-paywall) | Cloudflare Workers + KV |
| [Telegram bot payments](/docs/telegram-bot-usdc-payments) | Node, Telegram |
| [Detect incoming payments without a tx hash](/docs/detect-incoming-usdc-payments) | any, \`eth_getLogs\` |
| [How on-chain verification works](/docs/how-to-verify-usdc-payment) | concepts |

## Related projects

- [paidonchain/examples](https://github.com/paidonchain/examples): starter templates
- [paidonchain/verify-payment-action](https://github.com/paidonchain/verify-payment-action): GitHub Action that verifies a payment in CI
`;
}

export function pricing(c) {
  const perCheck = (1 / c.CHECKS_PER_USDC).toString();
  const minChecks = Number(c.MIN_PURCHASE_USDC) * c.CHECKS_PER_USDC;
  return `<section class="page-head"><div class="wrap"><span class="eyebrow"><span class="pill live">Flat pricing</span> never a percentage of your sales</span>
<h1>Pricing</h1>
<p class="lead">Open core. The library and the core Worker are MIT and free forever; managed features are open source under the AGPL. The hosted API charges a flat amount per verification, paid in USDC. Planned paid plans are tiered flat monthly prices with included request caps. We never take a percentage of your payment volume.</p>
</div></section><div class="wrap"><div class="tiers tiers4">
<div class="tier"><span class="pill live">Available</span><h2>Self-hosted</h2><div class="price">$0</div><ul>
<li>MIT library and Cloudflare Worker</li><li>Unlimited verifications (your RPC limits apply)</li><li>Your own receipt signing key and domain</li><li>Community support via GitHub issues</li></ul>
<a class="btn" href="/docs/self-hosting">Self-hosting guide</a></div>
<div class="tier feature"><span class="pill live">Available</span><h2>Hosted</h2><div class="price">${c.FREE_PER_MONTH} free / month</div><ul>
<li>Then ${perCheck} USDC per verification, prepaid</li><li>Credits: send at least ${esc(c.MIN_PURCHASE_USDC)} USDC (= ${minChecks.toLocaleString("en-US")} verifications), redeem with <code>POST /v1/credits</code></li><li>All chains and tokens, signed receipts</li><li>Webhooks, double-claim protection and hosted checkout (beta), within Free plan limits</li><li>Invalid requests and RPC failures are not billed</li><li>Best effort, no SLA</li></ul>
<a class="btn primary" href="/docs/quickstart">Get a free key</a></div>
<div class="tier dim"><span class="pill planned">Opening soon</span><h2>Pro</h2><div class="price">$29 / month</div><ul>
<li>50,000 verifications a month included, then credits</li><li>10 webhook endpoints, 1,000 active watches, 1,000 open checkouts</li><li>Longer event and delivery history</li><li>Paid in USDC or USDT with a non-custodial checkout; renewal link each month, 3-day grace, never auto-debited</li></ul>
<a class="btn" href="/docs/plans-billing">How plans work</a></div>
<div class="tier dim"><span class="pill planned">Opening soon</span><h2>Business</h2><div class="price">From $149 / month</div><ul>
<li>Custom quote for high volume or custom terms</li><li>No monthly verification cap; 50 webhook endpoints</li><li>Dedicated RPC configuration</li><li>Uptime commitments only once the infrastructure supports them</li></ul>
<a class="btn" href="/contact">Ask for a quote</a></div>
</div></div>
<section class="wrap fit" aria-labelledby="fit-h">
<h2 id="fit-h">Who PaidOnChain is for</h2>
<div class="tiers">
<div class="tier"><h3>A good fit</h3><ul>
<li>Crypto-native SaaS and API businesses charging in stablecoins</li>
<li>Bots and communities (Telegram, Discord) selling access</li>
<li>Digital goods, licences and downloads</li>
<li>Pay-per-request APIs and AI agents paying with stablecoins</li>
<li>Teams that want to <strong>keep</strong> the stablecoins they receive, in their own wallets</li></ul></div>
<div class="tier"><h3>Not the right tool</h3><ul>
<li>Merchants who need payouts in fiat to a bank account</li>
<li>Businesses that need a licensed provider to convert crypto (for example under MiCA in the EU)</li>
<li>Card payments, chargebacks or buyer KYC</li>
<li>Buyers paying from any token on any chain (that needs swap and bridge routing)</li></ul>
<p class="calc-note">For those, a custodial or licensed gateway is the better choice: see our <a href="/compare">comparisons</a>.</p></div>
</div></section>
<section class="wrap" id="calculator" aria-labelledby="calc-h">
<h2 id="calc-h">Fee calculator</h2>
<p class="lead">Compare a flat per-verification price with a percentage fee on your own numbers. Presets use each provider's published headline rate (see <a href="/compare">comparisons</a> for sources); your real rate may differ.</p>
<div class="calc">
<div class="panel"><div class="f">
<div class="row2"><label><span>Monthly payment volume (USD)</span><input id="c-vol" type="number" min="0" step="100" value="20000" inputmode="decimal"></label>
<label><span>Average payment (USD)</span><input id="c-avg" type="number" min="0.01" step="1" value="40" inputmode="decimal"></label></div>
<div class="row2"><label><span>Gateway fee (%)</span><input id="c-pct" type="number" min="0" step="0.1" value="1" inputmode="decimal"></label>
<label><span>Gateway monthly minimum (USD)</span><input id="c-min" type="number" min="0" step="1" value="0" inputmode="decimal"></label></div>
<div><span class="calc-note">Headline rates:</span><div class="presets">
<button type="button" data-preset="0.5,0" aria-pressed="false">0.5%</button><button type="button" data-preset="1,0" aria-pressed="true">1%</button><button type="button" data-preset="1,99" aria-pressed="false">1% + $99 minimum</button><button type="button" data-preset="2,0" aria-pressed="false">2%</button></div></div>
<label><span>Verifications per payment <small>(retries while pending)</small></span><input id="c-checks" type="number" min="1" step="1" value="2" inputmode="numeric"></label>
</div></div>
<div class="calc-out" aria-live="polite">
<div class="stat"><span>Payments per month</span><b id="c-payments">0</b></div>
<div class="stat"><span>Percentage gateway</span><b id="c-theirs">$0</b></div>
<div class="stat"><span>PaidOnChain hosted</span><b id="c-ours">$0</b></div>
<div class="stat save"><span>Monthly difference</span><b id="c-save">$0</b></div>
<div class="stat"><span>Per year</span><b id="c-year">$0</b></div>
<p class="calc-note" id="c-note"></p>
<p class="calc-note">Network fees, conversion and payout costs are not included for either side. 1 USDC is treated as $1.</p>
</div></div></section>
<div class="page"><article>
<h2>How credits work</h2>
<ol>
<li>Send at least ${esc(c.MIN_PURCHASE_USDC)} USDC on Base or Arbitrum One to the treasury address <code class="addr">${esc(c.TREASURY)}</code>.</li>
<li>Call <code>POST /v1/credits</code> with your API key and <code>{"chain", "tx"}</code>. The payment is verified with the same code as <code>/v1/verify</code>, and each transaction can be redeemed only once.</li>
<li>Credits are added at ${c.CHECKS_PER_USDC.toLocaleString("en-US")} verifications per USDC and used after the monthly free allowance.</li>
</ol>
<p>Credits are prepaid usage of a best-effort service run by an individual maintainer, not a deposit or a stored-value account. Unused credits aren't refunded, except where the law requires it. Credits don't expire while the hosted service runs. If the hosted service is ever wound down, we'll try to give reasonable advance notice on the <a href="/changelog">changelog</a> and GitHub, and you can keep verifying with the free library or a self-hosted Worker. See the <a href="/legal/terms">terms</a>.</p>
<h2>Questions</h2>
<p>See the <a href="/faq">FAQ</a> or <a href="/contact">contact us</a>.</p>
</article></div>
<script type="module" src="${ASSETS.calculator}"></script>`;
}

export const ROADMAP = `
# Roadmap

What we're working on, in rough order. Nothing here is a commitment or comes with a date. Suggest changes in [GitHub issues](${ISSUES}).

## Shipped

- **Library 0.4.0:** \`verifyWebhook\`, \`signWebhook\` and \`parseSignatureHeader\` with TypeScript types
- **Hosted API (December 2026):** merchant console and key rotation (beta); hosted checkout with embeddable button, printable receipts and renewal links (beta); signed webhooks and confirmation watcher (beta); double-claim protection (\`claim: true\`, beta), OpenAPI 3.1 spec, Postman collection, \`llms.txt\`, live status page
- **v0.3:** 24 EVM networks, Solana, Tron and Bitcoin; USDC, USDT, EURC, DAI and native coins; bridged-token opt-in; testnets; chain directory
- **v0.2:** Ed25519-signed receipts (hosted key \`poc-2026-12\`), RPC failover and timeouts, finality options, TypeScript types, new docs site

## Now

- Opening Pro ($29/month) and Business (from $149/month): billing is built and tested, buying opens soon

## Next

- WooCommerce plugin (a payment gateway built on hosted checkout and signed webhooks)
- Ready-to-deploy Telegram and Discord paid-access bot templates
- A small Python package with the same checks and receipt verification
- More recipes: Express, Hono, Django, Go, PHP
- Additional chains once issuer-native stablecoins and reliable public RPCs exist

## Later (exploring)

- Address watching without a transaction hash (scan for incoming transfers to a merchant address)
- Accounting integrations (CSV mapping for common bookkeeping tools)
- Pro and Business plans (see [Pricing](/pricing)) once billing is ready

## Not planned

- Holding or routing funds (custody)
- Fiat on/off-ramps or card payments
- Collecting KYC data
`;

export const CHANGELOG = `
# Changelog

All notable changes to the library (\`paidonchain\` on npm), the hosted API and this site. The API stays backward compatible within \`/v1\`.

## Unreleased

**Plans and billing (built; buying opens soon)**
- Pro at $29 per 30 days and Business from $149 per month (custom quote), paid with PaidOnChain's own non-custodial stablecoin checkout
- Renewal links 3 days before the due date, a 3-day grace period, then back to Free; renewals paid in time keep the billing date; nothing is ever charged automatically
- \`GET /v1/billing\`, \`POST /v1/billing/upgrade\`, \`POST /v1/billing/cancel\`; events \`billing.plan_activated\`, \`billing.renewal_due\`, \`billing.grace_started\`, \`billing.downgraded\`, \`billing.cancelled\`
- Plan limits follow the plan you have paid for; Business has no monthly verification cap
- Console: Billing tab and account reference. Docs: [Plans & billing](/docs/plans-billing)

**Hosted API: webhooks and confirmation watcher (beta)**
- \`POST /v1/watches\`: watch a transaction until it confirms (or finalizes); one verification per watch
- Ed25519-signed webhooks (\`payment.detected\`, \`confirmed\`, \`finalized\`, \`overpaid\`, \`underpaid\`, \`failed\`, \`expired\`), verified with the public JWKS, no shared secret
- Retries with back-off (7 attempts), delivery log, replay, auto-disable after 15 consecutive failures, \`GET /v1/events\` for polling
- Plan limits enforced in one place; Free: 3 endpoints, 25 active watches

**Hosted API: checkout (beta)**
- \`POST /v1/checkouts\`: hosted, non-custodial payment pages at \`/pay/chk_…\` with QR codes, wallet links, a countdown and automatic payment detection on EVM chains and Tron (unique amounts)
- Embeddable button (\`/widget.js\`) and a no-code [checkout builder](/checkout/builder)
- Printable receipts with in-browser signature checks and signed JSON download
- Renewal links for subscriptions: \`renew_every_days\` creates the next checkout and sends \`checkout.renewal_due\`
- Events \`checkout.paid\`, \`checkout.expired\`, \`checkout.renewal_due\`

**Hosted API: console, account and plan limits**
- [Console](/console) (beta): usage and a 30-day chart, checkouts, claims, webhooks with delivery logs, events with replay, watches, CSV/JSON export, key rotation
- \`GET /v1/account\` and \`POST /v1/keys/rotate\`; usage, checkouts, claims and webhooks stay with the account when a key is rotated
- Usage and credits are now kept in each account's Durable Object: atomic under concurrency, and no longer limited by Workers KV's daily write allowance. Existing balances are carried over automatically
- Plan limits are enforced in one place; paid plans stay unavailable until they open
- Invalid chains are rejected before billing, even when the monthly allowance is used up

**Docs and site**
- Recipes: [pay-per-request APIs and AI agents (HTTP 402)](/docs/agents-pay-per-request), [Telegram and Discord paid access](/docs/bot-payment-gating), [Shopify and WooCommerce](/docs/ecommerce-shopify-woocommerce)
- Pricing: who PaidOnChain is (and is not) for; paid plans described as flat monthly prices with included caps
- Comparisons: PayRam added (pricing marked as not confirmed from a primary source); Daimo Pay trade-off explained
- PayRam comparison: fee wording from PayRam's own pages (0% core processing fee when self-hosted, optional PayFi service fees) and a note on source availability (MIT installer scripts; gateway shipped as a pre-built Docker image)
- [HTTP 402 recipe](/docs/agents-pay-per-request#paidonchain-and-x402): how the tx-hash flow relates to x402 V2 and when to use each or both
- [Chains & tokens](/docs/chains): public RPCs are not for high-volume production; Solana 1.0 retired the "mainnet beta" label (the RPC hostname is unchanged)

## v0.4.0 (December 2026, on npm)

**Added**
- \`verifyWebhook({ body, signature, keys })\`: checks an Ed25519-signed [webhook](/docs/webhooks) delivery against the public JWKS. Returns \`{ valid: true, event }\` or \`{ valid: false, reason }\`; never throws for bad input
- \`signWebhook\` (the matching signer, for self-hosted deployments), \`parseSignatureHeader\`, \`webhookSigningBytes\`, \`WEBHOOK_DOMAIN\`
- TypeScript types for all of the above (\`WebhookEvent\`, \`WebhookFailureReason\`)

No breaking changes; \`verifyPayment\` and receipt verification are unchanged from 0.3.0.

## Hosted API (2026-12-15)

Server-side only; no library release needed.

**Added**
- Double-claim protection (beta): \`"claim": true\` with \`order_id\` on \`POST /v1/verify\`. One \`(chain, tx)\` per order and API key, enforced atomically; reuse returns HTTP 409 \`ALREADY_CLAIMED\` with the original \`order_id\` and receipt, unbilled. New \`GET /v1/claims\` and \`POST /v1/claims/release\`
- \`/openapi.json\` (OpenAPI 3.1), \`/postman.json\` (Postman v2.1, also imports into Bruno and Insomnia), \`/llms.txt\`
- \`/status\`: live checks of the API, signing keys, claims ledger and every public RPC, run in your browser
- \`/v1/health\` reports \`claims.enabled\`
- Licensing: managed-service features live in \`cloud/\` under AGPL-3.0-only; the library and core stay MIT ([LICENSING.md](https://github.com/orja12/paidonchain/blob/main/LICENSING.md))

## v0.3.0 (2026-12-15, on npm)

**Added**
- Multi-chain verification: 24 EVM mainnets (Ethereum, Base, Arbitrum One, OP Mainnet, Polygon PoS, Avalanche, BNB Smart Chain, Celo, Linea, ZKsync Era, Unichain, World Chain, Ink, Sonic, Sei, HyperEVM, Monad, Plasma, Cronos, Kaia, XDC, X Layer, Plume, Morph), Solana (SPL), Tron (TRC-20) and Bitcoin, plus Ethereum, Base and Arbitrum Sepolia for sandbox testing
- Tokens: USDC, USDT, EURC and DAI from the issuers' published contract lists, checked on-chain; native coins with \`token: "native"\`
- Bridged/pegged tokens are listed but rejected with \`BRIDGED_TOKEN\` unless \`allowBridged\` / \`allow_bridged\` is set
- Per-chain default confirmations and finality rules; Solana commitment levels; Tron solidified blocks
- \`GET /v1/chains\`, \`resolveToken()\`, \`listChains()\`, \`REGISTRY\`; Solana Pay and BIP-21 links from \`paymentURI()\`
- Self-hosted Worker: \`RPC_<CHAIN>\` environment variables for private RPC providers
- Solana: requests version-1 transactions (now the majority on mainnet), falling back to version 0 for older RPC nodes
- Signed receipts include the \`token\`
- Site: chain directory with live RPC checks, per-chain pages, comparisons, use cases, fee calculator

**Unchanged**
- Existing \`/v1/verify\` calls: defaults stay USDC on Base with 3 confirmations

## v0.2.0 (2026-12)

Hosted API and docs deployed on 2026-12-14; receipt signing enabled with key \`poc-2026-12\`.

**Added**
- Optional \`order_id\` on \`POST /v1/verify\`; the response then includes a signed receipt (Ed25519) over \`(iss, chain, tx, to, min_amount, order_id, ok, code, paid, confirmations, block_number, checked_at, kid)\`
- \`GET /.well-known/paidonchain-keys.json\` (JWKS) for receipt verification and key rotation
- Library: \`checkVerifyReceipt\`, \`signReceipt\`, \`canonicalize\`, \`fromUnits\`, \`PaidOnChainError\`, TypeScript declarations
- Library: \`finality\` option (\`latest\`, \`safe\`, \`finalized\`), \`timeoutMs\`, and \`rpc\` as a list with failover; fallback public RPCs for both chains
- A third public Arbitrum One fallback RPC (\`arbitrum.drpc.org\`) to reduce intermittent rate-limit errors
- Results include \`tx\`, \`chain\`, \`blockNumber\`, \`overpaid\` and \`senders\`
- API: \`request_id\` and \`x-request-id\` on every response, \`x-paidonchain-api-version\` header, \`BODY_TOO_LARGE\`, \`BAD_ORDER_ID\`, \`BAD_FINALITY\`, \`BAD_CONFIRMATIONS\` errors, JSON 404 for unknown API routes
- New docs site: playground, API reference, receipts, self-hosting, security and limits, recipes, pricing and legal pages

**Changed**
- **Library (breaking for custom tokens only):** \`decimals\` is now required when you pass a non-canonical \`token\`. Previously 6 was assumed, which made 18-decimal tokens accept dust amounts. USDC on Base and Arbitrum is unaffected.
- Library: RPC failures (\`RPC_HTTP\`, \`RPC_TIMEOUT\`, \`RPC_BAD_RESPONSE\`, \`RPC_ERROR\`) are typed errors; invalid input throws \`BAD_*\` codes
- Library: ERC-20 \`Transfer\` logs must have exactly 3 topics; a receipt for a different tx hash is rejected
- Arbitrum's display name is now "Arbitrum One"

## v0.1.0 (2026-11-26)

- First npm release: \`verifyPayment\` and \`paymentURI\` for USDC on Base and Arbitrum
- Hosted API: \`/v1/verify\`, \`/v1/keys\`, \`/v1/usage\`, \`/v1/credits\`, \`/v1/payment-uri\` with 100 free verifications per month and prepaid USDC credits

## Docs history

- 2026-12-14: New website: 3D hero (three.js, with a static fallback), scroll-driven pipeline walkthrough, new design system, self-hosted fonts, stricter Content Security Policy, and a [third-party notices](/legal/third-party) page
- 2026-12-13: Python (FastAPI) guide; fixed a double-processing race in the "detect incoming payments" loop
- 2026-12-04: "Detect incoming USDC payments" guide and the docs index
- 2026-11-25: First guides (Next.js, Telegram bot, Cloudflare Workers paywall, how verification works)
`;

export const FAQ = [
  ["Does PaidOnChain hold or route my money?", "No. Buyers pay your address directly. PaidOnChain only reads public blockchain data and cannot move funds."],
  ["Which tokens and chains are supported?", "USDC, USDT, EURC and DAI where the issuer deploys them natively, plus native coins, on 24 EVM networks, Solana, Tron and Bitcoin. Bridged tokens (such as Binance-Peg USDT) are supported when you opt in. See the <a href=\"/chains\">chain directory</a>. Any other ERC-20/SPL/TRC-20 token works with its address and decimals."],
  ["Can a buyer fake a payment with a token called \"USDC\"?", "No. Only transfers emitted by the canonical USDC contract count. A look-alike token produces <code>NO_TRANSFER</code>."],
  ["Can one transaction pay for two orders?", "Not with the hosted API's <a href=\"/docs/api#double-claim-protection\">double-claim protection</a>: send <code>claim: true</code> with an <code>order_id</code>, and a transaction already used by another order returns <code>ALREADY_CLAIMED</code> with the original order and receipt. With the library alone, put a unique constraint on <code>(chain, tx)</code> in your database (see <a href=\"/docs/idempotent-order-fulfillment\">idempotent fulfillment</a>)."],
  ["What is a signed receipt for?", "It's a portable, signed record of what the verifier answered for a given order and transaction at a given time. You can store it, show it in a dispute, or pass it to another system that checks it offline. See <a href=\"/docs/receipts\">Signed receipts</a>."],
  ["Do I need the hosted API?", "No. The free MIT library does the same checks from your own server or browser. The hosted API saves you managing RPC endpoints and issues signed receipts."],
  ["Is there an SLA?", "No. The hosted API is best effort and runs on Cloudflare Workers with public RPC endpoints. For critical volume, self-host and use your own RPC provider."],
  ["What happens with underpayments and overpayments?", "Underpayments return <code>UNDERPAID</code> with the amount received. Overpayments return <code>ok: true</code> with <code>overpaid: true</code>. Refunding or asking for the difference is up to you."],
  ["How many confirmations should I wait for?", "The default (3) is reasonable for small amounts. For larger orders, use more confirmations or <code>finality: \"safe\"</code> / <code>\"finalized\"</code>. See <a href=\"/docs/chains#finality\">finality on L2s</a>."],
  ["Is this legal and tax advice?", "No. Accepting crypto payments may have tax, accounting and compliance implications depending on where you and your buyers are. Check with a professional."],
  ["Who builds this?", "An independent open-source maintainer. Everything is open source so you can review it."],
];

export function faqPage() {
  return `<section class="page-head"><div class="wrap"><h1>FAQ</h1><p class="lead">Short answers. Longer ones are in the <a href="/docs">docs</a>.</p></div></section><div class="page">
${FAQ.map(([q, a]) => `<details class="faq"><summary>${esc(q)}</summary><p>${a}</p></details>`).join("\n")}
<p class="after-faq">Didn't find your question? <a href="${ISSUES}" rel="noopener">Ask on GitHub</a>.</p></div>`;
}

export const PRIVACY = `
# Privacy policy

Last updated: 14 December 2026. PaidOnChain is run by an individual open-source maintainer. This describes what the PaidOnChain website and hosted API (at \`paidonchain.alrudaini-omar.workers.dev\`) process. The open-source library and self-hosted deployments don't send anything to us.

## What we store

| Data | Why | How long |
|---|---|---|
| SHA-256 hash of each API key (never the key itself) | authenticate requests | until the service ends or you ask us to delete it |
| Per-key usage: month, free verifications used, credits, total count | quotas and billing | as above |
| A SHA-256 hash of your IP address, with a counter of API keys created that day | limit key creation abuse | expires after 48 hours |
| Transaction hashes redeemed for credits | prevent redeeming one payment twice | as long as the service runs |

## What we don't store

- The bodies of \`/v1/verify\` requests (transaction hashes, addresses, amounts, \`order_id\` values) are processed in memory to answer the request and are not written to storage by our code.
- Signed receipts are returned to you and not kept by us.
- No accounts, names, emails, cookies, analytics or advertising trackers. The site stores only your theme choice in your own browser (localStorage).

## Processors

- **Cloudflare** runs the service and may keep standard request logs (such as IP address and URL) under [its privacy policy](https://www.cloudflare.com/privacypolicy/).
- **Public blockchain RPC providers** (Base, Arbitrum and PublicNode endpoints) receive the transaction hashes we look up, as do RPCs your own browser calls in the playground.

## Public blockchain data

Transactions, addresses and amounts are public on the blockchain by design. We can't remove them.

## Your rights

You can ask for your API key's data to be deleted, or ask what we hold, by opening a GitHub issue (don't post the key itself: post its first 8 characters). If you're in the EU/EEA, you also have the right to complain to your data protection authority.

## Changes

We'll note changes to this policy in the [changelog](/changelog).
`;

export const TERMS = `
# Terms of use

Last updated: 14 December 2026. These terms cover the hosted PaidOnChain API and this website, which are run by an individual open-source maintainer as a best-effort service. "We" below means that maintainer. The source code is licensed separately (MIT for the library and core, AGPL-3.0-only for managed-service features; see [Licenses](/legal/license)).

## The service

PaidOnChain reads public blockchain data and reports whether a transaction meets the criteria you supply. It is **non-custodial**: it never holds, receives on your behalf, routes or controls your funds, and it is not a payment processor, money transmitter, escrow or bank.

## Provided as is

The service is provided "as is" and "as available", **without warranty of any kind**, express or implied, including accuracy, availability, merchantability or fitness for a particular purpose. Results depend on third-party RPC providers and blockchains we don't control. You're responsible for deciding when a payment is final enough to deliver goods, and for keeping your own records.

## Free tier and availability

The free allowance, limits and features of the hosted API may change, be suspended or be discontinued at any time. There is no SLA and no guaranteed uptime. For anything critical, self-host and use your own RPC provider.

## Limitation of liability

To the maximum extent permitted by law, we aren't liable for indirect or consequential losses, lost profits, or losses caused by incorrect or delayed results, chain reorganisations, RPC failures, or misuse of the service. Our total liability is limited to the amount you paid for credits in the 12 months before the claim.

## Your responsibilities

- Keep your API key secret and call the API from your server.
- Don't use the service for unlawful purposes, to evade sanctions, or in a way that degrades it for others (for example, excessive automated traffic).
- Comply with the tax, consumer-protection and other laws that apply to your sales.

## Credits

Credits are prepaid usage of the hosted API, priced as on [Pricing](/pricing). They aren't refundable except where the law requires it, can't be transferred to another key, and have no cash value. Prices for future purchases may change; we'll note changes on the [changelog](/changelog) and aim to honour credits already bought at the price paid. If the hosted service is wound down, we'll try to give reasonable advance notice on the changelog and GitHub; the open-source library and self-hosted Worker remain available either way. No paid plan other than prepaid credits exists today, and nothing on this site is an offer of one.

## Suspension

We may suspend keys that abuse the service or break these terms.

## Changes

We may update these terms. Material changes will be announced on the [changelog](/changelog). Continued use after a change means you accept it.

## Contact

[Contact](/contact).
`;

export const LICENSE_PAGE = `
# License

PaidOnChain is open source under two licenses:

| Part | License |
|---|---|
| The \`paidonchain\` npm library (\`src/\`), the core API Worker and this documentation site | **MIT** ([LICENSE](${GITHUB}/blob/main/LICENSE)) |
| Managed-service features in \`cloud/\` (double-claim ledger, watcher and webhooks, hosted checkout, console, plan limits) | **AGPL-3.0-only** ([cloud/LICENSE](${GITHUB}/blob/main/cloud/LICENSE)) |

Installing the npm package never brings in AGPL code. Details: [LICENSING.md](${GITHUB}/blob/main/LICENSING.md).

**MIT, in short:**

You may use, copy, modify, merge, publish, distribute, sublicense and sell copies of the software, provided the copyright and permission notice is included in all copies or substantial portions. The software is provided **"as is", without warranty of any kind**.

**AGPL, in short:** you may use, modify and self-host the \`cloud/\` code; if you offer a modified version as a network service, you must make its source available to its users.

The library has **zero third-party runtime dependencies**. It uses only platform APIs (\`fetch\`, Web Crypto).

"USDC" is a trademark of Circle Internet Financial. "Base", "Arbitrum" and "Cloudflare" belong to their respective owners. PaidOnChain isn't affiliated with or endorsed by any of them.
`;

export const CONTACT = `
# Contact

PaidOnChain is maintained in public on GitHub.

- **Bugs, questions, feature requests:** [open an issue](${ISSUES})
- **Security vulnerabilities:** report privately via a [GitHub security advisory](${GITHUB}/security/advisories/new). Please don't post exploit details in public issues.
- **Data requests** (deletion of an API key's data): open an issue with the first 8 characters of the key. Never post the full key.
- **Source code:** [github.com/orja12/paidonchain](${GITHUB}) · **npm:** [paidonchain](${NPM})

There is no phone or email support. Responses are best effort.
`;
