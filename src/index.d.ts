// Type declarations for paidonchain. Zero runtime dependencies.

export type ChainName = "base" | "arbitrum";
export type Finality = "latest" | "safe" | "finalized";

export interface ChainInfo {
  id: number; name: string; rpc: string; rpcs: string[];
  usdc: string; usdcDecimals: number; explorer: string;
}
export const CHAINS: Record<ChainName, ChainInfo>;
export const TRANSFER_TOPIC: string;

export type PaidOnChainErrorCode =
  | "BAD_CHAIN" | "BAD_TX" | "BAD_TO" | "BAD_TOKEN" | "BAD_AMOUNT" | "BAD_DECIMALS" | "BAD_FINALITY"
  | "BAD_CONFIRMATIONS" | "BAD_RPC" | "NO_FETCH" | "RPC_HTTP" | "RPC_ERROR" | "RPC_TIMEOUT" | "RPC_BAD_RESPONSE";
export class PaidOnChainError extends Error {
  constructor(code: PaidOnChainErrorCode | string, message: string);
  code: PaidOnChainErrorCode | string;
}

export interface VerifyOptions {
  chain?: ChainName | string;
  tx: string;
  to: string;
  minAmount: string | number;
  minConfirmations?: number;
  finality?: Finality;
  /** Custom token address. `decimals` is required for any non-canonical token. */
  token?: string;
  decimals?: number;
  /** One RPC URL or a failover list. Defaults to the chain's public RPCs. */
  rpc?: string | string[];
  timeoutMs?: number;
  fetch?: typeof fetch;
}

export type VerifyFailureCode = "NOT_FOUND" | "FAILED_TX" | "PENDING" | "NOT_FINAL" | "NO_TRANSFER" | "UNDERPAID";
export interface VerifySuccess {
  ok: true; paid: string; overpaid: boolean; from: string; senders: string[];
  confirmations: number; blockNumber: number; tx: string; chain: string;
}
export interface VerifyFailure {
  ok: false; code: VerifyFailureCode; reason: string; tx: string; chain: string;
  paid?: string; confirmations?: number; blockNumber?: number;
}
export type VerifyResult = VerifySuccess | VerifyFailure;

export function verifyPayment(options: VerifyOptions): Promise<VerifyResult>;
export function paymentURI(options: { chain?: ChainName; to: string; amount?: string | number }): string;
export function toUnits(amount: string | number, decimals?: number): bigint;
export function fromUnits(units: bigint | number | string, decimals?: number): string;

// ---- signed receipts ----
export const RECEIPT_VERSION: 1;
export const RECEIPT_DOMAIN: string;

export type ReceiptValue = string | number | boolean | null;
export interface ReceiptPayload {
  [field: string]: ReceiptValue;
}
/** Payload issued by the PaidOnChain API (fields may be added in later versions). */
export interface VerifyReceiptPayload extends ReceiptPayload {
  iss: string; chain: string; tx: string; to: string; min_amount: string; order_id: string;
  ok: boolean; code: string | null; paid: string | null; confirmations: number | null; block_number: number | null;
  checked_at: string; kid: string; v: 1;
}
export interface Receipt<P extends ReceiptPayload = VerifyReceiptPayload> {
  v: 1; alg: "EdDSA"; kid: string; payload: P; sig: string;
}

export interface Ed25519PublicJwk { kty: "OKP"; crv: "Ed25519"; x: string; kid?: string; alg?: "EdDSA"; use?: "sig"; status?: string }
export interface Ed25519PrivateJwk extends Ed25519PublicJwk { d: string }
export interface Jwks { keys: Ed25519PublicJwk[]; issuer?: string }

export type ReceiptFailureReason =
  | "MALFORMED" | "UNSUPPORTED_VERSION" | "UNSUPPORTED_ALG" | "KID_MISMATCH" | "NO_KEYS" | "UNKNOWN_KID"
  | "BAD_SIGNATURE" | "ORDER_MISMATCH" | "TX_MISMATCH" | "CHAIN_MISMATCH" | "TO_MISMATCH" | "NOT_OK"
  | "FUTURE_DATED" | "EXPIRED";

export interface CheckReceiptOptions {
  keys?: Jwks | Ed25519PublicJwk[];
  publicKey?: Ed25519PublicJwk;
  orderId?: string | number;
  tx?: string;
  chain?: string;
  to?: string;
  requireOk?: boolean;
  maxAgeSeconds?: number;
  now?: Date | number;
  clockSkewSeconds?: number;
}
export type CheckReceiptResult =
  | { valid: true; payload: VerifyReceiptPayload }
  | { valid: false; reason: ReceiptFailureReason; payload?: VerifyReceiptPayload };

export function checkVerifyReceipt(receipt: Receipt | string, options?: CheckReceiptOptions): Promise<CheckReceiptResult>;
export function signReceipt<P extends ReceiptPayload>(args: { payload: P; key: Ed25519PrivateJwk | string | CryptoKey; kid: string }): Promise<Receipt<P & { kid: string; v: 1 }>>;
export function canonicalize(payload: ReceiptPayload): string;
export function receiptSigningBytes(payload: ReceiptPayload): Uint8Array;
export function publicJwkFrom(privateJwk: Ed25519PrivateJwk | string, kid: string): Ed25519PublicJwk & { kid: string; alg: "EdDSA"; use: "sig" };
export function b64urlEncode(bytes: ArrayBuffer | Uint8Array): string;
export function b64urlDecode(str: string): Uint8Array;
