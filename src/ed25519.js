// Ed25519 group and scalar arithmetic for Monero verification (src/monero.js). Zero dependencies (BigInt).
//
// This is the curve arithmetic Monero's crypto-ops does, not EdDSA signing: receipts keep using Web Crypto.
// Checked against Monero's own vectors (tests/crypto/tests.txt) in test/monero.test.js.
//
// NOT constant-time: BigInt arithmetic leaks timing. That is fine for public data and for payer-supplied
// proofs. A private view key is only ever used here in your own process (never by the hosted API).
export const P = (1n << 255n) - 19n;
export const L = (1n << 252n) + 27742317777372353535851937790883648493n;
const D = 37095705934669439343138083508754565189542113879843219016388785533085940283555n;   // -121665/121666
const SQRT_M1 = 19681161376707505956807079304988542015446066515923890162744021073123829784752n;
const mod = (a, m = P) => { const r = a % m; return r < 0n ? r + m : r; };

function pow(b, e) { let r = 1n; b = mod(b); while (e > 0n) { if (e & 1n) r = r * b % P; b = b * b % P; e >>= 1n; } return r; }
const inv = a => pow(a, P - 2n);

export const bytesToInt = b => { let n = 0n; for (let i = b.length - 1; i >= 0; i--) n = (n << 8n) | BigInt(b[i]); return n; };   // little-endian
export const intToBytes = (n, len = 32) => { const o = new Uint8Array(len); for (let i = 0; i < len; i++) { o[i] = Number(n & 0xffn); n >>= 8n; } return o; };

// Points are extended coordinates [X, Y, Z, T] with x = X/Z, y = Y/Z, xy = T/Z.
export const IDENTITY = [0n, 1n, 1n, 0n];
const GX = 15112221349535400772501151409588531511454012693041857206046113283949847762202n;
const GY = 46316835694926478169428394003475163141307993866256225615783033603165251855960n;
export const G = [GX, GY, 1n, GX * GY % P];

export function add(a, b) {
  const A = (a[1] - a[0]) * (b[1] - b[0]) % P, B = (a[1] + a[0]) * (b[1] + b[0]) % P;
  const C = 2n * D * a[3] % P * b[3] % P, Dd = 2n * a[2] * b[2] % P;
  const E = B - A, F = Dd - C, Gg = Dd + C, H = B + A;
  return [mod(E * F), mod(Gg * H), mod(F * Gg), mod(E * H)];
}
function dbl(a) {
  const A = a[0] * a[0] % P, B = a[1] * a[1] % P, C = 2n * a[2] * a[2] % P;
  const H = A + B, E = H - (a[0] + a[1]) * (a[0] + a[1]) % P, Gg = A - B, F = C + Gg;
  return [mod(E * F), mod(Gg * H), mod(F * Gg), mod(E * H)];
}
/** Scalar multiplication k*pt (k is a non-negative BigInt). */
export function mul(k, pt) {
  let r = IDENTITY, q = pt;
  while (k > 0n) { if (k & 1n) r = add(r, q); q = dbl(q); k >>= 1n; }
  return r;
}
export const mul8 = pt => dbl(dbl(dbl(pt)));

/** Compress a point to its canonical 32-byte encoding. */
export function encode(pt) {
  const zi = inv(pt[2]), x = mod(pt[0] * zi), y = mod(pt[1] * zi);
  const out = intToBytes(y);
  out[31] |= Number(x & 1n) << 7;
  return out;
}
/**
 * Decompress 32 bytes to a point, or null when they are not a valid point.
 * Mirrors Monero's ge_frombytes_vartime, including its rejections (y >= p, x = 0 with the sign bit set).
 */
export function decode(bytes) {
  if (!(bytes instanceof Uint8Array) || bytes.length !== 32) return null;
  const sign = bytes[31] >> 7;
  const y = bytesToInt(bytes) & ((1n << 255n) - 1n);
  if (y >= P) return null;
  const y2 = y * y % P, u = mod(y2 - 1n), v = mod(D * y2 + 1n);
  // x = sqrt(u/v): candidate = u * v^3 * (u * v^7)^((p-5)/8)
  const v3 = v * v % P * v % P;
  let x = u * v3 % P * pow(u * v3 % P * v3 % P * v % P, (P - 5n) / 8n) % P;
  const vx2 = v * x % P * x % P;
  if (vx2 !== u) { if (vx2 !== mod(-u)) return null; x = x * SQRT_M1 % P; }
  if (x === 0n && sign) return null;
  if (Number(x & 1n) !== sign) x = P - x;
  return [x, y, 1n, x * y % P];
}
export const pointEquals = (a, b) => mod(a[0] * b[2] - b[0] * a[2]) === 0n && mod(a[1] * b[2] - b[1] * a[2]) === 0n;

/** Reduce little-endian bytes (any length) modulo the group order. */
export const scReduce = bytes => bytesToInt(bytes) % L;
/** Parse 32 bytes as a canonical scalar (< group order), or null. Mirrors Monero's sc_check. */
export function scalar(bytes) {
  if (!(bytes instanceof Uint8Array) || bytes.length !== 32) return null;
  const n = bytesToInt(bytes);
  return n < L ? n : null;
}
