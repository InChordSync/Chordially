import type { SourceItem, UnitSource } from '@chordially/content-tools';
import { renderMath } from './math';

export type { SourceItem, UnitSource };
export type Lesson = UnitSource['lessons'][number];
export type WorkedExample = UnitSource['workedExamples'][number];
export type Misconception = UnitSource['misconceptions'][number];

export type EntityKind = 'unit' | 'lesson' | 'item' | 'example' | 'misconception';
export interface EntityRef {
  kind: EntityKind;
  id: string;
}
export const UNIT_REF: EntityRef = { kind: 'unit', id: '' };
export const sameRef = (a: EntityRef, b: EntityRef) => a.kind === b.kind && a.id === b.id;

export const KIND_LABEL: Record<EntityKind, string> = {
  unit: 'Unit',
  lesson: 'Lesson',
  item: 'Question',
  example: 'Worked example',
  misconception: 'Misconception',
};

/** What a stored document looks like at a glance, for outlines and breadcrumbs. */
export function entityTitle(source: UnitSource, ref: EntityRef): string {
  switch (ref.kind) {
    case 'unit':
      return source.unit.title;
    case 'lesson':
      return source.lessons.find((l) => l.id === ref.id)?.title ?? ref.id;
    case 'item':
      return ref.id;
    case 'example':
      return ref.id;
    case 'misconception':
      return source.misconceptions.find((m) => m.id === ref.id)?.label ?? ref.id;
  }
}

export function exists(source: UnitSource, ref: EntityRef): boolean {
  switch (ref.kind) {
    case 'unit':
      return true;
    case 'lesson':
      return source.lessons.some((l) => l.id === ref.id);
    case 'item':
      return source.items.some((i) => i.id === ref.id);
    case 'example':
      return source.workedExamples.some((w) => w.id === ref.id);
    case 'misconception':
      return source.misconceptions.some((m) => m.id === ref.id);
  }
}

/** The unit's slug as a title: `mathematics.quadratic-equations` becomes "Quadratic equations". */
export function unitName(unitId: string): string {
  const slug = unitId.includes('.') ? unitId.slice(unitId.indexOf('.') + 1) : unitId;
  const words = slug.replace(/[-_]+/g, ' ');
  return words.charAt(0).toUpperCase() + words.slice(1);
}

export const subjectName = (id: string) =>
  id === '*' ? 'All subjects' : id.charAt(0).toUpperCase() + id.slice(1).replace(/-/g, ' ');

/* ----- Server messages, turned into places ----------------------------------------------------------------------- */

export interface Located {
  /** The server's wording, unchanged. */
  message: string;
  where: EntityRef | null;
  /** A short label for the place, e.g. "Question Q1.2 · option b". */
  label: string | null;
  /** What to do about it, where the message has a known remedy. */
  hint: string | null;
}

const HINTS: [RegExp, string][] = [
  [/needs exactly one correct choice/, 'Mark exactly one option as the key.'],
  [/unknown objective/, 'Pick an objective that exists in this unit.'],
  [/unknown misconception/, 'Choose a misconception from the unit list, or add it first.'],
  [/duplicate (choice|item) ids?/, 'Give each one a unique id.'],
  [
    /overlaps the accepted answer/,
    'Remove or change the wrong value that falls inside an accepted range.',
  ],
  [
    /correct option must be/,
    'The independent verifier computes a different key. Check the maths and the marked option.',
  ],
  [
    /accepted answers do not include/,
    'The verifier computed a different answer. Check the accepted value.',
  ],
  [/two options read the same/, 'Make the options different, or one cannot be marked correct.'],
  [/has no main-bank items/, 'Add a main-bank question for this objective.'],
  [
    /unknown (check item|worked example|item)/,
    'Link a question or example that exists, or remove the link.',
  ],
];

export function locateProblem(source: UnitSource, message: string): Located {
  const base = { message, hint: HINTS.find(([re]) => re.test(message))?.[1] ?? null };
  const item = (id: string) => source.items.some((i) => i.id === id);
  let m: RegExpMatchArray | null;
  if ((m = message.match(/^lesson (\S+): /)))
    return { ...base, where: { kind: 'lesson', id: m[1] as string }, label: `Lesson ${m[1]}` };
  if ((m = message.match(/^exam set (\S+): /)))
    return { ...base, where: UNIT_REF, label: `Exam set ${m[1]}` };
  if ((m = message.match(/^objective (\S+) /)))
    return { ...base, where: UNIT_REF, label: `Objective ${m[1]}` };
  if ((m = message.match(/^duplicate item id (\S+)/)))
    return { ...base, where: { kind: 'item', id: m[1] as string }, label: `Question ${m[1]}` };
  if ((m = message.match(/^([^\s/:]+)\/([^\s:]+): /)) && item(m[1] as string))
    return {
      ...base,
      where: { kind: 'item', id: m[1] as string },
      label: `Question ${m[1]} · option ${m[2]}`,
    };
  if ((m = message.match(/^([^\s:]+): /)) && item(m[1] as string))
    return { ...base, where: { kind: 'item', id: m[1] as string }, label: `Question ${m[1]}` };
  return { ...base, where: null, label: null };
}

/** `items.3.choices.1.text` from a rejected save, as a place in the draft being saved. */
export function locatePath(source: UnitSource, path: string): Omit<Located, 'message' | 'hint'> {
  const [head, index] = path.split('.');
  const n = Number(index);
  const pick = (list: { id: string }[] | undefined, kind: EntityKind, noun: string) => {
    const e = Number.isInteger(n) ? list?.[n] : undefined;
    return e
      ? { where: { kind, id: e.id } as EntityRef, label: `${noun} ${e.id}` }
      : { where: null, label: noun };
  };
  switch (head) {
    case 'items':
      return pick(source.items, 'item', 'Question');
    case 'lessons':
      return pick(source.lessons, 'lesson', 'Lesson');
    case 'workedExamples':
      return pick(source.workedExamples, 'example', 'Worked example');
    case 'misconceptions':
      return pick(source.misconceptions, 'misconception', 'Misconception');
    case 'unit':
      return { where: UNIT_REF, label: 'Unit details' };
    default:
      return { where: null, label: null };
  }
}

/* ----- Notation checks done in the browser ----------------------------------------------------------------------- */

export interface MathIssue {
  where: EntityRef;
  label: string;
  message: string;
}

/** Every authored text field that carries maths, as [place, label, text]. */
function textFields(source: UnitSource): [EntityRef, string, string][] {
  const out: [EntityRef, string, string][] = [];
  for (const i of source.items) {
    const ref: EntityRef = { kind: 'item', id: i.id };
    out.push([ref, `Question ${i.id} · stem`, i.stem]);
    if (i.solution) out.push([ref, `Question ${i.id} · solution`, i.solution]);
    if (i.followUp) {
      out.push([ref, `Question ${i.id} · follow-up`, i.followUp.stem]);
      out.push([ref, `Question ${i.id} · follow-up answer`, i.followUp.answer]);
    }
    if (i.responseType === 'multiple_choice')
      for (const c of i.choices) {
        out.push([ref, `Question ${i.id} · option ${c.id}`, c.text]);
        if (c.why) out.push([ref, `Question ${i.id} · option ${c.id} feedback`, c.why]);
      }
  }
  for (const l of source.lessons)
    l.sections.forEach((s, n) => {
      out.push([{ kind: 'lesson', id: l.id }, `Lesson ${l.id} · section ${n + 1}`, s.body]);
    });
  for (const w of source.workedExamples) {
    out.push([{ kind: 'example', id: w.id }, `Example ${w.id} · prompt`, w.prompt]);
    out.push([{ kind: 'example', id: w.id }, `Example ${w.id} · answer`, w.answered]);
  }
  return out;
}

/** Notation the release build would refuse, found before saving. */
export function mathIssues(source: UnitSource): MathIssue[] {
  const out: MathIssue[] = [];
  for (const [where, label, text] of textFields(source)) {
    if (!text.includes('$')) continue;
    const { error } = renderMath(text);
    if (error) out.push({ where, label, message: error });
  }
  return out;
}

/* ----- Import and comparison -------------------------------------------------------------------------------------- */

export type ParsedJson = { ok: true; value: unknown } | { ok: false; message: string };

export function parseJson(text: string): ParsedJson {
  try {
    return { ok: true, value: JSON.parse(text) as unknown };
  } catch (e) {
    return { ok: false, message: e instanceof Error ? e.message : 'This is not valid JSON.' };
  }
}

/** A unit document has the five parts the server expects. The server still validates everything else. */
export function looksLikeUnit(value: unknown): value is UnitSource {
  const v = value as Partial<UnitSource> | null;
  return (
    typeof v === 'object' &&
    v !== null &&
    typeof v.unit === 'object' &&
    v.unit !== null &&
    Array.isArray(v.items) &&
    Array.isArray(v.lessons) &&
    Array.isArray(v.workedExamples) &&
    Array.isArray(v.misconceptions)
  );
}

export const sameDocument = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/* ----- Immutable updates ------------------------------------------------------------------------------------------ */

const swap = <T extends { id: string }>(list: T[], id: string, fn: (x: T) => T) =>
  list.map((x) => (x.id === id ? fn(x) : x));

export const withUnit = (s: UnitSource, patch: Partial<UnitSource['unit']>): UnitSource => ({
  ...s,
  unit: { ...s.unit, ...patch },
});
export const withItem = (
  s: UnitSource,
  id: string,
  fn: (i: SourceItem) => SourceItem,
): UnitSource => ({
  ...s,
  items: swap(s.items, id, fn),
});
export const withLesson = (s: UnitSource, id: string, fn: (l: Lesson) => Lesson): UnitSource => ({
  ...s,
  lessons: swap(s.lessons, id, fn),
});
export const withExample = (
  s: UnitSource,
  id: string,
  fn: (w: WorkedExample) => WorkedExample,
): UnitSource => ({ ...s, workedExamples: swap(s.workedExamples, id, fn) });
export const withMisconception = (
  s: UnitSource,
  id: string,
  fn: (m: Misconception) => Misconception,
): UnitSource => ({ ...s, misconceptions: swap(s.misconceptions, id, fn) });

/** Replaces one entity with a parsed JSON document (the JSON tab). The id may not change. */
export function replaceEntity(s: UnitSource, ref: EntityRef, value: unknown): UnitSource {
  const doc = value as { id?: string };
  if (ref.kind === 'unit') return { ...s, unit: value as UnitSource['unit'] };
  if (doc.id !== ref.id) throw new Error(`The id must stay "${ref.id}".`);
  if (ref.kind === 'item') return withItem(s, ref.id, () => value as SourceItem);
  if (ref.kind === 'lesson') return withLesson(s, ref.id, () => value as Lesson);
  if (ref.kind === 'example') return withExample(s, ref.id, () => value as WorkedExample);
  return withMisconception(s, ref.id, () => value as Misconception);
}

export function entityDocument(s: UnitSource, ref: EntityRef): unknown {
  switch (ref.kind) {
    case 'unit':
      return s.unit;
    case 'item':
      return s.items.find((i) => i.id === ref.id);
    case 'lesson':
      return s.lessons.find((l) => l.id === ref.id);
    case 'example':
      return s.workedExamples.find((w) => w.id === ref.id);
    case 'misconception':
      return s.misconceptions.find((m) => m.id === ref.id);
  }
}
