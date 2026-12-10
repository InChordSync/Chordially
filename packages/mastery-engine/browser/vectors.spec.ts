import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { expect, test } from '@playwright/test';

const here = (p: string) => fileURLToPath(new URL(p, import.meta.url));
const expected = JSON.parse(readFileSync(here('../test/vectors.expected.json'), 'utf8')) as {
  name: string;
  output: string;
}[];

/** The package's own source and the shared vectors, bundled as one script for the page. */
async function bundle(): Promise<string> {
  const result = await build({
    stdin: {
      contents: `
        import * as engine from './src/index.ts';
        import { VECTORS, runVector } from './test/vectors.ts';
        globalThis.__runVectors = () => VECTORS.map((v) => ({ name: v.name, output: runVector(engine, v) }));
      `,
      resolveDir: here('..'),
      loader: 'ts',
    },
    bundle: true,
    format: 'iife',
    platform: 'browser',
    target: 'es2020',
    write: false,
  });
  return result.outputFiles[0]!.text;
}

test('the engine gives the recorded output for every shared vector', async ({
  page,
  browserName,
}) => {
  await page.setContent('<!doctype html><title>mastery vectors</title>');
  await page.addScriptTag({ content: await bundle() });
  const run = await page.evaluate(() => {
    const g = globalThis as unknown as {
      __runVectors: () => { name: string; output: string }[];
    };
    return { results: g.__runVectors(), locale: Intl.Collator().resolvedOptions().locale };
  });
  test.info().annotations.push({ type: 'runtime', description: `${browserName} ${run.locale}` });
  expect(run.results.map((r) => r.name)).toEqual(expected.map((e) => e.name));
  const mismatches = run.results
    .filter((r, i) => r.output !== expected[i]?.output)
    .map((r) => r.name);
  expect(mismatches, 'vectors whose output differs from Node').toEqual([]);
});
