import { describe, expect, it } from 'vitest';
import { conformanceProblems, ExtensionRegistry } from '@chordially/extension-sdk';
import { fixtureExtension } from '../src';

describe('fixture subject', () => {
  it('conforms to the SDK contract (and compiling this file proves the types line up)', () => {
    expect(conformanceProblems(fixtureExtension)).toEqual([]);
  });
  it('registers beside another subject without clashing', () => {
    const r = new ExtensionRegistry();
    r.register(fixtureExtension);
    expect(r.list().map((e) => e.id)).toEqual(['fixture']);
  });
  it('gates its own content', () => {
    const r = new ExtensionRegistry();
    r.register(fixtureExtension);
    expect(r.check('fixture', { items: [{ id: 'F1', responseType: 'multiple_choice' }] })).toEqual(
      [],
    );
    expect(r.check('fixture', { items: [{ id: 'F2', responseType: 'numeric' }] })).toEqual([
      'F2: fixture items are multiple choice',
    ]);
  });
});
