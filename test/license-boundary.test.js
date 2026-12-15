// The npm library (src/) is MIT and must never depend on AGPL code in cloud/.
import test from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const walk = d => readdirSync(d).flatMap(f => { const p = join(d, f); return statSync(p).isDirectory() ? walk(p) : [p]; });
const root = fileURLToPath(new URL("..", import.meta.url));   // Windows-safe

test("src/ never imports cloud/ (npm package stays MIT-only)", () => {
  for (const f of walk(join(root, "src")).filter(f => /\.(m?js|ts)$/.test(f))) {
    assert.doesNotMatch(readFileSync(f, "utf8"), /from\s+["'][^"']*cloud\//, f);
  }
  const pkg = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
  assert.deepEqual(pkg.files.filter(x => /cloud/.test(x)), [], "package.json files must not include cloud/");
  assert.equal(pkg.license, "MIT");
  assert.equal(pkg.dependencies, undefined, "zero runtime dependencies");
});

test("every cloud/ source file carries the AGPL SPDX header", () => {
  assert.match(readFileSync(join(root, "cloud/LICENSE"), "utf8"), /GNU AFFERO GENERAL PUBLIC LICENSE\s+Version 3/);
  for (const f of walk(join(root, "cloud")).filter(f => /\.(m?js|ts)$/.test(f))) {
    assert.match(readFileSync(f, "utf8").split("\n", 3).join("\n"), /SPDX-License-Identifier: AGPL-3\.0-only/, f);
  }
});

test("Worker entry module exports only the handler and Durable Object classes", async () => {
  // With a Durable Object bound, workerd treats every named export of the main module as an entry point
  // and refuses to start if one is a plain constant or helper.
  const m = await import("../worker/index.js");
  assert.deepEqual(Object.keys(m).sort(), ["Ledger", "default"]);
  assert.equal(typeof m.Ledger, "function");
});
