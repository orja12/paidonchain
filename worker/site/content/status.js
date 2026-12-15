// Public status page. Every check runs live in the visitor's browser when the page opens.
// No uptime history is shown because none is recorded yet.
import { REGISTRY } from "../../../src/registry.js";

const esc = s => String(s).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const row = (id, name, help) => `<li class="st-row" id="${id}"><div><b>${name}</b><small>${help}</small></div><p class="st-val"><span class="dot wait"></span><span class="txt">Checking…</span></p></li>`;

export function statusPage() {
  const rpcRows = Object.entries(REGISTRY).map(([k, c]) => `<li class="st-row"><div><b><a href="/chains/${k}">${esc(c.name)}</a></b><small>${c.rpcs.length} public RPC${c.rpcs.length > 1 ? "s" : ""}${c.testnet ? " · testnet" : ""}</small></div><p class="rpc-health st-val" data-chain="${k}" data-family="${c.family}" data-rpcs="${esc(JSON.stringify(c.rpcs))}" data-server-only="${esc(JSON.stringify(c.serverOnlyRpcs || []))}"><span class="dot"></span><span class="txt">Waiting…</span></p></li>`).join("\n");
  return `<section class="page-head"><div class="wrap">
<span class="eyebrow"><span class="pill live">Live checks</span> Run from your browser</span>
<h1>Status</h1>
<p class="lead">These checks run live in your browser each time you open this page: the hosted API, receipt signing, the claims ledger and every public RPC PaidOnChain uses. No uptime history is published yet, and the hosted API runs on free infrastructure without an SLA.</p>
<div class="acts"><button class="btn" type="button" id="recheck">Check again</button><span class="calc-note" id="checked"></span></div>
</div></section>
<div class="wrap status">
<h2>Service</h2>
<ul class="st-list">
${row("s-api", "Hosted API", "<code>GET /v1/health</code>")}
${row("s-sign", "Receipt signing", "Ed25519 signatures on receipts")}
${row("s-keys", "Public keys", "<code>/.well-known/paidonchain-keys.json</code>")}
${row("s-ledger", "Double-claim ledger", "<code>claim: true</code> on <code>/v1/verify</code>")}
${row("s-chains", "Chain registry", "<code>GET /v1/chains</code>")}
${row("s-rpc", "Public RPCs", "summary of the networks below")}
</ul>
<h2>Networks</h2>
<p class="calc-note">Reachability of each public RPC from your browser. Self-hosted and hosted verification can use private RPCs (<code>RPC_&lt;CHAIN&gt;</code>), which are not shown here.</p>
<ul class="st-list rpc-list">
${rpcRows}
</ul>
<p>Report a problem: <a href="https://github.com/orja12/paidonchain/issues">GitHub issues</a>. Machine-readable: <a href="/v1/health">/v1/health</a>, <a href="/openapi.json">/openapi.json</a>.</p>
</div>`;
}
