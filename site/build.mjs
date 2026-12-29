// Builds the website's static assets into ../public/assets and writes ../worker/site/assets.js
// (a manifest of hashed URLs). Run: cd site && npm install && npm run build
// Third-party code here is website-only; the npm package (src/) stays dependency-free.
import { build } from "esbuild";
import { readFileSync, writeFileSync, mkdirSync, rmSync, copyFileSync, existsSync, readdirSync } from "node:fs";
import { createHash } from "node:crypto";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url)), root = join(here, ".."), out = join(root, "public", "assets");
const keep = new Set(["og.jpg"]);  // rendered from the live 3D scene (see README in site/)
if (existsSync(out)) for (const f of readdirSync(out)) if (!keep.has(f) && f !== "fonts") rmSync(join(out, f), { recursive: true });
mkdirSync(join(out, "fonts"), { recursive: true });
const hash = buf => createHash("sha256").update(buf).digest("hex").slice(0, 10);
const manifest = {};
const emit = (key, name, ext, buf) => { const file = `${name}.${hash(buf)}.${ext}`; writeFileSync(join(out, file), buf); manifest[key] = "/assets/" + file; return file; };

// Fonts (latin subsets, variable weight)
const fonts = {
  "inter-latin-wght-normal.woff2": "node_modules/@fontsource-variable/inter/files/inter-latin-wght-normal.woff2",
  "jetbrains-mono-latin-wght-normal.woff2": "node_modules/@fontsource-variable/jetbrains-mono/files/jetbrains-mono-latin-wght-normal.woff2",
};
for (const [n, src] of Object.entries(fonts)) copyFileSync(join(here, src), join(out, "fonts", n));
manifest.fontInter = "/assets/fonts/inter-latin-wght-normal.woff2";

// CSS (font URLs are relative to /assets/)
const css = await build({ entryPoints: [join(here, "src/site.css")], bundle: true, minify: true, write: false, external: ["/assets/*"] });
emit("css", "site", "css", Buffer.from(css.outputFiles[0].text));

// Classic scripts and ES modules
for (const [key, file, fmt] of [["theme", "theme.js", "iife"], ["app", "app.js", "iife"], ["home", "home.js", "esm"], ["playground", "playground.js", "esm"], ["hero", "hero.js", "esm"], ["chains", "chains.js", "esm"], ["calculator", "calculator.js", "esm"], ["status", "status.js", "esm"], ["pay", "pay.js", "esm"], ["receipt", "receipt.js", "esm"], ["builder", "builder.js", "esm"], ["widget", "widget.js", "iife"], ["console", "console.js", "esm"], ["account", "account.js", "esm"], ["x402test", "x402test.js", "esm"]]) {
  const r = await build({ entryPoints: [join(here, "src", file)], bundle: true, minify: true, format: fmt, target: "es2020", write: false, external: ["/lib/*"], legalComments: "eof" });
  emit(key, file.replace(/\.js$/, ""), "js", Buffer.from(r.outputFiles[0].text));
}

// Favicon
const icon = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#0c9a6b"/><stop offset="1" stop-color="#2f5bea"/></linearGradient></defs><rect width="32" height="32" rx="9" fill="url(#g)"/><path d="M11 16.4l3.4 3.4L21.2 13" fill="none" stroke="#fff" stroke-width="2.8" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
emit("icon", "icon", "svg", Buffer.from(icon));
manifest.og = "/assets/og.jpg";

// License texts
const lic = (title, p) => `==== ${title} ====\n\n${readFileSync(join(here, p), "utf8").trim()}\n\n`;
writeFileSync(join(out, "THIRD_PARTY_NOTICES.txt"),
  "Third-party software used by the PaidOnChain website (not by the paidonchain npm package).\n\n" +
  lic("three.js (MIT)", "node_modules/three/LICENSE") +
  lic("Inter (SIL OFL 1.1)", "node_modules/@fontsource-variable/inter/LICENSE") +
  lic("JetBrains Mono (SIL OFL 1.1)", "node_modules/@fontsource-variable/jetbrains-mono/LICENSE") +
  // qrcode-generator ships its license in the source header (no LICENSE file): header + the MIT terms it names
  `==== qrcode-generator (MIT) ====\n\n${readFileSync(join(here, "node_modules/qrcode-generator/dist/qrcode.mjs"), "utf8").split("\n").slice(0, 15).map(l => l.replace(/^\/\/ ?/, "")).join("\n").trim()}\n\nCopyright (c) 2009 Kazuhiko Arase\n\nPermission is hereby granted, free of charge, to any person obtaining a copy of this software and associated documentation files (the "Software"), to deal in the Software without restriction, including without limitation the rights to use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies of the Software, and to permit persons to whom the Software is furnished to do so, subject to the following conditions:\n\nThe above copyright notice and this permission notice shall be included in all copies or substantial portions of the Software.\n\nTHE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.\n\n`);

// Cache headers for Cloudflare static assets: hashed files are immutable.
writeFileSync(join(root, "public", "_headers"), `/assets/*\n  X-Content-Type-Options: nosniff\n  Cache-Control: public, max-age=31536000, immutable\n/assets/og.jpg\n  ! Cache-Control\n  Cache-Control: public, max-age=86400\n/assets/THIRD_PARTY_NOTICES.txt\n  ! Cache-Control\n  Cache-Control: public, max-age=86400\n`);

writeFileSync(join(root, "worker", "site", "assets.js"), "// GENERATED by site/build.mjs. Do not edit by hand.\nexport const ASSETS = " + JSON.stringify(manifest, null, 1) + ";\n");
for (const f of readdirSync(out).sort()) if (f !== "fonts") console.log(f.padEnd(34), (readFileSync(join(out, f)).length / 1024).toFixed(1) + " KB");
console.log("fonts/", readdirSync(join(out, "fonts")).map(f => f + " " + (readFileSync(join(out, "fonts", f)).length / 1024).toFixed(1) + " KB").join(", "));
