import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { registerSW } from 'virtual:pwa-register';
import 'katex/dist/katex.min.css';
import '@chordially/design-system/tokens.css';
import '@chordially/design-system/components.css';
import '@chordially/design-system/patterns.css';
import './styles/learner.css';
import './styles/shell.css';
import './styles/views.css';
import './styles/lesson.css';
import './styles/app.css';
import './styles/landing.css';
import { App } from './App';
import { Landing } from './views/Landing';
import { followSystemTheme } from './lib/theme';
import { UPDATE_CHECK_MS, updateReady } from './lib/sw-update';
import { isStandalone, resolveEntry } from './lib/entry';

// "/" is the public landing page (no device storage, no sign-in, no content download); the learner app is at /app/.
const entry = resolveEntry(window.location, isStandalone());

if (entry.kind === 'redirect') {
  window.location.replace(entry.to);
} else {
  // A new version waits until the learner chooses to update, or until the app is next opened: never mid-question.
  const updateSW = registerSW({
    immediate: true,
    onNeedRefresh: () => updateReady(updateSW),
    onRegisteredSW: (_url, registration) => {
      if (!registration) return;
      // Long-open tabs still learn about a new version; a failed check (offline) is simply tried again next time.
      setInterval(() => void registration.update().catch(() => undefined), UPDATE_CHECK_MS);
    },
  });
  followSystemTheme();

  createRoot(document.getElementById('root') as HTMLElement).render(
    <StrictMode>{entry.kind === 'landing' ? <Landing /> : <App />}</StrictMode>,
  );
}
