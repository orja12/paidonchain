// Non-docs pages: home, docs index, pricing, roadmap, changelog, FAQ, legal, contact.
// Everything here must stay factual: no invented users, logos, metrics or testimonials.
import { VERSION } from "../../lib-sources.js";
import { esc } from "../md.js";
import { GITHUB, NPM, SUPPORT_EMAIL } from "../layout.js";
import { POSTER, PIPELINE, ILLUSTRATIONS as IL } from "./art.js";
import { ASSETS } from "../assets.js";
import { highlight } from "../md.js";
import { REGISTRY } from "../../../src/registry.js";

const ISSUES = GITHUB + "/issues";
// private channel: a mailto link with the subject filled in (never ask for the API key)
const mail = subject => `mailto:${SUPPORT_EMAIL}?subject=${encodeURIComponent(subject).replace(/\(/g, "%28").replace(/\)/g, "%29")}`;

const codeBox = (label, lang, src) => `<div class="code"><div class="code-bar"><span>${label}</span><button class="cp" type="button" aria-label="Copy code">Copy</button></div><pre><code>${highlight(src, lang)}</code></pre></div>`;

const STORY = [
  { kicker: "01 · On-chain transfer", title: "The buyer pays your address. Directly.", body: "Any wallet, on Ethereum, Base, Solana, Tron and 20+ other networks. No processor sits in the middle and nothing is held in custody: the coin or token moves from the buyer to you, and the chain records the transfer.", points: ["Issuer contracts for named tokens (USDC, USDT, EURC, DAI); any other token by contract address and decimals", "Works with any wallet or exchange withdrawal", "EIP-681 links and QR codes via <code>paymentURI()</code>"],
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
  { kicker: "04 · Offline check & fulfilment", title: "Verify offline. Fulfil exactly once.", body: "Anyone holding the public key can verify the receipt with zero dependencies. Send <code>claim: true</code> and the hosted API refuses to let one transaction pay for two orders; a unique <code>(chain, tx)</code> in your database is the second guard. Then you deliver.", points: ["<code>checkVerifyReceipt()</code> runs in Node, Workers and browsers", "Receipts are evidence, not a lock", "The idempotent-fulfilment recipe covers the rest"],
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
  ["canonical", "Issuer-native tokens only", "Only the issuer's own contract or mint counts (Circle, Tether, Sky). Look-alike tokens produce <code>NO_TRANSFER</code>; bridged versions need <code>allow_bridged</code>."],
  ["receipts", "Ed25519 receipts", "Optional signed receipts bound to <code>order_id</code>, with JWKS key discovery and rotation through <code>kid</code>."],
  ["selfhost", "Self-host in minutes", "Deploy the same Worker to your Cloudflare account, with your own domain, signing key and RPCs. MIT licensed."],
];

/** Supported networks and tokens for the home page, generated from the registry so it cannot drift from the code. */
function networks() {
  const main = Object.entries(REGISTRY).filter(([, c]) => !c.testnet);
  const chip = ([k, c]) => `<li><a href="/chains/${k}">${esc(c.name)}</a></li>`;
  const evm = main.filter(([, c]) => c.family === "evm"), other = main.filter(([, c]) => c.family !== "evm" && !c.proof), proof = main.filter(([, c]) => c.proof);
  const tokens = [...new Set(main.flatMap(([, c]) => Object.entries(c.tokens).filter(([, t]) => t.kind === "native").map(([s]) => s)))];
  const coins = [...new Set(main.filter(([, c]) => c.family !== "tron").map(([, c]) => c.native.symbol))];
  return `<section class="band" id="networks" aria-labelledby="net-h"><div class="wrap">
<div class="sec-head reveal"><span class="kicker">Supported networks</span><h2 id="net-h">${main.length} networks and what you can verify on each.</h2><p>This list is generated from the registry the code runs on. Contract addresses, confirmations and RPCs are in the <a href="/chains">chain directory</a>.</p></div>
<div class="nets reveal">
<div class="nets-row"><h3>EVM networks <span>${evm.length}</span></h3><ul class="net-list">${evm.map(chip).join("")}</ul></div>
<div class="nets-row"><h3>Other public ledgers <span>${other.length}</span></h3><ul class="net-list">${other.map(chip).join("")}</ul></div>
<div class="nets-row"><h3>Private ledger <span>${proof.length}</span></h3><ul class="net-list">${proof.map(chip).join("")}</ul><p class="nets-note">Monero hides amounts and recipients, so each check needs a payment proof from the payer (their transaction key), or your own view key when you run the library yourself. The hosted API never takes a view key. <a href="/docs/monero">How Monero verification works</a></p></div>
<div class="nets-row"><h3>Tokens</h3><ul class="net-list tokens">${tokens.map(t => `<li><span class="tok native">${esc(t)}</span></li>`).join("")}${coins.map(t => `<li><span class="tok coin">${esc(t)}</span></li>`).join("")}</ul><p class="nets-note">Stablecoins from the issuer's own contract (Circle, Tether, Sky), each network's native coin, and any other token by contract address and decimals. Bridged versions are opt-in.</p></div>
</div>
<div class="ctas"><a class="btn" href="/chains">See every network and token</a><a class="btn ghost" href="/docs/chains">Addresses and RPCs</a></div>
</div></section>`;
}

export function home() {
  return `<section class="hero" aria-labelledby="hero-h">
<div class="hero-bg" aria-hidden="true"></div>
<div class="hero-stage" data-src="${ASSETS.hero}">
${POSTER}
<canvas aria-label="Animated illustration: crypto transfers from many chains flow into a verifier that stamps an Ed25519 receipt" role="img"></canvas>
<span class="hero-label" data-p="[-3.55,3.25,-1.2]"><i class="lb-b"></i>24 EVM chains</span>
<span class="hero-label" data-p="[-3.55,-3.25,-0.9]"><i class="lb-a"></i>Solana · Tron · Bitcoin · Monero</span>
<span class="hero-label" data-p="[0,1.95,0]">/v1/verify</span>
<span class="hero-label" data-p="[4.35,-1.5,0.2]">Ed25519 receipt</span>
</div>
<div class="hero-fade" aria-hidden="true"></div>
<div class="wrap"><div class="copy">
<span class="eyebrow"><span class="pill live">v${VERSION.split(".").slice(0, 2).join(".")} · MIT</span> Stablecoins · native coins · any token on <a href="#networks">28 networks</a>, Monero included</span>
<h1 id="hero-h">Verify on-chain payments <span class="grad">without a heavy gateway.</span></h1>
<p class="sub">One call tells you whether a transaction really paid your address at least the amount you asked, in USDC, USDT, EURC, DAI, the native coin or any token by contract address and decimals, with enough confirmations. Optional Ed25519-signed receipts give you a verifiable record per order. PaidOnChain never holds funds.</p>
<div class="ctas"><a class="btn primary" href="/playground">Try the verifier <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" aria-hidden="true"><path d="M5 12h14M13 6l6 6-6 6"/></svg></a><a class="btn" href="/docs">Read the docs</a><a class="btn ghost" href="/docs/self-hosting">Self-host</a></div>
<div class="install"><span><b>$</b> npm install paidonchain</span></div>
</div></div>
<a class="scroll-cue" href="#how">How it works</a>
</section>

${networks()}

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
<li>Only the issuer's own token contract counts, so fake "USDC" or "USDT" tokens are ignored</li>
<li>Transfers to your address in the tx are summed against your minimum</li>
<li>Confirmation depth, and optionally L2 <code>safe</code>/<code>finalized</code> status</li>
<li>RPC timeouts, failover and malformed responses are errors, never "paid"</li>
<li>Monero: the payer's proof really opens the transaction, and the hidden amount matches its on-chain commitment</li>
</ul></div>
<div class="card reveal"><h3>Your application's job</h3><ul class="cross">
<li>Refusing a tx that already paid another order (unique key in your DB)</li>
<li>Matching a payment to an order (ask for the tx hash, or use unique amounts)</li>
<li>Refunds, under- and over-payments: on-chain transfers have no chargebacks</li>
<li>Tax, invoicing, sanctions screening and KYC where your obligations require them</li>
<li>Trusting the RPC: use your own provider for high-value orders</li>
<li>Monero: getting the payer's transaction key or proof, and keeping your view key on your own machine</li>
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

PaidOnChain verifies that an on-chain transaction paid your address at least a given amount in a stablecoin, the native coin or any token by contract address and decimals, on EVM chains, Solana, Tron or Bitcoin, and on [Monero](/docs/monero) with a payment proof. Start with the quickstart, then read the idempotent fulfillment recipe before you go live.

## Start here

- [Quickstart](/docs/quickstart): library or hosted API in two minutes
- [Playground](/playground): verify a real transaction and check a signed receipt in your browser
- [Idempotent fulfillment](/docs/idempotent-order-fulfillment): the one pattern every integration needs

## Reference

- [API reference](/docs/api): \`/v1/verify\`, \`order_id\`, error codes, limits, versioning
- [Signed receipts](/docs/receipts): format, key discovery, verification, rotation
- [Library](/docs/library): \`verifyPayment\`, \`checkVerifyReceipt\`, TypeScript types
- [Chains & tokens](/docs/chains): issuer token contracts, RPCs, finality
- [Monero (XMR)](/docs/monero): payment proofs, view keys and limits

## Operate

- [Self-hosting](/docs/self-hosting): Cloudflare Workers, environment, signing keys, custom domain
- [Security, threat model & limits](/docs/security): what is and isn't guaranteed

## Recipes

| Recipe | Stack |
|---|---|
| [Checkout link + polling](/docs/checkout-link-and-polling) | any backend + plain JS frontend |
| [Node / TypeScript backend](/docs/node-typescript-backend) | Node, TypeScript |
| [Verify USDC payments in Python](/docs/verify-usdc-payment-python) | Python, FastAPI, standard library |
| [Verify any token by contract address](/docs/verify-erc20-token-payment-by-contract-address) | any backend; ERC-20, SPL and TRC-20 |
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
<p class="lead">Open core. The library and the core Worker are MIT and free forever; managed features are open source under the AGPL. The hosted API charges a flat amount per verification, paid in USDC. Paid plans are tiered flat monthly prices with included request caps. We never take a percentage of your payment volume.</p>
</div></section><div class="wrap"><div class="tiers tiers4">
<div class="tier"><span class="pill live">Available</span><h2>Self-hosted</h2><div class="price">$0</div><ul>
<li>MIT library and Cloudflare Worker</li><li>Unlimited verifications (your RPC limits apply)</li><li>Your own receipt signing key and domain</li><li>Community support via GitHub issues</li></ul>
<a class="btn" href="/docs/self-hosting">Self-hosting guide</a></div>
<div class="tier feature"><span class="pill live">Available</span><h2>Hosted</h2><div class="price">${c.FREE_PER_MONTH} free / month</div><ul>
<li>Then ${perCheck} USDC per verification, prepaid</li><li>Credits: send at least ${esc(c.MIN_PURCHASE_USDC)} USDC (= ${minChecks.toLocaleString("en-US")} verifications), redeem with <code>POST /v1/credits</code></li><li>All chains and tokens, signed receipts</li><li>Webhooks, double-claim protection and hosted checkout (beta), within Free plan limits</li><li>Prepaid meters for agents: 5 payers, 10,000 debits a month</li><li>Invalid requests and RPC failures are not billed</li><li>Best effort, no SLA</li></ul>
<a class="btn primary" href="/docs/quickstart">Get a free key</a></div>
<div class="tier${c.billingOpen ? "" : " dim"}">${c.billingOpen ? '<span class="pill live">Available</span>' : '<span class="pill planned">Opening soon</span>'}<h2>Pro</h2><div class="price">$29 / month</div><ul>
<li>50,000 verifications a month included, then credits</li><li>10 webhook endpoints, 1,000 active watches, 1,000 open checkouts</li><li>Prepaid meters: 1,000,000 debits a month</li><li>Longer event and delivery history</li><li>Paid in USDC or USDT with a non-custodial checkout; renewal link each month, 3-day grace, never auto-debited</li></ul>
${c.billingOpen ? '<a class="btn primary" href="/console#billing">Upgrade in the console</a> <a class="btn" href="https://buy.stripe.com/28E9ASfQC6ol1kpgpjbQY00" target="_blank" rel="noopener">Pay with card</a> <a class="btn" href="/docs/plans-billing">How plans work</a>' : '<a class="btn" href="/docs/plans-billing">How plans work</a>'}</div>
<div class="tier${c.billingOpen ? "" : " dim"}">${c.billingOpen ? '<span class="pill live">By quote</span>' : '<span class="pill planned">Opening soon</span>'}<h2>Business</h2><div class="price">From $149 / month</div><ul>
<li>Custom quote for high volume or custom terms</li><li>No monthly verification or meter debit cap; 50 webhook endpoints</li><li>Xero, QuickBooks and Fiken exports</li><li>Limits, period and price agreed in the quote; paid like Pro</li><li>Uptime commitments only once the infrastructure supports them</li></ul>
<a class="btn" href="/contact">Ask for a quote</a>${c.billingOpen ? ' <a class="btn" href="https://buy.stripe.com/8x2fZg8oa5khbZ35KFbQY01" target="_blank" rel="noopener">Pay with card</a>' : ''}</div>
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

- **Paid plans (December 2026):** Pro ($29 per 30 days) and Business (by quote), paid with non-custodial stablecoin checkout; self-service account deletion
- **MCP Registry (December 2026):** \`paidonchain-mcp\` listed as \`io.github.orja12/paidonchain\` (library 0.5.2, on npm)
- **Library 0.5.0 (on npm):** receipt v2 with journal and statements, Hono / Express / Next.js middleware, \`paidonchain-mcp\`, \`paidonchain/x402\` and the mock chain
- **Library 0.4.0:** \`verifyWebhook\`, \`signWebhook\` and \`parseSignatureHeader\` with TypeScript types
- **Hosted API (December 2026):** merchant console and key rotation (beta); hosted checkout with embeddable button, printable receipts and renewal links (beta); signed webhooks and confirmation watcher (beta); double-claim protection (\`claim: true\`, beta), OpenAPI 3.1 spec, Postman collection, \`llms.txt\`, live status page
- **v0.5 (December 2026):** own domain (paidonchain.dev); finality guardrails; receipt v2 with a per-account hash chain and signed monthly statements; prepaid meters with spend tokens; ordered events and a live stream; server-side address watching; risk signals; batch verification; x402 settlement checks; reconciliation and accounting exports
- **v0.4:** webhook signature verification in the library (\`verifyWebhook\`)
- **v0.3:** 24 EVM networks, Solana, Tron and Bitcoin; USDC, USDT, EURC, DAI and native coins; bridged-token opt-in; testnets; chain directory
- **v0.2:** Ed25519-signed receipts (hosted key \`poc-2026-12\`), RPC failover and timeouts, finality options, TypeScript types, new docs site

## Now

- Monero (XMR) verification with payer proofs, and view keys for self-hosting (in review)
- Testing the Xero, QuickBooks and Fiken exports against real imports

## Next

- WooCommerce plugin (a payment gateway built on hosted checkout and signed webhooks)
- Ready-to-deploy Telegram and Discord paid-access bot templates
- A small Python package with the same checks and receipt verification
- More recipes: Django, Go, PHP
- Additional chains once issuer-native stablecoins and reliable public RPCs exist

## Not planned

- Holding or routing funds (custody)
- Fiat on/off-ramps or card payments
- Collecting KYC data
`;

export const CHANGELOG = `
# Changelog

All notable changes to the library (\`paidonchain\` on npm), the hosted API and this site. The API stays backward compatible within \`/v1\`.

## v0.6.0 (2026-12-28, on npm)

- **Monero (XMR):** \`chain: "monero"\` verifies a payment with the payer's transaction key (\`txKey\`) or an \`OutProofV2\` payment proof (\`txProof\`, optionally bound to a message such as your order id), or with your own private view key (\`viewKey\`) when you run the library yourself. Standard addresses, subaddresses and integrated addresses. See [Monero](/docs/monero)
- The hosted API takes \`tx_key\` or \`tx_proof\` on \`POST /v1/verify\` and refuses \`view_key\` (\`VIEW_KEY_NOT_ACCEPTED\`). Watches, address watching, hosted checkout and meters do not cover Monero and say so (\`UNSUPPORTED\`)
- New result codes \`PROOF_MISMATCH\` and \`TIME_LOCKED\`; new errors \`PROOF_REQUIRED\`, \`BAD_TX_KEY\`, \`BAD_TX_PROOF\`, \`BAD_VIEW_KEY\`, \`UNSUPPORTED_TX\`. \`listChains()\` and \`/v1/chains\` gain a \`proof\` field (null except on Monero)
- New exports: \`parseMoneroAddress\`; \`paymentURI\` builds \`monero:\` links
- Home page lists every supported network and token, generated from the registry

## Privacy policy (2026-12-29)

- The [privacy policy](/legal/privacy) now says that we count visits with Cloudflare Web Analytics, without cookies. The counter is blocked on every page that handles an API key or a payment

## Hosted API (2026-12-24)

Server-side only; no library release needed.

- Pay per call with [x402](/docs/smart-accounts-x402#pay-per-call-with-x402): \`POST /v1/verify\` without an API key can be paid with 0.001 USDC on Base (x402 version 2). Terms are at \`/.well-known/x402\`; \`/v1/health\` reports \`x402.enabled\`
- **Changed:** where x402 is enabled, \`POST /v1/verify\` without an \`Authorization\` header answers 402 with the price instead of 401. An invalid key is still 401, and nothing changes for requests with a key

## Site (December 2026)

- New [account page](/account): plan, monthly usage, credits, account reference, key rotation and account deletion in one place, linked from the header. No API changes

## v0.5.2 (2026-12-18, on npm)

- Package, MCP Registry and site descriptions now say what PaidOnChain verifies: stablecoins, native coins and any token (by contract address and decimals) on 27 networks
- MCP server: \`verify_payment\` takes \`decimals\`, so any token's contract address works (before, only listed tokens did); the server's instructions describe all supported payments

## v0.5.1 (2026-12-16, on npm)

**Packaging only (no API or behaviour changes)**
- \`mcpName\` in \`package.json\` and a \`server.json\` for the official MCP Registry; \`paidonchain-mcp\` is listed there as [\`io.github.orja12/paidonchain\`](https://registry.modelcontextprotocol.io/v0.1/servers?search=io.github.orja12/paidonchain) (any MCP client: \`npx -y paidonchain\`)

**Site**
- Playground: a statement & receipt-chain verifier (panel 3) checks version 2 receipts, their hash chain and signed monthly statements in the browser, with a demo month and a tamper button ([try it](/playground#audit))

## v0.5.0 (2026-12-16, on npm)

**Address watching, ordered events and risk signals (hosted)**
- \`POST /v1/addresses\`: register your own receiving addresses; incoming issuer-token (and, with your own RPC, native) transfers are found, verified and matched to open checkouts or meters, else \`payment.unmatched\` ([guide](/docs/address-watching))
- Events are numbered per account (\`seq\`): \`GET /v1/events?after=<seq>\` and the \`GET /v1/stream\` server-sent events stream; webhooks carry \`Idempotency-Key\`; \`webhook.endpoint_failing\` and \`webhook.endpoint_disabled\` ([details](/docs/webhooks#ordered-events-cursor-and-live-stream))
- Non-blocking risk signals with evidence: \`risk.spoofed_token\`, \`risk.address_poisoning\`, \`risk.spike\`, \`risk.reused_tx\` ([details](/docs/address-watching#risk-signals))
- Month close: \`GET /v1/reconciliation\` (matched, overpaid, underpaid, unmatched, reverted) and \`GET /v1/exports\` (CSV; Xero, QuickBooks and Fiken on Business), valued only at face value or with a rate you supply ([guide](/docs/reconciliation))
- \`POST /v1/verify/batch\` (up to 100, billed per item) and \`POST /v1/x402/verify\`; library \`paidonchain/x402\` ([docs](/docs/smart-accounts-x402))

**Developer kit (library 0.5.0)**
- Middleware with no dependencies: \`paidonchain/hono\`, \`paidonchain/express\`, \`paidonchain/next\` (\`paywall\`, \`requireReceipt\`, \`withPaywall\`, \`withReceipt\`): 402 challenges, transfers verified and claimed per request, spend-token debits, receipts in \`x-payment-receipt\`, fail-closed when unreachable ([docs](/docs/library#middleware-paywall-and-requirereceipt))
- \`paidonchain-mcp\`: an MCP server with \`verify_payment\`, \`check_receipt\`, \`create_checkout\`, \`top_up\` and \`meter_balance\` ([setup](/docs/agents-pay-per-request#middleware-and-mcp))
- \`chain: "mock"\` and \`createMockChain()\`: test confirmations, finality, failures, reorgs and fake tokens without a testnet ([docs](/docs/library#testing-with-the-mock-chain))

**Prepaid meters for agents**
- Top up once, debit per call: \`POST /v1/meters/{payer}/topups\` verifies a stablecoin transfer to your own address and credits it (the transaction is claimed, so it tops up once); \`POST /v1/meters/{payer}/debit\` debits with an \`idempotency_key\` and returns a signed debit receipt, or 402 with top-up options
- Spend tokens with per-call and per-day limits, expiry and revocation (\`POST /v1/meters/debit\`); top-ups reverted after crediting are taken back (\`meter.topup_reverted\`)
- Plan limits: Free 5 payers and 10,000 debits a month, Pro 10,000 payers and 1,000,000 debits, Business no debit cap ([guide](/docs/agents-pay-per-request#prepaid-meters))

**Receipt v2, journal and statements**
- Hosted receipts are now version 2: audit fields (\`from\`, \`senders\`, \`token_address\`, \`decimals\`, \`block_hash\`, \`block_time\`, \`log_index\`, \`finality\`, \`account\`, \`request_digest\`) and a per-account hash chain (\`seq\`, \`prev\`), signed under their own prefix
- \`GET /v1/journal\` lists your receipts in order; \`GET /v1/statements/YYYY-MM\` signs a month (count, seq range, chain anchor and head, Merkle root) for offline audits ([receipts](/docs/receipts#journal-and-statements))
- Library 0.5.0: \`checkVerifyReceipt\` accepts version 2; new \`verifyReceiptChain\`, \`checkStatement\`, \`receiptHash\`, \`merkleRoot\`; verification results carry \`tokenAddress\`, \`decimals\`, \`blockHash\`, \`blockTime\`, \`logIndex\` (and \`details: true\` looks up the EVM block time). Until you upgrade, send \`receipt_version: 1\` to keep version 1 receipts
- Fixed: a per-request usage snapshot could be stored with the account record and shown later

**Finality guardrails**
- Every payment accepted at "confirmed" (watches, hosted checkouts, \`POST /v1/verify\` with \`claim: true\`) is checked again at the chain's finality horizon: \`payment.finalized\`, or \`payment.reverted\` if it failed, stopped paying or disappeared (3 misses in a row), or \`payment.finality_unresolved\` after 48 hours
- Claims carry \`finality\` (\`confirmed\`, \`finalized\`, \`reverted\`); a reverted claim keeps its lock
- Checkouts take \`fulfill_at: "finalized"\` to become paid only once final; a paid checkout whose payment is reverted becomes \`reverted\` (\`checkout.reverted\`)
- Note: endpoints subscribed to all events now also receive \`payment.finalized\` for confirmed payments

**Plans open, account deletion, legal updates**
- The site and hosted API now live at **paidonchain.dev**; private support, billing, Business quotes and security reports at [support@paidonchain.dev](mailto:support@paidonchain.dev?subject=PaidOnChain%20support)
- Paid plans are open: buy Pro from the [console](/console#billing); [Pricing](/pricing) shows whether buying is open on the deployment you're using
- Console Billing tab: shows "Current plan: Pro" with the renewal date and a "Pay renewal now (+30 days)" link; a cancelled plan can be resumed, adding 30 days to the current end date
- Fixed: after a renewal paid during the grace period, the next renewal link now follows the plan's due date instead of the payment date
- \`DELETE /v1/account\` and *Delete account* in the console: stops plan renewals, then removes all of the account's data and its key
- [Privacy policy](/legal/privacy) rewritten to list exactly what the hosted API stores and for how long; [Terms](/legal/terms) gain a Paid plans section; [Contact](/contact) has a prefilled Business quote request
- [Playground](/playground): paste a block explorer link instead of a hash (the chain is picked for you); advanced and hosted-API settings sit in collapsed panels; receipts are checked against the published keys automatically
- Playground: drop or upload a receipt \`.json\` file to check it at once; "Verify this receipt →" hands a hosted-API receipt to the receipt verifier; pre-filled links (\`/playground?chain=base&token=USDC&tx=…&to=…&min=19.5\`, plus \`bridged\`, \`confirmations\`, \`finality\`) and a "Copy shareable link" button. API keys are never read from or written to links
- Quickstart covers every supported stablecoin and chain and explains \`claim: true\` for idempotent fulfillment; the docs badge follows the published library version

**Plans and billing**
- Pro at $29 per 30 days and Business from $149 per month (custom quote), paid with PaidOnChain's own non-custodial stablecoin checkout
- Renewal links 3 days before the due date, a 3-day grace period, then back to Free; renewals paid in time keep the billing date; nothing is ever charged automatically
- \`GET /v1/billing\`, \`POST /v1/billing/upgrade\`, \`POST /v1/billing/cancel\`; events \`billing.plan_activated\`, \`billing.renewal_due\`, \`billing.grace_started\`, \`billing.downgraded\`, \`billing.cancelled\`
- Plan limits follow the plan you have paid for; Business has no monthly verification cap
- Console: Billing tab and account reference. Docs: [Plans & billing](/docs/plans-billing)

**Hosted API: webhooks and confirmation watcher (beta)**
- \`POST /v1/watches\`: watch a transaction until it confirms (or finalizes); one verification per watch
- Ed25519-signed webhooks (\`payment.detected\`, \`confirmed\`, \`finalized\`, \`overpaid\`, \`underpaid\`, \`failed\`, \`expired\`), verified with the public JWKS, no shared secret
- Retries with back-off (7 attempts), delivery log, replay, auto-disable after 15 consecutive failures, ordered \`GET /v1/events?after=\` cursor, \`GET /v1/stream\` (server-sent events), endpoint warning and disable events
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
- Plan limits are enforced in one place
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
  ["Does PaidOnChain hold or route my money?", "No. Buyers pay your address directly. PaidOnChain only reads blockchain data and cannot move funds."],
  ["Which tokens and chains are supported?", "USDC, USDT, EURC and DAI where the issuer deploys them natively, plus native coins, on 24 EVM networks, Solana, Tron and Bitcoin, and XMR on Monero with a payment proof from the payer (<a href=\"/docs/monero\">why</a>). Bridged tokens (such as Binance-Peg USDT) are supported when you opt in. See the <a href=\"/chains\">chain directory</a>. Any other ERC-20/SPL/TRC-20 token works with its address and decimals."],
  ["How can you verify Monero if the chain is private?", "Not by reading the chain: Monero hides amounts, recipients and senders. The payer gives you the transaction key (or a payment proof) from their wallet, and PaidOnChain uses it to check that the transaction really contains an output for your address with the amount you expect. If you run the library yourself you can use your own view key instead. The hosted API refuses view keys, because a view key reveals every payment a wallet receives. See <a href=\"/docs/monero\">Monero</a>."],
  ["Can a buyer fake a payment with a token called \"USDC\"?", "No. Only transfers from the issuer's own contract or mint count (Circle, Tether, Sky). A look-alike token produces <code>NO_TRANSFER</code>, and bridged versions are refused unless you set <code>allow_bridged</code>."],
  ["Can one transaction pay for two orders?", "Not with the hosted API's <a href=\"/docs/api#double-claim-protection\">double-claim protection</a>: send <code>claim: true</code> with an <code>order_id</code>, and a transaction already used by another order returns <code>ALREADY_CLAIMED</code> with the original order and receipt. With the library alone, put a unique constraint on <code>(chain, tx)</code> in your database (see <a href=\"/docs/idempotent-order-fulfillment\">idempotent fulfillment</a>)."],
  ["What is a signed receipt for?", "It's a portable, signed record of what the verifier answered for a given order and transaction at a given time. You can store it, show it in a dispute, or pass it to another system that checks it offline. See <a href=\"/docs/receipts\">Signed receipts</a>."],
  ["Do I need the hosted API?", "No. The free MIT library does the same checks from your own server or browser. The hosted API saves you managing RPC endpoints, and adds signed receipts, double-claim protection, webhooks, hosted checkout and the console."],
  ["Is there an SLA?", "No. The hosted API is best effort and runs on Cloudflare Workers with public RPC endpoints. For critical volume, self-host and use your own RPC provider."],
  ["What happens with underpayments and overpayments?", "Underpayments return <code>UNDERPAID</code> with the amount received. Overpayments return <code>ok: true</code> with <code>overpaid: true</code>. Refunding or asking for the difference is up to you."],
  ["How many confirmations should I wait for?", "The default (3) is reasonable for small amounts. For larger orders, use more confirmations or <code>finality: \"safe\"</code> / <code>\"finalized\"</code>. See <a href=\"/docs/chains#finality\">finality on L2s</a>."],
  ["How do paid plans work?", "Pro is $29 per 30 days and Business is priced by quote. You pay with a non-custodial stablecoin checkout, straight to PaidOnChain's wallet. Nothing is charged automatically: a renewal link arrives 3 days before the period ends, and if it isn't paid the account returns to Free after a 3-day grace period. See <a href=\"/docs/plans-billing\">Plans &amp; billing</a>."],
  ["What data does the hosted API keep, and can I delete it?", "Only what your account creates: claims, watches, events, webhooks, checkouts, usage and plan history. Plain verifications aren't stored. You can delete everything, including the key, in the <a href=\"/console#keys\">console</a> or with <code>DELETE /v1/account</code>. See the <a href=\"/legal/privacy\">privacy policy</a>."],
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

Last updated: 29 December 2026. PaidOnChain is run by an individual open-source maintainer. This describes what the PaidOnChain website and hosted API (at \`paidonchain.dev\`) process. The open-source library and self-hosted deployments don't send anything to us.

## What we store

Everything below belongs to an **account** (one per API key, kept when you rotate the key) and is stored in that account's own storage on Cloudflare.

| Data | Why | How long |
|---|---|---|
| SHA-256 hash of your API key (never the key itself), account reference | authenticate requests; route your checkout pages | until you delete the account |
| Usage, credits, plan, and plan payment history (network, transaction hash, dates) | quotas and billing | until you delete the account |
| Claims you create with \`claim: true\`: chain, transaction hash, \`order_id\`, verification result, signed receipt | double-claim protection | until you release them or delete the account |
| Watches: chain, transaction hash, receiving address, token, amount, \`order_id\`, last result | confirmation watcher | until you delete the account |
| Events and the webhook delivery log: event payloads (the data above), your webhook URLs, HTTP status codes and errors | webhooks, retries, replay | the most recent events per your plan (500 on Free) |
| Checkouts: title, description, amount, your receiving addresses, \`order_id\`, \`customer_ref\`, \`metadata\`, the transaction a buyer submitted, the receipt | hosted checkout pages and receipts | until you delete the account |
| A SHA-256 hash of your IP address, with a counter of API keys created that day | limit key creation abuse | 48 hours |
| Transaction hashes redeemed for credits | prevent redeeming one payment twice | as long as the service runs |
| Calls paid with x402 (no account): payer address, payment id, hashes of the request and signature, settlement transaction, and the answer | never charge twice for one payment, and return the answer again if it was lost | the answer for about 24 hours, the rest for about 30 days |
| A SHA-256 hash of your IP address and the payer address, with a counter of unpaid x402 attempts | limit abuse | about 10 minutes |

## What we don't store

- Plain verifications (\`/v1/verify\` with an API key and without \`claim: true\`): the request is processed in memory and not written to storage. Signed receipts from plain verifications are returned to you and not kept.
- Buyers on checkout pages: we store only the transaction they submit. No names, emails or accounts.
- No cookies or advertising trackers. The site keeps your theme choice in your browser (localStorage), and the account page, console and checkout builder keep your API key in that browser tab only (sessionStorage).

**Merchants:** \`customer_ref\` and \`metadata\` are stored as you send them. Use opaque ids there, not personal data such as names or emails.

## Processors

- **Cloudflare** runs the service and stores the data above, and may keep standard request logs (such as IP address and URL) under [its privacy policy](https://www.cloudflare.com/privacypolicy/). We also use Cloudflare Web Analytics to count visits: a small script sends Cloudflare the page address, the page you came from and loading times, without cookies or anything stored in your browser. It is blocked on the account page, the console, the checkout builder, checkout pages and receipts.
- **Coinbase Developer Platform** receives the signed payment (payer address, amount, signature) when you pay for a call with x402, to check and settle it.
- **Public blockchain RPC providers** (listed per network in the [chain directory](/chains)) receive the transaction hashes and addresses we look up. Pages that check the chain from your browser (checkout pages, the playground, the status page and the chain directory) call them directly, so they also see your IP address.

## Public blockchain data

Transactions, addresses and amounts are public on the blockchain by design. We can't remove them.

## Your rights

- **Delete everything:** on your [account page](/account) or in the [console](/console#keys) (*Key* tab, *Delete account*) or with \`DELETE /v1/account\`. This removes all data listed above for the account and the key itself.
- **Questions or what we hold:** email [${SUPPORT_EMAIL}](${mail("Data request")}) with your **account reference** (shown on your [account page](/account)), or open a [GitHub issue](${ISSUES}) if you don't mind it being public. Never send your API key.
- If you're in the EU/EEA, you also have the right to complain to your data protection authority.

## Changes

We'll note changes to this policy in the [changelog](/changelog).
`;

export const TERMS = `
# Terms of use

Last updated: 15 December 2026. These terms cover the hosted PaidOnChain API and this website, which are run by an individual open-source maintainer as a best-effort service. "We" below means that maintainer. The source code is licensed separately (MIT for the library and core, AGPL-3.0-only for managed-service features; see [Licenses](/legal/license)).

## The service

PaidOnChain reads public blockchain data and reports whether a transaction meets the criteria you supply. It is **non-custodial**: it never holds, receives on your behalf, routes or controls your funds, and it is not a payment processor, money transmitter, escrow or bank. Hosted checkout pages ask buyers to pay **your** addresses directly.

## Provided as is

The service is provided "as is" and "as available", **without warranty of any kind**, express or implied, including accuracy, availability, merchantability or fitness for a particular purpose. Results depend on third-party RPC providers and blockchains we don't control. You're responsible for deciding when a payment is final enough to deliver goods, and for keeping your own records.

## Availability

The free allowance, limits and features of the hosted API may change, be suspended or be discontinued. There is no SLA and no guaranteed uptime on any plan unless a Business quote says otherwise in writing. For anything critical, self-host and use your own RPC provider.

## Paid plans

- **Prices** are on [Pricing](/pricing): Pro is $29 per 30-day period; Business is priced by quote (ask at [${SUPPORT_EMAIL}](${mail("Business quote request")})), and the quote's terms apply alongside these.
- **Paying:** you pay by sending USDC or USDT to the address shown on the plan's checkout page. The plan starts when the payment is confirmed on chain. We never debit you automatically and never hold payment details.
- **Renewal:** a renewal link is created 3 days before the period ends. Paying it continues the plan from the end of the current period. If it is not paid, the plan stays active for a 3-day grace period, after which the account returns to the Free plan. No data is deleted when that happens.
- **Cancelling:** you can stop renewals at any time in the console or with \`POST /v1/billing/cancel\`; the plan stays active until the end of the period you paid for.
- **Refunds:** on-chain payments are final, and plan payments aren't refundable except where the law requires it.
- **Price changes** apply to future periods only and will be announced on the [changelog](/changelog) before they take effect.

## Credits

Credits are prepaid usage of the hosted API, priced as on [Pricing](/pricing). They aren't refundable except where the law requires it, can't be transferred to another account, and have no cash value. Prices for future purchases may change; we'll note changes on the [changelog](/changelog) and aim to honour credits already bought at the price paid.

## Winding down

If the hosted service is wound down, we'll try to give reasonable advance notice on the changelog and GitHub; the open-source library and self-hosted Worker remain available either way.

## Limitation of liability

To the maximum extent permitted by law, we aren't liable for indirect or consequential losses, lost profits, or losses caused by incorrect or delayed results, chain reorganisations, RPC failures, or misuse of the service. Our total liability is limited to the amount you paid for credits and plans in the 12 months before the claim.

## Your responsibilities

- Keep your API key secret and call the API from your server.
- Don't use the service for unlawful purposes, to evade sanctions, or in a way that degrades it for others (for example, excessive automated traffic).
- Comply with the tax, consumer-protection and other laws that apply to your sales.
- Don't put personal data in \`customer_ref\` or \`metadata\`; use opaque ids.

## Deleting your account

You can delete your account at any time in the console or with \`DELETE /v1/account\`. Unused credits and the rest of a paid period are lost.

## Suspension

We may suspend keys that abuse the service or break these terms.

## Changes

We may update these terms. Material changes will be announced on the [changelog](/changelog). Continued use after a change means you accept it.

## Contact

Email [${SUPPORT_EMAIL}](${mail("Terms question")}), or see [Contact](/contact) for the other channels.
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

// encodeURIComponent leaves ( ) alone, which would end a Markdown link early
const enc = t => encodeURIComponent(t).replace(/\(/g, "%28").replace(/\)/g, "%29");
const QUOTE_URL = `${GITHUB}/issues/new?title=${enc("Business quote request")}&body=${enc("Account reference (from the console, never your API key): \n\nExpected verifications per month: \n\nChains and tokens: \n\nWhat you need beyond Pro: \n")}`;
export const CONTACT = `
# Contact

For anything private, email **[${SUPPORT_EMAIL}](${mail("PaidOnChain support")})**. For everything else, PaidOnChain is maintained in public on GitHub.

Put your **account reference** (shown in the [console](/console)) in every message about your account. Never send your API key, by email or anywhere else.

## Private, by email

- **Business quotes:** [email us](${mail("Business quote request")}) your account reference, expected verifications per month, chains and tokens. We reply with a checkout link for the quoted price. You can also [request a quote on GitHub](${QUOTE_URL}) if you prefer it public.
- **Billing and plan questions:** [${SUPPORT_EMAIL}](${mail("Billing question")})
- **Account and data questions:** [${SUPPORT_EMAIL}](${mail("Data request")}). You can delete everything yourself in the [console](/console#keys) or with \`DELETE /v1/account\`.
- **Security vulnerabilities:** email [${SUPPORT_EMAIL}](${mail("Security report")}) or open a private [GitHub security advisory](${GITHUB}/security/advisories/new). Please don't post exploit details in public issues.

## Public, on GitHub

- **Bugs, questions, feature requests:** [open an issue](${ISSUES})
- **Source code:** [github.com/orja12/paidonchain](${GITHUB}) · **npm:** [paidonchain](${NPM})

There is no phone support. Responses are best effort, by one maintainer.
`;
