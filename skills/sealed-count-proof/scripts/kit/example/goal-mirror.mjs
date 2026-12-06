// The goal example's hashes in plain JavaScript, with nothing from the Midnight packages. A member's page computes a seal with this, and
// an auditor checks an opening it was handed against the seal on chain. It has to match goal.compact to the bit; goal.test.mjs holds
// the two together.
// What the test shows for the Compact compiler 0.37.0 (and 0.36.1 before it): persistentHash is SHA-256 of the fields in order. Bytes<32> as they are; a
// Uint<64> as 8 bytes, lowest byte first; a Uint<8> as one byte.
import { createHash } from 'node:crypto';

const sha = (...parts) => { const h = createHash('sha256'); for (const p of parts) h.update(p); return new Uint8Array(h.digest()); };
const b32 = (b) => { if (!(b instanceof Uint8Array) || b.length !== 32) throw new Error('expected 32 bytes'); return b; };
const u8 = (n) => { const v = Number(n); if (!Number.isInteger(v) || v < 0 || v > 255) throw new Error(`${n} is not a Uint<8>`); return Uint8Array.of(v); };
const u64 = (n) => { const v = BigInt(n); if (v < 0n || v >= 1n << 64n) throw new Error(`${n} is not a Uint<64>`); const out = new Uint8Array(8); new DataView(out.buffer).setBigUint64(0, v, true); return out; };
const tag = (s) => { const out = new Uint8Array(32); out.set(new TextEncoder().encode(s)); return out; }; // pad(32, s)

export const keyId = (sk) => sha(tag('goal:key:v1'), b32(sk));
export const commitOf = (opening, slot, self) => sha(tag('goal:commit:v1'), b32(opening.nonce), u64(opening.amount), u8(slot), b32(self));
/** What the auditor's two proofs say, for a list of the sealed amounts (leave out a slot nobody sealed). */
export const reaches = (amounts, goal) => amounts.reduce((n, a) => n + BigInt(a), 0n) >= BigInt(goal);
