import { Inject, Injectable } from '@nestjs/common';
import type { UnitSource } from '@chordially/content-tools';
import { PackItems, PackKeys, PackManifest, PackUnit } from '@chordially/contracts';
import type { ItemKey, PackItem } from '@chordially/contracts';
import { AuditService } from '../audit/audit.service';
import { canonical, sha256Hex } from '../common/canonical';
import { CONTENT_STORE } from '../common/tokens';
import { buildReleasePack } from '../lifecycle/analysis';
import type { ContentStore, Environment } from '../lifecycle/content.store';

/** Why a unit cannot be served. `no_release` is a normal state; every other code means the stored state is inconsistent. */
export type Unavailable =
  | 'no_release'
  | 'release_missing'
  | 'release_withdrawn'
  | 'release_mismatch'
  | 'version_missing'
  | 'version_not_published'
  | 'version_mismatch'
  | 'not_approved'
  | 'hash_mismatch';

export class ContentUnavailable extends Error {
  constructor(public readonly code: Unavailable) {
    super(code);
  }
  get inconsistent() {
    return this.code !== 'no_release';
  }
}

export const PACK_FILES = ['unit.json', 'items.json'] as const;
export type PackFile = (typeof PACK_FILES)[number];

/** A release's pack, built from the exact version the release references. Immutable. */
export interface ServedRelease {
  releaseId: string;
  sequence: number;
  environment: Environment;
  subjectId: string;
  unitId: string;
  versionId: string;
  contentHash: string;
  /** When the version became available (server-observed); the lower bound for evidence on its items. */
  publishedAt: Date;
  /**
   * Per item: the first time an identical item version was published in any release of the unit. A device could not
   * have shown the item earlier (SAD 14.11), and an item carried unchanged into a later version keeps its earlier
   * time, so answers given before that later release are not wrongly rejected.
   */
  itemPublishedAt: Map<string, Date>;
  manifest: PackManifest;
  files: Record<PackFile, string>;
  unit: PackUnit;
  items: PackItem[];
  keys: ItemKey[];
}

/**
 * Resolves what a learner may receive: the pack of the release an environment's pointer names, after checking that the
 * pointer, the release and the approved version agree with one another (SAD 12.7, 16.4, 16.13).
 */
@Injectable()
export class ReleaseServingService {
  // Releases are immutable, so a verified build is reusable. The key includes the content hash.
  private readonly built = new Map<string, Omit<ServedRelease, 'environment'>>();

  private readonly lastRefusal = new Map<string, number>();

  constructor(
    @Inject(CONTENT_STORE) private readonly store: ContentStore,
    @Inject(AuditService) private readonly audit: AuditService,
  ) {}

  async resolve(
    environment: Environment,
    subjectId: string,
    unitId: string,
  ): Promise<ServedRelease> {
    // A pointer can move between reading it and reading its release. One retry follows the move; a state that is
    // still inconsistent on the second read is refused.
    for (let attempt = 0; ; attempt += 1) {
      const pointer = await this.store.getPointer(subjectId, unitId, environment);
      try {
        return await this.serve(environment, subjectId, unitId, pointer?.releaseId ?? null);
      } catch (e) {
        if (!(e instanceof ContentUnavailable) || !e.inconsistent) throw e;
        const now = await this.store.getPointer(subjectId, unitId, environment);
        if (attempt === 0 && (now?.releaseId ?? null) !== (pointer?.releaseId ?? null)) continue;
        // Audited once a minute per target and cause, so a broken pointer cannot flood the log with every request.
        const key = `${subjectId}/${unitId}/${environment}:${e.code}`;
        const last = this.lastRefusal.get(key) ?? 0;
        if (Date.now() - last < 60_000) throw e;
        this.lastRefusal.set(key, Date.now());
        await this.audit.record({
          actorType: 'system',
          actorId: null,
          action: 'content.serve.refused',
          targetType: 'content_pointer',
          targetId: `${subjectId}/${unitId}/${environment}`,
          metadata: { code: e.code, releaseId: pointer?.releaseId ?? null },
        });
        throw e;
      }
    }
  }

  /**
   * One specific release of a unit, read-only and immutable, for marking evidence that names it. It is checked exactly
   * like the live release (approved version, matching hash, not withdrawn) but is not audited as a serving refusal:
   * a record naming a bad release is the record's problem, not an inconsistent pointer.
   */
  serveRelease(
    environment: Environment,
    subjectId: string,
    unitId: string,
    releaseId: string,
  ): Promise<ServedRelease> {
    return this.serve(environment, subjectId, unitId, releaseId);
  }

  /**
   * A specific release by its id alone, served as the unit it belongs to. Evidence and lesson records name only a
   * release, and a learner may be working in any unit this deployment serves.
   */
  async serveReleaseById(environment: Environment, releaseId: string): Promise<ServedRelease> {
    const rel = await this.store.getRelease(releaseId);
    if (!rel) throw new ContentUnavailable('release_missing');
    return this.serve(environment, rel.subjectId, rel.unitId, releaseId);
  }

  private async serve(
    environment: Environment,
    subjectId: string,
    unitId: string,
    releaseId: string | null,
  ): Promise<ServedRelease> {
    if (!releaseId) throw new ContentUnavailable('no_release');
    const rel = await this.store.getRelease(releaseId);
    if (!rel) throw new ContentUnavailable('release_missing');
    if (rel.subjectId !== subjectId || rel.unitId !== unitId || rel.sequence < 1)
      throw new ContentUnavailable('release_mismatch');
    if (rel.withdrawnAt) throw new ContentUnavailable('release_withdrawn');
    const version = await this.store.getVersion(rel.versionId);
    if (!version) throw new ContentUnavailable('version_missing');
    if (
      version.subjectId !== subjectId ||
      version.unitId !== unitId ||
      version.contentHash !== rel.contentHash
    )
      throw new ContentUnavailable('version_mismatch');
    if (version.state !== 'published') throw new ContentUnavailable('version_not_published');
    // Defence in depth for the two-person rule: content served to learners was approved and published by people other
    // than its author.
    if (
      !version.decidedBy ||
      !version.publishedBy ||
      version.decidedBy === version.authorId ||
      version.publishedBy === version.authorId
    )
      throw new ContentUnavailable('not_approved');

    const cacheKey = `${rel.id}:${rel.contentHash}`;
    let base = this.built.get(cacheKey);
    if (!base) {
      if (sha256Hex(canonical(version.source)) !== rel.contentHash)
        throw new ContentUnavailable('hash_mismatch');
      // Content approved through the lifecycle is served as approved; only the seeded fixtures keep the status they declare.
      const approved = !version.decidedBy.startsWith('system:');
      const pack = buildReleasePack(
        version.source,
        rel.createdAt,
        approved ? 'approved' : undefined,
      );
      const file = (name: string) =>
        (pack.publicFiles.find((f) => f.path === name) as { content: string }).content;
      const files = { 'unit.json': file('unit.json'), 'items.json': file('items.json') };
      const keys = PackKeys.parse(
        JSON.parse(
          (pack.keyFiles.find((f) => f.path === 'keys.json') as { content: string }).content,
        ),
      ).keys;
      const itemPublishedAt = await this.firstPublished(subjectId, unitId, version.source);
      base = {
        releaseId: rel.id,
        itemPublishedAt,
        sequence: rel.sequence,
        subjectId,
        unitId,
        versionId: version.id,
        contentHash: rel.contentHash,
        publishedAt: version.publishedAt ?? rel.createdAt,
        manifest: pack.manifest,
        files,
        unit: PackUnit.parse(JSON.parse(files['unit.json'])),
        items: PackItems.parse(JSON.parse(files['items.json'])).items,
        keys,
      };
      // Bounded: a release is immutable, but a long-lived process should not keep every build it ever made.
      if (this.built.size >= 32) this.built.delete(this.built.keys().next().value as string);
      this.built.set(cacheKey, base);
    }
    // The sequence in the manifest is the release's own, read from the release row on every call.
    const manifest: PackManifest = PackManifest.parse({
      ...base.manifest,
      release: { id: rel.id, sequence: rel.sequence, environment },
    });
    return { ...base, environment, sequence: rel.sequence, manifest };
  }

  private async firstPublished(subjectId: string, unitId: string, source: unknown) {
    const items = (source as UnitSource).items;
    const first = new Map<string, Date>();
    const mine = new Map(items.map((i) => [i.id, canonical(i)]));
    // Immutable inputs: a version's publication time never changes, and later versions can only add later times.
    for (const v of await this.store.listVersions(subjectId)) {
      if (v.unitId !== unitId || !v.publishedAt) continue;
      for (const i of (v.source as UnitSource).items) {
        if (mine.get(i.id) !== canonical(i)) continue;
        const at = first.get(i.id);
        if (!at || v.publishedAt < at) first.set(i.id, v.publishedAt);
      }
    }
    return first;
  }
}
