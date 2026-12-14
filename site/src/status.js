// Status page: live checks of the API, signing keys, registry and public RPCs, run from the visitor's browser.
import { check } from "./rpcprobe.js";
const $ = id => document.getElementById(id);
function set(id, state, text) { const el = $(id); el.querySelector(".dot").className = "dot " + state; el.querySelector(".txt").textContent = text; }
async function timed(url) { const t0 = performance.now(); const r = await fetch(url, { cache: "no-store" }); return { r, ms: Math.round(performance.now() - t0) }; }

async function api() {
  try {
    const { r, ms } = await timed("/v1/health"); const j = await r.json();
    set("s-api", r.ok && j.ok ? "ok" : "bad", r.ok && j.ok ? `Operational · ${ms} ms · API version ${j.api_version}` : `HTTP ${r.status}`);
    set("s-sign", j.receipts && j.receipts.enabled ? "ok" : "warn", j.receipts && j.receipts.enabled ? `Enabled · key ${j.receipts.kid}` : "Disabled on this deployment");
    set("s-ledger", j.claims && j.claims.enabled ? "ok" : "warn", j.claims && j.claims.enabled ? "Configured (beta)" : "Not configured on this deployment");
  } catch { set("s-api", "bad", "Unreachable from your browser"); }
}
async function keys() {
  try { const { r } = await timed("/.well-known/paidonchain-keys.json"); const j = await r.json(); const n = (j.keys || []).length; set("s-keys", r.ok && n ? "ok" : "bad", r.ok ? `${n} published key${n === 1 ? "" : "s"}` : `HTTP ${r.status}`); }
  catch { set("s-keys", "bad", "Unreachable"); }
}
async function chains() {
  try { const { r } = await timed("/v1/chains"); const j = await r.json(); set("s-chains", r.ok ? "ok" : "bad", r.ok ? `${j.chains.length} networks listed` : `HTTP ${r.status}`); }
  catch { set("s-chains", "bad", "Unreachable"); }
}
async function rpcs() {
  const els = [...document.querySelectorAll(".rpc-health")];
  for (let i = 0; i < els.length; i += 6) await Promise.all(els.slice(i, i + 6).map(check));
  const states = els.map(e => e.querySelector(".dot").className);
  const bad = states.filter(c => /bad/.test(c)).length, warn = states.filter(c => /warn/.test(c)).length;
  set("s-rpc", bad ? "bad" : warn ? "warn" : "ok", bad ? `${bad} network(s) unreachable from your browser` : warn ? `All networks reachable; ${warn} with a fallback RPC down` : `All ${els.length} networks reachable`);
  $("checked").textContent = "Checked " + new Date().toLocaleString();
}
async function run() { $("recheck").disabled = true; await Promise.all([api(), keys(), chains()]); await rpcs(); $("recheck").disabled = false; }
$("recheck").addEventListener("click", run);
document.querySelector(".rpc-list").addEventListener("click", e => { const h = e.target.closest(".rpc-health"); if (h) check(h); });
run();
