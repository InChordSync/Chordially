import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { EvidenceRecord, PackItems, PackManifest, PackUnit } from '../src';

const pub = join(__dirname, '../../../apps/web/public/content');
const load = (n: string) => JSON.parse(readFileSync(join(pub, `${n}.json`), 'utf8'));

/**
 * Stimulus (a shared passage, diagram or data set shown with several items) is designed only in R0 and built in R3.
 * These tests show that today's contracts do not preclude it (SAD 12.12.6; NP-S2 and NP-S5).
 */
describe('non-preclusion: Stimulus (designed only)', () => {
  const stimuli = [{ id: 'S1', version: 1, kind: 'passage', html: '<p>A passage</p>' }];

  it('NP-S2: an older client still reads a pack that carries an unknown top-level "stimuli" section', () => {
    const unit = { ...load('unit'), stimuli };
    const items = { ...load('items'), stimuli };
    const manifest = { ...load('manifest'), stimuli };
    expect(PackUnit.parse(unit).id).toBe(load('unit').id);
    expect(PackItems.parse(items).items).toHaveLength(load('items').items.length);
    expect(PackManifest.parse(manifest).packId).toBe(load('manifest').packId);
  });

  it('NP-S2: an item may carry an unknown stimulus reference without breaking older readers', () => {
    const items = load('items');
    items.items[0] = { ...items.items[0], stimulusId: 'S1', stimulusVersion: 1 };
    expect(PackItems.parse(items).items[0]?.id).toBe(load('items').items[0].id);
  });

  it('NP-S5: the evidence record can gain a nullable stimulusVersionId, and every existing record still parses', () => {
    const extended = EvidenceRecord.extend({
      stimulusVersionId: z.string().uuid().nullable().optional(),
    });
    const now = new Date().toISOString();
    const old = {
      evidenceId: '0195f3a0-7b1c-7000-8000-000000000001',
      deviceId: '0195f3a0-7b1c-7000-8000-0000000000aa',
      deviceSeq: 0,
      itemId: 'Q1.1',
      packVersion: '1',
      mode: 'practise',
      response: 'a',
      presentedAt: now,
      answeredAt: now,
      activeMs: 1000,
      assisted: false,
      guessed: false,
    };
    expect(extended.safeParse(old).success).toBe(true);
    expect(extended.safeParse({ ...old, stimulusVersionId: null }).success).toBe(true);
    expect(
      extended.safeParse({ ...old, stimulusVersionId: '0195f3a0-7b1c-7000-8000-0000000000bb' })
        .success,
    ).toBe(true);
    // The current strict schema still refuses the field, so nothing can send it until the contract is deliberately widened.
    expect(EvidenceRecord.safeParse({ ...old, stimulusVersionId: null }).success).toBe(false);
  });
});
