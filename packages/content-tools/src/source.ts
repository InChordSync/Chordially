import { z } from 'zod';

/** Authored source shapes (content/<subject>/<unit>/*.json). Distinct from the built pack. */
const Choice = z.object({
  id: z.string(),
  text: z.string(),
  correct: z.boolean(),
  why: z.string().nullable(),
  misconceptionId: z.string().nullable(),
});
const Target = z.object({ value: z.number(), tolerance: z.number().nonnegative() });
const FollowUp = z.object({ stem: z.string(), answer: z.string() }).nullable();

const ItemBase = {
  id: z.string(),
  objectiveId: z.string(),
  prerequisites: z.array(z.string()),
  difficulty: z.enum(['easy', 'intermediate', 'challenging']),
  kind: z.enum(['procedural', 'conceptual', 'application']),
  bank: z.enum(['main', 'mock']),
  stem: z.string(),
  solution: z.string().nullable(),
  followUp: FollowUp,
  status: z.enum(['draft', 'in_review', 'approved']),
};
export const SourceItem = z.discriminatedUnion('responseType', [
  z.object({
    ...ItemBase,
    responseType: z.literal('multiple_choice'),
    choices: z.array(Choice).min(2),
  }),
  z.object({
    ...ItemBase,
    responseType: z.literal('numeric'),
    accepted: z.array(Target).min(1),
    commonWrong: z.array(Target.extend({ misconceptionId: z.string() })),
  }),
]);
export type SourceItem = z.infer<typeof SourceItem>;

export const SourceLesson = z.object({
  id: z.string(),
  objectiveId: z.string(),
  title: z.string(),
  sections: z.array(z.object({ title: z.string(), body: z.string() })),
  workedExampleIds: z.array(z.string()),
  checkItemIds: z.array(z.string()),
  watchOutFor: z.array(z.string()),
});
export const SourceWorkedExample = z.object({
  id: z.string(),
  objectiveId: z.string(),
  faded: z.boolean(),
  prompt: z.string(),
  answered: z.string(),
});
export const SourceUnit = z.object({
  id: z.string(),
  subject: z.object({ id: z.string(), name: z.string() }),
  title: z.string(),
  locale: z.string(),
  status: z.enum(['draft', 'in_review', 'approved']),
  statusNote: z.string(),
  packVersion: z.string(),
  objectives: z.array(
    z.object({
      id: z.string(),
      title: z.string(),
      evidenceTier: z.string(),
      extension: z.boolean(),
    }),
  ),
  examSets: z.array(
    z.object({
      id: z.string(),
      title: z.string(),
      durationMinutes: z.number().int(),
      itemIds: z.array(z.string()),
    }),
  ),
});
export const SourceMisconceptions = z.array(z.object({ id: z.string(), label: z.string() }));

/** The whole unit source as one document, for validating untrusted uploads. */
export const UnitSourceSchema = z.object({
  unit: SourceUnit,
  items: z.array(SourceItem),
  lessons: z.array(SourceLesson),
  workedExamples: z.array(SourceWorkedExample),
  misconceptions: SourceMisconceptions,
});

export interface UnitSource {
  unit: z.infer<typeof SourceUnit>;
  items: SourceItem[];
  lessons: z.infer<typeof SourceLesson>[];
  workedExamples: z.infer<typeof SourceWorkedExample>[];
  misconceptions: z.infer<typeof SourceMisconceptions>;
}
