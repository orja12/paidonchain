// Backs the code in /docs/verify-erc20-token-payment-by-contract-address.
import test from "node:test";
import assert from "node:assert/strict";
import { verifyPayment, createMockChain, MOCK_USDC } from "../src/index.js";

const SHOP = "0x" + "22".repeat(20);

test("custom token by contract address: paid, look-alike rejected, decimals required", async () => {
  const m = createMockChain();
  const base = { rpc: m.rpc, fetch: m.fetch, token: MOCK_USDC, decimals: 6, to: SHOP, minConfirmations: 1 };
  const tx = m.pay({ to: SHOP, amount: "12.5" });
  for (const chain of ["custom", "base"]) {
    const r = await verifyPayment({ ...base, chain, tx, minAmount: "12.5" });
    assert.equal(r.ok, true); assert.equal(r.paid, "12.5"); assert.equal(r.tokenAddress, MOCK_USDC);
  }
  const fake = m.pay({ to: SHOP, amount: "99", token: "fake" });
  assert.equal((await verifyPayment({ ...base, chain: "custom", tx: fake, minAmount: "1" })).code, "NO_TRANSFER");
  await assert.rejects(verifyPayment({ ...base, chain: "custom", decimals: undefined, tx, minAmount: "1" }), e => e.code === "BAD_DECIMALS");
  await assert.rejects(verifyPayment({ chain: "tron", token: "native", tx: "a".repeat(64), to: "T" + "1".repeat(33), minAmount: "1" }), e => e.code === "BAD_TOKEN");
});
