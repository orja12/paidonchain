// Hono middleware: app.use("/paid/*", paywall({ apiKey, price: "0.01", to })). Zero dependencies (Hono is not imported).
import { createPaywall, createReceiptCheck, encodeReceipt, RECEIPT_HEADER } from "./core.js";
export { createPaywall, createReceiptCheck, requestDigest, encodeReceipt, decodeReceipt, RECEIPT_HEADER } from "./core.js";

/** Charge each request; c.get("payment") holds { kind, receipt, result }; the receipt is returned in x-payment-receipt. */
export function paywall(options) {
  const check = createPaywall(options);
  return async (c, next) => {
    const r = await check(c.req.raw);
    if (!r.paid) return r.response;
    c.set("payment", r);
    await next();
    if (r.receipt) c.header(RECEIPT_HEADER, encodeReceipt(r.receipt));
  };
}

/** Require a valid PaidOnChain receipt in x-payment-receipt; c.get("paymentReceipt") holds its payload. */
export function requireReceipt(options) {
  const check = createReceiptCheck(options);
  return async (c, next) => {
    const r = await check(c.req.raw);
    if (!r.valid) return r.response;
    c.set("paymentReceipt", r.payload);
    await next();
  };
}
