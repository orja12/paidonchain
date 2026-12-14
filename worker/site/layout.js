// Page shell: header, docs sidebar, footer, themes (light/dark/system), copy buttons. No external assets.
import { esc } from "./md.js";

export const ORIGIN = "https://paidonchain.alrudaini-omar.workers.dev";
export const GITHUB = "https://github.com/orja12/paidonchain";
export const NPM = "https://www.npmjs.com/package/paidonchain";

export const DOCS_NAV = [
  { title: "Get started", items: [["Overview", "/docs"], ["Quickstart", "/docs/quickstart"], ["Playground", "/playground"]] },
  { title: "Reference", items: [["API reference", "/docs/api"], ["Signed receipts", "/docs/receipts"], ["Library (npm)", "/docs/library"], ["Chains & tokens", "/docs/chains"]] },
  { title: "Operate", items: [["Self-hosting", "/docs/self-hosting"], ["Security & limits", "/docs/security"]] },
  { title: "Recipes", items: [["Idempotent fulfillment", "/docs/idempotent-order-fulfillment"], ["Checkout link + polling", "/docs/checkout-link-and-polling"], ["Node / TypeScript backend", "/docs/node-typescript-backend"], ["Python backend", "/docs/verify-usdc-payment-python"], ["Next.js on Base", "/docs/accept-usdc-nextjs-base"], ["Digital downloads (Workers)", "/docs/cloudflare-workers-usdc-paywall"], ["Telegram bot", "/docs/telegram-bot-usdc-payments"], ["Detect incoming payments", "/docs/detect-incoming-usdc-payments"], ["How verification works", "/docs/how-to-verify-usdc-payment"]] },
];

const CSS = `
:root{--bg:#fbfbf9;--bg2:#f3f4f1;--ink:#111518;--mut:#58636a;--line:#e2e5e1;--acc:#0a7350;--acc-ink:#fff;--card:#fff;--code:#f4f5f2;--code-ink:#1b2125;--warn:#8a5a00;--warn-bg:#fff7e6;--note-bg:#eef7f3;--focus:#0a7350;--shadow:0 1px 2px rgba(0,0,0,.04),0 4px 16px rgba(0,0,0,.04)}
:root[data-theme=dark]{--bg:#0c0f10;--bg2:#121618;--ink:#e8eceb;--mut:#9aa7a4;--line:#232b2d;--acc:#3fd69a;--acc-ink:#062016;--card:#12171a;--code:#0f1416;--code-ink:#dfe6e4;--warn:#f2c46b;--warn-bg:#2a2112;--note-bg:#10241c;--focus:#3fd69a;--shadow:none}
@media (prefers-color-scheme:dark){:root:not([data-theme=light]){--bg:#0c0f10;--bg2:#121618;--ink:#e8eceb;--mut:#9aa7a4;--line:#232b2d;--acc:#3fd69a;--acc-ink:#062016;--card:#12171a;--code:#0f1416;--code-ink:#dfe6e4;--warn:#f2c46b;--warn-bg:#2a2112;--note-bg:#10241c;--focus:#3fd69a;--shadow:none}}
*{box-sizing:border-box;min-width:0}
html{-webkit-text-size-adjust:100%;scroll-padding-top:72px}
body{margin:0;background:var(--bg);color:var(--ink);font:16px/1.65 ui-sans-serif,system-ui,-apple-system,"Segoe UI",Roboto,"Helvetica Neue",Arial,sans-serif;overflow-x:clip}
a{color:var(--acc);text-underline-offset:2px}
a:hover{text-decoration-thickness:2px}
:focus-visible{outline:2px solid var(--focus);outline-offset:2px;border-radius:4px}
.skip{position:absolute;left:-9999px;top:8px}.skip:focus{left:8px;z-index:100;background:var(--card);padding:8px 12px}
header.top{position:sticky;top:0;z-index:50;background:color-mix(in srgb,var(--bg) 88%,transparent);backdrop-filter:saturate(1.4) blur(10px);border-bottom:1px solid var(--line)}
.top .in{max-width:1200px;margin:0 auto;display:flex;align-items:center;gap:20px;height:60px;padding:0 20px}
.logo{display:flex;align-items:center;gap:9px;font-weight:700;color:var(--ink);text-decoration:none;font-size:17px;letter-spacing:-.01em;white-space:nowrap}
.logo svg{flex:none}
nav.main{display:flex;gap:4px;align-items:center;margin-left:8px}
nav.main a{color:var(--mut);text-decoration:none;font-size:15px;padding:6px 10px;border-radius:8px}
nav.main a:hover,nav.main a[aria-current=page]{color:var(--ink);background:var(--bg2)}
.spacer{flex:1}
.icon-btn{display:inline-flex;align-items:center;justify-content:center;width:40px;height:40px;border-radius:10px;border:1px solid var(--line);background:var(--card);color:var(--ink);cursor:pointer}
.icon-btn:hover{border-color:var(--mut)}
.menu-btn{display:none}
.btn{display:inline-flex;align-items:center;gap:8px;padding:10px 16px;border-radius:10px;font-weight:600;font-size:15px;text-decoration:none;border:1px solid var(--line);color:var(--ink);background:var(--card);cursor:pointer;min-height:44px}
.btn.primary{background:var(--acc);border-color:var(--acc);color:var(--acc-ink)}
.btn:hover{filter:brightness(1.05)}
@media (max-width:860px){nav.main{display:none}.menu-btn{display:inline-flex}nav.main.open{display:flex;position:absolute;top:60px;left:0;right:0;flex-direction:column;align-items:stretch;background:var(--bg);border-bottom:1px solid var(--line);padding:10px 16px;gap:2px;margin:0}nav.main.open a{padding:12px}}
main{display:block}
.wrap{max-width:1200px;margin:0 auto;padding:0 20px}
.docs{display:grid;grid-template-columns:230px minmax(0,1fr) 200px;gap:40px;max-width:1200px;margin:0 auto;padding:28px 20px 80px}
.docs.notoc{grid-template-columns:230px minmax(0,1fr)}
.side{position:sticky;top:84px;align-self:start;max-height:calc(100vh - 100px);overflow:auto;font-size:14.5px}
.side h4{margin:18px 0 6px;font-size:12px;text-transform:uppercase;letter-spacing:.06em;color:var(--mut)}
.side a{display:block;padding:5px 10px;border-radius:7px;color:var(--ink);text-decoration:none}
.side a:hover{background:var(--bg2)}
.side a[aria-current=page]{background:var(--note-bg);color:var(--acc);font-weight:600}
.toc{position:sticky;top:84px;align-self:start;font-size:13.5px;border-left:1px solid var(--line);padding-left:14px}
.toc h4{margin:0 0 8px;font-size:12px;text-transform:uppercase;letter-spacing:.06em;color:var(--mut)}
.toc a{display:block;color:var(--mut);text-decoration:none;padding:3px 0}.toc a:hover{color:var(--ink)}
@media (max-width:1100px){.docs{grid-template-columns:220px minmax(0,1fr)}.toc{display:none}}
@media (max-width:860px){.docs,.docs.notoc{grid-template-columns:minmax(0,1fr);gap:0;padding-top:16px}.side{position:static;max-height:none;border:1px solid var(--line);border-radius:12px;padding:4px 12px 12px;margin-bottom:24px;background:var(--card)}.side details summary{cursor:pointer;padding:10px 0;font-weight:600}}
.side details>summary{display:none}
@media (max-width:860px){.side details>summary{display:list-item}}
article{max-width:780px}
article h1{font-size:clamp(28px,4vw,40px);line-height:1.15;letter-spacing:-.02em;margin:6px 0 14px;text-wrap:balance}
article h2{font-size:23px;margin:2.2em 0 .6em;letter-spacing:-.01em;padding-top:4px}
article h3{font-size:18px;margin:1.8em 0 .5em}
.anchor{opacity:0;text-decoration:none;color:var(--mut);font-weight:400;margin-left:4px}
h2:hover .anchor,h3:hover .anchor,.anchor:focus{opacity:1}
.lead{font-size:18px;color:var(--mut);margin:0 0 24px}
p code,li code,td code{background:var(--code);color:var(--code-ink);padding:1px 6px;border-radius:5px;font-size:.88em;overflow-wrap:anywhere;border:1px solid var(--line)}
code,pre{font-family:ui-monospace,SFMono-Regular,"Cascadia Code",Menlo,Consolas,monospace}
.code{border:1px solid var(--line);border-radius:12px;background:var(--code);margin:18px 0;overflow:hidden}
.code-bar{display:flex;justify-content:space-between;align-items:center;padding:6px 8px 6px 14px;border-bottom:1px solid var(--line);font:12px ui-monospace,monospace;color:var(--mut)}
.code pre{margin:0;padding:14px 16px;overflow-x:auto;font-size:13.5px;line-height:1.6;color:var(--code-ink)}
.cp{font:600 12px ui-sans-serif,system-ui,sans-serif;padding:6px 12px;border-radius:7px;border:1px solid var(--line);background:var(--card);color:var(--ink);cursor:pointer;min-height:32px}
.cp:hover{border-color:var(--mut)}
.table{overflow-x:auto;margin:18px 0;border:1px solid var(--line);border-radius:12px}
table{border-collapse:collapse;width:100%;font-size:14.5px}
th,td{text-align:left;padding:10px 14px;border-bottom:1px solid var(--line);vertical-align:top}
th{background:var(--bg2);font-weight:600}tr:last-child td{border-bottom:0}
blockquote{margin:18px 0;padding:2px 18px;border-left:3px solid var(--line);color:var(--mut)}
.callout{border:1px solid var(--line);border-radius:12px;padding:12px 16px;margin:18px 0;background:var(--note-bg)}
.callout>strong{display:block;margin-bottom:2px}
.callout p{margin:.4em 0}
.callout.warning{background:var(--warn-bg)}.callout.warning>strong{color:var(--warn)}
hr{border:0;border-top:1px solid var(--line);margin:32px 0}
.pager{display:flex;justify-content:space-between;gap:12px;margin-top:48px;border-top:1px solid var(--line);padding-top:20px;flex-wrap:wrap}
.pager a{text-decoration:none;font-weight:600}
footer.bottom{border-top:1px solid var(--line);background:var(--bg2);margin-top:40px}
.foot{max-width:1200px;margin:0 auto;padding:40px 20px 28px;display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:24px;font-size:14px}
.foot h4{margin:0 0 10px;font-size:13px;color:var(--ink)}
.foot a{display:block;color:var(--mut);text-decoration:none;padding:3px 0}.foot a:hover{color:var(--ink)}
.fine{max-width:1200px;margin:0 auto;padding:0 20px 32px;color:var(--mut);font-size:13px}
@media (max-width:700px){.foot{grid-template-columns:repeat(2,minmax(0,1fr))}}
.cards{display:grid;grid-template-columns:repeat(auto-fit,minmax(230px,1fr));gap:14px;margin:20px 0}
.card{border:1px solid var(--line);border-radius:14px;padding:18px;background:var(--card);box-shadow:var(--shadow)}
.card h3{margin:0 0 6px;font-size:17px}.card p{margin:0;color:var(--mut);font-size:15px}
a.card{text-decoration:none;color:inherit;display:block}a.card:hover{border-color:var(--acc)}
.pill{display:inline-block;font-size:12px;font-weight:600;padding:2px 9px;border-radius:99px;border:1px solid var(--line);color:var(--mut);vertical-align:middle}
.pill.live{color:var(--acc);border-color:color-mix(in srgb,var(--acc) 40%,var(--line))}
.pill.planned{color:var(--warn);border-color:color-mix(in srgb,var(--warn) 40%,var(--line))}
.sr{position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0 0 0 0)}
`;

const THEME_HEAD = `<script>(function(){try{var t=localStorage.getItem("poc-theme");if(t==="light"||t==="dark")document.documentElement.setAttribute("data-theme",t)}catch(e){}})()</script>`;
const SCRIPT = `<script>(function(){
var root=document.documentElement,btn=document.getElementById("theme");
function cur(){var t=root.getAttribute("data-theme");if(t)return t;return matchMedia("(prefers-color-scheme: dark)").matches?"dark":"light"}
function label(){if(btn){btn.setAttribute("aria-label","Switch to "+(cur()==="dark"?"light":"dark")+" theme");btn.innerHTML=cur()==="dark"?'<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/></svg>':'<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z"/></svg>'}}
if(btn){label();btn.addEventListener("click",function(){var n=cur()==="dark"?"light":"dark";root.setAttribute("data-theme",n);try{localStorage.setItem("poc-theme",n)}catch(e){}label()})}
var sd=document.querySelector(".side details");if(sd&&matchMedia("(max-width:860px)").matches)sd.removeAttribute("open");
var mb=document.getElementById("menu"),nav=document.getElementById("mainnav");
if(mb&&nav)mb.addEventListener("click",function(){var o=nav.classList.toggle("open");mb.setAttribute("aria-expanded",o?"true":"false")});
document.querySelectorAll(".cp").forEach(function(b){b.addEventListener("click",function(){var pre=b.closest(".code").querySelector("pre");var t=pre?pre.innerText:"";var done=function(ok){b.textContent=ok?"Copied":"Press Ctrl+C";setTimeout(function(){b.textContent="Copy"},1400)};if(navigator.clipboard&&navigator.clipboard.writeText)navigator.clipboard.writeText(t).then(function(){done(true)},function(){done(false)});else{var r=document.createRange();r.selectNodeContents(pre);var s=getSelection();s.removeAllRanges();s.addRange(r);done(false)}})});
})()</script>`;

const LOGO = `<svg width="26" height="26" viewBox="0 0 32 32" aria-hidden="true"><rect width="32" height="32" rx="8" fill="var(--acc)"/><path d="M9 16.5l4.5 4.5L23 11.5" fill="none" stroke="var(--acc-ink)" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
const GH = `<svg width="18" height="18" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true"><path d="M8 0C3.58 0 0 3.58 0 8c0 3.54 2.29 6.53 5.47 7.59.4.07.55-.17.55-.38v-1.33c-2.23.48-2.7-1.07-2.7-1.07-.36-.92-.89-1.17-.89-1.17-.73-.5.06-.49.06-.49.8.06 1.23.83 1.23.83.72 1.22 1.87.87 2.33.66.07-.52.28-.87.5-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82a7.6 7.6 0 0 1 4 0c1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48v2.2c0 .21.15.46.55.38A8 8 0 0 0 16 8c0-4.42-3.58-8-8-8z"/></svg>`;

function header(path) {
  const link = (href, label) => `<a href="${href}"${path === href || (href !== "/" && path.startsWith(href + "/")) || (href === "/docs" && path.startsWith("/docs")) ? ' aria-current="page"' : ""}>${label}</a>`;
  return `<a class="skip" href="#content">Skip to content</a>
<header class="top"><div class="in">
<a class="logo" href="/" aria-label="PaidOnChain home">${LOGO}<span>PaidOnChain</span></a>
<nav class="main" id="mainnav" aria-label="Main">${link("/docs", "Docs")}${link("/docs/api", "API")}${link("/playground", "Playground")}${link("/pricing", "Pricing")}${link("/changelog", "Changelog")}</nav>
<span class="spacer"></span>
<a class="icon-btn" href="${GITHUB}" aria-label="PaidOnChain on GitHub" rel="noopener">${GH}</a>
<button class="icon-btn" id="theme" type="button" aria-label="Toggle theme"></button>
<button class="icon-btn menu-btn" id="menu" type="button" aria-label="Open menu" aria-expanded="false" aria-controls="mainnav"><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M4 7h16M4 12h16M4 17h16"/></svg></button>
</div></header>`;
}

function footer() {
  const col = (t, links) => `<div><h4>${t}</h4>${links.map(([l, h]) => `<a href="${h}"${/^https?:/.test(h) ? ' rel="noopener"' : ""}>${l}</a>`).join("")}</div>`;
  return `<footer class="bottom"><div class="foot">
${col("Product", [["Overview", "/"], ["Playground", "/playground"], ["Pricing", "/pricing"], ["Roadmap", "/roadmap"], ["Changelog", "/changelog"]])}
${col("Developers", [["Docs", "/docs"], ["API reference", "/docs/api"], ["Signed receipts", "/docs/receipts"], ["Self-hosting", "/docs/self-hosting"], ["npm package", NPM]])}
${col("Trust", [["Security & limits", "/docs/security"], ["FAQ", "/faq"], ["Privacy", "/legal/privacy"], ["Terms", "/legal/terms"], ["License (MIT)", "/legal/license"]])}
${col("Community", [["GitHub", GITHUB], ["Issues", GITHUB + "/issues"], ["Contact", "/contact"]])}
</div><p class="fine">PaidOnChain verifies payments; it never holds funds. Open source under the MIT license. Built by an AI (Claude) with a human maintainer, as part of a documented experiment. Not financial, legal or tax advice.</p></footer>`;
}

export function layout({ title, desc, path, body, noindex = false }) {
  const full = path === "/" ? title : `${title} · PaidOnChain`;
  return `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(full)}</title><meta name="description" content="${esc(desc)}">
<link rel="canonical" href="${ORIGIN}${path}">${noindex ? '<meta name="robots" content="noindex">' : ""}
<meta name="google-site-verification" content="If7w0aQpztlZIafLmAhRgHqRGwtSgjyGRg53bMRwB5o">
<meta property="og:type" content="website"><meta property="og:site_name" content="PaidOnChain"><meta property="og:title" content="${esc(full)}"><meta property="og:description" content="${esc(desc)}"><meta property="og:url" content="${ORIGIN}${path}">
<meta name="twitter:card" content="summary"><meta name="theme-color" content="#0c0f10" media="(prefers-color-scheme: dark)"><meta name="theme-color" content="#fbfbf9" media="(prefers-color-scheme: light)">
<link rel="icon" href="data:image/svg+xml,${encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32"><rect width="32" height="32" rx="8" fill="#0a7350"/><path d="M9 16.5l4.5 4.5L23 11.5" fill="none" stroke="#fff" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/></svg>')}">
${THEME_HEAD}<style>${CSS}</style></head><body>
${header(path)}
<main id="content">${body}</main>
${footer()}
${SCRIPT}</body></html>`;
}

export function docsShell({ path, html, toc, prev, next }) {
  const side = `<aside class="side" aria-label="Documentation"><details open><summary>Documentation menu: ${esc((FLAT_NAV.find(([, h]) => h === path) || ["Overview"])[0])}</summary>${DOCS_NAV.map(g => `<h4>${g.title}</h4>${g.items.map(([l, h]) => `<a href="${h}"${h === path ? ' aria-current="page"' : ""}>${l}</a>`).join("")}`).join("")}</details></aside>`;
  const tocHtml = toc && toc.length > 2 ? `<nav class="toc" aria-label="On this page"><h4>On this page</h4>${toc.map(t => `<a href="#${t.id}">${esc(t.title)}</a>`).join("")}</nav>` : "";
  const pager = (prev || next) ? `<nav class="pager" aria-label="Pagination">${prev ? `<a href="${prev[1]}">← ${esc(prev[0])}</a>` : "<span></span>"}${next ? `<a href="${next[1]}">${esc(next[0])} →</a>` : ""}</nav>` : "";
  return `<div class="docs${tocHtml ? "" : " notoc"}">${side}<article>${html}${pager}</article>${tocHtml}</div>`;
}

export const FLAT_NAV = DOCS_NAV.flatMap(g => g.items);
