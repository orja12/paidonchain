// Live RPC reachability checks from the visitor's browser (shared by /chains and /status).
export async function probe(family, url) {
  const t0 = performance.now(), ctrl = new AbortController(), timer = setTimeout(() => ctrl.abort(), 6000);
  try {
    let r;
    if (family === "evm" || family === "solana") r = await fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: family === "evm" ? "eth_blockNumber" : "getSlot", params: [] }), signal: ctrl.signal });
    else if (family === "monero") {
      // Monero nodes rarely send CORS headers, so this is a reachability check only: the request is sent
      // without reading the answer (an opaque response). A resolved fetch means the node answered.
      await fetch(url + "/get_height", { method: "POST", mode: "no-cors", body: "{}", signal: ctrl.signal });
      return { ok: true, ms: Math.round(performance.now() - t0) };
    }
    else if (family === "tron") r = await fetch(url + "/wallet/getnowblock", { method: "POST", headers: { "content-type": "application/json" }, body: "{}", signal: ctrl.signal });
    else r = await fetch(url + "/blocks/tip/height", { signal: ctrl.signal });
    if (!r.ok) return { ok: false };
    const j = family === "bitcoin" ? await r.text() : await r.json();
    const ok = family === "bitcoin" ? /^\d+$/.test(j) : family === "tron" ? !!(j.block_header) : j && j.result != null && !j.error;
    return { ok, ms: Math.round(performance.now() - t0) };
  } catch { return { ok: false }; } finally { clearTimeout(timer); }
}
export async function check(el) {
  // some endpoints refuse browser origins by design; they are server-side fallbacks and are not probed here
  const serverOnly = JSON.parse(el.dataset.serverOnly || "[]");
  const rpcs = JSON.parse(el.dataset.rpcs).filter(u => !serverOnly.includes(u)), dot = el.querySelector(".dot"), txt = el.querySelector(".txt");
  dot.className = "dot wait"; txt.textContent = "Checking…";
  const res = await Promise.all(rpcs.map(u => probe(el.dataset.family, u)));
  const up = res.filter(r => r.ok), best = up.length ? Math.min(...up.map(r => r.ms)) : null;
  const extra = serverOnly.length ? ` · ${serverOnly.length} server-side fallback` : "";
  dot.className = "dot " + (up.length === rpcs.length ? "ok" : up.length ? "warn" : "bad");
  txt.textContent = (up.length ? `${up.length}/${rpcs.length} RPCs up · fastest ${best} ms` : `0/${rpcs.length} RPCs reachable from your browser`) + extra;
}
