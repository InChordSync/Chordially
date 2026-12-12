import type { LearnerState } from './learner';
import type { LoadedPack } from './pack';
import { localProgress } from './progress';
import type { LocalEvidence } from './db';
import { isFirm, objectiveViews } from './view';
import type { ProgressResponse } from '@chordially/contracts';

/**
 * Subject switching, on the model the platform has today. A subject here is one published unit the learner app is
 * built to open: the platform serves content by subject and unit, and a learner's lesson record, practice sessions and
 * papers belong to the unit they were done in. The list comes from the build (`VITE_SUBJECTS`, a JSON array of
 * `{ "subjectId", "unitId" }`) and defaults to the one unit this deployment serves. Nothing is invented: a subject
 * appears only when it is configured, and its name and contents come from its own content pack.
 */
export interface SubjectEntry {
  subjectId: string;
  unitId: string;
}

/** The R0 learner app serves one unit. Overridable at build time for other deployments. */
export const ACTIVE_UNIT = {
  subjectId: import.meta.env?.['VITE_SUBJECT_ID'] ?? 'mathematics',
  unitId: import.meta.env?.['VITE_UNIT_ID'] ?? 'mathematics.quadratic-equations',
};

export function configuredSubjects(
  raw: unknown = import.meta.env?.['VITE_SUBJECTS'],
): SubjectEntry[] {
  const primary: SubjectEntry = { subjectId: ACTIVE_UNIT.subjectId, unitId: ACTIVE_UNIT.unitId };
  if (typeof raw !== 'string' || !raw.trim()) return [primary];
  try {
    const list = JSON.parse(raw) as unknown;
    if (!Array.isArray(list)) return [primary];
    const seen = new Set<string>();
    const out: SubjectEntry[] = [];
    for (const e of list as Partial<SubjectEntry>[]) {
      if (typeof e?.subjectId !== 'string' || typeof e.unitId !== 'string') continue;
      if (seen.has(e.subjectId)) continue;
      seen.add(e.subjectId);
      out.push({ subjectId: e.subjectId, unitId: e.unitId });
    }
    return out.length ? out : [primary];
  } catch {
    return [primary];
  }
}

/** Where the learner last chose to be. A choice that is no longer on offer is ignored. */
export const SUBJECT_KEY = 'subject';

const isPrimary = (e: SubjectEntry) => e.unitId === ACTIVE_UNIT.unitId;
/** The unit this build was made for keeps the storage keys earlier versions used, so nothing already saved is lost. */
export const packKeyFor = (e: SubjectEntry) => (isPrimary(e) ? 'pack' : `pack:${e.unitId}`);
export const learnerKeyFor = (e: SubjectEntry) =>
  isPrimary(e) ? 'learner' : `learner:${e.unitId}`;

export interface SubjectSummary {
  subjectId: string;
  unitId: string;
  /** From the subject's own content pack; absent until the pack has been downloaded once. */
  name?: string;
  unitTitle?: string;
  lessons: number;
  lessonsDone: number;
  objectives: number;
  mastered: number;
  /** The learner has done something here: a lesson visit, a practice session or a paper. */
  started: boolean;
  current: boolean;
  available: boolean;
}

export function summarise(
  entry: SubjectEntry,
  pack: LoadedPack | undefined,
  learner: LearnerState,
  evidence: LocalEvidence[],
  server: ProgressResponse | undefined,
  current: boolean,
): SubjectSummary {
  if (!pack)
    return {
      ...entry,
      lessons: 0,
      lessonsDone: 0,
      objectives: 0,
      mastered: 0,
      started: false,
      current,
      available: false,
    };
  const views = objectiveViews(pack, server, localProgress(pack, evidence), evidence);
  const lessonsDone = pack.unit.lessons.filter(
    (l) => learner.lessons[l.objectiveId]?.completedAt,
  ).length;
  return {
    ...entry,
    name: pack.unit.subject.name,
    unitTitle: pack.unit.title,
    lessons: pack.unit.lessons.length,
    lessonsDone,
    objectives: pack.unit.objectives.length,
    mastered: [...views.values()].filter(isFirm).length,
    started:
      Object.keys(learner.lessons).length > 0 ||
      learner.practice.length > 0 ||
      learner.exams.length > 0,
    current,
    available: true,
  };
}

/** A calm colour for each subject, by its place in the list. Decorative only: the name is always written out. */
export const TONES = ['sage', 'lav', 'sky', 'peach'] as const;
export const subjectTone = (subjects: { subjectId: string }[], id: string) =>
  TONES[
    Math.max(
      0,
      subjects.findIndex((s) => s.subjectId === id),
    ) % TONES.length
  ];
