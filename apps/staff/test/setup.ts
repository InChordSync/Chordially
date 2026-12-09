import '@testing-library/jest-dom/vitest';
import { cleanup, configure } from '@testing-library/react';
import { afterEach, vi } from 'vitest';

// Whole-app renders sign in through a real form; a loaded CI runner needs more than the 1s default.
configure({ asyncUtilTimeout: 5000 });

afterEach(() => cleanup());

// jsdom has no matchMedia; the shell reads it to choose the sidebar mode. Tests run "wide".
if (!window.matchMedia)
  window.matchMedia = ((query: string) => ({
    matches: true,
    media: query,
    addEventListener: () => {},
    removeEventListener: () => {},
    addListener: () => {},
    removeListener: () => {},
    onchange: null,
    dispatchEvent: () => false,
  })) as unknown as typeof window.matchMedia;
window.scrollTo = vi.fn() as unknown as typeof window.scrollTo;
