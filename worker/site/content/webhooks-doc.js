// Docs: webhooks and the confirmation watcher.
export const WEBHOOKS_DOC = { path: "/docs/webhooks", title: "Webhooks & watches", desc: "Get Ed25519-signed webhooks when a payment is detected, confirmed or finalized: the confirmation watcher, event types, signature verification, retries and limits.", body: `
# Webhooks & watches

Instead of polling \`/v1/verify\` yourself, hand PaidOnChain a transaction to **watch**. It checks the chain with backing-off intervals and sends you **signed webhooks** as the payment is detected, confirmed and (optionally) finalized. Status: beta, included with every hosted key.

## 1. Register an endpoint

\`\`\`bash
curl -X POST https://paidonchain.dev/v1/webhooks \\
  -H "authorization: Bearer poc_…" -H "content-type: application/json" \\
  -d '{"url":"https://example.com/paidonchain/webhook","events":["payment.confirmed","payment.failed"]}'
\`\`\`

\`events\` is optional (default \`["*"]\`). The URL must be public \`https\` with a host name. Send yourself a test event with \`POST /v1/webhooks/{id}/test\`.

## 2. Watch a payment

When the buyer submits a transaction hash, create a watch with the same fields as \`/v1/verify\`:

\`\`\`bash
curl -X POST https://paidonchain.dev/v1/watches \\
  -H "authorization: Bearer poc_…" -H "content-type: application/json" \\
  -d '{"chain":"base","tx":"0x…","to":"0xYou","min_amount":"19","order_id":"1042","claim":true,"until":"confirmed"}'
\`\`\`

| Field | Notes |
|---|---|
| \`chain\`, \`token\`, \`allow_bridged\`, \`decimals\`, \`tx\`, \`to\`, \`min_amount\`, \`min_confirmations\`, \`finality\` | as in [/v1/verify](/docs/api#post-v1-verify) |
| \`order_id\` | adds a signed receipt to the confirmation event |
| \`claim\` | \`true\`: claim the transaction for \`order_id\` when it confirms ([double-claim protection](/docs/api#double-claim-protection)) |
| \`until\` | \`confirmed\` (default) or \`finalized\`: keep watching until the block is final |
| \`expires_in\` | seconds, 60-86400 (default 3600). A transaction that never confirms in time ends with \`payment.expired\` |

A watch costs **one verification**, however many times it checks the chain. Watching the same transaction again while it is active returns the existing watch and is not billed.

## Events

| Type | When |
|---|---|
| \`payment.detected\` | the transaction is on chain but not yet confirmed enough |
| \`payment.confirmed\` | paid in full with the required confirmations (includes \`receipt\` and \`claim\` when requested) |
| \`payment.overpaid\` | sent together with \`payment.confirmed\` when more than \`min_amount\` arrived |
| \`payment.finalized\` | the payment was checked again at the chain's finality horizon and is still there (\`data.finality: "finalized"\`); sent for every confirmed payment, see [Finality](#finality) |
| \`payment.reverted\` | after confirmation, the transaction failed, no longer pays, or disappeared (reorg); includes the original \`receipt\`, \`original_result\` and the \`claim\` now marked \`reverted\` |
| \`payment.finality_unresolved\` | still not final 48 hours after confirmation (or the stored request can no longer be checked) |
| \`payment.underpaid\` | confirmed, but less than \`min_amount\` |
| \`payment.failed\` | the transaction failed, paid someone else (\`NO_TRANSFER\`), or was already claimed by another order (\`ALREADY_CLAIMED\`) |
| \`payment.expired\` | not confirmed before \`expires_in\` |
| \`checkout.reverted\` | a paid checkout's payment was reverted (see [Finality](#finality)) |
| \`ping\` | test deliveries |

## Finality

A payment accepted at **confirmed** is checked again once the chain treats it as final: the \`finalized\` block on EVM chains, a solidified block on Tron, \`finalized\` commitment on Solana, and 6 blocks on Bitcoin. This covers watches, hosted checkouts and \`POST /v1/verify\` calls with \`claim: true\`.

- Still there at final depth: \`payment.finalized\`, and the claim's \`finality\` becomes \`finalized\`.
- Failed, no longer paying, or not found on 3 checks in a row: \`payment.reverted\`, and the claim's \`finality\` becomes \`reverted\`. The claim is kept so no other order can take the transaction; release it with \`POST /v1/claims/release\` if you decide to.
- Still not final after 48 hours: \`payment.finality_unresolved\`.

The first re-check waits for the chain's usual horizon (about 16 minutes on Ethereum, 20 on rollups, a minute on fast-finality chains, an hour on Bitcoin), then backs off to at most 30 minutes. An RPC that rejects the \`finalized\` block tag is checked by depth instead (twice the chain's default confirmations, at least 12). A payment verified with \`finality: "finalized"\` (and Solana payments, finalized by default) is already final and isn't checked again.

For automated fulfillment that must never act on a payment that could still be reorganized away, create checkouts with \`fulfill_at: "finalized"\`: the checkout stays \`pending\` until \`payment.finalized\`, then becomes \`paid\`. On watches, \`fulfill_at\` is the same as \`until\`.

Address watching adds \`payment.unmatched\` and the risk signals \`risk.spoofed_token\`, \`risk.address_poisoning\`, \`risk.spike\` and \`risk.reused_tx\` (see [address watching](/docs/address-watching#risk-signals)).

Every event has the same envelope; \`data.result\` is the [verification result](/docs/api#response-http-200).

\`\`\`json
{
  "id": "evt_3f9c…", "type": "payment.confirmed", "created_at": "2026-12-15T10:00:00.000Z", "api_version": "2026-12-15",
  "data": {
    "watch_id": "wat_…", "chain": "base", "tx": "0x…", "to": "0x…", "token": "USDC", "min_amount": "19", "order_id": "1042",
    "result": { "ok": true, "paid": "19", "confirmations": 4, "…": "…" },
    "receipt": { "v": 1, "alg": "EdDSA", "kid": "poc-2026-12-v2", "payload": { "…": "…" }, "sig": "…" },
    "claim": { "status": "new", "claimed_at": "2026-12-15T10:00:00.000Z" }
  }
}
\`\`\`

Recent events are also available without webhooks: \`GET /v1/events?type=payment.confirmed\`.

## Ordered events, cursor and live stream

Every event carries \`seq\`, a number that increases by one for each event on your account. Use it as a cursor, so nothing is missed between restarts:

\`\`\`bash
curl "https://paidonchain.dev/v1/events?after=1041&limit=100" -H "authorization: Bearer poc_…"
# { "ok": true, "events": [ { "seq": 1042, … }, … ], "next_after": 1141, "latest_seq": 1187, "gap": false }
\`\`\`

- With \`after\`, events come oldest first; store \`next_after\` and pass it next time. Without \`after\`, the newest events come first, as before.
- \`gap: true\` means events after your cursor were already dropped by retention (the latest 500 on Free). Resync from your own records, then continue from \`latest_seq\`.
- \`BAD_CURSOR\` (400): \`after\` is not a non-negative integer.

For a live feed without a public endpoint, open the **server-sent events** stream:

\`\`\`js
const res = await fetch("https://paidonchain.dev/v1/stream", { headers: { authorization: "Bearer poc_…", "last-event-id": lastSeq } });
// text/event-stream: "id: <seq>\\nevent: <type>\\ndata: <event JSON>\\n\\n", a keep-alive comment every 15 s
\`\`\`

- It first sends every event after \`Last-Event-ID\` (or \`?after=\`), up to 500, then new events as they happen.
- A stream closes after 5 minutes; reconnect with the last \`id\` you received. An \`event: gap\` line means the same as \`gap: true\` above.
- Open streams per account: Free 1, Pro 5, Business 20 (\`LIMIT_REACHED\`, 429, beyond that).
- Signed webhooks stay the system of record: the stream is unsigned and best-effort, so verify receipts or re-read \`GET /v1/events\` before acting on money.

## Verify the signature

Each delivery carries \`paidonchain-signature: t=<unix seconds>,kid=<key id>,v1=<base64url>\`, an Ed25519 signature over \`"paidonchain-webhook-v1\\n" + t + "\\n" + <raw body>\`, made with the same key that signs receipts. There is no shared secret to leak: verify with the public keys at [/.well-known/paidonchain-keys.json](/.well-known/paidonchain-keys.json).

\`\`\`js
import { verifyWebhook } from "paidonchain";   // paidonchain 0.4+; the snippet below works with any version
const jwks = await (await fetch("https://paidonchain.dev/.well-known/paidonchain-keys.json")).json();

app.post("/paidonchain/webhook", express.text({ type: "*/*" }), async (req, res) => {
  const v = await verifyWebhook({ body: req.body, signature: req.get("paidonchain-signature"), keys: jwks });
  if (!v.valid) return res.status(400).send(v.reason);
  if (v.event.type === "payment.confirmed") await markPaidOnce(v.event.data.order_id, v.event.id);
  res.sendStatus(200);
});
\`\`\`

Without the library (Web Crypto, Node 20+, Workers, Deno, Bun):

\`\`\`js
async function verify(body, header, jwks) {
  const p = Object.fromEntries(header.split(",").map(x => x.split("=")));
  const jwk = jwks.keys.find(k => k.kid === p.kid);
  if (!jwk || Math.abs(Date.now() / 1000 - Number(p.t)) > 300) return false;
  const key = await crypto.subtle.importKey("jwk", jwk, { name: "Ed25519" }, false, ["verify"]);
  const sig = Uint8Array.from(atob(p.v1.replace(/-/g, "+").replace(/_/g, "/")), c => c.charCodeAt(0));
  return crypto.subtle.verify({ name: "Ed25519" }, key, sig, new TextEncoder().encode("paidonchain-webhook-v1\\n" + p.t + "\\n" + body));
}
\`\`\`

Use the **raw** body: re-serialized JSON will not match. Treat \`event.id\` as an idempotency key, because retries and replays can deliver an event more than once. Each delivery also sends it as the \`Idempotency-Key\` header, with \`paidonchain-event-seq\` for ordering.

## Delivery, retries and limits

- Your endpoint must answer **2xx within 10 seconds**. Redirects are not followed.
- Failed deliveries are retried after 10 s, 1 min, 5 min, 30 min, 2 h and 6 h (7 attempts), then marked \`failed\`.
- After **5 consecutive failed attempts** a \`webhook.endpoint_failing\` event goes to your other endpoints, the stream and \`GET /v1/events\`.
- After **15 consecutive failed attempts** the endpoint is **disabled** and its queue skipped; \`webhook.endpoint_disabled\` is emitted. Fix it, then \`POST /v1/webhooks/{id}/enable\` and replay what you missed with \`POST /v1/events/{event_id}/replay\`.
- The watcher checks about every block at first (10 s on most chains, 24 s on Ethereum, 2 min on Bitcoin) and backs off to at most 10 minutes.
- Free plan: 3 endpoints, 25 active watches, the latest 500 events and their delivery log.

## Endpoints

| Method & path | Purpose |
|---|---|
| \`POST /v1/webhooks\` | add an endpoint \`{ url, events? }\` |
| \`GET /v1/webhooks\` | list endpoints with status and failure counters |
| \`DELETE /v1/webhooks/{id}\` | remove an endpoint |
| \`POST /v1/webhooks/{id}/test\` | send a \`ping\` event |
| \`POST /v1/webhooks/{id}/enable\` | re-enable a disabled endpoint |
| \`GET /v1/webhooks/{id}/deliveries\` | delivery log: attempts, status codes, errors, next retry |
| \`GET /v1/events?limit=&type=\` | recent events, newest first |
| \`GET /v1/events?after=<seq>&limit=\` | events after a cursor, oldest first (\`next_after\`, \`latest_seq\`, \`gap\`) |
| \`GET /v1/stream\` | server-sent events (\`Last-Event-ID\` or \`?after=\`) |
| \`POST /v1/events/{id}/replay\` | queue an event again (\`{ "endpoint_id" }\` optional) |
| \`POST /v1/watches\` | watch a transaction |
| \`GET /v1/watches?status=\` · \`GET /v1/watches/{id}\` | watches and their last result |
| \`POST /v1/watches/{id}/cancel\` | stop watching |

Errors: \`BAD_URL\`, \`BAD_EVENTS\`, \`BAD_UNTIL\`, \`BAD_EXPIRES\`, \`BAD_CURSOR\` (400), \`LIMIT_REACHED\` (403), \`NOT_FOUND\` (404), \`WEBHOOKS_UNAVAILABLE\` (501/503), plus the [/v1/verify errors](/docs/api#errors-http-4xx-5xx) for watch fields. None are billed.
` };
