// API key rotation and account deletion, shared by the console (Key tab) and the account page.
// Both only call the public API. Rotation needs a second click; deletion needs the typed word DELETE.
export function rotateKey({ h, api, note, onKey }) {
  let armed = false, timer;
  const out = h("pre", { class: "code-plain", hidden: true });
  const disarm = () => { clearTimeout(timer); armed = false; btn.textContent = "Rotate API key"; btn.classList.remove("danger"); };
  const btn = h("button", { class: "btn", type: "button", on: { click: async () => {
    if (!armed) { armed = true; btn.textContent = "Click again to rotate"; btn.classList.add("danger"); timer = setTimeout(disarm, 5000); return; }
    btn.disabled = true;
    const r = await api("/v1/keys/rotate", { method: "POST" }).catch(() => ({ ok: false }));
    if (r.ok) { onKey(r.api_key); out.hidden = false; out.textContent = r.api_key; note("New key created. Copy it now and update your servers: the old key stops working within about a minute.", "ok"); }
    else note((r.code || "Error") + ": " + (r.error || "The key was not rotated. Try again."), "bad");
    btn.disabled = false; disarm();
  } } }, "Rotate API key");
  return [btn, out];
}

export function deleteAccount({ h, api, note, onDeleted }) {
  const confirmIn = h("input", { type: "text", placeholder: "Type DELETE", "aria-label": "Type DELETE to confirm", autocomplete: "off" });
  const del = h("button", { class: "btn danger", type: "submit" }, "Delete account");
  return h("form", { class: "c-inline", on: { submit: async e => {
    e.preventDefault();
    if (confirmIn.value.trim() !== "DELETE") { note("Type DELETE to confirm.", "bad"); confirmIn.focus(); return; }
    del.disabled = true;
    const r = await api("/v1/account", { method: "DELETE", body: JSON.stringify({ confirm: "DELETE" }) }).catch(() => ({ ok: false }));
    if (r.ok) onDeleted();
    else { note((r.code || "Error") + ": " + (r.error || "Deletion failed"), "bad"); del.disabled = false; }
  } } }, confirmIn, del);
}
