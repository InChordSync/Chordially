import type { MasteryState, ProgressResponse } from '@chordially/contracts';
import type { LocalProgress } from './progress';
import type { LocalEvidence } from './db';
import type { LoadedPack } from './pack';

/**
 * One objective as the learner sees it, the same on every screen. Mastery is never computed here: the state comes
 * from the server's evaluation of verified evidence, or, until the device has synced, from the on-device run of the
 * same mastery engine, and the source is always said.
 */
export interface ObjectiveView {
  objectiveId: string;
  state: MasteryState;
  reason: string;
  /** Verified: the server's evaluation. Device: calculated on this device, provisional until it syncs. */
  source: 'verified' | 'device';
  qualifyingAttempts: number;
  windowSize: number;
  correctInWindow: number;
  /** True when there is not enough counted evidence to say anything firm about the objective. */
  insufficient: boolean;
  /** Answers on this device for the objective that the server has not yet seen. */
  pendingAnswers: number;
  persistentMisconceptions: string[];
  provisionalUpgrade: boolean;
}

export function objectiveViews(
  pack: LoadedPack,
  server: ProgressResponse | undefined,
  local: LocalProgress,
  evidence: LocalEvidence[],
): Map<string, ObjectiveView> {
  const serverBy = new Map(server?.objectives.map((o) => [o.objectiveId, o]));
  const pending = new Map<string, number>();
  for (const e of evidence) {
    if (e.synced !== 0 || e.mode === 'learn') continue;
    const o = pack.items.get(e.itemId)?.objectiveId;
    if (o) pending.set(o, (pending.get(o) ?? 0) + 1);
  }
  const out = new Map<string, ObjectiveView>();
  for (const o of pack.unit.objectives) {
    const s = serverBy.get(o.id);
    const l = local.get(o.id);
    const src = s ?? l;
    const state = (src?.state ?? 'not_started') as MasteryState;
    const qualifying = src?.qualifyingAttempts ?? 0;
    const windowSize = src?.windowSize ?? 0;
    out.set(o.id, {
      objectiveId: o.id,
      state,
      reason: src?.reason ?? 'No answers counted yet.',
      source: s ? 'verified' : 'device',
      qualifyingAttempts: qualifying,
      windowSize,
      correctInWindow: src?.correctInWindow ?? 0,
      // Not started, or still "learning": fewer counted correct answers than Practising needs.
      insufficient: state === 'not_started' || state === 'learning',
      pendingAnswers: pending.get(o.id) ?? 0,
      persistentMisconceptions: src?.persistentMisconceptions ?? [],
      provisionalUpgrade: src?.provisionalUpgrade ?? false,
    });
  }
  return out;
}

export const isFirm = (v: ObjectiveView) => v.state === 'mastered' || v.state === 'secure';

/** The one-line way to say where an objective stands, with its source, for lists. */
export function standingText(v: ObjectiveView): string {
  const base = v.insufficient ? 'Not enough answers yet to say. ' : '';
  const src =
    v.source === 'verified'
      ? ''
      : ' Calculated on this device; it is confirmed when your answers sync.';
  return `${base}${v.reason}${src}`.trim();
}
