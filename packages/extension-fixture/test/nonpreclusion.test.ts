import { describe, expect, it } from 'vitest';
import { ExtensionRegistry } from '@chordially/extension-sdk';
import { fixtureExtension } from '../src';

/**
 * NP-S4 (SAD 12.12.6): the assembler's contract accepts an ordered group of items as one unit.
 * R0 has no assembler, so this pins the contract shape: a group is an ordered id list that a non-maths subject can
 * fill, and ordering survives selection. It is a contract test, not a test of production code (see capabilities).
 */
interface ItemGroup {
  id: string;
  itemIds: readonly string[];
  shuffleAllowed: boolean;
}
const select = (pool: readonly string[], groups: readonly ItemGroup[], want: readonly string[]) =>
  want.flatMap(
    (id) => groups.find((g) => g.id === id)?.itemIds.filter((i) => pool.includes(i)) ?? [],
  );

describe('non-preclusion: ordered item group as one unit', () => {
  it('NP-S4: the fixture subject registers and its items can be grouped in a fixed order', () => {
    const registry = new ExtensionRegistry();
    registry.register(fixtureExtension);
    expect(registry.get('fixture')?.itemTypes[0]?.id).toBe('fixture.echo@1');
    const group: ItemGroup = { id: 'G1', itemIds: ['i3', 'i1', 'i2'], shuffleAllowed: false };
    expect(select(['i1', 'i2', 'i3', 'i4'], [group], ['G1'])).toEqual(['i3', 'i1', 'i2']);
  });
});
