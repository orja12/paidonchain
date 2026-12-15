// Merchant console. Everything runs in this tab against the public API with your key (kept in
// sessionStorage for this tab only). Values from the API are always inserted as text, never as HTML.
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
  if (r.status === 401) { signOut(); throw new Error("Invalid key"); }
  return j;
}
const fmt = s => (s ? new Date(s).toLocaleString() : "");
const short = (s, n = 10) => (s && s.length > n * 2 + 1 ? s.slice(0, n) + "…" + s.slice(-6) : s || "");
function note(msg, kind = "") { const n = $("c-note"); n.textContent = msg; n.className = "c-note " + kind; n.hidden = !msg; }
function download(name, text, type) { const a = h("a", { href: URL.createObjectURL(new Blob([text], { type })), download: name }); document.body.append(a); a.click(); a.remove(); }
function csv(rows, cols) {
  const q = v => { const s = v == null ? "" : typeof v === "object" ? JSON.stringify(v) : String(v); return /[",\n]/.test(s) || /^[=+\-@]/.test(s) ? '"' + s.replace(/"/g, '""').replace(/^([=+\-@])/, "'$1") + '"' : s; };
  return [cols.join(","), ...rows.map(r => cols.map(c => q(r[c])).join(","))].join("\n");
}
function exportButtons(name, rows, cols) {
  return h("span", { class: "c-export" },
    h("button", { class: "btn sm", type: "button", on: { click: () => download(name + ".csv", csv(rows, cols), "text/csv") } }, "CSV"),
    h("button", { class: "btn sm", type: "button", on: { click: () => download(name + ".json", JSON.stringify(rows, null, 2), "application/json") } }, "JSON"));
}
function table(cols, rows, empty) {
  if (!rows.length) return h("p", { class: "c-empty" }, empty);
  return h("div", { class: "c-table" }, h("table", {}, h("thead", {}, h("tr", {}, cols.map(c => h("th", { scope: "col" }, c[0])))),
    h("tbody", {}, rows.map(r => h("tr", {}, cols.map(c => h("td", { "data-label": c[0] }, c[1](r))))))));
}
const pill = (t, kind) => h("span", { class: "pill " + (kind || ({ paid: "live", confirmed: "live", finalized: "live", delivered: "live", active: "live", open: "planned", pending: "planned", watching: "planned" }[t] || "")) }, t);

function meter(pct, u) {
  const i = h("i"); i.style.width = pct + "%";   // CSSOM style is allowed under style-src 'self'
  return h("div", { class: "c-meter", role: "meter", "aria-valuemin": 0, "aria-valuemax": u.free_limit, "aria-valuenow": u.free_used, "aria-label": "Monthly allowance used" }, i);
}

// ---------- sections ----------
async function overview() {
  const a = await api("/v1/account");
  const u = a.usage, pct = u.free_limit == null ? 0 : Math.min(100, Math.round((u.free_used / Math.max(u.free_limit, 1)) * 100));
  const max = Math.max(1, ...a.daily.map(d => d.verifications));
  const days = [];
  for (let i = 29; i >= 0; i--) { const d = new Date(Date.now() - i * 86400e3).toISOString().slice(0, 10); days.push({ day: d, n: (a.daily.find(x => x.day === d) || {}).verifications || 0 }); }
  const NS = "http://www.w3.org/2000/svg", svg = document.createElementNS(NS, "svg");
  svg.setAttribute("viewBox", "0 0 300 80"); svg.setAttribute("class", "c-chart"); svg.setAttribute("role", "img");
  svg.setAttribute("aria-label", `Billed verifications per day, last 30 days. Total ${days.reduce((s, d) => s + d.n, 0)}.`);
  days.forEach((d, i) => { const r = document.createElementNS(NS, "rect"); const hgt = d.n ? Math.max(2, (d.n / max) * 72) : 1; r.setAttribute("x", i * 10 + 1); r.setAttribute("y", 78 - hgt); r.setAttribute("width", 8); r.setAttribute("height", hgt); r.setAttribute("rx", 1.5); r.setAttribute("class", d.n ? "bar" : "bar zero"); const t = document.createElementNS(NS, "title"); t.textContent = `${d.day}: ${d.n}`; r.append(t); svg.append(r); });
  const lim = a.plan.limits;
  return h("div", {},
    h("div", { class: "c-stats" },
      h("div", { class: "stat" }, h("span", {}, "Plan"), h("b", {}, a.plan.name)),
      h("div", { class: "stat" }, h("span", {}, `This month (${u.month})`), h("b", {}, u.free_limit == null ? `${u.free_used}` : `${u.free_used} / ${u.free_limit}`), meter(pct, u)),
      h("div", { class: "stat" }, h("span", {}, "Prepaid credits"), h("b", {}, u.credits.toLocaleString())),
      h("div", { class: "stat" }, h("span", {}, "All-time verifications"), h("b", {}, u.total_verifications.toLocaleString()))),
    h("h3", {}, "Billed verifications, last 30 days"), days.some(d => d.n) ? svg : h("p", { class: "c-empty" }, "No billed verifications in the last 30 days."),
    h("h3", {}, "Plan limits"),
    h("ul", { class: "c-limits" }, h("li", {}, `${lim.webhook_endpoints} webhook endpoints`), h("li", {}, `${lim.active_watches} active watches`), h("li", {}, `${lim.active_checkouts} open checkouts`), h("li", {}, `${lim.event_retention} most recent events kept`)),
    h("p", { class: "fine" }, "Account reference: ", h("code", {}, a.account_ref || "–"), " (quote it when you ask for a Business quote). Plans: ", h("a", { href: "#billing", on: { click: e => { e.preventDefault(); show("billing"); } } }, "Billing"), ". Buy credits with ", h("code", {}, "POST /v1/credits"), "."),
    h("h3", {}, "Sandbox"),
    h("p", { class: "fine" }, "Use the testnets (", h("code", {}, "base-sepolia"), ", ", h("code", {}, "ethereum-sepolia"), ", ", h("code", {}, "arbitrum-sepolia"), ") with free test USDC to try verification, webhooks and checkout end to end. Testnet calls count like any other verification."));
}

async function keys() {
  let armed = false;
  const out = h("pre", { class: "code-plain", hidden: true });
  const btn = h("button", { class: "btn", type: "button", on: { click: async () => {
    if (!armed) { armed = true; btn.textContent = "Click again to rotate"; btn.classList.add("danger"); setTimeout(() => { armed = false; btn.textContent = "Rotate API key"; btn.classList.remove("danger"); }, 5000); return; }
    btn.disabled = true;
    const r = await api("/v1/keys/rotate", { method: "POST" });
    if (r.ok) { key = r.api_key; try { sessionStorage.setItem(KEY, key); } catch {} out.hidden = false; out.textContent = r.api_key; note("New key created. Copy it now and update your servers: the old key stops working within about a minute.", "ok"); }
    else note(r.code + ": " + (r.error || ""), "bad");
    btn.disabled = false; armed = false; btn.textContent = "Rotate API key"; btn.classList.remove("danger");
  } } }, "Rotate API key");
  // delete the account: typed confirmation, because it cannot be undone
  const confirmIn = h("input", { type: "text", placeholder: "Type DELETE", "aria-label": "Type DELETE to confirm", autocomplete: "off" });
  const del = h("button", { class: "btn danger", type: "button", on: { click: async () => {
    if (confirmIn.value.trim() !== "DELETE") { note("Type DELETE to confirm.", "bad"); confirmIn.focus(); return; }
    del.disabled = true;
    const r = await api("/v1/account", { method: "DELETE", body: JSON.stringify({ confirm: "DELETE" }) }).catch(() => ({ ok: false }));
    if (r.ok) { signOut(); $("c-login-err").textContent = "Account deleted. All its data and the key have been removed."; }
    else { note((r.code || "Error") + ": " + (r.error || "Deletion failed"), "bad"); del.disabled = false; }
  } } }, "Delete account");
  return h("div", {},
    h("p", {}, "Signed in with ", h("code", {}, key.slice(0, 8) + "…" + key.slice(-4)), ". Keys are stored only as a hash on the server."),
    h("p", {}, "Rotating replaces this key with a new one. Usage, credits, claims, webhooks and checkouts stay with your account. Use it if a key may have leaked, or to revoke a key you no longer trust."),
    btn, out,
    h("h3", {}, "Delete account"),
    h("p", {}, "Deletes everything this account stored (claims, watches, events, webhooks, checkouts, usage and plan) and the key itself. Plan renewals stop first. Unused credits and the rest of a paid period are lost. This cannot be undone."),
    h("form", { class: "c-inline", on: { submit: e => { e.preventDefault(); del.click(); } } }, confirmIn, del));
}

async function checkouts() {
  const r = await api("/v1/checkouts?limit=100");
  const rows = r.checkouts || [];
  const reload = () => show("checkouts");
  return h("div", {},
    h("div", { class: "c-bar" }, h("a", { class: "btn sm primary", href: "/checkout/builder" }, "New checkout"), exportButtons("checkouts", rows, ["id", "status", "title", "amount", "order_id", "customer_ref", "chain", "tx", "created_at", "paid_at", "url"])),
    table([["Created", c => fmt(c.created_at)], ["Title", c => c.title], ["Amount", c => c.amount], ["Status", c => pill(c.status)], ["Paid with", c => c.tx ? `${c.chain} ${short(c.tx, 6)}` : ""],
      ["", c => h("span", { class: "c-actions" }, h("a", { href: c.url, target: "_blank", rel: "noopener" }, "Open"), c.status === "paid" ? h("a", { href: c.receipt_url, target: "_blank", rel: "noopener" }, "Receipt") : null,
        c.status === "open" ? h("button", { class: "btn sm", type: "button", on: { click: async () => { const x = await api(`/v1/checkouts/${c.id}/cancel`, { method: "POST" }); note(x.ok ? "Checkout cancelled" : x.error, x.ok ? "ok" : "bad"); reload(); } } }, "Cancel") : null,
        c.renew_at ? h("button", { class: "btn sm", type: "button", on: { click: async () => { const x = await api(`/v1/checkouts/${c.id}/stop-renewal`, { method: "POST" }); note(x.ok ? "Renewals stopped" : x.error, x.ok ? "ok" : "bad"); reload(); } } }, "Stop renewal") : null)]],
      rows, "No checkouts yet. Create one with the checkout builder or POST /v1/checkouts."));
}

async function claims() {
  const r = await api("/v1/claims?limit=100");
  const rows = (r.claims || []).map(c => ({ ...c, paid: c.result?.paid, token: c.result?.token }));
  return h("div", {},
    h("div", { class: "c-bar" }, h("span", {}, `${r.total ?? 0} claimed transactions`), exportButtons("claims", rows, ["chain", "tx", "order_id", "paid", "token", "claimed_at"])),
    table([["Claimed", c => fmt(c.claimed_at)], ["Order", c => c.order_id], ["Chain", c => c.chain], ["Transaction", c => h("code", { title: c.tx }, short(c.tx))], ["Paid", c => c.paid ? `${c.paid} ${c.token || ""}` : ""],
      ["", c => h("button", { class: "btn sm", type: "button", on: { click: async () => { const x = await api("/v1/claims/release", { method: "POST", body: JSON.stringify({ chain: c.chain, tx: c.tx }) }); note(x.released ? "Claim released" : "Nothing to release", "ok"); show("claims"); } } }, "Release")]],
      rows, "No claims yet. Send claim: true with an order_id on /v1/verify."));
}

async function webhooks() {
  const r = await api("/v1/webhooks");
  const eps = r.endpoints || [];
  const url = h("input", { type: "url", placeholder: "https://example.com/paidonchain/webhook", "aria-label": "Webhook URL" });
  const log = h("div", { class: "c-log" });
  const form = h("form", { class: "c-inline", on: { submit: async e => { e.preventDefault(); const x = await api("/v1/webhooks", { method: "POST", body: JSON.stringify({ url: url.value.trim() }) }); note(x.ok ? "Endpoint added" : `${x.code}: ${x.error}`, x.ok ? "ok" : "bad"); if (x.ok) show("webhooks"); } } },
    url, h("button", { class: "btn primary", type: "submit" }, "Add endpoint"));
  const act = (label, fn) => h("button", { class: "btn sm", type: "button", on: { click: fn } }, label);
  return h("div", {},
    h("p", { class: "fine" }, "Deliveries are signed with Ed25519; verify them with ", h("a", { href: "/docs/webhooks#verify-the-signature" }, "verifyWebhook"), ". Free plan: 3 endpoints."),
    form,
    table([["URL", e => h("code", {}, e.url)], ["Events", e => e.events.join(", ")], ["Status", e => h("span", {}, pill(e.status, e.status === "disabled" ? "bad" : ""), e.disabled_reason ? h("small", {}, " " + e.disabled_reason) : null)],
      ["Failures", e => String(e.consecutive_failures)],
      ["", e => h("span", { class: "c-actions" },
        act("Test", async () => { const x = await api(`/v1/webhooks/${e.id}/test`, { method: "POST" }); note(x.ok ? "Test event queued; deliveries go out within seconds" : x.error, x.ok ? "ok" : "bad"); }),
        act("Deliveries", async () => { const x = await api(`/v1/webhooks/${e.id}/deliveries`); log.textContent = ""; log.append(h("h3", {}, "Deliveries to " + e.url), table([["Created", d => fmt(d.created_at)], ["Event", d => d.event_type], ["Status", d => pill(d.status, d.status === "failed" ? "bad" : "")], ["Attempts", d => String(d.attempts)], ["HTTP", d => d.last_status_code ?? ""], ["Error", d => d.last_error || ""], ["Next retry", d => fmt(d.next_attempt_at)]], x.deliveries || [], "No deliveries yet.")); }),
        e.status === "disabled" ? act("Re-enable", async () => { await api(`/v1/webhooks/${e.id}/enable`, { method: "POST" }); show("webhooks"); }) : null,
        act("Delete", async () => { await api(`/v1/webhooks/${e.id}`, { method: "DELETE" }); note("Endpoint deleted", "ok"); show("webhooks"); }))]],
      eps, "No endpoints yet."),
    log);
}

async function events() {
  const r = await api("/v1/events?limit=100");
  const rows = r.events || [];
  const flat = rows.map(e => ({ id: e.id, type: e.type, created_at: e.created_at, order_id: e.data?.order_id ?? e.data?.checkout?.order_id ?? "", chain: e.data?.chain ?? e.data?.checkout?.chain ?? "", tx: e.data?.tx ?? e.data?.checkout?.tx ?? "", data: e.data }));
  return h("div", {},
    h("div", { class: "c-bar" }, h("span", {}, `${rows.length} recent events`), exportButtons("events", flat, ["id", "type", "created_at", "order_id", "chain", "tx", "data"])),
    table([["Time", e => fmt(e.created_at)], ["Type", e => h("code", {}, e.type)], ["Order", e => e.order_id], ["Transaction", e => e.tx ? h("code", { title: e.tx }, short(e.tx, 6)) : ""],
      ["", e => h("button", { class: "btn sm", type: "button", on: { click: async () => { const x = await api(`/v1/events/${e.id}/replay`, { method: "POST", body: "{}" }); note(x.ok ? `Queued for ${x.queued} endpoint(s)` : x.error, x.ok ? "ok" : "bad"); } } }, "Replay")]],
      flat, "No events yet."));
}

async function watches() {
  const r = await api("/v1/watches?limit=100");
  const rows = r.watches || [];
  return h("div", {},
    h("div", { class: "c-bar" }, h("span", {}, `${rows.length} watches`), exportButtons("watches", rows, ["id", "status", "chain", "tx", "to", "token", "min_amount", "order_id", "checks", "created_at", "expires_at"])),
    table([["Created", w => fmt(w.created_at)], ["Status", w => pill(w.status, ["failed", "expired", "underpaid"].includes(w.status) ? "bad" : "")], ["Chain", w => w.chain], ["Transaction", w => h("code", { title: w.tx }, short(w.tx, 6))], ["Order", w => w.order_id || ""], ["Checks", w => String(w.checks)],
      ["", w => w.status === "watching" ? h("button", { class: "btn sm", type: "button", on: { click: async () => { await api(`/v1/watches/${w.id}/cancel`, { method: "POST" }); show("watches"); } } }, "Cancel") : ""]],
      rows, "No watches yet. POST /v1/watches, or let hosted checkouts create them."));
}

// Business quotes: private email first, public GitHub issue as an alternative; both carry only the account reference, never the key
const SUPPORT_EMAIL = "support@paidonchain.dev";
const quoteBody = ref => `Account reference (from the console, never your API key): ${ref || ""}\n\nExpected verifications per month: \n\nChains and tokens: \n\nWhat you need beyond Pro: \n`;
function quoteMail(ref) { return `mailto:${SUPPORT_EMAIL}?subject=${encodeURIComponent("Business quote request")}&body=${encodeURIComponent(quoteBody(ref))}`; }
const QUOTE_BASE = "https://github.com/orja12/paidonchain/issues/new";
function quoteURL(ref) {
  return `${QUOTE_BASE}?title=${encodeURIComponent("Business quote request")}&body=${encodeURIComponent(quoteBody(ref))}`;
}
async function billing() {
  const [r, acct] = await Promise.all([api("/v1/billing"), api("/v1/account").catch(() => ({}))]);
  if (!r.ok) return h("p", { class: "c-empty" }, r.error || "Billing is not available on this deployment.");
  const b = r.billing, pro = r.plans.find(p => p.id === "pro"), biz = r.plans.find(p => p.id === "business");
  const statusText = { free: "Free plan", active: `Active until ${fmt(b.paid_until)}`, grace: `Payment due: grace period until ${fmt(b.grace_until)}`, lapsed: "Back on Free (the last period was not renewed)" }[b.status];
  const kids = [
    h("div", { class: "c-stats" },
      h("div", { class: "stat" }, h("span", {}, "Plan"), h("b", {}, (r.plans.find(p => p.id === b.plan) || {}).name || b.plan), h("small", {}, statusText)),
      h("div", { class: "stat" }, h("span", {}, "Renewal"), h("b", {}, b.subscribed_plan ? (b.renews ? "Renewal links on" : "Cancelled") : "–"), h("small", {}, b.subscribed_plan && b.renews ? `Link arrives ${3} days before the due date` : ""))),
  ];
  if (b.pending_checkout) kids.push(h("div", { class: "c-note ok" }, b.pending_checkout.kind === "renewal" ? "Your renewal is ready: " : "Your payment link: ",
    h("a", { href: b.pending_checkout.url, target: "_blank", rel: "noopener" }, "pay with USDC or USDT"), ` (valid until ${fmt(b.pending_checkout.expires_at)}).`));
  if (b.status === "grace") kids.push(h("p", { class: "c-note bad" }, "Your period has ended. Pay the renewal link before the grace period ends to keep Pro limits."));
  const onPro = b.subscribed_plan === "pro" && ["active", "grace"].includes(b.status);
  const doUpgrade = async btn => {
    btn.disabled = true; const x = await api("/v1/billing/upgrade", { method: "POST", body: JSON.stringify({ plan: "pro" }) });
    if (x.ok) { note("Payment link ready. It opens in a new tab.", "ok"); window.open(x.checkout.url, "_blank", "noopener"); show("billing"); } else { note(`${x.code}: ${x.error}`, "bad"); btn.disabled = false; }
  };
  let up;
  if (!r.open) up = h("button", { class: "btn", type: "button", disabled: true }, "Paid plans are not open yet");
  else if (onPro && b.renews) {
    // already subscribed: show the plan, and the renewal link when it exists (paying it early adds 30 days to the current end date)
    up = h("span", { class: "c-plan-badge" }, h("span", { class: "pill live" }, "Current plan: Pro"), ` Renews by ${fmt(b.paid_until)}`);
    if (b.pending_checkout) up = h("span", { class: "c-actions" }, up, h("a", { class: "btn primary", href: b.pending_checkout.url, target: "_blank", rel: "noopener" }, "Pay renewal now (+30 days)"));
  } else if (onPro) up = h("button", { class: "btn primary", type: "button", on: { click: e => doUpgrade(e.currentTarget) } }, `Resume Pro: +30 days from ${fmt(b.paid_until)}`);
  else up = h("button", { class: "btn primary", type: "button", on: { click: e => doUpgrade(e.currentTarget) } }, `Upgrade to Pro, $${pro.price_monthly} / month`);
  let armed = false;
  const cancel = h("button", { class: "btn", type: "button", on: { click: async () => {
    if (!armed) { armed = true; cancel.textContent = "Click again to cancel renewals"; cancel.classList.add("danger"); setTimeout(() => { armed = false; cancel.textContent = "Cancel renewals"; cancel.classList.remove("danger"); }, 5000); return; }
    const x = await api("/v1/billing/cancel", { method: "POST" }); note(x.ok ? "Renewals cancelled. Your plan stays until the end of the paid period." : x.error, x.ok ? "ok" : "bad"); show("billing");
  } } }, "Cancel renewals");
  kids.push(h("div", { class: "acts" }, up, b.subscribed_plan && b.renews ? cancel : null, h("a", { class: "btn", href: "/docs/plans-billing" }, "How plans work")));
  if (!r.open) kids.push(h("p", { class: "fine" }, r.testnet ? "" : "Paid plans are opening soon. Until then every account is on Free; credits keep working."));
  if (r.testnet) kids.push(h("p", { class: "c-note" }, "Test mode: plans are paid with Base Sepolia test USDC."));
  kids.push(h("h3", {}, "Plans"), table([["Plan", p => p.name], ["Price", p => p.price_monthly != null ? (p.price_monthly === 0 ? "$0" : `$${p.price_monthly} / month`) : `from $${p.price_from} / month`],
    ["Verifications / month", p => p.limits.verifications_per_month == null ? "no cap" : p.limits.verifications_per_month.toLocaleString()], ["Webhooks", p => String(p.limits.webhook_endpoints)], ["Open checkouts", p => p.limits.active_checkouts.toLocaleString()]], r.plans, ""));
  kids.push(h("p", { class: "fine" }, `Business (from $${biz.price_from} / month) is priced by quote: email `, h("a", { href: quoteMail(acct.account_ref) }, SUPPORT_EMAIL), " (your account reference is filled in; never send your API key), or ", h("a", { href: quoteURL(acct.account_ref), target: "_blank", rel: "noopener" }, "request one publicly on GitHub"), "."));
  if (b.history.length) kids.push(h("h3", {}, "History"), table([["When", x => fmt(x.at)], ["Event", x => x.event], ["Plan", x => x.plan], ["Until", x => fmt(x.until)], ["Transaction", x => x.tx ? h("code", { title: x.tx }, short(x.tx, 6)) : ""]], [...b.history].reverse(), ""));
  return h("div", {}, ...kids);
}

const SECTIONS = { overview, billing, keys, checkouts, claims, webhooks, events, watches };
async function show(name) {
  if (!SECTIONS[name]) name = "overview";
  document.querySelectorAll("#c-tabs button").forEach(b => b.setAttribute("aria-selected", String(b.dataset.s === name)));
  const panel = $("c-panel"); panel.setAttribute("aria-busy", "true");
  try { const node = await SECTIONS[name](); panel.textContent = ""; panel.append(node); }
  catch (e) { if (key) { panel.textContent = ""; panel.append(h("p", { class: "c-empty" }, "Could not load this section: " + e.message)); } }
  panel.removeAttribute("aria-busy");
  if (location.hash !== "#" + name) history.replaceState(null, "", "#" + name);
}
function signOut() { key = ""; try { sessionStorage.removeItem(KEY); } catch {} $("c-app").hidden = true; $("c-login").hidden = false; }
async function signIn(k) {
  key = k.trim();
  const r = await fetch("/v1/account", { headers: { authorization: "Bearer " + key } });
  if (!r.ok) { $("c-login-err").textContent = r.status === 401 ? "That key was not accepted." : "The console could not reach the API. Try again."; key = ""; return; }
  try { sessionStorage.setItem(KEY, key); } catch {}
  $("c-login").hidden = true; $("c-app").hidden = false; $("c-login-err").textContent = "";
  show(location.hash.slice(1));
}
$("c-login-form").addEventListener("submit", e => { e.preventDefault(); signIn($("c-key").value); });
$("c-signout").addEventListener("click", signOut);
document.querySelectorAll("#c-tabs button").forEach(b => b.addEventListener("click", () => { note(""); show(b.dataset.s); }));
if (key) signIn(key);
