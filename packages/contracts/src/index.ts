import { z } from 'zod';

/** Shared, versioned contracts between the content pipeline, the API and the web app. */

export const Id = z
  .string()
  .min(1)
  .max(64)
  .regex(/^[A-Za-z0-9._-]+$/, 'identifiers use letters, digits, dot, underscore or dash');

export const Difficulty = z.enum(['easy', 'intermediate', 'challenging']);
export type Difficulty = z.infer<typeof Difficulty>;
export const DIFFICULTY_RANK: Record<Difficulty, number> = {
  easy: 1,
  intermediate: 2,
  challenging: 3,
};

export const ResponseType = z.enum(['multiple_choice', 'numeric']);
export type ResponseType = z.infer<typeof ResponseType>;
export const ExperienceMode = z.enum(['learn', 'practise', 'exam']);
export type ExperienceMode = z.infer<typeof ExperienceMode>;
export const ItemKind = z.enum(['procedural', 'conceptual', 'application']);
export const ItemBank = z.enum(['main', 'mock']);
export const ReviewStatus = z.enum(['draft', 'in_review', 'approved']);

// ---------------------------------------------------------------- content pack (built output)

export const PackObjective = z.object({
  id: Id,
  title: z.string(),
  titleHtml: z.string(),
  evidenceTier: z.string(),
  extension: z.boolean(),
  /** Derived from the main-bank items: the hardest difficulty available for the objective. */
  highestDifficulty: Difficulty,
  itemIds: z.array(Id),
});
export type PackObjective = z.infer<typeof PackObjective>;

export const PackLesson = z.object({
  id: Id,
  objectiveId: Id,
  title: z.string(),
  sections: z.array(z.object({ title: z.string(), html: z.string() })),
  workedExamples: z.array(
    z.object({ id: Id, faded: z.boolean(), promptHtml: z.string(), answeredHtml: z.string() }),
  ),
  checkItemIds: z.array(Id),
  watchOutFor: z.array(z.object({ id: Id, label: z.string() })),
});
export type PackLesson = z.infer<typeof PackLesson>;

export const PackExamSet = z.object({
  id: Id,
  title: z.string(),
  durationMinutes: z.number().int().positive(),
  itemIds: z.array(Id).min(1),
});

export const PackUnit = z.object({
  id: Id,
  subject: z.object({ id: Id, name: z.string() }),
  title: z.string(),
  locale: z.string(),
  status: ReviewStatus,
  statusNote: z.string(),
  packVersion: z.string(),
  objectives: z.array(PackObjective).min(1),
  lessons: z.array(PackLesson),
  examSets: z.array(PackExamSet),
  misconceptions: z.array(z.object({ id: Id, label: z.string() })),
});
export type PackUnit = z.infer<typeof PackUnit>;

export const PackItem = z.object({
  id: Id,
  objectiveId: Id,
  difficulty: Difficulty,
  kind: ItemKind,
  bank: ItemBank,
  responseType: ResponseType,
  stemHtml: z.string(),
  choices: z.array(z.object({ id: Id, html: z.string() })).optional(),
  targetsMisconceptions: z.array(Id),
  status: ReviewStatus,
});
export type PackItem = z.infer<typeof PackItem>;
export const PackItems = z.object({ items: z.array(PackItem) });

const FollowUp = z.object({ stemHtml: z.string(), answerHtml: z.string() }).nullable();
const NumericTarget = z.object({ value: z.number().finite(), tolerance: z.number().nonnegative() });

/** Answer keys live in their own pack file, so payload and key can be distributed separately. */
export const ItemKey = z.discriminatedUnion('responseType', [
  z.object({
    itemId: Id,
    responseType: z.literal('multiple_choice'),
    correctChoiceId: Id,
    choices: z.record(z.object({ whyHtml: z.string().nullable(), misconceptionId: Id.nullable() })),
    solutionHtml: z.string().nullable(),
    followUp: FollowUp,
  }),
  z.object({
    itemId: Id,
    responseType: z.literal('numeric'),
    accepted: z.array(NumericTarget).min(1),
    commonWrong: z.array(NumericTarget.extend({ misconceptionId: Id })),
    solutionHtml: z.string().nullable(),
    followUp: FollowUp,
  }),
]);
export type ItemKey = z.infer<typeof ItemKey>;
export const PackKeys = z.object({ keys: z.array(ItemKey) });

export const PackManifest = z.object({
  packId: Id,
  unitId: Id,
  subjectId: Id,
  packVersion: z.string(),
  schemaVersion: z.literal(1),
  builtAt: z.string().datetime(),
  status: ReviewStatus,
  files: z.array(
    z.object({ path: z.string(), sha256: z.string().length(64), bytes: z.number().int() }),
  ),
  /** SHA-256 over the sorted "path:sha256" lines. Signing is added before general availability. */
  contentHash: z.string().length(64),
  /**
   * Present on manifests served from a release (SAD 12.7, 16.13): the sequence is the release's own, never an
   * independent value, and a device must not accept a lower one than it last saw.
   */
  release: z
    .object({
      id: z.string().uuid(),
      sequence: z.number().int().min(1),
      environment: z.enum(['staging', 'production']),
    })
    .optional(),
});
export type PackManifest = z.infer<typeof PackManifest>;

// ---------------------------------------------------------------- evidence

export const MAX_EVIDENCE_BATCH = 200;

/**
 * One evidence record as the device reports it (SAD §14.11.1). Every field here is a client-asserted
 * fact. The schema is strict: server-observed facts, server-derived facts and server decisions
 * (receivedAt, ingestSeq, trust level, eligibility, objective links) are rejected if a client sends them.
 */
export const EvidenceRecord = z
  .object({
    evidenceId: z.string().uuid(),
    deviceId: z.string().uuid(),
    deviceSeq: z.number().int().nonnegative(),
    itemId: Id,
    packVersion: z.string().max(64),
    /**
     * The release the learner's pack came from (the manifest's `release.id`). The server marks against exactly this
     * release, and only when it is one it may serve; it never picks a different release's answer key. Absent only from
     * clients that predate it, whose records are marked against the live release as before.
     */
    releaseId: z.string().uuid().optional(),
    mode: ExperienceMode,
    /** The learner's response: a choice id, or the text typed for a numeric item. */
    response: z.string().max(100),
    presentedAt: z.string().datetime({ offset: true }),
    /** Client-claimed time. Never used to establish order, spacing or history. */
    answeredAt: z.string().datetime({ offset: true }),
    activeMs: z.number().int().nonnegative().max(86_400_000),
    /** The device's own clock at upload, used only to measure clock skew. */
    deviceNow: z.string().datetime({ offset: true }).optional(),
    /** Restrictive only: a client can lower eligibility, never raise it. */
    assisted: z.boolean(),
    guessed: z.boolean(),
    /** Informational: the server always re-marks. A mismatch is a metric, never a decision. */
    clientMark: z.boolean().optional(),
    /** Informational consistency check against the item's own objective links. */
    objectiveIds: z.array(Id).max(8).optional(),
  })
  .strict();
export type EvidenceRecord = z.infer<typeof EvidenceRecord>;

/** The batch envelope. Records are validated one by one so a single bad record cannot sink the batch. */
export const IngestRequest = z.object({
  records: z.array(z.unknown()).min(1).max(MAX_EVIDENCE_BATCH),
});
export type IngestRequest = z.infer<typeof IngestRequest>;

export const TrustLevel = z.enum(['P', 'L', 'X']);
export type TrustLevel = z.infer<typeof TrustLevel>;
export const EligibilityStatus = z.enum(['eligible', 'excluded', 'held']);
export type EligibilityStatus = z.infer<typeof EligibilityStatus>;

export const IngestStatus = z.enum([
  'accepted',
  'duplicate',
  'rejected_conflict',
  'rejected_malformed',
  'unknown_item',
  /** The release the record names cannot be used to mark it. See `reasonCode` and `retryable`. */
  'release_mismatch',
]);
export type IngestStatus = z.infer<typeof IngestStatus>;

export const IngestResult = z.object({
  /** Null when the record was too malformed to carry an id. */
  evidenceId: z.string().nullable(),
  status: IngestStatus,
  reasonCode: z.string().optional(),
  /** For unknown_item and release_mismatch: the device should keep the record queued and retry. */
  retryable: z.boolean().optional(),
  trust: TrustLevel.optional(),
  eligibility: EligibilityStatus.optional(),
  reasons: z.array(z.string()).optional(),
  serverCorrect: z.boolean().optional(),
});
export type IngestResult = z.infer<typeof IngestResult>;
export const IngestResponse = z.object({
  batchId: z.string().uuid(),
  receivedAt: z.string().datetime(),
  results: z.array(IngestResult),
});
export type IngestResponse = z.infer<typeof IngestResponse>;

// ---------------------------------------------------------------- progress

export const MasteryState = z.enum([
  'not_started',
  'learning',
  'practising',
  'mastered',
  'secure',
  'needs_review',
]);
export type MasteryState = z.infer<typeof MasteryState>;

export const ObjectiveProgress = z.object({
  objectiveId: Id,
  state: MasteryState,
  /** FR-314: a plain-language reason for the state. */
  reason: z.string(),
  reasonCode: z.string(),
  qualifyingAttempts: z.number().int(),
  correctInWindow: z.number().int(),
  windowSize: z.number().int(),
  /** Receipt-order evidence supports a higher state only through client-claimed order. */
  provisionalUpgrade: z.boolean(),
  persistentMisconceptions: z.array(Id),
});
export type ObjectiveProgress = z.infer<typeof ObjectiveProgress>;

export const ProgressResponse = z.object({
  asOf: z.string().datetime(),
  paramsVersion: z.string(),
  objectives: z.array(ObjectiveProgress),
  /** FR-317: counts of objectives by state, never an averaged percentage. */
  counts: z.record(z.number().int()),
});
export type ProgressResponse = z.infer<typeof ProgressResponse>;

// ---------------------------------------------------------------- profiles and errors

export const CreateProfileRequest = z.object({ deviceId: z.string().uuid() });
export const RegisterDeviceRequest = z.object({ deviceId: z.string().uuid() }).strict();
export const CreateProfileResponse = z.object({
  profileId: z.string().uuid(),
  token: z.string(),
  expiresAt: z.string().datetime(),
});
export type CreateProfileResponse = z.infer<typeof CreateProfileResponse>;

export const ProblemDetails = z.object({
  type: z.string(),
  title: z.string(),
  status: z.number().int(),
  detail: z.string().optional(),
  errors: z.array(z.object({ path: z.string(), message: z.string() })).optional(),
});
export type ProblemDetails = z.infer<typeof ProblemDetails>;
