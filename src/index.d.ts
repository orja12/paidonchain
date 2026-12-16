// Type declarations for paidonchain. Zero runtime dependencies.

/** Built-in chain keys. Any other string is accepted at runtime only for EVM chains with a custom `rpc`. */
export type ChainName =
  | "ethereum" | "base" | "arbitrum" | "optimism" | "polygon" | "avalanche" | "bnb" | "celo" | "linea" | "zksync"
  | "unichain" | "worldchain" | "ink" | "sonic" | "sei" | "hyperevm" | "monad" | "plasma" | "cronos" | "kaia"
  | "xdc" | "xlayer" | "plume" | "morph" | "solana" | "tron" | "bitcoin"
  | "ethereum-sepolia" | "base-sepolia" | "arbitrum-sepolia";
export type ChainFamily = "evm" | "solana" | "tron" | "bitcoin";
export type Finality = "latest" | "safe" | "finalized";
export type TokenKind = "native" | "bridged";

export interface TokenInfo { address: string; decimals: number; kind: TokenKind; issuer?: string; note?: string }
export interface RegistryChain {
  family: ChainFamily; id?: number; name: string; testnet?: boolean;
  native: { symbol: string; decimals: number };
  confirmations: number; finality?: Finality; finalityNote?: string; defaultToken?: string;
  rpcs: string[]; explorer: string; tokens: Record<string, TokenInfo>;
  /** Endpoints that refuse browser origins; used as server-side fallbacks only. */
  serverOnlyRpcs?: string[];
}
export interface ChainInfo extends RegistryChain {
  key: string;
  /** First RPC (compatibility with 0.2). */
  rpc: string;
  /** Canonical USDC address and decimals where the chain has issuer-native USDC (compatibility with 0.2). */
  usdc?: string; usdcDecimals?: number;
}
export const REGISTRY: Record<ChainName, RegistryChain>;
export const CHAINS: Record<ChainName, ChainInfo>;
export const NOT_SUPPORTED: Array<{ name: string; reason: string }>;
export const TRANSFER_TOPIC: string;

export type PaidOnChainErrorCode =
  | "BAD_CHAIN" | "BAD_TX" | "BAD_TO" | "BAD_TOKEN" | "BAD_AMOUNT" | "BAD_DECIMALS" | "BAD_FINALITY"
  | "BAD_CONFIRMATIONS" | "BAD_RPC" | "BRIDGED_TOKEN" | "UNSUPPORTED" | "NO_FETCH"
  | "RPC_HTTP" | "RPC_ERROR" | "RPC_TIMEOUT" | "RPC_BAD_RESPONSE";
export class PaidOnChainError extends Error {
  constructor(code: PaidOnChainErrorCode | string, message: string);
  code: PaidOnChainErrorCode | string;
}

export interface VerifyOptions {
  /** Default "base". */
  chain?: ChainName | (string & {});
  tx: string;
  to: string;
  minAmount: string | number;
  /** Default: the chain's `confirmations`. */
  minConfirmations?: number;
  /** EVM: block tag. Solana: commitment ("finalized" vs confirmed). Tron: "finalized" = solidified block. */
  finality?: Finality;
  /** "USDC" (default; "native" on Bitcoin), "USDT", "EURC", "DAI", "native", or a contract/mint address. */
  token?: string;
  /** Required for token addresses that are not in the registry. */
  decimals?: number;
  /** Accept bridged/pegged tokens (e.g. Binance-Peg USDT, USDC.e). Default false. */
  allowBridged?: boolean;
  /** One RPC URL / API base or a failover list. Defaults to the chain's public endpoints. */
  rpc?: string | string[];
  timeoutMs?: number;
  fetch?: typeof fetch;
  /** Also look up the block time on EVM chains when the RPC doesn't include it on logs (one extra call). Default false. */
  details?: boolean;
  /** With chain "mock" (tests only): the mock chain to use; default the shared one. */
  mock?: MockChain;
}

export type VerifyFailureCode = "NOT_FOUND" | "FAILED_TX" | "PENDING" | "NOT_FINAL" | "NO_TRANSFER" | "UNDERPAID";
interface VerifyBase {
  tx: string; chain: string;
  /** Token symbol or address that was checked ("native" for the chain's coin). */
  token?: string;
  /** null on Solana once finalized. */
  confirmations?: number | null;
  /** EVM, Tron and Bitcoin. */
  blockNumber?: number;
  /** Solana. */
  slot?: number;
  /** Token contract or mint that was checked; null for native coins. */
  tokenAddress?: string | null;
  decimals?: number;
  /** EVM and Bitcoin; null elsewhere. */
  blockHash?: string | null;
  /** ISO 8601, when the chain provides it (EVM only with `details: true` unless the RPC includes it). */
  blockTime?: string | null;
  /** EVM and Tron: index of the first matching transfer log. */
  logIndex?: number | null;
}
export interface VerifySuccess extends VerifyBase {
  ok: true; paid: string; overpaid: boolean; from: string | null; senders: string[];
}
export interface VerifyFailure extends VerifyBase {
  ok: false; code: VerifyFailureCode; reason: string; paid?: string;
}
export type VerifyResult = VerifySuccess | VerifyFailure;

export function verifyPayment(options: VerifyOptions): Promise<VerifyResult>;
/** EIP-681 (EVM), Solana Pay (Solana) or BIP-21 (Bitcoin). Throws UNSUPPORTED on Tron. */
export function paymentURI(options: { chain?: ChainName | (string & {}); to: string; amount?: string | number; token?: string; allowBridged?: boolean }): string;
export function resolveToken(chain: ChainInfo, token?: string, decimals?: number, allowBridged?: boolean): { symbol: string; address: string | null; decimals: number; kind: TokenKind | "custom"; issuer: string | null };
export interface ChainSummary {
  key: string; name: string; family: ChainFamily; chainId: number | null; testnet: boolean;
  confirmations: number | null; finality: Finality; finalityNote: string | null;
  native: { symbol: string; decimals: number }; explorer: string;
  tokens: Array<{ symbol: string; address: string; decimals: number; kind: TokenKind; issuer?: string; note: string | null }>;
}
export function listChains(): ChainSummary[];
export function toUnits(amount: string | number, decimals?: number): bigint;
export function fromUnits(units: bigint | number | string, decimals?: number): string;
/** Validate a Tron base58check address; returns the 20-byte hex body or null. */
export function tronAddressToHex(address: string): Promise<string | null>;
/** Convert a 20-byte hex address to a Tron base58check address, or null. */
export function tronHexToAddress(hex: string): Promise<string | null>;

// ---- signed receipts ----
export const RECEIPT_VERSION: 1;
export const RECEIPT_VERSIONS: readonly [1, 2];
export const RECEIPT_DOMAIN: string;
export const RECEIPT_DOMAIN_V2: string;
export const STATEMENT_DOMAIN: string;

export type ReceiptValue = string | number | boolean | null;
export interface ReceiptPayload {
  [field: string]: ReceiptValue;
}
/** Version 1 payload issued by the PaidOnChain API. */
export interface VerifyReceiptPayloadV1 extends ReceiptPayload {
  iss: string; chain: string; tx: string; to: string; min_amount: string; order_id: string;
  /** Present on receipts issued from API version 2026-12-15; older receipts omit it. */
  token: string;
  ok: boolean; code: string | null; paid: string | null; confirmations: number | null; block_number: number | null;
  checked_at: string; kid: string; v: 1;
}
/** Version 2 payload: audit fields (null where the chain doesn't provide them) and the journal position. */
export interface VerifyReceiptPayloadV2 extends ReceiptPayload {
  iss: string; chain: string; tx: string; to: string; min_amount: string; order_id: string | null; token: string;
  ok: boolean; code: string | null; paid: string | null; confirmations: number | null; block_number: number | null;
  token_address: string | null; decimals: number | null; from: string | null; senders: string | null; slot: number | null;
  block_hash: string | null; block_time: string | null; log_index: number | null; finality: "confirmed" | "finalized";
  account: string | null; request_digest: string | null;
  /** seq counts up per account; prev is the hash of the previous receipt (null for the first). Both null when issued without a journal. */
  seq: number | null; prev: string | null;
  checked_at: string; kid: string; v: 2;
}
export type VerifyReceiptPayload = VerifyReceiptPayloadV1 | VerifyReceiptPayloadV2;
export interface Receipt<P extends ReceiptPayload = VerifyReceiptPayload> {
  v: 1 | 2; alg: "EdDSA"; kid: string; payload: P; sig: string;
}

export interface Ed25519PublicJwk { kty: "OKP"; crv: "Ed25519"; x: string; kid?: string; alg?: "EdDSA"; use?: "sig"; status?: string }
export interface Ed25519PrivateJwk extends Ed25519PublicJwk { d: string }
export interface Jwks { keys: Ed25519PublicJwk[]; issuer?: string }

export type ReceiptFailureReason =
  | "MALFORMED" | "UNSUPPORTED_VERSION" | "UNSUPPORTED_ALG" | "KID_MISMATCH" | "NO_KEYS" | "UNKNOWN_KID"
  | "BAD_SIGNATURE" | "ORDER_MISMATCH" | "TX_MISMATCH" | "CHAIN_MISMATCH" | "TO_MISMATCH" | "NOT_OK"
  | "FUTURE_DATED" | "EXPIRED";
export type ChainFailureReason = ReceiptFailureReason | "NOT_CHAINED" | "SEQ_GAP" | "PREV_MISMATCH";
export type StatementFailureReason = ChainFailureReason | "COUNT_MISMATCH" | "RANGE_MISMATCH" | "HEAD_MISMATCH" | "ROOT_MISMATCH";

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
export function signReceipt<P extends ReceiptPayload>(args: { payload: P; key: Ed25519PrivateJwk | string | CryptoKey; kid: string; v?: 1 | 2 }): Promise<Receipt<P & { kid: string; v: 1 | 2 }>>;
/** SHA-256 (hex) over a receipt's signing bytes, a newline and its signature: the value the next receipt's `prev` names. */
export function receiptHash(receipt: Receipt<ReceiptPayload> | string): Promise<string>;
/** RFC 6962-style Merkle root (hex) over receipt hashes. */
export function merkleRoot(hashes: string[]): Promise<string>;
export function verifyReceiptChain(receipts: Array<Receipt<ReceiptPayload> | string>, options: { keys?: Jwks | Ed25519PublicJwk[]; publicKey?: Ed25519PublicJwk; prev?: string | null }):
  Promise<{ valid: true; count: number; first_seq: number | null; last_seq: number | null; head: string | null } | { valid: false; reason: ChainFailureReason | "MALFORMED"; index: number }>;
export interface StatementPayload extends ReceiptPayload {
  type: "statement"; iss: string; account: string | null; period: string; count: number; from_seq: number | null; to_seq: number | null;
  prev: string | null; head: string | null; merkle_root: string; complete: boolean; issued_at: string; kid: string; v: 1;
}
export interface Statement { v: 1; alg: "EdDSA"; kid: string; payload: StatementPayload; sig: string }
export function signStatement(args: { payload: Omit<StatementPayload, "type" | "kid" | "v">; key: Ed25519PrivateJwk | string | CryptoKey; kid: string }): Promise<Statement>;
export function checkStatement(statement: Statement | string, options: { keys?: Jwks | Ed25519PublicJwk[]; publicKey?: Ed25519PublicJwk; receipts?: Array<Receipt<ReceiptPayload> | string> }):
  Promise<{ valid: true; payload: StatementPayload } | { valid: false; reason: StatementFailureReason; payload?: StatementPayload }>;
export function canonicalize(payload: ReceiptPayload): string;
export function receiptSigningBytes(payload: ReceiptPayload): Uint8Array;
export function publicJwkFrom(privateJwk: Ed25519PrivateJwk | string, kid: string): Ed25519PublicJwk & { kid: string; alg: "EdDSA"; use: "sig" };
export function b64urlEncode(bytes: ArrayBuffer | Uint8Array): string;
export function b64urlDecode(str: string): Uint8Array;

// ---- webhooks ----
export const WEBHOOK_DOMAIN: string;
export function webhookSigningBytes(timestamp: number, body: string): Uint8Array;
/** Sign a raw body; returns the `paidonchain-signature` header value: t=<unix>,kid=<kid>,v1=<base64url>. */
export function signWebhook(options: { body: string; key: Ed25519PrivateJwk | string | CryptoKey; kid: string; timestamp?: number }): Promise<string>;
export function parseSignatureHeader(header: string): { t: number; kid: string; sig: string } | null;
export type WebhookFailureReason = "MALFORMED" | "NO_KEYS" | "UNKNOWN_KID" | "BAD_SIGNATURE" | "TIMESTAMP_OUT_OF_RANGE";
export interface WebhookEvent<T = Record<string, unknown>> {
  id: string; type: string; created_at: string; api_version: string; data: T;
}
/** Verify a delivery. Pass the RAW body string exactly as received. Never throws for bad input. */
export function verifyWebhook<T = Record<string, unknown>>(options: {
  body: string; signature: string | null | undefined; keys?: Jwks | Ed25519PublicJwk[]; publicKey?: Ed25519PublicJwk;
  toleranceSeconds?: number; now?: Date | number;
}): Promise<{ valid: true; event: WebhookEvent<T> } | { valid: false; reason: WebhookFailureReason }>;

// ---- mock chain (tests only) ----
export const MOCK_CHAIN: "mock";
export const MOCK_USDC: string;
export const MOCK_FAKE_USDC: string;
export interface MockChain {
  readonly rpc: string;
  readonly head: number;
  /** Mine empty blocks (adds confirmations). Returns the new head. */
  mine(blocks?: number): number;
  /** Send a payment and return its transaction hash. token: "USDC" (default), "native", or "fake" (a look-alike contract). */
  pay(payment: { to: string; amount?: string | number; token?: "USDC" | "native" | "fake"; from?: string; parts?: Array<string | number> }): string;
  /** The transaction now reverts. */
  fail(tx: string): void;
  /** The transaction disappears (reorg). */
  drop(tx: string): void;
  fetch: typeof fetch;
}
export function createMockChain(options?: { finalizedLag?: number; startBlock?: number; blockTime?: number }): MockChain;
export function defaultMockChain(): MockChain;
export function resetMockChain(): MockChain;

