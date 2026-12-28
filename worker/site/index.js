// Site router: returns { html, status } for a GET path, or null if the path isn't a page.
import { VERSION } from "../lib-sources.js";
import { md } from "./md.js";
import { layout, docsShell, FLAT_NAV } from "./layout.js";
import { GUIDES } from "./content/guides.js";
import { CORE_DOCS } from "./content/docs.js";
import { MORE_DOCS } from "./content/docs2.js";
import { home, docsIndex, pricing, faqPage, FAQ, ROADMAP, CHANGELOG, PRIVACY, TERMS, LICENSE_PAGE, CONTACT } from "./content/pages.js";
import { THIRD_PARTY } from "./content/third-party.js";
import { playground } from "./content/playground.js";
import { statusPage } from "./content/status.js";
import { builderPage } from "./content/pay.js";
import { consolePage } from "./content/console.js";
import { accountPage } from "./content/account.js";
import { chainsDoc, chainsDirectory, chainLanding, CHAIN_KEYS } from "./content/chains.js";
import { comparePage, compareIndex, COMPARE_PATHS, USE_CASES, USE_CASE_PATHS } from "./content/compare.js";
import { ASSETS } from "./assets.js";

// Every markdown docs page, keyed by path.
export const DOC_PAGES = [
  ...CORE_DOCS,
  ...MORE_DOCS.map(d => d.path === "/docs/chains" ? { ...d, desc: "Every supported chain and token: issuer-verified contract addresses, decimals, default confirmations and RPCs.", body: chainsDoc() } : d),
  ...GUIDES.map(g => ({ path: "/docs/" + g.slug, title: g.title, desc: g.desc, body: g.body })),
];
const DOC_MAP = new Map(DOC_PAGES.map(d => [d.path, d]));

const PROSE = { "/roadmap": ["Roadmap", "What's next for PaidOnChain: planned work, ideas under consideration, and what is out of scope.", ROADMAP],
  "/changelog": ["Changelog", "Release notes for the paidonchain library, hosted API and docs.", CHANGELOG],
  "/legal/privacy": ["Privacy policy", "What the PaidOnChain website and hosted API store, and what they don't.", PRIVACY],
  "/legal/terms": ["Terms of use", "Terms for the hosted PaidOnChain API: non-custodial, as-is, credits and liability.", TERMS],
  "/legal/license": ["Licenses", "PaidOnChain is open source: the library and core are MIT, managed-service features are AGPL-3.0-only.", LICENSE_PAGE],
  "/legal/third-party": ["Third-party notices", "Open-source fonts and libraries used by the PaidOnChain website, with their licenses.", THIRD_PARTY],
  "/contact": ["Contact", "How to reach the PaidOnChain maintainers: GitHub issues and security advisories.", CONTACT] };

const CHAIN_PATHS = ["/chains", ...CHAIN_KEYS.map(k => "/chains/" + k)];
export const PAGE_PATHS = ["/", "/playground", "/docs", ...DOC_PAGES.map(d => d.path), "/pricing", "/faq", "/status", "/checkout/builder", "/console", ...CHAIN_PATHS, ...COMPARE_PATHS, ...USE_CASE_PATHS, ...Object.keys(PROSE)];
const prose = (path, { title, desc, body }) => layout({ title, desc, path, body: `<div class="page prose"><article>${md(body)}</article></div>` });

function docPage(path, title, desc, body) {
  const toc = [];
  const html = md(body, { toc });
  const i = FLAT_NAV.findIndex(([, h]) => h === path);
  const prev = i > 0 ? FLAT_NAV[i - 1] : null, next = i >= 0 && i < FLAT_NAV.length - 1 ? FLAT_NAV[i + 1] : null;
  return layout({ title, desc, path, body: docsShell({ path, html, toc, prev, next }) });
}

const ORIGIN_LD = "https://paidonchain.dev";
const strip = h => String(h).replace(/<[^>]+>/g, "").replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"');
const HOME_LD = {
  "@context": "https://schema.org", "@type": "SoftwareApplication", name: "PaidOnChain", url: ORIGIN_LD + "/",
  applicationCategory: "DeveloperApplication", operatingSystem: "Any (Node.js 20+, Cloudflare Workers, Deno, Bun, browsers)",
  description: "Verify crypto payments in one call — stablecoins, native coins, any token, 28 networks. Non-custodial, with Ed25519-signed receipts.",
  softwareVersion: VERSION, license: "https://github.com/orja12/paidonchain/blob/main/LICENSING.md",
  offers: { "@type": "Offer", price: "0", priceCurrency: "USD", description: "MIT library and self-hosting are free; the hosted API includes 100 free verifications per month." },
  sameAs: ["https://github.com/orja12/paidonchain", "https://www.npmjs.com/package/paidonchain"],
};
const faqLd = () => ({ "@context": "https://schema.org", "@type": "FAQPage", mainEntity: FAQ.map(([q, a]) => ({ "@type": "Question", name: strip(q), acceptedAnswer: { "@type": "Answer", text: strip(a) } })) });

export function route(path, ctx) {
  if (path.length > 1 && path.endsWith("/")) path = path.slice(0, -1);
  if (path === "/") return { status: 200, html: layout({ title: "PaidOnChain: verify crypto payments on 28 networks", desc: "Verify crypto payments — stablecoins, native coins, any token — on 28 networks including Ethereum, Base, Solana, Tron, Bitcoin and Monero. Open-source library, hosted API, Ed25519-signed receipts. Non-custodial, flat pricing.", path, body: home(), jsonld: HOME_LD }) };
  if (path === "/playground") return { status: 200, html: layout({ title: "Playground", desc: "Verify a real crypto payment on any supported chain in your browser, and check signed receipts offline with Web Crypto.", path, body: playground() }) };
  if (path === "/docs") return { status: 200, html: docPage(path, "Documentation", "PaidOnChain documentation: quickstart, API reference, signed receipts, self-hosting, security and recipes.", docsIndex()) };
  const d = DOC_MAP.get(path);
  if (d) return { status: 200, html: docPage(path, d.title, d.desc, d.body) };
  if (path === "/pricing") return { status: 200, html: layout({ title: "Pricing", desc: "Free MIT self-hosting; hosted API with 100 free verifications per month; Pro at $29/month and Business from $149/month, paid in stablecoins. Never a percentage of your sales.", path, body: pricing(ctx) }) };
  if (path === "/faq") return { status: 200, html: layout({ title: "FAQ", desc: "Common questions about PaidOnChain: custody, tokens, double claims, receipts, confirmations.", path, body: faqPage(), jsonld: faqLd() }) };
  if (path === "/console") return { status: 200, html: layout({ title: "Console", desc: "Manage PaidOnChain usage, keys, checkouts, claims, webhooks, events and watches in your browser.", path, body: consolePage(), noindex: true }) };
  if (path === "/account") return { status: 200, html: layout({ title: "Account", desc: "Your PaidOnChain account: plan, usage, API key rotation and account deletion.", path, body: accountPage(), noindex: true }) };
  if (path === "/checkout/builder") return { status: 200, html: layout({ title: "Checkout builder", desc: "Create a hosted, non-custodial stablecoin checkout: payment link, QR code and embeddable button, with signed webhooks and receipts.", path, body: builderPage() }) };
  if (path === "/status") return { status: 200, html: layout({ title: "Status", desc: "Live status of the PaidOnChain API, receipt signing, claims ledger and every public RPC, checked from your browser.", path, body: statusPage() + `<script type="module" src="${ASSETS.status}"></script>` }) };
  if (path === "/chains") return { status: 200, html: layout({ title: "Chain & token directory", desc: "Every network, stablecoin, native coin and token PaidOnChain verifies: EVM chains, Solana, Tron, Bitcoin and Monero, with contract addresses and live RPC health.", path, body: chainsDirectory() + `<script type="module" src="${ASSETS.chains}"></script>` }) };
  if (path.startsWith("/chains/")) { const p = chainLanding(path.slice(8)); if (p) return { status: 200, html: prose(path, p) }; }
  if (path === "/compare") return { status: 200, html: prose(path, compareIndex()) };
  if (path.startsWith("/compare/")) { const p = comparePage(path.slice(9)); if (p) return { status: 200, html: prose(path, p) }; }
  if (path.startsWith("/use-cases/") && USE_CASES[path.slice(11)]) return { status: 200, html: prose(path, USE_CASES[path.slice(11)]) };
  if (PROSE[path]) {
    const [title, desc, body] = PROSE[path];
    return { status: 200, html: layout({ title, desc, path, body: `<div class="page prose"><article>${md(body)}</article></div>` }) };
  }
  return null;
}

export function notFound(path) {
  return layout({ title: "Page not found", desc: "This page doesn't exist.", path, noindex: true, body: `<section class="page-head"><div class="wrap"><span class="eyebrow"><span class="pill planned">404</span> Not found</span><h1>Page not found</h1><p class="lead">There's nothing at this address. It may have moved.</p></div></section><div class="page"><div class="ctas"><a class="btn primary" href="/docs">Documentation</a><a class="btn" href="/">Home</a></div></div>` });
}
