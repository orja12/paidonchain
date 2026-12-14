// Playground markup. Behaviour lives in the self-hosted module /assets/playground.<hash>.js
// (verification in the browser via public RPCs, optional hosted API, offline receipt verifier).
import { ASSETS } from "../assets.js";
import { REGISTRY } from "../../../src/registry.js";

const FAMILY = { evm: "EVM", solana: "Solana", tron: "Tron", bitcoin: "Bitcoin" };
function chainOptions() {
  const groups = {};
  for (const [k, c] of Object.entries(REGISTRY)) {
    const g = c.testnet ? "Testnets" : FAMILY[c.family];
    (groups[g] ||= []).push(`<option value="${k}"${k === "base" ? " selected" : ""}>${c.name}</option>`);
  }
  return ["EVM", "Solana", "Tron", "Bitcoin", "Testnets"].filter(g => groups[g]).map(g => `<optgroup label="${g}">${groups[g].join("")}</optgroup>`).join("");
}

export function playground() {
  return `<section class="page-head"><div class="wrap">
<span class="eyebrow"><span class="pill live">Runs in your browser</span> No API key needed</span>
<h1>Playground</h1>
<p class="lead">Verify a real stablecoin transfer on any supported chain, then check a signed receipt. The verifier runs the same open-source library against public RPC endpoints. The receipt verifier works offline with Web Crypto.</p>
</div></section>
<div class="wrap">
<div class="pg">
<section class="panel" aria-labelledby="v-h">
<h2 id="v-h"><span class="num">1</span>Verify a payment</h2>
<p class="hint">Pick any chain and token, paste a transaction, or load a recent real transfer as demo data.</p>
<form class="f" id="vf" novalidate>
<div class="row2">
<label><span>Chain</span><select name="chain" id="v-chain">${chainOptions()}</select></label>
<label><span>Token</span><select name="token" id="v-token"><option value="USDC">USDC</option></select></label>
</div>
<label class="chk"><input type="checkbox" id="v-bridged"> <span>Allow bridged/pegged tokens (e.g. Binance-Peg USDT, USDC.e)</span></label>
<label><span>Transaction hash</span><input name="tx" id="v-tx" placeholder="0x… / Solana signature / Tron or Bitcoin txid" autocomplete="off" spellcheck="false"></label>
<label><span>Recipient address (<code>to</code>)</span><input name="to" id="v-to" placeholder="your receiving address on that chain" autocomplete="off" spellcheck="false"></label>
<div class="row2">
<label><span>Minimum amount</span><input name="min" id="v-min" placeholder="19.5" inputmode="decimal" autocomplete="off"></label>
<label><span>Min confirmations <small id="v-minc-h">(default 3)</small></span><input name="minc" id="v-minc" type="number" min="0" max="64" placeholder="default" inputmode="numeric"></label>
</div>
<div class="row2">
<label><span>Finality</span><select name="fin" id="v-fin"><option value="latest">latest (confirmations only)</option><option value="safe">safe</option><option value="finalized">finalized</option></select></label>
<span></span>
</div>
<fieldset><legend>Optional: use the hosted API</legend>
<div class="row2">
<label><span>API key <small>(stays in this page)</small></span><input id="v-key" type="password" placeholder="poc_…" autocomplete="off"></label>
<label><span>order_id <small>(returns a receipt)</small></span><input id="v-order" placeholder="demo-1042" autocomplete="off"></label>
</div>
<label class="chk"><input type="checkbox" id="v-claim"> <span>Claim this transaction for the order_id (<a href="/docs/api#double-claim-protection">double-claim protection</a>)</span></label></fieldset>
<div class="acts"><button class="btn primary" type="submit" id="v-go">Verify</button><button class="btn" type="button" id="v-demo">Load a recent real transfer (demo)</button></div>
</form>
<div class="out" aria-live="polite"><div class="bar"><span class="dot" id="v-dot"></span><span id="v-status">No result yet</span></div><pre id="v-out"></pre></div>
</section>

<section class="panel r" id="receipt" aria-labelledby="r-h">
<h2 id="r-h"><span class="num">2</span>Verify a signed receipt</h2>
<p class="hint">Paste a receipt and the issuer's public key (JWK or JWKS). Checked locally with Web Crypto; nothing is sent anywhere.</p>
<form class="f" id="rf" novalidate>
<label><span>Receipt JSON</span><textarea id="r-receipt" spellcheck="false" placeholder='{"v":1,"alg":"EdDSA","kid":"…","payload":{…},"sig":"…"}'></textarea></label>
<label><span>Public key: JWK or JWKS</span><textarea id="r-key" class="short" spellcheck="false" placeholder='{"keys":[{"kty":"OKP","crv":"Ed25519","x":"…","kid":"…"}]}'></textarea></label>
<label><span>Expected order_id <small>(optional)</small></span><input id="r-order" autocomplete="off"></label>
<div class="acts"><button class="btn primary" type="submit">Check receipt</button><button class="btn" type="button" id="r-keys">Load published keys</button><button class="btn" type="button" id="r-demo">Generate a demo receipt</button><button class="btn" type="button" id="r-tamper">Tamper with order_id</button></div>
</form>
<p class="demo" id="r-demo-note" hidden>Demo: this receipt and key were generated just now in your browser with a throwaway key. They are not issued by PaidOnChain.</p>
<div class="out" aria-live="polite"><div class="bar"><span class="dot" id="r-dot"></span><span id="r-status">No result yet</span></div><pre id="r-out"></pre></div>
</section>
</div>

<div class="callout"><strong>Good to know</strong><p>Public RPCs are rate-limited. If you see an <code>RPC_*</code> error, wait a moment and try again. Demo data is a real, recent USDC transfer picked from the chain; it's not a payment to PaidOnChain. In production, run verification on your server and follow the <a href="/docs/idempotent-order-fulfillment">idempotent fulfillment</a> pattern.</p></div>
</div>
<script type="module" src="${ASSETS.playground}"></script>`;
}
