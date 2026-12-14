// Hand-built SVG artwork for the site. Colours come from CSS custom properties, so every piece
// follows the light/dark theme. Nothing here is a trademark or third-party asset.

// Static hero poster: same composition as the WebGL scene. Shown first, and kept if WebGL is unavailable.
export const POSTER = `<svg class="poster" viewBox="0 0 1600 900" preserveAspectRatio="xMaxYMid slice" aria-hidden="true" focusable="false">
<defs>
<radialGradient id="pg-core" cx="50%" cy="50%" r="50%"><stop offset="0" stop-color="var(--acc)" stop-opacity=".55"/><stop offset="1" stop-color="var(--acc)" stop-opacity="0"/></radialGradient>
<radialGradient id="pg-seal" cx="50%" cy="50%" r="50%"><stop offset="0" stop-color="var(--seal)" stop-opacity=".45"/><stop offset="1" stop-color="var(--seal)" stop-opacity="0"/></radialGradient>
<linearGradient id="pg-ra" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="var(--base)" stop-opacity="0"/><stop offset=".35" stop-color="var(--base)"/></linearGradient>
<linearGradient id="pg-rb" x1="0" y1="1" x2="1" y2="0"><stop offset="0" stop-color="var(--arb)" stop-opacity="0"/><stop offset=".35" stop-color="var(--arb)"/></linearGradient>
</defs>
<path d="M690 150 C 820 250, 960 360, 1072 438" stroke="url(#pg-ra)" stroke-width="5" fill="none" stroke-linecap="round"/>
<path d="M690 760 C 820 660, 960 545, 1072 466" stroke="url(#pg-rb)" stroke-width="5" fill="none" stroke-linecap="round"/>
<path d="M1170 452 C 1240 448, 1300 450, 1350 452" stroke="var(--seal)" stroke-width="3.5" fill="none" stroke-linecap="round"/>
<g fill="var(--base)"><circle cx="770" cy="210" r="10"/><circle cx="880" cy="292" r="10"/><circle cx="990" cy="378" r="10"/></g>
<g fill="var(--arb)"><circle cx="770" cy="700" r="10"/><circle cx="880" cy="616" r="10"/><circle cx="990" cy="528" r="10"/></g>
<circle cx="1120" cy="452" r="220" fill="url(#pg-core)"/>
<g fill="none" stroke="var(--acc)" stroke-width="2.2" stroke-linejoin="round">
<polygon points="1120,364 1196,408 1196,496 1120,540 1044,496 1044,408"/>
<polyline points="1120,364 1120,452 1196,496"/><polyline points="1120,452 1044,496"/>
<polyline points="1044,408 1120,452 1196,408" opacity=".55"/><polyline points="1120,540 1120,452" opacity=".55"/>
</g>
<ellipse cx="1120" cy="452" rx="138" ry="48" fill="none" stroke="var(--acc)" stroke-width="2" opacity=".75" transform="rotate(-16 1120 452)"/>
<ellipse cx="1120" cy="452" rx="156" ry="70" fill="none" stroke="var(--acc)" stroke-width="1.4" opacity=".5" transform="rotate(22 1120 452)"/>
<circle cx="1450" cy="452" r="170" fill="url(#pg-seal)"/>
<circle cx="1450" cy="452" r="100" fill="none" stroke="var(--seal)" stroke-width="5"/>
<circle cx="1450" cy="452" r="82" fill="none" stroke="var(--seal)" stroke-width="2" stroke-dasharray="3 7"/>
<path d="M1416 454 L 1440 478 L 1488 427" fill="none" stroke="var(--seal)" stroke-width="10" stroke-linecap="round" stroke-linejoin="round"/>
</svg>`;

const node = (i, x, label, sub, icon) => `<g class="node n${i}" transform="translate(${x} 58)">
<rect width="118" height="112" rx="16"/>
<g class="ic" transform="translate(41 16)">${icon}</g>
<text x="59" y="78" text-anchor="middle">${label}</text>
<text class="sub" x="59" y="96" text-anchor="middle">${sub}</text></g>`;

// Pipeline diagram used by the scroll story (data-s = active stage 0..3).
export const PIPELINE = `<svg class="dg" data-s="0" viewBox="0 0 640 230" role="img" aria-label="Pipeline: on-chain transfer, then /v1/verify, then a signed Ed25519 receipt, then offline verification and fulfillment">
<path class="link rail-b" d="M4 40 C 24 40, 26 92, 44 104"/><path class="link rail-a" d="M4 188 C 24 188, 26 136, 44 124"/>
<path class="flow rail-b f0" d="M4 40 C 24 40, 26 92, 44 104"/><path class="flow rail-a f0" d="M4 188 C 24 188, 26 136, 44 124"/>
<path class="link" d="M162 114 H 194"/><path class="link" d="M312 114 H 344"/><path class="link" d="M462 114 H 494"/>
<path class="flow f0" d="M162 114 H 194"/><path class="flow f1" d="M312 114 H 344"/><path class="flow f2" d="M462 114 H 494"/>
${node(0, 44, "Transfer", "EVM · SOL · TRX · BTC", `<circle cx="18" cy="18" r="16"/><path d="M18 9v18M23 13.5c-1-1.6-3-2.5-5-2.5-2.8 0-4.6 1.4-4.6 3.4 0 4.6 9.6 2.4 9.6 7 0 2-2 3.6-5 3.6-2.2 0-4.2-1-5.2-2.6"/>`)}
${node(1, 194, "/v1/verify", "status · token · amount", `<circle cx="16" cy="16" r="11"/><path d="M24 24l9 9M11.5 16l3.2 3.2L21 12.8"/>`)}
${node(2, 344, "Signed receipt", "Ed25519 · kid", `<circle cx="18" cy="18" r="16"/><circle cx="18" cy="18" r="11" stroke-dasharray="2 3"/><path d="M12.5 18.5l3.6 3.6 7.4-7.6"/>`)}
<circle class="seal-ring" cx="403" cy="114" r="68"/>
${node(3, 494, "Fulfilled", "unique (chain, tx)", `<path d="M4 10l14-7 14 7v16l-14 7-14-7z"/><path d="M4 10l14 7 14-7M18 17v16"/>`)}
<g class="ok"><circle cx="606" cy="62" r="13" fill="var(--acc)"/><path d="M600 62l4 4 8-8" stroke="var(--acc-ink)" stroke-width="2.6" fill="none" stroke-linecap="round" stroke-linejoin="round"/></g>
<text x="8" y="28" class="lbl lbl-b">evm</text>
<text x="8" y="210" class="lbl lbl-a">sol · trx · btc</text>
</svg>`;

// Feature illustrations (viewBox 320x180).
const box = (x, y, w, h, r = 10, cls = "il-surf") => `<rect class="${cls}" x="${x}" y="${y}" width="${w}" height="${h}" rx="${r}"/>`;
export const ILLUSTRATIONS = {
  zero: `<svg viewBox="0 0 320 180" aria-hidden="true">
${box(98, 34, 124, 112, 18)}
<path class="il-acc" d="M138 76h44M138 94h30M138 112h38"/>
<text class="il-txt" x="160" y="62" text-anchor="middle">paidonchain</text>
<g class="il-mut"><text x="40" y="52">deps</text><text x="246" y="52">size</text></g>
<text x="40" y="84" class="il-txt il-big">0</text><text x="246" y="84" class="il-txt il-mid">11 kB</text>
<path class="il-line" d="M40 100h40M246 100h40"/>
<g class="il-mut"><text x="40" y="124">fetch</text><text x="40" y="140">WebCrypto</text><text x="246" y="124">Node</text><text x="246" y="140">Workers</text></g>
</svg>`,
  failover: `<svg viewBox="0 0 320 180" aria-hidden="true">
${box(24, 30, 92, 34)}${box(24, 74, 92, 34)}${box(24, 118, 92, 34)}
<text class="il-txt" x="70" y="51" text-anchor="middle">rpc #1</text><text class="il-txt" x="70" y="95" text-anchor="middle">rpc #2</text><text class="il-txt" x="70" y="139" text-anchor="middle">rpc #3</text>
<path class="il-bad" d="M126 40l10 10M136 40l-10 10"/>
<path class="il-line" d="M116 47 C 170 47, 170 90, 214 90"/>
<path class="il-dash" d="M116 91 H 214"/>
<path class="il-line" d="M116 135 C 170 135, 170 92, 214 92"/>
${box(214, 64, 82, 54, 14, "il-soft")}
<path class="il-acc" d="M238 91l9 9 18-19"/>
<text class="il-mut" x="160" y="168" text-anchor="middle">timeout · failover · strict parsing</text>
</svg>`,
  replay: `<svg viewBox="0 0 320 180" aria-hidden="true">
${box(30, 40, 112, 100, 14)}
<text class="il-mut" x="44" y="62">payments</text>
<path class="il-line" d="M44 72h84"/>
<text class="il-txt" x="44" y="92">0xab… → #1042</text>
<text class="il-txt" x="44" y="114" opacity=".55">0xcd… → #1043</text>
<path class="il-dash" d="M150 90 H 196"/>
${box(196, 58, 96, 64, 14)}
<text class="il-txt" x="244" y="84" text-anchor="middle">0xab… → #1050</text>
<path class="il-bad" d="M230 98l28 14M258 98l-28 14" opacity=".9"/>
<text class="il-mut" x="160" y="164" text-anchor="middle">UNIQUE (chain, tx) · one tx pays one order</text>
</svg>`,
  selfhost: `<svg viewBox="0 0 320 180" aria-hidden="true">
<path class="il-ink" d="M100 120a30 30 0 0 1 4-59.7A42 42 0 0 1 184 54a34 34 0 0 1 36 66z"/>
<path class="il-acc" d="M138 98l14-14 14 14M152 84v34"/>
${box(110, 124, 100, 28, 8)}
<text class="il-txt" x="160" y="143" text-anchor="middle">your-domain.com</text>
<g class="il-mut"><text x="24" y="40">wrangler deploy</text><text x="232" y="40">your key</text></g>
<circle class="il-seal" cx="262" cy="70" r="14"/><path class="il-seal" d="M262 84v22M262 98h8M262 104h6"/>
</svg>`,
  canonical: `<svg viewBox="0 0 320 180" aria-hidden="true">
${box(36, 46, 104, 88, 16, "il-soft")}
<circle class="il-acc" cx="88" cy="80" r="18"/><path class="il-acc" d="M80 81l6 6 11-12"/>
<text class="il-txt" x="88" y="122" text-anchor="middle">0x8335…2913</text>
${box(180, 46, 104, 88, 16)}
<circle class="il-ink" cx="232" cy="80" r="18" stroke-dasharray="3 4"/><path class="il-bad" d="M225 73l14 14M239 73l-14 14"/>
<text class="il-txt" x="232" y="122" text-anchor="middle">"USDC" (fake)</text>
<text class="il-mut" x="160" y="164" text-anchor="middle">only the canonical contract counts</text>
</svg>`,
  receipts: `<svg viewBox="0 0 320 180" aria-hidden="true">
${box(40, 30, 132, 124, 14)}
<g class="il-mut"><text x="54" y="54">chain   base</text><text x="54" y="72">tx      0xab…</text><text x="54" y="90">order   1042</text><text x="54" y="108">ok      true</text><text x="54" y="126">kid     poc-2026-12</text></g>
<circle class="il-seal il-pulse" cx="232" cy="92" r="44"/>
<circle class="il-seal" cx="232" cy="92" r="34" stroke-dasharray="2 4"/>
<path class="il-seal" d="M218 93l10 10 20-21" stroke-width="4" stroke-linecap="round" stroke-linejoin="round"/>
<text class="il-mut" x="232" y="160" text-anchor="middle">Ed25519 · JWKS</text>
</svg>`,
};

export const logo = (id = "lg") => `<svg width="28" height="28" viewBox="0 0 32 32" aria-hidden="true"><defs><linearGradient id="${id}" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="var(--acc)"/><stop offset="1" stop-color="var(--base)"/></linearGradient></defs><rect width="32" height="32" rx="9" fill="url(#${id})"/><circle cx="16" cy="16" r="9.5" fill="none" stroke="var(--acc-ink)" stroke-opacity=".35" stroke-width="1.4" stroke-dasharray="2 2.4"/><path d="M11 16.4l3.4 3.4L21.2 13" fill="none" stroke="var(--acc-ink)" stroke-width="2.8" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
