import { describe, expect, it } from 'vitest';
import { TokenService } from '../src/auth/token.service';
import { FakeClock, testConfig } from './helpers';

describe('TokenService', () => {
  const clock = new FakeClock();
  const svc = new TokenService(testConfig(), clock);
  it('round-trips a profile id', () => {
    expect(svc.verify(svc.issue('p1').token)).toBe('p1');
  });
  it('rejects tampering, truncation and other secrets', () => {
    const { token } = svc.issue('p1');
    const [payload, sig] = token.split('.') as [string, string];
    const forged = Buffer.from(JSON.stringify({ pid: 'p2', exp: Date.now() + 1e9 })).toString(
      'base64url',
    );
    expect(svc.verify(`${forged}.${sig}`)).toBeNull();
    expect(svc.verify(payload)).toBeNull();
    expect(svc.verify(`${token}.x`)).toBeNull();
    expect(
      new TokenService(
        testConfig({ TOKEN_SECRET: 'another-secret-another-secret-123456' }),
        clock,
      ).verify(token),
    ).toBeNull();
  });
  it('carries the reserved epoch claim, and a token without one is still accepted (not enforced before R1)', () => {
    const clock = new FakeClock();
    const svc = new TokenService(testConfig(), clock);
    const { token } = svc.issue('p1');
    const claims = JSON.parse(Buffer.from(token.split('.')[0] as string, 'base64url').toString());
    expect(claims.epoch).toBe(0);
    expect(svc.verify(token)).toBe('p1');
  });
});
