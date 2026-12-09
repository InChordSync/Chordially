import { Inject, Injectable } from '@nestjs/common';
import { createHmac, timingSafeEqual } from 'node:crypto';
import { CLOCK, CONFIG } from '../common/tokens';
import type { Clock } from '../common/clock';
import type { AppConfig } from '../config/config';

/** Token epoch (SAD 12.2, 16.13.6). Reserved in R0: every token carries it, nothing rejects on it until R1. */
export const TOKEN_EPOCH = 0;

/** Compact HMAC-signed bearer token: base64url(payload).base64url(hmac-sha256). Identifies an anonymous profile. */
@Injectable()
export class TokenService {
  constructor(
    @Inject(CONFIG) private readonly config: AppConfig,
    @Inject(CLOCK) private readonly clock: Clock,
  ) {}

  issue(profileId: string): { token: string; expiresAt: Date } {
    const expiresAt = new Date(
      this.clock.now().getTime() + this.config.TOKEN_TTL_DAYS * 86_400_000,
    );
    const payload = Buffer.from(
      JSON.stringify({ pid: profileId, exp: expiresAt.getTime(), epoch: TOKEN_EPOCH }),
    ).toString('base64url');
    return { token: `${payload}.${this.sign(payload)}`, expiresAt };
  }

  verify(token: string): string | null {
    const [payload, signature, extra] = token.split('.');
    if (!payload || !signature || extra !== undefined) return null;
    const expected = Buffer.from(this.sign(payload));
    const actual = Buffer.from(signature);
    if (expected.length !== actual.length || !timingSafeEqual(expected, actual)) return null;
    try {
      const { pid, exp } = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as {
        pid?: unknown;
        exp?: unknown;
      };
      if (typeof pid !== 'string' || typeof exp !== 'number' || exp <= this.clock.now().getTime())
        return null;
      return pid;
    } catch {
      return null;
    }
  }

  private sign(payload: string) {
    return createHmac('sha256', this.config.TOKEN_SECRET).update(payload).digest('base64url');
  }
}
