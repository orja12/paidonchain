// v0.3 multi-chain: registry integrity, token resolution, and adapters for EVM (any chain + native),
// Solana, Tron and Bitcoin. Fixtures mirror real mainnet responses captured on 2026-12-14.
import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { verifyPayment, paymentURI, resolveToken, listChains, CHAINS, REGISTRY, TRANSFER_TOPIC, PaidOnChainError } from "../src/index.js";
import { tronAddressToHex, base58Decode, isSolanaAddress } from "../src/base58.js";

const code = async (p, c) => { try { await p; assert.fail("expected " + c); } catch (e) { assert.ok(e instanceof PaidOnChainError, String(e)); assert.equal(e.code, c, e.message); } };
const rpcMock = handler => async (url, opts) => {
  const b = opts.body ? JSON.parse(opts.body) : null;
  const r = await handler(b && b.method, b && b.params, url, b);
  if (r instanceof Response) return r;
  return new Response(JSON.stringify(b && b.jsonrpc ? { jsonrpc: "2.0", id: 1, result: r } : r));
};
// base58check encoder for test fixtures (Tron addresses)
const ALPH = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
const b58 = buf => { let n = BigInt("0x" + Buffer.from(buf).toString("hex")), s = ""; while (n > 0n) { s = ALPH[Number(n % 58n)] + s; n /= 58n; } for (const x of buf) { if (x === 0) s = "1" + s; else break; } return s; };
const sha = b => createHash("sha256").update(b).digest();
const tronAddr = hex20 => { const p = Buffer.from("41" + hex20, "hex"); return b58(Buffer.concat([p, sha(sha(p)).subarray(0, 4)])); };

test("registry integrity: ids, addresses, decimals, kinds, RPCs", () => {
  const ids = new Set();
  for (const [k, c] of Object.entries(REGISTRY)) {
    assert.ok(["evm", "solana", "tron", "bitcoin", "monero"].includes(c.family), k);
    assert.ok(c.rpcs.length >= 1 && c.rpcs.every(u => /^https:\/\//.test(u)), k + " rpcs");
    assert.ok(/^https:\/\//.test(c.explorer), k + " explorer");
    if (c.family === "evm") { assert.ok(Number.isInteger(c.id) && !ids.has(c.id), k + " chain id"); ids.add(c.id); assert.ok(c.confirmations >= 1, k); }
    for (const [sym, t] of Object.entries(c.tokens)) {
      assert.ok(["native", "bridged"].includes(t.kind), k + sym);
      assert.ok(Number.isInteger(t.decimals) && t.decimals >= 0 && t.decimals <= 18, k + sym);
      assert.ok(t.issuer, k + sym + " issuer");
      if (c.family === "evm") assert.match(t.address, /^0x[0-9a-fA-F]{40}$/, k + sym);
      if (c.family === "solana") assert.ok(isSolanaAddress(t.address), k + sym);
      if (t.kind === "bridged") assert.ok(t.note, k + sym + " bridged tokens explain themselves");
    }
  }
  assert.equal(REGISTRY.bnb.tokens.USDT.decimals, 18, "Binance-Peg USDT has 18 decimals");
  assert.equal(REGISTRY.bnb.tokens.USDT.kind, "bridged");
  assert.equal(REGISTRY.ethereum.tokens.DAI.decimals, 18);
  assert.ok(listChains().length === Object.keys(REGISTRY).length);
  assert.ok(Object.values(REGISTRY).filter(c => c.family === "evm" && !c.testnet).length >= 20, "at least 20 EVM mainnets");
});

test("token resolution: symbols, native, bridged opt-in, custom, decimals checks", () => {
  assert.equal(resolveToken(CHAINS.ethereum, "usdt").address, "0xdac17f958d2ee523a2206206994597c13d831ec7");
  assert.equal(resolveToken(CHAINS.base, undefined).symbol, "USDC");
  assert.deepEqual(resolveToken(CHAINS.polygon, "native"), { symbol: "POL", address: null, decimals: 18, kind: "native", issuer: "protocol" });
  assert.throws(() => resolveToken(CHAINS.bnb, "USDT"), e => e.code === "BRIDGED_TOKEN");
  assert.equal(resolveToken(CHAINS.bnb, "USDT", undefined, true).decimals, 18);
  assert.throws(() => resolveToken(CHAINS.bnb, undefined), e => e.code === "BRIDGED_TOKEN", "default USDC on BNB is Binance-Peg");
  assert.throws(() => resolveToken(CHAINS.kaia, undefined), e => e.code === "BAD_TOKEN" && /USDT/.test(e.message));
  assert.throws(() => resolveToken(CHAINS.arbitrum, "0xFF970A61A04b1cA14834A43f5dE4533eBDDB5CC8"), e => e.code === "BRIDGED_TOKEN", "bridged by address is still bridged");
  assert.throws(() => resolveToken(CHAINS.ethereum, "DAI", 6), e => e.code === "BAD_DECIMALS");
  assert.throws(() => resolveToken(CHAINS.ethereum, "0x" + "77".repeat(20)), e => e.code === "BAD_DECIMALS");
  assert.equal(resolveToken(CHAINS.ethereum, "0x" + "77".repeat(20), 18).kind, "custom");
  assert.equal(resolveToken(CHAINS.solana, "USDC").address, "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v");
  assert.throws(() => resolveToken(CHAINS.tron, "native"), e => e.code === "BAD_TOKEN");
  assert.throws(() => resolveToken(CHAINS.base, "DOGE"), e => e.code === "BAD_TOKEN");
});

// ---------- EVM on other chains + native coin
const TX = "0x" + "ab".repeat(32), ME = "0x" + "22".repeat(20);
const pad = a => "0x" + a.toLowerCase().slice(2).padStart(64, "0");
test("EVM: USDT on Ethereum with the chain's default confirmations (12)", async () => {
  const usdt = CHAINS.ethereum.tokens.USDT.address;
  const rc = { transactionHash: TX, status: "0x1", blockNumber: "0x64", logs: [{ address: usdt, topics: [TRANSFER_TOPIC, pad("0x" + "11".repeat(20)), pad(ME)], data: "0x" + (25e6).toString(16) }] };
  const mk = head => rpcMock(m => m === "eth_blockNumber" ? head : rc);
  const pending = await verifyPayment({ chain: "ethereum", token: "USDT", tx: TX, to: ME, minAmount: "25", fetch: mk("0x6e") });
  assert.equal(pending.code, "PENDING"); assert.match(pending.reason, /11\/12/);
  const ok = await verifyPayment({ chain: "ethereum", token: "USDT", tx: TX, to: ME, minAmount: "25", fetch: mk("0x70") });
  assert.equal(ok.ok, true); assert.equal(ok.token, "USDT"); assert.equal(ok.paid, "25");
  const wrongToken = await verifyPayment({ chain: "ethereum", token: "USDC", tx: TX, to: ME, minAmount: "25", fetch: mk("0x70") });
  assert.equal(wrongToken.code, "NO_TRANSFER", "USDT transfer does not satisfy a USDC check");
});
test("EVM: bridged token requires allowBridged; then 18-decimal Binance-Peg works", async () => {
  const usdt = CHAINS.bnb.tokens.USDT.address;
  const rc = { transactionHash: TX, status: "0x1", blockNumber: "0x64", logs: [{ address: usdt, topics: [TRANSFER_TOPIC, pad("0x" + "11".repeat(20)), pad(ME)], data: "0x" + (10n * 10n ** 18n).toString(16) }] };
  const f = rpcMock(m => m === "eth_blockNumber" ? "0x80" : rc);
  await code(verifyPayment({ chain: "bnb", token: "USDT", tx: TX, to: ME, minAmount: "10", fetch: f }), "BRIDGED_TOKEN");
  const ok = await verifyPayment({ chain: "bnb", token: "USDT", allowBridged: true, tx: TX, to: ME, minAmount: "10", fetch: f });
  assert.equal(ok.ok, true); assert.equal(ok.paid, "10");
});
test("EVM: native coin payment uses the transaction value and recipient", async () => {
  const rc = { transactionHash: TX, status: "0x1", blockNumber: "0x64", logs: [] };
  const t = v => ({ hash: TX, from: "0x" + "11".repeat(20), to: ME, value: "0x" + v.toString(16) });
  const f = v => rpcMock(m => m === "eth_blockNumber" ? "0x80" : m === "eth_getTransactionByHash" ? t(v) : rc);
  const ok = await verifyPayment({ chain: "base", token: "native", tx: TX, to: ME, minAmount: "0.01", fetch: f(10n ** 16n) });
  assert.equal(ok.ok, true); assert.equal(ok.token, "ETH"); assert.equal(ok.paid, "0.01");
  assert.equal((await verifyPayment({ chain: "base", token: "native", tx: TX, to: ME, minAmount: "0.02", fetch: f(10n ** 16n) })).code, "UNDERPAID");
  const other = rpcMock(m => m === "eth_blockNumber" ? "0x80" : m === "eth_getTransactionByHash" ? { ...t(1n), to: "0x" + "33".repeat(20) } : rc);
  assert.equal((await verifyPayment({ chain: "base", token: "native", tx: TX, to: ME, minAmount: "0.01", fetch: other })).code, "NO_TRANSFER");
});

// ---------- Solana
const SOL_TX = "2FRUHvVVXCQ5gCYWR9ctNfz5WZ6kGfxvqkqt5SkFkyAyfho66WwY8PGe7sT4cVX1CKqmvLVi9pBrSHrcT68rjmjL";
const MERCHANT = "DTmAxgp35vR5aPfaLN7dXLo3xjBxZ6eJTdp1dA9s2KtJ", PAYER = "5Zs2Gi9kKvMzzRxmXc5TPEhGBhon2TdMMRAqRx26B4aC";
const USDC_MINT = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";
const bal = (i, owner, amount, mint = USDC_MINT) => ({ accountIndex: i, mint, owner, programId: "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA", uiTokenAmount: { amount: String(amount), decimals: 6 } });
const solTx = (over = {}) => ({ slot: 481583852, transaction: { signatures: [SOL_TX], message: { accountKeys: [] } },
  meta: { err: null, preTokenBalances: [bal(1, PAYER, 704356921321), bal(3, MERCHANT, 0)], postTokenBalances: [bal(1, PAYER, 704335521618), bal(3, MERCHANT, 21314055)], ...over } });
const solMock = (status, tx = solTx()) => rpcMock(m => m === "getSignatureStatuses" ? { context: { slot: 1 }, value: [status] } : m === "getTransaction" ? tx : null);
test("Solana: SPL USDC credited to the merchant owner; finalized by default", async () => {
  const fin = { slot: 1, confirmations: null, err: null, confirmationStatus: "finalized" };
  const ok = await verifyPayment({ chain: "solana", tx: SOL_TX, to: MERCHANT, minAmount: "21.314055", fetch: solMock(fin) });
  assert.equal(ok.ok, true); assert.equal(ok.paid, "21.314055"); assert.equal(ok.token, "USDC"); assert.deepEqual(ok.senders, [PAYER]); assert.equal(ok.slot, 481583852);
  assert.equal((await verifyPayment({ chain: "solana", tx: SOL_TX, to: MERCHANT, minAmount: "22", fetch: solMock(fin) })).code, "UNDERPAID");
  assert.equal((await verifyPayment({ chain: "solana", tx: SOL_TX, to: PAYER, minAmount: "1", fetch: solMock(fin) })).code, "NO_TRANSFER", "payer gains nothing");
  const conf = { slot: 1, confirmations: 5, err: null, confirmationStatus: "confirmed" };
  assert.equal((await verifyPayment({ chain: "solana", tx: SOL_TX, to: MERCHANT, minAmount: "1", fetch: solMock(conf) })).code, "NOT_FINAL");
  assert.equal((await verifyPayment({ chain: "solana", finality: "latest", tx: SOL_TX, to: MERCHANT, minAmount: "1", fetch: solMock(conf) })).ok, true, "confirmed commitment accepted when asked");
  assert.equal((await verifyPayment({ chain: "solana", tx: SOL_TX, to: MERCHANT, minAmount: "1", fetch: solMock(null) })).code, "NOT_FOUND");
  assert.equal((await verifyPayment({ chain: "solana", tx: SOL_TX, to: MERCHANT, minAmount: "1", fetch: solMock({ ...fin, err: { InstructionError: [0, "x"] } }) })).code, "FAILED_TX");
  const fake = solTx({ preTokenBalances: [bal(3, MERCHANT, 0, "Fake1111111111111111111111111111111111111111")], postTokenBalances: [bal(3, MERCHANT, 99e6, "Fake1111111111111111111111111111111111111111")] });
  assert.equal((await verifyPayment({ chain: "solana", tx: SOL_TX, to: MERCHANT, minAmount: "1", fetch: solMock(fin, fake) })).code, "NO_TRANSFER", "other mints ignored");
  await code(verifyPayment({ chain: "solana", tx: SOL_TX, to: MERCHANT, minAmount: "1", fetch: solMock(fin, { ...solTx(), transaction: { signatures: ["x"] } }) }), "RPC_BAD_RESPONSE");
  await code(verifyPayment({ chain: "solana", tx: "abc", to: MERCHANT, minAmount: "1", fetch: solMock(fin) }), "BAD_TX");
  await code(verifyPayment({ chain: "solana", tx: SOL_TX, to: "0x" + "22".repeat(20), minAmount: "1", fetch: solMock(fin) }), "BAD_TO");
});

test("Solana: requests v1 transactions, falls back to v0 for older RPC nodes", async () => {
  const fin = { slot: 1, confirmations: null, err: null, confirmationStatus: "finalized" };
  const seen = [];
  const old = async (url, opts) => {
    const b = JSON.parse(opts.body);
    if (b.method === "getTransaction") {
      seen.push(b.params[1].maxSupportedTransactionVersion);
      if (b.params[1].maxSupportedTransactionVersion > 0) return new Response(JSON.stringify({ jsonrpc: "2.0", id: 1, error: { code: -32602, message: "Invalid params: unknown maxSupportedTransactionVersion" } }));
      return new Response(JSON.stringify({ jsonrpc: "2.0", id: 1, result: solTx() }));
    }
    return new Response(JSON.stringify({ jsonrpc: "2.0", id: 1, result: { context: { slot: 1 }, value: [fin] } }));
  };
  const r = await verifyPayment({ chain: "solana", tx: SOL_TX, to: MERCHANT, minAmount: "21", fetch: old, rpc: "https://sol.example" });
  assert.equal(r.ok, true); assert.deepEqual(seen, [1, 0]);
});

// ---------- Tron (fixture: real USDT transfer 082d1660…a4c0, block 88871458)
const TRON_TX = "082d1660c6ce836bbadbdde1d4d829b17b306bec99bd643b50b15cabd8bea4c0";
const TRON_TO = tronAddr("29228e5d382b7a2c2a0dbc05e6d6507f4dbb3bbe");
const tronInfo = { id: TRON_TX, blockNumber: 88871458, receipt: { result: "SUCCESS" }, log: [{ address: "a614f803b6fd780986a42c78ec9c7f77e6ded13c", data: "000000000000000000000000000000000000000000000000000000000030ddcf",
  topics: ["ddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef", "0000000000000000000000003e874298b97bef800116d60880a7014bab3515b8", "00000000000000000000000029228e5d382b7a2c2a0dbc05e6d6507f4dbb3bbe"] }] };
const tronMock = (info, head, solid) => rpcMock((_m, _p, url) => url.endsWith("/gettransactioninfobyid") ? info : url.includes("walletsolidity") ? { block_header: { raw_data: { number: solid } } } : { block_header: { raw_data: { number: head } } });
test("Tron: base58check addresses and the USDT contract", async () => {
  assert.equal(await tronAddressToHex("TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6t"), "a614f803b6fd780986a42c78ec9c7f77e6ded13c", "real USDT contract decodes");
  assert.equal(await tronAddressToHex(TRON_TO), "29228e5d382b7a2c2a0dbc05e6d6507f4dbb3bbe");
  assert.equal(await tronAddressToHex("TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6u"), null, "bad checksum rejected");
  assert.equal(base58Decode("0OIl"), null);
});
test("Tron: TRC-20 USDT verified against the real transfer shape", async () => {
  const ok = await verifyPayment({ chain: "tron", token: "USDT", tx: TRON_TX, to: TRON_TO, minAmount: "3.202511", fetch: tronMock(tronInfo, 88871477, 88871459) });
  assert.equal(ok.ok, true); assert.equal(ok.paid, "3.202511"); assert.equal(ok.confirmations, 20); assert.equal(ok.token, "USDT");
  assert.equal((await verifyPayment({ chain: "tron", token: "USDT", tx: TRON_TX, to: TRON_TO, minAmount: "1", fetch: tronMock(tronInfo, 88871470, 88871459) })).code, "PENDING", "13 < 19 confirmations");
  assert.equal((await verifyPayment({ chain: "tron", token: "USDT", tx: TRON_TX, to: TRON_TO, minAmount: "1", finality: "finalized", fetch: tronMock(tronInfo, 88871480, 88871450) })).code, "NOT_FINAL");
  assert.equal((await verifyPayment({ chain: "tron", token: "USDT", tx: TRON_TX, to: TRON_TO, minAmount: "1", fetch: tronMock({}, 1, 1) })).code, "NOT_FOUND");
  assert.equal((await verifyPayment({ chain: "tron", token: "USDT", tx: TRON_TX, to: TRON_TO, minAmount: "1", fetch: tronMock({ ...tronInfo, receipt: { result: "REVERT" } }, 88871477, 88871459) })).code, "FAILED_TX");
  const fakeToken = { ...tronInfo, log: [{ ...tronInfo.log[0], address: "1111111111111111111111111111111111111111" }] };
  assert.equal((await verifyPayment({ chain: "tron", token: "USDT", tx: TRON_TX, to: TRON_TO, minAmount: "1", fetch: tronMock(fakeToken, 88871477, 88871459) })).code, "NO_TRANSFER");
  await code(verifyPayment({ chain: "tron", token: "USDT", tx: TRON_TX, to: "TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6u", minAmount: "1", fetch: tronMock(tronInfo, 1, 1) }), "BAD_TO");
  await code(verifyPayment({ chain: "tron", token: "USDT", tx: TRON_TX, to: TRON_TO, minAmount: "1", fetch: tronMock({ ...tronInfo, id: "00".repeat(32) }, 1, 1) }), "RPC_BAD_RESPONSE");
});

// ---------- Bitcoin (Esplora format)
const BTC_TX = "ab".repeat(32), BTC_TO = "bc1qar0srrr7xfkvy5l643lydnw9re59gtzzwf5mdq";
const btcTx = (confirmed = true) => ({ txid: BTC_TX, status: confirmed ? { confirmed: true, block_height: 980190 } : { confirmed: false },
  vin: [{ prevout: { scriptpubkey_address: "bc1qpayer000000000000000000000000000000000" } }], vout: [{ scriptpubkey_address: BTC_TO, value: 150000 }, { scriptpubkey_address: "bc1qchange0000000000000000000000000000000", value: 5000 }] });
const btcMock = (tx, tip = 980197) => async url => url.endsWith("/blocks/tip/height") ? new Response(String(tip)) : tx === null ? new Response("Transaction not found", { status: 404 }) : new Response(JSON.stringify(tx));
test("Bitcoin: native BTC outputs to the address, confirmations from the tip", async () => {
  const ok = await verifyPayment({ chain: "bitcoin", tx: BTC_TX, to: BTC_TO, minAmount: "0.0015", fetch: btcMock(btcTx()) });
  assert.equal(ok.ok, true); assert.equal(ok.paid, "0.0015"); assert.equal(ok.confirmations, 8); assert.equal(ok.token, "BTC");
  assert.equal((await verifyPayment({ chain: "bitcoin", tx: BTC_TX, to: BTC_TO, minAmount: "0.002", fetch: btcMock(btcTx()) })).code, "UNDERPAID");
  assert.equal((await verifyPayment({ chain: "bitcoin", tx: BTC_TX, to: BTC_TO, minAmount: "0.001", fetch: btcMock(btcTx(false)) })).code, "PENDING", "mempool only");
  assert.equal((await verifyPayment({ chain: "bitcoin", tx: BTC_TX, to: BTC_TO, minAmount: "0.001", fetch: btcMock(null) })).code, "NOT_FOUND");
  assert.equal((await verifyPayment({ chain: "bitcoin", tx: BTC_TX, to: BTC_TO.toUpperCase(), minAmount: "0.001", fetch: btcMock(btcTx()) })).ok, true, "bech32 is case-insensitive");
  await code(verifyPayment({ chain: "bitcoin", tx: BTC_TX, to: BTC_TO, minAmount: "0.000000001", fetch: btcMock(btcTx()) }), "BAD_AMOUNT");
  await code(verifyPayment({ chain: "bitcoin", tx: BTC_TX, to: BTC_TO, minAmount: "0.001", fetch: btcMock({ ...btcTx(), txid: "cd".repeat(32) }) }), "RPC_BAD_RESPONSE");
  const failover = [];
  const f = async url => { failover.push(new URL(url).host); if (url.includes("mempool.space")) return new Response("busy", { status: 503 }); return btcMock(btcTx())(url); };
  assert.equal((await verifyPayment({ chain: "bitcoin", tx: BTC_TX, to: BTC_TO, minAmount: "0.001", fetch: f })).ok, true);
  assert.ok(failover.includes("blockstream.info"), "falls over to the second explorer");
});

test("payment URIs per family", () => {
  assert.equal(paymentURI({ chain: "base", to: ME, amount: "19" }), `ethereum:0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913@8453/transfer?address=${ME}&uint256=19000000`);
  assert.equal(paymentURI({ chain: "ethereum", token: "USDT", to: ME, amount: "5" }), `ethereum:0xdAC17F958D2ee523a2206206994597C13D831ec7@1/transfer?address=${ME}&uint256=5000000`);
  assert.equal(paymentURI({ chain: "base", token: "native", to: ME, amount: "0.01" }), `ethereum:${ME}@8453?value=10000000000000000`);
  assert.equal(paymentURI({ chain: "solana", to: MERCHANT, amount: "19.5" }), `solana:${MERCHANT}?amount=19.5&spl-token=${USDC_MINT}`);
  assert.equal(paymentURI({ chain: "bitcoin", to: BTC_TO, amount: "0.0015" }), `bitcoin:${BTC_TO}?amount=0.0015`);
  assert.throws(() => paymentURI({ chain: "tron", token: "USDT", to: TRON_TO, amount: "1" }), e => e.code === "UNSUPPORTED");
  assert.throws(() => paymentURI({ chain: "bnb", token: "USDT", to: ME, amount: "1" }), e => e.code === "BRIDGED_TOKEN");
});

test("tron hex <-> base58check round trip", async () => {
  const { tronAddressToHex, tronHexToAddress } = await import("../src/index.js");
  const a = "TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6t";
  const h = await tronAddressToHex(a);
  assert.equal(await tronHexToAddress(h), a);
  assert.equal(await tronHexToAddress("0x41" + h), a);
  assert.equal(await tronHexToAddress("nope"), null);
  assert.equal(await tronAddressToHex("TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6u"), null);
});
