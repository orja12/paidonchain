// MCP Registry metadata: server.json must match package.json (the registry checks mcpName against the npm package).
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const pkg = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8"));
const server = JSON.parse(readFileSync(new URL("../server.json", import.meta.url), "utf8"));
const bin = readFileSync(new URL("../bin/paidonchain-mcp.js", import.meta.url), "utf8");

test("server.json matches the npm package and the official schema's limits", () => {
  assert.match(server.$schema, /^https:\/\/static\.modelcontextprotocol\.io\/schemas\/\d{4}-\d{2}-\d{2}\/server\.schema\.json$/);
  assert.equal(server.name, pkg.mcpName, "registry verifies ownership via mcpName in the published package.json");
  assert.match(server.name, /^io\.github\.orja12\/[a-zA-Z0-9._-]+$/, "GitHub auth namespace");
  assert.ok(server.description.length >= 1 && server.description.length <= 100, "description is at most 100 characters");
  assert.ok(!server.title || server.title.length <= 100);
  assert.equal(server.version, pkg.version, "server.json version follows package.json");
  assert.equal(server.repository.url, "https://github.com/orja12/paidonchain");
  const p = server.packages[0];
  assert.equal(p.registryType, "npm"); assert.equal(p.identifier, pkg.name); assert.equal(p.version, pkg.version); assert.equal(p.transport.type, "stdio");
  assert.equal(Object.keys(pkg.bin).length, 1, "npx <package> runs the single bin");
  for (const v of p.environmentVariables) { assert.ok(bin.includes(`process.env.${v.name}`), v.name + " is read by the bin"); assert.equal(v.isRequired, false, "the server works without a key"); }
  assert.ok(!pkg.files.includes("server.json"), "registry metadata is not part of the npm tarball");
});
