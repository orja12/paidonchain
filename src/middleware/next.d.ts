export * from "./core.js";
import type { PaywallOptions, ReceiptCheckOptions, PaywallResult, ReceiptCheckResult } from "./core.js";
import type { ReceiptPayload } from "../index.js";
export function paywall(options: PaywallOptions): (request: Request) => Promise<PaywallResult>;
export function requireReceipt(options?: ReceiptCheckOptions): (request: Request) => Promise<ReceiptCheckResult>;
export function withPaywall<C = unknown>(handler: (request: Request, context: C, payment: Extract<PaywallResult, { paid: true }>) => Response | Promise<Response>, options: PaywallOptions): (request: Request, context: C) => Promise<Response>;
export function withReceipt<C = unknown>(handler: (request: Request, context: C, payload: ReceiptPayload) => Response | Promise<Response>, options?: ReceiptCheckOptions): (request: Request, context: C) => Promise<Response>;
