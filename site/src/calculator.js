// Fee calculator: flat per-check pricing vs percentage-fee gateways. All math runs locally.
const $ = id => document.getElementById(id);
const fmt = n => n.toLocaleString("en-US", { style: "currency", currency: "USD", maximumFractionDigits: n < 100 ? 2 : 0 });
function calc() {
  const vol = Math.max(0, Number($("c-vol").value) || 0), avg = Math.max(0.01, Number($("c-avg").value) || 1), pct = Math.max(0, Number($("c-pct").value) || 0);
  const min = Math.max(0, Number($("c-min").value) || 0), checks = Math.max(1, Number($("c-checks").value) || 1);
  const payments = Math.ceil(vol / avg), verifications = payments * checks;
  const ours = Math.max(0, verifications - 100) * 0.001;
  const theirs = Math.max(vol * pct / 100, min);
  $("c-payments").textContent = payments.toLocaleString("en-US");
  $("c-ours").textContent = fmt(ours);
  $("c-theirs").textContent = fmt(theirs);
  $("c-save").textContent = fmt(Math.max(0, theirs - ours));
  $("c-year").textContent = fmt(Math.max(0, theirs - ours) * 12);
  $("c-note").textContent = `${verifications.toLocaleString("en-US")} verifications/month; first 100 free, then 0.001 USDC each. Self-hosting costs $0 in fees.`;
}
document.querySelectorAll("#calculator input").forEach(i => i.addEventListener("input", calc));
document.querySelectorAll("#calculator [data-preset]").forEach(b => b.addEventListener("click", () => {
  const [pct, min] = b.dataset.preset.split(","); $("c-pct").value = pct; $("c-min").value = min; calc();
  document.querySelectorAll("#calculator [data-preset]").forEach(x => x.setAttribute("aria-pressed", String(x === b)));
}));
calc();
