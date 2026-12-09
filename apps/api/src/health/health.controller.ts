import { Controller, Get, Inject, ServiceUnavailableException } from '@nestjs/common';
import { SkipThrottle } from '@nestjs/throttler';
import { STORE } from '../common/tokens';
import { ContentRepository } from '../content/content.repository';
import type { Store } from '../store/store';

@Controller('v1/health')
@SkipThrottle({ default: true, profiles: true })
export class HealthController {
  constructor(
    @Inject(STORE) private readonly store: Store,
    @Inject(ContentRepository) private readonly content: ContentRepository,
  ) {}

  @Get()
  live() {
    return { status: 'ok' };
  }

  @Get('ready')
  async ready() {
    try {
      await this.store.ping();
    } catch {
      throw new ServiceUnavailableException('Database unavailable');
    }
    const active = await this.content.active();
    return {
      status: 'ready',
      pack: active?.manifest.packId ?? null,
      packStatus: active?.manifest.status ?? null,
      release: active ? { id: active.releaseId, sequence: active.sequence } : null,
    };
  }
}
