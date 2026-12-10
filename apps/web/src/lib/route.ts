/** The hash routes of the learner app. Parsing is pure so it can be tested without a browser. */
export type Route =
  | { name: 'dashboard' }
  | { name: 'progress' }
  | { name: 'account' }
  | { name: 'learn' }
  | { name: 'unit'; unitId: string }
  | { name: 'lesson'; objectiveId: string }
  | { name: 'practise'; objectiveId?: string; resultId?: string }
  | { name: 'exam'; resultId?: string }
  | { name: 'harness' }
  | { name: 'notfound' };

export function parseRoute(hash: string): Route {
  const parts = hash
    .replace(/^#\/?/, '')
    .split('?')[0]!
    .split('/')
    .filter(Boolean)
    .map((p) => decodeURIComponent(p));
  const [a, b, c] = parts;
  if (!a) return { name: 'dashboard' };
  if (a === 'progress' && !b) return { name: 'progress' };
  if (a === 'account' && !b) return { name: 'account' };
  if (a === 'learn') {
    if (!b) return { name: 'learn' };
    if (b === 'u' && c) return { name: 'unit', unitId: c };
    if (!c) return { name: 'lesson', objectiveId: b };
  }
  if (a === 'practise') {
    if (!b) return { name: 'practise' };
    if (b === 'results' && c) return { name: 'practise', resultId: c };
    if (!c) return { name: 'practise', objectiveId: b };
  }
  if (a === 'exam') {
    if (!b) return { name: 'exam' };
    if (b === 'results' && c) return { name: 'exam', resultId: c };
  }
  if (a === 'harness' && !b) return { name: 'harness' };
  return { name: 'notfound' };
}

export const href = {
  dashboard: () => '#/',
  progress: () => '#/progress',
  account: () => '#/account',
  learn: () => '#/learn',
  unit: (unitId: string) => `#/learn/u/${encodeURIComponent(unitId)}`,
  lesson: (objectiveId: string) => `#/learn/${encodeURIComponent(objectiveId)}`,
  practise: (objectiveId?: string) =>
    objectiveId ? `#/practise/${encodeURIComponent(objectiveId)}` : '#/practise',
  practiseResult: (id: string) => `#/practise/results/${encodeURIComponent(id)}`,
  exam: () => '#/exam',
  examResult: (id: string) => `#/exam/results/${encodeURIComponent(id)}`,
};
