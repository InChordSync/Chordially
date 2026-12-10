import { createHash } from 'node:crypto';
import {
  DIFFICULTY_RANK,
  PackItems,
  PackKeys,
  PackManifest,
  PackUnit,
} from '@chordially/contracts';
import type { Difficulty, ItemKey, PackItem } from '@chordially/contracts';
import { renderBlock, renderInline } from './render';
import type { UnitSource } from './source';

export interface BuiltFile {
  path: string;
  content: string;
}
export interface BuiltPack {
  /** Files safe to ship to every device: the manifest, unit, items. */
  publicFiles: BuiltFile[];
  /** Answer keys, kept apart from the payload (served only by the API). */
  keyFiles: BuiltFile[];
  manifest: PackManifest;
}

export class ContentValidationError extends Error {
  constructor(public readonly problems: string[]) {
    super(`Content validation failed:\n- ${problems.join('\n- ')}`);
  }
}

const sha256 = (s: string) => createHash('sha256').update(s).digest('hex');
const json = (v: unknown) => `${JSON.stringify(v, null, 2)}\n`;

export function validateSource(src: UnitSource): string[] {
  const problems: string[] = [];
  const objectives = new Set(src.unit.objectives.map((o) => o.id));
  const itemIds = new Set<string>();
  const misconceptions = new Set(src.misconceptions.map((m) => m.id));
  const weIds = new Set(src.workedExamples.map((w) => w.id));
  for (const item of src.items) {
    if (itemIds.has(item.id)) problems.push(`duplicate item id ${item.id}`);
    itemIds.add(item.id);
    if (!objectives.has(item.objectiveId))
      problems.push(`${item.id}: unknown objective ${item.objectiveId}`);
    if (item.responseType === 'multiple_choice') {
      const correct = item.choices.filter((c) => c.correct);
      if (correct.length !== 1)
        problems.push(`${item.id}: needs exactly one correct choice, has ${correct.length}`);
      if (new Set(item.choices.map((c) => c.id)).size !== item.choices.length)
        problems.push(`${item.id}: duplicate choice ids`);
      for (const c of item.choices) {
        if (c.misconceptionId && !misconceptions.has(c.misconceptionId))
          problems.push(`${item.id}/${c.id}: unknown misconception ${c.misconceptionId}`);
      }
    } else {
      for (const w of item.commonWrong) {
        if (!misconceptions.has(w.misconceptionId))
          problems.push(`${item.id}: unknown misconception ${w.misconceptionId}`);
        if (item.accepted.some((a) => Math.abs(a.value - w.value) <= a.tolerance + w.tolerance))
          problems.push(`${item.id}: a wrong value overlaps the accepted answer`);
      }
    }
  }
  for (const l of src.lessons) {
    if (!objectives.has(l.objectiveId)) problems.push(`lesson ${l.id}: unknown objective`);
    for (const id of l.checkItemIds)
      if (!itemIds.has(id)) problems.push(`lesson ${l.id}: unknown check item ${id}`);
    for (const id of l.workedExampleIds)
      if (!weIds.has(id)) problems.push(`lesson ${l.id}: unknown worked example ${id}`);
    for (const id of l.watchOutFor)
      if (!misconceptions.has(id)) problems.push(`lesson ${l.id}: unknown misconception ${id}`);
  }
  for (const set of src.unit.examSets) {
    for (const id of set.itemIds)
      if (!itemIds.has(id)) problems.push(`exam set ${set.id}: unknown item ${id}`);
  }
  for (const o of src.unit.objectives) {
    if (!src.items.some((i) => i.objectiveId === o.id && i.bank === 'main'))
      problems.push(`objective ${o.id} has no main-bank items`);
  }
  return problems;
}

/**
 * Items an objective needs before learners can be given it as approved content (golden unit §9.1, audit issue H-03:
 * "each objective needs at least 12 reviewed items"). Counted as standalone items in the bank; follow-ups are not
 * separately markable, so they do not count.
 */
export const MIN_ITEMS_PER_OBJECTIVE = 12;

/**
 * What stands between a unit and being given to learners as approved: bank size per objective, a lesson with worked
 * examples, and a solution and feedback for every item. This never approves anything; human review in the lifecycle
 * does. An empty list means the content is complete enough to be reviewed for release.
 */
export function readinessProblems(src: UnitSource): string[] {
  const problems: string[] = [];
  const weIds = new Set(src.workedExamples.map((w) => w.id));
  for (const o of src.unit.objectives) {
    const items = src.items.filter((i) => i.objectiveId === o.id);
    if (items.length < MIN_ITEMS_PER_OBJECTIVE)
      problems.push(
        `objective ${o.id} has ${items.length} items; ${MIN_ITEMS_PER_OBJECTIVE} are needed before release`,
      );
    const lessons = src.lessons.filter((l) => l.objectiveId === o.id);
    if (lessons.length === 0) problems.push(`objective ${o.id} has no lesson`);
    for (const l of lessons) {
      const examples = l.workedExampleIds.filter((id) => weIds.has(id));
      if (examples.length < 2) problems.push(`lesson ${l.id} needs at least two worked examples`);
      if (l.checkItemIds.length === 0) problems.push(`lesson ${l.id} has no check questions`);
    }
  }
  for (const i of src.items) {
    if (!i.solution?.trim()) problems.push(`${i.id}: no worked solution`);
    // Follow-ups are an immediate retry in practice; exam items are reviewed after the paper instead.
    if (i.bank === 'main' && !i.followUp) problems.push(`${i.id}: no follow-up question`);
    if (i.responseType === 'multiple_choice')
      for (const c of i.choices)
        if (!c.correct && (!c.why?.trim() || !c.misconceptionId))
          problems.push(`${i.id}/${c.id}: a wrong option needs feedback and a misconception`);
  }
  return problems;
}

/** A subject extension's validator: returns problems that block publication. */
export type ExtensionValidator = (src: UnitSource) => string[];

export function buildPack(
  src: UnitSource,
  builtAt: Date,
  extensionValidators: ExtensionValidator[] = [],
): BuiltPack {
  const problems = [
    ...validateSource(src),
    ...extensionValidators.flatMap((v) => v(src)),
    // Approved content goes to learners as reviewed: it must also be complete enough to be released.
    ...(src.unit.status === 'approved' ? readinessProblems(src) : []),
  ];
  if (problems.length > 0) throw new ContentValidationError(problems);
  const misconceptionLabel = new Map(src.misconceptions.map((m) => [m.id, m.label]));

  const items: PackItem[] = src.items.map((i) => ({
    id: i.id,
    objectiveId: i.objectiveId,
    difficulty: i.difficulty,
    kind: i.kind,
    bank: i.bank,
    responseType: i.responseType,
    stemHtml: renderInline(i.stem),
    ...(i.responseType === 'multiple_choice'
      ? { choices: i.choices.map((c) => ({ id: c.id, html: renderInline(c.text) })) }
      : {}),
    targetsMisconceptions:
      i.responseType === 'multiple_choice'
        ? [
            ...new Set(i.choices.flatMap((c) => (c.misconceptionId ? [c.misconceptionId] : []))),
          ].sort()
        : [...new Set(i.commonWrong.map((w) => w.misconceptionId))].sort(),
    status: i.status,
  }));

  const followUp = (i: UnitSource['items'][number]) =>
    i.followUp
      ? { stemHtml: renderInline(i.followUp.stem), answerHtml: renderInline(i.followUp.answer) }
      : null;
  const keys: ItemKey[] = src.items.map((i) =>
    i.responseType === 'multiple_choice'
      ? {
          itemId: i.id,
          responseType: 'multiple_choice',
          correctChoiceId: (i.choices.find((c) => c.correct) as { id: string }).id,
          choices: Object.fromEntries(
            i.choices.map((c) => [
              c.id,
              { whyHtml: c.why ? renderInline(c.why) : null, misconceptionId: c.misconceptionId },
            ]),
          ),
          solutionHtml: i.solution ? renderBlock(i.solution) : null,
          followUp: followUp(i),
        }
      : {
          itemId: i.id,
          responseType: 'numeric',
          accepted: i.accepted,
          commonWrong: i.commonWrong,
          solutionHtml: i.solution ? renderBlock(i.solution) : null,
          followUp: followUp(i),
        },
  );

  const highest = (objectiveId: string): Difficulty =>
    src.items
      .filter((i) => i.objectiveId === objectiveId && i.bank === 'main')
      .reduce<Difficulty>(
        (top, i) => (DIFFICULTY_RANK[i.difficulty] > DIFFICULTY_RANK[top] ? i.difficulty : top),
        'easy',
      );

  const we = new Map(src.workedExamples.map((w) => [w.id, w]));
  const unit = PackUnit.parse({
    id: src.unit.id,
    subject: src.unit.subject,
    title: src.unit.title,
    locale: src.unit.locale,
    status: src.unit.status,
    statusNote: src.unit.statusNote,
    packVersion: src.unit.packVersion,
    objectives: src.unit.objectives.map((o) => ({
      id: o.id,
      title: o.title.replace(/\$/g, ''),
      titleHtml: renderInline(o.title),
      evidenceTier: o.evidenceTier,
      extension: o.extension,
      highestDifficulty: highest(o.id),
      itemIds: src.items
        .filter((i) => i.objectiveId === o.id && i.bank === 'main')
        .map((i) => i.id),
    })),
    lessons: src.lessons.map((l) => ({
      id: l.id,
      objectiveId: l.objectiveId,
      title: l.title,
      sections: l.sections.map((s) => ({ title: s.title, html: renderBlock(s.body) })),
      workedExamples: l.workedExampleIds.map((id) => {
        const w = we.get(id) as NonNullable<ReturnType<typeof we.get>>;
        return {
          id,
          faded: w.faded,
          promptHtml: renderBlock(w.prompt),
          answeredHtml: renderBlock(w.answered),
        };
      }),
      checkItemIds: l.checkItemIds,
      watchOutFor: l.watchOutFor.map((id) => ({ id, label: misconceptionLabel.get(id) as string })),
    })),
    examSets: src.unit.examSets,
    misconceptions: src.misconceptions,
  });

  const publicFiles: BuiltFile[] = [
    { path: 'unit.json', content: json(unit) },
    { path: 'items.json', content: json(PackItems.parse({ items })) },
  ];
  const keyFiles: BuiltFile[] = [{ path: 'keys.json', content: json(PackKeys.parse({ keys })) }];

  const all = [...publicFiles, ...keyFiles].sort((a, b) => a.path.localeCompare(b.path));
  const files = all.map((f) => ({
    path: f.path,
    sha256: sha256(f.content),
    bytes: Buffer.byteLength(f.content),
  }));
  const contentHash = sha256(files.map((f) => `${f.path}:${f.sha256}`).join('\n'));
  const manifest = PackManifest.parse({
    packId: `${src.unit.id}.${src.unit.packVersion}`,
    unitId: src.unit.id,
    subjectId: src.unit.subject.id,
    packVersion: src.unit.packVersion,
    schemaVersion: 1,
    builtAt: builtAt.toISOString(),
    status: src.unit.status,
    files: files.filter((f) => publicFiles.some((p) => p.path === f.path)),
    contentHash,
  });
  publicFiles.push({ path: 'manifest.json', content: json(manifest) });
  return { publicFiles, keyFiles, manifest };
}
