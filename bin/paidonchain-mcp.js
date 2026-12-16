#!/usr/bin/env node
// PaidOnChain MCP server over stdio. Run: npx -y -p paidonchain paidonchain-mcp
// Env: POC_API_KEY (optional; enables create_checkout, top_up, meter_balance and hosted verification), POC_API_URL.
import { createInterface } from "node:readline";
import { readFileSync } from "node:fs";
import { createMcpServer } from "../src/mcp/server.js";

const { version } = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8"));
const server = createMcpServer({ apiKey: process.env.POC_API_KEY || null, api: process.env.POC_API_URL || undefined, version });
const rl = createInterface({ input: process.stdin, terminal: false });
// lines are handled one at a time, so replies come back in the order requests arrived
let queue = Promise.resolve();
rl.on("line", line => {
  queue = queue.then(async () => {
    if (!line.trim()) return;
    let msg;
    try { msg = JSON.parse(line); } catch { process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id: null, error: { code: -32700, message: "Parse error" } }) + "\n"); return; }
    const out = await server.handle(msg);
    if (out) process.stdout.write(JSON.stringify(out) + "\n");
  }).catch(e => process.stderr.write(String(e?.stack || e) + "\n"));
});
