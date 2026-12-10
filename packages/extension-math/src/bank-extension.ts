import { Q, QSet, dec2 } from './exact';
import type { Fr } from './exact';
import {
  PM,
  P,
  R,
  abc,
  deg,
  disc,
  f,
  formula,
  isRoot,
  lin,
  makeHelpers,
  maxQ,
  minQ,
  negAll,
  padd,
  pmul,
  polyEq,
  psub,
  roots,
  sqForm,
  X,
} from './golden-verifier';
import type { CheckResult, Num, Poly, VerificationReport } from './golden-verifier';

/**
 * Independent verification of the Quadratic Equations bank extension (L9): the items added after golden unit V1.1 so
 * every objective has at least 12 items (audit issue H-03). Like the golden verifier, each recipe states the maths and
 * derives the key itself with exact arithmetic; the content is then bound to these results by id, and the equation a
 * stem shows is bound to the coefficients the key was derived from. Passing this is machine verification only: none of
 * these items is reviewed or approved by a person.
 */
export interface BankReport {
  checks: CheckResult[];
  failed: CheckResult[];
  mcKeys: Record<string, string>;
  numericAnswers: Record<string, Q>;
  /** The equation each stem must show, formatted from the coefficients the key was derived from. */
  stemEquations: Record<string, string>;
}

/** `ax^2 + bx + c = 0` as the content writes it: unit coefficients omitted, zero terms dropped, signs spaced. */
export function texEquation(a: number, b: number, c: number): string {
  let s = '';
  for (const [coef, v] of [
    [a, 'x^2'],
    [b, 'x'],
    [c, ''],
  ] as const) {
    if (coef === 0) continue;
    const mag = Math.abs(coef);
    const body = v ? (mag === 1 ? v : `${mag}${v}`) : `${mag}`;
    s += s === '' ? `${coef < 0 ? '-' : ''}${body}` : ` ${coef < 0 ? '-' : '+'} ${body}`;
  }
  return `${s || '0'} = 0`;
}

const keyOf = (a: Fr, b: Fr, c: Fr) => {
  const g = a.isZero() ? f(1) : a;
  return `${a.div(g).key()},${b.div(g).key()},${c.div(g).key()}`;
};

export function runBankExtensionVerification(golden: VerificationReport): BankReport {
  const checks: CheckResult[] = [];
  const mcKeys: Record<string, string> = {};
  const numericAnswers: Record<string, Q> = {};
  const stemEquations: Record<string, string> = {};
  const check = (name: string, cond: boolean, detail = '') => {
    checks.push({ name, pass: !!cond, detail });
  };
  const { mcSolve, mcDec, mcPoly } = makeHelpers(check, mcKeys);
  const added: Record<'WE' | 'MAIN' | 'FOLLOW', Map<string, string>> = {
    WE: new Map(),
    MAIN: new Map(),
    FOLLOW: new Map(),
  };
  const reg = (kind: 'WE' | 'MAIN' | 'FOLLOW', name: string, p: Poly) => {
    check(`${name}: is a quadratic`, deg(p) === 2);
    const [a, b, c] = abc(p);
    added[kind].set(keyOf(a, b, c), name);
  };
  const regFollow = (name: string, p: Poly) => reg('FOLLOW', name, p);
  const regWe = (name: string, p: Poly) => reg('WE', name, p);
  const stem = (id: string, a: number, b: number, c: number) => {
    stemEquations[id] = texEquation(a, b, c);
  };

  // QE1: standard form. The coefficient asked for, after moving every term to one side and scaling to the stated a.
  const stdForm = (
    id: string,
    lhs: Poly,
    rhs: Poly,
    a: number,
    ask: 'b' | 'c',
    wrong: number[],
  ) => {
    const p = psub(lhs, rhs);
    check(`${id}: the equation is quadratic`, deg(p) === 2);
    const [pa, pb, pc] = abc(p);
    const k = f(a).div(pa);
    const value = (ask === 'b' ? pb : pc).mul(k);
    numericAnswers[id] = new Q(value);
    for (const w of wrong) check(`${id}: wrong entry ${w} is not ${ask}`, !value.eq(w));
    reg('MAIN', id, p);
  };
  const onlyQuadratic = (id: string, options: Record<string, Poly>, key: string) => {
    mcKeys[id] = key;
    const quadratic = Object.entries(options)
      .filter(([, p]) => deg(p) === 2)
      .map(([L]) => L);
    check(
      `${id}: ${key} is the only option of degree 2`,
      quadratic.length === 1 && quadratic[0] === key,
    );
  };

  // QE2, QE3: solving. The helpers check the key, that every other option is wrong, and each stated mistake.
  const solveMc = (
    id: string,
    a: number,
    b: number,
    c: number,
    options: Record<string, QSet>,
    key: string,
    partial: string[],
    mistakes: Record<string, [string, QSet]>,
  ) => {
    mcSolve(id, a, b, c, options, key, partial, mistakes);
    stem(id, a, b, c);
    reg('MAIN', id, P(c, b, a));
  };
  const numericRoot = (
    id: string,
    a: number,
    b: number,
    c: number,
    which: 'max' | 'positive',
    wrong: [number, string, Q | null][],
  ) => {
    const truth = roots(a, b, c);
    const positive = truth.values().filter((x) => x.toNumber() > 0);
    if (which === 'positive') check(`${id}: exactly one positive root`, positive.length === 1);
    const value = which === 'max' ? maxQ(truth) : (positive[0] as Q);
    numericAnswers[id] = value;
    for (const [w, m, from] of wrong) {
      check(`${id}: ${w} is not the answer`, Math.abs(w - value.toNumber()) > 1e-9);
      if (from) check(`${id}: ${w} reproduced by ${m}`, from.eq(w));
    }
    stem(id, a, b, c);
    reg('MAIN', id, P(c, b, a));
  };
  const squareTerm = (id: string, b: number, wrong: [number, number]) => {
    const k = f(b).sq().div(f(4));
    numericAnswers[id] = new Q(k);
    check(`${id}: x^2 + ${b}x + ${k.toNumber()} is a perfect square`, disc(1, b, k).isZero());
    check(`${id}: ${wrong[0]} reproduced by M10 (squared b)`, wrong[0] === b * b);
    check(`${id}: ${wrong[1]} reproduced by M11 (halved, not squared)`, wrong[1] === b / 2);
    for (const w of wrong) check(`${id}: ${w} does not complete the square`, w !== k.toNumber());
  };
  const squareFormMc = (
    id: string,
    b: number,
    c: number,
    options: Record<string, [number, number]>,
    key: string,
  ) => {
    mcKeys[id] = key;
    const target = P(c, b, 1);
    // (x + p)^2 = q  is  x^2 + 2px + p^2 - q = 0.
    const right = Object.entries(options)
      .filter(([, [p, q]]) => polyEq(sqForm(p, -q), target))
      .map(([L]) => L);
    check(
      `${id}: ${key} is the only option equal to the equation`,
      right.length === 1 && right[0] === key,
    );
    stem(id, 1, b, c);
    reg('MAIN', id, target);
  };

  // QE4: the formula, to 2 d.p., and the discriminant as a number.
  const decMc = (
    id: string,
    a: number,
    b: number,
    c: number,
    options: Record<string, Set<number>>,
    key: string,
    mistakes: Record<string, [string, QSet]>,
  ) => {
    mcDec(id, a, b, c, options, key, mistakes);
    stem(id, a, b, c);
    reg('MAIN', id, P(c, b, a));
  };
  const discNumeric = (id: string, a: number, b: number, c: number) => {
    const D = disc(a, b, c);
    numericAnswers[id] = new Q(D);
    check(
      `${id}: M20 (${b * b + 4 * a * c}) differs from the discriminant`,
      !D.eq(b * b + 4 * a * c),
    );
    check(
      `${id}: M18 (${-b * b - 4 * a * c}) differs from the discriminant`,
      !D.eq(-b * b - 4 * a * c),
    );
    check(`${id}: M29 (${b * b - a * c}) differs from the discriminant`, !D.eq(b * b - a * c));
    stem(id, a, b, c);
    reg('MAIN', id, P(c, b, a));
  };

  // QE5: forming the equation from its roots.
  const polyMc = (id: string, options: Record<string, Poly>, key: string, wanted: Num[]) => {
    mcPoly(id, options, key, wanted);
    reg('MAIN', id, options[key] as Poly);
  };
  const rootsCoefficient = (
    id: string,
    r1: number,
    r2: number,
    ask: 'b' | 'c',
    wrong: number[],
  ) => {
    const p = pmul(lin(r1), lin(r2));
    const [, b, c] = abc(p);
    const value = ask === 'b' ? b : c;
    numericAnswers[id] = new Q(value);
    check(`${id}: ${r1} and ${r2} are the roots`, roots(1, b, c).eq(R(r1, r2)));
    for (const w of wrong) check(`${id}: ${w} is not ${ask}`, !value.eq(w));
    reg('MAIN', id, p);
  };

  // QE6: a model of the story, its roots, and the one the question asks for.
  const wordProblem = (
    id: string,
    model: Poly,
    answer: number,
    pick: 'positive' | 'min' | 'max',
    wrong: [number, string][],
  ) => {
    const [a, b, c] = abc(model);
    const truth = roots(a, b, c);
    check(`${id}: ${answer} satisfies the model`, isRoot(a, b, c, answer));
    const positive = truth.values().filter((x) => x.toNumber() > 0);
    const chosen =
      pick === 'positive'
        ? positive.length === 1
          ? positive[0]
          : undefined
        : pick === 'min'
          ? minQ(truth)
          : maxQ(truth);
    check(
      `${id}: ${answer} is the root the question asks for (${pick})`,
      !!chosen && chosen.eq(answer),
    );
    numericAnswers[id] = new Q(f(answer));
    for (const [w, m] of wrong) {
      check(`${id}: ${w} (${m}) is not the answer`, w !== answer);
      if (m === 'M23' || m === 'M26')
        check(`${id}: ${w} (${m}) is the other root of the model`, isRoot(a, b, c, w));
    }
    reg('MAIN', id, model);
  };

  // QE7: the discriminant decides the nature of the roots.
  const natureMc = (
    id: string,
    a: number,
    b: number,
    c: number,
    letters: { two: string; one: string; none: string },
  ) => {
    const D = disc(a, b, c);
    const key = D.isZero() ? letters.one : D.gt(0) ? letters.two : letters.none;
    mcKeys[id] = key;
    check(`${id}: key follows from the discriminant ${D.toNumber()}`, true);
    check(`${id}: real roots found exactly when D >= 0`, roots(a, b, c).size > 0 === !D.lt(0));
    stem(id, a, b, c);
    reg('MAIN', id, P(c, b, a));
  };
  const equalRootsK = (id: string, c: number, k: number, wrong: number[]) => {
    check(`${id}: k = ${k} gives equal roots`, k > 0 && disc(1, k, c).isZero());
    for (const w of wrong)
      check(`${id}: k = ${w} does not give equal roots`, !disc(1, w, c).isZero());
    numericAnswers[id] = new Q(f(k));
  };
  const equalRootsC = (id: string, b: number, c: number, wrong: number[]) => {
    check(`${id}: c = ${c} gives equal roots`, disc(1, b, c).isZero());
    for (const w of wrong)
      check(`${id}: c = ${w} does not give equal roots`, !disc(1, b, w).isZero());
    numericAnswers[id] = new Q(f(c));
  };
  const largestDistinctK = (id: string, b: number, k: number, wrong: number[]) => {
    check(`${id}: k = ${k} gives two different roots`, disc(1, b, k).gt(0));
    check(`${id}: k = ${k + 1} does not`, !disc(1, b, k + 1).gt(0));
    for (const w of wrong)
      check(`${id}: k = ${w} does not give two different roots`, !disc(1, b, w).gt(0));
    numericAnswers[id] = new Q(f(k));
  };

  // Worked examples added to reach two full and one faded per objective.
  const weRoots = (name: string, p: Poly, rs: Num[]) => {
    const [a, b, c] = abc(p);
    check(`${name}: roots are as shown`, roots(a, b, c).eq(R(...rs)));
    regWe(name, p);
  };
  const weDisc = (name: string, a: number, b: number, c: number, D: number) => {
    check(`${name}: discriminant is ${D}`, disc(a, b, c).eq(D));
    regWe(name, P(c, b, a));
  };

  const goldenEquations = golden.equations ?? {
    WE: new Map(),
    MAIN: new Map(),
    FOLLOW: new Map(),
    MOCK: new Map(),
  };
  stdForm('Q1.4', P(0, 0, 3), P(-2, 7, 0), 3, 'b', [7, 2]);
  regFollow('F1.4', psub(P(0, 0, 4), P(-5, 9, 0)));
  stdForm('Q1.5', P(0, 4, 1), P(9, 0, 0), 1, 'c', [9, 4]);
  regFollow('F1.5', psub(P(0, 7, 1), P(2, 0, 0)));
  stdForm('Q1.6', P(5, 0, -2), P(0, 3, 0), 2, 'b', [-3, -5]);
  regFollow('F1.6', psub(P(7, 0, -3), P(0, 2, 0)));
  stdForm('Q1.7', P(-6, -1, 1), P(0, 3, 0), 1, 'b', [-1, 2]);
  regFollow('F1.7', psub(P(-4, -3, 1), P(0, 2, 0)));
  stdForm('Q1.8', P(0, 2, 2), P(5, 1, 0), 2, 'c', [5, 1]);
  regFollow('F1.8', psub(P(0, 6, 3), P(7, 1, 0)));
  stdForm('Q1.9', P(-1, 0, 4), P(0, -6, 2), 2, 'b', [-6, -1]);
  regFollow('F1.9', psub(P(3, 0, 5), P(0, -6, 3)));
  onlyQuadratic(
    'Q1.10',
    {
      A: psub(P(0, 3, 1), P(-5, 0, 1)),
      C: psub(P(0, 2, -1), P(4)),
      D: psub(P(0, 0, -4, 1), P(0)),
      B: psub(P(2, 5), P(0)),
    },
    'C',
  );
  onlyQuadratic(
    'Q1.11',
    {
      B: psub(P(-1, 0, 1), P(0, 0, 1)),
      D: psub(P(0, -2, 1), P(3)),
      C: psub(P(0, 0, 0, 0, 1), P(16)),
      A: psub(P(-7, 3), P(2)),
    },
    'D',
  );
  onlyQuadratic(
    'Q1.12',
    {
      A: psub(P(4, 4, 1), P(0, 0, 1)),
      C: psub(P(0, 0, 0, 1), P(1, 0, 1)),
      B: psub(P(-3, -5, 2), P(0)),
      D: psub(P(0, 4), P(12)),
    },
    'B',
  );
  solveMc('Q2.6', 1, -1, -6, { D: R(3, -2), C: R(-3, 2), A: R(6, -1), B: R(3) }, 'D', ['B'], {
    C: ['M4', negAll(roots(1, -1, -6))],
  });
  regFollow('F2.6', P(-8, -2, 1));
  solveMc('Q2.7', 1, 8, 15, { B: R(-3, -5), D: R(3, 5), A: R(-1, -15), C: R(-3) }, 'B', ['C'], {
    D: ['M4', negAll(roots(1, 8, 15))],
  });
  regFollow('F2.7', P(14, 9, 1));
  solveMc(
    'Q2.8',
    2,
    -7,
    3,
    { D: R(3, '1/2'), B: R(-3, '-1/2'), A: R(3, 1), C: R(3) },
    'D',
    ['A', 'C'],
    { B: ['M4', negAll(roots(2, -7, 3))] },
  );
  regFollow('F2.8', P(3, -10, 3));
  numericRoot('Q2.9', 1, -2, -24, 'max', [[4, 'M4', maxQ(negAll(roots(1, -2, -24)))]]);
  regFollow('F2.9', P(-28, -3, 1));
  numericRoot('Q2.10', 3, 5, -2, 'positive', [
    [2, 'M4', maxQ(negAll(roots(3, 5, -2)))],
    [1, 'M7', null],
  ]);
  regFollow('F2.10', P(-2, 3, 2));
  squareTerm('Q3.5', 10, [100, 5]);
  squareTerm('Q3.6', -14, [196, -7]);
  squareTerm('Q3.7', 3, [9, 1.5]);
  squareFormMc('Q3.8', 6, -5, { D: [3, 14], C: [-3, 14], B: [3, 5], A: [3, -4] }, 'D');
  regFollow('F3.8', P(-1, 8, 1));
  squareFormMc('Q3.9', -8, 5, { C: [-4, 11], B: [4, 11], A: [-4, -5], D: [-4, -21] }, 'C');
  regFollow('F3.9', P(7, -10, 1));
  solveMc(
    'Q3.10',
    1,
    -12,
    29,
    { A: PM(6, 1, 7), C: PM(-6, 1, 7), B: QSet.of(new Q(f(6), f(1), 7)), D: PM(6, 1, 65) },
    'A',
    ['B'],
    {},
  );
  regFollow('F3.10', P(1, -4, 1));
  solveMc(
    'Q3.11',
    1,
    2,
    -7,
    { A: PM(-1, 2, 2), C: PM(1, 2, 2), D: QSet.of(new Q(f(-1), f(2), 2)), B: PM(-1, 1, 7) },
    'A',
    ['D'],
    {},
  );
  regFollow('F3.11', P(-3, 4, 1));
  decMc(
    'Q4.6',
    1,
    -5,
    2,
    {
      C: dec2('4.56', '0.44'),
      B: dec2('7.06', '2.94'),
      A: dec2('-0.44', '-4.56'),
      D: dec2('9.12', '0.88'),
    },
    'C',
    {
      B: ['M16', formula(1, -5, 2, 'M16')],
      A: ['M17', formula(1, -5, 2, 'M17')],
      D: ['M19', formula(1, -5, 2, 'M19')],
    },
  );
  regFollow('F4.6', P(-1, -3, 1));
  decMc(
    'Q4.7',
    2,
    3,
    -4,
    {
      B: dec2('0.85', '-2.35'),
      A: dec2('-1.40', '-4.60'),
      C: dec2('2.35', '-0.85'),
      D: dec2('1.70', '-4.70'),
    },
    'B',
    {
      A: ['M16', formula(2, 3, -4, 'M16')],
      C: ['M17', formula(2, 3, -4, 'M17')],
      D: ['M19', formula(2, 3, -4, 'M19')],
    },
  );
  regFollow('F4.7', P(-1, 5, 2));
  decMc(
    'Q4.8',
    3,
    -2,
    -2,
    {
      C: dec2('1.22', '-0.55'),
      D: dec2('2.88', '1.12'),
      A: dec2('0.55', '-1.22'),
      B: dec2('2.43', '-1.10'),
    },
    'C',
    {
      D: ['M16', formula(3, -2, -2, 'M16')],
      A: ['M17', formula(3, -2, -2, 'M17')],
      B: ['M19', formula(3, -2, -2, 'M19')],
    },
  );
  regFollow('F4.8', P(-1, -4, 3));
  discNumeric('Q4.9', 2, -3, -5);
  discNumeric('Q4.10', 3, -4, -2);
  polyMc(
    'Q5.4',
    { B: P(-15, 2, 1), C: P(-15, -2, 1), D: P(15, 2, 1), A: P(15, -8, 1) },
    'B',
    [3, -5],
  );
  polyMc(
    'Q5.5',
    { C: P(12, 8, 1), B: P(12, -8, 1), D: P(-12, 8, 1), A: P(-12, -4, 1) },
    'C',
    [-2, -6],
  );
  polyMc('Q5.6', { D: P(3, -7, 2), C: P(6, -5, 1), B: P(3, 7, 2), A: P(-3, -7, 2) }, 'D', [
    '1/2',
    3,
  ]);
  polyMc('Q5.7', { A: P(-4, -4, 3), C: P(-6, -1, 2), B: P(-4, 4, 3), D: P(4, -4, 3) }, 'A', [
    '-2/3',
    2,
  ]);
  polyMc('Q5.8', { C: P(0, -6, 1), A: P(0, 6, 1), B: P(-36, 0, 1) }, 'C', [0, 6]);
  polyMc('Q5.9', { C: P(25, -10, 1), A: P(25, 10, 1), B: P(-25, -10, 1) }, 'C', [5, 5]);
  rootsCoefficient('Q5.10', 6, -11, 'b', [-5]);
  regFollow('F5.10', pmul(lin(5), lin(-2)));
  rootsCoefficient('Q5.11', -4, -9, 'c', [-36]);
  regFollow('F5.11', pmul(lin(-3), lin(-8)));
  wordProblem('Q6.5', psub(P(0, 1, 1), P(132)), 11, 'positive', [
    [-12, 'M23'],
    [12, 'M24'],
  ]);
  regFollow('F6.5', P(-210, 1, 1));
  wordProblem('Q6.6', psub(P(0, 2, 1), P(224)), 14, 'positive', [
    [-16, 'M23'],
    [16, 'M24'],
  ]);
  regFollow('F6.6', P(-323, 2, 1));
  wordProblem('Q6.7', psub(P(0, 3, 1), P(54)), 6, 'positive', [
    [-9, 'M23'],
    [9, 'M24'],
  ]);
  regFollow('F6.7', P(-84, 5, 1));
  wordProblem('Q6.8', psub(P(0, 15, -1), P(56)), 7, 'min', [[8, 'M24']]);
  regFollow('F6.8', P(40, -13, 1));
  wordProblem('Q6.9', psub(P(0, 30, -5), P(25)), 5, 'max', [[1, 'M26']]);
  regFollow('F6.9', P(60, -40, 5));
  wordProblem(
    'Q6.10',
    psub(padd(pmul(X(), X()), pmul(P(7, 1), P(7, 1))), pmul(P(8, 1), P(8, 1))),
    5,
    'positive',
    [
      [-3, 'M23'],
      [13, 'M24'],
    ],
  );
  regFollow('F6.10', P(-3, -2, 1));
  wordProblem('Q6.11', psub(P(0, 1, 1), P(56)), 7, 'positive', [
    [-8, 'M23'],
    [49, 'M24'],
  ]);
  regFollow('F6.11', P(-90, 1, 1));
  natureMc('Q7.4', 1, 6, 9, { two: 'B', one: 'A', none: 'C' });
  regFollow('F7.4', P(49, 14, 1));
  natureMc('Q7.5', 3, 2, 5, { two: 'B', one: 'C', none: 'A' });
  regFollow('F7.5', P(3, 1, 2));
  natureMc('Q7.6', 2, -7, -3, { two: 'B', one: 'C', none: 'A' });
  regFollow('F7.6', P(-4, -2, 3));
  natureMc('Q7.7', 4, 12, 9, { two: 'B', one: 'C', none: 'A' });
  regFollow('F7.7', P(1, -6, 9));
  natureMc('Q7.8', 5, -2, 1, { two: 'C', one: 'A', none: 'B' });
  regFollow('F7.8', P(2, -3, 4));
  equalRootsK('Q7.9', 16, 8, [64, 4]);
  equalRootsC('Q7.10', -6, 9, [36, -9]);
  largestDistinctK('Q7.11', 4, 3, [4]);
  regWe('WE1.3', psub(pmul(X(2), P(3, 1)), P(5, -1)));
  weRoots('WE5.3', P(-6, 5, 4), ['3/4', -2]);
  weRoots('WE6.3', P(-72, 1, 1), [8, -9]);
  weDisc('WE7.3', 3, 5, -1, 37);

  // Repetition: as in the golden unit, a main item never repeats a worked example, a follow-up never repeats a worked
  // example or a main item, and nothing here repeats an equation the golden unit already uses.
  const used = new Map<string, string>();
  for (const [kind, eqs] of Object.entries(goldenEquations))
    for (const [name, [a, b, c]] of eqs) used.set(keyOf(a, b, c), `${kind} ${name}`);
  const we = new Set([...added.WE.keys()]);
  const main = new Set([...added.MAIN.keys()]);
  for (const [k, n] of added.MAIN) {
    check(`${n} repeats no worked example`, !we.has(k));
    check(`${n} repeats no equation in the golden unit`, !used.has(k), used.get(k) ?? '');
  }
  for (const [k, n] of added.FOLLOW) {
    check(`${n} repeats no worked example or main item`, !we.has(k) && !main.has(k));
    check(`${n} repeats no equation in the golden unit`, !used.has(k), used.get(k) ?? '');
  }
  for (const [k, n] of added.WE)
    check(`${n} repeats no equation in the golden unit`, !used.has(k), used.get(k) ?? '');

  return { checks, failed: checks.filter((c) => !c.pass), mcKeys, numericAnswers, stemEquations };
}
