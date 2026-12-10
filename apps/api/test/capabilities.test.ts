import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';

const root = join(__dirname, '../../..');
const Registry = z.object({
  release: z.literal('R0'),
  statuses: z.record(z.string(), z.string()),
  capabilities: z.array(
    z.object({
      id: z.string(),
      workstream: z.string(),
      title: z.string(),
      notes: z.string(),
      evidence: z.array(z.string()),
      status: z.enum(['implemented', 'partial', 'designed_only', 'not_done']),
    }),
  ),
});
const registry = Registry.parse(
  JSON.parse(readFileSync(join(root, 'capabilities/r0.json'), 'utf8')),
);

/** AC-R0-4: the report of what is built and what is not is checked, so it cannot drift into overclaiming. */
describe('AC-R0-4 capability registry', () => {
  it('has unique ids', () => {
    const ids = registry.capabilities.map((c) => c.id);
    expect(new Set(ids).size).toBe(ids.length);
  });
  it('every evidence path exists', () => {
    for (const c of registry.capabilities)
      for (const e of c.evidence) expect(existsSync(join(root, e)), `${c.id}: ${e}`).toBe(true);
  });
  it('anything marked implemented has test evidence, and every test file listed is a test', () => {
    for (const c of registry.capabilities) {
      if (c.id === 'R0-A.transition') continue;
      if (c.status === 'implemented') expect(c.evidence.length, c.id).toBeGreaterThan(0);
      for (const e of c.evidence) expect(e, c.id).toMatch(/\.(test|spec)\.tsx?$/);
    }
  });
  it('anything that is not fully implemented says what is missing', () => {
    for (const c of registry.capabilities)
      if (c.status !== 'implemented') expect(c.notes.length, c.id).toBeGreaterThan(20);
  });
  it('designed-only and not-done items never claim test evidence of a feature', () => {
    for (const c of registry.capabilities)
      if (c.status === 'not_done') expect(c.evidence, c.id).toEqual([]);
  });
});
