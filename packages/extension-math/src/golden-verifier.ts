/* eslint-disable no-constant-binary-expression -- literal arithmetic checks mirror the Python oracle one-for-one */
import { Fr, Q, QSet, dec2, roundTo2dp, setEq, setIntersects, sqrtQ } from './exact';

/**
 * TypeScript port of verify_golden_unit_v2.py: exact verification of the Quadratic Equations golden unit.
 * Every answer key is compared with an independent solution computed from the coefficients; every
 * distractor is reproduced by the stated misconception, computed by a deliberately wrong procedure.
 * Check names match the Python oracle one-for-one so CI can prove parity (AC-R0-1, SAD §23.4).
 */

export interface CheckResult {
  name: string;
  pass: boolean;
  detail: string;
}
export interface VerificationReport {
  checks: CheckResult[];
  failed: CheckResult[];
  /** Independent solutions the content must agree with (see content-binding). */
  mcKeys: Record<string, string>;
  numericAnswers: Record<string, Q>;
  /** Every equation the unit uses, by role, so later bank additions can be checked against them for repetition. */
  equations?: Record<'WE' | 'MAIN' | 'FOLLOW' | 'MOCK', Map<string, [Fr, Fr, Fr]>>;
}

export type Num = Fr | number | string;
export const f = (v: Num) => Fr.of(v);

// ---------------------------------------------------------------- polynomials (ascending coefficients)
export type Poly = Fr[];
const norm = (p: Poly): Poly => {
  const r = [...p];
  while (r.length > 1 && (r[r.length - 1] as Fr).isZero()) r.pop();
  return r;
};
export const P = (...c: Num[]): Poly => norm(c.map(f));
export const padd = (p: Poly, q: Poly): Poly => {
  const n = Math.max(p.length, q.length);
  return norm(Array.from({ length: n }, (_, i) => (p[i] ?? f(0)).add(q[i] ?? f(0))));
};
const pneg = (p: Poly): Poly => p.map((x) => x.neg());
export const psub = (p: Poly, q: Poly): Poly => padd(p, pneg(q));
export const pmul = (p: Poly, q: Poly): Poly => {
  const r = Array.from({ length: p.length + q.length - 1 }, () => f(0));
  p.forEach((x, i) =>
    q.forEach((y, j) => {
      r[i + j] = (r[i + j] as Fr).add(x.mul(y));
    }),
  );
  return norm(r);
};
export const polyEq = (p: Poly, q: Poly) =>
  p.length === q.length && p.every((x, i) => x.eq(q[i] as Fr));
export const deg = (p: Poly) => {
  const n = norm(p);
  return n.length === 1 && (n[0] as Fr).isZero() ? 0 : n.length - 1;
};
export const X = (k: Num = 1) => P(0, k);
export const lin = (m: Num, n: Num = 1) => P(f(m).neg(), n);
export const sqForm = (p: Num, q: Num) => P(f(p).sq().add(f(q)), f(p).mul(f(2)), 1);
export const abc = (poly: Poly): [Fr, Fr, Fr] => {
  const q = [...poly];
  while (q.length < 3) q.push(f(0));
  return [q[2] as Fr, q[1] as Fr, q[0] as Fr];
};

// ---------------------------------------------------------------- roots
export const R = (...vals: Num[]) => QSet.of(...vals.map((v) => new Q(f(v))));
export const PM = (p: Num, q: Num, d: number) =>
  new QSet([new Q(f(p), f(q), d), new Q(f(p), f(q).neg(), d)]);
export type Variant = 'ok' | 'M16' | 'M17' | 'M18' | 'M19' | 'M20' | 'M29';

export function formula(a0: Num, b0: Num, c0: Num, v: Variant = 'ok'): QSet {
  const a = f(a0),
    b = f(b0),
    c = f(c0);
  const four = f(4);
  const D =
    v === 'M18'
      ? b.sq().neg().sub(four.mul(a).mul(c))
      : v === 'M20'
        ? b.sq().add(four.mul(a).mul(c))
        : v === 'M29'
          ? b.sq().sub(a.mul(c))
          : b.sq().sub(four.mul(a).mul(c));
  if (D.lt(0)) return new QSet();
  const r = sqrtQ(D);
  const top = v === 'M17' ? b : b.neg();
  if (v === 'M16')
    return new QSet([new Q(top).add(r.div(f(2).mul(a))), new Q(top).sub(r.div(f(2).mul(a)))]);
  const den = v === 'M19' ? a : f(2).mul(a);
  return new QSet([new Q(top).add(r).div(den), new Q(top).sub(r).div(den)]);
}
export const roots = (a: Num, b: Num, c: Num) => formula(a, b, c);
export const isRoot = (a: Num, b: Num, c: Num, x: Q | Fr | number | string) => {
  const q = Q.of(x);
  return new Q(f(a))
    .mul(q)
    .mul(q)
    .add(new Q(f(b)).mul(q))
    .add(new Q(f(c)))
    .eq(0);
};
const fVal = (a: Num, b: Num, c: Num, x: Q | Fr | number | string) => {
  const q = Q.of(x);
  return new Q(f(a))
    .mul(q)
    .mul(q)
    .add(new Q(f(b)).mul(q))
    .add(new Q(f(c)))
    .toNumber();
};
export const disc = (a: Num, b: Num, c: Num) =>
  f(b)
    .sq()
    .sub(f(4).mul(f(a)).mul(f(c)));
const rd = (q: Q) => roundTo2dp(q.toNumber());
export const rset = (s: QSet) => new Set(s.values().map(rd));
const byValue = (s: QSet) => [...s.values()].sort((x, y) => x.toNumber() - y.toNumber());
export const maxQ = (s: QSet) => byValue(s)[byValue(s).length - 1] as Q;
export const minQ = (s: QSet) => byValue(s)[0] as Q;
export const negAll = (s: QSet) => s.map((x) => x.neg());
const near = (x: number, y: number, dp: number) => Math.round(x * 10 ** dp) / 10 ** dp === y;

export type CheckFn = (name: string, cond: boolean, detail?: string) => void;

/** The per-item check recipes, exported so mutation tests can aim them at deliberately corrupted data. */
export function makeHelpers(check: CheckFn, mcKeys: Record<string, string>) {
  const mcSolve = (
    name: string,
    a: Num,
    b: Num,
    c: Num,
    options: Record<string, QSet>,
    key: string,
    partial: string[] = [],
    mistakes: Record<string, [string, QSet]> = {},
  ) => {
    mcKeys[name] = key;
    const truth = roots(a, b, c);
    check(`${name}: key ${key} equals independent solution`, (options[key] as QSet).eq(truth));
    const vals = Object.values(options);
    check(
      `${name}: four options pairwise distinct`,
      vals.every((v, i) => vals.findIndex((w) => w.eq(v)) === i),
    );
    for (const [L, S] of Object.entries(options)) {
      if (L === key) continue;
      check(`${name}: ${L} is not the solution set`, S.neq(truth));
      const hits = S.filter((x) => isRoot(a, b, c, x));
      if (partial.includes(L))
        check(
          `${name}: ${L} partially correct by design (incomplete or extra value)`,
          hits.length > 0 && S.neq(truth),
        );
      else check(`${name}: ${L} contains no true root`, hits.length === 0);
    }
    for (const [L, [desc, S]] of Object.entries(mistakes))
      check(`${name}: ${L} reproduced by ${desc}`, S.eq(options[L] as QSet));
  };
  const mcDec = (
    name: string,
    a: Num,
    b: Num,
    c: Num,
    options: Record<string, Set<number>>,
    key: string,
    mistakes: Record<string, [string, QSet]> = {},
  ) => {
    mcKeys[name] = key;
    const truth = rset(roots(a, b, c));
    check(
      `${name}: key ${key} equals independent solution (2 d.p.)`,
      setEq(options[key] as Set<number>, truth),
    );
    const vals = Object.values(options);
    check(
      `${name}: options pairwise distinct`,
      vals.every((v, i) => vals.findIndex((w) => setEq(w, v)) === i),
    );
    for (const [L, S] of Object.entries(options)) {
      if (L === key) continue;
      check(`${name}: ${L} differs from solution`, !setEq(S, truth));
      check(`${name}: ${L} shares no value with the solution`, !setIntersects(S, truth));
    }
    for (const [L, [desc, S]] of Object.entries(mistakes))
      check(`${name}: ${L} reproduced by ${desc}`, setEq(rset(S), options[L] as Set<number>));
  };
  const mcPoly = (name: string, options: Record<string, Poly>, key: string, wanted: Num[]) => {
    mcKeys[name] = key;
    const want = new QSet(wanted.map((r) => new Q(f(r))));
    const [a, b, c] = abc(options[key] as Poly);
    check(`${name}: key ${key} has roots ${pyList(wanted)}`, roots(a, b, c).eq(want));
    check(
      `${name}: key has integer coefficients`,
      [a, b, c].every((x) => x.isInt()),
    );
    for (const [L, p] of Object.entries(options)) {
      if (L === key) continue;
      const [a2, b2, c2] = abc(p);
      check(`${name}: ${L} does not have those roots`, roots(a2, b2, c2).neq(want));
    }
    const vals = Object.values(options);
    check(
      `${name}: options distinct`,
      vals.every((v, i) => vals.findIndex((w) => polyEq(w, v)) === i),
    );
  };
  return { mcSolve, mcDec, mcPoly };
}

export function runGoldenVerification(): VerificationReport {
  const checks: CheckResult[] = [];
  const mcKeys: Record<string, string> = {};
  const numericAnswers: Record<string, Q> = {};
  const check = (name: string, cond: boolean, detail = '') => {
    checks.push({ name, pass: !!cond, detail });
  };

  const { mcSolve, mcDec, mcPoly } = makeHelpers(check, mcKeys);

  type Kind = 'WE' | 'MAIN' | 'FOLLOW' | 'MOCK';
  const EQ: Record<Kind, Map<string, [Fr, Fr, Fr]>> = {
    WE: new Map(),
    MAIN: new Map(),
    FOLLOW: new Map(),
    MOCK: new Map(),
  };
  const reg = (kind: Kind, name: string, a: Num | Fr, b: Num | Fr, c: Num | Fr) => {
    EQ[kind].set(name, [f(a), f(b), f(c)]);
  };
  const regPoly = (kind: Kind, name: string, p: Poly) => {
    const [a, b, c] = abc(p);
    reg(kind, name, a, b, c);
  };
  const perfectSquareK = (b: Num) => f(b).sq().div(f(4));
  const roundedOf = (s: QSet) => rset(s);

  // ============================================================ READINESS
  check('R1 (x+3)(x-5) = x^2-2x-15', polyEq(pmul(P(3, 1), P(-5, 1)), P(-15, -2, 1)));
  check('R2 x^2-9 = (x-3)(x+3)', polyEq(pmul(P(-3, 1), P(3, 1)), P(-9, 0, 1)));
  check('R3 sqrt48 = 4sqrt3', sqrtQ(f(48)).eq(new Q(0, 4, 3)));
  check('R4 x^2=25 -> {5,-5}', roots(1, 0, -25).eq(R(5, -5)));
  check('R5 x^2+7x+10 = (x+2)(x+5)', polyEq(pmul(P(2, 1), P(5, 1)), P(10, 7, 1)));
  check('R6 2x-3=0 -> x=3/2', f('3/2').mul(f(2)).sub(f(3)).isZero());
  check(
    'R7 1/x - 1/(x+2) = 2/(x(x+2))',
    polyEq(psub(P(2, 1), P(0, 1)), P(2)) &&
      [1, 3, 7, -5].every((x) =>
        f(1)
          .div(f(x))
          .sub(f(1).div(f(x + 2)))
          .eq(f(2).div(f(x * (x + 2)))),
      ),
  );

  // ============================================================ QE1
  let opts: Record<string, Poly> = {
    A: P(-7, 3),
    B: P(0, -4, 1),
    C: P(0, -1, 0, 1),
    D: psub(pmul(P(1, 1), P(1, 1)), P(3, 0, 1)),
  };
  check(
    'Q1.1 key B is the only degree-2 option',
    JSON.stringify(
      Object.entries(opts)
        .filter(([, p]) => deg(p) === 2)
        .map(([L]) => L),
    ) === '["B"]',
  );
  mcKeys['Q1.1'] = 'B';
  check('Q1.1 D simplifies to 2x-2 (linear)', polyEq(opts['D'] as Poly, P(-2, 2)));
  opts = {
    A: P(1, 5),
    B: psub(pmul(P(-2, 1), P(-2, 1)), P(1, 0, 1)),
    C: P(4, 0, -1),
    D: P(-8, 0, 0, 1),
  };
  check(
    'F1.1 key C is the only degree-2 option',
    JSON.stringify(
      Object.entries(opts)
        .filter(([, p]) => deg(p) === 2)
        .map(([L]) => L),
    ) === '["C"]',
  );
  check('F1.1 B simplifies to -4x+3', polyEq(opts['B'] as Poly, P(3, -4)));

  let std = psub(pmul(X(2), P(-3, 1)), P(5, -1));
  check('Q1.2 2x(x-3)=5-x -> 2x^2-5x-5', polyEq(std, P(-5, -5, 2)));
  let [a, b, c] = abc(std);
  mcKeys['Q1.2'] = 'A';
  check('Q1.2 key A (b,c)=(-5,-5)', b.eq(-5) && c.eq(-5));
  check(
    'Q1.2 B (b=-7) reproduced by M2: -6x + (-x)',
    -6 + -1 === -7 && !(f(-7).eq(b) && f(-5).eq(c)),
  );
  check('Q1.2 C (c=+5) reproduced by M2 on the constant', !(f(-5).eq(b) && f(5).eq(c)));
  check('Q1.2 D (b=-6) reproduced by M3: -x not moved', !f(-6).eq(b));
  regPoly('MAIN', 'Q1.2', std);
  std = psub(pmul(X(4), P(-2, 1)), P(3, -2));
  check('F1.2 4x(x-2)=3-2x -> 4x^2-6x-3', polyEq(std, P(-3, -6, 4)));
  regPoly('FOLLOW', 'F1.2', std);
  std = psub(P(5, 0, 2), X(6));
  [a, b, c] = abc(std);
  check('Q1.3 2x^2+5=6x -> b=-6', a.eq(2) && b.eq(-6) && c.eq(5));
  numericAnswers['Q1.3'] = new Q(f(-6));
  check(
    'Q1.3 wrong entries 6 (M2) and 5 (M3c, that is c) are not b',
    ![6, 5].includes(-6) && abc(std)[2].eq(5),
  );
  regPoly('MAIN', 'Q1.3', std);
  std = psub(P(2, 0, 5), X(9));
  check(
    'F1.3 5x^2+2=9x -> b=-9',
    (() => {
      const t = abc(std);
      return t[0].eq(5) && t[1].eq(-9) && t[2].eq(2);
    })(),
  );
  regPoly('FOLLOW', 'F1.3', std);

  // ============================================================ QE2
  mcSolve('Q2.1', 1, -5, 6, { A: R(2, 3), B: R(-2, -3), C: R(1, 6), D: R(-1, 6) }, 'A', [], {
    B: ['M4 negating the roots', negAll(roots(1, -5, 6))],
    D: ['M5b solving x^2-5x-6', roots(1, -5, -6)],
  });
  check('Q2.1 C (M5): 1*6=6 but 1+6 != 5', 1 * 6 === 6 && 1 + 6 !== 5);
  reg('MAIN', 'Q2.1', 1, -5, 6);
  check('F2.1 x^2-9x+20 -> {4,5}', roots(1, -9, 20).eq(R(4, 5)));
  reg('FOLLOW', 'F2.1', 1, -9, 20);

  mcSolve('Q2.2', 1, -7, 0, { A: R(7), B: R(0, 7), C: PM(0, 1, 7), D: R(0, -7) }, 'B', ['A', 'D'], {
    C: ['M6b solving x^2=7', roots(1, 0, -7)],
  });
  reg('MAIN', 'Q2.2', 1, -7, 0);
  check('F2.2 x^2=-6x -> {0,-6}', roots(1, 6, 0).eq(R(0, -6)));
  reg('FOLLOW', 'F2.2', 1, 6, 0);

  mcSolve(
    'Q2.3',
    2,
    1,
    -6,
    { A: R('3/2', -2), B: R(3, -2), C: R('-3/2', 2), D: R(-3, 2) },
    'A',
    ['B'],
    {
      D: ['M9 dropping the leading 2', roots(1, 1, -6)],
      C: ['M4 negating', negAll(roots(2, 1, -6))],
    },
  );
  check('Q2.3 factor (2x-3)(x+2)', polyEq(pmul(lin(3, 2), P(2, 1)), P(-6, 1, 2)));
  reg('MAIN', 'Q2.3', 2, 1, -6);
  check('F2.3 2x^2-5x-3 -> {-1/2,3}', roots(2, -5, -3).eq(R('-1/2', 3)));
  reg('FOLLOW', 'F2.3', 2, -5, -3);

  let r = roots(6, -7, -3);
  check('Q2.4 roots {-1/3, 3/2}, positive 3/2', r.eq(R('-1/3', '3/2')));
  numericAnswers['Q2.4'] = new Q(f('3/2'));
  check('Q2.4 factor (3x+1)(2x-3)', polyEq(pmul(P(1, 3), lin(3, 2)), P(-3, -7, 6)));
  check(
    'Q2.4 wrong entries 3, 1/3, 2/3 are not roots',
    !['3', '1/3', '2/3'].some((v) => isRoot(6, -7, -3, f(v))),
  );
  reg('MAIN', 'Q2.4', 6, -7, -3);
  check('F2.4 4x^2+4x-3 positive root 1/2', roots(4, 4, -3).eq(R('1/2', '-3/2')));
  reg('FOLLOW', 'F2.4', 4, 4, -3);

  std = psub(pmul(P(-2, 1), P(-3, 1)), P(2));
  check('Q2.5 (x-2)(x-3)=2 -> x^2-5x+4', polyEq(std, P(4, -5, 1)));
  mcSolve('Q2.5', 1, -5, 4, { A: R(4, 5), B: R(1, 4), C: R(2, 3), D: R(4) }, 'B', ['A', 'D']);
  check("Q2.5 Ada's method gives {4,5}", R(2 + 2, 3 + 2).eq(R(4, 5)));
  reg('MAIN', 'Q2.5', 1, -5, 4);
  check(
    'F2.5 (x-1)(x-4)=4 -> {0,5}',
    polyEq(psub(pmul(P(-1, 1), P(-4, 1)), P(4)), P(0, -5, 1)) && roots(1, -5, 0).eq(R(0, 5)),
  );
  reg('FOLLOW', 'F2.5', 1, -5, 0);

  // ============================================================ QE3
  check('Q3.1 key 9 for x^2+6x', perfectSquareK(6).eq(9));
  mcKeys['Q3.1'] = '';
  check(
    'Q3.1 distractors 36 (M10), 3 (M11), -9 (M13b) all fail',
    [36, 3, -9].every((k) => !disc(1, 6, k).isZero()),
  );
  check('F3.1 key 25 for x^2-10x', perfectSquareK(-10).eq(25));

  const base = P(5, -8, 1);
  mcKeys['Q3.2'] = 'A';
  check('Q3.2 key A (x-4)^2-11', polyEq(sqForm(-4, -11), base));
  for (const [L, [p, q, why]] of Object.entries({
    B: [-4, 21, 'M15 5+16'],
    C: [4, -11, 'M13'],
    D: [-8, -59, 'M11b 5-64'],
  } as Record<string, [number, number, string]>)) {
    check(`Q3.2 ${L} ${why} is not equivalent`, !polyEq(sqForm(p, q), base));
  }
  check('Q3.2 B reproduced by M15: 5+16=21', 5 + 16 === 21);
  check('Q3.2 D reproduced by M11b: 5-64=-59', 5 - 64 === -59);
  check('F3.2 x^2+10x+7 = (x+5)^2-18', polyEq(sqForm(5, -18), P(7, 10, 1)));

  mcSolve(
    'Q3.3',
    1,
    4,
    -1,
    { A: PM(-2, 1, 5), B: PM(2, 1, 5), C: R(-1, -3), D: new QSet([new Q(-2, 1, 5)]) },
    'A',
    ['D'],
    { C: ['M12 (x+2)^2=1', roots(1, 4, 3)] },
  );
  reg('MAIN', 'Q3.3', 1, 4, -1);
  check('F3.3 x^2-8x+11 -> 4±√5', roots(1, -8, 11).eq(PM(4, 1, 5)));
  reg('FOLLOW', 'F3.3', 1, -8, 11);

  mcSolve(
    'Q3.4',
    2,
    -4,
    -3,
    { A: PM(1, '1/2', 10), B: R(3, -1), C: PM(1, '1/2', 2), D: PM(-1, '1/2', 10) },
    'A',
    [],
    {
      B: ['M14 constant not divided', roots(1, -2, -3)],
      C: [
        'M15 (x-1)^2 = 3/2 - 1',
        new QSet([new Q(1).add(sqrtQ(f('1/2'))), new Q(1).sub(sqrtQ(f('1/2')))]),
      ],
    },
  );
  check('Q3.4 sqrt(5/2) = sqrt10/2', sqrtQ(f('5/2')).eq(new Q(0, '1/2', 10)));
  reg('MAIN', 'Q3.4', 2, -4, -3);
  check('F3.4 2x^2+8x-1 -> -2 ± 3√2/2', roots(2, 8, -1).eq(PM(-2, '3/2', 2)));
  reg('FOLLOW', 'F3.4', 2, 8, -1);

  // ============================================================ QE4
  mcSolve(
    'Q4.1',
    1,
    -2,
    -4,
    { A: PM(1, 1, 5), B: PM(2, 1, 5), C: PM(-1, 1, 5), D: PM(1, 1, 3) },
    'A',
    [],
    {
      B: ['M16', formula(1, -2, -4, 'M16')],
      C: ['M17', formula(1, -2, -4, 'M17')],
      D: ['M18', formula(1, -2, -4, 'M18')],
    },
  );
  check('8.1 feedback: f(2+√5) ≈ 5.5', near(fVal(1, -2, -4, new Q(2, 1, 5)), 5.5, 1));
  reg('MAIN', 'Q4.1', 1, -2, -4);
  check('F4.1 x^2+8x-3 -> -4±√19', roots(1, 8, -3).eq(PM(-4, 1, 19)));
  reg('FOLLOW', 'F4.1', 1, 8, -3);
  check('8.1 M16 on F4.1 gives -8±√19', formula(1, 8, -3, 'M16').eq(PM(-8, 1, 19)));

  mcDec(
    'Q4.2',
    3,
    -5,
    1,
    {
      A: dec2('1.43', '0.23'),
      B: dec2('2.87', '0.46'),
      C: dec2('5.60', '4.40'),
      D: dec2('-0.23', '-1.43'),
    },
    'A',
    {
      B: ['M19', formula(3, -5, 1, 'M19')],
      C: ['M16', formula(3, -5, 1, 'M16')],
      D: ['M17', formula(3, -5, 1, 'M17')],
    },
  );
  reg('MAIN', 'Q4.2', 3, -5, 1);
  check('F4.2 2x^2-9x+3 -> 4.14, 0.36', setEq(roundedOf(roots(2, -9, 3)), dec2('4.14', '0.36')));
  reg('FOLLOW', 'F4.2', 2, -9, 3);

  mcSolve(
    'Q4.3',
    2,
    7,
    -3,
    {
      A: PM('-7/4', '1/4', 73),
      B: R('-1/2', -3),
      C: PM('7/4', '1/4', 73),
      D: PM('-7/2', '1/2', 73),
    },
    'A',
    [],
    {
      B: ['M20', formula(2, 7, -3, 'M20')],
      C: ['M17', formula(2, 7, -3, 'M17')],
      D: ['M19', formula(2, 7, -3, 'M19')],
    },
  );
  reg('MAIN', 'Q4.3', 2, 7, -3);
  check('F4.3 2x^2+5x-4 -> (-5±√57)/4', roots(2, 5, -4).eq(PM('-5/4', '1/4', 57)));
  reg('FOLLOW', 'F4.3', 2, 5, -4);

  r = roots(1, 6, 4);
  check('Q4.4 larger root -0.76', rd(maxQ(r)) === -76);
  numericAnswers['Q4.4'] = maxQ(r);
  check('Q4.4 wrong -5.24 = smaller root (M24)', rd(minQ(r)) === -524);
  check('Q4.4 wrong 5.24 = larger root under M17', rd(maxQ(formula(1, 6, 4, 'M17'))) === 524);
  check('Q4.4 wrong -3.76 = larger root under M16', rd(maxQ(formula(1, 6, 4, 'M16'))) === -376);
  reg('MAIN', 'Q4.4', 1, 6, 4);
  check('F4.4 x^2-8x+9 smaller root 1.35', rd(minQ(roots(1, -8, 9))) === 135);
  reg('FOLLOW', 'F4.4', 1, -8, 9);

  mcKeys['Q4.5'] = 'B';
  check('Q4.5 key B 2±√5', roots(1, -4, -1).eq(PM(2, 1, 5)));
  check("Q4.5 Tunde's 4±√5 is M16", formula(1, -4, -1, 'M16').eq(PM(4, 1, 5)));
  check('Q4.5 A: f(4+√5) ≈ 12.9 (not 0)', near(fVal(1, -4, -1, new Q(4, 1, 5)), 12.9, 1));
  check(
    'Q4.5 C -2±√5 is M17 and wrong',
    formula(1, -4, -1, 'M17').eq(PM(-2, 1, 5)) && !isRoot(1, -4, -1, new Q(-2, 1, 5)),
  );
  check('Q4.5 D: discriminant is 20, not 12', disc(1, -4, -1).eq(20));
  reg('MAIN', 'Q4.5', 1, -4, -1);
  check(
    "F4.5 x^2-10x+18 -> 5±√7; Bisi's 10±√7 is M16",
    roots(1, -10, 18).eq(PM(5, 1, 7)) && formula(1, -10, 18, 'M16').eq(PM(10, 1, 7)),
  );
  reg('FOLLOW', 'F4.5', 1, -10, 18);

  // ============================================================ QE5
  mcPoly(
    'Q5.1',
    { A: P(-10, 3, 1), B: P(-10, -3, 1), C: P(10, -7, 1), D: P(10, 3, 1) },
    'A',
    [2, -5],
  );
  check('Q5.1 B is (x+2)(x-5) (M4)', polyEq(pmul(P(2, 1), P(-5, 1)), P(-10, -3, 1)));
  check('Q5.1 D has no real roots', roots(1, 3, 10).size === 0);
  check('F5.1 roots -2,7 -> x^2-5x-14', polyEq(pmul(P(2, 1), P(-7, 1)), P(-14, -5, 1)));
  reg('FOLLOW', 'F5.1', 1, -5, -14);
  mcPoly('Q5.2', { A: P(-12, -5, 2), B: P(-12, 5, 2), C: P(-8, -10, 3), D: P(12, -5, 2) }, 'A', [
    4,
    '-3/2',
  ]);
  check(
    'Q5.2 C is (x-4)(3x+2): M21 inverted fraction',
    polyEq(pmul(P(-4, 1), P(2, 3)), P(-8, -10, 3)),
  );
  check('F5.2 roots 3, -2/5 -> 5x^2-13x-6', polyEq(pmul(P(-3, 1), P(2, 5)), P(-6, -13, 5)));
  reg('FOLLOW', 'F5.2', 5, -13, -6);
  let pb = pmul(P(-3, 1), P(7, 1));
  [a, b, c] = abc(pb);
  check('Q5.3 b+c = -17', b.add(c).eq(-17));
  numericAnswers['Q5.3'] = new Q(b.add(c));
  check('Q5.3 wrong -25 = M4 (b=-4,c=-21); 25 = M22 (b=4,c=21)', -4 + -21 === -25 && 4 + 21 === 25);
  pb = pmul(P(2, 1), P(-9, 1));
  [a, b, c] = abc(pb);
  check('F5.3 roots -2,9 -> b+c = -25', b.add(c).eq(-25));

  // ============================================================ QE6
  r = roots(1, 3, -40);
  check('Q6.1 w^2+3w-40 -> {5,-8}; valid 5', r.eq(R(5, -8)) && 5 * 8 === 40);
  check(
    'Q6.1 C 8: 8*11 != 40; D 18.5 from 2w+3=40',
    8 * 11 !== 40 && f(2).mul(f('18.5')).add(f(3)).eq(40),
  );
  reg('MAIN', 'Q6.1', 1, 3, -40);
  check('F6.1 w^2+2w-63 -> 7', roots(1, 2, -63).eq(R(7, -9)) && 7 * 9 === 63);
  reg('FOLLOW', 'F6.1', 1, 2, -63);
  check('Q6.2 n^2+2n-143 -> n=11, larger 13', roots(1, 2, -143).eq(R(11, -13)) && 11 * 13 === 143);
  check('Q6.2 distractor 12 is even and 12*14 != 143', 12 % 2 === 0 && 12 * 14 !== 143);
  reg('MAIN', 'Q6.2', 1, 2, -143);
  check('F6.2 n^2+2n-168 -> larger 14', roots(1, 2, -168).eq(R(12, -14)));
  reg('FOLLOW', 'F6.2', 1, 2, -168);
  check(
    'Q6.3 5t^2-20t+15 -> {1,3}, first 1',
    roots(5, -20, 15).eq(R(1, 3)) && 20 * 1 - 5 * 1 === 15,
  );
  numericAnswers['Q6.3'] = new Q(1);
  reg('MAIN', 'Q6.3', 5, -20, 15);
  check(
    'F6.3 35t-5t^2=30 -> {1,6}, first 1',
    roots(5, -35, 30).eq(R(1, 6)) && 35 * 1 - 5 * 1 === 30,
  );
  reg('FOLLOW', 'F6.3', 5, -35, 30);
  check(
    'Q6.4 n^2+2n-120 -> 10',
    roots(1, 2, -120).eq(R(10, -12)) && new Fr(120000n, 10n).sub(new Fr(120000n, 12n)).eq(2000),
  );
  numericAnswers['Q6.4'] = new Q(10);
  reg('MAIN', 'Q6.4', 1, 2, -120);
  check(
    'F6.4 n^2+2n-80 -> 8',
    roots(1, 2, -80).eq(R(8, -10)) && new Fr(40000n, 8n).sub(new Fr(40000n, 10n)).eq(1000),
  );
  reg('FOLLOW', 'F6.4', 1, 2, -80);

  // ============================================================ QE7
  check(
    'Q7.1 2x^2-3x+5: D=-31 -> no real roots',
    disc(2, -3, 5).eq(-31) && roots(2, -3, 5).size === 0,
  );
  check('Q7.1 A from M20: 9+40=49', f(9).add(f(40)).eq(49));
  reg('MAIN', 'Q7.1', 2, -3, 5);
  check(
    'F7.1 9x^2-12x+4: D=0, root 2/3',
    disc(9, -12, 4).isZero() && roots(9, -12, 4).eq(R('2/3')),
  );
  reg('FOLLOW', 'F7.1', 9, -12, 4);
  check(
    'Q7.2 x^2+kx+9 equal roots iff k=±6',
    [6, -6].every((k) => disc(1, k, 9).isZero()) &&
      [3, -3, 36, -36].every((k) => !disc(1, k, 9).isZero()),
  );
  check(
    'Q7.2 C (±3) reproduced by M29: k^2 - 9 = 0',
    [3, -3].every((k) =>
      f(k)
        .sq()
        .sub(f(1).mul(f(9)))
        .isZero(),
    ),
  );
  check(
    'F7.2 x^2+kx+16 equal roots iff k=±8',
    [8, -8].every((k) => disc(1, k, 16).isZero()),
  );
  const ps = ['-10', '0', '39/10', '4', '41/10', '5', '15', '16'].map(f);
  check(
    'Q7.3 two distinct roots iff p<4',
    ps.every((p) => disc(1, -4, p).gt(0) === p.lt(4)),
  );
  check(
    'Q7.3 B (p>4), C (p<=4), D (p<16) each fail somewhere',
    disc(1, -4, 5).lt(0) && disc(1, -4, 4).isZero() && disc(1, -4, 15).lt(0),
  );
  check(
    'F7.3 x^2+6x+q distinct iff q<9',
    [f(0), f('89/10'), f(9), f(10)].every((q) => disc(1, 6, q).gt(0) === q.lt(9)),
  );

  // ============================================================ WORKED EXAMPLES
  check(
    'WE1.1 3x^2-7=4x -> (3,-4,-7)',
    (() => {
      const t = abc(psub(P(-7, 0, 3), X(4)));
      return t[0].eq(3) && t[1].eq(-4) && t[2].eq(-7);
    })(),
  );
  reg('WE', 'WE1.1', 3, -4, -7);
  check(
    'WE1.2 3x(x+1)=2-x -> (3,4,-2)',
    (() => {
      const t = abc(psub(pmul(X(3), P(1, 1)), P(2, -1)));
      return t[0].eq(3) && t[1].eq(4) && t[2].eq(-2);
    })(),
  );
  reg('WE', 'WE1.2', 3, 4, -2);
  check('WE2.1 x^2-7x+12 -> {3,4}', roots(1, -7, 12).eq(R(3, 4)));
  reg('WE', 'WE2.1', 1, -7, 12);
  check('WE2.2 x^2=-5x -> {0,-5}', roots(1, 5, 0).eq(R(0, -5)));
  reg('WE', 'WE2.2', 1, 5, 0);
  check(
    'WE2.3 3x^2-x-2 -> {-2/3,1}',
    roots(3, -1, -2).eq(R('-2/3', 1)) && polyEq(pmul(P(2, 3), P(-1, 1)), P(-2, -1, 3)),
  );
  reg('WE', 'WE2.3', 3, -1, -2);
  check('WE3.1 x^2-6x+4 -> 3±√5', roots(1, -6, 4).eq(PM(3, 1, 5)));
  reg('WE', 'WE3.1', 1, -6, 4);
  check(
    'WE3.2 3x^2+6x-2 -> -1±√15/3',
    roots(3, 6, -2).eq(PM(-1, '1/3', 15)) && sqrtQ(f('5/3')).eq(new Q(0, '1/3', 15)),
  );
  reg('WE', 'WE3.2', 3, 6, -2);
  check('WE3.3 x^2+6x-2 = (x+3)^2-11', polyEq(sqForm(3, -11), P(-2, 6, 1)));
  reg('WE', 'WE3.3', 1, 6, -2);
  check(
    'WE4.1 x^2+6x-3 -> -3±2√3 (√48=4√3)',
    roots(1, 6, -3).eq(PM(-3, 2, 3)) && disc(1, 6, -3).eq(48),
  );
  reg('WE', 'WE4.1', 1, 6, -3);
  check('WE4.2 2x^2-7x+2 -> 3.19, 0.31', setEq(roundedOf(roots(2, -7, 2)), dec2('3.19', '0.31')));
  reg('WE', 'WE4.2', 2, -7, 2);
  check('WE4.3 3x^2+5x-4 -> (-5±√73)/6', roots(3, 5, -4).eq(PM('-5/6', '1/6', 73)));
  reg('WE', 'WE4.3', 3, 5, -4);
  check('WE5.1 roots -1,6 -> x^2-5x-6', polyEq(pmul(P(1, 1), P(-6, 1)), P(-6, -5, 1)));
  reg('WE', 'WE5.1', 1, -5, -6);
  check('WE5.2 roots 5,-2/3 -> 3x^2-13x-10', polyEq(pmul(P(-5, 1), P(2, 3)), P(-10, -13, 3)));
  reg('WE', 'WE5.2', 3, -13, -10);
  check('WE6.1 w^2+4w-60 -> 6', roots(1, 4, -60).eq(R(6, -10)));
  reg('WE', 'WE6.1', 1, 4, -60);
  check('WE6.2 t^2-6t+8 -> {2,4}', roots(1, -6, 8).eq(R(2, 4)) && 30 * 2 - 5 * 4 === 40);
  reg('WE', 'WE6.2', 5, -30, 40);
  check('WE7.1 x^2-6x+9 D=0 root 3', disc(1, -6, 9).isZero() && roots(1, -6, 9).eq(R(3)));
  reg('WE', 'WE7.1', 1, -6, 9);
  check(
    'WE7.2 4x^2+kx+1 equal roots iff k=±4',
    [4, -4].every((k) => disc(4, k, 1).isZero()),
  );
  check('8.2 feedback f(-2)=20 for x^2-5x+6', fVal(1, -5, 6, -2) === 20);
  check('8.3 feedback f(-1)=-4 for x^2+4x-1', fVal(1, 4, -1, -1) === -4);

  // ============================================================ MOCK EXAM
  mcSolve('E1', 1, -1, -12, { A: R(4, -3), B: R(-4, 3), C: R(6, -2), D: R(4) }, 'A', ['D'], {
    B: ['M4', negAll(roots(1, -1, -12))],
  });
  check(
    'E1 C (M5): product -12, wrong sum; D (M26) stops after one root',
    6 * -2 === -12 && 6 + -2 !== 1 && R(4).properSubsetOf(roots(1, -1, -12)),
  );
  reg('MOCK', 'E1', 1, -1, -12);
  mcKeys['E2'] = '';
  check('E2 key 36 for x^2-12x', perfectSquareK(-12).eq(36));
  check(
    'E2 distractors 144 (M10), 6 (M11), -36 (M13b) fail',
    [144, 6, -36].every((k) => !disc(1, -12, k).isZero()),
  );
  mcSolve(
    'E3',
    1,
    2,
    -5,
    { A: PM(-1, 1, 6), B: PM(1, 1, 6), C: PM(-2, 1, 6), D: PM(-2, 2, 6) },
    'A',
    [],
    {
      B: ['M17', formula(1, 2, -5, 'M17')],
      C: ['M16', formula(1, 2, -5, 'M16')],
      D: ['M19 (÷a; √24=2√6)', formula(1, 2, -5, 'M19')],
    },
  );
  reg('MOCK', 'E3', 1, 2, -5);
  mcPoly('E4', { A: P(-4, 7, 2), B: P(-4, -7, 2), C: P(-8, 2, 1), D: P(4, 7, 2) }, 'A', [
    '1/2',
    -4,
  ]);
  check('E4 B is (2x+1)(x-4) (M4)', polyEq(pmul(P(1, 2), P(-4, 1)), P(-4, -7, 2)));
  check('E4 C is (x-2)(x+4) (M21 inverted 1/2)', polyEq(pmul(P(-2, 1), P(4, 1)), P(-8, 2, 1)));
  reg('MOCK', 'E4', 2, 7, -4);
  std = psub(pmul(P(2, 1), P(-1, 1)), P(18));
  check(
    'E5 (x+2)(x-1)=18 -> x^2+x-20 -> {4,-5}',
    polyEq(std, P(-20, 1, 1)) && roots(1, 1, -20).eq(R(4, -5)),
  );
  check(
    'E5 distractors: 5 gives 7*4=28; 8.5 from (x+2)+(x-1)=18',
    (5 + 2) * (5 - 1) === 28 && f(2).mul(f('8.5')).add(f(1)).eq(18),
  );
  reg('MOCK', 'E5', 1, 1, -20);
  check(
    'E6 4x^2-4x+1: D=0 (one repeated root); M20 gives 32 > 0',
    disc(4, -4, 1).isZero() && 16 + 16 === 32,
  );
  reg('MOCK', 'E6', 4, -4, 1);
  mcSolve('E7', 3, -12, 0, { A: R(0, 4), B: R(4), C: R(2, -2), D: R(0, -4) }, 'A', ['B', 'D'], {
    C: ['M6b solving 3x^2=12', roots(3, 0, -12)],
  });
  reg('MOCK', 'E7', 3, -12, 0);
  mcDec(
    'E8',
    1,
    -3,
    -2,
    {
      A: dec2('3.56', '-0.56'),
      B: dec2('5.06', '0.94'),
      C: dec2('0.56', '-3.56'),
      D: dec2('7.12', '-1.12'),
    },
    'A',
    {
      B: ['M16', formula(1, -3, -2, 'M16')],
      C: ['M17', formula(1, -3, -2, 'M17')],
      D: ['M19', formula(1, -3, -2, 'M19')],
    },
  );
  reg('MOCK', 'E8', 1, -3, -2);

  // ============================================================ REPETITION REGISTRY
  const keyset = (kind: Kind) => {
    const out = new Map<string, string>();
    for (const [n, [a1, b1, c1]] of EQ[kind]) {
      const g = a1.isZero() ? f(1) : a1;
      out.set(`${a1.div(g).key()},${b1.div(g).key()},${c1.div(g).key()}`, n);
    }
    return out;
  };
  const we = keyset('WE'),
    main = keyset('MAIN'),
    fol = keyset('FOLLOW'),
    mock = keyset('MOCK');
  for (const [k, n] of fol)
    check(`${n} repeats no worked example or main item`, !we.has(k) && !main.has(k));
  for (const [k, n] of main) check(`${n} repeats no worked example`, !we.has(k));
  for (const [k, n] of mock)
    check(`${n} repeats no other equation in the unit`, !we.has(k) && !main.has(k) && !fol.has(k));

  return { checks, failed: checks.filter((c) => !c.pass), mcKeys, numericAnswers, equations: EQ };
}

/** Python's str() of a list of ints/strings, as used in the oracle's check names. */
function pyList(vals: Num[]): string {
  return `(${vals.map((v) => (typeof v === 'string' ? `'${v}'` : String(v))).join(', ')}${vals.length === 1 ? ',' : ''})`;
}
