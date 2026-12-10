import type { EligibilityStatus, EvidenceRecord, TrustLevel } from '@chordially/contracts';

/**
 * Server verification of one evidence record (SAD §14.11.2 to §14.11.4).
 *
 * The device reports what happened; only the server decides what counts, and it never claims to know
 * more than it can observe. Client claims can only lower eligibility. Nothing here raises trust.
 * P and L are descriptive and treated identically by the mastery rules.
 */

export const RULES_VERSION = 'evidence-rules-1';

export interface VerificationSettings {
  /** W: separates level P from level L. Descriptive only (SD-15, default 10 minutes). */
  receiptWindowMs: number;
  /** Clock-skew threshold and tolerance for plausibility bounds (SD-15). */
  skewThresholdMs: number;
  /** Minimum plausible active time for a response (SD-15). */
  activeFloorMs: number;
}

export const DEFAULT_SETTINGS: VerificationSettings = {
  receiptWindowMs: 10 * 60_000,
  skewThresholdMs: 5 * 60_000,
  activeFloorMs: 300,
};

export interface VerifyInput {
  record: EvidenceRecord;
  receivedAt: Date;
  /** Publication time of the release containing the item version (server-observed lower bound). */
  itemPublishedAt: Date;
  itemWithdrawn: boolean;
  /** When the device credential was registered (server-observed lower bound). */
  deviceRegisteredAt: Date;
  /** Set when this profile is sending records faster than the anomaly threshold. */
  volumeAnomaly: boolean;
  /** Set when the answered item version differs from the live release's. The response is not about today's item. */
  supersededItem?: boolean;
}

export interface Verification {
  rulesVersion: string;
  trustLevel: TrustLevel;
  status: EligibilityStatus;
  reasons: string[];
  lowerBound: Date;
  upperBound: Date;
  /** Client-claimed answer time, adjusted by the measured clock offset. Still client-asserted. */
  adjustedAnsweredAt: Date;
}

export function verifyEvidence(
  input: VerifyInput,
  settings: VerificationSettings = DEFAULT_SETTINGS,
): Verification {
  const { record, receivedAt } = input;
  const received = receivedAt.getTime();
  const claimedAnswered = new Date(record.answeredAt).getTime();
  const claimedPresented = new Date(record.presentedAt).getTime();

  // Offset is applied only when the device clock is clearly off. The original claim is always kept.
  const offset = record.deviceNow ? received - new Date(record.deviceNow).getTime() : 0;
  const shift = Math.abs(offset) > settings.skewThresholdMs ? offset : 0;
  const answered = claimedAnswered + shift;
  const presented = claimedPresented + shift;

  const lowerBound = new Date(
    Math.max(input.itemPublishedAt.getTime(), input.deviceRegisteredAt.getTime()),
  );
  const upperBound = receivedAt;
  const tolerance = settings.skewThresholdMs;

  const reasons: string[] = [];
  // A claimed answer time outside the server-known bounds is impossible, not merely unproven.
  if (answered > upperBound.getTime() + tolerance || answered < lowerBound.getTime() - tolerance)
    reasons.push('out_of_bounds');
  if (
    presented > answered ||
    record.activeMs > answered - presented + 1000 ||
    record.activeMs < settings.activeFloorMs
  ) {
    reasons.push('implausible_timing');
  }
  if (input.itemWithdrawn) reasons.push('withdrawn');
  if (record.assisted) reasons.push('assisted');
  if (record.guessed) reasons.push('guessed');
  if (record.mode === 'learn') reasons.push('not_mastery_evidence');
  if (input.supersededItem) reasons.push('superseded_item');
  if (input.volumeAnomaly) reasons.push('held_anomaly');

  const held = reasons.includes('held_anomaly');
  const status: EligibilityStatus = reasons.length === 0 ? 'eligible' : held ? 'held' : 'excluded';
  const trustLevel: TrustLevel =
    status !== 'eligible' ? 'X' : received - answered <= settings.receiptWindowMs ? 'P' : 'L';
  return {
    rulesVersion: RULES_VERSION,
    trustLevel,
    status,
    reasons,
    lowerBound,
    upperBound,
    adjustedAnsweredAt: new Date(answered),
  };
}

/** Reasons that only restrict credit but still let the record count as a (failed) learning event. */
export const RESTRICTIVE_ONLY = new Set(['assisted', 'guessed']);
