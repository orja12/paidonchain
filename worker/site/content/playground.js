// Playground: (1) verify a payment in the browser via public RPCs using the served library,
// optionally through the hosted API with your key; (2) offline receipt verifier (Web Crypto only).
import { HOME_CSS } from "./pages.js";

const CSS = `
.pg{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr);gap:20px;margin:22px 0 40px}
@media (max-width:900px){.pg{grid-template-columns:minmax(0,1fr)}}
.panel{border:1px solid var(--line);border-radius:16px;background:var(--card);padding:20px}
.panel h2{margin:0 0 4px;font-size:20px}
.panel .hint{color:var(--mut);font-size:14px;margin:0 0 14px}
.f{display:grid;gap:12px}
.row2{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr);gap:12px}
@media (max-width:520px){.row2{grid-template-columns:minmax(0,1fr)}}
label{display:grid;gap:5px;font-size:13.5px;font-weight:600}
label small{font-weight:400;color:var(--mut)}
label code{font-size:12.5px}
input,select,textarea{font:14px ui-monospace,SFMono-Regular,Menlo,monospace;width:100%;padding:10px 12px;border:1px solid var(--line);border-radius:10px;background:var(--bg);color:var(--ink);min-height:44px}
textarea{min-height:140px;resize:vertical}
input:focus,select:focus,textarea:focus{outline:2px solid var(--focus);outline-offset:0;border-color:transparent}
.acts{display:flex;gap:8px;flex-wrap:wrap}
.out{margin-top:14px;border:1px solid var(--line);border-radius:12px;background:var(--code);min-height:64px}
.out .bar{display:flex;align-items:center;gap:8px;padding:8px 12px;border-bottom:1px solid var(--line);font-size:13px;font-weight:600}
.out pre{margin:0;padding:12px 14px;font-size:12.5px;overflow-x:auto;white-space:pre-wrap;word-break:break-all;color:var(--code-ink)}
.dot{width:9px;height:9px;border-radius:50%;background:var(--mut);flex:none}
.dot.ok{background:#1aa36b}.dot.bad{background:#d9534f}.dot.wait{background:#e0a100}
.demo{font-size:12.5px;color:var(--warn);background:var(--warn-bg);border-radius:8px;padding:8px 10px;margin:0 0 12px}
fieldset{border:1px solid var(--line);border-radius:12px;padding:10px 12px 12px;margin:0}
legend{font-size:13px;font-weight:600;padding:0 6px}
`;

export function playground() {
  return `<style>${HOME_CSS}${CSS}</style><div class="wrap" style="padding:36px 20px 60px">
<h1 style="font-size:clamp(30px,4.4vw,44px);letter-spacing:-.025em;margin:0 0 8px">Playground</h1>
<p class="lead" style="max-width:52em">Verify a real USDC transfer, then check a signed receipt, all in your browser. The verifier runs the same open-source library from public RPC endpoints, so no API key is needed. The receipt verifier works offline with Web Crypto.</p>

<div class="pg">
<section class="panel" aria-labelledby="v-h">
<h2 id="v-h">1 · Verify a payment</h2>
<p class="hint">Paste a transaction hash, or load a recent real transfer as demo data.</p>
<form class="f" id="vf" novalidate>
<div class="row2">
<label>Chain<select name="chain" id="v-chain"><option value="base">Base</option><option value="arbitrum">Arbitrum One</option></select></label>
<label>Min confirmations<input name="minc" id="v-minc" type="number" min="1" max="64" value="3" inputmode="numeric"></label>
</div>
<label>Transaction hash<input name="tx" id="v-tx" placeholder="0x… (66 characters)" autocomplete="off" spellcheck="false"></label>
<label><span>Recipient address (<code>to</code>)</span><input name="to" id="v-to" placeholder="0x… your receiving address" autocomplete="off" spellcheck="false"></label>
<div class="row2">
<label>Minimum amount (USDC)<input name="min" id="v-min" placeholder="19.5" inputmode="decimal" autocomplete="off"></label>
<label>Finality<select name="fin" id="v-fin"><option value="latest">latest (confirmations only)</option><option value="safe">safe</option><option value="finalized">finalized</option></select></label>
</div>
<fieldset><legend>Optional: use the hosted API</legend>
<div class="row2">
<label><span>API key <small>(stays in this page)</small></span><input id="v-key" type="password" placeholder="poc_…" autocomplete="off"></label>
<label><span>order_id <small>(returns a receipt)</small></span><input id="v-order" placeholder="demo-1042" autocomplete="off"></label>
</div></fieldset>
<div class="acts"><button class="btn primary" type="submit" id="v-go">Verify</button><button class="btn" type="button" id="v-demo">Load a recent real transfer (demo)</button></div>
</form>
<div class="out" aria-live="polite"><div class="bar"><span class="dot" id="v-dot"></span><span id="v-status">No result yet</span></div><pre id="v-out"></pre></div>
</section>

<section class="panel" id="receipt" aria-labelledby="r-h">
<h2 id="r-h">2 · Verify a signed receipt</h2>
<p class="hint">Paste a receipt and the issuer's public key (JWK or JWKS). Checked locally with Web Crypto; nothing is sent anywhere.</p>
<form class="f" id="rf" novalidate>
<label>Receipt JSON<textarea id="r-receipt" spellcheck="false" placeholder='{"v":1,"alg":"EdDSA","kid":"…","payload":{…},"sig":"…"}'></textarea></label>
<label>Public key: JWK or JWKS<textarea id="r-key" spellcheck="false" style="min-height:90px" placeholder='{"keys":[{"kty":"OKP","crv":"Ed25519","x":"…","kid":"…"}]}'></textarea></label>
<label><span>Expected order_id <small>(optional)</small></span><input id="r-order" autocomplete="off"></label>
<div class="acts"><button class="btn primary" type="submit">Check receipt</button><button class="btn" type="button" id="r-keys">Load published keys</button><button class="btn" type="button" id="r-demo">Generate a demo receipt</button><button class="btn" type="button" id="r-tamper">Tamper with order_id</button></div>
</form>
<p class="demo" id="r-demo-note" hidden>Demo: this receipt and key were generated just now in your browser with a throwaway key. They are not issued by PaidOnChain.</p>
<div class="out" aria-live="polite"><div class="bar"><span class="dot" id="r-dot"></span><span id="r-status">No result yet</span></div><pre id="r-out"></pre></div>
</section>
</div>

<div class="callout"><strong>Good to know</strong><p>Public RPCs are rate-limited. If you see an <code>RPC_*</code> error, wait a moment and try again. Demo data is a real, recent USDC transfer picked from the chain; it's not a payment to PaidOnChain. In production, run verification on your server and follow the <a href="/docs/idempotent-order-fulfillment">idempotent fulfillment</a> pattern.</p></div>
</div>
<script type="module">
import { verifyPayment, checkVerifyReceipt, signReceipt, publicJwkFrom, CHAINS, TRANSFER_TOPIC, fromUnits, PaidOnChainError } from "/lib/paidonchain.js";
const $ = id => document.getElementById(id);
const show = (p, kind, msg, data) => { $(p + "-dot").className = "dot " + kind; $(p + "-status").textContent = msg; $(p + "-out").textContent = data === undefined ? "" : JSON.stringify(data, null, 2); };

$("vf").addEventListener("submit", async e => {
  e.preventDefault();
  const chain = $("v-chain").value, tx = $("v-tx").value.trim(), to = $("v-to").value.trim(), minAmount = $("v-min").value.trim();
  const minConfirmations = parseInt($("v-minc").value, 10) || 3, finality = $("v-fin").value;
  const key = $("v-key").value.trim(), order = $("v-order").value.trim();
  $("v-go").disabled = true; show("v", "wait", "Checking…");
  try {
    if (key) {
      const body = { chain, tx, to, min_amount: minAmount, min_confirmations: minConfirmations, finality };
      if (order) body.order_id = order;
      const res = await fetch("/v1/verify", { method: "POST", headers: { authorization: "Bearer " + key, "content-type": "application/json" }, body: JSON.stringify(body) });
      const j = await res.json();
      show("v", j.ok ? "ok" : "bad", j.ok ? "Paid (hosted API)" : (j.code || "Error") + " (HTTP " + res.status + ")", j);
      if (j.receipt) { $("r-receipt").value = JSON.stringify(j.receipt, null, 2); $("r-order").value = order; $("r-demo-note").hidden = true; }
    } else {
      const r = await verifyPayment({ chain, tx, to, minAmount, minConfirmations, finality });
      show("v", r.ok ? "ok" : "bad", r.ok ? "Paid: " + r.paid + " USDC, " + r.confirmations + " confirmations" : r.code + ": " + (r.reason || ""), r);
    }
  } catch (err) {
    show("v", "bad", (err && err.code) || "Error", { code: err && err.code, message: String(err && err.message || err) });
  } finally { $("v-go").disabled = false; }
});

async function rpc(url, method, params) {
  const r = await fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }) });
  const j = await r.json(); if (j.error) throw new Error(j.error.message); return j.result;
}
$("v-demo").addEventListener("click", async () => {
  const c = CHAINS[$("v-chain").value]; show("v", "wait", "Looking for a recent USDC transfer…");
  let lastErr;
  for (const url of c.rpcs) {
    try {
      const head = parseInt(await rpc(url, "eth_blockNumber", []), 16);
      const from = "0x" + (head - 30).toString(16), toB = "0x" + (head - 10).toString(16);
      const logs = await rpc(url, "eth_getLogs", [{ address: c.usdc, topics: [TRANSFER_TOPIC], fromBlock: from, toBlock: toB }]);
      const l = logs.find(x => x.topics.length === 3 && BigInt(x.data) >= 1000n);
      if (!l) throw new Error("no transfer in range");
      $("v-tx").value = l.transactionHash; $("v-to").value = "0x" + l.topics[2].slice(26);
      $("v-min").value = fromUnits(BigInt(l.data), 6);
      show("v", "", "Demo data loaded: a real transfer from block " + parseInt(l.blockNumber, 16) + ". Press Verify.");
      return;
    } catch (e) { lastErr = e; }
  }
  show("v", "bad", "Couldn't load demo data", { message: String(lastErr && lastErr.message) });
});

function parseKeys(text) {
  const k = JSON.parse(text);
  return Array.isArray(k) || k.keys ? { keys: k } : { publicKey: k };
}
$("rf").addEventListener("submit", async e => {
  e.preventDefault();
  let receipt, keyOpt;
  try { receipt = JSON.parse($("r-receipt").value); } catch { return show("r", "bad", "Receipt is not valid JSON"); }
  try { keyOpt = parseKeys($("r-key").value); } catch { return show("r", "bad", "Public key is not valid JSON"); }
  const orderId = $("r-order").value.trim();
  const res = await checkVerifyReceipt(receipt, { ...keyOpt, ...(orderId ? { orderId } : {}) });
  show("r", res.valid ? "ok" : "bad", res.valid ? "Valid signature" + (orderId ? " and order_id matches" : "") + (res.payload.ok ? ": payment verified" : ": signed, but the check returned " + res.payload.code) : "Invalid: " + res.reason, res);
});
$("r-keys").addEventListener("click", async () => {
  try {
    const j = await (await fetch("/.well-known/paidonchain-keys.json")).json();
    $("r-key").value = JSON.stringify(j, null, 2);
    show("r", j.keys && j.keys.length ? "" : "bad", j.keys && j.keys.length ? "Loaded " + j.keys.length + " published key(s)" : "No published keys yet: hosted signing is not enabled", j);
  } catch (err) { show("r", "bad", "Couldn't load keys", { message: String(err.message) }); }
});
$("r-demo").addEventListener("click", async () => {
  try {
    const kp = await crypto.subtle.generateKey({ name: "Ed25519" }, true, ["sign", "verify"]);
    const priv = await crypto.subtle.exportKey("jwk", kp.privateKey);
    const kid = "demo-" + Math.random().toString(36).slice(2, 8);
    const payload = { iss: "demo (browser)", chain: "base", tx: "0x" + "ab".repeat(32), to: "0x" + "22".repeat(20), min_amount: "19", order_id: "demo-1042", ok: true, code: null, paid: "19", confirmations: 12, block_number: 23000000, checked_at: new Date().toISOString() };
    const receipt = await signReceipt({ payload, key: priv, kid });
    $("r-receipt").value = JSON.stringify(receipt, null, 2);
    $("r-key").value = JSON.stringify({ keys: [publicJwkFrom(priv, kid)] }, null, 2);
    $("r-order").value = "demo-1042"; $("r-demo-note").hidden = false;
    show("r", "", "Demo receipt generated. Press “Check receipt”, then try “Tamper with order_id”.");
  } catch (err) { show("r", "bad", "This browser doesn't support Ed25519 in Web Crypto", { message: String(err.message) }); }
});
$("r-tamper").addEventListener("click", () => {
  try { const r = JSON.parse($("r-receipt").value); r.payload.order_id = String(r.payload.order_id) + "-x"; $("r-receipt").value = JSON.stringify(r, null, 2); show("r", "", "order_id changed inside the receipt. Press “Check receipt”."); }
  catch { show("r", "bad", "Paste or generate a receipt first"); }
});
</script>`;
}
