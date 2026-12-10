import { Inject, Injectable } from '@nestjs/common';
import { createHmac, timingSafeEqual } from 'node:crypto';
import { CLOCK, CONFIG } from '../common/tokens';
import type { Clock } from '../common/clock';
import type { AppConfig } from '../config/config';

/** Token epoch (SAD 12.2, 16.13.6). Reserved in R0: every token carries it, nothing rejects on it until R1. */
export const TOKEN_EPOCH = 0;

export interface TokenClaims {
  pid: string;
  exp: number;
  expired: boolean;
  sid?: string;
  did?: string;
}

/** Compact HMAC-signed bearer token: base64url(payload).base64url(hmac-sha256). Identifies an anonymous profile. */
@Injectable()
export class TokenService {
  constructor(
    @Inject(CONFIG) private readonly config: AppConfig,
    @Inject(CLOCK) private readonly clock: Clock,
  ) {}

  /**
   * `sessionId` marks an account session token (checked against the session row on every request); `deviceId` marks a
   * device credential (checked against the device row). `ttlMs` shortens the lifetime for account access tokens.
   */
  issue(
    profileId: string,
    opts: { sessionId?: string; deviceId?: string; ttlMs?: number } = {},
  ): { token: string; expiresAt: Date } {
    const expiresAt = new Date(
      this.clock.now().getTime() + (opts.ttlMs ?? this.config.TOKEN_TTL_DAYS * 86_400_000),
    );
    const payload = Buffer.from(
      JSON.stringify({
        pid: profileId,
        exp: expiresAt.getTime(),
        epoch: TOKEN_EPOCH,
        ...(opts.sessionId ? { sid: opts.sessionId } : {}),
        ...(opts.deviceId ? { did: opts.deviceId } : {}),
      }),
    ).toString('base64url');
    return { token: `${payload}.${this.sign(payload)}`, expiresAt };
  }

  /** The signed claims of a token that has not expired, or null. */
  verifyClaims(token: string, graceMs = 0): TokenClaims | null {
    const [payload, signature, extra] = token.split('.');
    if (!payload || !signature || extra !== undefined) return null;
    const expected = Buffer.from(this.sign(payload));
    const actual = Buffer.from(signature);
    if (expected.length !== actual.length || !timingSafeEqual(expected, actual)) return null;
    try {
      const c = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as Record<
        string,
        unknown
      >;
      if (typeof c['pid'] !== 'string' || typeof c['exp'] !== 'number') return null;
      if (c['exp'] + graceMs <= this.clock.now().getTime()) return null;
      return {
        pid: c['pid'],
        exp: c['exp'],
        expired: c['exp'] <= this.clock.now().getTime(),
        ...(typeof c['sid'] === 'string' ? { sid: c['sid'] } : {}),
        ...(typeof c['did'] === 'string' ? { did: c['did'] } : {}),
      };
    } catch {
      return null;
    }
  }

  verify(token: string): string | null {
    const claims = this.verifyClaims(token);
    return claims && !claims.expired ? claims.pid : null;
  }

  private sign(payload: string) {
    return createHmac('sha256', this.config.TOKEN_SECRET).update(payload).digest('base64url');
  }
}
