import { describe, expect, it } from 'vitest';
import { CatalogService } from '../src/commerce/catalog.service';

describe('subject catalogue', () => {
  it('skips a release it cannot read instead of failing for every subject', async () => {
    const sources: Record<string, unknown> = {
      good: { unit: { title: 'Atoms', subject: { name: 'Chemistry' } } },
      odd: { a: [1, 2] },
      empty: null,
    };
    const content = {
      listAllPointers: async () =>
        Object.keys(sources).map((id) => ({
          subjectId: id,
          unitId: `${id}.unit`,
          releaseId: id,
          environment: 'production',
        })),
      getRelease: async (id: string) => ({ versionId: id }),
      getVersion: async (id: string) => ({ source: sources[id] }),
    };
    const catalog = new CatalogService(
      { CONTENT_ENVIRONMENT: 'production' } as never,
      content as never,
    );
    expect(await catalog.subjects()).toEqual([
      { subjectId: 'good', name: 'Chemistry', units: [{ unitId: 'good.unit', title: 'Atoms' }] },
    ]);
  });
});
