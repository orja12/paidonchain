// Minimal base58 (Bitcoin alphabet) decoding and Tron address helpers. No dependencies.
const ALPHABET = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
const MAP = Object.fromEntries([...ALPHABET].map((c, i) => [c, BigInt(i)]));

/** Decode base58 to bytes; returns null for invalid input. */
export function base58Decode(s) {
  if (typeof s !== "string" || !s.length || s.length > 128) return null;
  let n = 0n;
  for (const c of s) { const v = MAP[c]; if (v === undefined) return null; n = n * 58n + v; }
  const bytes = [];
  while (n > 0n) { bytes.unshift(Number(n & 0xffn)); n >>= 8n; }
  for (const c of s) { if (c === "1") bytes.unshift(0); else break; }
  return new Uint8Array(bytes);
}

const hex = b => [...b].map(x => x.toString(16).padStart(2, "0")).join("");

async function sha256(bytes) {
  const subtle = globalThis.crypto?.subtle;
  if (!subtle) throw new Error("Web Crypto (crypto.subtle) is required");
  return new Uint8Array(await subtle.digest("SHA-256", bytes));
}

/**
 * Validate a Tron base58check address (T...) and return its 20-byte hex body (lowercase, no 0x/41 prefix),
 * or null if invalid. Checksum = first 4 bytes of sha256(sha256(payload)).
 */
export async function tronAddressToHex(addr) {
  const b = base58Decode(addr);
  if (!b || b.length !== 25 || b[0] !== 0x41) return null;
  const payload = b.slice(0, 21), check = b.slice(21);
  const h = await sha256(await sha256(payload));
  for (let i = 0; i < 4; i++) if (h[i] !== check[i]) return null;
  return hex(payload.slice(1));
}

/** True if s is a base58 string decoding to exactly 32 bytes (Solana public key / mint). */
export function isSolanaAddress(s) {
  const b = base58Decode(s);
  return !!b && b.length === 32;
}

/** Encode bytes as base58 (Bitcoin alphabet). */
export function base58Encode(bytes) {
  let n = 0n;
  for (const b of bytes) n = n * 256n + BigInt(b);
  let s = "";
  while (n > 0n) { s = ALPHABET[Number(n % 58n)] + s; n /= 58n; }
  for (const b of bytes) { if (b === 0) s = "1" + s; else break; }
  return s;
}

/** Convert a 20-byte hex address (with or without 0x / 41 prefix) to a Tron base58check address, or null. */
export async function tronHexToAddress(h) {
  let x = String(h || "").toLowerCase().replace(/^0x/, "");
  if (x.length === 42 && x.startsWith("41")) x = x.slice(2);
  if (!/^[0-9a-f]{40}$/.test(x)) return null;
  const payload = new Uint8Array(21); payload[0] = 0x41;
  for (let i = 0; i < 20; i++) payload[i + 1] = parseInt(x.slice(i * 2, i * 2 + 2), 16);
  const c = await sha256(await sha256(payload));
  const out = new Uint8Array(25); out.set(payload); out.set(c.slice(0, 4), 21);
  return base58Encode(out);
}
