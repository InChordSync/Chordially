import { defineExtension } from '@chordially/extension-sdk';
import { verifyContentBinding } from './content-binding';
import type { BindableItem } from './content-binding';
import { LINEAR_UNIT_ID, verifyLinearBinding } from './linear-bank';

interface UnitSource {
  unit?: { id?: string };
  items: BindableItem[];
}

/**
 * The Linear Equations unit is bound to its own independent verifier. Every other mathematics unit is bound to the
 * quadratic verifier, as before, so content that has no verifier of its own is still refused, never passed.
 */
export function verifyMathUnit(source: UnitSource): string[] {
  if (source.unit?.id === LINEAR_UNIT_ID) return verifyLinearBinding(source.items);
  return verifyContentBinding(source.items);
}

export const mathExtension = defineExtension({
  id: 'mathematics',
  version: '0.1.0',
  itemTypes: [
    { id: 'math.numeric@1', responseType: 'numeric', marking: 'O' },
    { id: 'math.mc_single@1', responseType: 'multiple_choice', marking: 'O' },
  ],
  contentChecks: [(source) => verifyMathUnit(source as UnitSource)],
});
