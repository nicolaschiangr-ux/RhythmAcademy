import type { Rational } from './types';

function assertFiniteInteger(value: number, label: string): void {
  if (!Number.isFinite(value) || !Number.isInteger(value)) {
    throw new Error(`Expected finite integer for ${label}, received ${String(value)}`);
  }
}

function normalizeZero(n: number): number {
  return n === 0 ? 0 : n;
}

function gcdBigInt(a: bigint, b: bigint): bigint {
  let x = a < 0n ? -a : a;
  let y = b < 0n ? -b : b;
  while (y !== 0n) {
    const t = x % y;
    x = y;
    y = t;
  }
  return x;
}

function rMakeBigInt(num: bigint, den: bigint): Rational {
  if (den === 0n) {
    throw new Error('Rational denominator cannot be zero');
  }
  if (num === 0n) {
    return [0, 1];
  }
  let n = num;
  let d = den;
  if (d < 0n) {
    n = -n;
    d = -d;
  }
  const g = gcdBigInt(n, d);
  n /= g;
  d /= g;

  const numOut = Number(n);
  const denOut = Number(d);
  if (!Number.isSafeInteger(numOut) || !Number.isSafeInteger(denOut)) {
    throw new Error(`Rational overflow: [${n.toString()}, ${d.toString()}] exceeds MAX_SAFE_INTEGER`);
  }
  return [normalizeZero(numOut), denOut];
}

/**
 * Greatest common divisor (Euclidean algorithm) returning a non-negative integer.
 * Returns 0 when both inputs are 0.
 */
export function gcd(a: number, b: number): number {
  assertFiniteInteger(a, 'gcd(a)');
  assertFiniteInteger(b, 'gcd(b)');
  let x = Math.abs(a);
  let y = Math.abs(b);
  while (y !== 0) {
    const t = x % y;
    x = y;
    y = t;
  }
  return normalizeZero(x);
}

/**
 * Constructs a reduced exact rational [num, den] with den > 0 and gcd(|num|, den) === 1.
 */
export function rMake(num: number, den: number = 1): Rational {
  assertFiniteInteger(num, 'numerator');
  assertFiniteInteger(den, 'denominator');
  return rMakeBigInt(BigInt(num), BigInt(den));
}

export function rAdd(a: Rational, b: Rational): Rational {
  const n = BigInt(a[0]) * BigInt(b[1]) + BigInt(b[0]) * BigInt(a[1]);
  const d = BigInt(a[1]) * BigInt(b[1]);
  return rMakeBigInt(n, d);
}

export function rSub(a: Rational, b: Rational): Rational {
  const n = BigInt(a[0]) * BigInt(b[1]) - BigInt(b[0]) * BigInt(a[1]);
  const d = BigInt(a[1]) * BigInt(b[1]);
  return rMakeBigInt(n, d);
}

export function rMul(a: Rational, b: Rational): Rational {
  const n = BigInt(a[0]) * BigInt(b[0]);
  const d = BigInt(a[1]) * BigInt(b[1]);
  return rMakeBigInt(n, d);
}

export function rDiv(a: Rational, b: Rational): Rational {
  if (b[0] === 0) {
    throw new Error('Division by zero rational');
  }
  const n = BigInt(a[0]) * BigInt(b[1]);
  const d = BigInt(a[1]) * BigInt(b[0]);
  return rMakeBigInt(n, d);
}

/**
 * Compares two rationals without floating-point conversion.
 * Returns -1 if a < b, 0 if a === b, 1 if a > b.
 */
export function rCmp(a: Rational, b: Rational): -1 | 0 | 1 {
  const lhs = BigInt(a[0]) * BigInt(b[1]);
  const rhs = BigInt(b[0]) * BigInt(a[1]);
  const sign = (a[1] < 0 ? -1 : 1) * (b[1] < 0 ? -1 : 1);
  if (lhs === rhs) return 0;
  if (sign > 0) return lhs < rhs ? -1 : 1;
  return lhs > rhs ? -1 : 1;
}

export function rEquals(a: Rational, b: Rational): boolean {
  return rCmp(a, b) === 0;
}

export function rToFloat(a: Rational): number {
  return a[0] / a[1];
}
