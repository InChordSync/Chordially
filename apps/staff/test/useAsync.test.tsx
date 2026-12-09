import { act, renderHook, waitFor } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { useAsync } from '../src/lib/useAsync';

describe('useAsync', () => {
  it('never shows the previous key’s data for a new key', async () => {
    const seen: string[] = [];
    const { result, rerender } = renderHook(
      ({ id }) => {
        const r = useAsync(async () => `data-${id}`, id);
        seen.push(r.status === 'ready' ? r.data : r.status);
        return r;
      },
      { initialProps: { id: 'a' } },
    );
    await waitFor(() => expect(result.current.status).toBe('ready'));
    seen.length = 0;
    rerender({ id: 'b' });
    await waitFor(() => expect(result.current.status).toBe('ready'));
    expect(seen).not.toContain('data-a');
    expect(seen[0]).toBe('loading');
    expect(seen.at(-1)).toBe('data-b');
  });
  it('reports errors and reloads', async () => {
    let fail = true;
    const { result } = renderHook(() =>
      useAsync(async () => (fail ? Promise.reject(new Error('no')) : 'ok'), 'k'),
    );
    await waitFor(() => expect(result.current.status).toBe('error'));
    fail = false;
    act(() => result.current.reload());
    await waitFor(() => expect(result.current.status).toBe('ready'));
  });
  it('ignores a slow result that arrives after the key changed', async () => {
    let release: (v: string) => void = () => {};
    const slow = new Promise<string>((r) => (release = r));
    const { result, rerender } = renderHook(
      ({ id }) => useAsync(() => (id === 'slow' ? slow : Promise.resolve('fast')), id),
      { initialProps: { id: 'slow' } },
    );
    rerender({ id: 'fast' });
    await waitFor(() => expect(result.current).toMatchObject({ status: 'ready', data: 'fast' }));
    release('late');
    await act(async () => {});
    expect(result.current).toMatchObject({ status: 'ready', data: 'fast' });
  });
});
