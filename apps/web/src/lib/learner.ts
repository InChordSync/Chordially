import type { LocalEvidence } from './db';

/**
 * What the learner has done, kept on this device in IndexedDB. Marks, trust and mastery are never stored here:
 * those come from the evidence outbox (marked on the device, verified by the server) and the mastery engine.
 */
export interface LessonProgress {
  /** Step ids the learner has moved past. */
  stepsDone: string[];
  /** The step the learner is on, for resume. */
  step: number;
  completedAt?: number;
  /** The server has recorded this completion (account or guest profile). Display-only; the server is authoritative. */
  completionSynced?: boolean;
  /** Checkpoint item id to the evidence id of the learner's latest attempt. */
  checkpoints: Record<string, string>;
  updatedAt: number;
}

export interface PracticeAnswer {
  itemId: string;
  objectiveId: string;
  evidenceId: string;
  /** 1 for the first attempt; a retry is 2 and is always recorded as assisted. */
  attempt: number;
  correct: boolean;
  at: number;
}

export interface PracticeSession {
  id: string;
  /** Objectives in scope, or the fixed item list when practising mistakes again. */
  objectiveIds: string[];
  fixedItemIds?: string[];
  size: number;
  startedAt: number;
  finishedAt?: number;
  /** The item on screen now, so a refresh shows the same question. */
  currentItemId?: string;
  presentedAt?: number;
  answers: PracticeAnswer[];
  packVersion: string;
  contentHash: string;
}

export type ExamStatus = 'active' | 'submitted';

export interface ExamSession {
  id: string;
  setId: string;
  title: string;
  /** Fixed at the start, so the paper is the same after a refresh. */
  itemIds: string[];
  durationMs: number;
  startedAt: number;
  index: number;
  answers: Record<string, string>;
  flags: string[];
  /** First time each question was shown and last time its answer changed, for evidence timing. */
  touched: Record<string, { first: number; last: number }>;
  /** Evidence ids reserved at the start, so a retried submission can never duplicate evidence. */
  evidenceIds: Record<string, string>;
  status: ExamStatus;
  submittedAt?: number;
  /** How the sitting ended. */
  endedBy?: 'learner' | 'time';
  packVersion: string;
  contentHash: string;
}

export interface LearnerState {
  lessons: Record<string, LessonProgress>;
  lastLesson?: string;
  practice: PracticeSession[];
  exams: ExamSession[];
}

export const emptyLearner = (): LearnerState => ({ lessons: {}, practice: [], exams: [] });

export const LEARNER_KEY = 'learner';
export const MAX_KEPT_SESSIONS = 50;

/** A saved state from an older shape or damaged storage never breaks the app: unknown parts are dropped. */
export function normaliseLearner(raw: unknown): LearnerState {
  const r = (raw ?? {}) as Partial<LearnerState>;
  return {
    lessons: r.lessons && typeof r.lessons === 'object' ? r.lessons : {},
    ...(typeof r.lastLesson === 'string' ? { lastLesson: r.lastLesson } : {}),
    practice: Array.isArray(r.practice) ? r.practice : [],
    exams: Array.isArray(r.exams) ? r.exams : [],
  };
}

export const activePractice = (s: LearnerState) => s.practice.find((p) => !p.finishedAt);
export const activeExam = (s: LearnerState) => s.exams.find((e) => e.status === 'active');
export const examDeadline = (e: ExamSession) => e.startedAt + e.durationMs;

/** How a stored answer stands with the server. Colour is never the only signal in the UI. */
export type EvidenceStanding = 'pending' | 'verified' | 'not_counted' | 'rejected';

export function standingOf(e: LocalEvidence | undefined): EvidenceStanding {
  if (!e) return 'pending';
  if (e.rejectedReason) return 'rejected';
  if (e.synced === 0) return 'pending';
  const v = e.verification;
  if (!v) return 'verified';
  // Trust X or an excluded record is saved but does not count towards Mastered.
  if (v.trust === 'X' || v.eligibility === 'excluded' || v.eligibility === 'held')
    return 'not_counted';
  return 'verified';
}

export const STANDING_LABEL: Record<EvidenceStanding, string> = {
  pending: 'Waiting to sync',
  verified: 'Verified',
  not_counted: 'Saved, not counted',
  rejected: 'Not accepted',
};

/** The mark to show: the server's once it has spoken, otherwise the device's, which is provisional. */
export function shownCorrect(e: LocalEvidence): boolean {
  return e.verification?.serverCorrect ?? e.correct;
}

/** Deterministic pseudo-random order for custom papers, so a paper is reproducible from its id. */
export function seededOrder<T>(items: T[], seed: string): T[] {
  let h = 2166136261;
  for (const ch of seed) h = Math.imul(h ^ ch.charCodeAt(0), 16777619) >>> 0;
  const next = () => {
    h = (Math.imul(h, 1664525) + 1013904223) >>> 0;
    return h / 4294967296;
  };
  const out = [...items];
  for (let i = out.length - 1; i > 0; i -= 1) {
    const j = Math.floor(next() * (i + 1));
    [out[i], out[j]] = [out[j] as T, out[i] as T];
  }
  return out;
}
