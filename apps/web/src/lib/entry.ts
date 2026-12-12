// Which page a URL opens. The public landing page lives at "/" and the learner app at "/app/";
// the app keeps its own hash routes (/app/#/practise/QE1), so every in-app route is unchanged.
export const APP_PATH = '/app/';

export type Entry = { kind: 'landing' } | { kind: 'app' } | { kind: 'redirect'; to: string };

interface Where {
  pathname: string;
  hash: string;
  search?: string;
}

export function resolveEntry(where: Where, standalone = false): Entry {
  const path = where.pathname.replace(/\/+$/, '') || '/';
  const search = where.search ?? '';
  if (path === '/app') {
    // The app always lives under a trailing slash, so relative links and the installed scope stay stable.
    return where.pathname === APP_PATH
      ? { kind: 'app' }
      : { kind: 'redirect', to: `${APP_PATH}${search}${where.hash}` };
  }
  if (path === '/') {
    // Links and bookmarks made before the landing page took over "/" (/#/practise/QE1) still reach the app.
    if (where.hash.startsWith('#/'))
      return { kind: 'redirect', to: `${APP_PATH}${search}${where.hash}` };
    // An installed copy opened from the home screen has always started at "/": it goes straight to the app.
    if (standalone) return { kind: 'redirect', to: APP_PATH };
    return where.pathname === '/' ? { kind: 'landing' } : { kind: 'redirect', to: '/' };
  }
  // /welcome was the landing page's first address; anything else unknown is also sent home.
  return { kind: 'redirect', to: '/' };
}

export function isStandalone(): boolean {
  if (typeof window === 'undefined') return false;
  const nav = window.navigator as Navigator & { standalone?: boolean };
  return (
    nav.standalone === true || window.matchMedia?.('(display-mode: standalone)').matches === true
  );
}
