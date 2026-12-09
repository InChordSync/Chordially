import { randomUUID } from 'node:crypto';
import { PrismaClient } from '@prisma/client';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const url = process.env['TEST_DATABASE_URL'];

/**
 * NP-S1 (SAD 12.12.6): adding stimulus storage must not rewrite existing content.version rows.
 * Runs in a throwaway schema holding a copy of the real table, so it never locks tables other tests are using.
 */
(url ? describe : describe.skip)(
  'non-preclusion: Stimulus migration dry run (disposable schema)',
  () => {
    let db: PrismaClient;
    const schema = `np_${randomUUID().replace(/-/g, '').slice(0, 10)}`;
    beforeAll(async () => {
      db = new PrismaClient({ datasources: { db: { url: url as string } } });
      await db.$executeRawUnsafe(`CREATE SCHEMA ${schema}`);
      await db.$executeRawUnsafe(
        `CREATE TABLE ${schema}."ContentVersion" (LIKE public."ContentVersion" INCLUDING ALL)`,
      );
    });
    afterAll(async () => {
      await db.$executeRawUnsafe(`DROP SCHEMA ${schema} CASCADE`);
      await db.$disconnect();
    });

    it('NP-S1: item_stimulus_link and a stimulus kind are additive; existing ContentVersion rows are untouched', async () => {
      const id = randomUUID();
      await db.$executeRawUnsafe(
        `INSERT INTO ${schema}."ContentVersion"
         (id, "subjectId", "unitId", label, state, "contentHash", source, validation, "authorId", "createdAt")
       VALUES ('${id}', 's-np', 'u', '1', 'draft', 'h', '{}'::jsonb, '{"ok":true,"problems":[]}'::jsonb, 'a', now())`,
      );
      const read = () =>
        db.$queryRawUnsafe<{ xmin: string; ctid: string }[]>(
          `SELECT xmin::text AS xmin, ctid::text AS ctid FROM ${schema}."ContentVersion" WHERE id = '${id}'`,
        );
      const before = await read();
      await db.$executeRawUnsafe(`CREATE TABLE ${schema}."ItemStimulusLink" (
      "itemId" TEXT NOT NULL, "stimulusVersionId" UUID NOT NULL, "position" INTEGER NOT NULL,
      PRIMARY KEY ("itemId", "stimulusVersionId"))`);
      await db.$executeRawUnsafe(`ALTER TABLE ${schema}."ContentVersion" ADD COLUMN "kind" TEXT`);
      // A nullable ADD COLUMN is metadata-only: the row keeps its transaction id and physical position.
      expect(await read()).toEqual(before);
    });
  },
);
