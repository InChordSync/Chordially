import { defineExtension } from '@chordially/extension-sdk';
import { verifyContentBinding } from './content-binding';
import type { BindableItem } from './content-binding';
import { FRACTIONS_UNIT_ID, verifyFractionsBinding } from './fractions-bank';
import { LINEAR_UNIT_ID, verifyLinearBinding } from './linear-bank';

interface UnitSource {
  unit?: { id?: string };
  items: BindableItem[];
}

/**
 * The Linear Equations and Fractions and Decimals units are bound to their own independent verifiers. Every other
 * mathematics unit is bound to the quadratic verifier, so content with no verifier of its own is refused, never passed.
 */
export function verifyMathUnit(source: UnitSource): string[] {
  if (source.unit?.id === LINEAR_UNIT_ID) return verifyLinearBinding(source.items);
  if (source.unit?.id === FRACTIONS_UNIT_ID) return verifyFractionsBinding(source.items);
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
