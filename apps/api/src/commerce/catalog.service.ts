import { Inject, Injectable } from '@nestjs/common';
import { CONFIG, CONTENT_STORE } from '../common/tokens';
import type { AppConfig } from '../config/config';
import type { ContentStore } from '../lifecycle/content.store';

export interface CatalogSubject {
  subjectId: string;
  name: string;
  /** Units a learner can open now in this deployment. */
  units: { unitId: string; title: string }[];
}

/**
 * The subjects the platform knows, taken from releases: there is no separate subject list to keep in step. Only names
 * and unit titles are read here, never lessons or questions.
 */
@Injectable()
export class CatalogService {
  constructor(
    @Inject(CONFIG) private readonly config: AppConfig,
    @Inject(CONTENT_STORE) private readonly content: ContentStore,
  ) {}

  async subjects(): Promise<CatalogSubject[]> {
    const out = new Map<string, CatalogSubject>();
    const pointers = await this.content.listAllPointers();
    // Live units first, so a subject with only staging releases is still listed, with no released unit.
    for (const p of pointers) {
      if (!p.releaseId) continue;
      const release = await this.content.getRelease(p.releaseId);
      const version = release && (await this.content.getVersion(release.versionId));
      if (!release || !version) continue;
      // Publication validates a source, but one unreadable release must not take pricing and every subject down.
      const unit = (
        version.source as { unit?: { title?: string; subject?: { name?: string } } } | null
      )?.unit;
      if (!unit?.title || !unit.subject?.name) continue;
      const s = out.get(p.subjectId) ?? {
        subjectId: p.subjectId,
        name: unit.subject.name,
        units: [],
      };
      if (p.environment === this.config.CONTENT_ENVIRONMENT && !release.withdrawnAt)
        s.units.push({ unitId: p.unitId, title: unit.title });
      out.set(p.subjectId, s);
    }
    for (const s of out.values()) s.units.sort((a, b) => a.unitId.localeCompare(b.unitId));
    return [...out.values()].sort((a, b) => a.name.localeCompare(b.name));
  }
}
