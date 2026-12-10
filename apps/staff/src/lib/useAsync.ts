import { useCallback, useEffect, useRef, useState } from 'react';

export type Async<T> =
  { status: 'loading' } | { status: 'error'; error: unknown } | { status: 'ready'; data: T };

type Keyed<T> = Async<T> & { key: string };

/**
 * Runs a loader whenever `key` changes, ignores stale results, and exposes a reload. A result is only ever shown for
 * the key it was loaded for: the render right after a key change is "loading", never the previous key's data.
 */
export function useAsync<T>(
  load: () => Promise<T>,
  key: string,
): Async<T> & { reload: () => void } {
  const [state, setState] = useState<Keyed<T>>({ key, status: 'loading' });
  const [tick, setTick] = useState(0);
  const loader = useRef(load);
  loader.current = load;
  useEffect(() => {
    let live = true;
    setState({ key, status: 'loading' });
    loader.current().then(
      (data) => live && setState({ key, status: 'ready', data }),
      (error: unknown) => live && setState({ key, status: 'error', error }),
    );
    return () => {
      live = false;
    };
  }, [key, tick]);
  const reload = useCallback(() => setTick((t) => t + 1), []);
  const { key: loadedFor, ...current } = state;
  return { ...(loadedFor === key ? current : ({ status: 'loading' } as Async<T>)), reload };
}
