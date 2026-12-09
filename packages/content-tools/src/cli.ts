import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { z } from 'zod';
import { pathToFileURL } from 'node:url';
import type { SubjectExtension } from '@chordially/extension-sdk';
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

/** Extensions are loaded by path, so this tool stays subject-blind: it knows the SDK contract, not any subject. */
function args(name: string): string[] {
  const out: string[] = [];
  process.argv.forEach((a, i) => {
    if (a === `--${name}` && process.argv[i + 1]) out.push(resolve(process.argv[i + 1] as string));
  });
  return out;
}
async function loadExtensions(paths: string[]): Promise<SubjectExtension[]> {
  return Promise.all(
    paths.map(async (p) => {
      const mod = (await import(pathToFileURL(p).href)) as { extension?: SubjectExtension };
      if (!mod.extension) throw new Error(`${p} does not export "extension"`);
      return mod.extension;
    }),
  );
}

async function main() {
  const dir = arg('unit');
  const source: UnitSource = {
    unit: read(dir, 'unit.json', SourceUnit),
    items: read(dir, 'items.json', z.array(SourceItem)),
    lessons: read(dir, 'lessons.json', z.array(SourceLesson)),
    workedExamples: read(dir, 'worked-examples.json', z.array(SourceWorkedExample)),
    misconceptions: read(dir, 'misconceptions.json', SourceMisconceptions),
  };
  const epoch = process.env['SOURCE_DATE_EPOCH'];
  // Subject extensions gate publication: the subject's checks must pass for every item in the unit.
  const extensions = await loadExtensions(args('extension'));
  const validators: ExtensionValidator[] = extensions
    .filter((e) => e.id === source.unit.subject.id)
    .flatMap((e) => e.contentChecks)
    .map((check) => (src) => check(src));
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

main().catch((error) => {
  console.error(error instanceof ContentValidationError ? error.message : error);
  process.exit(1);
});
