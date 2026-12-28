// OpenAPI 3.1 description of the hosted API, generated from the live registry and constants so it
// cannot drift from the code. Also derives a Postman (v2.1) collection and llms.txt.
import { REGISTRY } from "../src/index.js";
import { EVENT_TYPES } from "../cloud/hooks.js";
const CHK = { name: "id", in: "path", required: true, schema: { type: "string", pattern: "^chk_[0-9a-f]{28}$" } };
const ID = p => ({ name: "id", in: "path", required: true, schema: { type: "string", pattern: `^${p}_[0-9a-f]{20}$` } });

const CHAIN_KEYS = Object.keys(REGISTRY);
const err = { $ref: "#/components/schemas/Error" };
const resp = (description, schema) => ({ description, content: { "application/json": { schema } } });
const errors = (...codes) => Object.fromEntries(codes.map(c => [c, resp({ 400: "Invalid input (not billed)", 401: "Missing or invalid API key", 402: "Quota exceeded or payment not found", 403: "Plan limit reached", 410: "No longer available", 404: "Not found", 405: "Wrong method", 409: "Conflict", 413: "Body too large", 429: "Rate limited", 501: "Feature not enabled on this deployment", 502: "Upstream RPC failed (not billed)", 503: "Temporarily unavailable (not billed)" }[c], err)]));

export function openapi({ origin, API_VERSION, FREE_PER_MONTH, CHECKS_PER_USDC, MIN_PURCHASE_USDC, TREASURY, CREDIT_CHAINS }) {
  return {
    openapi: "3.1.0",
    info: {
      title: "PaidOnChain API",
      version: API_VERSION,
      summary: "Verify crypto payments on EVM chains, Solana, Tron, Bitcoin and Monero, with optional Ed25519-signed receipts and double-claim protection.",
      description: `Non-custodial: buyers pay your address directly; the API only reads public chain data. ${FREE_PER_MONTH} free verifications per key per month, then ${1 / CHECKS_PER_USDC} USDC per verification from prepaid credits. Invalid requests and RPC failures are never billed. Docs: ${origin}/docs/api`,
      license: { name: "MIT (library and core API); AGPL-3.0-only (managed features in cloud/)", url: "https://github.com/orja12/paidonchain/blob/main/LICENSING.md" },
    },
    externalDocs: { description: "API reference", url: origin + "/docs/api" },
    servers: [{ url: origin }],
    security: [{ apiKey: [] }],
    tags: [{ name: "Verification" }, { name: "Claims" }, { name: "Meters" }, { name: "Watching" }, { name: "Reconciliation" }, { name: "Webhooks" }, { name: "Checkout" }, { name: "Account" }, { name: "Discovery" }],
    paths: {
      "/v1/verify/batch": { post: { tags: ["Verification"], operationId: "verifyBatch", summary: "Verify up to 100 transfers in one request",
        description: "Each item is a /v1/verify request body and runs through /v1/verify (same validation, billing per item, claims and receipts). Results come back in order with each item's HTTP status; invalid items are not billed. Body up to 256 KB.",
        requestBody: { required: true, content: { "application/json": { schema: { type: "object", required: ["items"], properties: { items: { type: "array", minItems: 1, maxItems: 100, items: { $ref: "#/components/schemas/VerifyRequest" } } } } } } },
        responses: { 200: resp("Per-item results", { type: "object", properties: { ok: { const: true }, count: { type: "integer" }, paid: { type: "integer" }, billed: { type: "integer" }, results: { type: "array", items: { type: "object", properties: { index: { type: "integer" }, status: { type: "integer" } }, additionalProperties: true } }, usage: { type: ["object", "null"] } } }), ...errors(400, 401, 413) } } },
      "/v1/x402/verify": { post: { tags: ["Verification"], operationId: "verifyX402Settlement", summary: "Check on-chain that an x402 settlement paid the requirements (PaidOnChain never settles)",
        description: "Pass the PaymentRequirements you answered with and the facilitator's settlement (object, or the X-PAYMENT-RESPONSE header value). Optionally the client's X-PAYMENT payload, to cross-check recipient and value. The transfer is verified like /v1/verify (one verification); the payer must be among the token senders. With claim: true the transaction is claimed for order_id (default x402:<tx>), and the claim is released if the payer does not match.",
        requestBody: { required: true, content: { "application/json": { schema: { type: "object", required: ["requirements", "settlement"], properties: { requirements: { type: "object", required: ["network", "payTo", "asset", "maxAmountRequired"], properties: { scheme: { type: "string" }, network: { type: "string" }, payTo: { type: "string" }, asset: { type: "string" }, maxAmountRequired: { type: "string", pattern: "^[0-9]+$" } } }, settlement: { oneOf: [{ type: "string" }, { type: "object", required: ["transaction"], properties: { success: { type: "boolean" }, transaction: { type: "string" }, network: { type: "string" }, payer: { type: "string" } } }] }, payment: { oneOf: [{ type: "string" }, { type: "object" }] }, claim: { type: "boolean" }, order_id: { type: "string" } } } } } },
        responses: { 200: resp("Verdict: ok, or code PAYER_MISMATCH / UNDERPAID / NOT_FOUND / ...; billed as one verification", { type: "object", properties: { ok: { type: "boolean" }, code: { type: "string" }, chain: { type: "string" }, tx: { type: "string" }, payer: { type: ["string", "null"] }, paid: { type: ["string", "null"] }, receipt: { type: ["object", "null"] }, claim: { type: ["object", "null"] }, billed: { type: "string" } } }), ...errors(400, 401, 402, 409, 502, 503) } } },
      "/v1/verify": { post: {
        tags: ["Verification"], operationId: "verifyPayment", summary: "Verify that a transaction paid at least min_amount of a token to an address",
        description: "With an API key: billed as one verification. Without an Authorization header, where x402 is enabled (GET /v1/health: x402.enabled): HTTP 402 with a PAYMENT-REQUIRED header; pay 0.001 USDC on Base with an x402 v2 client and send the request again with PAYMENT-SIGNATURE. claim: true needs an API key.",
        security: [{ apiKey: [] }, {}],
        parameters: [{ name: "PAYMENT-SIGNATURE", in: "header", required: false, schema: { type: "string" }, description: "x402 v2 PaymentPayload (base64 JSON), for calls without an API key" }],
        requestBody: { required: true, content: { "application/json": { schema: { $ref: "#/components/schemas/VerifyRequest" }, examples: {
          base: { summary: "USDC on Base", value: { chain: "base", tx: "0x" + "ab".repeat(32), to: "0x" + "22".repeat(20), min_amount: "19" } },
          claim: { summary: "With receipt and double-claim protection", value: { chain: "ethereum", token: "USDT", tx: "0x" + "ab".repeat(32), to: "0x" + "22".repeat(20), min_amount: "250", order_id: "1042", claim: true } },
        } } } },
        responses: { 200: resp("Verification result (ok true or false). Billed unless claim.status is existing.", { $ref: "#/components/schemas/VerifyResult" }), ...errors(400, 401, 402, 409, 413, 429, 501, 502, 503) },
      } },
      "/v1/addresses": {
        get: { tags: ["Watching"], operationId: "listAddresses", summary: "Your watched receiving addresses, with the per-account RPC settings (URLs masked)", responses: { 200: resp("Addresses", { type: "object", properties: { ok: { const: true }, addresses: { type: "array", items: { $ref: "#/components/schemas/WatchedAddress" } }, settings: { $ref: "#/components/schemas/AddressSettings" } } }), ...errors(401, 501, 503) } },
        post: { tags: ["Watching"], operationId: "addAddress", summary: "Watch one of your own receiving addresses for incoming issuer-token (and native) transfers", description: "Scans start at the current block (no history). Each incoming transfer is verified like /v1/verify, then matched to an open checkout with exactly that amount, or to a meter payer whose sender address topped up before; otherwise `payment.unmatched` is emitted. A match is billed as one verification; detection and unmatched transfers are not billed. Registering the same chain and address again updates it (200).",
          requestBody: { required: true, content: { "application/json": { schema: { type: "object", required: ["chain", "address"], properties: { chain: { $ref: "#/components/schemas/Chain" }, address: { type: "string" }, tokens: { type: "array", maxItems: 8, items: { type: "string" }, description: "Issuer token symbols and/or \"native\". Default: the chain's issuer tokens (Bitcoin: native). Native coins on EVM chains need your own RPC for that chain." }, label: { type: "string", maxLength: 80 }, match: { type: "array", items: { type: "string", enum: ["checkouts", "meters"] }, description: "Default both; [] records and reports only." } } } } } },
          responses: { 200: resp("Updated", { type: "object", properties: { ok: { const: true }, address: { $ref: "#/components/schemas/WatchedAddress" }, existing: { const: true } } }), 201: resp("Watching", { type: "object", properties: { ok: { const: true }, address: { $ref: "#/components/schemas/WatchedAddress" } } }), ...errors(400, 401, 403, 501, 503) } } },
      "/v1/addresses/{id}": {
        get: { tags: ["Watching"], operationId: "getAddress", summary: "A watched address and its latest 50 transfers", parameters: [ID("adr")], responses: { 200: resp("Address", { type: "object", properties: { ok: { const: true }, address: { $ref: "#/components/schemas/WatchedAddress" }, transfers: { type: "array", items: { $ref: "#/components/schemas/Transfer" } } } }), ...errors(401, 404, 501, 503) } },
        delete: { tags: ["Watching"], operationId: "deleteAddress", summary: "Stop watching an address (its transfer history is kept)", parameters: [ID("adr")], responses: { 200: resp("Deleted", { type: "object", properties: { ok: { const: true }, deleted: { const: true } } }), ...errors(401, 404, 501, 503) } } },
      "/v1/transfers": { get: { tags: ["Watching"], operationId: "listTransfers", summary: "Detected incoming transfers: pending (waiting for confirmations), matched, unmatched or ignored",
        parameters: [{ name: "status", in: "query", schema: { type: "string", enum: ["pending", "matched", "unmatched", "ignored"] } }, { name: "address_id", in: "query", schema: { type: "string", pattern: "^adr_[0-9a-f]{20}$" } }, { name: "limit", in: "query", schema: { type: "integer", maximum: 200 } }],
        responses: { 200: resp("Transfers", { type: "object", properties: { ok: { const: true }, transfers: { type: "array", items: { $ref: "#/components/schemas/Transfer" } } } }), ...errors(400, 401, 501, 503) } } },
      "/v1/address-settings": {
        get: { tags: ["Watching"], operationId: "getAddressSettings", summary: "Your own RPC endpoints per chain (masked)", responses: { 200: resp("Settings", { type: "object", properties: { ok: { const: true }, settings: { $ref: "#/components/schemas/AddressSettings" } } }), ...errors(401, 501, 503) } },
        post: { tags: ["Watching"], operationId: "setAddressSettings", summary: "Set your own RPC endpoints per chain (used first for watching; replaces the previous settings)", requestBody: { required: true, content: { "application/json": { schema: { type: "object", properties: { rpc: { type: "object", additionalProperties: { oneOf: [{ type: "string" }, { type: "array", maxItems: 3, items: { type: "string" } }, { type: "null" }] } } } } } } },
          responses: { 200: resp("Settings", { type: "object", properties: { ok: { const: true }, settings: { $ref: "#/components/schemas/AddressSettings" } } }), ...errors(400, 401, 501, 503) } } },
      "/v1/reconciliation": { get: { tags: ["Reconciliation"], operationId: "getReconciliation", summary: "Month-close report: matched, overpaid, underpaid, unmatched and reverted payments, with totals per token",
        parameters: [{ name: "period", in: "query", schema: { type: "string", pattern: "^\\d{4}-\\d{2}$" }, description: "YYYY-MM (UTC). Default: the current month." }, { name: "currency", in: "query", schema: { type: "string", pattern: "^[A-Za-z]{3}$", default: "USD" } }, { name: "rate.{SYMBOL}", in: "query", description: "Your rate: value of one token in `currency` (e.g. rate.ETH=3120.5). Requires rate_source and rate_as_of. Without a rate, only stablecoins in their own unit are valued (face value).", schema: { type: "string" } }, { name: "rate_source", in: "query", schema: { type: "string", maxLength: 120 } }, { name: "rate_as_of", in: "query", schema: { type: "string", format: "date-time" } }],
        responses: { 200: resp("Report", { type: "object", properties: { ok: { const: true }, period: { type: "string" }, closed: { type: "boolean" }, counts: { type: "object" }, totals: { type: "array", items: { type: "object" } }, entries: { type: "array", items: { $ref: "#/components/schemas/ReconciliationEntry" } }, statement_url: { type: "string" } } }), ...errors(400, 401, 413, 501, 503) } } },
      "/v1/exports": { get: { tags: ["Reconciliation"], operationId: "exportPeriod", summary: "Export a month as CSV: generic, or bank-statement files for Xero, QuickBooks Online or Fiken (Business plan)",
        parameters: [{ name: "period", in: "query", schema: { type: "string", pattern: "^\\d{4}-\\d{2}$" } }, { name: "format", in: "query", schema: { type: "string", enum: ["csv", "xero", "quickbooks", "fiken"], default: "csv" } }, { name: "currency", in: "query", schema: { type: "string", pattern: "^[A-Za-z]{3}$", default: "USD" } }, { name: "rate.{SYMBOL}", in: "query", description: "Your rate: value of one token in `currency` (e.g. rate.ETH=3120.5). Requires rate_source and rate_as_of. Without a rate, only stablecoins in their own unit are valued (face value).", schema: { type: "string" } }, { name: "rate_source", in: "query", schema: { type: "string", maxLength: 120 } }, { name: "rate_as_of", in: "query", schema: { type: "string", format: "date-time" } }],
        responses: { 200: { description: "CSV file. x-export-rows: rows written; x-export-skipped: received payments left out of an accounting format because they have no value in `currency`.", content: { "text/csv": { schema: { type: "string" } } } }, ...errors(400, 401, 403, 413, 501, 503) } } },
      "/v1/transfers/{id}/match": { post: { tags: ["Watching"], operationId: "matchTransfer", summary: "Month close: bind an unmatched transfer to an order (claims the transaction from the stored verification; not billed)", parameters: [ID("trf")],
        requestBody: { required: true, content: { "application/json": { schema: { type: "object", required: ["order_id"], properties: { order_id: { type: "string" } } } } } },
        responses: { 200: resp("Matched", { type: "object", properties: { ok: { const: true }, transfer: { $ref: "#/components/schemas/Transfer" }, claim: { type: "object" } } }), ...errors(400, 401, 404, 409, 501, 503) } } },
      "/v1/meter-settings": {
        get: { tags: ["Meters"], operationId: "getMeterSettings", summary: "Where payers top up: receiving address per chain, accepted tokens, minimum top-up", responses: { 200: resp("Settings", { type: "object", properties: { ok: { const: true }, settings: { $ref: "#/components/schemas/MeterSettings" } } }), ...errors(401, 501, 503) } },
        post: { tags: ["Meters"], operationId: "setMeterSettings", summary: "Set where payers top up (shown in 402 answers)", requestBody: { required: true, content: { "application/json": { schema: { $ref: "#/components/schemas/MeterSettings" } } } },
          responses: { 200: resp("Settings", { type: "object", properties: { ok: { const: true }, settings: { $ref: "#/components/schemas/MeterSettings" } } }), ...errors(400, 401, 501, 503) } } },
      "/v1/meters": { get: { tags: ["Meters"], operationId: "listMeters", summary: "Prepaid balances by payer, and this month's debit count", responses: { 200: resp("Meters", { type: "object", properties: { ok: { const: true }, meters: { type: "array", items: { $ref: "#/components/schemas/Meter" } }, usage: { type: "object", properties: { month: { type: "string" }, debits: { type: "integer" } } } } }), ...errors(401, 501, 503) } } },
      "/v1/meters/{payer_id}": { get: { tags: ["Meters"], operationId: "getMeter", summary: "A payer's balances, recent entries (top-ups, debits, reversals) and spend tokens", parameters: [{ name: "payer_id", in: "path", required: true, schema: { type: "string", pattern: "^[A-Za-z0-9._:@-]{1,128}$" }, description: "Your id for the payer (an agent, a customer)" }],
        responses: { 200: resp("Meter", { type: "object", properties: { ok: { const: true }, meters: { type: "array", items: { $ref: "#/components/schemas/Meter" } }, entries: { type: "array", items: { $ref: "#/components/schemas/MeterEntry" } }, tokens: { type: "array", items: { $ref: "#/components/schemas/SpendToken" } } } }), ...errors(400, 401, 404, 501, 503) } } },
      "/v1/meters/{payer_id}/topups": { post: { tags: ["Meters"], operationId: "topUpMeter", summary: "Verify a stablecoin transfer to your address and credit it to the payer (one verification; the transaction is claimed)", parameters: [{ name: "payer_id", in: "path", required: true, schema: { type: "string", pattern: "^[A-Za-z0-9._:@-]{1,128}$" }, description: "Your id for the payer (an agent, a customer)" }],
        requestBody: { required: true, content: { "application/json": { schema: { type: "object", required: ["tx"], properties: { chain: { $ref: "#/components/schemas/Chain" }, tx: { type: "string" }, to: { type: "string", description: "Default: pay_to from meter settings" }, token: { type: "string", enum: ["USDC", "USDT", "DAI", "EURC"], default: "USDC" }, min_amount: { type: "string" }, finality: { type: "string", enum: ["latest", "safe", "finalized"] } } } } } },
        responses: { 200: resp("Not credited (ok false: the transfer didn't verify) or the same top-up again", { type: "object" }), 201: resp("Credited", { type: "object", properties: { ok: { const: true }, credited: { type: "string" }, meter: { $ref: "#/components/schemas/Meter" }, receipt: { $ref: "#/components/schemas/Receipt" } } }), ...errors(400, 401, 402, 403, 409, 501, 502, 503) } } },
      "/v1/meters/{payer_id}/debit": { post: { tags: ["Meters"], operationId: "debitMeter", summary: "Debit a payer's balance (idempotent per idempotency_key); 402 with top-up instructions when empty", parameters: [{ name: "payer_id", in: "path", required: true, schema: { type: "string", pattern: "^[A-Za-z0-9._:@-]{1,128}$" }, description: "Your id for the payer (an agent, a customer)" }],
        requestBody: { required: true, content: { "application/json": { schema: { $ref: "#/components/schemas/DebitRequest" } } } },
        responses: { 200: resp("Debited", { $ref: "#/components/schemas/DebitResult" }), 402: resp("Insufficient balance: top_up says where to pay", { type: "object" }), ...errors(400, 401, 403, 409, 501, 503) } } },
      "/v1/meters/debit": { post: { tags: ["Meters"], operationId: "debitWithSpendToken", summary: "Debit the payer named by a spend token (spend_token in the body or the x-spend-token header)",
        requestBody: { required: true, content: { "application/json": { schema: { $ref: "#/components/schemas/DebitRequest" } } } },
        responses: { 200: resp("Debited", { $ref: "#/components/schemas/DebitResult" }), 402: resp("Insufficient balance", { type: "object" }), ...errors(400, 401, 403, 409, 501, 503) } } },
      "/v1/meters/{payer_id}/tokens": {
        get: { tags: ["Meters"], operationId: "listSpendTokens", summary: "A payer's spend tokens (never the secrets)", parameters: [{ name: "payer_id", in: "path", required: true, schema: { type: "string", pattern: "^[A-Za-z0-9._:@-]{1,128}$" }, description: "Your id for the payer (an agent, a customer)" }], responses: { 200: resp("Tokens", { type: "object", properties: { ok: { const: true }, tokens: { type: "array", items: { $ref: "#/components/schemas/SpendToken" } } } }), ...errors(400, 401, 501, 503) } },
        post: { tags: ["Meters"], operationId: "createSpendToken", summary: "Create a scoped spend token for a payer (shown once)", parameters: [{ name: "payer_id", in: "path", required: true, schema: { type: "string", pattern: "^[A-Za-z0-9._:@-]{1,128}$" }, description: "Your id for the payer (an agent, a customer)" }],
          requestBody: { content: { "application/json": { schema: { type: "object", properties: { unit: { type: "string", enum: ["USD", "EUR"], default: "USD" }, max_per_call: { type: "string" }, max_per_day: { type: "string" }, expires_in: { type: "integer", minimum: 60, maximum: 31622400 }, label: { type: "string", maxLength: 64 } } } } } },
          responses: { 201: resp("Created", { type: "object", properties: { ok: { const: true }, token: { type: "string", pattern: "^pst_[0-9a-f]{40}$" }, spend_token: { $ref: "#/components/schemas/SpendToken" } } }), ...errors(400, 401, 403, 501, 503) } } },
      "/v1/meters/{payer_id}/tokens/{id}": { delete: { tags: ["Meters"], operationId: "deleteSpendToken", summary: "Revoke a spend token", parameters: [ID("spt"), { name: "payer_id", in: "path", required: true, schema: { type: "string", pattern: "^[A-Za-z0-9._:@-]{1,128}$" }, description: "Your id for the payer (an agent, a customer)" }], responses: { 200: resp("Revoked", { type: "object", properties: { ok: { const: true }, spend_token: { $ref: "#/components/schemas/SpendToken" } } }), ...errors(400, 401, 404, 501, 503) } } },
      "/v1/meters/{payer_id}/tokens/{id}/revoke": { post: { tags: ["Meters"], operationId: "revokeSpendToken", summary: "Revoke a spend token", parameters: [ID("spt"), { name: "payer_id", in: "path", required: true, schema: { type: "string", pattern: "^[A-Za-z0-9._:@-]{1,128}$" }, description: "Your id for the payer (an agent, a customer)" }], responses: { 200: resp("Revoked", { type: "object", properties: { ok: { const: true }, spend_token: { $ref: "#/components/schemas/SpendToken" } } }), ...errors(400, 401, 404, 501, 503) } } },
      "/v1/journal": { get: { tags: ["Claims"], operationId: "listJournal", summary: "Your receipts in order (seq), each linked to the previous one by hash",
        parameters: [{ name: "after", in: "query", schema: { type: "integer", minimum: 0, default: 0 } }, { name: "limit", in: "query", schema: { type: "integer", minimum: 1, maximum: 500, default: 100 } }],
        responses: { 200: resp("Journal page", { type: "object", properties: { ok: { const: true }, account: { type: ["string", "null"] }, head: { type: "object", properties: { seq: { type: "integer" }, hash: { type: ["string", "null"] } } },
          entries: { type: "array", items: { type: "object", properties: { seq: { type: "integer" }, hash: { type: "string" }, kind: { type: "string" }, ref: { type: ["string", "null"] }, created_at: { type: "string", format: "date-time" }, receipt: { $ref: "#/components/schemas/Receipt" } } } } } }),
          ...errors(401, 501, 503) } } },
      "/v1/statements/{period}": { get: { tags: ["Claims"], operationId: "getStatement", summary: "Signed statement for a month (UTC): count, seq range, chain anchor and head, Merkle root",
        parameters: [{ name: "period", in: "path", required: true, schema: { type: "string", pattern: "^\\d{4}-\\d{2}$" }, examples: { jan: { value: "2027-01" } } },
          { name: "receipts", in: "query", schema: { type: "string", enum: ["1"] }, description: "Also return the period's receipts (up to 5,000)" }],
        responses: { 200: resp("Statement", { type: "object", properties: { ok: { const: true }, statement: { $ref: "#/components/schemas/Statement" }, receipts: { type: "array", items: { $ref: "#/components/schemas/Receipt" } } } }),
          ...errors(400, 401, 413, 501, 503) } } },
      "/v1/claims": { get: {
        tags: ["Claims"], operationId: "getClaims", summary: "Look up one claim (chain + tx) or list recent claims",
        parameters: [
          { name: "chain", in: "query", schema: { $ref: "#/components/schemas/Chain" } },
          { name: "tx", in: "query", schema: { type: "string" }, description: "With chain: look up this transaction" },
          { name: "limit", in: "query", schema: { type: "integer", minimum: 1, maximum: 100, default: 50 } },
          { name: "before", in: "query", schema: { type: "string", format: "date-time" }, description: "Paging: claims older than this time" },
        ],
        responses: { 200: resp("Lookup ({claimed, claim}) or list ({total, claims})", { type: "object", properties: { ok: { const: true }, claimed: { type: "boolean" }, claim: { oneOf: [{ $ref: "#/components/schemas/Claim" }, { type: "null" }] }, total: { type: "integer" }, claims: { type: "array", items: { $ref: "#/components/schemas/Claim" } }, request_id: { type: "string" } } }), ...errors(400, 401, 501, 503) },
      } },
      "/v1/claims/release": { post: {
        tags: ["Claims"], operationId: "releaseClaim", summary: "Remove a claim (refunds, tests)",
        requestBody: { required: true, content: { "application/json": { schema: { type: "object", required: ["chain", "tx"], properties: { chain: { $ref: "#/components/schemas/Chain" }, tx: { type: "string" } } } } } },
        responses: { 200: resp("Released (released: false if there was no claim)", { type: "object", properties: { ok: { const: true }, released: { type: "boolean" }, previous: { oneOf: [{ $ref: "#/components/schemas/Claim" }, { type: "null" }] }, request_id: { type: "string" } } }), ...errors(400, 401, 501, 503) },
      } },
      "/v1/webhooks": {
        get: { tags: ["Webhooks"], operationId: "listWebhooks", summary: "List webhook endpoints", responses: { 200: resp("Endpoints", { type: "object", properties: { ok: { const: true }, endpoints: { type: "array", items: { $ref: "#/components/schemas/WebhookEndpoint" } } } }), ...errors(401, 501) } },
        post: { tags: ["Webhooks"], operationId: "createWebhook", summary: "Add a webhook endpoint (deliveries are Ed25519-signed)",
          requestBody: { required: true, content: { "application/json": { schema: { type: "object", required: ["url"], properties: { url: { type: "string", format: "uri" }, events: { type: "array", items: { type: "string", enum: ["*", ...EVENT_TYPES] } } } }, examples: { confirmed: { summary: "Confirmations and failures", value: { url: "https://example.com/paidonchain/webhook", events: ["payment.confirmed", "payment.failed"] } } } } } },
          responses: { 201: resp("Created", { type: "object", properties: { ok: { const: true }, endpoint: { $ref: "#/components/schemas/WebhookEndpoint" } } }), ...errors(400, 401, 403, 501, 503) } },
      },
      "/v1/webhooks/{id}": { delete: { tags: ["Webhooks"], operationId: "deleteWebhook", summary: "Remove a webhook endpoint", parameters: [ID("whe")], responses: { 200: resp("Deleted", { type: "object", properties: { ok: { const: true }, deleted: { type: "boolean" } } }), ...errors(401, 404) } } },
      "/v1/webhooks/{id}/test": { post: { tags: ["Webhooks"], operationId: "testWebhook", summary: "Send a ping event", parameters: [ID("whe")], responses: { 200: resp("Queued", { type: "object", properties: { ok: { const: true }, event: { $ref: "#/components/schemas/Event" } } }), ...errors(401, 404) } } },
      "/v1/webhooks/{id}/enable": { post: { tags: ["Webhooks"], operationId: "enableWebhook", summary: "Re-enable an endpoint disabled after repeated failures", parameters: [ID("whe")], responses: { 200: resp("Enabled", { type: "object", properties: { ok: { const: true }, endpoint: { $ref: "#/components/schemas/WebhookEndpoint" } } }), ...errors(401, 404) } } },
      "/v1/webhooks/{id}/deliveries": { get: { tags: ["Webhooks"], operationId: "webhookDeliveries", summary: "Delivery log: attempts, status codes, errors, next retry", parameters: [ID("whe"), { name: "limit", in: "query", schema: { type: "integer", maximum: 200 } }], responses: { 200: resp("Deliveries", { type: "object", properties: { ok: { const: true }, deliveries: { type: "array", items: { type: "object" } } } }), ...errors(401) } } },
      "/v1/events": { get: { tags: ["Webhooks"], operationId: "listEvents", summary: "Recent events (also a polling alternative to webhooks)", description: "Without `after`: the newest events first. With `after=<seq>`: events after that cursor, oldest first, plus `next_after`, `latest_seq` and `gap` (true when events after the cursor were dropped by retention).", parameters: [{ name: "limit", in: "query", schema: { type: "integer", maximum: 500 } }, { name: "type", in: "query", schema: { type: "string", enum: EVENT_TYPES } }, { name: "after", in: "query", schema: { type: "integer", minimum: 0 } }], responses: { 200: resp("Events", { type: "object", properties: { ok: { const: true }, events: { type: "array", items: { $ref: "#/components/schemas/Event" } }, next_after: { type: "integer" }, latest_seq: { type: "integer" }, gap: { type: "boolean" } } }), ...errors(400, 401, 501) } } },
      "/v1/stream": { get: { tags: ["Webhooks"], operationId: "streamEvents", summary: "Live events as server-sent events", description: "Sends every event after `Last-Event-ID` (or `after`), up to 500, then new events as they happen (`id: <seq>`, `event: <type>`, `data: <event JSON>`). Keep-alive every 15 s; the stream closes after 5 minutes. Unsigned and best-effort: signed webhooks stay the system of record.", parameters: [{ name: "after", in: "query", schema: { type: "integer", minimum: 0 } }, { name: "Last-Event-ID", in: "header", schema: { type: "string", pattern: "^[0-9]+$" } }], responses: { 200: { description: "An event stream", content: { "text/event-stream": { schema: { type: "string" } } } }, ...errors(400, 401, 429, 501, 503) } } },
      "/v1/events/{id}/replay": { post: { tags: ["Webhooks"], operationId: "replayEvent", summary: "Queue an event for delivery again", parameters: [ID("evt")], requestBody: { content: { "application/json": { schema: { type: "object", properties: { endpoint_id: { type: "string" } } } } } }, responses: { 200: resp("Queued", { type: "object", properties: { ok: { const: true }, queued: { type: "integer" } } }), ...errors(401, 404) } } },
      "/v1/watches": {
        get: { tags: ["Webhooks"], operationId: "listWatches", summary: "List watches", parameters: [{ name: "status", in: "query", schema: { type: "string", enum: ["watching", "confirmed", "finalized", "underpaid", "failed", "expired", "cancelled"] } }, { name: "limit", in: "query", schema: { type: "integer", maximum: 200 } }], responses: { 200: resp("Watches", { type: "object", properties: { ok: { const: true }, watches: { type: "array", items: { $ref: "#/components/schemas/Watch" } } } }), ...errors(401, 501) } },
        post: { tags: ["Webhooks"], operationId: "createWatch", summary: "Watch a transaction until it confirms (one verification; events go to your webhooks)",
          requestBody: { required: true, content: { "application/json": { schema: { allOf: [{ $ref: "#/components/schemas/VerifyRequest" }, { type: "object", properties: { until: { type: "string", enum: ["confirmed", "finalized"], default: "confirmed" }, fulfill_at: { type: "string", enum: ["confirmed", "finalized"], description: "Alias of until" }, expires_in: { type: "integer", minimum: 60, maximum: 86400, default: 3600 } } }] } } } },
          responses: { 201: resp("Watching", { type: "object", properties: { ok: { const: true }, watch: { $ref: "#/components/schemas/Watch" }, existing: { type: "boolean" }, billed: { type: "string" } } }), 200: resp("Already watching (not billed)", { type: "object" }), ...errors(400, 401, 402, 403, 501, 503) } },
      },
      "/v1/watches/{id}": { get: { tags: ["Webhooks"], operationId: "getWatch", summary: "A watch and its last result", parameters: [ID("wat")], responses: { 200: resp("Watch", { type: "object", properties: { ok: { const: true }, watch: { $ref: "#/components/schemas/Watch" } } }), ...errors(401, 404) } } },
      "/v1/watches/{id}/cancel": { post: { tags: ["Webhooks"], operationId: "cancelWatch", summary: "Stop watching", parameters: [ID("wat")], responses: { 200: resp("Cancelled", { type: "object", properties: { ok: { const: true }, watch: { $ref: "#/components/schemas/Watch" } } }), ...errors(401, 404) } } },
      "/v1/checkouts": {
        get: { tags: ["Checkout"], operationId: "listCheckouts", summary: "List hosted checkouts", parameters: [{ name: "status", in: "query", schema: { type: "string", enum: ["open", "pending", "paid", "expired", "cancelled"] } }, { name: "limit", in: "query", schema: { type: "integer", maximum: 200 } }], responses: { 200: resp("Checkouts", { type: "object", properties: { ok: { const: true }, checkouts: { type: "array", items: { $ref: "#/components/schemas/Checkout" } } } }), ...errors(401, 501) } },
        post: { tags: ["Checkout"], operationId: "createCheckout", summary: "Create a hosted, non-custodial checkout (payment page + embeddable button)",
          requestBody: { required: true, content: { "application/json": { schema: { $ref: "#/components/schemas/CheckoutRequest" }, examples: { plan: { summary: "Monthly plan on Base and Tron", value: { title: "Pro plan, 1 month", amount: "29", options: [{ chain: "base", token: "USDC", to: "0x" + "22".repeat(20) }, { chain: "tron", token: "USDT", to: "TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6t" }], order_id: "inv-1042", renew_every_days: 30 } } } } } },
          responses: { 201: resp("Created", { type: "object", properties: { ok: { const: true }, checkout: { $ref: "#/components/schemas/Checkout" } } }), ...errors(400, 401, 403, 501, 503) } },
      },
      "/v1/checkouts/{id}": { get: { tags: ["Checkout"], operationId: "getCheckout", summary: "One checkout with its verification result", parameters: [CHK], responses: { 200: resp("Checkout", { type: "object", properties: { ok: { const: true }, checkout: { $ref: "#/components/schemas/Checkout" } } }), ...errors(401, 404) } } },
      "/v1/checkouts/{id}/cancel": { post: { tags: ["Checkout"], operationId: "cancelCheckout", summary: "Cancel an open checkout", parameters: [CHK], responses: { 200: resp("Cancelled", { type: "object" }), ...errors(401, 404, 409) } } },
      "/v1/checkouts/{id}/stop-renewal": { post: { tags: ["Checkout"], operationId: "stopRenewal", summary: "Stop renewals of a paid checkout", parameters: [CHK], responses: { 200: resp("Updated", { type: "object" }), ...errors(401, 404) } } },
      "/pay/{id}/data": { get: { tags: ["Checkout"], operationId: "publicCheckout", summary: "Public checkout data shown on the payment page", security: [], parameters: [CHK], responses: { 200: resp("Public checkout", { type: "object" }), ...errors(404) } } },
      "/pay/{id}/submit": { post: { tags: ["Checkout"], operationId: "submitPayment", summary: "Buyer submits a transaction for a payment option", security: [], parameters: [CHK], requestBody: { required: true, content: { "application/json": { schema: { type: "object", required: ["option", "tx"], properties: { option: { type: "integer" }, tx: { type: "string" } } } } } }, responses: { 200: resp("Submitted", { type: "object" }), ...errors(400, 402, 404, 409, 429) } } },
      "/v1/payment-uri": { get: {
        tags: ["Verification"], operationId: "paymentUri", summary: "Wallet payment link: EIP-681 (EVM), Solana Pay, BIP-21 (Bitcoin), monero: URI",
        parameters: [
          { name: "to", in: "query", required: true, schema: { type: "string" } },
          { name: "amount", in: "query", schema: { type: "string" } },
          { name: "chain", in: "query", schema: { $ref: "#/components/schemas/Chain" } },
          { name: "token", in: "query", schema: { type: "string" } },
          { name: "allow_bridged", in: "query", schema: { type: "string", enum: ["true", "false"] } },
        ],
        responses: { 200: resp("Payment URI", { type: "object", properties: { ok: { const: true }, uri: { type: "string" }, request_id: { type: "string" } } }), ...errors(400, 401) },
      } },
      "/v1/usage": { get: { tags: ["Account"], operationId: "usage", summary: "This month's usage and remaining credits", responses: { 200: resp("Usage", { type: "object", properties: { ok: { const: true }, month: { type: "string" }, free_used: { type: "integer" }, free_limit: { type: "integer" }, credits: { type: "integer" }, total_verifications: { type: "integer" } } }), ...errors(401) } } },
      "/v1/credits": { post: {
        tags: ["Account"], operationId: "redeemCredits", summary: `Redeem a USDC payment (min ${MIN_PURCHASE_USDC} USDC) to ${TREASURY} for credits`,
        requestBody: { required: true, content: { "application/json": { schema: { type: "object", required: ["tx"], properties: { tx: { type: "string" }, chain: { type: "string", enum: CREDIT_CHAINS, default: "base" } } } } } },
        responses: { 200: resp("Credits added", { type: "object", properties: { ok: { const: true }, paid_usdc: { type: "string" }, credits_added: { type: "integer" } } }), ...errors(400, 401, 402, 409, 502) },
      } },
      "/v1/account": { get: { tags: ["Account"], operationId: "account", summary: "Plan, limits, this month's usage and daily usage", parameters: [{ name: "days", in: "query", schema: { type: "integer", maximum: 90, default: 30 } }], responses: { 200: resp("Account", { type: "object", properties: { ok: { const: true }, plan: { type: "object" }, usage: { type: "object" }, daily: { type: "array", items: { type: "object", properties: { day: { type: "string" }, verifications: { type: "integer" } } } }, features: { type: "object" } } }), ...errors(401, 503) } },
        delete: { tags: ["Account"], operationId: "deleteAccount", summary: "Delete the account's data and key (irreversible; stops plan renewals first)", requestBody: { required: true, content: { "application/json": { schema: { type: "object", required: ["confirm"], properties: { confirm: { const: "DELETE" } } } } } }, responses: { 200: resp("Deleted", { type: "object", properties: { ok: { const: true }, deleted: { const: true } } }), ...errors(400, 401, 503) } } },
      "/v1/keys/rotate": { post: { tags: ["Account"], operationId: "rotateKey", summary: "Replace your API key; usage, claims, webhooks and checkouts stay with the account", responses: { 200: resp("New key (shown once)", { type: "object", properties: { ok: { const: true }, api_key: { type: "string" } } }), ...errors(401) } } },
      "/v1/billing": { get: { tags: ["Account"], operationId: "billing", summary: "Your plan, status (free, active, grace, lapsed), paid_until, open payment link; plans and prices", responses: { 200: resp("Billing", { type: "object", properties: { ok: { const: true }, open: { type: "boolean" }, billing: { $ref: "#/components/schemas/BillingState" }, plans: { type: "array", items: { type: "object" } }, grace_days: { type: "integer" }, period_days: { type: "integer" } } }), ...errors(401, 501, 503) } } },
      "/v1/billing/upgrade": { post: { tags: ["Account"], operationId: "upgradePlan", summary: "Get a non-custodial stablecoin checkout for a plan (Pro: $29 / 30 days)", requestBody: { content: { "application/json": { schema: { type: "object", properties: { plan: { type: "string", enum: ["pro"], default: "pro" } } } } } }, responses: { 201: resp("Checkout created", { type: "object", properties: { ok: { const: true }, checkout: { $ref: "#/components/schemas/Checkout" } } }), 200: resp("Open checkout returned", { type: "object" }), ...errors(400, 401, 403, 409, 503) } } },
      "/v1/billing/cancel": { post: { tags: ["Account"], operationId: "cancelPlan", summary: "Stop renewals; the plan stays until paid_until", responses: { 200: resp("Cancelled", { type: "object", properties: { ok: { const: true }, billing: { $ref: "#/components/schemas/BillingState" } } }), ...errors(401, 503) } } },
      "/v1/keys": { post: { tags: ["Account"], operationId: "createKey", summary: "Create an API key (shown once)", security: [], responses: { 200: resp("New key", { type: "object", properties: { ok: { const: true }, api_key: { type: "string", pattern: "^poc_[0-9a-f]{48}$" }, free_per_month: { type: "integer" } } }), ...errors(429) } } },
      "/v1/health": { get: { tags: ["Discovery"], operationId: "health", summary: "Service status, receipt signing and claims availability", security: [], responses: { 200: resp("Health", { type: "object" }) } } },
      "/v1/chains": { get: { tags: ["Discovery"], operationId: "chains", summary: "Every supported chain and token with addresses, decimals and defaults", security: [], responses: { 200: resp("Chains", { type: "object", properties: { ok: { const: true }, chains: { type: "array", items: { type: "object" } }, not_supported: { type: "array" } } }) } } },
      "/.well-known/x402": { get: { tags: ["Discovery"], operationId: "x402Manifest", summary: "What can be paid per call with x402 v2, and the price (404 where x402 is off)", security: [], responses: { 200: resp("Manifest", { type: "object", properties: { x402Version: { const: 2 }, resources: { type: "array", items: { type: "object" } } } }), ...errors(404) } } },
      "/.well-known/paidonchain-keys.json": { get: { tags: ["Discovery"], operationId: "receiptKeys", summary: "Public Ed25519 keys (JWKS) for verifying receipts", security: [], responses: { 200: resp("JWKS", { type: "object", properties: { issuer: { type: "string" }, keys: { type: "array", items: { type: "object" } } } }) } } },
    },
    components: {
      securitySchemes: { apiKey: { type: "http", scheme: "bearer", description: "API key from POST /v1/keys (poc_…)" } },
      schemas: {
        Chain: { type: "string", enum: CHAIN_KEYS, default: "base" },
        VerifyRequest: {
          type: "object", required: ["tx", "to", "min_amount"],
          properties: {
            chain: { $ref: "#/components/schemas/Chain" },
            token: { type: "string", description: "USDC (default; BTC on Bitcoin, XMR on Monero), USDT, EURC, DAI, native, or a contract/mint address" },
            allow_bridged: { type: "boolean", default: false },
            decimals: { type: "integer", description: "Required for custom token addresses" },
            tx: { type: "string" }, to: { type: "string" },
            min_amount: { type: "string", examples: ["19.5"] },
            min_confirmations: { type: "integer", minimum: 0, maximum: 64 },
            finality: { type: "string", enum: ["latest", "safe", "finalized"] },
            order_id: { type: "string", minLength: 1, maxLength: 128, description: "Adds a signed receipt" },
            claim: { type: "boolean", description: "Reserve (chain, tx) for order_id. Requires order_id." },
            request_digest: { type: "string", pattern: "^[0-9a-f]{64}$", description: "SHA-256 (hex) of the request this payment buys; written into the receipt" },
            receipt_version: { type: "integer", enum: [1, 2], default: 2, description: "1: the unchained version 1 receipt, for clients on paidonchain 0.4.0 or older" },
            tx_key: { type: "string", description: "Monero only: the payer's transaction key (64 hex characters, or a multiple of 64). Monero needs exactly one of tx_key or tx_proof." },
            tx_proof: { type: "string", description: "Monero only: an OutProofV2 string from the payer's wallet, instead of tx_key" },
            proof_message: { type: "string", maxLength: 1024, description: "Monero only: the message the tx_proof was made with, e.g. the order id" },
          },
        },
        VerifyResult: {
          type: "object", required: ["ok", "tx", "chain"],
          properties: {
            ok: { type: "boolean" }, code: { type: "string", enum: ["NOT_FOUND", "PENDING", "NOT_FINAL", "FAILED_TX", "NO_TRANSFER", "UNDERPAID", "PROOF_MISMATCH", "TIME_LOCKED"] }, reason: { type: "string" },
            paid: { type: "string" }, overpaid: { type: "boolean" }, from: { type: ["string", "null"] }, senders: { type: "array", items: { type: "string" } },
            confirmations: { type: ["integer", "null"] }, blockNumber: { type: "integer" }, slot: { type: "integer" }, tx: { type: "string" }, chain: { type: "string" }, token: { type: "string" },
            billed: { type: "string", enum: ["free", "credit", "none"] }, order_id: { type: "string" },
            receipt: { oneOf: [{ $ref: "#/components/schemas/Receipt" }, { type: "null" }] }, receipt_error: { type: "string", enum: ["SIGNING_DISABLED", "SIGNING_ERROR"] },
            claim: { type: "object", properties: { status: { type: "string", enum: ["new", "existing"] }, claimed_at: { type: "string", format: "date-time" } } },
            request_id: { type: "string" },
          },
        },
        Receipt: { type: "object", required: ["v", "alg", "kid", "payload", "sig"], description: "Version 2 receipts carry seq and prev (hash chain per account) and audit fields; see /docs/receipts",
          properties: { v: { enum: [1, 2] }, alg: { const: "EdDSA" }, kid: { type: "string" }, payload: { type: "object" }, sig: { type: "string" } } },
        MeterSettings: { type: "object", properties: { pay_to: { type: "object", additionalProperties: { type: "string" }, description: "chain: your receiving address" }, tokens: { type: "array", items: { type: "string", enum: ["USDC", "USDT", "DAI", "EURC"] } }, min_topup: { type: ["string", "null"] } } },
        Meter: { type: "object", properties: { payer_id: { type: "string" }, unit: { type: "string", enum: ["USD", "EUR"] }, balance: { type: "string" }, spent: { type: "string" }, topped_up: { type: "string" }, top_ups: { type: "integer" }, debits: { type: "integer" }, created_at: { type: "string", format: "date-time" }, updated_at: { type: "string", format: "date-time" } } },
        MeterEntry: { type: "object", properties: { id: { type: "string" }, kind: { type: "string", enum: ["topup", "debit", "reversal"] }, amount: { type: "string" }, balance_after: { type: "string" }, ref: { type: ["string", "null"] }, idempotency_key: { type: ["string", "null"] }, request_digest: { type: ["string", "null"] }, token_id: { type: ["string", "null"] }, created_at: { type: "string", format: "date-time" }, receipt: { oneOf: [{ $ref: "#/components/schemas/Receipt" }, { type: "null" }] } } },
        SpendToken: { type: "object", properties: { id: { type: "string" }, payer_id: { type: "string" }, unit: { type: "string" }, max_per_call: { type: ["string", "null"] }, max_per_day: { type: ["string", "null"] }, expires_at: { type: ["string", "null"] }, revoked_at: { type: ["string", "null"] }, status: { type: "string", enum: ["active", "revoked", "expired"] }, label: { type: ["string", "null"] } } },
        DebitRequest: { type: "object", required: ["amount", "idempotency_key"], properties: { amount: { type: "string", examples: ["0.01"] }, idempotency_key: { type: "string", maxLength: 128 }, request_digest: { type: "string", pattern: "^[0-9a-f]{64}$" }, unit: { type: "string", enum: ["USD", "EUR"], default: "USD" }, spend_token: { type: "string", pattern: "^pst_[0-9a-f]{40}$" } } },
        DebitResult: { type: "object", properties: { ok: { const: true }, idempotent: { type: "boolean" }, debit: { $ref: "#/components/schemas/MeterEntry" }, meter: { $ref: "#/components/schemas/Meter" }, receipt: { $ref: "#/components/schemas/Receipt" } } },
        Statement: { type: "object", required: ["v", "alg", "kid", "payload", "sig"], description: "Signed period statement; check offline with checkStatement()",
          properties: { v: { const: 1 }, alg: { const: "EdDSA" }, kid: { type: "string" }, sig: { type: "string" },
            payload: { type: "object", properties: { type: { const: "statement" }, account: { type: ["string", "null"] }, period: { type: "string" }, count: { type: "integer" },
              from_seq: { type: ["integer", "null"] }, to_seq: { type: ["integer", "null"] }, prev: { type: ["string", "null"] }, head: { type: ["string", "null"] },
              merkle_root: { type: "string" }, complete: { type: "boolean" }, issued_at: { type: "string", format: "date-time" } } } } },
        Claim: { type: "object", properties: { chain: { type: "string" }, tx: { type: "string" }, order_id: { type: "string" }, claimed_at: { type: "string", format: "date-time" },
          finality: { type: "string", enum: ["confirmed", "finalized", "reverted"], description: "Re-checked at the chain's finality horizon" }, finality_at: { type: ["string", "null"], format: "date-time" }, result: { type: "object" }, receipt: { oneOf: [{ $ref: "#/components/schemas/Receipt" }, { type: "null" }] } } },
        WebhookEndpoint: { type: "object", properties: { id: { type: "string" }, url: { type: "string" }, events: { type: "array", items: { type: "string" } }, status: { type: "string", enum: ["active", "disabled"] }, consecutive_failures: { type: "integer" }, last_success_at: { type: ["string", "null"] }, last_failure_at: { type: ["string", "null"] }, disabled_reason: { type: ["string", "null"] } } },
        WatchedAddress: { type: "object", properties: { id: { type: "string", pattern: "^adr_[0-9a-f]{20}$" }, chain: { $ref: "#/components/schemas/Chain" }, address: { type: "string" }, tokens: { type: "array", items: { type: "string" } }, label: { type: ["string", "null"] }, match: { type: "array", items: { type: "string" } }, status: { type: "string" }, created_at: { type: "string", format: "date-time" }, last_scan_at: { type: ["string", "null"], format: "date-time" }, last_error: { type: ["string", "null"] } } },
        Transfer: { type: "object", properties: { id: { type: "string", pattern: "^trf_[0-9a-f]{20}$" }, address_id: { type: "string" }, chain: { type: "string" }, address: { type: "string" }, tx: { type: "string" }, token: { type: "string" }, amount: { type: ["string", "null"] }, from: { type: ["string", "null"] }, status: { type: "string", enum: ["pending", "matched", "unmatched", "ignored"] }, reason: { type: ["string", "null"] }, match: { type: ["object", "null"], properties: { kind: { type: "string", enum: ["checkout", "meter", "claim", "watch"] }, ref: { type: "string" } } }, block_time: { type: ["string", "null"] }, detected_at: { type: "string", format: "date-time" }, updated_at: { type: "string", format: "date-time" }, attempts: { type: "integer" } } },
        ReconciliationEntry: { type: "object", properties: { received_at: { type: "string", format: "date-time" }, chain: { type: "string" }, tx: { type: "string" }, token: { type: ["string", "null"] }, amount: { type: ["string", "null"] }, required: { type: ["string", "null"] }, difference: { type: ["string", "null"] }, status: { type: "string", enum: ["matched", "overpaid", "underpaid", "unmatched", "reverted"] }, kind: { type: "string", enum: ["order", "checkout", "meter", "x402", "watch", "transfer"] }, order_id: { type: ["string", "null"] }, from: { type: ["string", "null"] }, to: { type: ["string", "null"] }, value: { type: ["string", "null"] }, value_currency: { type: "string" }, price_source: { type: ["string", "null"], description: "face_value, or the rate_source you supplied; null when not valued" }, price_as_of: { type: ["string", "null"] } } },
        AddressSettings: { type: "object", properties: { rpc: { type: "object", additionalProperties: { type: "array", items: { type: "string" } }, description: "Masked: scheme and host only" } } },
        Event: { type: "object", required: ["id", "type", "created_at", "data"], properties: { id: { type: "string" }, seq: { type: "integer", description: "Per-account order: +1 for each event" }, type: { type: "string", enum: EVENT_TYPES }, created_at: { type: "string", format: "date-time" }, api_version: { type: "string" }, data: { type: "object" } } },
        Watch: { type: "object", properties: { id: { type: "string" }, status: { type: "string" }, chain: { type: "string" }, tx: { type: "string" }, to: { type: "string" }, token: { type: ["string", "null"] }, min_amount: { type: "string" }, order_id: { type: ["string", "null"] }, claim: { type: "boolean" }, until: { type: "string" }, checks: { type: "integer" }, expires_at: { type: "string" }, next_check_at: { type: ["string", "null"] }, last_result: { type: ["object", "null"] } } },
        CheckoutRequest: { type: "object", required: ["title", "amount", "options"], properties: { title: { type: "string", maxLength: 120 }, description: { type: "string", maxLength: 500 }, amount: { type: "string" },
          options: { type: "array", minItems: 1, maxItems: 8, items: { type: "object", required: ["chain", "to"], properties: { chain: { $ref: "#/components/schemas/Chain" }, token: { type: "string" }, to: { type: "string" }, allow_bridged: { type: "boolean" } } } },
          order_id: { type: "string" }, customer_ref: { type: "string" }, success_url: { type: "string" }, cancel_url: { type: "string" }, expires_in: { type: "integer", minimum: 300, maximum: 604800 },
          until: { type: "string", enum: ["confirmed", "finalized"] }, fulfill_at: { type: "string", enum: ["confirmed", "finalized"], default: "confirmed", description: "finalized: the checkout becomes paid only once the payment is final" }, unique_amount: { type: "boolean", default: true }, renew_every_days: { type: "integer", minimum: 1, maximum: 366 }, renew_notice_days: { type: "integer", minimum: 0, maximum: 30 }, metadata: { type: "object" } } },
        Checkout: { type: "object", properties: { id: { type: "string" }, url: { type: "string" }, status: { type: "string", enum: ["open", "pending", "paid", "expired", "cancelled"] }, title: { type: "string" }, amount: { type: "string" }, options: { type: "array", items: { type: "object" } }, expires_at: { type: "string" }, paid_at: { type: ["string", "null"] }, chain: { type: ["string", "null"] }, tx: { type: ["string", "null"] }, receipt_url: { type: ["string", "null"] }, receipt: { $ref: "#/components/schemas/Receipt" } } },
        BillingState: { type: "object", properties: { plan: { type: "string", enum: ["free", "pro", "business"] }, status: { type: "string", enum: ["free", "active", "grace", "lapsed"] }, subscribed_plan: { type: ["string", "null"] }, paid_until: { type: ["string", "null"] }, grace_until: { type: ["string", "null"] }, renews: { type: "boolean" }, pending_checkout: { type: ["object", "null"] }, history: { type: "array", items: { type: "object" } } } },
        Error: { type: "object", required: ["ok", "code"], properties: { ok: { const: false }, code: { type: "string" }, error: { type: "string" }, request_id: { type: "string" }, order_id: { type: "string", description: "ALREADY_CLAIMED: the order that owns the transaction" }, receipt: { $ref: "#/components/schemas/Receipt" } } },
      },
    },
  };
}

// Postman Collection v2.1, derived from the OpenAPI document.
export function postman(spec) {
  const origin = spec.servers[0].url;
  const items = [];
  for (const [path, ops] of Object.entries(spec.paths)) {
    for (const [method, op] of Object.entries(ops)) {
      const ex = op.requestBody?.content?.["application/json"]?.examples;
      const body = ex ? Object.values(ex).at(-1).value : op.requestBody ? { chain: "base", tx: "0x…" } : null;
      const query = (op.parameters || []).filter(p => p.in === "query").map(p => ({ key: p.name, value: "", disabled: !p.required, description: p.schema?.enum ? "one of: " + p.schema.enum.slice(0, 8).join(", ") + (p.schema.enum.length > 8 ? ", …" : "") : undefined }));
      items.push({
        name: op.summary,
        request: {
          method: method.toUpperCase(),
          header: [...(op.security && op.security.length === 0 ? [] : [{ key: "authorization", value: "Bearer {{apiKey}}" }]), ...(body ? [{ key: "content-type", value: "application/json" }] : [])],
          url: { raw: "{{baseUrl}}" + path.replace("{id}", ":id"), host: ["{{baseUrl}}"], path: path.replace("{id}", ":id").split("/").filter(Boolean), ...(path.includes("{id}") ? { variable: [{ key: "id", value: "", description: "resource id from a list call" }] } : {}), ...(query.length ? { query } : {}) },
          ...(body ? { body: { mode: "raw", raw: JSON.stringify(body, null, 2), options: { raw: { language: "json" } } } } : {}),
          description: op.summary,
        },
      });
    }
  }
  return {
    info: { name: "PaidOnChain API", schema: "https://schema.getpostman.com/json/collection/v2.1.0/collection.json", description: spec.info.summary + " Set apiKey (create one with POST /v1/keys)." },
    variable: [{ key: "baseUrl", value: origin }, { key: "apiKey", value: "poc_…" }],
    item: items,
  };
}

// https://llmstxt.org: a short, link-first index for language-model tools.
export function llmsTxt({ origin, docs, FREE_PER_MONTH }) {
  const chains = Object.values(REGISTRY).filter(c => !c.testnet).map(c => c.name);
  return `# PaidOnChain

> Verify stablecoin payments (USDC, USDT, EURC, DAI and native coins) on ${chains.length} networks, including Ethereum, Base, Arbitrum, Polygon, BNB Smart Chain, Solana, Tron, Bitcoin and Monero, in one call. Non-custodial: buyers pay the merchant's address directly; PaidOnChain only reads chain data. Zero-dependency MIT library on npm (\`paidonchain\`), plus a hosted API with ${FREE_PER_MONTH} free verifications per month, Ed25519-signed receipts and double-claim protection.

Key facts:
- Only transfers from the issuer's own contract or mint count; look-alike tokens are ignored. Bridged tokens are rejected unless \`allow_bridged\` is set.
- Results: \`ok: true\` with \`paid\`, or \`ok: false\` with \`code\` (NOT_FOUND, PENDING, NOT_FINAL, FAILED_TX, NO_TRANSFER, UNDERPAID). RPC problems are errors, never a payment verdict.
- Monero (chain \`monero\`) hides amounts and recipients, so each check also needs the payer's \`tx_key\` or \`tx_proof\`. The hosted API refuses a view key (VIEW_KEY_NOT_ACCEPTED); view-key verification is for the library on your own machine: ${origin}/docs/monero
- \`claim: true\` with \`order_id\` makes a transaction usable by one order only (HTTP 409 ALREADY_CLAIMED otherwise).
- Pay-per-request APIs and AI agents: an HTTP 402 pattern with instant API keys (POST /v1/keys, no sign-up) and offline-verifiable receipts: ${origin}/docs/agents-pay-per-request
- Agents can pay per call without an account: POST /v1/verify over x402 v2, 0.001 USDC on Base (terms: ${origin}/.well-known/x402): ${origin}/docs/smart-accounts-x402#pay-per-call-with-x402
- Hosted non-custodial checkout pages, signed webhooks (Ed25519) and a confirmation watcher are available on the hosted API.

## Docs

${docs.map(d => `- [${d.title}](${origin}${d.path}): ${d.desc}`).join("\n")}

## API

- [OpenAPI 3.1 specification](${origin}/openapi.json): machine-readable description of every endpoint
- [Postman collection](${origin}/postman.json): import into Postman, Bruno or Insomnia
- [Chains and tokens (JSON)](${origin}/v1/chains): every supported network, token address and decimals
- [Receipt public keys (JWKS)](${origin}/.well-known/paidonchain-keys.json)

## Optional

- [Chain directory](${origin}/chains)
- [Pricing](${origin}/pricing)
- [Status](${origin}/status)
- [Source code](https://github.com/orja12/paidonchain)
`;
}
