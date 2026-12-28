// Playground markup. Behaviour lives in the self-hosted module /assets/playground.<hash>.js
// (verification in the browser via public RPCs, optional hosted API, offline receipt verifier).
import { ASSETS } from "../assets.js";
import { REGISTRY } from "../../../src/registry.js";

const FAMILY = { evm: "EVM", solana: "Solana", tron: "Tron", bitcoin: "Bitcoin" };
function chainOptions() {
  const groups = {};
  for (const [k, c] of Object.entries(REGISTRY)) {
    if (c.proof) continue;   // Monero needs the payer's proof; it is verified with the library or API, not in the playground
    const g = c.testnet ? "Testnets" : FAMILY[c.family];
    (groups[g] ||= []).push(`<option value="${k}"${k === "base" ? " selected" : ""}>${c.name}</option>`);
  }
  return ["EVM", "Solana", "Tron", "Bitcoin", "Testnets"].filter(g => groups[g]).map(g => `<optgroup label="${g}">${groups[g].join("")}</optgroup>`).join("");
}

export function playground() {
  return `<section class="page-head"><div class="wrap">
<span class="eyebrow"><span class="pill live">Runs in your browser</span> No API key needed</span>
<h1>Playground</h1>
<p class="lead">Verify a real crypto payment on any supported chain, check a signed receipt, then audit a whole month of receipts against its signed statement. The verifier runs the same open-source library against public RPC endpoints; receipts are checked with Web Crypto in your browser.</p>
</div></section>
<div class="wrap">
<div class="pg">
<section class="panel" aria-labelledby="v-h">
<h2 id="v-h"><span class="num">1</span>Verify a payment</h2>
<p class="hint">Paste a transaction hash or a block explorer link, add the address that should have been paid and the amount, then press Verify. No transaction handy? Load a recent real one. Monero is not in this list: its payments need a proof from the payer (<a href="/docs/monero">how to verify Monero</a>).</p>
<form class="f" id="vf" novalidate>
<div class="row2">
<label><span>Chain</span><select name="chain" id="v-chain">${chainOptions()}</select></label>
<label><span>Token</span><select name="token" id="v-token"><option value="USDC">USDC</option></select></label>
</div>
<label><span>Transaction hash or explorer link</span><input name="tx" id="v-tx" placeholder="0x… or https://basescan.org/tx/0x…" autocomplete="off" spellcheck="false" aria-describedby="v-tx-hint"></label>
<p class="field-hint" id="v-tx-hint" aria-live="polite" hidden></p>
<label><span>Recipient address (<code>to</code>)</span><input name="to" id="v-to" placeholder="your receiving address on that chain" autocomplete="off" spellcheck="false"></label>
<label><span>Minimum amount</span><input name="min" id="v-min" placeholder="19.5" inputmode="decimal" autocomplete="off"></label>
<div class="acts"><button class="btn primary" type="submit" id="v-go">Verify</button><button class="btn" type="button" id="v-demo">Load a recent real transfer (demo)</button></div>
<details class="more" id="v-adv"><summary>Advanced options <small class="more-set" id="v-adv-set"></small></summary>
<label class="chk"><input type="checkbox" id="v-bridged"> <span>Allow bridged/pegged tokens (e.g. Binance-Peg USDT, USDC.e)</span></label>
<div class="row2">
<label><span>Min confirmations <small id="v-minc-h">(default 3)</small></span><input name="minc" id="v-minc" type="number" min="0" max="64" placeholder="default" inputmode="numeric"></label>
<label><span>Finality</span><select name="fin" id="v-fin"><option value="latest">latest (confirmations only)</option><option value="safe">safe</option><option value="finalized">finalized</option></select></label>
</div>
</details>
<details class="more" id="v-api"><summary>Use hosted API (optional) <small class="more-set" id="v-api-set"></small></summary>
<p class="pg-note">With an API key, Verify calls the hosted API instead of checking in your browser, and returns a signed receipt when you set an <code>order_id</code>.</p>
<div class="row2">
<label><span>API key <small>(stays in this page)</small></span><input id="v-key" type="password" placeholder="poc_…" autocomplete="off"></label>
<label><span>order_id <small>(returns a receipt)</small></span><input id="v-order" placeholder="demo-1042" autocomplete="off"></label>
</div>
<label class="chk"><input type="checkbox" id="v-claim"> <span>Claim this transaction for the order_id (<a href="/docs/api#double-claim-protection">double-claim protection</a>)</span></label>
</details>
</form>
<div class="out" aria-live="polite"><div class="bar"><span class="dot" id="v-dot"></span><span id="v-status">No result yet</span></div>
<div class="out-acts" id="v-acts" hidden><button class="btn sm primary" type="button" id="v-handoff" hidden>Verify this receipt →</button><button class="btn sm" type="button" id="v-share">Copy shareable link</button><span class="out-note" id="v-share-note" role="status"></span></div>
<pre id="v-out"></pre></div>
</section>

<section class="panel r" id="receipt" aria-labelledby="r-h">
<h2 id="r-h"><span class="num">2</span>Verify a signed receipt</h2>
<p class="hint">Paste a receipt and press Check receipt. PaidOnChain's published keys are used automatically; the signature is checked in your browser with Web Crypto.</p>
<form class="f" id="rf" novalidate>
<div class="field">
<div class="field-head"><label for="r-receipt">Receipt JSON</label><button class="btn sm" type="button" id="r-upload">Upload .json</button><input type="file" id="r-file" accept=".json,application/json" hidden></div>
<div class="drop" id="r-drop"><textarea id="r-receipt" spellcheck="false" aria-describedby="r-drop-hint" placeholder='Paste a receipt, or drop a receipt .json file here: {"v":1,"alg":"EdDSA","kid":"…","payload":{…},"sig":"…"}'></textarea><div class="drop-cue" aria-hidden="true">Drop the receipt .json file</div></div>
<p class="field-hint" id="r-drop-hint">Downloaded a receipt? Drop the file here or use Upload .json. It's read in your browser and checked straight away.</p>
</div>
<div class="acts"><button class="btn primary" type="submit">Check receipt</button><button class="btn" type="button" id="r-demo">Generate a demo receipt</button><button class="btn" type="button" id="r-tamper">Tamper with order_id</button></div>
<details class="more" id="r-more"><summary>Custom key &amp; options <small class="more-set" id="r-more-set"></small></summary>
<p class="pg-note">Leave the key empty to use PaidOnChain's published keys (<a href="/.well-known/paidonchain-keys.json"><code>/.well-known/paidonchain-keys.json</code></a>). Paste a JWK or JWKS to check a receipt from another issuer, or to work fully offline.</p>
<label><span>Public key: JWK or JWKS</span><textarea id="r-key" class="short" spellcheck="false" placeholder='{"keys":[{"kty":"OKP","crv":"Ed25519","x":"…","kid":"…"}]}'></textarea></label>
<div class="acts"><button class="btn sm" type="button" id="r-keys">Load published keys</button></div>
<label><span>Expected order_id <small>(optional)</small></span><input id="r-order" autocomplete="off"></label>
</details>
</form>
<p class="demo" id="r-demo-note" hidden>Demo: this receipt and key were generated just now in your browser with a throwaway key. They are not issued by PaidOnChain.</p>
<div class="out" aria-live="polite"><div class="bar"><span class="dot" id="r-dot"></span><span id="r-status">No result yet</span></div><pre id="r-out"></pre></div>
</section>
</div>

<section class="panel audit" id="audit" aria-labelledby="a-h">
<h2 id="a-h"><span class="num">3</span>Verify a receipt chain or monthly statement</h2>
<p class="hint">Every hosted receipt (version 2) points at the one before it, and each month gets a signed statement with a Merkle root over its receipts. Paste or drop a statement, receipts, or both: signatures, order, completeness and the root are checked in your browser. Nothing is uploaded.</p>
<form class="f" id="af" novalidate>
<div class="field">
<div class="field-head"><label for="a-input">Statement and/or receipts</label><button class="btn sm" type="button" id="a-upload">Upload file</button><input type="file" id="a-file" accept=".json,.jsonl,.ndjson,.txt,application/json" hidden></div>
<div class="drop" id="a-drop"><textarea id="a-input" spellcheck="false" aria-describedby="a-drop-hint" placeholder='GET /v1/statements/2026-12?receipts=1 response, a statement, GET /v1/journal output, a JSON array of receipts, or one receipt per line'></textarea><div class="drop-cue" aria-hidden="true">Drop the statement or receipts file</div></div>
<p class="field-hint" id="a-drop-hint">Download <code>GET /v1/statements/YYYY-MM?receipts=1</code> with your API key and drop the file here. Up to 5,000 receipts.</p>
</div>
<div class="acts"><button class="btn primary" type="submit">Verify</button><button class="btn" type="button" id="a-demo">Generate a demo month</button><button class="btn" type="button" id="a-tamper">Tamper with one amount</button></div>
<details class="more" id="a-more"><summary>Custom key <small class="more-set" id="a-more-set"></small></summary>
<p class="pg-note">Leave it empty to use PaidOnChain's published keys. Paste a JWK or JWKS to check documents from another issuer, or fully offline.</p>
<label><span>Public key: JWK or JWKS</span><textarea id="a-key" class="short" spellcheck="false" placeholder='{"keys":[{"kty":"OKP","crv":"Ed25519","x":"…","kid":"…"}]}'></textarea></label>
</details>
</form>
<p class="demo" id="a-demo-note" hidden>Demo: these receipts, the statement and the key were generated just now in your browser with a throwaway key. They are not issued by PaidOnChain.</p>
<div class="out" aria-live="polite"><div class="bar"><span class="dot" id="a-dot"></span><span id="a-status">No result yet</span></div>
<ol class="chainstrip" id="a-chain" aria-label="Receipts in order" hidden></ol>
<pre id="a-out"></pre></div>
</section>

<div class="callout"><strong>Good to know</strong><p>Public RPCs are rate-limited. If you see an <code>RPC_*</code> error, wait a moment and try again. Demo data is a real, recent USDC transfer picked from the chain; it's not a payment to PaidOnChain. In production, run verification on your server and follow the <a href="/docs/idempotent-order-fulfillment">idempotent fulfillment</a> pattern.</p></div>
</div>
<script type="module" src="${ASSETS.playground}"></script>`;
}
