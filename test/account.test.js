// Account page (/account): static markup, links to it, and the shared key panel.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import W from "../worker/index.js";
import { ASSETS } from "../worker/site/assets.js";
import { PAGE_PATHS } from "../worker/site/index.js";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const env = { KV: { get: async () => null, put: async () => {} } };
const get = async p => { const r = await W.fetch(new Request("https://paidonchain.dev" + p), env); return { s: r.status, t: await r.text(), h: r.headers }; };

test("account page: served, private to search engines, under the strict CSP", async () => {
  const r = await get("/account");
  assert.equal(r.s, 200);
  assert.match(r.t, /<meta name="robots" content="noindex">/);
  assert.ok(!PAGE_PATHS.includes("/account"), "a noindex page stays out of the sitemap");
  assert.ok(r.t.includes(`<script type="module" src="${ASSETS.account}"></script>`));
  assert.ok(!/<script(?![^>]*\bsrc=)(?![^>]*ld\+json)/.test(r.t) && !/\sstyle=/.test(r.t), "no inline scripts or styles");
  assert.equal(r.h.get("content-security-policy"), (await get("/console")).h.get("content-security-policy"));
});

test("account page is linked from every page header, the console and the privacy policy", async () => {
  for (const p of ["/", "/docs", "/pricing", "/console"]) assert.match((await get(p)).t, /<a class="icon-btn" href="\/account" aria-label="Your account">/, p);
  assert.match((await get("/account")).t, /href="\/account" aria-label="Your account" aria-current="page"/);
  assert.match((await get("/legal/privacy")).t, /href="\/account"/);
  assert.match(readFileSync(join(ROOT, "site/src/console.js"), "utf8"), /href: "\/account"/);
});

test("account page never writes API values as HTML and never keeps the key outside this tab", () => {
  for (const f of ["account.js", "key-panel.js"]) {
    const s = readFileSync(join(ROOT, "site/src", f), "utf8");
    assert.ok(!/innerHTML|insertAdjacentHTML|outerHTML|localStorage|document\.cookie/.test(s), f);
  }
});
