// Deterministic in-memory chain for tests: `verifyPayment({ chain: "mock", ... })` or createMockChain().
//
// It speaks just enough EVM JSON-RPC (blocks, receipts, transactions, the `finalized` tag) for the real
// EVM verifier to run against it, so tests exercise the same code paths as production: confirmations,
// finality, underpayment, failed and reorganized transactions, fake tokens and native transfers.
// Test use only. The hosted API never accepts chain "mock".

export const MOCK_CHAIN = "mock";
export const MOCK_USDC = "0x00000000000000000000000000000000000c0de1";
export const MOCK_FAKE_USDC = "0x00000000000000000000000000000000000bad01";
export const MOCK_RPC = "https://mock.paidonchain.invalid/rpc";
const TRANSFER = "0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef";
const DEFAULT_FROM = "0x" + "11".repeat(20);

const hex = n => "0x" + BigInt(n).toString(16);
const pad = a => "0x" + String(a).toLowerCase().slice(2).padStart(64, "0");
function units(amount, decimals) {
  const s = String(amount);
  if (!/^\d+(\.\d+)?$/.test(s)) throw new Error("mock: amount must be a decimal string");
  const [w, f = ""] = s.split(".");
  if (f.length > decimals) throw new Error(`mock: at most ${decimals} decimals`);
  return BigInt(w + f.padEnd(decimals, "0"));
}

/**
 * A fresh mock chain. Every payment is mined in its own block; `head` advances with each payment and with mine().
 * options: { finalizedLag = 2 (blocks behind head that count as finalized), startBlock = 100, blockTime = 1735689600 (unix s) }
 */
export function createMockChain({ finalizedLag = 2, startBlock = 100, blockTime = 1735689600 } = {}) {
  let head = startBlock, n = 0;
  const txs = new Map();
  const blockHash = b => "0x" + b.toString(16).padStart(64, "0").replace(/^0/, "b");
  const chain = {
    rpc: MOCK_RPC,
    get head() { return head; },
    /** Mine `blocks` empty blocks (adds confirmations). */
    mine(blocks = 1) { head += blocks; return head; },
    /**
     * Send a payment; returns its transaction hash. token: "USDC" (default), "native", or "fake" (a look-alike token contract).
     * parts: split the amount into several transfer logs (e.g. [10, 9]) to test summing.
     */
    pay({ to, amount, token = "USDC", from = DEFAULT_FROM, parts = null } = {}) {
      if (!/^0x[0-9a-fA-F]{40}$/.test(String(to))) throw new Error("mock: to must be a 0x address");
      const decimals = token === "native" ? 18 : 6;
      n += 1; head += 1;
      const tx = "0x" + n.toString(16).padStart(8, "0") + "c0ffee".padEnd(56, "0");
      const amounts = parts ? parts.map(p => units(p, decimals)) : [units(amount, decimals)];
      txs.set(tx, { to: to.toLowerCase(), from: from.toLowerCase(), token, amounts, block: head, status: 1 });
      return tx;
    },
    /** The transaction now reverts (as if it was re-mined and failed). */
    fail(tx) { const t = txs.get(tx); if (t) t.status = 0; },
    /** The transaction disappears (a reorg dropped it). */
    drop(tx) { txs.delete(tx); },
    /** A fetch implementation answering the JSON-RPC calls verifyPayment makes. */
    fetch: async (_url, init) => {
      const { id = 1, method, params = [] } = JSON.parse(init.body);
      const ok = result => new Response(JSON.stringify({ jsonrpc: "2.0", id, result }), { headers: { "content-type": "application/json" } });
      if (method === "eth_blockNumber") return ok(hex(head));
      if (method === "eth_getBlockByNumber") {
        const tag = params[0];
        const num = tag === "finalized" ? Math.max(head - finalizedLag, 0) : tag === "safe" ? Math.max(head - 1, 0) : tag === "latest" ? head : Number(BigInt(tag));
        return ok({ number: hex(num), hash: blockHash(num), timestamp: hex(blockTime + num * 2) });
      }
      const t = txs.get(String(params[0]).toLowerCase());
      if (method === "eth_getTransactionReceipt") {
        if (!t) return ok(null);
        const token = t.token === "fake" ? MOCK_FAKE_USDC : MOCK_USDC;
        const logs = t.token === "native" ? [] : t.amounts.map((a, i) => ({ address: token, logIndex: hex(i), topics: [TRANSFER, pad(t.from), pad(t.to)], data: "0x" + a.toString(16).padStart(64, "0") }));
        return ok({ transactionHash: params[0], status: t.status ? "0x1" : "0x0", blockNumber: hex(t.block), blockHash: blockHash(t.block), logs });
      }
      if (method === "eth_getTransactionByHash") {
        if (!t) return ok(null);
        const value = t.token === "native" ? t.amounts.reduce((a, b) => a + b, 0n) : 0n;
        return ok({ hash: params[0], from: t.from, to: t.token === "native" ? t.to : MOCK_USDC, value: hex(value), blockNumber: hex(t.block) });
      }
      return new Response(JSON.stringify({ jsonrpc: "2.0", id, error: { code: -32601, message: "mock: method not supported" } }));
    },
  };
  return chain;
}

/** The chain description verifyPayment uses for chain "mock". */
export const MOCK_CHAIN_INFO = Object.freeze({
  key: MOCK_CHAIN, family: "evm", name: "Mock chain (tests only)", id: 31337, rpcs: [MOCK_RPC], confirmations: 1, testnet: true,
  native: { symbol: "ETH", decimals: 18 },
  tokens: { USDC: { address: MOCK_USDC, decimals: 6, kind: "native", issuer: "Mock" } },
});

let defaultChain = null;
/** The shared mock chain used when verifyPayment({ chain: "mock" }) gets no `mock` option. */
export function defaultMockChain() { return (defaultChain ??= createMockChain()); }
/** Start the shared mock chain over (between tests). */
export function resetMockChain() { defaultChain = createMockChain(); return defaultChain; }
