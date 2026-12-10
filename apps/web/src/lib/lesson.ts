import type { PackLesson } from '@chordially/contracts';

export type LessonStep =
  | { id: string; kind: 'section'; title: string; html: string }
  | { id: string; kind: 'example'; title: string; exampleId: string }
  | { id: string; kind: 'watch'; title: string }
  | { id: string; kind: 'check'; title: string };

/**
 * The reading order of a lesson: the teaching sections, then the worked examples (full ones first, the "you try"
 * example last), the common slips, the checkpoints, and the summary. Built from the pack, never stored.
 */
export function lessonSteps(lesson: PackLesson): LessonStep[] {
  const isSummary = (t: string) => /^summary$/i.test(t.trim());
  const sections = lesson.sections.filter((s) => s.html.replace(/<[^>]*>/g, '').trim() !== '');
  const body = sections.filter((s) => !isSummary(s.title));
  const summary = sections.filter((s) => isSummary(s.title));
  const toSection = (s: { title: string; html: string }): LessonStep => ({
    id: `s:${s.title}`,
    kind: 'section',
    title: s.title,
    html: s.html,
  });
  const examples = [...lesson.workedExamples].sort((a, b) => Number(a.faded) - Number(b.faded));
  return [
    ...body.map(toSection),
    ...examples.map((w): LessonStep => ({
      id: `w:${w.id}`,
      kind: 'example',
      title: w.faded ? `Your turn: ${w.id}` : `Worked example ${w.id}`,
      exampleId: w.id,
    })),
    ...(lesson.watchOutFor.length > 0
      ? [{ id: 'watch', kind: 'watch', title: 'Watch out for' } as LessonStep]
      : []),
    ...(lesson.checkItemIds.length > 0
      ? [{ id: 'check', kind: 'check', title: 'Check your understanding' } as LessonStep]
      : []),
    ...summary.map(toSection),
  ];
}

export interface ParsedExample {
  statement: string;
  steps: string[];
  conclusion: string;
}

/**
 * Splits a worked solution into its statement, numbered steps and any closing text, so the steps can be revealed one
 * at a time. The HTML is our own content build's output. When it has no numbered list the whole of it is one step.
 */
export function parseExample(html: string): ParsedExample {
  const doc = new DOMParser().parseFromString(`<div id="r">${html}</div>`, 'text/html');
  const root = doc.getElementById('r');
  const list = root?.querySelector(':scope > ol');
  if (!root || !list) return { statement: '', steps: [html], conclusion: '' };
  const before: string[] = [];
  const after: string[] = [];
  let seen = false;
  for (const node of Array.from(root.childNodes)) {
    if (node === list) {
      seen = true;
      continue;
    }
    const text = node.nodeType === 1 ? (node as Element).outerHTML : (node.textContent ?? '');
    (seen ? after : before).push(text);
  }
  return {
    statement: before.join(''),
    steps: Array.from(list.querySelectorAll(':scope > li')).map((li) => li.innerHTML),
    conclusion: after.join(''),
  };
}

/** Where a learner is in a lesson, as a fraction of its steps, for progress indicators. */
export function lessonFraction(stepsDone: number, total: number): number {
  return total === 0 ? 0 : Math.min(1, stepsDone / total);
}
