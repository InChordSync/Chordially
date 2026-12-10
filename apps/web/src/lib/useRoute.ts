import { useEffect, useState } from 'react';
import { parseRoute } from './route';
import type { Route } from './route';

/** The current hash route. Changing the route scrolls to the top, as a page change would. */
export function useRoute(): Route {
  const [hash, setHash] = useState(() => window.location.hash);
  useEffect(() => {
    const on = () => {
      setHash(window.location.hash);
      window.scrollTo(0, 0);
    };
    window.addEventListener('hashchange', on);
    return () => window.removeEventListener('hashchange', on);
  }, []);
  return parseRoute(hash);
}
