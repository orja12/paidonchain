// Regenerates test/fixtures/monero-regtest.json from REAL Monero software on a private regtest chain.
// The fixtures are what test/monero.test.js replays offline, so the adapter is tested against bytes,
// transaction keys and OutProofV2 signatures produced by monerod / monero-wallet-rpc, not by our own code.
//
// Needs monerod and monero-wallet-rpc on PATH (Ubuntu: `apt-get install monero`). Start them first:
//
//   monerod --regtest --offline --fixed-difficulty 1 --data-dir /tmp/xmr/chain --no-zmq --non-interactive \
//           --rpc-bind-port 28081 --p2p-bind-port 28080 &
//   monero-wallet-rpc --daemon-address 127.0.0.1:28081 --wallet-dir /tmp/xmr/wallets --rpc-bind-port 28083 \
//           --disable-rpc-login --trusted-daemon --allow-mismatched-daemon-version &
//   node scripts/monero-regtest-fixtures.mjs
//
// Regtest uses mainnet address prefixes and the current consensus rules from block 1, and has no value:
// the wallet keys written to the fixture file (including the merchant's view key) are throwaway.
import { writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const DAEMON = process.env.MONEROD_RPC || "http://127.0.0.1:28081";
const WALLET = process.env.MONERO_WALLET_RPC || "http://127.0.0.1:28083";
const OUT = fileURLToPath(new URL("../test/fixtures/monero-regtest.json", import.meta.url));

const post = async (url, body) => { const r = await fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }); return r.json(); };
const rpc = async (url, method, params = {}) => {
  const j = await post(url + "/json_rpc", { jsonrpc: "2.0", id: 0, method, params });
  if (j.error) throw new Error(`${method}: ${j.error.message}`);
  return j.result;
};
const w = (m, p) => rpc(WALLET, m, p), d = (m, p) => rpc(DAEMON, m, p);
const XMR = n => String(BigInt(Math.round(n * 1e6)) * 1000000n);   // decimal XMR -> atomic units (1e12)
const tag = Date.now().toString(36);

async function wallet(name) {
  await w("close_wallet").catch(() => {});
  await w("create_wallet", { filename: `${name}-${tag}`, password: "", language: "English" });
  return (await w("get_address", { account_index: 0 })).address;
}
const open = async name => { await w("close_wallet").catch(() => {}); await w("open_wallet", { filename: `${name}-${tag}`, password: "" }); await w("refresh"); };
const mine = (n, to) => d("generateblocks", { amount_of_blocks: n, wallet_address: to });
const node = async (txid, prune) => {
  const tx = await post(DAEMON + "/get_transactions", { txs_hashes: [txid], decode_as_json: false, prune });
  for (const t of tx.txs || []) { delete t.as_json; delete t.output_indices; }
  delete tx.txs_as_hex; delete tx.txs_as_json; delete tx.credits; delete tx.top_hash;
  const height = await post(DAEMON + "/get_height", {});
  return { get_transactions: tx, get_height: { height: height.height, status: height.status } };
};

// ---- wallets
const merchantMain = await wallet("merchant");
const merchant = { address: merchantMain, view_key: (await w("query_key", { key_type: "view_key" })).key, subaddresses: [] };
for (const label of ["order-1001", "order-1002"]) merchant.subaddresses.push((await w("create_address", { account_index: 0, label })).address);
const integ = await w("make_integrated_address", { payment_id: "0123456789abcdef" });
merchant.integrated = { address: integ.integrated_address, payment_id: integ.payment_id };
const other = { address: await wallet("other"), view_key: (await w("query_key", { key_type: "view_key" })).key };
const payer = await wallet("payer");
await mine(140, payer);   // coinbase unlocks after 60 blocks; plenty of outputs for decoys
await open("payer");

// ---- payments
const cases = [
  { name: "standard", note: "one output to the merchant's standard address", to: merchant.address, amount: 1.5, dests: [[merchant.address, 1.5]] },
  { name: "subaddress", note: "one output to a subaddress (tx public key is r*D, no additional keys)", to: merchant.subaddresses[0], amount: 0.25, dests: [[merchant.subaddresses[0], 0.25]] },
  { name: "integrated", note: "integrated address: encrypted payment id in tx extra", to: merchant.integrated.address, amount: 0.75, dests: [[merchant.integrated.address, 0.75]] },
  { name: "multi", note: "three destinations incl. a subaddress: additional tx keys, one per output", to: merchant.subaddresses[1], amount: 0.4, dests: [[merchant.subaddresses[1], 0.4], [other.address, 0.3], [merchant.address, 0.1]] },
  { name: "two-outputs", note: "two outputs to the same subaddress in one transaction", to: merchant.subaddresses[0], amount: 0.5, dests: [[merchant.subaddresses[0], 0.2], [merchant.subaddresses[0], 0.3]] },
  { name: "locked", note: "non-zero unlock_time: the recipient cannot spend until that height", to: merchant.address, amount: 0.6, dests: [[merchant.address, 0.6]], unlock_time: 100000 },
];
const txs = [];
for (const c of cases) {
  const t = await w("transfer", { destinations: c.dests.map(([address, a]) => ({ address, amount: Number(XMR(a)) })), get_tx_key: true, unlock_time: c.unlock_time || 0, priority: 1 });
  const out = { name: c.name, note: c.note, txid: t.tx_hash, tx_key: t.tx_key, to: c.to, amount: String(c.amount), destinations: c.dests.map(([address, a]) => ({ address, amount: String(a) })), proofs: [] };
  // OutProofV2 signatures from the payer's wallet: one without a message, one bound to an order id.
  for (const [address] of c.dests) for (const message of ["", "order-1001"]) {
    if (out.proofs.some(p => p.address === address && p.message === message)) continue;
    out.proofs.push({ address, message, signature: (await w("get_tx_proof", { txid: t.tx_hash, address, message })).signature });
  }
  out.pool = await node(t.tx_hash, true);                       // in the mempool
  await mine(1, payer);
  out.mined_1 = await node(t.tx_hash, true);                    // 1 confirmation, pruned form
  out.mined_1_full = c.name === "standard" ? await node(t.tx_hash, false) : undefined;   // full blob once
  await mine(9, payer);
  out.mined_10 = await node(t.tx_hash, true);                   // 10 confirmations
  // What Monero's own wallet says for the same proof (the expected values in the tests).
  const ck = await w("check_tx_key", { txid: t.tx_hash, tx_key: t.tx_key, address: c.to });
  out.wallet_check_tx_key = { received: String(ck.received), confirmations: ck.confirmations, in_pool: ck.in_pool };
  txs.push(out);
  await w("refresh");
}
const missing = "ab".repeat(32);
const version = (await post(DAEMON + "/get_info", {})).version || null;
writeFileSync(OUT, JSON.stringify({
  generated: "scripts/monero-regtest-fixtures.mjs", monero_version: version, network: "regtest (mainnet address prefixes, no value; all keys are throwaway)",
  merchant, other, not_found: { txid: missing, ...(await node(missing, true)) }, txs,
}, null, 1) + "\n");
console.log(`wrote ${OUT}: ${txs.length} transactions, Monero ${version}`);
