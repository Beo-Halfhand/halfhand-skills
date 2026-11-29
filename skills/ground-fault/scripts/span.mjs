// span.mjs: exact linear algebra over the rationals, for one question: is this unknown fixed by these equations?
// Each public fact the checker models is a linear equation over the hidden changes (a total is a sum, a revealed
// amount is one unknown). An unknown can be worked out exactly when its unit vector lies in the span of the fact
// rows. Rows are arrays of BigInt; elimination is fraction-free (cross-multiply, then divide by the gcd), so no
// rounding can make a leak appear or disappear. Zero dependencies.

const abs = (x) => (x < 0n ? -x : x);
const gcd = (a, b) => { a = abs(a); b = abs(b); while (b) [a, b] = [b, a % b]; return a; };

function normalize(row) {
  let g = 0n;
  for (const v of row) if (v) g = gcd(g, v);
  if (g > 1n) for (let i = 0; i < row.length; i++) row[i] /= g;
  return row;
}

export class Span {
  constructor(n) { this.n = n; this.basis = []; }   // basis: [{ row, pivot }], each reduced against the earlier ones

  reduce(input) {
    if (input.length !== this.n) throw new Error(`row has ${input.length} columns, expected ${this.n}`);
    let row = input.map((v) => BigInt(v));
    for (const { row: b, pivot } of this.basis) {
      const c = row[pivot];
      if (!c) continue;
      const k = b[pivot];
      row = row.map((v, i) => v * k - b[i] * c);
      normalize(row);
    }
    return row;
  }

  /** Adds a row; returns true when it raised the rank. */
  add(input) {
    const row = this.reduce(input);
    const pivot = row.findIndex((v) => v !== 0n);
    if (pivot < 0) return false;
    this.basis.push({ row, pivot });
    return true;
  }

  contains(input) { return this.reduce(input).every((v) => v === 0n); }

  get rank() { return this.basis.length; }
}

export const unit = (n, i) => Array.from({ length: n }, (_, j) => (j === i ? 1 : 0));

/** Is unknown i fixed by these rows? */
export function determined(n, rows, i) {
  const s = new Span(n);
  for (const r of rows) s.add(r);
  return s.contains(unit(n, i));
}
