// Site router: returns { html, status } for a GET path, or null if the path isn't a page.
import { md } from "./md.js";
import { layout, docsShell, FLAT_NAV } from "./layout.js";
import { GUIDES } from "./content/guides.js";
import { CORE_DOCS } from "./content/docs.js";
import { MORE_DOCS } from "./content/docs2.js";
import { home, docsIndex, pricing, faqPage, ROADMAP, CHANGELOG, PRIVACY, TERMS, LICENSE_PAGE, CONTACT } from "./content/pages.js";
import { THIRD_PARTY } from "./content/third-party.js";
import { playground } from "./content/playground.js";

// Every markdown docs page, keyed by path.
export const DOC_PAGES = [
  ...CORE_DOCS,
  ...MORE_DOCS,
  ...GUIDES.map(g => ({ path: "/docs/" + g.slug, title: g.title, desc: g.desc, body: g.body })),
];
const DOC_MAP = new Map(DOC_PAGES.map(d => [d.path, d]));

const PROSE = { "/roadmap": ["Roadmap", "What's next for PaidOnChain: planned work, ideas under consideration, and what is out of scope.", ROADMAP],
  "/changelog": ["Changelog", "Release notes for the paidonchain library, hosted API and docs.", CHANGELOG],
  "/legal/privacy": ["Privacy policy", "What the PaidOnChain website and hosted API store, and what they don't.", PRIVACY],
  "/legal/terms": ["Terms of use", "Terms for the hosted PaidOnChain API: non-custodial, as-is, credits and liability.", TERMS],
  "/legal/license": ["License", "PaidOnChain is open source under the MIT License.", LICENSE_PAGE],
  "/legal/third-party": ["Third-party notices", "Open-source fonts and libraries used by the PaidOnChain website, with their licenses.", THIRD_PARTY],
  "/contact": ["Contact", "How to reach the PaidOnChain maintainers: GitHub issues and security advisories.", CONTACT] };

export const PAGE_PATHS = ["/", "/playground", "/docs", ...DOC_PAGES.map(d => d.path), "/pricing", "/faq", ...Object.keys(PROSE)];

function docPage(path, title, desc, body) {
  const toc = [];
  const html = md(body, { toc });
  const i = FLAT_NAV.findIndex(([, h]) => h === path);
  const prev = i > 0 ? FLAT_NAV[i - 1] : null, next = i >= 0 && i < FLAT_NAV.length - 1 ? FLAT_NAV[i + 1] : null;
  return layout({ title, desc, path, body: docsShell({ path, html, toc, prev, next }) });
}

export function route(path, ctx) {
  if (path.length > 1 && path.endsWith("/")) path = path.slice(0, -1);
  if (path === "/") return { status: 200, html: layout({ title: "PaidOnChain: verify USDC payments on Base and Arbitrum", desc: "Verify on-chain USDC payments without a heavy gateway. Open-source library, hosted API and optional Ed25519-signed receipts. Non-custodial.", path, body: home() }) };
  if (path === "/playground") return { status: 200, html: layout({ title: "Playground", desc: "Verify a real USDC transfer in your browser and check signed receipts offline with Web Crypto.", path, body: playground() }) };
  if (path === "/docs") return { status: 200, html: docPage(path, "Documentation", "PaidOnChain documentation: quickstart, API reference, signed receipts, self-hosting, security and recipes.", docsIndex()) };
  const d = DOC_MAP.get(path);
  if (d) return { status: 200, html: docPage(path, d.title, d.desc, d.body) };
  if (path === "/pricing") return { status: 200, html: layout({ title: "Pricing", desc: "Free MIT self-hosting; hosted API with 100 free verifications per month and prepaid USDC credits.", path, body: pricing(ctx) }) };
  if (path === "/faq") return { status: 200, html: layout({ title: "FAQ", desc: "Common questions about PaidOnChain: custody, tokens, double claims, receipts, confirmations.", path, body: faqPage() }) };
  if (PROSE[path]) {
    const [title, desc, body] = PROSE[path];
    return { status: 200, html: layout({ title, desc, path, body: `<div class="page prose"><article>${md(body)}</article></div>` }) };
  }
  return null;
}

export function notFound(path) {
  return layout({ title: "Page not found", desc: "This page doesn't exist.", path, noindex: true, body: `<section class="page-head"><div class="wrap"><span class="eyebrow"><span class="pill planned">404</span> Not found</span><h1>Page not found</h1><p class="lead">There's nothing at this address. It may have moved.</p></div></section><div class="page"><div class="ctas"><a class="btn primary" href="/docs">Documentation</a><a class="btn" href="/">Home</a></div></div>` });
}
