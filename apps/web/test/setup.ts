import '@testing-library/jest-dom/vitest';
import 'fake-indexeddb/auto';
import { cleanup } from '@testing-library/react';
import { afterEach, vi } from 'vitest';

window.scrollTo = vi.fn() as unknown as typeof window.scrollTo;
afterEach(() => cleanup());

// jsdom cannot compute a style for MathML elements, which KaTeX emits inside lesson and question text, and
// the accessible-name lookup in Testing Library asks for one. A browser has no such gap; the shim only keeps jsdom
// from throwing and treats such an element like its page.
const computeStyle = window.getComputedStyle.bind(window);
window.getComputedStyle = ((element: Element, pseudo?: string | null) => {
  try {
    return computeStyle(element, pseudo);
  } catch {
    return computeStyle(document.body);
  }
}) as typeof window.getComputedStyle;
