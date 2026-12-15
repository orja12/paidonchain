// Checkout builder: create a hosted checkout with your API key (kept in this tab only), then copy the
// link, QR or embed code.
import qrcode from "qrcode-generator";
const $ = id => document.getElementById(id);
const KEY = "poc-api-key";   // shared with the console, this tab only
try { $("b-key").value = sessionStorage.getItem(KEY) || ""; } catch {}
function qrSvg(text) {
  const q = qrcode(0, "M"); q.addData(text); q.make();
  const n = q.getModuleCount(), m = 4, s = n + m * 2, NS = "http://www.w3.org/2000/svg";
  let d = ""; for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) if (q.isDark(r, c)) d += `M${c + m} ${r + m}h1v1h-1z`;
  const svg = document.createElementNS(NS, "svg"); svg.setAttribute("viewBox", `0 0 ${s} ${s}`); svg.setAttribute("class", "qr"); svg.setAttribute("role", "img"); svg.setAttribute("aria-label", "QR code for the checkout link");
  const bg = document.createElementNS(NS, "rect"); bg.setAttribute("width", s); bg.setAttribute("height", s); bg.setAttribute("fill", "#fff");
  const p = document.createElementNS(NS, "path"); p.setAttribute("d", d); p.setAttribute("fill", "#000"); svg.append(bg, p);
  return svg;
}
function show(kind, msg, data) { $("b-dot").className = "dot " + kind; $("b-status").textContent = msg; $("b-out").textContent = data ? JSON.stringify(data, null, 2) : ""; }
$("b-form").addEventListener("submit", async e => {
  e.preventDefault();
  const key = $("b-key").value.trim();
  try { sessionStorage.setItem(KEY, key); } catch {}
  const options = [...document.querySelectorAll(".b-opt")].filter(r => r.querySelector("input[type=checkbox]").checked).map(r => ({
    chain: r.dataset.chain, token: r.dataset.token, to: r.querySelector("input[type=text]").value.trim() }));
  if (!options.length) return show("bad", "Pick at least one network and enter your receiving address.");
  const body = { title: $("b-title").value.trim(), amount: $("b-amount").value.trim(), options, expires_in: Number($("b-exp").value) };
  if ($("b-order").value.trim()) body.order_id = $("b-order").value.trim();
  if ($("b-success").value.trim()) body.success_url = $("b-success").value.trim();
  if (Number($("b-renew").value)) body.renew_every_days = Number($("b-renew").value);
  $("b-go").disabled = true; show("wait", "Creating…");
  try {
    const r = await fetch("/v1/checkouts", { method: "POST", headers: { authorization: "Bearer " + key, "content-type": "application/json" }, body: JSON.stringify(body) });
    const j = await r.json();
    if (!j.ok) return show("bad", (j.code || "Error") + ": " + (j.error || ""), j);
    const url = j.checkout.url;
    show("ok", "Checkout created", j.checkout);
    $("b-result").hidden = false;
    $("b-link").textContent = url; $("b-link").setAttribute("href", url);
    $("b-qr").textContent = ""; $("b-qr").append(qrSvg(url));
    $("b-embed").textContent = `<script src="${location.origin}/widget.js" data-checkout="${j.checkout.id}" async></script>`;
  } catch (err) { show("bad", "Network error", { message: String(err) }); }
  finally { $("b-go").disabled = false; }
});
document.querySelectorAll(".b-copy").forEach(b => b.addEventListener("click", () => {
  const t = $(b.dataset.copy).textContent;
  (navigator.clipboard ? navigator.clipboard.writeText(t) : Promise.reject()).then(() => { b.textContent = "Copied"; setTimeout(() => (b.textContent = "Copy"), 1500); }, () => {});
}));
document.querySelectorAll(".b-opt input[type=checkbox]").forEach(c => c.addEventListener("change", () => { c.closest(".b-opt").querySelector("input[type=text]").disabled = !c.checked; }));
