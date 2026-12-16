import type { Receipt, ReceiptPayload, Jwks, Ed25519PublicJwk } from "../index.js";

export const DEFAULT_API: string;
export const RECEIPT_HEADER: "x-payment-receipt";

export interface PaywallOptions {
  /** Your PaidOnChain API key (server-side only). */
  apiKey: string;
  /** Price per request as a decimal string, e.g. "0.01". */
  price: string;
  /** "auto" (default): a spend token if the request has one, else a transfer. */
  mode?: "auto" | "meter" | "transfer";
  /** Your receiving address (required unless mode is "meter"). */
  to?: string;
  chain?: string;
  token?: string;
  unit?: "USD" | "EUR";
  /** Bind payments to something else than "<METHOD> <path>?<query>". Must return 64 lowercase hex characters. */
  digest?: (request: Request) => Promise<string> | string;
  api?: string;
  fetch?: typeof fetch;
  timeoutMs?: number;
}
export type PaywallResult =
  | { paid: true; kind: "meter" | "transfer"; receipt: Receipt<ReceiptPayload> | null; result: Record<string, unknown> }
  | { paid: false; response: Response };
export function createPaywall(options: PaywallOptions): (request: Request) => Promise<PaywallResult>;

export interface ReceiptCheckOptions {
  keys?: Jwks | Ed25519PublicJwk[];
  jwksUrl?: string;
  orderId?: (request: Request) => string | Promise<string>;
  bindDigest?: boolean;
  requireOk?: boolean;
  maxAgeSeconds?: number;
  header?: string;
  fetch?: typeof fetch;
}
export type ReceiptCheckResult =
  | { valid: true; payload: ReceiptPayload; receipt: Receipt<ReceiptPayload> }
  | { valid: false; response: Response };
export function createReceiptCheck(options?: ReceiptCheckOptions): (request: Request) => Promise<ReceiptCheckResult>;

export function requestDigest(request: Request): Promise<string>;
export function sha256Hex(s: string): Promise<string>;
export function encodeReceipt(receipt: Receipt<ReceiptPayload>): string;
export function decodeReceipt(value: string): Receipt<ReceiptPayload> | null;
