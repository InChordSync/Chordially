import { Inject, Injectable } from '@nestjs/common';
import type { ItemKey, PackItem, PackManifest, PackUnit } from '@chordially/contracts';
import { CONFIG } from '../common/tokens';
import type { AppConfig } from '../config/config';
import { ContentUnavailable, ReleaseServingService } from '../distribution/release-serving.service';
import type { ServedRelease, Unavailable } from '../distribution/release-serving.service';

export interface UnitRef {
  subjectId: string;
  unitId: string;
}

/** The content the server marks and projects against: one verified release, read-only. */
export class ActiveContent {
  readonly subjectId: string;
  readonly unitId: string;
  readonly manifest: PackManifest;
  readonly unit: PackUnit;
  readonly releaseId: string;
  readonly sequence: number;
  private readonly items = new Map<string, PackItem>();
  private readonly keys = new Map<string, ItemKey>();

  constructor(private readonly served: ServedRelease) {
    this.subjectId = served.subjectId;
    this.unitId = served.unitId;
    this.manifest = served.manifest;
    this.unit = served.unit;
    this.releaseId = served.releaseId;
    this.sequence = served.sequence;
    for (const i of served.items) this.items.set(i.id, i);
    for (const k of served.keys) this.keys.set(k.itemId, k);
  }

  allKeys(): ItemKey[] {
    return [...this.keys.values()];
  }
  /** Release facts for an item: when it became available (server-observed) and whether it is withdrawn. */
  release(itemId: string): { publishedAt: Date; withdrawn: boolean } | undefined {
    return this.items.has(itemId)
      ? {
          publishedAt: this.served.itemPublishedAt.get(itemId) ?? this.served.publishedAt,
          withdrawn: false,
        }
      : undefined;
  }
  item(id: string) {
    return this.items.get(id);
  }
  key(id: string) {
    return this.keys.get(id);
  }
  objectiveOf(itemId: string) {
    return this.items.get(itemId)?.objectiveId;
  }
}

/**
 * Gives services the release this deployment currently serves. Nothing is read from files: if no verified release is
 * live for the unit, `active()` is null and callers fail safe.
 */
@Injectable()
export class ContentRepository {
  constructor(
    @Inject(CONFIG) private readonly config: AppConfig,
    @Inject(ReleaseServingService) private readonly serving: ReleaseServingService,
  ) {}

  /**
   * A specific release, served as the unit it belongs to, or why it cannot be used. Never a different release. The
   * caller decides whether the release is one it may use for the unit's live content.
   */
  async byRelease(releaseId: string): Promise<ActiveContent | { unavailable: Unavailable }> {
    try {
      return new ActiveContent(
        await this.serving.serveReleaseById(this.config.CONTENT_ENVIRONMENT, releaseId),
      );
    } catch (e) {
      if (e instanceof ContentUnavailable) return { unavailable: e.code };
      throw e;
    }
  }

  /** The live release of a unit, or of the deployment's own unit when none is named. */
  async active(unit?: UnitRef): Promise<ActiveContent | null> {
    try {
      return new ActiveContent(
        await this.serving.resolve(
          this.config.CONTENT_ENVIRONMENT,
          unit?.subjectId ?? this.config.ACTIVE_SUBJECT_ID,
          unit?.unitId ?? this.config.ACTIVE_UNIT_ID,
        ),
      );
    } catch (e) {
      if (e instanceof ContentUnavailable) return null;
      throw e;
    }
  }
}
