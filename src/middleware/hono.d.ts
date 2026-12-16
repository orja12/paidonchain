export * from "./core.js";
import type { PaywallOptions, ReceiptCheckOptions } from "./core.js";
/** Hono middleware (typed loosely so Hono is not a dependency). */
type HonoMiddleware = (c: any, next: () => Promise<void>) => Promise<Response | void>;
export function paywall(options: PaywallOptions): HonoMiddleware;
export function requireReceipt(options?: ReceiptCheckOptions): HonoMiddleware;
