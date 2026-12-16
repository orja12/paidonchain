// Docs: smart accounts, ERC-4337, Safe, CCTP, batch verification and x402.
export const PATTERNS_DOC = { path: "/docs/smart-accounts-x402", title: "Smart accounts, CCTP, batches & x402", desc: "How PaidOnChain verifies payments from ERC-4337 smart accounts, Safe multisigs and CCTP mints; verifying up to 100 transfers in one call; and checking x402 settlements on-chain.", body: `
# Smart accounts, CCTP, batches & x402

PaidOnChain verifies **what arrived**: the issuer contract's \`Transfer\` events to your address in a transaction, summed. It does not care who submitted the transaction, which is what makes the patterns below work without special cases.

## Smart accounts and ERC-4337

With ERC-4337, a **bundler** submits \`handleOps\` to the EntryPoint, and the user's smart account sends the tokens from inside that transaction.

- Verify the **bundle transaction hash**, not the \`userOpHash\`. A userOpHash is not a transaction: the chain has no receipt for it, so verification answers \`NOT_FOUND\`. Bundlers return the transaction hash from \`eth_getUserOperationReceipt\` (\`receipt.transactionHash\`).
- \`from\` and \`senders\` are the **token senders** (the smart account), not the bundler that paid the gas.
- One bundle can carry many user operations: only transfers of the issuer token to your address count, and they are summed.

## Safe and other multisigs

A Safe \`execTransaction\` is submitted by one owner, but the tokens leave the Safe: \`from\` is the Safe address. Nothing else is needed.

## CCTP (cross-chain USDC)

With Circle's CCTP, USDC is burned on the source chain and **minted** to the recipient on the destination chain. On the destination, the mint is a \`Transfer\` from the zero address, from the real USDC contract, so it verifies like any payment:

- verify the **destination-chain mint transaction** with the destination chain id;
- \`from\` is \`0x0000000000000000000000000000000000000000\` (a mint). The original payer is the sender of the burn on the source chain; check it there with a separate verification if you need it;
- the payment is final on the destination chain's terms (see [finality](/docs/webhooks#finality)): CCTP itself waits for source-chain finality before the mint is possible.

## Transactions that pay several recipients

Multicalls, splits and payouts can move tokens to many addresses in one transaction. Only transfers **to your \`to\`** are counted, and they are summed (\`paid\`). Look-alike token contracts in the same transaction are ignored: only the issuer contract counts.

These cases have test fixtures in the repository (\`test/fixtures/evm-patterns.json\`): an ERC-4337 bundle, a Safe execution, a CCTP mint, a split payment, a spoofed token and a userOpHash.

## Batch verification

\`POST /v1/verify/batch\` checks up to **100** transfers in one request. Each item is an ordinary [\`/v1/verify\`](/docs/api) body and runs through it, so validation, billing, claims and receipts are the same; results come back in order, each with its own HTTP \`status\`.

\`\`\`bash
curl -X POST https://paidonchain.dev/v1/verify/batch \\
  -H "authorization: Bearer poc_…" -H "content-type: application/json" \\
  -d '{"items":[{"chain":"base","tx":"0x…","to":"0xYou","min_amount":"19"},{"chain":"solana","tx":"5h…","to":"You…","min_amount":"5","order_id":"A-7","claim":true}]}'
# { "ok": true, "count": 2, "paid": 2, "billed": 2, "results": [ { "index": 0, "status": 200, "ok": true, … }, … ] }
\`\`\`

- Billing is per item, exactly as with single calls: invalid items (HTTP 400) and claims answered from the ledger are not billed.
- Body up to 256 KB; \`BAD_BATCH\` (400) when \`items\` is not an array of 1-100 objects.
- Items run a few at a time; a batch of 100 takes about as long as 15-20 single calls.

## x402

[x402](https://www.x402.org) is an HTTP 402 protocol: your server answers 402 with \`accepts: [PaymentRequirements]\`, the client signs a payment, and a **facilitator** you choose submits it on-chain and returns a settlement (\`transaction\`, \`network\`, \`payer\`).

PaidOnChain is **not a facilitator**: it never submits, relays or pays gas for anything. It gives you an independent check that the settlement really happened as required.

\`\`\`js
import { x402Requirements, x402Challenge, verifyX402Settlement } from "paidonchain/x402";

const requirements = x402Requirements({ chain: "base", payTo: "0xYou", amount: "0.25", resource: "https://api.example.com/report" });
// 402 answer: res.status(402).json(x402Challenge(requirements))

// after your facilitator settles:
const v = await verifyX402Settlement({ requirements, settlement: req.get("x-payment-response") ?? settlementObject, payment: req.get("x-payment") });
if (!v.ok) throw new Error(v.code);   // SETTLEMENT_FAILED, NETWORK_MISMATCH, UNDERPAID, PAYER_MISMATCH, NOT_FOUND, …
\`\`\`

- Checks: the settlement reports success; its network matches; the transaction moved at least \`maxAmountRequired\` of \`asset\` to \`payTo\` (same checks as \`verifyPayment\`, including the issuer contract); the payer (from the settlement or the signed authorization) is among the token senders; and, when you pass the client's payment, that the signed authorization pays \`payTo\` at least the required value.
- Networks: x402 names (\`base\`, \`polygon\`, …) and CAIP-2 ids (\`eip155:8453\`). Registry testnets work too (\`base-sepolia\`). Only the \`exact\` scheme is checked.
- Hosted: \`POST /v1/x402/verify\` with \`{ requirements, settlement, payment?, claim?, order_id? }\`. One verification; with \`claim: true\` the transaction is claimed (default \`order_id\` \`x402:<tx>\`), and released again if the payer doesn't match.

| Code | Meaning |
|---|---|
| \`BAD_REQUIREMENTS\`, \`BAD_SETTLEMENT\` | missing \`payTo\` / \`asset\` / \`maxAmountRequired\`, or no transaction hash |
| \`UNSUPPORTED_SCHEME\`, \`UNSUPPORTED_NETWORK\` | not \`exact\`, or a network PaidOnChain doesn't support |
| \`SETTLEMENT_FAILED\`, \`NETWORK_MISMATCH\` | the facilitator reported failure, or settled on another network |
| \`RECIPIENT_MISMATCH\`, \`UNDERPAID\` | the signed authorization pays someone else, or less (checked before any RPC call; not billed) |
| \`PAYER_MISMATCH\` | the transfer to \`payTo\` did not come from the payer |
| any [\`/v1/verify\`](/docs/api#errors-http-4xx-5xx) result | \`NOT_FOUND\`, \`PENDING\`, \`UNDERPAID\`, \`FAILED_TX\`, … |
` };
