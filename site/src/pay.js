// Hosted checkout page: shows the merchant's address, amount, QR and wallet link; detects the payment
// on EVM chains and Tron (exact unique amount), or takes a pasted transaction id; then follows the
// server-side confirmation. Funds go straight to the merchant: this page never holds or routes them.
import qrcode from "qrcode-generator";
const $ = id => document.getElementById(id);
const id = location.pathname.split("/")[2];
const TOPIC = "0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef";
let co = null, sel = 0, RPCS = {}, detectTimer = null, pollTimer = null, startedAt = Date.now();

function el(tag, attrs = {}, ...kids) {
  const e = document.createElementNS(tag === "svg" || tag === "rect" || tag === "path" ? "http://www.w3.org/2000/svg" : "http://www.w3.org/1999/xhtml", tag);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
  for (const k of kids) e.append(k);
  return e;
}
function qrSvg(text) {
  const q = qrcode(0, "M"); q.addData(text); q.make();
  const n = q.getModuleCount(), m = 4, size = n + m * 2;
  let d = "";
  for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) if (q.isDark(r, c)) d += `M${c + m} ${r + m}h1v1h-1z`;
  const svg = el("svg", { viewBox: `0 0 ${size} ${size}`, role: "img", "aria-label": "QR code for this payment", class: "qr", "shape-rendering": "crispEdges" });
  svg.append(el("rect", { width: size, height: size, fill: "#fff" }), el("path", { d, fill: "#000" }));
  return svg;
}
function setStatus(kind, text) { $("p-dot").className = "dot " + kind; $("p-status").textContent = text; }
function copy(btn, text) {
  const done = () => { const t = btn.textContent; btn.textContent = "Copied"; setTimeout(() => (btn.textContent = t), 1500); };
  if (navigator.clipboard && window.isSecureContext) navigator.clipboard.writeText(text).then(done, () => fallback(text, done)); else fallback(text, done);
}
function fallback(text, done) { const t = document.createElement("textarea"); t.value = text; t.setAttribute("readonly", ""); t.className = "sr"; document.body.append(t); t.select(); try { document.execCommand("copy"); done(); } catch {} t.remove(); }

async function load() {
  const r = await fetch(`/pay/${id}/data`, { cache: "no-store" });
  const j = await r.json().catch(() => ({}));
  if (!r.ok || !j.checkout) { $("p-main").hidden = true; $("p-missing").hidden = false; return null; }
  return j.checkout;
}

function render() {
  $("p-title").textContent = co.title;
  $("p-desc").textContent = co.description || "";
  $("p-desc").hidden = !co.description;
  const tabs = $("p-options"); tabs.textContent = "";
  co.options.forEach((o, i) => {
    const b = el("button", { type: "button", "aria-pressed": String(i === sel) }, `${o.token} · ${o.chain_name}`);
    b.addEventListener("click", () => { sel = i; render(); restartDetect(); });
    tabs.append(b);
  });
  tabs.hidden = co.options.length < 2;
  const o = co.options[sel];
  $("p-amount").textContent = `${o.amount} ${o.token}`;
  $("p-network").textContent = o.chain_name;
  $("p-to").textContent = o.to;
  const qr = $("p-qr"); qr.textContent = ""; qr.append(qrSvg(o.payment_uri || o.to));
  $("p-wallet").hidden = !o.payment_uri; if (o.payment_uri) $("p-wallet").setAttribute("href", o.payment_uri);
  $("p-exact").hidden = !o.auto_detect;
  $("p-manual-note").textContent = o.auto_detect ? "Paid already and nothing happens? Paste the transaction id." : `On ${o.chain_name}, paste the transaction id after paying.`;
  if (co.cancel_url) { $("p-cancel").hidden = false; $("p-cancel").setAttribute("href", co.cancel_url); }
  state();
}

function state() {
  const s = co.status;
  $("p-pay").hidden = s !== "open";
  $("p-done").hidden = s !== "paid";
  if (s === "open") setStatus("wait", co.last_error ? `Not accepted (${co.last_error.replace(/_/g, " ").toLowerCase()}). Check the amount and network, then try again.` : co.options[sel].auto_detect ? "Waiting for your payment…" : "Waiting for your transaction id…");
  if (s === "pending") setStatus("wait", "Payment found. Waiting for confirmations…");
  if (s === "paid") {
    setStatus("ok", "Paid. Thank you!");
    $("p-receipt").setAttribute("href", co.receipt_url);
    $("p-explorer").setAttribute("href", (co.options.find(o => o.chain === co.chain)?.explorer || "") + co.tx);
    if (co.success_url) { $("p-continue").hidden = false; $("p-continue").setAttribute("href", co.success_url); }
    stopDetect();
  }
  if (s === "expired" || s === "cancelled") { setStatus("bad", s === "expired" ? "This checkout has expired." : "This checkout was cancelled."); stopDetect(); $("p-pay").hidden = true; }
}

function tick() {
  const left = Date.parse(co.expires_at) - Date.now();
  if (co.status !== "open" && co.status !== "pending") { $("p-timer").textContent = ""; return; }
  if (left <= 0) { $("p-timer").textContent = "Expired"; return; }
  const h = Math.floor(left / 3600e3), m = Math.floor(left / 60e3) % 60, s = Math.floor(left / 1e3) % 60;
  $("p-timer").textContent = `Expires in ${h ? h + "h " : ""}${String(m).padStart(h ? 2 : 1, "0")}:${String(s).padStart(2, "0")}`;
}

async function submit(tx, option = sel) {
  $("p-submit").disabled = true;
  try {
    const r = await fetch(`/pay/${id}/submit`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ option, tx: tx.trim() }) });
    const j = await r.json();
    if (j.checkout) { co = { ...co, ...j.checkout }; state(); poll(); }
    else setStatus("bad", j.error || "Could not submit the transaction.");
  } catch { setStatus("bad", "Network error. Try again."); }
  finally { $("p-submit").disabled = false; }
}

function poll() {
  clearTimeout(pollTimer);
  if (co.status !== "pending") return;
  pollTimer = setTimeout(async () => { const c = await load().catch(() => null); if (c) { co = c; state(); } poll(); }, 5000);
}

// ---- auto-detection: exact unique amount to the merchant's address, since this page opened ----
async function rpc(url, method, params) {
  const r = await fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }) });
  const j = await r.json(); if (j.error) throw new Error(j.error.message); return j.result;
}
const units = (amount, dec) => { const [i, f = ""] = String(amount).split("."); return BigInt(i + f.padEnd(dec, "0").slice(0, dec)); };
const evmFrom = {};
async function detectEvm(o) {
  for (const url of RPCS[o.chain] || []) {
    try {
      const head = parseInt(await rpc(url, "eth_blockNumber", []), 16);
      const from = evmFrom[o.chain] ?? Math.max(head - 200, 0);
      const logs = await rpc(url, "eth_getLogs", [{ address: o.token_address, topics: [TOPIC, null, "0x" + o.to.toLowerCase().slice(2).padStart(64, "0")], fromBlock: "0x" + from.toString(16), toBlock: "0x" + head.toString(16) }]);
      evmFrom[o.chain] = Math.max(head - 3, from);
      const want = units(o.amount, o.decimals);
      const hit = logs.find(l => BigInt(l.data) === want);
      return hit ? hit.transactionHash : null;
    } catch { /* next RPC */ }
  }
  return null;
}
async function detectTron(o) {
  for (const base of RPCS[o.chain] || []) {
    try {
      const j = await (await fetch(`${base}/v1/accounts/${o.to}/transactions/trc20?only_to=true&limit=20&contract_address=${o.token_address}&min_timestamp=${startedAt - 600e3}`)).json();
      const want = units(o.amount, o.decimals).toString();
      const hit = (j.data || []).find(t => t.value === want && t.to === o.to);
      return hit ? hit.transaction_id : null;
    } catch { /* next */ }
  }
  return null;
}
function stopDetect() { clearTimeout(detectTimer); detectTimer = null; }
function restartDetect() { stopDetect(); detect(); }
async function detect() {
  const o = co && co.options[sel];
  if (!o || !o.auto_detect || co.status !== "open" || Date.now() > Date.parse(co.expires_at)) return;
  if (!document.hidden) {
    const tx = o.family === "tron" ? await detectTron(o) : await detectEvm(o);
    if (tx && co.status === "open") { $("p-tx").value = tx; await submit(tx); }
  }
  if (co.status === "open") detectTimer = setTimeout(detect, 8000);
}

(async () => {
  co = await load();
  if (!co) return;
  // public RPC endpoints come from the library registry served by this site
  const reg = await import("/lib/registry.js").then(m => m.REGISTRY).catch(() => ({}));
  RPCS = Object.fromEntries(Object.entries(reg).map(([k, c]) => [k, c.rpcs]));
  $("p-main").hidden = false;
  render(); tick(); setInterval(tick, 1000);
  $("p-copy-to").addEventListener("click", e => copy(e.currentTarget, co.options[sel].to));
  $("p-copy-amount").addEventListener("click", e => copy(e.currentTarget, co.options[sel].amount));
  $("p-form").addEventListener("submit", e => { e.preventDefault(); if ($("p-tx").value.trim()) submit($("p-tx").value); });
  document.addEventListener("visibilitychange", () => { if (!document.hidden && co.status === "open") restartDetect(); });
  poll(); detect();
})();
