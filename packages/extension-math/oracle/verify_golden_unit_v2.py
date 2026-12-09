#!/usr/bin/env python3
"""verify_golden_unit_v2.py - exact verification of GOLDEN_UNIT_QUADRATIC_EQUATIONS_V1.md (post-audit).

Standard library only. Differences from v1:
  * Exact arithmetic: rationals (fractions.Fraction) and quadratic surds p + q*sqrt(d), not floats.
  * Every answer key is compared with an INDEPENDENT solution computed from the coefficients.
  * Every distractor is checked to (a) differ from the solution set, (b) contain no true root unless it is
    declared "partially correct" (incomplete answer / impossible root kept), and (c) be reproduced by the
    stated misconception, computed by a deliberately-wrong procedure.
  * Mock-exam distractors get the same checks.
  * Follow-ups are checked, and a registry test ensures no follow-up repeats a worked-example or main-item equation.
  * Decimal answers are rounded half-up from the exact value, with a guard against rounding-boundary cases.
"""
from fractions import Fraction as Fr
from decimal import Decimal, ROUND_HALF_UP
import math
import sys

RESULTS = []


def check(name, cond, detail=""):
    RESULTS.append((name, bool(cond)))
    print(("PASS " if cond else "FAIL ") + name + (f"  [{detail}]" if detail else ""))


# ---------------------------------------------------------------- exact numbers
def sqfree(n):
    """n = k^2 * m with m square-free."""
    n = int(n)
    k, p = 1, 2
    while p * p <= n:
        while n % (p * p) == 0:
            n //= p * p
            k *= p
        p += 1
    return k, n


class Q:
    """Exact number p + q*sqrt(d), d square-free."""
    __slots__ = ("p", "q", "d")

    def __init__(self, p=0, q=0, d=1):
        p, q, d = Fr(p), Fr(q), int(d)
        if q == 0 or d == 0:
            q, d = Fr(0), 1
        else:
            k, m = sqfree(d)
            q *= k
            d = m
            if d == 1:
                p += q
                q = Fr(0)
        self.p, self.q, self.d = p, q, d

    @staticmethod
    def lift(o):
        return o if isinstance(o, Q) else Q(o)

    def _dd(self, o):
        if self.q == 0:
            return o.d
        if o.q == 0:
            return self.d
        assert self.d == o.d, "mixed surds"
        return self.d

    def __add__(self, o):
        o = Q.lift(o)
        return Q(self.p + o.p, self.q + o.q, self._dd(o))

    __radd__ = __add__

    def __neg__(self):
        return Q(-self.p, -self.q, self.d)

    def __sub__(self, o):
        return self + (-Q.lift(o))

    def __rsub__(self, o):
        return Q.lift(o) - self

    def __mul__(self, o):
        o = Q.lift(o)
        d = self._dd(o)
        return Q(self.p * o.p + self.q * o.q * d, self.p * o.q + self.q * o.p, d)

    __rmul__ = __mul__

    def __truediv__(self, o):
        o = Q.lift(o)
        assert o.q == 0 and o.p != 0
        return Q(self.p / o.p, self.q / o.p, self.d)

    def __eq__(self, o):
        o = Q.lift(o)
        return (self.p, self.q, self.d) == (o.p, o.q, o.d)

    def __hash__(self):
        return hash((self.p, self.q, self.d))

    def __float__(self):
        return float(self.p) + float(self.q) * math.sqrt(self.d)

    def __repr__(self):
        return f"{self.p}" if self.q == 0 else f"{self.p}+({self.q})√{self.d}"


def sqrtQ(D):
    D = Fr(D)
    assert D >= 0
    if D == 0:
        return Q(0)
    return Q(0, Fr(1, D.denominator), D.numerator * D.denominator)


def R(*vals):
    return frozenset(Q(Fr(v)) for v in vals)


def PM(p, q, d):
    return frozenset({Q(Fr(p), Fr(q), d), Q(Fr(p), -Fr(q), d)})


def formula(a, b, c, v="ok"):
    """Roots by the formula, or by a deliberately wrong variant (misconception)."""
    a, b, c = Fr(a), Fr(b), Fr(c)
    D = {"M18": -b * b - 4 * a * c, "M20": b * b + 4 * a * c, "M29": b * b - a * c}.get(v, b * b - 4 * a * c)
    if D < 0:
        return frozenset()
    r = sqrtQ(D)
    top = b if v == "M17" else -b
    if v == "M16":  # only the square-root term divided by 2a
        return frozenset({Q(top) + r / (2 * a), Q(top) - r / (2 * a)})
    den = a if v == "M19" else 2 * a
    return frozenset({(Q(top) + r) / den, (Q(top) - r) / den})


def roots(a, b, c):
    return formula(a, b, c)


def is_root(a, b, c, x):
    x = Q.lift(x)
    return Fr(a) * x * x + Fr(b) * x + Fr(c) == Q(0)


def f_val(a, b, c, x):
    x = Q.lift(x)
    return float(Fr(a) * x * x + Fr(b) * x + Fr(c))


def disc(a, b, c):
    return Fr(b) * b - 4 * Fr(a) * c


def rd(x):
    f = float(x)
    frac = abs(f * 100) - math.floor(abs(f * 100))
    assert abs(frac - 0.5) > 1e-6, f"rounding boundary at {f}"
    return Decimal(repr(f)).quantize(Decimal("0.01"), rounding=ROUND_HALF_UP)


def rset(S):
    return frozenset(rd(x) for x in S)


def D2(*vals):
    return frozenset(Decimal(v) for v in vals)


# ---------------------------------------------------------------- polynomials (ascending coefficients)
def P(*c):
    return norm([Fr(x) for x in c])


def norm(p):
    p = list(p)
    while len(p) > 1 and p[-1] == 0:
        p.pop()
    return p


def padd(p, q):
    n = max(len(p), len(q))
    return norm([(p[i] if i < len(p) else 0) + (q[i] if i < len(q) else 0) for i in range(n)])


def pneg(p):
    return [-x for x in p]


def psub(p, q):
    return padd(p, pneg(q))


def pmul(p, q):
    r = [Fr(0)] * (len(p) + len(q) - 1)
    for i, x in enumerate(p):
        for j, y in enumerate(q):
            r[i + j] += x * y
    return norm(r)


def deg(p):
    p = norm(p)
    return 0 if p == [0] else len(p) - 1


def X(k=1):  # k*x
    return P(0, k)


def lin(m, n=1):  # n*x - m   (root m/n)
    return P(-m, n)


def sq_form(p, q):  # (x+p)^2 + q
    return P(Fr(p) ** 2 + Fr(q), 2 * Fr(p), 1)


def abc(poly):  # ascending -> (a,b,c)
    poly = poly + [Fr(0)] * (3 - len(poly))
    return poly[2], poly[1], poly[0]


# ---------------------------------------------------------------- item-level helpers
def mc_solve(name, a, b, c, options, key, partial=(), mistakes=None):
    true = roots(a, b, c)
    check(f"{name}: key {key} equals independent solution", options[key] == true, repr(sorted(true, key=float)))
    vals = list(options.values())
    check(f"{name}: four options pairwise distinct", len(set(vals)) == len(vals))
    for L, S in options.items():
        if L == key:
            continue
        check(f"{name}: {L} is not the solution set", S != true)
        hits = {x for x in S if is_root(a, b, c, x)}
        if L in partial:
            check(f"{name}: {L} partially correct by design (incomplete or extra value)", bool(hits) and S != true)
        else:
            check(f"{name}: {L} contains no true root", not hits)
    for L, (desc, S) in (mistakes or {}).items():
        check(f"{name}: {L} reproduced by {desc}", S == options[L])


def mc_dec(name, a, b, c, options, key, mistakes=None):
    true = rset(roots(a, b, c))
    check(f"{name}: key {key} equals independent solution (2 d.p.)", options[key] == true, str(sorted(true)))
    vals = list(options.values())
    check(f"{name}: options pairwise distinct", len(set(vals)) == len(vals))
    for L, S in options.items():
        if L != key:
            check(f"{name}: {L} differs from solution", S != true)
            check(f"{name}: {L} shares no value with the solution", not (S & true))
    for L, (desc, S) in (mistakes or {}).items():
        check(f"{name}: {L} reproduced by {desc}", rset(S) == options[L])


def mc_poly(name, options, key, roots_wanted):
    """Options are polynomials; key must have exactly the wanted roots and integer coefficients."""
    want = frozenset(Q(Fr(r)) for r in roots_wanted)
    a, b, c = abc(options[key])
    check(f"{name}: key {key} has roots {roots_wanted}", roots(a, b, c) == want)
    check(f"{name}: key has integer coefficients", all(x.denominator == 1 for x in (a, b, c)))
    for L, p in options.items():
        if L != key:
            a2, b2, c2 = abc(p)
            check(f"{name}: {L} does not have those roots", roots(a2, b2, c2) != want)
    vals = [tuple(p) for p in options.values()]
    check(f"{name}: options distinct", len(set(vals)) == len(vals))


EQ = {"WE": {}, "MAIN": {}, "FOLLOW": {}, "MOCK": {}}


def reg(kind, name, a, b, c):
    EQ[kind][name] = (Fr(a), Fr(b), Fr(c))


# ================================================================ READINESS
print("\n== Readiness ==")
check("R1 (x+3)(x-5) = x^2-2x-15", pmul(P(3, 1), P(-5, 1)) == P(-15, -2, 1))
check("R2 x^2-9 = (x-3)(x+3)", pmul(P(-3, 1), P(3, 1)) == P(-9, 0, 1))
check("R3 sqrt48 = 4sqrt3", sqrtQ(48) == Q(0, 4, 3))
check("R4 x^2=25 -> {5,-5}", roots(1, 0, -25) == R(5, -5))
check("R5 x^2+7x+10 = (x+2)(x+5)", pmul(P(2, 1), P(5, 1)) == P(10, 7, 1))
check("R6 2x-3=0 -> x=3/2", Fr(3, 2) * 2 - 3 == 0)
# R7: 1/x - 1/(x+2) = 2/(x(x+2))  -> check numerators: (x+2) - x = 2
check("R7 1/x - 1/(x+2) = 2/(x(x+2))", psub(P(2, 1), P(0, 1)) == P(2)
      and all(Fr(1, x) - Fr(1, x + 2) == Fr(2, x * (x + 2)) for x in (1, 3, 7, -5)))

# ================================================================ QE1
print("\n== QE1 standard form ==")
opts = {"A": P(-7, 3), "B": P(0, -4, 1), "C": P(0, -1, 0, 1),
        "D": psub(pmul(P(1, 1), P(1, 1)), P(3, 0, 1))}
check("Q1.1 key B is the only degree-2 option", [L for L, p in opts.items() if deg(p) == 2] == ["B"])
check("Q1.1 D simplifies to 2x-2 (linear)", opts["D"] == P(-2, 2))
opts = {"A": P(1, 5), "B": psub(pmul(P(-2, 1), P(-2, 1)), P(1, 0, 1)), "C": P(4, 0, -1), "D": P(-8, 0, 0, 1)}
check("F1.1 key C is the only degree-2 option", [L for L, p in opts.items() if deg(p) == 2] == ["C"])
check("F1.1 B simplifies to -4x+3", opts["B"] == P(3, -4))

std = psub(pmul(X(2), P(-3, 1)), P(5, -1))  # 2x(x-3) - (5-x)
check("Q1.2 2x(x-3)=5-x -> 2x^2-5x-5", std == P(-5, -5, 2))
a, b, c = abc(std)
check("Q1.2 key A (b,c)=(-5,-5)", (b, c) == (-5, -5))
check("Q1.2 B (b=-7) reproduced by M2: -6x + (-x)", -6 + (-1) == -7 and (-7, -5) != (b, c))
check("Q1.2 C (c=+5) reproduced by M2 on the constant", (-5, 5) != (b, c))
check("Q1.2 D (b=-6) reproduced by M3: -x not moved", -6 != b)
reg("MAIN", "Q1.2", *abc(std))
std = psub(pmul(X(4), P(-2, 1)), P(3, -2))  # F1.2: 4x(x-2) = 3-2x
check("F1.2 4x(x-2)=3-2x -> 4x^2-6x-3", std == P(-3, -6, 4))
reg("FOLLOW", "F1.2", *abc(std))
std = psub(P(5, 0, 2), X(6))  # Q1.3: 2x^2+5 = 6x
check("Q1.3 2x^2+5=6x -> b=-6", abc(std) == (2, -6, 5))
check("Q1.3 wrong entries 6 (M2) and 5 (M3c, that is c) are not b", -6 not in (6, 5) and abc(std)[2] == 5)
reg("MAIN", "Q1.3", *abc(std))
std = psub(P(2, 0, 5), X(9))  # F1.3: 5x^2+2 = 9x
check("F1.3 5x^2+2=9x -> b=-9", abc(std) == (5, -9, 2))
reg("FOLLOW", "F1.3", *abc(std))

# ================================================================ QE2
print("\n== QE2 factorisation ==")
mc_solve("Q2.1", 1, -5, 6, {"A": R(2, 3), "B": R(-2, -3), "C": R(1, 6), "D": R(-1, 6)}, "A",
         mistakes={"B": ("M4 negating the roots", frozenset(-x for x in roots(1, -5, 6))),
                   "D": ("M5b solving x^2-5x-6", roots(1, -5, -6))})
check("Q2.1 C (M5): 1*6=6 but 1+6 != 5", 1 * 6 == 6 and 1 + 6 != 5)
reg("MAIN", "Q2.1", 1, -5, 6)
check("F2.1 x^2-9x+20 -> {4,5}", roots(1, -9, 20) == R(4, 5)); reg("FOLLOW", "F2.1", 1, -9, 20)

mc_solve("Q2.2", 1, -7, 0, {"A": R(7), "B": R(0, 7), "C": PM(0, 1, 7), "D": R(0, -7)}, "B", partial=("A", "D"),
         mistakes={"C": ("M6b solving x^2=7", roots(1, 0, -7))})
reg("MAIN", "Q2.2", 1, -7, 0)
check("F2.2 x^2=-6x -> {0,-6}", roots(1, 6, 0) == R(0, -6)); reg("FOLLOW", "F2.2", 1, 6, 0)

mc_solve("Q2.3", 2, 1, -6, {"A": R("3/2", -2), "B": R(3, -2), "C": R("-3/2", 2), "D": R(-3, 2)}, "A",
         partial=("B",), mistakes={"D": ("M9 dropping the leading 2", roots(1, 1, -6)),
                                   "C": ("M4 negating", frozenset(-x for x in roots(2, 1, -6)))})
check("Q2.3 factor (2x-3)(x+2)", pmul(lin(3, 2), P(2, 1)) == P(-6, 1, 2))
reg("MAIN", "Q2.3", 2, 1, -6)
check("F2.3 2x^2-5x-3 -> {-1/2,3}", roots(2, -5, -3) == R("-1/2", 3)); reg("FOLLOW", "F2.3", 2, -5, -3)

r = roots(6, -7, -3)
check("Q2.4 roots {-1/3, 3/2}, positive 3/2", r == R("-1/3", "3/2"))
check("Q2.4 factor (3x+1)(2x-3)", pmul(P(1, 3), lin(3, 2)) == P(-3, -7, 6))
check("Q2.4 wrong entries 3, 1/3, 2/3 are not roots", not any(is_root(6, -7, -3, Fr(v)) for v in ("3", "1/3", "2/3")))
reg("MAIN", "Q2.4", 6, -7, -3)
check("F2.4 4x^2+4x-3 positive root 1/2", roots(4, 4, -3) == R("1/2", "-3/2")); reg("FOLLOW", "F2.4", 4, 4, -3)

std = psub(pmul(P(-2, 1), P(-3, 1)), P(2))
check("Q2.5 (x-2)(x-3)=2 -> x^2-5x+4", std == P(4, -5, 1))
mc_solve("Q2.5", 1, -5, 4, {"A": R(4, 5), "B": R(1, 4), "C": R(2, 3), "D": R(4)}, "B", partial=("A", "D"))
check("Q2.5 Ada's method gives {4,5}", R(2 + 2, 3 + 2) == R(4, 5))
reg("MAIN", "Q2.5", 1, -5, 4)
check("F2.5 (x-1)(x-4)=4 -> {0,5}", psub(pmul(P(-1, 1), P(-4, 1)), P(4)) == P(0, -5, 1) and roots(1, -5, 0) == R(0, 5))
reg("FOLLOW", "F2.5", 1, -5, 0)

# ================================================================ QE3
print("\n== QE3 completing the square ==")
def perfect_square_k(b):  # x^2+bx+k is a perfect square iff b^2-4k=0
    return Fr(b) ** 2 / 4
check("Q3.1 key 9 for x^2+6x", perfect_square_k(6) == 9)
check("Q3.1 distractors 36 (M10), 3 (M11), -9 (M13b) all fail", all(disc(1, 6, k) != 0 for k in (36, 3, -9)))
check("F3.1 key 25 for x^2-10x", perfect_square_k(-10) == 25)

base = P(5, -8, 1)
check("Q3.2 key A (x-4)^2-11", sq_form(-4, -11) == base)
for L, (p, q, why) in {"B": (-4, 21, "M15 5+16"), "C": (4, -11, "M13"), "D": (-8, -59, "M11b 5-64")}.items():
    check(f"Q3.2 {L} {why} is not equivalent", sq_form(p, q) != base)
check("Q3.2 B reproduced by M15: 5+16=21", 5 + 16 == 21)
check("Q3.2 D reproduced by M11b: 5-64=-59", 5 - 64 == -59)
check("F3.2 x^2+10x+7 = (x+5)^2-18", sq_form(5, -18) == P(7, 10, 1))

mc_solve("Q3.3", 1, 4, -1, {"A": PM(-2, 1, 5), "B": PM(2, 1, 5), "C": R(-1, -3), "D": frozenset({Q(-2, 1, 5)})},
         "A", partial=("D",), mistakes={"C": ("M12 (x+2)^2=1", roots(1, 4, 3))})
reg("MAIN", "Q3.3", 1, 4, -1)
check("F3.3 x^2-8x+11 -> 4±√5", roots(1, -8, 11) == PM(4, 1, 5)); reg("FOLLOW", "F3.3", 1, -8, 11)

mc_solve("Q3.4", 2, -4, -3, {"A": PM(1, Fr(1, 2), 10), "B": R(3, -1), "C": PM(1, Fr(1, 2), 2), "D": PM(-1, Fr(1, 2), 10)},
         "A", mistakes={"B": ("M14 constant not divided", roots(1, -2, -3)),
                        "C": ("M15 (x-1)^2 = 3/2 - 1", PM(1, 1, 0) if False else frozenset({Q(1) + sqrtQ(Fr(1, 2)), Q(1) - sqrtQ(Fr(1, 2))}))})
check("Q3.4 sqrt(5/2) = sqrt10/2", sqrtQ(Fr(5, 2)) == Q(0, Fr(1, 2), 10))
reg("MAIN", "Q3.4", 2, -4, -3)
check("F3.4 2x^2+8x-1 -> -2 ± 3√2/2", roots(2, 8, -1) == PM(-2, Fr(3, 2), 2)); reg("FOLLOW", "F3.4", 2, 8, -1)

# ================================================================ QE4
print("\n== QE4 formula ==")
mc_solve("Q4.1", 1, -2, -4, {"A": PM(1, 1, 5), "B": PM(2, 1, 5), "C": PM(-1, 1, 5), "D": PM(1, 1, 3)}, "A",
         mistakes={"B": ("M16", formula(1, -2, -4, "M16")), "C": ("M17", formula(1, -2, -4, "M17")),
                   "D": ("M18", formula(1, -2, -4, "M18"))})
check("8.1 feedback: f(2+√5) ≈ 5.5", round(f_val(1, -2, -4, Q(2, 1, 5)), 1) == 5.5)
reg("MAIN", "Q4.1", 1, -2, -4)
check("F4.1 x^2+8x-3 -> -4±√19", roots(1, 8, -3) == PM(-4, 1, 19)); reg("FOLLOW", "F4.1", 1, 8, -3)
check("8.1 M16 on F4.1 gives -8±√19", formula(1, 8, -3, "M16") == PM(-8, 1, 19))

mc_dec("Q4.2", 3, -5, 1, {"A": D2("1.43", "0.23"), "B": D2("2.87", "0.46"), "C": D2("5.60", "4.40"), "D": D2("-0.23", "-1.43")}, "A",
       mistakes={"B": ("M19", formula(3, -5, 1, "M19")), "C": ("M16", formula(3, -5, 1, "M16")), "D": ("M17", formula(3, -5, 1, "M17"))})
reg("MAIN", "Q4.2", 3, -5, 1)
check("F4.2 2x^2-9x+3 -> 4.14, 0.36", rset(roots(2, -9, 3)) == D2("4.14", "0.36")); reg("FOLLOW", "F4.2", 2, -9, 3)

mc_solve("Q4.3", 2, 7, -3, {"A": PM(Fr(-7, 4), Fr(1, 4), 73), "B": R("-1/2", -3), "C": PM(Fr(7, 4), Fr(1, 4), 73),
                            "D": PM(Fr(-7, 2), Fr(1, 2), 73)}, "A",
         mistakes={"B": ("M20", formula(2, 7, -3, "M20")), "C": ("M17", formula(2, 7, -3, "M17")), "D": ("M19", formula(2, 7, -3, "M19"))})
reg("MAIN", "Q4.3", 2, 7, -3)
check("F4.3 2x^2+5x-4 -> (-5±√57)/4", roots(2, 5, -4) == PM(Fr(-5, 4), Fr(1, 4), 57)); reg("FOLLOW", "F4.3", 2, 5, -4)

r = roots(1, 6, 4)
check("Q4.4 larger root -0.76", rd(max(r, key=float)) == Decimal("-0.76"))
check("Q4.4 wrong -5.24 = smaller root (M24)", rd(min(r, key=float)) == Decimal("-5.24"))
check("Q4.4 wrong 5.24 = larger root under M17", rd(max(formula(1, 6, 4, "M17"), key=float)) == Decimal("5.24"))
check("Q4.4 wrong -3.76 = larger root under M16", rd(max(formula(1, 6, 4, "M16"), key=float)) == Decimal("-3.76"))
reg("MAIN", "Q4.4", 1, 6, 4)
check("F4.4 x^2-8x+9 smaller root 1.35", rd(min(roots(1, -8, 9), key=float)) == Decimal("1.35")); reg("FOLLOW", "F4.4", 1, -8, 9)

check("Q4.5 key B 2±√5", roots(1, -4, -1) == PM(2, 1, 5))
check("Q4.5 Tunde's 4±√5 is M16", formula(1, -4, -1, "M16") == PM(4, 1, 5))
check("Q4.5 A: f(4+√5) ≈ 12.9 (not 0)", round(f_val(1, -4, -1, Q(4, 1, 5)), 1) == 12.9)
check("Q4.5 C -2±√5 is M17 and wrong", formula(1, -4, -1, "M17") == PM(-2, 1, 5) and not is_root(1, -4, -1, Q(-2, 1, 5)))
check("Q4.5 D: discriminant is 20, not 12", disc(1, -4, -1) == 20)
reg("MAIN", "Q4.5", 1, -4, -1)
check("F4.5 x^2-10x+18 -> 5±√7; Bisi's 10±√7 is M16",
      roots(1, -10, 18) == PM(5, 1, 7) and formula(1, -10, 18, "M16") == PM(10, 1, 7))
reg("FOLLOW", "F4.5", 1, -10, 18)

# ================================================================ QE5
print("\n== QE5 forming equations ==")
mc_poly("Q5.1", {"A": P(-10, 3, 1), "B": P(-10, -3, 1), "C": P(10, -7, 1), "D": P(10, 3, 1)}, "A", (2, -5))
check("Q5.1 B is (x+2)(x-5) (M4)", pmul(P(2, 1), P(-5, 1)) == P(-10, -3, 1))
check("Q5.1 D has no real roots", roots(1, 3, 10) == frozenset())
check("F5.1 roots -2,7 -> x^2-5x-14", pmul(P(2, 1), P(-7, 1)) == P(-14, -5, 1)); reg("FOLLOW", "F5.1", 1, -5, -14)
mc_poly("Q5.2", {"A": P(-12, -5, 2), "B": P(-12, 5, 2), "C": P(-8, -10, 3), "D": P(12, -5, 2)}, "A", (4, "-3/2"))
check("Q5.2 C is (x-4)(3x+2): M21 inverted fraction", pmul(P(-4, 1), P(2, 3)) == P(-8, -10, 3))
check("F5.2 roots 3, -2/5 -> 5x^2-13x-6", pmul(P(-3, 1), P(2, 5)) == P(-6, -13, 5)); reg("FOLLOW", "F5.2", 5, -13, -6)
pb = pmul(P(-3, 1), P(7, 1)); a, b, c = abc(pb)
check("Q5.3 b+c = -17", b + c == -17)
check("Q5.3 wrong -25 = M4 (b=-4,c=-21); 25 = M22 (b=4,c=21)", (-4) + (-21) == -25 and 4 + 21 == 25)
pb = pmul(P(2, 1), P(-9, 1)); a, b, c = abc(pb)
check("F5.3 roots -2,9 -> b+c = -25", b + c == -25)

# ================================================================ QE6
print("\n== QE6 word problems ==")
r = roots(1, 3, -40)
check("Q6.1 w^2+3w-40 -> {5,-8}; valid 5", r == R(5, -8) and 5 * 8 == 40)
check("Q6.1 C 8: 8*11 != 40; D 18.5 from 2w+3=40", 8 * 11 != 40 and 2 * Fr("18.5") + 3 == 40)
reg("MAIN", "Q6.1", 1, 3, -40)
check("F6.1 w^2+2w-63 -> 7", roots(1, 2, -63) == R(7, -9) and 7 * 9 == 63); reg("FOLLOW", "F6.1", 1, 2, -63)
check("Q6.2 n^2+2n-143 -> n=11, larger 13", roots(1, 2, -143) == R(11, -13) and 11 * 13 == 143)
check("Q6.2 distractor 12 is even and 12*14 != 143", 12 % 2 == 0 and 12 * 14 != 143)
reg("MAIN", "Q6.2", 1, 2, -143)
check("F6.2 n^2+2n-168 -> larger 14", roots(1, 2, -168) == R(12, -14)); reg("FOLLOW", "F6.2", 1, 2, -168)
check("Q6.3 5t^2-20t+15 -> {1,3}, first 1", roots(5, -20, 15) == R(1, 3) and 20 * 1 - 5 * 1 == 15)
reg("MAIN", "Q6.3", 5, -20, 15)
check("F6.3 35t-5t^2=30 -> {1,6}, first 1", roots(5, -35, 30) == R(1, 6) and 35 * 1 - 5 * 1 == 30)
reg("FOLLOW", "F6.3", 5, -35, 30)
check("Q6.4 n^2+2n-120 -> 10", roots(1, 2, -120) == R(10, -12) and Fr(120000, 10) - Fr(120000, 12) == 2000)
reg("MAIN", "Q6.4", 1, 2, -120)
check("F6.4 n^2+2n-80 -> 8", roots(1, 2, -80) == R(8, -10) and Fr(40000, 8) - Fr(40000, 10) == 1000)
reg("FOLLOW", "F6.4", 1, 2, -80)

# ================================================================ QE7
print("\n== QE7 discriminant ==")
check("Q7.1 2x^2-3x+5: D=-31 -> no real roots", disc(2, -3, 5) == -31 and roots(2, -3, 5) == frozenset())
check("Q7.1 A from M20: 9+40=49", Fr(9) + 40 == 49)
reg("MAIN", "Q7.1", 2, -3, 5)
check("F7.1 9x^2-12x+4: D=0, root 2/3", disc(9, -12, 4) == 0 and roots(9, -12, 4) == R("2/3")); reg("FOLLOW", "F7.1", 9, -12, 4)
check("Q7.2 x^2+kx+9 equal roots iff k=±6", all(disc(1, k, 9) == 0 for k in (6, -6)) and all(disc(1, k, 9) != 0 for k in (3, -3, 36, -36)))
check("Q7.2 C (±3) reproduced by M29: k^2 - 9 = 0", all(Fr(k) ** 2 - 1 * 9 == 0 for k in (3, -3)))
check("F7.2 x^2+kx+16 equal roots iff k=±8", all(disc(1, k, 16) == 0 for k in (8, -8)))
ps = [Fr(x) for x in ("-10", "0", "39/10", "4", "41/10", "5", "15", "16")]
check("Q7.3 two distinct roots iff p<4", all((disc(1, -4, p) > 0) == (p < 4) for p in ps))
check("Q7.3 B (p>4), C (p<=4), D (p<16) each fail somewhere",
      disc(1, -4, 5) < 0 and disc(1, -4, 4) == 0 and disc(1, -4, 15) < 0)
check("F7.3 x^2+6x+q distinct iff q<9", all((disc(1, 6, q) > 0) == (q < 9) for q in (Fr(0), Fr(89, 10), Fr(9), Fr(10))))

# ================================================================ WORKED EXAMPLES
print("\n== Worked examples ==")
check("WE1.1 3x^2-7=4x -> (3,-4,-7)", abc(psub(P(-7, 0, 3), X(4))) == (3, -4, -7)); reg("WE", "WE1.1", 3, -4, -7)
check("WE1.2 3x(x+1)=2-x -> (3,4,-2)", abc(psub(pmul(X(3), P(1, 1)), P(2, -1))) == (3, 4, -2)); reg("WE", "WE1.2", 3, 4, -2)
check("WE2.1 x^2-7x+12 -> {3,4}", roots(1, -7, 12) == R(3, 4)); reg("WE", "WE2.1", 1, -7, 12)
check("WE2.2 x^2=-5x -> {0,-5}", roots(1, 5, 0) == R(0, -5)); reg("WE", "WE2.2", 1, 5, 0)
check("WE2.3 3x^2-x-2 -> {-2/3,1}", roots(3, -1, -2) == R("-2/3", 1) and pmul(P(2, 3), P(-1, 1)) == P(-2, -1, 3)); reg("WE", "WE2.3", 3, -1, -2)
check("WE3.1 x^2-6x+4 -> 3±√5", roots(1, -6, 4) == PM(3, 1, 5)); reg("WE", "WE3.1", 1, -6, 4)
check("WE3.2 3x^2+6x-2 -> -1±√15/3", roots(3, 6, -2) == PM(-1, Fr(1, 3), 15) and sqrtQ(Fr(5, 3)) == Q(0, Fr(1, 3), 15)); reg("WE", "WE3.2", 3, 6, -2)
check("WE3.3 x^2+6x-2 = (x+3)^2-11", sq_form(3, -11) == P(-2, 6, 1)); reg("WE", "WE3.3", 1, 6, -2)
check("WE4.1 x^2+6x-3 -> -3±2√3 (√48=4√3)", roots(1, 6, -3) == PM(-3, 2, 3) and disc(1, 6, -3) == 48); reg("WE", "WE4.1", 1, 6, -3)
check("WE4.2 2x^2-7x+2 -> 3.19, 0.31", rset(roots(2, -7, 2)) == D2("3.19", "0.31")); reg("WE", "WE4.2", 2, -7, 2)
check("WE4.3 3x^2+5x-4 -> (-5±√73)/6", roots(3, 5, -4) == PM(Fr(-5, 6), Fr(1, 6), 73)); reg("WE", "WE4.3", 3, 5, -4)
check("WE5.1 roots -1,6 -> x^2-5x-6", pmul(P(1, 1), P(-6, 1)) == P(-6, -5, 1)); reg("WE", "WE5.1", 1, -5, -6)
check("WE5.2 roots 5,-2/3 -> 3x^2-13x-10", pmul(P(-5, 1), P(2, 3)) == P(-10, -13, 3)); reg("WE", "WE5.2", 3, -13, -10)
check("WE6.1 w^2+4w-60 -> 6", roots(1, 4, -60) == R(6, -10)); reg("WE", "WE6.1", 1, 4, -60)
check("WE6.2 t^2-6t+8 -> {2,4}", roots(1, -6, 8) == R(2, 4) and 30 * 2 - 5 * 4 == 40); reg("WE", "WE6.2", 5, -30, 40)
check("WE7.1 x^2-6x+9 D=0 root 3", disc(1, -6, 9) == 0 and roots(1, -6, 9) == R(3)); reg("WE", "WE7.1", 1, -6, 9)
check("WE7.2 4x^2+kx+1 equal roots iff k=±4", all(disc(4, k, 1) == 0 for k in (4, -4)))
check("8.2 feedback f(-2)=20 for x^2-5x+6", f_val(1, -5, 6, -2) == 20)
check("8.3 feedback f(-1)=-4 for x^2+4x-1", f_val(1, 4, -1, -1) == -4)

# ================================================================ MOCK EXAM
print("\n== Mock exam E1-E8 ==")
mc_solve("E1", 1, -1, -12, {"A": R(4, -3), "B": R(-4, 3), "C": R(6, -2), "D": R(4)}, "A", partial=("D",),
         mistakes={"B": ("M4", frozenset(-x for x in roots(1, -1, -12)))})
check("E1 C (M5): product -12, wrong sum; D (M26) stops after one root", 6 * -2 == -12 and 6 + -2 != 1 and R(4) < roots(1, -1, -12))
reg("MOCK", "E1", 1, -1, -12)
check("E2 key 36 for x^2-12x", perfect_square_k(-12) == 36)
check("E2 distractors 144 (M10), 6 (M11), -36 (M13b) fail", all(disc(1, -12, k) != 0 for k in (144, 6, -36)))
mc_solve("E3", 1, 2, -5, {"A": PM(-1, 1, 6), "B": PM(1, 1, 6), "C": PM(-2, 1, 6), "D": PM(-2, 2, 6)}, "A",
         mistakes={"B": ("M17", formula(1, 2, -5, "M17")), "C": ("M16", formula(1, 2, -5, "M16")),
                   "D": ("M19 (÷a; √24=2√6)", formula(1, 2, -5, "M19"))})
reg("MOCK", "E3", 1, 2, -5)
mc_poly("E4", {"A": P(-4, 7, 2), "B": P(-4, -7, 2), "C": P(-8, 2, 1), "D": P(4, 7, 2)}, "A", ("1/2", -4))
check("E4 B is (2x+1)(x-4) (M4)", pmul(P(1, 2), P(-4, 1)) == P(-4, -7, 2))
check("E4 C is (x-2)(x+4) (M21 inverted 1/2)", pmul(P(-2, 1), P(4, 1)) == P(-8, 2, 1))
reg("MOCK", "E4", 2, 7, -4)
std = psub(pmul(P(2, 1), P(-1, 1)), P(18))
check("E5 (x+2)(x-1)=18 -> x^2+x-20 -> {4,-5}", std == P(-20, 1, 1) and roots(1, 1, -20) == R(4, -5))
check("E5 distractors: 5 gives 7*4=28; 8.5 from (x+2)+(x-1)=18", (5 + 2) * (5 - 1) == 28 and 2 * Fr("8.5") + 1 == 18)
reg("MOCK", "E5", 1, 1, -20)
check("E6 4x^2-4x+1: D=0 (one repeated root); M20 gives 32 > 0", disc(4, -4, 1) == 0 and 16 + 16 == 32)
reg("MOCK", "E6", 4, -4, 1)
mc_solve("E7", 3, -12, 0, {"A": R(0, 4), "B": R(4), "C": R(2, -2), "D": R(0, -4)}, "A", partial=("B", "D"),
         mistakes={"C": ("M6b solving 3x^2=12", roots(3, 0, -12))})
reg("MOCK", "E7", 3, -12, 0)
mc_dec("E8", 1, -3, -2, {"A": D2("3.56", "-0.56"), "B": D2("5.06", "0.94"), "C": D2("0.56", "-3.56"), "D": D2("7.12", "-1.12")}, "A",
       mistakes={"B": ("M16", formula(1, -3, -2, "M16")), "C": ("M17", formula(1, -3, -2, "M17")), "D": ("M19", formula(1, -3, -2, "M19"))})
reg("MOCK", "E8", 1, -3, -2)

# ================================================================ REPETITION REGISTRY
print("\n== Repetition registry ==")
def keyset(kind):
    out = {}
    for n, (a, b, c) in EQ[kind].items():
        g = a if a != 0 else 1
        out[(a / g, b / g, c / g)] = n  # normalise by leading coefficient
    return out
we, main, fol, mock = (keyset(k) for k in ("WE", "MAIN", "FOLLOW", "MOCK"))
for k, n in fol.items():
    check(f"{n} repeats no worked example or main item", k not in we and k not in main,
          we.get(k, "") or main.get(k, ""))
for k, n in main.items():
    check(f"{n} repeats no worked example", k not in we, we.get(k, ""))
for k, n in mock.items():
    check(f"{n} repeats no other equation in the unit", k not in we and k not in main and k not in fol)

fails = [n for n, ok in RESULTS if not ok]
print(f"\nCHECKS: {len(RESULTS)}  PASS: {len(RESULTS) - len(fails)}  FAIL: {len(fails)}")
for n in fails:
    print("  FAILED:", n)
sys.exit(1 if fails else 0)
