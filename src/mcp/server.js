// PaidOnChain MCP server (Model Context Protocol, JSON-RPC 2.0). Zero dependencies; the transport lives in
// bin/paidonchain-mcp.js (stdio). Tools:
//   verify_payment   verify a transfer (locally with the library, or through the hosted API with a key)
//   check_receipt    check a PaidOnChain receipt offline against the published keys
//   create_checkout  create a hosted, non-custodial payment page            (needs POC_API_KEY)
//   top_up           credit a verified transfer to a payer's prepaid meter    (needs POC_API_KEY)
//   meter_balance    a payer's prepaid balance and recent entries             (needs POC_API_KEY)
// No tool can move money: payments are made by wallets; these tools only check and record them.
import { verifyPayment, checkVerifyReceipt, CHAINS } from "../index.js";

export const PROTOCOL_VERSIONS = ["2025-11-25", "2025-06-18", "2025-03-26", "2024-11-05"];
export const DEFAULT_API = "https://paidonchain.dev";

const str = (description, extra = {}) => ({ type: "string", description, ...extra });
const TOOLS = [
  { name: "verify_payment", title: "Verify a payment",
    description: "Check that a transaction paid at least min_amount of a stablecoin, a native coin, or any token (by contract address, with decimals) to an address, with enough confirmations. For listed tokens only the issuer's own contract counts, so look-alike tokens fail. Monero (chain monero) also needs the payer's tx_key or tx_proof, because the chain hides amounts and recipients. With order_id and an API key, the answer includes a signed receipt.",
    inputSchema: { type: "object", required: ["tx", "to", "min_amount"], additionalProperties: false, properties: {
      chain: str("Chain key, e.g. base, ethereum, solana, tron, bitcoin, monero", { default: "base" }), tx: str("Transaction hash or signature"), to: str("The address that should have been paid"),
      min_amount: str("Minimum amount as a decimal string, e.g. \"19.5\""), token: str("USDC (default), USDT, EURC, DAI, native, or any token's contract address (EVM), mint (Solana) or TRC-20 address (Tron)"),
      decimals: { type: "integer", minimum: 0, maximum: 36, description: "Required when token is an address that is not a listed token" },
      finality: { type: "string", enum: ["latest", "safe", "finalized"] }, order_id: str("Your order id (hosted API only): adds a signed receipt"),
      tx_key: str("Monero only: the payer's transaction key from their wallet (64 hex characters, or a multiple of 64)"),
      tx_proof: str("Monero only: an OutProofV2 string from the payer's wallet, instead of tx_key"), proof_message: str("Monero only: the message the tx_proof was made with"),
      claim: { type: "boolean", description: "Hosted API only, with order_id: reserve this transaction for the order so it can't pay twice" } } },
    annotations: { readOnlyHint: true, openWorldHint: true } },
  { name: "check_receipt", title: "Check a signed receipt",
    description: "Verify a PaidOnChain receipt's Ed25519 signature offline against the issuer's published keys, optionally requiring an order id and a successful payment.",
    inputSchema: { type: "object", required: ["receipt"], additionalProperties: false, properties: {
      receipt: { description: "The receipt object or its JSON string", oneOf: [{ type: "object" }, { type: "string" }] }, order_id: str("Expected order_id"),
      require_ok: { type: "boolean", default: true } } },
    annotations: { readOnlyHint: true, openWorldHint: false } },
  { name: "create_checkout", title: "Create a payment page",
    description: "Create a hosted, non-custodial checkout page: the buyer pays your address directly; the page detects and verifies the payment. Returns the page URL.",
    inputSchema: { type: "object", required: ["title", "amount", "options"], additionalProperties: false, properties: {
      title: str("What is being sold"), amount: str("Price as a decimal string"), order_id: str("Your order id"),
      options: { type: "array", minItems: 1, items: { type: "object", required: ["chain", "to"], properties: { chain: str("Chain key"), token: str("Token, default USDC"), to: str("Your receiving address") } } },
      expires_in: { type: "integer", minimum: 300, description: "Seconds the page stays open" } } },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true } },
  { name: "top_up", title: "Credit a top-up",
    description: "Verify a stablecoin transfer to your address and credit it to a payer's prepaid meter (one verification; the transaction is claimed so it can only top up once).",
    inputSchema: { type: "object", required: ["payer_id", "tx"], additionalProperties: false, properties: {
      payer_id: str("Your id for the payer"), chain: str("Chain key", { default: "base" }), tx: str("Transaction hash"), to: str("Your receiving address (default: your meter settings)"),
      token: { type: "string", enum: ["USDC", "USDT", "DAI", "EURC"] } } },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: true } },
  { name: "meter_balance", title: "Prepaid balance",
    description: "A payer's prepaid balance (per unit), recent top-ups and debits, and spend tokens.",
    inputSchema: { type: "object", required: ["payer_id"], additionalProperties: false, properties: { payer_id: str("Your id for the payer") } },
    annotations: { readOnlyHint: true, openWorldHint: true } },
];
const NEEDS_KEY = new Set(["create_checkout", "top_up", "meter_balance"]);

/**
 * options: { apiKey (enables hosted tools), api (default https://paidonchain.dev), fetch, name, version, keys (JWKS for check_receipt) }
 * Returns { handle(message) -> response | null, tools }.
 */
export function createMcpServer(options = {}) {
  const { apiKey = null, api = DEFAULT_API, name = "paidonchain", version = "0.0.0" } = options;
  const doFetch = options.fetch ?? globalThis.fetch;
  const base = api.replace(/\/$/, "");
  let jwks = options.keys ?? null;

  const hosted = async (method, path, body) => {
    const r = await doFetch(base + path, { method, headers: { authorization: "Bearer " + apiKey, "content-type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
    return { status: r.status, j: await r.json().catch(() => ({})) };
  };
  const ok = out => ({ content: [{ type: "text", text: JSON.stringify(out, null, 2) }], structuredContent: out, isError: false });
  const fail = msg => ({ content: [{ type: "text", text: msg }], isError: true });

  async function callTool(tool, a = {}) {
    if (NEEDS_KEY.has(tool) && !apiKey) return fail(`${tool} needs a PaidOnChain API key: set POC_API_KEY (create one with POST ${base}/v1/keys).`);
    switch (tool) {
      case "verify_payment": {
        const chain = a.chain ?? "base";
        if (apiKey) {
          const { status, j } = await hosted("POST", "/v1/verify", { chain, tx: a.tx, to: a.to, min_amount: a.min_amount, token: a.token, decimals: a.decimals, finality: a.finality, order_id: a.order_id, claim: a.claim,
            tx_key: a.tx_key, tx_proof: a.tx_proof, proof_message: a.proof_message });
          return status >= 500 ? fail(`PaidOnChain answered ${status}: ${j.error || "unavailable"}`) : ok(j);
        }
        if (a.order_id || a.claim) return fail("order_id and claim need the hosted API: set POC_API_KEY.");
        if (!CHAINS[chain]) return fail(`Unknown chain "${chain}". Supported: ${Object.keys(CHAINS).join(", ")}`);
        try { return ok(await verifyPayment({ chain, tx: a.tx, to: a.to, minAmount: a.min_amount, token: a.token, decimals: a.decimals, finality: a.finality,
          txKey: a.tx_key, txProof: a.tx_proof, proofMessage: a.proof_message, fetch: doFetch })); }
        catch (e) { return fail(`${e.code || "ERROR"}: ${e.message}`); }
      }
      case "check_receipt": {
        let receipt = a.receipt;
        if (typeof receipt === "string") { try { receipt = JSON.parse(receipt); } catch { return ok({ valid: false, reason: "MALFORMED" }); } }
        if (!jwks) { try { jwks = await (await doFetch(base + "/.well-known/paidonchain-keys.json")).json(); } catch { return fail("Couldn't load the published keys; retry."); } }
        return ok(await checkVerifyReceipt(receipt, { keys: jwks, requireOk: a.require_ok !== false && receipt?.payload?.type !== "meter_debit", ...(a.order_id != null ? { orderId: a.order_id } : {}) }));
      }
      case "create_checkout": {
        const { status, j } = await hosted("POST", "/v1/checkouts", { title: a.title, amount: a.amount, options: a.options, order_id: a.order_id, expires_in: a.expires_in });
        return status >= 400 ? fail(`${j.code || status}: ${j.error || "checkout not created"}`) : ok({ url: j.checkout.url, checkout: j.checkout });
      }
      case "top_up": {
        const { status, j } = await hosted("POST", `/v1/meters/${encodeURIComponent(a.payer_id)}/topups`, { chain: a.chain ?? "base", tx: a.tx, to: a.to, token: a.token });
        return status >= 400 ? fail(`${j.code || status}: ${j.error || "top-up not credited"}`) : ok(j);
      }
      case "meter_balance": {
        const { status, j } = await hosted("GET", `/v1/meters/${encodeURIComponent(a.payer_id)}`);
        return status >= 400 ? fail(`${j.code || status}: ${j.error || "no meter"}`) : ok(j);
      }
    }
    return null;
  }

  async function handle(msg) {
    if (Array.isArray(msg)) { const out = (await Promise.all(msg.map(handle))).filter(Boolean); return out.length ? out : null; }
    if (!msg || msg.jsonrpc !== "2.0" || typeof msg.method !== "string") return { jsonrpc: "2.0", id: msg?.id ?? null, error: { code: -32600, message: "Invalid request" } };
    const isNotification = msg.id === undefined;
    const reply = result => (isNotification ? null : { jsonrpc: "2.0", id: msg.id, result });
    const error = (code, message) => (isNotification ? null : { jsonrpc: "2.0", id: msg.id, error: { code, message } });
    switch (msg.method) {
      case "initialize": {
        const asked = msg.params?.protocolVersion;
        return reply({ protocolVersion: PROTOCOL_VERSIONS.includes(asked) ? asked : PROTOCOL_VERSIONS[0], capabilities: { tools: { listChanged: false } }, serverInfo: { name, title: "PaidOnChain", version },
          instructions: "Verify crypto payments (stablecoins, native coins, any token by contract address) on 28 networks, and PaidOnChain receipts. Payments are made by wallets; these tools only check and record them. " + (apiKey ? "Hosted tools are enabled." : "Set POC_API_KEY to enable create_checkout, top_up and meter_balance.") });
      }
      case "notifications/initialized": case "notifications/cancelled": return null;
      case "ping": return reply({});
      case "tools/list": return reply({ tools: TOOLS });
      case "tools/call": {
        const t = msg.params?.name;
        if (!TOOLS.some(x => x.name === t)) return error(-32602, `Unknown tool: ${t}`);
        try { return reply(await callTool(t, msg.params?.arguments ?? {})); }
        catch (e) { return reply(fail(`Tool failed: ${String(e?.message || e).slice(0, 200)}`)); }
      }
      default: return error(-32601, `Method not found: ${msg.method}`);
    }
  }
  return { handle, tools: TOOLS };
}
