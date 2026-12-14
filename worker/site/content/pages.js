// Non-docs pages: home, docs index, pricing, roadmap, changelog, FAQ, legal, contact.
// Everything here must stay factual: no invented users, logos, metrics or testimonials.
import { esc } from "../md.js";
import { GITHUB, NPM } from "../layout.js";

const ISSUES = GITHUB + "/issues";

export const HOME_CSS = `
.hero{padding:72px 0 40px;display:grid;grid-template-columns:minmax(0,1.05fr) minmax(0,1fr);gap:48px;align-items:center}
.hero h1{font-size:clamp(34px,5.2vw,58px);line-height:1.04;letter-spacing:-.035em;margin:14px 0 18px;text-wrap:balance}
.hero p.sub{font-size:19px;color:var(--mut);max-width:34em;margin:0 0 26px}
.ctas{display:flex;gap:10px;flex-wrap:wrap}
.eyebrow{display:inline-flex;gap:8px;align-items:center;font-size:13px;color:var(--mut);border:1px solid var(--line);border-radius:99px;padding:4px 12px;background:var(--card)}
.hero .code{margin:0;box-shadow:var(--shadow)}
@media (max-width:900px){.hero{grid-template-columns:minmax(0,1fr);padding-top:40px;gap:28px}}
section.band{padding:56px 0;border-top:1px solid var(--line)}
section.band h2{font-size:clamp(24px,3vw,32px);letter-spacing:-.02em;margin:0 0 8px}
section.band p.intro{color:var(--mut);margin:0 0 24px;max-width:46em}
.flow{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:0;counter-reset:s;margin:8px 0 0}
.step{position:relative;padding:18px 22px 18px 18px;border:1px solid var(--line);background:var(--card);border-radius:14px;margin-right:22px}
.step:last-child{margin-right:0}
.step:not(:last-child)::after{content:"";position:absolute;right:-17px;top:50%;width:12px;height:12px;border-top:2px solid var(--mut);border-right:2px solid var(--mut);transform:translateY(-50%) rotate(45deg)}
.step .n{font:600 12px ui-monospace,monospace;color:var(--acc)}
.step h3{margin:4px 0 4px;font-size:16px}.step p{margin:0;color:var(--mut);font-size:14px}
@media (max-width:860px){.flow{grid-template-columns:minmax(0,1fr)}.step{margin:0 0 22px}.step:not(:last-child)::after{right:auto;left:50%;top:auto;bottom:-17px;transform:translateX(-50%) rotate(135deg)}}
.two{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr);gap:16px}
@media (max-width:760px){.two{grid-template-columns:minmax(0,1fr)}}
.check li,.cross li{list-style:none;padding:6px 0 6px 28px;position:relative}
.check,.cross{padding:0;margin:0}
.check li::before{content:"✓";position:absolute;left:4px;color:var(--acc);font-weight:700}
.cross li::before{content:"–";position:absolute;left:6px;color:var(--warn);font-weight:700}
.page{max-width:860px;margin:0 auto;padding:40px 20px 80px}
.page h1{font-size:clamp(30px,4.4vw,44px);letter-spacing:-.025em;line-height:1.1;margin:0 0 12px}
.price{font-size:30px;font-weight:700;letter-spacing:-.02em;margin:6px 0}
.tiers{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:14px;margin:24px 0}
@media (max-width:860px){.tiers{grid-template-columns:minmax(0,1fr)}}
.tier{border:1px solid var(--line);border-radius:16px;padding:22px;background:var(--card);display:flex;flex-direction:column;gap:6px}
.tier ul{padding-left:18px;margin:8px 0 14px;color:var(--mut);font-size:15px}
.tier .btn{margin-top:auto;justify-content:center}
.tier.dim{opacity:.85;border-style:dashed}
details.faq{border:1px solid var(--line);border-radius:12px;padding:0 16px;margin:10px 0;background:var(--card)}
details.faq summary{cursor:pointer;padding:14px 0;font-weight:600}
details.faq[open] summary{border-bottom:1px solid var(--line);margin-bottom:6px}
`;

const step = (n, t, d) => `<div class="step"><div class="n">0${n}</div><h3>${t}</h3><p>${d}</p></div>`;

export function home() {
  return `<style>${HOME_CSS}</style>
<div class="wrap"><section class="hero">
<div>
<span class="eyebrow"><span class="pill live">Open source · MIT</span> Base &amp; Arbitrum USDC</span>
<h1>Verify on-chain payments without a heavy gateway.</h1>
<p class="sub">One call tells you whether a transaction really paid your address at least the amount you asked for, in canonical USDC, with enough confirmations. Optional signed receipts give you a verifiable record per order. PaidOnChain never holds funds.</p>
<div class="ctas"><a class="btn primary" href="/playground">Try the verifier</a><a class="btn" href="/docs">Read the docs</a><a class="btn" href="/docs/self-hosting">Self-host</a></div>
</div>
<div class="code"><div class="code-bar"><span>server.js</span><button class="cp" type="button" aria-label="Copy code">Copy</button></div><pre><code>import { verifyPayment } from "paidonchain";

const r = await verifyPayment({
  chain: "base", tx, to: PAY_TO, minAmount: "19" });
if (r.ok) await markPaidOnce(order, tx); // unique tx in DB
else console.log(r.code);  // PENDING, UNDERPAID, …</code></pre></div>
</section></div>

<section class="band"><div class="wrap">
<h2>How it fits into a checkout</h2>
<p class="intro">The buyer pays your address directly from any wallet. Your backend asks PaidOnChain to check the transaction, then fulfils the order exactly once.</p>
<div class="flow" role="list">
<div role="listitem">${step(1, "Transfer", "Buyer sends USDC on Base or Arbitrum to your address. No processor, no custody.")}</div>
<div role="listitem">${step(2, "<code>/v1/verify</code>", "Your server submits the tx hash, your address and the price. Checks: status, token contract, recipient, amount, depth.")}</div>
<div role="listitem">${step(3, "Signed receipt", "Optional: pass <code>order_id</code> and get an Ed25519-signed record of the result.")}</div>
<div role="listitem">${step(4, "Order fulfilled", "Store the tx with a unique constraint, mark the order paid, deliver.")}</div>
</div>
</div></section>

<section class="band"><div class="wrap">
<h2>What it guarantees, and what it doesn't</h2>
<p class="intro">A narrow tool, stated plainly. Details in <a href="/docs/security">Security &amp; limits</a>.</p>
<div class="two">
<div class="card"><h3>Checked for you</h3><ul class="check">
<li>The transaction exists on the chain you named and did not revert</li>
<li>Only the canonical USDC contract counts, so fake "USDC" tokens are ignored</li>
<li>Transfers to your address in the tx are summed against your minimum</li>
<li>Confirmation depth, and optionally L2 <code>safe</code>/<code>finalized</code> status</li>
<li>RPC timeouts, failover and malformed responses are errors, never "paid"</li>
</ul></div>
<div class="card"><h3>Your application's job</h3><ul class="cross">
<li>Refusing a tx that already paid another order (unique key in your DB)</li>
<li>Matching a payment to an order (ask for the tx hash, or use unique amounts)</li>
<li>Refunds, under- and over-payments: on-chain transfers have no chargebacks</li>
<li>Tax, invoicing, sanctions screening and KYC where your obligations require them</li>
<li>Trusting the RPC: use your own provider for high-value orders</li>
</ul></div>
</div>
</div></section>

<section class="band"><div class="wrap">
<h2>Three ways to use it</h2>
<div class="cards">
<a class="card" href="/docs/library"><h3>Library <span class="pill live">free</span></h3><p>Zero-dependency npm package. Runs in Node, Workers, Deno, Bun and the browser against public or your own RPCs.</p></a>
<a class="card" href="/docs/api"><h3>Hosted API <span class="pill live">100 free/month</span></h3><p>One HTTPS call, no RPC management. Prepaid USDC credits after the free allowance.</p></a>
<a class="card" href="/docs/self-hosting"><h3>Self-hosted Worker <span class="pill live">MIT</span></h3><p>Deploy the same API to your own Cloudflare account, with your own signing key and domain.</p></a>
</div>
</div></section>

<section class="band"><div class="wrap">
<h2>Status</h2>
<p class="intro">PaidOnChain is new (first release November 2026) and maintained by one person with an AI assistant. It is early: there are no production case studies yet, and the hosted API comes with no SLA. The code is small enough to read in one sitting. Please <a href="${GITHUB}" rel="noopener">review it</a> and open an issue with anything you find.</p>
<div class="ctas"><a class="btn" href="/roadmap">Roadmap</a><a class="btn" href="/changelog">Changelog</a><a class="btn" href="${ISSUES}" rel="noopener">Open an issue</a></div>
</div></section>`;
}

export function docsIndex() {
  return `
# Documentation

PaidOnChain verifies that an on-chain transaction paid your address at least a given amount of canonical USDC on Base or Arbitrum One. Start with the quickstart, then read the idempotent fulfillment recipe before you go live.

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
  return `<style>${HOME_CSS}</style><div class="page">
<h1>Pricing</h1>
<p class="lead">Open core. The library and the Worker are MIT and free forever. The hosted API charges only for volume above a free allowance, paid in USDC.</p>
<div class="tiers">
<div class="tier"><span class="pill live">Available</span><h2 style="margin:6px 0 0;font-size:20px">Self-hosted</h2><div class="price">$0</div><ul>
<li>MIT library and Cloudflare Worker</li><li>Unlimited verifications (your RPC limits apply)</li><li>Your own receipt signing key and domain</li><li>Community support via GitHub issues</li></ul>
<a class="btn" href="/docs/self-hosting">Self-hosting guide</a></div>
<div class="tier"><span class="pill live">Available</span><h2 style="margin:6px 0 0;font-size:20px">Hosted</h2><div class="price">${c.FREE_PER_MONTH} free / month</div><ul>
<li>Then ${perCheck} USDC per verification, prepaid</li><li>Credits: send at least ${esc(c.MIN_PURCHASE_USDC)} USDC (= ${minChecks.toLocaleString("en-US")} verifications), redeem with <code>POST /v1/credits</code></li><li>Invalid requests and RPC failures are not billed</li><li>Best effort, no SLA</li></ul>
<a class="btn primary" href="/docs/quickstart">Get a free key</a></div>
<div class="tier dim"><span class="pill planned">Planned, not available</span><h2 style="margin:6px 0 0;font-size:20px">Pro</h2><div class="price">Not priced yet</div><ul>
<li>Under consideration: optional server-side double-claim protection, webhooks, higher limits, priority support</li><li>Nothing to buy today: no checkout, no price, no commitments</li></ul>
<a class="btn" href="${ISSUES}" rel="noopener">Tell us what you need</a></div>
</div>
<h2>How credits work</h2>
<ol>
<li>Send at least ${esc(c.MIN_PURCHASE_USDC)} USDC on Base or Arbitrum One to the treasury address <code style="overflow-wrap:anywhere">${esc(c.TREASURY)}</code>.</li>
<li>Call <code>POST /v1/credits</code> with your API key and <code>{"chain", "tx"}</code>. The payment is verified with the same code as <code>/v1/verify</code>, and each transaction can be redeemed only once.</li>
<li>Credits are added at ${c.CHECKS_PER_USDC.toLocaleString("en-US")} verifications per USDC and used after the monthly free allowance.</li>
</ol>
<p>Credits are prepaid usage of a best-effort service run by an individual maintainer, not a deposit or a stored-value account. Unused credits aren't refunded, except where the law requires it. Credits don't expire while the hosted service runs. If the hosted service is ever wound down, we'll try to give reasonable advance notice on the <a href="/changelog">changelog</a> and GitHub, and you can keep verifying with the free library or a self-hosted Worker. See the <a href="/legal/terms">terms</a>.</p>
<h2>Questions</h2>
<p>See the <a href="/faq">FAQ</a> or <a href="/contact">contact us</a>.</p>
</div>`;
}

export const ROADMAP = `
# Roadmap

What we're working on, in rough order. Nothing here is a commitment or comes with a date. Suggest changes in [GitHub issues](${ISSUES}).

## Shipped: v0.2 (December 2026)

- Signed verification receipts bound to \`order_id\` (Ed25519, JWKS key discovery, rotation); hosted signing live with key \`poc-2026-12\`
- Library hardening: RPC timeouts and failover, strict response parsing, explicit decimals for custom tokens, \`safe\`/\`finalized\` finality option
- Structured error codes and \`request_id\` on every API response
- New documentation site with a browser playground and an offline receipt verifier

## Next

- Publish \`paidonchain@0.2.0\` to npm
- A small Python package with the same checks and receipt verification
- More recipes: Express, Hono, Django

## Later (exploring)

- **Optional server-side double-claim protection:** a per-API-key record so one tx can be accepted only once, built on a strongly consistent store (D1 or Durable Objects), opt-in
- Webhooks for payments detected to a watched address
- Additional chains, each only with its canonical USDC contract verified from Circle's documentation
- A Pro tier for the above (see [Pricing](/pricing))

## Not planned

- Holding or routing funds (custody)
- Fiat on/off-ramps or card payments
- Collecting KYC data
`;

export const CHANGELOG = `
# Changelog

All notable changes to the library (\`paidonchain\` on npm), the hosted API and this site. The API stays backward compatible within \`/v1\`.

## v0.2.0 (hosted API: 2026-12-14 · npm: pending)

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

- 2026-12-13: Python (FastAPI) guide; fixed a double-processing race in the "detect incoming payments" loop
- 2026-12-04: "Detect incoming USDC payments" guide and the docs index
- 2026-11-25: First guides (Next.js, Telegram bot, Cloudflare Workers paywall, how verification works)
`;

export const FAQ = [
  ["Does PaidOnChain hold or route my money?", "No. Buyers pay your address directly. PaidOnChain only reads public blockchain data and cannot move funds."],
  ["Which tokens and chains are supported?", "Native USDC on Base and Arbitrum One. See <a href=\"/docs/chains\">Chains &amp; tokens</a>. The library also works with other EVM chains and ERC-20 tokens if you pass the RPC, token address and decimals yourself."],
  ["Can a buyer fake a payment with a token called \"USDC\"?", "No. Only transfers emitted by the canonical USDC contract count. A look-alike token produces <code>NO_TRANSFER</code>."],
  ["Can one transaction pay for two orders?", "Not if you follow the <a href=\"/docs/idempotent-order-fulfillment\">idempotent fulfillment</a> pattern. The verifier can't know about your orders, so the unique constraint has to live in your database. Signed receipts make reuse easy to spot, but they don't block it."],
  ["What is a signed receipt for?", "It's a portable, signed record of what the verifier answered for a given order and transaction at a given time. You can store it, show it in a dispute, or pass it to another system that checks it offline. See <a href=\"/docs/receipts\">Signed receipts</a>."],
  ["Do I need the hosted API?", "No. The free MIT library does the same checks from your own server or browser. The hosted API saves you managing RPC endpoints and issues signed receipts."],
  ["Is there an SLA?", "No. The hosted API is best effort and runs on Cloudflare Workers with public RPC endpoints. For critical volume, self-host and use your own RPC provider."],
  ["What happens with underpayments and overpayments?", "Underpayments return <code>UNDERPAID</code> with the amount received. Overpayments return <code>ok: true</code> with <code>overpaid: true</code>. Refunding or asking for the difference is up to you."],
  ["How many confirmations should I wait for?", "The default (3) is reasonable for small amounts. For larger orders, use more confirmations or <code>finality: \"safe\"</code> / <code>\"finalized\"</code>. See <a href=\"/docs/chains#finality-on-l2s\">finality on L2s</a>."],
  ["Is this legal and tax advice?", "No. Accepting crypto payments may have tax, accounting and compliance implications depending on where you and your buyers are. Check with a professional."],
  ["Who builds this?", "A solo maintainer working with an AI assistant (Claude by Anthropic), which writes much of the code and docs. Everything is open source so you can review it."],
];

export function faqPage() {
  return `<style>${HOME_CSS}</style><div class="page"><h1>FAQ</h1><p class="lead">Short answers. Longer ones are in the <a href="/docs">docs</a>.</p>
${FAQ.map(([q, a]) => `<details class="faq"><summary>${esc(q)}</summary><p>${a}</p></details>`).join("\n")}
<p style="margin-top:28px">Didn't find your question? <a href="${ISSUES}" rel="noopener">Ask on GitHub</a>.</p></div>`;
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

Last updated: 14 December 2026. These terms cover the hosted PaidOnChain API and this website, which are run by an individual open-source maintainer as a best-effort service. "We" below means that maintainer. The source code is licensed separately under the [MIT license](/legal/license).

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

The PaidOnChain library, API Worker and this documentation site are open source under the **MIT License**. The full text is in the [LICENSE file](${GITHUB}/blob/main/LICENSE).

In short, you may use, copy, modify, merge, publish, distribute, sublicense and sell copies of the software, provided the copyright and permission notice is included in all copies or substantial portions. The software is provided **"as is", without warranty of any kind**.

PaidOnChain has **zero third-party runtime dependencies**. It uses only platform APIs (\`fetch\`, Web Crypto).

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
