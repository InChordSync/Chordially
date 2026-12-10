import { ConflictException, Inject, Injectable, UnauthorizedException } from '@nestjs/common';
import { timingSafeEqual } from 'node:crypto';
import type { CreateProfileResponse } from '@chordially/contracts';
import { AuditService } from '../audit/audit.service';
import { TokenService } from '../auth/token.service';
import type { Clock } from '../common/clock';
import { CLOCK, CONFIG, STORE } from '../common/tokens';
import type { AppConfig } from '../config/config';
import { randomToken, sha256 } from '../platform/crypto';
import type { Store } from '../store/store';

const same = (a: string, b: string) => {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
};

/**
 * Renews the token of a device that already exists (an expired or lost token). The device id only says which device;
 * the proof is the device secret, or a token this server signed for the same device or profile (valid, or expired by
 * less than the grace period). Anything else is refused with the same answer, so ids cannot be probed.
 */
@Injectable()
export class DeviceCredentialService {
  constructor(
    @Inject(STORE) private readonly store: Store,
    @Inject(TokenService) private readonly tokens: TokenService,
    @Inject(CLOCK) private readonly clock: Clock,
    @Inject(CONFIG) private readonly config: AppConfig,
    @Inject(AuditService) private readonly audit: AuditService,
  ) {}

  async renew(req: {
    deviceId: string;
    deviceSecret?: string | undefined;
    token?: string | undefined;
  }): Promise<CreateProfileResponse> {
    const device = await this.store.getDevice(req.deviceId);
    let proof: 'secret' | 'token' | null = null;
    if (device && !device.revokedAt) {
      if (
        req.deviceSecret &&
        device.secretHash &&
        same(sha256(req.deviceSecret), device.secretHash)
      )
        proof = 'secret';
      else if (req.token) {
        const claims = this.tokens.verifyClaims(
          req.token,
          this.config.DEVICE_RENEWAL_GRACE_DAYS * 86_400_000,
        );
        // An account session token proves a sign-in, not a device, so it is never accepted here.
        if (claims && !claims.sid && (claims.did ? claims.did === device.id : true)) {
          if (claims.pid === device.profileId) proof = 'token';
        }
      }
    }
    if (!device || !proof) {
      await this.audit.record({
        actorType: 'anonymous',
        actorId: null,
        action: 'device.renewal_refused',
        targetType: 'device',
        targetId: req.deviceId,
      });
      throw new UnauthorizedException('Renewal refused');
    }
    // A device whose profile was merged into an account cannot be renewed as a guest: it signs in instead.
    const standing = await this.store.profileStanding(device.profileId);
    if (standing.kind === 'alias')
      throw new ConflictException('Profile was merged into an account: sign in');
    // A device from before device secrets gets one now, once, over this proven channel.
    let deviceSecret: string | undefined;
    if (!device.secretHash) {
      deviceSecret = randomToken(32);
      await this.store.setDeviceSecret(device.id, sha256(deviceSecret));
    }
    const { token, expiresAt } = this.tokens.issue(device.profileId, { deviceId: device.id });
    await this.audit.record({
      actorType: 'anonymous',
      actorId: null,
      action: 'device.renewed',
      targetType: 'device',
      targetId: device.id,
      metadata: { proof, secretIssued: deviceSecret !== undefined },
    });
    return {
      profileId: device.profileId,
      token,
      expiresAt: expiresAt.toISOString(),
      ...(deviceSecret ? { deviceSecret } : {}),
    };
  }
}
