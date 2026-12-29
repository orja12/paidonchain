// One small x402 payment from a browser wallet: read the terms, sign one USDC authorization, send it, show the transaction.
// The terms are compared with the fixed values below before the wallet is asked to sign anything.
const $ = id => document.getElementById(id);
const AMOUNT = "1000";   // 0.001 USDC (6 decimals)
const NETS = {
  "eip155:8453": { id: 8453, hex: "0x2105", name: "Base", usdc: "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913", domain: "USD Coin", scan: "https://basescan.org/tx/", rpc: "https://mainnet.base.org", explorer: "https://basescan.org" },
  "eip155:84532": { id: 84532, hex: "0x14a34", name: "Base Sepolia (test network)", usdc: "0x036CbD53842c5426634e7929541eC2318f3dCF7e", domain: "USDC", scan: "https://sepolia.basescan.org/tx/", rpc: "https://sepolia.base.org", explorer: "https://sepolia.basescan.org" },
};
// The paid question: a transaction that does not exist, so the answer is always "not found". The payment is what is tested;
// the question is asked on another network, so a busy public Base node cannot stop it.
const BODY = JSON.stringify({ chain: "arbitrum", tx: "0x" + "ab".repeat(32), to: "0x" + "22".repeat(20), min_amount: "1" });
const lc = s => String(s ?? "").toLowerCase();
const say = (msg, kind = "") => { const n = $("x-note"); n.textContent = msg; n.className = "c-note " + kind; n.hidden = !msg; };
const post = header => fetch("/v1/verify", { method: "POST", headers: { "content-type": "application/json", ...(header ? { "payment-signature": header } : {}) }, body: BODY });
const wait = ms => new Promise(r => setTimeout(r, ms));
const wallet = (method, params) => window.ethereum.request({ method, params });
let from = null, unsettled = null;   // unsettled: a signed payment whose outcome is not known yet; it is sent again, never signed twice

async function terms() {
  const [r, health] = await Promise.all([post(), fetch("/v1/health").then(x => x.json())]);
  if (r.status === 401) throw new Error("Payments are not switched on yet. Nothing to do here for now.");
  const t = (await r.json().catch(() => null))?.accepts?.[0], net = NETS[t?.network];
  if (r.status !== 402 || !net || t.scheme !== "exact" || String(t.amount) !== AMOUNT || lc(t.asset) !== lc(net.usdc) || !/^0x[0-9a-f]{40}$/i.test(t.payTo) || lc(t.payTo) !== lc(health.treasury))
    throw new Error("The payment terms are not the expected ones. Do not pay. Please report this.");
  return { t, net };
}
async function onNetwork(net) {
  if (lc(await wallet("eth_chainId")) === net.hex) return;
  try { await wallet("wallet_switchEthereumChain", [{ chainId: net.hex }]); }
  catch (e) {
    if ((e?.data?.originalError?.code ?? e?.code) !== 4902) throw e;
    await wallet("wallet_addEthereumChain", [{ chainId: net.hex, chainName: net.name, nativeCurrency: { name: "Ether", symbol: "ETH", decimals: 18 }, rpcUrls: [net.rpc], blockExplorerUrls: [net.explorer] }]);
  }
  if (lc(await wallet("eth_chainId")) !== net.hex) throw new Error(`Please switch your wallet to ${net.name} and try again.`);
}
async function balance(net) {
  const r = await wallet("eth_call", [{ to: net.usdc, data: "0x70a08231" + from.slice(2).toLowerCase().padStart(64, "0") }, "latest"]);
  return BigInt(r);
}
async function sign({ t, net }) {
  const now = Math.floor(Date.now() / 1000), nonce = "0x" + [...crypto.getRandomValues(new Uint8Array(32))].map(b => b.toString(16).padStart(2, "0")).join("");
  const authorization = { from, to: t.payTo, value: AMOUNT, validAfter: String(now - 600), validBefore: String(now + 120), nonce };
  const f = (name, type) => ({ name, type });
  const signature = await wallet("eth_signTypedData_v4", [from, JSON.stringify({
    types: { EIP712Domain: [f("name", "string"), f("version", "string"), f("chainId", "uint256"), f("verifyingContract", "address")],
      TransferWithAuthorization: [f("from", "address"), f("to", "address"), f("value", "uint256"), f("validAfter", "uint256"), f("validBefore", "uint256"), f("nonce", "bytes32")] },
    primaryType: "TransferWithAuthorization", domain: { name: net.domain, version: "2", chainId: net.id, verifyingContract: net.usdc }, message: authorization })]);
  return btoa(JSON.stringify({ x402Version: 2, accepted: t, payload: { signature, authorization } }));
}
function done(tx, net) {
  $("x-steps").hidden = true; $("x-done").hidden = false; say("");
  $("x-tx").textContent = tx || "No transaction number came back. Send your wallet address instead: " + from;
  if (tx) { $("x-scan").href = net.scan + tx; $("x-scan").hidden = false; } else $("x-copy").hidden = true;
}
async function send(header, net) {
  unsettled = { header, net };
  for (let i = 0; i < 8; i++) {
    say("Sending the payment. This can take up to a minute. Please keep this page open…");
    let r, j;
    try { r = await post(header); j = await r.json(); } catch { await wait(5000); continue; }   // the answer was lost: the same payment can be sent again
    if (r.ok && j.payment) { unsettled = null; return done(j.payment.tx, net); }
    if (j.code === "SETTLEMENT_PENDING" || j.code === "PAYMENT_IN_PROGRESS") { await wait(6000); continue; }
    unsettled = null;
    throw new Error(`Not paid (${j.code || r.status}). ${j.error || ""}`.trim());
  }
  throw new Error("The payment is still being processed. Press the button again to check it. You will not be charged twice.");
}

$("x-connect").addEventListener("click", async () => {
  try {
    if (!window.ethereum) throw new Error("No wallet found. Open this page in the browser where MetaMask is installed, or inside the MetaMask app.");
    say("Checking…"); const { net } = await terms();
    say("Confirm the connection in MetaMask…"); from = (await wallet("eth_requestAccounts"))[0];
    if (!from) throw new Error("No account was connected.");
    await onNetwork(net);
    if (await balance(net) < BigInt(AMOUNT)) throw new Error(`This account has less than 0.001 USDC on ${net.name}. Choose another account in MetaMask or add a little USDC on ${net.name}.`);
    $("x-from").textContent = `${from.slice(0, 6)}…${from.slice(-4)} on ${net.name}`; $("x-connect").disabled = true; $("x-pay").disabled = false; say("Connected. Now press the second button.");
  } catch (e) { say(e?.code === 4001 ? "You cancelled in MetaMask. Nothing was paid." : e.message || "Something went wrong. Nothing was paid.", "bad"); }
});
$("x-pay").addEventListener("click", async () => {
  $("x-pay").disabled = true;
  try {
    if (unsettled) return await send(unsettled.header, unsettled.net);
    const cur = await terms(); await onNetwork(cur.net);
    say("Confirm in MetaMask within one minute…");
    await send(await sign(cur), cur.net);
  } catch (e) { say(e?.code === 4001 ? "You cancelled in MetaMask. Nothing was paid." : e.message || "Something went wrong.", "bad"); }
  finally { $("x-pay").disabled = false; }
});
window.ethereum?.on?.("accountsChanged", () => { if (!unsettled) location.reload(); });
$("x-copy").addEventListener("click", async () => { try { await navigator.clipboard.writeText($("x-tx").textContent); $("x-copy").textContent = "Copied"; } catch { $("x-copy").textContent = "Select and copy"; } });
