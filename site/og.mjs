// Renders public/assets/og.jpg (1200x630) from the home page hero.
// No version and no network count in the picture, so a release does not make it stale.
// Needs Playwright with Chromium: node site/og.mjs [url]
import { createRequire } from "node:module";
const { chromium } = createRequire(import.meta.url)("playwright");
const url = process.argv[2] ?? "https://paidonchain.dev/";
const browser = await chromium.launch({ args: ["--enable-webgl", "--ignore-gpu-blocklist"] });
const page = await browser.newPage({ viewport: { width: 1200, height: 630 }, colorScheme: "dark" });
await page.goto(url, { waitUntil: "networkidle" });
await page.evaluate(() => {
  document.querySelector("#hero-h").previousElementSibling.textContent = "Stablecoins · native coins · any token by address";
  const lead = document.querySelector("#hero-h").nextElementSibling;
  lead.textContent = "One call tells you whether a transaction really paid your address. Signed receipts. PaidOnChain never holds funds.";
  lead.style.fontSize = "24px";
  for (let el = lead.nextElementSibling; el; el = el.nextElementSibling) el.style.visibility = "hidden";
  for (const el of document.querySelectorAll("header nav, header .icon-btn, header a:not(.logo)")) el.style.visibility = "hidden";
});
await page.waitForTimeout(9000); // the 3D scene loads late and fades in
await page.evaluate(() => {
  const walk = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  while (walk.nextNode()) if (/^\d+ EVM chains$/.test(walk.currentNode.data.trim())) walk.currentNode.data = "EVM chains";
});
await page.screenshot({ path: new URL("../public/assets/og.jpg", import.meta.url).pathname, type: "jpeg", quality: 88 });
await browser.close();
