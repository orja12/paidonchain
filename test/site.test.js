// Site integrity: every internal link and #anchor resolves, generated files are in sync,
// docs match the code, and no secrets or out-of-scope references ship in the repo.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync, statSync, existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { join } from "node:path";
import W from "../worker/index.js";
import { PAGE_PATHS } from "../worker/site/index.js";
import { LIB_SOURCES } from "../worker/lib-sources.js";
import { buildLibSources, toLF } from "../scripts/build-lib.mjs";
import { CHAINS } from "../src/index.js";
import { ASSETS } from "../worker/site/assets.js";
const PUBLIC = fileURLToPath(new URL("../public", import.meta.url));
const ROOT = fileURLToPath(new URL("..", import.meta.url));

const env = { KV: { get: async () => null, put: async () => {} } };
const get = async (p, accept = "text/html") => { const r = await W.fetch(new Request("https://site.test" + p, { headers: { accept } }), env); return { s: r.status, t: await r.text(), h: r.headers }; };
const pages = new Map();
for (const p of PAGE_PATHS) pages.set(p, await get(p));

test("every page renders with one h1, title, description, canonical and OG tags", () => {
  for (const [p, { s, t, h }] of pages) {
    assert.equal(s, 200, p);
    assert.equal((t.match(/<h1[\s>]/g) || []).length, 1, p + " h1 count");
    assert.match(t, /<title>[^<]{5,}<\/title>/, p); assert.match(t, /<meta name="description" content="[^"]{20,}">/, p);
    assert.ok(t.includes(`<link rel="canonical" href="https://paidonchain.dev${p}">`), p + " canonical");
    assert.match(t, /property="og:title"/, p);
    assert.match(h.get("content-type"), /text\/html/); assert.ok(h.get("content-security-policy"), p);
    const visible = t.replace(/<script[\s\S]*?<\/script>/g, "");
    assert.ok(!/lorem ipsum|\bTODO\b|\bFIXME\b|undefined<|>undefined/i.test(visible) && !/\bNaN\b/.test(visible), p + " placeholder text");
    assert.ok(!t.includes("```"), p + " unrendered markdown fence");
  }
});
test("SEO: titles and descriptions are unique, descriptions fit in 160 characters, product wording is not stablecoin-only", async () => {
  const text = h => h.replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"');
  const titles = new Map(), descs = new Map();
  for (const [p, { t }] of pages) {
    const title = text(t.match(/<title>([^<]*)<\/title>/)[1]), desc = text(t.match(/<meta name="description" content="([^"]*)">/)[1]);
    assert.ok(!titles.has(title), `${p} and ${titles.get(title)} share a title`); titles.set(title, p);
    assert.ok(!descs.has(desc), `${p} and ${descs.get(desc)} share a description`); descs.set(desc, p);
    assert.ok(desc.length <= 160, `${p}: description is ${desc.length} characters`);
    if (p !== "/changelog") assert.ok(!/verif(y|ies) (a |real )?stablecoin payments?/i.test(t), p + " describes the product as stablecoin-only");
  }
  for (const p of ["/llms.txt", "/openapi.json"]) assert.ok(!/verify stablecoin payments/i.test((await get(p, "*/*")).t), p);
});
test("all internal links and anchors resolve", async () => {
  const ids = new Map([...pages].map(([p, { t }]) => [p, new Set([...t.matchAll(/\sid="([^"]+)"/g)].map(m => m[1]))]));
  const extra = new Map();
  const bad = [];
  for (const [p, { t }] of pages) {
    for (const [, href] of t.matchAll(/(?:href|src)="([^"]+)"/g)) {
      if (/^(https?:|mailto:|data:)/.test(href)) continue;
      if (href.startsWith("/assets/")) { if (!existsSync(join(PUBLIC, href))) bad.push(`${p} -> ${href} (missing static asset)`); continue; }
      const [path, hash] = href.split("#");
      const target = path === "" ? p : path;
      if (!pages.has(target)) {
        if (!extra.has(target)) extra.set(target, (await get(target, "*/*")).s);
        if (extra.get(target) !== 200) bad.push(`${p} -> ${href} (${extra.get(target)})`);
        continue;
      }
      if (hash && !ids.get(target).has(hash)) bad.push(`${p} -> ${href} (missing anchor)`);
    }
  }
  assert.deepEqual(bad, []);
});
test("sitemap, robots and 404", async () => {
  const sm = await get("/sitemap.xml", "*/*");
  assert.equal((sm.t.match(/<loc>/g) || []).length, PAGE_PATHS.length); assert.equal(new Set(PAGE_PATHS).size, PAGE_PATHS.length, "no duplicate paths");
  assert.match((await get("/robots.txt", "*/*")).t, /Sitemap: https:\/\/site\.test\/sitemap\.xml/);
  const nf = await get("/docs/does-not-exist"); assert.equal(nf.s, 404); assert.match(nf.t, /noindex/);
});
test("served library is identical to src (run `npm run build:lib` after editing src)", () => {
  assert.equal(toLF(readFileSync(new URL("../worker/lib-sources.js", import.meta.url), "utf8")), buildLibSources());
  assert.equal(LIB_SOURCES["/lib/paidonchain.js"], toLF(readFileSync(new URL("../src/index.js", import.meta.url), "utf8")));
});
test("docs state the same chains, contracts and limits as the code", async () => {
  const chains = pages.get("/docs/chains").t;
  for (const c of Object.values(CHAINS)) { for (const t of Object.values(c.tokens)) assert.ok(chains.includes(t.address), c.key + " " + t.address); if (c.id) assert.ok(chains.includes(String(c.id)), c.key); for (const u of c.rpcs) assert.ok(chains.includes(u), u); }
  const api = pages.get("/docs/api").t;
  const workerSrc = readFileSync(new URL("../worker/app.js", import.meta.url), "utf8");
  const codes = new Set([...workerSrc.matchAll(/err\("([A-Z_]+)"/g)].map(m => m[1]));
  for (const c of codes) assert.ok(api.includes(c), "API reference documents " + c);
  for (const c of ["NOT_FOUND", "PENDING", "NOT_FINAL", "FAILED_TX", "NO_TRANSFER", "UNDERPAID", "RPC_TIMEOUT", "RPC_BAD_RESPONSE", "SIGNING_DISABLED", "SIGNING_ERROR", "ALREADY_CLAIMED"]) assert.ok(api.includes(c), c);
  const receipts = pages.get("/docs/receipts").t;
  const rsrc = readFileSync(new URL("../src/receipts.js", import.meta.url), "utf8");
  for (const r of new Set([...rsrc.matchAll(/fail\("([A-Z_]+)"/g)].map(m => m[1]))) assert.ok(receipts.includes(r), "receipts doc lists " + r);
  const pricing = pages.get("/pricing").t;
  for (const s of ["100 free / month", "0.001 USDC", "0xB1a65c3a55Cb23B230b3e11C1Ea08504a3099c8e", "Opening soon", "$29 / month", "From $149 / month"]) assert.ok(pricing.includes(s), s);
  assert.ok(!/billing\/upgrade/.test(pricing), "the public pricing page offers no way to buy while plans are not open");
});

function* files(dir) {
  for (const n of readdirSync(dir)) {
    if ([".git", "node_modules"].includes(n)) continue;
    const p = join(dir, n);
    if (statSync(p).isDirectory()) yield* files(p); else yield p;
  }
}
test("repo hygiene: no private keys, secrets or out-of-scope references", () => {
  const root = fileURLToPath(new URL("..", import.meta.url)).replace(/[\\/]$/, "");
  const hits = [];
  const forbidden = [
    [/"d"\s*:\s*"[A-Za-z0-9_-]{40,}"/, "private JWK"], [/-----BEGIN [A-Z ]*PRIVATE KEY-----/, "PEM private key"],
    [/\bpoc_[0-9a-f]{48}\b/, "API key"], [/\b(sk|pk)_(live|test)_[A-Za-z0-9]{10,}/, "secret token"],
    [new RegExp("ni" + "rium", "i"), "third-party project reference"], [new RegExp("\\b(Clau" + "de|Anthr" + "opic)\\b|documented exp" + "eriment|by an A" + "I\\b"), "authorship attribution (product voice only)"], [new RegExp("fault" + "line", "i"), "unrelated project reference"],
  ];
  // The one permitted third-party mention: this exact credit line, in these two files only.
  const CREDIT = "Signed receipts were proposed by Giovanny Amador (Ni" + "rium) in [#1](https://github.com/orja12/paidonchain/issues/1).";
  const CREDIT_FILES = ["README.md", join("worker", "site", "content", "docs.js")];
  for (const f of files(root)) {
    if (f.endsWith("test/site.test.js")) continue;
    let t = readFileSync(f, "utf8");
    if (CREDIT_FILES.some(c => f === join(root, c))) t = t.split(CREDIT).join("");
    for (const [re, what] of forbidden) if (re.test(t)) hits.push(`${f.slice(root.length)}: ${what}`);
  }
  assert.deepEqual(hits, []);
  for (const c of CREDIT_FILES) assert.equal(readFileSync(join(root, c), "utf8").split(CREDIT).length - 1, 1, c + " carries the receipts credit line exactly once");
  const gi = readFileSync(join(root, ".gitignore"), "utf8");
  assert.match(gi, /\.jwk/, ".gitignore excludes generated key files");
});

test("strict CSP: no inline scripts or styles anywhere in the pages", () => {
  for (const [p, { t, h }] of pages) {
    const csp = h.get("content-security-policy");
    assert.match(csp, /script-src 'self';/, p); assert.match(csp, /style-src 'self';/, p); assert.match(csp, /frame-ancestors 'none'/, p);
    assert.ok(!/unsafe-inline|unsafe-eval/.test(csp), p + " CSP");
    assert.ok(!/<script(?![^>]*\ssrc=)(?![^>]*type="application\/ld\+json")[^>]*>/.test(t), p + " has an inline <script>");
    for (const m of t.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)) JSON.parse(m[1]);   // JSON-LD must be valid JSON
    assert.ok(!/<style[\s>]/.test(t) && !/\sstyle="/.test(t), p + " has inline styles");
  }
});
test("static assets: manifest files exist, are hashed, budgets hold, licenses shipped", () => {
  for (const [k, url] of Object.entries(ASSETS)) assert.ok(existsSync(join(PUBLIC, url)), k + " " + url);
  for (const k of ["css", "app", "theme", "home", "playground", "hero"]) assert.match(ASSETS[k], /\.[0-9a-f]{10}\.(js|css)$/, k);
  const size = k => statSync(join(PUBLIC, ASSETS[k])).size;
  assert.ok(size("hero") < 600 * 1024, "hero bundle budget"); assert.ok(size("css") < 60 * 1024, "css budget");
  assert.ok(size("app") + size("theme") < 12 * 1024, "site-wide JS budget");
  assert.ok(statSync(join(PUBLIC, ASSETS.og)).size < 400 * 1024, "og image budget");
  const notices = readFileSync(join(PUBLIC, "assets", "THIRD_PARTY_NOTICES.txt"), "utf8");
  for (const s of ["three.js", "MIT", "SIL OPEN FONT LICENSE", "Inter", "JetBrains Mono"]) assert.ok(notices.toUpperCase().includes(s.toUpperCase()), s);
  const tp = pages.get("/legal/third-party").t;
  for (const s of ["three.js", "Inter", "JetBrains Mono", "SIL Open Font License 1.1", "zero third-party runtime dependencies"]) assert.ok(tp.includes(s), s);
  const pkg = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8"));
  assert.ok(!pkg.dependencies && !pkg.devDependencies, "published package stays dependency-free");
  assert.deepEqual(pkg.files, ["src", "bin", "README.md", "LICENSE"]);
});

test("public/ holds only hashed site assets; API paths always reach the Worker", () => {
  const walk = d => readdirSync(d).flatMap(n => statSync(join(d, n)).isDirectory() ? walk(join(d, n)) : [join(d, n)]);
  for (const f of walk(PUBLIC).map(f => f.slice(PUBLIC.length).replace(/\\/g, "/"))) assert.ok(f === "/_headers" || f.startsWith("/assets/"), "unexpected public file " + f);
  const toml = readFileSync(new URL("../wrangler.toml", import.meta.url), "utf8");
  assert.match(toml, /run_worker_first = \["\/v1\/\*", "\/\.well-known\/\*", "\/lib\/\*"\]/);
});

test("/lib modules revalidate on every load (ETag + no-cache) so deploys never mix versions", async () => {
  const env = { KV: { get: async () => null, put: async () => {} } };
  const r = await W.fetch(new Request("https://x.test/lib/receipts.js"), env);
  assert.equal(r.status, 200); assert.equal(r.headers.get("cache-control"), "no-cache");
  const etag = r.headers.get("etag"); assert.match(etag, /^"[0-9a-f]{32}"$/);
  const r2 = await W.fetch(new Request("https://x.test/lib/receipts.js", { headers: { "if-none-match": etag } }), env);
  assert.equal(r2.status, 304);
});

test("one version everywhere: package.json drives the docs badge, home badge and JSON-LD", async () => {
  const { VERSION } = await import("../worker/lib-sources.js");
  const pkg = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8"));
  assert.equal(VERSION, pkg.version, "run node scripts/build-lib.mjs after bumping package.json");
  const env = { KV: { get: async () => null, put: async () => {} } };
  const page = async p => (await W.fetch(new Request("https://x.test" + p), env)).text();
  const [maj, min] = pkg.version.split(".");
  assert.ok((await page("/docs/quickstart")).includes(`v${pkg.version}</span>`), "docs badge");
  const home = await page("/");
  assert.ok(home.includes(`v${maj}.${min} · MIT`), "home badge"); assert.ok(home.includes(`"softwareVersion":"${pkg.version}"`), "JSON-LD");
  for (const p of ["/", "/docs", "/docs/quickstart", "/docs/api", "/pricing"]) assert.ok(!/>v0\.[0-3]\b/.test(await page(p)), p + " has a stale version badge");
});

test("pricing follows the live billing setting", async () => {
  const kv = { get: async () => null, put: async () => {} };
  const closed = await (await W.fetch(new Request("https://x.test/pricing"), { KV: kv })).text();
  assert.ok(closed.includes("Opening soon") && !closed.includes("/console#billing"));
  const ns = { idFromName: n => n, get: () => ({ fetch: async () => Response.json({}) }) };
  const open = await (await W.fetch(new Request("https://x.test/pricing"), { KV: kv, LEDGER: ns, BILLING_ENABLED: "true", BILLING_PAY_TO_EVM: "0x" + "be".repeat(20) })).text();
  assert.ok(open.includes('href="/console#billing"') && !open.includes("Opening soon") && open.includes("$29 / month"));
  const half = await (await W.fetch(new Request("https://x.test/pricing"), { KV: kv, LEDGER: ns, BILLING_ENABLED: "true" })).text();
  assert.ok(half.includes("Opening soon"), "no payout address -> still closed");
});

test("contact: the Business quote link is complete and prefilled", async () => {
  const t = await (await W.fetch(new Request("https://x.test/contact"), { KV: { get: async () => null, put: async () => {} } })).text();
  const href = t.match(/<a href="([^"]*issues\/new\?title=Business[^"]*)"/)[1].replace(/&amp;/g, "&");
  const u = new URL(href);
  assert.equal(u.searchParams.get("title"), "Business quote request");
  assert.match(u.searchParams.get("body"), /Account reference \(from the console, never your API key\)/);
  assert.match(u.searchParams.get("body"), /What you need beyond Pro/);
});

test("domain cutover: pages, docs and repo files point at paidonchain.dev, never the old workers.dev host", async () => {
  const env = { KV: { get: async () => null, put: async () => {} } };
  for (const p of [...PAGE_PATHS, "/console", "/checkout/builder", "/status", "/openapi.json", "/llms.txt", "/postman.json"]) {
    const t = await (await W.fetch(new Request("https://paidonchain.dev" + p), env)).text();
    assert.ok(!t.includes("paidonchain.alrudaini-omar.workers.dev"), p + " still names the old host");
  }
  const home = await (await W.fetch(new Request("https://paidonchain.dev/"), env)).text();
  assert.ok(home.includes('<link rel="canonical" href="https://paidonchain.dev/">'));
  for (const f of ["README.md", "package.json", "site/src/widget.js"]) assert.ok(!readFileSync(join(ROOT, f), "utf8").includes("alrudaini-omar.workers.dev"), f);
  assert.equal(JSON.parse(readFileSync(join(ROOT, "package.json"), "utf8")).homepage, "https://paidonchain.dev");
});

test("support email: private channel on contact, privacy, terms, docs and the console", async () => {
  const env = { KV: { get: async () => null, put: async () => {} } };
  for (const p of ["/contact", "/legal/privacy", "/legal/terms", "/docs/plans-billing", "/docs/security"]) {
    const t = await (await W.fetch(new Request("https://paidonchain.dev" + p), env)).text();
    assert.match(t, /href="mailto:support@paidonchain\.dev\?subject=[^"]+"/, p + " has a mailto link");
    for (const m of t.matchAll(/href="mailto:([^"]+)"/g)) { const u = new URL("mailto:" + m[1].replace(/&amp;/g, "&")); assert.equal(u.pathname, "support@paidonchain.dev", p); assert.ok(u.searchParams.get("subject"), p + " subject"); }
  }
  const contact = await (await W.fetch(new Request("https://paidonchain.dev/contact"), env)).text();
  for (const s of ["Business quote request", "Billing question", "Data request", "Security report"]) assert.ok(contact.includes("subject=" + encodeURIComponent(s)), s);
  assert.ok(!/no phone or email support/i.test(contact));
  assert.ok(readFileSync(join(ROOT, "site/src/console.js"), "utf8").includes('"support@paidonchain.dev"'));
});

test("docs markdown has no escaped backticks or doubled line continuations (template-literal escaping slips)", async () => {
  const { CORE_DOCS } = await import("../worker/site/content/docs.js");
  for (const d of CORE_DOCS) {
    assert.ok(!d.body.includes("\\`"), `${d.path}: a literal \\\` in the markdown`);
    assert.ok(!/\\\\\n/.test(d.body), `${d.path}: a doubled \\\\ line continuation`);
  }
});

test("package: every export and bin target exists, each JS subpath ships types, homepage is paidonchain.dev", () => {
  const pkg = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8"));
  const exists = p => { try { return statSync(new URL("../" + p.replace(/^\.\//, ""), import.meta.url)).isFile(); } catch { return false; } };
  assert.equal(pkg.homepage, "https://paidonchain.dev");
  for (const [sub, t] of Object.entries(pkg.exports)) {
    if (typeof t === "string") { assert.ok(exists(t), sub); continue; }
    assert.ok(exists(t.default), `${sub} -> ${t.default}`);
    assert.ok(t.types && exists(t.types), `${sub} ships TypeScript types`);
    assert.ok(t.default.startsWith("./src/") && t.types.startsWith("./src/"), `${sub} is inside "files"`);
  }
  for (const b of Object.values(pkg.bin)) { assert.ok(exists(b), b); assert.match(readFileSync(new URL("../" + b, import.meta.url), "utf8"), /^#!\/usr\/bin\/env node\n/); }
  for (const s of ["./middleware", "./hono", "./express", "./next", "./mcp", "./x402"]) assert.ok(pkg.exports[s], s);
});
