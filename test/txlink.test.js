import test from "node:test";
import assert from "node:assert/strict";
import { parseTxInput } from "../site/src/txlink.js";
import { REGISTRY } from "../src/registry.js";

const EVM = "0x" + "ab".repeat(32), HEX = "cd".repeat(32);
const SOL = "5VERv8NMvzbJMEkV8xnrLkEaWRtSz9CosKDYjCJjBRnbJLgp8uirBgmQpjKhoR4tjF3ZpRzrFmBV6UjKdiSZkQUW";

test("every chain's own explorer link is recognised and maps back to that chain", () => {
  for (const [key, c] of Object.entries(REGISTRY)) {
    const id = c.family === "evm" ? EVM : c.family === "solana" ? SOL : HEX;
    const r = parseTxInput(c.explorer + id, REGISTRY);
    assert.equal(r.kind, "link", `${key}: ${JSON.stringify(r)}`);
    assert.equal(r.chain, key); assert.equal(r.tx, id);
  }
});

test("explorer links: names, query strings, fragments, missing scheme, www", () => {
  const cases = [
    [`https://basescan.org/tx/${EVM}`, "base", "Basescan"],
    [`https://sepolia.basescan.org/tx/${EVM}`, "base-sepolia", "Basescan"],
    [`https://etherscan.io/tx/${EVM}#eventlog`, "ethereum", "Etherscan"],
    [`https://sepolia.etherscan.io/tx/${EVM}`, "ethereum-sepolia", "Etherscan"],
    [`https://optimistic.etherscan.io/tx/${EVM}`, "optimism", "Etherscan"],
    [`https://arbiscan.io/tx/${EVM}?foo=1`, "arbitrum", "Arbiscan"],
    [`https://polygonscan.com/tx/${EVM}`, "polygon", "Polygonscan"],
    [`https://bscscan.com/tx/${EVM}`, "bnb", "BscScan"],
    [`www.bscscan.com/tx/${EVM}`, "bnb", "BscScan"],
    [`basescan.org/tx/${EVM}/`, "base", "Basescan"],
    [`https://solscan.io/tx/${SOL}`, "solana", "Solscan"],
    [`https://solscan.io/tx/${SOL}?cluster=mainnet`, "solana", "Solscan"],
    [`https://explorer.solana.com/tx/${SOL}`, "solana", "Solana Explorer"],
    [`https://tronscan.org/#/transaction/${HEX}`, "tron", "Tronscan"],
    [`https://tronscan.org/#/transaction/0x${HEX}`, "tron", "Tronscan"],
    [`https://mempool.space/tx/${HEX}`, "bitcoin", "mempool.space"],
    [`https://blockstream.info/tx/${HEX}`, "bitcoin", "Blockstream"],
    [`https://www.oklink.com/xlayer/tx/${EVM}`, "xlayer", "OKLink"],
    [`https://base.blockscout.com/tx/${EVM}`, "base", "Blockscout"],
  ];
  for (const [url, chain, name] of cases) {
    const r = parseTxInput(url, REGISTRY);
    assert.equal(r.kind, "link", url + " " + JSON.stringify(r));
    assert.equal(r.chain, chain, url); assert.equal(r.explorer, name, url);
    assert.equal(r.tx, chain === "tron" ? HEX : chain === "solana" ? SOL : chain === "bitcoin" ? HEX : EVM, url);
  }
});

test("raw hashes pass through untouched; empty stays empty", () => {
  assert.deepEqual(parseTxInput(`  ${EVM} `, REGISTRY), { kind: "raw", tx: EVM });
  assert.deepEqual(parseTxInput(SOL, REGISTRY), { kind: "raw", tx: SOL });
  assert.deepEqual(parseTxInput("", REGISTRY), { kind: "empty" });
});

test("unsupported networks and non-transaction links are explained, never mapped to the wrong chain", () => {
  const bad = [
    `https://testnet.bscscan.com/tx/${EVM}`,            // BNB testnet is not supported: must not become "bnb"
    `https://solscan.io/tx/${SOL}?cluster=devnet`,
    `https://mempool.space/testnet/tx/${HEX}`,
    `https://basescan.org/address/0x${"22".repeat(20)}`,
    `https://basescan.org/tx/0x1234`,
    `https://example.com/tx/${EVM}`,
    `https://`,
  ];
  for (const u of bad) {
    const r = parseTxInput(u, REGISTRY);
    assert.equal(r.kind, "error", u + " " + JSON.stringify(r));
    assert.ok(r.message.length > 10);
  }
  assert.match(parseTxInput(`https://basescan.org/address/0x${"22".repeat(20)}`, REGISTRY).message, /address/);
  assert.match(parseTxInput(`https://solscan.io/tx/${SOL}?cluster=devnet`, REGISTRY).message, /devnet/);
});
