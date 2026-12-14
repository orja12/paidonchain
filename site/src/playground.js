// Playground: in-browser verification (public RPCs) and the offline receipt verifier.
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
