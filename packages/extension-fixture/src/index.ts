import { defineExtension } from '@chordially/extension-sdk';

/**
 * A deliberately tiny, non-mathematical subject. Its job is to prove the SDK contract can be implemented by a subject
 * the core knows nothing about: if the core ever depends on mathematics, this stops compiling or registering.
 */
export const fixtureExtension = defineExtension({
  id: 'fixture',
  version: '0.1.0',
  itemTypes: [{ id: 'fixture.echo@1', responseType: 'multiple_choice', marking: 'O' }],
  contentChecks: [
    (source) => {
      const items = (source as { items?: { id: string; responseType: string }[] }).items ?? [];
      return items
        .filter((i) => i.responseType !== 'multiple_choice')
        .map((i) => `${i.id}: fixture items are multiple choice`);
    },
  ],
});
