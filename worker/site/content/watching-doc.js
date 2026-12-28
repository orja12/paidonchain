// Docs: server-side address watching.
export const WATCHING_DOC = { path: "/docs/address-watching", title: "Address watching", desc: "Register your own receiving addresses: PaidOnChain finds incoming stablecoin and native transfers, verifies each one, and matches it to an open checkout or a prepaid meter, or reports it as unmatched.", body: `
# Address watching

With [watches](/docs/webhooks) you tell PaidOnChain which transaction to check. With **address watching** you register your own receiving addresses once, and PaidOnChain finds incoming transfers itself, so buyers don't have to paste a transaction hash.

Every transfer it finds is **verified the same way as \`/v1/verify\`** (the real issuer contract, the recipient, the amount, the confirmations), then matched:

1. **Open checkout:** a [checkout](/docs/checkout) on that chain, token and address that asks for exactly the amount paid. Unique amounts (on by default) make this unambiguous. The checkout is then confirmed and claimed exactly as if the buyer had submitted the hash, so \`checkout.paid\` and its receipt follow.
2. **Prepaid meter:** a [meter](/docs/agents-pay-per-request#prepaid-meters) payer whose sender address has topped up before. If that sender topped up exactly one payer, the transfer is credited to that payer (\`meter.topped_up\`).
3. **Otherwise:** the transfer is recorded as \`unmatched\` and \`payment.unmatched\` is emitted with the amount, sender, transaction and the reason (\`NO_MATCH\`, \`AMBIGUOUS\`, \`QUOTA_EXCEEDED\`, \`ALREADY_CLAIMED\`, …).

PaidOnChain is non-custodial: it only reads public chain data about addresses you own. It never holds, moves or sweeps funds.

## Register an address

\`\`\`bash
curl -X POST https://paidonchain.dev/v1/addresses \\
  -H "authorization: Bearer poc_…" -H "content-type: application/json" \\
  -d '{"chain":"base","address":"0xYourShopAddress","label":"Shop"}'
\`\`\`

- \`tokens\`: issuer token symbols and/or \`"native"\`. Default: the chain's issuer tokens (USDC, USDT, EURC, … as listed on [chains](/chains)); Bitcoin: native.
- \`match\`: \`["checkouts", "meters"]\` by default; \`[]\` records and reports only.
- Watching starts at the current block. Transfers from **before** you registered are not reported (on Bitcoin, Solana and Tron the first scan records them as \`ignored\`, reason \`BEFORE_WATCH\`).
- Registering the same chain and address again updates its tokens, label and matching.

## What is scanned, and how often

| Family | Issuer tokens | Native coin |
|---|---|---|
| EVM chains | one \`eth_getLogs\` per chain per scan for all your addresses (ERC-20 \`Transfer\` to any of them, from the issuer contract only) | only with your own RPC for that chain (it reads whole blocks, at most 10 per scan) |
| Solana | signatures of your token accounts for each mint | signatures of the owner address |
| Tron | TronGrid TRC-20 history of the address | TronGrid TRX transfers |
| Bitcoin | none | Esplora transaction list of the address |
| Monero | not supported | not supported: incoming payments are only visible with the wallet's view key, which the hosted API never accepts ([Monero](/docs/monero)) |

- Scan cadence: Free every 2 minutes, Pro every 30 seconds, Business every 15 seconds. Each candidate is verified when it has the chain's default confirmations; until then it stays \`pending\` and is retried with back-off (for up to 24 hours).
- If an RPC refuses a block range, the range is halved and the scan resumes from the same block: nothing is skipped. Errors are shown as \`last_error\` on the address.
- Plan limits: Free 3 addresses, Pro 100, Business 1,000.
- Billing: a match to a checkout or meter counts as **one verification**. Detection, pending, ignored and unmatched transfers are not billed. When the allowance is used up, matching pauses and the transfer is reported with \`QUOTA_EXCEEDED\`.

## Your own RPC

Public RPCs rate-limit and some refuse wide log queries. Set your own (an Alchemy, QuickNode, Infura or self-hosted URL); it is tried first, with the public defaults as fallback:

\`\`\`bash
curl -X POST https://paidonchain.dev/v1/address-settings \\
  -H "authorization: Bearer poc_…" -H "content-type: application/json" \\
  -d '{"rpc":{"base":"https://base-mainnet.example.com/v2/YOUR_KEY"}}'
\`\`\`

- 1-3 https URLs per chain, with a host name (no IP addresses, no \`user:password@\`). Settings are replaced as a whole; send \`null\` for a chain to drop it.
- Answers show only the scheme and host (\`https://base-mainnet.example.com/…\`): the path and query, where keys usually live, are never echoed.

## Transfers

\`GET /v1/transfers?status=unmatched\` lists what was found: \`pending\` (waiting for confirmations), \`matched\` (\`match.kind\`: \`checkout\`, \`meter\`, or \`claim\` / \`watch\` when the transaction was already handled through \`/v1/verify\`, a watch or a pasted hash), \`unmatched\` or \`ignored\` (not a payment to you, a failed transaction, or from before watching).

## Risk signals

Risk signals are **events with evidence, never verdicts**: nothing is blocked, refused, frozen or scored, and no compliance or identity judgement is made. Each event carries \`non_blocking: true\`, the transaction, the addresses or contracts involved and a one-line \`evidence\` string. Each is sent once per transaction (spikes at most every 6 hours per address).

| Event | When |
|---|---|
| \`risk.spoofed_token\` | a \`Transfer\` to a watched address from a contract that is not the issuer's (nor a listed bridged token) whose \`symbol()\` imitates a stablecoin, e.g. "USDC", "USDC.e" or "UЅDC" with a Cyrillic letter. \`issuer_contracts\` lists the real ones. These transfers are never payment candidates. |
| \`risk.address_poisoning\` | a zero-value or dust transfer (below 0.01 of a stablecoin, or any amount of an unknown token) to a watched address from a sender that shares the first and last 4 characters with one of your counterparties (a past payer or another watched address), so it can be mistaken for it in a wallet history |
| \`risk.spike\` | at least 20 incoming transfers to one address in the last hour and at least 5x its usual hourly rate over the past 7 days |
| \`risk.reused_tx\` | a transaction that is already claimed was submitted for another order, through \`/v1/verify\` with \`claim: true\`, a checkout page or a meter top-up (the request is still refused with \`ALREADY_CLAIMED\`, as before) |

Spoofed-token and poisoning checks run on EVM chains (they read the \`Transfer\` logs the scan already fetches, plus at most 5 \`symbol()\` lookups per scan, cached). \`risk.reused_tx\` works for every chain, with or without address watching.

## Endpoints

| Method & path | Purpose |
|---|---|
| \`POST /v1/addresses\` | watch an address \`{ chain, address, tokens?, label?, match? }\` |
| \`GET /v1/addresses\` | your addresses and RPC settings (masked) |
| \`GET /v1/addresses/{id}\` | one address and its latest 50 transfers |
| \`DELETE /v1/addresses/{id}\` | stop watching (history is kept) |
| \`GET /v1/transfers?status=&address_id=&limit=\` | detected transfers |
| \`GET\` / \`POST /v1/address-settings\` | your own RPC per chain |

Errors: \`BAD_CHAIN\`, \`BAD_TO\` (address), \`BAD_TOKEN\`, \`BAD_LABEL\`, \`BAD_MATCH\`, \`BAD_RPC\`, \`BAD_STATUS\`, \`BAD_ADDRESS_ID\`, \`RPC_REQUIRED\` (native coin on an EVM chain without your own RPC), \`UNSUPPORTED\` (400); \`LIMIT_REACHED\` (403); \`NOT_FOUND\` (404); \`ADDRESSES_UNAVAILABLE\` (501 when the deployment has no account object, 503: retry).
` };
