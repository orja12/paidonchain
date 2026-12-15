// Hosted checkout, printable receipt and checkout builder pages (markup only; behaviour in site/src).
import { ASSETS } from "../assets.js";
import { REGISTRY } from "../../../src/registry.js";

const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

export function payPage() {
  return `<div class="pay wrap">
<section class="pay-card" id="p-main" hidden aria-live="polite">
<p class="pay-kicker">Checkout</p>
<h1 id="p-title">…</h1>
<p class="pay-desc" id="p-desc" hidden></p>
<div class="seg pay-options" id="p-options" role="group" aria-label="Network and token"></div>
<div class="pay-status"><span class="dot wait" id="p-dot"></span><span id="p-status">Loading…</span><span class="pay-timer" id="p-timer"></span></div>
<div id="p-pay">
<div class="pay-grid">
<div class="pay-qr" id="p-qr"></div>
<dl class="pay-dl">
<div><dt>Send exactly</dt><dd><b id="p-amount"></b> <button class="btn sm" type="button" id="p-copy-amount">Copy</button></dd></div>
<div><dt>Network</dt><dd id="p-network"></dd></div>
<div><dt>To address</dt><dd><code class="addr" id="p-to"></code> <button class="btn sm" type="button" id="p-copy-to">Copy</button></dd></div>
</dl>
</div>
<p class="pay-note" id="p-exact">Send the <b>exact</b> amount shown, including the last digits: it identifies your payment so it is detected automatically.</p>
<div class="acts"><a class="btn primary" id="p-wallet" href="#">Open in wallet</a><a class="btn" id="p-cancel" href="#" hidden>Cancel</a></div>
<form class="f pay-form" id="p-form" novalidate>
<label><span id="p-manual-note">Paste the transaction id</span><input id="p-tx" autocomplete="off" spellcheck="false" placeholder="Transaction hash / signature / txid"></label>
<button class="btn" type="submit" id="p-submit">Check payment</button>
</form>
</div>
<div id="p-done" hidden>
<p class="pay-paid">Payment confirmed on chain.</p>
<div class="acts"><a class="btn primary" id="p-continue" href="#" hidden>Continue</a><a class="btn" id="p-receipt" href="#">Receipt</a><a class="btn" id="p-explorer" href="#" rel="noopener" target="_blank">View on explorer</a></div>
</div>
</section>
<section class="pay-card" id="p-missing" hidden><h1>Checkout not found</h1><p>This payment link is invalid or has been removed. Contact the merchant for a new link.</p></section>
</div>
<script type="module" src="${ASSETS.pay}"></script>`;
}

export function receiptPage(c) {
  if (c.status !== "paid") return `<div class="pay wrap"><section class="pay-card"><h1>No receipt yet</h1><p>This checkout is ${esc(c.status)}. A receipt is available once the payment is confirmed.</p><p><a class="btn" href="/pay/${esc(c.id)}">Back to checkout</a></p></section></div>`;
  const o = c.options.find(x => x.chain === c.chain) || c.options[0];
  const r = c.receipt;
  const rows = [
    ["Item", esc(c.title)], ["Amount", `${esc(r?.payload?.paid ?? o.amount)} ${esc(o.token)}`], ["Network", esc(o.chain_name)],
    ["Paid to", `<code class="addr">${esc(o.to)}</code>`], ["Transaction", `<a href="${esc(o.explorer + c.tx)}" rel="noopener" target="_blank"><code class="addr">${esc(c.tx)}</code></a>`],
    ["Paid at", esc(c.paid_at)], ["Checkout", `<code>${esc(c.id)}</code>`], ...(r ? [["Order", esc(r.payload.order_id)], ["Confirmations", esc(r.payload.confirmations)], ["Verified at", esc(r.payload.checked_at)]] : []),
  ];
  return `<div class="pay wrap receipt">
<section class="pay-card">
<p class="pay-kicker">Payment receipt</p>
<h1>${esc(c.title)}</h1>
<table class="rcpt"><tbody>${rows.map(([k, v]) => `<tr><th scope="row">${k}</th><td>${v}</td></tr>`).join("")}</tbody></table>
${r ? `<p class="rpc-health" id="r-check"><span class="dot wait"></span><span class="txt">Checking signature…</span></p>
<div class="acts no-print"><button class="btn primary" type="button" id="r-print">Print or save as PDF</button><button class="btn" type="button" id="r-download">Download signed JSON</button></div>
<details class="no-print"><summary>Signed receipt (JSON)</summary><pre class="code-plain" id="r-json" data-id="${esc(c.id)}">${esc(JSON.stringify(r, null, 2))}</pre></details>
<p class="fine">This receipt records an on-chain payment verified by PaidOnChain and signed with Ed25519 (key <code>${esc(r.kid)}</code>). Anyone can check it offline with the public keys at <code>/.well-known/paidonchain-keys.json</code>. It is not a tax invoice.</p>` : `<p class="fine">Verified on chain. No signed receipt was issued for this payment.</p>`}
</section></div>
${r ? `<script type="module" src="${ASSETS.receipt}"></script>` : ""}`;
}

const BUILDER_OPTIONS = [["base", "USDC"], ["ethereum", "USDC"], ["ethereum", "USDT"], ["arbitrum", "USDC"], ["polygon", "USDC"], ["optimism", "USDC"], ["avalanche", "USDC"], ["solana", "USDC"], ["tron", "USDT"], ["bitcoin", "native"]];

export function builderPage() {
  const rows = BUILDER_OPTIONS.map(([k, t]) => {
    const c = REGISTRY[k], label = t === "native" ? c.native.symbol : t;
    const ph = { evm: "0x… your address", solana: "your Solana wallet address", tron: "T… your Tron address", bitcoin: "bc1… your Bitcoin address" }[c.family];
    return `<div class="b-opt" data-chain="${k}" data-token="${t}"><label class="chk"><input type="checkbox"${k === "base" ? " checked" : ""}> <span>${label} on ${esc(c.name)}</span></label><input type="text" aria-label="${label} on ${esc(c.name)}: receiving address" placeholder="${ph}" autocomplete="off" spellcheck="false"${k === "base" ? "" : " disabled"}></div>`;
  }).join("\n");
  return `<section class="page-head"><div class="wrap">
<span class="eyebrow"><span class="pill live">Beta</span> Non-custodial</span>
<h1>Checkout builder</h1>
<p class="lead">Create a hosted payment page for one product, invoice or subscription. Buyers pay your own addresses directly; you get signed webhooks and a receipt. Your API key stays in this browser tab.</p>
</div></section>
<div class="wrap"><div class="pg">
<section class="panel"><h2><span class="num">1</span>Describe the payment</h2>
<form class="f" id="b-form" novalidate>
<label><span>API key <small>(<a href="/docs/quickstart">create one</a>; kept in this tab only)</small></span><input id="b-key" type="password" placeholder="poc_…" autocomplete="off"></label>
<div class="row2"><label><span>Title</span><input id="b-title" placeholder="Pro plan, 1 month" maxlength="120"></label><label><span>Amount (USD stablecoins / BTC)</span><input id="b-amount" placeholder="29" inputmode="decimal"></label></div>
<fieldset><legend>Accept on (your receiving addresses)</legend><div class="b-opts">${rows}</div></fieldset>
<div class="row2"><label><span>order_id <small>(optional)</small></span><input id="b-order" placeholder="inv-1042" autocomplete="off"></label><label><span>Link valid for</span><select id="b-exp"><option value="3600">1 hour</option><option value="86400" selected>24 hours</option><option value="604800">7 days</option></select></label></div>
<div class="row2"><label><span>Redirect after payment <small>(optional, https)</small></span><input id="b-success" placeholder="https://example.com/thanks" autocomplete="off"></label><label><span>Renewal</span><select id="b-renew"><option value="0">One-time</option><option value="30">Every 30 days</option><option value="365">Every 365 days</option></select></label></div>
<div class="acts"><button class="btn primary" type="submit" id="b-go">Create checkout</button></div>
</form>
<div class="out" aria-live="polite"><div class="bar"><span class="dot" id="b-dot"></span><span id="b-status">No checkout yet</span></div><pre id="b-out"></pre></div>
</section>
<section class="panel r" id="b-result" hidden><h2><span class="num">2</span>Share it</h2>
<p><a id="b-link" href="#" target="_blank" rel="noopener"></a> <button class="btn sm b-copy" type="button" data-copy="b-link">Copy</button></p>
<div class="pay-qr" id="b-qr"></div>
<p>Embed a button on your site:</p>
<pre class="code-plain" id="b-embed"></pre><button class="btn sm b-copy" type="button" data-copy="b-embed">Copy</button>
<p class="fine">Subscribe to <code>checkout.paid</code> with a <a href="/docs/webhooks">webhook</a> to fulfil orders automatically. Renewals create the next link a few days before it is due and send <code>checkout.renewal_due</code>; forward that link to your customer.</p>
</section>
</div></div>
<script type="module" src="${ASSETS.builder}"></script>`;
}
