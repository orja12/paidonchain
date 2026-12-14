// Chain directory: search, family filter and live RPC health checks from the visitor's browser.
import { check } from "./rpcprobe.js";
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
document.getElementById("check-all").addEventListener("click", async e => {
  e.target.disabled = true;
  const els = [...document.querySelectorAll(".chain-card:not([hidden]) .rpc-health")];
  for (let i = 0; i < els.length; i += 6) await Promise.all(els.slice(i, i + 6).map(check));
  e.target.disabled = false;
});
grid.addEventListener("click", e => { const h = e.target.closest(".rpc-health"); if (h) check(h); });
