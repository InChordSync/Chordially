import { runGoldenVerification } from './golden-verifier';

/** The minimal shape of a content item this binding needs. Kept structural so the package has no content dependency. */
export interface BindableItem {
  id: string;
  responseType: 'multiple_choice' | 'numeric';
  choices?: { id: string; text: string; correct: boolean }[];
  accepted?: { value: number; tolerance: number }[];
  commonWrong?: { value: number; tolerance: number }[];
}

/** Items whose key the oracle derives as a value rather than a letter (the correct option must read as that number). */
const VALUE_KEYED: Record<string, number> = { 'Q3.1': 9, E2: 36 };

const plain = (tex: string) =>
  tex
    .replace(/\$/g, '')
    .replace(/\\!|\\,|\s+/g, '')
    .replace(/−/g, '-');

/**
 * Binds the exact verifier to the authored content: every key the verifier derives independently must be
 * the key the content declares. A corrupted key therefore fails here, which blocks publication.
 */
export function verifyContentBinding(items: BindableItem[]): string[] {
  const problems: string[] = [];
  const report = runGoldenVerification();
  for (const c of report.failed) problems.push(`verifier: ${c.name}`);
  const byId = new Map(items.map((i) => [i.id, i]));

  for (const [id, key] of Object.entries(report.mcKeys)) {
    const item = byId.get(id);
    if (key === '') continue;
    if (!item) {
      problems.push(`${id}: missing from content`);
      continue;
    }
    if (item.responseType !== 'multiple_choice') {
      problems.push(`${id}: expected multiple choice`);
      continue;
    }
    const correct = (item.choices ?? []).filter((c) => c.correct).map((c) => c.id);
    if (correct.length !== 1 || correct[0] !== key.toLowerCase())
      problems.push(
        `${id}: content key ${correct.join(',') || 'none'} disagrees with independent solution ${key.toLowerCase()}`,
      );
  }
  for (const [id, expected] of Object.entries(VALUE_KEYED)) {
    const item = byId.get(id);
    if (!item?.choices) {
      problems.push(`${id}: missing from content`);
      continue;
    }
    const hits = item.choices.filter((c) => plain(c.text) === String(expected));
    if (hits.length !== 1 || !hits[0]?.correct)
      problems.push(`${id}: the correct option must be ${expected}`);
  }
  for (const [id, exact] of Object.entries(report.numericAnswers)) {
    const item = byId.get(id);
    if (!item) {
      problems.push(`${id}: missing from content`);
      continue;
    }
    if (item.responseType !== 'numeric') {
      problems.push(`${id}: expected numeric`);
      continue;
    }
    const value = exact.toNumber();
    const accepted = item.accepted ?? [];
    if (!accepted.some((a) => Math.abs(a.value - value) <= Math.max(a.tolerance, 0.005)))
      problems.push(`${id}: accepted answers do not include the independent solution ${value}`);
    if (accepted.some((a) => Math.abs(a.value - value) > 0.0051 + a.tolerance))
      problems.push(`${id}: an accepted answer differs from the independent solution`);
    for (const w of item.commonWrong ?? [])
      if (Math.abs(w.value - value) <= w.tolerance + 1e-9)
        problems.push(`${id}: a common wrong answer equals the correct answer`);
  }
  // Generic guard: no distractor may repeat the key's text.
  for (const item of items) {
    if (item.responseType !== 'multiple_choice' || !item.choices) continue;
    const texts = item.choices.map((c) => plain(c.text));
    if (new Set(texts).size !== texts.length)
      problems.push(`${item.id}: two options read the same`);
  }
  return problems;
}
