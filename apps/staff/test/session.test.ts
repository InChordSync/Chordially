import { describe, expect, it } from 'vitest';
import { memorySessionStore } from '../src/lib/session';
import { safeReturn } from '../src/routes/return';

describe('session store', () => {
  it('holds the token in memory and never in web storage', () => {
    window.sessionStorage.clear();
    window.localStorage.clear();
    const s = memorySessionStore();
    s.write({ token: 't', expiresAt: new Date(Date.now() + 60_000).toISOString() });
    expect(s.read()?.token).toBe('t');
    expect(window.localStorage.length).toBe(0);
    expect(window.sessionStorage.length).toBe(0);
  });
  it('discards a token that is already past its expiry', () => {
    const s = memorySessionStore({
      token: 't',
      expiresAt: new Date(Date.now() - 1000).toISOString(),
    });
    expect(s.read()).toBeNull();
  });
  it('clears', () => {
    const s = memorySessionStore();
    s.write({ token: 't', expiresAt: new Date(Date.now() + 60_000).toISOString() });
    s.clear();
    expect(s.read()).toBeNull();
  });
});

describe('safeReturn', () => {
  it('only honours same-app absolute paths', () => {
    expect(safeReturn('/studio?subject=x')).toBe('/studio?subject=x');
    expect(safeReturn('https://evil.example')).toBe('/');
    expect(safeReturn('//evil.example')).toBe('/');
    expect(safeReturn('/sign-in')).toBe('/');
    expect(safeReturn('/mfa')).toBe('/');
    expect(safeReturn(undefined)).toBe('/');
  });
});
