// Printable receipt: checks the Ed25519 signature in the browser against the issuer's published keys,
// offers the signed JSON as a download, and prints.
import { checkVerifyReceipt } from "/lib/paidonchain.js";
const $ = id => document.getElementById(id);
const raw = $("r-json") ? $("r-json").textContent : "";
$("r-print")?.addEventListener("click", () => print());
$("r-download")?.addEventListener("click", () => {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([raw], { type: "application/json" }));
  a.download = `paidonchain-receipt-${$("r-json").dataset.id}.json`;
  document.body.append(a); a.click(); a.remove();
});
(async () => {
  const out = $("r-check"); if (!out || !raw) return;
  try {
    const receipt = JSON.parse(raw);
    const keys = await (await fetch("/.well-known/paidonchain-keys.json")).json();
    const r = await checkVerifyReceipt(receipt, { keys, requireOk: true });
    out.querySelector(".dot").className = "dot " + (r.valid ? "ok" : "bad");
    out.querySelector(".txt").textContent = r.valid ? `Signature valid (Ed25519, key ${receipt.kid}), checked in your browser` : "Signature check failed: " + r.reason;
  } catch { out.querySelector(".txt").textContent = "Could not check the signature"; }
})();
