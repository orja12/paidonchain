// Generates an Ed25519 private JWK for signing PaidOnChain receipts (Node 20+, no packages).
// Usage (send it straight into a Cloudflare secret; never commit or paste it anywhere):
//   node scripts/generate-receipt-key.mjs poc-2026-12 > receipt-key.jwk.json
//   npx wrangler secret put RECEIPT_SIGNING_JWK < receipt-key.jwk.json
//   rm receipt-key.jwk.json
// The public half is published automatically at /.well-known/paidonchain-keys.json.
const kid = process.argv[2] || "poc-" + new Date().toISOString().slice(0, 7);
if (!/^[A-Za-z0-9._:-]{1,64}$/.test(kid)) { console.error("kid must match [A-Za-z0-9._:-]{1,64}"); process.exit(1); }
const { privateKey } = await crypto.subtle.generateKey({ name: "Ed25519" }, true, ["sign", "verify"]);
const jwk = await crypto.subtle.exportKey("jwk", privateKey);
process.stdout.write(JSON.stringify({ kty: jwk.kty, crv: jwk.crv, x: jwk.x, d: jwk.d, kid, alg: "EdDSA" }) + "\n");
console.error(`Generated Ed25519 key "${kid}". Public x = ${jwk.x}. Keep the private key secret.`);
