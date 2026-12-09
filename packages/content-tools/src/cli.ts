import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { z } from 'zod';
import { verifyContentBinding } from '@chordially/extension-math';
import { buildPack, ContentValidationError } from './build';
import type { ExtensionValidator } from './build';
import {
  SourceItem,
  SourceLesson,
  SourceMisconceptions,
  SourceUnit,
  SourceWorkedExample,
} from './source';
import type { UnitSource } from './source';

function arg(name: string): string {
  const i = process.argv.indexOf(`--${name}`);
  const v = i >= 0 ? process.argv[i + 1] : undefined;
  if (!v) throw new Error(`missing --${name}`);
  return resolve(v);
}
const read = <T extends z.ZodTypeAny>(dir: string, file: string, schema: T): z.infer<T> =>
  schema.parse(JSON.parse(readFileSync(join(dir, file), 'utf8')));

function main() {
  const dir = arg('unit');
  const source: UnitSource = {
    unit: read(dir, 'unit.json', SourceUnit),
    items: read(dir, 'items.json', z.array(SourceItem)),
    lessons: read(dir, 'lessons.json', z.array(SourceLesson)),
    workedExamples: read(dir, 'worked-examples.json', z.array(SourceWorkedExample)),
    misconceptions: read(dir, 'misconceptions.json', SourceMisconceptions),
  };
  const epoch = process.env['SOURCE_DATE_EPOCH'];
  // Subject extensions gate publication: the maths verifier must agree with every key in the golden unit.
  const validators: ExtensionValidator[] =
    source.unit.subject.id === 'mathematics' ? [(src) => verifyContentBinding(src.items)] : [];
  const pack = buildPack(source, epoch ? new Date(Number(epoch) * 1000) : new Date(), validators);
  for (const [out, files] of [
    [arg('out-public'), pack.publicFiles],
    [arg('out-keys'), pack.keyFiles],
  ] as const) {
    mkdirSync(out, { recursive: true });
    for (const f of files) writeFileSync(join(out, f.path), f.content);
  }
  console.log(
    `Built ${pack.manifest.packId} (${pack.manifest.status}) hash ${pack.manifest.contentHash.slice(0, 12)}`,
  );
}

try {
  main();
} catch (error) {
  console.error(error instanceof ContentValidationError ? error.message : error);
  process.exit(1);
}
