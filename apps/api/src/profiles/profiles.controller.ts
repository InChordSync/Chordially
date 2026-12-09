import {
  Body,
  ConflictException,
  Controller,
  HttpCode,
  Inject,
  Post,
  Req,
  UseGuards,
} from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { randomUUID } from 'node:crypto';
import { CreateProfileRequest, RegisterDeviceRequest } from '@chordially/contracts';
import type { CreateProfileResponse } from '@chordially/contracts';
import { fromZod } from '../common/problem.filter';
import { CONFIG, STORE } from '../common/tokens';
import type { AppConfig } from '../config/config';
import { AuthGuard } from '../auth/auth.guard';
import { EntitlementGuard, RequiresEntitlement } from '../entitlements/entitlements';
import type { AuthedRequest } from '../auth/auth.guard';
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

/** Guest device identity: a signed-in profile registers a further device. A device id belongs to one profile for good. */
@Controller('v1/devices')
@UseGuards(AuthGuard, EntitlementGuard)
@RequiresEntitlement('free')
export class DevicesController {
  constructor(@Inject(STORE) private readonly store: Store) {}

  @Post()
  @HttpCode(204)
  async register(@Body() body: unknown, @Req() req: AuthedRequest) {
    const parsed = RegisterDeviceRequest.safeParse(body);
    if (!parsed.success) throw fromZod(parsed.error);
    if (!(await this.store.addDevice(req.profileId as string, parsed.data.deviceId)))
      throw new ConflictException('Device belongs to another profile');
  }
}
