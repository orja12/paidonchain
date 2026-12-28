// Chain pages generated from the library registry, so docs can never drift from the code.
import { REGISTRY, NOT_SUPPORTED } from "../../../src/registry.js";
import { esc } from "../md.js";

const API = "https://paidonchain.dev";
const FAMILY = { evm: "EVM", solana: "Solana", tron: "Tron", bitcoin: "Bitcoin", monero: "Monero" };
export const CHAIN_KEYS = Object.keys(REGISTRY);
const mainnets = () => Object.entries(REGISTRY).filter(([, c]) => !c.testnet);
const defaultToken = c => c.defaultToken === "native" ? c.native.symbol : (c.tokens.USDC ? "USDC" : Object.keys(c.tokens)[0] || c.native.symbol);
const tokenLine = (sym, t) => `| ${sym} | \`${t.address}\` | ${t.decimals} | ${t.kind === "native" ? "Issuer-native" : "Bridged (opt-in)"} | ${t.issuer}${t.note ? " · " + t.note : ""} |`;

export function chainsDoc() {
  const evm = mainnets().filter(([, c]) => c.family === "evm");
  return `
# Chains & tokens

PaidOnChain verifies payments on **${evm.length} EVM networks, Solana, Tron, Bitcoin and Monero**, plus testnets for sandbox use. This page is generated from the library's registry (\`src/registry.js\`), so it always matches the code. Browse and search it in the [chain directory](/chains).

## How tokens are chosen

- Pass \`token\` as a symbol (\`USDC\`, \`USDT\`, \`EURC\`, \`DAI\`), \`native\` for the chain's own coin, or a contract/mint address. The default is \`USDC\` (on Bitcoin, BTC; on Monero, XMR).
- **Issuer-native** tokens come from the issuer's own published list (Circle for USDC/EURC, Tether for USDT, Sky for DAI) and were checked on-chain.
- **Bridged** tokens (e.g. Binance-Peg USDT, USDC.e, USDT0) are listed but rejected with \`BRIDGED_TOKEN\` unless you pass \`allowBridged: true\` (\`allow_bridged\` in the API). Lookalike tokens are never accepted.
- Any other ERC-20/SPL/TRC-20 token works as a custom token with \`token\` = address and \`decimals\`.
- **Monero is different:** amounts and recipients are hidden on-chain, so every check also needs a payment proof from the payer (\`txKey\` or \`txProof\`) or, in the library only, your own view key. See [Monero](/docs/monero).

## Summary

| Chain | \`chain\` | Family | Chain id | Tokens | Default confirmations |
|---|---|---|---|---|---|
${mainnets().map(([k, c]) => `| [${c.name}](/chains/${k}) | \`${k}\` | ${FAMILY[c.family]} | ${c.id ?? "-"} | ${[...Object.keys(c.tokens), c.family === "tron" ? null : c.native.symbol + " (native)"].filter(Boolean).join(", ")} | ${c.family === "solana" ? "finalized commitment" : c.confirmations} |`).join("\n")}

## Contract addresses and RPCs

${mainnets().map(([k, c]) => `### ${c.name}

${c.finalityNote || ""}

${Object.keys(c.tokens).length ? `| Token | Address | Decimals | Status | Issuer |
|---|---|---|---|---|
${Object.entries(c.tokens).map(([s, t]) => tokenLine(s, t)).join("\n")}` : `Native ${c.native.symbol} only (${c.native.decimals} decimals).`}

Default RPCs, in failover order: ${c.rpcs.map(u => `\`${u}\`` + ((c.serverOnlyRpcs || []).includes(u) ? " (server-side only: refuses browser requests)" : "")).join(", ")}.`).join("\n\n")}

## Testnets (sandbox)

| Chain | \`chain\` | Chain id | USDC (test, no value) | RPCs |
|---|---|---|---|---|
${Object.entries(REGISTRY).filter(([, c]) => c.testnet).map(([k, c]) => `| ${c.name} | \`${k}\` | ${c.id} | \`${c.tokens.USDC.address}\` | ${c.rpcs.map(u => `\`${u}\``).join(", ")} |`).join("\n")}

Get test USDC from Circle's faucet. Testnet checks are billed like mainnet checks on the hosted API.

## Finality

Each chain has a default confirmation count (above). You can raise it with \`minConfirmations\`, or require \`finality: "safe"\` / \`"finalized"\` on chains that expose those block tags. On Solana, \`finality\` maps to the commitment level (\`finalized\` by default). On Tron, \`finalized\` means the block is solidified. Bitcoin and Monero have no such tag: use \`minConfirmations\`.

## Your own RPCs

Public endpoints are rate-limited. Pass \`rpc\` (a URL or a failover list) in the library. When self-hosting the Worker, set \`RPC_<CHAIN>\` environment variables (e.g. \`RPC_ETHEREUM\`, \`RPC_BASE_SEPOLIA\`), comma-separated; they are tried before the defaults.

Public RPCs are meant for development and light traffic, not high-volume production. Solana's own documentation says its public endpoints "are not intended for production applications" and rate-limits them per IP ([Solana clusters](https://solana.com/docs/references/clusters)). Use a dedicated provider for production volume.

**Solana naming:** with Solana 1.0 (November 2026), the network dropped the "mainnet beta" label and is now simply Solana mainnet ([announcement](https://solana.com/news/solana-1-0-dropping-beta-and-what-comes-next)). The endpoint \`api.mainnet-beta.solana.com\` keeps its historical hostname and still works as a server-side fallback; PaidOnChain's \`solana\` chain is that same mainnet.

## Not supported

${NOT_SUPPORTED.map(n => `- **${n.name}:** ${n.reason}`).join("\n")}
`;
}

export function chainsDirectory() {
  const cards = Object.entries(REGISTRY).map(([k, c]) => {
    const toks = Object.entries(c.tokens);
    return `<article class="chain-card" data-family="${c.family}" data-testnet="${c.testnet ? 1 : 0}" data-search="${esc((k + " " + c.name + " " + toks.map(([s]) => s).join(" ") + " " + c.native.symbol).toLowerCase())}">
<header><span class="dotc fam-${c.family}"></span><h3><a href="/chains/${k}">${esc(c.name)}</a></h3>${c.testnet ? '<span class="pill">Testnet</span>' : '<span class="pill live">Live</span>'}</header>
<dl><div><dt>chain</dt><dd><code>${k}</code></dd></div><div><dt>${c.id ? "Chain id" : "Family"}</dt><dd>${c.id ?? FAMILY[c.family]}</dd></div><div><dt>Confirmations</dt><dd>${c.family === "solana" ? "finalized" : c.confirmations}</dd></div></dl>
<p class="toks">${toks.map(([s, t]) => `<span class="tok ${t.kind}" title="${esc(t.kind === "native" ? "Issued natively by " + t.issuer : t.note || "Bridged")}">${esc(s)}</span>`).join("")}${c.family !== "tron" ? `<span class="tok coin">${esc(c.native.symbol)}</span>` : ""}${c.proof ? `<a class="tok proof" href="/docs/monero" title="Amounts and recipients are hidden on-chain: each check needs the payer's transaction key or proof">Payment proof required</a>` : ""}</p>
<p class="rpc-health" data-chain="${k}" data-family="${c.family}" data-rpcs="${esc(JSON.stringify(c.rpcs))}" data-server-only="${esc(JSON.stringify(c.serverOnlyRpcs || []))}"><span class="dot"></span><span class="txt">RPC health: not checked</span></p>
</article>`;
  }).join("\n");
  const n = mainnets().length;
  return `<section class="page-head"><div class="wrap">
<span class="eyebrow"><span class="pill live">${n} mainnets</span> plus testnets</span>
<h1>Chain &amp; token directory</h1>
<p class="lead">Every network and token PaidOnChain verifies, with issuer-verified contract addresses, default confirmations and a live check of each public RPC from your browser.</p>
</div></section>
<div class="wrap dir">
<div class="dir-tools" role="search">
<label class="sr" for="q">Search chains or tokens</label><input id="q" type="search" placeholder="Search: ethereum, USDT, solana, monero…" autocomplete="off">
<div class="seg" role="group" aria-label="Filter by family">${["all", "evm", "solana", "tron", "bitcoin", "monero", "testnet"].map((f, i) => `<button type="button" data-f="${f}"${i === 0 ? ' aria-pressed="true"' : ' aria-pressed="false"'}>${f === "all" ? "All" : f === "testnet" ? "Testnets" : FAMILY[f]}</button>`).join("")}</div>
<button class="btn" type="button" id="check-all">Check all RPCs</button>
</div>
<p class="legend"><span class="tok native">Issuer-native</span> accepted by default · <span class="tok bridged">Bridged</span> needs <code>allow_bridged</code> · <span class="tok coin">Coin</span> native gas coin (<code>token: "native"</code>) · <span class="tok proof">Payment proof required</span> Monero: the payer's <code>tx_key</code> or <code>tx_proof</code> (<a href="/docs/monero">why</a>)</p>
<div class="chain-grid" id="grid">${cards}</div>
<p class="none" id="none" hidden>No chain matches your search.</p>
<h2>Not supported</h2>
<ul>${NOT_SUPPORTED.map(x => `<li><strong>${esc(x.name)}:</strong> ${esc(x.reason)}</li>`).join("")}</ul>
<p>Full addresses and RPC lists: <a href="/docs/chains">Chains &amp; tokens reference</a> · machine-readable: <a href="/v1/chains">/v1/chains</a>.</p>
</div>`;
}

export function chainLanding(key) {
  const c = REGISTRY[key];
  if (!c) return null;
  const tok = defaultToken(c), toks = Object.entries(c.tokens);
  const sample = c.family === "evm" ? { to: "0xYourAddress", tx: "0x…" } : c.family === "solana" ? { to: "YourWalletAddress", tx: "5Xy…signature" } : c.family === "tron" ? { to: "TYourAddress", tx: "082d16…txid" } : c.family === "monero" ? { to: "8…YourSubaddress", tx: "txid…" } : { to: "bc1qyouraddress", tx: "txid…" };
  const amount = c.family === "bitcoin" ? "0.0015" : c.family === "monero" ? "0.25" : "19";
  const xmr = c.family === "monero";
  const tokArg = tok === "USDC" ? "" : `, token: "${c.defaultToken === "native" ? "native" : tok}"`;
  const desc = xmr ? "Verify Monero (XMR) payments with the payer's transaction key or proof, or your own view key when self-hosting: amount, address, confirmations and signed receipts. Open source, non-custodial."
    : `Verify ${toks.map(([s]) => s).join(", ") || c.native.symbol} payments on ${c.name} with one call: canonical contracts, confirmations${c.family === "evm" ? ", finality" : ""} and signed receipts. Open source, non-custodial.`;
  return { title: `Verify ${tok} payments on ${c.name}`, desc, body: `
# Verify ${tok} payments on ${c.name}

PaidOnChain checks that a ${c.name} transaction paid your address at least the amount you expect, ${toks.length ? `in ${toks.filter(([, t]) => t.kind === "native").map(([s]) => s).join(", ") || toks.map(([s]) => s).join(", ")}` : `in ${c.native.symbol}`}, with enough confirmations. Funds go straight to your wallet.
${xmr ? `
> [!NOTE]
> Monero hides amounts, recipients and senders, so a transaction id alone proves nothing. Each check needs a **payment proof from the payer** (their transaction key or an \`OutProofV2\` string), or, in the library on your own machine, **your private view key**. The hosted API never accepts a view key. Full details and limits: [Monero](/docs/monero).
` : ""}
## At a glance

| | |
|---|---|
| \`chain\` value | \`${key}\` |
| Family | ${FAMILY[c.family]}${c.id ? ` (chain id ${c.id})` : ""} |
| Default confirmations | ${c.family === "solana" ? "finalized commitment" : c.confirmations} |
| Finality | ${c.finalityNote || "-"} |
| Explorer | ${c.explorer.replace(/\/tx\/$|\/#\/transaction\/$/, "")}${xmr ? " (shows that a transaction exists; amounts and addresses are not visible)" : ""} |
${xmr ? "| Needs | the payer's `txKey` or `txProof`; or your own `viewKey` (library only) |\n| Addresses | standard (4…), subaddress (8…) and integrated addresses |\n" : ""}
${c.testnet ? "| Network | Testnet: tokens have no value |\n" : ""}
${toks.length ? `## Tokens

| Token | Address | Decimals | Status |
|---|---|---|---|
${toks.map(([s, t]) => `| ${s} | \`${t.address}\` | ${t.decimals} | ${t.kind === "native" ? "Issued by " + t.issuer : "Bridged: " + (t.note || t.issuer) + " (needs allow_bridged)"} |`).join("\n")}
${c.family !== "tron" ? `| ${c.native.symbol} (coin) | \`token: "native"\` | ${c.native.decimals} | Native coin |` : ""}
` : ""}
## Library

\`\`\`js
import { verifyPayment } from "paidonchain";

const r = await verifyPayment({ chain: "${key}"${xmr ? "" : tokArg}, tx: "${sample.tx}", to: "${sample.to}", minAmount: "${amount}"${xmr ? `,
  txKey: "the payer's transaction key" });   // or txProof (+ proofMessage), or viewKey on your own machine` : " });"}
if (r.ok) fulfil(order);   // else r.code: PENDING, NOT_FOUND, UNDERPAID, NO_TRANSFER, ${xmr ? "PROOF_MISMATCH, " : ""}...
\`\`\`

## Hosted API

\`\`\`bash
curl -X POST ${API}/v1/verify \\
  -H "authorization: Bearer poc_…" -H "content-type: application/json" \\
  -d '{"chain":"${key}"${tokArg && !xmr ? `,"token":"${c.defaultToken === "native" ? "native" : tok}"` : ""},"tx":"${sample.tx}","to":"${sample.to}","min_amount":"${amount}"${xmr ? `,"tx_key":"payer's transaction key"` : ""},"order_id":"1042"}'
\`\`\`

Add \`order_id\` to get an Ed25519-signed receipt ([details](/docs/receipts)).

## Next

- [Idempotent fulfillment](/docs/idempotent-order-fulfillment): make one transaction pay one order
- [Chain directory](/chains): every supported network
${xmr ? "- [Monero](/docs/monero): proofs, view keys, what is and is not guaranteed" : "- [Playground](/playground): try a verification in your browser"}
` };
}
