import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { commerceSuite } from './commerce.suite';

const base = process.env['TEST_DATABASE_URL'];

/**
 * These tests sell and lock the golden subject, and need its seeded release to be the live one. The other PostgreSQL
 * suites publish, withdraw and replace releases, so this suite gets a schema of its own, migrated from scratch.
 */
function ownSchema(url: string) {
  const own = new URL(url);
  own.searchParams.set('schema', `commerce_${Date.now()}`);
  execFileSync('pnpm', ['exec', 'prisma', 'migrate', 'deploy'], {
    cwd: fileURLToPath(new URL('..', import.meta.url)),
    env: { ...process.env, DATABASE_URL: own.toString() },
    stdio: 'pipe',
  });
  return own.toString();
}

commerceSuite('PostgreSQL', { STORE: 'prisma', DATABASE_URL: base ? ownSchema(base) : '' }, !!base);
