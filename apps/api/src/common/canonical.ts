import { createHash } from 'node:crypto';

/** Canonical JSON (sorted keys), so the same value always serialises, and so hashes, the same way. */
export const canonical = (v: unknown): string =>
  Array.isArray(v)
    ? `[${v.map(canonical).join(',')}]`
    : v && typeof v === 'object'
      ? `{${Object.keys(v as object)
          .sort()
          .map((k) => `${JSON.stringify(k)}:${canonical((v as Record<string, unknown>)[k])}`)
          .join(',')}}`
      : JSON.stringify(v);

export const sha256Hex = (s: string) => createHash('sha256').update(s).digest('hex');
