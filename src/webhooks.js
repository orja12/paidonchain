// Webhook signatures: Ed25519 over a domain-separated string, verifiable with the issuer's public JWKS.
// Header format:  paidonchain-signature: t=<unix seconds>,kid=<key id>,v1=<base64url signature>
// Signed bytes:   "paidonchain-webhook-v1\n" + t + "\n" + <raw request body>
import { b64urlEncode, b64urlDecode, importPrivate, importPublic } from "./receipts.js";

export const WEBHOOK_DOMAIN = "paidonchain-webhook-v1\n";
const ED = { name: "Ed25519" };
const enc = s => new TextEncoder().encode(s);

export function webhookSigningBytes(timestamp, body) {
  return enc(WEBHOOK_DOMAIN + String(timestamp) + "\n" + body);
}

/** Sign a raw body; returns the paidonchain-signature header value. */
export async function signWebhook({ body, key, kid, timestamp = Math.floor(Date.now() / 1000) }) {
  if (typeof body !== "string") throw new Error("body must be the exact string that is sent");
  if (typeof kid !== "string" || !/^[A-Za-z0-9._:-]{1,64}$/.test(kid)) throw new Error("kid must be 1-64 characters [A-Za-z0-9._:-]");
  const sig = await globalThis.crypto.subtle.sign(ED, await importPrivate(key), webhookSigningBytes(timestamp, body));
  return `t=${timestamp},kid=${kid},v1=${b64urlEncode(sig)}`;
}

export function parseSignatureHeader(h) {
  if (typeof h !== "string" || h.length > 512) return null;
  const parts = Object.fromEntries(h.split(",").map(p => p.trim().split("=")).filter(x => x.length === 2));
  if (!/^\d{1,12}$/.test(parts.t || "") || !parts.kid || !parts.v1) return null;
  return { t: Number(parts.t), kid: parts.kid, sig: parts.v1 };
}

/**
 * Verify a webhook delivery. Pass the RAW body string exactly as received (before JSON.parse).
 * Returns { valid: true, event } or { valid: false, reason }. Never throws for bad input.
 * reasons: MALFORMED, NO_KEYS, UNKNOWN_KID, BAD_SIGNATURE, TIMESTAMP_OUT_OF_RANGE
 */
export async function verifyWebhook({ body, signature, keys, publicKey, toleranceSeconds = 300, now = Date.now() }) {
  const h = parseSignatureHeader(signature);
  if (!h || typeof body !== "string") return { valid: false, reason: "MALFORMED" };
  const list = publicKey ? [publicKey] : Array.isArray(keys) ? keys : keys && Array.isArray(keys.keys) ? keys.keys : null;
  if (!list) return { valid: false, reason: "NO_KEYS" };
  const jwk = list.find(k => k && (k.kid === h.kid || (publicKey && k.kid == null)));
  if (!jwk) return { valid: false, reason: "UNKNOWN_KID" };
  let ok = false;
  try { ok = await globalThis.crypto.subtle.verify(ED, await importPublic(jwk), b64urlDecode(h.sig), webhookSigningBytes(h.t, body)); }
  catch { return { valid: false, reason: "BAD_SIGNATURE" }; }
  if (!ok) return { valid: false, reason: "BAD_SIGNATURE" };
  const nowS = Math.floor((now instanceof Date ? now.getTime() : Number(now)) / 1000);
  if (Math.abs(nowS - h.t) > toleranceSeconds) return { valid: false, reason: "TIMESTAMP_OUT_OF_RANGE" };
  let event;
  try { event = JSON.parse(body); } catch { return { valid: false, reason: "MALFORMED" }; }
  return { valid: true, event };
}
