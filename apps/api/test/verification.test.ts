import { describe, expect, it } from 'vitest';
import type { EvidenceRecord } from '@chordially/contracts';
import { DEFAULT_SETTINGS, verifyEvidence } from '../src/evidence/verification';
import type { VerifyInput } from '../src/evidence/verification';

const MIN = 60_000;
const received = new Date('2026-12-09T12:00:00.000Z');
const at = (msFromReceipt: number) => new Date(received.getTime() + msFromReceipt).toISOString();

const input = (
  over: Partial<EvidenceRecord> = {},
  rest: Partial<VerifyInput> = {},
): VerifyInput => ({
  record: {
    evidenceId: '0195f3a0-7b1c-7000-8000-000000000001',
    deviceId: '0195f3a0-7b1c-7000-8000-0000000000aa',
    deviceSeq: 0,
    itemId: 'Q1.1',
    packVersion: '1',
    mode: 'practise',
    response: 'a',
    presentedAt: at(-2 * MIN),
    answeredAt: at(-MIN),
    activeMs: 30_000,
    assisted: false,
    guessed: false,
    ...over,
  },
  receivedAt: received,
  itemPublishedAt: new Date(received.getTime() - 24 * 60 * MIN),
  itemWithdrawn: false,
  deviceRegisteredAt: new Date(received.getTime() - 24 * 60 * MIN),
  volumeAnomaly: false,
  ...rest,
});

describe('trust levels (SAD 14.11.2)', () => {
  it('P: eligible and received within W of the claimed answer time', () => {
    expect(verifyEvidence(input())).toMatchObject({
      trustLevel: 'P',
      status: 'eligible',
      reasons: [],
    });
  });
  it('L: eligible but received more than W after the claimed answer time, under the same rules', () => {
    const v = verifyEvidence(
      input({ presentedAt: at(-3 * 60 * MIN), answeredAt: at(-2 * 60 * MIN) }),
    );
    expect(v).toMatchObject({ trustLevel: 'L', status: 'eligible', reasons: [] });
  });
  it('W is a boundary: exactly W is P, one millisecond later is L', () => {
    const w = DEFAULT_SETTINGS.receiptWindowMs;
    expect(
      verifyEvidence(input({ presentedAt: at(-w - 30_000), answeredAt: at(-w) })).trustLevel,
    ).toBe('P');
    expect(
      verifyEvidence(input({ presentedAt: at(-w - 30_001), answeredAt: at(-w - 1) })).trustLevel,
    ).toBe('L');
  });
  it('X: client assertions can only lower trust', () => {
    expect(verifyEvidence(input({ assisted: true }))).toMatchObject({
      trustLevel: 'X',
      status: 'excluded',
      reasons: ['assisted'],
    });
    expect(verifyEvidence(input({ guessed: true }))).toMatchObject({
      trustLevel: 'X',
      reasons: ['guessed'],
    });
    expect(verifyEvidence(input({ mode: 'learn' }))).toMatchObject({
      trustLevel: 'X',
      reasons: ['not_mastery_evidence'],
    });
  });
});

describe('time bounds and plausibility', () => {
  it('excludes an answer claimed after receipt (the upper bound)', () => {
    expect(
      verifyEvidence(input({ presentedAt: at(10 * MIN), answeredAt: at(11 * MIN) })).reasons,
    ).toContain('out_of_bounds');
  });
  it('excludes an answer claimed before the release existed or the device was registered (lower bounds)', () => {
    const early = new Date(received.getTime() - 3 * 24 * 60 * MIN).toISOString();
    expect(verifyEvidence(input({ presentedAt: early, answeredAt: early })).reasons).toContain(
      'out_of_bounds',
    );
  });
  it('uses the later of the two lower bounds', () => {
    const v = verifyEvidence(
      input(
        {},
        {
          itemPublishedAt: new Date(received.getTime() - 5 * MIN),
          deviceRegisteredAt: new Date(received.getTime() - 100 * MIN),
        },
      ),
    );
    expect(v.lowerBound.getTime()).toBe(received.getTime() - 5 * MIN);
  });
  it('flags presentedAt after answeredAt, activeMs longer than the interval, and activeMs below the floor', () => {
    expect(
      verifyEvidence(input({ presentedAt: at(-MIN + 1000), answeredAt: at(-MIN) })).reasons,
    ).toContain('implausible_timing');
    expect(verifyEvidence(input({ activeMs: 5 * MIN })).reasons).toContain('implausible_timing');
    expect(verifyEvidence(input({ activeMs: 10 })).reasons).toContain('implausible_timing');
  });
  it('adjusts a claimed time by the measured clock offset when the device clock is badly off, and keeps the original', () => {
    // Device clock is 2 hours behind: it thinks "now" is 10:00 while the server says 12:00.
    const claimed = new Date(received.getTime() - 2 * 60 * MIN - MIN).toISOString();
    const v = verifyEvidence(
      input({
        presentedAt: new Date(received.getTime() - 2 * 60 * MIN - 2 * MIN).toISOString(),
        answeredAt: claimed,
        deviceNow: new Date(received.getTime() - 120 * MIN).toISOString(),
      }),
    );
    expect(v.adjustedAnsweredAt.getTime()).toBe(received.getTime() - MIN);
    expect(v).toMatchObject({ trustLevel: 'P', status: 'eligible' });
  });
  it('does not adjust for small skew', () => {
    const v = verifyEvidence(
      input({ deviceNow: new Date(received.getTime() - 2 * MIN).toISOString() }),
    );
    expect(v.adjustedAnsweredAt.toISOString()).toBe(at(-MIN));
  });
});

describe('content state and anomalies', () => {
  it('excludes evidence on withdrawn content', () => {
    expect(verifyEvidence(input({}, { itemWithdrawn: true }))).toMatchObject({
      status: 'excluded',
      reasons: ['withdrawn'],
    });
  });
  it('holds, rather than excludes, a volume anomaly for review', () => {
    expect(verifyEvidence(input({}, { volumeAnomaly: true }))).toMatchObject({
      trustLevel: 'X',
      status: 'held',
      reasons: ['held_anomaly'],
    });
  });
  it('lists every reason, not only the first', () => {
    const v = verifyEvidence(input({ assisted: true, guessed: true, activeMs: 1 }));
    expect(v.reasons).toEqual(['implausible_timing', 'assisted', 'guessed']);
  });
  it('is deterministic: the same input gives the same decision', () => {
    expect(verifyEvidence(input())).toEqual(verifyEvidence(input()));
  });
});
