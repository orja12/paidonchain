import { VERSION } from "../lib-sources.js";
// Page shell: header, docs layout, footer, metadata. Styles and scripts are self-hosted static assets
// (see site/build.mjs); pages contain no inline scripts or styles, so the CSP can stay strict.
import { esc } from "./md.js";
import { ASSETS } from "./assets.js";
import { logo } from "./content/art.js";

export const ORIGIN = "https://paidonchain.dev";
export const GITHUB = "https://github.com/orja12/paidonchain";
export const SUPPORT_EMAIL = "support@paidonchain.dev";
export const NPM = "https://www.npmjs.com/package/paidonchain";

export const DOCS_NAV = [
  { title: "Get started", items: [["Overview", "/docs"], ["Quickstart", "/docs/quickstart"], ["Playground", "/playground"]] },
  { title: "Reference", items: [["API reference", "/docs/api"], ["Webhooks & watches", "/docs/webhooks"], ["Address watching", "/docs/address-watching"], ["Smart accounts, CCTP & x402", "/docs/smart-accounts-x402"], ["Reconciliation & exports", "/docs/reconciliation"], ["Hosted checkout", "/docs/checkout"], ["Plans & billing", "/docs/plans-billing"], ["Signed receipts", "/docs/receipts"], ["Library (npm)", "/docs/library"], ["Chains & tokens", "/docs/chains"], ["Monero (XMR)", "/docs/monero"], ["Chain directory", "/chains"]] },
  { title: "Operate", items: [["Self-hosting", "/docs/self-hosting"], ["Security & limits", "/docs/security"]] },
  { title: "Recipes", items: [["Pay-per-request & agents (402)", "/docs/agents-pay-per-request"], ["Telegram & Discord access", "/docs/bot-payment-gating"], ["Shopify & WooCommerce", "/docs/ecommerce-shopify-woocommerce"], ["Idempotent fulfillment", "/docs/idempotent-order-fulfillment"], ["Checkout link + polling", "/docs/checkout-link-and-polling"], ["Node / TypeScript backend", "/docs/node-typescript-backend"], ["Python backend", "/docs/verify-usdc-payment-python"], ["Any token by contract address", "/docs/verify-erc20-token-payment-by-contract-address"], ["Next.js on Base", "/docs/accept-usdc-nextjs-base"], ["Digital downloads (Workers)", "/docs/cloudflare-workers-usdc-paywall"], ["Telegram bot", "/docs/telegram-bot-usdc-payments"], ["Detect incoming payments", "/docs/detect-incoming-usdc-payments"], ["How verification works", "/docs/how-to-verify-usdc-payment"]] },
];
export const FLAT_NAV = DOCS_NAV.flatMap(g => g.items);
const GROUP_OF = new Map(DOCS_NAV.flatMap(g => g.items.map(([, h]) => [h, g.title])));

const GH = `<svg width="18" height="18" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true"><path d="M8 0C3.58 0 0 3.58 0 8c0 3.54 2.29 6.53 5.47 7.59.4.07.55-.17.55-.38v-1.33c-2.23.48-2.7-1.07-2.7-1.07-.36-.92-.89-1.17-.89-1.17-.73-.5.06-.49.06-.49.8.06 1.23.83 1.23.83.72 1.22 1.87.87 2.33.66.07-.52.28-.87.5-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82a7.6 7.6 0 0 1 4 0c1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48v2.2c0 .21.15.46.55.38A8 8 0 0 0 16 8c0-4.42-3.58-8-8-8z"/></svg>`;

const USER = `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><circle cx="12" cy="8" r="4"/><path d="M4 20c1.2-3.6 4.2-5.5 8-5.5s6.8 1.9 8 5.5"/></svg>`;

function header(path) {
  const cur = href => path === href || (href === "/docs" && path.startsWith("/docs/") && path !== "/docs/api") ? ' aria-current="page"' : "";
  const link = (href, label) => `<a href="${href}"${cur(href)}>${label}</a>`;
  return `<a class="skip" href="#content">Skip to content</a>
<header class="top"><div class="in">
<a class="logo" href="/" aria-label="PaidOnChain home">${logo("lg-h")}<span>PaidOnChain</span></a>
<nav class="main" id="mainnav" aria-label="Main">${link("/docs", "Docs")}${link("/docs/api", "API")}${link("/chains", "Chains")}${link("/playground", "Playground")}${link("/pricing", "Pricing")}${link("/console", "Console")}</nav>
<span class="spacer"></span>
<a class="icon-btn" href="${GITHUB}" aria-label="PaidOnChain on GitHub" rel="noopener">${GH}</a>
<a class="icon-btn" href="/account" aria-label="Your account"${cur("/account")}>${USER}</a>
<button class="icon-btn" id="theme" type="button" aria-label="Toggle theme"></button>
<button class="icon-btn menu-btn" id="menu" type="button" aria-label="Open menu" aria-expanded="false" aria-controls="mainnav"><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M4 7h16M4 12h16M4 17h16"/></svg></button>
</div></header>`;
}

function footer() {
  const col = (t, links) => `<div><h4>${t}</h4>${links.map(([l, h]) => `<a href="${h}"${/^https?:/.test(h) ? ' rel="noopener"' : ""}>${l}</a>`).join("")}</div>`;
  return `<footer class="bottom"><div class="foot">
<div class="brand"><a class="logo" href="/" aria-label="PaidOnChain home">${logo("lg-f")}<span>PaidOnChain</span></a><p>Verify crypto payments (stablecoins, native coins, any token) on 28 networks. Non-custodial, open source, zero runtime dependencies.</p></div>
${col("Product", [["Overview", "/"], ["Chains", "/chains"], ["Playground", "/playground"], ["Checkout builder", "/checkout/builder"], ["Pricing", "/pricing"], ["Compare", "/compare"], ["Changelog", "/changelog"]])}
${col("Developers", [["Docs", "/docs"], ["API reference", "/docs/api"], ["Signed receipts", "/docs/receipts"], ["Self-hosting", "/docs/self-hosting"], ["OpenAPI spec", "/openapi.json"], ["AI agents & 402", "/use-cases/agents"], ["Use cases", "/use-cases/saas"], ["npm package", NPM]])}
${col("Trust", [["Status", "/status"], ["Security & limits", "/docs/security"], ["FAQ", "/faq"], ["Privacy", "/legal/privacy"], ["Terms", "/legal/terms"], ["Licenses", "/legal/license"], ["Third-party notices", "/legal/third-party"]])}
${col("Community", [["GitHub", GITHUB], ["Issues", GITHUB + "/issues"], ["Roadmap", "/roadmap"], ["Contact", "/contact"]])}
</div><p class="fine">PaidOnChain verifies payments; it never holds funds. Open source: MIT library and core, AGPL managed features. Not financial, legal or tax advice.</p></footer>`;
}

// JSON-LD is a data block (not executed), so it is compatible with script-src 'self'. "<" is escaped so
// no string inside can close the element.
const ldJson = o => `<script type="application/ld+json">${JSON.stringify(o).replace(/</g, "\\u003c")}</script>`;

export function layout({ title, desc, path, body, noindex = false, jsonld = null, bare = false }) {
  const full = path === "/" ? title : `${title} · PaidOnChain`;
  return `<!DOCTYPE html><html lang="en" class="no-js"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(full)}</title><meta name="description" content="${esc(desc)}">
<link rel="canonical" href="${ORIGIN}${path}">${noindex ? '<meta name="robots" content="noindex">' : ""}
<meta name="google-site-verification" content="If7w0aQpztlZIafLmAhRgHqRGwtSgjyGRg53bMRwB5o">
<meta property="og:type" content="website"><meta property="og:site_name" content="PaidOnChain"><meta property="og:title" content="${esc(full)}"><meta property="og:description" content="${esc(desc)}"><meta property="og:url" content="${ORIGIN}${path}">
<meta property="og:image" content="${ORIGIN}${ASSETS.og}"><meta property="og:image:width" content="1200"><meta property="og:image:height" content="630"><meta property="og:image:alt" content="PaidOnChain: crypto transfers from many chains verified into a signed Ed25519 receipt">
<meta name="twitter:card" content="summary_large_image"><meta name="twitter:image" content="${ORIGIN}${ASSETS.og}">
<meta name="theme-color" content="#07090c" media="(prefers-color-scheme: dark)"><meta name="theme-color" content="#f6f7f4" media="(prefers-color-scheme: light)">
<link rel="icon" href="${ASSETS.icon}" type="image/svg+xml">${jsonld ? "\n" + [].concat(jsonld).map(ldJson).join("") : ""}
<link rel="preload" href="${ASSETS.fontInter}" as="font" type="font/woff2" crossorigin>
<script src="${ASSETS.theme}"></script>
<link rel="stylesheet" href="${ASSETS.css}">
</head><body>
${bare ? `<header class="bare-top"><a class="logo" href="/" aria-label="PaidOnChain home">${logo("lg-b")}<span>PaidOnChain</span></a></header>` : header(path)}
<main id="content"${bare ? ' class="bare"' : ""}>${body}</main>
${bare ? `<footer class="bare-foot"><p>Non-custodial: you pay the merchant's address directly. PaidOnChain only reads the blockchain. <a href="/legal/terms">Terms</a> · <a href="/legal/privacy">Privacy</a></p></footer>` : footer()}
<script src="${ASSETS.app}" defer></script>
</body></html>`;
}

export function docsShell({ path, html, toc, prev, next }) {
  const side = `<aside class="side" aria-label="Documentation"><details open><summary>Documentation menu: ${esc((FLAT_NAV.find(([, h]) => h === path) || ["Overview"])[0])}</summary>${DOCS_NAV.map(g => `<h4>${g.title}</h4>${g.items.map(([l, h]) => `<a href="${h}"${h === path ? ' aria-current="page"' : ""}>${l}</a>`).join("")}`).join("")}</details></aside>`;
  const tocHtml = toc && toc.length > 2 ? `<nav class="toc" aria-label="On this page"><h4>On this page</h4>${toc.map(t => `<a href="#${t.id}">${esc(t.title)}</a>`).join("")}</nav>` : "";
  const pager = (prev || next) ? `<nav class="pager" aria-label="Pagination">${prev ? `<a href="${prev[1]}"><small>Previous</small>← ${esc(prev[0])}</a>` : ""}${next ? `<a class="next" href="${next[1]}"><small>Next</small>${esc(next[0])} →</a>` : ""}</nav>` : "";
  const group = GROUP_OF.get(path) || "Docs";
  const title = (FLAT_NAV.find(([, h]) => h === path) || [""])[0];
  const crumb = `<div class="doc-hero"><div class="in"><nav class="crumb" aria-label="Breadcrumb"><a href="/docs">Docs</a> <span class="sep">/</span> <span>${esc(group)}</span>${title && path !== "/docs" ? ` <span class="sep">/</span> <span>${esc(title)}</span>` : ""}</nav><span class="tag pill live">v${VERSION}</span></div></div>`;
  return `${crumb}<div class="docs${tocHtml ? "" : " notoc"}">${side}<article>${html}${pager}</article>${tocHtml}</div>`;
}
