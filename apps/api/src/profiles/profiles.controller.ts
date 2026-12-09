import { Body, Controller, HttpCode, Inject, Post } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { randomUUID } from 'node:crypto';
import { CreateProfileRequest } from '@chordially/contracts';
import type { CreateProfileResponse } from '@chordially/contracts';
import { fromZod } from '../common/problem.filter';
import { CONFIG, STORE } from '../common/tokens';
import type { AppConfig } from '../config/config';
import { TokenService } from '../auth/token.service';
import type { Store } from '../store/store';

@Controller('v1/profiles')
export class ProfilesController {
  constructor(
    @Inject(STORE) private readonly store: Store,
    @Inject(TokenService) private readonly tokens: TokenService,
    @Inject(CONFIG) _config: AppConfig,
  ) {}

  /** Creates an anonymous profile for a device and returns its bearer token. No personal data is collected. */
  @Post()
  @HttpCode(201)
  @Throttle({ profiles: {} })
  async create(@Body() body: unknown): Promise<CreateProfileResponse> {
    const parsed = CreateProfileRequest.safeParse(body);
    if (!parsed.success) throw fromZod(parsed.error);
    const profileId = randomUUID();
    await this.store.createProfile(profileId, parsed.data.deviceId);
    const { token, expiresAt } = this.tokens.issue(profileId);
    return { profileId, token, expiresAt: expiresAt.toISOString() };
  }
}
