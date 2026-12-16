// Express / Connect / node:http middleware: app.use("/paid", paywall({ apiKey, price: "0.01", to })). Zero dependencies.
import { createPaywall, createReceiptCheck, encodeReceipt, RECEIPT_HEADER } from "./core.js";
export { createPaywall, createReceiptCheck, requestDigest, encodeReceipt, decodeReceipt, RECEIPT_HEADER } from "./core.js";

const SKIP = new Set(["host", "connection", "content-length", "transfer-encoding", "keep-alive", "upgrade"]);
/** Node request -> Web Request (method, URL and headers; the body isn't needed for the payment check). */
export function toWebRequest(req) {
  const host = req.headers?.host || "localhost";
  const proto = req.protocol || (req.socket?.encrypted ? "https" : "http");
  const headers = new Headers();
  for (const [k, v] of Object.entries(req.headers || {})) {
    if (v == null || SKIP.has(k.toLowerCase())) continue;
    for (const x of Array.isArray(v) ? v : [v]) headers.append(k, String(x));
  }
  return new Request(`${proto}://${host}${req.originalUrl || req.url || "/"}`, { method: req.method || "GET", headers });
}
async function send(res, response) {
  res.statusCode = response.status;
  response.headers.forEach((v, k) => res.setHeader(k, v));
  res.end(await response.text());
}

/** Charge each request; req.payment holds { kind, receipt, result }; the receipt is returned in x-payment-receipt. */
export function paywall(options) {
  const check = createPaywall(options);
  return (req, res, next) => {
    check(toWebRequest(req)).then(r => {
      if (!r.paid) return send(res, r.response);
      req.payment = r;
      if (r.receipt) res.setHeader(RECEIPT_HEADER, encodeReceipt(r.receipt));
      next();
    }).catch(next);
  };
}

/** Require a valid PaidOnChain receipt in x-payment-receipt; req.paymentReceipt holds its payload. */
export function requireReceipt(options) {
  const check = createReceiptCheck(options);
  return (req, res, next) => {
    check(toWebRequest(req)).then(r => {
      if (!r.valid) return send(res, r.response);
      req.paymentReceipt = r.payload;
      next();
    }).catch(next);
  };
}
