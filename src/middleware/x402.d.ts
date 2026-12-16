import type { VerifyResult } from "../index.js";

export declare const X402_VERSION: 1;
export declare const X402_PAYMENT_HEADER: "x-payment";
export declare const X402_RESPONSE_HEADER: "x-payment-response";

export interface X402PaymentRequirements {
  scheme: "exact" | string;
  network: string;
  maxAmountRequired: string;
  resource: string;
  description?: string;
  mimeType?: string;
  payTo: string;
  maxTimeoutSeconds?: number;
  asset: string;
  extra?: Record<string, unknown>;
}
export interface X402Settlement { success?: boolean; transaction: string; network?: string; payer?: string; errorReason?: string }
export interface X402PaymentPayload {
  x402Version?: number; scheme?: string; network?: string;
  payload: { signature?: string; authorization?: { from?: string; to?: string; value?: string; validAfter?: string; validBefore?: string; nonce?: string } } & Record<string, unknown>;
}
export interface X402VerifyResult {
  ok: boolean;
  code?: string;
  reason?: string;
  chain?: string;
  tx?: string;
  payer?: string | null;
  result?: VerifyResult;
}

export declare function chainForNetwork(network: string): string | null;
export declare function x402Requirements(opts: { chain?: string; payTo: string; amount: string; token?: string; resource: string; description?: string; mimeType?: string; maxTimeoutSeconds?: number; extra?: Record<string, unknown> }): X402PaymentRequirements;
export declare function x402Challenge(accepts: X402PaymentRequirements | X402PaymentRequirements[], error?: string): { x402Version: 1; accepts: X402PaymentRequirements[]; error: string };
export declare function decodePaymentHeader(value: string): X402PaymentPayload | null;
export declare function decodeSettlementHeader(value: string): X402Settlement | null;
export declare function encodeSettlementHeader(s: X402Settlement): string;
export declare function encodePaymentHeader(p: X402PaymentPayload): string;
export declare function verifyX402Settlement(opts: {
  requirements: X402PaymentRequirements;
  settlement: X402Settlement | string;
  payment?: X402PaymentPayload | string | null;
  rpc?: string | string[];
  fetch?: typeof fetch;
  minConfirmations?: number;
  finality?: "latest" | "safe" | "finalized";
  verify?: (opts: { chain: string; tx: string; to: string; minAmount: string; token: string } & Record<string, unknown>) => Promise<VerifyResult | Record<string, unknown>>;
}): Promise<X402VerifyResult>;
