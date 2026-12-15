// Embeddable "Pay with stablecoins" button for a PaidOnChain hosted checkout.
// <script src="https://paidonchain.alrudaini-omar.workers.dev/widget.js" data-checkout="chk_…" async></script>
// Opens the hosted, non-custodial payment page in a new window; no iframe, no cookies, no tracking.
(function () {
  var s = document.currentScript;
  if (!s) return;
  var id = s.getAttribute("data-checkout"), origin = new URL(s.src).origin;
  if (!/^chk_[0-9a-f]{28}$/.test(id || "")) return;
  var b = document.createElement("a");
  b.href = origin + "/pay/" + id;
  b.target = "_blank"; b.rel = "noopener";
  b.textContent = s.getAttribute("data-label") || "Pay with stablecoins";
  b.className = "paidonchain-button";
  var st = b.style;   // CSSOM styles work under strict CSPs that block inline style attributes
  st.display = "inline-flex"; st.alignItems = "center"; st.gap = "8px"; st.padding = "12px 18px"; st.borderRadius = "12px";
  st.background = s.getAttribute("data-color") || "#14b883"; st.color = "#04130d"; st.font = "600 15px system-ui, sans-serif"; st.textDecoration = "none";
  b.addEventListener("click", function (e) {
    var w = window.open(b.href, "paidonchain_" + id, "width=480,height=760");
    if (w) { e.preventDefault(); w.opener = null; }
  });
  s.parentNode.insertBefore(b, s.nextSibling);
})();
