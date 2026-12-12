import type { PackUnit } from '@chordially/contracts';
import type { LearnerState } from './learner';
import { href } from './route';
import type { ObjectiveView } from './view';

export interface Suggestion {
  id: string;
  kind: 'review' | 'practise' | 'learn' | 'exam';
  title: string;
  /** Why this, from the evidence and the lesson record. Never a prediction or a promise. */
  reason: string;
  href: string;
  objectiveId?: string;
}

/** What a learner calls it: the lesson's own title, else the objective's wording. Never a bare code. */
const label = (unit: PackUnit, id: string) =>
  unit.lessons.find((l) => l.objectiveId === id)?.title ??
  unit.objectives.find((o) => o.id === id)?.title ??
  id;

/**
 * What to do next, in order of need, from the same objective views the whole app shows. The rules are plain and
 * explainable: fix what has lapsed or keeps going wrong, learn what has not been learned, practise what is still
 * building, and only then sit a paper. There is no hidden score.
 */
export function suggest(
  unit: PackUnit,
  views: Map<string, ObjectiveView>,
  learner: LearnerState,
  limit = 3,
): Suggestion[] {
  const out: Suggestion[] = [];
  const lessonDone = (id: string) => !!learner.lessons[id]?.completedAt;
  const hasLesson = (id: string) => unit.lessons.some((l) => l.objectiveId === id);
  const labelOf = (m: string) => unit.misconceptions.find((x) => x.id === m)?.label;

  for (const o of unit.objectives) {
    const v = views.get(o.id);
    if (v?.state === 'needs_review')
      out.push({
        id: `review:${o.id}`,
        kind: 'review',
        objectiveId: o.id,
        title: `Review: ${label(unit, o.id)}`,
        reason: v.reason,
        href: href.practise(o.id),
      });
  }
  for (const o of unit.objectives) {
    const v = views.get(o.id);
    const slip = v?.persistentMisconceptions[0];
    if (v && slip && v.state !== 'needs_review')
      out.push({
        id: `slip:${o.id}`,
        kind: 'practise',
        objectiveId: o.id,
        title: `Fix a repeated mistake: ${label(unit, o.id)}`,
        reason: `The same slip has come up more than once: ${labelOf(slip) ?? slip}.`,
        href: href.practise(o.id),
      });
  }
  for (const o of unit.objectives) {
    const v = views.get(o.id);
    if (!v || v.state === 'mastered' || v.state === 'secure' || v.state === 'needs_review')
      continue;
    if (hasLesson(o.id) && !lessonDone(o.id) && v.insufficient)
      out.push({
        id: `learn:${o.id}`,
        kind: 'learn',
        objectiveId: o.id,
        title: `Learn: ${label(unit, o.id)}`,
        reason:
          v.state === 'not_started'
            ? 'You have not started this one yet.'
            : 'The lesson is not finished, and there are not enough counted answers yet.',
        href: href.lesson(o.id),
      });
  }
  for (const o of unit.objectives) {
    const v = views.get(o.id);
    if (
      v &&
      (v.state === 'learning' || v.state === 'practising') &&
      (lessonDone(o.id) || !hasLesson(o.id) || !v.insufficient)
    )
      out.push({
        id: `practise:${o.id}`,
        kind: 'practise',
        objectiveId: o.id,
        title: `Practise: ${label(unit, o.id)}`,
        reason:
          v.state === 'practising'
            ? v.reason
            : 'Counted answers build your progress. Answer a few without hints.',
        href: href.practise(o.id),
      });
  }
  const all = unit.objectives.map((o) => views.get(o.id));
  if (all.length > 0 && all.every((v) => v && (v.state === 'mastered' || v.state === 'secure')))
    out.push({
      id: 'exam',
      kind: 'exam',
      title: 'Sit a timed paper',
      reason: 'Every objective is mastered. A timed paper checks it under exam conditions.',
      href: href.exam(),
    });
  const seen = new Set<string>();
  return out.filter((s) => (seen.has(s.id) ? false : (seen.add(s.id), true))).slice(0, limit);
}

/** Objectives that need attention: lapsed, or the same mistake repeated. */
export function needsWork(unit: PackUnit, views: Map<string, ObjectiveView>) {
  return unit.objectives.flatMap((o) => {
    const v = views.get(o.id);
    if (!v) return [];
    const lapsed = v.state === 'needs_review';
    const slips = v.persistentMisconceptions;
    return lapsed || slips.length > 0 ? [{ objectiveId: o.id, lapsed, slips, view: v }] : [];
  });
}

export interface Activity {
  at: number;
  text: string;
  href: string;
}

/** The latest things the learner did, from what is kept on this device. */
export function recentActivity(unit: PackUnit, learner: LearnerState, limit = 6): Activity[] {
  const out: Activity[] = [];
  for (const [objectiveId, p] of Object.entries(learner.lessons)) {
    const t = unit.lessons.find((l) => l.objectiveId === objectiveId)?.title ?? objectiveId;
    if (p.completedAt)
      out.push({
        at: p.completedAt,
        text: `Finished the lesson: ${t}`,
        href: href.lesson(objectiveId),
      });
    else
      out.push({
        at: p.updatedAt,
        text: `Worked on the lesson: ${t}`,
        href: href.lesson(objectiveId),
      });
  }
  for (const s of learner.practice)
    if (s.finishedAt)
      out.push({
        at: s.finishedAt,
        text: `Practised ${s.objectiveIds.length === 1 ? s.objectiveIds[0] : 'a mix of objectives'}`,
        href: href.practiseResult(s.id),
      });
  for (const e of learner.exams)
    if (e.status === 'submitted' && e.submittedAt)
      out.push({ at: e.submittedAt, text: `Submitted ${e.title}`, href: href.examResult(e.id) });
  return out.sort((a, b) => b.at - a.at).slice(0, limit);
}
