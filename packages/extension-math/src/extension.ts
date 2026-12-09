import { defineExtension } from '@chordially/extension-sdk';
import { verifyContentBinding } from './content-binding';
import type { BindableItem } from './content-binding';

/** The mathematics subject extension: a numeric item type and the verifier-to-content binding that gates publication. */
export const mathExtension = defineExtension({
  id: 'mathematics',
  version: '0.1.0',
  itemTypes: [
    { id: 'math.numeric@1', responseType: 'numeric', marking: 'O' },
    { id: 'math.mc_single@1', responseType: 'multiple_choice', marking: 'O' },
  ],
  contentChecks: [(source) => verifyContentBinding((source as { items: BindableItem[] }).items)],
});
