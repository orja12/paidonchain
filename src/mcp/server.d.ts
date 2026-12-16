/** Protocol versions this MCP server negotiates, newest first. */
export declare const PROTOCOL_VERSIONS: readonly string[];
/** Default hosted API origin. */
export declare const DEFAULT_API: "https://paidonchain.dev";

export interface McpTool {
  name: string;
  title?: string;
  description: string;
  inputSchema: Record<string, unknown>;
  annotations?: Record<string, unknown>;
}
export interface McpMessage { jsonrpc: "2.0"; id?: string | number | null; method?: string; params?: Record<string, unknown>; [k: string]: unknown }
export interface McpResponse { jsonrpc: "2.0"; id: string | number | null; result?: unknown; error?: { code: number; message: string; data?: unknown } }

export interface McpServerOptions {
  /** Enables create_checkout, top_up, meter_balance and hosted verification. */
  apiKey?: string | null;
  /** Hosted API origin (default https://paidonchain.dev). */
  api?: string;
  fetch?: typeof fetch;
  /** Server name and version reported to the client. */
  name?: string;
  version?: string;
  /** JWKS used by check_receipt (fetched from the API when omitted). */
  keys?: { keys: Record<string, unknown>[] } | null;
}
export interface McpServer {
  /** Handle one JSON-RPC message; resolves to the response, or null for notifications. */
  handle(message: McpMessage): Promise<McpResponse | null>;
  tools: McpTool[];
}
export declare function createMcpServer(options?: McpServerOptions): McpServer;
