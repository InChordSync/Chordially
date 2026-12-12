import { Inject, Injectable, OnModuleInit } from '@nestjs/common';
import { loadUnitSource } from '@chordially/content-tools';
import { CONFIG } from '../common/tokens';
import type { AppConfig } from '../config/config';
import { LifecycleService } from '../lifecycle/lifecycle.service';

/** Development and test only (refused by config in production): gives an empty database a first release to serve. */
@Injectable()
export class ContentSeeder implements OnModuleInit {
  constructor(
    @Inject(CONFIG) private readonly config: AppConfig,
    @Inject(LifecycleService) private readonly lifecycle: LifecycleService,
  ) {}

  async onModuleInit() {
    if (!this.config.CONTENT_SEED_DIR) return;
    const at = this.config.CONTENT_SEED_PUBLISHED_AT;
    // One directory, or several separated by commas (development only: lets a local database hold several units).
    for (const dir of this.config.CONTENT_SEED_DIR.split(',')
      .map((d) => d.trim())
      .filter(Boolean))
      await this.lifecycle.seed(loadUnitSource(dir), at ? new Date(at) : undefined);
  }
}
