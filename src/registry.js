// Chain and token registry. Every token address comes from the issuer's own published list:
//   Circle USDC/EURC: https://developers.circle.com/stablecoins/usdc-contract-addresses (and eurc-contract-addresses)
//   Tether USDT:      https://tether.to/en/supported-protocols/
//   Sky/Maker DAI:    Ethereum mainnet DAI contract
// and was checked on-chain (symbol, name, decimals) on 2026-12-14. Tokens with kind "bridged" are
// bridged or pegged representations NOT issued by the stablecoin issuer on that chain; they are only
// accepted when the caller opts in with allowBridged. Public RPCs were checked for chain id, CORS and
// the "finalized" block tag. Override them with your own provider via the `rpc` option.

const circle = (address) => ({ address, decimals: 6, kind: "native", issuer: "Circle" });
const tether = (address) => ({ address, decimals: 6, kind: "native", issuer: "Tether" });
const bridged = (address, decimals, issuer, note) => ({ address, decimals, kind: "bridged", issuer, note });

/** @type {Record<string, any>} */
export const REGISTRY = {
  // ---------- EVM mainnets ----------
  ethereum: { family: "evm", id: 1, name: "Ethereum", native: { symbol: "ETH", decimals: 18 }, confirmations: 12, finalityNote: "Finalized after ~2 epochs (about 13 minutes).",
    rpcs: ["https://ethereum-rpc.publicnode.com", "https://rpc.mevblocker.io"], explorer: "https://etherscan.io/tx/",
    tokens: { USDC: circle("0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48"), USDT: tether("0xdAC17F958D2ee523a2206206994597C13D831ec7"), EURC: circle("0x1aBaEA1f7C830bD89Acc67eC4af516284b1bC33c"),
      DAI: { address: "0x6B175474E89094C44Da98b954EedeAC495271d0F", decimals: 18, kind: "native", issuer: "Sky (MakerDAO)" } } },
  base: { family: "evm", id: 8453, name: "Base", native: { symbol: "ETH", decimals: 18 }, confirmations: 3, finalityNote: "OP Stack L2: safe once posted to Ethereum, finalized with Ethereum.",
    rpcs: ["https://mainnet.base.org", "https://base-rpc.publicnode.com", "https://base.drpc.org"], explorer: "https://basescan.org/tx/",
    tokens: { USDC: circle("0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913"), EURC: circle("0x60a3E35Cc302bFA44Cb288Bc5a4F316Fdb1adb42"),
      USDbC: bridged("0xd9aAEc86B65D86f6A7B5B1b0c42FFA531710b6CA", 6, "Base bridge", "Bridged USDC (legacy)") } },
  arbitrum: { family: "evm", id: 42161, name: "Arbitrum One", native: { symbol: "ETH", decimals: 18 }, confirmations: 3, finalityNote: "Arbitrum rollup: safe once posted to Ethereum, finalized with Ethereum.",
    rpcs: ["https://arb1.arbitrum.io/rpc", "https://arbitrum-one-rpc.publicnode.com", "https://arbitrum.drpc.org"], explorer: "https://arbiscan.io/tx/",
    tokens: { USDC: circle("0xaf88d065e77c8cC2239327C5EDb3A432268e5831"),
      "USDC.e": bridged("0xFF970A61A04b1cA14834A43f5dE4533eBDDB5CC8", 6, "Arbitrum bridge", "Bridged USDC"),
      USDT0: bridged("0xFd086bC7CD5C481DCC9C85ebE478A1C0b69FCbb9", 6, "USDT0", "Omnichain USDT0, not issued by Tether on this chain") } },
  optimism: { family: "evm", id: 10, name: "OP Mainnet", native: { symbol: "ETH", decimals: 18 }, confirmations: 3, finalityNote: "OP Stack L2: safe once posted to Ethereum, finalized with Ethereum.",
    rpcs: ["https://mainnet.optimism.io", "https://optimism-rpc.publicnode.com", "https://optimism.drpc.org"], explorer: "https://optimistic.etherscan.io/tx/",
    tokens: { USDC: circle("0x0b2C639c533813f4Aa9D7837CAf62653d097Ff85"),
      "USDC.e": bridged("0x7F5c764cBc14f9669B88837ca1490cCa17c31607", 6, "Optimism bridge", "Bridged USDC"),
      USDT: bridged("0x94b008aA00579c1307B0EF2c499aD98a8ce58e58", 6, "Optimism bridge", "Bridged USDT, not issued by Tether on this chain") } },
  polygon: { family: "evm", id: 137, name: "Polygon PoS", native: { symbol: "POL", decimals: 18 }, confirmations: 32, finalityNote: "Deterministic finality via Heimdall milestones; 32 blocks is a conservative default.",
    rpcs: ["https://polygon-bor-rpc.publicnode.com", "https://polygon.drpc.org"], explorer: "https://polygonscan.com/tx/",
    tokens: { USDC: circle("0x3c499c542cEF5E3811e1192ce70d8cC03d5c3359"),
      "USDC.e": bridged("0x2791Bca1f2de4661ED88A30C99A7a9449Aa84174", 6, "Polygon PoS bridge", "Bridged USDC"),
      USDT0: bridged("0xc2132D05D31c914a87C6611C10748AEb04B58e8F", 6, "USDT0", "Polygon USDT, now USDT0; not issued by Tether on this chain") } },
  avalanche: { family: "evm", id: 43114, name: "Avalanche C-Chain", native: { symbol: "AVAX", decimals: 18 }, confirmations: 1, finalityNote: "Snowman consensus gives near-instant finality.",
    rpcs: ["https://api.avax.network/ext/bc/C/rpc", "https://avalanche-c-chain-rpc.publicnode.com", "https://avalanche.drpc.org"], explorer: "https://snowtrace.io/tx/",
    tokens: { USDC: circle("0xB97EF9Ef8734C71904D8002F8b6Bc66Dd9c48a6E"), USDT: tether("0x9702230A8Ea53601f5cD2dc00fDBc13d4dF4A8c7"), EURC: circle("0xC891EB4cbdEFf6e073e859e987815Ed1505c2ACD") } },
  bnb: { family: "evm", id: 56, name: "BNB Smart Chain", native: { symbol: "BNB", decimals: 18 }, confirmations: 15, finalityNote: "Fast finality usually within a few blocks; 15 is a conservative default.",
    rpcs: ["https://bsc-dataseed.bnbchain.org", "https://bsc-rpc.publicnode.com"], explorer: "https://bscscan.com/tx/",
    tokens: { USDT: bridged("0x55d398326f99059fF775485246999027B3197955", 18, "Binance-Peg", "Binance-Peg USDT, 18 decimals, not issued by Tether"),
      USDC: bridged("0x8AC76a51cc950d9822D68b83fE1Ad97B32Cd580d", 18, "Binance-Peg", "Binance-Peg USDC, 18 decimals, not issued by Circle") } },
  celo: { family: "evm", id: 42220, name: "Celo", native: { symbol: "CELO", decimals: 18 }, confirmations: 3, finalityNote: "Ethereum L2 (OP Stack).",
    rpcs: ["https://forno.celo.org", "https://celo-rpc.publicnode.com", "https://celo.drpc.org"], explorer: "https://celoscan.io/tx/",
    tokens: { USDC: circle("0xcebA9300f2b948710d2653dD7B07f33A8B32118C"), USDT: tether("0x48065fbBE25f71C9282ddf5e1cD6D6A887483D5e") } },
  linea: { family: "evm", id: 59144, name: "Linea", native: { symbol: "ETH", decimals: 18 }, confirmations: 3, finalityNote: "zk rollup: finalized once the proof lands on Ethereum.",
    rpcs: ["https://rpc.linea.build", "https://linea-rpc.publicnode.com", "https://linea.drpc.org"], explorer: "https://lineascan.build/tx/",
    tokens: { USDC: circle("0x176211869cA2b568f2A7D4EE941E073a821EE1ff") } },
  zksync: { family: "evm", id: 324, name: "ZKsync Era", native: { symbol: "ETH", decimals: 18 }, confirmations: 3, finalityNote: "zk rollup: finalized once the proof lands on Ethereum.",
    rpcs: ["https://mainnet.era.zksync.io", "https://zksync.drpc.org"], explorer: "https://explorer.zksync.io/tx/",
    tokens: { USDC: circle("0x1d17CBcF0D6D143135aE902365D2E5e2A16538D4") } },
  unichain: { family: "evm", id: 130, name: "Unichain", native: { symbol: "ETH", decimals: 18 }, confirmations: 3, finalityNote: "OP Stack L2.",
    rpcs: ["https://mainnet.unichain.org", "https://unichain-rpc.publicnode.com", "https://unichain.drpc.org"], explorer: "https://uniscan.xyz/tx/",
    tokens: { USDC: circle("0x078D782b760474a361dDA0AF3839290b0EF57AD6") } },
  worldchain: { family: "evm", id: 480, name: "World Chain", native: { symbol: "ETH", decimals: 18 }, confirmations: 3, finalityNote: "OP Stack L2.",
    rpcs: ["https://worldchain-mainnet.g.alchemy.com/public", "https://480.rpc.thirdweb.com"], explorer: "https://worldscan.org/tx/",
    tokens: { USDC: circle("0x79A02482A880bCe3F13E09da970dC34dB4cD24D1"), EURC: circle("0x1C60ba0A0eD1019e8Eb035E6daF4155A5cE2380B") } },
  ink: { family: "evm", id: 57073, name: "Ink", native: { symbol: "ETH", decimals: 18 }, confirmations: 3, finalityNote: "OP Stack L2.",
    rpcs: ["https://rpc-gel.inkonchain.com", "https://rpc-qnd.inkonchain.com", "https://ink.drpc.org"], explorer: "https://explorer.inkonchain.com/tx/",
    tokens: { USDC: circle("0x2D270e6886d130D724215A266106e6832161EAEd") } },
  sonic: { family: "evm", id: 146, name: "Sonic", native: { symbol: "S", decimals: 18 }, confirmations: 1, finalityNote: "Sub-second deterministic finality.",
    rpcs: ["https://rpc.soniclabs.com", "https://sonic-rpc.publicnode.com", "https://sonic.drpc.org"], explorer: "https://sonicscan.org/tx/",
    tokens: { USDC: circle("0x29219dd400f2Bf60E5a23d13Be72B486D4038894") } },
  sei: { family: "evm", id: 1329, name: "Sei", native: { symbol: "SEI", decimals: 18 }, confirmations: 1, finalityNote: "Instant finality.",
    rpcs: ["https://evm-rpc.sei-apis.com", "https://sei-evm-rpc.publicnode.com", "https://sei.drpc.org"], explorer: "https://seitrace.com/tx/",
    tokens: { USDC: circle("0xe15fC38F6D8c56aF07bbCBe3BAf5708A2Bf42392") } },
  hyperevm: { family: "evm", id: 999, name: "HyperEVM", native: { symbol: "HYPE", decimals: 18 }, confirmations: 3, finalityNote: "HyperBFT consensus; one-block finality.",
    rpcs: ["https://rpc.hyperliquid.xyz/evm", "https://hyperliquid.drpc.org"], explorer: "https://hyperevmscan.io/tx/",
    tokens: { USDC: circle("0xb88339CB7199b77E23DB6E890353E22632Ba630f") } },
  monad: { family: "evm", id: 143, name: "Monad", native: { symbol: "MON", decimals: 18 }, confirmations: 3, finalityNote: "MonadBFT; fast finality.",
    rpcs: ["https://rpc.monad.xyz", "https://rpc1.monad.xyz", "https://monad.drpc.org"], explorer: "https://monadscan.com/tx/",
    tokens: { USDC: circle("0x754704Bc059F8C67012fEd69BC8A327a5aafb603") } },
  plasma: { family: "evm", id: 9745, name: "Plasma", native: { symbol: "XPL", decimals: 18 }, confirmations: 3, finalityNote: "PlasmaBFT; fast finality.",
    rpcs: ["https://rpc.plasma.to"], explorer: "https://plasmascan.to/tx/",
    tokens: { USDC: circle("0x2d661C89D812261039AF9764eceaAee884f5F67F") } },
  cronos: { family: "evm", id: 25, name: "Cronos", native: { symbol: "CRO", decimals: 18 }, confirmations: 3, finalityNote: "CometBFT; instant finality.",
    rpcs: ["https://evm.cronos.org", "https://cronos-evm-rpc.publicnode.com", "https://cronos.drpc.org"], explorer: "https://cronoscan.com/tx/",
    tokens: { USDC: circle("0x3D7F2C478aAfdB65542BCB44bCeeC05849999d2D"), EURC: circle("0xA6dE01a2d62C6B5f3525d768f34d276652C554c8") } },
  kaia: { family: "evm", id: 8217, name: "Kaia", native: { symbol: "KAIA", decimals: 18 }, confirmations: 1, finalityNote: "Instant finality.",
    rpcs: ["https://public-en.node.kaia.io"], explorer: "https://kaiascan.io/tx/",
    tokens: { USDT: tether("0xd077a400968890eacc75cdc901f0356c943e4fdb") } },
  xdc: { family: "evm", id: 50, name: "XDC Network", native: { symbol: "XDC", decimals: 18 }, confirmations: 3, finalityNote: "XDPoS 2.0; fast finality.",
    rpcs: ["https://erpc.xinfin.network", "https://xdc.drpc.org"], explorer: "https://xdcscan.com/tx/",
    tokens: { USDC: circle("0xfA2958CB79b0491CC627c1557F441eF849Ca8eb1") } },
  xlayer: { family: "evm", id: 196, name: "X Layer", native: { symbol: "OKB", decimals: 18 }, confirmations: 3, finalityNote: "Ethereum L2.",
    rpcs: ["https://xlayer.drpc.org", "https://xlayerrpc.okx.com", "https://rpc.xlayer.tech"], explorer: "https://www.oklink.com/xlayer/tx/",
    tokens: { USDC: circle("0xB6CEceAB302E2E4948951eE7843FC24E92933061") } },
  plume: { family: "evm", id: 98866, name: "Plume", native: { symbol: "PLUME", decimals: 18 }, confirmations: 3, finalityNote: "Ethereum L2.",
    rpcs: ["https://rpc.plume.org", "https://plume.drpc.org"], explorer: "https://explorer.plume.org/tx/",
    tokens: { USDC: circle("0x222365EF19F7947e5484218551B56bb3965Aa7aF") } },
  morph: { family: "evm", id: 2818, name: "Morph", native: { symbol: "ETH", decimals: 18 }, confirmations: 3, finalityNote: "Ethereum L2.",
    rpcs: ["https://rpc-quicknode.morphl2.io", "https://rpc.morphl2.io"], explorer: "https://explorer.morphl2.io/tx/",
    tokens: { USDC: circle("0xCfb1186F4e93D60E60a8bDd997427D1F33bc372B") } },

  // ---------- Non-EVM ----------
  solana: { family: "solana", name: "Solana", native: { symbol: "SOL", decimals: 9 }, finality: "finalized", finalityNote: "Commitment levels: confirmed (~1s) or finalized (~13s, default).",
    rpcs: ["https://solana-rpc.publicnode.com", "https://api.mainnet-beta.solana.com"], explorer: "https://solscan.io/tx/",
    // api.mainnet-beta refuses requests from browser origins (HTTP 403); it is a server-side fallback only.
    // Checked 2026-12-15: no free, CORS-enabled alternative was found (drpc needs a paid plan for Solana, Ankr needs a key).
    serverOnlyRpcs: ["https://api.mainnet-beta.solana.com"],
    tokens: { USDC: { address: "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v", decimals: 6, kind: "native", issuer: "Circle" },
      USDT: { address: "Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB", decimals: 6, kind: "native", issuer: "Tether" },
      EURC: { address: "HzwqbKZw8HxMN6bF2yFZNrht3c2iXXzpKcFu7uBEDKtr", decimals: 6, kind: "native", issuer: "Circle" } } },
  tron: { family: "tron", name: "Tron", native: { symbol: "TRX", decimals: 6 }, confirmations: 19, finalityNote: "A block is irreversible once solidified (19 blocks, about 1 minute).",
    rpcs: ["https://api.trongrid.io", "https://tron-rpc.publicnode.com"], explorer: "https://tronscan.org/#/transaction/",
    tokens: { USDT: { address: "TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6t", decimals: 6, kind: "native", issuer: "Tether" } } },
  bitcoin: { family: "bitcoin", name: "Bitcoin", native: { symbol: "BTC", decimals: 8 }, confirmations: 2, defaultToken: "native", finalityNote: "Probabilistic; 2 confirmations by default, 6 for large amounts.",
    rpcs: ["https://mempool.space/api", "https://blockstream.info/api"], explorer: "https://mempool.space/tx/",
    tokens: {} },
  // Monero hides amounts, recipients and senders, so the chain alone cannot answer "was this address paid?".
  // Every check needs exactly one of `proof`: the payer's transaction key or OutProofV2 string, or the
  // recipient's private view key (library / self-host only; the hosted API refuses view keys). See src/monero.js.
  monero: { family: "monero", name: "Monero", network: "mainnet", native: { symbol: "XMR", decimals: 12 }, confirmations: 10, defaultToken: "native",
    proof: ["txKey", "txProof", "viewKey"],
    finalityNote: "Probabilistic; 10 confirmations (about 20 minutes) by default, the depth at which Monero itself lets outputs be spent.",
    rpcs: ["https://xmr-node.cakewallet.com:18081", "https://node.sethforprivacy.com"], explorer: "https://xmrchain.net/tx/",
    tokens: {} },

  // ---------- Testnets (sandbox) ----------
  "ethereum-sepolia": { family: "evm", id: 11155111, name: "Ethereum Sepolia", testnet: true, native: { symbol: "ETH", decimals: 18 }, confirmations: 3,
    rpcs: ["https://ethereum-sepolia-rpc.publicnode.com", "https://sepolia.drpc.org"], explorer: "https://sepolia.etherscan.io/tx/",
    tokens: { USDC: circle("0x1c7D4B196Cb0C7B01d743Fbc6116a902379C7238") } },
  "base-sepolia": { family: "evm", id: 84532, name: "Base Sepolia", testnet: true, native: { symbol: "ETH", decimals: 18 }, confirmations: 3,
    rpcs: ["https://sepolia.base.org", "https://base-sepolia-rpc.publicnode.com"], explorer: "https://sepolia.basescan.org/tx/",
    tokens: { USDC: circle("0x036CbD53842c5426634e7929541eC2318f3dCF7e") } },
  "arbitrum-sepolia": { family: "evm", id: 421614, name: "Arbitrum Sepolia", testnet: true, native: { symbol: "ETH", decimals: 18 }, confirmations: 3,
    rpcs: ["https://sepolia-rollup.arbitrum.io/rpc", "https://arbitrum-sepolia-rpc.publicnode.com"], explorer: "https://sepolia.arbiscan.io/tx/",
    tokens: { USDC: circle("0x75faf114eafb1BDbe2F0316DF893fd58CE46AA4d") } },
};

/** Rails that are not supported, with the reason (shown in the chain directory). */
export const NOT_SUPPORTED = [
  { name: "Lightning Network", reason: "Payments are off-chain; verifying them needs the receiving node (BTCPay Server and node-side tools cover this)." },
  { name: "Gnosis, Scroll, Mantle, Blast, Arbitrum Nova, Abstract", reason: "No issuer-native USDC/USDT/EURC in the issuers' published lists today; bridged tokens will be added only after their bridge sources are verified. Custom tokens work with token + decimals." },
];
