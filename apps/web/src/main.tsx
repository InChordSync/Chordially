import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { registerSW } from 'virtual:pwa-register';
import 'katex/dist/katex.min.css';
import '@chordially/design-system/tokens.css';
import '@chordially/design-system/components.css';
import '@chordially/design-system/patterns.css';
import './styles/learner.css';
import './styles/experience.css';
import './styles/app.css';
import './styles/landing.css';
import { App } from './App';
import { Landing } from './views/Landing';
import { followSystemTheme } from './lib/theme';
import { UPDATE_CHECK_MS, updateReady } from './lib/sw-update';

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

// The public landing page is a plain page at /welcome: no device storage, no sign-in, no content download.
const onLanding = window.location.pathname.replace(/\/+$/, '') === '/welcome';

createRoot(document.getElementById('root') as HTMLElement).render(
  <StrictMode>{onLanding ? <Landing /> : <App />}</StrictMode>,
);
