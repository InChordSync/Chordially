import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { registerSW } from 'virtual:pwa-register';
import 'katex/dist/katex.min.css';
import './styles/tokens.css';
import './styles/components.css';
import './styles/learner.css';
import './styles/app.css';
import { App } from './App';
import { followSystemTheme } from './lib/theme';

// Updates apply the next time the app is opened, never in the middle of a question.
registerSW({ immediate: true });
followSystemTheme();

createRoot(document.getElementById('root') as HTMLElement).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
