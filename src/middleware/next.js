// Next.js App Router route handlers: export const GET = withPaywall(handler, { apiKey, price: "0.01", to }). Zero dependencies.
import { createPaywall, createReceiptCheck, encodeReceipt, RECEIPT_HEADER } from "./core.js";
export { createPaywall, createReceiptCheck, requestDigest, encodeReceipt, decodeReceipt, RECEIPT_HEADER } from "./core.js";

const withReceiptHeader = (res, receipt) => {
  if (!receipt || !res || !res.headers) return res;
  try { res.headers.set(RECEIPT_HEADER, encodeReceipt(receipt)); return res; }
  catch { const h = new Headers(res.headers); h.set(RECEIPT_HEADER, encodeReceipt(receipt)); return new Response(res.body, { status: res.status, statusText: res.statusText, headers: h }); }
};

/** The paywall check itself: `const r = await paywall(opts)(request)`; send r.response unless r.paid. */
export const paywall = options => createPaywall(options);
/** The receipt check itself: `const r = await requireReceipt(opts)(request)`. */
export const requireReceipt = options => createReceiptCheck(options);

/** Wrap a route handler: unpaid requests get 402; the handler gets (request, context, payment). */
export function withPaywall(handler, options) {
  const check = createPaywall(options);
  return async (request, context) => {
    const r = await check(request);
    if (!r.paid) return r.response;
    return withReceiptHeader(await handler(request, context, r), r.receipt);
  };
}

/** Wrap a route handler: requests without a valid receipt get 402; the handler gets (request, context, payload). */
export function withReceipt(handler, options) {
  const check = createReceiptCheck(options);
  return async (request, context) => {
    const r = await check(request);
    if (!r.valid) return r.response;
    return handler(request, context, r.payload);
  };
}
