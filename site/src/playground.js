// Playground: in-browser verification on any registry chain (public RPCs), optional hosted API, offline receipt verifier.
import { verifyPayment, checkVerifyReceipt, signReceipt, publicJwkFrom, REGISTRY, TRANSFER_TOPIC, fromUnits, tronHexToAddress, checkStatement, verifyReceiptChain, receiptHash, merkleRoot, signStatement } from "/lib/paidonchain.js";
import { extractAudit, runAudit, demoAudit, MAX_AUDIT_BYTES } from "./audit.js";
import { parseTxInput } from "./txlink.js";
import { extractReceipt, parsePlaygroundParams, shareQuery, withoutSecrets, MAX_RECEIPT_BYTES } from "./pgshare.js";
const $ = id => document.getElementById(id);
// Chains the playground offers: every registry chain except those that need a payment proof (Monero).
const PG_CHAINS = Object.fromEntries(Object.entries(REGISTRY).filter(([, c]) => !c.proof));
const show = (p, kind, msg, data) => { $(p + "-dot").className = "dot " + kind; $(p + "-status").textContent = msg; $(p + "-out").textContent = data === undefined ? "" : JSON.stringify(data, null, 2); };

const PLACE = { evm: ["0x… (66 characters)", "0x… your receiving address"], solana: ["transaction signature (base58)", "your wallet address (owner, not the token account)"], tron: ["64-character txid", "T… your Tron address"], bitcoin: ["64-character txid", "bc1… / 1… / 3… your address"] };
function tokenList(c) {
  const t = Object.entries(c.tokens || {}).map(([sym, x]) => ({ sym, label: sym + (x.kind === "bridged" ? " (bridged)" : ""), dec: x.decimals }));
  if (c.native) t.push({ sym: "native", label: c.native.symbol + " (native coin)", dec: c.native.decimals });
  return t;
}
function syncChain() {
  const k = $("v-chain").value, c = REGISTRY[k], sel = $("v-token"), prev = sel.value;
  sel.textContent = "";
  for (const t of tokenList(c)) { const o = document.createElement("option"); o.value = t.sym; o.textContent = t.label; sel.append(o); }
  const want = [prev, c.defaultToken, "USDC", "USDT"].find(x => x && [...sel.options].some(o => o.value === x));
  if (want) sel.value = want;
  const ph = PLACE[c.family]; $("v-tx").placeholder = ph[0]; $("v-to").placeholder = ph[1];
  $("v-minc-h").textContent = "(default " + c.confirmations + ")";
  $("v-fin").options[1].disabled = c.family !== "evm";
}
$("v-chain").addEventListener("change", () => { syncChain(); hint(""); refreshSets(); }); syncChain();

// Inline hint under the transaction field
function hint(msg, kind = "") { const h = $("v-tx-hint"); h.textContent = msg; h.className = "field-hint" + (kind ? " " + kind : ""); h.hidden = !msg; }

// Smart paste: a block explorer link becomes a clean hash and selects the matching chain
function readTxField() {
  const r = parseTxInput($("v-tx").value, PG_CHAINS);
  if (r.kind === "link") {
    $("v-tx").value = r.tx;
    if ($("v-chain").value !== r.chain) { $("v-chain").value = r.chain; syncChain(); refreshSets(); }
    hint(`Detected ${REGISTRY[r.chain].name} from ${r.explorer} link`, "ok");
  } else if (r.kind === "error") hint(r.message, "bad");
  else if (r.kind === "empty") hint("");
  return r;
}
$("v-tx").addEventListener("input", e => {
  // act at once on a paste or drop; while typing, wait until the field looks like a finished link
  const t = e.inputType || "";
  if (t.startsWith("insertFromPaste") || t.startsWith("insertFromDrop") || t === "" || /\/(tx|transaction)\/\S{20,}$/.test($("v-tx").value)) readTxField();
  else if (!$("v-tx").value.trim()) hint("");
  else if ($("v-tx-hint").classList.contains("bad")) hint("");
});
$("v-tx").addEventListener("change", readTxField);

// Collapsed panels say when they hold settings that change the result
function refreshSets() {
  const c = REGISTRY[$("v-chain").value], adv = [];
  if ($("v-bridged").checked) adv.push("bridged tokens allowed");
  if ($("v-minc").value.trim() !== "") adv.push($("v-minc").value.trim() + " confirmations");
  if ($("v-fin").value !== "latest") adv.push($("v-fin").value);
  $("v-adv-set").textContent = adv.length ? "· " + adv.join(", ") : "";
  const api = [];
  if ($("v-key").value.trim()) api.push("on: Verify uses your key");
  if ($("v-order").value.trim()) api.push("order_id set");
  if ($("v-claim").checked) api.push("claim");
  $("v-api-set").textContent = api.length ? "· " + api.join(", ") : "";
  const r = [];
  if ($("r-key").value.trim()) r.push("custom key");
  if ($("r-order").value.trim()) r.push("order_id check");
  $("r-more-set").textContent = r.length ? "· " + r.join(", ") : "";
  return c;
}
for (const id of ["v-bridged", "v-minc", "v-fin", "v-key", "v-order", "v-claim", "r-key", "r-order"]) { $(id).addEventListener("input", refreshSets); $(id).addEventListener("change", refreshSets); }
function openPanel(id, focusId) {
  const d = $(id); d.open = true;
  if (focusId) { const el = $(focusId); el.focus({ preventScroll: false }); el.closest("label")?.classList.remove("pg-flash"); void el.offsetWidth; el.closest("label")?.classList.add("pg-flash"); }
}
refreshSets();

$("vf").addEventListener("submit", async e => {
  e.preventDefault();
  const parsed = readTxField();
  if (parsed.kind === "error") { $("v-tx").focus(); return show("v", "bad", "Check the transaction field", { message: parsed.message }); }
  const chain = $("v-chain").value, token = $("v-token").value, tx = $("v-tx").value.trim(), to = $("v-to").value.trim(), minAmount = $("v-min").value.trim();
  const mc = $("v-minc").value.trim(), minConfirmations = mc === "" ? undefined : parseInt(mc, 10), finality = $("v-fin").value;
  const allowBridged = $("v-bridged").checked, key = $("v-key").value.trim(), order = $("v-order").value.trim();
  const sym = token === "native" ? REGISTRY[chain].native.symbol : token;
  $("v-go").disabled = true; show("v", "wait", "Checking…"); lastReceipt = null; $("v-acts").hidden = true; $("v-handoff").hidden = true; $("v-share-note").textContent = "";
  try {
    if (key) {
      const body = { chain, token, tx, to, min_amount: minAmount, finality };
      if (minConfirmations !== undefined) body.min_confirmations = minConfirmations;
      if (allowBridged) body.allow_bridged = true;
      if (order) body.order_id = order;
      if ($("v-claim").checked) body.claim = true;
      const res = await fetch("/v1/verify", { method: "POST", headers: { authorization: "Bearer " + key, "content-type": "application/json" }, body: JSON.stringify(body) });
      const j = await res.json();
      show("v", j.ok ? "ok" : "bad", j.ok ? "Paid (hosted API" + (j.claim ? ", claim " + j.claim.status : "") + ")" : (j.code || "Error") + (j.code === "ALREADY_CLAIMED" ? " by order " + j.order_id : "") + " (HTTP " + res.status + ")", j);
      // the receipt stays here until the user hands it to Card 2 (nothing they pasted there is overwritten)
      // on ALREADY_CLAIMED the receipt is the original claim's, so it's checked against that order
      if (j.receipt) { lastReceipt = { receipt: j.receipt, order: j.code === "ALREADY_CLAIMED" ? (j.order_id || "") : order }; $("v-handoff").hidden = false; }
    } else {
      const r = await verifyPayment({ chain, token, tx, to, minAmount, minConfirmations, finality, allowBridged });
      show("v", r.ok ? "ok" : "bad", r.ok ? "Paid: " + r.paid + " " + sym + ", " + r.confirmations + " confirmations" : r.code + ": " + (r.reason || ""), r);
    }
  } catch (err) {
    const code = err && err.code;
    show("v", "bad", code === "BRIDGED_TOKEN" ? "BRIDGED_TOKEN: tick “Allow bridged/pegged tokens” under Advanced options to accept it" : code || "Error", { code, message: String(err && err.message || err) });
    if (code === "BRIDGED_TOKEN") openPanel("v-adv", "v-bridged");
  } finally { $("v-go").disabled = false; $("v-acts").hidden = false; }
});

// --- One-click handoff: hosted receipt -> Card 2, checked straight away
let lastReceipt = null, demoKey = "";
const reduceMotion = () => matchMedia("(prefers-reduced-motion: reduce)").matches;
$("v-handoff").addEventListener("click", () => {
  if (!lastReceipt) return;
  $("r-receipt").value = JSON.stringify(lastReceipt.receipt, null, 2);
  $("r-order").value = lastReceipt.order || "";
  // receipts from this API are signed with its published keys, so a leftover key would only get in the way
  let note = "";
  if ($("r-key").value.trim()) { note = $("r-key").value === demoKey ? "Removed the demo key." : "Cleared your custom key: receipts from this API are signed with its published keys."; $("r-key").value = ""; }
  $("r-demo-note").hidden = true; refreshSets();
  $("receipt").scrollIntoView({ behavior: reduceMotion() ? "auto" : "smooth", block: "start" });
  $("r-receipt").focus({ preventScroll: true });
  checkReceipt(note);
});

// --- Shareable link to this check: chain, token, tx, to, amount and advanced options; never the API key, order_id or claim
$("v-share").addEventListener("click", async () => {
  const url = location.origin + location.pathname + "?" + shareQuery({ chain: $("v-chain").value, token: $("v-token").value, tx: $("v-tx").value.trim(), to: $("v-to").value.trim(), min: $("v-min").value.trim(), bridged: $("v-bridged").checked, confirmations: $("v-minc").value.trim(), finality: $("v-fin").value });
  try { await navigator.clipboard.writeText(url); $("v-share-note").textContent = "Link copied. It never includes your API key."; }
  catch { $("v-share-note").textContent = "Copy this link: " + url; }
});

async function rpc(url, method, params) {
  const r = await fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }) });
  const j = await r.json(); if (j.error) throw new Error(j.error.message); return j.result;
}
async function get(url) { const r = await fetch(url); if (!r.ok) throw new Error("HTTP " + r.status); return r.headers.get("content-type")?.includes("json") ? r.json() : r.text(); }

// Each finder returns { tx, to, amount, where } for a real, already-confirmed transfer.
const FIND = {
  async evm(url, c, token) {
    const head = parseInt(await rpc(url, "eth_blockNumber", []), 16), back = c.confirmations + 2;
    if (token === "native") {
      for (let h = head - back; h > head - back - 6; h--) {
        const b = await rpc(url, "eth_getBlockByNumber", ["0x" + h.toString(16), true]);
        const t = (b.transactions || []).find(x => x.to && x.input === "0x" && BigInt(x.value) > 10n ** 12n);
        if (t) return { tx: t.hash, to: t.to, amount: fromUnits(BigInt(t.value), c.native.decimals), where: "block " + h };
      }
      throw new Error("no plain native transfer in recent blocks");
    }
    const tk = c.tokens[token];
    for (const span of [20, 400]) {
      const logs = await rpc(url, "eth_getLogs", [{ address: tk.address, topics: [TRANSFER_TOPIC], fromBlock: "0x" + (head - back - span).toString(16), toBlock: "0x" + (head - back).toString(16) }]);
      const l = logs.reverse().find(x => x.topics.length === 3 && BigInt(x.data) >= 10n ** BigInt(Math.max(0, tk.decimals - 3)));
      if (l) return { tx: l.transactionHash, to: "0x" + l.topics[2].slice(26), amount: fromUnits(BigInt(l.data), tk.decimals), where: "block " + parseInt(l.blockNumber, 16) };
    }
    throw new Error("no transfer in range");
  },
  async solana(url, c, token) {
    if (token === "native") throw new Error("native SOL demo is not available; paste a signature instead");
    const mint = c.tokens[token].address;
    const sigs = await rpc(url, "getSignaturesForAddress", [mint, { limit: 25, commitment: "finalized" }]);
    for (const s of sigs.filter(x => !x.err).slice(0, 12)) {
      const t = await rpc(url, "getTransaction", [s.signature, { encoding: "jsonParsed", maxSupportedTransactionVersion: 1, commitment: "finalized" }]);
      if (!t || t.meta?.err) continue;
      const pre = t.meta.preTokenBalances || [], post = t.meta.postTokenBalances || [];
      for (const p of post.filter(x => x.mint === mint)) {
        const before = pre.find(x => x.accountIndex === p.accountIndex && x.mint === mint);
        const d = BigInt(p.uiTokenAmount.amount) - BigInt(before ? before.uiTokenAmount.amount : "0");
        if (d >= 10000n && p.owner) return { tx: s.signature, to: p.owner, amount: fromUnits(d, p.uiTokenAmount.decimals), where: "slot " + t.slot };
      }
    }
    throw new Error("no incoming transfer in the latest transactions");
  },
  async tron(base, c, token) {
    if (token === "native") throw new Error("native TRX demo is not available; paste a txid instead");
    const j = await get(base + "/v1/contracts/" + c.tokens[token].address + "/events?event_name=Transfer&only_confirmed=true&limit=20");
    const ev = (j.data || []).find(e => e.result && BigInt(e.result.value || 0) >= 10000n);
    if (!ev) throw new Error("no confirmed transfer returned");
    return { tx: ev.transaction_id, to: await tronHexToAddress(ev.result.to), amount: fromUnits(BigInt(ev.result.value), c.tokens[token].decimals), where: "block " + ev.block_number };
  },
  async bitcoin(base, c) {
    const tip = parseInt(await get(base + "/blocks/tip/height"), 10), h = tip - c.confirmations - 1;
    const hash = String(await get(base + "/block-height/" + h)).trim();
    const txs = await get(base + "/block/" + hash + "/txs");
    for (const t of txs.slice(1)) {
      const o = t.vout.find(v => v.scriptpubkey_address && v.value >= 10000);
      if (o) return { tx: t.txid, to: o.scriptpubkey_address, amount: fromUnits(BigInt(o.value), 8), where: "block " + h };
    }
    throw new Error("no suitable output in block");
  },
};

$("v-demo").addEventListener("click", async () => {
  const k = $("v-chain").value, c = REGISTRY[k], token = $("v-token").value;
  show("v", "wait", "Looking for a recent real transfer on " + c.name + "…");
  let lastErr;
  for (const url of c.rpcs) {
    try {
      const f = await FIND[c.family](url, c, token);
      $("v-tx").value = f.tx; $("v-to").value = f.to; $("v-min").value = f.amount;
      if (c.tokens?.[token]?.kind === "bridged") { $("v-bridged").checked = true; $("v-adv").open = true; }
      hint(""); refreshSets();
      show("v", "", "Demo data loaded: a real transfer from " + f.where + ". Press Verify.");
      return;
    } catch (e) { lastErr = e; }
  }
  show("v", "bad", "Couldn't load demo data", { message: String(lastErr && lastErr.message) });
});

function parseKeys(text) {
  const k = JSON.parse(text);
  return Array.isArray(k) || k.keys ? { keys: k } : { publicKey: k };
}
$("rf").addEventListener("submit", e => { e.preventDefault(); checkReceipt(""); });
async function checkReceipt(note) {
  const pre = note ? note + " " : "";
  let receipt, keyOpt;
  try { receipt = JSON.parse($("r-receipt").value); } catch { return show("r", "bad", pre + "Receipt is not valid JSON"); }
  // An empty key field means: use PaidOnChain's published keys. A pasted JWK/JWKS is used as is (works offline).
  let source;
  if ($("r-key").value.trim()) {
    try { keyOpt = parseKeys($("r-key").value); } catch { openPanel("r-more", "r-key"); return show("r", "bad", "Public key is not valid JSON"); }
    source = "your key";
  } else {
    show("r", "wait", "Fetching PaidOnChain's published keys…");
    let j;
    try { const res = await fetch("/.well-known/paidonchain-keys.json"); if (!res.ok) throw new Error("HTTP " + res.status); j = await res.json(); }
    catch (err) { return show("r", "bad", "Couldn't load PaidOnChain's published keys. Paste a key under Custom key & options to check offline.", { message: String(err.message) }); }
    if (!j.keys || !j.keys.length) return show("r", "bad", "No published keys on this deployment: hosted signing isn't enabled. Paste the issuer's key under Custom key & options.", j);
    keyOpt = { keys: j };
    source = "PaidOnChain's published keys";
  }
  const orderId = $("r-order").value.trim();
  const res = await checkVerifyReceipt(receipt, { ...keyOpt, ...(orderId ? { orderId } : {}) });
  let msg = res.valid ? "Valid signature" + (orderId ? " and order_id matches" : "") + (res.payload.ok ? ": payment verified" : ": signed, but the check returned " + res.payload.code) : "Invalid: " + res.reason;
  msg += " (checked with " + source + ")";
  if (!res.valid && /KEY|KID/i.test(res.reason || "")) msg += source === "your key"
    ? ". The key under Custom key & options doesn't match this receipt; clear it to use PaidOnChain's published keys."
    : ". Not signed by PaidOnChain? Paste the issuer's key under Custom key & options.";
  show("r", res.valid ? "ok" : "bad", pre + msg, res);
}

// --- Receipt files: drop onto the textarea, or Upload .json
async function loadReceiptFile(file) {
  if (!file) return;
  if (file.size > MAX_RECEIPT_BYTES) return show("r", "bad", `${file.name} is too large for a receipt (over ${MAX_RECEIPT_BYTES / 1024} KB).`);
  let text;
  try { text = await file.text(); } catch (err) { return show("r", "bad", "Couldn't read " + file.name, { message: String(err.message) }); }
  const r = extractReceipt(text);
  if (r.error) return show("r", "bad", file.name + ": " + r.error);
  $("r-receipt").value = JSON.stringify(r.receipt, null, 2);
  // a downloaded receipt isn't the demo: drop the throwaway key and demo order so the published keys are used
  let note = "Loaded " + file.name + ".";
  if (demoKey && $("r-key").value === demoKey) { $("r-key").value = ""; if ($("r-order").value === "demo-1042") $("r-order").value = ""; note += " Removed the demo key."; }
  $("r-demo-note").hidden = true; refreshSets();
  checkReceipt(note);
}
$("r-upload").addEventListener("click", () => $("r-file").click());
$("r-file").addEventListener("change", e => { loadReceiptFile(e.target.files[0]); e.target.value = ""; });
const hasFiles = e => [...(e.dataTransfer?.types || [])].includes("Files");
const drop = $("r-drop");
drop.addEventListener("dragenter", e => { if (hasFiles(e)) { e.preventDefault(); drop.classList.add("dragging"); } });
drop.addEventListener("dragover", e => { if (hasFiles(e)) { e.preventDefault(); e.dataTransfer.dropEffect = "copy"; drop.classList.add("dragging"); } });
drop.addEventListener("dragleave", e => { if (!drop.contains(e.relatedTarget)) drop.classList.remove("dragging"); });
drop.addEventListener("drop", e => { if (!hasFiles(e)) return; e.preventDefault(); drop.classList.remove("dragging"); loadReceiptFile(e.dataTransfer.files[0]); });
// a file dropped next to the box shouldn't make the browser navigate away from the page
window.addEventListener("dragover", e => { if (hasFiles(e) && !drop.contains(e.target)) e.preventDefault(); });
window.addEventListener("drop", e => { if (hasFiles(e) && !drop.contains(e.target)) e.preventDefault(); });
$("r-keys").addEventListener("click", async () => {
  try {
    const j = await (await fetch("/.well-known/paidonchain-keys.json")).json();
    $("r-key").value = JSON.stringify(j, null, 2); refreshSets();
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
    $("r-key").value = demoKey = JSON.stringify({ keys: [publicJwkFrom(priv, kid)] }, null, 2);
    $("r-order").value = "demo-1042"; $("r-demo-note").hidden = false;
    $("r-more").open = true; refreshSets();   // the demo is signed with a throwaway key, shown here instead of the published keys
    show("r", "", "Demo receipt generated with a throwaway key (filled in under Custom key & options). Press “Check receipt”, then try “Tamper with order_id”.");
  } catch (err) { show("r", "bad", "This browser doesn't support Ed25519 in Web Crypto", { message: String(err.message) }); }
});
$("r-tamper").addEventListener("click", () => {
  try { const r = JSON.parse($("r-receipt").value); r.payload.order_id = String(r.payload.order_id) + "-x"; $("r-receipt").value = JSON.stringify(r, null, 2); show("r", "", "order_id changed inside the receipt. Press “Check receipt”."); }
  catch { show("r", "bad", "Paste or generate a receipt first"); }
});

// --- Pre-filled links: /playground?chain=base&token=USDC&tx=0x…&to=0x…&min=19.5 (plus bridged, confirmations, finality)
(function prefill() {
  const p = parsePlaygroundParams(location.search, REGISTRY);
  // API keys never come from links: if one was put in the URL, take it out of the address bar (and history entry)
  if (p.hadSecret) history.replaceState(history.state, "", location.pathname + withoutSecrets(location.search) + location.hash);
  if (!p.any) { if (p.hadSecret) show("v", "bad", "API keys are never read from links. It has been removed from the address bar; paste keys under Use hosted API."); return; }
  const v = p.values, ignored = [...p.ignored];
  if (v.chain) { $("v-chain").value = v.chain; syncChain(); }
  if (v.tx) { $("v-tx").value = v.tx; if (readTxField().kind === "error") ignored.push("tx"); }
  if (v.token) { if ([...$("v-token").options].some(o => o.value === v.token)) $("v-token").value = v.token; else ignored.push("token"); }
  if (v.to) $("v-to").value = v.to;
  if (v.min) $("v-min").value = v.min;
  if (v.bridged !== undefined) $("v-bridged").checked = v.bridged;
  if (v.confirmations !== undefined) $("v-minc").value = v.confirmations;
  if (v.finality) { const o = [...$("v-fin").options].find(x => x.value === v.finality); if (o && !o.disabled) $("v-fin").value = v.finality; else ignored.push("finality"); }
  if (p.advanced) $("v-adv").open = true;
  refreshSets();
  const extra = (ignored.length ? " Ignored invalid " + ignored.join(", ") + "." : "") + (p.hadSecret ? " API keys are never read from links; it was removed from the address bar." : "");
  show("v", ignored.length || p.hadSecret ? "bad" : "", "Pre-filled from the link. Check the details and press Verify." + extra);
})();

// ---------------------------------------------------------------- 3. receipt chain & monthly statement
const AUDIT_LIB = { checkStatement, verifyReceiptChain, checkVerifyReceipt, receiptHash, merkleRoot, signStatement, signReceipt, publicJwkFrom };
const STRIP_MAX = 120;
let auditDemoKey = "";
function auditSets() { $("a-more-set").textContent = $("a-key").value.trim() ? "· custom key" : ""; }
$("a-key").addEventListener("input", auditSets);
function drawChain(rows) {
  const ol = $("a-chain"); ol.textContent = "";
  ol.hidden = !rows.length;
  for (const r of rows.slice(0, STRIP_MAX)) {
    const li = document.createElement("li"); li.className = r.status;
    const b = document.createElement("span"); b.className = "lk"; b.textContent = r.seq == null ? "?" : "#" + r.seq;
    b.title = [r.order_id && "order " + r.order_id, r.paid && r.paid + " " + (r.token || ""), r.chain, r.status].filter(Boolean).join(" · ");
    li.append(b); ol.append(li);
  }
  if (rows.length > STRIP_MAX) { const li = document.createElement("li"); li.className = "more"; li.textContent = "+ " + (rows.length - STRIP_MAX) + " more"; ol.append(li); }
}
async function auditKeys() {
  if ($("a-key").value.trim()) {
    try { return { keyOpt: parseKeys($("a-key").value), source: "the key under Custom key" }; }
    catch { openPanel("a-more", "a-key"); throw new Error("Public key is not valid JSON"); }
  }
  const res = await fetch("/.well-known/paidonchain-keys.json");
  if (!res.ok) throw new Error("Couldn't load PaidOnChain's published keys (HTTP " + res.status + "). Paste a key under Custom key to check offline.");
  const j = await res.json();
  if (!j.keys || !j.keys.length) throw new Error("No published keys on this deployment. Paste the issuer's key under Custom key.");
  return { keyOpt: { keys: j }, source: "PaidOnChain's published keys" };
}
async function verifyAudit(note = "") {
  const pre = note ? note + " " : "";
  const found = extractAudit($("a-input").value);
  if (found.error) { drawChain([]); return show("a", "bad", pre + found.error); }
  let k;
  show("a", "wait", "Checking…");
  try { k = await auditKeys(); } catch (err) { drawChain([]); return show("a", "bad", String(err.message)); }
  const r = await runAudit(found, k.keyOpt, AUDIT_LIB);
  drawChain(r.rows);
  const what = r.mode === "chain" ? `${r.rows.length} receipt${r.rows.length === 1 ? "" : "s"}` : r.mode === "statement" ? "statement" : `statement for ${r.summary.period} and its ${r.rows.length} receipts`;
  const out = { valid: r.valid, ...(r.valid ? {} : { reason: r.reason, ...(r.failedIndex >= 0 ? { first_bad_receipt: { position: r.failedIndex + 1, seq: r.rows[r.failedIndex].seq } } : {}) }), checked: r.mode, ...r.summary, keys: k.source };
  if (r.valid) {
    const extra = r.mode === "statement" ? " Signature valid. Add the receipts (?receipts=1) to check the chain and the Merkle root too." : r.mode === "chain" ? " Signatures valid and unbroken. Add the month's statement to check completeness." : " Signatures, order, completeness and the Merkle root all match.";
    show("a", "ok", pre + `Valid: ${what}.` + extra, out);
  } else {
    const where = r.failedIndex >= 0 ? ` at receipt #${r.rows[r.failedIndex].seq ?? r.failedIndex + 1}` : "";
    const hintKey = r.reason === "UNKNOWN_KID" && !$("a-key").value.trim() ? " If these were issued elsewhere, paste that issuer's key under Custom key." : "";
    show("a", "bad", pre + `Invalid${where}: ${r.explanation} (${r.reason}).` + hintKey, out);
  }
}
$("af").addEventListener("submit", e => { e.preventDefault(); verifyAudit(); });
async function loadAuditFile(file) {
  if (!file) return;
  if (file.size > MAX_AUDIT_BYTES) return show("a", "bad", `That file is larger than ${Math.round(MAX_AUDIT_BYTES / 1048576)} MB.`);
  $("a-input").value = await file.text();
  if (auditDemoKey && $("a-key").value === auditDemoKey) { $("a-key").value = ""; auditSets(); }
  $("a-demo-note").hidden = true;
  verifyAudit(`Loaded ${file.name}.`);
}
$("a-upload").addEventListener("click", () => $("a-file").click());
$("a-file").addEventListener("change", e => { loadAuditFile(e.target.files[0]); e.target.value = ""; });
const adrop = $("a-drop");
adrop.addEventListener("dragenter", e => { if (hasFiles(e)) { e.preventDefault(); adrop.classList.add("dragging"); } });
adrop.addEventListener("dragover", e => { if (hasFiles(e)) { e.preventDefault(); e.dataTransfer.dropEffect = "copy"; adrop.classList.add("dragging"); } });
adrop.addEventListener("dragleave", e => { if (!adrop.contains(e.relatedTarget)) adrop.classList.remove("dragging"); });
adrop.addEventListener("drop", e => { if (!hasFiles(e)) return; e.preventDefault(); adrop.classList.remove("dragging"); loadAuditFile(e.dataTransfer.files[0]); });
$("a-demo").addEventListener("click", async () => {
  try {
    show("a", "wait", "Signing a demo month in your browser…");
    const d = await demoAudit(AUDIT_LIB, { n: 6 });
    $("a-input").value = JSON.stringify({ statement: d.statement, receipts: d.receipts }, null, 2);
    $("a-key").value = auditDemoKey = JSON.stringify(d.keys, null, 2);
    $("a-demo-note").hidden = false; auditSets();
    await verifyAudit("Demo month generated.");
  } catch (err) { show("a", "bad", "Couldn't build the demo (this browser may lack Ed25519 in Web Crypto)", { message: String(err.message) }); }
});
$("a-tamper").addEventListener("click", () => {
  const found = extractAudit($("a-input").value);
  if (found.error || !found.receipts.length) return show("a", "bad", "Load receipts first (Generate a demo month), then tamper with one.");
  const i = Math.min(2, found.receipts.length - 1), r = found.receipts[i];
  r.payload.paid = String(r.payload.paid ?? "0").replace(/^\d+/, m => String(Number(m) + 100));
  $("a-input").value = JSON.stringify(found.statement ? { statement: found.statement, receipts: found.receipts } : found.receipts, null, 2);
  show("a", "", `Changed the amount inside receipt #${r.payload.seq ?? i + 1}. Press Verify to see where the chain breaks.`);
  drawChain([]);
});
