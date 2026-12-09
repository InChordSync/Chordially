import { buildPack, UnitSourceSchema, validateSource } from '@chordially/content-tools';
import type { ExtensionValidator, UnitSource } from '@chordially/content-tools';
import { verifyContentBinding } from '@chordially/extension-math';
import { ItemKey, PackItem, PackItems, PackKeys } from '@chordially/contracts';
import type { ValidationResult } from './content.store';

/** Subject extensions that gate publication. A subject without one is gated by the core checks alone. */
const EXTENSION_VALIDATORS: Record<string, ExtensionValidator[]> = {
  mathematics: [(src) => verifyContentBinding(src.items)],
};

export const parseSource = (input: unknown) => UnitSourceSchema.safeParse(input);

/** Core checks plus the subject's verifier-to-content binding. Never throws. */
export function analyse(source: UnitSource): ValidationResult {
  const problems = [
    ...validateSource(source),
    ...(EXTENSION_VALIDATORS[source.unit.subject.id] ?? []).flatMap((v) => v(source)),
  ];
  return { ok: problems.length === 0, problems };
}

export interface BuiltView {
  items: PackItem[];
  keys: Map<string, ItemKey>;
}

/** The public items and the answer keys for a source that has passed validation. */
export function buildView(source: UnitSource, builtAt: Date): BuiltView {
  const pack = buildPack(source, builtAt, EXTENSION_VALIDATORS[source.unit.subject.id] ?? []);
  const file = (set: { path: string; content: string }[], name: string) =>
    JSON.parse((set.find((f) => f.path === name) as { content: string }).content);
  return {
    items: PackItems.parse(file(pack.publicFiles, 'items.json')).items,
    keys: new Map(PackKeys.parse(file(pack.keyFiles, 'keys.json')).keys.map((k) => [k.itemId, k])),
  };
}
