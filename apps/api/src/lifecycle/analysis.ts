import type { z } from 'zod';
import type { ReviewStatus as ReviewStatusSchema } from '@chordially/contracts';
type ReviewStatus = z.infer<typeof ReviewStatusSchema>;
import {
  buildPack,
  readinessProblems,
  UnitSourceSchema,
  validateSource,
} from '@chordially/content-tools';
import type { ExtensionValidator, UnitSource } from '@chordially/content-tools';
import { mathExtension } from '@chordially/extension-math';
import { ExtensionRegistry } from '@chordially/extension-sdk';
import { ItemKey, PackItem, PackItems, PackKeys } from '@chordially/contracts';
import type { ValidationResult } from './content.store';

/** The extensions this deployment runs. A subject without one is gated by the core checks alone. */
export const extensions = new ExtensionRegistry();
extensions.register(mathExtension);
const validatorsFor = (subjectId: string): ExtensionValidator[] =>
  extensions.get(subjectId) ? [(src) => extensions.check(subjectId, src)] : [];

export const parseSource = (input: unknown) => UnitSourceSchema.safeParse(input);

/** Core checks plus the subject's verifier-to-content binding. Never throws. */
export function analyse(source: UnitSource): ValidationResult {
  const problems = [
    ...validateSource(source),
    ...validatorsFor(source.unit.subject.id).flatMap((v) => v(source)),
  ];
  return { ok: problems.length === 0, problems };
}

/** What keeps a source from being approved for learners. Never throws; an unreadable source is not ready. */
export function readiness(source: unknown): string[] {
  try {
    return readinessProblems(source as UnitSource);
  } catch {
    return ['source_unreadable'];
  }
}

/** The full pack for a validated source, as built for a release. Deterministic for a given source and time. */
export const buildReleasePack = (source: unknown, builtAt: Date, status?: ReviewStatus) =>
  buildPack(
    status ? withStatus(source as UnitSource, status) : (source as UnitSource),
    builtAt,
    validatorsFor((source as UnitSource).unit.subject.id),
  );

/**
 * Review statuses are owned by the lifecycle, never by the author. This returns the source with the unit and every
 * item carrying `status`, leaving everything else untouched.
 */
export function withStatus(source: UnitSource, status: ReviewStatus): UnitSource {
  return {
    ...source,
    unit: { ...source.unit, status },
    items: source.items.map((i) => ({ ...i, status })),
  };
}

export interface BuiltView {
  items: PackItem[];
  keys: Map<string, ItemKey>;
}

/** The public items and the answer keys for a source that has passed validation. */
export function buildView(source: UnitSource, builtAt: Date): BuiltView {
  const pack = buildPack(source, builtAt, validatorsFor(source.unit.subject.id));
  const file = (set: { path: string; content: string }[], name: string) =>
    JSON.parse((set.find((f) => f.path === name) as { content: string }).content);
  return {
    items: PackItems.parse(file(pack.publicFiles, 'items.json')).items,
    keys: new Map(PackKeys.parse(file(pack.keyFiles, 'keys.json')).keys.map((k) => [k.itemId, k])),
  };
}
