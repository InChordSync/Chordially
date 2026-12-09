/** Exact arithmetic for the maths extension: rationals and quadratic surds p + q·√d. No floating point except where stated. */

const abs = (x: bigint) => (x < 0n ? -x : x);
function gcd(a: bigint, b: bigint): bigint {
  let x = abs(a);
  let y = abs(b);
  while (y !== 0n) [x, y] = [y, x % y];
  return x;
}

export class Fr {
  readonly n: bigint;
  readonly d: bigint;
  constructor(n: bigint, d: bigint = 1n) {
    if (d === 0n) throw new Error('Fr: zero denominator');
    const g = gcd(n, d) || 1n;
    const s = d < 0n ? -1n : 1n;
    this.n = (s * n) / g;
    this.d = (s * d) / g;
  }
  static of(v: Fr | number | bigint | string): Fr {
    if (v instanceof Fr) return v;
    if (typeof v === 'bigint') return new Fr(v);
    if (typeof v === 'number') {
      if (!Number.isInteger(v)) throw new Error('Fr.of: pass non-integers as strings');
      return new Fr(BigInt(v));
    }
    const s = v.trim();
    const slash = s.indexOf('/');
    if (slash >= 0) return new Fr(BigInt(s.slice(0, slash)), BigInt(s.slice(slash + 1)));
    const dot = s.indexOf('.');
    if (dot >= 0) {
      const decimals = s.length - dot - 1;
      return new Fr(BigInt(s.replace('.', '')), 10n ** BigInt(decimals));
    }
    return new Fr(BigInt(s));
  }
  add(o: Fr) {
    return new Fr(this.n * o.d + o.n * this.d, this.d * o.d);
  }
  sub(o: Fr) {
    return new Fr(this.n * o.d - o.n * this.d, this.d * o.d);
  }
  mul(o: Fr) {
    return new Fr(this.n * o.n, this.d * o.d);
  }
  div(o: Fr) {
    return new Fr(this.n * o.d, this.d * o.n);
  }
  neg() {
    return new Fr(-this.n, this.d);
  }
  sq() {
    return this.mul(this);
  }
  eq(o: Fr | number | string) {
    const x = Fr.of(o);
    return this.n === x.n && this.d === x.d;
  }
  cmp(o: Fr | number | string) {
    const x = Fr.of(o);
    const l = this.n * x.d;
    const r = x.n * this.d;
    return l < r ? -1 : l > r ? 1 : 0;
  }
  lt(o: Fr | number | string) {
    return this.cmp(o) < 0;
  }
  gt(o: Fr | number | string) {
    return this.cmp(o) > 0;
  }
  isZero() {
    return this.n === 0n;
  }
  isInt() {
    return this.d === 1n;
  }
  toNumber() {
    return Number(this.n) / Number(this.d);
  }
  key() {
    return `${this.n}/${this.d}`;
  }
}

/** n = k²·m with m square-free. */
function sqfree(n: bigint): [bigint, bigint] {
  let k = 1n;
  let p = 2n;
  let rest = n;
  while (p * p <= rest) {
    while (rest % (p * p) === 0n) {
      rest /= p * p;
      k *= p;
    }
    p += 1n;
  }
  return [k, rest];
}

export class Q {
  readonly p: Fr;
  readonly q: Fr;
  readonly d: bigint;
  constructor(p: Fr | number | string = 0, q: Fr | number | string = 0, d: bigint | number = 1) {
    let pp = Fr.of(p);
    let qq = Fr.of(q);
    let dd = BigInt(d);
    if (qq.isZero() || dd === 0n) {
      qq = new Fr(0n);
      dd = 1n;
    } else {
      const [k, m] = sqfree(dd);
      qq = qq.mul(new Fr(k));
      dd = m;
      if (dd === 1n) {
        pp = pp.add(qq);
        qq = new Fr(0n);
      }
    }
    this.p = pp;
    this.q = qq;
    this.d = dd;
  }
  static of(o: Q | Fr | number | string): Q {
    return o instanceof Q ? o : new Q(o);
  }
  private sharedRoot(o: Q): bigint {
    if (this.q.isZero()) return o.d;
    if (o.q.isZero()) return this.d;
    if (this.d !== o.d) throw new Error('mixed surds');
    return this.d;
  }
  add(x: Q | Fr | number | string) {
    const o = Q.of(x);
    return new Q(this.p.add(o.p), this.q.add(o.q), this.sharedRoot(o));
  }
  neg() {
    return new Q(this.p.neg(), this.q.neg(), this.d);
  }
  sub(x: Q | Fr | number | string) {
    return this.add(Q.of(x).neg());
  }
  mul(x: Q | Fr | number | string) {
    const o = Q.of(x);
    const d = this.sharedRoot(o);
    return new Q(
      this.p.mul(o.p).add(this.q.mul(o.q).mul(new Fr(d))),
      this.p.mul(o.q).add(this.q.mul(o.p)),
      d,
    );
  }
  div(x: Q | Fr | number | string) {
    const o = Q.of(x);
    if (!o.q.isZero() || o.p.isZero())
      throw new Error('Q.div: divisor must be a non-zero rational');
    return new Q(this.p.div(o.p), this.q.div(o.p), this.d);
  }
  eq(x: Q | Fr | number | string) {
    const o = Q.of(x);
    return this.p.eq(o.p) && this.q.eq(o.q) && this.d === o.d;
  }
  key() {
    return `${this.p.key()}|${this.q.key()}|${this.d}`;
  }
  toNumber() {
    return this.p.toNumber() + this.q.toNumber() * Math.sqrt(Number(this.d));
  }
}

export function sqrtQ(D: Fr): Q {
  if (D.lt(0)) throw new Error('sqrtQ of a negative');
  if (D.isZero()) return new Q(0);
  return new Q(0, new Fr(1n, D.d), D.n * D.d);
}

/** A finite set of exact numbers. */
export class QSet {
  private readonly m = new Map<string, Q>();
  constructor(items: Iterable<Q> = []) {
    for (const q of items) this.m.set(q.key(), q);
  }
  static of(...vals: (Q | Fr | number | string)[]) {
    return new QSet(vals.map((v) => Q.of(v)));
  }
  get size() {
    return this.m.size;
  }
  values(): Q[] {
    return [...this.m.values()];
  }
  has(q: Q) {
    return this.m.has(q.key());
  }
  eq(o: QSet) {
    return this.size === o.size && this.values().every((v) => o.has(v));
  }
  neq(o: QSet) {
    return !this.eq(o);
  }
  properSubsetOf(o: QSet) {
    return this.size < o.size && this.values().every((v) => o.has(v));
  }
  intersects(o: QSet) {
    return this.values().some((v) => o.has(v));
  }
  map(f: (q: Q) => Q) {
    return new QSet(this.values().map(f));
  }
  filter(f: (q: Q) => boolean) {
    return this.values().filter(f);
  }
}

/** Decimal values rounded to 2 d.p., held as integer hundredths so comparison is exact. */
export function roundTo2dp(x: number): number {
  const scaled = Math.abs(x) * 100;
  const frac = scaled - Math.floor(scaled);
  if (Math.abs(frac - 0.5) <= 1e-6) throw new Error(`rounding boundary at ${x}`);
  return (x < 0 ? -1 : 1) * Math.round(scaled);
}
export const dec2 = (...vals: string[]) => new Set(vals.map((v) => Math.round(Number(v) * 100)));
export const setEq = <T>(a: Set<T>, b: Set<T>) =>
  a.size === b.size && [...a].every((x) => b.has(x));
export const setIntersects = <T>(a: Set<T>, b: Set<T>) => [...a].some((x) => b.has(x));
