// Turns what a user pastes into the playground's transaction field into { tx, chain }.
// Accepts a raw hash/signature/txid, or a block explorer link. Explorer patterns come from the
// chain registry (each chain's `explorer`), plus a few well-known alternative explorers.
// Pure function, no DOM: the registry is passed in so tests can use the real one.

// Alternative explorers: [host, path prefix, chain key]. Hosts match exactly (after dropping "www.").
const ALIASES = [
  ["explorer.solana.com", "/tx/", "solana"], ["solana.fm", "/tx/", "solana"], ["orb.helius.dev", "/tx/", "solana"],
  ["tronscan.io", "/#/transaction/", "tron"],
  ["blockstream.info", "/tx/", "bitcoin"], ["blockchair.com", "/bitcoin/transaction/", "bitcoin"],
  ["eth.blockscout.com", "/tx/", "ethereum"], ["base.blockscout.com", "/tx/", "base"], ["arbitrum.blockscout.com", "/tx/", "arbitrum"],
  ["optimism.blockscout.com", "/tx/", "optimism"], ["polygon.blockscout.com", "/tx/", "polygon"], ["celo.blockscout.com", "/tx/", "celo"],
  ["eth-sepolia.blockscout.com", "/tx/", "ethereum-sepolia"], ["base-sepolia.blockscout.com", "/tx/", "base-sepolia"],
  ["arbitrum-sepolia.blockscout.com", "/tx/", "arbitrum-sepolia"],
  ["optimistic.etherscan.io", "/tx/", "optimism"], ["era.zksync.network", "/tx/", "zksync"],
  ["avascan.info", "/blockchain/c/tx/", "avalanche"], ["subnets.avax.network", "/c-chain/tx/", "avalanche"],
  ["oklink.com", "/eth/tx/", "ethereum"], ["oklink.com", "/base/tx/", "base"], ["oklink.com", "/arbitrum-one/tx/", "arbitrum"],
  ["oklink.com", "/optimism/tx/", "optimism"], ["oklink.com", "/polygon/tx/", "polygon"], ["oklink.com", "/bsc/tx/", "bnb"],
  ["oklink.com", "/avax/tx/", "avalanche"], ["oklink.com", "/tron/tx/", "tron"], ["oklink.com", "/btc/tx/", "bitcoin"], ["oklink.com", "/sol/tx/", "solana"],
];

// Friendly explorer names for the hint; anything else falls back to the host name.
const NAMES = {
  etherscan: "Etherscan", basescan: "Basescan", arbiscan: "Arbiscan", polygonscan: "Polygonscan", bscscan: "BscScan",
  snowtrace: "Snowtrace", celoscan: "Celoscan", lineascan: "Lineascan", uniscan: "Uniscan", worldscan: "Worldscan",
  sonicscan: "SonicScan", seitrace: "Seitrace", hyperevmscan: "HyperEVMScan", monadscan: "MonadScan", plasmascan: "Plasmascan",
  cronoscan: "Cronoscan", kaiascan: "KaiaScan", xdcscan: "XDCScan", oklink: "OKLink", solscan: "Solscan", tronscan: "Tronscan",
  mempool: "mempool.space", blockstream: "Blockstream", blockchair: "Blockchair", blockscout: "Blockscout", avascan: "Avascan",
  "solana.fm": "SolanaFM", "explorer.solana.com": "Solana Explorer", "orb.helius.dev": "Orb", "era.zksync.network": "zkSync Era explorer",
  "explorer.zksync.io": "zkSync explorer", "explorer.inkonchain.com": "Ink explorer", "explorer.plume.org": "Plume explorer",
  "explorer.morphl2.io": "Morph explorer", "subnets.avax.network": "Avalanche explorer",
};
function explorerName(host) {
  if (NAMES[host]) return NAMES[host];
  if (host.endsWith(".blockscout.com")) return "Blockscout";
  const label = host.split(".").slice(-2, -1)[0];
  return NAMES[label] || host;
}

// What a transaction id looks like on each chain family.
const SHAPE = {
  evm: /^0x[0-9a-fA-F]{64}$/,
  tron: /^(0x)?[0-9a-fA-F]{64}$/,
  bitcoin: /^[0-9a-fA-F]{64}$/,
  monero: /^[0-9a-fA-F]{64}$/,
  solana: /^[1-9A-HJ-NP-Za-km-z]{64,90}$/,
};

let cache = null;
function patterns(registry) {
  if (cache && cache.registry === registry) return cache.list;
  const list = [];
  for (const [key, c] of Object.entries(registry)) {
    if (!c.explorer) continue;
    try {
      const u = new URL(c.explorer);
      // the hash route (Tronscan "#/transaction/") is part of the path we match on
      list.push([u.hostname.replace(/^www\./, ""), (u.pathname + u.hash).replace(/\/?$/, "/"), key]);
    } catch { /* ignore a malformed registry entry */ }
  }
  for (const a of ALIASES) if (registry[a[2]]) list.push(a);
  list.sort((a, b) => b[1].length - a[1].length);   // most specific path first
  cache = { registry, list };
  return list;
}

/**
 * @returns {{ kind: "empty" } | { kind: "raw", tx: string }
 *   | { kind: "link", tx: string, chain: string, explorer: string }
 *   | { kind: "error", message: string, explorer?: string }}
 */
export function parseTxInput(input, registry) {
  const text = String(input || "").trim();
  if (!text) return { kind: "empty" };
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(text) && !/^[a-z0-9-]+(\.[a-z0-9-]+)+\//i.test(text)) return { kind: "raw", tx: text };
  let u;
  try { u = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(text) ? text : "https://" + text); }
  catch { return { kind: "error", message: "That doesn't look like a valid link." }; }
  const host = u.hostname.toLowerCase().replace(/^www\./, "");
  const route = decodeURIComponent(u.pathname) + (u.hash.startsWith("#/") ? decodeURIComponent(u.hash) : "");
  const name = explorerName(host);

  // Solscan / Solana Explorer / Mempool links to a test network: only mainnet is supported there
  const cluster = u.searchParams.get("cluster");
  if (cluster && cluster !== "mainnet" && cluster !== "mainnet-beta") return { kind: "error", explorer: name, message: `That ${name} link is for Solana ${cluster}, which the playground doesn't support. Only Solana mainnet is.` };
  if (/^(mempool\.space|blockstream\.info)$/.test(host) && /^\/(testnet4?|signet)\//.test(route)) return { kind: "error", explorer: name, message: `That ${name} link is for a Bitcoin test network, which the playground doesn't support.` };

  for (const [h, prefix, chain] of patterns(registry)) {
    if (h !== host || !route.startsWith(prefix)) continue;
    const c = registry[chain];
    let tx = route.slice(prefix.length).split(/[/?#]/)[0];
    if (c.family === "tron") tx = tx.replace(/^0x/i, "");   // Tron txids are bare hex
    if (!SHAPE[c.family].test(tx)) return { kind: "error", explorer: name, message: `Found a ${name} link, but "${tx.slice(0, 20)}${tx.length > 20 ? "…" : ""}" isn't a ${c.name} transaction id.` };
    return { kind: "link", tx, chain, explorer: name };
  }
  // Known explorer, but not a transaction page (an address, a block, a token)
  const known = patterns(registry).some(([h]) => h === host);
  if (known && /\/(address|account|token|block|blocks)\//i.test(route)) return { kind: "error", explorer: name, message: `That ${name} link is for an address, token or block. Paste a transaction link (it usually contains /tx/).` };
  if (known) return { kind: "error", explorer: name, message: `That ${name} link doesn't point to a transaction. Paste a transaction link (it usually contains /tx/).` };
  return { kind: "error", message: `"${host}" isn't an explorer the playground recognises, or that network isn't supported. Paste the transaction hash instead.` };
}
