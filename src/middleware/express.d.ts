export * from "./core.js";
import type { PaywallOptions, ReceiptCheckOptions } from "./core.js";
/** Express / Connect / node:http middleware (typed loosely so Express is not a dependency). */
type NodeMiddleware = (req: any, res: any, next: (err?: unknown) => void) => void;
export function paywall(options: PaywallOptions): NodeMiddleware;
export function requireReceipt(options?: ReceiptCheckOptions): NodeMiddleware;
export function toWebRequest(req: any): Request;
