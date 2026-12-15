// Playground helpers without DOM: receipt files, pre-filled links. Pure functions, unit-tested.

export const MAX_RECEIPT_BYTES = 256 * 1024;
const isReceipt = x => !!x && typeof x === "object" && !Array.isArray(x) && typeof x.sig === "string" && x.payload && typeof x.payload === "object";

/**
 * Finds the receipt in a dropped or uploaded JSON file. Accepts a bare receipt (what the receipt page
 * downloads), a saved API response ({ receipt }), a checkout ({ checkout: { receipt } }) or a
 * one-item list of those.
 * @returns {{ receipt: object } | { error: string }}
 */
export function extractReceipt(text) {
  let j;
  try { j = JSON.parse(String(text).replace(/^﻿/, "")); } catch { return { error: "That file isn't valid JSON." }; }
  const found = [];
  const visit = x => {
    if (isReceipt(x)) return found.push(x);
    if (!x || typeof x !== "object") return;
    if (Array.isArray(x)) return x.forEach(visit);
    if (isReceipt(x.receipt)) return found.push(x.receipt);
    if (x.checkout && isReceipt(x.checkout.receipt)) return found.push(x.checkout.receipt);
  };
  visit(j);
  if (found.length === 1) return { receipt: found[0] };
  if (found.length > 1) return { error: `That file holds ${found.length} receipts. Paste the one you want to check.` };
  return { error: "No PaidOnChain receipt found in that file (it needs \"payload\" and \"sig\")." };
}

// URL parameters the playground understands. API keys are never read from or written to links.
const ADV = ["bridged", "confirmations", "finality"];
const FINALITY = ["latest", "safe", "finalized"];
export const SECRET_PARAMS = ["key", "api_key", "apikey", "token_key", "authorization", "bearer"];
const clip = (v, n) => (v.length > n ? null : v);

/**
 * @returns {{ values: Record<string, string|boolean>, advanced: boolean, ignored: string[], hadSecret: boolean, any: boolean }}
 */
export function parsePlaygroundParams(search, registry) {
  const q = new URLSearchParams(search);
  const values = {}, ignored = [];
  const take = (name, ...aliases) => { for (const n of [name, ...aliases]) { const v = q.get(n); if (v != null && v.trim() !== "") return v.trim(); } return null; };
  const chain = take("chain");
  if (chain != null) { if (Object.prototype.hasOwnProperty.call(registry, chain)) values.chain = chain; else ignored.push("chain"); }
  const token = take("token");
  if (token != null) { if (/^[A-Za-z0-9.]{1,16}$/.test(token)) values.token = token; else ignored.push("token"); }
  const tx = take("tx");
  if (tx != null) { if (clip(tx, 300)) values.tx = tx; else ignored.push("tx"); }
  const to = take("to");
  if (to != null) { if (/^[A-Za-z0-9:]{1,128}$/.test(to)) values.to = to; else ignored.push("to"); }
  const min = take("min", "min_amount", "amount");
  if (min != null) { if (/^\d{1,30}(\.\d{1,30})?$/.test(min)) values.min = min; else ignored.push("min"); }
  const b = take("bridged", "allow_bridged");
  if (b != null) { if (/^(1|true|yes|on)$/i.test(b)) values.bridged = true; else if (/^(0|false|no|off)$/i.test(b)) values.bridged = false; else ignored.push("bridged"); }
  const c = take("confirmations", "min_confirmations");
  if (c != null) { if (/^\d{1,2}$/.test(c) && +c <= 64) values.confirmations = String(+c); else ignored.push("confirmations"); }
  const f = take("finality");
  if (f != null) { if (FINALITY.includes(f)) values.finality = f; else ignored.push("finality"); }
  const hadSecret = SECRET_PARAMS.some(k => q.has(k));
  const advanced = ADV.some(k => k in values && !(k === "bridged" && values.bridged === false) && !(k === "finality" && values.finality === "latest"));
  return { values, advanced, ignored, hadSecret, any: Object.keys(values).length > 0 };
}

/** Builds the query string for a shareable link. Never includes an API key, order_id or claim. */
export function shareQuery(v) {
  const q = new URLSearchParams();
  for (const k of ["chain", "token", "tx", "to", "min"]) if (v[k]) q.set(k, String(v[k]));
  if (v.bridged) q.set("bridged", "1");
  if (v.confirmations !== undefined && v.confirmations !== "") q.set("confirmations", String(v.confirmations));
  if (v.finality && v.finality !== "latest") q.set("finality", v.finality);
  return q.toString();
}

/** Removes secret-looking parameters from a URL's query (used to clean the address bar). Returns the cleaned search. */
export function withoutSecrets(search) {
  const q = new URLSearchParams(search);
  for (const k of SECRET_PARAMS) q.delete(k);
  const s = q.toString();
  return s ? "?" + s : "";
}
