import { join } from 'node:path';
import { createRequire } from 'node:module';
import { describe, expect, it } from 'vitest';

const root = join(__dirname, '../../..');
const { ESLint } = createRequire(join(root, 'package.json'))('eslint') as typeof import('eslint');

async function lint(filePath: string, code: string) {
  const eslint = new ESLint({ cwd: root });
  const [result] = await eslint.lintText(code, { filePath: join(root, filePath) });
  return (result?.messages ?? []).filter((m) => m.ruleId === 'no-restricted-imports');
}

/** The architecture rules are enforced by lint; these tests prove the rules actually reject what they should. */
describe('architecture boundaries', () => {
  it('the core cannot import a subject extension', async () => {
    expect(
      await lint(
        'packages/mastery-engine/src/x.ts',
        "import { mathExtension } from '@chordially/extension-math';\nexport const a = mathExtension;\n",
      ),
    ).toHaveLength(1);
    expect(
      await lint(
        'packages/content-tools/src/x.ts',
        "import { fixtureExtension } from '@chordially/extension-fixture';\nexport const a = fixtureExtension;\n",
      ),
    ).toHaveLength(1);
  });
  it('the core may use the extension SDK', async () => {
    expect(
      await lint(
        'packages/content-tools/src/x.ts',
        "import type { SubjectExtension } from '@chordially/extension-sdk';\nexport type A = SubjectExtension;\n",
      ),
    ).toHaveLength(0);
  });
  it('contracts depends on nothing else in the workspace', async () => {
    expect(
      await lint(
        'packages/contracts/src/x.ts',
        "import { mark } from '@chordially/assessment-core';\nexport const a = mark;\n",
      ),
    ).toHaveLength(1);
  });
  it('the web app cannot import the API or the database client', async () => {
    expect(
      await lint('apps/web/src/x.ts', "import x from '@chordially/api';\nexport default x;\n"),
    ).toHaveLength(1);
    expect(
      await lint(
        'apps/web/src/x.ts',
        "import { PrismaClient } from '@prisma/client';\nexport const a = PrismaClient;\n",
      ),
    ).toHaveLength(1);
  });
  it('only the Prisma adapters import the database client in the API', async () => {
    const code = "import { PrismaClient } from '@prisma/client';\nexport const a = PrismaClient;\n";
    expect(await lint('apps/api/src/common/x.ts', code)).toHaveLength(1);
    expect(await lint('apps/api/src/store/prisma.store.ts', code)).toHaveLength(0);
  });
  it('the API may use subject extensions (it is a composition root)', async () => {
    expect(
      await lint(
        'apps/api/src/lifecycle/x.ts',
        "import { mathExtension } from '@chordially/extension-math';\nexport const a = mathExtension;\n",
      ),
    ).toHaveLength(0);
  });
});
