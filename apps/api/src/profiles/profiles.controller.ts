import { AuditService } from '../audit/audit.service';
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
import {
  CreateProfileRequest,
  RegisterDeviceRequest,
  RenewDeviceRequest,
} from '@chordially/contracts';
import type { CreateProfileResponse } from '@chordially/contracts';
import { fromZod } from '../common/problem.filter';
import { STORE } from '../common/tokens';
import { AuthGuard } from '../auth/auth.guard';
import { EntitlementGuard, RequiresEntitlement } from '../entitlements/entitlements';
import type { AuthedRequest } from '../auth/auth.guard';
import { TokenService } from '../auth/token.service';
import { randomToken, sha256 } from '../platform/crypto';
import type { Store } from '../store/store';
import { DeviceCredentialService } from './device-credential.service';

@Controller('v1/profiles')
export class ProfilesController {
  constructor(
    @Inject(STORE) private readonly store: Store,
    @Inject(TokenService) private readonly tokens: TokenService,
  ) {}

  /**
   * Creates an anonymous profile for a device and returns its bearer token and a device secret. A device id that is
   * already registered gets 409 and no credential: an identifier is never proof of ownership. Use /v1/devices/renew.
   */
  @Post()
  @HttpCode(201)
  @Throttle({ profiles: {} })
  async create(@Body() body: unknown): Promise<CreateProfileResponse> {
    const parsed = CreateProfileRequest.safeParse(body);
    if (!parsed.success) throw fromZod(parsed.error);
    const profileId = randomUUID();
    const deviceSecret = randomToken(32);
    const created = await this.store.createProfile(
      profileId,
      parsed.data.deviceId,
      sha256(deviceSecret),
    );
    if (!created) throw new ConflictException('Device is already registered');
    const { token, expiresAt } = this.tokens.issue(profileId, { deviceId: parsed.data.deviceId });
    return { profileId, token, expiresAt: expiresAt.toISOString(), deviceSecret };
  }
}

/** Renewal of a device credential. No bearer token: the proof is in the body. */
@Controller('v1/devices')
export class DeviceCredentialsController {
  constructor(@Inject(DeviceCredentialService) private readonly devices: DeviceCredentialService) {}

  @Post('renew')
  @HttpCode(200)
  @Throttle({ profiles: {} })
  async renew(@Body() body: unknown): Promise<CreateProfileResponse> {
    const parsed = RenewDeviceRequest.safeParse(body);
    if (!parsed.success) throw fromZod(parsed.error);
    return this.devices.renew(parsed.data);
  }
}

/** Guest device identity: a signed-in profile registers a further device. A device id belongs to one profile for good. */
@Controller('v1/devices')
@UseGuards(AuthGuard, EntitlementGuard)
@RequiresEntitlement('free')
export class DevicesController {
  constructor(
    @Inject(STORE) private readonly store: Store,
    @Inject(AuditService) private readonly audit: AuditService,
  ) {}

  @Post()
  @HttpCode(204)
  async register(@Body() body: unknown, @Req() req: AuthedRequest) {
    const parsed = RegisterDeviceRequest.safeParse(body);
    if (!parsed.success) throw fromZod(parsed.error);
    if (!(await this.store.addDevice(req.profileId as string, parsed.data.deviceId)))
      throw new ConflictException('Device belongs to another profile');
    // An unlinked device stays unlinked: registering it again never revives it. The owner links a new device instead.
    if ((await this.store.getDevice(parsed.data.deviceId))?.revokedAt)
      throw new ConflictException('Device was unlinked');
    // The link is auditable. A device named as replaced is recorded only if it is one of this learner's own: the
    // claim grants nothing, and a device that is not theirs is silently left out so it cannot be probed.
    const replaces = parsed.data.replacesDeviceId;
    const replaced = replaces
      ? await this.store.deviceStanding(req.profileId as string, replaces)
      : undefined;
    await this.audit.record({
      actorType: req.accountId ? 'learner' : 'anonymous',
      actorId: req.accountId ?? null,
      action: 'device.linked',
      targetType: 'device',
      targetId: parsed.data.deviceId,
      metadata: {
        profileId: req.profileId as string,
        ...(replaced && replaces
          ? { replaces, replacedUnlinked: replaced.revokedAt !== null }
          : {}),
      },
    });
  }
}
