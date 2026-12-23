// Account page: who this account is, its plan and usage, and key security, in one place.
// Runs in this tab against the public API with your key (sessionStorage, shared with the console).
// Values from the API are always inserted as text, never as HTML.
import { rotateKey, deleteAccount } from "./key-panel.js";
const $ = id => document.getElementById(id);
const KEY = "poc-api-key";
let key = "";
try { key = sessionStorage.getItem(KEY) || ""; } catch {}

function h(tag, attrs = {}, ...kids) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) { if (k === "on") for (const [ev, fn] of Object.entries(v)) e.addEventListener(ev, fn); else if (v != null && v !== false) e.setAttribute(k, v === true ? "" : v); }
  for (const k of kids.flat()) if (k != null) e.append(k instanceof Node ? k : String(k));
  return e;
}
async function api(path, opts = {}) {
  const r = await fetch(path, { ...opts, headers: { authorization: "Bearer " + key, ...(opts.body ? { "content-type": "application/json" } : {}) } });
  const j = await r.json().catch(() => ({ ok: false, code: "BAD_RESPONSE" }));
  if (r.status === 401) { signOut("That key was not accepted."); throw new Error("Invalid key"); }
  return j;
}
const date = s => (s ? new Date(s).toLocaleDateString(undefined, { year: "numeric", month: "long", day: "numeric" }) : "");
const num = n => Number(n).toLocaleString();
function note(msg, kind = "") { const n = $("a-note"); n.textContent = msg; n.className = "c-note " + kind; n.hidden = !msg; }
const setKey = k => { key = k; try { sessionStorage.setItem(KEY, k); } catch {} const m = $("a-key-mask"); if (m) m.textContent = mask(); };
const mask = () => key.slice(0, 8) + "…" + key.slice(-4);
const stat = (label, value, ...rest) => h("div", { class: "stat" }, h("span", {}, label), h("b", {}, value), ...rest);
const card = (title, ...kids) => h("section", { class: "panel" }, h("h2", {}, title), ...kids);

function copyButton(text) {
  const b = h("button", { class: "btn sm", type: "button", on: { click: async () => {
    try { await navigator.clipboard.writeText(text); b.textContent = "Copied"; } catch { b.textContent = "Select and copy"; }
    setTimeout(() => { b.textContent = "Copy"; }, 2000);
  } } }, "Copy");
  return b;
}

function identity(a) {
  const row = (k, ...v) => [h("dt", {}, k), h("dd", {}, ...v)];
  return card("Account",
    h("dl", { class: "a-facts" },
      row("Account reference", a.account_ref ? h("code", {}, a.account_ref) : "Not assigned yet", a.account_ref ? copyButton(a.account_ref) : null),
      row("API key", h("code", { id: "a-key-mask" }, mask())),
      a.created_at ? row("Created", date(a.created_at)) : []),
    h("p", { class: "a-hint" }, "Your account is your API key. We hold no name, email address or password for it. Quote the account reference when you contact ", h("a", { href: "/contact" }, "support"), "; never send the key."));
}

const STATUS = {
  active: b => (b.renews ? `Paid until ${date(b.paid_until)}` : `Ends ${date(b.paid_until)}; renewals are off`),
  grace: b => `Payment due. Limits stay until ${date(b.grace_until)}`,
  lapsed: () => "Back on Free: the last period was not renewed",
};
function plan(a, bill) {
  const u = a.usage, lim = a.plan.limits, b = bill && bill.ok ? bill.billing : null;
  const capped = u.free_limit != null, pct = capped ? Math.min(100, Math.round((u.free_used / Math.max(u.free_limit, 1)) * 100)) : 0;
  let bar = null;
  if (capped) { const i = h("i"); i.style.width = pct + "%"; bar = h("div", { class: "c-meter", role: "meter", "aria-valuemin": 0, "aria-valuemax": u.free_limit, "aria-valuenow": Math.min(u.free_used, u.free_limit), "aria-label": "Monthly allowance used" }, i); }
  const pay = b && b.pending_checkout;
  return card("Plan and usage",
    pay ? h("p", { class: "c-note ok" }, pay.kind === "renewal" ? "Your renewal is ready: " : "Your payment link: ", h("a", { href: pay.url, target: "_blank", rel: "noopener" }, "open the payment page"), ` (valid until ${date(pay.expires_at)}).`) : null,
    h("div", { class: "c-stats" },
      stat("Plan", a.plan.name, b && STATUS[b.status] ? h("small", {}, STATUS[b.status](b)) : null),
      stat(`Verifications, ${u.month}`, capped ? `${num(u.free_used)} / ${num(u.free_limit)}` : num(u.free_used), bar || h("small", {}, "No monthly cap")),
      stat("Prepaid credits", num(u.credits)),
      stat("All time", num(u.total_verifications))),
    h("ul", { class: "c-limits" }, h("li", {}, `${num(lim.webhook_endpoints)} webhook endpoints`), h("li", {}, `${num(lim.active_watches)} active watches`), h("li", {}, `${num(lim.active_checkouts)} open checkouts`), h("li", {}, `${num(lim.event_retention)} most recent events kept`)),
    h("div", { class: "acts" }, h("a", { class: "btn primary", href: "/console#billing" }, "Manage plan"), h("a", { class: "btn", href: "/console" }, "Open console")));
}

const security = () => card("Key and security",
  h("p", {}, "Rotating replaces your key with a new one. Usage, credits, claims, webhooks and checkouts stay with the account. Rotate if a key may have leaked."),
  ...rotateKey({ h, api, note, onKey: setKey }),
  h("p", { class: "a-hint" }, "We store only a hash of the key, so a lost key can't be recovered. This tab forgets it when you sign out or close the tab."));

const removal = () => card("Delete account",
  h("p", {}, "Deletes everything this account stored (claims, watches, events, webhooks, checkouts, usage and plan) and the key itself. Plan renewals stop first. Unused credits and the rest of a paid period are lost. This cannot be undone."),
  deleteAccount({ h, api, note, onDeleted: () => signOut("Account deleted. All its data and the key have been removed.") }));

function signOut(msg = "") {
  key = ""; try { sessionStorage.removeItem(KEY); } catch {}
  $("a-body").textContent = ""; note(""); $("a-app").hidden = true; $("a-login").hidden = false; $("a-key").value = ""; $("a-login-err").textContent = msg;
}
async function open(k) {
  key = k.trim(); $("a-login-err").textContent = "";
  if (!key) { $("a-login-err").textContent = "Paste your API key."; return; }
  let a, bill;
  try {
    a = await api("/v1/account");
    if (!a.ok) throw new Error("unavailable");
    bill = await api("/v1/billing").catch(() => null);   // absent on deployments without plans
  } catch { if (key) { key = ""; $("a-login-err").textContent = "The account could not be loaded. Try again."; } return; }
  setKey(key);
  $("a-body").replaceChildren(identity(a), plan(a, bill), security(), removal());
  $("a-login").hidden = true; $("a-app").hidden = false; $("a-key").value = "";
}
$("a-login-form").addEventListener("submit", e => { e.preventDefault(); open($("a-key").value); });
$("a-signout").addEventListener("click", () => signOut("Signed out."));
if (key) open(key);
