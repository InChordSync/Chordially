/**
 * USDC amounts as exact integers of Stellar's smallest unit (7 decimal places). Money is never held or compared as a
 * floating-point number.
 */
const SCALE = 10_000_000n;
export const MAX_PRICE_UNITS = 10_000n * SCALE;
const AMOUNT = /^(\d{1,9})(?:\.(\d{1,7}))?$/;

/** The amount in stroops, or null when the text is not a plain non-negative decimal with at most 7 places. */
export function toUnits(amount: string): bigint | null {
  const m = AMOUNT.exec(amount);
  if (!m) return null;
  return BigInt(m[1] as string) * SCALE + BigInt((m[2] ?? '').padEnd(7, '0'));
}

/** The shortest exact decimal form: "2.5", "10". */
export function formatUnits(units: bigint): string {
  const fraction = (units % SCALE).toString().padStart(7, '0').replace(/0+$/, '');
  return `${units / SCALE}${fraction ? `.${fraction}` : ''}`;
}

/** A price staff may set: positive and not above the ceiling. Returns its canonical form, or null. */
export function canonicalPrice(input: string): string | null {
  const units = toUnits(input.trim());
  return units === null || units <= 0n || units > MAX_PRICE_UNITS ? null : formatUnits(units);
}
