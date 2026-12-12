import { describe, expect, it } from 'vitest';
import { resolveEntry } from '../src/lib/entry';

const at = (pathname: string, hash = '', search = '') => ({ pathname, hash, search });

describe('which page a URL opens', () => {
  it('shows the landing page at "/" and the app at "/app/"', () => {
    expect(resolveEntry(at('/'))).toEqual({ kind: 'landing' });
    expect(resolveEntry(at('/', '#how'))).toEqual({ kind: 'landing' });
    expect(resolveEntry(at('/app/'))).toEqual({ kind: 'app' });
    expect(resolveEntry(at('/app/', '#/practise/QE1'))).toEqual({ kind: 'app' });
  });

  it('keeps old app links working: /#/route goes to /app/#/route', () => {
    expect(resolveEntry(at('/', '#/practise/QE1'))).toEqual({
      kind: 'redirect',
      to: '/app/#/practise/QE1',
    });
    expect(resolveEntry(at('/', '#/'))).toEqual({ kind: 'redirect', to: '/app/#/' });
    expect(resolveEntry(at('/app', '#/account'))).toEqual({
      kind: 'redirect',
      to: '/app/#/account',
    });
  });

  it('sends an installed copy opened at "/" straight to the app, but not a browser tab', () => {
    expect(resolveEntry(at('/'), true)).toEqual({ kind: 'redirect', to: '/app/' });
    expect(resolveEntry(at('/'), false)).toEqual({ kind: 'landing' });
  });

  it('sends the first landing address and unknown paths home', () => {
    expect(resolveEntry(at('/welcome'))).toEqual({ kind: 'redirect', to: '/' });
    expect(resolveEntry(at('/nope/'))).toEqual({ kind: 'redirect', to: '/' });
  });
});
