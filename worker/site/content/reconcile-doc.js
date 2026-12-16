// Docs: reconciliation, month close and accounting exports.
export const RECONCILE_DOC = { path: "/docs/reconciliation", title: "Reconciliation & exports", desc: "Close the month: matched, overpaid, underpaid, unmatched and reverted payments with totals per token, CSV exports for Xero, QuickBooks Online and Fiken, and valuation that never invents a rate.", body: `
# Reconciliation & exports

PaidOnChain keeps a per-account record of every payment it verified or found. \`GET /v1/reconciliation\` turns a month of it into a reconciliation ledger, and \`GET /v1/exports\` writes it as CSV for your books.

## The ledger

\`\`\`bash
curl "https://paidonchain.dev/v1/reconciliation?period=2026-11" -H "authorization: Bearer poc_…"
\`\`\`

| Status | From | Meaning |
|---|---|---|
| \`matched\` | claims | a verified transfer bound to an order (\`/v1/verify\` with \`claim\`, a checkout, a meter top-up, x402 or a manual match) |
| \`overpaid\` | claims | matched, and more than required arrived; \`difference\` is the excess |
| \`underpaid\` | watches | a watched payment arrived short (\`payment.underpaid\`); \`difference\` is negative |
| \`unmatched\` | [address watching](/docs/address-watching) | money arrived at your address and matched nothing |
| \`reverted\` | claims | the payment was reorganized away after it was accepted ([finality](/docs/webhooks#finality)); never counted as received |

- \`kind\` says where an entry came from: \`order\`, \`checkout\`, \`meter\`, \`x402\`, \`watch\` or \`transfer\`.
- \`totals\` are per chain and token: \`received\`, \`matched\`, \`underpaid\`, \`unmatched\`, \`overpaid_excess\` and \`reverted\`, in token units.
- \`closed\` is true once the month is over (UTC). Pair a closed month with its [signed statement](/docs/receipts#journal-and-statements) (\`statement_url\`) to anchor the figures to your receipts.
- Up to 5,000 entries per month (\`TOO_LARGE\`, 413, beyond that).

## Closing the month

Unmatched transfers usually need a decision. When you know which order one belongs to, bind it:

\`\`\`bash
curl -X POST https://paidonchain.dev/v1/transfers/trf_…/match \\
  -H "authorization: Bearer poc_…" -H "content-type: application/json" -d '{"order_id":"invoice-88"}'
\`\`\`

The transaction is claimed for that order from the verification already stored (not billed), so it can't be used for another order later. It appears as \`matched\` in the month the match was made.

## Valuation: never an invented rate

- A stablecoin is valued at **face value only in its own unit**: USDC, USDT and DAI in USD, EURC in EUR. Those rows say \`price_source: "face_value"\` and \`price_as_of\` is when the payment was recorded. A stablecoin can trade off its peg; face value is an accounting convention, stated as such.
- Anything else (native coins, or a stablecoin in another currency such as USDC in NOK) is valued **only with a rate you supply**, with its source and time, applied to every row of that token:

\`\`\`bash
curl "https://paidonchain.dev/v1/exports?period=2026-11&format=fiken&currency=NOK&rate.USDC=10.95&rate.EURC=11.82&rate_source=Norges%20Bank&rate_as_of=2026-11-30T15:00:00Z" \\
  -H "authorization: Bearer poc_…" -o november.csv
\`\`\`

- Without a rate the value stays empty. PaidOnChain does not fetch or estimate exchange rates. \`BAD_RATE\` (400) when a rate is not a positive decimal or comes without \`rate_source\` and \`rate_as_of\`; \`BAD_CURRENCY\` for anything but a 3-letter code.

## Export formats

| \`format\` | Plans | File |
|---|---|---|
| \`csv\` (default) | all | every entry with chain, transaction, token, amount, required, difference, status, order, sender, recipient, finality, value, price source and time, explorer link |
| \`xero\` | Business | bank statement CSV in Xero's template: \`*Date\` (DD/MM/YYYY), \`*Amount\`, \`Payee\` (sender), \`Description\`, \`Reference\` (transaction) |
| \`quickbooks\` | Business | QuickBooks Online 3-column bank upload: \`Date\` (MM/DD/YYYY), \`Description\`, \`Amount\` |
| \`fiken\` | Business | semicolon-separated \`Dato\` (DD.MM.YYYY), \`Beskrivelse\`, \`Beløp\` (decimal comma), for Fiken's bank statement import |

- Accounting formats contain the money that arrived (matched, overpaid, underpaid and unmatched; not reverted), in the export \`currency\`, rounded to 2 decimals. Rows without a value in that currency are left out and counted in the \`x-export-skipped\` header; \`x-export-rows\` counts the rows written.
- Import as a bank statement for a clearing account that represents your receiving wallet. Check the column mapping in the import dialog the first time.
- Cells that start with \`=\`, \`+\`, \`-\` or \`@\` are prefixed with \`'\` so spreadsheets don't run them as formulas.
- Accounting formats on other plans answer \`PLAN_REQUIRED\` (403).

## Endpoints

| Method & path | Purpose |
|---|---|
| \`GET /v1/reconciliation?period=&currency=&rate.X=&rate_source=&rate_as_of=\` | the month's entries, counts and totals |
| \`GET /v1/exports?period=&format=&currency=&rate.X=&…\` | CSV download |
| \`POST /v1/transfers/{id}/match\` | bind an unmatched transfer to an order |

Errors: \`BAD_PERIOD\`, \`BAD_CURRENCY\`, \`BAD_RATE\`, \`BAD_FORMAT\`, \`BAD_ORDER_ID\` (400); \`PLAN_REQUIRED\` (403); \`NOT_FOUND\` (404); \`ALREADY_CLAIMED\`, \`BAD_STATE\` (409); \`TOO_LARGE\` (413); \`RECONCILIATION_UNAVAILABLE\` (501 without the account object, 503: retry).
` };
