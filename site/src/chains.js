// Chain directory: search, family filter and live RPC health checks from the visitor's browser.
const q = document.getElementById("q"), grid = document.getElementById("grid"), none = document.getElementById("none");
let fam = "all";
function apply() {
  const s = (q.value || "").trim().toLowerCase(); let shown = 0;
  for (const c of grid.children) {
    const okF = fam === "all" ? true : fam === "testnet" ? c.dataset.testnet === "1" : c.dataset.family === fam && c.dataset.testnet === "0";
    const okS = !s || c.dataset.search.includes(s);
    c.hidden = !(okF && okS); if (!c.hidden) shown++;
  }
  none.hidden = shown > 0;
}
q.addEventListener("input", apply);
document.querySelectorAll(".seg button").forEach(b => b.addEventListener("click", () => {
  document.querySelectorAll(".seg button").forEach(x => x.setAttribute("aria-pressed", "false"));
  b.setAttribute("aria-pressed", "true"); fam = b.dataset.f; apply();
}));
async function probe(family, url) {
  const t0 = performance.now(), ctrl = new AbortController(), timer = setTimeout(() => ctrl.abort(), 6000);
  try {
    let r;
    if (family === "evm" || family === "solana") r = await fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: family === "evm" ? "eth_blockNumber" : "getSlot", params: [] }), signal: ctrl.signal });
    else if (family === "tron") r = await fetch(url + "/wallet/getnowblock", { method: "POST", headers: { "content-type": "application/json" }, body: "{}", signal: ctrl.signal });
    else r = await fetch(url + "/blocks/tip/height", { signal: ctrl.signal });
    if (!r.ok) return { ok: false };
    const j = family === "bitcoin" ? await r.text() : await r.json();
    const ok = family === "bitcoin" ? /^\d+$/.test(j) : family === "tron" ? !!(j.block_header) : j && j.result != null && !j.error;
    return { ok, ms: Math.round(performance.now() - t0) };
  } catch { return { ok: false }; } finally { clearTimeout(timer); }
}
async function check(el) {
  const rpcs = JSON.parse(el.dataset.rpcs), dot = el.querySelector(".dot"), txt = el.querySelector(".txt");
  dot.className = "dot wait"; txt.textContent = "Checking…";
  const res = await Promise.all(rpcs.map(u => probe(el.dataset.family, u)));
  const up = res.filter(r => r.ok), best = up.length ? Math.min(...up.map(r => r.ms)) : null;
  dot.className = "dot " + (up.length === rpcs.length ? "ok" : up.length ? "warn" : "bad");
  txt.textContent = up.length ? `${up.length}/${rpcs.length} RPCs up · fastest ${best} ms` : `0/${rpcs.length} RPCs reachable from your browser`;
}
document.getElementById("check-all").addEventListener("click", async e => {
  e.target.disabled = true;
  const els = [...document.querySelectorAll(".chain-card:not([hidden]) .rpc-health")];
  for (let i = 0; i < els.length; i += 6) await Promise.all(els.slice(i, i + 6).map(check));
  e.target.disabled = false;
});
grid.addEventListener("click", e => { const h = e.target.closest(".rpc-health"); if (h) check(h); });
