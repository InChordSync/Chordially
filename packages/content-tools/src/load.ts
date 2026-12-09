import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { z } from 'zod';
import {
  SourceItem,
  SourceLesson,
  SourceMisconceptions,
  SourceUnit,
  SourceWorkedExample,
} from './source';
import type { UnitSource } from './source';

/** Reads a unit source directory (unit, items, lessons, worked examples, misconceptions) and validates its shape. */
export function loadUnitSource(dir: string): UnitSource {
  const read = <T extends z.ZodTypeAny>(file: string, schema: T): z.infer<T> =>
    schema.parse(JSON.parse(readFileSync(join(dir, file), 'utf8')));
  return {
    unit: read('unit.json', SourceUnit),
    items: read('items.json', z.array(SourceItem)),
    lessons: read('lessons.json', z.array(SourceLesson)),
    workedExamples: read('worked-examples.json', z.array(SourceWorkedExample)),
    misconceptions: read('misconceptions.json', SourceMisconceptions),
  };
}
