// One-payment test page (behaviour in site/src/x402test.js). Unlisted: not in the navigation or the sitemap, and noindex.
import { ASSETS } from "../assets.js";
export const x402TestBody = () => `<section class="page-head"><div class="wrap">
<h1>Pay 0.001 USDC</h1>
<p class="lead">One small test payment on Base. No ETH is needed. You sign once in MetaMask and nothing else can be taken.</p>
</div></section>
<div class="wrap console account">
<section class="panel">
<div id="x-steps">
<div class="acts"><button class="btn primary" type="button" id="x-connect">1. Connect MetaMask</button> <button class="btn primary" type="button" id="x-pay" disabled>2. Pay 0.001 USDC</button></div>
<p id="x-from"></p>
</div>
<p class="c-note" id="x-note" role="status" hidden></p>
<div id="x-done" hidden>
<h2>Paid</h2>
<p>Copy this transaction number and send it back:</p>
<p><code id="x-tx"></code></p>
<div class="acts"><button class="btn sm" type="button" id="x-copy">Copy</button> <a class="btn sm" id="x-scan" rel="noopener" target="_blank" hidden>See it on BaseScan</a></div>
</div>
</section>
</div>
<script type="module" src="${ASSETS.x402test}"></script>`;
